// Each entry is one migration; the index + 1 is stored in PRAGMA user_version.
export const MIGRATIONS: string[] = [
  `
  create table models (
    id integer primary key,
    user_id text not null default 'local',
    name text not null,
    provider text not null check (provider in ('anthropic', 'azure-openai')),
    model text not null,
    endpoint text,
    api_version text,
    caps text not null default '{"tools":true,"vision":true,"computerUse":false}',
    input_price_per_mtok real,
    output_price_per_mtok real,
    created_at integer not null default (unixepoch() * 1000)
  );
  create table connector_settings (
    connector_id text primary key,
    user_id text not null default 'local',
    mode text not null check (mode in ('browser', 'desktop', 'api')),
    enabled integer not null default 1,
    status text not null default 'unknown',
    checked_at integer
  );
  create table accounts (
    id integer primary key,
    user_id text not null default 'local',
    platform text not null,
    external_id text not null,
    handle text not null,
    kind text not null check (kind in ('personal', 'company_page', 'creator')),
    included integer not null default 1,
    unique (user_id, platform, external_id)
  );
  create table runs (
    id integer primary key,
    user_id text not null default 'local',
    job text not null check (job in ('collect', 'report')),
    model_id integer,
    status text not null check (status in ('queued', 'running', 'done', 'failed', 'stopped', 'interrupted')),
    started_at integer not null,
    finished_at integer,
    usage text,
    params text,
    error text
  );
  create table run_workers (
    id integer primary key,
    run_id integer not null references runs(id),
    account_id integer references accounts(id),
    label text not null,
    status text not null check (status in ('running', 'done', 'failed', 'signed_out', 'stopped')),
    error text,
    usage text,
    finished_at integer
  );
  create table run_steps (
    id integer primary key,
    worker_id integer not null references run_workers(id),
    n integer not null,
    kind text not null check (kind in ('model', 'tool_call', 'tool_result', 'refusal', 'log')),
    payload text not null,
    screenshot_path text,
    at integer not null
  );
  create index run_steps_worker on run_steps(worker_id, n);
  create table account_snapshots (
    id integer primary key,
    user_id text not null default 'local',
    account_id integer not null references accounts(id),
    run_id integer references runs(id),
    captured_at integer not null,
    followers integer,
    followers_change integer,
    profile_views integer,
    reach integer,
    impressions integer,
    window_days integer
  );
  create table posts (
    id integer primary key,
    user_id text not null default 'local',
    account_id integer not null references accounts(id),
    url text not null,
    external_id text not null,
    published_at integer,
    format text not null,
    text text,
    untagged integer not null default 0,
    first_run_id integer references runs(id),
    unique (account_id, external_id)
  );
  create table post_metric_snapshots (
    id integer primary key,
    user_id text not null default 'local',
    post_id integer not null references posts(id),
    run_id integer references runs(id),
    captured_at integer not null,
    views integer,
    impressions integer,
    likes integer,
    comments integer,
    shares integer,
    saves integer,
    extra text
  );
  create index pms_post on post_metric_snapshots(post_id, captured_at);
  create table topics (
    id integer primary key,
    user_id text not null default 'local',
    name text not null,
    status text not null check (status in ('active', 'suggested', 'rejected')),
    unique (user_id, name)
  );
  create table post_topics (
    post_id integer not null references posts(id),
    topic_id integer not null references topics(id),
    set_by text not null check (set_by in ('model', 'user')),
    primary key (post_id, topic_id)
  );
  create table reports (
    id integer primary key,
    user_id text not null default 'local',
    run_id integer references runs(id),
    request text not null,
    audience text not null check (audience in ('me', 'partner')),
    markdown text not null,
    queries text not null,
    warnings text,
    created_at integer not null
  );
  create table saved_requests (
    id integer primary key,
    user_id text not null default 'local',
    name text not null,
    request text not null,
    audience text not null check (audience in ('me', 'partner'))
  );
  create table settings (
    key text primary key,
    user_id text not null default 'local',
    value text not null
  );
  `,
];
