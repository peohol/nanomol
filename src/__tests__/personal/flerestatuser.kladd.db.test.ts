/**
 * Flere statuser per medarbeider per dag, etappe C (#1028, docs/personal-database.md
 * «Kladden»): kladdceller som erstatter noen av dagens registreringer og lar de andre
 * stå, konflikt når det som står ikke kan kombineres, publisering og tilbaketrekking
 * av slike celler, og celleformen fra eldre versjoner av appen. Sandkasse med
 * kombinasjonene for OUS Klinisk farmakologi. Bare syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { antallUdekket, medRevisjon, publiseringsplan } from '@delt/personal/kladd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import type { Person } from '../hjelp/persongalleri'
import { arbeidsdager } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, tilstand, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const V1 = S_ID.duty1
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
const TREKK = 'select public.personal_trekk_tilbake($1, $2)'
const MED_KLADD = 'select public.personal_endre_kalender_med_kladd($1, $2, $3, $4)'

interface Kladdcellejson {
  medarbeider: string
  dato: string
  revisjon: number
  konflikt: boolean
  erstatter: Oppforing | null
  erstatter_alle?: Oppforing[]
  ny: Record<string, unknown> | null
}
interface Kladdjson {
  publisertTil: string | null
  kladd: { revisjon: number; celler: Kladdcellejson[] } | null
  sistePublisering: { id: number } | null
}

const kladd = () => p.kall<Kladdjson>('adminB', KLADD, [p.S])
async function svar(person: Person, sql: string, parametre: unknown[]): Promise<string> {
  const f = await p.feil(person, sql, parametre)
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const kladdSvar = (...endringer: unknown[]) => svar('adminB', ENDRE_KLADD, [p.S, JSON.stringify(endringer)])

/** Registreringene medarbeideren har på dagen. */
const dagen = async (navn: string, dato: string) => (await kalender(p, 'arkitektB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
const statuser = async (navn: string, dato: string) => (await dagen(navn, dato)).map((o) => o.status).sort()
/** Legger registreringene til i den operative planen, hver for seg. */
const legg = (navn: string, dato: string, ...status: { status: string; merknad?: string }[]) => leggSom('adminB', navn, dato, ...status)
const leggSom = (person: Person, navn: string, dato: string, ...status: { status: string; merknad?: string }[]) =>
  p.kall(person, ENDRE, [p.S, JSON.stringify(status.map((s) => ({ medarbeider: id(navn), dato, oppforing: null, revisjon: null, ...s })))])

const kladdcelle = async (navn: string, dato: string) => (await kladd()).kladd?.celler.find((c) => c.medarbeider === id(navn) && c.dato === dato)
/** En kladdendring i registreringsformen: `ut` er registreringene som går ut, med revisjonene de har nå. */
async function kl(navn: string, dato: string, status: string | null, ut: (o: Oppforing) => boolean = () => false) {
  const erstatter = (await dagen(navn, dato)).filter(ut).map((o) => ({ oppforing: o.id, revisjon: o.revisjon }))
  return { medarbeider: id(navn), dato, revisjon: (await kladdcelle(navn, dato))?.revisjon ?? null, erstatter, status }
}

/** Publiserer kladden med de udekkede plassene domenet regner, slik appen gjør. */
async function publiser(): Promise<Kladdjson> {
  const k = await kladd()
  const svarIDomenet = lesKladdsvar(k)
  const g = await grunnlag(p, 'arkitektB')
  const oppforinger = (await kalender(p, 'arkitektB', svarIDomenet.kladd!.fra, svarIDomenet.kladd!.til)).oppforinger
  const revisjoner = new Map(oppforinger.map((o) => [o.id, o.revisjon]))
  const udekket = antallUdekket(publiseringsplan(tilstand(g, oppforinger), svarIDomenet.kladd!, iDag, medRevisjon((e) => revisjoner.get(e.id))))
  return p.kall<Kladdjson>('adminB', PUBLISER, [p.S, k.kladd!.revisjon, udekket])
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withCombinations(structuredClone(PILOT)) as unknown as Record<string, unknown>)
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  dag.push(...arbeidsdager(iDag, 7, 6))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

describe('kladden med flere statuser samme dag', () => {
  it('en vakt i kladden kommer i tillegg til møtene som godtar den, og publiseringen lar dem stå', async () => {
    const d = dag[0]!
    await legg('Maja Holte', d, { status: S_ID.meetingDuty, merknad: 'Rom 1' }, { status: S_ID.meetingDuty, merknad: 'Rom 2' })
    expect(await kladdSvar(await kl('Maja Holte', d, V1))).toBe('lagret')
    const c = (await kladdcelle('Maja Holte', d))!
    expect([c.erstatter, c.erstatter_alle, c.konflikt]).toEqual([null, undefined, false])

    const etter = await publiser()
    expect(etter.kladd).toBeNull()
    expect(await statuser('Maja Holte', d)).toEqual([V1, S_ID.meetingDuty, S_ID.meetingDuty].sort())
    // Møtene er de samme registreringene, uten merknad om vakten.
    expect((await dagen('Maja Holte', d)).filter((o) => o.status === S_ID.meetingDuty).map((o) => o.merknad).sort()).toEqual(['Rom 1', 'Rom 2'])

    // Tilbaketrekkingen tar bare vakten ut og legger den i kladden igjen.
    const tilbake = await p.kall<Kladdjson>('adminB', TREKK, [p.S, etter.sistePublisering!.id])
    expect(await statuser('Maja Holte', d)).toEqual([S_ID.meetingDuty, S_ID.meetingDuty])
    expect(tilbake.kladd!.celler.map((x) => [x.ny?.status, x.erstatter, x.konflikt])).toEqual([[V1, null, false]])
  })

  it('erstatter bare registreringene som går ut, også flere, og publiseringen fjerner bare dem', async () => {
    const d = dag[1]!
    await legg('Sanna Myhre', d, { status: S_ID.homeOffice }, { status: S_ID.research }, { status: S_ID.meetingDuty })
    expect(await kladdSvar(await kl('Sanna Myhre', d, V1, (o) => o.status !== S_ID.meetingDuty))).toBe('lagret')
    const c = (await kladdcelle('Sanna Myhre', d))!
    expect(c.erstatter_alle!.map((o) => o.status).sort()).toEqual([S_ID.homeOffice, S_ID.research].sort())
    // Eldre versjoner av appen ser den første.
    expect([S_ID.homeOffice, S_ID.research]).toContain(c.erstatter!.status)
    expect(c.konflikt).toBe(false)
    // Den operative planen er urørt til kladden publiseres.
    expect(await statuser('Sanna Myhre', d)).toEqual([S_ID.homeOffice, S_ID.meetingDuty, S_ID.research].sort())

    const etter = await publiser()
    expect(await statuser('Sanna Myhre', d)).toEqual([V1, S_ID.meetingDuty].sort())
    await p.kall<Kladdjson>('adminB', TREKK, [p.S, etter.sistePublisering!.id])
    expect(await statuser('Sanna Myhre', d)).toEqual([S_ID.homeOffice, S_ID.meetingDuty, S_ID.research].sort())
  })

  it('en kladdcelle som fjerner én av to registreringer, lar den andre stå', async () => {
    const d = dag[2]!
    await legg('Ida Strand', d, { status: S_ID.homeOffice }, { status: S_ID.research })
    expect(await kladdSvar(await kl('Ida Strand', d, null, (o) => o.status === S_ID.research))).toBe('lagret')
    await publiser()
    expect(await statuser('Ida Strand', d)).toEqual([S_ID.homeOffice])
  })

  it('avviser en kladdvakt ved siden av noe den ikke kan kombineres med, og celleformen på en dag med flere statuser', async () => {
    const d = dag[3]!
    await legg('Alma Berg', d, { status: S_ID.homeOffice }, { status: S_ID.meetingDuty })
    expect(await kladdSvar(await kl('Alma Berg', d, V1))).toMatch(/^22023 /)
    // Svaret på vaktvalget avgjør bare den automatiske fordelingen; planleggerne kan sette vakten selv, og møtet står.
    await legg('Sanna Myhre', d, { status: S_ID.meeting })
    expect(await kladdSvar(await kl('Sanna Myhre', d, S_ID.duty2))).toBe('lagret')
    // Celleformen fra en eldre versjon av appen kan ikke si hva som går ut.
    const hoved = (await dagen('Alma Berg', d))[0]!
    expect(await kladdSvar({ medarbeider: id('Alma Berg'), dato: d, revisjon: null, erstatter_revisjon: hoved.revisjon, status: V1 })).toMatch(/^PT409 Dagen har flere statuser/)
    // Registreringer som er endret siden de ble vist, gir PT409.
    const ut = await kl('Alma Berg', d, V1, (o) => o.status === S_ID.homeOffice)
    expect(await kladdSvar({ ...ut, erstatter: ut.erstatter.map((x) => ({ ...x, revisjon: x.revisjon + 1 })) })).toMatch(/^PT409 /)
    expect(await kladdSvar(ut)).toBe('lagret')
  })

  it('kladdcellen kommer i konflikt når medarbeideren selv legger til noe vakten ikke kan kombineres med', async () => {
    const d = dag[4]!
    await legg('Alma Berg', d, { status: S_ID.meetingDuty })
    expect(await kladdSvar(await kl('Alma Berg', d, V1))).toBe('lagret')
    expect((await kladdcelle('Alma Berg', d))!.konflikt).toBe(false)
    // Medarbeiderens egen endring tar ikke kladdcellen ut (som før); en administrators gjør det.
    await leggSom('vanligB', 'Alma Berg', d, { status: S_ID.homeOffice })
    expect((await kladdcelle('Alma Berg', d))!.konflikt).toBe(true)
  })

  it('en operativ endring tar bare ut kladdceller som ikke lenger kan legges over dagen', async () => {
    const d = dag[4]!
    await legg('Noor Aasen', d, { status: S_ID.meetingDuty })
    expect(await kladdSvar(await kl('Noor Aasen', d, V1))).toBe('lagret')
    // Et møte til, som godtar vakten, lar kladdvakten stå, også når appen ikke tar den med.
    await legg('Noor Aasen', d, { status: S_ID.meetingDuty, merknad: 'Rom 2' })
    expect((await kladdcelle('Noor Aasen', d))?.ny?.status).toBe(V1)
    const k = (await kladdcelle('Noor Aasen', d))!
    expect(await svar('adminB', MED_KLADD, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: d, oppforing: null, revisjon: null, status: S_ID.meetingDuty }]), '[]', '[]'])).toBe('lagret')
    expect((await kladdcelle('Noor Aasen', d))?.revisjon).toBe(k.revisjon)
    // Det vakten ikke kan kombineres med, kan ikke legges til uten å ta kladdvakten ut uttrykkelig.
    const kontor = JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: d, oppforing: null, revisjon: null, status: S_ID.homeOffice }])
    expect(await svar('adminB', MED_KLADD, [p.S, kontor, '[]', '[]'])).toMatch(/^PT409 /)
    expect((await kladdcelle('Noor Aasen', d))?.revisjon).toBe(k.revisjon)
    expect(await svar('adminB', MED_KLADD, [p.S, kontor, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: d, revisjon: k.revisjon }]), '[]'])).toBe('lagret')
    expect(await kladdcelle('Noor Aasen', d)).toBeUndefined()
    // Uten kladden i kallet tar en administrators endring den ut som før.
    const d2 = dag[3]!
    expect(await kladdSvar(await kl('Noor Aasen', d2, V1))).toBe('lagret')
    await legg('Noor Aasen', d2, { status: S_ID.homeOffice })
    expect(await kladdcelle('Noor Aasen', d2)).toBeUndefined()
  })

  it('en ny status overtar den erstattede registreringen: ett statusbytte i loggen, og tilbaketrekkingen bytter tilbake (kontrollen av #1031)', async () => {
    const d = dag[5]!
    await legg('Henrik Dahl', d, { status: S_ID.homeOffice, merknad: 'Skriver' }, { status: S_ID.meetingDuty })
    expect(await kladdSvar(await kl('Henrik Dahl', d, V1, (o) => o.status === S_ID.homeOffice))).toBe('lagret')
    const logg = async () =>
      (
        await p.db.query<{ foer: string | null; etter: string | null }>(
          `select foer ->> 'status' as foer, etter ->> 'status' as etter from personal.endringer where medarbeider_id = $1 and dato = $2 order by id`,
          [id('Henrik Dahl'), d],
        )
      ).rows
    const for_ = (await logg()).length
    const etter = await publiser()
    expect(await statuser('Henrik Dahl', d)).toEqual([V1, S_ID.meetingDuty].sort())
    expect((await logg()).slice(for_)).toEqual([{ foer: S_ID.homeOffice, etter: V1 }])

    const tilbake = (await logg()).length
    await p.kall<Kladdjson>('adminB', TREKK, [p.S, etter.sistePublisering!.id])
    expect(await statuser('Henrik Dahl', d)).toEqual([S_ID.homeOffice, S_ID.meetingDuty].sort())
    expect((await logg()).slice(tilbake)).toEqual([{ foer: V1, etter: S_ID.homeOffice }])
    expect((await dagen('Henrik Dahl', d)).find((o) => o.status === S_ID.homeOffice)?.merknad).toBe('Skriver')
  })

  it('en kladdcelle som bare fjernet en status, kommer tilbake i kladden etter tilbaketrekkingen (kontrollen av #1031)', async () => {
    const d = dag[5]!
    await legg('Ida Strand', d, { status: S_ID.homeOffice }, { status: S_ID.research })
    expect(await kladdSvar(await kl('Ida Strand', d, null, (o) => o.status === S_ID.research))).toBe('lagret')
    const etter = await publiser()
    expect(await statuser('Ida Strand', d)).toEqual([S_ID.homeOffice])
    const tilbake = await p.kall<Kladdjson>('adminB', TREKK, [p.S, etter.sistePublisering!.id])
    expect(await statuser('Ida Strand', d)).toEqual([S_ID.homeOffice, S_ID.research].sort())
    expect(tilbake.kladd!.celler.map((x) => [x.medarbeider, x.ny, x.erstatter?.status])).toEqual([[id('Ida Strand'), null, S_ID.research]])
  })

  it('en tom dag og en dag med én status bruker celleformen som før', async () => {
    const d = dag[5]!
    await legg('Maja Holte', d, { status: S_ID.homeOffice })
    const hoved = (await dagen('Maja Holte', d))[0]!
    expect(await kladdSvar({ medarbeider: id('Maja Holte'), dato: d, revisjon: null, erstatter_revisjon: hoved.revisjon, status: V1 })).toBe('lagret')
    expect((await kladdcelle('Maja Holte', d))!.erstatter?.id).toBe(hoved.id)
    expect(await kladdSvar({ medarbeider: id('Sanna Myhre'), dato: d, revisjon: null, erstatter_revisjon: null, status: S_ID.duty2 })).toBe('lagret')
    await publiser()
    expect(await statuser('Maja Holte', d)).toEqual([V1])
    expect(await statuser('Sanna Myhre', d)).toEqual([S_ID.duty2])
  })
})
