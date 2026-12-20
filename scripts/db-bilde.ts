/**
 * Lager øyeblikksbildet av databasefunksjonene i `supabase/funksjoner/` på nytt
 * fra migrasjonene (`src/drift/funksjonsbilde.ts`):
 *
 *   npm run db:bilde
 *
 * Kjøres etter en ny migrasjon som endrer en funksjon; `funksjonsbilde.test.ts`
 * feiler ellers. Databasen er den testene bruker (noen sekunder første gang,
 * siden fra mellomlageret). Ingenting går mot produksjonen.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { grunnlagsdatabase, nyDatabase } from '../src/__tests__/hjelp/migrasjonskjoring'
import { BILDEMAPPE, funksjonsbilde } from '../src/drift/funksjonsbilde'

const mappe = resolve(BILDEMAPPE)
const db = await nyDatabase()
const grunnlag = await grunnlagsdatabase()
const bilde = await funksjonsbilde(db, grunnlag)
await Promise.all([db.close(), grunnlag.close()])

mkdirSync(mappe, { recursive: true })
const endret: string[] = []
for (const fil of readdirSync(mappe).filter((f) => f.endsWith('.sql') && !bilde.has(f))) {
  rmSync(join(mappe, fil))
  endret.push(`fjernet ${fil}`)
}
for (const [fil, innhold] of bilde) {
  const sti = join(mappe, fil)
  let for_: string | null = null
  try {
    for_ = readFileSync(sti, 'utf8')
  } catch {
    // Et nytt skjema.
  }
  if (for_ === innhold) continue
  writeFileSync(sti, innhold)
  endret.push(`${for_ === null ? 'ny' : 'endret'} ${fil}`)
}
console.log(endret.length ? `${BILDEMAPPE}: ${endret.join(', ')}` : `${BILDEMAPPE} stemmer med migrasjonene.`)
