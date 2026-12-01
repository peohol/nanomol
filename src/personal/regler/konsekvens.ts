/**
 * Hva et utkast til nye regler endrer, og hva det betyr i praksis (P7c,
 * #672, docs/personal.md §8.8, «Regler»): grunnlaget for dialogen «Hva vil de
 * foreslåtte endringene medføre?» og for forklaringene bak info-ikonene.
 *
 * Alt her er rene funksjoner over domenets `RuleSet` og `PlannerState`.
 * Tall vises bare der de er regnet ut: den endrede dekningen (`ruleImpact`)
 * og den forventede andelen per stilling ({@link forventetAndel}), som er
 * motorens egen forventning (`categoryWeight`, `dutyShareAt`, §6.2) med
 * uttalte forutsetninger. Ingenting her gjetter på hvor mye et forslag vil
 * endre seg.
 */
import { categoryWeight } from '@delt/personal/allocation/expected'
import { allocationSettings } from '@delt/personal/catalog'
import { dutyShareAt } from '@delt/personal/dutyShare'
import type { AllocationSettings, IsoDate, PlannerState, RuleSet, StaffingRequirement } from '@delt/personal/types'
import { behovIRekkefolge, erEndret, STANDARDVEKT } from './modell'

// --- Forklaringene ---------------------------------------------------------------------------

/**
 * Innstillingene i fordelingen, i prioritert rekkefølge (Peder 26.11.2026):
 * navnet i fanen og en kort forklaring på hva innstillingen faktisk påvirker
 * (docs/personal.md §6.1, `allocation/cost.ts`). Brukes av info-ikonene og av
 * konsekvensvurderingen, så de sier det samme.
 */
export const FORDELINGSVALG: readonly { felt: keyof AllocationSettings; navn: string; forklaring: string }[] = [
  {
    felt: 'historyFairness',
    navn: 'Historisk utjevning',
    forklaring: 'Hvor sterkt fordelingen jevner ut skjevheter fra tidligere vakter, så hver medarbeider over tid nærmer seg sitt forventede antall.',
  },
  { felt: 'spacing', navn: 'Avstand mellom vakter', forklaring: 'Hvor sterkt fordelingen unngår at samme medarbeider får vakter tett på hverandre.' },
  {
    felt: 'shortTerm',
    navn: 'Jevn belastning over tid',
    forklaring: 'Hvor sterkt fordelingen unngår at mange vakter samler seg på samme medarbeider innenfor det korte vinduet.',
  },
  {
    felt: 'periodFairness',
    navn: 'Rettferdighet i perioden',
    forklaring: 'Hvor sterkt fordelingen jevner ut antallet innenfor perioden som fordeles, sett for seg selv, uten tidligere vakter.',
  },
  { felt: 'weekday', navn: 'Variasjon i ukedager', forklaring: 'Hvor sterkt fordelingen sprer hver medarbeiders vakter på ulike ukedager.' },
  {
    felt: 'mixedCategories',
    navn: 'Ulik stilling samme dag',
    forklaring: 'Hvor sterkt fordelingen unngår at ulike vakttyper samme dag går til medarbeidere i samme stilling.',
  },
  {
    felt: 'stability',
    navn: 'Stabilitet ved ny fordeling',
    forklaring: 'Hvor sterkt et nytt forslag beholder gyldige vakter fra kladden i stedet for å bytte dem ut uten god grunn.',
  },
  {
    felt: 'historyDays',
    navn: 'Tidshorisont for utjevning',
    forklaring: 'Hvor mange dager bakover fra slutten av perioden tidligere vakter telles med i den historiske utjevningen.',
  },
  { felt: 'shortWindowDays', navn: 'Det korte vinduet', forklaring: 'Lengden på periodene der jevn belastning over tid måles.' },
  {
    felt: 'catchUpLimit',
    navn: 'Største ekstra utjevning i én plan',
    forklaring:
      'Hvor mange prosent flere vakter enn sin andel i perioden en medarbeider høyst skal få i én plan for å ta igjen tidligere underskudd. Resten tas igjen senere. Dekning går foran.',
  },
]

/** Hva belastningen for en vakttype påvirker (`allocation/cost.ts`). */
export const BELASTNING_FORKLARING =
  'Hvor tung vakttypen regnes når vaktene spres i tid: avstand mellom vakter, jevn belastning og ukedager. 1 er vanlig, 1,5 teller som halvannen vakt. Endrer ikke hvor mange vakter hver skal ha.'

/** Hva rollevekten er: en relativ andel per medarbeider, ikke et antall vakter. */
export const ROLLEVEKT_FORKLARING =
  'Relativ vekt per medarbeider i stillingen: med 2 mot 1 forventes en medarbeider i den første stillingen å få dobbelt så mange av vakttypen som en i den andre, når alt annet er likt. Tomt felt teller 1.'

// --- Endringene ------------------------------------------------------------------------------

/** Én endring i utkastet, slik dialogen forklarer den. */
export type Endring =
  | { slag: 'bemanning'; statusId: string; for_: StaffingRequirement | null; etter: StaffingRequirement | null }
  /** `for_` er null når behovet er nytt: verdien er valgt sammen med behovet. */
  | { slag: 'rollevekt'; statusId: string; stilling: string; for_: number | null; etter: number }
  | { slag: 'belastning'; statusId: string; for_: number | null; etter: number }
  | { slag: 'fordeling'; felt: keyof AllocationSettings; for_: number; etter: number }
  /** Noe annet i oppsettet enn det fanen endrer (statusene, arbeidskalenderen, flagget for fast bemanning). */
  | { slag: 'annet' }

const behovet = (r: RuleSet, statusId: string) => r.staffing.find((s) => s.statusId === statusId) ?? null
const sammeBehov = (a: StaffingRequirement | null, b: StaffingRequirement | null) =>
  a !== null && b !== null && a.onHolidays === b.onHolidays && a.perWeekday.every((n, i) => n === b.perWeekday[i])
const vekt = (b: StaffingRequirement | null, stilling: string) => b?.categoryWeights?.[stilling] ?? STANDARDVEKT
const belastning = (b: StaffingRequirement | null) => b?.load ?? 1
/** Verdien før: null for et nytt behov, ellers verdien den teller som. */
const forVerdi = <T>(b: StaffingRequirement | null, verdi: (b: StaffingRequirement) => T): T | null => (b ? verdi(b) : null)

/**
 * Endringene fra `gjeldende` til `utkast`: bemanningen per status, rollevekten
 * per status og stilling, belastningen og innstillingene i fordelingen, i
 * fanens rekkefølge. Rollevekt og belastning sammenlignes med verdien de
 * teller som (tomt felt teller 1). For et nytt behov vises hver rollevekt og
 * belastning som er satt, så det som velges sammen med behovet, også står i
 * gjennomgangen. Alt annet som er endret, blir én `annet`-endring, så
 * ingenting lagres uten å vises.
 */
export function endringer(gjeldende: RuleSet, utkast: RuleSet): Endring[] {
  const ut: Endring[] = []
  const statuser = [...new Set([...behovIRekkefolge(utkast), ...behovIRekkefolge(gjeldende)].map((b) => b.statusId))]
  for (const statusId of statuser) {
    const for_ = behovet(gjeldende, statusId)
    const etter = behovet(utkast, statusId)
    if (!sammeBehov(for_, etter)) ut.push({ slag: 'bemanning', statusId, for_, etter })
  }
  for (const statusId of statuser) {
    const for_ = behovet(gjeldende, statusId)
    const etter = behovet(utkast, statusId)
    if (!etter) continue
    const stillinger = [...new Set([...Object.keys(for_?.categoryWeights ?? {}), ...Object.keys(etter.categoryWeights ?? {})])].sort()
    for (const stilling of stillinger) {
      if (for_ && vekt(for_, stilling) === vekt(etter, stilling)) continue
      ut.push({ slag: 'rollevekt', statusId, stilling, for_: forVerdi(for_, (b) => vekt(b, stilling)), etter: vekt(etter, stilling) })
    }
  }
  for (const statusId of statuser) {
    const for_ = behovet(gjeldende, statusId)
    const etter = behovet(utkast, statusId)
    if (!etter || (for_ ? belastning(for_) === belastning(etter) : etter.load === undefined)) continue
    ut.push({ slag: 'belastning', statusId, for_: forVerdi(for_, belastning), etter: belastning(etter) })
  }
  const a = allocationSettings(gjeldende)
  const b = allocationSettings(utkast)
  for (const { felt } of FORDELINGSVALG) if (a[felt] !== b[felt]) ut.push({ slag: 'fordeling', felt, for_: a[felt], etter: b[felt] })
  // Det fanen ikke endrer: er resten av oppsettet likt?
  const resten = (r: RuleSet): RuleSet => ({ ...r, staffing: [], allocation: undefined })
  if (erEndret(resten(gjeldende), resten(utkast))) ut.push({ slag: 'annet' })
  return ut
}

// --- Prognosen for rollevekten ---------------------------------------------------------------

/**
 * Den forventede andelen av en vakttype per stilling dagen `dag` (0–1), slik
 * motoren regner forventet antall (§6.2): hver medarbeider som er aktiv og
 * kvalifisert for vakttypen, får vekten stillingsvekt × vaktandel, og andelen
 * til en stilling er summen av vektene i stillingen delt på summen for alle.
 * Forutsetningen er at alle er like tilgjengelige: fravær, vaktfritak,
 * tidligere vakter og de myke målene er ikke med. `null` når ingen kan ta
 * vakttypen.
 */
export function forventetAndel(tilstand: PlannerState, regler: RuleSet, statusId: string, dag: IsoDate): Map<string, number> | null {
  const def = regler.statuses.find((s) => s.id === statusId)
  const behov = behovet(regler, statusId)
  if (!def || !behov) return null
  const sum = new Map<string, number>()
  let alle = 0
  for (const p of tilstand.people) {
    if (!p.active || (def.requiresQualification && !p.qualifications.includes(statusId))) continue
    const w = categoryWeight(behov.categoryWeights, p.categoryId) * dutyShareAt(tilstand, p.id, dag)
    sum.set(p.categoryId, (sum.get(p.categoryId) ?? 0) + w)
    alle += w
  }
  if (!(alle > 0)) return null
  return new Map([...sum].map(([k, w]) => [k, w / alle]))
}

/** Prognosen før og etter for én vakttype: andelen per stilling, i stillingenes rekkefølge. `for_` er null når behovet er nytt. */
export interface Andelsprognose {
  statusId: string
  rader: { stilling: string; for_: number | null; etter: number }[]
}

/**
 * Prognosene for vakttypene der rollevekten er endret, med medarbeiderne,
 * kvalifikasjonene og vaktandelene som gjelder `dag`. Et nytt behov får
 * bare andelen etter. En vakttype ingen kan ta etter endringen, får ingen
 * prognose.
 */
export function andelsprognoser(tilstand: PlannerState, gjeldende: RuleSet, utkast: RuleSet, dag: IsoDate, endret: readonly Endring[]): Andelsprognose[] {
  const statuser = [...new Set(endret.flatMap((e) => (e.slag === 'rollevekt' ? [e.statusId] : [])))]
  return statuser.flatMap((statusId) => {
    const nytt = !behovet(gjeldende, statusId)
    const for_ = nytt ? null : forventetAndel(tilstand, gjeldende, statusId, dag)
    const etter = forventetAndel(tilstand, utkast, statusId, dag)
    if (!etter || (!nytt && !for_)) return []
    const rader = tilstand.categories
      .map((k) => k.id)
      .filter((k) => for_?.has(k) || etter.has(k))
      .map((stilling) => ({ stilling, for_: for_ ? (for_.get(stilling) ?? 0) : null, etter: etter.get(stilling) ?? 0 }))
    return [{ statusId, rader }]
  })
}

/** En andel som hel prosent. */
export const prosent = (andel: number): string => `${Math.round(andel * 100)} %`
