# Read-only EDO consolidation candidate

Owners only; no legal operation, no new functions. Existing gates are retained exactly. Old six functions must remain active until owner-approved deletion after live validation.

Private source snapshots are NOT in GitHub. Reconstruct deterministically with `python scripts/assemble-edo-readonly-edges.py <private-archive-root>` and test `ERP_EDO_ARCHIVE_ROOT=<private-archive-root> node --test scripts/test-edo-readonly-consolidation.mjs`. Snapshot directories must contain exact rollback/SLUG.json payload from authorized readback. The private legal pins stay exclusively in the secured archive and actual existing Edge bundle.

## Exact candidate payloads
- `edo-audit-review-feed` v17, 23 candidate files, JWT=true; old bundle SHA256 `5ff587ff7c439e454ec9a11c4dc2a63bf41893ab46bc85557f4d15205ca8c78d`; deterministic candidate SHA256 `58e5ac68d66db4579c35c6c386c801d4fdf33719cc86ca8a0cef9e4b1cc2499a`.
- `edo-historical-outgoing-audit` v3, 9 candidate files, JWT=true; old bundle SHA256 `03f28e2d2f1f37b810f1c107aebf09ed559761b56cdf6ada5bce7819bdb7cb09`; deterministic candidate SHA256 `3e77b61fdbfe977157b3f4bf3864be5997a01563bfea18bacaf8b7ce3c2fe5ce`.

## Staging
1. Archive exact 8 live bundles, verify versions/source and no active legal signing. Deploy only 2 existing targets; keep all six originals. No database changes.
2. UI ERP348: change exact explicit source action endpoints, preserve old routes in deployed versions. Existing `audit_feed`, document validation, legal statuses, signature queue and signing RPCs are unchanged. Test against fake data and real read-only status.
3. After independent read-only validation and sufficient legacy-client window, present exact one-by-one deletion list for explicit approval. Unknown external/old clients may still call old names; do not delete if evidence. Six candidates: `edo-fine-fit-source-review`, `edo-shop-joy-source-review`, `edo-legacy-services-source-review`, `edo-reconciliation-acts-source-review`, `edo-returns-source-review`, `edo-historical-outgoing-review`.
4. Rollback before deletions: previous UI deployment and restore original two target bundles. After deletion restore exact archived six first, then previous UI and target bundles. No signature or document state changes, no legal replay.

Tests use real archived handler bodies with synthetic auth/leaf adapters; private document selectors derived only from archived sources in local runtime. No private identifiers hardcoded in tests. No test creates, signs, sends, or dispatches any live document.
