/**
 * En kommando på en gjentakende status, fra boblen eller fra listen over
 * gjentakelser (#701, A2, docs/personal-aktiviteter.md §9.3–9.4): datoene
 * serien ikke kan få, vises før noe lagres, og kommandoen sendes på nytt uten
 * dem (alle som er valgt bort så langt) når brukeren sier ja. En lagret
 * kommando står i kalenderens angreliste (`leggTilSteg`), med meldingen og
 * «Angre»; angre og gjør om sender den forrige eller den neste listen av
 * deler og unntak mot revisjonen serien fikk, og velger bort datoene som er
 * blitt opptatt, med beskjed.
 *
 * Helg og helligdag er ingen konflikt for en status som bare gjelder
 * arbeidsdager («Hver dag» for Opplæring): de dagene hoppes over uten å
 * spørre, og meldingen sier at statusen gjelder arbeidsdager (#1110, A4-15).
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { addDays, formatDateNo } from '@delt/personal/dates'
import { calendarDayKind } from '@delt/personal/people'
import { rulesForDate, statusIndex } from '@delt/personal/rules'
import { SERIEHORISONT_DAGER, type Seriedel, type Seriekonflikt, type Statusserie } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from '../kalender/deler'
import { useKalender, type Motsteg } from '../kalender/Kalenderdata'
import { endreStatusserie, lagreStatusserie, Seriekonflikter, settDelerUtenKonflikter, unntaksvalg, type Seriekilde, type Unntaksvalg } from './statusserieapi'

export interface Seriekommando {
  /** Navnet på endringen i angrelisten. */
  label: string
  /** Meldingen når den er lagret. */
  ferdig: string
  /** Serien som endres (med revisjonen og unntakene brukeren så), eller `null` for en ny. */
  serie: Pick<Statusserie, 'id' | 'revisjon' | 'deler' | 'unntak'> | null
  medarbeider: string
  /** Hele den nye listen av deler. */
  deler: Seriedel[]
  kilde?: Seriekilde | null
  /** Unntakene serien skal ha fra i dag (`serieendringFra`); uten: som de er. */
  unntak?: readonly Unntaksvalg[]
  /** Datoene som hoppes over uten å spørre, fordi statusen ikke kan stå der (helg og helligdag for en status som gjelder arbeidsdager); meldingen teller dem ikke. */
  fridager?: readonly IsoDate[]
}

/** Det meldingen sier når datoer er hoppet over fordi statusen bare gjelder arbeidsdager. */
export const GJELDER_ARBEIDSDAGER = 'Statusen gjelder bare arbeidsdager.'

/** Hvordan en kommando endte: lagret (og kalenderen hentet), avbrutt i konfliktdialogen, eller feilet. */
export type Serieutfall = 'lagret' | 'avbrutt' | 'feilet'

const antallDatoer = (n: number) => (n === 1 ? 'Én dato' : `${n} datoer`)

/**
 * Tilstanden en kommando gir serien, og som angre eller gjør om setter
 * tilbake: delene og unntakene fra i dag, og for tilstanden før en ny serie
 * kilden som gis tilbake (`frigi`), så angre av opprettelsen gir
 * enkeltstatusen tilbake i stedet for å slette den (#752).
 */
interface Serietilstand {
  deler: Seriedel[]
  unntak: Unntaksvalg[]
  kilde?: Seriekilde
}

/**
 * Steget som gir serien tilstanden `mal` og så kan snus: angre og gjør om.
 * Kilden og radene serien selv løsrev, kjenner serien, så de knyttes til
 * igjen uten å nevnes; en dato som er blitt opptatt, velges bort med beskjed.
 */
function motsteg(fagmiljo: string, iDag: IsoDate, s: Pick<Statusserie, 'id' | 'revisjon'>, mal: Serietilstand, motsatt: Serietilstand): Motsteg {
  return async () => {
    const r = await settDelerUtenKonflikter(fagmiljo, s, mal.deler, mal.unntak, mal.kilde)
    return {
      motsteg: motsteg(fagmiljo, iDag, r.serie, motsatt, { deler: r.serie.deler, unntak: unntaksvalg(r.serie), ...(mal.kilde ? { kilde: mal.kilde } : {}) }),
      fra: iDag,
      til: addDays(iDag, SERIEHORISONT_DAGER),
      ...(r.utelatt.length ? { melding: `${antallDatoer(r.utelatt.length)} var opptatt og er hoppet over.` } : {}),
    }
  }
}

interface Ventende {
  kommando: Seriekommando
  konflikter: readonly Seriekonflikt[]
  /** Alle datoene som er valgt bort når brukeren sier ja. */
  utelat: IsoDate[]
}

/**
 * Kjører kommandoene; `vindu` er konfliktdialogen, som må tegnes. `navn`
 * holder en ventende konfliktdialog over en oppdatering av appen. `utfor`
 * gir utfallet først når kommandoen er avgjort: lagret og kalenderen hentet
 * på nytt, eller avbrutt eller feilet, også etter konfliktdialogen.
 */
export function useSerieoperasjon(navn: string, onFerdig?: (s: Statusserie) => void): {
  utfor: (c: Seriekommando) => Promise<Serieutfall>
  opptatt: boolean
  vindu: ReactNode
} {
  const k = useKalender()
  const [ventende, settVentende] = useBevart<Ventende | null>(`serieoperasjon/${navn}`, null)
  const [opptatt, settOpptatt] = useState(false)
  // Den som venter på utfallet av kommandoen i konfliktdialogen (ikke tatt vare på ved en oppdatering av appen).
  const utfall = useRef<((u: Serieutfall) => void) | null>(null)
  // Et kall som går: da kan konfliktdialogen verken lukkes eller sende på nytt, så utfallet er det kallet gir.
  const lagrer = useRef(false)
  const avgjort = (u: Serieutfall) => {
    const f = utfall.current
    utfall.current = null
    f?.(u)
  }

  /** Kan statusen kommandoen gir datoen, aldri stå der, fordi dagen ikke er en arbeidsdag (`notWorkday` i `rules.ts`)? */
  const utenforArbeidsdagene = (c: Seriekommando, dato: IsoDate): boolean => {
    const status = c.deler.find((d) => d.fra <= dato && (!d.til || dato <= d.til))?.status
    const rules = rulesForDate(k.state, dato, k.today)
    return !!status && !!statusIndex(rules).get(status)?.present && calendarDayKind(dato, rules) !== 'work'
  }

  async function kjor(c: Seriekommando, utelat: IsoDate[]) {
    lagrer.current = true
    settOpptatt(true)
    try {
      const ny = c.serie
        ? await endreStatusserie(k.fagmiljo, c.serie, c.deler, c.kilde, utelat, c.unntak ?? null)
        : await lagreStatusserie(k.fagmiljo, c.medarbeider, c.deler, c.kilde, utelat)
      if (!ny) throw new Error('Gjentakelsen kunne ikke leses. Last siden på nytt.')
      settVentende(null)
      // Før en ny serie var det ingenting, bortsett fra registreringen den ble laget fra: den gis tilbake.
      const for_: Serietilstand = c.serie
        ? { deler: c.serie.deler, unntak: unntaksvalg(c.serie) }
        : { deler: [], unntak: [], ...(c.kilde ? { kilde: { dato: c.kilde.dato, frigi: true } } : {}) }
      const nr = k.leggTilSteg(c.label, motsteg(k.fagmiljo, k.today, ny, for_, { deler: ny.deler, unntak: unntaksvalg(ny) }))
      const hoppet = c.fridager ? utelat.filter((d) => !c.fridager!.includes(d)).length : utelat.length
      const ferdig = c.fridager?.length ? `${c.ferdig} ${GJELDER_ARBEIDSDAGER}` : c.ferdig
      k.notify(hoppet ? `${ferdig} ${antallDatoer(hoppet)} er hoppet over.` : ferdig, 'success', nr)
      onFerdig?.(ny)
      // Det neste som venter, skal se cellene slik de ble.
      await k.hentPaNytt(k.today, addDays(k.today, SERIEHORISONT_DAGER)).catch(() => {})
      avgjort('lagret')
    } catch (e) {
      if (e instanceof Seriekonflikter) {
        // Dagene statusen aldri kan stå på, er ikke opptatt: de velges bort uten å spørre, og bare det som
        // faktisk er i veien, vises. Er ingenting annet i veien, lagres det med en gang.
        const fri = e.konflikter.filter((x) => utenforArbeidsdagene(c, x.dato)).map((x) => x.dato)
        const reelle = e.konflikter.filter((x) => !fri.includes(x.dato))
        const kommando = fri.length ? { ...c, fridager: [...new Set([...(c.fridager ?? []), ...fri])].sort() } : c
        const valgtBort = [...new Set([...utelat, ...e.konflikter.map((x) => x.dato)])].sort()
        // Bare når noe nytt velges bort, så et kall som avvises for de samme datoene, ikke gjentas.
        if (!reelle.length && fri.some((d) => !utelat.includes(d))) await kjor(kommando, valgtBort)
        else settVentende({ kommando, konflikter: reelle.length ? reelle : e.konflikter, utelat: valgtBort })
      } else {
        settVentende(null)
        k.notify(e instanceof Error ? e.message : String(e), 'error')
        avgjort('feilet')
      }
    } finally {
      lagrer.current = false
      settOpptatt(false)
    }
  }

  return {
    utfor: (c) =>
      new Promise<Serieutfall>((svar) => {
        // En ny kommando før den forrige er avgjort (bør ikke skje), avbryter ikke den forrige stille.
        if (utfall.current) avgjort('avbrutt')
        utfall.current = svar
        void kjor(c, [...(c.fridager ?? [])])
      }),
    opptatt,
    vindu: ventende ? (
      <Konflikter
        konflikter={ventende.konflikter}
        opptatt={opptatt}
        onLukk={() => {
          if (lagrer.current) return
          settVentende(null)
          avgjort('avbrutt')
        }}
        onLagre={() => {
          if (!lagrer.current) void kjor(ventende.kommando, ventende.utelat)
        }}
      />
    ) : null,
  }
}

/**
 * Datoene serien ikke kan få, alle, og valget om å lagre uten dem. Ingenting skrives over.
 * Mens lagringen går (`opptatt`), står dialogen: den kan ikke avbrytes eller lukkes før kallet er avgjort.
 */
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
  return (
    <Modallag
      apen
      tittel="Noen datoer er opptatt"
      ikon="kalender"
      onLukk={onLukk}
      vedLukking={() => !opptatt}
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" disabled={opptatt} onClick={onLukk}>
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
        {konflikter.map((x) => (
          <li key={x.dato}>
            <strong>{formatDateNo(x.dato)}:</strong> {x.grunn}
          </li>
        ))}
      </ul>
    </Modallag>
  )
}
