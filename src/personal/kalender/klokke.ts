/**
 * Kalenderens dørklokke og dagens dato, delt av kalenderen (`Kalenderdata`)
 * og flatene som bare leser den publiserte planen (`forside/plan.ts`).
 *
 * - Dørklokken (`public.personal_klokker`, docs/personal-database.md):
 *   rader per fagmiljø og måned (også fritaksradene, for dem som ser dem), én
 *   for grunnlaget (`maned` tom), én for kladden (`slag` `kladd`, bare for
 *   dem som redigerer kalenderen) og én for de felles aktivitetene (`slag`
 *   `aktiviteter`, bare for dem som har dem, #701). Radsikkerheten avgjør hvem
 *   som får dem. Alle flatene i et fagmiljø deler én kanal
 *   ({@link abonnerKalender}, #898), så et sidebytte ikke kobler ned og opp og
 *   henter alt på nytt.
 * - Dagens dato i fagmiljøets tidssone, som skifter ved midnatt også når
 *   siden står åpen (K-DAT-4).
 */
import { useEffect, useState } from 'react'
import { todayIn } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { lagAbonner, type Dorklokkevalg, type Kanalstatus } from '../../gruppechat/dorklokke'
import { manedFor, type Maned } from './data'

const abonnerKanal = lagAbonner(klient, { tabell: 'personal_klokker', nokkel: 'fagmiljo_id', hendelser: '*' })

/** Så lenge kanalen står etter at den siste har sluttet å lytte, så et sidebytte ikke kobler den ned og opp igjen. */
export const KANAL_ETTERSLEP_MS = 5000

interface Delt {
  lyttere: Set<Dorklokkevalg>
  status: Kanalstatus | null
  stopp: () => void
  tidtaker: ReturnType<typeof setTimeout> | null
}
const kanaler = new Map<string, Delt>()

/**
 * Dørklokken for fagmiljøet, delt av alle flatene som lytter (kalenderen,
 * forsiden, aktivitetene og mellomlageret, `mellomlager.ts`): én kanal per
 * fagmiljø, som står {@link KANAL_ETTERSLEP_MS} etter at den siste har
 * sluttet å lytte.
 *
 * Statusen meldes ved hver overgang. Den som begynner å lytte mens kanalen er
 * tilkoblet, får ingen «tilkoblet»: alt den henter etterpå, er lest etter at
 * kanalen sto, og det som endres senere, ringer. Er kanalen nede, får den
 * «frakoblet» med en gang, og «tilkoblet» når den er oppe igjen.
 */
export function abonnerKalender(fagmiljo: string, valg: Dorklokkevalg): () => void {
  let delt = kanaler.get(fagmiljo)
  if (!delt) {
    const ny: Delt = { lyttere: new Set(), status: null, tidtaker: null, stopp: () => {} }
    kanaler.set(fagmiljo, ny)
    ny.stopp = abonnerKanal(fagmiljo, {
      vedRinging: (n, rad) => {
        for (const l of [...ny.lyttere]) l.vedRinging(n, rad)
      },
      vedStatus: (status) => {
        ny.status = status
        for (const l of [...ny.lyttere]) l.vedStatus(status)
      },
    })
    delt = ny
  }
  const d = delt
  if (d.tidtaker) clearTimeout(d.tidtaker)
  d.tidtaker = null
  d.lyttere.add(valg)
  if (d.status === 'frakoblet') valg.vedStatus('frakoblet')
  return () => {
    if (!d.lyttere.delete(valg) || d.lyttere.size) return
    d.tidtaker = setTimeout(() => {
      if (d.lyttere.size || kanaler.get(fagmiljo) !== d) return
      kanaler.delete(fagmiljo)
      d.stopp()
    }, KANAL_ETTERSLEP_MS)
  }
}

/** Kanalen for fagmiljøet er tilkoblet nå. */
export const kanalOppe = (fagmiljo: string): boolean => kanaler.get(fagmiljo)?.status === 'tilkoblet'

/**
 * Stopper alle kanalene med en gang (mellom testene). Ved øktskifte stopper
 * mellomlageret sin del (`tomMellomlageret`), og en kanal ingen lenger lytter
 * på, stoppes etter `KANAL_ETTERSLEP_MS`; ringingene har uansett ikke noe innhold.
 */
export function stoppKanalene(): void {
  for (const d of kanaler.values()) {
    if (d.tidtaker) clearTimeout(d.tidtaker)
    d.lyttere.clear()
    d.stopp()
  }
  kanaler.clear()
}

/**
 * Hva en ringing gjelder: kladden, de gjentakende statusene, de felles
 * aktivitetene, ferieplanleggingen (bare for de ferieansvarlige, #1041), de
 * godkjente datoene og avslagene i kalenderen (`feriekalender`, for alle med
 * ferieplanleggingen, #1044), grunnlaget eller en måned.
 */
export type Ringing =
  | { slag: 'kladd' }
  | { slag: 'serier' }
  | { slag: 'aktiviteter' }
  | { slag: 'ferie' }
  | { slag: 'feriekalender' }
  | { slag: 'grunnlag' }
  | { slag: 'maned'; maned: Maned }

/** Slagene som gjelder noe annet enn grunnlaget og månedene. */
const SLAG = ['kladd', 'serier', 'aktiviteter', 'ferie', 'feriekalender'] as const

export function ringingen(rad: Record<string, unknown> | null | undefined): Ringing {
  const slag = SLAG.find((s) => s === rad?.slag)
  if (slag) return { slag }
  return rad && typeof rad.maned === 'string' ? { slag: 'maned', maned: manedFor(rad.maned) } : { slag: 'grunnlag' }
}

/**
 * Så mange ganger grunnlaget og registreringene hentes på nytt når grunnlaget
 * endres mellom lesningene (dørklokken har ennå ikke ringt), før hentingen gir
 * opp med {@link ENDRET_UNDERVEIS} (forsiden og kalenderen).
 */
export const FORSOK = 3

export const ENDRET_UNDERVEIS = 'Kalenderen ble endret mens den ble hentet. Prøv igjen.'

/** Hvor ofte dagens dato sjekkes, så en side som står åpen over midnatt får ny dag (K-DAT-4). */
export const DATOSJEKK_MS = 60_000

/** Dagens dato i tidssonen, sjekket hvert minutt og når siden blir synlig; `null` uten tidssone. */
export function useDagensDato<T extends string | null>(tidssone: T): T extends string ? IsoDate : IsoDate | null
export function useDagensDato(tidssone: string | null): IsoDate | null {
  const [dato, setDato] = useState(() => (tidssone ? todayIn(tidssone) : null))
  useEffect(() => {
    const sjekk = () => setDato(tidssone ? todayIn(tidssone) : null)
    sjekk()
    if (!tidssone) return
    const tidtaker = window.setInterval(sjekk, DATOSJEKK_MS)
    document.addEventListener('visibilitychange', sjekk)
    return () => {
      window.clearInterval(tidtaker)
      document.removeEventListener('visibilitychange', sjekk)
    }
  }, [tidssone])
  return dato
}
