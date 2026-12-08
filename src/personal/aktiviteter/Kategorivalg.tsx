/**
 * Kategorien til en aktivitet på appens trinnbryter, med ikon og navn
 * (docs/personal-aktiviteter.md §10.2–10.3): i editoren, og med «Alle» som
 * filter i fanen. Kategoriene står i katalogens rekkefølge, med ikonet fra
 * appens register (`kategoriikon`), det samme som i alle de andre flatene.
 * Knotten kan trykkes eller dras. Er det trangt, står bare ikonene (og «Alle»)
 * i filteret, der de samme ikonene står på kortene under; i editoren viker
 * ikonene, og navnene står.
 */
import type { Aktivitetskategori } from '@delt/personal/aktiviteter'
import { Trinnbryter } from '../../components/Trinnbryter'
import { ktrinn } from '../kalender/deler'
import { kategoriikon } from './visning'

/** Verdien for «Alle» i et filter. */
export const ALLE_KATEGORIER = ''

export interface KategorivalgProps {
  /** Kategoriene som kan velges, i rekkefølgen de skal stå. */
  kategorier: readonly Pick<Aktivitetskategori, 'nokkel' | 'navn' | 'ikon'>[]
  /** Nøkkelen til kategorien som står, eller `ALLE_KATEGORIER`. */
  verdi: string
  onVelg: (nokkel: string) => void
  /** Med «Alle» først, for et filter. Editoren har det ikke. */
  medAlle?: boolean
  etikett?: string
  disabled?: boolean
}

export function Kategorivalg({ kategorier, verdi, onVelg, medAlle, etikett = 'Kategori', disabled }: KategorivalgProps) {
  const valg = [...(medAlle ? [ktrinn(ALLE_KATEGORIER, 'Alle')] : []), ...kategorier.map((k) => ktrinn(k.nokkel, k.navn, kategoriikon(k)))]
  return <Trinnbryter etikett={etikett} valg={valg} verdi={verdi} onVelg={onVelg} disabled={disabled} vedTrangt={medAlle ? 'symboler' : 'merker'} />
}
