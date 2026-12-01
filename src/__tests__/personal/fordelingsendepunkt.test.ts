/**
 * Serverendepunktet for det automatiske forslaget (`src/personal/fordeling`,
 * P4c, #633, docs/personal.md §8.7) mot testdatabasen med alle migrasjonene:
 * innloggingen og rollen kontrolleres før tjenesterollen brukes, forslaget
 * legges i kladden, nettleseren får det etter lesemodellen uten vaktfritaket
 * (A-FRI-04), og et forslag som er foreldet, kan oppdateres og publiseres
 * (A-PUB-03). Det samme endepunktet vurderer en plass og regner
 * vaktbelastningen (P4d), med tallene bare for roller med fritaksmyndighet.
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
import { behandleFordeling, KLADD_ANNEN } from '../../personal/fordeling/endepunkt'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, publiserKladden, settPublisertTil, syntetiskFagmiljo, testtoken, tilstand, type Personaldatabase } from './database'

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

/** Revisjonen av kladden i Sandkasse nå, eller `null` uten kladd. */
const kladdrevisjon = async () => lesKladdsvar(await p.kall('arkitektB', 'select public.personal_kladd($1)', [p.S])).kladd?.revisjon ?? null

/** Forslaget som `person`; uten `forventetRevisjon` har personen sett kladden slik den er nå. */
async function post(person: Person | string | null, kropp: unknown, metode = 'POST'): Promise<{ status: number; svar: Record<string, unknown>; tekst: string }> {
  const o = objekt(kropp)
  const medRevisjon = 'forventetRevisjon' in o ? o : { ...o, forventetRevisjon: await kladdrevisjon() }
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: metode,
      headers: person ? { authorization: `Bearer ${testtoken(person)}` } : {},
      ...(metode === 'POST' ? { body: JSON.stringify(medRevisjon) } : {}),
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

const publiser = () => publiserKladden(p)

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
    for (const feil of [
      { fagmiljo: 'x' },
      { fra: 'i dag' },
      { modus: 'alt' },
      { tillatPublisert: 'ja' },
      { forventetRevisjon: undefined },
      { forventetRevisjon: 'en' },
      { forventetRevisjon: 0 },
      { forventetRevisjon: 1.5 },
    ])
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

describe('kladden brukeren så (A-PUB-10, personal-design.md §5)', () => {
  const vakt = (navn: string, dato: string) =>
    p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([kladdvakt(navn, dato, S_ID.duty1)])])
  /** Det databasen har i kladden: vaktene (medarbeider og dato) og om den har et forslag. */
  const iKladden = async () => {
    const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
    return k && { vakter: k.celler.map((c) => [c.personId, c.date]), forslag: !!k.forslag }
  }

  it('en annen la en vakt i kladden før serveren leste den: konflikt, ingen beregning og ingen endring', async () => {
    await vakt('Alma Berg', dag[1]!)
    const sett = await kladdrevisjon()
    await vakt('Sanna Myhre', dag[8]!)
    const kall: string[] = []
    forKall = async (f) => void kall.push(f)
    const r = await post('adminB', periode({ modus: 'repair', forventetRevisjon: sett }))
    expect(r).toMatchObject({ status: 409, svar: { konflikt: true, feil: KLADD_ANNEN } })
    expect(kall).toEqual(['personal_fordelingsgrunnlag'])
    expect(await iKladden()).toEqual({
      vakter: [
        [id('Alma Berg'), dag[1]],
        [id('Sanna Myhre'), dag[8]],
      ],
      forslag: false,
    })
  })

  it('en kladd som er laget mens brukeren så ingen, eller avbrutt mens brukeren så den, gir konflikt', async () => {
    await vakt('Sanna Myhre', dag[8]!)
    expect(await post('adminB', periode({ forventetRevisjon: null }))).toMatchObject({ status: 409, svar: { feil: KLADD_ANNEN } })
    expect(await iKladden()).toEqual({ vakter: [[id('Sanna Myhre'), dag[8]]], forslag: false })

    const sett = await kladdrevisjon()
    await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, sett])
    expect(await post('adminB', periode({ forventetRevisjon: sett }))).toMatchObject({ status: 409, svar: { feil: KLADD_ANNEN } })
    expect(await iKladden()).toBeNull()
  })
})

describe('rollen ved lagringen (K-DAT-1, K-TIL-7)', () => {
  /**
   * arkitektB er lokal administrator i Sandkasse; testen tar det bort mens
   * forslaget lages og setter det tilbake etterpå (uten utløserne, for
   * Sandkasse har ingen annen administrator).
   */
  const administrator = (til: string | null) =>
    p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update public.fagmiljoadministratorer set til = $3 where bruker_id = $1 and fagmiljo_id = $2', [p.id('arkitektB'), p.S, til])
    })
  /** Et fritak i perioden, så de skjermede tallene fra beregningen ville avhenge av det. */
  async function medFritak() {
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[2], revisjon: null, status: S_ID.away }])])
    const borte = (await kalender(p, 'arkitektB', dag[2]!, dag[2]!)).oppforinger[0]!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[2], borte.revisjon, borte.fritak_revisjon])
  }

  it('lokal administrator får tallene; nedgradert til vaktplanansvarlig mens forslaget lages, får svaret ingen av dem', async () => {
    await medFritak()
    const full = await post('arkitektB', periode())
    expect(full.status).toBe(200)
    expect(full.svar.forslag).toMatchObject({ fairness: expect.any(Array) })

    await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('arkitektB')])
    forKall = async (f) => {
      if (f === 'personal_lagre_forslag') await administrator(new Date().toISOString())
    }
    try {
      const r = await post('arkitektB', periode({ modus: 'repair' }))
      expect(r.status).toBe(200)
      expect(r.svar.forslag).toMatchObject({ fairness: null, localOptimum: null })
      expect(r.tekst).not.toMatch(/exempt|fritak|historyTarget|avtrykk/)
      expect((await grunnlag(p, 'arkitektB')).rolle).toBe('planner')
    } finally {
      forKall = async () => {}
      await administrator(null)
      await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, false)', [p.S, p.id('arkitektB')])
    }
    expect((await grunnlag(p, 'arkitektB')).rolle).toBe('localAdmin')
  })

  it('uten skrivetilgang ved lagringen lagres ingenting, og svaret har ingen tall', async () => {
    await medFritak()
    forKall = async (f) => {
      if (f === 'personal_lagre_forslag') await administrator(new Date().toISOString())
    }
    try {
      const r = await post('arkitektB', periode())
      expect(r).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
      expect(r.tekst).not.toMatch(/fairness|historyTarget|changes/)
    } finally {
      forKall = async () => {}
      await administrator(null)
    }
    expect(lesKladdsvar(await p.kall('arkitektB', 'select public.personal_kladd($1)', [p.S])).kladd).toBeNull()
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
      // Tidspunktet og celleklokken (en revisjon, som `revisjon`) avhenger bare av når kjøringen skjer.
      const { laget: _l, celleklokke: _k, ...forslagUtenTid } = objekt(f)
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

describe('vurderingen av en plass (A-FKL-01/02)', () => {
  const vurdering = (person: Person, dato: string, status: string = S_ID.duty1) => post(person, { fagmiljo: p.S, handling: 'vurdering', dato, status })
  type Svar = {
    plasser: { personId: string | null; opphav?: string; kandidater: { personId: string; verdict: string; delta?: number; reason?: string }[] }[]
    andre: { personId: string; name: string; grunn: string; problem?: string; opphav?: string }[]
    detaljert: boolean
  }
  const gi = (r: { svar: Record<string, unknown> }) => r.svar.vurdering as Svar
  const kladden = async () => lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
  const opphav = async (dato: string, status: string = S_ID.duty1) => gi(await vurdering('adminB', dato, status)).plasser.map((x) => [x.personId, x.opphav])

  it('skiller vakter forslaget satte fra vakter endret for hånd etterpå, også når den samme legges inn igjen (A-FKL-03)', async () => {
    expect((await post('adminB', periode({ til: dag[1] }))).status).toBe(200)
    const k = await kladden()
    expect(k.forslag?.celleklokke).toEqual(expect.any(Number))
    // Alle cellene forslaget skrev, har en revisjon under celleklokken.
    expect(k.celler.every((c) => c.revisjon! < k.forslag!.celleklokke!)).toBe(true)
    const v1 = (dato: string) => k.celler.find((c) => c.date === dato && c.ny?.statusId === S_ID.duty1)!
    const [en, to] = [v1(dag[0]!), v1(dag[1]!)]
    expect(await opphav(dag[0]!)).toEqual([[en.personId, 'forslag']])
    expect(await opphav(dag[1]!)).toEqual([[to.personId, 'forslag']])

    // Den samme medarbeideren tas ut og legges inn igjen for hånd: nå er det en manuell vakt, ikke fordelingens valg.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([{ medarbeider: en.personId, dato: dag[0], revisjon: en.revisjon, fjern: true }])])
    expect(await opphav(dag[0]!)).toEqual([[null, undefined]])
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([{ medarbeider: en.personId, dato: dag[0], revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }])])
    expect(await opphav(dag[0]!)).toEqual([[en.personId, 'manuell']])
    expect(await opphav(dag[1]!)).toEqual([[to.personId, 'forslag']])

    // «Oppdater forslaget» vurderer hele kladden på nytt: da er vakten forslagets igjen, også når den beholdes.
    expect((await post('adminB', periode({ til: dag[1], modus: 'repair' }))).status).toBe(200)
    expect(await opphav(dag[0]!)).toEqual([[en.personId, 'forslag']])
  })

  it('en vakt i kladden uten forslag er lagt inn for hånd; låste og publiserte vakter står fast, uten plass (A-FKL-03)', async () => {
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([kladdvakt('Sanna Myhre', dag[2]!, S_ID.duty1)])])
    expect(await opphav(dag[2]!)).toEqual([[id('Sanna Myhre'), 'manuell']])
    // Låst i kladden: fordelingen endrer den ikke, og den er ingen plass å vurdere.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [p.S, JSON.stringify([{ ...kladdvakt('Alma Berg', dag[3]!, S_ID.duty1), laast: true }])])
    const laast = gi(await vurdering('adminB', dag[3]!))
    expect(laast.plasser).toEqual([])
    expect(laast.andre).toEqual([{ personId: id('Alma Berg'), name: 'Alma Berg', grunn: 'laast' }])
    // Publisert uten tillatelse til å endre den.
    await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
    await settPublisertTil(p, ALT_PUBLISERT)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[4], revisjon: null, status: S_ID.duty1 }])])
    const publisert = gi(await vurdering('adminB', dag[4]!))
    expect(publisert.plasser).toEqual([])
    expect(publisert.andre).toEqual([{ personId: id('Alma Berg'), name: 'Alma Berg', grunn: 'publisert' }])
  })

  it('en åpen forslagsvakt der kvalifikasjonen er trukket tilbake etterpå, bryter reglene og fjernes; den er ikke publisert (A-FKL-03)', async () => {
    expect((await post('adminB', periode({ til: dag[0] }))).status).toBe(200)
    const k = await kladden()
    const vakt = k.celler.find((c) => c.date === dag[0] && c.ny?.statusId === S_ID.duty1)!
    type Medarbeider = { id: string; revisjon: number; kvalifikasjoner: { status: string; til: string | null }[] }
    const medarbeider = async () => (await grunnlag(p, 'arkitektB')).medarbeidere.find((m) => m.id === vakt.personId) as unknown as Medarbeider
    const kvalifiser = async (statuser: string[]) => {
      const m = await medarbeider()
      await p.kall('adminB', 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [p.S, m.id, JSON.stringify(statuser), m.revisjon])
    }
    const for_ = (await medarbeider()).kvalifikasjoner.filter((q) => q.til === null).map((q) => q.status)
    try {
      await kvalifiser(for_.filter((x) => x !== S_ID.duty1))
      const v = gi(await vurdering('adminB', dag[0]!))
      // Plassen vurderes på nytt uten henne, og den gamle vakten står som et regelbrudd fordelingen fjerner, med opphavet.
      expect(v.plasser.map((x) => x.personId)).toEqual([null])
      expect(v.andre).toEqual([{ personId: vakt.personId, name: expect.any(String), grunn: 'ugyldig', problem: expect.stringMatching(/kvalifi/i), opphav: 'forslag' }])
      // «Oppdater forslaget» gjør det vurderingen sa: vakten går til en kvalifisert medarbeider.
      expect((await post('adminB', periode({ til: dag[0], modus: 'repair' }))).status).toBe(200)
      const etter = (await kladden()).celler.filter((c) => c.date === dag[0] && c.ny?.statusId === S_ID.duty1).map((c) => c.personId)
      expect(etter).toHaveLength(1)
      expect(etter).not.toContain(vakt.personId)
      expect(gi(await vurdering('adminB', dag[0]!)).andre).toEqual([])
    } finally {
      await kvalifiser(for_)
    }
  })

  it('vurderer plassene i forslaget med den som har vakten som valgt; tallene bare med fritaksmyndighet', async () => {
    expect((await post('adminB', periode())).status).toBe(200)
    const k = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd!
    const har = k.celler.filter((c) => c.date === dag[0] && c.ny?.statusId === S_ID.duty1).map((c) => c.personId)
    const vpa = await vurdering('adminB', dag[0]!)
    expect(vpa.status).toBe(200)
    expect(gi(vpa).detaljert).toBe(false)
    expect(gi(vpa).plasser.map((x) => x.personId).sort()).toEqual([...har].sort())
    for (const plass of gi(vpa).plasser) {
      expect(plass.kandidater.find((c) => c.verdict === 'chosen')?.personId).toBe(plass.personId)
      expect(plass.kandidater.some((c) => c.verdict === 'possible')).toBe(true)
      expect(plass.kandidater.every((c) => c.delta === undefined)).toBe(true)
    }
    expect(vpa.tekst).not.toMatch(/exempt|fritak|breakdown|forslagsgrunnlag|avtrykk/)
    const admin = await vurdering('arkitektB', dag[0]!)
    expect(gi(admin).detaljert).toBe(true)
    expect(gi(admin).plasser.flatMap((x) => x.kandidater).some((c) => c.verdict === 'possible' && typeof c.delta === 'number')).toBe(true)
  })

  it('en vakt lagt i kladden for hånd vurderes slik den står, og et vaktfritak endrer ikke svaret uten fritaksmyndighet (K-TIL-7)', async () => {
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Sanna Myhre'), dato: dag[3], revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }]),
    ])
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[3], revisjon: null, status: S_ID.away }])])
    const for_ = await vurdering('adminB', dag[3]!)
    const sanna = gi(for_).plasser.find((x) => x.personId === id('Sanna Myhre'))!
    expect(sanna.kandidater[0]).toMatchObject({ personId: id('Sanna Myhre'), verdict: 'chosen' })
    // Alma er borte den dagen: hun kan ikke ha vakten, og årsaken er den alle ser.
    expect(sanna.kandidater.find((c) => c.personId === id('Alma Berg'))?.verdict).toMatch(/busy|blocked/)

    const borte = (await kalender(p, 'arkitektB', dag[3]!, dag[3]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[3], borte.revisjon, borte.fritak_revisjon])
    expect((await vurdering('adminB', dag[3]!)).tekst).toBe(for_.tekst)
  })

  /** Lager forslaget på nytt for en lengre periode før hver av de første `ganger` lesingene av grunnlaget. */
  function byttForslagetUnderveis(ganger: number) {
    const lesinger: string[] = []
    let endrer = false
    forKall = async (f) => {
      if (endrer || f !== 'personal_fordelingsgrunnlag') return
      lesinger.push(f)
      if (lesinger.length > ganger) return
      endrer = true
      try {
        expect((await post('adminB', periode({ til: dag[2 + 2 * lesinger.length] }))).status).toBe(200)
      } finally {
        endrer = false
      }
    }
    return lesinger
  }

  it('vurderer med kladden lest sammen med grunnlaget når forslaget byttes mellom lesingene', async () => {
    expect((await post('adminB', periode({ til: dag[2] }))).status).toBe(200)
    const lesinger = byttForslagetUnderveis(1)
    const underveis = await vurdering('adminB', dag[0]!)
    expect(underveis.status).toBe(200)
    // Én lesing til, med perioden fra kladden slik den sto i den første.
    expect(lesinger).toHaveLength(2)
    forKall = async () => {}
    expect((await vurdering('adminB', dag[0]!)).tekst).toBe(underveis.tekst)
  })

  it('gir konflikt når forslaget byttes ved hver lesing', async () => {
    expect((await post('adminB', periode({ til: dag[2] }))).status).toBe(200)
    const lesinger = byttForslagetUnderveis(Infinity)
    expect(await vurdering('adminB', dag[0]!)).toMatchObject({ status: 409, svar: { feil: KLADD_ANNEN, konflikt: true } })
    expect(lesinger).toHaveLength(3)
  })

  it('avviser en passert dag, feil form og roller uten kalenderredigering', async () => {
    expect(await vurdering('adminB', addDays(iDag, -1))).toMatchObject({ status: 422, svar: { feil: 'Passerte dager vurderes ikke.' } })
    expect((await post('adminB', { fagmiljo: p.S, handling: 'vurdering', dato: dag[0] })).status).toBe(400)
    expect((await post('adminB', { fagmiljo: p.S, handling: 'noe annet', fra: dag[0], til: dag[1] })).status).toBe(400)
    expect((await vurdering('vanligB', dag[0]!)).status).toBe(403)
  })
})

describe('vaktbelastningen (A-BEL-01–05)', () => {
  const belastning = (person: Person, fra: string, til: string) => post(person, { fagmiljo: p.S, handling: 'belastning', fra, til })
  type Rad = { personId: string; before: { count: number; expected: number | null }; change?: { added: number; removed: number }; after?: { count: number; expected: number | null } }
  type Svar = { exemptionDetails: boolean; types: { statusId: string; rows: Rad[] }[] }
  const gi = (r: { svar: Record<string, unknown> }) => r.svar.belastning as Svar

  it('teller den publiserte planen og med kladden over det samme tidsrommet; forventet bare med fritaksmyndighet', async () => {
    await settPublisertTil(p, ALT_PUBLISERT)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, status: S_ID.duty1 }])])
    await settPublisertTil(p, addDays(dag[0]!, -1))
    // Kladden flytter vakten til Sanna: den telles én gang, hos den som har den etterpå.
    const op = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger[0]!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: op.revisjon, status: null },
        { medarbeider: id('Sanna Myhre'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 },
      ]),
    ])
    const vpa = await belastning('adminB', dag[0]!, dag.at(-1)!)
    expect(vpa.status).toBe(200)
    expect(gi(vpa).exemptionDetails).toBe(false)
    const rader = gi(vpa).types.find((t) => t.statusId === S_ID.duty1)!.rows
    const rad = (navn: string) => rader.find((r) => r.personId === id(navn))!
    expect(rad('Alma Berg')).toMatchObject({ before: { count: 1, expected: null }, change: { added: 0, removed: 1 }, after: { count: 0, expected: null } })
    expect(rad('Sanna Myhre')).toMatchObject({ before: { count: 0 }, change: { added: 1, removed: 0 }, after: { count: 1 } })
    expect(vpa.tekst).not.toMatch(/exempt"|fritak|forslagsgrunnlag/)
    const admin = gi(await belastning('arkitektB', dag[0]!, dag.at(-1)!))
    expect(admin.exemptionDetails).toBe(true)
    expect(typeof admin.types.find((t) => t.statusId === S_ID.duty1)!.rows.find((r) => r.personId === id('Alma Berg'))!.before.expected).toBe('number')
  })

  it('et vaktfritak endrer ikke svaret uten fritaksmyndighet, og tidsrommet er høyst 731 dager', async () => {
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[4], revisjon: null, status: S_ID.away }])])
    const for_ = await belastning('adminB', dag[0]!, dag.at(-1)!)
    const borte = (await kalender(p, 'arkitektB', dag[4]!, dag[4]!)).oppforinger[0]!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[4], borte.revisjon, borte.fritak_revisjon])
    expect((await belastning('adminB', dag[0]!, dag.at(-1)!)).tekst).toBe(for_.tekst)
    expect(await belastning('adminB', dag[0]!, addDays(dag[0]!, 731))).toMatchObject({ status: 422, svar: { feil: expect.stringMatching(/731/) } })
    expect((await belastning('vanligB', dag[0]!, dag.at(-1)!)).status).toBe(403)
  })
})

describe('rollen når grunnlaget leses for vurderingen og belastningen (K-DAT-1, K-TIL-2, K-TIL-7)', () => {
  const HANDLINGER = {
    vurdering: (fagmiljo = p.S) => ({ fagmiljo, handling: 'vurdering', dato: dag[0], status: S_ID.duty1 }),
    belastning: (fagmiljo = p.S) => ({ fagmiljo, handling: 'belastning', fra: dag[0], til: dag[0] }),
  }
  /** «Vis som» for den lokale administratoren i Sandkasse (testmiljø): en lavere rolle, eller tilbake med `null`. */
  const visSom = (rolle: string | null) => p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, rolle])
  /** Tallene som bare roller med fritaksmyndighet får. */
  const TALL = /"expected":\s*-?\d|"delta"|"breakdown"|"detaljert":true|"exemptionDetails":true/

  /** Alma Borte og Jonas med den publiserte vakten samme dag, med eller uten skjermet fritak for Alma. */
  async function borteOgVakt(fritak: boolean) {
    await settPublisertTil(p, ALT_PUBLISERT)
    await p.kall('adminB', ENDRE, [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, status: S_ID.away },
        { medarbeider: id('Jonas Vik'), dato: dag[0], revisjon: null, status: S_ID.duty1 },
      ]),
    ])
    if (fritak) {
      const o = (await kalender(p, 'arkitektB', dag[0]!, dag[0]!)).oppforinger.find((x) => x.medarbeider === id('Alma Berg'))!
      await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, o.medarbeider, o.dato, o.revisjon, o.fritak_revisjon])
    }
  }

  it('en rolle som senkes like før grunnlaget leses, gjelder svaret; uten kalenderredigering finnes det ikke', async () => {
    await borteOgVakt(true)
    for (const [navn, kropp] of Object.entries(HANDLINGER)) {
      const senket = async (rolle: string) => {
        forKall = async (f) => {
          if (f === 'personal_fordelingsgrunnlag') await visSom(rolle)
        }
        try {
          return await post('arkitektB', kropp())
        } finally {
          forKall = async () => {}
          await visSom(null)
        }
      }
      const med = await post('arkitektB', kropp())
      expect(med.tekst, navn).toMatch(TALL)
      const planlegger = await senket('planner')
      expect(planlegger.status, navn).toBe(200)
      expect(planlegger.tekst, navn).not.toMatch(TALL)
      // Det samme svaret som når rollen var senket fra før.
      await visSom('planner')
      try {
        expect(planlegger.tekst, navn).toBe((await post('arkitektB', kropp())).tekst)
      } finally {
        await visSom(null)
      }
      expect(await senket('reader'), navn).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
    }
  })

  it('med og uten skjermet fritak får vaktplanansvarlig det samme svaret, med kandidatene i samme rekkefølge; administratoren ser forskjellen', async () => {
    const svar: Record<string, { vpa: string; admin: string }[]> = { vurdering: [], belastning: [] }
    for (const fritak of [false, true]) {
      await borteOgVakt(fritak)
      for (const [navn, kropp] of Object.entries(HANDLINGER)) svar[navn]!.push({ vpa: (await post('adminB', kropp())).tekst, admin: (await post('arkitektB', kropp())).tekst })
      await p.somServer((tx) => tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S]))
    }
    for (const [navn, [uten, med]] of Object.entries(svar)) {
      expect(med!.vpa, navn).toBe(uten!.vpa)
      expect(med!.vpa, navn).not.toMatch(TALL)
      expect(med!.vpa, navn).not.toMatch(/"exempt"|fritak|avtrykk|forslagsgrunnlag/)
    }
    // Forventet antall for den ene vakten: Alma har en del uten fritak og ingen med, og summen er 1 (A-FAS-07).
    const forventet = (tekst: string) =>
      Object.fromEntries(
        (JSON.parse(tekst) as { belastning: { types: { statusId: string; rows: { personId: string; before: { expected: number } }[] }[] } }).belastning.types
          .find((t) => t.statusId === S_ID.duty1)!
          .rows.map((r) => [r.personId, r.before.expected]),
      )
    const [uten, med] = svar.belastning!.map((x) => forventet(x.admin))
    expect(uten![id('Alma Berg')]).toBeGreaterThan(0)
    expect(med![id('Alma Berg')] ?? 0).toBe(0)
    for (const f of [uten!, med!]) expect(Object.values(f).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
  })

  it('stopper et annet fagmiljø, systemarkitekten uten lokal myndighet og et avsluttet medlemskap, før tjenesterollen og uten data ut', async () => {
    const f = await syntetiskFagmiljo(p, { nokkel: 'p4d-tilgang', navn: 'Fasit tilgang', administrator: 'Ada', medlemmer: { Ada: 'Ada', Per: 'Per' }, planleggere: ['Per'] })
    const kall: string[] = []
    forKall = async (x) => void kall.push(x)
    for (const [navn, kropp] of Object.entries(HANDLINGER)) {
      expect((await post('systemarkitekt', kropp())).status, navn).toBe(403)
      // Med rollen i sitt eget fagmiljø, ingenting i Sandkasse.
      expect(await post(f.konto.Per, kropp()), navn).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
      expect(await post(f.konto.Ada, kropp()), navn).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
    }
    expect(kall).toEqual([])
    for (const [navn, kropp] of Object.entries(HANDLINGER)) expect((await post(f.konto.Per, kropp(f.id))).status, navn).toBe(200)
    await p.somServer((tx) =>
      tx.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1 and fagmiljo_id = $2 and status <> 'deaktivert'`, [f.konto.Per, f.id]),
    )
    kall.length = 0
    for (const [navn, kropp] of Object.entries(HANDLINGER)) {
      const r = await post(f.konto.Per, kropp(f.id))
      expect(r, navn).toMatchObject({ status: 404, svar: { feil: 'Finnes ikke.' } })
      expect(r.tekst, navn).not.toMatch(/Alma|Jonas|avtrykk|forslagsgrunnlag/)
    }
    expect(kall).toEqual([])
  })
})
