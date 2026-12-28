# Dashboard focus candidate (owner, 2026-12-28)
Source base local 5bb0219, with all eight touched existing files checked against durable GitHub e112822c3c5390f4319de1fd6f4e74d074f8d258 (matching blob SHA). Never deploy this over an independently changed candidate without composing the reviewed patch.

## Scope
- Home renders signature queue, Ozon FBS, Ozon FBS pickup returns, Yandex Market orders, website orders and access to label printing / printer queue. Existing per-user ordering remains compatible; removed IDs are filtered.
- Home does not mount the production/payroll component or fetch its production operations, batches or staff shifts. Neither active operation, shift timer, pauses, batch status, nor production overview appear. Production/employee/payroll workflow files remain untouched. No actual shift state is changed.
- Existing Ozon FBS printing and return pickup barcode stay in their existing components; no second print system. Manual CHZ label printing links to the current CHZ service tab with its existing batch label component.
- Printer queue uses the existing owner-only read-only reporting path; status describes tasks created in seven-day reporting window, not physical output.
- Yandex order display uses existing owner-authenticated yandex-market-readonly orders_preview endpoint (read only, exact 30-day FBS list). Refresh every 5 minutes while visible and when returning to tab. Only confirmed terminal/delivery statuses are excluded; unknown order statuses remain reviewable. Failed/stale data is not a zero. No automatic processing, reservations, external notification or label generation.

## Future separate work
- Yandex operational orders: durable server-side admin-only feed from worker / ledger with exact order IDs/items, explicit checkedAt/completeness and shipping deadline from official API. Risk of truncated 30-day view must not masquerade as all-time operational count. Persist new-order notice idempotently, channel separate from Ozon, with exact deep link. Use official transport label bytes via the established document preview/print infrastructure after endpoint/format verification; no Ozon substitute or fabricated label.
- User's later request: clean the individual Ozon FBS order card of technical diagnostics and checks, retain actual workflow actions, status, labels and necessary review indicators. Separate candidate, not part of this change.
- Rollback: revert this candidate's commit (only frontend and tests/docs). No migration; no DB writes, live order changes, actual printing or signatures were done.
