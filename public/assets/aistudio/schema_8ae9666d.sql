-- Papertrail TEA practice schema. Run once in Supabase SQL Editor.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Student',
  username text check (username is null or username ~ '^[a-z0-9_]{3,24}$'),
  role text not null default 'student' check (role in ('teacher', 'student')),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_unique on public.profiles(username) where username is not null;
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique(owner_id, name)
);
create table if not exists public.criteria (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  name text not null,
  max_level numeric not null default 8 check (max_level > 0),
  descriptor text not null default '',
  created_at timestamptz not null default now(),
  unique(subject_id, name)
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
  duration_minutes integer not null default 60 check (duration_minutes between 1 and 600),
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  practice_only boolean not null default false,
  delivery_mode text not null default 'browser' check (delivery_mode in ('browser','focus','external')),
  lockdown_url text,
  multiple_attempts boolean not null default true,
  -- Zero means unlimited; a positive value caps attempts when multiple_attempts is enabled.
  attempt_limit integer not null default 0 check (attempt_limit between 0 and 50),
  resume_allowed boolean not null default true,
  auto_submit boolean not null default true,
  results_published boolean not null default false,
  reveal_responses boolean not null default false,
  reveal_marks boolean not null default true,
  reveal_feedback boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Codes are stored separately so students cannot read them via an assessment query.
create table if not exists public.assessment_codes (
  assessment_id uuid primary key references public.assessments(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{6,12}$'),
  created_at timestamptz not null default now()
);
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  position integer not null default 0,
  label text not null default '',
  prompt text not null,
  source text not null default '',
  question_type text not null default 'long' check (question_type in ('long','short','fill_blank','multiple_choice','multiple_select','true_false','numeric')),
  options jsonb not null default '[]'::jsonb,
  marks numeric not null default 1 check (marks >= 0)
);
create table if not exists public.question_criteria (
  question_id uuid not null references public.questions(id) on delete cascade,
  criterion_id uuid not null references public.criteria(id) on delete cascade,
  max_marks numeric not null check (max_marks >= 0),
  primary key(question_id, criterion_id)
);
create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  extra_time_minutes integer not null default 0 check (extra_time_minutes >= 0),
  submitted_at timestamptz,
  question_ids uuid[],
  result_visibility_override text not null default 'inherit' check (result_visibility_override in ('inherit','published','hidden')),
  published_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress','submitted'))
);
create index if not exists attempts_student_assessment_idx on public.attempts(student_id, assessment_id, started_at desc);
create table if not exists public.responses (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  answer jsonb not null default '""'::jsonb,
  flagged boolean not null default false,
  updated_at timestamptz not null default now(),
  unique(attempt_id, question_id)
);
create or replace function public.touch_response_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists response_updated_at on public.responses;
create trigger response_updated_at before update on public.responses for each row execute function public.touch_response_updated_at();
create table if not exists public.question_grades (
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  marks_awarded numeric not null default 0 check (marks_awarded >= 0),
  criterion_marks jsonb not null default '{}'::jsonb,
  feedback text not null default '',
  updated_at timestamptz not null default now(),
  primary key(attempt_id, question_id)
);
-- Answer guides live outside the student-visible question rows. Practice keys are
-- readable by a student only after a completed practice attempt.
create table if not exists public.practice_answer_keys (
  question_id uuid primary key references public.questions(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  answer_key text not null default '',
  explanation text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists practice_answer_keys_assessment_idx on public.practice_answer_keys(assessment_id);
create table if not exists public.study_cards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null default '',
  front text not null,
  back text not null,
  interval_days integer not null default 0 check (interval_days >= 0),
  review_count integer not null default 0 check (review_count >= 0),
  next_review_at timestamptz not null default now(),
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists study_cards_owner_due_idx on public.study_cards(owner_id,next_review_at);

-- New sign-ups always become students. Promote the teacher account manually (see below).
create or replace function public.on_user_created()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles(id, display_name, username, role)
  values (new.id, coalesce(nullif(new.raw_user_meta_data->>'display_name',''),'Student'), lower(nullif(new.raw_user_meta_data->>'username','')), 'student')
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists auth_user_profile on auth.users;
create trigger auth_user_profile after insert on auth.users for each row execute function public.on_user_created();

-- Restore an older signed-in account if its profile row was missed or removed.
create or replace function public.ensure_my_profile()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare profile_data jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in before recovering your profile'; end if;
  insert into public.profiles(id, display_name, role)
  select u.id, coalesce(nullif(u.raw_user_meta_data->>'display_name',''),'Student'), 'student'
  from auth.users u where u.id=auth.uid()
  on conflict (id) do nothing;
  select jsonb_build_object('id',p.id,'display_name',p.display_name,'username',p.username,'role',p.role)
    into profile_data from public.profiles p where p.id=auth.uid();
  if profile_data is null then raise exception 'The signed-in account profile could not be recovered'; end if;
  return profile_data;
end; $$;

create or replace function public.is_teacher()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='teacher');
$$;
create or replace function public.has_teacher()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.profiles p where p.role='teacher');
$$;
-- In a fresh, single-teacher workspace the first signed-in account claims the teacher role.
-- The advisory lock makes the first-claim check atomic if two accounts race.
create or replace function public.claim_teacher()
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in before setting up the teacher account'; end if;
  perform pg_advisory_xact_lock(1719407745, 1);
  if exists(select 1 from public.profiles p where p.role='teacher' and p.id<>auth.uid()) then
    raise exception 'A teacher account is already set up';
  end if;
  update public.profiles set role='teacher' where id=auth.uid() and role='student';
  if not found and not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='teacher') then
    raise exception 'Your profile is not ready yet';
  end if;
  return true;
end; $$;
create or replace function public.owns_assessment(target_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.assessments a where a.id=target_id and a.owner_id=auth.uid());
$$;
create or replace function public.has_attempt(target_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.attempts t where t.assessment_id=target_id and t.student_id=auth.uid());
$$;
create or replace function public.can_see_assessment_questions(target_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists(
    select 1 from public.attempts t join public.assessments a on a.id=t.assessment_id
    where t.assessment_id=target_id and t.student_id=auth.uid()
      and (t.status='in_progress' or t.result_visibility_override='published' or (t.result_visibility_override='inherit' and a.results_published))
  );
$$;

alter table public.profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.criteria enable row level security;
alter table public.assessments enable row level security;
alter table public.assessment_codes enable row level security;
alter table public.questions enable row level security;
alter table public.question_criteria enable row level security;
alter table public.attempts enable row level security;
alter table public.responses enable row level security;
alter table public.question_grades enable row level security;
alter table public.practice_answer_keys enable row level security;
alter table public.study_cards enable row level security;

create policy profiles_read_self_or_teacher on public.profiles for select to authenticated using (
  id=auth.uid() or (public.is_teacher() and exists(
    select 1 from public.attempts t join public.assessments a on a.id=t.assessment_id
    where t.student_id=profiles.id and a.owner_id=auth.uid()
  ))
);
create policy profiles_update_self on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create policy subjects_teacher_all on public.subjects for all to authenticated using (owner_id=auth.uid() and public.is_teacher()) with check (owner_id=auth.uid() and public.is_teacher());
create policy criteria_teacher_all on public.criteria for all to authenticated using (
  exists(select 1 from public.subjects s where s.id=subject_id and s.owner_id=auth.uid()) and public.is_teacher()
) with check (
  exists(select 1 from public.subjects s where s.id=subject_id and s.owner_id=auth.uid()) and public.is_teacher()
);
create policy assessments_teacher_all on public.assessments for all to authenticated using (owner_id=auth.uid() and public.is_teacher() and not practice_only) with check (owner_id=auth.uid() and public.is_teacher() and not practice_only);
create policy assessments_student_practice_owner_all on public.assessments for all to authenticated using (owner_id=auth.uid() and practice_only and not public.is_teacher()) with check (
  owner_id=auth.uid() and practice_only and not public.is_teacher()
  and subject_id is null
  and multiple_attempts and attempt_limit=0 and resume_allowed and not results_published
  and not reveal_responses and not reveal_marks and not reveal_feedback
  and delivery_mode='browser' and lockdown_url is null
);
create policy assessments_student_attempt_read on public.assessments for select to authenticated using (public.has_attempt(id));
create policy assessment_codes_teacher_all on public.assessment_codes for all to authenticated using (public.owns_assessment(assessment_id) and public.is_teacher() and not exists(select 1 from public.assessments a where a.id=assessment_codes.assessment_id and a.practice_only)) with check (public.owns_assessment(assessment_id) and public.is_teacher() and not exists(select 1 from public.assessments a where a.id=assessment_codes.assessment_id and a.practice_only));
create policy assessment_codes_student_practice_owner_all on public.assessment_codes for all to authenticated using (public.owns_assessment(assessment_id) and not public.is_teacher() and exists(select 1 from public.assessments a where a.id=assessment_codes.assessment_id and a.practice_only)) with check (public.owns_assessment(assessment_id) and not public.is_teacher() and exists(select 1 from public.assessments a where a.id=assessment_codes.assessment_id and a.practice_only));
create policy questions_teacher_all on public.questions for all to authenticated using (public.owns_assessment(assessment_id) and public.is_teacher() and not exists(select 1 from public.assessments a where a.id=questions.assessment_id and a.practice_only)) with check (public.owns_assessment(assessment_id) and public.is_teacher() and not exists(select 1 from public.assessments a where a.id=questions.assessment_id and a.practice_only));
create policy questions_student_practice_owner_all on public.questions for all to authenticated using (public.owns_assessment(assessment_id) and not public.is_teacher() and exists(select 1 from public.assessments a where a.id=questions.assessment_id and a.practice_only)) with check (public.owns_assessment(assessment_id) and not public.is_teacher() and exists(select 1 from public.assessments a where a.id=questions.assessment_id and a.practice_only));
create policy questions_student_read on public.questions for select to authenticated using (public.can_see_assessment_questions(assessment_id));
create policy question_criteria_teacher_all on public.question_criteria for all to authenticated using (
  exists(select 1 from public.questions q where q.id=question_id and public.owns_assessment(q.assessment_id)) and public.is_teacher()
) with check (
  exists(select 1 from public.questions q where q.id=question_id and public.owns_assessment(q.assessment_id)) and public.is_teacher()
);
create policy question_criteria_student_read on public.question_criteria for select to authenticated using (
  exists(select 1 from public.questions q where q.id=question_id and public.can_see_assessment_questions(q.assessment_id))
);
create policy attempts_student_read on public.attempts for select to authenticated using (student_id=auth.uid());
create policy attempts_teacher_read on public.attempts for select to authenticated using (public.owns_assessment(assessment_id) and public.is_teacher());
-- Attempts are inserted and submitted only by security-checked RPCs.

create policy responses_student_read_active on public.responses for select to authenticated using (
  student_id=auth.uid() and exists(select 1 from public.attempts t where t.id=attempt_id and t.student_id=auth.uid() and t.status='in_progress' and t.ends_at>now() and (t.question_ids is null or question_id=any(t.question_ids)))
);
create policy responses_student_insert_active on public.responses for insert to authenticated with check (
  student_id=auth.uid() and exists(select 1 from public.attempts t join public.questions q on q.id=question_id
    where t.id=attempt_id and t.student_id=auth.uid() and t.status='in_progress' and t.ends_at>now() and q.assessment_id=t.assessment_id and (t.question_ids is null or question_id=any(t.question_ids)))
);
create policy responses_student_update_active on public.responses for update to authenticated using (
  student_id=auth.uid() and exists(select 1 from public.attempts t where t.id=attempt_id and t.student_id=auth.uid() and t.status='in_progress' and t.ends_at>now() and (t.question_ids is null or question_id=any(t.question_ids)))
) with check (
  student_id=auth.uid() and exists(select 1 from public.attempts t join public.questions q on q.id=question_id
    where t.id=attempt_id and t.student_id=auth.uid() and t.status='in_progress' and t.ends_at>now() and q.assessment_id=t.assessment_id and (t.question_ids is null or question_id=any(t.question_ids)))
);
create policy responses_teacher_read on public.responses for select to authenticated using (
  exists(select 1 from public.attempts t where t.id=attempt_id and public.owns_assessment(t.assessment_id)) and public.is_teacher()
);
create policy grades_teacher_all on public.question_grades for all to authenticated using (
  exists(select 1 from public.attempts t where t.id=attempt_id and public.owns_assessment(t.assessment_id)) and public.is_teacher()
) with check (
  exists(select 1 from public.attempts t join public.questions q on q.id=question_id
    where t.id=attempt_id and q.assessment_id=t.assessment_id and public.owns_assessment(t.assessment_id)) and public.is_teacher()
);
create policy practice_answer_keys_read_owner_or_after_practice on public.practice_answer_keys for select to authenticated using (
  (public.owns_assessment(assessment_id) and owner_id=auth.uid()) or exists (
    select 1 from public.attempts t join public.assessments a on a.id=t.assessment_id
    where t.assessment_id=practice_answer_keys.assessment_id and t.student_id=auth.uid()
      and t.status='submitted' and a.practice_only
  )
);
create policy practice_answer_keys_owner_write on public.practice_answer_keys for all to authenticated using (
  owner_id=auth.uid() and public.owns_assessment(assessment_id)
) with check (
  owner_id=auth.uid() and public.owns_assessment(assessment_id) and exists (
    select 1 from public.questions q where q.id=question_id and q.assessment_id=practice_answer_keys.assessment_id
  )
);
create policy study_cards_owner_all on public.study_cards for all to authenticated using (owner_id=auth.uid()) with check (owner_id=auth.uid());

-- Preview by code returns only the assessment details needed before starting.
create or replace function public.lookup_assessment(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to use an assessment code'; end if;
  select jsonb_build_object('id',a.id,'title',a.title,'topic',a.topic,'grade',a.grade,'instructions',a.instructions,
    'duration_minutes',a.duration_minutes,'status',a.status,'subject',coalesce(s.name,nullif(a.subject_label,'')),
    'delivery_mode',a.delivery_mode,'lockdown_url',a.lockdown_url,
    'question_count',(select count(*) from public.questions q where q.assessment_id=a.id),
    'total_marks',(select coalesce(sum(q.marks),0) from public.questions q where q.assessment_id=a.id))
  into result from public.assessment_codes c join public.assessments a on a.id=c.assessment_id
  left join public.subjects s on s.id=a.subject_id
  where c.code=upper(trim(p_code));
  if result is null then raise exception 'That assessment code was not found'; end if;
  if result->>'status' <> 'open' then raise exception 'This assessment is not open right now'; end if;
  return result;
end; $$;

-- Server time owns attempt deadlines; refreshes cannot restart the clock.
create or replace function public.start_attempt(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.assessments%rowtype; active public.attempts%rowtype; attempts_used integer; new_attempt public.attempts%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to begin'; end if;
  select x.* into a from public.assessments x join public.assessment_codes c on c.assessment_id=x.id
  where c.code=upper(trim(p_code)) for update of x;
  if a.id is null or a.status <> 'open' then raise exception 'Assessment not found or not open'; end if;
  select * into active from public.attempts t where t.assessment_id=a.id and t.student_id=auth.uid() and t.status='in_progress' order by t.started_at desc limit 1;
  if active.id is not null then
    if not a.resume_allowed then raise exception 'An attempt is already in progress and resuming is disabled'; end if;
    if active.ends_at <= now() then
      update public.attempts set status='submitted', submitted_at=ends_at where id=active.id returning * into active;
    else
      return jsonb_build_object('id',active.id,'assessment_id',active.assessment_id,'ends_at',active.ends_at,'status',active.status,'question_ids',active.question_ids);
    end if;
  end if;
  select count(*) into attempts_used from public.attempts t where t.assessment_id=a.id and t.student_id=auth.uid();
  if a.owner_id <> auth.uid() and ((not a.multiple_attempts and attempts_used >= 1) or (a.multiple_attempts and a.attempt_limit > 0 and attempts_used >= a.attempt_limit)) then
    raise exception 'The allowed number of attempts has been used';
  end if;
  insert into public.attempts(assessment_id,student_id,ends_at)
  values(a.id,auth.uid(),now()+make_interval(mins=>a.duration_minutes)) returning * into new_attempt;
  return jsonb_build_object('id',new_attempt.id,'assessment_id',new_attempt.assessment_id,'ends_at',new_attempt.ends_at,'status',new_attempt.status,'question_ids',new_attempt.question_ids);
end; $$;

-- A published result can start a new timed attempt that contains only selected questions.
create or replace function public.start_targeted_retry(p_attempt_id uuid, p_question_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare source_attempt public.attempts%rowtype; a public.assessments%rowtype; active public.attempts%rowtype;
  attempts_used integer; selected_ids uuid[]; new_attempt public.attempts%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to retry questions'; end if;
  select * into source_attempt from public.attempts t
  where t.id=p_attempt_id and t.student_id=auth.uid() and t.status='submitted' for update;
  if source_attempt.id is null then raise exception 'This attempt is not available for retry'; end if;
  select * into a from public.assessments x where x.id=source_attempt.assessment_id for update;
  if a.id is null or a.status <> 'open' then raise exception 'This paper is closed. Ask your teacher to reopen it before retrying.'; end if;
  if p_question_ids is null then raise exception 'Choose at least one question to retry'; end if;
  select array_agg(distinct item) into selected_ids from unnest(p_question_ids) as chosen(item);
  if selected_ids is null or cardinality(selected_ids)=0 then raise exception 'Choose at least one question to retry'; end if;
  if exists (
    select 1 from unnest(selected_ids) as chosen(item)
    where not exists (select 1 from public.questions q where q.id=chosen.item and q.assessment_id=a.id)
       or (source_attempt.question_ids is not null and not (chosen.item=any(source_attempt.question_ids)))
  ) then raise exception 'One or more selected questions are not part of this attempt'; end if;
  select * into active from public.attempts t
  where t.assessment_id=a.id and t.student_id=auth.uid() and t.status='in_progress'
  order by t.started_at desc limit 1;
  if active.id is not null then
    if not a.resume_allowed then raise exception 'An attempt is already in progress and resuming is disabled'; end if;
    if active.ends_at > now() then
      return jsonb_build_object('id',active.id,'assessment_id',active.assessment_id,'ends_at',active.ends_at,'status',active.status,'question_ids',active.question_ids);
    end if;
    update public.attempts set status='submitted', submitted_at=ends_at where id=active.id;
  end if;
  select count(*) into attempts_used from public.attempts t where t.assessment_id=a.id and t.student_id=auth.uid();
  if a.owner_id <> auth.uid() and ((not a.multiple_attempts and attempts_used >= 1) or (a.multiple_attempts and a.attempt_limit > 0 and attempts_used >= a.attempt_limit)) then
    raise exception 'The allowed number of attempts has been used';
  end if;
  insert into public.attempts(assessment_id,student_id,ends_at,question_ids)
  values(a.id,auth.uid(),now()+make_interval(mins=>a.duration_minutes),selected_ids) returning * into new_attempt;
  return jsonb_build_object('id',new_attempt.id,'assessment_id',new_attempt.assessment_id,'ends_at',new_attempt.ends_at,'status',new_attempt.status,'question_ids',new_attempt.question_ids);
end; $$;

create or replace function public.submit_attempt(p_attempt_id uuid)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare submitted timestamptz;
begin
  update public.attempts t set status='submitted', submitted_at=least(now(),t.ends_at)
  where t.id=p_attempt_id and t.student_id=auth.uid() and t.status='in_progress'
  returning t.submitted_at into submitted;
  if submitted is null then
    select t.submitted_at into submitted from public.attempts t where t.id=p_attempt_id and t.student_id=auth.uid() and t.status='submitted';
  end if;
  if submitted is null then raise exception 'Attempt not found'; end if;
  return submitted;
end; $$;

create or replace function public.finalize_expired_attempts(p_assessment_id uuid)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare finalized integer;
begin
  if auth.uid() is null or not public.is_teacher() or not public.owns_assessment(p_assessment_id) then
    raise exception 'Only the assessment teacher can finalize attempts';
  end if;
  update public.attempts t set status='submitted', submitted_at=t.ends_at
  where t.assessment_id=p_assessment_id and t.status='in_progress' and t.ends_at<=now();
  get diagnostics finalized = row_count;
  return finalized;
end; $$;

create or replace function public.add_attempt_time(p_attempt_id uuid, p_minutes integer)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare updated_deadline timestamptz;
begin
  if auth.uid() is null or not public.is_teacher() then raise exception 'Only the teacher can add time'; end if;
  if p_minutes < 1 or p_minutes > 120 then raise exception 'Extra time must be between 1 and 120 minutes'; end if;
  update public.attempts t set ends_at=t.ends_at+make_interval(mins=>p_minutes), extra_time_minutes=t.extra_time_minutes+p_minutes
  where t.id=p_attempt_id and t.status='in_progress' and t.ends_at>now() and public.owns_assessment(t.assessment_id)
  returning t.ends_at into updated_deadline;
  if updated_deadline is null then raise exception 'Extra time can only be added to an active attempt before it expires'; end if;
  return updated_deadline;
end; $$;

create or replace function public.set_attempt_result_publication(p_attempt_id uuid, p_publish boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare changed uuid;
begin
  if auth.uid() is null or not public.is_teacher() then raise exception 'Only the teacher can publish results'; end if;
  update public.attempts t set result_visibility_override=case when p_publish then 'published' else 'hidden' end,
    published_at=case when p_publish then now() else null end
  where t.id=p_attempt_id and t.status='submitted' and public.owns_assessment(t.assessment_id)
  returning t.id into changed;
  if changed is null then raise exception 'Only a submitted attempt from your assessment can be published'; end if;
  return p_publish;
end; $$;

-- This is the only student path to published grades. Hidden response/mark/feedback
-- fields are omitted here as well as protected by table policies.
create or replace function public.get_published_results(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  select jsonb_build_object(
    'assessment',jsonb_build_object('title',a.title,'subject',s.name,'reveal_responses',a.reveal_responses,
      'reveal_marks',a.reveal_marks,'reveal_feedback',a.reveal_feedback),
    'attempt',jsonb_build_object('id',t.id,'submitted_at',t.submitted_at),
    'questions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',q.id,'label',q.label,'prompt',q.prompt,'source',q.source,'marks',q.marks,
      'answer',case when a.reveal_responses then r.answer else null end,
      'marks_awarded',case when a.reveal_marks then g.marks_awarded else null end,
      'feedback',case when a.reveal_feedback then g.feedback else null end,
      'criteria',case when a.reveal_marks then coalesce((
        select jsonb_agg(jsonb_build_object('name',c.name,'max_marks',qc.max_marks,
          'marks_awarded',nullif(g.criterion_marks->>(qc.criterion_id::text),'')::numeric))
        from public.question_criteria qc join public.criteria c on c.id=qc.criterion_id
        where qc.question_id=q.id
      ),'[]'::jsonb) else '[]'::jsonb end
    ) order by q.position) from public.questions q
      left join public.responses r on r.attempt_id=t.id and r.question_id=q.id
      left join public.question_grades g on g.attempt_id=t.id and g.question_id=q.id
      where q.assessment_id=a.id and (t.question_ids is null or q.id=any(t.question_ids))),'[]'::jsonb)
  ) into result
  from public.attempts t join public.assessments a on a.id=t.assessment_id
  left join public.subjects s on s.id=a.subject_id
  where t.id=p_attempt_id and t.student_id=auth.uid() and t.status='submitted'
    and (t.result_visibility_override='published' or (t.result_visibility_override='inherit' and a.results_published));
  if result is null then raise exception 'Results have not been published'; end if;
  return result;
end; $$;

-- A student's own practice answers and private guide become available only after submission.
create or replace function public.get_practice_review(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  select jsonb_build_object(
    'assessment',jsonb_build_object('title',a.title,'subject',coalesce(s.name,a.subject_label,'Practice paper'),'practice_review',true,'reveal_responses',true,'reveal_marks',true,'reveal_feedback',true),
    'attempt',jsonb_build_object('id',t.id,'submitted_at',t.submitted_at),
    'questions',coalesce((select jsonb_agg(jsonb_build_object(
      'id',q.id,'label',q.label,'prompt',q.prompt,'source',q.source,'question_type',q.question_type,'options',q.options,'marks',q.marks,
      'answer',r.answer,'flagged',r.flagged,'answer_key',k.answer_key,'explanation',k.explanation,'criteria','[]'::jsonb
    ) order by q.position) from public.questions q
      left join public.responses r on r.attempt_id=t.id and r.question_id=q.id
      left join public.practice_answer_keys k on k.question_id=q.id
      where q.assessment_id=a.id and (t.question_ids is null or q.id=any(t.question_ids))),'[]'::jsonb)
  ) into result
  from public.attempts t join public.assessments a on a.id=t.assessment_id
  left join public.subjects s on s.id=a.subject_id
  where t.id=p_attempt_id and t.student_id=auth.uid() and t.status='submitted' and a.practice_only;
  if result is null then raise exception 'This review is available after you submit a practice paper'; end if;
  return result;
end; $$;

-- Explicit grants: students can edit only answer/flag fields. Grades are teacher-only.
revoke all on public.profiles, public.subjects, public.criteria, public.assessments,
  public.assessment_codes, public.questions, public.question_criteria, public.attempts,
  public.responses, public.question_grades, public.practice_answer_keys, public.study_cards from anon, authenticated;
grant select on public.profiles to authenticated;
  grant update(display_name,username) on public.profiles to authenticated;
grant select, insert, update, delete on public.subjects, public.criteria, public.assessments,
  public.assessment_codes, public.questions, public.question_criteria to authenticated;
grant select on public.attempts to authenticated;
grant select on public.responses to authenticated;
grant insert(attempt_id,question_id,student_id,answer,flagged), update(answer,flagged) on public.responses to authenticated;
grant select, insert, update, delete on public.question_grades to authenticated;
grant select, insert, update, delete on public.practice_answer_keys, public.study_cards to authenticated;

revoke all on function public.on_user_created() from public, anon, authenticated;
revoke all on function public.touch_response_updated_at() from public, anon, authenticated;
revoke all on function public.is_teacher() from public, anon;
revoke all on function public.has_teacher() from public, anon;
revoke all on function public.claim_teacher() from public, anon;
revoke all on function public.ensure_my_profile() from public, anon;
revoke all on function public.owns_assessment(uuid) from public, anon;
revoke all on function public.has_attempt(uuid) from public, anon;
revoke all on function public.can_see_assessment_questions(uuid) from public, anon;
revoke all on function public.lookup_assessment(text) from public, anon;
revoke all on function public.start_attempt(text) from public, anon;
revoke all on function public.start_targeted_retry(uuid,uuid[]) from public, anon;
revoke all on function public.submit_attempt(uuid) from public, anon;
revoke all on function public.finalize_expired_attempts(uuid) from public, anon;
revoke all on function public.add_attempt_time(uuid,integer) from public, anon;
revoke all on function public.set_attempt_result_publication(uuid,boolean) from public, anon;
revoke all on function public.get_published_results(uuid) from public, anon;
revoke all on function public.get_practice_review(uuid) from public, anon;
grant execute on function public.is_teacher(), public.has_teacher(), public.claim_teacher(), public.owns_assessment(uuid), public.has_attempt(uuid),
  public.can_see_assessment_questions(uuid), public.lookup_assessment(text), public.start_attempt(text), public.start_targeted_retry(uuid,uuid[]),
  public.submit_attempt(uuid), public.finalize_expired_attempts(uuid), public.add_attempt_time(uuid,integer),
  public.set_attempt_result_publication(uuid,boolean), public.get_published_results(uuid) to authenticated;
grant execute on function public.get_practice_review(uuid) to authenticated;
grant execute on function public.ensure_my_profile() to authenticated;
grant execute on function public.touch_response_updated_at() to authenticated;

-- To make your account the teacher: sign up, find its UUID in Authentication > Users,
-- then run this in SQL Editor: update public.profiles set role='teacher' where id='YOUR-USER-UUID';

notify pgrst, 'reload schema';
