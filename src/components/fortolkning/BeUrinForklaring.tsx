import type { BeUrinFellesmodell } from '../../domain/beUrinModell'
import type { BeUrinProfilresultat } from '../../domain/beUrinProfiler'
import { beUrinForklaring } from '../../domain/beUrinProfilforklaring'

/**
 * Forklaringen i fortolkningen av benzoylekgonin i urin, bak vurderingene med de fem profilene (#576), i fire korte bolker
 * etter mønster fra THC-syremodulen: hvor stor endringen er, måleusikkerheten,
 * hva som kunne ventes uten et nytt inntak, og hvorfor vurderingene ble som de
 * ble. Teksten lages av resultatet (`beUrinProfilforklaring.ts`).
 */
export function BeUrinProfilforklaring({
  resultat,
  modell,
  tidligereProver,
}: {
  resultat: Extract<BeUrinProfilresultat, { type: 'vurdering' }>
  modell: BeUrinFellesmodell
  tidligereProver: number
}) {
  const f = beUrinForklaring(resultat, modell.enheter.kvotient, tidligereProver)
  const bolker: [string, string[]][] = [
    ['Hvor stor er endringen mellom prøvene?', f.endring],
    ['Hvordan er det tatt hensyn til måleusikkerhet?', f.maleusikkerhet],
    ['Hva kan forventes dersom det ikke har skjedd et nytt inntak?', f.forventet],
    ['Hvorfor blir konklusjonen slik?', f.hvorfor],
  ]
  return (
    <div className="thc-forklaring">
      {bolker.map(([tittel, avsnitt]) => (
        <section key={tittel} className="thc-forklaring__bolk">
          <h3 className="thc-forklaring__tittel">{tittel}</h3>
          <div className="thc-forklaring__kropp">
            {avsnitt.map((a) => (
              <p key={a}>{a}</p>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
