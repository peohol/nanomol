/**
 * Fanene i personalkalenderen (`#/kalender`, docs/personal.md §8.8), i den
 * rekkefølgen de står. En ny fane er én oppføring her og ett ledd i
 * `KALENDERFANER` (`src/domain/rute.ts`); siden, adressen og fanelista følger
 * av den.
 *
 * `vis` sier hvilke roller som ser fanen, etter rollen databasen gir
 * (`personal.kan`), og hvilke funksjoner den krever i fagmiljøet utover
 * `personal` (`har`, fra rettighetene). Det er et grensesnitt, ikke en
 * kontroll: hver kommando kontrollerer rollen og funksjonen på nytt på
 * serveren (K-TIL-2, §9.1 i docs/personal-aktiviteter.md).
 */
import type { ComponentType } from 'react'
import { can } from '@delt/personal/permissions'
import type { IsoDate, Role } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../auth/rettigheter'
import type { Kalenderfane } from '../domain/rute'
import type { Personalgrunnlag } from './grunnlag'
import type { Kikonnavn } from './kalender/deler'
import { AKTIVITETSFUNKSJON } from './aktiviteter/api'
import { Aktiviteterside } from './aktiviteter/Aktiviteterside'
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

/** Om den innloggede har funksjonen i fagmiljøet kalenderen gjelder. */
export type Harfunksjon = (funksjon: string) => boolean

export interface Kalenderfanedefinisjon {
  /** Leddet i adressen; `undefined` for selve kalenderen (`#/kalender`). */
  id: Kalenderfane | undefined
  navn: string
  /** Ikonet foran navnet i fanerekken. */
  ikon: Kikonnavn
  vis: (rolle: Role, har: Harfunksjon) => boolean
  Innhold: ComponentType<Faneinnhold>
}

export const KALENDERFANEDEFINISJONER: readonly Kalenderfanedefinisjon[] = [
  { id: undefined, navn: 'Kalender', ikon: 'kalender', vis: (rolle) => can(rolle, 'view'), Innhold: Kalenderside },
  { id: 'mine', navn: 'Mine vakter', ikon: 'minevakter', vis: (rolle) => can(rolle, 'view'), Innhold: Minevakterside },
  {
    id: 'aktiviteter',
    navn: 'Aktiviteter',
    ikon: 'aktiviteter',
    vis: (rolle, har) => can(rolle, 'createActivity') && har(AKTIVITETSFUNKSJON),
    Innhold: Aktiviteterside,
  },
  { id: 'vaktfordeling', navn: 'Vaktfordeling', ikon: 'vaktfordeling', vis: (rolle) => can(rolle, 'editCalendar'), Innhold: Vaktfordelingside },
  { id: 'medarbeidere', navn: 'Medarbeidere', ikon: 'grupper', vis: (rolle) => can(rolle, 'editPeople'), Innhold: Medarbeidere },
  { id: 'regler', navn: 'Regler', ikon: 'regler', vis: (rolle) => can(rolle, 'editRules'), Innhold: Regler },
]

/** Fanene rollen ser, med funksjonene den innloggede har. Selve kalenderen ser alle som ser siden. */
export const fanerFor = (rolle: Role, har: Harfunksjon = () => false) => KALENDERFANEDEFINISJONER.filter((f) => f.vis(rolle, har))
