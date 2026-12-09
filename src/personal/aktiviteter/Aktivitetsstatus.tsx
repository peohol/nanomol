/**
 * Statusene en felles aktivitet gir dem den gjelder (#828,
 * docs/personal-aktiviteter.md §12), i kalenderen:
 *
 * - En slik status (`CalendarEntry.activity`) endres ikke for seg uten et ja:
 *   før boblen åpnes, spørres det om den skal overstyres med en annen status
 *   (`overstyre`). Med ja er redigeringen som ellers, og den nye statusen
 *   står over aktivitetens.
 * - Sletter den innloggede sin egen status en dag en aktivitet ellers gir
 *   vedkommende en status, spørres det om aktivitetens status skal tilbake
 *   (`slette`). Databasen setter den tilbake.
 *
 * Spørsmålet er et lite lag over kalenderen med Ja og Nei. Uten aktivitetene
 * (funksjonen av, eller utenfor kalenderen) spørres det aldri, og ingenting
 * av dette gjelder.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { entryAt, rulesForDate } from '@delt/personal/rules'
import { kanGjentas } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate, StatusDefinition } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { KIkon, Knapp, StatusIkon } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { useLagring } from '../kalender/redigering'
import { statusdef } from '../kalender/visning'
import { Aktivitetsstatuskontekst, type Aktivitetsstatuser } from './aktivitetsstatuskontekst'
import { useAktivitetsflate } from './kalender/flate'
import { kategoriikon } from './visning'
import './aktivitetsstatus.css'

interface Sporsmal {
  slag: 'overstyre' | 'slette'
  /** «Du» eller medarbeiderens navn. */
  hvem: string
  status: StatusDefinition
  forekomst: Aktivitetsforekomst | null
  ja: () => void
}

/** Aktiviteten med ikon og navn; uten forekomsten (en annens aktivitet) bare «en aktivitet». */
function Aktivitetsnavn({ f }: { f: Aktivitetsforekomst | null }) {
  if (!f) return <>en aktivitet</>
  return (
    <strong className="aktstatus__navn">
      <KIkon navn={kategoriikon(f.kategori)} /> {f.tittel}
    </strong>
  )
}

function Statusnavn({ s }: { s: StatusDefinition }) {
  return (
    <strong className="aktstatus__navn">
      <StatusIkon def={s} /> {s.name}
    </strong>
  )
}

/** Teksten i spørsmålet, med linjeskiftet før selve spørsmålet. */
export function Sporsmalstekst({ s }: { s: Omit<Sporsmal, 'ja'> }) {
  if (s.slag === 'overstyre') {
    return (
      <>
        <p>
          {s.hvem} har allerede status <Statusnavn s={s.status} /> via {s.forekomst ? 'aktiviteten ' : ''}
          <Aktivitetsnavn f={s.forekomst} />.
        </p>
        <p>Ønsker du å overstyre denne med en annen status?</p>
      </>
    )
  }
  return (
    <>
      <p>
        Du er fra tidligere tildelt aktiviteten <Aktivitetsnavn f={s.forekomst} />. Denne gir deg status <Statusnavn s={s.status} />.
      </p>
      <p>Ønsker du å slette din selvopprettede status og gjenopprette aktivitetens status?</p>
    </>
  )
}

/** Spørsmålene i kalenderen; uten aktivitetene gis de tomme valgene videre. */
export function AktivitetsstatusProvider({ children }: { children: ReactNode }) {
  const flate = useAktivitetsflate()
  return flate ? <Tilbyder>{children}</Tilbyder> : <>{children}</>
}

function Tilbyder({ children }: { children: ReactNode }) {
  const flate = useAktivitetsflate()!
  const { state, today, meg, notify } = useKalender()
  const [sporsmal, settSporsmal] = useState<Sporsmal | null>(null)
  // Slettingen etter et ja gjelder kalenderen slik den står da, med den siste lagringen: boblen som spurte, er lukket.
  const { fjern } = useLagring()
  const siste = useRef({ fjern, state })
  useLayoutEffect(() => {
    siste.current = { fjern, state }
  })

  const verdi = useMemo<Aktivitetsstatuser>(() => {
    const kilde = (e: CalendarEntry) => (e.activity ? (flate.paDag(e.date).find((f) => f.id === e.activity) ?? null) : null)
    const def = (dag: IsoDate, status: string) => statusdef(state, rulesForDate(state, dag, today), status)
    /** Aktiviteten som gir den innloggede en status datoen, slik databasen velger den (den første). */
    const gir = (dag: IsoDate) => {
      const regler = rulesForDate(state, dag, today)
      return flate.paDag(dag).find((f) => f.gjelder_meg && f.status && !f.bortvalgt && kanGjentas(regler, f.status)) ?? null
    }
    return {
      kilde,
      overstyre: (e, ja) => {
        const status = e.activity ? def(e.date, e.statusId) : undefined
        if (!status) return false
        const hvem = e.personId === meg ? 'Du' : (state.people.find((p) => p.id === e.personId)?.name ?? 'Medarbeideren')
        settSporsmal({ slag: 'overstyre', hvem, status, forekomst: kilde(e), ja })
        return true
      },
      slette: (e) => {
        if (e.activity || e.personId !== meg || e.date < today) return false
        const f = gir(e.date)
        const status = f?.status ? def(e.date, f.status) : undefined
        if (!f || !status) return false
        const ja = () => {
          const naa = entryAt(siste.current.state, e.personId, e.date)
          if (!naa || naa.activity) return
          const feil = siste.current.fjern(naa)
          if (feil) notify(feil, 'error')
        }
        settSporsmal({ slag: 'slette', hvem: 'Du', status, forekomst: f, ja })
        return true
      },
    }
  }, [flate, state, today, meg, notify])

  const lukk = useCallback(() => settSporsmal(null), [])
  return (
    <Aktivitetsstatuskontekst.Provider value={verdi}>
      {children}
      {sporsmal ? (
        <Modallag
          apen
          tittel={sporsmal.slag === 'overstyre' ? 'Status fra en aktivitet' : 'Gjenopprette aktivitetens status?'}
          ikon="aktiviteter"
          onLukk={lukk}
          autofokus="[data-ja]"
          fot={
            <div className="aktstatus__knapper">
              <Knapp variant="subtle" onClick={lukk}>
                Nei
              </Knapp>
              <Knapp
                variant="primary"
                data-ja=""
                onClick={() => {
                  lukk()
                  sporsmal.ja()
                }}
              >
                Ja
              </Knapp>
            </div>
          }
        >
          <div className="aktstatus__tekst">
            <Sporsmalstekst s={sporsmal} />
          </div>
        </Modallag>
      ) : null}
    </Aktivitetsstatuskontekst.Provider>
  )
}
