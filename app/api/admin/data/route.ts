import { NextRequest, NextResponse } from "next/server";
import { adminDb, encryptSubscriberPassword, isAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function GET(req: NextRequest) {
  if (!isAdmin(req)) return fail("unauthorized", 401);
  try {
    const db = adminDb();
    const [plans, customers, commands, router, notices] = await Promise.all([
      db.from("isp_plans").select("id,name,download_mbps,upload_mbps,burst_download_mbps,burst_upload_mbps,price,active,created_at").order("created_at", { ascending: false }),
      db.from("isp_customers").select("id,full_name,document_number,phone,service_type,username,ip_address,mac_address,plan_id,status,expires_at,notes,created_at,updated_at").order("created_at", { ascending: false }),
      db.from("router_commands").select("id,command,status,result,created_at,completed_at").eq("router_key", "rb3011-main").order("created_at", { ascending: false }).limit(30),
      db.from("routers").select("online,last_seen,identity,version,active_hotspot_sessions,active_pppoe_sessions,sessions_seen_at").eq("router_key", "rb3011-main").maybeSingle(),
      db.from("isp_notices").select("id,title,body,target_type,customer_id,published_at,expires_at,created_at").order("created_at", { ascending: false }).limit(100),
    ]);
    const error = plans.error || customers.error || commands.error || router.error || notices.error;
    if (error) return fail(error.message, 503);
    return NextResponse.json({ plans: plans.data || [], customers: customers.data || [], commands: commands.data || [], router: router.data || null, notices: notices.data || [] });
  } catch { return fail("admin_data_failed", 503); }
}

export async function POST(req: NextRequest) {
  if (!isAdmin(req)) return fail("unauthorized", 401);
  try {
    const body = await req.json();
    const db = adminDb();

    if (body.action === "create_plan") {
      const name = String(body.name || "").trim().slice(0, 48);
      const download = Number(body.download_mbps), upload = Number(body.upload_mbps), price = Number(body.price || 0);
      const burstDownload = body.burst_download_mbps == null || body.burst_download_mbps === "" ? null : Number(body.burst_download_mbps);
      const burstUpload = body.burst_upload_mbps == null || body.burst_upload_mbps === "" ? null : Number(body.burst_upload_mbps);
      if (!name || !Number.isFinite(download) || !Number.isFinite(upload) || download <= 0 || upload <= 0 || !Number.isFinite(price) || price < 0) return fail("invalid_plan");
      if ((burstDownload != null && (!Number.isFinite(burstDownload) || burstDownload < download)) || (burstUpload != null && (!Number.isFinite(burstUpload) || burstUpload < upload))) return fail("invalid_burst");
      const { data, error } = await db.from("isp_plans").insert({ name, download_mbps: download, upload_mbps: upload, burst_download_mbps: burstDownload, burst_upload_mbps: burstUpload, price, active: true }).select("id,name,download_mbps,upload_mbps,burst_download_mbps,burst_upload_mbps,price,active").single();
      if (error) return fail(error.message, 409);
      const profileName = "gfs_" + data.id.replace(/-/g, "").slice(0, 12);
      const burst = burstDownload != null && burstUpload != null
        ? ` ${burstUpload}M/${burstDownload}M ${upload}M/${download}M 10s/10s`
        : "";
      const rateLimit = `${upload}M/${download}M${burst}`;
      const { error: queueError } = await db.from("router_commands").insert([
        { router_key: "rb3011-main", command: "plan_profile_create", payload: { plan_id: data.id, plan_name: name, service_type: "pppoe", profile_name: profileName, rate_limit: rateLimit } },
        { router_key: "rb3011-main", command: "plan_profile_create", payload: { plan_id: data.id, plan_name: name, service_type: "hotspot", profile_name: profileName, rate_limit: rateLimit } },
      ]);
      if (queueError) {
        await db.from("isp_plans").delete().eq("id", data.id);
        return fail("plan_sync_queue_failed: " + queueError.message, 503);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "plan_profiles_queued", details: { plan_id: data.id, profile_name: profileName, rate_limit: rateLimit } });
      return NextResponse.json({ ok: true, plan: data, message: "Plan guardado; perfiles Hotspot y PPPoE enviados al MikroTik." });
    }

    if (body.action === "update_plan") {
      const id = String(body.id || "");
      const name = String(body.name || "").trim().slice(0, 48);
      const download = Number(body.download_mbps), upload = Number(body.upload_mbps), price = Number(body.price || 0);
      const burstDownload = body.burst_download_mbps == null || body.burst_download_mbps === "" ? null : Number(body.burst_download_mbps);
      const burstUpload = body.burst_upload_mbps == null || body.burst_upload_mbps === "" ? null : Number(body.burst_upload_mbps);
      if (!/^[0-9a-f-]{36}$/i.test(id) || !name || !Number.isFinite(download) || !Number.isFinite(upload) || download <= 0 || upload <= 0 || !Number.isFinite(price) || price < 0) return fail("invalid_plan");
      if ((burstDownload != null && (!Number.isFinite(burstDownload) || burstDownload < download)) || (burstUpload != null && (!Number.isFinite(burstUpload) || burstUpload < upload))) return fail("invalid_burst");
      const { data: current, error: readError } = await db.from("isp_plans").select("*").eq("id", id).single();
      if (readError || !current) return fail("plan_not_found", 404);
      const values = { name, download_mbps: download, upload_mbps: upload, burst_download_mbps: burstDownload, burst_upload_mbps: burstUpload, price };
      const { error: updateError } = await db.from("isp_plans").update(values).eq("id", id);
      if (updateError) return fail(updateError.message, 409);
      const profileName = "gfs_" + id.replace(/-/g, "").slice(0, 12);
      const burst = burstDownload != null && burstUpload != null ? ` ${burstUpload}M/${burstDownload}M ${upload}M/${download}M 10s/10s` : "";
      const rateLimit = `${upload}M/${download}M${burst}`;
      const { error: queueError } = await db.from("router_commands").insert(["pppoe", "hotspot"].map((service_type) => ({
        router_key: "rb3011-main", command: "plan_profile_create",
        payload: { plan_id: id, plan_name: name, service_type, profile_name: profileName, rate_limit: rateLimit },
      })));
      if (queueError) {
        await db.from("isp_plans").update({
          name: current.name, download_mbps: current.download_mbps, upload_mbps: current.upload_mbps,
          burst_download_mbps: current.burst_download_mbps, burst_upload_mbps: current.burst_upload_mbps, price: current.price,
        }).eq("id", id);
        return fail("plan_sync_queue_failed: " + queueError.message, 503);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "plan_updated_profiles_queued", details: { plan_id: id, profile_name: profileName, rate_limit: rateLimit } });
      return NextResponse.json({ ok: true, message: "Plan actualizado. Los perfiles Hotspot y PPPoE recibirán las nuevas velocidades automáticamente; los clientes que usan el perfil conservarán su conexión." });
    }

    if (body.action === "delete_plan") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("invalid_plan");
      const { data: plan, error: planError } = await db.from("isp_plans").select("id,name").eq("id", id).single();
      if (planError || !plan) return fail("plan_not_found", 404);
      const { data: assigned, error: customerError } = await db.from("isp_customers").select("id").eq("plan_id", id).limit(1);
      if (customerError) return fail("plan_customer_check_failed", 503);
      if (assigned?.length) return fail("plan_in_use_reassign_customers_first", 409);
      const profileName = "gfs_" + id.replace(/-/g, "").slice(0, 12);
      const { error: queueError } = await db.from("router_commands").insert(["pppoe", "hotspot"].map((service_type) => ({
        router_key: "rb3011-main", command: "plan_profile_delete",
        payload: { plan_id: id, plan_name: plan.name, service_type, profile_name: profileName },
      })));
      if (queueError) return fail("plan_delete_queue_failed: " + queueError.message, 503);
      const { error: deleteError } = await db.from("isp_plans").delete().eq("id", id);
      if (deleteError) {
        await db.from("router_commands").delete().eq("router_key", "rb3011-main")
          .eq("command", "plan_profile_delete").contains("payload", { plan_id: id }).eq("status", "pending");
        return fail("plan_delete_failed: " + deleteError.message, 409);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "plan_deleted_profiles_cleanup_queued", details: { plan_id: id, plan_name: plan.name, profile_name: profileName } });
      return NextResponse.json({ ok: true, message: "Plan eliminado del sistema. La eliminación de sus perfiles Hotspot y PPPoE quedó en cola; no se tocaron clientes ni otros perfiles." });
    }

    if (body.action === "sync_all_plans") {
      const { data: router, error: routerError } = await db.from("routers")
        .select("online,agent_version").eq("router_key", "rb3011-main").maybeSingle();
      if (routerError) return fail("router_status_unavailable", 503);
      if (!router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);

      const { data: plans, error: plansError } = await db.from("isp_plans")
        .select("id,name,download_mbps,upload_mbps,burst_download_mbps,burst_upload_mbps")
        .order("created_at", { ascending: true });
      if (plansError) return fail("plans_read_failed: " + plansError.message, 503);
      if (!plans?.length) return NextResponse.json({ ok: true, message: "No hay planes registrados para sincronizar." });

      const commands = plans.flatMap((plan) => {
        const profileName = "gfs_" + plan.id.replace(/-/g, "").slice(0, 12);
        const upload = Number(plan.upload_mbps);
        const download = Number(plan.download_mbps);
        const burst = plan.burst_download_mbps != null && plan.burst_upload_mbps != null
          ? ` ${Number(plan.burst_upload_mbps)}M/${Number(plan.burst_download_mbps)}M ${upload}M/${download}M 10s/10s`
          : "";
        const rateLimit = `${upload}M/${download}M${burst}`;
        return (["pppoe", "hotspot"] as const).map((service_type) => ({
          router_key: "rb3011-main",
          command: "plan_profile_create",
          payload: { plan_id: plan.id, plan_name: plan.name, service_type, profile_name: profileName, rate_limit: rateLimit },
        }));
      });

      const { error: queueError } = await db.from("router_commands").insert(commands);
      if (queueError) return fail("plan_sync_queue_failed: " + queueError.message, 503);
      await db.from("router_audit").insert({
        router_key: "rb3011-main", actor: "admin", action: "all_plan_profiles_sync_queued",
        details: { plans_count: plans.length, profiles_count: commands.length, services: ["hotspot", "pppoe"] },
      });
      return NextResponse.json({
        ok: true,
        message: `Sincronización enviada: ${plans.length} planes para Hotspot (ether5 y ether10) y PPPoE (ether6). El MikroTik confirmará cada perfil.`,
      });
    }

    if (body.action === "set_plan_active") {
      const { error } = await db.from("isp_plans").update({ active: !!body.active }).eq("id", body.id);
      if (error) return fail(error.message, 409);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "create_customer") {
      const fullName = String(body.full_name || "").trim().slice(0, 100);
      const username = String(body.username || "").trim().slice(0, 64);
      const password = String(body.password || "");
      const serviceType = String(body.service_type || "");
      const planId = String(body.plan_id || "");
      if (!fullName || !/^[A-Za-z0-9_.@-]{3,64}$/.test(username) || password.length < 8 || password.length > 64 || !["hotspot", "pppoe"].includes(serviceType) || !planId) return fail("invalid_customer");
      const { data: plan, error: planError } = await db.from("isp_plans").select("id,name,download_mbps,upload_mbps,burst_download_mbps,burst_upload_mbps,active").eq("id", planId).single();
      if (planError || !plan || !plan.active) return fail("plan_not_available", 409);
      const encrypted = encryptSubscriberPassword(password);
      const { data: customer, error: customerError } = await db.from("isp_customers").insert({
        full_name: fullName, document_number: body.document_number ? String(body.document_number).slice(0, 40) : null,
        phone: body.phone ? String(body.phone).slice(0, 40) : null, service_type: serviceType,
        username, password_secret: encrypted, plan_id: planId, status: "pending",
        notes: body.notes ? String(body.notes).slice(0, 500) : null,
      }).select("id,full_name,service_type,username,plan_id,status").single();
      if (customerError) return fail(customerError.message, 409);
      const profileName = "gfs_" + plan.id.replace(/-/g, "").slice(0, 12);
      const uploadRate = Number(plan.upload_mbps);
      const downloadRate = Number(plan.download_mbps);
      const burst = plan.burst_download_mbps && plan.burst_upload_mbps
        ? ` ${Number(plan.burst_upload_mbps)}M/${Number(plan.burst_download_mbps)}M ${uploadRate}M/${downloadRate}M 10s/10s`
        : "";
      const rateLimit = `${uploadRate}M/${downloadRate}M${burst}`;
      const { error: commandError } = await db.from("router_commands").insert({
        router_key: "rb3011-main", command: "customer_create",
        payload: { customer_id: customer.id, service_type: serviceType, username, password_secret: encrypted, profile_name: profileName, rate_limit: rateLimit, comment: fullName },
      });
      if (commandError) {
        await db.from("isp_customers").delete().eq("id", customer.id);
        return fail("command_queue_failed: " + commandError.message, 503);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "customer_create_queued", details: { customer_id: customer.id, username, service_type: serviceType, plan_id: planId } });
      return NextResponse.json({ ok: true, customer, message: "Cliente guardado; esperando confirmación del MikroTik." });
    }

    if (body.action === "update_customer") {
      const id = String(body.id || "");
      const fullName = String(body.full_name || "").trim().slice(0, 100);
      const username = String(body.username || "").trim().slice(0, 64);
      const password = String(body.password || "");
      const planId = String(body.plan_id || "");
      if (!id || !fullName || !/^[A-Za-z0-9_.@-]{3,64}$/.test(username) || (password && (password.length < 8 || password.length > 64)) || !planId) return fail("invalid_customer");
      const { data: current, error: currentError } = await db.from("isp_customers").select("id,username,service_type,status").eq("id", id).single();
      if (currentError || !current) return fail("customer_not_found", 404);
      if (current.status === "cancelled") return fail("customer_cancelled", 409);
      if (!["hotspot", "pppoe"].includes(current.service_type)) return fail("unsupported_customer_service", 409);
      const { data: plan, error: planError } = await db.from("isp_plans").select("id,name,download_mbps,upload_mbps,burst_download_mbps,burst_upload_mbps,active").eq("id", planId).single();
      if (planError || !plan || !plan.active) return fail("plan_not_available", 409);
      const profileName = "gfs_" + plan.id.replace(/-/g, "").slice(0, 12);
      const uploadRate = Number(plan.upload_mbps), downloadRate = Number(plan.download_mbps);
      const burst = plan.burst_download_mbps && plan.burst_upload_mbps ? ` ${Number(plan.burst_upload_mbps)}M/${Number(plan.burst_download_mbps)}M ${uploadRate}M/${downloadRate}M 10s/10s` : "";
      const rateLimit = `${uploadRate}M/${downloadRate}M${burst}`;
      const update: Record<string, unknown> = {
        full_name: fullName, username, plan_id: planId,
        document_number: body.document_number ? String(body.document_number).slice(0, 40) : null,
        phone: body.phone ? String(body.phone).slice(0, 40) : null,
        status: "pending", updated_at: new Date().toISOString(),
      };
      if (password) update.password_secret = encryptSubscriberPassword(password);
      const { error: updateError } = await db.from("isp_customers").update(update).eq("id", id);
      if (updateError) return fail(updateError.message, 409);
      const payload: Record<string, unknown> = {
        customer_id: id, service_type: current.service_type, username,
        old_username: current.username, profile_name: profileName, rate_limit: rateLimit, comment: fullName,
      };
      if (password) payload.password_secret = update.password_secret;
      const { error: queueError } = await db.from("router_commands").insert({
        router_key: "rb3011-main", command: "customer_update", payload,
      });
      if (queueError) {
        await db.from("isp_customers").update({ status: current.status, updated_at: new Date().toISOString() }).eq("id", id);
        return fail("command_queue_failed: " + queueError.message, 503);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "customer_update_queued", details: { customer_id: id, username, plan_id: planId } });
      return NextResponse.json({ ok: true, message: "Edición y cambio de velocidad enviados al MikroTik. El cliente quedará pendiente hasta la confirmación." });
    }

    if (body.action === "delete_customer") {
      const id = String(body.id || "");
      if (!id) return fail("invalid_customer");
      const { data: customer, error } = await db.from("isp_customers").select("id,username,service_type,status").eq("id", id).single();
      if (error || !customer) return fail("customer_not_found", 404);
      if (!customer.username || !["hotspot", "pppoe"].includes(customer.service_type)) return fail("unsupported_customer_service", 409);
      const { error: queueError } = await db.from("router_commands").insert({
        router_key: "rb3011-main", command: "customer_delete",
        payload: { customer_id: customer.id, username: customer.username, service_type: customer.service_type },
      });
      if (queueError) return fail("command_queue_failed: " + queueError.message, 503);
      // Remove the customer from GhostFast immediately. The queued command is
      // independent of the customer row and survives while the router is offline.
      const { error: deleteError } = await db.from("isp_customers").delete().eq("id", id);
      if (deleteError) {
        await db.from("router_commands").delete()
          .eq("router_key", "rb3011-main")
          .eq("command", "customer_delete")
          .contains("payload", { customer_id: id })
          .eq("status", "pending");
        return fail("customer_delete_failed: " + deleteError.message, 503);
      }
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "customer_deleted_system_router_cleanup_queued", details: { customer_id: id, username: customer.username, service_type: customer.service_type } });
      return NextResponse.json({ ok: true, message: "Cliente eliminado de GhostFast. La limpieza del MikroTik quedó en cola y se ejecutará automáticamente cuando el router esté conectado." });
    }

    if (body.action === "set_customer_expiry") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("invalid_customer");
      let expiresAt: string | null = null;
      if (body.expires_at != null && body.expires_at !== "") {
        const parsed = new Date(String(body.expires_at));
        if (!Number.isFinite(parsed.getTime())) return fail("invalid_expiry_date");
        expiresAt = parsed.toISOString();
      }
      const { data: customer, error: customerError } = await db.from("isp_customers")
        .select("id,username,service_type,status").eq("id", id).single();
      if (customerError || !customer) return fail("customer_not_found", 404);
      if (customer.status === "cancelled") return fail("customer_cancelled", 409);
      const { error: updateError } = await db.from("isp_customers")
        .update({ expires_at: expiresAt, updated_at: new Date().toISOString() }).eq("id", id);
      if (updateError) return fail("customer_expiry_update_failed", 503);
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "customer_expiry_updated", details: { customer_id: id, username: customer.username, service_type: customer.service_type, expires_at: expiresAt } });
      return NextResponse.json({ ok: true, message: expiresAt ? "Fecha límite guardada. El agente existente ejecutará el corte al vencer y confirmará el resultado." : "Fecha límite de corte eliminada." });
    }

    if (body.action === "create_notice") {
      const title = String(body.title || "").trim().slice(0, 120);
      const message = String(body.body || "").trim().slice(0, 2000);
      const targetType = String(body.target_type || "all");
      const customerId = body.customer_id == null || body.customer_id === "" ? null : String(body.customer_id);
      if (title.length < 2 || message.length < 2 || !["all", "hotspot", "pppoe", "customer"].includes(targetType)) return fail("invalid_notice");
      if ((targetType === "customer" && !/^[0-9a-f-]{36}$/i.test(customerId || "")) || (targetType !== "customer" && customerId)) return fail("invalid_notice_target");
      if (targetType === "customer") {
        const { data: target, error: targetError } = await db.from("isp_customers").select("id").eq("id", customerId).single();
        if (targetError || !target) return fail("notice_customer_not_found", 404);
      }
      let noticeExpires: string | null = null;
      if (body.expires_at) {
        const parsed = new Date(String(body.expires_at));
        if (!Number.isFinite(parsed.getTime())) return fail("invalid_notice_expiry");
        noticeExpires = parsed.toISOString();
      }
      const { data: created, error: createError } = await db.from("isp_notices").insert({ title, body: message, target_type: targetType, customer_id: customerId, expires_at: noticeExpires }).select("id,title,body,target_type,customer_id,published_at,expires_at,created_at").single();
      if (createError) return fail("notice_create_failed: " + createError.message, 503);
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "isp_notice_published", details: { notice_id: created.id, target_type: targetType, customer_id: customerId } });
      return NextResponse.json({ ok: true, notice: created, message: "Aviso publicado en la página de avisos para los clientes seleccionados. No se envió por WhatsApp." });
    }

    if (body.action === "set_customer_status") {
      const status = String(body.status || "");
      if (!["active", "suspended"].includes(status)) return fail("invalid_status");
      const { data: customer, error } = await db.from("isp_customers").select("id,username,service_type,expires_at").eq("id", body.id).single();
      if (error || !customer) return fail("customer_not_found", 404);
      const { error: qError } = await db.from("router_commands").insert({
        router_key: "rb3011-main", command: "customer_status",
        payload: { customer_id: customer.id, username: customer.username, service_type: customer.service_type, disabled: status === "suspended" },
      });
      if (qError) return fail("command_queue_failed", 503);
      const clearExpiredCutoff = status === "active" && customer.expires_at && new Date(customer.expires_at).getTime() <= Date.now();
      await db.from("isp_customers").update({ status: "pending", ...(clearExpiredCutoff ? { expires_at: null } : {}), updated_at: new Date().toISOString() }).eq("id", body.id);
      await db.from("router_audit").insert({ router_key: "rb3011-main", actor: "admin", action: "customer_status_queued", details: { customer_id: customer.id, requested_status: status } });
      return NextResponse.json({ ok: true, message: "Cambio enviado a la cola del MikroTik." });
    }

    if (body.action === "set_interface_disabled") {
      const name = String(body.name || "").trim();
      if (!/^[A-Za-z0-9_.-]{1,32}$/.test(name) || typeof body.disabled !== "boolean") return fail("invalid_interface");
      const { data: router, error: routerError } = await db.from("routers")
        .select("online,agent_version").eq("router_key", "rb3011-main").maybeSingle();
      if (routerError || !router?.online) return fail("router_offline", 409);
      if (router.agent_version !== "2") return fail("agent_v2_required", 409);
      const { error: queueError } = await db.from("router_commands").insert({
        router_key: "rb3011-main",
        command: "interface_set_disabled",
        payload: { name, disabled: body.disabled },
      });
      if (queueError) return fail("command_queue_failed", 503);
      await db.from("router_audit").insert({
        router_key: "rb3011-main", actor: "admin",
        action: "interface_set_disabled_queued",
        details: { name, disabled: body.disabled },
      });
      return NextResponse.json({ ok: true, message: "Cambio enviado al MikroTik; esperando confirmación." });
    }

    return fail("unknown_action");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "admin_operation_failed", 500);
  }
}
