/**
 * base64url (RFC 4648 §5, uten utfylling), for nøkler og chiffer som går
 * mellom nettleseren, Edge-funksjonene og databasen. Bare `btoa`/`atob`, som
 * både nettleseren, Deno og Node har.
 */

/** Bytene WebCrypto og `fetch` tar imot. */
export type Bytes = Uint8Array<ArrayBuffer>

export function tilBase64url(bytes: Bytes): string {
  let binar = ''
  for (const b of bytes) binar += String.fromCharCode(b)
  return btoa(binar).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fraBase64url(kodet: string): Bytes {
  const vanlig = kodet.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  const binar = atob(vanlig + '='.repeat((4 - (vanlig.length % 4)) % 4))
  return Uint8Array.from(binar, (c) => c.charCodeAt(0))
}
