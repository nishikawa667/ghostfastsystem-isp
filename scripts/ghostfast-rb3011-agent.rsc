# GhostFast ISP - Agente remoto seguro para MikroTik RB3011
# RouterOS 6.49.19. Telemetria + comandos permitidos.
# No modifica la red durante la instalacion. Solo ejecuta ordenes creadas desde el panel.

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
        :set interfacesJson ($interfacesJson . $separator . "{\"name\":\"" . $ifName . "\",\"type\":\"" . $ifType . "\",\"running\":" . $ifRunning . ",\"disabled\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")
    :local payload ("{\"router_key\":\"rb3011-main\",\"agent_version\":\"2\",\"identity\":\"" . $identity . "\",\"version\":\"" . $version . "\",\"uptime\":\"" . $uptime . "\",\"cpu\":" . $cpu . ",\"memory_free\":" . $memoryFree . ",\"interfaces\":" . $interfacesJson . "}")

    :do {
        :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value check-certificate=no]
        :local responseBody ($response->"data")
        :local parsed [:deserialize from=json $responseBody]

        :foreach cmd in=($parsed->"commands") do={
            :local commandId ($cmd->"id")
            :local commandName ($cmd->"command")
            :local p ($cmd->"payload")
            :local failed false
            :local resultMessage "ok"

            :do {
                :if ($commandName = "customer_create") do={
                    :local username ($p->"username")
                    :local password ($p->"password")
                    :local serviceType ($p->"service_type")
                    :local profileName ($p->"profile_name")
                    :local rateLimit ($p->"rate_limit")
                    :local comment ($p->"comment")
                    :if (($username = "") || ($password = "") || ($profileName = "")) do={ :error "missing_customer_fields" }
                    :if ($serviceType = "pppoe") do={
                        :local profileIds [/ppp profile find where name=$profileName]
                        :if ([:len $profileIds] = 0) do={ /ppp profile add name=$profileName rate-limit=$rateLimit } else={ /ppp profile set $profileIds rate-limit=$rateLimit }
                        :local userIds [/ppp secret find where name=$username]
                        :if ([:len $userIds] = 0) do={ /ppp secret add name=$username password=$password service=pppoe profile=$profileName comment=$comment } else={ /ppp secret set $userIds password=$password service=pppoe profile=$profileName comment=$comment disabled=no }
                    } else={
                        :if ($serviceType = "hotspot") do={
                            :local profileIds [/ip hotspot user profile find where name=$profileName]
                            :if ([:len $profileIds] = 0) do={ /ip hotspot user profile add name=$profileName rate-limit=$rateLimit } else={ /ip hotspot user profile set $profileIds rate-limit=$rateLimit }
                            :local userIds [/ip hotspot user find where name=$username]
                            :if ([:len $userIds] = 0) do={ /ip hotspot user add name=$username password=$password profile=$profileName comment=$comment } else={ /ip hotspot user set $userIds password=$password profile=$profileName comment=$comment disabled=no }
                        } else={ :error "unsupported_service_type" }
                    }
                } else={
                    :if ($commandName = "customer_status") do={
                        :local username ($p->"username")
                        :local serviceType ($p->"service_type")
                        :local disabled ($p->"disabled")
                        :if ($serviceType = "pppoe") do={
                            :local userIds [/ppp secret find where name=$username]
                            :if ([:len $userIds] = 0) do={ :error "pppoe_user_not_found" }
                            /ppp secret set $userIds disabled=$disabled
                        } else={
                            :if ($serviceType = "hotspot") do={
                                :local userIds [/ip hotspot user find where name=$username]
                                :if ([:len $userIds] = 0) do={ :error "hotspot_user_not_found" }
                                /ip hotspot user set $userIds disabled=$disabled
                            } else={ :error "unsupported_service_type" }
                        }
                    } else={
                        :if ($commandName = "interface_set_disabled") do={
                            :local ifName ($p->"name")
                            :local disabled ($p->"disabled")
                            :if (($ifName = "") || ([:typeof $disabled] != "bool")) do={ :error "invalid_interface_request" }
                            :local ifIds [/interface find where name=$ifName]
                            :if ([:len $ifIds] != 1) do={ :error "interface_not_found_or_ambiguous" }
                            /interface set $ifIds disabled=$disabled
                            :set resultMessage "interface_updated"
                        } else={ :error "unsupported_command" }
                    }
                }
            } on-error={ :set failed true }

            :local completionStatus "done"
            :local completionResult "{\"ok\":true}"
            :if ($failed = true) do={
                :set completionStatus "failed"
                :set completionResult "{\"ok\":false,\"message\":\"routeros_command_failed\"}"
            }
            :local completionPayload ("{\"id\":\"" . $commandId . "\",\"status\":\"" . $completionStatus . "\",\"result\":" . $completionResult . "}")
            :do {
                /tool fetch url=$endpoint http-method=patch http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$completionPayload keep-result=no check-certificate=no
            } on-error={ :log error ("GhostFast: no se pudo confirmar comando " . $commandId) }
        }
        :log info ("GhostFast: agente v2 heartbeat correcto - " . $identity)
    } on-error={
        :log error "GhostFast: fallo de heartbeat o lectura de comandos"
    }
}

/system scheduler disable [find where name="ghostfast-agent-scheduler"]
/system scheduler disable [find where name="gfs-isp-agent-scheduler"]
/system scheduler add name="ghostfast-agent-v2-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent-v2" policy=ftp,read,write,test
/system script run ghostfast-agent-v2
