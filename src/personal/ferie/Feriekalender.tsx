/**
 * Ferien i kalenderen (#1044, docs/personal.md §6.6): de godkjente datoene,
 * den innloggedes egne avslag og bekreftelsen før en endring opphever en
 * godkjenning. Står innenfor kalenderens data (`Kalenderramme`) og bare med
 * funksjonen `personal-ferie`; uten den er alt tomt, og ingenting hentes.
 *
 * - **Haken:** en registrering er godkjent når datoen har en godkjenning for
 *   statusen dens (`godkjent`): feriestatusen, eller en annen status leder
 *   godkjenner, som Avspasering (#1236). Godkjenningen gjelder datoen, så en
 *   dag som får statusen på nytt eller kommer til, får ingen hake før leder
 *   har godkjent den.
 * - **Avslaget:** bare medarbeideren selv får sine (databasen gir ikke andres),
 *   og ser dem på datoene ved siden av det dagen ellers har, til hen sletter
 *   dem: markeringen er en personlig beskjed, ikke en status.
 * - **Bekreftelsen:** hver overgang i cellene (`vaktOvergang`: `commit` fra
 *   cellene, flervalget og flyttingen, og Angre og Gjør om) og hver
 *   periodeendring (`bekreftEndring`) som tar den godkjente statusen bort fra
 *   en godkjent dato, spør først «Endre godkjent ferie?» med teksten fra
 *   oppsettet. Databasen opphever godkjenningen og lager saken uansett vei
 *   inn; dialogen er for at den som endrer, vet det.
 *
 * Det hentes på nytt når kalenderen kan være endret (`endringsklokke`, også
 * når dørklokken `feriekalender` ringer fordi en godkjenning eller et avslag
 * er endret uten at registreringene er det).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { addDays } from '@delt/personal/dates'
import { datospenn } from '@delt/personal/forlop'
import { vacationOf } from '@delt/personal/ferie'
import { cellKey, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { FERIEFUNKSJON } from '../../personaltilgang'
import { Knapp } from '../kalender/deler'
import { useKalender, useKalenderbilde } from '../kalender/Kalenderdata'
import { erBortfalt } from './hent'
import { godkjentPaa, hentFeriekalender, slettFerieavslag, type Ferieavslag, type Feriekalender as Kalendertilstand } from './api'
import './feriekalender.css'

/** En godkjent dag en endring tar den godkjente statusen (ferie, avspasering) fra. */
export interface Taptgodkjenning {
  personId: string
  date: IsoDate
  statusId: string
}

export interface Ferietilstand {
  aktiv: boolean
  /** Har leder godkjent registreringen (en godkjenning på datoen for statusen dens)? */
  godkjent: (e: CalendarEntry) => boolean
  /** Den innloggedes eget avslag som gjelder dagen, uansett hva dagen ellers har. */
  avslagPaa: (personId: string, dato: IsoDate) => Ferieavslag | undefined
  slettAvslag: (vedtak: string) => Promise<void>
  /** De godkjente dagene en overgang fra `for` til `etter` tar den godkjente statusen fra. */
  tapte: (celler: readonly { for: readonly CalendarEntry[]; etter: readonly CalendarEntry[] }[]) => Taptgodkjenning[]
  /** Spør «Endre godkjent ferie?» når endringen tar godkjente dager; svarer om den kan lagres. */
  bekreftEndring: (tapte: readonly Taptgodkjenning[]) => Promise<boolean>
}

const INGEN: Ferietilstand = {
  aktiv: false,
  godkjent: () => false,
  avslagPaa: () => undefined,
  slettAvslag: async () => {},
  tapte: () => [],
  bekreftEndring: async () => true,
}

const Kontekst = createContext<Ferietilstand>(INGEN)

export const useFerietilstand = (): Ferietilstand => useContext(Kontekst)

const TOM: Kalendertilstand = { godkjente: new Map(), avslag: [] }

/** Feriestatusen etter oppsettet dagen, eller ingenting. */
const feriestatus = (state: PlannerState, dato: IsoDate, iDag: IsoDate): string | undefined => vacationOf(rulesForDate(state, dato, iDag))?.vacationStatus

export function Feriekalender({ children }: { children: ReactNode }) {
  const k = useKalender()
  const rettigheter = useRettigheter()
  const aktiv = harFunksjon(rettigheter, FERIEFUNKSJON, k.fagmiljo)
  const [data, settData] = useState<Kalendertilstand>(TOM)
  const [sporsmal, settSporsmal] = useState<{ tapte: readonly Taptgodkjenning[]; svar: (ja: boolean) => void } | null>(null)
  const siste = useRef(0)
  const nyttForsok = useRef<ReturnType<typeof setTimeout>>(undefined)

  const hent = useCallback(
    (forsok = 0) => {
      if (!aktiv) return
      clearTimeout(nyttForsok.current)
      const nr = (siste.current += 1)
      // En feil lar det som er hentet, stå (haken og markeringen er tillegg, kalenderen selv sier fra om nettet), og
      // prøves på nytt med økende ventetid, så «Endre godkjent ferie?» ikke uteblir fordi én henting feilet. Uten
      // funksjonen eller tilgangen hjelper ikke et nytt forsøk.
      hentFeriekalender(k.fagmiljo).then(
        (d) => nr === siste.current && settData(d),
        (feil: unknown) => {
          if (nr === siste.current && !erBortfalt(feil))
            nyttForsok.current = setTimeout(() => hent(forsok + 1), Math.min(60_000, 2_000 * 2 ** forsok))
        },
      )
    },
    [aktiv, k.fagmiljo],
  )

  useEffect(() => {
    if (!aktiv) {
      settData(TOM)
      return
    }
    const t = setTimeout(hent, 250)
    return () => {
      clearTimeout(t)
      clearTimeout(nyttForsok.current)
      // En henting som er ute, gjelder ikke lenger: den verken viser noe eller prøver på nytt.
      siste.current += 1
    }
  }, [aktiv, hent, k.endringsklokke])

  const { state, today, meg } = k
  const godkjent = useCallback(
    (e: CalendarEntry) => godkjentPaa(data.godkjente, e.personId, e.date, e.statusId, feriestatus(state, e.date, today)),
    [data.godkjente, state, today],
  )

  const avslagPaa = useCallback(
    (personId: string, dato: IsoDate) => (personId === meg ? data.avslag.find((a) => a.datoer.includes(dato)) : undefined),
    [data.avslag, meg],
  )

  const slettAvslag = useCallback(
    async (vedtak: string) => {
      await slettFerieavslag(k.fagmiljo, vedtak)
      settData((d) => ({ ...d, avslag: d.avslag.filter((a) => a.vedtak !== vedtak) }))
    },
    [k.fagmiljo],
  )

  const tapte = useCallback(
    (celler: readonly { for: readonly CalendarEntry[]; etter: readonly CalendarEntry[] }[]) => {
      if (!data.godkjente.size) return []
      const ut = new Map<string, Taptgodkjenning>()
      for (const c of celler)
        for (const e of c.for)
          if (godkjent(e) && !c.etter.some((x) => x.personId === e.personId && x.date === e.date && x.statusId === e.statusId))
            ut.set(cellKey(e.personId, e.date), { personId: e.personId, date: e.date, statusId: e.statusId })
      return [...ut.values()].sort((a, b) => a.date.localeCompare(b.date) || a.personId.localeCompare(b.personId))
    },
    [data.godkjente, godkjent],
  )

  // Et nytt spørsmål mens et står åpent (en annen vei inn), avbryter det forrige, så ingen venter for alltid.
  const bekreftEndring = useCallback(
    (t: readonly Taptgodkjenning[]) =>
      t.length
        ? new Promise<boolean>((svar) =>
            settSporsmal((forrige) => {
              forrige?.svar(false)
              return { tapte: t, svar }
            }),
          )
        : Promise.resolve(true),
    [],
  )

  const verdi = useMemo<Ferietilstand>(
    () => (aktiv ? { aktiv, godkjent, avslagPaa, slettAvslag, tapte, bekreftEndring } : INGEN),
    [aktiv, godkjent, avslagPaa, slettAvslag, tapte, bekreftEndring],
  )

  // Hver overgang i cellene (også Angre og Gjør om) som tar ferien fra en godkjent dag, spør først.
  const { vaktOvergang } = k
  useEffect(() => {
    if (!aktiv) return
    return vaktOvergang((celler) => {
      const t = tapte(celler)
      return t.length ? bekreftEndring(t) : true
    })
  }, [aktiv, vaktOvergang, tapte, bekreftEndring])

  const svar = (ja: boolean) => {
    sporsmal?.svar(ja)
    settSporsmal(null)
  }

  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {sporsmal ? <Ferieendring tapte={sporsmal.tapte} onSvar={svar} /> : null}
    </Kontekst.Provider>
  )
}

const stor = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`

/** Datoene samlet i sammenhengende spenn, per medarbeider: «28.–30. des.», «2. og 5. jan.» */
function spenn(datoer: readonly IsoDate[], iDag: IsoDate): string {
  const sortert = [...datoer].sort()
  const deler: string[] = []
  let fra = sortert[0]!
  let til = fra
  for (const d of sortert.slice(1)) {
    if (d <= addDays(til, 1)) til = d
    else {
      deler.push(datospenn(fra, til, iDag))
      fra = til = d
    }
  }
  deler.push(datospenn(fra, til, iDag))
  return deler.length > 1 ? `${deler.slice(0, -1).join(', ')} og ${deler.at(-1)}` : deler[0]!
}

function Ferieendring({ tapte, onSvar }: { tapte: readonly Taptgodkjenning[]; onSvar: (ja: boolean) => void }) {
  const { state, today, meg } = useKalenderbilde()
  const navn = (id: string) => state.people.find((p) => p.id === id)?.name ?? 'Ukjent'
  const per = new Map<string, IsoDate[]>()
  for (const t of tapte) per.set(t.personId, [...(per.get(t.personId) ?? []), t.date])
  const bareEgen = per.size === 1 && per.has(meg ?? '')
  const regler = rulesForDate(state, tapte[0]!.date, today)
  const tekst = vacationOf(regler)?.changeNotice
  // Bare ferie: «Ferien». Med en annen status leder har godkjent (#1236): «Fraværet (avspasering)».
  const andre = [...new Set(tapte.filter((t) => t.statusId !== feriestatus(state, t.date, today)).map((t) => t.statusId))]
  const hva = andre.length ? 'fraværet' : 'ferien'
  const hvilke = andre.length
    ? ` (${[...new Set(tapte.map((t) => t.statusId))].map((id) => (regler.statuses.find((x) => x.id === id)?.name ?? id).toLowerCase()).join(' og ')})`
    : ''
  return (
    <Modallag
      apen
      tittel={`Endre godkjent ${andre.length ? 'fravær' : 'ferie'}?`}
      ikon="advarsel"
      onLukk={() => onSvar(false)}
      fot={
        <div className="ferie__knapper">
          <Knapp variant="subtle" onClick={() => onSvar(false)}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" data-autofocus="" onClick={() => onSvar(true)}>
            Jeg forstår – endre {hva}
          </Knapp>
        </div>
      }
    >
      <p>
        {bareEgen ? `${stor(hva)} ${andre.length ? 'ditt' : 'din'}` : stor(hva)}
        {hvilke} er godkjent av leder. Endringen opphever godkjenningen for{' '}
        {tapte.length === 1 ? 'denne dagen' : `disse ${tapte.length} dagene`}, og de ferieansvarlige får beskjed.
      </p>
      <ul className="ferieendring__liste">
        {[...per].map(([id, datoer]) => (
          <li key={id}>{bareEgen ? spenn(datoer, today) : `${navn(id)}: ${spenn(datoer, today)}`}</li>
        ))}
      </ul>
      {tekst ? <p className="ferieendring__merknad">{tekst}</p> : null}
    </Modallag>
  )
}
