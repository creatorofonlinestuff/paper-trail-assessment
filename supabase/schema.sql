-- Papertrail Zero-Trust Supabase Schema & Row-Level Security (RLS)
-- Guarantees students can ONLY select question text/options (never answer keys)
-- and grades objective responses strictly on the database/server side upon Submit.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  username text unique,
  role text not null default 'student' check (role in ('student','teacher')),
  created_at timestamptz not null default now()
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.criteria (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  name text not null,
  max_level numeric not null default 8,
  descriptor text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  subject_label text not null default '',
  title text not null,
  topic text not null default '',
  grade text not null default '',
  instructions text not null default '',
  duration_minutes integer not null default 60,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  practice_only boolean not null default false,
  multiple_attempts boolean not null default true,
  attempt_limit integer not null default 0 check (attempt_limit between 0 and 50),
  resume_allowed boolean not null default true,
  auto_submit boolean not null default true,
  results_published boolean not null default false,
  reveal_responses boolean not null default false,
  reveal_marks boolean not null default true,
  reveal_feedback boolean not null default true,
  allow_peer_viewing boolean not null default false,
  allow_peer_grading boolean not null default false,
  peer_anonymize boolean not null default true,
  delivery_mode text not null default 'browser' check (delivery_mode in ('browser','focus','external','seb')),
  lockdown_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assessment_codes (
  assessment_id uuid primary key references public.assessments(id) on delete cascade,
  code text not null unique
);

-- Public-to-examinees question text/options ONLY (zero answer keys in this table!)
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  position integer not null default 0,
  label text not null default '',
  prompt text not null,
  source text not null default '',
  image_data_url text not null default '',
  question_type text not null default 'long',
  options jsonb not null default '[]'::jsonb,
  marks numeric not null default 1
);

-- Isolated Answer Keys table: NEVER readable by examinees during active assessments
create table if not exists public.question_answer_keys (
  question_id uuid primary key references public.questions(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  answer_key text not null default '',
  explanation text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  ends_at timestamptz not null,
  submitted_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress','submitted')),
  extra_time_minutes integer not null default 0,
  question_ids uuid[],
  result_visibility_override text not null default 'inherit' check (result_visibility_override in ('inherit','published','hidden')),
  published_at timestamptz,
  ai_report jsonb,
  is_paused boolean not null default false,
  paused_at timestamptz,
  paused_remaining_seconds integer,
  focus_loss_count integer not null default 0,
  focus_loss_pardoned integer not null default 0,
  focus_away_seconds integer not null default 0,
  proctor_locked boolean not null default false,
  unlocked_at timestamptz
);

create table if not exists public.responses (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  answer jsonb,
  flagged boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (attempt_id, question_id)
);

create table if not exists public.question_grades (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  marks_awarded numeric not null default 0,
  criterion_marks jsonb not null default '{}'::jsonb,
  feedback text not null default '',
  unique (attempt_id, question_id)
);

create or replace function public.owns_assessment(p_assessment_id uuid)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.assessments a where a.id = p_assessment_id and a.owner_id = auth.uid()
  );
$$;

alter table public.profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.criteria enable row level security;
alter table public.assessments enable row level security;
alter table public.assessment_codes enable row level security;
alter table public.questions enable row level security;
alter table public.question_answer_keys enable row level security;
alter table public.attempts enable row level security;
alter table public.responses enable row level security;
alter table public.question_grades enable row level security;

-- Students can read ONLY question text & options for assessments they have an active/submitted attempt on
create policy questions_read_owner_or_attempt on public.questions for select to authenticated using (
  public.owns_assessment(assessment_id) or exists (
    select 1 from public.attempts t where t.assessment_id = questions.assessment_id and t.student_id = auth.uid()
  )
);
create policy questions_owner_write on public.questions for all to authenticated
  using (public.owns_assessment(assessment_id)) with check (public.owns_assessment(assessment_id));

-- ZERO-TRUST ANSWER KEYS: NEVER readable by students while in progress or on formal exams
create policy answer_keys_owner_or_submitted_practice on public.question_answer_keys for select to authenticated using (
  (public.owns_assessment(assessment_id) and owner_id = auth.uid()) or exists (
    select 1 from public.attempts t join public.assessments a on a.id = t.assessment_id
    where t.assessment_id = question_answer_keys.assessment_id
      and t.student_id = auth.uid()
      and t.status = 'submitted'
      and a.practice_only = true
  )
);
create policy answer_keys_owner_write on public.question_answer_keys for all to authenticated
  using (owner_id = auth.uid() and public.owns_assessment(assessment_id))
  with check (owner_id = auth.uid() and public.owns_assessment(assessment_id));

-- Responses: students can write ONLY while attempt is in_progress AND before server ends_at
create policy responses_student_active_write on public.responses for all to authenticated using (
  student_id = auth.uid() and exists (
    select 1 from public.attempts t where t.id = responses.attempt_id and t.student_id = auth.uid()
  )
) with check (
  student_id = auth.uid() and exists (
    select 1 from public.attempts t
    where t.id = responses.attempt_id
      and t.student_id = auth.uid()
      and t.status = 'in_progress'
      and t.ends_at > now()
  )
);

-- Grades: ONLY assessment owner can write; students can ONLY read after teacher publishes results
create policy grades_read_owner_or_published on public.question_grades for select to authenticated using (
  exists (
    select 1 from public.attempts t join public.assessments a on a.id = t.assessment_id
    where t.id = question_grades.attempt_id and (
      a.owner_id = auth.uid() or (
        t.student_id = auth.uid() and t.status = 'submitted' and a.reveal_marks = true and (
          t.result_visibility_override = 'published' or (t.result_visibility_override <> 'hidden' and a.results_published = true)
        )
      )
    )
  )
);
create policy grades_owner_write on public.question_grades for all to authenticated using (
  exists (select 1 from public.attempts t join public.assessments a on a.id = t.assessment_id where t.id = question_grades.attempt_id and a.owner_id = auth.uid())
) with check (
  exists (select 1 from public.attempts t join public.assessments a on a.id = t.assessment_id where t.id = question_grades.attempt_id and a.owner_id = auth.uid())
);

-- Server-side submission, timer check & objective auto-grading (SECURITY DEFINER)
create or replace function public.submit_and_grade_attempt(p_attempt_id uuid)
returns timestamptz language plpgsql security definer as $$
declare
  v_attempt public.attempts%rowtype;
  v_now timestamptz := now();
  v_submitted_at timestamptz;
  q_rec record;
  v_resp jsonb;
  v_expected text;
  v_actual text;
  v_score numeric;
begin
  select * into v_attempt from public.attempts where id = p_attempt_id and student_id = auth.uid();
  if not found then
    raise exception 'Attempt not found.';
  end if;
  if v_attempt.status = 'submitted' then
    return v_attempt.submitted_at;
  end if;

  if v_now > (v_attempt.ends_at + interval '30 seconds') then
    update public.attempts set status = 'submitted', submitted_at = v_attempt.ends_at where id = v_attempt.id;
    raise exception 'Submission deadline exceeded on the server.';
  end if;

  for q_rec in
    select q.id, q.question_type, q.marks, k.answer_key
    from public.questions q
    left join public.question_answer_keys k on k.question_id = q.id
    where q.assessment_id = v_attempt.assessment_id
      and (v_attempt.question_ids is null or q.id = any(v_attempt.question_ids))
  loop
    v_expected := coalesce(trim(q_rec.answer_key), '');
    if v_expected <> '' and q_rec.question_type in ('multiple_choice','true_false','fill_blank','numeric') then
      select r.answer into v_resp from public.responses r where r.attempt_id = v_attempt.id and r.question_id = q_rec.id;
      v_actual := lower(trim(coalesce(v_resp #>> '{}', '')));
      v_score := case
        when q_rec.question_type = 'numeric' and v_actual ~ '^-?\d+(\.\d+)?$' and v_expected ~ '^-?\d+(\.\d+)?$'
          then case when abs(v_actual::numeric - v_expected::numeric) < 0.000001 then q_rec.marks else 0 end
        when v_actual = lower(v_expected) then q_rec.marks
        else 0
      end;
      insert into public.question_grades (attempt_id, question_id, marks_awarded)
      values (v_attempt.id, q_rec.id, v_score)
      on conflict (attempt_id, question_id) do nothing;
    end if;
  end loop;

  v_submitted_at := least(v_now, v_attempt.ends_at);
  update public.attempts set status = 'submitted', submitted_at = v_submitted_at where id = v_attempt.id;
  return v_submitted_at;
end;
$$;
