/**
 * Visningsområdet i tidslinjen (#859): radhøyden og kolonnebredden, som
 * faktorer av standardstørrelsen (`--kal-tidslinje-celle`). Faktorene står som
 * `--tidslinje-hoyde` og `--tidslinje-bredde` på rammen, og CSS regner ut
 * `--kal-tidslinje-rad` (radene for aktiviteter og medarbeidere) og
 * `--kal-tidslinje-kol` (dagene) av dem (`visninger.css`). Tidsradene øverst
 * beholder høyden og står fast når rutenettet ruller loddrett.
 *
 * - Høyden dras i håndtaket under rammen (`Radhoydehandtak`, felles
 *   `Kanthandtak`): fra standardhøyden til tre ganger den.
 * - Bredden zoomes, og tidslinjen panoreres, ved å dra i tidsradene
 *   (`useZoomOgPanorering`), som i et videoredigeringsprogram: sidelengs
 *   flytter tidslinjen (den følger pekeren), ned zoomer inn (bredere kolonner) og
 *   opp zoomer ut. Dagen under pekeren blir stående under pekeren.
 *
 * Begge huskes på enheten (`localStorage`), ikke på kontoen. Mens det dras,
 * settes faktoren rett på rammen, så det store rutenettet ikke tegnes på nytt
 * for hver bevegelse; React får den ferdige verdien når draget slippes.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Kanthandtak, maalLengde } from '../../../components/Kanthandtak'
import { meldPaaEscape } from '../escape'
import { panorererNa } from '../panorering'
import { malPiller } from './celler'

/** En faktor som kan justeres, og hvor den huskes på enheten. */
export interface Skala {
  lagring: string
  /** CSS-variabelen på rammen. */
  variabel: `--${string}`
  minst: number
  mest: number
}

export const RADHOYDE: Skala = { lagring: 'personal.kalender.tidslinje.radhoyde', variabel: '--tidslinje-hoyde', minst: 1, mest: 3 }
export const KOLONNEBREDDE: Skala = { lagring: 'personal.kalender.tidslinje.kolonnebredde', variabel: '--tidslinje-bredde', minst: 1, mest: 6 }

/** Faktoren innenfor grensene, med to desimaler; ugyldig gir den minste. */
export const klemSkala = (s: Skala, verdi: number): number =>
  Number.isFinite(verdi) ? Math.round(Math.min(s.mest, Math.max(s.minst, verdi)) * 100) / 100 : s.minst

/** Det enheten husker, eller den minste faktoren (standardstørrelsen). */
export function lesSkala(s: Skala): number {
  try {
    const lagret = localStorage.getItem(s.lagring)
    return lagret === null ? s.minst : klemSkala(s, Number(lagret))
  } catch {
    return s.minst
  }
}

/** Faktoren og en funksjon som setter og husker den. */
export function useSkala(s: Skala) {
  const [verdi, setVerdi] = useState(() => lesSkala(s))
  const lagre = useCallback(
    (ny: number) => {
      const k = klemSkala(s, ny)
      setVerdi(k)
      try {
        localStorage.setItem(s.lagring, String(k))
      } catch {
        // Privat nettlesermodus e.l.: valget gjelder for økten.
      }
    },
    [s],
  )
  return [verdi, lagre] as const
}

/** Faktorene som stil på rammen. */
export const skalastil = (...par: [Skala, number][]): CSSProperties => Object.fromEntries(par.map(([s, v]) => [s.variabel, String(v)]))

/** Setter faktoren rett på rammen, uten å tegne rutenettet på nytt. */
const settPaaRamme = (ramme: HTMLElement, s: Skala, verdi: number) => ramme.style.setProperty(s.variabel, String(verdi))

// --- Høyden ------------------------------------------------------------------------------------

/**
 * Hvor mange standardrader et drag over høydens hele spenn tilsvarer, høyst.
 * Med få rader følger rutenettets bunn pekeren; med mange går det raskere,
 * så hele spennet nås med et kort drag.
 */
const DRAGRADER = 8

/**
 * Håndtaket under rammen som gjør radene høyere eller lavere. Lengden
 * håndtaket arbeider med, er faktoren ganger pikslene ett steg i faktoren
 * tilsvarer (`per`).
 */
export function Radhoydehandtak({ ramme, verdi, lagre }: { ramme: RefObject<HTMLElement | null>; verdi: number; lagre: (ny: number) => void }) {
  // Pikslene én hel faktor tilsvarer, sist målt; brukes underveis i draget.
  const per = useRef(1)
  const gjeldende = useRef(verdi)
  gjeldende.current = verdi
  return (
    <Kanthandtak
      etikett="Radhøyde i tidslinjen"
      kant="bunn"
      verditekst={(lengde) => `${Math.round((lengde / per.current) * 100)} prosent`}
      maal={() => {
        const r = ramme.current
        const rader = r?.querySelectorAll('tbody tr').length ?? 0
        const rad = r ? maalLengde(r, 'var(--kal-tidslinje-celle)', 'hoyde') : 0
        per.current = Math.max(1, rad * Math.min(DRAGRADER, Math.max(1, rader)))
        const naa = r ? Number(r.style.getPropertyValue(RADHOYDE.variabel)) || gjeldende.current : gjeldende.current
        return { lengde: naa * per.current, minst: RADHOYDE.minst * per.current, mest: RADHOYDE.mest * per.current }
      }}
      onEndre={(lengde) => ramme.current && settPaaRamme(ramme.current, RADHOYDE, klemSkala(RADHOYDE, lengde / per.current))}
      onFerdig={(lengde) => lagre(lengde / per.current)}
    />
  )
}

// --- Zoom og panorering ----------------------------------------------------------------------------

/** Pikslene loddrett som zoomer med faktoren e (ned: inn, opp: ut). */
export const ZOOMLENGDE = 150
/** Så langt pekeren må flytte seg før et trykk blir et drag og ikke et klikk. */
const DRAGTERSKEL = 4

/** Kolonnebredden etter et loddrett drag på `dy` px fra `start`. */
export const zoomet = (start: number, dy: number): number => klemSkala(KOLONNEBREDDE, start * Math.exp(dy / ZOOMLENGDE))

/**
 * Hvor langt rammen skal være rullet for at punktet `andel` inn i dagen
 * pekeren tok tak i, står under pekeren `x` px fra rammens venstre kant.
 * Dagen begynner `venstre` px inn i innholdet og er `bredde` px bred, målt
 * etter at den nye bredden er lagt ut. Ved kanten av det som er tegnet, stanser
 * rullingen (nettleseren holder den innenfor), og dagen glir fra pekeren.
 */
export const rullFor = (venstre: number, bredde: number, andel: number, x: number): number => Math.max(0, venstre + andel * bredde - x)

/** Dagen (overskriften med `data-dato-hode`) som står under `x`, eller den nærmeste, og hvor langt inn i den `x` er (0–1). */
export function dagUnder(r: HTMLElement, x: number): { dag: HTMLElement; andel: number } | null {
  let best: { dag: HTMLElement; andel: number; avstand: number } | null = null
  for (const dag of r.querySelectorAll<HTMLElement>('[data-dato-hode]')) {
    const { left, width } = dag.getBoundingClientRect()
    const andel = width > 0 ? (x - left) / width : 0
    const avstand = andel < 0 ? -andel : andel > 1 ? andel - 1 : 0
    if (!best || avstand < best.avstand) best = { dag, andel: Math.min(1, Math.max(0, andel)), avstand }
    if (!avstand) break
  }
  return best && { dag: best.dag, andel: best.andel }
}

interface Zoomdrag {
  id: number
  x0: number
  y0: number
  start: number
  /** Rullingen da draget begynte, som Escape går tilbake til. */
  rull: number
  aktiv: boolean
  /** Dagen under pekeren da draget begynte, og hvor langt inn i den pekeren sto (0–1). */
  anker: HTMLElement | null
  andel: number
  x: number
  y: number
  bilde: number
}

/**
 * Dra i tidsradene (`hode`, uten hjørnet over navnene) for å panorere og
 * zoome tidslinjen i `ramme`. Et kort trykk uten bevegelse er fortsatt et klikk på
 * måneden, uka eller dagen; etter et drag svelges klikket.
 */
export function useZoomOgPanorering(ramme: RefObject<HTMLElement | null>, hode: RefObject<HTMLElement | null>, verdi: number, lagre: (ny: number) => void) {
  const gjeldende = useRef(verdi)
  gjeldende.current = verdi
  const lagreRef = useRef(lagre)
  lagreRef.current = lagre

  useEffect(() => {
    const h = hode.current
    if (!h) return
    let drag: Zoomdrag | null = null
    let avmeld: (() => void) | undefined

    /**
     * Setter bredden og rullingen draget `d` gir nå. Pillene måles først, så
     * gamle bredder på dem ikke flytter noe, og dagen pekeren tok tak i,
     * måles der den faktisk står etter den nye bredden; så rulles den inn
     * under pekeren, og den synlige delen av pillene måles.
     */
    const tegn = (d: Zoomdrag) => {
      const r = ramme.current
      d.bilde = 0
      if (!r || !d.anker?.isConnected) return
      settPaaRamme(r, KOLONNEBREDDE, zoomet(d.start, d.y - d.y0))
      malPiller(r)
      const rr = r.getBoundingClientRect()
      const a = d.anker.getBoundingClientRect()
      r.scrollLeft = rullFor(a.left - rr.left + r.scrollLeft, a.width, d.andel, d.x - rr.left)
      malPiller(r)
    }

    /** Klikket som følger et drag, skal ikke åpne måneden, uka eller dagen. */
    const svelgKlikk = () => {
      const svelg = (k: MouseEvent) => {
        k.stopPropagation()
        k.preventDefault()
      }
      window.addEventListener('click', svelg, { capture: true, once: true })
      window.setTimeout(() => window.removeEventListener('click', svelg, { capture: true }), 0)
    }

    const flytt = (e: PointerEvent) => {
      const r = ramme.current
      if (!drag || e.pointerId !== drag.id || !r) return
      drag.x = e.clientX
      drag.y = e.clientY
      if (!drag.aktiv) {
        if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < DRAGTERSKEL) return
        drag.aktiv = true
        const under = dagUnder(r, drag.x0)
        drag.anker = under?.dag ?? null
        drag.andel = under?.andel ?? 0
        r.dataset.zoomer = ''
      }
      e.preventDefault()
      const d = drag
      if (!d.bilde) d.bilde = requestAnimationFrame(() => tegn(d))
    }

    /** Draget er over: lytterne tas bort, og rammen er ikke lenger merket som zoomet. Gir draget, om det hadde begynt. */
    const avslutt = (): Zoomdrag | null => {
      const d = drag
      drag = null
      avmeld?.()
      avmeld = undefined
      window.removeEventListener('pointermove', flytt)
      window.removeEventListener('pointerup', slutt)
      window.removeEventListener('pointercancel', slutt)
      if (!d) return null
      if (d.bilde) cancelAnimationFrame(d.bilde)
      if (d.aktiv) delete ramme.current?.dataset.zoomer
      return d.aktiv ? d : null
    }
    /** Escape eller et avbrutt trykk: bredden og rullingen fra før draget, og ingenting lagres. */
    const tilbake = (d: Zoomdrag) => {
      const r = ramme.current
      if (!r) return
      settPaaRamme(r, KOLONNEBREDDE, d.start)
      malPiller(r)
      r.scrollLeft = d.rull
    }

    const slutt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const d = avslutt()
      if (!d) return
      const r = ramme.current
      if (e.type === 'pointercancel') {
        tilbake(d)
        return
      }
      if (!r) return
      tegn(d)
      lagreRef.current(zoomet(d.start, d.y - d.y0))
      svelgKlikk()
    }

    const ned = (e: PointerEvent) => {
      // Med håndverktøyet (mellomrom holdt, #899) panorerer trykket bare, uten zoom.
      if (drag || e.button !== 0 || panorererNa() || (e.target instanceof Element && e.target.closest('.rutenett__hjorne'))) return
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, start: gjeldende.current, rull: ramme.current?.scrollLeft ?? 0, aktiv: false, anker: null, andel: 0, bilde: 0 }
      window.addEventListener('pointermove', flytt)
      window.addEventListener('pointerup', slutt)
      window.addEventListener('pointercancel', slutt)
      // Escape avbryter et zoom- eller panoreringsdrag før alt annet (`escape.ts`, nivået `drag`); et trykk som
      // ennå ikke er et drag, avbrytes ikke (det er et klikk).
      avmeld = meldPaaEscape('drag', () => {
        if (!drag?.aktiv) return false
        const id = drag.id
        const d = avslutt()
        if (d) tilbake(d)
        // Klikket når knappen slippes etterpå, skal heller ikke åpne noe.
        const opp = (k: PointerEvent) => {
          if (k.pointerId !== id) return
          window.removeEventListener('pointerup', opp, true)
          svelgKlikk()
        }
        window.addEventListener('pointerup', opp, true)
      })
    }

    h.addEventListener('pointerdown', ned)
    return () => {
      h.removeEventListener('pointerdown', ned)
      avslutt()
    }
  }, [ramme, hode])
}
