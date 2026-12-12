import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  const missing = [];
  if (!(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)) missing.push("SUPABASE_URL");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) return NextResponse.json({ code: "SUPABASE_ENV_MISSING", missing, router: { online: false, last_seen: null } }, { status: 503 });
  try {
    const { data, error } = await supabase.from("routers").select("online,last_seen,identity,version,cpu,memory_free,uptime").eq("is_primary", true).maybeSingle();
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
