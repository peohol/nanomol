/**
 * Ukevisningen (A-KAL-03): medarbeiderne i rader og dagene i kolonner, med
 * faste navn og datooverskrifter. Hver datooverskrift har kort måned
 * («Man 28 des», «Fre 1 jan»), så uka er entydig også ved årsskiftet; tittelen
 * «Uke N» står i verktøylinjen. Dagens kolonne er markert med kant og fyll,
 * og udekket behov med rød overskrift og tekst.
 *
 * Tilstøtende dager i den samme fraværsperioden eller gjentakelsen står som én
 * lang pille med pil og slutten når den går videre (#843, `Pilledel`), og den
 * som er borte alle fagmiljøets arbeidsdager i uka, står nederst under «Borte
 * hele uken» (bare ønsker om fri flytter ingen). Egen rad står alltid øverst
 * og er fremhevet, også når man selv er borte hele uka (#901).
 */
import { useMemo } from 'react'
import { addDays, eachDay, isoWeek } from '@delt/personal/dates'
import { isAbsence } from '@delt/personal/catalog'
import { fravaerendeAlle } from '@delt/personal/forlop'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate, Person } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, Personnavn } from '../deler'
import { useKalenderbilde } from '../Kalenderdata'
import { dato, erArbeidsdag, helligdag, kortnavn, megForst, ukedagDato } from '../visning'
import { AktivitetsradRutenett } from '../../aktiviteter/Kalenderaktiviteter'
import { celleklasse, Celleinnhold, cellehint, cellemal, datoEtikett, Bemanningsmerke, Dekningsprikker, pilleklasse, pilleplasser, piltaster, Udekket, useCeller, useNavnekolonne, usePilleslutter, useTilpassedeStatusmerker } from './celler'
import { useFullside } from '../fullside'
import { useFastHode } from './rammehode'
import { Radhoydehandtak, skalastil, UKEHOYDE, useNavnezoom, useSkala, useTilpassetHoyde } from './tidslinjeskala'

export function Ukevisning({ fra, ctx }: { fra: IsoDate; ctx: Cellehandlinger }) {
  const { state, today, meg } = useKalenderbilde()
  const til = addDays(fra, 6)
  const dager = eachDay(fra, til).filter(ctx.vises)
  const celle = useCeller(ctx)
  const { ramme, hjorne } = useNavnekolonne()
  usePilleslutter(ramme)
  useTilpassedeStatusmerker(ramme)
  // I vanlig visning ruller siden loddrett, og overskriftene følger med; i fullsidevisningen fyller radene høyden til
  // radhøyden justeres for hånd (i navnekolonnen, eller med tastaturet i håndtaket nederst, som ellers er skjult, #915),
  // som huskes på enheten (#902), og blir aldri lavere enn det (#910).
  const fullside = useFullside()
  const [hoyde, lagreHoyde] = useSkala(UKEHOYDE)
  const settHoyde = (ny: number) => {
    lagreHoyde(ny)
    fullside.settTilpass(false)
  }
  useTilpassetHoyde(ramme, UKEHOYDE, fullside.aktiv, fullside.tilpass ? null : hoyde, fullside.aktiv ? hoyde : null)
  useNavnezoom(ramme, UKEHOYDE, fullside.aktiv, settHoyde)
  useFastHode(ramme, !fullside.aktiv)
  const stilling = new Map(state.categories.map((c) => [c.id, c.short]))
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  // Én celle i rutenettet tas med Tab (dagens kolonne når den vises); piltastene tar resten.
  const startKol = Math.max(0, dager.indexOf(today))
  // Fagmiljøets arbeidsdager i uka (også de som er skjult), og de som er borte alle av dem, nederst.
  const arbeidsdager = eachDay(fra, til).filter((x) => erArbeidsdag(rulesForDate(state, x, today), x))
  const borte = (p: Person) =>
    fravaerendeAlle(arbeidsdager, (x) => {
      const info = celle(p, x)
      if (info.type !== 'status' || !isAbsence(info.def)) return undefined
      return info.def.wish ? 'onske' : 'fravaer'
    })
  const folk = megForst(ctx.folk, meg)
  const vanlige = folk.filter((p) => p.id === meg || !borte(p))
  const helUke = folk.filter((p) => p.id !== meg && borte(p))
  const rader = [...vanlige, ...helUke]

  const rad = (p: Person, r: number) => {
    const infos = dager.map((x) => celle(p, x))
    const plasser = pilleplasser(infos, dager, p.id, ctx, today)
    return (
      <tr key={p.id} data-meg={p.id === meg ? '' : undefined}>
        {/* Hele navnet ved pekeren bare når det synlige er kortere (personal-design.md §2). */}
        <th scope="row" className="radhode" data-hint={navn.get(p.id) !== p.name ? p.name : undefined}>
          <Avatar navn={p.name} id={p.id} />
          <span>
            <Personnavn navn={p.name} kort={navn.get(p.id)} />
            <small>{stilling.get(p.categoryId)}</small>
          </span>
        </th>
        {dager.map((x, k) => {
          const info = infos[k]!
          const pille = plasser.get(k)
          return (
            <td key={x} className={[celleklasse(info, x, today), pilleklasse(pille)].filter(Boolean).join(' ') || undefined}>
              <button
                className={pille ? 'celle celle--pille' : 'celle'}
                {...cellemal(p, x, info, ctx, { rad: r, kol: k, tabbar: r === 0 && k === startKol, hint: cellehint(info, { pille }, ctx) })}
              >
                <Celleinnhold info={info} ctx={ctx} pille={pille} />
              </button>
            </td>
          )
        })}
      </tr>
    )
  }
  return (
    <div className="rutenett-flate">
      <div className="rutenett-ramme" ref={ramme} data-rull="0" style={fullside.aktiv ? skalastil([UKEHOYDE, hoyde]) : undefined}>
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
                    data-bemanning={dk.bemanning?.niva}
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
                    <Bemanningsmerke d={dk} />
                    <Dekningsprikker d={dk} />
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            <AktivitetsradRutenett dager={dager} klasse={(x) => (x === today ? 'idag' : '')} />
            {vanlige.map((p) => rad(p, rader.indexOf(p)))}
            {helUke.length ? (
              <tr className="rutenett__skille">
                <th scope="rowgroup" colSpan={dager.length + 1}>
                  Borte hele uken
                </th>
              </tr>
            ) : null}
            {helUke.map((p) => rad(p, rader.indexOf(p)))}
          </tbody>
        </table>
        {!ctx.folk.length ? <p className="kal__tom">Ingen medarbeidere å vise.</p> : null}
      </div>
      {fullside.aktiv ? (
        <Radhoydehandtak ramme={ramme} verdi={hoyde} lagre={settHoyde} skala={UKEHOYDE} basis="var(--kal-celle-hoyde)" etikett="Radhøyde i uka" />
      ) : null}
    </div>
  )
}
