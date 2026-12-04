/**
 * Gjentakelsen i statusboblen (#701, A2, docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4): «Gjenta …» for en status uten bemanning, og for en forekomst
 * regelen med «Endre gjentakelsen» og «Stopp». En direkte endring i boblen
 * gjelder bare denne forekomsten (den løsrives på serveren); «Endre
 * gjentakelsen» gjelder statusen, klokkeslettet, merknaden og regelen for
 * denne og alle fremtidige eller hele serien, og «Stopp» det brukeren velger.
 * Ingen serieendring rører en dato før i dag. Datoene serien ikke kan få,
 * vises før noe lagres (`useSerieoperasjon`), og alt kan angres i kalenderen.
 *
 * Vises bare med funksjonen `personal-gjentakelser` i fagmiljøet; serveren
 * avgjør alt på nytt.
 */
import { useEffect, useState } from 'react'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { rulesForDate } from '@delt/personal/rules'
import { beskrivSerie, delenFor, endreFra, heleFra, kanGjentas, nySerie, type Serieinnhold, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate, RuleSet } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { Gjentadialog } from './Gjentavalg'
import { Serieendring } from './Serieendring'
import { useSerieoperasjon } from './serieoperasjon'
import { Serievalg, type Serieomfang } from './Serievalg'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'

export const GJENTAKELSESFUNKSJON = 'personal-gjentakelser'

/** Har den innloggede gjentakelsene i kalenderens fagmiljø? */
export function useHarGjentakelser(): boolean {
  const { fagmiljo } = useKalender()
  return harFunksjon(useRettigheter(), GJENTAKELSESFUNKSJON, fagmiljo)
}

/** Statusene som kan gjentas etter reglene, til valget i «Endre gjentakelsen». */
export const gjentakbareStatuser = (rules: RuleSet) =>
  rules.statuses.filter((s) => kanGjentas(rules, s.id)).map((s) => ({ id: s.id, navn: s.name }))

/** Hvor brukeren er; bare data, så det tas vare på ved en oppdatering av appen (`useBevart`). */
type Steg = { t: 'hvile' } | { t: 'ny' } | { t: 'omfang'; handling: 'endre' | 'slette' } | { t: 'endre'; fra: IsoDate }

/** Kommandoen for en endring fra `fra` («Denne og alle fremtidige» eller «Hele serien»); `ny` null stopper serien. */
export function serieendring(s: Statusserie, fra: IsoDate, ny: { innhold: Serieinnhold; regel: Gjentakelse | null } | null) {
  const stopp = !ny?.regel
  return {
    label: stopp ? 'Stopp gjentakelse' : 'Endre gjentakelse',
    ferdig: stopp ? 'Gjentakelsen er stoppet.' : 'Gjentakelsen er endret.',
    serie: s,
    medarbeider: s.medarbeider,
    deler: endreFra(s.deler, fra, ny?.regel ? { innhold: ny.innhold, regel: ny.regel } : null),
  }
}

export interface StatusgjentakelseProps {
  entry: CalendarEntry
  /** Fjerner bare denne forekomsten i kalenderen (som Slett i boblen); en melding når boblen skal stå. */
  fjernDenne: () => string | null
  onLukk: () => void
}

export function Statusgjentakelse({ entry, fjernDenne, onLukk }: StatusgjentakelseProps) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const navn = `${fagmiljo}/${entry.personId}/${entry.date}`
  const [steg, settSteg] = useBevart<Steg>(`statusgjentakelse/${navn}`, { t: 'hvile' })
  const [serie, settSerie] = useState<Statusserie | null>(null)
  const op = useSerieoperasjon(navn, () => {
    settSteg({ t: 'hvile' })
    onLukk()
  })

  // Serien forekomsten hører til, med delene og revisjonen.
  useEffect(() => {
    if (!entry.series) return settSerie(null)
    let aktiv = true
    hentStatusserier(fagmiljo)
      .then((alle) => aktiv && settSerie(alle.find((s) => s.id === entry.series) ?? null))
      .catch(() => aktiv && settSerie(null))
    return () => {
      aktiv = false
    }
  }, [fagmiljo, entry.series])

  if (entry.date < today) return null
  const kan = kanGjentas(rulesForDate(state, entry.date, today), entry.statusId)
  if (!entry.series && !kan) return null

  function ny(regel: Gjentakelse) {
    settSteg({ t: 'hvile' })
    const innhold = { status: entry.statusId, ...(entry.time ? { tid: entry.time } : {}), ...(entry.note ? { merknad: entry.note } : {}) }
    const revisjon = k.revisjon(entry)
    void op.utfor({
      label: 'Gjenta status',
      ferdig: 'Gjentakelsen er lagret.',
      serie: null,
      medarbeider: entry.personId,
      deler: nySerie(entry.date, innhold, regel),
      kilde: { dato: entry.date, ...(revisjon !== undefined ? { revisjon } : {}) },
    })
  }

  function velgOmfang(handling: 'endre' | 'slette', omfang: Serieomfang) {
    if (!serie) return
    if (omfang === 'bare_denne') {
      settSteg({ t: 'hvile' })
      if (!fjernDenne()) onLukk()
      return
    }
    const fra = omfang === 'hele' ? heleFra(serie, today) : entry.date
    if (handling === 'endre') return settSteg({ t: 'endre', fra })
    settSteg({ t: 'hvile' })
    void op.utfor(serieendring(serie, fra, null))
  }

  const grunn = serie && steg.t === 'endre' ? delenFor(serie.deler, steg.fra) : undefined
  return (
    <div className="statusboble__gjentakelse">
      {entry.series ? (
        <>
          <p className="statusboble__gjentas">
            <KIkon navn="gjenta" />
            <span>{serie ? beskrivSerie(serie, entry.date) : 'Gjentas'}</span>
          </p>
          <div className="statusboble__knapper">
            <Knapp variant="subtle" disabled={!serie || op.opptatt} onClick={() => settSteg({ t: 'omfang', handling: 'endre' })}>
              Endre gjentakelsen
            </Knapp>
            <Knapp variant="subtle" disabled={!serie || op.opptatt} onClick={() => settSteg({ t: 'omfang', handling: 'slette' })}>
              Stopp
            </Knapp>
          </div>
        </>
      ) : (
        <Knapp variant="subtle" ikon="gjenta" disabled={op.opptatt} onClick={() => settSteg({ t: 'ny' })}>
          Gjenta …
        </Knapp>
      )}

      <Gjentadialog apen={steg.t === 'ny'} navn={`ny/${navn}`} start={entry.date} regel={null} onLukk={() => settSteg({ t: 'hvile' })} onLagre={ny} />
      {serie ? (
        <Serievalg
          apen={steg.t === 'omfang'}
          navn={navn}
          handling={steg.t === 'omfang' ? steg.handling : 'endre'}
          dato={entry.date}
          iDag={today}
          tillatt={
            steg.t === 'omfang' && steg.handling === 'slette'
              ? ['bare_denne', 'fremtidige', 'hele']
              : entry.date === heleFra(serie, today)
                ? ['hele']
                : ['fremtidige', 'hele']
          }
          onLukk={() => settSteg({ t: 'hvile' })}
          onVelg={(o) => steg.t === 'omfang' && velgOmfang(steg.handling, o)}
        />
      ) : null}
      {serie && grunn && steg.t === 'endre' ? (
        <Serieendring
          apen
          navn={`endre/${navn}/${steg.fra}`}
          fra={steg.fra}
          innhold={grunn}
          regel={grunn.regel}
          anker={grunn.anker}
          statuser={gjentakbareStatuser(rulesForDate(state, steg.fra, today))}
          opptatt={op.opptatt}
          onLukk={() => settSteg({ t: 'hvile' })}
          onLagre={(x) => void op.utfor(serieendring(serie, steg.fra, x))}
        />
      ) : null}
      {op.vindu}
    </div>
  )
}
