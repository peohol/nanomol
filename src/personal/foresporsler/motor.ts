/**
 * Motoren for vaktforespørslene på serveren (#1242, docs/personal.md §6.7):
 * fra grunnlaget databasen gir tjenesterollen
 * (`public.personal_vaktforesporsel_grunnlag`, med vaktfritaket) til det neste
 * steget for en forespørsel. Reglene står i
 * `_delt/personal/vaktforesporsler.ts`; her settes de sammen til avgjørelsene
 * endepunktet sender til databasen. Uten nettverk og uten nøkler, så den
 * prøves for seg.
 *
 * Databasen holder tilstanden og avviser et steg når forespørselen er endret
 * siden grunnlaget ble lest (`forventet`), så to kjøringer samtidig aldri
 * spør to eller hopper over noen.
 */
import { addDays, eachDay, formatDateLong } from '@delt/personal/dates'
import { SERIEHORISONT_DAGER } from '@delt/personal/statusserier'
import { isWorkday } from '@delt/personal/people'
import { inputRange } from '@delt/personal/allocation/model'
import { rulesForDate, statusIndex } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import {
  ARBEIDSTID,
  FOR_SENT,
  kanForesporres,
  kanTaVakten,
  lokalDato,
  lokaltTidspunkt,
  motpartKanIkke,
  sluttfrist,
  svarmulighet,
  svartid,
  tell,
  vaktstart,
  velgKandidat,
  vurderBytte,
  type Kandidatfrist,
} from '@delt/personal/vaktforesporsler'
import { byttekalender, byttevarsling, fristUnderveis, MINSTE_SVARTID, type Byttekalender, type Byttevarsling } from '@delt/personal/byttevarsling'
import { byggTilstand, lesKalendergrunnlag, lesOppforinger, lesStillinger, liste, objekt, tekst, type Lestoppforing } from '../kalender/data'

/** En forespørsel slik databasen har den. */
export interface Lagretforesporsel {
  id: string
  art: 'overtakelse' | 'bytte'
  initiativtaker: string
  oppforing: string
  dato: IsoDate
  status: string
  motpart: string | null
  motpartOppforing: string | null
  motpartDato: IsoDate | null
  sluttfrist: number
  tilstand: string
  /**
   * Et bytte kollegaen ennå ikke er varslet om (hen har fri): når det skal
   * skje, og når den sist ble vurdert, slik databasen skrev dem (`forventet`
   * i steget). `null` når kollegaen er varslet.
   */
  venter: { varsles: number; merke: { varsles: string; vurderes: string | null } } | null
  mottakere: { medarbeider: string; spurt: number; svarfrist: number; avsluttet: string | null }[]
}

/** Grunnlaget slik databasen ga det, lest om til domenets tilstand. */
export interface Foresporselgrunnlag {
  naa: number
  iDag: IsoDate
  /** Den innloggedes medarbeider, når grunnlaget er lest for en innlogget. */
  meg: string | null
  state: PlannerState
  /** Registreringene slik databasen ga dem, med revisjonene. */
  oppforinger: Lestoppforing[]
  fra: IsoDate
  til: IsoDate
  foresporsel: Lagretforesporsel | null
  /** Når hver medarbeider fikk forespørsler om overtakelse de siste 30 dagene. */
  mottatt: Map<string, number[]>
  kanSvare: Set<string>
  /** Vaktene som er bundet av en aktiv forespørsel, med forespørselen. */
  bundne: Map<string, string>
  /** Byttene i fagmiljøet som venter på at kollegaen er tilbake, eldst først. */
  ventende: Lagretforesporsel[]
}

const ms = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(t) ? t : null
}

function lesLagret(v: unknown): Lagretforesporsel | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const art = o.art === 'overtakelse' || o.art === 'bytte' ? o.art : null
  const initiativtaker = tekst(o.initiativtaker)
  const oppforing = tekst(o.oppforing_id)
  const dato = tekst(o.dato)
  const status = tekst(o.status_id)
  const slutt = ms(o.sluttfrist)
  const varsles = ms(o.varsles_kl)
  if (!id || !art || !initiativtaker || !oppforing || !dato || !status || slutt === null) return null
  return {
    id,
    art,
    initiativtaker,
    oppforing,
    dato,
    status,
    motpart: tekst(o.motpart),
    motpartOppforing: tekst(o.motpart_oppforing_id),
    motpartDato: tekst(o.motpart_dato),
    sluttfrist: slutt,
    tilstand: tekst(o.tilstand) ?? '',
    venter: varsles === null ? null : { varsles, merke: { varsles: tekst(o.varsles_kl)!, vurderes: tekst(o.vurderes_kl) } },
    mottakere: liste(o.mottakere).flatMap((x) => {
      const m = objekt(x)
      const medarbeider = tekst(m.medarbeider)
      const spurt = ms(m.spurt)
      const svarfrist = ms(m.svarfrist)
      return medarbeider && spurt !== null && svarfrist !== null ? [{ medarbeider, spurt, svarfrist, avsluttet: tekst(m.avsluttet) }] : []
    }),
  }
}

/** Svaret fra `personal_vaktforesporsel_grunnlag`, eller en feil når det mangler noe. */
export function lesForesporselgrunnlag(svar: unknown, fagmiljo: string): Foresporselgrunnlag {
  const o = objekt(svar)
  const fg = objekt(o.forslagsgrunnlag)
  const naa = ms(o.naa)
  const fra = tekst(fg.fra)
  const til = tekst(fg.til)
  if (naa === null || !fra || !til) throw new Error('Grunnlaget for vaktforespørselen har feil form.')
  const kg = {
    ...lesKalendergrunnlag({ rolle: 'planner', svar: { ...objekt(fg.grunnlag), publisertTil: o.publisertTil } }, fagmiljo),
    stillinger: lesStillinger(fg.stillinger),
  }
  const oppforinger = lesOppforinger(fg.oppforinger)
  const mottatt = new Map<string, number[]>()
  for (const x of liste(o.mottatt)) {
    const m = objekt(x)
    const t = ms(m.kl)
    const id = tekst(m.medarbeider)
    if (id && t !== null) mottatt.set(id, [...(mottatt.get(id) ?? []), t])
  }
  return {
    naa,
    iDag: kg.iDag,
    meg: tekst(o.meg),
    state: byggTilstand(kg, oppforinger.map((l) => l.entry)),
    oppforinger,
    fra,
    til,
    foresporsel: o.foresporsel ? lesLagret(o.foresporsel) : null,
    mottatt,
    kanSvare: new Set(liste(o.kanSvare).flatMap((x) => tekst(x) ?? [])),
    bundne: new Map(liste(o.bundne).flatMap((x) => {
      const b = objekt(x)
      const opp = tekst(b.oppforing)
      const f = tekst(b.foresporsel)
      return opp && f ? [[opp, f] as const] : []
    })),
    ventende: liste(o.ventende).flatMap((x) => lesLagret(x) ?? []),
  }
}

/**
 * Tidsrommet grunnlaget må leses for når forespørselen gjelder datoene: det
 * fordelingen bruker for å rangere (`inputRange`), og frem til vaktene.
 * Grunnlaget leses først for et romslig tidsrom; dekker det ikke dette, leses
 * det på nytt.
 */
export function tidsrom(state: PlannerState | null, datoer: readonly IsoDate[], iDag: IsoDate): { fra: IsoDate; til: IsoDate } {
  const sortert = [...datoer].sort()
  const forste = sortert[0]!
  const siste = sortert[sortert.length - 1]!
  if (!state) return { fra: addDays(iDag < forste ? iDag : forste, -400), til: addDays(siste, 60) }
  let fra = iDag
  let til = siste
  for (const d of sortert) {
    const r = inputRange(state, { from: d, to: d, mode: 'repair' }, iDag)
    if (r.from < fra) fra = r.from
    if (r.to > til) til = r.to
  }
  return { fra, til }
}

/** Dekker grunnlaget tidsrommet forespørselen trenger? */
export const dekker = (g: Foresporselgrunnlag, datoer: readonly IsoDate[]): boolean => {
  const t = tidsrom(g.state, datoer, g.iDag)
  return g.fra <= t.fra && g.til >= t.til
}

/** En melding til den som spør eller svarer, når det ikke går etter reglene. */
export class Ikke extends Error {}

/** Forespørselen er ikke (lenger) den innloggedes å svare på. */
export class IkkeAktiv extends Error {
  constructor() {
    super('Forespørselen er ikke aktiv lenger.')
  }
}

const finn = (g: Foresporselgrunnlag, id: string): Lestoppforing | undefined => g.oppforinger.find((o) => o.entry.id === id)

/** Det databasen trenger for å lage en forespørsel (`personal_opprett_vaktforesporsel`). */
export interface Ny {
  art: 'overtakelse' | 'bytte'
  oppforing: string
  revisjon: number
  motpart_oppforing?: string
  motpart_revisjon?: number
  sluttfrist: string
  mottaker?: { medarbeider: string; svarfrist: string }
  /** Et bytte der kollegaen har fri: når hen varsles, og fristen hen da ventes å få. */
  varsling?: { kl: string; frist: string }
  vurderes?: string
}

const iso = (t: number) => new Date(t).toISOString()

/**
 * Når en overtakelse uten noen å spørre nå vurderes igjen: ved arbeidstidens
 * start neste arbeidsdag (de skjermede kan være tilbake), og aldri etter
 * sluttfristen. En endring i kalenderen vurderer den med en gang.
 */
export function nesteVurdering(state: PlannerState, naa: number, slutt: number): number {
  const tz = state.unit.timeZone
  const iDag = lokalDato(tz, naa)
  for (const dato of eachDay(iDag, addDays(iDag, 30))) {
    if (!isWorkday(dato, rulesForDate(state, dato, iDag))) continue
    const t = lokaltTidspunkt(tz, dato, ARBEIDSTID.start)
    if (t > naa) return Math.min(t, slutt)
  }
  return slutt
}

/** Egen vakt som kan gis bort eller byttes, eller hvorfor ikke. */
function egenVakt(g: Foresporselgrunnlag, oppforing: string): Lestoppforing {
  const a = finn(g, oppforing)
  if (!a || a.entry.personId !== g.meg) throw new Ikke('Vakten er endret. Hent kalenderen på nytt.')
  const feil = kanForesporres(g.state, a.entry, g.iDag)
  if (feil) throw new Ikke(feil)
  if (g.bundne.has(a.entry.id)) throw new Ikke('Vakten har alt en aktiv forespørsel.')
  return a
}

/**
 * «Gi bort vakten»: den første som spørres, med svarfristen, eller ingen nå
 * (de aktuelle er skjermet, og den vurderes igjen). Ingen aktuelle, eller for
 * kort tid, sies med en gang og lager ingen forespørsel.
 */
export function nyOvertakelse(g: Foresporselgrunnlag, oppforing: string, id: string): Ny {
  const a = egenVakt(g, oppforing)
  const slutt = sluttfrist(g.state, a.entry.date, g.iDag)
  const valg = velgKandidat({ state: g.state, vakt: a.entry, naa: g.naa, foresporsel: id, spurt: new Set(), mottatt: g.mottatt, kanSvare: (p) => g.kanSvare.has(p) })
  if (!valg.frist) throw new Ikke(FOR_SENT)
  if (!valg.aktuelle.length) throw new Ikke('Ingen andre kan ta vakten etter vaktplanens regler. Kontakt vaktplanansvarlig hvis du ikke kan ha den.')
  return {
    art: 'overtakelse',
    oppforing: a.entry.id,
    revisjon: a.versjon.revisjon,
    sluttfrist: iso(slutt),
    ...(valg.valgt
      ? { mottaker: { medarbeider: valg.valgt.personId, svarfrist: iso(valg.frist.frist) } }
      : { vurderes: iso(nesteVurdering(g.state, g.naa, slutt)) }),
  }
}

/** Vurderingen av et bytte nå: feilene, advarslene, og når kollegaen varsles, med fristen. */
export interface Byttemulighet {
  feil: string[]
  advarsler: string[]
  advarslerMotpart: string[]
  /** Når kollegaen varsles, eller `null` når byttet ikke går. */
  varsling: Byttevarsling | null
  /** Byttet er lovlig, men kollegaen får ikke nok tid til å svare. */
  forKortTid: boolean
  sluttfrist: number
}

/** Den tidligste av de to vaktene, som fristene regnes fra. */
const tidligste = (a: CalendarEntry, b: CalendarEntry): IsoDate => (a.date < b.date ? a.date : b.date)

/** Kalenderen byttefristene regnes i, for vakter til og med `til`. */
const kalenderTil = (g: Foresporselgrunnlag, til: IsoDate, valg?: Parameters<typeof byttekalender>[4]): Byttekalender => byttekalender(g.state, g.naa, til, g.iDag, valg)

const navnet = (g: Foresporselgrunnlag, id: string): string => g.state.people.find((p) => p.id === id)?.name ?? 'Kollegaen'

/** Vurderer et nytt bytte av `a` mot `b`, med når kollegaen varsles og fristen. `k` gjenbrukes for mange mål. */
export function byttemulighet(g: Foresporselgrunnlag, a: CalendarEntry, b: CalendarEntry, k?: Byttekalender): Byttemulighet {
  const v = vurderBytte(g.state, a, b, g.iDag)
  const forst = tidligste(a, b)
  const slutt = sluttfrist(g.state, forst, g.iDag)
  const tom = { ...v, varsling: null, forKortTid: false, sluttfrist: slutt }
  if (v.feil.length) return tom
  if (g.bundne.has(a.id)) return { ...tom, feil: ['Vakten har alt en aktiv forespørsel.'] }
  // Kollegaens vakt med en aktiv forespørsel ser ut som enhver vakt som ikke kan byttes: ingen andre ser forespørselen (§6.7).
  if (g.bundne.has(b.id)) return { ...tom, feil: [motpartKanIkke(g.state, a, b, g.iDag)], advarsler: [], advarslerMotpart: [] }
  if (!g.kanSvare.has(b.personId)) return { ...tom, feil: ['Kollegaen kan ikke få vaktforespørsler i Nanomol.'] }
  const kalender = k ?? kalenderTil(g, forst)
  const varsling = byttevarsling(kalender, b.personId, vaktstart(g.state, forst), slutt)
  if (varsling) return { ...tom, varsling }
  // For sent for alle, eller bare for denne kollegaen (uten å si hvorfor).
  const forSent = tell(kalender.klokker.arbeidstid, g.naa, slutt) < MINSTE_SVARTID
  return {
    ...tom,
    forKortTid: true,
    feil: [forSent ? FOR_SENT : `${navnet(g, b.personId)} vil ikke ha tilstrekkelig tid til å besvare forespørselen før vakten. Kontakt vaktplanansvarlig hvis du ikke kan ha den.`],
  }
}

/** Det databasen lagrer om et varsel som skal komme, og når den skal vurderes: da, og hver arbeidsdag til da. */
const venter = (g: Foresporselgrunnlag, v: Byttevarsling, slutt: number) => ({
  varsling: { kl: iso(v.kl), frist: iso(v.frist) },
  vurderes: iso(Math.min(v.kl, nesteVurdering(g.state, g.naa, slutt))),
})

/** «Bytt vakt»: forespørselen til kollegaen, varslet nå eller når hen er tilbake, eller hvorfor den ikke kan sendes. */
export function nyttBytte(g: Foresporselgrunnlag, oppforing: string, motpart: string): Ny {
  const a = egenVakt(g, oppforing)
  const b = finn(g, motpart)
  if (!b) throw new Ikke('Vakten er endret. Hent kalenderen på nytt.')
  const m = byttemulighet(g, a.entry, b.entry)
  if (m.feil.length || !m.varsling) throw new Ikke(m.feil[0] ?? FOR_SENT)
  return {
    art: 'bytte',
    oppforing: a.entry.id,
    revisjon: a.versjon.revisjon,
    motpart_oppforing: b.entry.id,
    motpart_revisjon: b.versjon.revisjon,
    sluttfrist: iso(m.sluttfrist),
    ...(m.varsling.straks ? { mottaker: { medarbeider: b.entry.personId, svarfrist: iso(m.varsling.frist) } } : venter(g, m.varsling, m.sluttfrist)),
  }
}

/** En vakt en kollega har av samme slag som den egne, og om de kan byttes. */
export interface Byttemal {
  oppforing: string
  dato: IsoDate
  medarbeider: string
  /** Kan foreslås nå. */
  gyldig: boolean
  /** Når byttet går: når kollegaen varsles (`null`: med en gang), fristen, arbeidstimene hen har på seg, og om det er mindre enn normalt. */
  varsling?: { kl: string | null; frist: string; timer: number; begrenset: boolean }
  /** Byttet går etter vaktplanens regler, men kollegaen får ikke nok tid til å svare: beskjeden. */
  forKortTid?: string
  advarsler: string[]
}

/**
 * Vaktene av samme type hos kollegaene fra i dag og ut publisert periode, og
 * om hver kan byttes mot den egne nå. Regnes på serveren, så kvalifikasjonene
 * og fritaket aldri sendes til nettleseren; bare utfallet.
 */
export function byttemal(g: Foresporselgrunnlag, oppforing: string): Byttemal[] {
  const a = egenVakt(g, oppforing)
  // Ingen frist går lenger enn til den egne vakten, så én kalender dekker alle målene.
  const k = kalenderTil(g, a.entry.date)
  const ut: Byttemal[] = []
  for (const b of g.oppforinger) {
    const e = b.entry
    if (e.statusId !== a.entry.statusId || e.personId === a.entry.personId || e.date === a.entry.date) continue
    if (kanForesporres(g.state, e, g.iDag)) continue
    const m = byttemulighet(g, a.entry, e, k)
    const v = m.varsling
    ut.push({
      oppforing: e.id,
      dato: e.date,
      medarbeider: e.personId,
      gyldig: v !== null,
      ...(v ? { varsling: { kl: v.straks ? null : iso(v.kl), frist: iso(v.frist), timer: Math.floor(v.tilgjengelig / 3_600_000), begrenset: v.begrenset } } : {}),
      ...(m.forKortTid ? { forKortTid: m.feil[0]! } : {}),
      advarsler: m.advarsler,
    })
  }
  return ut.sort((x, y) => x.dato.localeCompare(y.dato) || x.medarbeider.localeCompare(y.medarbeider))
}

/** Så langt frem byttemålene hentes: ut den publiserte perioden, høyst seriehorisonten fra i dag. */
export function byttehorisont(g: Foresporselgrunnlag): IsoDate {
  const tak = addDays(g.iDag, SERIEHORISONT_DAGER)
  const p = g.state.publishedThrough
  return p && p < tak ? p : tak
}

/** Steget databasen tar (`personal_vaktforesporsel_steg`), med tilstanden det bygger på. */
export interface Steg {
  /** Forespørselen steget gjelder, når det er en eldre om den samme vakten enn den som ble vurdert. */
  foresporsel?: string
  forventet: { aktiv: string | null; spurt: number; venter?: { varsles: string; vurderes: string | null } }
  steg: {
    avslutt_mottaker?: 'uaktuell'
    spor?: { medarbeider: string; svarfrist: string }
    vurderes?: string | null
    /** Når kollegaen i et bytte varsles, regnet på nytt. */
    varsling?: { kl: string; frist: string }
    /** Kollegaen i et bytte varsles nå: vaktene slik de ble lest, og de eldre forespørslene om den samme vakten som ikke er klare. */
    varsle?: { svarfrist: string; revisjon: number; motpart_revisjon: number; forbi: string[] }
    /** Lengre frist til kollegaen i et bytte som er varslet, når hen har fått fri underveis. */
    svarfrist?: string
    avslutt?: 'ingen' | 'ugyldig' | 'bortfalt' | 'for_sent'
  }
}

/**
 * Har mottakeren av en overtakelse fortsatt en reell mulighet til å svare innen fristen hen
 * har fått (skjerming registrert etter at hen ble spurt)? Den samme klokken
 * som fristen ble regnet på, fra da hen ble spurt.
 */
function kanFortsattSvare(g: Foresporselgrunnlag, m: Lagretforesporsel['mottakere'][number], dato: IsoDate): boolean {
  if (m.svarfrist <= g.naa) return true
  const st = svartid(vaktstart(g.state, dato) - m.spurt) ?? { timer: 6, klokke: 'arbeidstid' as const }
  // Fra da hen ble spurt: tiden hen alt har hatt til å svare, teller med (§6.7, «har hatt eller har nok tid»).
  const frist: Kandidatfrist = { start: m.spurt, frist: m.svarfrist, svartid: st, kortet: false }
  return svarmulighet(g.state, m.medarbeider, frist, { underveis: true, today: g.iDag }).rimelig
}

/** Kan den som har forespørselen om overtakelse nå, fortsatt ta vakten, uten at noe forsvinner, og svare? */
function fortsattAktuell(g: Foresporselgrunnlag, vakt: CalendarEntry, m: Lagretforesporsel['mottakere'][number]): boolean {
  return (
    g.kanSvare.has(m.medarbeider) &&
    kanTaVakten(g.state, vakt, m.medarbeider, g.iDag) &&
    kanFortsattSvare(g, m, vakt.date)
  )
}

/** Et bytte kollegaen ikke er varslet om ennå: når hen varsles, eller hvorfor det avsluttes. */
type Ventevurdering = { avslutt: NonNullable<Steg['steg']['avslutt']> } | { a: Lestoppforing; b: Lestoppforing; varsling: Byttevarsling }

/**
 * Alt et bytte som venter, må oppfylle for å stå, og for at kollegaen kan
 * varsles: vaktene finnes hos de samme, de er ikke bundet av en annen
 * forespørsel, begge er med, byttet er lovlig, og kollegaen får nok tid.
 * Med `tilbake` (prøvehjelpen) regnes kollegaen som tilbake nå.
 */
function vurderVentende(g: Foresporselgrunnlag, f: Lagretforesporsel, tilbake: boolean): Ventevurdering {
  const a = finn(g, f.oppforing)
  const b = f.motpartOppforing ? finn(g, f.motpartOppforing) : undefined
  if (!a || a.entry.personId !== f.initiativtaker || !g.kanSvare.has(f.initiativtaker)) return { avslutt: 'ugyldig' }
  if (!b || b.entry.personId !== f.motpart || g.bundne.has(b.entry.id) || !g.kanSvare.has(b.entry.personId)) return { avslutt: 'bortfalt' }
  if (vurderBytte(g.state, a.entry, b.entry, g.iDag).feil.length) return { avslutt: 'ugyldig' }
  const forst = tidligste(a.entry, b.entry)
  const k = kalenderTil(g, forst, { utenSkjerming: tilbake })
  const varsling = byttevarsling(k, b.entry.personId, vaktstart(g.state, forst), f.sluttfrist, tilbake ? undefined : f.venter!.varsles)
  return varsling ? { a, b, varsling } : { avslutt: 'for_sent' }
}

const forventetVentende = (f: Lagretforesporsel): Steg['forventet'] => ({ aktiv: null, spurt: 0, venter: f.venter!.merke })

/**
 * Det neste for et bytte som venter på at kollegaen er tilbake: avsluttes når
 * det ikke lenger går, flyttes når kalenderen er endret, og kollegaen varsles
 * når hen er tilbake. Venter flere på den samme vakten, varsles kollegaen om
 * den eldste som er gyldig og klar; de andre faller bort i databasen idet
 * vakten reserveres.
 */
function ventendeSteg(g: Foresporselgrunnlag, f: Lagretforesporsel, tilbake: boolean): Steg {
  const v = vurderVentende(g, f, tilbake)
  if ('avslutt' in v) return { forventet: forventetVentende(f), steg: { avslutt: v.avslutt } }
  if (!v.varsling.straks) return { forventet: forventetVentende(f), steg: venter(g, v.varsling, f.sluttfrist) }
  const forbi: string[] = []
  for (const x of g.ventende) {
    if (x.motpartOppforing !== f.motpartOppforing) continue
    const vx = x.id === f.id ? v : vurderVentende(g, x, tilbake)
    if ('avslutt' in vx || !vx.varsling.straks) {
      forbi.push(x.id)
      continue
    }
    return {
      foresporsel: x.id,
      forventet: forventetVentende(x),
      steg: { varsle: { svarfrist: iso(vx.varsling.frist), revisjon: vx.a.versjon.revisjon, motpart_revisjon: vx.b.versjon.revisjon, forbi } },
    }
  }
  // Uten f blant de ventende er grunnlaget lest på nytt imens: den vurderes ved neste kjøring.
  return { forventet: forventetVentende(f), steg: venter(g, v.varsling, f.sluttfrist) }
}

/**
 * Et bytte kollegaen er varslet om: avsluttes når det ikke lenger er lovlig,
 * eller når kollegaen ikke lenger har en reell mulighet til å svare innen
 * sluttfristen; ellers står fristen, eller forlenges (`fristUnderveis`).
 */
function varsletSteg(g: Foresporselgrunnlag, f: Lagretforesporsel, a: CalendarEntry, aktiv: Lagretforesporsel['mottakere'][number] | null): Steg['steg'] {
  const b = f.motpartOppforing ? finn(g, f.motpartOppforing)?.entry : undefined
  if (!b || b.personId !== f.motpart || !g.kanSvare.has(b.personId) || vurderBytte(g.state, a, b, g.iDag).feil.length) return { avslutt: 'ugyldig' }
  if (!aktiv || aktiv.svarfrist <= g.naa) return { vurderes: null }
  const frist = fristUnderveis(kalenderTil(g, tidligste(a, b), { fra: aktiv.spurt }), b.personId, aktiv.spurt, aktiv.svarfrist, f.sluttfrist)
  if (frist === null) return { avslutt: 'for_sent' }
  return frist === aktiv.svarfrist ? { vurderes: null } : { svarfrist: iso(frist) }
}

/**
 * Det neste steget for en aktiv forespørsel. En overtakelse går til neste
 * kandidat (den som har den nå og ikke lenger kan ta vakten, avsluttes som
 * uaktuell, uten at det regnes som et avslag), venter når alle de aktuelle er
 * skjermet nå, og avsluttes når ingen kan eller det er for sent. Et bytte
 * venter på at kollegaen er tilbake (`ventendeSteg`), eller på svaret
 * (`varsletSteg`). `tilbake` er prøvehjelpens «Hopp til varslingen».
 */
export function nesteSteg(g: Foresporselgrunnlag, { tilbake = false }: { tilbake?: boolean } = {}): Steg | null {
  const f = g.foresporsel
  if (!f || f.tilstand !== 'aktiv') return null
  if (f.venter) return ventendeSteg(g, f, tilbake)
  const aktiv = f.mottakere.find((m) => m.avsluttet === null) ?? null
  const forventet = { aktiv: aktiv?.medarbeider ?? null, spurt: f.mottakere.length }
  const a = finn(g, f.oppforing)?.entry
  if (!a || a.personId !== f.initiativtaker) return { forventet, steg: { avslutt: 'ugyldig' } }

  if (f.art === 'bytte') return { forventet, steg: varsletSteg(g, f, a, aktiv) }

  if (aktiv && fortsattAktuell(g, a, aktiv)) return { forventet, steg: { vurderes: null } }
  const steg: Steg['steg'] = aktiv ? { avslutt_mottaker: 'uaktuell' } : {}
  const valg = velgKandidat({
    state: g.state,
    vakt: a,
    naa: g.naa,
    foresporsel: f.id,
    spurt: new Set(f.mottakere.map((m) => m.medarbeider)),
    mottatt: g.mottatt,
    kanSvare: (p) => g.kanSvare.has(p),
  })
  if (!valg.frist || !valg.aktuelle.length) return { forventet, steg: { ...steg, avslutt: 'ingen' } }
  const frist = Math.min(valg.frist.frist, f.sluttfrist)
  if (valg.valgt) return { forventet, steg: { ...steg, spor: { medarbeider: valg.valgt.personId, svarfrist: iso(frist) } } }
  return { forventet, steg: { ...steg, vurderes: iso(nesteVurdering(g.state, g.naa, f.sluttfrist)) } }
}

/**
 * Kontrollen når mottakeren godtar: alt vurderes på nytt mot kalenderen nå.
 * Gir meldingen når det ikke går, og ellers registreringene til begge på
 * datoene (`avtrykk`), så databasen avviser det om kalenderen er endret imens.
 */
export function godtaKontroll(g: Foresporselgrunnlag): { avtrykk: { id: string; revisjon: number }[] } {
  const f = g.foresporsel
  const aktiv = f?.mottakere.find((m) => m.avsluttet === null)
  // Kollegaen i et bytte kan svare også mens hen har fri, før hen er varslet og fristen løper.
  const kanSvareNaa = f?.venter ? f.motpart === g.meg && f.sluttfrist > g.naa : aktiv?.medarbeider === g.meg && aktiv.svarfrist > g.naa
  if (!f || f.tilstand !== 'aktiv' || !g.meg || !kanSvareNaa) throw new IkkeAktiv()
  const a = finn(g, f.oppforing)?.entry
  if (!a || a.personId !== f.initiativtaker) throw new Ikke('Vakten er endret. Forespørselen gjelder ikke lenger.')
  const navn = statusIndex(rulesForDate(g.state, a.date, g.iDag)).get(a.statusId)?.name ?? 'Vakten'
  if (f.art === 'bytte') {
    const b = f.motpartOppforing ? finn(g, f.motpartOppforing)?.entry : undefined
    if (!b || b.personId !== g.meg) throw new Ikke('Vakten er endret. Forespørselen gjelder ikke lenger.')
    const v = vurderBytte(g.state, a, b, g.iDag)
    if (v.feil.length) throw new Ikke('Byttet går ikke lenger etter vaktplanens regler. Forespørselen avsluttes.')
  } else if (!kanTaVakten(g.state, a, g.meg, g.iDag)) {
    throw new Ikke(`Du kan ikke ta ${navn.toLowerCase()} ${formatDateLong(a.date, false)} etter vaktplanens regler, slik kalenderen din er nå.`)
  }
  const datoer = new Set([f.dato, ...(f.motpartDato ? [f.motpartDato] : [])])
  const hvem = new Set([f.initiativtaker, g.meg])
  return {
    avtrykk: g.oppforinger
      .filter((o) => hvem.has(o.entry.personId) && datoer.has(o.entry.date))
      .map((o) => ({ id: o.entry.id, revisjon: o.versjon.revisjon })),
  }
}
