/**
 * Den felles aktivitetsboblen (§10.4): dato og en ryddig liste med
 * kategoriikon, tittel og tid eller heldag for hver aktivitet på dagen, i
 * fast rekkefølge. Den samme i uka, måneden og tidslinjen, i kalenderens felles
 * forklaringsboble (`Hint`), så den vises ved peker og tastaturfokus. På
 * berøringsskjerm åpner et trykk aktiviteten eller dagslista i stedet.
 *
 * Et element får boblen for en dag med `bobleattributter`; teksten i
 * `data-hint` er den samme uten ikonene, og står der boblen ikke er
 * registrert.
 */
import { useCallback } from 'react'
import { aktivitetstid, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { motsattTema } from '../../../domain/systemvalg'
import { KIkon, useRikForklaring } from '../../kalender/deler'
import { dato } from '../../kalender/visning'
import { kategoriikon } from '../visning'

const NAVN = 'aktiviteter'

/** Tid eller heldag for forekomsten på dagen, med liten forbokstav. */
export const tidPaDag = (f: Aktivitetsforekomst, dag: IsoDate) => aktivitetstid(f, dag).toLowerCase()

/** Teksten i boblen uten ikonene: datoen og en linje per aktivitet. */
export const bobletekst = (dag: IsoDate, liste: readonly Aktivitetsforekomst[]) =>
  [dato.langAar(dag), ...liste.map((f) => `${f.tittel} (${tidPaDag(f, dag)})`)].join('\n')

/** Attributtene som gir et element boblen for dagen. */
export const bobleattributter = (dag: IsoDate, liste: readonly Aktivitetsforekomst[]) => ({
  'data-hint': bobletekst(dag, liste),
  'data-hint-rik': NAVN,
  'data-dato': dag,
})

export function Aktivitetsboble({ dag, liste }: { dag: IsoDate; liste: readonly Aktivitetsforekomst[] }) {
  // Boblen er mørk i lyst tema og lys i mørkt: ikonene tegnes i fargene fra det motsatte temaet.
  const tema = motsattTema()
  return (
    <div className="kalakt-boble">
      <span className="kalakt-boble__dato">{dato.langAar(dag)}</span>
      <ul className="kalakt-boble__liste">
        {liste.map((f) => (
          <li key={f.id}>
            <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" data-tema={tema} />
            <span className="kalakt-boble__tittel">{f.tittel}</span>
            <span className="kalakt-boble__tid">{tidPaDag(f, dag)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Registrer boblen for kalenderens aktiviteter, med forekomstene slik kalenderen har dem nå. */
export function useAktivitetsboble(paDag: (dag: IsoDate) => readonly Aktivitetsforekomst[]) {
  useRikForklaring(
    NAVN,
    useCallback(
      (el: HTMLElement) => {
        const dag = el.dataset.dato
        const liste = dag ? paDag(dag) : []
        return dag && liste.length ? <Aktivitetsboble dag={dag} liste={liste} /> : null
      },
      [paDag],
    ),
  )
}
