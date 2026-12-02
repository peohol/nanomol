/**
 * Prognosen for hvordan en vakttype fordeles mellom stillingsgruppene før og
 * etter en regelendring (P7c, #672, docs/personal.md §8.8, «Regler»):
 * grunnlaget for den dynamiske teksten i dialogen «Hva vil de foreslåtte
 * endringene medføre?» (`Fordelingstekst.tsx`).
 *
 * Beregningen er motorens forventning (§6.2): hver aktive medarbeider som er
 * kvalifisert for vakttypen, får vekten rollevekt × vaktandel, og hver
 * vakt fordeles forholdsmessig etter vektene. Fravær, vaktfritak, tidligere
 * vakter og de myke målene er ikke med, så tallene er en prognose, ikke en
 * vaktplan. Før og etter regnes med det samme medarbeidergrunnlaget og det
 * samme antallet vakter; bare rollevektene skiller dem. Alt her er rene
 * funksjoner, og de relative endringene regnes av uavrundede verdier.
 */
import { categoryWeight } from '@delt/personal/allocation/expected'
import { dutyShareAt } from '@delt/personal/dutyShare'
import type { IsoDate, PlannerState, RuleSet, StaffingRequirement } from '@delt/personal/types'
import { behovet, type Endring } from './konsekvens'

/**
 * Den relative toleransen for avrunding når to uavrundede tall sammenlignes
 * ({@link nesten}). Deltakelse avgjøres aldri med den: som i motoren er
 * enhver vekt over 0 med.
 */
export const EPS = 1e-9

/**
 * Om `a` og `b` er like bortsett fra avrunding, uavhengig av størrelsen: 1e-10
 * og 9e-10 er ulike, og 0 er bare lik 0.
 */
export const nesten = (a: number, b: number): boolean => Math.abs(a - b) <= EPS * Math.max(Math.abs(a), Math.abs(b))

/** Om `x` er et positivt helt tall bortsett fra avrunding. */
const positivtHelt = (x: number): boolean => Math.round(x) >= 1 && nesten(x, Math.round(x))

/** Det største antallet vakter i et eksakt forholdstall («for hver 16 Vakt 1»); over det brukes 100 og omtrentlige tall. */
export const MAKS_VAKTER = 100

/** Den største faktoren som prøves for å gjøre vektene til hele tall. */
const MAKS_FAKTOR = 1000

/** De aktive medarbeiderne i én stilling, sett fra én vakttype. */
export interface Gruppe {
  stilling: string
  /** Aktive medarbeidere som er kvalifisert for vakttypen. */
  antall: number
  /** De kvalifiserte med vaktandel over 0: bare de er med i fordelingen. */
  deltakende: number
  /** Summen av de kvalifiserte medarbeidernes vaktandeler (1 = én medarbeider med 100 %). */
  vaktandel: number
  /** Vaktandelen når alle de deltakende har den samme, ellers null. */
  lik: number | null
  /** Aktive medarbeidere i stillingen som ikke er kvalifisert for vakttypen. */
  ukvalifiserte: number
}

/**
 * Medarbeidergrunnlaget for vakttypen `statusId` dagen `dag`: de aktive
 * medarbeiderne per stilling, i stillingenes rekkefølge, med vaktandelene
 * og kvalifikasjonskravet i `regler`. Stillinger uten aktive medarbeidere er
 * ikke med.
 */
export function medarbeidergrunnlag(tilstand: PlannerState, regler: RuleSet, statusId: string, dag: IsoDate): Gruppe[] {
  const def = regler.statuses.find((s) => s.id === statusId)
  if (!def) return []
  const grupper = new Map<string, Gruppe & { andeler: Set<number> }>()
  for (const p of tilstand.people) {
    if (!p.active) continue
    let g = grupper.get(p.categoryId)
    if (!g) grupper.set(p.categoryId, (g = { stilling: p.categoryId, antall: 0, deltakende: 0, vaktandel: 0, lik: null, ukvalifiserte: 0, andeler: new Set() }))
    if (def.requiresQualification && !p.qualifications.includes(statusId)) {
      g.ukvalifiserte += 1
      continue
    }
    const andel = dutyShareAt(tilstand, p.id, dag)
    g.antall += 1
    if (!(andel > 0)) continue
    g.deltakende += 1
    g.vaktandel += andel
    g.andeler.add(andel)
  }
  const rekkefolge = new Map(tilstand.categories.map((k, i) => [k.id, i]))
  const plass = (id: string) => rekkefolge.get(id) ?? Number.MAX_SAFE_INTEGER
  return [...grupper.values()]
    .sort((a, b) => plass(a.stilling) - plass(b.stilling) || a.stilling.localeCompare(b.stilling))
    .map(({ andeler, ...g }) => ({ ...g, lik: andeler.size === 1 ? [...andeler][0]! : null }))
}

/** Én stillings del av fordelingen. */
export interface Andel {
  stilling: string
  rollevekt: number
  /** Gruppens andel av vakttypen (0–1, uavrundet). */
  andel: number
  /**
   * Andelen én medarbeider med 100 % vaktandel har (0–1, uavrundet). Den
   * relative endringen per medarbeider er forholdet mellom denne før og etter,
   * og er den samme for alle i gruppen, uansett vaktandel.
   */
  enhetsandel: number
  /** Gruppens vakter for hver `Fordeling.vakter` som fordeles. */
  vakter: number
  /** Vaktene hver deltakende medarbeider har, når de alle har samme vaktandel; ellers null. */
  vakterHver: number | null
}

/**
 * Den forventede fordelingen av vakttypen etter ett sett rollevekter, eller
 * hvorfor den ikke kan regnes ut. `vakter` er det minste hele antallet som
 * gir hele tall for hver gruppe (og hver medarbeider der vaktandelene er
 * like), som 16 for 6 LIS med vekt 2 og 4 overleger med vekt 1. Blir det
 * større enn {@link MAKS_VAKTER}, er `vakter` 100 og `eksakt` usann, og
 * antallene er omtrentlige.
 */
export type Fordeling =
  | { slag: 'ingen'; grunn: 'ingen-kvalifiserte' | 'ingen-vekt' }
  | {
      slag: 'fordeling'
      vakter: number
      eksakt: boolean
      /** Alle medarbeiderne i minst to stillinger får like mange: samme rollevekt og samme vaktandel. */
      like: boolean
      /** Hver stilling med kvalifiserte medarbeidere, også de med andel 0. */
      andeler: Andel[]
    }

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/**
 * Den minste faktoren som gjør alle de positive `verdier` til positive hele
 * tall uten felles faktor, eller null. Et lite positivt tall blir aldri 0:
 * 0,0000001 og 1 har ingen slik faktor.
 */
export function heltallsfaktor(verdier: readonly number[]): number | null {
  if (!verdier.length || !verdier.every((v) => v > 0 && Number.isFinite(v))) return null
  for (let k = 1; k <= MAKS_FAKTOR; k++) {
    const hele = verdier.map((v) => v * k)
    if (!hele.every(positivtHelt)) continue
    return k / hele.map(Math.round).reduce(gcd)
  }
  return null
}

/** Fordelingen av vakttypen mellom `grupper` med rollevektene i `behov`. */
export function fordeling(grupper: readonly Gruppe[], behov: StaffingRequirement): Fordeling {
  const kvalifiserte = grupper.filter((g) => g.antall > 0)
  if (!kvalifiserte.length) return { slag: 'ingen', grunn: 'ingen-kvalifiserte' }
  const vekter = kvalifiserte.map((g) => {
    const rollevekt = categoryWeight(behov.categoryWeights, g.stilling)
    return { g, rollevekt, vekt: rollevekt * g.vaktandel, hver: g.lik === null ? null : rollevekt * g.lik }
  })
  const sum = vekter.reduce((s, v) => s + v.vekt, 0)
  if (!(sum > 0)) return { slag: 'ingen', grunn: 'ingen-vekt' }
  // Hele tall per medarbeider der vaktandelene er like, ellers for gruppen samlet.
  const deltar = vekter.filter((v) => v.vekt > 0)
  const faktor = heltallsfaktor(deltar.map((v) => v.hver ?? v.vekt))
  const hele = faktor === null ? null : Math.round(faktor * sum)
  // Eksakt bare når forholdstallet gir hvert positive antall som et positivt helt tall.
  const eksakt =
    hele !== null && hele <= MAKS_VAKTER && deltar.every((v) => positivtHelt((v.vekt / sum) * hele) && (v.hver === null || positivtHelt((v.hver / sum) * hele)))
  const vakter = eksakt ? hele : MAKS_VAKTER
  const tall = (x: number) => (eksakt ? Math.round(x) : x)
  const andeler = vekter.map(({ g, rollevekt, vekt, hver }) => ({
    stilling: g.stilling,
    rollevekt,
    andel: vekt / sum,
    enhetsandel: rollevekt / sum,
    vakter: tall((vekt / sum) * vakter),
    vakterHver: hver === null ? null : tall((hver / sum) * vakter),
  }))
  const forste = deltar[0]!.hver
  const like = deltar.length >= 2 && deltar.length === vekter.length && forste !== null && deltar.every((v) => v.hver !== null && nesten(v.hver, forste))
  return { slag: 'fordeling', vakter, eksakt, like, andeler }
}

/** Hvordan én stillings del endres per medarbeider. */
export type Overgang =
  /** Relativ endring per medarbeider, uavrundet: −0,5556 er 55,56 % færre. */
  | { slag: 'endring'; relativ: number }
  /** Gruppen er ikke med i fordelingen før, men er det etter. */
  | { slag: 'inn' }
  /** Gruppen er med før, men ikke etter. */
  | { slag: 'ut' }

/** Endringen for `stilling` fra `for_` til `etter`, eller null når gruppen ikke er med i noen av dem. */
export function overgang(for_: Andel | undefined, etter: Andel | undefined): Overgang | null {
  const fo = for_?.andel ?? 0
  const et = etter?.andel ?? 0
  if (fo > 0 && et > 0) return { slag: 'endring', relativ: etter!.enhetsandel / for_!.enhetsandel - 1 }
  if (et > 0) return { slag: 'inn' }
  if (fo > 0) return { slag: 'ut' }
  return null
}

/** Om hver medarbeider har den samme andelen før og etter: vektene er endret, men ikke fordelingen. */
export function sammeFordeling(for_: Fordeling, etter: Fordeling): boolean {
  if (for_.slag !== 'fordeling' || etter.slag !== 'fordeling') return false
  const etterAndel = new Map(etter.andeler.map((a) => [a.stilling, a]))
  return for_.andeler.every((a) => {
    const b = etterAndel.get(a.stilling)
    return b !== undefined && nesten(a.andel, b.andel) && nesten(a.enhetsandel, b.enhetsandel)
  })
}

/** Vurderingen av én vakttype i dialogen. */
export interface Vurdering {
  statusId: string
  grupper: Gruppe[]
  /**
   * Bemanningsbehovet per vanlig uke før og etter, når det er endret for en
   * vakttype som har et behov både før og etter. `helligdager` sier at
   * helligdagene er endret, `ferreHelligdager` at uker med helligdager har
   * færre vakter før eller etter.
   */
  behov: { for_: number; etter: number; helligdager: boolean; ferreHelligdager: boolean } | null
  /**
   * Prognosen når rollevekten er endret eller vakttypen ikke bemannes i dag,
   * og det skal fordeles vakter etter endringene; `for_` er null når ingen
   * vakter fordeles i dag (intet behov, eller behov 0 alle dager).
   */
  prognose: { for_: Fordeling | null; etter: Fordeling } | null
  /**
   * Når prognosen ellers ville vært med, men ingen vakter skal fordeles etter
   * endringene: `etter` når det fordeles vakter i dag, `begge` når det heller
   * ikke gjør det. En relativ fordeling av 0 vakter vises ikke.
   */
  utenVakter: 'etter' | 'begge' | null
  /** Stillinger med endret rollevekt der ingen aktive medarbeidere finnes. */
  utenMedarbeidere: string[]
}

const perUke = (b: StaffingRequirement) => b.perWeekday.reduce((s, n) => s + n, 0)

/** Behovet, når det gir vakter å fordele; et behov på 0 alle dager gir ingen. */
const medVakter = (b: StaffingRequirement | null | undefined) => (b && perUke(b) > 0 ? b : null)

/**
 * Én vurdering per vakttype der rollevekten eller bemanningsbehovet er
 * endret, i endringenes rekkefølge, med medarbeiderne, kvalifikasjonene og
 * vaktandelene som gjelder `dag`. En vakttype som ikke lenger skal bemannes,
 * får ingen vurdering: endringen og dekningen sier det som trengs.
 */
export function vurderinger(tilstand: PlannerState, gjeldende: RuleSet, utkast: RuleSet, dag: IsoDate, endret: readonly Endring[]): Vurdering[] {
  const statuser = [...new Set(endret.flatMap((e) => (e.slag === 'rollevekt' || e.slag === 'bemanning' ? [e.statusId] : [])))]
  return statuser.flatMap((statusId) => {
    const for_ = behovet(gjeldende, statusId)
    const etter = behovet(utkast, statusId)
    if (!etter) return []
    const vekter = endret.flatMap((e) => (e.slag === 'rollevekt' && e.statusId === statusId ? [e.stilling] : []))
    const bemanning = endret.some((e) => e.slag === 'bemanning' && e.statusId === statusId)
    const grupper = medarbeidergrunnlag(tilstand, utkast, statusId, dag)
    const behov =
      for_ && bemanning
        ? { for_: perUke(for_), etter: perUke(etter), helligdager: for_.onHolidays !== etter.onHolidays, ferreHelligdager: !for_.onHolidays || !etter.onHolidays }
        : null
    const fordeles = medVakter(for_)
    const vurderes = vekter.length > 0 || !fordeles
    const prognose = vurderes && medVakter(etter) ? { for_: fordeles ? fordeling(grupper, fordeles) : null, etter: fordeling(grupper, etter) } : null
    const utenVakter = vurderes && !prognose ? (fordeles ? 'etter' : 'begge') : null
    const utenMedarbeidere = vekter.filter((s) => !grupper.some((g) => g.stilling === s))
    return [{ statusId, grupper, behov, prognose, utenVakter, utenMedarbeidere }]
  })
}
