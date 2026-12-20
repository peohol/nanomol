import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** Så nær bunnen (px) regnes lista som rullet helt ned, og følger nye meldinger. */
const NEDERST_INNEN = 48
/** Så nær toppen (px) hentes eldre meldinger av seg selv. */
const ELDRE_INNEN = 64
/** Så lenge står en melding uthevet etter et hopp til den. */
const UTHEVET_MS = 1800
/** Høyst så mange sider eldre meldinger hentes for å finne meldingen et hopp skal til, så et brudd ikke gir en evig løkke. */
const HOPP_SIDER = 12

const rolig = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Hvor en samtale sto da den sist ble vist: nederst, eller med en melding øverst i bildet. */
export interface Rulleplass {
  nederst: boolean
  /** Meldingen øverst i bildet og hvor langt ned i lista den sto (px). */
  nr: number | null
  fra: number
}

/** Meldingene øverst og nederst i bildet (løpenumrene). */
export interface Kanter {
  topp: number | null
  bunn: number | null
}

export interface Meldingsloggvalg {
  /** Samtalen lista viser: plassen huskes per samtale. */
  samtale: string
  /** Lista står i dokumentet (ikke mens samtalen hentes eller er stengt). Uten: alltid. */
  klar?: boolean
  /** Det lista viser. Når noe av det endres, settes plassen på nytt (holdes, eller følger bunnen). */
  meldinger: readonly unknown[]
  ventende: readonly unknown[]
  flereEldre: boolean
  henterEldre: boolean
  hentEldre: () => unknown
  /**
   * Hvor samtalene sto sist, når plassen skal overleve at visningen tas ned
   * og settes opp igjen (fanebytte, et større vindu). Uten: huskes så lenge
   * visningen står.
   */
  rulleminne?: Map<string, Rulleplass>
  /**
   * Første gang samtalen vises, uten husket plass: kan sette lista et annet
   * sted enn nederst (ved de uleste), og svarer da `true`.
   */
  start?: (liste: HTMLElement) => boolean
  /** Meldingene øverst og nederst i bildet, hver gang lista er lest av. */
  vedLesing?: (kanter: Kanter) => void
}

export interface Meldingslogg {
  /** Settes på elementet som ruller. Radene har `data-melding` (ID-en) og `data-nr` (løpenummeret). */
  logg: RefObject<HTMLDivElement>
  /** Lista står nederst (eller er så kort at den ikke ruller). */
  nederst: boolean
  /** Meldingen (løpenummeret) som står uthevet etter et hopp. */
  uthevet: number | null
  /** `onScroll` på elementet som ruller. */
  paaRulling: () => void
  /** Henter en side eldre meldinger, og holder det brukeren leser, på plass mens den kommer. */
  hentEldre: () => void
  /**
   * Går til meldingen med nummeret, og henter eldre først når den ikke står i
   * lista. Midt i bildet og uthevet, eller (`overst`) nær toppen uten
   * utheving.
   */
  hoppTil: (nr: number, overst?: boolean) => void
  /** Ned til de nyeste. */
  tilDeNyeste: () => void
  /** Brukeren sendte selv: neste oppdatering av lista går til bunnen. */
  vedSending: () => void
}

/**
 * Rullingen i en meldingsliste med de nyeste nederst, felles for
 * gruppechatten, direktemeldingene (`Gruppechat.tsx`) og nanomeldingene
 * (`Nanosamtalevisning.tsx`). Radene, skillene, skrivefeltet og hva som
 * regnes som lest, er hver flates egne.
 *
 * - Står brukeren nederst, følger lista nye meldinger; har hen rullet opp,
 *   står den stille. Egne sendinger tar lista ned.
 * - Eldre meldinger hentes ved toppen, og meldingen som sto øverst, blir
 *   stående der den sto.
 * - Et hopp til en melding (et sitat, de uleste) henter eldre til den står i
 *   lista, og gir opp når den er borte.
 * - Blir lista lavere eller høyere (tastaturet på mobil, et svar over
 *   skrivefeltet), blir den nederst om den sto der.
 * - En liste som ikke er tegnet eller er skjult (høyde 0), leses ikke: den ser
 *   ut som den står nederst. Plassen settes, fra der lista sist sto synlig,
 *   når den har fått høyde igjen.
 */
export function useMeldingslogg(valg: Meldingsloggvalg): Meldingslogg {
  const { klar = true, meldinger, ventende, flereEldre, henterEldre } = valg
  const logg = useRef<HTMLDivElement>(null)
  // Det nyeste, for det som ikke skal lages på nytt for hver endring.
  const na = useRef(valg)
  na.current = valg
  const [egetMinne] = useState(() => new Map<string, Rulleplass>())

  // Ikke nederst før lista er plassert og lest av: det som kjører etter første tegning
  // (lesemerkingen i chatten), skal ikke tro at alt er sett før plassen er satt.
  const [nederst, setNederst] = useState(false)
  const nederstFor = useRef(true)
  /** Meldingen lista skal til når den står der, kanskje etter at eldre er hentet. */
  const [hopp, setHopp] = useState<{ nr: number; overst: boolean } | null>(null)
  const hoppsider = useRef(0)
  const [uthevet, setUthevet] = useState<number | null>(null)
  const apnet = useRef(false)
  /** Plassen er satt med lista tegnet, og høyden lista hadde da den sist ble lest. */
  const plassert = useRef(false)
  const hoyde = useRef(0)
  /** Meldingen øverst og hvor den sto, mens eldre hentes, så den blir stående. */
  const anker = useRef<{ id: string; fra: number } | null>(null)
  const tilBunns = useRef(false)
  const antallVentende = useRef(ventende.length)
  const bilde = useRef<number | null>(null)

  const rad = useCallback((nr: number) => logg.current?.querySelector<HTMLElement>(`[data-nr="${nr}"]`) ?? null, [])

  const rullTilBunns = useCallback((jevnt = false) => {
    const el = logg.current
    if (!el) return
    if (jevnt && !rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }, [])

  /** Setter plassen i en liste som er tegnet: der samtalen sto sist, der flaten vil begynne, eller ved de nyeste. */
  const plasser = useCallback(() => {
    const el = logg.current
    if (!el || el.clientHeight === 0) return
    plassert.current = true
    hoyde.current = el.clientHeight
    const plass = (na.current.rulleminne ?? egetMinne).get(na.current.samtale)
    const forrige = plass && !plass.nederst && plass.nr !== null ? rad(plass.nr) : null
    if (forrige && plass) {
      el.scrollTop = forrige.offsetTop - plass.fra
      nederstFor.current = false
    } else if (!plass && na.current.start?.(el)) nederstFor.current = false
    else {
      el.scrollTop = el.scrollHeight
      nederstFor.current = true
    }
  }, [egetMinne, rad])

  /** Om lista står nederst nå. */
  const lesNederst = useCallback((el: HTMLElement) => {
    // Høyden er endret siden sist (vinduet, tastaturet): sto lista nederst, blir den der.
    if (el.clientHeight !== hoyde.current) {
      hoyde.current = el.clientHeight
      if (nederstFor.current) el.scrollTop = el.scrollHeight
    }
    const bunn = el.scrollHeight - el.scrollTop - el.clientHeight <= NEDERST_INNEN
    nederstFor.current = bunn
    setNederst(bunn)
    return bunn
  }, [])

  /** Leser av hvor lista står: nederst eller ikke, og hvilke meldinger som står øverst og nederst i bildet. */
  const les = useCallback(() => {
    bilde.current = null
    const el = logg.current
    if (!el) return
    if (el.clientHeight === 0) {
      plassert.current = false
      return
    }
    if (!plassert.current) plasser()
    const bunn = lesNederst(el)
    let topp: HTMLElement | null = null
    let siste: HTMLElement | null = null
    for (const r of el.querySelectorAll<HTMLElement>('[data-nr]')) {
      if (!topp && r.offsetTop + r.offsetHeight > el.scrollTop) topp = r
      if (r.offsetTop < el.scrollTop + el.clientHeight) siste = r
      else break
    }
    const kanter: Kanter = { topp: topp ? Number(topp.dataset.nr) : null, bunn: siste ? Number(siste.dataset.nr) : null }
    ;(na.current.rulleminne ?? egetMinne).set(na.current.samtale, { nederst: bunn, nr: kanter.topp, fra: topp ? topp.offsetTop - el.scrollTop : 0 })
    na.current.vedLesing?.(kanter)
  }, [egetMinne, lesNederst, plasser])

  const planleggLesing = useCallback(() => {
    bilde.current ??= requestAnimationFrame(les)
  }, [les])
  useEffect(
    () => () => {
      if (bilde.current !== null) cancelAnimationFrame(bilde.current)
    },
    [],
  )

  // Første gang lista står, og igjen når den har vært tatt ut av dokumentet (samtalen ble hentet på nytt).
  useLayoutEffect(() => {
    if (!logg.current) {
      apnet.current = false
      plassert.current = false
      return
    }
    if (apnet.current) return
    apnet.current = true
    plasser()
    les()
  }, [klar, plasser, les])

  // Etter hver endring i lista: eldre lagt til over, egne sendt, eller nye mens man står nederst.
  useLayoutEffect(() => {
    const el = logg.current
    if (!el || !apnet.current) return
    const holdt = anker.current
    if (holdt) {
      const melding = el.querySelector<HTMLElement>(`[data-melding="${holdt.id}"]`)
      if (melding) el.scrollTop = melding.offsetTop - holdt.fra
      if (!henterEldre) anker.current = null
    } else if (tilBunns.current || ventende.length > antallVentende.current || nederstFor.current) {
      tilBunns.current = false
      rullTilBunns()
    }
    antallVentende.current = ventende.length
    planleggLesing()
    // Hele `ventende`, ikke bare tallet: en melding som ikke ble sendt, får grunnen og valgene under seg og blir høyere.
  }, [meldinger, ventende, henterEldre, rullTilBunns, planleggLesing])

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
  }, [klar, rullTilBunns, planleggLesing])

  const hentEldre = useCallback(() => {
    const el = logg.current
    const forste = el?.querySelector<HTMLElement>('[data-melding]')
    if (el && forste?.dataset.melding) anker.current = { id: forste.dataset.melding, fra: forste.offsetTop - el.scrollTop }
    void na.current.hentEldre()
  }, [])

  const paaRulling = () => {
    const el = logg.current
    if (!el) return
    planleggLesing()
    // Rullingen i en skjult liste, før plassen er satt igjen, sier ikke hvor brukeren er, og henter ikke eldre.
    if (!plassert.current || el.clientHeight === 0) return
    lesNederst(el)
    if (el.scrollTop <= ELDRE_INNEN && flereEldre && !henterEldre && !anker.current && !hopp) hentEldre()
  }

  const hoppTil = useCallback((nr: number, overst = false) => {
    hoppsider.current = 0
    nederstFor.current = false
    setHopp({ nr, overst })
  }, [])

  // Hoppet: står meldingen i lista, går lista dit; ellers hentes eldre til den kommer. Den er borte
  // (slettet eller utløpt) når lista når forbi den, eller når det ikke er flere å hente.
  useLayoutEffect(() => {
    const el = logg.current
    if (!hopp || !el) return
    const maal = rad(hopp.nr)
    if (maal) {
      anker.current = null
      const til = Math.max(0, hopp.overst ? maal.offsetTop - el.clientHeight * 0.18 : maal.offsetTop - (el.clientHeight - maal.offsetHeight) / 2)
      if (!rolig() && typeof el.scrollTo === 'function') el.scrollTo({ top: til, behavior: 'smooth' })
      else el.scrollTop = til
      nederstFor.current = false
      // Hoppet til de uleste har skillet «Nye meldinger» å se etter; et sitat fremhever originalen.
      if (!hopp.overst) setUthevet(hopp.nr)
      setHopp(null)
      maal.focus({ preventScroll: true })
      return
    }
    if (henterEldre) return
    const eldste = el.querySelector<HTMLElement>('[data-nr]')?.dataset.nr
    if (!flereEldre || (eldste !== undefined && Number(eldste) <= hopp.nr) || hoppsider.current >= HOPP_SIDER) setHopp(null)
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

  const tilDeNyeste = useCallback(() => {
    rullTilBunns(true)
    nederstFor.current = true
    setNederst(true)
  }, [rullTilBunns])

  const vedSending = useCallback(() => {
    tilBunns.current = true
  }, [])

  return { logg, nederst, uthevet, paaRulling, hentEldre, hoppTil, tilDeNyeste, vedSending }
}
