/**
 * Viser definisjonen som gjelder for en databasefunksjon, og hvor den står:
 *
 *   npm run db:vis -- public.mine_varsler   # gjeldende definisjon, historikken, hvem som kaller den
 *   npm run db:vis -- mine_varsler          # uten skjema: alle skjemaene
 *   npm run db:vis                          # funksjonene som er definert flere ganger
 *
 * Migrasjonene legges bare til, så et søk på navnet gir alle utgavene. Dette
 * leser filene i `supabase/migrations/` som tekst og peker på den siste
 * (`src/drift/dbvis.ts`); ingen database bygges, og ingenting endres.
 */
import { execFileSync } from 'node:child_process'
import { alleDefinisjoner, flereDefinisjoner, gjeldendeUtgaver, historikk, kallere } from '../src/drift/dbvis'
import { migrasjoner } from './migrasjonsmappe'

const MAPPE = 'supabase/migrations'
/** Der appen, API-et og edge-funksjonene kaller databasen fra; testene holdes utenfor. */
const KALLSTEDER = ['src', 'api', 'supabase/functions']
const UTENFOR = ':!src/__tests__'
const MAKS_KALLSTEDER = 30

const sok = process.argv.slice(2).find((a) => a !== '--')
const alle = alleDefinisjoner(migrasjoner().map((m) => ({ fil: `${m.versjon}_${m.navn}.sql`, innhold: m.innhold })))

if (!sok) {
  console.log('Funksjoner som er definert flere ganger (antall, gjeldende definisjon):\n')
  for (const f of flereDefinisjoner(alle)) console.log(`${String(f.antall).padStart(3)}  ${f.funksjon}  ${MAPPE}/${f.siste.fil}:${f.siste.linje}`)
  process.exit(0)
}

const hele = historikk(alle, sok)
if (!hele.length) {
  console.error(`Fant ingen funksjon som heter ${sok} i ${MAPPE}.`)
  process.exit(1)
}

for (const funksjon of [...new Set(hele.map((d) => d.funksjon))]) {
  const utgaver = gjeldendeUtgaver(alle, funksjon)
  console.log(`\n== ${funksjon} ==`)
  if (!utgaver.length) console.log('Finnes ikke lenger: den siste setningen fjernet den.')
  for (const d of utgaver) console.log(`Gjeldende definisjon: ${MAPPE}/${d.fil}:${d.linje}${utgaver.length > 1 ? `  (${d.argumenter})` : ''}`)
  console.log('\nHistorikk (eldst først):')
  for (const d of historikk(alle, funksjon)) console.log(`  ${d.slag === 'definert' ? 'definert' : 'fjernet '}  ${MAPPE}/${d.fil}:${d.linje}  (${d.argumenter})`)
  if (!utgaver.length) continue
  const kalltFra = kallere(alle, funksjon)
  console.log(`\nKalles av ${kalltFra.length} funksjoner i databasen${kalltFra.length ? `: ${kalltFra.join(', ')}` : ''}`)
  const navn = funksjon.split('.')[1] as string
  let treff: string[] = []
  try {
    treff = execFileSync('git', ['grep', '-n', '-w', '-F', navn, '--', ...KALLSTEDER, UTENFOR], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean)
  } catch {
    // `git grep` avslutter med feil når det ikke er noen treff.
  }
  console.log(`\nNevnt ${treff.length} steder i ${KALLSTEDER.join(', ')} utenom testene${treff.length > MAKS_KALLSTEDER ? ` (viser ${MAKS_KALLSTEDER})` : ''}:`)
  for (const linje of treff.slice(0, MAKS_KALLSTEDER)) console.log(`  ${linje.slice(0, 160)}`)
  for (const d of utgaver) console.log(`\n-- ${MAPPE}/${d.fil}:${d.linje}\n${d.tekst}`)
}
