import {NextRequest,NextResponse} from "next/server";
import {supabase} from "@/lib/supabase";

export const dynamic="force-dynamic";

function authorized(req:NextRequest){
  const token=process.env.GHOSTFAST_AGENT_TOKEN;
  return !!token && req.headers.get("authorization")==="Bearer "+token;
}

export async function POST(req:NextRequest){
  if(!authorized(req)) return NextResponse.json({error:"unauthorized"},{status:401});
  try{
    const body=await req.json();
    const token=process.env.GHOSTFAST_AGENT_TOKEN!;
    const payload={
      router_key:String(body.router_key||"rb3011-main"),
      identity:body.identity??null,
      version:body.version??null,
      uptime:body.uptime??null,
      cpu:Number(body.cpu||0),
      memory_free:Number(body.memory_free||0),
      interfaces:Array.isArray(body.interfaces)?body.interfaces:[]
    };
    const {data,error}=await supabase.rpc("agent_heartbeat",{p_token:token,p_payload:payload});
    if(error) throw error;
    return NextResponse.json(data??{ok:true,commands:[]});
  }catch(e){
    const message=e instanceof Error?e.message:"agent_error";
    const status=message.toLowerCase().includes("unauthorized")?401:500;
    return NextResponse.json({error:status===401?"unauthorized":"agent_error"},{status});
  }
}

export async function PATCH(req:NextRequest){
  if(!authorized(req)) return NextResponse.json({error:"unauthorized"},{status:401});
  try{
    const b=await req.json();
    const {data,error}=await supabase.rpc("agent_complete_command",{
      p_token:process.env.GHOSTFAST_AGENT_TOKEN!,
      p_id:b.id,
      p_status:b.status==="done"?"done":"failed",
      p_result:b.result??null
    });
    if(error) throw error;
    return NextResponse.json(data??{ok:true});
  }catch{
    return NextResponse.json({error:"update_failed"},{status:500});
  }
}
