/**
 * Underfanen «Endringer» i fanen Ferie (#1046, docs/personal.md §6.6): de
 * åpne oppfølgingssakene, én per endring i godkjent ferie (én handling i
 * kalenderen er én sak, også over mange datoer).
 *
 * Hver sak sier hvem det gjelder, den opprinnelige godkjente ferien, hva som
 * ble fjernet, hvem som endret og når, med en lenke til dagen i kalenderen.
 * «Gjenopprett» legger den godkjente ferien inn igjen på de fjernede dagene
 * som er ledige fra i dag, etter en dialog. «Avklart» flytter saken til
 * arkivet, uten kommentar.
 */
import { useState } from 'react'
import type { Onskeart } from '@delt/personal/ferie'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { personaladresse } from '../../domain/rute'
import type { Henting } from '../../hooks/useHenting'
import { Avatar, KIkon, Knapp } from '../kalender/deler'
import { opphavstid } from '../kalender/statusopphav'
import { avklarFeriesak, gjenopprettFeriesak, type Feriesak } from './api'
import { Feriehandling } from './Feriehandling'
import { gjelderFerie, omtale } from './modell'
import { datoliste } from '@delt/personal/perioder'

export interface Ferievisning {
  fagmiljo: string
  navn: (m: string | null) => string
  iDag: IsoDate
  /** Helg og fridager datoene vises over (`brodagerI`). */
  bro: (dato: IsoDate) => boolean
  tidssone: string
  /** Hva et ønske av arten er, med liten forbokstav: «ferieønske», «ferie», «avspasering» (`artnavn` i modell.ts). */
  artnavn: (art: Onskeart) => string
  onBortfalt: () => void
}

/** «Opprinnelig ferie 5.–23. juli», «19.–23. juli fjernet», «19. juli gjenopprettet»: det samme i Endringer og Arkiv. */
export function Sakinnhold({ sak, navn, iDag, bro, tidssone, artnavn, visNavn = true }: { sak: Feriesak; visNavn?: boolean } & Pick<Ferievisning, 'navn' | 'iDag' | 'bro' | 'tidssone' | 'artnavn'>) {
  const hvem = sak.endretSom ? `av ${navn(sak.endretSom)}` : ''
  return (
    <span className="ferie__tekst">
      {visNavn && <span className="ferie__navn">{navn(sak.medarbeider)}</span>}
      <span className="ferie__meta ferie__meta--hel">Opprinnelig {gjelderFerie(sak.vedtak.art) ? 'ferie' : artnavn(sak.vedtak.art)} {datoliste(sak.vedtak.datoer, iDag, bro)}</span>
      <span className="ferie__datoer">{datoliste(sak.fjernet, iDag, bro)} fjernet</span>
      {sak.gjenopprettet.length > 0 && <span className="ferie__meta">{datoliste(sak.gjenopprettet, iDag, bro)} gjenopprettet</span>}
      <span className="ferie__meta ferie__meta--hel">
        Endret {hvem} {opphavstid(sak.kl, tidssone)}
      </span>
    </span>
  )
}

export function Ferieendringer({
  saker: tilstand,
  hentPaNytt,
  ...v
}: Ferievisning & {
  saker: Henting<Feriesak[]>
  hentPaNytt: () => Promise<boolean>
}) {
  // Saker som er avklart her: borte med en gang, tilbake om lagringen feiler.
  const [avklarte, settAvklarte] = useState<ReadonlySet<string>>(new Set())
  const [melding, settMelding] = useState<string | null>(null)
  // Saken som gjenopprettes, etter ID-en: dialogen viser alltid det som er hentet sist.
  const [gjenopprettId, settGjenopprett] = useState<string | null>(null)

  if (tilstand.status === 'laster') return <Ventefelt tekst="Henter endringene …" />
  if (tilstand.status === 'feil')
    return (
      <div className="gruppeside__del">
        <p className="skjemafeil" role="alert">
          {tilstand.melding}
        </p>
        <div>
          <Button variant="kant" onClick={() => void hentPaNytt()}>
            Prøv igjen
          </Button>
        </div>
      </div>
    )

  const saker = tilstand.data.filter((s) => !avklarte.has(s.id))
  const gjenopprett = saker.find((s) => s.id === gjenopprettId && s.gjenopprettbare.length > 0) ?? null
  const avklar = (s: Feriesak) => {
    settAvklarte((a) => new Set([...a, s.id]))
    settMelding(null)
    avklarFeriesak(v.fagmiljo, s.id)
      .then(() => void hentPaNytt())
      .catch(() => {
        settAvklarte((a) => new Set([...a].filter((x) => x !== s.id)))
        settMelding(`Saken for ${v.navn(s.medarbeider)} ble ikke markert som avklart. Prøv igjen.`)
      })
  }

  return (
    <>
      <p className="ferie__antall" aria-live="polite">
        {saker.length === 0 ? 'Ingen endringer i godkjent ferie venter på oppfølging.' : `${saker.length === 1 ? 'Én endring' : `${saker.length} endringer`} i godkjent ferie venter på oppfølging.`}
      </p>
      {melding && (
        <p className="ferie__melding" role="alert">
          {melding}
        </p>
      )}
      <ul className="ferie__liste" aria-label="Endringer i godkjent ferie">
        {saker.map((s) => (
          <li key={s.id} className="ferie__onske ferie__sak">
            <div className="ferie__hode">
              <Avatar navn={v.navn(s.medarbeider)} id={s.medarbeider} liten />
              <Sakinnhold sak={s} navn={v.navn} iDag={v.iDag} bro={v.bro} tidssone={v.tidssone} artnavn={v.artnavn} />
              <a className="ferie__lenke" href={personaladresse('kalender', s.fjernet[0] ?? s.vedtak.fra)} data-hint="Åpne dagen i kalenderen">
                <KIkon navn="kalender" storrelse="ui" />
                <span className="kun-skjermleser">
                  Åpne {datoliste(s.fjernet, v.iDag, v.bro)} for {v.navn(s.medarbeider)} i kalenderen
                </span>
              </a>
            </div>
            <div className="ferie__handlinger">
              {s.gjenopprettbare.length > 0 && (
                <Knapp ikon="reset" variant="kant" onClick={() => settGjenopprett(s.id)}>
                  Gjenopprett
                </Knapp>
              )}
              <Knapp ikon="done" variant="kant" onClick={() => avklar(s)}>
                Avklart
              </Knapp>
            </div>
          </li>
        ))}
      </ul>
      {gjenopprett && (
        <Feriehandling
          apen
          tittel={`Gjenopprette ${gjelderFerie(gjenopprett.vedtak.art) ? 'ferien' : 'fraværet'}?`}
          ikon="reset"
          knapp="Gjenopprett"
          onUtfor={() => gjenopprettFeriesak(v.fagmiljo, gjenopprett.id, gjenopprett.gjenopprettbare)}
          onLukk={() => settGjenopprett(null)}
          onUtfort={() => {
            settGjenopprett(null)
            void hentPaNytt()
          }}
          onEndret={() => void hentPaNytt()}
          onBortfalt={v.onBortfalt}
        >
          <Gjenopprettes sak={gjenopprett} navn={v.navn(gjenopprett.medarbeider)} hva={omtale(gjenopprett.vedtak.art, v.artnavn)} iDag={v.iDag} bro={v.bro} />
          {gjenopprett.gjenopprettbare.length < gjenopprett.fjernet.length - gjenopprett.gjenopprettet.length && (
            <p className="felt__hjelp">De andre fjernede dagene har fått noe annet i kalenderen eller er passert, og endres ikke.</p>
          )}
          <p className="felt__hjelp">Er alle de fjernede dagene gjenopprettet, er saken avklart.</p>
        </Feriehandling>
      )}
    </>
  )
}

/**
 * Det «Gjenopprett» gjør med datoene: de ledige får ferien tilbake, og der
 * ferien alt står uten godkjenning (for eksempel etter en tilbaketrukket
 * publisering), kommer bare godkjenningen tilbake (#1154, A-REV-06).
 */
function Gjenopprettes({ sak, navn, hva, iDag, bro }: { sak: Feriesak; navn: string; hva: string } & Pick<Ferievisning, 'iDag' | 'bro'>) {
  const staar = new Set(sak.utenGodkjenning)
  const ledige = sak.gjenopprettbare.filter((d) => !staar.has(d))
  return (
    <>
      {ledige.length > 0 && (
        <p>
          {navn} får {hva} {datoliste(ledige, iDag, bro)} tilbake i kalenderen, godkjent av leder som før.
        </p>
      )}
      {sak.utenGodkjenning.length > 0 && (
        <p>
          {navn} har alt {hva} {datoliste(sak.utenGodkjenning, iDag, bro)} i kalenderen, uten godkjenning. Den blir godkjent av leder som før, og
          registreringen endres ikke.
        </p>
      )}
      <p>Medarbeideren får ingen ny beskjed.</p>
    </>
  )
}
