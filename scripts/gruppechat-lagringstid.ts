/**
 * Håndhever lagringstiden for chatten i produksjonen (12 måneder for
 * gruppechatten, Peder 17.11.2026, og for direktemeldingene, beslutning 2,
 * 18.11.2026; docs/gruppechat.md og docs/direktemeldinger-personvern.md):
 *
 *   npm run gruppechat:lagringstid
 *
 * Sletter meldingene eldre enn lagringstiden i alle grupper og samtaler, og
 * det som er for gammelt i køen for chatvarsler (`LAGRINGSJOBBER`), kontrollerer at ingen står igjen, og skriver en kort
 * rapport. Rydder også arbeidshistorikken i avsluttede kurateringer
 * (`src/drift/kurateringshistorikk.ts`) og gir plassen tilbake i tabellene der
 * mye er blitt ledig (`src/drift/tabellpakking.ts`).
 * Stopper med en feil når en rydding ikke gikk, så kjøringen i
 * GitHub Actions blir rød. Leser aldri ut tekst, avsendere, grupper eller
 * samtaler.
 *
 * Trenger `SUPABASE_ACCESS_TOKEN` (Management API).
 */
import { appendFileSync } from 'node:fs'
import { LAGRINGSJOBBER, rydd, vurderLagringstid, type Kontrollsvar, type Ryddesvar } from '../src/drift/gruppechatLagringstid'
import { sql } from '../src/drift/managementApi'
import { pakkerapport, pakkVedBehov } from '../src/drift/tabellpakking'

const meld = (rapport: string) => {
  console.log(rapport)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${rapport}\n\n`)
}

let feilet = false
for (const jobb of LAGRINGSJOBBER) {
  let steg = 'Ryddingen'
  try {
    const ryddet = await rydd(jobb, (sporring) => sql<Ryddesvar>(sporring, { skriver: true }))
    steg = 'Kontrollen'
    const [kontroll] = await sql<Kontrollsvar>(jobb.kontroll)
    if (!kontroll) throw new Error('Databasen svarte uten rader.')
    const { ok, rapport } = vurderLagringstid(ryddet, kontroll, jobb.navn, jobb.hva, jobb.eldste)
    meld(rapport)
    if (!ok) feilet = true
  } catch (feil) {
    // Den neste ryddes likevel; kjøringen blir rød til slutt.
    console.error(`${steg} (${jobb.navn}) feilet: ${feil instanceof Error ? feil.message : String(feil)}`)
    feilet = true
  }
}

try {
  const { ok, rapport } = pakkerapport(await pakkVedBehov(sql))
  meld(rapport)
  if (!ok) feilet = true
} catch (feil) {
  console.error(`Målingen av plassen i databasen feilet: ${feil instanceof Error ? feil.message : String(feil)}`)
  feilet = true
}

if (feilet) process.exit(1)
