/**
 * Grunnmuren for ferieplanleggingen (#1041, etappe A #1042, docs/personal.md
 * §6.6, docs/personal-database.md «Ferieplanleggingen»): rettigheten
 * «Ferieansvarlig», oppsettet, ønskene, de foreløpige vurderingene, den
 * samlede bekreftelsen, de godkjente datoene og utløseren som opphever dem;
 * kalenderen (#1044), beskjedene (#1045), oppfølgingssakene, arkivet og
 * omgjøringen (#1046).
 *
 * I Sandkasse (S, `personal` og `personal-ferie` på) er arkitektB lokal
 * administrator og adminB vaktplanansvarlig. vanligB er kollega og, med «Vis
 * som», den syntetiske medarbeideren Alma Berg; systemarkitekt er kollega og,
 * med «Vis som», en annen syntetisk medarbeider som utpekes som
 * ferieansvarlig. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { delefeil, withTimeOffApproval, withVacationPlanning } from '@delt/personal/ferie'
import { validateRules } from '@delt/personal/commands'
import type { RuleSet } from '@delt/personal/types'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { ukefordeler } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag, kalender, migrasjon, nyOppsettversjon, PILOT, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
let alma: string
let ansvarlig: string
let ansvarligNavn: string

const uke = ukefordeler(() => iDag, 1)
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const FERIE = 'select public.personal_ferie($1)'
const VURDER = 'select public.personal_vurder_ferie($1, $2, $3, $4, $5, $6, $7)'
const BEKREFT = 'select public.personal_bekreft_ferie($1, $2, $3)'
const KAN = 'select public.personal_kan($1, $2)'

interface Vurdering {
  id: string
  deler: { fra: string; til: string; vurdering?: 'godkjenn' | 'avvis' }[]
  revisjon: number
  vurdert_som: string | null
}
interface Onske {
  medarbeider: string
  art: 'onske' | 'ferie'
  fra: string
  til: string
  datoer: string[]
  arbeidsdager: number
  merknader: string[]
  vurdering: Vurdering | null
}

const onsker = async (person: Person | string = 'systemarkitekt') => (await p.kall<{ onsker: Onske[] }>(person, FERIE, [p.S])).onsker
const onskeFor = async (medarbeider: string, fra: string) => (await onsker()).find((o) => o.medarbeider === medarbeider && o.fra === fra)

/** Setter dagene til statusen som Alma (vanligB), dag for dag i celleformen. */
async function settDager(datoer: readonly string[], status: string | null, person: Person | string = 'vanligB', medarbeider = alma) {
  const fra = datoer[0]!
  const til = datoer.at(-1)!
  const rader = (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === medarbeider)
  const endringer = datoer.map((dato) => ({ medarbeider, dato, revisjon: rader.find((o) => o.dato === dato)?.revisjon ?? null, status }))
  await p.kall(person, ENDRE, [p.S, JSON.stringify(endringer)])
}

const dager = (fra: string, n: number) => Array.from({ length: n }, (_, i) => addDays(fra, i))
const vurder = (o: Pick<Onske, 'medarbeider' | 'art' | 'fra' | 'til'>, deler: Vurdering['deler'], revisjon: number | null, person: Person | string = 'systemarkitekt') =>
  p.kall<Vurdering | null>(person, VURDER, [p.S, o.medarbeider, o.art, o.fra, o.til, JSON.stringify(deler), revisjon])
const statuser = async (medarbeider: string, fra: string, til: string) =>
  (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === medarbeider).map((o) => `${o.dato} ${o.status}`)
const tabell = <R>(sql: string, parametre: unknown[] = []) => p.db.query<R>(sql, parametre).then((r) => r.rows)

/** Almas ønske fra `fra` i `n` dager, vurdert og bekreftet med beslutningen. Gir vedtakets ID. */
async function behandle(fra: string, n: number, vurdering: 'godkjenn' | 'avvis'): Promise<string> {
  await settDager(dager(fra, n), S_ID.wishOff)
  const o = (await onskeFor(alma, fra))!
  const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering }], null))!
  const svar = await p.kall<{ vedtak: string[] }>('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
  return svar.vedtak[0]!
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.somServer((tx) => tx.exec(migrasjon('personal_ferie_utproving')))
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  alma = id('Alma Berg')
  ansvarligNavn = g.medarbeidere.find((m) => m.syntetisk && m.id !== alma)!.navn
  ansvarlig = id(ansvarligNavn)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, alma])
  await p.kall('systemarkitekt', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('oppsettet', () => {
  it('gir Sandkasse ferieplanleggingen slik ferie.ts beskriver den, og godtas av begge kontrollene', async () => {
    const g = await grunnlag(p, 'arkitektB')
    const regler = g.regelsett.at(-1)! as unknown as RuleSet
    const stillinger = Object.fromEntries(g.kategorier.map((k) => [k.name.toLowerCase(), k.id]))
    const forventet = withVacationPlanning(PILOT, stillinger)
    expect(regler.vacation).toEqual(forventet.vacation)
    expect(regler.staffingLevels).toEqual(forventet.staffingLevels)
    expect(validateRules(regler)).toEqual([])
    const { version: _v, effectiveFrom: _e, ...uten } = regler
    expect((await tabell<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(uten)]))[0]!.f).toEqual([])
  })

  type Regler = Omit<RuleSet, 'version' | 'effectiveFrom'>
  const MED = withVacationPlanning(PILOT)
  const UGYLDIGE: [string, (r: Regler) => void][] = [
    ['en ukjent ønskestatus', (r) => (r.vacation!.wishStatus = 'finnes-ikke')],
    ['en ønskestatus som ikke er et ønske', (r) => (r.vacation!.wishStatus = S_ID.homeOffice)],
    ['ferie som er et ønske', (r) => (r.vacation!.vacationStatus = S_ID.wishOff)],
    ['ferie som bemannes', (r) => (r.vacation!.vacationStatus = S_ID.duty1)],
    ['en tom tekst ved endring', (r) => (r.vacation!.changeNotice = ' ')],
    ['en for lang tekst ved endring', (r) => (r.vacation!.changeNotice = 'x'.repeat(301))],
    ['samme gruppe to ganger', (r) => r.staffingLevels!.groups.push({ ...r.staffingLevels!.groups[0]! })],
    ['en gruppe uten navn', (r) => (r.staffingLevels!.groups[0]!.name = '')],
    ['en gruppe uten stillinger', (r) => (r.staffingLevels!.groups[0]!.categories = [])],
    ['en stilling i to grupper', (r) => (r.staffingLevels!.groups[1]!.categories = ['lis'])],
    ['en terskel som ikke er et heltall', (r) => (r.staffingLevels!.groups[0]!.vulnerableBelow = 2.5)],
    ['en terskel over 50', (r) => (r.staffingLevels!.groups[0]!.criticalBelow = 51)],
    ['svært sårbar over sårbar', (r) => (r.staffingLevels!.groups[0]!.criticalBelow = 3, r.staffingLevels!.groups[0]!.vulnerableBelow = 2)],
    // De andre statusene leder godkjenner (#1236).
    ['en ukjent status leder godkjenner', (r) => (r.vacation!.approvalStatuses = ['finnes-ikke'])],
    ['ønsket som status leder godkjenner', (r) => (r.vacation!.approvalStatuses = [S_ID.wishOff])],
    ['en status leder godkjenner som bemannes', (r) => (r.vacation!.approvalStatuses = [S_ID.duty1])],
    ['feriestatusen også blant de andre', (r) => (r.vacation!.approvalStatuses = [S_ID.vacation])],
    ['samme status to ganger', (r) => (r.vacation!.approvalStatuses = [S_ID.timeOff, S_ID.timeOff])],
    ['to statuser leder godkjenner som kan stå samme dag', (r) => (Object.assign(r, withCombinations(r)), (r.vacation!.approvalStatuses = [S_ID.homeOffice, S_ID.research]))],
    ['en status leder godkjenner som kan stå flere ganger samme dag', (r) => (Object.assign(r, withCombinations(r)), (r.vacation!.approvalStatuses = [S_ID.meeting]))],
  ]

  it('godtar Avspasering blant statusene leder godkjenner, begge steder', async () => {
    const regler = withTimeOffApproval(withCombinations(MED))
    expect(regler.vacation!.approvalStatuses).toEqual([S_ID.timeOff])
    expect(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' })).toEqual([])
    expect((await tabell<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)]))[0]!.f).toEqual([])
  })

  it.each(UGYLDIGE)('avviser %s med de samme meldingene som domenet', async (_hva, endre) => {
    const regler = structuredClone(MED)
    endre(regler)
    const iDomenet = [...new Set(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' }))].sort()
    expect(iDomenet.length).toBeGreaterThan(0)
    expect((await tabell<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)]))[0]!.f).toEqual(iDomenet)
  })

  it('avviser feil form og tekst som ligner et fødselsnummer, begge steder', async () => {
    for (const [i, endre] of [
      (r: Regler) => ((r as unknown as Record<string, unknown>).vacation = 'ferie'),
      (r: Regler) => ((r.vacation as unknown as Record<string, unknown>).ekstra = true),
      (r: Regler) => ((r as unknown as Record<string, unknown>).staffingLevels = { groups: 'lis' }),
      (r: Regler) => ((r.staffingLevels!.groups[0] as unknown as Record<string, unknown>).id = 'Store bokstaver'),
      (r: Regler) => (r.vacation!.changeNotice = 'Ring 01019912345'),
      (r: Regler) => ((r.vacation as unknown as Record<string, unknown>).approvalStatuses = S_ID.timeOff),
      (r: Regler) => ((r.vacation as unknown as Record<string, unknown>).approvalStatuses = [1]),
    ].entries()) {
      const regler = structuredClone(MED)
      endre(regler)
      expect((await tabell<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)]))[0]!.f.length, `tilfelle ${i}`).toBeGreaterThan(0)
      expect(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' }).length, `tilfelle ${i} i domenet`).toBeGreaterThan(0)
    }
  })

  it('godtar en stillings-ID med elleve sifre på rad, men ikke slik tekst', async () => {
    const regler = structuredClone(MED)
    // Stillingene får tilfeldige ID-er. Uten unntaket for dem stoppet hver 230. ID oppsettet (#1084): elleve sifre
    // i den siste gruppen, med en bokstav foran eller bak. Det samme må hele kontrollen og domenet godta, for
    // migrasjonen som gir Sandkasse ferieplanleggingen, spør `oppsettfeil`.
    for (const stilling of ['00000000-0000-4000-8000-012345678901', '00000000-0000-4000-8000-a12345678901', '00000000-0000-4000-8000-12345678901a']) {
      regler.staffingLevels!.groups[0]!.categories = [stilling]
      expect((await tabell<{ f: string[] }>('select personal.oppsettformfeil($1) as f', [JSON.stringify(regler)]))[0]!.f, stilling).toEqual([])
      expect((await tabell<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)]))[0]!.f, stilling).toEqual([])
      expect(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' }), stilling).toEqual([])
    }
    regler.staffingLevels!.groups[0]!.categories = ['01019912345']
    expect((await tabell<{ f: string[] }>('select personal.oppsettformfeil($1) as f', [JSON.stringify(regler)]))[0]!.f).toEqual([
      'Oppsettet kan ikke inneholde tekst som ligner et fødselsnummer.',
    ])
  })

  it('kontrollerer delene av et ønske likt i domenet og databasen', async () => {
    const o = { fra: '2027-07-05', til: '2027-07-09' }
    for (const deler of [
      [{ fra: '2027-07-05', til: '2027-07-09' }],
      [{ fra: '2027-07-05', til: '2027-07-06' }, { fra: '2027-07-07', til: '2027-07-09', vurdering: 'avvis' as const }],
      [{ fra: '2027-07-05', til: '2027-07-06' }, { fra: '2027-07-08', til: '2027-07-09' }],
      [{ fra: '2027-07-05', til: '2027-07-07' }, { fra: '2027-07-07', til: '2027-07-09' }],
      [{ fra: '2027-07-06', til: '2027-07-09' }],
      [{ fra: '2027-07-05', til: '2027-07-08' }],
      [{ fra: '2027-07-05', til: '2027-07-04' }, { fra: '2027-07-05', til: '2027-07-09' }],
      [],
    ]) {
      const sql = (await tabell<{ f: string | null }>('select personal.ferie_delefeil($1, $2, $3) as f', [o.fra, o.til, JSON.stringify(deler)]))[0]!.f
      expect(sql, JSON.stringify(deler)).toBe(delefeil(o, deler))
    }
  })

  it('kontrollerer ferieplanleggingen også i tabellen, med den nye kontrollen', async () => {
    const [c] = await tabell<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'oppsett_regler_gyldige'`)
    expect(c!.def).toMatch(/personal\.oppsettfeil\(regler\)/)
    const regler = structuredClone(MED)
    regler.vacation!.wishStatus = 'finnes-ikke'
    const [r] = await tabell<{ ok: boolean }>('select cardinality(personal.oppsettfeil($1)) = 0 as ok', [JSON.stringify(regler)])
    expect(r!.ok).toBe(false)
    await expect(nyOppsettversjon(p, (r) => ({ ...r, vacation: { ...(r.vacation as object), wishStatus: 'finnes-ikke' } }))).rejects.toMatchObject({ code: '23514' })
  })

  it('legger kontrollen til uten å stoppe på en eldre versjon som ikke passer de nyere kontrollene (som i produksjonen)', async () => {
    const sql = migrasjon('personal_ferie_grunnmur').match(/alter table personal\.oppsett drop constraint oppsett_regler_gyldige;\s*alter table personal\.oppsett add constraint [^;]+;/)?.[0]
    expect(sql).toBeDefined()
    const ROLLBACK = new Error('rull tilbake')
    await expect(
      p.db.transaction(async (tx) => {
        // En eldre versjon som ble godtatt da, men ikke av kontrollene nå.
        await tx.exec('alter table personal.oppsett drop constraint oppsett_regler_gyldige')
        const { rows } = await tx.query<{ regler: Record<string, unknown> }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S])
        await tx.query(
          `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
           select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg, $2
           from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
          [p.S, JSON.stringify({ ...rows[0]!.regler, vacation: { wishStatus: 'finnes-ikke', vacationStatus: S_ID.vacation } })],
        )
        // Kontrollen slik den sto før migrasjonen (den fulgte den gamle funksjonen, som godtar raden).
        await tx.exec('alter table personal.oppsett add constraint oppsett_regler_gyldige check (cardinality(personal.oppsettfeil_1028(regler)) = 0)')
        await tx.exec(sql!)
        const { rows: c } = await tx.query<{ validert: boolean }>(`select convalidated as validert from pg_constraint where conname = 'oppsett_regler_gyldige'`)
        expect(c).toEqual([{ validert: false }])
        throw ROLLBACK
      }),
    ).rejects.toBe(ROLLBACK)
  })
})

describe('rettigheten «Ferieansvarlig»', () => {
  it('gis bare av lokal administrator, og ingen rolle gir den', async () => {
    expect(await p.kall('arkitektB', KAN, [p.S, ['manageVacation', 'view']])).toEqual(['view'])
    expect(await p.feilkode('arkitektB', FERIE, [p.S])).toBe('42501')
    expect(await p.feilkode('adminB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])).toBe('42501')
    expect(await p.feilkode('vanligB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])).toBe('42501')
    expect(await p.kall('arkitektB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])).toEqual({ medarbeider: ansvarlig, ansvarlig: true })
    // Det som alt står, gir det samme svaret uten en ny rad.
    await p.kall('arkitektB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])
    expect(await p.kall('arkitektB', 'select public.personal_ferieansvarlige($1)', [p.S])).toEqual([{ medarbeider: ansvarlig, fra: expect.any(String) }])
    expect(await p.kall('systemarkitekt', KAN, [p.S, ['view', 'manageVacation']])).toEqual(['view', 'manageVacation'])
    expect(await p.kall('vanligB', KAN, [p.S, ['manageVacation']])).toEqual([])
    expect(await p.feilkode('vanligB', FERIE, [p.S])).toBe('42501')
    // Grunnlaget sier det samme, så fanen Ferie vises bare for den ferieansvarlige (#1043).
    expect((await grunnlag(p, 'systemarkitekt')).ferieansvarlig).toBe(true)
    for (const person of ['vanligB', 'adminB', 'arkitektB'] as const) expect((await grunnlag(p, person)).ferieansvarlig, person).toBe(false)
    expect(await p.feilkode('adminB', 'select public.personal_ferieansvarlige($1)', [p.S])).toBe('42501')
    const logg = await tabell<{ n: number }>(`select count(*)::int as n from public.tilgangslogg where handling = 'ferieansvarlige.insert'`)
    expect(logg[0]!.n).toBe(1)
  })

  it('stopper alle utenfor fagmiljøet og alle uten funksjonen', async () => {
    for (const person of ['vanligA', 'adminA'] as const) expect(await p.feilkode(person, FERIE, [p.S]), person).not.toBeNull()
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'av', 'Testmiljø i testen')`, [p.S])
    try {
      expect(await p.feilkode('systemarkitekt', FERIE, [p.S])).toBe('P0002')
      expect(await p.kall('systemarkitekt', KAN, [p.S, ['manageVacation']])).toEqual([])
      expect((await grunnlag(p, 'systemarkitekt')).ferieansvarlig).toBe(false)
      expect(await p.feilkode('arkitektB', 'select public.personal_ferieansvarlige($1)', [p.S])).toBe('P0002')
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'på', 'Testmiljø i testen')`, [p.S])
    }
  })

  it('ringer dørklokken «ferie» bare for de ferieansvarlige', async () => {
    const klokker = (person: Person) =>
      p.kall<number>(person, `select count(*)::int from public.personal_klokker where slag = 'ferie' and fagmiljo_id = $1`, [p.S])
    expect(await klokker('systemarkitekt')).toBe(1)
    expect(await klokker('vanligB')).toBe(0)
    expect(await klokker('arkitektB')).toBe(0)
  })
})

describe('ønskene og vurderingene', () => {
  it('gir et forløp av Ønske om fri som ett ønske, med arbeidsdagene og merknadene', async () => {
    const man = uke.mandag(14)
    await settDager(dager(man, 3), S_ID.wishOff)
    const o = await onskeFor(alma, man)
    expect(o).toMatchObject({ art: 'onske', fra: man, til: addDays(man, 2), arbeidsdager: 3, vurdering: null })
    expect(o!.datoer).toEqual(dager(man, 3))
    // Kollegaene og medarbeideren selv ser ingenting av ferieplanleggingen.
    expect(await p.feilkode('vanligB', FERIE, [p.S])).toBe('42501')
  })

  it('lagrer vurderingen med revisjonen, og stopper en som har sett en eldre', async () => {
    const man = uke.mandag(21)
    await settDager(dager(man, 2), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    expect(v).toMatchObject({ revisjon: 1, vurdert_som: ansvarlig, deler: [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }] })
    expect((await onskeFor(alma, man))!.vurdering).toMatchObject({ id: v.id, revisjon: 1 })
    expect(await p.feilkode('systemarkitekt', VURDER, [p.S, alma, 'onske', o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til, vurdering: 'avvis' }]), null])).toBe('PT409')
    const v2 = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], 1))!
    expect(v2.revisjon).toBe(2)
    // Ikke vurdert igjen: raden går bort.
    expect(await vurder(o, [{ fra: o.fra, til: o.til }], 2)).toBeNull()
    expect((await onskeFor(alma, man))!.vurdering).toBeNull()
    // Bare de ferieansvarlige kan vurdere.
    expect(await p.feilkode('arkitektB', VURDER, [p.S, alma, 'onske', o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til }]), null])).toBe('42501')
  })

  it('nullstiller vurderingen når datoene i ønsket endres, men ikke når merknaden endres', async () => {
    const man = uke.mandag(28)
    await settDager(dager(man, 2), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null)
    const rad = (await kalender(p, 'arkitektB', man, man)).oppforinger.find((x) => x.medarbeider === alma)!
    await p.kall('vanligB', ENDRE, [p.S, JSON.stringify([{ medarbeider: alma, dato: man, revisjon: rad.revisjon, status: S_ID.wishOff, merknad: 'Hytta' }])])
    expect((await onskeFor(alma, man))!.vurdering).toMatchObject({ revisjon: 1 })
    await settDager([addDays(man, 2)], S_ID.wishOff)
    const etter = (await onskeFor(alma, man))!
    expect(etter.til).toBe(addDays(man, 2))
    expect(etter.vurdering).toBeNull()
    expect(await tabell('select 1 from personal.ferievurderinger where medarbeider_id = $1 and fra = $2', [alma, man])).toEqual([])
    expect(await p.feilkode('systemarkitekt', VURDER, [p.S, alma, 'onske', o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til }]), null])).toBe('PT409')
  })
})

describe('den samlede bekreftelsen', () => {
  it('godkjenner et ønske: Ferie med godkjente datoer, vedtak og beskjed, og et nytt forsøk gjør ingenting', async () => {
    const man = uke.mandag(35)
    await settDager(dager(man, 3), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    const bekreftelse = randomUUID()
    const svar = await p.kall(p.id('systemarkitekt'), BEKREFT, [p.S, bekreftelse, JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
    expect(svar).toMatchObject({ godkjent: 1, avvist: 0 })
    expect(await statuser(alma, man, addDays(man, 2))).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
    const godkjente = await tabell<{ dato: string }>(`select to_char(dato, 'YYYY-MM-DD') as dato from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3 order by dato`, [alma, man, addDays(man, 2)])
    expect(godkjente.map((g) => g.dato)).toEqual(dager(man, 3))
    expect(await onskeFor(alma, man)).toBeUndefined()
    expect(await p.kall(p.id('systemarkitekt'), BEKREFT, [p.S, bekreftelse, JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])).toEqual(svar)
    const [antall] = await tabell<{ vedtak: number; beskjeder: number }>(
      `select (select count(*)::int from personal.ferievedtak where medarbeider_id = $1 and fra = $2) as vedtak,
         (select count(*)::int from personal.feriebeskjeder b join personal.ferievedtak v on v.id = b.vedtak_id where v.medarbeider_id = $1 and v.fra = $2) as beskjeder`,
      [alma, man],
    )
    expect(antall).toEqual({ vedtak: 1, beskjeder: 1 })
    // En annen kan ikke bruke den samme bekreftelsen.
    expect(await p.feilkode('arkitektB', BEKREFT, [p.S, bekreftelse, JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])).toBe('42501')
  })

  it('opphever godkjenningen for en dato som mister ferien, med en oppfølgingssak, og nye dager får ingen godkjenning', async () => {
    const man = uke.mandag(35)
    await settDager([addDays(man, 1)], null)
    const saker = await tabell<{ fjernet: string[]; avklart: boolean }>(
      `select array(select to_char(d, 'YYYY-MM-DD') from unnest(fjernet) d) as fjernet, avklart_kl is not null as avklart from personal.feriesaker where medarbeider_id = $1`,
      [alma],
    )
    expect(saker).toEqual([{ fjernet: [addDays(man, 1)], avklart: false }])
    const igjen = await tabell<{ n: number }>('select count(*)::int as n from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3', [alma, man, addDays(man, 2)])
    expect(igjen[0]!.n).toBe(2)
    // Dagen legges inn igjen som Ferie av medarbeideren: ingen godkjenning, et ønske uten ledergodkjenning.
    await settDager([addDays(man, 1)], S_ID.vacation)
    expect(await onskeFor(alma, addDays(man, 1))).toMatchObject({ art: 'ferie', til: addDays(man, 1) })
    // Ferien forlenges: de nye dagene er heller ikke godkjent.
    await settDager([addDays(man, 3)], S_ID.vacation)
    expect(await onskeFor(alma, addDays(man, 3))).toMatchObject({ art: 'ferie', fra: addDays(man, 3) })
  })

  it('avviser: registreringene går bort, og medarbeideren får den private markeringen', async () => {
    const man = uke.mandag(42)
    await settDager(dager(man, 2), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
    expect(await p.kall('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])).toMatchObject({ godkjent: 0, avvist: 1 })
    expect(await statuser(alma, man, addDays(man, 1))).toEqual([])
    const avslag = await tabell<{ datoer: string[] }>(`select array(select to_char(d, 'YYYY-MM-DD') from unnest(datoer) d) as datoer from personal.ferieavslag where medarbeider_id = $1`, [alma])
    expect(avslag).toEqual([{ datoer: dager(man, 2) }])
    expect(await tabell('select 1 from personal.feriesaker where medarbeider_id = $1 and $2 = any (fjernet)', [alma, man])).toEqual([])
  })

  it('godkjenner egenregistrert ferie uten å endre den, og godkjenner bare den delen som er vurdert', async () => {
    const man = uke.mandag(49)
    await settDager(dager(man, 4), S_ID.vacation)
    const o = (await onskeFor(alma, man))!
    expect(o).toMatchObject({ art: 'ferie', til: addDays(man, 3) })
    const v = (await vurder(o, [{ fra: man, til: addDays(man, 1), vurdering: 'godkjenn' }, { fra: addDays(man, 2), til: addDays(man, 3) }], null))!
    await p.kall('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
    expect(await statuser(alma, man, addDays(man, 3))).toEqual(dager(man, 4).map((d) => `${d} ${S_ID.vacation}`))
    // Resten står som et nytt, ikke vurdert ønske.
    expect(await onskeFor(alma, addDays(man, 2))).toMatchObject({ art: 'ferie', til: addDays(man, 3), vurdering: null })
    expect(await onskeFor(alma, man)).toBeUndefined()
  })

  it('er alt eller ingenting: en vurdering som er endret siden, stopper hele bekreftelsen', async () => {
    const man = uke.mandag(56)
    await settDager(dager(man, 2), S_ID.wishOff)
    await settDager([addDays(man, 3)], S_ID.wishOff)
    const a = (await onskeFor(alma, man))!
    const b = (await onskeFor(alma, addDays(man, 3)))!
    const va = (await vurder(a, [{ fra: a.fra, til: a.til, vurdering: 'godkjenn' }], null))!
    const vb = (await vurder(b, [{ fra: b.fra, til: b.til, vurdering: 'godkjenn' }], null))!
    await vurder(b, [{ fra: b.fra, til: b.til, vurdering: 'avvis' }], vb.revisjon)
    expect(await p.feilkode('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: va.id, revisjon: va.revisjon }, { id: vb.id, revisjon: vb.revisjon }])])).toBe('PT409')
    expect(await statuser(alma, man, addDays(man, 3))).toEqual([`${man} ${S_ID.wishOff}`, `${addDays(man, 1)} ${S_ID.wishOff}`, `${addDays(man, 3)} ${S_ID.wishOff}`])
    expect(await tabell('select 1 from personal.ferievedtak where medarbeider_id = $1 and fra >= $2', [alma, man])).toEqual([])
  })

  it('binder vurderingen til datoene i ønsket, ikke bare til endene', async () => {
    const man = uke.mandag(70)
    await settDager(dager(man, 3), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    // Som når en dato inni ønsket legges til eller fjernes over en fridag eller et serieunntak, uten at endene endres.
    await p.somServer((tx) => tx.query('update personal.ferievurderinger set datoer = array[fra, til] where id = $1', [v.id]))
    expect((await onskeFor(alma, man))!.vurdering).toBeNull()
    // Den som så den gamle vurderingen, kan verken bekrefte den eller lagre over den.
    expect(await p.feilkode('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])).toBe('PT409')
    expect(await p.feilkode('systemarkitekt', VURDER, [p.S, alma, 'onske', o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til, vurdering: 'avvis' }]), v.revisjon])).toBe('PT409')
    expect(await statuser(alma, man, o.til)).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.wishOff}`))
    // Ønsket slik det står nå, vurderes på nytt.
    expect(await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null)).toMatchObject({ revisjon: 1 })
  })

  it('viser en avvisning i historikken bare for de ferieansvarlige, og ingen andre kan gjenopprette den', async () => {
    const man = uke.mandag(77)
    const ds = dager(man, 2)
    await settDager(ds, S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
    await p.kall('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
    type Rad = { medarbeider: string; dato: string; opphav?: string }
    const almasDager = (h: { rader: Rad[] }) => h.rader.filter((r) => r.medarbeider === alma && ds.includes(r.dato))
    const sok = JSON.stringify({ kl_fra: new Date(Date.now() - 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString() })
    const historikk = (person: string) => p.kall<{ rader: Rad[] }>(person, 'select public.personal_registreringshistorikk($1, $2, $3, $4)', [p.S, alma, man, ds[1]])
    // Lokal administrator og vaktplanansvarlig uten ferieansvar: ønsket har aldri stått der.
    for (const person of ['arkitektB', 'adminB']) {
      expect(almasDager(await historikk(person)), person).toEqual([])
      expect(almasDager(await p.kall<{ rader: Rad[] }>(person, 'select public.personal_endringshistorikk($1, $2)', [p.S, sok])), person).toEqual([])
    }
    // Med ferieansvar (som den ferieansvarlige medarbeideren, med «Vis som») ser vaktplanansvarlig både ønsket og avvisningen.
    await p.kall('adminB', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
    try {
      const rader = almasDager(await historikk('adminB'))
      expect(rader.filter((r) => r.opphav === 'ferieavslag').map((r) => r.dato).sort()).toEqual(ds)
      expect(rader.length).toBeGreaterThan(ds.length)
    } finally {
      await p.kall('adminB', 'select public.personal_vis_som($1, null, null)', [p.S])
    }
  })

  it('lager en åpen sak når en vaktplanansvarlig endrer godkjent ferie i kalenderen', async () => {
    const man = uke.mandag(63)
    await settDager(dager(man, 2), S_ID.wishOff)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    await p.kall('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
    // adminB er vaktplanansvarlig, ikke ferieansvarlig: saken er åpen for de ferieansvarlige.
    await settDager([man], S_ID.homeOffice, 'adminB')
    const sak = await tabell<{ avklart: boolean }>(`select avklart_kl is not null as avklart from personal.feriesaker where medarbeider_id = $1 and $2::date = any (fjernet)`, [alma, man])
    expect(sak).toEqual([{ avklart: false }])
  })
})

describe('kalenderen (#1044)', () => {
  const KALENDER = 'select public.personal_ferie_kalender($1)'
  const GODKJENNING = 'select public.personal_feriegodkjenning($1, $2, $3)'
  const SLETT = 'select public.personal_slett_ferieavslag($1, $2)'
  interface Feriekalender {
    godkjente: { medarbeider: string; dato: string; status: string }[]
    avslag: { vedtak: string; datoer: string[]; art: string }[]
  }

  it('gir de godkjente datoene til alle med kalenderen, men avslaget bare til medarbeideren selv', async () => {
    const man = uke.mandag(35)
    for (const person of ['vanligB', 'adminB', 'arkitektB', 'systemarkitekt']) {
      const k = await p.kall<Feriekalender>(person, KALENDER, [p.S])
      expect(k.godkjente).toContainEqual({ medarbeider: alma, dato: man, status: S_ID.vacation })
      // Avslaget fra testen over er Almas: bare den som er Alma («Vis som»), ser det.
      expect(k.avslag.length > 0).toBe(person === 'vanligB')
    }
    expect((await p.kall<Feriekalender>('vanligB', KALENDER, [p.S])).avslag).toContainEqual(expect.objectContaining({ datoer: dager(uke.mandag(42), 2), art: 'onske' }))
  })

  it('sier hvem som godkjente og når bare til medarbeideren selv og de ferieansvarlige', async () => {
    const man = uke.mandag(35)
    for (const person of ['vanligB', 'systemarkitekt']) expect(await p.kall(person, GODKJENNING, [p.S, alma, man])).toEqual({ godkjent: true, av: ansvarligNavn, kl: expect.any(String) })
    for (const person of ['adminB', 'arkitektB']) expect(await p.kall(person, GODKJENNING, [p.S, alma, man])).toEqual({ godkjent: true })
    expect(await p.kall('vanligB', GODKJENNING, [p.S, alma, uke.mandag(42)])).toEqual({ godkjent: false })
  })

  it('lar bare medarbeideren selv slette markeringen av et avslag, og vedtaket står', async () => {
    const [avslag] = (await p.kall<Feriekalender>('vanligB', KALENDER, [p.S])).avslag
    for (const person of ['arkitektB', 'adminB', 'systemarkitekt']) expect(await p.kall(person, SLETT, [p.S, avslag!.vedtak])).toBe(false)
    expect(await p.kall('vanligB', SLETT, [p.S, avslag!.vedtak])).toBe(true)
    expect(await p.kall('vanligB', SLETT, [p.S, avslag!.vedtak])).toBe(false)
    expect((await p.kall<Feriekalender>('vanligB', KALENDER, [p.S])).avslag.map((a) => a.vedtak)).not.toContain(avslag!.vedtak)
    expect(await tabell('select 1 from personal.ferievedtak where id = $1', [avslag!.vedtak])).toHaveLength(1)
  })

  it('ringer dørklokken «feriekalender» for alle med ferieplanleggingen når en godkjenning endres uten endrede registreringer', async () => {
    const ringt = () => tabell<{ kl: string }>(`select siste_endring::text as kl from public.personal_klokker where slag = 'feriekalender' and fagmiljo_id = $1`, [p.S])
    const [for_] = await ringt()
    // Egenregistrert ferie godkjennes: registreringene står uendret, men haken kommer.
    const man = uke.mandag(70)
    await settDager(dager(man, 2), S_ID.vacation)
    const o = (await onskeFor(alma, man))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    await p.kall('systemarkitekt', BEKREFT, [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
    const [etter] = await ringt()
    expect(etter?.kl).not.toBe(for_?.kl)
    for (const person of ['vanligB', 'adminB', 'arkitektB', 'systemarkitekt'])
      expect(await p.kall<number>(person, `select count(*)::int from public.personal_klokker where slag = 'feriekalender' and fagmiljo_id = $1`, [p.S])).toBe(1)
    expect(await p.kall<number>('vanligA', `select count(*)::int from public.personal_klokker where slag = 'feriekalender'`)).toBe(0)
  })
})

describe('beskjedene (#1045)', () => {
  const BESKJEDER = 'select public.personal_feriebeskjeder($1)'
  const KVITTER = 'select public.personal_kvitter_feriebeskjeder($1, $2)'
  interface Beskjed {
    id: string
    beslutning: 'godkjent' | 'avvist'
    fra: string
    til: string
  }
  interface Varsel {
    tittel: string
    tekst: string
    sti: string
    tillatt: boolean
  }
  const beskjeder = async (person: Person | string = 'vanligB') => (await p.kall<{ i_dag: string; beskjeder: Beskjed[] }>(person, BESKJEDER, [p.S])).beskjeder
  const varsler = (person: Person | string) =>
    tabell<Varsel>(
      `select v.tittel, v.tekst, v.sti, intern.enhetsvarsel_tillatt(v) as tillatt from intern.enhetsvarsler v where v.formal = 'ferie' and v.bruker_id = $1`,
      [p.id(person)],
    )
  it('gir bannerne bare til medarbeideren selv, og tar bort beskjeden om et avslag hen har slettet markeringen av', async () => {
    const mine = await beskjeder()
    // Godkjenningen fra mandag(35) står; avslaget fra mandag(42), med markeringen slettet over, er borte.
    expect(mine).toContainEqual(expect.objectContaining({ beslutning: 'godkjent', fra: uke.mandag(35) }))
    expect(mine.map((b) => b.fra)).not.toContain(uke.mandag(42))
    for (const person of ['adminB', 'arkitektB']) expect(await beskjeder(person)).toEqual([])
    expect((await beskjeder('systemarkitekt')).map((b) => b.id)).not.toEqual(expect.arrayContaining(mine.map((b) => b.id)))
    // Uten ferieplanleggingen i eget fagmiljø finnes inngangen ikke.
    expect(await p.feilkode('vanligA', BESKJEDER, [p.S])).toBe('P0002')
  })

  it('kvitterer bare egne beskjeder, på tvers av enheter, uten å røre kalenderen', async () => {
    const ider = (await beskjeder()).map((b) => b.id)
    for (const person of ['adminB', 'arkitektB', 'systemarkitekt']) expect(await p.kall(person, KVITTER, [p.S, ider])).toBe(0)
    expect(await p.kall('vanligB', KVITTER, [p.S, ider])).toBe(ider.length)
    expect(await p.kall('vanligB', KVITTER, [p.S, ider])).toBe(0)
    expect(await beskjeder()).toEqual([])
    expect(await statuser(alma, uke.mandag(35), uke.mandag(35))).toEqual([`${uke.mandag(35)} ${S_ID.vacation}`])
  })

  it('varsler på enheten med en nøytral tekst bare dem som har valgt det, og stopper varselet når beskjeden er kvittert', async () => {
    await behandle(uke.mandag(140), 2, 'avvis')
    expect(await varsler('vanligB')).toEqual([])
    await p.kall('vanligB', `select public.sett_enhetsvarselvalg('ferie', true)`)
    await behandle(uke.mandag(147), 3, 'godkjenn')
    const [varsel, ...flere] = await varsler('vanligB')
    expect(flere).toEqual([])
    // Den første ukvitterte datoen, og ingenting om hva som ble bestemt.
    expect(varsel).toEqual({ tittel: 'Svar på ferieønske', tekst: 'Leder har behandlet ferieønsket ditt. Trykk for å se svaret.', sti: `#/kalender/dag/${uke.mandag(140)}/${p.S}`, tillatt: true })
    expect(await varsler('adminB')).toEqual([])
    await p.kall('vanligB', KVITTER, [p.S, (await beskjeder()).map((b) => b.id)])
    expect((await varsler('vanligB'))[0]!.tillatt).toBe(false)
  })

  it('stopper varselet når den eneste beskjeden er et avslag medarbeideren har slettet markeringen av', async () => {
    await behandle(uke.mandag(154), 1, 'avvis')
    expect((await varsler('vanligB'))[0]!.tillatt).toBe(true)
    const [avslag] = await tabell<{ vedtak: string }>('select a.vedtak_id as vedtak from personal.ferieavslag a join personal.ferievedtak v on v.id = a.vedtak_id where a.medarbeider_id = $1 and v.fra = $2', [alma, uke.mandag(154)])
    await p.kall('vanligB', 'select public.personal_slett_ferieavslag($1, $2)', [p.S, avslag!.vedtak])
    expect(await beskjeder()).toEqual([])
    expect((await varsler('vanligB'))[0]!.tillatt).toBe(false)
  })
})

describe('oppfølgingssakene, arkivet og omgjøringen (#1046)', () => {
  const SAKER = 'select public.personal_ferie_saker($1)'
  const AVKLAR = 'select public.personal_avklar_feriesak($1, $2)'
  const GJENOPPRETT = 'select public.personal_gjenopprett_feriesak($1, $2, $3)'
  const ARKIV = 'select public.personal_ferie_arkiv($1, $2, $3)'
  const OMGJOR = 'select public.personal_omgjor_ferievedtak($1, $2, $3, $4)'
  interface Sak {
    id: string
    medarbeider: string
    vedtak: { id: string; fra: string; til: string }
    fjernet: string[]
    gjenopprettet: string[]
    endret_som: string | null
    avklart_kl: string | null
    avklart_som: string | null
    gjenopprettbare: string[]
  }
  interface Vedtak {
    id: string
    beslutning: 'godkjent' | 'avvist'
    fra: string
    datoer: string[]
    opphevet_kl: string | null
    opphevet_som: string | null
    erstatter: string | null
    erstattet_av: string | null
    omgjorbare: string[]
  }
  const saker = async () => p.kall<Sak[]>('systemarkitekt', SAKER, [p.S])
  const sakFor = async (vedtak: string) => (await saker()).find((s) => s.vedtak.id === vedtak)
  const arkiv = async () => p.kall<{ vedtak: Vedtak[]; saker: Sak[] }>('systemarkitekt', ARKIV, [p.S, iDag, addDays(iDag, 400)])
  const vedtaket = async (id: string) => (await arkiv()).vedtak.find((v) => v.id === id)!
  const godkjente = async (fra: string, til: string) =>
    (await tabell<{ dato: string }>(`select to_char(dato, 'YYYY-MM-DD') as dato from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3 order by dato`, [alma, fra, til])).map((g) => g.dato)
  const almasBeskjeder = async () => (await p.kall<{ beskjeder: { beslutning: string; fra: string }[] }>('vanligB', 'select public.personal_feriebeskjeder($1)', [p.S])).beskjeder

  it('er bare for de ferieansvarlige', async () => {
    for (const person of ['vanligB', 'adminB', 'arkitektB'])
      for (const [sql, args] of [
        [SAKER, [p.S]],
        [ARKIV, [p.S, iDag, addDays(iDag, 30)]],
        [AVKLAR, [p.S, randomUUID()]],
      ] as const)
        expect(await p.feilkode(person, sql, [...args]), `${person}: ${sql}`).toBe('42501')
    expect(await p.feilkode('vanligA', SAKER, [p.S])).toBe('P0002')
    expect(await p.feilkode('systemarkitekt', ARKIV, [p.S, iDag, addDays(iDag, 900)])).toBe('22023')
  })

  it('samler endringen i én sak med hvem som endret, og gjenoppretter ferien uten en ny sak', async () => {
    const man = uke.mandag(161)
    const vedtak = await behandle(man, 3, 'godkjenn')
    await settDager([addDays(man, 1), addDays(man, 2)], null)
    const sak = (await sakFor(vedtak))!
    expect(sak).toMatchObject({ medarbeider: alma, fjernet: [addDays(man, 1), addDays(man, 2)], endret_som: alma, gjenopprettbare: [addDays(man, 1), addDays(man, 2)] })
    // Med datoer klienten ikke så, gjøres ingenting.
    expect(await p.feilkode('systemarkitekt', GJENOPPRETT, [p.S, sak.id, [addDays(man, 1)]])).toBe('PT409')
    const etter = await p.kall<Sak>('systemarkitekt', GJENOPPRETT, [p.S, sak.id, sak.gjenopprettbare])
    expect(etter).toMatchObject({ gjenopprettet: sak.fjernet, avklart_som: ansvarlig, gjenopprettbare: [] })
    expect(await statuser(alma, man, addDays(man, 2))).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
    expect(await godkjente(man, addDays(man, 2))).toEqual(dager(man, 3))
    expect(await sakFor(vedtak)).toBeUndefined()
    expect((await arkiv()).saker.filter((s) => s.vedtak.id === vedtak)).toHaveLength(1)
  })

  it('gjenoppretter bare ledige dager, og «Avklart» flytter saken til arkivet', async () => {
    const man = uke.mandag(168)
    const vedtak = await behandle(man, 3, 'godkjenn')
    await settDager([addDays(man, 1), addDays(man, 2)], null)
    await settDager([addDays(man, 2)], S_ID.homeOffice)
    const sak = (await sakFor(vedtak))!
    expect(sak.gjenopprettbare).toEqual([addDays(man, 1)])
    expect(await p.kall<Sak>('systemarkitekt', GJENOPPRETT, [p.S, sak.id, [addDays(man, 1)]])).toMatchObject({ gjenopprettet: [addDays(man, 1)], avklart_kl: null })
    expect(await statuser(alma, addDays(man, 2), addDays(man, 2))).toEqual([`${addDays(man, 2)} ${S_ID.homeOffice}`])
    expect(await p.kall('systemarkitekt', AVKLAR, [p.S, sak.id])).toBe(true)
    expect(await p.kall('systemarkitekt', AVKLAR, [p.S, sak.id])).toBe(false)
    expect(await sakFor(vedtak)).toBeUndefined()
    expect((await arkiv()).saker.find((s) => s.id === sak.id)).toMatchObject({ avklart_som: ansvarlig })
  })

  it('omgjør en godkjenning til avvisning: ferien går bort, avslaget og en ny beskjed kommer, og den gamle beskjeden går bort', async () => {
    const man = uke.mandag(175)
    const vedtak = await behandle(man, 2, 'godkjenn')
    expect((await almasBeskjeder()).map((b) => `${b.beslutning} ${b.fra}`)).toContain(`godkjent ${man}`)
    const v = await vedtaket(vedtak)
    expect(v.omgjorbare).toEqual(dager(man, 2))
    expect(await p.feilkode('systemarkitekt', OMGJOR, [p.S, vedtak, 'avvist', [man]])).toBe('PT409')
    const svar = await p.kall<{ vedtak: string; datoer: string[] }>('systemarkitekt', OMGJOR, [p.S, vedtak, 'avvist', v.omgjorbare])
    expect(await statuser(alma, man, addDays(man, 1))).toEqual([])
    expect(await godkjente(man, addDays(man, 1))).toEqual([])
    expect(await vedtaket(vedtak)).toMatchObject({ opphevet_som: ansvarlig, erstattet_av: svar.vedtak, omgjorbare: [] })
    expect(await vedtaket(svar.vedtak)).toMatchObject({ beslutning: 'avvist', erstatter: vedtak, datoer: dager(man, 2) })
    const kal = await p.kall<{ avslag: { vedtak: string }[] }>('vanligB', 'select public.personal_ferie_kalender($1)', [p.S])
    expect(kal.avslag.map((a) => a.vedtak)).toContain(svar.vedtak)
    const etter = (await almasBeskjeder()).map((b) => `${b.beslutning} ${b.fra}`)
    expect(etter).toContain(`avvist ${man}`)
    expect(etter).not.toContain(`godkjent ${man}`)
    // Ingen sak for omgjøringen, og et nytt forsøk gjør ingenting.
    expect(await sakFor(vedtak)).toBeUndefined()
    expect(await p.feilkode('systemarkitekt', OMGJOR, [p.S, vedtak, 'avvist', v.omgjorbare])).toBe('PT409')
  })

  it('omgjør en avvisning til godkjenning bare på dagene som fortsatt er ledige, også når markeringen er slettet', async () => {
    const man = uke.mandag(182)
    const vedtak = await behandle(man, 3, 'avvis')
    await p.kall('vanligB', 'select public.personal_slett_ferieavslag($1, $2)', [p.S, vedtak])
    await settDager([addDays(man, 1)], S_ID.homeOffice)
    const v = await vedtaket(vedtak)
    expect(v.omgjorbare).toEqual([man, addDays(man, 2)])
    const svar = await p.kall<{ vedtak: string }>('systemarkitekt', OMGJOR, [p.S, vedtak, 'godkjent', v.omgjorbare])
    expect(await statuser(alma, man, addDays(man, 2))).toEqual([`${man} ${S_ID.vacation}`, `${addDays(man, 1)} ${S_ID.homeOffice}`, `${addDays(man, 2)} ${S_ID.vacation}`])
    expect(await godkjente(man, addDays(man, 2))).toEqual([man, addDays(man, 2)])
    expect(await vedtaket(svar.vedtak)).toMatchObject({ beslutning: 'godkjent', erstatter: vedtak })
    expect((await almasBeskjeder()).map((b) => `${b.beslutning} ${b.fra}`)).toContain(`godkjent ${man}`)
  })

  it('tilbakestiller til «Ikke vurdert»: ønsket står som før, uten godkjenning, og åpne saker er avklart', async () => {
    const man = uke.mandag(189)
    const vedtak = await behandle(man, 3, 'godkjenn')
    await settDager([addDays(man, 2)], null)
    const sak = (await sakFor(vedtak))!
    const v = await vedtaket(vedtak)
    expect(v.omgjorbare).toEqual(dager(man, 2))
    expect(await p.kall('systemarkitekt', OMGJOR, [p.S, vedtak, 'ikke_vurdert', v.omgjorbare])).toMatchObject({ vedtak: null })
    expect(await statuser(alma, man, addDays(man, 1))).toEqual(dager(man, 2).map((d) => `${d} ${S_ID.wishOff}`))
    expect(await godkjente(man, addDays(man, 2))).toEqual([])
    expect(await onskeFor(alma, man)).toMatchObject({ art: 'onske', til: addDays(man, 1), vurdering: null })
    expect(await sakFor(vedtak)).toBeUndefined()
    expect((await arkiv()).saker.find((s) => s.id === sak.id)).toMatchObject({ avklart_som: ansvarlig, gjenopprettbare: [] })
    expect((await almasBeskjeder()).map((b) => b.fra)).not.toContain(man)
  })
})

describe('bemanningen (#1047)', () => {
  const STILLINGER = 'select public.personal_stillingsperioder($1, $2, $3)'

  it('gir de daterte stillingene til de ferieansvarlige og dem som redigerer kalenderen, ikke til andre', async () => {
    const til = addDays(iDag, 30)
    const svar = await p.kall<{ stillinger: { medarbeider: string; fra: string; til: string; stilling: string | null }[]; seriedekning: string | null }>('systemarkitekt', STILLINGER, [p.S, iDag, til])
    const perioder = svar.stillinger
    expect(Array.isArray(perioder)).toBe(true)
    // Seriedekningen er den samme som fordelingen får (`personal.seriedekning`).
    const { rows } = await p.db.query<{ d: string | null }>('select personal.seriedekning($1)::text as d', [p.S])
    expect(svar.seriedekning).toBe(rows[0]!.d)
    // Bare medarbeidere i fagmiljøet, innenfor tidsrommet.
    const ider = new Set((await grunnlag(p, 'arkitektB')).medarbeidere.map((m) => m.id))
    for (const x of perioder) expect(ider.has(x.medarbeider) && x.fra >= iDag && x.til <= til, JSON.stringify(x)).toBe(true)
    // Vaktplanansvarlig (adminB) og lokal administrator ser den; en kollega uten ferieansvar gjør det ikke.
    expect(Array.isArray((await p.kall<{ stillinger: unknown }>('adminB', STILLINGER, [p.S, iDag, til])).stillinger)).toBe(true)
    expect(Array.isArray((await p.kall<{ stillinger: unknown }>('arkitektB', STILLINGER, [p.S, iDag, til])).stillinger)).toBe(true)
    expect(await p.feilkode('vanligB', STILLINGER, [p.S, iDag, til])).toBe('42501')
    expect(await p.feilkode('systemarkitekt', STILLINGER, [p.S, iDag, addDays(iDag, 401)])).toBe('22023')
    expect(await p.feilkode('systemarkitekt', STILLINGER, [p.S, til, iDag])).toBe('22023')
  })
})

describe('feriestatusen i oppsettet (#1047)', () => {
  it('kan ikke byttes så lenge det finnes godkjent ferie fra i dag, heller ikke ved å slå planleggingen av og på', async () => {
    await behandle(uke.mandag(196), 2, 'godkjenn')
    const medFerie = (status: string) => (r: Record<string, unknown>) => ({ ...r, vacation: { ...(r.vacation as object), vacationStatus: status } })
    const uten = ({ vacation: _, ...r }: Record<string, unknown>) => r
    const sist = (await grunnlag(p, 'arkitektB')).regelsett.at(-1)!.vacation as { vacationStatus: string; wishStatus: string }
    await expect(nyOppsettversjon(p, medFerie(S_ID.timeOff))).rejects.toThrow(/kan ikke byttes så lenge det finnes godkjent ferie fra i dag/)
    // Den samme statusen og en annen tekst går; å slå planleggingen av går, men ikke på igjen med en annen status.
    await nyOppsettversjon(p, (r) => ({ ...r, vacation: { ...(r.vacation as object), changeNotice: 'Husk å registrere endringen.' } }))
    await nyOppsettversjon(p, uten)
    await expect(nyOppsettversjon(p, (r) => ({ ...r, vacation: { ...sist, vacationStatus: S_ID.timeOff } }))).rejects.toThrow(/kan ikke byttes/)
    await nyOppsettversjon(p, (r) => ({ ...r, vacation: sist }))
    expect(((await grunnlag(p, 'arkitektB')).regelsett.at(-1)!.vacation as { vacationStatus: string }).vacationStatus).toBe(S_ID.vacation)
  })
})
