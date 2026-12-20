/**
 * Vaktplankladden slik databasen gir den (`personal.kladd_json`: kladden,
 * publisert omfang og den siste publiseringen, docs/personal-database.md),
 * lest om til domenets kladd (`@delt/personal/kladd`), og endringene som gjør
 * den til en annen. Uten kall, så serveren bruker den samme lesingen
 * (`src/personal/fordeling`); kallene står i `kladd.ts`.
 */
import { sammeInnhold, type Kladd, type Kladdcelle, type Kladdforslag } from '@delt/personal/kladd'
import type { Uttrykkelig } from '@delt/personal/forlop'
import { cellIndex, cellKey } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, TimeRange } from '@delt/personal/types'
import { liste, lesOppforing, nokkelFor, objekt, tall, tekst } from './data'

/** Adressen til serverendepunktet for det automatiske forslaget (`api/personal-fordeling.js`). */
export const FORDELINGSADRESSE = '/api/personal-fordeling'

/** Den siste publiseringen, når den fortsatt kan trekkes tilbake. */
export interface SistePublisering {
  id: number
  /** Serverens tidspunkt for publiseringen og fristen for tilbaketrekking (ISO). */
  kl: string
  frist: string
  fra: IsoDate
  til: IsoDate
}

export interface Kladdsvar {
  publisertTil: IsoDate | null
  kladd: Kladd | null
  sistePublisering: SistePublisering | null
  /** De uttrykkelige periodene over fridager med dager i kladden (#951), per medarbeider. */
  uttrykkelige: UttrykkeligFor[]
}

/** En uttrykkelig periode over fridager for en medarbeider (#951, `personal.uttrykkelige_perioder`). */
export type UttrykkeligFor = Uttrykkelig & { medarbeider: string }

function lesCelle(v: unknown): Kladdcelle | null {
  const o = objekt(v)
  const personId = tekst(o.medarbeider)
  const date = tekst(o.dato)
  const revisjon = tall(o.revisjon)
  if (!personId || !date || revisjon === null) return null
  const ny = o.ny ? lesOppforing({ ...objekt(o.ny), revisjon }) : null
  // Alle registreringene kladdcellen erstatter (#1028); fra før bare den ene (`erstatter`).
  const kilde = Array.isArray(o.erstatter_alle) ? o.erstatter_alle : o.erstatter ? [o.erstatter] : []
  const erstatter = kilde.map(lesOppforing)
  if ((o.ny && !ny) || erstatter.some((x) => !x)) return null
  const lest = erstatter.flatMap((x) => (x ? [x] : []))
  return {
    personId,
    date,
    ny: ny?.entry ?? null,
    erstatter: lest.map((x) => x.entry),
    revisjon,
    erstatterRevisjoner: Object.fromEntries(lest.map((x) => [x.entry.id, x.versjon.revisjon])),
    konflikt: o.konflikt === true,
    // Statusene kladdcellen har sett ved siden av seg (#1108); mangler fra en eldre database.
    ...(Array.isArray(o.sett) ? { sett: o.sett.flatMap((x) => tekst(x) ?? []) } : {}),
  }
}

/** Det automatiske forslaget kladden kommer fra (P4c), med serverens vurdering av om det er foreldet. */
function lesForslag(v: unknown): Kladdforslag | null {
  const o = objekt(v)
  const r = objekt(o.request)
  const from = tekst(r.from)
  const to = tekst(r.to)
  const laget = tekst(o.laget)
  const celleklokke = tall(o.celleklokke)
  if (!from || !to || !laget || (r.mode !== 'repair' && r.mode !== 'new')) return null
  return {
    request: { from, to, mode: r.mode, allowPublished: r.allowPublished === true },
    notater: liste(o.notater).flatMap((n) => tekst(n) ?? []),
    laget,
    foreldet: o.foreldet === true,
    ...(celleklokke !== null ? { celleklokke } : {}),
  }
}

function lesKladd(v: unknown): Kladd | null {
  const o = objekt(v)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  const revisjon = tall(o.revisjon)
  if (!fra || !til || revisjon === null) return null
  const forslag = lesForslag(o.forslag)
  return {
    fra,
    til,
    tillatPublisert: o.tillatPublisert === true,
    revisjon,
    celler: liste(o.celler).flatMap((c) => lesCelle(c) ?? []),
    ...(forslag ? { forslag } : {}),
  }
}

function lesSistePublisering(v: unknown): SistePublisering | null {
  const o = objekt(v)
  const id = tall(o.id)
  const kl = tekst(o.kl)
  const frist = tekst(o.frist)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  return id !== null && kl && frist && fra && til ? { id, kl, frist, fra, til } : null
}

export function lesKladdsvar(v: unknown): Kladdsvar {
  const o = objekt(v)
  const uttrykkelige = liste(o.uttrykkelige).flatMap((x) => {
    const u = objekt(x)
    const [medarbeider, status, fra, til] = [tekst(u.medarbeider), tekst(u.status), tekst(u.fra), tekst(u.til)]
    return medarbeider && status && fra && til ? [{ medarbeider, status, fra, til }] : []
  })
  return { publisertTil: tekst(o.publisertTil), kladd: lesKladd(o.kladd), sistePublisering: lesSistePublisering(o.sistePublisering), uttrykkelige }
}

/** Det en ny kladdcelle har felles i begge formene. */
interface Kladdinnhold {
  medarbeider: string
  dato: IsoDate
  /** Kladdcellens revisjon, `null` for en ny celle. */
  revisjon: number | null
  status: string | null
  tid: TimeRange | null
  merknad: string | null
  laast?: boolean
}

/**
 * Én endring slik `personal_endre_kladd` tar imot den (`personal.kladdform`).
 * Celleformen (`erstatter_revisjon`) erstatter hele den operative dagen, som
 * har høyst én registrering; registreringsformen (`erstatter`, #1028) nevner
 * registreringene som går ut, og de andre den dagen står.
 */
export type Kladdendring =
  | { medarbeider: string; dato: IsoDate; revisjon: number; fjern: true }
  /** Den ordinære revisjonen til den operative cellen kladden erstatter, `null` for en tom celle. */
  | (Kladdinnhold & { erstatter_revisjon: number | null })
  | (Kladdinnhold & { erstatter: { oppforing: string; revisjon: number }[] })

/** Det en ny kladdcelle bygger på i den operative planen: revisjonene til det den erstatter, og hvor mange andre registreringer dagen har. */
export interface Erstattet {
  revisjoner: Readonly<Record<string, number>>
  andre: number
}

/**
 * Det kladdcellene bygger på i den operative planen `op`: revisjonene til
 * registreringene de erstatter, kladdcellens egne når den har dem, ellers
 * fra `revisjon` (kastes med `vent` når en ikke er kjent).
 */
export function erstatning(op: PlannerState, revisjon: (e: CalendarEntry) => number | undefined, vent: () => Error): (c: Kladdcelle) => Erstattet {
  const idx = cellIndex(op.entries)
  return (c) => {
    const celle = idx.get(cellKey(c.personId, c.date)) ?? []
    const ider = new Set(c.erstatter.map((e) => e.id))
    // Én registrering mot én er hele dagen, som i celleformen, også når registreringen har fått ny ID
    // (en egen angre og gjør om i kalenderen, `medErstatter`).
    const andre = c.erstatter.length === 1 && celle.length === 1 ? 0 : celle.filter((e) => !ider.has(e.id)).length
    if (c.erstatterRevisjoner) return { revisjoner: c.erstatterRevisjoner, andre }
    const naa = new Map(celle.map((e) => [e.id, e]))
    const revisjoner: Record<string, number> = {}
    for (const e of c.erstatter) {
      const x = naa.get(e.id)
      const r = x && revisjon(x)
      if (r === undefined) throw vent()
      revisjoner[e.id] = r
    }
    return { revisjoner, andre }
  }
}

/** Det kladdcellen bygger på slik den selv har det (uten den operative planen), for angre og gjør om. */
export const egenErstatning = (c: Kladdcelle): Erstattet => ({ revisjoner: c.erstatterRevisjoner ?? {}, andre: 0 })

const sammeRevisjoner = (a: Readonly<Record<string, number>> | undefined, b: Readonly<Record<string, number>>) =>
  !!a && Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([id, r]) => a[id] === r)

// --- Endringene ----------------------------------------------------------------------------

/**
 * Kladden med `sett` fra `etter` i cellene som ellers er de samme (samme revisjon): statusene en egen endring i
 * kalenderen la ved siden av en kladdcelle, har kladden sett (#1108, `fordelEndring`). Databasen gjør det samme
 * (`personal_endre_kalender`), så kladden ikke viser en konflikt til den er hentet på nytt.
 */
export function medSettFra(naa: Kladd, etter: Kladd | null): Kladd {
  const nye = kladdceller(etter)
  let endret = false
  const celler = naa.celler.map((c) => {
    const n = nye.get(nokkelFor(c))
    if (!n?.sett || n.sett === c.sett || n.revisjon !== c.revisjon) return c
    endret = true
    return { ...c, sett: n.sett }
  })
  return endret ? { ...naa, celler } : naa
}

/** Cellene i kladden etter cellenøkkelen. */
export const kladdceller = (kladd: Kladd | null): Map<string, Kladdcelle> => new Map((kladd?.celler ?? []).map((c) => [nokkelFor(c), c]))

/** Cellene som er endret fra `for` til `etter`, med cellen etterpå (`undefined`: tatt ut av kladden). */
export function endredeCeller(for_: Kladd | null, etter: Kladd | null): Map<string, Kladdcelle | undefined> {
  const a = kladdceller(for_)
  const b = kladdceller(etter)
  const ut = new Map<string, Kladdcelle | undefined>()
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) ut.set(k, b.get(k))
  return ut
}

/**
 * Endringene som gjør cellene i `naa` til `maal`, med revisjonene i `naa`
 * (A-NY-12). En celle som alt er slik, sendes ikke. `erstatter` gir det den
 * nye kladdcellen bygger på (`erstatning`): revisjonene til registreringene
 * den erstatter, og om dagen har andre.
 */
export function kladdendringer(
  naa: Kladd | null,
  maal: ReadonlyMap<string, Kladdcelle | undefined>,
  erstatter: (c: Kladdcelle) => Erstattet,
): Kladdendring[] {
  const celler = kladdceller(naa)
  const ut: Kladdendring[] = []
  for (const [k, c] of maal) {
    const x = celler.get(k)
    if (!c) {
      if (x?.revisjon !== undefined) ut.push({ medarbeider: x.personId, dato: x.date, revisjon: x.revisjon, fjern: true })
      continue
    }
    const { revisjoner, andre } = erstatter(c)
    if (x && sammeInnhold(x.ny, c.ny) && sammeRevisjoner(x.erstatterRevisjoner, revisjoner)) continue
    const innhold: Kladdinnhold = {
      medarbeider: c.personId,
      dato: c.date,
      revisjon: x?.revisjon ?? null,
      status: c.ny?.statusId ?? null,
      tid: c.ny?.time ?? null,
      merknad: c.ny?.note ?? null,
      // Låsen sendes alltid, så en opplåsing når databasen (uten `laast` beholder samme status låsen).
      ...(c.ny ? { laast: !!c.ny.locked } : {}),
    }
    const ider = c.erstatter.map((e) => e.id)
    // Celleformen når dagen har høyst én registrering og kladdcellen erstatter den, som før (#1028).
    ut.push(
      ider.length <= 1 && !andre
        ? { ...innhold, erstatter_revisjon: ider.length ? revisjoner[ider[0]!]! : null }
        : { ...innhold, erstatter: ider.map((id) => ({ oppforing: id, revisjon: revisjoner[id]! })) },
    )
  }
  return ut
}

// --- Kladdcellene en operativ endring tar ut --------------------------------------------

/** En kladdcelle en operativ endring tar ut av kladden, med revisjonen som ble vist. */
export interface KladdcelleUt {
  medarbeider: string
  dato: IsoDate
  revisjon: number
}

/** En kladdcelle som settes inn igjen når endringen angres; den bygger på cellen slik endringen etterlot den. */
export type KladdcelleInn = Kladdinnhold

/** Kladdcellene i formen databasen tar dem ut i (`personal_endre_kalender_med_kladd`). */
export const kladdUt = (celler: readonly Kladdcelle[]): KladdcelleUt[] =>
  celler.flatMap((c) => (c.revisjon === undefined ? [] : [{ medarbeider: c.personId, dato: c.date, revisjon: c.revisjon }]))

/** Kladdcellene som nye celler, slik de var før endringen tok dem ut. */
export const kladdInn = (celler: readonly Kladdcelle[]): KladdcelleInn[] =>
  celler.map((c) => ({
    medarbeider: c.personId,
    dato: c.date,
    revisjon: null,
    status: c.ny?.statusId ?? null,
    tid: c.ny?.time ?? null,
    merknad: c.ny?.note ?? null,
    ...(c.ny ? { laast: !!c.ny.locked } : {}),
  }))
