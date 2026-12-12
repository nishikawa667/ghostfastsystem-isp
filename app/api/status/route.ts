import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const agentToken = process.env.GHOSTFAST_AGENT_TOKEN;
  const missing = [];
  if (!url) missing.push("SUPABASE_URL");
  if (!anonKey) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!agentToken) missing.push("GHOSTFAST_AGENT_TOKEN");
  if (missing.length) {
    return NextResponse.json(
      { code: "SUPABASE_ENV_MISSING", missing, router: { online: false, last_seen: null, agent_version: null } },
      { status: 503 }
    );
  }

  try {
    // The RPC validates the private router token before reading telemetry.
    // This avoids relying on a service-role key in the dashboard status route.
    const db = createClient(url!, anonKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.rpc("agent_router_status", { p_token: agentToken });
    if (error) {
      console.error("SUPABASE_STATUS_RPC_FAILED", error.code, error.message);
      return NextResponse.json(
        { code: "SUPABASE_QUERY_FAILED", detail: error.message, router: { online: false, last_seen: null } },
        { status: 503 }
      );
    }
    return NextResponse.json({ router: data ?? { online: false, last_seen: null } });
  } catch (error) {
    console.error("SUPABASE_STATUS_UNEXPECTED", error);
    return NextResponse.json(
      { code: "SUPABASE_CONNECTION_FAILED", router: { online: false, last_seen: null } },
      { status: 503 }
    );
  }
}
