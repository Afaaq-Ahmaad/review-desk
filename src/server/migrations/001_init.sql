-- One row for each image, stored by content, so the same picture is kept once and a backup of the
-- database is a backup of everything.
create table images (
  sha256     text primary key,
  media_type text not null,
  width      integer not null check (width > 0),
  height     integer not null check (height > 0),
  bytes      bytea not null
);

-- There is no login. A reviewer is a name that somebody picked.
create table reviewers (
  id            text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  first_seen_at timestamptz not null default now()
);

create table documents (
  doc_id           text primary key,
  extraction       jsonb not null,
  content_hash     text not null,
  image_sha256     text not null references images,
  run_id           text not null,
  -- waiting: a person has to look. approved: a person did. passed: the readers were sure.
  state            text not null check (state in ('waiting', 'approved', 'passed')),
  score            double precision not null,
  reasons          jsonb not null,
  imported_at      timestamptz not null default now(),
  -- The claim. The token changes when the document goes to another person, so a late write from
  -- the person who had it before is refused.
  claimed_by       text references reviewers,
  claim_token      uuid,
  claim_expires_at timestamptz,
  approved_by      text references reviewers,
  approved_at      timestamptz,
  trace_context    text,
  check ((claimed_by is null) = (claim_token is null)),
  check ((claimed_by is null) = (claim_expires_at is null)),
  check ((state = 'approved') = (approved_at is not null))
);
create index documents_queue on documents (score desc, imported_at, doc_id) where state = 'waiting';

-- Everything that ever happened to a document. The state of a review is replayed from here.
create table events (
  seq          bigint generated always as identity primary key,
  id           uuid not null unique,
  doc_id       text not null references documents,
  type         text not null check (type in (
                 'settle', 'add_row', 'remove_row', 'undo', 'approve', 'reopen',
                 'imported', 'claimed', 'released', 'skipped', 'second_opinion')),
  field        text,
  before_value text,
  after_value  text,
  detail       jsonb not null default '{}',
  made_by      text references reviewers,
  made_at      timestamptz not null,
  recorded_at  timestamptz not null default now()
);
create index events_by_document on events (doc_id, seq);

create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception 'events are only ever added, never changed or removed';
end $$;
create trigger events_append_only before update or delete or truncate on events
  for each statement execute function refuse_change();

-- What an approval said, one row for each field that a person settled. Written with the approval
-- and withdrawn, not deleted, when the approval is undone.
create table corrections (
  approval_id  uuid not null references events (id),
  doc_id       text not null references documents,
  field        text not null,
  before_value text,
  after_value  text,
  action       text not null check (action in ('corrected', 'confirmed')),
  reason       text not null,
  corrected_at timestamptz not null,
  corrected_by text not null references reviewers,
  -- [{"reader": "vision", "value": "45,500", "right": true}]
  verdicts     jsonb not null default '[]',
  withdrawn_at timestamptz,
  primary key (approval_id, field)
);
create index corrections_in_force on corrections (corrected_at, doc_id, field) where withdrawn_at is null;
