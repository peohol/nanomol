/**
 * Kallene for ferieplanleggingen (#1041, docs/personal-database.md
 * «Ferieplanleggingen»): ønskene med de foreløpige vurderingene, én vurdering
 * om gangen og den samlede bekreftelsen, og utpekingen av de ferieansvarlige.
 * Databasen kontrollerer ferieansvaret, revisjonene og datoene på hvert kall:
 * `Kalenderfeil.konflikt` er en vurdering eller et ønske som er endret siden
 * det ble hentet, og `FinnesIkke` er funksjonen som er slått av.
 */
import type { Onskeart, Onskedel, Vurdering } from '@delt/personal/ferie'
import type { IsoDate } from '@delt/personal/types'
import { kall } from '../kalender/api'
import { liste, objekt, tall, tekst } from '../kalender/data'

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
