/**
 * Serverendepunktet for det automatiske forslaget (`POST /api/personal-fordeling`,
 * P4c, docs/personal.md §8.7). Fordelingen kjøres her og ikke i nettleseren,
 * fordi den bruker vaktfritaket, som vaktplanansvarlig ikke skal se
 * (A-FRI-04), og her og ikke i en Edge-funksjon, fordi et forslag for et helt
 * år tar flere sekunder.
 *
 * Rekkefølgen er den samme som i Edge-funksjonene (`supabase/functions/_edge/kontekst.ts`):
 *
 *  1. den innloggede autentiseres med sitt eget token hos Supabase Auth;
 *  2. rollen slås opp som den innloggede (`personal_grunnlag`): bare den som
 *     redigerer kalenderen, får lage forslag;
 *  3. det som er sendt inn, kontrolleres (perioden, modusen, tillatelsen og
 *     revisjonen av kladden brukeren så);
 *  4. først da brukes tjenesterollen, mot to funksjoner som bare den når, og
 *     som kontrollerer rollen på nytt som den innloggede
 *     (`personal_fordelingsgrunnlag` og `personal_lagre_forslag`).
 *
 * Kladden må være den brukeren så (`forventetRevisjon`, null uten kladd), både
 * før beregningen og ved lagringen, så et forslag aldri lydløst erstatter en
 * annens nyere arbeid i kladden (A-PUB-10). Nettleseren får kladden slik
 * databasen lagret den, og forslaget etter lesemodellen (`proposalView`) for
 * rollen ved lagringen, aldri grunnlaget med fritaket (K-DAT-1, K-TIL-7). Den hemmelige
 * nøkkelen leses fra miljøet her og forlater aldri serveren.
 */
import { createClient } from '@supabase/supabase-js'
import { allocationPeriodError, type AllocationMode, type AllocationRequest } from '@delt/personal/allocation'
import { DomainError } from '@delt/personal/commands'
import { isIsoDate } from '@delt/personal/dates'
import { can, isRole } from '@delt/personal/permissions'
import { bearer, serverklient, supabaseUrl, svar, type Miljo } from '../../server/tilgang'
import { byggTilstand, lesKalendergrunnlag, objekt } from '../kalender/data'
import { grunnlagstidsrom, lagForslag, lesFordelingsgrunnlag } from './forslag'

/** En feil fra databasen slik supabase-js gir den. */
export interface Rpcfeil {
  code?: string
  message: string
  details?: string
}

/** Et kall til en databasefunksjon (`rpc`), med svaret eller feilen. */
export type Rpc = (funksjon: string, argumenter: Record<string, unknown>) => Promise<{ data: unknown; error: Rpcfeil | null }>

/** Det endepunktet trenger utenfra. Byttes ut i testene. */
export interface Fordelingsoppsett {
  /** Brukerens ID når tokenet er gyldig hos Supabase Auth, ellers `null`. */
  innlogget: (token: string) => Promise<string | null>
  /** Kall som den innloggede, med tokenet. */
  somBruker: (token: string) => Rpc
  /** Kall med tjenesterollen, eller `null` når nøkkelen mangler i miljøet. */
  tjeneste: () => Rpc | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MODUSER: readonly AllocationMode[] = ['repair', 'new']
const FINNES_IKKE = new Set(['P0002', '42501'])

/** Kladden er en annen enn den brukeren så da forslaget ble bestilt. */
export const KLADD_ANNEN = 'Kladden er endret siden du så den. Se over kladden og lag forslaget på nytt.'

/** Oppsettet mot Supabase, med adressen og nøklene i miljøet. */
export function supabaseoppsett(miljo: Miljo): Fordelingsoppsett {
  const url = supabaseUrl(miljo)
  const nokkel = miljo.SUPABASE_PUBLISHABLE_KEY ?? miljo.VITE_SUPABASE_PUBLISHABLE_KEY
  const offentlig = (token?: string) =>
    url && nokkel
      ? createClient(url, nokkel, {
          auth: { persistSession: false, autoRefreshToken: false },
          ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
        })
      : null
  return {
    innlogget: async (token) => {
      const { data, error } = (await offentlig()?.auth.getUser(token)) ?? { data: null, error: true }
      return !error && data?.user?.id ? data.user.id : null
    },
    somBruker: (token) => {
      const k = offentlig(token)
      return async (funksjon, argumenter) => (k ? await k.rpc(funksjon, argumenter) : { data: null, error: { message: 'Oppkoblingen mangler.' } })
    },
    tjeneste: () => {
      const k = serverklient(miljo)
      return k ? async (funksjon, argumenter) => await k.rpc(funksjon, argumenter) : null
    },
  }
}

/** En feil som blir et svar med en melding brukeren kan lese. */
class Avvist extends Error {
  constructor(
    readonly status: number,
    melding: string,
    readonly konflikt = false,
  ) {
    super(melding)
  }
}

/** Databasens feil som svar: «Finnes ikke.», en konflikt (`PT409`) eller et regelbrudd, ellers uventet. */
function fraDatabasen(feil: Rpcfeil): Avvist | Error {
  if (feil.code && FINNES_IKKE.has(feil.code)) return new Avvist(404, 'Finnes ikke.')
  if (feil.code === 'PT409') return new Avvist(409, feil.message, true)
  if (feil.code === '22023') return new Avvist(422, feil.message)
  return new Error(`Databasen svarte ${feil.code ?? 'uten kode'}.`)
}

async function kall(rpc: Rpc, funksjon: string, argumenter: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await rpc(funksjon, argumenter)
  if (error) throw fraDatabasen(error)
  return data
}

/** Forespørselen: fagmiljøet, perioden, modusen og tillatelsen (`AllocationRequest`) og revisjonen av kladden brukeren så. */
async function lesForesporsel(foresporsel: Request): Promise<{ fagmiljo: string; request: AllocationRequest; forventetRevisjon: number | null }> {
  const o = objekt(await foresporsel.json().catch(() => null))
  const { fagmiljo, fra, til, modus, tillatPublisert, forventetRevisjon } = o
  if (typeof fagmiljo !== 'string' || !UUID.test(fagmiljo)) throw new Avvist(400, 'Ukjent fagmiljø.')
  if (!isIsoDate(fra) || !isIsoDate(til)) throw new Avvist(400, 'Perioden må ha en start og en slutt.')
  if (!MODUSER.includes(modus as AllocationMode)) throw new Avvist(400, 'Ukjent modus for forslaget.')
  if (tillatPublisert !== undefined && typeof tillatPublisert !== 'boolean') throw new Avvist(400, 'Ukjent tillatelse.')
  if (forventetRevisjon !== null && !(Number.isSafeInteger(forventetRevisjon) && (forventetRevisjon as number) > 0)) throw new Avvist(400, 'Ukjent revisjon av kladden.')
  return {
    fagmiljo,
    request: { from: fra, to: til, mode: modus as AllocationMode, allowPublished: tillatPublisert === true },
    forventetRevisjon: forventetRevisjon as number | null,
  }
}

/** «Lag forslag» og «Oppdater forslaget»: lager forslaget for perioden og legger det i kladden. */
export async function behandleFordeling(foresporsel: Request, miljo: Miljo, oppsett: Fordelingsoppsett = supabaseoppsett(miljo)): Promise<Response> {
  try {
    if (foresporsel.method !== 'POST') throw new Avvist(405, 'Ukjent forespørsel.')
    const token = bearer(foresporsel)
    const bruker = token ? await oppsett.innlogget(token).catch(() => null) : null
    if (!token || !bruker) throw new Avvist(401, 'Du er ikke logget inn.')
    const { fagmiljo, request, forventetRevisjon } = await lesForesporsel(foresporsel)

    // Rollen, som den innloggede.
    const g = objekt(await kall(oppsett.somBruker(token), 'personal_grunnlag', { fagmiljo }))
    if (!isRole(g.rolle) || !can(g.rolle, 'editCalendar')) throw new Avvist(403, 'Rollen din i kalenderen gir ikke tilgang til dette.')
    const kg = lesKalendergrunnlag({ rolle: g.rolle, svar: g }, fagmiljo)
    const periodefeil = allocationPeriodError(request.from, request.to, kg.iDag)
    if (periodefeil) throw new Avvist(422, periodefeil)
    const { fra, til } = grunnlagstidsrom(byggTilstand(kg, []), request, kg.iDag)

    // Først nå tjenesterollen, for den samme brukeren.
    const tjeneste = oppsett.tjeneste()
    if (!tjeneste) throw new Error('Den hemmelige nøkkelen mangler i miljøet.')
    const grunnlag = lesFordelingsgrunnlag(await kall(tjeneste, 'personal_fordelingsgrunnlag', { fagmiljo, bruker, fra, til }), fagmiljo)
    // Kladden brukeren så, før beregningen; lagringen kontrollerer det samme igjen, under låsen.
    if ((grunnlag.kladd.kladd?.revisjon ?? null) !== forventetRevisjon) throw new Avvist(409, KLADD_ANNEN, true)
    const { lagring, visning } = lagForslag(grunnlag, request)
    const { rolle, ...kladd } = objekt(
      await kall(tjeneste, 'personal_lagre_forslag', {
        fagmiljo,
        bruker,
        forventet_revisjon: forventetRevisjon,
        endringer: lagring.endringer,
        forslag: lagring.forslag,
        avtrykk: lagring.avtrykk,
      }),
    )
    // Etter rollen ved lagringen: den kan være lavere enn da grunnlaget ble lest.
    if (!isRole(rolle) || !can(rolle, 'editCalendar')) throw new Error('Lagringen ga ingen rolle.')
    return svar(200, { kladd, forslag: visning(rolle) })
  } catch (e) {
    if (e instanceof Avvist) return svar(e.status, { feil: e.message, ...(e.konflikt ? { konflikt: true } : {}) })
    if (e instanceof DomainError) return svar(422, { feil: e.message })
    // Uventet: bare meldingen i loggen, aldri grunnlaget eller forslaget.
    console.error('Uventet feil i fordelingen:', e instanceof Error ? e.message : 'ukjent')
    return svar(500, { feil: 'Noe gikk galt. Prøv igjen.' })
  }
}
