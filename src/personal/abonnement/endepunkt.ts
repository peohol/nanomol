/**
 * Kalenderabonnementet som kalenderappene henter (`GET /api/kalender/<fil>.ics`,
 * fila `api/kalender/[fil].js`; #993, docs/personal-kalenderabonnement.md).
 *
 * Svaret skal aldri bli liggende i et delt mellomlager: lenken er personlig,
 * og en erstattet eller avsluttet lenke skal slutte å virke med en gang.
 * Derfor `private, no-cache` (og `no-store` for Vercels CDN), med en `ETag`
 * av innholdet, så en app som spør om det samme igjen, får `304` uten
 * innhold. Ingenting her skriver adressen, nøkkelen eller innholdet til
 * loggen.
 */
import { provekalender } from './provekalender'
import { lagIcs } from './ics'

/** Navnet på prøvekalenderen i adressen: `/api/kalender/prove.ics`. */
export const PROVEFIL = 'prove.ics'

const FELLES_HODER: Record<string, string> = {
  'cache-control': 'private, no-cache',
  'cdn-cache-control': 'no-store',
  'vercel-cdn-cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
}

/** Et kort svar uten kalender. Teksten sier aldri hvorfor en lenke ikke virker, bare at den ikke gjør det. */
export function tekstsvar(status: number, tekst: string, ekstra: Record<string, string> = {}): Response {
  return new Response(tekst, {
    status,
    headers: { ...FELLES_HODER, 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', ...ekstra },
  })
}

async function etag(innhold: string): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(innhold)))
  return `"${Array.from(sum.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}"`
}

/** Om `If-None-Match` nevner denne versjonen (også svak, `W/"…"`, slik noen mellomledd skriver den om). */
function uendret(foresporsel: Request, versjon: string): boolean {
  const hode = foresporsel.headers.get('if-none-match')
  if (!hode) return false
  return hode.split(',').some((v) => {
    const t = v.trim().replace(/^W\//, '')
    return t === '*' || t === versjon
  })
}

/** Kalenderfilen som svar, eller `304` når appen alt har den. */
export async function kalendersvar(foresporsel: Request, ics: string): Promise<Response> {
  const versjon = await etag(ics)
  const hoder = { ...FELLES_HODER, etag: versjon }
  if (uendret(foresporsel, versjon)) return new Response(null, { status: 304, headers: hoder })
  return new Response(foresporsel.method === 'HEAD' ? null : ics, {
    status: 200,
    headers: { ...hoder, 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="nanomol.ics"' },
  })
}

/** Filnavnet, siste ledd i adressen, eller `null` når det ikke er et kalendernavn. */
export function filnavn(foresporsel: Request): string | null {
  const fil = new URL(foresporsel.url).pathname.split('/').pop() ?? ''
  return /^[A-Za-z0-9_-]{1,100}\.ics$/.test(fil) ? fil : null
}

export async function behandleKalender(foresporsel: Request, naa: () => Date = () => new Date()): Promise<Response> {
  if (foresporsel.method !== 'GET' && foresporsel.method !== 'HEAD') return tekstsvar(405, 'Ukjent forespørsel.', { allow: 'GET, HEAD' })
  const fil = filnavn(foresporsel)
  if (fil === PROVEFIL) return kalendersvar(foresporsel, lagIcs(provekalender(naa(), new URL(foresporsel.url).origin)))
  return tekstsvar(404, 'Kalenderen finnes ikke.')
}
