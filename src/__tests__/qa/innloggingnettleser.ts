/**
 * Innloggingen med engangskode i en ekte nettleser, i det lokale testmiljøet
 * (docs/innlogging.md, docs/qa-testmiljo.md), på PC og som mobil:
 *
 *  1. adressen og koden fra e-posten (Mailpit) gir innlogging, og koden kan
 *     limes inn med mellomrom;
 *  2. uten «Hold meg innlogget» (valgt før koden sendes): øktkapslene har
 *     ingen utløpstid, økten overlever en ny innlasting, men ikke at
 *     nettleseren lukkes (kapslene uten utløpstid forsvinner); ved grensen
 *     på tolv timer låses en åpen app og øktkapslene slettes, og en økt
 *     forbi grensen avsluttes ved oppstart, også når nettleseren
 *     gjenoppretter kapslene og også uten nett;
 *  3. med «Hold meg innlogget»: varige kapsler, og økten overlever at
 *     nettleseren lukkes og åpnes igjen;
 *  4. «Logg ut» avslutter økten, også etter at nettleseren er åpnet igjen.
 *
 * Modusen settes til `overgang` mens kontrollen kjører, og tilbake etterpå.
 * Kjøres med
 *
 *   npx vite-node src/__tests__/qa/innloggingnettleser.ts
 */
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { HUSK_KAKE, MAKS_UTEN_HUSK_MS, START_KAKE } from '../../auth/oktlagring'
import { lesModus, nyKonto, settModus, ventPaaKode } from './engangskodehjelp'
import { lokalSql, startLokalDatabase, startLokaltMiljo } from './lokalmiljo'

type Pw = any

const logg = (tekst: string) => console.log(`[innlogging] ${tekst}`)
function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

const { chromium, devices } = createRequire(import.meta.url)('playwright') as { chromium: Pw; devices: Record<string, unknown> }

const ENHETER: [string, Record<string, unknown>][] = [
  ['PC', { viewport: { width: 1300, height: 1000 } }],
  ['mobil', devices['Pixel 7'] as Record<string, unknown>],
]

/** Kapslene som bærer økten. */
const erOktkapsel = (k: { name: string }) => /-auth-token(\.\d+)?$/.test(k.name)

/** Venter til øktkapslene er slettet (appen låses først; slettingen følger etter varslene og utloggingen). */
async function ventPaSletting(k: Pw): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (((await k.cookies()) as { name: string }[]).filter(erOktkapsel).length === 0) return true
    await new Promise((ok) => setTimeout(ok, 250))
  }
  return false
}

/** Det nettleseren har igjen når den lukkes og åpnes: kapslene uten utløpstid er borte. */
function etterOmstart(lagret: { cookies: { expires: number }[]; origins: unknown[] }) {
  return { ...lagret, cookies: lagret.cookies.filter((k) => k.expires !== -1) }
}

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const miljo = await startLokaltMiljo()
  const modusFor = lesModus(s)
  const aktor = lokalSql(s, `select id from public.profiles where username = '${miljo.brukernavn}'`)
  const nettleser = await chromium.launch()
  try {
    settModus(s, 'overgang')

    for (const [enhet, valg] of ENHETER) {
      const merke = randomBytes(3).toString('hex')
      const epost = `qa.nettleser.${merke}@nanomol-test.no`
      await nyKonto(s, aktor, `qa-nettleser-${merke}`, epost)

      const apne = async (lagret?: unknown, utenNett = false) => {
        const k = await nettleser.newContext({ ...valg, ...(lagret ? { storageState: lagret } : {}) })
        // Det lokale miljøet skal aldri nå skyen.
        await k.route(/supabase\.co/, (r: Pw) => r.abort('blockedbyclient'))
        // Uten nett: ingenting når Supabase, bare appen selv lastes.
        if (utenNett) await k.route((url: URL) => url.href.startsWith(miljo.supabaseUrl), (r: Pw) => r.abort('internetdisconnected'))
        const side = await k.newPage()
        await side.goto(miljo.url, { waitUntil: 'networkidle' })
        return { k, side }
      }
      const innlogget = async (side: Pw) => (await side.getByLabel('E-postadresse').count()) === 0 && (await side.getByLabel('Engangskode').count()) === 0
      const ventInnlogget = (side: Pw) => side.waitForFunction(() => !document.querySelector('input[name=email], input[name="one-time-code"]'), null, { timeout: 30_000 })

      const loggInn = async (husk: boolean) => {
        const { k, side } = await apne()
        await side.getByLabel('E-postadresse').fill(epost)
        // Valget tas før koden, som sendes inn av seg selv.
        if (husk) await side.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }).check()
        const start = Date.now()
        await side.getByRole('button', { name: 'Send engangskode' }).click()
        const { kode } = await ventPaaKode(s, epost, start)
        await side.getByLabel('Engangskode').waitFor()
        // Med mellomrom, slik noen telefoner limer den inn.
        await side.getByLabel('Engangskode').fill(`${kode.slice(0, 4)} ${kode.slice(4)}`)
        await ventInnlogget(side)
        return { k, side }
      }

      // Uten «Hold meg innlogget».
      {
        const { k, side } = await loggInn(false)
        krev(await innlogget(side), `${enhet}: koden gir innlogging`)
        const kaker = (await k.cookies()) as { name: string; value: string; expires: number }[]
        krev(kaker.filter(erOktkapsel).length > 0 && kaker.filter(erOktkapsel).every((c) => c.expires === -1), `${enhet}: uten «husk» har øktkapslene ingen utløpstid`)
        krev(kaker.find((c) => c.name === HUSK_KAKE)?.value === '0', `${enhet}: valget er lagret`)
        await side.reload({ waitUntil: 'networkidle' })
        krev(await innlogget(side), `${enhet}: uten «husk» står økten når siden lastes på nytt`)
        const lagret = await k.storageState()
        await k.close()

        const igjen = await apne(etterOmstart(lagret))
        krev(!(await innlogget(igjen.side)), `${enhet}: uten «husk» er økten borte når nettleseren lukkes og åpnes`)
        await igjen.k.close()

        // Appen står åpen når grensen nås: den låses, og øktkapslene slettes.
        const apen = await apne(lagret)
        krev(await innlogget(apen.side), `${enhet}: økten står i en åpen app før grensen`)
        const start = (await apen.k.cookies()).find((c: { name: string }) => c.name === START_KAKE)
        await apen.k.addCookies([{ ...start, value: String(Date.now() - MAKS_UTEN_HUSK_MS - 1000) }])
        // Fanen kommer fram igjen (tidtakeren kan ha vært utsatt i bakgrunnen).
        await apen.side.evaluate(() => window.dispatchEvent(new Event('focus')))
        await apen.side.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
        krev(await ventPaSletting(apen.k), `${enhet}: ved grensen låses en åpen app, og øktkapslene slettes`)
        await apen.k.close()

        // Nettleseren gjenoppretter kapslene («Fortsett der du slapp»), men det er gått over tolv timer.
        const gammel = {
          ...lagret,
          cookies: lagret.cookies.map((c: { name: string; value: string }) =>
            c.name === START_KAKE ? { ...c, value: String(Date.now() - MAKS_UTEN_HUSK_MS - 60_000) } : c,
          ),
        }
        const gjenopprettet = await apne(gammel)
        await gjenopprettet.side.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
        krev(!(await innlogget(gjenopprettet.side)), `${enhet}: uten «husk» avsluttes økten etter tolv timer, også når kapslene gjenopprettes`)
        await gjenopprettet.k.close()

        // Det samme uten nett: ingen fornyelse, og øktkapslene slettes likevel.
        const utenNett = await apne(gammel, true)
        await utenNett.side.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
        krev(await ventPaSletting(utenNett.k), `${enhet}: uten nett avsluttes økten forbi grensen også, og øktkapslene slettes`)
        await utenNett.k.close()
      }

      // Med «Hold meg innlogget».
      {
        await new Promise((ok) => setTimeout(ok, 61_000)) // ventetiden før en ny kode til samme adresse
        const { k, side } = await loggInn(true)
        const kaker = (await k.cookies()) as { name: string; value: string; expires: number }[]
        const omEtAar = Date.now() / 1000 + 300 * 24 * 60 * 60
        krev(kaker.filter(erOktkapsel).every((c) => c.expires > omEtAar), `${enhet}: med «husk» er øktkapslene varige`)
        await side.reload({ waitUntil: 'networkidle' })
        krev(await innlogget(side), `${enhet}: med «husk» står økten når siden lastes på nytt`)
        const lagret = await k.storageState()
        await k.close()

        const igjen = await apne(etterOmstart(lagret))
        await igjen.side.waitForTimeout(1500)
        krev(await innlogget(igjen.side), `${enhet}: med «husk» står økten etter at nettleseren er lukket og åpnet`)

        // Logg ut fra kontomenyen.
        await igjen.side.getByRole('button', { name: /^Kontoen din/ }).click()
        await igjen.side.getByRole('button', { name: 'Logg ut' }).click()
        await igjen.side.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
        krev(((await igjen.k.cookies()) as { name: string }[]).filter(erOktkapsel).length === 0, `${enhet}: «Logg ut» fjerner økten`)
        const etterUtlogging = await igjen.k.storageState()
        await igjen.k.close()
        const tredje = await apne(etterOmstart(etterUtlogging))
        krev(!(await innlogget(tredje.side)), `${enhet}: etter «Logg ut» er økten borte også når nettleseren åpnes igjen`)
        await tredje.k.close()
      }
    }
    logg('alt i orden')
  } finally {
    settModus(s, modusFor)
    await nettleser.close()
    await miljo.avslutt()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
process.exit(0)
