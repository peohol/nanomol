import { memo, useState } from 'react'
import type { Nanomelding } from '../../nanomeldinger/modell'
import type { Nanoventende } from '../../nanomeldinger/tilstand'
import { Button } from '../Button'
import { heleTidspunktet, klokkeslett } from '../grupper/gruppechatvisning'
import { Ikon } from '../ikon/Ikon'
import { Avatar } from '../konto/Avatar'
import { Meldingshandlinger, Reaksjonsliste, Svarhenvisning, type Meldingshandling } from '../meldinger/Meldingshandlinger'
import { Profilutlos } from '../profilkort/Profilkort'
import { Nanotekst } from './Nanotekst'

const UVENTET = 'Noe gikk galt. Prøv igjen.'
const feiltekst = (aarsak: unknown) => (aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)

/** Det en rad kan be samtalen om. Samme objekt hele tiden, så radene ikke tegnes på nytt for det. */
export interface Radhandlinger {
  reager: (melding: string, emoji: string) => Promise<void>
  svar: (melding: Nanomelding) => void
  endre: (melding: Nanomelding) => void
  slett: (melding: string) => Promise<void>
  /** Går til meldingen med nummeret og uthever den. */
  hopp: (nr: number) => void
  /** Om meldingen fortsatt kan endres, etter serverens klokke. */
  kanEndres: (melding: Nanomelding) => boolean
}

function Klokke({ iso }: { iso: string }) {
  return (
    <time className="nanomelding__tid" dateTime={iso} title={heleTidspunktet(iso)}>
      {klokkeslett(iso)}
    </time>
  )
}

export interface NanomeldingsradProps {
  melding: Nanomelding
  /** Navnet avsenderen står med (`navnene`). */
  navn: string
  /** Navnet i sitatet, når meldingen svarer på en annen. */
  sitatnavn: string | null
  /** Står rett under den forrige fra samme avsender. */
  sammen: boolean
  bildelenke: string | null
  /** Meldingen er ulest: raden følges av lesevakten. */
  ulest: boolean
  /** Pekeren står over raden, eller den er valgt: handlingene vises. */
  aktiv: boolean
  /** Raden er valgt med tastaturet eller et trykk: hvem som har reagert, står skrevet ut. */
  valgt: boolean
  /** Raden nås med tabulatoren (én rad om gangen; piltastene flytter mellom dem). */
  itab: boolean
  uthevet: boolean
  reaksjonsvalg: readonly string[]
  handlinger: Radhandlinger
}

/**
 * Én nanomelding (docs/nanomeldinger.md, «Brukerflaten»): venstrejustert uten
 * boble, med et lite bilde, navnet og klokkeslettet (ikke på nytt når samme
 * avsender skriver igjen like etter), sitatet når den svarer på en annen,
 * teksten og reaksjonene. Handlingene (reaksjonene, svar, endre og slett)
 * står ikke fast ved hver melding: de kommer når pekeren står over raden, når
 * den har fokus, eller når den er trykket på.
 */
export const Nanomeldingsrad = memo(function Nanomeldingsrad({
  melding,
  navn,
  sitatnavn,
  sammen,
  bildelenke,
  ulest,
  aktiv,
  valgt,
  itab,
  uthevet,
  reaksjonsvalg,
  handlinger,
}: NanomeldingsradProps) {
  const [sletter, setSletter] = useState(false)
  const [opptatt, setOpptatt] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  const tidspunkt = heleTidspunktet(melding.skrevet_kl)
  const redigert = melding.redigert_kl !== null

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
    await gjor(() => handlinger.slett(melding.id))
    setOpptatt(false)
    setSletter(false)
  }

  return (
    <li
      className="nanomelding"
      data-melding={melding.id}
      data-nr={melding.nr}
      data-sammen={sammen || undefined}
      data-egen={melding.egen || undefined}
      data-ulest={ulest || undefined}
      data-aktiv={aktiv || undefined}
      data-valgt={valgt || undefined}
      data-uthevet={uthevet || undefined}
      tabIndex={itab ? 0 : -1}
    >
      <span className="nanomelding__marg">
        {sammen ? (
          <Klokke iso={melding.skrevet_kl} />
        ) : melding.forfatter ? (
          <Profilutlos person={melding.forfatter} lenke={bildelenke} variant="peker">
            <Avatar profil={melding.forfatter} lenke={bildelenke} storrelse="liten" />
          </Profilutlos>
        ) : (
          <span className="avatar avatar--liten" aria-hidden="true" />
        )}
      </span>
      <div className="nanomelding__innhold">
        {sammen ? (
          <span className="kun-skjermleser">
            {navn}, {tidspunkt}
          </span>
        ) : (
          <p className="nanomelding__hode">
            <span className="nanomelding__navn">
              <Profilutlos person={melding.forfatter}>{navn}</Profilutlos>
            </span>
            {melding.fagmiljo && (
              <span className="nanomelding__fagmiljo" title={melding.fagmiljo}>
                {melding.fagmiljo}
              </span>
            )}
            <Klokke iso={melding.skrevet_kl} />
          </p>
        )}

        {melding.svar_til && <Svarhenvisning navn={sitatnavn ?? ''} tekst={melding.svar_til.tekst} onHopp={() => handlinger.hopp(melding.svar_til!.nr)} />}

        <p className="nanomelding__tekst" data-meldingstekst="">
          <Nanotekst tekst={melding.tekst} format={melding.format} />
          {redigert && (
            <span className="nanomelding__redigert" title={`Endret ${heleTidspunktet(melding.redigert_kl!)}`}>
              {' '}
              redigert
            </span>
          )}
        </p>

        <Reaksjonsliste reaksjoner={melding.reaksjoner} valgt={valgt} kanReagere onVeksle={reager} />

        {sletter && (
          <div className="nanomelding__slett" role="group" aria-label="Slette meldingen?">
            <p>{melding.egen ? 'Slette meldingen? Den forsvinner for alle med en gang.' : `Fjerne meldingen fra ${navn}? Den forsvinner for alle med en gang.`}</p>
            <Button variant="kant" disabled={opptatt} onClick={() => void slett()}>
              {melding.egen ? 'Slett' : 'Fjern'}
            </Button>
            <Button variant="subtle" autoFocus onClick={() => setSletter(false)}>
              Avbryt
            </Button>
          </div>
        )}
        {feil && (
          <p className="nanomelding__feil" role="alert">
            {feil}
          </p>
        )}
      </div>

      {aktiv && !sletter && (
        <Meldingshandlinger
          etikett={melding.egen ? 'Handlinger for meldingen din' : `Handlinger for meldingen fra ${navn}`}
          reaksjonsvalg={reaksjonsvalg}
          reaksjoner={melding.reaksjoner}
          onReager={reager}
          handlinger={[
            { ikon: 'reply', etikett: 'Svar', onClick: () => handlinger.svar(melding) },
            ...(handlinger.kanEndres(melding) ? [{ ikon: 'edit', etikett: 'Rediger', onClick: () => handlinger.endre(melding) } satisfies Meldingshandling] : []),
            ...(melding.kan_slette
              ? [{ ikon: 'trash', etikett: melding.egen ? 'Slett' : 'Fjern meldingen', kort: melding.egen ? 'Slett' : 'Fjern', onClick: () => setSletter(true) } satisfies Meldingshandling]
              : []),
          ]}
        />
      )}
    </li>
  )
})

/** En egen melding som er sendt herfra, men ikke bekreftet: den sendes, eller sendingen feilet. */
export function Ventenderad({
  ventende,
  sammen,
  profil,
  bildelenke,
  onProvIgjen,
  onEndre,
  onForkast,
}: {
  ventende: Nanoventende
  sammen: boolean
  profil: Parameters<typeof Avatar>[0]['profil']
  bildelenke: string | null
  onProvIgjen: () => void
  /** Henter teksten tilbake til skrivefeltet; uten den står feltet med noe annet. */
  onEndre: (() => void) | null
  onForkast: () => void
}) {
  const feilet = ventende.status === 'feilet'
  return (
    <li className="nanomelding" data-sammen={sammen || undefined} data-egen="" data-venter={feilet ? 'feilet' : 'sender'}>
      <span className="nanomelding__marg">{!sammen && <Avatar profil={profil} lenke={bildelenke} storrelse="liten" />}</span>
      <div className="nanomelding__innhold">
        {!sammen && (
          <p className="nanomelding__hode">
            <span className="nanomelding__navn">Du</span>
          </p>
        )}
        <p className="nanomelding__tekst">
          <Nanotekst tekst={ventende.tekst} format={ventende.format} />
        </p>
        {feilet ? (
          <div className="nanomelding__usendt" role="alert">
            <p className="nanomelding__grunn">
              <Ikon navn="advarsel" storrelse="ui" />
              <span>{ventende.feil ?? 'Meldingen ble ikke sendt.'}</span>
            </p>
            <div className="nanomelding__valg">
              <Button variant="kant" onClick={onProvIgjen}>
                Prøv igjen
              </Button>
              {onEndre && (
                <Button variant="subtle" onClick={onEndre}>
                  Endre
                </Button>
              )}
              <Button variant="subtle" onClick={onForkast}>
                Forkast
              </Button>
            </div>
          </div>
        ) : (
          <span className="kun-skjermleser">Sender …</span>
        )}
      </div>
    </li>
  )
}
