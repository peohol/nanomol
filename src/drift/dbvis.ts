/**
 * Oppslag i migrasjonene: hvor en databasefunksjon er definert, og hvilken
 * definisjon som gjelder (`npm run db:vis`, supabase/AGENTS.md).
 *
 * Migrasjonene legges bare til, så en funksjon som er endret ti ganger, står i
 * ti filer, og bare den siste gjelder. Her leses filene som tekst, i den
 * rekkefølgen de kjøres; ingen database bygges.
 */

export interface Kilde {
  fil: string
  innhold: string
}

export interface Definisjon {
  /** `skjema.navn`, med små bokstaver. */
  funksjon: string
  fil: string
  linje: number
  slag: 'definert' | 'fjernet'
  /** Argumentlista slik den står, på én linje. */
  argumenter: string
  /** Hele setningen for en definisjon; tom for en fjerning. */
  tekst: string
}

const SETNING = /^[ \t]*(create(?:\s+or\s+replace)?|drop)\s+function\s+(?:if\s+exists\s+)?"?(\w+)"?\."?(\w+)"?\s*\(/gim

/** Stedet rett etter parentesen som lukker den som åpnes ved `start`. */
function etterParentes(tekst: string, start: number): number {
  let dybde = 0
  for (let i = start; i < tekst.length; i++) {
    if (tekst[i] === '(') dybde++
    else if (tekst[i] === ')' && --dybde === 0) return i + 1
  }
  return tekst.length
}

/** Slutten på en definisjon: semikolonet etter kroppen, som står mellom to like dollarmerker eller i apostrofer. */
function sluttPaDefinisjon(tekst: string, fra: number): number {
  const merke = /\$\w*\$/.exec(tekst.slice(fra))
  const semikolon = tekst.indexOf(';', fra)
  if (!merke || (semikolon >= 0 && semikolon < fra + merke.index)) return semikolon < 0 ? tekst.length : semikolon + 1
  const kroppen = fra + merke.index + merke[0].length
  const lukket = tekst.indexOf(merke[0], kroppen)
  const slutt = tekst.indexOf(';', lukket < 0 ? kroppen : lukket)
  return slutt < 0 ? tekst.length : slutt + 1
}

/** Alle definisjoner og fjerninger av funksjoner i filene, i den rekkefølgen de kjøres. */
export function alleDefinisjoner(filer: readonly Kilde[]): Definisjon[] {
  const ut: Definisjon[] = []
  for (const { fil, innhold } of [...filer].sort((a, b) => a.fil.localeCompare(b.fil))) {
    for (const treff of innhold.matchAll(SETNING)) {
      const start = treff.index + treff[0].search(/\S/)
      const etterArgumenter = etterParentes(innhold, treff.index + treff[0].length - 1)
      const definert = !/^drop/i.test(treff[1] as string)
      ut.push({
        funksjon: `${treff[2]}.${treff[3]}`.toLowerCase(),
        fil,
        linje: innhold.slice(0, start).split('\n').length,
        slag: definert ? 'definert' : 'fjernet',
        argumenter: innhold.slice(treff.index + treff[0].length, etterArgumenter - 1).replace(/\s+/g, ' ').trim(),
        tekst: definert ? innhold.slice(start, sluttPaDefinisjon(innhold, etterArgumenter)) : '',
      })
    }
  }
  return ut
}

/** Om `sok` (med eller uten skjema) er funksjonen `funksjon`. */
const gjelder = (funksjon: string, sok: string) => {
  const s = sok.toLowerCase().replace(/\(.*$/, '')
  return s.includes('.') ? funksjon === s : funksjon.endsWith(`.${s}`)
}

/** Historikken til én funksjon, eldst først. Uten skjema i navnet gjelder alle skjemaene. */
export const historikk = (alle: readonly Definisjon[], sok: string) => alle.filter((d) => gjelder(d.funksjon, sok))

/** Antall argumenter i lista: kommaene utenfor parenteser, pluss én. */
function antallArgumenter(argumenter: string): number {
  if (!argumenter.trim()) return 0
  let dybde = 0
  let antall = 1
  for (const tegn of argumenter) {
    if (tegn === '(') dybde++
    else if (tegn === ')') dybde--
    else if (tegn === ',' && dybde === 0) antall++
  }
  return antall
}

/**
 * Utgavene som finnes nå, per funksjon, eldst først. En funksjon kan ha flere
 * utgaver med ulike argumenter; de skilles her på antall argumenter, så en ny
 * definisjon erstatter utgaven med like mange, og en fjerning tar bare den.
 */
export function gjeldende(alle: readonly Definisjon[]): Map<string, Definisjon[]> {
  const ut = new Map<string, Map<number, Definisjon>>()
  for (const d of alle) {
    const utgaver = ut.get(d.funksjon) ?? new Map<number, Definisjon>()
    utgaver.delete(antallArgumenter(d.argumenter))
    if (d.slag === 'definert') utgaver.set(antallArgumenter(d.argumenter), d)
    ut.set(d.funksjon, utgaver)
  }
  return new Map([...ut].flatMap(([navn, utgaver]) => (utgaver.size ? [[navn, [...utgaver.values()]] as const] : [])))
}

/** Utgavene av funksjonen som finnes nå, eldst først; tom når den ikke finnes eller er fjernet. */
export const gjeldendeUtgaver = (alle: readonly Definisjon[], sok: string): Definisjon[] => [...gjeldende(alle)].flatMap(([navn, utgaver]) => (gjelder(navn, sok) ? utgaver : []))

/** Definisjonen som gjelder nå (den nyeste utgaven), eller `null` når funksjonen ikke finnes. */
export const sisteDefinisjon = (alle: readonly Definisjon[], sok: string): Definisjon | null => gjeldendeUtgaver(alle, sok).at(-1) ?? null

/** Funksjonene som kaller `funksjon` (`skjema.navn`) i en gjeldende definisjon. */
export function kallere(alle: readonly Definisjon[], funksjon: string): string[] {
  const kall = new RegExp(`(?<![\\w.])${funksjon.toLowerCase().replace('.', '\\.')}\\s*\\(`, 'i')
  return [...gjeldende(alle)].filter(([navn, utgaver]) => navn !== funksjon.toLowerCase() && utgaver.some((d) => kall.test(d.tekst))).map(([navn]) => navn).sort()
}

/** Funksjonene som er definert flere ganger, de med flest definisjoner først. */
export function flereDefinisjoner(alle: readonly Definisjon[]): { funksjon: string; antall: number; siste: Definisjon }[] {
  const antall = new Map<string, number>()
  for (const d of alle) if (d.slag === 'definert') antall.set(d.funksjon, (antall.get(d.funksjon) ?? 0) + 1)
  return [...gjeldende(alle)]
    .map(([funksjon, utgaver]) => ({ funksjon, antall: antall.get(funksjon) ?? 0, siste: utgaver.at(-1) as Definisjon }))
    .filter((f) => f.antall > 1)
    .sort((a, b) => b.antall - a.antall || a.funksjon.localeCompare(b.funksjon))
}
