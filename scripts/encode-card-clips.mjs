#!/usr/bin/env node
/**
 * Writes the desktop card clip of every catalogue video, beside it:
 * <folder>/<id>.mp4 -> <folder>/c/<id>.mp4
 *
 * The tour card (components/ExpCard.tsx) plays this on hover, through
 * lib/experiences cardVideo. A full-size clip stalls on a home connection, and
 * Netlify's edge never stores a file that large when the browser asks for it
 * by Range, so every hover would go to the origin.
 *
 * The card shows a 4:3 centre crop of the clip (object-fit: cover), so that
 * crop is all this keeps: at most 960x720, which a 2x screen draws at about
 * its own size, no faster than 30 fps, the first 10 seconds unless CUT gives
 * a clip its own window, H.264 High at CRF 23 capped at 2.5 Mbps, moov first,
 * one unfragmented file, no audio.
 *
 *   FFMPEG=/path/to/ffmpeg node scripts/encode-card-clips.mjs [--force]
 *
 * Skips a clip whose card file is already newer than its source unless
 * --force. ONLY=<id>[,<id>] limits a run to those clips.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const ffmpeg = process.env.FFMPEG || 'ffmpeg'
const force = process.argv.includes('--force')
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null

// A clip whose card needs its own window instead of the first 10 s, upright:
// start and duration in seconds, and a filter (pre) that runs before the 4:3
// centre crop, for example { start: 2, duration: 5.5 }. By clip name. None now:
// each clip's card was cut with the clip (lib/partner-media.json `edit`).
const CUT = {}

function encode(src, out, { start = 0, duration = 10, pre = '' } = {}) {
  return spawnSync(ffmpeg, [
    '-y', '-v', 'error', ...(start ? ['-ss', String(start)] : []), '-i', src, '-t', String(duration),
    '-vf', `${pre}crop='min(iw,ih*4/3)':'min(ih,iw*3/4)',scale='min(960,iw)':-2:flags=lanczos,setsar=1`,
    '-fpsmax', '30',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '23',
    '-maxrate', '2500k', '-bufsize', '5000k',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '60',
    '-movflags', '+faststart', '-an', out,
  ], { stdio: 'inherit' })
}

// Every clip the catalogue plays (lib/catalogue `video`): its folder, public/media/video or a source's shorts, and its
// name, as lib/experiences CLIP_PATH reads them.
const catalogue = readFileSync(path.join(root, 'lib/catalogue.ts'), 'utf8')
const clips = [...new Map([...catalogue.matchAll(/['"](\/media\/(?:video|partners\/[a-z0-9-]+\/shorts))\/([A-Za-z0-9_-]+)\.mp4['"]/g)]
  .map((m) => [m[0], { dir: path.join(root, 'public', m[1]), id: m[2] }])).values()]
if (!clips.length) {
  console.error('No catalogue videos found in lib/catalogue.ts')
  process.exit(1)
}

let failed = 0
for (const { dir, id } of clips) {
  if (only && !only.has(id)) continue
  mkdirSync(path.join(dir, 'c'), { recursive: true })
  const src = path.join(dir, `${id}.mp4`)
  const out = path.join(dir, 'c', `${id}.mp4`)
  if (!existsSync(src)) {
    console.error(`missing original: ${src}`)
    failed++
    continue
  }
  if (!force && existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) {
    console.log(`skip ${id} (up to date)`)
    continue
  }
  if (encode(src, out, CUT[id]).status !== 0) {
    console.error(`failed: ${id}`)
    failed++
    continue
  }
  const mb = (f) => (statSync(f).size / 1048576).toFixed(2)
  console.log(`${id}: ${mb(src)} MB -> ${mb(out)} MB`)
}
process.exit(failed ? 1 : 0)
