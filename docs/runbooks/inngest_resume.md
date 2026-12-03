# Reactivación de Inngest — diciembre de 2026

La ejecución se activa con `LIBRETAX_BACKGROUND_PROVIDER=inngest`. El valor
predeterminado sigue siendo Vercel para permitir desplegar y verificar antes del corte.
Conservar el app ID `klyvo-ai-operator` y registrar el endpoint del dominio estable:
`https://www.libretax.com.ar/api/inngest`.

## Frecuencias y consumo

- Ventas: cada cinco minutos; dos cuentas por paso, con leases individuales.
- Webhooks de ventas/envíos: recibos persistentes en `webhook_events`, procesados
  en el mismo paso periódico (20 por cuenta/ciclo, presupuesto de 180 segundos).
  Los avisos nuevos pueden tardar hasta el próximo ciclo; una cola grande añade demora.
  Un fallo se reintenta sin bloquear los otros recibos; seis fallos pasan a dead letter.
- Productos: los avisos marcan catálogo sucio antes de Inngest; revisión horaria,
  sincronización si está sucio o lleva seis horas sin actualizarse.
- Tokens: revisión horaria; renovación dentro de la ventana existente de 90 minutos.
- Histórico: siete días, una vez al día, cinco órdenes por paso reintentable.
- Envíos: respaldo cada seis horas. Cancelaciones: cada tres horas.
- Limpieza: diaria. Suscripciones: horaria. Reposición Full: diaria, excluye demo.

`npm run audit:background` calcula el presupuesto contra los cron realmente
registrados. Para tres cuentas, 100 órdenes históricas por cuenta y mes de 31 días:
36.642 ejecuciones estimadas; 40.307 con 10% de reintentos. No incluye recuperación
inicial, callbacks de fallos ni trabajos iniciados por usuarios/pagos/WhatsApp.
No es una garantía de consumo: contrastar con Usage de Inngest tras el despliegue.

## Corte y recuperación

1. Ejecutar typecheck, tests, audit:background y build; desplegar el commit validado.
2. Configurar en producción `LIBRETAX_BACKGROUND_PROVIDER=inngest` y, durante
   la transición, `LIBRETAX_BACKGROUND_HANDOFF=true`. Mantener las claves existentes.
3. Resync de la misma app de Inngest contra el dominio estable. Verificar cron,
   SDK, ausencia de `process-meli-question` y al menos dos ciclos correctos.
4. El cron de ventas y el antiguo endpoint autenticado de Supabase transfieren
   hasta 1.000 recibos de Vercel por llamada. Solo agrupan chequeos periódicos
   redundantes; no agrupan pagos, webhooks ni reparaciones explícitas.
5. La transferencia reconoce recibos únicamente después de aceptar Inngest el evento.
   `completed` + `last_error = Handed off to Inngest: ...` significa transferido;
   verificar el resultado final en Inngest, no interpretarlo como venta sincronizada.
   Los jobs fallidos quedan conservados para diagnóstico; el respaldo incremental
   y la recuperación histórica cubren ventas, no justifican borrarlos.
6. Esperar a que expiren leases de workers antiguos. Comprobar cola pendiente/corriendo,
   watermarks por cuenta, recibos retrying/dead_letter, logs y duración de cada paso.
7. Con cola transferida, retirar `LIBRETAX_BACKGROUND_HANDOFF` y desactivar los
   cuatro jobs `libretax-background-45m-*` de Supabase Cron. Si el disparador sigue
   activo, el endpoint en modo Inngest no ejecuta la cola Vercel.

## Rollback

Pausar las funciones Inngest antes de volver a `LIBRETAX_BACKGROUND_PROVIDER=vercel`.
Reactivar Supabase Cron. Revisar recibos de webhook y eventos ya transferidos antes
de reejecutarlos; conservar IDs para deduplicación. No habilitar ambos consumidores.
