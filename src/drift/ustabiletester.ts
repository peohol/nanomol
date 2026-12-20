/**
 * Ustabile tester i CI: tester som ble røde og så grønne på samme commit
 * (`docs/testing.md`, «Ustabile tester»).
 *
 * Samme kode ga da ulikt svar, så årsaken ligger i testen eller i det den
 * venter på, ikke i endringen som ble stoppet. (Ett unntak: i en PR tester CI
 * sammenslåingen med `main`, så `main` kan være rettet mellom to kjøringer av
 * samme commit. Lista sier fra om det.) Hver slik rød kjøring koster en
 * runde venting og gjør det lettere å overse en ekte feil. Lista skrives hver
 * natt (`scripts/ustabile-tester.ts`), så de blir rettet i stedet for kjørt
 * om igjen. Ingen test kjøres automatisk på nytt: det ville skjult ekte kappløp.
 *
 * Her står reglene, uten nett: hvilke røde jobber som teller, hva loggen sier
 * feilet, og oversikten som skrives.
 */

/** Hvor langt tilbake lista ser. */
export const DOGN = 14

/**
 * Flest kjøringer GitHub gir for ett søk med datofilter. Lista spør derfor om
 * ett døgn om gangen ({@link sokedogn}), og stopper heller enn å skrive en
 * ufullstendig liste om ett døgn skulle nå grensen.
 */
export const MAKS_TREFF_PER_SOK = 1000

/** Datoene (UTC) fra og med døgnet `fra` ligger i, til og med døgnet til `til`: ett søk per døgn. */
export function sokedogn(fra: Date, til: Date): string[] {
  const ut: string[] = []
  for (let d = Date.UTC(fra.getUTCFullYear(), fra.getUTCMonth(), fra.getUTCDate()); d <= til.getTime(); d += 86_400_000) ut.push(new Date(d).toISOString().slice(0, 10))
  return ut
}

/** Arbeidsflytene som kjører testene. */
export const ARBEIDSFLYTER = ['ci.yml', 'fullstendig-testkjoring.yml'] as const

/** Tittelen på Issue-et lista står i. */
export const TITTEL = 'Ustabile tester i CI'

/**
 * Samlejobben i CI (`ci.yml`), som bare gjentar utfallet av de andre jobbene.
 * Uten en navngitt test i loggen er den ikke med i lista; før testene ble delt
 * i flere jobber (12.12.2026), kjørte jobben med dette navnet testene selv.
 */
export const SAMLEJOBB = 'Migrasjoner, tester og bygg'

/** Én jobb i ett forsøk på én kjøring. */
export interface Jobbforsok {
  /** Commiten kjøringen gjaldt. */
  sha: string
  /** Navnet på jobben, f.eks. «tester / Tester 2/6». */
  jobb: string
  id: number
  ferdig_kl: string
  utfall: 'gronn' | 'rod' | 'annet'
  lenke: string
}

/** GitHubs `conclusion` for en jobb som utfallet her. Avbrutte og hoppet over er verken røde eller grønne. */
export const utfallAv = (konklusjon: unknown): Jobbforsok['utfall'] =>
  konklusjon === 'success' ? 'gronn' : konklusjon === 'failure' || konklusjon === 'timed_out' ? 'rod' : 'annet'

/**
 * De røde jobbene som senere ble grønne på samme commit: samme jobb, samme
 * kode, annet svar. En jobb som bare er rød, er en vanlig feil og er ikke med.
 */
export function rodeSomBleGronne(jobber: readonly Jobbforsok[]): Jobbforsok[] {
  const sistGronn = new Map<string, string>()
  const nokkel = (j: Jobbforsok) => `${j.sha}\n${j.jobb}`
  for (const j of jobber) {
    if (j.utfall !== 'gronn') continue
    const for_ = sistGronn.get(nokkel(j))
    if (!for_ || j.ferdig_kl > for_) sistGronn.set(nokkel(j), j.ferdig_kl)
  }
  const sett = new Set<number>()
  return jobber
    .filter((j) => j.utfall === 'rod' && (sistGronn.get(nokkel(j)) ?? '') > j.ferdig_kl)
    .filter((j) => !sett.has(j.id) && sett.add(j.id))
    .sort((a, b) => a.ferdig_kl.localeCompare(b.ferdig_kl))
}

const FARGEKODER = /\u001b\[[0-9;]*m/g
const FEILLINJE = /^\s*FAIL\s+(\S+\.test\.tsx?)(?:\s+>\s+(.+?)|\s+\[.*\])?\s*$/

/**
 * Testene loggen fra en jobb melder som feilet, slik Vitest skriver dem:
 * «fil > gruppe > test», eller bare fila når den ikke lot seg laste.
 */
export function feiledeTester(logg: string): string[] {
  const ut = new Set<string>()
  for (const linje of logg.split('\n')) {
    // Hver linje begynner med tidspunktet GitHub la den i loggen.
    const treff = FEILLINJE.exec(linje.replace(FARGEKODER, '').replace(/^\uFEFF?\S+Z /, ''))
    if (treff) ut.add(treff[2] ? `${treff[1]} > ${treff[2]}` : treff[1]!)
  }
  return [...ut]
}

/** En test som ble rød og så grønn på samme commit. */
export interface Ustabil {
  test: string
  /** Jobbene den feilet i, eldste først. */
  jobber: Jobbforsok[]
}

export interface Ustabiloversikt {
  tester: Ustabil[]
  /** Røde jobber som ble grønne uten at loggen navngir en test: oppsett, nettverk eller bygg. */
  uten: Jobbforsok[]
}

/** Samler funnene per test: oftest først, så nyest. */
export function ustabiloversikt(funn: readonly { jobb: Jobbforsok; tester: readonly string[] }[]): Ustabiloversikt {
  const perTest = new Map<string, Jobbforsok[]>()
  const uten: Jobbforsok[] = []
  for (const { jobb, tester } of funn) {
    if (tester.length === 0 && jobb.jobb !== SAMLEJOBB) uten.push(jobb)
    for (const test of tester) perTest.set(test, [...(perTest.get(test) ?? []), jobb])
  }
  const sist = (jobber: Jobbforsok[]) => jobber[jobber.length - 1]!.ferdig_kl
  const tester = [...perTest].map(([test, jobber]) => ({ test, jobber: [...jobber].sort((a, b) => a.ferdig_kl.localeCompare(b.ferdig_kl)) }))
  tester.sort((a, b) => b.jobber.length - a.jobber.length || sist(b.jobber).localeCompare(sist(a.jobber)) || a.test.localeCompare(b.test))
  return { tester, uten }
}

/** Sant når det er noe å følge opp. */
export const harUstabile = (o: Ustabiloversikt) => o.tester.length > 0 || o.uten.length > 0

const MAKS_RADER = 50
const MAKS_LENKER = 5
const dato = (kl: string) => kl.slice(0, 10)
/** Navnet som kode: det kommer fra en logg, og skal ikke leses som lenker, omtaler eller tabellskiller. */
const celle = (tekst: string) => `\`${tekst.replace(/`/g, "'").replace(/\|/g, '\\|')}\``
const lenker = (jobber: readonly Jobbforsok[]) =>
  jobber
    .slice(-MAKS_LENKER)
    .map((j) => `[${dato(j.ferdig_kl)}](${j.lenke})`)
    .join(', ')

/** Oversikten slik den står i Issue-et og på kjøringen. */
export function ustabilMarkdown(o: Ustabiloversikt, na: string): string {
  const innledning = `Tester som ble røde og så grønne på samme commit de siste ${DOGN} døgnene, per ${dato(na)}. Samme kode ga ulikt svar, så årsaken ligger nesten alltid i testen eller i det den venter på, ikke i endringen som ble stoppet.`
  if (!harUstabile(o)) return `${innledning}\n\nIngen de siste ${DOGN} døgnene.\n`
  const deler = [innledning]
  if (o.tester.length > 0) {
    const rader = o.tester.slice(0, MAKS_RADER).map((t) => `| ${celle(t.test)} | ${t.jobber.length} | ${lenker(t.jobber)} |`)
    deler.push(['| Test | Ganger | De siste kjøringene |', '| --- | --- | --- |', ...rader].join('\n'))
    if (o.tester.length > MAKS_RADER) deler.push(`… og ${o.tester.length - MAKS_RADER} til.`)
  }
  if (o.uten.length > 0) deler.push(`Røde jobber som ble grønne uten at loggen navngir en test (oppsett, nettverk eller bygg): ${o.uten.length} (${lenker(o.uten)}).`)
  deler.push(
    'Rett årsaken i testen (`docs/testing.md`, «Ustabile tester»); ingen test kjøres automatisk om igjen. Lista skrives på nytt hver natt, og Issue-et lukkes når den er tom.',
    `Les datoene: en test som er rettet, står her til den siste røde kjøringen er eldre enn ${DOGN} døgn. I en PR tester CI sammenslåingen med \`main\`, så en rød og så grønn kjøring av samme commit kan en sjelden gang skyldes at \`main\` ble rettet imellom.`,
  )
  return `${deler.join('\n\n')}\n`
}
