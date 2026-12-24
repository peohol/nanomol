/**
 * Grunnlaget for søket i hele kunnskapsbasen: alle de publiserte sidene,
 * lest i én omgang og indeksert med den samme koden som søket på én side.
 *
 * Dataene kommer fra fem kilder, som leses hver for seg (se {@link lesSokeindeks}):
 *
 * - **sider**: `les_stoffsideversjoner` gir hver fagside med en versjon, og
 *   `les_stoffer_utvalg` sidene selv, noen få om gangen ({@link SIDER_PER_KALL}),
 *   på samme form som `les_stoff`, men figurene uten SVG-en (`attrs.svg` er
 *   tom): søket trenger bare bildeteksten. Bare sidene som mangler eller har
 *   fått ny versjon, leses.
 * - **preparater** og **interaksjoner**: `les_preparatsok` og
 *   `les_interaksjonssok` gir bare navnene søket finner — preparatnavnene per
 *   legemiddelform og det hver interaksjon er med — for hver side, med de
 *   samme preparatene og interaksjonene som seksjonene på siden viser.
 * - **cypinfo**: `les_cypinfo` gir CYPinfos anbefalinger for alle
 *   legemidlene sidene er koblet til, i noen få kall. Hver side får sin del
 *   (`cypinfoFor`). Kilden gis ikke når CYPinfo er stanset
 *   (`lagCypinfosokOmIBruk`).
 * - **laboratorier**: `les_laboratoriesok` gir navnene og metodene i
 *   analysene fra Farmakologiportalen for alle forbindelsene i registeret, og
 *   hver side får de samme analysene som seksjonen på siden viser.
 *
 * Før sidene selv er lest, finner søket dem med navnet: navnene på de
 * publiserte fagsidene står i stoffregisteret (`les_stoffregister`), som er
 * lite og svarer raskt, mens innholdet er stort. Uten dette ventet et søk
 * på et stoffnavn på hele innholdet første gang.
 *
 * Indeksen bygges i korte strekk når nettleseren er ledig
 * ({@link indekserStykkevis}), så et klikk eller et tastetrykk, og det appen
 * gjør for det, ikke venter på den.
 *
 * Det som er lest, lagres i nettleseren, og neste gang vises det med én gang.
 * `sokedata_versjoner` sier hvilke kilder som er endret siden, og bare de
 * leses på nytt; for sidene sier versjonen av hver side hvilke. Det lagrede
 * gjelder på tvers av nye versjoner av appen, til formen på det endres
 * ({@link LAGERFORMAT}). Feiler en kilde, prøves den igjen et par ganger;
 * feiler den fortsatt, brukes det som er lagret fra før, og ellers står den i
 * {@link Kunnskapsbase.mangler}. De andre kildene er med uansett. En kilde
 * som databasen ikke rakk å svare for (tidsavbrudd eller 5xx), prøves ikke
 * igjen før det er gått en stund ({@link Sokekilder.hviler}).
 *
 * Hvert treff er et stoff i stoffregisteret. Aliasene i registeret er andre
 * veier til det samme stoffet (se `stoffidentitet` i `sok.ts`). Laboratorienes
 * analyttkoder er ikke med: de hører til fortolkningen (`docs/domener.md`).
 *
 * Rangeringen skjer bare i `sok.ts`; databasen gir bare innholdet.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Mellomlager } from '../auth/mellomlager'
import { erOverbelastet, Overbelastet } from '../auth/databasefeil'
import { byggSidemodell, type Sidemodell } from './stoffside'
import { tilFeil } from './lagring'
import { konsentrasjonstekst } from './riktekst'
import { TOM_STOFFSIDE, type Stoffsidedata, type Utgave } from './lesing'
import type { Referanseinnhold, Tilstand } from './modell'
import { indekserSide, lagSokeindeks, stoffidentitet, type Sokedokument, type Sokeindeks, type Tilleggstekst } from './sok'
import { byggStoffregister, STOFFREGISTERDATA, type Registerdata, type Stoffoppforing } from '../domain/stoffregister'
import type { Interaksjonssokerad, Legemiddelsok, Preparatsokerad } from '../legemiddeldata/lesing'
import {
  interaksjonerFraSok,
  interaksjonstekster,
  koblede,
  preparatformerFraSok,
  preparattekster,
} from '../legemiddeldata/stoffside'
import { cypinfoFor, slaSammenIder, type Cypinfosok, type Cypinfoutvalg } from '../cypinfo/lesing'
import { byggCypinfovisning, cypinfoForesporsel, cypinfosoketekster } from '../cypinfo/stoffside'
import type { Labsokedata, Labsokleser } from '../farmakologiportalen/lesing'
import { alleLabkomponenter, labsoketeksterFor } from '../farmakologiportalen/stoffside'
import { finnGrensekort, grenserFor, grensesoketekster } from '../kjoreevne/fasteGrenser'

/** Kildene søket leser, hver for seg. */
export type Sokekilde = 'sider' | 'preparater' | 'interaksjoner' | 'cypinfo' | 'laboratorier'

/** Kildene som ikke kunne leses, med feilen. */
export type Manglende = Partial<Record<Sokekilde, string>>

/** Søkedata per side, etter virkestoffene siden er koblet til ({@link koblingsnokkel}). */
export type Perkobling<T> = ReadonlyMap<string, readonly T[]>

/** Alt søket i kunnskapsbasen indekserer. Det som mangler, er ikke lest (ennå). */
export interface Kunnskapsbase {
  sider: Stoffsidedata[]
  /**
   * De publiserte fagsidene i databasen, bare med navnet, til sidene selv er
   * lest. Søket finner dem da med navnet og aliasene, som et stoff uten side.
   */
  stoffer?: readonly Stoffoppforing[]
  /** Preparatnavnene på hver side. */
  preparater?: Perkobling<Preparatsokerad> | null
  /** Interaksjonene på hver side. */
  interaksjoner?: Perkobling<Interaksjonssokerad> | null
  /** CYPinfos anbefalinger for alle legemidlene sidene er koblet til. */
  cypinfo?: Cypinfoutvalg | null
  /** Laboratorieanalysene fra Farmakologiportalen for alle forbindelsene i registeret. */
  laboratorier?: Labsokedata | null
  /** Kildene som ikke kunne leses. */
  mangler?: Manglende
}

/** Når hver kilde sist ble endret i databasen (`sokedata_versjoner`). */
export interface Sokedataversjoner {
  sider?: string
  fest?: string
  cypinfo?: string
  laboratorier?: string
}

const VERSJONSNOKLER = ['sider', 'fest', 'cypinfo', 'laboratorier'] as const satisfies readonly (keyof Sokedataversjoner)[]

/** En fagside i databasen med versjonen av den: endres når noe i det `les_stoff` gir for siden, endres. */
export interface Sideversjon {
  id: string
  versjon: string
}

export interface Sideleser {
  /** Hver stoffside i én tilstand, alfabetisk, med versjonen. Leser ikke innholdet. */
  lesVersjoner(tilstand: Tilstand): Promise<Sideversjon[]>
  /** Stoffsidene med disse ID-ene, høyst {@link SIDER_PER_KALL} om gangen. */
  lesSider(tilstand: Tilstand, ider: readonly string[]): Promise<Stoffsidedata[]>
}

/**
 * Så mange sider leses i hvert kall. Alle sidene i ett kall rakk ikke
 * databasen å svare på (#696); åtte sider er godt under ett sekund også når
 * den er presset (målt i produksjonen 20.12.2026: 0,1–0,5 s for 1,3 MB).
 * Databasen tar høyst 25.
 */
export const SIDER_PER_KALL = 8

const bolker = <T,>(liste: readonly T[], storrelse: number): T[][] =>
  Array.from({ length: Math.ceil(liste.length / storrelse) }, (_, i) => liste.slice(i * storrelse, (i + 1) * storrelse))

/** Det søket leser fra. Uten en kilde er dataene fra den ikke med. */
export interface Sokekilder {
  sider: Sideleser
  /** Navnene på de publiserte fagsidene, lest før sidene selv (stoffregisteret). */
  stoffer?: (() => Promise<readonly Stoffoppforing[]>) | null
  legemidler?: Legemiddelsok | null
  /** CYPinfo, bare for dem som ser CYPinfo på fagsidene. */
  cypinfo?: Cypinfosok | null
  laboratorier?: Pick<Labsokleser, 'les'> | null
  /** Versjonene. Uten dem leses alt på nytt, og det lagrede brukes bare til det er lest. */
  versjoner?: (() => Promise<Sokedataversjoner>) | null
  /** Hvor det som er lest, lagres til neste gang. */
  mellomlager?: Mellomlager | null
  /** Ventetidene før hvert nytt forsøk når en kilde feiler, i millisekunder. */
  ventetider?: readonly number[]
  /** Hvor lenge de andre kildene venter på én som ikke svarer ({@link KILDEFRIST_MS}). */
  kildefrist?: number
  /**
   * Kildene databasen ikke rakk å svare for ({@link Overbelastet}), med
   * feilen og når de tidligst leses igjen ({@link HVILETID_MS} etter feilen).
   * Den som leser, fører dem inn her: en database som ikke rekker å svare,
   * hjelpes ikke av flere spørsmål. Appen har én slik liste så lenge den er
   * åpen, og tømmer den når brukeren selv ber om et nytt forsøk. Uten listen
   * hviler ingen kilder.
   */
  hviler?: Hvilende
}

/** Kildene som ikke leses igjen før tiden er ute ({@link Sokekilder.hviler}). */
export type Hvilende = Map<Sokekilde, { feil: string; til: number }>

/**
 * Hvor lenge en kilde hviler etter at databasen ikke rakk å svare. Like lenge
 * som det går før søket ellers ser etter endringer (`SJEKK_ENDRINGER_ETTER_MS`
 * i `useSokeindeks`), så det som er lagret fra før, ikke blir stående lenger
 * enn det.
 */
export const HVILETID_MS = 10 * 60_000

/** Formen `les_stoffer_utvalg` gir: sidene, og referansene de siterer, én gang. */
interface Samletlesing {
  sider: (Omit<Stoffsidedata, 'referanser'> & { referanser: string[] })[]
  referanser: Utgave<Referanseinnhold>[]
}

export function lagSideleser(klient: SupabaseClient): Sideleser {
  async function kall<T>(funksjon: string, argumenter: Record<string, unknown>): Promise<T | null> {
    const { data, error, status } = await klient.rpc(funksjon, argumenter)
    if (error) throw erOverbelastet(error, status) ? new Overbelastet(tilFeil(error).message) : tilFeil(error)
    return (data ?? null) as T | null
  }
  return {
    async lesVersjoner(tilstand) {
      const versjoner = (await kall<Sideversjon[]>('les_stoffsideversjoner', { sidetilstand: tilstand })) ?? []
      return versjoner.map(({ id, versjon }) => ({ id, versjon }))
    },
    async lesSider(tilstand, ider) {
      const svar = await kall<Partial<Samletlesing>>('les_stoffer_utvalg', { sidetilstand: tilstand, sider: ider })
      const { sider = [], referanser = [] } = svar ?? {}
      const perId = new Map(referanser.map((r) => [r.id, r]))
      return sider.map((side) => ({
        ...TOM_STOFFSIDE,
        ...side,
        referanser: side.referanser.flatMap((id) => perId.get(id) ?? []),
      }))
    },
  }
}

export function lagVersjonsleser(klient: SupabaseClient): () => Promise<Sokedataversjoner> {
  return async () => {
    const { data, error } = await klient.rpc('sokedata_versjoner', {})
    if (error) throw tilFeil(error)
    const svar = (data ?? {}) as Record<string, unknown>
    return Object.fromEntries(
      VERSJONSNOKLER.flatMap((k) => (typeof svar[k] === 'string' ? [[k, svar[k]]] : [])),
    )
  }
}

/** Ventetidene før nye forsøk når ikke annet er gitt: ett sekund, så fire. */
const VENTETIDER = [1000, 4000]

/**
 * De andre kildene (preparatene, interaksjonene, CYPinfo og laboratoriene)
 * leses én om gangen: startet samtidig nådde de tre fra FEST tidsgrensen
 * omtrent hver annen gang i produksjonen (7 av 13, 20.12.2026), hver på
 * 8–11 s, på en database der samtidige kall er det som gir de lange
 * ventetidene. Svarer ikke en kilde innen denne fristen, startes den neste
 * likevel, og svaret fra den første tas med når det kommer. Litt over
 * databasens egen tidsgrense, så en kilde som når den, vanligvis har svart
 * med en feil før fristen.
 */
export const KILDEFRIST_MS = 10_000

/** Venter på `lesing`, men høyst `ms` millisekunder. Lesingen fortsetter etterpå. */
function hoyst(lesing: Promise<unknown>, ms: number): Promise<void> {
  let klokke: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    lesing.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((ok) => (klokke = setTimeout(ok, ms))),
  ]).finally(() => clearTimeout(klokke))
}

/** Nøkkelen til en sides søkedata fra FEST: virkestoffene den er koblet til. */
export function koblingsnokkel(koblet: readonly string[]): string {
  return [...new Set(koblet)].sort().join(' ')
}

/* --- Kildene ---------------------------------------------------------------- */

type Tillegg = Exclude<Sokekilde, 'sider'>

interface Tilleggsdata {
  preparater: Perkobling<Preparatsokerad>
  interaksjoner: Perkobling<Interaksjonssokerad>
  cypinfo: Cypinfoutvalg
  laboratorier: Labsokedata
}

interface Tilleggskilde<K extends Tillegg> {
  /** Versjonen som sier om de lagrede dataene fortsatt gjelder. */
  versjon: keyof Sokedataversjoner
  /** Det dataene leses for: tom når ingen side er koblet til kilden. */
  inndata(sider: readonly Stoffsidedata[]): string[]
  /** Lesingen, eller `null` når kilden ikke er gitt. */
  leser(kilder: Sokekilder): ((inndata: string[]) => Promise<Tilleggsdata[K]>) | null | undefined
}

const koblingene = (sider: readonly Stoffsidedata[]) =>
  [...new Set(sider.map((s) => koblingsnokkel(koblede(modellFor(s)))).filter(Boolean))].sort()

/** ID-ene CYPinfo leses for på siden, som på siden selv (`useCypinfo`): FEST-koblingen og koblingslisten for sidens navn. */
const cypinfoiderFor = (side: Stoffsidedata) => slaSammenIder(cypinfoForesporsel(koblede(modellFor(side)), side.stoff?.navn ?? ''))

const cypinfoidene = (sider: readonly Stoffsidedata[]) => [...new Set(sider.flatMap(cypinfoiderFor))].sort()

/** Svaret for hver kobling, med koblingen som nøkkel. */
async function perKobling<T>(
  nokler: readonly string[],
  les: (sider: string[][]) => Promise<T[][]>,
): Promise<Perkobling<T>> {
  const svar = await les(nokler.map((n) => n.split(' ')))
  return new Map(nokler.map((n, i) => [n, svar[i] ?? []]))
}

const TILLEGGSKILDER: { [K in Tillegg]: Tilleggskilde<K> } = {
  preparater: {
    versjon: 'fest',
    inndata: koblingene,
    leser: ({ legemidler }) => legemidler && ((nokler) => perKobling(nokler, (s) => legemidler.preparater(s))),
  },
  interaksjoner: {
    versjon: 'fest',
    inndata: koblingene,
    leser: ({ legemidler }) => legemidler && ((nokler) => perKobling(nokler, (s) => legemidler.interaksjoner(s))),
  },
  cypinfo: {
    versjon: 'cypinfo',
    inndata: cypinfoidene,
    leser: ({ cypinfo }) => cypinfo && ((ider) => cypinfo.les(ider)),
  },
  laboratorier: {
    versjon: 'laboratorier',
    // Koblingene til portalen står i registeret, ikke på sidene.
    inndata: () => alleLabkomponenter(),
    leser: ({ laboratorier }) => laboratorier && ((ider) => laboratorier.les(ider)),
  },
}

const TILLEGG = Object.keys(TILLEGGSKILDER) as Tillegg[]

/* --- Lesingen ----------------------------------------------------------------- */

/**
 * Formen på det som lagres i nettleseren. Det lagrede er svarene fra
 * databasen slik leserne gir dem, og gjelder på tvers av nye versjoner av
 * appen. Tallet økes når formen eller betydningen av noe som lagres, endres
 * (et nytt eller endret felt i svaret fra en av funksjonene, eller i måten en
 * leser gjør det om på): da leses alt på nytt én gang. `globaltSok.test.ts`
 * stopper en endring i formen som ikke har fått nytt tall.
 */
export const LAGERFORMAT = 1

/** Det som lagres per kilde: hva det ble lest for, versjonen, og dataene. */
interface Lagret<T> {
  format: number
  inndata: string
  versjon: string | null
  data: T
}

/**
 * Én fagside slik den er lagret, med versjonen den ble lest i. Sidene lagres
 * hver for seg, så en endret side ikke skriver alle de andre om igjen; under
 * `sider` står listen over dem (`Lagret<Sideversjon[]>`), i rekkefølge.
 */
interface Lagretside {
  format: number
  versjon: string
  data: Stoffsidedata
}

const lagernokkel = (kilde: Sokekilde) => `sok:${kilde}`
const sidenokkel = (tilstand: Tilstand, id: string) => `sok:side:${tilstand}:${id}`

const erLagretside = (verdi: unknown): verdi is Lagretside => {
  const { format, versjon, data } = (verdi ?? {}) as Partial<Lagretside>
  return format === LAGERFORMAT && typeof versjon === 'string' && typeof data === 'object' && data !== null
}

function melding(feil: unknown): string {
  return feil instanceof Error ? feil.message : String(feil)
}

async function medGjenforsok<T>(hent: () => Promise<T>, ventetider: readonly number[]): Promise<T> {
  for (let forsok = 0; ; forsok += 1) {
    try {
      return await hent()
    } catch (feil) {
      const vent = ventetider[forsok]
      if (vent === undefined || feil instanceof Overbelastet) throw feil
      await new Promise((ok) => setTimeout(ok, vent))
    }
  }
}

/**
 * Leser alt søket indekserer. `endret` får kunnskapsbasen hver gang mer er
 * kommet til: først det som var lagret fra forrige gang, så sidene, så hver
 * kilde etter hvert som den er lest.
 */
async function lesSokedata(
  kilder: Sokekilder,
  tilstand: Tilstand,
  endret?: (base: Kunnskapsbase) => void,
): Promise<Kunnskapsbase> {
  const lager = kilder.mellomlager ?? null
  const ventetider = kilder.ventetider ?? VENTETIDER
  const tilleggskilder = TILLEGG.flatMap((kilde) => {
    const les = TILLEGGSKILDER[kilde].leser(kilder)
    return les ? [{ kilde, les: les as (inndata: string[]) => Promise<unknown> }] : []
  })

  // Hver kilde leses fra lageret bare én gang.
  const lest = new Map<Sokekilde, Promise<unknown>>()
  async function fraLager<T>(kilde: Sokekilde, inndata: string): Promise<Lagret<T> | undefined> {
    if (!lager) return undefined
    if (!lest.has(kilde)) lest.set(kilde, lager.les(lagernokkel(kilde)).catch(() => undefined))
    const lagret = (await lest.get(kilde)) as Lagret<T> | undefined
    return lagret?.format === LAGERFORMAT && lagret.inndata === inndata ? lagret : undefined
  }

  /** Feilen kilden hviler med, når den ikke skal leses nå. */
  const hvilende = (kilde: Sokekilde): string | undefined => {
    const hvile = kilder.hviler?.get(kilde)
    return hvile && Date.now() < hvile.til ? hvile.feil : undefined
  }
  /** Leser med nye forsøk. En kilde databasen ikke rakk å svare for, hviler etterpå. */
  async function hentFra<T>(kilde: Sokekilde, hent: () => Promise<T>): Promise<T> {
    try {
      return await medGjenforsok(hent, ventetider)
    } catch (feil) {
      if (feil instanceof Overbelastet) kilder.hviler?.set(kilde, { feil: melding(feil), til: Date.now() + HVILETID_MS })
      throw feil
    }
  }

  /** Dataene fra en kilde: de lagrede når versjonen er den samme, ellers lest på nytt. */
  async function lesKilde<T>(
    kilde: Sokekilde,
    inndata: string,
    lagret: Lagret<T> | undefined,
    versjon: string | undefined,
    hent: () => Promise<T>,
  ): Promise<{ data: T } | { feil: string }> {
    if (lagret && versjon !== undefined && lagret.versjon === versjon) return { data: lagret.data }
    const utenSvar = (feil: string) => (lagret ? { data: lagret.data } : { feil })
    const hviler = hvilende(kilde)
    if (hviler !== undefined) return utenSvar(hviler)
    try {
      const data = await hentFra(kilde, hent)
      void lager?.skriv(lagernokkel(kilde), { format: LAGERFORMAT, inndata, versjon: versjon ?? null, data } satisfies Lagret<T>)
      return { data }
    } catch (feil) {
      return utenSvar(melding(feil))
    }
  }

  /**
   * Sidene: listen over dem med versjonene, og bare sidene som mangler eller
   * har fått ny versjon, lest noen få om gangen og lagret hver for seg. Det
   * som er lest, står også når resten feiler, så neste forsøk fortsetter der
   * dette slapp. En side som ikke kunne leses på nytt, står som den var
   * lagret; `feil` bare når en side mangler helt.
   */
  async function lesSidene(
    lagretListe: Lagret<Sideversjon[]> | undefined,
    lagrede: Map<string, Lagretside>,
    versjon: string | undefined,
  ): Promise<{ sider: Stoffsidedata[]; feil?: string }> {
    const iRekkefolge = (liste: readonly Sideversjon[]) => liste.flatMap((v) => lagrede.get(v.id)?.data ?? [])
    const ajour = (liste: readonly Sideversjon[]) => liste.every((v) => lagrede.get(v.id)?.versjon === v.versjon)
    const svar = (liste: readonly Sideversjon[], feil?: string) => ({
      sider: iRekkefolge(liste),
      ...(feil !== undefined && liste.some((v) => !lagrede.has(v.id)) && { feil }),
    })
    const forrige = lagretListe?.data ?? []
    if (lagretListe && versjon !== undefined && lagretListe.versjon === versjon && ajour(forrige)) return svar(forrige)
    const hviler = hvilende('sider')
    if (hviler !== undefined) return lagretListe ? svar(forrige, hviler) : { sider: [], feil: hviler }

    let liste: Sideversjon[]
    try {
      liste = await hentFra('sider', () => kilder.sider.lesVersjoner(tilstand))
    } catch (feil) {
      return lagretListe ? svar(forrige, melding(feil)) : { sider: [], feil: melding(feil) }
    }
    const versjonFor = new Map(liste.map((v) => [v.id, v.versjon]))
    let feil: string | undefined
    for (const ider of bolker(liste.filter((v) => lagrede.get(v.id)?.versjon !== v.versjon).map((v) => v.id), SIDER_PER_KALL)) {
      try {
        for (const data of await hentFra('sider', () => kilder.sider.lesSider(tilstand, ider))) {
          const id = data.stoff?.id
          const sideversjon = id === undefined ? undefined : versjonFor.get(id)
          if (id === undefined || sideversjon === undefined) continue
          const side: Lagretside = { format: LAGERFORMAT, versjon: sideversjon, data }
          lagrede.set(id, side)
          void lager?.skriv(sidenokkel(tilstand, id), side)
        }
      } catch (lesefeil) {
        feil = melding(lesefeil)
        break
      }
    }
    // Sider som er borte, tar ikke plass lenger.
    for (const { id } of forrige) if (!versjonFor.has(id)) void lager?.skriv(sidenokkel(tilstand, id), null)
    // Listen gjelder for versjonen bare når alle sidene er lest i den; ellers ses det etter igjen neste gang.
    void lager?.skriv(lagernokkel('sider'), {
      format: LAGERFORMAT,
      inndata: tilstand,
      versjon: ajour(liste) ? (versjon ?? null) : null,
      data: liste,
    } satisfies Lagret<Sideversjon[]>)
    return svar(liste, feil)
  }

  let base: Kunnskapsbase = { sider: [] }
  // Når lesingen er avsluttet, endres ingenting mer: et svar som kommer
  // etterpå (navnene), ville ellers gitt en delvis indeks etter den endelige.
  let avsluttet = false
  const sett = (endring: Partial<Kunnskapsbase>) => {
    if (avsluttet) return
    base = { ...base, ...endring }
    endret?.(base)
  }
  const avslutt = () => {
    avsluttet = true
    return base
  }

  /** Tilleggsdataene som er lagret for sidene slik de er nå. */
  async function lagredeTillegg(): Promise<Partial<Kunnskapsbase>> {
    const lagret = await Promise.all(
      tilleggskilder.map(async ({ kilde }) => {
        const inndata = TILLEGGSKILDER[kilde].inndata(base.sider)
        return [kilde, inndata.length > 0 ? (await fraLager(kilde, JSON.stringify(inndata)))?.data : undefined] as const
      }),
    )
    return Object.fromEntries(lagret.filter(([, data]) => data !== undefined))
  }

  // Det som er lagret fra forrige gang, kan søkes i med én gang.
  const lagretListe = await fraLager<Sideversjon[]>('sider', tilstand)
  const lagredeSider = new Map<string, Lagretside>()
  if (lager && lagretListe) {
    await Promise.all(
      lagretListe.data.map(async ({ id }) => {
        const side = await lager.les(sidenokkel(tilstand, id)).catch(() => undefined)
        if (erLagretside(side)) lagredeSider.set(id, side)
      }),
    )
  }
  if (lagredeSider.size > 0) {
    const lagrede = lagretListe!.data.flatMap((v) => lagredeSider.get(v.id)?.data ?? [])
    // Navnene først, som når ingenting er lagret: de er indeksert på et
    // øyeblikk, så et stoffnavn finnes mens innholdet indekseres. De er de
    // samme som i indeksen over sidene, så treffene på dem står fast.
    endret?.({ sider: [], stoffer: lagrede.flatMap((s) => s.stoff ?? []) })
    base = { sider: lagrede }
    sett(await lagredeTillegg())
  }

  // Navnene på sidene, lest høyst én gang: uten noe lagret kommer de først,
  // så søket finner sidene før innholdet er lest (det kan komme før eller
  // etter versjonene; sidene går foran det), og de leses også når noen av
  // sidene mangler etter lesingen under.
  let navnene: Promise<readonly Stoffoppforing[] | undefined> | undefined
  const lesNavnene = () => (navnene ??= Promise.resolve(kilder.stoffer?.()).catch(() => undefined))
  if (lagredeSider.size === 0 && kilder.stoffer) {
    void lesNavnene().then((stoffer) => {
      if (stoffer && base.sider.length === 0 && !base.stoffer) sett({ stoffer })
    })
  }

  const versjoner = (await kilder.versjoner?.().catch(() => null)) ?? {}

  const { sider, feil: sidefeil } = await lesSidene(lagretListe, lagredeSider, versjoner.sider)
  const mangler: Manglende = { ...(sidefeil !== undefined && { sider: sidefeil }) }
  // Mangler noen av sidene, finner søket dem fortsatt med navnet: lesingen
  // venter på navnene, også når de ikke ble lest først fordi noen av sidene
  // var lagret fra et tidligere forsøk.
  const medNavnene = async () => {
    const stoffer = await lesNavnene()
    if (stoffer && !base.stoffer) sett({ stoffer })
  }
  if (sider.length === 0 && sidefeil !== undefined) {
    sett({ mangler: { ...mangler } })
    await medNavnene()
    return avslutt()
  }
  if (sider.length !== base.sider.length || sider.some((side, i) => side !== base.sider[i]) || sidefeil !== undefined) {
    base = { sider, ...(sidefeil !== undefined && { mangler: { ...mangler }, stoffer: base.stoffer }) }
    sett(await lagredeTillegg())
  }

  const lesTillegg = async ({ kilde, les }: (typeof tilleggskilder)[number]) => {
    const definisjon = TILLEGGSKILDER[kilde]
    const liste = definisjon.inndata(base.sider)
    if (liste.length === 0) return
    const inndata = JSON.stringify(liste)
    const svar = await lesKilde(kilde, inndata, await fraLager(kilde, inndata), versjoner[definisjon.versjon], () =>
      les(liste),
    )
    if ('feil' in svar) {
      mangler[kilde] = svar.feil
      sett({ mangler: { ...mangler } })
    } else if (svar.data !== base[kilde]) {
      sett({ [kilde]: svar.data })
    }
  }

  const pagar: Promise<unknown>[] = sidefeil === undefined ? [] : [medNavnene()]
  // Én kilde om gangen, men ingen venter lenger enn fristen på en som ikke svarer.
  for (const tillegg of tilleggskilder) {
    const lesing = lesTillegg(tillegg)
    pagar.push(lesing)
    await hoyst(lesing, kilder.kildefrist ?? KILDEFRIST_MS)
  }
  await Promise.all(pagar)
  return avslutt()
}

/**
 * Leser alt søket indekserer: sidene i `tilstand`, og dataene fra de andre
 * kildene som er gitt.
 */
export function lesKunnskapsbase(kilder: Sokekilder, tilstand: Tilstand = 'publisert'): Promise<Kunnskapsbase> {
  return lesSokedata(kilder, tilstand)
}

/* --- Indekseringen ------------------------------------------------------------- */

/**
 * `lag` husket per objekt og nøkkel. Indeksen bygges på nytt hver gang en
 * kilde kommer til, og det som ikke er endret, gjøres da ikke om igjen.
 */
function husket<O extends object, R>(lag: (objekt: O, nokkel: string) => R): (objekt: O, nokkel: string) => R {
  const minne = new WeakMap<O, Map<string, R>>()
  return (objekt, nokkel) => {
    let perNokkel = minne.get(objekt)
    if (!perNokkel) minne.set(objekt, (perNokkel = new Map()))
    if (!perNokkel.has(nokkel)) perNokkel.set(nokkel, lag(objekt, nokkel))
    return perNokkel.get(nokkel)!
  }
}

const modeller = new WeakMap<Stoffsidedata, Sidemodell>()

function modellFor(side: Stoffsidedata): Sidemodell {
  let modell = modeller.get(side)
  if (!modell) modeller.set(side, (modell = byggSidemodell(side)))
  return modell
}

const preparatteksteneFor = husket((data: Perkobling<Preparatsokerad>, nokkel: string) =>
  preparattekster(preparatformerFraSok(data.get(nokkel) ?? [])),
)

const interaksjonsteksteneFor = husket((data: Perkobling<Interaksjonssokerad>, nokkel: string) =>
  interaksjonstekster(interaksjonerFraSok(data.get(nokkel) ?? [])),
)

const cypinfoteksteneFor = husket((utvalg: Cypinfoutvalg, nokkel: string) =>
  cypinfosoketekster(byggCypinfovisning(cypinfoFor(utvalg, JSON.parse(nokkel) as string[]))),
)

const labteksteneFor = husket((sokedata: Labsokedata, stoff: string) => labsoketeksterFor(stoff, sokedata))

/**
 * De faste grensene for påvirkning. De ligger i appen, ikke i databasen, så
 * tallene står som i forskriften uansett måleenhet.
 */
const grensetekster = (modell: Sidemodell, stoff: string) =>
  grensesoketekster(grenserFor(stoff), finnGrensekort(modell)?.id ?? null, konsentrasjonstekst)

/** Tekstene fra de andre kildene på én side, de samme som søket på siden får. */
function tilleggstekster(base: Kunnskapsbase, side: Stoffsidedata, stoff: string): Tilleggstekst[] {
  const modell = modellFor(side)
  const kobling = koblingsnokkel(koblede(modell))
  const cypinfoider = base.cypinfo ? cypinfoiderFor(side) : []
  return [
    ...(kobling && base.preparater ? preparatteksteneFor(base.preparater, kobling) : []),
    ...(kobling && base.interaksjoner ? interaksjonsteksteneFor(base.interaksjoner, kobling) : []),
    ...(cypinfoider.length > 0 && base.cypinfo ? cypinfoteksteneFor(base.cypinfo, JSON.stringify(cypinfoider)) : []),
    ...labtekster(base, stoff),
    ...grensetekster(modell, stoff),
  ]
}

/** Laboratorieanalysene er knyttet til stoffet, ikke til siden, og vises også for et stoff uten publisert side. */
function labtekster(base: Kunnskapsbase, stoff: string): Tilleggstekst[] {
  return base.laboratorier ? labteksteneFor(base.laboratorier, stoff) : []
}

export interface Indekseringsvalg {
  /** Stoffregisteret sidene hører til. Når det ikke er gitt: stoffene i datafilen. */
  registerdata?: Registerdata
  /**
   * Om noen venter på indeksen nå (søket har fokus eller et søk står i
   * feltet). Da bygges den uten å vente på at nettleseren blir ledig
   * ({@link indekserStykkevis}). Spørres for hvert strekk.
   */
  haster?: () => boolean
}

const TOM_MODELL = byggSidemodell(TOM_STOFFSIDE)

/**
 * Søkedokumentene for hele kunnskapsbasen: hvert stoff i stoffregisteret —
 * med stoffsidene i databasen som registeret ikke kjenner — indeksert med
 * `indekserSide`, som på siden selv. Stoffene står alfabetisk, så like gode
 * treff kommer i en fast rekkefølge.
 *
 * Et stoff uten side i databasen indekseres med navnet, aliasene og
 * laboratorieanalysene, så søket finner det som menyen og siden gjør. En side
 * i databasen hvis nøkkel er et alias for et stoff i registeret, er ikke en
 * egen side og indekseres ikke.
 */
export function indekserKunnskapsbase(base: Kunnskapsbase, valg: Indekseringsvalg = {}): Sokedokument[] {
  const { stoffer, dokumenterFor } = stoffdokumenter(base, valg)
  return stoffer.flatMap(dokumenterFor)
}

/** Stoffene som indekseres, i fast rekkefølge, og dokumentene for hvert av dem. */
function stoffdokumenter(base: Kunnskapsbase, { registerdata = STOFFREGISTERDATA }: Indekseringsvalg) {
  // Sidene som er lest, og navnene fra registeret for dem som ikke er det.
  const lest = base.sider.flatMap((s) => s.stoff ?? [])
  const lesteIder = new Set(lest.map((s) => s.id))
  const register = byggStoffregister([...lest, ...(base.stoffer ?? []).filter((s) => !lesteIder.has(s.id))], registerdata)
  const perSlug = new Map(base.sider.flatMap((s) => (s.stoff && s.infoside ? [[s.stoff.slug, s] as const] : [])))
  return {
    stoffer: register.stoffer,
    dokumenterFor: (stoff: (typeof register.stoffer)[number]): Sokedokument[] => {
      const data = perSlug.get(stoff.slug)
      const modell = data ? modellFor(data) : TOM_MODELL
      const identitet = stoffidentitet(stoff)
      return indekserSide(identitet, modell, data ? tilleggstekster(base, data, stoff.slug) : [...labtekster(base, stoff.slug), ...grensetekster(modell, stoff.slug)])
    },
  }
}

/**
 * Hvor lenge indekseringen arbeider i ett strekk før nettleseren slipper til.
 * En hel indeks tar flere hundre millisekunder på en treg maskin; i ett strekk
 * ville et klikk eller et tastetrykk da vente til den er ferdig.
 */
export const INDEKSERINGSSTREKK_MS = 12

/**
 * Strekket når noen venter på indeksen: lengre, så den blir fortere ferdig,
 * men ikke lenger enn at et tastetrykk i mellomtiden kjennes umiddelbart.
 * Mens appen starter, koster hver pause mer enn selve arbeidet.
 */
export const HASTESTREKK_MS = 50

/**
 * Hvor lenge indekseringen venter på at nettleseren blir ledig, før den
 * fortsetter likevel.
 */
const LENGSTE_PAUSE_MS = 500

/**
 * Venter til nettleseren er ledig: det brukeren gjør, og det appen henter og
 * viser for det, går foran indekseringen. Når noen venter på indeksen
 * (`haster`), er det den brukeren venter på: da slipper bare det som alt står
 * i kø — tastetrykk og tegning — til mellom strekkene. Mens appen starter, er
 * nettleseren sjelden ledig, og hver pause varte ellers opptil
 * {@link LENGSTE_PAUSE_MS}.
 */
const slippTil = (haster: boolean): Promise<void> =>
  new Promise((ok) => {
    if (!haster && typeof requestIdleCallback === 'function') requestIdleCallback(() => ok(), { timeout: LENGSTE_PAUSE_MS })
    else setTimeout(ok, 0)
  })

/**
 * Den samme indeksen som `lagSokeindeks(indekserKunnskapsbase(base))`, bygd i
 * strekk på høyst omtrent `strekk` millisekunder, hvert når nettleseren er
 * ledig. Når noen venter på den (`valg.haster`, spurt før hvert strekk), er
 * strekkene `hastestrekk` lange og kommer rett etter hverandre. Hvert stoff
 * indekseres for seg, så alt om en side står i samme del.
 */
export async function indekserStykkevis(
  base: Kunnskapsbase,
  valg: Indekseringsvalg = {},
  strekk = INDEKSERINGSSTREKK_MS,
  hastestrekk = HASTESTREKK_MS,
): Promise<Sokeindeks> {
  const { stoffer, dokumenterFor } = stoffdokumenter(base, valg)
  const deler: Sokeindeks[] = []
  let haster = valg.haster?.() ?? false
  let start = performance.now()
  for (const stoff of stoffer) {
    deler.push(lagSokeindeks(dokumenterFor(stoff)))
    if (performance.now() - start >= (haster ? hastestrekk : strekk)) {
      await slippTil(haster)
      haster = valg.haster?.() ?? false
      start = performance.now()
    }
  }
  return {
    dokumenter: deler.flatMap((d) => d.dokumenter),
    foldet: deler.flatMap((d) => d.foldet),
    nokler: deler.flatMap((d) => d.nokler),
    identitet: new Map(deler.flatMap((d) => [...d.identitet])),
  }
}

/** En søkeindeks med kildene som ikke kunne leses. */
export type Kunnskapsindeks = Sokeindeks & { mangler?: Manglende }

/**
 * Leser og indekserer hele kunnskapsbasen, klar til `sokGlobalt`.
 *
 * Søket venter ikke på noe: `delvis` får først en indeks over stoffene i
 * registeret — navnene og aliasene — så en over det som var
 * lagret fra forrige gang, og så en ny hver gang mer er lest. Det som er
 * lest, er det samme som i den endelige indeksen, så treffene på stoffene
 * står fast, og treffene fra de andre kildene kommer til under dem.
 */
export async function lesSokeindeks(
  kilder: Sokekilder,
  valg: Indekseringsvalg & { tilstand?: Tilstand } = {},
  delvis?: (indeks: Kunnskapsindeks) => void,
): Promise<Kunnskapsindeks> {
  const lager = kilder.mellomlager
  if (!lager) return lesOgIndekser(kilder, valg, delvis)
  let lagretBrukt = false
  const les: Mellomlager['les'] = async (nokkel) => {
    const verdi = await lager.les(nokkel)
    lagretBrukt ||= verdi !== undefined && verdi !== null
    return verdi
  }
  try {
    return await lesOgIndekser({ ...kilder, mellomlager: { les, skriv: lager.skriv } }, valg, delvis)
  } catch (feil) {
    // Lot det lagrede seg ikke bruke (en form koden ikke lenger kan lese),
    // leses alt fra databasen og skrives over, så feilen ikke blir stående.
    // Bare når noe lagret var i bruk, og bare én gang for lageret: en feil
    // som består, skyldes ikke det lagrede, og skal ikke lese alt på nytt
    // hver gang søket prøver igjen.
    if (!lagretBrukt || lestUtenLager.has(lager)) throw feil
    try {
      const indeks = await lesOgIndekser({ ...kilder, mellomlager: { les: async () => undefined, skriv: lager.skriv } }, valg, delvis)
      // Forsøket er brukt når alt er lest og det lagrede dermed skrevet over.
      // Manglet en kilde (den hviler, eller databasen svarte ikke), står det
      // ubrukelige igjen, og neste runde får prøve utenom lageret på nytt.
      if (!indeks.mangler) lestUtenLager.add(lager)
      return indeks
    } catch (igjen) {
      lestUtenLager.add(lager)
      throw igjen
    }
  }
}

/** Mellomlagrene som alt er forsøkt lest utenom én gang (se {@link lesSokeindeks}), så lenge appen er åpen. */
const lestUtenLager = new WeakSet<Mellomlager>()

async function lesOgIndekser(
  kilder: Sokekilder,
  valg: Indekseringsvalg & { tilstand?: Tilstand },
  delvis?: (indeks: Kunnskapsindeks) => void,
): Promise<Kunnskapsindeks> {
  const medMangler = (indeks: Sokeindeks, base: Kunnskapsbase): Kunnskapsindeks => ({
    ...indeks,
    ...(base.mangler && Object.keys(base.mangler).length > 0 && { mangler: base.mangler }),
  })
  delvis?.(medMangler(lagSokeindeks(indekserKunnskapsbase({ sider: [] }, valg)), { sider: [] }))
  // Én indeks om gangen, i den rekkefølgen dataene kom; den samme kunnskapsbasen
  // indekseres bare én gang, så den siste delvise er også den endelige. Kildene
  // kommer ofte tett etter hverandre: er det kommet en nyere kunnskapsbase før
  // turen kommer til en som venter, hoppes den over (`null`), så indeksen ikke
  // bygges én gang per kilde. Den første og den siste bygges alltid.
  let ko: Promise<unknown> = Promise.resolve()
  let nyeste: Kunnskapsbase | null = null
  const indekser = husketSiste((base: Kunnskapsbase) => {
    const forste = nyeste === null
    nyeste = base
    const indeks = ko.then(async () =>
      forste || nyeste === base ? medMangler(await indekserStykkevis(base, valg), base) : null,
    )
    ko = indeks.catch(() => undefined)
    return indeks
  })
  const base = await lesSokedata(
    kilder,
    valg.tilstand ?? 'publisert',
    delvis &&
      ((base) => {
        void indekser(base).then((indeks) => indeks && delvis(indeks), () => undefined)
      }),
  )
  // Den endelige er den nyeste, og er derfor aldri hoppet over.
  return (await indekser(base))!
}

/** `lag` som gir det samme svaret igjen når det kalles med det samme som sist. */
function husketSiste<A, R>(lag: (a: A) => R): (a: A) => R {
  let sist: { a: A; r: R } | null = null
  return (a) => {
    if (sist?.a !== a) sist = { a, r: lag(a) }
    return sist.r
  }
}
