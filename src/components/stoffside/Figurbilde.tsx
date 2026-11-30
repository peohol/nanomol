import { useId, useMemo, type CSSProperties } from 'react'
import { FIGURBREDDE, rensSvg, svgAdresse, svgFingeravtrykk, type Figurbredde, type Naturligstorrelse } from '../../faginnhold/svg'

/**
 * Bildet i en figur, slik det står i teksten, i editoren og i lesemodus
 * (`docs/faginnhold.md`, «Figurene»).
 *
 * Figuren har sin egen størrelse («Auto») eller bredden som er valgt, i
 * prosent av innholdsbredden i kortet, men er aldri bredere enn kortet eller
 * høyere enn 70 % av den synlige skjermhøyden. Bredden regnes ut i CSS av
 * forholdet mellom bredde og høyde (`.figur__flate` i `infoside.css`), så
 * figuren aldri strekkes eller beskjæres, og følger kortet når det blir
 * smalere.
 */

/** En figur som kan vises: adressen til bildet, tittelen og størrelsen den har av seg selv. */
export interface Vistfigur {
  adresse: string
  tittel: string | null
  naturlig: Naturligstorrelse
  /** Fingeravtrykket av SVG-en, så figuren kan kjennes igjen (`svgFingeravtrykk`). */
  avtrykk: string
}

/** SVG-en renset og klar til å vises, eller `null` når den ikke kan brukes. */
export function useVistfigur(svg: string): Vistfigur | null {
  return useMemo(() => {
    const renset = rensSvg(svg)
    return renset.ok
      ? { adresse: svgAdresse(renset.svg), tittel: renset.tittel, naturlig: renset.naturlig, avtrykk: svgFingeravtrykk(renset.svg) }
      : null
  }, [svg])
}

/** Bredden og forholdet figuren regnes ut med i CSS. */
function figurstil(figur: Vistfigur, bredde: Figurbredde): CSSProperties {
  const { naturlig } = figur
  return {
    '--figur-onsket': bredde === null ? `calc(${naturlig.bredde}px + 2 * var(--figur-luft))` : `${bredde}%`,
    '--figur-forhold': naturlig.bredde / naturlig.hoyde,
  } as CSSProperties
}

/**
 * Bildet på den lyse flaten. Med `onAapne` er flaten en knapp som åpner
 * figuren i full størrelse (`Figurforstorrelse`).
 */
export function Figurbilde({
  figur,
  bredde,
  alt,
  onAapne,
}: {
  figur: Vistfigur
  bredde: Figurbredde
  alt: string
  onAapne?: () => void
}) {
  const bilde = <img className="figur__bilde" src={figur.adresse} alt={alt} decoding="async" draggable={false} />
  const stil = figurstil(figur, bredde)
  if (!onAapne) {
    return (
      <span className="figur__flate" style={stil}>
        {bilde}
      </span>
    )
  }
  return (
    <button
      type="button"
      className="figur__flate figur__flate--knapp"
      style={stil}
      aria-haspopup="dialog"
      onClick={onAapne}
    >
      {bilde}
      <span className="kun-skjermleser">Vis figuren større</span>
    </button>
  )
}

/** Prosentene som kan velges i lista; en annen bredde (fra en agent) står også der når figuren har den. */
const PROSENTER = Array.from({ length: (FIGURBREDDE.mest - FIGURBREDDE.minst) / 10 + 1 }, (_, i) => FIGURBREDDE.minst + i * 10)

/** Valgene i breddelista: «Auto» og prosentene, med bredden figuren har. */
export function breddevalg(bredde: Figurbredde): { verdi: string; navn: string }[] {
  const prosenter = bredde === null || PROSENTER.includes(bredde) ? PROSENTER : [...PROSENTER, bredde].sort((a, b) => a - b)
  return [{ verdi: 'auto', navn: 'Auto' }, ...prosenter.map((p) => ({ verdi: String(p), navn: `${p} %` }))]
}

/** Lista der bredden velges, i vinduet og ved figuren i editoren. Endringen gjelder med en gang. */
export function Breddevelger({ bredde, onEndre, klasse }: { bredde: Figurbredde; onEndre: (bredde: Figurbredde) => void; klasse?: string }) {
  const id = useId()
  return (
    <span className={['figur__breddevalg', klasse].filter(Boolean).join(' ')}>
      <label htmlFor={id}>Bredde</label>
      <select id={id} value={bredde === null ? 'auto' : String(bredde)} onChange={(e) => onEndre(e.target.value === 'auto' ? null : Number(e.target.value))}>
        {breddevalg(bredde).map((v) => (
          <option key={v.verdi} value={v.verdi}>
            {v.navn}
          </option>
        ))}
      </select>
    </span>
  )
}
