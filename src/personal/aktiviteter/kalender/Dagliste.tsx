/**
 * Dagslista (§10.4): alle aktivitetene på en dag med beskrivelsene
 * (`Aktivitetsrad`), åpnet fra en samlet indikator i uka, måneden eller
 * helåret. Hver aktivitet åpnes i aktivitetsvinduet (redigering eller
 * lesevisning etter rettighetene, §10.1), og en ny kan lages for dagen fra
 * i dag.
 */
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../../components/Modallag'
import { Knapp } from '../../kalender/deler'
import { dato } from '../../kalender/visning'
import { Aktivitetsrad } from '../Aktivitetsrad'

export function Dagliste({
  dag,
  iDag,
  forekomster,
  onApne,
  onNy,
  onLukk,
}: {
  dag: IsoDate
  iDag: IsoDate
  forekomster: readonly Aktivitetsforekomst[]
  onApne: (f: Aktivitetsforekomst) => void
  onNy: () => void
  onLukk: () => void
}) {
  return (
    <Modallag apen tittel="Aktiviteter" meta={dato.langAar(dag)} ikon="kalender" onLukk={onLukk}>
      {forekomster.length ? (
        <ul className="aktiviteter__liste kalakt__dagliste">
          {forekomster.map((f) => (
            <Aktivitetsrad key={f.id} forekomst={f} dag={dag} onApne={onApne} />
          ))}
        </ul>
      ) : (
        <p className="oppsummering__tom">Ingen aktiviteter denne dagen.</p>
      )}
      {dag >= iDag ? (
        <div className="kalakt__dagny">
          <Knapp ikon="plus" onClick={onNy}>
            Ny aktivitet
          </Knapp>
        </div>
      ) : null}
    </Modallag>
  )
}
