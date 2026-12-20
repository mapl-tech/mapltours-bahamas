/**
 * /.well-known/mcp.json: the connector's manifest where a client or crawler that looks for MCP servers by domain
 * expects it (a proposed convention, not yet part of the protocol). The same file the official MCP Registry reads,
 * mcp/server.json: its name, description, icon and the /mcp endpoint. Publishing to the registry is the owner's step
 * (lib/agent/registry-key); this only serves the file.
 */
import server from '@/mcp/server.json'

export const dynamic = 'force-static'

export function GET(): Response {
  return new Response(`${JSON.stringify(server, null, 2)}\n`, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
    },
  })
}
