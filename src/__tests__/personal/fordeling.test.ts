/**
 * Serverdelen av det automatiske forslaget (P4c, #633,
 * docs/personal-database.md, «Forslaget»; docs/personal.md §8.7; A-PUB-03):
 * bare tjenesterollen når grunnlaget og lagringen, og bare for en bruker som
 * redigerer kalenderen; avtrykket av grunnlaget; forslaget i kladden; og at
 * et foreldet forslag ikke kan publiseres.
 *
 * I Sandkasse (S, funksjonen på) er arkitektB lokal administrator og adminB
 * vaktplanansvarlig; vanligB og systemarkitekt er kolleger. Bare syntetiske
 * kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, diffDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { MAX_PERIOD_DAYS } from '@delt/personal/allocation'
import { FORELDET } from '@delt/personal/kladd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { feilFra } from '../hjelp/testdatabase'
import { byggPersonaldatabase, grunnlag, kalender, migrasjon, somTjenesten, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
/** Hverdager uten helligdag på rad, fra en uke frem. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const GRUNNLAG = 'select public.personal_fordelingsgrunnlag($1, $2, $3, $4)'
const LAGRE = 'select public.personal_lagre_forslag($1, $2, $3, $4, $5, $6)'
const KLADD = 'select public.personal_kladd($1)'
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'

interface Forslagsgrunnlag {
  rolle: string
  publisertTil: string | null
  avtrykk: string
  forslagsgrunnlag: {
    fra: string
    til: string
    grunnlag: Record<string, unknown>
    stillinger: { medarbeider: string; fra: string; til: string; stilling: string | null }[]
    oppforinger: Oppforing[]
  }
  kladd: Kladd | null
}
interface Kladd {
  revisjon: number
  fra: string
  til: string
  tillatPublisert: boolean
  celler: { medarbeider: string; dato: string; revisjon: number; ny: { status: string } | null }[]
  forslag?: { request: Record<string, unknown>; notater: string[]; laget: string; foreldet: boolean }
}

const lesGrunnlag = (bruker: Person, fra = dag[0]!, til = dag.at(-1)!, fagmiljo = p.S) =>
  somTjenesten<Forslagsgrunnlag>(p, GRUNNLAG, [fagmiljo, p.id(bruker), fra, til])
const kladd = async (person: Person = 'adminB') => (await p.kall<{ kladd: Kladd | null }>(person, KLADD, [p.S])).kladd

/** Et forslag for hele tidsrommet, med grunnlaget slik det er lest. */
const forslag = (g: Forslagsgrunnlag, ekstra: Record<string, unknown> = {}) => ({
  request: { from: g.forslagsgrunnlag.fra, to: g.forslagsgrunnlag.til, mode: 'new', allowPublished: false },
  notater: ['Forslaget fordeler 2 vakter.'],
  grunnlagFra: g.forslagsgrunnlag.fra,
  grunnlagTil: g.forslagsgrunnlag.til,
  ...ekstra,
})
/** En kladdendring til `status` for en tom operativ celle uten kladdcelle. */
const ny = (navn: string, dato: string, status: string) => ({ medarbeider: id(navn), dato, revisjon: null, erstatter_revisjon: null, status })
const lagre = (bruker: Person, g: Forslagsgrunnlag, endringer: unknown[], ekstra: { revisjon?: number | null; avtrykk?: string; forslag?: unknown } = {}) =>
  somTjenesten<{ kladd: Kladd | null }>(p, LAGRE, [
    p.S,
    p.id(bruker),
    'revisjon' in ekstra ? ekstra.revisjon : (g.kladd?.revisjon ?? null),
    JSON.stringify(endringer),
    JSON.stringify(ekstra.forslag ?? forslag(g)),
    ekstra.avtrykk ?? g.avtrykk,
  ])
/** Publiserer kladden og bekrefter de udekkede plassene databasen fant (antallet er prøvd mot domenet i vaktplan.test.ts). */
async function publiser(revisjon: number) {
  const f = await feilFra(() => p.kall('adminB', PUBLISER, [p.S, revisjon, 0]))
  if (f?.code !== 'PT428') return f ?? p.kall<{ publisertTil: string; kladd: unknown }>('adminB', KLADD, [p.S])
  return p.kall<{ publisertTil: string; kladd: unknown }>('adminB', PUBLISER, [p.S, revisjon, (JSON.parse(f.detail!) as { udekket: number }).udekket])
}
const kode = async (kall: () => Promise<unknown>) => {
  const f = await feilFra(kall)
  return f ? `${f.code} ${f.message}` : 'lagret'
}

/** Den første hverdagen uten helligdag minst `n` dager frem. */
function arbeidsdag(n: number): string {
  let d = addDays(iDag, n)
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1)
  return d
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  for (let d = arbeidsdag(7); dag.length < 10; d = arbeidsdag(Math.round((Date.parse(d) - Date.parse(iDag)) / 864e5) + 1)) dag.push(d)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

// Hver test begynner med en tom kalender uten kladd og uten publisert omfang.
beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

describe('tilgangen (A-FRI-04, minste tilgang)', () => {
  it('bare tjenesterollen kaller funksjonene, aldri nettleseren', async () => {
    for (const person of ['adminB', 'arkitektB'] as const) {
      expect((await p.feil(person, GRUNNLAG, [p.S, p.id(person), dag[0], dag[1]]))?.code).toBe('42501')
      expect((await p.feil(person, LAGRE, [p.S, p.id(person), null, '[]', '{}', '0'.repeat(32)]))?.code).toBe('42501')
    }
    for (const f of ['som_bruker(uuid)', 'forslagsgrunnlag(uuid, date, date)', 'endre_kladd(uuid, jsonb, integer)']) {
      const kan = await p.somServer((tx) => tx.query<{ kan: boolean }>(`select has_function_privilege('service_role', 'personal.${f}', 'execute') as kan`))
      expect([f, kan.rows[0]!.kan]).toEqual([f, false])
    }
  })

  it('kjernen for endringene i kladden er den samme som nettleserens kommando i P4a, uten tilgangskontrollen og avslutningen', () => {
    const kropp = (sql: string, hode: string) => {
      const start = sql.indexOf('as $$\n', sql.indexOf(hode)) + 'as $$\n'.length
      return sql.slice(start, sql.indexOf('\n$$;', start))
    }
    const kommando = kropp(migrasjon('personal_vaktplan'), 'create function public.personal_endre_kladd(fagmiljo uuid, endringer jsonb)')
      .replace("  perform personal.krev_skrivetilgang(personal_endre_kladd.fagmiljo, 'editCalendar');\n", '')
      .replace(
        "not between 1 and 500 then\n    raise exception 'Endringene må være en liste med 1–500 endringer.' using errcode = '22023';",
        "not between 1 and personal_endre_kladd.maks then\n    raise exception 'Endringene må være en liste med 1–% endringer.', personal_endre_kladd.maks using errcode = '22023';",
      )
      .replace('  perform personal.etter_kladdendring(kladd.id);\n  return personal.kladd_json(personal_endre_kladd.fagmiljo);', '  return kladd.id;')
      .replaceAll('personal_endre_kladd.', 'endre_kladd.')
    expect(kropp(migrasjon('personal_fordeling'), 'create function personal.endre_kladd(fagmiljo uuid, endringer jsonb, maks integer)')).toBe(kommando)
  })

  it('og bare for en bruker som redigerer kalenderen, med de vanlige kontrollene', async () => {
    expect((await lesGrunnlag('adminB')).rolle).toBe('planner')
    expect((await lesGrunnlag('arkitektB')).rolle).toBe('localAdmin')
    for (const person of ['vanligB', 'systemarkitekt'] as const) expect((await feilFra(() => lesGrunnlag(person)))?.code).toBe('42501')
    // Uten medlemskap: som noe som ikke finnes (K-SKJ-3).
    expect((await feilFra(() => lesGrunnlag('vanligA')))?.code).toBe('P0002')
    const g = await lesGrunnlag('adminB')
    expect((await feilFra(() => lagre('vanligB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1)])))?.code).toBe('42501')
    expect(await kladd()).toBeNull()
  })
})

describe('grunnlaget og avtrykket', () => {
  it('har registreringene med fritaket i tidsrommet, og avtrykket endres bare med det forslaget bygger på', async () => {
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    const borte = (await kalender(p, 'arkitektB', dag[2]!, dag[2]!)).oppforinger[0]!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [
      p.S,
      id('Alma Berg'),
      dag[2],
      borte.revisjon,
      borte.fritak_revisjon,
    ])

    const g = await lesGrunnlag('adminB', dag[0], dag[5])
    expect(g.avtrykk).toMatch(/^[0-9a-f]{32}$/)
    expect(g.forslagsgrunnlag.oppforinger).toMatchObject([{ medarbeider: id('Alma Berg'), dato: dag[2], status: S_ID.away, fritak: true }])
    expect(Object.keys(g.forslagsgrunnlag.grunnlag)).not.toEqual(expect.arrayContaining(['rolle', 'meg', 'simulering', 'vaktplanansvarlige']))
    // Det samme for alle som redigerer kalenderen, og uendret når ingenting endres.
    expect((await lesGrunnlag('arkitektB', dag[0], dag[5])).avtrykk).toBe(g.avtrykk)
    expect((await lesGrunnlag('adminB', dag[0], dag[5])).avtrykk).toBe(g.avtrykk)
    // En endring utenfor tidsrommet endrer ikke avtrykket; en innenfor gjør det.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[8], revisjon: null, status: S_ID.vacation }])])
    expect((await lesGrunnlag('adminB', dag[0], dag[5])).avtrykk).toBe(g.avtrykk)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[1], revisjon: null, status: S_ID.vacation }])])
    expect((await lesGrunnlag('adminB', dag[0], dag[5])).avtrykk).not.toBe(g.avtrykk)
  })

  it('avviser et tidsrom uten slutt, baklengs eller over 1500 dager', async () => {
    expect((await feilFra(() => lesGrunnlag('adminB', dag[1], dag[0])))?.code).toBe('22023')
    expect((await feilFra(() => lesGrunnlag('adminB', dag[0], addDays(dag[0]!, 1501))))?.code).toBe('22023')
  })
})

describe('lagringen i kladden', () => {
  it('legger endringene i kladden med forslaget, og kladden viser forslaget uten fritaket', async () => {
    const g = await lesGrunnlag('adminB')
    const etter = await lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1), ny('Sanna Myhre', dag[0]!, S_ID.duty2)])
    expect(etter.kladd).toMatchObject({
      fra: dag[0],
      til: dag.at(-1),
      tillatPublisert: false,
      forslag: { request: forslag(g).request, notater: ['Forslaget fordeler 2 vakter.'], foreldet: false },
    })
    expect(etter.kladd!.celler.map((c) => [c.medarbeider, c.ny?.status])).toEqual(
      expect.arrayContaining([
        [id('Maja Holte'), S_ID.duty1],
        [id('Sanna Myhre'), S_ID.duty2],
      ]),
    )
    expect(await kladd()).toEqual(etter.kladd)
    // Kollegene ser verken kladden eller vaktene.
    expect((await kalender(p, 'vanligB', dag[0]!, dag[0]!)).oppforinger).toEqual([])
  })

  it('avviser med PT409 når kladden eller grunnlaget er endret siden lesingen, og lagrer da ingenting', async () => {
    const g = await lesGrunnlag('adminB')
    await p.kall('adminB', ENDRE_KLADD, [p.S, JSON.stringify([ny('Noor Aasen', dag[3]!, S_ID.duty1)])])
    expect(await kode(() => lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1)]))).toMatch(/^PT409 Kladden er endret/)
    const g2 = await lesGrunnlag('adminB')
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Emil Østby'), dato: dag[4], revisjon: null, status: S_ID.vacation }])])
    expect(await kode(() => lagre('adminB', g2, [ny('Maja Holte', dag[0]!, S_ID.duty1)]))).toMatch(/^PT409 Kalenderen er endret/)
    expect((await kladd())!.celler.map((c) => c.medarbeider)).toEqual([id('Noor Aasen')])
    expect((await kladd())!.forslag).toBeUndefined()
  })

  it('vurderer forslaget med de vanlige reglene for kladden, og lagrer ingenting ved et brudd', async () => {
    const g = await lesGrunnlag('adminB')
    const brudd = await feilFra(() => lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1), ny('Sanna Myhre', dag[0]!, S_ID.duty1)]))
    expect(brudd?.code).toBe('22023')
    expect(await kladd()).toBeNull()
  })

  it('avviser et forslag med feil form', async () => {
    const g = await lesGrunnlag('adminB')
    for (const feil of [{ request: null }, { request: { ...forslag(g).request, mode: 'alt' } }, { grunnlagFra: 'i går' }, { notater: 'tekst' }])
      expect((await feilFra(() => lagre('adminB', g, [], { forslag: forslag(g, feil) })))?.code).toBe('22023')
    expect((await feilFra(() => lagre('adminB', g, [], { avtrykk: 'abc' })))?.code).toBe('22023')
  })

  it('tar hele forslaget i ett, også over 500 endringer', async () => {
    const g = await lesGrunnlag('adminB', dag[0], addDays(dag[0]!, 120))
    const navn = [...ider.keys()]
    const datoer: string[] = []
    for (let d = dag[0]!; datoer.length * navn.length <= 500; d = arbeidsdag(Math.round((Date.parse(d) - Date.parse(iDag)) / 864e5) + 1)) datoer.push(d)
    const endringer = datoer.flatMap((d) => navn.map((n) => ny(n, d, S_ID.vacation)))
    expect(endringer.length).toBeGreaterThan(500)
    expect((await p.feil('adminB', ENDRE_KLADD, [p.S, JSON.stringify(endringer)]))?.code).toBe('22023')
    const etter = await lagre('adminB', g, endringer)
    expect(etter.kladd!.celler).toHaveLength(endringer.length)
  })

  it('et forslag uten endringer står i kladden med tidsrommet og forslaget, og publiseres med de udekkede plassene (K-KLA-6/7, B19)', async () => {
    const g = await lesGrunnlag('adminB', dag[0], dag[1])
    const k = (await lagre('adminB', g, [])).kladd!
    expect(k).toMatchObject({ fra: dag[0], til: dag[1], celler: [], forslag: { foreldet: false } })
    expect(await kladd()).toEqual(k)
    // Publiseringen bekrefter de udekkede plassene og utvider publisert omfang, uten å endre noe.
    expect(await publiser(k.revisjon)).toMatchObject({ publisertTil: dag[1], kladd: null })
    expect((await kalender(p, 'vanligB', dag[0]!, dag[1]!)).oppforinger).toEqual([])
  })

  it('en kladd med forslag står når den siste vakten tas ut for hånd', async () => {
    const g = await lesGrunnlag('adminB')
    const k = (await lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1)])).kladd!
    const c = k.celler[0]!
    const etter = await p.kall<{ kladd: Kladd | null }>('adminB', ENDRE_KLADD, [
      p.S,
      JSON.stringify([{ medarbeider: c.medarbeider, dato: c.dato, revisjon: c.revisjon, fjern: true }]),
    ])
    expect(etter.kladd).toMatchObject({ celler: [], forslag: { request: forslag(g).request } })
  })

  it('tillatelsen til å endre publisert plan gjelder før endringene vurderes', async () => {
    await p.somServer((tx) => tx.query('insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ($1, $2)', [p.S, dag[1]]))
    const g = await lesGrunnlag('adminB')
    const endring = [ny('Maja Holte', dag[0]!, S_ID.duty1)]
    expect(await kode(() => lagre('adminB', g, endring))).toMatch(/^22023 .* er i publisert plan/)
    const tillatt = forslag(g, { request: { ...forslag(g).request, allowPublished: true } })
    expect((await lagre('adminB', g, endring, { forslag: tillatt })).kladd).toMatchObject({ tillatPublisert: true, celler: [{ dato: dag[0] }] })
  })
})

describe('et nytt forslag på kladden (B19, A-PUB-05/06)', () => {
  it('må dekke hele kladden fra i dag: et forslag for en annen periode avvises, og et foreldet forslag står foreldet til hele kladden er vurdert på nytt', async () => {
    const g = await lesGrunnlag('adminB', dag[0], dag[4])
    await lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1)])
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    expect((await kladd())!.forslag!.foreldet).toBe(true)
    // En senere periode alene, og en som er over et år fra kladden: kladden står som den var.
    for (const [fra, til] of [
      [dag[5]!, dag[9]!],
      [addDays(dag[0]!, 300), addDays(dag[0]!, 320)],
    ]) {
      const g2 = await lesGrunnlag('adminB', fra, til)
      expect(await kode(() => lagre('adminB', g2, [ny('Sanna Myhre', fra!, S_ID.duty1)]))).toMatch(/^22023 Kladden gjelder .* Et nytt forslag må dekke hele kladden/)
    }
    expect(await kladd()).toMatchObject({ fra: dag[0], til: dag[4], forslag: { foreldet: true } })
    // Et forslag over hele kladden og mer: kladden er vurdert på nytt.
    const g3 = await lesGrunnlag('adminB', dag[0], dag[9])
    const k = (await lagre('adminB', g3, [ny('Sanna Myhre', dag[7]!, S_ID.duty1)])).kladd!
    expect(k).toMatchObject({ fra: dag[0], til: dag[9], forslag: { foreldet: false } })
    expect(k.celler.map((c) => c.medarbeider).sort()).toEqual([id('Maja Holte'), id('Sanna Myhre')].sort())
  })

  it('beholder tillatelsen til å endre publisert plan: uten den avvises forslaget, og tillatelsen utvides aldri lydløst', async () => {
    await p.somServer((tx) => tx.query('insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ($1, $2)', [p.S, dag[1]]))
    const g = await lesGrunnlag('adminB', dag[0], dag[2])
    const tillatt = (gr: Forslagsgrunnlag, allowPublished: boolean) => forslag(gr, { request: { ...forslag(gr).request, allowPublished } })
    await lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1)], { forslag: tillatt(g, true) })
    const g2 = await lesGrunnlag('adminB', dag[0], dag[9])
    expect(await kode(() => lagre('adminB', g2, [], { forslag: tillatt(g2, false) }))).toMatch(/^22023 Kladden har lov til å endre publisert plan/)
    expect(await kladd()).toMatchObject({ til: dag[2], tillatPublisert: true })
    // En kladd uten tillatelse får den bare når et forslag over hele kladden velger den.
    await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
    const g3 = await lesGrunnlag('adminB', dag[2], dag[3])
    await lagre('adminB', g3, [ny('Maja Holte', dag[2]!, S_ID.duty1)])
    const g4 = await lesGrunnlag('adminB', dag[0], dag[3])
    expect((await lagre('adminB', g4, [], { forslag: tillatt(g4, false) })).kladd).toMatchObject({ fra: dag[0], tillatPublisert: false })
    const g5 = await lesGrunnlag('adminB', dag[0], dag[3])
    expect((await lagre('adminB', g5, [], { forslag: tillatt(g5, true) })).kladd).toMatchObject({ fra: dag[0], til: dag[3], tillatPublisert: true })
  })
})

describe('en manuell endring som utvider kladden (B19)', () => {
  const hverdag = (d: string) => weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)
  const vakt = (navn: string, dato: string) => p.kall<{ kladd: Kladd }>('adminB', ENDRE_KLADD, [p.S, JSON.stringify([ny(navn, dato, S_ID.duty1)])])

  it('med et forslag: høyst like lang som et forslag kan være; utvidelsen kan tas ut, forslaget oppdateres for hele kladden og publiseres', async () => {
    // En start der den siste tillatte dagen og dagen etter begge er hverdager, så bare lengden avgjør.
    let start = addDays(iDag, 7)
    while (!hverdag(addDays(start, MAX_PERIOD_DAYS - 1)) || !hverdag(addDays(start, MAX_PERIOD_DAYS))) start = addDays(start, 1)
    const siste = addDays(start, MAX_PERIOD_DAYS - 1)
    const g = await lesGrunnlag('adminB', start, addDays(start, 1))
    const k = (await lagre('adminB', g, [])).kladd!

    // Én dag for lang: avvist, og kladden står som den var.
    expect(await kode(() => vakt('Maja Holte', addDays(siste, 1)))).toMatch(
      new RegExp(`^22023 Kladden har et automatisk forslag.*høyst ${MAX_PERIOD_DAYS} dager.*Endringen ville gjort den .* til `),
    )
    expect(await kladd()).toEqual(k)

    // Den siste dagen et forslag kan gjelde: kladden utvides, og står utvidet når vakten tas ut igjen.
    const c = (await vakt('Maja Holte', siste)).kladd.celler[0]!
    expect(await kladd()).toMatchObject({ fra: start, til: siste })
    expect(diffDays(start, siste) + 1).toBe(MAX_PERIOD_DAYS)
    await p.kall('adminB', ENDRE_KLADD, [p.S, JSON.stringify([{ medarbeider: c.medarbeider, dato: c.dato, revisjon: c.revisjon, fjern: true }])])
    expect(await kladd()).toMatchObject({ fra: start, til: siste, celler: [] })

    // Grunnlaget forslaget ble beregnet på, endres; «Oppdater forslaget» for hele kladden, og forslaget kan publiseres.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: start, revisjon: null, status: S_ID.away }])])
    expect((await kladd())!.forslag!.foreldet).toBe(true)
    const g2 = await lesGrunnlag('adminB', start, siste)
    const oppdatert = (await lagre('adminB', g2, [])).kladd!
    expect(oppdatert).toMatchObject({ fra: start, til: siste, forslag: { foreldet: false, request: { from: start, to: siste } } })
    expect(await publiser(oppdatert.revisjon)).toMatchObject({ publisertTil: siste, kladd: null })
  })

  it('med lov til å endre publisert plan: aldri over publiserte dager utenfor kladden; uten dem imellom utvides den', async () => {
    const publisertTil = (d: string) => p.somServer((tx) => tx.query('insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ($1, $2) on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til', [p.S, d]))
    await publisertTil(dag[3]!)
    const g = await lesGrunnlag('adminB', dag[0], dag[1])
    const k = (await lagre('adminB', g, [], { forslag: forslag(g, { request: { ...forslag(g).request, allowPublished: true } }) })).kladd!
    expect(k).toMatchObject({ fra: dag[0], til: dag[1], tillatPublisert: true })
    // En vakt på en upublisert dag etter dag[2] og dag[3], som er publisert: avvist, og kladden står som den var.
    expect(await kode(() => vakt('Maja Holte', dag[5]!))).toMatch(/^22023 Kladden har lov til å endre publisert plan .* Endringen ville tatt med publiserte dager utenfor/)
    expect(await kladd()).toEqual(k)
    // Uten publiserte dager imellom utvides kladden som før.
    await publisertTil(dag[1]!)
    expect((await vakt('Maja Holte', dag[5]!)).kladd).toMatchObject({ fra: dag[0], til: dag[5], tillatPublisert: true })
  })

  it('en kladd uten forslag og uten tillatelse utvides som før', async () => {
    await vakt('Maja Holte', dag[0]!)
    let langt = addDays(dag[0]!, MAX_PERIOD_DAYS + 10)
    while (!hverdag(langt)) langt = addDays(langt, 1)
    expect((await vakt('Sanna Myhre', langt)).kladd).toMatchObject({ fra: dag[0], til: langt })
  })
})

describe('foreldelsen (A-PUB-03)', () => {
  it('kladden viser at forslaget er foreldet når grunnlaget endres, og publiseringen avviser det til forslaget er oppdatert', async () => {
    const g = await lesGrunnlag('adminB')
    await lagre('adminB', g, [ny('Maja Holte', dag[0]!, S_ID.duty1), ny('Sanna Myhre', dag[0]!, S_ID.duty2)])
    // Et vaktfritak er grunnlag for fordelingen: forslaget er foreldet.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    expect((await kladd())!.forslag!.foreldet).toBe(true)
    const k = (await kladd())!
    const f = (await publiser(k.revisjon)) as { code?: string; message?: string }
    expect([f.code, f.message]).toEqual(['22023', FORELDET])
    expect((await kladd())!.revisjon).toBe(k.revisjon)

    // «Oppdater forslaget»: et nytt forslag på det nye grunnlaget kan publiseres.
    const g2 = await lesGrunnlag('adminB')
    const etter = await lagre('adminB', g2, [], { forslag: forslag(g2, { request: { ...forslag(g2).request, mode: 'repair' } }) })
    expect(etter.kladd!.forslag!.foreldet).toBe(false)
    expect(await publiser(etter.kladd!.revisjon)).toMatchObject({ publisertTil: dag.at(-1), kladd: null })
  })

  it('en tilbaketrekking som bare endrer publisert omfang, gjør forslaget foreldet; publiseringen som selv utvider omfanget, gjør ikke det', async () => {
    // Et forslag uten endringer publiseres: bare publisert omfang endres.
    const g = await lesGrunnlag('adminB', dag[0], dag[1])
    const forste = (await lagre('adminB', g, [])).kladd!
    expect(await publiser(forste.revisjon)).toMatchObject({ publisertTil: dag[1] })
    const pub = (await p.kall<{ sistePublisering: { id: number } }>('adminB', KLADD, [p.S])).sistePublisering.id
    // Et nytt forslag, og så trekkes publiseringen tilbake: dagene er åpne for fordeling igjen.
    const g2 = await lesGrunnlag('adminB', dag[0], dag[9])
    await lagre('adminB', g2, [])
    expect((await kladd())!.forslag!.foreldet).toBe(false)
    await p.kall('adminB', 'select public.personal_trekk_tilbake($1, $2)', [p.S, pub])
    expect((await kladd())!.forslag!.foreldet).toBe(true)
    const f = (await publiser((await kladd())!.revisjon)) as { code?: string; message?: string }
    expect([f.code, f.message]).toEqual(['22023', FORELDET])
  })

  it('en kladd uten forslag publiseres som før', async () => {
    const k = await p.kall<{ kladd: Kladd }>('adminB', ENDRE_KLADD, [
      p.S,
      JSON.stringify([ny('Maja Holte', dag[0]!, S_ID.duty1), ny('Sanna Myhre', dag[0]!, S_ID.duty2)]),
    ])
    expect(k.kladd.forslag).toBeUndefined()
    expect(await publiser(k.kladd.revisjon)).toMatchObject({ publisertTil: dag[0], kladd: null })
  })
})

describe('stillingen per dag (#602)', () => {
  it('grunnlaget har stillingshistorikken til medarbeiderne med konto, ikke til de syntetiske', async () => {
    expect((await lesGrunnlag('adminB')).forslagsgrunnlag.stillinger).toEqual([])
    // Et testmiljø har bare syntetiske medarbeidere. I B, med en syntetisk godkjenning, er medlemmene medarbeiderne.
    const B = p.galleri.fagmiljo.B
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal', $1, 'Syntetisk godkjenning i testen')`, [B]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Syntetisk fagmiljø i testen')`, [B])
    const g = await lesGrunnlag('adminB', dag[0], dag.at(-1), B)
    const medarbeidere = (g.forslagsgrunnlag.grunnlag.medarbeidere as { id: string }[]).map((m) => m.id).sort()
    expect(medarbeidere.length).toBeGreaterThan(0)
    expect([...new Set(g.forslagsgrunnlag.stillinger.map((s) => s.medarbeider))].sort()).toEqual(medarbeidere)
    // Hver dag i tidsrommet står i nøyaktig én periode per medarbeider.
    for (const m of medarbeidere) {
      const perioder = g.forslagsgrunnlag.stillinger.filter((s) => s.medarbeider === m)
      expect([perioder[0]!.fra, perioder.at(-1)!.til]).toEqual([dag[0], dag.at(-1)])
      for (let i = 1; i < perioder.length; i++) expect(perioder[i]!.fra).toBe(addDays(perioder[i - 1]!.til, 1))
    }
  })
})
