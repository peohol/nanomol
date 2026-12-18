/**
 * Grupperingen og versjonene i endringshistorikken (#957 §2, docs/personal.md
 * §8.7): ren beregning i `@delt/personal/historikk` av rader slik databasen
 * gir dem. Fasiten er satt opp for hånd fra bestillingen: endringer av den
 * samme registreringen av den samme personen er én hendelse til det har gått
 * to minutter uten nye endringer; en annen person avslutter den; publiseringer,
 * gjenopprettinger og vakter som går mellom medarbeidere, står alltid for seg;
 * og en hendelse som ender der den begynte, er ikke en del av den vanlige
 * historikken. Gjenopprettingen mot databasen er prøvd i
 * endringshistorikk.db.test.ts.
 */
import {
  GRUPPERINGSTID_MS,
  aktuelleOmfang,
  bareEnkeltdager,
  erEldste,
  gjenoppretting,
  gjenopprettingsomfang,
  hendelser,
  lesHistorikk,
  oversikt,
  oversiktsstatuser,
  samletHistorikk,
  sporFor,
  sporene,
  type Celletilstand,
  type Historikkdata,
  type Loggrad,
  type Registreringsdata,
} from '@delt/personal/historikk'
import { describe, expect, it } from 'vitest'

const M = 'medarbeider-1'
const N = 'medarbeider-2'
const DAG = '2027-01-11'
const kl = (tid: string, dag = '2027-01-08') => `${dag}T${tid}+00:00`

let lopenummer = 0
const rad = (tid: string, foer: Celletilstand | undefined, etter: Celletilstand | undefined, ekstra: Partial<Loggrad> = {}): Loggrad => ({
  id: ++lopenummer,
  medarbeider: M,
  dato: DAG,
  kl: kl(tid),
  aktor: 0,
  ...(foer ? { foer } : {}),
  ...(etter ? { etter } : {}),
  ...ekstra,
})
const s = (status: string, merknad?: string): Celletilstand => ({ status, ...(merknad ? { merknad } : {}) })

/** Historikken for medarbeideren på dagen, av radene: cellen nå er den siste radens `etter`. */
function historikk(rader: Loggrad[], ekstra: Partial<Registreringsdata> = {}) {
  const egne = rader.filter((r) => r.medarbeider === M)
  const naa = new Map<string, Celletilstand | undefined>()
  for (const r of egne) naa.set(r.dato, r.etter)
  const data: Registreringsdata = {
    medarbeider: M,
    fra: '2026-12-01',
    til: '2027-02-28',
    rader,
    aktorer: [{ navn: 'Kari Planlegger', rolle: 'planner' }, { navn: 'Ola Administrator', rolle: 'localAdmin' }],
    serier: [],
    publiseringer: [],
    gjenopprettinger: [],
    celler: [...naa].flatMap(([dato, c]) => (c ? [{ dato, ...c }] : [])),
    ...ekstra,
  }
  const h = lesHistorikk(data, { fridag: () => false })
  const versjoner = h.versjoner(DAG)
  return { h, data, versjoner, hendelser: hendelser(versjoner) }
}
const kort = (r: { status: string; dager: { merknad?: string }[] } | null) => (r ? `${r.status}${r.dager[0]?.merknad ? ` [${r.dager[0].merknad}]` : ''}` : 'ingen')

describe('grupperingen av endringer (#957 §2)', () => {
  it('slår eksempelet fra bestillingen sammen til én endring: ingen registrering → Avspasering med merknad', () => {
    // 09.12.01 → Borte, 09.12.04 → Ferie, 09.12.08 → Avspasering, 09.12.15 merknaden.
    const { hendelser: h, versjoner } = historikk([
      rad('09:12:01', undefined, s('borte')),
      rad('09:12:04', s('borte'), s('ferie')),
      rad('09:12:08', s('ferie'), s('avspasering')),
      rad('09:12:15', s('avspasering'), s('avspasering', 'Fra kl. 12')),
    ])
    expect(versjoner).toHaveLength(5)
    expect(h).toHaveLength(1)
    expect([kort(h[0]!.foer.registrering), kort(h[0]!.etter.registrering)]).toEqual(['ingen', 'avspasering [Fra kl. 12]'])
    expect(h[0]!.uendret).toBe(false)
    // Mellomstegene finnes, eldst først, når hendelsen utvides.
    expect(h[0]!.ledd.map((v) => kort(v.registrering))).toEqual(['borte', 'ferie', 'avspasering', 'avspasering [Fra kl. 12]'])
    expect(h[0]!.ledd.map((v) => v.handling!.kl)).toEqual(['09:12:01', '09:12:04', '09:12:08', '09:12:15'].map((t) => kl(t)))
  })

  it('holder hendelsen åpen til det har gått to minutter uten nye endringer, og ikke lenger', () => {
    expect(GRUPPERINGSTID_MS).toBe(120_000)
    // Hver endring kommer innen to minutter etter den forrige: én hendelse, selv om den varer over tre minutter.
    const kjede = historikk([rad('09:00:00', undefined, s('borte')), rad('09:01:59', s('borte'), s('ferie')), rad('09:03:58', s('ferie'), s('avspasering'))])
    expect(kjede.hendelser.map((x) => x.ledd.length)).toEqual([3])
    // Nøyaktig to minutter uten endringer avslutter hendelsen.
    const delt = historikk([rad('09:00:00', undefined, s('borte')), rad('09:01:59', s('borte'), s('ferie')), rad('09:03:59', s('ferie'), s('avspasering'))])
    expect(delt.hendelser.map((x) => x.ledd.length)).toEqual([1, 2])
    expect(delt.hendelser.map((x) => [kort(x.foer.registrering), kort(x.etter.registrering)])).toEqual([
      ['ferie', 'avspasering'],
      ['ingen', 'ferie'],
    ])
  })

  it('avslutter hendelsen med en gang en annen person endrer registreringen', () => {
    const { hendelser: h } = historikk([
      rad('09:12:01', undefined, s('borte')),
      rad('09:12:04', s('borte'), s('ferie'), { aktor: 1 }),
      rad('09:12:08', s('ferie'), s('avspasering')),
    ])
    expect(h.map((x) => [x.etter.handling!.aktor, x.ledd.length, kort(x.foer.registrering), kort(x.etter.registrering)])).toEqual([
      [0, 1, 'ferie', 'avspasering'],
      [1, 1, 'borte', 'ferie'],
      [0, 1, 'ingen', 'borte'],
    ])
  })

  it('merker en hendelse som ender der den begynte, så den ikke vises i den vanlige historikken', () => {
    const { hendelser: h } = historikk([
      rad('08:00:00', undefined, s('hjemmekontor')),
      rad('09:12:01', s('hjemmekontor'), s('ferie')),
      rad('09:12:30', s('ferie'), s('hjemmekontor')),
    ])
    expect(h.map((x) => [x.uendret, x.ledd.length])).toEqual([
      [true, 2],
      [false, 1],
    ])
    // Mellomstegene er der fortsatt.
    expect(h[0]!.ledd.map((v) => kort(v.registrering))).toEqual(['ferie', 'hjemmekontor'])
  })

  it('lar publiseringer, tilbaketrekkinger og gjenopprettinger stå for seg, også innen to minutter av den samme personen', () => {
    const rader = [
      rad('09:00:00', undefined, s('vakt1')),
      rad('09:00:20', s('vakt1'), s('vakt1', 'Bytte avtalt')),
      rad('09:00:40', s('vakt1', 'Bytte avtalt'), undefined),
      rad('09:01:00', undefined, s('vakt1', 'Bytte avtalt')),
      rad('09:01:20', s('vakt1', 'Bytte avtalt'), s('vakt1')),
    ]
    const { hendelser: h } = historikk(rader, {
      publiseringer: [{ kl: kl('09:00:20'), trukket: kl('09:00:40') }],
      gjenopprettinger: [{ medarbeider: M, kl: kl('09:01:00'), omfang: 'dag', fra: DAG, til: DAG, tilstand: kl('09:00:20') }],
    })
    expect(h.map((x) => [x.etter.handling!.art, x.ledd.length])).toEqual([
      ['manuell', 1],
      ['gjenoppretting', 1],
      ['tilbaketrekking', 1],
      ['publisering', 1],
      ['manuell', 1],
    ])
    expect(h[1]!.etter.handling!.gjenoppretting).toMatchObject({ omfang: 'dag', tilstand: kl('09:00:20') })
  })

  it('lar en vakt som går til eller fra en annen medarbeider, stå for seg, med motparten', () => {
    const { hendelser: h } = historikk([
      rad('09:00:00', undefined, s('vakt1')),
      // Vakten går til N i den samme handlingen.
      rad('09:00:30', s('vakt1'), undefined),
      rad('09:00:30', undefined, s('vakt1'), { medarbeider: N }),
      rad('09:01:00', undefined, s('hjemmekontor')),
    ])
    expect(h.map((x) => [x.ledd.length, x.etter.handling!.motpart ?? null])).toEqual([
      [1, null],
      [1, { retning: 'til', medarbeidere: [N] }],
      [1, null],
    ])
  })

  it('skiller automatiske følgeendringer fra det en person gjorde, og knytter dem til handlingen de kom i', () => {
    const { hendelser: h, versjoner } = historikk([
      // Statusen fra en felles aktivitet: ingen person, opphavet er aktiviteten.
      rad('09:00:00', undefined, s('mote', 'Fagmøte'), { opphav: 'aktivitet' }),
      // En person endrer dagen; i den samme handlingen skriver gjentakelsen en annen dag.
      rad('09:30:00', s('mote', 'Fagmøte'), s('ferie')),
      rad('09:30:00', undefined, s('hjemmekontor'), { dato: '2027-01-18', opphav: 'gjentakelse' }),
    ])
    expect(h.map((x) => [x.etter.handling!.art, x.etter.handling!.opphav ?? null, x.etter.handling!.aktor ?? null])).toEqual([
      ['manuell', null, 0],
      ['automatisk', 'aktivitet', null],
    ])
    expect(versjoner.at(-2)!.registrering).toMatchObject({ status: 'mote', aktivitet: true })
  })
})

describe('den samlede oversikten (#957 §4)', () => {
  const data = (rader: Loggrad[], ekstra: Partial<Registreringsdata> = {}) => ({ rader, aktorer: [{}, {}], serier: [], publiseringer: [], gjenopprettinger: [], ...ekstra })

  it('gir én hendelse per medarbeider og handling, slått sammen etter den samme regelen, med nettoendringen per dag', () => {
    const o = oversikt(
      data([
        // M: en uke lagt inn i én handling, og onsdagen endret 30 sekunder senere av den samme personen.
        ...['2027-01-11', '2027-01-12', '2027-01-13'].map((dato) => rad('09:00:00', undefined, s('ferie'), { dato })),
        rad('09:00:30', s('ferie'), s('ferie', 'Halv dag'), { dato: '2027-01-13' }),
        // N: lagt inn og fjernet igjen innen to minutter: ingenting å vise.
        rad('09:05:00', undefined, s('hjemmekontor'), { medarbeider: N }),
        rad('09:05:40', s('hjemmekontor'), undefined, { medarbeider: N }),
        // M en annen uke, samtidig som det første: en egen hendelse (datoene henger ikke sammen).
        rad('09:00:50', undefined, s('avspasering'), { dato: '2027-02-10' }),
        // M senere: en dag fjernet, og en dag endret av en annen person.
        rad('11:00:00', s('ferie'), undefined, { dato: '2027-01-11' }),
        rad('11:00:10', s('ferie'), s('borte'), { dato: '2027-01-12', aktor: 1 }),
      ]),
    )
    expect(o.map((x) => [x.medarbeider, x.hva, x.handlinger, x.aktor, x.dager.map((d) => `${d.dato} ${d.foer?.status ?? '–'}→${d.etter?.status ?? '–'}${d.etter?.merknad ? ` [${d.etter.merknad}]` : ''}`)])).toEqual([
      [M, 'endret', 1, 1, ['2027-01-12 ferie→borte']],
      [M, 'slettet', 1, 0, ['2027-01-11 ferie→–']],
      [M, 'opprettet', 1, 0, ['2027-02-10 –→avspasering']],
      [M, 'opprettet', 2, 0, ['2027-01-11 –→ferie', '2027-01-12 –→ferie', '2027-01-13 –→ferie [Halv dag]']],
    ])
    // Tidspunktene: den siste handlingen og den første i hendelsen.
    expect([o[3]!.forsteKl, o[3]!.kl]).toEqual([kl('09:00:00'), kl('09:00:30')])
    expect(oversiktsstatuser(o[0]!)).toEqual(['ferie', 'borte'])
  })

  it('merker gjenopprettinger, publiseringer og automatiske endringer, og slår dem ikke sammen med annet', () => {
    const o = oversikt(
      data(
        [
          rad('09:00:00', undefined, s('vakt1')),
          rad('09:00:30', s('vakt1'), s('vakt1', 'Publisert')),
          rad('09:01:00', s('vakt1', 'Publisert'), undefined),
          rad('09:01:30', undefined, s('vakt1', 'Publisert')),
          rad('09:02:00', undefined, s('hjemmekontor'), { dato: '2027-01-12', opphav: 'gjentakelse', aktor: undefined }),
        ],
        { publiseringer: [{ kl: kl('09:00:30') }], gjenopprettinger: [{ medarbeider: M, kl: kl('09:01:30'), omfang: 'dag', fra: DAG, til: DAG, tilstand: kl('09:00:30') }] },
      ),
    )
    expect(o.map((x) => [x.art, x.hva, x.opphav ?? null, x.aktor ?? null])).toEqual([
      ['automatisk', 'opprettet', 'gjentakelse', null],
      ['gjenoppretting', 'gjenopprettet', null, 0],
      ['manuell', 'slettet', null, 0],
      ['publisering', 'endret', null, 0],
      ['manuell', 'opprettet', null, 0],
    ])
  })
})

describe('hva som kan gjenopprettes (#957 §5–7 og §11)', () => {
  const UKE = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']
  const I_DAG = '2027-01-04'
  // Ferie hele uka lagt inn i én handling; en time senere er torsdagen og fredagen fjernet.
  const forkortet = () => historikk([...UKE.map((dato) => rad('08:00:00', undefined, s('ferie'), { dato })), ...UKE.slice(3).map((dato) => rad('09:00:00', s('ferie'), undefined, { dato }))])

  it('tilbyr bare omfang som endrer noe: en dag som står som den gjorde, kan ikke gjenopprettes for seg', () => {
    const { h } = forkortet()
    // Mandagen har Ferie nå som da; det er perioden som er forkortet.
    const man = h.versjoner(UKE[0]!)
    expect(man.map((v) => (v.registrering ? `${v.registrering.fra}–${v.registrering.til}` : 'ingen'))).toEqual(['2027-01-11–2027-01-13', '2027-01-11–2027-01-15', 'ingen'])
    expect(gjenopprettingsomfang(man, 1, UKE[0]!, I_DAG)).toEqual(['dag', 'periode'])
    expect(aktuelleOmfang(h, man, 1, UKE[0]!, I_DAG)).toEqual(['periode'])
    // Torsdagen er tom nå: både dagen og hele perioden gir mening.
    const tor = h.versjoner(UKE[3]!)
    expect(aktuelleOmfang(h, tor, 1, UKE[3]!, I_DAG)).toEqual(['dag', 'periode'])
    // Slik det står nå, er aldri noe å gjenopprette.
    expect(aktuelleOmfang(h, man, 0, UKE[0]!, I_DAG)).toEqual([])
  })

  it('gjenoppretter bare dagen fra tilstanden før den eldste endringen som er oppbevart: perioden den hørte til, er ikke kjent', () => {
    // Ferien sto der før den eldste raden; hele uka ble fjernet i én handling.
    const eldst = historikk(UKE.map((dato) => rad('09:00:00', s('ferie'), undefined, { dato })))
    expect(eldst.versjoner.map((v) => [erEldste(v), v.registrering?.dager.length ?? 0])).toEqual([
      [false, 0],
      [true, 5],
    ])
    expect(gjenopprettingsomfang(eldst.versjoner, 1, DAG, I_DAG)).toEqual(['dag'])
    expect(aktuelleOmfang(eldst.h, eldst.versjoner, 1, DAG, I_DAG)).toEqual(['dag'])
    // Den samme uka lagt inn i en handling som er oppbevart: hele perioden kan gjenopprettes.
    const kjent = historikk([...UKE.map((dato) => rad('08:00:00', undefined, s('ferie'), { dato })), ...UKE.map((dato) => rad('09:00:00', s('ferie'), undefined, { dato }))])
    expect(kjent.versjoner.map((v) => erEldste(v))).toEqual([false, false, true])
    expect(aktuelleOmfang(kjent.h, kjent.versjoner, 1, DAG, I_DAG)).toEqual(['dag', 'periode'])
  })

  describe('dager som er endret for seg etter versjonen (#957 §6, kontrollen av #958)', () => {
    const [MAN, TIR, ONS] = UKE as [string, string, string]
    const lagtInn = () => UKE.map((dato) => rad('08:00:00', undefined, s('ferie'), { dato }))
    const forkortet = (tid: string, foer = s('ferie')) => UKE.slice(3).map((dato) => rad(tid, foer, undefined, { dato }))
    /** En annen person gir dagen en merknad. */
    const merket = (tid: string, dato: string, merknad = 'Fra kl. 12') => rad(tid, s('ferie'), s('ferie', merknad), { dato, aktor: 1 })
    /** Dagene med nyere endringer når ferien mandag–fredag uten merknader gjenopprettes som hele perioden (den nyeste slike versjonen, eller den eldste). */
    const nyere = (rader: Loggrad[], eldste = false) => {
      const { h } = historikk(rader)
      const versjoner = h.versjoner(MAN)
      const slik = (v: (typeof versjoner)[number]) => v.registrering?.dager.length === 5 && v.registrering.dager.every((d) => !d.merknad)
      const k = eldste ? versjoner.map(slik).lastIndexOf(true) : versjoner.findIndex(slik)
      const f = gjenoppretting(h, versjoner, k, 'periode', MAN, I_DAG)
      return { nyere: f.nyere, operasjon: f.operasjon }
    }

    it('er nyere endringer også når dagen fortsatt er med i perioden: merknaden kom etter at perioden ble forkortet', () => {
      const f = nyere([...lagtInn(), ...forkortet('09:00:00'), merket('10:00:00', TIR)])
      expect(f.nyere).toEqual([TIR])
      expect(f.operasjon).toMatchObject({ art: 'gjenopprett', nyere: [TIR] })
    })

    it('er nyere endringer uansett rekkefølgen: merknaden kom før perioden ble forkortet', () => {
      expect(nyere([...lagtInn(), merket('09:00:00', TIR), ...forkortet('10:00:00')]).nyere).toEqual([TIR])
    })

    it('samler flere dager som er endret hver for seg', () => {
      const rader = [...lagtInn(), ...forkortet('09:00:00'), merket('10:00:00', TIR), rad('11:00:00', s('ferie'), { status: 'ferie', tid: { start: 480, end: 720 } }, { dato: ONS })]
      expect(nyere(rader).nyere).toEqual([TIR, ONS])
    })

    it('er ikke nyere endringer når hele perioden fikk innholdet i én handling: det er perioden selv som er endret', () => {
      const alle = [MAN, TIR, ONS].map((dato) => merket('10:00:00', dato, 'Hytta'))
      expect(nyere([...lagtInn(), ...forkortet('09:00:00'), ...alle]).nyere).toEqual([])
      // Heller ikke en enkeltdag som hele perioden senere er skrevet over.
      const over = [MAN, TIR, ONS].map((dato) => rad('11:00:00', s('ferie', dato === TIR ? 'Fra kl. 12' : undefined), s('ferie', 'Hytta'), { dato }))
      expect(nyere([...lagtInn(), ...forkortet('09:00:00'), merket('10:00:00', TIR), ...over]).nyere).toEqual([])
    })

    it('er nyere endringer også etter at en gjenoppretting er angret: dagen står igjen slik den ble satt for seg', () => {
      const [TOR, FRE] = UKE.slice(3) as [string, string]
      const forst = [...lagtInn(), ...forkortet('09:00:00'), merket('10:00:00', TIR)]
      // Gjenopprettingen med «Erstatt» tok merknaden og la til torsdag og fredag; angringen satte alt tilbake.
      const erstattet = [rad('11:00:00', s('ferie', 'Fra kl. 12'), s('ferie'), { dato: TIR }), ...[TOR, FRE].map((dato) => rad('11:00:00', undefined, s('ferie'), { dato }))]
      const angret = [rad('12:00:00', s('ferie'), s('ferie', 'Fra kl. 12'), { dato: TIR }), ...forkortet('12:00:00')]
      expect(nyere([...forst, ...erstattet, ...angret], true).nyere).toEqual([TIR])
      // Med «Behold» ble dagen skrevet på nytt med det samme innholdet, av gjenopprettingen og av angringen.
      const skrevet = (tid: string) => rad(tid, s('ferie', 'Fra kl. 12'), s('ferie', 'Fra kl. 12'), { dato: TIR })
      const beholdt = [skrevet('11:00:00'), ...[TOR, FRE].map((dato) => rad('11:00:00', undefined, s('ferie'), { dato })), skrevet('12:00:00'), ...forkortet('12:00:00')]
      expect(nyere([...forst, ...beholdt], true).nyere).toEqual([TIR])
    })

    it('er det som gjenopprettes når enkeltdagene er det eneste som skiller', () => {
      const f = nyere([...lagtInn(), merket('09:00:00', TIR)])
      expect(f.nyere).toEqual([])
      expect(f.operasjon).toMatchObject({ art: 'gjenopprett', dager: UKE.map((dato) => ({ dato })) })
    })

    it('skiller en endring av enkeltdager fra en endring av hele registreringen', () => {
      const r = (dager: { dato: string; merknad?: string }[], til = dager.at(-1)!.dato) => ({ status: 'ferie', fra: dager[0]!.dato, til, dager, unntak: [] })
      const uke = UKE.map((dato) => ({ dato }))
      const medMerknad = uke.map((d) => (d.dato === TIR ? { ...d, merknad: 'Fra kl. 12' } : d))
      // Et annet innhold på én dag, eller en dag tatt ut av perioden (et unntak): enkeltdager.
      expect(bareEnkeltdager(r(uke), r(medMerknad))).toBe(true)
      expect(bareEnkeltdager(r(uke), r(uke.filter((d) => d.dato !== TIR), UKE[4]!))).toBe(true)
      // Alle dagene, en annen slutt, en annen status, ingen forskjell eller ingen registrering: ikke enkeltdager.
      expect(bareEnkeltdager(r(uke), r(uke.map((d) => ({ ...d, merknad: 'Hytta' }))))).toBe(false)
      expect(bareEnkeltdager(r(uke), r(medMerknad.slice(0, 3)))).toBe(false)
      expect(bareEnkeltdager(r(uke), { ...r(medMerknad), status: 'avspasering' })).toBe(false)
      expect(bareEnkeltdager(r(uke), r(uke))).toBe(false)
      expect(bareEnkeltdager(r(uke), null)).toBe(false)
    })
  })
})

describe('flere sider av ett søk som én historikk (#957 §4)', () => {
  it('tar hver rad én gang og samler aktørene, så en hendelse over sidegrensen blir én', () => {
    const felles = { serier: [], publiseringer: [], gjenopprettinger: [] }
    const a = rad('09:00:00', undefined, s('ferie'), { aktor: 1 })
    const b = rad('09:00:30', s('ferie'), s('ferie', 'Halv dag'), { aktor: 0 })
    const c = rad('11:00:00', undefined, s('hjemmekontor'), { medarbeider: N, aktor: 1 })
    // Den nyeste siden først; aktørene står i ulik rekkefølge i de to svarene, og raden b er med i begge.
    const nyest: Historikkdata = { ...felles, rader: [c, b], aktorer: [{ medarbeider: M }, { medarbeider: N, rolle: 'planner' }], gjenopprettinger: [{ medarbeider: M, kl: kl('12:00:00'), omfang: 'dag', fra: DAG, tilstand: kl('09:00:00') }] }
    const eldre: Historikkdata = { ...felles, rader: [b, a].map((r) => ({ ...r, aktor: 1 - r.aktor! })), aktorer: [{ medarbeider: N, rolle: 'planner' }, { medarbeider: M }], gjenopprettinger: [...nyest.gjenopprettinger] }
    // I den eldre siden peker a på aktør 0 (N) og b på aktør 1 (M): de samme personene som i den nyeste.
    const samlet = samletHistorikk([nyest, eldre])
    expect(samlet.aktorer).toEqual([{ medarbeider: M }, { medarbeider: N, rolle: 'planner' }])
    expect(samlet.rader.map((r) => [r.id, r.aktor])).toEqual([
      [c.id, 1],
      [b.id, 0],
      [a.id, 1],
    ])
    expect(samlet.gjenopprettinger).toHaveLength(1)
    // a og b er av to ulike personer: to hendelser. Var b talt to ganger, ville den stått dobbelt.
    expect(oversikt(samlet).map((x) => [x.medarbeider, x.aktor, x.handlinger])).toEqual([
      [N, 1, 1],
      [M, 0, 1],
      [M, 1, 1],
    ])
    expect(samletHistorikk([])).toEqual({ rader: [], aktorer: [], ...felles })
  })
})

describe('sporene med flere registreringer samme dag (#1028)', () => {
  const data = (rader: Loggrad[], celler: Registreringsdata['celler']): Registreringsdata => ({
    medarbeider: M,
    fra: '2026-12-01',
    til: '2027-02-28',
    rader,
    aktorer: [],
    serier: [],
    publiseringer: [],
    gjenopprettinger: [],
    celler,
  })
  const ingen = () => false
  const hjemmeOgMote = (a: string, b: string) => [a, b].sort().join() === ['hjemmekontor', 'mote'].sort().join() || (a === 'mote' && b === 'mote')

  it('har ett spor per dag uten kombinasjoner, også med eldre rader uten ID, og lar dataene stå', () => {
    const rader = [
      rad('09:00:00', undefined, s('hjemmekontor')),
      rad('09:10:00', s('hjemmekontor'), undefined, { oppforing: 'a' }),
      rad('09:10:00', undefined, s('ferie'), { oppforing: 'b' }),
      rad('09:20:00', s('ferie'), s('ferie', 'Hytta'), { oppforing: 'b' }),
    ]
    const d = data(rader, [{ dato: DAG, id: 'b', ...s('ferie', 'Hytta') }])
    expect(sporene(d, ingen).get(DAG)).toHaveLength(1)
    expect(sporFor(d, { dato: DAG, oppforing: 'b' }, ingen)).toBe(d)
  })

  it('følger hver registrering for seg, også en ny ID ved en annen status, og legger en erstatning inn i sporet den tok over', () => {
    const rader = [
      rad('09:00:00', undefined, s('hjemmekontor'), { oppforing: 'h' }),
      rad('09:05:00', undefined, s('mote', 'Rom 1'), { oppforing: 'm' }),
      // Hjemmekontor blir Forskning: registreringen får en ny ID.
      rad('09:10:00', s('hjemmekontor'), s('forskning'), { oppforing: 'f' }),
      rad('09:15:00', s('mote', 'Rom 1'), s('mote', 'Rom 2'), { oppforing: 'm' }),
      // Ferie erstatter begge i én handling.
      rad('09:20:00', s('forskning'), undefined, { oppforing: 'f' }),
      rad('09:20:00', s('mote', 'Rom 2'), undefined, { oppforing: 'm' }),
      rad('09:20:00', undefined, s('ferie'), { oppforing: 'v' }),
    ]
    const d = data(rader, [{ dato: DAG, id: 'v', ...s('ferie') }])
    const spor = sporene(d, hjemmeOgMote).get(DAG)!
    expect(spor.map((x) => [...x.statuser].sort())).toEqual([['ferie', 'forskning', 'hjemmekontor'], ['mote']])
    const ferie = sporFor(d, { dato: DAG, oppforing: 'v' }, hjemmeOgMote)
    expect(ferie.flereSpor).toBe(true)
    expect(ferie.rader.map((r) => r.oppforing)).toEqual(['h', 'f', 'f', 'v'])
    const h = lesHistorikk(ferie, { fridag: () => false })
    expect(h.versjoner(DAG).map((v) => v.registrering?.status ?? 'ingen')).toEqual(['ferie', 'forskning', 'hjemmekontor', 'ingen'])
  })

  it('viser i oversikten hver registrering for seg når en handling ga dagen flere', () => {
    const rader = [rad('10:00:00', undefined, s('hjemmekontor'), { oppforing: 'h' }), rad('10:00:00', undefined, s('mote'), { oppforing: 'm' })]
    const o = oversikt(data(rader, []))
    expect(o).toHaveLength(1)
    expect(o[0]!.dager.map((d) => d.etter?.status).sort()).toEqual(['hjemmekontor', 'mote'])
  })
})
