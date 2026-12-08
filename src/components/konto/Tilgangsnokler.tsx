import { useEffect, useRef, useState, type FormEvent } from 'react'
import { KODELENGDE } from '@delt/engangskode'
import { NOKKELDOMENE, NOKKELNAVN_MAKS } from '@delt/tilgangsnokkel'
import { sendEngangskode } from '../../auth/api'
import { useOkt } from '../../auth/okt'
import {
  bekreftMedKode,
  fjernTilgangsnokkel,
  giNokkelNavn,
  hentTilgangsnokler,
  kanBrukeTilgangsnokler,
  leggTilTilgangsnokkel,
  NOKKELMELDING,
  nokkelstotte,
  type Tilgangsnokkel,
} from '../../auth/tilgangsnokler'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Bekreftelseskort } from './Bekreftelseskort'
import { Felt } from './Felt'
import { Mobilgodkjenningsskjema } from './Mobilgodkjenning'

const DATO = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'long', year: 'numeric' })

/** «i dag», «i går» eller datoen. */
function dag(iso: string, naa = new Date()): string {
  const d = new Date(iso)
  const dager = Math.round((new Date(naa.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  if (dager === 0) return 'i dag'
  if (dager === 1) return 'i går'
  return DATO.format(d)
}

/** Når nøkkelen ble lagt til og sist brukt, i én setning. */
export function nokkelhistorikk(nokkel: Tilgangsnokkel, naa = new Date()): string {
  const lagtTil = `Lagt til ${dag(nokkel.created_at, naa)}`
  return nokkel.last_used_at ? `${lagtTil}, sist brukt ${dag(nokkel.last_used_at, naa)}.` : `${lagtTil}, ikke brukt ennå.`
}

/**
 * «Tilgangsnøkler» i kontopanelet, for dem som kan bruke dem (#736, #779,
 * docs/tilgangsnokler.md): nøklene til kontoen, med navn, når de ble lagt
 * til og sist brukt; legg til, gi nytt navn og fjern. Og, når innloggingen
 * med mobilen står på, godkjenning av en innlogging på en PC med koden PC-en
 * viser (#757, `Mobilgodkjenning.tsx`).
 *
 * En ny nøkkel krever en fersk innlogging. Er innloggingen eldre enn ti
 * minutter, ber panelet om en engangskode til kontoens adresse først, og
 * legger så til nøkkelen. Databasen avgjør det samme selv.
 *
 * Vises bare for dem serveren sier kan bruke nøkler. På en adresse nøklene ikke
 * er bundet til (den gamle adressen), eller i en nettleser uten støtte, sier
 * den hvorfor i stedet for å vise knappene.
 */
export function Tilgangsnokler({ apen }: { apen: boolean }) {
  const [kan, setKan] = useState(false)
  useEffect(() => {
    if (!apen) return
    let gjelder = true
    kanBrukeTilgangsnokler().then(
      (svar) => gjelder && setKan(svar),
      () => gjelder && setKan(false),
    )
    return () => {
      gjelder = false
    }
  }, [apen])

  if (!kan) return null
  return (
    <>
      <hr className="skille" />
      <section className="nokler" aria-labelledby="nokler-tittel">
        <h3 id="nokler-tittel" className="skjema__bolktittel">
          Tilgangsnøkler
        </h3>
        <Nokkelinnhold />
      </section>
    </>
  )
}

function Nokkelinnhold() {
  const stotte = nokkelstotte()
  if (stotte === 'adresse') {
    return (
      <p className="skjema__ingress">
        Tilgangsnøkler virker bare på {NOKKELDOMENE}. Åpne Nanomol der for å legge til eller bruke en nøkkel.
      </p>
    )
  }
  if (stotte === 'nettleser') return <p className="skjema__ingress">{NOKKELMELDING.stottesIkke}</p>
  return (
    <>
      <Nokkelliste />
      <Mobilgodkjenningsskjema />
    </>
  )
}

type Steg = 'liste' | 'bekreft' | 'kode'

function Nokkelliste() {
  const { epost } = useOkt()
  const [nokler, setNokler] = useState<Tilgangsnokkel[] | null>(null)
  const [steg, setSteg] = useBevart<Steg>('tilgangsnokler/steg', 'liste')
  const [redigerer, setRedigerer] = useBevart<string | null>('tilgangsnokler/redigerer', null)
  const [fjerner, setFjerner] = useState<string | null>(null)
  const [ny, setNy] = useState<string | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [kvittering, setKvittering] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(false)
  /** Det samme som `arbeider`, men lest der og da: neste steg kan starte rett etter det forrige. */
  const opptatt = useRef(false)

  const last = async () => {
    try {
      setNokler(await hentTilgangsnokler())
    } catch (aarsak) {
      setFeil(aarsak instanceof Error ? aarsak.message : NOKKELMELDING.virketIkke)
      setNokler([])
    }
  }
  useEffect(() => {
    void last()
  }, [])

  /** Kjører et arbeid med én melding om noe gikk galt. */
  const utfor = async (arbeid: () => Promise<string | null>): Promise<boolean> => {
    if (opptatt.current) return false
    opptatt.current = true
    setArbeider(true)
    setFeil(null)
    setKvittering(null)
    try {
      const melding = await arbeid()
      setFeil(melding)
      return melding === null
    } catch {
      setFeil(NOKKELMELDING.virketIkke)
      return false
    } finally {
      opptatt.current = false
      setArbeider(false)
    }
  }

  const leggTil = () =>
    utfor(async () => {
      const svar = await leggTilTilgangsnokkel()
      if (svar === 'fersk') {
        setSteg('bekreft')
        return null
      }
      if ('feil' in svar) return svar.feil
      setSteg('liste')
      setNy(svar.nokkel.id)
      setRedigerer(svar.nokkel.id)
      setKvittering('Nøkkelen er lagt til. Gi den et navn du kjenner igjen.')
      await last()
      return null
    })

  const giNavn = (id: string, navn: string) =>
    utfor(async () => {
      const melding = await giNokkelNavn(id, navn)
      if (melding) return melding
      setRedigerer(null)
      setNy(null)
      setKvittering('Navnet er lagret.')
      await last()
      return null
    })

  const fjern = (id: string) =>
    utfor(async () => {
      const melding = await fjernTilgangsnokkel(id)
      if (melding) return melding
      setFjerner(null)
      setKvittering('Nøkkelen er fjernet, og innlogginger med tilgangsnøkkel på andre enheter er avsluttet.')
      await last()
      return null
    })

  return (
    <div className="nokler__innhold">
      <p className="skjema__ingress">
        Med en tilgangsnøkkel logger du inn med fingeren, ansiktet eller PIN-koden på enheten, uten kode på e-post.
        Engangskoden virker som før.
      </p>

      {nokler === null ? (
        <p className="skjema__ingress" aria-busy="true">
          Henter nøklene …
        </p>
      ) : nokler.length === 0 ? (
        <p className="nokler__tom">Du har ingen tilgangsnøkler ennå.</p>
      ) : (
        <ul className="nokler__liste">
          {nokler.map((nokkel) => (
            <li key={nokkel.id} className={nokkel.id === ny ? 'nokler__rad nokler__rad--ny' : 'nokler__rad'}>
              <span className="nokler__merke" aria-hidden="true">
                <Ikon navn="key" />
              </span>
              {redigerer === nokkel.id ? (
                <Navneskjema
                  nokkel={nokkel}
                  arbeider={arbeider}
                  onLagre={(navn) => void giNavn(nokkel.id, navn)}
                  onAvbryt={() => {
                    setRedigerer(null)
                    setNy(null)
                  }}
                />
              ) : (
                <>
                  <div className="nokler__tekst">
                    <span className="nokler__navn">{nokkel.friendly_name || 'Tilgangsnøkkel'}</span>
                    <span className="nokler__historikk">{nokkelhistorikk(nokkel)}</span>
                  </div>
                  <div className="nokler__handlinger">
                    <Button variant="kant" disabled={arbeider} onClick={() => setRedigerer(nokkel.id)}>
                      Gi nytt navn
                    </Button>
                    <Button variant="kant" disabled={arbeider} onClick={() => setFjerner(nokkel.id)}>
                      Fjern
                    </Button>
                  </div>
                </>
              )}
              {fjerner === nokkel.id && (
                <div className="nokler__bekreftelse">
                  <Bekreftelseskort
                    tittel={`Fjerne «${nokkel.friendly_name || 'Tilgangsnøkkel'}»?`}
                    bekreft="Fjern nøkkelen"
                    opptatt={arbeider}
                    onBekreft={() => void fjern(nokkel.id)}
                    onAvbryt={() => setFjerner(null)}
                  >
                    Du kan ikke lenger logge inn med denne nøkkelen, og innlogginger gjort med tilgangsnøkkel på andre enheter blir
                    avsluttet. Har du mistet enheten, fjerner du den her. Engangskoden på e-post virker som før.
                  </Bekreftelseskort>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {steg !== 'liste' && epost ? (
        <Ferskinnlogging
          epost={epost}
          steg={steg}
          arbeider={arbeider}
          utfor={utfor}
          onSendt={() => setSteg('kode')}
          onBekreftet={() => void leggTil()}
          onAvbryt={() => {
            setSteg('liste')
            setFeil(null)
          }}
        />
      ) : (
        <div className="skjema__knapper">
          <Button variant="kant" icon={<Ikon navn="plus" />} disabled={arbeider || nokler === null} onClick={() => void leggTil()}>
            {arbeider ? 'Venter på enheten …' : 'Legg til tilgangsnøkkel'}
          </Button>
        </div>
      )}

      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      <p className="skjemakvittering" role="status">
        {kvittering}
      </p>
    </div>
  )
}

/** Navnet på én nøkkel, rett i raden. Enter lagrer, Esc avbryter. */
function Navneskjema({
  nokkel,
  arbeider,
  onLagre,
  onAvbryt,
}: {
  nokkel: Tilgangsnokkel
  arbeider: boolean
  onLagre: (navn: string) => void
  onAvbryt: () => void
}) {
  const [navn, setNavn] = useBevart(`tilgangsnokler/navn/${nokkel.id}`, nokkel.friendly_name ?? '')
  return (
    <form
      className="nokler__navneskjema"
      onSubmit={(hendelse: FormEvent) => {
        hendelse.preventDefault()
        onLagre(navn)
      }}
    >
      <Felt
        merkelapp="Navn på nøkkelen"
        hjelp="For eksempel «Mobilen» eller «Jobb-PC-en»."
        maxLength={NOKKELNAVN_MAKS}
        autoFocus
        // Navnet enheten oppga, er markert, så det kan skrives over med en gang.
        onFocus={(hendelse) => hendelse.target.select()}
        value={navn}
        onChange={(hendelse) => setNavn(hendelse.target.value)}
        onKeyDown={(hendelse) => {
          if (hendelse.key === 'Escape') {
            hendelse.stopPropagation()
            onAvbryt()
          }
        }}
      />
      <div className="skjema__knapper">
        <Button type="submit" disabled={arbeider}>
          Lagre navnet
        </Button>
        <Button variant="subtle" disabled={arbeider} onClick={onAvbryt}>
          Avbryt
        </Button>
      </div>
    </form>
  )
}

/**
 * En ny engangskode til kontoens egen adresse før en ny nøkkel, når
 * innloggingen er for gammel. Koden sendes inn av seg selv når den er hel,
 * som på innloggingssiden, og nøkkelen legges til rett etterpå.
 */
function Ferskinnlogging({
  epost,
  steg,
  arbeider,
  utfor,
  onSendt,
  onBekreftet,
  onAvbryt,
}: {
  epost: string
  steg: Exclude<Steg, 'liste'>
  arbeider: boolean
  utfor: (arbeid: () => Promise<string | null>) => Promise<boolean>
  onSendt: () => void
  onBekreftet: () => void
  onAvbryt: () => void
}) {
  const [kode, setKode] = useState('')

  const send = async () => {
    if (await utfor(() => sendEngangskode(epost))) onSendt()
  }
  const bekreft = async (verdi: string) => {
    if (await utfor(() => bekreftMedKode(epost, verdi))) onBekreftet()
  }
  const skriv = (raatekst: string) => {
    const ren = raatekst.replace(/\D/g, '').slice(0, KODELENGDE)
    setKode(ren)
    if (ren.length === KODELENGDE && ren !== kode) void bekreft(ren)
  }

  return (
    <div className="nokler__fersk" role="group" aria-labelledby="nokler-fersk-tittel">
      <p id="nokler-fersk-tittel" className="nokler__fersktittel">
        Bekreft at det er deg
      </p>
      {steg === 'bekreft' ? (
        <>
          <p className="skjema__ingress">
            Før du legger til en nøkkel, sender vi en engangskode til <strong>{epost}</strong>.
          </p>
          <div className="skjema__knapper">
            <Button disabled={arbeider} onClick={() => void send()}>
              {arbeider ? 'Sender …' : 'Send engangskode'}
            </Button>
            <Button variant="subtle" disabled={arbeider} onClick={onAvbryt}>
              Avbryt
            </Button>
          </div>
        </>
      ) : (
        <form
          className="skjema"
          noValidate
          onSubmit={(hendelse) => {
            hendelse.preventDefault()
            void bekreft(kode)
          }}
        >
          <Felt
            merkelapp="Engangskode"
            hjelp={`Koden er sendt til ${epost}.`}
            name="one-time-code"
            autoComplete="one-time-code"
            inputMode="numeric"
            autoFocus
            value={kode}
            onChange={(hendelse) => skriv(hendelse.target.value)}
          />
          <div className="skjema__knapper">
            <Button type="submit" disabled={arbeider}>
              {arbeider ? 'Bekrefter …' : 'Bekreft og legg til nøkkel'}
            </Button>
            <Button variant="subtle" disabled={arbeider} onClick={onAvbryt}>
              Avbryt
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
