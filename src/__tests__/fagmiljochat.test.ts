/**
 * Fagmiljøenes chatter (docs/gruppechat.md, «Fagmiljøenes chatter», #1259):
 * hvert fagmiljø har én, medlemmene er med uten invitasjon og bare så lenge de
 * er medlemmer, de lokale administratorene modererer, og chatten er ikke en
 * gruppe ellers i appen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lesGruppesamtaler } from '../gruppechat/samtaler'
import type { Chatside, Gruppemelding } from '../gruppechat/modell'
import { byggPersongalleri, type Person, type Persongalleri } from './hjelp/persongalleri'
import { feilFra, nyDatabase, som } from './hjelp/testdatabase'
import { testkopier } from './hjelp/testkopier'

let basis: PGlite
let db: PGlite
const kopier = testkopier(() => basis)
let galleri: Persongalleri
let chatA: string
let chatB: string

const id = (p: Person) => galleri.id[p]

const verdi = async <T>(person: Person, sql: string, parametre: unknown[] = []): Promise<T> =>
  Object.values((await som(db, id(person), async (tx) => (await tx.query<Record<string, T>>(sql, parametre)).rows))[0]!)[0] as T

const fagmiljochat = async (fagmiljo: string, i: PGlite = db) =>
  (await i.query<{ id: string; navn: string; status: string }>(
    'select id, navn, status from public.grupper where hele_fagmiljoet and fagmiljo_id = $1',
    [fagmiljo],
  )).rows

let teller = 0
const send = (person: Person, chat: string, tekst = 'Hei') =>
  verdi<Gruppemelding>(person, 'select public.send_gruppemelding($1, $2, $3)', [
    chat,
    `00000000-0000-4000-9000-${String(++teller).padStart(12, '0')}`,
    tekst,
  ])
const les = (person: Person, chat: string) => verdi<Chatside>(person, 'select public.les_gruppechat($1)', [chat])
const chatter = async (person: Person) =>
  lesGruppesamtaler(await verdi(person, 'select public.mine_gruppesamtaler()')).filter((s) => s.gruppe.hele_fagmiljoet)

const avsluttMedlemskap = (person: Person, fagmiljo: string) =>
  db.transaction(async (tx) => {
    await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Syntetisk test', true)`)
    await tx.query(
      `update public.medlemskap set primaer = false, status = 'deaktivert', til = now() where bruker_id = $1 and fagmiljo_id = $2 and status = 'aktiv'`,
      [id(person), fagmiljo],
    )
    await tx.query(
      `update public.medlemskap m set primaer = true where m.bruker_id = $1 and m.status = 'aktiv'
         and not exists (select 1 from public.medlemskap x where x.bruker_id = $1 and x.status = 'aktiv' and x.primaer)`,
      [id(person)],
    )
  })

beforeAll(async () => {
  basis = await nyDatabase()
  galleri = await byggPersongalleri(basis)
  chatA = (await fagmiljochat(galleri.fagmiljo.A, basis))[0]!.id
  chatB = (await fagmiljochat(galleri.fagmiljo.B, basis))[0]!.id
}, 180_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

beforeEach(async () => {
  db = await kopier.neste()
})

describe('chatten følger fagmiljøet', () => {
  it('finnes én gang for hvert fagmiljø, med navnet og statusen', async () => {
    const rader = await db.query<{ navn: string; chat: string; status: string; chatstatus: string; antall: number }>(
      `select f.navn, min(g.navn) as chat, f.status, min(g.status) as chatstatus, count(g.id)::int as antall
       from public.fagmiljoer f left join public.grupper g on g.fagmiljo_id = f.id and g.hele_fagmiljoet group by f.id`,
    )
    expect(rader.rows.length).toBeGreaterThan(1)
    for (const r of rader.rows) expect(r).toMatchObject({ antall: 1, chat: r.navn, chatstatus: r.status })
  })

  it('kommer med et nytt fagmiljø, og følger når det får nytt navn', async () => {
    const nytt = await verdi<{ id: string }>('systemarkitekt', 'select public.opprett_fagmiljo($1)', ['Syntetisk nytt fagmiljø'])
    expect(await fagmiljochat(nytt.id)).toEqual([expect.objectContaining({ navn: 'Syntetisk nytt fagmiljø', status: 'aktiv' })])
    expect((await chatter('systemarkitekt')).map((s) => s.gruppe.navn)).toContain('Syntetisk nytt fagmiljø')
    const langt = `Lang ${'x'.repeat(100)}`
    await db.query('update public.fagmiljoer set navn = $1 where id = $2', [langt, nytt.id])
    expect(await fagmiljochat(nytt.id)).toEqual([expect.objectContaining({ navn: langt.slice(0, 80) })])
  })

  it('arkiveres med fagmiljøet og er da borte for alle', async () => {
    await send('vanligB', chatB)
    await db.query(`update public.fagmiljoer set status = 'arkivert' where id = $1`, [galleri.fagmiljo.B])
    expect((await fagmiljochat(galleri.fagmiljo.B))[0]).toMatchObject({ id: chatB, status: 'arkivert' })
    expect((await feilFra(() => les('dobbeltAB', chatB)))?.code).toBe('42501')
    expect((await feilFra(() => les('systemarkitekt', chatB)))?.code).toBe('42501')
  })
})

describe('deltakerne', () => {
  it('er medlemmene i fagmiljøet, uten invitasjon', async () => {
    const iA = await chatter('vanligA')
    expect(iA).toHaveLength(1)
    expect(iA[0]!.gruppe).toMatchObject({ id: chatA, hele_fagmiljoet: true, art: 'fagmiljo', symbol: { ikon: 'laboratorium' } })
    expect((await chatter('dobbeltAB')).map((s) => s.gruppe.id).sort()).toEqual([chatA, chatB].sort())

    const melding = await send('vanligA', chatA, 'Hei alle')
    expect((await chatter('adminA'))[0]).toMatchObject({ uleste: 1 })
    const side = await les('adminA', chatA)
    expect(side.meldinger.map((m) => m.tekst)).toEqual(['Hei alle'])
    const medlemmer = await db.query<{ n: number }>(
      `select count(*)::int as n from public.medlemskap where fagmiljo_id = $1 and status = 'aktiv'`,
      [galleri.fagmiljo.A],
    )
    expect(side.lesere).toEqual({ medlemmer: medlemmer.rows[0]!.n, systemarkitekter: false })
    await verdi('adminA', 'select public.merk_gruppechat_lest($1, $2)', [chatA, melding.nr])
    expect((await chatter('adminA'))[0]).toMatchObject({ uleste: 0 })
  })

  it('er ikke noen utenfor, heller ikke en systemarkitekt som ikke er medlem', async () => {
    const melding = await send('vanligA', chatA)
    for (const p of ['vanligB', 'arkitektB'] as const) {
      expect((await chatter(p)).map((s) => s.gruppe.id), p).not.toContain(chatA)
      for (const [sql, parametre] of [
        ['select public.les_gruppechat($1)', [chatA]],
        ['select public.gruppechat_endringer($1, 0)', [chatA]],
        ['select public.merk_gruppechat_lest($1, 1)', [chatA]],
        ['select public.reager_gruppemelding($1, $2)', [melding.id, '👍']],
        ['select public.slett_gruppemelding($1)', [melding.id]],
      ] as const) {
        expect((await feilFra(() => verdi(p, sql, [...parametre])))?.code, `${p}: ${sql}`).toBe('42501')
      }
      expect((await feilFra(() => send(p, chatA)))?.code, p).toBe('42501')
      expect(await verdi<string[]>(p, 'select public.mine_lesbare_gruppechatter()'), p).not.toContain(chatA)
    }
    expect(await verdi<string[]>('vanligA', 'select public.mine_lesbare_gruppechatter()')).toContain(chatA)
  })

  it('mister alt med en gang medlemskapet avsluttes', async () => {
    await send('vanligA', chatA)
    expect(await chatter('dobbeltAB')).toHaveLength(2)
    await avsluttMedlemskap('dobbeltAB', galleri.fagmiljo.A)
    expect((await chatter('dobbeltAB')).map((s) => s.gruppe.id)).toEqual([chatB])
    expect((await feilFra(() => les('dobbeltAB', chatA)))?.code).toBe('42501')
  })

  it('får varsel på enheten som i de andre gruppechattene', async () => {
    const mottakere = (await db.query<{ m: string }>(`select intern.chatvarselmottakere('gruppe', $1, $2) as m`, [chatA, id('vanligA')])).rows.map((r) => r.m)
    expect(mottakere).toContain(id('adminA'))
    expect(mottakere).toContain(id('dobbeltAB'))
    expect(mottakere).not.toContain(id('vanligA'))
    expect(mottakere).not.toContain(id('vanligB'))
    expect(mottakere).not.toContain(id('arkitektB'))
    expect(new Set(mottakere).size).toBe(mottakere.length)
  })
})

describe('modereringen', () => {
  it('gjøres av de lokale administratorene, ikke av andre medlemmer', async () => {
    const melding = await send('vanligA', chatA)
    expect((await les('dobbeltAB', chatA)).kan_moderere).toBe(false)
    expect((await feilFra(() => verdi('dobbeltAB', 'select public.slett_gruppemelding($1)', [melding.id])))?.code).toBe('42501')
    expect((await les('adminA', chatA)).kan_moderere).toBe(true)
    expect(await verdi<Gruppemelding>('adminA', 'select public.slett_gruppemelding($1)', [melding.id])).toMatchObject({
      tekst: null,
      slettet: { av: 'moderator' },
    })
  })
})

describe('bare en chat', () => {
  it('er ikke en gruppe ellers i appen, heller ikke for administratoren og systemarkitektene', async () => {
    for (const p of ['vanligA', 'adminA', 'systemarkitekt'] as const) {
      const mine = await verdi<{ grupper: { id: string }[] }>(p, 'select public.mine_grupper()')
      expect(mine.grupper.map((g) => g.id), p).not.toContain(chatA)
      expect(await verdi<string[]>(p, 'select public.mine_lesbare_grupper()'), p).not.toContain(chatA)
      expect(await verdi<string[]>(p, 'select public.mine_styrte_grupper()'), p).not.toContain(chatA)
      for (const [sql, parametre] of [
        ['select public.gruppeoversikt($1)', [chatA]],
        ['select public.gruppeideer($1)', [chatA]],
        ['select public.gruppeoppgaveoversikt($1)', [chatA]],
        [`select public.opprett_gruppeoppgave($1, 'Syntetisk')`, [chatA]],
        [`select public.endre_gruppe($1, 'Nytt', '')`, [chatA]],
        ['select public.arkiver_gruppe($1, true)', [chatA]],
        [`select public.inviter_til_gruppe($1, 'test.vanligb')`, [chatA]],
        [`select public.sett_gruppesymbol($1, '💊', null)`, [chatA]],
      ] as const) {
        expect((await feilFra(() => verdi(p, sql, [...parametre])))?.message, `${p}: ${sql}`).toMatch(/finnes ikke|har ikke tilgang/)
      }
    }
  })
})
