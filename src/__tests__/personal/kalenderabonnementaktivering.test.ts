/**
 * Kalenderabonnementet slått på i OUS Klinisk farmakologi (#993,
 * docs/personal-kalenderabonnement.md §5.1): migrasjonen
 * `*_personal_kalenderabonnement_aktivering.sql`, kjørt mot testdatabasen der
 * fagmiljø A er `ous-klinisk-farmakologi` (persongalleriet), etter
 * pilotmigrasjonene. Alle kjøres bare i produksjonen ellers
 * (`BARE_I_PRODUKSJON`).
 *
 * Prøver at funksjonen får godkjenningen og står `på` i akkurat dette
 * fagmiljøet, med begrunnelsen i tilgangsloggen; at alle aktive medlemmer der
 * kan lage og hente sitt eget abonnement, mens den som har sluttet og andre
 * fagmiljøer står uten; at den bare virker når kalenderen er i ordinær bruk;
 * og at den aldri endrer en bryter som alt er satt, tåler å kjøres på nytt og
 * kan slås av med bryteren.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, migrasjon, somTjenesten, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const FUNKSJON = 'personal-kalenderabonnement'
const GRUNN = '#993: kalenderabonnementet, Peders ja 16.12.2026'
const STANDARD = JSON.stringify({ vakter: true, statuser: true, aktiviteter: true, statusvalg: {} })
const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_kalenderabonnement_aktivering')))
const tilstand = async (fagmiljo: string, funksjon = FUNKSJON) =>
  (await p.db.query<{ t: string }>(`select intern.funksjonstilstand($1, $2) as t`, [funksjon, fagmiljo])).rows[0]!.t
const godkjent = async (fagmiljo: string) =>
  (await p.db.query('select 1 from public.funksjonsgodkjenninger where funksjon = $1 and fagmiljo_id = $2', [FUNKSJON, fagmiljo])).rows.length === 1
const sett = (t: string, funksjon = FUNKSJON) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Test av kalenderabonnementet')`, [funksjon, A, t])
const loggen = async () =>
  (
    await p.db.query<{ handling: string; grunn: string }>(
      `select handling, grunn from public.tilgangslogg
       where fagmiljo_id = $1 and grunn = $2 and handling in ('funksjonsbrytere.insert', 'funksjonsgodkjenninger.insert') order by id`,
      [A, GRUNN],
    )
  ).rows.map((r) => r.handling)
const lagre = (person: Person, fagmiljo = A) =>
  p.kall<{ nokkel?: string }>(person, 'select public.personal_lagre_kalenderabonnement($1, $2, false, null)', [fagmiljo, STANDARD])
const hent = (nokkel: string) =>
  somTjenesten<Record<string, unknown> | null>(p, 'select public.personal_kalenderabonnement_hent($1)', [createHash('sha256').update(nokkel).digest('hex')])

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

describe('kalenderabonnementet i OUS Klinisk farmakologi (#993)', () => {
  it('står av for vanlige medlemmer før migrasjonen', async () => {
    expect(await p.feilkode('vanligA', 'select public.personal_lagre_kalenderabonnement($1, $2, false, null)', [A, STANDARD])).toBe('P0002')
  })

  it('godkjenner funksjonen og slår den på i akkurat dette fagmiljøet, med begrunnelsen i loggen', async () => {
    await kjor()
    expect(await tilstand(A)).toBe('på')
    expect(await godkjent(A)).toBe(true)
    expect(await tilstand(B)).toBe('av')
    expect(await godkjent(B)).toBe(false)
    expect(await tilstand(p.S)).toBe('utprøving')
    expect(await loggen()).toEqual(['funksjonsgodkjenninger.insert', 'funksjonsbrytere.insert'])
  })

  it('lar alle aktive medlemmer lage og hente sitt eget abonnement', async () => {
    for (const person of ['vanligA', 'adminA', 'dobbeltAB'] as const) {
      const { nokkel } = await lagre(person)
      expect(nokkel, person).toMatch(/^[0-9a-f]{64}$/)
      expect(await hent(nokkel!), person).not.toBeNull()
    }
  })

  it('gir ingen tilgang fra andre fagmiljøer, for den som har sluttet eller uten medlemskap', async () => {
    for (const person of ['avsluttetA', 'vanligB', 'adminB'] as const) expect(await p.feilkode(person, 'select public.personal_lagre_kalenderabonnement($1, $2, false, null)', [A, STANDARD]), person).not.toBeNull()
    expect(await p.feilkode('utenMedlemskap', 'select public.personal_lagre_kalenderabonnement($1, $2, false, null)', [A, STANDARD])).toBe('42501')
    // Det andre fagmiljøet har den fortsatt ikke.
    expect(await p.feilkode('dobbeltAB', 'select public.personal_lagre_kalenderabonnement($1, $2, false, null)', [B, STANDARD])).toBe('P0002')
  })

  it('tåler å kjøres på nytt, og slås av med bryteren uten at den slår den på igjen', async () => {
    const { nokkel } = await lagre('systemarkitekt')
    await kjor()
    expect(await loggen()).toHaveLength(2)
    await sett('av')
    expect(await hent(nokkel!)).toBeNull()
    await kjor()
    expect(await tilstand(A)).toBe('av')
    // Slått på igjen virker den samme lenken.
    await sett('på')
    expect(await hent(nokkel!)).not.toBeNull()
  })
})
