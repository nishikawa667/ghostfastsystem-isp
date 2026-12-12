# GhostFast live Hotspot + PPPoE sessions reporter
# RouterOS 6.49.19 compatible. Uses the existing global gfsAgentToken.
# Does not change the V2 agent token, endpoint, heartbeat, or command processor.

:global gfsAgentToken
:global gfsSessionsRunning

:if ($gfsSessionsRunning = true) do={ :return }
:if ([:typeof $gfsAgentToken] = "nothing") do={
  :log warning "GhostFast sessions: esperando token del agente V2"
  :return
}
:if ([:len $gfsAgentToken] != 64) do={
  :log error "GhostFast sessions: token global no valido"
  :return
}

:set gfsSessionsRunning true
:do {
  :local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent/sessions"
  :local hotspotJson "["
  :local hotspotFirst true
  :foreach sid in=[/ip hotspot active find] do={
    :local username [/ip hotspot active get $sid user]
    :local ip [/ip hotspot active get $sid address]
    :local mac [/ip hotspot active get $sid mac-address]
    :local uptime [/ip hotspot active get $sid uptime]
    :local bytesIn [/ip hotspot active get $sid bytes-in]
    :local bytesOut [/ip hotspot active get $sid bytes-out]
    :if ($hotspotFirst) do={ :set hotspotFirst false } else={ :set hotspotJson ($hotspotJson . ",") }
    :set hotspotJson ($hotspotJson . "{\"username\":\"" . $username . "\",\"ip_address\":\"" . $ip . "\",\"mac_address\":\"" . $mac . "\",\"uptime\":\"" . $uptime . "\",\"bytes_in\":" . $bytesIn . ",\"bytes_out\":" . $bytesOut . "}")
  }
  :set hotspotJson ($hotspotJson . "]")

  :local pppoeJson "["
  :local pppoeFirst true
  :foreach sid in=[/ppp active find where service="pppoe"] do={
    :local username [/ppp active get $sid name]
    :local ip [/ppp active get $sid address]
    :local caller [/ppp active get $sid caller-id]
    :local service [/ppp active get $sid service]
    :local uptime [/ppp active get $sid uptime]
    :if ($pppoeFirst) do={ :set pppoeFirst false } else={ :set pppoeJson ($pppoeJson . ",") }
    :set pppoeJson ($pppoeJson . "{\"username\":\"" . $username . "\",\"ip_address\":\"" . $ip . "\",\"caller_id\":\"" . $caller . "\",\"service\":\"" . $service . "\",\"uptime\":\"" . $uptime . "\"}")
  }
  :set pppoeJson ($pppoeJson . "]")

  :local payload ("{\"router_key\":\"rb3011-main\",\"hotspot_sessions\":" . $hotspotJson . ",\"pppoe_sessions\":" . $pppoeJson . "}")
  /tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $gfsAgentToken . ",Content-Type: application/json") http-data=$payload keep-result=no check-certificate=no
  :log info ("GhostFast sessions: reporte enviado; Hotspot=" . [:len [/ip hotspot active find]] . " PPPoE=" . [:len [/ppp active find]])
} on-error={
  :log warning "GhostFast sessions: no se pudo enviar el reporte"
}
:set gfsSessionsRunning false
