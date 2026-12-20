import { BRAND } from './region'
import type { BlogAuthor } from './blog-types'

// One real byline, the brand's own. A byline is a claim about who wrote the piece, so it never names an invented writer.
export const MAPL_AUTHOR: BlogAuthor = { name: BRAND, role: 'Editorial', initials: 'MT' }
