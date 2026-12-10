/**
 * Handlingene på en fraværsperiode (#843, docs/personal-aktiviteter.md §14):
 * lagre (ny eller endret), avslutte fra en dag, en annen status i perioden
 * (spørsmålet «Hva vil du gjøre?») og «Fjern unntak». Alt går gjennom de
 * samme kommandoene som andre gjentakelser (`useSerieoperasjon`, konfliktene
 * før lagring, angre) og de vanlige celleendringene (`useCelleendring`), så
 * rettighetene, publiserte vakter og vaktfritaket gjelder som ellers.
 *
 * «Sett statusen og avslutt …» er to steg i angrelisten: først statusen på
 * dagen (et unntak, som «Bare denne»), så slutten på perioden, mot serien
 * slik den ble etter det første steget. «Til stede» er ingen status: den
 * fjerner fraværet den dagen (bare dagen, eller resten av perioden).
 */
import { useId, type ReactNode } from 'react'
import { addDays, diffDays } from '@delt/personal/dates'
import { datospenn, kortDato, setning } from '@delt/personal/forlop'
import { avslutningstekst, avsluttPeriode, endrePeriodeFra, fraIDag, iPerioden, periodedeler, periodensFridager, periodeord, periodetekst, type Fravaersperiode } from '@delt/personal/fravaersperioder'
import { periodensDeler } from '@delt/personal/perioder'
import { rulesForDate } from '@delt/personal/rules'
import { delPaa, SERIEHORISONT_DAGER, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import type { useCelleendring } from '../kalender/redigering'
import type { Serieutfall, useSerieoperasjon } from './serieoperasjon'
import { hentStatusserier, unntaksvalg, type Seriekilde } from './statusserieapi'
import './gjentakelse.css'

/** Perioden en handling gjelder: serien med revisjonen brukeren så, og perioden slik den leses av den. */
export interface Periodegrunnlag {
  serie: Statusserie
  periode: Fravaersperiode
  /** Navnet på statusen («Ferie»). */
  navn: string
  /** Statusen er fravær («planlagt fravær»); ellers en periode med Opplæring, Forskning o.l. (#849). */
  fravaer: boolean
}

/** En annen status (eller «Til stede», `status: null`) på en dag i perioden: valget som venter. */
export interface Periodeforesporsel extends Periodegrunnlag {
  entry: CalendarEntry
  status: { id: string; navn: string } | null
}

export interface Periodehandlinger {
  /**
   * Lagrer en ny periode (`serie: null`) eller en endret. En periode som
   * gjentas, endres fra `fra` (blokken som er åpnet), og det før står (#849).
   */
  lagre: (a: { medarbeider: string; serie: Statusserie | null; periode: Fravaersperiode; navn: string; kilde?: Seriekilde; fra?: IsoDate }) => Promise<Serieutfall>
  /** «Avslutt det planlagte fraværet f.o.m. denne dagen»; på første dag slettes perioden. */
  avslutt: (g: Periodegrunnlag, dato: IsoDate) => Promise<Serieutfall>
  /** Bare denne blokken i en periode som gjentas (#849): dagene fra i dag blir unntak, resten står. */
  fjernBlokk: (g: Periodegrunnlag, blokk: { fra: IsoDate; til: IsoDate }) => Promise<Serieutfall>
  /** En annen status eller «Til stede» i perioden: spør først. */
  velg: (f: Periodeforesporsel) => void
  /** Gir dagen periodens status igjen og knytter den til perioden. Gir årsaken når det ikke går. */
  fjernUnntak: (g: Periodegrunnlag, medarbeider: string, dato: IsoDate) => string | null
}

const sluttTekst = (p: Fravaersperiode, dato: IsoDate, iDag: IsoDate) => setning(`${p.gjentas ? 'Gjentakelsen' : 'Fraværet'} er avsluttet f.o.m. ${kortDato(dato, iDag)}`)

export function usePeriodehandlinger(
  op: ReturnType<typeof useSerieoperasjon>,
  celle: ReturnType<typeof useCelleendring>,
): Periodehandlinger & { vindu: ReactNode } {
  const k = useKalender()
  const { fagmiljo, today } = k
  const [ventende, settVentende] = useBevart<(Periodeforesporsel & { nr: number }) | null>(`periodevalg/${fagmiljo}`, null)

  const lagre: Periodehandlinger['lagre'] = ({ medarbeider, serie, periode, navn, kilde, fra }) => {
    // En periode som står, beholder hver dags tid og merknad (#860 A); en periode som gjentas, endres fra blokken.
    const deler = serie && periode.gjentas && fra ? endrePeriodeFra(serie.deler, fra, periode) : serie && !periode.gjentas ? periodensDeler(serie.deler, periode) : periodedeler(periode)
    const person = k.state.people.find((p) => p.id === medarbeider)
    const fridager = periodensFridager(deler, person, (d) => rulesForDate(k.state, d, today), today, addDays(today, SERIEHORISONT_DAGER))
    return op.utfor({
      label: serie ? `${navn}: perioden endret` : `${navn}: periode lagt inn`,
      ferdig: `${periodetekst(periode, navn, today)} er lagret.`,
      serie,
      medarbeider,
      deler,
      ...(kilde ? { kilde } : {}),
      ...(fridager.length ? { fridager } : {}),
      // Unntakene som står innenfor perioden, står som de er.
      ...(serie ? { unntak: unntaksvalg(serie).filter((u) => delPaa(deler, u.dato)) } : {}),
    })
  }

  const avslutt: Periodehandlinger['avslutt'] = ({ serie, periode, navn }, dato) => {
    const a = avsluttPeriode(serie, periode, dato, today)
    return op.utfor({
      label: a.slettes ? `${navn}: perioden slettet` : `${navn}: perioden avsluttet`,
      ferdig: a.slettes ? `${periodetekst(periode, navn, today)} er slettet.` : sluttTekst(periode, dato, today),
      serie,
      medarbeider: serie.medarbeider,
      deler: a.deler,
      unntak: a.unntak,
    })
  }

  const fjernBlokk: Periodehandlinger['fjernBlokk'] = ({ serie, navn }, blokk) => {
    const fra = fraIDag(blokk.fra, today)
    const dager = Array.from({ length: Math.max(0, diffDays(fra, blokk.til) + 1) }, (_, i) => addDays(fra, i)).filter((d) => iPerioden(serie, d))
    const unntak = [...unntaksvalg(serie).filter((u) => !dager.includes(u.dato)), ...dager.map((dato) => ({ dato, art: 'slettet' as const }))]
    return op.utfor({
      label: `${navn}: perioden ${datospenn(blokk.fra, blokk.til, today)} fjernet`,
      ferdig: setning(`${navn} ${datospenn(blokk.fra, blokk.til, today)} er fjernet. Resten av gjentakelsen står`),
      serie,
      medarbeider: serie.medarbeider,
      deler: serie.deler,
      unntak,
    })
  }

  /** Statusen bare denne dagen: et unntak fra perioden, som «Bare denne». */
  const bareDenne = (f: Periodeforesporsel, ved?: (lagret: boolean) => void): string | null =>
    f.status ? celle.endre(f.entry, { status: f.status.id }, f.status.navn, ved ? { ved } : undefined) : celle.fjern(f.entry, ved ? { ved } : undefined)

  function utfor(f: Periodeforesporsel, avslutter: boolean) {
    settVentende(null)
    const feil = (e: string | null) => e && k.notify(e, 'error')
    // «Til stede» og avslutt: bare slutten, dagen er da uten fravær.
    if (avslutter && !f.status) return void avslutt(f, f.entry.date)
    if (!avslutter) return feil(bareDenne(f))
    // Statusen først, så slutten mot serien slik den ble (unntaket ga den en ny revisjon).
    feil(
      bareDenne(f, (lagret) => {
        if (!lagret) return
        hentStatusserier(fagmiljo)
          .then((alle) => {
            const serie = alle.find((s) => s.id === f.serie.id)
            if (serie) return avslutt({ ...f, serie }, f.entry.date)
          })
          .catch((e: unknown) => k.notify(e instanceof Error ? e.message : String(e), 'error'))
      }),
    )
  }

  const fjernUnntak: Periodehandlinger['fjernUnntak'] = ({ serie, periode, navn }, medarbeider, dato) =>
    celle.knytt(medarbeider, dato, periode, serie.id, `${navn}: unntak fjernet`)

  return {
    lagre,
    avslutt,
    fjernBlokk,
    velg: (f) => settVentende({ ...f, nr: Date.now() }),
    fjernUnntak,
    vindu: ventende ? <Periodevalg f={ventende} iDag={today} onLukk={() => settVentende(null)} onVelg={(avslutter) => utfor(ventende, avslutter)} /> : null,
  }
}

/**
 * Spørsmålet når en dag i perioden får en annen status eller «Til stede»
 * (#843): «Avbryt», bare denne dagen, eller statusen og slutt på perioden fra
 * dagen, med datoene.
 */
function Periodevalg({ f, iDag, onLukk, onVelg }: { f: Periodeforesporsel; iDag: IsoDate; onLukk: () => void; onVelg: (avslutter: boolean) => void }) {
  const id = useId()
  const dag = f.entry.date
  const hva = f.status ? 'Sett statusen' : 'Til stede'
  const ord = periodeord(f.fravaer)
  const bare = setning(f.status ? `${f.status.navn} ${kortDato(dag, iDag)}` : `Ingen ${f.fravaer ? 'fravær' : f.navn.toLowerCase()} ${kortDato(dag, iDag)}`)
  return (
    <Modallag
      apen
      tittel={ord.tittel}
      ikon="kalender"
      onLukk={onLukk}
      autofokus="[data-autofocus]"
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
        </div>
      }
    >
      <p id={id}>
        Dagen inngår i {ord.inngaar} ({periodetekst(f.periode, f.navn, iDag)}). Hva vil du gjøre?
      </p>
      <div className="periodevalg" role="group" aria-labelledby={id}>
        <button type="button" className="periodevalg__valg" data-autofocus="" onClick={() => onVelg(false)}>
          <strong>{hva} bare denne dagen</strong>
          <span>
            {bare}
            {' Resten av perioden står.'}
          </span>
        </button>
        <button type="button" className="periodevalg__valg" onClick={() => onVelg(true)}>
          <strong>{hva} og avslutt {ord.avslutt} f.o.m. denne dagen</strong>
          <span>
            {f.status ? `${bare} ` : ''}
            {avslutningstekst(f.periode, f.navn, dag, iDag)}
          </span>
        </button>
      </div>
    </Modallag>
  )
}
