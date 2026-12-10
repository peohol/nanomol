/**
 * Fraværsperiodene på serveren (#843, docs/personal-database.md,
 * «Fraværsperioder og forløp»): oppsettet med `period` og
 * `periodsBridgeDaysOff` (migrasjonens blokk), omgjøringen av det som i
 * praksis er perioder (`personal.gjor_om_til_perioder`: like registreringer
 * på rad og daglige serier, helgene med bare der periodene går over
 * fridagene, ulikt innhold aldri sammen), og forløpene
 * (`public.personal_forlop`).
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * adminB vaktplanansvarlig. Hver prøve har sin egen medarbeider. Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { PERIODEREGEL } from '@delt/personal/fravaersperioder'
import type { Seriedel } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, migrasjon, settPublisertTil, type Oppforing, type Personaldatabase } from './database'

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
}
type Rad = Oppforing & { serie?: string }

const BLOKK = /do \$fravaersperioder\$[\s\S]*?\$fravaersperioder\$;/.exec(migrasjon('personal_fravaersperioder'))![0]
const kjorBlokken = () => p.somServer((tx) => tx.exec(BLOKK))
const BLOKK_849 = /do \$periodestatuser\$[\s\S]*?\$periodestatuser\$;/.exec(migrasjon('personal_periodestatuser'))![0]
/** Enkeltregistreringer rett i databasen (som historikk fra før i dag), med oppsettversjonen som gjaldt datoen. */
const historikk = (medarbeider: string, datoer: readonly string[], status: string) =>
  p.somServer(async (tx) => {
    for (const d of datoer)
      await tx.query(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, laast, regelversjon)
         values ($1, $2, $3, $4, false, (personal.oppsett_for($1, $3::date)).versjon)`,
        [p.S, medarbeider, d, status],
      )
  })
/** Seriene til medarbeideren rett fra databasen (lesingen viser bare dem som ikke er forbi): id, revisjon og delene som `fra..til|status|frekvens`. */
const alleSerier = async (medarbeider: string) =>
  (
    await p.somServer((tx) =>
      tx.query<{ id: string; revisjon: number; deler: string }>(
        `select x.id, personal.serierevisjon(x.id) as revisjon, string_agg(d.fra || '..' || coalesce(d.til::text, '') || '|' || d.status_id || '|' || (d.regel ->> 'frekvens'), ',' order by d.fra) as deler
         from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id where x.medarbeider_id = $1 group by x.id`,
        [medarbeider],
      ),
    )
  ).rows
/** Medarbeideren har vært med lenge (en eldre tilstand), så datoer før i dag angår dem. */
const medLenge = (medarbeider: string) =>
  p.somServer(async (tx) => {
    await tx.query('set local session_replication_role = replica')
    await tx.query('update personal.medarbeiderperioder set fra = fra - 200 where medarbeider_id = $1', [medarbeider])
  })
const gjorOm = async () => (await p.somServer((tx) => tx.query<{ n: number }>('select personal.gjor_om_til_perioder($1) as n', [p.S]))).rows[0]!.n
const sett = (medarbeider: string, dato: string, status: string | null, ekstra: object = {}) =>
  p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon: null, status, ...ekstra }])])
const serier = async (medarbeider: string) => (await p.kall<Serie[]>('arkitektB', 'select public.personal_statusserier($1)', [p.S])).filter((s) => s.medarbeider === medarbeider)
const lagre = async (medarbeider: string, deler: Seriedel[], utelat: string[] | null = null) =>
  (await p.kall<{ serie: Serie }>('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, $4)', [p.S, medarbeider, JSON.stringify(deler), utelat && JSON.stringify(utelat)])).serie
async function rader(medarbeider: string, fra: string, til: string): Promise<Map<string, Rad>> {
  return new Map((await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === medarbeider).map((o) => [o.dato, o as Rad]))
}
const forlop = (fra: string, til: string) =>
  p.kall<{ medarbeider: string; status: string; fra: string; til: string; apen?: boolean }[]>('vanligB', 'select public.personal_forlop($1, $2, $3)', [p.S, fra, til])
/** Det siste oppsettet i Sandkasse. */
const oppsett = async () => (await grunnlag(p, 'arkitektB')).regelsett.at(-1) as unknown as RuleSet
/** Gir Sandkasse en ny versjon av oppsettet fra i dag med `endre` (rett i databasen, som en migrasjon). */
const nyVersjon = (endre: (r: Record<string, unknown>) => Record<string, unknown>) =>
  p.somServer(async (tx) => {
    const { rows } = await tx.query<{ regler: Record<string, unknown> }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S])
    await tx.query(
      `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
       select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg, $2
       from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
      [p.S, JSON.stringify(endre(rows[0]!.regler))],
    )
  })

/** En mandag minst `n` dager frem der de tre ukene fra den ikke har helligdager. */
function mandag(n: number): string {
  let d = addDays(iDag, n)
  for (;;) {
    while (weekdayIndex(d) !== 0) d = addDays(d, 1)
    const uker = Array.from({ length: 21 }, (_, i) => addDays(d, i))
    if (!uker.some((x) => holidaysForYear(Number(x.slice(0, 4))).has(x))) return d
    d = addDays(d, 7)
  }
}
const hverdager = (man: string, uker = 1) => Array.from({ length: uker * 7 }, (_, i) => addDays(man, i)).filter((d) => weekdayIndex(d) < 5)
const alleDager = (fra: string, til: string) => {
  const ut: string[] = []
  for (let d = fra; d <= til; d = addDays(d, 1)) ut.push(d)
  return ut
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
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('oppsettet', () => {
  it('gir Borte, Ferie og Ønske om fri perioder, og Sandkasse (som piloten) perioder over helgene, én gang', async () => {
    const for_ = (await grunnlag(p, 'arkitektB')).regelsett.length
    expect((await oppsett()).statuses.some((s) => s.period)).toBe(false)
    await kjorBlokken()
    const r = await oppsett()
    expect(Object.fromEntries(r.statuses.filter((s) => s.period).map((s) => [s.id, s.period]))).toEqual({
      [S_ID.away]: 'open',
      [S_ID.vacation]: 'fixed',
      [S_ID.wishOff]: 'fixed',
    })
    expect(r.periodsBridgeDaysOff).toBe(true)
    expect(r.effectiveFrom).toBe(iDag)
    await kjorBlokken()
    expect((await grunnlag(p, 'arkitektB')).regelsett.length).toBe(for_ + 1)
  })

  it('#849: gir også Opplæring og Forskning perioder med til-dato, én gang', async () => {
    const for_ = (await grunnlag(p, 'arkitektB')).regelsett.length
    await p.somServer((tx) => tx.exec(BLOKK_849))
    const r = await oppsett()
    expect([S_ID.training, S_ID.research].map((x) => r.statuses.find((s) => s.id === x)!.period)).toEqual(['fixed', 'fixed'])
    expect(r.statuses.find((s) => s.id === S_ID.away)!.period).toBe('open')
    await p.somServer((tx) => tx.exec(BLOKK_849))
    expect((await grunnlag(p, 'arkitektB')).regelsett.length).toBe(for_ + 1)
  })

  it('avviser en periode for en vakt og et ukjent valg, som domenet', async () => {
    const { version: _v, effectiveFrom: _e, ...r } = await oppsett()
    const feil = async (endre: (s: RuleSet['statuses'][number]) => object) => {
      const regler = { ...r, statuses: r.statuses.map(endre) }
      return (await p.db.query<{ f: string[] }>('select personal.oppsettfeil($1) as f', [JSON.stringify(regler)])).rows[0]!.f
    }
    expect(await feil((s) => (s.id === S_ID.duty1 ? { ...s, period: 'fixed' } : s))).toContain('«Vakt 1» kan ikke registreres som periode: bare statuser som kan gjentas.')
    expect(await feil((s) => (s.id === S_ID.away ? { ...s, period: 'kanskje' } : s))).toEqual(['«Borte» har ukjent periodevalg.'])
  })
})

describe('omgjøringen til perioder', () => {
  it('slår sammen like registreringer på rad over helgen til én periode, og skriver helgen fra i dag', async () => {
    const jonas = id('Jonas Vik')
    const man = mandag(14)
    const dager = hverdager(man, 2)
    for (const d of dager) await sett(jonas, d, S_ID.vacation)
    const ensom = addDays(man, 16)
    await sett(jonas, ensom, S_ID.vacation)
    expect(await gjorOm()).toBe(1)
    const [s, ...andre] = await serier(jonas)
    expect(andre).toEqual([])
    const fre = dager.at(-1)!
    expect(s!.deler).toEqual([{ fra: man, anker: man, til: fre, status: S_ID.vacation, regel: PERIODEREGEL }])
    const r = await rader(jonas, man, ensom)
    expect([...r].filter(([, o]) => o.serie === s!.id).map(([d]) => d)).toEqual(alleDager(man, fre))
    // Den ene dagen for seg står som før.
    expect(r.get(ensom)).toMatchObject({ status: S_ID.vacation })
    expect(r.get(ensom)!.serie).toBeUndefined()
    // Bare én gang.
    expect(await gjorOm()).toBe(0)
  })

  it('slår aldri sammen den samme statusen med ulik merknad eller ulikt klokkeslett', async () => {
    const emil = id('Emil Østby')
    const man = mandag(14)
    const [a, b, c, d, e] = hverdager(man)
    await sett(emil, a!, S_ID.away, { merknad: 'Kurs' })
    await sett(emil, b!, S_ID.away, { merknad: 'Kurs' })
    await sett(emil, c!, S_ID.away)
    await sett(emil, d!, S_ID.away, { tid: { start: 480, end: 720 } })
    await sett(emil, e!, S_ID.away, { tid: { start: 480, end: 720 } })
    expect(await gjorOm()).toBe(2)
    const s = await serier(emil)
    expect(s.map((x) => [x.deler[0]!.fra, x.deler[0]!.til, x.deler[0]!.merknad ?? null, x.deler[0]!.tid ?? null]).sort()).toEqual(
      [
        [a, b, 'Kurs', null],
        [d, e, null, { start: 480, end: 720 }],
      ].sort(),
    )
    expect((await rader(emil, c!, c!)).get(c!)!.serie).toBeUndefined()
  })

  it('går ikke over helgen der periodene ikke går over fridagene', async () => {
    await nyVersjon(({ periodsBridgeDaysOff: _b, ...r }) => r)
    try {
      const alma = id('Alma Berg')
      const man = mandag(28)
      const dager = hverdager(man, 2)
      for (const d of dager) await sett(alma, d, S_ID.wishOff)
      expect(await gjorOm()).toBe(2)
      expect((await serier(alma)).map((s) => [s.deler[0]!.fra, s.deler[0]!.til]).sort()).toEqual([
        [man, dager[4]],
        [dager[5], dager[9]],
      ])
    } finally {
      await nyVersjon((r) => ({ ...r, periodsBridgeDaysOff: true }))
    }
  })

  it('gjør om en serie alle hverdager og en daglig serie med fast antall, og lar andre gjentakelser stå', async () => {
    const tobias = id('Tobias Lunde')
    const man = mandag(42)
    const fre = addDays(man, 11)
    const hverdag: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'dato', dato: fre } }
    const ferie = await lagre(tobias, [{ fra: man, anker: man, status: S_ID.vacation, regel: hverdag }])
    const borteStart = addDays(man, 14)
    const borte = await lagre(tobias, [{ fra: borteStart, anker: borteStart, status: S_ID.away, regel: { ...PERIODEREGEL, slutt: { type: 'antall', antall: 3 } } }], [])
    const kontorStart = addDays(man, 21)
    const kontor = await lagre(tobias, [{ fra: kontorStart, anker: kontorStart, status: S_ID.homeOffice, regel: { ...PERIODEREGEL, slutt: { type: 'antall', antall: 3 } } }])
    const toDager: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 3], slutt: { type: 'dato', dato: addDays(man, 60) } }
    const toDagersStart = addDays(man, 28)
    const annen = await lagre(tobias, [{ fra: toDagersStart, anker: toDagersStart, status: S_ID.wishOff, regel: toDager }])
    expect(await gjorOm()).toBe(2)
    const etter = new Map((await serier(tobias)).map((s) => [s.id, s]))
    expect(etter.get(ferie.id)!.deler).toEqual([{ fra: man, anker: man, til: fre, status: S_ID.vacation, regel: PERIODEREGEL }])
    expect(etter.get(ferie.id)!.revisjon).toBeGreaterThan(ferie.revisjon)
    expect(etter.get(borte.id)!.deler).toEqual([{ fra: borteStart, anker: borteStart, til: addDays(borteStart, 2), status: S_ID.away, regel: PERIODEREGEL }])
    expect(etter.get(kontor.id)!.deler).toEqual(kontor.deler)
    expect(etter.get(annen.id)!.deler).toEqual(annen.deler)
    // Helgen i ferien er nå en del av perioden.
    const r = await rader(tobias, man, fre)
    expect([...r].filter(([, o]) => o.serie === ferie.id).map(([d]) => d)).toEqual(alleDager(man, fre))
  })
})

describe('omgjøringen bakover (#849)', () => {
  it('slår sammen like registreringer før i dag over helgene og skriver helgene inn, også når alt er forbi', async () => {
    const noor = id('Noor Aasen')
    await medLenge(noor)
    const man = mandag(-84)
    const dager = hverdager(man, 2)
    expect(dager.at(-1)! < iDag).toBe(true)
    await historikk(noor, dager, S_ID.vacation)
    expect(await gjorOm()).toBe(1)
    const [s, ...andre] = await alleSerier(noor)
    expect(andre).toEqual([])
    const fre = dager.at(-1)!
    expect(s!.deler).toBe(`${man}..${fre}|${S_ID.vacation}|dag`)
    const r = await rader(noor, man, fre)
    expect([...r].filter(([, o]) => o.serie === s!.id).map(([d]) => d)).toEqual(alleDager(man, fre))
    expect(await gjorOm()).toBe(0)
  })

  it('fyller helgene før i dag i en periode som alt har den faste formen, og bare én gang', async () => {
    const sanna = id('Sanna Myhre')
    await medLenge(sanna)
    const man = mandag(-56)
    const dager = hverdager(man, 2)
    await historikk(sanna, dager, S_ID.vacation)
    const fre = dager.at(-1)!
    // Perioden laget før #849: den faste formen, men helgen før i dag er tom.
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
    expect(await gjorOm()).toBe(1)
    const r = await rader(sanna, man, fre)
    expect([...r].filter(([, o]) => o.serie === serie).map(([d]) => d)).toEqual(alleDager(man, fre))
    expect((await alleSerier(sanna))[0]!.revisjon).toBeGreaterThan(for_)
    expect(await gjorOm()).toBe(0)
  })
})

describe('Opplæring over helgen (#849)', () => {
  it('blir én periode der helgen hoppes over (Opplæring gjelder arbeidsdager), og ett forløp over helgen', async () => {
    const henrik = id('Henrik Dahl')
    const man = mandag(56)
    const dager = hverdager(man, 2)
    for (const d of dager) await sett(henrik, d, S_ID.training)
    expect(await gjorOm()).toBe(1)
    const [s] = await serier(henrik)
    const fre = dager.at(-1)!
    expect(s!.deler).toEqual([{ fra: man, anker: man, til: fre, status: S_ID.training, regel: PERIODEREGEL }])
    const r = await rader(henrik, man, fre)
    expect([...r].filter(([, o]) => o.serie === s!.id).map(([d]) => d)).toEqual(dager)
    // Forløpet går over den tomme helgen, fra begge uker.
    const f = (await forlop(man, addDays(man, 2))).filter((x) => x.medarbeider === henrik)
    expect(f).toEqual([{ medarbeider: henrik, status: S_ID.training, fra: man, til: fre }])
    // En registrering i helgen bryter.
    await sett(henrik, addDays(man, 5), S_ID.homeOffice)
    expect((await forlop(man, addDays(man, 2))).filter((x) => x.medarbeider === henrik).map((x) => x.til)).toEqual([dager[4]])
  })
})

describe('forløpene', () => {
  it('gir hele forløpet rundt tidsrommet, og «inntil videre» for en periode uten slutt', async () => {
    const ida = id('Ida Strand')
    const man = mandag(56)
    await lagre(ida, [{ fra: man, anker: man, status: S_ID.away, regel: PERIODEREGEL }])
    const midt = addDays(man, 10)
    const f = (await forlop(midt, midt)).filter((x) => x.medarbeider === ida)
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ status: S_ID.away, fra: man, apen: true })
    // Enkeltregistreringer på rad er også et forløp, uten «apen».
    const jonas = id('Jonas Vik')
    const tirs = addDays(mandag(70), 1)
    for (const d of [tirs, addDays(tirs, 1), addDays(tirs, 2)]) await sett(jonas, d, S_ID.homeOffice)
    const g = (await forlop(addDays(tirs, 1), addDays(tirs, 1))).filter((x) => x.medarbeider === jonas)
    expect(g).toEqual([{ medarbeider: jonas, status: S_ID.homeOffice, fra: tirs, til: addDays(tirs, 2) }])
  })

  it('gir periodens egen slutt når den går forbi dagen seriene er skrevet til', async () => {
    const maja = id('Maja Holte')
    const start = addDays(iDag, 300)
    const slutt = addDays(iDag, 420)
    await lagre(maja, [{ fra: start, anker: start, til: slutt, status: S_ID.vacation, regel: PERIODEREGEL }])
    const f = (await forlop(addDays(start, 5), addDays(start, 5))).filter((x) => x.medarbeider === maja)
    expect(f).toEqual([{ medarbeider: maja, status: S_ID.vacation, fra: start, til: slutt }])
  })
})

describe('«Fjern unntak»', () => {
  it('knytter en dato som ble valgt bort ved lagringen, til perioden igjen når den har periodens innhold', async () => {
    const live = id('Live Rønning')
    const man = mandag(84)
    const onsdag = addDays(man, 2)
    await sett(live, onsdag, S_ID.homeOffice)
    const s = await lagre(live, [{ fra: man, anker: man, til: addDays(man, 4), status: S_ID.vacation, regel: PERIODEREGEL }], [onsdag])
    const unntak = async () => (await serier(live))[0]! as Serie & { unntak: { dato: string; art: string }[] }
    expect((await unntak()).unntak).toEqual([expect.objectContaining({ dato: onsdag, art: 'utelatt' })])
    // Med en annen status enn perioden avvises det fortsatt.
    let rad = (await rader(live, onsdag, onsdag)).get(onsdag)!
    expect(await p.feilkode('adminB', 'select public.personal_gjenopprett_serieforekomst($1, $2, $3, $4)', [p.S, s.id, onsdag, rad.revisjon])).toBe('22023')
    await sett(live, onsdag, S_ID.vacation, { revisjon: rad.revisjon })
    rad = (await rader(live, onsdag, onsdag)).get(onsdag)!
    await p.kall('adminB', 'select public.personal_gjenopprett_serieforekomst($1, $2, $3, $4)', [p.S, s.id, onsdag, rad.revisjon])
    expect((await rader(live, onsdag, onsdag)).get(onsdag)!.serie).toBe(s.id)
    expect((await unntak()).unntak).toEqual([])
  })
})
