# Website test orders — read-only ERP feed

The first owner pilot draft exists in TatNet Customers, exact external immutable UUID and `source=website`; no ERP operational order or inventory action has been created. This candidate adds visibility only.

## Rollout scope (separate authorization)

1. Apply **TatNet only** `tatnet/migrations/20261224192000_website_test_order_feed.sql` (new function only). It returns a maximum of 30 test drafts of the explicitly allowed test user with external UUID, website source, test marker, item IDs/quantity, goods/delivery/total, public pickup address and created/delivery dates. It does not return recipient phone, name, Auth user ID or any non-test orders. `PUBLIC`, authenticated and service role execution revoked, `anon` grants this narrowly HMAC-gated endpoint only. It requires a valid signed timestamp within 30 seconds, UUID nonce, and separate feed key. It never mutates data.
2. Apply **ERP Supabase only** `supabase/migrations/20261224192500_website_test_order_feed_config.sql` (new service-role-only getter). `PUBLIC`, anon, authenticated revoked. Reads only separately configured feed key/enable flag, no older credentials or tables.
3. Add new random 32-byte HMAC key in each Vault under `streetstream_website_test_feed_hmac`. ERP only: `streetstream_website_test_feed_enabled` initially false. Do not print raw keys; compare only digests. No existing OAuth/test order signing key reused.
4. Deploy `website-orders-readonly` Edge function (new, not replacing existing functions). Validates actual ERP Supabase authenticated user and existing employee business admin role, validates action and same-site origin, signs read-only TatNet RPC call, sanitizes result. Does not return phone/name/credentials and does not call Ozon or ERP write methods.
5. Website customer account adds own test order history via existing RLS; ERP `Продажи → Заказы покупателей` adds separate `Интернет-магазин · Тестовые заказы` panel only for admin. Existing operational order table/components unchanged. Real test order cannot open shipment/payment widgets from this panel, no reservations.
6. Enable the dedicated feed flag and verify actual owner ERP session. If disabled or failing, normal order list is unaffected. Rollback deployment and disable only the feed flag; no deletion required.

Future import: after user approves business rules, use separate immutable unique `(source,external_id)` mapping and validated product SKU mapping. Never automatically convert test drafts into operational customer_orders, stock movements, or shipping. Test state remains explicitly marked and read-only.

## Tests

- node --test scripts/website-orders-readonly.test.mjs scripts/checkout-draft-proof.test.mjs
- Local PostgreSQL/PGlite `scripts/checkout-draft-postgres.test.mjs`: signed feed exact owner test only, invalid/expired HMAC denied, authenticated caller denied on feed, no phone/name/user UUID fields.
- Full `npm run build` and local 320/390 mobile test with synthetic order and own history. Production feed awaits activation and ERP login verification.
