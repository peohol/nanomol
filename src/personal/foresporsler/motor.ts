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
  kandidatfrist,
  lokalDato,
  lokaltTidspunkt,
  motpartKanIkke,
  sluttfrist,
  svarmulighet,
  svartid,
  tidligsteUtsending,
  vaktstart,
  velgKandidat,
  vurderBytte,
  type Kandidatfrist,
} from '@delt/personal/vaktforesporsler'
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

/** Beskjeden når kollegaen er skjermet nå: uten grunnen, med det tidligste tidspunktet når det kan regnes ut. */
function utilgjengelig(g: Foresporselgrunnlag, navn: string, fra: number | null): string {
  const tz = g.state.unit.timeZone
  return fra === null
    ? `${navn} er for tiden utilgjengelig for vaktforespørsler.`
    : `${navn} er for tiden utilgjengelig for vaktforespørsler. Du kan sende en forespørsel fra ${formatDateLong(lokalDato(tz, fra), false)}.`
}

/** Vurderingen av et bytte nå: feilene, advarslene, fristene og om kollegaen kan spørres. */
export interface Byttemulighet {
  feil: string[]
  advarsler: string[]
  advarslerMotpart: string[]
  /** Kollegaen er skjermet nå: med beskjeden, og når det tidligst kan sendes (ms) når det kan regnes ut. */
  utilgjengelig: { melding: string; fra: number | null } | null
  frist: Kandidatfrist | null
  sluttfrist: number
}

/** Vurderer et bytte av `a` mot `b` nå, med fristene og skjermingen. */
export function byttemulighet(g: Foresporselgrunnlag, a: CalendarEntry, b: CalendarEntry, { underveis = false }: { underveis?: boolean } = {}): Byttemulighet {
  const v = vurderBytte(g.state, a, b, g.iDag)
  const forst = a.date < b.date ? a.date : b.date
  const slutt = sluttfrist(g.state, forst, g.iDag)
  const tom = { ...v, utilgjengelig: null, frist: null, sluttfrist: slutt }
  if (v.feil.length) return tom
  if (!underveis && g.bundne.has(a.id)) return { ...tom, feil: ['Vakten har alt en aktiv forespørsel.'] }
  // Kollegaens vakt med en aktiv forespørsel ser ut som enhver vakt som ikke kan byttes: ingen andre ser forespørselen (§6.7).
  if (!underveis && g.bundne.has(b.id)) return { ...tom, feil: [motpartKanIkke(g.state, a, b, g.iDag)], advarsler: [], advarslerMotpart: [] }
  if (!g.kanSvare.has(b.personId)) return { ...tom, feil: ['Kollegaen kan ikke få vaktforespørsler i Nanomol.'] }
  const frist = kandidatfrist(g.state, g.naa, vaktstart(g.state, forst), slutt, g.iDag)
  if (!frist) return { ...tom, feil: [FOR_SENT] }
  if (!svarmulighet(g.state, b.personId, frist, { underveis, today: g.iDag }).rimelig) {
    const navn = g.state.people.find((p) => p.id === b.personId)?.name ?? 'Kollegaen'
    const fra = tidligsteUtsending(g.state, b.personId, g.naa, vaktstart(g.state, forst), slutt, g.iDag)
    return { ...tom, frist, utilgjengelig: { melding: utilgjengelig(g, navn, fra), fra } }
  }
  return { ...tom, frist }
}

/** «Bytt vakt»: forespørselen til kollegaen, eller hvorfor den ikke kan sendes. */
export function nyttBytte(g: Foresporselgrunnlag, oppforing: string, motpart: string): Ny {
  const a = egenVakt(g, oppforing)
  const b = finn(g, motpart)
  if (!b) throw new Ikke('Vakten er endret. Hent kalenderen på nytt.')
  const m = byttemulighet(g, a.entry, b.entry)
  if (m.feil.length) throw new Ikke(m.feil[0]!)
  if (m.utilgjengelig) throw new Ikke(m.utilgjengelig.melding)
  return {
    art: 'bytte',
    oppforing: a.entry.id,
    revisjon: a.versjon.revisjon,
    motpart_oppforing: b.entry.id,
    motpart_revisjon: b.versjon.revisjon,
    sluttfrist: iso(m.sluttfrist),
    mottaker: { medarbeider: b.entry.personId, svarfrist: iso(m.frist!.frist) },
  }
}

/** En vakt en kollega har, som kan byttes mot den egne, eller er utilgjengelig nå. */
export interface Byttemal {
  oppforing: string
  dato: IsoDate
  medarbeider: string
  /** Kan foreslås nå. */
  gyldig: boolean
  /** Kollegaen er skjermet nå (skiller «ikke etter planen» fra «utilgjengelig for tiden»). */
  utilgjengelig?: string
  advarsler: string[]
}

/**
 * Vaktene av samme type hos kollegaene fra i dag og ut publisert periode, og
 * om hver kan byttes mot den egne nå. Regnes på serveren, så kvalifikasjonene
 * og fritaket aldri sendes til nettleseren; bare utfallet.
 */
export function byttemal(g: Foresporselgrunnlag, oppforing: string): Byttemal[] {
  const a = egenVakt(g, oppforing)
  const ut: Byttemal[] = []
  for (const b of g.oppforinger) {
    const e = b.entry
    if (e.statusId !== a.entry.statusId || e.personId === a.entry.personId || e.date === a.entry.date) continue
    if (kanForesporres(g.state, e, g.iDag)) continue
    const m = byttemulighet(g, a.entry, e)
    ut.push({
      oppforing: e.id,
      dato: e.date,
      medarbeider: e.personId,
      gyldig: !m.feil.length && !m.utilgjengelig,
      ...(m.utilgjengelig && !m.feil.length ? { utilgjengelig: m.utilgjengelig.melding } : {}),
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
  forventet: { aktiv: string | null; spurt: number }
  steg: {
    avslutt_mottaker?: 'uaktuell'
    spor?: { medarbeider: string; svarfrist: string }
    vurderes?: string | null
    avslutt?: 'ingen' | 'ugyldig'
  }
}

/**
 * Har mottakeren fortsatt en reell mulighet til å svare innen fristen hen
 * har fått (skjerming registrert etter at hen ble spurt)? Den samme klokken
 * som fristen ble regnet på, fra da hen ble spurt.
 */
function kanFortsattSvare(g: Foresporselgrunnlag, m: Lagretforesporsel['mottakere'][number], forste: IsoDate): boolean {
  if (m.svarfrist <= g.naa) return true
  const st = svartid(vaktstart(g.state, forste) - m.spurt) ?? { timer: 6, klokke: 'arbeidstid' as const }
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

/**
 * Det neste steget for en aktiv forespørsel. En overtakelse går til neste
 * kandidat (den som har den nå og ikke lenger kan ta vakten, avsluttes som
 * uaktuell, uten at det regnes som et avslag), venter når alle de aktuelle er
 * skjermet nå, og avsluttes når ingen kan eller det er for sent. Et bytte
 * avsluttes når det ikke lenger er lovlig, eller kollegaen ikke lenger har en
 * reell mulighet til å svare.
 */
export function nesteSteg(g: Foresporselgrunnlag): Steg | null {
  const f = g.foresporsel
  if (!f || f.tilstand !== 'aktiv') return null
  const aktiv = f.mottakere.find((m) => m.avsluttet === null) ?? null
  const forventet = { aktiv: aktiv?.medarbeider ?? null, spurt: f.mottakere.length }
  const a = finn(g, f.oppforing)?.entry
  if (!a || a.personId !== f.initiativtaker) return { forventet, steg: { avslutt: 'ugyldig' } }

  if (f.art === 'bytte') {
    const b = f.motpartOppforing ? finn(g, f.motpartOppforing)?.entry : undefined
    if (!b || b.personId !== f.motpart) return { forventet, steg: { avslutt: 'ugyldig' } }
    const m = byttemulighet(g, a, b, { underveis: true })
    // For sent til å spørre en ny er ingen grunn: kollegaen har alt fristen sin.
    const lovlig = m.feil.every((x) => x === FOR_SENT)
    const forste = a.date < b.date ? a.date : b.date
    const kan = lovlig && g.kanSvare.has(b.personId) && (!aktiv || kanFortsattSvare(g, aktiv, forste))
    return { forventet, steg: kan ? { vurderes: null } : { avslutt: 'ugyldig' } }
  }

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
  if (!f || f.tilstand !== 'aktiv' || !g.meg || aktiv?.medarbeider !== g.meg || aktiv.svarfrist <= g.naa) throw new IkkeAktiv()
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
