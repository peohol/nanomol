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
 * Én forespørsel behandles om gangen. Flere endringer av den samme
 * forekomsten før omfanget er valgt (en merknad lagres når feltet forlates, og
 * så klikkes en status eller «Gjenta»), blir ett valg med alle feltene
 * (`slaSammen`); en sletting eller en annen celle venter på tur til den
 * forrige er avgjort (lagret og hentet, avbrutt eller feilet, også i
 * konfliktdialogen), og gjelder forekomsten slik den står da. Med bare «Bare
 * denne» mulig (en vakt) spørres det ikke. Seriekommandoen bygges av
 * `serieendringFra`, med unntakene uttrykkelig.
 *
 * Valget står over kalenderen, ikke i boblen, så det blir stående når boblen
 * lukkes (en merknad lagres når boblen lukkes). Forespørselen er bare data og
 * tas vare på ved en oppdatering av appen (`useBevart`). Uten funksjonen
 * `personal-gjentakelser`, eller utenfor kalenderen, gjelder ingenting av dette
 * (`gjelder` er usann) og redigeringen er som før.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Endringsomfang } from '@delt/personal/aktiviteter'
import { diffDays, formatDateNo, formatTime } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { setning } from '@delt/personal/forlop'
import { periodedeler, periodeFraRegel, periodetekst, somPeriode } from '@delt/personal/fravaersperioder'
import { entryAt, rulesForDate, statusIndex } from '@delt/personal/rules'
import { flytteomfang, forskyvSerie, forsteForekomst, heleFra, kanGjentas, nySerie, serieendringFra, statusomfang, type Serieendring, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { useBevart } from '../../oppdatering/Bevaring'
import { useKalender } from '../kalender/Kalenderdata'
import { useCelleendring } from '../kalender/redigering'
import { useSerieoperasjon } from './serieoperasjon'
import { usePeriodehandlinger } from './periodehandlinger'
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

/** «3 dager senere», «1 dag tidligere». */
const forskyvning = (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'dag' : 'dager'} ${n > 0 ? 'senere' : 'tidligere'}`

/** Det hvert valg gjør, med datoene, så brukeren ser virkningen før noe lagres. */
export function omfangstekst(v: Pick<Ventende, 'handling' | 'regel' | 'endring' | 'til'> & { dato: IsoDate; forste: IsoDate }, omfang: Endringsomfang): string {
  const dato = formatDateNo(v.dato)
  const forste = formatDateNo(v.forste)
  if (omfang === 'bare_denne') {
    if (v.handling === 'flytte' && v.til) return `Bare ${dato} flyttes, til ${formatDateNo(v.til)}. De andre datoene står.`
    return v.handling === 'slette' ? `Bare ${dato} slettes. De andre datoene står.` : `Bare ${dato} endres. De andre datoene står.`
  }
  const fra = omfang === 'hele' ? forste : dato
  const tidligere = omfang === 'hele' ? 'Datoer før i dag står som før.' : 'Tidligere datoer står som før.'
  if (v.handling === 'slette') return `${fra} og alle senere datoer slettes. ${tidligere}`
  // Alle forekomstene fra datoen flyttes like langt (#945).
  if (v.handling === 'flytte' && v.til) return `${fra} og alle senere datoer flyttes ${forskyvning(diffDays(v.dato, v.til))}. ${tidligere}`
  // «Gjentas ikke»: datoen som står, nevnes, og får feltene som ble endret sammen med valget.
  if (v.regel === null) return `Statusen står ${fra}${v.endring ? ' med endringen' : ''}, og alle senere datoer fjernes. ${tidligere}`
  return `Gjelder ${fra} og alle senere datoer. ${tidligere}`
}

/** Den første datoen serien faktisk har fra i dag: der «Hele serien» begynner, i teksten og i kommandoen. */
const forsteDato = (s: Statusserie, iDag: IsoDate): IsoDate => forsteForekomst(s, iDag) ?? heleFra(s, iDag)

/**
 * To endringer av den samme forekomsten før omfanget er valgt (en merknad lagres når feltet forlates, og
 * så klikkes en annen status eller «Gjenta»), som én: de senere feltene vinner, ingen går tapt. En sletting
 * slås ikke sammen med noe; den venter på tur.
 */
export function slaSammen(a: Serieforesporsel, b: Serieforesporsel): Serieforesporsel | null {
  if (a.handling !== 'endre' || b.handling !== 'endre' || a.entry.personId !== b.entry.personId || a.entry.date !== b.entry.date) return null
  const endring = { ...a.endring, ...b.endring }
  const regel = b.regel !== undefined ? b.regel : a.regel
  return { entry: a.entry, handling: 'endre', ...(Object.keys(endring).length ? { endring } : {}), ...(regel !== undefined ? { regel } : {}) }
}

/** En forespørsel med det den som spurte, vil vite om utfallet. */
interface Jobb {
  f: Serieforesporsel
  avbrutt: (() => void)[]
  /** En flytting av en dag i en periode, ikke en forekomst i en vanlig gjentakelse: slik den gjøres uten omfang. */
  ellers?: () => void
  /** Omfanget er valgt, og endringen lagres: det som kommer nå, venter på tur. */
  valgt?: boolean
}

export function SerieredigeringProvider({ children }: { children: ReactNode }) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const har = useHarGjentakelser()
  const celle = useCelleendring()
  const [ventende, settVentende] = useBevart<Ventende | null>(`serieredigering/${fagmiljo}`, null)
  const [henter, settHenter] = useState(false)
  // Forespørselen som hentes eller vises, og de som venter på tur: én om gangen, så ingen erstatter en annen.
  const aktiv = useRef<Jobb | null>(null)
  const ko = useRef<Jobb[]>([])
  const [tur, settTur] = useState(0)
  const op = useSerieoperasjon(`serieredigering/${fagmiljo}`)
  const periode = usePeriodehandlinger(op, celle)

  const gjelder = useCallback((e: CalendarEntry) => har && !!e.series && e.date >= today, [har, today])

  const omfang = useCallback(
    (f: Serieforesporsel, serie: Statusserie): Endringsomfang[] => {
      // En flytting: bare der serien kan flyttes like langt, og til en dato før i dag bare denne (#945).
      if (f.handling === 'flytte') return f.til ? flytteomfang(serie, { dato: f.entry.date, til: f.til, iDag: today }) : []
      const nyStatus = f.endring?.status
      return statusomfang({
        dato: f.entry.date,
        iDag: today,
        forste: forsteDato(serie, today),
        regel: f.regel !== undefined,
        kanGjentas: nyStatus === undefined || kanGjentas(rulesForDate(state, f.entry.date, today), nyStatus),
      })
    },
    [today, state],
  )

  /** Den aktive er ferdig (valgt, avbrutt eller feilet): den neste tas når kalenderen har tegnet endringen. */
  const ferdig = useCallback(() => {
    aktiv.current = null
    settTur((t) => t + 1)
  }, [])

  const vis = useCallback(
    (j: Jobb) => {
      aktiv.current = j
      settHenter(true)
      hentStatusserier(fagmiljo)
        .then((alle) => {
          if (aktiv.current !== j) return
          const serie = alle.find((s) => s.id === j.f.entry.series)
          if (!serie) throw new Error('Gjentakelsen finnes ikke lenger. Last kalenderen på nytt.')
          // En dag i en periode flyttes alene som før; omfanget gjelder bare en vanlig gjentakelse (#945).
          if (j.f.handling === 'flytte' && j.ellers && somPeriode(serie, rulesForDate(state, j.f.entry.date, today), j.f.entry.date)) {
            j.ellers()
            return ferdig()
          }
          // `j.f` kan ha fått flere felt mens serien ble hentet.
          const tillatt = omfang(j.f, serie)
          if (!tillatt.length) throw new Error('Gjentakelsen kan bare endres fra i dag.')
          const v: Ventende = { ...j.f, serie, tillatt, nr: Date.now() }
          // Bare én dato er mulig (en ny status som ikke kan gjentas): ingen spørsmål, som for en enkeltstatus.
          if (tillatt.length === 1 && tillatt[0] === 'bare_denne') return sisteVelg.current(v, 'bare_denne')
          settVentende(v)
        })
        .catch((e: unknown) => {
          for (const a of j.avbrutt) a()
          k.notify(e instanceof Error ? e.message : String(e), 'error')
          if (aktiv.current === j) ferdig()
        })
        .finally(() => settHenter(false))
    },
    [fagmiljo, omfang, k, settVentende, ferdig, state, today],
  )

  const spor = useCallback(
    (f: Serieforesporsel, h: Seriehendelser = {}) => {
      const j: Jobb = { f, avbrutt: h.onAvbryt ? [h.onAvbryt] : [], ...(h.ellers ? { ellers: h.ellers } : {}) }
      const a = aktiv.current
      const samlet = a && !a.valgt ? slaSammen(a.f, f) : null
      if (a && samlet) {
        a.f = samlet
        a.avbrutt.push(...j.avbrutt)
        // Vises valget alt, får det de nye feltene (og valgene de gir).
        settVentende((v) => (v ? { ...v, ...samlet, tillatt: omfang(samlet, v.serie) } : v))
        return
      }
      if (a || ko.current.length) {
        ko.current.push(j)
        return
      }
      vis(j)
    },
    [omfang, vis, settVentende],
  )

  /** Den neste som venter: forekomsten slik den står nå, og uten serie (løsrevet av den forrige) en vanlig endring. */
  useEffect(() => {
    if (aktiv.current || ventende) return
    const j = ko.current.shift()
    if (!j) return
    const naa = entryAt(state, j.f.entry.personId, j.f.entry.date)
    if (naa && gjelder(naa)) return vis({ ...j, f: { ...j.f, entry: naa } })
    const feil = !naa ? null : j.f.handling === 'slette' ? celle.fjern(naa) : j.f.handling === 'flytte' ? (j.f.til ? celle.flytt(naa, j.f.til) : null) : direkte(naa, j.f)
    if (feil) {
      for (const a of j.avbrutt) a()
      k.notify(feil, 'error')
    }
    settTur((t) => t + 1)
  }, [tur]) // eslint-disable-line react-hooks/exhaustive-deps

  /** En endring av en celle som ikke (lenger) er en forekomst: feltene, eller en ny gjentakelse. */
  function direkte(e: CalendarEntry, f: Serieforesporsel): string | null {
    const feil = f.endring ? celle.endre(e, f.endring, endringstekst(f.endring)) : null
    if (!feil && f.regel) gjenta(e, f.regel)
    return feil
  }

  const avbryt = useCallback(() => {
    const j = aktiv.current
    settVentende(null)
    for (const a of j?.avbrutt ?? []) a()
    ferdig()
  }, [settVentende, ferdig])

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
    if (v.handling === 'flytte') return v.til ? celle.flytt(naa, v.til) : null
    return celle.endre(naa, v.endring ?? {}, endringstekst(v.endring))
  }

  function velg(v: Ventende, valgt: Endringsomfang) {
    settVentende(null)
    const j = aktiv.current
    if (j) j.valgt = true
    const avbrutt = () => {
      for (const a of j?.avbrutt ?? []) a()
    }
    if (valgt === 'bare_denne') {
      const feil = bareDenne(v)
      if (feil) {
        avbrutt()
        k.notify(feil, 'error')
      }
      return ferdig()
    }
    if (v.handling === 'flytte') return flyttSerien(v, valgt, avbrutt)
    const e = serieendringFra(v.serie, { omfang: valgt, dato: v.entry.date, iDag: today, handling: v.handling, ...(v.endring ? { endring: v.endring } : {}), ...(v.regel !== undefined ? { regel: v.regel } : {}) })
    const fraTekst = formatDateNo(e.fra)
    const [label, melding] =
      v.handling === 'slette'
        ? ['Gjentakelse slettet', `Gjentakelsen er slettet fra og med ${fraTekst}.`]
        : v.regel === null
          ? ['Gjentakelse avsluttet', `Gjentakelsen slutter etter ${fraTekst}.`]
          : ['Gjentakelse endret', `Gjentakelsen er endret fra og med ${fraTekst}.`]
    // Den neste som venter, tas først når denne er avgjort: lagret og hentet, eller avbrutt eller feilet
    // (også i konfliktdialogen). Ble den ikke lagret, viser feltene igjen det som står.
    void op.utfor({ label, ferdig: melding, serie: v.serie, medarbeider: v.serie.medarbeider, deler: e.deler, unntak: e.unntak }).then((utfall) => {
      if (utfall !== 'lagret') avbrutt()
      ferdig()
    })
  }

  /** «Denne og alle fremtidige» eller «Hele serien» flyttet like langt som forekomsten (#945). */
  function flyttSerien(v: Ventende, valgt: Exclude<Endringsomfang, 'bare_denne'>, avbrutt: () => void) {
    const e = v.til ? forskyvSerie(v.serie, { omfang: valgt, dato: v.entry.date, til: v.til, iDag: today }) : null
    if (!e) {
      avbrutt()
      k.notify('Gjentakelsen kan ikke flyttes slik. Flytt bare denne datoen.', 'error')
      return ferdig()
    }
    void op
      .utfor({
        label: 'Gjentakelse flyttet',
        ferdig: `Gjentakelsen er flyttet ${forskyvning(e.dager)} fra og med ${formatDateNo(e.fra)}.`,
        serie: v.serie,
        medarbeider: v.serie.medarbeider,
        deler: e.deler,
        unntak: e.unntak,
      })
      .then((utfall) => {
        if (utfall !== 'lagret') avbrutt()
        ferdig()
      })
  }

  // Det siste valget, med kalenderen slik den står nå (brukt etter at serien er hentet).
  const sisteVelg = useRef(velg)
  sisteVelg.current = velg

  /** Venter en endring av cellen på omfanget eller på tur? Da går også en status som ikke kan gjentas, i køen. */
  const venter = useCallback(
    (e: CalendarEntry) => [aktiv.current, ...ko.current].some((j) => j && j.f.entry.personId === e.personId && j.f.entry.date === e.date),
    [],
  )

  const gjenta = useCallback(
    (entry: CalendarEntry, regel: Gjentakelse) => {
      const revisjon = k.revisjon(entry)
      const innhold = { status: entry.statusId, ...(entry.time ? { tid: entry.time } : {}), ...(entry.note ? { merknad: entry.note } : {}) }
      const kilde = { dato: entry.date, ...(revisjon !== undefined ? { revisjon } : {}) }
      // Fravær hver dag (eller alle arbeidsdagene der periodene går over fridagene) blir en periode, med beskjed (#843).
      const rules = rulesForDate(state, entry.date, today)
      const periode = periodeFraRegel(rules, entry.date, innhold, regel)
      if (periode) {
        const navn = statusIndex(rules).get(entry.statusId)?.name ?? 'Fravær'
        void op.utfor({
          label: `${navn}: periode lagt inn`,
          ferdig: `Statusen gjentas ${regel.frekvens === 'dag' ? 'hver dag' : 'alle arbeidsdager'} og er gjort om automatisk til en periode: ${setning(periodetekst(periode, navn, today))}`,
          serie: null,
          medarbeider: entry.personId,
          deler: periodedeler(periode),
          kilde,
        })
        return
      }
      void op.utfor({ label: 'Gjenta status', ferdig: 'Gjentakelsen er lagret.', serie: null, medarbeider: entry.personId, deler: nySerie(entry.date, innhold, regel), kilde })
    },
    [k, op, state, today],
  )

  // Periodehandlingene lages på nytt ved hver tegning; konteksten følger dem bare når funksjonen finnes.
  const { vindu: periodevindu, ...periodehandlinger } = periode
  const verdi = useMemo<Serieredigering>(
    () => ({ gjelder, spor, gjenta, venter, periode: har ? periodehandlinger : null, opptatt: op.opptatt || henter }),
    [gjelder, spor, gjenta, venter, har, periode, op.opptatt, henter], // eslint-disable-line react-hooks/exhaustive-deps
  )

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
          knapp={ventende.handling === 'slette' ? 'Slett' : ventende.handling === 'flytte' ? 'Flytt' : 'Lagre'}
          forklar={(o) => omfangstekst({ ...ventende, dato: ventende.entry.date, forste: forsteDato(ventende.serie, today) }, o)}
          onLukk={avbryt}
          onVelg={(o) => velg(ventende, o)}
        />
      ) : null}
      {periodevindu}
      {op.vindu}
    </Serieredigeringskontekst.Provider>
  )
}
