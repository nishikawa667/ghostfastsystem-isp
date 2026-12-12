import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
export const dynamic="force-dynamic";
export async function GET(){try{const {data,error}=await supabase.from("routers").select("online,last_seen,identity,version,cpu,memory_free,uptime").eq("is_primary",true).maybeSingle();if(error)throw error;return NextResponse.json({router:data??{online:false,last_seen:null}})}catch{return NextResponse.json({error:"Supabase no configurado",router:{online:false,last_seen:null}},{status:503})}}
