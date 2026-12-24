# StreetStream customer checkout — disabled pilot candidate

Base: production map release `22703c24b81b2ede843060a47c6a5adb9c5c3bf1`; the existing live map stays untouched. No new production credentials, database migrations, storefront changes or orders have been deployed by this candidate.

## Existing limits / prerequisites

- TatNet `StreetStream Customers` is Free, active, 12MB/100MB. The cloud browser reaches the authenticated account panel, but both official Studio and customer Auth host return HTTP 403 in this environment. The direct storefront sign-up was not recorded by Auth. Do not bypass this cloud restriction or fabricate confirmation.
- Free TatNet SMTP sends 2 Auth emails/hour only to Studio-verified recipient addresses. In the owner's ordinary permitted browser open TatNet panel → Supabase → StreetStream Customers → Open Studio. Authentication → Settings → URL Configuration: check Site URL `https://streetstream.ru/shop/`, add exact redirect `https://streetstream.ru/shop/`. Providers → Email: keep real Confirm email; SMTP Settings → Connect TatNet SMTP → Verified recipients → Send code to owner-controlled test alias → Verify email. Confirmation must be authentic. Production arbitrary-email signup requires a suitable configured mail service/plan. Demo `@example.com` guard stays until a legitimate test alias/real signup flow is enabled deliberately.
- Phone: a real Auth phone OTP provider must be configured and owner-confirmed. The UI preserves an existing account using `updateUser` + `phone_change`, or phone signup using SMS only when configured. Ozon delivery check does not prove phone ownership; an actual verified phone claim is required for quote and draft. No synthetic confirmation on live.

## Candidate implementation

- No new TatNet Edge Function required; Free supports pgcrypto and Supabase Vault confirmed read-only. Pure authenticated RPC `save_customer_order_draft` validates `auth.uid()`, the exact pilot UUID from Vault, real `auth.users.phone_confirmed_at`, signed 10-minute HMAC proof bound to the customer, pickup ID/address, items, goods/delivery cost/total and delivery dates. Stable quote UUID makes repeat requests idempotent. No stock reservations or Ozon order writes.
- New isolated TatNet migration `tatnet/migrations/20261224180000_customer_order_drafts.sql`: create `customer_order_drafts` (own RLS SELECT only, no direct authenticated INSERT), unique quote ID, owner-created index; add scoped SECURITY DEFINER RPC with empty search_path, revoke PUBLIC/anon, grant authenticated EXECUTE. No existing table altered. Do not run on ERP Supabase.
- Configuration after per-step approval: securely generate a random 32-byte key. Store as `streetstream_order_quote_hmac` in TatNet Vault and `STREETSTREAM_ORDER_QUOTE_HMAC` in existing ERP Ozon Delivery Edge secrets. Never print/read/write raw secret to code or logs. Store actual allowlisted test buyer UUID as `streetstream_draft_test_user_id` in TatNet Vault and `STREETSTREAM_DRAFT_TEST_USER_ID` in ERP Edge env. Keep `OZON_DELIVERY_DRAFT_TEST_ENABLED` OFF until verified actual Auth and both data-access tests. Public quote/phone flags remain OFF until genuine phone provider verification; preview flags separately scoped.
- Existing Ozon read-only Edge can sign proof only after verified session and live quote. It fetches point info for canonical address and signs actual server pricing. Storefront displays draft name/form only when server returns proof and flags are both enabled. User-facing RPC does not receive raw phone, price or total as free-form input; proof and contact name only. Phone always taken from authenticated Auth record.
- Rollback: leave pilot flags off and retain prior live map deployment `dpl_2DPZcQ3Mpfjo9aCr4jpJKSrK5syW`; additive draft table remains untouched pending separate retention decision. No credentials or old ERP data changed.

## Tests / verification

- `node --test scripts/checkout-draft-proof.test.mjs scripts/ozon-delivery-public.test.mjs scripts/ozon-delivery-oauth.test.mjs`
- `PGLITE_DIST=/path/to/@electric-sql/pglite/dist node scripts/checkout-draft-postgres.test.mjs` runs actual local PostgreSQL/pgcrypto with synthetic roles and auth/Vault fixtures; checks anon/no auth/direct table write, invalid proof, expiry, cross-account, RLS, unconfirmed contact; valid synthetic draft 234 RUB and replay returns same ID.
- `npm run build`, then `python scripts/test-delivery-map-mobile.py` checks 320/390 mobile with synthetic responses, no actual customer or order.
- Real pilot is blocked until authorized customer path is reachable and required verification provider is ready. Do not describe synthetic tests as a live saved order.
