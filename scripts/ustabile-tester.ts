/**
 * Lista over ustabile tester i CI: tester som ble røde og så grønne på samme
 * commit de siste to ukene (`src/drift/ustabiletester.ts`, `docs/testing.md`).
 * Kjøres hver natt av `.github/workflows/fullstendig-testkjoring.yml`.
 *
 *   npm run ustabile-tester -- <fil>
 *
 * Skriver oversikten til `<fil>` og til `GITHUB_STEP_SUMMARY`, og `antall` til
 * `GITHUB_OUTPUT` (0 når det ikke er noe å følge opp). Arbeidsflyten legger
 * den i Issue-et. Miljøet: `GH_TOKEN` og `GITHUB_REPOSITORY`. Leser bare; kan
 * noe ikke leses, avslutter den med 1 uten å skrive en ufullstendig liste.
 */
import { appendFileSync, writeFileSync } from 'node:fs'
import {
  ARBEIDSFLYTER,
  DOGN,
  feiledeTester,
  harUstabile,
  MAKS_TREFF_PER_SOK,
  rodeSomBleGronne,
  sokedogn,
  TITTEL,
  ustabilMarkdown,
  ustabiloversikt,
  utfallAv,
  type Jobbforsok,
} from '../src/drift/ustabiletester'
import { githubJobblogg, githubRest, type Restkall } from '../src/github/rest'

interface Kjoring {
  id: number
  head_sha: string
  run_attempt: number
  conclusion: string | null
}

const MAKS_SIDER = 30

/**
 * Alle sidene av en liste i Actions-API-et, under nøkkelen `felt`. Med `tak`
 * stopper den når søket har så mange treff at GitHub ikke gir alle.
 */
async function alleSider<T>(api: Restkall, sti: string, felt: string, tak?: number): Promise<T[]> {
  const ut: T[] = []
  for (let side = 1; side <= MAKS_SIDER; side += 1) {
    const svar = (await api(`${sti}${sti.includes('?') ? '&' : '?'}per_page=100&page=${side}`)) as Record<string, unknown> | null
    const rader = svar?.[felt]
    if (!Array.isArray(rader)) throw new Error(`Fikk ingen gyldig liste fra ${sti.split('?')[0]}.`)
    if (tak !== undefined && (typeof svar?.total_count !== 'number' || svar.total_count >= tak)) throw new Error(`${svar?.total_count ?? 'Ukjent antall'} treff fra ${sti}: GitHub gir høyst ${tak}, så lista ville blitt ufullstendig.`)
    ut.push(...(rader as T[]))
    if (rader.length < 100) return ut
  }
  throw new Error(`Over ${MAKS_SIDER * 100} rader fra ${sti.split('?')[0]}: avbryter for sikkerhets skyld.`)
}

/** Jobbene i hvert forsøk på kjøringene som kan ha en rød jobb som ble grønn. */
async function jobbforsok(api: Restkall, fra: Date, til: Date): Promise<Jobbforsok[]> {
  const kjoringer: Kjoring[] = []
  for (const flyt of ARBEIDSFLYTER) {
    for (const dogn of sokedogn(fra, til)) kjoringer.push(...(await alleSider<Kjoring>(api, `actions/workflows/${flyt}/runs?created=${dogn}`, 'workflow_runs', MAKS_TREFF_PER_SOK)))
  }
  const perCommit = new Map<string, Kjoring[]>()
  for (const k of kjoringer) perCommit.set(k.head_sha, [...(perCommit.get(k.head_sha) ?? []), k])
  // Bare en commit som er kjørt mer enn én gang, kan ha blitt både rød og grønn.
  const aktuelle = [...perCommit.values()].filter((gruppe) => gruppe.length > 1 || gruppe[0]!.run_attempt > 1).flat()
  const ut: Jobbforsok[] = []
  for (const k of aktuelle) {
    for (let forsok = 1; forsok <= k.run_attempt; forsok += 1) {
      const jobber = await alleSider<Record<string, unknown>>(api, `actions/runs/${k.id}/attempts/${forsok}/jobs`, 'jobs')
      for (const j of jobber) {
        if (typeof j.id !== 'number' || typeof j.name !== 'string' || typeof j.completed_at !== 'string') continue
        ut.push({ sha: k.head_sha, jobb: j.name, id: j.id, ferdig_kl: j.completed_at, utfall: utfallAv(j.conclusion), lenke: String(j.html_url ?? '') })
      }
    }
  }
  return ut
}

const fil = process.argv.slice(2).find((a) => !a.startsWith('-'))
const repo = process.env.GITHUB_REPOSITORY?.trim()
const token = process.env.GH_TOKEN?.trim()

try {
  if (!repo || !token) throw new Error('Mangler GitHub-repoet eller nøkkelen.')
  if (!fil) throw new Error('Mangler fila oversikten skal skrives til.')
  const na = new Date()
  const api = githubRest(repo, token)
  const logg = githubJobblogg(repo, token)
  const rode = rodeSomBleGronne(await jobbforsok(api, new Date(na.getTime() - DOGN * 86_400_000), na))
  const funn: { jobb: Jobbforsok; tester: string[] }[] = []
  for (const jobb of rode) funn.push({ jobb, tester: feiledeTester((await logg(jobb.id)) ?? '') })
  const oversikt = ustabiloversikt(funn)
  const tekst = ustabilMarkdown(oversikt, na.toISOString())
  writeFileSync(fil, tekst)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${TITTEL}\n\n${tekst}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `antall=${harUstabile(oversikt) ? oversikt.tester.length + oversikt.uten.length : 0}\n`)
  console.log(`${TITTEL}: ${oversikt.tester.length} tester, ${oversikt.uten.length} jobber uten navngitt test (${rode.length} røde jobber som ble grønne).`)
} catch (e) {
  const melding = e instanceof Error ? e.message : String(e)
  console.log(`::error title=${TITTEL}::${melding}`)
  process.exitCode = 1
}
