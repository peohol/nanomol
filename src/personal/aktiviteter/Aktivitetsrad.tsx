/**
 * Én forekomst i en liste (docs/personal-aktiviteter.md §10.2): fanen,
 * dagsvisningen, lista for en dag og panelene på forsiden (#701).
 *
 * Øverst kategoriens ikon, tittelen (over flere linjer når den er lang), et
 * merke når den gjentas, og tiden (med datoen når `visDato` er gitt); under beskrivelsen, fem linjer i en liste og
 * tre i et kompakt panel (`kompakt`), med «Vis mer» når den er lengre. Bare
 * den øverste linjen åpner aktiviteten, så beskrivelsen kan utvides uten å
 * åpne den.
 *
 * I fanen (`tidForan`, #793) står tiden i stedet til venstre for kortet, med
 * et klokkeikon: start og slutt under hverandre, så dagen leses ovenfra.
 */
import { aktivitetstid, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { KIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { Aktivitetsbeskrivelse } from './Aktivitetsbeskrivelse'
import { kategoriikon, tidslinjer } from './visning'

/** Så mange linjer av beskrivelsen vises før «Vis mer», i en liste og i et kompakt panel. */
export const BESKRIVELSESLINJER = { liste: 5, kompakt: 3 } as const

/** «I morgen, fra 09:00» med datoen foran, ellers «Fra 09:00» eller «Hele dagen». */
export function tidstekst(f: Aktivitetsforekomst, visDato?: IsoDate, dag?: IsoDate): string {
  const tid = aktivitetstid(f, dag ?? (visDato ? undefined : f.dato))
  return visDato ? `${dato.relativ(f.dato, visDato)}, ${tid.toLowerCase()}` : tid
}

export interface AktivitetsradProps {
  forekomst: Aktivitetsforekomst
  onApne: (f: Aktivitetsforekomst) => void
  /** Dagen lista gjelder: da står datoen relativt til den foran tiden. */
  visDato?: IsoDate
  /**
   * Dagen raden vises for (forsiden, dagsvisningen, lista for en dag): tiden
   * gjelder den dagen, så en aktivitet over flere dager står med «Fra 09:00»
   * den første, «Hele dagen» dagene imellom og «Til 15:00» den siste.
   */
  dag?: IsoDate
  /** I et kompakt panel (forsiden): tettere, og færre linjer av beskrivelsen. */
  kompakt?: boolean
  /** Tiden står til venstre for kortet i stedet for inni det (fanen, gruppert på dag); gjelder `dag`. */
  tidForan?: boolean
}

export function Aktivitetsrad({ forekomst: f, visDato, dag, onApne, kompakt, tidForan }: AktivitetsradProps) {
  const innhold = (
    <>
      <button type="button" className="aktivitetsrad" onClick={() => onApne(f)}>
        <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
        <span className="aktivitetsrad__tittel">{f.tittel}</span>
        {f.gjentas ? <KIkon navn="gjenta" storrelse="ui" className="aktivitetsrad__gjentas" etikett="Gjentas" /> : null}
        {/* Foran kortet er tiden bare for øyet; skjermleseren får den her, i knappen som åpner aktiviteten. */}
        <span className={tidForan ? 'kun-skjermleser' : 'aktivitetsrad__tid'}>{tidstekst(f, visDato, dag)}</span>
        <span className="kun-skjermleser">{f.kategori.navn}</span>
      </button>
      <Aktivitetsbeskrivelse tekst={f.beskrivelse} linjer={kompakt ? BESKRIVELSESLINJER.kompakt : BESKRIVELSESLINJER.liste} className="aktivitetsoppforing__beskrivelse" />
    </>
  )
  if (!tidForan) {
    return (
      <li className="aktivitetsoppforing" data-kompakt={kompakt ? '' : undefined}>
        {innhold}
      </li>
    )
  }
  const [start, slutt] = tidslinjer(f, dag ?? f.dato)
  return (
    <li className="aktivitetstid">
      <span className="aktivitetstid__klokke" aria-hidden="true">
        <KIkon navn="klokke" storrelse="ui" />
        <span className="aktivitetstid__start">{start}</span>
        {slutt ? <span className="aktivitetstid__slutt">{slutt}</span> : null}
      </span>
      <div className="aktivitetsoppforing">{innhold}</div>
    </li>
  )
}
