/**
 * Proof for the official MCP Registry that this site's domain owns the
 * com.mapltoursbahamas/* server names (HTTP authentication,
 * https://modelcontextprotocol.io/registry/authentication), served at
 * /.well-known/mcp-registry-auth. It is only the PUBLIC half of an Ed25519
 * key, and the private half never enters this repository. A sister site's key
 * proves that site's domain only and is never used here.
 *
 * Null: the connector is not in the registry yet, and that address answers
 * 404. To publish it, once the domain is live (GO-LIVE.md) and on the owner's
 * word:
 *   1. Make this site's own pair. This writes the private half outside the
 *      repository (mode 600, never over an existing one) and prints the public
 *      half (macOS's own openssl has no Ed25519, so it is Node's):
 *        node -e "const c=require('crypto'),f=require('fs'),d=process.env.HOME+'/.config/mapltoursbahamas',k=c.generateKeyPairSync('ed25519');f.mkdirSync(d,{recursive:true,mode:0o700});f.writeFileSync(d+'/mcp-registry-key.pem',k.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});console.log(k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64'))"
 *   2. Put what it printed below and deploy; that address then answers with
 *      one line.
 *   3. In mcp/, with that private key's last 32 DER bytes in hex as
 *      MCP_PRIVATE_KEY: `mcp-publisher login http --domain mapltoursbahamas.com`,
 *      then `mcp-publisher publish`.
 * A new version later: bump mcp/server.json and CONNECTOR_VERSION
 * (lib/agent/connector) together, deploy, then step 3 again.
 */
export const REGISTRY_PUBLIC_KEY: string | null = null

/** The registry's one-line proof for a public key, or null while there is none to prove with. */
export function registryProof(publicKey: string | null): string | null {
  return publicKey ? `v=MCPv1; k=ed25519; p=${publicKey}\n` : null
}
