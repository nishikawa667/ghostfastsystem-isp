import { adminDb } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

type Search = { usuario?: string; servicio?: string };

export default async function AvisosPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const username = String(params.usuario || "").trim().slice(0, 64);
  const service = params.servicio === "hotspot" || params.servicio === "pppoe" ? params.servicio : null;
  let notices: { id: string; title: string; body: string; published_at: string; expires_at: string | null }[] = [];

  try {
    const db = adminDb();
    let customerId: string | null = null;
    if (username && service && /^[A-Za-z0-9_.@-]{3,64}$/.test(username)) {
      const { data } = await db.from("isp_customers").select("id")
        .eq("username", username).eq("service_type", service).maybeSingle();
      customerId = data?.id || null;
    }

    let query = db.from("isp_notices")
      .select("id,title,body,published_at,expires_at")
      .lte("published_at", new Date().toISOString())
      .order("published_at", { ascending: false })
      .limit(30);
    if (customerId && service) {
      query = query.or("target_type.eq.all,target_type.eq." + service + ",customer_id.eq." + customerId);
    } else if (service) {
      query = query.in("target_type", ["all", service]);
    } else {
      query = query.eq("target_type", "all");
    }
    const { data } = await query;
    notices = (data || []).filter((n) => !n.expires_at || new Date(n.expires_at).getTime() > Date.now());
  } catch {
    notices = [];
  }

  return (
    <main style={{ minHeight: "100vh", background: "#07111f", color: "#e7eef9", padding: "32px 16px", fontFamily: "Arial, sans-serif" }}>
      <section style={{ maxWidth: 760, margin: "0 auto" }}>
        <p style={{ color: "#42d6a4", letterSpacing: 2, fontSize: 12, fontWeight: 700 }}>GHOSTFASTSYSTEM ISP</p>
        <h1 style={{ fontSize: 30, margin: "8px 0" }}>Avisos del servicio</h1>
        <p style={{ color: "#9fb0c7", lineHeight: 1.6 }}>Información y comunicados de tu proveedor de internet.</p>
        {notices.length ? notices.map((notice) => (
          <article key={notice.id} style={{ background: "#101e31", border: "1px solid #263b55", borderRadius: 14, padding: 20, marginTop: 16 }}>
            <small style={{ color: "#42d6a4" }}>{new Date(notice.published_at).toLocaleString("es-BO", { timeZone: "America/La_Paz" })}</small>
            <h2 style={{ fontSize: 20, margin: "8px 0" }}>{notice.title}</h2>
            <p style={{ color: "#c5d1e1", lineHeight: 1.7, whiteSpace: "pre-wrap" }}>{notice.body}</p>
          </article>
        )) : <article style={{ background: "#101e31", border: "1px solid #263b55", borderRadius: 14, padding: 20, marginTop: 20, color: "#9fb0c7" }}>No hay avisos publicados en este momento.</article>}
        <p style={{ color: "#6f8199", fontSize: 12, marginTop: 28 }}>Esta página muestra avisos publicados. No solicita ni almacena contraseñas.</p>
      </section>
    </main>
  );
}
