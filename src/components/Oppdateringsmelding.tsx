import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useJevnligSjekk } from '../hooks/useJevnligSjekk'
import { oppdaterOgTaVare, type Oppdateringsvalg } from '../oppdatering/bevaring'
import { klargjoring as appensKlargjoring, type Klargjoring } from '../oppdatering/forberedelse'
import { berortAvNyVersjon, gjeldendeSide, lyttEtterSide, vedRoligOyeblikk, ventPaaRo } from '../oppdatering/sider'
import { hentUtlagtBygg, KJORER, nyVersjon, type Byggopplysninger } from '../oppdatering/versjon'
import { Ikon } from './ikon/Ikon'
import '../styles/oppdatering.css'
import { APPNAVN } from '@delt/identitet'
import { useVentelag } from './venting/Ventelag'

/** Hvor ofte appen spør om en ny versjon er lagt ut, mens fanen er synlig. */
export const SJEKK_VERSJON_HVER = 60_000

/**
 * Hvor lenge brukeren må la appen være etter et rolig øyeblikk før den nye
 * versjonen tas i bruk i stillhet. Er hen i gang igjen før det, venter appen
 * til neste gang, så omlastingen ikke tar tastetrykk.
 */
export const STILLE_ETTER = 1_000

/** Oppdaterer i stillhet: det brukeren holdt på med, kommer tilbake, men ikke rulleplassen på siden hen forlot. */
const oppdaterIStillhet = () => oppdaterOgTaVare(undefined, { rulling: false })

/** Oppdaterer med «Oppdater nå», eller «Oppdater likevel» når det brukeren holder på med, ikke lot seg ta vare på. */
const oppdaterMedValg = (valg?: Oppdateringsvalg) => oppdaterOgTaVare(undefined, valg)

/** Svaret fra en oppdatering: `false` når det brukeren holder på med, ikke lot seg ta vare på, og siden står. */
type Oppdatering = boolean | void

/** En ny versjon som er funnet, og om den ble funnet fordi en del av appen ikke lot seg laste. */
interface Funnet {
  bygg: Byggopplysninger
  lastefeil: boolean
}

/**
 * Det øverste laget som står åpent: et modalt lag ligger over alt annet og
 * gjør resten av siden utilgjengelig, så meldingen må stå i det for å synes og
 * kunne trykkes på. Ellers står den i dokumentet.
 */
export function useOversteLag(aktiv: boolean): HTMLElement | null {
  const [lag, setLag] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!aktiv) return
    const finn = () => {
      const apne = document.querySelectorAll<HTMLDialogElement>('dialog[open]')
      setLag(apne[apne.length - 1] ?? document.body)
    }
    finn()
    const vakt = new MutationObserver(finn)
    vakt.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    return () => vakt.disconnect()
  }, [aktiv])
  return aktiv ? lag : null
}

/**
 * Meldingen om at en ny versjon av appen er lagt ut, med «Oppdater nå».
 *
 * Appen spør jevnlig, og når fanen får fokus igjen, om versjonen som er lagt
 * ut, er en annen enn den som kjører (`src/oppdatering/versjon.ts`). En stille
 * designjustering gir ingen melding. Den spør også med én gang en del av appen
 * ikke lar seg laste, som skjer når filene til det gamle bygget er borte; da
 * holder det at bygget er et annet.
 *
 * Meldingen står bare når den nye versjonen berører siden brukeren er på,
 * eller vinduet som står åpent over den (`src/oppdatering/sider.ts`), eller
 * når en del av appen ikke lar seg laste. Ellers tas versjonen i bruk i
 * stillhet i neste rolige øyeblikk — når brukeren går til en annen side eller
 * nullstiller fortolkningen — så sant hen ikke er i gang med noe igjen med én
 * gang etterpå, og ikke noe vindu står åpent. Går brukeren til en side den
 * berører, og er i gang før versjonen er tatt i bruk, kommer meldingen.
 *
 * Før siden lastes på nytt, sjekkes det at den nye versjonen faktisk kan
 * hentes (`src/oppdatering/forberedelse.ts`), så brukeren kommer tilbake til
 * siden og ikke til «Fikk ikke hentet appen». Sjekken begynner så snart den
 * nye versjonen er funnet. Lar den seg ikke hente, blir den gamle versjonen
 * stående, og meldingen sier fra og lar brukeren prøve igjen; i stillhet
 * oppdateres det bare når sjekken alt har lyktes.
 *
 * Meldingen forsvinner ikke av seg selv og kan ikke lukkes: den gamle
 * versjonen skal ikke brukes videre på en side den berører. «Oppdater nå»
 * tar vare på det brukeren holder på med — vinduer som står åpne, skjemaer som
 * er halvveis skrevet, valgene i fortolkningen og hvor langt ned siden er
 * rullet — og laster siden på nytt med den nye versjonen, der det kommer
 * tilbake (`src/oppdatering/`). En oppdatering i stillhet tar vare på det
 * samme, bortsett fra rullingen.
 *
 * Lar det brukeren holder på med, seg ikke ta vare på — lagringen i fanen er
 * full, som den kan bli med et stort utkast med mange figurer — lastes siden
 * ikke på nytt. Meldingen sier fra, så brukeren kan lagre først og prøve
 * igjen, eller velge «Oppdater likevel» og miste det som ikke er lagret. Det
 * gjelder også en oppdatering i stillhet.
 *
 * Står den i appens rot, virker den også på innloggingssiden.
 */
export function Oppdateringsmelding({
  aktiv = !import.meta.env.DEV,
  hent = hentUtlagtBygg,
  oppdater = oppdaterMedValg,
  oppdaterStille = oppdaterIStillhet,
  stilleEtter = STILLE_ETTER,
  klargjoring = appensKlargjoring,
}: {
  /** Av i utviklingsserveren, som ikke legger ut noen versjonsfil. */
  aktiv?: boolean
  hent?: () => Promise<Byggopplysninger | null>
  oppdater?: (valg?: Oppdateringsvalg) => Oppdatering
  oppdaterStille?: () => Oppdatering
  stilleEtter?: number
  klargjoring?: Klargjoring
}) {
  const [ny, setNy] = useState<Funnet | null>(null)
  const [oppdaterer, setOppdaterer] = useState(false)
  // Det som endres mens appen gjøres klar, ville ikke blitt tatt vare på.
  // Uten egen forklaring: meldingen selv står over laget og sier «Oppdaterer …».
  useVentelag(oppdaterer)
  /** Den nye versjonen lot seg ikke hente da brukeren trykket «Oppdater nå». */
  const [ikkeHentet, setIkkeHentet] = useState(false)
  /** Det brukeren holder på med, lot seg ikke ta vare på, og siden ble ikke lastet på nytt. */
  const [ikkeBevart, setIkkeBevart] = useState(false)
  const nyttBygg = ny?.bygg ?? null
  const byggRef = useRef(nyttBygg)
  byggRef.current = nyttBygg
  /** Et rolig øyeblikk er nettopp kommet, og appen venter på å oppdatere i stillhet. */
  const [venter, setVenter] = useState(false)
  const side = useSyncExternalStore(lyttEtterSide, gjeldendeSide)

  const spor = useCallback(
    (alleBygg: boolean) => {
      if (!aktiv) return
      void hent().then((utlagt) => {
        const bygg = nyVersjon(utlagt, undefined, { alleBygg })
        if (!bygg) return
        setNy((forrige) => {
          const lastefeil = alleBygg || (forrige?.lastefeil ?? false)
          return forrige?.bygg.bygg === bygg.bygg && forrige.lastefeil === lastefeil ? forrige : { bygg, lastefeil }
        })
      })
    },
    [aktiv, hent],
  )
  const sjekk = useCallback(() => spor(false), [spor])
  useJevnligSjekk(sjekk, SJEKK_VERSJON_HVER)

  // En del av appen som ikke lar seg laste, er ofte en fil fra et bygg som er
  // byttet ut. Da spørres det med én gang, i stedet for ved neste runde, og
  // et hvilket som helst annet bygg er grunn nok, også en stille endring.
  useEffect(() => {
    const lastefeil = () => spor(true)
    window.addEventListener('vite:preloadError', lastefeil)
    return () => window.removeEventListener('vite:preloadError', lastefeil)
  }, [spor])

  // Sjekken av at den nye versjonen kan hentes, begynner med én gang, så den
  // er ferdig når brukeren trykker, eller når et rolig øyeblikk kommer.
  useEffect(() => {
    if (nyttBygg) void klargjoring.start(nyttBygg)
  }, [nyttBygg, klargjoring])

  // Når en ny versjon er funnet, tas den i bruk i stillhet i hvert rolige
  // øyeblikk der brukeren ikke er i gang igjen med én gang, og ikke noe vindu
  // står åpent. Det gjelder også når meldingen står.
  const harNy = ny !== null
  useEffect(() => {
    if (!harNy) return
    let avbryt: (() => void) | null = null
    const stopp = vedRoligOyeblikk(() => {
      avbryt?.()
      setVenter(true)
      avbryt = ventPaaRo(
        stilleEtter,
        () => {
          avbryt = null
          const bygg = byggRef.current
          if (!document.querySelector('dialog[open]') && bygg && klargjoring.klar(bygg)) {
            if (oppdaterStille() !== false) return
            setIkkeBevart(true)
          }
          // Et vindu står åpent, eller den nye versjonen er ikke hentet ennå:
          // neste rolige øyeblikk.
          if (bygg) void klargjoring.start(bygg)
          setVenter(false)
        },
        () => {
          avbryt = null
          setVenter(false)
        },
      )
    })
    return () => {
      stopp()
      avbryt?.()
    }
  }, [harNy, oppdaterStille, stilleEtter, klargjoring])

  const lag = useOversteLag(harNy)
  if (!ny || !lag) return null
  const vinduApent = lag !== document.body
  const berort = ny.lastefeil || berortAvNyVersjon(ny.bygg.endringer, KJORER.oppdatering, side, vinduApent)
  // Har brukeren trykket «Oppdater nå», blir meldingen stående til siden lastes.
  if (!oppdaterer && !ikkeBevart && (venter || !berort)) return null

  const bygg = ny.bygg
  return createPortal(
    <div className="oppdateringsmelding" role="alert">
      <p className="oppdateringsmelding__tekst">
        <strong>En ny versjon av {APPNAVN} er klar{bygg.versjon ? ` (${bygg.versjon})` : ''}.</strong>{' '}
        {ikkeHentet
          ? 'Fikk ikke hentet den. Sjekk nettforbindelsen og prøv igjen. Det du holder på med, blir stående.'
          : ikkeBevart
            ? 'Det du holder på med, er for stort til å tas vare på gjennom oppdateringen. Lagre det først og prøv igjen, eller oppdater likevel og mist det som ikke er lagret.'
            : 'Oppdater for å ta den i bruk. Det du holder på med, blir stående.'}
      </p>
      {[false, ...(ikkeBevart && !oppdaterer ? [true] : [])].map((likevel) => (
        <button
          key={String(likevel)}
          type="button"
          className="oppdateringsmelding__knapp"
          disabled={oppdaterer}
          onClick={() => {
            setOppdaterer(true)
            setIkkeHentet(false)
            void klargjoring.start(bygg).then((klar) => {
              if (klar && oppdater(likevel ? { likevel } : undefined) !== false) return
              setOppdaterer(false)
              if (klar) setIkkeBevart(true)
              else setIkkeHentet(true)
            })
          }}
        >
          <Ikon navn="reset" storrelse="ui" />
          {likevel
            ? 'Oppdater likevel'
            : oppdaterer
              ? 'Oppdaterer …'
              : ikkeHentet || ikkeBevart
                ? 'Prøv igjen'
                : 'Oppdater nå'}
        </button>
      ))}
    </div>,
    lag,
  )
}
