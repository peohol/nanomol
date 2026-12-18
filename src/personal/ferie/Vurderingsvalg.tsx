/**
 * Knapperekken for den foreløpige vurderingen av et ønske eller en del av det
 * (#1041): Ikke vurdert (nøytral), Godkjenn (grønn) og Avvis (rød), med
 * appens ikoner. Trinnbryteren gir tastaturet og skjermleserne; knotten får
 * fargen til valget (`ferie.css`). Er det trangt, står bare ikonene, med
 * navnet som tips.
 */
import { VURDERINGSNAVN, type Vurdering } from '@delt/personal/ferie'
import { Ikon } from '../../components/ikon/Ikon'
import type { Ikonnavn } from '../../components/ikon/register'
import { Trinnbryter, type Trinnvalg } from '../../components/Trinnbryter'

type Valg = Vurdering | 'ingen'

const IKON: Readonly<Record<Valg, Ikonnavn>> = { ingen: 'sporsmal', godkjenn: 'yes', avvis: 'no' }

export const VURDERINGSVALG: readonly Trinnvalg<Valg>[] = (['ingen', 'godkjenn', 'avvis'] as const).map((verdi) => ({
  verdi,
  merke: VURDERINGSNAVN[verdi],
  symbol: <Ikon navn={IKON[verdi]} storrelse="ui" />,
}))

export function Vurderingsvalg({ etikett, verdi, onVelg, disabled }: { etikett: string; verdi: Valg; onVelg: (v: Valg) => void; disabled?: boolean }) {
  return (
    <div className="ferievurdering" data-vurdering={verdi}>
      <Trinnbryter etikett={etikett} valg={VURDERINGSVALG} verdi={verdi} onVelg={onVelg} disabled={disabled} vedTrangt="symboler" />
    </div>
  )
}
