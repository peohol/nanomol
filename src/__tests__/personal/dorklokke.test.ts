/**
 * Dørklokken for personalkalenderen (P3, #631, docs/personal-database.md,
 * «Dørklokken»; docs/personal.md §8.7, «Sanntid»): `public.personal_klokker`
 * har én rad per fagmiljø og måned og én for grunnlaget, uten innhold. Den
 * ringer når det kollegaene ser i kalenderen eller grunnlaget endres, aldri
 * for et fritak alene (A-FRI-04, K-TIL-4), og bare den som har kalenderen i
 * fagmiljøet, ser den (K-TIL-1). Klienten abonnerer med
 * `lagAbonner(klient, { tabell: 'personal_klokker', nokkel: 'fagmiljo_id', hendelser: '*' })`
 * og henter måneden i `maned` på nytt, eller grunnlaget når den er tom.
 *
 * Sandkasse (S) og et andre testmiljø (T), med funksjonen på og bare
 * syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, addMonths, startOfMonth } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { opprettFagmiljo, type Person } from '../hjelp/persongalleri'
import { feilFra, som } from '../hjelp/testdatabase'
import { byggPersonaldatabase, grunnlag, kalender, migrasjon, PILOT, PILOT_I_UTPROVINGEN, type Personaldatabase } from './database'

let p: Personaldatabase
let T: string
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const NULLSTILT = '2000-01-01T00:00:00Z'

/** Fagmiljøet som en bokstav i svarene. */
const navnPa = (f: string) => (f === p.S ? 'S' : f === T ? 'T' : f)
const omfang = (r: { fagmiljo_id: string; maned: string | null }) => `${navnPa(r.fagmiljo_id)} ${r.maned ?? 'grunnlag'}`

/** Radene i dørklokken personen ser. */
const synlige = (person: Person | string) =>
  som(
    p.db,
    p.id(person),
    async (tx) => (await tx.query<{ fagmiljo_id: string; maned: string | null }>(`select fagmiljo_id, maned::text from public.personal_klokker`)).rows,
  ).then((rader) => rader.map(omfang).sort())

/** Det handlingen ringte: radene som er laget eller ringt etter at alle ble nullstilt. */
async function ringt(handling: () => Promise<unknown>): Promise<string[]> {
  await p.somServer((tx) => tx.query(`update public.personal_klokker set siste_endring = $1`, [NULLSTILT]))
  await handling()
  const { rows } = await p.db.query<{ fagmiljo_id: string; maned: string | null }>(
    `select fagmiljo_id, maned::text from public.personal_klokker where siste_endring > $1`,
    [NULLSTILT],
  )
  return rows.map(omfang).sort()
}

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const endre = (
  person: Person,
  endringer: { medarbeider: string; dato: string; revisjon: number | null; status: string | null; merknad?: string }[],
  fagmiljo = p.S,
) => p.kall(person, ENDRE, [fagmiljo, JSON.stringify(endringer)])
const celle = async (navn: string, dato: string, fagmiljo = p.S, admin: Person = 'arkitektB') =>
  (await kalender(p, admin, dato, dato, fagmiljo)).oppforinger.find((o) => o.medarbeider === id(navn))
const sett = async (navn: string, dato: string, status: string | null, merknad?: string) =>
  endre('adminB', [{ medarbeider: id(navn), dato, revisjon: (await celle(navn, dato))?.revisjon ?? null, status, ...(merknad ? { merknad } : {}) }])

/** Den første dagen i måneden `n` måneder frem. */
const maned = (n: number) => addMonths(startOfMonth(iDag), n)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)

  T = await opprettFagmiljo(p.db, { nokkel: 'sandkasse-to', navn: 'Sandkasse to', administrator: p.id('systemarkitekt') })
  await som(p.db, p.id('systemarkitekt'), (tx) => tx.query(`select public.sett_testmiljo($1, true, 'Andre testmiljø i testen')`, [T]))
  await p.somServer(async (tx) => {
    await tx.query(
      `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
       values ($1, 1, '2000-01-01', 'Europe/Oslo', 1, false, $2)`,
      [T, JSON.stringify({ ...PILOT, staffing: PILOT.staffing.map((b) => ({ ...b, categoryWeights: {} })) })],
    )
    const { rows } = await tx.query<{ id: string }>(
      `insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra) values ($1, 'Tora Tvers', '2026-01-01') returning id`,
      [T],
    )
    ider.set('Tora Tvers', rows[0]!.id)
  })
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [T])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('dørklokken for personalkalenderen', () => {
  it('har bare fagmiljøet, måneden og tidspunktet, og ligger i publikasjonen sanntiden lytter på', async () => {
    const kolonner = (
      await p.db.query<{ column_name: string }>(
        `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'personal_klokker' order by ordinal_position`,
      )
    ).rows.map((r) => r.column_name)
    expect(kolonner).toEqual(['id', 'fagmiljo_id', 'maned', 'siste_endring'])
    expect((await p.db.query(`select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'personal_klokker'`)).rows).toHaveLength(
      1,
    )
  })

  it('ringer måneden når en celle endres, én rad per måned, og ikke grunnlaget', async () => {
    const [a, b] = [addDays(maned(1), 2), addDays(maned(2), 3)]
    expect(await ringt(() => sett('Alma Berg', a, S_ID.away))).toEqual([`S ${maned(1)}`])
    // Flere celler i to måneder i én endring: hver måned én gang.
    expect(
      await ringt(() =>
        endre('adminB', [
          { medarbeider: id('Tobias Lunde'), dato: a, revisjon: null, status: S_ID.vacation },
          { medarbeider: id('Jonas Vik'), dato: addDays(a, 1), revisjon: null, status: S_ID.vacation },
          { medarbeider: id('Jonas Vik'), dato: b, revisjon: null, status: S_ID.homeOffice },
        ]),
      ),
    ).toEqual([`S ${maned(1)}`, `S ${maned(2)}`])
    // Ny merknad, ny status og fjernet registrering er det kollegaene ser.
    expect(await ringt(() => sett('Alma Berg', a, S_ID.away, 'Kurs'))).toEqual([`S ${maned(1)}`])
    expect(await ringt(() => sett('Jonas Vik', b, S_ID.research))).toEqual([`S ${maned(2)}`])
    expect(await ringt(() => sett('Jonas Vik', b, null))).toEqual([`S ${maned(2)}`])
    // Også rett i tabellen, og en låst registrering.
    expect(
      await ringt(() =>
        p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [id('Alma Berg'), a])),
      ),
    ).toEqual([`S ${maned(1)}`])
  })

  it('ringer ikke når bare fritaket endres, så hendelsene er like med og uten fritak (A-FRI-04, K-TIL-4)', async () => {
    const dag = addDays(maned(3), 4)
    await sett('Noor Aasen', dag, S_ID.away)
    const fritak = async (pa: boolean) => {
      const o = (await celle('Noor Aasen', dag))!
      return p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, $4, $5, $6)', [p.S, id('Noor Aasen'), dag, pa, o.revisjon, o.fritak_revisjon])
    }
    expect(await ringt(() => fritak(true))).toEqual([])
    expect(await ringt(() => fritak(false))).toEqual([])
    // Det samme rett i tabellen.
    expect(
      await ringt(() =>
        p.somServer((tx) => tx.query('update personal.oppforinger set fritak = true where medarbeider_id = $1 and dato = $2', [id('Noor Aasen'), dag])),
      ),
    ).toEqual([])
    // En ny merknad ringer som ellers, med og uten fritak.
    expect(await ringt(() => sett('Noor Aasen', dag, S_ID.away, 'Rom 2'))).toEqual([`S ${maned(3)}`])
  })

  it('ringer grunnlaget når oppsettet, innstillingene, de vaktplanansvarlige eller navnene endres', async () => {
    const g = (await grunnlag(p, 'arkitektB')).medarbeidere.find((m) => m.navn === 'Ida Strand')! as unknown as { id: string; revisjon: number }
    expect(
      await ringt(() => p.kall('adminB', 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [p.S, g.id, JSON.stringify([S_ID.duty2]), g.revisjon])),
    ).toEqual(['S grunnlag'])
    const revisjon = ((await grunnlag(p, 'arkitektB')).medarbeidere.find((m) => m.navn === 'Ida Strand')! as unknown as { revisjon: number }).revisjon
    expect(
      await ringt(() =>
        p.kall('adminB', 'select public.personal_lagre_vaktandel($1, $2, $3, $4)', [
          p.S,
          g.id,
          JSON.stringify({ ordinary: [{ from: iDag, percent: 50 }], temporary: [] }),
          revisjon,
        ]),
      ),
    ).toEqual(['S grunnlag'])
    const regler = (await grunnlag(p, 'arkitektB')).regelsett.at(-1)!
    const { version, effectiveFrom: _e, ...resten } = regler
    expect(
      await ringt(() =>
        p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [
          p.S,
          JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: resten }),
          version,
        ]),
      ),
    ).toEqual(['S grunnlag'])
    expect(await ringt(() => p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('systemarkitekt')]))).toEqual([
      'S grunnlag',
    ])
    expect(await ringt(() => p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, false)', [p.S, p.id('systemarkitekt')]))).toEqual([
      'S grunnlag',
    ])
    // Navnet på en vaktplanansvarlig står i grunnlaget; navnet på en som ikke er med i noen kalender, gjør ikke det.
    const navn = (person: Person, fornavn: string) =>
      p.somServer((tx) => tx.query('update public.profiles set first_name = $2 where id = $1', [p.id(person), fornavn]))
    expect(await ringt(() => navn('adminB', 'Bodil'))).toEqual(['S grunnlag'])
    expect(await ringt(() => navn('vanligA', 'Arne'))).toEqual([])
  })

  it('viser hvert fagmiljø bare til dem som har kalenderen der (K-TIL-1)', async () => {
    await sett('Alma Berg', addDays(maned(1), 5), S_ID.vacation)
    await endre('systemarkitekt', [{ medarbeider: id('Tora Tvers'), dato: addDays(maned(1), 5), revisjon: null, status: S_ID.vacation }], T)
    const iS = await synlige('arkitektB')
    expect(iS.length).toBeGreaterThan(0)
    expect(iS.every((r) => r.startsWith('S '))).toBe(true)
    expect(await synlige('vanligB')).toEqual(iS)
    // Systemarkitekten er med i begge testmiljøene.
    const begge = await synlige('systemarkitekt')
    expect(begge.filter((r) => r.startsWith('T '))).toEqual([`T ${maned(1)}`, 'T grunnlag'])
    expect(begge.filter((r) => r.startsWith('S '))).toEqual(iS)
    // Ikke medlem, eller uten aktivt medlemskap: ingenting.
    for (const person of ['vanligA', 'adminA', 'dobbeltAB', 'utenMedlemskap', 'tidligereAdmin'] as const) expect(await synlige(person), person).toEqual([])
    // Under utprøving har bare systemarkitektene med eget medlemskap funksjonen (K-SKJ-1).
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'utprøving', 'Utprøving i testen')`, [p.S])
    try {
      expect(await synlige('vanligB')).toEqual([])
      expect(await synlige('adminB')).toEqual([])
      expect((await synlige('systemarkitekt')).filter((r) => r.startsWith('S '))).toEqual(iS)
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
    }
  })

  it('gir klienten måneden som den første dagen i måneden, og kan ikke skrives fra nettleseren', async () => {
    const rad = await som(
      p.db,
      p.id('vanligB'),
      async (tx) =>
        (
          await tx.query<{ rad: { fagmiljo_id: string; maned: string | null } }>(
            `select row_to_json(k) as rad from public.personal_klokker k where maned is not null limit 1`,
          )
        ).rows[0]!.rad,
    )
    // Som sanntidshendelsen gir raden: Kalenderdata.tsx leser måneden som `maned.slice(0, 7)`.
    expect(rad).toMatchObject({ fagmiljo_id: p.S })
    expect(rad.maned).toMatch(/^\d{4}-\d{2}-01$/)
    for (const sql of [
      `insert into public.personal_klokker (fagmiljo_id, maned) values ('${p.S}', '2030-01-01')`,
      `update public.personal_klokker set siste_endring = now()`,
      `delete from public.personal_klokker`,
    ]) {
      for (const person of ['vanligB', 'arkitektB'] as const) {
        expect((await feilFra(() => som(p.db, p.id(person), (tx) => tx.query(sql))))?.code, `${person}: ${sql}`).toBe('42501')
      }
    }
  })

  it('ringer grunnlaget når Sandkasse får hvert sitt ikon for Vakt 1 og Vakt 2, som domenet', async () => {
    const blokk = /do \$vaktikoner\$[\s\S]*?\$vaktikoner\$;/.exec(migrasjon('personal_egne_statuser'))![0]
    const statuser = async () => (await grunnlag(p, 'arkitektB')).regelsett.map((r) => r.statuses)
    const for_ = await statuser()
    expect(for_.at(-1)).toEqual(PILOT_I_UTPROVINGEN.statuses)
    expect(await ringt(() => p.somServer((tx) => tx.exec(blokk)))).toEqual(['S grunnlag'])
    const etter = await statuser()
    // En ny versjon fra i dag; de tidligere står.
    expect(etter.slice(0, -1)).toEqual(for_)
    expect(etter.at(-1)).toEqual(PILOT.statuses)
    expect((await grunnlag(p, 'arkitektB')).regelsett.at(-1)!.effectiveFrom).toBe(iDag)
    // Og bare én gang.
    expect(await ringt(() => p.somServer((tx) => tx.exec(blokk)))).toEqual([])
    expect(await statuser()).toEqual(etter)
  })
})
