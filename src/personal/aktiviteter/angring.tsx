/**
 * Angre og gjør om for de felles aktivitetene (#701, §9.3 i
 * docs/personal-aktiviteter.md). Hver kommando gir loggføringen sin, og
 * angringen er en ny, validert kommando mot den (`angreAktivitet`): databasen
 * avviser den når serien er endret siden, når endringen gjaldt en dato før i
 * dag, eller uten myndighet over alt den rører, og meldingen sier hvorfor.
 *
 * - **I kalenderen** står den i kalenderens angreliste (Angre og Gjør om med
 *   knappene og tastene) og i meldingen med «Angre» (`leggTilSteg`).
 * - **I fanen og på forsiden** står den i en melding nederst med «Angre», og
 *   etter en angring «Gjør om» (`Angretoast`).
 */
import { useCallback, useContext, useState, type ReactNode } from 'react'
import { Angretoast, type Angring } from '../../components/Angretoast'
import { Ikonknapp } from '../../components/Ikonknapp'
import { KalenderdataKontekst, type Motsteg } from '../kalender/Kalenderdata'
import { angreAktivitet, type Kommandosvar } from './api'

/** Melder en utført kommando: `label` i angrelisten, `ferdig` i meldingen. */
export type Utfort = (svar: Kommandosvar, label: string, ferdig: string) => void

/** Kalenderens steg for angringen av loggføringen `logg`, som så kan snus igjen. */
function motsteg(fagmiljo: string, logg: number, iDag: string, etter: () => void): Motsteg {
  return async () => {
    const svar = await angreAktivitet(fagmiljo, logg)
    etter()
    return { motsteg: motsteg(fagmiljo, svar.logg, iDag, etter), fra: iDag, til: iDag }
  }
}

/**
 * `utfort` for vinduene, og meldingen (`melding`) som må tegnes utenfor
 * kalenderen. `onEndret` henter det som vises, på nytt etter en angring.
 */
export function useAktivitetsangring(fagmiljo: string, onEndret: () => void): { utfort: Utfort; melding: ReactNode } {
  const kalender = useContext(KalenderdataKontekst)
  const [angring, settAngring] = useState<Angring | null>(null)
  const [feil, settFeil] = useState<string | null>(null)

  const tilby = useCallback(
    (logg: number, label: string, tekst: string, knapp: 'Angre' | 'Gjør om') => {
      settFeil(null)
      settAngring({
        nokkel: Date.now() + Math.random(),
        melding: tekst,
        knapp: knapp === 'Angre' ? undefined : knapp,
        angre: async () => {
          try {
            const svar = await angreAktivitet(fagmiljo, logg)
            onEndret()
            tilby(svar.logg, label, knapp === 'Angre' ? `Angret: ${label}.` : `Gjort om: ${label}.`, knapp === 'Angre' ? 'Gjør om' : 'Angre')
          } catch (e) {
            onEndret()
            settAngring(null)
            settFeil(`«${label}» kan ikke ${knapp === 'Angre' ? 'angres' : 'gjøres om'}: ${e instanceof Error ? e.message : String(e)}`)
          }
        },
      })
    },
    [fagmiljo, onEndret],
  )

  const utfort = useCallback<Utfort>(
    (svar, label, ferdig) => {
      if (kalender) {
        const nr = kalender.leggTilSteg(label, motsteg(fagmiljo, svar.logg, kalender.today, onEndret))
        kalender.notify(ferdig, 'success', nr)
      } else {
        tilby(svar.logg, label, ferdig, 'Angre')
      }
    },
    [kalender, fagmiljo, onEndret, tilby],
  )

  const melding =
    feil || angring ? (
      <div className="aktivitet__angrefot">
        {feil ? (
          <div className="aktivitet__angrefeil" role="alert">
            <span>{feil}</span>
            <Ikonknapp ikon="close" etikett="Lukk meldingen" variant="stille" storrelse="liten" onClick={() => settFeil(null)} />
          </div>
        ) : (
          angring && (
            <Angretoast key={angring.nokkel} angring={angring} onFerdig={() => settAngring((a) => (a?.nokkel === angring.nokkel ? null : a))} />
          )
        )}
      </div>
    ) : null
  return { utfort, melding }
}

/** «Ny aktivitet «Fagmøte»» og lignende for angrelisten. */
export const aktivitetslabel = (handling: string, tittel: string) => `${handling} «${tittel}»`
