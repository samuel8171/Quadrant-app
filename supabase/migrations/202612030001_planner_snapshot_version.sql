begin;

-- Guard both the RPC and any remaining legacy direct writers.
create or replace function public.prevent_user_snapshot_downgrade()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.data->'version' = '3'::jsonb and new.data->'version' is distinct from '3'::jsonb then
    raise exception 'snapshot version upgrade required' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger user_snapshot_no_downgrade
  before update of data on public.user_data
  for each row execute function public.prevent_user_snapshot_downgrade();

create or replace function public.commit_user_snapshot(expected_owner uuid, expected_revision uuid, snapshot jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  committed uuid;
begin
  if actor is null or actor is distinct from expected_owner then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if jsonb_typeof(snapshot) is distinct from 'object'
    or not coalesce(snapshot->'version' in ('2'::jsonb, '3'::jsonb), false)
    or jsonb_typeof(snapshot->'goals') is distinct from 'array'
    or jsonb_typeof(snapshot->'events') is distinct from 'array'
    or jsonb_typeof(snapshot->'weekPresets') is distinct from 'array'
    or jsonb_typeof(snapshot->'weekEvents') is distinct from 'array'
    or (snapshot->'version' = '2'::jsonb and (snapshot ? 'timetable' or snapshot ? 'commitments'))
    or (snapshot ? 'timetable' and jsonb_typeof(snapshot->'timetable') is distinct from 'object')
    or (snapshot ? 'commitments' and jsonb_typeof(snapshot->'commitments') is distinct from 'array')
  then
    raise exception 'invalid snapshot' using errcode = '22023';
  end if;

  if expected_revision is null then
    insert into public.user_data (user_id, data) values (actor, snapshot)
      on conflict (user_id) do nothing returning revision into committed;
  else
    update public.user_data set data = snapshot
      where user_id = actor and revision = expected_revision
      returning revision into committed;
  end if;
  return committed;
end;
$$;

commit;
