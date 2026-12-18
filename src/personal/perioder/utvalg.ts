/**
 * Flervalget som logiske statuser (#900, del C av #897): de valgte cellene
 * gruppert etter statusen de er en del av. En periode (forløpet, A sin
 * `useForlop`, med serieperioden og blokken i en periode som gjentas) er én
 * status, ikke en samling dager; en dag uten periode er én status for seg; en
 * tom celle er bare en celle.
 *
 * - **Hel:** alle periodens dager som vises, er valgt (en skjult helg teller
 *   ikke), og hele perioden er hentet og har en slutt. En periode på ubestemt
 *   tid eller utenfor det som er hentet, er aldri hel av en markering.
 * - **Delvis:** bare noen av dagene er valgt. Da fjernes bare de valgte dagene,
 *   med mindre brukeren uttrykkelig velger hele perioden (`hele`). En blokk i
 *   en periode som gjentas er perioden; gjentakelsen utvides aldri til.
 *
 * Operasjonene går gjennom den felles periodeplanen (`Periodeoperasjon`,
 * `flere`), så alt lagres og angres som ett steg. Ren, uten React.
 */
import { addDays, eachDay } from '@delt/personal/dates'
import { flereDager, type Forlop } from '@delt/personal/forlop'
import { blokkenPaa, somPeriode } from '@delt/personal/fravaersperioder'
import type { Enkeltoperasjon, Periodereferanse } from '@delt/personal/periodeplan'
import { cellIndex, cellKey, entryAt, periodeRegler, type Cell } from '@delt/personal/rules'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'

/** Det grupperingen trenger fra kalenderen. */
export interface Utvalgsgrunnlag {
  state: PlannerState
  today: IsoDate
  /** Forløpet for en medarbeider og dag (`useForlop`). */
  forlop: (personId: string, dato: IsoDate, statusId?: string, serie?: string | null) => Omit<Forlop, 'medarbeider'> | undefined
  /** Statusseriene (for serieperiodene og blokkene). */
  serier: readonly Statusserie[]
  /** Er tidsrommet hentet? */
  hentet: (fra: IsoDate, til: IsoDate) => boolean
  /** Vises dagen i rutenettet (ikke en skjult helg)? */
  vises: (dato: IsoDate) => boolean
}

/** En logisk status i utvalget. */
export interface Utvalgsdel {
  nokkel: string
  medarbeider: string
  /** Statusen; uten: tomme celler (bare én celle per del). */
  status?: string
  /** De valgte dagene, sortert. */
  valgte: IsoDate[]
  /** Registreringen på en dag uten periode. */
  entry?: CalendarEntry
  /** Perioden, når statusen gjelder flere dager. */
  periode?: {
    ref: Periodereferanse
    /** Periodens dager med statusen i det som er hentet. */
    dager: IsoDate[]
    /** En blokk i en periode som gjentas. */
    blokk: boolean
    /** Ingen slutt (inntil videre). */
    apen: boolean
  }
  /** Alle dagene som vises, er valgt, og perioden er kjent helt. */
  hel: boolean
}

/** Perioden en registrering er en del av, slik statusboblen ser den: serieperioden (blokken) eller forløpet. */
function periodeFor(g: Utvalgsgrunnlag, idx: ReadonlyMap<string, readonly CalendarEntry[]>, personId: string, dato: IsoDate, e: CalendarEntry): Utvalgsdel['periode'] | undefined {
  const f = g.forlop(personId, dato, e.statusId, e.series ?? null)
  if (!f || !flereDager(f) || f.status !== e.statusId || e.activity) return undefined
  const s = e.series ? g.serier.find((x) => x.id === e.series) : undefined
  const p = s ? somPeriode(s, periodeRegler(g.state), dato) : null
  let ref: Periodereferanse
  let blokk = false
  if (s && p) {
    const b = p.gjentas ? blokkenPaa(p, dato) : undefined
    blokk = !!b
    const til = b?.til ?? p.til
    ref = { medarbeider: personId, status: e.statusId, fra: b?.fra ?? p.fra, ...(til ? { til } : {}), serie: s.id, ...(b ? { blokk: b.fra } : {}) }
  } else if (e.series) {
    // En forekomst i en vanlig gjentakelse (ikke en periode) står for seg.
    return undefined
  } else ref = { medarbeider: personId, status: f.status, fra: f.fra, ...(f.apen ? {} : { til: f.til }) }
  const slutt = ref.til ?? addDays(g.today, 400)
  const dager = eachDay(ref.fra, slutt).filter((d) => {
    // En dag hører til perioden når en av statusene den dagen er periodens (#1028).
    return (idx.get(cellKey(personId, d)) ?? []).some((x) => x.statusId === ref.status && !x.activity && (ref.serie ? x.series === ref.serie : !x.series))
  })
  return { ref, dager, blokk, apen: !ref.til }
}

/** De valgte cellene som logiske statuser, i rekkefølgen de først er valgt. */
export function grupperUtvalg(g: Utvalgsgrunnlag, valgte: readonly Cell[]): Utvalgsdel[] {
  const idx = cellIndex(g.state.entries as CalendarEntry[])
  const deler = new Map<string, Utvalgsdel>()
  for (const c of valgte) {
    // En valgt celle med flere statuser regnes etter hovedstatusen (#1028).
    const e = entryAt(g.state as PlannerState, c.personId, c.date)
    if (!e) {
      deler.set(`tom|${c.personId}|${c.date}`, { nokkel: `tom|${c.personId}|${c.date}`, medarbeider: c.personId, valgte: [c.date], hel: true })
      continue
    }
    // En dag i en periode som alt er funnet, slår seg til den uten å regne perioden på nytt.
    const kjent = !e.activity ? [...deler.values()].find((x) => x.medarbeider === c.personId && x.status === e.statusId && x.periode?.dager.includes(c.date)) : undefined
    if (kjent) {
      kjent.valgte.push(c.date)
      continue
    }
    const p = periodeFor(g, idx, c.personId, c.date, e)
    const nokkel = p ? `periode|${c.personId}|${p.ref.status}|${p.ref.fra}|${p.ref.serie ?? ''}` : `dag|${c.personId}|${c.date}`
    const d = deler.get(nokkel)
    if (d) d.valgte.push(c.date)
    else deler.set(nokkel, { nokkel, medarbeider: c.personId, status: e.statusId, valgte: [c.date], ...(p ? { periode: p } : { entry: e }), hel: !p })
  }
  for (const d of deler.values()) {
    d.valgte.sort()
    const p = d.periode
    if (!p) continue
    const valgt = new Set(d.valgte)
    d.hel = !p.apen && !!p.ref.til && g.hentet(p.ref.fra, p.ref.til) && p.dager.filter(g.vises).every((x) => valgt.has(x))
  }
  return [...deler.values()]
}

/** Antallet logiske statuser i utvalget (en tom celle teller for seg). */
export const antallLogiske = (deler: readonly Utvalgsdel[]): number => deler.length

/**
 * De valgte dagene i en periode som sammenhengende tidsrom: to valgte dager hører sammen når ingen av periodens
 * dager imellom er uvalgt (en tom fridag eller et unntak bryter ikke).
 */
export function valgteTidsrom(d: Utvalgsdel): { fra: IsoDate; til: IsoDate }[] {
  const p = d.periode
  if (!p) return d.valgte.map((x) => ({ fra: x, til: x }))
  const valgt = new Set(d.valgte)
  const ut: { fra: IsoDate; til: IsoDate }[] = []
  let gjeldende: { fra: IsoDate; til: IsoDate } | null = null
  for (const x of [...new Set([...p.dager, ...d.valgte])].sort()) {
    if (valgt.has(x)) {
      if (gjeldende) gjeldende.til = x
      else ut.push((gjeldende = { fra: x, til: x }))
    } else gjeldende = null
  }
  return ut
}

/** Hva som fjernes for en del: hele perioden eller de valgte dagene. */
export type Fjerneomfang = 'valgte' | 'hele'

/**
 * Operasjonene som fjerner delene (tomme celler hoppes over). En periode som
 * lagres som serie, endrer ikke dagene som har vært: de valgte dagene før i
 * dag står (`tidligere`), og hele perioden fjernes fra i dag.
 */
export function fjerneoperasjoner(
  deler: readonly Utvalgsdel[],
  omfang: (d: Utvalgsdel) => Fjerneomfang,
  today: IsoDate,
): { operasjoner: Enkeltoperasjon[]; tidligere: { del: Utvalgsdel; datoer: IsoDate[] }[] } {
  const operasjoner: Enkeltoperasjon[] = []
  const tidligere: { del: Utvalgsdel; datoer: IsoDate[] }[] = []
  for (const d of deler) {
    if (!d.status) continue
    const p = d.periode
    if (!p) {
      // En dag for seg: som en vanlig registrering. En forekomst i en gjentakelse (fra i dag) blir et unntak i
      // serien, så angre gir den tilbake som en del av gjentakelsen.
      const dato = d.valgte[0]!
      const serie = d.entry?.series && dato >= today ? { serie: d.entry.series } : {}
      operasjoner.push({ art: 'fjern', periode: { medarbeider: d.medarbeider, status: d.status, fra: dato, til: dato, ...serie }, fra: dato, til: dato })
      continue
    }
    const serie = !!p.ref.serie
    const fra = serie && p.ref.fra < today ? today : p.ref.fra
    if (d.hel || omfang(d) === 'hele') {
      // En blokk i en periode som gjentas: bare blokken (aldri gjentakelsen).
      operasjoner.push({ art: 'fjern', periode: p.ref, fra, ...(p.blokk && p.ref.til ? { til: p.ref.til } : {}) })
      const gamle = serie ? d.valgte.filter((x) => x < today) : []
      if (gamle.length) tidligere.push({ del: d, datoer: gamle })
      continue
    }
    const gamle: IsoDate[] = []
    for (const t of valgteTidsrom(d)) {
      const a = serie && t.fra < today ? today : t.fra
      if (serie) gamle.push(...d.valgte.filter((x) => x >= t.fra && x < a))
      if (a > t.til) continue
      // Til og med den valgte dagen, også når det er periodens siste: da slutter perioden dagen før.
      operasjoner.push({ art: 'fjern', periode: p.ref, fra: a, til: t.til })
    }
    if (gamle.length) tidligere.push({ del: d, datoer: gamle })
  }
  return { operasjoner, tidligere }
}

/**
 * Operasjonene som gir hver hele, valgte periode en annen status (Sett status, når bare hele perioder er valgt).
 * En blokk i en periode som gjentas er aldri med: en annen status gjelder gjentakelsen (statusboblen), så den
 * valgte blokken får den nye statusen dag for dag, som før, og de andre blokkene står.
 */
export function bytteoperasjoner(deler: readonly Utvalgsdel[], status: string): Enkeltoperasjon[] | null {
  if (!deler.length || deler.some((d) => !d.periode || !d.hel || d.periode.blokk)) return null
  return deler.flatMap((d) =>
    d.status === status ? [] : [{ art: 'kanter' as const, periode: d.periode!.ref, fra: d.periode!.ref.fra, ...(d.periode!.ref.til ? { til: d.periode!.ref.til } : {}), status }],
  )
}
