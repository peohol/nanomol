/**
 * Flere statuser per medarbeider per dag, etappe B (#1028, docs/personal-database.md
 * «Kommandoene»): `personal_endre_kalender` med registreringsformen (`oppforing`),
 * kombinasjonsreglene i lagringen, celleformen fra eldre versjoner av appen og
 * vaktvalget mot en vakt samme dag. Sandkasse med kombinasjonene for OUS Klinisk
 * farmakologi. Bare syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { byDisplayPriority } from '@delt/personal/kombinasjoner'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Person } from '../hjelp/persongalleri'
import { dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, settPublisertTil, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const dag = dagfordeler(() => iDag)

const ENDRE = 'select public.personal_endre_kalender($1, $2)'

/** En endring slik appen sender den: i registreringsformen med `oppforing`, ellers for hele dagen. */
interface Endring {
  medarbeider: string
  dato: string
  oppforing?: string | null
  revisjon: number | null
  status: string | null
  merknad?: string
  tid?: { start: number; end: number }
}
interface Svarcelle {
  medarbeider: string
  dato: string
  oppforing: Oppforing | null
  alle: Oppforing[]
}

const endre = (person: Person | string, endringer: Endring[]) => p.kall<{ oppforinger: Svarcelle[] }>(person, ENDRE, [p.S, JSON.stringify(endringer)])
/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: Person | string, endringer: Endring[]): Promise<string> {
  const f = await p.feil(person, ENDRE, [p.S, JSON.stringify(endringer)])
  return f ? `${f.code} ${f.message}` : 'lagret'
}
/** Registreringene medarbeideren har på dagen, i visningsrekkefølgen fra svaret. */
async function dagen(navn: string, dato: string): Promise<Oppforing[]> {
  return (await kalender(p, 'arkitektB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
}
const statuser = async (navn: string, dato: string) => (await dagen(navn, dato)).map((o) => o.status).sort()
const ny = (navn: string, dato: string, status: string, ekstra: Partial<Endring> = {}): Endring => ({ medarbeider: id(navn), dato, oppforing: null, revisjon: null, status, ...ekstra })
const endret = (o: Oppforing, status: string | null, ekstra: Partial<Endring> = {}): Endring => ({ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status, ...ekstra })

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withCombinations(structuredClone(PILOT)) as unknown as Record<string, unknown>)
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('registreringsformen', () => {
  it('legger til, endrer og fjerner hver registrering for seg (akseptkriterium 1)', async () => {
    const d = dag(5)
    await endre('adminB', [{ medarbeider: id('Maja Holte'), dato: d, revisjon: null, status: S_ID.homeOffice }])
    const lagt = await endre('adminB', [ny('Maja Holte', d, S_ID.research), ny('Maja Holte', d, S_ID.meeting, { merknad: 'Rom 1' }), ny('Maja Holte', d, S_ID.meetingDuty, { merknad: 'Rom 2' })])
    // Svaret har registreringen hver endring ga, og hele dagen i visningsrekkefølgen.
    expect(lagt.oppforinger.map((c) => c.oppforing?.status)).toEqual([S_ID.research, S_ID.meeting, S_ID.meetingDuty])
    expect(lagt.oppforinger[0]!.alle.map((o) => o.status).slice(0, 2)).toEqual([S_ID.homeOffice, S_ID.research])
    expect(lagt.oppforinger[0]!.alle.map((o) => o.merknad).slice(2).sort()).toEqual(['Rom 1', 'Rom 2'])
    expect(await statuser('Maja Holte', d)).toEqual([S_ID.homeOffice, S_ID.meeting, S_ID.meetingDuty, S_ID.research].sort())

    const moter = (await dagen('Maja Holte', d)).filter((o) => o.status !== S_ID.homeOffice && o.status !== S_ID.research)
    const rom1 = moter.find((o) => o.merknad === 'Rom 1')!
    const rom2 = moter.find((o) => o.merknad === 'Rom 2')!
    await endre('adminB', [endret(rom1, S_ID.meetingDuty2, { merknad: 'Rom 3' })])
    const etter = await dagen('Maja Holte', d)
    expect(etter.find((o) => o.id === rom2.id)).toEqual(rom2)
    expect(etter.find((o) => o.merknad === 'Rom 3')?.status).toBe(S_ID.meetingDuty2)

    await endre('adminB', [endret(etter.find((o) => o.status === S_ID.research)!, null)])
    expect(await statuser('Maja Holte', d)).toEqual([S_ID.homeOffice, S_ID.meetingDuty2, S_ID.meetingDuty].sort())
  })

  it('fjerner aldri noe av seg selv: det som ikke kan kombineres, må fjernes uttrykkelig', async () => {
    const d = dag(6)
    await endre('adminB', [ny('Jonas Vik', d, S_ID.homeOffice), ny('Jonas Vik', d, S_ID.meeting)])
    expect(await svar('adminB', [ny('Jonas Vik', d, S_ID.vacation)])).toBe(`22023 Hjemmekontor kan ikke kombineres med ferie (${d}).`)
    expect(await svar('adminB', [ny('Jonas Vik', d, S_ID.homeOffice)])).toBe(`22023 Hjemmekontor kan bare stå én gang samme dag (${d}).`)
    const [hk, mote] = await dagen('Jonas Vik', d)
    expect(await svar('adminB', [endret(hk!, null), ny('Jonas Vik', d, S_ID.vacation)])).toBe(`22023 Ferie kan ikke kombineres med møte (${d}).`)
    expect(await svar('adminB', [endret(hk!, null), endret(mote!, null), ny('Jonas Vik', d, S_ID.vacation)])).toBe('lagret')
    expect(await statuser('Jonas Vik', d)).toEqual([S_ID.vacation])
  })

  it('avviser en foreldet eller borte registrering og samme registrering to ganger', async () => {
    const d = dag(7)
    await endre('adminB', [ny('Emil Østby', d, S_ID.research), ny('Emil Østby', d, S_ID.meeting)])
    const [forskning] = await dagen('Emil Østby', d)
    expect(await svar('adminB', [{ ...endret(forskning!, S_ID.research), revisjon: forskning!.revisjon - 1 }])).toMatch(/^PT409 /)
    expect(await svar('adminB', [{ ...endret(forskning!, null), oppforing: '00000000-0000-4000-8000-000000000000' }])).toMatch(/^PT409 /)
    expect(await svar('adminB', [endret(forskning!, null), endret(forskning!, S_ID.research)])).toBe('22023 Samme registrering er med flere ganger.')
    expect(await svar('adminB', [{ medarbeider: id('Emil Østby'), dato: d, revisjon: null, status: null }, ny('Emil Østby', d, S_ID.meeting)])).toBe('22023 Samme celle er med flere ganger.')
    // En ny registrering har ingen revisjon og en status.
    expect(await svar('adminB', [{ ...ny('Emil Østby', d, S_ID.meeting), revisjon: 1 }])).toMatch(/^22023 Endring 1 har feil form/)
    expect(await svar('adminB', [{ ...ny('Emil Østby', d, S_ID.meeting), status: null }])).toMatch(/^22023 Endring 1 har feil form/)
  })

  it('godtar celleformen fra en eldre versjon av appen bare når dagen har høyst én status', async () => {
    const d = dag(8)
    await endre('adminB', [{ medarbeider: id('Tobias Lunde'), dato: d, revisjon: null, status: S_ID.research }])
    const [forskning] = await dagen('Tobias Lunde', d)
    const celle = await endre('adminB', [{ medarbeider: id('Tobias Lunde'), dato: d, revisjon: forskning!.revisjon, status: S_ID.homeOffice }])
    expect(celle.oppforinger[0]!.oppforing?.status).toBe(S_ID.homeOffice)
    const [hk] = await dagen('Tobias Lunde', d)
    await endre('adminB', [ny('Tobias Lunde', d, S_ID.meeting)])
    expect(await svar('adminB', [{ medarbeider: id('Tobias Lunde'), dato: d, revisjon: hk!.revisjon, status: null }])).toBe('PT409 Dagen har flere statuser. Last inn siden på nytt for å endre dem.')
    expect(await statuser('Tobias Lunde', d)).toEqual([S_ID.homeOffice, S_ID.meeting])
  })

  it('teller bemanningen etter registreringene, ikke dagene', async () => {
    const d = dag(9)
    await endre('adminB', [ny('Maja Holte', d, S_ID.meetingDuty), ny('Maja Holte', d, S_ID.duty1)])
    // En endring av møtet tar ikke vakten ut av tellingen.
    const mote = (await dagen('Maja Holte', d)).find((o) => o.status === S_ID.meetingDuty)!
    expect(await svar('adminB', [endret(mote, S_ID.meetingDuty, { merknad: 'Flyttet' }), ny('Jonas Vik', d, S_ID.duty1)])).toBe('22023 Vakt 1 er alt tildelt samme dag.')
  })
})

describe('visningsrekkefølgen', () => {
  it('er den samme i databasen som i appen, og like møter med ulike svar skilles på svaret, ikke på ID-en (#1107)', async () => {
    const regler = withCombinations(structuredClone(PILOT)) as unknown as Parameters<typeof byDisplayPriority>[0]
    const ider = async (navn: string, dato: string) =>
      (await p.somServer((tx) => tx.query<{ ider: string[] }>('select personal.cellens_ider($1, $2) as ider', [id(navn), dato]))).rows[0]!.ider
    const svarene = [S_ID.meeting, S_ID.meetingDuty2, S_ID.meetingDuty]
    // De tre svarene lagt inn i hver rekkefølge, på hver sin dag: ID-ene er tilfeldige, rekkefølgen skal ikke være det.
    const rekkefolger = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
    for (const [i, rekke] of rekkefolger.entries()) {
      const d = dag(40 + i)
      for (const k of rekke) await endre('adminB', [ny('Sanna Myhre', d, svarene[k]!)])
      const rader = await dagen('Sanna Myhre', d)
      const fraDatabasen = await ider('Sanna Myhre', d)
      const status = new Map(rader.map((o) => [o.id, o.status]))
      expect(fraDatabasen.map((x) => status.get(x)), rekke.join()).toEqual(svarene)
      expect(byDisplayPriority(regler, rader.map((o) => ({ id: o.id, statusId: o.status }))).map((o) => o.id), rekke.join()).toEqual(fraDatabasen)
    }
    // Klokkeslettet går foran svaret: et møte hele dagen står før et med klokkeslett, uansett svar.
    const d = dag(47)
    await endre('adminB', [ny('Sanna Myhre', d, S_ID.meeting, { tid: { start: 600, end: 660 } }), ny('Sanna Myhre', d, S_ID.meetingDuty), ny('Sanna Myhre', d, S_ID.homeOffice)])
    const rader = await dagen('Sanna Myhre', d)
    const fraDatabasen = await ider('Sanna Myhre', d)
    expect(fraDatabasen.map((x) => rader.find((o) => o.id === x)!.status)).toEqual([S_ID.homeOffice, S_ID.meetingDuty, S_ID.meeting])
    expect(byDisplayPriority(regler, rader.map((o) => ({ id: o.id, statusId: o.status, ...(o.tid ? { time: o.tid } : {}) }))).map((o) => o.id)).toEqual(fraDatabasen)
  })
})

describe('egne statuser', () => {
  it('lar medarbeideren legge kompatible statuser til en dag med vakt, men ikke svare at vakten ikke passer', async () => {
    const d = dag(10)
    await endre('adminB', [ny('Alma Berg', d, S_ID.duty1)])
    expect(await svar('vanligB', [ny('Alma Berg', d, S_ID.teaching)])).toBe('lagret')
    expect(await svar('vanligB', [ny('Alma Berg', d, S_ID.meeting)])).toBe('42501 Du har vakt 1 denne dagen. Svar at du kan ha den, eller ta det med vaktplanansvarlig.')
    expect(await svar('vanligB', [ny('Alma Berg', d, S_ID.meetingDuty2)])).toBe('42501 Du har vakt 1 denne dagen. Svar at du kan ha den, eller ta det med vaktplanansvarlig.')
    expect(await svar('vanligB', [ny('Alma Berg', d, S_ID.meetingDuty)])).toBe('lagret')
    // Vakten selv kan medarbeideren ikke fjerne, heller ikke for å gi plass til ferie.
    const vakt = (await dagen('Alma Berg', d)).find((o) => o.status === S_ID.duty1)!
    expect(await svar('vanligB', [endret(vakt, null)])).toMatch(/^42501 Du har en publisert vakt denne dagen/)
    expect(await statuser('Alma Berg', d)).toEqual([S_ID.duty1, S_ID.meetingDuty, S_ID.teaching].sort())
  })

  it('lar bare medarbeideren selv legge til egne statuser', async () => {
    expect(await svar('vanligB', [ny('Maja Holte', dag(11), S_ID.meeting)])).toBe('42501 Du kan bare endre dine egne statuser.')
  })
})
