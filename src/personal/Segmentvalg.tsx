/**
 * Enkeltvalg som segmenterte knapper i personalkalenderen
 * (docs/personal-aktiviteter.md §10.2–10.3 og §10.7): kategorien til en
 * aktivitet, kategorifilteret i fanen, målgruppen og frekvensen i
 * gjentakelsen.
 *
 * Under ligger vanlige radioknapper, så piltastene flytter valget, bare det
 * valgte nås med Tab, og skjermlesere leser det som en radiogruppe med navnet
 * `etikett`. Det valgte står på aksenten, i lyst tema med ikonet i fargene
 * fra mørkt tema; uten ikon har det en hake i tillegg,
 * så valget ikke bare vises med farge. Valgene står på én linje så langt
 * plassen rekker og brytes ellers over flere, uten å kortes av, og har
 * trykkflater på minst 44 px på en berøringsskjerm (`segmentvalg.css`).
 *
 * Til forskjell fra `Trinnbryter` (faste, like brede trinn uten linjeskift)
 * har hvert valg både ikon og navn og sin egen bredde.
 *
 * `Segmentflervalg` er det samme sporet med avkrysningsbokser under: hvert
 * valg slås av og på for seg (mellomrom), og alle nås med Tab. Skjermlesere
 * leser det som en gruppe avkrysningsbokser.
 */
import { useId, type ReactNode } from 'react'
import { KIkon, type Kikonnavn } from './kalender/deler'
import './segmentvalg.css'

export interface Segment<T extends string> {
  verdi: T
  navn: string
  /** Står foran navnet, i sine egne farger; når valget står, i fargene fra mørkt tema (i lyst tema). */
  ikon?: Kikonnavn
}

export interface SegmentvalgProps<T extends string> {
  /** Navnet skjermlesere oppgir for gruppen. */
  etikett: string
  valg: readonly Segment<T>[]
  /** Står den på en verdi som ikke er blant valgene, står ingen valgt. */
  verdi: T
  onVelg: (verdi: T) => void
  disabled?: boolean
  /** Ekstra klasse på gruppen, for plasseringen der den brukes. */
  className?: string
}

export function Segmentvalg<T extends string>({ etikett, valg, verdi, onVelg, disabled, className }: SegmentvalgProps<T>) {
  const navn = useId()
  return (
    <Segmentspor etikett={etikett} rolle="radiogroup" disabled={disabled} className={className}>
      {valg.map((v) => (
        <Segmentknapp key={v.verdi} segment={v} type="radio" navn={navn} valgt={v.verdi === verdi} disabled={disabled} onEndre={() => onVelg(v.verdi)} />
      ))}
    </Segmentspor>
  )
}

export interface SegmentflervalgProps<T extends string> extends Omit<SegmentvalgProps<T>, 'verdi' | 'onVelg'> {
  /** Verdiene som er slått på. */
  verdier: readonly T[]
  /** Verdiene som er slått på etter endringen, i rekkefølgen valgene står. */
  onEndre: (verdier: T[]) => void
}

export function Segmentflervalg<T extends string>({ etikett, valg, verdier, onEndre, disabled, className }: SegmentflervalgProps<T>) {
  const pa = new Set(verdier)
  const bytt = (verdi: T) => onEndre(valg.map((v) => v.verdi).filter((v) => (v === verdi ? !pa.has(v) : pa.has(v))))
  return (
    <Segmentspor etikett={etikett} rolle="group" disabled={disabled} className={className}>
      {valg.map((v) => (
        <Segmentknapp key={v.verdi} segment={v} type="checkbox" valgt={pa.has(v.verdi)} disabled={disabled} onEndre={() => bytt(v.verdi)} />
      ))}
    </Segmentspor>
  )
}

function Segmentspor({ etikett, rolle, disabled, className, children }: { etikett: string; rolle: 'radiogroup' | 'group'; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={['segmentvalg', className].filter(Boolean).join(' ')} role={rolle} aria-label={etikett} aria-disabled={disabled || undefined}>
      {children}
    </div>
  )
}

function Segmentknapp<T extends string>({
  segment: v,
  type,
  navn,
  valgt,
  disabled,
  onEndre,
}: {
  segment: Segment<T>
  type: 'radio' | 'checkbox'
  navn?: string
  valgt: boolean
  disabled?: boolean
  onEndre: () => void
}) {
  return (
    <label className="segmentvalg__valg" data-ikon={v.ikon ? '' : undefined}>
      <input type={type} name={navn} value={v.verdi} checked={valgt} disabled={disabled} onChange={onEndre} />
      {v.ikon ? (
        // Det valgte står på aksenten: i lyst tema tegnes ikonet da i fargene fra mørkt tema (segmentvalg.css).
        <KIkon navn={v.ikon} storrelse="ui" className="segmentvalg__ikon" data-tema={valgt ? 'moerkt' : undefined} />
      ) : (
        <svg className="segmentvalg__hake" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span className="segmentvalg__navn">{v.navn}</span>
    </label>
  )
}
