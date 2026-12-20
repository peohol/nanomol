/**
 * Statusene fra felles aktiviteter når medarbeideren overstyrer dem, slår dem av, eller har en vakt
 * samme dag (#1106, etter revisjonen i #1072). Fasit: docs/personal-aktiviteter.md §12.3–§12.4 og
 * docs/personal.md §6.5. Prøvd i databasen bygd av migrasjonene, med pilotens oppsett (flere statuser
 * per dag og vaktvalget for Møte).
 *
 * Bare syntetiske medarbeidere.
 */
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { answerAccepting, STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { combinesWithAll } from '@delt/personal/kombinasjoner'
import { freeForNew, rulesForDate } from '@delt/personal/rules'
import { kanGjentas } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { agendaposter } from '../../personal/agenda/agenda'
import { migrasjon } from './database'
import { byggA2S, endret, type A2S, type Oppforing } from './revisjon-a2s-felles'

let a: A2S
let regler: RuleSet
const ALMA = 'Alma Berg'
const MAJA = 'Maja Holte'
const OPPRETT = 'select public.personal_opprett_aktivitet($1, $2)'
const ENDRE_AKT = 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)'
const SLETT_AKT = 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)'
const ANGRE_AKT = 'select public.personal_angre_aktivitet($1, $2)'
const VELG_BORT = 'select public.personal_velg_bort_aktivitet($1, $2, $3, $4, $5)'

interface Serierad {
  id: string
  rot: string
  revisjon: number
  start: string
}
interface Aktivitetssvar {
  serier: Serierad[]
  logg: number | { id: number }
}
const loggId = (s: Aktivitetssvar) => (typeof s.logg === 'object' ? s.logg.id : s.logg)

const aktivitet = (start: string, status: string | null, ekstra: Record<string, unknown> = {}, malgruppe: Record<string, unknown> = {}) => ({
  kategori: 'mote',
  tittel: 'Fagdag',
  beskrivelse: null,
  start,
  dager: 1,
  fra: null,
  til: null,
  regel: null,
  ...ekstra,
  malgruppe: { type: 'personer', personer: [a.id(ALMA)], ...(status ? { status } : {}), ...malgruppe },
})
const opprett = (akt: unknown, person = 'adminB') => a.p.kall<Aktivitetssvar>(person, OPPRETT, [a.p.S, JSON.stringify(akt)])
const endreAktivitet = (rad: Serierad, omfang: string, dato: string, akt: unknown) =>
  a.p.kall<Aktivitetssvar>('adminB', ENDRE_AKT, [a.p.S, rad.id, rad.revisjon, omfang, dato, JSON.stringify(akt)])
const angre = (svar: Aktivitetssvar) => a.p.kall<Aktivitetssvar>('adminB', ANGRE_AKT, [a.p.S, loggId(svar)])
const timesjobben = () => a.p.somServer((tx) => tx.query('select personal.avstem_alle_aktivitetsstatuser()'))
const ryddAktiviteter = () =>
  a.p.somServer(async (tx) => {
    await tx.query('delete from personal.aktivitetsbortvalg where fagmiljo_id = $1', [a.p.S])
    await tx.query('delete from personal.aktivitetsserier where fagmiljo_id = $1', [a.p.S])
  })
/** Dagens registreringer kort: statusen, «(akt)» når den kommer fra en aktivitet, og merknaden. */
const kort = (o: Oppforing[]) => o.map((x) => `${x.status}${x.aktivitet ? '(akt)' : ''}${x.merknad ? `«${x.merknad}»` : ''}`).sort()
const dagen = async (dato: string, navn = ALMA) => kort(await a.dagen(navn, dato))
/** Forekomstene medarbeideren får (vanligB, «Vis som» Alma Berg). */
const forekomster = (fra: string, til: string) => a.p.kall<Aktivitetsforekomst[]>('vanligB', 'select public.personal_aktiviteter($1, $2, $3)', [a.p.S, fra, til])
/** Er medarbeideren ledig for vakten dagen (ingen brudd ved en ny registrering)? */
/** En vakt: et bemanningsbehov som ikke er en lettere oppgave (docs/personal.md §6.4). */
const erVakt = (id: string) => regler.staffing.some((b) => b.statusId === id && b.kind !== 'task')
const ledigFor = async (vakt: string, dato: string) => freeForNew(await a.tilstand(dato, dato), { personId: a.id(ALMA), date: dato, statusId: vakt }, a.iDag).length === 0

beforeAll(async () => {
  a = await byggA2S()
  regler = rulesForDate(await a.tilstand(a.iDag, a.iDag), addDays(a.iDag, 30), a.iDag)
}, 120_000)

afterAll(async () => {
  await a.p.db.close()
})

beforeEach(async () => {
  await ryddAktiviteter()
  await a.tom()
})

describe('overstyring av statusen fra en aktivitet (§12.3)', () => {
  it.each([
    ['«Ja»', S.meetingDuty, S.duty1],
    ['«Bare vakt 2»', S.meetingDuty2, S.duty2],
  ])('svaret %s på vaktvalget for et møte fra en aktivitet står alene, også etter den timevise avstemmingen, og gjør medarbeideren ledig for vakten', async (_, svar, vakt) => {
    const tor = a.ukedag(14, 3)
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte', fra: 12 * 60, til: 13 * 60 }))
    const [mote] = await a.dagen(ALMA, tor)
    expect([mote?.status, !!mote?.aktivitet]).toEqual([S.meeting, true])
    expect(await ledigFor(vakt, tor)).toBe(false)

    expect(await a.endre('vanligB', [endret(mote!, svar, { tid: mote!.tid!, merknad: mote!.merknad! })])).toBe('lagret')
    expect(await dagen(tor)).toEqual([`${svar}«Fagmøte»`])
    // Registreringen sier selv hvilken forekomst den overstyrer.
    expect((await a.dagen(ALMA, tor))[0]!.overstyrer).toBe(mote!.aktivitet)
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${svar}«Fagmøte»`])
    expect(await ledigFor(vakt, tor)).toBe(true)
  })

  it('en ny merknad eller et nytt klokkeslett på møtet fra aktiviteten gir ikke to møter', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte' }))
    await opprett(aktivitet(fre, S.meeting, { tittel: 'Fagmøte', fra: 600, til: 660 }))
    const [torsdag] = await a.dagen(ALMA, tor)
    const [fredag] = await a.dagen(ALMA, fre)
    expect(await a.endre('vanligB', [endret(torsdag!, S.meeting, { merknad: 'Fagmøte, rom 4' })])).toBe('lagret')
    expect(await a.endre('vanligB', [endret(fredag!, S.meeting, { merknad: fredag!.merknad!, tid: { start: 630, end: 660 } })])).toBe('lagret')
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.meeting}«Fagmøte, rom 4»`])
    expect(await dagen(fre)).toEqual([`${S.meeting}«Fagmøte»`])
    expect((await a.dagen(ALMA, fre))[0]!.tid).toEqual({ start: 630, end: 660 })
  })

  it('overstyrt med en status som kan stå ved siden av (Forskning for Hjemmekontor): aktivitetens status kommer ikke tilbake av seg selv, heller ikke når aktiviteten endres, slettes og gjenopprettes', async () => {
    const tor = a.ukedag(14, 3)
    let rad = (await opprett(aktivitet(tor, S.homeOffice))).serier[0]!
    const [hk] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(hk!, S.research)])).toBe('lagret')
    expect(await dagen(tor)).toEqual([S.research])
    await timesjobben()
    expect(await dagen(tor)).toEqual([S.research])

    rad = (await endreAktivitet(rad, 'hele', tor, aktivitet(tor, S.homeOffice, { tittel: 'Ny tittel', fra: 600, til: 660 }))).serier[0]!
    expect(await dagen(tor)).toEqual([S.research])
    const slettet = await a.p.kall<Aktivitetssvar>('adminB', SLETT_AKT, [a.p.S, rad.id, rad.revisjon, 'hele', tor])
    await angre(slettet)
    await timesjobben()
    expect(await dagen(tor)).toEqual([S.research])

    // Den egne endres igjen: fortsatt én registrering. Slettes den, gir aktiviteten statusen tilbake med en gang.
    const [egen] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(egen!, S.research, { merknad: 'Lab' })])).toBe('lagret')
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.research}«Lab»`])
    const [siste] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(siste!, null)])).toBe('lagret')
    expect(await dagen(tor)).toEqual([`${S.homeOffice}(akt)«Ny tittel»`])
  })

  it('overstyrt med en status som ikke kan stå ved siden av (Ferie): står gjennom endring, sletting og angring, og aktivitetens kommer tilbake når den egne slettes', async () => {
    const tor = a.ukedag(14, 3)
    let rad = (await opprett(aktivitet(tor, S.homeOffice))).serier[0]!
    const [hk] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(hk!, S.vacation, { merknad: 'Hytta' })])).toBe('lagret')
    rad = (await endreAktivitet(rad, 'hele', tor, aktivitet(tor, S.research, { tittel: 'Ny tittel', fra: 600, til: 660 }))).serier[0]!
    const slettet = await a.p.kall<Aktivitetssvar>('adminB', SLETT_AKT, [a.p.S, rad.id, rad.revisjon, 'hele', tor])
    await angre(slettet)
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.vacation}«Hytta»`])
    const [ferie] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(ferie!, null)])).toBe('lagret')
    expect(await dagen(tor)).toEqual([`${S.research}(akt)«Ny tittel»`])
  })

  it('en egen status som legges til ved siden av (ikke en endring av aktivitetens), står ved siden av den', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    await opprett(aktivitet(tor, S.homeOffice))
    await opprett(aktivitet(fre, S.meeting, { tittel: 'Fagmøte' }))
    expect(await a.endre('vanligB', [a.ny(ALMA, tor, S.research)])).toBe('lagret')
    // Et eget møte og møtet fra aktiviteten er to møter (docs/personal.md §6.5).
    expect(await a.endre('vanligB', [a.ny(ALMA, fre, S.meeting, { merknad: 'Veiledning' })])).toBe('lagret')
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.homeOffice}(akt)«Fagdag»`, S.research].sort())
    expect(await dagen(fre)).toEqual([`${S.meeting}(akt)«Fagmøte»`, `${S.meeting}«Veiledning»`].sort())
    expect((await a.dagen(ALMA, fre)).some((o) => o.overstyrer)).toBe(false)
  })

  it('overstyringen gjelder bare forekomsten: de andre i serien og andre medarbeidere har fortsatt statusen', async () => {
    const tor = a.ukedag(14, 3)
    const tor2 = addDays(tor, 7)
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [4], slutt: { type: 'antall', antall: 2 } }
    await opprett(aktivitet(tor, S.homeOffice, { regel }, { personer: [a.id(ALMA), a.id(MAJA)] }))
    const [hk] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(hk!, S.research)])).toBe('lagret')
    await timesjobben()
    expect([await dagen(tor), await dagen(tor2), await dagen(tor, MAJA)]).toEqual([[S.research], [`${S.homeOffice}(akt)«Fagdag»`], [`${S.homeOffice}(akt)«Fagdag»`]])
  })
})

describe('Min plan viser møtet én gang (§12.3)', () => {
  const poster = async (dag: string) => {
    const state = await a.tilstand(dag, dag, 'vanligB')
    return agendaposter({ state, meg: a.id(ALMA), today: a.iDag, forekomster: await forekomster(dag, dag) }, { fra: dag, til: dag }).map((p) => `${p.slag} ${p.overskrift}`)
  }

  it('et svar på vaktvalget er ikke et nytt møte; en annen status i stedet står ved siden av aktiviteten', async () => {
    const tor = a.ukedag(21, 3)
    const fre = addDays(tor, 1)
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte' }))
    await opprett(aktivitet(fre, S.homeOffice))
    const foer = await poster(tor)
    expect(foer).toHaveLength(1)
    const [mote] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(mote!, S.meetingDuty, { merknad: mote!.merknad! })])).toBe('lagret')
    expect(await poster(tor)).toEqual(foer)
    await timesjobben()
    expect(await poster(tor)).toEqual(foer)

    const [hk] = await a.dagen(ALMA, fre)
    expect(await a.endre('vanligB', [endret(hk!, S.research)])).toBe('lagret')
    expect(await poster(fre)).toHaveLength(2)
  })
})

describe('en status med vaktvalg fra en aktivitet passer med vakten medarbeideren har (§6.5)', () => {
  it('databasen velger det samme svaret som appen (answerAccepting) for alle statuser og vakter', async () => {
    const vakter = regler.statuses.filter((s) => erVakt(s.id)).map((s) => s.id)
    const utvalg = [[], ...vakter.map((v) => [v]), vakter]
    const avvik: string[] = []
    for (const s of regler.statuses) {
      for (const u of utvalg) {
        const sql = (
          await a.p.db.query<{ svar: string }>('select personal.svar_som_godtar(personal.regler_for($1, $2), $3, $4::text[]) as svar', [a.p.S, addDays(a.iDag, 30), s.id, u])
        ).rows[0]!.svar
        if (sql !== answerAccepting(regler, s.id, u)) avvik.push(`${s.id} med [${u}]: databasen ${sql}, appen ${answerAccepting(regler, s.id, u)}`)
      }
    }
    expect(vakter.length).toBeGreaterThan(1)
    expect(avvik).toEqual([])
  })

  it('i begge rekkefølger: vakten først, eller aktiviteten først; uten vakten er svaret «Nei» igjen', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    // Vakten først (publisert plan), så aktiviteten.
    expect(await a.endre('adminB', [a.ny(ALMA, tor, S.duty1)])).toBe('lagret')
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte' }))
    const medVakt1 = answerAccepting(regler, S.meeting, [S.duty1])
    expect(medVakt1).not.toBe(S.meeting)
    expect(await dagen(tor)).toEqual([`${medVakt1}(akt)«Fagmøte»`, S.duty1].sort())

    // Aktiviteten først, så vakten: svaret byttes med en gang.
    await opprett(aktivitet(fre, S.meeting, { tittel: 'Fagmøte' }))
    expect(await dagen(fre)).toEqual([`${S.meeting}(akt)«Fagmøte»`])
    expect(await a.endre('adminB', [a.ny(ALMA, fre, S.duty2)])).toBe('lagret')
    expect(await dagen(fre)).toEqual([`${answerAccepting(regler, S.meeting, [S.duty2])}(akt)«Fagmøte»`, S.duty2].sort())
    await timesjobben()
    expect(await dagen(fre)).toEqual([`${answerAccepting(regler, S.meeting, [S.duty2])}(akt)«Fagmøte»`, S.duty2].sort())

    // Vakten tas bort: møtet fra aktiviteten er igjen uten svar («Nei»).
    const vakt = (await a.dagen(ALMA, fre)).find((o) => o.status === S.duty2)!
    expect(await a.endre('adminB', [endret(vakt, null)])).toBe('lagret')
    expect(await dagen(fre)).toEqual([`${S.meeting}(akt)«Fagmøte»`])
  })

  it('medarbeiderens eget svar endres aldri av avstemmingen', async () => {
    const tor = a.ukedag(14, 3)
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte' }))
    const [mote] = await a.dagen(ALMA, tor)
    expect(await a.endre('vanligB', [endret(mote!, S.meetingDuty2, { merknad: mote!.merknad! })])).toBe('lagret')
    expect(await a.endre('adminB', [a.ny(ALMA, tor, S.duty2)])).toBe('lagret')
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.meetingDuty2}«Fagmøte»`, S.duty2].sort())
  })

  it('en status fra en aktivitet og en egen status gir den samme dagen i begge rekkefølger, for alle par', async () => {
    const tor = a.ukedag(14, 3)
    const fraAktivitet = regler.statuses.filter((s) => kanGjentas(regler, s.id)).map((s) => s.id)
    const avvik: string[] = []
    for (const x of fraAktivitet) {
      for (const y of regler.statuses.map((s) => s.id)) {
        // Aktiviteten gir svaret som godtar vakten (når den egne er en vakt), og bare når de to kan stå sammen.
        const gitt = answerAccepting(regler, x, erVakt(y) ? [y] : [])
        const forventet = [y, ...(combinesWithAll(regler, [y], gitt) ? [`${gitt}(akt)`] : [])].sort()
        for (const egenForst of [true, false]) {
          await ryddAktiviteter()
          await a.tom()
          if (egenForst) expect(await a.endre('adminB', [a.ny(ALMA, tor, y)])).toBe('lagret')
          await opprett(aktivitet(tor, x))
          if (!egenForst) expect(await a.endre('adminB', [a.ny(ALMA, tor, y)])).toBe('lagret')
          const utfall = (await a.dagen(ALMA, tor)).map((o) => `${o.status}${o.aktivitet ? '(akt)' : ''}`).sort()
          if (JSON.stringify(utfall) !== JSON.stringify(forventet)) avvik.push(`aktivitet ${x} + egen ${y} (${egenForst ? 'egen' : 'aktivitet'} først): forventet [${forventet}], fikk [${utfall}]`)
        }
      }
    }
    expect(avvik).toEqual([])
  }, 600_000)
})

describe('«Slå av for meg» følger aktiviteten (§12.4)', () => {
  it('en aktivitet som ikke gjentas: bortvalget gjelder aktiviteten, står når den flyttes, og kan slås på igjen etterpå', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    const rad = (await opprett(aktivitet(tor, S.homeOffice))).serier[0]!
    expect(await dagen(tor)).toEqual([`${S.homeOffice}(akt)«Fagdag»`])
    // Eldre versjoner av appen sender «bare denne» for en aktivitet som ikke gjentas; serveren lagrer «alle».
    expect(await a.svar('vanligB', VELG_BORT, [a.p.S, `${rad.rot}:${tor}`, tor, false, true])).toBe('lagret')
    expect(await dagen(tor)).toEqual([])
    expect((await forekomster(tor, tor))[0]!.bortvalgt).toBe('alle')

    const flyttet = await endreAktivitet(rad, 'hele', tor, aktivitet(fre, S.homeOffice))
    expect(await dagen(fre)).toEqual([])
    const [f] = await forekomster(tor, fre)
    expect([f!.dato, f!.bortvalgt]).toEqual([fre, 'alle'])

    // Angring av flyttingen gir samme tilstand som før.
    const angret = await angre(flyttet)
    expect([await dagen(tor), await dagen(fre)]).toEqual([[], []])
    await angre(angret)
    await timesjobben()
    expect([await dagen(tor), await dagen(fre)]).toEqual([[], []])

    // «Slå på igjen» på den nye dagen, også når appen sender «bare denne».
    expect(await a.svar('vanligB', VELG_BORT, [a.p.S, f!.id, fre, false, false])).toBe('lagret')
    expect(await dagen(fre)).toEqual([`${S.homeOffice}(akt)«Fagdag»`])
    expect((await forekomster(fre, fre))[0]!.bortvalgt).toBeUndefined()
  })

  it('står når aktiviteten får nytt klokkeslett, ny tittel, ny målgruppe og ny status, og etter sletting og angring', async () => {
    const tor = a.ukedag(14, 3)
    let rad = (await opprett(aktivitet(tor, S.homeOffice))).serier[0]!
    expect(await a.svar('vanligB', VELG_BORT, [a.p.S, `${rad.rot}:${tor}`, tor, true, true])).toBe('lagret')
    const begge = { personer: [a.id(ALMA), a.id(MAJA)] }
    for (const akt of [
      aktivitet(tor, S.homeOffice, { fra: 600, til: 660 }),
      aktivitet(tor, S.homeOffice, { tittel: 'Fagdag 2', fra: 600, til: 660 }),
      aktivitet(tor, S.homeOffice, { tittel: 'Fagdag 2' }, begge),
      aktivitet(tor, S.research, { tittel: 'Fagdag 2' }, begge),
      aktivitet(tor, null, { tittel: 'Fagdag 2' }, begge),
      aktivitet(tor, S.homeOffice, { tittel: 'Fagdag 2' }, begge),
    ]) {
      rad = (await endreAktivitet(rad, 'hele', tor, akt)).serier[0]!
      expect(await dagen(tor)).toEqual([])
    }
    const slettet = await a.p.kall<Aktivitetssvar>('adminB', SLETT_AKT, [a.p.S, rad.id, rad.revisjon, 'hele', tor])
    await angre(slettet)
    await timesjobben()
    expect(await dagen(tor)).toEqual([])
    expect(await dagen(tor, MAJA)).toEqual([`${S.homeOffice}(akt)«Fagdag 2»`])
  })

  it('en ukentlig aktivitet: «bare denne» slått av følger forekomsten når hele serien flyttes en dag, og tilbake når flyttingen angres', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    const uker = (d: string) => [d, addDays(d, 7), addDays(d, 14)]
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [4], slutt: { type: 'antall', antall: 3 } }
    const rad = (await opprett(aktivitet(tor, S.homeOffice, { regel }))).serier[0]!
    const med = [`${S.homeOffice}(akt)«Fagdag»`]
    const status = (dager: string[]) => Promise.all(dager.map((d) => dagen(d)))
    expect(await a.svar('vanligB', VELG_BORT, [a.p.S, `${rad.rot}:${addDays(tor, 7)}`, addDays(tor, 7), false, true])).toBe('lagret')
    expect(await status(uker(tor))).toEqual([med, [], med])

    const flyttet = await endreAktivitet(rad, 'hele', tor, aktivitet(fre, S.homeOffice, { regel: { ...regel, ukedager: [5] } }))
    expect(await status(uker(fre))).toEqual([med, [], med])
    expect(await status(uker(tor))).toEqual([[], [], []])
    expect((await forekomster(tor, addDays(fre, 14))).map((f) => [f.dato, f.bortvalgt ?? null])).toEqual([
      [fre, null],
      [addDays(fre, 7), 'denne'],
      [addDays(fre, 14), null],
    ])

    const angret = await angre(flyttet)
    expect(await status(uker(tor))).toEqual([med, [], med])
    expect(await status(uker(fre))).toEqual([[], [], []])
    // Og gjort om igjen (angring av angringen).
    await angre(angret)
    await timesjobben()
    expect(await status(uker(fre))).toEqual([med, [], med])
  })

  it('flyttes serien fra en dato («denne og fremtidige»), følger bortvalgene fra og med den datoen, ikke de før', async () => {
    const tor = a.ukedag(14, 3)
    const uker = [0, 7, 14, 21].map((n) => addDays(tor, n))
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [4], slutt: { type: 'antall', antall: 4 } }
    const rad = (await opprett(aktivitet(tor, S.homeOffice, { regel }))).serier[0]!
    const med = [`${S.homeOffice}(akt)«Fagdag»`]
    const status = (dager: string[]) => Promise.all(dager.map((d) => dagen(d)))
    for (const d of [uker[0]!, uker[2]!]) expect(await a.svar('vanligB', VELG_BORT, [a.p.S, `${rad.rot}:${d}`, d, false, true])).toBe('lagret')
    expect(await status(uker)).toEqual([[], med, [], med])

    // Fra den andre forekomsten flyttes serien til fredager.
    const fredager = uker.map((d) => addDays(d, 1))
    const flyttet = await endreAktivitet(rad, 'fremtidige', uker[1]!, aktivitet(fredager[1]!, S.homeOffice, { regel: { ...regel, ukedager: [5], slutt: { type: 'antall', antall: 3 } } }))
    expect(await status([uker[0]!, fredager[1]!, fredager[2]!, fredager[3]!])).toEqual([[], med, [], med])
    await angre(flyttet)
    await timesjobben()
    expect(await status(uker)).toEqual([[], med, [], med])
  })
})

describe('engangsryddingen etter #1106', () => {
  const ryddingen = () => a.p.somServer((tx) => tx.exec(migrasjon('personal_aktivitetsoverstyring_rydding')))
  /** Tilstanden slik den ble før rettingen: merket for overstyringen finnes ikke, og avstemmingen har gitt statusen tilbake. */
  const somForRettingen = () =>
    a.p.somServer(async (tx) => {
      await tx.query(`select set_config('personal.aktivitetsoperasjon', 'ja', true)`)
      await tx.query('update personal.oppforinger set overstyrer_rot = null, overstyrer_dato = null where fagmiljo_id = $1', [a.p.S])
      await tx.query(`select set_config('personal.aktivitetsoperasjon', '', true)`)
      await tx.query('select personal.avstem_alle_aktivitetsstatuser()')
    })

  it('dager som alt har fått dubletten, ryddes når de er entydige; andre par står', async () => {
    const tor = a.ukedag(14, 3)
    const fre = addDays(tor, 1)
    const man = a.ukedag(21, 0)
    await opprett(aktivitet(tor, S.meeting, { tittel: 'Fagmøte', fra: 720, til: 780 }))
    await opprett(aktivitet(fre, S.homeOffice))
    await opprett(aktivitet(man, S.meeting, { tittel: 'Fagmøte' }))
    const [mote] = await a.dagen(ALMA, tor)
    const [hk] = await a.dagen(ALMA, fre)
    expect(await a.endre('vanligB', [endret(mote!, S.meetingDuty, { tid: mote!.tid!, merknad: mote!.merknad! })])).toBe('lagret')
    expect(await a.endre('vanligB', [endret(hk!, S.research)])).toBe('lagret')
    // Et eget møte med egen merknad ved siden av aktivitetens er ikke en dublett.
    expect(await a.endre('vanligB', [a.ny(ALMA, man, S.meeting, { merknad: 'Veiledning' })])).toBe('lagret')
    await somForRettingen()
    expect(await dagen(tor)).toEqual([`${S.meetingDuty}«Fagmøte»`, `${S.meeting}(akt)«Fagmøte»`].sort())
    expect(await dagen(fre)).toEqual([`${S.homeOffice}(akt)«Fagdag»`, S.research].sort())

    await ryddingen()
    expect(await dagen(tor)).toEqual([`${S.meetingDuty}«Fagmøte»`])
    expect((await a.dagen(ALMA, tor))[0]!.overstyrer).toBe(mote!.aktivitet)
    // En annen status ved siden av kan like gjerne være lagt til for seg, og står.
    expect(await dagen(fre)).toEqual([`${S.homeOffice}(akt)«Fagdag»`, S.research].sort())
    expect(await dagen(man)).toEqual([`${S.meeting}(akt)«Fagmøte»`, `${S.meeting}«Veiledning»`].sort())

    // Ryddingen kan kjøres igjen uten å endre noe, og avstemmingen gir ikke dubletten tilbake.
    await ryddingen()
    await timesjobben()
    expect(await dagen(tor)).toEqual([`${S.meetingDuty}«Fagmøte»`])
  })

  it('et bortvalg lagret på datoen for en aktivitet som ikke gjentas, blir «alle»; bortvalg i en serie står', async () => {
    const tor = a.ukedag(14, 3)
    const man = a.ukedag(21, 0)
    const enkel = (await opprett(aktivitet(tor, S.homeOffice))).serier[0]!
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [1], slutt: { type: 'antall', antall: 2 } }
    const serie = (await opprett(aktivitet(man, S.research, { tittel: 'Lesedag', regel }))).serier[0]!
    expect(await a.svar('vanligB', VELG_BORT, [a.p.S, `${serie.rot}:${man}`, man, false, true])).toBe('lagret')
    // Slik bortvalget ble lagret før rettingen: på datoen, og et eldre igjen på en dato aktiviteten er flyttet fra.
    await a.p.somServer((tx) =>
      tx.query('insert into personal.aktivitetsbortvalg (fagmiljo_id, rot, dato, medarbeider_id) select $1, $2, d, $3 from unnest($4::date[]) d', [a.p.S, enkel.rot, a.id(ALMA), [addDays(tor, -1), tor]]),
    )
    const bortvalg = async () =>
      (await a.p.db.query<{ rot: string; dato: string | null }>('select rot, dato::text from personal.aktivitetsbortvalg where fagmiljo_id = $1 order by dato nulls first', [a.p.S])).rows

    await ryddingen()
    expect(await bortvalg()).toEqual([
      { rot: enkel.rot, dato: null },
      { rot: serie.rot, dato: man },
    ])
    await ryddingen()
    expect((await bortvalg()).length).toBe(2)
    await timesjobben()
    expect([await dagen(tor), await dagen(man), await dagen(addDays(man, 7))]).toEqual([[], [], [`${S.research}(akt)«Lesedag»`]])
  })
})
