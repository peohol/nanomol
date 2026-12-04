/**
 * Kategorien til en aktivitet som segmenterte knapper med ikon og navn
 * (docs/personal-aktiviteter.md §10.2–10.3): i editoren, og med «Alle» som
 * filter i fanen. Kategoriene står i katalogens rekkefølge, med ikonet fra
 * appens register (`kategoriikon`), det samme som i alle de andre flatene.
 */
import type { Aktivitetskategori } from '@delt/personal/aktiviteter'
import { Segmentvalg, type Segment } from '../Segmentvalg'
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
  className?: string
}

export function Kategorivalg({ kategorier, verdi, onVelg, medAlle, etikett = 'Kategori', disabled, className }: KategorivalgProps) {
  const valg: Segment<string>[] = [
    ...(medAlle ? [{ verdi: ALLE_KATEGORIER, navn: 'Alle' }] : []),
    ...kategorier.map((k) => ({ verdi: k.nokkel, navn: k.navn, ikon: kategoriikon(k) })),
  ]
  return <Segmentvalg etikett={etikett} valg={valg} verdi={verdi} onVelg={onVelg} disabled={disabled} className={className} />
}
