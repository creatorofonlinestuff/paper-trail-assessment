// Helpers for gracefully handling Supabase PostgREST schema-cache drift
// and legacy check-constraint errors when a connected database hasn't run
// the newest migrations yet.

export const UPGRADE_SQL = `-- Papertrail consolidated schema upgrade (safe to run multiple times)
alter table public.profiles add column if not exists username text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='profiles_username_format' and conrelid='public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_username_format
      check (username is null or username ~ '^[a-z0-9_]{3,24}$');
  end if;
end $$;
create unique index if not exists profiles_username_unique on public.profiles(username) where username is not null;
grant update(display_name,username) on public.profiles to authenticated;

alter table public.assessments add column if not exists practice_only boolean not null default false;
alter table public.assessments add column if not exists subject_label text not null default '';
alter table public.assessments add column if not exists delivery_mode text not null default 'browser';
alter table public.assessments add column if not exists lockdown_url text;
alter table public.assessments alter column multiple_attempts set default true;
alter table public.assessments alter column attempt_limit set default 0;
alter table public.assessments drop constraint if exists assessments_delivery_mode_check;
alter table public.assessments add constraint assessments_delivery_mode_check
  check (delivery_mode in ('browser','focus','external','seb'));
alter table public.assessments drop constraint if exists assessments_attempt_limit_check;
alter table public.assessments add constraint assessments_attempt_limit_check check (attempt_limit between 0 and 50);

alter table public.attempts add column if not exists question_ids uuid[];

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

alter table public.practice_answer_keys enable row level security;
alter table public.study_cards enable row level security;
drop policy if exists practice_answer_keys_read_owner_or_after_practice on public.practice_answer_keys;
drop policy if exists practice_answer_keys_owner_write on public.practice_answer_keys;
drop policy if exists study_cards_owner_all on public.study_cards;
-- Zero-Trust RLS: students NEVER see answer keys for non-practice exams or while an attempt is in progress.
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
revoke all on public.practice_answer_keys, public.study_cards from anon, authenticated;
grant select, insert, update, delete on public.practice_answer_keys, public.study_cards to authenticated;

-- Reload PostgREST schema cache so new columns & tables take effect immediately
notify pgrst, 'reload schema';
`;

export interface DbErrorLike {
  code?: string;
  message?: string;
}

export interface MutationResult<T = unknown> {
  data: T | null;
  error: DbErrorLike | Error | null;
  strippedColumns?: string[];
  usedAttemptLimitFallback?: boolean;
}

export function isMissingSchemaError(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  if (error.code && ['PGRST204', 'PGRST205', '42703', '42P01'].includes(error.code)) return true;
  const msg = String(error.message || '');
  return (
    /Could not find the '[^']+' column of '[^']+' in the schema cache/i.test(msg) ||
    /Could not find the table '[^']+' in the schema cache/i.test(msg) ||
    /column "?[a-z0-9_]+"? (?:of relation "?[a-z0-9_]+"? )?does not exist/i.test(msg) ||
    /relation "?(?:public\.)?[a-z0-9_]+"? does not exist/i.test(msg)
  );
}

export function isAttemptLimitConstraintError(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  const msg = String(error.message || '');
  return error.code === '23514' || /assessments_attempt_limit_check/i.test(msg);
}

export function extractMissingColumn(error: DbErrorLike | null | undefined): string | null {
  const msg = String(error?.message || '');
  const pgrst = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrst) return pgrst[1];
  const pg = msg.match(/column "?([a-z0-9_]+)"? (?:of relation "?[a-z0-9_]+"? )?does not exist/i);
  return pg ? pg[1] : null;
}

/**
 * Runs an insert/update operation and automatically:
 * 1. Strips optional unmigrated columns if PostgREST reports PGRST204/42703 schema-cache drift.
 * 2. Falls back from attempt_limit=0 to attempt_limit=50 if a legacy Supabase DB still
 *    enforces `assessments_attempt_limit_check` (1..50) on non-practice teacher papers.
 */
export async function mutateWithColumnFallback<T = unknown>(
  payload: Record<string, unknown>,
  optionalColumns: string[],
  runMutation: (clean: Record<string, unknown>) => Promise<{ data: T | null; error: DbErrorLike | null }>,
): Promise<MutationResult<T>> {
  let current: Record<string, unknown> = { ...payload };
  const stripped: string[] = [];
  let usedAttemptLimitFallback = false;

  for (let attempt = 0; attempt <= optionalColumns.length + 2; attempt += 1) {
    const result = await runMutation(current);
    if (!result.error) {
      return { ...result, strippedColumns: stripped, usedAttemptLimitFallback };
    }

    if (
      isAttemptLimitConstraintError(result.error) &&
      Number(current.attempt_limit) === 0 &&
      !current.practice_only &&
      !usedAttemptLimitFallback
    ) {
      current = { ...current, attempt_limit: 50 };
      usedAttemptLimitFallback = true;
      if (!stripped.includes('assessments_attempt_limit_check (0→50 fallback)')) {
        stripped.push('assessments_attempt_limit_check (0→50 fallback)');
      }
      continue;
    }

    if (isAttemptLimitConstraintError(result.error)) {
      return {
        data: null,
        error: new Error(
          'Your Supabase database still uses the older assessments_attempt_limit_check constraint (which rejects 0). Copy and run the upgrade SQL in Supabase SQL Editor.',
        ),
        strippedColumns: stripped,
        usedAttemptLimitFallback,
      };
    }

    if (!isMissingSchemaError(result.error)) {
      return { ...result, strippedColumns: stripped, usedAttemptLimitFallback };
    }

    const missing = extractMissingColumn(result.error);
    if (missing && optionalColumns.includes(missing) && missing in current) {
      delete current[missing];
      stripped.push(missing);
      continue;
    }
    return { ...result, strippedColumns: stripped, usedAttemptLimitFallback };
  }

  return {
    data: null,
    error: new Error('Could not save due to database schema mismatch.'),
    strippedColumns: stripped,
    usedAttemptLimitFallback,
  };
}
