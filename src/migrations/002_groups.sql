create table if not exists groups(id uuid primary key, host_id uuid not null references users(id) on delete cascade, restaurant_id text not null references restaurants(id),
 invite_hash text unique not null, status text not null default 'open' check (status in ('open','closed','placed')), expires_at timestamptz not null);
create table if not exists group_members(group_id uuid references groups(id) on delete cascade, user_id uuid references users(id) on delete cascade, name text not null, left_at timestamptz, primary key(group_id,user_id));
create table if not exists group_items(group_id uuid references groups(id) on delete cascade, user_id uuid references users(id) on delete cascade, dish_id text references dishes(id),
 qty int not null check (qty between 1 and 20), primary key(group_id,user_id,dish_id));
