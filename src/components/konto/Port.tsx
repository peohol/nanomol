import { Component, Suspense, useEffect, useId, type ReactNode } from 'react'
import { APPNAVN, ORDMERKE } from '@delt/identitet'
import { AVSLUTTET_MEDLEMSKAP_VISNING } from '@delt/profil'
import { useOkt } from '../../auth/okt'
import type { Tilgang } from '../../domain/tilgang'
import { BEVEGELSE, TEMA } from '../../domain/systemvalg'
import { useSystemvalg } from '../../hooks/useSystemvalg'
import { Bevaringseier } from '../../oppdatering/Bevaring'
import { lastPaNytt, reserverNylasting } from '../../oppdatering/nylasting'
import { senere } from '../../oppdatering/senere'
import { Button } from '../Button'
import { Temaknapp } from '../toppmeny/Temaknapp'
import { Ventefelt } from '../venting/Ventefelt'
import { Venteindikator } from '../venting/Venteindikator'
import { Forstegangsoppsett, useOppsettMedPassord } from './Forstegangsoppsett'
import { Innlogging } from './Innlogging'
import { Logomerke } from './Logomerke'

/**
 * Den kliniske appen, hentet først når noen faktisk er logget inn.
 *
 * Det er denne delen av pakken innloggingsveggen står foran: uten en gyldig
 * økt svarer kanten 401, og ingenting av analysedataene, kommentartekstene
 * eller fortolkningsreglene utleveres. Se `src/auth/vegg.ts`.
 *
 * Lar den seg ikke hente, er feilen en `Lastefeil`, så `Hentefeil` kan skille
 * den fra en feil mens appen tegnes opp.
 */
const App = senere(() => import('../../App'), 'default')

/**
 * Portvakten foran appen.
 *
 * Så lenge økten ikke er avklart, tegnes ingenting opp: den kliniske appen
 * skal ikke rekke å blinke fram for en som ikke er logget inn, eller for en
 * som skal til førstegangsoppsettet. Hva som gjelder når, står i
 * `domain/tilgang.ts`.
 *
 * Koden til appen hentes likevel så snart det finnes en økt, mens profilen
 * slås opp: da er den som regel klar når profilen er det, i stedet for at de
 * to hentes etter hverandre. Den vises ikke før tilgangen er avklart, og
 * veggen slipper den bare ut til en gyldig økt, som før.
 */
export function Port() {
  const { tilgang, profil, harOkt } = useOkt()
  const forhandslast = harOkt && (tilgang === 'venter' || tilgang === 'app')
  useEffect(() => {
    if (forhandslast) App.forhandslast()
  }, [forhandslast])

  if (tilgang === 'app') {
    // Det som ble tatt vare på gjennom en oppdatering, hører til brukeren.
    return (
      <Hentefeil>
        <Bevaringseier id={profil?.id ?? null}>
          <Suspense fallback={<Oppstart />}>
            <App />
          </Suspense>
        </Bevaringseier>
      </Hentefeil>
    )
  }
  if (tilgang === 'venter') return <Oppstart />
  return <Portskall viser={tilgang} />
}

/** Hele vinduet mens appen starter eller hentes: venteindikatoren midt på. */
function Oppstart() {
  return (
    <div className="port" aria-busy="true">
      <Ventefelt storrelse="stor" tekst="Laster inn …" />
    </div>
  )
}

type Portvisning = Exclude<Tilgang, 'app' | 'venter'>

/** Overskriften på kortet for hver av skjermene porten kan vise. */
const TITTEL: Record<Portvisning, string> = {
  innlogging: 'Logg inn',
  oppsett: `Velkommen til ${APPNAVN}`,
  feil: 'Ingen kontakt',
  avsluttet: 'Ingen tilgang',
  avslutter: 'Logger ut',
}

/**
 * Innlogging, førstegangsoppsett, kontaktfeil, avsluttet medlemskap og
 * utloggingen mens den gjør seg ferdig.
 *
 * Her står bare det som må stå utenfor innloggingsveggen. Endringsloggen er
 * ikke blant det: den hører til inne i appen, og skal ikke kunne leses av noen
 * som ikke er logget inn.
 */
function Portskall({ viser }: { viser: Portvisning }) {
  // Oppsettet etter et midlertidig passord handler først og fremst om passordet.
  const medPassord = useOppsettMedPassord()
  return (
    <Portramme
      tittel={viser === 'oppsett' && medPassord === true ? 'Velg ditt eget passord' : TITTEL[viser]}
      bred={viser === 'oppsett'}
      notis={viser === 'innlogging' ? `${APPNAVN} er lukket. Kontoer opprettes av en administrator.` : undefined}
    >
      {viser === 'oppsett' && <Forstegangsoppsett />}
      {viser === 'innlogging' && <Innlogging />}
      {viser === 'feil' && <Kontaktfeil />}
      {viser === 'avsluttet' && <AvsluttetMedlemskap />}
      {viser === 'avslutter' && (
        <p className="skjema__ingress" role="status" aria-busy="true">
          <Venteindikator storrelse="tekst" forsinket /> Logger ut på denne enheten …
        </p>
      )}
    </Portramme>
  )
}

/**
 * Rammen for alt porten viser: temaknappen alene i hjørnet, merket og
 * ordmerket over, og kortet med overskriften. Uten toppmeny — den hører til
 * inne i appen.
 */
function Portramme({
  tittel,
  bred,
  notis,
  children,
}: {
  tittel: string
  bred?: boolean
  /** En linje under kortet, for det som gjelder alle som står her. */
  notis?: string | undefined
  children: ReactNode
}) {
  const tema = useSystemvalg(TEMA)
  // Holder «Reduser bevegelse» i takt med systemet også her.
  useSystemvalg(BEVEGELSE)
  const tittelId = useId()

  return (
    <div className="port">
      <div className="port__tema">
        <Temaknapp tema={tema.virkelig} onVelg={tema.velg} variant="kant" storrelse="kontroll" />
      </div>

      <main className={['port__innhold', bred && 'port__innhold--bred'].filter(Boolean).join(' ')}>
        <p className="port__merke">
          <Logomerke />
          <span className="port__ordmerke">{ORDMERKE}</span>
        </p>

        <section className="portkort" aria-labelledby={tittelId}>
          <h1 id={tittelId} className="portkort__tittel">
            {tittel}
          </h1>
          {children}
        </section>

        {notis && <p className="port__notis">{notis}</p>}
      </main>
    </div>
  )
}

/**
 * Økten står, men profilen lot seg ikke hente.
 *
 * Som regel et nett som falt ut. Oppslaget prøves ikke om igjen av seg selv,
 * så brukeren må få en vei videre i stedet for en tom skjerm.
 */
function Kontaktfeil() {
  const { forsokPaaNytt, loggUt } = useOkt()

  return (
    <div className="skjema">
      <p className="skjemafeil" role="alert">
        Fikk ikke kontakt med brukerdatabasen. Sjekk nettforbindelsen og prøv igjen.
      </p>
      <div className="skjema__knapper">
        <Button onClick={forsokPaaNytt}>Prøv igjen</Button>
        <Button variant="subtle" onClick={() => void loggUt()}>
          Logg ut
        </Button>
      </div>
    </div>
  )
}

/**
 * Innlogget, men uten et aktivt medlemskap i noe fagmiljø.
 *
 * Databasen gir da ingen data (P2.0), og den kliniske appen vises ikke.
 * Beskjeden sier hva som har skjedd og hvem som kan hjelpe, uten å vise noe
 * annet om kontoen.
 */
function AvsluttetMedlemskap() {
  const { loggUt } = useOkt()

  return (
    <div className="skjema">
      <p className="skjemafeil" role="alert">
        {AVSLUTTET_MEDLEMSKAP_VISNING} Ta kontakt med administratoren i fagmiljøet ditt hvis du mener dette er feil.
      </p>
      <div className="skjema__knapper">
        <Button onClick={() => void loggUt()}>Logg ut</Button>
      </div>
    </div>
  )
}

/**
 * Fanger opp at den kliniske delen ikke lot seg hente, eller feilet.
 *
 * Som regel noe som går over av seg selv rett etter en oppdatering: et nett
 * som ikke er helt oppe igjen, eller en økt som må fornyes. Første gang lastes
 * siden derfor på nytt av seg selv, med det brukeren holdt på med i behold
 * (`src/oppdatering/nylasting.ts`); brukeren ser bare at appen laster. Skjer
 * det igjen like etter, får brukeren kortet, i stedet for en blank skjerm.
 */
type Hentetilstand = { feilet: false } | { feilet: true; provPaNytt: boolean }

export class Hentefeil extends Component<
  { children: ReactNode; kanProve?: () => boolean; provPaNytt?: (feil: unknown) => Promise<void> },
  Hentetilstand
> {
  override state: Hentetilstand = { feilet: false }

  static getDerivedStateFromError(): Hentetilstand {
    return { feilet: true, provPaNytt: false }
  }

  override componentDidCatch(feil: unknown) {
    const { kanProve = reserverNylasting, provPaNytt = lastPaNytt } = this.props
    if (!kanProve()) return
    this.setState({ feilet: true, provPaNytt: true })
    void provPaNytt(feil)
  }

  override render() {
    if (!this.state.feilet) return this.props.children
    if (this.state.provPaNytt) return <Oppstart />

    return (
      <Portramme tittel="Fikk ikke hentet appen">
        <div className="skjema">
          <p className="skjemafeil" role="alert">
            Det skjer gjerne rett etter at {APPNAVN} er oppdatert. Last siden på nytt.
          </p>
          <Button onClick={() => window.location.reload()}>Last siden på nytt</Button>
        </div>
      </Portramme>
    )
  }
}
