-- Can run many times: it only creates what does not exist yet.

-- A reservation that already got the pre-arrival message, and the rules that its guest knows.
create table if not exists stays (
  id uuid primary key default gen_random_uuid(),
  building text not null,
  reservation_code text not null,
  reservation_key text not null check (reservation_key <> ''),
  arrival date not null,
  departure date not null check (departure >= arrival),
  -- Null when the booking does not say it.
  has_vehicle boolean,
  has_pets boolean,
  -- The rules of the pre-arrival message.
  first_source_id uuid not null references sources (id),
  -- The rules of the last message to this guest. It only moves when an update is confirmed as sent.
  told_source_id uuid not null references sources (id),
  told_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (building, reservation_key)
);

-- What changed between two versions of the rules. The LLM is asked at most once for each pair, not for each guest.
create table if not exists rule_comparisons (
  from_source_id uuid not null references sources (id),
  to_source_id uuid not null references sources (id),
  changes jsonb not null,
  created_at timestamptz not null default now(),
  primary key (from_source_id, to_source_id)
);
