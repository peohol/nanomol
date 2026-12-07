import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MOBILKODE_LENGDE, MOBILSVAR, renMobilkode } from '@delt/mobilinnlogging'
import {
  glemKodeFraAdressen,
  godkjennMobilinnlogging,
  kodeFraAdressen,
  MOBILMELDING,
  slaOppMobilkode,
  useTilbyrMobilinnlogging,
  type Mobilforesporsel,
} from '../../auth/mobilinnlogging'
import { klokkeslett } from '../grupper/gruppechatvisning'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Modallag } from '../Modallag'
import { Felt } from './Felt'
import { Mobilkode } from './Mobilinnlogging'

/** Det som gjelder alle som godkjenner, i én setning. */
const ADVARSEL = 'Godkjenn bare når du selv står ved PC-en og nettopp ba om å logge inn der. PC-en får en egen innlogging på kontoen din.'

/**
 * Godkjenningen av én kode: tilgangsnøkkelen på mobilen, så serveren.
 * Forsøket avbrytes når skjemaet forsvinner, og et avbrutt forsøk gir
 * ingenting.
 */
function useGodkjenning() {
  const [feil, setFeil] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  const [ferdig, setFerdig] = useState(false)
  const forsok = useRef<AbortController | null>(null)

  useEffect(() => () => forsok.current?.abort(), [])

  const godkjenn = async (kode: string) => {
    if (forsok.current) return
    const kontroll = new AbortController()
    forsok.current = kontroll
    setArbeider(true)
    setFeil(null)
    try {
      const melding = await godkjennMobilinnlogging(kode, kontroll.signal)
      if (kontroll.signal.aborted) return
      setFeil(melding)
      setFerdig(melding === null)
    } catch {
      if (!kontroll.signal.aborted) setFeil(MOBILMELDING.virketIkke)
    } finally {
      forsok.current = null
      if (!kontroll.signal.aborted) setArbeider(false)
    }
  }

  /** En ny kode: kvitteringen og feilen for den forrige går bort. */
  const nullstill = () => {
    setFerdig(false)
    setFeil(null)
  }

  return { feil, arbeider, ferdig, godkjenn, nullstill }
}

function Kvittering() {
  return (
    <p className="skjemakvittering mobilgodkjenning__ferdig" role="status">
      <Ikon navn="done" /> Godkjent. PC-en logger inn nå.
    </p>
  )
}

/** Det mobilen vet om koden fra QR-lenken: forespørselen, eller hvorfor den ikke kan godkjennes. */
type Oppslag = Mobilforesporsel | { melding: string }

/**
 * Lenken fra QR-koden på PC-en (`?mobilinnlogging=KODE`, #757,
 * docs/mobilinnlogging.md): et vindu med koden, når den ble laget, og
 * «Godkjenn med tilgangsnøkkel». Koden tas ut av adressen med en gang. Står
 * i appen, så en mobil som ikke er logget inn, viser vinduet etter
 * innloggingen.
 *
 * Vinduet vises bare når serveren har sagt at kontoen kan godkjenne
 * (bryteren og piloten): for alle andre skjer ingenting.
 */
export function Mobilgodkjenningsvakt() {
  const [kode, setKode] = useState(kodeFraAdressen)
  const [oppslag, setOppslag] = useState<Oppslag | null>(null)
  const lukk = () => {
    glemKodeFraAdressen()
    setKode(null)
  }

  useEffect(() => {
    if (!kode) return
    let gjelder = true
    slaOppMobilkode(kode).then(
      (svar) => {
        if (!gjelder) return
        if (svar === 'nei') lukk()
        else setOppslag(svar === 'utlopt' ? { melding: MOBILSVAR.ukjentKode } : svar)
      },
      () => gjelder && setOppslag({ melding: MOBILMELDING.ikkeSjekket }),
    )
    return () => {
      gjelder = false
    }
  }, [kode])

  if (!kode || !oppslag) return null
  return <Mobilgodkjenningsvindu kode={kode} oppslag={oppslag} onLukk={lukk} />
}

function Mobilgodkjenningsvindu({ kode, oppslag, onLukk }: { kode: string; oppslag: Oppslag; onLukk: () => void }) {
  const { feil, arbeider, ferdig, godkjenn } = useGodkjenning()
  const hindring = 'melding' in oppslag ? oppslag.melding : null
  const melding = feil ?? hindring
  return (
    <Modallag apen tittel="Logge inn på PC-en?" ikon="phone" onLukk={onLukk} ark autofokus=".mobilgodkjenning .knapp">
      <div className="skjema mobilgodkjenning">
        <p className="skjema__ingress">Står denne koden på PC-skjermen foran deg?</p>
        <Mobilkode kode={kode} />
        {'opprettet' in oppslag && <p className="mobilgodkjenning__laget">Laget kl. {klokkeslett(new Date(oppslag.opprettet).toISOString())}</p>}
        {!hindring && <p className="mobilgodkjenning__advarsel">{ADVARSEL}</p>}
        {melding && (
          <p className="skjemafeil" role="alert">
            {melding}
          </p>
        )}
        {ferdig ? (
          <>
            <Kvittering />
            <Button onClick={onLukk}>Lukk</Button>
          </>
        ) : hindring ? (
          <Button onClick={onLukk}>Lukk</Button>
        ) : (
          <div className="skjema__knapper">
            <Button icon={<Ikon navn="key" />} disabled={arbeider} onClick={() => void godkjenn(kode)}>
              {arbeider ? 'Venter på tilgangsnøkkelen …' : 'Godkjenn med tilgangsnøkkel'}
            </Button>
            <Button variant="subtle" disabled={arbeider} onClick={onLukk}>
              Avbryt
            </Button>
          </div>
        )}
      </div>
    </Modallag>
  )
}

/**
 * «Logg inn på en PC» under Tilgangsnøkler i kontopanelet: koden skrives
 * inn for hånd, når QR-koden ikke lar seg skanne. Vises bare når
 * innloggingen med mobilen står på.
 */
export function Mobilgodkjenningsskjema() {
  const tilbys = useTilbyrMobilinnlogging()
  const [kode, setKode] = useState('')
  const { feil, arbeider, ferdig, godkjenn, nullstill } = useGodkjenning()
  if (!tilbys) return null

  const send = (hendelse: FormEvent) => {
    hendelse.preventDefault()
    void godkjenn(kode)
  }

  return (
    <form className="skjema mobilgodkjenning" noValidate onSubmit={send} aria-labelledby="mobilgodkjenning-tittel">
      <h4 id="mobilgodkjenning-tittel" className="nokler__fersktittel">
        Logg inn på en PC
      </h4>
      <p className="skjema__ingress">Velg «Logg inn med mobilen» på PC-en, og skriv inn koden den viser.</p>
      <Felt
        merkelapp="Koden på PC-skjermen"
        name="mobilkode"
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        maxLength={MOBILKODE_LENGDE + 2}
        readOnly={arbeider}
        hjelp={ADVARSEL}
        value={kode}
        onChange={(hendelse) => {
          setKode(renMobilkode(hendelse.target.value).slice(0, MOBILKODE_LENGDE))
          nullstill()
        }}
      />
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      {ferdig && <Kvittering />}
      <Button type="submit" variant="kant" icon={<Ikon navn="key" />} disabled={arbeider}>
        {arbeider ? 'Venter på tilgangsnøkkelen …' : 'Godkjenn med tilgangsnøkkel'}
      </Button>
    </form>
  )
}
