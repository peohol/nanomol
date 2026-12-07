import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MOBILKODE_LENGDE, renMobilkode } from '@delt/mobilinnlogging'
import { godkjennMobilinnlogging, kodeFraAdressen, MOBILMELDING, useTilbyrMobilinnlogging } from '../../auth/mobilinnlogging'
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

/**
 * Lenken fra QR-koden på PC-en (`?mobilinnlogging=KODE`, #757,
 * docs/mobilinnlogging.md): et vindu med koden og «Godkjenn med
 * tilgangsnøkkel». Koden tas ut av adressen med en gang. Står i appen, så
 * en mobil som ikke er logget inn, viser vinduet etter innloggingen.
 */
export function Mobilgodkjenningsvakt() {
  const [kode, setKode] = useState(kodeFraAdressen)
  if (!kode) return null
  return <Mobilgodkjenningsvindu kode={kode} onLukk={() => setKode(null)} />
}

function Mobilgodkjenningsvindu({ kode, onLukk }: { kode: string; onLukk: () => void }) {
  const { feil, arbeider, ferdig, godkjenn } = useGodkjenning()
  return (
    <Modallag apen tittel="Logge inn på PC-en?" ikon="phone" onLukk={onLukk} ark autofokus=".mobilgodkjenning .knapp">
      <div className="skjema mobilgodkjenning">
        <p className="skjema__ingress">Står denne koden på PC-skjermen foran deg?</p>
        <Mobilkode kode={kode} />
        <p className="mobilgodkjenning__advarsel">{ADVARSEL}</p>
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
        {ferdig ? (
          <>
            <Kvittering />
            <Button onClick={onLukk}>Lukk</Button>
          </>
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
