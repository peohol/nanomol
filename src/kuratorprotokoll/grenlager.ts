/**
 * Lageret agentklienten har for `les`, så den samme grenen ikke hentes om og
 * om igjen (#1280). `les` er det tyngste kallet mot databasen: hele revisjonen,
 * forhåndsvisningen og dokumentkontrollene. En agent leser ofte den samme
 * grenen flere ganger på rad for å se på ulike deler av svaret.
 *
 * Et lagret svar brukes bare når det er sikkert at grenen er uendret:
 *
 * - de første sekundene etter lesingen uten å spørre (agenten ser på flere
 *   deler av det samme svaret), og
 * - ellers når `status`, som er lett for databasen, sier det samme som svaret
 *   om alt som følger av at noe er endret (`KJENNETEGN`).
 *
 * Enhver annen handling på grenen enn en lesing kaster det som er lagret om
 * den. Svarene ligger i en midlertidig mappe bare brukeren kan lese, aldri i
 * repoet, og lageret er bare en snarvei: går noe galt med det, hentes grenen
 * som før.
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTHANDLINGER } from '../kuratering/handlinger'
import type { Agentklient } from './agentklient'

/** Så lenge brukes et svar uten at statusen spørres. */
export const UTEN_SPORSMAL_MS = 30_000
/** Eldre svar brukes aldri. */
export const LENGST_MS = 60 * 60_000

/**
 * Feltene som er like i `les` og `status` så lenge grenen er uendret:
 * `endring` øker ved hver revisjon, kommentar, dokument og vurdering, og
 * `konflikt` sier om siden er publisert på nytt i mellomtiden.
 */
export const KJENNETEGN = ['endring', 'status', 'revisjon', 'runde', 'blindfase', 'aktivitet', 'konflikt'] as const

type Svar = Record<string, unknown>
interface Lagret {
  /** Når svaret ble hentet, i ms. */
  hentet: number
  svar: Svar
}

const LESENDE = new Set(AGENTHANDLINGER.filter((h) => h.leser).map((h) => h.navn))

/** Feltene i en fast rekkefølge, også inne i objektene; `null` og et felt som mangler, er det samme. */
const kanonisk = (v: unknown): unknown =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v)
          .filter(([, x]) => x !== null && x !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, kanonisk(x)]),
      )
    : v

/** Sier statusen at grenen er som da svaret ble hentet? Mangler `endring` eller `konflikt`, er det ikke sikkert. */
export function uendret(svar: Svar, status: Svar): boolean {
  if (typeof status.endring !== 'number' || typeof status.konflikt !== 'boolean') return false
  return KJENNETEGN.every((felt) => JSON.stringify(kanonisk(svar[felt]) ?? null) === JSON.stringify(kanonisk(status[felt]) ?? null))
}

export interface Lagervalg {
  /** Mappen svarene ligger i. */
  mappe: string
  /** Hvem og hvor svarene gjelder: rollen og adressen. Den ene rollen får aldri svarene til den andre. */
  eier: string
  naa?: () => number
}

/** Klienten med lageret foran `les`; alt annet går rett gjennom. */
export function medGrenlager(klient: Agentklient, { mappe, eier, naa = Date.now }: Lagervalg): Agentklient {
  const kode = (tekst: string) => createHash('sha256').update(tekst).digest('hex').slice(0, 24)
  const forstavelse = (gren: unknown) => `${kode(eier)}-${kode(String(gren).toLowerCase())}-`

  const stille = <T>(gjor: () => T): T | undefined => {
    try {
      return gjor()
    } catch {
      return undefined
    }
  }
  const hentLagret = (fil: string) =>
    stille(() => {
      const lagret = JSON.parse(readFileSync(fil, 'utf8')) as Lagret
      const alder = naa() - lagret.hentet
      return alder >= 0 && alder <= LENGST_MS ? { ...lagret, alder } : undefined
    })
  const lagre = (fil: string, lagret: Lagret) =>
    stille(() => {
      mkdirSync(mappe, { recursive: true, mode: 0o700 })
      chmodSync(mappe, 0o700)
      // Under et eget navn først, så en samtidig lesing aldri ser en halv fil.
      const midlertidig = `${fil}.${randomUUID()}`
      writeFileSync(midlertidig, JSON.stringify(lagret), { mode: 0o600 })
      renameSync(midlertidig, fil)
    })
  const glem = (gren: unknown) =>
    stille(() => {
      for (const fil of readdirSync(mappe)) if (fil.startsWith(forstavelse(gren))) rmSync(join(mappe, fil), { force: true })
    })

  return {
    async kall<T>(handling: string, data: Record<string, unknown> = {}) {
      if (handling !== 'les' || typeof data.gren !== 'string') {
        if (LESENDE.has(handling) || data.gren === undefined) return klient.kall<T>(handling, data)
        // Også når kallet feiler: svaret kan ha gått tapt etter at endringen ble lagret.
        glem(data.gren)
        try {
          return await klient.kall<T>(handling, data)
        } finally {
          glem(data.gren)
        }
      }
      const fil = join(mappe, `${forstavelse(data.gren)}${kode(JSON.stringify(kanonisk(data)))}.json`)
      const lagret = hentLagret(fil)
      if (lagret && (lagret.alder <= UTEN_SPORSMAL_MS || uendret(lagret.svar, await klient.kall<Svar>('status', { gren: data.gren })))) {
        return lagret.svar as T
      }
      const hentet = naa()
      const svar = await klient.kall<T>(handling, data)
      lagre(fil, { hentet, svar: svar as Svar })
      return svar
    },
  }
}
