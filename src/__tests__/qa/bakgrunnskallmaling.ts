/**
 * Måling av bakgrunnskallene (#1076): hvor mange kall en åpen forsidefane
 * gjør i timen uten at brukeren ber om noe, i det lokale testmiljøet
 * (docs/qa-testmiljo.md). Klokka i siden styres (Playwrights `clock`), så en
 * time tar et par minutter. For hvert forløp telles kallene per funksjon og
 * tabell, og det høyeste antallet som var ute samtidig.
 *
 *   BAKGRUNN_UT=<fil.json> npx vite-node src/__tests__/qa/bakgrunnskallmaling.ts
 *
 * Forløpene (samme tidsplan hver gang, så før og etter kan sammenlignes):
 * - `stille`: fanen står synlig og urørt i en time.
 * - `bruk`: pekeren flyttes i fanen hvert 2. minutt, uten fokus- eller fanebytter.
 * - `fokus`: vinduet får fokus hvert 2,5. minutt (24 ganger).
 * - `fokusbyger`: tre fokus i løpet av 30 s, hvert 5. minutt (36 fokus).
 * - `fanebytte`: fanen skjules i 30 s og vises igjen, hvert 5. minutt (12 ganger).
 */
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { sikreAdministrator, sikreTestkonto, slaPaFunksjoner, startLokalDatabase } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Side = any
const logg = (t: string) => console.log(`[bakgrunnskall] ${t}`)
const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

const TIME = 60 * 60_000
const STEG = 5_000

interface Hendelse {
  ved: number
  hva: 'fokus' | 'skjul' | 'vis' | 'bruk'
}
const hvert = (ms: number, lag: (t: number) => Hendelse[]): Hendelse[] =>
  Array.from({ length: Math.floor(TIME / ms) }, (_, i) => lag(i * ms)).flat()

const FORLOP: Record<string, Hendelse[]> = {
  stille: [],
  bruk: hvert(120_000, (t) => [{ ved: t + 60_000, hva: 'bruk' }]),
  fokus: hvert(150_000, (t) => [{ ved: t + 20_000, hva: 'fokus' }]),
  fokusbyger: hvert(300_000, (t) => [
    { ved: t + 100_000, hva: 'fokus' },
    { ved: t + 115_000, hva: 'fokus' },
    { ved: t + 130_000, hva: 'fokus' },
  ]),
  fanebytte: hvert(300_000, (t) => [
    { ved: t + 100_000, hva: 'skjul' },
    { ved: t + 130_000, hva: 'vis' },
  ]),
}

/** Navnet et kall telles under: funksjonen, tabellen eller tjenesten. */
function navn(adresse: string, database: ReadonlySet<string>): string | null {
  const u = new URL(adresse)
  if (!database.has(u.host)) return u.pathname === '/versjon.json' ? 'app: versjon.json' : null
  const rpc = u.pathname.match(/^\/rest\/v1\/rpc\/(.+)$/)
  if (rpc) return rpc[1]!
  const tabell = u.pathname.match(/^\/rest\/v1\/(.+)$/)
  if (tabell) return `tabell: ${tabell[1]}`
  return `${u.pathname.split('/')[1]}: ${u.pathname.split('/').slice(3).join('/')}`
}

async function utfor(side: Side, hendelse: Hendelse['hva']) {
  if (hendelse === 'bruk') {
    // En virkelig bevegelse med pekeren, til et nytt sted hver gang.
    await side.mouse.move(300 + Math.round(Math.random() * 400), 300 + Math.round(Math.random() * 200))
    return
  }
  await side.evaluate((hva: string) => {
    const sett = (tilstand: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => tilstand })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => tilstand === 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    if (hva === 'skjul') {
      window.dispatchEvent(new Event('blur'))
      sett('hidden')
    } else if (hva === 'vis') {
      // Nettleseren sier fra både at fanen er synlig og at vinduet har fokus.
      sett('visible')
      window.dispatchEvent(new Event('focus'))
    } else {
      window.dispatchEvent(new Event('focus'))
    }
  }, hendelse)
}

interface Maling {
  /** Kall i timen, per funksjon, tabell eller tjeneste. */
  kall: Record<string, number>
  /** Det høyeste antallet kall mot databasen som var ute samtidig. */
  flestSamtidig: number
}

async function mal(side: Side, database: ReadonlySet<string>, plan: Hendelse[]): Promise<Maling> {
  const kall: Record<string, number> = {}
  const ute = new Set<Side>()
  let flestSamtidig = 0
  const tell = (r: Side) => {
    if (r.method() === 'OPTIONS') return
    const n = navn(r.url(), database)
    if (!n) return
    kall[n] = (kall[n] ?? 0) + 1
    if (n.startsWith('app:')) return
    ute.add(r)
    flestSamtidig = Math.max(flestSamtidig, ute.size)
  }
  const ferdig = (r: Side) => ute.delete(r)
  side.on('request', tell)
  side.on('requestfinished', ferdig)
  side.on('requestfailed', ferdig)
  const ko = [...plan]
  for (let t = 0; t < TIME; t += STEG) {
    while (ko.length && ko[0]!.ved <= t) await utfor(side, ko.shift()!.hva)
    await side.clock.runFor(STEG)
    await vent(120)
  }
  await vent(500)
  side.off('request', tell)
  side.off('requestfinished', ferdig)
  side.off('requestfailed', ferdig)
  return { kall, flestSamtidig }
}

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const passord = randomBytes(18).toString('base64url')
await sikreTestkonto(s, 'qa-bakgrunn', passord, ['Bente', 'Bakgrunn'])
const tilbakestill = slaPaFunksjoner(s, 'gruppechat_aktivert', 'direktemeldinger_aktivert')
const miljo = await apneTestmiljo()
// Appen når databasen gjennom mellomtjeneren i det lokale miljøet (`lokalmiljo.ts`).
const database = new Set([new URL(s.API_URL).host, '127.0.0.1:4174'])
const resultat: Record<string, Record<string, Maling>> = {}
try {
  const valgte = process.env.BAKGRUNN_FORLOP?.split(',') ?? Object.keys(FORLOP)
  const kontoer = (process.env.BAKGRUNN_KONTOER ?? 'bruker,systemarkitekt').split(',')
  for (const konto of kontoer) {
    resultat[konto] = {}
    for (const forlop of valgte) {
      const side: Side =
        konto === 'bruker'
          ? await miljo.brukerside('qa-bakgrunn', passord, { viewport: { width: 1440, height: 900 } })
          : await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
      // Klokka settes inn før appen lastes, og går selv til appen står stille.
      await side.clock.install()
      await side.goto(`${miljo.url}/#/`)
      await side.reload({ waitUntil: 'networkidle' })
      await vent(8000)
      await side.clock.pauseAt(new Date(Date.now() + 15_000))
      await vent(1000)
      const maling = await mal(side, database, FORLOP[forlop]!)
      resultat[konto]![forlop] = maling
      const supabase = Object.entries(maling.kall).filter(([n]) => !n.startsWith('app:')).reduce((sum, [, n]) => sum + n, 0)
      logg(`${konto} · ${forlop}: ${supabase} kall mot databasen i timen, høyst ${maling.flestSamtidig} samtidig`)
      for (const [n, a] of Object.entries(maling.kall).sort((a, b) => b[1] - a[1])) logg(`    ${String(a).padStart(4)}  ${n}`)
      await side.context().close()
    }
  }
} finally {
  tilbakestill()
  if (process.env.BAKGRUNN_UT) writeFileSync(process.env.BAKGRUNN_UT, JSON.stringify(resultat, null, 2))
  await miljo.avslutt()
}
