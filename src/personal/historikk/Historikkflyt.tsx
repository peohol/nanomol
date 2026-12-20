/**
 * Inngangene til endringshistorikken i kalenderen (#957, docs/personal.md
 * §8.7): «Vis historikk» i statusboblen, ved infoknappen fra #955 og også for
 * en tom celle, og «Endringshistorikk» under «Filtre og valg». Begge er bare
 * for lokale administratorer og vaktplanansvarlige; databasen kontrollerer
 * det samme ved hvert kall.
 *
 * Vinduene står her, ett sted, over kalenderen: den samlede oversikten
 * (med endringene av de felles aktivitetene, og historikken for en
 * aktivitet oppå den), historikken for én registrering oppå den, og
 * forhåndsvisningen av en gjenoppretting øverst. Ingenting hentes før et vindu åpnes. Når en
 * gjenoppretting er lagret, lukkes alle, så kalenderen viser resultatet med
 * meldingen og «Angre».
 */
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Personalgrunnlag } from '../grunnlag'
import { KIkon, KIkonknapp } from '../kalender/deler'
import { useKalenderbilde } from '../kalender/Kalenderdata'
import { useKladd } from '../kalender/Kladdlag'
import { useRett } from '../kalender/rett'
import { Endringsoversikt } from './Endringsoversikt'
import { Registreringshistorikk } from './Registreringshistorikk'

export interface Historikkflyt {
  /** Den innloggede kan se historikken og gjenopprette: lokal administrator eller vaktplanansvarlig. */
  tilgang: boolean
  /** Historikken for registreringen medarbeideren har (`oppforing`, når dagen har flere), eller ikke har, på datoen. */
  apne: (medarbeider: string, dato: IsoDate, oppforing?: string) => void
  /** Den samlede endringshistorikken for fagmiljøet. */
  apneOversikt: () => void
}

/** Det som står åpent, tatt vare på over en oppdatering av appen. */
interface Apent {
  oversikt?: boolean
  registrering?: { medarbeider: string; dato: IsoDate; oppforing?: string }
}

const INGEN: Historikkflyt = { tilgang: false, apne: () => {}, apneOversikt: () => {} }
const LUKKET: Apent = {}

const Kontekst = createContext<Historikkflyt>(INGEN)

export const useHistorikk = (): Historikkflyt => useContext(Kontekst)

/** `grunnlag`: grunnlaget for fagmiljøet, som oversikten skriver aktivitetene med. */
export function HistorikkProvider({ grunnlag, children }: { grunnlag: Personalgrunnlag; children: ReactNode }) {
  const { fagmiljo } = useKalenderbilde()
  const { planlegger } = useRett()
  const [apent, settApent] = useBevart<Apent>(`historikk/${fagmiljo}`, LUKKET)
  const apne = useCallback(
    (medarbeider: string, dato: IsoDate, oppforing?: string) => settApent((a) => ({ ...a, registrering: { medarbeider, dato, ...(oppforing ? { oppforing } : {}) } })),
    [settApent],
  )
  const apneOversikt = useCallback(() => settApent({ oversikt: true }), [settApent])
  const verdi = useMemo<Historikkflyt>(() => (planlegger ? { tilgang: true, apne, apneOversikt } : INGEN), [planlegger, apne, apneOversikt])
  const lukkRegistreringen = useCallback(() => settApent(({ registrering: _r, ...resten }) => resten), [settApent])
  const r = apent.registrering
  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {planlegger && apent.oversikt ? <Endringsoversikt grunnlag={grunnlag} onLukk={() => settApent(LUKKET)} onApne={apne} /> : null}
      {planlegger && r ? (
        <Registreringshistorikk
          key={`${r.medarbeider}|${r.dato}|${r.oppforing ?? ''}`}
          medarbeider={r.medarbeider}
          dato={r.dato}
          oppforing={r.oppforing}
          tilbake={apent.oversikt ? lukkRegistreringen : undefined}
          onLukk={lukkRegistreringen}
          onGjenopprettet={() => settApent(LUKKET)}
        />
      ) : null}
    </Kontekst.Provider>
  )
}

/**
 * «Vis historikk» i hodet på statusboblen, ved siden av infoknappen (#955) og også når cellen er tom. En celle i
 * vaktplankladden har ingen historie i den operative kalenderen ennå, og får ingen knapp.
 */
export function Historikkknapp({ personId, dato, entry, onLukk }: { personId: string; dato: IsoDate; entry?: CalendarEntry | undefined; onLukk: () => void }) {
  const h = useHistorikk()
  const kladd = useKladd()
  if (!h.tilgang || (entry && kladd.erKladd(entry))) return null
  return (
    <KIkonknapp
      ikon="history"
      etikett="Vis historikk"
      variant="stille"
      storrelse="liten"
      className="statusboble__historikk"
      aria-haspopup="dialog"
      onClick={() => {
        // Boblen lukkes: historikken står i et eget vindu, og kalenderen viser resultatet etter en gjenoppretting.
        onLukk()
        h.apne(personId, dato, entry?.id)
      }}
    />
  )
}

/** «Endringshistorikk» blant filtrene og valgene i kalenderen. */
export function Endringshistorikkknapp() {
  const h = useHistorikk()
  if (!h.tilgang) return null
  return (
    <button type="button" className="filterpille" aria-haspopup="dialog" onClick={h.apneOversikt}>
      <KIkon navn="history" /> Endringshistorikk
    </button>
  )
}
