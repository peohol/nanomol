/**
 * Forløpssimulatoren: verdenen simulatoren kjører i.
 *
 * En ekte testdatabase (alle migrasjonene i PGlite, som `*.db.test.ts`) med et
 * syntetisk fagmiljø som ikke er testmiljø, slik piloten er i produksjonen:
 * hver medarbeider er et medlem med egen konto og egen rolle (lokal
 * administrator, vaktplanansvarlig, kollega), og funksjonene `personal`,
 * `personal-gjentakelser`, `personal-aktiviteter`, `personal-ferie` og
 * `personal-kalenderabonnement` er på. Oppsettet er pilotens (§6.4–6.6):
 * referentordningen, flere statuser per dag og ferieplanleggingen.
 *
 * Klokka er en falsk `Date` (Vitest): PGlite leser tiden fra JavaScript, så
 * `now()` og dermed `personal.i_dag` følger simulatorens klokke. Databasen
 * bygges etter at klokka er stilt, så alt i den er datert av simulatoren.
 *
 * Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S, withMultipleStatuses, withReferentTask } from '@delt/personal/catalog'
import { withVacationPlanning } from '@delt/personal/ferie'
import { vi } from 'vitest'
import { avsluttMedlemskap, opprettMedlem } from '../../hjelp/persongalleri'
import { opprettBruker } from '../../hjelp/testdatabase'
import { byggPersonaldatabase, PILOT, rpcSom, syntetiskFagmiljo, TJENESTEROLLEN, type Personaldatabase } from '../database'

/** Første øyeblikk i et forløp når ikke annet er oppgitt: mandag 4. januar 2027 kl. 08 norsk tid. */
export const START = '2027-01-04T07:00:00.000Z'

/** Aktørene: lokal administrator, to vaktplanansvarlige og kollegene. `eva` og `jon` er også ferieansvarlige. */
export const ADMIN = 'ada'
export const PLANLEGGERE = ['per', 'pia'] as const
export const KOLLEGER = ['kari', 'nina', 'ola', 'siri', 'tor', 'eva', 'jon', 'liv'] as const
export const FERIEANSVARLIGE = ['eva', 'pia'] as const
/** Legges til underveis («nyansatt»). */
export const RESERVER = ['ny1', 'ny2', 'ny3'] as const
export const ALLE = [ADMIN, ...PLANLEGGERE, ...KOLLEGER] as const
export type Navn = (typeof ALLE)[number] | (typeof RESERVER)[number]

const FORNAVN: Record<Navn, string> = {
  ada: 'Ada', per: 'Per', pia: 'Pia', kari: 'Kari', nina: 'Nina', ola: 'Ola', siri: 'Siri', tor: 'Tor', eva: 'Eva', jon: 'Jon', liv: 'Liv', ny1: 'Nora', ny2: 'Nils', ny3: 'Noor',
}
/** Stillingen ved start: annenhver LIS og overlege. */
const STILLING: Record<Navn, 'lis' | 'overlege'> = {
  ada: 'overlege', per: 'overlege', pia: 'lis', kari: 'lis', nina: 'lis', ola: 'overlege', siri: 'lis', tor: 'overlege', eva: 'overlege', jon: 'lis', liv: 'lis', ny1: 'lis', ny2: 'overlege', ny3: 'lis',
}
/** Kvalifikasjonene ved start. `liv` har ingen (nyere LIS), `tor` bare vakt 2, `siri` bare vakt 1. */
const KVALIFIKASJONER: Partial<Record<Navn, string[]>> = {
  ada: [S.duty1, S.duty2, S.referent], per: [S.duty1, S.duty2, S.referent], pia: [S.duty1, S.duty2, S.referent], kari: [S.duty1, S.duty2, S.referent],
  nina: [S.duty1, S.duty2, S.referent], ola: [S.duty1, S.duty2], siri: [S.duty1, S.referent], tor: [S.duty2, S.referent], eva: [S.duty1, S.duty2, S.referent], jon: [S.duty1, S.duty2],
}

/** Funksjonene som bare leser (alt annet er en kommando). */
export const LESEFUNKSJONER: ReadonlySet<string> = new Set([
  'personal_kalender', 'personal_kladd', 'personal_statusserier', 'personal_forlop', 'personal_grunnlag', 'personal_ferie', 'personal_ferie_saker', 'personal_ferie_arkiv',
  'personal_ferie_kalender', 'personal_feriebeskjeder', 'personal_registreringshistorikk', 'personal_endringshistorikk', 'personal_kalenderabonnement_hent', 'personal_aktiviteter', 'personal_aktivitetsserier', 'personal_medlemmer',
])

export type Rpcsvar = { data: unknown; error: { code?: string; message: string; details?: string } | null }

export interface Verden {
  p: Personaldatabase
  /** Fagmiljøet. */
  F: string
  /** Kontoen (bruker-ID) til hver aktør. */
  konto: Record<Navn, string>
  /** Medarbeider-ID per navn (finnes når medarbeideren er lagt til). */
  medarbeider: Map<Navn, string>
  /** Navnet for en medarbeider-ID eller en konto-ID (til sporene, som er uten UUID-er). */
  navn: Map<string, Navn>
  stilling: { lis: string; overlege: string }
  /** Et kall slik appen gjør det (PostgREST): som aktøren. */
  rpc(aktor: Navn, funksjon: string, argumenter: Record<string, unknown>): Promise<Rpcsvar>
  /** Kjører `lag` slik at lesingene går som vanlig, mens kommandoene holdes tilbake; gir kommandoene, klare til å sendes senere. */
  fang(lag: () => Promise<unknown>): Promise<(() => Promise<Rpcsvar>)[]>
  /** Antall kall og samlet tid (ms) per funksjon, til å se hvor tiden går. */
  rpcTid: Record<string, [number, number]>
  /** Som tjenesterollen (serverendepunktene). */
  tjeneste(funksjon: string, argumenter: Record<string, unknown>): Promise<Rpcsvar>
  /** Rett i databasen som superbruker, bare for fasiten og oppsettet. */
  sql<R>(sql: string, parametre?: unknown[]): Promise<R[]>
  /** Simulatorens klokke. */
  naa(): Date
  settKlokke(t: Date): void
  /** Dagens dato i fagmiljøet (Europe/Oslo), regnet uavhengig av databasen. */
  iDag(): string
  /** Legger til et nytt medlem (nyansatt) og gir medarbeider-ID-en. */
  leggTil(navn: Navn): Promise<string | null>
  /** Avslutter medlemskapet (deaktivering). */
  avslutt(navn: Navn): Promise<void>
  lukk(): Promise<void>
}

/** Datoen i Europe/Oslo for et tidspunkt, uavhengig av databasen. */
export function osloDato(t: Date): string {
  const d = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t)
  return d.slice(0, 10)
}

/** Stiller klokka (falsk `Date`); alt databasen gjør etterpå, skjer «da». */
export function stillKlokke(t: Date): void {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(t)
}

/** Pilotens oppsett slik §6.4–6.6 beskriver det, satt sammen av domenets byggeklosser. */
export function pilotregler(stilling: { lis: string; overlege: string }) {
  const regler = withVacationPlanning(withMultipleStatuses(withReferentTask(structuredClone(PILOT))), stilling)
  return { ...regler, periodsBridgeDaysOff: true }
}

/**
 * Gjør tilfeldigheten i databasen (UUID-ene) lik fra forløp til forløp:
 * PGlite henter tilfeldige tall fra `crypto.getRandomValues`, som her fylles
 * fra en fast tallrekke. Uten dette ville rekkefølgen der databasen sorterer
 * på en UUID (og vaktfordelingens siste utvei mellom like kandidater) variert,
 * og et forløp ville ikke kunne spilles av eksakt.
 */
function fastTilfeldighet(): void {
  let a = 0x9e3779b9
  const neste = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) & 0xff
  }
  const fyll = <T extends ArrayBufferView | null>(buffer: T): T => {
    if (buffer) {
      const b = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      for (let i = 0; i < b.length; i++) b[i] = neste()
    }
    return buffer
  }
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(fyll as typeof crypto.getRandomValues)
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
    const h = Array.from(fyll(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}` as ReturnType<typeof crypto.randomUUID>
  })
}

export async function byggVerden(start: string = START): Promise<Verden> {
  stillKlokke(new Date(start))
  fastTilfeldighet()
  const p = await byggPersonaldatabase()
  const medlemmer = Object.fromEntries(ALLE.map((n) => [n, FORNAVN[n]])) as Record<(typeof ALLE)[number], string>
  const f = await syntetiskFagmiljo(p, { nokkel: 'forlopssimulator', navn: 'Fagmiljø F', administrator: ADMIN, medlemmer, planleggere: [...PLANLEGGERE] })
  const F = f.id
  const konto = { ...f.konto } as Record<Navn, string>
  for (const n of RESERVER) konto[n] = await opprettBruker(p.db, { brukernavn: `test.${n}`, fornavn: FORNAVN[n], etternavn: 'Testesen', rolle: 'user' })

  const sql = async <R>(tekst: string, parametre: unknown[] = []) => (await p.somServer((tx) => tx.query<R>(tekst, parametre))).rows
  const stillinger = await sql<{ id: string; navn: string }>(`select id, lower(navn) as navn from public.stillinger where lower(navn) in ('lis', 'overlege')`)
  const stilling = { lis: stillinger.find((s) => s.navn === 'lis')!.id, overlege: stillinger.find((s) => s.navn === 'overlege')!.id }
  for (const n of [...ALLE, ...RESERVER]) await sql(`update public.profiles set stilling_id = $2 where id = $1`, [konto[n], stilling[STILLING[n]]])

  for (const funksjon of ['personal-gjentakelser', 'personal-aktiviteter', 'personal-ferie', 'personal-kalenderabonnement']) {
    await sql(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i revisjonen') on conflict do nothing`, [funksjon, F])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i revisjonen')`, [funksjon, F])
  }
  await p.kall(konto.ada, 'select public.personal_lagre_oppsett($1, $2, $3)', [
    F,
    JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: pilotregler(stilling) }),
    1,
  ])

  const medarbeider = new Map<Navn, string>()
  const navn = new Map<string, Navn>()
  const lesMedarbeidere = async () => {
    const rader = await sql<{ id: string; bruker_id: string }>(`select id, bruker_id from personal.medarbeidere where fagmiljo_id = $1`, [F])
    for (const [n, k] of Object.entries(konto) as [Navn, string][]) {
      navn.set(k, n)
      const m = rader.find((r) => r.bruker_id === k)
      if (m) {
        medarbeider.set(n, m.id)
        navn.set(m.id, n)
      }
    }
  }
  await lesMedarbeidere()

  const rpcTid: Record<string, [number, number]> = {}
  const fangst: { paa: boolean; kall: (() => Promise<Rpcsvar>)[] } = { paa: false, kall: [] }
  const rpc = async (aktor: Navn, funksjon: string, argumenter: Record<string, unknown>): Promise<Rpcsvar> => {
    // Under fangst leses det som vanlig, mens kommandoene holdes tilbake (to som handler på det samme grunnlaget).
    if (fangst.paa && !LESEFUNKSJONER.has(funksjon)) {
      fangst.kall.push(() => rpcSom(p, konto[aktor])(funksjon, argumenter))
      return { data: null, error: null }
    }
    const t0 = performance.now()
    const svar = await rpcSom(p, konto[aktor])(funksjon, argumenter)
    const x = (rpcTid[funksjon] ??= [0, 0])
    x[0] += 1
    x[1] += performance.now() - t0
    return svar
  }
  for (const [n, statuser] of Object.entries(KVALIFIKASJONER) as [Navn, string[]][]) {
    const svar = await rpc(ADMIN, 'personal_sett_kvalifikasjoner', { fagmiljo: F, medarbeider: medarbeider.get(n)!, statuser, forventet_revisjon: 1 })
    if (svar.error) throw new Error(`Oppsettet: kvalifikasjonene til ${n}: ${svar.error.message}`)
  }
  for (const n of FERIEANSVARLIGE) {
    const svar = await rpc(ADMIN, 'personal_sett_ferieansvarlig', { fagmiljo: F, medarbeider: medarbeider.get(n)!, ansvarlig: true })
    if (svar.error) throw new Error(`Oppsettet: ferieansvarlig ${n}: ${svar.error.message}`)
  }

  return {
    p,
    F,
    konto,
    medarbeider,
    navn,
    stilling,
    rpc,
    rpcTid,
    fang: async (lag) => {
      fangst.paa = true
      fangst.kall = []
      try {
        await lag()
      } finally {
        fangst.paa = false
      }
      return fangst.kall
    },
    tjeneste: (funksjon, argumenter) => rpcSom(p, TJENESTEROLLEN)(funksjon, argumenter),
    sql,
    naa: () => new Date(),
    settKlokke: (t) => vi.setSystemTime(t),
    iDag: () => osloDato(new Date()),
    leggTil: async (n) => {
      await opprettMedlem(p.db, konto[n], F, { primaer: true })
      await lesMedarbeidere()
      return medarbeider.get(n) ?? null
    },
    avslutt: (n) => avsluttMedlemskap(p.db, konto[n], F),
    lukk: async () => {
      await p.db.close()
      vi.restoreAllMocks()
    },
  }
}
