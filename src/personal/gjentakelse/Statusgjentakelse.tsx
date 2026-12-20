/**
 * «Gjenta»-feltet i statusboblen (#701, #752, docs/personal-aktiviteter.md
 * §2.3 og §9.3–9.4): én kompakt nedtrekksliste, som i vanlige kalendere, med
 * regelen statusen har («Gjentas ikke», hurtigvalgene og «Tilpasset …», der
 * sluttdatoen også står). For en enkelt status gjør et valg den gjentakende,
 * og den blir seriens første forekomst. For en forekomst er et annet valg en
 * endring av regelen: brukeren velger «Denne og alle fremtidige» eller «Hele
 * serien» før noe lagres, og «Gjentas ikke» lar forekomsten stå og fjerner de
 * senere datoene (`Serieredigering`). Statusen, klokkeslettet, merknaden og
 * Slett endres i boblen som ellers, med det samme valget av omfang.
 *
 * Vises bare med funksjonen `personal-gjentakelser` i fagmiljøet, fra i dag,
 * og for en status som kan gjentas eller alt gjentas; serveren avgjør alt på
 * nytt.
 */
import { useEffect, useState } from 'react'
import { periodeRegler } from '@delt/personal/rules'
import { gjeldendeRegel, kanGjentas, sammeRegel, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry } from '@delt/personal/types'
import { useKalender } from '../kalender/Kalenderdata'
import { Gjentavelger } from './Gjentavalg'
import { useSerieredigering } from './serieredigeringskontekst'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'

export function Statusgjentakelse({ entry }: { entry: CalendarEntry }) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const sr = useSerieredigering()
  const [serie, settSerie] = useState<Statusserie | null>(null)

  // Serien forekomsten hører til, med delene; hentes på nytt når serien eller cellen er endret.
  const revisjon = k.revisjon(entry)
  useEffect(() => {
    if (!entry.series) return settSerie(null)
    let aktiv = true
    hentStatusserier(fagmiljo)
      .then((alle) => aktiv && settSerie(alle.find((s) => s.id === entry.series) ?? null))
      .catch(() => aktiv && settSerie(null))
    return () => {
      aktiv = false
    }
  }, [fagmiljo, entry.series, revisjon, k.endringsklokke])

  if (entry.date < today) return null
  if (!entry.series && !kanGjentas(periodeRegler(state), entry.statusId)) return null
  const gjeldende = serie ? gjeldendeRegel(serie, entry.date) : undefined
  // En forekomst vises først når regelen er hentet, så feltet aldri viser «Gjentas ikke» for en serie.
  if (entry.series && !gjeldende) return null

  return (
    <div className="statusboble__gjentakelse">
      <Gjentavelger
        kompakt
        kreverStart
        bekreftTastatur
        navn={`status/${fagmiljo}/${entry.personId}/${entry.date}`}
        start={entry.date}
        regel={gjeldende?.regel ?? null}
        regelStart={gjeldende?.anker}
        disabled={sr.opptatt}
        onEndre={(regel) => {
          if (!entry.series) return regel ? sr.gjenta(entry, regel) : undefined
          if (gjeldende && regel && sammeRegel(regel, gjeldende.regel)) return
          sr.spor({ entry, handling: 'endre', regel })
        }}
      />
    </div>
  )
}
