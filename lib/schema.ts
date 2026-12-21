/**
 * The whole database schema in one place, so the serverless runtime can create
 * it on a cold start without reading files off disk. `create table if not
 * exists` makes it safe to run on every boot.
 */
export const SCHEMA_SQL = `
create extension if not exists pgcrypto;

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text unique,
  password_hash text,
  name          text not null default 'Genie user',
  phone         text,
  diet          text not null default 'nonveg' check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens     text[] not null default '{}',
  budget        integer,
  city          text not null default 'Bengaluru',
  address_line  text not null default '100 Ft Road, Indiranagar, Bengaluru',
  lat           double precision not null default 12.9719,
  lng           double precision not null default 77.6412,
  budget_cap    integer,
  is_eval       boolean not null default false,
  created_at    timestamptz not null default now()
);

alter table users add column if not exists budget_cap integer;

create table if not exists sessions (
  token_hash text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists restaurants (
  id              text primary key,
  name            text not null,
  city            text not null,
  cuisine         text not null,
  description     text not null,
  description_raw text not null,
  lat             double precision,
  lng             double precision,
  rating          numeric(2,1),
  open_hours      text,
  is_open         boolean not null,
  price_band      integer
);

create table if not exists dishes (
  id            text primary key,
  restaurant_id text not null references restaurants(id) on delete cascade,
  name          text not null,
  veg_type      text not null,
  jain_friendly boolean not null,
  spice_level   integer not null,
  allergens     text[] not null default '{}',
  price         integer not null,
  prep_minutes  integer not null,
  rating        numeric(2,1)
);
create index if not exists dishes_restaurant_idx on dishes(restaurant_id);

create table if not exists carts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  restaurant_id text not null references restaurants(id),
  created_at    timestamptz not null default now()
);
create index if not exists carts_user_idx on carts(user_id);

create table if not exists cart_items (
  id      uuid primary key default gen_random_uuid(),
  cart_id uuid not null references carts(id) on delete cascade,
  dish_id text not null references dishes(id),
  qty     integer not null check (qty > 0),
  unique (cart_id, dish_id)
);

create table if not exists confirmations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id) on delete cascade,
  cart_id          uuid not null,
  fingerprint      text not null,
  total            integer not null,
  needs_budget_ack boolean not null default false,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  consumed_at      timestamptz
);

create table if not exists orders (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  restaurant_id text not null,
  status        text not null default 'PLACED',
  total         integer not null,
  items         jsonb not null,
  eta_minutes   integer not null,
  address       text not null,
  placed_at     timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists orders_user_idx on orders(user_id, placed_at desc);

create table if not exists order_events (
  id       bigserial primary key,
  order_id uuid not null references orders(id) on delete cascade,
  status   text not null,
  at       timestamptz not null default now()
);
create index if not exists order_events_order_idx on order_events(order_id);
`;
