/**
 * Fagsidene for virkestoffene SSE analyserer og som manglet side (#868): migrasjonen
 * `sse_fagsider`, kjørt på toppen av alle de andre migrasjonene, slik den vil
 * kjøre i produksjonen. At sidene blir publisert uten faginnhold og ikke
 * kuratert, under «Antiepileptika» i stoffregisteret; at den aldri lager en
 * side som finnes fra før; at alt som fantes, står urørt; at endringen føres på
 * agenten; og at den ikke gjør noe når den kjøres igjen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { STOFFREGISTER, stoffslug } from '../domain/stoffregister'
import { erklaringsfeil } from '../faginnhold/endringserklaering'
import { lagFaginnholdsleser, type Faginnholdsleser } from '../faginnhold/lesing'
import { FAGSIDEIMPORTER, nyeFagsiderSql, SSE_FAGSIDER, TIL_KURATERING_FAGSIDEKILDE } from '../faginnhold/nyefagsider'
import { byggSidemodell, harFaginnhold } from '../faginnhold/stoffside'
import { faginnholdskall, kjorMigrasjoner, migrasjonsfiler, nyDatabase, opprettBruker, type Faginnholdskall } from './hjelp/testdatabase'

const MIGRASJONER = migrasjonsfiler()
const SIDER = MIGRASJONER.find((f) => f.endsWith('_sse_fagsider.sql'))!
const tekst = (fil: string) => readFileSync(new URL(`../../supabase/migrations/${fil}`, import.meta.url), 'utf8')
const utenErklaring = (sql: string) => sql.replace(/^select intern\.endring_start\(.*\);\n/m, '')

const NOKLER = SSE_FAGSIDER.map((s) => stoffslug(s.navn))
/** Har en upublisert side fra før: den skal ikke få en til. */
const FINNES = 'pregabalin'
const NYE = NOKLER.filter((n) => n !== FINNES)

describe('sidene', () => {
  it('er de 17 Peder bestilte, uten fosfenytoin, alle under «Antiepileptika»', () => {
    expect(SSE_FAGSIDER).toHaveLength(17)
    expect(NOKLER).not.toContain('fosfenytoin')
    for (const s of SSE_FAGSIDER) expect([...s.kategori], s.navn).toEqual(['Antiepileptika'])
  })

  it('står i stoffregisterfilen med det samme navnet, og fosfenytoin finner fenytoinsiden', () => {
    for (const s of SSE_FAGSIDER) expect(STOFFREGISTER.kanonisk(s.navn)?.navn, s.navn).toBe(s.navn)
    expect(STOFFREGISTER.kanonisk('fosfenytoin')?.slug).toBe('fenytoin')
  })

  it('er migrasjonen importen gir, sist på main, med agenten oppgitt', () => {
    const import_ = FAGSIDEIMPORTER.find((i) => i.migrasjon === 'sse_fagsider')!
    expect(import_.beholdPlassering).toBeUndefined()
    expect(import_.registerrett).toBe(true)
    expect(utenErklaring(tekst(SIDER))).toBe(nyeFagsiderSql(SSE_FAGSIDER, 'peohol', TIL_KURATERING_FAGSIDEKILDE, { registerrett: true }))
    expect(tekst(SIDER)).toContain('intern.har_registerrett(p.id)')
    expect(erklaringsfeil(SIDER, tekst(SIDER))).toEqual([])
  })
})

describe('i databasen', () => {
  let db: PGlite
  let kall: Faginnholdskall
  let leser: Faginnholdsleser
  let bruker: string
  let foran: { revisjoner: string[]; tilstander: string[]; plasseringer: string[] }

  const rader = async (sql: string) => (await db.query<{ r: string }>(sql)).rows.map((x) => x.r)
  const bilde = async () => ({
    revisjoner: await rader("select o.objekt_id || '/' || o.revisjon || '/' || o.innhold::text as r from public.objektrevisjoner o order by 1"),
    tilstander: await rader("select t.objekt_id || '/' || t.tilstand || '/' || t.revisjon as r from public.objekttilstander t order by 1"),
    plasseringer: await rader("select p.stoff || '/' || p.kategori_id as r from public.stoffplasseringer p order by 1"),
  })

  beforeAll(async () => {
    const forrige = MIGRASJONER[MIGRASJONER.indexOf(SIDER) - 1]!
    db = await nyDatabase({ til: forrige })
    const admin = await opprettBruker(db, { brukernavn: 'peohol', fornavn: 'Rita', etternavn: 'Redaktør', rolle: 'admin', systemarkitekt: true })
    bruker = await opprettBruker(db, { brukernavn: 'leser', fornavn: 'Lars', etternavn: 'Leser', rolle: 'user' })
    kall = faginnholdskall(db, admin)
    leser = lagFaginnholdsleser(kall.klientFor(bruker))
    // En upublisert side for ett av stoffene, laget i appen før migrasjonen.
    await kall.opprett('infoside', { navn: 'Pregabalin', slug: FINNES })
    foran = await bilde()
    await kjorMigrasjoner(db, { bare: [SIDER] })
  }, 240_000)

  it('lager hver ny side publisert, med navnet og nøkkelen, uten faginnhold', async () => {
    for (const nokkel of NYE) {
      const navn = SSE_FAGSIDER.find((s) => stoffslug(s.navn) === nokkel)!.navn
      const side = await leser.lesStoffside(nokkel, 'publisert')
      expect(side.infoside?.innhold, nokkel).toEqual({ navn })
      expect(side.infoside?.kilde, nokkel).toBe(TIL_KURATERING_FAGSIDEKILDE)
      expect(side.elementer, nokkel).toEqual([])
      expect(harFaginnhold(byggSidemodell(side)), nokkel).toBe(false)
    }
  })

  it('lager ingen ny side for et stoff som alt har en', async () => {
    const sider = await kall.fasit<{ tilstand: string }>('select tilstand from public.infosider where slug = $1', [FINNES])
    expect(sider).toEqual([{ tilstand: 'utkast' }])
  })

  it('legger de nye sidene under «Antiepileptika»', async () => {
    const plassert = await kall.fasit<{ stoff: string; kategori: string }>(
      `select p.stoff, k.navn as kategori from public.stoffplasseringer p
       join public.stoffkategorier k on k.id = p.kategori_id where p.stoff = any($1) order by p.stoff`,
      [NOKLER],
    )
    expect(plassert).toEqual(NYE.map((stoff) => ({ stoff, kategori: 'Antiepileptika' })))
  })

  it('er ikke kuratert', async () => {
    const kurateringer = await kall.rpc<{ les_kurateringer: { stoff: string }[] }>(bruker, 'les_kurateringer', {})
    expect(kurateringer.les_kurateringer.filter((k) => NOKLER.includes(k.stoff))).toEqual([])
  })

  it('lar alt som fantes, stå urørt', async () => {
    const etter = await bilde()
    expect(etter.revisjoner.filter((r) => foran.revisjoner.includes(r))).toEqual(foran.revisjoner)
    expect(etter.tilstander.filter((r) => foran.tilstander.includes(r))).toEqual(foran.tilstander)
    expect(etter.plasseringer.filter((r) => foran.plasseringer.includes(r))).toEqual(foran.plasseringer)
  })

  it('fører sidene i endringsloggen på Claude Code, med migrasjonen', async () => {
    const endringer = await kall.fasit<{ agent: string }>('select agent from public.innholdsendringer where migrasjon = $1', [SIDER])
    expect(endringer).toEqual([{ agent: 'claude-code' }])
  })

  it('gjør ingenting når den kjøres en gang til', async () => {
    const for_ = await bilde()
    await kjorMigrasjoner(db, { bare: [SIDER] })
    expect(await bilde()).toEqual(for_)
  })
})

describe('uten en administrator som kan endre registeret', () => {
  it('hopper over i stedet for å stoppe, når kontoen finnes uten medlemskap og systemrolle', async () => {
    const forrige = MIGRASJONER[MIGRASJONER.indexOf(SIDER) - 1]!
    const db = await nyDatabase({ til: forrige })
    const admin = await opprettBruker(db, { brukernavn: 'peohol', fornavn: 'Rita', etternavn: 'Redaktør', rolle: 'admin' })
    await db.query(`update public.medlemskap set status = 'deaktivert', til = greatest(fra, now()) where bruker_id = $1`, [admin])
    await kjorMigrasjoner(db, { bare: [SIDER] })
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.infosider where slug = any($1)', [NOKLER])
    expect(rows[0]!.n).toBe(0)
  }, 240_000)
})
