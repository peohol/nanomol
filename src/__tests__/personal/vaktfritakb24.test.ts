/**
 * Forskning, Undervisning og Ønske om fri gir vaktfritak (B24, Peder
 * 21.12.2026, docs/personal.md §6.2): migrasjonen
 * `*_personal_vaktfritak_b24.sql`, kjørt mot testdatabasen etter
 * pilotmigrasjonene, der fagmiljø A er `ous-klinisk-farmakologi`
 * (persongalleriet). Alle kjøres ellers bare i produksjonen (`BARE_I_PRODUKSJON`).
 *
 * Prøver at oppsettene i piloten og Sandkasse får en ny versjon fra i dag slik
 * catalog.ts beskriver den (`withB24Exemptions`), med vaktfritaket bare på
 * svaret «Nei» for Undervisning med vaktvalget; at databasen godtar oppsettet og
 * avviser vaktfritak på et svar som godtar vakter, som domenet; at fagmiljøer
 * uten oppsett og registreringene står; og at migrasjonen tåler å kjøres på nytt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { STATUS_IDS as S_ID, withB24Exemptions } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, migrasjon, nyOppsettversjon, PILOT, utenB24, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_vaktfritak_b24')))

interface Versjon {
  versjon: number
  gjelder_fra: string
  regler: Omit<RuleSet, 'version' | 'effectiveFrom'>
}
const versjoner = async (fagmiljo: string) =>
  (await p.db.query<Versjon>(`select versjon, gjelder_fra::text, regler from personal.oppsett where fagmiljo_id = $1 order by versjon`, [fagmiljo])).rows
const oppforinger = async () => (await p.db.query('select * from personal.oppforinger order by id')).rows
const oppsettfeil = async (regler: unknown) => (await p.db.query<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)])).rows[0]!.f
const iDag = async (fagmiljo: string) => (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [fagmiljo])).rows[0]!.d

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  // Som i produksjonen før B24: piloten med referentordningen og flere statuser samme dag, Sandkasse likeså.
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_referent')))
  await nyOppsettversjon(p, () => structuredClone(utenB24(PILOT)) as unknown as Record<string, unknown>)
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_flere_statuser')))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('vaktfritak på Forskning, Undervisning og Ønske om fri (B24)', () => {
  it('gir piloten og Sandkasse en ny versjon fra i dag slik domenet beskriver den, og endrer ingen registrering', async () => {
    const forA = await versjoner(A)
    const forS = await versjoner(p.S)
    const forB = await versjoner(B)
    const registreringene = await oppforinger()

    await kjor()

    for (const [fagmiljo, for_] of [
      [A, forA],
      [p.S, forS],
    ] as const) {
      const etter = await versjoner(fagmiljo)
      expect(etter.slice(0, -1)).toEqual(for_)
      const [forrige, ny] = [for_.at(-1)!, etter.at(-1)!]
      expect(ny.versjon).toBe(forrige.versjon + 1)
      const d = await iDag(fagmiljo)
      expect(ny.gjelder_fra).toBe(d > forrige.gjelder_fra ? d : forrige.gjelder_fra)
      expect(ny.regler).toEqual(withB24Exemptions(forrige.regler))
      expect(validateRules({ ...ny.regler, version: ny.versjon, effectiveFrom: ny.gjelder_fra } as RuleSet)).toEqual([])
      const def = (id: string) => ny.regler.statuses.find((s) => s.id === id)
      for (const id of [S_ID.research, S_ID.teaching, S_ID.wishOff]) expect(def(id)?.dutyExemption, id).toBe('always')
      // Undervisning har vaktvalget: bare svaret «Nei» gir vaktfritak.
      expect(def(S_ID.teaching)?.acceptsDuties).toEqual([])
      expect(def(S_ID.teachingDuty2)?.dutyExemption).toBeUndefined()
      expect(def(S_ID.teachingDuty)?.dutyExemption).toBeUndefined()
      // Ingen andre statuser endres.
      for (const id of [S_ID.homeOffice, S_ID.timeOff, S_ID.meeting]) expect(def(id)?.dutyExemption, id).toBeUndefined()
    }
    expect(await versjoner(B)).toEqual(forB)
    expect(await oppforinger()).toEqual(registreringene)
  })

  it('tåler å kjøres på nytt uten å endre noe', async () => {
    const for_ = [await versjoner(A), await versjoner(p.S), await versjoner(B)]
    await kjor()
    expect([await versjoner(A), await versjoner(p.S), await versjoner(B)]).toEqual(for_)
  })

  it('databasen godtar vaktfritak på svaret «Nei» og avviser det på et svar som godtar vakter, som domenet', async () => {
    const regler = (await versjoner(A)).at(-1)!.regler
    expect(await oppsettfeil(regler)).toEqual([])
    const feil = { ...regler, statuses: regler.statuses.map((s) => (s.id === S_ID.teachingDuty ? { ...s, dutyExemption: 'always' } : s)) }
    expect(await oppsettfeil(feil)).toEqual(validateRules({ ...feil, version: 1, effectiveFrom: '2000-01-01' } as RuleSet))
    expect((await oppsettfeil(feil)).join(' ')).toContain('gir vaktfritak og kan ikke godta vakter')
  })
})
