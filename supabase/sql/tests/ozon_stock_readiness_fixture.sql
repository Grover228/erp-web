ALTER TABLE public.ozon_order_mirror ADD COLUMN last_seen_at timestamptz;
UPDATE public.ozon_order_mirror o SET last_seen_at=s.refreshed_at FROM public.ozon_order_sync_state s WHERE s.seller_client_id=o.seller_client_id AND s.scheme=o.scheme;
