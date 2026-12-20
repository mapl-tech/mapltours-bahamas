-- 047: a ride to a place that is not on the rate card (Nov 28 2026).
--
-- The owner, Nov 28 2026: "When someone can not find their hotel and they
-- choose to contact us, can their transfer be priced when they enter their
-- location and be able to check out", choosing in the question dialog
-- "Nearest hotel via Google": Google finds the place, and the guest pays the
-- fare of the nearest hotel on the rate card when it is within 3 km
-- (lib/unlisted-place-server). The ride is an ordinary ride to that hotel,
-- priced, paid and paid out exactly as one; only where the driver goes
-- differs, and the booking's title, destination and hotel name the guest's
-- place (app/api/transfers/checkout).
--
-- New nullable columns on booking_items, written only for such a ride:
--
--   place_id          Google's id for the place (the driver's map opens on it)
--   priced_as         the rate-card id of the hotel the fare was priced as
--   place_distance_m  straight-line metres from the place to that hotel
--
-- replace_booking_items is 046's, verbatim, plus the three columns, each read
-- so that a bad value is a null rather than a failed checkout.
--
-- SAFETY: additive and nullable. No money column, booking status, Stripe
-- field or webhook state is touched. Safe in either deploy order: before this
-- runs, 046's replace_booking_items ignores the extra keys (jsonb_to_recordset
-- reads only the columns it declares) and the legacy fallback strips them
-- (lib/booking-items). Service role only.

-- 1. The columns.
alter table public.booking_items
  add column if not exists place_id text,
  add column if not exists priced_as text,
  add column if not exists place_distance_m integer;

comment on column public.booking_items.place_id is
  'A ride to a place not on the rate card: Google''s place id for it (lib/unlisted-place-server). Null on every other ride.';
comment on column public.booking_items.priced_as is
  'A ride to a place not on the rate card: the rate-card id of the nearest hotel, whose fare the ride was priced and paid out at. Null on every other ride.';
comment on column public.booking_items.place_distance_m is
  'A ride to a place not on the rate card: straight-line metres from the place to the hotel in priced_as (3,000 at most when booked). Null on every other ride.';

-- 2. Checkout's item writer: 046, verbatim, plus the three columns.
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
