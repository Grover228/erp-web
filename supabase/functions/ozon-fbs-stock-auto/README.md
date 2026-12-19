# Ozon FBS outbound stock synchronization

One candidate per run. Invoke `ozon-fbs-stock-auto` with POST `{"action":"sync_verified_transfers"}` and the existing stock scheduler authorization. Gateway JWT validation is off solely for that existing non-JWT token; the worker validates it using `ozon_stock_cron_authorized` before any operation. Credentials stay server-side.

Deploy with the included modules; apply the migration before enabling. Set `ozon_fbs_publish_control.enabled` and record `enabled_at=clock_timestamp()` together. Keep earlier moves, missing mappings, stock zero, any reserve, divergent quantities, legacy orders, and uncertain previous sends out of auto-publication. Scope is the configured FBS warehouse and posted transfers to/from the primary warehouse; no FBO.

Schedule after the existing orders refresh (minutes 4,14,24,34,44,54 UTC). Inspect `ozon_fbs_publish_runs`, candidate reasons, automatic request responses and `ozon_fbs_publish_attempts`. To stop, turn off the switch and unschedule the worker. Don't blindly resend uncertain attempts. No automatic transfer or opening balance adjustment is performed by this worker.

Tests: `node --test supabase/functions/ozon-fbs-stock-auto/auto.test.mjs`.
