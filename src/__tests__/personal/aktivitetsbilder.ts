/**
 * Oppdiktede aktiviteter og føringer til prøvene av aktivitetshistorikken
 * (#957): en rad slik databasen gir den, et unntak, og en føring i loggen med
 * aktiviteten før og etter. Bare syntetiske navn.
 */
import type { Aktivitetsserie, Aktivitetsunntak } from '@delt/personal/aktiviteter'
import type { Aktivitetsbilde, Aktivitetsloggrad } from '@delt/personal/aktivitetshistorikk'

export const KARI = { id: 'k-kari', navn: 'Kari Prøvesen' }
export const ADA = { id: 'k-ada', navn: 'Ada Admin' }
export const MOTE = { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true }
export const SOSIALT = { nokkel: 'sosialt', navn: 'Sosialt', ikon: 'fest', aktiv: true }
/** Mandag 4. januar 2027, og hver mandag etter. */
export const START = '2027-01-04'
export const UKENTLIG = { frekvens: 'uke', intervall: 1, ukedager: [1], slutt: { type: 'aldri' } } as Aktivitetsserie['regel']

/** En rad: om ikke annet er sagt, fagmøtet hver mandag kl. 09–10 fra {@link START}, for alle, eid av Kari. */
export const rad = (a: Partial<Aktivitetsserie> = {}): Aktivitetsserie => ({
  id: 's1',
  rot: 'r1',
  revisjon: 1,
  omfang: { type: 'fagmiljo', id: 'q', navn: 'Fagmiljø Q' } as Aktivitetsserie['omfang'],
  kategori: MOTE,
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: START,
  gyldig_fra: null,
  slutt: null,
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: UKENTLIG,
  malgruppe: { type: 'alle' },
  eier: { id: KARI.id },
  opprettet_av: { id: KARI.id },
  opprettet_kl: '2026-12-01T08:00:00Z',
  endret_kl: '2026-12-01T08:00:00Z',
  unntak: [],
  opprinnelig: null,
  ...a,
})

/** Et unntak som databasen har det: en forekomst som er endret for seg, har hele innholdet sitt (her som raden, om ikke annet er sagt). */
export const unntak = (dato: string, art: Aktivitetsunntak['art'], a: Partial<Aktivitetsunntak> = {}): Aktivitetsunntak => ({
  dato,
  art,
  ...(art === 'endret'
    ? { ny_dato: dato, dager: 1, fra: 9 * 60, til: 10 * 60, kategori: MOTE, tittel: 'Fagmøte', beskrivelse: null, malgruppe: { type: 'alle' as const } }
    : { ny_dato: null, dager: null, fra: null, til: null, kategori: null, tittel: null, beskrivelse: null, malgruppe: null }),
  ...a,
})

let lopenr = 0
/**
 * En føring. `tid` er minutter og sekunder etter kl. 08 den 8. januar 2027 (UTC), eller et helt tidspunkt.
 * Handlingen følger av aktiviteten før og etter, om ikke annet er sagt.
 */
export const foring = (tid: string, foer: Aktivitetsbilde | null, etter: Aktivitetsbilde | null, a: Partial<Aktivitetsloggrad> = {}): Aktivitetsloggrad => ({
  id: (lopenr += 1),
  tid: tid.includes('T') ? tid : `2027-01-08T08:${tid}Z`,
  handling: !foer?.length ? 'opprettet' : !etter?.length ? 'slettet' : 'endret',
  omfang: 'hele',
  dato: START,
  aktor: KARI,
  foer,
  etter,
  ...a,
})
