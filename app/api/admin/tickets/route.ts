import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminDb, encryptSubscriberPassword, isAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function getRouterState(db: ReturnType<typeof adminDb>) {
  return db.from("routers")
    .select("online,agent_version,last_seen")
    .eq("router_key", "rb3011-main")
    .maybeSingle();
}

function makeTicketCode() {
  return "GFS" + randomBytes(5).toString("hex").toUpperCase();
}

export async function GET(req: NextRequest) {
  if (!isAdmin(req)) return fail("unauthorized", 401);
  try {
    const db = adminDb();
    const [packages, tickets, settings, router] = await Promise.all([
      db.from("gfs_ticket_packages")
        .select("id,name,duration_minutes,price,download_mbps,upload_mbps,active,created_at")
        .order("created_at", { ascending: false }),
      db.from("gfs_tickets")
        .select("id,username,package_id,duration_minutes,price,download_mbps,upload_mbps,status,started_at,expires_at,last_error,created_at")
        .order("created_at", { ascending: false })
        .limit(200),
      db.from("gfs_ticket_settings")
        .select("ether8_hotspot_ready,agent_ticket_support_ready,updated_at")
        .eq("id", 1)
        .single(),
      getRouterState(db),
    ]);
    const error = packages.error || tickets.error || settings.error || router.error;
    if (error) return fail(error.message, 503);
    return NextResponse.json({
      packages: packages.data || [],
      tickets: tickets.data || [],
      settings: settings.data || { ether8_hotspot_ready: false, agent_ticket_support_ready: false },
      router: router.data || null,
    });
  } catch {
    return fail("ticket_data_failed", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isAdmin(req)) return fail("unauthorized", 401);
  try {
    const body = await req.json();
    const db = adminDb();

    if (body.action === "create_package") {
      const name = String(body.name || "").trim().slice(0, 60);
      const durationMinutes = Number(body.duration_minutes);
      const price = Number(body.price);
      const download = Number(body.download_mbps);
      const upload = Number(body.upload_mbps);
      if (!name || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 10080 ||
          !Number.isFinite(price) || price < 0 || !Number.isFinite(download) || download <= 0 ||
          !Number.isFinite(upload) || upload <= 0) return fail("invalid_ticket_package");
      const { data, error } = await db.from("gfs_ticket_packages").insert({
        name, duration_minutes: durationMinutes, price, download_mbps: download, upload_mbps: upload, active: true,
      }).select("id,name,duration_minutes,price,download_mbps,upload_mbps,active,created_at").single();
      if (error) return fail(error.message, 409);
      return NextResponse.json({ ok: true, package: data, message: "Paquete de tickets creado." });
    }

    if (body.action === "set_package_active") {
      if (typeof body.active !== "boolean" || typeof body.id !== "string") return fail("invalid_package");
      const { error } = await db.from("gfs_ticket_packages").update({ active: body.active }).eq("id", body.id);
      if (error) return fail(error.message, 409);
      return NextResponse.json({ ok: true, message: "Estado del paquete actualizado." });
    }

    if (body.action === "set_port_ready") {
      if (body.ready !== true) return fail("invalid_port_confirmation");
      const { data: router, error: routerError } = await getRouterState(db);
      if (routerError || !router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);
      const { error } = await db.from("gfs_ticket_settings")
        .update({ ether8_hotspot_ready: true, updated_at: new Date().toISOString() })
        .eq("id", 1);
      if (error) return fail(error.message, 503);
      return NextResponse.json({ ok: true, message: "Ether8 marcado como listo. Confirma esta opción únicamente después de probar el Hotspot dedicado." });
    }

    if (body.action === "set_agent_ready") {
      if (body.ready !== true) return fail("invalid_agent_confirmation");
      const { data: router, error: routerError } = await getRouterState(db);
      if (routerError || !router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);
      const { error } = await db.from("gfs_ticket_settings")
        .update({ agent_ticket_support_ready: true, updated_at: new Date().toISOString() })
        .eq("id", 1);
      if (error) return fail(error.message, 503);
      return NextResponse.json({ ok: true, message: "Motor independiente de tickets marcado como verificado." });
    }

    if (body.action === "create_tickets") {
      const packageId = String(body.package_id || "");
      const count = Number(body.count);
      if (!packageId || !Number.isInteger(count) || count < 1 || count > 50) return fail("invalid_ticket_batch");

      const [{ data: settings, error: settingsError }, { data: router, error: routerError }] = await Promise.all([
        db.from("gfs_ticket_settings").select("ether8_hotspot_ready,agent_ticket_support_ready").eq("id", 1).single(),
        getRouterState(db),
      ]);
      if (settingsError || !settings?.ether8_hotspot_ready) return fail("ether8_not_ready", 409);
      if (!settings.agent_ticket_support_ready) return fail("ticket_agent_not_ready", 409);
      if (routerError || !router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);

      const { data: ticketPackage, error: packageError } = await db.from("gfs_ticket_packages")
        .select("id,name,duration_minutes,price,download_mbps,upload_mbps,active")
        .eq("id", packageId).single();
      if (packageError || !ticketPackage || !ticketPackage.active) return fail("package_not_available", 409);

      const profileName = "gfs_ticket_" + ticketPackage.id.replace(/-/g, "").slice(0, 12);
      const rateLimit = String(ticketPackage.upload_mbps) + "M/" + String(ticketPackage.download_mbps) + "M";
      const created: Array<{ id: string; username: string; status: string }> = [];

      for (let i = 0; i < count; i++) {
        let ticket: any = null;
        let code = "";
        for (let attempt = 0; attempt < 5; attempt++) {
          code = makeTicketCode();
          const { data, error } = await db.from("gfs_tickets").insert({
            router_key: "rb3011-main",
            package_id: ticketPackage.id,
            username: code,
            password_secret: encryptSubscriberPassword(code),
            duration_minutes: ticketPackage.duration_minutes,
            price: ticketPackage.price,
            download_mbps: ticketPackage.download_mbps,
            upload_mbps: ticketPackage.upload_mbps,
            status: "queued",
          }).select("id,username,status").single();
          if (!error) { ticket = data; break; }
          if (error.code !== "23505") return fail(error.message, 409);
        }
        if (!ticket) return fail("ticket_code_generation_failed", 503);

        const payload = {
          ticket_id: ticket.id,
          username: ticket.username,
          password_secret: encryptSubscriberPassword(ticket.username),
          profile_name: profileName,
          rate_limit: rateLimit,
          hotspot_server: "hotspot-ether8",
          comment: "GFS-TICKET-" + ticket.id,
        };
        const { data: command, error: commandError } = await db.from("gfs_ticket_commands").insert({
          router_key: "rb3011-main",
          ticket_id: ticket.id,
          command: "ticket_create",
          payload,
        }).select("id").single();

        if (commandError || !command) {
          await db.from("gfs_tickets").delete().eq("id", ticket.id);
          return fail("ticket_command_queue_failed", 503);
        }

        const { error: updateError } = await db.from("gfs_tickets")
          .update({ command_id: command.id, updated_at: new Date().toISOString() })
          .eq("id", ticket.id);
        if (updateError) {
          await db.from("gfs_ticket_commands").update({ status: "cancelled" }).eq("id", command.id);
          await db.from("gfs_tickets").delete().eq("id", ticket.id);
          return fail("ticket_command_link_failed", 503);
        }
        created.push({ id: ticket.id, username: ticket.username, status: "queued" });
      }

      return NextResponse.json({
        ok: true,
        tickets: created,
        message: created.length + " ticket(s) enviados a la cola del MikroTik. El código se usa como usuario y contraseña.",
      });
    }

    if (body.action === "revoke_ticket") {
      const id = String(body.id || "");
      if (!id) return fail("invalid_ticket");
      const [{ data: ticket, error: ticketError }, { data: router, error: routerError }] = await Promise.all([
        db.from("gfs_tickets").select("id,username,status,started_at").eq("id", id).single(),
        getRouterState(db),
      ]);
      if (ticketError || !ticket) return fail("ticket_not_found", 404);
      if (!["ready", "active"].includes(ticket.status)) return fail("ticket_not_revocable", 409);
      if (routerError || !router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);

      const { data: command, error: commandError } = await db.from("gfs_ticket_commands").insert({
        router_key: "rb3011-main",
        ticket_id: ticket.id,
        command: "ticket_revoke",
        payload: { ticket_id: ticket.id, username: ticket.username },
      }).select("id").single();
      if (commandError || !command) return fail("ticket_revoke_queue_failed", 503);

      const { error: updateError } = await db.from("gfs_tickets")
        .update({ status: "revoking", command_id: command.id, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (updateError) {
        await db.from("gfs_ticket_commands").update({ status: "cancelled" }).eq("id", command.id);
        return fail("ticket_revoke_update_failed", 503);
      }
      return NextResponse.json({ ok: true, message: "Revocación enviada al MikroTik." });
    }

    return fail("unknown_action");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "ticket_operation_failed", 500);
  }
}
