/**
 * Historikken og gjenopprettingen for de felles aktivitetene (#957 del 2,
 * `@delt/personal/aktivitetshistorikk` og tekstene i
 * `aktiviteter/historikktekst.ts`), uten database:
 *
 * - versjonene og hendelsene av føringene i loggen: endringer av den samme
 *   personen slås sammen til det har gått to minutter, en gjenoppretting og en
 *   overføring står alltid for seg, og en hendelse som ender der den begynte,
 *   er merket;
 * - hva som kan gjenopprettes: hele aktiviteten, hver forekomst som er ulik,
 *   bare forekomsten når den er det eneste som skiller, aldri over et bytte
 *   av eier, og aldri en versjon der aktiviteten ikke fantes;
 * - tekstene: aktiviteten slik den sto, hva en hendelse endret, hvem og når,
 *   valgene og konsekvensene i forhåndsvisningen, med et tak på antallet
 *   forekomster som nevnes.
 *
 * Fasiten er skrevet for hånd. Bare syntetiske navn. Databasen prøves i
 * `aktivitetshistorikk.db.test.ts`, vinduene i `aktivitetsfane.test.tsx`.
 */
import type { Aktivitetsserie, Aktivitetsunntak } from '@delt/personal/aktiviteter'
import {
  aktivitetsgjenoppretting,
  aktivitetshendelser,
  aktivitetsversjoner,
  forekomstendringer,
  sammeBilde,
  statusFraBilde,
  ulikeRader,
  type Aktivitetsbilde,
  type Aktivitetsloggrad,
} from '@delt/personal/aktivitetshistorikk'
import { addDays } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import {
  bildetekst,
  EIERSKAP_ENDRET,
  endringslinjer,
  FANTES_IKKE,
  gjeldendeRad,
  gjenopprettingslinjer,
  gjenopprettingsmelding,
  gjenopprettingstittel,
  gjenopprettingsvalg,
  handlingstekst,
  hendelsestid,
  hendelsesverb,
  konsekvenslinjer,
  MAKS_FOREKOMSTER,
  valgtekst,
  type Aktivitetstekstgrunnlag,
} from '../../personal/aktiviteter/historikktekst'

const KARI = { id: 'k-kari', navn: 'Kari Prøvesen' }
const ADA = { id: 'k-ada', navn: 'Ada Admin' }
const MOTE = { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true }
const SOSIALT = { nokkel: 'sosialt', navn: 'Sosialt', ikon: 'fest', aktiv: true }
/** Mandag 4. januar 2027, og hver mandag etter. */
const START = '2027-01-04'
const UKENTLIG = { frekvens: 'uke', intervall: 1, ukedager: [1], slutt: { type: 'aldri' } } as Aktivitetsserie['regel']

const rad = (a: Partial<Aktivitetsserie> = {}): Aktivitetsserie => ({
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
const unntak = (dato: string, art: Aktivitetsunntak['art'], a: Partial<Aktivitetsunntak> = {}): Aktivitetsunntak => ({
  dato,
  art,
  ...(art === 'endret'
    ? { ny_dato: dato, dager: 1, fra: 9 * 60, til: 10 * 60, kategori: MOTE, tittel: 'Fagmøte', beskrivelse: null, malgruppe: { type: 'alle' as const } }
    : { ny_dato: null, dager: null, fra: null, til: null, kategori: null, tittel: null, beskrivelse: null, malgruppe: null }),
  ...a,
})

let lopenr = 0
/** En føring: `tid` er minutter og sekunder etter kl. 08 den 8. januar 2027 (UTC). */
const foring = (tid: string, foer: Aktivitetsbilde | null, etter: Aktivitetsbilde | null, a: Partial<Aktivitetsloggrad> = {}): Aktivitetsloggrad => ({
  id: (lopenr += 1),
  tid: `2027-01-08T08:${tid}Z`,
  handling: !foer?.length ? 'opprettet' : !etter?.length ? 'slettet' : 'endret',
  omfang: 'hele',
  dato: START,
  aktor: KARI,
  foer,
  etter,
  ...a,
})

const g = (a: Partial<Aktivitetstekstgrunnlag> = {}): Aktivitetstekstgrunnlag => ({
  iDag: '2027-01-08',
  tidssone: 'Europe/Oslo',
  stillinger: [{ id: 'lis', name: 'LIS' } as Aktivitetstekstgrunnlag['stillinger'][number]],
  statusnavn: (id) => ({ mote: 'Møte', kurs: 'Kurs' })[id] ?? 'Ukjent',
  meg: KARI.id,
  ...a,
})

const A = [rad()]
const B = [rad({ tittel: 'Fagråd' })]
const C = [rad({ tittel: 'Fagråd', fra: 13 * 60, til: 14 * 60 })]

describe('versjonene og hendelsene (#957 §2)', () => {
  it('gir versjonene nyest først, og den eldste er aktiviteten før den første føringen', () => {
    const l = [foring('00:00', A, B), foring('10:00', B, C)]
    const v = aktivitetsversjoner([l[1]!, l[0]!])
    expect(v.map((x) => [x.logg, x.foer, x.bilde[0]?.tittel, x.bilde[0]?.fra])).toEqual([
      [l[1]!.id, false, 'Fagråd', 780],
      [l[0]!.id, false, 'Fagråd', 540],
      [l[0]!.id, true, 'Fagmøte', 540],
    ])
    expect(v[2]!.rad).toBeUndefined()
    expect(aktivitetsversjoner([])).toEqual([])
  })

  it('slår sammen endringer av den samme personen til det har gått to minutter uten nye, og deler ved en annen person', () => {
    const l = [
      foring('00:00', [], A),
      foring('01:00', A, B),
      foring('02:59', B, C),
      // To minutter etter den forrige: en ny hendelse.
      foring('04:59', C, B),
      // En annen person rett etter: en ny hendelse.
      foring('05:10', B, A, { aktor: ADA }),
      foring('05:20', A, B, { aktor: ADA }),
    ]
    const h = aktivitetshendelser(aktivitetsversjoner(l))
    expect(h.map((x) => x.ledd.map((y) => y.logg))).toEqual([[l[4]!.id, l[5]!.id], [l[3]!.id], [l[0]!.id, l[1]!.id, l[2]!.id]])
    expect(h.map((x) => [x.foer.bilde[0]?.tittel ?? null, x.etter.bilde[0]?.tittel ?? null, x.uendret])).toEqual([
      // Administratoren endret og endret tilbake: hendelsen ender der den begynte.
      ['Fagråd', 'Fagråd', true],
      ['Fagråd', 'Fagråd', false],
      [null, 'Fagråd', false],
    ])
  })

  it('lar en gjenoppretting og en overføring av eierskapet alltid stå for seg', () => {
    const l = [
      foring('00:00', A, B),
      foring('00:10', B, A, { handling: 'gjenopprettet', gjenoppretting: { versjon: 1, foer: true, omfang: 'hele' } }),
      foring('00:20', A, B),
      foring('00:30', B, [rad({ tittel: 'Fagråd', eier: { id: ADA.id } })], { handling: 'overfort' }),
      foring('00:40', [rad({ tittel: 'Fagråd', eier: { id: ADA.id } })], [rad({ eier: { id: ADA.id } })]),
    ]
    expect(aktivitetshendelser(aktivitetsversjoner(l)).map((x) => x.ledd.length)).toEqual([1, 1, 1, 1, 1])
  })

  it('sammenligner innholdet, ikke revisjonen, tidspunktet eller navnene', () => {
    const med = [rad({ revisjon: 7, endret_kl: '2027-01-01T00:00:00Z', eier: { ...KARI }, opprettet_av: { ...KARI }, kategori: { ...MOTE, navn: 'Møte' } })]
    expect(sammeBilde(A, med)).toBe(true)
    expect(ulikeRader(A, [rad({ unntak: [unntak('2027-01-11', 'slettet')] })])).toEqual(['s1'])
    expect(ulikeRader(A, [rad({ eier: { id: ADA.id } })])).toEqual(['s1'])
    expect(ulikeRader(A, [...A, rad({ id: 's2', gyldig_fra: '2027-03-01' })])).toEqual(['s2'])
    expect(ulikeRader(A, [])).toEqual(['s1'])
  })
})

describe('hva som kan gjenopprettes (#957 §7 og §8)', () => {
  const slettet = [rad({ unntak: [unntak('2027-01-11', 'slettet')] })]
  const flyttet = unntak('2027-01-18', 'endret', { ny_dato: '2027-01-19', fra: 600, til: 660 })

  it('finner forekomstene som er ulike, ikke identiteter som er brukt opp eller datoer utenfor raden', () => {
    const naa = [rad({ slutt: '2027-02-28', unntak: [unntak('2027-01-11', 'slettet'), flyttet, unntak('2027-01-25', 'utlost')] })]
    const da = [rad({ unntak: [unntak('2027-01-25', 'slettet'), unntak('2027-03-08', 'slettet')] })]
    expect(forekomstendringer(da, naa)).toEqual([
      { serie: 's1', dato: '2027-01-11', da: 'folger', naa: 'slettet' },
      { serie: 's1', dato: '2027-01-18', da: 'folger', naa: 'endret' },
    ])
    // Den andre veien: forekomsten var endret for seg, og unntaket følger med.
    expect(forekomstendringer([rad({ unntak: [flyttet] })], A)).toEqual([{ serie: 's1', dato: '2027-01-18', da: 'endret', naa: 'folger', unntak: flyttet }])
    // En enkelt aktivitet har ingen forekomster å sette tilbake hver for seg.
    expect(forekomstendringer([rad({ regel: null })], [rad({ regel: null, tittel: 'Annet' })])).toEqual([])
  })

  it('spør ikke om omfanget når én forekomst er det eneste som skiller', () => {
    expect(aktivitetsgjenoppretting(A, slettet)).toEqual({ hele: false, slettet: false, forekomster: [{ serie: 's1', dato: '2027-01-11', da: 'folger', naa: 'slettet' }] })
  })

  it('tilbyr hele aktiviteten og hver forekomst når mer skiller', () => {
    const naa = [rad({ tittel: 'Fagråd', unntak: [unntak('2027-01-11', 'slettet'), unntak('2027-01-18', 'slettet')] })]
    const m = aktivitetsgjenoppretting(A, naa)
    expect(m.hele).toBe(true)
    expect(m.forekomster.map((e) => e.dato)).toEqual(['2027-01-11', '2027-01-18'])
    // To forekomster og ellers likt: hele aktiviteten er fortsatt et valg (den tar begge).
    expect(aktivitetsgjenoppretting(A, [rad({ unntak: naa[0]!.unntak })]).hele).toBe(true)
  })

  it('gjenoppretter en slettet aktivitet, men aldri en versjon der den ikke fantes', () => {
    expect(aktivitetsgjenoppretting(A, [])).toEqual({ hele: true, slettet: true, forekomster: [] })
    expect(aktivitetsgjenoppretting([], A)).toEqual({ hele: false, slettet: false, forekomster: [] })
    expect(aktivitetsgjenoppretting(A, A)).toEqual({ hele: false, slettet: false, forekomster: [] })
  })

  it('setter aldri hele aktiviteten tilbake over et bytte av eier, men forekomstene kan fortsatt settes tilbake', () => {
    const overfort = [rad({ tittel: 'Fagråd', eier: { id: ADA.id }, unntak: [unntak('2027-01-11', 'slettet')] })]
    const m = aktivitetsgjenoppretting(A, overfort)
    expect(m.hele).toBe(false)
    expect(m.hindring).toBe('eierskap')
    expect(m.forekomster).toHaveLength(1)
    // Den samme kontoen «som» en annen medarbeider er en annen eier.
    expect(aktivitetsgjenoppretting(A, [rad({ tittel: 'Fagråd', eier: { id: KARI.id, som: 'm-2' } })]).hindring).toBe('eierskap')
    // Delene overlapper ikke i tid: eieren av den andre delen hindrer ikke.
    const todelt = [rad({ slutt: '2027-02-28', tittel: 'Fagråd' }), rad({ id: 's2', gyldig_fra: '2027-03-01', eier: { id: ADA.id } })]
    expect(aktivitetsgjenoppretting([rad({ slutt: '2027-02-28' }), todelt[1]!], todelt)).toMatchObject({ hele: true })
  })

  it('finner statusen aktiviteten gir', () => {
    expect(statusFraBilde(A)).toBeNull()
    expect(statusFraBilde([rad(), rad({ id: 's2', malgruppe: { type: 'alle', status: 'mote' } })])).toBe('mote')
  })
})

describe('tekstene i historikken', () => {
  it('beskriver aktiviteten slik den sto', () => {
    expect(bildetekst(A, g())).toEqual({ tittel: 'Fagmøte', detaljer: ['Hver uke på mandag', '09:00–10:00', 'Alle i fagmiljøet'] })
    const rik = [
      rad({
        fra: null,
        til: null,
        dager: 2,
        malgruppe: { type: 'stillinger', stillinger: ['lis'], synlig: true, status: 'kurs' },
        unntak: [unntak('2027-01-11', 'slettet'), unntak('2027-01-18', 'endret'), unntak('2027-01-25', 'endret'), unntak('2027-02-01', 'utlost')],
      }),
    ]
    expect(bildetekst(rik, g()).detaljer).toEqual([
      'Hver uke på mandag (2 dager)',
      'Hele dagen',
      'LIS, synlig for alle',
      'Gir statusen Kurs',
      '1 forekomst slettet',
      '2 forekomster endret for seg',
    ])
    expect(bildetekst([rad({ regel: null, start: '2027-03-01', dager: 3 })], g()).detaljer[0]).toBe('1.–3. mars')
    expect(bildetekst([], g())).toEqual({ tittel: FANTES_IKKE, detaljer: [] })
  })

  it('lar delen som gjelder i dag eller er den neste, stå for aktiviteten', () => {
    const deler = [rad({ start: '2026-01-05', slutt: '2026-12-31', tittel: 'Gammel' }), rad({ id: 's2', gyldig_fra: '2027-01-01', slutt: '2027-06-30', tittel: 'Nå' }), rad({ id: 's3', gyldig_fra: '2027-07-01', tittel: 'Senere' })]
    expect(gjeldendeRad(deler, '2027-01-08')?.tittel).toBe('Nå')
    expect(gjeldendeRad(deler, '2027-08-01')?.tittel).toBe('Senere')
    expect(gjeldendeRad(deler.slice(0, 2), '2028-01-01')?.tittel).toBe('Nå')
    expect(bildetekst(deler, g()).detaljer).toContain('3 deler')
    // En forekomst som står for seg selv, står ikke for serien.
    expect(gjeldendeRad([rad({ id: 'x', regel: null, opprinnelig: '2027-01-11', start: '2027-01-12', tittel: 'Flyttet' }), rad()], '2027-01-08')?.tittel).toBe('Fagmøte')
  })

  it('sier hva en hendelse endret, felt for felt', () => {
    const etter = [rad({ tittel: 'Fagråd', kategori: SOSIALT, fra: null, til: null, beskrivelse: 'Ta med kaffe.', malgruppe: { type: 'stillinger', stillinger: ['lis'], status: 'mote' } })]
    expect(endringslinjer(A, etter, g())).toEqual([
      'Tittel: «Fagmøte» → «Fagråd».',
      'Kategori: Møter → Sosialt.',
      'Klokkeslett: 09:00–10:00 → Hele dagen.',
      'Gjelder: Alle i fagmiljøet → LIS.',
      'Gir status: ingen → Møte.',
      'Beskrivelse er endret.',
    ])
    expect(endringslinjer(A, [rad({ regel: { ...UKENTLIG!, intervall: 2 } })], g())).toEqual(['Når: Hver uke på mandag → Annenhver uke på mandag.'])
    // To utvalg med like mange personer vises likt: da sier linjen bare at det er endret.
    expect(endringslinjer([rad({ malgruppe: { type: 'personer', personer: ['a', 'b'] } })], [rad({ malgruppe: { type: 'personer', personer: ['a', 'c'] } })], g())).toEqual(['Gjelder er endret.'])
    // Opprettet eller slettet: det sier hendelsen selv.
    expect(endringslinjer([], A, g())).toEqual([])
    expect(endringslinjer(A, [], g())).toEqual([])
  })

  it('sier hva som skjedde med forekomstene, delene og eierskapet', () => {
    const forekomster = [rad({ unntak: [unntak('2027-01-11', 'slettet'), unntak('2027-01-18', 'endret', { ny_dato: '2027-01-19', tittel: 'Fagmøte i auditoriet' }), unntak('2027-02-01', 'utlost')] }), rad({ id: 'x', regel: null, opprinnelig: '2027-02-01', start: '2027-02-02' })]
    expect(endringslinjer(A, forekomster, g())).toEqual([
      'Forekomsten 11. jan. er slettet.',
      'Forekomsten 18. jan. er endret for seg (Tittel: «Fagmøte» → «Fagmøte i auditoriet», Når: 18. jan. → 19. jan.).',
      'Forekomsten 1. feb. står for seg selv, 2. feb.',
    ])
    expect(endringslinjer(forekomster, A, g())).toEqual(['Forekomsten 11. jan. følger serien igjen.', 'Forekomsten 18. jan. følger serien igjen.', 'Forekomsten 2. feb., som sto for seg selv, er fjernet.'])
    // «Denne og alle fremtidige»: delen før får en siste dag, og den nye delen sier hva som er nytt fra datoen.
    const delt = [rad({ slutt: '2027-02-28' }), rad({ id: 's2', gyldig_fra: '2027-03-01', tittel: 'Fagråd' })]
    expect(endringslinjer(A, delt, g())).toEqual(['Fra 1. mars: Tittel: «Fagmøte» → «Fagråd».'])
    expect(endringslinjer(delt, A, g())).toEqual(['Serien har ikke lenger en siste dag.', 'Delen fra 1. mars er fjernet.'])
    expect(endringslinjer(A, [rad({ slutt: '2027-02-28' })], g())).toEqual(['Siste dag er 28. feb.'])
    // En overføring fra en dato: delen etter har en ny eier.
    expect(endringslinjer(A, [rad({ slutt: '2027-02-28' }), rad({ id: 's2', gyldig_fra: '2027-03-01', eier: { id: ADA.id } })], g())).toEqual(['Fra 1. mars: ny eier.'])
    expect(endringslinjer(A, [rad({ eier: { id: ADA.id } })], g())).toEqual(['Eierskapet er overført.'])
  })

  it('nevner høyst et fast antall forekomster, også for en serie uten slutt', () => {
    const mange = [rad({ unntak: Array.from({ length: MAKS_FOREKOMSTER + 3 }, (_, i) => unntak(addDays(START, 7 * (i + 1)), 'slettet')) })]
    const linjer = endringslinjer(A, mange, g())
    expect(linjer).toHaveLength(MAKS_FOREKOMSTER + 1)
    expect(linjer[linjer.length - 1]).toBe('3 forekomster til er endret.')
  })

  it('sier hvem og hva, med «deg» for den innloggede, og om en angring angret eller gjorde om', () => {
    const l = [
      foring('00:00', [], A),
      foring('10:00', A, B, { aktor: ADA }),
      foring('20:00', B, A, { handling: 'angret' }),
      foring('30:00', A, B, { handling: 'angret' }),
      foring('40:00', B, A, { handling: 'angret' }),
      foring('50:00', A, [rad({ unntak: [unntak('2027-01-11', 'slettet')] })], { handling: 'slettet', omfang: 'bare_denne' }),
      foring('51:00', [rad({ unntak: [unntak('2027-01-11', 'slettet')] })], A, { handling: 'gjenopprettet', omfang: 'bare_denne', aktor: ADA }),
      foring('52:00', A, B, { handling: 'gjenopprettet', gjenoppretting: { versjon: 2, omfang: 'hele' }, aktor: null }),
      foring('53:00', B, [], { handling: 'slettet' }),
    ]
    const versjoner = aktivitetsversjoner(l)
    const h = aktivitetshendelser(versjoner)
    expect(h.map((x) => handlingstekst(hendelsesverb(x, versjoner), x.etter.rad, g())).reverse()).toEqual([
      'Opprettet av deg',
      'Endret av Ada Admin',
      'Angret av deg',
      'Gjort om av deg',
      'Angret av deg',
      'Endret av deg',
      'Satt tilbake i serien av Ada Admin',
      'Gjenopprettet av en slettet konto',
      'Slettet av deg',
    ])
    expect(hendelsestid(h[0]!, g())).toBe('8. jan. 2027, 09:53')
    // En angring som ikke snudde føringen rett før, kan loggen ikke si mer om.
    const uklar = aktivitetsversjoner([foring('00:00', A, B), foring('10:00', B, C), foring('20:00', C, A, { handling: 'angret' })])
    expect(handlingstekst(hendelsesverb(aktivitetshendelser(uklar)[0]!, uklar), uklar[0]!.rad, g({ meg: null }))).toBe('Angret eller gjort om av Kari Prøvesen')
  })
})

describe('tekstene i forhåndsvisningen', () => {
  const mandager = (n: number, fra = 1) => Array.from({ length: n }, (_, i) => `2027-02-${String(fra + 7 * i).padStart(2, '0')}`)

  it('gir valgene i rekkefølge: hele aktiviteten, så forekomstene, de kommende først og høyst et fast antall', () => {
    const naa = [rad({ tittel: 'Fagråd', unntak: [unntak('2027-01-04', 'slettet'), ...mandager(4).map((d) => unntak(d, 'slettet')), unntak('2027-03-01', 'slettet'), unntak('2027-03-08', 'slettet')] })]
    const m = aktivitetsgjenoppretting(A, naa)
    const { valg, flere } = gjenopprettingsvalg(m, '2027-01-08')
    expect(valg.map((v) => (v.slag === 'hele' ? 'hele' : v.forekomst.dato))).toEqual(['hele', '2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22', '2027-03-01'])
    expect(flere).toBe(2)
    expect(valg.map((v) => valgtekst(v, m, g())).slice(0, 2)).toEqual(['Hele aktiviteten, slik den var', 'Bare forekomsten 1. feb. (følger serien igjen)'])
    expect(gjenopprettingstittel(valg[0]!, m)).toBe('Gjenopprett aktiviteten?')
    expect(gjenopprettingstittel(valg[1]!, m)).toBe('Gjenopprett forekomsten?')
    expect(gjenopprettingsmelding(valg[0]!, 'Fagmøte', g())).toBe('Fagmøte er gjenopprettet.')
    expect(gjenopprettingsmelding(valg[1]!, 'Fagmøte', g())).toBe('Fagmøte 1. feb. er gjenopprettet.')
  })

  it('sier hva som endres for hele aktiviteten og for én forekomst', () => {
    const flyttet = unntak('2027-01-18', 'endret', { ny_dato: '2027-01-19', fra: 600, til: 660 })
    const da = [rad({ unntak: [flyttet, unntak('2027-01-25', 'slettet')] })]
    const naa = [rad({ tittel: 'Fagråd' })]
    const m = aktivitetsgjenoppretting(da, naa)
    const { valg } = gjenopprettingsvalg(m, '2027-01-08')
    expect(gjenopprettingslinjer(valg[0]!, da, naa, g())).toEqual([
      'Tittel: «Fagråd» → «Fagmøte».',
      'Forekomsten 18. jan. er endret for seg (Når: 18. jan. → 19. jan., Klokkeslett: 09:00–10:00 → 10:00–11:00).',
      'Forekomsten 25. jan. er slettet.',
    ])
    // Forekomsten som var endret for seg, får hele innholdet den hadde, sammenlignet med slik den står i serien nå.
    expect(gjenopprettingslinjer(valg[1]!, da, naa, g())).toEqual(['Forekomsten 18. jan.: følger serien → endret for seg.', 'Tittel: «Fagråd» → «Fagmøte».', 'Når: 18. jan. → 19. jan.', 'Klokkeslett: 09:00–10:00 → 10:00–11:00.'])
    expect(valgtekst(valg[1]!, m, g())).toBe('Bare forekomsten 18. jan. (endres for seg, som den var)')
    expect(valgtekst(valg[2]!, m, g())).toBe('Bare forekomsten 25. jan. (slettes, som den var)')
  })

  it('viser konsekvensene for en slettet aktivitet og for statusen aktiviteten gir', () => {
    const medStatus = [rad({ malgruppe: { type: 'alle', status: 'mote' } })]
    const hele = { slag: 'hele' as const }
    const m = aktivitetsgjenoppretting(medStatus, [])
    expect(gjenopprettingstittel(hele, m)).toBe('Gjenopprett den slettede aktiviteten?')
    expect(valgtekst(hele, m, g())).toBe('Hele aktiviteten, slik den sto da den ble slettet')
    expect(konsekvenslinjer(hele, medStatus, [], g())).toEqual([
      'Aktiviteten vises igjen for dem den gjaldt, med den samme eieren.',
      'De aktiviteten gjelder, får igjen statusen Møte de dagene den varer. En egen status, og «Slå av for meg», står som de er.',
    ])
    // Statusen er tatt bort eller byttet siden: begge deler står.
    expect(konsekvenslinjer(hele, A, medStatus, g())).toEqual(['Statusen Møte, som aktiviteten gir nå, tas bort der den kom fra aktiviteten.'])
    expect(konsekvenslinjer(hele, [rad({ malgruppe: { type: 'alle', status: 'kurs' } })], medStatus, g())).toHaveLength(2)
    expect(konsekvenslinjer(hele, A, B, g())).toEqual([])
    const forekomst = { slag: 'forekomst' as const, forekomst: { serie: 's1', dato: '2027-01-11', da: 'folger' as const, naa: 'slettet' as const } }
    expect(konsekvenslinjer(forekomst, medStatus, medStatus, g())).toEqual(['Statusen aktiviteten gir, følger forekomsten. En egen status, og «Slå av for meg», står som de er.'])
    expect(konsekvenslinjer(forekomst, A, A, g())).toEqual([])
    expect(EIERSKAP_ENDRET).toContain('endrer aldri eierskapet')
  })
})
