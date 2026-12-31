-- Candidate rollback only after separate approval, if old frontend must be restored.
-- Keep all orders, snapshots, reservations, proof and request ledgers.
-- Restore exactly prior authenticated INSERT privilege, no broad grant.
BEGIN;
GRANT INSERT ON public.production_orders TO authenticated;
COMMIT;
