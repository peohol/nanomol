/**
 * Gjentakelsen i statusboblen (#701, A2, docs/personal-aktiviteter.md §2.3 og
 * §9.3–9.4): «Gjenta …» for en status uten bemanning, og for en forekomst
 * regelen med «Endre» og «Stopp». En direkte endring i boblen gjelder bare
 * denne forekomsten (den løsrives på serveren); «Endre» gjelder regelen for
 * denne og alle fremtidige eller hele serien, og «Stopp» det brukeren velger.
 * Ingen serieendring rører en dato før i dag. Datoene serien ikke kan få,
 * vises før noe lagres, og lagres bare uten dem når brukeren sier ja.
 *
 * Vises bare med funksjonen `personal-gjentakelser` i fagmiljøet; serveren
 * avgjør alt på nytt.
 */
import { useEffect, useId, useState } from 'react'
import { useBevart } from '../../oppdatering/Bevaring'
import { addMonths, endOfMonth, formatDateNo } from '@delt/personal/dates'
import { beskrivGjentakelse, type Gjentakelse } from '@delt/personal/gjentakelse'
import { rulesForDate } from '@delt/personal/rules'
import { kanGjentas, type Seriekonflikt, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { Modallag } from '../../components/Modallag'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { Gjentadialog } from './Gjentavalg'
import { Serievalg, type Serieomfang } from './Serievalg'
import { endreStatusserie, hentStatusserier, lagreStatusserie, Seriekonflikter, type Serieinnhold } from './statusserieapi'
import './gjentakelse.css'

export const GJENTAKELSESFUNKSJON = 'personal-gjentakelser'

/** Så mange konflikter som listes; resten telles. */
const VIST_KONFLIKTER = 8

/** Har den innloggede gjentakelsene i kalenderens fagmiljø? */
export function useHarGjentakelser(): boolean {
  const { fagmiljo } = useKalender()
  return harFunksjon(useRettigheter(), GJENTAKELSESFUNKSJON, fagmiljo)
}

/** Et kall som kan gjentas med datoene valgt bort: en ny serie, eller en endring (`regel` null: stopp) fra en dato. */
type Operasjon = { t: 'ny'; regel: Gjentakelse } | { t: 'endre'; fra: IsoDate; regel: Gjentakelse | null }

/** Hvor brukeren er; bare data, så det tas vare på ved en oppdatering av appen (`useBevart`). */
type Steg =
  | { t: 'hvile' }
  | { t: 'ny' }
  | { t: 'omfang'; handling: 'endre' | 'slette' }
  | { t: 'regel'; fra: IsoDate }
  | { t: 'konflikter'; konflikter: readonly Seriekonflikt[]; op: Operasjon }

const FERDIG: Record<'ny' | 'endre' | 'stopp', string> = {
  ny: 'Gjentakelsen er lagret.',
  endre: 'Gjentakelsen er endret.',
  stopp: 'Gjentakelsen er stoppet.',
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
  const [opptatt, settOpptatt] = useState(false)

  // Serien forekomsten hører til, med regelen og revisjonen.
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

  const innhold = (s: Statusserie, regel: Gjentakelse): Serieinnhold => ({
    status: s.status,
    regel,
    ...(s.tid ? { tid: s.tid } : {}),
    ...(s.merknad ? { merknad: s.merknad } : {}),
  })
  /** Den første datoen «Hele serien» kan gjelde fra: starten, eller i dag. */
  const heleFra = (s: Statusserie) => (s.start > today ? s.start : today)

  function kall(op: Operasjon, utelat: IsoDate[]): Promise<unknown> {
    if (op.t === 'ny') {
      const ny = { status: entry.statusId, regel: op.regel, ...(entry.time ? { tid: entry.time } : {}), ...(entry.note ? { merknad: entry.note } : {}) }
      return lagreStatusserie(fagmiljo, entry.personId, entry.date, ny, utelat)
    }
    if (!serie) return Promise.reject(new Error('Gjentakelsen er ikke hentet ennå. Prøv igjen.'))
    return endreStatusserie(fagmiljo, serie, op.fra, op.regel ? innhold(serie, op.regel) : null, utelat)
  }

  /** Kjører kallet; konfliktene vises før noe lagres, og kallet gjentas uten dem når brukeren sier ja. */
  async function utfor(op: Operasjon, utelat: IsoDate[] = []) {
    settOpptatt(true)
    try {
      await kall(op, utelat)
      settSteg({ t: 'hvile' })
      const ferdig = FERDIG[op.t === 'ny' ? 'ny' : op.regel ? 'endre' : 'stopp']
      k.notify(utelat.length ? `${ferdig} De opptatte datoene er hoppet over.` : ferdig, 'success')
      void k.hentPaNytt(entry.date, endOfMonth(addMonths(entry.date, 2)))
      onLukk()
    } catch (e) {
      if (e instanceof Seriekonflikter) settSteg({ t: 'konflikter', konflikter: e.konflikter, op })
      else {
        settSteg({ t: 'hvile' })
        k.notify(e instanceof Error ? e.message : String(e), 'error')
      }
    } finally {
      settOpptatt(false)
    }
  }

  function velgOmfang(handling: 'endre' | 'slette', omfang: Serieomfang) {
    if (!serie) return
    if (omfang === 'bare_denne') {
      settSteg({ t: 'hvile' })
      if (!fjernDenne()) onLukk()
      return
    }
    const fra = omfang === 'hele' ? heleFra(serie) : entry.date
    if (handling === 'endre') settSteg({ t: 'regel', fra })
    else void utfor({ t: 'endre', fra, regel: null })
  }

  return (
    <div className="statusboble__gjentakelse">
      {entry.series ? (
        <>
          <p className="statusboble__gjentas">
            <KIkon navn="gjenta" />
            <span>{serie ? beskrivGjentakelse(serie.start, serie.regel) : 'Gjentas'}</span>
          </p>
          <div className="statusboble__knapper">
            <Knapp variant="subtle" disabled={!serie || opptatt} onClick={() => settSteg({ t: 'omfang', handling: 'endre' })}>
              Endre gjentakelsen
            </Knapp>
            <Knapp variant="subtle" disabled={!serie || opptatt} onClick={() => settSteg({ t: 'omfang', handling: 'slette' })}>
              Stopp
            </Knapp>
          </div>
        </>
      ) : (
        <Knapp variant="subtle" ikon="gjenta" disabled={opptatt} onClick={() => settSteg({ t: 'ny' })}>
          Gjenta …
        </Knapp>
      )}

      <Gjentadialog
        apen={steg.t === 'ny'}
        navn={`ny/${navn}`}
        start={entry.date}
        regel={null}
        onLukk={() => settSteg({ t: 'hvile' })}
        onLagre={(regel) => void utfor({ t: 'ny', regel })}
      />
      {serie ? (
        <>
          <Serievalg
            apen={steg.t === 'omfang'}
            navn={navn}
            handling={steg.t === 'omfang' ? steg.handling : 'endre'}
            dato={entry.date}
            iDag={today}
            tillatt={
              steg.t === 'omfang' && steg.handling === 'slette'
                ? ['bare_denne', 'fremtidige', 'hele']
                : entry.date === heleFra(serie)
                  ? ['hele']
                  : ['fremtidige', 'hele']
            }
            onLukk={() => settSteg({ t: 'hvile' })}
            onVelg={(o) => steg.t === 'omfang' && velgOmfang(steg.handling, o)}
          />
          <Gjentadialog
            apen={steg.t === 'regel'}
            navn={`endre/${navn}`}
            start={steg.t === 'regel' ? steg.fra : entry.date}
            regel={serie.regel}
            onLukk={() => settSteg({ t: 'hvile' })}
            onLagre={(regel) => steg.t === 'regel' && void utfor({ t: 'endre', fra: steg.fra, regel })}
          />
        </>
      ) : null}
      {steg.t === 'konflikter' ? (
        <Konflikter
          konflikter={steg.konflikter}
          opptatt={opptatt}
          onLukk={() => settSteg({ t: 'hvile' })}
          onLagre={() => void utfor(steg.op, steg.konflikter.map((x) => x.dato))}
        />
      ) : null}
    </div>
  )
}

/** Datoene serien ikke kan få, og valget om å lagre uten dem. Ingenting skrives over. */
export function Konflikter({
  konflikter,
  opptatt,
  onLagre,
  onLukk,
}: {
  konflikter: readonly Seriekonflikt[]
  opptatt?: boolean
  onLagre: () => void
  onLukk: () => void
}) {
  const id = useId()
  const viste = konflikter.slice(0, VIST_KONFLIKTER)
  const resten = konflikter.length - viste.length
  return (
    <Modallag
      apen
      tittel="Noen datoer er opptatt"
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={opptatt} onClick={onLagre}>
            Lagre uten disse datoene
          </Knapp>
        </div>
      }
    >
      <p id={id}>
        {konflikter.length === 1 ? 'Denne datoen' : `Disse ${konflikter.length} datoene`} får ikke statusen. Det som står der fra før, endres ikke.
      </p>
      <ul className="gjenta__konflikter" aria-labelledby={id}>
        {viste.map((x) => (
          <li key={x.dato}>
            <strong>{formatDateNo(x.dato)}:</strong> {x.grunn}
          </li>
        ))}
        {resten > 0 ? <li>og {resten === 1 ? 'én dato' : `${resten} datoer`} til</li> : null}
      </ul>
    </Modallag>
  )
}
