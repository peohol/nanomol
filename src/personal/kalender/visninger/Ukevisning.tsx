/**
 * Ukevisningen (A-KAL-03): medarbeiderne i rader og dagene i kolonner, med
 * faste navn og datooverskrifter. Hver datooverskrift har kort måned
 * («Man 28 des», «Fre 1 jan»), så uka er entydig også ved årsskiftet; tittelen
 * «Uke N» står i verktøylinjen. Dagens kolonne er markert med kant og fyll,
 * og udekket behov med rød overskrift og tekst.
 */
import { useMemo } from 'react'
import { addDays, eachDay, isoWeek } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, Personnavn } from '../deler'
import { useKalender } from '../Kalenderdata'
import { dato, helligdag, kortnavn, ukedagDato } from '../visning'
import { AktivitetsradRutenett } from '../../aktiviteter/Kalenderaktiviteter'
import { celleklasse, Celleinnhold, cellehint, cellemal, datoEtikett, Dekningsprikker, piltaster, Udekket, useCeller, useNavnekolonne } from './celler'

export function Ukevisning({ fra, ctx }: { fra: IsoDate; ctx: Cellehandlinger }) {
  const { state, today } = useKalender()
  const til = addDays(fra, 6)
  const dager = eachDay(fra, til).filter(ctx.vises)
  const celle = useCeller(ctx)
  const { ramme, hjorne } = useNavnekolonne()
  const stilling = new Map(state.categories.map((c) => [c.id, c.short]))
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  // Én celle i rutenettet tas med Tab (dagens kolonne når den vises); piltastene tar resten.
  const startKol = Math.max(0, dager.indexOf(today))
  return (
    <div className="rutenett-ramme" ref={ramme} data-rull="0">
      <table className="rutenett rutenett--uke" onKeyDown={piltaster}>
        <caption className="kun-skjermleser">{`Uke ${isoWeek(fra)}, ${dato.langAar(fra)} til ${dato.langAar(til)}`}</caption>
        <thead>
          <tr>
            <th className="rutenett__hjorne" scope="col" ref={hjorne}>
              <span className="kun-skjermleser">Medarbeider</span>
            </th>
            {dager.map((x) => {
              const dk = ctx.dekning(x)
              const fri = helligdag(rulesForDate(state, x, today), x)
              return (
                <th
                  key={x}
                  scope="col"
                  className={x === today ? 'idag' : undefined}
                  aria-current={x === today ? 'date' : undefined}
                  data-udekket={dk.udekket.length ? '' : undefined}
                >
                  <button
                    type="button"
                    className="kolhode"
                    data-idag-fokus={x === today ? '' : undefined}
                    onClick={() => ctx.gaa('dag', x)}
                    aria-label={datoEtikett(x, dk)}
                  >
                    <span className="kolhode__dato">{ukedagDato(x)}</span>
                  </button>
                  {fri ? <span className="kolhode__fri">{fri}</span> : null}
                  <Udekket d={dk} />
                  <Dekningsprikker d={dk} />
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          <AktivitetsradRutenett dager={dager} klasse={(x) => (x === today ? 'idag' : '')} />
          {ctx.folk.map((p, r) => (
            <tr key={p.id}>
              {/* Hele navnet ved pekeren bare når det synlige er kortere (personal-design.md §2). */}
              <th scope="row" className="radhode" data-hint={navn.get(p.id) !== p.name ? p.name : undefined}>
                <Avatar navn={p.name} id={p.id} />
                <span>
                  <Personnavn navn={p.name} kort={navn.get(p.id)} />
                  <small>{stilling.get(p.categoryId)}</small>
                </span>
              </th>
              {dager.map((x, k) => {
                const info = celle(p, x)
                return (
                  <td key={x} className={celleklasse(info, x, today) || undefined}>
                    <button
                      className="celle"
                      {...cellemal(p, x, info, ctx, { rad: r, kol: k, tabbar: r === 0 && k === startKol, hint: cellehint(info, false) })}
                    >
                      <Celleinnhold info={info} ctx={ctx} />
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!ctx.folk.length ? <p className="kal__tom">Ingen medarbeidere å vise.</p> : null}
    </div>
  )
}
