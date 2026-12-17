/**
 * Referent som lettere oppgave i OUS Klinisk farmakologi (#1026,
 * docs/personal.md §6.4): migrasjonen `*_personal_pilot_referent.sql`, kjørt
 * mot testdatabasen der fagmiljø A er `ous-klinisk-farmakologi`
 * (persongalleriet), etter trinn A av piloten. Begge kjøres bare i
 * produksjonen ellers (`BARE_I_PRODUKSJON`).
 *
 * Prøver at oppsettet blir domenets (`withReferentTask`) i piloten og
 * Sandkasse og ikke andre steder, at kvalifikasjonen gis til dem som har eller
 * har hatt referentoppgaver det siste året (og alle i Sandkasse), at ingen
 * registrering endres, og at migrasjonen kan kjøres på nytt.
 *
 * Alle personene er syntetiske (K-SKJ-9).
 */
import { STATUS_IDS as S_ID, withReferentTask } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import { addDays } from '@delt/personal/dates'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, migrasjon, type Personaldatabase } from './database'

let p: Personaldatabase
let A: string
let B: string
let iDag: string

const kjor = () => p.somServer((tx) => tx.exec(migrasjon('personal_pilot_referent')))

interface Versjon {
  versjon: number
  gjelder_fra: string
  regler: Omit<RuleSet, 'version' | 'effectiveFrom'>
}
const versjoner = async (fagmiljo: string) =>
  (await p.db.query<Versjon>(`select versjon, gjelder_fra::text, regler from personal.oppsett where fagmiljo_id = $1 order by versjon`, [fagmiljo])).rows
const medarbeider = async (fagmiljo: string, person: Person) =>
  (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [fagmiljo, p.id(person)])).rows[0]!.id
const referentkvalifiserte = async (fagmiljo: string) =>
  (
    await p.db.query<{ bruker_id: string; fra: string }>(
      `select m.bruker_id, k.fra::text from personal.kvalifikasjoner k join personal.medarbeidere m on m.id = k.medarbeider_id
       where m.fagmiljo_id = $1 and k.status_id = 'referent' order by m.bruker_id`,
      [fagmiljo],
    )
  ).rows
const oppforinger = async () => (await p.db.query('select * from personal.oppforinger order by id')).rows
const registrer = async (fagmiljo: string, person: Person, dato: string) => {
  const m = await medarbeider(fagmiljo, person)
  await p.somServer((tx) =>
    tx.query(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       values ($1, $2, $3, 'referent', (select max(versjon) from personal.oppsett where fagmiljo_id = $1))`,
      [fagmiljo, m, dato],
    ),
  )
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  A = p.galleri.fagmiljo.A
  B = p.galleri.fagmiljo.B
  await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [A])).rows[0]!.d
  // Medlemmene har vært med i over et år, så de kan ha tidligere registreringer (historikk, uten kontrollene for nye endringer).
  await p.somServer(async (tx) => {
    await tx.query(`set local session_replication_role = replica`)
    await tx.query(`update personal.medarbeiderperioder x set fra = $2::date - 500 from personal.medarbeidere m where m.id = x.medarbeider_id and m.fagmiljo_id = $1`, [A, iDag])
    await tx.query(`update personal.medarbeidere set aktiv_fra = $2::date - 500 where fagmiljo_id = $1`, [A, iDag])
  })
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('referentordningen i OUS Klinisk farmakologi (#1026)', () => {
  it('gir piloten og Sandkasse domenets oppsett fra i dag, gir kvalifikasjonen til dem med referentoppgaver det siste året, og endrer ingen registrering', async () => {
    // Syntetiske registreringer: en for 100 dager siden, en fremover, og en for mer enn et år siden.
    await registrer(A, 'vanligA', addDays(iDag, -100))
    await registrer(A, 'adminA', addDays(iDag, 14))
    await registrer(A, 'dobbeltAB', addDays(iDag, -400))
    const forA = await versjoner(A)
    const forS = await versjoner(p.S)
    const forB = await versjoner(B)
    const registreringene = await oppforinger()
    const revisjon = await p.db.query<{ revisjon: string }>('select revisjon::text from personal.medarbeidere where id = $1', [await medarbeider(A, 'vanligA')])

    await kjor()

    for (const [fagmiljo, for_] of [
      [A, forA],
      [p.S, forS],
    ] as const) {
      const etter = await versjoner(fagmiljo)
      expect(etter).toHaveLength(for_.length + 1)
      const [forrige, ny] = [for_.at(-1)!, etter.at(-1)!]
      expect(ny.versjon).toBe(forrige.versjon + 1)
      expect(ny.gjelder_fra).toBe(iDag > forrige.gjelder_fra ? iDag : forrige.gjelder_fra)
      expect(ny.regler).toEqual(withReferentTask(forrige.regler))
      expect(validateRules({ ...ny.regler, version: ny.versjon, effectiveFrom: ny.gjelder_fra } as RuleSet)).toEqual([])
      expect(ny.regler.staffing.find((r) => r.statusId === S_ID.referent)).toEqual({ statusId: S_ID.referent, perWeekday: [0, 0, 0, 1, 0, 0, 0], onHolidays: false, kind: 'task' })
    }
    expect(await versjoner(B)).toEqual(forB)

    // Piloten: bare de to med registreringer det siste året eller fremover.
    expect((await referentkvalifiserte(A)).map((r) => [r.bruker_id, r.fra])).toEqual(
      [p.id('vanligA'), p.id('adminA')].sort().map((id) => [id, iDag]),
    )
    // Sandkasse: alle aktive medarbeidere (syntetiske).
    const aktiveS = await p.db.query('select count(*)::int as n from personal.medarbeidere m where m.fagmiljo_id = $1 and personal.aktiv_paa(m, $2)', [p.S, iDag])
    expect(aktiveS.rows[0]).toEqual({ n: expect.any(Number) })
    expect(await referentkvalifiserte(p.S)).toHaveLength((aktiveS.rows[0] as { n: number }).n)
    expect(await referentkvalifiserte(B)).toEqual([])

    // Revisjonen er økt, og endringen står i innstillingsloggen.
    const m = await medarbeider(A, 'vanligA')
    expect((await p.db.query<{ revisjon: string }>('select revisjon::text from personal.medarbeidere where id = $1', [m])).rows[0]!.revisjon).toBe(String(BigInt(revisjon.rows[0]!.revisjon) + 1n))
    const logg = await p.db.query<{ foer: unknown; etter: unknown }>(`select foer, etter from personal.innstillingslogg where medarbeider_id = $1 and hva = 'kvalifikasjoner'`, [m])
    expect(logg.rows.at(-1)).toMatchObject({ etter: expect.arrayContaining([S_ID.referent]) })

    expect(await oppforinger()).toEqual(registreringene)
  })

  it('kan kjøres på nytt uten å endre noe', async () => {
    const for_ = [await versjoner(A), await versjoner(p.S), await referentkvalifiserte(A), await referentkvalifiserte(p.S)]
    await kjor()
    expect([await versjoner(A), await versjoner(p.S), await referentkvalifiserte(A), await referentkvalifiserte(p.S)]).toEqual(for_)
  })

  it('lar kvalifikasjonen tas bort og gis igjen i Medarbeidere, som de andre oppgavene', async () => {
    const m = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 order by id limit 1', [p.S])).rows[0]!.id
    const sett = async (statuser: string[]) => {
      const rev = (await p.db.query<{ revisjon: string }>('select revisjon::text from personal.medarbeidere where id = $1', [m])).rows[0]!.revisjon
      return p.feilkode('arkitektB', 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [p.S, m, JSON.stringify(statuser), rev])
    }
    const har = async () => (await p.db.query<{ k: boolean }>('select personal.kvalifisert($1, $2, $3) as k', [m, S_ID.referent, iDag])).rows[0]!.k
    expect(await har()).toBe(true)
    expect(await sett([])).toBeNull()
    expect(await har()).toBe(false)
    expect(await sett([S_ID.referent])).toBeNull()
    expect(await har()).toBe(true)
  })
})
