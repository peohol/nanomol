/**
 * Flere statuser per medarbeider per dag i OUS Klinisk farmakologi (#1028,
 * etappe H, docs/personal.md §6.5): migrasjonen
 * `*_personal_pilot_flere_statuser.sql`, kjørt mot testdatabasen der fagmiljø A
 * er `ous-klinisk-farmakologi` (persongalleriet), etter trinn A av piloten og
 * referentordningen. Alle tre kjøres ellers bare i produksjonen
 * (`BARE_I_PRODUKSJON`).
 *
 * Prøver at oppsettet blir domenets (`withMultipleStatuses`) i piloten og
 * Sandkasse og ikke andre steder, at ingen registrering endres, at
 * migrasjonen kan kjøres på nytt, og at lagringen i Sandkasse etterpå følger
 * kombinasjonsreglene, med Undervisning og vaktvalget.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { STATUS_IDS as S_ID, withMultipleStatuses } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, migrasjon, nyOppsettversjon, PILOT, settPublisertTil, utenB24, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string
let iDag: string
const ider = new Map<string, string>()
const dag = dagfordeler(() => iDag)

const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_pilot_flere_statuser')))

interface Versjon {
  versjon: number
  gjelder_fra: string
  regler: Omit<RuleSet, 'version' | 'effectiveFrom'>
}
const versjoner = async (fagmiljo: string) =>
  (await p.db.query<Versjon>(`select versjon, gjelder_fra::text, regler from personal.oppsett where fagmiljo_id = $1 order by versjon`, [fagmiljo])).rows
const oppforinger = async () => (await p.db.query('select * from personal.oppforinger order by id')).rows

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
/** Nye registreringer for medarbeideren på dagen, i Sandkasse: `lagret` eller `kode melding`. */
async function legg(person: Person, navn: string, dato: string, ...statuser: string[]): Promise<string> {
  const endringer = statuser.map((status) => ({ medarbeider: ider.get(navn)!, dato, oppforing: null, revisjon: null, status }))
  const f = await p.feil(person, ENDRE, [p.S, JSON.stringify(endringer)])
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const statuser = async (navn: string, dato: string) =>
  (await kalender(p, 'arkitektB', dato, dato)).oppforinger.filter((o) => o.medarbeider === ider.get(navn)).map((o) => o.status).sort()

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_referent')))
  // Sandkasse følger pilotens katalog (med Møte, før B24), som i produksjonen.
  await nyOppsettversjon(p, () => structuredClone(utenB24(PILOT)) as unknown as Record<string, unknown>)
  await settPublisertTil(p, ALT_PUBLISERT)
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('flere statuser per dag i OUS Klinisk farmakologi (#1028)', () => {
  it('gir piloten og Sandkasse domenets oppsett fra i dag, med Undervisning og vaktvalget, og endrer ingen registrering', async () => {
    expect(await legg('adminB', 'Maja Holte', dag(3), S_ID.homeOffice)).toBe('lagret')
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
      expect(etter).toHaveLength(for_.length + 1)
      const [forrige, ny] = [for_.at(-1)!, etter.at(-1)!]
      expect(forrige.regler.displayPriority).toBeUndefined()
      expect(ny.versjon).toBe(forrige.versjon + 1)
      expect(ny.gjelder_fra).toBe(iDag > forrige.gjelder_fra ? iDag : forrige.gjelder_fra)
      expect(ny.regler).toEqual(withMultipleStatuses(forrige.regler))
      expect(validateRules({ ...ny.regler, version: ny.versjon, effectiveFrom: ny.gjelder_fra } as RuleSet)).toEqual([])
      // Undervisning har fått vaktvalget, og kombinasjonene står i katalogen.
      const def = (id: string) => ny.regler.statuses.find((s) => s.id === id)
      expect(def(S_ID.teaching)).toMatchObject({ acceptsDuties: [], repeatable: true })
      expect(def(S_ID.teachingDuty2)).toMatchObject({ variantOf: S_ID.teaching, acceptsDuties: [S_ID.duty2], repeatable: true })
      expect(def(S_ID.teachingDuty)).toMatchObject({ variantOf: S_ID.teaching, acceptsDuties: [S_ID.duty1, S_ID.duty2] })
      expect(def(S_ID.vacation)?.combinesWith).toBeUndefined()
      expect(def(S_ID.duty1)?.combinesWith).toEqual(expect.arrayContaining([S_ID.teaching]))
      expect(ny.regler.displayPriority?.[0]).toBe(S_ID.duty1)
    }
    expect(await versjoner(B)).toEqual(forB)
    expect(await oppforinger()).toEqual(registreringene)
  })

  it('kan kjøres på nytt uten å endre noe', async () => {
    const for_ = [await versjoner(A), await versjoner(p.S), await versjoner(B)]
    await kjor()
    expect([await versjoner(A), await versjoner(p.S), await versjoner(B)]).toEqual(for_)
  })

  it('lagringen følger kombinasjonsreglene etterpå (akseptkriteriene 1–3)', async () => {
    const d = dag(3)
    // Hjemmekontor står fra før; Forskning, Undervisning og to møter kan legges ved siden av.
    expect(await legg('adminB', 'Maja Holte', d, S_ID.research, S_ID.teaching, S_ID.meeting, S_ID.meetingDuty)).toBe('lagret')
    expect(await statuser('Maja Holte', d)).toEqual([S_ID.homeOffice, S_ID.research, S_ID.teaching, S_ID.meeting, S_ID.meetingDuty].sort())
    // Ferie står ikke sammen med noe, og Hjemmekontor kan bare stå én gang.
    expect(await legg('adminB', 'Maja Holte', d, S_ID.vacation)).toMatch(/^22023 .*kan ikke/)
    expect(await legg('adminB', 'Maja Holte', d, S_ID.homeOffice)).toMatch(/^22023 Hjemmekontor kan bare stå én gang/)

    // Vakt 1 med Undervisning («Bare vakt 2» er bare et svar til fordelingen; planleggeren kan sette vakten selv).
    const e = dag(4)
    expect(await legg('adminB', 'Jonas Vik', e, S_ID.teachingDuty2, S_ID.duty1)).toBe('lagret')
    expect(await statuser('Jonas Vik', e)).toEqual([S_ID.duty1, S_ID.teachingDuty2].sort())
    // Referent står ikke sammen med vakten, og Hjemmekontor ikke med Opplæring.
    expect(await legg('adminB', 'Jonas Vik', e, S_ID.referent)).toMatch(/^22023 .*kan ikke/)
    expect(await legg('adminB', 'Tobias Lunde', e, S_ID.training, S_ID.homeOffice)).toMatch(/^22023 .*kan ikke/)
    expect(await statuser('Tobias Lunde', e)).toEqual([])
  })
})
