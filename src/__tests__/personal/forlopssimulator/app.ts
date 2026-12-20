/**
 * Forløpssimulatoren: det simulatoren gjør «som appen».
 *
 * Aktøren leser først det appen ville vist (kalenderen, kladden) gjennom de
 * samme lesefunksjonene, og sender så kommandoen med revisjonene derfra.
 * Fordelingen av en vaktplanansvarligs endring mellom kladden og den
 * operative planen er en forenklet utgave av appens (`fordelEndring`): tar
 * simulatoren feil, avviser databasen kommandoen, og det telles som avvist.
 */
import type { Prng } from './prng'
import { BEMANNET, FLERE_GANGER, erArbeidsdag, familie, kanStaSammen, pluss, prioritet } from './fasit'
import { ADMIN, PLANLEGGERE, type Navn, type Rpcsvar, type Verden } from './verden'

/** En registrering slik `personal_kalender` gir den til aktøren. */
export interface Vist {
  id: string
  medarbeider: string
  dato: string
  status: string
  tid?: { start: number; end: number }
  merknad?: string
  laast?: true
  revisjon: number
  fritak?: boolean
  fritak_revisjon?: number
  serie?: string
  aktivitet?: string
  ukvalifisert?: true
}

export interface Vistkladdcelle {
  medarbeider: string
  dato: string
  revisjon: number
  konflikt: boolean
  ny: { status: string; tid?: { start: number; end: number }; merknad?: string } | null
  erstatter: { id: string; revisjon: number; status: string } | null
  erstatter_alle?: { id: string; revisjon: number; status: string }[]
}
export interface Vistkladd {
  kladd: { id: string; fra: string; til: string; revisjon: number; tillatPublisert: boolean; celler: Vistkladdcelle[] } | null
  publisertTil: string | null
  sistePublisering: { id: number } | null
}

/** Har aktøren rollen som redigerer kalenderen (lokal administrator eller vaktplanansvarlig)? */
export const redigerer = (n: Navn): boolean => n === ADMIN || (PLANLEGGERE as readonly string[]).includes(n)

/** Kalenderen slik aktøren ser den (`personal_kalender`), eller feilen. */
export async function visning(v: Verden, aktor: Navn, fra: string, til: string): Promise<Vist[] | Rpcsvar> {
  const svar = await v.rpc(aktor, 'personal_kalender', { fagmiljo: v.F, fra, til })
  if (svar.error) return svar
  return (svar.data as { oppforinger: Vist[] }).oppforinger
}
export const erFeil = (x: unknown): x is Rpcsvar => !Array.isArray(x) && typeof x === 'object' && x !== null && 'error' in x && (x as Rpcsvar).error !== null

/** Kladden slik aktøren ser den, eller `null` når aktøren ikke når den. */
export async function visKladd(v: Verden, aktor: Navn): Promise<Vistkladd | null> {
  const svar = await v.rpc(aktor, 'personal_kladd', { fagmiljo: v.F })
  return svar.error ? null : (svar.data as Vistkladd)
}

/** Registreringene i fast rekkefølge (uavhengig av UUID-ene), så «den n-te» er den samme i hver avspilling. */
export function sortert<T extends { status: string; tid?: { start: number }; merknad?: string; revisjon: number }>(rader: readonly T[]): T[] {
  return [...rader].sort(
    (a, b) =>
      prioritet(a.status) - prioritet(b.status) ||
      a.status.localeCompare(b.status) ||
      (a.tid?.start ?? -1) - (b.tid?.start ?? -1) ||
      (a.merknad ?? '').localeCompare(b.merknad ?? '') ||
      a.revisjon - b.revisjon,
  )
}

/** Registreringene dagen har som ikke kan stå sammen med den nye statusen (må ut først, §6.5). */
export function iVeien<T extends { status: string }>(rader: readonly T[], status: string): T[] {
  return rader.filter((r) => (familie(r.status) === familie(status) ? !FLERE_GANGER.has(familie(status)) : !kanStaSammen(r.status, status)))
}

export const erVakt = (status: string | null | undefined): boolean => !!status && BEMANNET.has(status)

// --- Det tilfeldige, men realistiske innholdet ----------------------------------------------------

const MERKNADER = ['Rom 1', 'Kurs for LIS', 'Etter lunsj', 'Teams', 'Morgenmøtet', 'Kl. 12 · rom 3', 'Bytter med kollega', 'Auditoriet', 'Fagdag']
const TIDER: { start: number; end: number }[] = [
  { start: 480, end: 720 },
  { start: 720, end: 780 },
  { start: 540, end: 630 },
  { start: 840, end: 960 },
  { start: 600, end: 660 },
]

export const tilfeldigMerknad = (r: Prng, p = 0.3): string | undefined => (r.sjanse(p) ? r.velg(MERKNADER) : undefined)
export const tilfeldigTid = (r: Prng, p = 0.2): { start: number; end: number } | undefined => (r.sjanse(p) ? r.velg(TIDER) : undefined)

/** Statusene en kollega typisk setter selv. */
export const EGNE: readonly (readonly [string, number])[] = [
  ['hjemmekontor', 20], ['mote', 12], ['mote-vakt2', 4], ['mote-vakt', 6], ['undervisning', 7], ['undervisning-vakt', 3], ['undervisning-vakt2', 2],
  ['forskning', 8], ['onske-fri', 10], ['ferie', 6], ['borte', 6], ['avspasering', 5], ['opplaering', 4],
]
/** Det en vaktplanansvarlig setter: også vaktene og referenten. */
export const PLANLAGTE: readonly (readonly [string, number])[] = [...EGNE, ['vakt1', 30], ['vakt2', 30], ['referent', 12]]

/**
 * En dato rundt i dag: oftest de nærmeste ukene, av og til langt frem (ferie
 * planlegges måneder i forveien) eller noen dager tilbake. Oftest en arbeidsdag.
 */
export function tilfeldigDato(r: Prng, iDag: string, valg: { fortid?: boolean; langt?: boolean } = {}): string {
  const profil = r.vektet([
    ['naer', 50],
    ['snart', 28],
    ['langt', valg.langt === false ? 0 : 12],
    ['fortid', valg.fortid ? 10 : 0],
  ] as const)
  let d =
    profil === 'naer'
      ? pluss(iDag, r.heltall(0, 14))
      : profil === 'snart'
        ? pluss(iDag, r.heltall(15, 75))
        : profil === 'langt'
          ? pluss(iDag, r.heltall(76, 400))
          : pluss(iDag, -r.heltall(1, 12))
  if (!erArbeidsdag(d) && r.sjanse(0.85)) while (!erArbeidsdag(d)) d = pluss(d, 1)
  return d
}

/** Starten på en typisk ferieperiode etter i dag: sommeren, jula, påska eller en vanlig uke. */
export function tilfeldigFeriestart(r: Prng, iDag: string): string {
  const aar = Number(iDag.slice(0, 4))
  const kandidater: string[] = []
  for (const a of [aar, aar + 1]) {
    for (let u = 0; u < 8; u++) kandidater.push(pluss(`${a}-06-21`, u * 7 + r.heltall(0, 6)))
    kandidater.push(pluss(`${a}-12-20`, r.heltall(0, 8)), pluss(`${a}-12-27`, r.heltall(0, 6)))
    kandidater.push(pluss(`${a}-02-15`, r.heltall(0, 14)), pluss(`${a}-10-01`, r.heltall(0, 10)), pluss(`${a}-03-20`, r.heltall(0, 20)), pluss(`${a}-05-10`, r.heltall(0, 10)))
  }
  const mulige = kandidater.filter((d) => d > iDag && d <= pluss(iDag, 330))
  return mulige.length && r.sjanse(0.8) ? r.velg(mulige) : pluss(iDag, r.heltall(3, 60))
}
