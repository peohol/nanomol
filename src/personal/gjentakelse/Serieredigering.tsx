/**
 * Vanlig redigering av en gjentakende status (#752, docs/personal-aktiviteter.md
 * §9.4): når en forekomst endres eller slettes direkte i kalenderen (statusen,
 * klokkeslettet, merknaden, «Gjenta»-feltet eller Slett), spørres brukeren én
 * gang om omfanget, som i vanlige kalendere: «Bare denne», «Denne og alle
 * fremtidige» eller «Hele serien», der det er lov (`statusomfang`). Ingenting
 * lagres før omfanget er valgt, og Avbryt endrer ingenting.
 *
 * - «Bare denne» er en vanlig endring av cellen (`useCelleendring`), som
 *   løsriver forekomsten på serveren; den lagres bare når cellen fortsatt er
 *   slik den var da brukeren endret den.
 * - De andre er en seriekommando (`endreFra`, `useSerieoperasjon`) med bare
 *   feltene som er endret, mot revisjonen serien hadde da valget ble vist;
 *   konfliktene vises før noe lagres, og alt kan angres i kalenderen.
 *
 * Valget står over kalenderen, ikke i boblen, så det blir stående når boblen
 * lukkes (en merknad lagres når boblen lukkes). Forespørselen er bare data og
 * tas vare på ved en oppdatering av appen (`useBevart`). Uten funksjonen
 * `personal-gjentakelser`, eller utenfor kalenderen, gjelder ingenting av dette
 * (`gjelder` er usann) og redigeringen er som før.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Endringsomfang } from '@delt/personal/aktiviteter'
import { addDays, formatDateNo, formatTime } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { entryAt, rulesForDate } from '@delt/personal/rules'
import { endreFra, forsteForekomst, heleFra, kanGjentas, nySerie, statusomfang, type Serieendring, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { useBevart } from '../../oppdatering/Bevaring'
import { useKalender } from '../kalender/Kalenderdata'
import { useCelleendring } from '../kalender/redigering'
import { useSerieoperasjon } from './serieoperasjon'
import { Serievalg } from './Serievalg'
import { hentStatusserier } from './statusserieapi'
import { Serieredigeringskontekst, useHarGjentakelser, type Serieforesporsel, type Seriehendelser, type Serieredigering } from './serieredigeringskontekst'

interface Ventende extends Serieforesporsel {
  /** Serien med revisjonen da valget ble vist. */
  serie: Statusserie
  tillatt: Endringsomfang[]
  /** Skiller valgene fra hverandre (det bevarte valget i dialogen). */
  nr: number
}

/** Endringen slik den står i angrelisten og meldingene («Merknad og kl. 08:00–12:00»). */
export function endringstekst(e: Serieendring = {}, statusnavn?: string): string {
  const deler = [
    e.status !== undefined ? (statusnavn ?? 'Status') : null,
    e.merknad !== undefined ? (e.merknad ? 'Merknad' : 'Merknad fjernet') : null,
    e.tid !== undefined ? (e.tid ? `Kl. ${formatTime(e.tid.start)}–${formatTime(e.tid.end)}` : 'Hele dagen') : null,
  ].filter(Boolean)
  return deler.join(' og ')
}

/** Det hvert valg gjør, med datoene, så brukeren ser virkningen før noe lagres. */
export function omfangstekst(v: Pick<Ventende, 'handling' | 'regel'> & { dato: IsoDate; forste: IsoDate }, omfang: Endringsomfang): string {
  const dato = formatDateNo(v.dato)
  const forste = formatDateNo(v.forste)
  if (omfang === 'bare_denne') {
    return v.handling === 'slette' ? `Bare ${dato} slettes. De andre datoene står.` : `Bare ${dato} endres. De andre datoene står.`
  }
  const fra = omfang === 'hele' ? forste : dato
  const tidligere = omfang === 'hele' ? 'Datoer før i dag står som før.' : 'Tidligere datoer står som før.'
  if (v.handling === 'slette') return `${fra} og alle senere datoer slettes. ${tidligere}`
  if (v.regel === null) return `Statusen står ${fra}, og alle senere datoer fjernes. ${tidligere}`
  return `Gjelder ${fra} og alle senere datoer. ${tidligere}`
}

export function SerieredigeringProvider({ children }: { children: ReactNode }) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const har = useHarGjentakelser()
  const celle = useCelleendring()
  const [ventende, settVentende] = useBevart<Ventende | null>(`serieredigering/${fagmiljo}`, null)
  const [henter, settHenter] = useState(false)
  const hendelser = useRef<Seriehendelser>({})
  const op = useSerieoperasjon(`serieredigering/${fagmiljo}`)

  const gjelder = useCallback((e: CalendarEntry) => har && !!e.series && e.date >= today, [har, today])

  const avbryt = useCallback(() => {
    settVentende(null)
    hendelser.current.onAvbryt?.()
    hendelser.current = {}
  }, [settVentende])

  const spor = useCallback(
    (f: Serieforesporsel, h: Seriehendelser = {}) => {
      hendelser.current = h
      settHenter(true)
      hentStatusserier(fagmiljo)
        .then((alle) => {
          const serie = alle.find((s) => s.id === f.entry.series)
          if (!serie) throw new Error('Gjentakelsen finnes ikke lenger. Last kalenderen på nytt.')
          const nyStatus = f.endring?.status
          const tillatt = statusomfang({
            dato: f.entry.date,
            iDag: today,
            forste: forsteForekomst(serie, today) ?? heleFra(serie, today),
            regel: f.regel !== undefined,
            kanGjentas: nyStatus === undefined || kanGjentas(rulesForDate(state, f.entry.date, today), nyStatus),
          })
          if (!tillatt.length) throw new Error('Gjentakelsen kan bare endres fra i dag.')
          settVentende({ ...f, serie, tillatt, nr: Date.now() })
        })
        .catch((e: unknown) => {
          h.onAvbryt?.()
          k.notify(e instanceof Error ? e.message : String(e), 'error')
        })
        .finally(() => settHenter(false))
    },
    [fagmiljo, today, state, k, settVentende],
  )

  /** «Bare denne»: en vanlig endring av cellen, bare når den fortsatt er slik den var. */
  function bareDenne(v: Ventende): string | null {
    const naa = entryAt(state, v.entry.personId, v.entry.date)
    const lik =
      naa &&
      naa.id === v.entry.id &&
      naa.statusId === v.entry.statusId &&
      (naa.note ?? '') === (v.entry.note ?? '') &&
      naa.time?.start === v.entry.time?.start &&
      naa.time?.end === v.entry.time?.end
    if (!lik) return 'Cellen ble endret mens du valgte, så endringen er ikke lagret.'
    if (v.handling === 'slette') return celle.fjern(naa)
    const e = v.endring ?? {}
    if (e.status !== undefined) return celle.settStatus(naa, e.status)
    return celle.endreDetaljer(naa, { ...(e.merknad !== undefined ? { note: e.merknad ?? '' } : {}), ...(e.tid !== undefined ? { time: e.tid } : {}) }, endringstekst(e))
  }

  function velg(v: Ventende, omfang: Endringsomfang) {
    settVentende(null)
    const h = hendelser.current
    hendelser.current = {}
    if (omfang === 'bare_denne') {
      const feil = bareDenne(v)
      if (feil) {
        h.onAvbryt?.()
        k.notify(feil, 'error')
      }
      return
    }
    const fra = omfang === 'hele' ? heleFra(v.serie, today) : v.entry.date
    const fraTekst = formatDateNo(fra)
    const kommando =
      v.handling === 'slette'
        ? { label: 'Gjentakelse slettet', ferdig: `Gjentakelsen er slettet fra og med ${fraTekst}.`, deler: endreFra(v.serie.deler, fra, null) }
        : v.regel === null
          ? { label: 'Gjentakelse avsluttet', ferdig: `Gjentakelsen slutter etter ${fraTekst}.`, deler: endreFra(v.serie.deler, addDays(fra, 1), null) }
          : {
              label: 'Gjentakelse endret',
              ferdig: `Gjentakelsen er endret fra og med ${fraTekst}.`,
              deler: endreFra(v.serie.deler, fra, { ...(v.endring ? { endring: v.endring } : {}), ...(v.regel ? { regel: v.regel } : {}) }),
            }
    void op.utfor({ ...kommando, serie: v.serie, medarbeider: v.serie.medarbeider })
  }

  const gjenta = useCallback(
    (entry: CalendarEntry, regel: Gjentakelse) => {
      const revisjon = k.revisjon(entry)
      void op.utfor({
        label: 'Gjenta status',
        ferdig: 'Gjentakelsen er lagret.',
        serie: null,
        medarbeider: entry.personId,
        deler: nySerie(entry.date, { status: entry.statusId, ...(entry.time ? { tid: entry.time } : {}), ...(entry.note ? { merknad: entry.note } : {}) }, regel),
        kilde: { dato: entry.date, ...(revisjon !== undefined ? { revisjon } : {}) },
      })
    },
    [k, op],
  )

  const verdi = useMemo<Serieredigering>(() => ({ gjelder, spor, gjenta, opptatt: op.opptatt || henter }), [gjelder, spor, gjenta, op.opptatt, henter])

  return (
    <Serieredigeringskontekst.Provider value={verdi}>
      {children}
      {ventende ? (
        <Serievalg
          apen
          navn={`status/${ventende.nr}`}
          handling={ventende.handling}
          dato={ventende.entry.date}
          iDag={today}
          tillatt={ventende.tillatt}
          knapp={ventende.handling === 'slette' ? 'Slett' : 'Lagre'}
          forklar={(o) => omfangstekst({ ...ventende, dato: ventende.entry.date, forste: forsteForekomst(ventende.serie, today) ?? heleFra(ventende.serie, today) }, o)}
          onLukk={avbryt}
          onVelg={(o) => velg(ventende, o)}
        />
      ) : null}
      {op.vindu}
    </Serieredigeringskontekst.Provider>
  )
}
