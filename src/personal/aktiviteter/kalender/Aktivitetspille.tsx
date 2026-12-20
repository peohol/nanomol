/**
 * Pillene og indikatorene for aktivitetene i en celle (§10.4). De bruker
 * statuspillenes egne regler for høyde, typografi, luft, avrunding og
 * ikonstørrelse (`kalendermerke` i uka, `mkort` i måneden,
 * `kalendermerke--kompakt` i tidslinjen, `statusikon`), med aktivitetens egen
 * farge (`kalakt__pille`), og er
 * innholdsbrede opp til cellens bredde, med ellips for en lang tittel.
 *
 * - `Aktivitetspille`: ikon og tittel; et trykk åpner aktiviteten.
 * - `Kategoriindikator`: ikon og antall for hver kategori; et trykk åpner dagslista.
 * - `Totalindikator`: bare antallet; et trykk åpner dagslista.
 */
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { KIkon, type Kikonnavn } from '../../kalender/deler'
import { dato } from '../../kalender/visning'
import { kategoriikon } from '../visning'
import { tidPaDag } from './Aktivitetsboble'
import type { Kategoritall } from './komprimering'

/** Visningen cellen står i. */
export type Celleform = 'uke' | 'maned' | 'tidslinje'

/** Statuspillenes klasser i hver visning, som aktivitetspillene låner formen fra. */
const PILLEKLASSE: Record<Celleform, string> = {
  uke: 'kalendermerke',
  maned: 'mkort',
  tidslinje: 'kalendermerke kalendermerke--kompakt',
}

const klasse = (form: Celleform, ekstra: string) => `${PILLEKLASSE[form]} kalakt__pille ${ekstra}`

/** Ikonet i statuspillenes størrelse (`statusikon`, 1,25 em av pillens skrift). */
const Pilleikon = ({ navn }: { navn: Kikonnavn }) => (
  <span className="statusikon">
    <KIkon navn={navn} />
  </span>
)

const aktiviteter = (n: number) => `${n} ${n === 1 ? 'aktivitet' : 'aktiviteter'}`

export function Aktivitetspille({ forekomst: f, dag, form, onApne }: { forekomst: Aktivitetsforekomst; dag: IsoDate; form: Celleform; onApne: (f: Aktivitetsforekomst) => void }) {
  return (
    <button
      type="button"
      className={klasse(form, 'kalakt__brikke')}
      // Synlig for alle, men gjelder ikke den innloggede (#828): dempet.
      data-andres={f.gjelder_meg === false ? '' : undefined}
      // Den som kan endre aktiviteten, kan dra den til en annen dag (#828, `flytting/`).
      data-flytt-aktivitet={f.kan_endre ? f.id : undefined}
      data-flytt-dag={f.kan_endre ? dag : undefined}
      aria-label={`${f.tittel}, ${tidPaDag(f, dag)}, ${f.kategori.navn}${f.gjelder_meg === false ? ', gjelder ikke deg' : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onApne(f)
      }}
    >
      <Pilleikon navn={kategoriikon(f.kategori)} />
      <span className="kalakt__tittel">{f.tittel}</span>
    </button>
  )
}

/** Hvor mange og i hvilke kategorier, for skjermlesere. */
const telling = (dag: IsoDate, antall: number, kategorier?: readonly Kategoritall[]) =>
  [`${aktiviteter(antall)}, ${dato.langAar(dag)}`, kategorier?.map((k) => `${k.antall} ${k.kategori.navn}`).join(', ')].filter(Boolean).join(': ')

export function Kategoriindikator({ dag, kategorier, antall, form, onApne }: { dag: IsoDate; kategorier: readonly Kategoritall[]; antall: number; form: Celleform; onApne: () => void }) {
  return (
    <button type="button" className={klasse(form, 'kalakt__kategorier')} aria-label={`${telling(dag, antall, kategorier)}. Vis dagen`} onClick={stopp(onApne)}>
      {kategorier.map((k) => (
        <span key={k.kategori.nokkel} className="kalakt__kategori">
          <Pilleikon navn={kategoriikon(k.kategori)} />
          <span>{k.antall}</span>
        </span>
      ))}
    </button>
  )
}

export function Totalindikator({ dag, antall, form, onApne }: { dag: IsoDate; antall: number; form: Celleform; onApne: () => void }) {
  return (
    <button type="button" className={klasse(form, 'kalakt__total')} aria-label={`${telling(dag, antall)}. Vis dagen`} onClick={stopp(onApne)}>
      {form === 'tidslinje' ? null : <Pilleikon navn="aktiviteter" />}
      <span className="kalakt__antall">{antall}</span>
    </button>
  )
}

const stopp = (f: () => void) => (e: React.MouseEvent) => {
  e.stopPropagation()
  f()
}
