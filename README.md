# GHOSTFASTSYSTEM ISP

Panel web de administración para MikroTik RB3011 / RouterOS 6.49.x.

## Variables requeridas en Vercel

Configurar `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `GHOSTFAST_AGENT_TOKEN`. Nunca publicar la service role key ni el token del agente en el navegador o en GitHub.

## Estado de esta primera entrega

Incluye dashboard inicial, endpoint de estado, endpoint autenticado para telemetría y cola de comandos, y esquema SQL en `supabase/schema.sql`. Los módulos de configuración de puertos/clientes deben habilitarse progresivamente con confirmación y validación de cada operación en el router. No aplicar cambios de red sin copia de seguridad y validación local.

## Desarrollo

`npm install && npm run dev`
