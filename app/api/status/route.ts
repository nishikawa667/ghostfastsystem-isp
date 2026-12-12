import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const missing = [];
  if (!url) missing.push("SUPABASE_URL");
  if (!serviceKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) return NextResponse.json({ code: "SUPABASE_ENV_MISSING", missing, router: { online: false, last_seen: null } }, { status: 503 });
  try {
    const db = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.from("routers").select("online,last_seen,identity,version,cpu,memory_free,uptime").eq("is_primary", true).maybeSingle();
    if (error) {
      console.error("SUPABASE_STATUS_QUERY_FAILED", error.code, error.message);
      return NextResponse.json({ code: "SUPABASE_QUERY_FAILED", detail: error.message, router: { online: false, last_seen: null } }, { status: 503 });
    }
    return NextResponse.json({ router: data ?? { online: false, last_seen: null } });
  } catch (error) {
    console.error("SUPABASE_STATUS_UNEXPECTED", error);
    return NextResponse.json({ code: "SUPABASE_CONNECTION_FAILED", router: { online: false, last_seen: null } }, { status: 503 });
  }
}
