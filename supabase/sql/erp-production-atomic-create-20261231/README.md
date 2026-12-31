Source archive of ERP atomic PR creation release 2026-12-31.
01-stage is applied separately under explicit approval, not auto-run from Git.
02-authorized-cutover revokes only direct authenticated INSERT after verified frontend and route audit.
Do not replay either SQL on production. Preserve order/reservation/request/proof history. Rollback unused stage only before any use; if reverting UI after cutover, restore exact INSERT grant first, then previous frontend. Edge owner digest is deployment-only and not stored here.
