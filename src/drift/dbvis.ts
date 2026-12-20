/**
 * Oppslag for databasefunksjoner: hvilken definisjon som gjelder, og hvor i
 * migrasjonene den kommer fra (`npm run db:vis`, supabase/AGENTS.md).
 *
 * Migrasjonene legges bare til, så en funksjon som er endret ti ganger, står i
 * ti filer. Definisjonen som gjelder, hentes derfor fra en database bygd av
 * migrasjonene (`DATABASEFUNKSJONER`), ikke fra teksten: en funksjon kan være
 * endret med `alter function`, ha fått nytt navn, være fjernet sammen med
 * skjemaet sitt eller være skrevet om av en migrasjon som ikke nevner den ved
 * navn. Teksten brukes til historikken: hvilke filer og linjer som har
 * definert, endret, omdøpt eller fjernet funksjonen. Der de to ikke stemmer,
 * sier oppslaget fra (`omskrevet`).
 */
import { cliSetninger } from '../faginnhold/sqlsetninger'

export interface Kilde {
  fil: string
  innhold: string
}

/** En setning i migrasjonene som definerer, endrer, omdøper eller fjerner en funksjon. */
export interface Definisjon {
  /** `skjema.navn`, med små bokstaver. `skjema.*` når hele skjemaet fjernes. */
  funksjon: string
  fil: string
  linje: number
  slag: 'definert' | 'endret' | 'omdopt' | 'fjernet'
  /** Argumentlista slik den står, på én linje; `null` når setningen ikke har noen (gjelder da alle utgavene). */
  argumenter: string | null
  /** Hele setningen for en definisjon, endring eller omdøping; tom for en fjerning. */
  tekst: string
  /** Det nye navnet (`skjema.navn`) for en omdøping eller flytting til et annet skjema. */
  til?: string
}

/** En funksjon slik den står i en database bygd av migrasjonene. */
export interface Databasefunksjon {
  /** `skjema.navn`. */
  funksjon: string
  /** Argumentene som skiller utgavene (`pg_get_function_identity_arguments`). */
  argumenter: string
  /** Antall argumenter slik de skrives i `create function` (inn, ut og variadisk). */
  antall: number
  /** Kroppen (`prosrc`). */
  kropp: string
  /** Hele definisjonen (`pg_get_functiondef`), med egenskapene som gjelder nå. */
  definisjon: string
}

/** Henter alle funksjonene utenom systemets egne som `Databasefunksjon`. */
export const DATABASEFUNKSJONER = `
  select n.nspname || '.' || p.proname as funksjon,
         pg_get_function_identity_arguments(p.oid) as argumenter,
         case when p.proargmodes is null then p.pronargs else (select count(*) from unnest(p.proargmodes) m where m <> 't') end::int as antall,
         p.prosrc as kropp,
         pg_get_functiondef(p.oid) as definisjon
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
  order by 1, 2`

const navn = (n: string) => n.replace(/"/g, '').toLowerCase()

/** Stedet etter blanke tegn og kommentarer fra `fra`. */
function etterKommentarer(tekst: string, fra: number): number {
  let i = fra
  for (;;) {
    while (i < tekst.length && /\s/.test(tekst[i] as string)) i++
    if (tekst.startsWith('--', i)) {
      const slutt = tekst.indexOf('\n', i)
      i = slutt < 0 ? tekst.length : slutt + 1
    } else if (tekst.startsWith('/*', i)) {
      const slutt = tekst.indexOf('*/', i + 2)
      i = slutt < 0 ? tekst.length : slutt + 2
    } else return i
  }
}

/** Stedet rett etter parentesen som lukker den som åpnes ved `start`. */
function etterParentes(tekst: string, start: number): number {
  let dybde = 0
  for (let i = start; i < tekst.length; i++) {
    if (tekst[i] === '(') dybde++
    else if (tekst[i] === ')' && --dybde === 0) return i + 1
  }
  return tekst.length
}

const START = /^(create(?:\s+or\s+replace)?|alter|drop)\s+(function|procedure|routine|schema)\s+(?:if\s+exists\s+)?/i
const NOEN_SETNING = /^[ \t]*(create(?:\s+or\s+replace)?|alter|drop)\s+(function|procedure|routine|schema)\s/im
const NAVN = /^\s*("?[\w$]+"?)(?:\s*\.\s*("?[\w$]+"?))?\s*/

/** Setningene i én setning fra en migrasjon: som regel ingen eller én, flere når `drop` lister flere funksjoner. */
function tolk(setning: string, fil: string, linje: number): Definisjon[] {
  const start = START.exec(setning)
  if (!start) return []
  const slag = /^create/i.test(start[1] as string) ? 'definert' : /^alter/i.test(start[1] as string) ? 'endret' : 'fjernet'
  const felles = { fil, linje }
  let rest = setning.slice(start[0].length)

  if (/^schema$/i.test(start[2] as string)) {
    // Bare fjerningen berører funksjonene; `create schema` og `alter schema … owner` gjør det ikke.
    if (slag !== 'fjernet') return []
    const skjemaer = rest.replace(/\b(cascade|restrict)\b/gi, '').split(',').map((s) => navn(s.trim())).filter(Boolean)
    return skjemaer.map((s) => ({ ...felles, funksjon: `${s}.*`, slag, argumenter: null, tekst: '' }))
  }

  const ut: Definisjon[] = []
  for (;;) {
    const n = NAVN.exec(rest)
    if (!n) return ut
    const funksjon = n[2] ? `${navn(n[1] as string)}.${navn(n[2])}` : `public.${navn(n[1] as string)}`
    rest = rest.slice(n[0].length)
    let argumenter: string | null = null
    if (rest.startsWith('(')) {
      const etter = etterParentes(rest, 0)
      argumenter = rest.slice(1, etter - 1).replace(/\s+/g, ' ').trim()
      rest = rest.slice(etter)
    }
    if (slag === 'fjernet') {
      ut.push({ ...felles, funksjon, slag, argumenter, tekst: '' })
      // `drop function a(int), b(text)`: neste funksjon står etter kommaet.
      const komma = /^\s*,/.exec(rest)
      if (!komma) return ut
      rest = rest.slice(komma[0].length)
      continue
    }
    const tekst = `${setning};`
    if (slag === 'definert') return [{ ...felles, funksjon, slag, argumenter, tekst }]
    const [skjema, bare] = funksjon.split('.') as [string, string]
    const nyttNavn = /^\s*rename\s+to\s+("?[\w$]+"?)/i.exec(rest)
    const nyttSkjema = /^\s*set\s+schema\s+("?[\w$]+"?)/i.exec(rest)
    if (nyttNavn) return [{ ...felles, funksjon, slag: 'omdopt', argumenter, tekst, til: `${skjema}.${navn(nyttNavn[1] as string)}` }]
    if (nyttSkjema) return [{ ...felles, funksjon, slag: 'omdopt', argumenter, tekst, til: `${navn(nyttSkjema[1] as string)}.${bare}` }]
    return [{ ...felles, funksjon, slag, argumenter, tekst }]
  }
}

/**
 * Alt migrasjonene sier om funksjoner, i den rekkefølgen de kjøres. Fila deles
 * i setninger slik Supabase-CLI-en gjør det (`cliSetninger`), så et semikolon i
 * en kommentar, en streng eller en funksjonskropp ikke avslutter setningen.
 * Setninger som bygges og kjøres med `execute`, leses ikke.
 */
export function alleDefinisjoner(filer: readonly Kilde[]): Definisjon[] {
  const ut: Definisjon[] = []
  for (const { fil, innhold } of [...filer].sort((a, b) => a.fil.localeCompare(b.fil))) {
    // De fleste migrasjonene er innhold uten en eneste slik setning; de deles ikke opp.
    if (!NOEN_SETNING.test(innhold)) continue
    let sokFra = 0
    for (const setning of cliSetninger(innhold)) {
      const funnet = innhold.indexOf(setning, sokFra)
      if (funnet >= 0) sokFra = funnet + setning.length
      const kode = etterKommentarer(setning, 0)
      if (!START.test(setning.slice(kode))) continue
      const linje = funnet < 0 ? 1 : innhold.slice(0, funnet + kode).split('\n').length
      ut.push(...tolk(setning.slice(kode), fil, linje))
    }
  }
  return ut
}

/** Om `sok` (med eller uten skjema) er funksjonen `funksjon`. */
const gjelder = (funksjon: string, sok: string) => {
  const s = sok.toLowerCase().replace(/\(.*$/, '')
  return s.includes('.') ? funksjon === s : funksjon.endsWith(`.${s}`)
}

const skjemaTil = (funksjon: string) => funksjon.slice(0, funksjon.indexOf('.'))

/**
 * Historikken til én funksjon, eldst først: definisjoner, endringer, omdøpinger
 * og fjerninger, også under navn den har hatt før, og fjerningen av skjemaet
 * den lå i. Uten skjema i navnet gjelder alle skjemaene.
 */
export function historikk(alle: readonly Definisjon[], sok: string): Definisjon[] {
  const navnene = new Set(alle.flatMap((d) => [d.funksjon, ...(d.til ? [d.til] : [])]).filter((n) => gjelder(n, sok)))
  for (const d of [...alle].reverse()) if (d.til && navnene.has(d.til)) navnene.add(d.funksjon)
  const skjemaer = new Set([...navnene].map((n) => `${skjemaTil(n)}.*`))
  return alle.filter((d) => navnene.has(d.funksjon) || skjemaer.has(d.funksjon))
}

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

/** En utgave som finnes nå etter teksten: definisjonen, og endringene (`alter function`) som er gjort med den siden. */
export interface Utgave {
  /** Navnet nå; et annet enn i `definert` når funksjonen er omdøpt. */
  funksjon: string
  antall: number
  definert: Definisjon
  endret: Definisjon[]
}

/**
 * Utgavene som finnes nå etter teksten i migrasjonene, per funksjon, eldst
 * først. En funksjon kan ha flere utgaver med ulike argumenter; de skilles
 * her på antall argumenter, så en ny definisjon erstatter utgaven med like
 * mange, og en fjerning tar bare den. Databasen er fasiten (`oppslag`).
 */
export function gjeldende(alle: readonly Definisjon[]): Map<string, Utgave[]> {
  const ut = new Map<string, Map<number, Utgave>>()
  const utgaverAv = (funksjon: string) => ut.get(funksjon) ?? ut.set(funksjon, new Map()).get(funksjon)!
  /** Utgavene setningen gjelder: den med like mange argumenter, eller alle når setningen ikke har argumentliste. */
  const berorte = (d: Definisjon) => [...utgaverAv(d.funksjon).values()].filter((u) => d.argumenter === null || u.antall === antallArgumenter(d.argumenter))
  for (const d of alle) {
    if (d.funksjon.endsWith('.*')) {
      for (const funksjon of ut.keys()) if (`${skjemaTil(funksjon)}.*` === d.funksjon) ut.delete(funksjon)
    } else if (d.slag === 'definert') {
      const antall = antallArgumenter(d.argumenter ?? '')
      utgaverAv(d.funksjon).delete(antall)
      utgaverAv(d.funksjon).set(antall, { funksjon: d.funksjon, antall, definert: d, endret: [] })
    } else if (d.slag === 'endret') {
      for (const u of berorte(d)) u.endret.push(d)
    } else {
      for (const u of berorte(d)) {
        utgaverAv(d.funksjon).delete(u.antall)
        if (d.slag === 'omdopt' && d.til) utgaverAv(d.til).set(u.antall, { ...u, funksjon: d.til, endret: [...u.endret, d] })
      }
    }
  }
  return new Map([...ut].flatMap(([funksjon, utgaver]) => (utgaver.size ? [[funksjon, [...utgaver.values()]] as const] : [])))
}

/** Utgavene av funksjonen som finnes nå etter teksten, eldst først; tom når den ikke finnes eller er fjernet. */
export const gjeldendeUtgaver = (alle: readonly Definisjon[], sok: string): Utgave[] =>
  [...gjeldende(alle)].flatMap(([funksjon, utgaver]) => (gjelder(funksjon, sok) ? utgaver : []))

/** Den siste definisjonen i teksten av en funksjon som finnes nå, eller `null`. */
export const sisteDefinisjon = (alle: readonly Definisjon[], sok: string): Definisjon | null => gjeldendeUtgaver(alle, sok).at(-1)?.definert ?? null

/**
 * Kroppen i en `create function`-setning: det som står mellom dollarmerkene
 * eller i apostrofene etter `as`. `null` når setningen ikke har en slik kropp
 * (som `return …` uten `as`).
 */
export function kropp(tekst: string): string | null {
  // Hopp over argumentlista, der standardverdier kan være strenger.
  const apnet = tekst.indexOf('(')
  let i = apnet < 0 ? 0 : etterParentes(tekst, apnet)
  while (i < tekst.length) {
    i = etterKommentarer(tekst, i)
    const merke = /^\$[A-Za-z_\u0080-\uffff]*\$/.exec(tekst.slice(i, i + 80))
    if (merke) {
      const slutt = tekst.indexOf(merke[0], i + merke[0].length)
      return slutt < 0 ? null : tekst.slice(i + merke[0].length, slutt)
    }
    if (tekst[i] === "'") {
      let j = i + 1
      let ut = ''
      while (j < tekst.length) {
        if (tekst[j] === "'" && tekst[j + 1] === "'") {
          ut += "'"
          j += 2
        } else if (tekst[j] === "'") break
        else ut += tekst[j++]
      }
      // En streng før kroppen (som i `set search_path = ''`) er ikke kroppen: den følger etter `as`.
      if (/\bas\s*$/i.test(tekst.slice(0, i))) return ut
      i = j + 1
    } else i++
  }
  return null
}

const likTekst = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n')

/** Svaret for én utgave av en funksjon: databasen først, så det teksten sier om den. */
export interface Oppslag {
  database: Databasefunksjon
  /** Den siste `create function` i migrasjonene for utgaven; `null` når den ikke står der (Supabases egne, eller laget med `execute`). */
  definert: Definisjon | null
  /** `alter function`-setninger etter definisjonen, også omdøpinger. */
  endret: Definisjon[]
  /** Kroppen i databasen er en annen enn i `definert`: en senere migrasjon har skrevet funksjonen om uten å nevne den ved navn. */
  omskrevet: boolean
}

/** Funksjonene i databasen som svarer til `sok`, med det migrasjonsteksten sier om hver utgave. */
export function oppslag(alle: readonly Definisjon[], database: readonly Databasefunksjon[], sok: string): Oppslag[] {
  const etterTeksten = gjeldende(alle)
  return database
    .filter((f) => gjelder(f.funksjon, sok))
    .map((f) => {
      const utgaver = etterTeksten.get(f.funksjon) ?? []
      const iDatabasen = database.filter((x) => x.funksjon === f.funksjon)
      // Samme antall argumenter, eller den eneste utgaven når begge sider har bare én.
      const utgave = utgaver.find((u) => u.antall === f.antall) ?? (utgaver.length === 1 && iDatabasen.length === 1 ? utgaver[0] : undefined)
      const tekstkropp = utgave ? kropp(utgave.definert.tekst) : null
      return {
        database: f,
        definert: utgave?.definert ?? null,
        endret: utgave?.endret ?? [],
        omskrevet: tekstkropp !== null && !likTekst(tekstkropp, f.kropp),
      }
    })
}

/** Funksjonene i databasen som kaller `funksjon` (`skjema.navn`) i kroppen sin. */
export function kallere(database: readonly Databasefunksjon[], funksjon: string): string[] {
  const kall = new RegExp(`(?<![\\w.])${funksjon.toLowerCase().replace(/[.$]/g, '\\$&')}\\s*\\(`, 'i')
  return [...new Set(database.filter((f) => f.funksjon !== funksjon.toLowerCase() && kall.test(f.kropp)).map((f) => f.funksjon))].sort()
}

/** Funksjonene som er definert flere ganger i teksten, de med flest definisjoner først. */
export function flereDefinisjoner(alle: readonly Definisjon[]): { funksjon: string; antall: number; siste: Definisjon }[] {
  const antall = new Map<string, number>()
  for (const d of alle) if (d.slag === 'definert') antall.set(d.funksjon, (antall.get(d.funksjon) ?? 0) + 1)
  return [...gjeldende(alle)]
    .map(([funksjon, utgaver]) => ({ funksjon, antall: antall.get(funksjon) ?? 0, siste: (utgaver.at(-1) as Utgave).definert }))
    .filter((f) => f.antall > 1)
    .sort((a, b) => b.antall - a.antall || a.funksjon.localeCompare(b.funksjon))
}

/**
 * Migrasjonene etter `fil` som henter definisjoner med `pg_get_functiondef` og
 * kjører dem på nytt: de som kan ha skrevet om en funksjon uten å nevne den.
 */
export const omskrivere = (filer: readonly Kilde[], fil: string): string[] =>
  filer.filter((k) => k.fil > fil && /\bpg_get_functiondef\b/i.test(k.innhold)).map((k) => k.fil).sort()
