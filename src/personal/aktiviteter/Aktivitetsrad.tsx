/** Én forekomst som en rad i lister (fanen, dagsvisningen, lista for en dag og panelene på forsiden, #701). */
import { aktivitetstid, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { KIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { kategoriikon } from './visning'

/** Én forekomst som en rad: ikonet for kategorien, tittelen, tiden og datoen. */
export function Aktivitetsrad({ forekomst: f, visDato, onApne }: { forekomst: Aktivitetsforekomst; visDato?: IsoDate; onApne: (f: Aktivitetsforekomst) => void }) {
  return (
    <li>
      <button type="button" className="aktivitetsrad" onClick={() => onApne(f)}>
        <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
        <span className="aktivitetsrad__tittel">{f.tittel}</span>
        <span className="aktivitetsrad__tid">
          {visDato ? `${dato.relativ(f.dato, visDato)}, ` : ''}
          {aktivitetstid(f, visDato ? undefined : f.dato).toLowerCase()}
        </span>
        <span className="kun-skjermleser">{f.kategori.navn}</span>
      </button>
    </li>
  )
}
