import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.GHOSTFAST_AGENT_TOKEN;
  if (!url || !anonKey || !token) {
    return NextResponse.json({ error: "agent_not_configured" }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${token}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const normalize = (items: unknown, kind: "hotspot" | "pppoe") => {
      if (!Array.isArray(items)) return null;
      return items.slice(0, 2000).flatMap((item: any) => {
        if (!item || typeof item !== "object") return [];
        const username = String(item.username ?? item.user ?? item.name ?? "").trim().slice(0, 64);
        if (!/^[A-Za-z0-9_.@-]{1,64}$/.test(username)) return [];
        const ip = String(item.ip_address ?? item.address ?? "").trim().slice(0, 64);
        const uptime = String(item.uptime ?? "").trim().slice(0, 40);
        const mac = String(item.mac_address ?? item["mac-address"] ?? item.caller_id ?? item["caller-id"] ?? "").trim().slice(0, 64);
        return [{ username, ip_address: ip || null, uptime: uptime || null, mac_address: mac || null, service_type: kind }];
      });
    };
    const hotspot = normalize(body.active_hotspot_sessions, "hotspot");
    const pppoe = normalize(body.active_pppoe_sessions, "pppoe");
    if (!hotspot || !pppoe) {
      return NextResponse.json({ error: "session_arrays_required" }, { status: 400 });
    }
    const db = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.rpc("agent_update_sessions", {
      p_token: token,
      p_router_key: "rb3011-main",
      p_hotspot: hotspot,
      p_pppoe: pppoe,
    });
    if (error) {
      console.error("AGENT_SESSIONS_RPC_FAILED", error.code, error.message);
      return NextResponse.json({ error: "session_update_failed" }, { status: 503 });
    }
    // Separate ticket timing from the existing agent heartbeat/session RPC.
    // Failure here is logged only; it must not break the current session reporter.
    const { error: ticketSyncError } = await db.rpc("agent_ticket_heartbeat", {
      p_token: token,
      p_router_key: "rb3011-main",
      p_sessions: hotspot,
    });
    if (ticketSyncError) {
      console.error("AGENT_TICKET_HEARTBEAT_FAILED", ticketSyncError.code, ticketSyncError.message);
    }
    return NextResponse.json(data ?? { ok: true }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
}
