import { permanentRedirect } from 'next/navigation'

/** /transfers/to on its own names no area: the areas and every hotel are on /transfers. */
export default function TransfersToPage() {
  permanentRedirect('/transfers')
}
