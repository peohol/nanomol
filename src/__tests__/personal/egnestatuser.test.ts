/**
 * Medarbeidernes egne statuser på serveren (P3, #631, docs/personal-database.md,
 * «Egne statuser»): B15, B15b, B16 og K-TIL-6, A-NY-17 og A-NY-18, angre som en
 * ny validert endring (A-NY-12, K-DAT-4), og pariteten med `own.ts`.
 *
 * I Sandkasse (S, funksjonen på) er arkitektB lokal administrator og adminB
 * vaktplanansvarlig. vanligB er kollega og er, med «Vis som», den syntetiske
 * medarbeideren Alma Berg; systemarkitekt er kollega uten medarbeider. I det
 * syntetiske fagmiljøet R, som ikke er testmiljø og har en syntetisk
 * godkjenning, er medlemmene medarbeiderne: kollegaR er sin egen medarbeider.
 * Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withReferentTask } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { OWN_BLOCK, ownChangeBlocker, ownTaskBlock } from '@delt/personal/own'
import type { CalendarEntry, RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gjorTilSystemarkitekt, opprettMedlem, type Person } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, settPublisertTil, grunnlag, kalender, nyOppsettversjon, syntetiskFagmiljo, tilstand, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let R: string
const konto = { adminR: '', planR: '', kollegaR: '', annenR: '', arkitektC: '' }
let iDag: string
let iDagR: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const ENDRE = 'select public.personal_endre_kalender($1, $2)'

interface Endring {
  medarbeider: string
  dato: string
  revisjon: number | null
  status: string | null
  merknad?: string
}

const endre = (person: Person | string, endringer: Endring[], fagmiljo = p.S) =>
  p.kall<{ oppforinger: { medarbeider: string; dato: string; oppforing: Oppforing | null }[] }>(person, ENDRE, [fagmiljo, JSON.stringify(endringer)])
/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: Person | string, endringer: Endring[], fagmiljo = p.S): Promise<string> {
  const f = await p.feil(person, ENDRE, [fagmiljo, JSON.stringify(endringer)])
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const avvist = (melding: string) => `42501 ${melding}`
const utenInnhold = ({ note: _n, time: _t, ...e }: CalendarEntry): CalendarEntry => e

/** Cellen slik den lokale administratoren ser den (med fritaket), eller undefined. */
async function celle(medarbeider: string, dato: string, fagmiljo = p.S, admin: Person | string = 'arkitektB'): Promise<Oppforing | undefined> {
  return (await kalender(p, admin, dato, dato, fagmiljo)).oppforinger.find((o) => o.medarbeider === medarbeider)
}
/** Endringen av cellen fra revisjonen den har nå. */
async function endring(
  medarbeider: string,
  dato: string,
  status: string | null,
  ekstra: Partial<Endring> = {},
  fagmiljo = p.S,
  admin: Person | string = 'arkitektB',
): Promise<Endring> {
  return { medarbeider, dato, revisjon: (await celle(medarbeider, dato, fagmiljo, admin))?.revisjon ?? null, status, ...ekstra }
}
/** Setter cellen som vaktplanansvarlig. */
const planlegg = async (navn: string, dato: string, status: string | null, ekstra: Partial<Endring> = {}) =>
  endre('adminB', [await endring(id(navn), dato, status, ekstra)])

/** En arbeidsdag minst `n` dager frem, som ingen annen prøve i fila bruker (se {@link dagfordeler}). */
const arbeidsdag = dagfordeler(() => iDag)

// Dagene testene bruker: en med egen vakt, en med en låst egen status og en med fritak.
let vaktdag: string
let laastdag: string
let fritaksdag: string

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  // vanligB prøver kalenderen som Alma Berg (K-SKJ-7); rollen er fortsatt kollega.
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])

  // R: medlemmene er medarbeiderne (P2c), med en syntetisk godkjenning.
  const r = await syntetiskFagmiljo(p, {
    nokkel: 'test-reelt-r',
    navn: 'Fagmiljø R',
    administrator: 'adminR',
    medlemmer: { adminR: 'Ada', planR: 'Pia', kollegaR: 'Kari', annenR: 'Ola' },
    planleggere: ['planR'],
  })
  R = r.id
  Object.assign(konto, r.konto)
  iDagR = (await grunnlag(p, konto.adminR, R)).i_dag
  for (const m of (await grunnlag(p, konto.adminR, R)).medarbeidere) ider.set(m.navn, m.id)

  // En systemarkitekt som ikke er medlem av Sandkasse.
  konto.arkitektC = await opprettBruker(p.db, { brukernavn: 'test.arkitektc', fornavn: 'Cato', etternavn: 'Testesen', rolle: 'user' })
  await gjorTilSystemarkitekt(p.db, konto.arkitektC)
  await opprettMedlem(p.db, konto.arkitektC, p.galleri.fagmiljo.A, { primaer: true })

  vaktdag = arbeidsdag(7)
  laastdag = addDays(vaktdag, 1)
  fritaksdag = addDays(vaktdag, 2)
  await planlegg('Alma Berg', vaktdag, S_ID.duty1)
  await planlegg('Maja Holte', vaktdag, S_ID.duty2)
  await planlegg('Alma Berg', laastdag, S_ID.vacation, { merknad: 'Hytta' })
  await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [id('Alma Berg'), laastdag]))
  await planlegg('Alma Berg', fritaksdag, S_ID.away)
  const borte = (await celle(id('Alma Berg'), fritaksdag))!
  await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [
    p.S,
    id('Alma Berg'),
    fritaksdag,
    borte.revisjon,
    borte.fritak_revisjon,
  ])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('egne statuser for kollegaen (A-NY-17, B16, K-TIL-6)', () => {
  it('lar kollegaen legge inn, endre og fjerne egne statuser fra i dag og fremover, også Ferie med vaktfritak', async () => {
    const alma = id('Alma Berg')
    const imorgen = addDays(iDag, 1)
    expect(await svar('vanligB', [await endring(alma, iDag, S_ID.vacation), await endring(alma, imorgen, S_ID.homeOffice)])).toBe('lagret')
    expect((await celle(alma, iDag))!.status).toBe(S_ID.vacation)
    // Ny merknad på den samme registreringen, så en annen status, så fjernet.
    expect(await svar('vanligB', [await endring(alma, imorgen, S_ID.homeOffice, { merknad: 'Skriver rapport' })])).toBe('lagret')
    expect((await celle(alma, imorgen))!.merknad).toBe('Skriver rapport')
    expect(await svar('vanligB', [await endring(alma, imorgen, S_ID.wishOff)])).toBe('lagret')
    // Referent har ikke bemanningsbehov og fordeles ikke, så kollegaen kan ta den (B16).
    const dag = arbeidsdag(20)
    expect(await svar('vanligB', [await endring(alma, dag, S_ID.referent)])).toBe('lagret')
    for (const d of [iDag, imorgen, dag]) expect(await svar('vanligB', [await endring(alma, d, null)])).toBe('lagret')
    expect(await celle(alma, iDag)).toBeUndefined()
  })

  it('gjelder også i et fagmiljø der medlemmene er medarbeiderne: kollegaen er sin egen medarbeider', async () => {
    const kari = id('Kari Testesen')
    const ola = id('Ola Testesen')
    const e = (m: string, status: string | null) => endring(m, iDagR, status, {}, R, konto.adminR)
    expect(await svar(konto.kollegaR, [await e(kari, S_ID.vacation)], R)).toBe('lagret')
    expect(await svar(konto.kollegaR, [await e(ola, S_ID.vacation)], R)).toBe(avvist(OWN_BLOCK.other))
    expect(await svar(konto.kollegaR, [await e(kari, S_ID.duty1)], R)).toBe(avvist(OWN_BLOCK.allocated))
    // Vaktplanansvarlig kan sette andres statuser som før.
    expect(await svar(konto.planR, [await e(ola, S_ID.homeOffice)], R)).toBe('lagret')
    expect(await svar(konto.kollegaR, [await e(kari, null)], R)).toBe('lagret')
    // Kollegaen i R er ikke med i Sandkasse, og når ikke medarbeiderne i R gjennom Sandkasse.
    expect(await svar(konto.kollegaR, [await endring(id('Alma Berg'), arbeidsdag(30), S_ID.vacation)])).toMatch(/^P0002 /)
    expect(await svar('vanligB', [{ medarbeider: kari, dato: arbeidsdag(30), revisjon: null, status: S_ID.vacation }])).toBe('22023 Ukjent medarbeider.')
  })

  it('avviser andres celler, tidligere dager, vakter, dager med egen vakt og låsen, med meldingene fra own.ts (B15, B15b, A-NY-18)', async () => {
    const alma = id('Alma Berg')
    const igaar = addDays(iDag, -1)
    const tilfeller: [string, Endring[], string][] = [
      ['en annens celle', [await endring(id('Tobias Lunde'), arbeidsdag(21), S_ID.vacation)], OWN_BLOCK.other],
      ['en annens vakt', [await endring(id('Maja Holte'), vaktdag, null)], OWN_BLOCK.other],
      ['i går', [await endring(alma, igaar, S_ID.vacation)], OWN_BLOCK.past],
      ['en vakt til seg selv', [await endring(alma, arbeidsdag(21), S_ID.duty1)], OWN_BLOCK.allocated],
      ['vakt 2 til seg selv', [await endring(alma, arbeidsdag(21), S_ID.duty2)], OWN_BLOCK.allocated],
      ['ferie på dagen med egen vakt', [await endring(alma, vaktdag, S_ID.vacation)], OWN_BLOCK.duty],
      ['fjerne egen vakt', [await endring(alma, vaktdag, null)], OWN_BLOCK.duty],
      ['bytte egen vakt', [await endring(alma, vaktdag, S_ID.duty2)], OWN_BLOCK.duty],
      ['ny merknad på en låst egen status', [await endring(alma, laastdag, S_ID.vacation, { merknad: 'Annen hytte' })], OWN_BLOCK.planner],
      // Flervalg: én sperret celle stopper hele endringen.
      [
        'flervalg med en annens celle',
        [await endring(alma, arbeidsdag(22), S_ID.vacation), await endring(id('Tobias Lunde'), arbeidsdag(22), S_ID.vacation)],
        OWN_BLOCK.other,
      ],
    ]
    for (const [hva, endringer, melding] of tilfeller) {
      const for_ = await Promise.all(endringer.map((x) => celle(x.medarbeider, x.dato)))
      expect(await svar('vanligB', endringer), hva).toBe(avvist(melding))
      expect(await Promise.all(endringer.map((x) => celle(x.medarbeider, x.dato))), hva).toEqual(for_)
    }
  })

  it('avviser alt for en kollega uten medarbeider, og for den som ikke har kalenderen (K-TIL-3)', async () => {
    const e = await endring(id('Alma Berg'), arbeidsdag(23), S_ID.vacation)
    // Systemarkitekt som er vanlig medlem uten lokal rolle: kollega, og ikke medarbeider i Sandkasse.
    expect((await grunnlag(p, 'systemarkitekt')).rolle).toBe('reader')
    expect(await svar('systemarkitekt', [e])).toBe(avvist(OWN_BLOCK.other))
    for (const person of ['vanligA', 'adminA', 'dobbeltAB', konto.arkitektC] as const) expect(await svar(person, [e]), person).toMatch(/^P0002 /)
    for (const person of ['utenMedlemskap', 'tidligereAdmin'] as const) expect(await svar(person, [e]), person).toMatch(/^42501 /)
  })

  it('lar kollegaen endre en egen status med fritak uten å røpe det, og beholder fritaket (K-TIL-4)', async () => {
    const alma = id('Alma Berg')
    const uten = arbeidsdag(24)
    await planlegg('Alma Berg', uten, S_ID.away)
    const svarene = [] as unknown[]
    for (const dag of [fritaksdag, uten]) {
      const lest = (await kalender(p, 'vanligB', dag, dag)).oppforinger.find((o) => o.medarbeider === alma)!
      expect(lest).not.toHaveProperty('fritak')
      const s = await endre('vanligB', [{ medarbeider: alma, dato: dag, revisjon: lest.revisjon, status: S_ID.away, merknad: 'Kurs' }])
      const o = s.oppforinger[0]!.oppforing!
      svarene.push(Object.keys(o).sort())
    }
    expect(svarene[0]).toEqual(svarene[1])
    expect((await celle(alma, fritaksdag))!.fritak).toBe(true)
  })

  it('lar vaktplanansvarlige og lokal administrator endre alt som før, også andres statuser, vakter og tidligere dager', async () => {
    const dag = arbeidsdag(25)
    for (const person of ['adminB', 'arkitektB'] as const) {
      expect(await svar(person, [await endring(id('Tobias Lunde'), dag, S_ID.vacation)]), person).toBe('lagret')
      expect(await svar(person, [await endring(id('Tobias Lunde'), dag, null)]), person).toBe('lagret')
      expect(await svar(person, [await endring(id('Sanna Myhre'), addDays(iDag, -2), S_ID.homeOffice)]), person).toBe('lagret')
      expect(await svar(person, [await endring(id('Sanna Myhre'), addDays(iDag, -2), null)]), person).toBe('lagret')
    }
    expect(await svar('adminB', [await endring(id('Alma Berg'), laastdag, S_ID.vacation, { merknad: 'Ny hytte' })])).toBe('lagret')
  })
})

/** Hver celle, status og dag kollegaen prøver, gir den samme sperren i databasen som `ownChangeBlocker`. */
async function prøvParitet(ekstra: string[] = []) {
  const alma = id('Alma Berg')
  const dager = [addDays(iDag, -3), addDays(iDag, -1), iDag, addDays(iDag, 1), vaktdag, laastdag, fritaksdag, arbeidsdag(26), ...ekstra]
  const fra = dager.reduce((a, b) => (a < b ? a : b))
  const til = dager.reduce((a, b) => (a > b ? a : b))
  // Kollegaens egen visning: uten fritaket, som klienten har den.
  const for_ = tilstand(await grunnlag(p, 'vanligB'), (await kalender(p, 'vanligB', fra, til)).oppforinger)
  const lest = new Map((await kalender(p, 'vanligB', fra, til)).oppforinger.map((o) => [`${o.medarbeider}|${o.dato}`, o]))
  const statuser = [null, S_ID.vacation, S_ID.away, S_ID.homeOffice, S_ID.referent, S_ID.training, S_ID.duty1, S_ID.duty2, 'samme']
  let prøvd = 0
  for (const navn of ['Alma Berg', 'Maja Holte']) {
    for (const dato of dager) {
      const x = lest.get(`${id(navn)}|${dato}`)
      for (const valg of statuser) {
        if (valg === 'samme' && !x) continue
        const status = valg === 'samme' ? x!.status : valg
        const merknad = valg === 'samme' ? 'Endret merknad' : undefined
        const gammel = for_.entries.find((e) => e.personId === id(navn) && e.date === dato)
        // Endringen er hele cellen: uten merknad og tid er de tomme etterpå. Samme status er samme registrering.
        const ny: CalendarEntry | undefined =
          status === null
            ? undefined
            : status === gammel?.statusId
              ? { ...utenInnhold(gammel), ...(merknad ? { note: merknad } : {}) }
              : { id: 'ny', personId: id(navn), date: dato, statusId: status, ruleVersion: 1 }
        const etter = { ...for_, entries: [...for_.entries.filter((e) => e !== gammel), ...(ny ? [ny] : [])] }
        const forventet = ownChangeBlocker(for_, etter, alma, iDag)
        const r = await p.prov('vanligB', ENDRE, [
          p.S,
          JSON.stringify([{ medarbeider: id(navn), dato, revisjon: x?.revisjon ?? null, status, ...(merknad ? { merknad } : {}) }]),
        ])
        const fikk = 'feil' in r ? `${r.feil.code} ${r.feil.message}` : 'lagret'
        const hva = `${navn} ${dato} ${valg}`
        if (forventet) expect(fikk, hva).toBe(avvist(forventet))
        // Sperren slipper endringen gjennom; kalenderreglene kan fortsatt avvise den (22023).
        else expect(fikk, hva).toMatch(/^(lagret|22023 )/)
        prøvd++
      }
    }
  }
  expect(prøvd).toBeGreaterThan(100)
  // Sandkasse ble ikke endret av prøvene.
  expect((await kalender(p, 'vanligB', fra, til)).oppforinger).toEqual([...lest.values()])
}

describe('pariteten med own.ts (K-TIL-6)', () => {
  it('gir den samme sperren som ownChangeBlocker for hver celle, status og dag kollegaen prøver', () => prøvParitet())
})

// Oppsettet i Sandkasse får referentordningen (#1026) og beholder den. Før prøvene som flytter «i dag» i fagmiljøet.
describe('Referent som lettere oppgave (A-REF-11)', () => {
  it('sperren nevner statusen i stedet for «vakt», likt i databasen og i own.ts', async () => {
    await nyOppsettversjon(p, (r) => withReferentTask(r as unknown as RuleSet) as unknown as Record<string, unknown>)
    await p.somServer((tx) =>
      tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, 'referent', personal.i_dag($2))`, [id('Alma Berg'), p.S]),
    )
    let n = 29
    let referentdag = arbeidsdag(n)
    while (weekdayIndex(referentdag) !== 3) referentdag = arbeidsdag(++n)
    expect(await planlegg('Alma Berg', referentdag, S_ID.referent)).toBeTruthy()
    const for_ = tilstand(await grunnlag(p, 'vanligB'), (await kalender(p, 'vanligB', referentdag, referentdag)).oppforinger)
    const blokker = ownChangeBlocker(for_, { ...for_, entries: [] }, id('Alma Berg'), iDag)
    expect(blokker).toBe(ownTaskBlock.duty('Referent'))
    expect(blokker).toBe('Du er satt opp som referent denne dagen. Endringer går via vaktplanansvarlig.')
    expect(await svar('vanligB', [await endring(id('Alma Berg'), arbeidsdag(28), S_ID.referent)])).toBe(avvist('Referent fordeles av vaktplanansvarlig.'))
    await prøvParitet([referentdag])
  })
})

describe('angre er en ny validert endring (A-NY-12, K-DAT-4)', () => {
  it('angrer en egen endring som en ny endring, men ikke mot en celle som er endret siden', async () => {
    const alma = id('Alma Berg')
    const dag = arbeidsdag(27)
    const lagret = (await endre('vanligB', [await endring(alma, dag, S_ID.vacation)])).oppforinger[0]!.oppforing!
    // Angre: cellen tilbake til tom, med revisjonen endringen ga.
    expect(await svar('vanligB', [{ medarbeider: alma, dato: dag, revisjon: lagret.revisjon, status: null }])).toBe('lagret')
    // En gang til, og så endrer vaktplanansvarlig cellen før kollegaen angrer.
    const igjen = (await endre('vanligB', [await endring(alma, dag, S_ID.vacation)])).oppforinger[0]!.oppforing!
    await planlegg('Alma Berg', dag, S_ID.vacation, { merknad: 'Avtalt' })
    expect(await svar('vanligB', [{ medarbeider: alma, dato: dag, revisjon: igjen.revisjon, status: null }])).toMatch(/^PT409 /)
    expect((await celle(alma, dag))!.merknad).toBe('Avtalt')
  })

  it('lar ikke kollegaen endre i går med en «angre», heller ikke en status vaktplanansvarlig satte', async () => {
    const igaar = addDays(iDag, -1)
    await p.somServer((tx) =>
      tx.query(`insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, 'hjemmekontor', 1)`, [
        p.S,
        id('Alma Berg'),
        igaar,
      ]),
    )
    expect(await svar('vanligB', [await endring(id('Alma Berg'), igaar, null)])).toBe(avvist(OWN_BLOCK.past))
    expect(await svar('vanligB', [await endring(id('Alma Berg'), igaar, S_ID.vacation)])).toBe(avvist(OWN_BLOCK.past))
    expect((await celle(id('Alma Berg'), igaar))!.status).toBe(S_ID.homeOffice)
  })

  it('lar ikke en egen endring fra i dag angres etter midnatt i fagmiljøet', async () => {
    // «I dag» er dagen i fagmiljøets tidssone (personal.i_dag). Tidssonen flyttes
    // fra UTC−11 til UTC+14, 25 timer frem: dagen kollegaen endret, er da tidligere.
    const tidssone = (sone: string) =>
      p.somServer((tx) =>
        tx.query(
          `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
           select o.fagmiljo_id, o.versjon + 1, o.gjelder_fra, $2, o.arbeidsaar_start, o.skjul_helg, o.regler
           from personal.oppsett o where o.fagmiljo_id = $1 order by o.versjon desc limit 1`,
          [p.S, sone],
        ),
      )
    await tidssone('Pacific/Pago_Pago')
    const dag = (await grunnlag(p, 'vanligB')).i_dag
    const lagret = (await endre('vanligB', [await endring(id('Alma Berg'), dag, S_ID.vacation)])).oppforinger[0]!.oppforing!
    await tidssone('Pacific/Kiritimati')
    expect((await grunnlag(p, 'vanligB')).i_dag > dag).toBe(true)
    expect(await svar('vanligB', [{ medarbeider: id('Alma Berg'), dato: dag, revisjon: lagret.revisjon, status: null }])).toBe(avvist(OWN_BLOCK.past))
    // Vaktplanansvarlig retter tidligere dager (B15b).
    expect(await svar('adminB', [{ medarbeider: id('Alma Berg'), dato: dag, revisjon: lagret.revisjon, status: null }])).toBe('lagret')
  })
})
