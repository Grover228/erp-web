# Website order assembly workflow candidate — 257
Base: catalog 256 commit 432cc9232594ed533a69c5333840827febddbfac; deploy only after verified 256 live. 256 production deployment paused by Vercel daily free deployment quota at 2026-12-24 17:41 MSK, retryAfter=86400, no earlier than 2026-12-25 17:41 MSK. Preview dpl_3NH5rTWs9GBzcS4gnLgZpJREQrCS verified actual catalog GET 200 (42 variants / 19 prices / two available, no quantities). Preview key scope restored. 255 rollback dpl_2KbaF9b757ykhcbBMLqZSpVCj75J. Do not use preview promotion: production env is needed. Exact production create_deployment target production, team alex-erp, project prj_NoQtZoVeQh1FhROFSSLAwETxx551, repoId 1217223639, ref release/website-catalog-256 and exact base SHA. Verify primary domain /erp/ 256, /shop/, /api/website-catalog, callback, real availability.

## Scoped workflow
Current signed feed contains only owner-authorized test drafts; no genuine new orders. Completed 8945e703-3238-41b0-9b6b-c67d5c142f77 has an existing physical test stock issue, which locks it out of assembly and is correctly displayed. No shipping/payment/customer order is initiated here.

`reserve`: atomically creates a PRIMARY reservation with immutable external order ID + reservation IDs; uses existing shared stock identity and table lock, checks actual quantity, SKU mapping, active shared mode, no uncertain publication. State `in_assembly`.
`assemble`: state `assembled`; reservation stays active, no physical movement.
`cancel`: state `cancelled`; releases exact active reservations, refuses unsafe Ozon publication in flight. Retrying same operation is idempotent. Existing authoritative reference transitions checked. No transfer or physical stock write/shipment in this candidate.

### Exact migration approval needed before deployment
One new migration: two new RLS tables website_assembly_authorizations (empty, exact per-order authorization) and website_order_assembly (empty, immutable source ID, state, exact reservation snapshot), one service-role-only SECURITY DEFINER function website_order_assembly_transition. No initial auth or stock modifications. Admin-only Edge `website-orders-assembly` accepts only action+UUID, independently re-reads signed source, never accepts client SKU/quantity/price. Read-only feed attaches state and authorization. Current test issue always non-actionable. Real order source/confirmation and actual carrier event integration still required before production shipment; no "Передан" button is faked.

The UI reuses the same panel in Site/Orders and dashboard, dynamic reference name/color, pending badge excludes completed/in-assembly/assembled/cancelled. Approval and explicit new test ID are separate; do not reserve the already-issued order.

Rollback: before disabling an active pilot, explicitly cancel its reservation if appropriate and verify stock and normal Ozon publication; do not delete ledger records. Before any pilot, revert UI/Edge or leave authorization table empty. No new deployment while Vercel quota blocked.
