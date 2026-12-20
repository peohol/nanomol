/**
 * Den felles periodemodellen på serveren (#860 del A, #861;
 * docs/personal-database.md, «Perioder og forløp»): oppsettet med ubestemt
 * tid i stedet for periodesperren, normaliseringen
 * (`personal.normaliser_perioder`, lik `normaliserPerioder` i perioder.ts),
 * skrivestiene som normaliserer i den samme transaksjonen, serieperioden som
 * tar inn den samme statusen, og forløpene (`public.personal_forlop`) med
 * serien, unntakene og de daterte opplysningene.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * adminB vaktplanansvarlig. Hver prøve har sin egen medarbeider eller sine
 * egne uker. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, eachDay, weekdayIndex } from '@delt/personal/dates'
import { validateRules } from '@delt/personal/commands'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { ARBEIDSDAGER_VED_OPPHOLD } from '@delt/personal/forlop'
import { normaliserPerioder, PERIODEREGEL, type Periodecelle, type Periodeserie } from '@delt/personal/perioder'
import { SERIEHORISONT_DAGER, type Seriedel } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, migrasjon, nyOppsettversjon, settPublisertTil, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

interface Serie {
  id: string
  medarbeider: string
  revisjon: number
  siste?: string
  deler: Seriedel[]
  unntak: { dato: string; art: string }[]
}
type Rad = Oppforing & { serie?: string }

const BLOKK = /do \$ubestemt\$[\s\S]*?\$ubestemt\$;/.exec(migrasjon('personal_generelle_perioder'))![0]

/** Enkeltregistreringer rett i databasen (som historikk, uten normaliseringen), med oppsettversjonen som gjaldt datoen. */
const direkte = (medarbeider: string, datoer: readonly string[], status: string, ekstra: { merknad?: string; laast?: boolean } = {}) =>
  p.somServer(async (tx) => {
    for (const d of datoer)
      await tx.query(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, merknad, laast, regelversjon)
         values ($1, $2, $3, $4, $5, $6, (personal.oppsett_for($1, $3::date)).versjon)`,
        [p.S, medarbeider, d, status, ekstra.merknad ?? null, ekstra.laast ?? false],
      )
  })
/** Medarbeideren har vært med lenge (en eldre tilstand), så datoer før i dag angår dem. */
const medLenge = (medarbeider: string) =>
  p.somServer(async (tx) => {
    await tx.query('set local session_replication_role = replica')
    await tx.query('update personal.medarbeiderperioder set fra = fra - 200 where medarbeider_id = $1', [medarbeider])
  })
const normaliser = async (medarbeider: string | null = null, fra: string | null = null, til: string | null = null) =>
  (await p.somServer((tx) => tx.query<{ n: number }>('select personal.normaliser_perioder($1, $2, $3, $4) as n', [p.S, medarbeider, fra, til]))).rows[0]!.n
const sett = (medarbeider: string, dato: string, status: string | null, ekstra: object = {}) =>
  p.kall<{ oppforinger: { medarbeider: string; dato: string }[] }>('adminB', 'select public.personal_endre_kalender($1, $2)', [
    p.S,
    JSON.stringify([{ medarbeider, dato, revisjon: null, status, ...ekstra }]),
  ])
/** Endrer en celle som står, med revisjonen den har. */
const endre = async (medarbeider: string, dato: string, status: string | null, ekstra: object = {}) =>
  sett(medarbeider, dato, status, { revisjon: (await rader(medarbeider, dato, dato)).get(dato)!.revisjon, ...ekstra })
/** Alle medarbeiderens serier rett fra databasen (også dem som er forbi og tomme), som klienten får dem. */
const alleSerier = async (medarbeider: string): Promise<Serie[]> =>
  (
    await p.somServer((tx) =>
      tx.query<{ s: Serie }>(
        `select personal.statusserie_json(x) || jsonb_build_object('unntak', coalesce((
           select jsonb_agg(jsonb_build_object('dato', u.dato, 'art', u.art) order by u.dato) from personal.statusserieunntak u where u.serie_id = x.id), '[]')) as s
         from personal.statusserier x where x.medarbeider_id = $1 order by x.laget_kl, x.id`,
        [medarbeider],
      ),
    )
  ).rows.map((r) => r.s)
const medDeler = async (medarbeider: string) => (await alleSerier(medarbeider)).filter((s) => s.deler.length > 0)
const lagre = async (medarbeider: string, deler: Seriedel[], utelat: string[] | null = null) =>
  (await p.kall<{ serie: Serie }>('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, $4)', [p.S, medarbeider, JSON.stringify(deler), utelat && JSON.stringify(utelat)])).serie
async function rader(medarbeider: string, fra: string, til: string): Promise<Map<string, Rad>> {
  return new Map((await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === medarbeider).map((o) => [o.dato, o as Rad]))
}
const iSerien = async (medarbeider: string, serie: string, fra: string, til: string) =>
  [...(await rader(medarbeider, fra, til))].filter(([, o]) => o.serie === serie).map(([d]) => d)
interface Forlopet {
  medarbeider: string
  status: string
  fra: string
  til: string
  apen?: boolean
  serie?: string
  unntak?: string[]
  opplysninger?: { merknader?: { verdi: string; spenn: { fra: string; til: string }[] }[]; tider?: unknown[] }
}
const forlop = async (medarbeider: string, fra: string, til: string) =>
  (await p.kall<Forlopet[]>('vanligB', 'select public.personal_forlop($1, $2, $3)', [p.S, fra, til])).filter((f) => f.medarbeider === medarbeider)
/** Det siste oppsettet i Sandkasse. */
const oppsett = async () => (await grunnlag(p, 'arkitektB')).regelsett.at(-1) as unknown as RuleSet
/** Gir Sandkasse en ny versjon av oppsettet fra i dag med `endre` (rett i databasen, som en migrasjon). */
const nyVersjon = (endre: (r: Record<string, unknown>) => Record<string, unknown>) => nyOppsettversjon(p, endre)

/**
 * Ukene hver medarbeider får. Prøvene med den samme medarbeideren får uker som ikke overlapper; prøvene med ulike
 * medarbeidere påvirker ikke hverandre (normaliseringen, seriene og forløpene er per medarbeider), så de får hver
 * sin fordeler og skyves ikke lenger frem enn nødvendig.
 */
const ukene = new Map<string, ReturnType<typeof ukefordeler>>()
const fordeler = (medarbeider: string) => {
  if (!ukene.has(medarbeider)) ukene.set(medarbeider, ukefordeler(() => iDag, 3))
  return ukene.get(medarbeider)!
}
/** En mandag minst `n` dager frem (eller før i dag) der de `antall` ukene er uten helligdager og ikke gitt til en annen prøve med medarbeideren. */
const mandag = (medarbeider: string, n: number, antall?: number) => fordeler(medarbeider).mandag(n, antall)
const alleDager = eachDay
/** Holder av dagene `fra`–`til` hos medarbeideren (faste datoer, en serie som går videre), så ingen annen prøve får dem. */
function holdAv(medarbeider: string, fra: string, til: string) {
  const dager = alleDager(fra, til)
  expect(fordeler(medarbeider).ledige(dager), `${fra}–${til}`).toBe(true)
  fordeler(medarbeider).holdAv(dager)
}
/** Året seriene skrives for. */
const horisont = () => addDays(iDag, SERIEHORISONT_DAGER)
const hverdager = (man: string, uker = 1) => Array.from({ length: uker * 7 }, (_, i) => addDays(man, i)).filter((d) => weekdayIndex(d) < 5)
const del = (fra: string, til: string | undefined, status: string, ekstra: Partial<Seriedel> = {}): Seriedel => ({
  fra,
  anker: fra,
  ...(til ? { til } : {}),
  status,
  regel: PERIODEREGEL,
  ...ekstra,
})

/** Det TypeScript-normaliseringen ser for medarbeideren: oppsettet, registreringene og seriene slik de står i databasen. */
async function grunnlagFor(medarbeider: string, fra: string, til: string) {
  const regler = await oppsett()
  const { celler, serier } = await p.somServer(async (tx) => {
    const c = await tx.query<{ c: Periodecelle }>(
      `select jsonb_strip_nulls(jsonb_build_object('dato', o.dato, 'status', o.status_id, 'merknad', o.merknad, 'serie', o.serie,
         'laast', case when o.laast then true end, 'aktivitet', o.aktivitet_rot,
         'tid', case when o.fra_min is not null then jsonb_build_object('start', o.fra_min, 'end', o.til_min) end)) as c
       from personal.oppforinger o where o.medarbeider_id = $1 order by o.dato`,
      [medarbeider],
    )
    const s = await tx.query<{ s: Periodeserie }>(
      `select jsonb_build_object('id', x.id, 'materialisertTil', x.materialisert_til, 'deler', personal.seriedeler_json(x.id),
         'unntak', coalesce((select jsonb_agg(jsonb_build_object('dato', u.dato, 'art', u.art) order by u.dato) from personal.statusserieunntak u where u.serie_id = x.id), '[]')) as s
       from personal.statusserier x where x.medarbeider_id = $1`,
      [medarbeider],
    )
    return { celler: c.rows.map((r) => r.c), serier: s.rows.map((r) => r.s).filter((x) => x.deler.length > 0) }
  })
  return { regler, celler, serier, fra, til }
}

/**
 * Normaliserer i begge og sammenligner: det TypeScript sier skal endres, er
 * det databasen endrer (delene, unntakene og registreringene i hver periode,
 * og seriene som tømmes), og en ny kjøring endrer ingenting.
 */
async function sammeSomTypeScript(medarbeider: string, fra: string, til: string) {
  const forventet = normaliserPerioder(await grunnlagFor(medarbeider, fra, til))
  expect(await normaliser(medarbeider, fra, til)).toBeGreaterThan(0)
  const etter = await alleSerier(medarbeider)
  const alle = await p.somServer((tx) =>
    tx.query<{ dato: string; serie: string | null }>('select dato::text, serie from personal.oppforinger where medarbeider_id = $1', [medarbeider]),
  )
  const serieFor = new Map(alle.rows.map((r) => [r.dato, r.serie]))
  for (const periode of forventet.perioder) {
    const serie = periode.serie ?? serieFor.get(periode.fra)!
    const s = etter.find((x) => x.id === serie)!
    expect(s.deler).toEqual(periode.deler)
    expect(s.unntak).toEqual(periode.unntak)
    expect(alle.rows.filter((r) => r.serie === serie).map((r) => r.dato).sort()).toEqual(
      [...periode.rader, ...periode.nye].filter((d) => !periode.til || d <= periode.til).sort(),
    )
  }
  for (const t of forventet.tommes) expect(etter.find((x) => x.id === t)!.deler).toEqual([])
  for (const d of forventet.losrives) expect(serieFor.get(d)).toBeNull()
  for (const f of forventet.fjernes) expect(serieFor.has(f.dato), `${f.dato} er fjernet`).toBe(false)
  // Normalformen står: begge sier at ingenting er igjen å endre.
  expect(await normaliser(medarbeider, fra, til)).toBe(0)
  expect(normaliserPerioder(await grunnlagFor(medarbeider, fra, til))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
  return forventet
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  // Periodene går over fridagene, som i piloten.
  await nyVersjon((r) => ({ ...r, periodsBridgeDaysOff: true }))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('oppsettet', () => {
  it('har ingen periodesperre: ingen status har `period`', async () => {
    expect((await oppsett()).statuses.some((s) => 'period' in s)).toBe(false)
  })

  it('gjør `period` om til ubestemt tid i hvert fagmiljø, og bare én gang', async () => {
    const for_ = (await grunnlag(p, 'arkitektB')).regelsett.length
    // Et oppsett fra før #860 (sperren hindrer det nå, så den løftes mens det legges inn).
    await p.somServer(async (tx) => {
      await tx.query('alter table personal.oppsett drop constraint oppsett_regler_gyldige')
      const { rows } = await tx.query<{ regler: RuleSet }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S])
      const statuses = rows[0]!.regler.statuses.map(({ indefinite: _u, ...s }) =>
        s.id === S_ID.away ? { ...s, period: 'open' } : s.id === S_ID.vacation || s.id === S_ID.training ? { ...s, period: 'fixed' } : s,
      )
      await tx.query(
        `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
         select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg, $2
         from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
        [p.S, JSON.stringify({ ...rows[0]!.regler, statuses })],
      )
      await tx.exec(BLOKK)
      await tx.exec(BLOKK)
      await tx.query('alter table personal.oppsett add constraint oppsett_regler_gyldige check (cardinality(personal.oppsettfeil(regler)) = 0) not valid')
    })
    const r = await oppsett()
    expect(r.statuses.some((s) => 'period' in s)).toBe(false)
    expect(r.statuses.filter((s) => s.indefinite).map((s) => s.id)).toEqual([S_ID.away])
    expect((await grunnlag(p, 'arkitektB')).regelsett.length).toBe(for_ + 2)
  })

  it('avviser ubestemt tid for en vakt og et ukjent valg, som domenet', async () => {
    const { version: _v, effectiveFrom: _e, ...r } = await oppsett()
    const feil = async (endre: (s: RuleSet['statuses'][number]) => object) => {
      const regler = { ...r, statuses: r.statuses.map(endre) }
      const sql = (await p.db.query<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)])).rows[0]!.f
      return { sql, ts: validateRules(regler as unknown as RuleSet) }
    }
    const vakt = await feil((s) => (s.id === S_ID.duty1 ? { ...s, indefinite: true } : s))
    expect(vakt.sql).toEqual(['«Vakt 1» kan ikke gjelde på ubestemt tid: bare statuser som kan gjentas.'])
    expect(vakt.ts).toEqual(vakt.sql)
    const ukjent = await feil((s) => (s.id === S_ID.away ? { ...s, indefinite: 'kanskje' } : s))
    expect(ukjent.sql).toEqual(['«Borte» har ukjent valg for ubestemt tid.'])
    expect(ukjent.ts).toEqual(ukjent.sql)
    // Den gamle sperren finnes ikke lenger.
    expect((await feil((s) => (s.id === S_ID.away ? { ...s, period: 'open' } : s))).sql).toEqual(['Oppsettet har feil form: ukjent felt «period» i en status.'])
  })
})

describe('hjelperne', () => {
  it('har ingen sammenslåing av merknader lenger (tillegg 2: merknaden per dag)', async () => {
    const { rows } = await p.db.query<{ n: number }>(
      `select count(*)::int as n from pg_proc where pronamespace = 'personal'::regnamespace and proname in ('slaa_sammen_merknader', 'merknadsfeil_ved_sammenslaaing')`,
    )
    expect(rows[0]!.n).toBe(0)
  })
})

describe('normaliseringen', () => {
  it('slår sammen like registreringer på rad over helgen til én periode med én gang, og skriver helgen inn', async () => {
    const jonas = id('Jonas Vik')
    const man = mandag(jonas, 14)
    const dager = hverdager(man, 2)
    for (const d of dager) await sett(jonas, d, S_ID.vacation)
    const ensom = addDays(man, 16)
    await sett(jonas, ensom, S_ID.vacation)
    const [s, ...andre] = await medDeler(jonas)
    expect(andre).toEqual([])
    const fre = dager.at(-1)!
    expect(s!.deler).toEqual([del(man, fre, S_ID.vacation)])
    expect(await iSerien(jonas, s!.id, man, ensom)).toEqual(alleDager(man, fre))
    // Den ene dagen for seg står som før.
    expect((await rader(jonas, ensom, ensom)).get(ensom)).toMatchObject({ status: S_ID.vacation })
    expect((await rader(jonas, ensom, ensom)).get(ensom)!.serie).toBeUndefined()
    expect(await normaliser(jonas)).toBe(0)
  })

  it('gir hver dag sitt klokkeslett og sin merknad som egne deler i én periode', async () => {
    const emil = id('Emil Østby')
    const man = mandag(emil, 14, 1)
    const [a, b, c, d, e] = hverdager(man)
    await sett(emil, a!, S_ID.away, { merknad: 'Kurs' })
    await sett(emil, b!, S_ID.away, { merknad: 'Kurs' })
    await sett(emil, c!, S_ID.away)
    await sett(emil, d!, S_ID.away, { tid: { start: 480, end: 720 } })
    await sett(emil, e!, S_ID.away, { tid: { start: 480, end: 720 } })
    const [s, ...andre] = await medDeler(emil)
    expect(andre).toEqual([])
    expect(s!.deler).toEqual([del(a!, b!, S_ID.away, { merknad: 'Kurs' }), del(c!, c!, S_ID.away), del(d!, e!, S_ID.away, { tid: { start: 480, end: 720 } })])
    expect(await iSerien(emil, s!.id, a!, e!)).toEqual([a, b, c, d, e])
    // Forløpet viser hver opplysning med dagene den gjelder.
    const [f] = await forlop(emil, c!, c!)
    expect(f).toMatchObject({ fra: a, til: e, serie: s!.id })
    expect(f!.opplysninger).toEqual({
      merknader: [{ verdi: 'Kurs', spenn: [{ fra: a, til: b }] }],
      tider: [{ verdi: { start: 480, end: 720 }, spenn: [{ fra: d, til: e }] }],
    })
  })

  it('går ikke over helgen der periodene ikke går over fridagene', async () => {
    await nyVersjon(({ periodsBridgeDaysOff: _b, ...r }) => r)
    try {
      const alma = id('Alma Berg')
      const man = mandag(alma, 28, 2)
      const dager = hverdager(man, 2)
      for (const d of dager) await sett(alma, d, S_ID.wishOff)
      expect((await medDeler(alma)).map((s) => [s.deler[0]!.fra, s.deler.at(-1)!.til])).toEqual([
        [man, dager[4]],
        [dager[5], dager[9]],
      ])
    } finally {
      await nyVersjon((r) => ({ ...r, periodsBridgeDaysOff: true }))
    }
  })

  it('gjør en serie alle hverdager om til en periode over helgen, og lar gjentakelser og faste antall stå', async () => {
    const tobias = id('Tobias Lunde')
    const man = mandag(tobias, 42)
    // Den siste gjentakelsen går til og med dag 60.
    holdAv(tobias, addDays(man, 21), addDays(man, 60))
    const fre = addDays(man, 11)
    const hverdag: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'dato', dato: fre } }
    const ferie = await lagre(tobias, [{ fra: man, anker: man, status: S_ID.vacation, regel: hverdag }])
    const kontorStart = addDays(man, 21)
    const kontor = await lagre(tobias, [{ fra: kontorStart, anker: kontorStart, status: S_ID.homeOffice, regel: { ...PERIODEREGEL, slutt: { type: 'antall', antall: 3 } } }])
    const toDagersStart = addDays(man, 28)
    const toDager: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 3], slutt: { type: 'dato', dato: addDays(man, 60) } }
    const annen = await lagre(tobias, [{ fra: toDagersStart, anker: toDagersStart, status: S_ID.wishOff, regel: toDager }])
    const etter = new Map((await alleSerier(tobias)).map((s) => [s.id, s]))
    expect(etter.get(ferie.id)!.deler).toEqual([del(man, fre, S_ID.vacation)])
    expect(etter.get(ferie.id)!.revisjon).toBeGreaterThan(ferie.revisjon)
    expect(etter.get(kontor.id)!.deler).toEqual(kontor.deler)
    expect(etter.get(annen.id)!.deler).toEqual(annen.deler)
    // Helgen i ferien er nå en del av perioden.
    expect(await iSerien(tobias, ferie.id, man, fre)).toEqual(alleDager(man, fre))
    expect(await normaliser(tobias)).toBe(0)
  })

  it('slår sammen registreringer før i dag over helgene og skriver helgene inn, også når alt er forbi, som TypeScript', async () => {
    const noor = id('Noor Aasen')
    await medLenge(noor)
    const man = mandag(noor, -84, 2)
    const dager = hverdager(man, 2)
    expect(dager.at(-1)! < iDag).toBe(true)
    await direkte(noor, dager, S_ID.vacation)
    const n = await sammeSomTypeScript(noor, man, dager.at(-1)!)
    expect(n.perioder).toHaveLength(1)
    const [s, ...andre] = await medDeler(noor)
    expect(andre).toEqual([])
    const fre = dager.at(-1)!
    expect(s!.deler).toEqual([del(man, fre, S_ID.vacation)])
    expect(await iSerien(noor, s!.id, man, fre)).toEqual(alleDager(man, fre))
  })

  it('fyller dagene en periode mangler, og bare én gang', async () => {
    const sanna = id('Sanna Myhre')
    await medLenge(sanna)
    const man = mandag(sanna, -56, 2)
    const dager = hverdager(man, 2)
    await direkte(sanna, dager, S_ID.vacation)
    const fre = dager.at(-1)!
    // En periode laget før #849: den faste formen, men helgen er tom.
    const serie = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ id: string }>(
        `insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, siste) values ($1, $2, personal.seriehorisont($1), $3) returning id`,
        [p.S, sanna, fre],
      )
      await tx.query(`insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, regel) values ($1, $2, $3, $2, $4, $5)`, [rows[0]!.id, man, fre, S_ID.vacation, JSON.stringify(PERIODEREGEL)])
      await tx.query('update personal.oppforinger set serie = $1 where medarbeider_id = $2 and dato between $3 and $4', [rows[0]!.id, sanna, man, fre])
      return rows[0]!.id
    })
    const for_ = (await alleSerier(sanna))[0]!.revisjon
    await sammeSomTypeScript(sanna, man, fre)
    expect(await iSerien(sanna, serie, man, fre)).toEqual(alleDager(man, fre))
    expect((await alleSerier(sanna))[0]!.revisjon).toBe(for_ + 1)
  })

  it('slår to tilstøtende perioder sammen i den eldste, med unntakene, som TypeScript', async () => {
    const fredrik = id('Fredrik Solvik')
    const man = mandag(fredrik, 100, 1)
    const forste = await lagre(fredrik, [del(man, addDays(man, 1), S_ID.vacation, { merknad: 'Sommer' })])
    // Den andre perioden (onsdag–fredag) lagres rett i databasen, uten normaliseringen, med et unntak torsdag.
    await direkte(fredrik, [addDays(man, 2), addDays(man, 4)], S_ID.vacation, { merknad: 'Sommer' })
    await direkte(fredrik, [addDays(man, 3)], S_ID.homeOffice)
    const andre = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ id: string }>(
        `insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til, siste) values ($1, $2, personal.seriehorisont($1), $3) returning id`,
        [p.S, fredrik, addDays(man, 4)],
      )
      await tx.query(`insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, merknad, regel) values ($1, $2, $3, $2, $4, 'Sommer', $5)`, [
        rows[0]!.id,
        addDays(man, 2),
        addDays(man, 4),
        S_ID.vacation,
        JSON.stringify(PERIODEREGEL),
      ])
      await tx.query(`insert into personal.statusserieunntak (serie_id, dato, art) values ($1, $2, 'endret')`, [rows[0]!.id, addDays(man, 3)])
      await tx.query("update personal.oppforinger set serie = $1 where medarbeider_id = $2 and dato in ($3, $4)", [rows[0]!.id, fredrik, addDays(man, 2), addDays(man, 4)])
      return rows[0]!.id
    })
    const n = await sammeSomTypeScript(fredrik, man, addDays(man, 4))
    expect(n.perioder.map((x) => [x.serie, x.inn])).toEqual([[forste.id, [andre]]])
    const s = (await alleSerier(fredrik)).find((x) => x.id === forste.id)!
    expect(s.deler).toEqual([del(man, addDays(man, 4), S_ID.vacation, { merknad: 'Sommer' })])
    expect(s.unntak).toEqual([{ dato: addDays(man, 3), art: 'endret' }])
    expect((await alleSerier(fredrik)).find((x) => x.id === andre)!.deler).toEqual([])
  })

  it('lar en låst dag bryte lagringen, og rører ikke en serie med en låst dag', async () => {
    const ingrid = id('Ingrid Falk')
    const man = mandag(ingrid, 100, 1)
    await direkte(ingrid, [man, addDays(man, 1)], S_ID.vacation)
    await direkte(ingrid, [addDays(man, 2)], S_ID.vacation, { laast: true })
    await direkte(ingrid, [addDays(man, 3), addDays(man, 4)], S_ID.vacation)
    await sammeSomTypeScript(ingrid, man, addDays(man, 4))
    const s = await medDeler(ingrid)
    expect(s.map((x) => [x.deler[0]!.fra, x.deler.at(-1)!.til]).sort()).toEqual([
      [man, addDays(man, 1)],
      [addDays(man, 3), addDays(man, 4)],
    ])
    expect((await rader(ingrid, addDays(man, 2), addDays(man, 2))).get(addDays(man, 2))!.serie).toBeUndefined()
  })
})

describe('serier uten slutt', () => {
  const hverdagerUtenSlutt: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } }
  const ukeserie = async (navn: string, n: number, status: string) => {
    const m = id(navn)
    const man = mandag(m, n)
    const deler: Seriedel[] = [{ fra: man, anker: man, status, regel: hverdagerUtenSlutt }]
    const s = await lagre(m, deler)
    expect((await alleSerier(m)).find((x) => x.id === s.id)!.deler).toEqual(deler)
    // Helgene skrives ikke inn.
    expect([...(await rader(m, man, addDays(man, 20))).keys()].sort()).toEqual(hverdager(man, 3))
    expect(await normaliser(m)).toBe(0)
    // Serien er skrevet ut året.
    holdAv(m, addDays(man, 21), horisont())
  }

  it('lar en gjentakelse alle arbeidsdager uten slutt stå der statusen ikke kan gjelde på ubestemt tid', async () => {
    await ukeserie('Emil Østby', 200, S_ID.homeOffice)
  })

  it('lar delene i en periode på ubestemt tid stå, også alle arbeidsdager', async () => {
    await ukeserie('Sanna Myhre', 250, S_ID.away)
  })

  it('forlenger en periode på ubestemt tid bare bakover, og tar inn en enkeltdag etter det som er skrevet uten å avslutte den, som TypeScript', async () => {
    const ingrid = id('Ingrid Falk')
    const man = mandag(ingrid, 280, 1)
    const start = addDays(man, 2)
    const s = await lagre(ingrid, [del(start, undefined, S_ID.away)])
    const skrevet = (
      await p.somServer((tx) => tx.query<{ d: string }>('select materialisert_til::text as d from personal.statusserier where id = $1', [s.id]))
    ).rows[0]!.d
    const etter = addDays(skrevet, 1)
    holdAv(ingrid, addDays(man, 7), etter)
    await direkte(ingrid, [man, addDays(man, 1), etter], S_ID.away)
    const n = await sammeSomTypeScript(ingrid, man, etter)
    expect(n.perioder.map((x) => [x.serie, x.fra, x.til, x.deler])).toEqual([[s.id, man, undefined, [del(man, undefined, S_ID.away)]]])
    expect((await alleSerier(ingrid)).find((x) => x.id === s.id)!.deler).toEqual([del(man, undefined, S_ID.away)])
    expect((await rader(ingrid, etter, etter)).get(etter)!.serie).toBe(s.id)
  })
})

describe('unntakene og endringene i en periode', () => {
  it('fyller aldri inn et slettet unntak eller en annen status, men tar inn den samme statusen', async () => {
    const henrik = id('Henrik Dahl')
    const man = mandag(henrik, 120, 1)
    const s = await lagre(henrik, [del(man, addDays(man, 4), S_ID.vacation)])
    // Slettet: perioden går over dagen, som står tom.
    await endre(henrik, addDays(man, 1), null)
    // En annen status: perioden går over den også.
    await endre(henrik, addDays(man, 2), S_ID.homeOffice)
    let etter = (await alleSerier(henrik)).find((x) => x.id === s.id)!
    expect(etter.deler).toEqual([del(man, addDays(man, 4), S_ID.vacation)])
    expect(etter.unntak).toEqual([
      { dato: addDays(man, 1), art: 'slettet' },
      { dato: addDays(man, 2), art: 'endret' },
    ])
    expect(await normaliser(henrik)).toBe(0)
    const [f] = await forlop(henrik, man, man)
    expect(f).toMatchObject({ fra: man, til: addDays(man, 4), serie: s.id, unntak: [addDays(man, 1), addDays(man, 2)] })
    // Den samme statusen igjen på den slettede dagen tas inn, uten unntaket.
    await sett(henrik, addDays(man, 1), S_ID.vacation)
    etter = (await alleSerier(henrik)).find((x) => x.id === s.id)!
    expect(etter.unntak).toEqual([{ dato: addDays(man, 2), art: 'endret' }])
    expect(await iSerien(henrik, s.id, man, addDays(man, 4))).toEqual([man, addDays(man, 1), addDays(man, 3), addDays(man, 4)])
  })

  it('gir en dag med ny merknad sin egen del, og svarer med cellene normaliseringen endret', async () => {
    const live = id('Live Rønning')
    const man = mandag(live, 140, 1)
    const s = await lagre(live, [del(man, addDays(man, 4), S_ID.vacation, { merknad: 'Prosjekt' })])
    const onsdag = addDays(man, 2)
    const svar = await endre(live, onsdag, S_ID.vacation, { merknad: 'Undervisning' })
    expect(svar.oppforinger.map((c) => c.dato)).toEqual([onsdag])
    const etter = (await alleSerier(live)).find((x) => x.id === s.id)!
    expect(etter.deler).toEqual([
      del(man, addDays(man, 1), S_ID.vacation, { merknad: 'Prosjekt' }),
      del(onsdag, onsdag, S_ID.vacation, { merknad: 'Undervisning' }),
      del(addDays(man, 3), addDays(man, 4), S_ID.vacation, { merknad: 'Prosjekt' }),
    ])
    expect(etter.unntak).toEqual([])
    expect((await rader(live, onsdag, onsdag)).get(onsdag)).toMatchObject({ serie: s.id, merknad: 'Undervisning' })
    const [f] = await forlop(live, man, man)
    expect(f!.opplysninger!.merknader).toEqual([
      { verdi: 'Prosjekt', spenn: [{ fra: man, til: addDays(man, 1) }, { fra: addDays(man, 3), til: addDays(man, 4) }] },
      { verdi: 'Undervisning', spenn: [{ fra: onsdag, til: onsdag }] },
    ])
  })

  it('løser opp en periode som er blitt én dag, og en uten registreringer igjen', async () => {
    const maja = id('Maja Holte')
    const man = mandag(maja, 160, 2)
    const s = await lagre(maja, [del(man, addDays(man, 1), S_ID.wishOff)])
    await endre(maja, addDays(man, 1), null)
    expect((await alleSerier(maja)).find((x) => x.id === s.id)!.deler).toEqual([])
    expect((await rader(maja, man, man)).get(man)).toMatchObject({ status: S_ID.wishOff })
    expect((await rader(maja, man, man)).get(man)!.serie).toBeUndefined()
    // En periode der alle dagene er slettet på én gang, tømmes også.
    const t = await lagre(maja, [del(addDays(man, 7), addDays(man, 9), S_ID.wishOff)])
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify(await Promise.all([7, 8, 9].map(async (i) => ({ medarbeider: maja, dato: addDays(man, i), revisjon: (await rader(maja, addDays(man, i), addDays(man, i))).get(addDays(man, i))!.revisjon, status: null })))),
    ])
    expect((await alleSerier(maja)).find((x) => x.id === t.id)!.deler).toEqual([])
  })

  it('tar inn den samme statusen med dagens egen merknad når en periode lagres over den, og avviser ulike klokkeslett og merknader', async () => {
    const ida = id('Alma Berg')
    const man = mandag(ida, 180, 1)
    await sett(ida, addDays(man, 2), S_ID.vacation, { merknad: 'Hytta' })
    await sett(ida, addDays(man, 3), S_ID.vacation, { tid: { start: 600, end: 720 } })
    const konflikter = async (deler: Seriedel[]) => {
      const feil = await p.feil('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [p.S, ida, JSON.stringify(deler)])
      expect(feil!.code).toBe('22023')
      return JSON.parse(feil!.detail!).konflikter
    }
    expect(await konflikter([del(man, addDays(man, 4), S_ID.vacation, { tid: { start: 480, end: 900 } })])).toEqual([
      { dato: addDays(man, 3), grunn: 'Dagen har alt Ferie med et annet klokkeslett (10:00–12:00).' },
    ])
    // To ulike merknader samme dag slås aldri sammen: uten et valg avvises de.
    expect(await konflikter([del(man, addDays(man, 4), S_ID.vacation, { merknad: 'Sommer' })])).toEqual([
      { dato: addDays(man, 2), grunn: 'Dagen har alt Ferie med en annen merknad. Velg hvilken som skal gjelde.' },
    ])
    // Uten merknad står dagens merknad, og dagen uten merknad får periodens (ingen).
    const s = await lagre(ida, [del(man, addDays(man, 4), S_ID.vacation)])
    const etter = (await alleSerier(ida)).find((x) => x.id === s.id)!
    expect(etter.deler).toEqual([
      del(man, addDays(man, 1), S_ID.vacation),
      del(addDays(man, 2), addDays(man, 2), S_ID.vacation, { merknad: 'Hytta' }),
      del(addDays(man, 3), addDays(man, 3), S_ID.vacation, { tid: { start: 600, end: 720 } }),
      del(addDays(man, 4), addDays(man, 4), S_ID.vacation),
    ])
    // Svaret er serien før normaliseringen, så angre kan ikke fjerne registreringene som sto der fra før.
    expect(etter.revisjon).toBeGreaterThan(s.revisjon)
    expect(
      await p.feilkode('adminB', 'select public.personal_endre_statusserie($1, $2, $3, $4, null, null, null)', [p.S, s.id, s.revisjon, '[]']),
    ).toBe('PT409')
  })
})

describe('Opplæring over helgen (#849)', () => {
  it('blir én periode der helgen hoppes over (Opplæring gjelder arbeidsdager), og ett forløp over helgen', async () => {
    const henrik = id('Henrik Dahl')
    const man = mandag(henrik, 56, 2)
    const dager = hverdager(man, 2)
    for (const d of dager) await sett(henrik, d, S_ID.training)
    const [s] = (await medDeler(henrik)).filter((x) => x.deler[0]!.status === S_ID.training)
    const fre = dager.at(-1)!
    expect(s!.deler).toEqual([del(man, fre, S_ID.training)])
    expect(await iSerien(henrik, s!.id, man, fre)).toEqual(dager)
    expect(s!.unntak).toEqual([5, 6].map((i) => ({ dato: addDays(man, i), art: 'hoppet_over' })))
    // Forløpet går over den tomme helgen, fra begge uker.
    expect(await forlop(henrik, man, addDays(man, 2))).toEqual([
      { medarbeider: henrik, status: S_ID.training, fra: man, til: fre, serie: s!.id, unntak: [addDays(man, 5), addDays(man, 6)] },
    ])
  })
})

describe('forløpene', () => {
  it('gir hele forløpet rundt tidsrommet, og «inntil videre» for en periode uten slutt', async () => {
    const ida = id('Ida Strand')
    const man = mandag(ida, 56, 1)
    const s = await lagre(ida, [{ fra: man, anker: man, status: S_ID.away, regel: PERIODEREGEL }])
    holdAv(ida, addDays(man, 7), horisont())
    const midt = addDays(man, 10)
    const f = await forlop(ida, midt, midt)
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ status: S_ID.away, fra: man, apen: true, serie: s.id })
    // Enkeltregistreringer på rad av en status som ikke kan gjentas, er også et forløp, uten serie.
    const jonas = id('Jonas Vik')
    const tirs = addDays(mandag(jonas, 70, 1), 1)
    for (const d of [tirs, addDays(tirs, 1), addDays(tirs, 2)]) await sett(jonas, d, S_ID.duty1)
    expect(await forlop(jonas, addDays(tirs, 1), addDays(tirs, 1))).toEqual([{ medarbeider: jonas, status: S_ID.duty1, fra: tirs, til: addDays(tirs, 2) }])
  })

  it('gir periodens egen slutt når den går forbi dagen seriene er skrevet til', async () => {
    const maja = id('Maja Holte')
    const start = addDays(iDag, 300)
    const slutt = addDays(iDag, 420)
    holdAv(maja, start, slutt)
    const s = await lagre(maja, [{ fra: start, anker: start, til: slutt, status: S_ID.vacation, regel: PERIODEREGEL }])
    expect(await forlop(maja, addDays(start, 5), addDays(start, 5))).toEqual([{ medarbeider: maja, status: S_ID.vacation, fra: start, til: slutt, serie: s.id }])
  })
})

describe('«Fjern unntak»', () => {
  it('tar en dato som ble valgt bort ved lagringen, inn i perioden igjen når den får periodens status', async () => {
    const live = id('Live Rønning')
    const man = mandag(live, 84, 1)
    const onsdag = addDays(man, 2)
    await sett(live, onsdag, S_ID.homeOffice)
    const s = await lagre(live, [del(man, addDays(man, 4), S_ID.vacation)], [onsdag])
    const unntak = async () => (await alleSerier(live)).find((x) => x.id === s.id)!.unntak
    expect(await unntak()).toEqual([{ dato: onsdag, art: 'utelatt' }])
    // Med en annen status enn perioden avvises det fortsatt.
    const rad = (await rader(live, onsdag, onsdag)).get(onsdag)!
    expect(await p.feilkode('adminB', 'select public.personal_gjenopprett_serieforekomst($1, $2, $3, $4)', [p.S, s.id, onsdag, rad.revisjon])).toBe('22023')
    // Periodens status på dagen: normaliseringen tar den inn med én gang.
    await endre(live, onsdag, S_ID.vacation)
    expect((await rader(live, onsdag, onsdag)).get(onsdag)!.serie).toBe(s.id)
    expect(await unntak()).toEqual([])
  })
})

describe('sammenslåingen over fridager (#951)', () => {
  // Før i dag, der medarbeiderne ikke har serier uten slutt fra prøvene over.
  const H = S_ID.homeOffice
  /** Seriene med deler i tidsrommet (medarbeiderne har serier fra andre prøver). */
  const serierI = async (m: string, fra: string, til: string) =>
    (await medDeler(m)).filter((s) => s.deler.some((d) => d.fra <= til && (!d.til || d.til >= fra)))

  it('har det samme minstekravet som domenet', async () => {
    const { rows } = await p.somServer((tx) => tx.query<{ n: number }>('select personal.arbeidsdager_ved_opphold() as n'))
    expect(rows[0]!.n).toBe(ARBEIDSDAGER_VED_OPPHOLD)
  })

  it('slår sammen over helgen bare med minst to arbeidsdager på hver side, og gir det samme uansett rekkefølge', async () => {
    const folk = ['Emil Østby', 'Tobias Lunde', 'Sanna Myhre', 'Fredrik Solvik'].map(id)
    for (const [i, rekkefolge] of [
      [3, 2, 1, 0],
      [0, 1, 2, 3],
      [2, 1, 3, 0],
      [1, 2, 0, 3],
    ].entries()) {
      const m = folk[i]!
      const man = mandag(m, -189 + 21 * i, 2)
      // Torsdag, fredag, mandag og tirsdag: hver registrering for seg, i rekkefølgen.
      const datoer = [addDays(man, 3), addDays(man, 4), addDays(man, 7), addDays(man, 8)]
      for (const [n, j] of rekkefolge.entries()) {
        await sett(m, datoer[j]!, H)
        const s = await serierI(m, man, addDays(man, 13))
        // Før den siste registreringen er helgen aldri tatt med.
        if (n < 3) expect(s.every((x) => x.deler.every((d) => d.til! < addDays(man, 5) || d.fra > addDays(man, 6)))).toBe(true)
      }
      const [s, ...andre] = await serierI(m, man, addDays(man, 13))
      expect(andre).toEqual([])
      expect(s!.deler).toEqual([del(datoer[0]!, datoer[3]!, H)])
      expect(await iSerien(m, s!.id, man, addDays(man, 13))).toEqual(alleDager(datoer[0]!, datoer[3]!))
      expect(await forlop(m, datoer[0]!, datoer[0]!)).toMatchObject([{ fra: datoer[0], til: datoer[3], serie: s!.id }])
    }
  })

  it('lar fredag og mandag være to enkeltdager, og torsdag–fredag og mandag en periode og en enkeltdag, også i forløpene', async () => {
    const m = id('Henrik Dahl')
    const man = mandag(m, -252, 2)
    const [tor, fre, nesteMan] = [addDays(man, 3), addDays(man, 4), addDays(man, 7)]
    await sett(m, fre, H)
    await sett(m, nesteMan, H)
    const iUka = () => serierI(m, man, addDays(man, 13))
    expect(await iUka()).toEqual([])
    expect((await forlop(m, man, addDays(man, 13))).map((f) => [f.fra, f.til])).toEqual([
      [fre, fre],
      [nesteMan, nesteMan],
    ])
    await sett(m, tor, H)
    const [s, ...andre] = await iUka()
    expect(andre).toEqual([])
    expect(s!.deler).toEqual([del(tor, fre, H)])
    expect((await rader(m, nesteMan, nesteMan)).get(nesteMan)!.serie).toBeUndefined()
    expect((await forlop(m, man, addDays(man, 13))).map((f) => [f.fra, f.til])).toEqual([
      [tor, fre],
      [nesteMan, nesteMan],
    ])
    // Tirsdag oppfyller kravet: hele forløpet blir én periode, med helgen skrevet inn.
    await sett(m, addDays(man, 8), H)
    const [hele, ...ingen] = await iUka()
    expect(ingen).toEqual([])
    expect(hele!.deler).toEqual([del(tor, addDays(man, 8), H)])
    expect(await iSerien(m, hele!.id, man, addDays(man, 13))).toEqual(alleDager(tor, addDays(man, 8)))
  })

  it('normaliserer historikk som TypeScript: bare oppholdene med to arbeidsdager på hver side', async () => {
    const m = id('Live Rønning')
    const man = mandag(m, -294)
    // Uke 1 torsdag–fredag, uke 2 mandag og torsdag–fredag, uke 3 mandag–tirsdag.
    const datoer = [3, 4, 7, 10, 11, 14, 15].map((n) => addDays(man, n))
    await direkte(m, datoer, H)
    const n = await sammeSomTypeScript(m, datoer[0]!, datoer.at(-1)!)
    expect(n.perioder.map((x) => [x.fra, x.til])).toEqual([
      [datoer[0], datoer[1]],
      [datoer[3], datoer[6]],
    ])
    expect((await rader(m, datoer[2]!, datoer[2]!)).get(datoer[2]!)!.serie).toBeUndefined()
  })

  it('regner en helligdag i kanten som alt har statusen, til oppholdet, som TypeScript (fredag 1. mai 2026)', async () => {
    const m = id('Live Rønning')
    // Onsdag–torsdag, 1. mai og mandag–tirsdag: én periode over helligdagen og helgen.
    const datoer = ['2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04', '2026-05-05']
    holdAv(m, datoer[0]!, datoer.at(-1)!)
    await direkte(m, datoer, H)
    const n = await sammeSomTypeScript(m, datoer[0]!, datoer.at(-1)!)
    expect(n.perioder.map((x) => [x.fra, x.til])).toEqual([[datoer[0], datoer.at(-1)]])
  })

  it('avgjør fredag/mandag-par som ikke slås sammen, med få oppslag (ytelsen, kontrollfunn i PR #952)', async () => {
    // Hjemmekontor fredag og mandag i 52 uker: hvert par avgjøres ved den første dagen uten statusen.
    const m = id('Henrik Dahl')
    // Mandagen minst 420 dager frem, etter året seriene skrives for; et helt år holdes av.
    const start = addDays(iDag, 420 + ((7 - weekdayIndex(addDays(iDag, 420))) % 7))
    const fredager = Array.from({ length: 52 }, (_, i) => addDays(start, 4 + 7 * i))
    holdAv(m, start, addDays(fredager.at(-1)!, 3))
    // Bare disse dagene (prøvene over kan ha skrevet serier fram i tid).
    await p.somServer((tx) => tx.query('delete from personal.oppforinger where medarbeider_id = $1 and dato >= $2', [m, start]))
    await direkte(m, fredager.flatMap((f) => [f, addDays(f, 3)]), H)
    const t0 = performance.now()
    const { rows } = await p.somServer((tx) =>
      tx.query<{ n: number }>(`select count(*) filter (where personal.kjeden_bindes($1, $2, $4, true, f, null, f + 3, null))::int as n from unnest($3::date[]) f`, [p.S, m, fredager, H]),
    )
    const ms = performance.now() - t0
    expect(rows[0]!.n).toBe(0)
    // Rundt 30 ms i PGlite (som før #951); å lete gjennom hele vinduet for hvert par tok over 3 s.
    expect(ms).toBeLessThan(1500)
    const ff = await forlop(m, fredager[0]!, addDays(fredager.at(-1)!, 3))
    expect([ff.length, ff.every((f) => f.fra === f.til)]).toEqual([104, true])
  })

  it('tar helgen ut når arbeidsdagene etter den er tatt ut av perioden, og gir den tilbake med dem, som TypeScript (#1109)', async () => {
    const m = id('Ingrid Falk')
    const man = mandag(m, 240, 2)
    const [tor, fre, lor, son, nesteMan, nesteTir] = [3, 4, 5, 6, 7, 8].map((n) => addDays(man, n)) as [string, string, string, string, string, string]
    const s = await lagre(m, [del(tor, nesteTir, S_ID.vacation)])
    expect(await iSerien(m, s.id, man, addDays(man, 13))).toEqual(alleDager(tor, nesteTir))
    // Mandag og tirsdag slettes rett i databasen (unntak i serien), uten normaliseringen: helgen står igjen, som før #1109.
    await p.somServer((tx) => tx.query('delete from personal.oppforinger where medarbeider_id = $1 and dato in ($2, $3)', [m, nesteMan, nesteTir]))
    expect(await iSerien(m, s.id, man, addDays(man, 13))).toEqual([tor, fre, lor, son])
    const n = await sammeSomTypeScript(m, nesteMan, nesteTir)
    expect(n.fjernes.map((f) => f.dato)).toEqual([lor, son])
    expect([...(await rader(m, man, addDays(man, 13))).keys()]).toEqual([tor, fre])
    expect((await serierI(m, man, addDays(man, 13))).map((x) => [x.deler, x.unntak])).toEqual([[[del(tor, fre, S_ID.vacation)], []]])
    // Mandag og tirsdag igjen: én periode torsdag–tirsdag med helgen, som første gang.
    await sett(m, nesteMan, S_ID.vacation)
    await sett(m, nesteTir, S_ID.vacation)
    expect([...(await rader(m, man, addDays(man, 13))).keys()]).toEqual(alleDager(tor, nesteTir))
    expect(await forlop(m, tor, tor)).toMatchObject([{ fra: tor, til: nesteTir }])
    // Bare mandagen tatt ut i kalenderen: helgen går med, tirsdagen står for seg, og normalformen står.
    await endre(m, nesteMan, null)
    expect([...(await rader(m, man, addDays(man, 13))).keys()]).toEqual([tor, fre, nesteTir])
    expect(await normaliser(m, man, addDays(man, 13))).toBe(0)
    expect(normaliserPerioder(await grunnlagFor(m, man, addDays(man, 13)))).toEqual({ perioder: [], tommes: [], losrives: [], fjernes: [] })
  })

  it('lar en lagret periode fredag–mandag stå som én periode, og bryter ingen eksisterende periode opp', async () => {
    const m = id('Alma Berg')
    const man = mandag(m, 210, 2)
    const [fre, nesteMan] = [addDays(man, 4), addDays(man, 7)]
    const s = await lagre(m, [del(fre, nesteMan, H)])
    expect(await iSerien(m, s.id, man, addDays(man, 13))).toEqual(alleDager(fre, nesteMan))
    expect(await normaliser(m, man, addDays(man, 13))).toBe(0)
    expect(await forlop(m, fre, fre)).toMatchObject([{ fra: fre, til: nesteMan, serie: s.id }])
  })
})

