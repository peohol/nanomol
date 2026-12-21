/**
 * Dørklokken for personalkalenderen (P3, #631, docs/personal-database.md,
 * «Dørklokken»; docs/personal.md §8.7, «Sanntid»): `public.personal_klokker`
 * har én rad per fagmiljø og måned og én for grunnlaget, uten innhold. Den
 * ringer når det kollegaene ser i kalenderen eller grunnlaget endres, og bare
 * den som har kalenderen i fagmiljøet, ser den (K-TIL-1). Et fritak alene
 * ringer bare fritaksraden for måneden (`slag = 'fritak'`), som bare de som
 * kan gi vaktfritak i fagmiljøet, ser, så de andre får de samme hendelsene
 * med og uten fritak (A-FRI-04, A-FRI-06, K-TIL-4). Klienten abonnerer med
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
import { ALT_PUBLISERT, byggPersonaldatabase, settPublisertTil, grunnlag, kalender, migrasjon, PILOT, PILOT_I_UTPROVINGEN, utenB24, utenMote, utenPerioder, utenSkjerming, type Personaldatabase } from './database'

let p: Personaldatabase
let T: string
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const NULLSTILT = '2000-01-01T00:00:00Z'

/** Fagmiljøet som en bokstav i svarene. */
const navnPa = (f: string) => (f === p.S ? 'S' : f === T ? 'T' : f)
type Rad = { fagmiljo_id: string; maned: string | null; slag: string }
const omfang = (r: Rad) => `${navnPa(r.fagmiljo_id)} ${r.maned ?? 'grunnlag'}${r.slag === 'fritak' ? ' fritak' : ''}`

/** Radene i dørklokken personen ser. */
const synlige = (person: Person | string) =>
  som(
    p.db,
    p.id(person),
    async (tx) => (await tx.query<Rad>(`select fagmiljo_id, maned::text, slag from public.personal_klokker`)).rows,
  ).then((rader) => rader.map(omfang).sort())

/** Det handlingen ringte: radene som er laget eller ringt etter at alle ble nullstilt. */
async function ringt(handling: () => Promise<unknown>): Promise<string[]> {
  await p.somServer((tx) => tx.query(`update public.personal_klokker set siste_endring = $1`, [NULLSTILT]))
  await handling()
  const { rows } = await p.db.query<Rad>(
    `select fagmiljo_id, maned::text, slag from public.personal_klokker where siste_endring > $1`,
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
  await settPublisertTil(p, ALT_PUBLISERT)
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
  it('har bare en ugjennomsiktig nøkkel, fagmiljøet, måneden, slaget og tidspunktet, og ligger i publikasjonen sanntiden lytter på', async () => {
    const kolonner = (
      await p.db.query<{ column_name: string }>(
        `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'personal_klokker' order by ordinal_position`,
      )
    ).rows.map((r) => r.column_name)
    expect(kolonner).toEqual(['id', 'fagmiljo_id', 'maned', 'slag', 'siste_endring'])
    expect((await p.db.query(`select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'personal_klokker'`)).rows).toHaveLength(
      1,
    )
  })

  it('røper ikke skjult fritaksaktivitet i noe av raden en kollega kan lese: ingen teller, og de samme radene (K-DAT-1, A-FRI-04, A-FRI-06)', async () => {
    // Ingen kolonne er en teller: ikke identity, ikke en sekvens, og nøkkelen er en tilfeldig uuid.
    const kolonner = (
      await p.db.query<{ column_name: string; data_type: string; is_identity: string; column_default: string | null }>(
        `select column_name, data_type, is_identity, column_default from information_schema.columns where table_schema = 'public' and table_name = 'personal_klokker'`,
      )
    ).rows
    expect(kolonner.filter((k) => k.is_identity === 'YES' || /nextval/.test(k.column_default ?? '')).map((k) => k.column_name)).toEqual([])
    expect(kolonner.find((k) => k.column_name === 'id')).toMatchObject({ data_type: 'uuid', column_default: 'gen_random_uuid()' })

    // Alt kollegaen kan lese, hele radene, før og etter fritak i måneder uten noen rad fra før (nye fritaksrader).
    const alt = (person: Person) =>
      som(p.db, p.id(person), async (tx) => (await tx.query<Rad & { id: string; siste_endring: string }>(`select * from public.personal_klokker order by fagmiljo_id, maned nulls first, slag`)).rows)
    const [d1, d2] = [addDays(maned(7), 1), addDays(maned(8), 1)]
    await sett('Alma Berg', d1, S_ID.away)
    await sett('Alma Berg', d2, S_ID.away)
    const for_ = await alt('vanligB')
    for (const dag of [d1, d2, d1]) {
      const c = (await celle('Alma Berg', dag))!
      await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, $4, $5, $6)', [p.S, id('Alma Berg'), dag, !c.fritak, c.revisjon, c.fritak_revisjon])
    }
    expect(await synlige('arkitektB')).toEqual(expect.arrayContaining([`S ${maned(7)} fritak`, `S ${maned(8)} fritak`]))
    expect(await alt('vanligB')).toEqual(for_)
    // Den neste ordinære ringingen i en ny måned har bare innholdsløse felt og en nøkkel uten rekkefølge.
    await sett('Alma Berg', addDays(maned(9), 1), S_ID.away)
    const ny = (await alt('vanligB')).filter((r) => !for_.some((f) => f.id === r.id))
    expect(ny).toHaveLength(1)
    expect(Object.keys(ny[0]!).sort()).toEqual(['fagmiljo_id', 'id', 'maned', 'siste_endring', 'slag'])
    expect(ny[0]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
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

  it('ringer bare fritaksraden når bare fritaket endres, så de andre får de samme hendelsene med og uten fritak (A-FRI-04, A-FRI-06)', async () => {
    const dag = addDays(maned(3), 4)
    await sett('Noor Aasen', dag, S_ID.away)
    const o = async () => (await celle('Noor Aasen', dag))!
    const fritak = async (pa: boolean) => {
      const c = await o()
      return p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, $4, $5, $6)', [p.S, id('Noor Aasen'), dag, pa, c.revisjon, c.fritak_revisjon])
    }
    expect(await ringt(() => fritak(true))).toEqual([`S ${maned(3)} fritak`])
    expect(await ringt(() => fritak(false))).toEqual([`S ${maned(3)} fritak`])
    // Også i samme endring som kalenderen, og rett i tabellen.
    const c = await o()
    expect(
      await ringt(() =>
        p.kall('arkitektB', ENDRE, [
          p.S,
          JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag, revisjon: c.revisjon, status: S_ID.away, tid: null, merknad: null, fritak: true, fritak_revisjon: c.fritak_revisjon }]),
        ]),
      ),
    ).toEqual([`S ${maned(3)} fritak`])
    expect(
      await ringt(() =>
        p.somServer((tx) => tx.query('update personal.oppforinger set fritak = false where medarbeider_id = $1 and dato = $2', [id('Noor Aasen'), dag])),
      ),
    ).toEqual([`S ${maned(3)} fritak`])
    // En ny merknad ringer som ellers, med og uten fritak, og ikke fritaksraden.
    expect(await ringt(() => sett('Noor Aasen', dag, S_ID.away, 'Rom 2'))).toEqual([`S ${maned(3)}`])
  })

  it('viser fritaksradene bare til dem som kan gi vaktfritak i fagmiljøet, også etter at rollen er senket (A-FRI-06, K-TIL-4)', async () => {
    const dag = addDays(maned(4), 2)
    await sett('Alma Berg', dag, S_ID.away)
    const c = (await celle('Alma Berg', dag))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, $4, $5, $6)', [p.S, id('Alma Berg'), dag, true, c.revisjon, c.fritak_revisjon])
    const fritaksrader = async (person: Person) => (await synlige(person)).filter((r) => r.endsWith(' fritak'))
    // Den lokale administratoren ser fritaksraden; kollegaene, den vaktplanansvarlige og systemarkitekten uten administratorrollen gjør ikke.
    expect(await fritaksrader('arkitektB')).toContain(`S ${maned(4)} fritak`)
    for (const person of ['vanligB', 'adminB', 'systemarkitekt', 'vanligA', 'adminA', 'utenMedlemskap', 'tidligereAdmin'] as const)
      expect(await fritaksrader(person), person).toEqual([])
    // Den samme dørklokken uten fritaksradene for dem som ser kalenderen.
    expect((await synlige('arkitektB')).filter((r) => !r.endsWith(' fritak'))).toEqual(await synlige('vanligB'))
    // Med rollen senket («Vis som» planlegger) ser administratoren ingen fritaksrader, og igjen når den er tilbake.
    await p.somServer((tx) => tx.query(`insert into personal.vis_som (bruker_id, fagmiljo_id, rolle) values ($1, $2, 'planner')`, [p.id('arkitektB'), p.S]))
    try {
      expect(await fritaksrader('arkitektB')).toEqual([])
      expect((await synlige('arkitektB')).length).toBeGreaterThan(0)
    } finally {
      await p.somServer((tx) => tx.query('delete from personal.vis_som where bruker_id = $1 and fagmiljo_id = $2', [p.id('arkitektB'), p.S]))
    }
    expect(await fritaksrader('arkitektB')).toContain(`S ${maned(4)} fritak`)
    // Et annet fagmiljø: systemarkitekten er administrator i T og ser bare fritaksraden der, og arkitektB ser den ikke.
    const tDag = addDays(maned(1), 6)
    await endre('systemarkitekt', [{ medarbeider: id('Tora Tvers'), dato: tDag, revisjon: null, status: S_ID.away }], T)
    const t = (await celle('Tora Tvers', tDag, T, 'systemarkitekt'))!
    await p.kall('systemarkitekt', 'select public.personal_sett_fritak($1, $2, $3, $4, $5, $6)', [T, id('Tora Tvers'), tDag, true, t.revisjon, t.fritak_revisjon])
    expect(await fritaksrader('systemarkitekt')).toEqual([`T ${maned(1)} fritak`])
    expect(await fritaksrader('arkitektB')).not.toContain(`T ${maned(1)} fritak`)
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
    const iS = (await synlige('arkitektB')).filter((r) => !r.endsWith(' fritak'))
    expect(iS.length).toBeGreaterThan(0)
    expect(iS.every((r) => r.startsWith('S '))).toBe(true)
    expect(await synlige('vanligB')).toEqual(iS)
    // Systemarkitekten er med i begge testmiljøene.
    const begge = await synlige('systemarkitekt')
    expect(begge.filter((r) => r.startsWith('T ') && !r.endsWith(' fritak'))).toEqual([`T ${maned(1)}`, 'T grunnlag'])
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
    // Som domenet var da: uten Møte (#878), som kom i en senere versjon.
    expect(etter.at(-1)).toEqual(utenMote(utenPerioder(utenB24(utenSkjerming(PILOT))).statuses))
    expect((await grunnlag(p, 'arkitektB')).regelsett.at(-1)!.effectiveFrom).toBe(iDag)
    // Og bare én gang.
    expect(await ringt(() => p.somServer((tx) => tx.exec(blokk)))).toEqual([])
    expect(await statuser()).toEqual(etter)
  })
})
