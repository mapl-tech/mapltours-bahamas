/**
 * Telling browser agents to wait for this site's WebMCP tools.
 *
 * The tools are registered about a second after the load event (components/LayoutShell mounts
 * components/WebMcpTools then, to keep their code off the page's first load). An agent that read
 * `document.modelContext.getTools()` the moment a page opened found none (Dec 24 2026, on the live site).
 *
 * Chrome 160 lets a page say its tools are still coming: `document.modelContext.waitForToolsUntil(promise)`.
 * The agent waits until the promise settles, or 10 seconds at most. Chrome's notes (read Dec 24 2026) leave the
 * cutoff for the call undecided: either when <head> finishes parsing or at DOMContentLoaded. A call after the
 * cutoff counts for nothing, and agents read the tools at once. So the call is made by WEBMCP_WAIT_SCRIPT, in
 * <head> as it is parsed (app/layout.tsx). WebMcpTools settles the promise once the tools are registered
 * (markToolsReady).
 *
 * Nothing changes where the method is missing (Chrome 159 and older) or WebMCP is off. Pages that never carry the
 * tools (toolsHiddenOn, the same rule LayoutShell uses) never ask an agent to wait.
 */

/** Exact paths that carry no tools: the login screen. */
const HIDDEN_EXACT = ['/login']
/** Path prefixes that carry no tools: the office, the driver portal and the referral partners' tool. */
const HIDDEN_PREFIXES = ['/admin', '/driver', '/referrals']

/** True where the site offers no WebMCP tools (and no shop): one rule for LayoutShell and the head script. */
export function toolsHiddenOn(pathname: string): boolean {
  return HIDDEN_EXACT.includes(pathname) || HIDDEN_PREFIXES.some((p) => pathname.startsWith(p))
}

/** Where the head script leaves the function that settles its promise. */
export const TOOLS_READY_KEY = '__maplWebMcpReady'

/**
 * Runs in <head> as it is parsed. Where the browser has waitForToolsUntil and the page carries the tools, it hands
 * the browser a promise and leaves its resolver on window for markToolsReady. Never throws.
 */
export const WEBMCP_WAIT_SCRIPT =
  '(function(){try{var m=document.modelContext;if(!m||typeof m.waitForToolsUntil!=="function")return;' +
  `var p=location.pathname,e=${JSON.stringify(HIDDEN_EXACT)},s=${JSON.stringify(HIDDEN_PREFIXES)};` +
  'if(e.indexOf(p)>-1)return;for(var i=0;i<s.length;i++)if(p.indexOf(s[i])===0)return;' +
  `var d;m.waitForToolsUntil(new Promise(function(r){d=r}));window.${TOOLS_READY_KEY}=d}catch(x){}})()`

/** Called once the tools are registered, or once it is clear they will not be: lets waiting agents read them. */
export function markToolsReady(win: Record<string, unknown> = window as unknown as Record<string, unknown>): void {
  try {
    const done = win[TOOLS_READY_KEY]
    if (typeof done === 'function') done()
  } catch {
    // Never let the signal break the page.
  }
}

/** What stands in for the tools when their code cannot be downloaded: nothing. */
function NoTools(): null {
  return null
}

/**
 * Loads the tools' code for LayoutShell's next/dynamic. A download that fails (a phone losing its signal, a deploy
 * replacing the file) means no tools on this page, and agents told to wait are let go at once. Thrown, the failure
 * reached the root's error boundary, and the page the visitor was reading turned into "Something broke on our end"
 * (Dec 24 2026, a production build with the file refused). Since the origin trial (next.config.mjs) every Chrome,
 * 149 to 166, downloads it a second after load, not only agents.
 */
export function toolsOrNothing<M>(load: () => Promise<M>, win?: Record<string, unknown>): Promise<M | { default: typeof NoTools }> {
  return load().catch(() => {
    markToolsReady(win)
    return { default: NoTools }
  })
}
