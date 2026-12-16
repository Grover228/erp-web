-- Expand only the Ozon analytics warehouse identifier constraint.
-- Preserve signed nonzero int64 IDs exactly; no row updates or deletes.
-- Keep SKU constraints, PK, FK, RLS and privileges unchanged.
alter table public.ozon_analytics_stock_rows
  drop constraint ozon_analytics_stock_rows_warehouse_id_check,
  add constraint ozon_analytics_stock_rows_warehouse_id_check check (
    case when warehouse_id ~ '^-?[1-9][0-9]{0,19}$'
      then warehouse_id::numeric between -9223372036854775808 and 9223372036854775807
      else false end
  );
comment on constraint ozon_analytics_stock_rows_warehouse_id_check on public.ozon_analytics_stock_rows
  is 'Signed nonzero Ozon warehouse int64, including negative identifiers; not automatically a physical supply destination.';
