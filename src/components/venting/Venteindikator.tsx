import { useInsertionEffect, type CSSProperties } from 'react'
import { KURVE, RUTENETT, bevegelseCss, strekflate } from './kurve'
import '../../styles/venting.css'

/** Hvor lenge noe må vente før indikatoren vises, så raske operasjoner ikke blinker. */
export const VENT_FORSINKELSE_MS = 300

/**
 * `tekst`: på linje med en tekst, i tekstens størrelse. `lokal`: over en
 * forklaring der en del av siden laster. `stor`: midt i vinduet når hele
 * appen venter.
 */
export type Ventestorrelse = 'tekst' | 'lokal' | 'stor'

/**
 * Strekene i figurens egne enheter (48 per side), per størrelse: tynne som i
 * et ekte plot, men ikke tynnere enn om lag én skjermpiksel i den minste.
 * Prikkens radius er minst halve kurvens bredde, så den dekker enden av
 * streken.
 */
export const STREKER: Record<Ventestorrelse, { kurve: number; akser: number; prikk: number }> = {
  tekst: { kurve: 2.4, akser: 2, prikk: 2.8 },
  lokal: { kurve: 1.6, akser: 1.2, prikk: 2.1 },
  stor: { kurve: 1.3, akser: 1, prikk: 1.8 },
}

const BANE_ID = 'venteindikator-bane'

/**
 * Bevegelsen legges i dokumentet én gang, første gang en indikator vises:
 * stien forskyves ett doseringsintervall per syklus, og prikken følger
 * kurvens ende, med ett nøkkelbilde per punkt i stien (`kurve.ts`). Alt
 * hentes fra den samme beregningen, så ingen tall står dobbelt.
 */
function leggInnBanen(): void {
  if (document.getElementById(BANE_ID)) return
  const stil = document.createElement('style')
  stil.id = BANE_ID
  stil.textContent = bevegelseCss(KURVE, { kurve: 'vent-glid', prikk: 'vent-prikk' })
  document.head.append(stil)
}

const { storrelse: S, x0, y0, aksetopp, akseslutt, xNa } = RUTENETT
const AKSER = `M${x0} ${aksetopp}V${y0}H${akseslutt}`
const andel = (del: number) => `${(del / S) * 100}%`

/**
 * Lagene i figuren, plassert i prosent av den, så de følger størrelsen.
 * Vinduet kurven glir i, går fra y-aksen til «nå»: ingenting av kurven
 * synes til venstre for aksen, og framtiden synes ikke. Stien inni er
 * bredere enn vinduet og glir mot venstre.
 */
const VINDU: CSSProperties = { left: andel(x0), width: andel(xNa - x0) }
const BANE: CSSProperties = { width: `${(KURVE.bredde / (xNa - x0)) * 100}%` }

/** Streken i hver bredde beregnes første gang den trengs, og bare én gang. */
const strekene = new Map<number, string>()
function streken(bredde: number): string {
  let sti = strekene.get(bredde)
  if (sti === undefined) strekene.set(bredde, (sti = strekflate(KURVE.punkter, bredde)))
  return sti
}

const PRIKK_START: CSSProperties = { transform: `translateY(${andel(KURVE.prikk[0]!)})` }

/**
 * Nanomols venteindikator: konsentrasjonen ved steady state som glir forbi,
 * med nåtiden som en hvit prikk (`docs/venteindikator.md`).
 *
 * Bare selve figuren, som pynt for skjermlesere. Den som viser den, sier med
 * tekst hva som pågår: {@link Ventefelt} der en del av siden laster, og
 * `venterPa` når hele appen må vente. Alene står den bare inni en tekst som
 * alt sier det, som «Henter fagstoffet …».
 *
 * `forsinket` lar figuren komme til syne først etter {@link VENT_FORSINKELSE_MS}
 * (i CSS, uten tidtaker); det trengs der teksten ved siden av vises med det
 * samme. `statisk` holder den i ro, med prikken der kurven slutter.
 */
export function Venteindikator({
  storrelse = 'lokal',
  forsinket = false,
  statisk = false,
}: {
  storrelse?: Ventestorrelse
  forsinket?: boolean
  statisk?: boolean
}) {
  useInsertionEffect(leggInnBanen, [])
  const strek = STREKER[storrelse]
  // Hvert lag er et eget HTML-element som bare forskyves (`kurve.ts`).
  return (
    <span
      className="vent"
      data-storrelse={storrelse}
      data-forsinket={forsinket ? '' : undefined}
      data-statisk={statisk ? '' : undefined}
      aria-hidden="true"
    >
      <span className="vent__vindu" style={VINDU}>
        <svg
          className="vent__kurve"
          style={BANE}
          viewBox={`${x0} 0 ${KURVE.bredde} ${S}`}
          preserveAspectRatio="none"
          focusable="false"
        >
          <path d={streken(strek.kurve)} />
        </svg>
      </span>
      <svg className="vent__akser" viewBox={`0 0 ${S} ${S}`} focusable="false">
        <path d={AKSER} strokeWidth={strek.akser} />
      </svg>
      <span className="vent__prikk" style={PRIKK_START}>
        <svg viewBox={`0 0 ${S} ${S}`} focusable="false">
          <circle cx={xNa} cy={0} r={strek.prikk} />
        </svg>
      </span>
    </span>
  )
}
