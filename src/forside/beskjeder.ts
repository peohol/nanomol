/**
 * Beskjedene fra et eierprosjekt øverst på forsiden (docs/forside.md,
 * «Beskjeder fra et eierprosjekt», #1045): kompakte bannere rett under
 * hovedhandlingen, før panelene, som eierprosjektet viser bare når det har
 * noe å si. Ett felt per kilde; rammeverket avgjør bare hvem som har den
 * (`funksjon`, som for panelene) og hvor den står.
 *
 * Innholdet registreres med `senere(() => import(…), 'Navn')`, så koden
 * hentes først når forsiden vises for noen som har beskjeden. Er
 * eierprosjektets kode skjermet (personalkoden, K-SKJ-8), står lastingen i
 * `src/sidekode.ts`.
 */
import type { ComponentType } from 'react'
import type { Fagmiljoreferanse } from '../auth/rettigheter'
import { FERIEFUNKSJON, FORESPORSELFUNKSJON } from '../personaltilgang'
import { Feriebeskjeder, Foresporselbeskjed } from '../sidekode'

/** Det en beskjed får å vise innholdet med. */
export interface Beskjedprops {
  /** Fagmiljøet brukeren arbeider i. Byttes det, settes innholdet opp på nytt. */
  fagmiljo: Fagmiljoreferanse
}

export interface Beskjeddefinisjon {
  /** Funksjonen beskjeden hører til; uten den har alle med et fagmiljø å arbeide i den. */
  funksjon?: string
  /** Bannerne, eller ingenting når det ikke er noe å si. */
  innhold: ComponentType<Beskjedprops>
}

export const REGISTRERTE_BESKJEDER = {
  /** OUSFAR Personal: vaktforespørsler medarbeideren skal svare på (#1242, docs/personal.md §6.7). Står først: de har en frist. */
  personal_vaktforesporsler: {
    funksjon: FORESPORSELFUNKSJON,
    innhold: Foresporselbeskjed,
  },
  /** OUSFAR Personal: svar på ferieønsker til medarbeideren (#1045, docs/personal.md §6.6). */
  personal_ferie: { funksjon: FERIEFUNKSJON, innhold: Feriebeskjeder },
} as const satisfies Record<string, Beskjeddefinisjon>

/** Beskjedene den med fagmiljøet og funksjonene har, i rekkefølgen de er ført opp. */
export function beskjederFor(
  fagmiljo: Fagmiljoreferanse | null,
  harFunksjon: (funksjon: string, fagmiljo: string) => boolean,
  registrerte: Readonly<Record<string, Beskjeddefinisjon>> = REGISTRERTE_BESKJEDER,
): { navn: string; innhold: ComponentType<Beskjedprops> }[] {
  if (!fagmiljo) return []
  return Object.entries(registrerte).flatMap(([navn, b]) => (b.funksjon === undefined || harFunksjon(b.funksjon, fagmiljo.id) ? [{ navn, innhold: b.innhold }] : []))
}
