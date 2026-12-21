/**
 * Fanen Regler (P4e, #643, docs/personal.md §8.6): oppsettet slik den lokale
 * administratoren ser og endrer det, og utkastet til et nytt.
 *
 * Statuskatalogen vises, men endres ikke her (A-STA-06). Det som endres, er
 * bemanningsbehovene (antall per ukedag, helligdager, rollevekt per stilling
 * og belastning), vektene i fordelingen (A-REG-01/03/06, A-NY-19) og, med
 * funksjonen `personal-ferie`, ferieplanleggingen og stillingsgruppene for
 * sårbar bemanning (#1041 §6, A-FER-16). Alt er
 * rene funksjoner over domenets `RuleSet`, og feilene er domenets
 * (`validateRules`), de samme som databasen gir (`personal.oppsettfeil`).
 * Serveren kontrollerer alt på nytt ved lagringen (K-KON-4).
 */
import { addDays } from '@delt/personal/dates'
import { removeStaffing, setStaffing, staffableStatuses, validateRules } from '@delt/personal/commands'
import { isListedStatus } from '@delt/personal/catalog'
import { canCombine } from '@delt/personal/kombinasjoner'
import type { AllocationSettings, IsoDate, RuleSet, StaffCategory, StaffingLevelGroup, StaffingRequirement, StatusDefinition, Unit, VacationSettings } from '@delt/personal/types'
import type { Kalendergrunnlag } from '../kalender/data'
import { erMedFremover } from '../medarbeidere/modell'

/** Regelsettet uten det databasen setter selv ved lagringen (`personal.regelsett`). */
export type Regler = Omit<RuleSet, 'version' | 'effectiveFrom'>

/** Det `public.personal_lagre_oppsett` tar imot: enheten og reglene. */
export interface Lagringsoppsett {
  enhet: Pick<Unit, 'timeZone' | 'workYearStartMonth' | 'hideWeekendsByDefault'>
  regler: Regler
}

/** Reglene slik de lagres, uten versjonen og datoen databasen setter. */
export function reglerAv(regelsett: RuleSet): Regler {
  const { version: _v, effectiveFrom: _f, ...regler } = regelsett
  return regler
}

export const tilLagring = (enhet: Unit, regelsett: RuleSet): Lagringsoppsett => ({
  enhet: { timeZone: enhet.timeZone, workYearStartMonth: enhet.workYearStartMonth, hideWeekendsByDefault: enhet.hideWeekendsByDefault },
  regler: reglerAv(regelsett),
})

/** JSON med nøklene sortert, så to like regelsett er like uansett rekkefølgen databasen gir feltene i. */
function kanonisk(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(kanonisk)
  if (typeof v === 'object' && v !== null)
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, kanonisk(x)]),
    )
  return v
}

/** Ville utkastet lagret noe annet enn det som gjelder? */
export const erEndret = (utkast: RuleSet, gjeldende: RuleSet): boolean =>
  JSON.stringify(kanonisk(reglerAv(utkast))) !== JSON.stringify(kanonisk(reglerAv(gjeldende)))

/** Feilene i utkastet, slik serveren også ville gitt dem. */
export const utkastfeil = (utkast: RuleSet): string[] => validateRules(utkast)

// --- Statuskatalogen -----------------------------------------------------------------------

/**
 * Vaktfritaket statusen gir (§6.2), med teksten i kolonnen «Vaktfritak» (A-REG-06).
 * En status med vaktvalget gir det bare med svaret «Nei» (B24): svarene som godtar
 * vakter, gir det aldri.
 */
export const FRITAKSTEKST: Record<NonNullable<StatusDefinition['dutyExemption']> | 'none' | 'choice', string> = {
  always: 'Alltid',
  administrative: 'Når administrator gir det',
  choice: 'Når svaret er «Nei»',
  none: 'Nei',
}
export const fritakstekst = (s: StatusDefinition): string =>
  FRITAKSTEKST[s.dutyExemption === 'always' && s.acceptsDuties ? 'choice' : (s.dutyExemption ?? 'none')]

/** Visningsgruppens navn, eller ID-en om gruppen mangler. */
export const gruppenavn = (regler: RuleSet, gruppe: string): string => regler.groups.find((g) => g.id === gruppe)?.name ?? gruppe

// --- Bemanningsbehovene --------------------------------------------------------------------

/** Behovene i statuskatalogens rekkefølge, så en rad ikke flytter seg når den endres. */
export function behovIRekkefolge(regler: RuleSet): StaffingRequirement[] {
  const plass = new Map(regler.statuses.map((s, i) => [s.id, i]))
  return [...regler.staffing].sort((a, b) => (plass.get(a.statusId) ?? 0) - (plass.get(b.statusId) ?? 0))
}

/** Statusene som kan få et nytt bemanningsbehov: de som kan bemannes og ikke har et. */
export function nyeBehov(regler: RuleSet): StatusDefinition[] {
  const har = new Set(regler.staffing.map((s) => s.statusId))
  return staffableStatuses(regler).filter((s) => !har.has(s.id))
}

const behov = (regler: RuleSet, statusId: string): StaffingRequirement => {
  const r = regler.staffing.find((s) => s.statusId === statusId)
  if (!r) throw new Error('Bemanningsbehovet finnes ikke.')
  return r
}
const endreBehov = (regler: RuleSet, statusId: string, endre: (r: StaffingRequirement) => StaffingRequirement): RuleSet =>
  setStaffing(regler, endre(behov(regler, statusId)))

/**
 * Et nytt behov: én hver arbeidsdag i arbeidskalenderen, ikke helligdager,
 * standard vekter. Et behov som finnes, endres ikke.
 */
export function leggTilBehov(regler: RuleSet, statusId: string, arbeidsdager: readonly boolean[]): RuleSet {
  if (regler.staffing.some((s) => s.statusId === statusId)) return regler
  const perWeekday = arbeidsdager.map((a) => (a ? 1 : 0)) as StaffingRequirement['perWeekday']
  return setStaffing(regler, { statusId, perWeekday, onHolidays: false })
}

export const fjernBehov = (regler: RuleSet, statusId: string): RuleSet => removeStaffing(regler, statusId)

export const settAntall = (regler: RuleSet, statusId: string, ukedag: number, antall: number): RuleSet =>
  endreBehov(regler, statusId, (r) => ({ ...r, perWeekday: r.perWeekday.map((n, i) => (i === ukedag ? antall : n)) as StaffingRequirement['perWeekday'] }))

export const settHelligdager = (regler: RuleSet, statusId: string, onHolidays: boolean): RuleSet => endreBehov(regler, statusId, (r) => ({ ...r, onHolidays }))

/**
 * Stillingene fanen viser rollevekt for: de som medarbeiderne i kalenderen
 * fremover har (som fanen Medarbeidere, `erMedFremover`), i stillingslistens
 * rekkefølge, ikke hele appens stillingsliste (P7c). Motoren er den samme:
 * en vekt for en stilling ingen har, står i oppsettet og virker ikke.
 * `utenStilling` er dem som mangler stilling, eller har en som ikke er i
 * lista; de teller med standardvekten (A-NY-19, B14).
 */
export function relevanteStillinger(g: Pick<Kalendergrunnlag, 'kategorier' | 'medarbeidere' | 'iDag'>): { stillinger: StaffCategory[]; utenStilling: number } {
  const kjente = new Set(g.kategorier.map((k) => k.id))
  const med = g.medarbeidere.filter((m) => erMedFremover(m, g.iDag))
  const har = new Set(med.flatMap((m) => (m.stilling && kjente.has(m.stilling) ? [m.stilling] : [])))
  return { stillinger: g.kategorier.filter((k) => har.has(k.id)), utenStilling: med.filter((m) => !m.stilling || !kjente.has(m.stilling)).length }
}

/** Kan bemanningsbehovene endres i fanen, eller er de et fast fagmiljøoppsett (`fixedStaffing`)? */
export const bemanningKanEndres = (regler: RuleSet): boolean => regler.fixedStaffing !== true

/** Tar alle behovene i oppsettet bare ja/nei per dag (én per dag), så «antall» ville vært misvisende? */
export const bareJaNei = (regler: RuleSet): boolean => regler.staffing.every((b) => regler.statuses.find((s) => s.id === b.statusId)?.uniquePerDay === true)

/** Uten vekt teller stillingen 1 (A-NY-19); en tom rollevekt fjernes derfor fra oppsettet. */
export const STANDARDVEKT = 1

export const settRollevekt = (regler: RuleSet, statusId: string, stilling: string, vekt: number | undefined): RuleSet =>
  endreBehov(regler, statusId, (r) => {
    const { [stilling]: _, ...andre } = r.categoryWeights ?? {}
    const categoryWeights = vekt === undefined ? andre : { ...andre, [stilling]: vekt }
    const { categoryWeights: _gammel, ...uten } = r
    return Object.keys(categoryWeights).length ? { ...uten, categoryWeights } : uten
  })

export const settBelastning = (regler: RuleSet, statusId: string, load: number | undefined): RuleSet =>
  endreBehov(regler, statusId, (r) => {
    const { load: _, ...uten } = r
    return load === undefined ? uten : { ...uten, load }
  })

/** En vekt i fordelingen; resten av innstillingene står som de er. */
export const settFordeling = (regler: RuleSet, felt: keyof AllocationSettings, verdi: number): RuleSet => ({
  ...regler,
  allocation: { ...regler.allocation, [felt]: verdi } as AllocationSettings,
})

// --- Ferie og bemanning (#1041, #1047) ------------------------------------------------------

/**
 * Statusene ferieplanleggingen kan bruke: ønskene (`wish`) som ferieønske, og
 * de andre som det et godkjent ønske blir. Ingen av dem kan bemannes eller være
 * én per dag (`vacationRuleErrors`); den som står i oppsettet nå, er alltid med.
 */
export function feriestatuser(regler: RuleSet): { onsker: StatusDefinition[]; ferier: StatusDefinition[] } {
  const bemannet = new Set(regler.staffing.map((s) => s.statusId))
  const valgt = new Set([regler.vacation?.wishStatus, regler.vacation?.vacationStatus])
  const mulige = regler.statuses.filter((s) => isListedStatus(s) && ((s.active && !bemannet.has(s.id) && s.uniquePerDay !== true) || valgt.has(s.id)))
  return { onsker: mulige.filter((s) => s.wish), ferier: mulige.filter((s) => !s.wish) }
}

/**
 * Ferieplanleggingen slått på med de første statusene som passer (feriestatusen
 * `ferie` foran de andre), eller `null` når statuskatalogen ikke har noen.
 */
export function nyFerieplanlegging(regler: RuleSet, ferieId: string): VacationSettings | null {
  const { onsker, ferier } = feriestatuser(regler)
  const ferie = ferier.find((s) => s.id === ferieId) ?? ferier[0]
  return onsker[0] && ferie ? { wishStatus: onsker[0].id, vacationStatus: ferie.id } : null
}

/** Ferieplanleggingen i utkastet; `undefined` slår den av. */
export function settFerieplanlegging(regler: RuleSet, vacation: VacationSettings | undefined): RuleSet {
  const { vacation: _, ...uten } = regler
  return vacation ? { ...uten, vacation } : uten
}

/**
 * Statusene leder kan godkjenne i tillegg til ferien når medarbeideren har
 * lagt dem inn selv, som Avspasering (#1236): ikke ønsker, ikke bemannet,
 * ikke ferien selv, og aldri flere av dem samme dag (verken med seg selv eller
 * feriestatusen; `vacationRuleErrors` sier fra om to av dem kan kombineres).
 * De som står i oppsettet nå, er alltid med.
 */
export function godkjenningsstatuser(regler: RuleSet): StatusDefinition[] {
  const v = regler.vacation
  if (!v) return []
  const bemannet = new Set(regler.staffing.map((s) => s.statusId))
  const valgt = new Set(v.approvalStatuses ?? [])
  const kan = (s: StatusDefinition) =>
    s.active && !s.wish && !bemannet.has(s.id) && s.id !== v.vacationStatus && !canCombine(regler, s.id, s.id) && !canCombine(regler, s.id, v.vacationStatus)
  return regler.statuses.filter((s) => isListedStatus(s) && (valgt.has(s.id) || kan(s)))
}

/** Tar statusen med blant dem leder godkjenner (`med`), eller ut; i katalogens rekkefølge, og uten feltet når ingen er valgt. */
export function settGodkjenningsstatus(regler: RuleSet, id: string, med: boolean): RuleSet {
  if (!regler.vacation) return regler
  const { approvalStatuses = [], ...uten } = regler.vacation
  const valgt = new Set(approvalStatuses.filter((x) => x !== id))
  if (med) valgt.add(id)
  const ny = [...regler.statuses.map((s) => s.id).filter((x) => valgt.has(x)), ...[...valgt].filter((x) => !regler.statuses.some((s) => s.id === x))]
  return settFerieplanlegging(regler, ny.length ? { ...uten, approvalStatuses: ny } : uten)
}

/** Teksten ved endring av godkjent ferie; en tom tekst fjernes. */
export const settFerietekst = (regler: RuleSet, tekst: string): RuleSet => {
  if (!regler.vacation) return regler
  const { changeNotice: _, ...uten } = regler.vacation
  return settFerieplanlegging(regler, tekst ? { ...uten, changeNotice: tekst } : uten)
}

/** Tersklene en ny stillingsgruppe får (bestillingen #1041 §6: sårbar under 3, svært sårbar under 2). */
export const NYE_TERSKLER = { vulnerableBelow: 3, criticalBelow: 2 } as const

export const stillingsgrupper = (regler: RuleSet): StaffingLevelGroup[] => regler.staffingLevels?.groups ?? []

const medGrupper = (regler: RuleSet, groups: StaffingLevelGroup[]): RuleSet => {
  const { staffingLevels: _, ...uten } = regler
  return groups.length ? { ...uten, staffingLevels: { groups } } : uten
}

/** En ny, tom stillingsgruppe med den første ledige ID-en `gruppe-N`; stillingene velges etterpå. */
export function leggTilStillingsgruppe(regler: RuleSet, navn: string): RuleSet {
  const grupper = stillingsgrupper(regler)
  const brukt = new Set(grupper.map((g) => g.id))
  let n = grupper.length + 1
  while (brukt.has(`gruppe-${n}`)) n++
  return medGrupper(regler, [...grupper, { id: `gruppe-${n}`, name: navn, categories: [], ...NYE_TERSKLER }])
}

export const endreStillingsgruppe = (regler: RuleSet, id: string, endre: (g: StaffingLevelGroup) => StaffingLevelGroup): RuleSet =>
  medGrupper(regler, stillingsgrupper(regler).map((g) => (g.id === id ? endre(g) : g)))

/** Uten grupper står `staffingLevels` ikke i oppsettet, og ingen bemanning markeres. */
export const fjernStillingsgruppe = (regler: RuleSet, id: string): RuleSet => medGrupper(regler, stillingsgrupper(regler).filter((g) => g.id !== id))

/** Stillingen med i gruppen eller ikke, i stillingslistens rekkefølge (`kategorier`). */
export const settGruppestilling = (regler: RuleSet, id: string, stilling: string, med: boolean, kategorier: readonly StaffCategory[]): RuleSet =>
  endreStillingsgruppe(regler, id, (g) => {
    const valgt = new Set(g.categories.filter((c) => c !== stilling))
    if (med) valgt.add(stilling)
    const plass = new Map(kategorier.map((k, i) => [k.id, i]))
    return { ...g, categories: [...valgt].sort((a, b) => (plass.get(a) ?? Infinity) - (plass.get(b) ?? Infinity)) }
  })

// --- Virkningen -----------------------------------------------------------------------------

/** Største tidsrom per henting av kalenderen (`public.personal_kalender`: `til - fra` høyst 400). */
export const MAKS_HENTING = 400

/** Tidsrommene fra og med `fra` til og med `til`, hvert høyst `maks` dager etter starten. */
export function tidsrom(fra: IsoDate, til: IsoDate, maks = MAKS_HENTING): { fra: IsoDate; til: IsoDate }[] {
  const ut: { fra: IsoDate; til: IsoDate }[] = []
  for (let start = fra; start <= til; start = addDays(start, maks + 1)) {
    const slutt = addDays(start, maks)
    ut.push({ fra: start, til: slutt < til ? slutt : til })
  }
  return ut
}

// --- Visningen -------------------------------------------------------------------------------

const UKEDAG = (stil: 'short' | 'long') => new Intl.DateTimeFormat('nb-NO', { weekday: stil, timeZone: 'UTC' })
const stor = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).replace(/\.$/, '')
/** Ukedagene man–søn, slik `perWeekday` er indeksert (2024-01-01 er en mandag). */
export const UKEDAGER: readonly { kort: string; lang: string }[] = Array.from({ length: 7 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 0, 1 + i))
  return { kort: stor(UKEDAG('short').format(d)), lang: UKEDAG('long').format(d) }
})

/** Et tall slik det står i et felt, med norsk desimaltegn. */
export const visTall = (n: number): string => String(n).replace('.', ',')
