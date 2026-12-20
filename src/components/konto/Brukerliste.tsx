import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { brukernavnFeil, normaliserBrukernavn } from '@delt/brukernavn'
import { brukernavnForslag, epostFeil, normaliserEpost } from '@delt/epost'
import { visningsnavn } from '@delt/profil'
import {
  avsluttMedlemskap,
  endreEpost,
  kalenderfjerningVedAvslutning,
  giMedlemskap,
  hentMedlemsoversikt,
  leggTilMedlem,
  nyttMidlertidigPassord,
  opprettBruker,
  opprettFagmiljo,
  settFagmiljoadministrator,
  settRolle,
  type Medlem,
  type Midlertidig,
} from '../../auth/api'
import { useAvatarlenker } from '../../auth/avatarer'
import { midlertidigPassordVirker } from '@delt/engangskode'
import { useBekreftetInnloggingsmodus } from '../../auth/innloggingsmodus'
import { useProfil } from '../../auth/okt'
import { medlemskandidater } from '../../personsok/api'
import { lesFagmiljo, useRettigheter, type Fagmiljoreferanse } from '../../auth/rettigheter'
import { useClipboard } from '../../hooks/useClipboard'
import { settStilling, stillingsnavn, useStillinger, type Stillingskatalog } from '../../stillinger/katalog'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Merke } from '../Merke'
import { Modallag } from '../Modallag'
import { Personsok } from '../personsok/Personsok'
import { Stillingsvelger } from '../stillinger/Stillingsvelger'
import { Menyvalg, Nedtrekksmeny } from '../toppmeny/Nedtrekksmeny'
import { Avatar } from './Avatar'
import { Bekreftelseskort } from './Bekreftelseskort'
import { etterNavn, grupperEtterRolle } from './brukerroller'
import { Felt } from './Felt'
import { Ventefelt } from '../venting/Ventefelt'
import { Venteindikator } from '../venting/Venteindikator'

/** Skjemaet som står åpent øverst i lista. */
type Skjema = 'opprett' | 'legg_til' | 'nytt_fagmiljo' | null

/** En handling som fjerner tilgang, og som derfor må bekreftes. */
interface Bekreftelse {
  medlem: Medlem
  /** Fagmiljøet raden ble hentet fra; handlingen gjelder alltid det. */
  fagmiljo: Fagmiljoreferanse
  handling: 'avslutt' | 'fjern_admin'
}

/** Den nye e-postadressen til et medlem (docs/innlogging.md). */
interface Epostendring {
  medlem: Medlem
  fagmiljo: Fagmiljoreferanse
  epost: string
}

/** Stillingen som settes for et medlem (docs/stillinger.md). */
interface Stillingsendring {
  medlem: Medlem
  fagmiljo: Fagmiljoreferanse
  stilling: string | null
}

/** En handling i menyen på en rad. */
interface Radhandling {
  ikon: Ikonnavn
  tekst: string
  /** Hva handlingen gjør, der teksten alene ikke sier det. */
  forklaring?: string
  gjor: () => void
}

/** Medlemmene slik de ble hentet, sammen med fagmiljøet de hører til. */
interface Medlemsliste {
  fagmiljo: string | null
  medlemmer: Medlem[]
}

const TOM_LISTE: Medlemsliste = { fagmiljo: null, medlemmer: [] }

const UVENTET = 'Noe gikk galt. Prøv igjen.'
const melding = (aarsak: unknown) => (aarsak instanceof Error ? aarsak.message : UVENTET)

/**
 * Brukerne, fagmiljø for fagmiljø (docs/fagmiljoer.md, «Medlemskap og
 * kontosperring»).
 *
 * Den innloggede velger et av fagmiljøene hen administrerer
 * (`useRettigheter().administrerer`; en systemarkitekt har alle) og ser
 * medlemmene der, gruppert etter rolle (systemarkitekter, administratorer og
 * brukere, se `brukerroller.ts`) og alfabetisk i hver gruppe, og de tidligere
 * medlemmene for seg. Hver rad viser hvem det er og stillingen, med statusene
 * ved siden av. Handlingene står i en meny på raden, og bare de databasen
 * tillater (`hentMedlemsoversikt`): endre stillingen, ny e-postadresse (med
 * engangskode) eller nytt midlertidig passord (så lenge Nanomol bruker
 * passord), gjøre
 * til eller fjerne som administrator i fagmiljøet, for systemarkitektene
 * tilgangen til verktøyene (den gamle adminrollen, som er uavhengig av
 * administrasjonen), avslutte medlemskapet og gi et tidligere medlem tilgang
 * igjen. Det som fjerner tilgang, må bekreftes, og bekreftelsen sier hva som
 * skjer, også at kontoen sperres når det er det siste medlemskapet.
 *
 * Eksisterende kontoer legges til med personsøket (`Personsok`), eller med
 * det nøyaktige brukernavnet for en den innloggede ikke ser. Nye brukere opprettes
 * direkte i fagmiljøet som vises, der den innloggede har lov
 * (`useRettigheter().opprettBrukerI`): med e-postadressen brukeren logger inn
 * med (også fra andre arbeidsgivere enn OUS) og et brukernavn foreslått av
 * den, eller med bare brukernavnet så lenge Nanomol bruker passord.
 * Systemarkitektene
 * kan opprette nye fagmiljøer, som er lukket for andre enn dem til
 * startporten er godkjent. Knappene er et grensesnitt, ikke en
 * tilgangskontroll: databasen og Edge-funksjonene kontrollerer hver handling
 * på nytt.
 */
export function Brukerliste({ apen, onLukk }: { apen: boolean; onLukk: () => void }) {
  const meg = useProfil()
  const rettigheter = useRettigheter()
  // Et fagmiljø som nettopp er opprettet, står med til rettighetene er hentet på nytt.
  const [nye, setNye] = useState<Fagmiljoreferanse[]>([])
  const fagmiljoer = useMemo(
    () => [...rettigheter.administrerer, ...nye.filter((n) => !rettigheter.administrerer.some((f) => f.id === n.id))],
    [rettigheter.administrerer, nye],
  )
  const [valgtId, setValgtId] = useBevart<string | null>('brukerliste.fagmiljo', null)
  // Uten et valg vises fagmiljøet den innloggede arbeider i, når hen administrerer det.
  const valgt =
    fagmiljoer.find((f) => f.id === valgtId) ??
    fagmiljoer.find((f) => f.id === rettigheter.arbeidsfagmiljo?.id) ??
    fagmiljoer.find((f) => f.standard) ??
    fagmiljoer[0] ??
    null

  const [liste, setListe] = useState<Medlemsliste>(TOM_LISTE)
  // Bare rader hentet fra fagmiljøet som er valgt nå, vises og kan handles på.
  // Et svar som kommer etter at et annet fagmiljø er valgt, vises aldri.
  const listensFagmiljo = valgt !== null && liste.fagmiljo === valgt.id ? valgt : null
  const medlemmer = listensFagmiljo ? liste.medlemmer : TOM_LISTE.medlemmer
  /** Økes for hver henting; bare svaret på den siste brukes. */
  const sisteHenting = useRef(0)
  /** Fagmiljøet som vises nå, eller `null` når vinduet er lukket. */
  const vistFagmiljo = useRef<string | null>(null)
  vistFagmiljo.current = apen ? (valgt?.id ?? null) : null
  const [feil, setFeil] = useState<string | null>(null)
  const [kvittering, setKvittering] = useState<string | null>(null)
  const [laster, setLaster] = useState(false)
  // Skjemaet som står åpent, og fagmiljøet det ble åpnet for, tas vare på
  // gjennom en oppdatering sammen med det som er skrevet i det.
  const [apent, setApent] = useBevart<{ skjema: Exclude<Skjema, null>; fagmiljo: string | null } | null>(
    'brukerliste.apent_skjema',
    null,
  )
  const skjema: Skjema =
    apent && (apent.skjema === 'nytt_fagmiljo' || apent.fagmiljo === (valgt?.id ?? null)) ? apent.skjema : null
  const [tekst, setTekst] = useBevart('brukerliste.skjema', '')
  const [nyEpost, setNyEpost] = useBevart('brukerliste.epost', '')
  /** Sant når brukernavnet er skrevet inn selv, og ikke lenger skal følge adressen. */
  const [egetBrukernavn, setEgetBrukernavn] = useBevart('brukerliste.eget_brukernavn', false)
  // Det som avhenger av innloggingsmåten, vises først når databasen har sagt
  // hvilken den er: brukere opprettes med passord bare i modus `passord`, med
  // e-post ellers; et midlertidig passord kan gis så lenge passordet virker.
  const modus = useBekreftetInnloggingsmodus()
  const medPassord = modus === 'passord'
  const medEpost = modus === 'overgang' || modus === 'kode'
  const kanGiPassord = modus !== null && midlertidigPassordVirker(modus)
  const [arbeider, setArbeider] = useState<string | null>(null)
  const [midlertidig, setMidlertidig] = useState<Midlertidig | null>(null)
  const [bekreft, setBekreft] = useState<Bekreftelse | null>(null)
  const [stillingsendring, setStillingsendring] = useState<Stillingsendring | null>(null)
  const [epostendring, setEpostendring, epostGjenopprettet] = useBevart<Epostendring | null>('brukerliste.epostendring', null)
  // En adresseendring som er tatt vare på over en oppdatering, står når vinduet åpnes igjen.
  const beholdEpostendring = useRef(epostGjenopprettet)
  const stillinger = useStillinger()
  // Hvem som kan legges til i fagmiljøet som vises (personsøket).
  const vistId = valgt?.id ?? null
  const kandidater = useMemo(() => (vistId ? medlemskandidater(vistId) : null), [vistId])
  const lenker = useAvatarlenker(medlemmer)
  const velgerId = useId()
  const gruppeId = useId()

  /**
   * Henter medlemmene i fagmiljøet. Svaret brukes bare om det er svaret på
   * den siste hentingen og fagmiljøet fortsatt vises; ellers forkastes det.
   */
  const hent = useCallback(async (fagmiljo: string | undefined) => {
    const denne = ++sisteHenting.current
    const gjelder = () => denne === sisteHenting.current && vistFagmiljo.current === fagmiljo
    if (!fagmiljo) {
      setListe(TOM_LISTE)
      return
    }
    setLaster(true)
    try {
      const hentet = await hentMedlemsoversikt(fagmiljo)
      if (!gjelder()) return
      setListe({ fagmiljo, medlemmer: hentet })
      setFeil(null)
    } catch (aarsak) {
      if (!gjelder()) return
      setListe(TOM_LISTE)
      setFeil(aarsak instanceof Error && aarsak.message !== UVENTET ? aarsak.message : 'Fikk ikke hentet medlemmene.')
    } finally {
      if (denne === sisteHenting.current) setLaster(false)
    }
  }, [])

  useEffect(() => {
    if (!apen) {
      // En henting som er på vei når vinduet lukkes, brukes ikke.
      sisteHenting.current++
      beholdEpostendring.current = false
      return
    }
    setMidlertidig(null)
    setBekreft(null)
    setStillingsendring(null)
    // Rettighetene kan komme etter vinduet; til da er ingen fagmiljø valgt.
    setEpostendring((endring) =>
      beholdEpostendring.current && (valgt?.id === undefined || endring?.fagmiljo.id === valgt?.id) ? endring : null,
    )
    setKvittering(null)
    void hent(valgt?.id)
  }, [apen, valgt?.id, hent])

  /**
   * Gjør arbeidet, viser kvitteringen eller feilen, og henter lista for
   * fagmiljøet handlingen gjaldt, på nytt. Fagmiljøet kan ikke byttes mens
   * arbeidet pågår.
   */
  const utfor = async (hva: string, fagmiljo: string | null, arbeid: () => Promise<string | null>) => {
    if (arbeider) return
    setArbeider(hva)
    setFeil(null)
    setKvittering(null)
    try {
      setKvittering(await arbeid())
      if (fagmiljo) await hent(fagmiljo)
    } catch (aarsak) {
      setFeil(melding(aarsak))
    } finally {
      setArbeider(null)
    }
  }

  const apneSkjema = (nytt: Skjema) => {
    setApent(nytt === null ? null : { skjema: nytt, fagmiljo: valgt?.id ?? null })
    setTekst('')
    setNyEpost('')
    setEgetBrukernavn(false)
    setFeil(null)
  }

  const sendSkjema = (hendelse: FormEvent) => {
    hendelse.preventDefault()
    if (skjema === 'nytt_fagmiljo') {
      void utfor('skjema', null, async () => {
        const ny = await opprettFagmiljo(tekst)
        // Et nytt fagmiljø er lukket og ikke standard, og har prøverørene.
        const referanse = lesFagmiljo(ny)
        if (referanse) setNye((forrige) => [...forrige, referanse])
        setValgtId(ny.id)
        apneSkjema(null)
        return `${ny.navn} er opprettet. Det er lukket for andre enn systemarkitektene til det er godkjent åpnet.`
      })
      return
    }
    const brukernavn = normaliserBrukernavn(tekst)
    if (!medPassord && !medEpost) return
    const epost = medEpost ? normaliserEpost(nyEpost) : undefined
    const lokalFeil = (epost === undefined ? null : epostFeil(epost)) ?? brukernavnFeil(brukernavn)
    if (lokalFeil) {
      setFeil(lokalFeil)
      return
    }
    // Fagmiljøet skjemaet ble sendt for; det står fast til svaret er kommet.
    const her = valgt
    if (!her) return
    void utfor('skjema', her.id, async () => {
      const ny = await opprettBruker(brukernavn, her.id, epost)
      apneSkjema(null)
      if ('midlertidigPassord' in ny) {
        setMidlertidig(ny)
        return null
      }
      return `${ny.brukernavn} er opprettet som medlem av ${ny.fagmiljo?.navn ?? her.navn}. Brukeren logger inn med en engangskode sendt til ${ny.epost}.`
    })
  }

  /**
   * Legger til en eksisterende konto, valgt i personsøket eller oppgitt med
   * det nøyaktige brukernavnet, i fagmiljøet som vises.
   */
  const leggTil = (brukernavn: string, navn = brukernavn) => {
    const her = valgt
    if (!her) return
    void utfor('skjema', her.id, async () => {
      await leggTilMedlem(brukernavn, her.id)
      apneSkjema(null)
      return `${navn} er medlem av ${her.navn}.`
    })
  }

  const bekreftet = ({ medlem, fagmiljo: f, handling }: Bekreftelse) => {
    const navn = visningsnavn(medlem)
    void utfor(medlem.id, f.id, async () => {
      setBekreft(null)
      if (handling === 'fjern_admin') {
        await settFagmiljoadministrator(medlem.id, f.id, false)
        return `${navn} er ikke lenger administrator i ${f.navn}.`
      }
      const svar = await avsluttMedlemskap(medlem.id, f.id)
      return svar.sperret
        ? `${navn} er ikke lenger medlem av ${f.navn}. Kontoen er sperret og logget ut.`
        : `${navn} er ikke lenger medlem av ${f.navn}.`
    })
  }

  const lagreEpost = ({ medlem, fagmiljo: f, epost }: Epostendring) => {
    const navn = visningsnavn(medlem)
    const lokalFeil = epostFeil(normaliserEpost(epost))
    if (lokalFeil) {
      setFeil(lokalFeil)
      return
    }
    void utfor(medlem.id, f.id, async () => {
      const svar = await endreEpost(medlem.id, epost)
      setEpostendring(null)
      return svar.bekreftet
        ? `Adressen til ${navn} er uendret.`
        : `${navn} logger nå inn med en kode sendt til ${svar.epost}, og blir logget ut på alle enheter innen en time.`
    })
  }

  const lagreStilling = ({ medlem, fagmiljo: f, stilling }: Stillingsendring) => {
    const navn = visningsnavn(medlem)
    void utfor(medlem.id, f.id, async () => {
      await settStilling(medlem.id, stilling)
      setStillingsendring(null)
      const ny = stillingsnavn(stillinger, { stilling_id: stilling })
      return ny ? `${navn} har nå stillingen ${ny}.` : `${navn} står nå uten stilling.`
    })
  }

  const gjeldende = medlemmer.filter((m) => m.status !== 'avsluttet')
  const tidligere = medlemmer.filter((m) => m.status === 'avsluttet')
  const kanOpprette = valgt !== null && rettigheter.opprettBrukerI.includes(valgt.id)

  /**
   * Handlingene på et medlem av `f`, fagmiljøet lista ble hentet fra: bare de
   * databasen tillater (`hentMedlemsoversikt`), og ingen på egen rad. Hver
   * handling gjelder `f`. Det som fjerner tilgang, står for seg til slutt.
   */
  const handlinger = (f: Fagmiljoreferanse, medlem: Medlem): Radhandling[][] => {
    const navn = visningsnavn(medlem)
    if (medlem.id === meg.id) return []
    if (medlem.status === 'avsluttet') {
      return medlem.kan_gi_tilgang
        ? [
            [
              {
                ikon: 'reset',
                tekst: 'Gi tilgang igjen',
                forklaring: `Blir medlem av ${f.navn} igjen.`,
                gjor: () =>
                  void utfor(medlem.id, f.id, async () => {
                    await giMedlemskap(medlem.id, f.id)
                    return `${navn} er medlem av ${f.navn} igjen.`
                  }),
              },
            ],
          ]
        : []
    }
    const vanlige: Radhandling[] = []
    if (medlem.endre_stilling) {
      vanlige.push({
        ikon: 'stilling',
        tekst: medlem.stilling_id ? 'Endre stilling' : 'Velg stilling',
        gjor: () => setStillingsendring({ medlem, fagmiljo: f, stilling: medlem.stilling_id ?? null }),
      })
    }
    if (medEpost && medlem.endre_epost) {
      vanlige.push({
        ikon: 'edit',
        tekst: medlem.epost ? 'Endre e-postadresse' : 'Legg inn e-postadresse',
        forklaring: 'Innloggingskoden sendes dit. Brukeren logges ut innen en time.',
        gjor: () => setEpostendring({ medlem, fagmiljo: f, epost: medlem.epost ?? '' }),
      })
    }
    if (kanGiPassord && medlem.nytt_passord) {
      vanlige.push({
        ikon: 'key',
        tekst: 'Lag nytt midlertidig passord',
        gjor: () =>
          void utfor(medlem.id, f.id, async () => {
            setMidlertidig(await nyttMidlertidigPassord(medlem.id))
            return null
          }),
      })
    }
    if (medlem.kan_gjore_til_administrator) {
      vanlige.push({
        ikon: 'shield',
        tekst: 'Gjør til administrator',
        forklaring: `Kan administrere medlemmene og det lokale innholdet i ${f.navn}.`,
        gjor: () =>
          void utfor(medlem.id, f.id, async () => {
            await settFagmiljoadministrator(medlem.id, f.id, true)
            return `${navn} er administrator i ${f.navn}.`
          }),
      })
    }
    if (medlem.kan_fjerne_som_administrator) {
      vanlige.push({
        ikon: 'shield',
        tekst: 'Fjern som administrator',
        forklaring: `Er fortsatt medlem av ${f.navn}.`,
        gjor: () => setBekreft({ medlem, fagmiljo: f, handling: 'fjern_admin' }),
      })
    }
    if (medlem.endre_rolle) {
      // Den gamle adminrollen (`profiles.role`). Den gir ingen myndighet over
      // andre; det brukerne merker, er at verktøyene under utprøving vises
      // (`src/verktoy/synlighet.ts`). Derfor heter den det her. Kontoen
      // regnes da som nivå 2 (`intern.myndighetsniva`), så lokale
      // administratorer kan ikke lenger endre passordet eller medlemskapet;
      // det sier forklaringen.
      const har = medlem.rolle === 'admin'
      vanlige.push({
        ikon: 'verktoy',
        tekst: har ? 'Fjern tilgangen til verktøyene' : 'Gi tilgang til verktøyene',
        forklaring: har
          ? 'Verktøyene under utprøving skjules. Administratorene i fagmiljøet kan igjen endre passord og medlemskap.'
          : 'Ser verktøyene under utprøving. Passord og medlemskap kan da bare endres av systemarkitekter.',
        gjor: () =>
          void utfor(medlem.id, f.id, async () => {
            await settRolle(medlem.id, har ? 'user' : 'admin')
            return har ? `${navn} ser ikke lenger verktøyene.` : `${navn} ser nå verktøyene.`
          }),
      })
    }
    const avslutt: Radhandling[] = medlem.kan_avslutte
      ? [
          {
            ikon: 'close',
            tekst: 'Avslutt medlemskapet',
            forklaring: `Mister tilgangen til ${f.navn}.`,
            gjor: () => setBekreft({ medlem, fagmiljo: f, handling: 'avslutt' }),
          },
        ]
      : []
    return [vanlige, avslutt].filter((gruppe) => gruppe.length > 0)
  }

  /** Raden til et medlem av `f`: hvem, hva de er, og menyen med handlingene. */
  const rad = (f: Fagmiljoreferanse) => (medlem: Medlem) => {
    const navn = visningsnavn(medlem)
    const egen = medlem.id === meg.id
    const grupper = handlinger(f, medlem)
    const stilling = stillingsnavn(stillinger, medlem)

    return (
      <li key={medlem.id} className="brukerrad brukerrad--meny">
        <Avatar profil={medlem} lenke={medlem.avatar_path ? (lenker.get(medlem.avatar_path) ?? null) : null} />
        <span className="brukerrad__navn">
          <span className="brukerrad__fullt">
            {navn}
            {egen && <span className="brukerrad__deg"> (deg)</span>}
          </span>
          <span className="brukerrad__brukernavn">
            {medlem.username}
            {medEpost && medlem.epost && ` · ${medlem.epost}`}
            {stilling && ` · ${stilling}`}
          </span>
        </span>

        <span className="brukerrad__merker">
          {medlem.rolle === 'admin' && <Merke ikon={<Ikon navn="verktoy" />}>Verktøy</Merke>}
          {medlem.status === 'invitert' && <Merke>Invitert</Merke>}
          {medlem.sperret && <Merke tone="toksisk">Sperret</Merke>}
          {kanGiPassord && medlem.status !== 'avsluttet' && medlem.maa_bytte_passord && (
            <Merke tone="toksisk">Må bytte passord</Merke>
          )}
          {medEpost && medlem.status !== 'avsluttet' && !medlem.epost && <Merke tone="toksisk">Mangler e-post</Merke>}
          {medEpost && medlem.status !== 'avsluttet' && medlem.epost && !medlem.epost_bekreftet && (
            <Merke>Ikke logget inn med kode ennå</Merke>
          )}
        </span>

        <span className="brukerrad__meny">
          {grupper.length > 0 && (
            <Nedtrekksmeny
              className="brukermeny"
              knapp={{
                ikon: 'more',
                etikett: `Handlinger for ${navn}`,
                variant: 'stille',
                storrelse: 'liten',
                utenTips: true,
                disabled: arbeider !== null,
              }}
              etikett={`Handlinger for ${navn}`}
              lag="brukermeny"
              lat
            >
              {(lukk) => (
                <ul className="nedtrekk__valg">
                  {grupper.flatMap((gruppe, i) => [
                    ...(i > 0 ? [<li key={`skille-${i}`} className="brukermeny__skille" role="separator" />] : []),
                    ...gruppe.map((h) => (
                      <li key={h.tekst}>
                        <Menyvalg
                          ikon={h.ikon}
                          tekst={h.tekst}
                          forklaring={h.forklaring}
                          onClick={() => {
                            // Menyen lukkes først, så fokus er tilbake på knappen
                            // når handlingen eller bekreftelsen tar over.
                            lukk()
                            h.gjor()
                          }}
                        />
                      </li>
                    )),
                  ])}
                </ul>
              )}
            </Nedtrekksmeny>
          )}
        </span>
      </li>
    )
  }

  return (
    <Modallag
      apen={apen}
      tittel="Brukere"
      ikon="user"
      bred
      onLukk={onLukk}
      undertittel={valgt && fagmiljoer.length === 1 ? valgt.navn : undefined}
      handling={
        kanOpprette && skjema !== 'opprett' ? (
          <Button icon={<Ikon navn="plus" />} onClick={() => apneSkjema('opprett')}>
            Opprett bruker
          </Button>
        ) : null
      }
    >
      {fagmiljoer.length > 1 && (
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={velgerId}>
            Fagmiljø
          </label>
          <select
            id={velgerId}
            className="felt__inndata"
            value={valgt?.id ?? ''}
            // Ikke mens en handling pågår: den hører til fagmiljøet som vises.
            disabled={arbeider !== null}
            onChange={(hendelse) => {
              setValgtId(hendelse.target.value)
              apneSkjema(null)
            }}
          >
            {fagmiljoer.map((f) => (
              <option key={f.id} value={f.id}>
                {f.navn}
              </option>
            ))}
          </select>
        </div>
      )}

      {valgt && !valgt.apent && (
        <p className="brukerliste__merknad">
          {valgt.navn} er ikke åpnet for medlemmer ennå. Bare systemarkitekter kan legges til.
        </p>
      )}

      {((valgt?.apent ?? false) || rettigheter.systemarkitekt) && skjema === null && (
        <div className="skjema__knapper">
          {/* Et lukket fagmiljø tar bare imot systemarkitekter (startporten S2). */}
          {valgt && (valgt.apent || rettigheter.systemarkitekt) && (
            <Button variant="kant" icon={<Ikon navn="plus" />} onClick={() => apneSkjema('legg_til')}>
              Legg til medlem
            </Button>
          )}
          {rettigheter.systemarkitekt && (
            <Button variant="kant" icon={<Ikon navn="plus" />} onClick={() => apneSkjema('nytt_fagmiljo')}>
              Nytt fagmiljø
            </Button>
          )}
        </div>
      )}

      {skjema === 'legg_til' && valgt && (
        <div className="skjema">
          <Personsok
            kilde={kandidater}
            etikett="Legg til medlem"
            synligEtikett
            bevar="brukerliste.legg_til"
            opptatt={arbeider !== null}
            autoFocus
            hjelp={`Søk etter navn eller brukernavn. Brukeren må ha en konto fra før, og blir medlem av ${valgt.navn}.`}
            onVelg={(person) => leggTil(person.username, visningsnavn(person))}
            onBrukernavn={(brukernavn) => leggTil(brukernavn)}
          />
          <div className="skjema__knapper">
            <Button variant="subtle" onClick={() => apneSkjema(null)}>
              Avbryt
            </Button>
          </div>
        </div>
      )}

      {skjema && skjema !== 'legg_til' && (
        <form className="skjema" noValidate onSubmit={sendSkjema}>
          {skjema === 'opprett' && medEpost && (
            <Felt
              merkelapp="E-postadresse"
              type="email"
              autoComplete="off"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={nyEpost}
              hjelp="Jobbadressen brukeren logger inn med. Den kan være fra en annen arbeidsgiver enn OUS."
              onChange={(hendelse) => {
                setNyEpost(hendelse.target.value)
                if (!egetBrukernavn) setTekst(brukernavnForslag(hendelse.target.value) ?? '')
              }}
            />
          )}
          <Felt
            merkelapp={skjema === 'nytt_fagmiljo' ? 'Navn på fagmiljøet' : 'Brukernavn'}
            autoComplete="off"
            autoCapitalize={skjema === 'nytt_fagmiljo' ? undefined : 'none'}
            autoCorrect="off"
            spellCheck={false}
            // Skjemaet åpnet nettopp; med e-post er det adressen som fylles ut først.
            autoFocus={skjema !== 'opprett' || medPassord}
            value={tekst}
            hjelp={
              skjema === 'opprett'
                ? medPassord
                  ? `Brukeren blir medlem av ${valgt?.navn} og får et midlertidig passord som vises én gang.`
                  : `Foreslått av adressen, og kan endres. Brukeren blir medlem av ${valgt?.navn}. Adressen gir ikke i seg selv tilgang til noe.`
                : 'Fagmiljøet opprettes lukket, med deg som administrator. Andre enn systemarkitektene kan bli medlemmer først når det er godkjent åpnet.'
            }
            onChange={(hendelse) => {
              setTekst(hendelse.target.value)
              setEgetBrukernavn(true)
            }}
          />
          <div className="skjema__knapper">
            <Button type="submit" disabled={arbeider !== null || (skjema === 'opprett' && modus === null)}>
              {arbeider === 'skjema' ? 'Lagrer …' : skjema === 'opprett' ? 'Opprett' : 'Opprett fagmiljø'}
            </Button>
            <Button variant="subtle" onClick={() => apneSkjema(null)}>
              Avbryt
            </Button>
          </div>
        </form>
      )}

      {bekreft && bekreft.fagmiljo.id === valgt?.id && (
        <Tilgangsbekreftelse
          // En ny bekreftelse begynner på nytt, også oppslaget i personalkalenderen.
          key={`${bekreft.handling}:${bekreft.medlem.id}:${bekreft.fagmiljo.id}`}
          bekreftelse={bekreft}
          opptatt={arbeider !== null}
          onBekreft={() => bekreftet(bekreft)}
          onAvbryt={() => setBekreft(null)}
        />
      )}

      {stillingsendring && stillingsendring.fagmiljo.id === valgt?.id && (
        <Stillingsskjema
          endring={stillingsendring}
          katalog={stillinger}
          opptatt={arbeider !== null}
          onEndre={(stilling) => setStillingsendring({ ...stillingsendring, stilling })}
          onLagre={() => lagreStilling(stillingsendring)}
          onAvbryt={() => setStillingsendring(null)}
        />
      )}

      {epostendring && epostendring.fagmiljo.id === valgt?.id && (
        <Epostskjema
          endring={epostendring}
          opptatt={arbeider !== null}
          onEndre={(epost) => setEpostendring({ ...epostendring, epost })}
          onLagre={() => lagreEpost(epostendring)}
          onAvbryt={() => setEpostendring(null)}
        />
      )}

      {midlertidig && <Passordkvittering midlertidig={midlertidig} onLukk={() => setMidlertidig(null)} />}

      {kvittering && (
        <p className="brukerliste__kvittering" role="status">
          {kvittering}
        </p>
      )}

      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}

      {!valgt ? (
        <p className="brukerliste__tomt">Du administrerer ingen fagmiljøer.</p>
      ) : !listensFagmiljo ? (
        laster && <Ventefelt tekst="Henter medlemmene …" />
      ) : (
        <>
          <div className="rollegrupper">
            {grupperEtterRolle(gjeldende).map(({ definisjon: d, medlemmer: iGruppen }) => (
              <section
                key={d.rolle}
                className="rollegruppe"
                data-rolle={d.rolle}
                data-ih
                aria-labelledby={`${gruppeId}-${d.rolle}`}
              >
                <div className="rollegruppe__hode">
                  <span className="rollegruppe__ikon">
                    <Ikon navn={d.ikon} storrelse="underpunkt" />
                  </span>
                  <h3 id={`${gruppeId}-${d.rolle}`} className="rollegruppe__tittel">
                    {d.tittel}
                    <span className="rollegruppe__antall">{iGruppen.length}</span>
                  </h3>
                  <p className="rollegruppe__forklaring">{d.forklaring(listensFagmiljo.navn)}</p>
                </div>
                <ul className="brukerliste brukerliste--menyer" aria-label={`${d.tittel} i ${listensFagmiljo.navn}`}>
                  {iGruppen.map(rad(listensFagmiljo))}
                </ul>
              </section>
            ))}
          </div>
          {tidligere.length > 0 && (
            <>
              <h3 className="brukerliste__overskrift">Tidligere medlemmer</h3>
              <ul className="brukerliste brukerliste--menyer" aria-label={`Tidligere medlemmer i ${listensFagmiljo.navn}`}>
                {etterNavn(tidligere).map(rad(listensFagmiljo))}
              </ul>
            </>
          )}
        </>
      )}
    </Modallag>
  )
}

/** Hva personalkalenderen fjerner når medlemskapet avsluttes, slik oppslaget har svart. */
type Kalenderfjerning =
  | { tilstand: 'henter' }
  /** `tekst` er setningene fra kalenderen, `null` når ingenting fjernes. */
  | { tilstand: 'klar'; tekst: string | null }
  /** Oppslaget feilet: ingen vet om noe fjernes. */
  | { tilstand: 'ukjent' }

/**
 * Slår opp hva personalkalenderen fjerner hvis medlemskapet avsluttes
 * (`kalenderfjerningVedAvslutning`). Bare når `gjelder`; ellers er svaret
 * `klar` uten tekst. Et svar som kommer etter at bekreftelsen er lukket,
 * brukes ikke.
 */
function useKalenderfjerning(gjelder: boolean, bruker: string, fagmiljo: string): Kalenderfjerning {
  const [svar, setSvar] = useState<Kalenderfjerning>(gjelder ? { tilstand: 'henter' } : { tilstand: 'klar', tekst: null })
  useEffect(() => {
    if (!gjelder) return
    let aktuell = true
    kalenderfjerningVedAvslutning(bruker, fagmiljo).then(
      (tekst) => aktuell && setSvar({ tilstand: 'klar', tekst }),
      () => aktuell && setSvar({ tilstand: 'ukjent' }),
    )
    return () => {
      aktuell = false
    }
  }, [gjelder, bruker, fagmiljo])
  return svar
}

/**
 * Bekreftelsen før en handling som fjerner tilgang. Den sier hva som skjer,
 * også at kontoen sperres og logges ut når det er det siste medlemskapet, og
 * hva personalkalenderen fjerner (docs/personal-database.md). Avslutningen kan
 * bekreftes først når kalenderen har svart; fjerner den noe, eller vet ingen
 * det, sier knappen det. Til kalenderen har svart, og når den ikke svarer,
 * nevnes den ikke: den som ikke har den, skal ikke se spor av den
 * (docs/personal.md §8.3, K-SKJ-2).
 */
function Tilgangsbekreftelse({
  bekreftelse: {
    medlem,
    handling,
    fagmiljo: { id: fagmiljoId, navn: fagmiljo },
  },
  opptatt,
  onBekreft,
  onAvbryt,
}: {
  bekreftelse: Bekreftelse
  opptatt: boolean
  onBekreft: () => void
  onAvbryt: () => void
}) {
  const navn = visningsnavn(medlem)
  const avslutt = handling === 'avslutt'
  const kalender = useKalenderfjerning(avslutt, medlem.id, fagmiljoId)
  const tittel = avslutt
    ? `Avslutte medlemskapet til ${navn} i ${fagmiljo}?`
    : `Fjerne ${navn} som administrator i ${fagmiljo}?`
  const bekreft = !avslutt
    ? 'Fjern som administrator'
    : kalender.tilstand === 'ukjent'
      ? 'Avslutt likevel'
      : kalender.tilstand === 'klar' && kalender.tekst
        ? 'Avslutt og fjern i kalenderen'
        : 'Avslutt medlemskapet'
  return (
    <Bekreftelseskort
      tittel={tittel}
      bekreft={bekreft}
      opptatt={opptatt || kalender.tilstand === 'henter'}
      onBekreft={onBekreft}
      onAvbryt={onAvbryt}
      tillegg={
        avslutt &&
        !(kalender.tilstand === 'klar' && kalender.tekst === null) && (
          <p className="tilgangsbekreftelse__kalender" aria-live="polite">
            {kalender.tilstand === 'henter' ? (
              <>
                <Venteindikator storrelse="tekst" forsinket /> Ser etter om noe mer fjernes …
              </>
            ) : kalender.tilstand === 'ukjent' ? (
              'Fikk ikke sjekket om noe mer fjernes samtidig, og det som fjernes, kan ikke gjenopprettes. Avbryt og prøv igjen, eller avslutt likevel.'
            ) : (
              kalender.tekst
            )}
          </p>
        )
      }
    >
      {avslutt ? (
        <>
          {navn} mister tilgangen til {fagmiljo}.
          {medlem.administrator && ` ${navn} er også administrator her, og det avsluttes samtidig.`}{' '}
          {medlem.eneste_medlemskap
            ? `Dette er det eneste medlemskapet til ${navn}, så kontoen sperres og logges ut på alle enheter. Du kan gi tilgang igjen senere under «Tidligere medlemmer».`
            : 'Medlemskapene i andre fagmiljøer står.'}
        </>
      ) : (
        `${navn} er fortsatt medlem, men kan ikke lenger administrere medlemmene her.`
      )}
    </Bekreftelseskort>
  )
}

/**
 * Ny e-postadresse til et medlem. Den gamle slutter å virke med det samme,
 * og brukeren logges ut: øktene fornyes ikke, så de stopper innen en time
 * (docs/innlogging.md). Den nye bekreftes av den første koden som virker.
 */
function Epostskjema({
  endring: { medlem, epost },
  opptatt,
  onEndre,
  onLagre,
  onAvbryt,
}: {
  endring: Epostendring
  opptatt: boolean
  onEndre: (epost: string) => void
  onLagre: () => void
  onAvbryt: () => void
}) {
  const navn = visningsnavn(medlem)
  return (
    <form
      className="tilgangsbekreftelse stillingsskjema"
      aria-label={`E-postadressen til ${navn}`}
      noValidate
      onSubmit={(hendelse) => {
        hendelse.preventDefault()
        onLagre()
      }}
    >
      <p className="tilgangsbekreftelse__tittel stillingsskjema__tittel">E-postadressen til {navn}</p>
      <Felt
        merkelapp="E-postadresse"
        type="email"
        autoComplete="off"
        inputMode="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        value={epost}
        hjelp={`Innloggingskoden sendes hit. ${navn} logges ut på alle enheter innen en time og logger inn på nytt med en kode til den nye adressen.`}
        onChange={(hendelse) => onEndre(hendelse.target.value)}
      />
      <div className="skjema__knapper">
        <Button type="submit" disabled={opptatt || normaliserEpost(epost) === (medlem.epost ?? '')}>
          Lagre
        </Button>
        <Button variant="subtle" onClick={onAvbryt}>
          Avbryt
        </Button>
      </div>
    </form>
  )
}

/** Stillingen til et medlem, valgt fra lista og lagret med «Lagre». */
function Stillingsskjema({
  endring: { medlem, stilling },
  katalog,
  opptatt,
  onEndre,
  onLagre,
  onAvbryt,
}: {
  endring: Stillingsendring
  katalog: Stillingskatalog
  opptatt: boolean
  onEndre: (stilling: string | null) => void
  onLagre: () => void
  onAvbryt: () => void
}) {
  const navn = visningsnavn(medlem)
  return (
    <form
      className="tilgangsbekreftelse stillingsskjema"
      aria-label={`Stillingen til ${navn}`}
      onSubmit={(hendelse) => {
        hendelse.preventDefault()
        onLagre()
      }}
    >
      <p className="tilgangsbekreftelse__tittel stillingsskjema__tittel">Stillingen til {navn}</p>
      <Stillingsvelger merkelapp="Stilling" katalog={katalog} verdi={stilling} ingen="Ingen stilling" onEndre={onEndre} />
      <div className="skjema__knapper">
        <Button type="submit" disabled={opptatt || stilling === (medlem.stilling_id ?? null)}>
          Lagre
        </Button>
        <Button variant="subtle" onClick={onAvbryt}>
          Avbryt
        </Button>
      </div>
    </form>
  )
}

/**
 * Det midlertidige passordet, vist én gang.
 *
 * Det lagres ingen steder og kan ikke hentes fram igjen. Mistes det, lages et
 * nytt — derfor står advarselen like tydelig som passordet selv.
 */
function Passordkvittering({ midlertidig, onLukk }: { midlertidig: Midlertidig; onLukk: () => void }) {
  const kopier = useClipboard()
  const [kopiert, setKopiert] = useState(false)

  useEffect(() => {
    setKopiert(false)
  }, [midlertidig])

  return (
    <div className="passordkvittering" role="alert">
      <p className="passordkvittering__tittel">
        <Ikon navn="key" storrelse="underpunkt" />
        <span>
          Midlertidig passord for <strong>{midlertidig.brukernavn}</strong>
        </span>
      </p>
      {midlertidig.fagmiljo && (
        <p className="passordkvittering__fagmiljo">Kontoen er opprettet som medlem av {midlertidig.fagmiljo.navn}.</p>
      )}
      <p className="passordkvittering__passord">
        <code>{midlertidig.midlertidigPassord}</code>
        <Button
          icon={kopiert ? <Ikon navn="bInnenfor" /> : <Ikon navn="copy" />}
          onClick={() => void kopier(midlertidig.midlertidigPassord).then(setKopiert)}
        >
          {kopiert ? 'Kopiert' : 'Kopier'}
        </Button>
      </p>
      <p className="passordkvittering__advarsel">
        Passordet vises bare nå. Gi det til brukeren, som må bytte det ved første innlogging. Blir det borte, må du
        lage et nytt.
      </p>
      <Button variant="kant" onClick={onLukk}>
        Jeg har notert passordet
      </Button>
    </div>
  )
}
