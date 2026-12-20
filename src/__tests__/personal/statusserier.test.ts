/**
 * Listen av deler i en gjentakende status (#701, A2,
 * docs/personal-aktiviteter.md §9.3): «Denne og alle fremtidige» og «Hele
 * serien» med takten, antallet og stoppdatoen bevart, stopp fra en eldre del,
 * og hvor «Hele gjentakelsen» begynner. Det samme regnes på serveren
 * (`personal.sett_sammen_deler`), prøvd i `statusserier.db.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { beskrivSerie, delenFor, delerFra, endreFra, erAktiv, flytteomfang, forskyvRegel, forskyvSerie, forsteForekomst, gjeldendeRegel, heleFra, serieendringFra, nySerie, statusomfang, type Seriedel } from '@delt/personal/statusserier'

const TIRSDAG = '2026-12-01'
const annenhver: Gjentakelse = { frekvens: 'uke', intervall: 2, ukedager: [2], slutt: { type: 'antall', antall: 6 } }
const ukentlig: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } }
const del = (fra: string, regel: Gjentakelse, x: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: 'hjemmekontor', regel, ...x })

describe('endreFra', () => {
  it('«Denne og alle fremtidige» med samme regel beholder ankeret, så takten og antallet står', () => {
    const fra = addDays(TIRSDAG, 28)
    const ny = endreFra(nySerie(TIRSDAG, { status: 'hjemmekontor' }, annenhver), fra, { endring: { status: 'forskning', merknad: 'Prosjekt' }, regel: annenhver })
    expect(ny).toEqual([
      { ...del(TIRSDAG, annenhver), til: addDays(fra, -1) },
      { fra, anker: TIRSDAG, regel: annenhver, status: 'forskning', merknad: 'Prosjekt' },
    ])
  })

  it('en ny regel telles fra datoen og slutter der den selv slutter; den samme regelen beholder stoppdatoen', () => {
    const stoppet = [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 60) }]
    const fra = addDays(TIRSDAG, 14)
    const ny = endreFra(stoppet, fra, { endring: { tid: { start: 480, end: 720 } }, regel: annenhver })
    expect(ny[1]).toEqual({ fra, anker: fra, regel: annenhver, status: 'hjemmekontor', tid: { start: 480, end: 720 } })
    expect(endreFra(stoppet, fra, { endring: { merknad: 'Fast' } })[1]).toEqual({ fra, anker: TIRSDAG, regel: ukentlig, status: 'hjemmekontor', merknad: 'Fast', til: addDays(TIRSDAG, 60) })
  })

  it('den samme regelen valgt i feltet fjerner stoppdatoen og beholder ankeret (gjenvalg etter «Gjentas ikke»)', () => {
    const stoppet = [{ ...del(TIRSDAG, annenhver), til: addDays(TIRSDAG, 30) }]
    const fra = addDays(TIRSDAG, 28)
    expect(endreFra(stoppet, fra, { regel: annenhver })).toEqual([
      { ...del(TIRSDAG, annenhver), til: addDays(fra, -1) },
      { fra, anker: TIRSDAG, regel: annenhver, status: 'hjemmekontor' },
    ])
  })

  it('gir de senere delene det nye innholdet med hver sin regel, slår dem sammen med en ny regel, og `null` stopper fra datoen', () => {
    const b = addDays(TIRSDAG, 21)
    const deler = [{ ...del(TIRSDAG, ukentlig), til: addDays(b, -1) }, del(b, annenhver, { status: 'forskning', merknad: 'Prosjekt' })]
    expect(endreFra(deler, addDays(TIRSDAG, 7), null)).toEqual([{ ...deler[0], til: addDays(TIRSDAG, 6) }])
    expect(endreFra(deler, addDays(TIRSDAG, 7), { endring: { status: 'kurs' } })).toEqual([
      { ...deler[0], til: addDays(TIRSDAG, 6) },
      { fra: addDays(TIRSDAG, 7), anker: TIRSDAG, regel: ukentlig, status: 'kurs', til: addDays(b, -1) },
      { fra: b, anker: b, regel: annenhver, status: 'kurs', merknad: 'Prosjekt' },
    ])
    expect(endreFra(deler, addDays(TIRSDAG, 7), { endring: { status: 'kurs' }, regel: annenhver })).toEqual([
      { ...deler[0], til: addDays(TIRSDAG, 6) },
      { fra: addDays(TIRSDAG, 7), anker: addDays(TIRSDAG, 7), regel: annenhver, status: 'kurs' },
    ])
  })
})

describe('endring av enkeltfelt (#752)', () => {
  const b = addDays(TIRSDAG, 21)
  const deler = [
    { ...del(TIRSDAG, ukentlig, { tid: { start: 480, end: 600 } }), til: addDays(b, -1) },
    del(b, annenhver, { status: 'forskning', merknad: 'Prosjekt' }),
  ]
  it('merknaden alene: status, klokkeslett, takten og antallet står i hver del', () => {
    const fra = addDays(TIRSDAG, 7)
    expect(endreFra(deler, fra, { endring: { merknad: 'Ny' } })).toEqual([
      { ...deler[0], til: addDays(TIRSDAG, 6) },
      { fra, anker: TIRSDAG, regel: ukentlig, status: 'hjemmekontor', tid: { start: 480, end: 600 }, merknad: 'Ny', til: addDays(b, -1) },
      { fra: b, anker: b, regel: annenhver, status: 'forskning', merknad: 'Ny' },
    ])
  })
  it('null fjerner merknaden eller klokkeslettet, og en tom endring endrer ingenting', () => {
    expect(endreFra(deler, b, { endring: { merknad: null } }).at(-1)).toEqual({ fra: b, anker: b, regel: annenhver, status: 'forskning' })
    expect(endreFra(deler, TIRSDAG, { endring: { tid: null } })[0]).toEqual({ ...deler[0], tid: undefined, fra: TIRSDAG, til: addDays(b, -1) })
    expect(endreFra(deler, TIRSDAG, { endring: {} })).toEqual(deler)
  })
})

describe('regelen i feltet og omfangene (#752)', () => {
  it('gjeldendeRegel viser seriens stoppdato som slutt når serien stopper før regelen, også med fast antall', () => {
    expect(gjeldendeRegel({ deler: [del(TIRSDAG, ukentlig)] }, TIRSDAG)).toEqual({ regel: ukentlig, anker: TIRSDAG })
    // Seks datoer annenhver uke (til 2027-02-09), stoppet etter tre: den faktiske slutten vises, med takten.
    const stoppet = { deler: [{ ...del(TIRSDAG, annenhver), til: addDays(TIRSDAG, 28) }] }
    expect(gjeldendeRegel(stoppet, addDays(TIRSDAG, 14))).toEqual({ regel: { ...annenhver, slutt: { type: 'dato', dato: addDays(TIRSDAG, 28) } }, anker: TIRSDAG })
    expect(beskrivSerie(stoppet, addDays(TIRSDAG, 14))).toBe(`Annenhver uke på tirsdag, til og med ${addDays(TIRSDAG, 28).split('-').reverse().join('.')}`)
    // Stoppdatoen etter den siste datoen antallet gir: regelen står som den er.
    const etter = { deler: [{ ...del(TIRSDAG, annenhver), til: addDays(TIRSDAG, 80) }] }
    expect(gjeldendeRegel(etter, TIRSDAG)).toEqual({ regel: annenhver, anker: TIRSDAG })
    // Forlenget igjen med antallsregelen: stoppdatoen er borte, og regelen vises med antallet.
    const forlenget = { deler: endreFra(stoppet.deler, addDays(TIRSDAG, 28), { regel: annenhver }) }
    expect(gjeldendeRegel(forlenget, addDays(TIRSDAG, 28))).toEqual({ regel: annenhver, anker: TIRSDAG })
    const uten = { deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 28) }] }
    expect(gjeldendeRegel(uten, TIRSDAG)?.regel.slutt).toEqual({ type: 'dato', dato: addDays(TIRSDAG, 28) })
    expect(gjeldendeRegel({ deler: [] }, TIRSDAG)).toBeUndefined()
  })
  it('statusomfang: «Bare denne dagen» først, ingen serieendring før i dag eller til en status som ikke kan gjentas, ingen ny regel for én dato', () => {
    const iDag = TIRSDAG
    const forste = addDays(TIRSDAG, 7)
    expect(statusomfang({ dato: addDays(forste, 7), iDag, forste })).toEqual(['bare_denne', 'fremtidige', 'hele'])
    expect(statusomfang({ dato: forste, iDag, forste })).toEqual(['bare_denne', 'hele'])
    expect(statusomfang({ dato: addDays(forste, 7), iDag, forste, regel: true })).toEqual(['fremtidige', 'hele'])
    expect(statusomfang({ dato: forste, iDag, forste, regel: true })).toEqual(['hele'])
    expect(statusomfang({ dato: addDays(forste, 7), iDag, forste, kanGjentas: false })).toEqual(['bare_denne'])
    expect(statusomfang({ dato: addDays(iDag, -1), iDag, forste })).toEqual(['bare_denne'])
    expect(statusomfang({ dato: addDays(iDag, -1), iDag, forste, regel: true })).toEqual([])
  })
})

describe('serieendringFra: avgrensningen og unntakene en kommando sender (#752)', () => {
  // Hver tirsdag; den første datoen fra i dag ble hoppet over, den neste er slettet for seg.
  const iDag = addDays(TIRSDAG, 1)
  const d0 = addDays(TIRSDAG, 7)
  const d1 = addDays(TIRSDAG, 14)
  const d2 = addDays(TIRSDAG, 21)
  const s = { deler: [del(TIRSDAG, ukentlig)], unntak: [{ dato: d0, art: 'hoppet_over' as const }, { dato: d2, art: 'slettet' as const }] }

  it('«Hele gjentakelsen» slettes fra den første planlagte datoen, så ingen dato som ble hoppet over, kommer tilbake', () => {
    expect(serieendringFra(s, { omfang: 'hele', dato: addDays(TIRSDAG, 28), iDag, handling: 'slette' })).toEqual({
      deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(d0, -1) }],
      unntak: [],
      fra: d1,
    })
  })

  it('«Gjentas ikke» for hele serien lar bare den første faktiske forekomsten stå, uten datoen før som ble hoppet over', () => {
    expect(serieendringFra(s, { omfang: 'hele', dato: addDays(TIRSDAG, 28), iDag, handling: 'endre', regel: null })).toEqual({
      deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(d0, -1) }, { ...del(TIRSDAG, ukentlig), fra: d1, til: d1 }],
      unntak: [],
      fra: d1,
    })
  })

  it('«Denne og alle fremtidige» lar unntakene før datoen stå, også det som ble hoppet over; en endring vurderer det som ble hoppet over etter datoen på nytt', () => {
    const fra = addDays(TIRSDAG, 28)
    expect(serieendringFra(s, { omfang: 'fremtidige', dato: fra, iDag, handling: 'slette' }).unntak).toEqual(s.unntak)
    expect(serieendringFra(s, { omfang: 'fremtidige', dato: fra, iDag, handling: 'endre', regel: null }).deler).toEqual([{ ...del(TIRSDAG, ukentlig), til: fra }])
    expect(serieendringFra(s, { omfang: 'fremtidige', dato: d1, iDag, handling: 'endre', endring: { merknad: 'X' } }).unntak).toEqual(s.unntak)
    expect(serieendringFra(s, { omfang: 'hele', dato: d1, iDag, handling: 'endre', endring: { merknad: 'X' } }).unntak).toEqual([{ dato: d2, art: 'slettet' }])
  })

  it('en merknad lagret sammen med «Gjentas ikke» gjelder datoen som står, også for hele serien', () => {
    const fra = addDays(TIRSDAG, 28)
    expect(serieendringFra(s, { omfang: 'fremtidige', dato: fra, iDag, handling: 'endre', endring: { merknad: 'Siste' }, regel: null }).deler).toEqual([
      { ...del(TIRSDAG, ukentlig), til: addDays(fra, -1) },
      { ...del(TIRSDAG, ukentlig), fra, merknad: 'Siste', til: fra },
    ])
    expect(serieendringFra(s, { omfang: 'hele', dato: fra, iDag, handling: 'endre', endring: { merknad: 'Siste' }, regel: null })).toEqual({
      deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(d0, -1) }, { ...del(TIRSDAG, ukentlig), fra: d1, merknad: 'Siste', til: d1 }],
      unntak: [],
      fra: d1,
    })
  })
})

describe('hvor serien står fra i dag', () => {
  it('«Hele gjentakelsen» begynner ved den første datoen serien har fra i dag', () => {
    const deler = [del(TIRSDAG, ukentlig)]
    expect(heleFra({ deler }, addDays(TIRSDAG, 1))).toBe(addDays(TIRSDAG, 7))
    expect(heleFra({ deler }, addDays(TIRSDAG, 7))).toBe(addDays(TIRSDAG, 7))
    expect(heleFra({ deler: [del(addDays(TIRSDAG, 30), ukentlig)] }, TIRSDAG)).toBe(addDays(TIRSDAG, 35))
    // Hvert tredje år: den neste datoen er nesten tre år frem, og ankeret står.
    const tredje: Gjentakelse = { frekvens: 'ar', intervall: 3, slutt: { type: 'aldri' } }
    expect(heleFra({ deler: [del(TIRSDAG, tredje)] }, addDays(TIRSDAG, 1))).toBe('2029-12-01')
    expect(heleFra({ deler: [del('2000-02-29', { frekvens: 'ar', intervall: 4, slutt: { type: 'aldri' } })] }, TIRSDAG)).toBe('2028-02-29')
    // Uten flere datoer: i dag.
    expect(heleFra({ deler: [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 3) }] }, addDays(TIRSDAG, 2))).toBe(addDays(TIRSDAG, 2))
  })

  it('forsteForekomst hopper over de unntatte datoene, og er tom når serien ikke har flere', () => {
    const deler = [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 21) }]
    const u = (dato: string, art: 'utelatt' | 'slettet' | 'endret' | 'hoppet_over') => ({ dato, art })
    expect(forsteForekomst({ deler, unntak: [] }, addDays(TIRSDAG, 1))).toBe(addDays(TIRSDAG, 7))
    expect(forsteForekomst({ deler, unntak: [u(addDays(TIRSDAG, 7), 'slettet'), u(addDays(TIRSDAG, 14), 'endret')] }, addDays(TIRSDAG, 1))).toBe(addDays(TIRSDAG, 21))
    expect(forsteForekomst({ deler, unntak: [u(addDays(TIRSDAG, 7), 'utelatt'), u(addDays(TIRSDAG, 14), 'hoppet_over'), u(addDays(TIRSDAG, 21), 'slettet')] }, addDays(TIRSDAG, 1))).toBeUndefined()
  })

  it('delerFra klipper den første delen, og erAktiv følger den siste datoen', () => {
    const deler = [{ ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 20) }, del(addDays(TIRSDAG, 21), ukentlig)]
    expect(delerFra(deler, addDays(TIRSDAG, 25)).map((d) => d.fra)).toEqual([addDays(TIRSDAG, 25)])
    expect(delenFor(deler, addDays(TIRSDAG, 3))).toBe(deler[0])
    expect(erAktiv({ deler, siste: addDays(TIRSDAG, 30) }, addDays(TIRSDAG, 31))).toBe(false)
    expect(erAktiv({ deler }, addDays(TIRSDAG, 31))).toBe(true)
  })

  it('beskrivSerie sier når serien er stoppet før regelen selv slutter', () => {
    expect(beskrivSerie({ deler: [del(TIRSDAG, ukentlig)] }, TIRSDAG)).toBe('Hver uke på tirsdag')
    expect(beskrivSerie({ deler: [{ ...del(TIRSDAG, ukentlig), til: '2026-12-29' }] }, TIRSDAG)).toBe('Hver uke på tirsdag, til og med 29.12.2026')
    expect(beskrivSerie({ deler: [] }, TIRSDAG)).toBe('Gjentas ikke lenger')
  })
})

describe('flytting av en forekomst med omfang (#945)', () => {
  const s = { deler: [del(TIRSDAG, ukentlig)], unntak: [{ dato: addDays(TIRSDAG, 21), art: 'slettet' as const }] }
  const flytt = (omfang: 'fremtidige' | 'hele', dager: number) => forskyvSerie(s, { omfang, dato: addDays(TIRSDAG, 14), til: addDays(TIRSDAG, 14 + dager), iDag: TIRSDAG })

  it('regelen flyttes like mange dager: ukedagene følger, og ankeret er den første forekomsten flyttet', () => {
    expect(forskyvRegel(TIRSDAG, ukentlig, 6)).toEqual({ anker: addDays(TIRSDAG, 6), regel: { ...ukentlig, ukedager: [1] } })
    expect(forskyvRegel(TIRSDAG, { ...ukentlig, slutt: { type: 'dato', dato: '2027-01-05' } }, 1)?.regel.slutt).toEqual({ type: 'dato', dato: '2027-01-06' })
    // Annenhver uke med dager som havner i ulike uker, kan ikke flyttes.
    expect(forskyvRegel(TIRSDAG, { ...annenhver, ukedager: [2, 5] }, 3)).toBeNull()
    // Månedlig og årlig: månedene er ulike lange, så forekomstene ville flyttet ulikt (kontrollen av #946).
    for (const frekvens of ['maned', 'ar'] as const) expect(forskyvRegel('2027-01-31', { frekvens, intervall: 1, manedsvalg: 'dato', slutt: { type: 'antall', antall: 3 } }, 1)).toBeNull()
    const manedlig = { deler: [del('2027-01-31', { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'aldri' } })], unntak: [] }
    expect(flytteomfang(manedlig, { dato: '2027-03-31', til: '2027-04-01', iDag: TIRSDAG })).toEqual(['bare_denne'])
  })

  it('«Denne og alle fremtidige» flytter forekomstene fra datoen og et slettet unntak med; det før står', () => {
    expect(flytt('fremtidige', 1)).toEqual({
      deler: [
        { ...del(TIRSDAG, ukentlig), til: addDays(TIRSDAG, 13) },
        { ...del(addDays(TIRSDAG, 15), { ...ukentlig, ukedager: [3] }), anker: addDays(TIRSDAG, 1) },
      ],
      unntak: [{ dato: addDays(TIRSDAG, 22), art: 'slettet' }],
      fra: addDays(TIRSDAG, 14),
      dager: 1,
    })
    // Tidligere: bare så langt at ingen forekomst før datoen hoppes over.
    expect(flytt('fremtidige', -1)?.deler.at(-1)).toMatchObject({ fra: addDays(TIRSDAG, 13), regel: { ukedager: [1] } })
    expect(flytt('fremtidige', -8)).toBeNull()
  })

  it('«Hele gjentakelsen» flytter fra den første forekomsten', () => {
    expect(flytt('hele', 1)).toMatchObject({ deler: [{ ...del(addDays(TIRSDAG, 1), { ...ukentlig, ukedager: [3] }) }], fra: TIRSDAG, dager: 1 })
    expect(flytt('hele', -1)).toBeNull()
  })

  it('omfangene: alle tre der serien kan flyttes, ellers bare denne (også til før i dag)', () => {
    const omfang = (dager: number) => flytteomfang(s, { dato: addDays(TIRSDAG, 14), til: addDays(TIRSDAG, 14 + dager), iDag: TIRSDAG })
    expect(omfang(1)).toEqual(['bare_denne', 'fremtidige', 'hele'])
    expect(omfang(-17)).toEqual(['bare_denne'])
    expect(omfang(-8)).toEqual(['bare_denne'])
  })
})
