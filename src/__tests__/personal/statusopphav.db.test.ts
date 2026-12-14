/**
 * Hvem som la inn en status, og når (#955, docs/personal-database.md,
 * «Opphavet til en status»): `public.personal_statusopphav` for de lokale
 * administratorene, de vaktplanansvarlige og medarbeideren selv, med
 * opphavet endringsloggen fører (medarbeideren selv, en planlegger,
 * vaktfordelingen, en gjentakende status, systemet), «sist endret», og at en endring av bare
 * vaktfritaket ikke teller uten myndighet over det (K-TIL-4).
 *
 * I Sandkasse (S, funksjonen på) er arkitektB lokal administrator og adminB
 * vaktplanansvarlig. vanligB er kollega og er, med «Vis som», den syntetiske
 * medarbeideren Alma Berg; systemarkitekt er kollega uten medarbeider. I det
 * syntetiske fagmiljøet R er medlemmene medarbeiderne. Bare syntetiske
 * kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, grunnlag, kalender, publiserKladden, somTjenesten, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let R: string
const konto = { adminR: '', planR: '', kollegaR: '', annenR: '' }
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const OPPHAV = 'select public.personal_statusopphav($1, $2, $3)'
const ENDRE = 'select public.personal_endre_kalender($1, $2)'

interface Rad {
  kl: string
  slag: string
  medarbeider?: string
  navn?: string
  rolle?: string
}
interface Opphav {
  lagt_inn?: Rad
  endret?: Rad
}

const opphav = (person: Person | string, medarbeider: string, dato: string, fagmiljo = p.S) => p.kall<Opphav>(person, OPPHAV, [fagmiljo, medarbeider, dato])
const kode = (person: Person | string, medarbeider: string, dato: string, fagmiljo = p.S) => p.feilkode(person, OPPHAV, [fagmiljo, medarbeider, dato])

async function celle(medarbeider: string, dato: string, fagmiljo = p.S, admin: Person | string = 'arkitektB') {
  return (await kalender(p, admin, dato, dato, fagmiljo)).oppforinger.find((o) => o.medarbeider === medarbeider)
}
/** Setter cellen som `person`, fra revisjonen den har nå. */
async function sett(person: Person | string, medarbeider: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}, fagmiljo = p.S) {
  const admin = fagmiljo === p.S ? 'arkitektB' : konto.adminR
  const revisjon = (await celle(medarbeider, dato, fagmiljo, admin))?.revisjon ?? null
  await p.kall(person, ENDRE, [fagmiljo, JSON.stringify([{ medarbeider, dato, revisjon, status, ...ekstra }])])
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
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])

  const r = await syntetiskFagmiljo(p, {
    nokkel: 'test-reelt-r',
    navn: 'Fagmiljø R',
    administrator: 'adminR',
    medlemmer: { adminR: 'Ada', planR: 'Pia', kollegaR: 'Kari', annenR: 'Ola' },
    planleggere: ['planR'],
  })
  R = r.id
  Object.assign(konto, r.konto)
  for (const m of (await grunnlag(p, konto.adminR, R)).medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('hvem som la inn en status (#955)', () => {
  it('viser at medarbeideren la inn statusen selv, og at en planlegger endret den, med tidspunktene', async () => {
    const alma = id('Alma Berg')
    const dag = arbeidsdag(7)
    await sett('vanligB', alma, dag, S_ID.homeOffice)
    const selv = await opphav('vanligB', alma, dag)
    expect(selv.lagt_inn).toMatchObject({ slag: 'egen', medarbeider: alma, navn: 'Alma Berg' })
    expect(selv.lagt_inn!.rolle).toBeUndefined()
    expect(selv.endret).toBeUndefined()
    expect(Number.isNaN(Date.parse(selv.lagt_inn!.kl))).toBe(false)

    // En ny merknad er en endring, ikke en ny status.
    await sett('adminB', alma, dag, S_ID.homeOffice, { merknad: 'Skriver rapport' })
    const etter = await opphav('arkitektB', alma, dag)
    expect(etter.lagt_inn).toMatchObject({ slag: 'egen', navn: 'Alma Berg' })
    expect(etter.endret).toMatchObject({ slag: 'planlegger', rolle: 'planner' })
    expect(etter.endret!.navn).toBeTruthy()
    expect(Date.parse(etter.endret!.kl)).toBeGreaterThanOrEqual(Date.parse(etter.lagt_inn!.kl))
    // Medarbeideren selv ser det samme.
    expect(await opphav('vanligB', alma, dag)).toEqual(etter)

    // En annen status er en ny status: lagt inn av den lokale administratoren, uten endring etterpå.
    await sett('arkitektB', alma, dag, S_ID.vacation)
    const ny = await opphav('adminB', alma, dag)
    expect(ny.lagt_inn).toMatchObject({ slag: 'planlegger', rolle: 'localAdmin' })
    expect(ny.endret).toBeUndefined()
  })

  it('gir bare planleggerne og medarbeideren selv svar; andre kolleger og andre fagmiljøer avvises', async () => {
    const tobias = id('Tobias Lunde')
    const dag = arbeidsdag(8)
    await sett('adminB', tobias, dag, S_ID.homeOffice)
    expect((await opphav('adminB', tobias, dag)).lagt_inn).toMatchObject({ slag: 'planlegger' })
    // vanligB er Alma Berg, ikke Tobias; systemarkitekt er kollega uten medarbeider.
    expect(await kode('vanligB', tobias, dag)).toBe('42501')
    expect(await kode('systemarkitekt', tobias, dag)).toBe('42501')
    for (const person of ['vanligA', 'adminA', 'dobbeltAB'] as const) expect(await kode(person, tobias, dag), person).toBe('P0002')
    expect(['42501', 'P0002']).toContain(await kode('utenMedlemskap', tobias, dag))
    // En dag uten status gir et tomt svar.
    expect(await opphav('adminB', tobias, arbeidsdag(40))).toEqual({})
  })

  it('i et fagmiljø der medlemmene er medarbeiderne: kollegaen ser sine egne, ikke andres', async () => {
    const kari = id('Kari Testesen')
    const ola = id('Ola Testesen')
    const dag = (await grunnlag(p, konto.adminR, R)).i_dag
    await sett(konto.kollegaR, kari, dag, S_ID.vacation, {}, R)
    await sett(konto.planR, ola, dag, S_ID.homeOffice, {}, R)
    expect((await opphav(konto.kollegaR, kari, dag, R)).lagt_inn).toMatchObject({ slag: 'egen', medarbeider: kari })
    expect((await opphav(konto.planR, ola, dag, R)).lagt_inn).toMatchObject({ slag: 'planlegger', navn: 'Pia Testesen', rolle: 'planner' })
    expect(await kode(konto.kollegaR, ola, dag, R)).toBe('42501')
    expect(await kode(konto.annenR, kari, dag, R)).toBe('42501')
  })

  it('røper ikke vaktfritaket: en endring av bare fritaket teller bare for den som kan gi det (K-TIL-4)', async () => {
    const alma = id('Alma Berg')
    const dag = arbeidsdag(9)
    await sett('adminB', alma, dag, S_ID.away)
    const borte = (await celle(alma, dag))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, alma, dag, borte.revisjon, borte.fritak_revisjon])
    for (const person of ['adminB', 'vanligB'] as const) {
      const o = await opphav(person, alma, dag)
      expect(o.lagt_inn, person).toMatchObject({ slag: 'planlegger', rolle: 'planner' })
      expect(o.endret, person).toBeUndefined()
    }
    expect((await opphav('arkitektB', alma, dag)).endret).toMatchObject({ slag: 'planlegger', rolle: 'localAdmin' })
  })

  it('viser vakter fra det automatiske forslaget som vaktfordelingens, og en manuell vakt i kladden som planleggerens', async () => {
    const noor = id('Noor Aasen')
    const maja = id('Maja Holte')
    const dag = arbeidsdag(14)
    const g = await somTjenesten<{ avtrykk: string; kladd: { revisjon: number } | null; forslagsgrunnlag: { fra: string; til: string } }>(
      p,
      'select public.personal_fordelingsgrunnlag($1, $2, $3, $4)',
      [p.S, p.id('adminB'), dag, dag],
    )
    const forslag = {
      request: { from: dag, to: dag, mode: 'new', allowPublished: true },
      notater: [],
      grunnlagFra: g.forslagsgrunnlag.fra,
      grunnlagTil: g.forslagsgrunnlag.til,
    }
    await somTjenesten(p, 'select public.personal_lagre_forslag($1, $2, $3, $4, $5, $6)', [
      p.S,
      p.id('adminB'),
      g.kladd?.revisjon ?? null,
      JSON.stringify([{ medarbeider: noor, dato: dag, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }]),
      JSON.stringify(forslag),
      g.avtrykk,
    ])
    // En manuell vakt i den samme kladden.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: maja, dato: dag, revisjon: null, erstatter_revisjon: null, status: S_ID.duty2 }]),
    ])
    expect((await publiserKladden(p)) as { code?: string }).not.toHaveProperty('code')

    expect((await celle(noor, dag))!.status).toBe(S_ID.duty1)
    expect((await celle(maja, dag))!.status).toBe(S_ID.duty2)
    expect((await opphav('adminB', noor, dag)).lagt_inn).toMatchObject({ slag: 'fordeling', rolle: 'planner' })
    expect((await opphav('adminB', noor, dag)).lagt_inn!.navn).toBeTruthy()
    expect((await opphav('adminB', maja, dag)).lagt_inn).toMatchObject({ slag: 'planlegger', rolle: 'planner' })
  })

  it('fører forekomster av en gjentakende status som gjentakelsens, også når en planleggers økt flytter horisonten', async () => {
    const alma = id('Alma Berg')
    const start = arbeidsdag(20)
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, 'på', 'Testmiljø i testen')`, [p.S])
    const del = { fra: start, anker: start, status: S_ID.homeOffice, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(start) + 1], slutt: { type: 'aldri' } } }
    const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, null, $4)'
    // Er noen dager i året fremover opptatt (helligdager), velges de bort, som i boblen.
    const f = await p.feil('vanligB', LAGRE, [p.S, alma, JSON.stringify([del]), null])
    if (f) await p.kall('vanligB', LAGRE, [p.S, alma, JSON.stringify([del]), JSON.stringify(JSON.parse(f.detail!).konflikter.map((k: { dato: string }) => k.dato))])
    const serie = (await p.somServer((tx) => tx.query<{ id: string }>('select id from personal.statusserier where medarbeider_id = $1', [alma]))).rows[0]!
    // Som om pg_cron ikke hadde rukket å flytte horisonten: de siste fire ukene er ikke skrevet ennå.
    const grense = await p.somServer(async (tx) => {
      const h = (await tx.query<{ h: string }>('select (personal.seriehorisont($1) - 28)::text as h', [p.S])).rows[0]!.h
      await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
      await tx.query('delete from personal.oppforinger where serie = $1 and dato > $2', [serie.id, h])
      await tx.query('update personal.statusserier set materialisert_til = $2 where id = $1', [serie.id, h])
      return h
    })
    // Fordelingen ber om dekningen som den vaktplanansvarlige, før forslaget.
    await p.kall('adminB', 'select public.personal_seriedekning($1)', [p.S])
    const siste = (
      await p.somServer((tx) =>
        tx.query<{ d: string }>(`select max(dato)::text as d from personal.oppforinger where serie = $1`, [serie.id]),
      )
    ).rows[0]!.d
    expect(siste > grense).toBe(true)
    // Uten opphavet ville den stått som den vaktplanansvarliges («Av … (vaktplanansvarlig)»). Navnet er kontoen som la inn
    // serien (med «Vis som» i Sandkasse er det kollegaens, ikke Almas).
    const lagtInn = (await opphav('adminB', alma, siste)).lagt_inn!
    expect(lagtInn).toMatchObject({ slag: 'gjentakelse' })
    expect(lagtInn.navn).toBeTruthy()
    expect(lagtInn.rolle).toBeUndefined()
    // Den første forekomsten la Alma inn selv, med serien.
    expect((await opphav('vanligB', alma, start)).lagt_inn).toMatchObject({ slag: 'egen', medarbeider: alma })
  })

  it('viser en status lagt inn uten innlogget bruker (en migrasjon eller en jobb) som systemets', async () => {
    const alma = id('Alma Berg')
    const dag = arbeidsdag(10)
    await p.somServer((tx) =>
      tx.query(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
         select $1, $2, $3, $4, max(versjon) from personal.oppsett where fagmiljo_id = $1`,
        [p.S, alma, dag, S_ID.homeOffice],
      ),
    )
    const o = await opphav('vanligB', alma, dag)
    expect(o.lagt_inn).toMatchObject({ slag: 'system' })
    expect(o.lagt_inn!.navn).toBeUndefined()
  })
})
