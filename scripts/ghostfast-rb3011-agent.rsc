# GhostFast ISP - Agente remoto seguro para MikroTik RB3011
# RouterOS 6.49.19. Reporta telemetria y ejecuta SOLO acciones permitidas.
# Reemplace __PEGAR_TOKEN_GHOSTFAST__ por el token vigente.

:local token "__PEGAR_TOKEN_GHOSTFAST__"
:local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"

:if ([:len $token] < 32) do={ :error "Configure el token GhostFast antes de instalar" }

/system script add name="ghostfast-agent-v2" policy=ftp,read,write,test source={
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
        :set interfacesJson ($interfacesJson . $separator . "{\\\"name\\\":\\\"" . $ifName . "\\\",\\\"type\\\":\\\"" . $ifType . "\\\",\\\"running\\\":" . $ifRunning . ",\\\"disabled\\\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")
    :local payload ("{\\\"router_key\\\":\\\"rb3011-main\\\",\\\"identity\\\":\\\"" . $identity . "\\\",\\\"version\\\":\\\"" . $version . "\\\",\\\"uptime\\\":\\\"" . $uptime . "\\\",\\\"cpu\\\":" . $cpu . ",\\\"memory_free\\\":" . $memoryFree . ",\\\"interfaces\\\":" . $interfacesJson . "}")

    :do {
        :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value check-certificate=no]
        :local body ($response->"data")
        :local parsed [:deserialize from=json $body]
        :foreach cmd in=($parsed->"commands") do={
            :local commandId ($cmd->"id")
            :local commandName ($cmd->"command")
            :local p ($cmd->"payload")
            :local failed false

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
                    } else={ :error "unsupported_command" }
                }
            } on-error={ :set failed true }

            :local completionStatus "done"
            :local completionResult "{\\\"ok\\\":true}"
            :if ($failed = true) do={
                :set completionStatus "failed"
                :set completionResult "{\\\"ok\\\":false,\\\"message\\\":\\\"routeros_command_failed\\\"}"
            }
            :local completionPayload ("{\\\"id\\\":\\\"" . $commandId . "\\\",\\\"status\\\":\\\"" . $completionStatus . "\\\",\\\"result\\\":" . $completionResult . "}")
            :do {
                /tool fetch url=$endpoint http-method=patch http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$completionPayload keep-result=no check-certificate=no
            } on-error={
                :log error ("GhostFast: no se pudo confirmar comando " . $commandId)
            }
        }
        :log info ("GhostFast: telemetria y cola revisadas - " . $identity)
    } on-error={
        :log error "GhostFast: fallo de heartbeat o lectura de comandos"
    }
}

# Reemplaza el agente anterior sin tocar interfaces, direcciones, rutas, PPPoE ni Hotspot.
/system scheduler disable [find where name="ghostfast-agent-scheduler"]
/system script remove [find where name="ghostfast-agent-v2"]
/system script add name="ghostfast-agent-v2" policy=ftp,read,write,test source={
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
        :set interfacesJson ($interfacesJson . $separator . "{\\\"name\\\":\\\"" . $ifName . "\\\",\\\"type\\\":\\\"" . $ifType . "\\\",\\\"running\\\":" . $ifRunning . ",\\\"disabled\\\":" . $ifDisabled . "}")
        :set separator ","
    }
    :set interfacesJson ($interfacesJson . "]")
    :local payload ("{\\\"router_key\\\":\\\"rb3011-main\\\",\\\"identity\\\":\\\"" . $identity . "\\\",\\\"version\\\":\\\"" . $version . "\\\",\\\"uptime\\\":\\\"" . $uptime . "\\\",\\\"cpu\\\":" . $cpu . ",\\\"memory_free\\\":" . $memoryFree . ",\\\"interfaces\\\":" . $interfacesJson . "}")
    :do {
        :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value check-certificate=no]
        :local parsed [:deserialize from=json ($response->"data")]
        :foreach cmd in=($parsed->"commands") do={
            :local commandId ($cmd->"id")
            :local commandName ($cmd->"command")
            :local p ($cmd->"payload")
            :local failed false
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
                    } else={ :error "unsupported_command" }
                }
            } on-error={ :set failed true }
            :local completionStatus "done"
            :local completionResult "{\\\"ok\\\":true}"
            :if ($failed = true) do={ :set completionStatus "failed"; :set completionResult "{\\\"ok\\\":false,\\\"message\\\":\\\"routeros_command_failed\\\"}" }
            :local completionPayload ("{\\\"id\\\":\\\"" . $commandId . "\\\",\\\"status\\\":\\\"" . $completionStatus . "\\\",\\\"result\\\":" . $completionResult . "}")
            :do { /tool fetch url=$endpoint http-method=patch http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$completionPayload keep-result=no check-certificate=no } on-error={ :log error ("GhostFast: fallo al confirmar " . $commandId) }
        }
        :log info ("GhostFast: heartbeat y comandos procesados - " . $identity)
    } on-error={ :log error "GhostFast: fallo de heartbeat o lectura de comandos" }
}

/system scheduler add name="ghostfast-agent-v2-scheduler" start-time=startup interval=30s on-event="/system script run ghostfast-agent-v2" policy=ftp,read,write,test
/system script run ghostfast-agent-v2
