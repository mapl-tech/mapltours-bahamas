-- 048: a booking's lines are replaced one request at a time (Dec 21 2026).
--
-- 025 put checkout's delete and insert into one function and took that to be
-- enough: "any two concurrent replacements serialize: last writer wins
-- wholesale". They did not. Two transactions that overlap each see the table
-- as it was before the other committed, so the second one's delete finds
-- nothing of the first one's, both insert, and the booking keeps both sets.
-- Measured on Postgres 17 with the files as they stood: three requests at once
-- for the same booking left its lines doubled 59 times out of 60. A guest whose
-- phone dropped the first request while it was still being answered, and who
-- tapped again, had one booking and one payment for "2 rides": in their
-- confirmation, in the partner's alert and on the dispatch desk.
--
-- The booking's own row is the lock, as in the functions of 042 and 046 that
-- change a paid booking: the booking first, then its lines, so nothing here can
-- deadlock with them.
--
-- replace_booking_items is 047's, verbatim, plus that one line. No column, no
-- money, no status is touched. Service role only.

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
  -- One at a time for this booking: the second request waits here until the
  -- first has committed, and its delete then sees the lines the first wrote.
  perform 1 from public.bookings where id = p_booking_id for update;

  delete from public.booking_items where booking_id = p_booking_id;

  insert into public.booking_items (
    booking_id, experience_id, title, destination, travelers, date,
    price_per_person, line_total, item_type, airport, hotel, zone,
    trip_type, arrival_flight, arrival_at, departure_flight, departure_at,
    passengers,
    departure_flight_at, departure_pickup_calculated_at,
    departure_pickup_booked_at, arrival_booked_at,
    place_id, priced_as, place_distance_m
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
    x.arrival_at,
    -- 047: a place not on the rate card. Read as text, cut to size, and the
    -- distance turned into a number only when it is one (0 to 100,000), so a
    -- bad value is a null here, never a failed checkout. (Nested cases: SQL
    -- does not promise to test an AND's halves in order.)
    left(nullif(x.place_id, ''), 300),
    left(nullif(x.priced_as, ''), 80),
    case when x.place_distance_m ~ '^[0-9]{1,6}([.][0-9]+)?$'
         then case when x.place_distance_m::numeric <= 100000 then round(x.place_distance_m::numeric)::integer end
    end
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
    departure_pickup_calculated_at text,
    place_id                       text,
    priced_as                      text,
    place_distance_m               text
  );

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.replace_booking_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_booking_items(uuid, jsonb) to service_role;
