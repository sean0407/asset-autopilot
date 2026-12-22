-- 個人資產核心。所有表都在 app schema，不對外公開。
create schema if not exists app;
revoke all on schema app from public;

-- 伺服器連線用的角色：不能繞過 RLS，本身看不到任何資料，要切成 app_member 並帶入使用者身分
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_member') then create role app_member nologin noinherit nobypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'app_server') then create role app_server login noinherit nobypassrls; end if;
end $$;
alter role app_server set statement_timeout = '20s';
alter role app_server set idle_in_transaction_session_timeout = '60s';
grant app_member to app_server;
grant app_member to current_user;

-- ---------- 登入 ----------
-- 密碼雜湊只有這個 schema 的函式碰得到；app_server 不能讀，切成 app_member 後整個 schema 都看不到
create schema login;
revoke all on schema login from public;
create extension if not exists pgcrypto with schema login;
grant usage on schema login to app_server;
create table login.users (
  id uuid primary key default gen_random_uuid(), email text not null unique check (email = lower(email)),
  password_hash text not null, created_at timestamptz not null default now()
);
create table login.sessions (
  id uuid primary key default gen_random_uuid(), token_hash text not null unique,
  user_id uuid not null references login.users(id) on delete cascade,
  created_at timestamptz not null default now(), expires_at timestamptz not null, verified_at timestamptz -- 通過第二步驗證的時間
);
create index on login.sessions (user_id);
create index on login.sessions (expires_at);
-- last_step 記住用過的時間格，同一組驗證碼不能用第二次
create table login.factors (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references login.users(id) on delete cascade,
  secret_enc text not null, verified_at timestamptz, last_step bigint not null default 0, created_at timestamptz not null default now()
);
create index on login.factors (user_id);
-- 每人最多三個綁好的驗證器。先鎖住帳號再數，兩個分頁同時綁也不會超過
create function login.factor_limit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from login.users where id = new.user_id for no key update;
  if (select count(*) from login.factors where user_id = new.user_id and verified_at is not null) >= 3 then return null; end if;
  return new;
end $$;
revoke all on function login.factor_limit() from public;
create trigger factor_limit before update on login.factors for each row when (old.verified_at is null and new.verified_at is not null) execute function login.factor_limit();
create table login.invites (code_hash text primary key, expires_at timestamptz not null, used_by uuid references login.users(id) on delete set null, used_at timestamptz);
grant select, insert, update, delete on login.sessions, login.factors to app_server;
grant usage on schema app to app_member;

create table app.owners (
  user_id uuid primary key references login.users(id) on delete cascade,
  -- 第一次綁定驗證器用的一次性啟用碼（只存指紋），綁好就清掉
  enroll_hash text, enroll_expires_at timestamptz,
  created_at timestamptz not null default now()
);

create function app.uid() returns uuid language sql stable set search_path = '' as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- 必須是登記的擁有者，而且這次登入已通過第二步驗證（排程帶 system）
create function app.allowed(row_user uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select row_user = app.uid()
     and current_setting('app.assurance', true) in ('aal2', 'system')
     and exists (select 1 from app.owners o where o.user_id = app.uid()) $$;
revoke all on function app.allowed(uuid), app.uid() from public;
grant execute on function app.allowed(uuid), app.uid() to app_member;

create function app.owner_ids() returns setof uuid language sql stable security definer set search_path = '' as
$$ select user_id from app.owners $$;
revoke all on function app.owner_ids() from public;
grant execute on function app.owner_ids() to app_server;
-- 只給名單函式用；所有資料表對 app_server 仍然沒有權限
grant usage on schema app to app_server;

create table app.sources (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  connector text not null, label text not null,
  status text not null default 'pending' check (status in ('pending','active','broken','disabled')),
  credentials_enc text,
  -- 換金鑰但查不到權限時，新的先放這裡；同意而且真的抓得到資料才換上，原本那把照常用
  candidate_enc text, candidate_at timestamptz,
  config jsonb not null default '{}',
  permission text not null default 'unknown' check (permission in ('unknown','read_only','unverifiable','rejected','not_applicable')),
  permission_evidence jsonb, permission_approved_at timestamptz,
  stale_after_minutes int not null default 1440 check (stale_after_minutes > 0),
  credential_expires_at timestamptz,
  last_attempt_at timestamptz, last_success_at timestamptz,
  last_error_code text, last_error_help text,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table app.accounts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, source_id uuid,
  external_ref text, name text not null,
  kind text not null check (kind in ('bank','card','brokerage','exchange','wallet','cash','property','loan')),
  currency text not null default 'TWD' check (currency ~ '^[A-Z0-9]{2,12}$'),
  value_kind text not null check (value_kind in ('live','estimated','statement','rule','manual')),
  rule jsonb, archived_at timestamptz,
  -- 最新一次完整更新已經沒有這個帳戶：不再計入，紀錄保留
  gone_at timestamptz, created_at timestamptz not null default now(),
  unique (user_id, id), unique (user_id, source_id, external_ref),
  foreign key (user_id, source_id) references app.sources(user_id, id) on delete cascade
);

-- 原始資料：加密後原樣保存，解析規則改了可以重算
create table app.raw_events (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, source_id uuid,
  channel text not null check (channel in ('ios','android','email','statement','api','manual','rule')),
  payload_enc text not null, content_hash text not null,
  received_at timestamptz not null default now(),
  parse_status text not null default 'pending' check (parse_status in ('pending','parsed','unrecognized','ignored','failed')),
  parser text, parse_note text, digest text, -- 帳單內容的指紋，用來分辨重複與更正版
  unique (user_id, id), unique (user_id, content_hash),
  foreign key (user_id, source_id) references app.sources(user_id, id) on delete cascade
);

-- 餘額紀錄。anchor = 帳單、API 或本人給的準數
create table app.balances (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, account_id uuid not null,
  as_of timestamptz not null, amount numeric(38,18) not null, currency text not null,
  is_anchor boolean not null default true, raw_event_id uuid, created_at timestamptz not null default now(),
  unique (user_id, account_id, as_of, currency, is_anchor),
  foreign key (user_id, account_id) references app.accounts(user_id, id) on delete cascade,
  foreign key (user_id, raw_event_id) references app.raw_events(user_id, id)
);

create table app.holdings (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, account_id uuid not null,
  as_of timestamptz not null, symbol text not null, quantity numeric(38,18) not null,
  price numeric(38,18), currency text not null, price_at timestamptz, raw_event_id uuid,
  unique (user_id, account_id, as_of, symbol),
  foreign key (user_id, account_id) references app.accounts(user_id, id) on delete cascade,
  foreign key (user_id, raw_event_id) references app.raw_events(user_id, id)
);

create table app.transactions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, account_id uuid not null,
  occurred_at timestamptz not null, amount numeric(38,18) not null check (amount <> 0), currency text not null,
  merchant text not null default '',
  kind text not null check (kind in ('expense','income','transfer','card_payment','refund','fee','dividend','trade')),
  category text, status text not null default 'confirmed' check (status in ('confirmed','held','void')),
  transfer_id uuid, reference text,
  -- 外幣刷卡最後以台幣請款：amount 改成請款金額，原幣留在這裡
  original_amount numeric(38,18), original_currency text,
  -- 帳單已經包含的消費，occurred_at 不能晚於結帳；實際刷卡時間留在這裡，給後到的通知比對
  seen_at timestamptz,
  time_exact boolean not null default true, created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, account_id) references app.accounts(user_id, id) on delete cascade
);
create index on app.transactions (user_id, account_id, occurred_at);
create unique index on app.transactions (user_id, account_id, reference) where reference is not null;

create table app.transaction_evidence (
  user_id uuid not null, transaction_id uuid not null, raw_event_id uuid not null, line int not null default 0,
  primary key (user_id, raw_event_id, line),
  foreign key (user_id, transaction_id) references app.transactions(user_id, id) on delete cascade,
  foreign key (user_id, raw_event_id) references app.raw_events(user_id, id) on delete cascade
);

create table app.rates (
  user_id uuid not null, symbol text not null, as_of timestamptz not null,
  twd numeric(38,18) not null check (twd > 0), origin text not null,
  primary key (user_id, symbol, as_of)
);

create table app.dues (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  label text not null, due_on date not null, amount numeric(38,18) not null check (amount > 0), currency text not null default 'TWD',
  pay_account_id uuid, for_account_id uuid, dedupe text not null,
  -- 已繳多少只由繳款紀錄分配，或由本人確認
  paid_amount numeric(38,18) not null default 0 check (paid_amount >= 0), settled_by text check (settled_by in ('record','owner')),
  settled_txn_id uuid, -- 貸款：抵掉這一期的那筆扣款，一筆只能抵一期
  status text not null default 'open' check (status in ('open','paid','carried','void')), raw_event_id uuid, -- carried：沒繳完的已經併進下一期帳單
  unique (user_id, dedupe), unique (settled_txn_id),
  foreign key (user_id, pay_account_id) references app.accounts(user_id, id) on delete cascade,
  foreign key (user_id, for_account_id) references app.accounts(user_id, id) on delete cascade,
  foreign key (user_id, settled_txn_id) references app.transactions(user_id, id) on delete set null (settled_txn_id),
  foreign key (user_id, raw_event_id) references app.raw_events(user_id, id)
);

create table app.questions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null check (kind in ('duplicate','transfer','recurring','category','suspicious','reconcile','unpaid')),
  subject text not null, detail jsonb not null, urgent boolean not null default false,
  -- 回答的先後順序：拿到鎖之後才編號，復原時用它判斷，不用時間
  answer text, undo jsonb, answered_at timestamptz, answered_no bigint, created_at timestamptz not null default now(),
  unique (user_id, kind, subject)
);

create table app.rules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null, match text not null, action jsonb not null, question_id uuid,
  created_at timestamptz not null default now(), unique (user_id, kind, match)
);

create table app.notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null check (kind in ('weekly','suspicious','shortfall','source_down','security')),
  dedupe text not null, body text not null, status text not null default 'queued' check (status in ('queued','sent','failed')),
  attempts int not null default 0, last_error text, created_at timestamptz not null default now(), sent_at timestamptz,
  useful boolean, unique (user_id, dedupe)
);

create table app.attention (
  id bigint generated always as identity primary key, user_id uuid not null,
  started_at timestamptz not null, seconds int not null check (seconds between 0 and 3600), setup boolean not null default false
);

create table app.costs (
  user_id uuid not null, month date not null, service text not null,
  twd numeric(14,2) not null check (twd >= 0), note text, primary key (user_id, month, service)
);

create table app.devices (
  user_id uuid not null, device_hash text not null, label text not null,
  first_seen timestamptz not null default now(), last_seen timestamptz not null default now(), primary key (user_id, device_hash)
);

create table app.audit (
  id bigint generated always as identity primary key, user_id uuid not null,
  action text not null, target text, at timestamptz not null default now()
);

create index on app.transaction_evidence (user_id, transaction_id);
create index on app.balances (user_id, raw_event_id);
create index on app.holdings (user_id, raw_event_id);
create index on app.dues (user_id, raw_event_id);
create index on app.dues (user_id, pay_account_id);
create index on app.dues (user_id, for_account_id);
create index on app.raw_events (user_id, source_id);

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    if t <> 'owners' then
      execute format('create policy owner_only on app.%I to app_member using (app.allowed(user_id)) with check (app.allowed(user_id))', t);
      execute format('alter table app.%I add foreign key (user_id) references app.owners(user_id) on delete cascade', t);
      execute format('grant select, insert, update, delete on app.%I to app_member', t);
    end if;
  end loop;
end $$;
-- 稽核紀錄只能新增與讀取
revoke update, delete on app.audit from app_member;
grant usage on all sequences in schema app to app_member;
-- owners 表 force RLS 後，definer 函式的擁有者 仍需能讀
create policy definer_read on app.owners for select to current_user using (true);
create policy admin_write on app.owners for all to current_user using (true) with check (true);

-- 登入失敗次數。放在另一個 schema，任何應用角色都不能直接讀寫
create schema gate;
revoke all on schema gate from public;
create table gate.attempts (key text primary key, fails int not null default 0, last_at timestamptz not null default now(), locked_until timestamptz);
create function app.attempt_locked(k text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from gate.attempts where key = k and locked_until > now()) $$;
-- 先記一次失敗再去驗證，成功才清掉；同時送很多次也繞不過
create function app.attempt_begin(k text, max_fails int) returns boolean language plpgsql security definer set search_path = '' as $$
declare r gate.attempts;
begin
  delete from gate.attempts where last_at < now() - interval '1 day';
  insert into gate.attempts as a(key, fails) values (k, 1)
  on conflict (key) do update set
    fails = case when a.locked_until > now() then a.fails when a.locked_until is not null or a.last_at < now() - interval '1 hour' then 1 else a.fails + 1 end,
    locked_until = case when a.locked_until > now() then a.locked_until when a.locked_until is null and a.last_at >= now() - interval '1 hour' and a.fails + 1 > max_fails then now() + interval '15 minutes' end,
    last_at = now()
  returning * into r;
  return r.locked_until is null;
end $$;
-- 驗證失敗後呼叫：第 max_fails 次失敗就鎖，不等下一次
create function app.attempt_fail(k text, max_fails int) returns void language sql security definer set search_path = '' as
$$ update gate.attempts set locked_until = now() + interval '15 minutes' where key = k and fails >= max_fails and (locked_until is null or locked_until <= now()) $$;
create function app.attempt_ok(k text) returns void language sql security definer set search_path = '' as $$ delete from gate.attempts where key = k $$;
-- 啟用碼：建立帳號的人才有，知道密碼的人搶不走第一次綁定
create function app.enroll_allowed(u uuid, h text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from app.owners where user_id = u and enroll_hash = h and enroll_expires_at > now()) $$;
-- 還留著啟用碼＝還沒完成第一次綁定。就算有人只靠密碼先綁了自己的驗證器，也進不來
create function app.owner_ready(u uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from app.owners where user_id = u and enroll_hash is null) $$;
-- 知道密碼的人可能搶先綁了自己的驗證器：開始綁定時全部清掉，完成時只留這一個，其他登入也一起失效
create function app.enroll_begin(u uuid, h text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- 和完成綁定排隊：另一個分頁剛完成的話，這裡會看到碼已經用掉，不能把剛綁好的驗證器刪掉
  perform 1 from app.owners where user_id = u for update;
  if not app.enroll_allowed(u, h) then return false; end if;
  delete from login.factors where user_id = u;
  return true;
end $$;
create function app.enroll_done(u uuid, h text, keep_factor uuid, keep_session uuid) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from app.owners where user_id = u for update;
  if keep_session is null or not app.enroll_allowed(u, h) or not exists (select 1 from login.factors where id = keep_factor and user_id = u and verified_at is not null) then return false; end if;
  delete from login.factors where user_id = u and id <> keep_factor;
  delete from login.sessions where user_id = u and id <> keep_session;
  update app.owners set enroll_hash = null, enroll_expires_at = null where user_id = u;
  return true;
end $$;
revoke all on function app.attempt_locked(text), app.attempt_begin(text, int), app.attempt_fail(text, int), app.attempt_ok(text), app.enroll_allowed(uuid, text), app.owner_ready(uuid), app.enroll_begin(uuid, text), app.enroll_done(uuid, text, uuid, uuid) from public;
grant execute on function app.attempt_locked(text), app.attempt_begin(text, int), app.attempt_fail(text, int), app.attempt_ok(text), app.enroll_allowed(uuid, text), app.owner_ready(uuid), app.enroll_begin(uuid, text), app.enroll_done(uuid, text, uuid, uuid) to app_server;

-- 完整刪除：清掉本人全部資料，保留登入帳號
create function app.erase_everything() returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := app.uid();
begin
  -- 排程（system）可以整理資料，但不能刪除全部；一定要本人這次登入過了第二步驗證
  if not app.allowed(me) or current_setting('app.assurance', true) is distinct from 'aal2' then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 和入帳、更新用同一把鎖：等進行中的寫入結束再刪，刪完後它們的來源已不存在，寫不回來
  perform pg_advisory_xact_lock(hashtextextended(me::text, 1));
  delete from app.owners where user_id = me;
  insert into app.owners(user_id) values (me);
end $$;
revoke all on function app.erase_everything() from public;
grant execute on function app.erase_everything() to app_member;

-- secret 是伺服器先用金鑰算過的值，不是密碼原文。帳號不存在也花一樣的時間，不能用快慢猜出誰有帳號
create function login.check_password(mail text, secret text) returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare u login.users;
begin
  select * into u from login.users where email = mail;
  if login.crypt(secret, coalesce(u.password_hash, '$2a$11$abcdefghijklmnopqrstuu')) = u.password_hash
     and exists (select 1 from app.owners where user_id = u.id) then return u.id; end if;
  return null;
end $$;
-- 只有邀請碼能註冊，用過就失效；同一組碼接著用來綁定第一個驗證器
create function login.sign_up(mail text, secret text, invite text, max_accounts int) returns boolean language plpgsql security definer set search_path = '' as $$
declare id uuid;
begin
  perform 1 from login.invites where code_hash = invite and used_at is null and expires_at > now() for update;
  if not found then return false; end if;
  -- 名額：同時註冊的人排隊檢查，才不會一起擠進最後一個位子
  perform pg_advisory_xact_lock(hashtextextended('sign_up', 2));
  if (select count(*) from app.owners) >= coalesce(max_accounts, 0) then return false; end if;
  insert into login.users(email, password_hash) values (mail, login.crypt(secret, login.gen_salt('bf', 11))) on conflict (email) do nothing returning users.id into id;
  if id is null then return false; end if;
  insert into app.owners(user_id, enroll_hash, enroll_expires_at) values (id, invite, now() + interval '24 hours');
  update login.invites set used_at = now(), used_by = id where code_hash = invite;
  return true;
end $$;
-- 刪除帳號：資料、驗證器與登入一起消失
-- 本人改密碼：要知道舊密碼。改完把其他登入都踢掉
create function login.change_password(who uuid, old_secret text, new_secret text, keep_session uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare h text;
begin
  select password_hash into h from login.users where id = who for update;
  if old_secret is null or new_secret is null or h is null or login.crypt(old_secret, h) is distinct from h then return false; end if;
  update login.users set password_hash = login.crypt(new_secret, login.gen_salt('bf', 11)) where id = who;
  delete from login.sessions where user_id = who and id <> keep_session;
  return true;
end $$;
create function app.delete_account() returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := app.uid();
begin
  if not app.allowed(me) or current_setting('app.assurance', true) is distinct from 'aal2' then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 1));
  delete from login.users where id = me;
end $$;
-- 收信地址裡的權杖指紋對到哪個人，不必逐一翻每個人的資料
create function app.inbox_owner(hashes text[]) returns uuid language sql stable security definer set search_path = '' as
$$ select user_id from app.sources where connector = 'email' and status in ('active','broken') and config->>'tokenHash' = any(hashes) limit 1 $$;
create policy definer_inbox on app.sources for select to current_user using (connector = 'email');
revoke all on function app.inbox_owner(text[]) from public;
grant execute on function app.inbox_owner(text[]) to app_server;
revoke all on function login.check_password(text, text), login.sign_up(text, text, text, int), login.change_password(uuid, text, text, uuid), app.delete_account() from public;
grant execute on function login.check_password(text, text), login.sign_up(text, text, text, int), login.change_password(uuid, text, text, uuid) to app_server;
grant execute on function app.delete_account() to app_member;
