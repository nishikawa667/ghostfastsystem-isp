# GhostFast ISP - Agente MikroTik RB3011
# Compatible con RouterOS 6.49.x
# Configure TOKEN before importing/running. Do not publish this file with a real token.

:local token "__PEGAR_TOKEN_GHOSTFAST__"
:local endpoint "https://ghostfastsystem-isp-nishikawa667.vercel.app/api/agent"
:local routerKey "rb3011-main"

:local identity [/system identity get name]
:local version [/system resource get version]
:local uptime [/system resource get uptime]
:local cpu [/system resource get cpu-load]
:local memoryFree [/system resource get free-memory]

:if ([:len $token] < 32) do={
    :log error "GhostFast: configure el token del agente antes de ejecutar"
    :error "GHOSTFAST_TOKEN_MISSING"
}

:local payload ("{\"router_key\":\"" . $routerKey . "\",\"identity\":\"" . $identity . "\",\"version\":\"" . $version . "\",\"uptime\":\"" . $uptime . "\",\"cpu\":" . $cpu . ",\"memory_free\":" . $memoryFree . ",\"interfaces\":[]}")

:do {
    :local response [/tool fetch url=$endpoint http-method=post http-header-field=("Authorization: Bearer " . $token . ",Content-Type: application/json") http-data=$payload output=user as-value keep-result=no check-certificate=yes]
    :local answer ($response->"data")
    :if ([:typeof $answer] = "nil") do={ :set answer "respuesta recibida" }
    :log info ("GhostFast: heartbeat enviado - " . $identity)
} on-error={
    :log error "GhostFast: fallo al enviar heartbeat. Verifique DNS, HTTPS, token y endpoint."
}
