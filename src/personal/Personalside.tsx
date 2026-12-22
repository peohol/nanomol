import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react'
import { harFunksjon, useRettigheter, type Fagmiljoreferanse } from '../auth/rettigheter'
import { Button } from '../components/Button'
import { Tilbakelenke, useFanetittel } from '../components/grupper/gruppedeler'
import { Lukkeknapp } from '../components/Lukkeknapp'
import { ToppmenyInnhold } from '../components/toppmeny/Toppmenykilde'
import { personaladresse, type Personalfane, type Rute } from '../domain/rute'
import { useLukkMedEscape } from '../hooks/useLukkMedEscape'
import { FORESPORSELFUNKSJON, meldPersonalhandlinger } from '../personaltilgang'
import { apneVindu, Foresporselvinduet, nyInngang, useVinduVedInngang } from './foresporsler/Foresporselvindu'
import { fanerFor, sidehandlinger } from './faner'
import { useSisteSide } from './husk'
import { KIkon } from './kalender/deler'
import type { Personalgrunnlag } from './grunnlag'
import { useGrunnlag } from './lagretGrunnlag'
import { visSom } from './kommandoer'
import { lesMedarbeidergrunnlag } from './medarbeidere/modell'
import type { Kalenderrolle } from './roller'
import { lesSimulering, type Simulering } from './simulering'
import { VisSom } from './VisSom'
import '../styles/grupper.css'
import './personal.css'

/**
 * Personal (`#/personal/<side>`, docs/personal.md §8.8): fanene rollen ser
 * (`faner.tsx`) og den valgte fanen. Uten side i adressen (`#/personal`)
 * åpnes siden brukeren sist var på i fagmiljøet, eller kalenderen (#925); en
 * side rollen ikke ser, er kalenderen. Et bytte av fane skriver adressen om
 * uten en ny oppføring i historikken, så Personal er ett sted: tilbake, og
 * «Tilbake til …» øverst, går dit brukeren kom fra før Personal. Fagmiljøet står i toppmenyen
 * (`Fagmiljomeny`), ikke øverst på siden. Vises bare for den som
 * har personalfunksjonen i fagmiljøet hen arbeider i (`src/personaltilgang.ts`);
 * rollen kommer fra databasen. Svarer databasen at kalenderen ikke finnes —
 * funksjonen er slått av siden rettighetene ble hentet, eller medlemskapet er
 * avsluttet — sier siden fra med `onFinnesIkke`. Appen gjør da ruten om til
 * en ukjent adresse og henter rettighetene på nytt, så siden, tittelen,
 * sidestien og menyen blir som for en adresse den ikke kjenner (K-SKJ-2).
 *
 * Et valg i «Vis som» endrer rollen hele siden bygger på. Til kalenderen er
 * hentet på nytt med den nye rollen, vises ingen fane og intet innhold fra den
 * forrige, og valgene er låst; feiler hentingen, kan den prøves igjen.
 *
 * Det samme gjelder når grunnlaget hentes på nytt av en fane (etter en ny
 * tilkobling, ved midnatt, når grunnlaget ringer, eller etter en endring) og
 * hentingen feiler: rollen er da ikke bekreftet, så verken fanene, det som er
 * hentet med den forrige rollen (som fritakene), historien, meldingene eller
 * handlingene vises før et nytt forsøk lykkes. Fanen bygges da opp på nytt
 * fra databasen (A-TIL-04, A-FRI-06).
 */
export function Personalside({
  fagmiljo,
  fane,
  dag,
  foresporsel,
  onGaaTil,
  onLukk,
  onFinnesIkke,
}: {
  fagmiljo: Fagmiljoreferanse
  fane?: Personalfane
  /** Dagen kalenderen åpner på i dagsvisningen (`#/personal/kalender/dag/…`, fra forsiden og «Min plan»). */
  dag?: string
  /** Vaktforespørselen lenken gjelder (`#/personal/foresporsel/…`, #1242): «Min plan» med den åpen. */
  foresporsel?: string | undefined
  onGaaTil: (rute: Rute, valg?: { erstatt?: boolean }) => void
  onLukk: () => void
  /** Databasen svarer at kalenderen ikke finnes for den innloggede. */
  onFinnesIkke: () => void
}) {
  const { tilstand, feilet, hentPaNytt } = useGrunnlag(fagmiljo.id)

  const finnesIkke = tilstand.status === 'klar' && !tilstand.data.finnes
  useEffect(() => {
    if (finnesIkke) onFinnesIkke()
  }, [finnesIkke, onFinnesIkke])
  if (finnesIkke) return null
  return (
    <Kalenderflate
      fagmiljo={fagmiljo}
      fane={fane}
      dag={dag}
      foresporsel={foresporsel}
      grunnlag={tilstand.status === 'klar' && tilstand.data.finnes ? tilstand.data.grunnlag : null}
      feil={tilstand.status === 'feil' ? tilstand.melding : null}
      ikkeBekreftet={feilet}
      hentPaNytt={hentPaNytt}
      onGaaTil={onGaaTil}
      onLukk={onLukk}
    />
  )
}

/** Hvorfor grunnlaget hentes med siden låst: et valg i «Vis som», eller en henting som ikke kunne bekrefte rollen. */
type Laasegrunn = keyof typeof LAASETEKST
interface Laas {
  grunn: Laasegrunn
  /** Hentes nå; ellers feilet hentingen, og den kan prøves igjen. */
  venter: boolean
}
const LAASETEKST = {
  visSom: {
    venter: 'Kalenderen hentes med valget i «Vis som» …',
    feil: 'Kalenderen kunne ikke hentes med valget i «Vis som».',
  },
  tilgang: {
    venter: 'Kalenderen hentes på nytt …',
    feil: 'Tilgangen din i kalenderen kunne ikke bekreftes på nytt. Kalenderen vises igjen når den er hentet.',
  },
} as const

function Kalenderflate({
  fagmiljo,
  fane,
  dag,
  foresporsel,
  grunnlag,
  feil,
  ikkeBekreftet,
  hentPaNytt,
  onGaaTil,
  onLukk,
}: {
  fagmiljo: Fagmiljoreferanse
  fane?: Personalfane
  dag?: string
  foresporsel?: string | undefined
  /** `null` til grunnlaget er hentet, eller når det ikke kunne hentes (`feil`). */
  grunnlag: Personalgrunnlag | null
  feil: string | null
  /** Grunnlaget som vises (fra mellomlageret, #898), kunne ikke hentes på nytt: rollen er ikke bekreftet. */
  ikkeBekreftet: boolean
  hentPaNytt: () => Promise<boolean>
  onGaaTil: (rute: Rute, valg?: { erstatt?: boolean }) => void
  onLukk: () => void
}) {
  const overskrift = useId()
  // Grunnlaget som venter på å bli bekreftet på nytt, eller som ikke kunne bekreftes.
  const [laas, settLaas] = useState<Laas | null>(null)
  // Simuleringen serveren bekreftet, til den står i grunnlaget.
  const [bekreftet, setBekreftet] = useState<Simulering | null>(null)
  /** Øker ved hver henting og hver lås, så bare den siste avgjør låsen. */
  const kall = useRef(0)
  /**
   * Henter grunnlaget på nytt. Feiler det, er rollen ikke bekreftet: siden
   * låses, og ingenting som bygger på det forrige grunnlaget vises, til et nytt
   * forsøk lykkes (A-TIL-04). Fanene bygges da opp på nytt fra databasen.
   */
  const bekreft = useCallback(
    async (grunn: Laasegrunn) => {
      const n = (kall.current += 1)
      const ok = await hentPaNytt()
      if (n === kall.current) {
        settLaas(ok ? null : { grunn, venter: false })
        if (ok) setBekreftet(null)
      }
      return ok
    },
    [hentPaNytt],
  )
  /** Låser siden mens grunnlaget hentes, og gjør svar på eldre hentinger virkningsløse for låsen. */
  const laasOgBekreft = useCallback(
    async (grunn: Laasegrunn, forst?: () => Promise<Simulering | null>) => {
      kall.current += 1
      settLaas({ grunn, venter: true })
      try {
        if (forst) setBekreftet(await forst())
      } finally {
        // Også etter en avvisning: rollen kan være endret et annet sted imens.
        await bekreft(grunn)
      }
    },
    [bekreft],
  )
  const hentForFane = useCallback(() => bekreft('tilgang'), [bekreft])
  // Det som alt var hentet, vises med en gang og hentes på nytt i bakgrunnen (#898). Feiler det, er rollen ikke
  // bekreftet, og siden låses som når kalenderen ber om å få den bekreftet (A-TIL-04). En lås som alt står (et valg i
  // «Vis som», et nytt forsøk), avgjøres av sin egen henting (`bekreft`).
  useEffect(() => {
    if (ikkeBekreftet && grunnlag && !laas) settLaas({ grunn: 'tilgang', venter: false })
  }, [ikkeBekreftet, grunnlag, laas])
  const rettigheter = useRettigheter()
  const har = useCallback((funksjon: string) => harFunksjon(rettigheter, funksjon, fagmiljo.id), [rettigheter, fagmiljo.id])
  const velgVisSom = useCallback(
    (rolle: Kalenderrolle | null, medarbeider: string | null) =>
      laasOgBekreft('visSom', async () => {
        const s = await visSom(fagmiljo.id, rolle, medarbeider)
        // Forespørslene hører til den som vises; de deles mellom flatene og hentes derfor på nytt her, og den nye får
        // vinduet for sine usette forespørsler som ved en inngang. Bare der funksjonen er på: ellers svarer databasen
        // «Finnes ikke.».
        if (har(FORESPORSELFUNKSJON)) void nyInngang(fagmiljo.id)
        return s
      }),
    [fagmiljo.id, laasOgBekreft, har],
  )
  const syntetiske = useMemo(() => (grunnlag ? lesMedarbeidergrunnlag(grunnlag).medarbeidere.filter((m) => m.syntetisk) : []), [grunnlag])
  useLukkMedEscape(onLukk)
  useFanetittel('Kalender')
  useEffect(() => {
    document.getElementById(overskrift)?.focus({ preventScroll: true })
  }, [overskrift])

  const faner = grunnlag && !laas ? fanerFor(grunnlag.rolle, har, grunnlag.ferieansvarlig) : []
  const valgt = faner.find((f) => f.id === fane)
  const [sisteSide, huskSide] = useSisteSide<Personalfane>(fagmiljo.id)
  // Uten side i adressen: siden brukeren sist var på, når rollen fortsatt ser den. En side rollen ikke ser, er
  // kalenderen. Den vises med en gang, og adressen skrives om til den uten en ny oppføring i historikken.
  const vist = valgt ?? (fane === undefined ? faner.find((f) => f.id === sisteSide()) : undefined) ?? faner[0]
  const omTil = grunnlag !== null && !laas && !valgt && vist ? vist.id : null
  useEffect(() => {
    if (omTil) onGaaTil({ side: 'personal', fane: omTil }, { erstatt: true })
  }, [omTil, onGaaTil])
  useEffect(() => {
    if (vist) huskSide(vist.id)
  }, [vist, huskSide])
  // Menyen under «Personal» viser de samme sidene som fanerekken, med rollen siden bygger på.
  const rolle = grunnlag && !laas ? grunnlag.rolle : null
  const ferieansvarlig = !!grunnlag?.ferieansvarlig
  useEffect(() => {
    if (rolle) meldPersonalhandlinger(fagmiljo.id, sidehandlinger(rolle, ferieansvarlig))
  }, [rolle, ferieansvarlig, fagmiljo.id])
  // Vaktforespørslene (#1242): vinduet av seg selv ved inngangen for dem som ikke er sett, og fra lenken den ene. Lenken
  // åpner «Min plan» med forespørselen, og adressen blir «Min plan», så den ikke åpnes igjen ved neste besøk.
  const medForesporsler = har(FORESPORSELFUNKSJON) && grunnlag !== null && !laas
  useVinduVedInngang(medForesporsler ? fagmiljo.id : null, !!foresporsel)
  useEffect(() => {
    if (!foresporsel || grunnlag === null || laas) return
    if (har(FORESPORSELFUNKSJON)) apneVindu({ fagmiljo: fagmiljo.id, ider: [foresporsel], fraLenke: true })
    onGaaTil({ side: 'personal', fane: 'min-plan' }, { erstatt: true })
  }, [foresporsel, grunnlag, laas, har, fagmiljo.id, onGaaTil])
  const medFaner = faner.length > 1
  // Dagen er åpnet i kalenderen: adressen blir kalenderens, så den ikke åpner dagen igjen ved neste besøk.
  const dagApnet = useCallback(() => onGaaTil({ side: 'personal', fane: 'kalender' }, { erstatt: true }), [onGaaTil])
  /** Et vanlig klikk på en fane bytter side uten en ny oppføring i historikken; med en modifikator åpnes den et annet sted. */
  const byttFane = (id: Personalfane) => (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    onGaaTil({ side: 'personal', fane: id }, { erstatt: true })
  }

  return (
    <section className="gruppeside personalside" aria-labelledby={overskrift} aria-busy={!grunnlag && !feil}>
      <ToppmenyInnhold spor="lukk">
        <Lukkeknapp onLukk={onLukk} />
      </ToppmenyInnhold>
      <header className="gruppeside__hode">
        {/* Bare for skjermlesere og fokus, også mens kalenderen hentes: faneknappen «Kalender» er den synlige overskriften (#668, #853). */}
        <h1 id={overskrift} className="kun-skjermleser" tabIndex={-1}>
          Kalender
        </h1>
        {/* Ett steg opp, som Lukk og på de andre sidene (#925, #928); «Vis som» i motsatt hjørne. */}
        <Tilbakelenke onTilbake={onLukk}>
          {grunnlag && <VisSom simulering={bekreftet ?? lesSimulering(grunnlag)} medarbeidere={syntetiske} last={laas !== null} onVelg={velgVisSom} />}
        </Tilbakelenke>
        {medFaner && (
          <nav aria-label="Kalender" className="kalenderfaner">
            <ul className="kalenderfaner__liste">
              {faner.map((f) => (
                <li key={f.id}>
                  <a className="kalenderfane" href={personaladresse(f.id)} onClick={byttFane(f.id)} aria-current={f === vist ? 'page' : undefined} data-ih="">
                    <KIkon navn={f.ikon} storrelse="ui" />
                    {f.navn}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>
      {feil && (
        <div className="gruppeside__del">
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
          <div>
            <Button variant="kant" onClick={hentPaNytt}>
              Prøv igjen
            </Button>
          </div>
        </div>
      )}
      {laas?.venter && (
        <p className="gruppeside__ingress" role="status">
          {LAASETEKST[laas.grunn].venter}
        </p>
      )}
      {laas && !laas.venter && (
        <div className="gruppeside__del">
          <p className="skjemafeil" role="alert">
            {LAASETEKST[laas.grunn].feil}
          </p>
          <div>
            <Button variant="kant" onClick={() => void laasOgBekreft(laas.grunn)}>
              Prøv igjen
            </Button>
          </div>
        </div>
      )}
      {medForesporsler ? <Foresporselvinduet /> : null}
      {grunnlag && vist && <vist.Innhold fagmiljo={fagmiljo} grunnlag={grunnlag} hentPaNytt={hentForFane} {...(dag && vist.id === 'kalender' ? { dag, dagApnet } : {})} />}
    </section>
  )
}
