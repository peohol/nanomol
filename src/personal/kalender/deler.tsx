/**
 * Små byggeklosser for kalenderen, felles for visningene, statusboblen og
 * flyttingen: ikonene, statusikonet, avataren, boblen ved en celle, «I dag»,
 * forklaringene (`data-hint`), meldingene med «Angre» og tastene for angre og
 * gjør om. Knappene, ikonknappene, trinnbryteren og bryteren er OUSFARs egne.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, type Knappevariant } from '../../components/Button'
import { EgetIkon, Ikon, type IkonProps } from '../../components/ikon/Ikon'
import type { Ikonnavn } from '../../components/ikon/register'
import { Ikonknapp, type IkonknappProps } from '../../components/Ikonknapp'
import type { Trinnvalg } from '../../components/Trinnbryter'
import { lagErApne, useEscapelag } from '../../hooks/lagstakk'
import { iSkrivefelt, lagOverSiden } from '../../hooks/useKeyboard'
import type { StatusDefinition } from '@delt/personal/types'
import { useDraForALukke } from './arkdra'
import { drar } from './drag'
import { KALENDERIKONER, STATUSTEGNING, type Kalenderikon } from './ikoner'
import { useKalender } from './Kalenderdata'
import { useKladd } from './Kladdlag'
import { fastHodeBunn } from './visninger/rammehode'
import { initialer, toneKlasse } from './visning'
import { useAvatarlenker } from '../../auth/avatarer'
import type { Profilbilde } from '../medarbeidere/modell'
import { useProfilbilde } from '../profilbilder'

// --- Ikonene -----------------------------------------------------------------------------

export type Kikonnavn = Kalenderikon | Ikonnavn

const erKalenderikon = (n: string): n is Kalenderikon => Object.hasOwn(KALENDERIKONER, n)

/** Et ikon fra kalenderens egne tegninger eller fra OUSFARs register. */
export function KIkon({ navn, ...rest }: Omit<IkonProps, 'navn'> & { navn: Kikonnavn }) {
  return erKalenderikon(navn) ? <EgetIkon navn={navn} definisjon={KALENDERIKONER[navn]} {...rest} /> : <Ikon navn={navn} {...rest} />
}

/** Tegningen for statusens ikonnøkkel i oppsettet. */
export const statusikon = (def: Pick<StatusDefinition, 'icon'>): Kikonnavn => STATUSTEGNING[def.icon] ?? 'fallback'

/** Statusens ikon i statusens tone (`--system-farge`). */
export function StatusIkon({ def, etikett }: { def: Pick<StatusDefinition, 'icon' | 'tone' | 'wish' | 'name'>; etikett?: boolean }) {
  return (
    <span className={`statusikon ${toneKlasse(def)}`}>
      <KIkon navn={statusikon(def)} etikett={etikett ? def.name : undefined} />
    </span>
  )
}

/** Et valg på trinnbryteren med et kalenderikon foran merket (kategoriene, målgruppen). */
export const ktrinn = <T,>(verdi: T, merke: string, ikon?: Kikonnavn): Trinnvalg<T> => ({
  verdi,
  merke,
  symbol: ikon ? <KIkon navn={ikon} storrelse="ui" /> : undefined,
})

/**
 * Tittelen og klokkeslettet til en status (#1051): klokkeslettet med klokkeikonet på en egen linje under tittelen,
 * begge i statusens farge (tonen står på et element rundt), som i dagsvisningen. Står der ingen av dem, står ingenting.
 */
export function Statustekst({ tittel, tid }: { tittel?: React.ReactNode; tid?: string | undefined }) {
  if (!tittel && !tid) return null
  return (
    <span className="statustekst">
      {tittel ? <span className="statustekst__tittel">{tittel}</span> : null}
      {tid ? (
        <span className="statustekst__tid">
          <KIkon navn="klokke" className="statustekst__klokke" />
          {tid}
        </span>
      ) : null}
    </span>
  )
}

/** OUSFARs ikonknapp med et kalenderikon. */
export function KIkonknapp({ ikon, ...rest }: Omit<IkonknappProps, 'ikon' | 'innhold'> & { ikon: Kikonnavn }) {
  return erKalenderikon(ikon) ? <Ikonknapp ikon="fallback" innhold={<KIkon navn={ikon} storrelse="ui" />} {...rest} /> : <Ikonknapp ikon={ikon} {...rest} />
}

/** OUSFARs knapp med et kalenderikon foran. */
export function Knapp({
  ikon,
  variant = 'kant',
  children,
  ...rest
}: { ikon?: Kikonnavn; variant?: Knappevariant; shortcut?: string; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> &
  Record<`data-${string}`, string | undefined>) {
  return (
    <Button type="button" variant={variant} icon={ikon ? <KIkon navn={ikon} storrelse="ui" /> : undefined} data-ih="" {...rest}>
      {children}
    </Button>
  )
}

interface Avatarprops {
  navn: string
  id?: string
  /** Bildet slik databasen gir det, der det ikke finnes noen `Profilbilder` rundt (vaktforespørslene på forsiden). */
  bilde?: Profilbilde | undefined
  stor?: boolean
  liten?: boolean
  title?: string
}

/**
 * Profilbildet til medarbeideren `id` i en sirkel, eller initialene uten bilde (`Profilbilder`).
 * Utenfor kalenderen, uten `Profilbilder` rundt, kan bildet gis direkte (`bilde`); lenken hentes da for seg.
 * `liten` passer i en statuspille eller en kompakt navnecelle uten å gjøre den høyere (#701, §10.4).
 */
export function Avatar(props: Avatarprops) {
  return props.bilde ? <AvatarMedBilde {...props} bilde={props.bilde} /> : <AvatarFraKalender {...props} />
}

function AvatarFraKalender(props: Avatarprops) {
  return <Avatarsirkel {...props} lenke={useProfilbilde(props.id)} />
}

function AvatarMedBilde({ bilde, ...rest }: Avatarprops & { bilde: Profilbilde }) {
  const fraKalender = useProfilbilde(rest.id)
  const lenker = useAvatarlenker([{ avatar_path: bilde.sti, updated_at: bilde.endret }])
  return <Avatarsirkel {...rest} lenke={fraKalender ?? lenker.get(bilde.sti)} />
}

function Avatarsirkel({ navn, stor, liten, title, lenke }: Avatarprops & { lenke: string | undefined }) {
  return (
    <span className="kavatar" data-stor={stor ? '' : undefined} data-liten={liten && !stor ? '' : undefined} aria-hidden="true" data-hint={title}>
      {lenke ? <img className="kavatar__bilde" src={lenke} alt="" /> : initialer(navn)}
    </span>
  )
}

/**
 * Medarbeiderens korte navn (`kortnavn`: fornavnet, ved like fornavn med
 * etternavnets forbokstav, ved lik forbokstav hele navnet) synlig, og hele
 * navnet for skjermlesere. Felles for forsiden, dag, uke og år (#791).
 */
export function Personnavn({ navn, kort }: { navn: string; kort: string | undefined }) {
  return (
    <>
      <span aria-hidden="true">{kort ?? navn}</span>
      <span className="kun-skjermleser">{navn}</span>
    </>
  )
}

// --- Smal flate ------------------------------------------------------------------------

/** Samme grense som resten av OUSFAR (47,5em). */
const SMAL = '(max-width: 47.5em)'

export function useSmal(): boolean {
  const [smal, setSmal] = useState(() => typeof matchMedia === 'function' && matchMedia(SMAL).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(SMAL)
    const p = () => setSmal(mq.matches)
    mq.addEventListener('change', p)
    return () => mq.removeEventListener('change', p)
  }, [])
  return smal
}

/**
 * «I dag» når den viste perioden ikke er i dag: en tydelig knapp med en pil
 * mot i dag, så den ikke kan forveksles med en merking av dagen som vises.
 * Inneholder perioden i dag, står kalenderikonet i stedet for pilen. Tastemerket (T) står ikke på smale flater.
 */
export function TilIDag({
  vist,
  today,
  onClick,
  retning: gitt,
}: {
  vist: { fra: string; til: string }
  today: string
  onClick: () => void
  /** Retningen til i dag når den ikke følger av `vist` (null: i dag synes), som i tidslinjen. */
  retning?: 'forrige' | 'neste' | null | undefined
}) {
  const retning = gitt !== undefined ? (gitt ?? undefined) : today < vist.fra ? 'forrige' : today > vist.til ? 'neste' : undefined
  // Som i visningsvelgeren står ingen tastemerker på smale flater (#686).
  const smal = useSmal()
  return (
    <Knapp ikon={retning ? 'pil' : 'idag'} data-pilretning={retning} onClick={onClick} data-hint="I dag (T)" shortcut={smal ? undefined : 'T'}>
      I dag
    </Knapp>
  )
}

/**
 * Forrige, Neste og «I dag» med tittelen på perioden som vises, til venstre i verktøylinjen: kalenderen og
 * Aktiviteter (#793). Tittelen meldes når den endres. `etterTittel` står etter den (som «Denne uka»).
 */
export function Periodenavigasjon({
  vist,
  today,
  onBla,
  onIDag,
  etterTittel,
  idagFokus,
  iDagRetning,
}: {
  vist: { fra: string; til: string; tittel: string; under?: string | undefined }
  today: string
  /** Retningen til i dag når den ikke følger av perioden (`TilIDag`). */
  iDagRetning?: 'forrige' | 'neste' | null | undefined
  onBla: (retning: 1 | -1) => void
  onIDag: () => void
  etterTittel?: ReactNode
  /** Tittelen tar fokus etter «I dag» (dagsvisningen, `data-idag-fokus`). */
  idagFokus?: boolean
}) {
  return (
    <div className="kal__nav">
      <KIkonknapp ikon="chev" data-pilretning="forrige" etikett="Forrige" aria-keyshortcuts="Alt+ArrowLeft" onClick={() => onBla(-1)} />
      <KIkonknapp ikon="chev" etikett="Neste" aria-keyshortcuts="Alt+ArrowRight" onClick={() => onBla(1)} />
      <TilIDag vist={vist} today={today} onClick={onIDag} retning={iDagRetning} />
      <h2 className="kal__tittel" aria-live="polite" tabIndex={-1} data-idag-fokus={idagFokus ? '' : undefined}>
        {vist.tittel}
        {/* Det som står under tittelen, holdes samlet, så verktøylinjen er like høy i alle uker og visninger (#1111). */}
        {vist.under || etterTittel ? (
          <span className="kal__under">
            {vist.under ? <small>{vist.under}</small> : null}
            {etterTittel}
          </span>
        ) : null}
      </h2>
    </div>
  )
}

/**
 * Tastene for en periode: Alt + ←/→ blar, T går til i dag, og `taster` (små bokstaver) gjør det de står for, som å
 * bytte visning (A-KAL-09). Ingen av dem gjelder i et skrivefelt, et vindu eller boblen, mens et lag ligger over siden
 * (som diskusjonsmenyen med fokus), eller med Ctrl, Cmd eller Shift.
 */
export function usePeriodetaster(onBla: (retning: 1 | -1) => void, onIDag: () => void, taster: Record<string, (() => void) | undefined> = {}) {
  const siste = useRef({ onBla, onIDag, taster })
  siste.current = { onBla, onIDag, taster }
  useEffect(() => {
    const t = (e: KeyboardEvent) => {
      if (lagOverSiden() || iSkrivefelt(e.target) || (e.target as Element).closest?.('[role="dialog"], dialog, .boble')) return
      if (e.ctrlKey || e.metaKey || e.shiftKey) return
      const { onBla, onIDag, taster } = siste.current
      if (e.altKey) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        onBla(e.key === 'ArrowLeft' ? -1 : 1)
        return
      }
      const tast = e.key.toLowerCase()
      const handling = tast === 't' ? onIDag : taster[tast]
      if (!handling) return
      e.preventDefault()
      handling()
    }
    window.addEventListener('keydown', t)
    return () => window.removeEventListener('keydown', t)
  }, [])
}

/**
 * En knapp som viser eller skjuler noe i kalenderen eller en liste: trykket inn når det vises, med et åpent øye, og et
 * øye med strek når det er skjult (Helg i kalenderen, Gjentakende og Enkeltstående i Aktiviteter, #793).
 */
export function Visknapp({ vis, onBytt, hint, children }: { vis: boolean; onBytt: () => void; hint?: string; children: ReactNode }) {
  return (
    <button type="button" className="filterpille" aria-pressed={vis} onClick={onBytt} data-hint={hint}>
      <KIkon navn={vis ? 'vis' : 'skjul'} /> {children}
    </button>
  )
}

// --- Boblen --------------------------------------------------------------------------------

const FOKUSERBAR = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), a[href]'

/** Tab og Shift+Tab blir i laget. */
export function fangTab(e: React.KeyboardEvent, rot: HTMLElement | null) {
  if (e.key !== 'Tab' || !rot) return
  const f = [...rot.querySelectorAll<HTMLElement>(FOKUSERBAR)].filter((el) => el.offsetParent !== null)
  if (!f.length) return
  const forste = f[0]!
  const siste = f[f.length - 1]!
  if (e.shiftKey && document.activeElement === forste) {
    e.preventDefault()
    siste.focus()
  } else if (!e.shiftKey && document.activeElement === siste) {
    e.preventDefault()
    forste.focus()
  }
}

function fokuserForste(rot: HTMLElement | null) {
  ;(
    rot?.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)') ??
    rot?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)') ??
    rot
  )?.focus({
    preventScroll: true,
  })
}

/** Meldingen fra innholdet om hvilket trinn boblen viser (`useBobletrinn`). */
const Bobletrinn = createContext<((trinn: string) => void) | null>(null)

/**
 * Innholdet i en boble viser trinnet `trinn`, som «Hva vil du redigere?» før hele statusmenyen. Siden (over eller under
 * ankeret) velges på nytt når trinnet skifter, etter plassen det nye innholdet trenger, i stedet for å arves fra et
 * lavere trinn. Innenfor et trinn står siden fast, så pilen ikke bytter side når innholdet vokser.
 */
export function useBobletrinn(trinn: string) {
  const meld = useContext(Bobletrinn)
  useLayoutEffect(() => meld?.(trinn), [meld, trinn])
}

/**
 * Ruller det nærmeste loddrette rulleområdet rundt `el` (ellers siden) `px` ned, så `el` flyttes opp. Er siden for kort
 * til det, gir et usynlig merke nederst den plassen som mangler; det gis tilbake (fjernes) når boblen lukkes, og siden
 * står da der den kan.
 */
function rullOpp(el: HTMLElement, px: number): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
      p.scrollTop += px
      return null
    }
  }
  const rot = document.scrollingElement ?? document.documentElement
  const mangler = Math.ceil(px - (rot.scrollHeight - rot.clientHeight - rot.scrollTop))
  let plass: HTMLElement | null = null
  if (mangler > 0) {
    plass = document.createElement('div')
    plass.setAttribute('aria-hidden', 'true')
    plass.style.cssText = `position:absolute;left:0;top:${rot.scrollHeight + mangler - 1}px;width:1px;height:1px;pointer-events:none`
    document.body.append(plass)
  }
  rot.scrollTop += px
  return plass
}

/**
 * En boble ved et element eller et punkt, med pil mot det, i en portal over
 * alt annet, så den aldri klippes og aldri står utenfor vinduet. På smale
 * flater et ark nedenfra, som også lukkes ved å dra håndtaket ned (`arkdra.ts`).
 * Escape og trykk utenfor lukker, og fokus går tilbake dit det var. Statusboblen, filtrene, flervalget og valgene ved flytting.
 * Siden velges for hvert trinn innholdet melder med `useBobletrinn`.
 */
export function Boble({
  anker,
  x,
  y,
  etikett,
  onLukk,
  children,
  bred,
  klasse,
}: {
  anker?: HTMLElement | null
  x?: number
  y?: number
  etikett: string
  onLukk: () => void
  children: ReactNode
  bred?: boolean
  klasse?: string
}) {
  const ref = useRef<HTMLElement>(null)
  const innhold = useRef<HTMLDivElement>(null)
  const slor = useRef<HTMLDivElement>(null)
  const smal = useSmal()
  const dra = useDraForALukke(ref, slor, onLukk)
  const [pos, setPos] = useState<{ left: number; top: number; side: 'under' | 'over'; pil: number; maks: number } | null>(null)
  // Siden velges én gang per anker og trinn, så pilen ikke bytter side når innholdet vokser.
  const valgtSide = useRef<{ anker: unknown; trinn: string | undefined; side: 'under' | 'over' } | null>(null)
  const trinn = useRef<string | undefined>(undefined)
  /** Plassen nederst på siden som lot boblen rulle cellen sin opp (`rullOpp`). */
  const plass = useRef<HTMLElement | null>(null)
  const forrige = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  const lukk = useRef(onLukk)
  lukk.current = onLukk
  const plasser = useCallback(() => {
    const el = ref.current
    // Forsvinner ankeret (raden flyttes etter en endring), blir boblen stående der den var.
    if (!el || smal || (anker && !anker.isConnected)) return
    let r = anker?.getBoundingClientRect() ?? new DOMRect(x ?? 0, y ?? 0, 0, 0)
    const b = el.offsetWidth
    const h = (innhold.current?.scrollHeight ?? el.offsetHeight) + (el.offsetHeight - el.clientHeight)
    const marg = 12
    const avstand = 10
    // Over en celle i uka eller tidslinjen dekker boblen heller ikke datooverskriftene (#1111): de sier hvilken dag
    // man velger for.
    let tak = Math.max(0, anker?.closest('table')?.tHead?.getBoundingClientRect().bottom ?? 0)
    const nokkel = anker ?? `${x},${y}`
    const nytt = valgtSide.current?.anker !== nokkel || valgtSide.current.trinn !== trinn.current
    // Får boblen ikke plass på noen av sidene, eller vokser den under cellen (en status er valgt), rulles cellen opp mot
    // overskriftene først, så den får plass under.
    const linje = anker ? fastHodeBunn(anker) : null
    const mangler = h + avstand + marg - (innerHeight - r.bottom)
    if (anker && linje !== null && mangler > 0 && (nytt ? r.top - tak - avstand - marg < h : valgtSide.current?.side === 'under')) {
      const rull = Math.min(mangler, r.top - linje)
      if (rull > 0) {
        const gammel = plass.current
        plass.current = rullOpp(anker, rull) ?? gammel
        if (plass.current !== gammel) gammel?.remove()
        const ny = anker.getBoundingClientRect()
        // Overskriftene fulgte med opp til de står fast; i vanlig visning flyttes de først i neste bilde.
        tak = Math.max(0, linje, tak - (r.top - ny.top))
        r = ny
      }
    }
    if (nytt) {
      const under = innerHeight - r.bottom
      valgtSide.current = { anker: nokkel, trinn: trinn.current, side: under >= h + 16 || under > r.top - tak ? 'under' : 'over' }
    }
    const midt = r.left + r.width / 2
    const left = Math.min(Math.max(marg, midt - b / 2), innerWidth - b - marg)
    const side = valgtSide.current?.side ?? 'under'
    // Boblen dekker aldri ankeret eller overskriftene over det: får ikke alt plass, ruller innholdet.
    const maks = Math.max(120, side === 'under' ? innerHeight - r.bottom - avstand - marg : r.top - tak - avstand - marg)
    const hoyde = Math.min(h, maks)
    const top = side === 'under' ? r.bottom + avstand : r.top - avstand - hoyde
    setPos({ left, top, side, maks, pil: Math.min(Math.max(18, midt - left), b - 18) })
  }, [anker, x, y, smal])
  useLayoutEffect(() => {
    plasser()
  }, [plasser, children])
  // Et nytt trinn plasseres før det tegnes (innholdets effekter kjører før boblens egne, så første gang plasserer den over).
  const sisteplasser = useRef(plasser)
  sisteplasser.current = plasser
  const meldTrinn = useMemo(
    () => (t: string) => {
      if (trinn.current === t) return
      trinn.current = t
      sisteplasser.current()
    },
    [],
  )
  useEffect(() => {
    const p = () => plasser()
    const iakt = typeof ResizeObserver === 'function' ? new ResizeObserver(p) : null
    if (innhold.current?.firstElementChild) iakt?.observe(innhold.current.firstElementChild)
    window.addEventListener('resize', p)
    window.addEventListener('scroll', p, true)
    return () => {
      iakt?.disconnect()
      window.removeEventListener('resize', p)
      window.removeEventListener('scroll', p, true)
    }
  }, [plasser])
  // Escape lukker boblen, også når fokus har gått ut av den, og aldri siden bak (lagstakken).
  useEscapelag(true, () => lukk.current(), ref)
  useEffect(() => {
    fokuserForste(ref.current)
    const f = forrige.current
    anker?.setAttribute('data-boble-aapen', '')
    const ned = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anker?.contains(t)) return
      // Et modalt lag over boblen (valget av omfang for en gjentakende status) lukker den ikke.
      if ((t as HTMLElement).closest?.('.kmeldinger, .boble, .ark-slor, dialog.modallag')) return
      lukk.current()
    }
    document.addEventListener('pointerdown', ned)
    return () => {
      plass.current?.remove()
      anker?.removeAttribute('data-boble-aapen')
      document.removeEventListener('pointerdown', ned)
      if (f?.isConnected) f.focus({ preventScroll: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <>
      {smal ? <div className="ark-slor" ref={slor} onClick={onLukk} /> : null}
      <section
        ref={ref}
        className={['boble', klasse].filter(Boolean).join(' ')}
        data-ark={smal ? '' : undefined}
        data-bred={bred ? '' : undefined}
        data-side={pos?.side}
        role="dialog"
        aria-modal={smal}
        aria-label={etikett}
        tabIndex={-1}
        style={smal ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? 0, maxHeight: pos?.maks, ['--pil' as string]: `${pos?.pil ?? 0}px` }}
        onKeyDown={(e) => fangTab(e, ref.current)}
      >
        {smal ? <span className="ark__hank" aria-hidden="true" {...dra} /> : <span className="boble__pil" aria-hidden="true" />}
        <div className="boble__innhold" ref={innhold}>
          <div>
            <Bobletrinn.Provider value={meldTrinn}>{children}</Bobletrinn.Provider>
          </div>
        </div>
      </section>
    </>,
    document.body,
  )
}

// --- Forklaringene ------------------------------------------------------------------------

/** Forklaringsboblen `b` over (eller under) elementet `el`, innenfor vinduet, med pilen mot midten av det. */
function plasserForklaring(b: HTMLElement, el: HTMLElement) {
  const r = el.getBoundingClientRect()
  const { width: w, height: h } = b.getBoundingClientRect()
  const kant = 8
  const avstand = 8
  const midt = r.left + r.width / 2
  const left = Math.min(Math.max(kant, midt - w / 2), innerWidth - kant - w)
  const over = r.top - h - avstand >= kant
  b.dataset.side = over ? 'over' : 'under'
  b.style.transform = `translate(${Math.round(left)}px, ${Math.round(over ? r.top - h - avstand : r.bottom + avstand)}px)`
  b.style.setProperty('--pil', `${Math.min(Math.max(10, midt - left), w - 10)}px`)
}

/** De rike forklaringene etter navnet i `data-hint-rik`, og hvem som skal vite når de endres. */
const RIKE = new Map<string, (el: HTMLElement) => ReactNode>()
const rikeLyttere = new Set<() => void>()
let rikeVersjon = 0
const rikeEndret = () => {
  rikeVersjon++
  for (const f of rikeLyttere) f()
}
const abonnerRike = (f: () => void) => {
  rikeLyttere.add(f)
  return () => void rikeLyttere.delete(f)
}

/**
 * Registrer en rik forklaring: elementer med `data-hint-rik={navn}` får
 * innholdet `lag` gir for dem i den felles forklaringsboblen (`Hint`). En ny
 * `lag` (nye data) tegner en åpen boble på nytt; gir den `null`, eller er den
 * ikke registrert (lenger), skjules boblen for elementet, så den aldri viser
 * noe som ikke lenger gjelder.
 */
export function useRikForklaring(navn: string, lag: (el: HTMLElement) => ReactNode) {
  useEffect(() => {
    RIKE.set(navn, lag)
    rikeEndret()
    return () => {
      if (RIKE.get(navn) !== lag) return
      RIKE.delete(navn)
      rikeEndret()
    }
  }, [navn, lag])
}

/**
 * Teksten i forklaringen ved elementet: `data-hint`, eller `data-hint-vist` når elementet har en egen tekst for når
 * tittelen synes og den synes (`data-tittel-vist`). En tom tekst er ingen forklaring.
 */
export const forklaringstekst = (el: HTMLElement): string | undefined =>
  el.hasAttribute('data-tittel-vist') && el.dataset.hintVist !== undefined ? el.dataset.hintVist : el.dataset.hint

/**
 * Korte forklaringer (`data-hint`) i en liten boble over elementet, med en
 * gang ved peker og tastaturfokus. Én felles boble for hele kalenderen, så et
 * rutenett med tusenvis av celler ikke trenger ett tips per celle. Den vises
 * ikke mens noe dras (`drag.ts`), og forsvinner ved trykk,
 * rulling og Escape. Teksten står også i elementets eget navn for skjermlesere.
 *
 * Et element med `data-hint-rik` får i stedet innholdet en registrert
 * forklaring lager (`useRikForklaring`), f.eks. aktivitetsboblen med ikoner
 * (#701). Boblen tegnes fra elementet og de registrerte forklaringene hver
 * gang de endres (også når elementet gjenbrukes med nye attributter), og
 * plasseres etter at innholdet er tegnet.
 *
 * Har elementet en egen tekst for når tittelen synes (`data-hint-vist`), gjelder
 * den så lenge målingen sier at tittelen synes (`data-tittel-vist`,
 * `forklaringstekst`, #1051).
 */
export function Hint() {
  const boble = useRef<HTMLDivElement>(null)
  const [vist, settVist] = useState<HTMLElement | null>(null)
  // Attributtene på elementet som vises, er endret: tegn på nytt.
  const [, settRunde] = useState(0)
  useSyncExternalStore(abonnerRike, () => rikeVersjon)
  const rik = vist?.dataset.hintRik
  const innhold = rik ? (RIKE.get(rik)?.(vist!) ?? null) : null
  const tekst = vist ? forklaringstekst(vist) : undefined
  const synlig = !!vist && !!tekst && (!rik || innhold !== null)
  useLayoutEffect(() => {
    if (synlig && boble.current) plasserForklaring(boble.current, vist!)
  })
  useEffect(() => {
    let aktiv: HTMLElement | null = null
    const skjul = () => {
      aktiv = null
      settVist(null)
    }
    const vis = (el: HTMLElement) => {
      if (!el.dataset.hint || drar()) return skjul()
      aktiv = el
      settVist(el)
    }
    const finn = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[data-hint]') ?? null
    const inn = (e: Event) => {
      const el = finn(e)
      if (el && el !== aktiv) vis(el)
      else if (!el) skjul()
    }
    const ut = (e: Event) => {
      const til = (e as MouseEvent | FocusEvent).relatedTarget as Element | null
      if (aktiv && !aktiv.contains(til)) skjul()
    }
    // Escape skjuler en forklaring som vises. Står ingen boble åpen, gjør tasten ikke mer (WCAG 1.4.13);
    // ellers lukker den også boblen (lagstakken).
    const tast = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !aktiv) return
      if (!lagErApne()) e.preventDefault()
      skjul()
    }
    // Forklaringen følger det den forklarer: er det tatt bort (ny henting, feil, tapt tilgang), skjules den;
    // får det nye attributter (gjenbrukt for andre data), tegnes den på nytt.
    const borte = new MutationObserver((endringer) => {
      if (!aktiv) return
      if (!aktiv.isConnected) return skjul()
      if (endringer.some((m) => m.type === 'attributes' && m.target === aktiv)) settRunde((n) => n + 1)
    })
    borte.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-hint', 'data-hint-rik', 'data-dato', 'data-hint-vist', 'data-tittel-vist'] })
    document.addEventListener('pointerover', inn)
    document.addEventListener('pointerout', ut)
    document.addEventListener('focusin', inn)
    document.addEventListener('focusout', ut)
    document.addEventListener('pointerdown', skjul, true)
    document.addEventListener('keydown', tast)
    window.addEventListener('scroll', skjul, true)
    window.addEventListener('resize', skjul)
    return () => {
      borte.disconnect()
      document.removeEventListener('pointerover', inn)
      document.removeEventListener('pointerout', ut)
      document.removeEventListener('focusin', inn)
      document.removeEventListener('focusout', ut)
      document.removeEventListener('pointerdown', skjul, true)
      document.removeEventListener('keydown', tast)
      window.removeEventListener('scroll', skjul, true)
      window.removeEventListener('resize', skjul)
    }
  }, [])
  return createPortal(
    <div className="khint" ref={boble} role="tooltip" hidden={!synlig} data-rik={innhold !== null ? '' : undefined}>
      {synlig ? (innhold ?? <span>{tekst}</span>) : null}
      <span className="khint__pil" aria-hidden="true" />
    </div>,
    document.body,
  )
}

// --- Meldingene og angre ---------------------------------------------------------------------

/** Meldingene nederst, med «Angre» så lenge endringen meldingen gjelder, er den som angres nå. */
export function Meldinger() {
  const { toasts, dismiss, angreFra } = useKalender()
  return createPortal(
    <div className="kmeldinger" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="kmelding" data-tone={t.tone} role={t.tone === 'error' ? 'alert' : undefined}>
          {t.tone === 'warning' ? <KIkon navn="udekket" /> : t.tone === 'error' ? <KIkon navn="advarsel" /> : null}
          <span className="kmelding__tekst">{t.message}</span>
          {t.undoable ? (
            <button type="button" className="kmelding__knapp" onClick={() => angreFra(t.id)}>
              <KIkon navn="angre" /> Angre
            </button>
          ) : null}
          <button type="button" className="kmelding__lukk" aria-label="Lukk meldingen" onClick={() => dismiss(t.id)}>
            <KIkon navn="close" />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  )
}

/** Ctrl/Cmd + Z angrer og Ctrl/Cmd + Shift + Z (eller Y) gjør om, utenfor skrivefelt og dialogvinduer. */
export function useAngreTaster() {
  const { undo, redo } = useKalender()
  useEffect(() => {
    const p = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (!(t instanceof Element) || iSkrivefelt(t) || t.closest('dialog')) return
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', p)
    return () => window.removeEventListener('keydown', p)
  }, [undo, redo])
}

/**
 * Det som gjør det viste usikkert: feilene fra hentingen av kalenderen og
 * kladden, hver med «Prøv igjen», og beskjeden når sanntiden er nede. Brukes
 * i kalenderen og i fanen Vaktfordeling (`prefiks` for klassene). Feilet bare
 * en oppdatering av det som alt vises, står det viste, med den rolige
 * {@link Utdatertlinje} i stedet for en feilmelding (#898).
 */
export function Hentestatus({ prefiks }: { prefiks: string }) {
  const data = useKalender()
  const kladd = useKladd()
  const feil = [
    { melding: !data.foreldet && data.hentefeil, provIgjen: data.provIgjen },
    { melding: kladd.hentefeil && `Kladden kunne ikke hentes: ${kladd.hentefeil}`, provIgjen: kladd.provIgjen },
  ]
  return (
    <>
      {data.foreldet ? <Utdatertlinje prefiks={prefiks} provIgjen={data.provIgjen} /> : null}
      {feil.map((f, i) =>
        f.melding ? (
          <div key={i} className={`${prefiks}__feil`} role="alert">
            <p className="skjemafeil">{f.melding}</p>
            <Knapp onClick={f.provIgjen}>Prøv igjen</Knapp>
          </div>
        ) : null,
      )}
      {data.sanntidNede ? (
        <p className={`${prefiks}__sanntid`} role="status">
          <KIkon navn="advarsel" /> {SANNTID_NEDE}
        </p>
      ) : null}
    </>
  )
}

export const SANNTID_NEDE = 'Kalenderen oppdateres ikke av seg selv nå. Endringer fra andre kan mangle til forbindelsen er tilbake.'

export const UTDATERT = 'Det nyeste kunne ikke hentes, så det som vises, kan være utdatert.'

/**
 * Den rolige beskjeden når en oppdatering i bakgrunnen feilet og det som
 * vises, står (#898): i samme dempede linje som {@link SANNTID_NEDE}, med en
 * liten «Prøv igjen». Brukes i kalenderen og på flatene som leser planen.
 */
export function Utdatertlinje({ prefiks, provIgjen }: { prefiks: string; provIgjen: () => void }) {
  return (
    <p className={`${prefiks}__sanntid`} role="status">
      <KIkon navn="advarsel" /> {UTDATERT}
      <Knapp onClick={provIgjen}>Prøv igjen</Knapp>
    </p>
  )
}

/** Angre og gjør om med knapper, med det de gjelder; tastene i `useAngreTaster`. */
export function Angreknapper({ className }: { className: string }) {
  const { undo, redo, undoLabel, redoLabel } = useKalender()
  return (
    <div className={className}>
      <KIkonknapp ikon="angre" etikett={undoLabel ? `Angre: ${undoLabel} (Ctrl + Z)` : 'Ingenting å angre'} disabled={!undoLabel} onClick={undo} aria-keyshortcuts="Control+Z" />
      <KIkonknapp
        ikon="gjorom"
        etikett={redoLabel ? `Gjør om: ${redoLabel} (Ctrl + Y)` : 'Ingenting å gjøre om'}
        disabled={!redoLabel}
        onClick={redo}
        aria-keyshortcuts="Control+Y Control+Shift+Z"
      />
    </div>
  )
}
