/**
 * Felles fasit for gjentakelsene (docs/personal-aktiviteter.md §9.2,
 * A-GJT-01/02). Datoene er regnet ut uavhengig av motoren (kalenderen og
 * RFC 5545-reglene, kontrollert med python-dateutil `rrule` med `wkst=MO`),
 * ikke av koden som prøves. Kjøres mot TypeScript-motoren
 * (`gjentakelse.test.ts`) og mot SQL-funksjonene i databasen
 * (`gjentakelse.db.test.ts`), så server og klient gir samme datoer.
 */
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { WorkCalendar } from '@delt/personal/types'

export interface Datofasit {
  navn: string
  start: string
  regel: Gjentakelse
  fra: string
  til: string
  datoer: string[]
}

export interface Feilfasit {
  navn: string
  start: string
  regel: unknown
  feil: string
}

const aldri = { type: 'aldri' } as const

export const DATOFASIT: Datofasit[] = [
  {
    navn: 'ukentlig onsdag og fredag med start mandag (starten er ikke en forekomst)',
    start: '2026-12-07',
    regel: { frekvens: 'uke', intervall: 1, ukedager: [3, 5], slutt: aldri },
    fra: '2026-12-01',
    til: '2026-12-31',
    datoer: ['2026-12-09', '2026-12-11', '2026-12-16', '2026-12-18', '2026-12-23', '2026-12-25', '2026-12-30'],
  },
  {
    navn: 'annenhver uke mandag, fem ganger',
    start: '2026-01-05',
    regel: { frekvens: 'uke', intervall: 2, ukedager: [1], slutt: { type: 'antall', antall: 5 } },
    fra: '2026-01-01',
    til: '2026-12-31',
    datoer: ['2026-01-05', '2026-01-19', '2026-02-02', '2026-02-16', '2026-03-02'],
  },
  {
    navn: 'hver tredje dag til og med en inklusiv sluttdato over månedsskiftet',
    start: '2026-02-26',
    regel: { frekvens: 'dag', intervall: 3, slutt: { type: 'dato', dato: '2026-03-10' } },
    fra: '2026-02-01',
    til: '2026-03-31',
    datoer: ['2026-02-26', '2026-03-01', '2026-03-04', '2026-03-07', '2026-03-10'],
  },
  {
    navn: 'hver dag over overgangen til sommertid',
    start: '2026-03-27',
    regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'dato', dato: '2026-03-31' } },
    fra: '2026-03-01',
    til: '2026-04-30',
    datoer: ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31'],
  },
  {
    navn: 'månedlig den 31., måneder uten den 31. hoppes over og telles ikke',
    start: '2026-01-31',
    regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'antall', antall: 7 } },
    fra: '2026-01-01',
    til: '2026-12-31',
    datoer: ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-08-31', '2026-10-31', '2026-12-31'],
  },
  {
    navn: 'månedlig den andre tirsdagen',
    start: '2026-01-13',
    regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: { type: 'antall', antall: 4 } },
    fra: '2026-01-01',
    til: '2026-12-31',
    datoer: ['2026-01-13', '2026-02-10', '2026-03-10', '2026-04-14'],
  },
  {
    navn: 'månedlig den siste fredagen',
    start: '2026-01-30',
    regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', siste: true, slutt: { type: 'antall', antall: 5 } },
    fra: '2026-01-01',
    til: '2026-12-31',
    datoer: ['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24', '2026-05-29'],
  },
  {
    navn: 'den femte torsdagen kan bare gjentas som den siste',
    start: '2026-01-29',
    regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', siste: true, slutt: { type: 'antall', antall: 4 } },
    fra: '2026-01-01',
    til: '2026-12-31',
    datoer: ['2026-01-29', '2026-02-26', '2026-03-26', '2026-04-30'],
  },
  {
    navn: 'hver tredje måned den 15. over årsskiftet',
    start: '2026-11-15',
    regel: { frekvens: 'maned', intervall: 3, manedsvalg: 'dato', slutt: aldri },
    fra: '2027-01-01',
    til: '2027-12-31',
    datoer: ['2027-02-15', '2027-05-15', '2027-08-15', '2027-11-15'],
  },
  {
    navn: '29. februar bare i skuddår, og antallet teller bare de som finnes',
    start: '2024-02-29',
    regel: { frekvens: 'ar', intervall: 1, slutt: { type: 'antall', antall: 3 } },
    fra: '2024-01-01',
    til: '2024-12-31',
    datoer: ['2024-02-29'],
  },
  {
    navn: 'annethvert år',
    start: '2026-12-04',
    regel: { frekvens: 'ar', intervall: 2, slutt: { type: 'antall', antall: 3 } },
    fra: '2028-06-01',
    til: '2029-06-01',
    datoer: ['2028-12-04'],
  },
  {
    navn: 'ukentlig torsdag over årsskiftet',
    start: '2026-12-31',
    regel: { frekvens: 'uke', intervall: 1, ukedager: [4], slutt: { type: 'dato', dato: '2027-01-14' } },
    fra: '2026-12-01',
    til: '2027-01-31',
    datoer: ['2026-12-31', '2027-01-07', '2027-01-14'],
  },
  {
    navn: 'annenhver uke mandag og søndag, ukene regnet fra mandagen i startens uke',
    start: '2026-12-30',
    regel: { frekvens: 'uke', intervall: 2, ukedager: [1, 7], slutt: { type: 'dato', dato: '2027-02-01' } },
    fra: '2026-12-01',
    til: '2027-02-28',
    datoer: ['2027-01-03', '2027-01-11', '2027-01-17', '2027-01-25', '2027-01-31'],
  },
  {
    navn: 'hver tredje uke mandag–fredag med start fredag',
    start: '2026-12-04',
    regel: { frekvens: 'uke', intervall: 3, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'dato', dato: '2027-01-08' } },
    fra: '2026-12-01',
    til: '2027-01-31',
    datoer: ['2026-12-04', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'],
  },
  {
    navn: 'antallet regnes fra starten også når tidsrommet begynner senere',
    start: '2026-01-05',
    regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'antall', antall: 3 } },
    fra: '2026-03-01',
    til: '2026-12-31',
    datoer: ['2026-03-05'],
  },
  {
    navn: 'ingen slutt, langt frem i tid',
    start: '2026-12-04',
    regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: aldri },
    fra: '2099-12-01',
    til: '2099-12-31',
    datoer: ['2099-12-04', '2099-12-11', '2099-12-18', '2099-12-25'],
  },
  {
    navn: 'tidsrom før starten er tomt',
    start: '2026-12-04',
    regel: { frekvens: 'dag', intervall: 1, slutt: aldri },
    fra: '2026-11-01',
    til: '2026-12-03',
    datoer: [],
  },
  {
    // Regelen gir de samme datoene med og uten «Også på fridager»; fridagene avgjøres etterpå (`FRIDAGSFASIT`).
    navn: 'ukentlig fredag over jul, også på fridager',
    start: '2026-12-18',
    regel: { frekvens: 'uke', intervall: 1, ukedager: [5], fridager: true, slutt: { type: 'antall', antall: 3 } },
    fra: '2026-12-01',
    til: '2027-01-31',
    datoer: ['2026-12-18', '2026-12-25', '2027-01-01'],
  },
  {
    navn: 'ukentlig fredag over jul, tre ganger: fridagene teller med i antallet',
    start: '2026-12-18',
    regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'antall', antall: 3 } },
    fra: '2026-12-01',
    til: '2027-01-31',
    datoer: ['2026-12-18', '2026-12-25', '2027-01-01'],
  },
]

export const FEILFASIT: Feilfasit[] = [
  { navn: 'ugyldig startdato', start: '2026-02-30', regel: { frekvens: 'dag', intervall: 1, slutt: aldri }, feil: 'Startdatoen er ugyldig.' },
  { navn: 'start før 2000', start: '1999-12-31', regel: { frekvens: 'dag', intervall: 1, slutt: aldri }, feil: 'Startdatoen er ugyldig.' },
  { navn: 'ikke et objekt', start: '2026-12-04', regel: [], feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'ukjent frekvens', start: '2026-12-04', regel: { frekvens: 'time', intervall: 1, slutt: aldri }, feil: 'Velg hvor ofte det skal gjentas.' },
  { navn: 'ukjent felt', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: aldri, ukedager: [1] }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'intervall 0', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 0, slutt: aldri }, feil: 'Intervallet må være et helt tall fra 1 til 99.' },
  { navn: 'intervall 100', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 100, slutt: aldri }, feil: 'Intervallet må være et helt tall fra 1 til 99.' },
  { navn: 'intervall som tekst', start: '2026-12-04', regel: { frekvens: 'dag', intervall: '1', slutt: aldri }, feil: 'Intervallet må være et helt tall fra 1 til 99.' },
  { navn: 'intervall med desimaler', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1.5, slutt: aldri }, feil: 'Intervallet må være et helt tall fra 1 til 99.' },
  { navn: 'uke uten ukedager', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, slutt: aldri }, feil: 'Velg minst én ukedag.' },
  { navn: 'uke med tom liste', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [], slutt: aldri }, feil: 'Velg minst én ukedag.' },
  { navn: 'dublett i ukedagene', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [3, 3], slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'ukedager i feil rekkefølge', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [5, 3], slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'ukedag 0', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [0], slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'ukedag 8', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [8], slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'måned uten valg', start: '2026-12-04', regel: { frekvens: 'maned', intervall: 1, slutt: aldri }, feil: 'Velg samme dato eller samme ukedag i måneden.' },
  { navn: 'siste med samme dato', start: '2026-12-25', regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', siste: true, slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'siste som ikke er sist', start: '2026-12-04', regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', siste: true, slutt: aldri }, feil: 'Startdatoen er ikke den siste fredagen i måneden.' },
  { navn: 'den femte uten siste', start: '2026-01-29', regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: aldri }, feil: 'Startdatoen er den femte torsdagen i måneden. Velg den siste.' },
  { navn: 'siste som tekst', start: '2026-01-29', regel: { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', siste: 'ja', slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'fridager som usann', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, fridager: false, slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'fridager som tekst', start: '2026-12-04', regel: { frekvens: 'uke', intervall: 1, ukedager: [5], fridager: 'ja', slutt: aldri }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'uten slutt', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1 }, feil: 'Velg når gjentakelsen slutter.' },
  { navn: 'ukjent slutt', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'snart' } }, feil: 'Velg når gjentakelsen slutter.' },
  { navn: 'sluttdato før start', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'dato', dato: '2026-12-03' } }, feil: 'Sluttdatoen kan ikke være før startdatoen.' },
  { navn: 'sluttdato etter 2099', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'dato', dato: '2100-01-01' } }, feil: 'Sluttdatoen er ugyldig.' },
  { navn: 'ugyldig sluttdato', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'dato', dato: '2026-13-01' } }, feil: 'Sluttdatoen er ugyldig.' },
  { navn: 'antall 0', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 0 } }, feil: 'Antallet må være et helt tall fra 1 til 730.' },
  { navn: 'antall 731', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 731 } }, feil: 'Antallet må være et helt tall fra 1 til 730.' },
  { navn: 'ekstra felt i slutt', start: '2026-12-04', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri', dato: '2027-01-01' } }, feil: 'Gjentakelsen er ugyldig.' },
  { navn: 'ingen datoer før slutten', start: '2026-12-07', regel: { frekvens: 'uke', intervall: 1, ukedager: [3], slutt: { type: 'dato', dato: '2026-12-08' } }, feil: 'Regelen gir ingen datoer.' },
  { navn: '29. februar uten skuddår før slutten', start: '2028-02-29', regel: { frekvens: 'ar', intervall: 1, slutt: { type: 'dato', dato: '2028-02-28' } }, feil: 'Sluttdatoen kan ikke være før startdatoen.' },
]

/**
 * Fridagene en gjentakelse hopper over (#1159, docs/personal-aktiviteter.md
 * §2.2): regelen, datoen og arbeidskalenderen, og om forekomsten hoppes over.
 * Satt opp for hånd etter kalenderen: 18.12.2026 er en fredag, 19.12. en
 * lørdag, 25.12. første juledag (fredag), 26.12. andre juledag (lørdag),
 * 15.5.2027 den tredje lørdagen i mai, 17.5.2027 grunnlovsdagen og den tredje
 * mandagen i mai, 1.1.2028 første nyttårsdag (lørdag). «Hver dag» gjelder
 * alle dager. Kjøres mot `hopperOver`
 * med `calendarDayKind` og mot `personal.hoppes_over` i databasen.
 */
/** Arbeidskalenderen i regelsettet (`workCalendar`): ukedagene mandag–søndag, og om helligdagene er arbeidsdager. */
type Kalender = Pick<WorkCalendar, 'weekdays' | 'holidays'>

export interface Fridagsfasit {
  navn: string
  regel: Gjentakelse
  kalender: Kalender
  dato: string
  hoppes: boolean
}

/** Mandag–fredag, fri på helligdager (standarden). */
const VANLIG: Kalender = { weekdays: [true, true, true, true, true, false, false], holidays: false }
/** Mandag–torsdag: fredagen er en fast fridag. */
const KORT_UKE: Kalender = { weekdays: [true, true, true, true, false, false, false], holidays: false }
/** Alle dager, også helligdagene. */
const ALLTID: Kalender = { weekdays: [true, true, true, true, true, true, true], holidays: true }

const fredag: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: aldri }
const lordag: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [6], slutt: aldri }
const hverDag: Gjentakelse = { frekvens: 'dag', intervall: 1, slutt: aldri }
const annenhverDag: Gjentakelse = { frekvens: 'dag', intervall: 2, slutt: aldri }
const maanedDato: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: aldri }
const maanedUkedag: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: aldri }
const aarlig: Gjentakelse = { frekvens: 'ar', intervall: 1, slutt: aldri }

export const FRIDAGSFASIT: Fridagsfasit[] = [
  { navn: 'hver fredag på en vanlig fredag', regel: fredag, kalender: VANLIG, dato: '2026-12-18', hoppes: false },
  { navn: 'hver fredag på første juledag', regel: fredag, kalender: VANLIG, dato: '2026-12-25', hoppes: true },
  { navn: 'hver fredag på første juledag, også på fridager', regel: { ...fredag, fridager: true }, kalender: VANLIG, dato: '2026-12-25', hoppes: false },
  { navn: 'hver fredag på første juledag der helligdagene er arbeidsdager', regel: fredag, kalender: ALLTID, dato: '2026-12-25', hoppes: false },
  { navn: 'hver lørdag: regelen peker selv på helgedagen', regel: lordag, kalender: VANLIG, dato: '2026-12-19', hoppes: false },
  { navn: 'hver lørdag på andre juledag', regel: lordag, kalender: VANLIG, dato: '2026-12-26', hoppes: true },
  { navn: 'hver dag på en lørdag: «hver dag» gjelder alle dager', regel: hverDag, kalender: VANLIG, dato: '2026-12-19', hoppes: false },
  { navn: 'hver dag på første juledag', regel: hverDag, kalender: VANLIG, dato: '2026-12-25', hoppes: false },
  { navn: 'hver dag, ti ganger, på en lørdag', regel: { ...hverDag, slutt: { type: 'antall', antall: 10 } }, kalender: VANLIG, dato: '2026-12-19', hoppes: false },
  { navn: 'annenhver dag på første juledag', regel: annenhverDag, kalender: VANLIG, dato: '2026-12-25', hoppes: true },
  { navn: 'annenhver dag på en lørdag', regel: annenhverDag, kalender: VANLIG, dato: '2026-12-19', hoppes: true },
  { navn: 'annenhver dag på en lørdag, også på fridager', regel: { ...annenhverDag, fridager: true }, kalender: VANLIG, dato: '2026-12-19', hoppes: false },
  { navn: 'annenhver dag på en mandag', regel: annenhverDag, kalender: VANLIG, dato: '2026-12-21', hoppes: false },
  { navn: 'annenhver dag på en lørdag som er arbeidsdag', regel: annenhverDag, kalender: ALLTID, dato: '2026-12-19', hoppes: false },
  { navn: 'hver måned den 15. på en lørdag', regel: maanedDato, kalender: VANLIG, dato: '2027-05-15', hoppes: true },
  { navn: 'hver måned den tredje lørdagen: regelen peker selv på helgedagen', regel: maanedUkedag, kalender: VANLIG, dato: '2027-05-15', hoppes: false },
  { navn: 'hver måned den tredje mandagen på grunnlovsdagen', regel: maanedUkedag, kalender: VANLIG, dato: '2027-05-17', hoppes: true },
  { navn: 'hvert år på grunnlovsdagen', regel: aarlig, kalender: VANLIG, dato: '2027-05-17', hoppes: true },
  { navn: 'hvert år på grunnlovsdagen, også på fridager', regel: { ...aarlig, fridager: true }, kalender: VANLIG, dato: '2027-05-17', hoppes: false },
  { navn: 'hvert år på første nyttårsdag, en lørdag', regel: aarlig, kalender: VANLIG, dato: '2028-01-01', hoppes: true },
  { navn: 'hver fredag der fredagen er en fast fridag: regelen peker selv på dagen', regel: fredag, kalender: KORT_UKE, dato: '2026-12-18', hoppes: false },
  { navn: 'annenhver dag på en fast fridag', regel: annenhverDag, kalender: KORT_UKE, dato: '2026-12-18', hoppes: true },
  { navn: 'hver måned den 18. på en fast fridag', regel: maanedDato, kalender: KORT_UKE, dato: '2026-12-18', hoppes: true },
]
