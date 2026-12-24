/**
 * De faste grensene for påvirkning av andre rusmidler enn alkohol, slik
 * forskriften oppgir dem: straffbarhetsgrensene og straffeutmålingsgrensene i
 * vedlegg I, og omregningsfaktorene i vedlegg II.
 *
 * Dette er det eneste stedet grensene står. Fagsidene viser dem herfra
 * (`src/kjoreevne/fasteGrenser.ts`, `docs/faginnhold.md`, «Påvirkning av
 * kjøreevne»). Endres i en PR, og bare etter forskriften:
 *
 * - Tallene står nøyaktig som i forskriften, også nullene til slutt.
 * - `null` er forskriftens stjerne: grensen er ikke fastsatt.
 * - `forbindelse` er nøkkelen i `src/data/forbindelser.ts`. Den avgjør hvilke
 *   fagsider som viser grensen, og hvilken molekylvekt den regnes om med. Et
 *   stoff uten fagside har nøkkelen det får når siden og forbindelsen lages.
 * - Er forskriften kontrollert på nytt, settes `kontrollert` til den datoen.
 */
import type { Forskriftsgrense } from '../kjoreevne/fasteGrenser'

export const FORSKRIFT = {
  id: 'FOR-2012-01-20-85',
  tittel: 'Forskrift om faste grenser for påvirkning av andre berusende eller bedøvende middel enn alkohol m.m.',
  utgiver: 'Samferdselsdepartementet',
  aar: '2012',
  lenke: 'https://lovdata.no/dokument/SF/forskrift/2012-01-20-85',
  /** Når grensene sist ble endret (ikrafttredelsen). */
  sist_endret: '2022-03-01',
  /** Når tallene her sist ble kontrollert mot forskriften på Lovdata. */
  kontrollert: '2026-12-24',
} as const

/** Enheten og prøvematerialet for alle grensene i vedlegg I («µM i fullblod»). */
export const GRENSEENHET = 'µmol/L'
export const PROVEMATERIALE = 'fullblod'

/** Vedlegg I, i forskriftens rekkefølge, med omregningsfaktoren fra vedlegg II der stoffet har en. */
export const FASTE_GRENSER: readonly Forskriftsgrense[] = [
  { gruppe: 'benzodiazepiner', forbindelse: 'alprazolam', navn: 'Alprazolam', straffbar: '0,010', promille05: '0,020', promille12: '0,050', omregning: { til: 'diazepam', faktor: '20' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'bromazepam', navn: 'Bromazepam', straffbar: '0,100', promille05: '0,250', promille12: '0,600', omregning: { til: 'diazepam', faktor: '2,0' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'nordiazepam', navn: 'Desmetyldiazepam', straffbar: '0,400', promille05: '1,000', promille12: '2,400', omregning: { til: 'diazepam', faktor: '0,5' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'diazepam', navn: 'Diazepam', straffbar: '0,200', promille05: '0,500', promille12: '1,200' },
  { gruppe: 'benzodiazepiner', forbindelse: 'etizolam', navn: 'Etizolam', straffbar: '0,040', promille05: '0,100', promille12: '0,240', omregning: { til: 'diazepam', faktor: '5,0' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'fenazepam', navn: 'Fenazepam', straffbar: '0,005', promille05: '0,015', promille12: '0,030', omregning: { til: 'diazepam', faktor: '33' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'flunitrazepam', navn: 'Flunitrazepam', straffbar: '0,005', promille05: '0,010', promille12: '0,025', omregning: { til: 'diazepam', faktor: '40' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'klobazam', navn: 'Klobazam', straffbar: '0,600', promille05: '1,500', promille12: '3,600', omregning: { til: 'diazepam', faktor: '0,33' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'klonazepam', navn: 'Klonazepam', straffbar: '0,004', promille05: '0,010', promille12: '0,025', omregning: { til: 'diazepam', faktor: '48' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'lorazepam', navn: 'Lorazepam', straffbar: '0,030', promille05: '0,075', promille12: '0,180', omregning: { til: 'diazepam', faktor: '6,7' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'nitrazepam', navn: 'Nitrazepam', straffbar: '0,060', promille05: '0,150', promille12: '0,350', omregning: { til: 'diazepam', faktor: '3,3' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'oksazepam', navn: 'Oksazepam', straffbar: '0,600', promille05: '1,500', promille12: '3,000', omregning: { til: 'diazepam', faktor: '0,33' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'triazolam', navn: 'Triazolam', straffbar: '0,001', promille05: '0,0025', promille12: '0,006', omregning: { til: 'diazepam', faktor: '200' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'zolpidem', navn: 'Zolpidem', straffbar: '0,100', promille05: '0,250', promille12: '0,600', omregning: { til: 'diazepam', faktor: '2,0' } },
  { gruppe: 'benzodiazepiner', forbindelse: 'zopiklon', navn: 'Zopiklon', straffbar: '0,030', promille05: '0,060', promille12: '0,150', omregning: { til: 'diazepam', faktor: '6,7' } },
  { gruppe: 'cannabis', forbindelse: 'thc', navn: 'THC', straffbar: '0,004', promille05: '0,010', promille12: '0,030' },
  { gruppe: 'ghb', forbindelse: 'ghb', navn: 'GHB', straffbar: '100', promille05: '300', promille12: '1200' },
  { gruppe: 'hallusinogener', forbindelse: 'ketamin', navn: 'Ketamin', straffbar: '0,400', promille05: '1,000', promille12: '2,400' },
  { gruppe: 'hallusinogener', forbindelse: 'lsd', navn: 'LSD', straffbar: '0,001', promille05: null, promille12: null },
  { gruppe: 'opioider', forbindelse: 'buprenorfin', navn: 'Buprenorfin', straffbar: '0,0006', promille05: '0,0015', promille12: '0,0036' },
  { gruppe: 'opioider', forbindelse: 'metadon', navn: 'Metadon', straffbar: '0,080', promille05: '0,200', promille12: '0,48', omregning: { til: 'morfin', faktor: '0,38' } },
  { gruppe: 'opioider', forbindelse: 'morfin', navn: 'Morfin', straffbar: '0,030', promille05: '0,080', promille12: '0,200' },
  { gruppe: 'opioider', forbindelse: 'oksykodon', navn: 'Oksykodon', straffbar: '0,050', promille05: '0,120', promille12: '0,300', omregning: { til: 'morfin', faktor: '0,60' } },
  { gruppe: 'sentralstimulerende', forbindelse: 'amfetamin', navn: 'Amfetamin', straffbar: '0,300', promille05: '1,5', promille12: '3,6' },
  { gruppe: 'sentralstimulerende', forbindelse: 'kokain', navn: 'Kokain', straffbar: '0,080', promille05: null, promille12: null },
  { gruppe: 'sentralstimulerende', forbindelse: 'mdma', navn: 'MDMA', straffbar: '0,500', promille05: null, promille12: null },
  { gruppe: 'sentralstimulerende', forbindelse: 'metamfetamin', navn: 'Metamfetamin', straffbar: '0,300', promille05: '1,5', promille12: '3,6' },
  { gruppe: 'sentralstimulerende', forbindelse: 'metylfenidat', navn: 'Metylfenidat', straffbar: '0,015', promille05: null, promille12: null },
]
