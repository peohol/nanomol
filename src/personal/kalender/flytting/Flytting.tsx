/**
 * Flytting i kalenderen (personal-design.md §2 og §4, vaktplan#5, A-FLY-01–09):
 * dra og slipp med den retningsstyrte, roterende presisjonsmarkøren, langt
 * trykk på berøringsskjerm, eller «Flytt» i statusboblen (eller `start` fra
 * tastaturet) og så piltaster og Enter, eller et klikk på målet. Escape
 * avbryter, også i valgboblen.
 *
 * Visningene merker bare elementene (`cellehandlinger.ts`): `data-flytt` på
 * en status som kan dras, `data-flytt-aktivitet` på en aktivitet, og
 * `data-mal-dato`/`data-mal-person` på det som tar imot. Lytterne er delegert
 * på dokumentet, så flyttingen ikke kjenner visningene, og et klikk uten
 * drag går videre til cellen og åpner boblen som før. Under en rot med
 * `data-omradetrykk` (flervalg med en startcelle) er et langt trykk med finger
 * et områdevalg (`omradetrykk.ts`) og begynner ikke et drag.
 *
 * Markørens spiss er slippunktet: målet som markeres, er alltid det som
 * brukes, også under automatisk rulling. På berøring står spissen over
 * fingeren. Markeringen av målet er mer enn farge (ramme, mønster og
 * symbol), og forklaring vises bare når slippet ikke er mulig, som en boble
 * over målet. Reglene er domenets (`flytt.ts`), og hver flytting er én
 * endring som kan angres med én handling.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { OWN_BLOCK } from '@delt/personal/own'
import { personById, statusIndex } from '@delt/personal/rules'
import type { DropSource, DropTarget } from '@delt/personal/move'
import type { PlannerState } from '@delt/personal/types'
import { Boble, KIkon, Knapp } from '../deler'
import { useKalender } from '../Kalenderdata'
import { endringsmelding } from '../meldingstekst'
import { useRett } from '../rett'
import { dato } from '../visning'
import { iSkrivefelt, skrivesIFelt } from '../../../hooks/useKeyboard'
import { settDrag } from '../drag'
import { meldPaaEscape } from '../escape'
import { erPanoreringstast, panorererNa } from '../panorering'
import { useAktivitetsflate } from '../../aktiviteter/kalender/flate'
import { useVaktbytte, type Vaktbytte } from '../../foresporsler/Vaktbytte'
import { useSerieredigering } from '../../gjentakelse/serieredigeringskontekst'
import {
  aktivitetsstart,
  alleMal,
  berorteDager,
  erPiltast,
  gjennomfor,
  kildeFra,
  malFor,
  malFra,
  markering,
  naboMal,
  valgForeldet,
  vurderAktivitet,
  vurderPeriode,
  vurderSlipp,
  type Aktivitetskilde,
  type Byttekilde,
  type Flyttkilde,
  type Mal,
  type Periodeflyttkilde,
  type Slipp,
  type Tilbakemelding,
  type Valg,
} from './flytt'
import {
  KANTRULLING,
  kantrulling,
  kortsentrum,
  lerp,
  MARKOR,
  oppstart,
  retningFra,
  spissFor,
  trykkbevegelse,
  TRYKK,
  utjevning,
  vinkelforskjell,
  type Punkt,
  type Storrelse,
} from './peker'
import './flytting.css'

export interface Flytting {
  /** Registreringen som flyttes med tastatur eller klikk, eller `null`. */
  aktiv: string | null
  /**
   * Begynner å flytte registreringen (fra statusboblen eller tastaturet), eller
   * hele perioden (statusboblen i «Periode», #923).
   */
  start: (entryId: string | Periodeflyttkilde) => void
  avbryt: () => void
}

/** Det som flyttes med tastatur eller klikk: en registrering eller en hel periode (#923). */
type Tastkilde = DropSource | Periodeflyttkilde

const Kontekst = createContext<Flytting>({
  aktiv: null,
  start: () => {},
  avbryt: () => {},
})
export const useFlytting = () => useContext(Kontekst)

/** Hva som flyttes med tastatur eller klikk, til linjen og kunngjøringen: «Ferie for Ida Strand». */
function tastnavn(k: Tastkilde, state: PlannerState, navn: (id: string) => string): string {
  if (k.kind === 'periode') return `${k.navn} for ${navn(k.personId)}`
  const e = state.entries.find((x) => x.id === k.entryId)
  return e ? `${statusIndex(state.rules).get(e.statusId)?.name ?? 'statusen'} for ${navn(e.personId)}` : 'statusen'
}

/** Valgboblen etter et slipp på et opptatt mål. */
interface Dialog {
  kilde: DropSource
  mal: DropTarget
  etikett: string
  valg: Valg[]
  /**
   * Kalenderen valgene ble regnet ut fra og vist for. Valget lagres fra den og
   * med revisjonene den ble hentet med (`commit(…, grunnlag)`), aldri fra en
   * nyere tilstand brukeren ikke har sett (A-FLY-04, A-NY-12).
   */
  grunnlag: PlannerState
  /** Valgene er regnet ut på nytt fordi kalenderen ble endret mens boblen sto åpen. */
  endret?: boolean
  anker: HTMLElement | null
  punkt: Punkt
}

/** Står i valgboblen når valgene er regnet ut på nytt. */
const ENDRET = 'Kalenderen er endret. Velg på nytt.'
/** Så langt (px) må musen flyttes før målet følger pekeren i tastaturflyttingen (#923). */
const MUSEROM = 3

const midt = (r: DOMRect): Punkt => ({
  x: r.left + r.width / 2,
  y: r.top + r.height / 2,
})
const stille = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** Taster i skrivefelt, bobler og linjen med Avbryt hører til dem, ikke til valget av mål. */
const tarEgneTaster = (t: EventTarget | null) => iSkrivefelt(t) || (t instanceof Element && !!t.closest('.boble, .flyttlinje'))
const fokuserbar = (el: HTMLElement) => el.tabIndex >= 0 || el.matches('button, a[href], input, select, textarea')

/** Målet under et punkt, eller `null`. Flyttelaget slipper pekeren gjennom. */
function malVed(p: Punkt, kilde?: Flyttkilde | null): Mal | null {
  return typeof document.elementFromPoint === 'function' ? malFra(document.elementFromPoint(p.x, p.y), kilde) : null
}

/** Attributter som ikke skal følge kortet: flyttingens, forklaringene og fokus. */
const UTEN = [
  'id',
  'tabindex',
  'data-flytt',
  'data-mal-dato',
  'data-mal-person',
  'data-hint',
  'data-hint-vist',
  'data-tittel-vist',
  'data-slippmal',
  'data-tastmal',
  'data-flyttes',
  'data-boble-aapen',
  'data-idag-fokus',
]
const KOPIERT = [
  'display',
  'alignItems',
  'justifyContent',
  'gap',
  'padding',
  'borderRadius',
  'border',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'boxSizing',
] as const

/**
 * Kortet som dras: samme form og innhold som statusen, med delvis
 * gjennomsiktig bakgrunn og uskarphet bak (flytting.css). Stilen kopieres fra originalen, så kortet ser likt ut utenfor
 * cellen det kom fra.
 */
function lagKort(el: HTMLElement): HTMLElement {
  const k = el.cloneNode(true) as HTMLElement
  for (const x of [k, ...k.querySelectorAll<HTMLElement>('*')]) for (const a of UTEN) x.removeAttribute(a)
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  for (const p of KOPIERT) k.style[p] = cs[p]
  if (/^(table-cell|inline|table-row)$/.test(cs.display)) k.style.display = 'flex'
  const bg = cs.backgroundColor
  if (bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg)) k.style.setProperty('--flyttkort-flate', bg)
  k.style.width = `${r.width}px`
  k.style.minHeight = `${r.height}px`
  k.classList.add('flyttkort__innhold')
  return k
}

/** Vakten av samme type hos medarbeideren på målet, som et bytte gjelder (#1242). */
function byttemalI(state: PlannerState, k: Pick<Byttekilde, 'entryId'>, m: DropTarget): PlannerState['entries'][number] | undefined {
  const kilde = state.entries.find((e) => e.id === k.entryId)
  if (!kilde || !m.personId) return undefined
  return state.entries.find((e) => e.personId === m.personId && e.date === m.date && e.statusId === kilde.statusId && e.id !== kilde.id)
}

/** Et slipp i byttemodus: bare på en vakt av samme type som kan byttes nå; ellers hvorfor ikke, uten grunnen bak en skjerming. */
function vurderBytteslipp(state: PlannerState, k: Byttekilde, m: DropTarget, vb: Vaktbytte | null, navn: (id: string) => string): Slipp {
  const kilde = state.entries.find((e) => e.id === k.entryId)
  if (!kilde || (m.personId === kilde.personId && m.date === kilde.date)) return { type: 'samme' }
  const e = byttemalI(state, k, m)
  const mal = e ? vb?.mal(e.id) : null
  if (!e || !mal) return { type: 'nei', grunn: 'Slipp vakten på en av de markerte vaktene.' }
  if (mal.type === 'utilgjengelig')
    return {
      type: 'nei',
      grunn: mal.mal.utilgjengelig ?? `${navn(e.personId)} er for tiden utilgjengelig for vaktforespørsler.`,
    }
  if (mal.type === 'ugyldig')
    return {
      type: 'nei',
      grunn: `Bytte med ${navn(e.personId)} går ikke etter vaktplanens regler.`,
    }
  return {
    type: 'ok',
    valg: {
      kind: 'move',
      tekst: `Foreslå bytte med ${navn(e.personId)}`,
      under: [],
      mulig: true,
      ikon: 'bytt',
    },
  }
}

/**
 * Valgboblen etter at en planlegger har sluppet sin egen vakt på en kollegas vakt av samme slag: i tillegg til den
 * administrative endringen, «Foreslå vaktbytte», som sender et forslag kollegaen må godta (#1242, §6.7).
 */
function medForslag(state: PlannerState, k: DropSource, m: DropTarget, x: Slipp, vb: Vaktbytte | null, navn: (id: string) => string): Slipp {
  if (x.type !== 'valg' || k.kind !== 'entry' || !vb?.tilgjengelig) return x
  const kilde = state.entries.find((e) => e.id === k.entryId)
  const mal = kilde && !vb.sperre(kilde) ? byttemalI(state, k, m) : undefined
  if (!mal || mal.personId === kilde?.personId) return x
  const forslag: Valg = {
    kind: 'move',
    tekst: 'Foreslå vaktbytte',
    under: [`Planen endres først når ${navn(mal.personId)} har godtatt.`],
    mulig: true,
    ikon: 'bytt',
    forslag: mal.id,
  }
  return { ...x, valg: [...x.valg, forslag] }
}

export function FlyttProvider({ children }: { children: ReactNode }) {
  const { state, today, commit, notify } = useKalender()
  const rett = useRett()
  // De felles aktivitetene, som også kan dras (#828); `null` uten funksjonen.
  const flate = useAktivitetsflate()
  // En forekomst i en gjentakelse som flyttes til en annen dag, spør om omfanget først (#945).
  const serieredigering = useSerieredigering()
  // Å dra en egen publisert vakt foreslår et bytte (#1242); `null` utenfor kalenderen.
  const vaktbytte = useVaktbytte()
  const kanFlytteNoe = rett.planlegger || rett.egne || !!vaktbytte?.tilgjengelig
  const [tast, settTast] = useState<Tastkilde | null>(null)
  const [dialog, settDialog] = useState<Dialog | null>(null)
  const [kunngjoring, settKunngjoring] = useState('')

  // Det gjeldende, for lytterne og for vurderingen rett før lagring (A-FLY-04).
  const live = useRef({
    state,
    today,
    rett,
    dialog,
    flate,
    serieredigering,
    vaktbytte,
  })
  live.current = {
    state,
    today,
    rett,
    dialog,
    flate,
    serieredigering,
    vaktbytte,
  }
  const aktiviteten = useCallback((k: Aktivitetskilde) => live.current.flate?.paDag(k.dag).find((f) => f.id === k.forekomst) ?? null, [])

  const navn = useCallback((id: string) => personById(live.current.state, id)?.name ?? 'ukjent', [])

  /**
   * Hvorfor kilden ikke kan flyttes av den innloggede, eller `null`. Kolleger
   * flytter bare egne statuser fra i dag, ikke vakter og ikke en dag med egen
   * vakt (A-NY-17, A-NY-18); bare vaktplanansvarlige flytter andres.
   */
  const flyttesperre = useCallback((k: Flyttkilde): string | null => {
    const { state: s, rett: r } = live.current
    if (k.kind === 'aktivitet') return aktiviteten(k)?.kan_endre ? null : 'Bare den som eier aktiviteten, kan flytte den.'
    // En periode flyttes bare fra boblen, som alt har avgjort at den kan endres; planen prøver resten (#923).
    if (k.kind === 'periode') return null
    if (k.kind === 'bytte') {
      const e = s.entries.find((x) => x.id === k.entryId)
      const vb = live.current.vaktbytte
      if (!e) return 'Fant ikke vakten.'
      return vb ? vb.sperre(e) : 'Vakten kan ikke byttes her.'
    }
    if (r.planlegger) return null
    if (!r.egne) return OWN_BLOCK.planner
    // Registreringen som dras, for seg: en egen vakt ved siden av andre statuser dras ikke (#1028).
    const entry = s.entries.find((e) => e.id === k.entryId)
    return entry ? r.sperreRegistrering(entry) : 'Fant ikke statusen.'
  }, [aktiviteten])

  const vurder = useCallback((k: Flyttkilde, m: DropTarget): Slipp => {
    const { state: s, rett: r, today: t } = live.current
    if (k.kind === 'aktivitet') return vurderAktivitet(aktiviteten(k), k.dag, m.date)
    if (k.kind === 'periode') return vurderPeriode(k, m, navn)
    if (k.kind === 'bytte') return vurderBytteslipp(s, k, m, live.current.vaktbytte, navn)
    try {
      return medForslag(s, k, m, vurderSlipp(s, r.domeneRolle, k, m, t, r.sperreFor), live.current.vaktbytte, navn)
    } catch (e) {
      return { type: 'nei', grunn: (e as Error).message }
    }
  }, [aktiviteten, navn])

  // --- Markeringen av målet, felles for dra og tastatur (direkte i DOM-en) ---------------------
  const lag = useRef<HTMLDivElement>(null)
  const kortPlass = useRef<HTMLDivElement>(null)
  const kortRamme = useRef<HTMLDivElement>(null)
  const markor = useRef<SVGSVGElement>(null)
  const boble = useRef<HTMLDivElement>(null)
  const bobleTekst = useRef<HTMLParagraphElement>(null)
  const merke = useRef<HTMLSpanElement>(null)
  const merket = useRef<{
    el: HTMLElement
    fb: Tilbakemelding | null
    grunn: string
  } | null>(null)
  /** Cellene en periode får på målet (#923): hele den nye plasseringen markeres, ikke bare dagen under pekeren. */
  const periodemal = useRef<HTMLElement[]>([])

  const merking = useMemo(() => {
    /** Forklaringen står bare når slippet ikke er mulig: en boble over målet, under når det ikke er plass. */
    const plasser = () => {
      const m = merket.current
      const b = boble.current
      const s = merke.current
      if (!b || !s) return
      if (!m?.el.isConnected || !m.fb) {
        b.hidden = true
        s.hidden = true
        return
      }
      const r = m.el.getBoundingClientRect()
      s.hidden = false
      s.dataset.fb = m.fb
      s.style.transform = `translate(${Math.round(r.right - 3)}px, ${Math.round(r.top + 3)}px) translateX(-100%)`
      b.hidden = m.fb !== 'nei'
      if (b.hidden) return
      const { width: w, height: h } = b.getBoundingClientRect()
      const kant = 12
      const avstand = 10
      const midtX = r.left + r.width / 2
      const x = Math.min(Math.max(kant, midtX - w / 2), innerWidth - kant - w)
      const over = r.top - h - avstand >= kant
      b.dataset.side = over ? 'over' : 'under'
      b.style.transform = `translate(${Math.round(x)}px, ${Math.round(over ? r.top - h - avstand : r.bottom + avstand)}px)`
      b.style.setProperty('--pil', `${Math.min(Math.max(16, midtX - x), w - 16)}px`)
    }
    /** Marker målet for kilden (eller fjern markeringen), og svar med utfallet. */
    const merk = (el: HTMLElement | null, k: Flyttkilde | null, tvang = false): Slipp | null => {
      const forrige = merket.current
      if (!tvang && forrige?.el === el) return null
      forrige?.el.removeAttribute('data-slippmal')
      for (const x of periodemal.current) x.removeAttribute('data-periodemal')
      periodemal.current = []
      merket.current = null
      let slipp: Slipp | null = null
      const m = el && k ? malFra(el, k) : null
      if (m && k) {
        slipp = vurder(k, m.target)
        const fb = markering(slipp)
        if (fb) m.el.setAttribute('data-slippmal', fb)
        merket.current = {
          el: m.el,
          fb,
          grunn: slipp.type === 'nei' ? slipp.grunn : '',
        }
        const ny = k.kind === 'periode' && slipp.type === 'ok' ? k.vurder(m.target.date) : null
        if (k.kind === 'periode' && ny && !('grunn' in ny)) {
          periodemal.current = alleMal()
            .filter((x) => x.target.date >= ny.fra && x.target.date <= ny.til && (!x.target.personId || x.target.personId === k.personId))
            .map((x) => x.el)
          for (const x of periodemal.current) x.setAttribute('data-periodemal', '')
        }
      }
      if (bobleTekst.current) bobleTekst.current.textContent = merket.current?.grunn ?? ''
      plasser()
      return slipp
    }
    return { merk, plasser }
  }, [vurder])

  // --- Lagring ------------------------------------------------------------------------------------

  const avslutt = useCallback(() => {
    settDialog(null)
    settTast(null)
  }, [])

  /**
   * Lagre valget som én endring, regnet ut fra kalenderen brukeren så: den
   * gjeldende ved et direkte slipp, og valgboblens grunnlag etter et valg. En
   * annens endring av de samme cellene siden gir konflikt i stedet for å bli
   * overskrevet (revisjonene i grunnlaget).
   */
  const lagre = useCallback(
    (k: DropSource, m: DropTarget, v: Pick<Valg, 'kind' | 'motpart'>, grunnlag?: PlannerState) => {
      const { state: naa, today: t, rett: r, serieredigering: sr } = live.current
      const s = grunnlag ?? naa
      avslutt()
      const flytt = () => {
        try {
          const x = gjennomfor(s, r.domeneRolle, k, m, v, t, r.sperreFor)
          const n = endringsmelding(x.label, x.uncovered)
          // Vanlig vellykket flytting trenger ingen melding; udekkede behov varsles når den er lagret (A-FLY-06).
          const lagret = commit(x.label, x.state, s, n.tone === 'warning' ? { tekst: n.text, tone: n.tone } : undefined)
          void lagret.then((ok) => {
            if (ok) settKunngjoring(n.text)
          })
        } catch (e) {
          const tekst = (e as Error).message
          notify(tekst, 'error')
          settKunngjoring(tekst)
        }
      }
      // En forekomst i en vanlig gjentakelse til en ledig dag hos samme medarbeider: «Bare denne dagen», «Denne og alle
      // fremtidige» eller «Hele gjentakelsen» (#945). Omfanget velges i serieredigeringen, som også lagrer. Er serien en
      // periode, flyttes bare dagen som før (`ellers`): serien er ikke hentet her.
      const forekomst = k.kind === 'entry' && v.kind === 'move' ? s.entries.find((e) => e.id === k.entryId) : undefined
      if (forekomst && sr.gjelder(forekomst) && (!m.personId || m.personId === forekomst.personId) && m.date !== forekomst.date) {
        sr.spor({ entry: forekomst, handling: 'flytte', til: m.date }, { ellers: flytt })
        return
      }
      flytt()
    },
    [avslutt, commit, notify],
  )

  /** Et valg i valgboblen: endringen, eller «Foreslå vaktbytte», som åpner forslaget i stedet for å endre planen. */
  const velgValg = useCallback(
    (d: Dialog, v: Valg) => {
      if (!v.forslag || d.kilde.kind !== 'entry') return lagre(d.kilde, d.mal, v, d.grunnlag)
      avslutt()
      live.current.vaktbytte?.start(d.kilde.entryId, v.forslag)
    },
    [lagre, avslutt],
  )

  /**
   * Slipp på målet: lagre direkte når det er entydig, ellers vis valgene. Fra
   * tastaturet blir et slipp som ikke er mulig, stående, så et annet mål kan
   * velges; med pekeren er draget over, og årsaken vises som melding.
   */
  const slipp = useCallback(
    (k: Flyttkilde, m: Mal, punkt: Punkt, fraTastatur: boolean) => {
      const x = vurder(k, m.target)
      // En aktivitet flyttes med aktivitetenes egen kommando, og kan angres i kalenderens angreliste (#828).
      if (k.kind === 'aktivitet') {
        avslutt()
        const f = aktiviteten(k)
        const flytt = live.current.flate?.flytt
        if (x.type === 'ok' && f && flytt) void flytt(f, aktivitetsstart(f, k.dag, m.target.date)).catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))
        else if (x.type === 'nei') notify(x.grunn, 'error')
        return
      }
      // Et bytte lagres ikke her: et gyldig mål åpner bekreftelsen, og byttemodusen står til den er avgjort (#1242).
      if (k.kind === 'bytte') {
        const e = x.type === 'ok' ? byttemalI(live.current.state, k, m.target) : undefined
        if (e) live.current.vaktbytte?.velg(e.id)
        else if (x.type === 'nei') notify(x.grunn, 'error')
        return
      }
      // En hel periode lagres gjennom periodeflyten, med planen og konsekvensdialogen der (#923).
      if (k.kind === 'periode') {
        if (x.type === 'nei') {
          if (fraTastatur) settKunngjoring(`Ikke mulig: ${x.grunn}`)
          else notify(x.grunn, 'error')
          return
        }
        avslutt()
        if (x.type === 'ok') k.flytt(m.target.date)
        else if (fraTastatur) settKunngjoring('Ingenting er endret.')
        return
      }
      if (x.type === 'samme') {
        avslutt()
        if (fraTastatur) settKunngjoring('Ingenting er endret.')
      } else if (x.type === 'ok') lagre(k, m.target, x.valg)
      else if (x.type === 'valg')
        settDialog({
          kilde: k,
          mal: m.target,
          etikett: x.etikett,
          valg: x.valg,
          anker: m.el,
          punkt,
          grunnlag: live.current.state,
        })
      else if (fraTastatur) settKunngjoring(`Ikke mulig: ${x.grunn}`)
      else notify(x.grunn, 'error')
    },
    [vurder, avslutt, lagre, notify, aktiviteten],
  )

  // Valgboblen følger kalenderen: endres en av de berørte dagene, eller valgene selv, mens den står
  // åpen (sanntid, en egen lagring), vises de nye valgene, som må velges på nytt; går flyttingen ikke
  // lenger, lukkes den med årsaken. Andre endringer lar boblen og grunnlaget stå (A-FLY-04, A-NY-12).
  useEffect(() => {
    const d = live.current.dialog
    if (!d || d.grunnlag === state) return
    const { rett: r, today: t } = live.current
    const vurdert = (s: PlannerState): Slipp => {
      try {
        return medForslag(s, d.kilde, d.mal, vurderSlipp(s, r.domeneRolle, d.kilde, d.mal, t, r.sperreFor), live.current.vaktbytte, navn)
      } catch (e) {
        return { type: 'nei', grunn: (e as Error).message }
      }
    }
    const naa = vurdert(state)
    const dager = berorteDager(d.grunnlag, d.kilde, d.mal)
    if (!valgForeldet(d.grunnlag, state, dager, vurdert(d.grunnlag), naa)) return
    if (naa.type === 'valg') {
      settDialog({
        ...d,
        etikett: naa.etikett,
        valg: naa.valg,
        grunnlag: state,
        endret: true,
      })
      settKunngjoring(ENDRET)
    } else {
      avslutt()
      const tekst = naa.type === 'nei' ? `Kalenderen er endret: ${naa.grunn}` : 'Kalenderen er endret. Flytt på nytt.'
      notify(tekst, 'error')
      settKunngjoring(tekst)
    }
  }, [state, avslutt, notify, navn])

  /** Det som dras nå, til ny vurdering når kalenderen endres under draget. */
  const draKilde = useRef<Flyttkilde | null>(null)
  const fn = useRef({ flyttesperre, slipp, merking })
  fn.current = { flyttesperre, slipp, merking }

  // --- Dra og slipp med presisjonsmarkøren --------------------------------------------------------
  useEffect(() => {
    if (!kanFlytteNoe) return
    const anim = {
      spiss: { x: 0, y: 0 } as Punkt,
      maling: { x: 0, y: 0 } as Punkt,
      vinkel: -Math.PI / 4,
      malVinkel: -Math.PI / 4,
      kort: { x: 0, y: 0 } as Punkt,
      start: { x: 0, y: 0 } as Punkt,
      str: { w: 60, h: 24 } as Storrelse,
      oppstart: 0,
      sist: 0,
      ramme: 0,
    }
    let trykk: {
      kilde: Flyttkilde
      el: HTMLElement
      start: Punkt
      id: number
      beroring: boolean
      timer: number
    } | null = null
    // `beveget`: på berøring flyttes ingenting før fingeren har beveget seg etter det lange trykket.
    let dra: {
      kilde: Flyttkilde
      el: HTMLElement
      beroring: boolean
      start: Punkt
      beveget: boolean
    } | null = null
    let rulling = 0
    let topp = 0
    let hindreKlikk = 0
    /** Draget ble avbrutt med Escape mens knappen var nede: klikket når den slippes, åpner ingenting. */
    let etterEscape = false

    const tegn = () => {
      const naa = performance.now()
      const dt = anim.sist ? Math.min(64, naa - anim.sist) : 16
      anim.sist = naa
      const rolig = stille()
      anim.vinkel = rolig ? anim.malVinkel : anim.vinkel + vinkelforskjell(anim.vinkel, anim.malVinkel) * utjevning(dt, MARKOR.dreiMs)
      const onsket = kortsentrum(anim.spiss, anim.vinkel, anim.str)
      if (anim.oppstart < 1) anim.oppstart = Math.max(anim.oppstart, oppstart(anim.start, anim.spiss, anim.str))
      const mal = anim.oppstart < 1 && !rolig ? lerp(anim.start, onsket, anim.oppstart) : onsket
      anim.kort = rolig ? mal : lerp(anim.kort, mal, utjevning(dt, MARKOR.folgMs))
      if (markor.current) {
        markor.current.style.transform = `translate(${anim.spiss.x}px, ${anim.spiss.y}px) rotate(${anim.vinkel}rad)`
        markor.current.style.opacity = String(rolig ? 1 : Math.max(0.2, anim.oppstart))
      }
      if (kortRamme.current) kortRamme.current.style.transform = `translate(${anim.kort.x}px, ${anim.kort.y}px) translate(-50%, -50%)`
      fn.current.merking.plasser()
      anim.ramme = dra ? requestAnimationFrame(tegn) : 0
    }

    const visMal = (m: Mal | null, tvang = false) => {
      if (dra) fn.current.merking.merk(m?.el ?? null, dra.kilde, tvang)
    }

    const flyttTil = (p: Punkt) => {
      anim.spiss = p
      const r = retningFra(anim.maling, p)
      if (r !== null) {
        anim.malVinkel = r
        anim.maling = { ...p }
      }
      visMal(malVed(p, dra?.kilde))
    }

    /** Rull nær kanten av rullefeltet under spissen (vannrett i tidslinjen) og vinduet. */
    const rull = () => {
      if (!dra) return
      const p = anim.spiss
      let flyttet = false
      let loddrett = false
      const felt = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(p.x, p.y)?.closest<HTMLElement>('[data-rull]') : null
      if (felt) {
        const { dx, dy } = kantrulling(p, felt.getBoundingClientRect(), {
          venstre: Number(felt.dataset.rull) || 0,
        })
        const fx = felt.scrollLeft
        const fy = felt.scrollTop
        if (dx) felt.scrollLeft += dx
        if (dy) felt.scrollTop += dy
        loddrett = felt.scrollTop !== fy
        flyttet = loddrett || felt.scrollLeft !== fx
      }
      // Vinduet ruller loddrett når rullefeltet ikke selv gjorde det.
      const { dy } = kantrulling(p, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, { topp })
      if (dy && !loddrett) {
        const fy = scrollY
        scrollBy(0, dy)
        flyttet ||= scrollY !== fy
      }
      // Etter rulling er noe annet under spissen: markeringen følger, så det viste målet er det som brukes.
      if (flyttet) visMal(malVed(p, dra.kilde))
    }

    const loft = () => {
      if (!trykk) return
      const t = trykk
      trykk = null
      clearTimeout(t.timer)
      dra = {
        kilde: t.kilde,
        el: t.el,
        beroring: t.beroring,
        start: t.start,
        beveget: !t.beroring,
      }
      draKilde.current = t.kilde
      const kort = lagKort(t.el)
      kortPlass.current?.replaceChildren(kort)
      const r = t.el.getBoundingClientRect()
      anim.start = midt(r)
      anim.kort = { ...anim.start }
      anim.str = {
        w: Math.max(24, kort.offsetWidth || r.width),
        h: Math.max(18, kort.offsetHeight || r.height),
      }
      anim.oppstart = 0
      anim.maling = spissFor(t.start, t.beroring)
      anim.spiss = { ...anim.maling }
      topp = Math.max(0, document.querySelector('.toppmeny')?.getBoundingClientRect().bottom ?? 0)
      t.el.setAttribute('data-flyttes', '')
      // Et drag av en egen vakt setter kalenderen i byttemodus, med målene merket (#1242).
      if (t.kilde.kind === 'bytte' && live.current.vaktbytte?.aktiv !== t.kilde.entryId) live.current.vaktbytte?.start(t.kilde.entryId)
      settDrag(true)
      if (lag.current) lag.current.dataset.modus = 'dra'
      if (t.beroring) navigator.vibrate?.(12)
      flyttTil(anim.spiss)
      anim.sist = 0
      if (!anim.ramme) anim.ramme = requestAnimationFrame(tegn)
      rulling = window.setInterval(rull, KANTRULLING.intervallMs)
    }

    const rydd = () => {
      if (trykk) clearTimeout(trykk.timer)
      trykk = null
      if (dra) {
        dra.el.removeAttribute('data-flyttes')
        fn.current.merking.merk(null, null)
        settDrag(false)
        if (lag.current) delete lag.current.dataset.modus
        kortPlass.current?.replaceChildren()
      }
      dra = null
      draKilde.current = null
      clearInterval(rulling)
      cancelAnimationFrame(anim.ramme)
      anim.ramme = 0
    }

    const ned = (e: PointerEvent) => {
      etterEscape = false
      if (e.button !== 0 || dra || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
      // Med håndverktøyet (mellomrom holdt) panorerer trykket tidslinjen og flytter ingenting (#899).
      if (panorererNa()) return
      // Mens et mål velges med tastatur eller valgene står åpne, er et trykk et valg, ikke et nytt drag.
      if (live.current.dialog || lag.current?.dataset.modus === 'tast') return
      // I flervalg med en valgt startcelle er et langt trykk med finger et områdevalg (`omradetrykk.ts`), ikke et drag.
      if (e.pointerType === 'touch' && (e.target as Element).closest?.('[data-omradetrykk]')) return
      // Med mus eller penn i tidslinjens medarbeiderrader er et drag en periodegest (`periodegester/`), ikke en flytting av én dag.
      if (e.pointerType !== 'touch' && (e.target as Element).closest?.('[data-periodegester]')) return
      const k = kildeFra(e.target as Element)
      if (!k || fn.current.flyttesperre(k.kilde)) return
      const beroring = e.pointerType === 'touch'
      trykk = {
        kilde: k.kilde,
        el: k.el,
        start: { x: e.clientX, y: e.clientY },
        id: e.pointerId,
        beroring,
        timer: beroring ? window.setTimeout(loft, TRYKK.langtTrykk) : 0,
      }
    }
    const beveg = (e: PointerEvent) => {
      if (trykk && e.pointerId === trykk.id) {
        const b = trykkbevegelse(trykk.start, { x: e.clientX, y: e.clientY }, trykk.beroring)
        if (b === 'rull') {
          clearTimeout(trykk.timer)
          trykk = null
        }
        if (b !== 'dra') return
        loft()
      }
      if (!dra) return
      e.preventDefault()
      dra.beveget ||= trykkbevegelse(dra.start, { x: e.clientX, y: e.clientY }, true) === 'rull'
      flyttTil(spissFor({ x: e.clientX, y: e.clientY }, dra.beroring))
    }
    const opp = (e: PointerEvent) => {
      if (etterEscape) {
        etterEscape = false
        hindreKlikk = performance.now() + 400
      }
      if (trykk) {
        // Et klikk uten drag: går videre til cellen, som åpner boblen.
        clearTimeout(trykk.timer)
        trykk = null
        return
      }
      if (!dra) return
      hindreKlikk = performance.now() + 400
      // Slippunktet er spissen, og målet er det som er markert.
      const p = spissFor({ x: e.clientX, y: e.clientY }, dra.beroring)
      const m = dra.beveget ? malVed(p, dra.kilde) : null
      const k = dra.kilde
      rydd()
      if (m) fn.current.slipp(k, m, p, false)
    }
    const avbrutt = () => {
      if (dra) settKunngjoring('Flyttingen er avbrutt. Ingenting er endret.')
      rydd()
    }
    // Klikket nettleseren sender etter slippet, åpner ikke cellen; et valg i valgboblen går alltid gjennom.
    const klikk = (e: MouseEvent) => {
      if (performance.now() < hindreKlikk && !(e.target as Element | null)?.closest?.('.boble')) {
        e.preventDefault()
        e.stopPropagation()
        hindreKlikk = 0
      }
    }
    // Escape avbryter draget før alt annet (`escape.ts`, nivået `drag`).
    const avmeld = meldPaaEscape('drag', () => {
      if (!dra) return false
      avbrutt()
      etterEscape = true
    })
    // Vanlig berøringsrulling til draget har begynt; deretter ruller bare kanten.
    const hindreRull = (e: TouchEvent) => {
      if (dra && e.cancelable) e.preventDefault()
    }
    const meny = (e: Event) => {
      if (trykk?.beroring || dra) e.preventDefault()
    }
    document.addEventListener('pointerdown', ned)
    window.addEventListener('pointermove', beveg, { passive: false })
    window.addEventListener('pointerup', opp)
    window.addEventListener('pointercancel', avbrutt)
    window.addEventListener('blur', avbrutt)
    window.addEventListener('click', klikk, true)
    document.addEventListener('touchmove', hindreRull, { passive: false })
    document.addEventListener('contextmenu', meny)
    return () => {
      rydd()
      document.removeEventListener('pointerdown', ned)
      window.removeEventListener('pointermove', beveg)
      window.removeEventListener('pointerup', opp)
      window.removeEventListener('pointercancel', avbrutt)
      window.removeEventListener('blur', avbrutt)
      window.removeEventListener('click', klikk, true)
      avmeld()
      document.removeEventListener('touchmove', hindreRull)
      document.removeEventListener('contextmenu', meny)
    }
  }, [kanFlytteNoe])

  // --- Tastaturet og klikk på målet ----------------------------------------------------------------
  // `start`: piltastene flytter målet mellom cellene, Enter (eller et klikk på et mål) slipper der, Escape avbryter.
  const tastMal = useRef<HTMLElement | null>(null)
  const beskriv = useCallback(
    (el: HTMLElement, x: Slipp | null) => {
      const m = malFra(el)
      if (!m) return ''
      const hvor = [m.target.personId ? navn(m.target.personId) : '', dato.kort(m.target.date)].filter(Boolean).join(', ')
      return x?.type === 'nei' ? `${hvor}. Ikke mulig: ${x.grunn}` : x?.type === 'valg' ? `${hvor}. Gir valg.` : hvor
    },
    [navn],
  )

  useEffect(() => {
    if (!tast) return
    const kilde = tast
    const rot = document.documentElement
    rot.setAttribute('data-velger-mal', '')
    if (lag.current) lag.current.dataset.modus = 'tast'

    const velg = (el: HTMLElement | null, fokus: boolean) => {
      tastMal.current?.removeAttribute('data-tastmal')
      tastMal.current = el
      if (!el) return fn.current.merking.merk(null, null)
      el.setAttribute('data-tastmal', '')
      if (fokus && fokuserbar(el)) el.focus({ preventScroll: true })
      if (fokus) el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      // En fast navnekolonne (data-rull) dekker ikke målet.
      const felt = fokus ? el.closest<HTMLElement>('[data-rull]') : null
      if (felt) {
        const venstre = el.getBoundingClientRect().left - felt.getBoundingClientRect().left
        const navnekolonne = Number(felt.dataset.rull) || 0
        if (venstre < navnekolonne) felt.scrollLeft -= navnekolonne - venstre + 8
      }
      const x = fn.current.merking.merk(el, kilde, true)
      settKunngjoring(beskriv(el, x))
    }

    // Start i cellen statusen står i: kilden der den kan dras, ellers cellen for medarbeideren og datoen (dagene i en
    // pille i uka og tidslinjen dras ikke hver for seg), og for en periode dagen den ble åpnet på (#923). Den første
    // cellen i visningen bare når ingen av dem finnes.
    const s = live.current.state
    const e = kilde.kind === 'entry' ? s.entries.find((x) => x.id === kilde.entryId) : undefined
    const fraKilde = () => {
      if (kilde.kind === 'periode') return null
      for (const el of document.querySelectorAll<HTMLElement>('[data-flytt]')) {
        const k = kildeFra(el)
        if (k?.el === el && k.kilde.kind === 'entry' && k.kilde.entryId === kilde.entryId) return malFra(el)?.el ?? null
      }
      return null
    }
    // En periode begynner i dagen som havner på målet (første dag, #926), ellers i dagen som er åpnet, når den ikke vises.
    const celler =
      kilde.kind === 'periode'
        ? [kilde.grep, kilde.apnet].map((date) => ({
            personId: kilde.personId,
            date,
          }))
        : [e ? { personId: e.personId, date: e.date } : null]
    const forste = fraKilde() ?? celler.reduce<HTMLElement | null>((el, c) => el ?? (c ? (malFor(c.personId, c.date)?.el ?? null) : null), null) ?? alleMal()[0]?.el ?? null
    velg(forste, true)
    const hva = tastnavn(kilde, s, navn)
    settKunngjoring(`Flytter ${hva}. Piltastene velger mål, Enter slipper, Escape avbryter.`)

    const slippHer = (el: HTMLElement, punkt?: Punkt) => {
      const m = malFra(el)
      if (!m) return
      const r = el.getBoundingClientRect()
      fn.current.slipp(kilde, m, punkt ?? { x: r.left + r.width / 2, y: r.bottom }, !punkt)
    }
    // Escape avbryter flyttingen før alt annet (`escape.ts`, nivået `drag`), også med fokus på «Avbryt», men ikke
    // mens valgene står åpne (da lukker den dem, lagstakken) eller fokus står i et felt.
    const avmeld = meldPaaEscape('drag', () => {
      if (live.current.dialog || skrivesIFelt()) return false
      avslutt()
      settKunngjoring('Flyttingen er avbrutt. Ingenting er endret.')
    })
    const tastNed = (ev: KeyboardEvent) => {
      if (live.current.dialog || ev.ctrlKey || ev.metaKey || ev.altKey || tarEgneTaster(ev.target)) return
      if (erPiltast(ev.key)) {
        ev.preventDefault()
        ev.stopPropagation()
        const alle = alleMal()
        const her = tastMal.current ? alle.findIndex((m) => m.el === tastMal.current) : -1
        const neste =
          her < 0
            ? 0
            : naboMal(
                alle.map((m) => m.target),
                her,
                ev.key,
              )
        if (alle[neste] && neste !== her) velg(alle[neste]!.el, true)
      } else if ((ev.key === 'Enter' || (ev.key === ' ' && !erPanoreringstast(ev))) && tastMal.current) {
        // I tidslinjen er mellomrom håndverktøyet (#899); der slipper bare Enter.
        ev.preventDefault()
        ev.stopPropagation()
        slippHer(tastMal.current)
      }
    }
    const klikk = (ev: MouseEvent) => {
      const m = malFra(ev.target as Element)
      // Et klikk med håndverktøyet (mellomrom holdt, #899) slipper ikke.
      if (!m || live.current.dialog || panorererNa()) return
      ev.preventDefault()
      ev.stopPropagation()
      velg(m.el, false)
      slippHer(m.el, { x: ev.clientX, y: ev.clientY })
    }
    // Med mus markeres målet under pekeren, som under dra, men først når musen faktisk er flyttet (#923):
    // når boblen lukkes, sender nettleseren pointerover/pointermove for det som nå ligger under en musepeker
    // som står stille, og da skulle målet hoppe fra dagen som er åpnet til en tilfeldig celle.
    let ro: Punkt | null = null
    let fulgt = false
    const folg = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse' || live.current.dialog) return
      const m = malFra(ev.target as Element)
      if (m && m.el !== tastMal.current) velg(m.el, false)
    }
    const over = (ev: PointerEvent) => {
      if (fulgt) folg(ev)
    }
    const beveg = (ev: PointerEvent) => {
      if (fulgt || ev.pointerType !== 'mouse') return
      const her = { x: ev.clientX, y: ev.clientY }
      ro ??= her
      if (!ev.movementX && !ev.movementY && Math.hypot(her.x - ro.x, her.y - ro.y) < MUSEROM) return
      fulgt = true
      folg(ev)
    }
    const fokus = (ev: FocusEvent) => {
      const m = malFra(ev.target as Element)
      if (m && m.el !== tastMal.current && !live.current.dialog) velg(m.el, false)
    }
    const plasser = () => fn.current.merking.plasser()
    window.addEventListener('keydown', tastNed, true)
    window.addEventListener('click', klikk, true)
    document.addEventListener('pointerover', over)
    document.addEventListener('pointermove', beveg)
    document.addEventListener('focusin', fokus)
    window.addEventListener('scroll', plasser, true)
    window.addEventListener('resize', plasser)
    return () => {
      avmeld()
      rot.removeAttribute('data-velger-mal')
      if (lag.current?.dataset.modus === 'tast') delete lag.current.dataset.modus
      tastMal.current?.removeAttribute('data-tastmal')
      tastMal.current = null
      fn.current.merking.merk(null, null)
      window.removeEventListener('keydown', tastNed, true)
      window.removeEventListener('click', klikk, true)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointermove', beveg)
      document.removeEventListener('focusin', fokus)
      window.removeEventListener('scroll', plasser, true)
      window.removeEventListener('resize', plasser)
    }
  }, [tast, avslutt, beskriv, navn])

  // Endres kalenderen imens (sanntid, angre), vurderes det markerte målet på nytt.
  useEffect(() => {
    const m = merket.current
    const k = draKilde.current ?? tast
    if (m && k) merking.merk(m.el, k, true)
  }, [state, tast, merking])

  const start = useCallback(
    (x: string | Periodeflyttkilde) => {
      const k: Tastkilde = typeof x === 'string' ? { kind: 'entry', entryId: x } : x
      const sperre = fn.current.flyttesperre(k)
      if (sperre) return notify(sperre, 'error')
      settDialog(null)
      settTast(k)
    },
    [notify],
  )
  const avbryt = useCallback(() => {
    avslutt()
    settKunngjoring('Flyttingen er avbrutt. Ingenting er endret.')
  }, [avslutt])
  const verdi = useMemo<Flytting>(
    () => ({
      aktiv: tast?.kind === 'entry' ? tast.entryId : null,
      start,
      avbryt,
    }),
    [tast, start, avbryt],
  )

  const hva = tast ? tastnavn(tast, state, navn) : ''

  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {tast && !dialog
        ? createPortal(
            <div className="flyttlinje" role="region" aria-label="Flytting">
              <KIkon navn="flytt" />
              <span className="flyttlinje__tekst">Velg hvor {hva} skal flyttes</span>
              <Knapp onClick={avbryt} aria-keyshortcuts="Escape">
                Avbryt
              </Knapp>
            </div>,
            document.body,
          )
        : null}
      {dialog ? <Valgboble dialog={dialog} onVelg={(v) => velgValg(dialog, v)} onLukk={avbryt} /> : null}
      {createPortal(
        <>
          <div className="kun-skjermleser" role="status" aria-live="polite">
            {kunngjoring}
          </div>
          <div className="flyttlag" ref={lag} aria-hidden="true">
            <div className="flyttkort" ref={kortRamme}>
              <div ref={kortPlass} />
            </div>
            <span className="slippmerke" ref={merke} hidden />
            <div className="boble slippboble" ref={boble} hidden>
              <p className="slippboble__tittel">Ikke mulig</p>
              <p ref={bobleTekst} />
              <span className="boble__pil" />
            </div>
            <svg className="flyttmarkor" ref={markor} width="1" height="1" overflow="visible">
              <path d={`M0 0 L${-MARKOR.lengde} -6 Q${-MARKOR.lengde - 5} 0 ${-MARKOR.lengde} 6 Z`} />
            </svg>
          </div>
        </>,
        document.body,
      )}
    </Kontekst.Provider>
  )
}

/**
 * Valgboblen ved slipp på et opptatt mål (personal-design.md §2 og §4): ingen
 * innledning, bare valgene med konsekvensen under, og Avbryt. Opp og ned
 * flytter mellom valgene, Enter velger og Escape avbryter hele flyttingen.
 */
function Valgboble({ dialog, onVelg, onLukk }: { dialog: Dialog; onVelg: (v: Valg) => void; onLukk: () => void }) {
  const liste = useRef<HTMLDivElement>(null)
  const forste = dialog.valg.findIndex((v) => v.mulig)
  const piler = (e: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !liste.current) return
    e.preventDefault()
    const knapper = [...liste.current.querySelectorAll<HTMLButtonElement>('button')]
    const i = knapper.indexOf(document.activeElement as HTMLButtonElement)
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? knapper.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + knapper.length) % knapper.length
    knapper[n]?.focus()
  }
  return (
    <Boble
      anker={dialog.anker?.isConnected ? dialog.anker : undefined}
      x={dialog.punkt.x}
      y={dialog.punkt.y}
      etikett={dialog.etikett}
      onLukk={onLukk}
      klasse="flyttvalg-boble"
    >
      <div className="flyttvalg" ref={liste} onKeyDown={piler}>
        {dialog.endret ? <p className="flyttvalg__endret">{ENDRET}</p> : null}
        {dialog.valg.map((v, i) => (
          <button
            key={`${v.kind}-${v.motpart ?? ''}-${v.forslag ?? ''}`}
            type="button"
            className="flyttvalg__valg"
            aria-disabled={v.mulig ? undefined : true}
            data-autofocus={i === forste ? '' : undefined}
            onClick={() => v.mulig && onVelg(v)}
          >
            <KIkon navn={v.ikon} />
            <span className="flyttvalg__tekst">
              {v.tekst}
              {v.under.length ? <small>{v.under.join(' ')}</small> : null}
            </span>
          </button>
        ))}
        <button type="button" className="flyttvalg__valg" data-autofocus={forste < 0 ? '' : undefined} onClick={onLukk}>
          <KIkon navn="close" />
          <span className="flyttvalg__tekst">Avbryt</span>
        </button>
      </div>
    </Boble>
  )
}
