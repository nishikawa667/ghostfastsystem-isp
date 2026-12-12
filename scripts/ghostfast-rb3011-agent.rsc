# GhostFast ISP - Instalador seguro agente v2 para MikroTik RB3011
# RouterOS 6.49.19
# No modifica interfaces, IP, bridges, PPPoE ni Hotspot.
# Prueba v2 primero; solo si responde correctamente cambia el scheduler.

:global gfsAgentToken
:global gfsAgentV2Ok
:if ([:len $gfsAgentToken] < 32) do={ :error "Falta gfsAgentToken global. No se modifico ningun scheduler." }
:set gfsAgentV2Ok false

/system script remove [find where name="ghostfast-agent-v2"]
/system scheduler remove [find where name="ghostfast-agent-v2-scheduler"]

/system script add name="ghostfast-agent-v2" policy=ftp,read,write,test source={
    :global gfsAgentToken
    :global gfsAgentV2Ok
    :set gfsAgentV2Ok false
    :local token $gfsAgentToken
    :local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"
    :local identity [/system identity get name]
    :local version [/system resource get version]
    :local uptime [/system resource get uptime]
    :local cpu [/system resource get cpu-load]
    :local memoryFree [/system resource get free-memory]

    :local interfacesJson "["
    :local separator ""
    :foreach i in=[/interface find] do={
        :local ifName [/interface get $i name]
        :local ifType [/interface get $i type]
        :local ifRunning [/interface get $i running]
        :local ifDisabled [/interface get $i disabled]
        :set interfacesJson ($interfacesJson . $separator . "{\"name\":\"" . $ifName . "\",\"type\":\"" . $ifType . "\",\"running\":" . $ifRunning . ",\"disabled\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")
    :local payload ("{\"router_key\":\"rb3011-main\",\"agent_version\":\"2\",\"identity\":\"" . $identity . "\",\"version\":\"" . $version . "\",\"uptime\":\"" . $uptime . "\",\"cpu\":" . $cpu . ",\"memory_free\":" . $memoryFree . ",\"interfaces\":" . $interfacesJson . "}")

    :do {
        :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value check-certificate=no]
        :local responseBody ($response->"data")
        :if ([:len $responseBody] = 0) do={ :error "empty_agent_response" }
        :local executeCommands [:parse $responseBody]
        $executeCommands
        :set gfsAgentV2Ok true
        :log info ("GhostFast: agente v2 confirmado - " . $identity)
    } on-error={
        :set gfsAgentV2Ok false
        :log error "GhostFast: v2 no confirmado; se conserva el agente anterior"
    }
}

/system script run ghostfast-agent-v2

:if ($gfsAgentV2Ok = true) do={
    :local old1 [/system scheduler find where name="ghostfast-agent-scheduler"]
    :local old2 [/system scheduler find where name="gfs-isp-agent-scheduler"]
    :if ([:len $old1] > 0) do={ /system scheduler set $old1 disabled=yes }
    :if ([:len $old2] > 0) do={ /system scheduler set $old2 disabled=yes }
    /system scheduler add name="ghostfast-agent-v2-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent-v2" policy=ftp,read,write,test
    :log warning "GhostFast: v2 activo; scheduler anterior deshabilitado como respaldo"
} else={
    :error "V2 no paso la prueba. El agente anterior permanece sin cambios."
}
