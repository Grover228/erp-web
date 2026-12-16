# Ozon stock history
The migration adds isolated tables for warehouse snapshots. No ERP stock ledger, finance or existing Ozon table is modified.
- One successful run per seller Client-Id and Moscow calendar day; failed attempts retained. One row per run/SKU/warehouse. Never invent warehouse IDs or missing counts; if upstream returns duplicate keys, stop and investigate.
- Read completed runs only. A collector must request all SKUs from the live seller catalogue, not only existing ERP mappings, batch by documented API limits, validate each response, track missing SKU coverage, and mark completed only after all successful batches and row-count verification. An absent SKU is not automatically zero stock. Failed/partial runs must not enter business reports.
- Global and cluster demand metrics repeat at warehouse granularity; deduplicate at the corresponding dimension before using them.
- Backend service role only, no browser grants. No DELETE grants to service role. For recovery mark stale running attempts failed after confirming no active collector. Do not overwrite completed runs.
- Rollback before data collection: with explicit approval remove new tables in child-then-parent order; after collection retain/export historical data before any destructive rollback.
- Scheduling and collector implementation are a separate step, not enabled by this migration.
