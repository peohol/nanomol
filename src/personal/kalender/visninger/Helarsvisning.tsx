/**
 * Helårsvisningen (A-KAL-05): hele arbeidsåret (fra/til fra kalenderen) som
 * en kompakt matrise med faste navn og faste overskrifter, og vannrett
 * rulling. Overskriftene er måneder, ISO-uker (én celle over alle viste dager
 * i uka, nummeret venstrejustert, tydelig ukegrense også med helgen skjult)
 * og dager; et klikk på dem åpner måneden, uka eller dagen. Hurtigvalg av
 * måned og «Gå til dato» ruller dit. Månedsnavnet står fast til høyre for
 * navnekolonnen, som bare er så bred som de korte, entydige navnene trenger;
 * hele navnet står i forklaringen og for skjermlesere. Statusene er avrundede
 * kort inni cellen; Til stede ser tom ut til den får pekeren eller fokus.
 * Pekeren eller tastaturfokuset på en celle markerer raden til venstre og
 * kolonnen over den, med navnet og datoen (`sikte.ts`, #646).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { eachDay, isIsoDate, isoWeek, startOfWeek } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../../components/Button'
import type { Cellehandlinger } from '../cellehandlinger'
import { useKalender } from '../Kalenderdata'
import { dato, erArbeidsdag, helligdag, kortnavn, lop, udekketTekst } from '../visning'
import { celleklasse, Celleinnhold, cellehint, cellemal, datoEtikett, piltaster, useCeller, useNavnekolonne } from './celler'
import { useSikte } from './sikte'

export function Helarsvisning({ fra, til, dag, ctx }: { fra: IsoDate; til: IsoDate; dag: IsoDate; ctx: Cellehandlinger }) {
  const { state, today } = useKalender()
  const dager = useMemo(() => eachDay(fra, til).filter(ctx.vises), [fra, til, ctx.vises])
  // Navnekolonnen er bare så bred som nødvendig; den faste månedsoverskriften og rullingen til en dato starter til høyre for den.
  const { ramme, hjorne } = useNavnekolonne()
  const tabell = useRef<HTMLTableElement>(null)
  useSikte(tabell)
  /** Datoen «Gå til dato» ba om, som skal få fokus når den er vist. */
  const fokuser = useRef<IsoDate | null>(null)
  const [maldato, settMaldato] = useState('')
  const denneUka = startOfWeek(today)
  const maneder = useMemo(() => lop(dager, (x) => x.slice(0, 7)), [dager])
  const uker = useMemo(() => lop(dager, startOfWeek), [dager])
  const ukestart = useMemo(() => new Set(uker.map((u) => u.forste)), [uker])
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  const celle = useCeller(ctx)
  const { dekning } = ctx
  const dagene = useMemo(
    () =>
      new Map(
        dager.map((x) => {
          const rules = rulesForDate(state, x, today)
          return [x, { dk: dekning(x), fri: helligdag(rules, x), arbeidsdag: erArbeidsdag(rules, x) }]
        }),
      ),
    [dager, state, today, dekning],
  )
  // Én celle tas med Tab (dagens kolonne når den vises); piltastene tar resten.
  const startKol = Math.max(0, dager.indexOf(today))

  /** Ruller datoen (eller den første viste dagen etter den) til høyre for navnekolonnen. */
  const rullTil = (x: IsoDate, mykt: boolean) => {
    const r = ramme.current
    const vist = dager.find((d) => d >= x) ?? dager[dager.length - 1]
    const el = r?.querySelector<HTMLElement>(`[data-dato-hode="${vist}"]`)
    if (!r || !el) return null
    r.scrollTo?.({ left: Math.max(0, el.offsetLeft - (hjorne.current?.offsetWidth ?? 0) - 24), behavior: mykt ? 'smooth' : 'auto' })
    return el
  }
  // Ved åpning og når datoen endres: vis den valgte datoen (eller i dag) i året.
  useEffect(() => {
    const mal = dag >= fra && dag <= til ? dag : today >= fra && today <= til ? today : fra
    const el = rullTil(mal, false)
    if (fokuser.current === dag) el?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    fokuser.current = null
  }, [fra, dag]) // eslint-disable-line react-hooks/exhaustive-deps

  const gaaTil = (e: React.FormEvent) => {
    e.preventDefault()
    if (!isIsoDate(maldato)) return
    fokuser.current = maldato
    ctx.gaa('helar', maldato)
  }

  return (
    <div className="helar">
      <div className="helar__verktoy">
        <div className="helar__hopp" role="group" aria-label="Hopp til måned">
          {maneder.map((m) => (
            <button
              key={m.nokkel}
              type="button"
              className="filterpille"
              data-denne={m.nokkel === today.slice(0, 7) ? '' : undefined}
              onClick={() => rullTil(m.forste, true)}
            >
              {dato.mndKort(m.forste)}
            </button>
          ))}
        </div>
        <form className="helar__gaatil" onSubmit={gaaTil}>
          <label>
            <span>Gå til dato</span>
            <input className="felt__inndata" type="date" value={maldato} onChange={(e) => settMaldato(e.target.value)} />
          </label>
          <Button type="submit" variant="kant" disabled={!isIsoDate(maldato)}>
            Gå
          </Button>
        </form>
      </div>
      <div className="rutenett-ramme helar__ramme" ref={ramme} data-rull="0">
        <table
          ref={tabell}
          className="rutenett rutenett--helar"
          onKeyDown={piltaster}
          aria-label={`Helår ${dato.dagMnd(fra)} ${fra.slice(0, 4)} til ${dato.dagMnd(til)} ${til.slice(0, 4)}`}
        >
          <thead>
            <tr>
              <th className="rutenett__hjorne" rowSpan={3} ref={hjorne}>
                <span className="kun-skjermleser">Medarbeider</span>
              </th>
              {maneder.map((m) => (
                <th key={m.nokkel} colSpan={m.antall} className="helar__mnd" scope="colgroup">
                  <button type="button" className="helar__mndknapp" onClick={() => ctx.gaa('maned', m.forste)}>
                    {dato.mnd(m.forste)}
                  </button>
                </th>
              ))}
            </tr>
            <tr>
              {uker.map((u) => {
                const denne = u.nokkel === denneUka
                return (
                  <th key={u.nokkel} colSpan={u.antall} className={`helar__uke ukestart${denne ? ' denne-uka' : ''}`} scope="colgroup">
                    <button
                      type="button"
                      className="helar__ukeknapp"
                      onClick={() => ctx.gaa('uke', u.forste)}
                      aria-label={`Uke ${isoWeek(u.forste)}${denne ? ', denne uka' : ''}`}
                    >
                      {isoWeek(u.forste)}
                    </button>
                  </th>
                )
              })}
            </tr>
            <tr>
              {dager.map((x) => {
                const { dk, fri, arbeidsdag } = dagene.get(x)!
                const klasse = [
                  'helar__dato',
                  x === today ? 'idag' : '',
                  startOfWeek(x) === denneUka ? 'denne-uka' : '',
                  arbeidsdag ? '' : 'fridag',
                  ukestart.has(x) ? 'ukestart' : '',
                ]
                return (
                  <th
                    key={x}
                    scope="col"
                    data-dato-hode={x}
                    className={klasse.filter(Boolean).join(' ')}
                    aria-current={x === today ? 'date' : undefined}
                    data-udekket={dk.udekket.length ? '' : undefined}
                  >
                    <button
                      type="button"
                      className="helar__dagknapp"
                      data-idag-fokus={x === today ? '' : undefined}
                      onClick={() => ctx.gaa('dag', x)}
                      data-hint={[dato.langAar(x), fri, udekketTekst(dk)].filter(Boolean).join('\n')}
                      aria-label={datoEtikett(x, dk)}
                    >
                      <span>{Number(x.slice(8))}</span>
                      <small>{dato.ukedagKort(x)[0]}</small>
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {ctx.folk.map((p, r) => (
              <tr key={p.id}>
                <th scope="row" className="radhode" data-hint={p.name}>
                  <span aria-hidden="true">{navn.get(p.id) ?? p.name}</span>
                  <span className="kun-skjermleser">{p.name}</span>
                </th>
                {dager.map((x, k) => {
                  const info = celle(p, x)
                  return (
                    <td key={x} className={`${celleklasse(info, x, today, startOfWeek(x) === denneUka)}${ukestart.has(x) ? ' ukestart' : ''}`}>
                      <button
                        className="celle celle--helar"
                        {...cellemal(p, x, info, ctx, { rad: r, kol: k, tabbar: r === 0 && k === startKol, hint: cellehint(info, true, p, x) })}
                      >
                        <Celleinnhold info={info} ctx={ctx} kompakt />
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
    </div>
  )
}
