import { Ventefelt } from '../venting/Ventefelt'

/**
 * Hele vinduet mens appen starter, hentes eller bytter fagmiljø: den store
 * venteindikatoren midt på (`docs/venteindikator.md`). `data-oppstart`
 * kjennetegner tilstanden.
 */
export function Oppstart() {
  return (
    <div className="port" data-oppstart="">
      <Ventefelt storrelse="stor" tekst="Laster inn …" />
    </div>
  )
}
