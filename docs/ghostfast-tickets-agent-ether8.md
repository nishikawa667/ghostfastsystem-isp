# GHOSTFAST TICKETS — agente independiente para ether8

Este módulo utiliza un endpoint y un scheduler propios. No modifica el script, token ni scheduler del agente GhostFast V2 existente.

## Requisitos antes de activarlo

1. Aplicar la migración de tickets en el entorno de prueba.
2. Configurar y probar ether8 con su propio DHCP y Hotspot llamado `hotspot-ether8`.
3. Confirmar que el agente V2 mantiene la variable global `gfsAgentToken` con su valor actual (64 caracteres). No volver a crearla ni cambiarla.
4. Instalar este scheduler independiente solo después de validar el endpoint y la configuración del puerto.

## Script RouterOS 6.49.19

El scheduler consulta únicamente comandos `ticket_create`, `ticket_expire` y `ticket_revoke`. Usa la variable global existente, pero no la cambia.

```routeros
:global gfsTicketAgentLock
:if ([:typeof $gfsTicketAgentLock] = "nothing") do={ :set gfsTicketAgentLock false }
:if ($gfsTicketAgentLock = true) do={ :log warning "GhostFast Tickets: consulta anterior sigue activa" } else={
  :set gfsTicketAgentLock true
  :do {
    :global gfsAgentToken
    :if ([:len $gfsAgentToken] != 64) do={ :error "gfs_agent_token_unavailable" }
    :local response [/tool fetch url="https://ghostfastsystem-isp-nishikawa667.vercel.app/api/tickets/agent" http-method=post http-header-field=("Authorization: Bearer " . $gfsAgentToken . ",Content-Type: application/json") http-data="{\"action\":\"poll\"}" output=user as-value]
    :local responseBody ($response->"data")
    :if ([:len $responseBody] > 0) do={
      :local executeCommands [:parse $responseBody]
      $executeCommands
    }
  } on-error={
    :log error "GhostFast Tickets: error consultando la cola"
  }
  :set gfsTicketAgentLock false
}
```

Crear el script y scheduler será una etapa posterior, después de validar el endpoint y el Hotspot de ether8. No ejecutar todavía.
