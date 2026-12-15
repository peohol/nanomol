import { memo, useId, useRef, useState, type KeyboardEvent } from 'react'
import { type Chatgrenser, type Gruppemelding, type Ventende } from '../../gruppechat/modell'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Avatar } from '../konto/Avatar'
import { Profilutlos } from '../profilkort/Profilkort'
import { Bekreftelseskort } from '../konto/Bekreftelseskort'
import { Meldingshandlinger, Reaksjonsliste, Svarhenvisning, type Meldingshandling } from '../meldinger/Meldingshandlinger'
import { erBeroring, heleTidspunktet, kanSendes, klokkeslett, slettetekster, slettettekst, tegnteller } from './gruppechatvisning'

const UVENTET = 'Noe gikk galt. Prøv igjen.'
const feiltekst = (aarsak: unknown) => (aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)

/** Tidspunktet ved en melding: klokkeslettet, og hele tidspunktet ved peker og for skjermlesere. */
function Klokke({ iso }: { iso: string }) {
  return (
    <time className="chatmelding__tid" dateTime={iso} title={heleTidspunktet(iso)}>
      {klokkeslett(iso)}
    </time>
  )
}

/** Det en melding kan be chatten om. Samme objekt hele tiden, så radene ikke tegnes på nytt for det. */
export interface Chathandlinger {
  endre: (melding: string, tekst: string) => Promise<void>
  slett: (melding: string) => Promise<void>
  reager: (melding: string, emoji: string) => Promise<void>
  /** Begynner et svar på meldingen i skrivefeltet; `null` når det ikke kan skrives. */
  svar: ((melding: Gruppemelding) => void) | null
  /** Går til meldingen med nummeret og uthever den. */
  hopp: (nr: number) => void
}

export interface GruppechatmeldingProps {
  melding: Gruppemelding
  /** Navnet avsenderen står med (kort, se `kortnavn`). Eget navn vises ikke. */
  navn: string
  /** Navnet i sitatet, når meldingen svarer på en annen. */
  sitatnavn: string | null
  /** Står rett under den forrige fra samme avsender. */
  sammen: boolean
  /**
   * Gruppen er arkivert: meldingen kan ikke endres. Slettingen følger
   * `kan_slette`, så en systemarkitekt kan fjerne noe som ikke hører hjemme
   * der, uten å åpne gruppen igjen.
   */
  laast: boolean
  bildelenke: string | null
  grenser: Chatgrenser
  reaksjonsvalg: readonly string[]
  /** Pekeren står over raden, eller den er valgt: handlingsmenyen vises. */
  aktiv: boolean
  /** Raden er valgt med tastaturet eller et trykk: hvem som har reagert, står skrevet ut. */
  valgt: boolean
  /** Raden nås med tabulatoren (én rad om gangen; piltastene flytter mellom dem). */
  itab: boolean
  uthevet: boolean
  handlinger: Chathandlinger
  /** I en direktesamtale: navnet på den andre. Begge kan slette alt, og det står hvem som fjernet hva. */
  motpart?: string
}

/**
 * Én melding i chatten: avsenderen og klokkeslettet (ikke på nytt når samme
 * avsender skriver igjen like etter), sitatet når den svarer på en annen,
 * teksten, «redigert», reaksjonene, og for en slettet melding hvem som
 * fjernet den. Handlingene (reaksjonene, svar, endre og slett) står i den
 * samme menyen som i nanomeldingene (`Meldingshandlinger`), og bare det
 * databasen sier den innloggede kan gjøre (`kan_reagere`, `kan_endre`,
 * `kan_slette`). Slettingen bekreftes først, og endringen skjer i et felt på
 * stedet.
 */
export const Gruppechatmelding = memo(function Gruppechatmelding({
  melding,
  navn,
  sitatnavn,
  sammen,
  laast,
  bildelenke,
  grenser,
  reaksjonsvalg,
  aktiv,
  valgt,
  itab,
  uthevet,
  handlinger,
  motpart,
}: GruppechatmeldingProps) {
  /** Hvem som skrev, for skjermlesere og menyen: «Du» for egne. */
  const hvem = melding.egen ? 'Du' : navn
  const [endrer, setEndrer] = useBevart(`chat/${melding.id}/endrer`, false)
  const [sletter, setSletter] = useState(false)
  const [opptatt, setOpptatt] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  const rad = useRef<HTMLLIElement>(null)
  const slettet = melding.slettet !== null
  const kanEndre = melding.kan_endre && !slettet && !laast
  const kanSlette = melding.kan_slette && !slettet
  const kanReagere = melding.kan_reagere && !slettet && !laast
  const sletting = slettetekster(navn, melding.egen, motpart !== undefined)
  const tidspunkt = heleTidspunktet(melding.skrevet_kl)

  /** Fokus tilbake på meldingen etter en endring eller sletting. */
  const tilbake = () => requestAnimationFrame(() => rad.current?.focus({ preventScroll: true }))

  const gjor = async (handling: () => Promise<void>) => {
    setFeil(null)
    try {
      await handling()
    } catch (aarsak) {
      setFeil(feiltekst(aarsak))
    }
  }
  const reager = (emoji: string) => void gjor(() => handlinger.reager(melding.id, emoji))

  const slett = async () => {
    setOpptatt(true)
    setFeil(null)
    try {
      await handlinger.slett(melding.id)
      setSletter(false)
      rad.current?.focus({ preventScroll: true })
    } catch (aarsak) {
      setFeil(feiltekst(aarsak))
    } finally {
      setOpptatt(false)
    }
  }

  const valg: Meldingshandling[] = []
  if (!slettet && handlinger.svar) {
    const svar = handlinger.svar
    valg.push({ ikon: 'reply', etikett: 'Svar', onClick: () => svar(melding) })
  }
  if (kanEndre)
    valg.push({
      ikon: 'edit',
      etikett: 'Endre',
      onClick: () => {
        setFeil(null)
        setEndrer(true)
      },
    })
  if (kanSlette)
    valg.push({
      ikon: 'trash',
      etikett: sletting.meny,
      kort: melding.egen ? 'Slett' : 'Fjern',
      onClick: () => {
        setFeil(null)
        setSletter(true)
      },
    })

  return (
    <li
      ref={rad}
      className="chatmelding"
      data-melding={melding.id}
      data-nr={melding.nr}
      data-sammen={sammen || undefined}
      data-egen={melding.egen || undefined}
      data-slettet={slettet || undefined}
      data-aktiv={aktiv || undefined}
      data-uthevet={uthevet || undefined}
      tabIndex={itab ? 0 : -1}
    >
      {!sammen && (
        <span className="chatmelding__bilde">
          {melding.forfatter ? (
            <Profilutlos person={melding.forfatter} lenke={bildelenke} variant="peker">
              <Avatar profil={melding.forfatter} lenke={bildelenke} storrelse="liten" />
            </Profilutlos>
          ) : (
            <span className="avatar avatar--liten" aria-hidden="true" />
          )}
        </span>
      )}
      <div className="chatmelding__innhold">
        {sammen ? (
          // Navnet står over den første i rekken; skjermlesere får det likevel her.
          <span className="kun-skjermleser">
            {hvem}, {tidspunkt}
          </span>
        ) : (
          <p className="chatmelding__hode">
            {/* Egne meldinger står til høyre uten navnet (Peder 19.11.2026); skjermlesere får «Du». */}
            <span className={melding.egen ? 'kun-skjermleser' : 'chatmelding__navn'}>
              <Profilutlos person={melding.forfatter} lenke={bildelenke}>
                {hvem}
              </Profilutlos>
            </span>
            <Klokke iso={melding.skrevet_kl} />
          </p>
        )}

        {melding.svar_til && !endrer && (
          <Svarhenvisning navn={sitatnavn ?? ''} tekst={melding.svar_til.tekst} onHopp={() => handlinger.hopp(melding.svar_til!.nr)} />
        )}

        {endrer && kanEndre ? (
          <Endring
            melding={melding}
            grenser={grenser}
            onLagre={async (tekst) => {
              await handlinger.endre(melding.id, tekst)
              setEndrer(false)
              tilbake()
            }}
            onAvbryt={() => {
              setEndrer(false)
              tilbake()
            }}
          />
        ) : slettet ? (
          <p className="chatmelding__boble chatmelding__slettet">
            <Ikon navn="trash" storrelse="ui" />
            {slettettekst(melding, motpart)}
          </p>
        ) : (
          <p className="chatmelding__boble chatmelding__tekst">
            {melding.tekst}
            {melding.redigert_kl && (
              <span className="chatmelding__redigert" title={`Redigert ${heleTidspunktet(melding.redigert_kl)}`}>
                {' '}
                (redigert)
              </span>
            )}
          </p>
        )}

        {!endrer && <Reaksjonsliste reaksjoner={melding.reaksjoner} valgt={valgt} kanReagere={kanReagere} onVeksle={reager} />}

        {sletter && kanSlette && (
          <Bekreftelseskort
            tittel={sletting.tittel}
            bekreft={sletting.bekreft}
            opptatt={opptatt}
            onBekreft={() => void slett()}
            onAvbryt={() => {
              setSletter(false)
              tilbake()
            }}
          >
            {sletting.tekst}
          </Bekreftelseskort>
        )}
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
      </div>

      {aktiv && !endrer && !sletter && (
        <Meldingshandlinger
          etikett={`Handlinger for ${melding.egen ? 'meldingen din' : `meldingen fra ${navn}`}`}
          reaksjonsvalg={kanReagere ? reaksjonsvalg : []}
          reaksjoner={melding.reaksjoner}
          onReager={reager}
          handlinger={valg}
        />
      )}
    </li>
  )
})

/** Endringen av en egen melding, i et felt der meldingen står. Enter lagrer som i skrivefeltet, Escape avbryter. */
function Endring({
  melding,
  grenser,
  onLagre,
  onAvbryt,
}: {
  melding: Gruppemelding
  grenser: Chatgrenser
  onLagre: (tekst: string) => Promise<void>
  onAvbryt: () => void
}) {
  const [tekst, setTekst] = useBevart(`chat/${melding.id}/tekst`, melding.tekst ?? '')
  const [opptatt, setOpptatt] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  const id = useId()
  const teller = tegnteller(tekst, grenser.maks_tegn)
  const klar = kanSendes(tekst, grenser.maks_tegn) && !opptatt

  const lagre = async () => {
    if (!klar) return
    if (tekst.trim() === (melding.tekst ?? '').trim()) return onAvbryt()
    setOpptatt(true)
    setFeil(null)
    try {
      await onLagre(tekst.trim())
    } catch (aarsak) {
      setFeil(feiltekst(aarsak))
      setOpptatt(false)
    }
  }

  const paaTast = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onAvbryt()
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !erBeroring()) {
      e.preventDefault()
      void lagre()
    }
  }

  return (
    <form
      className="chatendring"
      aria-label="Endre meldingen"
      onSubmit={(e) => {
        e.preventDefault()
        void lagre()
      }}
    >
      <textarea
        className="felt__inndata chatfelt"
        aria-label="Meldingen"
        aria-describedby={`${id}-teller`}
        aria-invalid={teller?.over || undefined}
        rows={2}
        value={tekst}
        disabled={opptatt}
        autoFocus
        onChange={(e) => setTekst(e.target.value)}
        onKeyDown={paaTast}
      />
      <p id={`${id}-teller`} className="chatskriving__teller" data-over={teller?.over || undefined} aria-live="polite">
        {teller?.tekst}
      </p>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      <div className="skjema__knapper">
        <Button type="submit" variant="kant" icon={<Ikon navn="yes" />} disabled={!klar}>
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
 * En egen melding som ikke er bekreftet ennå: «Sender …», eller når den
 * feilet, feilen fra databasen med «Prøv igjen» og «Forkast».
 */
export function Ventendemelding({
  ventende,
  sammen,
  sitatnavn,
  onProvIgjen,
  onForkast,
}: {
  ventende: Ventende
  /** Står rett under en annen egen melding. */
  sammen: boolean
  /** Navnet i sitatet, når meldingen svarer på en annen. */
  sitatnavn: string | null
  onProvIgjen: (klientId: string) => void
  onForkast: (klientId: string) => void
}) {
  const feilet = ventende.status === 'feilet'
  return (
    <li className="chatmelding chatmelding--ventende" data-egen="" data-sammen={sammen || undefined} data-status={ventende.status}>
      <div className="chatmelding__innhold">
        {sammen ? (
          <span className="kun-skjermleser">Du</span>
        ) : (
          <p className="chatmelding__hode">
            <span className="kun-skjermleser">Du</span>
          </p>
        )}
        {ventende.svar_til && (
          <p className="svarhenvisning" data-venter="">
            <span className="svarhenvisning__pil" aria-hidden="true">
              ↪
            </span>
            <span className="kun-skjermleser">Svar til </span>
            <span className="svarhenvisning__navn">{sitatnavn}</span>
            <span className="svarhenvisning__tekst">{ventende.svar_til.tekst ?? 'Meldingen er slettet'}</span>
          </p>
        )}
        <p className="chatmelding__boble chatmelding__tekst">{ventende.tekst}</p>
        {feilet ? (
          <div className="chatmelding__feilet">
            <p className="skjemafeil" role="alert">
              Ikke sendt: {ventende.feil ?? UVENTET}
            </p>
            <div className="skjema__knapper">
              <Button variant="kant" icon={<Ikon navn="reset" />} onClick={() => onProvIgjen(ventende.klient_id)}>
                Prøv igjen
              </Button>
              <Button variant="subtle" icon={<Ikon navn="close" />} onClick={() => onForkast(ventende.klient_id)}>
                Forkast
              </Button>
            </div>
          </div>
        ) : (
          <p className="chatmelding__sender">Sender …</p>
        )}
      </div>
    </li>
  )
}
