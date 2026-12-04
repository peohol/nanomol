/**
 * En kommando på en gjentakende status, fra boblen eller fra listen over
 * gjentakelser (#701, A2, docs/personal-aktiviteter.md §9.3–9.4): datoene
 * serien ikke kan få, vises før noe lagres, og kommandoen sendes på nytt uten
 * dem (alle som er valgt bort så langt) når brukeren sier ja. En lagret
 * kommando står i kalenderens angreliste (`leggTilSteg`), med meldingen og
 * «Angre»; angre og gjør om sender den forrige eller den neste listen av
 * deler mot revisjonen serien fikk, og velger bort datoene som er blitt
 * opptatt, med beskjed.
 */
import { useId, useState, type ReactNode } from 'react'
import { addDays, formatDateNo } from '@delt/personal/dates'
import { SERIEHORISONT_DAGER, type Seriedel, type Seriekonflikt, type Statusserie } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from '../kalender/deler'
import { useKalender, type Motsteg } from '../kalender/Kalenderdata'
import { endreStatusserie, lagreStatusserie, Seriekonflikter, settDelerUtenKonflikter, type Seriekilde } from './statusserieapi'

export interface Seriekommando {
  /** Navnet på endringen i angrelisten. */
  label: string
  /** Meldingen når den er lagret. */
  ferdig: string
  /** Serien som endres (med revisjonen brukeren så), eller `null` for en ny. */
  serie: Pick<Statusserie, 'id' | 'revisjon' | 'deler'> | null
  medarbeider: string
  /** Hele den nye listen av deler. */
  deler: Seriedel[]
  kilde?: Seriekilde | null
}

const antallDatoer = (n: number) => (n === 1 ? 'Én dato' : `${n} datoer`)

/**
 * Steget som gir serien `mal` og så kan snus: angre og gjør om. Kilden
 * (cellen en ny serie startet fra) står da som vanlig registrering og
 * nevnes ikke som opptatt.
 */
function motsteg(fagmiljo: string, iDag: IsoDate, s: Pick<Statusserie, 'id' | 'revisjon'>, mal: Seriedel[], motsatt: Seriedel[], kildedato?: IsoDate): Motsteg {
  return async () => {
    const r = await settDelerUtenKonflikter(fagmiljo, s, mal, kildedato ? { dato: kildedato } : null)
    const hoppet = r.utelatt.filter((d) => d !== kildedato).length
    return {
      motsteg: motsteg(fagmiljo, iDag, r.serie, motsatt, mal, kildedato),
      fra: iDag,
      til: addDays(iDag, SERIEHORISONT_DAGER),
      ...(hoppet ? { melding: `${antallDatoer(hoppet)} var opptatt og er hoppet over.` } : {}),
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
 * holder en ventende konfliktdialog over en oppdatering av appen.
 */
export function useSerieoperasjon(navn: string, onFerdig?: (s: Statusserie) => void): {
  utfor: (c: Seriekommando) => Promise<void>
  opptatt: boolean
  vindu: ReactNode
} {
  const k = useKalender()
  const [ventende, settVentende] = useBevart<Ventende | null>(`serieoperasjon/${navn}`, null)
  const [opptatt, settOpptatt] = useState(false)

  async function kjor(c: Seriekommando, utelat: IsoDate[]) {
    settOpptatt(true)
    try {
      const ny = c.serie
        ? await endreStatusserie(k.fagmiljo, c.serie, c.deler, c.kilde, utelat)
        : await lagreStatusserie(k.fagmiljo, c.medarbeider, c.deler, c.kilde, utelat)
      if (!ny) throw new Error('Gjentakelsen kunne ikke leses. Last siden på nytt.')
      settVentende(null)
      const nr = k.leggTilSteg(c.label, motsteg(k.fagmiljo, k.today, ny, c.serie?.deler ?? [], c.deler, c.serie ? undefined : c.kilde?.dato))
      k.notify(utelat.length ? `${c.ferdig} ${antallDatoer(utelat.length)} er hoppet over.` : c.ferdig, 'success', nr)
      void k.hentPaNytt(k.today, addDays(k.today, SERIEHORISONT_DAGER))
      onFerdig?.(ny)
    } catch (e) {
      if (e instanceof Seriekonflikter) {
        settVentende({ kommando: c, konflikter: e.konflikter, utelat: [...new Set([...utelat, ...e.konflikter.map((x) => x.dato)])].sort() })
      } else {
        settVentende(null)
        k.notify(e instanceof Error ? e.message : String(e), 'error')
      }
    } finally {
      settOpptatt(false)
    }
  }

  return {
    utfor: (c) => kjor(c, []),
    opptatt,
    vindu: ventende ? (
      <Konflikter
        konflikter={ventende.konflikter}
        opptatt={opptatt}
        onLukk={() => settVentende(null)}
        onLagre={() => void kjor(ventende.kommando, ventende.utelat)}
      />
    ) : null,
  }
}

/** Datoene serien ikke kan få, alle, og valget om å lagre uten dem. Ingenting skrives over. */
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
        {konflikter.map((x) => (
          <li key={x.dato}>
            <strong>{formatDateNo(x.dato)}:</strong> {x.grunn}
          </li>
        ))}
      </ul>
    </Modallag>
  )
}
