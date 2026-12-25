/**
 * Lageret agentklienten har for `les`, så den samme grenen ikke hentes om og
 * om igjen (#1280). `les` er det tyngste kallet mot databasen: hele revisjonen,
 * forhåndsvisningen og dokumentkontrollene. En agent leser ofte den samme
 * grenen flere ganger på rad for å se på ulike deler av svaret.
 *
 * Et lagret svar brukes bare når det er sikkert at grenen er uendret:
 *
 * - de første sekundene etter at svaret ble hentet eller sist bekreftet, uten å
 *   spørre, så lenge agenten bare har brukt `les` i mellomtiden (den ser på
 *   flere deler av det samme svaret), og
 * - ellers når `status`, som er lett for databasen, sier det samme som svaret
 *   om alt som følger av at noe er endret (`KJENNETEGN`).
 *
 * Alle andre handlinger, også lesende som `status` og `oversikt`, kan ha vist
 * agenten noe nyere enn det lagrede. De setter derfor et merke, og et svar fra
 * før merket brukes aldri uten å spørre: ellers kunne agenten sett en ny
 * revisjon i statusen og fått den gamle teksten. Av samme grunn kastes de andre
 * lagrede revisjonene av en gren når et nytt `les` viser at grenen er endret, og
 * alt om grenen når agenten selv endrer den.
 *
 * Svarene ligger i en midlertidig mappe bare brukeren kan lese, aldri i repoet,
 * og lageret er bare en snarvei: går noe galt med det, hentes grenen som før.
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
  /** Når det sist var sikkert at grenen var slik: da den ble hentet, eller da statusen sa det samme. */
  bekreftet: number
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
  const eierkode = kode(eier)
  const forstavelse = (gren: unknown) => `${eierkode}-${kode(String(gren).toLowerCase())}-`
  const merkefil = join(mappe, `${eierkode}.merke`)

  const stille = <T>(gjor: () => T): T | undefined => {
    try {
      return gjor()
    } catch {
      return undefined
    }
  }
  const filene = (forst: string) => (stille(() => readdirSync(mappe)) ?? []).filter((fil) => fil.startsWith(forst)).map((fil) => join(mappe, fil))
  const slett = (forst: string) => filene(forst).forEach((fil) => stille(() => rmSync(fil, { force: true })))
  const skriv = (fil: string, innhold: unknown) => {
    mkdirSync(mappe, { recursive: true, mode: 0o700 })
    chmodSync(mappe, 0o700)
    // Under et eget navn først, så en samtidig lesing aldri ser en halv fil.
    const midlertidig = `${fil}.${randomUUID()}`
    writeFileSync(midlertidig, JSON.stringify(innhold), { mode: 0o600 })
    renameSync(midlertidig, fil)
  }
  const hentLagret = (fil: string) =>
    stille(() => {
      const lagret = JSON.parse(readFileSync(fil, 'utf8')) as Lagret
      const alder = naa() - lagret.hentet
      return alder >= 0 && alder <= LENGST_MS ? lagret : undefined
    })
  const lagre = (fil: string, lagret: Lagret) =>
    stille(() => {
      skriv(fil, lagret)
      // Det som er for gammelt til å brukes, blir ikke liggende.
      for (const navn of readdirSync(mappe)) {
        const sti = join(mappe, navn)
        stille(() => Date.now() - statSync(sti).mtimeMs > LENGST_MS && rmSync(sti, { force: true }))
      }
    })
  /** Agenten kan ha sett eller gjort noe nyere enn det som er lagret. Lar merket seg ikke sette, kastes svarene. */
  const merk = () => {
    if (stille(() => (skriv(merkefil, naa()), true)) === undefined) slett(`${eierkode}-`)
  }
  /** Er svaret så nylig bekreftet at statusen ikke trenger å spørres? */
  const nylig = ({ bekreftet }: Lagret) => {
    const merket = stille(() => Number(readFileSync(merkefil, 'utf8'))) ?? -1
    const alder = naa() - bekreftet
    return alder >= 0 && alder <= UTEN_SPORSMAL_MS && bekreftet > merket
  }

  return {
    async kall<T>(handling: string, data: Record<string, unknown> = {}) {
      if (handling !== 'les' || typeof data.gren !== 'string') {
        const endrer = !LESENDE.has(handling) && data.gren !== undefined
        // Også når kallet feiler: svaret kan ha gått tapt etter at endringen ble lagret.
        if (endrer) slett(forstavelse(data.gren))
        try {
          return await klient.kall<T>(handling, data)
        } finally {
          if (endrer) slett(forstavelse(data.gren))
          merk()
        }
      }
      const fil = join(mappe, `${forstavelse(data.gren)}${kode(JSON.stringify(kanonisk(data)))}.json`)
      const lagret = hentLagret(fil)
      if (lagret) {
        if (nylig(lagret)) return lagret.svar as T
        const bekreftet = naa()
        if (uendret(lagret.svar, await klient.kall<Svar>('status', { gren: data.gren }))) {
          lagre(fil, { ...lagret, bekreftet })
          return lagret.svar as T
        }
      }
      const hentet = naa()
      const svar = await klient.kall<T>(handling, data)
      for (const annen of filene(forstavelse(data.gren))) {
        const forrige = hentLagret(annen)
        if (!forrige || !uendret(forrige.svar, svar as Svar)) stille(() => rmSync(annen, { force: true }))
      }
      lagre(fil, { hentet, bekreftet: hentet, svar: svar as Svar })
      return svar
    },
  }
}
