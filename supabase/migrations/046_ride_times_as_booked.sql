-- 046: a ride's times as the guest gave them, as booked, and as they are now (Nov 28 2026).
--
-- The owner, Nov 28 2026: "For the edit hotel pickup time, make sure the user
-- input is saved in the database, as well with the edited time." Asked what to
-- keep: "We should save what the guest entered, what our system calculated and
-- what [the fleet manager] entered."
--
-- Until now only the hotel pickup reached the database. The ride checkout asks
-- for the time the flight home DEPARTS, works the pickup out from it
-- (MIN_PICKUP_LEAD_MIN, 210 minutes earlier; lib/booking-window), lets the
-- guest move it, and stored only the result, booking_items.departure_at. A
-- fleet manager's change in the driver portal (apply_dispatch_change, 043)
-- then overwrote departure_at, or arrival_at for a landing time, and what the
-- guest booked survived only in dispatch_changes.before.
--
-- New nullable columns on booking_items. For the ride to the airport:
--
--   departure_flight_at             (a) the flight home's departure, as the
--                                   guest typed it at checkout
--   departure_pickup_calculated_at  (b) the hotel pickup checkout worked out
--                                   from (a): 210 minutes earlier
--   departure_pickup_booked_at      (c) the hotel pickup as booked at checkout:
--                                   (b) unless the guest moved it
--
-- For the ride from the airport:
--
--   arrival_booked_at               the landing time as booked at checkout
--
-- departure_at and arrival_at keep their meaning, (d): the time now, which is
-- what a fleet manager entered when he changed it; dispatch_changes logs who
-- and when. All of them are the local wall clock stored with a Z, like the leg
-- columns (lib/dispatch legInstantMs).
--
-- Who writes them:
--
--   replace_booking_items (both checkouts): (a) and (b) from the ride item when
--     the transfers route sends them (it validates them first, lib/ride-times),
--     each through booking_time_or_null, so a value that is not a written-out
--     instant is stored as null instead of failing the checkout; (c) and
--     arrival_booked_at from the item's own departure_at and arrival_at. Every
--     other column is written exactly as 025 wrote it.
--   apply_dispatch_change: the first time edit of a leg copies the time it
--     replaces into that leg's booked column when the column is empty, and
--     never overwrites it after that. (An empty column on a leg that was
--     already edited before this ran is filled as the backfill fills it, so
--     the order in which the two run never matters.) Every other rule of 043
--     is unchanged.
--
-- Backfill for rows written before this ran (only empty columns are filled,
-- so running this twice changes nothing): an edited leg's booked column from
-- the earliest dispatch_changes 'time' row for that booking and leg (its
-- before.at, which apply_dispatch_change checked against the booking when it
-- saved); an unedited leg's from its current value. An edited leg whose
-- earliest logged time cannot be read is left empty, never guessed. (a) and
-- (b) were never stored, so they stay empty on old rows. The backfill runs
-- again after the functions are replaced, for rows written in between where a
-- runner does not wrap this file in one transaction.
--
-- SAFETY: additive and nullable. No money column, booking status, Stripe
-- field or webhook state is touched. The code is safe in either deploy order:
-- before this runs, 025's replace_booking_items ignores the extra keys
-- (jsonb_to_recordset reads only the columns it declares) and the legacy
-- fallback strips them (lib/booking-items); every reader of the new columns
-- selects booking_items(*), so they are simply absent until this runs.
-- Service role only.

-- 1. The columns.
alter table public.booking_items
  add column if not exists departure_flight_at timestamptz,
  add column if not exists departure_pickup_calculated_at timestamptz,
  add column if not exists departure_pickup_booked_at timestamptz,
  add column if not exists arrival_booked_at timestamptz;

comment on column public.booking_items.departure_flight_at is
  'Ride to the airport: the flight home''s departure, as the guest typed it at checkout (local wall clock with a Z). Null when the guest gave none, or it did not fit the pickup (lib/ride-times). Informational: never priced, hashed or used to decide a payment.';
comment on column public.booking_items.departure_pickup_calculated_at is
  'Ride to the airport: the hotel pickup checkout worked out from departure_flight_at (MIN_PICKUP_LEAD_MIN, 210 minutes, earlier). Null when departure_flight_at is null.';
comment on column public.booking_items.departure_pickup_booked_at is
  'Ride to the airport: the hotel pickup as booked at checkout (the calculated one unless the guest moved it). Never changed by a driver-portal edit; departure_at is the pickup now.';
comment on column public.booking_items.arrival_booked_at is
  'Ride from the airport: the landing time as booked at checkout. Never changed by a driver-portal edit; arrival_at is the landing time now.';

-- 2. A time the database can read, or null: never an error.
create or replace function public.booking_time_or_null(p_value text)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
begin
  -- A written-out instant only, as apply_dispatch_change requires: Postgres
  -- would also read 'now', 'today', 'tomorrow' and 'infinity', and would read
  -- a value with no zone in the session's time zone.
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    return null;
  end if;
  return p_value::timestamptz;
exception when others then
  -- The right shape and still not a time (a 30 February, an hour 25).
  return null;
end;
$$;

revoke all on function public.booking_time_or_null(text) from public, anon, authenticated;
grant execute on function public.booking_time_or_null(text) to service_role;

-- 3. Backfill the booked columns (see the header). Run again at the end.
update public.booking_items bi
   set departure_pickup_booked_at = case
         when exists (
           select 1 from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'departure'
         )
         then (
           select public.booking_time_or_null(dc.before->>'at')
             from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'departure'
            order by dc.created_at asc, dc.id asc
            limit 1
         )
         else bi.departure_at
       end
 where bi.item_type = 'transfer'
   and bi.departure_at is not null
   and bi.departure_pickup_booked_at is null;

update public.booking_items bi
   set arrival_booked_at = case
         when exists (
           select 1 from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'arrival'
         )
         then (
           select public.booking_time_or_null(dc.before->>'at')
             from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'arrival'
            order by dc.created_at asc, dc.id asc
            limit 1
         )
         else bi.arrival_at
       end
 where bi.item_type = 'transfer'
   and bi.arrival_at is not null
   and bi.arrival_booked_at is null;

-- 4. Checkout's item writer: 025, verbatim, plus the four columns.
create or replace function public.replace_booking_items(
  p_booking_id uuid,
  p_items jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.booking_items where booking_id = p_booking_id;

  insert into public.booking_items (
    booking_id, experience_id, title, destination, travelers, date,
    price_per_person, line_total, item_type, airport, hotel, zone,
    trip_type, arrival_flight, arrival_at, departure_flight, departure_at,
    passengers,
    departure_flight_at, departure_pickup_calculated_at,
    departure_pickup_booked_at, arrival_booked_at
  )
  select
    p_booking_id,
    x.experience_id,
    x.title,
    x.destination,
    coalesce(x.travelers, 2),
    x.date,
    x.price_per_person,
    x.line_total,
    coalesce(x.item_type, 'experience'),
    x.airport,
    x.hotel,
    x.zone,
    x.trip_type,
    x.arrival_flight,
    x.arrival_at,
    x.departure_flight,
    x.departure_at,
    x.passengers,
    -- (a) and (b): only for a ride that has a ride to the airport, only as a
    -- pair, and never an error. Read as text, so a bad value is a null here,
    -- not a failed checkout.
    case when x.departure_at is null then null
         else public.booking_time_or_null(x.departure_flight_at) end,
    case when x.departure_at is null or public.booking_time_or_null(x.departure_flight_at) is null then null
         else public.booking_time_or_null(x.departure_pickup_calculated_at) end,
    -- (c) and the landing time as booked: what this checkout booked.
    x.departure_at,
    x.arrival_at
  from jsonb_to_recordset(p_items) as x(
    experience_id   int,
    title           text,
    destination     text,
    travelers       int,
    date            date,
    price_per_person numeric(10, 2),
    line_total      numeric(10, 2),
    item_type       text,
    airport         text,
    hotel           text,
    zone            text,
    trip_type       text,
    arrival_flight  text,
    arrival_at      timestamptz,
    departure_flight text,
    departure_at    timestamptz,
    passengers      int,
    departure_flight_at            text,
    departure_pickup_calculated_at text
  );

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.replace_booking_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_booking_items(uuid, jsonb) to service_role;

-- 5. The portal's change writer: 043, verbatim, except that a time edit keeps
--    the time as booked in the leg's booked column when that is empty.
create or replace function public.apply_dispatch_change(
  p_booking_id  uuid,
  p_kind        text,
  p_leg         text,
  p_before      jsonb,
  p_after       jsonb,
  p_actor_email text,
  p_actor_label text
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_booking  public.bookings%rowtype;
  v_item     public.booking_items%rowtype;
  v_items    integer;
  v_old      timestamptz;
  v_seen     timestamptz;
  v_new      timestamptz;
  v_first    text;
  v_id       uuid;
  v_booked   timestamptz;
begin
  if p_kind is null or p_kind not in ('driver', 'time', 'tour_time') then
    return jsonb_build_object('result', 'bad_request', 'why', 'kind');
  end if;
  if p_before is null or p_after is null or jsonb_typeof(p_before) <> 'object' or jsonb_typeof(p_after) <> 'object' then
    return jsonb_build_object('result', 'bad_request', 'why', 'values');
  end if;

  -- The lock: one change per booking at a time, and the paid check holds until commit.
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_booking.status is distinct from 'paid' then
    return jsonb_build_object('result', 'not_paid', 'status', v_booking.status);
  end if;

  if p_kind = 'driver' then
    if v_booking.booking_type not in ('transfer', 'tour') then
      return jsonb_build_object('result', 'bad_request', 'why', 'type');
    end if;
    if p_leg is not null then
      return jsonb_build_object('result', 'bad_request', 'why', 'leg');
    end if;
    if nullif(btrim(coalesce(p_after->>'driver_name', '')), '') is null then
      return jsonb_build_object('result', 'bad_request', 'why', 'driver_name');
    end if;
    -- What the person was shown must still be what the booking holds.
    if v_booking.driver_name    is distinct from (p_before->>'driver_name')
    or v_booking.driver_phone   is distinct from (p_before->>'driver_phone')
    or v_booking.driver_vehicle is distinct from (p_before->>'driver_vehicle')
    or v_booking.driver_plate   is distinct from (p_before->>'driver_plate') then
      return jsonb_build_object('result', 'changed');
    end if;
    update public.bookings set
      driver_name    = p_after->>'driver_name',
      driver_phone   = p_after->>'driver_phone',
      driver_vehicle = p_after->>'driver_vehicle',
      driver_plate   = p_after->>'driver_plate'
    where id = p_booking_id;

  elsif p_kind = 'time' then
    if v_booking.booking_type is distinct from 'transfer' then
      return jsonb_build_object('result', 'bad_request', 'why', 'type');
    end if;
    if p_leg is null or p_leg not in ('arrival', 'departure') then
      return jsonb_build_object('result', 'bad_request', 'why', 'leg');
    end if;
    -- One ride item per transfer booking, as checkout writes it. Anything else is refused, never guessed.
    select count(*) into v_items from public.booking_items where booking_id = p_booking_id and item_type = 'transfer';
    if v_items <> 1 then
      return jsonb_build_object('result', 'bad_request', 'why', 'items', 'count', v_items);
    end if;
    select * into v_item from public.booking_items where booking_id = p_booking_id and item_type = 'transfer' for update;
    -- A written-out instant only: Postgres would also read 'now', 'today', 'tomorrow' and 'infinity'.
    if coalesce(p_after->>'at', '') !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$'
    or coalesce(p_before->>'at', '') !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
      return jsonb_build_object('result', 'bad_request', 'why', 'at');
    end if;
    begin
      v_new := (p_after->>'at')::timestamptz;
      v_seen := (p_before->>'at')::timestamptz;
    exception when others then
      return jsonb_build_object('result', 'bad_request', 'why', 'at');
    end;
    if v_new is null or v_seen is null then
      return jsonb_build_object('result', 'bad_request', 'why', 'at');
    end if;
    v_old := case when p_leg = 'arrival' then v_item.arrival_at else v_item.departure_at end;
    if v_old is null then
      return jsonb_build_object('result', 'bad_request', 'why', 'no_leg');
    end if;
    if v_old is distinct from v_seen then
      return jsonb_build_object('result', 'changed');
    end if;
    -- A round trip lands before it leaves.
    if p_leg = 'arrival' and v_item.departure_at is not null and v_new >= v_item.departure_at then
      return jsonb_build_object('result', 'order');
    end if;
    if p_leg = 'departure' and v_item.arrival_at is not null and v_new <= v_item.arrival_at then
      return jsonb_build_object('result', 'order');
    end if;
    -- The item's date is the day of its first ride (checkout: the arrival's, else the departure's); it moves with it.
    v_first := case when v_item.arrival_at is not null then 'arrival' else 'departure' end;
    -- The time as booked stays (046): the first edit of a leg keeps the time it replaced, and no later edit
    -- touches it. An empty column on a leg already edited is filled as the backfill fills it, from the earliest
    -- logged time (unreadable: left empty, never guessed), so this holds whatever ran first.
    if (case when p_leg = 'arrival' then v_item.arrival_booked_at else v_item.departure_pickup_booked_at end) is null then
      if exists (select 1 from public.dispatch_changes where booking_id = p_booking_id and kind = 'time' and leg = p_leg) then
        select public.booking_time_or_null(before->>'at') into v_booked
          from public.dispatch_changes
         where booking_id = p_booking_id and kind = 'time' and leg = p_leg
         order by created_at asc, id asc
         limit 1;
      else
        v_booked := v_old;
      end if;
    end if;
    if p_leg = 'arrival' then
      update public.booking_items set arrival_at = v_new,
        arrival_booked_at = coalesce(arrival_booked_at, v_booked),
        date = case when v_first = 'arrival' and date = (v_old at time zone 'UTC')::date then (v_new at time zone 'UTC')::date else date end
      where id = v_item.id;
    else
      update public.booking_items set departure_at = v_new,
        departure_pickup_booked_at = coalesce(departure_pickup_booked_at, v_booked),
        date = case when v_first = 'departure' and date = (v_old at time zone 'UTC')::date then (v_new at time zone 'UTC')::date else date end
      where id = v_item.id;
    end if;

  else -- tour_time
    if v_booking.booking_type is distinct from 'tour' then
      return jsonb_build_object('result', 'bad_request', 'why', 'type');
    end if;
    if p_leg is not null then
      return jsonb_build_object('result', 'bad_request', 'why', 'leg');
    end if;
    if coalesce(p_after->>'pickup_time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      return jsonb_build_object('result', 'bad_request', 'why', 'pickup_time');
    end if;
    if v_booking.pickup_time is distinct from (p_before->>'pickup_time') then
      return jsonb_build_object('result', 'changed');
    end if;
    update public.bookings set pickup_time = p_after->>'pickup_time' where id = p_booking_id;
  end if;

  insert into public.dispatch_changes (booking_id, kind, leg, before, after, actor_email, actor_label)
  values (p_booking_id, p_kind, case when p_kind = 'time' then p_leg else null end, p_before, p_after,
          lower(btrim(p_actor_email)), btrim(p_actor_label))
  returning id into v_id;

  return jsonb_build_object('result', 'applied', 'id', v_id);
end;
$$;

revoke all on function public.apply_dispatch_change(uuid, text, text, jsonb, jsonb, text, text) from public;
revoke all on function public.apply_dispatch_change(uuid, text, text, jsonb, jsonb, text, text) from anon, authenticated;
grant execute on function public.apply_dispatch_change(uuid, text, text, jsonb, jsonb, text, text) to service_role;

-- 6. The backfill once more: rows written between step 3 and the new
--    functions (where this file is not run as one transaction). A no-op otherwise.
update public.booking_items bi
   set departure_pickup_booked_at = case
         when exists (
           select 1 from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'departure'
         )
         then (
           select public.booking_time_or_null(dc.before->>'at')
             from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'departure'
            order by dc.created_at asc, dc.id asc
            limit 1
         )
         else bi.departure_at
       end
 where bi.item_type = 'transfer'
   and bi.departure_at is not null
   and bi.departure_pickup_booked_at is null;

update public.booking_items bi
   set arrival_booked_at = case
         when exists (
           select 1 from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'arrival'
         )
         then (
           select public.booking_time_or_null(dc.before->>'at')
             from public.dispatch_changes dc
            where dc.booking_id = bi.booking_id and dc.kind = 'time' and dc.leg = 'arrival'
            order by dc.created_at asc, dc.id asc
            limit 1
         )
         else bi.arrival_at
       end
 where bi.item_type = 'transfer'
   and bi.arrival_at is not null
   and bi.arrival_booked_at is null;
