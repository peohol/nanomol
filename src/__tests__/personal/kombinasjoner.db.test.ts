/**
 * Flere statuser samme dag, etappe A (#1028, docs/personal-database.md
 * «Kalenderen»): databasen holder de samme kombinasjonsreglene som domenet
 * (`personal.kan_kombineres`, `personal.kombinasjonsfeil`, oppsettkontrollen)
 * og kontrollerer dem for hver registrering ved slutten av transaksjonen.
 * Uten kombinasjoner i oppsettet er det høyst én status per medarbeider og dato,
 * som med den unike begrensningen før. Bare syntetiske medarbeidere.
 */
import { STATUS_IDS as S, withCombinations, withReferentTask } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import { canCombine, combinationErrors } from '@delt/personal/kombinasjoner'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { feilFra } from '../hjelp/testdatabase'
import { byggPersonaldatabase, nyOppsettversjon, PILOT, type Personaldatabase } from './database'

let p: Personaldatabase

beforeAll(async () => {
  p = await byggPersonaldatabase()
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

type Regler = Omit<RuleSet, 'version' | 'effectiveFrom'>
const KOMBINERT: Regler = withCombinations(withReferentTask(PILOT))
const ALLE = PILOT.statuses.map((s) => s.id)

const sql = async <R>(tekst: string, parametre: unknown[]) => (await p.db.query<{ r: R }>(tekst, parametre)).rows[0]!.r
const oppsettfeil = (regler: unknown) => sql<string[]>('select personal.oppsettfeil($1) as r', [JSON.stringify(regler)])

describe('reglene i databasen', () => {
  it('godtar kombinasjonene for OUS Klinisk farmakologi', async () => {
    expect(validateRules({ ...KOMBINERT, version: 1, effectiveFrom: '2000-01-01' })).toEqual([])
    expect(await oppsettfeil(KOMBINERT)).toEqual([])
  })

  it('kombinerer de samme parene som domenet, også svarene på vaktvalget', async () => {
    const svar = await sql<{ a: string; b: string; ok: boolean }[]>(
      `select jsonb_agg(jsonb_build_object('a', a, 'b', b, 'ok', personal.kan_kombineres($1, a, b))) as r
       from unnest($2::text[]) a cross join unnest($2::text[]) b`,
      [JSON.stringify(KOMBINERT), [...ALLE, 'finnes-ikke']],
    )
    for (const { a, b, ok } of svar) expect(ok, `${a} + ${b}`).toBe(canCombine(KOMBINERT, a, b))
    expect(svar.filter((x) => x.ok).length).toBeGreaterThan(20)
  })

  it('beskriver bruddene med de samme meldingene i samme rekkefølge', async () => {
    for (const dag of [
      [S.homeOffice, S.research, S.meeting, S.meetingDuty],
      [S.vacation, S.meeting, S.duty1, S.duty2, S.research, S.research],
      [S.meetingDuty2, S.teaching, S.away, 'finnes-ikke', S.teaching],
      [S.referent, S.duty1, S.training, S.wishOff],
    ]) {
      expect(await sql('select personal.kombinasjonsfeil($1, $2) as r', [JSON.stringify(KOMBINERT), dag]), dag.join(', ')).toEqual(combinationErrors(KOMBINERT, dag))
      expect(await sql('select personal.kombinasjonsfeil($1, $2) as r', [JSON.stringify(PILOT), dag]), `uten: ${dag.join(', ')}`).toEqual(combinationErrors(PILOT, dag))
    }
  })

  const status = (r: Regler, id: string) => r.statuses.find((s) => s.id === id)!
  const UGYLDIGE: [string, (r: Regler) => void][] = [
    ['kombinasjon bare den ene veien', (r) => (status(r, S.research).combinesWith = [S.homeOffice])],
    ['to vakter sammen', (r) => status(r, S.duty1).combinesWith!.push(S.duty2)],
    ['referent og vakt sammen', (r) => (status(r, S.referent).combinesWith!.push(S.duty1), status(r, S.duty1).combinesWith!.push(S.referent))],
    ['vakt flere ganger', (r) => (status(r, S.duty1).repeatable = true)],
    ['status i sin egen liste', (r) => status(r, S.research).combinesWith!.push(S.research)],
    ['kombinasjon med en variant', (r) => status(r, S.research).combinesWith!.push(S.meetingDuty)],
    ['kombinasjon med en ukjent status', (r) => status(r, S.research).combinesWith!.push('finnes-ikke')],
    ['vaktvalg for en vakt den ikke kan kombineres med', (r) => r.statuses.filter((s) => (s.variantOf ?? s.id) === S.meeting).forEach((s) => (s.combinesWith = s.combinesWith!.filter((x) => x !== S.duty1)))],
    ['variant med andre kombinasjoner', (r) => (status(r, S.meetingDuty).combinesWith = [S.homeOffice])],
    ['variant med annet valg for flere ganger', (r) => delete status(r, S.meetingDuty2).repeatable],
    ['samme status to ganger i prioriteten', (r) => (r.displayPriority = [S.duty1, S.duty1])],
    ['variant i prioriteten', (r) => (r.displayPriority = [S.meetingDuty])],
  ]

  it.each(UGYLDIGE)('avviser %s med de samme meldingene som domenet', async (_hva, endre) => {
    const regler = structuredClone(KOMBINERT)
    endre(regler)
    const iDomenet = [...new Set(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' }))].sort()
    expect(iDomenet.length).toBeGreaterThan(0)
    expect(await oppsettfeil(regler)).toEqual(iDomenet)
  })

  it('avviser feil form', async () => {
    for (const [i, endre] of [
      (r: Regler) => ((status(r, S.research) as unknown as Record<string, unknown>).combinesWith = 'hjemmekontor'),
      (r: Regler) => ((status(r, S.research) as unknown as Record<string, unknown>).combinesWith = [1]),
      (r: Regler) => ((status(r, S.meeting) as unknown as Record<string, unknown>).repeatable = 'ja'),
      (r: Regler) => ((r as unknown as Record<string, unknown>).displayPriority = 'vakt1'),
    ].entries()) {
      const regler = structuredClone(KOMBINERT)
      endre(regler)
      expect((await oppsettfeil(regler)).length, `tilfelle ${i}`).toBeGreaterThan(0)
      expect(validateRules({ ...regler, version: 1, effectiveFrom: '2000-01-01' }).length, `tilfelle ${i} i domenet`).toBeGreaterThan(0)
    }
  })
})

describe('kontrollen av hver registrering', () => {
  const DAG = '2098-03-05'
  let alma: string
  const legg = (dato: string, ...statuser: string[]) =>
    p.somServer(async (tx) => {
      const ider: string[] = []
      for (const status of statuser) {
        const { rows } = await tx.query<{ id: string }>(
          `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
           values ($1, $2, $3, $4, (personal.oppsett_for($1, $3)).versjon) returning id`,
          [p.S, alma, dato, status],
        )
        ider.push(rows[0]!.id)
      }
      return ider
    })
  const statuser = async (dato: string) =>
    (await p.db.query<{ status_id: string }>('select status_id from personal.oppforinger where medarbeider_id = $1 and dato = $2 order by status_id', [alma, dato])).rows.map((r) => r.status_id)

  beforeAll(async () => {
    alma = (await p.db.query<{ id: string }>(`select id from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn = 'Alma Berg'`, [p.S])).rows[0]!.id
    // Pilotoppsettet med Møte (#878), uten kombinasjoner.
    await nyOppsettversjon(p, () => structuredClone(PILOT) as unknown as Record<string, unknown>)
  })

  it('gir høyst én status per medarbeider og dato uten kombinasjoner i oppsettet', async () => {
    expect(await feilFra(() => legg(DAG, S.homeOffice, S.meeting))).toMatchObject({ code: '23514', message: `Hjemmekontor kan ikke kombineres med møte (${DAG}).` })
    expect(await feilFra(() => legg(DAG, S.meeting, S.meetingDuty))).toMatchObject({ code: '23514', message: `Møte kan bare stå én gang samme dag (${DAG}).` })
    expect(await statuser(DAG)).toEqual([])
    await legg(DAG, S.homeOffice)
    expect(await feilFra(() => legg(DAG, S.research))).toMatchObject({ code: '23514' })
    expect(await statuser(DAG)).toEqual([S.homeOffice])
  })

  it('lar en status erstattes i samme transaksjon', async () => {
    await p.somServer(async (tx) => {
      await tx.query('delete from personal.oppforinger where medarbeider_id = $1 and dato = $2', [alma, DAG])
      await tx.query(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, (personal.oppsett_for($1, $3)).versjon)`,
        [p.S, alma, DAG, S.research],
      )
    })
    expect(await statuser(DAG)).toEqual([S.research])
  })

  it('godtar statuser som kan kombineres etter oppsettet som gjelder datoen, og avviser andre', async () => {
    await nyOppsettversjon(p, () => withCombinations(structuredClone(PILOT)) as unknown as Record<string, unknown>)
    await legg(DAG, S.homeOffice, S.meeting, S.meetingDuty)
    expect(await statuser(DAG)).toEqual([S.research, S.homeOffice, S.meeting, S.meetingDuty].sort())
    expect(await feilFra(() => legg(DAG, S.vacation))).toMatchObject({ code: '23514', message: `Hjemmekontor kan ikke kombineres med ferie (${DAG}).` })
    expect(await feilFra(() => legg(DAG, S.research))).toMatchObject({ code: '23514', message: `Forskning kan bare stå én gang samme dag (${DAG}).` })
    // En ny status på en registrering prøves også.
    expect(
      await feilFra(() => p.somServer((tx) => tx.query(`update personal.oppforinger set status_id = $3 where medarbeider_id = $1 and dato = $2 and status_id = 'mote'`, [alma, DAG, S.vacation]))),
    ).toMatchObject({ code: '23514' })
    expect(await statuser(DAG)).toEqual([S.research, S.homeOffice, S.meeting, S.meetingDuty].sort())
  })

  it('prøver ikke registreringer som sto fra før, mot hverandre', async () => {
    // Uten kombinasjoner igjen: dagen med fire statuser står, og kan få ny merknad.
    await nyOppsettversjon(p, () => structuredClone(PILOT) as unknown as Record<string, unknown>)
    await p.somServer((tx) => tx.query(`update personal.oppforinger set merknad = 'Rom 3' where medarbeider_id = $1 and dato = $2 and status_id = 'mote'`, [alma, DAG]))
    expect(await feilFra(() => p.somServer((tx) => tx.query(`update personal.oppforinger set status_id = 'mote-vakt2' where medarbeider_id = $1 and dato = $2 and status_id = 'mote'`, [alma, DAG])))).toMatchObject({
      code: '23514',
    })
    expect(await statuser(DAG)).toHaveLength(4)
  })
})
