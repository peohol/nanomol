/**
 * Aktivitetene for én dag i en celle i uka, måneden eller tidslinjen (§10.4):
 * piller, kategoriindikator eller totalantall etter plassen
 * (`komprimering.ts`), den felles boblen ved peker og fokus, og «+» for en
 * ny aktivitet i uka og tidslinjen, også når dagen har aktiviteter og på en
 * tidligere dato (§13). I måneden står «+» på datolinjen (`NyAktivitet`).
 *
 * Cellen måles (bredden i rem) så formen følger både skjermen og
 * skriftstørrelsen; tidslinjen har alltid totalantallet og måles ikke.
 */
import { useCallback, useRef, useState } from 'react'
import type { IsoDate } from '@delt/personal/types'
import { KIkon } from '../../kalender/deler'
import { dato } from '../../kalender/visning'
import { forekomstvalg } from '../Aktivitetsvindu'
import { bobleattributter } from './Aktivitetsboble'
import { Aktivitetspille, Kategoriindikator, Totalindikator, type Celleform } from './Aktivitetspille'
import { useAktivitetsflate } from './flate'
import { aktivitetsform } from './komprimering'

// --- Målingen ------------------------------------------------------------------------------

type Maaler = (bredde: number) => void
const maalere = new Map<Element, Maaler>()
let iakttaker: ResizeObserver | null = null

/** Én felles iakttaker for alle cellene, ikke én per celle. */
function iakt(el: Element, maal: Maaler) {
  if (typeof ResizeObserver !== 'function') return
  iakttaker ??= new ResizeObserver((oppforinger) => {
    for (const o of oppforinger) maalere.get(o.target)?.(o.contentRect.width)
  })
  maalere.set(el, maal)
  iakttaker.observe(el)
}

function slipp(el: Element) {
  maalere.delete(el)
  iakttaker?.unobserve(el)
}

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

/** Bredden (rem) på elementet `ref` settes på, eller `undefined` før det er målt. */
export function usePlass(): [(el: HTMLElement | null) => void, number | undefined] {
  const [plass, settPlass] = useState<number>()
  const forrige = useRef<HTMLElement | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    if (forrige.current) slipp(forrige.current)
    forrige.current = el
    if (!el) return
    const maal = (bredde: number) => {
      const r = Math.round((bredde / rem()) * 100) / 100
      settPlass((p) => (p === r ? p : r))
    }
    maal(el.clientWidth)
    iakt(el, maal)
  }, [])
  return [ref, plass]
}

// --- Cellen --------------------------------------------------------------------------------

/**
 * «+» for en ny aktivitet på dagen, med aktivitetsikonet, så den skilles fra
 * «+» for en status. `liten`: ved siden av dagens aktiviteter; ellers fyller
 * den den tomme cellen. Uten `tabbar` (tidslinjen, med hundrevis av dager) nås
 * den med peker og trykk, og dagslista har knappen. `className` gir knappen
 * andre klasser, som på månedens datolinje ved siden av statusens «+».
 */
export function NyAktivitet({ dag, liten, tabbar = true, className }: { dag: IsoDate; liten?: boolean; tabbar?: boolean; className?: string }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  return (
    <button
      type="button"
      className={className ?? `kalakt__ny${liten ? ' kalakt__ny--liten' : ''}`}
      tabIndex={tabbar ? undefined : -1}
      data-hint={`Ny aktivitet ${dato.langAar(dag)}`}
      aria-label={`Ny aktivitet, ${dato.langAar(dag)}`}
      onClick={(e) => {
        e.stopPropagation()
        flate.apne({ slag: 'ny', dato: dag })
      }}
    >
      <span className="kalakt__pluss" aria-hidden="true">
        +
      </span>
      <KIkon navn="aktiviteter" storrelse="ui" />
    </button>
  )
}

/** Aktivitetene på dagen i cellen, eller «+» alene i en tom dag i uka og tidslinjen. */
export function Aktivitetsdag({ dag, form }: { dag: IsoDate; form: Celleform }) {
  const flate = useAktivitetsflate()
  const [ref, plass] = usePlass()
  if (!flate) return null
  const liste = flate.paDag(dag)
  const tidslinje = form === 'tidslinje'
  const vis = aktivitetsform(liste, plass, tidslinje)
  if (vis.slag === 'tom') return form === 'maned' ? null : <NyAktivitet dag={dag} tabbar={!tidslinje} />
  const visDag = () => flate.visDag(dag)
  // I uka står «+» i samme flyt som aktivitetene: ved siden av når det er plass, ellers på linjen under.
  return (
    <div className={`kalakt__celle kalakt__celle--${form}`} ref={tidslinje ? undefined : ref}>
      <div className="kalakt__innhold" {...bobleattributter(dag, liste)}>
        {vis.slag === 'piller' ? (
          vis.forekomster.map((f) => <Aktivitetspille key={f.id} forekomst={f} dag={dag} form={form} onApne={(x) => flate.apne(forekomstvalg(x))} />)
        ) : vis.slag === 'kategorier' ? (
          <Kategoriindikator dag={dag} kategorier={vis.kategorier} antall={vis.antall} form={form} onApne={visDag} />
        ) : (
          <Totalindikator dag={dag} antall={vis.antall} form={form} onApne={visDag} />
        )}
      </div>
      {form === 'uke' ? <NyAktivitet dag={dag} liten /> : null}
    </div>
  )
}
