/**
 * Veien inn til administrasjonens vinduer fra hovedmenyen (D6). `Administrasjon`
 * eier vinduene og det som bør ses over; hovedmenyen viser valgene etter
 * rettighetene og sender `apneAdminpanel`. Valgene er et grensesnitt, ikke en
 * tilgangskontroll: databasen og Edge-funksjonene kontrollerer selv.
 */
import { harAdministrasjon, kanGiRedaktoransvar, type Rettigheter } from '../../auth/rettigheter'
import { lagSignal } from '../../domain/signal'
import { lagDeltTilstand } from '../../hooks/deltTilstand'
import type { Ikonnavn } from '../ikon/register'
import { antall, kunneIkkeSjekkes, oppfolging, opplisting, type Markering } from '../markor/markering'

/** Hvem et valg er for. */
const SYSTEMARKITEKT = (r: Rettigheter) => r.systemarkitekt
const LOKAL_ADMINISTRATOR = harAdministrasjon

/**
 * Valgene i administrasjonen, i rekkefølgen de står. En lokal administrator
 * får «Brukere» og, med fagmiljøer å administrere, «Redaktører»; resten er
 * bare for systemarkitektene.
 */
export const ADMINVALG = [
  { panel: 'brukere', ikon: 'user', tekst: 'Brukere', for: LOKAL_ADMINISTRATOR },
  { panel: 'redaktorer', ikon: 'edit', tekst: 'Redaktører', for: kanGiRedaktoransvar },
  { panel: 'stillinger', ikon: 'stilling', tekst: 'Stillinger', for: SYSTEMARKITEKT },
  { panel: 'funksjoner', ikon: 'gears', tekst: 'Funksjoner', for: SYSTEMARKITEKT },
  { panel: 'datakilder', ikon: 'reset', tekst: 'Datakilder', for: SYSTEMARKITEKT },
  { panel: 'kurateringer', ikon: 'oppgaver', tekst: 'Kurateringer', for: SYSTEMARKITEKT },
  { panel: 'kildeovervaking', ikon: 'refs', tekst: 'Kildeovervåking', for: SYSTEMARKITEKT },
  { panel: 'verktoysperrer', ikon: 'lock', tekst: 'Kliniske verktøy', for: SYSTEMARKITEKT },
  { panel: 'autoerstatt', ikon: 'keys', tekst: 'Autoerstatt', for: SYSTEMARKITEKT },
] as const satisfies readonly { panel: string; ikon: Ikonnavn; tekst: string; for: (r: Rettigheter) => boolean }[]

export type Adminpanel = (typeof ADMINVALG)[number]['panel']

/** Valgene den innloggede har. Tom for dem uten noe i administrasjonen. */
export function adminvalg(r: Rettigheter) {
  return harAdministrasjon(r) ? ADMINVALG.filter((v) => v.for(r)) : []
}

/** Det som krever oppfølging, som markeringer per valg (`Administrasjon` henter det). */
export type Adminstatus = Partial<Record<Adminpanel, readonly Markering[]>>

const likStatus = (a: Adminstatus, b: Adminstatus) => JSON.stringify(a) === JSON.stringify(b)

export const adminstatus = lagDeltTilstand<Adminstatus>({}, likStatus)

/** Markeringen for datakildene som bør ses over: navnene ved valget, tallet over det. */
export function datakildemarkeringer(navn: readonly string[], feilet: boolean): Markering[] {
  return [
    ...(navn.length > 0
      ? [oppfolging(`${opplisting(navn)} bør ses over`, navn.length === 1 ? `${navn[0]} bør ses over` : `${antall(navn.length, 'datakilde', 'datakilder')} bør ses over`)]
      : []),
    ...(feilet ? [kunneIkkeSjekkes('Datakildene')] : []),
  ]
}

/** Markeringene for de faglige kildesakene, hver for seg, og for en sjekk som feilet. */
export function kildemarkeringer(meldinger: readonly string[], feilet: boolean): Markering[] {
  return [...meldinger.map((m) => oppfolging(m)), ...(feilet ? [kunneIkkeSjekkes('Kildeovervåkingen')] : [])]
}

const panel = lagSignal<Adminpanel>()

/** Åpner et av administrasjonens vinduer. */
export const apneAdminpanel = panel.send

/** Hører etter `apneAdminpanel`. */
export const lyttEtterAdminpanel = panel.lytt
