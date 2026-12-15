import { useLayoutEffect, type RefObject } from 'react'
import { MENYKANT, plasserMeny, type Menyjustering, type Menyside, type Menyvalg } from '../domain/menyplassering'
import type { Rute } from '../domain/tipsplassering'

export interface Menyplasseringsvalg extends Omit<Menyvalg, 'pilmal'> {
  /**
   * Ankeret står i en rullende liste (en melding i chatten): menyen holder
   * seg innenfor den delen av lista som synes, krymper ikke, og skjules mens
   * ankeret er rullet helt ut av lista.
   */
  iListe?: boolean
  /**
   * Elementet i ankeret pilen skal peke på, som en CSS-velger
   * (meldingsteksten). Teksten selv måles, ikke boksen den står i, så pilen
   * treffer en kort linje i et bredt avsnitt. Pilens plass settes som
   * `--meny-pil` på menyen.
   */
  pil?: string
}

/** Rektangelet teksten i elementet faktisk fyller; boksen når det ikke har tekst. */
function tekstflate(el: Element): Rute {
  const omrade = document.createRange()
  omrade.selectNodeContents(el)
  const tekst = typeof omrade.getBoundingClientRect === 'function' ? omrade.getBoundingClientRect() : null
  const r = tekst && tekst.width > 0 ? tekst : el.getBoundingClientRect()
  return { venstre: r.left, topp: r.top, bredde: r.width, hoyde: r.height }
}

/**
 * Valgene stilarket kan sette på menyen, så de kan følge skjermen (som
 * `@media (pointer: coarse)`): `--meny-side` (`over`/`under`),
 * `--meny-justering` (`start`/`slutt`), `--meny-luft` og `--meny-innrykk`
 * (lengder, registrert med `@property` i base.css, så de leses i piksler).
 * Det stilarket ikke setter, kommer fra `valg`.
 */
function medStilvalg(el: HTMLElement, valg: Menyplasseringsvalg): Menyplasseringsvalg {
  const stil = getComputedStyle(el)
  const les = (navn: string) => stil.getPropertyValue(navn).trim()
  const lengde = (navn: string) => {
    const verdi = Number.parseFloat(les(navn))
    return Number.isFinite(verdi) ? verdi : undefined
  }
  const side = les('--meny-side')
  const justering = les('--meny-justering')
  return {
    ...valg,
    ...((side === 'over' || side === 'under') && {
      side: side satisfies Menyside,
    }),
    ...((justering === 'start' || justering === 'slutt') && {
      justering: justering satisfies Menyjustering,
    }),
    ...(lengde('--meny-luft') !== undefined && { luft: lengde('--meny-luft') }),
    ...(lengde('--meny-innrykk') !== undefined && {
      innrykk: lengde('--meny-innrykk'),
    }),
  }
}

/** Beholderne over `el` som klipper det som stikker ut (rullende lister, paneler). */
function klippendeBeholdere(el: HTMLElement): HTMLElement[] {
  const beholdere: HTMLElement[] = []
  for (let forelder = el.parentElement; forelder && forelder !== document.documentElement; forelder = forelder.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(forelder)
    if (overflowX !== 'visible' || overflowY !== 'visible') beholdere.push(forelder)
  }
  return beholdere
}

/** Den delen av vinduet som synes gjennom alle beholderne: der et element i dem kan ses. */
function synligFlate(beholdere: readonly HTMLElement[]): Rute {
  let venstre = 0
  let topp = 0
  let hoyre = document.documentElement.clientWidth
  let bunn = document.documentElement.clientHeight
  for (const b of beholdere) {
    const r = b.getBoundingClientRect()
    // Innenfor kanten og uten rullefeltet.
    const bv = r.left + b.clientLeft
    const bt = r.top + b.clientTop
    venstre = Math.max(venstre, bv)
    topp = Math.max(topp, bt)
    hoyre = Math.min(hoyre, bv + b.clientWidth)
    bunn = Math.min(bunn, bt + b.clientHeight)
  }
  return {
    venstre,
    topp,
    bredde: Math.max(0, hoyre - venstre),
    hoyde: Math.max(0, bunn - topp),
  }
}

/**
 * Plasserer en åpen meny ved ankeret sitt, i vinduet (`plasserMeny`), og
 * følger ankeret når siden eller en beholder rulles, når vinduet endres og
 * når menyen selv skifter størrelse (en skuff i den folder seg ut). Målet
 * settes rett på menyen (`left`, `top`, `max-height`) før den tegnes, så den
 * aldri blinker til i feil hjørne.
 *
 * Ankeret er knappen menyen åpnes fra, eller raden den hører til
 * (`iListe`). Kalles etter `useOverlag` for samme element, så menyen måles
 * der den står i det øverste laget.
 */
export function useMenyplassering(
  anker: RefObject<HTMLElement | null>,
  meny: RefObject<HTMLElement | null>,
  apen: boolean,
  valg: Menyjustering | Menyplasseringsvalg = 'slutt',
): void {
  const { justering, side, luft, innrykk, krymper, iListe = false, pil } = typeof valg === 'string' ? { justering: valg } : valg

  useLayoutEffect(() => {
    const a = anker.current
    const el = meny.current
    if (!apen || !a || !el) return

    const grunnvalg: Menyplasseringsvalg = {
      justering,
      side,
      luft,
      innrykk,
      krymper: iListe ? false : krymper,
    }
    // Beholderne endres ikke mens menyen står åpen; stilen leses bare én gang.
    const beholdere = iListe ? klippendeBeholdere(a) : []

    let bilde = 0
    const mal = () => {
      bilde = 0
      const r = a.getBoundingClientRect()
      // Den synlige flaten, uten rullefeltet.
      const flate = synligFlate(beholdere)
      // Den naturlige høyden, ikke den makshøyden en tidligere måling ga. I
      // en liste aldri bredere enn det som synes av den (et smalt panel).
      el.style.maxHeight = ''
      const pilElement = pil ? a.querySelector(pil) : null
      if (iListe && flate.bredde > 0) el.style.maxWidth = `${Math.max(0, flate.bredde - 2 * MENYKANT)}px`
      const p = plasserMeny(
        { venstre: r.left, topp: r.top, bredde: r.width, hoyde: r.height },
        { bredde: el.offsetWidth, hoyde: el.scrollHeight },
        flate,
        { ...medStilvalg(el, grunnvalg), pilmal: pilElement ? tekstflate(pilElement) : undefined },
      )
      el.style.left = `${p.venstre}px`
      el.style.top = `${p.topp}px`
      el.style.maxHeight = `${p.maksHoyde}px`
      // Uten mål (testene) har ankeret ingen flate å være utenfor.
      const harMal = r.width > 0 || r.height > 0
      el.style.visibility = iListe && harMal && !p.ankerSynlig ? 'hidden' : ''
      el.dataset.side = p.side
      if (p.pil === undefined) el.style.removeProperty('--meny-pil')
      else el.style.setProperty('--meny-pil', `${p.pil}px`)
    }
    const planlegg = () => {
      if (!bilde) bilde = requestAnimationFrame(mal)
    }

    mal()
    // `true`: også rulling inne i beholdere, som chatten.
    window.addEventListener('scroll', planlegg, true)
    window.addEventListener('resize', planlegg)
    const storrelse = typeof ResizeObserver === 'function' ? new ResizeObserver(planlegg) : null
    if (storrelse) {
      storrelse.observe(el)
      // Innholdet, for det som vokser inni en meny som alt har nådd makshøyden.
      for (const barn of el.children) storrelse.observe(barn)
      // Raden en meny i en liste står ved, når den vokser (reaksjonene under en melding).
      if (iListe) storrelse.observe(a)
    }
    return () => {
      window.removeEventListener('scroll', planlegg, true)
      window.removeEventListener('resize', planlegg)
      storrelse?.disconnect()
      if (bilde) cancelAnimationFrame(bilde)
      for (const egenskap of ['left', 'top', 'max-height', 'max-width', 'visibility', '--meny-pil'] as const) el.style.removeProperty(egenskap)
      delete el.dataset.side
    }
  }, [anker, meny, apen, justering, side, luft, innrykk, krymper, iListe, pil])
}
