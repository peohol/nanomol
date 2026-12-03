/**
 * Slettet konto (B9, #690, docs/personal-pilot.md §1.3), etter
 * ChatGPT-kontrollen av PR #693: kollegenes forventede vaktbelastning
 * bakover står uendret når en konto slettes, lagrede forslag har ingen navn
 * som blir stående, og vaktandelene etter i dag fjernes.
 *
 * Et eget, virkelig (ikke testmiljø) fagmiljø K med funksjonen på og bare
 * syntetiske kontoer. Tidligere dager settes opp direkte i databasen, uten
 * utløsere: medlemskapet, kvalifikasjonene og stillingshistorikken begynte for
 * 30 dager siden, og Lise byttet fra overlege til LIS for 10 dager siden.
 *
 * Fasiten for Vakt 1 (én plass hver dag, begge kvalifisert, lik vaktandel,
 * vekt LIS 2 og overlege 1), regnet for hånd: de ti dagene da begge var
 * overleger, forventes 1/2 hver per dag; de ti dagene etter byttet 2/3 for
 * Lise og 1/3 for Ola. Over de 20 dagene: Lise 5 + 20/3, Ola 5 + 10/3.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Workload } from '@delt/personal/allocation'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { behandleFordeling } from '../../personal/fordeling/endepunkt'
import { objekt } from '../../personal/kalender/data'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { resolvePersonRefs } from '@delt/personal/allocation'
import { avsluttMedlemskap, opprettFagmiljo, opprettMedlem } from '../hjelp/persongalleri'
import { feilFra, opprettBruker } from '../hjelp/testdatabase'
import { ALT_PUBLISERT, byggPersonaldatabase, fordelingsoppsett, grunnlag, PILOT, settPublisertTil, testtoken, type Personaldatabase } from './database'

let p: Personaldatabase
let K: string
let iDag: string
let lis: string
let overlege: string
const konto = { ada: '', lise: '', ola: '', per: '', paal: '', vera: '', siv: '' }
const medarbeider: Record<keyof typeof konto, string> = { ada: '', lise: '', ola: '', per: '', paal: '', vera: '', siv: '' }
const ETTERNAVN = { ada: 'Adamsen', lise: 'Lisebakk', ola: 'Olavsrud', per: 'Perlund', paal: 'Paalsby', vera: 'Veraas', siv: 'Sivertsen' } as const

/** Som superbruker uten utløsere: for å sette opp tidligere dager. */
const utenUtlosere = (sql: string, parametre: unknown[] = []) =>
  p.somServer(async (tx) => {
    await tx.query('set local session_replication_role = replica')
    await tx.query(sql, parametre)
  })
const slett = (bruker: string) => p.somServer((tx) => tx.query('delete from auth.users where id = $1', [bruker]))

async function post(kropp: Record<string, unknown>): Promise<{ status: number; svar: Record<string, unknown> }> {
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', { method: 'POST', headers: { authorization: `Bearer ${testtoken(konto.ada)}` }, body: JSON.stringify(kropp) }),
    {},
    fordelingsoppsett(p),
  )
  return { status: r.status, svar: JSON.parse(await r.text()) as Record<string, unknown> }
}

/** Forventet antall Vakt 1 per medarbeider de 20 dagene før i dag, som lokal administrator. */
async function forventet(): Promise<Map<string, number>> {
  const r = await post({ fagmiljo: K, handling: 'belastning', fra: addDays(iDag, -20), til: addDays(iDag, -1) })
  expect(r.status).toBe(200)
  const b = r.svar.belastning as Workload
  const rader = b.types.find((t) => t.statusId === S_ID.duty1)!.rows
  return new Map(rader.map((x) => [x.personId, x.before.expected!]))
}

/** Alle radene i skjemaet `personal` som tekst. */
async function personalTekst(): Promise<string> {
  const { rows } = await p.db.query<{ t: string }>(`select table_name as t from information_schema.tables where table_schema = 'personal' and table_type = 'BASE TABLE'`)
  let ut = ''
  for (const { t } of rows) ut += (await p.db.query<{ x: string | null }>(`select string_agg(r::text, ' ') as x from personal.${t} r`)).rows[0]!.x ?? ''
  return ut
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  iDag = (await p.db.query<{ d: string }>(`select intern.stillingsdag()::text as d`)).rows[0]!.d
  // Egne stillinger, så testen kan fjerne dem fra lista: «LIS» har bare Lise hatt.
  const leger = (await p.db.query<{ id: string }>(`select id from public.stillingskategorier where navn = 'Leger'`)).rows[0]!.id
  lis = await p.kall<string>('systemarkitekt', `select public.lagre_stilling(null, $1, 'Test-LIS')`, [leger])
  overlege = await p.kall<string>('systemarkitekt', `select public.lagre_stilling(null, $1, 'Test-overlege')`, [leger])
  for (const k of Object.keys(konto) as (keyof typeof konto)[]) {
    konto[k] = await opprettBruker(p.db, { brukernavn: `test.b9${k}`, fornavn: k[0]!.toUpperCase() + k.slice(1), etternavn: ETTERNAVN[k], rolle: 'user' })
  }
  K = await opprettFagmiljo(p.db, { nokkel: 'test-kontosletting', navn: 'Kontosletting (syntetisk)', administrator: konto.ada })
  for (const k of ['lise', 'ola', 'per', 'paal', 'vera', 'siv'] as const) await opprettMedlem(p.db, konto[k], K, { primaer: true })
  await p.somServer((tx) => tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal', $1, 'Syntetisk godkjenning i testen')`, [K]))
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Syntetisk fagmiljø i testen')`, [K])
  // Én Vakt 1 hver dag, ingen Vakt 2, vekt LIS 2 og overlege 1.
  const regler = {
    ...PILOT,
    workCalendar: { weekdays: [true, true, true, true, true, true, true], holidays: true },
    staffing: PILOT.staffing.map((b) =>
      b.statusId === S_ID.duty1
        ? { ...b, perWeekday: [1, 1, 1, 1, 1, 1, 1], onHolidays: true, categoryWeights: { [lis]: 2, [overlege]: 1 } }
        : { ...b, perWeekday: [0, 0, 0, 0, 0, 0, 0], onHolidays: false, categoryWeights: {} },
    ),
  }
  await p.kall(konto.ada, 'select public.personal_lagre_oppsett($1, $2, null)', [
    K,
    JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler }),
  ])
  const g = await grunnlag(p, konto.ada, K)
  for (const k of Object.keys(konto) as (keyof typeof konto)[]) medarbeider[k] = g.medarbeidere.find((m) => m.navn.endsWith(ETTERNAVN[k]))?.id ?? ''

  // Tidligere dager: oppsettet, medlemskapet og kvalifikasjonene fra for 30 dager siden.
  const start = addDays(iDag, -30)
  await utenUtlosere('update personal.oppsett set gjelder_fra = $2 where fagmiljo_id = $1', [K, '2000-01-01'])
  await utenUtlosere('update personal.medarbeidere set aktiv_fra = $2 where fagmiljo_id = $1', [K, start])
  await utenUtlosere('update personal.medarbeiderperioder x set fra = $2 from personal.medarbeidere m where m.id = x.medarbeider_id and m.fagmiljo_id = $1', [K, start])
  for (const k of ['lise', 'ola'] as const) {
    await utenUtlosere(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, $3)`, [medarbeider[k], S_ID.duty1, start])
  }
  // Én Vakt 1 hver av de 20 dagene før i dag, annenhver dag til Lise og Ola: belastningen regnes for dager med vakter.
  await utenUtlosere(
    `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
     select $1, case when n % 2 = 0 then $2::uuid else $3::uuid end, current_date, $4, 1 from generate_series(1, 20) n`.replace('current_date', `($5::date - n)`),
    [K, medarbeider.lise, medarbeider.ola, S_ID.duty1, iDag],
  )
  // Stillingene: Ola er overlege; Lise var overlege og ble LIS for ti dager siden.
  await utenUtlosere('delete from intern.stillingshistorikk where bruker_id = any($1)', [[konto.lise, konto.ola]])
  await utenUtlosere(`insert into intern.stillingshistorikk (bruker_id, fra, stilling_id) values ($1, null, $3), ($1, $4, $2), ($5, null, $3)`, [
    konto.lise,
    lis,
    overlege,
    addDays(iDag, -10),
    konto.ola,
  ])
  await utenUtlosere('update public.profiles set stilling_id = $2 where id = $1', [konto.lise, lis])
  await utenUtlosere('update public.profiles set stilling_id = $2 where id = $1', [konto.ola, overlege])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('slettet konto: det kollegene har bakover (B9)', () => {
  it('regner forventet Vakt 1 etter den daterte stillingen, også etter at kontoen er slettet', async () => {
    const for_ = await forventet()
    expect(for_.get(medarbeider.lise)).toBeCloseTo(5 + 20 / 3, 6)
    expect(for_.get(medarbeider.ola)).toBeCloseTo(5 + 10 / 3, 6)

    expect(await feilFra(() => slett(konto.lise))).toBeNull()

    const etter = await forventet()
    expect(etter.get(medarbeider.lise)).toBeCloseTo(5 + 20 / 3, 6)
    expect(etter.get(medarbeider.ola)).toBeCloseTo(5 + 10 / 3, 6)
    // Stillingen står bakover uten navn og konto, og Lise vises med den siste.
    const m = (await grunnlag(p, konto.ada, K)).medarbeidere.find((x) => x.id === medarbeider.lise)!
    expect(m).toMatchObject({ navn: 'Tidligere medarbeider', stilling: lis, aktiv_til: iDag })
    const { rows } = await p.db.query<{ fra: string; til: string; stilling_id: string }>(
      'select fra::text, til::text, stilling_id from personal.tidligere_stillinger where medarbeider_id = $1 order by fra',
      [medarbeider.lise],
    )
    expect(rows).toEqual([
      { fra: addDays(iDag, -30), til: addDays(iDag, -11), stilling_id: overlege },
      { fra: addDays(iDag, -10), til: iDag, stilling_id: lis },
    ])
  })

  it('beholder vekten når stillingen fjernes fra lista etter slettingen, eller før (K-MED-6)', async () => {
    // Bare Lise, hvis konto er slettet, har hatt «Test-LIS»: stillingen huskes likevel med navnet.
    expect(await p.kall('systemarkitekt', 'select public.fjern_stilling($1, null)', [lis])).toBe(0)
    expect((await p.db.query('select navn from intern.fjernede_stillinger where id = $1', [lis])).rows).toEqual([{ navn: 'Test-LIS' }])
    let n = await forventet()
    expect(n.get(medarbeider.lise)).toBeCloseTo(5 + 20 / 3, 6)
    expect(n.get(medarbeider.ola)).toBeCloseTo(5 + 10 / 3, 6)

    // Motsatt rekkefølge: Ola får en annen stilling fra i dag (av den lokale administratoren, B14), «Test-overlege»
    // fjernes mens historikken hans viser til den, og så slettes kontoen.
    const annen = (await p.db.query<{ id: string }>(`select id from public.stillinger where navn = 'Overlege'`)).rows[0]!.id
    await p.kall(konto.ada, 'select public.sett_stilling($1, $2)', [konto.ola, annen])
    expect(await p.kall('systemarkitekt', 'select public.fjern_stilling($1, null)', [overlege])).toBe(0)
    expect(await feilFra(() => slett(konto.ola))).toBeNull()
    n = await forventet()
    expect(n.get(medarbeider.lise)).toBeCloseTo(5 + 20 / 3, 6)
    expect(n.get(medarbeider.ola)).toBeCloseTo(5 + 10 / 3, 6)
  })

  it('tar bare vare på stillingen i medlemsperiodene, også med opphold og gjeninntreden', async () => {
    // Siv var medlem for 30–25 dager siden og igjen fra for 5 dager siden; i oppholdet byttet hen stilling to ganger.
    const m = medarbeider.siv
    await utenUtlosere('delete from personal.medarbeiderperioder where medarbeider_id = $1', [m])
    await utenUtlosere('insert into personal.medarbeiderperioder (medarbeider_id, fra, til) values ($1, $2, $3), ($1, $4, null)', [
      m,
      addDays(iDag, -30),
      addDays(iDag, -25),
      addDays(iDag, -5),
    ])
    const annen = (await p.db.query<{ id: string }>(`select id from public.stillinger where navn = 'Kjemiker'`)).rows[0]!.id
    const lege = (await p.db.query<{ id: string }>(`select id from public.stillinger where navn = 'LIS'`)).rows[0]!.id
    await utenUtlosere('delete from intern.stillingshistorikk where bruker_id = $1', [konto.siv])
    await utenUtlosere(`insert into intern.stillingshistorikk (bruker_id, fra, stilling_id) values ($1, null, $2), ($1, $3, $4), ($1, $5, $2)`, [
      konto.siv,
      lege,
      addDays(iDag, -20),
      annen,
      addDays(iDag, -10),
    ])
    await utenUtlosere('update public.profiles set stilling_id = $2 where id = $1', [konto.siv, lege])

    expect(await feilFra(() => slett(konto.siv))).toBeNull()

    const { rows } = await p.db.query<{ fra: string; til: string; stilling_id: string }>(
      'select fra::text, til::text, stilling_id from personal.tidligere_stillinger where medarbeider_id = $1 order by fra',
      [m],
    )
    // Ingenting fra oppholdet, da hen var kjemiker.
    expect(rows).toEqual([
      { fra: addDays(iDag, -30), til: addDays(iDag, -25), stilling_id: lege },
      { fra: addDays(iDag, -5), til: iDag, stilling_id: lege },
    ])
    expect((await grunnlag(p, konto.ada, K)).medarbeidere.find((x) => x.id === m)).toMatchObject({ stilling: lege, aktiv_til: iDag })
  })
})

describe('slettet konto: navn i lagrede forslag (B9)', () => {
  it('lagrer forslaget med henvisninger, og ingen navn står igjen etter slettingen, med aktivt eller avsluttet medlemskap', async () => {
    // Per og Pål har hver sin publiserte Vakt 1, og mister så kvalifikasjonen: vaktene bryter reglene, men står.
    const d1 = addDays(iDag, 3)
    const d2 = addDays(iDag, 4)
    await settPublisertTil(p, ALT_PUBLISERT, K)
    for (const [k, dato] of [['per', d1], ['paal', d2]] as const) {
      const m = (await grunnlag(p, konto.ada, K)).medarbeidere.find((x) => x.id === medarbeider[k])!
      await p.kall(konto.ada, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [K, m.id, JSON.stringify([S_ID.duty1]), (m as { revisjon?: number }).revisjon ?? 1])
      await p.kall(konto.ada, 'select public.personal_endre_kalender($1, $2)', [K, JSON.stringify([{ medarbeider: m.id, dato, revisjon: null, status: S_ID.duty1 }])])
      const m2 = (await grunnlag(p, konto.ada, K)).medarbeidere.find((x) => x.id === medarbeider[k])!
      await p.kall(konto.ada, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [K, m2.id, JSON.stringify([]), (m2 as { revisjon?: number }).revisjon ?? 1])
    }

    const r = await post({ fagmiljo: K, fra: d1, til: d2, modus: 'new', forventetRevisjon: null })
    expect(r.status).toBe(200)
    // Den som lager forslaget, ser navnene.
    const visteNotater = (objekt(r.svar.forslag).notes as string[]).join(' ')
    expect(visteNotater).toContain(`Per ${ETTERNAVN.per}`)
    expect(visteNotater).toContain(`Paal ${ETTERNAVN.paal}`)
    // Det lagrede forslaget har bare henvisningene.
    const notater = lesKladdsvar(await p.kall(konto.ada, 'select public.personal_kladd($1)', [K])).kladd!.forslag!.notater
    expect(notater.join(' ')).toContain(`{{person:${medarbeider.per}}}`)
    expect(notater.join(' ')).toContain(`{{person:${medarbeider.paal}}}`)
    for (const k of ['per', 'paal'] as const) expect(await personalTekst(), k).not.toContain(ETTERNAVN[k])

    // Pål slutter først; så slettes begge kontoene.
    await avsluttMedlemskap(p.db, konto.paal, K)
    expect(await feilFra(() => slett(konto.paal))).toBeNull()
    expect(await feilFra(() => slett(konto.per))).toBeNull()

    for (const k of ['per', 'paal'] as const) expect(await personalTekst(), k).not.toContain(ETTERNAVN[k])
    // Forslaget er foreldet, og notatene viser «Tidligere medarbeider».
    const kladd = (await lesKladdsvar(await p.kall(konto.ada, 'select public.personal_kladd($1)', [K]))).kladd!
    expect(kladd.forslag!.foreldet).toBe(true)
    const navnPaa = new Map((await grunnlag(p, konto.ada, K)).medarbeidere.map((m) => [m.id, m.navn]))
    const vist = kladd.forslag!.notater.map((n) => resolvePersonRefs(n, (id) => navnPaa.get(id))).join(' ')
    expect(vist).toContain('(Tidligere medarbeider)')
    expect(vist).not.toContain('{{person:')
  })
})

describe('slettet konto: vaktandelene etter i dag (B9)', () => {
  it('fjerner ordinære endringer og midlertidige perioder etter i dag, og lar det som gjaldt til og med i dag stå', async () => {
    const m = (await grunnlag(p, konto.ada, K)).medarbeidere.find((x) => x.id === medarbeider.vera)!
    // Tidligere dager settes direkte; i dag og fremover lagres som vanlig.
    const fortid = { ordinary: [{ from: addDays(iDag, -20), percent: 80 }], temporary: [{ id: 'fortid', from: addDays(iDag, -15), to: addDays(iDag, -12), percent: 50 }] }
    await utenUtlosere(`insert into personal.vaktandeler (medarbeider_id, plan) values ($1, $2)`, [m.id, JSON.stringify(fortid)])
    const plan = {
      ordinary: [...fortid.ordinary, { from: addDays(iDag, 10), percent: 60 }],
      temporary: [...fortid.temporary, { id: 'over', from: addDays(iDag, -2), to: addDays(iDag, 5), percent: 40 }, { id: 'senere', from: addDays(iDag, 20), to: addDays(iDag, 30), percent: 0 }],
    }
    const revisjon = (await p.db.query<{ r: number }>('select revisjon as r from personal.medarbeidere where id = $1', [m.id])).rows[0]!.r
    await utenUtlosere(`update personal.vaktandeler set plan = $2 where medarbeider_id = $1`, [m.id, JSON.stringify(plan)])
    // Medlemskapet var avsluttet fra før: vaktandelene etter i dag sto likevel.
    await avsluttMedlemskap(p.db, konto.vera, K)
    expect((await p.db.query<{ plan: unknown }>('select plan from personal.vaktandeler where medarbeider_id = $1', [m.id])).rows[0]!.plan).toEqual(plan)

    expect(await feilFra(() => slett(konto.vera))).toBeNull()

    expect((await p.db.query<{ plan: unknown }>('select plan from personal.vaktandeler where medarbeider_id = $1', [m.id])).rows[0]!.plan).toEqual({
      ordinary: fortid.ordinary,
      temporary: [...fortid.temporary, { id: 'over', from: addDays(iDag, -2), to: iDag, percent: 40 }],
    })
    expect((await p.db.query<{ r: number }>('select revisjon as r from personal.medarbeidere where id = $1', [m.id])).rows[0]!.r).toBeGreaterThan(revisjon)
  })
})
