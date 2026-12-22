-- 049: money that moves together is written together (Dec 21 2026).
--
-- A gift card's balance and the ledger row that says where it went were two
-- writes from the server, and so were a booking's "paid" and its card's
-- "spent", a refund's ledger row and its credit, and a code's use and its
-- count. Every outside call of every purchase and refund was then failed in
-- turn on Postgres 17 (1,224 of them). With one call lost between two writes:
--   * $180 left a card and no row said where it had gone;
--   * a card bought for $500 came back holding $614;
--   * a trip was marked paid and its $180 was back on the card;
--   * a guest could not use their own card again for half an hour.
--
-- Each of these is now one transaction: all of it happens or none does. They
-- lock in one order, the booking, then the card, then the ledger, so no two
-- can wait on each other in a ring. And each can be asked again: a repeat is
-- answered with what already happened, so a caller whose answer was lost asks
-- once more and nothing moves twice (lib/gift-redemption, lib/coupon-redemption).
--
-- Service role only.

-- What a refund put back on the card for this booking, once and for all. Null:
-- no refund has touched it.
alter table public.gift_card_redemptions
  add column if not exists refunded numeric(10, 2);

-- When a refunded booking's money was all back: the bank card's part and the
-- gift card's. Null on a refunded booking means somebody may still be owed,
-- and the job that finishes things looks for exactly that (lib/unfinished).
alter table public.bookings
  add column if not exists refund_settled_at timestamptz;
update public.bookings set refund_settled_at = coalesce(refunded_at, now())
 where status = 'refunded' and refund_settled_at is null;

-- ── An order by the name the page gave it ───────────────────────────────
--
-- A checkout page knows a booking by the number the server answers with. When
-- that answer is lost it knows nothing, and the order may be paid for (a gift
-- card settles one inside the request) or be sitting on the guest's gift card
-- and their reward. The next order was then sold beside it, or refused because
-- "that gift card has already been used up".
--
-- So the page names each request before it goes, with a random UUID of its
-- own, and names the unanswered ones on the next. Nobody else has the name: it
-- is the proof that the order is theirs (lib/already-paid unheardBookings).
-- Not unique: the same order sent again keeps its row and takes the newest
-- name, and one sent again after its row was ended makes another.
alter table public.bookings add column if not exists attempt_id uuid;
create index if not exists bookings_attempt_idx on public.bookings (attempt_id) where attempt_id is not null;
comment on column public.bookings.attempt_id is
  'The name the checkout page gave the request that made this booking, so an order whose answer was lost can be found.';

-- The unanswered request may still be at work: a function runs for up to a
-- minute. Its name is written here BEFORE its booking is looked for, and a gift
-- card is neither held nor spent for a booking whose name is here. So however
-- late that request comes to it, it pays for nothing, and the booking that is
-- found is as it will stay.
create table if not exists public.closed_attempts (
  id        uuid primary key,
  closed_at timestamptz not null default now()
);
comment on table public.closed_attempts is
  'Names of checkout requests the guest never heard about and has moved on from: nothing may be paid for under them. Service role only.';
alter table public.closed_attempts enable row level security;
revoke all on public.closed_attempts from anon, authenticated;

-- Nor may it write an order. A request that had hung woke after the guest had
-- corrected their hotel and paid, found the same waiting booking, and put the
-- old hotel back: in the confirmation, and in the partner's alert (found by an
-- independent review, Dec 21 2026). Asked as the row is written, with the row
-- locked, so there is no moment between the question and the write.
create or replace function public.refuse_closed_attempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.closed_attempts a where a.id = new.attempt_id) then
    raise exception 'closed_attempt';
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_closed_attempt() from public, anon, authenticated;
drop trigger if exists bookings_closed_attempt on public.bookings;
create trigger bookings_closed_attempt
  before insert or update of attempt_id on public.bookings
  for each row when (new.attempt_id is not null)
  execute function public.refuse_closed_attempt();

-- Nor hold a reward: the guest's next order was told theirs was "in use on
-- another checkout" and asked for the full price.
create or replace function public.refuse_reward_for_closed_attempt()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.bookings b join public.closed_attempts a on a.id = b.attempt_id where b.id = new.used_on_booking_id) then
    raise exception 'closed_attempt';
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_reward_for_closed_attempt() from public, anon, authenticated;
drop trigger if exists user_rewards_closed_attempt on public.user_rewards;
create trigger user_rewards_closed_attempt
  before update of used_on_booking_id on public.user_rewards
  for each row when (new.status = 'reserved' and new.used_on_booking_id is not null)
  execute function public.refuse_reward_for_closed_attempt();

-- An order's lines, by the request that made them: the flight numbers and the
-- pickup times are here, and a late one put the old ones back the same way.
-- Only while the booking waits to be paid. 'written', 'closed' or 'not_pending'.
create or replace function public.order_lines(p_booking uuid, p_attempt uuid, p_items jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
begin
  select b.status into st from public.bookings b where b.id = p_booking for update;
  if exists (select 1 from public.closed_attempts a where a.id = p_attempt) then
    return 'closed';
  end if;
  if st is distinct from 'pending' then
    return 'not_pending';
  end if;
  perform public.replace_booking_items(p_booking, p_items);
  return 'written';
end;
$$;
revoke all on function public.order_lines(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.order_lines(uuid, uuid, jsonb) to service_role;

-- ── Hold a gift card's value for a booking ──────────────────────────────
--
-- As much of p_total as the card has. Asked again for the same booking and
-- card it says 'held' with what is already held. The booking's own record of
-- the card is written here too, so the two can never disagree.
create or replace function public.gift_hold(p_code text, p_booking uuid, p_total numeric)
returns table (outcome text, card uuid, held numeric, left_on_card numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  st   text;
  name uuid;
  c    public.gift_cards%rowtype;
  r    public.gift_card_redemptions%rowtype;
  take numeric(10, 2);
begin
  if p_total is null or p_total <= 0 then
    raise exception 'gift_hold: nothing to pay for';
  end if;

  select b.status, b.attempt_id into st, name from public.bookings b where b.id = p_booking for update;
  if st is distinct from 'pending' or exists (select 1 from public.closed_attempts a where a.id = name) then
    return query select 'not_pending'::text, null::uuid, null::numeric, null::numeric;
    return;
  end if;

  select * into c from public.gift_cards g where g.code = p_code for update;
  if not found then
    return query select 'no_card'::text, null::uuid, null::numeric, null::numeric;
    return;
  end if;

  select * into r from public.gift_card_redemptions d
   where d.booking_id = p_booking and d.status in ('reserved', 'spent');
  if found then
    if r.gift_card_id <> c.id then
      return query select 'other_card'::text, r.gift_card_id, r.amount, null::numeric;
      return;
    end if;
    take := r.amount;
  else
    if c.status <> 'active' or c.balance <= 0 or (c.expires_at is not null and c.expires_at < now()) then
      return query select 'not_usable'::text, c.id, null::numeric, c.balance;
      return;
    end if;
    take := least(c.balance, p_total);
    c.balance := c.balance - take;
    insert into public.gift_card_redemptions (gift_card_id, booking_id, amount, status)
    values (c.id, p_booking, take, 'reserved');
    update public.gift_cards g
       set balance = c.balance,
           status = case when c.balance <= 0 then 'depleted' else g.status end
     where g.id = c.id;
  end if;

  update public.bookings b set gift_card_id = c.id, gift_card_amount = take where b.id = p_booking;
  return query select 'held'::text, c.id, take, c.balance;
end;
$$;

-- ── Take the mark of a card off a booking that holds nothing of it ──────
--
-- The sweep let the value go and the mark stayed. With the booking locked, so
-- that a late request never wipes the mark of a hold another tap has just made:
-- the guest was then charged less than their own booking said it cost.
create or replace function public.gift_unmark(p_booking uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.bookings b where b.id = p_booking for update;
  update public.bookings b set gift_card_id = null, gift_card_amount = null
   where b.id = p_booking and b.status = 'pending'
     and not exists (select 1 from public.gift_card_redemptions d where d.booking_id = p_booking and d.status in ('reserved', 'spent'));
  return found;
end;
$$;

-- ── Let a held value go ─────────────────────────────────────────────────
--
-- For a checkout that ended unpaid. By booking, or by ledger row for the
-- sweep (a deleted booking leaves its row behind with no booking on it).
-- Never for a trip that was paid for: a lost answer to "mark it paid" used to
-- hand the value back and leave the trip standing. Returns what went back.
create or replace function public.gift_release(p_booking uuid default null, p_redemption uuid default null)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
  r  public.gift_card_redemptions%rowtype;
begin
  select * into r from public.gift_card_redemptions d
   where d.status = 'reserved'
     and case when p_redemption is not null then d.id = p_redemption else d.booking_id = p_booking end;
  if not found then
    return 0;
  end if;

  if r.booking_id is not null then
    select b.status into st from public.bookings b where b.id = r.booking_id for update;
    if st in ('paid', 'refunded') then
      return 0;
    end if;
  end if;

  perform 1 from public.gift_cards g where g.id = r.gift_card_id for update;
  update public.gift_card_redemptions d
     set status = 'released', settled_at = now()
   where d.id = r.id and d.status = 'reserved';
  if not found then
    return 0;
  end if;
  update public.gift_cards g
     set balance = g.balance + r.amount,
         status = case when g.status = 'depleted' then 'active' else g.status end
   where g.id = r.gift_card_id;
  return r.amount;
end;
$$;

-- ── Mark a paid booking's held value as spent ───────────────────────────
--
-- p_captured is what the bank card was really charged, in dollars, or null
-- when nobody knows. It decides: a charge for the whole price never carried
-- the gift card's discount, so whatever is held goes back.
--   none          no gift card was ever on this booking
--   settled       spent, now or before
--   not_paid      the booking is not paid; nothing is spent
--   returned      the whole price was charged: the value is back on the card
--   redebited     the value had been let go and the discount was real, so it
--                 has been taken off again
--   double_spend  the same, but the card had already spent it elsewhere
--   unknown       the same, but nobody can say what was charged
create or replace function public.gift_settle(p_booking uuid, p_captured numeric)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  st    text;
  total numeric;
  r     public.gift_card_redemptions%rowtype;
begin
  select b.status, b.total_paid into st, total from public.bookings b where b.id = p_booking for update;
  -- A live row before any that were let go; one booking gathers several.
  select * into r from public.gift_card_redemptions d
   where d.booking_id = p_booking
   order by (d.status = 'released'), d.created_at desc
   limit 1;
  if not found then
    return 'none';
  end if;
  if r.status = 'spent' or r.refunded is not null then
    return 'settled';
  end if;
  if st is distinct from 'paid' then
    return 'not_paid';
  end if;
  perform 1 from public.gift_cards g where g.id = r.gift_card_id for update;

  if p_captured is not null and total > 0 and p_captured >= total then
    if r.status = 'reserved' then
      update public.gift_card_redemptions d set status = 'released', settled_at = now() where d.id = r.id;
      update public.gift_cards g
         set balance = g.balance + r.amount,
             status = case when g.status = 'depleted' then 'active' else g.status end
       where g.id = r.gift_card_id;
    end if;
    update public.bookings b set gift_card_id = null, gift_card_amount = null where b.id = p_booking;
    return 'returned';
  end if;

  if r.status = 'reserved' then
    update public.gift_card_redemptions d set status = 'spent', settled_at = now() where d.id = r.id;
    return 'settled';
  end if;

  if p_captured is null then
    return 'unknown';
  end if;
  update public.gift_card_redemptions d set status = 'spent', settled_at = now() where d.id = r.id;
  update public.gift_cards g
     set balance = g.balance - r.amount,
         status = case when g.balance - r.amount <= 0 then 'depleted' else g.status end
   where g.id = r.gift_card_id and g.balance >= r.amount;
  if not found then
    return 'double_spend';
  end if;
  return 'redebited';
end;
$$;

-- ── Put a refund's share back on the card ───────────────────────────────
--
-- Once for a booking, however often it is asked. A row still 'reserved' on a
-- paid booking counts: the request was cut off before the mark, and the value
-- had left the card all the same.
create or replace function public.gift_refund(p_booking uuid, p_amount numeric)
returns table (outcome text, credited numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  r    public.gift_card_redemptions%rowtype;
  back numeric(10, 2);
begin
  perform 1 from public.bookings b where b.id = p_booking for update;
  select * into r from public.gift_card_redemptions d
   where d.booking_id = p_booking and (d.refunded is not null or d.status in ('reserved', 'spent'))
   order by (d.refunded is null), d.created_at desc
   limit 1;
  if not found or p_amount is null or p_amount <= 0 then
    return query select 'none'::text, 0::numeric;
    return;
  end if;
  if r.refunded is not null then
    return query select 'already'::text, r.refunded;
    return;
  end if;

  perform 1 from public.gift_cards g where g.id = r.gift_card_id for update;
  -- Never more than this booking took. What is kept stays on the ledger as
  -- spent, so the card still adds up: bought = left + spent.
  back := least(p_amount, r.amount);
  update public.gift_card_redemptions d
     set refunded = back,
         settled_at = now(),
         status = case when back >= r.amount then 'released' else 'spent' end,
         amount = case when back >= r.amount then r.amount else r.amount - back end
   where d.id = r.id;
  update public.gift_cards g
     set balance = g.balance + back,
         status = case when g.status = 'depleted' then 'active' else g.status end
   where g.id = r.gift_card_id;
  return query select 'credited'::text, back;
end;
$$;

-- ── Count a discount code's use ─────────────────────────────────────────
--
-- Once for a booking. The row and the count used to be two writes, and one
-- lost between them left a code that could be used once more than it allows.
create or replace function public.coupon_use(p_coupon uuid, p_booking uuid, p_email text, p_amount numeric)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  used integer;
  most integer;
begin
  -- A partner's code: the partner first, then the code, as the referral desk
  -- takes them (045 set_referral_code_status). Counting a use records what the
  -- partner earned, which needs the partner's row; taken after the code, the
  -- two could wait on each other, and the earning was the one let go of.
  perform 1 from public.referrers r
    where r.id = (select c.referrer_id from public.coupons c where c.id = p_coupon)
    for key share;
  select c.uses, c.max_uses into used, most from public.coupons c where c.id = p_coupon for update;
  if not found then
    return 'no_coupon';
  end if;
  insert into public.coupon_redemptions (coupon_id, booking_id, email, amount)
  values (p_coupon, p_booking, nullif(lower(trim(p_email)), ''), greatest(coalesce(p_amount, 0), 0))
  on conflict (booking_id) where booking_id is not null do nothing;
  if not found then
    return 'already';
  end if;
  update public.coupons c set uses = c.uses + 1, updated_at = now() where c.id = p_coupon;
  return case when most is not null and used + 1 > most then 'over' else 'counted' end;
end;
$$;

-- ── A trip its gift card pays for in full ───────────────────────────────
--
-- No bank card, so no message from Stripe will ever settle it. Paid, spent,
-- the reward used and the code counted, together. 'already' when it is paid.
create or replace function public.gift_pay(
  p_booking uuid, p_reward uuid, p_coupon uuid, p_email text, p_coupon_amount numeric
)
returns table (outcome text, reward_used boolean, coupon text)
language plpgsql
security definer
set search_path = public
as $$
declare
  st    text;
  name  uuid;
  total numeric;
  r     public.gift_card_redemptions%rowtype;
  won   boolean;
  code  text;
begin
  select b.status, b.total_paid, b.attempt_id into st, total, name from public.bookings b where b.id = p_booking for update;
  if st is distinct from 'pending' or exists (select 1 from public.closed_attempts a where a.id = name) then
    return query select case when st = 'paid' then 'already' else 'not_pending' end, null::boolean, null::text;
    return;
  end if;
  select * into r from public.gift_card_redemptions d
   where d.booking_id = p_booking and d.status = 'reserved' for update;
  if not found then
    return query select 'not_held'::text, null::boolean, null::text;
    return;
  end if;
  -- Stripe's least charge is 50 cents, so anything under that is let go.
  if total - r.amount >= 0.50 then
    return query select 'not_covered'::text, null::boolean, null::text;
    return;
  end if;

  update public.bookings b set status = 'paid', paid_at = now() where b.id = p_booking;
  update public.gift_card_redemptions d set status = 'spent', settled_at = now() where d.id = r.id;
  if p_reward is not null then
    update public.user_rewards w
       set status = 'used', used_on_booking_id = p_booking, used_at = now()
     where w.id = p_reward and w.status in ('available', 'reserved')
       and (w.used_on_booking_id is null or w.used_on_booking_id = p_booking);
    won := found;
  end if;
  if p_coupon is not null then
    code := public.coupon_use(p_coupon, p_booking, p_email, p_coupon_amount);
  end if;
  return query select 'paid'::text, won, code;
end;
$$;

revoke all on function public.gift_hold(text, uuid, numeric) from public, anon, authenticated;
revoke all on function public.gift_unmark(uuid) from public, anon, authenticated;
revoke all on function public.gift_release(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gift_settle(uuid, numeric) from public, anon, authenticated;
revoke all on function public.gift_refund(uuid, numeric) from public, anon, authenticated;
revoke all on function public.coupon_use(uuid, uuid, text, numeric) from public, anon, authenticated;
revoke all on function public.gift_pay(uuid, uuid, uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.gift_hold(text, uuid, numeric) to service_role;
grant execute on function public.gift_unmark(uuid) to service_role;
grant execute on function public.gift_release(uuid, uuid) to service_role;
grant execute on function public.gift_settle(uuid, numeric) to service_role;
grant execute on function public.gift_refund(uuid, numeric) to service_role;
grant execute on function public.coupon_use(uuid, uuid, text, numeric) to service_role;
grant execute on function public.gift_pay(uuid, uuid, uuid, text, numeric) to service_role;

-- ── What proves an email went ───────────────────────────────────────────
--
-- Each booking email is marked as sent just before it goes, so that two
-- requests at once never send it twice. A request that stopped between the
-- mark and the send left it marked and never sent, and nothing could tell.
-- The mail service's own number for it is written here once it has the email
-- (lib/email/send), and the job that finishes things takes any mark a few
-- minutes old with no such number for one that never went. Resend drops a
-- repeat of the same email under the same name for 24 hours, so asking twice
-- is never two emails.
create table if not exists public.sent_emails (
  name     text primary key check (char_length(name) between 1 and 200),
  email_id text,
  sent_at  timestamptz not null default now()
);
comment on table public.sent_emails is
  'One row per email that must reach somebody, by its name (lib/email/send dedupe): proof that the mail service took it. Service role only.';
alter table public.sent_emails enable row level security;
revoke all on public.sent_emails from anon, authenticated;
