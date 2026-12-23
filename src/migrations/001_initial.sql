create table if not exists restaurants(id text primary key, name text not null, city text not null, cuisine text not null,
 description text not null, lat float8 not null, lng float8 not null, rating float8 not null, open_hours text not null,
 is_open boolean not null, price_band int not null);
create table if not exists dishes(id text primary key, restaurant_id text not null references restaurants(id), name text not null,
 veg_type text not null check (veg_type in ('veg','egg','nonveg')), jain_friendly boolean not null, spice_level int not null,
 allergens text[] not null, price int not null, prep_minutes int not null, rating float8 not null);
create index if not exists dishes_restaurant on dishes(restaurant_id);
create index if not exists restaurants_city on restaurants(city);
create table if not exists users(id uuid primary key, email text unique, password_hash text,
 city text not null, address text not null default '', diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
 allergens text[] not null, budget int not null check (budget > 0));
create table if not exists sessions(token_hash text primary key, user_id uuid not null references users(id) on delete cascade,
 expires_at timestamptz not null);
create table if not exists cart_items(user_id uuid references users(id) on delete cascade, dish_id text references dishes(id),
 qty int not null check (qty between 1 and 50), primary key(user_id,dish_id));
create table if not exists confirmations(id uuid primary key, user_id uuid not null references users(id) on delete cascade,
 snapshot text not null, expires_at timestamptz not null, used_at timestamptz);
create table if not exists orders(id uuid primary key, user_id uuid not null references users(id) on delete cascade,
 restaurant_id text not null, items jsonb not null, total int not null, address text not null, eta_minutes int not null,
 created_at timestamptz not null default now(), cancelled_at timestamptz);
alter table users add column if not exists lat float8;
alter table users add column if not exists lng float8;
alter table confirmations add column if not exists approved_at timestamptz;
create table if not exists favourites(user_id uuid references users(id) on delete cascade, restaurant_id text references restaurants(id), primary key(user_id,restaurant_id));
create table if not exists constraints(user_id uuid primary key references users(id) on delete cascade, allergens text[] not null, diet text, budget int);
create table if not exists preferences(id uuid primary key, user_id uuid not null references users(id) on delete cascade, text text not null, created_at timestamptz not null default now());
