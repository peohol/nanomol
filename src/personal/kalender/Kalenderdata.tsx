/**
 * Kalenderens data i appen: grunnlaget og registreringene slik databasen gir
 * dem, lest om til domenets tilstand (`data.ts`), med endringer, angre og gjør
 * om, meldinger og sanntid. Kommandoene bruker `useKalender()` med de samme
 * navnene som prototypen (`state`, `commit`, `undo` …), så domenekommandoene
 * i `@delt/personal` kan brukes slik de er. Det som bare tegner (visningene,
 * cellene), bruker `useKalenderbilde()`: bildet får ny identitet bare når det
 * som vises, er endret, ikke når en melding vises eller angrelisten endres
 * (#1112).
 *
 * - Registreringene hentes måned for måned for det som vises, og holdes
 *   oppdatert med dørklokken (`public.personal_klokker`): en endring i en
 *   måned som er hentet, henter den måneden på nytt (K-KON-5). Når kanalen
 *   kobles til, første gang og igjen, hentes det som er hentet eller hentes,
 *   én gang til. En måned en henting ikke fikk oppdatert (feil, eller et
 *   kall som ikke ble gjort etter feilen), huskes og hentes igjen ved «Prøv
 *   igjen», når den vises, ved en ringing og ved tilkobling; feilen står til
 *   den er hentet.
 * - Ett fagmiljø, én rolle og én medarbeider per kalender: et bytte gir en ny
 *   (`Kalenderdata` med nøkkel), og svar på eldre kall når den ikke.
 * - `commit` regner ut cellene som er endret, viser dem med en gang og
 *   sender dem samlet med revisjonene brukeren så (K-DAT-2): fra hentingen,
 *   eller for en celle en tidligere egen endring har endret, den revisjonen
 *   nettopp den endringen ga. Endringene
 *   sendes én etter én i den rekkefølgen de ble gjort. Avviser databasen en
 *   endring, forsvinner den og de som venter etter den, og meldingen derfra
 *   vises; var cellen endret av en annen imens, hentes måneden på nytt.
 * - Angre og gjør om er nye endringer som kontrolleres som andre: de gjøres
 *   bare når cellene fortsatt er slik endringen etterlot dem (samme revisjon),
 *   og bare når rollen kan gjøre endringen. En egen angre eller gjør om gir
 *   resten av historien de nye revisjonene, så flere steg kan følge.
 * - Uten `editCalendar` gjelder reglene for egne statuser (`own.ts`) før noe
 *   sendes; databasen kontrollerer dem på nytt.
 * - En vaktplanansvarligs endring fra kladdlaget (`Kladdlag.tsx`) sendes med
 *   kladdcellene den tar ut av kladden, med revisjonene som ble vist
 *   (`personal_endre_kalender_med_kladd`). Når den angres, settes de inn
 *   igjen i samme kall, og gjøres den om, tas de ut igjen.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DomainError } from '@delt/personal/commands'
import type { Kladdcelle } from '@delt/personal/kladd'
import { ownChangeBlocker } from '@delt/personal/own'
import { can } from '@delt/personal/permissions'
import { cellKey } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, Role } from '@delt/personal/types'
import { lagringsfeiltekst } from '../kallfeil'
import { begynner as begynnerPaa, serKvalifikasjoner } from '../medarbeidere/modell'
import { endreKalender, hentKalendersvar, Kalenderfeil, type Endretcelle } from './api'
import { gjenopprettForekomst } from '../gjentakelse/statusserieapi'
import { endreKalenderMedKladd } from './kladd'
import { kladdInn, kladdUt, type Kladdsvar } from './kladdmodell'
import type { Utenfortekst, Venterad } from './visning'
import { abonnerKalender, ENDRET_UNDERVEIS, FORSOK, ringingen, useDagensDato } from './klokke'
import { brukLageret, lagredeManeder, lesManedene, naa, skrivManedene, useBrukerId, visningFor, type Lagretmaned } from './mellomlager'
import { frakoblet, grunnlagHentet, kanVaereForeldet, manederHentet, SANNTID_START, tilkoblet, type Sanntid } from './sanntid'
import {
  aktivPaa as erAktivPaa,
  utenforPaa,
  byggTilstand,
  celler as cellerI,
  endringerMellom,
  iKall,
  manederI,
  manedFor,
  nokkelFor,
  sammeCelle,
  sammeStand,
  standensRevisjon,
  standFor,
  tidsromFor,
  TOM_STAND,
  type Celle,
  type Cellestand,
  type Celleversjon,
  type Kalendergrunnlag,
  type Lestoppforing,
  type Maned,
} from './data'

export type Meldingstone = 'info' | 'success' | 'warning' | 'error'

export interface Melding {
  id: number
  message: string
  tone: Meldingstone
  /** Meldingen gjelder den endringen som angres nå (den øverste i angrelisten), så den kan angres herfra. */
  undoable: boolean
  /** Stegnummeret (`nyttSteg`) til endringen meldingen gjelder. */
  steg?: number
}

/**
 * Et steg utenfor cellene som kalenderens Angre og Gjør om tar (en endring av
 * en gjentakelse, #701): kjørt gjør det endringen motsatt og gir steget som
 * gjør den igjen, tidsrommet som er endret, og eventuelt en melding. Kaster
 * når det ikke kan gjøres (endret av en annen siden).
 */
export type Motsteg = () => Promise<{ motsteg: Motsteg; fra: IsoDate; til: IsoDate; melding?: string } & Samletlagret>

/**
 * Det en endring lagret utenfor køen (en periodeendring, #862) svarte med:
 * cellene slik de ble, og kladden med når kallet begynte (`tikk`). Vises med
 * en gang; resten av tidsrommet hentes på nytt.
 */
export interface Samletlagret {
  celler?: readonly Endretcelle[]
  kladd?: { svar: Kladdsvar; startet: number }
}

/**
 * Valg for en endring: `knytt` gir cellene med `series` tilbake til serien
 * etter lagringen, uttrykkelig og med revisjonen de fikk
 * (`personal_gjenopprett_serieforekomst`), som angre av «Bare denne dagen» gjør;
 * «Fjern unntak» i en fraværsperiode (#843). En vanlig endring gjør det aldri.
 */
export interface Commitvalg {
  knytt?: boolean
}

/** Når en dag ikke lar seg knytte til serien igjen: etter «Fjern unntak», og etter Angre eller Gjør om av «Bare denne». */
const IKKE_KNYTTET = 'Dagen kunne ikke knyttes til perioden igjen'
const IKKE_KNYTTET_ANGRE = 'Dagen kunne ikke knyttes til perioden eller gjentakelsen igjen, og står som en egen status'

/** Meldingen en endring får når den er lagret (udekkede vakter); en endring som avvises, får bare feilen. */
export interface Varsel {
  tekst: string
  tone: Meldingstone
}

export interface Kalenderdata {
  /** Tilstanden slik den vises: det som er hentet, med endringene som venter på svar. */
  state: PlannerState
  role: Role
  /** I dag i fagmiljøets tidssone. */
  today: IsoDate
  /** Den innloggedes medarbeider (eller den syntetiske i «Vis som»), ellers `null`. */
  meg: string | null
  fagmiljo: string
  /** Er medarbeideren med i kalenderen dagen? Utenfor periodene vises cellen som «Ikke aktiv». */
  aktivPaa: (personId: string, dato: IsoDate) => boolean
  /** Det en dag medarbeideren ikke er med, heter: «Ikke registrert», «Ikke begynt» (før oppstartsdatoen) eller «Ikke aktiv». */
  utenfor: (personId: string, dato: IsoDate) => Utenfortekst
  /** Den første arbeidsdagen til den innloggede (`meg`) når hun ikke har begynt ennå (#1158); ellers `null`. */
  begynner: IsoDate | null
  /** Den innloggede har raden sin også før første arbeidsdag, med «Ikke begynt» (#1158). */
  venterad: Venterad
  /** Ber om at tidsrommet hentes og holdes oppdatert. */
  vis: (fra: IsoDate, til: IsoDate) => void
  /** Er alt i tidsrommet hentet? */
  hentet: (fra: IsoDate, til: IsoDate) => boolean
  /** En feil ved hentingen, med «Prøv igjen». */
  hentefeil: string | null
  /**
   * Gjelder feilen bare måneder som alt vises (fra mellomlageret eller en
   * tidligere henting)? Da står det viste, og flaten sier bare at det kan være
   * utdatert (#898).
   */
  foreldet: boolean
  provIgjen: () => void
  /**
   * Noe som er vist, hentes på nytt eller venter på det: en henting som
   * feilet (også etter «Prøv igjen», til den har lyktes), eller en måned som
   * er endret og hentes eller skal hentes igjen. Det som vises, kan være
   * foreldet så lenge.
   */
  oppdateres: boolean
  /**
   * Sanntiden er nede: andres endringer kommer ikke inn av seg selv, så det
   * som vises, kan være foreldet. Står til kanalen er tilkoblet igjen og alt
   * som er hentet, er hentet på nytt etter det; en vanlig henting alene
   * friskmelder den ikke.
   */
  sanntidNede: boolean
  /**
   * Lagrer overgangen fra `base` til `next` som én endring som kan angres.
   * `base` er tilstanden endringen er regnet ut fra (standard: den viste);
   * bare cellene som er endret fra den, lagres, så det som har kommet fra
   * andre i mellomtiden, ikke skrives over. Kaster `DomainError` med en gang
   * når rollen ikke kan gjøre den; ellers svarer løftet om databasen tok
   * imot den. `varsel` vises først når databasen har tatt imot endringen,
   * med «Angre» for nettopp den endringen.
   */
  commit: (label: string, next: PlannerState, base?: PlannerState, varsel?: Varsel, kladd?: readonly Kladdcelle[], valg?: Commitvalg) => Promise<boolean>
  /**
   * Legger en endring som alt er lagret utenfor cellene (en gjentakelse), i
   * angrelisten, med steget som angrer den. Gir stegnummeret, så meldingen om
   * endringen kan få «Angre».
   */
  leggTilSteg: (label: string, angre: Motsteg) => number
  undo: () => void
  redo: () => void
  undoLabel: string | null
  redoLabel: string | null
  toasts: Melding[]
  /** En melding; med `steg` gjelder den det steget og kan angre det så lenge det er det som angres nå. */
  notify: (message: string, tone?: Meldingstone, steg?: number) => void
  dismiss: (id: number) => void
  /** Angrer endringen meldingen gjelder, om den fortsatt er den som angres nå; ellers ingenting. */
  angreFra: (meldingId: number) => void
  /**
   * Stegnummeret (`nyttSteg`) til endringen Angre og Gjør om gjelder nå, så et
   * lag over kalenderen (vaktplankladden, `Kladdlag.tsx`) kan flette sin egen
   * historie inn i riktig rekkefølge.
   */
  undoNr: number | null
  redoNr: number | null
  /** Glemmer det som kan gjøres om: en ny endring i et annet lag er gjort. */
  glemGjorOm: () => void
  /** Den ordinære revisjonen registreringen hadde i databasen, eller `undefined` når den venter på svar. */
  revisjon: (e: CalendarEntry) => number | undefined
  /** Revisjonene registreringen hadde i databasen (også fritakets), eller `undefined` når den venter på svar. */
  versjon: (e: CalendarEntry) => Celleversjon | undefined
  /** Viser cellene og kladden fra en endring som er lagret utenfor køen (en periodeendring, #862). */
  taImot: (lagret: Samletlagret) => void
  /** Øker når kladdens dørklokke ringer og når sanntiden kobles til: kladden må hentes på nytt. */
  kladdklokke: number
  /**
   * Øker når kalenderen eller grunnlaget kan være endret, også i måneder som
   * ikke er hentet (dørklokken), og når grunnlaget er hentet på nytt. Et lag
   * over kalenderen som bygger på mer enn det som er hentet (forslaget i
   * kladden), spør da databasen på nytt.
   */
  endringsklokke: number
  /** Henter tidsrommet på nytt nå (etter en publisering eller tilbaketrekking). */
  hentPaNytt: (fra: IsoDate, til: IsoDate) => Promise<void>
  /**
   * Henter grunnlaget med rollen på nytt etter en avvist tilgang: siden låses
   * til rollen er bekreftet, eller sier fra at kalenderen ikke finnes (P3).
   */
  bekreftTilgang: () => void
  /** En endring venter på svar eller sendes nå. */
  lagrer: () => boolean
  /** Kladden slik databasen svarte på den siste endringen sendt med kladdcellene, og når kallet begynte (`tikk`). */
  kladdsvar: { svar: Kladdsvar; startet: number } | null
  /**
   * Gir endringene som tok kladdceller ut av kladden, de nye revisjonene der
   * de forventet nøyaktig de gamle (en egen angre eller gjør om i kladden).
   */
  bindKladd: (o: Overgang) => void
  /**
   * Følger egne angre og gjør om i kalenderen: revisjonene cellene hadde og
   * fikk, i kalenderen og for kladdcellene som ble satt inn igjen. Svarer med
   * en funksjon som avslutter.
   */
  paEgneOverganger: (lytter: (o: { operativ: Overgang; kladd: Overgang }) => void) => () => void
  /**
   * Setter inn en vakt som ser hver overgang i cellene (`commit`, Angre og Gjør om) før den sendes, og kan stoppe
   * den (ferien leder har godkjent, #1044). Gir funksjonen som tar den bort igjen.
   */
  vaktOvergang: (vakt: Overgangsvakt) => () => void
}

/** En celle før og etter en overgang, slik en vakt (`vaktOvergang`) ser den før den sendes. */
export interface Celleovergang {
  personId: string
  date: IsoDate
  for: readonly CalendarEntry[]
  etter: readonly CalendarEntry[]
}

/** Cellen med nøkkelen (`cellKey`) før og etter. */
function overgang(k: string, for_: readonly CalendarEntry[], etter: readonly CalendarEntry[]): Celleovergang {
  const [date, personId] = k.split('|') as [IsoDate, string]
  return { personId, date, for: for_, etter }
}

/** Svarer om overgangen kan sendes: `true` med en gang når den ikke angår vakten, ellers når brukeren har svart. */
export type Overgangsvakt = (celler: readonly Celleovergang[]) => boolean | Promise<boolean>

/** Revisjonene celler hadde før en egen angre eller gjør om, og de fikk (`null`: tom celle eller ikke i kladden). */
export interface Overgang {
  gammel: ReadonlyMap<string, number | null>
  ny: ReadonlyMap<string, number | null>
}

/** Revisjonen byttet der den er nøyaktig den gamle i overgangen; ellers `undefined`. */
export function byttRevisjon(k: string, r: number | null, o: Overgang): number | null | undefined {
  if (!o.gammel.has(k) || o.gammel.get(k) !== r || !o.ny.has(k)) return undefined
  const n = o.ny.get(k)!
  return n === r ? undefined : n
}

const Kontekst = createContext<Kalenderdata | null>(null)

/** Konteksten, for det som også virker utenfor kalenderen (`useContext` gir `null` der). Gis med `Kalenderdatagiver`. */
export const KalenderdataKontekst = Kontekst

/**
 * Det kalenderen viser: tilstanden, rollen, «i dag» og hvem som er aktive. Rutenettet og cellene leser bare dette
 * (`useKalenderbilde`), så de ikke tegnes på nytt når noe annet i `Kalenderdata` endres: en melding som vises eller
 * lukkes, sanntidsstatusen, angrelisten (#1112).
 */
export type Kalenderbilde = Pick<Kalenderdata, 'state' | 'role' | 'today' | 'meg' | 'fagmiljo' | 'aktivPaa' | 'utenfor'>

const Bildekontekst = createContext<Kalenderbilde | null>(null)

/**
 * Gir kalenderen til det som ligger under: hele verdien (`useKalender`) og bildet for seg (`useKalenderbilde`), som
 * bare får ny identitet når et av feltene i det endres. Brukes av `Kalenderkontekst` og av et lag som viser kalenderen
 * med noe lagt over (`Kladdlag.tsx`).
 */
export function Kalenderdatagiver({ verdi, children }: { verdi: Kalenderdata; children: ReactNode }) {
  const { state, role, today, meg, fagmiljo, aktivPaa, utenfor } = verdi
  const bilde = useMemo((): Kalenderbilde => ({ state, role, today, meg, fagmiljo, aktivPaa, utenfor }), [state, role, today, meg, fagmiljo, aktivPaa, utenfor])
  return (
    <Kontekst.Provider value={verdi}>
      <Bildekontekst.Provider value={bilde}>{children}</Bildekontekst.Provider>
    </Kontekst.Provider>
  )
}

/** Stegnumrene øker for hver endring i alle lagene, så historiene kan flettes. */
let stegnr = 0
export const nyttSteg = (): number => (stegnr += 1)

/** En klokke for rekkefølgen mellom kall og hentinger i alle lagene: et svar på et kall som begynte før en henting ble ferdig, kan være eldre enn den. */
let klokke = 0
export const tikk = (): number => (klokke += 1)

export function useKalender(): Kalenderdata {
  const k = useContext(Kontekst)
  if (!k) throw new Error('useKalender må brukes inne i Kalenderdata')
  return k
}

/** Bare det kalenderen viser (`Kalenderbilde`): for alt som tegnes per celle eller rad. */
export function useKalenderbilde(): Kalenderbilde {
  const k = useContext(Bildekontekst)
  if (!k) throw new Error('useKalenderbilde må brukes inne i Kalenderdata')
  return k
}


/** En hentet måned: registreringene, revisjonene og grunnlagets dørklokke da den ble lest (`Kalendersvar`). */
type Manedsdata = Lagretmaned

/** Grunnlagets dørklokke da grunnlaget ble lest. */
const klokkeFor = (g: Kalendergrunnlag) => g.grunnlagsklokke ?? null

/**
 * Den samlede oppdateringen (`samling` i `Kalenderkontekst`; grunnlaget som vises imens, er `samletGrunnlag`): det siste
 * grunnlagskallet før hentingen etter den siste ringingen begynte (`null` til den har begynt; et nyere kall som er
 * hentet, viser at grunnlaget er hentet etter ringingen, også når det er uendret, #898), månedene som er lagt til side,
 * og hvor mange ganger alt er hentet på nytt fordi grunnlaget og månedene var lest fra ulike versjoner.
 */
interface Samling {
  ved: number | null
  holdt: Map<Maned, Manedsdata>
  forsok: number
}

/** En celle i en endring som er lagret: registreringene før og etter, med revisjonene. */
interface Historiecelle {
  personId: string
  date: IsoDate
  for: Celle
  etter: Celle
  forVersjon: Cellestand
  etterVersjon: Cellestand
}

interface Historie {
  label: string
  celler: Historiecelle[]
  /** Når endringen først ble gjort (`nyttSteg`); en angre og gjør om beholder det. */
  nr: number
  /**
   * Endringen er sendt med kladdlaget (vaktplanansvarlige): kladdcellene den
   * tok ut, slik de var, og etter en angre slik de ble satt inn igjen (med
   * revisjonene). Angre og gjør om sendes da med dem.
   */
  kladd?: Kladdcelle[]
  /** En endring utenfor cellene: steget som angrer den (i `past`) eller gjør den igjen (i `future`). */
  motsteg?: Motsteg
}

/** `knytt`: en ny endring som gir en dato i en serie innholdet tilbake og knytter den til serien igjen («Fjern unntak», #843). */
type Slag = { type: 'ny'; knytt?: true } | { type: 'angre' | 'gjorom'; historie: Historie }

/** En celle slik databasen hadde den: registreringene (tom: ingen) og revisjonene. */
type Lest = { celle: Celle; stand: Cellestand }

/**
 * Det brukeren så i en celle da endringen ble regnet ut: cellen fra
 * databasen, eller cellen slik en bestemt tidligere endring fra denne fanen
 * etterlot den (`etter`). Den siste sendes med revisjonen den endringen ga.
 */
type Sett = Lest | { etter: Venter }

interface Venter {
  label: string
  /** Det cellene skal bli: registreringene (tom: ingen). */
  mal: Map<string, Celle>
  /** Det brukeren så i de samme cellene; endringen sendes med de revisjonene (A-NY-12). */
  sett: Map<string, Sett>
  slag: Slag
  varsel?: Varsel
  svar: (ok: boolean) => void
  /** Revisjonene hver celle i `mal` fikk da endringen ble lagret. */
  resultat?: Map<string, Cellestand>
  /** Kladdcellene endringen tar ut av kladden og setter inn igjen (`personal_endre_kalender_med_kladd`). */
  kladd?: { ut: readonly Kladdcelle[]; inn: readonly Kladdcelle[] }
  /** Kladden slik databasen svarte, og når kallet begynte. */
  kladdsvar?: { svar: Kladdsvar; startet: number }
}

/** Tilstanden en visning ble tegnet fra: det hentede og endringene som ventet. */
interface Utsnitt {
  bekreftet: Bekreftet
  venter: readonly Venter[]
}

/** Registreringene med de ventende endringene lagt over, i rekkefølge. */
function medVentende(entries: CalendarEntry[], venter: readonly Venter[]): CalendarEntry[] {
  return venter.length ? medMal(entries, ...venter.map((v) => v.mal)) : entries
}

/** Den siste av endringene som rører cellen. */
function sisteMed(venter: readonly Venter[], k: string): Venter | undefined {
  for (let i = venter.length - 1; i >= 0; i--) if (venter[i]!.mal.has(k)) return venter[i]
  return undefined
}

/** Registreringene med cellene i `maler` lagt over, i rekkefølge. */
function medMal(entries: CalendarEntry[], ...maler: ReadonlyMap<string, Celle>[]): CalendarEntry[] {
  const idx = new Map<string, Celle>(cellerI(entries))
  for (const mal of maler) for (const [k, c] of mal) c.length ? idx.set(k, c) : idx.delete(k)
  return [...idx.values()].flat()
}

/** Endringen fra `for` til `etter`, celle for celle. */
export function malMellom(for_: CalendarEntry[], etter: CalendarEntry[]): Map<string, Celle> {
  const a = cellerI(for_)
  const b = cellerI(etter)
  const mal = new Map<string, Celle>()
  for (const k of new Set([...a.keys(), ...b.keys()])) if (!sammeCelle(a.get(k), b.get(k))) mal.set(k, b.get(k) ?? [])
  return mal
}

/** Revisjonene til registreringene i en celle slik det bekreftede har dem. */
const standI = (b: Bekreftet, celle: Celle | undefined): Cellestand => standFor(celle, (e) => b.versjoner.get(e.id))

/** Cellen slik en tidligere endring fra denne fanen etterlot den, med revisjonene den fikk. */
function etterEgen(w: Venter, k: string, naa: Celle | undefined, naaStand: Cellestand): Lest {
  if (!w.resultat) throw new Kalenderfeil('Den forrige endringen ble ikke lagret, så denne er heller ikke lagret.', true)
  const stand = w.resultat.get(k) ?? TOM_STAND
  if (!stand.size) return { celle: [], stand }
  return { celle: naa && sammeStand(naaStand, stand) ? naa : (w.mal.get(k) ?? []), stand }
}

const MAKS_HISTORIE = 50

/**
 * Etter en vellykket angre eller gjør om av `x`: cellene er tilbake slik de
 * var før `x`, med nye revisjoner fra databasen. Historien som forventet de
 * cellene med revisjonen før `x`, forventer nå de nye, så flere angre og gjør
 * om på samme celle går etter hverandre. Bare nøyaktig den revisjonen byttes,
 * så en endring fra en annen fortsatt stopper angre.
 */
function medGjenopprettede(liste: Historie[], x: Historie, lagret: Historie): Historie[] {
  const nye = new Map<string, Cellestand>()
  for (const c of x.celler) {
    const ny = lagret.celler.find((y) => y.personId === c.personId && y.date === c.date)
    if (ny && c.forVersjon.size) nye.set(cellKey(c.personId, c.date), c.forVersjon)
  }
  if (!nye.size) return liste
  return liste.map((h) => {
    let endret = false
    const celler = h.celler.map((c) => {
      const k = cellKey(c.personId, c.date)
      const gammel = nye.get(k)
      if (!gammel || !sammeStand(c.etterVersjon, gammel)) return c
      endret = true
      return { ...c, etterVersjon: lagret.celler.find((y) => cellKey(y.personId, y.date) === k)!.etterVersjon }
    })
    return endret ? { ...h, celler } : h
  })
}

/**
 * Revisjonene en egen angre eller gjør om (`x`, lagret som `lagret`) ga:
 * cellene i kalenderen fikk tilbake innholdet de hadde med revisjonen
 * `forVersjon`, nå med en ny, og kladdcellene en angre satte inn igjen, fikk
 * nye revisjoner. En gjør om som tar dem ut igjen, binder ingenting: stegene
 * som forventet dem, kommer først etter en ny angre.
 */
function egneOverganger(v: Venter, x: Historie, lagret: Historie): { operativ: Overgang; kladd: Overgang } {
  const operativ = { gammel: new Map<string, number | null>(), ny: new Map<string, number | null>() }
  for (const c of x.celler) {
    const k = cellKey(c.personId, c.date)
    const ny = lagret.celler.find((y) => cellKey(y.personId, y.date) === k)
    if (!ny) continue
    operativ.gammel.set(k, standensRevisjon(c.forVersjon))
    operativ.ny.set(k, standensRevisjon(ny.etterVersjon))
  }
  const kladd = { gammel: new Map<string, number | null>(), ny: new Map<string, number | null>() }
  if (v.kladd?.inn.length) {
    const nye = new Map((v.kladdsvar?.svar.kladd?.celler ?? []).map((c) => [cellKey(c.personId, c.date), c.revisjon ?? null]))
    for (const c of v.kladd.inn) {
      const k = cellKey(c.personId, c.date)
      kladd.gammel.set(k, c.revisjon ?? null)
      kladd.ny.set(k, nye.get(k) ?? null)
    }
  }
  return { operativ, kladd }
}

/**
 * Kladdcellene endringene tok ut, med de nye revisjonene der de var nøyaktig
 * de gamle. En celle som ikke er i kladden nå (en egen angre i kladden tok den
 * ut), står uten revisjon til en gjør om setter den inn igjen.
 */
function medKladdrevisjoner(liste: Historie[], o: Overgang): Historie[] {
  if (!o.gammel.size) return liste
  return liste.map((h) => {
    if (!h.kladd) return h
    let endret = false
    const kladd = h.kladd.map((c) => {
      const n = byttRevisjon(cellKey(c.personId, c.date), c.revisjon ?? null, o)
      if (n === undefined) return c
      endret = true
      const { revisjon: _r, ...uten } = c
      return n === null ? uten : { ...uten, revisjon: n }
    })
    return endret ? { ...h, kladd } : h
  })
}

/** En celle slik databasen har lagret den: alle registreringene den dagen (tom når cellen er tømt). */
interface Lagretcelle {
  personId: string
  date: IsoDate
  alle: readonly Lestoppforing[]
}

/** Månedene med cellene fra databasen; måneder som ikke er hentet, står utenfor. */
function medCeller(maneder: ReadonlyMap<Maned, Manedsdata>, celler: readonly Lagretcelle[]): Map<Maned, Manedsdata> {
  const ny = new Map(maneder)
  for (const c of celler) {
    const maned = manedFor(c.date)
    const m = ny.get(maned)
    if (!m) continue
    const versjoner = new Map(m.versjoner)
    const entries = m.entries.filter((e) => {
      const her = e.personId === c.personId && e.date === c.date
      if (her) versjoner.delete(e.id)
      return !her
    })
    for (const o of c.alle) {
      entries.push(o.entry)
      versjoner.set(o.entry.id, o.versjon)
    }
    ny.set(maned, { ...m, entries, versjoner })
  }
  return ny
}

interface Bekreftet {
  entries: CalendarEntry[]
  /** Revisjonene etter registreringens ID. */
  versjoner: Map<string, Celleversjon>
}

const samlet = new WeakMap<ReadonlyMap<Maned, Manedsdata>, Bekreftet>()
/** Alt som er hentet, som én liste og ett oppslag på revisjonene. */
function bekreftetFra(maneder: ReadonlyMap<Maned, Manedsdata>): Bekreftet {
  let b = samlet.get(maneder)
  if (!b) {
    b = { entries: [], versjoner: new Map() }
    for (const m of maneder.values()) {
      b.entries.push(...m.entries)
      for (const [k, v] of m.versjoner) b.versjoner.set(k, v)
    }
    samlet.set(maneder, b)
  }
  return b
}

interface Kalenderdatavalg {
  fagmiljo: string
  /** Grunnlaget lest med `lesKalendergrunnlag`. */
  grunnlag: Kalendergrunnlag
  /**
   * Henter grunnlaget på nytt (medarbeiderne, oppsettet, rollen), og svarer om
   * nettopp denne hentingen ble det som vises (`useHenting`).
   */
  hentGrunnlag: () => Promise<boolean>
  children: ReactNode
}

/**
 * Kalenderens data for ett fagmiljø, én rolle og én medarbeider («Vis som»).
 * Endres en av dem, også når grunnlaget hentes på nytt med en annen rolle,
 * begynner alt på nytt: det hentede, køen, historien, meldingene og det som
 * vises inni. Svar på kall fra før byttet når aldri den nye kalenderen.
 */
export function Kalenderdata(valg: Kalenderdatavalg) {
  const { rolle, meg } = valg.grunnlag
  return <Kalenderkontekst key={JSON.stringify([valg.fagmiljo, rolle, meg])} {...valg} />
}

function Kalenderkontekst({ fagmiljo, grunnlag, hentGrunnlag, children }: Kalenderdatavalg) {
  // Det som alt er hentet for den samme brukeren, fagmiljøet, rollen og medarbeideren, vises med en gang (#898);
  // månedene som ikke er ferske, hentes på nytt i bakgrunnen (nedenfor).
  const bruker = useBrukerId()
  const lagret = useMemo(() => {
    const k = bruker ? { bruker, fagmiljo } : null
    const visning = visningFor(grunnlag.rolle, grunnlag.meg)
    const lest = k ? lesManedene(k, visning) : new Map()
    return {
      k,
      visning,
      maneder: new Map([...lest].map(([m, x]) => [m, x.verdi] as const)),
      gamle: [...lest].filter(([, x]) => !x.fersk).map(([m]) => m),
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- bare første gang; et bytte gir en ny kalender
  useEffect(() => (lagret.k ? brukLageret(lagret.k) : undefined), [lagret.k])
  const [maneder, setManeder] = useState<ReadonlyMap<Maned, Manedsdata>>(lagret.maneder)
  const [venter, setVenter] = useState<readonly Venter[]>([])
  const [historie, setHistorie] = useState<{ past: Historie[]; future: Historie[] }>({ past: [], future: [] })
  const [hentefeil, setHentefeil] = useState<string | null>(null)
  const [foreldet, setForeldet] = useState(false)
  const [sanntid, settSanntidstilstand] = useState<Sanntid<Maned>>(SANNTID_START)
  const [onsket, setOnsket] = useState<{ fra: IsoDate; til: IsoDate } | null>(null)
  const [toasts, setToasts] = useState<Melding[]>([])
  const [kladdklokke, setKladdklokke] = useState(0)
  const [endringsklokke, setEndringsklokke] = useState(0)
  const [kladdsvar, setKladdsvar] = useState<Kalenderdata['kladdsvar']>(null)
  const [oppdateres, settOppdateres] = useState(false)
  /** Grunnlaget dekningen vises etter mens en samlet oppdatering pågår (`samling`), ellers `null`: det siste. */
  const [samletGrunnlag, settSamletGrunnlag] = useState<Kalendergrunnlag | null>(null)

  const role = grunnlag.rolle
  const meg = grunnlag.meg
  const iDagNaa = useDagensDato(grunnlag.enhet.timeZone)
  const today = iDagNaa > grunnlag.iDag ? iDagNaa : grunnlag.iDag

  // Bekreftet: det databasen har gitt. Vist: med det som venter på svar.
  const bekreftet = bekreftetFra(maneder)
  /**
   * Et nytt grunnlag fra en annen versjon enn de hentede månedene uten at en samlet oppdatering pågår (hentet ved
   * midnatt eller direkte, før dørklokken har ringt for det), for roller som ikke ser kvalifikasjonene: det forrige,
   * samstemte bildet vises, merket som under oppdatering, også i første tegning, til alt er hentet på nytt sammen
   * (`samle`, effekten nedenfor).
   */
  const blandet =
    samletGrunnlag === null && !serKvalifikasjoner(role) && [...maneder.values()].some((m) => m.klokke !== klokkeFor(grunnlag))
  /** Det siste samstemte grunnlaget som er vist. */
  const sistVist = useRef(grunnlag)
  // Medarbeiderne slik de er i dag, også når siden har stått åpen over midnatt (K-DAT-4).
  const vistGrunnlag = samletGrunnlag ?? (blandet ? sistVist.current : grunnlag)
  sistVist.current = vistGrunnlag
  const tilstand = useMemo(() => byggTilstand(vistGrunnlag, bekreftet.entries, today), [vistGrunnlag, bekreftet.entries, today])
  /** Hva hver viste tilstand ble tegnet fra, så en endring regnet ut fra den sendes med det brukeren så. */
  const utsnitt = useRef(new WeakMap<readonly CalendarEntry[], Utsnitt>())
  const state = useMemo(() => {
    const s = venter.length ? { ...tilstand, entries: medVentende(tilstand.entries, venter) } : tilstand
    if (!utsnitt.current.has(s.entries)) utsnitt.current.set(s.entries, { bekreftet, venter })
    return s
  }, [tilstand, venter, bekreftet])

  // Det siste, også mellom tegningene: månedene og køen skrives hit samtidig som de settes.
  const ref = useRef({ maneder, venter, historie, state, role, meg, today, onsket })
  Object.assign(ref.current, { historie, state, role, meg, today, onsket })
  /** Når hentingen som ga hver måned, begynte (`naa` i mellomlageret). */
  const hentetVed = useRef(new Map<Maned, number>())
  const settManeder = useCallback(
    (endre: (m: ReadonlyMap<Maned, Manedsdata>) => ReadonlyMap<Maned, Manedsdata>) => {
      const forrige = ref.current.maneder
      const ny = endre(forrige)
      ref.current.maneder = ny
      setManeder(ny)
      // Mellomlageret får det databasen har gitt, også cellene etter en egen endring (de vises straks på forsiden).
      if (lagret.k)
        for (const [m, d] of ny) if (forrige.get(m) !== d) skrivManedene(lagret.k, lagret.visning, [[m, d]], hentetVed.current.get(m))
    },
    [lagret],
  )
  const settVenter = useCallback((ny: readonly Venter[]) => {
    ref.current.venter = ny
    setVenter(ny)
  }, [])
  /** Er kalenderen fortsatt den viste? Etter et bytte gjør svar på eldre kall ingenting her. */
  const levende = useRef(true)

  // --- Sanntidens tilstand (`sanntid.ts`) -------------------------------------------------
  const sanntidRef = useRef<Sanntid<Maned>>(SANNTID_START)
  const settSanntid = useCallback((endre: (s: Sanntid<Maned>) => Sanntid<Maned>) => {
    const ny = endre(sanntidRef.current)
    if (ny === sanntidRef.current) return
    sanntidRef.current = ny
    if (levende.current) settSanntidstilstand(ny)
  }, [])

  // --- Grunnlaget -------------------------------------------------------------------------
  const hentGrunnlagRef = useRef(hentGrunnlag)
  hentGrunnlagRef.current = hentGrunnlag
  /** Det siste egne kallet: nummeret (stiger for hvert kall), tilkoblingen det begynte ved, og grunnlaget som ble vist da. */
  const grunnlagskall = useRef<{ nr: number; tilkobling: number; ved: Kalendergrunnlag } | null>(null)
  /** Antall grunnlagskall som er begynt. */
  const grunnlagsnr = useRef(0)
  /**
   * Det nyeste grunnlagskallet som er hentet (eller erstattet av et nytt grunnlag), som tilstand: det gjelder først når
   * grunnlaget kallet ga, er tegnet, så den samlede oppdateringen sammenligner månedene med det grunnlaget som vises.
   */
  const [hentetKall, settHentetKall] = useState(0)
  const hentetKallRef = useRef(hentetKall)
  hentetKallRef.current = hentetKall
  const grunnlagRef = useRef(grunnlag)
  grunnlagRef.current = grunnlag
  /** Grunnlaget er hentet etter kallet: av dette kallet, eller av et nyere som erstattet det (f.eks. «Vis som»). */
  const grunnlagFerskt = useCallback(
    (k: { nr: number; tilkobling: number }) => {
      grunnlagskall.current = null
      settSanntid((s) => grunnlagHentet(s, k.tilkobling))
      // Mellomlageret gir tilbake det samme grunnlaget når det er uendret (#898): den samlede oppdateringen kan ikke
      // vente på et nytt objekt, men slippes når kallet er hentet og grunnlaget det ga, er tegnet (effekten nedenfor).
      settHentetKall((n) => Math.max(n, k.nr))
    },
    [settSanntid],
  )
  /**
   * Henter grunnlaget på nytt. Feiler det, friskmeldes ikke sanntiden, og
   * ingenting prøves igjen av seg selv: rollen er ikke bekreftet, og siden
   * (`Personalside`) låser kalenderen til et nytt forsøk lykkes.
   */
  const hentGrunnlagPaNytt = useCallback(async () => {
    const k = { nr: (grunnlagsnr.current += 1), tilkobling: sanntidRef.current.nr, ved: grunnlagRef.current }
    grunnlagskall.current = k
    const ok = await hentGrunnlagRef.current()
    if (!levende.current || grunnlagskall.current !== k) return
    if (ok) grunnlagFerskt(k)
  }, [grunnlagFerskt])
  // Et nytt grunnlag etter kallet kommer fra en henting som begynte etter det (`useHenting` viser bare den siste).
  useEffect(() => {
    const k = grunnlagskall.current
    if (k && grunnlag !== k.ved) grunnlagFerskt(k)
  }, [grunnlag, grunnlagFerskt])
  // Et nytt grunnlag kan endre det som bygger på mer enn det som er hentet.
  const forrigeGrunnlag = useRef(grunnlag)
  useEffect(() => {
    if (grunnlag === forrigeGrunnlag.current) return
    forrigeGrunnlag.current = grunnlag
    setEndringsklokke((n) => n + 1)
  }, [grunnlag])
  // En ny dag: grunnlaget hentes også på nytt, så medarbeiderne og rollen følger databasen.
  const forrigeDag = useRef(today)
  useEffect(() => {
    if (today === forrigeDag.current) return
    forrigeDag.current = today
    void hentGrunnlagPaNytt()
  }, [today, hentGrunnlagPaNytt])

  // --- Meldingene ---------------------------------------------------------------------
  const nr = useRef(0)
  const fjernMelding = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const notify = useCallback(
    (message: string, tone: Meldingstone = 'info', steg?: number) => {
      nr.current += 1
      const id = nr.current
      setToasts((t) => [...t.slice(-2), { id, message, tone, undoable: false, ...(steg !== undefined ? { steg } : {}) }])
      window.setTimeout(() => fjernMelding(id), steg !== undefined ? 7000 : 4500)
    },
    [fjernMelding],
  )
  const dismiss = fjernMelding

  // --- Hentingen ------------------------------------------------------------------------
  /** Månedene som skal hentes på nytt når køen er tom. */
  const skitne = useRef(new Set<Maned>())
  /**
   * Månedene en henting ikke fikk oppdatert: kallet feilet, eller det kom ikke
   * så langt. Det som vises av dem, kan være foreldet til de er hentet igjen,
   * ved «Prøv igjen», når de vises, eller når kanalen kobles til; feilen står
   * til da, også om andre hentinger lykkes. Ingenting prøves igjen av seg selv.
   */
  const utdaterte = useRef(new Set<Maned>())
  /** Øker for hver lagret endring og ved et nytt fagmiljø eller ny rolle, så et eldre svar ikke skriver over noe nyere. */
  const endringsnr = useRef(0)
  const henter = useRef(new Set<Maned>())
  /** Revisjonen hver registrering fra databasen hadde, så en endring sendes med det brukeren så. */
  const versjonAv = useRef<WeakMap<CalendarEntry, Celleversjon>>(null!)
  if (!versjonAv.current) {
    versjonAv.current = new WeakMap()
    for (const d of lagret.maneder.values()) for (const e of d.entries) versjonAv.current.set(e, d.versjoner.get(e.id)!)
  }
  /** Endringen fra denne fanen hver viste registrering kommer fra, til den er lagret og hentet. */
  const fraEndring = useRef(new WeakMap<CalendarEntry, Venter>())
  /** Lagene over som følger egne angre og gjør om (`paEgneOverganger`). */
  const lyttere = useRef(new Set<(o: { operativ: Overgang; kladd: Overgang }) => void>())
  /** Vaktene som ser hver overgang før den sendes (`vaktOvergang`). */
  const vakter = useRef(new Set<Overgangsvakt>())
  /**
   * Den samlede oppdateringen etter at grunnlaget er endret, for roller som ikke ser kvalifikasjonene. Dekningen
   * deres bygger både på grunnlaget (hvilke statuser som krever kvalifikasjon) og på serverens vurdering i hver
   * registrering (`unqualified`), som bygger på det samme. Fra dørklokken ringer for grunnlaget til både grunnlaget
   * og alle månedene er hentet etter ringingen, vises det forrige, samstemte bildet (`samletGrunnlag`), merket som under
   * oppdatering (`oppdateres`). Månedene som hentes imens, legges til side (`holdt`) og vises sammen med det nye
   * grunnlaget, men bare når alle er lest fra samme versjon av grunnlaget som det (grunnlagets dørklokke,
   * `grunnlagsklokke`); ellers hentes alt på nytt. Den begynner også når en måned er lest fra en annen versjon enn
   * grunnlaget som vises, også før dørklokken har ringt (første henting, en endring imellom), og når et nytt grunnlag er
   * fra en annen versjon enn de hentede månedene (`blandet`).
   */
  const samling = useRef<Samling | null>(null)
  /** `oppdateres`: en måned som er vist, er utdatert, skal hentes igjen eller hentes på nytt nå, eller en samlet oppdatering pågår. */
  const merk = useCallback(() => {
    if (!levende.current) return
    const vist = ref.current.maneder
    settOppdateres(
      samling.current !== null || utdaterte.current.size > 0 || skitne.current.size > 0 || [...henter.current].some((m) => vist.has(m)),
    )
  }, [])

  /** En ny runde i den samlede oppdateringen (satt nedenfor, når hentingene finnes). */
  const omIgjen = useRef(() => {})

  /**
   * Dørklokken har ringt for grunnlaget, eller en måned er lest fra en annen versjon av grunnlaget: for roller som ikke
   * ser kvalifikasjonene begynner en samlet oppdatering, eller den venter på en ny runde.
   */
  const samle = useCallback(() => {
    if (serKvalifikasjoner(ref.current.role)) return
    if (samling.current) Object.assign(samling.current, { ved: null, forsok: 0 })
    else {
      samling.current = { ved: null, holdt: new Map(), forsok: 0 }
      settSamletGrunnlag(sistVist.current)
    }
    merk()
  }, [merk])

  const legg = useCallback(
    (rader: { maned: Maned; oppforinger: Lestoppforing[] }[], klokke: string | null, ved: number) => {
      const lest = rader.map(({ maned, oppforinger }): [Maned, Manedsdata] => {
        hentetVed.current.set(maned, ved)
        for (const o of oppforinger) versjonAv.current.set(o.entry, o.versjon)
        return [maned, { entries: oppforinger.map((o) => o.entry), versjoner: new Map(oppforinger.map((o) => [o.entry.id, o.versjon])), klokke }]
      })
      const s = samling.current
      if (s) for (const [m, d] of lest) s.holdt.set(m, d)
      else if (!serKvalifikasjoner(ref.current.role) && klokke !== klokkeFor(grunnlagRef.current)) {
        // Lest fra en annen versjon av grunnlaget enn den som vises: vises først når alt er hentet på nytt sammen.
        samle()
        samling.current!.holdt = new Map(lest)
        omIgjen.current()
      } else settManeder((forrige) => new Map([...forrige, ...lest]))
    },
    [settManeder, samle],
  )

  /**
   * Avslutter den samlede oppdateringen når grunnlaget og alle månedene er hentet etter den siste ringingen, og alle er
   * lest fra samme versjon av grunnlaget: alt vises på én gang. Er de lest fra ulike versjoner (grunnlaget er endret
   * mellom lesningene, og dørklokken har ikke ringt for det ennå), hentes alt på nytt, høyst `FORSOK` ganger.
   */
  const slipp = useCallback(() => {
    const s = samling.current
    if (!s || !levende.current || s.ved === null || hentetKallRef.current <= s.ved) return
    if (henter.current.size || skitne.current.size || utdaterte.current.size) return
    const klokke = klokkeFor(grunnlagRef.current)
    if ([...ref.current.maneder.keys(), ...s.holdt.keys()].some((m) => (s.holdt.get(m) ?? ref.current.maneder.get(m))!.klokke !== klokke)) {
      s.forsok += 1
      if (s.forsok < FORSOK) omIgjen.current()
      else {
        setForeldet(false)
        setHentefeil(ENDRET_UNDERVEIS)
      }
      return
    }
    samling.current = null
    settManeder((forrige) => new Map([...forrige, ...s.holdt]))
    settSamletGrunnlag(null)
    merk()
  }, [settManeder, merk])
  useEffect(() => slipp(), [grunnlag, hentetKall, slipp])

  /**
   * Henter månedene. `paNytt` er en henting fordi måneden er endret (dørklokken,
   * en konflikt): en måned som alt hentes, kan ha blitt lest før endringen, så
   * den hentes igjen når den hentingen er ferdig.
   */
  const hent = useCallback(
    async (onskede: readonly Maned[], paNytt = false) => {
      if (paNytt) for (const m of onskede) if (henter.current.has(m)) skitne.current.add(m)
      const nye = onskede.filter((m) => !henter.current.has(m))
      if (!nye.length) return merk()
      if (ref.current.venter.length) {
        for (const m of nye) skitne.current.add(m)
        merk()
        return
      }
      for (const m of nye) henter.current.add(m)
      merk()
      /** Månedene dette kallet har fått oppdatert eller lagt til side for en ny henting. */
      const ferdige = new Set<Maned>()
      // Gruppene hentes samtidig (#898); hver legges inn når den kommer, og en som feiler, rører ikke de andre.
      const svar = await Promise.allSettled(
        iKall(nye).map(async (gruppe) => {
          const rom = tidsromFor(gruppe)!
          const start = endringsnr.current
          const tilkobling = sanntidRef.current.nr
          const ved = naa()
          const svar = await hentKalendersvar(fagmiljo, rom.fra, rom.til)
          if (!levende.current) {
            // Svaret kom etter at kalenderen ble lukket (et sidebytte): det legges likevel i mellomlageret, så det ikke
            // hentes igjen neste gang (#898). Ikke når en egen endring kom imens: da kan svaret være lest før den.
            if (lagret.k && start === endringsnr.current) skrivManedene(lagret.k, lagret.visning, lagredeManeder(svar), ved)
            return
          }
          for (const m of gruppe) ferdige.add(m)
          if (start !== endringsnr.current || ref.current.venter.length) {
            for (const m of gruppe) skitne.current.add(m)
            return
          }
          legg(
            gruppe.map((maned) => ({ maned, oppforinger: svar.oppforinger.filter((o) => manedFor(o.entry.date) === maned) })),
            svar.grunnlagsklokke,
            ved,
          )
          for (const m of gruppe) utdaterte.current.delete(m)
          // Bare en henting som begynte etter den siste tilkoblingen, viser at det andre har endret, er med.
          settSanntid((s) => manederHentet(s, tilkobling, gruppe))
        }),
      )
      for (const m of nye) henter.current.delete(m)
      if (!levende.current) return
      const feil = svar.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      if (feil) {
        const feilet = nye.filter((m) => !ferdige.has(m))
        for (const m of feilet) utdaterte.current.add(m)
        setForeldet(feilet.every((m) => ref.current.maneder.has(m) || !!samling.current?.holdt.has(m)))
        setHentefeil((feil.reason as Error).message)
      } else if (!utdaterte.current.size) setHentefeil(null)
      if (levende.current && skitne.current.size && !ref.current.venter.length) {
        const igjen = [...skitne.current]
        skitne.current.clear()
        void hent(igjen, true)
      }
      merk()
      slipp()
    },
    [fagmiljo, legg, settSanntid, merk, slipp, lagret],
  )

  // En ny runde i den samlede oppdateringen: svar som er underveis eller lagt til side, forkastes, og alt som er
  // hentet, lagt til side eller hentes, hentes på nytt sammen med grunnlaget.
  omIgjen.current = () => {
    const s = samling.current
    if (!s || !levende.current) return
    const maneder = new Set([...ref.current.maneder.keys(), ...s.holdt.keys(), ...henter.current, ...utdaterte.current])
    endringsnr.current += 1
    s.ved = grunnlagsnr.current
    s.holdt = new Map()
    merk()
    if (maneder.size) void hent([...maneder], true)
    void hentGrunnlagPaNytt()
  }

  // Grunnlaget og månedene er lest fra ulike versjoner uten ringing (`blandet`): alt hentes på nytt sammen.
  useEffect(() => {
    if (!blandet || samling.current) return
    samle()
    omIgjen.current()
  }, [blandet, samle])

  const vis = useCallback((fra: IsoDate, til: IsoDate) => {
    setOnsket((f) => (f && f.fra === fra && f.til === til ? f : { fra, til }))
  }, [])
  useEffect(() => {
    if (!onsket) return
    const mangler = manederI(onsket.fra, onsket.til).filter(
      (m) => (!ref.current.maneder.has(m) && !samling.current?.holdt.has(m)) || utdaterte.current.has(m),
    )
    if (mangler.length) void hent(mangler)
  }, [onsket, hent])

  const hentet = useCallback((fra: IsoDate, til: IsoDate) => manederI(fra, til).every((m) => maneder.has(m)), [maneder])
  const provIgjen = useCallback(() => {
    setHentefeil(null)
    const s = samling.current
    if (s) {
      s.forsok = 0
      omIgjen.current()
      return
    }
    void hent([...(onsket ? manederI(onsket.fra, onsket.til) : []), ...utdaterte.current])
    if (sanntidRef.current.grunnlag) void hentGrunnlagPaNytt()
  }, [onsket, hent, hentGrunnlagPaNytt])

  // Et annet fagmiljø, en annen rolle eller medarbeider (`Kalenderdata` lager en ny kalender): det som venter,
  // sendes ikke, og svarene på kall som er underveis, gjør ingenting.
  useEffect(() => {
    levende.current = true
    return () => {
      levende.current = false
      for (const v of ref.current.venter) v.svar(false)
      ref.current.venter = []
    }
  }, [])

  // --- Sanntid --------------------------------------------------------------------------
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const ringt = new Set<Maned>()
    let grunnlagRingt = false
    const kjor = () => {
      tidtaker = null
      // Noe er endret, også i måneder som ikke er hentet: det som bygger på mer enn det som er hentet, spør på nytt.
      if (ringt.size || grunnlagRingt) setEndringsklokke((n) => n + 1)
      // En samlet oppdatering (roller som ikke ser kvalifikasjonene): serverens vurdering i hver registrering bygger
      // på grunnlaget, så alt som er hentet, lagt til side eller hentes nå, er foreldet og hentes på nytt sammen med
      // grunnlaget (`omIgjen`).
      const s = samling.current
      if (grunnlagRingt && s) {
        grunnlagRingt = false
        ringt.clear()
        omIgjen.current()
        return
      }
      // Hentede måneder (også de som er lagt til side), og de som hentes nå (også første gang): svaret kan være lest før endringen.
      const hentede = new Set([...ref.current.maneder.keys(), ...(s?.holdt.keys() ?? [])])
      const maneder = [...ringt].filter((m) => hentede.has(m) || henter.current.has(m) || utdaterte.current.has(m))
      ringt.clear()
      if (maneder.length) void hent(maneder, true)
      if (grunnlagRingt) {
        grunnlagRingt = false
        void hentGrunnlagPaNytt()
      }
    }
    const senere = () => {
      if (!tidtaker) tidtaker = setTimeout(kjor, 250)
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: (_n, rad) => {
        // Kladdens rad (bare for dem som redigerer kalenderen) gjelder kladden, ikke grunnlaget.
        const r = ringingen(rad)
        if (r.slag === 'kladd') {
          setKladdklokke((n) => n + 1)
          return
        }
        // Aktivitetene hentes for seg og påvirker ikke planen (#701), heller ikke ferievurderingene (#1041).
        if (r.slag === 'aktiviteter' || r.slag === 'ferie') return
        // En godkjenning eller et avslag er endret, også uten endrede registreringer (#1044): ferien hentes på nytt.
        if (r.slag === 'feriekalender') {
          setEndringsklokke((n) => n + 1)
          return
        }
        // En gjentakende status er endret (bare med funksjonen), også uten endrede celler: listen over
        // gjentakelser hentes på nytt (`endringsklokke`), og kladden, så et foreldet forslag vises som det.
        if (r.slag === 'serier') {
          setEndringsklokke((n) => n + 1)
          setKladdklokke((n) => n + 1)
          return
        }
        if (r.slag === 'maned') ringt.add(r.maned)
        else {
          grunnlagRingt = true
          samle()
        }
        senere()
      },
      vedStatus: (status) => {
        if (status === 'frakoblet') {
          // Ingen ny henting og ingen ny tilkobling herfra (klienten kobler selv til igjen); bare beskjed.
          settSanntid(frakoblet)
          return
        }
        // Tilkoblet, første gang eller igjen: en endring før kanalen sto, eller mens den var nede, har ikke
        // ringt. Det som er hentet, og det som hentes nå, hentes én gang til, og grunnlaget med.
        const alle = [...ref.current.maneder.keys(), ...(samling.current?.holdt.keys() ?? []), ...henter.current, ...utdaterte.current]
        settSanntid((s) => tilkoblet(s, alle))
        setKladdklokke((n) => n + 1)
        for (const m of alle) ringt.add(m)
        grunnlagRingt = true
        samle()
        senere()
      },
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, hent, hentGrunnlagPaNytt, settSanntid, samle])

  // Månedene fra mellomlageret som kan være endret mens kalenderen ikke ble vist, hentes på nytt i bakgrunnen; det
  // som vises, står imens (#898). Etter at dørklokken lytter, så en endring etter hentingen ringer.
  useEffect(() => {
    if (lagret.gamle.length) void hent(lagret.gamle, true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // --- Endringene -------------------------------------------------------------------------
  const kjorer = useRef(false)

  /** Cellene etter svaret fra databasen. */
  const leggCeller = useCallback(
    (celler: readonly Lagretcelle[]) => {
      endringsnr.current += 1
      for (const c of celler) for (const o of c.alle) versjonAv.current.set(o.entry, o.versjon)
      // Også i månedene som er lagt til side, så de ikke skriver over endringen når de vises.
      const s = samling.current
      if (s) s.holdt = medCeller(s.holdt, celler)
      settManeder((forrige) => medCeller(forrige, celler))
    },
    [settManeder],
  )


  /** Gjør én ventende endring mot databasen; gir cellene før og etter. */
  const send = useCallback(
    async (v: Venter): Promise<Historiecelle[]> => {
      const b0 = bekreftetFra(ref.current.maneder)
      const for_ = cellerI(b0.entries)
      // Fra det brukeren så, med revisjonene da, til målet: har noen endret cellen siden, avviser databasen
      // endringen (PT409), også når dørklokken har hentet den nye revisjonen imens.
      const sett: CalendarEntry[] = []
      const settVersjoner = new Map<string, Celleversjon>()
      const settStand = new Map<string, Cellestand>()
      for (const [k, x] of v.sett) {
        const s = 'etter' in x ? etterEgen(x.etter, k, for_.get(k), standI(b0, for_.get(k))) : x
        sett.push(...s.celle)
        for (const [id, versjon] of s.stand) settVersjoner.set(id, versjon)
        settStand.set(k, s.stand)
      }
      // Statusen og fritaket i én endring, lagret samlet eller ikke i det hele tatt.
      const { endringer, celler } = endringerMellom(sett, [...v.mal.values()].flat(), settVersjoner)
      const endret = new Set(celler.map(nokkelFor))
      const berort = new Set([...endret, ...v.mal.keys()])
      let lagrede: readonly Endretcelle[] = []
      if (endringer.length && v.kladd) {
        const startet = tikk()
        const r = await endreKalenderMedKladd(fagmiljo, endringer, kladdUt(v.kladd.ut), kladdInn(v.kladd.inn))
        lagrede = r.celler
        leggCeller(r.celler)
        v.kladdsvar = { svar: r.kladd, startet }
      } else if (endringer.length) {
        lagrede = await endreKalender(fagmiljo, endringer)
        leggCeller(lagrede)
      }
      // Angre og gjør om – og «Fjern unntak» i en fraværsperiode (`knytt`) – gir en forekomst av en gjentakelse
      // («Bare denne dagen») tilbake til serien, uttrykkelig og med revisjonen cellen nettopp fikk; en vanlig endring
      // gjør det aldri. Med `knytt` gjelder det også en celle som alt hadde seriens innhold (ingen endring å
      // lagre), med revisjonen den har. Lykkes det ikke (serien er endret imens), står cellen som vanlig
      // registrering, og brukeren får beskjed: senere endringer av serien gjelder ikke dagen (#1107).
      if (v.slag.type !== 'ny' || v.slag.knytt) {
        const lagret = new Map(lagrede.map((c) => [cellKey(c.personId, c.date), c.alle] as const))
        for (const [k, celle] of v.mal) {
          const her: readonly { entry: CalendarEntry; versjon?: Celleversjon }[] | undefined = lagret.has(k)
            ? lagret.get(k)
            : v.slag.type === 'ny'
              ? (for_.get(k) ?? []).map((entry) => ({ entry, versjon: b0.versjoner.get(entry.id) }))
              : undefined
          for (const e of celle) {
            // Registreringen med samme status som ikke alt er i en serie, gis tilbake til serien.
            const o = e.series ? her?.find((x) => x.entry.statusId === e.statusId) : undefined
            if (!e.series || !o || o.entry.series || !o.versjon) continue
            try {
              leggCeller(await gjenopprettForekomst(fagmiljo, e.series, e.date, o.versjon.revisjon))
              // Revisjonen cellen fikk, er den neste endringen fra denne fanen bundet til.
              endret.add(k)
            } catch (feil) {
              v.varsel = { tekst: `${v.slag.type === 'ny' ? IKKE_KNYTTET : IKKE_KNYTTET_ANGRE}: ${(feil as Error).message}`, tone: 'error' }
            }
          }
        }
      }
      const b1 = bekreftetFra(ref.current.maneder)
      const etter = cellerI(b1.entries)
      // En celle endringen ikke rørte, står slik brukeren så den.
      v.resultat = new Map([...v.mal.keys()].map((k) => [k, endret.has(k) ? standI(b1, etter.get(k)) : (settStand.get(k) ?? TOM_STAND)]))
      return [...berort].flatMap((k) => {
        const x = for_.get(k) ?? []
        const y = etter.get(k) ?? []
        if (sammeCelle(x, y)) return []
        const [date, personId] = k.split('|') as [IsoDate, string]
        return [{ personId, date, for: x, etter: y, forVersjon: standI(b0, x), etterVersjon: standI(b1, y) }]
      })
    },
    [fagmiljo, leggCeller],
  )

  const kjorKo = useCallback(async () => {
    if (kjorer.current) return
    kjorer.current = true
    try {
      while (levende.current && ref.current.venter.length) {
        const v = ref.current.venter[0]!
        let ok = false
        try {
          const celler = await send(v)
          if (!levende.current) return
          ok = true
          const lagret: Historie | undefined = celler.length
            ? { label: v.label, celler, nr: v.slag.type === 'ny' ? nyttSteg() : v.slag.historie.nr, ...(v.kladd ? { kladd: kladdcellerEtter(v) } : {}) }
            : undefined
          if (v.kladdsvar) setKladdsvar(v.kladdsvar)
          if (lagret) {
            const o = v.slag.type === 'ny' ? null : egneOverganger(v, v.slag.historie, lagret)
            setHistorie((h) => {
              if (v.slag.type === 'ny') return { past: [...h.past, lagret].slice(-MAKS_HISTORIE), future: [] }
              const x = v.slag.historie
              const past = medKladdrevisjoner(medGjenopprettede(h.past.filter((y) => y !== x), x, lagret), o!.kladd)
              const future = medKladdrevisjoner(medGjenopprettede(h.future.filter((y) => y !== x), x, lagret), o!.kladd)
              return v.slag.type === 'angre' ? { past, future: [lagret, ...future] } : { past: [...past, lagret], future }
            })
            // Lagene over (kladden) binder stegene sine til de nye revisjonene.
            if (o) for (const f of lyttere.current) f(o)
          }
          if (v.varsel) notify(v.varsel.tekst, v.varsel.tone, lagret?.nr)
        } catch (e) {
          if (!levende.current) return
          const feil = e as Error
          notify(lagringsfeiltekst(feil), 'error')
          const forkastet = ref.current.venter
          settVenter([])
          for (const x of forkastet.slice(1)) x.svar(false)
          v.svar(false)
          if (feil instanceof Kalenderfeil && feil.konflikt) {
            void hent([...new Set([...v.mal.keys()].map((k) => manedFor(k.split('|')[0]!)))], true)
            // Var det kladden som var endret, hentes også den.
            if (v.kladd) setKladdklokke((n) => n + 1)
          }
          // En endring som ikke kan angres lenger, står ikke igjen.
          if (v.slag.type !== 'ny') {
            const h = v.slag.historie
            setHistorie((x) => ({ past: x.past.filter((y) => y !== h), future: x.future.filter((y) => y !== h) }))
          }
          break
        }
        settVenter(ref.current.venter.slice(1))
        v.svar(ok)
      }
    } finally {
      kjorer.current = false
    }
    if (levende.current && skitne.current.size) {
      const igjen = [...skitne.current]
      skitne.current.clear()
      void hent(igjen, true)
    }
  }, [send, notify, hent, settVenter])

  const legInn = useCallback(
    (label: string, mal: Map<string, Celle>, sett: Map<string, Sett>, slag: Slag, varsel?: Varsel, kladd?: Venter['kladd']): Promise<boolean> =>
      new Promise<boolean>((svar) => {
        const v: Venter = { label, mal: new Map(), sett, slag, svar, ...(varsel ? { varsel } : {}), ...(kladd ? { kladd } : {}) }
        // Hver viste registrering knyttes til endringen den kommer fra (en kopi når den er brukt før).
        for (const [k, celle] of mal) {
          v.mal.set(
            k,
            celle.map((e) => {
              const egen = versjonAv.current.has(e) || fraEndring.current.has(e) ? { ...e } : e
              fraEndring.current.set(egen, v)
              return egen
            }),
          )
        }
        settVenter([...ref.current.venter, v])
        void kjorKo()
      }),
    [kjorKo, settVenter],
  )

  /**
   * Sender overgangen (`send`) når alle vaktene sier ja; ellers ingenting (`false`). Uten vakter, eller når ingen av
   * dem venter på brukeren, sendes den med en gang, så rekkefølgen i køen er den samme som uten vakter.
   */
  const etterVaktene = useCallback((celler: readonly Celleovergang[], send: () => Promise<boolean>): Promise<boolean> => {
    const svar = [...vakter.current].map((v) => v(celler))
    if (svar.every((x) => x === true)) return send()
    return Promise.all(svar).then((ja) => (ja.every(Boolean) ? send() : false))
  }, [])
  const vaktOvergang = useCallback((v: Overgangsvakt) => {
    vakter.current.add(v)
    return () => void vakter.current.delete(v)
  }, [])

  /** Kan rollen gjøre overgangen? Uten `editCalendar` gjelder reglene for egne statuser. */
  const sperre = useCallback((for_: PlannerState, etter: PlannerState): string | null => {
    const { role: r, meg: m, today: t } = ref.current
    if (!can(r, 'editOwnStatus')) return 'Du kan ikke endre kalenderen.'
    if (can(r, 'editCalendar')) return null
    return ownChangeBlocker(for_, etter, m, t)
  }, [])

  const commit = useCallback(
    (label: string, next: PlannerState, base?: PlannerState, varsel?: Varsel, kladd?: readonly Kladdcelle[], valg?: Commitvalg): Promise<boolean> => {
      const vist = ref.current.state
      const mal = malMellom((base ?? vist).entries, next.entries)
      if (!mal.size) return Promise.resolve(true)
      const blokk = sperre(vist, base && base !== vist ? { ...next, entries: medMal(vist.entries, mal) } : next)
      if (blokk) throw new DomainError(blokk)
      // Det brukeren så i hver celle: slik den siste endringen fra denne fanen som tilstanden ble tegnet med,
      // etterlot den, ellers slik databasen hadde den da. Også en tom celle bindes til nettopp det.
      const fraEntries = (base ?? vist).entries
      const u = utsnitt.current.get(fraEntries)
      const fra = cellerI(u ? u.bekreftet.entries : fraEntries)
      const sett = new Map<string, Sett>()
      for (const k of mal.keys()) {
        const w = u ? sisteMed(u.venter, k) : undefined
        const celle = w ? [] : (fra.get(k) ?? [])
        const egen = u ? undefined : celle.map((e) => fraEndring.current.get(e)).find((x) => !!x)
        const stand = u ? standI(u.bekreftet, celle) : standFor(celle, (e) => versjonAv.current.get(e))
        sett.set(k, w ? { etter: w } : egen ? { etter: egen } : { celle, stand })
      }
      const send = () => legInn(label, mal, sett, valg?.knytt ? { type: 'ny', knytt: true } : { type: 'ny' }, varsel, kladd && { ut: kladd, inn: [] })
      const fraCeller = cellerI(fraEntries)
      return etterVaktene([...mal].map(([k, etter]) => overgang(k, fraCeller.get(k) ?? [], etter)), send)
    },
    [sperre, legInn, etterVaktene],
  )

  const leggTilSteg = useCallback((label: string, angre: Motsteg) => {
    const nr = nyttSteg()
    setHistorie((h) => ({ past: [...h.past, { label, celler: [], nr, motsteg: angre }].slice(-MAKS_HISTORIE), future: [] }))
    return nr
  }, [])

  const taImot = useCallback(
    ({ celler, kladd }: Samletlagret) => {
      if (celler?.length) leggCeller(celler)
      if (kladd) setKladdsvar(kladd)
    },
    [leggCeller],
  )

  const motstegKjorer = useRef(false)
  /** Angrer eller gjør om en endring utenfor cellene; den flyttes til den andre listen med steget som snur den. */
  const kjorMotsteg = useCallback(
    async (item: Historie & { motsteg: Motsteg }, retning: 'angre' | 'gjorom') => {
      motstegKjorer.current = true
      const uten = (h: { past: Historie[]; future: Historie[] }) => ({ past: h.past.filter((y) => y !== item), future: h.future.filter((y) => y !== item) })
      try {
        const r = await item.motsteg()
        if (!levende.current) return
        const neste: Historie = { ...item, motsteg: r.motsteg }
        setHistorie((h) => {
          const { past, future } = uten(h)
          return retning === 'angre' ? { past, future: [neste, ...future] } : { past: [...past, neste], future }
        })
        if (r.melding) notify(r.melding, 'info')
        taImot(r)
        void hent(manederI(r.fra, r.til).filter((m) => ref.current.maneder.has(m)), true)
      } catch (e) {
        if (!levende.current) return
        notify(`«${item.label}» kan ikke ${retning === 'angre' ? 'angres' : 'gjøres om'}: ${e instanceof Error ? e.message : String(e)}`, 'error')
        setHistorie(uten)
      } finally {
        motstegKjorer.current = false
      }
    },
    [notify, hent, taImot],
  )

  const steg = useCallback(
    (retning: 'angre' | 'gjorom') => {
      const { historie: h, state: vist } = ref.current
      const b = bekreftetFra(ref.current.maneder)
      const item = retning === 'angre' ? h.past[h.past.length - 1] : h.future[0]
      if (!item) return
      if (ref.current.venter.length || motstegKjorer.current) {
        notify('Vent til den forrige endringen er lagret.', 'info')
        return
      }
      if (item.motsteg) {
        void kjorMotsteg(item as Historie & { motsteg: Motsteg }, retning)
        return
      }
      const naa = cellerI(b.entries)
      const endret = item.celler.some((c) => {
        const k = cellKey(c.personId, c.date)
        return !sammeStand(c.etterVersjon, standI(b, naa.get(k))) || c.etter.length !== (naa.get(k)?.length ?? 0)
      })
      const tekst = retning === 'angre' ? 'angres' : 'gjøres om'
      if (endret) {
        notify(`«${item.label}» kan ikke ${tekst}: kalenderen er endret siden.`, 'error')
        setHistorie((x) => ({ past: x.past.filter((y) => y !== item), future: x.future.filter((y) => y !== item) }))
        return
      }
      const mal = new Map<string, Celle>(item.celler.map((c) => [cellKey(c.personId, c.date), c.for]))
      const etter = { ...vist, entries: medMal(vist.entries, mal) }
      const blokk = sperre(vist, etter)
      if (blokk) {
        notify(`«${item.label}» kan ikke ${tekst}: ${blokk}`, 'error')
        return
      }
      // Med revisjonene som nettopp er kontrollert, så en endring som kommer inn før den sendes, avvises.
      const sett = new Map<string, Sett>(
        item.celler.map((c) => {
          const k = cellKey(c.personId, c.date)
          const celle = naa.get(k) ?? []
          return [k, { celle, stand: standI(b, celle) }]
        }),
      )
      // Kladdcellene endringen tok ut, settes inn igjen ved angre og tas ut igjen ved gjør om.
      const kladd = item.kladd && (retning === 'angre' ? { ut: [], inn: item.kladd } : { ut: item.kladd, inn: [] })
      // Som andre vellykkede endringer får angre ingen melding: kalenderen viser den (personal-design.md §2).
      const celler = item.celler.map((c) => overgang(cellKey(c.personId, c.date), c.etter, c.for))
      void etterVaktene(celler, () => legInn(item.label, mal, sett, { type: retning, historie: item }, undefined, kladd))
    },
    [notify, sperre, legInn, kjorMotsteg, etterVaktene],
  )
  const undo = useCallback(() => steg('angre'), [steg])
  const sisteEndring = historie.past[historie.past.length - 1]
  const meldinger = useMemo(() => medAngre(toasts, sisteEndring?.nr ?? null), [toasts, sisteEndring])
  const angreFra = useCallback(
    (id: number) => {
      const h = ref.current.historie.past
      angreFraMelding(toasts, id, h[h.length - 1]?.nr ?? null, fjernMelding, undo)
    },
    [toasts, fjernMelding, undo],
  )
  const redo = useCallback(() => steg('gjorom'), [steg])
  const glemGjorOm = useCallback(() => setHistorie((h) => (h.future.length ? { ...h, future: [] } : h)), [])
  const paEgneOverganger = useCallback((f: (o: { operativ: Overgang; kladd: Overgang }) => void) => {
    lyttere.current.add(f)
    return () => void lyttere.current.delete(f)
  }, [])
  const bindKladd = useCallback(
    (o: Overgang) => setHistorie((h) => ({ past: medKladdrevisjoner(h.past, o), future: medKladdrevisjoner(h.future, o) })),
    [],
  )
  const revisjon = useCallback((e: CalendarEntry) => versjonAv.current.get(e)?.revisjon, [])
  const versjon = useCallback((e: CalendarEntry) => versjonAv.current.get(e), [])
  const hentPaNytt = useCallback((fra: IsoDate, til: IsoDate) => hent(manederI(fra, til).filter((m) => ref.current.maneder.has(m)), true), [hent])
  const lagrer = useCallback(() => kjorer.current || motstegKjorer.current || ref.current.venter.length > 0, [])

  // Medarbeiderne fra det samme, samstemte grunnlaget som tilstanden.
  const aktiv = useMemo(() => new Map(vistGrunnlag.medarbeidere.map((m) => [m.id, m])), [vistGrunnlag.medarbeidere])
  const aktivPaa = useCallback(
    (personId: string, dato: IsoDate) => {
      const m = aktiv.get(personId)
      return !!m && erAktivPaa(m, dato)
    },
    [aktiv],
  )
  const utenfor = useCallback((personId: string, dato: IsoDate) => utenforPaa(aktiv.get(personId), dato), [aktiv])
  const begynner = useMemo(() => begynnerPaa(meg ? aktiv.get(meg) : undefined, today), [aktiv, meg, today])
  const venterad = useCallback<Venterad>((personId, dato) => personId === meg && utenfor(personId, dato) === 'Ikke begynt', [meg, utenfor])

  const erForeldet = hentefeil !== null && foreldet
  const underOppdatering = oppdateres || blandet
  const sanntidNede = kanVaereForeldet(sanntid)
  const undoLabel = sisteEndring?.label ?? null
  const undoNr = sisteEndring?.nr ?? null
  const redoLabel = historie.future[0]?.label ?? null
  const redoNr = historie.future[0]?.nr ?? null
  // Samme objekt til noe i det endres, så en tegning her uten endring ikke tegner alt under på nytt (#1112).
  const verdi = useMemo(
    (): Kalenderdata => ({
      state,
      role,
      today,
      meg,
      fagmiljo,
      aktivPaa,
      utenfor,
      begynner,
      venterad,
      vis,
      hentet,
      hentefeil,
      foreldet: erForeldet,
      provIgjen,
      oppdateres: underOppdatering,
      sanntidNede,
      commit,
      leggTilSteg,
      undo,
      redo,
      undoLabel,
      redoLabel,
      toasts: meldinger,
      notify,
      dismiss,
      angreFra,
      undoNr,
      redoNr,
      glemGjorOm,
      revisjon,
      versjon,
      taImot,
      kladdklokke,
      endringsklokke,
      hentPaNytt,
      bekreftTilgang: hentGrunnlagPaNytt,
      lagrer,
      kladdsvar,
      bindKladd,
      paEgneOverganger,
      vaktOvergang,
    }),
    [
      state,
      role,
      today,
      meg,
      fagmiljo,
      aktivPaa,
      utenfor,
      begynner,
      venterad,
      vis,
      hentet,
      hentefeil,
      erForeldet,
      provIgjen,
      underOppdatering,
      sanntidNede,
      commit,
      leggTilSteg,
      undo,
      redo,
      undoLabel,
      redoLabel,
      meldinger,
      notify,
      dismiss,
      angreFra,
      undoNr,
      redoNr,
      glemGjorOm,
      revisjon,
      versjon,
      taImot,
      kladdklokke,
      endringsklokke,
      hentPaNytt,
      hentGrunnlagPaNytt,
      lagrer,
      kladdsvar,
      bindKladd,
      paEgneOverganger,
      vaktOvergang,
    ],
  )
  return <Kalenderdatagiver verdi={verdi}>{children}</Kalenderdatagiver>
}

/** Meldingene, med «Angre» på den som gjelder steget som angres nå (`undoNr`). Brukes også av kladdlaget, med begge lagenes rekkefølge. */
export const medAngre = (toasts: readonly Melding[], undoNr: number | null): Melding[] =>
  toasts.map((t) => ({ ...t, undoable: t.steg !== undefined && t.steg === undoNr }))

/** «Angre» i en melding: angrer bare når meldingen gjelder steget som angres nå; meldingen lukkes uansett. */
export function angreFraMelding(toasts: readonly Melding[], id: number, undoNr: number | null, lukk: (id: number) => void, angre: () => void) {
  const t = toasts.find((x) => x.id === id)
  lukk(id)
  if (t?.steg !== undefined && t.steg === undoNr) angre()
}

/**
 * Kladdcellene steget har etter at endringen er lagret: de den tok ut (ny
 * endring og gjør om), eller etter en angre de som ble satt inn igjen, slik
 * kladden fikk dem (med de nye revisjonene, så en gjør om tar ut nettopp dem).
 */
function kladdcellerEtter(v: Venter): Kladdcelle[] {
  if (!v.kladd) return []
  if (!v.kladd.inn.length) return [...v.kladd.ut]
  const nye = new Map((v.kladdsvar?.svar.kladd?.celler ?? []).map((c) => [cellKey(c.personId, c.date), c]))
  return v.kladd.inn.flatMap((c) => nye.get(cellKey(c.personId, c.date)) ?? [])
}
