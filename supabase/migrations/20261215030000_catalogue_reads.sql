create table public.catalogue_reads (
  dealer_id uuid primary key references public.dealers (id) on delete cascade,
  next_page integer not null check (next_page >= 1),
  read_at timestamptz not null,
  found integer not null default 0 check (found >= 0),
  added integer not null default 0 check (added >= 0),
  changed integer not null default 0 check (changed >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  updated_at timestamptz not null default now()
);

alter table public.catalogue_reads enable row level security;

revoke all on table public.catalogue_reads from public, anon, authenticated;
grant select, insert, update, delete on table public.catalogue_reads to service_role;
