/**
 * Paritet mellom appen og domenet (TypeScript) og databasen (SQL) for reglene
 * som er skrevet to ganger (revisjonen #1072, A1 og A5-12; #1113): arbeidsdag
 * og helligdag, bemanningsbehov per dag, vaktandel per dag, den visuelle
 * prioriteten (hovedstatusen), regelsettet som gjelder en dato, hvem som er
 * med i kalenderen en dag og fremover, det udekkede vaktbehovet, og statusenes
 * roller (hva som fordeles, påminnes og kan gjentas, A1-03 i #1114).
 *
 * Hver prøve regner det samme på begge sider over mange dager og tilfeller og
 * krever likt svar, så den feiler når bare den ene siden endres. Forløpet
 * (appens `forlopRundt` mot `personal_forlop`) har flere tilfeller enn en
 * tabell rekker og prøves i forløpssimulatoren (L7 i
 * `forlopssimulator/lesemodeller.ts`). Se docs/personal-database.md, «Testene».
 *
 * Bare syntetiske data.
 */
import { DEFAULT_STAFFING, REFERENT_TASK, statusrolle, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays, eachDay, holidayName } from '@delt/personal/dates'
import { dutySharePercentAt } from '@delt/personal/dutyShare'
import { byDisplayPriority, displayRank } from '@delt/personal/kombinasjoner'
import { calendarDayKind } from '@delt/personal/people'
import { kanGjentas } from '@delt/personal/statusserier'
import { dayCoverage, missingCount, requiredCount, rulesForDate } from '@delt/personal/rules'
import type { DutyShareSchedule, RuleSet, WorkCalendar } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lesGrunnlag } from '../../personal/grunnlag'
import { aktivPaa, byggTilstand, lesKalendergrunnlag, lesOppforinger } from '../../personal/kalender/data'
import { erMedFremover, lesMedarbeidergrunnlag } from '../../personal/medarbeidere/modell'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import { FASIT, medStatus } from './statusroller'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, PILOT, settPublisertTil, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase

const sql = async <R>(tekst: string, parametre: unknown[] = []) => (await p.db.query<{ r: R }>(tekst, parametre)).rows[0]!.r

beforeAll(async () => {
  p = await byggPersonaldatabase()
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

const FRA = '2019-12-25'
const TIL = '2041-01-10'
const DAGER = eachDay(FRA, TIL)

const kalendere: Record<string, WorkCalendar | undefined> = {
  standard: undefined,
  'helg og helligdager er arbeidsdager': { weekdays: [true, true, true, true, true, true, true], holidays: true },
  'fire dager, uten helligdagskalender': { weekdays: [true, true, true, true, false, false, false], holidays: false, holidayCalendar: 'none' },
  'lørdag er arbeidsdag, helligdager ikke': { weekdays: [true, true, true, true, true, true, false], holidays: false },
}

describe('paritet: arbeidsdag og helligdag, TypeScript mot SQL', () => {
  for (const [navn, workCalendar] of Object.entries(kalendere)) {
    it(`personal.dagtype = calendarDayKind hver dag ${FRA}–${TIL} (${navn})`, async () => {
      const regler = { ...PILOT, ...(workCalendar ? { workCalendar } : {}) } as unknown as RuleSet
      const db = await sql<string[]>(
        `select jsonb_agg(personal.dagtype($1::jsonb, g::date) order by g) as r from generate_series($2::date, $3::date, interval '1 day') g`,
        [JSON.stringify(regler), FRA, TIL],
      )
      const ts = DAGER.map((d) => calendarDayKind(d, regler))
      const ulike = DAGER.flatMap((d, i) => (db[i] === ts[i] ? [] : [`${d}: sql ${db[i]}, ts ${ts[i]}`]))
      expect(ulike).toEqual([])
    })
  }

  it('personal.helligdag gir de samme navnene som holidayName, også når to helligdager faller på samme dag', async () => {
    const db = await sql<(string | null)[]>(
      `select jsonb_agg(personal.helligdag(g::date) order by g) as r from generate_series($1::date, $2::date, interval '1 day') g`,
      ['1990-01-01', '2100-12-31'],
    )
    const dager = eachDay('1990-01-01', '2100-12-31')
    const ulike = dager.flatMap((d, i) => ((db[i] ?? undefined) === holidayName(d, 'no') ? [] : [`${d}: sql ${db[i]}, ts ${holidayName(d, 'no')}`]))
    expect(ulike).toEqual([])
  })

  it('personal.behov = requiredCount for hver bemannet status og dag, også med behov på helligdager', async () => {
    const staffing = [
      ...DEFAULT_STAFFING,
      REFERENT_TASK,
      { statusId: 'opplaering', perWeekday: [2, 0, 1, 0, 3, 0, 0] as [number, number, number, number, number, number, number], onHolidays: true },
    ]
    const regler = { ...PILOT, staffing } as unknown as RuleSet
    for (const s of [...staffing.map((x) => x.statusId), 'finnes-ikke']) {
      const db = await sql<number[]>(
        `select jsonb_agg(personal.behov($1::jsonb, $2, g::date) order by g) as r from generate_series($3::date, $4::date, interval '1 day') g`,
        [JSON.stringify(regler), s, FRA, '2030-12-31'],
      )
      const dager = eachDay(FRA, '2030-12-31')
      const ulike = dager.flatMap((d, i) => (db[i] === requiredCount(regler, s, d) ? [] : [`${s} ${d}: sql ${db[i]}, ts ${requiredCount(regler, s, d)}`]))
      expect(ulike).toEqual([])
    }
  })
})

describe('paritet: vaktandel per dag, TypeScript mot SQL', () => {
  it('personal.vaktandel_paa = dutySharePercentAt, med ordinære og midlertidige perioder og skuddårsdagen', async () => {
    const planer: DutyShareSchedule[] = [
      { ordinary: [], temporary: [] },
      { ordinary: [{ from: '2027-01-01', percent: 60 }], temporary: [] },
      {
        ordinary: [
          { from: '2027-03-01', percent: 80 },
          { from: '2028-02-29', percent: 0 },
          { from: '2028-03-01', percent: 50 },
        ],
        temporary: [
          { id: 'a', from: '2027-12-30', to: '2028-01-02', percent: 10 },
          { id: 'b', from: '2028-02-28', to: '2028-02-29', percent: 100 },
          { id: 'c', from: '2026-12-01', to: '2026-12-31', percent: 40 },
        ],
      },
    ]
    const dager = eachDay('2026-11-01', '2028-04-01')
    for (const plan of planer) {
      const db = await sql<number[]>(
        `select jsonb_agg(personal.vaktandel_paa($1::jsonb, g::date) order by g) as r from generate_series($2::date, $3::date, interval '1 day') g`,
        [JSON.stringify(plan), dager[0], dager.at(-1)],
      )
      const ulike = dager.flatMap((d, i) => (db[i] === dutySharePercentAt(plan, d) ? [] : [`${d}: sql ${db[i]}, ts ${dutySharePercentAt(plan, d)}`]))
      expect(ulike).toEqual([])
    }
  })
})

describe('paritet: hovedstatus og visuell prioritet, TypeScript mot SQL', () => {
  const KOMBINERT = withMultipleStatuses(PILOT)

  it('personal.visningsrang = displayRank for hver status, variant og en ukjent status, med og uten displayPriority', async () => {
    for (const regler of [KOMBINERT, PILOT, { ...KOMBINERT, displayPriority: ['mote', 'ferie'] }]) {
      for (const s of [...regler.statuses.map((x) => x.id), 'finnes-ikke']) {
        expect([s, await sql<number>('select personal.visningsrang($1::jsonb, $2) as r', [JSON.stringify(regler), s])]).toEqual([s, displayRank(regler, s)])
      }
    }
  })

  it('personal.cellens_ider sorterer registreringene samme dag som entriesAt (byDisplayPriority): prioritet, hele dagen først, klokkeslett, ID', async () => {
    const S = p.S
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [S])
    const iDag = await sql<string>('select personal.i_dag($1)::text as r', [S])
    const regler = await sql<RuleSet>('select personal.regelsett(personal.gjeldende_oppsett($1)) as r', [S])
    // Finn en arbeidsdag og en syntetisk medarbeider.
    let dag = addDays(iDag, 20)
    while (calendarDayKind(dag, regler) !== 'work') dag = addDays(dag, 1)
    const m = await sql<string>('select id::text as r from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn is not null order by syntetisk_navn limit 1', [S])
    const rader: { status: string; fra: number | null; til: number | null }[] = [
      { status: 'mote', fra: 600, til: 660 },
      { status: 'mote', fra: null, til: null },
      { status: 'mote-vakt', fra: 540, til: 600 },
      { status: 'mote', fra: 540, til: 570 },
      { status: 'undervisning', fra: 480, til: 540 },
      { status: 'forskning', fra: null, til: null },
      { status: 'hjemmekontor', fra: 0, til: 1440 },
    ]
    const ider = await p.somServer(async (tx) => {
      // Rett i tabellen, som en migrasjon: bare sorteringen prøves her, ikke skrivestiene.
      await tx.query('set local session_replication_role = replica')
      const ut: string[] = []
      for (const r of rader) {
        const { rows } = await tx.query<{ id: string }>(
          `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, regelversjon)
           values ($1, $2, $3, $4, $5, $6, (personal.oppsett_for($1, $3::date)).versjon) returning id::text`,
          [S, m, dag, r.status, r.fra, r.til],
        )
        ut.push(rows[0]!.id)
      }
      return ut
    })
    const db = await sql<string[]>('select to_jsonb(personal.cellens_ider($1, $2)) as r', [m, dag])
    const ts = byDisplayPriority(
      regler,
      rader.map((r, i) => ({ id: ider[i]!, statusId: r.status, ...(r.fra !== null ? { time: { start: r.fra, end: r.til! } } : {}) })),
    ).map((e) => e.id)
    expect(db).toEqual(ts)
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('delete from personal.oppforinger where id = any($1::uuid[])', [ider])
    })
  })
})

describe('paritet: regelsettet som gjelder en dato, TypeScript mot SQL', () => {
  it('personal.oppsett_for = rulesForDate for dager før, på og etter hver versjon i Sandkasse', async () => {
    const S = p.S
    const iDag = await sql<string>('select personal.i_dag($1)::text as r', [S])
    const regelsett = (await sql<RuleSet[]>(`select jsonb_agg(personal.regelsett(o) order by o.versjon) as r from personal.oppsett o where o.fagmiljo_id = $1`, [S])) ?? []
    expect(regelsett.length).toBeGreaterThan(0)
    const tilstand = { unit: { id: S, name: '', workYearStartMonth: 1, timeZone: 'Europe/Oslo', hideWeekendsByDefault: false }, rules: regelsett.at(-1)!, ruleVersions: regelsett.slice(0, -1) }
    const dager = [...new Set(['1999-12-31', '2000-01-01', ...regelsett.flatMap((r) => [addDays(r.effectiveFrom, -1), r.effectiveFrom, addDays(r.effectiveFrom, 1)]), addDays(iDag, -1), iDag, addDays(iDag, 400)])]
    for (const d of dager) {
      const db = await sql<number>('select (personal.oppsett_for($1, $2::date)).versjon as r', [S, d])
      expect([d, db]).toEqual([d, rulesForDate(tilstand, d, iDag).version])
    }
  })
})

describe('paritet: hvem som er med i kalenderen, TypeScript mot SQL', () => {
  it('aktivPaa = personal.aktiv_paa og erMedFremover = personal.aktiv_fremover dag for dag: oppstartsdato, avsluttet og gjenåpnet medlemskap og syntetiske medarbeidere', async () => {
    const f = await syntetiskFagmiljo(p, {
      nokkel: 'paritet',
      navn: 'Fagmiljø paritet',
      administrator: 'ada',
      medlemmer: { ada: 'Ada', pia: 'Pia', kari: 'Kari', nina: 'Nina', ola: 'Ola' },
    })
    const iDag = await sql<string>('select personal.i_dag($1)::text as r', [f.id])
    const medarbeider = async (konto: string) => sql<string>('select id::text as r from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [f.id, konto])
    const som = async (konto: string) => ((await grunnlag(p, f.konto.ada, f.id)).medarbeidere as unknown as { id: string; revisjon: number }[]).find((m) => m.id === konto)!
    // Gjennom de vanlige inngangene: en første arbeidsdag om ti dager, et avsluttet medlemskap og et som åpnes igjen.
    const pia = await som(await medarbeider(f.konto.pia))
    await p.kall(f.konto.ada, 'select public.personal_sett_oppstart($1, $2, $3, $4)', [f.id, pia.id, addDays(iDag, 10), pia.revisjon])
    await avsluttMedlemskap(p.db, f.konto.kari, f.id)
    await avsluttMedlemskap(p.db, f.konto.nina, f.id)
    await opprettMedlem(p.db, f.konto.nina, f.id, { primaer: true })
    // Rett i tabellene, som historikk: perioder bakover i tid, en første arbeidsdag som er passert, og syntetiske
    // medarbeidere i Sandkasse som slutter om noen dager, har sluttet, og ikke har begynt.
    const [ada, ola] = [await medarbeider(f.konto.ada), await medarbeider(f.konto.ola)]
    const syntetiske = await sql<string[]>(`select jsonb_agg(id::text order by syntetisk_navn) as r from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn is not null`, [p.S])
    expect(syntetiske.length).toBeGreaterThanOrEqual(3)
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.medarbeiderperioder set fra = $2 where medarbeider_id = $1 and til is null', [ada, addDays(iDag, -60)])
      await tx.query('update personal.medarbeiderperioder set fra = $2, oppstart = $3 where medarbeider_id = $1 and til is null', [ola, addDays(iDag, -6), addDays(iDag, -2)])
      await tx.query('insert into personal.medarbeiderperioder (medarbeider_id, fra, til) values ($1, $2, $3)', [ola, addDays(iDag, -30), addDays(iDag, -12)])
      await tx.query('update personal.medarbeidere set aktiv_til = $2 where id = $1', [syntetiske[0], addDays(iDag, 5)])
      await tx.query('update personal.medarbeidere set aktiv_til = $2 where id = $1', [syntetiske[1], addDays(iDag, -3)])
      await tx.query('update personal.medarbeidere set oppstart = $2 where id = $1', [syntetiske[2], addDays(iDag, 4)])
    })

    const [fra, til] = [addDays(iDag, -35), addDays(iDag, 15)]
    const dager = eachDay(fra, til)
    let sammenlignet = 0
    const svarene = new Set<string>()
    for (const [fagmiljo, leser] of [
      [f.id, f.konto.ada],
      [p.S, 'arkitektB'],
    ] as const) {
      const db = await sql<Record<string, [boolean, boolean][]>>(
        `select jsonb_object_agg(m.id, (select jsonb_agg(jsonb_build_array(personal.aktiv_paa(m, g::date), personal.aktiv_fremover(m, g::date)) order by g)
           from generate_series($2::date, $3::date, interval '1 day') g)) as r
         from personal.medarbeidere m where m.fagmiljo_id = $1`,
        [fagmiljo, fra, til],
      )
      const g = lesGrunnlag(await grunnlag(p, leser, fagmiljo))
      const iKalenderen = lesKalendergrunnlag(g, fagmiljo).medarbeidere
      const iFanen = new Map(lesMedarbeidergrunnlag(g).medarbeidere.map((m) => [m.id, m]))
      const ulike: string[] = []
      for (const m of iKalenderen) {
        dager.forEach((d, i) => {
          const [paa, fremover] = db[m.id]![i]!
          if (aktivPaa(m, d) !== paa) ulike.push(`${m.navn} ${d}: aktivPaa ${aktivPaa(m, d)}, personal.aktiv_paa ${paa}`)
          // «Med fremover» spørres det om for i dag og senere.
          if (d >= iDag && erMedFremover(iFanen.get(m.id)!, d) !== fremover) ulike.push(`${m.navn} ${d}: erMedFremover ${!fremover}, personal.aktiv_fremover ${fremover}`)
          svarene.add(`${paa}${d >= iDag ? fremover : ''}`)
          sammenlignet++
        })
      }
      expect(ulike).toEqual([])
      expect(iKalenderen.length).toBe(Object.keys(db).length)
    }
    // Tilfellene er med: med og ikke med, med og uten «fremover», og alle medarbeiderne i begge fagmiljøene.
    expect(sammenlignet).toBeGreaterThanOrEqual((5 + 3) * dager.length)
    expect([...svarene].sort()).toEqual(['false', 'falsefalse', 'falsetrue', 'true', 'truefalse', 'truetrue'])
  })
})

describe('paritet: udekket vaktbehov, TypeScript mot SQL', () => {
  it('personal.udekket = det dayCoverage mangler hver dag: ukvalifisert, utenfor medlemskapet, fridag, overtallig og nytt oppsett', async () => {
    const S = p.S
    await settPublisertTil(p, ALT_PUBLISERT)
    const iDag = await sql<string>('select personal.i_dag($1)::text as r', [S])
    const [fra, til] = [addDays(iDag, -14), addDays(iDag, 28)]
    const dager = eachDay(fra, til)
    const [a, b, c, d] = await sql<string[]>(`select jsonb_agg(id::text order by syntetisk_navn desc) as r from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn is not null`, [S])
    const gjeldende = await sql<Pick<RuleSet, 'staffing' | 'workCalendar'>>('select regler as r from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [S])
    // Et nytt oppsett fra i dag, som når det lagres i appen (dagene før følger det forrige): lørdag er arbeidsdag med
    // behov for Vakt 1, og onsdager trengs ingen på Vakt 2.
    const senere = {
      ...gjeldende,
      workCalendar: { weekdays: [true, true, true, true, true, true, false], holidays: false },
      staffing: gjeldende.staffing.map((r) => ({ ...r, perWeekday: r.statusId === 'vakt1' ? [1, 1, 1, 1, 1, 1, 0] : r.statusId === 'vakt2' ? [1, 1, 0, 1, 1, 0, 0] : r.perWeekday })),
    }
    const rad = (m: string | undefined, dag: string, status: string) => [m, dag, status] as const
    const rader = dager.flatMap((dag, i) => {
      const ukedag = (new Date(`${dag}T12:00:00Z`).getUTCDay() + 6) % 7
      if (ukedag === 6) return []
      // Lørdag: en vakt på en fridag dekker ikke; fra i dag er lørdag arbeidsdag.
      if (ukedag === 5) return [rad(a, dag, 'vakt1')]
      return [
        // a er kvalifisert for alt hele tiden, b for Vakt 1 til om ti dager, c for ingenting, og d slutter om tolv dager.
        [rad(a, dag, 'vakt1'), rad(c, dag, 'vakt2')],
        [rad(b, dag, 'vakt1'), rad(a, dag, 'vakt2')],
        [rad(d, dag, 'vakt1'), rad(a, dag, 'vakt1')],
        [rad(d, dag, 'vakt2'), rad(b, dag, 'vakt1'), rad(c, dag, 'hjemmekontor')],
        [rad(a, dag, 'referent'), rad(c, dag, 'referent'), rad(a, dag, 'hjemmekontor')],
      ][i % 5]!
    })
    await p.somServer(async (tx) => {
      // Rett i tabellene, som historikk: bare regnestykket prøves her, ikke skrivestiene.
      await tx.query('set local session_replication_role = replica')
      await tx.query(`delete from personal.kvalifikasjoner where medarbeider_id = any($1::uuid[])`, [[a, b, c, d]])
      for (const s of ['vakt1', 'vakt2', 'referent']) await tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, '2000-01-01'), ($3, $2, '2000-01-01')`, [a, s, d])
      await tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra, til) values ($1, 'vakt1', '2000-01-01', $2)`, [b, addDays(iDag, 10)])
      await tx.query('update personal.medarbeidere set aktiv_til = $2 where id = $1', [d, addDays(iDag, 12)])
      await tx.query(
        `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
         select fagmiljo_id, versjon + 1, $2, tidssone, arbeidsaar_start, skjul_helg, $3
         from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
        [S, iDag, JSON.stringify(senere)],
      )
      await tx.query('delete from personal.oppforinger where fagmiljo_id = $1 and dato between $2 and $3', [S, fra, til])
      for (const [m, dag, status] of rader)
        await tx.query(
          `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, (personal.oppsett_for($1, $3::date)).versjon)`,
          [S, m, dag, status],
        )
    })

    const db = await sql<number[]>(`select jsonb_agg(personal.udekket($1, g::date, g::date) order by g) as r from generate_series($2::date, $3::date, interval '1 day') g`, [S, fra, til])
    // Lokal administrator ser kvalifikasjonene; en leser får «ukvalifisert» på registreringen i stedet. Begge skal gi databasens tall.
    for (const leser of ['arkitektB', 'systemarkitekt'] as const) {
      const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, leser)), S)
      const tilstand = byggTilstand(g, lesOppforinger((await kalender(p, leser, fra, til)).oppforinger).map((o) => o.entry))
      const ts = dager.map((dag) => missingCount(dayCoverage(tilstand, dag, iDag)))
      expect(dager.flatMap((dag, i) => (db[i] === ts[i] ? [] : [`${leser} ${dag}: personal.udekket ${db[i]}, dayCoverage ${ts[i]}`]))).toEqual([])
    }
    // Tilfellene slår ut: dager uten noe udekket, og dager med én og to udekkede plasser.
    expect([...new Set(db)].sort((x, y) => x - y)).toEqual([0, 1, 2])
    expect(await sql<number>('select personal.udekket($1, $2, $3) as r', [S, fra, til])).toBe(db.reduce((n, x) => n + x, 0))
  })
})

describe('paritet: statusenes roller, TypeScript mot SQL (A1-03)', () => {
  it('personal.fordeles, personal.er_oppgave og personal.kan_gjentas = statusrolle for hver kombinasjon i fasiten', async () => {
    for (const rad of FASIT) {
      const regler = medStatus([rad[0], rad[1], rad[2], rad[3], rad[4]])
      const db = await sql<{ fordeles: boolean; oppgave: boolean; gjentas: boolean }>(
        `select jsonb_build_object('fordeles', personal.fordeles($1::jsonb, 'x'), 'oppgave', personal.er_oppgave($1::jsonb, 'x'), 'gjentas', personal.kan_gjentas($1::jsonb, 'x')) as r`,
        [JSON.stringify(regler)],
      )
      const r = statusrolle(regler, 'x')
      expect(db, rad.slice(0, 5).join(', ')).toEqual({ fordeles: r.fordeles, oppgave: r.paaminnes, gjentas: kanGjentas(regler, 'x') })
    }
  })
})
