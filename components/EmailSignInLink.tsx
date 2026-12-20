'use client'

import { emailSignInHref, goToEmailSignIn } from '@/lib/email-sign-in'

/**
 * A link to the site's own email sign-in (or its sign-up form) that comes back to `returnPath`, for the office, the
 * driver portal and the referral page (lib/email-sign-in). Somebody signed in with the wrong account is signed out on
 * the way: /login would send them to their profile instead of the form. Opened in a new tab, or with no script, it is
 * the plain link.
 */
export default function EmailSignInLink({ returnPath, mode = 'login', className, style, children }: {
  returnPath: string
  mode?: 'login' | 'signup'
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}) {
  return (
    <a
      href={emailSignInHref(returnPath, mode)}
      className={className}
      style={style}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        void goToEmailSignIn(returnPath, mode)
      }}
    >
      {children}
    </a>
  )
}
