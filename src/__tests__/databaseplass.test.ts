/**
 * Overvåkingen av plassen i databasen (#1286, docs/db-maling.md, «Plassen og
 * varslene»): når systemarkitektene varsles, hva varselet sier, hvor ofte det
 * gjentas, og at det når bjella deres og ingen andres.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Maling, Periode } from '../drift/dbmaling'
import {
  delvekst,
  DISK,
  driftsvarsler,
  FORDELING_SQL,
  KVOTE_MB,
  nyeVarsler,
  plassrapport,
  trend,
  trengerFordeling,
  varselSql,
  vekstPerFagside,
  type Plassfordeling,
} from '../drift/databaseplass'
import { driftstekst, erValgt, kategorierIGrupper, lesUleste, lesVarselliste } from '../varsler/modell'
import { feilFra, nyDatabase, opprettBruker, som } from './hjelp/testdatabase'

const DOGN = 86_400_000
const NAA = Date.parse('2027-02-01T12:00:00.000Z')

const fordeling = (over: Partial<Plassfordeling> = {}): Plassfordeling => ({
  skjema: { public: 90, kuratering: 40, legemiddeldata: 49, bivirkninger: 8 },
  tabeller: { 'public.innholdselementer': 27 },
  fagsider: 150,
  kurateringer: 800,
  arkivert: 780,
  filomradeMB: 60,
  ...over,
})

/** En måling `dogn` døgn (og ev. timer) før nå. */
const maling = (dogn: number, databaseMB: number, over: Partial<Maling> = {}): Maling => ({
  versjon: 1,
  tid: new Date(NAA - dogn * DOGN).toISOString(),
  oppstart: '2026-11-05T09:38:00.000Z',
  kapasitet: { beregning: 'nano', minneMB: 453 },
  sistMigrering: null,
  databaseMB,
  minne: { ledigMB: 100, swapBruktMB: 500 },
  teller: { swapInnSider: 0, swapUtSider: 0, storeSidefeil: 0, diskOperasjoner: 0, diskMB: 0, tempMB: 0, tempFiler: 0 },
  statistikkFra: null,
  funksjoner: {},
  trafikk: { fra: '', til: '', kall: 0, feil5xx: 0, automatisert: 0, tidsavbrudd: 0, rpc: {} },
  ...over,
})

/** Én måling i døgnet de siste `dogn` døgnene, med `mb(døgn siden start)`. */
const serie = (dogn: number, mb: (dag: number) => number) => Array.from({ length: dogn + 1 }, (_, i) => maling(dogn - i, mb(i)))
const nokler = (malinger: Maling[], perioder: Periode[] = []) => driftsvarsler(malinger, perioder).map((v) => v.nokkel)
const periode = (timerSiden: number, iops: number) => ({ fra: new Date(NAA - timerSiden * 3600_000).toISOString(), timer: 3, iops }) as Periode

describe('når systemarkitektene varsles', () => {
  it('varsler fra 400 MB og tydeligere fra 450 MB, med bare det høyeste nivået', () => {
    expect(KVOTE_MB).toBe(500)
    expect(nokler(serie(3, () => 399.9))).toEqual([])
    expect(nokler(serie(3, () => 400))).toEqual(['plass-400'])
    const [v] = driftsvarsler(serie(3, () => 450), [])
    expect(v).toMatchObject({ nokkel: 'plass-450', alvorlig: true })
    expect(v!.tekst).toMatch(/^Databasen er snart full: 450 av 500 MB\..*Noe må ryddes eller flyttes nå/)
  })

  it('lar en kort topp passere: begge de to siste målingene må være over', () => {
    const rolig = serie(3, () => 300)
    expect(nokler([...rolig, maling(-0.125, 460)])).toEqual([])
    expect(nokler([...rolig, maling(-0.125, 460), maling(-0.25, 455)])).toEqual(['plass-450'])
  })

  it('sier når grensen nås, og hva som har vokst mest', () => {
    const malinger = serie(20, (d) => 400 + d)
    malinger[0]!.plass = fordeling()
    malinger.at(-1)!.plass = fordeling({ skjema: { public: 92, kuratering: 58, legemiddeldata: 49, bivirkninger: 8 } })
    // Den laveste av de to siste er 419 MB; det er 420 nå og 1 MB i døgnet, så 80 døgn igjen.
    expect(driftsvarsler(malinger, [])[0]!.tekst).toBe(
      'Databasen nærmer seg grensen: 419 av 500 MB. Med veksten nå nås grensen om rundt 3 måneder. Mest har kurateringene vokst (18 MB siste 20 døgn).',
    )
  })

  it('varsler om uvanlig vekst på en uke, men ikke om topper midt på dagen eller om et fall', () => {
    expect(nokler(serie(20, (d) => 300 + d))).toEqual([])
    expect(nokler(serie(20, (d) => 200 + d * 5))).toEqual(['plass-vekst'])
    expect(nokler(serie(20, (d) => 390 - d * 5))).toEqual([])
    const medTopper = serie(20, () => 300).flatMap((m) => [m, { ...m, tid: new Date(Date.parse(m.tid) + 3600_000).toISOString(), databaseMB: 380 }])
    expect(nokler(medTopper)).toEqual([])
    // En topp i døgnets første måling, før nattens opprydding (UTC-døgnet har ingen lavere måling ennå).
    const hverTredjeTime = Array.from({ length: 80 }, (_, i) => maling(10 - i / 8, 310))
    const midnatt = (Date.parse('2027-02-01T00:50:00.000Z') - NAA) / DOGN
    const tilMidnatt = [...hverTredjeTime.filter((m) => m.tid < '2027-02-01T00:50'), maling(-midnatt, 340)]
    expect(nokler(tilMidnatt)).toEqual([])
    // Står det høyt et helt døgn, er det vekst.
    expect(nokler([...tilMidnatt, ...Array.from({ length: 8 }, (_, i) => maling(-midnatt - (i + 1) / 8, 340))])).toEqual(['plass-vekst'])
  })

  it('sier at grensen er passert når den er det, også når databasen fortsatt vokser', () => {
    const [v] = driftsvarsler(serie(6, () => 550), [])
    expect(v).toMatchObject({ nokkel: 'plass-450', tekst: 'Databasen er over grensen: 550 av 500 MB. Noe må ryddes eller flyttes nå, ellers kan Supabase stenge appen.' })
    const vokser = serie(20, (d) => 490 + d)
    expect(driftsvarsler(vokser, []).map((x) => x.tekst).join()).not.toContain('nås')
    vokser.at(-1)!.plass = fordeling()
    expect(plassrapport(vokser).join('\n')).toContain('Grensen er passert.')
  })

  it('varsler når disken er over det maskinen tåler gjennom et døgn, ikke ved en topp eller for få målinger', () => {
    const malinger = serie(1, () => 300)
    const dognet = (iops: (i: number) => number) => Array.from({ length: 8 }, (_, i) => periode(24 - i * 3, iops(i)))
    expect(nokler(malinger, dognet(() => DISK.iops + 1))).toEqual(['disk'])
    expect(nokler(malinger, dognet((i) => (i === 0 ? 900 : 130)))).toEqual([])
    expect(nokler(malinger, dognet(() => 900).slice(-2))).toEqual([])
  })

  it('gjentar ikke et varsel før fristen, men sender det høyere nivået med en gang', () => {
    const v = driftsvarsler(serie(3, () => 410), [])
    const sendt = (dogn: number, ...varslet: string[]) => [maling(dogn, 410, { varslet })]
    const naa = new Date(NAA)
    expect(nyeVarsler(v, [], naa)).toHaveLength(1)
    expect(nyeVarsler(v, sendt(29, 'plass-400'), naa)).toEqual([])
    expect(nyeVarsler(v, sendt(31, 'plass-400'), naa)).toHaveLength(1)
    expect(nyeVarsler(driftsvarsler(serie(3, () => 455), []), sendt(1, 'plass-400'), naa).map((x) => x.nokkel)).toEqual(['plass-450'])
  })
})

describe('veksten', () => {
  it('regnes fra det laveste etter en opprydding, og sier ingenting før det har gått en uke', () => {
    const etterFall = serie(20, (d) => (d < 10 ? 500 : 250 + (d - 10)))
    expect(trend(etterFall, NAA)!.mbPerManed).toBeCloseTo(30)
    expect(trend(etterFall, NAA)!.dognTilKvoten).toBeCloseTo(240)
    expect(trend(serie(3, (d) => 300 + d), NAA)).toBeNull()
    expect(trend(serie(20, (d) => 300 - d), NAA)).toMatchObject({ dognTilKvoten: null })
    expect(trend([], NAA)).toBeNull()
  })

  it('regnes per del, og per ny fagside når det er nok av dem', () => {
    const fra = fordeling()
    const til = fordeling({ skjema: { public: 95, kuratering: 41, bivirkninger: 8, personal: 3 }, fagsider: 160, kurateringer: 830 })
    expect(delvekst(fra, til).map((d) => [d.skjema, d.endring])).toEqual([['public', 5], ['personal', 3], ['kuratering', 1], ['bivirkninger', 0], ['legemiddeldata', -49]])
    expect(vekstPerFagside(fra, til)).toEqual({ mb: 0.6, fagsider: 10, kurateringer: 30 })
    expect(vekstPerFagside(fra, fordeling({ fagsider: 152 }))).toBeNull()
  })

  it('tar fordelingen én gang i døgnet, også når jobben starter litt tidligere enn i går', () => {
    const naa = new Date(NAA)
    expect(trengerFordeling([maling(0.1, 300)], naa)).toBe(true)
    expect(trengerFordeling([maling(0.5, 300, { plass: fordeling() }), maling(0.1, 300)], naa)).toBe(false)
    expect(trengerFordeling([maling(0.95, 300, { plass: fordeling() })], naa)).toBe(true)
  })

  it('står i rapporten med delene, kvoten og filområdet', () => {
    expect(plassrapport(serie(3, () => 300))).toEqual([])
    const malinger = serie(20, () => 300)
    malinger[0]!.plass = fordeling()
    malinger.at(-1)!.plass = fordeling({ skjema: { public: 96, kuratering: 40 }, tabeller: { 'public.innholdselementer': 30 }, fagsider: 160 })
    const tekst = plassrapport(malinger).join('\n')
    expect(tekst).toContain('300,0 av 500 MB (60 %)')
    expect(tekst).toContain('160 publiserte fagsider')
    expect(tekst).toContain('60,0 av 1000 MB')
    expect(tekst).toContain('| public | 96,0 | +6,0 |')
    expect(tekst).toContain('public.innholdselementer (+3,0 MB)')
  })
})

describe('i databasen', () => {
  let db: PGlite
  let arkitekt: string
  let annen: string

  beforeAll(async () => {
    db = await nyDatabase()
    arkitekt = await opprettBruker(db, { brukernavn: 'arkitekt', fornavn: 'Ada', etternavn: 'Admin', rolle: 'admin', systemarkitekt: true })
    annen = await opprettBruker(db, { brukernavn: 'annen', fornavn: 'Bo', etternavn: 'Bruker', rolle: 'admin' })
  }, 60_000)

  const kall = async (bruker: string, tekst: string) =>
    Object.values((await som(db, bruker, async (tx) => (await tx.query<Record<string, unknown>>(tekst)).rows))[0]!)[0]
  const drift = async (bruker: string) => lesVarselliste(await kall(bruker, 'select public.mine_varsler()')).varsler.filter((v) => v.kategori === 'drift')

  it('leser fordelingen skrivebeskyttet', async () => {
    const [p] = await db.transaction(async (tx) => {
      await tx.exec('set transaction read only')
      return (await tx.query<Plassfordeling>(FORDELING_SQL)).rows
    })
    expect(p).toMatchObject({ fagsider: expect.any(Number), kurateringer: 0, arkivert: 0, filomradeMB: 0 })
    expect(Number(p!.skjema.public)).toBeGreaterThan(0)
    // Desimaler, ikke hele MB: ellers forsvinner de små tabellene i avrundingen.
    expect(Object.values(p!.skjema).some((mb) => !Number.isInteger(mb))).toBe(true)
  })

  it('varsler bare systemarkitektene, og et nytt varsel om det samme erstatter det uleste', async () => {
    await db.query(varselSql({ nokkel: 'plass-400', tekst: "Databasen bruker 401 av 500 MB. 'Test'" }))
    await db.query(varselSql({ nokkel: 'plass-400', tekst: 'Databasen bruker 410 av 500 MB.' }))
    await db.query(varselSql({ nokkel: 'disk', tekst: 'Disken er hardt belastet.' }))
    expect(await drift(annen)).toEqual([])
    const varsler = await drift(arkitekt)
    expect(varsler.map(driftstekst).sort()).toEqual(['Databasen bruker 410 av 500 MB.', 'Disken er hardt belastet.'])
    expect(varsler.every((v) => v.hendelser.length === 1)).toBe(true)
    expect(lesUleste(await kall(arkitekt, 'select public.uleste_varsler()')).drift).toBe(2)
  })

  it('når ikke funksjonen fra appen eller tjenesterollen, og avviser andre nøkler', async () => {
    const sql = varselSql({ nokkel: 'disk', tekst: 'x' })
    expect((await feilFra(() => som(db, arkitekt, (tx) => tx.query(sql))))?.code).toBe('42501')
    for (const rolle of ['service_role', 'anon']) {
      const feil = await feilFra(() =>
        db.transaction(async (tx) => {
          await tx.exec(`set local role ${rolle}`)
          await tx.query(sql)
        }),
      )
      expect(feil?.code).toBe('42501')
    }
    expect((await feilFra(() => db.query(varselSql({ nokkel: 'Ugyldig nøkkel', tekst: 'x' }))))?.code).toBe('22023')
  })
})

it('kan ikke slås av, og står ikke blant valgene', () => {
  expect(erValgt('drift', { drift: false })).toBe(true)
  expect(kategorierIGrupper().flatMap((g) => g.kategorier)).not.toContain('drift')
})
