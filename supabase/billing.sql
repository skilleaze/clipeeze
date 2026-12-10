-- Clipeazy billing: wallets, markups, ledger. Money is in micro-dollars (1 USD = 1,000,000).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.billing_secret (id int primary key default 1 check (id = 1), hash text not null);
insert into private.billing_secret(id, hash) values (1, 'cd9799465d3f1a5c998c9dc76754a596e280635b752df268637ed2c5d07e96a7') on conflict (id) do update set hash = excluded.hash;

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  default_markup int not null default 20 check (default_markup between 0 and 100),
  fee_pct numeric(5,2) not null default 4.0 check (fee_pct between 0 and 30),
  fee_fixed_cents int not null default 40 check (fee_fixed_cents between 0 and 500),
  dodo_product_id text,
  updated_at timestamptz not null default now()
);
insert into public.settings(id) values (1) on conflict do nothing;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  markup int check (markup between 0 and 100),
  balance bigint not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('topup','charge','refund','settle','adjust')),
  amount bigint not null,          -- signed change to balance (micro-USD)
  cost bigint,                     -- provider cost (micro-USD) for charges
  markup int,
  ref text,
  note text,
  created_at timestamptz not null default now()
);
create unique index if not exists ledger_topup_ref on public.ledger(ref) where kind = 'topup';
create index if not exists ledger_user on public.ledger(user_id, created_at desc);

alter table public.settings enable row level security;
alter table public.profiles enable row level security;
alter table public.ledger enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own ledger" on public.ledger;
create policy "own ledger" on public.ledger for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.profiles, public.ledger, public.settings from anon, authenticated;
revoke select on public.settings from anon, authenticated;

-- every signed-in user gets a profile
create or replace function private.on_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin insert into public.profiles(user_id, email) values (new.id, new.email) on conflict do nothing; return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.on_new_user();
insert into public.profiles(user_id, email) select id, email from auth.users on conflict do nothing;

create or replace function private.ok(p_secret text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or encode(extensions.digest(p_secret, 'sha256'), 'hex') <> (select hash from private.billing_secret where id = 1)
  then raise exception 'not allowed'; end if;
end $$;

create or replace function public.cz_me(p_secret text, p_uid uuid) returns json language plpgsql security definer set search_path = '' as $$
declare p public.profiles; s public.settings;
begin
  perform private.ok(p_secret);
  insert into public.profiles(user_id, email) select id, email from auth.users where id = p_uid on conflict do nothing;
  select * into p from public.profiles where user_id = p_uid;
  select * into s from public.settings where id = 1;
  return json_build_object('balance', p.balance, 'markup', coalesce(p.markup, s.default_markup), 'email', p.email);
end $$;

-- charge: price = cost * (1 + markup%). Fails if the balance can't cover it.
create or replace function public.cz_charge(p_secret text, p_uid uuid, p_cost bigint, p_ref text, p_note text) returns json language plpgsql security definer set search_path = '' as $$
declare m int; price bigint; bal bigint; lid bigint;
begin
  perform private.ok(p_secret);
  if p_cost < 0 then raise exception 'bad cost'; end if;
  select coalesce(p.markup, s.default_markup) into m from public.profiles p, public.settings s where p.user_id = p_uid and s.id = 1;
  if m is null then raise exception 'no profile'; end if;
  price := ceil(p_cost * (100 + m) / 100.0);
  update public.profiles set balance = balance - price where user_id = p_uid and balance >= price returning balance into bal;
  if bal is null then
    return json_build_object('ok', false, 'price', price, 'balance', (select balance from public.profiles where user_id = p_uid));
  end if;
  insert into public.ledger(user_id, kind, amount, cost, markup, ref, note) values (p_uid, 'charge', -price, p_cost, m, p_ref, p_note) returning id into lid;
  return json_build_object('ok', true, 'price', price, 'balance', bal, 'ledger', lid, 'markup', m);
end $$;

-- settle a charge to the provider's real cost (refunds or charges the difference; never drives the balance below zero by more than the difference)
create or replace function public.cz_settle(p_secret text, p_ledger bigint, p_actual_cost bigint) returns json language plpgsql security definer set search_path = '' as $$
declare l public.ledger; newprice bigint; diff bigint; bal bigint;
begin
  perform private.ok(p_secret);
  select * into l from public.ledger where id = p_ledger and kind = 'charge';
  if l.id is null then raise exception 'no charge'; end if;
  if exists (select 1 from public.ledger where ref = 'settle:' || p_ledger) then return json_build_object('ok', true, 'already', true); end if;
  newprice := ceil(p_actual_cost * (100 + l.markup) / 100.0);
  diff := (-l.amount) - newprice;           -- positive = refund to user
  update public.profiles set balance = balance + diff where user_id = l.user_id returning balance into bal;
  insert into public.ledger(user_id, kind, amount, cost, markup, ref, note) values (l.user_id, 'settle', diff, p_actual_cost, l.markup, 'settle:' || p_ledger, 'Adjusted to the real cost');
  return json_build_object('ok', true, 'diff', diff, 'balance', bal);
end $$;

create or replace function public.cz_refund(p_secret text, p_ledger bigint, p_note text) returns json language plpgsql security definer set search_path = '' as $$
declare l public.ledger; bal bigint;
begin
  perform private.ok(p_secret);
  select * into l from public.ledger where id = p_ledger and kind = 'charge';
  if l.id is null then raise exception 'no charge'; end if;
  if exists (select 1 from public.ledger where ref = 'refund:' || p_ledger or ref = 'settle:' || p_ledger) then return json_build_object('ok', true, 'already', true); end if;
  update public.profiles set balance = balance - l.amount where user_id = l.user_id returning balance into bal;
  insert into public.ledger(user_id, kind, amount, ref, note) values (l.user_id, 'refund', -l.amount, 'refund:' || p_ledger, coalesce(p_note, 'Failed generation refunded'));
  return json_build_object('ok', true, 'balance', bal);
end $$;

-- top-up after payment: credit = paid - payment fee (fee_pct% + fee_fixed), so the markup is profit after fees
create or replace function public.cz_topup(p_secret text, p_uid uuid, p_paid_cents bigint, p_payment_id text) returns json language plpgsql security definer set search_path = '' as $$
declare s public.settings; credit bigint; bal bigint;
begin
  perform private.ok(p_secret);
  if exists (select 1 from public.ledger where kind = 'topup' and ref = p_payment_id) then return json_build_object('ok', true, 'already', true); end if;
  select * into s from public.settings where id = 1;
  credit := greatest(0, floor((p_paid_cents * (1 - s.fee_pct / 100.0) - s.fee_fixed_cents) * 10000));
  insert into public.profiles(user_id, email) select id, email from auth.users where id = p_uid on conflict do nothing;
  update public.profiles set balance = balance + credit where user_id = p_uid returning balance into bal;
  insert into public.ledger(user_id, kind, amount, ref, note) values (p_uid, 'topup', credit, p_payment_id, 'Paid ' || to_char(p_paid_cents / 100.0, 'FM999990.00') || ' USD');
  return json_build_object('ok', true, 'credit', credit, 'balance', bal);
end $$;

-- admin
create or replace function public.cz_admin_overview(p_secret text) returns json language plpgsql security definer set search_path = '' as $$
begin
  perform private.ok(p_secret);
  return json_build_object(
    'settings', (select row_to_json(s) from public.settings s where id = 1),
    'users', coalesce((select json_agg(u order by u.created_at desc) from (
      select p.user_id, p.email, p.markup, p.balance, p.created_at,
        coalesce((select -sum(amount) from public.ledger l where l.user_id = p.user_id and l.kind in ('charge','settle','refund')), 0) as spent,
        coalesce((select sum(cost) from public.ledger l where l.user_id = p.user_id and l.kind = 'charge'), 0) as cost,
        coalesce((select sum(amount) from public.ledger l where l.user_id = p.user_id and l.kind = 'topup'), 0) as topped_up
      from public.profiles p) u), '[]'::json),
    'recent', coalesce((select json_agg(r) from (select l.*, p.email from public.ledger l left join public.profiles p using (user_id) order by l.id desc limit 60) r), '[]'::json)
  );
end $$;

create or replace function public.cz_admin_settings(p_secret text, p_default int, p_fee_pct numeric, p_fee_fixed int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.ok(p_secret);
  update public.settings set default_markup = p_default, fee_pct = p_fee_pct, fee_fixed_cents = p_fee_fixed, updated_at = now() where id = 1;
end $$;

create or replace function public.cz_admin_product(p_secret text, p_product text) returns text language plpgsql security definer set search_path = '' as $$
begin
  perform private.ok(p_secret);
  if p_product is not null then update public.settings set dodo_product_id = p_product where id = 1; end if;
  return (select dodo_product_id from public.settings where id = 1);
end $$;

create or replace function public.cz_admin_markup(p_secret text, p_uid uuid, p_markup int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.ok(p_secret);
  update public.profiles set markup = p_markup where user_id = p_uid;
end $$;

create or replace function public.cz_admin_adjust(p_secret text, p_uid uuid, p_amount bigint, p_note text) returns json language plpgsql security definer set search_path = '' as $$
declare bal bigint;
begin
  perform private.ok(p_secret);
  update public.profiles set balance = balance + p_amount where user_id = p_uid returning balance into bal;
  insert into public.ledger(user_id, kind, amount, note) values (p_uid, 'adjust', p_amount, coalesce(p_note, 'Admin adjustment'));
  return json_build_object('balance', bal);
end $$;

revoke all on function private.ok(text), private.on_new_user() from public, anon, authenticated;


-- Complimentary accounts: membership always active, generations free (logged at real cost, charged 0).
alter table public.profiles add column if not exists complimentary boolean not null default false;

create or replace function public.cz_charge(p_secret text, p_uid uuid, p_cost bigint, p_ref text, p_note text)
 returns json language plpgsql security definer set search_path to '' as $function$
declare m int; f numeric; price bigint; bal bigint; lid bigint; comp boolean;
begin
  perform private.ok(p_secret);
  if p_cost < 0 then raise exception 'bad cost'; end if;
  select coalesce(p.markup, s.default_markup), s.fee_pct, p.complimentary into m, f, comp from public.profiles p, public.settings s where p.user_id = p_uid and s.id = 1;
  if m is null then raise exception 'no profile'; end if;
  if comp then
    select balance into bal from public.profiles where user_id = p_uid;
    insert into public.ledger(user_id, kind, amount, cost, markup, ref, note) values (p_uid, 'charge', 0, p_cost, m, p_ref, left('Complimentary: ' || coalesce(p_note, ''), 200)) returning id into lid;
    return json_build_object('ok', true, 'price', 0, 'balance', bal, 'ledger', lid, 'markup', m, 'complimentary', true);
  end if;
  price := ceil(p_cost * (100 + m) / 100.0 * (100 + f) / 100.0 * private.offer_factor());
  update public.profiles set balance = balance - price where user_id = p_uid and balance >= price returning balance into bal;
  if bal is null then
    return json_build_object('ok', false, 'price', price, 'balance', (select balance from public.profiles where user_id = p_uid));
  end if;
  insert into public.ledger(user_id, kind, amount, cost, markup, ref, note) values (p_uid, 'charge', -price, p_cost, m, p_ref, p_note) returning id into lid;
  return json_build_object('ok', true, 'price', price, 'balance', bal, 'ledger', lid, 'markup', m);
end $function$;

create or replace function public.cz_me(p_secret text, p_uid uuid)
 returns json language plpgsql security definer set search_path to '' as $function$
declare p public.profiles; s public.settings;
begin
  perform private.ok(p_secret);
  insert into public.profiles(user_id, email) select id, email from auth.users where id = p_uid on conflict do nothing;
  select * into p from public.profiles where user_id = p_uid;
  select * into s from public.settings where id = 1;
  return json_build_object('balance', p.balance, 'markup', coalesce(p.markup, s.default_markup), 'fee', s.fee_pct, 'email', p.email,
    'auto_on', p.auto_on and p.dodo_sub_id is not null, 'auto_amount_cents', p.auto_amount_cents, 'sub', p.dodo_sub_id, 'auto_last_at', p.auto_last_at,
    'plan_active', p.complimentary or coalesce(p.plan_until > now(), false), 'plan_until', p.plan_until, 'plan_sub', p.plan_sub_id, 'plan_cancelled', p.plan_cancelled,
    'plan_price_cents', s.plan_price_cents, 'plan_bonus_pct', s.plan_bonus_pct, 'plan_required', s.plan_required, 'complimentary', p.complimentary);
end $function$;

create or replace function public.cz_admin_overview(p_secret text)
 returns json language plpgsql security definer set search_path to '' as $function$
begin
  perform private.ok(p_secret);
  return json_build_object(
    'settings', (select row_to_json(s) from public.settings s where id = 1),
    'members', (select count(*) from public.profiles where plan_until > now() or complimentary),
    'users', coalesce((select json_agg(u order by u.created_at desc) from (
      select p.user_id, p.email, p.markup, p.balance, p.created_at, (p.complimentary or coalesce(p.plan_until > now(), false)) as member, p.plan_until, p.complimentary,
        coalesce((select -sum(amount) from public.ledger l where l.user_id = p.user_id and l.kind in ('charge','settle','refund')), 0) as spent,
        coalesce((select sum(cost) from public.ledger l where l.user_id = p.user_id and l.kind = 'charge'), 0) as cost,
        coalesce((select sum(amount) from public.ledger l where l.user_id = p.user_id and l.kind = 'topup'), 0) as topped_up
      from public.profiles p) u), '[]'::json),
    'recent', coalesce((select json_agg(r) from (select l.*, p.email from public.ledger l left join public.profiles p using (user_id) order by l.id desc limit 60) r), '[]'::json)
  );
end $function$;

create or replace function public.cz_admin_complimentary(p_secret text, p_uid uuid, p_on boolean)
 returns void language plpgsql security definer set search_path to '' as $function$
begin
  perform private.ok(p_secret);
  insert into public.profiles(user_id, email) select id, email from auth.users where id = p_uid on conflict do nothing;
  update public.profiles set complimentary = p_on where user_id = p_uid;
end $function$;

-- Sketcheaze projects, kept per user so they open on every device and address.
create table if not exists public.sketch_projects (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (length(id) between 4 and 40),
  name text not null default '',
  thumb text,
  rooms int not null default 0,
  data jsonb,
  updated_at bigint not null,
  deleted boolean not null default false,
  primary key (user_id, id)
);
alter table public.sketch_projects enable row level security;
create policy "own sketch projects: read" on public.sketch_projects for select to authenticated using (user_id = (select auth.uid()));
create policy "own sketch projects: add" on public.sketch_projects for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own sketch projects: change" on public.sketch_projects for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own sketch projects: remove" on public.sketch_projects for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.sketch_projects from anon;
grant select, insert, update, delete on public.sketch_projects to authenticated;
