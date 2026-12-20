/**
 * Den nattlige nettleserkontrollen: kjører forløpene i `NATTLIGE_FORLOP`
 * (`src/drift/nettleserkontroll.ts`, `docs/testing.md`) etter hverandre i det
 * lokale testmiljøet (`docs/qa-testmiljo.md`). Kjøres hver natt av
 * `.github/workflows/fullstendig-testkjoring.yml`, og kan kjøres for hånd der
 * Docker og Playwright finnes:
 *
 *   npm run nettleserkontroll [-- <mappe for logger og skjermbilder>]
 *
 * Et forløp som feiler, prøves én gang til. Går det grønt da, står det som
 * ustabilt i sammendraget; feiler det igjen, avslutter kontrollen med 1.
 * Sammendraget skrives til `GITHUB_STEP_SUMMARY` når den finnes. Aldri mot
 * produksjonen: forløpene får ikke det som kunne valgt den (`barnemiljo`).
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { barnemiljo, feilet, FRIST_MS, NATTLIGE_FORLOP, sammendrag, skalProvesIgjen, type Forlopsresultat, type Forsok } from '../src/drift/nettleserkontroll'

const ROT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [mappe] = process.argv.slice(2).filter((a) => a !== '--')
if (mappe) mkdirSync(mappe, { recursive: true })

/** Så mye av det forløpet skrev som sammendraget tar med når det feilet. */
const SLUTTLINJER = 40

/**
 * Kjører ett forløp i sin egen prosessgruppe og gir avslutningskoden og alt
 * det skrev. Går det over fristen, stoppes hele gruppen, så appen forløpet
 * serverte, ikke står igjen på porten det neste trenger.
 */
function kjor(fil: string, miljo: Record<string, string>): Promise<{ ok: boolean; tekst: string }> {
  return new Promise((ferdig) => {
    const prosess = spawn('npx', ['vite-node', fil], { cwd: ROT, env: miljo, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const deler: string[] = []
    prosess.stdout.on('data', (d: Buffer) => deler.push(d.toString()))
    prosess.stderr.on('data', (d: Buffer) => deler.push(d.toString()))
    const stoppGruppen = () => {
      try {
        process.kill(-prosess.pid!, 'SIGKILL')
      } catch {
        // Allerede avsluttet.
      }
    }
    const frist = setTimeout(() => {
      deler.push(`\nForløpet ble stoppet etter ${FRIST_MS / 60_000} minutter.`)
      stoppGruppen()
    }, FRIST_MS)
    const slutt = (kode: number | null, feil?: Error) => {
      clearTimeout(frist)
      stoppGruppen()
      ferdig({ ok: kode === 0, tekst: `${deler.join('')}${feil ? `\n${feil.message}` : ''}` })
    }
    prosess.once('error', (feil) => slutt(null, feil))
    prosess.once('close', (kode) => slutt(kode))
  })
}

const resultater: Forlopsresultat[] = []
for (const forlop of NATTLIGE_FORLOP) {
  const navn = basename(forlop.fil).replace(/\.[^.]+$/, '')
  const forsok: Forsok[] = []
  do {
    const merke = `${navn}-${forsok.length + 1}`
    console.log(`[nettleserkontroll] ${forlop.fil}, forsøk ${forsok.length + 1}`)
    const start = Date.now()
    const { ok, tekst } = await kjor(forlop.fil, { ...barnemiljo(process.env), ...(mappe && { QA_SKJERMBILDER: join(mappe, merke) }) })
    if (mappe) writeFileSync(join(mappe, `${merke}.log`), tekst)
    forsok.push({ ok, sekunder: (Date.now() - start) / 1000, ...(!ok && { slutt: tekst.trimEnd().split('\n').slice(-SLUTTLINJER).join('\n') }) })
    console.log(`[nettleserkontroll] ${ok ? 'grønt' : 'feilet'} etter ${Math.round(forsok.at(-1)!.sekunder)} s`)
    if (!ok) console.log(forsok.at(-1)!.slutt)
  } while (skalProvesIgjen(forsok))
  resultater.push({ forlop, forsok })
}

const tekst = sammendrag(resultater)
console.log(`\n${tekst}`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${tekst}\n`)
process.exit(feilet(resultater) ? 1 : 0)
