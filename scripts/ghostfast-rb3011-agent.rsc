# GhostFast ISP - Agente remoto para MikroTik RB3011
# Compatible con RouterOS 6.49.19
# No modifica interfaces, puertos, PPPoE ni Hotspot al instalar.
# Mantiene activo el agente anterior para permitir rollback.

:global gfsAgentToken
:if ([:len $gfsAgentToken] < 32) do={ :error "Configure gfsAgentToken antes de importar este agente" }

/system script remove [find where name="ghostfast-agent-v2"]
/system scheduler remove [find where name="ghostfast-agent-v2-scheduler"]

/system script add name="ghostfast-agent-v2" policy=ftp,read,write,test source={
    :global gfsAgentToken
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
        :set interfacesJson ($interfacesJson . $separator . "{\\"name\\":\\"" . $ifName . "\\",\\"type\\":\\"" . $ifType . "\\",\\"running\\":" . $ifRunning . ",\\"disabled\\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")
    :local payload ("{\\"router_key\\":\\"rb3011-main\\",\\"agent_version\\":\\"2\\",\\"identity\\":\\"" . $identity . "\\",\\"version\\":\\"" . $version . "\\",\\"uptime\\":\\"" . $uptime . "\\",\\"cpu\\":" . $cpu . ",\\"memory_free\\":" . $memoryFree . ",\\"interfaces\\":" . $interfacesJson . "}")

    :do {
        :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value check-certificate=no]
        :local responseBody ($response->"data")
        :if ([:len $responseBody] > 0) do={
            :local executeCommands [:parse $responseBody]
            $executeCommands
        }
        :log info ("GhostFast: agente v2 heartbeat correcto - " . $identity)
    } on-error={
        :log error "GhostFast: fallo de heartbeat o ejecucion de ordenes"
    }
}

/system scheduler add name="ghostfast-agent-v2-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent-v2" policy=ftp,read,write,test
/system script run ghostfast-agent-v2
