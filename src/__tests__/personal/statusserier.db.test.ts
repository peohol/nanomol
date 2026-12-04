/**
 * Gjentakende medarbeiderstatuser på serveren (#701, A2,
 * docs/personal-aktiviteter.md §2.3 og §9.3–9.4, docs/personal-database.md,
 * «Gjentakende statuser»): forekomstene som vanlige registreringer til
 * horisonten, konfliktene som velges bort, «Bare denne», «Denne og alle
 * fremtidige», «Hele serien», slettingen fra en dato, utvidelsen av
 * horisonten, låsen, kollegaens egne serier og funksjonen av.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * arkitektB lokal administrator og adminB vaktplanansvarlig; vanligB er
 * kollega og, med «Vis som», den syntetiske medarbeideren Alma Berg. Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { kanGjentas, SERIEHORISONT_DAGER } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let horisont: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

interface Serie {
  id: string
  rot: string
  medarbeider: string
  status: string
  start: string
  til?: string
  regel: Gjentakelse
  revisjon: number
  merknad?: string
  unntak: { dato: string; art: string; grunn?: string }[]
}

const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3)'
const ENDRE = 'select public.personal_endre_statusserie($1, $2, $3, $4, $5, $6)'

const ukentlig = (ukedager: number[], slutt: Gjentakelse['slutt'] = { type: 'aldri' }): Gjentakelse => ({ frekvens: 'uke', intervall: 1, ukedager, slutt })

const lagre = (person: Person | string, serie: object, utelat: string[] | null = null) =>
  p.kall<{ serie: Serie }>(person, LAGRE, [p.S, JSON.stringify(serie), utelat && JSON.stringify(utelat)])
/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: Person | string, sql: string, args: unknown[]): Promise<string> {
  const f = await p.feil(person, sql, args)
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const endre = (person: Person | string, s: Serie, fra: string, ny: object | null, utelat: string[] | null = null) =>
  p.kall<{ serie: Serie | null; forrige: Serie | null }>(person, ENDRE, [p.S, s.id, s.revisjon, fra, ny && JSON.stringify(ny), utelat && JSON.stringify(utelat)])
const serier = (person: Person | string) => p.kall<Serie[]>(person, 'select public.personal_statusserier($1)', [p.S])

/** Forekomstene (registreringene med serien) for medarbeideren, som datoer. */
async function forekomster(medarbeider: string, fra = iDag, til = horisont): Promise<Map<string, Oppforing & { serie?: string }>> {
  const ut = new Map<string, Oppforing & { serie?: string }>()
  for (let d = fra; d <= til; d = addDays(d, 120)) {
    const slutt = addDays(d, 119) < til ? addDays(d, 119) : til
    for (const o of (await kalender(p, 'arkitektB', d, slutt)).oppforinger) if (o.medarbeider === medarbeider) ut.set(o.dato, o)
  }
  return ut
}
const datoer = (start: string, regel: Gjentakelse, fra: string, til: string) =>
  p.db
    .query<{ d: string }>(`select to_char(d, 'YYYY-MM-DD') as d from personal.gjentakelse_datoer($1::date, $2::jsonb, $3::date, $4::date) d`, [start, JSON.stringify(regel), fra, til])
    .then((r) => r.rows.map((x) => x.d))
/** Neste dato fra og med `dato` med ukedagen (1 = mandag). */
function neste(dato: string, ukedag: number): string {
  let d = dato
  while (((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1 !== ukedag) d = addDays(d, 1)
  return d
}
const sett = (person: Person | string, medarbeider: string, dato: string, status: string | null, revisjon: number | null = null) =>
  p.kall(person, 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status }])])

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Testmiljø i testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  horisont = (await p.somServer((tx) => tx.query<{ h: string }>('select personal.seriehorisont($1)::text as h', [p.S]))).rows[0]!.h
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('en ny serie', () => {
  it('skriver forekomstene som vanlige registreringer fra start til horisonten, og ikke lenger', async () => {
    const start = addDays(iDag, 2)
    const regel = ukentlig([3, 5])
    const { serie } = await lagre('vanligB', { medarbeider: id('Alma Berg'), status: S_ID.homeOffice, start, regel, merknad: 'Fast hjemmekontor' })
    expect(serie).toMatchObject({ medarbeider: id('Alma Berg'), status: S_ID.homeOffice, start, regel, merknad: 'Fast hjemmekontor', unntak: [] })
    expect(serie.rot).toBe(serie.id)
    const f = await forekomster(id('Alma Berg'))
    const ventet = await datoer(start, regel, start, horisont)
    expect([...f.keys()].sort()).toEqual(ventet)
    for (const o of f.values()) expect(o).toMatchObject({ status: S_ID.homeOffice, merknad: 'Fast hjemmekontor', serie: serie.id })
    // Endringsloggen har hver forekomst, som for en vanlig registrering.
    const { rows } = await p.db.query<{ n: number }>('select count(*)::int as n from personal.endringer where medarbeider_id = $1', [id('Alma Berg')])
    expect(rows[0]!.n).toBe(ventet.length)
    // Kollegaen ser egne serier; planleggeren alle.
    expect((await serier('vanligB')).map((s) => s.id)).toEqual([serie.id])
    expect((await serier('adminB')).map((s) => s.id)).toContain(serie.id)
    // Rydder for de neste prøvene.
    await endre('vanligB', serie, start, null)
    expect((await forekomster(id('Alma Berg'))).size).toBe(0)
  })

  it('avviser en annens serie for kollegaen, vakter, en start før i dag og en ugyldig regel, uten å endre noe', async () => {
    const tobias = id('Tobias Lunde')
    const ok = { medarbeider: id('Alma Berg'), status: S_ID.homeOffice, start: addDays(iDag, 1), regel: ukentlig([1]) }
    const tilfeller: [string, Person, object, string][] = [
      ['en annens serie', 'vanligB', { ...ok, medarbeider: tobias }, '42501 Du kan bare endre dine egne statuser.'],
      ['en vakt', 'adminB', { ...ok, status: S_ID.duty1 }, '22023 Vakter og andre bemannede oppgaver kan ikke gjentas.'],
      ['i går', 'adminB', { ...ok, start: addDays(iDag, -1) }, '22023 En gjentakelse kan bare begynne i dag eller senere.'],
      ['uten ukedag', 'adminB', { ...ok, regel: { ...ukentlig([]) } }, '22023 Velg minst én ukedag.'],
      ['ukjent felt', 'adminB', { ...ok, fritak: true }, '22023 Gjentakelsen har feil form.'],
      ['ukjent status', 'adminB', { ...ok, status: 'finnes-ikke' }, '22023 Ukjent status.'],
    ]
    const for_ = await p.db.query('select count(*)::int as n from personal.oppforinger')
    for (const [hva, person, serie, melding] of tilfeller) expect(await svar(person, LAGRE, [p.S, JSON.stringify(serie), null]), hva).toBe(melding)
    expect((await p.db.query('select count(*)::int as n from personal.oppforinger')).rows).toEqual(for_.rows)
  })

  it('viser konfliktene og lagrer ingenting før de er valgt bort; en lik registrering blir forekomsten', async () => {
    const maja = id('Maja Holte')
    const start = addDays(iDag, 7)
    const regel = ukentlig([2], { type: 'antall', antall: 4 })
    const [d1, d2, d3, d4] = await datoer(start, regel, start, addDays(start, 60))
    await sett('adminB', maja, d2!, S_ID.vacation)
    await sett('adminB', maja, d3!, S_ID.homeOffice)
    const ny = { medarbeider: maja, status: S_ID.homeOffice, start, regel }
    const f = await p.feil('adminB', LAGRE, [p.S, JSON.stringify(ny), null])
    expect(f?.code).toBe('22023')
    expect(f?.message).toBe('Noen av datoene er opptatt eller kan ikke få statusen. Velg dem bort for å lagre.')
    expect(JSON.parse(f!.detail!)).toEqual({ konflikter: [{ dato: d2, grunn: expect.stringMatching(/^Dagen har alt en registrering \(.+\)\.$/) }] })
    expect((await serier('adminB')).filter((s) => s.medarbeider === maja)).toEqual([])

    const { serie } = await lagre('adminB', ny, [d2!])
    expect(serie.unntak).toEqual([{ dato: d2, art: 'utelatt', grunn: expect.any(String) }])
    const fk = await forekomster(maja)
    expect(fk.get(d1!)?.serie).toBe(serie.id)
    expect(fk.get(d2!)).toMatchObject({ status: S_ID.vacation })
    expect(fk.get(d2!)?.serie).toBeUndefined()
    // Den like registreringen fra før er nå forekomsten, med den samme revisjonen.
    expect(fk.get(d3!)?.serie).toBe(serie.id)
    expect(fk.get(d4!)?.serie).toBe(serie.id)
    // Antallet teller de genererte forekomstene, også den utelatte.
    expect([...fk.values()].filter((o) => o.serie === serie.id)).toHaveLength(3)
  })
})

describe('endringer i serien', () => {
  let serie: Serie
  const tobias = () => id('Tobias Lunde')

  beforeAll(async () => {
    serie = (await lagre('adminB', { medarbeider: tobias(), status: S_ID.homeOffice, start: neste(addDays(iDag, 1), 1), regel: ukentlig([1, 4]) })).serie
  })

  it('«Bare denne»: en forekomst som endres eller slettes i kalenderen, løsrives og kommer ikke tilbake', async () => {
    const fk = await forekomster(tobias())
    const [en, to] = [...fk.keys()].sort()
    await sett('adminB', tobias(), en!, S_ID.vacation, fk.get(en!)!.revisjon)
    await sett('adminB', tobias(), to!, null, fk.get(to!)!.revisjon)
    const etter = await forekomster(tobias())
    expect(etter.get(en!)).toMatchObject({ status: S_ID.vacation })
    expect(etter.get(en!)?.serie).toBeUndefined()
    expect(etter.has(to!)).toBe(false)
    serie = (await serier('adminB')).find((s) => s.id === serie.id)!
    expect(serie.unntak).toEqual([
      { dato: en, art: 'endret' },
      { dato: to, art: 'slettet' },
    ])
    // «Hele serien» med en ny merknad: unntakene står, og ingenting skrives over dem.
    const ut = await endre('adminB', serie, serie.start, { status: S_ID.homeOffice, regel: serie.regel, merknad: 'Ny merknad' })
    expect(ut.serie!.id).toBe(serie.id)
    expect(ut.serie!.revisjon).toBeGreaterThan(serie.revisjon)
    const igjen = await forekomster(tobias())
    expect(igjen.get(en!)).toMatchObject({ status: S_ID.vacation })
    expect(igjen.has(to!)).toBe(false)
    expect([...igjen.values()].filter((o) => o.serie === serie.id).every((o) => o.merknad === 'Ny merknad')).toBe(true)
    serie = ut.serie!
  })

  it('avviser en eldre revisjon og en dato før i dag, uten å endre noe', async () => {
    const for_ = await forekomster(tobias())
    expect(await svar('adminB', ENDRE, [p.S, serie.id, serie.revisjon - 1, serie.start, null, null])).toBe(
      'PT409 Gjentakelsen er endret av en annen siden den ble hentet. Hent den på nytt.',
    )
    expect(await svar('adminB', ENDRE, [p.S, serie.id, serie.revisjon, addDays(iDag, -1), null, null])).toBe('22023 Endringen kan bare gjelde fra i dag.')
    expect(await svar('vanligB', ENDRE, [p.S, serie.id, serie.revisjon, serie.start, null, null])).toBe('42501 Du kan bare endre dine egne statuser.')
    expect(await forekomster(tobias())).toEqual(for_)
  })

  it('«Denne og alle fremtidige»: datoene før står, serien deles med den samme roten', async () => {
    const fk = [...(await forekomster(tobias())).entries()].filter(([, o]) => o.serie === serie.id).map(([d]) => d).sort()
    const fra = fk[4]!
    const ut = await endre('adminB', serie, fra, { status: S_ID.wishOff, regel: ukentlig([4]) })
    expect(ut.forrige).toMatchObject({ id: serie.id, til: addDays(fra, -1) })
    expect(ut.serie).toMatchObject({ rot: serie.rot, start: fra, status: S_ID.wishOff })
    expect(ut.serie!.id).not.toBe(serie.id)
    const etter = await forekomster(tobias())
    for (const d of fk.slice(0, 4)) expect(etter.get(d), d).toMatchObject({ status: S_ID.homeOffice, serie: serie.id })
    const nye = [...etter.entries()].filter(([, o]) => o.serie === ut.serie!.id).map(([d]) => d).sort()
    expect(nye).toEqual(await datoer(fra, ukentlig([4]), fra, horisont))
    expect([...etter.values()].filter((o) => o.serie === serie.id && o.dato >= fra)).toEqual([])
    serie = ut.serie!
  })

  it('sletter fra en dato, men en låst forekomst står løsrevet', async () => {
    const fk = [...(await forekomster(tobias())).entries()].filter(([, o]) => o.serie === serie.id).map(([d]) => d).sort()
    const [fra, laast] = [fk[1]!, fk[2]!]
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [tobias(), laast]))
    const ut = await endre('adminB', serie, fra, null)
    expect(ut.serie).toBeNull()
    expect(ut.forrige).toMatchObject({ id: serie.id, til: addDays(fra, -1) })
    const etter = await forekomster(tobias())
    expect(etter.get(fk[0]!)?.serie).toBe(serie.id)
    expect(etter.get(laast)).toMatchObject({ status: S_ID.wishOff, laast: true })
    expect(etter.get(laast)?.serie).toBeUndefined()
    expect([...etter.values()].filter((o) => o.serie === serie.id).map((o) => o.dato)).toEqual([fk[0]])
  })
})

describe('horisonten', () => {
  it('er den samme i TypeScript og på serveren, så fordelingen aldri planlegger forbi den', () => {
    expect(horisont).toBe(addDays(iDag, SERIEHORISONT_DAGER))
  })

  it('skriver forekomstene som kommer innenfor, og hopper over en opptatt dato uten å skrive over den', async () => {
    const sanna = id('Sanna Myhre')
    const { serie } = await lagre('adminB', { medarbeider: sanna, status: S_ID.homeOffice, start: addDays(iDag, 1), regel: ukentlig([3]) })
    const alle = [...(await forekomster(sanna)).keys()].sort()
    // Som om horisonten var 100 dager kortere da serien ble lagret.
    const grense = addDays(horisont, -100)
    await p.somServer(async (tx) => {
      await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
      await tx.query('delete from personal.oppforinger where serie = $1 and dato > $2', [serie.id, grense])
      await tx.query('update personal.statusserier set materialisert_til = $2 where id = $1', [serie.id, grense])
    })
    const opptatt = alle.find((d) => d > grense)!
    await sett('adminB', sanna, opptatt, S_ID.vacation)
    const antall = await p.somServer((tx) => tx.query<{ n: number }>('select personal.utvid_statusserier($1) as n', [p.S]))
    expect(antall.rows[0]!.n).toBeGreaterThanOrEqual(1)
    const etter = await forekomster(sanna)
    expect([...etter.keys()].sort()).toEqual(alle)
    expect(etter.get(opptatt)).toMatchObject({ status: S_ID.vacation })
    expect(etter.get(opptatt)?.serie).toBeUndefined()
    expect((await serier('adminB')).find((s) => s.id === serie.id)!.unntak).toEqual([{ dato: opptatt, art: 'hoppet_over', grunn: expect.any(String) }])
    // En ny kjøring endrer ingenting.
    expect((await p.somServer((tx) => tx.query<{ n: number }>('select personal.utvid_statusserier($1) as n', [p.S]))).rows[0]!.n).toBe(0)
  })
})

describe('skjermingen', () => {
  it('gir «Finnes ikke» når funksjonen er av, og ved utprøving bare systemarkitektene', async () => {
    const ny = JSON.stringify({ medarbeider: id('Alma Berg'), status: S_ID.homeOffice, start: addDays(iDag, 3), regel: ukentlig([2]) })
    try {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, 'utprøving', 'Utprøving i testen')`, [p.S])
      for (const person of ['vanligB', 'adminB'] as const) {
        expect(await svar(person, LAGRE, [p.S, ny, null]), person).toBe('P0002 Finnes ikke.')
        expect(await svar(person, 'select public.personal_statusserier($1)', [p.S]), person).toBe('P0002 Finnes ikke.')
      }
      expect(await svar('arkitektB', 'select public.personal_statusserier($1)', [p.S])).toBe('lagret')
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, 'av', 'Av i testen')`, [p.S])
      expect(await svar('arkitektB', 'select public.personal_statusserier($1)', [p.S])).toBe('P0002 Finnes ikke.')
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, 'på', 'På igjen i testen')`, [p.S])
    }
    // Utenfor fagmiljøet: som for kalenderen ellers.
    for (const person of ['vanligA', 'adminA'] as const) expect(await svar(person, LAGRE, [p.S, ny, null]), person).toMatch(/^P0002 /)
    expect(await svar('utenMedlemskap', LAGRE, [p.S, ny, null])).toMatch(/^42501 /)
  })
})

describe('reglene for hva som kan gjentas', () => {
  it('er de samme i TypeScript og på serveren for hver status i oppsettet', async () => {
    const g = await grunnlag(p, 'arkitektB')
    const regler = g.regelsett.at(-1)! as unknown as RuleSet
    const { rows } = await p.db.query<{ id: string; kan: boolean }>(
      `select s ->> 'id' as id, personal.kan_gjentas($1::jsonb, s ->> 'id') as kan from jsonb_array_elements($1::jsonb -> 'statuses') s`,
      [JSON.stringify(regler)],
    )
    expect(rows.length).toBeGreaterThan(5)
    for (const r of rows) expect(r.kan, r.id).toBe(kanGjentas(regler, r.id))
    expect(rows.find((r) => r.id === S_ID.duty1)?.kan).toBe(false)
    expect(rows.find((r) => r.id === S_ID.homeOffice)?.kan).toBe(true)
  })
})
