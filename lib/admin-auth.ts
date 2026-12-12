import { NextRequest, NextResponse } from "next/server";
import { createHmac, createHash, timingSafeEqual, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const COOKIE = "gfs_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;

function equalText(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function sign(value: string) {
  const secret = process.env.GHOSTFAST_ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("admin_session_not_configured");
  return createHmac("sha256", secret).update(value).digest("hex");
}

export function isAdmin(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value || "";
  const [expires, signature, extra] = token.split(".");
  if (!expires || !signature || extra) return false;
  const exp = Number(expires);
  if (!Number.isSafeInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  try { return equalText(signature, sign("ghostfast-admin:" + expires)); } catch { return false; }
}

export function setAdminCookie(res: NextResponse) {
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const value = expires + "." + sign("ghostfast-admin:" + expires);
  res.cookies.set(COOKIE, value, {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "strict", path: "/", maxAge: SESSION_SECONDS,
  });
  return res;
}

export function clearAdminCookie(res: NextResponse) {
  res.cookies.set(COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 0 });
  return res;
}

export function checkAdminPassword(password: string) {
  const expected = process.env.GHOSTFAST_ADMIN_PASSWORD;
  if (!expected || typeof password !== "string") return false;
  const a = createHash("sha256").update(password).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function adminDb() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("admin_database_not_configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function encryptSubscriberPassword(password: string) {
  const raw = process.env.GHOSTFAST_CREDENTIALS_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error("credentials_encryption_not_configured");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(raw, "hex"), iv);
  const encrypted = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return "enc:v1:" + iv.toString("hex") + ":" + cipher.getAuthTag().toString("hex") + ":" + encrypted.toString("hex");
}

export function decryptSubscriberPassword(value: string) {
  const raw = process.env.GHOSTFAST_CREDENTIALS_KEY || "";
  const parts = value.split(":");
  if (parts.length !== 5 || parts[0] !== "enc" || parts[1] !== "v1" || !/^[a-f0-9]{64}$/i.test(raw)) throw new Error("invalid_encrypted_password");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(raw, "hex"), Buffer.from(parts[2], "hex"));
  decipher.setAuthTag(Buffer.from(parts[3], "hex"));
  return Buffer.concat([decipher.update(Buffer.from(parts[4], "hex")), decipher.final()]).toString("utf8");
}
