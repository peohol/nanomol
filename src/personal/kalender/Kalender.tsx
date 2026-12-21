/**
 * Kalenderen (personal-design.md §4, docs/personal.md §8.8): dag, uke, måned
 * og tidslinjen med felles verktøylinje, filtre, statusboblen, flervalg og
 * flytting, slik prototypen viser dem. Visningene står i `visninger/`,
 * statusboblen og flervalget i `Statusboble.tsx` og `Flervalgslinje.tsx`, og
 * flyttingen i `flytting/`; her står det som binder dem sammen.
 *
 * Valget av visning og filtrene lagres på kontoen (`visningsvalg.ts`), datoen
 * i fanen (`husk.ts`): går brukeren ut av Personal og inn igjen, står
 * kalenderen der den sto (#925). Første gang i fanen åpner den på i dag.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { statusFamily } from '@delt/personal/catalog'
import { can } from '@delt/personal/permissions'
import { startOfWeek } from '@delt/personal/dates'
import { entryAt, type Cell } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { Trinnbryter } from '../../components/Trinnbryter'
import { useHusket } from '../husk'
import { AktivitetsstatusProvider } from '../aktiviteter/Aktivitetsstatus'
import { useAktivitetsstatuser } from '../aktiviteter/aktivitetsstatuskontekst'
import { Aktivitetskilde, useAktivitetsflate } from '../aktiviteter/Kalenderaktiviteter'
import type { Faneinnhold } from '../faner'
import type { Cellehandlinger, Klikkvalg } from './cellehandlinger'
import { useForlop } from './forlop'
import { Angreknapper, Hentestatus, KIkon, Periodenavigasjon, useAngreTaster, usePeriodetaster, useSmal, Visknapp } from './deler'
import { Filtervalg } from './Filtervalg'
import { Flervalgslinje } from './Flervalgslinje'
import { FullsideKontekst, Fullsideknapp, Fullsidelist, Kalendergrense, useFullsidevisning } from './fullside'
import { FlyttProvider } from './flytting/Flytting'
import { VaktbytteProvider } from '../foresporsler/Vaktbytte'
import { useKalender } from './Kalenderdata'
import { useKladd } from './Kladdlag'
import { Oppstartslinje } from './Oppstartslinje'
import { Kalenderramme } from './Kalenderramme'
import { useKalenderEscape } from './escape'
import { useOmradetrykk } from './omradetrykk'
import { usePanoreringsmodus } from './panorering'
import { useLagring, valgtRegistrering } from './redigering'
import { useRett } from './rett'
import { Statusboble } from './Statusboble'
import { Dagvisning } from './visninger/Dagvisning'
import { Tidslinje } from './visninger/Tidslinje'
import { useTidslinjevindu, type Tidsrom } from './visninger/tidslinjevindu'
import { Manedsvisning } from './visninger/Manedsvisning'
import { iDagMaal, radenTil } from './visninger/celler'
import { Ukevisning } from './visninger/Ukevisning'
import { dekningFor, erHelg, hentetidsrom, naviger, omrade, periode, periodefolk, VISNINGER, type Rutecelle, type Visning } from './visning'
import { useVisningsvalg } from './visningsvalg'
import { Gjentakelsesknapp } from '../gjentakelse/Gjentakelsesliste'
import { SerieredigeringProvider } from '../gjentakelse/Serieredigering'
import { PeriodeflytProvider } from '../perioder/Periodeflyt'
import { Endringshistorikkknapp, HistorikkProvider } from '../historikk/Historikkflyt'
import { Abonnementsknapp } from '../abonnement/Abonnement'
import { useSerieredigering } from '../gjentakelse/serieredigeringskontekst'
import './kalender.css'
import { Ventefelt } from '../../components/venting/Ventefelt'

/** Kalender-fanen: dataene for fagmiljøet rundt selve kalenderen. */
export function Kalenderside({ dag, dagApnet, ...innhold }: Faneinnhold) {
  return (
    <Kalendergrense>
      <Kalenderramme {...innhold}>
        <Aktivitetskilde fagmiljo={innhold.fagmiljo.id} grunnlag={innhold.grunnlag}>
          {/* Flyttingen spør om omfanget for en forekomst i en gjentakelse (#945), så den står inni serieredigeringen. */}
          <AktivitetsstatusProvider>
            <SerieredigeringProvider>
              {/* «Gi bort vakten» og «Bytt vakt» (#1242): utenfor flyttingen, som drar en egen vakt til et bytte. */}
              <VaktbytteProvider>
                <FlyttProvider>
                  <PeriodeflytProvider>
                    {/* Gjenopprettingen i historikken er en periodeendring (#957), så den står inni periodeflyten. */}
                    <HistorikkProvider grunnlag={innhold.grunnlag}>
                      <Kalender apneDag={dag} dagApnet={dagApnet} ferieansvarlig={!!innhold.grunnlag.ferieansvarlig} />
                    </HistorikkProvider>
                  </PeriodeflytProvider>
                </FlyttProvider>
              </VaktbytteProvider>
            </SerieredigeringProvider>
          </AktivitetsstatusProvider>
        </Aktivitetskilde>
      </Kalenderramme>
    </Kalendergrense>
  )
}

/** Tastene som bytter visning: hurtigtastene i `VISNINGER`. */
const TASTER: Record<string, Visning | undefined> = Object.fromEntries(VISNINGER.map((v) => [v.tast.toLowerCase(), v.verdi]))

/** Hvilken celle boblen står ved. */
interface Apen {
  personId?: string
  dato: IsoDate
  anker: HTMLElement | null
  /** Registreringen som ble trykket, når dagen har flere (#1028). */
  oppforing?: string
}

/**
 * Fokuser og vis dagens dato, midt i det som synes til høyre for en fast navnekolonne (#974): i raden til medarbeideren
 * som sist hadde fokus når den vises, ellers datoen (A-DAG-03). Synes den alt, rulles ingenting her: tidslinjen ruller
 * den selv mykt til midten, og i Chromium stanser `scrollIntoView` en myk rulling i rammen for godt, også når den ikke
 * flytter noe. Står den utenfor, settes den midt i med det samme.
 */
function fokuserIDag(rot: HTMLElement | null, rad: string | null, iDag: IsoDate) {
  const el = rot && iDagMaal(rot, rad, iDag)
  if (!el) return
  const ramme = el.closest<HTMLElement>('[data-rull]')
  if (!ramme) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    el.focus({ preventScroll: true })
    return
  }
  const navn = Number(ramme.dataset.rull) || 0
  const b = el.getBoundingClientRect()
  const r = ramme.getBoundingClientRect()
  const venstre = b.left - r.left
  const vannrett = venstre >= navn && venstre <= ramme.clientWidth - el.offsetWidth
  const loddrett = b.top >= Math.max(0, r.top) && b.bottom <= Math.min(window.innerHeight, r.bottom)
  if (!vannrett || !loddrett) {
    const midt = ramme.scrollLeft + venstre - navn - (ramme.clientWidth - navn - el.offsetWidth) / 2
    if (!loddrett) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    ramme.scrollLeft = Math.max(0, midt)
  }
  el.focus({ preventScroll: true })
}

/**
 * Kalenderen. `apneDag` (fra forsiden og «Min plan», `#/personal/kalender/dag/…`)
 * åpner den dagen i dagsvisningen; `dagApnet` sier at det er gjort.
 */
export function Kalender({
  apneDag,
  dagApnet,
  ferieansvarlig = false,
}: {
  apneDag?: IsoDate
  dagApnet?: () => void
  ferieansvarlig?: boolean
} = {}) {
  const data = useKalender()
  const { state, role, today, notify, fagmiljo, aktivPaa, venterad } = data
  const planlegger = can(role, 'editCalendar')
  const rett = useRett()
  const { fjern } = useLagring()
  const serie = useSerieredigering()
  const aktivitetsstatus = useAktivitetsstatuser()
  const smal = useSmal()
  const [valg, endreValg] = useVisningsvalg(fagmiljo)
  // Datoen og om en dag åpnet fra en lenke vises, huskes når brukeren går ut av Personal og inn igjen (#925).
  const [valgtDato, settDato] = useHusket<IsoDate>(`personal.kalender.${fagmiljo}.dato`, today)
  // En dag åpnet fra en lenke vises i dagsvisningen uten å endre visningen brukeren har valgt
  // (den lagres på kontoen); neste valg av visning gjelder igjen.
  const [lenkedag, settLenkedag] = useHusket<boolean>(`personal.kalender.${fagmiljo}.lenkedag`, false)
  const [apen, settApen] = useState<Apen | null>(null)
  const [flervalgPa, settFlervalg] = useState(false)
  const [valgte, settValgte] = useState<Cell[]>([])
  const [fokus, settFokus] = useState(0)
  /** Et I dag (knappen eller T) som venter på at dagens celle er tegnet; fokuseres én gang, og annen navigasjon avlyser det. */
  const venterIDag = useRef(false)
  const rot = useRef<HTMLDivElement>(null)
  /** Medarbeideren i raden som sist hadde fokus i rutenettet; I dag blir i raden (A-DAG-03). */
  const sisteRad = useRef<string | null>(null)
  useAngreTaster()
  const valgtVisning: Visning = lenkedag ? 'dag' : valg.visning
  // På smale flater er uka en dagsliste: rutenettet blir aldri en presset matrise.
  const visning: Visning = smal && valgtVisning === 'uke' ? 'dag' : valgtVisning
  // Fullsidevisningen (#902): den samme kalenderen over hele vinduet.
  const fullside = useFullsidevisning(fagmiljo, visning, rot)
  const fullsidePa = fullside.verdi.aktiv
  const settFullside = fullside.settAktiv
  const filter = valg.filter
  const visHelg = filter.helg ?? !state.unit.hideWeekendsByDefault
  const p = periode(visning, valgtDato)
  // Tidslinjen (#894) tegner et vindu rundt den synlige dagen og henter månedene rundt det på forhånd; de andre
  // visningene henter det de viser.
  const tidslinje = useTidslinjevindu(valgtDato, data.hentet, visning === 'tidslinje')
  const rom = visning === 'tidslinje' ? (tidslinje.vist ?? tidslinje.hent) : hentetidsrom(visning, p)
  const hent = visning === 'tidslinje' ? tidslinje.hent : rom
  useEffect(() => data.vis(hent.fra, hent.til), [data.vis, hent.fra, hent.til]) // eslint-disable-line react-hooks/exhaustive-deps
  // De felles aktivitetene for det samme tidsrommet, når de finnes (#701).
  const aktivitetsrom = visning === 'tidslinje' ? tidslinje.aktiviteter : rom
  const visAktiviteter = useAktivitetsflate()?.vis
  useEffect(() => visAktiviteter?.(aktivitetsrom.fra, aktivitetsrom.til), [visAktiviteter, aktivitetsrom.fra, aktivitetsrom.til])
  const klar = (visning !== 'tidslinje' || !!tidslinje.vist) && data.hentet(rom.fra, rom.til)
  // I tidslinjen peker «I dag» mot dagen i dag etter det som faktisk synes, ikke måneden ved venstre kant (tittelen):
  // etter «I dag» står dagen midt i, og måneden ved venstre kant kan være en annen.
  const [iDagSide, settIDagSide] = useState<'forrige' | 'neste' | null>(null)
  const meldUtsnitt = useCallback(
    (u: Tidsrom) => {
      tidslinje.meld(u)
      settIDagSide(today < u.fra ? 'forrige' : today > u.til ? 'neste' : null)
    },
    [tidslinje.meld, today], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const folk = useMemo(() => periodefolk(state, rom.fra, rom.til, today, aktivPaa, venterad), [state, rom.fra, rom.til, today, aktivPaa, venterad])
  const synlige = useMemo(() => folk.filter((x) => !filter.skjult.includes(x.id)), [folk, filter.skjult])

  const til = useCallback(
    (v: Visning, d: IsoDate) => {
      venterIDag.current = false
      settDato(d)
      if (v === valgtVisning) return
      settLenkedag(false)
      if (v !== valg.visning) endreValg((x) => ({ ...x, visning: v }))
    },
    [settDato, valgtVisning, valg.visning, settLenkedag, endreValg],
  )
  useEffect(() => {
    if (!apneDag) return
    settDato(apneDag)
    settLenkedag(true)
    dagApnet?.()
  }, [apneDag]) // eslint-disable-line react-hooks/exhaustive-deps
  // Dagens dato vises alltid, også når helgen er skjult (I dag og T).
  const vises = useCallback((x: IsoDate) => visHelg || x === today || !erHelg(state, x, today), [visHelg, today, state])
  /** Forrige (-1) eller neste (1) periode i visningen som vises (Forrige/Neste og Alt+←/→). */
  const blaa = (retning: 1 | -1) => til(valgtVisning, naviger(visning, valgtDato, retning, vises))
  const iDag = () => {
    til(valgtVisning, today)
    venterIDag.current = true
    settFokus((n) => n + 1)
  }

  // T går til i dag og fokuserer selve datoen, D/U/M/L bytter visning og Alt + piltast blar (A-KAL-09).
  // F slår fullsidevisningen av og på (#902).
  usePeriodetaster(blaa, iDag, {
    ...Object.fromEntries(Object.entries(TASTER).map(([tast, v]) => [tast, v && (() => til(v, valgtDato))])),
    f: () => settFullside((x) => !x),
  })
  /** Står dagens dato i det som tegnes? I tidslinjen først når vinduet rundt den er hentet og vist. */
  const iDagTegnet = visning !== 'tidslinje' || (rom.fra <= today && today <= rom.til)
  // Når dataene er klare og dagens dato tegnet (to bilderuter), fokuseres dagens celle én gang. Endres det som vises
  // før det, eller forsvinner kalenderen, avlyses rammen som venter.
  useEffect(() => {
    if (!venterIDag.current || !klar || !iDagTegnet) return
    let ramme = requestAnimationFrame(() => {
      ramme = requestAnimationFrame(() => {
        if (!venterIDag.current) return
        venterIDag.current = false
        fokuserIDag(rot.current, sisteRad.current, today)
      })
    })
    return () => cancelAnimationFrame(ramme)
  }, [fokus, valgtDato, visning, klar, today, iDagTegnet])

  // Flervalg (A-FLT-01): «Velg flere», eller Ctrl/Cmd+klikk og Shift+klikk direkte, ikke i måneden.
  const kanVelge = (planlegger || rett.egne) && visning !== 'maned'
  /** Månedskortene viser ikke et utvalg: der er flervalget avsluttet, og et klikk åpner statusboblen. */
  const flervalg = flervalgPa && kanVelge
  /**
   * Den sist valgte cellen, der et Shift+klikk (og et langt trykk med finger, `omradetrykk.ts`) velger fra; glemmes
   * når visningen eller perioden byttes. `harAnker` tegner kalenderen på nytt når den kommer eller går.
   */
  const sist = useRef<Cell | null>(null)
  const [harAnker, settHarAnker] = useState(false)
  const settSist = useCallback((c: Cell | null) => {
    sist.current = c
    settHarAnker(!!c)
  }, [])
  // Tidslinjen har ingen perioder å bytte mellom; der gjelder ankeret til visningen byttes.
  const periodenokkel = visning === 'tidslinje' ? '' : p.fra
  useEffect(() => {
    settSist(null)
  }, [visning, periodenokkel, settSist])
  const tomValg = useCallback(() => {
    settValgte([])
    settSist(null)
  }, [settSist])
  useEffect(() => {
    if (kanVelge) return
    settFlervalg(false)
    tomValg()
  }, [kanVelge, tomValg])
  /** Rutenettet som vises nå, med radene og kolonnene slik visningen har dem (samme som piltastene). */
  const rutenett = useCallback(
    (): Rutecelle[] =>
      [...(rot.current?.querySelectorAll<HTMLElement>('[data-rad][data-kol][data-mal-person][data-mal-dato]') ?? [])].map((el) => ({
        rad: Number(el.dataset.rad),
        kol: Number(el.dataset.kol),
        personId: el.dataset.malPerson!,
        date: el.dataset.malDato!,
      })),
    [],
  )
  const bareLese = rett.bareLese
  const pluss = useCallback(
    (dag: IsoDate) => (planlegger ? {} : rett.egne && rett.meg && aktivPaa(rett.meg, dag) && !rett.sperre(rett.meg, dag) ? { personId: rett.meg } : null),
    [planlegger, rett, aktivPaa],
  )
  const aapne = useCallback(
    (personId: string | undefined, dag: IsoDate, anker: HTMLElement | null, mod?: Klikkvalg) => {
      // En annens celle for en kollega: bare en registrering åpnes, til lesing, og ikke i flervalg; et område med
      // Shift+klikk dit velger bare de egne cellene i det (P7c).
      const omradeHit = flervalg && !!mod?.omrade && !!sist.current
      // Registreringen som ble trykket i en celle med flere statuser (#1028), ellers hovedstatusen.
      const trykket = personId ? valgtRegistrering(state, personId, dag, mod?.oppforing) : undefined
      const oppforing = trykket && mod?.oppforing ? { oppforing: trykket.id } : {}
      if (personId && bareLese(personId) && !omradeHit) {
        if (!flervalg && !mod?.velg && trykket) settApen({ personId, dato: dag, anker, ...oppforing })
        return
      }
      if (!personId || !(flervalg || (mod?.velg && kanVelge))) {
        const apne = () => settApen({ personId, dato: dag, anker, ...oppforing })
        // En status fra en aktivitet overstyres bare etter et ja (#828).
        const entry = trykket
        if (entry && !rett.sperreRegistrering(entry) && aktivitetsstatus.overstyre(entry, apne)) return
        apne()
        return
      }
      if (!flervalg) {
        settFlervalg(true)
        settApen(null)
      }
      const her = { personId, date: dag }
      const fra = mod?.omrade ? sist.current : null
      // Et område er cellene som vises mellom de to; en kollega velger bare egne celler (A-NY-17/18). En dag utenfor
      // medlemskapet velges bare når den har en registrering, som da kan fjernes.
      const valgbar = (c: Cell) => aktivPaa(c.personId, c.date) || !!entryAt(state, c.personId, c.date)
      const celler = (fra ? omrade(rutenett(), fra, her) : [her]).filter((c) => !bareLese(c.personId) && valgbar(c))
      if (!celler.length) return notify('Medarbeideren er ikke med i kalenderen denne dagen.', 'info')
      // Et flervalg gjelder hele cellen: en dag med en egen vakt hoppes over (#1028).
      const sperret = celler.map((c) => rett.sperreCelle(c.personId, c.date)).find(Boolean)
      const lov = celler.filter((c) => !rett.sperreCelle(c.personId, c.date))
      if (sperret) notify(sperret, 'info')
      if (!lov.length) return
      settSist(her)
      const valgt = (v: readonly Cell[], c: Cell) => v.some((x) => x.personId === c.personId && x.date === c.date)
      settValgte((v) =>
        fra ? [...v, ...lov.filter((c) => !valgt(v, c))] : valgt(v, her) ? v.filter((c) => !(c.personId === personId && c.date === dag)) : [...v, her],
      )
    },
    [flervalg, kanVelge, rutenett, aktivPaa, state, rett, notify, bareLese, settSist, aktivitetsstatus],
  )
  /** «Avslutt» i flervalgslinjen og Escape (#899): flervalget slås av, og utvalget tømmes. */
  const avsluttFlervalg = useCallback(() => {
    settFlervalg(false)
    tomValg()
  }, [tomValg])
  // Escape avslutter flervalget etter drag og lag, før siden lukkes (`escape.ts`).
  useKalenderEscape('flervalg', flervalg, avsluttFlervalg)
  // Mellomrom holdt nede er håndverktøyet i tidslinjen (`panorering.ts`).
  usePanoreringsmodus(rot, visning === 'tidslinje')
  // Et langt trykk med finger på en celle i flervalg er det samme som Shift+klikk der (A-FLT-01, #672).
  const omradetrykk = flervalg && harAnker
  useOmradetrykk(rot, omradetrykk, (el) =>
    aapne(el.dataset.malPerson, el.dataset.malDato as IsoDate, el, {
      velg: true,
      omrade: true,
    }),
  )
  // Samme sletting som i statusboblen (`redigering.ts`); en sperret sletting sier hvorfor. Slettingen bruker alltid den
  // siste tilstanden, uten at cellene tegnes på nytt for det.
  const sisteFjern = useRef(fjern)
  useLayoutEffect(() => {
    sisteFjern.current = fjern
  })
  // En gjentakende status spør først om omfanget, som Slett i boblen (#752), og en egen status over en aktivitets
  // status om aktivitetens skal tilbake (#828).
  const slett = useCallback(
    (entry: CalendarEntry) => {
      if (serie.gjelder(entry) && !rett.sperreRegistrering(entry)) return serie.spor({ entry, handling: 'slette' })
      if (!rett.sperreRegistrering(entry) && aktivitetsstatus.slette(entry)) return
      const feil = sisteFjern.current(entry)
      if (feil) notify(feil, 'error')
    },
    [notify, serie, rett, aktivitetsstatus],
  )
  // «Åpne» i listen over gjentakelser: forekomsten i dagsvisningen (uten å endre den valgte visningen), med boblen
  // ved cellen når den er tegnet, så den endres og slettes her som ellers (#752).
  const [aapnes, settAapnes] = useState<{
    personId: string
    dato: IsoDate
  } | null>(null)
  const apneForekomst = useCallback(
    (personId: string, dato: IsoDate) => {
      settApen(null)
      settDato(dato)
      settLenkedag(true)
      settAapnes({ personId, dato })
    },
    [settDato, settLenkedag],
  )
  useEffect(() => {
    if (!aapnes || !klar || visning !== 'dag' || valgtDato !== aapnes.dato) return
    const celle =
      [...(rot.current?.querySelectorAll<HTMLElement>(`[data-mal-person][data-mal-dato="${aapnes.dato}"]`) ?? [])].find((el) => el.dataset.malPerson === aapnes.personId) ??
      null
    settAapnes(null)
    celle?.scrollIntoView({ block: 'nearest' })
    settApen({ personId: aapnes.personId, dato: aapnes.dato, anker: celle })
  }, [aapnes, klar, visning, valgtDato])
  // Et svar på vaktvalget fremheves med statusen det er en variant av (Møte, #878).
  const fremhevet = useCallback(
    (e?: CalendarEntry) => !filter.fremhev.length || (!!e && filter.fremhev.includes(statusFamily(state.rules, e.statusId))),
    [filter.fremhev, state.rules],
  )
  // Udekket bare for vaktplanansvarlige og lokale administratorer, fra i dag til og med siste publiserte dag (P7c).
  // Sårbar bemanning (#1047) også for de ferieansvarlige, etter registreringene i kalenderen.
  const dekning = useCallback((d: IsoDate) => dekningFor(state, d, today, planlegger, planlegger || ferieansvarlig), [state, today, planlegger, ferieansvarlig])
  const utenfor = data.utenfor
  // Sluttdatoene for sammenhengende statuser, også utenfor tidsrommet (#843).
  const { uttrykkelige } = useKladd()
  const forlop = useForlop(data.fagmiljo, state, today, rom.fra, rom.til, data.endringsklokke, uttrykkelige)
  const ctx = useMemo<Cellehandlinger>(
    () => ({ folk: synlige, alle: folk, planlegger, bareLese, pluss, aapne, slett, fremhevet, valgte, flervalg, vises, gaa: til, dekning, aktivPaa, utenfor, venterad, forlop }),
    [synlige, folk, planlegger, bareLese, pluss, aapne, slett, fremhevet, valgte, flervalg, vises, til, dekning, aktivPaa, utenfor, venterad, forlop],
  )
  const denneUka = visning === 'uke' && p.fra === startOfWeek(today)
  const endreDag = useCallback((dag: typeof valg.dag) => endreValg((x) => ({ ...x, dag })), [endreValg])
  // Rutenettet tegnes bare på nytt når det det viser, endres: ikke når statusboblen åpnes eller lukkes (tidslinjen har
  // flere tusen celler, P7a).
  const visningen = useMemo(
    () =>
      !klar ? (
        <Ventefelt tekst="Henter kalenderen …" className="kal__henter" />
      ) : (
        <>
          {visning === 'dag' ? <Dagvisning dag={valgtDato} ctx={ctx} valg={valg.dag} endreValg={endreDag} /> : null}
          {visning === 'uke' ? <Ukevisning fra={p.fra} ctx={ctx} /> : null}
          {visning === 'maned' ? <Manedsvisning dag={valgtDato} ctx={ctx} /> : null}
          {visning === 'tidslinje' ? (
            <Tidslinje
              fra={rom.fra}
              til={rom.til}
              dag={valgtDato}
              ctx={ctx}
              onSynlig={settDato}
              onUtsnitt={meldUtsnitt}
              midtstill={fokus}
              laster={tidslinje.laster}
            />
          ) : null}
        </>
      ),
    [klar, visning, valgtDato, ctx, valg.dag, endreDag, p.fra, rom.fra, rom.til, settDato, meldUtsnitt, fokus, tidslinje.laster],
  )

  // Verktøylinjen: de samme kontrollene i vanlig visning og i fullsidevisningens list og skuff.
  const nav = (
    <Periodenavigasjon
      vist={p}
      today={today}
      iDagRetning={visning === 'tidslinje' ? iDagSide : undefined}
      onBla={blaa}
      onIDag={iDag}
      idagFokus={visning === 'dag' && valgtDato === today}
      etterTittel={denneUka ? <span className="kal__denne">Denne uka</span> : null}
    />
  )
  const angre = <Angreknapper className="kal__angre" />
  const visningsvelger = (
    <Trinnbryter<Visning>
      etikett="Visning"
      // På smale flater er uka dagslisten, så valget viser det som faktisk vises.
      // Navnet står alltid (#1111); hurtigtasten inni («Dag [D]») bare der det er et tastatur å vente.
      valg={VISNINGER.filter((v) => !smal || v.verdi !== 'uke').map((v) => ({
        verdi: v.verdi,
        merke: v.tekst,
        tast: smal ? undefined : v.tast,
      }))}
      verdi={visning}
      onVelg={(v) => til(v, valgtDato)}
    />
  )
  const filtre = (
    <>
      <Filtervalg
        filter={filter}
        settFilter={(f) =>
          endreValg((x) => ({
            ...x,
            filter: typeof f === 'function' ? f(x.filter) : f,
          }))
        }
        folk={folk}
        statuser={state.rules.statuses.filter((s) => s.active)}
      />
      <Visknapp
        vis={visHelg}
        onBytt={() => endreValg((x) => ({ ...x, filter: { ...x.filter, helg: !visHelg } }))}
        hint={visHelg ? 'Skjul helg og helligdager' : 'Vis helg og helligdager'}
      >
        {visning === 'dag' ? 'Helg og helligdager' : 'Helg'}
      </Visknapp>
      {kanVelge ? (
        <button type="button" className="filterpille" aria-pressed={flervalg} onClick={() => (settFlervalg((f) => !f), tomValg())}>
          <KIkon navn="utvalg" /> Velg flere
        </button>
      ) : null}
      <Gjentakelsesknapp onApne={apneForekomst} />
      <Endringshistorikkknapp />
      <Abonnementsknapp fagmiljo={fagmiljo} regler={state.rules} />
    </>
  )

  return (
    <FullsideKontekst.Provider value={fullside.verdi}>
      <div
        className="kalender"
        aria-busy={!klar}
        ref={rot}
        data-fullside={fullsidePa ? '' : undefined}
        data-visning={visning}
        data-omradetrykk={omradetrykk ? '' : undefined}
        onFocus={(e) => {
          const rad = radenTil(e.target)
          if (rad) sisteRad.current = rad
        }}
      >
        {fullsidePa ? null : <Oppstartslinje dag={data.begynner} />}
        {fullside.medList ? (
          // Fullsidevisningen, og den vanlige visningen på smale flater (#1111): én list, resten i skuffen.
          <Fullsidelist
            nav={nav}
            angre={angre}
            visning={visningsvelger}
            valg={filtre}
            // Filtrene som er på, synes også med skuffen lukket.
            antall={(filter.skjult.length ? 1 : 0) + (filter.fremhev.length ? 1 : 0)}
            radhoyde={visning === 'uke' || visning === 'tidslinje'}
            onAvslutt={fullsidePa ? () => settFullside(false) : undefined}
            onFullside={fullsidePa ? undefined : () => settFullside(true)}
            onHurtigplass={fullside.settHurtigplass}
            lukkVed={flervalg}
          />
        ) : (
          <>
            <div className="kal__verktoy">
              {nav}
              <div className="kal__hoyre">
                {angre}
                {visningsvelger}
                <Fullsideknapp onClick={() => settFullside(true)} />
              </div>
            </div>
            <div className="kal__filtre">{filtre}</div>
          </>
        )}
        <Hentestatus prefiks="kal" />
        <div className="kal__flate">{visningen}</div>
        {apen ? (
          <Statusboble
            key={`${apen.personId}|${apen.dato}|${apen.oppforing ?? ''}`}
            personId={apen.personId}
            dato={apen.dato}
            anker={apen.anker}
            folk={synlige}
            forlop={forlop}
            vises={vises}
            oppforing={apen.oppforing}
            onLukk={() => settApen(null)}
            // I dagsvisningen er dagen alt åpen, og i måneden åpner datotallet den (P7c).
            onAapneDag={visning === 'uke' || visning === 'tidslinje' ? () => (settApen(null), til('dag', apen.dato)) : undefined}
          />
        ) : null}
        {flervalg ? <Flervalgslinje valgte={valgte} tom={tomValg} avslutt={avsluttFlervalg} forlop={forlop} vises={vises} /> : null}
      </div>
    </FullsideKontekst.Provider>
  )
}
