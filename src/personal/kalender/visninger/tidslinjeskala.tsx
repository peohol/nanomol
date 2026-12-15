/**
 * Visningsområdet i tidslinjen (#859): radhøyden og kolonnebredden, som
 * faktorer av standardstørrelsen (`--kal-tidslinje-celle`). Faktorene står som
 * `--tidslinje-hoyde` og `--tidslinje-bredde` på rammen, og CSS regner ut
 * `--kal-tidslinje-rad` (radene for aktiviteter og medarbeidere) og
 * `--kal-tidslinje-kol` (dagene) av dem (`visninger.css`). Tidsradene øverst
 * beholder høyden og står fast når rutenettet ruller loddrett.
 *
 * - Høyden endres ved å dra sidelengs i navnekolonnen (`useNavnezoom`): mot
 *   høyre høyere, mot venstre lavere, fra standardhøyden til tre ganger den
 *   (#943). Håndtaket under rammen (`Radhoydehandtak`, felles `Kanthandtak`)
 *   synes ikke og står bare for tastaturet.
 * - Bredden zoomes, og tidslinjen panoreres, ved å dra i tidsradene
 *   (`useZoomOgPanorering`), som i et videoredigeringsprogram: sidelengs
 *   flytter tidslinjen (den følger pekeren), ned zoomer inn (bredere kolonner) og
 *   opp zoomer ut. Dagen under pekeren blir stående under pekeren.
 * - Begge zoomene går mot den minste størrelsen der det er lite plass til
 *   pekeren (opp mot vinduets topp, mot venstre fra navnekolonnen): så raskt
 *   at den minste nås ved vinduets kant (`dragfaktor`).
 *
 * Begge huskes på enheten (`localStorage`), ikke på kontoen. Mens det dras,
 * settes faktoren rett på rammen, så det store rutenettet ikke tegnes på nytt
 * for hver bevegelse; React får den ferdige verdien når draget slippes.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Kanthandtak, maalLengde } from '../../../components/Kanthandtak'
import { meldPaaEscape } from '../escape'
import { loddrettRulleflate, panorererNa } from '../panorering'
import { malPiller } from './celler'

/** En faktor som kan justeres, og hvor den huskes på enheten. */
export interface Skala {
  lagring: string
  /** CSS-variabelen på rammen. */
  variabel: `--${string}`
  minst: number
  mest: number
}

export const RADHOYDE: Skala = { lagring: 'personal.kalender.tidslinje.radhoyde', variabel: '--tidslinje-hoyde', minst: 1, mest: 3 }
export const KOLONNEBREDDE: Skala = { lagring: 'personal.kalender.tidslinje.kolonnebredde', variabel: '--tidslinje-bredde', minst: 1, mest: 6 }
/**
 * Radhøyden i fullsidevisningen (#902), huskes for seg: radene fyller der høyden når det er plass (ofte over tre
 * ganger standardhøyden), så en hånd som tar tak der, må kunne fortsette derfra.
 */
export const RADHOYDE_FULLSIDE: Skala = { ...RADHOYDE, lagring: 'personal.kalender.fullside.radhoyde', mest: 8 }
/** Radhøyden i uka i fullsidevisningen (#902): faktoren av cellens standardhøyde (`--kal-celle-hoyde`). */
export const UKEHOYDE: Skala = { lagring: 'personal.kalender.fullside.ukehoyde', variabel: '--uke-hoyde', minst: 1, mest: 5 }

/** Faktoren innenfor grensene, med to desimaler; ugyldig gir den minste. */
export const klemSkala = (s: Skala, verdi: number): number =>
  Number.isFinite(verdi) ? Math.round(Math.min(s.mest, Math.max(s.minst, verdi)) * 100) / 100 : s.minst

/** Det enheten husker, eller den minste faktoren (standardstørrelsen). */
export function lesSkala(s: Skala): number {
  try {
    const lagret = localStorage.getItem(s.lagring)
    return lagret === null ? s.minst : klemSkala(s, Number(lagret))
  } catch {
    return s.minst
  }
}

/** Faktoren og en funksjon som setter og husker den. */
export function useSkala(s: Skala) {
  const [verdi, setVerdi] = useState(() => lesSkala(s))
  const lagre = useCallback(
    (ny: number) => {
      const k = klemSkala(s, ny)
      setVerdi(k)
      try {
        localStorage.setItem(s.lagring, String(k))
      } catch {
        // Privat nettlesermodus e.l.: valget gjelder for økten.
      }
    },
    [s],
  )
  return [verdi, lagre] as const
}

/** Faktorene som stil på rammen. */
export const skalastil = (...par: [Skala, number][]): CSSProperties => Object.fromEntries(par.map(([s, v]) => [s.variabel, String(v)]))

/** Setter faktoren rett på rammen, uten å tegne rutenettet på nytt. */
export const settPaaRamme = (ramme: HTMLElement, s: Skala, verdi: number) => ramme.style.setProperty(s.variabel, String(verdi))

/**
 * En valgt høyde som er så lite over fyllhøyden (andelen), fyller høyden i stedet: forskjellen synes ikke på radene, men
 * ville gitt et loddrett rullefelt som nesten ikke ruller (#965), for eksempel når vinduet er blitt litt lavere siden
 * høyden ble valgt.
 */
const NAER_FYLL = 0.02

/**
 * Den minste faktoren radene i rammen kan få for hånd nå: i fullsidevisningen faktoren som fyller høyden
 * (`data-fyll`, `useTilpassetHoyde`), så tabellen aldri blir lavere enn visningsområdet (#910); ellers skalaens.
 */
export const minsteFaktor = (r: HTMLElement | null, s: Skala): number => Math.max(s.minst, Number(r?.dataset.fyll) || 0)

/**
 * Høyden som lagres etter et drag (navnekolonnen eller håndtaket): ned til den minste (eller nesten, `NAER_FYLL`) lagres
 * skalaens minste, så radene i fullsidevisningen fortsatt fyller høyden når vinduet blir lavere eller radene flere,
 * i stedet for å gi et rullefelt (#965).
 */
export const tilLagring = (r: HTMLElement | null, s: Skala, ny: number): number => (ny <= minsteFaktor(r, s) * (1 + NAER_FYLL) ? s.minst : ny)

// --- Høyden ------------------------------------------------------------------------------------

/**
 * Hvor mange standardrader et drag over høydens hele spenn tilsvarer, høyst.
 * Med få rader følger rutenettets bunn pekeren; med mange går det raskere,
 * så hele spennet nås med et kort drag.
 */
const DRAGRADER = 8

/**
 * Håndtaket under rammen som gjør radene høyere eller lavere, med tastaturet: det synes ikke og tar ingen plass, og
 * kommer fram over bunnen av rutenettet når det får fokus (#915, #943). Med pekeren endres høyden i navnekolonnen
 * (`useNavnezoom`). Lengden
 * håndtaket arbeider med, er faktoren ganger pikslene ett steg i faktoren
 * tilsvarer (`per`). `skala` og `basis` (standardhøyden i CSS) er tidslinjens
 * med mindre annet er gitt (uka i fullsidevisningen, #902).
 */
export function Radhoydehandtak({
  ramme,
  verdi,
  lagre,
  skala = RADHOYDE,
  basis = 'var(--kal-tidslinje-celle)',
  etikett = 'Radhøyde i tidslinjen',
}: {
  ramme: RefObject<HTMLElement | null>
  verdi: number
  lagre: (ny: number) => void
  skala?: Skala
  basis?: string
  etikett?: string
}) {
  // Pikslene én hel faktor tilsvarer, sist målt; brukes underveis i draget.
  const per = useRef(1)
  const gjeldende = useRef(verdi)
  gjeldende.current = verdi
  return (
    <Kanthandtak
      etikett={etikett}
      kant="bunn"
      verditekst={(lengde) => `${Math.round((lengde / per.current) * 100)} prosent`}
      maal={() => {
        const r = ramme.current
        const rader = r?.querySelectorAll('tbody tr').length ?? 0
        const rad = r ? maalLengde(r, basis, 'hoyde') : 0
        per.current = Math.max(1, rad * Math.min(DRAGRADER, Math.max(1, rader)))
        // Fyller radene høyden (fullsidevisningen), begynner håndtaket der de står, og går ikke lavere.
        const bunn = minsteFaktor(r, skala)
        const mest = Math.max(skala.mest, bunn)
        const naa = Math.min(mest, Math.max(bunn, r ? Number(r.style.getPropertyValue(skala.variabel)) || gjeldende.current : gjeldende.current))
        return { lengde: naa * per.current, minst: bunn * per.current, mest: mest * per.current }
      }}
      onEndre={(lengde) => ramme.current && settPaaRamme(ramme.current, skala, Math.max(minsteFaktor(ramme.current, skala), klemSkala(skala, lengde / per.current)))}
      onFerdig={(lengde) => lagre(tilLagring(ramme.current, skala, lengde / per.current))}
    />
  )
}

// --- Zoom og panorering ----------------------------------------------------------------------------

/** Pikslene loddrett som zoomer med faktoren e (ned: inn, opp: ut). */
export const ZOOMLENGDE = 150
/** Så langt pekeren må flytte seg før et trykk blir et drag og ikke et klikk. */
const DRAGTERSKEL = 4
/** Så langt fra vinduets kant den minste faktoren nås (`dragfaktor`), så den nås også når kanten er vanskelig å treffe. */
const KANTMARG = 8

/**
 * Faktoren etter et drag på `d` px fra `start`: e ganger større for hver `lengde` px i den ene retningen (positiv `d`).
 * Den andre veien har pekeren ofte lite plass (`rom`, px til vinduets kant): der går det minst like raskt, og så raskt
 * at `minst` nås ved kanten, så det aldri trengs flere drag for å komme helt ned (#943). Uten `rom` er begge veier like.
 */
export function dragfaktor(start: number, d: number, lengde: number, rom = Infinity, minst = 0): number {
  if (d >= 0) return start * Math.exp(d / lengde)
  const helt = minst > 0 && start > minst ? Math.log(start / minst) / Math.max(1, rom) : 0
  return start * Math.exp(d * Math.max(1 / lengde, helt))
}

/** Plassen pekeren har mot vinduets kant fra `fra` (px fra kanten), før den minste faktoren skal være nådd. */
export const romTilKant = (fra: number): number => Math.max(1, fra - KANTMARG)

/** Kolonnebredden etter et loddrett drag på `dy` px fra `start`, med `rom` px over pekeren da draget begynte. */
export const zoomet = (start: number, dy: number, rom?: number): number => klemSkala(KOLONNEBREDDE, dragfaktor(start, dy, ZOOMLENGDE, rom, KOLONNEBREDDE.minst))

/**
 * Hvor langt rammen skal være rullet for at punktet `andel` inn i dagen
 * pekeren tok tak i, står under pekeren `x` px fra rammens venstre kant.
 * Dagen begynner `venstre` px inn i innholdet og er `bredde` px bred, målt
 * etter at den nye bredden er lagt ut. Ved kanten av det som er tegnet, stanser
 * rullingen (nettleseren holder den innenfor), og dagen glir fra pekeren.
 */
export const rullFor = (venstre: number, bredde: number, andel: number, x: number): number => Math.max(0, venstre + andel * bredde - x)

/** Dagen (overskriften med `data-dato-hode`) som står under `x`, eller den nærmeste, og hvor langt inn i den `x` er (0–1). */
export function dagUnder(r: HTMLElement, x: number): { dag: HTMLElement; andel: number } | null {
  let best: { dag: HTMLElement; andel: number; avstand: number } | null = null
  for (const dag of r.querySelectorAll<HTMLElement>('[data-dato-hode]')) {
    const { left, width } = dag.getBoundingClientRect()
    const andel = width > 0 ? (x - left) / width : 0
    const avstand = andel < 0 ? -andel : andel > 1 ? andel - 1 : 0
    if (!best || avstand < best.avstand) best = { dag, andel: Math.min(1, Math.max(0, andel)), avstand }
    if (!avstand) break
  }
  return best && { dag: best.dag, andel: best.andel }
}

interface Zoomdrag {
  id: number
  x0: number
  y0: number
  start: number
  /** Rullingen da draget begynte, som Escape går tilbake til. */
  rull: number
  aktiv: boolean
  /** Dagen under pekeren da draget begynte, og hvor langt inn i den pekeren sto (0–1). */
  anker: HTMLElement | null
  andel: number
  x: number
  y: number
  bilde: number
}

/**
 * Dra i tidsradene (`hode`, uten hjørnet over navnene) for å panorere og
 * zoome tidslinjen i `ramme`. Et kort trykk uten bevegelse er fortsatt et klikk på
 * måneden, uka eller dagen; etter et drag svelges klikket.
 */
export function useZoomOgPanorering(ramme: RefObject<HTMLElement | null>, hode: RefObject<HTMLElement | null>, verdi: number, lagre: (ny: number) => void) {
  const gjeldende = useRef(verdi)
  gjeldende.current = verdi
  const lagreRef = useRef(lagre)
  lagreRef.current = lagre

  useEffect(() => {
    const h = hode.current
    if (!h) return
    let drag: Zoomdrag | null = null
    let avmeld: (() => void) | undefined

    /**
     * Setter bredden og rullingen draget `d` gir nå. Pillene måles først, så
     * gamle bredder på dem ikke flytter noe, og dagen pekeren tok tak i,
     * måles der den faktisk står etter den nye bredden; så rulles den inn
     * under pekeren, og den synlige delen av pillene måles.
     */
    const tegn = (d: Zoomdrag) => {
      const r = ramme.current
      d.bilde = 0
      if (!r || !d.anker?.isConnected) return
      settPaaRamme(r, KOLONNEBREDDE, zoomet(d.start, d.y - d.y0, romTilKant(d.y0)))
      malPiller(r)
      const rr = r.getBoundingClientRect()
      const a = d.anker.getBoundingClientRect()
      r.scrollLeft = rullFor(a.left - rr.left + r.scrollLeft, a.width, d.andel, d.x - rr.left)
      malPiller(r)
    }

    const flytt = (e: PointerEvent) => {
      const r = ramme.current
      if (!drag || e.pointerId !== drag.id || !r) return
      drag.x = e.clientX
      drag.y = e.clientY
      if (!drag.aktiv) {
        if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < DRAGTERSKEL) return
        drag.aktiv = true
        const under = dagUnder(r, drag.x0)
        drag.anker = under?.dag ?? null
        drag.andel = under?.andel ?? 0
        r.dataset.zoomer = ''
      }
      e.preventDefault()
      const d = drag
      if (!d.bilde) d.bilde = requestAnimationFrame(() => tegn(d))
    }

    /** Draget er over: lytterne tas bort, og rammen er ikke lenger merket som zoomet. Gir draget, om det hadde begynt. */
    const avslutt = (): Zoomdrag | null => {
      const d = drag
      drag = null
      avmeld?.()
      avmeld = undefined
      window.removeEventListener('pointermove', flytt)
      window.removeEventListener('pointerup', slutt)
      window.removeEventListener('pointercancel', slutt)
      if (!d) return null
      if (d.bilde) cancelAnimationFrame(d.bilde)
      if (d.aktiv) delete ramme.current?.dataset.zoomer
      return d.aktiv ? d : null
    }
    /** Escape eller et avbrutt trykk: bredden og rullingen fra før draget, og ingenting lagres. */
    const tilbake = (d: Zoomdrag) => {
      const r = ramme.current
      if (!r) return
      settPaaRamme(r, KOLONNEBREDDE, d.start)
      malPiller(r)
      r.scrollLeft = d.rull
    }

    const slutt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const d = avslutt()
      if (!d) return
      const r = ramme.current
      if (e.type === 'pointercancel') {
        tilbake(d)
        return
      }
      if (!r) return
      tegn(d)
      lagreRef.current(zoomet(d.start, d.y - d.y0, romTilKant(d.y0)))
      // Klikket som følger et drag, skal ikke åpne måneden, uka eller dagen.
      svelgKlikk()
    }

    const ned = (e: PointerEvent) => {
      // Med håndverktøyet (mellomrom holdt, #899) panorerer trykket bare, uten zoom.
      if (drag || e.button !== 0 || panorererNa() || (e.target instanceof Element && e.target.closest('.rutenett__hjorne'))) return
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, start: gjeldende.current, rull: ramme.current?.scrollLeft ?? 0, aktiv: false, anker: null, andel: 0, bilde: 0 }
      window.addEventListener('pointermove', flytt)
      window.addEventListener('pointerup', slutt)
      window.addEventListener('pointercancel', slutt)
      // Escape avbryter et zoom- eller panoreringsdrag før alt annet (`escape.ts`, nivået `drag`); et trykk som
      // ennå ikke er et drag, avbrytes ikke (det er et klikk).
      avmeld = meldPaaEscape('drag', () => {
        if (!drag?.aktiv) return false
        const id = drag.id
        const d = avslutt()
        if (d) tilbake(d)
        // Klikket når knappen slippes etterpå, skal heller ikke åpne noe.
        const opp = (k: PointerEvent) => {
          if (k.pointerId !== id) return
          window.removeEventListener('pointerup', opp, true)
          svelgKlikk()
        }
        window.addEventListener('pointerup', opp, true)
      })
    }

    h.addEventListener('pointerdown', ned)
    return () => {
      h.removeEventListener('pointerdown', ned)
      avslutt()
    }
  }, [ramme, hode])
}

// --- Radene fyller høyden (fullsidevisningen, #902) -----------------------------------------------

/** Så mange ganger høyden prøves før tilpasningen stanser (sekantmetoden treffer som regel på andre forsøk). */
const FORSOK = 5

/**
 * Faktoren som gjør tabellen i `r` nøyaktig så høy som rammen har plass til (uten rullefeltet nederst): overskriftene,
 * aktivitetsraden og andre rader som ikke vokser, regnes med av seg selv, fordi tabellens høyde måles for to faktorer
 * og den rette regnes ut av forskjellen. Aldri under den minste faktoren; der ruller rammen loddrett.
 */
export function fyllFaktor(r: HTMLElement, s: Skala, start: number): number {
  const tabell = r.querySelector('table')
  if (!tabell) return start
  const mal = r.clientHeight
  const hoyde = (f: number) => (settPaaRamme(r, s, f), tabell.getBoundingClientRect().height)
  let f = Math.max(s.minst, start)
  let h = hoyde(f)
  let helning = 0
  for (let i = 0; i < FORSOK && Math.abs(h - mal) > 0.5; i++) {
    helning = hoyde(f + 1) - h
    // Radene vokser ikke med faktoren (innholdet bestemmer høyden): ingenting å fylle med.
    if (helning <= 0) break
    // Litt under målet, så avrundingen av radene aldri gir et loddrett rullefelt for en brøkdel av et punkt.
    const ny = Math.max(s.minst, f + (mal - 0.5 - h) / helning)
    h = hoyde(ny)
    if (ny === f) break
    f = ny
    if (f === s.minst && h >= mal) break
  }
  // Står tabellen fortsatt over målet (radene rundes av hver for seg, i noen nettlesere til hele punkter), gjøres radene
  // litt lavere til den får plass, så det aldri står et rullefelt uten noe å rulle til (#965).
  for (let i = 0; i < FORSOK && h > mal && f > s.minst && helning > 0; i++) {
    f = Math.max(s.minst, f - (h - mal + 0.5) / helning)
    h = hoyde(f)
  }
  // Avrundet ned, så faktoren aldri blir større enn den som ble målt.
  f = Math.max(s.minst, Math.floor(f * 1e4) / 1e4)
  settPaaRamme(r, s, f)
  return f
}

/**
 * Mens `aktiv` (fullsidevisningen) er radene i rammen aldri lavere enn at tabellen fyller høyden, så det aldri blir luft
 * under den (#910). Uten `valgt` fyller de høyden nøyaktig; en høyde `valgt` for hånd står, men aldri under fyllhøyden,
 * og fyller høyden når den bare er en brøkdel over (`NAER_FYLL`). Regnes på nytt når rammen eller `valgt` endres, og når
 * tabellen blir høyere eller lavere av noe annet enn tilpasningen: rader som kommer og går, innhold som kommer etter
 * hvert (aktiviteter, skrift), eller en ny tabell (vinduet i tidslinjen). Ellers ville et loddrett rullefelt stått uten
 * noe å rulle til (#965). Fyllhøyden står på rammen (`data-fyll`) som den minste høyden håndtaket og navnekolonnen kan
 * gi (`minsteFaktor`). Når tilpasningen slutter, settes `gjenopprett` tilbake (eller faktoren fjernes, med `null`).
 */
export function useTilpassetHoyde(ramme: RefObject<HTMLElement | null>, s: Skala, aktiv: boolean, valgt: number | null, gjenopprett: number | null) {
  const tilbake = useRef(gjenopprett)
  tilbake.current = gjenopprett
  const valgtNa = useRef(valgt)
  valgtNa.current = valgt
  const tilpassNa = useRef<() => void>(() => {})
  useEffect(() => {
    const r = ramme.current
    if (!r || !aktiv) return
    let bilde = 0
    let fyll = s.minst
    // Tabellen som følges, og høyden og faktoren tilpasningen sist ga den.
    let tabell: HTMLTableElement | null = null
    let tilpasset = { hoyde: -1, faktor: '' }
    const tilpass = () => {
      bilde = 0
      // Ikke mens radhøyden eller zoomen dras: da bestemmer hånden (innenfor `minsteFaktor`). Når draget slipper, kommer
      // tilpasningen igjen (`endringer` under).
      if (r.dataset.navnezoom !== undefined || r.parentElement?.querySelector('.kanthandtak[data-drar]')) return
      // Målingen gjør radene lavere et øyeblikk; rullingen skal stå når en høyere valgt høyde settes tilbake.
      const topp = r.scrollTop
      fyll = fyllFaktor(r, s, fyll)
      r.dataset.fyll = String(fyll)
      const v = valgtNa.current
      const valgtHoyere = v !== null && v > fyll * (1 + NAER_FYLL)
      if (valgtHoyere) {
        settPaaRamme(r, s, v)
        r.scrollTop = topp
      }
      // Tabellen er nettopp målt (`fyllFaktor`, rullingen over): målingen flytter bare fram utregningen bildet ellers gjør.
      tilpasset = { hoyde: tabell?.getBoundingClientRect().height ?? -1, faktor: r.style.getPropertyValue(s.variabel) }
      // Får tabellen plass, er det ingenting å rulle til loddrett: uten rullefelt (`data-fylt`, kalender.css). Ellers
      // (en høyere valgt høyde, eller radene i minste høyde i et lavt vindu) ruller rammen.
      if (!valgtHoyere && tilpasset.hoyde <= r.clientHeight + 1) r.dataset.fylt = ''
      else delete r.dataset.fylt
    }
    const planlegg = () => {
      if (!bilde) bilde = requestAnimationFrame(tilpass)
    }
    // Rammen: alltid. Tabellen: bare når innholdet endret høyden (rader som kommer og går, aktiviteter, skrift), ikke
    // tilpasningen selv (da ville de gå i ring) eller hånden (faktoren er en annen; den nye høyden lagres og tilpasses).
    const storrelse =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver((endret) => {
            const innhold = (e: ResizeObserverEntry) =>
              r.style.getPropertyValue(s.variabel) === tilpasset.faktor && Math.abs((e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height) - tilpasset.hoyde) > 0.5
            if (endret.some((e) => e.target === r || innhold(e))) planlegg()
          })
        : null
    const folg = () => {
      const t = r.querySelector('table')
      if (t === tabell) return
      if (tabell) storrelse?.unobserve(tabell)
      tabell = t
      if (t) storrelse?.observe(t)
    }
    folg()
    tilpass()
    tilpassNa.current = tilpass
    storrelse?.observe(r)
    // En ny tabell (vinduet i tidslinjen), og et drag i navnekolonnen eller håndtaket som slipper.
    const endringer = new MutationObserver(() => (folg(), planlegg()))
    endringer.observe(r, { childList: true })
    if (r.parentElement) endringer.observe(r.parentElement, { subtree: true, attributeFilter: ['data-navnezoom', 'data-drar'] })
    return () => {
      tilpassNa.current = () => {}
      cancelAnimationFrame(bilde)
      storrelse?.disconnect()
      endringer.disconnect()
      delete r.dataset.fyll
      delete r.dataset.fylt
      if (tilbake.current === null) r.style.removeProperty(s.variabel)
      else settPaaRamme(r, s, tilbake.current)
    }
  }, [ramme, s, aktiv])
  // En ny valgt høyde (eller «Tilpass radhøyden»): med en gang, før skjermen tegnes, så den aldri står under fyllhøyden.
  useLayoutEffect(() => tilpassNa.current(), [valgt])
}

// --- Vertikal zoom og panorering i navnekolonnen (#902, i vanlig visning fra #943) ------------------------

/** Pikslene sidelengs som gjør radene e ganger høyere (høyre: høyere, venstre: lavere), som `ZOOMLENGDE` i tidsradene. */
export const RADZOOMLENGDE = 150

/**
 * Faktoren etter et drag på `dx` px sidelengs fra `start`, innenfor skalaen (eller opp til `start`, når radene fylte
 * mer), og aldri under `minst` (fyllhøyden i fullsidevisningen, `minsteFaktor`). Med `rom` (px til vinduets venstre
 * kant da draget begynte) nås den minste høyden senest ved kanten (`dragfaktor`).
 */
export const radzoomet = (s: Skala, start: number, dx: number, minst = s.minst, rom?: number): number => {
  const bunn = Math.max(s.minst, minst)
  const f = dragfaktor(start, dx, RADZOOMLENGDE, rom, bunn)
  // Avrundet, men aldri under bunnen (da ville det blitt luft under tabellen).
  return Math.max(bunn, Math.round(Math.min(Math.max(s.mest, start, minst), Math.max(bunn, f)) * 100) / 100)
}

/** Raden (`tr`) under `y` blant radene i `r`, eller den nærmeste, og hvor langt ned i den `y` er (0–1). */
export function radUnder(r: HTMLElement, y: number): { rad: HTMLElement; andel: number } | null {
  let best: { rad: HTMLElement; andel: number; avstand: number } | null = null
  for (const rad of r.querySelectorAll<HTMLElement>('tbody tr')) {
    const { top, height } = rad.getBoundingClientRect()
    const andel = height > 0 ? (y - top) / height : 0
    const avstand = andel < 0 ? -andel : andel > 1 ? andel - 1 : 0
    if (!best || avstand < best.avstand) best = { rad, andel: Math.min(1, Math.max(0, andel)), avstand }
    if (!avstand) break
  }
  return best && { rad: best.rad, andel: best.andel }
}

interface Raddrag {
  id: number
  x0: number
  y0: number
  start: number
  /** Den minste faktoren (`minsteFaktor`) da draget begynte. */
  bunn: number
  /** Det som ruller loddrett (`loddrettRulleflate`), og hvor langt det var rullet da draget begynte. */
  flate: HTMLElement
  topp: number
  aktiv: boolean
  /** Raden pekeren tok tak i, og hvor langt ned i den pekeren sto (0–1). */
  anker: HTMLElement | null
  andel: number
  x: number
  y: number
  bilde: number
  meldAv: (() => void) | null
}

/**
 * Dra i navnekolonnen (radoverskriftene i `tbody`) mens `aktiv`: opp og ned ruller loddrett (rammen i
 * fullsidevisningen, ellers siden; raden man tok tak i, følger pekeren), sidelengs gjør radene høyere (høyre) eller
 * lavere (venstre), og begge i samme bevegelse. Mot venstre er det lite plass, så den minste høyden nås senest ved
 * vinduets kant (`radzoomet` med `rom`, #943). Speilvendt av zoomen i tidsradene (`useZoomOgPanorering`). Et kort
 * trykk uten bevegelse er et vanlig klikk; klikket etter et drag svelges, så gesten aldri endrer noe i kalenderen.
 * Escape avbryter draget og setter radhøyden og rullingen tilbake. Med håndverktøyet (mellomrom, `panorererNa`) er
 * gesten av. Rammen har `data-navnegrep` mens gesten virker (pekeren og berøringen i CSS).
 */
export function useNavnezoom(ramme: RefObject<HTMLElement | null>, s: Skala, aktiv: boolean, lagre: (ny: number) => void) {
  const lagreRef = useRef(lagre)
  lagreRef.current = lagre

  useEffect(() => {
    const r = ramme.current
    if (!r || !aktiv) return
    let drag: Raddrag | null = null

    const faktor = (d: Raddrag) => radzoomet(s, d.start, d.x - d.x0, d.bunn, romTilKant(d.x0))

    /** Setter radhøyden draget gir nå, og ruller så raden man tok tak i, står under pekeren. */
    const tegn = (d: Raddrag) => {
      d.bilde = 0
      if (!d.anker?.isConnected) return
      settPaaRamme(r, s, faktor(d))
      const a = d.anker.getBoundingClientRect()
      d.flate.scrollTop = Math.max(0, d.flate.scrollTop + a.top + d.andel * a.height - d.y)
    }

    const rydd = (d: Raddrag) => {
      window.removeEventListener('pointermove', flytt)
      window.removeEventListener('pointerup', slutt)
      window.removeEventListener('pointercancel', slutt)
      if (d.bilde) cancelAnimationFrame(d.bilde)
      d.meldAv?.()
      delete r.dataset.navnezoom
      delete d.anker?.dataset.grepet
    }

    /** Tilbake til der draget begynte: radhøyden og rullingen. */
    const avbryt = (d: Raddrag) => {
      rydd(d)
      settPaaRamme(r, s, d.start)
      d.flate.scrollTop = d.topp
      svelgKlikk()
    }

    const flytt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      drag.x = e.clientX
      drag.y = e.clientY
      if (!drag.aktiv) {
        if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < DRAGTERSKEL) return
        drag.aktiv = true
        const under = radUnder(r, drag.y0)
        drag.anker = under?.rad ?? null
        drag.andel = under?.andel ?? 0
        r.dataset.navnezoom = ''
        if (drag.anker) drag.anker.dataset.grepet = ''
        const d = drag
        drag.meldAv = meldPaaEscape('drag', () => {
          if (drag !== d) return false
          drag = null
          avbryt(d)
        })
      }
      e.preventDefault()
      const d = drag
      if (!d.bilde) d.bilde = requestAnimationFrame(() => tegn(d))
    }

    const slutt = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const d = drag
      drag = null
      if (!d.aktiv) return rydd(d)
      if (e.type === 'pointercancel') return avbryt(d)
      tegn(d)
      rydd(d)
      lagreRef.current(tilLagring(r, s, faktor(d)))
      svelgKlikk()
    }

    const ned = (e: PointerEvent) => {
      if (drag || e.button !== 0 || panorererNa()) return
      const t = e.target instanceof Element ? e.target.closest('tbody th') : null
      if (!t || !r.contains(t)) return
      const start = Number(r.style.getPropertyValue(s.variabel)) || s.minst
      const flate = loddrettRulleflate(r)
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, start, bunn: minsteFaktor(r, s), flate, topp: flate.scrollTop, aktiv: false, anker: null, andel: 0, bilde: 0, meldAv: null }
      window.addEventListener('pointermove', flytt)
      window.addEventListener('pointerup', slutt)
      window.addEventListener('pointercancel', slutt)
    }

    r.addEventListener('pointerdown', ned)
    r.dataset.navnegrep = ''
    return () => {
      r.removeEventListener('pointerdown', ned)
      delete r.dataset.navnegrep
      if (drag) avbryt(drag)
      drag = null
    }
  }, [ramme, s, aktiv])
}

/** Klikket som følger et drag, skal ikke gjøre noe (åpne en profil, velge en celle). */
function svelgKlikk() {
  const svelg = (k: MouseEvent) => {
    k.stopPropagation()
    k.preventDefault()
  }
  window.addEventListener('click', svelg, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', svelg, { capture: true }), 0)
}
