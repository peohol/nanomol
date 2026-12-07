import { useEffect, useRef, useState, type FormEvent } from 'react'
import { KODELENGDE, KODELEVETID_SEKUNDER, NY_KODE_ETTER_SEKUNDER } from '@delt/engangskode'
import { OUS_DOMENE } from '@delt/epost'
import { KONFIGURASJON_MANGLER } from '../../auth/klient'
import { useInnloggingsmodus } from '../../auth/innloggingsmodus'
import { useOkt } from '../../auth/okt'
import { MAKS_UTEN_HUSK_MS } from '../../auth/oktlagring'
import { useTilbyrMobilinnlogging } from '../../auth/mobilinnlogging'
import { loggInnMedTilgangsnokkel, useTilbyrTilgangsnokkel } from '../../auth/tilgangsnokler'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Uavklartevarsler } from '../varsler/Uavklartevarsler'
import { Felt } from './Felt'
import { Mobilinnlogging } from './Mobilinnlogging'

const KONTAKTFEIL = 'Fikk ikke kontakt med brukerdatabasen. Prøv igjen.'

/**
 * Innloggingssiden (docs/innlogging.md).
 *
 * Med engangskode på e-post: adressen, så koden. Så lenge Nanomol bruker
 * passord, brukernavn og passord som før; i overgangen begge, med koden
 * først. Når piloten med tilgangsnøkler står på (docs/tilgangsnokler.md),
 * tilbyr siden også «Logg inn med tilgangsnøkkel», og når innloggingen med
 * mobilen gjør det (docs/mobilinnlogging.md), «Logg inn med mobilen». Det finnes ingen
 * registrering. Svarene sier det samme om alle adresser og brukernavn, så
 * siden kan ikke brukes til å finne ut hvem som har konto.
 */
export function Innlogging() {
  const { mangler } = useOkt()
  const modus = useInnloggingsmodus()
  const [medPassord, setMedPassord] = useBevart('innlogging/passord', false)
  const [medMobil, setMedMobil] = useBevart('innlogging/mobil', false)
  const tilbyrMobil = useTilbyrMobilinnlogging()

  if (mangler) {
    return (
      <p className="skjemafeil" role="alert">
        {KONFIGURASJON_MANGLER}
      </p>
    )
  }
  if (modus === null) return null
  if (medMobil && tilbyrMobil) return <MedMobilen onAvbryt={() => setMedMobil(false)} />
  const tilMobil = tilbyrMobil ? () => setMedMobil(true) : undefined
  if (modus === 'passord') return <Passordinnlogging tilMobil={tilMobil} />
  if (modus === 'overgang' && medPassord) return <Passordinnlogging tilKode={() => setMedPassord(false)} tilMobil={tilMobil} />
  return <Kodeinnlogging tilPassord={modus === 'overgang' ? () => setMedPassord(true) : undefined} tilMobil={tilMobil} />
}

/** «Logg inn med mobilen» (#757), med det samme «Hold meg innlogget»-valget som de andre skjemaene. */
function MedMobilen({ onAvbryt }: { onAvbryt: () => void }) {
  const [husk, setHusk] = useBevart('innlogging/husk', false)
  return <Mobilinnlogging husk={husk} huskMeg={<HuskMeg husk={husk} onEndre={setHusk} />} onAvbryt={onAvbryt} />
}

/** «Hold meg innlogget på denne enheten», av som standard (`src/auth/oktlagring.ts`). */
function HuskMeg({ husk, onEndre, opptatt = false }: { husk: boolean; onEndre: (husk: boolean) => void; opptatt?: boolean }) {
  return (
    <label className="avkryssing">
      <input type="checkbox" name="remember" checked={husk} disabled={opptatt} onChange={(e) => onEndre(e.target.checked)} />
      Hold meg innlogget på denne enheten
    </label>
  )
}

/**
 * Innloggingen med tilgangsnøkkel, for piloten med systemarkitektene
 * (docs/tilgangsnokler.md): bare når piloten står på og nettleseren og
 * adressen kan bruke nøkler. Skjemaet rundt bruker `arbeider` i sin egen
 * opptatt-tilstand, så kode, passord, «Hold meg innlogget» og byttet mellom
 * dem står stille mens enheten spør (også en treg innlogging med mobilen ved
 * siden av PC-en). Forsøket avbrytes når skjemaet forsvinner, og et avbrutt
 * forsøk gir ingenting.
 */
function useNokkelinnlogging(husk: boolean) {
  const tilbys = useTilbyrTilgangsnokkel()
  const [feil, setFeil] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  const forsok = useRef<AbortController | null>(null)

  useEffect(() => () => forsok.current?.abort(), [])

  const start = async () => {
    if (forsok.current) return
    const kontroll = new AbortController()
    forsok.current = kontroll
    setArbeider(true)
    setFeil(null)
    try {
      const melding = await loggInnMedTilgangsnokkel(husk, kontroll.signal)
      if (!kontroll.signal.aborted) setFeil(melding)
    } catch {
      if (!kontroll.signal.aborted) setFeil(KONTAKTFEIL)
    } finally {
      forsok.current = null
      if (!kontroll.signal.aborted) setArbeider(false)
    }
  }

  return { tilbys, feil, arbeider, start }
}

/**
 * De andre måtene å logge inn på, under skjemaet: med tilgangsnøkkel på
 * enheten, og med mobilen (når de står på).
 */
function Andrevalg({ nokkel, opptatt, tilMobil }: { nokkel: ReturnType<typeof useNokkelinnlogging>; opptatt: boolean; tilMobil?: () => void }) {
  if (!nokkel.tilbys && !tilMobil) return null
  return (
    <div className="nokkelinnlogging">
      <p className="nokkelinnlogging__skille">eller</p>
      {nokkel.tilbys && (
        <Button variant="kant" icon={<Ikon navn="key" />} disabled={opptatt} onClick={() => void nokkel.start()}>
          {nokkel.arbeider ? 'Venter på enheten …' : 'Logg inn med tilgangsnøkkel'}
        </Button>
      )}
      {tilMobil && (
        <Button variant="kant" icon={<Ikon navn="phone" />} disabled={opptatt} onClick={tilMobil}>
          Logg inn med mobilen
        </Button>
      )}
      {nokkel.feil && (
        <p className="skjemafeil" role="alert">
          {nokkel.feil}
        </p>
      )}
    </div>
  )
}

/** Sekunder igjen til en ny kode kan sendes etter `sendtKl`. */
function sekunderIgjen(sendtKl: number | null): number {
  if (sendtKl === null) return 0
  return Math.max(0, Math.ceil((sendtKl + NY_KODE_ETTER_SEKUNDER * 1000 - Date.now()) / 1000))
}

/** Sekundene igjen, talt ned hvert sekund. */
function useNedtelling(sendtKl: number | null): number {
  const [sekunder, setSekunder] = useState(() => sekunderIgjen(sendtKl))
  useEffect(() => {
    setSekunder(sekunderIgjen(sendtKl))
    if (sendtKl === null) return
    const tikk = window.setInterval(() => {
      const igjen = sekunderIgjen(sendtKl)
      setSekunder(igjen)
      if (igjen === 0) window.clearInterval(tikk)
    }, 1000)
    return () => window.clearInterval(tikk)
  }, [sendtKl])
  return sekunder
}

function Kodeinnlogging({ tilPassord, tilMobil }: { tilPassord?: () => void; tilMobil?: () => void }) {
  const { sendEngangskode, loggInnMedKode } = useOkt()
  const [epost, setEpost] = useBevart('innlogging/epost', '')
  const [steg, setSteg] = useBevart<'epost' | 'kode'>('innlogging/steg', 'epost')
  const [husk, setHusk] = useBevart('innlogging/husk', false)
  /** Adressen koden faktisk ble sendt til. Koden sjekkes mot den, ikke mot feltet. */
  const [sendtTil, setSendtTil] = useBevart('innlogging/sendt_til', '')
  const [kode, setKode] = useState('')
  const [sendtKl, setSendtKl] = useState<number | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [kvittering, setKvittering] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  const nokkel = useNokkelinnlogging(husk)
  /** Ett skjema om gangen: koden eller nøkkelen. */
  const opptatt = arbeider || nokkel.arbeider
  const vent = useNedtelling(sendtKl)

  /** Kjører et kall mot Auth med én melding om noe gikk galt. */
  const utfor = async (kall: () => Promise<string | null>): Promise<boolean> => {
    if (opptatt) return false
    setArbeider(true)
    setFeil(null)
    setKvittering(null)
    try {
      const melding = await kall()
      setFeil(melding)
      return melding === null
    } catch {
      setFeil(KONTAKTFEIL)
      return false
    } finally {
      setArbeider(false)
    }
  }

  const mottaker = sendtTil || epost

  /** Sender koden: fra steg 1 til adressen i feltet, ellers på nytt til den samme. */
  const send = async (hendelse?: FormEvent) => {
    hendelse?.preventDefault()
    const til = hendelse ? epost : mottaker
    if (await utfor(() => sendEngangskode(til))) {
      setSendtTil(til)
      setSteg('kode')
      setKode('')
      setSendtKl(Date.now())
      if (!hendelse) setKvittering('En ny kode er sendt. Bruk den nyeste.')
    }
  }

  const loggInn = async (verdi = kode) => {
    if (await utfor(() => loggInnMedKode(mottaker, verdi, husk))) setSteg('epost')
  }

  const skrivKode = (raatekst: string) => {
    // Bare sifrene, også når koden limes inn med mellomrom.
    const ny = raatekst.replace(/\D/g, '').slice(0, KODELENGDE)
    setKode(ny)
    if (ny.length === KODELENGDE && ny !== kode) void loggInn(ny)
  }

  if (steg === 'epost') {
    return (
      <form className="skjema" noValidate onSubmit={(hendelse) => void send(hendelse)}>
        <Uavklartevarsler konto={null} />
        <Felt
          merkelapp="E-postadresse"
          hjelp={`Adressen kontoen din har, vanligvis jobbadressen (brukernavn@${OUS_DOMENE}).`}
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          // Markøren skal stå i feltet med én gang; siden har ingenting annet.
          autoFocus
          // Adressen står fast mens koden sendes til den.
          readOnly={opptatt}
          value={epost}
          onChange={(hendelse) => setEpost(hendelse.target.value)}
        />
        {/* Valget tas før koden: den sendes inn av seg selv når den er skrevet. */}
        <HuskMeg husk={husk} onEndre={setHusk} opptatt={opptatt} />

        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}

        <Button type="submit" disabled={opptatt}>
          {arbeider ? 'Sender …' : 'Send engangskode'}
        </Button>
        <Andrevalg nokkel={nokkel} opptatt={opptatt} tilMobil={tilMobil} />
        {tilPassord && (
          <Button variant="subtle" disabled={opptatt} onClick={tilPassord}>
            Logg inn med passord i stedet
          </Button>
        )}
      </form>
    )
  }

  return (
    <form
      className="skjema"
      noValidate
      onSubmit={(hendelse) => {
        hendelse.preventDefault()
        void loggInn()
      }}
    >
      <Uavklartevarsler konto={null} />
      <p className="skjema__ingress">
        Er <strong>{mottaker.trim()}</strong> registrert hos oss, får du en kode på e-post nå. Den virker én gang og i{' '}
        {KODELEVETID_SEKUNDER / 60} minutter.{' '}
        {husk ? 'Du holdes innlogget på denne enheten.' : `Du logges ut når nettleseren lukkes, og senest etter ${MAKS_UTEN_HUSK_MS / 3_600_000} timer.`}
      </p>
      <Felt
        merkelapp="Engangskode"
        name="one-time-code"
        autoComplete="one-time-code"
        inputMode="numeric"
        autoFocus
        value={kode}
        onChange={(hendelse) => skrivKode(hendelse.target.value)}
      />

      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      <p className="skjemakvittering" role="status">
        {kvittering}
      </p>

      <Button type="submit" disabled={arbeider}>
        {arbeider ? 'Logger inn …' : 'Logg inn'}
      </Button>
      <div className="skjema__knapper">
        <Button variant="subtle" disabled={arbeider || vent > 0} onClick={() => void send()}>
          {vent > 0 ? `Send ny kode (${vent} s)` : 'Send ny kode'}
        </Button>
        <Button
          variant="subtle"
          disabled={arbeider}
          onClick={() => {
            setSteg('epost')
            setSendtTil('')
            setKode('')
            setFeil(null)
            setKvittering(null)
          }}
        >
          Bruk en annen e-postadresse
        </Button>
      </div>
    </form>
  )
}

/**
 * Brukernavn eller e-postadresse og passord, så lenge Nanomol bruker passord.
 * Brukernavnet virker også etter at kontoen har fått OUS-adressen sin
 * (`passordadresser`).
 * Feilmeldingen er den samme uansett hva som var galt — se `INNLOGGING_FEILET`.
 */
function Passordinnlogging({ tilKode, tilMobil }: { tilKode?: () => void; tilMobil?: () => void }) {
  const { loggInn } = useOkt()
  const [innlogging, setInnlogging] = useState('')
  const [passord, setPassord] = useState('')
  const [husk, setHusk] = useBevart('innlogging/husk', false)
  const [feil, setFeil] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  const nokkel = useNokkelinnlogging(husk)
  /** Ett skjema om gangen: passordet eller nøkkelen. */
  const opptatt = arbeider || nokkel.arbeider

  const send = async (hendelse: FormEvent) => {
    hendelse.preventDefault()
    if (opptatt) return
    setArbeider(true)
    setFeil(null)
    try {
      setFeil(await loggInn(innlogging, passord, husk))
    } catch {
      setFeil(KONTAKTFEIL)
    } finally {
      setArbeider(false)
    }
  }

  return (
    <form className="skjema" onSubmit={(hendelse) => void send(hendelse)}>
      <Uavklartevarsler konto={null} />
      <Felt
        merkelapp="Brukernavn eller e-postadresse"
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        // Markøren skal stå i feltet med én gang; siden har ingenting annet.
        autoFocus
        value={innlogging}
        onChange={(hendelse) => setInnlogging(hendelse.target.value)}
      />
      <Felt
        merkelapp="Passord"
        type="password"
        name="password"
        autoComplete="current-password"
        value={passord}
        onChange={(hendelse) => setPassord(hendelse.target.value)}
      />
      <HuskMeg husk={husk} onEndre={setHusk} opptatt={opptatt} />

      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}

      <Button type="submit" disabled={opptatt}>
        {arbeider ? 'Logger inn …' : 'Logg inn'}
      </Button>
      <Andrevalg nokkel={nokkel} opptatt={opptatt} tilMobil={tilMobil} />
      {tilKode && (
        <Button variant="subtle" disabled={opptatt} onClick={tilKode}>
          Logg inn med kode i stedet
        </Button>
      )}
    </form>
  )
}
