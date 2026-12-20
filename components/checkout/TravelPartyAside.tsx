import { Car, Mail, ShieldCheck, Users } from 'lucide-react'
import { PARTY_GETS } from '@/lib/travel-party'

/**
 * /travel-party's side panel: what each person added gets, shown before the
 * booking number and email are asked for (the value before the ask), and
 * nothing about any booking. The site's dark card (the referral page's
 * .ref-hero surface): ink to bronze, gold-tinted marks, a faint mark in the
 * corner. Beside the card from 1024px, under it on a phone.
 */
const ICONS = { copy: Mail, driver: Car, only: ShieldCheck } as const

export default function TravelPartyAside() {
  return (
    <aside className="tp-aside" aria-labelledby="tp-aside-title">
      <Users className="tp-aside-art" aria-hidden="true" focusable="false" strokeWidth={1.25} />
      <h2 id="tp-aside-title" className="tp-aside-title">{PARTY_GETS.title}</h2>
      <ul className="tp-aside-list">
        {PARTY_GETS.items.map((item) => {
          const Icon = ICONS[item.key]
          return (
            <li key={item.key} className="tp-aside-item">
              <span className="tp-aside-icon" aria-hidden="true"><Icon size={18} strokeWidth={2} /></span>
              <span className="tp-aside-text">
                <span className="tp-aside-head">{item.head}</span>
                <span className="tp-aside-body">{item.body}</span>
              </span>
            </li>
          )
        })}
      </ul>
      <p className="tp-aside-foot">{PARTY_GETS.foot}</p>
    </aside>
  )
}
