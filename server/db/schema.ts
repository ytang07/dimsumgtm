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
  `
  create table media (
    id integer primary key,
    user_id text not null default 'local',
    sha256 text not null,
    path text not null,
    kind text not null check (kind in ('image', 'video', 'pdf')),
    mime text not null,
    bytes integer not null,
    name text,
    created_at integer not null default (unixepoch() * 1000),
    unique (user_id, sha256)
  );
  create table drafts (
    id integer primary key,
    user_id text not null default 'local',
    caption text not null default '',
    title text,
    status text not null default 'draft' check (status in ('draft', 'approved', 'canceled')),
    approved_hash text,
    approved_at integer,
    created_at integer not null default (unixepoch() * 1000),
    updated_at integer not null default (unixepoch() * 1000)
  );
  create table draft_media (
    draft_id integer not null references drafts(id) on delete cascade,
    media_id integer not null references media(id),
    position integer not null,
    primary key (draft_id, position)
  );
  create table draft_targets (
    id integer primary key,
    user_id text not null default 'local',
    draft_id integer not null references drafts(id) on delete cascade,
    account_id integer not null references accounts(id),
    scheduled_at integer not null,
    caption_override text,
    status text not null default 'pending' check (status in ('pending', 'scheduled', 'posting', 'posted', 'failed', 'missed', 'unsure', 'canceled')),
    post_url text,
    error text,
    screenshot_before text,
    screenshot_after text,
    started_at integer,
    finished_at integer
  );
  create index draft_targets_due on draft_targets(status, scheduled_at);
  `,
  `
  create table logins (
    id integer primary key,
    user_id text not null default 'local',
    platform text not null,
    label text not null,
    profile_dir text not null,
    status text not null default 'unknown' check (status in ('signed_in', 'signed_out', 'unknown')),
    checked_at integer,
    created_at integer not null default (unixepoch() * 1000)
  );
  alter table accounts add column login_id integer references logins(id) on delete set null;
  insert into logins (platform, label, profile_dir, status, checked_at)
    select p.platform, 'Login 1', 'chrome-profile',
      coalesce((select case when s.status in ('signed_in', 'signed_out') then s.status else 'unknown' end from connector_settings s where s.connector_id = p.platform), 'unknown'),
      (select s.checked_at from connector_settings s where s.connector_id = p.platform)
    from (select connector_id platform from connector_settings union select platform from accounts) p
    order by p.platform;
  update accounts set login_id = (select id from logins where logins.platform = accounts.platform);
  `,
  `
  create table if not exists studio_sources (id integer primary key, user_id text not null default 'local', kind text not null check (kind in ('blog','arxiv','file')),
    origin text not null, title text not null default '', authors text not null default '[]', published_at integer, mine integer not null default 0,
    status text not null check (status in ('reading','ready','failed')), error text, added_at integer not null, read_at integer, unique (user_id, origin));
  create table if not exists studio_passages (id integer primary key, source_id integer not null references studio_sources(id) on delete cascade, n integer not null, section text, text text not null, gloss text);
  create index if not exists studio_passages_source on studio_passages(source_id, n);
  create table if not exists studio_images (id integer primary key, source_id integer not null references studio_sources(id) on delete cascade, n integer not null,
    path text not null, width integer not null, height integer not null, caption text, description text, slide_worthy integer not null default 0);
  create table if not exists studio_assets (id integer primary key, user_id text not null default 'local', sha256 text not null, role text not null check (role in ('logo','headshot','font')),
    path text not null, mime text not null, name text, created_at integer not null);
  create table if not exists studio_brand (user_id text primary key default 'local', kit text not null, settings text not null);
  create table if not exists studio_rules (id integer primary key, user_id text not null default 'local', text text not null, status text not null default 'active' check (status in ('active','replaced','deleted')),
    replaced_by integer references studio_rules(id), project_id integer, checkin integer, created_at integer not null);
  create table if not exists studio_projects (id integer primary key, user_id text not null default 'local', title text not null, model_id integer not null, presets text not null,
    state text not null, failed_from text, error text, progress text, angles text not null default '[]', context_note text, chosen_angle text, usage text not null default '{"inputTokens":0,"outputTokens":0}',
    created_at integer not null, updated_at integer not null);
  create table if not exists studio_project_sources (project_id integer not null references studio_projects(id) on delete cascade, source_id integer not null references studio_sources(id), primary key (project_id, source_id));
  create table if not exists studio_slides (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, n integer not null, layout text not null,
    slots text not null, figure_image_id integer references studio_images(id), take text, claims text not null default '[]', issues text not null default '[]', changed_in_review integer not null default 0);
  create table if not exists studio_outputs (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null, kind text not null check (kind in ('png','pdf','preview')),
    slide_n integer, path text not null, created_at integer not null);
  create table if not exists studio_checkins (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, checkin integer not null, comment text not null, created_at integer not null);
  `,
  `
  create table studio_outputs_new (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null,
    kind text not null check (kind in ('png','pdf','preview','mp4','gif')), slide_n integer, path text not null, note text, created_at integer not null);
  insert into studio_outputs_new (id, project_id, preset, kind, slide_n, path, created_at) select id, project_id, preset, kind, slide_n, path, created_at from studio_outputs;
  drop table studio_outputs;
  alter table studio_outputs_new rename to studio_outputs;
  alter table studio_projects add column animate integer not null default 1;
  `,
  `
  alter table studio_projects add column formats text;
  alter table studio_projects add column pause_after_carousel integer not null default 0;
  alter table studio_projects add column derived_stale integer not null default 0;
  alter table studio_projects add column infographic text;
  alter table studio_projects add column diagram_note text;
  update studio_projects set formats = json_object('carousel', json('true'), 'infographic', json('false'), 'diagram', json(case when animate = 1 then 'true' else 'false' end));
  create table if not exists studio_diagrams (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, n integer not null,
    spec text not null, source_image_id integer, issues text not null default '[]');
  create table studio_outputs_new (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null,
    kind text not null check (kind in ('png','pdf','preview','mp4','gif','infographic','diagram-still')), format text, slide_n integer, path text not null, note text, created_at integer not null);
  insert into studio_outputs_new (id, project_id, preset, kind, format, slide_n, path, note, created_at)
    select id, project_id, preset, kind, case when kind in ('mp4','gif') then 'slides' when kind in ('png','pdf') then 'carousel' else null end, slide_n, path, note, created_at from studio_outputs;
  drop table studio_outputs;
  alter table studio_outputs_new rename to studio_outputs;
  update studio_brand set settings = json_set(settings, '$.defaultPresets', json('["carousel-4x5","carousel-3x4","shorts-9x16"]'))
    where json_extract(settings, '$.defaultPresets') = '["carousel-4x5"]';
  `,
  `
  create table studio_outputs_new (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null,
    kind text not null check (kind in ('png','pdf','preview','mp4','gif','infographic','diagram-still','diagram-slide')), format text, slide_n integer, diagram_n integer,
    path text not null, note text, created_at integer not null);
  insert into studio_outputs_new (id, project_id, preset, kind, format, slide_n, diagram_n, path, note, created_at)
    select id, project_id, preset, kind, format, case when kind = 'diagram-still' then null else slide_n end, case when kind = 'diagram-still' then slide_n else null end, path, note, created_at from studio_outputs;
  drop table studio_outputs;
  alter table studio_outputs_new rename to studio_outputs;
  `,
  `
  alter table studio_projects add column note_pending integer not null default 0;
  `,
  `
  create table studio_outputs_new (id integer primary key, project_id integer not null references studio_projects(id) on delete cascade, preset text not null,
    kind text not null check (kind in ('png','pdf','preview','mp4','gif','infographic','diagram-still','diagram-slide','mp3')), format text, slide_n integer, diagram_n integer,
    path text not null, note text, created_at integer not null);
  insert into studio_outputs_new select id, project_id, preset, kind, format, slide_n, diagram_n, path, note, created_at from studio_outputs;
  drop table studio_outputs;
  alter table studio_outputs_new rename to studio_outputs;
  alter table studio_projects add column voice_chars integer not null default 0;
  `,
  `
  alter table drafts add column site_captions text not null default '{}';
  `,
  `
  alter table drafts add column studio_project_id integer;
  alter table drafts add column studio_piece_key text;
  `,
];
