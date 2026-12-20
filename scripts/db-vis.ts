/**
 * Viser definisjonen som gjelder for en databasefunksjon, og hvor den kommer fra:
 *
 *   npm run db:vis -- public.mine_varsler   # gjeldende definisjon, historikken, hvem som kaller den
 *   npm run db:vis -- mine_varsler          # uten skjema: alle skjemaene
 *   npm run db:vis                          # funksjonene som er definert flere ganger
 *
 * Migrasjonene legges bare til, så et søk på navnet gir alle utgavene, og
 * `alter function`, omdøpinger og migrasjoner som skriver om funksjoner uten å
 * nevne dem, gjør at den siste `create function` ikke alltid er det som
 * gjelder. Definisjonen hentes derfor fra en database bygd av migrasjonene,
 * den samme som testene bruker (noen sekunder første gang, siden fra
 * mellomlageret). Historikken leses fra filene (`src/drift/dbvis.ts`).
 * Ingenting endres, og ingenting går mot produksjonen.
 */
import { execFileSync } from 'node:child_process'
import { nyDatabase } from '../src/__tests__/hjelp/migrasjonskjoring'
import { alleDefinisjoner, DATABASEFUNKSJONER, flereDefinisjoner, historikk, kallere, omskrivere, oppslag, type Databasefunksjon, type Definisjon } from '../src/drift/dbvis'
import { migrasjoner } from './migrasjonsmappe'

const MAPPE = 'supabase/migrations'
/** Der appen, API-et og edge-funksjonene kaller databasen fra; testene holdes utenfor. */
const KALLSTEDER = ['src', 'api', 'supabase/functions']
const UTENFOR = ':!src/__tests__'
const MAKS_KALLSTEDER = 30
const SLAG: Record<Definisjon['slag'], string> = { definert: 'definert', endret: 'endret  ', omdopt: 'omdøpt  ', fjernet: 'fjernet ' }

const sted = (d: Definisjon) => `${MAPPE}/${d.fil}:${d.linje}`
/** Det en `alter function` gjør, uten navnet og argumentene foran. */
const endring = (d: Definisjon) => d.tekst.replace(/\s+/g, ' ').replace(/^alter\s+\w+\s+[^(]*(\([^)]*\))?\s*/i, '').replace(/;$/, '')

const sok = process.argv.slice(2).find((a) => a !== '--')
const filer = migrasjoner().map((m) => ({ fil: `${m.versjon}_${m.navn}.sql`, innhold: m.innhold }))
const alle = alleDefinisjoner(filer)

if (!sok) {
  console.log('Funksjoner som er definert flere ganger (antall, siste definisjon):\n')
  for (const f of flereDefinisjoner(alle)) console.log(`${String(f.antall).padStart(3)}  ${f.funksjon}  ${sted(f.siste)}`)
  process.exit(0)
}

const db = await nyDatabase()
const database = (await db.query<Databasefunksjon>(DATABASEFUNKSJONER)).rows
await db.close()

const funnet = oppslag(alle, database, sok)
const hele = historikk(alle, sok)
if (!funnet.length && !hele.length) {
  console.error(`Fant ingen funksjon som heter ${sok}, verken i databasen bygd av migrasjonene eller i ${MAPPE}.`)
  process.exit(1)
}
if (!funnet.length) {
  console.log(`\n${sok} finnes ikke lenger. Historikken (eldst først):`)
  for (const d of hele) console.log(`  ${SLAG[d.slag]}  ${sted(d)}  ${d.funksjon}${d.argumenter === null ? '' : `(${d.argumenter})`}`)
  process.exit(0)
}

for (const funksjon of [...new Set(funnet.map((o) => o.database.funksjon))]) {
  const utgaver = funnet.filter((o) => o.database.funksjon === funksjon)
  console.log(`\n== ${funksjon} ==`)
  for (const o of utgaver) {
    const hvilken = utgaver.length > 1 ? `  (${o.database.argumenter})` : ''
    console.log(o.definert ? `Sist definert: ${sted(o.definert)}${hvilken}` : `Ikke definert med create function i migrasjonene (hører til grunnlaget fra Supabase, eller er laget med execute)${hvilken}`)
    for (const e of o.endret) console.log(`  Endret etterpå: ${sted(e)}  ${endring(e)}`)
    if (o.omskrevet) {
      console.log('  MERK: kroppen i databasen er en annen enn i den definisjonen. En senere migrasjon har skrevet funksjonen om uten å nevne')
      console.log('  den ved navn (pg_get_functiondef og execute). Teksten nederst er den som gjelder; start en endring fra den.')
      console.log(`  Migrasjoner som kan ha gjort det: ${omskrivere(filer, (o.definert as Definisjon).fil).map((f) => `${MAPPE}/${f}`).join(', ') || 'ingen funnet'}`)
    }
  }

  console.log('\nHistorikk i migrasjonene (eldst først):')
  for (const d of historikk(alle, funksjon)) console.log(`  ${SLAG[d.slag]}  ${sted(d)}  ${d.funksjon}${d.argumenter === null ? '' : `(${d.argumenter})`}${d.til ? `  til ${d.til}` : ''}`)

  const kalltFra = kallere(database, funksjon)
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
  for (const o of utgaver) console.log(`\n-- Gjeldende definisjon, slik den står i en database bygd av migrasjonene (${o.database.argumenter})\n${o.database.definisjon.trimEnd()}`)
}
