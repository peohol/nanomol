/**
 * Tidslinjen (A-KAL-05, #894): kalenderen som én sammenhengende, kompakt
 * matrise uten start og slutt, med faste navn og faste overskrifter og
 * vannrett rulling bakover og fremover over årsskiftene. Den erstatter
 * årsvisningen, som stanset ved arbeidsårets ender.
 *
 * - Bare noen måneder rundt det som vises, tegnes (`fra`–`til`, vinduet fra
 *   `tidslinjevindu.ts`). Når vinduet flyttes, står dagen ved venstre kant
 *   der den sto (`anker`), så nye datoer kommer til uten synlige hopp. Det
 *   samme gjelder når Helg skjules eller vises og når dataene oppdateres.
 *   Mens rullefeltet dras, flyttes ikke vinduet (#949).
 * - Dagen ved venstre kant er den synlige dagen (`synlig`): årstallet i
 *   hjørnet og hurtignavigasjonen følger den mens det rulles, og når
 *   rullingen stopper, får kalenderen den som valgt dato (`onSynlig`), så
 *   andre visninger, «I dag» og en oppdatering av appen åpner der man er.
 *   En annen dato utenfra (hurtignavigasjonen, Forrige/Neste, en annen
 *   visning) rulles fram til venstre kant, mykt når den alt er tegnet; «I dag»
 *   ruller dagen i dag til midten (`midtstill`).
 * - Når rullingen når en ende av vinduet før månedene bak den er hentet, eller
 *   et hopp venter på dem, står venteindikatoren ved den kanten
 *   (`Kantlasting`), så det synes hvorfor rullingen stopper.
 * - Overskriftene er måneder (januar med årstallet), ISO-uker (én celle over
 *   alle viste dager i uka, også over årsskiftet) og dager; et klikk åpner
 *   måneden, uka eller dagen. Årsskiftet er en diskret loddrett linje
 *   (`aarsskifte`). Månedsnavnet står fast til høyre for navnekolonnen, som
 *   bare er så bred som profilbildene og de korte navnene trenger (#701);
 *   hele navnet står i forklaringen og for skjermlesere.
 * - Statusene er avrundede kort inni cellen; Til stede ser tom ut til den
 *   får pekeren eller fokus. Siktet markerer raden og kolonnen (`sikte.ts`,
 *   #646). Tilstøtende dager i samme periode står som én pille (#843).
 *   Egen rad står øverst og er fremhevet (`data-meg`, #901).
 * - Rammen er bredere enn resten av siden (#701, `visninger.css`).
 *   Radhøyden endres ved å dra sidelengs i navnekolonnen (#943), og
 *   kolonnebredden zoomes (og tidslinjen panoreres) ved å dra i tidsradene;
 *   begge huskes på enheten (#859, `tidslinjeskala.tsx`).
 * - Med en presis peker kan perioder dras, forlenges og forkortes i
 *   håndtakene, og tomme celler markeres til en ny periode, også over
 *   årsskiftet (`data-periodegester`, #863, `periodegester/`).
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { eachDay, isoWeek, startOfWeek } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import type { Cellehandlinger } from '../cellehandlinger'
import { Avatar, KIkonknapp, Personnavn } from '../deler'
import { useKalenderbilde } from '../Kalenderdata'
import { dato, erArbeidsdag, helligdag, kortnavn, lop, megForst, udekketTekst } from '../visning'
import { AktivitetsradRutenett } from '../../aktiviteter/Kalenderaktiviteter'
import { celleklasse, Celleinnhold, cellehint, cellemal, datoEtikett, pilleklasse, pilleplasser, piltaster, useCeller, useNavnekolonne, usePilleslutter } from './celler'
import { useSikte } from './sikte'
import { KANTRULLING } from '../flytting/peker'
import { Periodegester, useFinPeker } from '../periodegester/Periodegester'
import { usePeriodeinnganger } from '../periodegester/innganger'
import { useFullside } from '../fullside'
import { useFastHode } from './rammehode'
import {
  KOLONNEBREDDE,
  RADHOYDE,
  RADHOYDE_FULLSIDE,
  Radhoydehandtak,
  skalastil,
  useNavnezoom,
  useSkala,
  useTilpassetHoyde,
  useZoomOgPanorering,
} from './tidslinjeskala'
import { Ventefelt } from '../../../components/venting/Ventefelt'
import { useRullefeltdrag, type Tidsrom, type Vinduslasting } from './tidslinjevindu'

// --- Den synlige dagen -----------------------------------------------------------------------

/** En verdi som endres uten at React tegner tidslinjen på nytt; bare de som leser den, tegnes. */
export interface Kilde<T> {
  hent: () => T
  sett: (v: T) => void
  lytt: (f: () => void) => () => void
}

export function lagKilde<T>(start: T): Kilde<T> {
  let verdi = start
  const lyttere = new Set<() => void>()
  return {
    hent: () => verdi,
    sett: (v) => {
      if (v === verdi) return
      verdi = v
      for (const f of lyttere) f()
    },
    lytt: (f) => {
      lyttere.add(f)
      return () => lyttere.delete(f)
    },
  }
}

/** Det `velg` gir av kilden; tegnes bare på nytt når det endres. */
function useKilde<T, U>(k: Kilde<T>, velg: (v: T) => U): U {
  return useSyncExternalStore(k.lytt, () => velg(k.hent()))
}

/**
 * Avstanden fra navnekolonnen til dagen en dato rulles til, og som regnes som den synlige, i px: utenfor sonen der et
 * drag ruller (`KANTRULLING`), så starten av en periode man har gått til, kan dras uten at tidslinjen ruller.
 */
const KANT = KANTRULLING.sone
/** Den synlige dagen måles så langt inn forbi `KANT`, så avrundingen av rullingen ikke gir dagen før. */
const SLINGRING = 4
/** Rullingen regnes som ferdig når den har stått stille så lenge. */
const STILLE_MS = 150

/** Rullingen står ved en ende (-1 venstre, 1 høyre) når det er mindre enn så mye igjen dit, i px. */
const ENDE = KANT

/** Hvilken ende av rammen rullingen står ved: -1 venstre, 1 høyre, 0 ingen (eller begge, når alt får plass). */
function endeVed(r: HTMLElement): -1 | 0 | 1 {
  const igjen = r.scrollWidth - r.clientWidth
  if (igjen <= 0) return 0
  return r.scrollLeft <= ENDE ? -1 : r.scrollLeft >= igjen - ENDE ? 1 : 0
}

/** Datooverskriften som står ved `x` (vinduets koordinater), eller den nærmeste; overskriftene står i rekkefølge. */
export function overskriftVed(r: HTMLElement, x: number): HTMLElement | null {
  const alle = r.querySelectorAll<HTMLElement>('[data-dato-hode]')
  let lav = 0
  let hoy = alle.length - 1
  // Uten oppsett (skjult, eller uten nettleser) står ingen dag noe sted.
  if (hoy < 0 || !alle[0]!.getBoundingClientRect().width) return null
  while (lav < hoy) {
    const midt = (lav + hoy) >> 1
    if (alle[midt]!.getBoundingClientRect().right <= x) lav = midt + 1
    else hoy = midt
  }
  return alle[lav]!
}

const venstrekant = (r: HTMLElement) => r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0)

// --- Tidslinjen ------------------------------------------------------------------------------

export function Tidslinje({
  fra,
  til,
  dag,
  ctx,
  onSynlig,
  onUtsnitt,
  midtstill = 0,
  laster = null,
}: {
  fra: IsoDate
  til: IsoDate
  dag: IsoDate
  ctx: Cellehandlinger
  onSynlig: (d: IsoDate) => void
  /** Det synlige, fra dagen ved venstre kant til dagen ved høyre, i hver bilderute mens det rulles (`tidslinjevindu.ts`). */
  onUtsnitt: (u: Tidsrom) => void
  /** Øker for hvert «I dag»: da rulles `dag` (dagen i dag) til midten i stedet for til venstre kant. */
  midtstill?: number
  /** Et nytt vindu som venter på data (`tidslinjevindu.ts`), eller null. */
  laster?: Vinduslasting | null
}) {
  const { today } = useKalenderbilde()
  const dager = useMemo(() => eachDay(fra, til).filter(ctx.vises), [fra, til, ctx.vises])
  // Navnekolonnen er bare så bred som nødvendig; den faste månedsoverskriften og rullingen til en dato starter til høyre for den.
  const { ramme, hjorne } = useNavnekolonne()
  const hode = useRef<HTMLTableSectionElement>(null)
  // I fullsidevisningen (#902) fyller radene høyden til radhøyden justeres for hånd, som huskes for seg, og blir aldri
  // lavere enn det (#910); ellers ruller siden loddrett, og overskriftene følger med (`useFastHode`).
  const fullside = useFullside()
  const vanligHoyde = useSkala(RADHOYDE)
  const fullHoyde = useSkala(RADHOYDE_FULLSIDE)
  const [radhoyde, lagreRadhoyde] = fullside.aktiv ? fullHoyde : vanligHoyde
  const hoydeskala = fullside.aktiv ? RADHOYDE_FULLSIDE : RADHOYDE
  const settRadhoyde = (ny: number) => {
    lagreRadhoyde(ny)
    if (fullside.aktiv) fullside.settTilpass(false)
  }
  useTilpassetHoyde(ramme, RADHOYDE_FULLSIDE, fullside.aktiv, fullside.tilpass ? null : radhoyde, radhoyde)
  // Navnekolonnen endrer radhøyden i begge visningene (#943); håndtaket under rammen står bare for tastaturet.
  useNavnezoom(ramme, hoydeskala, true, settRadhoyde)
  useFastHode(ramme, !fullside.aktiv)
  const [kolonnebredde, settKolonnebredde] = useSkala(KOLONNEBREDDE)
  useZoomOgPanorering(ramme, hode, kolonnebredde, settKolonnebredde)
  usePilleslutter(ramme)
  // Mens rullefeltet dras, står vinduet stille (#949).
  useRullefeltdrag(ramme)
  const synlig = useMemo(() => lagKilde(dag), []) // eslint-disable-line react-hooks/exhaustive-deps
  /** Enden av rammen rullingen står ved (`endeVed`); venteindikatoren står der når vinduet venter på data. */
  const ende = useMemo(() => lagKilde<-1 | 0 | 1>(0), [])
  const sistSynlig = useRef(onSynlig)
  sistSynlig.current = onSynlig
  const sistUtsnitt = useRef(onUtsnitt)
  sistUtsnitt.current = onUtsnitt

  /** Datoen kalenderen sist fikk (eller som sist ble rullet fram); en annen `dag` kommer utenfra. */
  const meldt = useRef<IsoDate | null>(null)
  /** Dagen ved venstre kant og hvor den står (px fra rammens kant), som holdes når kolonnene endres. */
  const anker = useRef<{ dato: IsoDate; x: number } | null>(null)
  const tegnet = useRef<readonly IsoDate[] | null>(null)
  /** Datoen en myk rulling er på vei til, og om den skal midt i; den rulles videre dit om vinduet flyttes underveis. */
  const paaVei = useRef<{ dato: IsoDate; midt: boolean } | null>(null)
  /** Datoen et «I dag» skal rulle til midten når den er tegnet; en annen dato utenfra avlyser det. */
  const midtVenter = useRef<IsoDate | null>(null)
  const midtNr = useRef(midtstill)
  if (midtstill !== midtNr.current) {
    midtNr.current = midtstill
    midtVenter.current = dag
  }

  /** Måler dagen ved venstre kant og hvor den står: ankeret. */
  const maalAnker = (): IsoDate | null => {
    const r = ramme.current
    const el = r && overskriftVed(r, venstrekant(r) + KANT + SLINGRING)
    if (!r || !el) return null
    anker.current = { dato: el.dataset.datoHode!, x: el.getBoundingClientRect().left - r.getBoundingClientRect().left }
    return anker.current.dato
  }

  // Kolonnene er endret (vinduet er flyttet, Helg er skjult eller vist): ankeret måles i det som står på skjermen
  // akkurat før de nye tegnes, så rullingen siden forrige bilde regnes med.
  if (tegnet.current !== null && tegnet.current !== dager) maalAnker()

  /** Måler dagen ved venstre kant (ankeret og den synlige dagen) og melder det synlige. */
  const merk = (): IsoDate | null => {
    const r = ramme.current
    if (r) ende.sett(endeVed(r))
    const d = maalAnker()
    if (!r || !d) return null
    synlig.sett(d)
    const hoyre = overskriftVed(r, r.getBoundingClientRect().left + r.clientWidth - 1)?.dataset.datoHode
    sistUtsnitt.current({ fra: d, til: hoyre && hoyre > d ? hoyre : d })
    return d
  }

  /**
   * Ruller datoen (eller den første viste dagen etter den) til like til høyre for navnekolonnen, eller med `midt` til
   * midten av det som synes til høyre for den.
   */
  const rullTil = (x: IsoDate, mykt: boolean, midt = false) => {
    const r = ramme.current
    const vist = dager.find((d) => d >= x) ?? dager[dager.length - 1]
    const el = r?.querySelector<HTMLElement>(`[data-dato-hode="${vist}"]`)
    if (!r || !el) return
    const kant = venstrekant(r)
    const plass = midt ? (r.getBoundingClientRect().left + r.clientWidth - kant - el.getBoundingClientRect().width) / 2 : KANT
    r.scrollTo?.({ left: Math.max(0, r.scrollLeft + el.getBoundingClientRect().left - kant - plass), behavior: mykt ? 'smooth' : 'auto' })
    paaVei.current = mykt ? { dato: x, midt } : null
    if (!mykt) merk()
  }

  // Før skjermen tegnes: en ny dato utenfra rulles fram når den er tegnet; ellers står dagen ved venstre kant der den
  // sto når kolonnene er endret (vinduet er flyttet, Helg er skjult eller vist).
  useLayoutEffect(() => {
    const r = ramme.current
    if (!r || !dager.length) return
    const forste = tegnet.current === null
    const nye = tegnet.current !== dager
    tegnet.current = dager
    if (midtVenter.current !== dag) midtVenter.current = null
    const midt = midtVenter.current === dag
    if ((dag !== meldt.current || midt) && dag >= dager[0]! && dag <= dager[dager.length - 1]!) {
      meldt.current = dag
      midtVenter.current = null
      rullTil(dag, !forste && !nye, midt)
      return
    }
    const a = anker.current
    if (!nye || !a) return
    const el = r.querySelector<HTMLElement>(`[data-dato-hode="${dager.find((d) => d >= a.dato) ?? dager[dager.length - 1]}"]`)
    if (!el) return
    r.scrollLeft += el.getBoundingClientRect().left - r.getBoundingClientRect().left - a.x
    // En myk rulling som var på vei et sted, stanses av at rullingen settes; den fortsetter dit.
    if (paaVei.current) rullTil(paaVei.current.dato, true, paaVei.current.midt)
    else merk()
  }, [dager, dag, midtstill]) // eslint-disable-line react-hooks/exhaustive-deps

  // Mens det rulles, følger årstallet og hurtignavigasjonen med (én måling per bilde); når rullingen stopper, får
  // kalenderen dagen.
  useEffect(() => {
    const r = ramme.current
    if (!r) return
    let bilde = 0
    let stille = 0
    const ferdig = () => {
      paaVei.current = null
      const d = merk()
      if (!d || d === meldt.current) return
      meldt.current = d
      sistSynlig.current(d)
    }
    const rull = () => {
      if (!bilde)
        bilde = requestAnimationFrame(() => {
          bilde = 0
          merk()
        })
      window.clearTimeout(stille)
      stille = window.setTimeout(ferdig, STILLE_MS)
    }
    r.addEventListener('scroll', rull, { passive: true })
    return () => {
      r.removeEventListener('scroll', rull)
      cancelAnimationFrame(bilde)
      window.clearTimeout(stille)
    }
  }, [ramme]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="tidslinjevisning">
      {/* I fullsidevisningen står hurtignavigasjonen i skuffen under listen (#902). */}
      {fullside.hurtigplass ? (
        createPortal(<Hurtignavigasjon synlig={synlig} today={today} gaa={(d) => ctx.gaa('tidslinje', d)} />, fullside.hurtigplass)
      ) : (
        <div className="tidslinje__verktoy">
          <Hurtignavigasjon synlig={synlig} today={today} gaa={(d) => ctx.gaa('tidslinje', d)} />
        </div>
      )}
      <div className="rutenett-flate tidslinje__flate">
        <div
          className="rutenett-ramme tidslinje__ramme"
          ref={ramme}
          data-rull="0"
          style={skalastil([RADHOYDE, radhoyde], [KOLONNEBREDDE, kolonnebredde])}
        >
          <Tidsrutenett dager={dager} ctx={ctx} ramme={ramme} hode={hode} hjorne={hjorne} synlig={synlig} />
        </div>
        <Kantlasting laster={laster} ende={ende} ramme={ramme} hode={hode} />
        <Radhoydehandtak ramme={ramme} verdi={radhoyde} lagre={settRadhoyde} skala={hoydeskala} />
      </div>
    </div>
  )
}

// --- Venteindikatoren ved kanten ----------------------------------------------------------------

/**
 * Venteindikatoren ved kanten der tidslinjen henter flere måneder: når rullingen har nådd den enden av vinduet, eller
 * med en gang ved et hopp (som «I dag» langt unna). Den dekker bare dagene, under overskriftene og til høyre for
 * navnekolonnen, og tar ikke imot trykk; `Ventefelt` viser den først etter en kort stund, så rask henting ikke blinker.
 */
function Kantlasting({
  laster,
  ende,
  ramme,
  hode,
}: {
  laster: Vinduslasting | null
  ende: Kilde<-1 | 0 | 1>
  ramme: RefObject<HTMLDivElement>
  hode: RefObject<HTMLTableSectionElement>
}) {
  const ved = useKilde(ende, (e) => e)
  if (!laster || (!laster.hopp && ved !== laster.retning)) return null
  const r = ramme.current
  // Under overskriftene, til høyre for navnekolonnen og over rullefeltet.
  const stil = {
    '--kantlasting-topp': `${hode.current?.offsetHeight ?? 0}px`,
    '--kantlasting-navn': `${Number(r?.dataset.rull) || 0}px`,
    '--kantlasting-bunn': `${r ? Math.max(0, r.offsetHeight - r.clientHeight - 2 * r.clientTop) : 0}px`,
  } as CSSProperties
  return (
    <div className="tidslinje__lasting" data-side={laster.retning < 0 ? 'venstre' : 'hoyre'} style={stil}>
      <Ventefelt tekst={laster.retning < 0 ? 'Henter tidligere måneder …' : 'Henter senere måneder …'} className="tidslinje__lastefelt" />
    </div>
  )
}

// --- Hurtignavigasjonen og årstallet ----------------------------------------------------------

const MANEDER = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const

/**
 * Hopp til en måned i et år: årsvelgeren blar mellom årene uten å rulle, og en
 * måned rulles fram. Året følger tidslinjen når den rulles inn i et annet år.
 * Måneden som vises, er markert (`aria-current`), og denne måneden har
 * aksentstreken som før.
 */
function Hurtignavigasjon({ synlig, today, gaa }: { synlig: Kilde<IsoDate>; today: IsoDate; gaa: (d: IsoDate) => void }) {
  const vistMnd = useKilde(synlig, (d) => d.slice(0, 7))
  const vistAar = Number(vistMnd.slice(0, 4))
  const [aar, settAar] = useState(vistAar)
  useEffect(() => settAar(vistAar), [vistAar])
  return (
    <div className="tidslinje__hopp" role="group" aria-label="Hopp til måned">
      <div className="tidslinje__aarvalg">
        <KIkonknapp ikon="chev" data-pilretning="forrige" etikett={`Forrige år (${aar - 1})`} onClick={() => settAar((a) => a - 1)} />
        <span className="tidslinje__aarvalgtall" aria-live="polite">
          {aar}
        </span>
        <KIkonknapp ikon="chev" etikett={`Neste år (${aar + 1})`} onClick={() => settAar((a) => a + 1)} />
      </div>
      <div className="tidslinje__maneder">
        {MANEDER.map((m) => {
          const forste = `${aar}-${m}-01`
          const nokkel = forste.slice(0, 7)
          return (
            <button
              key={m}
              type="button"
              className="filterpille"
              aria-current={nokkel === vistMnd ? 'date' : undefined}
              aria-label={`Gå til ${dato.mnd(forste).toLowerCase()}`}
              data-denne={nokkel === today.slice(0, 7) ? '' : undefined}
              onClick={() => gaa(forste)}
            >
              {dato.mndKort(forste)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Året ved venstre kant, i hjørnet over navnene; ruller inn når det skifter. */
function Hjorneaar({ synlig }: { synlig: Kilde<IsoDate> }) {
  const aar = useKilde(synlig, (d) => d.slice(0, 4))
  return (
    <span className="tidslinje__aar" key={aar} aria-hidden="true">
      {aar}
    </span>
  )
}

// --- Rutenettet --------------------------------------------------------------------------------

/**
 * Selve rutenettet. Det tegnes bare på nytt når dagene eller kalenderen endres,
 * ikke når tidslinjen rulles eller den synlige dagen meldes.
 */
const Tidsrutenett = memo(function Tidsrutenett({
  dager,
  ctx,
  ramme,
  hode,
  hjorne,
  synlig,
}: {
  dager: readonly IsoDate[]
  ctx: Cellehandlinger
  ramme: RefObject<HTMLDivElement>
  hode: RefObject<HTMLTableSectionElement>
  hjorne: RefObject<HTMLTableCellElement>
  synlig: Kilde<IsoDate>
}) {
  const { state, today, meg } = useKalenderbilde()
  const tabell = useRef<HTMLTableElement>(null)
  useSikte(tabell)
  const denneUka = startOfWeek(today)
  const maneder = useMemo(() => lop(dager, (x) => x.slice(0, 7)), [dager])
  const uker = useMemo(() => lop(dager, startOfWeek), [dager])
  const ukestart = useMemo(() => new Set(uker.map((u) => u.forste)), [uker])
  // Den første viste dagen i hvert nytt år: der står årsskiftelinjen.
  const aarstart = useMemo(() => new Set(dager.filter((x, i) => i > 0 && x.slice(0, 4) !== dager[i - 1]!.slice(0, 4))), [dager])
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  // Egen rad øverst (#901).
  const folk = useMemo(() => megForst(ctx.folk, meg), [ctx.folk, meg])
  const celle = useCeller(ctx)
  // Musegestene for perioder (#863): bare med en presis peker, og bare når planen og dialogene finnes.
  const innganger = usePeriodeinnganger()
  const gester = useFinPeker() && !!innganger
  const { dekning } = ctx
  const dagene = useMemo(
    () =>
      new Map(
        dager.map((x) => {
          const rules = rulesForDate(state, x, today)
          return [x, { dk: dekning(x), fri: helligdag(rules, x), arbeidsdag: erArbeidsdag(rules, x) }]
        }),
      ),
    [dager, state, today, dekning],
  )
  // Én celle tas med Tab (dagens kolonne når den vises); piltastene tar resten.
  const startKol = Math.max(0, dager.indexOf(today))
  const kolonne = (x: IsoDate) => [startOfWeek(x) === denneUka ? 'denne-uka' : '', ukestart.has(x) ? 'ukestart' : '', aarstart.has(x) ? 'aarsskifte' : '']
  const forste = dager[0]
  const siste = dager[dager.length - 1]

  return (
    <>
      <table
        ref={tabell}
        className="rutenett rutenett--tidslinje"
        onKeyDown={piltaster}
        aria-label={forste && siste ? `Tidslinje, ${dato.dagMnd(forste)} ${forste.slice(0, 4)} til ${dato.dagMnd(siste)} ${siste.slice(0, 4)}` : 'Tidslinje'}
      >
        <thead ref={hode} className="tidslinje__tid">
          <tr>
            <th className="rutenett__hjorne" rowSpan={3} ref={hjorne}>
              <span className="kun-skjermleser">Medarbeider</span>
              <Hjorneaar synlig={synlig} />
            </th>
            {maneder.map((m) => {
              const januar = m.forste.slice(5, 7) === '01'
              return (
                <th key={m.nokkel} colSpan={m.antall} className={`tidslinje__mnd${aarstart.has(m.forste) ? ' aarsskifte' : ''}`} scope="colgroup">
                  <button type="button" className="tidslinje__mndknapp fast-overskrift" onClick={() => ctx.gaa('maned', m.forste)} aria-label={dato.mnd(m.forste)}>
                    {januar ? dato.mnd(m.forste) : dato.mndNavn(m.forste)}
                  </button>
                </th>
              )
            })}
          </tr>
          <tr>
            {uker.map((u) => {
              const denne = u.nokkel === denneUka
              return (
                <th key={u.nokkel} colSpan={u.antall} className={`tidslinje__uke ukestart${denne ? ' denne-uka' : ''}`} scope="colgroup">
                  <button
                    type="button"
                    className="tidslinje__ukeknapp"
                    onClick={() => ctx.gaa('uke', u.forste)}
                    aria-label={`Uke ${isoWeek(u.forste)}${denne ? ', denne uka' : ''}`}
                  >
                    {isoWeek(u.forste)}
                  </button>
                </th>
              )
            })}
          </tr>
          <tr>
            {dager.map((x) => {
              const { dk, fri, arbeidsdag } = dagene.get(x)!
              const klasse = ['tidslinje__dato', x === today ? 'idag' : '', arbeidsdag ? '' : 'fridag', ...kolonne(x)]
              return (
                <th
                  key={x}
                  scope="col"
                  data-dato-hode={x}
                  className={klasse.filter(Boolean).join(' ')}
                  aria-current={x === today ? 'date' : undefined}
                  data-udekket={dk.udekket.length ? '' : undefined}
                  data-bemanning={dk.bemanning?.niva}
                >
                  <button
                    type="button"
                    className="tidslinje__dagknapp"
                    data-idag-fokus={x === today ? '' : undefined}
                    onClick={() => ctx.gaa('dag', x)}
                    data-hint={[dato.langAar(x), fri, udekketTekst(dk)].filter(Boolean).join('\n')}
                    aria-label={datoEtikett(x, dk)}
                  >
                    <span>{Number(x.slice(8))}</span>
                    <small>{dato.ukedagKort(x)[0]}</small>
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          <AktivitetsradRutenett dager={dager} kompakt klasse={(x) => [x === today ? 'idag' : '', ...kolonne(x)].filter(Boolean).join(' ')} />
          {folk.map((p, r) => {
            const infos = dager.map((x) => celle(p, x))
            const plasser = pilleplasser(infos, dager, p.id, ctx, today)
            return (
              <tr key={p.id} data-meg={p.id === meg ? '' : undefined} data-periodegester={gester ? '' : undefined}>
                <th scope="row" className="radhode" data-hint={p.name}>
                  <Avatar navn={p.name} id={p.id} liten />
                  <Personnavn navn={p.name} kort={navn.get(p.id)} />
                </th>
                {dager.map((x, k) => {
                  const info = infos[k]!
                  const pille = plasser.get(k)
                  return (
                    <td
                      key={x}
                      className={[celleklasse(info, x, today, startOfWeek(x) === denneUka), ukestart.has(x) ? 'ukestart' : '', aarstart.has(x) ? 'aarsskifte' : '', pilleklasse(pille)]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <button
                        className={pille ? 'celle celle--tidslinje celle--pille' : 'celle celle--tidslinje'}
                        {...cellemal(p, x, info, ctx, { rad: r, kol: k, tabbar: r === 0 && k === startKol, hint: cellehint(info, { kompakt: true, pille }, ctx) })}
                      >
                        <Celleinnhold info={info} ctx={ctx} kompakt pille={pille} />
                      </button>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
      {gester && innganger ? <Periodegester ramme={ramme} dager={dager} ctx={ctx} celle={celle} innganger={innganger} /> : null}
      {!ctx.folk.length ? <p className="kal__tom">Ingen medarbeidere å vise.</p> : null}
    </>
  )
})
