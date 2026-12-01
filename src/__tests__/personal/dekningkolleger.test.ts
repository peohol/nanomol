/**
 * Dekningen for kolleger, som ikke får kvalifikasjonene (P7b, #659,
 * `*_personal_dekning_for_kolleger.sql`): kalenderen sier selv fra når en
 * registrering står på en medarbeider som ikke er kvalifisert for statusen den
 * dagen, og appen regner dekningen ut fra det. En kollega skal da se de samme
 * udekkede plassene som vaktplanansvarlig, både på forsiden («Dagen i dag»,
 * `lesbarplan` og `dagsplan`) og i kalenderen (`byggTilstand` og `dekningFor`),
 * uten å få kvalifikasjonene, periodene eller fritaket.
 *
 * Alt går mot testdatabasen bygd av alle migrasjonene, i Sandkasse med de
 * syntetiske medarbeiderne. Dagene:
 * - `igaar`: en vakt som var gyldig da, med en kvalifikasjon som er avsluttet siden.
 * - `dag[0]`: en ordinær gyldig vakt (Vakt 1), og en reelt tom plass (Vakt 2).
 * - `dag[1]`: en publisert vakt der kvalifikasjonen er avsluttet etter publiseringen.
 * - `dag[2]`: etter den publiserte planen (upublisert).
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { can } from '@delt/personal/permissions'
import { dayCoverage, invalidEntries } from '@delt/personal/rules'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lesbarplan } from '../../personal/forside/plan'
import { lesGrunnlag } from '../../personal/grunnlag'
import { byggTilstand, lesKalendergrunnlag, lesOppforinger } from '../../personal/kalender/data'
import { dagsplan, dekningFor } from '../../personal/kalender/visning'
import { byggPersonaldatabase, grunnlag, kalender, settPublisertTil, type Personaldatabase } from './database'

const V1 = S_ID.duty1
const V2 = S_ID.duty2
const ROLLER = { planner: 'adminB', reader: 'vanligB' } as const
type Rolle = keyof typeof ROLLER

let p: Personaldatabase
let iDag: IsoDate
let igaar: IsoDate
const dag: IsoDate[] = []
/** De tre syntetiske medarbeiderne i testen. */
const m = { gyldig: '', avsluttet: '', historisk: '' }

/** Den første hverdagen uten helligdag fra og med `fra`, i retningen. */
function arbeidsdag(fra: IsoDate, retning = 1): IsoDate {
  let d = fra
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, retning)
  return d
}

/** Kvalifikasjonene for Vakt 1 og Vakt 2, satt rett i tabellen så periodene er nøyaktig de testen trenger. */
const kvalifiser = (medarbeider: string, til: IsoDate | null) =>
  p.somServer(async (tx) => {
    await tx.query('delete from personal.kvalifikasjoner where medarbeider_id = $1 and status_id = any($2)', [medarbeider, [V1, V2]])
    for (const s of [V1, V2]) await tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra, til) values ($1, $2, '2026-01-01', $3)`, [medarbeider, s, til])
  })

const vakt = async (medarbeider: string, dato: IsoDate, status: string) =>
  p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon: null, status }])])

/** Det `rolle` får lese: grunnlaget og registreringene fra og med i går til og med `dag[2]`. */
async function lest(rolle: Rolle) {
  const person = ROLLER[rolle]
  const svar = await grunnlag(p, person)
  const oppforinger = (await kalender(p, person, igaar, dag[2]!)).oppforinger
  const g = lesKalendergrunnlag(lesGrunnlag(svar), p.S)
  const entries = lesOppforinger(oppforinger).map((o) => o.entry)
  return { svar, oppforinger, g, entries }
}

/** Kalenderens tilstand (`Kalenderdata`) og forsidens (`lesbarplan`) for rollen. */
async function visninger(rolle: Rolle): Promise<{ kalender: PlannerState; forside: ReturnType<typeof lesbarplan> }> {
  const { g, entries } = await lest(rolle)
  return { kalender: byggTilstand(g, entries, g.iDag), forside: lesbarplan(g, entries, { fra: igaar, til: dag[2]! }) }
}

/** Vakt 1 og Vakt 2 dagen: hvor mange som mangler. */
const mangler = (state: PlannerState, d: IsoDate) =>
  Object.fromEntries(
    dayCoverage(state, d, iDag)
      .filter((s) => s.status.id === V1 || s.status.id === V2)
      .map((s) => [s.status.id, s.missing]),
  )

/** De tomme plassene for Vakt 1 og Vakt 2 slik «Dagen i dag» viser dem for rollen (operativ plan, som `Dagenidag`). */
const tommePlasser = (plan: ReturnType<typeof lesbarplan>, d: IsoDate) =>
  dagsplan(plan.state, d, plan.today, plan.aktivPaa, { planlegger: can(plan.grunnlag.rolle, 'editCalendar') })
    .plasser.filter((x) => !x.entry && (x.status.id === V1 || x.status.id === V2))
    .map((x) => x.status.id)
    .sort()

/** De udekkede plassene kalenderen viser rollen. */
const udekketIKalenderen = (state: PlannerState, d: IsoDate, rolle: Rolle) =>
  dekningFor(state, d, iDag, can(rolle, 'editCalendar'))
    .udekket.filter((s) => s.status.id === V1 || s.status.id === V2)
    .map((s) => `${s.status.id} ${s.missing}`)
    .sort()

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'adminB')
  iDag = g.i_dag
  igaar = arbeidsdag(addDays(iDag, -1), -1)
  dag.push(arbeidsdag(addDays(iDag, 7)))
  dag.push(arbeidsdag(addDays(dag[0]!, 1)))
  dag.push(arbeidsdag(addDays(dag[1]!, 1)))
  ;[m.gyldig, m.avsluttet, m.historisk] = g.medarbeidere.slice(0, 3).map((x) => x.id) as [string, string, string]
  for (const x of Object.values(m)) await kvalifiser(x, null)

  await settPublisertTil(p, dag[1]!)
  await vakt(m.historisk, igaar, V1)
  await vakt(m.gyldig, dag[0]!, V1)
  await vakt(m.avsluttet, dag[1]!, V1)
  // Etter publiseringen: kvalifikasjonen avsluttes dagen før vakten, og den historiske etter vakten i går.
  await kvalifiser(m.avsluttet, addDays(dag[1]!, -1))
  await kvalifiser(m.historisk, igaar)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('dekningen for kolleger (P7b)', () => {
  it('rollene er vaktplanansvarlig og kollega, og bare vaktplanansvarlig får kvalifikasjonene', async () => {
    const planner = await lest('planner')
    const reader = await lest('reader')
    expect([planner.svar.rolle, reader.svar.rolle]).toEqual(['planner', 'reader'])
    expect(planner.svar.medarbeidere.some((x) => x.kvalifikasjoner?.length)).toBe(true)
    expect(reader.svar.medarbeidere.every((x) => x.kvalifikasjoner === undefined)).toBe(true)
  })

  it('kalenderen sier fra om den ukvalifiserte vakten bare til kollegaen, og ingenting mer', async () => {
    const planner = await lest('planner')
    const reader = await lest('reader')
    expect(planner.oppforinger.filter((o) => 'ukvalifisert' in o)).toEqual([])
    expect(reader.oppforinger.filter((o) => 'ukvalifisert' in o).map((o) => [o.medarbeider, o.dato, o.status])).toEqual([[m.avsluttet, dag[1], V1]])
    // Utenom flagget er registreringene de samme, uten fritaket (K-TIL-4).
    const uten = (o: object) => Object.fromEntries(Object.entries(o).filter(([k]) => !['ukvalifisert', 'fritak', 'fritak_revisjon'].includes(k)))
    expect(reader.oppforinger.map(uten)).toEqual(planner.oppforinger.map(uten))
    expect(reader.oppforinger.some((o) => 'fritak' in o || 'fritak_revisjon' in o)).toBe(false)
  })

  it.each(['kalender', 'forside'] as const)('%s: kollegaen ser de samme udekkede plassene som vaktplanansvarlig', async (flate) => {
    const v = { planner: await visninger('planner'), reader: await visninger('reader') }
    const state = (r: Rolle) => (flate === 'kalender' ? v[r].kalender : v[r].forside.state)
    for (const d of [igaar, ...dag]) expect(mangler(state('reader'), d), d).toEqual(mangler(state('planner'), d))

    // I går: vakten var gyldig da, selv om kvalifikasjonen er avsluttet siden.
    expect(mangler(state('reader'), igaar)[V1]).toBe(0)
    // Dag 0: den ordinære vakten dekker Vakt 1; Vakt 2 er reelt tom.
    expect(mangler(state('reader'), dag[0]!)).toMatchObject({ [V1]: 0, [V2]: 1 })
    // Dag 1: vakten står, men medarbeideren er ikke kvalifisert lenger: plassen er udekket for begge.
    expect(mangler(state('reader'), dag[1]!)[V1]).toBe(1)
    // Problemet ved vakten er det samme for begge.
    const problemer = (r: Rolle) => invalidEntries(state(r), igaar, dag[2]!, iDag).map((x) => [x.entry.personId, x.entry.date, x.problems.map((q) => q.code)])
    expect(problemer('reader')).toEqual(problemer('planner'))
    expect(problemer('reader')).toEqual([[m.avsluttet, dag[1], ['notQualified']]])
  })

  it('«Dagen i dag» og kalenderen viser udekket bare vaktplanansvarlig, fra i dag innen publisert plan (P7c)', async () => {
    const planner = await visninger('planner')
    // Tidligere dager og dagene etter publisert plan: ingen tomme plasser, verken «Udekket» eller «Ikke publisert».
    expect(tommePlasser(planner.forside, igaar), 'i går').toEqual([])
    expect(tommePlasser(planner.forside, dag[0]!), 'dag 0').toEqual([V2])
    expect(tommePlasser(planner.forside, dag[1]!), 'dag 1').toEqual([V1, V2].sort())
    expect(tommePlasser(planner.forside, dag[2]!), 'dag 2').toEqual([])
    expect(udekketIKalenderen(planner.kalender, igaar, 'planner'), 'i går').toEqual([])
    expect(udekketIKalenderen(planner.kalender, dag[0]!, 'planner'), 'dag 0').toEqual([`${V2} 1`])
    expect(udekketIKalenderen(planner.kalender, dag[1]!, 'planner'), 'dag 1').toEqual([`${V1} 1`, `${V2} 1`].sort())
    expect(udekketIKalenderen(planner.kalender, dag[2]!, 'planner'), 'dag 2').toEqual([])
    // Kollegaen ser ingen tomme plasser noen dag, men dekningen under er den samme (testen over).
    const reader = await visninger('reader')
    for (const d of [igaar, ...dag]) {
      expect(tommePlasser(reader.forside, d), d).toEqual([])
      expect(udekketIKalenderen(reader.kalender, d, 'reader'), d).toEqual([])
    }
  })

  it('grunnlaget og kalenderen svarer med samme grunnlagsklokke, som endres med kvalifikasjonene og oppsettet', async () => {
    const klokker = async () => {
      const r = await Promise.all(
        (['planner', 'reader'] as const).flatMap((rolle) => [
          grunnlag(p, ROLLER[rolle]).then((g) => (g as unknown as { grunnlagsklokke: string | null }).grunnlagsklokke),
          kalender(p, ROLLER[rolle], dag[0]!, dag[0]!).then((k) => (k as unknown as { grunnlagsklokke: string | null }).grunnlagsklokke),
        ]),
      )
      expect(new Set(r).size, JSON.stringify(r)).toBe(1)
      return r[0]
    }
    const foer = await klokker()
    expect(foer).toBeTruthy()
    await kvalifiser(m.gyldig, null)
    const etterKvalifikasjon = await klokker()
    expect(etterKvalifikasjon).not.toBe(foer)
    const g = (await grunnlag(p, 'arkitektB')).regelsett.at(-1)! as unknown as Record<string, unknown> & { version: number; effectiveFrom: string }
    const { version, effectiveFrom: _e, ...regler } = g
    await p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [
      p.S,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler }),
      version,
    ])
    expect(await klokker()).not.toBe(etterKvalifikasjon)
  })

  it('serveren gir ingen kalender uten tilgang, og hjelpefunksjonen er ikke tilgjengelig for innloggede', async () => {
    // Et medlem av et annet fagmiljø får ikke vite at kalenderen finnes (som i tilgangsmatrisen).
    expect(await p.feilkode('vanligA', 'select public.personal_kalender($1, $2, $3)', [p.S, igaar, dag[2]])).toBe('P0002')
    expect(await p.feilkode('vanligB', 'select personal.krever_kvalifikasjon($1, $2)', [p.S, dag[1]])).toBe('42501')
  })
})
