/**
 * «Vis vurdering» for en vakttype en dag (A-FKL-01/02): hver plass, den som
 * har den, og hver medarbeider som valgt, mulig (hvor mye dårligere planen
 * blir, per ledd, bare med fritaksmyndighet), opptatt eller ikke mulig, med
 * årsaken. Vurderingen regnes på serveren i planen slik den står, med
 * kladden, og hentes på nytt når kalenderen eller kladden endres.
 */
import { TERM_LABELS, TERMS } from '@delt/personal/allocation'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import type { Kandidatvurdering } from '../fordeling/vurdering'
import { Knapp } from './deler'
import { useKalender } from './Kalenderdata'
import { vurderPlass } from './kladd'
import { useKladd } from './Kladdlag'
import { useServersvar } from './serversvar'
import { dato } from './visning'
import './vaktfordeling.css'

const DOM: Record<Kandidatvurdering['verdict'], string> = { chosen: 'Valgt', possible: 'Mulig', busy: 'Opptatt', blocked: 'Ikke mulig' }

const tall = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`

/** Leddene som gjør planen dårligere eller bedre med denne medarbeideren, størst først. */
function ledd(k: Kandidatvurdering): string | null {
  const b = k.breakdown
  if (!b) return null
  const deler = TERMS.filter((t) => Math.abs(b[t]) >= 0.05)
    .sort((x, y) => Math.abs(b[y]) - Math.abs(b[x]))
    .map((t) => `${TERM_LABELS[t]} ${tall(b[t])}`)
  return deler.length ? deler.join(' · ') : null
}

export function Vurdering({ dag, status, onLukk }: { dag: IsoDate; status: StatusDefinition; onLukk: () => void }) {
  const { fagmiljo, state, today, endringsklokke } = useKalender()
  const k = useKladd()
  const v = useServersvar(() => vurderPlass(fagmiljo, dag, status.id), [fagmiljo, dag, status.id, state.entries, endringsklokke, today, k.kladd?.revisjon])
  const plasser = v.svar?.plasser ?? []
  return (
    <Modallag apen tittel={`${status.name}, ${dato.lang(dag)}`} ikon="kalender" meta="Vurderingen av hver medarbeider i planen slik den står" onLukk={onLukk}>
      {v.feil ? (
        <div className="vaktfordeling__feil" role="alert">
          <p>{v.feil}</p>
          <Knapp variant="subtle" onClick={v.provIgjen}>
            Prøv igjen
          </Knapp>
        </div>
      ) : null}
      {!v.svar ? (
        v.feil ? null : (
          <p className="vaktfordeling__dempet" role="status">
            Vurderer …
          </p>
        )
      ) : !plasser.length ? (
        <p className="vaktfordeling__dempet">
          Fordelingen vurderer ikke denne vakten: dagen er låst, publisert uten tillatelse til å endre den, eller har ingen behov for vakttypen.
        </p>
      ) : (
        <div className="vurdering" aria-busy={v.henter}>
          {plasser.map((p, i) => {
            const har = p.kandidater.find((c) => c.verdict === 'chosen')
            return (
              <section key={`${p.personId ?? 'udekket'}|${i}`} className="vurdering__plass" aria-label={`Plass ${i + 1}: ${har?.name ?? 'udekket'}`}>
                {plasser.length > 1 ? (
                  <h3 className="vurdering__tittel">
                    Plass {i + 1}: {har?.name ?? 'Udekket'}
                  </h3>
                ) : !har ? (
                  <h3 className="vurdering__tittel">Udekket</h3>
                ) : null}
                {p.sperret ? <p className="vaktfordeling__dempet">{p.sperret}</p> : null}
                <ul className="vurdering__liste">
                  {p.kandidater.map((c) => {
                    const l = ledd(c)
                    return (
                      <li key={c.personId} data-dom={c.verdict}>
                        <span className="vurdering__navn">{c.name}</span>
                        <span className="vurdering__dom">
                          {DOM[c.verdict]}
                          {c.verdict === 'possible' && c.delta !== undefined ? <small title="Hvor mye dårligere planen blir"> {tall(c.delta)}</small> : null}
                        </span>
                        {c.reason || l ? <small className="vurdering__arsak">{c.reason ?? l}</small> : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
          {v.svar.detaljert ? (
            <p className="vaktfordeling__dempet">Tallet er hvor mye dårligere planen blir med medarbeideren i stedet, lavere er bedre.</p>
          ) : null}
        </div>
      )}
    </Modallag>
  )
}
