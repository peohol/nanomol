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
 *
 * En abonnementslenke er `/api/kalender/<nøkkel>.ics`, med en nøkkel på 64
 * heksadesimale tegn. Nøkkelen forlater aldri serveren: databasen får bare
 * SHA-256 av den (`public.personal_kalenderabonnement_hent`, bare
 * tjenesterollen), og kontrollerer lenken, medlemskapet og tilgangen ved hver
 * henting. Alt som ikke er en gyldig lenke, svarer det samme: «finnes ikke».
 */
import { serverklient, type Miljo } from '../../server/tilgang'
import { provekalender } from './provekalender'
import { lagIcs } from './ics'
import { abonnementskalender, lesAbonnementsgrunnlag } from './innhold'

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

/** En hemmelig nøkkel i lenken: 64 heksadesimale tegn (`personal.ny_kalendernokkel`). */
const NOKKEL = /^([0-9a-f]{64})\.ics$/

/** Henter innholdet med SHA-256 av nøkkelen; svaret er databasens, eller en feil. Byttes ut i testene. */
export type Abonnementshenting = (nokkelHash: string) => Promise<{ data: unknown; error: unknown }>

/** Hentingen mot Supabase med tjenesterollen, eller `null` når oppsettet mangler. */
export function supabasehenting(miljo: Miljo): Abonnementshenting | null {
  const k = serverklient(miljo)
  return k ? async (nokkelHash) => await k.rpc('personal_kalenderabonnement_hent', { nokkel_hash: nokkelHash }) : null
}

async function sha256hex(tekst: string): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tekst)))
  return Array.from(sum, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Hvor lenge en app som henter for ofte, bes vente (bremsen gjelder ti minutter). */
const VENT_SEKUNDER = '600'

const FINNES_IKKE = 'Kalenderen finnes ikke.'

export async function behandleKalender(
  foresporsel: Request,
  miljo: Miljo = {},
  naa: () => Date = () => new Date(),
  henting: Abonnementshenting | null = supabasehenting(miljo),
): Promise<Response> {
  if (foresporsel.method !== 'GET' && foresporsel.method !== 'HEAD') return tekstsvar(405, 'Ukjent forespørsel.', { allow: 'GET, HEAD' })
  const fil = filnavn(foresporsel)
  const opphav = new URL(foresporsel.url).origin
  if (fil === PROVEFIL) return kalendersvar(foresporsel, lagIcs(provekalender(naa(), opphav)))
  const nokkel = fil ? NOKKEL.exec(fil)?.[1] : undefined
  if (!nokkel) return tekstsvar(404, FINNES_IKKE)
  if (!henting) return tekstsvar(503, 'Kalenderen er ikke tilgjengelig akkurat nå.', { 'retry-after': VENT_SEKUNDER })
  // Feilen fra databasen nevner aldri nøkkelen; den skrives likevel ikke ut.
  const { data, error } = await henting(await sha256hex(nokkel)).catch(() => ({ data: null, error: true }))
  if (error) return tekstsvar(503, 'Kalenderen er ikke tilgjengelig akkurat nå.', { 'retry-after': VENT_SEKUNDER })
  if (data && typeof data === 'object' && (data as Record<string, unknown>).for_mange === true) {
    return tekstsvar(429, 'Kalenderen er hentet for ofte. Prøv igjen senere.', { 'retry-after': VENT_SEKUNDER })
  }
  const grunnlag = lesAbonnementsgrunnlag(data)
  if (!grunnlag) return tekstsvar(404, FINNES_IKKE)
  return kalendersvar(foresporsel, lagIcs(abonnementskalender(grunnlag, opphav)))
}
