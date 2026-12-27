create table public.chz_paid_cis_oct2026_detail_report (
 report_key text primary key check(report_key='paid-cis-gismt-2026-10-lp-detail-04621208023002'),
 owner_id uuid not null references auth.users(id) on delete restrict,
 status text not null check(status in ('creating','created','uncertain','report_pending','report_complete','terminal')),
 task_id uuid unique, remote_status text check(remote_status in ('PREPARATION','COMPLETED','CANCELED','ARCHIVE','FAILED')),
 result_id uuid unique, archive_hash text check(archive_hash ~ '^[a-f0-9]{64}$'),
 summary jsonb, last_http integer check(last_http between 100 and 599), last_checked_at timestamptz, created_at timestamptz not null default now(),
 check(status not in ('created','report_pending','report_complete','terminal') or task_id is not null),
 check(status <> 'report_complete' or (result_id is not null and archive_hash is not null and summary is not null and remote_status='COMPLETED'))
);
alter table public.chz_paid_cis_oct2026_detail_report enable row level security;
alter table public.chz_paid_cis_oct2026_detail_report force row level security;
revoke all privileges on table public.chz_paid_cis_oct2026_detail_report from public,anon,authenticated,service_role;
grant select,insert,update on table public.chz_paid_cis_oct2026_detail_report to service_role;
