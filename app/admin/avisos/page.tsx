"use client";

import { useEffect, useState } from "react";
import { Bell, CalendarClock, RefreshCw, ShieldCheck, Pause, Play } from "lucide-react";

type Customer = {
  id: string; full_name: string; username: string | null;
  service_type: "hotspot" | "pppoe" | "static_ip";
  status: "active" | "suspended" | "pending" | "cancelled";
  expires_at: string | null;
};
type Notice = { id: string; title: string; body: string; target_type: string; customer_id: string | null; published_at: string; expires_at: string | null };
type Command = { id: string; command: string; status: string; result: any; created_at: string; completed_at: string | null };
type Data = { customers: Customer[]; notices: Notice[]; commands: Command[]; router: any };

function localDate(value: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function NoticesAdminPage() {
  const [data, setData] = useState<Data>({ customers: [], notices: [], commands: [], router: null });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ title: "", body: "", target_type: "all", customer_id: "" });

  async function load() {
    const session = await fetch("/api/admin/session", { cache: "no-store" });
    const auth = await session.json().catch(() => ({ authenticated: false }));
    if (!auth.authenticated) { setAuthorized(false); setLoading(false); return; }
    setAuthorized(true);
    const response = await fetch("/api/admin/data", { cache: "no-store" });
    if (!response.ok) { setMessage("No se pudieron cargar los datos del sistema."); setLoading(false); return; }
    const result = await response.json();
    setData(result);
    const next: Record<string, string> = {};
    for (const customer of result.customers || []) next[customer.id] = localDate(customer.expires_at);
    setDrafts(next);
    setLoading(false);
  }

  useEffect(() => { load().catch(() => { setMessage("Error de conexión."); setLoading(false); }); }, []);

  async function post(body: any) {
    setSaving(true); setMessage("");
    try {
      const response = await fetch("/api/admin/data", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setMessage(result.error || "No se pudo completar la operación."); return false; }
      setMessage(result.message || "Operación registrada.");
      await load();
      return true;
    } catch { setMessage("No se pudo conectar con el servidor."); return false; }
    finally { setSaving(false); }
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (form.target_type === "customer" && !form.customer_id) { setMessage("Selecciona un cliente."); return; }
    if (await post({ action: "create_notice", ...form })) setForm({ title: "", body: "", target_type: "all", customer_id: "" });
  }

  async function saveExpiry(customer: Customer) {
    const value = drafts[customer.id] || "";
    let expires_at: string | null = null;
    if (value) {
      const date = new Date(value);
      if (!Number.isFinite(date.getTime())) { setMessage("Fecha de corte inválida."); return; }
      expires_at = date.toISOString();
    }
    if (!window.confirm(expires_at
      ? "¿Programar el corte de " + customer.full_name + " para " + new Date(expires_at).toLocaleString() + "?"
      : "¿Quitar la fecha de corte de " + customer.full_name + "?")) return;
    await post({ action: "set_customer_expiry", id: customer.id, expires_at });
  }

  async function toggle(customer: Customer) {
    const status = customer.status === "active" ? "suspended" : "active";
    if (!window.confirm(status === "suspended"
      ? "¿Cortar ahora el servicio de " + customer.full_name + "? Se desconectará su sesión activa."
      : "¿Reactivar ahora el servicio de " + customer.full_name + "?")) return;
    await post({ action: "set_customer_status", id: customer.id, status });
  }

  if (loading) return <main style={shell}><section style={panel}>Cargando centro de avisos y cortes…</section></main>;
  if (!authorized) return <main style={shell}><section style={panel}><h1>Acceso de administrador requerido</h1><p>Inicia sesión desde el panel principal.</p><a href="/" style={link}>Volver al panel</a></section></main>;

  const customers = data.customers.filter(c => c.service_type === "hotspot" || c.service_type === "pppoe");
  const recent = data.commands.filter(c => c.command === "customer_status").slice(0, 12);

  return <main style={shell}>
    <section style={{ maxWidth: 1180, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
        <div><p style={eyebrow}>GHOSTFASTSYSTEM ISP</p><h1 style={{ margin: "6px 0", fontSize: 30 }}>Avisos y cortes</h1><p style={muted}>Administración de avisos, suspensiones y fechas límite.</p></div>
        <div style={{ display: "flex", gap: 8 }}><button style={button} onClick={() => load()} disabled={saving}><RefreshCw size={15}/> Actualizar</button><a href="/" style={button}>Volver al panel</a></div>
      </div>
      {message && <div style={{ ...panel, borderColor: "#3b6b61", marginBottom: 18 }}><ShieldCheck size={16}/> {message}</div>}
      <article style={panel}>
        <h2 style={heading}><Bell size={19}/> Publicar aviso sin WhatsApp</h2>
        <form onSubmit={publish} style={formGrid}>
          <label style={field}>Asunto<input style={input} value={form.title} maxLength={120} required onChange={e => setForm({ ...form, title: e.target.value })}/></label>
          <label style={field}>Destinatarios<select style={input} value={form.target_type} onChange={e => setForm({ ...form, target_type: e.target.value, customer_id: "" })}><option value="all">Todos los clientes</option><option value="hotspot">Solo Hotspot</option><option value="pppoe">Solo PPPoE</option><option value="customer">Un cliente específico</option></select></label>
          {form.target_type === "customer" && <label style={field}>Cliente<select style={input} value={form.customer_id} required onChange={e => setForm({ ...form, customer_id: e.target.value })}><option value="">Seleccionar</option>{customers.map(c => <option key={c.id} value={c.id}>{c.full_name} — {c.username}</option>)}</select></label>}
          <label style={{ ...field, gridColumn: "1 / -1" }}>Mensaje<textarea style={{ ...input, minHeight: 110 }} value={form.body} maxLength={2000} required onChange={e => setForm({ ...form, body: e.target.value })}/></label>
          <button style={primary} disabled={saving}>{saving ? "Publicando…" : "Publicar aviso"}</button>
        </form>
        <p style={muted}>Los clientes consultan los avisos en la página pública /avisos. No se envían mensajes de WhatsApp ni SMS.</p>
      </article>

      <article style={panel}>
        <h2 style={heading}><CalendarClock size={19}/> Cortes por fecha y hora</h2>
        <p style={muted}>El agente v2 existente revisa las fechas en cada heartbeat. Cuando vence una fecha, crea una orden de suspensión; el estado solo cambia a suspendido cuando el MikroTik confirma. Si el router está desconectado, la orden queda pendiente hasta que vuelva a comunicarse.</p>
        <div style={{ overflowX: "auto" }}><table style={table}><thead><tr><th style={th}>Cliente</th><th style={th}>Servicio</th><th style={th}>Estado</th><th style={th}>Fecha límite</th><th style={th}>Acciones</th></tr></thead><tbody>
          {customers.map(c => <tr key={c.id}><td style={td}><b>{c.full_name}</b><small style={small}>{c.username}</small></td><td style={td}>{c.service_type.toUpperCase()}</td><td style={td}>{c.status}</td><td style={td}><input style={{ ...input, minWidth: 205 }} type="datetime-local" value={drafts[c.id] || ""} onChange={e => setDrafts({ ...drafts, [c.id]: e.target.value })}/></td><td style={td}><div style={{ display: "flex", gap: 6 }}><button style={button} disabled={saving || c.status === "cancelled"} onClick={() => saveExpiry(c)}>Guardar fecha</button><button style={button} disabled={saving || c.status === "cancelled" || c.status === "pending"} onClick={() => toggle(c)}>{c.status === "active" ? <><Pause size={13}/> Cortar ahora</> : <><Play size={13}/> Reactivar</>}</button></div></td></tr>)}
          {!customers.length && <tr><td style={td} colSpan={5}>No hay clientes Hotspot o PPPoE registrados.</td></tr>}
        </tbody></table></div>
      </article>

      <article style={panel}>
        <h2 style={heading}>Avisos publicados</h2>
        {data.notices.length ? data.notices.map(n => <div key={n.id} style={{ padding: "13px 0", borderBottom: "1px solid #263b55" }}><b>{n.title}</b><p style={{ color: "#c4d0e0", whiteSpace: "pre-wrap" }}>{n.body}</p><small style={small}>Destinatarios: {n.target_type === "all" ? "Todos" : n.target_type === "customer" ? (customers.find(c => c.id === n.customer_id)?.full_name || "Cliente") : n.target_type.toUpperCase()} · {new Date(n.published_at).toLocaleString("es-BO")}</small></div>) : <p style={muted}>Todavía no hay avisos.</p>}
      </article>

      <article style={panel}>
        <h2 style={heading}>Últimas órdenes de corte y reactivación</h2>
        {recent.length ? recent.map(c => <div key={c.id} style={{ padding: "10px 0", borderBottom: "1px solid #263b55", display: "flex", justifyContent: "space-between", gap: 12 }}><span style={small}>{new Date(c.created_at).toLocaleString("es-BO")} · {c.result?.message || c.command}</span><b>{c.status === "done" ? "Confirmado" : c.status === "failed" ? "Falló" : "Pendiente"}</b></div>) : <p style={muted}>No hay órdenes recientes.</p>}
      </article>

      <article style={panel}>
        <h2 style={heading}>Enlaces para clientes</h2>
        <p style={muted}>Página pública: <a href="/avisos" style={link}>/avisos</a></p>
        <p style={muted}>Hotspot: /avisos?usuario=USUARIO&servicio=hotspot</p>
        <p style={muted}>PPPoE: /avisos?usuario=USUARIO&servicio=pppoe</p>
        <p style={muted}>El enlace puede añadirse al HTML del portal cautivo. Esta implementación no altera el portal actual ni fuerza redirecciones PPPoE.</p>
      </article>
    </section>
  </main>;
}

const shell: React.CSSProperties = { minHeight: "100vh", background: "#07111f", color: "#e7eef9", padding: "28px 16px", fontFamily: "Arial, sans-serif" };
const panel: React.CSSProperties = { background: "#101e31", border: "1px solid #263b55", borderRadius: 14, padding: 20, marginBottom: 18 };
const heading: React.CSSProperties = { display: "flex", alignItems: "center", gap: 9, margin: "0 0 16px", fontSize: 19 };
const eyebrow: React.CSSProperties = { color: "#42d6a4", letterSpacing: 2, fontSize: 11, fontWeight: 700 };
const muted: React.CSSProperties = { color: "#9fb0c7", lineHeight: 1.6 };
const formGrid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 14 };
const field: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 7, color: "#c5d1e1", fontSize: 13 };
const input: React.CSSProperties = { background: "#081525", border: "1px solid #344a64", borderRadius: 8, padding: "10px 12px", color: "#edf4ff", width: "100%" };
const button: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, border: "1px solid #405873", borderRadius: 8, padding: "9px 12px", background: "#172a40", color: "#e7eef9", cursor: "pointer", textDecoration: "none", fontSize: 13 };
const primary: React.CSSProperties = { ...button, background: "#087d67", borderColor: "#0d987e", fontWeight: 700 };
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", minWidth: 850 };
const th: React.CSSProperties = { textAlign: "left", padding: "12px 10px", color: "#9fb0c7", fontSize: 12, borderBottom: "1px solid #344a64" };
const td: React.CSSProperties = { padding: "12px 10px", borderBottom: "1px solid #263b55", verticalAlign: "middle", fontSize: 13 };
const small: React.CSSProperties = { display: "block", color: "#9fb0c7", fontSize: 11, marginTop: 4 };
const link: React.CSSProperties = { color: "#42d6a4" };
