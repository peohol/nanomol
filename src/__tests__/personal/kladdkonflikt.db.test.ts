/**
 * En status som kommer etter at en vakt er lagt i kladden for hånd (#1108, del av #1072;
 * docs/personal.md K-KLA-2/3, §6.3–§6.5, docs/personal-database.md «Kladden med flere
 * statuser samme dag»): et svar på vaktvalget som ikke godtar vakten, og en hvilken som
 * helst status ved siden av Referent, gir konflikt når kladden ikke har sett den, og
 * kladden kan ikke publiseres. En vakt planleggeren selv legger ved siden av et «Nei»,
 * står. Databasen (`personal.i_konflikt`) og appen (`kladdTilstand`, `publiseringsplan`)
 * vurderer hver tilstand likt. Kladden bygges for hånd (`personal_endre_kladd`), så
 * fordelingen ikke berøres. Sandkasse med pilotens oppsett; bare syntetiske medarbeidere.
 */
import { withMultipleStatuses, withReferentTask } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { antallUdekket, kladdTilstand, medRevisjon, publiserbar, publiseringsplan } from '@delt/personal/kladd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, tilstand, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let torsdag: string
let fredag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'

interface Kladdcellejson {
  medarbeider: string
  dato: string
  revisjon: number
  konflikt: boolean
  sett: string[]
  ny: { status: string } | null
}
interface Kladdjson {
  kladd: { revisjon: number; celler: Kladdcellejson[] } | null
}

const svar = async (person: Person, sql: string, parametre: unknown[]) => {
  const f = await p.feil(person, sql, parametre)
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const kladd = () => p.kall<Kladdjson>('adminB', KLADD, [p.S])
const celle = async (navn: string, dato: string) => (await kladd()).kladd?.celler.find((c) => c.medarbeider === id(navn) && c.dato === dato)
const dagen = async (navn: string, dato: string) => (await kalender(p, 'arkitektB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
const statuser = async (navn: string, dato: string) => (await dagen(navn, dato)).map((o) => o.status).sort()

/** Legger en vakt eller oppgave i kladden for hånd, ved siden av det dagen har (ingenting erstattes). */
async function kladdevakt(navn: string, dato: string, status: string): Promise<string> {
  const c = await celle(navn, dato)
  return svar('adminB', ENDRE_KLADD, [p.S, JSON.stringify([{ medarbeider: id(navn), dato, revisjon: c?.revisjon ?? null, erstatter: [], status }])])
}
/** En ny status i kalenderen: `vanligB` er kollegaen selv (Alma Berg), `adminB` vaktplanansvarlig. */
const ny = (person: Person, navn: string, dato: string, status: string) =>
  svar(person, ENDRE, [p.S, JSON.stringify([{ medarbeider: id(navn), dato, oppforing: null, revisjon: null, status }])])
/** Endrer statusen på en registrering som står (et nytt svar på vaktvalget). */
const bytt = (person: Person, o: Oppforing, status: string) =>
  svar(person, ENDRE, [p.S, JSON.stringify([{ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status }])])

/**
 * Konflikten slik databasen og appen ser den, og publiseringen: appens plan
 * (`publiseringsplan` med revisjonene, som i `Kladdlag.tsx`) og databasens svar.
 */
async function vurder(navn: string, dato: string, { publiser = false } = {}) {
  const k = await kladd()
  const lest = lesKladdsvar(k)
  const g = await grunnlag(p, 'adminB')
  const oppforinger = (await kalender(p, 'adminB', dato, dato)).oppforinger
  const revisjoner = new Map(oppforinger.map((o) => [o.id, o.revisjon]))
  const op = tilstand(g, oppforinger)
  const gjeldende = medRevisjon((e) => revisjoner.get(e.id))
  const app = kladdTilstand(op, lest.kladd, iDag, gjeldende).konflikter.some((c) => c.personId === id(navn) && c.date === dato)
  const db = k.kladd?.celler.find((c) => c.medarbeider === id(navn) && c.dato === dato)?.konflikt
  if (!publiser || !lest.kladd || !k.kladd) return { db, app }
  const plan = publiseringsplan(op, lest.kladd, iDag, gjeldende)
  let publisering = await svar('adminB', PUBLISER, [p.S, k.kladd.revisjon, antallUdekket(plan)])
  if (publisering.startsWith('PT428')) {
    const f = await p.feil('adminB', PUBLISER, [p.S, k.kladd.revisjon, antallUdekket(plan)])
    publisering = await svar('adminB', PUBLISER, [p.S, k.kladd.revisjon, (JSON.parse(f!.detail!) as { udekket: number }).udekket])
  }
  return { db, app, publiserbar: publiserbar(plan), publisering: publisering.replace(/^(\S+) .*/, '$1') }
}

const KONFLIKT = { db: true, app: true, publiserbar: false, publisering: '22023' }
const GYLDIG = { db: false, app: false, publiserbar: true, publisering: 'lagret' }

beforeAll(async () => {
  p = await byggPersonaldatabase()
  for (const f of ['personal', 'personal-aktiviteter']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [f, p.S]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Kladdkonflikt')`, [f, p.S])
  }
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withMultipleStatuses(withReferentTask(structuredClone(PILOT))) as unknown as Record<string, unknown>)
  // Alle de syntetiske medarbeiderne er kvalifisert for Referent (§6.4), som etter pilotmigrasjonen.
  await p.somServer((tx) =>
    tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) select m.id, 'referent', '2000-01-01' from personal.medarbeidere m where m.fagmiljo_id = $1`, [p.S]),
  )
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)
  const ukedag = (n: number) => {
    let d = addDays(iDag, 14)
    while (weekdayIndex(d) !== n || helligdag(d)) d = addDays(d, 1)
    return d
  }
  torsdag = ukedag(3)
  fredag = ukedag(4)
}, 240_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
    await tx.query('delete from personal.aktivitetsbortvalg where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.aktivitetsserier where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

describe('et svar på vaktvalget etter en håndlagt kladdevakt (K-KLA-2, §6.3)', () => {
  it('kontroll: Ferie etter kladdevakten gir konflikt, som før', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', fredag, 'ferie')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
  })

  it('Møte med standardsvaret «Nei»: vakten er i konflikt og publiseres ikke', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    // Kollegaen ser ikke kladden.
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
    expect(await statuser('Alma Berg', fredag)).toEqual(['mote'])
  })

  it('«Bare vakt 2» gir konflikt for Vakt 1, ikke for Vakt 2', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote-vakt2')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag)).toEqual({ db: true, app: true })
    expect(await kladdevakt('Alma Berg', torsdag, 'vakt2')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', torsdag, 'mote-vakt2')).toBe('lagret')
    expect(await vurder('Alma Berg', torsdag)).toEqual({ db: false, app: false })
  })

  it('Møte (Ja) gir ikke konflikt, og vakten publiseres ved siden av møtet', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote-vakt')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(GYLDIG)
    expect(await statuser('Alma Berg', fredag)).toEqual(['mote-vakt', 'vakt1'])
  })

  it('svaret endres fra «Ja» til «Nei» etter at vakten er lagt: konflikt', async () => {
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote-vakt')).toBe('lagret')
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag)).toEqual({ db: false, app: false })
    expect(await bytt('vanligB', (await dagen('Alma Berg', fredag))[0]!, 'mote')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
  })
})

describe('et møte fra en felles aktivitet er ikke medarbeiderens svar (§6.5)', () => {
  const fagmote = async () => {
    const aktivitet = { kategori: 'mote', tittel: 'Fagmøte', beskrivelse: null, start: fredag, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'personer', personer: [id('Alma Berg')], status: 'mote' } }
    expect(await svar('arkitektB', 'select public.personal_opprett_aktivitet($1, $2)', [p.S, JSON.stringify(aktivitet)])).toBe('lagret')
    expect(await statuser('Alma Berg', fredag)).toHaveLength(1)
  }
  /** Medarbeideren svarer selv på møtet fra aktiviteten: registreringen blir hens egen. */
  const egetSvar = async (endring: Record<string, unknown>) => {
    const o = (await dagen('Alma Berg', fredag)).find((x) => x.aktivitet)!
    return svar('vanligB', ENDRE, [p.S, JSON.stringify([{ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status: o.status, ...endring }])])
  }

  it('aktiviteten gir Møte etter kladdens Vakt 1: ingen konflikt, og vakten publiseres ved siden av møtet', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    await fagmote()
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(GYLDIG)
    // Møtet fra aktiviteten får svaret som godtar vakten når den er publisert (#1106).
    expect(await statuser('Alma Berg', fredag)).toEqual(['mote-vakt', 'vakt1'])
  })

  it('medarbeideren svarer «Ja» på møtet fra aktiviteten etter kladdens Vakt 1: svaret godtar vakten, ingen konflikt (#1106)', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    await fagmote()
    expect(await egetSvar({ status: 'mote-vakt' })).toBe('lagret')
    // Registreringen er nå medarbeiderens egen (en overstyring), og den står når vakten publiseres.
    expect((await dagen('Alma Berg', fredag)).map((o) => [o.status, !!o.aktivitet, !!o.overstyrer])).toEqual([['mote-vakt', false, true]])
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(GYLDIG)
    expect(await statuser('Alma Berg', fredag)).toEqual(['mote-vakt', 'vakt1'])
  })

  it('medarbeideren svarer «Bare vakt 2» på møtet fra aktiviteten etter kladdens Vakt 1: konflikt', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    await fagmote()
    expect(await egetSvar({ status: 'mote-vakt2' })).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
  })

  it('Vakt 1 lagt ved siden av møtet fra aktiviteten har ikke sett et svar: medarbeiderens eget «Nei» etterpå gir konflikt', async () => {
    await fagmote()
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect((await celle('Alma Berg', fredag))?.sett).toEqual([])
    expect(await vurder('Alma Berg', fredag)).toEqual({ db: false, app: false })
    expect(await egetSvar({ merknad: 'Kan ikke gå fra' })).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
  })

  it('aktiviteten gir Møte etter kladdens Referent: konflikt (§6.4)', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'referent')).toBe('lagret')
    await fagmote()
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(KONFLIKT)
  })
})

describe('en vakt planleggeren selv legger ved siden av et svar hen ser (§6.5)', () => {
  it('Vakt 1 ved siden av et Møte («Nei») som står: ingen konflikt, og begge publiseres', async () => {
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote')).toBe('lagret')
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect((await celle('Alma Berg', fredag))?.sett).toEqual(['mote'])
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(GYLDIG)
    expect(await statuser('Alma Berg', fredag)).toEqual(['mote', 'vakt1'])
  })

  it('en konflikt er løst når planleggeren lagrer kladdevakten på nytt', async () => {
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag)).toEqual({ db: true, app: true })
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag, { publiser: true })).toEqual(GYLDIG)
  })

  it('et nytt Møte («Nei») ved siden av det planleggeren så, er ikke en ny status for vakten', async () => {
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote')).toBe('lagret')
    expect(await kladdevakt('Alma Berg', fredag, 'vakt1')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', fredag, 'mote')).toBe('lagret')
    expect(await vurder('Alma Berg', fredag)).toEqual({ db: false, app: false })
  })
})

describe('Referent i kladden (§6.4)', () => {
  it('et møte etter at Referent er lagt, gir konflikt uansett svar, og oppgaven publiseres ikke', async () => {
    expect(await kladdevakt('Alma Berg', torsdag, 'referent')).toBe('lagret')
    expect(await ny('vanligB', 'Alma Berg', torsdag, 'mote-vakt')).toBe('lagret')
    expect(await vurder('Alma Berg', torsdag, { publiser: true })).toEqual(KONFLIKT)
    expect(await statuser('Alma Berg', torsdag)).toEqual(['mote-vakt'])
  })

  it('Referent ved siden av et møte planleggeren ser, står, også når svaret på vaktvalget endres', async () => {
    expect(await ny('vanligB', 'Alma Berg', torsdag, 'mote')).toBe('lagret')
    expect(await kladdevakt('Alma Berg', torsdag, 'referent')).toBe('lagret')
    expect(await vurder('Alma Berg', torsdag)).toEqual({ db: false, app: false })
    // Svaret gjelder bare vaktene: for Referent er det samme status.
    expect(await bytt('vanligB', (await dagen('Alma Berg', torsdag))[0]!, 'mote-vakt')).toBe('lagret')
    expect(await vurder('Alma Berg', torsdag, { publiser: true })).toEqual(GYLDIG)
    expect(await statuser('Alma Berg', torsdag)).toEqual(['mote-vakt', 'referent'])
  })

  it('et møte planleggeren selv legger ved siden av Referent i kladden, har kladden sett', async () => {
    expect(await kladdevakt('Alma Berg', torsdag, 'referent')).toBe('lagret')
    const for_ = (await kladd()).kladd!.revisjon
    expect(await ny('adminB', 'Alma Berg', torsdag, 'mote')).toBe('lagret')
    const etter = await kladd()
    expect(etter.kladd!.celler.map((c) => [c.ny?.status, c.sett, c.konflikt])).toEqual([['referent', ['mote'], false]])
    // Kladden har ny revisjon, så de som har den åpen, henter den på nytt.
    expect(etter.kladd!.revisjon).toBeGreaterThan(for_)
    expect(await vurder('Alma Berg', torsdag, { publiser: true })).toEqual(GYLDIG)
  })
})

describe('medarbeideren mister kvalifikasjonen etter at vakten er lagt i kladden (A2V-05)', () => {
  it('appen viser kandidaten som ugyldig før publisering, og databasen publiserer ikke vakten', async () => {
    expect(await kladdevakt('Tobias Lunde', fredag, 'vakt1')).toBe('lagret')
    // Grunnlaget har revisjonen til medarbeideren (typen i `database.ts` nevner den ikke).
    const kvalifiser = async (statuser: string[]) => {
      const m = (await grunnlag(p, 'arkitektB')).medarbeidere.find((x) => x.navn === 'Tobias Lunde')! as { id: string; revisjon?: number }
      return svar('arkitektB', 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [p.S, m.id, JSON.stringify(statuser), m.revisjon])
    }
    expect(await kvalifiser(['referent'])).toBe('lagret')
    try {
      // Ingen konflikt med kalenderen (cellen kan legges over), men kandidaten er ugyldig: planen er sperret.
      expect(await vurder('Tobias Lunde', fredag, { publiser: true })).toEqual({ db: false, app: false, publiserbar: false, publisering: '22023' })
      expect(await statuser('Tobias Lunde', fredag)).toEqual([])
    } finally {
      expect(await kvalifiser(['referent', 'vakt1'])).toBe('lagret')
    }
  })
})
