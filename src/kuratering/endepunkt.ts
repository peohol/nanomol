/**
 * Serverendepunktene agentene når kurateringsgrenene gjennom
 * (`docs/kurateringsgrener.md`):
 *
 * - `/api/kuratering`: `POST {"handling": ..., "data": {...}}` med
 *   `Authorization: Bearer <agentnøkkel>`;
 * - `/api/kuratering-mcp`: de samme handlingene som MCP-verktøy (JSON-RPC over
 *   HTTP), for MCP-klienter, og verktøyet `instruks` med kontrollørinstruksen.
 *   Nøkkelen står i `Authorization: Bearer`, aldri i adressen, som havner i
 *   forespørselslogger.
 * - `/api/kuratering-ko`: grenene uten fagtekst, for kurateringskøen og
 *   oppryddingen av kuratorjobbgrenene. De kaller med GitHubs OIDC-token for
 *   arbeidsflytene «Kurateringskø» og «Rydd ferdige kuratorjobbgrener» på
 *   main, uten noen hemmelighet å lagre (`docs/kurateringsko.md`).
 *
 * Endepunktet kontrollerer ikke nøkkelen selv: databasen gjør det
 * (`public.kuratering_agent`, bare for tjenesterollen), sammen med rollen og
 * statusen for hver handling. Den hemmelige nøkkelen forlater aldri serveren,
 * og agentnøkkelen skrives aldri i loggen.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Greninfo } from '../kurateringsko/modell.js'
import { bearer, erSystemarkitekt, hvem, serverklient, svar, type Arkitektsjekk, type Githubsjekk, type Miljo } from '../server/tilgang.js'
import { harFigurer, rensFigurer } from '../faginnhold/svg.js'
import { Arkivfeil, medArkivet } from './arkiv.js'
import { AGENTHANDLINGER, AGENTHANDLINGSNAVN, KLIENT_ID } from './handlinger.js'
import { REPO } from '../../supabase/functions/_delt/identitet.js'

export const MCP_PROTOKOLL = '2025-06-18'
const MCP_PROTOKOLLER = new Set(['2024-11-05', '2025-03-26', MCP_PROTOKOLL])

/**
 * Svaret fra databasen på én handling, eller feilen med HTTP-statusen den
 * svarer til. `detaljer` er det databasen ellers sier om en feil den har
 * svart på selv (grenens status, årsaken, objektene det gjelder).
 */
export type Utfall =
  | { ok: true; data: unknown }
  | { ok: false; status: number; kode: string; feil: string; detaljer?: Record<string, unknown> }

/** Feilen slik agenten får den, i `/api/kuratering` og som verktøyfeil i MCP. */
const feilsvar = (utfall: Extract<Utfall, { ok: false }>) => ({ ...utfall.detaljer, feil: utfall.feil, kode: utfall.kode })

const STATUS_FOR_KODE: Record<string, number> = { '42501': 403, PT404: 404, PT409: 409, '22023': 400, '22P02': 400 }

export async function utforHandling(klient: SupabaseClient, nokkel: string, handling: string, data: unknown): Promise<Utfall> {
  if (!AGENTHANDLINGSNAVN.has(handling)) return { ok: false, status: 400, kode: '22023', feil: `Ukjent handling «${handling}».` }
  if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
    return { ok: false, status: 400, kode: '22023', feil: 'Argumentene må være et JSON-objekt.' }
  }
  // Figurene renses her, før databasen ser dem, og en figur som ikke kan
  // brukes, avvises med grunnen, så agenten kan rette den
  // (`docs/kurateringsgrener.md`, «Figurer»). Rensingen gjøres bare for en
  // nøkkel databasen kjenner, så endepunktet ikke gjør arbeidet for hvem som helst.
  if (harFigurer(data)) {
    const { data: kjent, error: nokkelfeil } = await klient.rpc('kuratering_agent_kjent', { nokkel })
    if (nokkelfeil) return feilutfall(nokkelfeil.code, nokkelfeil.message, 'Databasen svarte med en feil.')
    if (kjent !== true) return { ok: false, status: 403, kode: '42501', feil: 'Agentnøkkelen er ukjent eller ikke lenger gyldig.' }
  }
  const figurer = rensFigurer(data ?? {})
  if (figurer.feil.length > 0) return { ok: false, status: 400, kode: '22023', feil: `Figurene kunne ikke brukes. ${figurer.feil.join(' ')}` }
  const { data: svaret, error } = await klient.rpc('kuratering_agent', { nokkel, handling, data: figurer.verdi })
  if (error) return feilutfall(error.code, error.message, 'Databasen svarte med en feil.')
  // En handling som må lagre utfallet av en feil (publiseringen blokkerer
  // grenen med grunnen), svarer `{ok: false, kode, feil, …}` i stedet for å
  // kaste den. Resten av svaret (grenens status, og årsaken og objektene når
  // et utkast står i veien) er skrevet for agenten og følger med feilen.
  if (erAvvist(svaret)) {
    const { ok: _ok, kode, feil, ...resten } = svaret
    const detaljer = Object.fromEntries(Object.entries(resten).filter(([, verdi]) => verdi !== null && verdi !== undefined))
    return feilutfall(kode, feil, 'Publiseringen feilet, og grunnen står i grenen.', detaljer)
  }
  // Innholdet i en arkivert gren ligger ikke i databasen (`arkiv.ts`).
  try {
    return { ok: true, data: await medArkivet(klient, svaret) }
  } catch (e) {
    if (!(e instanceof Arkivfeil)) throw e
    return { ok: false, status: 503, kode: 'arkiv', feil: e.message }
  }
}

const erAvvist = (svaret: unknown): svaret is { ok: false; kode?: string; feil?: string } & Record<string, unknown> =>
  svaret !== null && typeof svaret === 'object' && (svaret as { ok?: unknown }).ok === false

// Feilene databasen gir med en kjent kode, er skrevet for agenten; andre
// feil sier ingenting om databasen utad, heller ikke i detaljene.
function feilutfall(kode: string | undefined, melding: string | undefined, ukjent: string, detaljer: Record<string, unknown> = {}): Utfall {
  const status = STATUS_FOR_KODE[kode ?? '']
  if (!status) return { ok: false, status: 500, kode: kode ?? 'ukjent', feil: ukjent }
  return { ok: false, status, kode: kode!, feil: melding ?? ukjent, ...(Object.keys(detaljer).length > 0 ? { detaljer } : {}) }
}

export interface Avhengigheter {
  klient?: SupabaseClient | null
  /** Leser kontrollørinstruksen; byttes ut i testene. */
  lesInstruks?: () => Promise<string | null>
}

/** `/api/kuratering`. */
export async function behandleKuratering(foresporsel: Request, miljo: Miljo, { klient }: Avhengigheter = {}): Promise<Response> {
  if (foresporsel.method !== 'POST') return svar(405, { feil: 'Bare POST.' })
  const nokkel = bearer(foresporsel)
  if (!nokkel) return svar(401, { feil: 'Agentnøkkelen mangler.' })
  const db = klient === undefined ? serverklient(miljo) : klient
  if (!db) return svar(500, { feil: 'Mangler oppkoblingen mot databasen.' })

  let kropp: { handling?: unknown; data?: unknown }
  try {
    kropp = (await foresporsel.json()) as typeof kropp
  } catch {
    return svar(400, { feil: 'Forespørselen må være JSON.' })
  }
  if (typeof kropp?.handling !== 'string') return svar(400, { feil: 'Handlingen mangler.' })
  const utfall = await utforHandling(db, nokkel, kropp.handling, kropp.data)
  return utfall.ok ? svar(200, utfall.data) : svar(utfall.status, feilsvar(utfall))
}

/* --- MCP ------------------------------------------------------------------ */

interface Rpc {
  jsonrpc?: unknown
  id?: string | number | null
  method?: unknown
  params?: Record<string, unknown>
}

const rpcSvar = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result })
const rpcFeil = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

/**
 * Kontrollørinstruksen og kuratorprotokollen, som er det kontrolløren
 * kontrollerer mot, er filer i repoet. De tas med i funksjonen med
 * `includeFiles` i `vercel.json`, og leses der de ligger, så verktøyet
 * `instruks` alltid gir teksten i den utlagte versjonen. Ingen kopi i koden.
 */
export const INSTRUKSFIL = 'docs/kontrollorinstruks.md'
export const PROTOKOLLFIL = 'docs/kuratorprotokoll.md'
export const INSTRUKSFILER = [INSTRUKSFIL, PROTOKOLLFIL] as const

const lesFil = (fil: string) => readFile(join(process.cwd(), fil), 'utf8').catch(() => null)

// Uten instruksen er det ingenting å gi. Mangler bare protokollen, gis
// instruksen med en beskjed om hvor protokollen står, så kontrolløren ikke
// tror den har alt.
export async function lesKontrollorinstruks(): Promise<string | null> {
  const [instruks, protokoll] = await Promise.all(INSTRUKSFILER.map(lesFil))
  if (instruks === null) return null
  return `${instruks}\n\n---\n\n${protokoll ?? `${PROTOKOLLFIL} kunne ikke leses i Nanomol nå. Les den på main i repoet ${REPO}, og si fra om feilen.`}`
}

// Bare den offentlige instruksteksten: verktøyet spør ikke databasen og tar
// ingen argumenter, så det gir ingen tilgang til noe i grenene.
const INSTRUKSVERKTOY = {
  name: 'instruks',
  description:
    'Instruksen for kontrolløren, slik den gjelder nå (docs/kontrollorinstruks.md), og kuratorprotokollen den kontrollerer mot (docs/kuratorprotokoll.md). Kontrolløren leser den før noe annet i hver kjøring, og følger den. Bare den offentlige teksten; ingen fagtekst.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}

export const MCP_VERKTOY = [
  INSTRUKSVERKTOY,
  ...AGENTHANDLINGER.map((h) => ({
    name: h.navn,
    description: h.beskrivelse,
    inputSchema: h.argumenter,
    annotations: { readOnlyHint: h.leser === true, destructiveHint: false, openWorldHint: false },
  })),
]

const INSTRUKSER =
  'Nanomols kurateringsgrener: isolerte arbeidsversjoner av fagsidene. Kontrolløren kaller verktøyet instruks før noe annet i hver kjøring, og følger instruksen det gir; en kort beskjed som «Kjør en kontrollrunde i Nanomol» er nok. Grunnreglene: kontrolløren skriver aldri i grenen, men leser (oversikt, les, les_dokument, kommentarer), kommenterer med ankre (kommenter), lukker sine egne løste tråder (lukk_kommentar) og vurderer nøyaktig den siste revisjonen (vurder). Fagteksten er bak innloggingen: gjengi den aldri utenfor Nanomol. Kjøringen avsluttes med en kort oversikt per gren til den som startet den, med ethvert kall som ble stoppet og feilmeldingen.'

// ChatGPT husker verktøylisten og `instructions` fra da koblingen ble lagt
// til, men henter hvert svar på nytt. Svaret på `oversikt`, som kontrolløren
// kaller først, har derfor instruksen med, foran svaret fra databasen.
export const INSTRUKSINNLEDNING = 'Instruksen for kontrolløren (docs/kontrollorinstruks.md), med kuratorprotokollen (docs/kuratorprotokoll.md) etter. Følg dem i denne kjøringen.'

const KLIENT_ID_FORM = new RegExp(KLIENT_ID)

/**
 * Én linje i serverloggen per verktøykall, uten nøkkel, argumenter eller
 * fagtekst: verktøyet (`ukjent` for et navn OUSFAR ikke har), utfallet og
 * tiden, og `klient_id` når kallet har en. Den viser om et kall nådde OUSFAR
 * og hva OUSFAR svarte; et kall ChatGPT stoppet før det ble sendt, står ikke
 * der (docs/kurateringsgrener.md, «Når et kall ikke blir lagret»).
 */
export function loggKall(verktoy: string, utfall: { ok: boolean; kode?: string }, ms: number, args: unknown): string {
  const klient = args !== null && typeof args === 'object' ? (args as { klient_id?: unknown }).klient_id : undefined
  const linje = JSON.stringify({
    kuratering_mcp: verktoy,
    utfall: utfall.ok ? 'ok' : (utfall.kode ?? 'feil'),
    ms,
    ...(typeof klient === 'string' && KLIENT_ID_FORM.test(klient) ? { klient_id: klient } : {}),
  })
  console.info(linje)
  return linje
}

const tekstsvar = (id: Rpc['id'], innhold: unknown, feil: boolean, foran?: string) =>
  rpcSvar(id, {
    content: [...(foran ? [{ type: 'text', text: foran }] : []), { type: 'text', text: JSON.stringify(innhold) }],
    structuredContent: innhold !== null && typeof innhold === 'object' && !Array.isArray(innhold) ? innhold : { resultat: innhold },
    isError: feil,
  })

async function behandleRpc(melding: Rpc, db: SupabaseClient | null, nokkel: string, lesInstruks: () => Promise<string | null>): Promise<object | null> {
  const { id, method } = melding
  const varsel = id === undefined
  if (melding.jsonrpc !== '2.0' || typeof method !== 'string') return varsel ? null : rpcFeil(id, -32600, 'Ugyldig forespørsel.')
  if (varsel) return null

  switch (method) {
    case 'initialize': {
      const onsket = melding.params?.protocolVersion
      return rpcSvar(id, {
        protocolVersion: typeof onsket === 'string' && MCP_PROTOKOLLER.has(onsket) ? onsket : MCP_PROTOKOLL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'ousfar-kuratering', version: '1.0.0' },
        instructions: INSTRUKSER,
      })
    }
    case 'ping':
      return rpcSvar(id, {})
    case 'tools/list':
      return rpcSvar(id, { tools: MCP_VERKTOY })
    case 'tools/call': {
      // Hvert verktøykall som når hit, gir nøyaktig én logglinje, også når det feiler.
      const navn = melding.params?.name
      const args = melding.params?.arguments ?? {}
      const kjent = navn === INSTRUKSVERKTOY.name || (typeof navn === 'string' && AGENTHANDLINGSNAVN.has(navn))
      const start = Date.now()
      const logg = (utfall: Kallutfall) => loggKall(kjent ? (navn as string) : 'ukjent', utfall, Date.now() - start, args)
      try {
        const { utfall, svar } = await kallVerktoy(id, navn, args, db, nokkel, lesInstruks)
        logg(utfall)
        return svar
      } catch {
        logg({ ok: false, kode: 'unntak' })
        return rpcFeil(id, -32603, 'Nanomol fikk en feil før svaret var klart. Kallet kan likevel være utført: les grenen eller trådene før du prøver igjen.')
      }
    }
    default:
      return rpcFeil(id, -32601, `Ukjent metode «${method}».`)
  }
}

type Kallutfall = { ok: boolean; kode?: string }

async function kallVerktoy(
  id: Rpc['id'],
  navn: unknown,
  args: unknown,
  db: SupabaseClient | null,
  nokkel: string,
  lesInstruks: () => Promise<string | null>,
): Promise<{ utfall: Kallutfall; svar: object }> {
  if (navn === INSTRUKSVERKTOY.name) {
    const instruks = await lesInstruks()
    if (instruks === null) {
      const feil = `Instruksen kunne ikke leses i Nanomol nå. Les docs/kontrollorinstruks.md og docs/kuratorprotokoll.md på main i repoet ${REPO}, og si fra om feilen.`
      return { utfall: { ok: false, kode: 'uten_instruks' }, svar: tekstsvar(id, { feil }, true) }
    }
    return { utfall: { ok: true }, svar: rpcSvar(id, { content: [{ type: 'text', text: instruks }], isError: false }) }
  }
  if (typeof navn !== 'string' || !AGENTHANDLINGSNAVN.has(navn)) {
    return { utfall: { ok: false, kode: 'ukjent_verktoy' }, svar: rpcFeil(id, -32602, `Ukjent verktøy «${String(navn)}».`) }
  }
  if (!db) return { utfall: { ok: false, kode: 'uten_database' }, svar: rpcFeil(id, -32603, 'Mangler oppkoblingen mot databasen.') }
  const utfall = await utforHandling(db, nokkel, navn, args)
  if (!utfall.ok && utfall.status === 403) return { utfall, svar: rpcFeil(id, -32001, utfall.feil) }
  const instruks = navn === 'oversikt' ? await lesInstruks() : null
  const foran = instruks === null ? undefined : `${INSTRUKSINNLEDNING}\n\n${instruks}`
  return { utfall, svar: tekstsvar(id, utfall.ok ? utfall.data : feilsvar(utfall), !utfall.ok, foran) }
}

/** `/api/kuratering-mcp`. */
export async function behandleKurateringMcp(
  foresporsel: Request,
  miljo: Miljo,
  { klient, lesInstruks = lesKontrollorinstruks }: Avhengigheter = {},
): Promise<Response> {
  if (foresporsel.method !== 'POST') return svar(405, { feil: 'Bare POST (MCP over HTTP uten strøm).' })
  const nokkel = bearer(foresporsel)
  if (!nokkel) return svar(401, { feil: 'Agentnøkkelen mangler. Send den i Authorization: Bearer.' })
  // Uten databasen svarer protokollen og instruksen likevel; bare handlingene trenger den.
  const db = klient === undefined ? serverklient(miljo) : klient

  let kropp: unknown
  try {
    kropp = await foresporsel.json()
  } catch {
    return svar(400, rpcFeil(null, -32700, 'Forespørselen må være JSON.'))
  }
  const meldinger = Array.isArray(kropp) ? (kropp as Rpc[]) : [kropp as Rpc]
  const svarene = (await Promise.all(meldinger.map((m) => behandleRpc(m ?? {}, db, nokkel, lesInstruks)))).filter((s) => s !== null)
  if (svarene.length === 0) return new Response(null, { status: 202 })
  return svar(200, Array.isArray(kropp) ? svarene : svarene[0])
}

/* --- Kurateringskøen -------------------------------------------------------- */

/** Arbeidsflyten som kjører kurateringskøen. */
export const KO_ARBEIDSFLYT = '.github/workflows/kurateringsko.yml'

/** Arbeidsflyten som rydder kuratorjobbgrenene, og som leser grenene for å se hvilke jobber som er ferdig brukt (`docs/kuratorjobber.md`). */
export const RYDDE_ARBEIDSFLYT = '.github/workflows/rydd-kuratorjobbgrener.yml'

/** `/api/kuratering-ko`: grenene slik køen følger dem, for køen, oppryddingen av jobbgrenene og systemarkitektene. */
export async function behandleKurateringsko(
  foresporsel: Request,
  miljo: Miljo,
  { klient, arkitektsjekk = erSystemarkitekt, githubsjekk }: Avhengigheter & { arkitektsjekk?: Arkitektsjekk; githubsjekk?: Githubsjekk } = {},
): Promise<Response> {
  if (foresporsel.method !== 'POST') return svar(405, { feil: 'Bare POST.' })
  if (!(await hvem(foresporsel, miljo, arkitektsjekk, { arbeidsflyt: [KO_ARBEIDSFLYT, RYDDE_ARBEIDSFLYT], sjekk: githubsjekk }))) return svar(401, { feil: 'Ikke tilgang.' })
  const db = klient === undefined ? serverklient(miljo) : klient
  if (!db) return svar(500, { feil: 'Mangler oppkoblingen mot databasen.' })
  const { data, error } = await db.rpc('kuratering_kostatus')
  if (error) return svar(502, { feil: 'Databasen svarte med en feil.' })
  return svar(200, { grener: (data ?? []) as Greninfo[] })
}
