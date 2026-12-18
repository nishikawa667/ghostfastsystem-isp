import { decryptSubscriberPassword } from "@/lib/admin-auth";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

function getAgentConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.GHOSTFAST_AGENT_TOKEN;
  if (!url || !anonKey || !token) return null;
  const db = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { db, token };
}

function authorized(req: NextRequest, token: string) {
  return req.headers.get("authorization") === `Bearer ${token}`;
}

// RouterOS 6 parses the heartbeat response as a script. Never return JSON errors
// to that caller: return a script that fails explicitly and is caught by on-error.
function agentScriptError(code: string) {
  const safe = code.replace(/[^a-z0-9_]/gi, "_");
  return new NextResponse(`:log error "GhostFast API: ${safe}"\n:error "${safe}"`, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function completeCommand(config: NonNullable<ReturnType<typeof getAgentConfig>>, body: any) {
  if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id)) {
    return NextResponse.json({ error: "invalid_command_id" }, { status: 400 });
  }
  const { data, error } = await config.db.rpc("agent_complete_command", {
    p_token: config.token,
    p_id: body.id,
    p_status: body.status === "done" ? "done" : "failed",
    p_result: body.result ?? null,
  });
  if (error) {
    console.error("AGENT_COMMAND_RPC_FAILED", error.code, error.message);
    return NextResponse.json({ error: "command_update_failed" }, { status: 503 });
  }
  return NextResponse.json(data ?? { ok: true });
}

export async function POST(req: NextRequest) {
  const config = getAgentConfig();
  if (!config) return agentScriptError("agent_not_configured");
  if (!authorized(req, config.token)) return agentScriptError("unauthorized");
  try {
    const body = await req.json();

    // RouterOS 6 fetch compatibility: command acknowledgements use POST, not PATCH.
    if (body.action === "complete_command") {
      return await completeCommand(config, body);
    }

    const normalizeSessions = (items: unknown[], kind: "hotspot" | "pppoe") =>
      items.slice(0, 2000).flatMap((item: any) => {
        if (!item || typeof item !== "object") return [];
        const username = String(item.username ?? item.user ?? item.name ?? "").trim().slice(0, 64);
        if (!username) return [];
        const ip = String(item.ip_address ?? item.address ?? "").trim().slice(0, 64);
        const uptime = String(item.uptime ?? "").trim().slice(0, 40);
        const mac = String(item.mac_address ?? item["mac-address"] ?? item.caller_id ?? item["caller-id"] ?? "").trim().slice(0, 64);
        return [{ username, ip_address: ip || null, uptime: uptime || null, mac_address: mac || null, service_type: kind }];
      });
    const payload: Record<string, unknown> = {
      router_key: String(body.router_key || "rb3011-main"),
      agent_version: String(body.agent_version || "1"),
      identity: body.identity == null ? null : String(body.identity),
      version: body.version == null ? null : String(body.version),
      uptime: body.uptime == null ? null : String(body.uptime),
      cpu: Math.max(0, Math.min(100, Number(body.cpu) || 0)),
      memory_free: Math.max(0, Number(body.memory_free) || 0),
      interfaces: Array.isArray(body.interfaces) ? body.interfaces : [],
    };
    // Preserve the last known snapshot until the RouterOS agent sends both
    // session arrays. Never interpret a missing field as an empty session list.
    if (Array.isArray(body.active_hotspot_sessions) && Array.isArray(body.active_pppoe_sessions)) {
      payload.active_hotspot_sessions = normalizeSessions(body.active_hotspot_sessions, "hotspot");
      payload.active_pppoe_sessions = normalizeSessions(body.active_pppoe_sessions, "pppoe");
    }
    const { data, error } = await config.db.rpc("agent_heartbeat", { p_token: config.token, p_payload: payload });
    if (error) {
      console.error("AGENT_HEARTBEAT_RPC_FAILED", error.code, error.message);
      return agentScriptError("heartbeat_failed");
    }
    // Expiration processing is additive and isolated from the normal heartbeat.
    // The existing agent token is reused; no RouterOS configuration is changed.
    const { error: expiryQueueError } = await config.db.rpc("agent_queue_expired_customer_cuts", {
      p_token: config.token,
      p_router_key: String(payload.router_key),
    });
    if (expiryQueueError) {
      console.error("AGENT_CUSTOMER_EXPIRY_QUEUE_FAILED", expiryQueueError.code, expiryQueueError.message);
    }
    const response = data ?? { ok: true, commands: [] };
    const commands = Array.isArray(response.commands) ? response.commands : [];
    const quoteRos = (value: unknown) => '"' + String(value ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\$/g, "\\$")
      .replace(/[\r\n]/g, " ") + '"';
    const lines: string[] = [];
    if (commands.length === 0) {
      lines.push(':log info "GhostFast: heartbeat correcto; sin comandos pendientes"');
    }
    for (const item of commands) {
      const id = String(item.id || "");
      const command = String(item.command || "");
      const p = item.payload || {};
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
      let routerCommand = "";
      if (command === "customer_create") {
        const username = quoteRos(p.username);
        const password = quoteRos(decryptSubscriberPassword(String(p.password_secret || "")));
        const profile = quoteRos(p.profile_name);
        const rate = quoteRos(p.rate_limit);
        const comment = quoteRos(p.comment);
        if (p.service_type === "pppoe") {
          routerCommand = ':local gfsProfile [/ppp profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ /ppp profile add name=' + profile + ' rate-limit=' + rate + ' } else={ /ppp profile set $gfsProfile rate-limit=' + rate + ' }; :local gfsUser [/ppp secret find where name=' + username + ']; :if ([:len $gfsUser] = 0) do={ /ppp secret add name=' + username + ' password=' + password + ' service=pppoe profile=' + profile + ' comment=' + comment + ' } else={ /ppp secret set $gfsUser password=' + password + ' service=pppoe profile=' + profile + ' comment=' + comment + ' disabled=no }';
        } else if (p.service_type === "hotspot") {
          routerCommand = ':local gfsProfile [/ip hotspot user profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ :error "hotspot_profile_not_found" }; :local gfsUser [/ip hotspot user find where name=' + username + ']; :if ([:len $gfsUser] = 0) do={ /ip hotspot user add name=' + username + ' password=' + password + ' profile=' + profile + ' comment=' + comment + ' disabled=no } else={ /ip hotspot user set $gfsUser password=' + password + ' profile=' + profile + ' comment=' + comment + ' disabled=no }';
        }
      } else if (command === "plan_profile_create") {
        const profile = quoteRos(p.profile_name);
        const rate = quoteRos(p.rate_limit);
        if (p.service_type === "pppoe") {
          routerCommand = ':local gfsProfile [/ppp profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ /ppp profile add name=' + profile + ' rate-limit=' + rate + ' } else={ /ppp profile set $gfsProfile rate-limit=' + rate + ' }';
        } else if (p.service_type === "hotspot") {
          routerCommand = ':local gfsProfile [/ip hotspot user profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ /ip hotspot user profile add name=' + profile + ' rate-limit=' + rate + ' } else={ /ip hotspot user profile set $gfsProfile rate-limit=' + rate + ' }';
        }
      } else if (command === "plan_profile_delete") {
        const rawProfile = String(p.profile_name || "");
        if (!/^gfs_[0-9a-f]{12}$/i.test(rawProfile)) continue;
        const profile = quoteRos(rawProfile);
        if (p.service_type === "pppoe") {
          routerCommand = ':local gfsProfile [/ppp profile find where name=' + profile + ']; :if ([:len $gfsProfile] > 0) do={ :local gfsUsers [/ppp secret find where profile=' + profile + ']; :if ([:len $gfsUsers] > 0) do={ :error "pppoe_profile_in_use" }; /ppp profile remove $gfsProfile }';
        } else if (p.service_type === "hotspot") {
          routerCommand = ':local gfsProfile [/ip hotspot user profile find where name=' + profile + ']; :if ([:len $gfsProfile] > 0) do={ :local gfsUsers [/ip hotspot user find where profile=' + profile + ']; :if ([:len $gfsUsers] > 0) do={ :error "hotspot_profile_in_use" }; /ip hotspot user profile remove $gfsProfile }';
        }
      } else if (command === "customer_update") {
        const username = quoteRos(p.username);
        const oldUsername = quoteRos(p.old_username || p.username);
        const profile = quoteRos(p.profile_name);
        const rate = quoteRos(p.rate_limit);
        const comment = quoteRos(p.comment);
        const password = p.password_secret ? quoteRos(decryptSubscriberPassword(String(p.password_secret))) : null;
        if (p.service_type === "pppoe") {
          routerCommand = ':local gfsProfile [/ppp profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ /ppp profile add name=' + profile + ' rate-limit=' + rate + ' }; :local gfsUser [/ppp secret find where name=' + oldUsername + ']; :if ([:len $gfsUser] = 0) do={ :error "pppoe_user_not_found" }; /ppp secret set $gfsUser name=' + username + ' profile=' + profile + ' comment=' + comment + (password ? ' password=' + password : '') + ' disabled=no';
        } else if (p.service_type === "hotspot") {
          routerCommand = ':local gfsProfile [/ip hotspot user profile find where name=' + profile + ']; :if ([:len $gfsProfile] = 0) do={ /ip hotspot user profile add name=' + profile + ' rate-limit=' + rate + ' }; :local gfsUser [/ip hotspot user find where name=' + oldUsername + ']; :if ([:len $gfsUser] = 0) do={ :error "hotspot_user_not_found" }; /ip hotspot user set $gfsUser name=' + username + ' profile=' + profile + ' comment=' + comment + (password ? ' password=' + password : '') + ' disabled=no';
        }
      } else if (command === "customer_delete") {
        const username = quoteRos(p.username);
        if (p.service_type === "pppoe") routerCommand = '/ppp active remove [find where name=' + username + ']; :local gfsUser [/ppp secret find where name=' + username + ']; :if ([:len $gfsUser] > 0) do={ /ppp secret remove $gfsUser }';
        else if (p.service_type === "hotspot") routerCommand = '/ip hotspot active remove [find where user=' + username + ']; :local gfsUser [/ip hotspot user find where name=' + username + ']; :if ([:len $gfsUser] > 0) do={ /ip hotspot user remove $gfsUser }';
      } else if (command === "customer_status") {
        const username = quoteRos(p.username);
        const disabled = p.disabled === true ? "yes" : "no";
        if (p.service_type === "pppoe") {
          const disconnect = p.disabled === true ? '/ppp active remove [find where name=' + username + ']; ' : "";
          routerCommand = ':local gfsUser [/ppp secret find where name=' + username + ']; :if ([:len $gfsUser] = 0) do={ :error "pppoe_user_not_found" }; ' + disconnect + '/ppp secret set $gfsUser disabled=' + disabled;
        } else if (p.service_type === "hotspot") {
          const disconnect = p.disabled === true ? '/ip hotspot active remove [find where user=' + username + ']; ' : "";
          routerCommand = ':local gfsUser [/ip hotspot user find where name=' + username + ']; :if ([:len $gfsUser] = 0) do={ :error "hotspot_user_not_found" }; ' + disconnect + '/ip hotspot user set $gfsUser disabled=' + disabled;
        }
      } else if (command === "interface_set_disabled") {
        const name = String(p.name || "");
        if (!/^[A-Za-z0-9_.-]{1,32}$/.test(name) || typeof p.disabled !== "boolean") continue;
        const disabled = p.disabled ? "yes" : "no";
        routerCommand = ':local gfsIf [/interface find where name=' + quoteRos(name) + ']; :if ([:len $gfsIf] != 1) do={ :error "interface_not_found_or_ambiguous" }; /interface set $gfsIf disabled=' + disabled;
      }
      if (!routerCommand) continue;

      const doneBody = '{"action":"complete_command","id":"' + id + '","status":"done","result":{"ok":true,"stage":"routeros_execution"}}';
      const failedBody = '{"action":"complete_command","id":"' + id + '","status":"failed","result":{"ok":false,"message":"routeros_command_failed","stage":"routeros_execution"}}';
      const acknowledge = (body: string) => '/tool fetch url="https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent" http-method=post http-header-field=("Authorization: Bearer " . $gfsAgentToken . ",Content-Type: application/json") http-data=' + quoteRos(body) + ' keep-result=no check-certificate=no';

      // Separate RouterOS execution from the HTTP acknowledgement. Previously,
      // a failed acknowledgement was caught as if the RouterOS command had failed.
      // RouterOS 6 exposes only the on-error branch here, so persist the stage.
      lines.push([
        "{",
        "  :global gfsAgentToken",
        "  :local gfsCommandOk true",
        "  :do {",
        "    " + routerCommand,
        "  } on-error={",
        "    :set gfsCommandOk false",
        "    :log error \"GhostFast: fallo ejecutando comando " + command + " en RouterOS\"",
        "  }",
        "  :if ($gfsCommandOk) do={",
        "    " + acknowledge(doneBody),
        "    :log info \"GhostFast: comando " + command + " ejecutado; confirmacion enviada\"",
        "  } else={",
        "    " + acknowledge(failedBody),
        "  }",
        "}"
      ].join("\n"));
    }
    return new NextResponse(lines.join("\n"), { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("AGENT_HEARTBEAT_INVALID_REQUEST", error instanceof Error ? error.message : "unknown");
    return agentScriptError("invalid_request");
  }
}

export async function PATCH(req: NextRequest) {
  const config = getAgentConfig();
  if (!config) return NextResponse.json({ error: "agent_not_configured" }, { status: 503 });
  if (!authorized(req, config.token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return await completeCommand(config, await req.json());
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
}
