/**
 * Felles oppstart for nettleserkontrollene av appen (`appkontroll.ts`,
 * P0-driveren og nye skript): hvor de kjører, innloggingen, og vernet mot å
 * belaste produksjonsdatabasen (`trafikkvakt.ts`, `docs/qa-testmiljo.md`).
 *
 * - Som standard startes det lokale testmiljøet (`lokalmiljo.ts`), og
 *   kontrollen logger inn som den syntetiske administratoren der. En `APP_URL`
 *   i miljøet brukes ikke da.
 * - Med `QA_PRODUKSJON=ja` kontrolleres den publiserte appen i `APP_URL`,
 *   innlogget med `BOOTSTRAP_ADMIN_*`. Da gjelder
 *   taket i {@link PRODUKSJONSGRENSER}, fagsøkets bakgrunnslesinger blokkeres,
 *   bare én slik kjøring kan gå på maskinen om gangen, og kjøringen stoppes ved
 *   første tegn på overbelastning.
 *
 * Lokalt kommer FEST fra de lagrede uttrekkene (se `lokalmiljo.ts`).
 *
 * Bruk:
 *
 *     const miljo = await apneTestmiljo()
 *     for (const f of forlop) {
 *       await miljo.forlop()          // kaster Teststopp når taket er nådd eller noe er galt
 *       const side = await miljo.side() // logget inn; lukker forrige kontekst
 *       …
 *     }
 *     await miljo.avslutt()
 */
import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLokaltMiljo } from './lokalmiljo'
import {
  blokkeresIProduksjon,
  erSupabaseISkyen,
  grenserFor,
  malFor,
  Teststopp,
  trafikklinje,
  Trafikkvakt,
  type Grenser,
  type Modus,
  type Trafikkrapport,
} from './trafikkvakt'

export { Teststopp } from './trafikkvakt'

/** Playwright er forhåndsinstallert i skymiljøet, men ikke en avhengighet i repoet, så den er løst typet. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pw = any

export interface Testmiljo {
  url: string
  modus: Modus
  grenser: Grenser
  /** Før hvert forløp: kaster {@link Teststopp} når kjøringen må stoppe, og venter pausen produksjon krever. */
  forlop(): Promise<void>
  /** En side i en ny nettleserkontekst, logget inn. Forrige kontekst lukkes, så bare én er åpen om gangen. */
  side(valg?: Record<string, unknown>): Promise<Pw>
  /**
   * Bare lokalt: en side i en egen kontekst, logget inn som en annen
   * syntetisk bruker, og åpen ved siden av de andre, så flere brukere kan
   * bruke appen samtidig (gruppechatten). Lukkes av {@link avslutt}.
   */
  brukerside(brukernavn: string, passord: string, valg?: Record<string, unknown>): Promise<Pw>
  /**
   * Bare lokalt: en side i en egen kontekst som ikke er logget inn, med
   * vakten som de andre, og eventuelt med det en tidligere kontekst hadde
   * lagret (`storageState`), slik en nettleser som lukkes og åpnes igjen
   * (innloggingssiden, `innloggingnettleser.ts`). Kalleren lukker konteksten
   * (`side.context().close()`); ellers lukkes den av {@link avslutt}.
   */
  tomside(valg?: Record<string, unknown>, lagret?: unknown): Promise<Pw>
  /**
   * Bare lokalt, for ytelsesmålingen (`ytelse.ts`): en side i en egen kontekst
   * med nettleserens hurtigbuffer (HTTP-cache) slik en vanlig nettleser har den.
   * Avskjæringen av kallene (`route`) slår av hurtigbufferen i Chromium, så her
   * stoppes produksjonsdatabasen i stedet av nettleseren selv
   * (`Network.setBlockedURLs`); et forsøk stopper kjøringen som ellers. Siden
   * er ikke logget inn og har ingenting lagret. CDP-økten står i `side.__cdp`
   * (til nettverks- og CPU-strupingen). Kalleren lukker konteksten
   * (`side.context().close()`).
   */
  maleside(valg?: Record<string, unknown>): Promise<Pw>
  /**
   * Bare lokalt, for ytelsesmålingen: bygger appen på nytt og serverer det nye
   * bygget på samme adresse, slik en ny versjon legges ut mens brukerne har
   * den forrige i nettleseren (hvert lokale bygg er et nytt, `vite.config.ts`).
   */
  byggPaNytt(): Promise<void>
  /** Lukker nettleseren (og appen lokalt) og gir trafikken i kjøringen. */
  avslutt(): Promise<Trafikkrapport>
}

const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** Låsen som hindrer to kjøringer mot produksjonen fra samme maskin samtidig. */
const LAAS = join(tmpdir(), 'ousfar-qa-produksjon.lock')

function laasProduksjon(): () => void {
  const lever = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  try {
    const fd = openSync(LAAS, 'wx')
    writeSync(fd, String(process.pid))
    closeSync(fd)
  } catch {
    const pid = Number(readFileSync(LAAS, 'utf8'))
    if (lever(pid)) throw new Teststopp(`En annen kontroll mot produksjonen kjører alt (prosess ${pid}). Bare én om gangen.`)
    rmSync(LAAS, { force: true })
    return laasProduksjon()
  }
  return () => rmSync(LAAS, { force: true })
}

/** Knappen innloggingssiden har i modus `overgang` (`Innlogging.tsx`). */
const TIL_PASSORD = 'Logg inn med passord i stedet'

/**
 * Logger inn med passord. `innlogging` er brukernavnet eller e-postadressen
 * (passordfeltet tar begge, `passordadresser` i `src/auth/api.ts`). I modus
 * `overgang` viser siden koden først, og passordet nås med knappen; i modus
 * `kode` finnes ingen passordvei, og kjøringen stopper.
 */
async function loggInn(p: Pw, url: string, innlogging: string, passord: string) {
  await p.goto(url, { waitUntil: 'networkidle' })
  // Passordet skrives bare inn på adressen som ble godkjent, også om siden har sendt nettleseren videre.
  const her = new URL(p.url()).origin
  if (her !== new URL(url).origin) throw new Teststopp(`Innloggingen ble sendt videre til ${her}; passordet brukes bare på ${new URL(url).origin}.`)
  if ((await p.locator('input[name=username]').count()) === 0) {
    const tilPassord = p.getByRole('button', { name: TIL_PASSORD })
    if ((await tilPassord.count()) === 0) throw new Teststopp('Innloggingssiden har ingen passordvei (modus `kode`).')
    await tilPassord.click()
    await p.waitForSelector('input[name=username]')
  }
  await p.fill('input[name=username]', innlogging)
  await p.fill('input[name=password]', passord)
  await p.click('button:has-text("Logg inn")')
  await p.waitForSelector('input[name=username]', { state: 'detached', timeout: 30_000 })
}

const miljovariabel = (navn: string) => {
  const x = process.env[navn]
  if (!x) throw new Error(`${navn} mangler.`)
  return x
}

export interface Testmiljovalg {
  /**
   * Hele Chromium i stedet for det lettere hodeløse skallet: trengs for det
   * skallet ikke har, som varsler (skallet svarer alltid «denied»).
   */
  helChromium?: boolean
  /**
   * Språket i nettleserens eget grensesnitt (f.eks. `nb`): styrer bl.a. hvordan
   * datofelt viser datoen, som `locale` i konteksten ikke endrer.
   */
  sprak?: string
  /**
   * Rullefeltene tegnes, så de kan dras i. Playwright skjuler dem ellers i den
   * hodeløse nettleseren (`--hide-scrollbars`).
   */
  rullefelt?: boolean
}

export async function apneTestmiljo(valg: Testmiljovalg = {}): Promise<Testmiljo> {
  // Avgjøres før noe startes: produksjonen bare med QA_PRODUKSJON=ja, og da med taket i grensene.
  const mal = malFor(process.env)
  const modus = mal.modus
  const grenser = grenserFor(modus, process.env)
  const slippLaas = modus === 'produksjon' ? laasProduksjon() : () => undefined
  const lokalt = mal.modus === 'lokal' ? await startLokaltMiljo() : null
  const url = mal.modus === 'produksjon' ? mal.url : lokalt!.url
  // I produksjonen: adressen kontoen har (`BOOTSTRAP_ADMIN_EMAIL`) når den er satt, ellers brukernavnet.
  const brukernavn = lokalt?.brukernavn ?? (process.env.BOOTSTRAP_ADMIN_EMAIL || miljovariabel('BOOTSTRAP_ADMIN_USERNAME'))
  const passord = lokalt?.passord ?? miljovariabel('BOOTSTRAP_ADMIN_PASSWORD')
  const lokalDatabase = lokalt ? new URL(lokalt.supabaseUrl).host : null

  const vakt = new Trafikkvakt(modus, grenser)
  const tilDatabasen = (adresse: string) => erSupabaseISkyen(adresse) || new URL(adresse).host === lokalDatabase

  const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: Pw }
  const nettleser = await chromium.launch({
    ...(valg.helChromium ? { channel: 'chromium' } : {}),
    ...(valg.sprak ? { args: [`--lang=${valg.sprak}`], env: { ...process.env, LANGUAGE: valg.sprak } } : {}),
    ...(valg.rullefelt ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
  })
  let kontekst: Pw = null
  let innlogging: unknown = null

  // Ved et brudd lukkes konteksten med én gang, så skriptet ikke venter på en side som ikke svarer.
  const vaktur = setInterval(() => {
    vakt.kontroller()
    if (vakt.stoppet && kontekst) {
      console.error(`[testmiljø] stopper: ${vakt.stoppet}`)
      void kontekst.close().catch(() => undefined)
      kontekst = null
    }
  }, 500)

  const brukerkontekster: Pw[] = []

  async function nyKontekst(valg: Record<string, unknown>, lagret: unknown = innlogging) {
    const k = await nettleser.newContext({ viewport: { width: 1300, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'], ...valg, ...(lagret ? { storageState: lagret } : {}) })
    k.on('request', (r: Pw) => {
      const adresse = r.url()
      if (!tilDatabasen(adresse) || vakt.stoppet || (modus === 'produksjon' && blokkeresIProduksjon(adresse))) return
      vakt.kall(r)
    })
    k.on('response', (r: Pw) => vakt.svar(r.request(), r.status(), new URL(r.url()).pathname))
    k.on('requestfailed', (r: Pw) => vakt.avbrutt(r))
    await k.route(
      (adresse: URL) => tilDatabasen(adresse.href),
      async (rute: Pw) => {
        const adresse: string = rute.request().url()
        if (modus === 'lokal' && erSupabaseISkyen(adresse)) {
          vakt.stopp(`den lokale kjøringen prøvde å nå produksjonsdatabasen (${new URL(adresse).host})`)
          return rute.abort('blockedbyclient')
        }
        if (vakt.stoppet) return rute.abort('blockedbyclient')
        if (modus === 'produksjon' && blokkeresIProduksjon(adresse)) {
          vakt.blokkert()
          return rute.abort('blockedbyclient')
        }
        return rute.fallback()
      },
    )
    return k
  }

  return {
    url,
    modus,
    grenser,
    async forlop() {
      const ms = vakt.nyttForlop()
      if (ms > 0) await vent(ms)
    },
    async side(valg = {}) {
      if (vakt.stoppet) throw new Teststopp(`Kjøringen er stoppet: ${vakt.stoppet}.`)
      await kontekst?.close().catch(() => undefined)
      kontekst = await nyKontekst(valg)
      const side = await kontekst.newPage()
      if (!innlogging) {
        await loggInn(side, url, brukernavn, passord)
        // Innloggingen og det appen har lagret i nettleseren (også fagsøket i IndexedDB) følger med til neste kontekst.
        innlogging = await kontekst.storageState({ indexedDB: true })
      }
      return side
    },
    async brukerside(navn, passordet, valg = {}) {
      if (modus !== 'lokal') throw new Teststopp('Flere brukere samtidig bare i det lokale testmiljøet.')
      if (vakt.stoppet) throw new Teststopp(`Kjøringen er stoppet: ${vakt.stoppet}.`)
      const k = await nyKontekst(valg, null)
      brukerkontekster.push(k)
      const side = await k.newPage()
      await loggInn(side, url, navn, passordet)
      return side
    },
    async tomside(valg = {}, lagret = null) {
      if (modus !== 'lokal') throw new Teststopp('Sider uten innlogging bare i det lokale testmiljøet.')
      if (vakt.stoppet) throw new Teststopp(`Kjøringen er stoppet: ${vakt.stoppet}.`)
      const k = await nyKontekst(valg, lagret)
      brukerkontekster.push(k)
      return k.newPage()
    },
    async maleside(valg = {}) {
      if (modus !== 'lokal') throw new Teststopp('Ytelsesmålingen bare i det lokale testmiljøet.')
      if (vakt.stoppet) throw new Teststopp(`Kjøringen er stoppet: ${vakt.stoppet}.`)
      const k = await nettleser.newContext({ viewport: { width: 1300, height: 1000 }, ...valg })
      brukerkontekster.push(k)
      k.on('request', (r: Pw) => {
        if (tilDatabasen(r.url()) && !vakt.stoppet) vakt.kall(r)
      })
      k.on('response', (r: Pw) => vakt.svar(r.request(), r.status(), new URL(r.url()).pathname))
      k.on('requestfailed', (r: Pw) => {
        if (erSupabaseISkyen(r.url())) vakt.stopp(`den lokale målingen prøvde å nå produksjonsdatabasen (${new URL(r.url()).host})`)
        vakt.avbrutt(r)
      })
      const side = await k.newPage()
      const cdp = await k.newCDPSession(side)
      await cdp.send('Network.enable')
      await cdp.send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*', '*://*.supabase.co:*/*'] })
      side.__cdp = cdp
      return side
    },
    async byggPaNytt() {
      if (!lokalt) throw new Teststopp('Appen bygges bare på nytt i det lokale testmiljøet.')
      lokalt.byggPaNytt()
    },
    async avslutt() {
      clearInterval(vaktur)
      for (const k of brukerkontekster) await k.close().catch(() => undefined)
      await nettleser.close().catch(() => undefined)
      await lokalt?.avslutt()
      slippLaas()
      const rapport = vakt.rapport()
      console.log(trafikklinje(rapport))
      return rapport
    },
  }
}
