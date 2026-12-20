/**
 * Dagsvisningen (A-KAL-02): alle medarbeiderne som er med dagen, med status,
 * merknad og tid direkte i listen; ingen egne vaktkort over den. Listen deles
 * inn etter tilstedeværelse (visningsgruppene i fagmiljøets oppsett, som på
 * forsiden) eller etter stilling («Grupper etter»), og sorteres etter de
 * tillatte valgene («Sorter etter»), begge med en bryter; valget lagres på
 * kontoen per fagmiljø (`visningsvalg.ts`). Datoen med år står i
 * verktøylinjen. Gruppene står to og to side om side når bredden tillater
 * det (`.dag__grupper`, #679). Også lesbar på smale flater, der uka blir
 * dagsvisning.
 */
import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Trinnbryter, type Trinnvalg } from '../../../components/Trinnbryter'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, KIkon, Personnavn, useSmal } from '../deler'
import { useFullside } from '../fullside'
import { useKalenderbilde } from '../Kalenderdata'
import { daggrupper, helligdag, kortnavn, personrader, sorter, udekketTekst, type Sortering } from '../visning'
import type { Dagkategori, Visningsvalg } from '../visningsvalg'
import { AktiviteterForDag } from '../../aktiviteter/Kalenderaktiviteter'
import { Andrestatuser, Celleinnhold, cellemal, periodeslutt, piltaster, useCeller } from './celler'

export interface DagvisningProps {
  dag: IsoDate
  ctx: Cellehandlinger
  /** Inndelingen og sorteringen, lagret på kontoen. */
  valg: Visningsvalg['dag']
  endreValg: (dag: Visningsvalg['dag']) => void
}

const KATEGORIER: readonly Trinnvalg<Dagkategori>[] = [
  { verdi: 'tilstede', merke: 'Tilstedeværelse' },
  { verdi: 'stilling', merke: 'Stilling' },
]

/** Sorteringene hver inndeling tillater (personal-design.md §4 Dag). */
const SORTERINGER: Record<Dagkategori, readonly Trinnvalg<Sortering>[]> = {
  stilling: [
    { verdi: 'navn', merke: 'Navn' },
    { verdi: 'status', merke: 'Status' },
  ],
  tilstede: [
    { verdi: 'navn', merke: 'Navn' },
    { verdi: 'stilling', merke: 'Stilling' },
    { verdi: 'status', merke: 'Status' },
  ],
}

export function Dagvisning({ dag, ctx, valg, endreValg }: DagvisningProps) {
  const { state, today } = useKalenderbilde()
  const celle = useCeller(ctx)
  const rules = rulesForDate(state, dag, today)
  const sortering = SORTERINGER[valg.kategori].some((s) => s.verdi === valg.sortering) ? valg.sortering : 'navn'
  const synlig = new Set(ctx.folk.map((p) => p.id))
  const rader = sorter(
    state,
    personrader(state, dag, today, ctx.aktivPaa, ctx.venterad).filter((r) => synlig.has(r.person.id)),
    sortering,
  )
  const grupper = daggrupper(state, rules, rader, valg.kategori)
  const stilling = new Map(state.categories.map((c) => [c.id, c.name]))
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  const dk = ctx.dekning(dag)
  const fri = helligdag(rules, dag)
  // På smale flater står grupperingen og sorteringen i skuffen «Filtre og valg», så listen synes uten rulling (#1111).
  const skuff = useFullside().hurtigplass
  const iSkuffen = useSmal() ? skuff : null
  const valgene = (
    <>
      <div className="dag__valg">
        <span className="dag__valgnavn" aria-hidden="true">
          <KIkon navn="inndeling" /> Grupper etter
        </span>
        <Trinnbryter<Dagkategori> etikett="Grupper etter" valg={KATEGORIER} verdi={valg.kategori} onVelg={(kategori) => endreValg({ ...valg, kategori })} />
      </div>
      <div className="dag__valg">
        <span className="dag__valgnavn" aria-hidden="true">
          <KIkon navn="sorter" /> Sorter etter
        </span>
        <Trinnbryter<Sortering> etikett="Sorter etter" valg={SORTERINGER[valg.kategori]} verdi={sortering} onVelg={(sortering) => endreValg({ ...valg, sortering })} />
      </div>
    </>
  )
  let n = 0
  return (
    <div className="dagvisning">
      {iSkuffen ? createPortal(<div className="dag__verktoy">{valgene}</div>, iSkuffen) : null}
      {iSkuffen && !fri ? null : (
        <div className="dag__verktoy">
          {iSkuffen ? null : valgene}
          {fri ? <span className="dag__fridag">{fri}</span> : null}
        </div>
      )}
      {dk.udekket.length || dk.bemanning ? (
        <p className="dag__udekket" data-bemanning={dk.udekket.length ? undefined : dk.bemanning?.niva}>
          <KIkon navn={dk.udekket.length ? 'udekket' : 'advarsel'} /> {udekketTekst(dk)}
        </p>
      ) : null}
      <div className="dag__grupper" onKeyDown={piltaster}>
        {grupper.map((g) => (
          <section key={g.id} className="dag__gruppe" aria-labelledby={`dag-gruppe-${g.id}`}>
            <h3 className="dag__gruppenavn" id={`dag-gruppe-${g.id}`}>
              {g.navn} <small>{g.personer.length}</small>
            </h3>
            <ul className="dag__liste">
              {g.personer.map((r) => {
                const info = celle(r.person, dag)
                const slutt = periodeslutt(info, r.person, dag, ctx, today)
                const rad = n++
                return (
                  <li key={r.person.id} className={info.type === 'utenfor' ? 'utenfor' : undefined}>
                    <button className="dag__rad" {...cellemal(r.person, dag, slutt ? { ...info, tekst: `${info.tekst}, ${slutt}` } : info, ctx, { rad, kol: 0 })}>
                      <Avatar navn={r.person.name} id={r.person.id} />
                      <span className="dag__navn">
                        <Personnavn navn={r.person.name} kort={navn.get(r.person.id)} />
                        <small>{stilling.get(r.person.categoryId)}</small>
                      </span>
                      <span className="dag__status">
                        <Celleinnhold info={info} ctx={ctx} tekst />
                        {slutt ? <span className="dag__slutt">{slutt}</span> : null}
                        {info.type === 'status' ? <Andrestatuser info={info} ctx={ctx} hele /> : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {!grupper.length ? <p className="kal__tom">Ingen medarbeidere å vise.</p> : null}
      </div>
      <AktiviteterForDag dag={dag} />
    </div>
  )
}
