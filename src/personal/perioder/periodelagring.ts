/**
 * Lagringen av en periodeendring (#862, felles kontrakt §2.3–2.4): planen
 * (`@delt/personal/periodeplan`) gjort om til ett kall til
 * `personal_endre_perioder` med revisjonene brukeren så, og stegene som
 * angrer og gjør den om igjen. Uten React, så den kan prøves for seg.
 *
 * - Cellene sendes som vanlige endringer (`endringerMellom`), kladden som
 *   kladdendringer (`kladdendringer`) og kladdcellene en operativ endring
 *   tar ut (`kladdUt`), som når de lagres hver for seg.
 * - En serie skrives samlet: ny, eller nye deler og unntak mot revisjonen.
 * - En gjenoppretting (#957) er den samme endringen lagret med
 *   `personal_gjenopprett`, som også fører henvisningen til tilstanden som
 *   ble valgt. Angre er et vanlig steg; gjør om fører gjenopprettingen igjen.
 * - Angre gir cellene, kladden og seriene innholdet de hadde, mot
 *   revisjonene lagringen ga (serveren tar seriene først, så datoene en ny
 *   serie tok, er tomme igjen når cellene settes); gjør om gjør det samme
 *   kallet som lagringen, med valgene brukeren tok. Er noe endret av en
 *   annen siden, avvises steget, og ingenting endres.
 */
import { addDays } from '@delt/personal/dates'
import { erForekomst } from '@delt/personal/gjentakelse'
import type { Uttrykkelig } from '@delt/personal/forlop'
import type { Gjenopprettingsmerke } from '@delt/personal/historikk'
import type { Kladd, Kladdcelle } from '@delt/personal/kladd'
import { serverensValg, type Periodeendring, type Periodevalg } from '@delt/personal/periodeplan'
import { cellKey } from '@delt/personal/rules'
import { delPaa, SERIEHORISONT_DAGER, type Seriedel, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import type { Endretcelle } from '../kalender/api'
import { lesEndredeCeller } from '../kalender/api'
import { endringerMellom, nokkelFor, objekt, liste, type Celleversjon, type Endring } from '../kalender/data'
import type { Motsteg, Samletlagret } from '../kalender/Kalenderdata'
import { tikk } from '../kalender/Kalenderdata'
import { egenErstatning, endredeCeller, kladdceller, kladdendringer, kladdInn, kladdUt, lesKladdsvar, type Kladdendring, type KladdcelleInn, type KladdcelleUt, type Kladdsvar, type Erstattet } from '../kalender/kladdmodell'
import { kall, lesStatusserie, unntaksvalg, type Unntaksvalg } from '../gjentakelse/statusserieapi'

/**
 * En serie slik `personal_endre_perioder` skriver den. `fase`: før cellene (`for`) eller etter (`etter`); uten:
 * etter når endringen lagres, før når den angres. Den gamle statusens serie ved et bytte frigis før (#900).
 */
export type Seriekall =
  | { art: 'ny'; deler: Seriedel[]; utelat: IsoDate[] }
  | { art: 'endre'; serie: string; revisjon: number; deler: Seriedel[]; unntak: Unntaksvalg[] | null; utelat: IsoDate[]; fase?: 'for' | 'etter' }

/** Endringen slik `personal_endre_perioder` tar imot den. */
export interface Periodekall {
  medarbeider: string
  status: string
  celler: Endring[]
  kladd_ut: KladdcelleUt[]
  kladd_inn: KladdcelleInn[]
  kladd: Kladdendring[]
  serier: Seriekall[]
  overtakelser: { medarbeider: string; dato: IsoDate }[]
  /** En annen status for hele perioden (#900): den gamle statusen og tidsrommet den erstattes i. */
  bytter?: { status: string; fra: IsoDate; til?: IsoDate }
  /** Periodene brukeren uttrykkelig har laget dag for dag over fridager (#951): én periode over fridagene. */
  uttrykkelig?: Uttrykkelig[]
  angre?: true
}

/** Svaret: cellene som ble sendt, slik de ble; kladden når den ble endret; seriene i rekkefølgen de ble sendt. */
export interface Periodesvar {
  celler: Endretcelle[]
  kladd: Kladdsvar | null
  serier: Statusserie[]
}

export function lesPeriodesvar(v: unknown): Periodesvar {
  const o = objekt(v)
  return {
    celler: lesEndredeCeller(v),
    kladd: o.kladd ? lesKladdsvar(o.kladd) : null,
    serier: liste(o.serier).flatMap((s) => lesStatusserie(s) ?? []),
  }
}

/** Delen slik serveren tar den imot: valgene uten dem som bare gjelder planen (`serverensValg`). */
const tilServeren = <T extends { valg: Periodevalg | null }>(del: T) => ({ ...del, valg: serverensValg(del.valg) })

/** Lagrer endringen samlet. Kaster `Seriekonflikter` for datoer en serie ikke kan få, ellers `Kalenderfeil` (`konflikt` ved en eldre revisjon). */
export const endrePerioder = (fagmiljo: string, endring: Periodekall, valg: Periodevalg | null): Promise<Periodesvar> =>
  kall('personal_endre_perioder', { fagmiljo, endring, valg: serverensValg(valg) }, lesPeriodesvar)

/** Flere endringer i én transaksjon, i rekkefølge (#900): alt lagres, eller ingenting. Svarene i samme rekkefølge. */
export const endreFlerePerioder = (fagmiljo: string, deler: readonly { endring: Periodekall; valg: Periodevalg | null }[]): Promise<Periodesvar[]> =>
  kall('personal_endre_perioder_flere', { fagmiljo, endringer: deler.map(tilServeren) }, (v) => liste(v).map(lesPeriodesvar))

/** Lagrer én endring med `personal_endre_perioder`, flere samlet med `personal_endre_perioder_flere`. */
export const endreAlle = async (fagmiljo: string, deler: readonly { endring: Periodekall; valg: Periodevalg | null }[]): Promise<Periodesvar[]> =>
  deler.length === 1 ? [await endrePerioder(fagmiljo, deler[0]!.endring, deler[0]!.valg)] : endreFlerePerioder(fagmiljo, deler)

/** En endring i en gjenoppretting: kallet, valgene, og datoene en ny serie skal stå uten (`Periodeendring.tomme`). */
export interface Gjenopprettingsdel {
  endring: Periodekall
  valg: Periodevalg | null
  tomme?: readonly IsoDate[]
}

/**
 * Lagrer en gjenoppretting (#957): periodeendringene i én transaksjon, med
 * henvisningen til tilstanden som ble valgt (`personal_gjenopprett`). Feilene
 * er de samme som for en vanlig periodeendring.
 */
export const gjenopprettPerioder = (fagmiljo: string, deler: readonly Gjenopprettingsdel[], merke: Gjenopprettingsmerke): Promise<Periodesvar[]> =>
  kall('personal_gjenopprett', { fagmiljo, endringer: deler.map(tilServeren), gjenoppretting: merke }, (v) => liste(v).map(lesPeriodesvar))

/** Kallene for planens endringer slik en gjenoppretting sender dem. */
export const gjenopprettingsdeler = (endringer: readonly Periodeendring[], kall: readonly Periodekall[], valg: Periodevalg): Gjenopprettingsdel[] =>
  kall.map((endring, i) => ({ endring, valg, ...(endringer[i]?.tomme?.length ? { tomme: endringer[i]!.tomme } : {}) }))

/** Det kallet trenger fra kalenderen: revisjonene brukeren så. */
export interface Revisjonskilde {
  /** Revisjonene registreringen hadde i databasen, eller `undefined` når den ikke er kjent. */
  versjon: (e: CalendarEntry) => Celleversjon | undefined
  /** Det en ny kladdcelle bygger på: revisjonene til det den erstatter (`erstatning`). */
  erstatter: (c: Kladdcelle) => Erstattet
}

const serieKall = (s: Periodeendring['serier'][number]): Seriekall =>
  s.art === 'ny'
    ? { art: 'ny', deler: s.deler, utelat: s.utelat }
    : { art: 'endre', serie: s.serie.id, revisjon: s.serie.revisjon, deler: s.deler, unntak: s.unntak, utelat: s.utelat, ...(s.forst ? { fase: 'for' as const } : {}) }

/** Kallet for planens endring, med revisjonene brukeren så. Kaster når en celle ikke er ferdig hentet. */
export function periodekall(e: Periodeendring, r: Revisjonskilde): Periodekall {
  const versjoner = new Map<string, Celleversjon>()
  for (const c of e.celler)
    for (const x of c.for) {
      const v = r.versjon(x)
      if (v) versjoner.set(x.id, v)
    }
  const fors = e.celler.flatMap((c) => c.for)
  const etters = e.celler.flatMap((c) => c.etter)
  return {
    medarbeider: e.medarbeider,
    status: e.status,
    celler: endringerMellom(fors, etters, versjoner).endringer,
    kladd_ut: kladdUt(e.kladdUt),
    kladd_inn: [],
    kladd: e.kladd ? kladdendringer(e.kladd.for, endredeCeller(e.kladd.for, e.kladd.etter), r.erstatter) : [],
    serier: e.serier.map(serieKall),
    overtakelser: e.overtakelser.map((o) => ({ medarbeider: o.fra, dato: o.dato })),
    ...(e.bytter ? { bytter: e.bytter } : {}),
    ...(e.uttrykkelig ? { uttrykkelig: e.uttrykkelig } : {}),
  }
}

// --- Angre og gjør om ----------------------------------------------------------------------------

/** Innholdet en side av steget har: cellene (alle registreringene dagen har, #1028), kladdcellene og seriene (etter ID). */
interface Side {
  celler: ReadonlyMap<string, readonly CalendarEntry[]>
  kladd: ReadonlyMap<string, Kladdcelle | undefined>
  serier: ReadonlyMap<string, { deler: Seriedel[]; unntak: Unntaksvalg[] }>
}

/** Det som er kjent etter det siste kallet: cellene med revisjonene, kladden og seriene. */
interface Kjent {
  celler: ReadonlyMap<string, readonly { entry: CalendarEntry; versjon?: Celleversjon }[]>
  kladd: Kladd | null
  serier: ReadonlyMap<string, Pick<Statusserie, 'revisjon' | 'deler' | 'unntak'>>
}

/** Et lagret steg: medarbeideren og statusen, valgene, sidene før og etter, og kladdcellene endringen tok ut. */
interface Periodesteg {
  medarbeider: string
  status: string
  valg: Periodevalg
  for: Side
  etter: Side
  kladdUt: Kladdcelle[]
  /** Tidsrommet som hentes på nytt etter hvert steg. */
  fra: IsoDate
  til: IsoDate
  /** Et bytte av status (#900): den gamle statusen, og seriene som frigis før cellene (og settes tilbake etter dem ved angre). */
  bytter?: { status: string; fra: IsoDate; til?: IsoDate }
  forst: ReadonlySet<string>
  /** Begge veier: den gamle perioden ved angre, den nye ved gjør om (#951). */
  uttrykkelig?: Uttrykkelig[]
}

/** Er datoen en forekomst i serien (innenfor delene, ikke et unntak)? */
const forekomst = (s: { deler: readonly Seriedel[]; unntak: readonly { dato: IsoDate }[] }, dato: IsoDate): boolean => {
  const d = delPaa(s.deler, dato)
  return !!d && erForekomst(d.anker, d.regel, dato) && !s.unntak.some((u) => u.dato === dato)
}

/** Alle registreringene hver dag i svaret har, med revisjonene (#1028). */
const kjenteCeller = (celler: readonly Endretcelle[]) => new Map(celler.map((c) => [cellKey(c.personId, c.date), c.alle.map((x) => ({ entry: x.entry, versjon: x.versjon }))] as const))

/** Kallet som gir cellene, kladden og seriene innholdet på siden `mal`, fra det som er kjent. */
function kallMot(steg: Periodesteg, mal: Side, kjent: Kjent, angre: boolean): Periodekall {
  // Ved angre tar serveren seriene først: en dato en serie hadde etter steget og ikke har på målsiden, er tom når cellene settes.
  const tomEtterSerien = (k: string) => {
    const [d, p] = k.split('|') as [IsoDate, string]
    if (!angre || p !== steg.medarbeider) return false
    const hadde = [...kjent.serier.values()].some((s) => forekomst(s, d))
    const faar = [...mal.serier.values()].some((s) => forekomst(s, d))
    return hadde && !faar
  }
  const naa: CalendarEntry[] = []
  const versjoner = new Map<string, Celleversjon>()
  const til: CalendarEntry[] = []
  for (const [k, e] of mal.celler) {
    // Forekomstene seriene tar bort først, er borte; de andre statusene dagen har, står (#1028).
    const borte = tomEtterSerien(k)
    for (const x of kjent.celler.get(k) ?? []) {
      if (borte && x.entry.series && kjent.serier.has(x.entry.series)) continue
      naa.push(x.entry)
      if (x.versjon) versjoner.set(x.entry.id, x.versjon)
    }
    til.push(...e)
  }
  const celler = endringerMellom(naa, til, versjoner).endringer
  const ut = steg.kladdUt.length && !angre ? kladdUt(steg.kladdUt.map((c) => kladdceller(kjent.kladd).get(nokkelFor(c)) ?? c)) : []
  return {
    medarbeider: steg.medarbeider,
    status: steg.status,
    celler,
    kladd_ut: ut,
    kladd_inn: angre ? kladdInn(steg.kladdUt) : [],
    kladd: mal.kladd.size ? kladdendringer(kjent.kladd, mal.kladd, egenErstatning) : [],
    serier: [...mal.serier].map(([id, s]) => ({
      art: 'endre',
      serie: id,
      revisjon: kjent.serier.get(id)?.revisjon ?? 0,
      deler: s.deler,
      unntak: s.unntak,
      utelat: [],
      // Ved et bytte frigis den gamle statusen først, og den settes tilbake sist når steget angres.
      ...(steg.forst.has(id) ? { fase: angre ? ('etter' as const) : ('for' as const) } : {}),
    })),
    overtakelser: angre
      ? []
      : celler.filter((c) => c.medarbeider !== steg.medarbeider && c.status === null).map((c) => ({ medarbeider: c.medarbeider, dato: c.dato })),
    ...(steg.bytter && !angre ? { bytter: steg.bytter } : {}),
    ...(steg.uttrykkelig ? { uttrykkelig: steg.uttrykkelig } : {}),
    ...(angre ? { angre: true as const } : {}),
  }
}

/** Det som er kjent etter et svar: cellene og seriene fra svaret, resten som før. */
function etterSvar(kjent: Kjent, kall: Periodekall, svar: Periodesvar): Kjent {
  const serier = new Map(kjent.serier)
  kall.serier.forEach((s, i) => {
    const ny = svar.serier[i]
    if (ny) serier.set(s.art === 'endre' ? s.serie : ny.id, ny)
  })
  return { celler: new Map([...kjent.celler, ...kjenteCeller(svar.celler)]), kladd: svar.kladd?.kladd ?? kjent.kladd, serier }
}

/** Det svaret viser med en gang: cellene, uten datoene en serie skrev etter dem (de hentes på nytt), og kladden. */
export function vises(kall: Periodekall, svar: Periodesvar, startet: number): Samletlagret {
  const skrevet = (c: Endretcelle) => c.personId === kall.medarbeider && !kall.angre && svar.serier.some((s) => forekomst(s, c.date))
  return { celler: svar.celler.filter((c) => !skrevet(c)), ...(svar.kladd ? { kladd: { svar: svar.kladd, startet } } : {}) }
}

/** Stegene som gir sidene `mal` (alle i én transaksjon, baklengs ved angre) og så kan snus. */
function motsteg(fagmiljo: string, steg: readonly Periodesteg[], kjent: readonly Kjent[], retning: 'angre' | 'gjorom', merke?: Gjenopprettingsmerke): Motsteg {
  return async () => {
    const angre = retning === 'angre'
    const rekkefolge = steg.map((_, i) => i)
    if (angre) rekkefolge.reverse()
    const kall = rekkefolge.map((i) => kallMot(steg[i]!, angre ? steg[i]!.for : steg[i]!.etter, kjent[i]!, angre))
    const startet = tikk()
    const deler = kall.map((k, j) => ({ endring: k, valg: angre ? null : steg[rekkefolge[j]!]!.valg }))
    // Gjør om av en gjenoppretting er en gjenoppretting igjen (seriene får unntakene sine fra etter-siden).
    const svar = await (merke && !angre ? gjenopprettPerioder(fagmiljo, deler, merke) : endreAlle(fagmiljo, deler))
    const nyKjent = [...kjent]
    rekkefolge.forEach((i, j) => (nyKjent[i] = etterSvar(kjent[i]!, kall[j]!, svar[j]!)))
    const fra = steg.map((x) => x.fra).sort()[0]!
    const til = steg.map((x) => x.til).sort()[steg.length - 1]!
    const synlig = kall.map((k, j) => vises(k, svar[j]!, startet))
    return {
      motsteg: motsteg(fagmiljo, steg, nyKjent, angre ? 'gjorom' : 'angre', merke),
      fra,
      til,
      ...samletVises(synlig),
    }
  }
}

/** Det flere svar viser med en gang, samlet: cellene i rekkefølge (den siste vinner), og den siste kladden. */
export function samletVises(deler: readonly Samletlagret[]): Samletlagret {
  const kladd = [...deler].reverse().find((d) => d.kladd)?.kladd
  return { celler: deler.flatMap((d) => d.celler ?? []), ...(kladd ? { kladd } : {}) }
}

/** Tidsrommet endringen rører: cellene, kladden og seriene (fra i dag, til horisonten når en serie ikke har slutt). */
export function tidsrom(e: Periodeendring, today: IsoDate): { fra: IsoDate; til: IsoDate } {
  const datoer = [...e.celler.map((c) => c.date), ...(e.kladd ? [...endredeCeller(e.kladd.for, e.kladd.etter).keys()].map((k) => k.split('|')[0]!) : [])]
  for (const s of e.serier)
    for (const d of [...s.deler, ...(s.art === 'endre' ? s.serie.deler : [])]) {
      datoer.push(d.fra < today ? today : d.fra)
      datoer.push(d.til ?? addDays(today, SERIEHORISONT_DAGER))
    }
  const sortert = datoer.sort()
  return { fra: sortert[0] ?? today, til: sortert[sortert.length - 1] ?? today }
}

/** En lagret del: planens endring, valgene, kallet og svaret. */
export interface Lagretdel {
  e: Periodeendring
  valg: Periodevalg
  kall: Periodekall
  svar: Periodesvar
}

/**
 * Steget som angrer en lagret endring (eller flere lagret samlet, #900), fra planens endringer, kallene og svarene.
 * Etter-siden er slik databasen svarte (kladdcellene med revisjonene den ga).
 */
export function angresteg(fagmiljo: string, e: Periodeendring, valg: Periodevalg, kall: Periodekall, svar: Periodesvar, today: IsoDate): Motsteg {
  return angrestegFor(fagmiljo, [{ e, valg, kall, svar }], today)
}

export function angrestegFor(fagmiljo: string, deler: readonly Lagretdel[], today: IsoDate, merke?: Gjenopprettingsmerke): Motsteg {
  const par = deler.map(({ e, valg, kall, svar }) => {
    const kladdFor = kladdceller(e.kladd?.for ?? null)
    const kladdEtter = kladdceller(svar.kladd?.kladd ?? null)
    const kladdNokler = e.kladd ? [...endredeCeller(e.kladd.for, e.kladd.etter).keys()] : []
    const serierFor = new Map<string, { deler: Seriedel[]; unntak: Unntaksvalg[] }>()
    const serierEtter = new Map<string, { deler: Seriedel[]; unntak: Unntaksvalg[] }>()
    const forst = new Set<string>()
    e.serier.forEach((s, i) => {
      const ny = svar.serier[i]
      if (!ny) return
      serierFor.set(ny.id, s.art === 'endre' ? { deler: s.serie.deler, unntak: unntaksvalg(s.serie) } : { deler: [], unntak: [] })
      serierEtter.set(ny.id, { deler: ny.deler, unntak: unntaksvalg(ny) })
      if (s.art === 'endre' && s.forst) forst.add(ny.id)
    })
    const steg: Periodesteg = {
      medarbeider: e.medarbeider,
      status: e.status,
      valg,
      for: {
        celler: new Map(e.celler.map((c) => [nokkelFor(c), c.for])),
        kladd: new Map(kladdNokler.map((k) => [k, kladdFor.get(k)])),
        serier: serierFor,
      },
      etter: {
        celler: new Map(e.celler.map((c) => [nokkelFor(c), c.etter])),
        kladd: new Map(kladdNokler.map((k) => [k, kladdEtter.get(k)])),
        serier: serierEtter,
      },
      kladdUt: e.kladdUt,
      ...tidsrom(e, today),
      ...(e.bytter ? { bytter: e.bytter } : {}),
      ...(e.uttrykkelig ? { uttrykkelig: e.uttrykkelig } : {}),
      forst,
    }
    const kjent: Kjent = {
      celler: kjenteCeller(svar.celler),
      kladd: svar.kladd?.kladd ?? null,
      serier: new Map(svar.serier.map((s) => [s.id, s])),
    }
    return { steg, kjent: etterSvar(kjent, kall, svar) }
  })
  return motsteg(
    fagmiljo,
    par.map((p) => p.steg),
    par.map((p) => p.kjent),
    'angre',
    merke,
  )
}
