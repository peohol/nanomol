/**
 * Ferie, Avspasering og Borte skjermer fra vaktforespørsler (#1242, Peder
 * 21.12.2026, docs/personal.md §6.7): migrasjonen
 * `*_personal_vaktforesporsler_skjerming.sql`, kjørt mot testdatabasen etter
 * pilotmigrasjonene, der fagmiljø A er `ous-klinisk-farmakologi`
 * (persongalleriet). Den kjøres ellers bare i produksjonen (`BARE_I_PRODUKSJON`).
 *
 * Prøver at oppsettene får en ny versjon fra i dag slik catalog.ts beskriver
 * den (`withRequestShielding`), at et valg som alt står (også nei), står, at
 * databasen godtar oppsettet, at fagmiljøer uten oppsett og registreringene
 * står, og at migrasjonen tåler å kjøres på nytt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { SHIELDED_FROM_REQUESTS, STATUS_IDS as S_ID, withRequestShielding } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, migrasjon, nyOppsettversjon, PILOT, utenSkjerming, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string

const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_vaktforesporsler_skjerming')))

interface Versjon {
  versjon: number
  gjelder_fra: string
  regler: Omit<RuleSet, 'version' | 'effectiveFrom'>
}
const versjoner = async (fagmiljo: string) =>
  (await p.db.query<Versjon>(`select versjon, gjelder_fra::text, regler from personal.oppsett where fagmiljo_id = $1 order by versjon`, [fagmiljo])).rows
const oppforinger = async () => (await p.db.query('select * from personal.oppforinger order by id')).rows
const oppsettfeil = async (regler: unknown) => (await p.db.query<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)])).rows[0]!.f

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  // Som i produksjonen før #1242: uten valget. I Sandkasse står Borte alt med «nei», som skal stå.
  await nyOppsettversjon(p, (r) => utenSkjerming(r as unknown as RuleSet) as unknown as Record<string, unknown>, A)
  await nyOppsettversjon(p, () => {
    const r = structuredClone(utenSkjerming(PILOT))
    return { ...r, statuses: r.statuses.map((s) => (s.id === S_ID.away ? { ...s, shieldsFromRequests: false } : s)) } as unknown as Record<string, unknown>
  })
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('skjerming fra vaktforespørsler på Ferie, Avspasering og Borte', () => {
  it('gir oppsettene en ny versjon fra i dag slik domenet beskriver den, og endrer ingen registrering', async () => {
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
      expect(ny.regler).toEqual(withRequestShielding(forrige.regler))
      expect(validateRules({ ...ny.regler, version: ny.versjon, effectiveFrom: ny.gjelder_fra } as RuleSet)).toEqual([])
      expect(await oppsettfeil(ny.regler)).toEqual([])
      for (const s of ny.regler.statuses)
        if (!SHIELDED_FROM_REQUESTS.includes(s.id)) expect(s.shieldsFromRequests, s.id).toBeUndefined()
    }
    const def = (fagmiljo: string, id: string) => versjoner(fagmiljo).then((v) => v.at(-1)!.regler.statuses.find((s) => s.id === id))
    expect((await def(A, S_ID.vacation))?.shieldsFromRequests).toBe(true)
    expect((await def(A, S_ID.timeOff))?.shieldsFromRequests).toBe(true)
    expect((await def(p.S, S_ID.away))?.shieldsFromRequests).toBe(false)
    expect((await def(p.S, S_ID.vacation))?.shieldsFromRequests).toBe(true)
    expect(await versjoner(B)).toEqual(forB)
    expect(await oppforinger()).toEqual(registreringene)
  })

  it('tåler å kjøres på nytt uten å endre noe', async () => {
    const for_ = [await versjoner(A), await versjoner(p.S), await versjoner(B)]
    await kjor()
    expect([await versjoner(A), await versjoner(p.S), await versjoner(B)]).toEqual(for_)
  })
})
