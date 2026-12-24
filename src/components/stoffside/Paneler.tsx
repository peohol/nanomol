import { useState, type ReactNode } from 'react'
import { Bevaringsomrade, useBevart } from '../../oppdatering/Bevaring'
import type { Sideelement, Sidemodell } from '../../faginnhold/stoffside'
import {
  ELEMENTTYPER,
  fasteKort,
  lesDosetabell,
  lesKinetikk,
  lesMekanismekort,
  lesRiktekst,
  mekanismekortTilData,
  type Kinetikkdata,
  type Mekanismekortdata,
  type Paneldefinisjon,
} from '../../faginnhold/paneler'
import { INGEN_EFFEKT } from '../../faginnhold/mekanismer'
import { doseringskort } from '../../faginnhold/doseringskort'
import { OPPSUMMERINGSSKILLE, antall, forhandsvisning, kuttes, ramsOpp } from '../../faginnhold/oppsummering'
import { NODER, erTomt, klartekst, tomtDokument, type Konsentrasjonsskriver, type Riktekstdokument } from '../../faginnhold/riktekst'
import { Button } from '../Button'
import { SenketTekst } from '../SenketTekst'
import { Ikon } from '../ikon/Ikon'
import { Detaljkort, Seksjon, Underkort, Underkortrutenett, seksjonsanker } from '../seksjoner/Seksjon'
import { Skuffrutenett } from '../seksjoner/Skuffrutenett'
import { Referansefelt } from '../referanser/Referansefelt'
import { useSidereferanser } from '../referanser/Sidereferanser'
import { Riktekst } from './Riktekst'
import { DosetabellSkjema, KinetikkSkjema, MekanismekortSkjema, PanelkildeSkjema, TekstSkjema, type SkjemaProps } from './Skjemaer'
import type { Ikonnavn } from '../ikon/register'
import { Uthev } from '../Uthev'
import { Sistredigert } from '../historikk/Sistredigert'
import type { Stoffsidehandlinger } from './useStoffside'
import { kinetikkikon, mekanismeikon, seksjonsikon, tekstvisning } from './panelvisning'
import { Serumtabell } from './Serumtabell'
import { Effektpille, Maalnavn, mekanismeklasse } from './Mekanismevisning'
import '../../styles/monograf.css'
import { Forslagsknapp } from '../forslag/Forslagsknapp'

/**
 * Seksjonene på stoffsiden, i lese- og redigeringsmodus. Identiteten
 * og viktige data står alltid fram og har egne filer (`Identitetspanel.tsx`,
 * `ViktigeData.tsx`).
 *
 * Hvert panel er en seksjon som åpnes og lukkes (`src/components/seksjoner/`),
 * med en kort oppsummering av innholdet når den er lukket. Kortene i
 * farmakodynamikken, farmakokinetikken og farmakogenetikken er detaljkort i
 * et rutenett (`Skuffrutenett`).
 *
 * I lesemodus vises bare det som har innhold: siden skal leses som et
 * oppslagsverk. I redigeringsmodus står alle panelene fram, med diskrete
 * knapper for å redigere, legge til, flytte og fjerne.
 */

export interface Panelkontekst {
  modell: Sidemodell
  redigerer: boolean
  handlinger: Stoffsidehandlinger
  /** En konsentrasjon i teksten slik leseren ser den (`konsentrasjonIEnhet`), til oppsummeringene. */
  konsentrasjon: Konsentrasjonsskriver
}

/** ID-en et element har på siden, så søket kan peke dit. */
export function elementAnker(id: string): string {
  return `element-${id}`
}

export const panelAnker = seksjonsanker

/* --- Rammen rundt et panel ------------------------------------------------ */

export function Panel({
  definisjon,
  kontekst,
  tomt,
  oppsummering,
  children,
}: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  /** Sant når panelet ikke har noe å vise. Da skjules det i lesemodus. */
  tomt: boolean
  /** Det seksjonen viser når den er lukket. */
  oppsummering: string
  children: ReactNode
}) {
  const [kilder, setKilder] = useBevart(`kilder:${definisjon.nokkel}`, false)
  const { modell, redigerer, handlinger } = kontekst
  // De redaksjonelle redigeres her; feltet viser dem sammen med de automatiske.
  const panelreferanser = modell.panelreferanser[definisjon.nokkel] ?? []
  const feltreferanser = useSidereferanser().panelreferanser[definisjon.nokkel] ?? []
  if (tomt && !redigerer) return null

  return (
    <Seksjon
      id={definisjon.nokkel}
      className="infopanel"
      ikon={seksjonsikon(definisjon.nokkel)}
      tittel={<Uthev tekst={definisjon.tittel} />}
      navn={definisjon.tittel}
      oppsummering={tomt ? 'Ikke noe innhold ennå' : oppsummering}
      handlinger={
        redigerer && (
          <Button variant="kant" icon={<Ikon navn="refs" />} className="redigeringsknapp" onClick={() => setKilder(true)}>
            Kilder for panelet
          </Button>
        )
      }
    >
      {kilder && (
        <Bevaringsomrade navn={`kilder:${definisjon.nokkel}`}>
          <PanelkildeSkjema
            tittel={definisjon.tittel}
            referanser={panelreferanser}
            onAvbryt={() => setKilder(false)}
            onLagre={async (ider, oppsummering) => {
              await handlinger.lagrePanelreferanser(definisjon.nokkel, ider, oppsummering)
              setKilder(false)
            }}
          />
        </Bevaringsomrade>
      )}
      {tomt && redigerer && <p className="infopanel__tomt">Panelet har ikke noe innhold ennå.</p>}
      {children}
      <Referansefelt ider={feltreferanser} niva="panel" />
    </Seksjon>
  )
}

/**
 * Oppsummeringen av en riktekst: avsnittene og punktene etter hverandre,
 * «Tablett: 5–30 mg · Depotinjeksjon: …», med konsentrasjonene i leserens
 * måleenhet.
 */
function tekstoppsummering(dokument: Riktekstdokument, kontekst: Pick<Panelkontekst, 'konsentrasjon'>): string {
  // En linje som leder inn i en liste («… tabletter):»), henger sammen med det første punktet.
  const linjer = ramsOpp(klartekst(dokument, kontekst.konsentrasjon).split('\n')).split(OPPSUMMERINGSSKILLE)
  const tekst = linjer.reduce((samlet, linje) => (samlet === '' ? linje : `${samlet}${samlet.endsWith(':') ? ' ' : OPPSUMMERINGSSKILLE}${linje}`), '')
  return forhandsvisning(tekst)
}

/* --- Et redigerbart element ----------------------------------------------- */

/**
 * Ett element med lesevisningen, og i redigeringsmodus knappene rundt den.
 * `skjema` er redigeringsvinduet, som legger seg over siden mens elementet
 * redigeres; visningen står bak det som før.
 *
 * Et vindu som står åpent, og det som er skrevet i det, overlever en
 * oppdatering av appen — men bare mot den samme revisjonen av elementet, så et
 * gammelt utkast aldri lagres over noe andre har lagret i mellomtiden.
 */
export function Redigerbar({
  navn,
  element,
  redigerer,
  visning,
  skjema,
  ekstra,
  leggTilTekst,
}: {
  navn: string
  element: Sideelement | null
  redigerer: boolean
  visning: ReactNode
  skjema: (lukk: () => void) => ReactNode
  /** Flere knapper, som «Flytt opp». */
  ekstra?: ReactNode
  /** Teksten på knappen når elementet ikke finnes ennå. */
  leggTilTekst?: string
}) {
  const skjemanavn = `rediger:${element ? `${element.id}@${element.utgave.revisjon}` : navn}`
  const [apen, setApen] = useBevart(skjemanavn, false)
  return (
    <>
      {visning}
      {redigerer && (
        <div className="redigeringsrad">
          <Button
            variant="kant"
            icon={<Ikon navn={element ? 'edit' : 'plus'} />}
            className="redigeringsknapp"
            aria-label={`${element ? 'Rediger' : 'Legg til'}: ${navn}`}
            onClick={() => setApen(true)}
          >
            {element ? 'Rediger' : (leggTilTekst ?? 'Legg til')}
          </Button>
          {ekstra}
          {element && <Sistredigert utgave={element.utgave} type="innholdselement" navn={navn} />}
        </div>
      )}
      {!redigerer && element && <Forslagsknapp element={element.id} navn={navn} />}
      {apen && <Bevaringsomrade navn={skjemanavn}>{skjema(() => setApen(false))}</Bevaringsomrade>}
    </>
  )
}

/** Referansefeltet nederst i et kort, med kildene som gjelder hele kortet. */
function Kortreferanser({ element }: { element: Sideelement | null | undefined }) {
  if (!element || element.referanser.length === 0) return null
  return <Referansefelt ider={element.referanser} niva="element" />
}

/* --- Panel 3–5: én riktekst ----------------------------------------------- */

/** Rikteksten i et panel: elementet, dokumentet og om det er tomt. Et panel har høyst én. */
export function panelteksten(kontekst: Panelkontekst, nokkel: string) {
  const element =
    (kontekst.modell.paneler.get(nokkel) ?? []).find((e) => e.elementtype === ELEMENTTYPER.riktekst) ?? null
  const dokument = element ? lesRiktekst(element.data).dokument : tomtDokument()
  const tomt = !element || (erTomt(dokument) && element.referanser.length === 0)
  return { element, dokument, tomt, oppsummering: tekstoppsummering(dokument, kontekst) }
}

export function Tekstpanel({ definisjon, kontekst }: { definisjon: Paneldefinisjon; kontekst: Panelkontekst }) {
  const tekst = panelteksten(kontekst, definisjon.nokkel)
  return (
    <Panel definisjon={definisjon} kontekst={kontekst} tomt={tekst.tomt} oppsummering={tekst.oppsummering}>
      <Paneltekst definisjon={definisjon} kontekst={kontekst} tekst={tekst} />
    </Panel>
  )
}

/**
 * Rikteksten i et panel, med knappen som redigerer den. I redigeringsmodus står
 * den fram også når panelet ikke har noen tekst ennå, med «Skriv tekst».
 */
export function Paneltekst({
  definisjon,
  kontekst,
  tekst: { element, dokument, tomt },
}: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  tekst: ReturnType<typeof panelteksten>
}) {
  if (tomt && !kontekst.redigerer) return null
  return (
    <div className="infotekst" {...(element && { id: elementAnker(element.id) })}>
      <Redigerbar
        navn={definisjon.tittel}
        element={element}
        redigerer={kontekst.redigerer}
        leggTilTekst="Skriv tekst"
        visning={
          !tomt && (
            <>
              {/* Hver tekst har sitt eget område, så figurene i den tas vare på hver for seg (`Figur`). */}
              <Bevaringsomrade navn={`tekst:${definisjon.nokkel}`}>
                <Tekstvisning nokkel={definisjon.nokkel} dokument={dokument} />
              </Bevaringsomrade>
              <Kortreferanser element={element} />
            </>
          )
        }
        skjema={(lukk) => (
          <TekstSkjema
            tittel={definisjon.tittel}
            ikon={seksjonsikon(definisjon.nokkel)}
            start={{ dokument }}
            referanser={element?.referanser ?? []}
            onAvbryt={lukk}
            onLagre={async ({ data, referanser, oppsummering }) => {
              await kontekst.handlinger.lagreElement(element, {
                panel: definisjon.nokkel,
                elementtype: ELEMENTTYPER.riktekst,
                posisjon: 0,
                data,
                referanser,
              }, oppsummering)
              lukk()
            }}
          />
        )}
      />
    </div>
  )
}

/** Teksten i et tekstpanel, som løpende tekst eller som kort (se `tekstvisning`). */
function Tekstvisning({ nokkel, dokument }: { nokkel: string; dokument: Riktekstdokument }) {
  const kort = tekstvisning(nokkel) === 'dosering' ? doseringskort(dokument) : null
  if (!kort) return <Riktekst dokument={dokument} />
  return (
    <ul className="dosekort">
      {kort.map(({ etikett, innhold }, i) => (
        <li key={i} className="dosekort__kort">
          {etikett && (
            <span className="dosekort__etikett">
              <Uthev tekst={etikett} />
              {/* Kolonet står i teksten, så den leses og kopieres som den er skrevet. */}
              <span className="kun-skjermleser">: </span>
            </span>
          )}
          <div className="dosekort__verdi" data-lang={klartekst({ type: NODER.dokument, content: innhold }).length > KORT_VERDI || undefined}>
            <Riktekst dokument={{ type: NODER.dokument, content: [{ type: NODER.avsnitt, content: innhold }] }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Lengste verdi som vises med store tall i et doseringskort; lengre tekst vises som lesetekst. */
const KORT_VERDI = 28

/* --- Kortseriene: farmakodynamikken, farmakokinetikken og de andre ------ */

/**
 * Hvordan en elementtype vises og redigeres som kort i en kortserie: hodet
 * på det lukkede kortet, innholdet i det åpnede, og skjemaet. Kinetikkortene
 * og mekanismekortene deler resten — rutenettet, knappene for å legge til,
 * flytte og fjerne, og kildene nederst.
 */
interface Korttype<T> {
  elementtype: string
  les: (data: unknown) => T
  tilData: (kort: T) => Record<string, unknown>
  /** Et nytt, tomt kort. */
  tomt: () => T
  /** Et nytt, tomt kort med en fast overskrift (se `fasteKort`). */
  medTittel?: (tittel: string) => T
  /** Navnet på kortet i knappene og redigeringsvinduet. */
  navn: (kort: T) => string
  ikon: (kort: T) => Ikonnavn | undefined
  tittel: (kort: T) => ReactNode
  oppsummering: (kort: T, kontekst: Panelkontekst) => ReactNode
  /** Klassen på detaljkortet, f.eks. for retningen på et mekanismekort. */
  klasse?: (kort: T) => string | undefined
  visning: (kort: T) => ReactNode
  /**
   * Om det åpnede kortet viser mer enn oppsummeringen. Bare da kan kortet
   * åpnes (utenom i redigeringsmodus); ellers er det et fast kort som viser
   * `fast` rett under tittelen.
   */
  harMer: (kort: T) => boolean
  /** Det et fast kort viser under tittelen. Visningen når ikke annet er sagt. */
  fast?: (kort: T) => ReactNode
  Skjema: (props: SkjemaProps<T>) => ReactNode
}

const KINETIKKORT: Korttype<Kinetikkdata> = {
  elementtype: ELEMENTTYPER.kinetikk,
  les: lesKinetikk,
  tilData: (kort) => ({ ...kort }),
  tomt: () => ({ tittel: '', dokument: tomtDokument() }),
  medTittel: (tittel) => ({ tittel, dokument: tomtDokument() }),
  navn: (kort) => kort.tittel,
  ikon: (kort) => kinetikkikon(kort.tittel),
  tittel: (kort) => <Kinetikktittel tittel={kort.tittel} />,
  oppsummering: (kort, kontekst) => tekstoppsummering(kort.dokument, kontekst),
  visning: (kort) => <Riktekst dokument={kort.dokument} />,
  // Får teksten plass i oppsummeringen, er det ikke mer å vise; da står den i sin helhet i det faste kortet.
  harMer: (kort) => kuttes(klartekst(kort.dokument)),
  Skjema: KinetikkSkjema,
}

const INGEN_AUTOMATISKE_KORT: readonly Automatiskkort[] = []

/** Kortene av en type i et panel, i rekkefølge. */
function kortAvType(kontekst: Panelkontekst, nokkel: string, elementtype: string): Sideelement[] {
  return (kontekst.modell.paneler.get(nokkel) ?? []).filter((e) => e.elementtype === elementtype)
}

/** Kortene med overskrift og tekst i et panel. */
export function kortelementer(kontekst: Panelkontekst, nokkel: string): Sideelement[] {
  return kortAvType(kontekst, nokkel, ELEMENTTYPER.kinetikk)
}

/** Oppsummeringen av kortene: titlene deres. */
export function kortoppsummering(elementer: readonly Sideelement[]): string {
  return ramsOpp(elementer.map((e) => lesKinetikk(e.data).tittel))
}

export function Kortpanel({ definisjon, kontekst }: { definisjon: Paneldefinisjon; kontekst: Panelkontekst }) {
  const elementer = kortelementer(kontekst, definisjon.nokkel)
  return (
    <Panel
      definisjon={definisjon}
      kontekst={kontekst}
      tomt={elementer.length === 0}
      oppsummering={kortoppsummering(elementer)}
    >
      <Redaksjonskort definisjon={definisjon} kontekst={kontekst} elementer={elementer} />
    </Panel>
  )
}

/**
 * Automatisk innhold som står som et kort i en kortserie, fra data appen har
 * eller henter. Har tittelen et fast kort i panelet (`fasteKort`), er det det
 * samme kortet: det automatiske står øverst, og den redaksjonelle teksten
 * under når siden har den. Ellers står det som et eget kort etter de andre.
 */
export interface Automatiskkort {
  /** Nøkkelen til kortet, i adressen og i søket, når det ikke har noe redaksjonelt element. */
  id: string
  tittel: string
  oppsummering: string
  innhold: ReactNode
}

/**
 * Kinetikkortene i et panel, som detaljkort i et rutenett. `ettAlene` sier om
 * et eneste kort skal stå åpent fra start; det skal det ikke når seksjonen
 * har annet innhold ved siden av.
 */
export function Redaksjonskort(props: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  elementer: readonly Sideelement[]
  ettAlene?: boolean
  automatiske?: readonly Automatiskkort[]
}) {
  return <Kortserie {...props} type={KINETIKKORT} />
}

/**
 * En serie kort i et panel, som detaljkort i et rutenett, med knappene for å
 * legge til, flytte og fjerne i redigeringsmodus.
 *
 * Har panelet faste kort (`Paneldefinisjon.kort`), legges hvert av dem til
 * for seg, med overskriften gitt, og de står i den faste rekkefølgen: de kan
 * ikke flyttes, og overskriften kan ikke endres. Er de faste kortene delt i
 * grupper (`Paneldefinisjon.grupper`), er hver gruppe et detaljkort tegnet som
 * en overskrift, med kortene sine som underkort (`Underkortrutenett`) og
 * knappene for å legge dem til. `automatiske` er kort med innhold fra data
 * (se {@link Automatiskkort}).
 */
function Kortserie<T>({
  definisjon,
  kontekst,
  elementer,
  type,
  ettAlene = true,
  automatiske = INGEN_AUTOMATISKE_KORT,
  leggTilTekst = 'Legg til kort',
}: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  elementer: readonly Sideelement[]
  type: Korttype<T>
  ettAlene?: boolean
  automatiske?: readonly Automatiskkort[]
  leggTilTekst?: string
}) {
  // `true` er et kort med fri overskrift; en tekst er det faste kortet med den overskriften.
  const [nytt, setNytt] = useBevart<boolean | string>(`nytt:${definisjon.nokkel}`, false)
  const [fjerner, setFjerner] = useState<string | null>(null)
  const { handlinger, redigerer } = kontekst
  const { Skjema } = type
  const faste = type.medTittel && fasteKort(definisjon)
  const grupper = faste ? definisjon.grupper : undefined
  const navnPaa = (element: Sideelement) => type.navn(type.les(element.data))
  const erFast = (navn: string) => faste?.includes(navn) ?? false
  // Kort med fri overskrift: alle uten faste kort, og de andre enn de faste når panelet har begge.
  const tillaterFrie = !faste || Boolean(definisjon.frieKort)
  const frie = tillaterFrie ? elementer.filter((e) => !erFast(navnPaa(e))) : []
  const fastNytt = typeof nytt === 'string' && faste ? nytt : null
  const startNytt = fastNytt !== null && type.medTittel ? type.medTittel(fastNytt) : type.tomt()

  /**
   * Ett kort. I en gruppe er det et underkort, ellers et detaljkort i
   * seksjonens rutenett; innholdet og knappene er de samme. De frie kortene
   * flyttes blant hverandre; de faste står på sin faste plass.
   */
  const kortet = (element: Sideelement, apenFraStart: boolean) => {
    const kort = type.les(element.data)
    const navn = type.navn(kort)
    const i = frie.indexOf(element)
    const automatisk = automatiske.find((a) => a.tittel === navn)
    // Kortet åpnes bare når det har mer å vise. Redaktøren åpner det for å komme til knappene.
    const kanApnes = redigerer || Boolean(automatisk) || type.harMer(kort)
    const hode = {
      id: element.id,
      kanApnes,
      ikon: type.ikon(kort),
      tittel: type.tittel(kort),
      oppsummering: automatisk ? automatisk.oppsummering : kanApnes ? type.oppsummering(kort, kontekst) : undefined,
      className: type.klasse?.(kort),
    }
    // Hvert kort har sitt eget område, åpnet eller fast, så figurene i det tas vare på for seg (`Figur`).
    const iKortet = (visning: ReactNode) => <Bevaringsomrade navn={`kort:${element.id}`}>{visning}</Bevaringsomrade>
    // Ankeret søket peker på står inne i kortet, så å gå dit åpner også kortet.
    const innhold = (
      <div id={elementAnker(element.id)} className="infokort__innhold">
        {automatisk?.innhold}
        {kanApnes ? (
          <Redigerbar
            navn={navn}
            element={element}
            redigerer={redigerer}
            visning={iKortet(type.visning(kort))}
            ekstra={
              <>
                {i > 0 && (
                  <Button variant="subtle" className="redigeringsknapp" aria-label={`Flytt opp: ${navn}`} onClick={() => void handlinger.flyttElement(element, frie, -1)}>
                    Flytt opp
                  </Button>
                )}
                {i !== -1 && i < frie.length - 1 && (
                  <Button variant="subtle" className="redigeringsknapp" aria-label={`Flytt ned: ${navn}`} onClick={() => void handlinger.flyttElement(element, frie, 1)}>
                    Flytt ned
                  </Button>
                )}
                {/* To trykk: et kort som fjernes, forsvinner fra utkastet og
                    hentes bare tilbake gjennom historikken. */}
                {fjerner === element.id ? (
                  <Button
                    variant="subtle"
                    className="redigeringsknapp"
                    aria-label={`Bekreft: fjern ${navn}`}
                    onClick={() => void handlinger.fjernElement(element)}
                  >
                    Bekreft fjerning
                  </Button>
                ) : (
                  <Button variant="subtle" className="redigeringsknapp" aria-label={`Fjern: ${navn}`} onClick={() => setFjerner(element.id)}>
                    Fjern
                  </Button>
                )}
              </>
            }
            skjema={(lukk) => (
              <Skjema
                tittel={navn}
                ikon={type.ikon(kort) ?? seksjonsikon(definisjon.nokkel)}
                fastTittel={erFast(navn)}
                veiledning={definisjon.veiledning?.[navn]}
                start={kort}
                referanser={element.referanser}
                onAvbryt={lukk}
                onLagre={async ({ data, referanser, oppsummering }) => {
                  await handlinger.lagreElement(element, {
                    panel: definisjon.nokkel,
                    elementtype: type.elementtype,
                    posisjon: element.posisjon,
                    data: type.tilData(data),
                    referanser,
                  }, oppsummering)
                  lukk()
                }}
              />
            )}
          />
        ) : (
          iKortet((type.fast ?? type.visning)(kort))
        )}
        <Kortreferanser element={element} />
      </div>
    )
    return grupper ? (
      <Underkort key={element.id} {...hode}>
        {innhold}
      </Underkort>
    ) : (
      <li key={element.id} className="infokort__kort">
        <Detaljkort {...hode} apenFraStart={apenFraStart}>
          {innhold}
        </Detaljkort>
      </li>
    )
  }

  /** Et kort som bare har automatisk innhold. */
  const automatiskKort = (a: Automatiskkort, apenFraStart: boolean) => (
    <li key={a.id} className="infokort__kort">
      <Detaljkort id={a.id} ikon={kinetikkikon(a.tittel)} tittel={<Uthev tekst={a.tittel} />} oppsummering={a.oppsummering} apenFraStart={apenFraStart}>
        <div id={elementAnker(a.id)} className="infokort__innhold">
          {a.innhold}
        </div>
      </Detaljkort>
    </li>
  )

  /** Knappene for de faste kortene som ikke er lagt til ennå, med det de skal brukes til. */
  const leggTilFaste = (titler: readonly string[]) =>
    redigerer &&
    titler.length > 0 && (
      <>
        <div className="redigeringsrad">
          {titler.map((tittel) => (
            <Button
              key={tittel}
              variant="kant"
              icon={<Ikon navn="plus" />}
              className="redigeringsknapp"
              aria-label={`Legg til: ${tittel}`}
              onClick={() => setNytt(tittel)}
            >
              {tittel}
            </Button>
          ))}
        </div>
        {titler.map(
          (tittel) =>
            definisjon.veiledning?.[tittel] && (
              <p key={tittel} className="felt__hjelp redigeringshjelp">
                <b>{tittel}:</b> {definisjon.veiledning[tittel]}
              </p>
            ),
        )}
      </>
    )
  const mangler = (titler: readonly string[]) => titler.filter((tittel) => !elementer.some((e) => navnPaa(e) === tittel))

  // Står kortene i grupper, vises hver gruppe med kortene sine. Et kort som ikke hører til
  // noen gruppe (en overskrift som er tatt ut), står for seg under dem, så ingenting skjules.
  const gruppert = grupper?.map((gruppe) => ({ gruppe, kort: elementer.filter((e) => gruppe.kort.includes(navnPaa(e))) }))
  const synlige = gruppert?.filter((g) => redigerer || g.kort.length > 0) ?? []
  const utenGruppe = grupper ? elementer.filter((e) => !faste?.includes(navnPaa(e))) : elementer
  // De automatiske kortene uten redaksjonell tekst: på den faste plassen når de har en, ellers til slutt.
  const bareAutomatiske = automatiske.filter((a) => !elementer.some((e) => navnPaa(e) === a.tittel))
  const plass = (tittel: string) => {
    const i = faste?.indexOf(tittel) ?? -1
    return i === -1 ? Infinity : i
  }
  const kortene: (Sideelement | Automatiskkort)[] = [...utenGruppe]
  for (const a of bareAutomatiske) {
    const i = kortene.findIndex((k) => plass('tittel' in k ? k.tittel : navnPaa(k)) > plass(a.tittel))
    kortene.splice(i === -1 ? kortene.length : i, 0, a)
  }

  return (
    <>
      {synlige.length > 0 && (
        <ul className="overskriftskortene">
          {synlige.map(({ gruppe, kort }) => (
            <li key={gruppe.nokkel}>
              <Detaljkort
                id={gruppe.nokkel}
                className="overskriftskort overskriftskort--lang overskriftskort--utenIkon"
                // Med bare én gruppe er det ingenting å velge mellom.
                apenFraStart={synlige.length === 1}
                tittel={<Uthev tekst={gruppe.tittel} />}
                oppsummering={ramsOpp(kort.map(navnPaa))}
              >
                {kort.length > 0 && (
                  <Underkortrutenett etikett={gruppe.tittel} apenFraStart={kort.length === 1 ? kort[0]!.id : null}>
                    {kort.map((element) => kortet(element, false))}
                  </Underkortrutenett>
                )}
                {leggTilFaste(mangler(gruppe.kort))}
              </Detaljkort>
            </li>
          ))}
        </ul>
      )}
      {kortene.length > 0 && (
        <Skuffrutenett className="infokort">
          {/* Står det bare ett kort i seksjonen, er det ingenting å velge mellom. */}
          {kortene.map((k) => {
            const alene = ettAlene && elementer.length + bareAutomatiske.length === 1
            return 'tittel' in k ? automatiskKort(k, alene) : kortet(k, alene)
          })}
        </Skuffrutenett>
      )}
      {redigerer && tillaterFrie && (
        <div className="redigeringsrad">
          <Button variant="kant" icon={<Ikon navn="plus" />} className="redigeringsknapp" onClick={() => setNytt(true)}>
            {leggTilTekst}
          </Button>
        </div>
      )}
      {!grupper && leggTilFaste(mangler(faste || []))}
      {(fastNytt !== null || nytt === true) && (
        <Bevaringsomrade navn={`nytt:${definisjon.nokkel}`}>
          <Skjema
            tittel={fastNytt ?? 'Nytt kort'}
            ikon={(fastNytt !== null && type.ikon(startNytt)) || seksjonsikon(definisjon.nokkel)}
            fastTittel={fastNytt !== null}
            veiledning={fastNytt !== null ? definisjon.veiledning?.[fastNytt] : undefined}
            start={startNytt}
            referanser={[]}
            onAvbryt={() => setNytt(false)}
            onLagre={async ({ data, referanser, oppsummering }) => {
              await handlinger.lagreElement(null, {
                panel: definisjon.nokkel,
                elementtype: type.elementtype,
                // Et fast kort får plassen sin i den faste rekkefølgen.
                posisjon: fastNytt !== null && faste ? faste.indexOf(fastNytt) : Math.max(-1, ...elementer.map((e) => e.posisjon)) + 1,
                data: type.tilData(data),
                referanser,
              }, oppsummering)
              setNytt(false)
            }}
          />
        </Bevaringsomrade>
      )}
    </>
  )
}

/* --- Farmakodynamikken: mekanismekortene --------------------------------- */

const MEKANISMEKORT: Korttype<Mekanismekortdata> = {
  elementtype: ELEMENTTYPER.mekanisme,
  les: lesMekanismekort,
  tilData: mekanismekortTilData,
  tomt: () => ({ maal: '', mekanisme: null, dokument: tomtDokument() }),
  navn: (kort) => kort.maal,
  ikon: (kort) => mekanismeikon(kort.mekanisme),
  tittel: (kort) => <Maalnavn maal={kort.maal} />,
  oppsummering: (kort) => <Effektpille mekanisme={kort.mekanisme} />,
  klasse: (kort) => mekanismeklasse(kort),
  // Oppsummeringen skjules når kortet er åpent, så effekten står øverst i det åpnede kortet.
  visning: (kort) => (
    <>
      <p className="mekanismekort__effekt">
        <Effektpille mekanisme={kort.mekanisme} />
      </p>
      {!erTomt(kort.dokument) && <Riktekst dokument={kort.dokument} />}
    </>
  ),
  // Pillen står alt på det lukkede kortet, så kortet åpnes bare når det har en utdypende tekst.
  // Ellers er det fast og viser visningen over, som da bare er pillen.
  harMer: (kort) => !erTomt(kort.dokument),
  Skjema: MekanismekortSkjema,
}

/**
 * Oppsummeringen av farmakodynamikken: målene stoffet virker på. Målene der
 * kilden sier at stoffet ikke har noen effekt, tas med bare når det ikke er
 * noe annet.
 */
export function mekanismeoppsummering(elementer: readonly Sideelement[]): string {
  const kort = elementer.map((e) => lesMekanismekort(e.data))
  const virker = kort.filter((k) => k.mekanisme !== INGEN_EFFEKT)
  return ramsOpp((virker.length > 0 ? virker : kort).map((k) => k.maal))
}

/**
 * Farmakodynamikken: ett mekanismekort per mål og mekanisme. En riktekst
 * som står i panelet fra før kortene kom (fra en import), vises under
 * kortene, så ingenting skjules; datamigreringen gjorde alle de gamle
 * tekstene om til kort.
 */
export function Mekanismepanel({ definisjon, kontekst }: { definisjon: Paneldefinisjon; kontekst: Panelkontekst }) {
  const elementer = kortAvType(kontekst, definisjon.nokkel, ELEMENTTYPER.mekanisme)
  const tekst = panelteksten(kontekst, definisjon.nokkel)
  return (
    <Panel
      definisjon={definisjon}
      kontekst={kontekst}
      tomt={elementer.length === 0 && tekst.tomt}
      oppsummering={mekanismeoppsummering(elementer) || tekst.oppsummering}
    >
      <Kortserie definisjon={definisjon} kontekst={kontekst} elementer={elementer} type={MEKANISMEKORT} leggTilTekst="Legg til mekanismekort" />
      {!tekst.tomt && <Paneltekst definisjon={definisjon} kontekst={kontekst} tekst={tekst} />}
    </Panel>
  )
}

/** Unicode-tegn for senket skrift, som i «tₘₐₓ» og «tₛₛ». */
const SENKET = /([\u2080-\u209c]+)/

/**
 * Overskriften på et kinetikkort, med senket skrift som `<sub>`: «tₘₐₓ» vises
 * og leses som t med «max» senket. Teksten er den samme.
 */
function Kinetikktittel({ tittel }: { tittel: string }) {
  const deler = tittel.split(SENKET).map((tekst, i) => ({ tekst: i % 2 === 1 ? tekst.normalize('NFKC') : tekst, senket: i % 2 === 1 }))
  return <SenketTekst deler={deler.filter((d) => d.tekst)} />
}

/* --- Panel 7: tabellen ---------------------------------------------------- */

export function Tabellpanel({ definisjon, kontekst }: { definisjon: Paneldefinisjon; kontekst: Panelkontekst }) {
  const element =
    (kontekst.modell.paneler.get(definisjon.nokkel) ?? []).find((e) => e.elementtype === ELEMENTTYPER.dosetabell) ??
    null
  const { rader } = lesDosetabell(element?.data)

  return (
    <Panel
      definisjon={definisjon}
      kontekst={kontekst}
      tomt={rader.length === 0}
      oppsummering={ramsOpp(rader.map((r) => r.dose)) || antall(rader.length, 'rad', 'rader')}
    >
      <div className="dosetabell" {...(element && { id: elementAnker(element.id) })}>
        <Redigerbar
          navn={definisjon.tittel}
          element={element}
          redigerer={kontekst.redigerer}
          leggTilTekst="Lag tabell"
          visning={
            rader.length > 0 && (
              <>
                <Serumtabell rader={rader} tittel={definisjon.tittel} />
                <Kortreferanser element={element} />
              </>
            )
          }
          skjema={(lukk) => (
            <DosetabellSkjema
              tittel={definisjon.tittel}
              ikon={seksjonsikon(definisjon.nokkel)}
              start={{ rader }}
              referanser={element?.referanser ?? []}
              onAvbryt={lukk}
              onLagre={async ({ data, referanser, oppsummering }) => {
                await kontekst.handlinger.lagreElement(element, {
                  panel: definisjon.nokkel,
                  elementtype: ELEMENTTYPER.dosetabell,
                  posisjon: 0,
                  data: data as unknown as Record<string, unknown>,
                  referanser,
                }, oppsummering)
                lukk()
              }}
            />
          )}
        />
      </div>
    </Panel>
  )
}
