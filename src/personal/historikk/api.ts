/**
 * Kallene for endringshistorikken og gjenopprettingen (#957,
 * docs/personal-database.md «Endringshistorikken og gjenopprettingen»):
 * historikken for én registrering, den samlede oversikten, og lagringen av en
 * gjenoppretting. Databasen kontrollerer rollen ved hvert kall (lokale
 * administratorer og vaktplanansvarlige) og skjermer fritaket; det som leses
 * her, er radene slik de står, og `@delt/personal/historikk` gjør dem om til
 * det brukeren ser.
 */
import type {
  Aktor,
  Celletilstand,
  Gjenopprettingsmerke,
  Gjenopprettingsomfang,
  Gjenopprettingsrad,
  Historikkdata,
  Loggrad,
  Naacelle,
  Opphav,
  Publiseringsrad,
  Registreringsdata,
  Seriebilde,
  Seriehendelse,
} from '@delt/personal/historikk'
import type { Periodevalg } from '@delt/personal/periodeplan'
import type { Seriedel, Serieunntak } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { kall as les } from '../kalender/api'
import { liste, objekt, tall, tekst } from '../kalender/data'
import { kall, lesDel } from '../gjentakelse/statusserieapi'
import { lesPeriodesvar, type Periodekall, type Periodesvar } from '../perioder/periodelagring'

const OPPHAV = new Set<string>(['fordeling', 'aktivitet', 'gjentakelse', 'system'])
const HENDELSER = new Set<string>(['endring', 'unntak', 'gjenopprettet', 'utvidelse', 'avsluttet'])
const OMFANG = new Set<string>(['dag', 'periode', 'forekomst', 'fremtidige', 'gjentakelse'])
const UNNTAK = new Set<string>(['utelatt', 'slettet', 'endret', 'hoppet_over'])
const ROLLER = new Set<string>(['localAdmin', 'planner'])

function lesTilstand(v: unknown): Celletilstand | undefined {
  const o = objekt(v)
  const status = tekst(o.status)
  if (!status) return undefined
  const t = objekt(o.tid)
  const start = tall(t.start)
  const end = tall(t.end)
  const merknad = tekst(o.merknad)
  return {
    status,
    ...(start !== null && end !== null ? { tid: { start, end } } : {}),
    ...(merknad ? { merknad } : {}),
    ...(o.laast === true ? { laast: true } : {}),
    ...(o.fritak === true ? { fritak: true } : {}),
  }
}

function lesRad(v: unknown): Loggrad | null {
  const o = objekt(v)
  const id = tall(o.id)
  const medarbeider = tekst(o.medarbeider)
  const dato = tekst(o.dato)
  const kl = tekst(o.kl)
  if (id === null || !medarbeider || !dato || !kl) return null
  const aktor = tall(o.aktor)
  const opphav = tekst(o.opphav)
  const foer = lesTilstand(o.foer)
  const etter = lesTilstand(o.etter)
  return {
    id,
    medarbeider,
    dato,
    kl,
    ...(aktor !== null ? { aktor } : {}),
    ...(opphav && OPPHAV.has(opphav) ? { opphav: opphav as Opphav } : {}),
    ...(foer ? { foer } : {}),
    ...(etter ? { etter } : {}),
  }
}

function lesAktor(v: unknown): Aktor {
  const o = objekt(v)
  const medarbeider = tekst(o.medarbeider)
  const navn = tekst(o.navn)
  const rolle = tekst(o.rolle)
  return { ...(medarbeider ? { medarbeider } : {}), ...(navn ? { navn } : {}), ...(rolle && ROLLER.has(rolle) ? { rolle: rolle as Aktor['rolle'] } : {}) }
}

function lesBilde(v: unknown): Seriebilde | null {
  const o = objekt(v)
  const serie = tekst(o.serie)
  const medarbeider = tekst(o.medarbeider)
  const kl = tekst(o.kl)
  const hendelse = tekst(o.hendelse)
  if (!serie || !medarbeider || !kl || !hendelse || !HENDELSER.has(hendelse)) return null
  const dato = tekst(o.dato)
  const deler = Array.isArray(o.deler) ? o.deler.map(lesDel) : null
  // En del som ikke lar seg lese, gjør hele bildet ukjent: det vises ikke som noe annet enn det var.
  if (deler?.some((d) => !d)) return null
  const unntak = liste(o.unntak).flatMap((u): Pick<Serieunntak, 'dato' | 'art'>[] => {
    const x = objekt(u)
    const d = tekst(x.dato)
    const art = tekst(x.art)
    return d && art && UNNTAK.has(art) ? [{ dato: d, art: art as Serieunntak['art'] }] : []
  })
  return { serie, medarbeider, kl, hendelse: hendelse as Seriehendelse, ...(dato ? { dato } : {}), ...(deler ? { deler: deler as Seriedel[], unntak } : {}) }
}

function lesPublisering(v: unknown): Publiseringsrad | null {
  const o = objekt(v)
  const kl = tekst(o.kl)
  const trukket = tekst(o.trukket)
  return kl ? { kl, ...(trukket ? { trukket } : {}) } : null
}

function lesGjenoppretting(v: unknown): Gjenopprettingsrad | null {
  const o = objekt(v)
  const medarbeider = tekst(o.medarbeider)
  const kl = tekst(o.kl)
  const omfang = tekst(o.omfang)
  const fra = tekst(o.fra)
  const tilstand = tekst(o.tilstand)
  if (!medarbeider || !kl || !omfang || !OMFANG.has(omfang) || !fra || !tilstand) return null
  const til = tekst(o.til)
  return { medarbeider, kl, omfang: omfang as Gjenopprettingsomfang, fra, ...(til ? { til } : {}), tilstand, ...(o.foer === true ? { foer: true } : {}) }
}

function lesHistorikkdata(v: unknown): Historikkdata {
  const o = objekt(v)
  return {
    rader: liste(o.rader).flatMap((r) => lesRad(r) ?? []),
    aktorer: liste(o.aktorer).map(lesAktor),
    serier: liste(o.serier).flatMap((b) => lesBilde(b) ?? []),
    publiseringer: liste(o.publiseringer).flatMap((p) => lesPublisering(p) ?? []),
    gjenopprettinger: liste(o.gjenopprettinger).flatMap((g) => lesGjenoppretting(g) ?? []),
  }
}

function lesCelle(v: unknown): Naacelle | null {
  const o = objekt(v)
  const dato = tekst(o.dato)
  const t = lesTilstand(v)
  if (!dato || !t) return null
  const serie = tekst(o.serie)
  const aktivitet = tekst(o.aktivitet)
  return { dato, ...t, ...(serie ? { serie } : {}), ...(aktivitet ? { aktivitet } : {}) }
}

/** Svaret fra `personal_registreringshistorikk`. Kaster når det mangler det historikken bygger på. */
export function lesRegistreringsdata(v: unknown): Registreringsdata {
  const o = objekt(v)
  const medarbeider = tekst(o.medarbeider)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  if (!medarbeider || !fra || !til) throw new Error('Historikken har feil form.')
  return { ...lesHistorikkdata(v), medarbeider, fra, til, celler: liste(o.celler).flatMap((c) => lesCelle(c) ?? []) }
}

/** Historikken for registreringen medarbeideren har (eller ikke har) i tidsrommet. */
export const hentRegistreringshistorikk = (fagmiljo: string, medarbeider: string, fra: IsoDate, til: IsoDate): Promise<Registreringsdata> =>
  les('personal_registreringshistorikk', { fagmiljo, medarbeider, fra, til }, lesRegistreringsdata)

/** Søket i den samlede oversikten: når endringene ble gjort (til, men ikke med), og valgfritt hvem og hvilke datoer de gjelder. */
export interface Historikksok {
  kl_fra: string
  kl_til: string
  medarbeidere?: string[]
  dato_fra?: IsoDate
  dato_til?: IsoDate
  grense?: number
}

/** Svaret fra `personal_endringshistorikk`: radene i tidsrommet som faktisk er med, og hvor neste henting begynner. */
export interface Endringshistorikk extends Historikkdata {
  klFra: string
  klTil: string
  /** Tidspunktet neste henting går til (som `kl_til`); uten: alt i tidsrommet er med. */
  neste?: string
}

export function lesEndringshistorikk(v: unknown): Endringshistorikk {
  const o = objekt(v)
  const klFra = tekst(o.kl_fra)
  const klTil = tekst(o.kl_til)
  if (!klFra || !klTil) throw new Error('Historikken har feil form.')
  const neste = tekst(o.neste)
  return { ...lesHistorikkdata(v), klFra, klTil, ...(neste ? { neste } : {}) }
}

export const hentEndringshistorikk = (fagmiljo: string, sok: Historikksok): Promise<Endringshistorikk> => les('personal_endringshistorikk', { fagmiljo, sok }, lesEndringshistorikk)

/**
 * Lagrer en gjenoppretting: periodeendringene i én transaksjon, med
 * henvisningen til tilstanden som ble valgt (`personal_gjenopprett`). `tomme`
 * er datoene en ny serie skal stå uten (`Periodeendring.tomme`). Feilene er de
 * samme som for en vanlig periodeendring.
 */
export const gjenopprettPerioder = (
  fagmiljo: string,
  deler: readonly { endring: Periodekall; valg: Periodevalg | null; tomme?: readonly IsoDate[] }[],
  merke: Gjenopprettingsmerke,
): Promise<Periodesvar[]> =>
  kall('personal_gjenopprett', { fagmiljo, endringer: deler, gjenoppretting: merke }, (v) => liste(v).map(lesPeriodesvar))
