/**
 * Forløpssimulatoren: simulatoren for lange, tilfeldige og realistiske hendelsesforløp
 * mot personalkalenderens ekte database (alle migrasjonene i PGlite).
 *
 * ## Slik brukes den
 *
 * - **Et forløp er et frø.** `kjorForlop({ fro, antall })` bygger en ny verden
 *   (`verden.ts`), lager og utfører `antall` hendelser med tallrekken frøet
 *   gir, og kontrollerer egenskapene etter hvert steg. Det samme frøet gir det
 *   samme forløpet. Hendelsene er ren JSON uten UUID-er (`typer.ts`).
 * - **Spill av et frø på nytt:**
 *   `FORLOP_FRO=1234 FORLOP_STEG=300 npx vitest run src/__tests__/personal/forlopssimulator.db.test.ts`
 *   (sporet skrives til `spor-<frø>.json`, se `utdata.ts`). Et lagret spor
 *   spilles av med `spillAv(hendelser, { start })`.
 * - **Den raske varianten** (noen få faste frø, under ett minutt) kjører alltid
 *   i `forlopssimulator.db.test.ts`. **Den tunge** styres av
 *   `FORLOP_KORTE=<antall forløp>` (og `FORLOP_LANGE=<antall lange>`,
 *   `FORLOP_STEG`, `FORLOP_FRA=<første frø>`).
 * - **Når en egenskap brytes,** stopper forløpet med egenskapen, steget og
 *   meldingen. `krymp()` (`krymper.ts`) fjerner hendelser til det enkleste
 *   forløpet som fortsatt bryter den samme egenskapen.
 *
 * ## Legge til en hendelse
 *
 * Skriv en `Hendelsestype` (`lag` velger parametrene med tallgeneratoren og
 * bildet av tilstanden; `utfor` leser det appen ville vist og sender én
 * kommando) i en av `hendelser-*.ts`, og før den opp i `HENDELSER` under med
 * en vekt. `utfor` må ikke bruke tilfeldighet og ikke UUID-er fra bildet som
 * ikke er slått opp på nytt: det er det som gjør avspillingen eksakt.
 *
 * ## Legge til en egenskap
 *
 * Se `egenskaper.ts` (bildet rett fra tabellene) og `lesemodeller.ts` (det
 * hver rolle får lese). Fasiten i `fasit.ts` er skrevet etter dokumentene og
 * bruker ikke domenekoden systemet selv bruker.
 */
import { avtrykk, innhold, loggEtter, taBilde, type Bilde } from './bilde'
import { OVERGANG, TILSTAND, type Steginfo } from './egenskaper'
import { pluss } from './fasit'
import { AKTIVITETSHENDELSER } from './hendelser-aktivitet'
import { FERIEHENDELSER } from './hendelser-ferie'
import { HISTORIKKHENDELSER } from './hendelser-historikk'
import { aktivePlanleggere, KALENDERHENDELSER } from './hendelser-kalender'
import { MEDARBEIDERHENDELSER } from './hendelser-medarbeider'
import { PERIODEHENDELSER } from './hendelser-perioder'
import { prng, type Prng } from './prng'
import type { Brudd, Forlopsresultat, Hendelse, Hendelsestype, Kontekst, Steg, Utfall } from './typer'
import { byggVerden, osloDato, START, type Verden } from './verden'

/** Registeret over hendelsestypene. Flere moduler kan føre opp sine med `registrer`. */
export const HENDELSER: Record<string, Hendelsestype> = { ...KALENDERHENDELSER, ...FERIEHENDELSER, ...PERIODEHENDELSER, ...MEDARBEIDERHENDELSER, ...AKTIVITETSHENDELSER, ...HISTORIKKHENDELSER }
export const registrer = (typer: Record<string, Hendelsestype>) => Object.assign(HENDELSER, typer)

/** En egenskap som kontrolleres med lesing som rollene (dyrere, så ikke etter hvert steg). */
export type Lesekontroll = (v: Verden, bilde: Bilde, navn: (id: string) => string, runde: number) => Promise<Brudd[]>
const LESEKONTROLLER: { navn: string; kontroll: Lesekontroll }[] = []
export const registrerLesekontroll = (navn: string, kontroll: Lesekontroll) => {
  if (!LESEKONTROLLER.some((k) => k.navn === navn)) LESEKONTROLLER.push({ navn, kontroll })
}

/** Sekundene mellom to hendelser; ulike tidspunkter gir ulike handlinger i historikken. */
const PAUSE_MS = 73_000

/** «Tiden går»: klokka stilles frem, og jobbene som går hver time (pg_cron), kjøres. */
const tid: Hendelsestype = {
  vekt: 0,
  lag: () => null,
  async utfor(h, k) {
    const til = new Date(h.til as string)
    if (til.getTime() > k.v.naa().getTime()) k.v.settKlokke(til)
    // Jobbene som går hver time i produksjonen (pg_cron): gjentakelsene skrives videre, og aktivitetsstatusene avstemmes.
    await k.v.p.somServer(async (tx) => {
      await tx.query('select personal.utvid_statusserier()')
    })
    await k.v.p.somServer(async (tx) => {
      await tx.query('select personal.avstem_alle_aktivitetsstatuser()')
    })
    return { type: 'ok', ikkeIdempotent: true, notat: `i dag er ${k.v.iDag()}` }
  },
}
HENDELSER.tid = tid

export interface Valg {
  fro: number
  antall: number
  /** Første øyeblikk (ISO). */
  start?: string
  /** Sannsynligheten for at tiden går etter en hendelse. */
  tidssprang?: number
  /** Sannsynligheten for at to handler på det samme grunnlaget. */
  samtidig?: number
  /** Lesekontrollene kjøres hvert n-te steg (og til slutt). */
  lesHver?: number
  /**
   * Bare den avsluttende lesekontrollen, som denne runden (`Brudd.runde`): slik spilles et forløp som brøt en
   * lesekontroll, av når det krympes. Rundene underveis faller bort, så antallet hendelser foran ikke flytter lesingen.
   */
  lesTilSlutt?: number
  /** Bare disse hendelsestypene (ellers alle med vekt). */
  typer?: string[]
  /** Kalles for hvert steg (fremdrift). */
  vedSteg?: (s: Steg) => void
  /** Kalles til slutt, før verdenen lukkes (målinger og ekstra kontroller). */
  vedSlutt?: (v: Verden, bilde: Bilde) => Promise<void>
  /** Sender hver lagret kommando én gang til og krever at den ikke gjør noe (idempotens). */
  gjenta?: boolean
}

interface Kjoring {
  v: Verden
  bilde: Bilde
  steg: Steg[]
  provd: Record<string, number>
  utfall: Forlopsresultat['utfall']
  flereFra: string
  runde: number
  /** Det som er verdt å nevne uten å være et brudd, med antall. */
  observasjoner: Record<string, number>
  /** Hendelsene slik de ble gitt (en samtidig hendelse er én her, men to steg). */
  hendelser: Hendelse[]
}

const tell = (k: Kjoring, egenskap: string) => (k.provd[egenskap] = (k.provd[egenskap] ?? 0) + 1)

/** Utfører én hendelse og kontrollerer egenskapene. Gir bruddet, eller `null`. */
async function steg(k: Kjoring, h: Hendelse, valg: Pick<Valg, 'lesHver' | 'lesTilSlutt' | 'gjenta' | 'vedSteg'>, utforMed?: Hendelsestype['utfor']): Promise<Brudd | null> {
  const { v } = k
  if (h.t === 'samtidig') return samtidig(k, h, valg)
  if (h.t !== 'tid') v.settKlokke(new Date(v.naa().getTime() + PAUSE_MS))
  const type = utforMed ? { utfor: utforMed } : HENDELSER[h.t]
  if (!type) throw new Error(`Ukjent hendelsestype: ${h.t}`)
  const for_ = k.bilde
  const kontekst: Kontekst = { v, bilde: for_ }
  let utfall: Utfall
  const t0 = performance.now()
  try {
    utfall = await type.utfor(h, kontekst)
  } catch (e) {
    utfall = { type: 'avvist', kode: 'UNNTAK', melding: (e as Error).message }
  }
  const t1 = performance.now()
  const etter = await taBilde(v)
  const t2 = performance.now()
  const nr = k.steg.length + 1
  const s: Steg = { nr, hendelse: h, utfall: { type: utfall.type, kode: utfall.kode, melding: utfall.melding, notat: utfall.notat }, kl: v.naa().toISOString(), ms: [Math.round(t1 - t0), Math.round(t2 - t1)] }
  k.steg.push(s)
  const u = (k.utfall[h.t] ??= { ok: 0, avvist: 0, hoppet: 0 })
  u[utfall.type] += 1
  valg.vedSteg?.(s)
  k.bilde = etter

  const navn = (id: string) => v.navn.get(id) ?? id
  const info: Steginfo = { hendelse: h, utfall, aktor: h.hvem ? (v.medarbeider.get(h.hvem) ?? null) : null, logg: await loggEtter(v, for_.loggMaks), navn, flereFra: k.flereFra }

  // E09: en avvist eller hoppet kommando endrer ingenting (hele tilstanden sammenlignes).
  if (utfall.type !== 'ok') {
    tell(k, 'E09 en avvist kommando endrer ingenting')
    if (avtrykk(for_) !== avtrykk(etter)) return { egenskap: 'E09 en avvist kommando endrer ingenting', melding: `${h.t} ble ${utfall.type} (${utfall.kode ?? ''} ${utfall.melding ?? utfall.notat ?? ''}), men tilstanden er endret: ${forskjell(for_, etter)}` }
  }
  for (const [id, egenskap] of Object.entries(TILSTAND)) {
    tell(k, id)
    const brudd = egenskap(etter, info)
    if (brudd.length) return { egenskap: id, melding: brudd.slice(0, 5).join('; ') }
  }
  for (const [id, egenskap] of Object.entries(OVERGANG)) {
    tell(k, id)
    const brudd = egenskap(for_, etter, info)
    if (brudd.length) return { egenskap: id, melding: brudd.slice(0, 5).join('; ') }
  }
  if (utfall.observasjon) k.observasjoner[utfall.observasjon] = (k.observasjoner[utfall.observasjon] ?? 0) + 1
  if (utfall.etterkontroll && utfall.type === 'ok') {
    const id = `E-${h.t} hendelsens egen kontroll`
    tell(k, id)
    const brudd = await utfall.etterkontroll(for_, etter)
    if (brudd.length) return { egenskap: id, melding: brudd.slice(0, 5).join('; ') }
  }

  // E10: den samme kommandoen én gang til (samme revisjoner, samme nøkkel) gjør ingenting.
  if (valg.gjenta !== false && utfall.type === 'ok' && utfall.gjenta && !utfall.ikkeIdempotent) {
    const id = 'E10 den samme kommandoen én gang til gjør ingenting'
    tell(k, id)
    v.settKlokke(new Date(v.naa().getTime() + 2_000))
    const svar = await utfall.gjenta()
    const igjen = await taBilde(v)
    k.bilde = igjen
    if (avtrykk(etter) !== avtrykk(igjen)) {
      // Samme innhold, men nye rader, revisjoner eller loggrader: en observasjon, ikke et brudd (innholdet brukeren ser, er det samme).
      if (innhold(etter, v.navn) === innhold(igjen, v.navn)) {
        const o = `O1 ${h.t} sendt på nytt ga det samme innholdet, men skrev radene på nytt${igjen.loggMaks > etter.loggMaks ? ' og nye rader i endringsloggen' : ''}`
        k.observasjoner[o] = (k.observasjoner[o] ?? 0) + 1
      } else return { egenskap: id, melding: `${h.t} sendt på nytt ${svar.error ? `ble avvist (${svar.error.code})` : 'ble lagret'} og endret tilstanden: ${forskjell(etter, igjen)}` }
    }
  }

  const lesHver = valg.lesHver ?? 10
  if (valg.lesTilSlutt === undefined && lesHver > 0 && nr % lesHver === 0) return lesekontroll(k)
  return null
}

/** Lesekontrollen etter den siste hendelsen: i runden `lesTilSlutt`, ellers den neste når det leses underveis. */
const lesTilSlutt = (k: Kjoring, valg: Pick<Valg, 'lesHver' | 'lesTilSlutt'>): Promise<Brudd | null> =>
  valg.lesTilSlutt !== undefined ? lesekontroll(k, valg.lesTilSlutt) : (valg.lesHver ?? 10) > 0 ? lesekontroll(k) : Promise.resolve(null)

/**
 * To som handler på det samme grunnlaget, etter hverandre: B leser og lager
 * kommandoen sin (holdes tilbake), A handler og lagrer, og så sendes Bs
 * kommando slik den ble laget, med revisjonene B så. Begge kontrolleres som
 * vanlige steg: avviser databasen B, skal ingenting være endret; godtar den
 * B, skal alle egenskapene holde etterpå.
 */
async function samtidig(k: Kjoring, h: Hendelse, valg: Pick<Valg, 'lesHver' | 'lesTilSlutt' | 'gjenta' | 'vedSteg'>): Promise<Brudd | null> {
  const [a, b] = [h.a as Hendelse, h.b as Hendelse]
  const typeB = HENDELSER[b.t]
  if (!typeB) throw new Error(`Ukjent hendelsestype: ${b.t}`)
  k.v.settKlokke(new Date(k.v.naa().getTime() + PAUSE_MS))
  let planlagt: Utfall = { type: 'hoppet' }
  const kall = await k.v.fang(async () => {
    try {
      planlagt = await typeB.utfor(b, { v: k.v, bilde: k.bilde })
    } catch (e) {
      planlagt = { type: 'hoppet', notat: `kastet under planleggingen: ${(e as Error).message.slice(0, 100)}` }
    }
  })
  const bruddA = await steg(k, { ...a, samtidig: 'a' }, valg)
  if (bruddA) return bruddA
  const forste: Utfall = planlagt
  return steg(k, { ...b, samtidig: 'b' }, { ...valg, gjenta: false }, async () => {
    if (!kall.length) return { type: 'hoppet', notat: forste.notat ?? 'ingen kommando' }
    let svar: Awaited<ReturnType<(typeof kall)[number]>> = { data: null, error: null }
    for (const send of kall) {
      svar = await send()
      if (svar.error) break
    }
    const utfall: Utfall = svar.error ? { type: 'avvist', kode: svar.error.code, melding: svar.error.message } : { type: 'ok' }
    return { ...utfall, ferie: forste.ferie, observasjon: `O3 samtidig: den andre kommandoen (${b.t} etter ${a.t}) ble ${svar.error ? 'avvist' : 'lagret'}` }
  })
}

/** Lesekontrollene: det hver rolle får lese, mot bildet. */
async function lesekontroll(k: Kjoring, runde = k.runde + 1): Promise<Brudd | null> {
  k.runde = runde
  const navn = (id: string) => k.v.navn.get(id) ?? id
  for (const { navn: id, kontroll } of LESEKONTROLLER) {
    tell(k, id)
    const brudd = await kontroll(k.v, k.bilde, navn, k.runde)
    // Hver lesekontroll teller også under egenskapene den prøver (ID-en først i navnet på bruddet).
    if (brudd.length) return { ...brudd[0]!, runde }
  }
  return null
}

/** En kort beskrivelse av hva som skiller to bilder (til meldingene). */
export function forskjell(a: Bilde, b: Bilde): string {
  const ut: string[] = []
  for (const felt of Object.keys(a) as (keyof Bilde)[]) {
    const [x, y] = [JSON.stringify(a[felt]), JSON.stringify(b[felt])]
    if (x === y) continue
    if (Array.isArray(a[felt]) && Array.isArray(b[felt])) {
      const [sa, sb] = [new Set((a[felt] as unknown[]).map((r) => JSON.stringify(r))), new Set((b[felt] as unknown[]).map((r) => JSON.stringify(r)))]
      const ut_ = [...sa].filter((r) => !sb.has(r))
      const inn = [...sb].filter((r) => !sa.has(r))
      ut.push(`${felt}: −${ut_.length} +${inn.length}${ut_[0] ? ` (ut: ${ut_[0].slice(0, 300)})` : ''}${inn[0] ? ` (inn: ${inn[0].slice(0, 300)})` : ''}`)
    } else ut.push(`${felt}: ${x?.slice(0, 120)} → ${y?.slice(0, 120)}`)
  }
  return ut.join(' | ') || 'ingen forskjell'
}

async function nyKjoring(start: string): Promise<Kjoring> {
  const v = await byggVerden(start)
  const bilde = await taBilde(v)
  return { v, bilde, steg: [], provd: {}, utfall: {}, flereFra: bilde.iDag, runde: 0, observasjoner: {}, hendelser: [] }
}

function resultat(k: Kjoring, fro: number, brudd: Brudd | null): Forlopsresultat {
  return { fro, steg: k.steg, hendelser: k.hendelser, brudd: brudd ? { ...brudd, steg: k.hendelser.length } : null, provd: k.provd, utfall: k.utfall, sluttbilde: k.bilde, observasjoner: k.observasjoner, navn: Object.fromEntries(k.v.navn), rpcTid: k.v.rpcTid }
}

/** Neste tidssprang: oftest til neste morgen, av og til flere dager eller en uke. */
function sprang(r: Prng, naa: Date): Hendelse {
  const dager = r.vektet([[1, 70], [2, 10], [3, 10], [r.heltall(5, 10), 10]] as const)
  const dato = pluss(osloDato(naa), dager)
  // Kl. 08 norsk tid er 06 eller 07 UTC; minuttene gir litt variasjon uten å krysse midnatt.
  return { t: 'tid', til: `${dato}T07:${String(r.heltall(0, 59)).padStart(2, '0')}:00.000Z` }
}

/** Lager og kjører et forløp fra frøet. */
export async function kjorForlop(valg: Valg): Promise<Forlopsresultat> {
  const r = prng(valg.fro)
  const k = await nyKjoring(valg.start ?? START)
  try {
    const typer = Object.entries(HENDELSER).filter(([navn, t]) => t.vekt > 0 && (!valg.typer || valg.typer.includes(navn)))
    const vekter = typer.map(([navn, t]) => [navn, t.vekt] as const)
    let brudd: Brudd | null = null
    // Hendelser som følger av den forrige (et forslag publiseres oftest med en gang, før kalenderen endres igjen).
    const ko: Hendelse[] = []
    while (k.steg.length < valg.antall && !brudd) {
      let h: Hendelse | null = ko.shift() ?? null
      if (!h && k.steg.length > 0 && r.sjanse(valg.tidssprang ?? 0.1)) h = sprang(r, k.v.naa())
      for (let forsok = 0; !h && forsok < 20; forsok++) h = HENDELSER[r.vektet(vekter)]!.lag(r, { v: k.v, bilde: k.bilde })
      // Av og til handler to på det samme grunnlaget: den samme handlingen fra to (to faner, eller medarbeideren og vaktplanansvarlig), eller to ulike.
      if (h && h.t !== 'tid' && !HENDELSER[h.t]!.direkte && r.sjanse(valg.samtidig ?? 0.06)) {
        let a: Hendelse | null = null
        if (r.sjanse(0.45)) {
          const planleggere = aktivePlanleggere({ v: k.v, bilde: k.bilde })
          a = { ...structuredClone(h), ...(h.m && planleggere.length && r.sjanse(0.5) ? { hvem: r.velg(planleggere) } : {}) }
        }
        for (let forsok = 0; !a && forsok < 20; forsok++) a = HENDELSER[r.vektet(vekter)]!.lag(r, { v: k.v, bilde: k.bilde })
        if (a) h = { t: 'samtidig', a, b: h }
      }
      if (!h) break
      if (h.t === 'forslag' && r.sjanse(0.6)) ko.push({ t: 'publiser', hvem: h.hvem })
      k.hendelser.push(h)
      brudd = await steg(k, h, valg)
    }
    brudd ??= await lesTilSlutt(k, valg)
    await valg.vedSlutt?.(k.v, k.bilde)
    return resultat(k, valg.fro, brudd)
  } finally {
    await k.v.lukk()
  }
}

/** Spiller av hendelsene i rekkefølge i en ny verden. Stopper ved det første bruddet. */
export async function spillAv(hendelser: readonly Hendelse[], valg: Omit<Valg, 'fro' | 'antall'> & { fro?: number } = {}): Promise<Forlopsresultat> {
  const k = await nyKjoring(valg.start ?? START)
  try {
    let brudd: Brudd | null = null
    for (const h of hendelser) {
      k.hendelser.push(h)
      brudd = await steg(k, h, valg)
      if (brudd) break
    }
    brudd ??= await lesTilSlutt(k, valg)
    await valg.vedSlutt?.(k.v, k.bilde)
    return resultat(k, valg.fro ?? 0, brudd)
  } finally {
    await k.v.lukk()
  }
}

/** Oppsummerer et forløp på noen linjer (til rapporten og loggen). */
export function oppsummer(r: Forlopsresultat): string {
  const typer = Object.entries(r.utfall)
    .map(([t, u]) => `${t} ${u.ok}/${u.avvist}/${u.hoppet}`)
    .join(', ')
  return `frø ${r.fro}: ${r.steg.length} steg, ${r.steg[0]?.kl.slice(0, 10)}–${r.steg.at(-1)?.kl.slice(0, 10)}, ${r.sluttbilde.oppforinger.length} registreringer${r.brudd ? `, BRUDD på steg ${r.brudd.steg}: ${r.brudd.egenskap}: ${r.brudd.melding}` : ''} [ok/avvist/hoppet: ${typer}]`
}
