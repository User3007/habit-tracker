begin;

-- Block habit writes until the baseline and triggers are both in place.
lock table public.habits in share row exclusive mode;

create table public.habit_archive_events (
  id bigint generated always as identity primary key,
  habit_id uuid not null references public.habits(id) on delete cascade,
  occurred_at timestamptz not null,
  archived boolean not null
);

create index habit_archive_events_habit_occurred_id_idx
  on public.habit_archive_events (habit_id, occurred_at, id);

alter table public.habit_archive_events enable row level security;

revoke all on table public.habit_archive_events from public, anon, authenticated;
revoke all on sequence public.habit_archive_events_id_seq from public, anon, authenticated;
grant select on public.habit_archive_events to authenticated;

create policy "Users read archive events for their own habits"
  on public.habit_archive_events for select to authenticated
  using (exists (
    select 1 from public.habits
    where habits.id = habit_archive_events.habit_id
      and habits.user_id = (select auth.uid())
  ));

create function public.record_habit_archive_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into public.habit_archive_events (habit_id, occurred_at, archived)
  values (new.id, pg_catalog.clock_timestamp(), new.archived);
  return new;
end;
$$;

revoke all on function public.record_habit_archive_event() from public, anon, authenticated;

create trigger habit_archive_event_on_insert
  after insert on public.habits
  for each row execute function public.record_habit_archive_event();

create trigger habit_archive_event_on_update
  after update of archived on public.habits
  for each row
  when (old.archived is distinct from new.archived)
  execute function public.record_habit_archive_event();

-- This is the first known state, not a reconstruction of earlier history.
insert into public.habit_archive_events (habit_id, occurred_at, archived)
select id, pg_catalog.clock_timestamp(), archived from public.habits;

commit;
