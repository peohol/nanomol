/**
 * Den personlige agendaen (#1007, docs/personal.md §8.8, personal-design.md
 * §3): det som angår den innloggede, sammenstilt fra den operative planen og
 * de felles aktivitetene. Felles for forsidepanelet «Ukens aktiviteter» og
 * fanen «Min plan». Rene funksjoner; hentingen står i `hent.ts`.
 *
 * - **Innholdet:** egne registreringer i den operative planen (vakter og alle
 *   andre statuser, også fravær, aldri kladd: planen hentes uten den), og de
 *   felles aktivitetene som gjelder den innloggede (`gjelder_meg`; en
 *   aktivitet som bare er synlig for alle, er ikke med).
 * - **Ingen dobbeltføring:** en status en aktivitet gir (`activity` på
 *   registreringen, `<rot>:<opprinnelig dato>`), står ikke når den samme
 *   forekomsten står som aktivitet. Bare koblingen avgjør, aldri tittel eller
 *   tid: en egen status og en aktivitet med samme navn står begge, og en
 *   bortvalgt aktivitet gir ingen status å skjule. Det samme gjelder en
 *   egen registrering som overstyrer statusen fra forekomsten (`overrides`)
 *   med den samme statusen, som svaret på vaktvalget for et møte (#1106):
 *   møtet står én gang, som aktiviteten. En overstyring med en annen status
 *   står ved siden av aktiviteten.
 * - **Perioder:** sammenhengende dager med samme status (forløpet,
 *   `@delt/personal/forlop`) står én gang, med slutten som undertekst, på den
 *   første dagen som vises; en periode som alt har begynt og fortsatt gjelder,
 *   står i dag. Det samme for en aktivitet over flere dager. Vakter og
 *   fremhevede oppgaver er dag for dag, og en gjentakende serie er forekomst
 *   for forekomst.
 * - **Overskriften:** for en vakt eller fremhevet oppgave (som Referent)
 *   statustypen, med merknaden dempet under (en vakt kan ha merknaden fra et
 *   møte den erstattet, personal.md §6.3); for andre statuser merknaden når
 *   den finnes, ellers statustypen; for en aktivitet tittelen.
 */
import { flereDager, kortDato, type Forlop } from '@delt/personal/forlop'
import { opplysningstekst, type Periodeopplysninger } from '@delt/personal/perioder'
import { vaktstatuser } from '@delt/personal/kalenderabonnement'
import { addDays, isoWeek, startOfWeek, weekdayIndex } from '@delt/personal/dates'
import { statusFamily } from '@delt/personal/catalog'
import { rulesForDate } from '@delt/personal/rules'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { CalendarEntry, IsoDate, PlannerState, RuleSet, StatusDefinition, TimeRange } from '@delt/personal/types'
import { statusdef } from '../kalender/visning'

/** Et sammenhengende tidsrom, begge dager med. */
export interface Dagspenn {
  fra: IsoDate
  til: IsoDate
}

/** Det som gjelder alle oppføringene i agendaen. */
interface Felles {
  /** Stabil i lista: registreringen, perioden eller forekomsten. */
  id: string
  /** Dagen oppføringen står under. */
  dag: IsoDate
  /** Dagene den gjelder: én dag, eller perioden eller aktiviteten over flere dager. */
  spenn: Dagspenn
  /** Fortsetter uten kjent slutt (en periode på ubestemt tid). */
  apen: boolean
  /** Klokkeslettet, i minutter fra midnatt, eller `null` for hele dagen. */
  tid: TimeRange | null
  overskrift: string
  /** Dempet linje under overskriften: merknaden på en vakt, eller slutten på en periode. */
  undertekst: string | null
}

/** En egen registrering: en vakt (eller fremhevet oppgave), eller en annen status. */
export interface Statuspost extends Felles {
  slag: 'vakt' | 'status'
  status: StatusDefinition
  entry: CalendarEntry
  /** Merknaden når den ikke er overskriften eller underteksten (i detaljene). */
  merknad: string | null
  /** Klokkeslettene i en periode når de ikke er de samme hele perioden (i detaljene). */
  tider: string | null
}

export interface Aktivitetspost extends Felles {
  slag: 'aktivitet'
  forekomst: Aktivitetsforekomst
}

export type Agendapost = Statuspost | Aktivitetspost

/** Forløpet en dag for en medarbeider (`useForlop`), eller ingenting. */
export type Forlopsoppslag = (personId: string, dato: IsoDate, statusId?: string, serie?: string | null) => Omit<Forlop, 'medarbeider'> | undefined

export interface Agendagrunnlag {
  state: PlannerState
  /** Den innloggedes medarbeider, eller `null` (da er bare aktivitetene med). */
  meg: string | null
  today: IsoDate
  /** Forekomstene som er hentet; de som ikke gjelder den innloggede, tas bort her. */
  forekomster: readonly Aktivitetsforekomst[]
  /** Forløpene, også utover det som er hentet; uten dem står hver dag for seg. */
  forlop?: Forlopsoppslag
}

export interface Agendavalg extends Dagspenn {
  /** Bare vakter og fremhevede oppgaver («Bare vakter» i Min plan). */
  bareVakter?: boolean
}

/**
 * Vakter og fremhevede oppgaver: statusene som fordeles (bemannes minst én
 * ukedag) og de fremhevede (som Referent). De står alltid med statustypen som
 * overskrift, står dag for dag, og er det «Bare vakter» og «Neste vakt» gjelder.
 */
export const erVakt = (status: Pick<StatusDefinition, 'id' | 'highlighted'>, rules: Pick<RuleSet, 'statuses' | 'staffing'>): boolean =>
  !!status.highlighted || vaktstatuser(rules).has(status.id)

const tekst = (s: string | undefined | null): string | null => s?.trim() || null

/** «Til og med fredag 18. des.», eller «Inntil videre» for en periode uten slutt. */
export function slutttekst(til: IsoDate, apen: boolean, iDag: IsoDate): string {
  if (apen) return 'Inntil videre'
  return `Til og med ${UKEDAGER[weekdayIndex(til)]} ${kortDato(til, iDag)}`
}

const UKEDAGER = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'] as const

/**
 * Dagen en oppføring over flere dager står under: den første dagen i
 * tidsrommet, men i dag når den alt har begynt og fortsatt gjelder (`anker`).
 */
export function plassering(spenn: Dagspenn, rom: Dagspenn, anker: IsoDate): IsoDate {
  const forste = spenn.fra > rom.fra ? spenn.fra : rom.fra
  return forste < anker && spenn.til >= anker ? anker : forste
}

/**
 * Delen av forløpet rundt `dato` som medarbeideren faktisk har: forløpet går
 * over dagene som er tatt ut av perioden (`unntak`), men agendaen viser dem
 * ikke som en del av den, som kalenderen og abonnementet (#1109, A2V-06). Ved
 * et unntak slutter delen på den siste dagen før med statusen (`har`), så
 * fridagene inntil unntaket ikke regnes med; `har` kjenner bare `rom`.
 */
export function delAvForlop(f: Pick<Forlop, 'fra' | 'til' | 'unntak'>, dato: IsoDate, har: (d: IsoDate) => boolean, rom: Dagspenn): Dagspenn {
  let { fra, til } = f
  for (const u of f.unntak ?? []) {
    if (u < dato && u >= fra) fra = addDays(u, 1)
    if (u > dato && u <= til) til = addDays(u, -1)
  }
  const kjent = (d: IsoDate) => d >= rom.fra && d <= rom.til
  if (fra > f.fra) while (fra < dato && kjent(fra) && !har(fra)) fra = addDays(fra, 1)
  if (til < f.til) while (til > dato && kjent(til) && !har(til)) til = addDays(til, -1)
  return { fra, til }
}

/** Den samme opplysningen hele perioden, eller `null` (da står de daterte i detaljene). */
function heleperioden<T>(x: Periodeopplysninger['merknader' | 'tider'] | undefined, f: Pick<Forlop, 'fra' | 'til' | 'apen'>): T | null {
  if (x?.length !== 1 || x[0]!.spenn.length !== 1) return null
  const s = x[0]!.spenn[0]!
  return s.fra <= f.fra && (f.apen || s.til >= f.til) ? (x[0]!.verdi as T) : null
}

/** Rekkefølgen samme dag: hele dagen først, så etter klokkeslettet; vakter før statuser før aktiviteter. */
const SLAGORDEN: Record<Agendapost['slag'], number> = { vakt: 0, status: 1, aktivitet: 2 }

export function sammenlignPoster(a: Agendapost, b: Agendapost): number {
  return (
    (a.dag < b.dag ? -1 : a.dag > b.dag ? 1 : 0) ||
    Number(a.tid !== null) - Number(b.tid !== null) ||
    (a.tid?.start ?? 0) - (b.tid?.start ?? 0) ||
    SLAGORDEN[a.slag] - SLAGORDEN[b.slag] ||
    a.overskrift.localeCompare(b.overskrift, 'nb') ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

/**
 * Det som angår den innloggede i tidsrommet `fra`–`til`, i rekkefølge. Med
 * `bareVakter` bare vakter og fremhevede oppgaver.
 */
export function agendaposter(g: Agendagrunnlag, v: Agendavalg): Agendapost[] {
  const rom: Dagspenn = { fra: v.fra, til: v.til }
  const anker = g.today >= rom.fra && g.today <= rom.til ? g.today : rom.fra
  const ut: Agendapost[] = []

  // Aktivitetene som står; en status de gir, står da ikke i tillegg.
  const viste = new Map<string, Aktivitetsforekomst>()
  if (!v.bareVakter) {
    for (const f of g.forekomster) {
      if (f.gjelder_meg === false || f.sluttdato < rom.fra || f.dato > rom.til || viste.has(f.id)) continue
      viste.set(f.id, f)
      const spenn = { fra: f.dato, til: f.sluttdato }
      const flere = f.dato < f.sluttdato
      ut.push({
        slag: 'aktivitet',
        id: `a:${f.id}`,
        dag: plassering(spenn, rom, anker),
        spenn,
        apen: false,
        tid: !flere && f.fra !== null && f.til !== null ? { start: f.fra, end: f.til } : null,
        overskrift: f.tittel,
        undertekst: flere ? slutttekst(f.sluttdato, false, g.today) : null,
        forekomst: f,
      })
    }
  }

  if (g.meg) {
    const perioder = new Set<string>()
    const egne = g.state.entries.filter((e) => e.personId === g.meg && e.date >= rom.fra && e.date <= rom.til).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    for (const entry of egne) {
      if (entry.activity && viste.has(entry.activity)) continue
      const rules = rulesForDate(g.state, entry.date, g.today)
      // Den samme statusen som aktiviteten gir, satt av medarbeideren selv (svaret på vaktvalget, ny tid eller merknad).
      // Bare på forekomstens egne dager: er den flyttet til en annen dag, står registreringen igjen som en vanlig egen status.
      const forekomst = entry.overrides ? viste.get(entry.overrides) : undefined
      const overstyrt = forekomst && forekomst.dato <= entry.date && entry.date <= forekomst.sluttdato ? forekomst.status : undefined
      if (overstyrt && statusFamily(rules, overstyrt) === statusFamily(rules, entry.statusId)) continue
      const status = statusdef(g.state, rules, entry.statusId)
      if (!status) continue
      const vakt = erVakt(status, rules)
      if (v.bareVakter && !vakt) continue
      const merknad = tekst(entry.note)
      if (vakt) {
        ut.push({ slag: 'vakt', id: `s:${entry.id}`, dag: entry.date, spenn: { fra: entry.date, til: entry.date }, apen: false, tid: entry.time ?? null, overskrift: status.name, undertekst: merknad, status, entry, merknad: null, tider: null })
        continue
      }
      const hele = g.forlop?.(g.meg, entry.date, entry.statusId, entry.series ?? null)
      // Perioden slik den står i kalenderen: uten dagene som er tatt ut av den (A2V-06).
      const harStatusen = (d: IsoDate) => egne.some((e) => e.date === d && e.statusId === entry.statusId)
      const del = hele && hele.status === entry.statusId && hele.fra <= entry.date && hele.til >= entry.date ? delAvForlop(hele, entry.date, harStatusen, rom) : null
      const f = hele && del ? { ...hele, ...del, apen: hele.apen && del.til === hele.til } : null
      if (f && flereDager(f)) {
        // Med serien: to perioder av en status som kan gjentas (to møteserier), kan begynne samme dag (#1028).
        const nokkel = `${f.status}|${f.fra}|${entry.series ?? ''}`
        if (perioder.has(nokkel)) continue
        perioder.add(nokkel)
        const spenn = { fra: f.fra, til: f.til }
        const apen = !!f.apen
        const felles = heleperioden<string>(f.opplysninger?.merknader, f)
        const tid = heleperioden<TimeRange>(f.opplysninger?.tider, f)
        const daterte = f.opplysninger ? opplysningstekst(f.opplysninger, { fra: f.fra, ...(apen ? {} : { til: f.til }) }, g.today) : { merknad: null, tid: null }
        ut.push({
          slag: 'status',
          id: `p:${nokkel}`,
          dag: plassering(spenn, rom, anker),
          spenn,
          apen,
          tid,
          overskrift: felles ?? status.name,
          undertekst: slutttekst(f.til, apen, g.today),
          status,
          entry,
          merknad: felles ? null : daterte.merknad,
          tider: tid ? null : daterte.tid,
        })
        continue
      }
      ut.push({ slag: 'status', id: `s:${entry.id}`, dag: entry.date, spenn: { fra: entry.date, til: entry.date }, apen: false, tid: entry.time ?? null, overskrift: merknad ?? status.name, undertekst: null, status, entry, merknad: null, tider: null })
    }
  }
  return ut.sort(sammenlignPoster)
}

/** Egne registreringer (vakter og statuser) går foran aktivitetene når en dag begrenses. */
export const erEgen = (p: Agendapost): p is Statuspost => p.slag !== 'aktivitet'

export interface Agendadag {
  dag: IsoDate
  poster: Agendapost[]
}

/** Oppføringene dag for dag, i rekkefølge; bare dager med noe. */
export function perDag(poster: readonly Agendapost[]): Agendadag[] {
  const m = new Map<IsoDate, Agendapost[]>()
  for (const p of [...poster].sort(sammenlignPoster)) m.set(p.dag, [...(m.get(p.dag) ?? []), p])
  return [...m.entries()].map(([dag, poster]) => ({ dag, poster }))
}

export interface Agendauke {
  /** Mandagen. */
  uke: IsoDate
  dager: Agendadag[]
}

/** Dagene uke for uke (mandag til søndag). */
export function perUke(dager: readonly Agendadag[]): Agendauke[] {
  const m = new Map<IsoDate, Agendadag[]>()
  for (const d of dager) {
    const uke = startOfWeek(d.dag)
    m.set(uke, [...(m.get(uke) ?? []), d])
  }
  return [...m.entries()].map(([uke, dager]) => ({ uke, dager }))
}

/** Uka `uke` er i: mandag til søndag. */
export const ukespenn = (dag: IsoDate): Dagspenn => {
  const fra = startOfWeek(dag)
  return { fra, til: addDays(fra, 6) }
}

/** «Uke 51 · 14.–20. des.», med året der det ikke er det samme som i dag. */
export function uketittel(uke: Dagspenn, iDag: IsoDate): string {
  return `Uke ${isoWeek(uke.fra)} · ${datospennKort(uke.fra, uke.til, iDag)}`
}

/** «14.–20. des.», «28. des.–3. jan. 2027» (året bare der det ikke er i dag sitt). */
function datospennKort(fra: IsoDate, til: IsoDate, iDag: IsoDate): string {
  if (fra.slice(0, 7) === til.slice(0, 7)) return `${Number(fra.slice(8, 10))}.–${kortDato(til, iDag)}`
  const forste = fra.slice(0, 4) === til.slice(0, 4) ? kortDato(fra, til) : kortDato(fra, iDag)
  return `${forste}–${kortDato(til, iDag)}`
}

// --- Forsidepanelet: begrensningen per dag --------------------------------------------------

/** Så mange oppføringer står for en dag før resten foldes bort (ikke i dag). */
export const MAKS_PER_DAG = 3
/** Så mange står for en sammenfoldet dag, foran «Vis N til» (egne registreringer står uansett). */
export const VIST_SAMMENFOLDET = 2

/**
 * Oppføringene som står for en sammenfoldet dag: alle når de er høyst
 * {@link MAKS_PER_DAG}, ellers egne registreringer (alle, de foldes aldri
 * bort) og de første aktivitetene til det er {@link VIST_SAMMENFOLDET}, i
 * den samme rekkefølgen. `skjult` er hvor mange som står bak «Vis N til».
 */
export function sammenfoldet(poster: readonly Agendapost[]): { synlige: Agendapost[]; skjult: number } {
  if (poster.length <= MAKS_PER_DAG) return { synlige: [...poster], skjult: 0 }
  const plass = Math.max(0, VIST_SAMMENFOLDET - poster.filter(erEgen).length)
  const med = new Set(poster.filter((p) => !erEgen(p)).slice(0, plass))
  const synlige = poster.filter((p) => erEgen(p) || med.has(p))
  return { synlige, skjult: poster.length - synlige.length }
}

/** Uka slik panelet viser den. */
export interface Ukeagenda {
  /** Dagene før i dag denne uka, med noe, under «Tidligere i uken». Tom i en annen uke. */
  tidligere: Agendadag[]
  /** I dag (alltid, også tom, i denne uka) og dagene etter med noe; i en annen uke alle dagene med noe. */
  dager: Agendadag[]
}

/** Uka `uke` fra oppføringene: med i dag i uka foldes dagene før sammen, og i dag står alltid. */
export function ukeagenda(poster: readonly Agendapost[], uke: Dagspenn, iDag: IsoDate): Ukeagenda {
  const dager = perDag(poster.filter((p) => p.dag >= uke.fra && p.dag <= uke.til))
  if (iDag < uke.fra || iDag > uke.til) return { tidligere: [], dager }
  const iDagen = dager.find((d) => d.dag === iDag) ?? { dag: iDag, poster: [] }
  return {
    tidligere: dager.filter((d) => d.dag < iDag),
    dager: [iDagen, ...dager.filter((d) => d.dag > iDag)],
  }
}

/**
 * Den neste egne vakten (eller fremhevede oppgaven) etter `etter`, når det
 * ikke er noen fra i dag til og med `etter`: det «Neste vakt» viser i denne
 * uka. `null` ellers, og når ingen er kjent i planen som er hentet.
 */
export function nesteVakt(state: PlannerState, meg: string | null, iDag: IsoDate, etter: IsoDate): { dato: IsoDate; status: StatusDefinition } | null {
  if (!meg) return null
  const vakter = state.entries
    .filter((e) => e.personId === meg && e.date >= iDag)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .flatMap((e) => {
      const rules = rulesForDate(state, e.date, iDag)
      const status = statusdef(state, rules, e.statusId)
      return status && erVakt(status, rules) ? [{ dato: e.date, status }] : []
    })
  const forste = vakter[0]
  return forste && forste.dato > etter ? forste : null
}
