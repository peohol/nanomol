/**
 * Stoffene i stoffregisteret og tallene køen prioriterer etter, lest med
 * appens egne lesere som en vanlig innlogget bruker: registeret slik
 * sidemenyen leser det, og hver publisert fagside slik siden leser den.
 * Bare tallene tas vare på; innholdet er bak innloggingen, og køen står på en
 * offentlig gren.
 *
 * En side leses bare når den er endret siden tallene ble regnet ut: versjonen
 * av siden (`les_stoffsideversjoner`, et avtrykk som endres når noe i svaret
 * for siden endres) står sammen med tallene, og en side med samme versjon
 * hoppes over. Sidene leses én om gangen; databasen er liten, og ingen venter
 * på tallene.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { byggStoffregister } from '../domain/stoffregister'
import { lagFaginnholdsleser } from '../faginnhold/lesing'
import { PANELER, type Panelform } from '../faginnhold/paneler'
import { forekomster } from '../faginnhold/referanser'
import { byggSidemodell, type Sidemodell } from '../faginnhold/stoffside'
import { finnKobling } from '../legemiddeldata/stoffside'
import { lagRegisterlager } from '../stoffregister/api'
import type { Registerstoff } from './ko'
import type { Festmaal, Sidemaal } from './modell'

/** Formene redaktøren eller kuratoren skriver innholdet i; resten kommer fra datakildene. */
const REDAKSJONELLE_FORMER: ReadonlySet<Panelform> = new Set(['datakort', 'tekst', 'kort', 'mekanismer', 'tabell'])

/** Seksjonene kuratoren fyller, og som telles når køen ser etter manglende innhold. */
export const REDAKSJONELLE_PANELER: readonly string[] = PANELER.filter((p) => REDAKSJONELLE_FORMER.has(p.form)).map((p) => p.nokkel)

/** Tallene for en side, eller for et stoff uten publisert side (`modell` er `null`). */
export function maalSide(modell: Sidemodell | null, kl: string): Sidemaal {
  if (!modell) return { kl, side: false, elementer: 0, redaksjonelle_paneler: REDAKSJONELLE_PANELER.length, paneler_med_innhold: 0, referanser: 0, elementer_uten_kilde: 0 }
  const elementer = [...modell.paneler.values()].flat()
  const forekomstene = forekomster({ elementer, panelreferanser: modell.panelreferanser })
  const medKilde = new Set(forekomstene.map((f) => f.element))
  const redaksjonelle = new Set(REDAKSJONELLE_PANELER)
  // Et element i en seksjon med kilder i referansefeltet har kilder, selv uten egne.
  const utenKilde = elementer.filter(
    (e) => redaksjonelle.has(e.panel) && !medKilde.has(e.id) && (modell.panelreferanser[e.panel]?.length ?? 0) === 0,
  ).length
  return {
    kl,
    side: true,
    elementer: elementer.length,
    redaksjonelle_paneler: REDAKSJONELLE_PANELER.length,
    paneler_med_innhold: REDAKSJONELLE_PANELER.filter((p) => (modell.paneler.get(p)?.length ?? 0) > 0).length,
    referanser: new Set(forekomstene.flatMap((f) => f.ider)).size,
    elementer_uten_kilde: utenKilde,
    fest: festmaal(modell),
  }
}

function festmaal(modell: Sidemodell): Festmaal {
  const { kobling } = finnKobling(modell)
  return kobling.virkestoff.length > 0 ? 'koblet' : (kobling.vurdering?.status ?? 'ikke_vurdert')
}

export interface Maling {
  /** Stoffene i registeret. `maal` er `null` for en side som er uendret eller ikke kunne leses: tallene fra før står. */
  stoffer: Registerstoff[]
  /** Sidene som ble lest fordi de var nye eller endret. */
  lest: number
  /** Sidene som ikke kunne leses; de beholder tallene fra før og prøves neste gang. */
  feilet: number
}

/**
 * Formatet på tallene. Økes når {@link maalSide} regner annerledes eller får
 * et nytt tall, så alle sidene måles på nytt én gang.
 */
export const MAALFORMAT = 1

/** Versjonen som lagres med tallene: formatet og versjonen av siden. */
const maalversjon = (sideversjon: string) => `${MAALFORMAT}:${sideversjon}`

/**
 * Versjonen av hver publiserte side, etter nøkkelen. Tom når den ikke kan
 * leses (funksjonen mangler, eller databasen svarer ikke); da leses alle
 * sidene, som før.
 */
async function sideversjoner(klient: SupabaseClient): Promise<Map<string, string>> {
  try {
    const { data, error } = await klient.rpc('les_stoffsideversjoner', { sidetilstand: 'publisert' })
    if (error || !Array.isArray(data)) return new Map()
    return new Map((data as { slug?: unknown; versjon?: unknown }[]).flatMap((r) => (typeof r.slug === 'string' && typeof r.versjon === 'string' ? [[r.slug, r.versjon] as const] : [])))
  } catch {
    return new Map()
  }
}

/**
 * De aktive stoffene i registeret, med tallene for den publiserte siden hver
 * har. `forrige` er tallene køen har fra før, etter nøkkelen: en side med
 * samme versjon som da leses ikke.
 */
export async function malRegisteret(klient: SupabaseClient, kl: string, forrige: Readonly<Record<string, Sidemaal | null | undefined>> = {}): Promise<Maling> {
  const database = await lagRegisterlager(klient).les('publisert')
  const register = byggStoffregister(database.sider, undefined, database.struktur)
  const harSide = new Set(database.sider.map((s) => s.slug))
  const versjoner = await sideversjoner(klient)
  const leser = lagFaginnholdsleser(klient)
  const ut: Registerstoff[] = []
  let lest = 0
  let feilet = 0
  for (const s of register.stoffer) {
    const versjon = versjoner.has(s.slug) ? maalversjon(versjoner.get(s.slug)!) : undefined
    const fra = forrige[s.slug]
    let maal: Sidemaal | null = null
    if (!harSide.has(s.slug)) maal = maalSide(null, kl)
    else if (!versjon || !fra?.side || fra.versjon !== versjon) {
      try {
        const data = await leser.lesStoffside(s.slug, 'publisert')
        maal = { ...maalSide(data.infoside ? byggSidemodell(data) : null, kl), ...(versjon ? { versjon } : {}) }
        lest += 1
      } catch {
        feilet += 1
      }
    }
    ut.push({ stoff: s.slug, navn: s.navn, aktiv: true, maal })
  }
  return { stoffer: ut.sort((a, b) => a.stoff.localeCompare(b.stoff)), lest, feilet }
}
