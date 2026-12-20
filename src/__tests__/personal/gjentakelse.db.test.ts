/**
 * Gjentakelsene på serveren (#701, A1, docs/personal-aktiviteter.md §9.1–9.2):
 * den felles fasiten mot `personal.gjentakelse_datoer` og
 * `personal.gjentakelsesfeil` i databasen bygd av migrasjonene, så serveren og
 * klienten gir de samme datoene og meldingene, og de to nye funksjonene i
 * katalogen og Sandkasse.
 */
import { gjentakelsesfeil } from '@delt/personal/gjentakelse'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { feilFra } from '../hjelp/testdatabase'
import { byggPersonaldatabase, migrasjon, type Personaldatabase } from './database'
import { DATOFASIT, FEILFASIT, FRIDAGSFASIT } from './gjentakelsesfasit'

let p: Personaldatabase

beforeAll(async () => {
  p = await byggPersonaldatabase()
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

const datoer = async (start: string, regel: unknown, fra: string, til: string) =>
  (
    await p.db.query<{ d: string }>(`select to_char(d, 'YYYY-MM-DD') as d from personal.gjentakelse_datoer($1::date, $2::jsonb, $3::date, $4::date) d`, [
      start,
      JSON.stringify(regel),
      fra,
      til,
    ])
  ).rows.map((r) => r.d)

const feil = async (start: string, regel: unknown) =>
  (await p.db.query<{ f: string | null }>('select personal.gjentakelsesfeil($1::date, $2::jsonb) as f', [start, JSON.stringify(regel)])).rows[0]!.f

describe('fasiten for fridagene på serveren (#1159)', () => {
  it.each(FRIDAGSFASIT)('$navn', async ({ regel, kalender, dato, hoppes }) => {
    const regler = { workCalendar: { ...kalender, holidayCalendar: 'no' } }
    const svar = await p.db.query<{ h: boolean }>('select personal.hoppes_over($1::jsonb, $2::jsonb, $3::date) as h', [JSON.stringify(regler), JSON.stringify(regel), dato])
    expect(svar.rows[0]!.h).toBe(hoppes)
  })

  it('hopper aldri over en aktivitet uten gjentakelse', async () => {
    const svar = await p.db.query<{ h: boolean }>(`select personal.hoppes_over('{}'::jsonb, null, date '2026-12-25') as h`)
    expect(svar.rows[0]!.h).toBe(false)
  })
})

describe('fasiten på serveren', () => {
  it.each(DATOFASIT)('$navn', async ({ start, regel, fra, til, datoer: forventet }) => {
    expect(await feil(start, regel)).toBeNull()
    expect(await datoer(start, regel, fra, til)).toEqual(forventet)
  })

  // Datoer Postgres ikke tar imot som `date` (2026-02-30), prøves bare i TypeScript.
  it.each(FEILFASIT.filter((f) => f.start !== '2026-02-30'))('$navn', async ({ start, regel, feil: forventet }) => {
    expect(await feil(start, regel)).toBe(forventet)
    const f = await feilFra(() => datoer(start, regel, '2026-01-01', '2026-12-31'))
    expect(f?.code).toBe('22023')
    expect(f?.message).toBe(forventet)
  })

  it('gir de samme datoene som TypeScript for mange regler og tidsrom', async () => {
    const starter = ['2026-01-29', '2026-01-31', '2026-02-28', '2028-02-29', '2026-12-31']
    const regler: unknown[] = []
    for (const intervall of [1, 2, 5])
      for (const slutt of [{ type: 'aldri' }, { type: 'antall', antall: 9 }, { type: 'dato', dato: '2029-03-01' }]) {
        regler.push({ frekvens: 'dag', intervall, slutt })
        regler.push({ frekvens: 'uke', intervall, ukedagar: undefined, ukedager: [2, 4, 7], slutt })
        regler.push({ frekvens: 'maned', intervall, manedsvalg: 'dato', slutt })
        regler.push({ frekvens: 'maned', intervall, manedsvalg: 'ukedag', slutt })
        regler.push({ frekvens: 'maned', intervall, manedsvalg: 'ukedag', siste: true, slutt })
        regler.push({ frekvens: 'ar', intervall, slutt })
      }
    const { forekomster } = await import('@delt/personal/gjentakelse')
    let sammenlignet = 0
    for (const start of starter)
      for (const r of regler) {
        const regel = JSON.parse(JSON.stringify(r))
        const tsFeil = gjentakelsesfeil(start, regel)
        expect(await feil(start, regel), JSON.stringify({ start, regel })).toBe(tsFeil)
        if (tsFeil) continue
        for (const [fra, til] of [
          ['2026-01-01', '2027-02-04'],
          ['2028-02-01', '2029-03-06'],
        ] as const) {
          expect(await datoer(start, regel, fra, til), JSON.stringify({ start, regel, fra })).toEqual(forekomster(start, regel, fra, til))
          sammenlignet++
        }
      }
    expect(sammenlignet).toBeGreaterThan(100)
  })

  it('avviser et tidsrom over 400 dager eller baklengs', async () => {
    const regel = { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } }
    expect(await datoer('2026-01-01', regel, '2026-01-01', '2027-02-04')).toHaveLength(400)
    for (const [fra, til] of [
      ['2026-01-01', '2027-02-05'],
      ['2026-02-01', '2026-01-01'],
    ]) {
      const f = await feilFra(() => datoer('2026-01-01', regel, fra!, til!))
      expect(f?.code).toBe('22023')
      expect(f?.message).toBe('Tidsrommet må være fra 1 til 400 dager.')
    }
  })
})

describe('funksjonene og skjermingen (§9.1)', () => {
  it('fører begge funksjonene inn i katalogen uten noen godkjenning', async () => {
    const { rows } = await p.db.query<{ nokkel: string }>(
      `select nokkel from public.funksjoner where nokkel in ('personal-gjentakelser', 'personal-aktiviteter') order by nokkel`,
    )
    expect(rows.map((r) => r.nokkel)).toEqual(['personal-aktiviteter', 'personal-gjentakelser'])
    expect((await p.db.query(`select 1 from public.funksjonsgodkjenninger where funksjon in ('personal-gjentakelser', 'personal-aktiviteter')`)).rows).toEqual([])
  })

  it('setter dem på utprøving i Sandkasse, og bare for systemarkitekter som er medlemmer', async () => {
    const tilstand = async (funksjon: string) =>
      (await p.db.query<{ t: string }>('select intern.funksjonstilstand($1, $2) as t', [funksjon, p.S])).rows[0]!.t
    expect(await tilstand('personal-gjentakelser')).toBe('utprøving')
    expect(await tilstand('personal-aktiviteter')).toBe('utprøving')
    const har = async (person: Person, funksjon: string) =>
      (await p.kall<{ funksjon: string; fagmiljo: string }[]>(person, 'select public.mine_funksjoner()')).some((f) => f.funksjon === funksjon && f.fagmiljo === p.S)
    expect(await har('arkitektB', 'personal-aktiviteter')).toBe(true)
    expect(await har('systemarkitekt', 'personal-gjentakelser')).toBe(true)
    expect(await har('vanligB', 'personal-aktiviteter')).toBe(false)
    expect(await har('vanligA', 'personal-aktiviteter')).toBe(false)
  })

  it('lar ingen slå dem på i et fagmiljø som ikke er testmiljø uten egen godkjenning, også når personal er godkjent der', async () => {
    const { rows } = await p.db.query<{ id: string }>(`select id from public.fagmiljoer where standard`)
    const fagmiljo = rows[0]!.id
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal', $1, 'Syntetisk godkjenning i testen')`, [fagmiljo]),
    )
    expect(await p.feilkode('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'utprøving', 'Test av skjermingen')`, [fagmiljo])).toBeNull()
    for (const funksjon of ['personal-gjentakelser', 'personal-aktiviteter'])
      for (const tilstand of ['utprøving', 'på'])
        expect(
          await p.feilkode('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Test av skjermingen')`, [funksjon, fagmiljo, tilstand]),
          `${funksjon} ${tilstand}`,
        ).toBe('23514')
  })

  it('tåler å kjøres på nytt, og slår ikke på igjen det noen har slått av', async () => {
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'av', 'Test av gjenkjøringen')`, [p.S])
    await p.somServer((tx) => tx.exec(migrasjon('personal_gjentakelse_utproving')))
    const { rows } = await p.db.query<{ t: string }>(`select intern.funksjonstilstand('personal-aktiviteter', $1) as t`, [p.S])
    expect(rows[0]!.t).toBe('utprøving')
  })
})
