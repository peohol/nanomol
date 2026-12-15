/**
 * Tekstene i endringshistorikken (#957, `historikktekst.ts`) og datoene i
 * søket (`tid.ts`): hvem som gjorde hva med hvilke ord, at tidspunktet for
 * endringen aldri blandes med datoene den gjelder, og at lange datolister
 * kortes ned. Bare syntetiske navn.
 */
import type { Aktor, Handling, Registrering } from '@delt/personal/historikk'
import { describe, expect, it } from 'vitest'
import {
  gjenopprettingsmelding,
  gjenopprettingstittel,
  handlingstekst,
  hendelsesmerke,
  hendelsestid,
  hendelsesverb,
  kortDatoliste,
  omfangstekst,
  opphavsrad,
  oversiktshvem,
  oversiktslinjer,
  registreringstekst,
  tidsrom,
  type Tekstgrunnlag,
} from '../../personal/historikk/historikktekst'
import { dagstart } from '../../personal/historikk/tid'

const NAVN: Record<string, string> = { f1: 'Kari Prøvesen', f2: 'Ola Testmann' }
const STATUS: Record<string, string> = { ferie: 'Ferie', hjemmekontor: 'Hjemmekontor', avspasering: 'Avspasering', vakt1: 'Vakt 1' }
const g = (meg: string | null = null): Tekstgrunnlag => ({
  meg,
  navnFor: (id) => NAVN[id],
  statusnavn: (s) => STATUS[s] ?? s,
  iDag: '2027-01-08',
  tidssone: 'Europe/Oslo',
})
const AKTORER: Aktor[] = [{ medarbeider: 'f1' }, { medarbeider: 'f2', rolle: 'planner' }, { navn: 'Ada Admin', rolle: 'localAdmin' }]
const handling = (h: Partial<Handling> = {}): Handling => ({ kl: '2027-01-08T08:15:00Z', art: 'manuell', aktor: 0, ...h })
const dag = (dato: string, ekstra: Partial<Registrering['dager'][number]> = {}) => ({ dato, ...ekstra })
const reg = (r: Partial<Registrering> & Pick<Registrering, 'status' | 'fra' | 'til'>): Registrering => ({ dager: [dag(r.fra)], unntak: [], ...r })

describe('hvem og hva i en hendelse (#957 §3)', () => {
  it('skriver hvem som gjorde endringen slik infoknappen gjør (#955)', () => {
    expect(handlingstekst(handling(), 'lagt_inn', AKTORER, 'f1', g())).toBe('Lagt inn av Kari Prøvesen selv')
    expect(handlingstekst(handling(), 'endret', AKTORER, 'f1', g('f1'))).toBe('Endret av deg')
    expect(handlingstekst(handling({ aktor: 1 }), 'endret', AKTORER, 'f1', g())).toBe('Endret av Ola Testmann (vaktplanansvarlig)')
    expect(handlingstekst(handling({ aktor: 2 }), 'fjernet', AKTORER, 'f1', g())).toBe('Fjernet av Ada Admin (lokal administrator)')
    expect(handlingstekst(handling({ aktor: 1 }), 'flyttet', AKTORER, 'f1', g('f2'))).toBe('Flyttet av deg')
  })

  it('skiller det automatiske fra det en person gjorde, og sier hvor det kom fra', () => {
    const { aktor: _a, ...uten } = handling({ art: 'automatisk' })
    expect(handlingstekst({ ...uten, opphav: 'aktivitet' }, 'lagt_inn', AKTORER, 'f1', g())).toBe('Lagt inn automatisk fra en aktivitet')
    expect(handlingstekst({ ...uten, opphav: 'gjentakelse' }, 'lagt_inn', AKTORER, 'f1', g())).toBe('Lagt inn automatisk fra en gjentakende status')
    expect(handlingstekst(uten, 'endret', AKTORER, 'f1', g())).toBe('Endret automatisk av systemet')
    // En manuell rad uten konto (slettet konto): hvem er ikke kjent, og det sies.
    expect(handlingstekst({ ...uten, art: 'manuell' }, 'endret', AKTORER, 'f1', g())).toBe('Endret ukjent hvem')
    expect(opphavsrad({ ...uten, art: 'manuell' }, AKTORER, 'f1').slag).toBe('ukjent')
  })

  it('lar publiseringer, tilbaketrekkinger, gjenopprettinger og vakter mellom medarbeidere få egne ord og merker', () => {
    const publisert = handling({ art: 'publisering', aktor: 1 })
    expect(handlingstekst(publisert, 'lagt_inn', AKTORER, 'f1', g())).toBe('Publisert av Ola Testmann (vaktplanansvarlig)')
    expect(handlingstekst({ ...publisert, opphav: 'fordeling' }, 'lagt_inn', AKTORER, 'f1', g())).toBe('Lagt inn automatisk av vaktfordelingen, publisert av Ola Testmann (vaktplanansvarlig)')
    expect(handlingstekst(handling({ art: 'tilbaketrekking', aktor: 1 }), 'fjernet', AKTORER, 'f1', g())).toBe('Publiseringen ble trukket tilbake av Ola Testmann (vaktplanansvarlig)')
    const gjenopprettet = handling({ art: 'gjenoppretting', aktor: 2, gjenoppretting: { medarbeider: 'f1', kl: '2027-01-08T08:15:00Z', omfang: 'dag', fra: '2027-01-11', tilstand: '2027-01-05T07:30:00Z' } })
    expect(handlingstekst(gjenopprettet, 'endret', AKTORER, 'f1', g())).toBe('Gjenopprettet av Ada Admin (lokal administrator) til slik det sto 5. jan. 2027, 08:30')
    expect(handlingstekst({ ...gjenopprettet, gjenoppretting: { ...gjenopprettet.gjenoppretting!, foer: true } }, 'endret', AKTORER, 'f1', g())).toMatch(/til slik det sto før 5\. jan\. 2027, 08:30$/)
    expect(handlingstekst(handling({ aktor: 1, motpart: { retning: 'til', medarbeidere: ['f2'] } }), 'fjernet', AKTORER, 'f1', g())).toBe('Fjernet av Ola Testmann (vaktplanansvarlig). Vakten gikk til Ola Testmann')
    expect(handlingstekst(handling({ aktor: 1, motpart: { retning: 'fra', medarbeidere: ['f2'] } }), 'lagt_inn', AKTORER, 'f1', g('f2'))).toBe('Lagt inn av deg. Overtatt fra deg')
    expect(handlingstekst(handling({ motpart: { retning: 'bytte', medarbeidere: ['x9'] } }), 'endret', AKTORER, 'f1', g())).toMatch(/Byttet med en kollega$/)

    expect([
      hendelsesmerke(handling()),
      hendelsesmerke(handling({ art: 'automatisk' })),
      hendelsesmerke(publisert),
      hendelsesmerke(handling({ art: 'tilbaketrekking' })),
      hendelsesmerke(gjenopprettet),
      hendelsesmerke(handling({ motpart: { retning: 'til', medarbeidere: ['f2'] } })),
      hendelsesmerke(handling({ motpart: { retning: 'bytte', medarbeidere: ['f2'] } })),
    ]).toEqual([null, 'Automatisk', 'Publisering', 'Tilbaketrekking', 'Gjenoppretting', 'Vaktovertakelse', 'Vaktbytte'])
  })

  it('velger verbet av tilstanden før og etter', () => {
    const r = reg({ status: 'ferie', fra: '2027-01-11', til: '2027-01-11' })
    expect(hendelsesverb({ registrering: null }, { registrering: r })).toBe('lagt_inn')
    expect(hendelsesverb({ registrering: r }, { registrering: r })).toBe('endret')
    expect(hendelsesverb({ registrering: r }, { registrering: null })).toBe('fjernet')
    expect(hendelsesverb({ registrering: r }, { registrering: r, flyttet: true })).toBe('flyttet')
  })
})

describe('tidspunktet for en endring', () => {
  it('skriver ett tidspunkt når hendelsen er én handling, eller når to vises likt', () => {
    expect(tidsrom('2027-01-08T08:12:01Z', '2027-01-08T08:12:01Z', 'Europe/Oslo')).toBe('8. jan. 2027, 09:12')
    expect(tidsrom('2027-01-08T08:12:01Z', '2027-01-08T08:12:40Z', 'Europe/Oslo')).toBe('8. jan. 2027, 09:12')
  })

  it('skriver fra–til for flere handlinger slått sammen, med datoen én gang på den samme dagen', () => {
    expect(tidsrom('2027-01-08T08:12:01Z', '2027-01-08T08:15:10Z', 'Europe/Oslo')).toBe('8. jan. 2027, 09:12–09:15')
    // Over midnatt i fagmiljøets tidssone: begge datoene.
    expect(tidsrom('2027-01-08T22:59:30Z', '2027-01-08T23:00:30Z', 'Europe/Oslo')).toBe('8. jan. 2027, 23:59–9. jan. 2027, 00:00')
    const ledd = ['2027-01-08T08:12:01Z', '2027-01-08T08:13:00Z', '2027-01-08T08:15:10Z'].map((kl, i) => ({ i, anker: '2027-01-11', registrering: null, handling: handling({ kl }) }))
    expect(hendelsestid({ ledd }, 'Europe/Oslo')).toBe('8. jan. 2027, 09:12–09:15')
    expect(hendelsestid({ ledd: [] }, 'Europe/Oslo')).toBe('')
  })

  it('regner starten av en dato i fagmiljøets tidssone, også der klokken stilles', () => {
    expect(dagstart('2027-01-08', 'Europe/Oslo').toISOString()).toBe('2027-01-07T23:00:00.000Z')
    expect(dagstart('2027-07-08', 'Europe/Oslo').toISOString()).toBe('2027-07-07T22:00:00.000Z')
    // Natt til 28. mars 2027 stilles klokken fram, natt til 31. oktober tilbake: dagen begynner likevel ved midnatt.
    expect(dagstart('2027-03-28', 'Europe/Oslo').toISOString()).toBe('2027-03-27T23:00:00.000Z')
    expect(dagstart('2027-03-29', 'Europe/Oslo').toISOString()).toBe('2027-03-28T22:00:00.000Z')
    expect(dagstart('2027-10-31', 'Europe/Oslo').toISOString()).toBe('2027-10-30T22:00:00.000Z')
    expect(dagstart('2027-11-01', 'Europe/Oslo').toISOString()).toBe('2027-10-31T23:00:00.000Z')
    expect(dagstart('2027-01-08', 'UTC').toISOString()).toBe('2027-01-08T00:00:00.000Z')
    expect(dagstart('2027-01-08', 'America/New_York').toISOString()).toBe('2027-01-08T05:00:00.000Z')
  })
})

describe('en registrering som tekst', () => {
  it('skriver statusen med datoene, og det som hører til, hver for seg', () => {
    expect(registreringstekst(null, g())).toEqual({ tittel: 'Ingen registrering', detaljer: [] })
    expect(registreringstekst(reg({ status: 'hjemmekontor', fra: '2027-01-11', til: '2027-01-11', dager: [dag('2027-01-11', { merknad: 'Fra kl. 12', tid: { start: 720, end: 960 } })] }), g())).toEqual({
      tittel: 'Hjemmekontor 11. jan.',
      detaljer: ['Kl. 12:00–16:00', 'Merknad: Fra kl. 12'],
    })
    const uke = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']
    const ferie = registreringstekst(reg({ status: 'ferie', fra: uke[0]!, til: uke[4]!, dager: uke.filter((d) => d !== uke[2]).map((d) => dag(d, { laast: true })), unntak: [uke[2]!], aktivitet: true, fritak: true }), g())
    expect(ferie.tittel).toBe('Ferie 11.–15. jan.')
    expect(ferie.detaljer).toEqual(['Unntatt: 13. jan.', 'Låst', 'Fra en felles aktivitet', 'Med administrativt vaktfritak'])
    expect(registreringstekst(reg({ status: 'ferie', fra: uke[0]!, til: uke[4]!, apen: true, dager: uke.map((d) => dag(d)) }), g()).tittel).toBe('Ferie fra 11. jan., inntil videre')
  })

  it('gir forhåndsvisningen tittel, valg og melding etter omfanget', () => {
    const periode = reg({ status: 'ferie', fra: '2027-01-04', til: '2027-01-17' })
    expect(gjenopprettingstittel('dag', periode, g())).toBe('Gjenopprett tidligere status?')
    expect(gjenopprettingstittel('forekomst', periode, g())).toBe('Gjenopprett tidligere status?')
    expect(gjenopprettingstittel('periode', periode, g())).toBe('Gjenopprett ferie 4.–17. jan.?')
    expect(gjenopprettingstittel('gjentakelse', periode, g())).toBe('Gjenopprett gjentakelsen av ferie?')
    expect(gjenopprettingstittel('dag', null, g())).toBe('Gjenopprett til ingen registrering?')

    expect(omfangstekst('dag', periode, null, '2027-01-11', '2027-01-08')).toBe('Gjenopprett bare denne dagen')
    expect(omfangstekst('periode', periode, null, '2027-01-11', '2027-01-08')).toBe('Gjenopprett hele perioden (4.–17. jan.)')
    // «Ingen registrering» for hele perioden: datoene er dem perioden har nå.
    expect(omfangstekst('periode', null, periode, '2027-01-11', '2027-01-08')).toBe('Gjenopprett hele perioden (4.–17. jan.)')
    expect(omfangstekst('forekomst', periode, null, '2027-01-11', '2027-01-08')).toBe('Gjenopprett bare denne forekomsten')
    // Fremtidige gjelder aldri bakover: fra datoen, eller fra i dag når datoen er passert.
    expect(omfangstekst('fremtidige', periode, null, '2027-01-11', '2027-01-08')).toBe('Gjenopprett denne og fremtidige forekomster (fra 11. jan.)')
    expect(omfangstekst('fremtidige', periode, null, '2027-01-04', '2027-01-08')).toBe('Gjenopprett denne og fremtidige forekomster (fra 8. jan.)')
    expect(omfangstekst('gjentakelse', periode, null, '2027-01-11', '2027-01-08')).toBe('Gjenopprett hele gjentakelsen (fra 8. jan.)')

    expect(gjenopprettingsmelding('dag', periode, '2027-01-11', g())).toBe('Gjenopprettet: Ferie 11. jan.')
    expect(gjenopprettingsmelding('periode', periode, '2027-01-11', g())).toBe('Gjenopprettet: Ferie 4.–17. jan.')
    expect(gjenopprettingsmelding('fremtidige', periode, '2027-01-11', g())).toBe('Gjenopprettet: gjentakelsen av ferie')
    expect(gjenopprettingsmelding('dag', null, '2027-01-11', g())).toBe('Gjenopprettet: ingen registrering 11. jan.')
  })
})

describe('den samlede oversikten som tekst (#957 §4)', () => {
  it('samler dagene etter hva de gikk fra og til, med klokkeslettet og merknaden', () => {
    const linjer = oversiktslinjer(
      {
        dager: [
          { dato: '2027-01-11', etter: { status: 'ferie' } },
          { dato: '2027-01-12', etter: { status: 'ferie' } },
          { dato: '2027-01-13', foer: { status: 'hjemmekontor' }, etter: { status: 'ferie', merknad: 'Halv dag', tid: { start: 720, end: 960 } } },
          { dato: '2027-01-14', foer: { status: 'ferie' } },
        ],
      },
      g(),
    )
    expect(linjer).toEqual([
      { foer: 'ingen registrering', etter: 'Ferie', datoer: ['2027-01-11', '2027-01-12'] },
      { foer: 'Hjemmekontor', etter: 'Ferie (kl. 12:00–16:00, «Halv dag»)', datoer: ['2027-01-13'] },
      { foer: 'Ferie', etter: 'ingen registrering', datoer: ['2027-01-14'] },
    ])
  })

  it('sier hvem med små bokstaver, og nevner publiseringen og motparten', () => {
    const h = (ekstra: Partial<Handling> = {}) => ({ ...handling(ekstra), medarbeider: 'f1' })
    expect(oversiktshvem(h(), AKTORER, g())).toBe('av Kari Prøvesen selv')
    expect(oversiktshvem(h({ aktor: 1 }), AKTORER, g('f2'))).toBe('av deg')
    expect(oversiktshvem(h({ art: 'publisering', aktor: 1 }), AKTORER, g())).toBe('publisert av Ola Testmann (vaktplanansvarlig)')
    expect(oversiktshvem(h({ art: 'tilbaketrekking', aktor: 1 }), AKTORER, g())).toBe('publiseringen trukket tilbake av Ola Testmann (vaktplanansvarlig)')
    expect(oversiktshvem(h({ aktor: 1, motpart: { retning: 'til', medarbeidere: ['f2'] } }), AKTORER, g())).toBe('av Ola Testmann (vaktplanansvarlig). Vakten gikk til Ola Testmann')
  })

  it('korter ned lange datolister, så en gjentakelse uten slutt aldri gir en endeløs liste', () => {
    // Hver mandag i ti uker fra 4. januar 2027.
    const mandager = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2027, 0, 4 + i * 7)).toISOString().slice(0, 10))
    expect(kortDatoliste(mandager.slice(0, 3), '2027-01-08')).toBe('4., 11., 18. jan.')
    expect(kortDatoliste(mandager, '2027-01-08', undefined, 3)).toBe('4., 11., 18. jan. og 7 dager til')
    expect(kortDatoliste(mandager.slice(0, 4), '2027-01-08', undefined, 3)).toMatch(/ og 1 dag til$/)
    // Sammenhengende dager er ett spenn, uansett hvor mange.
    expect(kortDatoliste(['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'], '2027-01-08', undefined, 1)).toBe('11.–14. jan.')
  })
})
