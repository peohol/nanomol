import { Component, Suspense, type ReactNode } from 'react'
import { useRettigheter } from '../../auth/rettigheter'
import { FORSIDEMODULER, type Forsidemodul } from '../../forside/moduler'
import { Oppsummeringskort, type Panelinnhold } from '../oppsummering/Oppsummeringskort'

type Status = Exclude<Panelinnhold, { status: 'klar' }>

/**
 * Et panel et eierprosjekt har registrert på forsiden (`src/forside/registrerte.ts`,
 * docs/forside.md). Forsiden viser det bare for dem som har det
 * (`tilgangFor`); her får det det samme som forsidens egne paneler:
 *
 * - Koden hentes først når panelet vises, og mens den hentes, står panelet
 *   som et panel som henter.
 * - Feiler koden eller innholdet, feiler bare panelet, med «Prøv igjen»; resten
 *   av forsiden virker.
 * - Innholdet settes opp på nytt for hvert fagmiljø, så det aldri viser det
 *   forrige fagmiljøets, og det holder sin egen tilstand (som en valgt dato)
 *   ellers, også når forsiden tegnes på nytt.
 *
 * Innholdet tegner hele kortet, gjerne med `Oppsummeringskort`. Har det sin
 * egen overskrift (`egenOverskrift`), står det i et område med panelets navn
 * for skjermlesere.
 */
export function Registrertmodul({ modul }: { modul: Forsidemodul }) {
  const fagmiljo = useRettigheter().arbeidsfagmiljo
  const { tittel, ikon, innhold: Innhold, egenOverskrift } = FORSIDEMODULER[modul]
  if (!Innhold || !fagmiljo) return null
  const vis = (status: Status) => <Oppsummeringskort tittel={tittel} ikon={ikon} innhold={status} />
  const innhold = (
    <Panelfeil key={fagmiljo.id} vis={(provIgjen) => vis({ status: 'feil', provIgjen })}>
      <Suspense fallback={vis({ status: 'laster' })}>
        <Innhold fagmiljo={fagmiljo} tittel={tittel} ikon={ikon} />
      </Suspense>
    </Panelfeil>
  )
  return egenOverskrift ? (
    <section className="forside__omrade" aria-label={tittel}>
      {innhold}
    </section>
  ) : (
    innhold
  )
}

/**
 * Fanger en feil i ett panel, også at koden ikke lot seg hente, og viser
 * panelets feil med «Prøv igjen», som setter det opp på nytt (koden hentes da
 * igjen, `senere`).
 */
export class Panelfeil extends Component<{ vis: (provIgjen: () => void) => ReactNode; children: ReactNode }, { feilet: boolean }> {
  override state = { feilet: false }

  static getDerivedStateFromError() {
    return { feilet: true }
  }

  private readonly provIgjen = () => this.setState({ feilet: false })

  override render() {
    return this.state.feilet ? this.props.vis(this.provIgjen) : this.props.children
  }
}
