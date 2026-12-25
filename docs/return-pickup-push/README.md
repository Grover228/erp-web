# FBS ready-for-pickup notifications (proposed, not applied)
The source is the existing Seller API returns mirror. Only FBS + exact visual code
`ArrivedAtReturnPlace` is actionable; "ReturnedToOzon" means warehouse, not pickup.
Rows already physically recorded in ERP's receipt journal are excluded. Freshness
is bounded to two hours (hourly mirror); stale or incomplete evidence is unknown,
never zero. Mirror sync currently checks seven days of status changes once an hour,
so older ready rows may be stale and need a fresh Ozon check. No changes are made to
stock, receipts, the mirror, or Ozon return statuses.

Ozon's [FBS pickup instructions](https://docs.ozon.ru/global/fulfillment/fbs/orders-cancellations-returns/refunds-from-customers/)
state the general 10-day collection window from "В пункте выдачи"; the app adds 10
calendar days to that status-change timestamp as an estimate, not an API deadline.
The exact free-storage cutoff and pickup barcode are in Seller. The source mirror
does not have a deadline field.

Migration 01 adds 1 service-only RLS claim table, 1 authenticated admin-gated
minimal read RPC, 1 service-only atomic claim RPC. Baselines already-visible events
for existing enabled admin devices; later exact status change moments produce a new
claim. No triggers or operational writes. Migration 02 is separate cron activation
every two minutes; 03 disables/removes only new functions/job, preserves claims.
A delivery is claimed before sending; uncertain network delivery is not blindly
retried. No payload contains identifiers, names, or buyer data.

Deployment: apply only reviewed SQL, verify permission/row counts, deploy new Edge
action disabled with RETURN_PICKUP_RELEASE_ENABLED=false. **Live erp-push V14 already
has signature release enabled; repo baseline false is intentional.** Merge only the
new import/return gate/action onto verified live V14 and preserve every previous
action and signature setting; never deploy the baseline wholesale. After explicit
approval enable return gate and cron. Existing hourly mirror imposes up to one hour
plus two minutes detection delay; faster refresh requires separate approval.

## Offline PostgreSQL verification
PGlite 0.6.4 was installed into a disposable /tmp directory (not an ERP
dependency). Run `PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node
scripts/test-return-pickup-pglite.mjs` against its in-memory synthetic database.
This executes the exact proposed migration, role checks and actual SQL claims.
Only an unambiguously active employee (`is_active IS TRUE`, `app_role='admin'`)
may read or receive these alerts. NULL, inactive, legacy role-only, duplicate
identities and disabled subscriptions are denied. The worker rechecks current
employee and device before network dispatch. PGlite is one PostgreSQL engine;
two competing requests are submitted together, but it serializes execution,
so this validates real unique/ON CONFLICT semantics, not multi-server load.
