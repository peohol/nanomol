/**
 * Det serverendepunktene i Personal har felles (`api/personal-fordeling.js`,
 * `api/personal-vaktforesporsler.js`): den innloggede autentiseres med sitt
 * eget token hos Supabase Auth, kall gjøres som den innloggede eller, etter
 * kontrollen, med tjenesterollen, og databasens feil blir svar med en melding
 * brukeren kan lese. Den hemmelige nøkkelen leses fra miljøet her og forlater
 * aldri serveren.
 */
import { createClient } from '@supabase/supabase-js'
import { serverklient, supabaseUrl, type Miljo } from '../../server/tilgang'

/** En feil fra databasen slik supabase-js gir den. */
export interface Rpcfeil {
  code?: string
  message: string
  details?: string
}

/** Et kall til en databasefunksjon (`rpc`), med svaret eller feilen. */
export type Rpc = (funksjon: string, argumenter: Record<string, unknown>) => Promise<{ data: unknown; error: Rpcfeil | null }>

/** Det endepunktene trenger utenfra. Byttes ut i testene. */
export interface Serveroppsett {
  /** Brukerens ID når tokenet er gyldig hos Supabase Auth, ellers `null`. */
  innlogget: (token: string) => Promise<string | null>
  /** Kall som den innloggede, med tokenet. */
  somBruker: (token: string) => Rpc
  /** Kall med tjenesterollen, eller `null` når nøkkelen mangler i miljøet. */
  tjeneste: () => Rpc | null
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FINNES_IKKE = new Set(['P0002', '42501'])

/** Oppsettet mot Supabase, med adressen og nøklene i miljøet. */
export function supabaseoppsett(miljo: Miljo): Serveroppsett {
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
export class Avvist extends Error {
  constructor(
    readonly status: number,
    melding: string,
    readonly konflikt = false,
  ) {
    super(melding)
  }
}

/** Databasens feil som svar: «Finnes ikke.», en konflikt (`PT409`) eller et regelbrudd, ellers uventet. */
export function fraDatabasen(feil: Rpcfeil): Avvist | Error {
  if (feil.code && FINNES_IKKE.has(feil.code)) return new Avvist(404, 'Finnes ikke.')
  if (feil.code === 'PT409') return new Avvist(409, feil.message, true)
  if (feil.code === '22023') return new Avvist(422, feil.message)
  return new Error(`Databasen svarte ${feil.code ?? 'uten kode'}.`)
}

export async function kall(rpc: Rpc, funksjon: string, argumenter: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await rpc(funksjon, argumenter)
  if (error) throw fraDatabasen(error)
  return data
}
