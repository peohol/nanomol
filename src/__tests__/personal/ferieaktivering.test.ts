/**
 * Ferieplanleggingen slått på i OUS Klinisk farmakologi (#1041,
 * docs/personal-pilot.md §1.12): migrasjonen `*_personal_ferie_aktivering.sql`,
 * kjørt mot testdatabasen der fagmiljø A er `ous-klinisk-farmakologi`
 * (persongalleriet), etter pilotmigrasjonene. Alle kjøres bare i produksjonen
 * ellers (`BARE_I_PRODUKSJON`).
 *
 * Prøver at funksjonen får godkjenningen og står `på` i akkurat dette
 * fagmiljøet, med begrunnelsen i tilgangsloggen; at oppsettet får
 * ferieplanleggingen slik ferie.ts beskriver den (som Sandkasse); at bare den
 * lokale administratoren der kan peke ut en ferieansvarlig, og bare den
 * ferieansvarlige ser ønskene, mens andre fagmiljøer står uten; at den bare
 * virker når kalenderen er i ordinær bruk; og at den aldri endrer en bryter
 * som alt er satt og tåler å kjøres på nytt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { withTimeOffApproval, withVacationPlanning } from '@delt/personal/ferie'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, grunnlag, migrasjon, PILOT, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const FUNKSJON = 'personal-ferie'
const GRUNN = '#1041: ferieplanleggingen, Peders valg 18.12.2026'
const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_ferie_aktivering')))
const tilstand = async (fagmiljo: string) =>
  (await p.db.query<{ t: string }>(`select intern.funksjonstilstand($1, $2) as t`, [FUNKSJON, fagmiljo])).rows[0]!.t
const godkjent = async (fagmiljo: string) =>
  (await p.db.query('select 1 from public.funksjonsgodkjenninger where funksjon = $1 and fagmiljo_id = $2', [FUNKSJON, fagmiljo])).rows.length === 1
const versjoner = async (fagmiljo: string) =>
  Number((await p.db.query<{ n: string }>('select count(*) as n from personal.oppsett where fagmiljo_id = $1', [fagmiljo])).rows[0]!.n)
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

describe('ferieplanleggingen i OUS Klinisk farmakologi (#1041)', () => {
  it('godkjenner funksjonen og slår den på i akkurat dette fagmiljøet, med begrunnelsen i loggen', async () => {
    const for_ = await versjoner(A)
    await kjor()
    expect(await tilstand(A)).toBe('på')
    expect(await godkjent(A)).toBe(true)
    expect(await tilstand(B)).toBe('av')
    expect(await godkjent(B)).toBe(false)
    expect(await loggen()).toEqual(['funksjonsgodkjenninger.insert', 'funksjonsbrytere.insert'])
    expect(await versjoner(A)).toBe(for_ + 1)
  })

  it('gir oppsettet ferieplanleggingen slik ferie.ts beskriver den', async () => {
    const g = await grunnlag(p, 'adminA', A)
    const regler = g.regelsett.at(-1)! as unknown as RuleSet
    const stillinger = Object.fromEntries(g.kategorier.map((k) => [k.name.toLowerCase(), k.id]))
    const forventet = withVacationPlanning(PILOT, stillinger)
    expect(regler.vacation).toEqual(forventet.vacation)
    expect(regler.staffingLevels).toEqual(forventet.staffingLevels)
  })

  it('lar bare den lokale administratoren peke ut en ferieansvarlig, og bare den ferieansvarlige se ønskene', async () => {
    const g = await grunnlag(p, 'adminA', A)
    const medarbeider = g.medarbeidere.find((m) => m.aktiv_til === null)!.id
    for (const person of ['vanligA', 'adminB', 'vanligB'] as const)
      expect(await p.feilkode(person, 'select public.personal_sett_ferieansvarlig($1, $2, true)', [A, medarbeider]), person).not.toBeNull()
    expect(await p.feilkode('vanligA', 'select public.personal_ferie($1)', [A])).not.toBeNull()
    expect(await p.feilkode('adminB', 'select public.personal_ferie($1)', [A])).not.toBeNull()
    expect(await p.kall('adminA', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [A, medarbeider])).toEqual({ medarbeider, ansvarlig: true })
    expect(await p.kall('adminA', 'select public.personal_ferieansvarlige($1)', [A])).toEqual([{ medarbeider, fra: expect.any(String) }])
  })

  it('tåler å kjøres på nytt, og slår den ikke på igjen når den er slått av', async () => {
    const n = await versjoner(A)
    await kjor()
    expect(await loggen()).toHaveLength(2)
    expect(await versjoner(A)).toBe(n)
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'av', 'Test av ferieplanleggingen')`, [FUNKSJON, A])
    await kjor()
    expect(await tilstand(A)).toBe('av')
  })
})

describe('Avspasering godkjennes av leder i OUS Klinisk farmakologi (#1236)', () => {
  const avspasering = () => p.somServer((tx) => tx.exec(migrasjon('personal_ferie_avspasering')))

  it('gir oppsettet Avspasering blant statusene leder godkjenner, slik ferie.ts beskriver det, og tåler å kjøres på nytt', async () => {
    const for_ = await versjoner(A)
    const forB = await versjoner(B)
    await avspasering()
    expect(await versjoner(A)).toBe(for_ + 1)
    // Fagmiljø B har ikke ferieplanleggingen og berøres ikke.
    expect(await versjoner(B)).toBe(forB)
    const g = await grunnlag(p, 'adminA', A)
    const regler = g.regelsett.at(-1)! as unknown as RuleSet
    const stillinger = Object.fromEntries(g.kategorier.map((k) => [k.name.toLowerCase(), k.id]))
    expect(regler.vacation).toEqual(withTimeOffApproval(withVacationPlanning(PILOT, stillinger)).vacation)
    expect(regler.vacation!.approvalStatuses).toEqual(['avspasering'])
    await avspasering()
    expect(await versjoner(A)).toBe(for_ + 1)
  })
})
