import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HEAD_WHITESPACE_FIX } from '@/lib/head-whitespace-fix'

/**
 * Netlify's free plan writes "\n<!-- This site is hosted on Netlify ... -->" into <head> after the charset tag. The
 * line break is a text node where React expects an element, and every page failed to hydrate (Dec 12 2026, React
 * #418/#423 on the live site, gone when only that line break was removed). The fix runs in <head> before React and
 * removes whitespace-only text nodes there. This runs the script itself on a <head> shaped like Netlify's.
 */
type Node = { nodeType: number; data?: string; tag?: string; nextSibling: Node | null }

function head(nodes: Omit<Node, 'nextSibling'>[]) {
  const list: Node[] = nodes.map((n) => ({ ...n, nextSibling: null }))
  list.forEach((n, i) => { n.nextSibling = list[i + 1] ?? null })
  const h = {
    get firstChild() { return list[0] ?? null },
    removeChild(n: Node) {
      const i = list.indexOf(n)
      list.splice(i, 1)
      if (i > 0) list[i - 1].nextSibling = list[i] ?? null
      return n
    },
    list,
  }
  return h
}

const run = (h: ReturnType<typeof head>) => new Function('document', HEAD_WHITESPACE_FIX)({ head: h })

describe('the head fix for Netlify\'s injected line break', () => {
  test('removes the line break Netlify writes after the charset tag, and nothing else', () => {
    const h = head([
      { nodeType: 1, tag: 'meta charset' },
      { nodeType: 3, data: '\n' },
      { nodeType: 8, data: ' This site is hosted on Netlify. ' },
      { nodeType: 1, tag: 'meta viewport' },
      { nodeType: 3, data: '  \n\t' },
      { nodeType: 1, tag: 'script' },
    ])
    run(h)
    expect(h.list.map((n) => n.tag ?? `#${n.nodeType}`)).toEqual(['meta charset', '#8', 'meta viewport', 'script'])
  })

  test('leaves a head with no injected whitespace exactly as it is, and never touches text that has words', () => {
    const h = head([{ nodeType: 1, tag: 'meta charset' }, { nodeType: 3, data: 'words' }, { nodeType: 1, tag: 'title' }])
    run(h)
    expect(h.list.map((n) => n.tag ?? n.data)).toEqual(['meta charset', 'words', 'title'])
  })

  test('the root layout runs it first in <head>, before anything React hydrates there', () => {
    const layout = readFileSync(join(process.cwd(), 'app/layout.tsx'), 'utf8')
    const headAt = layout.indexOf('<head>')
    const fixAt = layout.indexOf('<script dangerouslySetInnerHTML={{ __html: HEAD_WHITESPACE_FIX }} />')
    expect(headAt).toBeGreaterThan(0)
    expect(fixAt).toBeGreaterThan(headAt)
    expect(layout.slice(headAt, fixAt).replace(/\s/g, '')).toBe('<head>')
  })
})
