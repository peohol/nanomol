import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { kortnavn, type Profilkort } from '@delt/profil'
import { useAvatarlenker } from '../../auth/avatarer'
import { useProfil } from '../../auth/okt'
import type { Samtaletype } from '../../domain/rute'
import { avsendernavn, REAKSJONER, type Gruppechat as Chattilstand, type Gruppemelding } from '../../gruppechat/modell'
import type { Gruppe } from '../../grupper/modell'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { sitatnavn } from '../meldinger/meldingsvisning'
import { useMeldingslogg } from '../meldinger/useMeldingslogg'
import { useRadvalg } from '../meldinger/useRadvalg'
import { Gruppechatmelding, Ventendemelding, type Chathandlinger } from './Gruppechatmelding'
import { Gruppechatskriving, glemUtkastene, useSvar } from './Gruppechatskriving'
import { dagsnavn, dagsnokkel, henger, laastTekst, nyeEtter, nyeMeldingerTekst } from './gruppechatvisning'
import '../../styles/gruppechat.css'
import { Ventefelt } from '../venting/Ventefelt'

/** Det chatten trenger å vite om gruppen. */
export type Chatgruppe = Pick<Gruppe, 'id' | 'navn' | 'status'>

/**
 * Chatten i en gruppe (docs/gruppechat.md, «Brukerflaten»): meldingene etter
 * dag og skrivefeltet.
 *
 * Står brukeren nederst i lista, følger den nye meldinger; har hen rullet
 * opp, står den stille, og «N nye meldinger» tar hen ned. Eldre meldinger
 * hentes ved toppen eller med «Vis eldre», uten at det man leser flytter seg.
 * Rullingen er felles med nanomeldingene (`useMeldingslogg`).
 * Meldingene merkes lest når de nyeste er synlige og fanen i nettleseren er
 * framme. Handlingene på en melding (reaksjonene, svar, endre og slett) står
 * i den samme menyen som i nanomeldingene, der pekeren, fokuset eller et
 * trykk er (`useRadvalg`). Knappene er et grensesnitt, ikke en
 * tilgangskontroll: databasen avgjør hver handling.
 *
 * En direktesamtale (`art="direkte"`, D5) vises med den samme komponenten:
 * `gruppe` er da samtalen med navnet på den andre, og bare den låste linjen og
 * slettetekstene er andre.
 */
export function Gruppechat({ chat, gruppe, art = 'gruppe' }: { chat: Chattilstand; gruppe: Chatgruppe; art?: Samtaletype }) {
  const overskrift = useId()
  const meg = useProfil()
  const felt = useRef<HTMLTextAreaElement>(null)
  const { meldinger, ventende, status } = chat
  const aktiv = gruppe.status === 'aktiv'
  const sisteNr = meldinger.at(-1)?.nr ?? 0
  const direkte = art === 'direkte'
  /** I en direktesamtale er navnet på den andre samtalens navn, det samme som over samtalen. */
  const motpart = direkte ? gruppe.navn : undefined

  // Den nyeste tilstanden for effektene, uten at de kjøres på nytt for hver ny funksjon.
  const naa = useRef(chat)
  naa.current = chat

  const kanSkrive = aktiv && chat.kanSkrive
  const [svarTil, setSvarTil] = useSvar(gruppe.id)
  const radvalg = useRadvalg(() => {
    if (!felt.current) return false
    felt.current.focus()
    return true
  })

  /** Den nyeste meldingen brukeren har sett nederst i lista; nyere fra andre telles på knappen. */
  const [sistSett, setSistSett] = useState<number | null>(null)
  /**
   * Hvor langt brukeren hadde lest da chatten ble åpnet, og den første uleste
   * fra andre etter det, der «Nye meldinger» står. Settes én gang, første gang
   * meldingene står, så skillet ikke flytter seg mens man leser.
   */
  const start = useRef<{ lestTil: number; skille: number | null } | null>(null)
  if (status === 'klar' && !start.current) {
    start.current = { lestTil: chat.lestTilNr, skille: meldinger.find((m) => m.nr > chat.lestTilNr && !m.egen)?.nr ?? null }
  }
  const skille = start.current?.skille ?? null

  /** Rullingen: lista følger bunnen, holder plassen når eldre hentes, og går til originalen for et sitat. */
  const { logg, nederst, uthevet, paaRulling, hentEldre, hoppTil, tilDeNyeste, vedSending } = useMeldingslogg({
    samtale: gruppe.id,
    klar: status === 'klar',
    meldinger,
    ventende,
    flereEldre: chat.flereEldre,
    henterEldre: chat.henterEldre,
    hentEldre: () => chat.hentEldre(),
    // Står skillet «Nye meldinger» over det som synes nederst, åpner lista med skillet øverst,
    // så de uleste leses fra starten. Lista følger ikke nye før man er nede.
    start: (liste) => {
      const merke = liste.querySelector<HTMLElement>('.chatlogg__nye')
      if (!merke || merke.offsetTop >= liste.scrollHeight - liste.clientHeight) return false
      liste.scrollTop = merke.offsetTop
      return true
    },
  })

  const forfattere = useMemo(() => {
    const unike = new Map<string, Profilkort>()
    for (const m of meldinger) if (m.forfatter) unike.set(m.forfatter.id, m.forfatter)
    return [...unike.values()]
  }, [meldinger])
  const lenker = useAvatarlenker(forfattere)
  // De andre står med fornavnet, eller mer når det trengs for å skille dem (`kortnavn`); eget navn vises ikke.
  const navnene = useMemo(() => {
    const egne = new Set(meldinger.flatMap((m) => (m.egen && m.forfatter ? [m.forfatter.id] : [])))
    return kortnavn(forfattere.filter((f) => !egne.has(f.id)))
  }, [meldinger, forfattere])
  const navn = (m: Gruppemelding) => (motpart && !m.egen ? motpart : (m.forfatter && navnene.get(m.forfatter.id)) || avsendernavn(m))

  // Første gang meldingene står: det som var lest da, er sett.
  useLayoutEffect(() => {
    if (start.current) setSistSett((forrige) => forrige ?? start.current!.lestTil)
  }, [status])

  // Det man ser nederst er sett.
  useEffect(() => {
    if (nederst && status === 'klar') setSistSett((forrige) => Math.max(forrige ?? 0, sisteNr))
  }, [nederst, sisteNr, status])

  // Merkes lest når de nyeste er synlige og nettleserfanen er framme. Står chatten skjult
  // (chatmenyen parkert bak hovedmenyen), merkes ingenting.
  useEffect(() => {
    if (status !== 'klar' || !nederst || sisteNr <= chat.lestTilNr) return
    const merk = () => {
      const synlig = logg.current?.checkVisibility?.({ visibilityProperty: true }) !== false
      if (document.visibilityState !== 'hidden' && synlig) naa.current.merkLest(sisteNr)
    }
    merk()
    document.addEventListener('visibilitychange', merk)
    return () => document.removeEventListener('visibilitychange', merk)
  }, [status, nederst, sisteNr, chat.lestTilNr])

  // Uten tilgang glemmes utkastet i gruppen, så det ikke står igjen i minnet.
  useEffect(() => {
    if (status === 'ingen_tilgang') glemUtkastene(gruppe.id)
  }, [status, gruppe.id])

  const tilDeNye = () => {
    tilDeNyeste()
    const alle = logg.current?.querySelectorAll<HTMLElement>('.chatmelding')
    alle?.[alle.length - 1]?.focus({ preventScroll: true })
  }

  const handlinger = useMemo<Chathandlinger>(
    () => ({
      endre: (melding, tekst) => naa.current.endre(melding, tekst),
      slett: (melding) => naa.current.slett(melding),
      reager: (melding, emoji) => naa.current.reager(melding, emoji),
      svar: kanSkrive
        ? (melding) => {
            setSvarTil({ id: melding.id, nr: melding.nr, forfatter: melding.forfatter, skrevet_kl: melding.skrevet_kl, tekst: (melding.tekst ?? '').slice(0, 140), slettet: false })
            felt.current?.focus()
          }
        : null,
      hopp: (nr) => hoppTil(nr),
    }),
    [kanSkrive, setSvarTil, hoppTil],
  )

  if (status === 'ingen_tilgang') {
    return (
      <section className="gruppechat" aria-label="Chat">
        <p className="notis gruppechat__tilstand" role="alert">
          <Ikon navn="lock" storrelse="ui" />
          {direkte ? 'Samtalen finnes ikke, eller du har ikke tilgang til den.' : 'Du har ikke lenger tilgang til denne gruppen.'}
        </p>
      </section>
    )
  }
  if (status === 'feil') {
    return (
      <section className="gruppechat" aria-label="Chat">
        <p className="skjemafeil" role="alert">
          {chat.feil ?? 'Chatten kunne ikke hentes. Prøv igjen.'}
        </p>
      </section>
    )
  }
  if (status === 'laster') {
    return (
      <section className="gruppechat" aria-label="Chat">
        <Ventefelt tekst="Henter meldingene …" />
      </section>
    )
  }

  const nye = sistSett === null || nederst ? 0 : nyeEtter(meldinger, sistSett)
  const tom = meldinger.length === 0 && ventende.length === 0 && !chat.flereEldre
  const sisteId = meldinger.at(-1)?.id ?? null
  const sitat = (svar: Gruppemelding['svar_til']) => (svar ? (motpart && svar.forfatter?.id !== meg.id ? motpart : sitatnavn(svar, meg.id)) : null)

  return (
    <section className="gruppechat" aria-labelledby={overskrift}>
      <h2 id={overskrift} className="kun-skjermleser">
        Chat
      </h2>
      {chat.tilkobling !== 'tilkoblet' && (
        <p className="gruppechat__tilkobling" role="status">
          Kobler til igjen …
        </p>
      )}

      <div className="gruppechat__ramme">
        <div
          ref={logg}
          className="chatlogg"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-busy={chat.henterEldre || undefined}
          aria-label={`Meldinger i ${gruppe.navn}`}
          tabIndex={0}
          onScroll={paaRulling}
        >
          {chat.flereEldre && (
            <div className="chatlogg__eldre">
              <Button variant="kant" icon={<Ikon navn="opp" />} disabled={chat.henterEldre} onClick={hentEldre}>
                {chat.henterEldre ? 'Henter eldre …' : 'Vis eldre meldinger'}
              </Button>
            </div>
          )}
          {tom ? (
            <p className="chatlogg__tom">Ingen meldinger ennå.{kanSkrive && ' Skriv den første.'}</p>
          ) : (
            <ol className="chatlogg__liste" {...radvalg.listeprops}>
              {meldinger.map((melding, i) => {
                const forrige = meldinger[i - 1]
                const nyDag = !forrige || dagsnokkel(forrige.skrevet_kl) !== dagsnokkel(melding.skrevet_kl)
                const nyeHer = melding.nr === skille
                return (
                  <Fragment key={melding.id}>
                    {nyDag && (
                      <li className="chatlogg__dag">
                        <h3 className="chatlogg__dagnavn">{dagsnavn(melding.skrevet_kl)}</h3>
                      </li>
                    )}
                    {nyeHer && (
                      <li className="chatlogg__nye">
                        <span>Nye meldinger</span>
                      </li>
                    )}
                    <Gruppechatmelding
                      melding={melding}
                      navn={navn(melding)}
                      sitatnavn={sitat(melding.svar_til)}
                      sammen={!nyDag && !nyeHer && henger(forrige, melding)}
                      laast={!aktiv}
                      bildelenke={melding.forfatter?.avatar_path ? (lenker.get(melding.forfatter.avatar_path) ?? null) : null}
                      grenser={chat.grenser}
                      reaksjonsvalg={REAKSJONER}
                      aktiv={radvalg.aktiv(melding.id)}
                      valgt={radvalg.valgt === melding.id}
                      itab={radvalg.valgt ? radvalg.valgt === melding.id : melding.id === sisteId}
                      uthevet={uthevet === melding.nr}
                      handlinger={handlinger}
                      motpart={motpart}
                    />
                  </Fragment>
                )
              })}
              {ventende.map((v, i) => (
                <Ventendemelding
                  key={v.klient_id}
                  ventende={v}
                  sammen={i > 0 || meldinger.at(-1)?.egen === true}
                  sitatnavn={sitat(v.svar_til)}
                  onProvIgjen={chat.provIgjen}
                  onForkast={chat.forkast}
                />
              ))}
            </ol>
          )}
        </div>
        {nye > 0 && (
          <button type="button" className="chatlogg__tilnye" onClick={tilDeNye}>
            <Ikon navn="ned" storrelse="ui" />
            {nyeMeldingerTekst(nye)}
          </button>
        )}
      </div>

      {kanSkrive ? (
        <Gruppechatskriving
          ref={felt}
          gruppe={gruppe.id}
          gruppenavn={gruppe.navn}
          grenser={chat.grenser}
          svar={svarTil ? { til: svarTil, navn: sitat(svarTil) ?? '' } : null}
          onAvbrytSvar={() => setSvarTil(null)}
          onSend={(tekst) => {
            vedSending()
            chat.send(tekst, svarTil)
            setSvarTil(null)
            felt.current?.focus()
          }}
        />
      ) : (
        <p className="gruppechat__laast">
          <Ikon navn="lock" storrelse="ui" />
          {laastTekst(aktiv, chat.direkte, motpart)}
        </p>
      )}
    </section>
  )
}
