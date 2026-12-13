/**
 * Fanene i Personal (`#/personal/<side>`, docs/personal.md §8.8), i den
 * rekkefølgen de står. Sidene, navnene, ikonene og hvem som ser dem, står i
 * `PERSONALSIDER` (`src/personaltilgang.ts`), som menyen under «Personal»
 * også bygger på; her kommer innholdet til. En ny side er én oppføring der,
 * ett ledd i `PERSONALFANER` (`src/domain/rute.ts`) og innholdet her.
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
import type { Personalfane } from '../domain/rute'
import { PERSONALSIDER, type Personalsidedefinisjon } from '../personaltilgang'
import type { Personalgrunnlag } from './grunnlag'
import type { Kikonnavn } from './kalender/deler'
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

export interface Kalenderfanedefinisjon extends Omit<Personalsidedefinisjon, 'ikon'> {
  /** Ikonet foran navnet i fanerekken; kalenderen har sin egen tegning av kalenderarket. */
  ikon: Kikonnavn
  vis: (rolle: Role, har: Harfunksjon) => boolean
  Innhold: ComponentType<Faneinnhold>
}

/** Innholdet på hver side. */
const INNHOLD: Readonly<Record<Personalfane, ComponentType<Faneinnhold>>> = {
  kalender: Kalenderside,
  'mine-vakter': Minevakterside,
  aktiviteter: Aktiviteterside,
  vaktfordeling: Vaktfordelingside,
  medarbeidere: Medarbeidere,
  regler: Regler,
}

export const KALENDERFANEDEFINISJONER: readonly Kalenderfanedefinisjon[] = PERSONALSIDER.map((side) => ({
  ...side,
  // `can` tar handlingene i kalenderen, så typen holder navnene i `Sidehandling` like dem.
  vis: (rolle: Role, har: Harfunksjon) => can(rolle, side.krever) && (!side.funksjon || har(side.funksjon)),
  Innhold: INNHOLD[side.id],
}))

/** Fanene rollen ser, med funksjonene den innloggede har. Selve kalenderen ser alle som ser siden. */
export const fanerFor = (rolle: Role, har: Harfunksjon = () => false) => KALENDERFANEDEFINISJONER.filter((f) => f.vis(rolle, har))
