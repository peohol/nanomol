/**
 * Serverendepunktet for det automatiske forslaget (`src/personal/fordeling`,
 * P4c, #633, docs/personal.md §8.7) mot testdatabasen med alle migrasjonene:
 * innloggingen og rollen kontrolleres før tjenesterollen brukes, forslaget
 * legges i kladden, nettleseren får det etter lesemodellen uten vaktfritaket
 * (A-FRI-04), og et forslag som er foreldet, kan oppdateres og publiseres
 * (A-PUB-03).
 *
 * Supabase Auth er byttet ut med et oppdiktet token per person; kallene går
 * som PostgREST ville gjort dem, som den innloggede eller som tjenesterollen.
 * I Sandkasse er arkitektB lokal administrator og adminB vaktplanansvarlig;
 * vanligB er kollega. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { FORELDET, vakttyper } from '@delt/personal/kladd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { objekt } from '../../personal/kalender/data'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { behandleFordeling } from '../../personal/fordeling/endepunkt'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, testtoken, tilstand, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
/** Ti hverdager uten helligdag på rad, fra en uke frem. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
const ENDRE = 'select public.personal_endre_kalender($1, $2)'

/** Det testen vil gjøre før et kall med tjenesterollen. */
let forKall: (funksjon: string) => Promise<void> = async () => {}

async function post(person: Person | null, kropp: unknown, metode = 'POST'): Promise<{ status: number; svar: Record<string, unknown>; tekst: string }> {
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: metode,
      headers: person ? { authorization: `Bearer ${testtoken(person)}` } : {},
      ...(metode === 'POST' ? { body: JSON.stringify(kropp) } : {}),
    }),
    {},
    fordelingsoppsett(p, (f) => forKall(f)),
  )
  const tekst = await r.text()
  return { status: r.status, svar: JSON.parse(tekst) as Record<string, unknown>, tekst }
}
const periode = (ekstra: Record<string, unknown> = {}) => ({ fagmiljo: p.S, fra: dag[0], til: dag.at(-1), modus: 'new', ...ekstra })
/** En kladdendring til `status` for en tom operativ celle uten kladdcelle. */
const kladdvakt = (navn: string, dato: string, status: string) => ({ medarbeider: id(navn), dato, revisjon: null, erstatter_revisjon: null, status })

/** Publiserer kladden og bekrefter de udekkede plassene databasen fant. */
async function publiser(): Promise<unknown> {
  const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
  const forsok = async (udekket: number) => {
    try {
      return await p.kall('adminB', PUBLISER, [p.S, k.revisjon, udekket])
    } catch (e) {
      return e as { code: string; detail?: string }
    }
  }
  const r = await forsok(0)
  const f = r as { code?: string; detail?: string }
  return f.code === 'PT428' ? forsok((JSON.parse(f.detail!) as { udekket: number }).udekket) : r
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

beforeEach(async () => {
  forKall = async () => {}
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

describe('kontrollene før tjenesterollen brukes', () => {
  it('avviser uten gyldig innlogging, med feil metode og med feil form, uten å kalle tjenesterollen', async () => {
    const kall: string[] = []
    forKall = async (f) => void kall.push(f)
    expect((await post(null, periode())).status).toBe(401)
    expect((await post('adminB', periode(), 'GET')).status).toBe(405)
    for (const feil of [{ fagmiljo: 'x' }, { fra: 'i dag' }, { modus: 'alt' }, { tillatPublisert: 'ja' }])
      expect((await post('adminB', periode(feil))).status).toBe(400)
    expect(kall).toEqual([])
  })

  it('bare den som redigerer kalenderen, får lage forslag; uten medlemskap finnes kalenderen ikke', async () => {
    const kall: string[] = []
    forKall = async (f) => void kall.push(f)
    expect(await post('vanligB', periode())).toMatchObject({ status: 403 })
    expect(await post('vanligA', periode())).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
    expect(kall).toEqual([])
  })

  it('avviser en periode som er passert eller for lang, med domenets melding', async () => {
    const passert = await post('adminB', periode({ fra: addDays(iDag, -10), til: addDays(iDag, -1) }))
    expect(passert.status).toBe(422)
    const lang = await post('adminB', periode({ til: addDays(dag[0]!, 400) }))
    expect(lang).toMatchObject({ status: 422, svar: { feil: expect.stringMatching(/366/) } })
  })
})

describe('forslaget', () => {
  it('legges i kladden, og nettleseren får det uten grunnlaget og uten vaktfritaket', async () => {
    // Et vaktfritak i perioden, som fordelingen bruker, men vaktplanansvarlig ikke ser.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    const borte = (await kalender(p, 'arkitektB', dag[2]!, dag[2]!)).oppforinger[0]!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [
      p.S,
      id('Alma Berg'),
      dag[2],
      borte.revisjon,
      borte.fritak_revisjon,
    ])

    const { status, svar, tekst } = await post('adminB', periode())
    expect(status).toBe(200)
    expect(Object.keys(svar.forslag as object).sort()).toEqual(['changes', 'fairness', 'localOptimum', 'notes', 'request', 'searchNote', 'today', 'uncovered'])
    expect(svar.forslag).toMatchObject({ request: { from: dag[0], to: dag.at(-1), mode: 'new', allowPublished: false }, fairness: null, localOptimum: null })
    expect(tekst).not.toMatch(/exempt|fritak|forslagsgrunnlag|avtrykk/)

    const k = lesKladdsvar(svar.kladd).kladd!
    expect(k.forslag).toMatchObject({ request: { from: dag[0], mode: 'new' }, foreldet: false })
    expect(k.forslag!.notater).toEqual((svar.forslag as { notes: string[] }).notes)
    // Kladden er den databasen har, og alle vaktene i den er forslagets.
    expect(lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd).toEqual(k)
    const g = await grunnlag(p, 'adminB')
    const typer = vakttyper(tilstand(g, []))
    const vakter = k.celler.filter((c) => c.ny && typer.has(c.ny.statusId))
    expect(vakter.length).toBe((svar.forslag as { changes: unknown[] }).changes.length)
    expect(vakter.every((c) => c.date >= dag[0]! && c.date <= dag.at(-1)!)).toBe(true)
    // Ingen vakt til den som har fritak den dagen, og kollegene ser ingenting før publisering.
    expect(vakter.some((c) => c.personId === id('Alma Berg') && c.date === dag[2])).toBe(false)
    expect((await kalender(p, 'vanligB', dag[0]!, dag.at(-1)!)).oppforinger.filter((o) => typer.has(o.status))).toEqual([])
  })

  it('kan publiseres, og et foreldet forslag kan oppdateres og publiseres', async () => {
    expect((await post('adminB', periode())).status).toBe(200)
    // En endring i kalenderen gjør forslaget foreldet: publiseringen avvises.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag[5], revisjon: null, status: S_ID.vacation }])])
    expect(lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!.forslag!.foreldet).toBe(true)
    expect(await publiser()).toMatchObject({ code: '22023' })
    // «Oppdater forslaget»: kladdens tidsrom, med færrest endringer.
    const oppdatert = await post('adminB', periode({ modus: 'repair' }))
    expect(oppdatert.status).toBe(200)
    const k = lesKladdsvar(oppdatert.svar.kladd).kladd!
    expect(k.forslag).toMatchObject({ request: { mode: 'repair' }, foreldet: false })
    expect(k.celler.some((c) => c.personId === id('Noor Aasen') && c.date === dag[5] && c.ny)).toBe(false)
    expect(await publiser()).toMatchObject({ publisertTil: dag.at(-1), kladd: null })
    expect((await kalender(p, 'vanligB', dag[0]!, dag.at(-1)!)).oppforinger.length).toBeGreaterThan(0)
  })

  it('en kladd som endres mens forslaget lages, gir en konflikt og ingen endring', async () => {
    forKall = async (f) => {
      if (f !== 'personal_lagre_forslag') return
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Emil Østby'), dato: dag[9], revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }]),
      ])
    }
    const r = await post('adminB', periode())
    expect(r).toMatchObject({ status: 409, svar: { konflikt: true, feil: expect.stringMatching(/^Kladden er endret/) } })
    const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
    expect(k.celler.map((c) => c.personId)).toEqual([id('Emil Østby')])
    expect(k.forslag).toBeUndefined()
  })

  it('kladdceller i konflikt vurderes på nytt; resten av kladden står', async () => {
    // To manuelle vakter i kladden, og den ene kommer i konflikt.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([kladdvakt('Alma Berg', dag[1]!, S_ID.duty1), kladdvakt('Sanna Myhre', dag[8]!, S_ID.duty1)]),
    ])
    await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
    await p.kall('vanligB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[1], revisjon: null, status: S_ID.vacation }])])

    expect((await post('adminB', periode({ modus: 'repair' }))).status).toBe(200)
    const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
    expect(k.celler.filter((c) => c.konflikt)).toEqual([])
    expect(k.celler.some((c) => c.personId === id('Sanna Myhre') && c.date === dag[8] && c.ny?.statusId === S_ID.duty1)).toBe(true)
    expect(k.celler.some((c) => c.personId === id('Alma Berg') && c.date === dag[1])).toBe(false)
  })

  it('et nytt forslag må dekke hele kladden og beholde tillatelsen; ellers avvises det med årsaken, før noe lagres (B19)', async () => {
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([kladdvakt('Sanna Myhre', dag[8]!, S_ID.duty1)])])
    const r = await post('adminB', periode({ til: dag[4] }))
    expect(r).toMatchObject({ status: 422, svar: { feil: expect.stringMatching(/^Kladden gjelder .* Et nytt forslag må dekke hele kladden/) } })
    const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
    expect(k.forslag).toBeUndefined()
    expect(k.celler).toHaveLength(1)
  })
})

describe('et forslag uten endringer (K-KLA-6/7, B19)', () => {
  it('når alle som kan ha vakt, er opptatt: forslaget står i kladden med de udekkede plassene og publiseres med bekreftelse', async () => {
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([...ider.values()].map((m) => ({ medarbeider: m, dato: dag[0], revisjon: null, status: S_ID.vacation })))])
    const r = await post('adminB', periode({ til: dag[0] }))
    expect(r.status).toBe(200)
    expect((r.svar.forslag as { changes: unknown[] }).changes).toEqual([])
    expect((r.svar.forslag as { uncovered: unknown[] }).uncovered.length).toBe(2)
    const k = lesKladdsvar(r.svar.kladd).kladd!
    expect(k).toMatchObject({ fra: dag[0], til: dag[0], celler: [], forslag: { foreldet: false } })
    // Publiseringen ber om bekreftelse for de to udekkede plassene, og utvider publisert omfang.
    const forsok = await p.prov('adminB', PUBLISER, [p.S, k.revisjon, 0])
    expect('feil' in forsok && [forsok.feil.code, JSON.parse(forsok.feil.detail ?? '{}')]).toEqual(['PT428', { udekket: 2 }])
    expect(await publiser()).toMatchObject({ publisertTil: dag[0], kladd: null })
  })

  it('når planen alt er gyldig: forslaget står uten endringer og publiseres uten udekkede plasser', async () => {
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([kladdvakt('Alma Berg', dag[0]!, S_ID.duty1), kladdvakt('Maja Holte', dag[0]!, S_ID.duty2)]),
    ])
    expect(await publiser()).toMatchObject({ publisertTil: dag[0], kladd: null })
    const r = await post('adminB', periode({ til: dag[0], modus: 'repair' }))
    expect(r.status).toBe(200)
    const k = lesKladdsvar(r.svar.kladd).kladd!
    expect(k).toMatchObject({ celler: [], forslag: { request: { mode: 'repair' }, foreldet: false } })
    expect(await p.kall('adminB', PUBLISER, [p.S, k.revisjon, 0])).toMatchObject({ publisertTil: dag[0], kladd: null })
  })
})

describe('skjermingen av vaktfritaket (A-FRI-04, A-FRI-05, K-TIL-7)', () => {
  /** Alt vaktplanansvarlig får fra et forslag og kladden, uten planresultatet (vaktene og de udekkede plassene). */
  async function utenFritaksdetaljer(fritak: boolean) {
    await p.somServer(async (tx) => {
      await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
      await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    })
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    if (fritak) {
      const borte = (await kalender(p, 'arkitektB', dag[2]!, dag[2]!)).oppforinger[0]!
      await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[2], borte.revisjon, borte.fritak_revisjon])
    }
    const r = await post('adminB', periode())
    const { changes: _c, uncovered: _u, ...forslag } = r.svar.forslag as Record<string, unknown>
    const kladd = (k: unknown) => {
      const { celler: _celler, revisjon: _r, id: _id, forslag: f, ...rest } = objekt(objekt(k).kladd)
      const { laget: _l, ...forslagUtenTid } = objekt(f)
      return { ...rest, forslag: forslagUtenTid }
    }
    const lest = await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])
    const notater = (await p.somServer((tx) => tx.query<{ n: unknown }>(`select forslag -> 'notater' as n from personal.kladder where fagmiljo_id = $1`, [p.S]))).rows[0]!.n
    // En endring i grunnlaget gjør forslaget foreldet, med den samme korte årsaken.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag[6], revisjon: null, status: S_ID.vacation }])])
    const foreldet = await p.prov('adminB', PUBLISER, [p.S, lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!.revisjon, 0])
    const avvist = await post('adminB', periode({ til: dag[4] }))
    return {
      status: r.status,
      nokler: Object.keys(r.svar).sort(),
      forslag,
      kladd: kladd(r.svar.kladd),
      lest: kladd(lest),
      notater,
      foreldet: 'feil' in foreldet ? [foreldet.feil.code, foreldet.feil.message, foreldet.feil.detail] : null,
      avvist: [avvist.status, avvist.svar],
    }
  }

  it('to grunnlag som bare skiller seg i et skjermet fritak, gir vaktplanansvarlig det samme svaret, de samme notatene, feilene og kladden', async () => {
    const uten = await utenFritaksdetaljer(false)
    const med = await utenFritaksdetaljer(true)
    expect(uten.status).toBe(200)
    expect(uten.foreldet).toEqual(["22023", FORELDET, expect.stringMatching(/"foreldet": ?true/)])
    expect(med).toEqual(uten)
  })
})
