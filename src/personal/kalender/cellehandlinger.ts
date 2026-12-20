/**
 * Det visningene får fra kalenderen (`Kalender.tsx`), likt i dag, uke,
 * måned og tidslinjen: hvem som vises, hva en celle gjør når den trykkes, filtrene
 * og dekningen. Visningene merker bare elementene for flyttingen
 * (`data-flytt`, `data-flytt-tom`, `data-mal-dato`, `data-mal-person`), og
 * flyttingen (`flytting/`) leser dem; ingen av dem kjenner hverandre.
 */
import type { Cell } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person } from '@delt/personal/types'
import type { Forlopsoppslag } from './forlop'
import type { Dekning, Utenfortekst, Venterad, Visning } from './visning'

/** Tastene ved et klikk på en celle: Ctrl/Cmd eller Shift velger cellen, Shift fra den forrige (A-FLT-01). */
export interface Klikkvalg {
  velg: boolean
  omrade: boolean
  /** Registreringen som ble trykket i en celle med flere statuser (`data-oppforing`, #1028). */
  oppforing?: string
}
export const klikkvalg = (ev: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'> & { target?: EventTarget | null }): Klikkvalg => ({
  ...trykket(ev),
  velg: ev.shiftKey || ev.ctrlKey || ev.metaKey,
  omrade: ev.shiftKey,
})

/** Bare registreringen som ble trykket (`data-oppforing`, #1028), uten flervalg: til kort som alltid åpner boblen. */
export const trykket = (ev: { target?: EventTarget | null }): Klikkvalg => {
  const oppforing = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-oppforing]')?.dataset.oppforing : undefined
  return { velg: false, omrade: false, ...(oppforing ? { oppforing } : {}) }
}

export interface Cellehandlinger {
  /** Medarbeiderne som vises (etter filteret), i fast rekkefølge. */
  folk: Person[]
  /** Alle medarbeiderne i perioden, også de som er skjult. */
  alle: Person[]
  /** Vaktplanansvarlig: kan flytte og slette alt og velge flere. */
  planlegger: boolean
  /**
   * Kan den innloggede bare lese medarbeiderens celler? Kolleger for andres
   * celler (A-NY-17, P7c): de får ingen redigering å forsøke. En registrering
   * åpnes for lesing, en tom celle gjør ingenting, og flervalget tar dem ikke med.
   */
  bareLese: (personId: string) => boolean
  /**
   * Hvem plussknappen i måneden gir en status dagen: vaktplanansvarlige velger
   * medarbeider (`{}`), andre går rett til sin egen statusvelger når de kan
   * endre dagen; `null`: ingen plussknapp (P7c).
   */
  pluss: (dag: IsoDate) => { personId?: string } | null
  /**
   * Trykk på en celle: åpner statusboblen, eller velger cellen i flervalg, også
   * med Ctrl/Cmd eller Shift utenfor det (`valg`). Uten person: en dag i måneden.
   */
  aapne: (personId: string | undefined, dag: IsoDate, anker: HTMLElement | null, valg?: Klikkvalg) => void
  /** Sletter statusen (dobbeltklikk, ikke i flervalg): vaktplanansvarlige alt, andre egne statuser uten sperre (A-NY-17, A-NY-18). */
  slett: (entry: CalendarEntry) => void
  /** Står statusen frem etter Fremhev-filteret? Uten filter står alt frem. */
  fremhevet: (entry?: CalendarEntry) => boolean
  /** Cellene som er valgt i flervalg. */
  valgte: Cell[]
  flervalg: boolean
  /** Vises dagen etter Helg-filteret? I dag vises alltid. */
  vises: (dag: IsoDate) => boolean
  /** Gå til en visning og dato. */
  gaa: (visning: Visning, dag: IsoDate) => void
  dekning: (dag: IsoDate) => Dekning
  /** Er medarbeideren med i kalenderen dagen? */
  aktivPaa: (personId: string, dag: IsoDate) => boolean
  /** Det en dag medarbeideren ikke er med, heter (`Kalenderdata.utenfor`). */
  utenfor: (personId: string, dag: IsoDate) => Utenfortekst
  /** Har medarbeideren raden sin dagen uten å være med (`Kalenderdata.venterad`, #1158)? */
  venterad: Venterad
  /** Det sammenhengende forløpet med samme status som dagen er en del av, også utenfor det som vises (#843). */
  forlop: Forlopsoppslag
}
