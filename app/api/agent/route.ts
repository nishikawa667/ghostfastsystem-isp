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

export async function POST(req: NextRequest) {
  const config = getAgentConfig();
  if (!config) return NextResponse.json({ error: "agent_not_configured" }, { status: 503 });
  if (!authorized(req, config.token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const payload = {
      router_key: String(body.router_key || "rb3011-main"),
      agent_version: String(body.agent_version || "1"),
      identity: body.identity == null ? null : String(body.identity),
      version: body.version == null ? null : String(body.version),
      uptime: body.uptime == null ? null : String(body.uptime),
      cpu: Math.max(0, Math.min(100, Number(body.cpu) || 0)),
      memory_free: Math.max(0, Number(body.memory_free) || 0),
      interfaces: Array.isArray(body.interfaces) ? body.interfaces : [],
    };
    const { data, error } = await config.db.rpc("agent_heartbeat", { p_token: config.token, p_payload: payload });
    if (error) {
      console.error("AGENT_HEARTBEAT_RPC_FAILED", error.code, error.message);
      return NextResponse.json({ error: "heartbeat_failed" }, { status: 503 });
    }
    const response = data ?? { ok: true, commands: [] };
    if (Array.isArray(response.commands)) {
      response.commands = response.commands.map((item: any) => {
        if (item.command !== "customer_create" || !item.payload?.password_secret) return item;
        return {
          ...item,
          payload: {
            ...item.payload,
            password: decryptSubscriberPassword(String(item.payload.password_secret)),
            password_secret: undefined,
          },
        };
      });
    }
    return NextResponse.json(response);
  } catch (error) {
    console.error("AGENT_HEARTBEAT_INVALID_REQUEST", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  const config = getAgentConfig();
  if (!config) return NextResponse.json({ error: "agent_not_configured" }, { status: 503 });
  if (!authorized(req, config.token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const { data, error } = await config.db.rpc("agent_complete_command", {
      p_token: config.token, p_id: body.id,
      p_status: body.status === "done" ? "done" : "failed", p_result: body.result ?? null,
    });
    if (error) {
      console.error("AGENT_COMMAND_RPC_FAILED", error.code, error.message);
      return NextResponse.json({ error: "command_update_failed" }, { status: 503 });
    }
    return NextResponse.json(data ?? { ok: true });
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
}
