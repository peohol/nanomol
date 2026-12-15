import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import type { Profilkort } from '@delt/profil'
import { useAvatarlenker } from '../../auth/avatarer'
import { useProfil } from '../../auth/okt'
import type { Nanomeldinger } from '../../nanomeldinger/kontroller'
import { useUtkast } from '../../nanomeldinger/minne'
import { tilDokument } from '../../nanomeldinger/tekst'
import type { Nanosamtale, Nanoventende } from '../../nanomeldinger/tilstand'
import { Button } from '../Button'
import { dagsnavn, dagsnokkel, nyeMeldingerTekst } from '../grupper/gruppechatvisning'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Nanomeldingsrad, Ventenderad, type Radhandlinger } from './Nanomeldingsrad'
import { Nanoskriving, type Nanoskrivinghandtak } from './Nanoskriving'
import { Nanolenkekilder } from './Nanotekst'
import { eldsteUleste, hengerSammen, navnene, samtalenavn, sitatnavn, ulesteOver, ulestetekst, ulesteUnder, type Nanofane } from './nanovisning'
import { useLesevakt } from './useLesevakt'

/** Så nær bunnen (px) regnes lista som rullet helt ned, og følger nye meldinger. */
const NEDERST_INNEN = 48
/** Så nær toppen (px) hentes eldre meldinger av seg selv. */
const ELDRE_INNEN = 64
/** Så lenge står en melding uthevet etter et hopp til den. */
const UTHEVET_MS = 1800

const rolig = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Hvor en samtale sto da den sist ble vist: nederst, eller med en melding øverst i bildet. */
export interface Rulleplass {
  nederst: boolean
  /** Meldingen øverst i bildet og hvor langt ned i lista den sto (px). */
  nr: number | null
  fra: number
}

/** Meldingene øverst og nederst i bildet (løpenumrene), for tallene på uleste over og under. */
interface Kanter {
  topp: number | null
  bunn: number | null
}

export interface NanosamtalevisningProps {
  nano: Nanomeldinger
  samtale: Nanosamtale
  fane: Nanofane
  /** Navnet på fagmiljøet den lokale samtalen hører til. */
  fagmiljo: string | null
  ikon: Ikonnavn
  /** Hvor samtalene sto sist, så hver av dem kommer tilbake der den var (fanebytte, det store vinduet). */
  rulleminne: Map<string, Rulleplass>
}

/**
 * Én samtale i nanomeldingene (docs/nanomeldinger.md, «Brukerflaten»):
 * meldingene etter dag med de nyeste nederst, og skrivefeltet under.
 *
 * Samtalen åpner ved de nyeste. Står brukeren nederst, følger lista nye
 * meldinger; har hen rullet opp, står den stille, og «N nye meldinger» tar hen
 * ned. Er det uleste over det som vises, står «N uleste» øverst og tar hen til
 * den eldste av dem. Eldre meldinger hentes ved toppen uten at det man leser,
 * flytter seg. En melding er lest når den har stått synlig en kort stund
 * (`useLesevakt`). Knappene er et grensesnitt, ikke en tilgangskontroll:
 * databasen avgjør hver handling.
 */
export function Nanosamtalevisning({ nano, samtale, fane, fagmiljo, ikon, rulleminne }: NanosamtalevisningProps) {
  const meg = useProfil()
  const logg = useRef<HTMLDivElement>(null)
  const skriving = useRef<Nanoskrivinghandtak>(null)
  const { meldinger, ventende } = samtale
  const navn = samtalenavn(fane, fagmiljo)

  const [utkast, setUtkast] = useUtkast(meg.id, samtale.id)
  const [endrer, setEndrer] = useState<string | null>(null)
  const endres = endrer ? (meldinger.find((m) => m.id === endrer) ?? null) : null

  /** Raden pekeren står over, og raden som er valgt med tastaturet eller et trykk. */
  const [peker, setPeker] = useState<string | null>(null)
  const [valgt, setValgt] = useState<string | null>(null)
  const [uthevet, setUthevet] = useState<number | null>(null)
  /** Lista står nederst (eller er så kort at den ikke ruller). */
  const [nederst, setNederst] = useState(true)
  const nederstFor = useRef(true)
  const [kanter, setKanter] = useState<Kanter>({ topp: null, bunn: null })
  /** Der «Nye meldinger» står: den eldste uleste da samtalen ble vist. Settes én gang, så skillet ikke flytter seg mens man leser. */
  const [skille] = useState(() => eldsteUleste(samtale))
  /** Meldingen lista skal til når den står der (etter et hopp, kanskje til en som måtte hentes). */
  const [hopp, setHopp] = useState<{ nr: number; overst: boolean } | null>(null)
  const apnet = useRef(false)
  /** Plassen er satt med lista tegnet, og høyden lista hadde da den sist ble lest. */
  const plassert = useRef(false)
  const hoyde = useRef(0)
  const plasser = useRef(() => undefined as void)
  /** Meldingen øverst og hvor den sto, mens eldre hentes, så den blir stående. */
  const anker = useRef<{ id: string; fra: number } | null>(null)
  const tilBunns = useRef(false)
  const antallVentende = useRef(ventende.length)
  const bilde = useRef<number | null>(null)

  // Den nyeste tilstanden for det som ikke skal lages på nytt for hver endring.
  const na = useRef({ nano, samtale })
  na.current = { nano, samtale }

  const forfattere = useMemo(() => {
    const unike = new Map<string, Profilkort>()
    for (const m of meldinger) if (m.forfatter) unike.set(m.forfatter.id, m.forfatter)
    return [...unike.values()]
  }, [meldinger])
  const lenker = useAvatarlenker(useMemo(() => [...forfattere, meg], [forfattere, meg]))
  const navnPa = useMemo(() => navnene(meldinger, fane), [meldinger, fane])
  const bildelenke = (sti: string | null | undefined) => (sti ? (lenker.get(sti) ?? null) : null)

  const rader = useCallback(() => [...(logg.current?.querySelectorAll<HTMLElement>('[data-nr]') ?? [])], [])
  const rad = useCallback((nr: number) => logg.current?.querySelector<HTMLElement>(`[data-nr="${nr}"]`) ?? null, [])

  const rullTilBunns = useCallback((jevnt = false) => {
    const el = logg.current
    if (!el) return
    if (jevnt && !rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }, [])

  /** Leser av hvor lista står: nederst eller ikke, og hvilke meldinger som står øverst og nederst i bildet. */
  const les = useCallback(() => {
    bilde.current = null
    const el = logg.current
    if (!el) return
    if (!plassert.current) {
      // Lista er ikke tegnet ennå (det store vinduet åpner): plassen settes når den har fått høyde.
      if (el.clientHeight === 0) return
      plasser.current()
    }
    // Høyden er endret siden sist (vinduet, tastaturet): sto lista nederst, blir den der.
    if (el.clientHeight !== hoyde.current) {
      hoyde.current = el.clientHeight
      if (nederstFor.current) el.scrollTop = el.scrollHeight
    }
    const bunn = el.scrollHeight - el.scrollTop - el.clientHeight <= NEDERST_INNEN
    nederstFor.current = bunn
    setNederst(bunn)
    let topp: HTMLElement | null = null
    let siste: HTMLElement | null = null
    for (const r of rader()) {
      if (!topp && r.offsetTop + r.offsetHeight > el.scrollTop) topp = r
      if (r.offsetTop < el.scrollTop + el.clientHeight) siste = r
      else break
    }
    const nye: Kanter = { topp: topp ? Number(topp.dataset.nr) : null, bunn: siste ? Number(siste.dataset.nr) : null }
    setKanter((forrige) => (forrige.topp === nye.topp && forrige.bunn === nye.bunn ? forrige : nye))
    rulleminne.set(na.current.samtale.id, { nederst: bunn, nr: nye.topp, fra: topp ? topp.offsetTop - el.scrollTop : 0 })
  }, [rader, rulleminne])

  const planleggLesing = useCallback(() => {
    bilde.current ??= requestAnimationFrame(les)
  }, [les])
  useEffect(
    () => () => {
      if (bilde.current !== null) cancelAnimationFrame(bilde.current)
    },
    [],
  )

  // Første gang meldingene står: der samtalen sto sist, ellers ved de nyeste.
  plasser.current = () => {
    const el = logg.current
    if (!el || el.clientHeight === 0) return
    plassert.current = true
    hoyde.current = el.clientHeight
    const plass = rulleminne.get(samtale.id)
    const forrige = plass && !plass.nederst && plass.nr !== null ? rad(plass.nr) : null
    if (forrige && plass) {
      el.scrollTop = forrige.offsetTop - plass.fra
      nederstFor.current = false
    } else {
      el.scrollTop = el.scrollHeight
      nederstFor.current = true
    }
  }
  useLayoutEffect(() => {
    if (apnet.current) return
    apnet.current = true
    plasser.current()
    les()
  }, [les])

  // Etter hver endring i lista: et hopp, eldre lagt til over, egne sendt, eller nye mens man står nederst.
  useLayoutEffect(() => {
    const el = logg.current
    if (!el || !apnet.current) return
    const maal = hopp ? rad(hopp.nr) : null
    if (hopp && maal) {
      anker.current = null
      const til = Math.max(0, hopp.overst ? maal.offsetTop - el.clientHeight * 0.18 : maal.offsetTop - (el.clientHeight - maal.offsetHeight) / 2)
      if (!rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: til, behavior: 'smooth' })
      else el.scrollTop = til
      // Hoppet til de uleste har skillet «Nye meldinger» å se etter; et sitat fremhever originalen.
      if (!hopp.overst) setUthevet(hopp.nr)
      setHopp(null)
      maal.focus({ preventScroll: true })
      return
    }
    const holdt = anker.current
    if (holdt) {
      const melding = el.querySelector<HTMLElement>(`[data-melding="${holdt.id}"]`)
      if (melding) el.scrollTop = melding.offsetTop - holdt.fra
      if (!samtale.henterEldre) anker.current = null
    } else {
      const nyVentende = ventende.length > antallVentende.current
      if (tilBunns.current || nyVentende || nederstFor.current) {
        tilBunns.current = false
        rullTilBunns()
      }
    }
    antallVentende.current = ventende.length
    planleggLesing()
  // Hele `ventende`, ikke bare tallet: en melding som ikke ble sendt, får grunnen og valgene under seg og blir høyere.
  }, [meldinger, ventende, samtale.henterEldre, hopp, rad, rullTilBunns, planleggLesing])

  // Lista blir lavere eller høyere (svaret over skrivefeltet, tastaturet på mobil): står den nederst, blir den der.
  useEffect(() => {
    const el = logg.current
    if (!el || typeof ResizeObserver !== 'function') return
    const observator = new ResizeObserver(() => {
      if (nederstFor.current) rullTilBunns()
      planleggLesing()
    })
    observator.observe(el)
    return () => observator.disconnect()
  }, [rullTilBunns, planleggLesing])

  useEffect(() => {
    if (uthevet === null) return
    const id = setTimeout(() => setUthevet(null), UTHEVET_MS)
    return () => clearTimeout(id)
  }, [uthevet])

  // Et trykk et annet sted enn på den valgte raden slipper den.
  useEffect(() => {
    if (!valgt) return
    const slipp = (event: Event) => {
      const mal = event.target instanceof Element ? event.target.closest('[data-melding]') : null
      if (mal?.getAttribute('data-melding') !== valgt) setValgt(null)
    }
    document.addEventListener('pointerdown', slipp, true)
    return () => document.removeEventListener('pointerdown', slipp, true)
  }, [valgt])

  // Meldingen som endres, er borte (slettet eller utløpt): endringen avbrytes.
  useEffect(() => {
    if (endrer && !endres) setEndrer(null)
  }, [endrer, endres])

  useLesevakt(logg, samtale.uleste, meldinger, (nr) => nano.merkLest(samtale.id, nr))

  const hentEldre = useCallback(() => {
    const el = logg.current
    const forste = el?.querySelector<HTMLElement>('[data-melding]')
    if (el && forste?.dataset.melding) anker.current = { id: forste.dataset.melding, fra: forste.offsetTop - el.scrollTop }
    void na.current.nano.hentEldre(na.current.samtale.id)
  }, [])

  const paaRulling = () => {
    const el = logg.current
    if (!el) return
    planleggLesing()
    if (el.scrollTop <= ELDRE_INNEN && samtale.flereEldre && !samtale.henterEldre && !anker.current && !hopp) hentEldre()
  }

  /** Går til meldingen med nummeret, og henter eldre først når den ikke står i lista. */
  const hoppTil = useCallback(
    (nr: number, overst = false) => {
      nederstFor.current = false
      setHopp({ nr, overst })
      if (rad(nr)) return
      // Finnes ikke meldingen lenger (slettet eller utløpt), glemmes hoppet når hentingen er over.
      const glem = () => setTimeout(() => setHopp((h) => (h?.nr === nr ? null : h)), 300)
      void na.current.nano.hentTil(na.current.samtale.id, nr).then(glem, glem)
    },
    [rad],
  )

  /** Teksten i en melding som ikke ble sendt, tilbake i skrivefeltet, så den kan rettes. */
  const hentTilbake = (v: Nanoventende) => {
    const dokument = tilDokument(v)
    setUtkast({ dokument, svarTil: v.svar_til })
    nano.forkast(samtale.id, v.klient_id)
    skriving.current?.sett(dokument)
    skriving.current?.fokus()
  }

  const tilDeNyeste = () => {
    rullTilBunns(true)
    nederstFor.current = true
    setNederst(true)
  }

  const utkastNa = useRef(utkast)
  utkastNa.current = utkast
  const handlinger = useMemo<Radhandlinger>(
    () => ({
      reager: (melding, emoji) => na.current.nano.reager(melding, emoji),
      svar: (melding) => {
        setEndrer(null)
        setUtkast({
          dokument: utkastNa.current?.dokument ?? { type: 'doc', content: [{ type: 'paragraph' }] },
          svarTil: { id: melding.id, nr: melding.nr, forfatter: melding.forfatter, tekst: [...melding.tekst].slice(0, 140).join(''), skrevet_kl: melding.skrevet_kl },
        })
        skriving.current?.fokus()
      },
      endre: (melding) => setEndrer(melding.id),
      slett: (melding) => na.current.nano.slett(melding),
      hopp: (nr) => hoppTil(nr),
      kanEndres: (melding) => melding.kan_endre_til !== null && Date.parse(melding.kan_endre_til) > na.current.nano.na(),
    }),
    [hoppTil, setUtkast],
  )
  // Pekeren over en rad viser handlingene (bare mus: et trykk velger raden i stedet).
  const paaPeker = (event: PointerEvent<HTMLOListElement>) => {
    if (event.pointerType !== 'mouse') return
    const id = (event.target as Element).closest('[data-melding]')?.getAttribute('data-melding') ?? null
    setPeker((forrige) => (forrige === id ? forrige : id))
  }
  /** Et trykk på en melding (berøring) velger den, og et trykk til slipper den. Lenker og knapper virker som vanlig. */
  const sistePeker = useRef('mouse')
  const paaTrykk = (event: MouseEvent<HTMLOListElement>) => {
    if (sistePeker.current === 'mouse') return
    const mal = event.target as Element
    if (mal.closest('a, button, input')) return
    const id = mal.closest('[data-melding]')?.getAttribute('data-melding') ?? null
    setValgt((forrige) => (forrige === id ? null : id))
  }
  const paaFokus = (event: FocusEvent<HTMLOListElement>) => {
    // Bare tastaturet: et trykk velger raden selv (`paaTrykk`).
    if (!event.target.matches(':focus-visible')) return
    const id = event.target.closest('[data-melding]')?.getAttribute('data-melding') ?? null
    if (id) setValgt(id)
  }
  /** Piltastene flytter mellom meldingene, og Escape går til skrivefeltet. */
  const paaTast = (event: KeyboardEvent<HTMLOListElement>) => {
    const her = (event.target as Element).closest<HTMLElement>('[data-melding]')
    if (!her) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setValgt(null)
      if (event.target === her) skriving.current?.fokus()
      else her.focus()
      return
    }
    if (event.target !== her) return
    const alle = [...(logg.current?.querySelectorAll<HTMLElement>('[data-melding]') ?? [])]
    const i = alle.indexOf(her)
    const neste =
      event.key === 'ArrowUp' ? alle[i - 1]
      : event.key === 'ArrowDown' ? alle[i + 1]
      : event.key === 'Home' ? alle[0]
      : event.key === 'End' ? alle.at(-1)
      : undefined
    if (!neste) return
    event.preventDefault()
    neste.focus()
  }

  const over = ulesteOver(samtale, kanter.topp)
  const under = nederst ? 0 : ulesteUnder(samtale, kanter.bunn)
  const tom = meldinger.length === 0 && ventende.length === 0 && !samtale.flereEldre
  const sisteId = meldinger.at(-1)?.id ?? null
  const svarTil = utkast?.svarTil ?? null

  return (
    <Nanolenkekilder>
      <div className="nanosamtale">
        <div className="nanosamtale__ramme">
          <div
            ref={logg}
            className="nanologg"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-busy={samtale.henterEldre || undefined}
            aria-label={`Meldinger i ${navn}`}
            onScroll={paaRulling}
          >
            {samtale.flereEldre && (
              <div className="nanologg__eldre">
                <Button variant="kant" icon={<Ikon navn="opp" />} disabled={samtale.henterEldre} onClick={hentEldre}>
                  {samtale.henterEldre ? 'Henter eldre …' : 'Vis eldre meldinger'}
                </Button>
              </div>
            )}
            {tom ? (
              <p className="nanologg__tom">Ingen meldinger de siste sju dagene. Skriv den første.</p>
            ) : (
              <ol
                className="nanologg__liste"
                onPointerOver={paaPeker}
                onPointerLeave={() => setPeker(null)}
                onPointerDown={(e) => (sistePeker.current = e.pointerType)}
                onClick={paaTrykk}
                onFocus={paaFokus}
                onKeyDown={paaTast}
              >
                {meldinger.map((melding, i) => {
                  const forrige = meldinger[i - 1]
                  const nyDag = !forrige || dagsnokkel(forrige.skrevet_kl) !== dagsnokkel(melding.skrevet_kl)
                  // Skillet står over den første meldingen fra og med den eldste uleste (den kan selv være slettet siden).
                  const nyeHer = skille !== null && melding.nr >= skille && (!forrige || forrige.nr < skille)
                  return (
                    <Fragment key={melding.id}>
                      {nyDag && (
                        <li className="nanologg__dag">
                          <h3 className="nanologg__dagnavn">{dagsnavn(melding.skrevet_kl)}</h3>
                        </li>
                      )}
                      {nyeHer && (
                        <li className="nanologg__nye">
                          <span>Nye meldinger</span>
                        </li>
                      )}
                      <Nanomeldingsrad
                        melding={melding}
                        navn={navnPa(melding)}
                        sitatnavn={melding.svar_til ? sitatnavn(melding.svar_til, meg.id) : null}
                        sammen={!nyDag && !nyeHer && hengerSammen(forrige, melding)}
                        bildelenke={bildelenke(melding.forfatter?.avatar_path)}
                        ulest={samtale.uleste.has(melding.nr)}
                        aktiv={peker === melding.id || valgt === melding.id}
                        valgt={valgt === melding.id}
                        itab={valgt ? valgt === melding.id : melding.id === sisteId}
                        uthevet={uthevet === melding.nr}
                        reaksjonsvalg={nano.grenser.reaksjoner}
                        handlinger={handlinger}
                      />
                    </Fragment>
                  )
                })}
                {ventende.map((v, i) => (
                  <Ventenderad
                    key={v.klient_id}
                    ventende={v}
                    sammen={i > 0 || (meldinger.at(-1)?.egen === true && dagsnokkel(meldinger.at(-1)!.skrevet_kl) === dagsnokkel(v.sendt_kl))}
                    profil={meg}
                    bildelenke={bildelenke(meg.avatar_path)}
                    onProvIgjen={() => nano.provIgjen(samtale.id, v.klient_id)}
                    onEndre={utkast || endres ? null : () => hentTilbake(v)}
                    onForkast={() => nano.forkast(samtale.id, v.klient_id)}
                  />
                ))}
              </ol>
            )}
          </div>
          {over > 0 && (
            <button type="button" className="nanohopp nanohopp--opp" onClick={() => hoppTil(eldsteUleste(samtale) ?? meldinger[0]?.nr ?? 0, true)}>
              <span aria-hidden="true">↑</span>
              {ulestetekst(over)}
            </button>
          )}
          {!nederst &&
            (under > 0 ? (
              <button type="button" className="nanohopp nanohopp--ned" onClick={tilDeNyeste}>
                <span aria-hidden="true">↓</span>
                {nyeMeldingerTekst(under)}
              </button>
            ) : (
              <button type="button" className="nanohopp nanohopp--ned nanohopp--stille" aria-label="Gå til de nyeste meldingene" onClick={tilDeNyeste}>
                <span aria-hidden="true">↓</span>
              </button>
            ))}
        </div>

        <Nanoskriving
          ref={skriving}
          fane={fane}
          fagmiljo={fagmiljo}
          ikon={ikon}
          grenser={nano.grenser}
          utkast={utkast}
          onUtkast={setUtkast}
          svarnavn={svarTil ? sitatnavn(svarTil, meg.id) : null}
          endrer={endres}
          onSend={(nytt) => {
            tilBunns.current = true
            nano.send(samtale.id, nytt)
          }}
          onEndre={nano.endre}
          onEndreFerdig={() => setEndrer(null)}
        />
      </div>
    </Nanolenkekilder>
  )
}
