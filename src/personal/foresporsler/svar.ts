/**
 * Mottakerens svar på en vaktforespørsel, felles for vinduet og «Min plan»
 * (#1242). Et svar sendes én gang: knappene er låst mens det går, og et
 * dobbeltklikk gir ikke to svar. Når svaret er kommet, forsvinner
 * forespørselen fra alle flatene med en gang, og utfallet står der den sto.
 * Er den ikke aktiv lenger (svart på en annen enhet, trukket, fristen ute),
 * sier flaten det, uten å si hvorfor.
 */
import { useCallback, useRef, useState } from 'react'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { svar as sendSvar, trekkForesporsel } from './api'
import { hentPaNytt, skjul } from './lager'
import { gjennomfort, type Riktekst, type Vaktforesporsel } from './modell'

export type Svar = 'godta' | 'avsla'

export interface Utfall {
  tone: 'ok' | 'info' | 'feil'
  /** Med vakten som pille der den nevnes. */
  tekst: Riktekst
}

export const IKKE_AKTIV = 'Forespørselen er ikke aktiv lenger. Du trenger ikke gjøre noe.'

/** Det som står etter et svar som gikk gjennom: «Du har overtatt [Vakt 1] tirsdag 29. desember.» */
export function svartekst(f: Vaktforesporsel, s: Svar): Riktekst {
  return s === 'avsla' ? 'Du har takket nei. Du trenger ikke gjøre mer.' : gjennomfort(f)
}

export function useSvar(fagmiljo: string) {
  const [arbeider, settArbeider] = useState<string | null>(null)
  const [utfall, settUtfall] = useState<ReadonlyMap<string, Utfall>>(new Map())
  const pagaar = useRef(new Set<string>())
  const merk = (id: string, u: Utfall) => settUtfall((m) => new Map(m).set(id, u))

  const svar = useCallback(
    async (f: Vaktforesporsel, s: Svar) => {
      if (pagaar.current.has(f.id)) return
      pagaar.current.add(f.id)
      settArbeider(f.id)
      try {
        await sendSvar(fagmiljo, f.id, s)
        merk(f.id, { tone: 'ok', tekst: svartekst(f, s) })
        skjul(fagmiljo, f.id)
      } catch (e) {
        if (e instanceof FinnesIkke || (e instanceof Kalenderfeil && e.konflikt)) {
          merk(f.id, { tone: 'info', tekst: IKKE_AKTIV })
          skjul(fagmiljo, f.id)
        } else if (e instanceof Kalenderfeil && e.kode === '422') {
          // Kan ikke gjennomføres lenger (kalenderen er endret): forespørselen er gått videre eller avsluttet.
          merk(f.id, {
            tone: 'info',
            tekst: `${e.message} Forespørselen er avsluttet for deg.`,
          })
          skjul(fagmiljo, f.id)
        } else {
          // Svaret kom kanskje ikke frem: forespørselen står, og et nytt forsøk er trygt (databasen svarer bare én gang).
          merk(f.id, {
            tone: 'feil',
            tekst: `${e instanceof Error ? e.message : String(e)} Svaret er kanskje ikke sendt. Prøv igjen.`,
          })
        }
      } finally {
        pagaar.current.delete(f.id)
        settArbeider(null)
        void hentPaNytt(fagmiljo)
      }
    },
    [fagmiljo],
  )
  /** Glemmer utfallene som er vist; en feil står til neste forsøk. */
  const lukk = useCallback(() => settUtfall((m) => new Map([...m].filter(([, u]) => u.tone === 'feil'))), [])
  return { svar, arbeider, utfall, lukk }
}

/** Den som sendte forespørselen, trekker den: én gang, med beskjeden etterpå. Felles for «Min plan», vinduet og boblen. */
export function useTrekk(fagmiljo: string) {
  const [arbeider, settArbeider] = useState<string | null>(null)
  const [melding, settMelding] = useState<ReadonlyMap<string, Utfall>>(new Map())
  const trekk = useCallback(
    async (f: Pick<Vaktforesporsel, 'id'>) => {
      settArbeider(f.id)
      try {
        await trekkForesporsel(fagmiljo, f.id)
        settMelding((m) => new Map(m).set(f.id, { tone: 'ok', tekst: TRUKKET }))
        skjul(fagmiljo, f.id)
      } catch (e) {
        const ikkeAktiv = e instanceof FinnesIkke || (e instanceof Kalenderfeil && e.konflikt)
        settMelding((m) =>
          new Map(m).set(
            f.id,
            ikkeAktiv
              ? { tone: 'info', tekst: 'Forespørselen er ikke aktiv lenger.' }
              : {
                  tone: 'feil',
                  tekst: e instanceof Error ? e.message : String(e),
                },
          ),
        )
        if (ikkeAktiv) skjul(fagmiljo, f.id)
      } finally {
        settArbeider(null)
        void hentPaNytt(fagmiljo)
      }
    },
    [fagmiljo],
  )
  return { trekk, arbeider, melding }
}

export const TRUKKET = 'Du har trukket forespørselen. Vaktplanen er ikke endret.'
