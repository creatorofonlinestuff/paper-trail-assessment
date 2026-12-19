-- Return-with-custom-timer support.
--
-- The revision snapshot, return counter and revised-after-return flag live in
-- attempts.ai_report. Live attempt state (pause clock, focus telemetry, proctor
-- lock) also needs columns so a returned paper can be resumed safely.
--
-- Safe to run more than once.

alter table public.attempts add column if not exists ai_report jsonb;
alter table public.attempts add column if not exists is_paused boolean not null default false;
alter table public.attempts add column if not exists paused_at timestamptz;
alter table public.attempts add column if not exists paused_remaining_seconds integer;
alter table public.attempts add column if not exists focus_loss_count integer not null default 0;
alter table public.attempts add column if not exists focus_loss_pardoned integer not null default 0;
alter table public.attempts add column if not exists focus_away_seconds integer not null default 0;
alter table public.attempts add column if not exists proctor_locked boolean not null default false;
alter table public.attempts add column if not exists unlocked_at timestamptz;
alter table public.attempts add column if not exists joined_at timestamptz not null default now();
alter table public.attempts add column if not exists published_at timestamptz;

-- A returned attempt is reopened as in_progress with a later ends_at; the
-- existing response write policy (status = 'in_progress' and ends_at > now())
-- therefore covers the revision window automatically.
