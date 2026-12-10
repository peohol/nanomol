/**
 * At Fag oppretter og aktiverer fagsider selv, og leser analysene ved ett
 * laboratorium (#868; `docs/kurateringsgrener.md`, «Fagsidene og
 * laboratoriene»): handlingene `ny_fagside`, `fagsider` og
 * `laboratorieanalyser`, prøvd mot en ekte database bygd av migrasjonene,
 * slik agentene når dem gjennom serveren. Laboratoriedataene er syntetiske.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { faginnholdskall, feilFra, nyDatabase, opprettBruker, type Faginnholdskall } from './hjelp/testdatabase'

type Json = Record<string, unknown>

interface Fagside {
  nokkel: string
  navn: string
  publisert: boolean
  status: string
  kort: number
  kategorier: string[]
  laget?: boolean
  aktivert?: boolean
  alt_lagret?: boolean
}

let db: PGlite
let admin: string
let kall: Faginnholdskall
let kurator: string
let kontrollor: string

async function agent<T = Json>(nokkel: string, handling: string, data: Json = {}): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'service_role', true)`)
    await tx.query(`select set_config('request.jwt.claims', '{"role": "service_role"}', true)`)
    await tx.query(`select set_config('request.method', 'POST', true)`)
    const { rows } = await tx.query<{ svar: T }>('select public.kuratering_agent($1, $2, $3::jsonb) as svar', [nokkel, handling, JSON.stringify(data)])
    return rows[0]!.svar
  })
}

const adm = <T = Json>(handling: string, data: Json = {}) =>
  kall.rpc<{ kuratering_admin: T }>(admin, 'kuratering_admin', { handling, data }).then((r) => r.kuratering_admin)

const fagside = async (nokkel: string) => (await agent<{ fagsider: Fagside[] }>(kurator, 'fagsider')).fagsider.find((s) => s.nokkel === nokkel)

beforeAll(async () => {
  db = await nyDatabase()
  admin = await opprettBruker(db, { brukernavn: 'fagadmin', fornavn: 'Frida', etternavn: 'Fag', rolle: 'admin', systemarkitekt: true })
  kall = faginnholdskall(db, admin)
  kurator = (await adm<{ nokkel: string }>('ny_agentnokkel', { agent: 'claude-monografkurator' })).nokkel
  kontrollor = (await adm<{ nokkel: string }>('ny_agentnokkel', { agent: 'claude-monografikontrollor' })).nokkel
}, 180_000)

describe('ny_fagside', () => {
  it('lager en fagside publisert, uten faginnhold, i kategorien, og kurateringen kan starte', async () => {
    const svar = await agent<Fagside>(kurator, 'ny_fagside', { navn: 'Testamid', kategori: 'Antiepileptika' })
    expect(svar).toMatchObject({ nokkel: 'testamid', navn: 'Testamid', publisert: true, status: 'aktiv', kort: 0, kategorier: ['Antiepileptika'], laget: true })
    const [side] = await kall.fasit<{ s: { infoside: { innhold: Json; kilde: string } } }>(`select public.les_stoff('testamid', 'publisert') as s`)
    expect(side!.s.infoside.innhold).toEqual({ navn: 'Testamid' })
    expect(side!.s.infoside.kilde).toBe('Ny fagside uten faginnhold, til kuratering')
    // Kuratoren kan åpne en gren for den med en gang.
    const gren = await agent<{ stoff: string; status: string }>(kurator, 'apne', { stoff: 'testamid', formaal: 'De novo', art: 'de_novo' })
    expect(gren).toMatchObject({ stoff: 'testamid', status: 'arbeid' })
  })

  it('fører siden og plasseringen som én endring på agenten, med oppsummeringen', async () => {
    await agent(kurator, 'ny_fagside', { navn: 'Loggamid', kategori: 'Antiepileptika', oppsummering: 'Til SSE' })
    const endringer = await kall.fasit<{ aktor: string; agent: string; oppsummering: string; hendelser: number; revisjoner: number }>(
      `select e.aktor, e.agent, e.oppsummering,
              (select count(*)::int from public.innholdshendelser h where h.endring_id = e.id) as hendelser,
              (select count(*)::int from public.objektrevisjoner r where r.endring_id = e.id) as revisjoner
       from public.innholdsendringer e
       where e.id in (select r.endring_id from public.objektrevisjoner r join public.infosider s on s.objekt_id = r.objekt_id where s.slug = 'loggamid')`,
    )
    expect(endringer).toEqual([{ aktor: 'agent', agent: 'claude-monografkurator', oppsummering: 'Til SSE', hendelser: 1, revisjoner: 1 }])
  })

  it('svarer alt_lagret og endrer ingenting når siden alt er publisert', async () => {
    const for_ = await kall.fasit<{ n: number }>('select count(*)::int as n from public.innholdsendringer')
    const svar = await agent<Fagside>(kurator, 'ny_fagside', { navn: 'Testamid', kategori: 'Stimulanter' })
    expect(svar).toMatchObject({ nokkel: 'testamid', alt_lagret: true, kategorier: ['Antiepileptika'] })
    expect(await kall.fasit('select count(*)::int as n from public.innholdsendringer')).toEqual(for_)
  })

  it('publiserer en side som bare finnes som utkast, og henter fram en arkivert', async () => {
    await kall.opprett('infoside', { navn: 'Utkastamid', slug: 'utkastamid' })
    expect(await fagside('utkastamid')).toMatchObject({ publisert: false })
    expect(await agent<Fagside>(kurator, 'ny_fagside', { navn: 'Utkastamid' })).toMatchObject({ publisert: true, laget: false, aktivert: true, kategorier: [] })

    await kall.rpc(admin, 'arkiver_stoff', { stoff: 'testamid', arkivert: true })
    expect(await fagside('testamid')).toMatchObject({ status: 'arkivert' })
    expect(await agent<Fagside>(kurator, 'ny_fagside', { navn: 'Testamid' })).toMatchObject({ status: 'aktiv', laget: false, aktivert: true })
  })

  it('avviser en slettet side, et navn eller en nøkkel som tilhører en annen side, og en ukjent kategori', async () => {
    await agent(kurator, 'ny_fagside', { navn: 'Slettamid' })
    await kall.rpc(admin, 'slett_stoff', { stoff: 'slettamid' })
    const feil = async (data: Json) => (await feilFra(() => agent(kurator, 'ny_fagside', data)))
    expect(await feil({ navn: 'Slettamid' })).toMatchObject({ code: '22023', message: expect.stringContaining('papirkurven') })
    expect(await feil({ navn: 'Annet navn', nokkel: 'testamid' })).toMatchObject({ code: '22023', message: expect.stringContaining('tilhører alt') })
    expect(await feil({ navn: 'testamid', nokkel: 'testamid-2' })).toMatchObject({ code: '22023', message: expect.stringContaining('annen nøkkel') })
    expect(await feil({ navn: 'Kategoriamid', kategori: 'Finnes ikke' })).toMatchObject({ code: '22023', message: expect.stringContaining('Finnes ikke') })
    expect(await feil({ navn: 'Ugyldig', nokkel: 'Ugyldig nøkkel' })).toMatchObject({ code: '22023' })
    expect(await feil({ navn: '' })).toMatchObject({ code: '22023' })
    expect(await fagside('kategoriamid')).toBeUndefined()
  })

  it('er bare for kuratoren, ikke kontrolløren eller administratorene', async () => {
    expect((await feilFra(() => agent(kontrollor, 'ny_fagside', { navn: 'Kontrollamid' })))?.code).toBe('42501')
    expect((await feilFra(() => adm('ny_fagside', { navn: 'Adminamid' })))?.code).toBe('22023')
    expect(await fagside('kontrollamid')).toBeUndefined()
  })

  it('legger siden i en underkategori med stien', async () => {
    const svar = await agent<Fagside>(kurator, 'ny_fagside', { navn: 'Underamid', kategori: 'Antidepressiver / SSRI' })
    expect(svar.kategorier).toEqual(['Antidepressiver / SSRI'])
  })
})

describe('fagsider', () => {
  it('gir fagsidene uten fagtekst, og kategoriene, til alle agentene', async () => {
    const svar = await agent<{ fagsider: Fagside[]; kategorier: string[] }>(kontrollor, 'fagsider')
    expect(svar.kategorier).toEqual(expect.arrayContaining(['Antiepileptika', 'Antidepressiver / SSRI']))
    expect(svar.fagsider.find((s) => s.nokkel === 'slettamid')).toMatchObject({ status: 'papirkurv' })
    for (const s of svar.fagsider) expect(Object.keys(s).sort()).toEqual(['kategorier', 'kort', 'navn', 'nokkel', 'publisert', 'status'])
  })
})

describe('laboratorieanalyser', () => {
  beforeAll(async () => {
    const synk = (await db.query<{ id: number }>("insert into farmakologiportalen.synkroniseringer (status, avsluttet_kl) values ('fullfort', now()) returning id")).rows[0]!.id
    const rad = (tabell: string, fp_id: string, data: Json, utgatt = false) =>
      db.query(
        `insert into farmakologiportalen.${tabell} (fp_id, data, hash, sist_sett_synk, utgatt_kl) values ($1, $2, 'x', $3, ${utgatt ? 'now()' : 'null'})`,
        [fp_id, data, synk],
      )
    await rad('institusjon', '75', { navn: 'Syntetisk sykehus' })
    await rad('laboratorium', '76', { navn: 'Syntetisk lab', aktiv: true, institusjon: 'Syntetisk sykehus', institusjon_id: '75' })
    await rad('laboratorium', '77', { navn: 'Annen lab', aktiv: true, institusjon: 'Syntetisk sykehus', institusjon_id: '75' })
    await rad('komponent', 'k1', { navn: 'Alfamid', cas: '1-1-1' })
    await rad('komponent', 'k2', { navn: 'Betamid', cas: null })
    const analyse = (id: string, komponent: string, lab: string, status: string, synlighet: string | null, utgatt = false) =>
      rad('analyse', id, { navn: `Analyse ${id}`, kode: `K${id}`, status, synlighet, komponent_id: komponent, laboratorium_id: lab, provemateriale: { original: 'Serum' } }, utgatt)
    await analyse('a1', 'k1', '76', 'active', 'false')
    await analyse('a2', 'k2', '76', 'discontinued', 'false')
    await analyse('a3', 'k2', '76', 'active', 'hidden')
    await analyse('a4', 'k1', '76', 'active', 'false', true)
    await analyse('a5', 'k2', '77', 'active', 'false')
  })

  it('lister laboratoriene uten argumenter', async () => {
    const svar = await agent<{ laboratorier: Json[] }>(kontrollor, 'laboratorieanalyser')
    expect(svar.laboratorier).toEqual([
      { id: '77', navn: 'Annen lab', institusjon: 'Syntetisk sykehus', aktiv: true, analyser: 1 },
      { id: '76', navn: 'Syntetisk lab', institusjon: 'Syntetisk sykehus', aktiv: true, analyser: 3 },
    ])
  })

  it('gir de aktive og synlige analysene ved ett laboratorium, med komponenten og prøvematerialet', async () => {
    const svar = await agent<{ laboratorium: Json; utvalg: string; analyser: Json[]; kilde: Json }>(kurator, 'laboratorieanalyser', { laboratorium: '76' })
    expect(svar.laboratorium).toEqual({ id: '76', navn: 'Syntetisk lab', institusjon: 'Syntetisk sykehus', aktiv: true })
    expect(svar.kilde).toMatchObject({ navn: 'Farmakologiportalen' })
    expect(svar.utvalg).toBe('aktive og synlige')
    expect(svar.analyser).toEqual([
      { id: 'a1', navn: 'Analyse a1', kode: 'Ka1', status: 'active', synlighet: 'false', provemateriale: 'Serum', komponent: { id: 'k1', navn: 'Alfamid', cas: '1-1-1' } },
    ])
  })

  it('tar med de inaktive og skjulte med alle, men aldri en analyse portalen har tatt bort', async () => {
    const svar = await agent<{ analyser: { id: string }[] }>(kurator, 'laboratorieanalyser', { laboratorium: '76', alle: true })
    expect(svar.analyser.map((a) => a.id)).toEqual(['a1', 'a2', 'a3'])
  })

  it('avviser et laboratorium som ikke finnes eller ikke er en ID', async () => {
    expect((await feilFra(() => agent(kurator, 'laboratorieanalyser', { laboratorium: '999' })))?.code).toBe('PT404')
    expect((await feilFra(() => agent(kurator, 'laboratorieanalyser', { laboratorium: 'SSE' })))?.code).toBe('22023')
  })
})
