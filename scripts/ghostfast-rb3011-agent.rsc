# GhostFast ISP - Instalador de agente para MikroTik RB3011
# Compatible con RouterOS 6.49.19.
# Sustituya los dos marcadores __PEGAR_TOKEN_GHOSTFAST__ por el token vigente.

:local token "__PEGAR_TOKEN_GHOSTFAST__"
:local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"

:if ([:len $token] < 32) do={ :error "Configure el token GhostFast antes de instalar" }

# No modifica interfaces, direcciones, rutas, PPPoE ni Hotspot.
:if ([:len [/system script find where name="ghostfast-agent"]] > 0) do={ /system script remove [find where name="ghostfast-agent"] }
:if ([:len [/system scheduler find where name="ghostfast-agent-scheduler"]] > 0) do={ /system scheduler remove [find where name="ghostfast-agent-scheduler"] }

/system script add name="ghostfast-agent" policy=ftp,read,write,test source={
    :local token "__PEGAR_TOKEN_GHOSTFAST__"
    :local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"
    :local identity [/system identity get name]
    :local version [/system resource get version]
    :local uptime [/system resource get uptime]
    :local cpu [/system resource get cpu-load]
    :local memoryFree [/system resource get free-memory]

    :local interfacesJson "["
    :local separator ""
    :foreach item in=[/interface print as-value] do={
        :local ifName ($item->"name")
        :local ifType ($item->"type")
        :local ifRunning ($item->"running")
        :local ifDisabled ($item->"disabled")
        :set interfacesJson ($interfacesJson . $separator . "{\"name\":\"" . $ifName . "\",\"type\":\"" . $ifType . "\",\"running\":" . $ifRunning . ",\"disabled\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")

    :local payload ("{\"router_key\":\"rb3011-main\",\"identity\":\"" . $identity . "\",\"version\":\"" . $version . "\",\"uptime\":\"" . $uptime . "\",\"cpu\":" . $cpu . ",\"memory_free\":" . $memoryFree . ",\"interfaces\":" . $interfacesJson . "}")
    :do {
        /tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload keep-result=no check-certificate=no
        :log info ("GhostFast: telemetria real enviada - " . $identity)
    } on-error={
        :log error "GhostFast: fallo de telemetria. Revise internet, DNS, HTTPS y token."
    }
}

/system scheduler add name="ghostfast-agent-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent" policy=ftp,read,write,test
/system script run ghostfast-agent
