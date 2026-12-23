import { Button, Heading, Link, Text } from '@react-email/components'
import { BRAND, SITE_HOST } from '../lib/region'
import { MaplLayout, maplStyles as s, siteUrl, supportEmail } from './_Layout'

export interface WelcomeCodeProps {
  /** The welcome code, as its coupon has it (lib/region WELCOME_CODE). */
  code: string
  /** What it takes off (lib/region WELCOME_PERCENT). */
  percent: number
}

/**
 * The code the welcome popup promises ("Your code comes by email in a minute"), sent once a day at most to an address
 * (lib/welcome-lead-server). Every line is what the coupon is, as the sign-up checks it before sending
 * (lib/welcome-lead welcomeCodeProblem): the percent, on a ride or a tour, once per email address, no end date and no
 * minimum. One email and no list: nothing follows it, and it says so.
 */
export default function WelcomeCode({ code, percent }: WelcomeCodeProps) {
  return (
    <MaplLayout
      title={`Your ${percent}% code for ${BRAND}`}
      preheader={`${code} takes ${percent}% off a private airport ride or a private tour in Nassau. Type it at checkout.`}
    >
      <Text style={s.kicker}>Your welcome code</Text>
      <Heading className="mapl-h1" style={{ ...s.heading, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
        {percent}% off your private ride or tour.
      </Heading>
      <Text className="mapl-body" style={s.body}>
        Here is the code you asked for. Type it in the code box at checkout and it comes off your total before you pay.
      </Text>

      <div style={{ textAlign: 'center', margin: '28px 0 8px' }}>
        <div style={s.codePill}>{code}</div>
      </div>

      <div style={{ ...s.ctaWrap, textAlign: 'center' }}>
        <Button href={`${siteUrl()}/transfers`} className="mapl-cta-block" style={s.cta}>Book an airport ride →</Button>
      </div>
      <Text style={{ ...s.note, textAlign: 'center', margin: '12px 0 0' }}>
        Or see our <Link href={`${siteUrl()}/explore`} style={s.link}>private tours of Nassau</Link>.
      </Text>

      <div style={s.panel}>
        <Heading as="h2" style={s.panelKicker}>How it works</Heading>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          <li className="mapl-body" style={{ ...s.panelBody, margin: '0 0 2px' }}>{percent}% off a private airport ride or a private tour</li>
          <li className="mapl-body" style={{ ...s.panelBody, margin: '0 0 2px' }}>Once per email address</li>
          <li className="mapl-body" style={{ ...s.panelBody, margin: 0 }}>No end date and no minimum</li>
        </ul>
      </div>

      <Text style={s.footnote}>
        You asked for this code on {SITE_HOST}, and this is the only email the request sends. Questions? Email{' '}
        <Link href={`mailto:${supportEmail()}`} style={s.link}>{supportEmail()}</Link>.
      </Text>
    </MaplLayout>
  )
}
