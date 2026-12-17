# ERP 131 — three warehouse preparation
- PRIMARY: receipt of production and procurement. No FBS publication from PRIMARY.
- OZON_FBS: local allocation. Only explicit stock transfers allocate stock. The available balance excludes reservations.
- OZON_FBO: accepted inventory at Ozon. Confirm in-transit and shortages separately before posting.
- No marking flags or automatic allocation based on category. Future opt-in card rule may create a transfer after a confirmed receipt; planned purchases never create sellable stock.
- Existing transfer uses stock-transfer / create_stock_transfer; keep existing permissions and paired ledger movements.
- This release: read-only comparison, manual transfer shortcuts, SQL for empty FBS warehouse (not applied). Exact normalized article match is preliminary, no writes to Ozon.
- Before go-live: reconcile existing Ozon FBS/FBO and local counts, outstanding orders/returns, in-transit, unposted report periods. Review stock-transfer server guards (duplicate lines/concurrency), verify remote FBS warehouse IDs and actual stock API semantics. Implement durable idempotent event ledger and outbox; no new postings or publication until agreed cutoff. Legacy reports remain operational.
- Apply SQL only with approval; validate existing warehouse row and no stock changes. Do not create stock movements for opening balances until reconciliation. 
