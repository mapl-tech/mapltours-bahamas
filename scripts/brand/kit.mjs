/**
 * Draws every brand file the site, its emails and its listings use, from the two generators beside it.
 * Usage: node scripts/brand/kit.mjs   (writes into public/ and app/)
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname)
const here = (f) => new URL(`./${f}`, import.meta.url).pathname
const pub = (f) => path.join(ROOT, 'public', f)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mapl-kit-'))
const draw = (opts, out) => execFileSync('node', [here('logo.mjs'), JSON.stringify(opts), out])
const read = (f) => fs.readFileSync(f, 'utf8')
const box = (svg) => svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number)

draw({}, pub('mapl-logo.svg'))
draw({ mode: 'dark' }, pub('mapl-logo-dark.svg'))
draw({ output: 'icon' }, pub('brand/mapl-icon.svg'))
draw({ output: 'icon', background: 'none' }, pub('brand/mapl-icon-transparent.svg'))
draw({ output: 'avatar' }, path.join(tmp, 'avatar.svg'))
execFileSync('node', [here('favicon.mjs'), path.join(ROOT, 'app/icon.svg')])

const browser = await chromium.launch({ channel: 'chrome' })
async function png(svg, file, w, h, bg = null) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
  await p.setContent(`<html><body style="margin:0;background:${bg || 'transparent'}">${svg.replace(/<svg /, `<svg width="${w}" height="${h}" style="display:block" `)}</body></html>`)
  await p.screenshot({ path: file, omitBackground: !bg, clip: { x: 0, y: 0, width: w, height: h } })
  await p.close()
}
/** The logo inside a canvas of another size, centred. */
const placed = (svg, W, H, w, bg) => {
  const [, , vw, vh] = box(svg); const h = (w * vh) / vw
  const inner = svg.replace(/<svg [^>]*?viewBox="([^"]+)"[^>]*>/, `<svg x="${(W - w) / 2}" y="${(H - h) / 2}" width="${w}" height="${h}" viewBox="$1">`)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">${bg ? `<rect width="${W}" height="${H}" fill="${bg}"/>` : ''}${inner}</svg>`
}
const light = read(pub('mapl-logo.svg')), night = read(pub('mapl-logo-dark.svg')), icon = read(pub('brand/mapl-icon.svg')), bare = read(pub('brand/mapl-icon-transparent.svg')), avatar = read(path.join(tmp, 'avatar.svg')), flag = read(path.join(ROOT, 'app/icon.svg'))
await png(light, pub('mapl-logo-email.png'), 768, 356)
await png(light, pub('mapl-logo-email-plate.png'), 384, 178, '#FFFFFF')
await png(night, pub('brand/mapl-logo-dark-og.png'), 900, 417)
await png(placed(light, 1024, 1024, 760, '#FFFFFF'), pub('brand/mapl-logo-white-1024.png'), 1024, 1024, '#FFFFFF')
await png(icon, pub('brand/mapl-icon-1024.png'), 1024, 1024, '#FFFFFF')
await png(icon, pub('brand/mapl-icon-512.png'), 512, 512, '#FFFFFF')
await png(bare, pub('brand/mapl-icon-1024-transparent.png'), 1024, 1024)
await png(avatar, pub('brand/mapl-avatar-white-1024.png'), 1024, 1024, '#FFFFFF')
await png(avatar, pub('brand/mapl-instagram-1024.png'), 1024, 1024, '#FFFFFF')
fs.mkdirSync(pub('mcp'), { recursive: true })
await png(icon, pub('mcp/icon-512.png'), 512, 512, '#FFFFFF')
await png(flag, path.join(ROOT, 'app/apple-icon.png'), 180, 180, '#FFFFFF')
for (const s of [16, 32, 48]) await png(flag, path.join(tmp, `${s}.png`), s, s)
await browser.close()
execFileSync('python3', ['-c', `
from PIL import Image
import os, sys
d, out = sys.argv[1:3]
imgs = [Image.open(os.path.join(d, '%d.png' % s)).convert('RGBA') for s in (16, 32, 48)]
imgs[2].save(out, sizes=[(16, 16), (32, 32), (48, 48)], append_images=imgs[:2])
for f in sys.argv[3:]:
    im = Image.open(f); (im.convert('RGB') if f.endswith(('plate.png','-512.png','1024.png','apple-icon.png')) and 'transparent' not in f else im).save(f, optimize=True)
`, tmp, path.join(ROOT, 'app/favicon.ico'), ...fs.readdirSync(pub('brand')).filter((f) => f.endsWith('.png')).map((f) => pub(`brand/${f}`)), pub('mapl-logo-email.png'), pub('mapl-logo-email-plate.png'), pub('mcp/icon-512.png'), path.join(ROOT, 'app/apple-icon.png')])
fs.rmSync(tmp, { recursive: true })
console.log('brand kit drawn')
