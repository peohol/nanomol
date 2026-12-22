/**
 * «Gi bort vakten» og «Bytt vakt» slått på i OUS Klinisk farmakologi (#1242,
 * docs/personal-pilot.md §1.13): migrasjonen
 * `*_personal_vaktforesporsler_aktivering.sql`, kjørt mot testdatabasen der
 * fagmiljø A er `ous-klinisk-farmakologi` (persongalleriet), etter
 * pilotmigrasjonene. Alle kjøres bare i produksjonen ellers
 * (`BARE_I_PRODUKSJON`).
 *
 * Prøver at funksjonen får godkjenningen og står `på` i akkurat dette
 * fagmiljøet, med begrunnelsen i tilgangsloggen; at medlemmene der får
 * forespørslene, uten prøvehjelpen, mens andre fagmiljøer står uten; at den
 * bare virker når kalenderen er i ordinær bruk; og at den aldri endrer en
 * bryter som alt er satt og tåler å kjøres på nytt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, migrasjon, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const FUNKSJON = 'personal-vaktforesporsler'
const GRUNN = '#1242: vaktforespørslene, Peders ja 22.12.2026'
const MINE = 'select public.personal_vaktforesporsler($1)'
const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_vaktforesporsler_aktivering')))
const tilstand = async (fagmiljo: string) =>
  (await p.db.query<{ t: string }>('select intern.funksjonstilstand($1, $2) as t', [FUNKSJON, fagmiljo])).rows[0]!.t
const godkjent = async (fagmiljo: string) =>
  (await p.db.query('select 1 from public.funksjonsgodkjenninger where funksjon = $1 and fagmiljo_id = $2', [FUNKSJON, fagmiljo])).rows.length === 1
const loggen = async () =>
  (
    await p.db.query<{ handling: string }>(
      `select handling from public.tilgangslogg
       where fagmiljo_id = $1 and grunn = $2 and handling in ('funksjonsbrytere.insert', 'funksjonsgodkjenninger.insert') order by id`,
      [A, GRUNN],
    )
  ).rows.map((r) => r.handling)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  // Uten kalenderen i ordinær bruk slås ingenting på: ikke før piloten, og ikke i trinn A.
  await kjor()
  expect(await tilstand(A)).toBe('av')
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_aktiviteter')))
  await kjor()
  expect(await tilstand(A)).toBe('av')
  expect(await godkjent(A)).toBe(false)
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_trinn_b')))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('vaktforespørslene i OUS Klinisk farmakologi (#1242)', () => {
  it('står av for medlemmene før migrasjonen', async () => {
    expect(await p.feilkode('vanligA', MINE, [A])).toBe('P0002')
  })

  it('godkjenner funksjonen og slår den på i akkurat dette fagmiljøet, med begrunnelsen i loggen', async () => {
    const sandkasse = await tilstand(p.S)
    await kjor()
    expect(await tilstand(A)).toBe('på')
    expect(await godkjent(A)).toBe(true)
    expect(await tilstand(B)).toBe('av')
    expect(await godkjent(B)).toBe(false)
    expect(await tilstand(p.S)).toBe(sandkasse)
    expect(await loggen()).toEqual(['funksjonsgodkjenninger.insert', 'funksjonsbrytere.insert'])
  })

  it('gir medlemmene der forespørslene, uten prøvehjelpen, og ingen andre', async () => {
    for (const person of ['vanligA', 'adminA'] as const)
      expect(await p.kall(person, MINE, [A]), person).toMatchObject({ innkommende: [], utgaende: [], testmiljo: false })
    for (const person of ['avsluttetA', 'vanligB', 'adminB', 'utenMedlemskap'] as const) expect(await p.feilkode(person, MINE, [A]), person).not.toBeNull()
    expect(await p.feilkode('vanligB', MINE, [B])).toBe('P0002')
  })

  it('tåler å kjøres på nytt, og slår den ikke på igjen når den er slått av', async () => {
    await kjor()
    expect(await loggen()).toHaveLength(2)
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'av', 'Test av vaktforespørslene')`, [FUNKSJON, A])
    await kjor()
    expect(await tilstand(A)).toBe('av')
  })
})
