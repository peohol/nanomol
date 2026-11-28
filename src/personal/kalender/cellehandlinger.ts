/**
 * Det visningene får fra kalenderen (`Kalender.tsx`), likt i dag, uke,
 * måned og helår: hvem som vises, hva en celle gjør når den trykkes, filtrene
 * og dekningen. Visningene merker bare elementene for flyttingen
 * (`data-flytt`, `data-flytt-tom`, `data-mal-dato`, `data-mal-person`), og
 * flyttingen (`flytting/`) leser dem; ingen av dem kjenner hverandre.
 */
import type { Cell } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person } from '@delt/personal/types'
import type { Dekning, Visning } from './visning'

export interface Cellehandlinger {
  /** Medarbeiderne som vises (etter filteret), i fast rekkefølge. */
  folk: Person[]
  /** Alle medarbeiderne i perioden, også de som er skjult. */
  alle: Person[]
  /** Vaktplanansvarlig: kan flytte og slette alt og velge flere. */
  planlegger: boolean
  /** Trykk på en celle: åpner statusboblen, eller velger cellen i flervalg. Uten person: en dag i måneden. */
  aapne: (personId: string | undefined, dag: IsoDate, anker: HTMLElement | null) => void
  /** Sletter statusen (dobbeltklikk): vaktplanansvarlige alt, andre egne statuser uten sperre (A-NY-17, A-NY-18). */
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
}
