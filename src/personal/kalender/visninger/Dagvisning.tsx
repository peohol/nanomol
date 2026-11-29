/**
 * Dagsvisningen (A-KAL-02): alle medarbeiderne som er med dagen, med status,
 * merknad og tid direkte i listen; ingen egne vaktkort over den. Listen deles
 * inn etter tilstedeværelse (visningsgruppene i fagmiljøets oppsett, som på
 * forsiden) eller etter stilling, og sorteres etter de tillatte valgene; valget
 * lagres på kontoen per fagmiljø (`visningsvalg.ts`). Datoen med år står i
 * verktøylinjen. Også lesbar på smale flater, der uka blir dagsvisning.
 */
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Trinnbryter } from '../../../components/Trinnbryter'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, KIkon } from '../deler'
import { useKalender } from '../Kalenderdata'
import { daggrupper, helligdag, personrader, sorter, udekketTekst, type Sortering } from '../visning'
import type { Dagkategori, Visningsvalg } from '../visningsvalg'
import { Celleinnhold, cellemal, piltaster, useCeller } from './celler'

export interface DagvisningProps {
  dag: IsoDate
  ctx: Cellehandlinger
  /** Inndelingen og sorteringen, lagret på kontoen. */
  valg: Visningsvalg['dag']
  endreValg: (dag: Visningsvalg['dag']) => void
}

const KATEGORIER: readonly { verdi: Dagkategori; merke: string }[] = [
  { verdi: 'tilstede', merke: 'Tilstedeværelse' },
  { verdi: 'stilling', merke: 'Stilling' },
]

/** Sorteringene hver inndeling tillater (personal-design.md §4 Dag). */
const SORTERINGER: Record<Dagkategori, readonly { verdi: Sortering; tekst: string }[]> = {
  stilling: [
    { verdi: 'navn', tekst: 'Navn' },
    { verdi: 'status', tekst: 'Status' },
  ],
  tilstede: [
    { verdi: 'navn', tekst: 'Navn' },
    { verdi: 'stilling', tekst: 'Stilling' },
    { verdi: 'status', tekst: 'Status' },
  ],
}

export function Dagvisning({ dag, ctx, valg, endreValg }: DagvisningProps) {
  const { state, today } = useKalender()
  const celle = useCeller(ctx)
  const rules = rulesForDate(state, dag, today)
  const sortering = SORTERINGER[valg.kategori].some((s) => s.verdi === valg.sortering) ? valg.sortering : 'navn'
  const synlig = new Set(ctx.folk.map((p) => p.id))
  const rader = sorter(
    state,
    personrader(state, dag, today, ctx.aktivPaa).filter((r) => synlig.has(r.person.id)),
    sortering,
  )
  const grupper = daggrupper(state, rules, rader, valg.kategori)
  const stilling = new Map(state.categories.map((c) => [c.id, c.name]))
  const dk = ctx.dekning(dag)
  const fri = helligdag(rules, dag)
  let n = 0
  return (
    <div className="dagvisning">
      <div className="dag__verktoy">
        <Trinnbryter<Dagkategori> etikett="Del inn etter" valg={KATEGORIER} verdi={valg.kategori} onVelg={(kategori) => endreValg({ ...valg, kategori })} />
        <label className="dag__sortering">
          <span>Sorter etter</span>
          <select className="felt__inndata" value={sortering} onChange={(e) => endreValg({ ...valg, sortering: e.target.value as Sortering })}>
            {SORTERINGER[valg.kategori].map((s) => (
              <option key={s.verdi} value={s.verdi}>
                {s.tekst}
              </option>
            ))}
          </select>
        </label>
        {fri ? <span className="dag__fridag">{fri}</span> : null}
      </div>
      {dk.udekket.length ? (
        <p className="dag__udekket">
          <KIkon navn="udekket" /> {udekketTekst(dk)}
        </p>
      ) : null}
      {dk.upublisert && dk.slots.length ? <p className="dag__upublisert">Vaktene er ikke publisert ennå.</p> : null}
      <div className="dag__grupper" onKeyDown={piltaster}>
        {grupper.map((g) => (
          <section key={g.id} className="dag__gruppe" aria-labelledby={`dag-gruppe-${g.id}`}>
            <h3 className="dag__gruppenavn" id={`dag-gruppe-${g.id}`}>
              {g.navn} <small>{g.personer.length}</small>
            </h3>
            <ul className="dag__liste">
              {g.personer.map((r) => {
                const info = celle(r.person, dag)
                const rad = n++
                return (
                  <li key={r.person.id} className={info.type === 'utenfor' ? 'utenfor' : undefined}>
                    <button className="dag__rad" {...cellemal(r.person, dag, info, ctx, { rad, kol: 0 })}>
                      <Avatar navn={r.person.name} />
                      <span className="dag__navn">
                        {r.person.name}
                        <small>{stilling.get(r.person.categoryId)}</small>
                      </span>
                      <span className="dag__status">
                        <Celleinnhold info={info} ctx={ctx} tekst />
                        {info.type === 'status' && info.detalj ? <span className="dag__detalj">{info.detalj}</span> : null}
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
    </div>
  )
}
