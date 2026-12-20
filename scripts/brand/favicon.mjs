/**
 * The favicon: the Bahamian flag flying from the family's pole (flagpole-source.svg, MAPL Tours Jamaica's), so the
 * three sites read as one family in a row of browser tabs. The flag as the 1973 design has it: three equal bands,
 * aquamarine, gold, aquamarine, and a black equilateral triangle against the pole.
 * Usage: node scripts/brand/favicon.mjs <out.svg>
 */
import fs from 'node:fs'
const src = fs.readFileSync(new URL('./flagpole-source.svg', import.meta.url), 'utf8')
const clip = src.match(/<clipPath id="cloth">[\s\S]*?<\/clipPath>/)[0]
const AQUA = '#00778B', GOLD = '#FFC72C', BLACK = '#000000'
const x0 = 108, x1 = 500, y0 = 118, y1 = 314, H = y1 - y0
const pad = 40 // the cloth's wave rises and falls past the flat field
const apex = x0 + (H + 2 * pad) * (Math.sqrt(3) / 2) * 0.86
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="MAPL Tours Bahamas">
  <!-- The flag of The Bahamas on the MAPL Tours family's pole: ${AQUA}, ${GOLD}, ${BLACK}. Drawn by scripts/brand/favicon.mjs. -->
  <defs>${clip}</defs>
  <rect x="44" y="48" width="64" height="438" rx="32.0" fill="#8A857A"/>
  <circle cx="76.0" cy="48" r="38" fill="#8A857A"/>
  <g clip-path="url(#cloth)">
    <rect x="${x0}" y="${y0 - pad}" width="${x1 - x0}" height="${H + 2 * pad}" fill="${AQUA}"/>
    <rect x="${x0}" y="${(y0 + H / 3).toFixed(1)}" width="${x1 - x0}" height="${(H / 3).toFixed(1)}" fill="${GOLD}"/>
    <path d="M ${x0} ${y0 - pad} L ${apex.toFixed(1)} ${(y0 + y1) / 2} L ${x0} ${y1 + pad} Z" fill="${BLACK}"/>
  </g>
</svg>
`
fs.writeFileSync(process.argv[2], svg)
