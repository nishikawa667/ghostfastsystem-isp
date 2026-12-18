"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Ticket, Wifi, Clock3, Users, Plus, RefreshCw, ShieldCheck, Ban } from "lucide-react";

type TicketPackage = {
  id: string; name: string; duration_minutes: number; price: number;
  download_mbps: number; upload_mbps: number; active: boolean;
};
type Voucher = {
  id: string; username: string; package_id: string; duration_minutes: number; price: number;
  download_mbps: number; upload_mbps: number; status: string;
  started_at: string | null; expires_at: string | null; last_error: string | null; created_at: string;
};
type TicketData = {
  packages: TicketPackage[]; tickets: Voucher[];
  settings: { ether8_hotspot_ready: boolean; agent_ticket_support_ready: boolean };
  router: { online: boolean; agent_version: string | null; last_seen: string | null } | null;
};

const statusLabels: Record<string, string> = {
  queued: "En cola", ready: "Disponible", active: "En uso", expiring: "Venciendo",
  expired: "Vencido", revoking: "Revocando", revoked: "Revocado", failed: "Fallido",
};

function durationLabel(minutes: number) {
  if (minutes % 1440 === 0) return (minutes / 1440) + " día(s)";
  if (minutes % 60 === 0) return (minutes / 60) + " hora(s)";
  return minutes + " min";
}

export default function GhostFastTicketsPage() {
  const [data, setData] = useState<TicketData>({ packages: [], tickets: [], settings: { ether8_hotspot_ready: false, agent_ticket_support_ready: false }, router: null });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [packageForm, setPackageForm] = useState({ name: "", duration_hours: "1", price: "", download_mbps: "10", upload_mbps: "3" });
  const [selectedPackage, setSelectedPackage] = useState("");
  const [quantity, setQuantity] = useState("1");

  const load = useCallback(async () => {
    try {
      const session = await fetch("/api/admin/session", { cache: "no-store" });
      const sessionData = await session.json().catch(() => ({}));
      if (!sessionData.authenticated) { window.location.assign("/"); return; }
      const response = await fetch("/api/admin/tickets", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) { window.location.assign("/"); return; }
      if (!response.ok) { setNotice(result.error || "No se pudieron cargar los tickets."); return; }
      setData(result);
      if (!selectedPackage && result.packages?.length) setSelectedPackage(result.packages.find((p: TicketPackage) => p.active)?.id || "");
    } catch {
      setNotice("Error de conexión con GhostFastSystem.");
    } finally {
      setLoading(false);
    }
  }, [selectedPackage]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function post(body: Record<string, unknown>) {
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch("/api/admin/tickets", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(result.error || "No se pudo completar la operación."); return false; }
      setNotice(result.message || "Operación completada.");
      await load();
      return true;
    } catch {
      setNotice("No se pudo conectar con el servidor.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function createPackage(event: React.FormEvent) {
    event.preventDefault();
    const duration = Number(packageForm.duration_hours);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 168) { setNotice("La duración debe estar entre 1 minuto y 7 días."); return; }
    const ok = await post({
      action: "create_package", name: packageForm.name,
      duration_minutes: Math.round(duration * 60), price: packageForm.price,
      download_mbps: packageForm.download_mbps, upload_mbps: packageForm.upload_mbps,
    });
    if (ok) setPackageForm({ name: "", duration_hours: "1", price: "", download_mbps: "10", upload_mbps: "3" });
  }

  async function createTickets() {
    if (!selectedPackage) { setNotice("Selecciona un paquete."); return; }
    if (!data.settings.ether8_hotspot_ready) { setNotice("Primero debe configurarse y probarse el Hotspot dedicado de ether8."); return; }
    if (!data.settings.agent_ticket_support_ready) { setNotice("La extensión segura del agente V2 para tickets todavía no está instalada y verificada."); return; }
    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) { setNotice("Puedes generar entre 1 y 50 tickets por lote."); return; }
    if (!window.confirm("¿Generar " + amount + " ticket(s)? El código será válido como usuario y contraseña.")) return;
    await post({ action: "create_tickets", package_id: selectedPackage, count: amount });
  }

  async function confirmPortReady() {
    if (!window.confirm("Confirma únicamente si ether8 ya tiene su propio DHCP, Hotspot y portal cautivo probados, sin afectar los otros puertos. ¿Marcar ether8 como listo?")) return;
    await post({ action: "set_port_ready", ready: true });
  }

  async function confirmAgentReady() {
    if (!window.confirm("Confirma solo después de instalar el scheduler independiente GHOSTFAST TICKETS y comprobar que consulta y confirma comandos sin modificar el agente V2. ¿Marcar el motor como verificado?")) return;
    await post({ action: "set_agent_ready", ready: true });
  }

  async function revoke(ticket: Voucher) {
    if (!window.confirm("¿Revocar el ticket " + ticket.username + "? El usuario será desconectado y deshabilitado en el MikroTik.")) return;
    await post({ action: "revoke_ticket", id: ticket.id });
  }

  const readyCount = data.tickets.filter(t => t.status === "ready").length;
  const activeCount = data.tickets.filter(t => t.status === "active").length;
  const money = (value: number) => Number(value).toFixed(2) + " Bs";

  if (loading) return <main className="loginShell"><div className="loginCard">Cargando GHOSTFAST TICKETS…</div></main>;

  return <main style={{ minHeight: "100vh", padding: "28px", maxWidth: "1440px", margin: "0 auto" }}>
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
      <div>
        <a href="/" className="smallAction" style={{ textDecoration: "none", marginBottom: 14, display: "inline-flex" }}><ArrowLeft size={14}/> Volver a GhostFastSystem</a>
        <span className="eyebrow" style={{ display: "block" }}>MÓDULO INDEPENDIENTE · RB3011 / ETHER8</span>
        <h1 style={{ fontSize: 30, margin: "8px 0" }}>GHOSTFAST TICKETS</h1>
        <p className="muted">Venta de acceso WiFi por tiempo, con activación al primer inicio de sesión.</p>
      </div>
      <button className="refresh" onClick={() => void load()} disabled={saving}><RefreshCw size={16}/> Actualizar</button>
    </header>

    {notice && <div className="notice"><ShieldCheck size={17}/>{notice}<button onClick={() => setNotice("")}>×</button></div>}

    <section className="stats" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" }}>
      <article className="stat"><div className="statIcon"><Wifi/></div><span>PUERTO ETHER8</span><strong style={{ fontSize: 20 }}>{data.settings.ether8_hotspot_ready ? "Preparado" : "Pendiente"}</strong><small>Hotspot independiente</small></article>
      <article className="stat"><div className="statIcon"><Ticket/></div><span>TICKETS DISPONIBLES</span><strong>{readyCount}</strong><small>Códigos listos para vender</small></article>
      <article className="stat"><div className="statIcon"><Users/></div><span>CLIENTES CONECTADOS</span><strong>{activeCount}</strong><small>Tickets en uso</small></article>
      <article className="stat"><div className="statIcon"><Clock3/></div><span>AGENTE DEL ROUTER</span><strong style={{ fontSize: 20 }}>{data.router?.online && data.router.agent_version === "2" ? "Online V2" : "Sin confirmar"}</strong><small>Conexión de administración</small></article>
      <article className="stat"><div className="statIcon"><ShieldCheck/></div><span>MOTOR DE TICKETS</span><strong style={{ fontSize: 20 }}>{data.settings.agent_ticket_support_ready ? "Verificado" : "Pendiente"}</strong><small>Integración segura con agente V2</small></article>
    </section>

    {!data.settings.ether8_hotspot_ready && <article className="panel" style={{ marginBottom: 18, borderColor: "#8b6b32" }}>
      <div className="panelHead"><div><span className="eyebrow">ACTIVACIÓN SEGURA</span><h2>Ether8 todavía no está habilitado para vender</h2></div><ShieldCheck size={22}/></div>
      <p className="muted" style={{ margin: "12px 0" }}>Primero configuraremos y probaremos el DHCP, Hotspot y portal cautivo exclusivos de ether8. Hasta entonces, la generación de tickets permanece bloqueada.</p>
      <button className="smallAction" disabled={saving || !data.router?.online || data.router.agent_version !== "2"} onClick={() => void confirmPortReady()}>Confirmar ether8 configurado y probado</button>
    </article>}

    {data.settings.ether8_hotspot_ready && !data.settings.agent_ticket_support_ready && <article className="panel" style={{ marginBottom: 18 }}>
      <div className="panelHead"><div><span className="eyebrow">INTEGRACIÓN AISLADA</span><h2>Motor independiente de tickets pendiente</h2></div><ShieldCheck size={22}/></div>
      <p className="muted" style={{ margin: "12px 0" }}>Primero instalaremos el scheduler exclusivo de tickets y comprobaremos el ciclo de consulta y confirmación. No se modifica el agente V2 ni su token.</p>
      <button className="smallAction" disabled={saving || !data.router?.online || data.router.agent_version !== "2"} onClick={() => void confirmAgentReady()}>Confirmar motor de tickets instalado y probado</button>
    </article>}

    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 18, marginBottom: 18 }}>
      <article className="panel">
        <div className="panelHead"><div><span className="eyebrow">CATÁLOGO DE VENTA</span><h2>Crear paquete de tiempo</h2></div><Plus size={20}/></div>
        <form className="adminForm" style={{ gridTemplateColumns: "1fr 1fr" }} onSubmit={createPackage}>
          <label>Nombre<input value={packageForm.name} onChange={e => setPackageForm({ ...packageForm, name: e.target.value })} required maxLength={60}/></label>
          <label>Duración (horas)<input type="number" min="0.02" max="168" step="0.25" value={packageForm.duration_hours} onChange={e => setPackageForm({ ...packageForm, duration_hours: e.target.value })} required/></label>
          <label>Precio (Bs)<input type="number" min="0" step="0.5" value={packageForm.price} onChange={e => setPackageForm({ ...packageForm, price: e.target.value })} required/></label>
          <label>Descarga (Mbps)<input type="number" min="0.1" step="0.1" value={packageForm.download_mbps} onChange={e => setPackageForm({ ...packageForm, download_mbps: e.target.value })} required/></label>
          <label>Subida (Mbps)<input type="number" min="0.1" step="0.1" value={packageForm.upload_mbps} onChange={e => setPackageForm({ ...packageForm, upload_mbps: e.target.value })} required/></label>
          <button className="primary" disabled={saving}>{saving ? "Guardando…" : "Guardar paquete"}</button>
        </form>
      </article>

      <article className="panel">
        <div className="panelHead"><div><span className="eyebrow">GENERACIÓN DE CÓDIGOS</span><h2>Crear tickets</h2></div><Ticket size={20}/></div>
        <label style={{ display: "grid", gap: 7, marginTop: 20, color: "#9eb0c8", fontSize: 11 }}>Paquete
          <select value={selectedPackage} onChange={e => setSelectedPackage(e.target.value)} style={{ background: "#0a1422", border: "1px solid #2a3b54", borderRadius: 8, padding: 11, color: "#edf3fc" }}>
            <option value="">Seleccionar paquete</option>
            {data.packages.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name} · {durationLabel(p.duration_minutes)} · {money(p.price)}</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 7, marginTop: 14, color: "#9eb0c8", fontSize: 11 }}>Cantidad
          <input type="number" min="1" max="50" value={quantity} onChange={e => setQuantity(e.target.value)} style={{ background: "#0a1422", border: "1px solid #2a3b54", borderRadius: 8, padding: 11, color: "#edf3fc" }}/>
        </label>
        <button className="primary" style={{ marginTop: 16, width: "100%" }} disabled={saving || !data.settings.ether8_hotspot_ready || !data.settings.agent_ticket_support_ready || !data.packages.some(p => p.active)} onClick={() => void createTickets()}>{saving ? "Generando…" : "Generar tickets"}</button>
        <p className="muted" style={{ marginTop: 12 }}>El código se ingresa como usuario y también como contraseña. El tiempo comienza al primer acceso y vence de forma continua, aunque el cliente se desconecte.</p>
      </article>
    </div>

    <article className="panel" style={{ marginBottom: 18 }}>
      <div className="panelHead"><div><span className="eyebrow">PAQUETES CONFIGURADOS</span><h2>Planes de tickets</h2></div></div>
      <div className="tableWrap"><table><thead><tr><th>Paquete</th><th>Duración</th><th>Velocidad</th><th>Precio</th><th>Estado</th><th>Acción</th></tr></thead><tbody>
        {data.packages.map(p => <tr key={p.id}><td>{p.name}</td><td>{durationLabel(p.duration_minutes)}</td><td>{p.download_mbps}/{p.upload_mbps} Mbps</td><td>{money(p.price)}</td><td><span className={p.active ? "pill active" : "pill"}>{p.active ? "Activo" : "Inactivo"}</span></td><td><button className="smallAction" disabled={saving} onClick={() => void post({ action: "set_package_active", id: p.id, active: !p.active })}>{p.active ? "Desactivar" : "Activar"}</button></td></tr>)}
      </tbody></table>{!data.packages.length && <p className="muted tableEmpty">Todavía no hay paquetes de tickets.</p>}</div>
    </article>

    <article className="panel">
      <div className="panelHead"><div><span className="eyebrow">CONTROL DE VOUCHERS</span><h2>Tickets emitidos</h2></div><span className="status">{data.tickets.length} registros</span></div>
      <div className="tableWrap"><table><thead><tr><th>Código</th><th>Paquete</th><th>Precio</th><th>Estado</th><th>Inicio</th><th>Vencimiento</th><th>Acción</th></tr></thead><tbody>
        {data.tickets.map(t => {
          const p = data.packages.find(item => item.id === t.package_id);
          return <tr key={t.id}>
            <td><b>{t.username}</b><small className="cellSub">Usuario y contraseña</small></td>
            <td>{p?.name || durationLabel(t.duration_minutes)}<small className="cellSub">{t.download_mbps}/{t.upload_mbps} Mbps</small></td>
            <td>{money(t.price)}</td>
            <td><span className={"pill " + (t.status === "ready" || t.status === "active" ? "active" : t.status === "failed" ? "suspended" : "")}>{statusLabels[t.status] || t.status}</span>{t.last_error && <small className="cellSub">{t.last_error}</small>}</td>
            <td>{t.started_at ? new Date(t.started_at).toLocaleString() : "Aún no usado"}</td>
            <td>{t.expires_at ? new Date(t.expires_at).toLocaleString() : "—"}</td>
            <td>{["ready", "active"].includes(t.status) ? <button className="smallAction" disabled={saving} onClick={() => void revoke(t)}><Ban size={12}/> Revocar</button> : "—"}</td>
          </tr>;
        })}
      </tbody></table>{!data.tickets.length && <p className="muted tableEmpty">Todavía no se han generado tickets.</p>}</div>
    </article>

    <p className="muted" style={{ marginTop: 18, fontSize: 11 }}>GHOSTFASTSYSTEM ISP · Módulo de tickets aislado · No modifica ether5, ether6, ether10, WAN, clientes PPPoE ni el agente V2 existente.</p>
  </main>;
}
