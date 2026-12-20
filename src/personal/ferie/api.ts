/**
 * Kallene for ferieplanleggingen (#1041, docs/personal-database.md
 * «Ferieplanleggingen»): ønskene med de foreløpige vurderingene, én vurdering
 * om gangen og den samlede bekreftelsen, og utpekingen av de ferieansvarlige.
 * Databasen kontrollerer ferieansvaret, revisjonene og datoene på hvert kall:
 * `Kalenderfeil.konflikt` er en vurdering eller et ønske som er endret siden
 * det ble hentet, og `FinnesIkke` er funksjonen som er slått av.
 */
import type { Onskeart, Onskedel, Vurdering } from '@delt/personal/ferie'
import { cellKey } from '@delt/personal/rules'
import { isIsoDate } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { kall } from '../kalender/api'
import { lesStillinger, liste, objekt, tall, tekst, type Stillingsperiode } from '../kalender/data'

/** Den foreløpige vurderingen av et ønske, felles for de ferieansvarlige. */
export interface Ferievurdering {
  id: string
  deler: Onskedel[]
  revisjon: number
  /** Medarbeideren som vurderte sist (`personal.meg`), eller `null` når den er borte. */
  vurdertSom: string | null
  vurdertKl: string
}

/** Et ønske: et forløp av ønskestatusen, eller av feriestatusen på datoer uten godkjenning. */
export interface Ferieonske {
  medarbeider: string
  art: Onskeart
  fra: IsoDate
  til: IsoDate
  datoer: IsoDate[]
  arbeidsdager: number
  merknader: string[]
  vurdering: Ferievurdering | null
}

/** Hvilke statuser som er ønsket og ferien et ønske blir (`RuleSet.vacation`). */
export interface Ferieoppsett {
  wishStatus: string
  vacationStatus: string
  changeNotice?: string
}

export interface Feriesvar {
  /** `null` når oppsettet ikke har ferieplanlegging. */
  oppsett: Ferieoppsett | null
  onsker: Ferieonske[]
}

/** Svaret på en bekreftelse: hvor mange deler som ble godkjent og avvist. */
export interface Bekreftet {
  godkjent: number
  avvist: number
}

const ERT = /^\d{4}-\d{2}-\d{2}$/
const dato = (v: unknown): IsoDate | null => {
  const t = tekst(v)
  return t && ERT.test(t) ? t : null
}
const vurdering = (v: unknown): Vurdering | undefined => (v === 'godkjenn' || v === 'avvis' ? v : undefined)

function lesDel(v: unknown): Onskedel | null {
  const o = objekt(v)
  const fra = dato(o.fra)
  const til = dato(o.til)
  if (!fra || !til) return null
  const vurdert = vurdering(o.vurdering)
  return vurdert ? { fra, til, vurdering: vurdert } : { fra, til }
}

export function lesVurdering(v: unknown): Ferievurdering | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const revisjon = tall(o.revisjon)
  const deler = liste(o.deler).flatMap((d) => lesDel(d) ?? [])
  if (!id || revisjon === null || !deler.length) return null
  return { id, deler, revisjon, vurdertSom: tekst(o.vurdert_som), vurdertKl: tekst(o.vurdert_kl) ?? '' }
}

function lesOnske(v: unknown): Ferieonske | null {
  const o = objekt(v)
  const medarbeider = tekst(o.medarbeider)
  const fra = dato(o.fra)
  const til = dato(o.til)
  if (!medarbeider || !fra || !til || (o.art !== 'onske' && o.art !== 'ferie')) return null
  return {
    medarbeider,
    art: o.art,
    fra,
    til,
    datoer: liste(o.datoer).flatMap((d) => dato(d) ?? []),
    arbeidsdager: tall(o.arbeidsdager) ?? 0,
    merknader: liste(o.merknader).flatMap((m) => tekst(m) ?? []),
    vurdering: lesVurdering(o.vurdering),
  }
}

export function lesFerie(v: unknown): Feriesvar {
  const o = objekt(v)
  const oppsett = objekt(o.oppsett)
  const wishStatus = tekst(oppsett.wishStatus)
  const vacationStatus = tekst(oppsett.vacationStatus)
  const changeNotice = tekst(oppsett.changeNotice)
  return {
    oppsett: wishStatus && vacationStatus ? { wishStatus, vacationStatus, ...(changeNotice ? { changeNotice } : {}) } : null,
    onsker: liste(o.onsker).flatMap((x) => lesOnske(x) ?? []),
  }
}

export const hentFerie = (fagmiljo: string): Promise<Feriesvar> => kall('personal_ferie', { fagmiljo }, lesFerie)

/** Lagrer vurderingen av ønsket mot revisjonen som ble sett (`null`: ikke vurdert før). Gir den nye, eller `null` for «Ikke vurdert». */
export const vurderFerie = (fagmiljo: string, o: Pick<Ferieonske, 'medarbeider' | 'art' | 'fra' | 'til'>, deler: readonly Onskedel[], revisjon: number | null) =>
  kall('personal_vurder_ferie', { fagmiljo, medarbeider: o.medarbeider, art: o.art, fra: o.fra, til: o.til, deler, revisjon }, lesVurdering)

/** Bekrefter vurderingene samlet; den samme `bekreftelse` to ganger gjør ingenting to ganger. */
export const bekreftFerie = (fagmiljo: string, bekreftelse: string, vurderinger: readonly { id: string; revisjon: number }[]) =>
  kall('personal_bekreft_ferie', { fagmiljo, bekreftelse, vurderinger }, (v): Bekreftet => {
    const o = objekt(v)
    return { godkjent: tall(o.godkjent) ?? 0, avvist: tall(o.avvist) ?? 0 }
  })

/** De ferieansvarlige medarbeiderne (for lokal administrator). */
export const hentFerieansvarlige = (fagmiljo: string): Promise<string[]> =>
  kall('personal_ferieansvarlige', { fagmiljo }, (v) => liste(v).flatMap((x) => tekst(objekt(x).medarbeider) ?? []))

export const settFerieansvarlig = (fagmiljo: string, medarbeider: string, ansvarlig: boolean): Promise<void> =>
  kall('personal_sett_ferieansvarlig', { fagmiljo, medarbeider, ansvarlig }, () => undefined)

// --- Kalenderen (#1044) -------------------------------------------------------------------

/** Et avslått ferieønske medarbeideren selv ser i kalenderen til hen sletter markeringen. */
export interface Ferieavslag {
  vedtak: string
  datoer: IsoDate[]
  art: Onskeart
}

/** Ferien i kalenderen: de godkjente datoene (`cellKey`) og den innloggedes egne avslag. */
export interface Feriekalender {
  godkjente: ReadonlySet<string>
  avslag: Ferieavslag[]
}

export function lesFeriekalender(v: unknown): Feriekalender {
  const o = objekt(v)
  const godkjente = new Set(
    liste(o.godkjente).flatMap((x) => {
      const g = objekt(x)
      const m = tekst(g.medarbeider)
      const d = tekst(g.dato)
      return m && d ? [cellKey(m, d)] : []
    }),
  )
  const avslag = liste(o.avslag).flatMap((x): Ferieavslag[] => {
    const a = objekt(x)
    const vedtak = tekst(a.vedtak)
    const datoer = liste(a.datoer).flatMap((d) => tekst(d) ?? [])
    return vedtak && datoer.length ? [{ vedtak, datoer, art: a.art === 'ferie' ? 'ferie' : 'onske' }] : []
  })
  return { godkjente, avslag }
}

export const hentFeriekalender = (fagmiljo: string): Promise<Feriekalender> => kall('personal_ferie_kalender', { fagmiljo }, lesFeriekalender)

/** Om ferien datoen er godkjent, og hvem som godkjente og når (bare for medarbeideren selv og de ferieansvarlige). */
export interface Feriegodkjenning {
  godkjent: boolean
  av?: string
  kl?: string
}

export const hentFeriegodkjenning = (fagmiljo: string, medarbeider: string, dato: IsoDate): Promise<Feriegodkjenning> =>
  kall('personal_feriegodkjenning', { fagmiljo, medarbeider, dato }, (v) => {
    const o = objekt(v)
    const av = tekst(o.av)
    const kl = tekst(o.kl)
    return { godkjent: o.godkjent === true, ...(av ? { av } : {}), ...(kl ? { kl } : {}) }
  })

/** Sletter den egne markeringen av et avslag; vedtaket står i arkivet. */
export const slettFerieavslag = (fagmiljo: string, vedtak: string): Promise<boolean> => kall('personal_slett_ferieavslag', { fagmiljo, vedtak }, (v) => v === true)

/** En beskjed til medarbeideren om et vedtak (#1045): bannerne på forsiden, til hen kvitterer. */
export interface Feriebeskjed {
  id: string
  beslutning: 'godkjent' | 'avvist'
  fra: IsoDate
  til: IsoDate
}

export interface Feriebeskjeder {
  /** Dagens dato i fagmiljøet. */
  iDag: IsoDate
  beskjeder: Feriebeskjed[]
}

export function lesFeriebeskjeder(v: unknown): Feriebeskjeder {
  const svar = objekt(v)
  const beskjeder = liste(svar.beskjeder).flatMap((x): Feriebeskjed[] => {
    const o = objekt(x)
    const id = tekst(o.id)
    const fra = dato(o.fra)
    const til = dato(o.til)
    const beslutning = o.beslutning === 'godkjent' || o.beslutning === 'avvist' ? o.beslutning : null
    return id && fra && til && beslutning ? [{ id, beslutning, fra, til }] : []
  })
  return { iDag: dato(svar.i_dag) ?? new Date().toISOString().slice(0, 10), beskjeder }
}

/** Den innloggedes ukvitterte og aktuelle beskjeder (`personal_feriebeskjeder`). */
export const hentFeriebeskjeder = (fagmiljo: string): Promise<Feriebeskjeder> => kall('personal_feriebeskjeder', { fagmiljo }, lesFeriebeskjeder)

/** Kvitterer for beskjedene (×), på tvers av enheter; kalenderen røres ikke. */
export const kvitterFeriebeskjeder = (fagmiljo: string, beskjeder: readonly string[]): Promise<void> =>
  kall('personal_kvitter_feriebeskjeder', { fagmiljo, beskjeder }, () => undefined)

// --- Endringer og arkivet (#1046) --------------------------------------------------------------

/** Vedtaket en oppfølgingssak gjelder. */
export interface Sakvedtak {
  id: string
  art: Onskeart
  fra: IsoDate
  til: IsoDate
  datoer: IsoDate[]
}

/** En oppfølgingssak: godkjent ferie som er endret eller slettet i kalenderen. */
export interface Feriesak {
  id: string
  medarbeider: string
  vedtak: Sakvedtak
  /** De godkjente datoene som mistet ferien. */
  fjernet: IsoDate[]
  /** De av dem som er gjenopprettet fra fanen. */
  gjenopprettet: IsoDate[]
  kl: string
  /** Medarbeideren som endret ferien, eller `null` når det ikke er kjent. */
  endretSom: string | null
  avklartKl: string | null
  avklartSom: string | null
  /** Datoene som kan gjenopprettes nå: fjernet, fra i dag, og ledige eller med ferien stående uten godkjenning. */
  gjenopprettbare: IsoDate[]
  /** De av dem der ferien alt står i kalenderen: bare godkjenningen kommer tilbake (#1154). */
  utenGodkjenning: IsoDate[]
}

/** Et vedtak i arkivet. */
export interface Ferievedtak {
  id: string
  medarbeider: string
  art: Onskeart
  beslutning: 'godkjent' | 'avvist'
  fra: IsoDate
  til: IsoDate
  datoer: IsoDate[]
  vedtattSom: string | null
  vedtattKl: string
  opphevetSom: string | null
  opphevetKl: string | null
  /** Vedtaket dette omgjorde. */
  erstatter: string | null
  /** Vedtaket som omgjorde dette. */
  erstattetAv: string | null
  /** Medarbeideren har fjernet markeringen av avslaget. */
  avslagSlettet: boolean
  /** Datoene en omgjøring rører nå (tom: kan ikke omgjøres). */
  omgjorbare: IsoDate[]
}

export interface Feriearkiv {
  vedtak: Ferievedtak[]
  saker: Feriesak[]
}

const datoliste = (v: unknown): IsoDate[] => liste(v).flatMap((d) => dato(d) ?? [])

function lesSak(v: unknown): Feriesak | null {
  const o = objekt(v)
  const vt = objekt(o.vedtak)
  const id = tekst(o.id)
  const medarbeider = tekst(o.medarbeider)
  const vid = tekst(vt.id)
  const fra = dato(vt.fra)
  const til = dato(vt.til)
  if (!id || !medarbeider || !vid || !fra || !til || (vt.art !== 'onske' && vt.art !== 'ferie')) return null
  return {
    id,
    medarbeider,
    vedtak: { id: vid, art: vt.art, fra, til, datoer: datoliste(vt.datoer) },
    fjernet: datoliste(o.fjernet),
    gjenopprettet: datoliste(o.gjenopprettet),
    kl: tekst(o.kl) ?? '',
    endretSom: tekst(o.endret_som),
    avklartKl: tekst(o.avklart_kl),
    avklartSom: tekst(o.avklart_som),
    gjenopprettbare: datoliste(o.gjenopprettbare),
    utenGodkjenning: datoliste(o.uten_godkjenning),
  }
}

function lesVedtak(v: unknown): Ferievedtak | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const medarbeider = tekst(o.medarbeider)
  const fra = dato(o.fra)
  const til = dato(o.til)
  if (!id || !medarbeider || !fra || !til || (o.art !== 'onske' && o.art !== 'ferie') || (o.beslutning !== 'godkjent' && o.beslutning !== 'avvist')) return null
  return {
    id,
    medarbeider,
    art: o.art,
    beslutning: o.beslutning,
    fra,
    til,
    datoer: datoliste(o.datoer),
    vedtattSom: tekst(o.vedtatt_som),
    vedtattKl: tekst(o.vedtatt_kl) ?? '',
    opphevetSom: tekst(o.opphevet_som),
    opphevetKl: tekst(o.opphevet_kl),
    erstatter: tekst(o.erstatter),
    erstattetAv: tekst(o.erstattet_av),
    avslagSlettet: o.avslag_slettet === true,
    omgjorbare: datoliste(o.omgjorbare),
  }
}

export const lesSaker = (v: unknown): Feriesak[] => liste(v).flatMap((x) => lesSak(x) ?? [])

export function lesArkiv(v: unknown): Feriearkiv {
  const o = objekt(v)
  return { vedtak: liste(o.vedtak).flatMap((x) => lesVedtak(x) ?? []), saker: lesSaker(o.saker) }
}

/** De åpne oppfølgingssakene, eldste først. */
export const hentFeriesaker = (fagmiljo: string): Promise<Feriesak[]> => kall('personal_ferie_saker', { fagmiljo }, lesSaker)

/** «Avklart»: gir om saken ble avklart nå (`false`: alt avklart av en annen). */
export const avklarFeriesak = (fagmiljo: string, sak: string): Promise<boolean> => kall('personal_avklar_feriesak', { fagmiljo, sak }, (v) => v === true)

/** Gjenoppretter ferien på datoene som ble vist; er noe endret siden, `Kalenderfeil.konflikt`. */
export const gjenopprettFeriesak = (fagmiljo: string, sak: string, datoer: readonly IsoDate[]): Promise<Feriesak | null> =>
  kall('personal_gjenopprett_feriesak', { fagmiljo, sak, datoer }, lesSak)

/** Vedtakene og de avklarte sakene som gjelder datoer i tidsrommet (høyst 800 dager). */
export const hentFeriearkiv = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Feriearkiv> => kall('personal_ferie_arkiv', { fagmiljo, fra, til }, lesArkiv)

/** Hva et vedtak kan omgjøres til. */
export type Omgjoring = 'godkjent' | 'avvist' | 'ikke_vurdert'

/** Omgjør vedtaket på datoene som ble vist; er vedtaket alt omgjort eller kalenderen endret siden, `Kalenderfeil.konflikt`. */
export const omgjorFerievedtak = (fagmiljo: string, vedtak: string, beslutning: Omgjoring, datoer: readonly IsoDate[]): Promise<void> =>
  kall('personal_omgjor_ferievedtak', { fagmiljo, vedtak, beslutning, datoer }, () => undefined)

/** Det bemanningen trenger utover kalenderen: stillingene per dag og seriedekningen. */
export interface Stillingsgrunnlag {
  stillinger: Map<string, Stillingsperiode[]>
  /** Til og med hvilken dato de gjentakende statusene står i kalenderen; null uten serier i drift. */
  seriedekning: IsoDate | null
}

/** Stillingen per dag (#602) for medarbeiderne med konto i tidsrommet (høyst 400 dager), og seriedekningen, til bemanningen. */
export const hentStillingsperioder = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Stillingsgrunnlag> =>
  kall('personal_stillingsperioder', { fagmiljo, fra, til }, (v) => {
    const o = objekt(v)
    const dekning = tekst(o.seriedekning)
    return { stillinger: lesStillinger(o.stillinger), seriedekning: dekning && isIsoDate(dekning) ? dekning : null }
  })
