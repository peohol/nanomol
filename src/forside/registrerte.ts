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
 * `forst`, `egenOverskrift` eller `fast`, og `innhold` (se `Moduldefinisjon`), for
 * eksempel «Dagen i dag» med funksjonen `personal`, øverst til venstre som
 * standard. Feltene
 * står i docs/forside.md, «Paneler fra et eierprosjekt».
 */
import { createElement, type ComponentType } from 'react'
import type { Ikonnavn } from '../components/ikon/register'
import { AKTIVITETSFUNKSJON } from '../personaltilgang'
import { Aktivitetspanel, Dagenidag, Minevakterpanel } from '../sidekode'
import type { Moduldefinisjon, Modulinnholdprops } from './moduler'

/** Et registrert panel har alltid innholdet sitt med. */
export type Registrertmodul = Moduldefinisjon & Required<Pick<Moduldefinisjon, 'innhold'>>

/**
 * OUSFAR Personal: et panel for de felles aktivitetene i dag (#701, §4.3),
 * alle eller én kategori (den stabile nøkkelen). Valgfritt for en kategori.
 */
function aktivitetspanel(tittel: string, ikon: Ikonnavn, kategori?: string): Registrertmodul {
  const innhold: ComponentType<Modulinnholdprops> = (p) => createElement(Aktivitetspanel, { ...p, kategori })
  return { tittel, ikon, standard: !kategori, funksjon: AKTIVITETSFUNKSJON, innhold }
}

export const REGISTRERTE_MODULER = {
  /** OUSFAR Personal: dagen i den publiserte planen, øverst til venstre som standard (docs/personal.md §8.8, P5). */
  personal_dagen: { tittel: 'Dagen i dag', ikon: 'kalender', standard: true, funksjon: 'personal', forst: true, egenOverskrift: true, innhold: Dagenidag },
  /** OUSFAR Personal: egne kommende vakter og oppgaver (A-NY-10, P5). */
  personal_mine_vakter: { tittel: 'Mine vakter', ikon: 'user', standard: true, funksjon: 'personal', innhold: Minevakterpanel },
  /** OUSFAR Personal: de felles aktivitetene i dag, og ett valgfritt panel per standardkategori (#701, A-AKT-06). */
  personal_aktiviteter: aktivitetspanel('Dagens aktiviteter', 'aktiviteter'),
  personal_aktiviteter_mote: aktivitetspanel('Dagens møter', 'kaffe', 'mote'),
  personal_aktiviteter_sosialt: aktivitetspanel('Dagens sosiale aktiviteter', 'heart', 'sosialt'),
  personal_aktiviteter_paaminnelse: aktivitetspanel('Dagens påminnelser', 'bell', 'paaminnelse'),
  personal_aktiviteter_informasjon: aktivitetspanel('Dagens informasjon', 'info2', 'informasjon'),
} as const satisfies Record<string, Registrertmodul>
