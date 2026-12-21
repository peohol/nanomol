/**
 * Kallene nanomeldingene gjør mot funksjonene i databasen
 * (docs/nanomeldinger.md, «Funksjonene»), gjennom en gitt klient. Alt går
 * gjennom funksjonene, som kontrollerer tilgangen selv; tabellene med
 * meldingene nås ikke fra nettleseren. `42501` blir `IngenTilgang` og `PT409`
 * `Sperret`, som i gruppechatten.
 *
 * Fila bruker ikke appens klient, så kontrollene i det lokale testmiljøet kan
 * bruke de samme kallene med sine egne innlogginger; appen bruker `api.ts`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { svar, tilChatfeil } from '../gruppechat/kall'
import {
  lesNanoapning,
  lesNanoendringer,
  lesNanomelding,
  lesNanoside,
  lesNanouleste,
  type Formatspenn,
  type Nanoapning,
  type Nanoendringer,
  type Nanomelding,
  type Nanoside,
  type Nanotilstand,
  type Nanouleste,
} from './modell'

const UTEN_TILGANG = 'Samtalen finnes ikke, eller du har ikke tilgang til den.'

/** Det som sendes med en ny melding. */
export interface Nanosending {
  klientId: string
  tekst: string
  format: Formatspenn[]
  /** Meldingen det svares på. */
  svarTil: string | null
}

export function lagNanoapi(supabase: () => Pick<SupabaseClient, 'rpc'>) {
  async function kall(navn: string, argumenter: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await supabase().rpc(navn, argumenter)
    if (error) throw tilChatfeil(error, UTEN_TILGANG)
    return data
  }

  return {
    /** Begge samtalene med de nyeste meldingene, de uleste og grensene. */
    apne: async (antall = 40): Promise<Nanoapning> => svar(lesNanoapning(await kall('apne_nanomeldinger', { antall }))),

    /** Meldingene før `forNr` (uten: de nyeste) i én samtale. */
    les: async (samtale: string, forNr: number | null = null, antall = 40): Promise<Nanoside> =>
      svar(lesNanoside(await kall('les_nanomeldinger', { samtale, for_nr: forNr, antall }))),

    /** Det som er nytt i samtalene klienten har åpne. */
    endringer: async (tilstand: readonly Nanotilstand[]): Promise<Nanoendringer> =>
      svar(lesNanoendringer(await kall('nanomeldinger_endringer', { tilstand }))),

    /** Sender meldingen. Samme `klientId` på nytt gir den samme meldingen, ikke en ny. */
    send: async (samtale: string, s: Nanosending): Promise<Nanomelding> =>
      svar(lesNanomelding(await kall('send_nanomelding', { samtale, klient_id: s.klientId, tekst: s.tekst, format: s.format, svar_til: s.svarTil }))),

    endre: async (melding: string, tekst: string, format: Formatspenn[]): Promise<Nanomelding> =>
      svar(lesNanomelding(await kall('endre_nanomelding', { melding, tekst, format }))),

    slett: async (melding: string): Promise<void> => {
      await kall('slett_nanomelding', { melding })
    },

    /** Legger til reaksjonen, eller fjerner den når den alt er gitt. */
    reager: async (melding: string, emoji: string): Promise<Nanomelding> =>
      svar(lesNanomelding(await kall('reager_nanomelding', { melding, emoji }))),

    /** Merker meldingene med numrene sett; uten numre alle i samtalen. */
    merkLest: async (samtale: string, nr: readonly number[] | null): Promise<Nanouleste> =>
      lesNanouleste(await kall('merk_nanomeldinger_lest', { samtale, nr })),
  }
}

export type Nanoapi = ReturnType<typeof lagNanoapi>
