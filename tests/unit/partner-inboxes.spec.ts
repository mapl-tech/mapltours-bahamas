import { describe, test, expect, beforeEach } from 'vitest'
import { operatorAlertRecipients, tourOperatorEmail } from '@/lib/email/send'

/**
 * Two inboxes, one for rides (DRIVER_NOTIFY_EMAIL) and one for tours (TOUR_OPERATOR_EMAIL). One partner runs both
 * here, so both may name the same address; but a second company could run either, and then a tour guest's name, hotel
 * and phone must never reach the ride inbox, nor a ride guest's the tour inbox. lib/email/send
 * operatorAlertRecipients routes by the booking's kind; its callers are the webhook and lib/email/booking.ts (by
 * booking type), the tour checkout's gift-covered page ('tour'), the hourly paid-but-pending digest ('ops') and the
 * cancellation stand-down (by booking type).
 */

const OPS = ['office@example.com']

beforeEach(() => {
  process.env.DRIVER_NOTIFY_EMAIL = 'rides@partner.example.com'
  process.env.TOUR_OPERATOR_EMAIL = 'tours@partner.example.com'
  delete process.env.DRIVER_ALLOWED_EMAILS
})

describe('who hears about a booking', () => {
  test('a ride: operations and the ride inbox, never the tour inbox', () => {
    expect(operatorAlertRecipients(OPS, 'transfer')).toEqual(['office@example.com', 'rides@partner.example.com'])
    // The default is a ride.
    expect(operatorAlertRecipients(OPS)).toEqual(operatorAlertRecipients(OPS, 'transfer'))
  })

  test('a tour: operations and the tour inbox, never the ride inbox', () => {
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com', 'tours@partner.example.com'])
  })

  test('a tour with no tour inbox set goes to operations alone, still never to the ride inbox', () => {
    delete process.env.TOUR_OPERATOR_EMAIL
    expect(tourOperatorEmail()).toBeNull()
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com'])
  })

  test('a ride with no ride inbox set goes to operations alone: who may open the driver portal is not an inbox', () => {
    // As on a developer's machine and a Netlify preview, where a test ride must never reach the partner.
    delete process.env.DRIVER_NOTIFY_EMAIL
    process.env.DRIVER_ALLOWED_EMAILS = 'driver@partner.example.com'
    expect(operatorAlertRecipients(OPS, 'transfer')).toEqual(['office@example.com'])
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com', 'tours@partner.example.com'])
  })

  test('an alert about our own records (a digest across rides and tours) goes to operations alone', () => {
    expect(operatorAlertRecipients(OPS, 'ops')).toEqual(['office@example.com'])
  })

  test('one partner for both: the same address in both settings gets each kind once', () => {
    process.env.TOUR_OPERATOR_EMAIL = 'rides@partner.example.com'
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com', 'rides@partner.example.com'])
    expect(operatorAlertRecipients(OPS, 'transfer')).toEqual(['office@example.com', 'rides@partner.example.com'])
  })

  test('a malformed tour inbox is ignored, so it can never take the operations alert down with it', () => {
    process.env.TOUR_OPERATOR_EMAIL = 'tours@partner'
    expect(tourOperatorEmail()).toBeNull()
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com'])
    process.env.TOUR_OPERATOR_EMAIL = '  Tours@Partner.Example.com  '
    expect(operatorAlertRecipients(OPS, 'tour')).toEqual(['office@example.com', 'tours@partner.example.com'])
  })
})
