-- Can run many times: it only creates what does not exist yet.

-- Exact copy of the rules used.
create table if not exists sources (
  id uuid primary key default gen_random_uuid(),
  -- The id of the building in the configuration. The URL is only where these rules were last read.
  building text not null,
  url text not null,
  content_hash text not null,
  raw_markdown text not null,
  -- The last download of these rules. The latest one of a building gives its current quiz.
  fetched_at timestamptz not null default now(),
  unique (building, content_hash)
);
create index if not exists sources_by_hash on sources (content_hash);

-- A frozen bank of questions for one building and one content of its rules. There can be a newer one for the same
-- rules, when the LLM works again after a quiz that was made without it.
create table if not exists quizzes (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references sources (id),
  strategy text not null default 'mixed_sections',
  model text,
  prompt_version text not null,
  generated_by text not null check (generated_by in ('llm', 'llm_topped_up', 'deterministic')),
  status text not null default 'published' check (status in ('published')),
  created_at timestamptz not null default now()
);

-- Databases created before there could be two quizzes for the same rules.
alter table quizzes drop constraint if exists quizzes_source_id_key;
create index if not exists quizzes_by_source on quizzes (source_id, created_at);

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes (id),
  position int not null check (position >= 1),
  text text not null,
  kind text not null check (kind in ('single', 'multi')),
  max_selections int not null check (max_selections in (1, 2)),
  is_critical boolean not null,
  rule_section text not null,
  rule_quote text not null,
  unique (quiz_id, position)
);

create table if not exists options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references questions (id),
  position int not null check (position between 1 and 4),
  text text not null,
  is_correct boolean not null,
  unique (question_id, position)
);

-- One time that a reservation answers a quiz.
create table if not exists attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes (id),
  -- It stays the same when the rules change, and the quiz does not.
  building text not null,
  reservation_code text not null,
  guest_last_name text not null,
  -- Only the letters and digits of the code. With the building, it identifies the reservation.
  -- The last name is for the front desk.
  reservation_key text not null check (reservation_key <> ''),
  attempt_no int not null default 1,
  parent_attempt_id uuid references attempts (id),
  critical_count int not null,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  final_score double precision,
  final_pct double precision,
  passed boolean,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  constraint submitted_has_result check (
    status = 'in_progress' or num_nulls(submitted_at, final_score, final_pct, passed) = 0
  )
);
-- One open attempt per building and reservation: a reload returns to the same one.
create unique index if not exists one_open_attempt
  on attempts (building, reservation_key) where status = 'in_progress';
-- One first attempt per building and reservation, also after submitting it or when the rules change.
create unique index if not exists one_attempt_per_number
  on attempts (building, reservation_key, attempt_no);
create unique index if not exists one_retake
  on attempts (parent_attempt_id) where parent_attempt_id is not null;

-- The questions, order and weights that this attempt sees.
create table if not exists attempt_questions (
  attempt_id uuid not null references attempts (id),
  question_id uuid not null references questions (id),
  position int not null check (position >= 1),
  weight double precision not null check (weight > 0),
  primary key (attempt_id, question_id),
  unique (attempt_id, position)
);

-- The foreign key rejects an answer to a question that this attempt does not have.
create table if not exists answers (
  attempt_id uuid not null,
  question_id uuid not null,
  selected_option_ids uuid[] not null,
  score double precision,
  is_wrong boolean,
  answered_at timestamptz not null default now(),
  primary key (attempt_id, question_id),
  foreign key (attempt_id, question_id) references attempt_questions (attempt_id, question_id)
);

-- What happened in each generation, also when it failed.
create table if not exists generation_runs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references sources (id),
  quiz_id uuid references quizzes (id),
  provider text,
  model text,
  prompt_version text not null,
  outcome text not null check (outcome in ('llm', 'llm_topped_up', 'deterministic', 'failed')),
  from_llm int not null,
  from_deterministic int not null,
  rejected jsonb not null,
  error text,
  review_model text,
  -- 'done', or why nobody reviewed the questions
  review text not null,
  latency_ms int not null,
  tokens_in int,
  tokens_out int,
  created_at timestamptz not null default now()
);
