import { createClient } from "@supabase/supabase-js";
const url=process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
// Prefer the server-only service role key. The publishable key is only a build-safe fallback;
// database operations remain blocked by RLS until the service role key is configured.
const key=process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
export const supabase = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
