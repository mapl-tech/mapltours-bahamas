import { describe, test, expect, afterEach } from 'vitest'
import { operatorAlertRecipients, confirmationBcc, driverNotifyEmail, opsBcc } from '../../lib/email/send'

/**
 * Who is told a booking just landed.
 *
 * Our partner runs every ride (at a made-up address below; a ride alert is the
 * default kind, and the tour inbox's routing is in partner-inboxes.spec), so
 * the alert that announces one goes to them beside the operations inbox, at the
 * moment the booking happens.
 *
 * The safety rule is the part worth pinning: with no inbox named, nobody is
 * added, whoever the driver portal lets in. The portal's list is set on a
 * developer's machine and on previews, where nothing may reach the partner.
 */

const OPS = ['contact@mapltoursbahamas.com']

afterEach(() => {
  delete process.env.DRIVER_NOTIFY_EMAIL
  delete process.env.DRIVER_ALLOWED_EMAILS
  delete process.env.OPERATIONS_EMAIL
})

describe('operatorAlertRecipients', () => {
  test('adds the named driver alongside operations', () => {
    process.env.DRIVER_NOTIFY_EMAIL = 'dispatch@ridepartner.example'
    expect(operatorAlertRecipients(OPS)).toEqual([
      'contact@mapltoursbahamas.com',
      'dispatch@ridepartner.example',
    ])
  })

  test('never takes who may open the driver portal for an inbox, even when that is one person', () => {
    process.env.DRIVER_ALLOWED_EMAILS = 'dispatch@ridepartner.example'
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
    expect(driverNotifyEmail()).toBeNull()
    expect(opsBcc('guest@example.com')).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('adds NOBODY when several drivers exist and none is named', () => {
    process.env.DRIVER_ALLOWED_EMAILS = 'dispatch@example.com, second@example.com'
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('an explicit notify address still wins over a multi-driver allowlist', () => {
    process.env.DRIVER_ALLOWED_EMAILS = 'dispatch@example.com, second@example.com'
    process.env.DRIVER_NOTIFY_EMAIL = 'dispatch@example.com'
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com', 'dispatch@example.com'])
  })

  test('never duplicates when the driver is already an operations address', () => {
    process.env.DRIVER_NOTIFY_EMAIL = 'Contact@MaplToursBahamas.com'
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('with no driver configured at all, operations is unchanged', () => {
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('discards anything that is not an address', () => {
    process.env.DRIVER_NOTIFY_EMAIL = 'not-an-email'
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
  })

  // Resend rejects the WHOLE send if any recipient is malformed, so a typo in
  // the driver address would otherwise take the operations alert down with it
  // and a booking would reach nobody at all.
  test.each([
    ['dispatch@gmail', 'no TLD'],
    ['dispatch@', 'no domain'],
    ['@gmail.com', 'no local part'],
    ['dispatch @gmail.com', 'internal space'],
    ['dispatch@gmail..com', 'double dot'],
  ])('a malformed driver address (%s, %s) is dropped without killing the ops alert', (bad) => {
    process.env.DRIVER_NOTIFY_EMAIL = bad
    expect(operatorAlertRecipients(OPS)).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('surrounding whitespace is trimmed rather than treated as malformed', () => {
    process.env.DRIVER_NOTIFY_EMAIL = '  dispatch@ridepartner.example  '
    expect(operatorAlertRecipients(OPS)).toEqual([
      'contact@mapltoursbahamas.com',
      'dispatch@ridepartner.example',
    ])
  })

  test('keeps multiple operations addresses and dedupes case-insensitively', () => {
    process.env.DRIVER_NOTIFY_EMAIL = 'dispatch@example.com'
    expect(operatorAlertRecipients(['A@mapltoursbahamas.com', 'a@mapltoursbahamas.com', 'b@mapltoursbahamas.com']))
      .toEqual(['a@mapltoursbahamas.com', 'b@mapltoursbahamas.com', 'dispatch@example.com'])
  })
})

/**
 * And who does NOT get the guest's confirmation.
 *
 * A driver BCCed on it would hear of every booking twice: once as the alert and
 * once as a blind copy of a letter written for the guest. The owner's rule is
 * that the driver gets the alert and not the confirmation. The day-of mail is a
 * different case and still copies them, because that message is largely their
 * own name, vehicle and number, and they should see what the guest was told.
 */
describe('confirmationBcc', () => {
  test('is operations only, never the driver', () => {
    process.env.OPERATIONS_EMAIL = 'contact@mapltoursbahamas.com'
    process.env.DRIVER_NOTIFY_EMAIL = 'dispatch@ridepartner.example'
    expect(confirmationBcc('guest@example.com')).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('still never BCCs the guest their own copy', () => {
    process.env.OPERATIONS_EMAIL = 'contact@mapltoursbahamas.com, guest@example.com'
    expect(confirmationBcc('guest@example.com')).toEqual(['contact@mapltoursbahamas.com'])
  })

  test('the day-of mail is unaffected and still reaches the driver', () => {
    process.env.OPERATIONS_EMAIL = 'contact@mapltoursbahamas.com'
    process.env.DRIVER_NOTIFY_EMAIL = 'dispatch@ridepartner.example'
    expect(opsBcc('guest@example.com')).toContain('dispatch@ridepartner.example')
  })

  test('falls back to the default inbox when OPERATIONS_EMAIL is unset', () => {
    expect(confirmationBcc('guest@example.com')).toEqual(['contact@mapltoursbahamas.com'])
  })
})
