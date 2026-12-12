import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.GHOSTFAST_AGENT_TOKEN;
  if (!url || !anonKey || !token) return NextResponse.json({ error: "agent_not_configured" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${token}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const clean = (value: unknown, keys: string[]) => {
      if (!Array.isArray(value) || value.length > 2000) throw new Error("invalid_sessions");
      return value.map((item: any) => {
        if (!item || typeof item !== "object") throw new Error("invalid_session");
        const row: Record<string, string | number> = {};
        for (const key of keys) {
          const v = item[key];
          if (v === undefined || v === null) continue;
          if (key === "bytes_in" || key === "bytes_out") {
            const n = Number(v);
            if (!Number.isFinite(n) || n < 0) throw new Error("invalid_counter");
            row[key] = n;
          } else {
            row[key] = String(v).slice(0, 128);
          }
        }
        if (!row.username) throw new Error("missing_username");
        return row;
      });
    };
    const payload = {
      router_key: "rb3011-main",
      hotspot_sessions: clean(body.hotspot_sessions, ["username", "ip_address", "mac_address", "uptime", "bytes_in", "bytes_out"]),
      pppoe_sessions: clean(body.pppoe_sessions, ["username", "ip_address", "caller_id", "service", "uptime"]),
    };
    const db = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.rpc("agent_sessions_update", { p_token: token, p_payload: payload });
    if (error) {
      console.error("AGENT_SESSIONS_RPC_FAILED", error.code, error.message);
      return NextResponse.json({ error: "sessions_update_failed" }, { status: 503 });
    }
    return NextResponse.json(data ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "invalid_request" }, { status: 400 });
  }
}
