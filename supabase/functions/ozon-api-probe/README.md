# Ozon API read-only probe
Purpose: test real Seller API method access without modifying the ERP database or seller inventory. Not a production rollout, historical sync or financial correction.

## Deployment
Deploy only after explicit production approval, with JWT verification enabled, in the existing ERP Supabase project. Do not copy seller secrets to clients or to the repository. The function checks the authenticated ERP employee's admin role before contacting Ozon. It sends exactly one read-only POST per invocation to a fixed host; payload is bounded and redirects are disabled.

## Invocation
From an authenticated administrator's ERP client:
```ts
const { data, error } = await supabase.functions.invoke("ozon-api-probe", {
  body: { method: "stocks", payload: { skus: ["REPLACE_WITH_REAL_SKU"] } }
});
```
Use a real SKU, not a product ID. Method names: `stocks`, `clusters`, `locality-total`, `locality-by-cluster`, `locality-by-item`, `turnover`, `fbo-postings`, `finance-types`, `finance-day`. Supply the exact request body from the current Seller API docs for each method. A 400 means the request needs correction; do not interpret it as lack of Premium. A 403 indicates access was denied but does not identify the reason; check permissions/subscription. A 429 means rate limiting; no automatic retries. A 2xx with JSON confirms this specific request only, not historical availability or completeness. The response contains status, timing, field names and counts, never response values or raw error messages.

Docs: https://docs.ozon.ru/api/seller/ ; https://seller-edu.ozon.ru/analytics-and-metrics/graphs/kak-umenshit-srednee-vremya-dostavki

Tests: `node --test supabase/functions/ozon-api-probe/logic.test.mjs`. Mock tests do not establish live access. Compare successful responses against Excel exports in a separate approved integration phase.

No database migrations, no existing files changed, no new secrets. Before rollout verify administrator and non-administrator invocation, one small valid request per endpoint, compare successful response fields with the current docs, and check limits.
