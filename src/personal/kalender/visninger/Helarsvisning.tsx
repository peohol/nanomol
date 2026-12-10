/**
 * Helårsvisningen (A-KAL-05): hele arbeidsåret (fra/til fra kalenderen) som
 * en kompakt matrise med faste navn og faste overskrifter, og vannrett
 * rulling. Overskriftene er måneder, ISO-uker (én celle over alle viste dager
 * i uka, nummeret venstrejustert, tydelig ukegrense også med helgen skjult)
 * og dager; et klikk på dem åpner måneden, uka eller dagen. Hurtigvalg av
 * måned ruller dit. Månedsnavnet står fast til høyre for
 * navnekolonnen, som bare er så bred som profilbildene (initialene uten
 * bilde) og de korte, entydige navnene trenger (#701, §10.4); hele navnet står
 * i forklaringen og for skjermlesere. Statusene er avrundede
 * kort inni cellen; Til stede ser tom ut til den får pekeren eller fokus.
 * Pekeren eller tastaturfokuset på en celle markerer raden til venstre og
 * kolonnen over den, med navnet og datoen (`sikte.ts`, #646). Rammen rundt
 * rutenettet (`helar__ramme`) er bredere enn resten av siden og bruker
 * vinduet med like stor sidemarg på begge sider (#701, A-UX-ÅR-01, §10.4,
 * `visninger.css`); månedsknappene over den beholder standardbredden.
 * Tilstøtende dager i den samme fraværsperioden eller gjentakelsen står som én
 * pille (#843, `Pilledel`): kort bare ikon og farge, lengre med navn og pil,
 * og slutten ved den synlige høyre kanten når pillen går forbi den.
 * Radhøyden dras i håndtaket under rammen, og kolonnebredden zoomes (og året
 * panoreres) ved å dra i tidsradene; begge huskes på enheten (#859,
 * `arsskala.tsx`).
 * Med en presis peker kan perioder dras, forlenges og forkortes i håndtakene,
 * og tomme celler markeres til en ny periode, i medarbeiderradene
 * (`data-periodegester`, #863, `periodegester/`).
 */
import { useEffect, useMemo, useRef } from 'react'
import { eachDay, isoWeek, startOfWeek } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, Personnavn } from '../deler'
import { useKalender } from '../Kalenderdata'
import { dato, erArbeidsdag, helligdag, kortnavn, lop, udekketTekst } from '../visning'
import { AktivitetsradRutenett } from '../../aktiviteter/Kalenderaktiviteter'
import { celleklasse, Celleinnhold, cellehint, cellemal, datoEtikett, pilleklasse, pilleplasser, piltaster, useCeller, useNavnekolonne, usePilleslutter } from './celler'
import { useSikte } from './sikte'
import { Periodegester, useFinPeker } from '../periodegester/Periodegester'
import { usePeriodeinnganger } from '../periodegester/innganger'
import { KOLONNEBREDDE, RADHOYDE, Radhoydehandtak, skalastil, useSkala, useZoomOgPanorering } from './arsskala'

export function Helarsvisning({ fra, til, dag, ctx }: { fra: IsoDate; til: IsoDate; dag: IsoDate; ctx: Cellehandlinger }) {
  const { state, today } = useKalender()
  const dager = useMemo(() => eachDay(fra, til).filter(ctx.vises), [fra, til, ctx.vises])
  // Navnekolonnen er bare så bred som nødvendig; den faste månedsoverskriften og rullingen til en dato starter til høyre for den.
  const { ramme, hjorne } = useNavnekolonne()
  const tabell = useRef<HTMLTableElement>(null)
  const hode = useRef<HTMLTableSectionElement>(null)
  useSikte(tabell)
  const [radhoyde, settRadhoyde] = useSkala(RADHOYDE)
  const [kolonnebredde, settKolonnebredde] = useSkala(KOLONNEBREDDE)
  useZoomOgPanorering(ramme, hode, kolonnebredde, settKolonnebredde)
  usePilleslutter(ramme)
  const denneUka = startOfWeek(today)
  const maneder = useMemo(() => lop(dager, (x) => x.slice(0, 7)), [dager])
  const uker = useMemo(() => lop(dager, startOfWeek), [dager])
  const ukestart = useMemo(() => new Set(uker.map((u) => u.forste)), [uker])
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  const celle = useCeller(ctx)
  // Musegestene for perioder (#863): bare med en presis peker, og bare når planen og dialogene finnes.
  const innganger = usePeriodeinnganger()
  const gester = useFinPeker() && !!innganger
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
    if (!r || !el) return
    r.scrollTo?.({ left: Math.max(0, el.offsetLeft - (hjorne.current?.offsetWidth ?? 0) - 24), behavior: mykt ? 'smooth' : 'auto' })
  }
  // Ved åpning og når datoen endres: vis den valgte datoen (eller i dag) i året.
  useEffect(() => {
    const mal = dag >= fra && dag <= til ? dag : today >= fra && today <= til ? today : fra
    rullTil(mal, false)
  }, [fra, dag]) // eslint-disable-line react-hooks/exhaustive-deps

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
      </div>
      <div className="helar__flate">
        <div
          className="rutenett-ramme helar__ramme"
          ref={ramme}
          data-rull="0"
          style={skalastil([RADHOYDE, radhoyde], [KOLONNEBREDDE, kolonnebredde])}
        >
          <table
            ref={tabell}
            className="rutenett rutenett--helar"
            onKeyDown={piltaster}
            aria-label={`År ${dato.dagMnd(fra)} ${fra.slice(0, 4)} til ${dato.dagMnd(til)} ${til.slice(0, 4)}`}
          >
            <thead ref={hode} className="helar__tid">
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
              <AktivitetsradRutenett
                dager={dager}
                kompakt
                klasse={(x) => [x === today ? 'idag' : '', startOfWeek(x) === denneUka ? 'denne-uka' : '', ukestart.has(x) ? 'ukestart' : ''].filter(Boolean).join(' ')}
              />
              {ctx.folk.map((p, r) => {
                const infos = dager.map((x) => celle(p, x))
                const plasser = pilleplasser(infos, dager, p.id, ctx, today)
                return (
                  <tr key={p.id} data-periodegester={gester ? '' : undefined}>
                    <th scope="row" className="radhode" data-hint={p.name}>
                      <Avatar navn={p.name} id={p.id} liten />
                      <Personnavn navn={p.name} kort={navn.get(p.id)} />
                    </th>
                    {dager.map((x, k) => {
                      const info = infos[k]!
                      const pille = plasser.get(k)
                      return (
                        <td key={x} className={[celleklasse(info, x, today, startOfWeek(x) === denneUka), ukestart.has(x) ? 'ukestart' : '', pilleklasse(pille)].filter(Boolean).join(' ')}>
                          <button
                            className={pille ? 'celle celle--helar celle--pille' : 'celle celle--helar'}
                            {...cellemal(p, x, info, ctx, { rad: r, kol: k, tabbar: r === 0 && k === startKol, hint: cellehint(info, true, p, x) })}
                          >
                            <Celleinnhold info={info} ctx={ctx} kompakt pille={pille} />
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {gester && innganger ? <Periodegester ramme={ramme} dager={dager} ctx={ctx} celle={celle} innganger={innganger} /> : null}
          {!ctx.folk.length ? <p className="kal__tom">Ingen medarbeidere å vise.</p> : null}
        </div>
        <Radhoydehandtak ramme={ramme} verdi={radhoyde} lagre={settRadhoyde} />
      </div>
    </div>
  )
}
