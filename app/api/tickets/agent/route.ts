import { decryptSubscriberPassword } from "@/lib/admin-auth";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

function config() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.GHOSTFAST_AGENT_TOKEN;
  if (!url || !anonKey || !token) return null;
  return {
    db: createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    token,
  };
}

function quoteRos(value: unknown) {
  return '"' + String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\$/g, "\\$")
    .replace(/[\r\n]/g, " ") + '"';
}

function errorScript(code: string) {
  const safe = code.replace(/[^a-z0-9_]/gi, "_");
  return new NextResponse(':log error "GhostFast Tickets: ' + safe + '"\n:error "' + safe + '"', {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function completeCommand(cfg: NonNullable<ReturnType<typeof config>>, body: any) {
  if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id)) {
    return NextResponse.json({ error: "invalid_command_id" }, { status: 400 });
  }
  const { data, error } = await cfg.db.rpc("agent_ticket_complete_command", {
    p_token: cfg.token,
    p_id: body.id,
    p_status: body.status === "done" ? "done" : "failed",
    p_result: body.result ?? null,
  });
  if (error) {
    console.error("GFS_TICKET_COMMAND_ACK_FAILED", error.code, error.message);
    return NextResponse.json({ error: "command_update_failed" }, { status: 503 });
  }
  return NextResponse.json(data ?? { ok: true });
}

export async function POST(req: NextRequest) {
  const cfg = config();
  if (!cfg) return errorScript("agent_not_configured");
  if (req.headers.get("authorization") !== `Bearer ${cfg.token}`) return errorScript("unauthorized");

  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === "complete_command") return await completeCommand(cfg, body);

    const { data, error } = await cfg.db.rpc("agent_ticket_commands", {
      p_token: cfg.token,
      p_router_key: "rb3011-main",
    });
    if (error) {
      console.error("GFS_TICKET_COMMAND_POLL_FAILED", error.code, error.message);
      return errorScript("ticket_queue_failed");
    }

    const commands = Array.isArray(data?.commands) ? data.commands : [];
    const lines: string[] = [":global gfsAgentToken"];
    if (!commands.length) {
      lines.push(':log info "GhostFast Tickets: sin comandos pendientes"');
    }

    for (const item of commands) {
      const id = String(item.id || "");
      const command = String(item.command || "");
      const p = item.payload || {};
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue;

      const usernameValue = String(p.username || "");
      if (!/^[A-Z0-9]{6,20}$/.test(usernameValue)) continue;
      const username = quoteRos(usernameValue);
      let routerCommand = "";

      if (command === "ticket_create") {
        const profileValue = String(p.profile_name || "");
        const rateValue = String(p.rate_limit || "");
        if (!/^gfs_ticket_[a-f0-9]{12}$/.test(profileValue) ||
            !/^\d+(?:\.\d+)?M\/\d+(?:\.\d+)?M$/.test(rateValue)) continue;
        const profile = quoteRos(profileValue);
        const rate = quoteRos(rateValue);
        const password = quoteRos(decryptSubscriberPassword(String(p.password_secret || "")));
        const server = quoteRos("hotspot-ether8");
        const comment = quoteRos(String(p.comment || "GFS-TICKET").slice(0, 48));
        routerCommand = ':local gfsTicketProfile [/ip hotspot user profile find where name=' + profile + ']; :if ([:len $gfsTicketProfile] = 0) do={ /ip hotspot user profile add name=' + profile + ' rate-limit=' + rate + ' shared-users=1 } else={ /ip hotspot user profile set $gfsTicketProfile rate-limit=' + rate + ' shared-users=1 }; :local gfsTicketUser [/ip hotspot user find where name=' + username + ']; :if ([:len $gfsTicketUser] = 0) do={ /ip hotspot user add name=' + username + ' password=' + password + ' profile=' + profile + ' server=' + server + ' comment=' + comment + ' disabled=no } else={ /ip hotspot user set $gfsTicketUser password=' + password + ' profile=' + profile + ' server=' + server + ' comment=' + comment + ' disabled=no }';
      } else if (command === "ticket_expire" || command === "ticket_revoke") {
        routerCommand = ':local gfsTicketUser [/ip hotspot user find where name=' + username + ']; /ip hotspot active remove [find where user=' + username + ']; :if ([:len $gfsTicketUser] > 0) do={ /ip hotspot user set $gfsTicketUser disabled=yes } else={ :error "ticket_user_not_found" }';
      }
      if (!routerCommand) continue;

      const doneBody = JSON.stringify({ action: "complete_command", id, status: "done", result: { ok: true, stage: "ticket_routeros_execution" } });
      const failedBody = JSON.stringify({ action: "complete_command", id, status: "failed", result: { ok: false, message: "routeros_command_failed", stage: "ticket_routeros_execution" } });
      const acknowledge = (bodyText: string) => '/tool fetch url="https://ghostfastsystem-isp-nishikawa667.vercel.app/api/tickets/agent" http-method=post http-header-field=("Authorization: Bearer " . $gfsAgentToken . ",Content-Type: application/json") http-data=' + quoteRos(bodyText) + ' keep-result=no check-certificate=no';

      lines.push([
        "{",
        "  :local gfsTicketCommandOk true",
        "  :do {",
        "    " + routerCommand,
        "  } on-error={",
        "    :set gfsTicketCommandOk false",
        "    :log error \"GhostFast Tickets: fallo ejecutando " + command + "\"",
        "  }",
        "  :if ($gfsTicketCommandOk) do={",
        "    " + acknowledge(doneBody),
        "  } else={",
        "    " + acknowledge(failedBody),
        "  }",
        "}"
      ].join("\n"));
    }

    return new NextResponse(lines.join("\n"), {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("GFS_TICKET_AGENT_INVALID_REQUEST", error instanceof Error ? error.message : "unknown");
    return errorScript("invalid_request");
  }
}
