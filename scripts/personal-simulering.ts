/**
 * Langtidssimulering av vakt- og referentfordelingen
 * (docs/personal-simulering.md). Kjøres ved behov, ikke i de ordinære
 * testene:
 *
 *   npm run personal:simulering -- [--scenario a,b] [--fro 20] [--fordeler motor,enkel] [--fordeling '{"spacing":12}'] [--ut fil.json]
 *   npm run personal:simulering -- sammenlign for.json etter.json
 *   npm run personal:simulering -- liste
 *   npm run personal:simulering -- detaljer --scenario blandet --fro 1
 *   npm run personal:simulering -- rekkefolge | eksakt | sokegap | folsomhet [--scenario a] [--fro 1]
 *
 * Bare syntetiske medarbeidere. Samme frø gir samme resultat.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import type { AllocationSettings } from '@delt/personal/types'
import { eksakt, folsomhet, rekkefolge, sokegap } from '../src/personal/simulering/eksperimenter'
import { enkel, motor } from '../src/personal/simulering/fordelere'
import type { Fordeler } from '../src/personal/simulering/forlop'
import { kjorScenario, sammendrag, sammenlign, somTekst, type Sammendrag, type Scenarioresultat } from '../src/personal/simulering/rapport'
import { SCENARIER, scenario } from '../src/personal/simulering/scenarier'

const FORDELERE: Record<string, Fordeler> = { motor, enkel }

const args = process.argv.slice(2)
const valg = (navn: string): string | undefined => {
  const i = args.indexOf(`--${navn}`)
  return i >= 0 ? args[i + 1] : undefined
}

interface Fil {
  resultater: Scenarioresultat[]
  sammendrag: Sammendrag[]
}

/** Sammendraget regnes på nytt fra kjøringene, så en eldre fil følger dagens mål og tabeller. */
const les = (fil: string): Fil => {
  const { resultater } = JSON.parse(readFileSync(fil, 'utf8')) as Fil
  return { resultater, sammendrag: resultater.map(sammendrag) }
}

if (args[0] === 'liste') {
  for (const s of SCENARIER) console.log(`${s.id.padEnd(14)} ${s.navn}: ${s.hva}`)
} else if (args[0] === 'sammenlign') {
  if (!args[1] || !args[2]) throw new Error('Bruk: sammenlign for.json etter.json')
  console.log(sammenlign(les(args[1]).sammendrag, les(args[2]).sammendrag))
} else if (args[0] === 'detaljer') {
  // Én kjøring, medarbeider for medarbeider: antall, forventet og avvik per type.
  const s = scenario(valg('scenario') ?? 'blandet')
  const n = valg('fordeler') ?? 'motor'
  const r = kjorScenario(s, n, FORDELERE[n]!, [Number(valg('fro') ?? 1)])
  const e = r.kjoringer[0]!.evaluering
  for (const t of e.typer) {
    console.log(`\n${t.statusId}: ${t.dekket} av ${t.plasser} plasser dekket`)
    console.log('medarbeider  kategori  antall  forventet  avvik  størst over 365 d')
    for (const p of t.personer) if (p.antall || p.forventet > 0.01) console.log(`${p.id.padEnd(12)} ${p.kategori.padEnd(9)} ${String(p.antall).padStart(6)}  ${p.forventet.toFixed(2).padStart(9)}  ${p.avvik.toFixed(2).padStart(5)}  ${p.maks365.toFixed(2).padStart(6)}`)
  }
  console.log(`\nUnødig udekket: ${JSON.stringify(e.unodigUdekket)}\nTetthet: ${JSON.stringify(e.tetthet)}`)
  if (e.brudd.length) console.log(`Brudd:\n${e.brudd.slice(0, 20).join('\n')}`)
} else if (args[0] === 'rekkefolge') {
  const r = rekkefolge(scenario(valg('scenario') ?? 'blandet'), Number(valg('fro') ?? 1), Number(valg('stokkinger') ?? 5))
  console.log(JSON.stringify(r, null, 2))
} else if (args[0] === 'eksakt') {
  for (const [dager, to] of [[8, false], [4, true]] as const) console.log(`${dager} dager, ${to ? 'to vakter' : 'én vakt'} per dag:`, JSON.stringify(eksakt(Number(valg('antall') ?? 200), Number(valg('fro') ?? 1), dager, to)))
} else if (args[0] === 'sokegap') {
  console.log(JSON.stringify(sokegap(scenario(valg('scenario') ?? 'blandet'), Number(valg('fro') ?? 1), Number(valg('steg') ?? 200000)), null, 2))
} else if (args[0] === 'folsomhet') {
  console.log(JSON.stringify(folsomhet(scenario(valg('scenario') ?? 'blandet'), Number(valg('fro') ?? 1), Number(valg('forsok') ?? 20)), null, 2))
} else if (args[0] === 'vis') {
  console.log(somTekst(args.slice(1).flatMap((fil) => les(fil).sammendrag)))
} else {
  // Andre vekter enn standard, for å prøve en justering før den foreslås: --fordeling '{"spacing":12}'.
  const fordeling = valg('fordeling') ? (JSON.parse(valg('fordeling')!) as Partial<AllocationSettings>) : undefined
  const scenarier = (valg('scenario') ? valg('scenario')!.split(',').map(scenario) : SCENARIER).map((s) => (fordeling ? { ...s, fordeling: { ...s.fordeling, ...fordeling } } : s))
  const antall = Number(valg('fro') ?? 5)
  const forste = Number(valg('forste') ?? 1)
  const fro = Array.from({ length: antall }, (_, i) => forste + i)
  const navn = (valg('fordeler') ?? 'motor').split(',')
  const resultater: Scenarioresultat[] = []
  for (const s of scenarier) {
    for (const n of navn) {
      const fordeler = FORDELERE[n]
      if (!fordeler) throw new Error(`Ukjent fordeler: ${n}. Kjente: ${Object.keys(FORDELERE).join(', ')}`)
      resultater.push(kjorScenario(s, n, fordeler, fro, (t) => process.stderr.write(`${t}\n`)))
    }
  }
  const fil: Fil = { resultater, sammendrag: resultater.map(sammendrag) }
  const ut = valg('ut')
  if (ut) writeFileSync(ut, JSON.stringify(fil))
  console.log(somTekst(fil.sammendrag))
}
