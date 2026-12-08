/**
 * GitHub-jobbens del av kopien i Stockholm (`stockholm.ts`): den ber
 * endepunktet lage maskinen, sender hemmelighetene i miljøet `backup` med,
 * og leser den trygge loggen til kopien er ferdig. Og maskinens del: å lese
 * hemmelighetene fra fila endepunktet la der, og slette den.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { oidcToken, type Miljo } from '../../server/tilgang.js'
import { KJOREMILJO } from './drift.js'
import { OffentligStopp } from './feil.js'

type Hent = (adresse: string, valg?: RequestInit) => Promise<Response>

/** Hemmelighetene i forespørselen eller fila: bare de kjente navnene, som tekst, eller `null`. */
export function lesHemmeligheter(v: unknown): Record<string, string> | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const tillatt = new Set<string>(KJOREMILJO.hemmeligheter)
  const ut: Record<string, string> = {}
  for (const [navn, verdi] of Object.entries(v)) {
    if (!tillatt.has(navn) || typeof verdi !== 'string') return null
    if (verdi) ut[navn] = verdi
  }
  return ut
}

/** På maskinen: hemmelighetene fra fila inn i miljøet, og fila slettet. Gjør ingenting uten fila. */
export function lastHemmeligheter(miljo: Miljo = process.env): void {
  const fil = miljo.KOPI_HEMMELIGHETER_FIL
  if (!fil || !existsSync(fil)) return
  let innhold: unknown
  try {
    innhold = JSON.parse(readFileSync(fil, 'utf8'))
  } finally {
    rmSync(fil, { force: true })
  }
  const hemmeligheter = lesHemmeligheter(innhold)
  if (!hemmeligheter) throw new OffentligStopp('Fila med hemmelighetene på maskinen har ukjent innhold.')
  Object.assign(miljo, hemmeligheter)
}

export interface Stockholmvalg {
  /** `natt` (kopien) eller `kontroll` (prøven av maskinen og lageret, uten produksjonsdata). */
  jobb: (typeof KJOREMILJO.jobber)[number]
  /** Referansen GitHub-jobben har bygget for `natt` (`referanse.ts`); ingen data. */
  referanse?: unknown
  miljo?: Miljo
  hent?: Hent
  vent?: (ms: number) => Promise<void>
  /** Hver linje fra kopiens logg på maskinen. */
  linje: (tekst: string) => void
  /** Hvor mange statuskall på rad som kan feile før jobben gir opp. */
  feiltoleranse?: number
}

interface Status {
  ferdig: boolean
  utgang: number | null
  logg: string
  neste: number
}

/** En kort, trygg tekst fra endepunktets svar (det skriver bare faste tekster). */
function feilFra(data: unknown): string {
  const feil = (data as { feil?: unknown } | null)?.feil
  return typeof feil === 'string' && feil.length <= 200 && /^[\p{L}\p{N} .,:()«»/-]+$/u.test(feil) ? `: ${feil}` : ''
}

/**
 * Kopien i Stockholm, fra start til slutt. Gir utgangskoden til kopijobben
 * på maskinen; stopper maskinen og feiler hvis den ikke er ferdig innen
 * `maksMinutter`.
 */
export async function kjorIStockholm({ jobb, referanse, miljo = process.env, hent = fetch, vent = (ms) => new Promise((r) => setTimeout(r, ms)), linje, feiltoleranse = 3 }: Stockholmvalg): Promise<number> {
  const hemmeligheter = lesHemmeligheter(Object.fromEntries(KJOREMILJO.hemmeligheter.map((n) => [n, miljo[n] ?? ''])))!

  async function kall(innhold: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = await oidcToken(miljo, hent)
    if (!token) throw new OffentligStopp('Jobben fikk ikke noe OIDC-token fra GitHub (krever id-token: write).')
    const svar = await hent(KJOREMILJO.adresse, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(innhold),
    })
    const data = (await svar.json().catch(() => null)) as Record<string, unknown> | null
    if (!svar.ok || !data) throw new OffentligStopp(`Endepunktet for kopien svarte ${svar.status}${feilFra(data)}.`)
    return data
  }

  const start = { handling: 'start', jobb, hemmeligheter, referanse }
  if (Buffer.byteLength(JSON.stringify(start)) > KJOREMILJO.maksForesporselBytes) throw new OffentligStopp('Referansen er for stor til å sendes til maskinen i Stockholm.')
  const { kommando } = await kall(start)
  if (typeof kommando !== 'string') throw new OffentligStopp('Endepunktet for kopien ga ingen kommando.')
  const frist = Date.now() + KJOREMILJO.maksMinutter * 60_000
  let fra = 0
  let feil = 0
  for (;;) {
    await vent(KJOREMILJO.sporIntervallSekunder * 1000)
    let status: Status
    try {
      status = (await kall({ handling: 'status', kommando, fra })) as unknown as Status
      feil = 0
    } catch (e) {
      if (++feil > feiltoleranse) throw e
      continue
    }
    for (const l of status.logg.split('\n')) if (l) linje(l)
    fra = status.neste
    if (status.ferdig) return status.utgang ?? 1
    if (Date.now() > frist) {
      await kall({ handling: 'stopp' }).catch(() => undefined)
      throw new OffentligStopp(`Kopien i Stockholm ble ikke ferdig på ${KJOREMILJO.maksMinutter} minutter; maskinen er stoppet.`)
    }
  }
}
