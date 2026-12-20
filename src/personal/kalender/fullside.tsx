/**
 * Fullsidevisningen av kalenderen (#902, felles kontrakt #897 §3): ikke
 * nettleserens fullskjerm, men den samme kalenderen (`Kalender`, samme
 * montering og tilstand) lagt over hele nettleservinduet eller PWA-en, uten
 * toppmenyen, fanene og sidens marger.
 *
 * - Kalenderens rot får `data-fullside` og dekker vinduet (`kalender.css`);
 *   resten av appen er `inert` imens, så tastatur og skjermlesere bare når
 *   kalenderen, og siden bak ruller ikke.
 * - Øverst står en tynn list (`Fullsidelist`) med det man bruker hele tiden:
 *   Forrige/Neste, I dag og tittelen, Angre/Gjør om, visningsvelgeren og
 *   «Avslutt» i hjørnet. Filtrene, Helg, «Velg flere», gjentakelsene,
 *   radhøyden og tidslinjens hurtignavigasjon står i en skuff under listen,
 *   som åpnes med pekeren over «Filtre og valg», et klikk eller trykk, eller
 *   tastaturet. Skuffen legger seg over kalenderen og flytter ingenting.
 * - Escape lukker skuffen først (lagstakken), og ellers fullsidevisningen
 *   (`useKalenderEscape('fullside')`, etter drag, lag og flervalg). F slår
 *   den av og på.
 * - Uke og tidslinje fyller høyden med radene (`tilpass`, per visning, huskes på enheten)
 *   til radhøyden justeres for hånd: ved å dra i navnekolonnen, eller med
 *   tastaturet i det skjulte håndtaket nederst (`tidslinjeskala.tsx`), og aldri lavere enn at tabellen
 *   fyller høyden (#910). «Tilpass radhøyden» i skuffen slår det på igjen.
 * - Dag og måned står i full høyde og ruller i flaten (`kalender.css`, #910).
 * - På smale flater bruker også den vanlige visningen listen og skuffen
 *   (`data-i-siden`, #1111), så kalenderen synes uten rulling på en telefon: filtrene,
 *   Angre og Gjør om og visningens egne valg (dagens gruppering og sortering,
 *   tidslinjens hurtignavigasjon) står i skuffen, og knappen ytterst slår på
 *   fullsidevisningen i stedet for å avslutte den.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useHusket } from '../husk'
import { useEscapelag } from '../../hooks/lagstakk'
import { useRestenInert } from '../../hooks/useRestenInert'
import { KIkon, KIkonknapp, useSmal } from './deler'
import { useKalenderEscape } from './escape'

export interface Fullside {
  aktiv: boolean
  /** Radene i uke og tidslinje fyller høyden (standard), til radhøyden justeres for hånd. */
  tilpass: boolean
  settTilpass: (ja: boolean) => void
  /**
   * Plassen i skuffen der visningen setter sine egne valg: tidslinjens hurtignavigasjon, og på smale flater dagens
   * gruppering og sortering. `null` når listen med skuffen ikke vises (vanlig visning på brede flater).
   */
  hurtigplass: HTMLElement | null
}

const AV: Fullside = { aktiv: false, tilpass: false, settTilpass: () => {}, hurtigplass: null }

export const FullsideKontekst = createContext<Fullside>(AV)

/** Fullsidevisningen kalenderen står i, eller at den ikke er på. */
export const useFullside = (): Fullside => useContext(FullsideKontekst)

/** Hvor enheten husker om radene fyller høyden (en visningsinnstilling, ingen personalopplysning). */
const TILPASS = 'personal.kalender.fullside.tilpass'

function lesTilpass(visning: string): boolean {
  try {
    return localStorage.getItem(`${TILPASS}.${visning}`) !== 'nei'
  } catch {
    return true
  }
}

const GrenseKontekst = createContext<RefObject<HTMLElement | null> | null>(null)

/**
 * Det som hører til kalenderen i fullsidevisningen: `.kalender` og vinduene kalenderens leverandører tegner ved siden
 * av den. Alt utenfor blir inert mens fullsidevisningen er på. Elementet gir ingen boks (`display: contents`).
 */
export function Kalendergrense({ children }: { children: ReactNode }) {
  const grense = useRef<HTMLDivElement>(null)
  return (
    <GrenseKontekst.Provider value={grense}>
      <div className="kalendergrense" ref={grense}>
        {children}
      </div>
    </GrenseKontekst.Provider>
  )
}

/**
 * Fullsidevisningen for kalenderen i fagmiljøet: om den er på (husket i fanen, `husk.ts`), om radene fyller høyden,
 * og plassen til hurtignavigasjonen. Mens den er på, er resten av appen inert, og Escape slår den av når ingenting
 * annet har tasten.
 */
export function useFullsidevisning(fagmiljo: string, visning: string, rot: RefObject<HTMLElement | null>) {
  const [aktiv, settAktiv] = useHusket<boolean>(`personal.kalender.${fagmiljo}.fullside`, false)
  // På smale flater står listen med skuffen også i den vanlige visningen (#1111).
  const medList = useSmal() || aktiv
  // Per visning: en høyde valgt for hånd i uka lar tidslinjen fortsatt fylle høyden.
  const [valgt, settValgt] = useState<Record<string, boolean>>({})
  const tilpass = valgt[visning] ?? lesTilpass(visning)
  const [hurtigplass, settHurtigplass] = useState<HTMLElement | null>(null)
  const settTilpass = useCallback(
    (ja: boolean) => {
      settValgt((v) => ({ ...v, [visning]: ja }))
      try {
        localStorage.setItem(`${TILPASS}.${visning}`, ja ? 'ja' : 'nei')
      } catch {
        // Privat nettlesermodus e.l.: valget gjelder for økten.
      }
    },
    [visning],
  )
  // Grensen er hele kalendersiden når den finnes, så vinduene leverandørene tegner ved siden av `.kalender`
  // (ny aktivitet, konsekvensdialogen, omfangsvalget) ikke blir inerte.
  useRestenInert(useContext(GrenseKontekst) ?? rot, aktiv)
  useKalenderEscape('fullside', aktiv, () => settAktiv(false))
  // Samme objekt til noe i det endres: visningene leser det, og skal ikke tegnes på nytt for hver tegning av kalenderen (#1112).
  const plass = medList ? hurtigplass : null
  const verdi = useMemo((): Fullside => ({ aktiv, tilpass, settTilpass, hurtigplass: plass }), [aktiv, tilpass, settTilpass, plass])
  return { verdi, medList, settAktiv, settHurtigplass }
}

/** Knappen som slår på fullsidevisningen, i den vanlige verktøylinjen. */
export function Fullsideknapp({ onClick }: { onClick: () => void }) {
  return <KIkonknapp ikon="fullside" etikett="Fullsidevisning (F)" aria-keyshortcuts="F" onClick={onClick} data-fullsideknapp="" />
}

/** Så lenge pekeren står over «Filtre og valg» før skuffen åpnes, og så lenge den holdes åpen etter at pekeren gikk. */
const AAPNE_MS = 120
const LUKKE_MS = 320

/** Hva som åpnet skuffen: pekeren over knappen (lukkes når den går) eller et klikk, trykk eller tastaturet (står). */
type Skuffmodus = 'peker' | 'fast'

/** Elementer utenfor skuffen som hører til den: boblene og forklaringene den åpner, og dialogvinduene. */
const HORER_TIL = '.boble, .khint, dialog, .ark-slor'

/**
 * Listen øverst i fullsidevisningen, og i den vanlige visningen på smale flater (`data-i-siden`). `nav` står til venstre,
 * `angre` og `visning` til høyre, «Filtre og valg» åpner `valg` i skuffen, og ytterst står «Avslutt» (`onAvslutt`)
 * eller knappen som slår på fullsidevisningen (`onFullside`). På smale flater står Angre og Gjør om i skuffen, så
 * listen holder seg lav. `antall` er antallet filtre som er på, så de synes også med skuffen lukket.
 */
export function Fullsidelist({
  nav,
  angre,
  visning,
  valg,
  antall,
  radhoyde,
  onAvslutt,
  onFullside,
  onHurtigplass,
  lukkVed,
}: {
  nav: ReactNode
  angre: ReactNode
  visning: ReactNode
  valg: ReactNode
  antall: number
  /** Visningen har rader som kan fylle høyden (uke og tidslinje). */
  radhoyde: boolean
  /** Fullsidevisningen er på, og knappen ytterst avslutter den. */
  onAvslutt?: (() => void) | undefined
  /** Listen står i siden (smal flate, #1111), og knappen ytterst slår på fullsidevisningen. */
  onFullside?: (() => void) | undefined
  onHurtigplass: (el: HTMLElement | null) => void
  /** Skuffen lukkes når verdien endres: et valg i den som trenger kalenderen under (som «Velg flere»). */
  lukkVed?: unknown
}) {
  const { tilpass, settTilpass } = useFullside()
  const smal = useSmal()
  const [apen, settApen] = useState<Skuffmodus | null>(null)
  const knapp = useRef<HTMLButtonElement>(null)
  const omrade = useRef<HTMLDivElement>(null)
  const skuff = useRef<HTMLDivElement>(null)
  const tidtaker = useRef(0)
  const skuffId = useId()
  const stopp = () => window.clearTimeout(tidtaker.current)
  useEffect(() => stopp, [])

  const lukk = useCallback((fokus?: boolean) => {
    stopp()
    settApen(null)
    if (fokus) knapp.current?.focus({ preventScroll: true })
  }, [])
  useEscapelag(apen !== null, () => lukk(true), omrade)
  useEffect(() => lukk(), [lukkVed, lukk])
  // Den lukkede skuffen kan ikke nås med tastaturet (React 18 kjenner ikke `inert` som egenskap).
  useEffect(() => {
    skuff.current?.toggleAttribute('inert', !apen)
  }, [apen])

  // Et trykk utenfor listen og skuffen (og det de har åpnet) lukker skuffen.
  useEffect(() => {
    if (!apen) return
    const ned = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof Element) || omrade.current?.contains(t) || t.closest(HORER_TIL)) return
      lukk()
    }
    document.addEventListener('pointerdown', ned, true)
    return () => document.removeEventListener('pointerdown', ned, true)
  }, [apen, lukk])

  /** Pekeren kom inn over knappen eller skuffen: åpne etter et øyeblikk, og la den stå. */
  const inn = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    stopp()
    if (!apen) tidtaker.current = window.setTimeout(() => settApen((m) => m ?? 'peker'), AAPNE_MS)
  }
  /** Pekeren gikk: en skuff pekeren åpnet, lukkes etter et øyeblikk; ellers står den. */
  const ut = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    stopp()
    tidtaker.current = window.setTimeout(() => settApen((m) => (m === 'peker' ? null : m)), apen ? LUKKE_MS : 0)
  }

  return (
    <div className="fullside__list" data-i-siden={onAvslutt ? undefined : ''} ref={omrade}>
      <div className="fullside__rad">
        {nav}
        <div className="fullside__hoyre">
          {smal ? null : angre}
          {visning}
          <button
            ref={knapp}
            type="button"
            className="fullside__valgknapp"
            aria-expanded={apen !== null}
            aria-controls={skuffId}
            onPointerEnter={inn}
            onPointerLeave={ut}
            onClick={() => (stopp(), settApen((m) => (m === 'fast' ? null : 'fast')))}
          >
            <KIkon navn="filter" storrelse="ui" />
            <span className="fullside__valgtekst">Filtre og valg</span>
            {antall ? (
              <span className="fullside__antall" aria-label={`${antall} på`}>
                {antall}
              </span>
            ) : null}
            <KIkon navn="chev" storrelse="ui" />
          </button>
          {onAvslutt ? (
            <button type="button" className="fullside__avslutt" onClick={onAvslutt} aria-label="Avslutt fullsidevisning" aria-keyshortcuts="Escape F" data-hint="Avslutt fullsidevisning (Esc)">
              <KIkon navn="avsluttFullside" storrelse="ui" />
              <span className="fullside__avslutttekst">Avslutt</span>
            </button>
          ) : onFullside ? (
            <Fullsideknapp onClick={onFullside} />
          ) : null}
        </div>
      </div>
      <div
        id={skuffId}
        ref={skuff}
        className="fullside__skuff"
        role="group"
        aria-label="Filtre og valg"
        data-apen={apen ? '' : undefined}
        onPointerEnter={inn}
        onPointerLeave={ut}
        // Et klikk i skuffen (et filter, en meny) holder den åpen til den lukkes uttrykkelig.
        onPointerDown={() => (stopp(), settApen('fast'))}
        onFocus={() => (stopp(), settApen((m) => m ?? 'fast'))}
      >
        <div className="fullside__valg">
          {smal ? angre : null}
          {valg}
          {radhoyde && onAvslutt ? (
            <button
              type="button"
              className="filterpille"
              aria-pressed={tilpass}
              onClick={() => settTilpass(!tilpass)}
              data-hint={tilpass ? 'Radene fyller høyden. Dra sidelengs i navnekolonnen for å justere selv.' : 'La radene fylle høyden igjen'}
            >
              <KIkon navn="radhoyde" /> Tilpass radhøyden
            </button>
          ) : null}
        </div>
        <div className="fullside__hurtig" ref={onHurtigplass} />
      </div>
    </div>
  )
}
