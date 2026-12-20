/**
 * /.well-known/mcp-registry-auth: the proof the official MCP Registry reads before it lets this domain publish under
 * its name. A 404 until this site has a key of its own (lib/agent/registry-key, which says how to make one).
 */
import { REGISTRY_PUBLIC_KEY, registryProof } from '@/lib/agent/registry-key'

export const dynamic = 'force-static'

export function GET(): Response {
  const proof = registryProof(REGISTRY_PUBLIC_KEY)
  if (!proof) return new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  return new Response(proof, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  })
}
