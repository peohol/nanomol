import { type ReactNode, useId } from 'react'
import { Button, Knappeinnhold, knappeklasse, type Knappevariant } from '../Button'
import { Venteindikator } from '../venting/Venteindikator'
import { Panelhode } from '../Panelhode'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import type { Hendelse, Maal } from './hendelse'
import { Maallenke } from './Maallenke'
import { Hendelsesliste } from './Hendelsesliste'

/**
 * Knappen som fører videre fra et panel, på forsiden og gruppesiden, som «Gå
 * til gruppeoversikten», «Min plan» og «Gå til kalenderen»: hovedknappen, likt i
 * alle panelene (Peder 17.12.2026).
 */
export const PANELKNAPP: Knappevariant = 'primary'

/** Hvor langt innholdet i et panel er kommet. Hvert panel henter for seg. */
export type Panelinnhold =
  | { status: 'laster' }
  | { status: 'feil'; provIgjen: () => void }
  | { status: 'klar'; hendelser: readonly Hendelse[] }

export interface OppsummeringskortProps {
  tittel: string
  ikon: Ikonnavn
  /** Hendelsene, eller at de hentes eller ikke kunne hentes. */
  innhold: Panelinnhold
  /** Linjen når det ikke er noe å vise. */
  tomtekst?: string
  /**
   * Knappen nederst til hele lista, som «Gå til gruppeoversikten». Vises bare
   * når det er noe i panelet. Fører dit som en hendelse ({@link Maal}).
   */
  visAlle?: { tekst: string } & Maal
  /**
   * Hendelsene er fra forrige gang appen var åpen, og noe de ikke viser ennå
   * (som hva som er ulest), kommer når panelet er hentet på nytt. Panelet
   * viser da den felles venteindikatoren ved tittelen.
   */
  oppdateres?: boolean
  /** Annet innhold under hendelsene, som én knapp ({@link PANELKNAPP}) i et gruppepanel. */
  children?: ReactNode
}

/**
 * Et kort oppsummeringspanel, på forsiden og på gruppesiden (docs/forside.md):
 * Atlas-panelet med kursiv serif-tittel og ikon, inntil tre
 * hendelser og en knapp til resten ({@link PANELKNAPP}).
 *
 * Panelet laster, feiler og er tomt for seg selv: en feil her lar resten av
 * siden virke, og «Prøv igjen» henter bare dette panelet på nytt.
 */
export function Oppsummeringskort({ tittel, ikon, innhold, tomtekst, visAlle, oppdateres = false, children }: OppsummeringskortProps) {
  const tittelId = useId()
  return (
    <section className="oppsummering" aria-labelledby={tittelId} aria-busy={innhold.status === 'laster'}>
      <Panelhode
        ikon={ikon}
        id={tittelId}
        tillegg={
          oppdateres && (
            <span className="oppsummering__oppdateres">
              <Venteindikator storrelse="tekst" forsinket />
              <span className="kun-skjermleser">Oppdateres</span>
            </span>
          )
        }
      >
        {tittel}
      </Panelhode>
      {innhold.status === 'klar' ? <Hendelsesliste hendelser={innhold.hendelser} tomtekst={tomtekst} /> : <Panelstatus innhold={innhold} />}
      {children}
      {visAlle && innhold.status === 'klar' && innhold.hendelser.length > 0 && (
        <Maallenke maal={visAlle} className={knappeklasse(PANELKNAPP, 'oppsummering__alle')}>
          <Knappeinnhold icon={<Ikon navn="chev" />}>{visAlle.tekst}</Knappeinnhold>
        </Maallenke>
      )}
    </section>
  )
}

/**
 * At et panel hentes, eller ikke kunne hentes, med «Prøv igjen». Det samme i
 * alle panelene, også dem et eierprosjekt har registrert på forsiden.
 */
export function Panelstatus({ innhold }: { innhold: Exclude<Panelinnhold, { status: 'klar' }> }) {
  if (innhold.status === 'laster')
    return (
      <p className="oppsummering__tom oppsummering__laster">
        <Venteindikator storrelse="tekst" forsinket /> Henter …
      </p>
    )
  return (
    <div className="oppsummering__feil" role="status">
      <p className="oppsummering__tom">Kunne ikke hente dette nå.</p>
      <Button variant="kant" onClick={innhold.provIgjen}>
        Prøv igjen
      </Button>
    </div>
  )
}
