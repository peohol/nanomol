/**
 * Fanene i personalkalenderen (`#/kalender`, docs/personal.md §8.8), i den
 * rekkefølgen de står. En ny fane er én oppføring her og ett ledd i
 * `KALENDERFANER` (`src/domain/rute.ts`); siden, adressen og fanelista følger
 * av den.
 *
 * `vis` sier hvilke roller som ser fanen, etter rollen databasen gir
 * (`personal.kan`). Det er et grensesnitt, ikke en kontroll: hver kommando
 * kontrollerer rollen på nytt på serveren (K-TIL-2).
 */
import type { ComponentType } from 'react'
import { can } from '@delt/personal/permissions'
import type { IsoDate, Role } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../auth/rettigheter'
import type { Kalenderfane } from '../domain/rute'
import type { Personalgrunnlag } from './grunnlag'
import type { Kikonnavn } from './kalender/deler'
import { Kalenderside } from './kalender/Kalender'
import { Vaktfordelingside } from './kalender/Vaktfordeling'
import { Medarbeidere } from './medarbeidere/Medarbeidere'
import { Minevakterside } from './mine/Minevakter'
import { Regler } from './regler/Regler'

/** Det hver fane får: fagmiljøet og grunnlaget for kalenderen der. */
export interface Faneinnhold {
  fagmiljo: Fagmiljoreferanse
  grunnlag: Personalgrunnlag
  /** Henter grunnlaget på nytt, etter en endring; svarer om nettopp denne hentingen ble det som vises. */
  hentPaNytt: () => Promise<boolean>
  /** Bare selve kalenderen: dagen den åpner på i dagsvisningen, og når den er åpnet. */
  dag?: IsoDate
  dagApnet?: () => void
}

export interface Kalenderfanedefinisjon {
  /** Leddet i adressen; `undefined` for selve kalenderen (`#/kalender`). */
  id: Kalenderfane | undefined
  navn: string
  /** Ikonet foran navnet i fanerekken. */
  ikon: Kikonnavn
  vis: (rolle: Role) => boolean
  Innhold: ComponentType<Faneinnhold>
}

export const KALENDERFANEDEFINISJONER: readonly Kalenderfanedefinisjon[] = [
  { id: undefined, navn: 'Kalender', ikon: 'kalender', vis: (rolle) => can(rolle, 'view'), Innhold: Kalenderside },
  { id: 'mine', navn: 'Mine vakter', ikon: 'minevakter', vis: (rolle) => can(rolle, 'view'), Innhold: Minevakterside },
  { id: 'vaktfordeling', navn: 'Vaktfordeling', ikon: 'vaktfordeling', vis: (rolle) => can(rolle, 'editCalendar'), Innhold: Vaktfordelingside },
  { id: 'medarbeidere', navn: 'Medarbeidere', ikon: 'grupper', vis: (rolle) => can(rolle, 'editPeople'), Innhold: Medarbeidere },
  { id: 'regler', navn: 'Regler', ikon: 'regler', vis: (rolle) => can(rolle, 'editRules'), Innhold: Regler },
]

/** Fanene rollen ser. Selve kalenderen ser alle som ser siden. */
export const fanerFor = (rolle: Role) => KALENDERFANEDEFINISJONER.filter((f) => f.vis(rolle))
