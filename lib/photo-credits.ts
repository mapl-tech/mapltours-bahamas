import media from './partner-media.json'

/**
 * The photographs on this site whose licence asks for their maker to be named (Creative Commons Attribution), and the
 * free ones we name all the same. Read straight from the media record, so a photo added there with its `credit` is on
 * the credits page at once and one taken off is gone from it (app/credits; tests/unit/photo-credits.spec.tsx).
 *
 * Server only in practice: the record is large and no browser needs it.
 */
export interface PhotoCredit {
  /** The photo's title where it was published. */
  title: string
  author: string
  authorUrl: string | null
  /** "CC BY 2.0", "CC0 1.0", "Public domain". */
  licence: string
  licenceUrl: string | null
  /** The page it was published on. */
  source: string
  /** What we did to it, which the licence asks us to say: "Cropped and colour graded". */
  changes: string
}

export interface CreditedPhoto extends PhotoCredit {
  file: string
  width: number
  height: number
  /** One plain line saying what it shows. */
  shows: string
}

interface MediaRecord { file: string; width?: number; height?: number; shows?: string; credit?: PhotoCredit }

const files = (media as { files: MediaRecord[] }).files

/** Every credited photo, by its maker's name, then its own title. */
export const PHOTO_CREDITS: readonly CreditedPhoto[] = files
  .filter((f): f is MediaRecord & { credit: PhotoCredit } => !!f.credit)
  .map((f) => ({ ...f.credit, file: f.file, width: f.width ?? 0, height: f.height ?? 0, shows: f.shows ?? '' }))
  .sort((a, b) => a.author.localeCompare(b.author, 'en') || a.title.localeCompare(b.title, 'en'))

/** The folder a Pixabay file sits in: free to use with no name asked for, thanked in one line. */
export const USES_PIXABAY = files.some((f) => f.file.startsWith('/media/partners/pixabay/') || f.file.startsWith('/media/partners/hero/'))
