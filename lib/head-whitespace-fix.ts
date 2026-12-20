/**
 * Netlify's free plan writes a line break and an HTML comment ("This site is hosted on Netlify...") into <head>
 * right after the charset tag (found on the live site, Dec 12 2026). The line break is a text node where React
 * expects the next element, so every page failed to hydrate (React #418 and #423, sometimes #329) and was thrown
 * away and drawn again in the browser. Proved by serving the live HTML without that one line break: every page
 * hydrated cleanly. This runs as the head is parsed, before React starts, and removes whitespace-only text nodes
 * from <head>; Netlify's comment and its badge stay. Harmless where nothing is injected (local and paid plans).
 */
export const HEAD_WHITESPACE_FIX =
  '(function(){var h=document.head,n=h&&h.firstChild,x;while(n){x=n.nextSibling;if(n.nodeType===3&&!/\\S/.test(n.data))h.removeChild(n);n=x}})()'
