# GhostFast ISP - Instalador de agente para MikroTik RB3011
# RouterOS 6.49.19. Pegue el bloque completo en Terminal.
# Reemplace __PEGAR_TOKEN_GHOSTFAST__ por el token privado entregado por el panel.
:local token "__PEGAR_TOKEN_GHOSTFAST__"
:local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"

:if ([:len $token] < 32) do={ :error "Configure el token GhostFast antes de instalar" }

:if ([:len [/system script find where name="ghostfast-agent"]] > 0) do={ /system script remove [find where name="ghostfast-agent"] }
:if ([:len [/system scheduler find where name="ghostfast-agent-scheduler"]] > 0) do={ /system scheduler remove [find where name="ghostfast-agent-scheduler"] }

/system script add name="ghostfast-agent" policy=read,write,test source={
    :local token "__PEGAR_TOKEN_GHOSTFAST__"
    :local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"
    :local identity [/system identity get name]
    :local version [/system resource get version]
    :local uptime [/system resource get uptime]
    :local cpu [/system resource get cpu-load]
    :local memoryFree [/system resource get free-memory]
    :local payload ("{\"router_key\":\"rb3011-main\",\"identity\":\"" . $identity . "\",\"version\":\"" . $version . "\",\"uptime\":\"" . $uptime . "\",\"cpu\":" . $cpu . ",\"memory_free\":" . $memoryFree . ",\"interfaces\":[]}")
    :do {
        /tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value keep-result=no check-certificate=yes
        :log info ("GhostFast: heartbeat enviado - " . $identity)
    } on-error={
        :log error "GhostFast: heartbeat fallo. Revise internet, DNS, HTTPS y token."
    }
}

/system scheduler add name="ghostfast-agent-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent" policy=read,write,test
/system script run ghostfast-agent
