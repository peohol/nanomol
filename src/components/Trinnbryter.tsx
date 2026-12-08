import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { Ikon } from './ikon/Ikon'
import type { Ikonnavn } from './ikon/register'
import { Shortcut } from './Shortcut'

/** Ett valg på bryteren: verdien det står for og merket som vises. */
export interface Trinnvalg<T> {
  verdi: T
  merke: string
  /** Vises i stedet for merket, som da blir tipset ved pekeren. */
  ikon?: Ikonnavn
  /**
   * Står foran merket, som et ikon fra en modul (som kategoriene i
   * personalkalenderen). Rekker ikke plassen til symbol og merke på én linje,
   * viker det ene av dem (`vedTrangt`).
   */
  symbol?: ReactNode
  /** Det skjermlesere sier, når det trengs mer enn merket (som «Følg system» for «System»). */
  navn?: string
  /**
   * Hurtigtasten som velger valget, som merke etter teksten («Dag [D]»). Står
   * bare med «Vis hurtigtaster» (`Shortcut`); selve tasten håndterer den som
   * eier bryteren.
   */
  tast?: string | undefined
}

export interface TrinnbryterProps<T> {
  /** Navnet skjermlesere oppgir. */
  etikett: string
  /** Valgene fra venstre mot høyre. */
  valg: readonly Trinnvalg<T>[]
  /** Står den på en verdi som ikke er blant valgene, står knotten på ingen av dem. */
  verdi: T
  onVelg: (verdi: T) => void
  /** Id-en til en tekst som beskriver valget nærmere for skjermlesere (`aria-describedby`). */
  beskrivelse?: string | undefined
  /** Valget kan ikke endres (som mens et skjema lagres). */
  disabled?: boolean | undefined
  /**
   * Hva som blir stående når valgene med symbol ikke får plass på én linje:
   * `merker` (standard) skjuler symbolene, og merkene kan brytes som ellers;
   * `symboler` skjuler merkene, som da blir tipset ved pekeren. Bare symboler
   * passer der de samme symbolene står forklart rett ved (som et filter over
   * kort med de samme ikonene), aldri i et skjema der valget må kunne leses.
   */
  vedTrangt?: Trangt | undefined
}

/** Det som blir stående når det er trangt (`TrinnbryterProps.vedTrangt`). */
export type Trangt = 'merker' | 'symboler'

/** Hvor mange piksler pekeren må flytte seg før et trykk blir et drag. */
const DRAGTERSKEL = 4

/** Valget som ligger ved `x`, målt fra venstre kant av valgene. Utenfor bryteren er det nærmeste. */
export function trinnVed(x: number, trinnbredde: number, antall: number): number {
  if (!(trinnbredde > 0)) return 0
  return Math.min(antall - 1, Math.max(0, Math.floor(x / trinnbredde)))
}

/** Hvor valgene begynner i vinduet, og hvor bredt hvert av dem er. */
function maal(spor: HTMLElement, antall: number) {
  const rute = spor.getBoundingClientRect()
  const stil = getComputedStyle(spor)
  const px = (verdi: string) => parseFloat(verdi) || 0
  const venstrekant = px(stil.borderLeftWidth) + px(stil.paddingLeft)
  const hoyrekant = px(stil.borderRightWidth) + px(stil.paddingRight)
  return { venstre: rute.left + venstrekant, trinnbredde: (rute.width - venstrekant - hoyrekant) / antall }
}

/**
 * Om det er trangt: når valgene med symbol og merke ikke får plass på én
 * linje i flaten bryteren står i. Valgene er like brede, så bryteren trenger
 * det bredeste valget så mange ganger som det er valg. Symbolene og merkene
 * måles i full bredde også når det ene er skjult eller merket er brutt
 * (`data-maaler` holder merkene på én linje mens det måles), så bryteren ikke
 * vipper fram og tilbake. Uten symboler, eller uten `ResizeObserver`, er det
 * aldri trangt.
 */
function useTrangt(rot: RefObject<HTMLDivElement | null>, medSymboler: boolean): boolean {
  const [bare, setBare] = useState(false)
  useLayoutEffect(() => {
    const el = rot.current
    const flate = el?.parentElement
    if (!medSymboler || !el || !flate || typeof ResizeObserver !== 'function') return setBare(false)
    const mal = () => {
      const spor = el.querySelector<HTMLElement>('.trinnbryter__spor')
      const valg = [...el.querySelectorAll<HTMLElement>('.trinnbryter__valg')]
      if (!spor || !valg.length) return
      el.setAttribute('data-maaler', '')
      const px = (v: string) => parseFloat(v) || 0
      const s = getComputedStyle(spor)
      const v = getComputedStyle(valg[0]!)
      const bredest = Math.max(
        ...valg.map((x) => {
          const symbol = x.querySelector<HTMLElement>('.trinnbryter__symbol')
          const merke = x.querySelector<HTMLElement>('.trinnbryter__merke')
          return (symbol?.offsetWidth ?? 0) + (symbol && merke ? px(v.columnGap) : 0) + (merke?.scrollWidth ?? 0)
        }),
      )
      el.removeAttribute('data-maaler')
      const trenger =
        valg.length * (bredest + px(v.paddingLeft) + px(v.paddingRight)) + px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth)
      const f = getComputedStyle(flate)
      const plass = flate.clientWidth - px(f.paddingLeft) - px(f.paddingRight)
      setBare(plass > 0 && trenger > plass + 0.5)
    }
    mal()
    const observator = new ResizeObserver(mal)
    observator.observe(flate)
    return () => observator.disconnect()
  }, [rot, medSymboler])
  return bare
}

interface Grep {
  peker: number
  startX: number
  /** Hvor langt fra midten av knotten den ble grepet, så den ikke rykker når draget begynner. */
  forskyvning: number
  drar: boolean
}

/**
 * En bryter med noen få faste valg side om side, der en knott glir til valget
 * som står. Et valg velges ved å trykke på det, eller ved å dra knotten dit;
 * slippes den mellom to valg, legger den seg på det nærmeste.
 *
 * Tastaturet og skjermleserne har en vanlig skala under bryteren: den er
 * usynlig, men tar imot fokus, og piltastene, Home og End flytter den ett
 * valg av gangen, som før. Den melder valget med merket (`aria-valuetext`).
 * Samme mønster som `.bryter`, der avkryssingen ligger usynlig i bryteren.
 * For tastereglene er den en skala, så mellomrom og `Enter` bekrefter som
 * ellers i fortolkningen (`src/domain/tastatur.ts`).
 *
 * Et valg kan ha et symbol foran merket. Alt som kan stå, står fra start, så
 * bryteren aldri endrer bredde når valget byttes; rekker ikke plassen, viker
 * symbolene eller merkene (`vedTrangt`, `useTrangt`). Dette er appens eneste bryter for ett
 * valg blant noen få, også i personalkalenderen.
 *
 * Bevegelsene følger fartstokenene, så de står stille ved redusert bevegelse.
 */
export function Trinnbryter<T>({ etikett, valg, verdi, onVelg, beskrivelse, disabled, vedTrangt = 'merker' }: TrinnbryterProps<T>) {
  const rot = useRef<HTMLDivElement>(null)
  const felt = useRef<HTMLInputElement>(null)
  const medSymboler = valg.some((v) => v.symbol)
  const trangt = useTrangt(rot, medSymboler)
  const bareSymboler = trangt && vedTrangt === 'symboler'
  const grep = useRef<Grep | null>(null)
  // Hvor knotten står mens den dras, i piksler fra første valg. Ellers står den på valget.
  const [dratt, setDratt] = useState<number | null>(null)
  // Sant når fokus kom fra pekeren. Da står ikke fokusringen før tastaturet tas i bruk.
  const [pekerfokus, setPekerfokus] = useState(false)

  const valgt = valg.findIndex((v) => Object.is(v.verdi, verdi))
  const velg = (indeks: number) => {
    const neste = valg[indeks]
    if (neste && indeks !== valgt && !disabled) onVelg(neste.verdi)
  }

  const slipp = () => {
    grep.current = null
    setDratt(null)
  }

  const paaNed = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || disabled) return
    // Fokus flyttes til skalaen, så tastaturet tar over der pekeren slapp.
    event.preventDefault()
    setPekerfokus(true)
    felt.current?.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const { venstre, trinnbredde } = maal(event.currentTarget, valg.length)
    const x = event.clientX - venstre
    const paaKnotten = valgt >= 0 && trinnVed(x, trinnbredde, valg.length) === valgt
    grep.current = {
      peker: event.pointerId,
      startX: event.clientX,
      forskyvning: paaKnotten ? x - (valgt + 0.5) * trinnbredde : 0,
      drar: false,
    }
  }

  const paaFlytt = (event: PointerEvent<HTMLDivElement>) => {
    const g = grep.current
    if (!g || g.peker !== event.pointerId) return
    if (!g.drar && Math.abs(event.clientX - g.startX) < DRAGTERSKEL) return
    g.drar = true
    const { venstre, trinnbredde } = maal(event.currentTarget, valg.length)
    const halv = trinnbredde / 2
    const midt = Math.min(
      valg.length * trinnbredde - halv,
      Math.max(halv, event.clientX - venstre - g.forskyvning),
    )
    setDratt(midt - halv)
    velg(trinnVed(midt, trinnbredde, valg.length))
  }

  const paaOpp = (event: PointerEvent<HTMLDivElement>) => {
    const g = grep.current
    if (!g || g.peker !== event.pointerId) return
    // Et trykk uten drag velger det som står under pekeren; draget har alt valgt underveis.
    if (!g.drar) {
      const { venstre, trinnbredde } = maal(event.currentTarget, valg.length)
      velg(trinnVed(event.clientX - venstre, trinnbredde, valg.length))
    }
    slipp()
  }

  const stil = { '--antall': valg.length, '--trinn': Math.max(valgt, 0) } as CSSProperties

  return (
    <div
      ref={rot}
      className={['trinnbryter', dratt !== null && 'trinnbryter--drar', pekerfokus && 'trinnbryter--peker']
        .filter(Boolean)
        .join(' ')}
      style={stil}
      data-trangt={trangt ? vedTrangt : undefined}
      aria-disabled={disabled || undefined}
    >
      <input
        ref={felt}
        className="trinnbryter__felt"
        type="range"
        min={0}
        max={valg.length - 1}
        step={1}
        value={valgt}
        aria-label={etikett}
        aria-describedby={beskrivelse}
        aria-valuetext={valg[valgt] && (valg[valgt].navn ?? valg[valgt].merke)}
        disabled={disabled}
        onChange={(e) => velg(Number(e.target.value))}
        onKeyDown={() => setPekerfokus(false)}
        onBlur={() => setPekerfokus(false)}
      />
      {/* Merkene er rene ledetekster for øyet — skalaen over melder selv
          hvilket valg som står. */}
      <div
        className="trinnbryter__spor"
        aria-hidden="true"
        onPointerDown={paaNed}
        onPointerMove={paaFlytt}
        onPointerUp={paaOpp}
        onPointerCancel={slipp}
        onLostPointerCapture={slipp}
      >
        {valgt >= 0 && (
          <span
            className="trinnbryter__knott"
            style={dratt === null ? undefined : { transform: `translateX(${dratt}px)` }}
          />
        )}
        {valg.map((v, i) => (
          <span
            key={v.merke}
            className={`trinnbryter__valg${i === valgt ? ' trinnbryter__valg--valgt' : ''}`}
            title={v.ikon || (bareSymboler && v.symbol) ? (v.navn ?? v.merke) : undefined}
            // Ikonet spiller når pekeren kommer til sitt eget valg.
            data-ih={v.ikon || v.symbol ? '' : undefined}
          >
            {v.ikon || v.symbol ? (
              // På knotten står ikonet i fargene fra mørkt tema (i mørkt tema i aksentens egen farge, skjema.css).
              <span className="trinnbryter__symbol" data-tema={i === valgt ? 'moerkt' : undefined}>
                {v.ikon ? <Ikon navn={v.ikon} storrelse="ui" /> : v.symbol}
              </span>
            ) : null}
            {/* Med symboler står merket for seg, så det kan måles og skjules (`useTrangt`). */}
            {v.ikon ? null : medSymboler ? <span className="trinnbryter__merke">{v.merke}</span> : v.merke}
            {v.tast ? <Shortcut>{v.tast}</Shortcut> : null}
          </span>
        ))}
      </div>
    </div>
  )
}
