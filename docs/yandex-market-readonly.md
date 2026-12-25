# Yandex Market read-only audit adapter (candidate)
Target: Shop and Joy, verified requested business 199065450, campaign 143647382, FBS. This does not establish that the current token belongs to it: GET campaigns verifies both IDs and FBS before reading any catalog.

## Deployment / permissions
- New isolated Edge function `yandex-market-readonly`, entrypoint `yandex-market-readonly/index.ts`, files `index.ts` and `logic.mjs` in that directory. `verify_jwt=false` is intentional because the function enforces its own real ERP user token, employees admin, and active `erp_is_admin()` verification, like the previous website read-only connector. Origin is exact `https://streetstream.ru`. Only body `{"action":"status"}` or `{"action":"audit"}` accepted; no client-specified URLs, shop IDs, quantities, products or actions.
- Store new independently issued key server-side as `YANDEX_MARKET_API_KEY` (never read in browser or logs). Least access `offers-and-cards-management:read-only` supports catalog, campaign offers and stock reads. Warehouse metadata requires `inventory-and-order-processing:read-only` or `all-methods:read-only`; not necessary to read campaign catalog. Do not add write scopes. Optional `YANDEX_MARKET_PARTNER_WAREHOUSE_IDS` comma-separated exact owner-configured IDs if only narrow catalog access is granted; unverified configuration remains explicitly non-comparable.
- No migration, Vercel build, ERP stock writes, catalog writes, price/order calls, external stock publication, or change to existing Ozon/Yandex credentials. Rollback: remove the new function or remove its dedicated key. No scheduled sync.

## Methods and meanings
Official docs:
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/campaigns/getCampaigns
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/business-offer-mappings/getOfferMappings
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/offers/getCampaignOffers
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/stocks/getStocks
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/stocks/getStocksOnPartnerWarehouses
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/warehouses/getPagedWarehouses
- https://yandex.ru/dev/market/partner-api/doc/ru/reference/warehouses/getPartnerWarehouses

All allowed POST requests retrieve data only. Page tokens are forwarded with documented bounds; repeated token, malformed response, out-of-scope campaign, and duplicate stock rows fail closed. Active and archived catalog are fetched separately. Missing partial phases show explicit null/coverage/error, not zero; ERP-only classification suppressed if catalog/campaign incomplete. Campaign errors are counted separately from status; price fields and order data not captured. Read warehouse groups via v2 metadata first, then separate warehouses v3. FBS campaign stock v2 may include return warehouse, so uncertain roles are never summed and only documented explicit AVAILABLE is compared to one verified warehouse, not FIT. FREEZE remains separate. Exact ERP source is products plus resale items; inactive/ambiguous/remote-only and ERP-only are separate; case and vendorCode matches are suggested only. PRIMARY ledger with ambiguous/missing/negative data is not automatically inferred or repaired.

## Test
`node scripts/yandex-market-readonly.test.mjs` validates fixture responses, pagination, scopes, exact mapping, stock type/warehouse separation, partial/duplicate behavior and write endpoint denial. With actual owner admin ERP session call `supabase.functions.invoke('yandex-market-readonly',{body:{action:'status'}})` then `action:'audit'`. Status exposes only configured boolean and fixed shop identifiers. Inspect `campaign.apiAvailability`, `catalogComplete`, `campaignOffersComplete`, `phaseErrors`, `summary`, `stockScope`, `stockCoverage`, `stockError`; compare campaign count/status/errors against seller UI, expected 131/125/0 but do not assume matching counts. No use of actual key until user-authorized deployment. No direct ERP frontend build necessary for this backend verification.

## ERP view
`Яндекс Маркет` is administrator-only. Group selection is local display filtering, not marketplace configuration. Groups use actual ERP category and exact audited UUID/article for missing categories and badges; unmatched stays Other. Only exact active sal-001 and sal-005 UUID+article are eligible for a future reviewed positive stock operation; actual publishing requires separately approved server code and is not provided. No writes from this view. Unknown quantities are not zero. No Vercel deployment or live Edge deployment in this candidate.
