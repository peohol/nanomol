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
    for (const s of svar.fagsider) expect(Object.keys(s).sort()).toEqual(['fest', 'kategorier', 'kort', 'navn', 'nokkel', 'publisert', 'status'])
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

/* --- FEST-oppslaget og koblingen ved opprettelsen (#960) --------------------------- */

/**
 * En syntetisk FEST-kopi med ID-ene og navnene fra FEST, for stoffene der
 * navnelikhet ikke er nok: litium (preparatene står på saltene av litiumion),
 * valproat (natriumvalproat er salt av valproinsyre), eslikarbazepin (Zebinix
 * står på acetatet, ikke på den navnelike oppføringen), ketamin og esketamin
 * (to virkestoff på én side), retigabin (riktig kobling, men ingen preparater)
 * og fosfenytoin (et eget virkestoff, ikke et salt av fenytoin).
 */
const FEST = {
  lakosamid: 'ID_99090935-9315-402B-94D3-AD01CA65E867',
  retigabin: 'ID_B959B82F-DAF7-447F-9D49-3E14044F188B',
  eslikarbazepinacetat: 'ID_6FE4D01F-D419-459A-804A-AC79011BC5BC',
  eslikarbazepin: 'ID_BAE89178-78AE-4F67-A16A-53C2E27BAD93',
  litium: 'ID_CB16C350-EA45-45E8-ABB7-BB819C4F9244',
  litiumion: 'ID_36AEA22F-E6BC-4CF0-9A3F-2E9341A7B5F6',
  litiumkarbonat: 'ID_3E022C35-E846-42EA-92E4-D7910F4D8579',
  valproinsyre: 'ID_A61E2EDC-D6B4-4E52-89F4-3D10F0E03E38',
  natriumvalproat: 'ID_3B91EEAB-2982-4D3E-AEB1-39800F8C6672',
  ketamin: 'ID_BE99AE1B-6C05-4E5F-A879-E7251B67947B',
  esketamin: 'ID_6C27065E-76FB-4EEA-B045-DE70AB6D7A06',
  fenytoin: 'ID_009F9FE6-F548-46A5-89EB-26B4D3CBDF23',
  fosfenytoin: 'ID_28BED7E1-1C6E-48C7-8140-8086B23F02C9',
  utgatt: 'ID_00000000-0000-4000-8000-000000000001',
  mangler: 'ID_00000000-0000-4000-8000-000000000002',
} as const

interface Treff {
  id: string
  navn: string
  navn_engelsk: string | null
  utgatt: boolean
  salt_av: string[]
  moderstoff: { id: string; navn: string }[]
  salter: { id: string; navn: string }[]
  preparater: number
  preparatnavn: string[]
  treff_pa: string[]
}

interface Festtilstand {
  status: string
  begrunnelse?: string
  virkestoff: { fest_id: string; navn: string; preparater?: number; utgatt?: boolean }[]
}

type FagsideMedFest = Fagside & { fest: Festtilstand | null; kobling?: string; gren?: Json }

describe('FEST', () => {
  const sok = (data: Json) => agent<{ kilde: { navn: string; kontrollert_kl: string | null }; treff: Treff[] }>(kurator, 'sok_virkestoff', data)
  const ny = (data: Json) => agent<FagsideMedFest>(kurator, 'ny_fagside', data)
  const endringer = async () => (await kall.fasit<{ n: number }>('select count(*)::int as n from public.innholdsendringer'))[0]!.n

  beforeAll(async () => {
    const synk = (
      await db.query<{ id: number }>("insert into legemiddeldata.synkroniseringer (kilde, status, avsluttet_kl) values ('FEST', 'fullfort', now()) returning id")
    ).rows[0]!.id
    const virkestoff = (id: string, navn: string, engelsk: string, salter: string[] = [], utgatt = false) =>
      db.query(
        `insert into legemiddeldata.virkestoff (fest_id, data, hash, forst_sett_kl, sist_endret_kl, sist_sett_synk, utgatt_kl)
         values ($1, $2, 'x', now(), now(), $3, ${utgatt ? 'now()' : 'null'})`,
        [id, { navn, navn_engelsk: engelsk, salter }, synk],
      )
    const merkevare = (id: string, varenavn: string, virkestoff: string) =>
      db.query(
        `insert into legemiddeldata.merkevare (fest_id, data, hash, forst_sett_kl, sist_endret_kl, sist_sett_synk)
         values ($1, $2, 'x', now(), now(), $3)`,
        [id, { varenavn, virkestoff_med_styrke: [], virkestoff_uten_styrke: [virkestoff] }, synk],
      )
    await virkestoff(FEST.lakosamid, 'Lakosamid', 'Lacosamide')
    await virkestoff(FEST.retigabin, 'Retigabin', 'Retigabine')
    await virkestoff(FEST.eslikarbazepinacetat, 'Eslikarbazepinacetat', 'Eslicarbazepine acetate')
    await virkestoff(FEST.eslikarbazepin, 'Eslikarbazepin', 'Eslicarbazepine')
    await virkestoff(FEST.litium, 'Litium', 'Lithium')
    await virkestoff(FEST.litiumion, 'Litiumion', 'Lithium ion', [FEST.litiumkarbonat])
    await virkestoff(FEST.litiumkarbonat, 'Litiumkarbonat', 'Lithium carbonate')
    await virkestoff(FEST.valproinsyre, 'Valproinsyre', 'Valproic acid', [FEST.natriumvalproat])
    await virkestoff(FEST.natriumvalproat, 'Natriumvalproat', 'Sodium valproate')
    await virkestoff(FEST.ketamin, 'Ketamin', 'Ketamine')
    await virkestoff(FEST.esketamin, 'Esketamin', 'Esketamine')
    await virkestoff(FEST.fenytoin, 'Fenytoin', 'Phenytoin')
    await virkestoff(FEST.fosfenytoin, 'Fosfenytoin', 'Fosphenytoin')
    await virkestoff(FEST.utgatt, 'Utgåttamid', 'Expiramide', [], true)
    await merkevare('ID_10000000-0000-4000-8000-000000000001', 'Vimpat', FEST.lakosamid)
    await merkevare('ID_10000000-0000-4000-8000-000000000002', 'Lacosamide Accord', FEST.lakosamid)
    await merkevare('ID_10000000-0000-4000-8000-000000000003', 'Zebinix', FEST.eslikarbazepinacetat)
    await merkevare('ID_10000000-0000-4000-8000-000000000004', 'Lithionit', FEST.litiumkarbonat)
    await merkevare('ID_10000000-0000-4000-8000-000000000005', 'Orfiril', FEST.natriumvalproat)
    await merkevare('ID_10000000-0000-4000-8000-000000000006', 'Ketalar', FEST.ketamin)
    await merkevare('ID_10000000-0000-4000-8000-000000000007', 'Spravato', FEST.esketamin)
    await merkevare('ID_10000000-0000-4000-8000-000000000008', 'Pro-Epanutin', FEST.fosfenytoin)
  })

  describe('sok_virkestoff', () => {
    it('finner virkestoffet med norsk og engelsk navn, med preparatene og når kopien ble kontrollert', async () => {
      const norsk = await sok({ sok: 'lakosamid' })
      expect(norsk.kilde.navn).toBe('FEST')
      expect(norsk.kilde.kontrollert_kl).not.toBeNull()
      expect(norsk.treff).toEqual([
        {
          id: FEST.lakosamid,
          navn: 'Lakosamid',
          navn_engelsk: 'Lacosamide',
          utgatt: false,
          salt_av: [],
          moderstoff: [],
          salter: [],
          preparater: 2,
          preparatnavn: ['Lacosamide Accord', 'Vimpat'],
          treff_pa: ['lakosamid'],
        },
      ])
      expect((await sok({ sok: 'Lacosamide' })).treff.map((t) => t.id)).toEqual([FEST.lakosamid])
    })

    it('gir alle treffene når navnet er tvetydig, så preparatdekningen kan avgjøre: eslikarbazepin', async () => {
      const { treff } = await sok({ sok: 'eslikarbazepin' })
      expect(treff.map((t) => [t.navn, t.preparater, t.moderstoff.length])).toEqual([
        ['Eslikarbazepin', 0, 0],
        ['Eslikarbazepinacetat', 1, 0],
      ])
    })

    it('sier hvilke stoffer som er salt av hva: litium og valproat', async () => {
      const litium = (await sok({ sok: 'litium' })).treff
      expect(litium.map((t) => t.navn)).toEqual(['Litium', 'Litiumion', 'Litiumkarbonat'])
      expect(litium.find((t) => t.navn === 'Litium')).toMatchObject({ preparater: 0, salter: [] })
      expect(litium.find((t) => t.navn === 'Litiumion')).toMatchObject({ preparater: 1, preparatnavn: ['Lithionit'], salter: [{ id: FEST.litiumkarbonat, navn: 'Litiumkarbonat' }] })
      expect(litium.find((t) => t.navn === 'Litiumkarbonat')).toMatchObject({ salt_av: ['Litiumion'], moderstoff: [{ id: FEST.litiumion, navn: 'Litiumion' }] })
      const valproat = (await sok({ sok: ['valproinsyre', 'natriumvalproat'] })).treff
      expect(valproat.find((t) => t.navn === 'Valproinsyre')).toMatchObject({ preparater: 1, treff_pa: ['valproinsyre'] })
      expect(valproat.find((t) => t.navn === 'Natriumvalproat')).toMatchObject({ moderstoff: [{ id: FEST.valproinsyre, navn: 'Valproinsyre' }] })
    })

    it('søker på flere navn samtidig, og holder fosfenytoin for seg, ikke som et salt av fenytoin', async () => {
      const ketamin = (await sok({ sok: ['ketamin', 'Esketamine'] })).treff
      expect(ketamin.map((t) => t.navn)).toEqual(['Esketamin', 'Ketamin'])
      expect(ketamin.find((t) => t.navn === 'Esketamin')!.treff_pa.sort()).toEqual(['esketamin', 'esketamine', 'ketamin'].filter((s) => s !== 'esketamin').concat('esketamine').filter((s, i, a) => a.indexOf(s) === i).sort())
      const fosfenytoin = (await sok({ sok: 'fosfenytoin' })).treff
      expect(fosfenytoin).toEqual([expect.objectContaining({ id: FEST.fosfenytoin, moderstoff: [], salt_av: [] })])
      expect((await sok({ sok: 'fenytoin' })).treff.map((t) => t.navn)).toEqual(['Fenytoin', 'Fosfenytoin'])
    })

    it('gir ingenting for et navn som mangler, slår opp ID-er, og tar bare med utgåtte på forespørsel', async () => {
      expect((await sok({ sok: 'finnesikkeamid' })).treff).toEqual([])
      expect((await sok({ fest_id: [FEST.retigabin, FEST.mangler] })).treff).toEqual([
        expect.objectContaining({ id: FEST.retigabin, preparater: 0, treff_pa: ['fest_id'] }),
      ])
      expect((await sok({ fest_id: FEST.utgatt })).treff).toEqual([])
      expect((await sok({ fest_id: FEST.utgatt, med_utgatte: true })).treff).toEqual([expect.objectContaining({ id: FEST.utgatt, utgatt: true })])
    })

    it('er for alle agentene og administratorene, og avviser et tomt eller for kort søk', async () => {
      expect((await agent<{ treff: Treff[] }>(kontrollor, 'sok_virkestoff', { sok: 'retigabin' })).treff).toHaveLength(1)
      expect((await adm<{ treff: Treff[] }>('sok_virkestoff', { sok: 'retigabin' })).treff).toHaveLength(1)
      expect((await feilFra(() => sok({})))?.code).toBe('22023')
      expect((await feilFra(() => sok({ sok: 'a' })))?.code).toBe('22023')
      expect((await feilFra(() => sok({ sok: Array.from({ length: 11 }, (_, i) => `navn${i}`) })))?.code).toBe('22023')
    })
  })

  describe('ny_fagside med fest', () => {
    it('lager siden og koblingen samlet, publisert, som én endring på agenten', async () => {
      const for_ = await endringer()
      const svar = await ny({ navn: 'Lakosamid', kategori: 'Antiepileptika', fest: { fest_id: [FEST.lakosamid] } })
      expect(svar).toMatchObject({ nokkel: 'lakosamid', publisert: true, laget: true, kobling: 'laget', kort: 1 })
      expect(svar.fest).toEqual({ status: 'koblet', virkestoff: [{ fest_id: FEST.lakosamid, navn: 'Lakosamid', preparater: 2, utgatt: false }] })
      expect(await endringer()).toBe(for_ + 1)
      const [side] = await kall.fasit<{ s: { elementer: { innhold: { panel: string; elementtype: string; data: Json } }[] } }>(`select public.les_stoff('lakosamid', 'publisert') as s`)
      expect(side!.s.elementer.map((e) => e.innhold)).toEqual([
        expect.objectContaining({ panel: 'preparater', elementtype: 'legemiddelkobling', data: { virkestoff: [{ fest_id: FEST.lakosamid, navn: 'Lakosamid' }] } }),
      ])
    })

    it('endrer ingenting når kallet gjentas, og aldri en kobling som står', async () => {
      const for_ = await endringer()
      expect(await ny({ navn: 'Lakosamid', fest: { fest_id: FEST.lakosamid } })).toMatchObject({ alt_lagret: true, kobling: 'uendret' })
      expect(await ny({ navn: 'Lakosamid' })).toMatchObject({ alt_lagret: true, fest: { status: 'koblet' } })
      expect(await feilFra(() => ny({ navn: 'Lakosamid', fest: { fest_id: [FEST.retigabin] } }))).toMatchObject({ code: '22023', message: expect.stringContaining('alt koblet til Lakosamid') })
      expect(await feilFra(() => ny({ navn: 'Lakosamid', fest: { status: 'ingen_i_fest', begrunnelse: 'Feil' } }))).toMatchObject({ code: '22023' })
      expect(await endringer()).toBe(for_)
    })

    it('kobler retigabin selv om FEST ikke har preparater', async () => {
      const svar = await ny({ navn: 'Retigabin', fest: { fest_id: [FEST.retigabin] } })
      expect(svar.fest).toEqual({ status: 'koblet_uten_preparater', virkestoff: [{ fest_id: FEST.retigabin, navn: 'Retigabin', preparater: 0, utgatt: false }] })
    })

    it('kobler ketaminsiden til to virkestoff, i rekkefølgen de står', async () => {
      const svar = await ny({ navn: 'Ketamin', fest: { fest_id: [FEST.ketamin, FEST.esketamin] } })
      expect(svar.fest!.virkestoff.map((v) => v.navn)).toEqual(['Ketamin', 'Esketamin'])
    })

    it('avviser salter, utgåtte, ukjente og ufullstendige koblinger, uten å lage noe', async () => {
      const for_ = await endringer()
      const feil = (fest: Json, navn = 'Avvisamid') => feilFra(() => ny({ navn, fest }))
      expect(await feil({ fest_id: [FEST.litiumkarbonat] })).toMatchObject({ code: '22023', message: expect.stringContaining('salt eller en ester av Litiumion') })
      expect(await feil({ fest_id: [FEST.natriumvalproat] })).toMatchObject({ code: '22023', message: expect.stringContaining('Valproinsyre') })
      expect(await feil({ fest_id: [FEST.utgatt] })).toMatchObject({ code: '22023', message: expect.stringContaining('utgått') })
      expect(await feil({ fest_id: [FEST.ketamin, FEST.mangler] })).toMatchObject({ code: '22023', message: expect.stringContaining('finnes ikke i FEST-kopien') })
      expect(await feil({ fest_id: [FEST.ketamin, FEST.ketamin] })).toMatchObject({ code: '22023' })
      expect(await feil({ fest_id: ['id_99090935-9315-402b-94d3-ad01ca65e867'] })).toMatchObject({ code: '22023' })
      expect(await feil({ fest_id: [] })).toMatchObject({ code: '22023' })
      expect(await feil({ fest_id: [FEST.ketamin], status: 'ingen_i_fest', begrunnelse: 'x' })).toMatchObject({ code: '22023' })
      expect(await feil({ status: 'ingen_i_fest' })).toMatchObject({ code: '22023' })
      expect(await feil({ status: 'kanskje', begrunnelse: 'x' })).toMatchObject({ code: '22023' })
      // Uten status, eller med en tom, er det ingen vurdering.
      expect(await feil({ begrunnelse: 'x' })).toMatchObject({ code: '22023' })
      expect(await feil({ status: null, begrunnelse: 'x' })).toMatchObject({ code: '22023' })
      expect(await feil({ status: '', begrunnelse: 'x' })).toMatchObject({ code: '22023' })
      expect(await fagside('avvisamid')).toBeUndefined()
      expect(await endringer()).toBe(for_)
    })

    it('tar vare på en vurdering uten kobling, og erstatter den med koblingen når den kommer', async () => {
      const ingen = await ny({ navn: 'Ingenamid', fest: { status: 'ingen_i_fest', begrunnelse: 'Metabolitt uten egne preparater.' } })
      expect(ingen.fest).toEqual({ status: 'ingen_i_fest', begrunnelse: 'Metabolitt uten egne preparater.', virkestoff: [] })
      const vurderes = await ny({ navn: 'Eslikarbazepin', fest: { status: 'trenger_vurdering', begrunnelse: 'To oppføringer i FEST.' } })
      expect(vurderes.fest).toMatchObject({ status: 'trenger_vurdering' })
      const koblet = await ny({ navn: 'Eslikarbazepin', fest: { fest_id: [FEST.eslikarbazepinacetat] } })
      expect(koblet).toMatchObject({ kobling: 'oppdatert', fest: { status: 'koblet', virkestoff: [{ navn: 'Eslikarbazepinacetat' }] } })
    })

    it('kobler en side som finnes uten kobling, og sier fra om en aktiv gren som må oppdateres', async () => {
      await ny({ navn: 'Grenamid' })
      expect((await fagside('grenamid'))!).toMatchObject({ fest: { status: 'ikke_vurdert', virkestoff: [] } })
      const gren = await agent<{ id: string }>(kurator, 'apne', { stoff: 'grenamid', formaal: 'De novo', art: 'de_novo' })
      const svar = await ny({ navn: 'Grenamid', fest: { fest_id: [FEST.lakosamid] } })
      expect(svar).toMatchObject({ kobling: 'laget', laget: false, gren: { id: gren.id, status: 'arbeid', har_kobling: false, merknad: expect.stringContaining('oppdater_grunnlag') } })
      // Grenen bygger nå på en eldre versjon, og oppdateres med den vanlige handlingen.
      expect(await agent(kurator, 'oppdater_grunnlag', { gren: gren.id })).toMatchObject({ status: 'arbeid' })
    })

    it('rører ikke koblingen når den aktive grenen har sitt eget koblingskort', async () => {
      await ny({ navn: 'Kortamid' })
      const [{ id: side }] = (await kall.fasit<{ id: string }>(`select objekt_id as id from public.infosider where slug = 'kortamid' and tilstand = 'publisert'`)) as [{ id: string }]
      const gren = await agent<{ id: string }>(kurator, 'apne', { stoff: 'kortamid', formaal: 'De novo', art: 'de_novo' })
      const innhold = { infoside: side, panel: 'preparater', posisjon: 0, elementtype: 'legemiddelkobling', data: { virkestoff: [{ fest_id: FEST.lakosamid, navn: 'Lakosamid' }] }, referanser: [] }
      await agent(kurator, 'skriv', { gren: gren.id, forventet_revisjon: 0, melding: 'Kobling', endringer: [{ ny: 'innholdselement', innhold }] })
      const forsok = (fest: Json) => feilFra(() => ny({ navn: 'Kortamid', fest }))
      expect(await forsok({ fest_id: [FEST.lakosamid] })).toMatchObject({ code: 'PT409', message: expect.stringContaining('eget koblingskort') })
      expect(await forsok({ status: 'trenger_vurdering', begrunnelse: 'Syntetisk.' })).toMatchObject({ code: 'PT409' })
      // Ingenting er skrevet: siden står uten kobling, og grenen bygger fortsatt på den siste versjonen.
      expect((await fagside('kortamid'))!).toMatchObject({ fest: { status: 'ikke_vurdert' } })
      expect(await feilFra(() => agent(kurator, 'oppdater_grunnlag', { gren: gren.id }))).toMatchObject({ code: '22023' })
    })

    it('holder den samme regelen for koblingen når den lagres i appen', async () => {
      const [{ id }] = (await kall.fasit<{ id: string }>(`select objekt_id as id from public.infosider where slug = 'testamid' and tilstand = 'publisert'`)) as [{ id: string }]
      const kort = (data: Json) => kall.opprett('innholdselement', { infoside: id, panel: 'preparater', posisjon: 0, elementtype: 'legemiddelkobling', data, referanser: [] } as never)
      expect(await feilFra(() => kort({ virkestoff: [{ fest_id: FEST.litiumkarbonat, navn: 'Litiumkarbonat' }] }))).toMatchObject({ code: '22023', message: expect.stringContaining('Litiumion') })
      expect(await feilFra(() => kort({ virkestoff: [{ fest_id: FEST.litiumion, navn: 'Litium' }] }))).toMatchObject({ code: '22023', message: expect.stringContaining('«Litiumion»') })
      expect(await feilFra(() => kort({ virkestoff: [], vurdering: { status: 'ingen_i_fest' } }))).toMatchObject({ code: '22023' })
      for (const vurdering of [{ begrunnelse: 'x' }, { status: null, begrunnelse: 'x' }, { status: '', begrunnelse: 'x' }]) {
        expect(await feilFra(() => kort({ virkestoff: [], vurdering }))).toMatchObject({ code: '22023' })
      }
      expect(await feilFra(() => kort({ virkestoff: [{ fest_id: FEST.litiumion, navn: 'Litiumion' }] }))).toBeNull()
    })

    it('sier i fagsider hvordan koblingen står for hver side', async () => {
      const { fagsider } = await agent<{ fagsider: FagsideMedFest[] }>(kontrollor, 'fagsider')
      const status = Object.fromEntries(fagsider.filter((s) => s.fest).map((s) => [s.nokkel, s.fest!.status]))
      expect(status).toMatchObject({ lakosamid: 'koblet', retigabin: 'koblet_uten_preparater', ingenamid: 'ingen_i_fest', eslikarbazepin: 'koblet', grenamid: 'koblet', loggamid: 'ikke_vurdert' })
      expect(fagsider.find((s) => s.nokkel === 'slettamid')).toMatchObject({ publisert: true })
    })
  })
})
