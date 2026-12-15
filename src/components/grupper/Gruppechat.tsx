import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { kortnavn, type Profilkort } from '@delt/profil'
import { useAvatarlenker } from '../../auth/avatarer'
import { useProfil } from '../../auth/okt'
import type { Samtaletype } from '../../domain/rute'
import { avsendernavn, REAKSJONER, type Gruppechat as Chattilstand, type Gruppemelding } from '../../gruppechat/modell'
import type { Gruppe } from '../../grupper/modell'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { sitatnavn } from '../meldinger/meldingsvisning'
import { useRadvalg } from '../meldinger/useRadvalg'
import { Gruppechatmelding, Ventendemelding, type Chathandlinger } from './Gruppechatmelding'
import { Gruppechatskriving, glemUtkastene, useSvar } from './Gruppechatskriving'
import { dagsnavn, dagsnokkel, henger, laastTekst, nyeEtter, nyeMeldingerTekst } from './gruppechatvisning'
import '../../styles/gruppechat.css'
import { Ventefelt } from '../venting/Ventefelt'

/** Det chatten trenger å vite om gruppen. */
export type Chatgruppe = Pick<Gruppe, 'id' | 'navn' | 'status'>

/** Så nær bunnen (px) regnes lista som rullet helt ned, og følger nye meldinger. */
const NEDERST_INNEN = 48
/** Så nær toppen (px) hentes eldre meldinger av seg selv. */
const ELDRE_INNEN = 64
/** Så lenge står en melding uthevet etter et hopp til den fra et sitat. */
const UTHEVET_MS = 1800
/** Høyst så mange sider eldre meldinger hentes for å finne originalen til et sitat. */
const HOPP_SIDER = 10

const rolig = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Chatten i en gruppe (docs/gruppechat.md, «Brukerflaten»): meldingene etter
 * dag og skrivefeltet.
 *
 * Står brukeren nederst i lista, følger den nye meldinger; har hen rullet
 * opp, står den stille, og «N nye meldinger» tar hen ned. Eldre meldinger
 * hentes ved toppen eller med «Vis eldre», uten at det man leser flytter seg.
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
  const logg = useRef<HTMLDivElement>(null)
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
  /** Meldingen lista skal til (et sitat), kanskje etter at eldre er hentet, og den som står uthevet etterpå. */
  const [hopp, setHopp] = useState<number | null>(null)
  /** Sider med eldre meldinger hentet for hoppet; det gis opp etter `HOPP_SIDER`, så et brudd ikke gir en evig løkke. */
  const hoppsider = useRef(0)
  const [uthevet, setUthevet] = useState<number | null>(null)
  const radvalg = useRadvalg(() => {
    if (!felt.current) return false
    felt.current.focus()
    return true
  })

  /** Lista står nederst (eller er så kort at den ikke ruller). */
  const [nederst, setNederst] = useState(true)
  const nederstFor = useRef(true)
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
  const apnet = useRef(false)
  /** Meldingen øverst og hvor den sto, mens eldre hentes, så den blir stående. */
  const anker = useRef<{ id: string; fra: number } | null>(null)
  /** Neste oppdatering skal til bunnen: brukeren sendte selv. */
  const tilBunns = useRef(false)
  const antallVentende = useRef(ventende.length)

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

  const rullTilBunns = useCallback((jevnt = false) => {
    const el = logg.current
    if (!el) return
    if (jevnt && !rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }, [])

  // Første gang meldingene står: ned til den første uleste fra andre, eller til bunnen.
  useLayoutEffect(() => {
    if (!start.current || apnet.current) return
    apnet.current = true
    setSistSett(start.current.lestTil)
    const el = logg.current
    const merke = el?.querySelector<HTMLElement>('.chatlogg__nye')
    if (el && merke && merke.offsetTop > el.clientHeight / 2) {
      // Mange uleste: skillet øverst, så de leses fra starten. Lista følger ikke nye før man er nede.
      el.scrollTop = merke.offsetTop
      nederstFor.current = false
      setNederst(false)
    } else rullTilBunns()
  }, [status, rullTilBunns])

  // Etter hver endring i lista: eldre lagt til over, egne sendt, eller nye mens man står nederst.
  useLayoutEffect(() => {
    const el = logg.current
    if (!el || !apnet.current) return
    const holdt = anker.current
    if (holdt) {
      const melding = el.querySelector<HTMLElement>(`[data-melding="${holdt.id}"]`)
      if (melding) el.scrollTop = melding.offsetTop - holdt.fra
      if (!chat.henterEldre) anker.current = null
      return
    }
    const nyVentende = ventende.length > antallVentende.current
    antallVentende.current = ventende.length
    if (tilBunns.current || nyVentende || nederstFor.current) {
      tilBunns.current = false
      rullTilBunns()
    }
  }, [meldinger, ventende.length, chat.henterEldre, rullTilBunns])

  // Det man ser nederst er sett.
  useEffect(() => {
    if (nederst && apnet.current) setSistSett((forrige) => Math.max(forrige ?? 0, sisteNr))
  }, [nederst, sisteNr])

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

  const hentEldre = () => {
    const el = logg.current
    const forste = el?.querySelector<HTMLElement>('[data-melding]')
    if (el && forste?.dataset.melding) anker.current = { id: forste.dataset.melding, fra: forste.offsetTop - el.scrollTop }
    void chat.hentEldre()
  }

  const paaRulling = () => {
    const el = logg.current
    if (!el) return
    const bunn = el.scrollHeight - el.scrollTop - el.clientHeight <= NEDERST_INNEN
    nederstFor.current = bunn
    setNederst(bunn)
    if (el.scrollTop <= ELDRE_INNEN && chat.flereEldre && !chat.henterEldre && !anker.current) hentEldre()
  }

  const tilDeNye = () => {
    rullTilBunns(true)
    nederstFor.current = true
    setNederst(true)
    const alle = logg.current?.querySelectorAll<HTMLElement>('.chatmelding')
    alle?.[alle.length - 1]?.focus({ preventScroll: true })
  }

  // Hoppet til et sitat: står originalen i lista, går lista dit og uthever den; ellers hentes
  // eldre meldinger til den kommer, eller det ikke er flere (originalen er da borte).
  useLayoutEffect(() => {
    if (hopp === null) return
    const el = logg.current
    const maal = el?.querySelector<HTMLElement>(`[data-nr="${hopp}"]`)
    if (el && maal) {
      const til = Math.max(0, maal.offsetTop - (el.clientHeight - maal.offsetHeight) / 2)
      if (!rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: til, behavior: 'smooth' })
      else el.scrollTop = til
      nederstFor.current = false
      setUthevet(hopp)
      setHopp(null)
      maal.focus({ preventScroll: true })
    } else if (chat.henterEldre) return
    else if (!chat.flereEldre || hoppsider.current >= HOPP_SIDER) setHopp(null)
    else {
      hoppsider.current += 1
      hentEldre()
    }
  })

  useEffect(() => {
    if (uthevet === null) return
    const id = setTimeout(() => setUthevet(null), UTHEVET_MS)
    return () => clearTimeout(id)
  }, [uthevet])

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
      hopp: (nr) => {
        hoppsider.current = 0
        setHopp(nr)
      },
    }),
    [kanSkrive, setSvarTil],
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
            tilBunns.current = true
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
