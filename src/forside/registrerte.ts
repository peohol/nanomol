/**
 * Panelene andre prosjekter har registrert på forsiden (docs/forside.md,
 * «Paneler fra et eierprosjekt»). Ett felt per panel; forsiden, «Tilpass
 * forsiden», tilgangen og hentingen virker for dem uten endringer i
 * rammeverket.
 *
 * Innholdet registreres med `senere(() => import(…), 'Navn')`
 * (`src/oppdatering/senere.ts`), så koden hentes først når panelet vises for
 * noen som har det, og aldri på forhånd. Et panel med `funksjon` finnes bare
 * for dem som har funksjonen i fagmiljøet de arbeider i. Er eierprosjektets
 * kode skjermet (personalkoden, K-SKJ-8), står lastingen i `src/sidekode.ts`
 * og hentes derfra.
 *
 * En oppføring har `tittel`, `ikon`, `standard`, eventuelt `funksjon`,
 * `forst`, `egenOverskrift`, `fast` eller `erstatter`, og `innhold` (se `Moduldefinisjon`), for
 * eksempel «Dagen i dag» med funksjonen `personal`, øverst til venstre som
 * standard. Feltene
 * står i docs/forside.md, «Paneler fra et eierprosjekt».
 */
import { createElement, type ComponentType } from 'react'
import type { Ikonnavn } from '../components/ikon/register'
import { AKTIVITETSFUNKSJON } from '../personaltilgang'
import { Aktivitetspanel, Dagenidag, Ukensaktiviteter } from '../sidekode'
import type { Moduldefinisjon, Modulinnholdprops } from './moduler'

/** Et registrert panel har alltid innholdet sitt med. */
export type Registrertmodul = Moduldefinisjon & Required<Pick<Moduldefinisjon, 'innhold'>>

/**
 * OUSFAR Personal: et valgfritt panel for de felles aktivitetene i én
 * kategori i dag (#701, §4.3), etter den stabile nøkkelen.
 */
function aktivitetspanel(tittel: string, ikon: Ikonnavn, kategori: string): Registrertmodul {
  const innhold: ComponentType<Modulinnholdprops> = (p) => createElement(Aktivitetspanel, { ...p, kategori })
  return { tittel, ikon, standard: false, funksjon: AKTIVITETSFUNKSJON, innhold }
}

export const REGISTRERTE_MODULER = {
  /** OUSFAR Personal: dagen i den publiserte planen, øverst til venstre som standard (docs/personal.md §8.8, P5). */
  personal_dagen: { tittel: 'Dagen i dag', ikon: 'kalender', standard: true, funksjon: 'personal', forst: true, egenOverskrift: true, innhold: Dagenidag },
  /**
   * OUSFAR Personal: det som skjer denne uka som angår meg (#1007, A-NY-10). Erstatter «Mine vakter» og «Dagens
   * aktiviteter» i et lagret oppsett: på plassen til det første av dem som var framme, og skjult når begge var tatt bort.
   */
  personal_ukens_aktiviteter: {
    tittel: 'Ukens aktiviteter',
    ikon: 'aktiviteter',
    standard: true,
    funksjon: 'personal',
    erstatter: ['personal_mine_vakter', 'personal_aktiviteter'],
    innhold: Ukensaktiviteter,
  },
  /** OUSFAR Personal: ett valgfritt panel per standardkategori for de felles aktivitetene i dag (#701, A-AKT-06). */
  personal_aktiviteter_mote: aktivitetspanel('Dagens møter', 'kaffe', 'mote'),
  personal_aktiviteter_sosialt: aktivitetspanel('Dagens sosiale aktiviteter', 'heart', 'sosialt'),
  personal_aktiviteter_paaminnelse: aktivitetspanel('Dagens påminnelser', 'bell', 'paaminnelse'),
  personal_aktiviteter_informasjon: aktivitetspanel('Dagens informasjon', 'info2', 'informasjon'),
} as const satisfies Record<string, Registrertmodul>
