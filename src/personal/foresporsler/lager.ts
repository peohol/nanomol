/**
 * Vaktforespørslene til den innloggede, delt av alle flatene som viser dem
 * (banneret på forsiden, vinduet, «Min plan», statusboblen og merket på egne
 * vakter): én henting og én dørklokke per fagmiljø, så et svar på én flate
 * eller enhet forsvinner fra alle de andre uten at noen laster siden på nytt
 * (#1242, docs/personal.md §6.7).
 *
 * Dørklokken (`public.personal_foresporselklokker`) har én rad per
 * medarbeider, og radsikkerheten gir bare den innloggede sin egen; den ringer
 * når noe endres i forespørslene hen har sendt eller fått. I tillegg hentes de
 * når fanen blir synlig igjen og jevnlig, så en frist som går ut mens appen
 * står åpen, ikke blir stående.
 *
 * Svarer databasen «Finnes ikke.», er funksjonen slått av (eller tilgangen
 * borte): da vises ingenting, og det sies ingenting om hvorfor.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { klient } from '../../auth/klient'
import { startJevnligSjekk } from '../../hooks/useJevnligSjekk'
import { lagAbonner } from '../../sanntid/dorklokke'
import { FinnesIkke } from '../grunnlag'
import { hentForesporsler } from './api'
import type { Foresporsler } from './modell'

export type Foresporselstilstand =
  | { status: 'laster' }
  | { status: 'klar'; data: Foresporsler }
  /** Funksjonen er av, eller den innloggede har ikke tilgang: ingenting vises. */
  | { status: 'av' }
  | { status: 'feil' }

const abonnerKlokke = lagAbonner(klient, {
  tabell: 'personal_foresporselklokker',
  nokkel: 'fagmiljo_id',
  hendelser: '*',
})

/** Så lenge hentingen og dørklokken står etter at den siste flaten har sluttet å lytte (et sidebytte). */
export const ETTERSLEP_MS = 5000

interface Delt {
  tilstand: Foresporselstilstand
  /** Det som vises: tilstanden uten det som er skjult her. */
  synlig: Foresporselstilstand
  lyttere: Set<() => void>
  /** Forespørslene som er besvart eller trukket her, og ikke skal vises før en ny henting sier noe annet. */
  borte: Set<string>
  nr: number
  stopp: (() => void) | null
  tidtaker: ReturnType<typeof setTimeout> | null
}
const delte = new Map<string, Delt>()
const LASTER: Foresporselstilstand = { status: 'laster' }

function delt(fagmiljo: string): Delt {
  let d = delte.get(fagmiljo)
  if (!d) {
    d = {
      tilstand: LASTER,
      synlig: LASTER,
      lyttere: new Set(),
      borte: new Set(),
      nr: 0,
      stopp: null,
      tidtaker: null,
    }
    delte.set(fagmiljo, d)
  }
  return d
}

function sett(d: Delt, t: Foresporselstilstand): void {
  d.tilstand = t
  d.synlig = synlig(d)
  for (const l of [...d.lyttere]) l()
}

/** Henter forespørslene på nytt; et svar fra en eldre henting enn den siste brukes ikke. */
export function hentPaNytt(fagmiljo: string): Promise<void> {
  const d = delt(fagmiljo)
  const nr = (d.nr += 1)
  return hentForesporsler(fagmiljo).then(
    (data) => {
      if (nr !== d.nr) return
      d.borte.clear()
      sett(d, { status: 'klar', data })
    },
    (e: unknown) => {
      if (nr !== d.nr) return
      // En feil i bakgrunnen lar det som alt vises, stå; bare uten noe å vise sies det fra.
      if (e instanceof FinnesIkke) sett(d, { status: 'av' })
      else if (d.tilstand.status !== 'klar') sett(d, { status: 'feil' })
    },
  )
}

/** Fjerner forespørselen fra alle flatene med en gang (et svar, en trukket forespørsel); en ny henting avgjør. */
export function skjul(fagmiljo: string, id: string): void {
  const d = delt(fagmiljo)
  // En henting som var ute imens, kan ha lest den før svaret: den brukes ikke.
  d.nr += 1
  if (d.borte.has(id)) return
  d.borte.add(id)
  sett(d, d.tilstand)
}

function start(fagmiljo: string, d: Delt): void {
  if (d.tidtaker) clearTimeout(d.tidtaker)
  d.tidtaker = null
  if (d.stopp) return
  const hent = () => void hentPaNytt(fagmiljo)
  const stoppKlokke = abonnerKlokke(fagmiljo, {
    vedRinging: hent,
    // Etter et brudd kan noe være endret uten at klokken ringte.
    vedStatus: (s) => {
      if (s === 'tilkoblet' && d.tilstand.status !== 'laster') hent()
    },
  })
  const stoppSjekk = startJevnligSjekk(hent, 60_000, { minsteavstand: 10_000 })
  d.stopp = () => {
    stoppKlokke()
    stoppSjekk()
  }
}

function lytt(fagmiljo: string, lytter: () => void): () => void {
  const d = delt(fagmiljo)
  d.lyttere.add(lytter)
  start(fagmiljo, d)
  return () => {
    d.lyttere.delete(lytter)
    if (d.lyttere.size) return
    d.tidtaker = setTimeout(() => {
      if (d.lyttere.size) return
      d.stopp?.()
      d.stopp = null
      delte.delete(fagmiljo)
    }, ETTERSLEP_MS)
  }
}

/** Stopper alt med en gang (mellom testene, ved utlogging). */
export function stoppForesporslene(): void {
  for (const d of delte.values()) {
    if (d.tidtaker) clearTimeout(d.tidtaker)
    d.stopp?.()
  }
  delte.clear()
}

const UTEN: Foresporselstilstand = { status: 'av' }

/** Uten det som er skjult her (besvart eller trukket): det som vises. */
function synlig(d: Delt): Foresporselstilstand {
  const t = d.tilstand
  if (t.status !== 'klar' || !d.borte.size) return t
  const med = (f: { id: string }) => !d.borte.has(f.id)
  return {
    status: 'klar',
    data: {
      ...t.data,
      innkommende: t.data.innkommende.filter(med),
      ventende: t.data.ventende.filter(med),
      utgaende: t.data.utgaende.filter(med),
    },
  }
}
/**
 * Forespørslene i fagmiljøet, felles for alle flatene. `null`: ingen
 * (ikke et fagmiljø med funksjonen). Den første som lytter, henter dem og
 * starter dørklokken.
 */
export function useForesporsler(fagmiljo: string | null): Foresporselstilstand {
  const abonner = useCallback((l: () => void) => (fagmiljo ? lytt(fagmiljo, l) : () => {}), [fagmiljo])
  const les = useCallback(() => (fagmiljo ? delt(fagmiljo).synlig : UTEN), [fagmiljo])
  const t = useSyncExternalStore(abonner, les, les)
  // Den første flaten som viser forespørslene, henter dem.
  useEffect(() => {
    if (fagmiljo && delt(fagmiljo).tilstand.status === 'laster' && delt(fagmiljo).nr === 0) void hentPaNytt(fagmiljo)
  }, [fagmiljo])
  return t
}
