import { NextRequest, NextResponse } from "next/server";
import { checkAdminPassword, clearAdminCookie, isAdmin, setAdminCookie } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return NextResponse.json({ authenticated: isAdmin(req) });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!checkAdminPassword(body?.password)) return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
    return setAdminCookie(NextResponse.json({ ok: true, authenticated: true }));
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
}

export async function DELETE() {
  return clearAdminCookie(NextResponse.json({ ok: true }));
}
