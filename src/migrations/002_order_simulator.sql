alter table orders
  add column if not exists status text not null default 'PLACED';

alter table orders
  add column if not exists status_updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_status_check'
  ) then
    alter table orders
      add constraint orders_status_check
      check (status in (
        'PLACED',
        'ACCEPTED',
        'PREPARING',
        'OUT_FOR_DELIVERY',
        'DELIVERED'
      ));
  end if;
end $$;