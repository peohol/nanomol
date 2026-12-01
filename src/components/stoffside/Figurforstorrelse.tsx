import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../Button'
import { Ikonknapp } from '../Ikonknapp'
import { Modallag } from '../Modallag'
import type { Naturligstorrelse } from '../../faginnhold/svg'
import type { Vistfigur } from './Figurbilde'

/**
 * Figuren i full størrelse, når den trykkes på i lesemodus: et modalt lag
 * som fyller skjermen (hele skjermen på mobil), med hele figuren først, og
 * bildeteksten med referansene under.
 *
 * Figuren kan forstørres med knappene, med Ctrl/⌘ og musehjulet eller to
 * fingre på styreflaten, med to fingre på berøringsskjermen, med dobbeltklikk
 * og med tastene + og −; 0 viser hele figuren igjen. En forstørret figur
 * flyttes ved å dra, med musehjulet og med piltastene. Figuren tegnes i den
 * størrelsen den vises i, så strekene er skarpe også forstørret: en SVG
 * tegnes på nytt, ikke strukket.
 */

/** Hvor mye mer enn hele figuren den kan forstørres. */
const MEST = 10
/** Den lengste siden figuren tegnes med, så en stor forstørrelse ikke blir et enormt bilde. */
const STORST_PIKSLER = 16_000
/** Ett trykk på + eller −. */
const STEG = 1.5
/** Luften rundt hele figuren, så den ikke står helt ut i kanten av flaten. */
const LUFT = 16

/** Et punkt i figuren (andeler av bredden og høyden) som skal bli stående under et punkt i flaten. */
interface Anker {
  fx: number
  fy: number
  px: number
  py: number
}

const mellom = (min: number, v: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * Hele figuren i flaten, med luft rundt og forholdet bevart, også når den er
 * mange tusen ganger høyere enn bred: den smale siden kan bli under en piksel.
 */
function helFigur(naturlig: Naturligstorrelse, plass: { bredde: number; hoyde: number }): { bredde: number; hoyde: number } {
  const forhold = naturlig.bredde / naturlig.hoyde
  const bredde = Math.max(0, plass.bredde - 2 * LUFT)
  const hoyde = Math.max(0, plass.hoyde - 2 * LUFT)
  return bredde / hoyde < forhold ? { bredde, hoyde: bredde / forhold } : { bredde: hoyde * forhold, hoyde }
}

/** Andelen av `side` som `fra` er; 0 når siden ikke har noen størrelse ennå. */
const andel = (fra: number, side: number) => (side > 0 ? mellom(0, fra / side, 1) : 0.5)

export function Figurforstorrelse({
  figur,
  bildetekst,
  onLukk,
}: {
  figur: Vistfigur
  /** Bildeteksten med referansene, slik den står under figuren. */
  bildetekst: ReactNode | null
  onLukk: () => void
}) {
  const flate = useRef<HTMLDivElement>(null)
  const bilde = useRef<HTMLImageElement>(null)
  const [plass, setPlass] = useState<{ bredde: number; hoyde: number } | null>(null)
  /** 1 er hele figuren i flaten. */
  const [skala, setSkala] = useState(1)
  const anker = useRef<Anker | null>(null)

  // Flaten endrer størrelse med vinduet og når telefonen snus.
  useLayoutEffect(() => {
    const el = flate.current
    if (!el) return
    const mal = () => setPlass({ bredde: el.clientWidth, hoyde: el.clientHeight })
    mal()
    if (typeof ResizeObserver === 'undefined') return
    const vakt = new ResizeObserver(mal)
    vakt.observe(el)
    return () => vakt.disconnect()
  }, [])

  const hel = plass && helFigur(figur.naturlig, plass)
  const mest = hel ? Math.max(1, Math.min(MEST, STORST_PIKSLER / Math.max(hel.bredde, hel.hoyde))) : 1
  const vist = hel ? { bredde: hel.bredde * skala, hoyde: hel.hoyde * skala } : null

  /** Forstørrer til `ny`, med punktet `(px, py)` i flaten (midten uten) stående stille. */
  const zoom = useCallback(
    (ny: number, punkt?: { px: number; py: number }) => {
      const el = flate.current
      const img = bilde.current
      if (!el || !img) return
      const px = punkt?.px ?? el.clientWidth / 2
      const py = punkt?.py ?? el.clientHeight / 2
      anker.current = {
        fx: andel(el.scrollLeft + px - img.offsetLeft, img.offsetWidth),
        fy: andel(el.scrollTop + py - img.offsetTop, img.offsetHeight),
        px,
        py,
      }
      const verdi = mellom(1, ny, mest)
      setSkala(Math.abs(verdi - 1) < 0.01 ? 1 : verdi)
    },
    [mest],
  )

  // Etter en forstørrelse står det samme punktet i figuren under fingeren eller pekeren.
  useLayoutEffect(() => {
    const el = flate.current
    const img = bilde.current
    const a = anker.current
    if (!el || !img || !a) return
    anker.current = null
    el.scrollLeft = img.offsetLeft + a.fx * img.offsetWidth - a.px
    el.scrollTop = img.offsetTop + a.fy * img.offsetHeight - a.py
  }, [skala])

  // Ctrl/⌘ og hjulet, eller to fingre på styreflaten, forstørrer; ellers ruller hjulet.
  const skalaRef = useRef(skala)
  skalaRef.current = skala
  useEffect(() => {
    const el = flate.current
    if (!el) return
    const hjul = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const linjer = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1
      const rute = el.getBoundingClientRect()
      zoom(skalaRef.current * Math.exp(-e.deltaY * linjer * 0.002), { px: e.clientX - rute.left, py: e.clientY - rute.top })
    }
    el.addEventListener('wheel', hjul, { passive: false })
    return () => el.removeEventListener('wheel', hjul)
  }, [zoom])

  // Dra for å flytte; to fingre for å forstørre. Pekerne holdes her, ikke i React-tilstand.
  const pekere = useRef(new Map<number, { x: number; y: number }>())
  const knip = useRef<{ avstand: number; skala: number } | null>(null)
  const ned = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pekere.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pekere.current.size === 2) {
      const [a, b] = [...pekere.current.values()]
      knip.current = { avstand: Math.hypot(a!.x - b!.x, a!.y - b!.y), skala: skalaRef.current }
    }
  }
  const flytt = (e: React.PointerEvent<HTMLDivElement>) => {
    const forrige = pekere.current.get(e.pointerId)
    const el = flate.current
    if (!forrige || !el) return
    pekere.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pekere.current.size === 2 && knip.current) {
      const [a, b] = [...pekere.current.values()]
      const rute = el.getBoundingClientRect()
      const avstand = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      zoom((knip.current.skala * avstand) / Math.max(1, knip.current.avstand), {
        px: (a!.x + b!.x) / 2 - rute.left,
        py: (a!.y + b!.y) / 2 - rute.top,
      })
      return
    }
    el.scrollLeft -= e.clientX - forrige.x
    el.scrollTop -= e.clientY - forrige.y
  }
  const opp = (e: React.PointerEvent<HTMLDivElement>) => {
    pekere.current.delete(e.pointerId)
    if (pekere.current.size < 2) knip.current = null
  }

  const tast = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') zoom(skala * STEG)
    else if (e.key === '-' || e.key === '_') zoom(skala / STEG)
    else if (e.key === '0') zoom(1)
    else return
    e.preventDefault()
  }

  const tittel = figur.tittel ?? 'Figur'
  return (
    <Modallag
      apen
      tittel={tittel}
      ikon="image"
      onLukk={onLukk}
      arbeidsflate
      lukketekst="Lukk figuren"
      autofokus=".figurforstorrelse__flate"
      handling={
        <div className="figurforstorrelse__knapper" role="group" aria-label="Forstørrelse">
          <Ikonknapp ikon="zoomUt" etikett="Forminsk" disabled={skala <= 1} onClick={() => zoom(skala / STEG)} />
          <Button variant="subtle" className="figurforstorrelse__hel" disabled={skala === 1} onClick={() => zoom(1)}>
            Hele figuren
          </Button>
          <Ikonknapp ikon="zoomInn" etikett="Forstørr" disabled={skala >= mest} onClick={() => zoom(skala * STEG)} />
        </div>
      }
    >
      <div className="figurforstorrelse">
        <div
          ref={flate}
          className="figurforstorrelse__flate"
          tabIndex={0}
          role="group"
          aria-roledescription="figur som kan forstørres"
          aria-label={`${tittel}. Forstørr med + og −, flytt med piltastene, 0 viser hele figuren.`}
          data-forstorret={skala > 1 || undefined}
          onPointerDown={ned}
          onPointerMove={flytt}
          onPointerUp={opp}
          onPointerCancel={opp}
          onDoubleClick={(e) => {
            const rute = e.currentTarget.getBoundingClientRect()
            zoom(skala > 1 ? 1 : Math.min(mest, 2.5), { px: e.clientX - rute.left, py: e.clientY - rute.top })
          }}
          onKeyDown={tast}
        >
          {vist && (
            <img
              ref={bilde}
              className="figurforstorrelse__bilde"
              src={figur.adresse}
              alt={figur.tittel ?? ''}
              draggable={false}
              style={{ width: vist.bredde, height: vist.hoyde }}
            />
          )}
        </div>
        {bildetekst && <div className="figurforstorrelse__tekst riktekst">{bildetekst}</div>}
      </div>
    </Modallag>
  )
}
