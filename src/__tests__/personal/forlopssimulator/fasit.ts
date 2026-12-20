/**
 * Forløpssimulatoren: den uavhengige fasiten.
 *
 * Reglene her er skrevet av etter dokumentene (docs/personal.md §6.3–6.6 og
 * §7.2, docs/personal-database.md), ikke hentet fra domenekoden systemet
 * bruker (`_delt/personal/*`) eller fra databasens egne funksjoner. Alt er
 * regnet for hånd på nytt: datoer, helligdager, kombinasjonstabellen og hvem
 * som er med i kalenderen en dag.
 */
import type { Bilde, Periode, Rad } from './bilde'

// --- Datoer ---------------------------------------------------------------------------------

const MS = 86_400_000
export const tilTid = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
export const tilDato = (t: number) => new Date(t).toISOString().slice(0, 10)
export const pluss = (d: string, n: number) => tilDato(tilTid(d) + n * MS)
export const mellom = (a: string, b: string) => Math.round((tilTid(b) - tilTid(a)) / MS)
/** 0 = mandag … 6 = søndag. */
export const ukedag = (d: string) => (new Date(tilTid(d)).getUTCDay() + 6) % 7
export const dagene = (fra: string, til: string): string[] => {
  const ut: string[] = []
  for (let d = fra; d <= til; d = pluss(d, 1)) ut.push(d)
  return ut
}

/** Første påskedag (Gauss/Meeus, gregoriansk). */
export function paskedag(aar: number): string {
  const a = aar % 19
  const b = Math.floor(aar / 100)
  const c = aar % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const maaned = Math.floor((h + l - 7 * m + 114) / 31)
  const dag = ((h + l - 7 * m + 114) % 31) + 1
  return `${aar}-${String(maaned).padStart(2, '0')}-${String(dag).padStart(2, '0')}`
}

const helligdagslager = new Map<number, Set<string>>()
/** De norske helligdagene (lov om helligdager og 1. og 17. mai). */
export function helligdager(aar: number): Set<string> {
  let s = helligdagslager.get(aar)
  if (!s) {
    const p = paskedag(aar)
    s = new Set([`${aar}-01-01`, `${aar}-05-01`, `${aar}-05-17`, `${aar}-12-25`, `${aar}-12-26`, pluss(p, -3), pluss(p, -2), p, pluss(p, 1), pluss(p, 39), pluss(p, 49), pluss(p, 50)])
    helligdagslager.set(aar, s)
  }
  return s
}
export const erHelligdag = (d: string) => helligdager(Number(d.slice(0, 4))).has(d)
export const erHelg = (d: string) => ukedag(d) >= 5
/** Arbeidsdag i pilotens arbeidskalender: mandag–fredag, ikke helligdager. */
export const erArbeidsdag = (d: string) => !erHelg(d) && !erHelligdag(d)
export function nesteArbeidsdag(d: string, retning: 1 | -1 = 1): string {
  let x = d
  while (!erArbeidsdag(x)) x = pluss(x, retning)
  return x
}

// --- Statuskatalogen (docs/personal.md §6.3–6.5) ------------------------------------------------

/** Statusene i pilotkatalogen, med svarene på vaktvalget som egne statuser. */
export const STATUSER = [
  'vakt1', 'vakt2', 'referent', 'opplaering', 'hjemmekontor', 'forskning', 'undervisning', 'borte', 'ferie', 'avspasering', 'onske-fri',
  'mote', 'mote-vakt2', 'mote-vakt', 'undervisning-vakt2', 'undervisning-vakt',
] as const
export type Status = (typeof STATUSER)[number]

/** Hovedstatusen: svarene på vaktvalget regnes som samme status (§6.5). */
export function familie(status: string): string {
  if (status.startsWith('mote')) return 'mote'
  if (status.startsWith('undervisning')) return 'undervisning'
  return status
}

/** Statusene som bemannes (vakter og Referent, §6.4–6.5). */
export const BEMANNET = new Set(['vakt1', 'vakt2', 'referent'])
/** Statusene som kan stå flere ganger samme dag (§6.5: «annen Undervisning», «andre Møter»). */
export const FLERE_GANGER = new Set(['mote', 'undervisning'])
/** Statusene som regnes som fysisk til stede (§7.2, B17; katalogen): hovedstatusen avgjør. */
export const TIL_STEDE = new Set(['vakt1', 'vakt2', 'referent', 'opplaering', 'mote'])

/** Tabellen i §6.5, «Reglene for OUS Klinisk farmakologi», skrevet av rad for rad. */
const TABELL: Record<string, string[]> = {
  ferie: [],
  borte: [],
  avspasering: [],
  'onske-fri': [],
  hjemmekontor: ['forskning', 'undervisning', 'mote'],
  forskning: ['hjemmekontor', 'undervisning', 'mote'],
  undervisning: ['hjemmekontor', 'forskning', 'mote', 'opplaering', 'referent', 'vakt1', 'vakt2', 'undervisning'],
  opplaering: ['mote', 'undervisning'],
  mote: ['hjemmekontor', 'forskning', 'undervisning', 'opplaering', 'referent', 'vakt1', 'vakt2', 'mote'],
  referent: ['mote', 'undervisning'],
  vakt1: ['mote', 'undervisning'],
  vakt2: ['mote', 'undervisning'],
}

/** Kan de to statusene stå samme dag hos samme medarbeider? Symmetrisk etter tabellen. */
export function kanStaSammen(a: string, b: string): boolean {
  const fa = familie(a)
  const fb = familie(b)
  return (TABELL[fa]?.includes(fb) ?? false) || (TABELL[fb]?.includes(fa) ?? false)
}

/** Den visuelle prioriteten (§6.5): lavest tall vises først. */
const PRIORITET = ['vakt1', 'vakt2', 'referent', 'ferie', 'borte', 'avspasering', 'onske-fri', 'opplaering', 'hjemmekontor', 'forskning', 'undervisning', 'mote']
export const prioritet = (status: string) => {
  const i = PRIORITET.indexOf(familie(status))
  return i < 0 ? PRIORITET.length : i
}

/** Vaktene et svar på vaktvalget godtar (§6.3, §6.5); `null` for en status uten vaktvalg. */
export function godtarVakter(status: string): string[] | null {
  switch (status) {
    case 'mote':
    case 'undervisning':
      return []
    case 'mote-vakt2':
    case 'undervisning-vakt2':
      return ['vakt2']
    case 'mote-vakt':
    case 'undervisning-vakt':
      return ['vakt1', 'vakt2']
    default:
      return null
  }
}

/** Statusene som krever kvalifikasjon (vaktene; Referent med referentordningen, §6.4). */
export const KREVER_KVALIFIKASJON = new Set(['vakt1', 'vakt2', 'referent'])

// --- Medarbeiderne --------------------------------------------------------------------------------

/** Er medarbeideren med i kalenderen dagen (medlemsperioden, uten vinduet før oppstartsdatoen)? */
export function erMed(perioder: readonly Periode[], m: string, dato: string): boolean {
  return perioder.some((p) => p.m === m && (p.oppstart ?? p.fra) <= dato && p.fra <= dato && (p.til === null || dato <= p.til))
}

// --- Hjelpere over bildet --------------------------------------------------------------------------

export const celle = (m: string, dato: string) => `${m}|${dato}`

export function perCelle(rader: readonly Rad[]): Map<string, Rad[]> {
  const ut = new Map<string, Rad[]>()
  for (const r of rader) {
    const k = celle(r.m, r.dato)
    const l = ut.get(k)
    if (l) l.push(r)
    else ut.set(k, [r])
  }
  return ut
}

/** Dagens hovedstatus: den viktigste registreringen etter prioriteten (§6.5). */
export function hovedstatus(rader: readonly Rad[]): Rad | undefined {
  return [...rader].sort((a, b) => prioritet(a.status) - prioritet(b.status))[0]
}

/** Det andre ser av en registrering (ikke fritaket, ID-ene og revisjonene). */
export const synlig = (r: Pick<Rad, 'status' | 'fra' | 'til' | 'merknad' | 'laast'>) => [r.status, r.fra ?? '', r.til ?? '', r.merknad ?? '', r.laast ? 'L' : ''].join('~')

/** Datoene med feriestatusen per medarbeider. */
export function feriedatoer(b: Bilde): Set<string> {
  return new Set(b.oppforinger.filter((r) => r.status === 'ferie').map((r) => celle(r.m, r.dato)))
}
