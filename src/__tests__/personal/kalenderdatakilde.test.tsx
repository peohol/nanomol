// @vitest-environment jsdom
/**
 * Kalenderens data i appen (`Kalenderdata.tsx`) mot en liten falsk database
 * med revisjoner, som `personal_endre_kalender` (alt eller ingenting, PT409
 * ved en foreldet revisjon). Bare syntetiske medarbeidere.
 *
 * - En endring vises med en gang, sendes med revisjonene fra hentingen og
 *   kan angres og gjøres om som nye, kontrollerte endringer (A-ANG-01–03, K-DAT-2).
 * - En samtidig endring hos en annen overskrives aldri: endringen avvises,
 *   forsvinner, og måneden hentes på nytt (A-NY-12). Angre etter en annens
 *   endring avvises med årsak.
 * - Uten `editCalendar` gjelder reglene for egne statuser før noe sendes
 *   (K-TIL-6), også for angre, og dagen skifter ved midnatt (K-DAT-4).
 * - Dørklokken henter måneden som ringer, og bare den (K-KON-5).
 * - Dørklokken henter også det som er hentet eller hentes, når kanalen kobles
 *   til første gang og igjen (K-KON-5).
 * - En måned en henting ikke fikk oppdatert (feil, eller ikke forsøkt etter
 *   feilen), glemmes ikke: den hentes ved «Prøv igjen» og når den vises, og
 *   feilen står til da (K-KON-5).
 * - Hele kalenderen (`Kalender`) over de samme dataene: flervalget med
 *   Ctrl/Cmd+klikk og Shift+klikk, dobbeltklikk som bare velger i flervalg,
 *   prikken for merknad og tid i tidslinjen og radene for medarbeidere med
 *   medlemskap som begynner eller slutter utenfor perioden (A-FLT-01,
 *   A-BOB-04, A-MRK-03, A-KAL-08).
 * - Varselet om en udekket vakt kommer når endringen er lagret, og «Angre» i
 *   det gjelder bare den endringen (A-ANG-01, A-FLY-06).
 * - Mens sanntiden er nede, sier kalenderen fra, til kanalen er oppe og alt er
 *   hentet på nytt etter det (A-KAL-01).
 * - Måneden avslutter flervalget; en registrering utenfor medlemskapet og en
 *   status fra et eldre oppsett er den samme i alle fire visningene
 *   (A-KAL-04, A-KAL-08, A-STA-11).
 * - Et bytte av rolle eller fagmiljø begynner helt på nytt, og svar på eldre
 *   kall når ikke den nye kalenderen (K-DAT-1, A-FRI-06).
 * - Kan rollen ikke bekreftes på nytt (grunnlaget feiler etter en ny
 *   tilkobling, med rollen senket imens), låser siden (`Personalside`)
 *   kalenderen: ingen fritak, historikk, meldinger, faner eller handlinger før
 *   et nytt forsøk lykkes, og da er alt hentet på nytt (A-FRI-04, A-TIL-04).
 * - Revisjonene er unike for hele databasen, som sekvensen i `personal.oppforinger`.
 * - Valgboblen i flyttingen bygger på kalenderen valgene ble vist for: en
 *   endring i sanntid av de berørte cellene gir nye valg som må velges på
 *   nytt, og ingenting sendes før det (A-FLY-02, A-FLY-04, A-NY-12).
 */
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S } from '@delt/personal/catalog'
import { DomainError, removeEntry, setExemption, setStatus, updateDetails } from '@delt/personal/commands'
import { endOfMonth } from '@delt/personal/dates'
import { OWN_BLOCK } from '@delt/personal/own'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import { drar } from '../../personal/kalender/drag'
import type { Medarbeider } from '../../personal/medarbeidere/modell'
import type { Endring, Kalendergrunnlag, Lestoppforing } from '../../personal/kalender/data'
import { Rutenett } from './flyttrutenett'
import { nullstillMellomlageret } from '../hjelp/mellomlager'
import { rutenett, tegnetFerdig } from './rutenettteller'

/** Den falske databasen: cellene med revisjon, kallene og dørklokken. */
const db = vi.hoisted(() => ({
  celler: new Map<string, { entry: CalendarEntry; revisjon: number; fritakRevisjon: number }>(),
  hentinger: [] as { fra: string; til: string }[],
  endringer: [] as Endring[][],
  nesteId: 1,
  /** Gir hentingen fritaksrevisjonen, som for den som kan gi vaktfritak. */
  medFritak: false,
  /** Den siste revisjonen som er gitt; den neste er alltid høyere, også for en celle som lages på nytt. */
  sisteRevisjon: 0,
  /** Den siste fritaksrevisjonen, fra en egen teller som i databasen (`personal.fritaksrevisjoner`). */
  sisteFritak: 1000,
  /** Holder en lagring tilbake til løftet er innfridd, før revisjonene kontrolleres. */
  ventEndring: null as null | Promise<void>,
  /** Holder svaret på en henting tilbake til løftet er innfridd; svaret er lest før det. */
  vent: null as null | Promise<void>,
  /** Så mange av de neste hentingene som begynner på datoen, feiler, som når nettet svikter. */
  feil: new Map<string, number>(),
  ringer: null as null | ((n: number | null, rad?: Record<string, unknown> | null) => void),
  kanal: null as null | ((status: 'tilkoblet' | 'frakoblet') => void),
  /** Rollen `personal_grunnlag` gir siden, hvor mange ganger grunnlaget er hentet, og hvor mange av de neste som feiler. */
  rolle: 'localAdmin' as Role,
  grunnlagskall: 0,
  grunnlagsfeil: 0,
  /** Siste publiserte dag slik kladden svarer med den (`personal_kladd`). */
  publisertTil: '2099-12-31',
  /** Forekomstene som er knyttet til serien sin igjen (`personal_gjenopprett_serieforekomst`). */
  gjenopprettet: [] as { serie: string; dato: string; revisjon: number }[],
  /** Feilen den neste gjenopprettingen gir, eller ingen. */
  gjenopprettFeil: null as string | null,
}))

vi.mock('../../auth/klient', () => ({ klient: () => ({}) }))

// Rutenettet telles hver gang det tegnes (#1112, `rutenettteller.ts`).
vi.mock('../../personal/kalender/visninger/Ukevisning', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/visninger/Ukevisning')>()
  return { ...ekte, Ukevisning: (await import('./rutenettteller')).tellende(ekte.Ukevisning) }
})
vi.mock('../../personal/kalender/visninger/Tidslinje', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/visninger/Tidslinje')>()
  return { ...ekte, Tidslinje: (await import('./rutenettteller')).tellende(ekte.Tidslinje) }
})
// Visningsvalgene på kontoen: standarden, og ingenting lagres.
// Den innloggede, bare når testen tar mellomlageret med (#898); ellers som uten innlogging (uten lager).
const innlogget = vi.hoisted(() => ({ id: null as string | null }))
vi.mock('../../auth/okt', async (o) => ({
  ...(await o<object>()),
  useProfil: () => {
    if (!innlogget.id) throw new Error('Ingen innlogget i testen.')
    return { id: innlogget.id }
  },
}))
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
vi.mock('../../sanntid/dorklokke', () => ({
  lagAbonner:
    () =>
    (
      _fagmiljo: string,
      valg: { vedRinging: (n: number | null, rad?: Record<string, unknown> | null) => void; vedStatus: (s: 'tilkoblet' | 'frakoblet') => void },
    ) => {
      db.ringer = valg.vedRinging
      db.kanal = valg.vedStatus
      return () => {
        db.ringer = null
        db.kanal = null
      }
    },
}))
vi.mock('../../personal/kalender/api', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/api')>()
  const les = (k: string): Lestoppforing => {
    const c = db.celler.get(k)!
    // Som `personal_kalender`: fritaket og fritaksrevisjonen bare for den som kan gi vaktfritak.
    const { exempt, ...uten } = structuredClone(c.entry)
    return db.medFritak
      ? { entry: { ...uten, ...(exempt ? { exempt } : {}) }, versjon: { revisjon: c.revisjon, fritakRevisjon: c.fritakRevisjon } }
      : { entry: uten, versjon: { revisjon: c.revisjon } }
  }
  return {
    ...ekte,
    // Som `personal_kalender`, uten grunnlagets dørklokke (grunnlaget i testen har den heller ikke).
    hentKalendersvar: async (_fm: string, fra: string, til: string) => {
      db.hentinger.push({ fra, til })
      const feil = db.feil.get(fra) ?? 0
      if (feil) {
        db.feil.set(fra, feil - 1)
        throw new ekte.Kalenderfeil('Kalenderen kunne ikke hentes. Prøv igjen.', false)
      }
      const svar = [...db.celler.entries()].filter(([, c]) => c.entry.date >= fra && c.entry.date <= til).map(([k]) => les(k))
      if (db.vent) await db.vent
      return { oppforinger: svar, grunnlagsklokke: null }
    },
    endreKalender: async (_fm: string, endringer: Endring[]) => {
      if (db.ventEndring) await db.ventEndring
      db.endringer.push(endringer)
      // Som `personal_endre_kalender`: den ordinære revisjonen, og fritaksrevisjonen når den er med
      // eller fritaket på den samme registreringen endres.
      for (const e of endringer) {
        const har = db.celler.get(`${e.dato}|${e.medarbeider}`)
        const fritakVernet = 'fritak_revisjon' in e || (e.fritak !== undefined && har?.entry.statusId === e.status)
        if ((har?.revisjon ?? null) !== e.revisjon || (fritakVernet && har?.fritakRevisjon !== e.fritak_revisjon))
          throw new ekte.Kalenderfeil('Cellen er endret av en annen. Kalenderen hentes på nytt.', true)
      }
      return endringer.map((e) => {
        const k = `${e.dato}|${e.medarbeider}`
        const har = db.celler.get(k)
        if (!e.status) {
          db.celler.delete(k)
          return { personId: e.medarbeider, date: e.dato, oppforing: null, alle: [] }
        }
        const samme = !!har && har.entry.statusId === e.status
        const id = samme ? har.entry.id : `db-${db.nesteId++}`
        const fritak = e.fritak ?? (samme && !!har.entry.exempt)
        const entry: CalendarEntry = {
          id,
          personId: e.medarbeider,
          date: e.dato,
          statusId: e.status,
          ruleVersion: 1,
          ...(e.tid ? { time: e.tid } : {}),
          ...(e.merknad ? { note: e.merknad } : {}),
          ...(fritak ? { exempt: true } : {}),
        }
        // Som utløseren: en ny ordinær revisjon bare når det andre ser, endres, og en ny fritaksrevisjon bare med fritaket.
        const sammeInnhold =
          samme && (har.entry.note ?? '') === (entry.note ?? '') && JSON.stringify(har.entry.time ?? null) === JSON.stringify(entry.time ?? null)
        const revisjon = sammeInnhold ? har.revisjon : ++db.sisteRevisjon
        const fritakRevisjon = !samme || !!har.entry.exempt !== fritak ? ++db.sisteFritak : har.fritakRevisjon
        db.celler.set(k, { entry, revisjon, fritakRevisjon })
        const oppforing = les(k)
        return { personId: e.medarbeider, date: e.dato, oppforing, alle: [oppforing] }
      })
    },
  }
})

// Som `personal_gjenopprett_serieforekomst`: knytter registreringen til serien igjen, med en ny revisjon.
vi.mock('../../personal/gjentakelse/statusserieapi', async (original) => ({
  ...(await original<typeof import('../../personal/gjentakelse/statusserieapi')>()),
  gjenopprettForekomst: async (_fm: string, serie: string, dato: string, revisjon: number) => {
    db.gjenopprettet.push({ serie, dato, revisjon })
    if (db.gjenopprettFeil) throw new Error(db.gjenopprettFeil)
    const [k, c] = [...db.celler.entries()].find(([, x]) => x.entry.date === dato)!
    if (c.revisjon !== revisjon) throw new Error('Kalenderen er endret av en annen.')
    const ny = { ...c, entry: { ...c.entry, series: serie }, revisjon: ++db.sisteRevisjon }
    db.celler.set(k, ny)
    const oppforing = { entry: structuredClone(ny.entry), versjon: { revisjon: ny.revisjon } }
    return [{ personId: ny.entry.personId, date: dato, oppforing, alle: [oppforing] }]
  },
}))

// Kladden: ingen, og alt er publisert. Kladdlaget prøves for seg (`kladdlag.test.tsx`).
// En vaktplanansvarligs endring går gjennom `personal_endre_kalender_med_kladd`; uten kladd er den
// den samme endringen i kalenderen.
vi.mock('../../personal/kalender/kladd', async (original) => {
  const { endreKalender } = await import('../../personal/kalender/api')
  const ingenKladd = () => ({ publisertTil: db.publisertTil, kladd: null, sistePublisering: null })
  return {
    ...(await original<typeof import('../../personal/kalender/kladd')>()),
    hentKladd: async () => ingenKladd(),
    endreKalenderMedKladd: async (fm: string, endringer: Endring[], ut: readonly unknown[], inn: readonly unknown[]) => {
      expect([...ut, ...inn]).toEqual([])
      return { celler: await endreKalender(fm, endringer), kladd: ingenKladd() }
    },
  }
})

// Grunnlaget for siden (`Personalside`): rollen databasen gir nå, eller en feil som når nettet svikter.
vi.mock('../../personal/grunnlag', async (original) => {
  const ekte = await original<typeof import('../../personal/grunnlag')>()
  return {
    ...ekte,
    hentGrunnlag: async () => {
      db.grunnlagskall += 1
      if (db.grunnlagsfeil) {
        db.grunnlagsfeil -= 1
        throw new Error('Nettet svikter.')
      }
      return ekte.lesGrunnlag(svarFra(grunnlag(db.rolle)))
    },
  }
})

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { Personalside } = await import('../../personal/Personalside')
const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')
const { Kalender } = await import('../../personal/kalender/Kalender')
const { Meldinger } = await import('../../personal/kalender/deler')
const { ShortcutVisibilityProvider } = await import('../../hooks/useShortcutVisibility')
const { OMRADETRYKK } = await import('../../personal/kalender/omradetrykk')

const I_DAG = '2026-12-01'
const MANED = { fra: '2026-12-01', til: '2026-12-31' }

/** Periodene følger `aktivFra`/`aktivTil`, som `personal.perioder_json` for en syntetisk medarbeider. */
function medarbeider(id: string, aktiv: Partial<Pick<Medarbeider, 'aktivFra' | 'aktivTil'>> = {}): Medarbeider {
  const aktivFra = aktiv.aktivFra ?? '2026-01-01'
  const aktivTil = aktiv.aktivTil ?? null
  return {
    id,
    navn: `Syntetisk ${id}`,
    stilling: 'lis',
    syntetisk: true,
    aktivFra,
    aktivTil,
    perioder: [{ fra: aktivFra, til: aktivTil }],
    revisjon: 1,
    vaktandel: { ordinary: [], temporary: [] },
    kvalifikasjoner: [{ status: S.duty1, fra: '2026-01-01', til: null }],
    ny: false,
  }
}

function grunnlag(rolle: Role, meg: string | null = null): Kalendergrunnlag {
  return {
    iDag: I_DAG,
    rolle,
    meg,
    enhet: { id: 'sandkasse', name: 'Sandkasse', workYearStartMonth: 1, timeZone: 'Europe/Oslo', hideWeekendsByDefault: false },
    kategorier: [{ id: 'lis', name: 'LIS', short: 'LIS' }],
    regelsett: [{ ...defaultRuleSet(), version: 1 }],
    // b er kvalifisert for Vakt 1 først fra 2. desember.
    medarbeidere: [medarbeider('a'), { ...medarbeider('b'), kvalifikasjoner: [{ status: S.duty1, fra: '2026-12-02', til: null }] }],
    // Alt er publisert: kladden prøves i egne tester.
    publisertTil: '2099-12-31',
  }
}

/** Grunnlaget slik `personal_grunnlag` svarer med det. */
function svarFra(g: Kalendergrunnlag): Record<string, unknown> {
  return {
    rolle: g.rolle,
    i_dag: g.iDag,
    meg: g.meg,
    enhet: g.enhet,
    kategorier: g.kategorier,
    regelsett: g.regelsett,
    publisertTil: g.publisertTil,
    medarbeidere: g.medarbeidere.map((m) => ({
      id: m.id,
      navn: m.navn,
      stilling: m.stilling,
      syntetisk: m.syntetisk,
      aktiv_fra: m.aktivFra,
      aktiv_til: m.aktivTil,
      perioder: m.perioder,
      revisjon: m.revisjon,
      vaktandel: m.vaktandel,
      kvalifikasjoner: m.kvalifikasjoner,
      ny: m.ny,
    })),
  }
}

function lagret(personId: string, date: string, statusId: string, revisjon = 1) {
  const entry: CalendarEntry = { id: `db-${db.nesteId++}`, personId, date, statusId, ruleVersion: 1 }
  db.celler.set(`${date}|${personId}`, { entry, revisjon, fritakRevisjon: ++db.sisteFritak })
  db.sisteRevisjon = Math.max(db.sisteRevisjon, revisjon)
}

/** En annen lokal administrator gir eller fjerner fritaket, som i databasen: ny fritaksrevisjon, samme ordinære revisjon. */
function fritakFraAnnen(personId: string, date: string, fritak: boolean) {
  const c = db.celler.get(`${date}|${personId}`)!
  const { exempt: _, ...uten } = c.entry
  db.celler.set(`${date}|${personId}`, { ...c, entry: { ...uten, ...(fritak ? { exempt: true } : {}) }, fritakRevisjon: ++db.sisteFritak })
}

async function vis(rolle: Role, meg: string | null = null, { hentet = true, meldinger = false } = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Kalenderdata fagmiljo="sandkasse" grunnlag={grunnlag(rolle, meg)} hentGrunnlag={hentGrunnlag}>
      {children}
      {meldinger ? <Meldinger /> : null}
    </Kalenderdata>
  )
  const r = renderHook(() => useKalender(), { wrapper })
  act(() => r.result.current.vis(MANED.fra, MANED.til))
  if (hentet) await waitFor(() => expect(r.result.current.hentet(MANED.fra, MANED.til)).toBe(true))
  return r
}

/** Som `vis`, men rollen kan byttes med `bytt`, som når grunnlaget hentes på nytt med en annen rolle. */
async function visMedBytte(rolle: Role) {
  const grunnlagene = new Map<Role, Kalendergrunnlag>()
  const lest = (x: Role) => grunnlagene.get(x) ?? grunnlagene.set(x, grunnlag(x)).get(x)!
  let naa = rolle
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Kalenderdata fagmiljo="sandkasse" grunnlag={lest(naa)} hentGrunnlag={hentGrunnlag}>
      {children}
    </Kalenderdata>
  )
  const r = renderHook(() => useKalender(), { wrapper })
  const vist = () => act(() => r.result.current.vis(MANED.fra, MANED.til))
  vist()
  await waitFor(() => expect(r.result.current.hentet(MANED.fra, MANED.til)).toBe(true))
  const bytt = async (x: Role) => {
    naa = x
    r.rerender()
    vist()
    await waitFor(() => expect([r.result.current.role, r.result.current.hentet(MANED.fra, MANED.til)]).toEqual([x, true]))
  }
  return { r, bytt }
}

/** Holder lagringene tilbake til `slipp()`. */
function holdLagring() {
  let slipp = () => {}
  db.ventEndring = new Promise<void>((ok) => (slipp = ok))
  return () => {
    db.ventEndring = null
    slipp()
  }
}

/** Henter grunnlaget på nytt; svarer som `useHenting` om hentingen ble det som vises. */
const hentGrunnlag = vi.fn(async () => true)

const celle = (s: PlannerState, personId: string, date: string) => s.entries.find((e) => e.personId === personId && e.date === date)

/** Setter en status med domenekommandoen, som visningene gjør. */
function satt(s: PlannerState, personId: string, date: string, statusId: string): PlannerState {
  const r = setStatus(s, 'planner', { personId, date, statusId })
  expect(r.applied).toBe(true)
  return r.state
}

beforeEach(async () => {
  await nullstillMellomlageret()
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T10:00:00+01:00'))
  db.celler.clear()
  db.hentinger = []
  db.endringer = []
  db.nesteId = 1
  db.sisteRevisjon = 0
  db.sisteFritak = 1000
  db.medFritak = false
  db.ventEndring = null
  db.vent = null
  db.gjenopprettet = []
  db.gjenopprettFeil = null
  db.feil.clear()
  db.rolle = 'localAdmin'
  db.grunnlagskall = 0
  db.grunnlagsfeil = 0
  db.publisertTil = '2099-12-31'
  hentGrunnlag.mockClear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= function () {}
})

/** Ruten for medarbeideren og dagen i kalenderen som vises. */
const rute = (personId: string, dag: string) => document.querySelector<HTMLElement>(`button[data-mal-person="${personId}"][data-mal-dato="${dag}"]`)!

describe('endringer, angre og gjør om (A-ANG-01–03, K-DAT-2)', () => {
  it('viser endringen med en gang, sender den med revisjonen og angrer og gjør om med nye revisjoner', async () => {
    lagret('a', '2026-12-03', S.away, 5)
    const r = await vis('planner')
    let ok: Promise<boolean>
    act(() => {
      ok = r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))
    })
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.vacation)
    await act(async () => expect(await ok!).toBe(true))
    expect(db.endringer.at(-1)).toEqual([{ medarbeider: 'a', dato: '2026-12-03', revisjon: 5, status: S.vacation, tid: null, merknad: null }])
    expect(r.result.current.undoLabel).toBe('Ferie')

    await act(async () => r.result.current.undo())
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.away))
    expect(db.endringer.at(-1)![0]).toMatchObject({ revisjon: 6, status: S.away })
    await waitFor(() => expect(r.result.current.redoLabel).toBe('Ferie'))

    await act(async () => r.result.current.redo())
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.vacation))
    expect(db.endringer.at(-1)![0]).toMatchObject({ revisjon: 7, status: S.vacation })
    // Ingen melding for vellykkede endringer (personal-design.md §2).
    expect(r.result.current.toasts).toEqual([])
  })

  it('lar en vakt stoppe en overgang før den sendes, også Angre og Gjør om (#1044)', async () => {
    lagret('a', '2026-12-03', S.away, 5)
    const r = await vis('planner')
    const sett: { for: string[]; etter: string[] }[] = []
    let svar: boolean | Promise<boolean> = true
    const fjern = r.result.current.vaktOvergang((celler) => {
      sett.push(...celler.map((c) => ({ for: c.for.map((e) => e.statusId), etter: c.etter.map((e) => e.statusId) })))
      return svar
    })
    await act(async () => expect(await r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))).toBe(true))
    expect(sett).toEqual([{ for: [S.away], etter: [S.vacation] }])
    const sendt = db.endringer.length

    // Vakten sier nei: ingenting sendes, verken en ny endring eller Angre.
    svar = Promise.resolve(false)
    await act(async () => expect(await r.result.current.commit('Borte', satt(r.result.current.state, 'a', '2026-12-03', S.away))).toBe(false))
    await act(async () => r.result.current.undo())
    expect(sett.at(-1)).toEqual({ for: [S.vacation], etter: [S.away] })
    expect(db.endringer).toHaveLength(sendt)
    expect(r.result.current.undoLabel).toBe('Ferie')

    // Med ja går Angre og Gjør om gjennom, og vakten ser hver av dem.
    svar = Promise.resolve(true)
    await act(async () => r.result.current.undo())
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.away))
    await waitFor(() => expect(r.result.current.redoLabel).toBe('Ferie'))
    await act(async () => r.result.current.redo())
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.vacation))
    expect(sett.at(-1)).toEqual({ for: [S.away], etter: [S.vacation] })
    fjern()
  })

  it('angre av en endring i en forekomst gir cellen innholdet tilbake og knytter den til serien igjen (#701, A2)', async () => {
    lagret('a', '2026-12-03', S.away, 5)
    db.celler.get('2026-12-03|a')!.entry.series = 's1'
    const r = await vis('planner')
    await act(async () => expect(await r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))).toBe(true))
    // Serveren løsriver cellen fra serien («Bare denne dagen»).
    expect(db.celler.get('2026-12-03|a')?.entry.series).toBeUndefined()
    await act(async () => r.result.current.undo())
    await waitFor(() => expect(db.gjenopprettet).toEqual([{ serie: 's1', dato: '2026-12-03', revisjon: 7 }]))
    expect(db.celler.get('2026-12-03|a')?.entry).toMatchObject({ statusId: S.away, series: 's1' })
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.series).toBe('s1'))
    // Gjør om løsriver den igjen, uten noe nytt kall til serien.
    await waitFor(() => expect(r.result.current.redoLabel).toBe('Ferie'))
    await act(async () => r.result.current.redo())
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.vacation))
    expect(db.gjenopprettet).toHaveLength(1)
  })

  it('angre sier fra når forekomsten ikke lar seg knytte til serien igjen (#1107)', async () => {
    lagret('a', '2026-12-03', S.away, 5)
    db.celler.get('2026-12-03|a')!.entry.series = 's1'
    const r = await vis('planner')
    await act(async () => expect(await r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))).toBe(true))
    db.gjenopprettFeil = 'Datoen kan ikke knyttes til gjentakelsen igjen.'
    await act(async () => r.result.current.undo())
    // Innholdet er tilbake, men dagen står utenfor serien: det skal brukeren få vite.
    await waitFor(() => expect(db.celler.get('2026-12-03|a')?.entry.statusId).toBe(S.away))
    await waitFor(() =>
      expect(r.result.current.toasts.map((t) => [t.message, t.tone])).toEqual([['Dagen kunne ikke knyttes til perioden eller gjentakelsen igjen, og står som en egen status: Datoen kan ikke knyttes til gjentakelsen igjen.', 'error']]),
    )
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.series).toBeUndefined()
  })

  describe('«Fjern unntak» i en fraværsperiode (`knytt`, #843)', () => {
    /** Cellen med periodens status og serien, som `useCelleendring().knytt` gir den. */
    const knyttet = (s: PlannerState, statusId: string) => {
      const n = satt(s, 'a', '2026-12-03', statusId)
      return { ...n, entries: n.entries.map((e) => (e.personId === 'a' && e.date === '2026-12-03' ? { ...e, series: 's1' } : e)) }
    }

    it('lagrer statusen og knytter dagen til perioden igjen med revisjonen den fikk', async () => {
      lagret('a', '2026-12-03', S.homeOffice, 5)
      const r = await vis('planner')
      await act(async () => expect(await r.result.current.commit('Ferie: unntak fjernet', knyttet(r.result.current.state, S.vacation), undefined, undefined, undefined, { knytt: true })).toBe(true))
      expect(db.gjenopprettet).toEqual([{ serie: 's1', dato: '2026-12-03', revisjon: 6 }])
      await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')).toMatchObject({ statusId: S.vacation, series: 's1' }))
    })

    it('knytter også en dag som alt har periodens innhold, uten noen endring av cellen', async () => {
      lagret('a', '2026-12-03', S.vacation, 5)
      const r = await vis('planner')
      await act(async () => expect(await r.result.current.commit('Ferie: unntak fjernet', knyttet(r.result.current.state, S.vacation), undefined, undefined, undefined, { knytt: true })).toBe(true))
      expect(db.endringer).toEqual([])
      expect(db.gjenopprettet).toEqual([{ serie: 's1', dato: '2026-12-03', revisjon: 5 }])
      await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.series).toBe('s1'))
    })

    it('sier fra når dagen ikke kan knyttes til perioden, og en vanlig endring prøver aldri', async () => {
      lagret('a', '2026-12-03', S.homeOffice, 5)
      db.gjenopprettFeil = 'Datoen kan ikke knyttes til gjentakelsen igjen.'
      const r = await vis('planner')
      await act(async () => expect(await r.result.current.commit('Ferie: unntak fjernet', knyttet(r.result.current.state, S.vacation), undefined, undefined, undefined, { knytt: true })).toBe(true))
      await waitFor(() => expect(r.result.current.toasts.map((t) => t.message)).toEqual(['Dagen kunne ikke knyttes til perioden igjen: Datoen kan ikke knyttes til gjentakelsen igjen.']))
      db.gjenopprettet = []
      await act(async () => expect(await r.result.current.commit('Borte', knyttet(r.result.current.state, S.away))).toBe(true))
      expect(db.gjenopprettet).toEqual([])
    })
  })

  it('sender ingenting når ingenting er endret', async () => {
    const r = await vis('planner')
    await act(async () => expect(await r.result.current.commit('Ingenting', r.result.current.state)).toBe(true))
    expect(db.endringer).toEqual([])
  })
})

type Kilde = Awaited<ReturnType<typeof vis>>

describe('«Angre» i en melding gjelder bare endringen meldingen er om (A-ANG-01, A-FLY-06)', () => {
  const UDEKKET = { tekst: 'Vakt 1 3. des blir udekket.', tone: 'warning' as const }
  const angreKnapper = () => screen.queryAllByRole('button', { name: 'Angre' })
  const melding = () => screen.getByText(UDEKKET.tekst).closest('.kmelding') as HTMLElement

  it('varselet kommer når endringen er lagret, og «Angre» i det forsvinner når en ny endring er gjort', async () => {
    lagret('a', '2026-12-03', S.duty1)
    const r = await vis('planner', null, { meldinger: true })
    const slipp = holdLagring()
    let ok: Promise<boolean>
    act(() => {
      ok = r.result.current.commit('Borte', satt(r.result.current.state, 'a', '2026-12-03', S.away), undefined, UDEKKET)
    })
    // Ikke noe varsel før databasen har tatt imot endringen.
    expect(screen.queryByText(UDEKKET.tekst)).toBeNull()
    slipp()
    await act(async () => expect(await ok!).toBe(true))
    expect(within(melding()).getByRole('button', { name: 'Angre' })).toBeTruthy()

    await gjor(r, 'Ferie', (s) => satt(s, 'b', '2026-12-04', S.vacation))
    // Varselet står, men angre derfra ville nå angret Ferie: knappen er borte.
    expect(melding()).toBeTruthy()
    expect(angreKnapper()).toEqual([])
    // Også et klikk som rakk å komme før knappen forsvant, angrer ingenting.
    act(() => r.result.current.angreFra(r.result.current.toasts[0]!.id))
    expect([iDb('a', '2026-12-03'), iDb('b', '2026-12-04')]).toEqual([S.away, S.vacation])
    expect(db.endringer).toHaveLength(2)
    expect(r.result.current.undoLabel).toBe('Ferie')
  })

  it('«Angre» i varselet angrer nettopp den endringen, og bare én gang', async () => {
    lagret('a', '2026-12-03', S.duty1)
    const r = await vis('planner', null, { meldinger: true })
    await gjor(r, 'Ferie', (s) => satt(s, 'b', '2026-12-04', S.vacation))
    await act(async () => {
      await r.result.current.commit('Borte', satt(r.result.current.state, 'a', '2026-12-03', S.away), undefined, UDEKKET)
    })
    const u = userEvent.setup()
    await u.click(within(melding()).getByRole('button', { name: 'Angre' }))
    await waitFor(() => expect(iDb('a', '2026-12-03')).toBe(S.duty1))
    expect(iDb('b', '2026-12-04')).toBe(S.vacation)
    expect(screen.queryByText(UDEKKET.tekst)).toBeNull()
    await waitFor(() => expect([r.result.current.undoLabel, r.result.current.redoLabel]).toEqual(['Ferie', 'Borte']))
  })

  it('en endring som avvises, gir bare feilen: ikke varselet, og ingen «Angre» for en tidligere endring', async () => {
    lagret('a', '2026-12-03', S.duty1)
    const r = await vis('planner', null, { meldinger: true })
    await gjor(r, 'Ferie', (s) => satt(s, 'b', '2026-12-04', S.vacation))
    // En annen har endret vakten siden den ble hentet.
    db.celler.get('2026-12-03|a')!.revisjon = ++db.sisteRevisjon
    await act(async () => {
      const ok = await r.result.current.commit('Borte', satt(r.result.current.state, 'a', '2026-12-03', S.away), undefined, UDEKKET)
      expect(ok).toBe(false)
    })
    expect(screen.queryByText(UDEKKET.tekst)).toBeNull()
    expect(screen.getByText('Cellen er endret av en annen. Kalenderen hentes på nytt.')).toBeTruthy()
    expect(angreKnapper()).toEqual([])
    expect(r.result.current.undoLabel).toBe('Ferie')
  })

  it('en avvist endring nummer to tar ikke «Angre» fra varselet om den første', async () => {
    lagret('a', '2026-12-03', S.duty1)
    lagret('b', '2026-12-04', S.away)
    const r = await vis('planner', null, { meldinger: true })
    await act(async () => {
      await r.result.current.commit('Borte', satt(r.result.current.state, 'a', '2026-12-03', S.away), undefined, UDEKKET)
    })
    db.celler.get('2026-12-04|b')!.revisjon = ++db.sisteRevisjon
    await act(async () => {
      expect(await r.result.current.commit('Ferie', satt(r.result.current.state, 'b', '2026-12-04', S.vacation))).toBe(false)
    })
    expect(within(melding()).getByRole('button', { name: 'Angre' })).toBeTruthy()
    expect(r.result.current.undoLabel).toBe('Borte')
  })
})

/** Statusen i databasen for cellen, eller `null`. */
const iDb = (personId: string, date: string) => db.celler.get(`${date}|${personId}`)?.entry.statusId ?? null

/** Lagrer en endring regnet ut fra det som vises, og venter på svaret. */
async function gjor(r: Kilde, label: string, endre: (s: PlannerState) => PlannerState) {
  await act(async () => expect(await r.result.current.commit(label, endre(r.result.current.state))).toBe(true))
}

/** Angrer eller gjør om, og venter til databasen og historien har det forventede. */
async function steg(r: Kilde, hva: 'undo' | 'redo', forventet: Record<string, string | null>, etiketter: { undo: string | null; redo: string | null }) {
  act(() => r.result.current[hva]())
  await waitFor(() => {
    for (const [k, status] of Object.entries(forventet)) expect(iDb(...(k.split('|') as [string, string]))).toBe(status)
    expect([r.result.current.undoLabel, r.result.current.redoLabel]).toEqual([etiketter.undo, etiketter.redo])
  })
  expect(r.result.current.toasts).toEqual([])
}

describe('flere angre og gjør om etter hverandre (A-ANG-01, K-DAT-4)', () => {
  it('angrer og gjør om to endringer av samme celle, hver med revisjonen den forrige ga', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    await gjor(r, 'Ferie', (s) => satt(s, 'a', '2026-12-03', S.vacation))
    await gjor(r, 'Hjemmekontor', (s) => satt(s, 'a', '2026-12-03', S.homeOffice))
    expect(db.celler.get('2026-12-03|a')!.revisjon).toBe(3)

    await steg(r, 'undo', { 'a|2026-12-03': S.vacation }, { undo: 'Ferie', redo: 'Hjemmekontor' })
    await steg(r, 'undo', { 'a|2026-12-03': S.away }, { undo: null, redo: 'Ferie' })
    await steg(r, 'redo', { 'a|2026-12-03': S.vacation }, { undo: 'Ferie', redo: 'Hjemmekontor' })
    await steg(r, 'redo', { 'a|2026-12-03': S.homeOffice }, { undo: 'Hjemmekontor', redo: null })
    // Hvert steg er sendt med revisjonen det forrige ga, og ingen er avvist.
    expect(db.endringer.slice(2).map((e) => [e[0]!.revisjon, e[0]!.status])).toEqual([
      [3, S.vacation],
      [4, S.away],
      [5, S.vacation],
      [6, S.homeOffice],
    ])
  })

  it('angrer og gjør om endringer av flere celler som overlapper', async () => {
    const r = await vis('planner')
    await gjor(r, 'Ferie to dager', (s) => satt(satt(s, 'a', '2026-12-03', S.vacation), 'a', '2026-12-04', S.vacation))
    await gjor(r, 'Bytte', (s) => satt(satt(s, 'a', '2026-12-04', S.homeOffice), 'b', '2026-12-04', S.away))
    const alle = (a3: string | null, a4: string | null, b4: string | null) => ({ 'a|2026-12-03': a3, 'a|2026-12-04': a4, 'b|2026-12-04': b4 })

    await steg(r, 'undo', alle(S.vacation, S.vacation, null), { undo: 'Ferie to dager', redo: 'Bytte' })
    await steg(r, 'undo', alle(null, null, null), { undo: null, redo: 'Ferie to dager' })
    await steg(r, 'redo', alle(S.vacation, S.vacation, null), { undo: 'Ferie to dager', redo: 'Bytte' })
    await steg(r, 'redo', alle(S.vacation, S.homeOffice, S.away), { undo: 'Bytte', redo: null })
  })

  it('angrer og gjør ikke om over en annens endring mellom stegene', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    await gjor(r, 'Ferie', (s) => satt(s, 'a', '2026-12-03', S.vacation))
    await gjor(r, 'Hjemmekontor', (s) => satt(s, 'a', '2026-12-03', S.homeOffice))
    await steg(r, 'undo', { 'a|2026-12-03': S.vacation }, { undo: 'Ferie', redo: 'Hjemmekontor' })
    // En annen skriver en merknad i cellen, og dørklokken henter den.
    db.sisteRevisjon += 1
    db.celler.set('2026-12-03|a', { ...db.celler.get('2026-12-03|a')!, entry: { ...db.celler.get('2026-12-03|a')!.entry, note: 'Endret av en annen' }, revisjon: db.sisteRevisjon })
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.note).toBe('Endret av en annen'))
    const sendt = db.endringer.length
    act(() => r.result.current.undo())
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: '«Ferie» kan ikke angres: kalenderen er endret siden.' })
    act(() => r.result.current.redo())
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: '«Hjemmekontor» kan ikke gjøres om: kalenderen er endret siden.' })
    expect(db.endringer.length).toBe(sendt)
    expect([r.result.current.undoLabel, r.result.current.redoLabel]).toEqual([null, null])
    expect(db.celler.get('2026-12-03|a')!.entry).toMatchObject({ statusId: S.vacation, note: 'Endret av en annen' })
  })
})

describe('samtidige endringer (A-NY-12)', () => {
  it('overskriver aldri en annens endring: endringen avvises, forsvinner, og måneden hentes på nytt', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    // En annen endrer cellen imens.
    db.celler.get('2026-12-03|a')!.revisjon = 2
    const hentet = db.hentinger.length
    let ok: Promise<boolean>
    act(() => {
      ok = r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))
    })
    await act(async () => expect(await ok!).toBe(false))
    expect(db.celler.get('2026-12-03|a')!.entry.statusId).toBe(S.away)
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.away)
    expect(r.result.current.toasts.map((t) => [t.tone, t.message])).toEqual([['error', 'Cellen er endret av en annen. Kalenderen hentes på nytt.']])
    await waitFor(() => expect(db.hentinger.length).toBeGreaterThan(hentet))
    expect(r.result.current.undoLabel).toBeNull()
  })

  it('en endring regnet ut før en annens endring kom inn, sender bare sin egen celle', async () => {
    const r = await vis('planner')
    const for_ = r.result.current.state
    // En annen setter en status, og dørklokken ringer før endringen her lagres.
    lagret('b', '2026-12-08', S.away, 3)
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-08')?.statusId).toBe(S.away))
    await act(async () => expect(await r.result.current.commit('Ferie', satt(for_, 'a', '2026-12-09', S.vacation), for_)).toBe(true))
    expect(db.endringer.at(-1)!.map((e) => [e.medarbeider, e.dato, e.status])).toEqual([['a', '2026-12-09', S.vacation]])
    expect(db.celler.get('2026-12-08|b')?.entry.statusId).toBe(S.away)
    expect(celle(r.result.current.state, 'b', '2026-12-08')?.statusId).toBe(S.away)
  })

  it('sender en endring av samme celle med revisjonen brukeren så, også når dørklokken har hentet en nyere', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    const for_ = r.result.current.state
    const ferie = satt(for_, 'a', '2026-12-03', S.vacation)
    // En annen endrer den samme cellen til Hjemmekontor, og dørklokken henter revisjon 2 før endringen her sendes.
    db.celler.set('2026-12-03|a', { ...db.celler.get('2026-12-03|a')!, entry: { ...db.celler.get('2026-12-03|a')!.entry, statusId: S.homeOffice }, revisjon: 2 })
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
    })
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.homeOffice))
    await act(async () => expect(await r.result.current.commit('Ferie', ferie, for_)).toBe(false))
    expect(db.endringer.at(-1)![0]).toMatchObject({ revisjon: 1, status: S.vacation })
    expect(db.celler.get('2026-12-03|a')!.entry.statusId).toBe(S.homeOffice)
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: 'Cellen er endret av en annen. Kalenderen hentes på nytt.' })
  })

  it('sender flere egne endringer av samme celle etter hverandre med revisjonene de forrige ga', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    let forste: Promise<boolean>, andre: Promise<boolean>
    act(() => {
      forste = r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))
    })
    // Den andre regnes ut fra det den første viser, før den første er lagret.
    act(() => {
      andre = r.result.current.commit('Hjemmekontor', satt(r.result.current.state, 'a', '2026-12-03', S.homeOffice))
    })
    await act(async () => {
      expect(await forste!).toBe(true)
      expect(await andre!).toBe(true)
    })
    expect(db.endringer.slice(-2).map((e) => [e[0]!.revisjon, e[0]!.status])).toEqual([
      [1, S.vacation],
      [2, S.homeOffice],
    ])
    expect(db.celler.get('2026-12-03|a')).toMatchObject({ revisjon: 3, entry: { statusId: S.homeOffice } })
  })

  it.each([
    ['en celle med status', true],
    ['en tom celle', false],
  ])('avviser en endring regnet ut fra et eldre grunnlag selv om en nyere egen endring av %s venter i køen', async (_navn, medStatus) => {
    if (medStatus) lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    const gammel = r.result.current.state
    // En annen setter Hjemmekontor, og dørklokken henter den.
    lagret('a', '2026-12-03', S.homeOffice, 2)
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.homeOffice))
    // En ny egen endring fra det som vises nå, med svaret holdt tilbake ...
    let slipp = () => {}
    db.ventEndring = new Promise<void>((ok) => (slipp = ok))
    let ny: Promise<boolean>, foreldet: Promise<boolean>
    act(() => {
      ny = r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-03', S.vacation))
    })
    // ... og så en endring regnet ut fra grunnlaget før den andres endring.
    act(() => {
      foreldet = r.result.current.commit('Vakt 1', satt(gammel, 'a', '2026-12-03', S.duty1), gammel)
    })
    db.ventEndring = null
    await act(async () => {
      slipp()
      expect(await ny!).toBe(true)
      expect(await foreldet!).toBe(false)
    })
    expect(db.endringer.map((e) => [e[0]!.revisjon, e[0]!.status])).toEqual([
      [2, S.vacation],
      [medStatus ? 1 : null, S.duty1],
    ])
    expect(iDb('a', '2026-12-03')).toBe(S.vacation)
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: 'Cellen er endret av en annen. Kalenderen hentes på nytt.' })
  })

  it('angrer ikke over en annens senere endring', async () => {
    const r = await vis('planner')
    await act(async () => {
      await r.result.current.commit('Vakt 1', satt(r.result.current.state, 'a', '2026-12-04', S.duty1))
    })
    // En annen endrer cellen, og dørklokken ringer for måneden.
    db.celler.set('2026-12-04|a', { ...db.celler.get('2026-12-04|a')!, entry: { ...db.celler.get('2026-12-04|a')!.entry, note: 'Endret av en annen' }, revisjon: 9 })
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-04')?.note).toBe('Endret av en annen'))
    const sendt = db.endringer.length
    act(() => r.result.current.undo())
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: '«Vakt 1» kan ikke angres: kalenderen er endret siden.' })
    expect(db.endringer.length).toBe(sendt)
    expect(r.result.current.undoLabel).toBeNull()
  })
})

describe('bytte av rolle, fagmiljø eller «Vis som» (K-DAT-1, A-FRI-06)', () => {
  it('lar ikke et forsinket svar fra administratoren nå kalenderen etter at rollen er nedgradert', async () => {
    db.medFritak = true
    lagret('a', '2026-12-03', S.away, 1)
    const { r, bytt } = await visMedBytte('localAdmin')
    const borte = celle(r.result.current.state, 'a', '2026-12-03')!
    const slipp = holdLagring()
    let fritak: Promise<boolean>, neste: Promise<boolean>
    act(() => {
      fritak = r.result.current.commit('Vaktfritak gitt', setExemption(r.result.current.state, 'localAdmin', borte.id, true, I_DAG))
    })
    act(() => {
      neste = r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-04', S.vacation))
    })
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.exempt).toBe(true)
    await waitFor(() => expect(db.ventEndring).not.toBeNull())

    // Grunnlaget hentes på nytt med rollen planlegger, og måneden hentes for den nye rollen.
    await bytt('planner')
    expect(celle(r.result.current.state, 'a', '2026-12-03')).toMatchObject({ statusId: S.away })
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.exempt).toBeUndefined()

    // Det forsinkede svaret kommer, men bare den som alt var sendt, lagres; det som ventet, sendes ikke.
    await act(async () => {
      slipp()
      expect(await fritak!).toBe(false)
      expect(await neste!).toBe(false)
      await new Promise((ok) => setTimeout(ok, 50))
    })
    expect(db.endringer).toHaveLength(1)
    expect(db.celler.get('2026-12-03|a')?.entry.exempt).toBe(true)
    // Ingenting av det gamle svaret, køen, historien eller meldingene er med i den nye kalenderen.
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.exempt).toBeUndefined()
    expect(celle(r.result.current.state, 'a', '2026-12-04')).toBeUndefined()
    expect([r.result.current.undoLabel, r.result.current.redoLabel]).toEqual([null, null])
    expect(r.result.current.toasts).toEqual([])
  })

  it('lar ikke en forsinket henting fra før byttet skrive over det den nye kalenderen har hentet', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    const grunnlagene = new Map<Role, Kalendergrunnlag>([
      ['localAdmin', grunnlag('localAdmin')],
      ['reader', grunnlag('reader')],
    ])
    let naa: Role = 'localAdmin'
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Kalenderdata fagmiljo="sandkasse" grunnlag={grunnlagene.get(naa)!} hentGrunnlag={hentGrunnlag}>
        {children}
      </Kalenderdata>
    )
    const r = renderHook(() => useKalender(), { wrapper })
    act(() => r.result.current.vis(MANED.fra, MANED.til))
    // Den første hentingen har lest Borte og holdes tilbake; så endrer en annen cellen.
    await waitFor(() => expect(db.hentinger).toHaveLength(1))
    db.celler.set('2026-12-03|a', { ...db.celler.get('2026-12-03|a')!, entry: { ...db.celler.get('2026-12-03|a')!.entry, statusId: S.vacation }, revisjon: 2 })
    db.vent = null
    naa = 'reader'
    r.rerender()
    act(() => r.result.current.vis(MANED.fra, MANED.til))
    await waitFor(() => expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.vacation))
    await act(async () => {
      slipp()
      await new Promise((ok) => setTimeout(ok, 50))
    })
    expect(r.result.current.role).toBe('reader')
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.vacation)
  })
})

describe('egne statuser (K-TIL-6, K-DAT-4)', () => {
  it('lar en kollega sette sin egen Ferie fra i dag, men ikke andres, ikke tidligere dager og ikke vakt', async () => {
    const r = await vis('reader', 'a')
    await act(async () => {
      expect(await r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-02', S.vacation))).toBe(true)
    })
    expect(db.celler.get('2026-12-02|a')?.entry.statusId).toBe(S.vacation)
    const s = r.result.current.state
    expect(() => r.result.current.commit('Ferie', satt(s, 'b', '2026-12-02', S.vacation))).toThrow(DomainError)
    expect(() => r.result.current.commit('Ferie', satt(s, 'b', '2026-12-02', S.vacation))).toThrow('Du kan bare endre dine egne statuser.')
    expect(() =>
      r.result.current.commit('Ferie', { ...s, entries: [...s.entries, { id: 'x', personId: 'a', date: '2026-11-30', statusId: S.vacation, ruleVersion: 1 }] }),
    ).toThrow('Tidligere dager rettes av vaktplanansvarlig.')
    expect(() => r.result.current.commit('Vakt 1', satt(s, 'a', '2026-12-07', S.duty1))).toThrow('Vakter fordeles av vaktplanansvarlig.')
  })

  it('kan ikke angre en egen endring etter at dagen er blitt tidligere, også når siden står åpen over midnatt', async () => {
    const r = await vis('reader', 'a')
    await act(async () => {
      await r.result.current.commit('Ferie', satt(r.result.current.state, 'a', '2026-12-01', S.vacation))
    })
    expect(r.result.current.today).toBe('2026-12-01')
    // Bs kvalifikasjon begynner i morgen: listen skifter da (en kollega får ikke selve kvalifikasjonene, P7b).
    const skifter = () => r.result.current.state.peopleSchedule?.map((h) => h.effectiveFrom) ?? []
    expect(skifter()).toContain('2026-12-02')
    await act(async () => {
      vi.setSystemTime(new Date('2026-12-02T00:00:30+01:00'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(r.result.current.today).toBe('2026-12-02'))
    // Medarbeiderne regnes fra den nye dagen, og grunnlaget hentes på nytt.
    expect(r.result.current.state.peopleFrom).toBe('2026-12-02')
    expect(skifter()).not.toContain('2026-12-02')
    expect(hentGrunnlag).toHaveBeenCalledTimes(1)
    const sendt = db.endringer.length
    act(() => r.result.current.undo())
    expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error', message: '«Ferie» kan ikke angres: Tidligere dager rettes av vaktplanansvarlig.' })
    expect(db.endringer.length).toBe(sendt)
  })

  it('lar ikke en kollega fjerne en egen vakt', async () => {
    lagret('a', '2026-12-08', S.duty1)
    const r = await vis('reader', 'a')
    const vakt = celle(r.result.current.state, 'a', '2026-12-08')!
    const uten = removeEntry(r.result.current.state, 'planner', vakt.id, I_DAG).state
    expect(() => r.result.current.commit('Slett', uten)).toThrow('Du har en publisert vakt denne dagen. Bytte av vakt går via vaktplanansvarlig.')
  })
})

describe('dørklokken (K-KON-5)', () => {
  it('henter bare den måneden som ringer, og bare når den er hentet', async () => {
    const r = await vis('planner')
    const for_ = db.hentinger.length
    lagret('b', '2026-12-10', S.away)
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      db.ringer?.(2, { maned: '2027-05-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-10')?.statusId).toBe(S.away))
    expect(db.hentinger.slice(for_)).toEqual([MANED])
  })

  it('henter måneden igjen når den ringer mens den hentes, så et svar lest før endringen ikke blir stående', async () => {
    const r = await vis('planner')
    const for_ = db.hentinger.length
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
    })
    await waitFor(() => expect(db.hentinger.length).toBe(for_ + 1))
    // Hentingen har lest måneden; så endrer en annen den, og klokken ringer igjen.
    lagret('b', '2026-12-11', S.away)
    await act(async () => {
      db.ringer?.(2, { maned: '2026-12-01' })
      await new Promise((ok) => setTimeout(ok, 300))
    })
    expect(db.hentinger.length).toBe(for_ + 1)
    db.vent = null
    await act(async () => slipp())
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-11')?.statusId).toBe(S.away))
    expect(db.hentinger.slice(for_)).toEqual([MANED, MANED])
  })

  it('henter måneden som hentes, på nytt når kanalen kobles til igjen, så en endring mens den var nede ikke går tapt', async () => {
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    const r = await vis('planner', null, { hentet: false })
    await waitFor(() => expect(db.hentinger).toHaveLength(1))
    // Kanalen går ned, en annen lagrer uten at klokken når fram, og kanalen kobles til igjen før svaret.
    act(() => db.kanal?.('frakoblet'))
    lagret('b', '2026-12-15', S.away)
    await act(async () => {
      db.kanal?.('tilkoblet')
      await new Promise((ok) => setTimeout(ok, 300))
    })
    db.vent = null
    await act(async () => slipp())
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-15')?.statusId).toBe(S.away))
    expect(db.hentinger).toEqual([MANED, MANED])
  })

  it('henter det som er hentet, på nytt når kanalen først står etter hentingen, og grunnlaget med', async () => {
    const r = await vis('planner')
    expect(db.hentinger).toEqual([MANED])
    lagret('b', '2026-12-16', S.away)
    await act(async () => {
      db.kanal?.('tilkoblet')
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-16')?.statusId).toBe(S.away))
    expect(db.hentinger).toEqual([MANED, MANED])
    expect(hentGrunnlag).toHaveBeenCalledTimes(1)
  })

  it('henter ingenting etter at kalenderen er lukket, også når klokken nettopp ringte', async () => {
    const r = await vis('planner')
    act(() => db.ringer?.(1, { maned: '2026-12-01' }))
    r.unmount()
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 300))
    })
    expect(db.hentinger).toEqual([MANED])
  })

  it('mister ikke en ringing under den første hentingen av måneden', async () => {
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    const r = await vis('planner', null, { hentet: false })
    await waitFor(() => expect(db.hentinger).toHaveLength(1))
    lagret('b', '2026-12-14', S.away)
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await new Promise((ok) => setTimeout(ok, 300))
    })
    db.vent = null
    await act(async () => slipp())
    await waitFor(() => expect(celle(r.result.current.state, 'b', '2026-12-14')?.statusId).toBe(S.away))
    expect(db.hentinger).toEqual([MANED, MANED])
  })
})

describe('en henting som feiler eller ikke blir gjort (K-KON-5, A-NY-12)', () => {
  const DES = '2026-12-03'
  const MAR = '2027-03-10'
  const MAI = '2027-05-12'
  const maned = (dag: string) => ({ fra: `${dag.slice(0, 7)}-01`, til: endOfMonth(dag) })
  const vent = (ms: number) => act(async () => void (await new Promise((ok) => setTimeout(ok, ms))))
  /** En annen planlegger lagrer Ferie, med ny revisjon, uten at dørklokken når fram. */
  const ferieFraAnnen = (dag: string) => {
    const c = db.celler.get(`${dag}|a`)!
    db.celler.set(`${dag}|a`, { ...c, entry: { ...c.entry, statusId: S.vacation }, revisjon: ++db.sisteRevisjon })
  }
  const vist = (r: Kilde, dag: string) => celle(r.result.current.state, 'a', dag)?.statusId
  async function gaTil(r: Kilde, dag: string) {
    const { fra, til } = maned(dag)
    act(() => r.result.current.vis(fra, til))
    await waitFor(() => expect(r.result.current.hentet(fra, til)).toBe(true))
  }

  it('glemmer ikke en måned som ikke ble oppdatert ved tilkobling: den hentes når den vises, og andre hentinger friskmelder den ikke', async () => {
    for (const dag of [DES, MAR, MAI]) lagret('a', dag, S.away)
    const r = await vis('planner')
    await gaTil(r, MAR)
    await gaTil(r, MAI)
    await gaTil(r, DES)
    expect(db.hentinger).toEqual([MANED, maned(MAR), maned(MAI)])

    // Kanalen er nede mens en annen endrer mars og mai. Ved tilkoblingen hentes de tre samtidig (#898): desember og mai
    // lykkes, mars feiler (to ganger) og står igjen som utdatert, med det som vises.
    act(() => db.kanal?.('frakoblet'))
    ferieFraAnnen(MAR)
    ferieFraAnnen(MAI)
    db.feil.set(maned(MAR).fra, 2)
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(r.result.current.hentefeil).toBe('Kalenderen kunne ikke hentes. Prøv igjen.'))
    expect(r.result.current.foreldet).toBe(true)
    expect(new Set(db.hentinger.slice(3))).toEqual(new Set([MANED, maned(MAR), maned(MAI)]))
    expect([vist(r, MAR), vist(r, MAI)]).toEqual([S.away, S.vacation])

    // En vellykket henting av desember (dørklokken) friskmelder ikke mars.
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
    })
    await waitFor(() => expect(db.hentinger).toHaveLength(7))
    await vent(50)
    expect(r.result.current.hentefeil).not.toBeNull()

    // «Prøv igjen» mens desember vises, henter desember og mars, som ikke ble oppdatert; mars feiler igjen.
    act(() => r.result.current.provIgjen())
    await waitFor(() => expect(db.hentinger).toHaveLength(9))
    await waitFor(() => expect(r.result.current.hentefeil).not.toBeNull())
    expect(new Set(db.hentinger.slice(7))).toEqual(new Set([MANED, maned(MAR)]))
    // Ingen ny henting av seg selv.
    await vent(600)
    expect(db.hentinger).toHaveLength(9)
    expect([vist(r, MAR), vist(r, MAI)]).toEqual([S.away, S.vacation])

    // Mars hentes når den vises, uten ny ringing: endringen fra den andre vises. Mai er alt fersk.
    await gaTil(r, MAR)
    await waitFor(() => expect(vist(r, MAR)).toBe(S.vacation))
    await waitFor(() => expect(r.result.current.hentefeil).toBeNull())
    await gaTil(r, MAI)
    expect(db.hentinger.slice(9)).toEqual([maned(MAR)])
  })

  it('henter en måned som ikke ble oppdatert, ved «Prøv igjen» også når en annen måned vises', async () => {
    for (const dag of [DES, MAR]) lagret('a', dag, S.away)
    const r = await vis('planner')
    await gaTil(r, MAR)
    await gaTil(r, DES)
    ferieFraAnnen(MAR)
    db.feil.set(maned(MAR).fra, 1)
    await act(async () => {
      db.ringer?.(1, { maned: '2027-03-01' })
    })
    await waitFor(() => expect(r.result.current.hentefeil).not.toBeNull())
    act(() => r.result.current.provIgjen())
    await waitFor(() => expect(vist(r, MAR)).toBe(S.vacation))
    expect(r.result.current.hentefeil).toBeNull()
    expect(db.hentinger.slice(2)).toEqual([maned(MAR), MANED, maned(MAR)])
  })
})

describe('når sanntiden er nede (A-KAL-01, K-KON-5)', () => {
  const JAN = { fra: '2027-01-01', til: '2027-01-31' }
  const vent = (ms: number) => act(async () => void (await new Promise((ok) => setTimeout(ok, ms))))
  const ferieFraAnnen = (dag: string) => {
    const c = db.celler.get(`${dag}|a`)!
    db.celler.set(`${dag}|a`, { ...c, entry: { ...c.entry, statusId: S.vacation }, revisjon: ++db.sisteRevisjon })
  }

  const DES = '2026-12-03'
  const MAR = '2027-03-10'
  const MAI = '2027-05-12'
  const maned = (dag: string) => ({ fra: `${dag.slice(0, 7)}-01`, til: endOfMonth(dag) })
  async function gaTil(r: Kilde, dag: string) {
    const { fra, til } = maned(dag)
    act(() => r.result.current.vis(fra, til))
    await waitFor(() => expect(r.result.current.hentet(fra, til)).toBe(true))
  }
  /** Venter et løfte ut, som et kall som svarer når testen vil. */
  function holdt<T>() {
    let svar: (x: T) => void = () => {}
    const lofte = new Promise<T>((ok) => (svar = ok))
    return { lofte, svar }
  }
  afterEach(() => hentGrunnlag.mockImplementation(async () => true))

  it('en ringing for én måned friskmelder ikke de andre som ikke er hentet etter tilkoblingen', async () => {
    for (const dag of [DES, MAR, MAI]) lagret('a', dag, S.away)
    const r = await vis('planner')
    await gaTil(r, MAR)
    await gaTil(r, MAI)
    act(() => db.kanal?.('frakoblet'))
    ferieFraAnnen(MAR)
    ferieFraAnnen(MAI)
    // Ved tilkoblingen hentes desember, mars feiler og mai prøves ikke.
    db.feil.set(maned(MAR).fra, 1)
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(r.result.current.hentefeil).not.toBeNull())
    expect(r.result.current.sanntidNede).toBe(true)
    // En ringing for desember, og en for en måned som aldri er hentet.
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      db.ringer?.(2, { maned: '2027-09-01' })
      await new Promise((ok) => setTimeout(ok, 400))
    })
    expect(r.result.current.sanntidNede).toBe(true)
    // Når mars og mai er hentet, er alt oppdatert.
    act(() => r.result.current.provIgjen())
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    expect([celle(r.result.current.state, 'a', MAR)?.statusId, celle(r.result.current.state, 'a', MAI)?.statusId]).toEqual([S.vacation, S.vacation])
  })

  it('en langsom henting etter tilkoblingen holder beskjeden til den er ferdig, også når en annen måned ringer imens', async () => {
    lagret('a', DES, S.away)
    lagret('a', MAR, S.away)
    const r = await vis('planner')
    await gaTil(r, MAR)
    act(() => db.kanal?.('frakoblet'))
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    act(() => db.kanal?.('tilkoblet'))
    await vent(300)
    await act(async () => {
      db.ringer?.(1, { maned: '2027-09-01' })
      await new Promise((ok) => setTimeout(ok, 400))
    })
    expect(r.result.current.sanntidNede).toBe(true)
    db.vent = null
    await act(async () => slipp())
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
  })

  it('står når månedene er hentet, men grunnlaget ikke kunne hentes; «Prøv igjen» henter grunnlaget', async () => {
    const r = await vis('planner')
    act(() => db.kanal?.('frakoblet'))
    hentGrunnlag.mockImplementationOnce(async () => false)
    const kall = hentGrunnlag.mock.calls.length
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(hentGrunnlag.mock.calls.length).toBe(kall + 1))
    await waitFor(() => expect(db.hentinger.at(-1)).toEqual(MANED))
    await vent(300)
    expect(r.result.current.sanntidNede).toBe(true)
    // Ingenting prøves igjen av seg selv; siden låser kalenderen til grunnlaget er hentet (se under).
    await vent(600)
    expect(hentGrunnlag.mock.calls.length).toBe(kall + 1)
    act(() => r.result.current.provIgjen())
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    expect(r.result.current.hentefeil).toBeNull()
    expect(hentGrunnlag.mock.calls.length).toBe(kall + 2)
  })

  it('en endring av grunnlaget mens det hentes, gir en ny henting; svaret på den forrige avgjør ingenting', async () => {
    const r = await vis('planner')
    act(() => db.kanal?.('frakoblet'))
    const forste = holdt<boolean>()
    const andre = holdt<boolean>()
    hentGrunnlag.mockImplementationOnce(() => forste.lofte).mockImplementationOnce(() => andre.lofte)
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(db.hentinger.at(-1)).toEqual(MANED))
    await waitFor(() => expect(hentGrunnlag).toHaveBeenCalled())
    // Grunnlaget ringer mens det hentes: en ny henting, og den forrige blir forbigått (`useHenting` svarer false).
    await act(async () => {
      db.ringer?.(1, { maned: null })
      await new Promise((ok) => setTimeout(ok, 400))
    })
    await act(async () => forste.svar(false))
    expect(r.result.current.hentefeil).toBeNull()
    expect(r.result.current.sanntidNede).toBe(true)
    await act(async () => andre.svar(true))
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    expect(r.result.current.hentefeil).toBeNull()
  })

  it('sier fra når kanalen går ned; en vanlig henting friskmelder den ikke, men tilkobling og ny henting gjør', async () => {
    lagret('a', '2026-12-03', S.away)
    const r = await vis('planner')
    act(() => db.kanal?.('tilkoblet'))
    await vent(300)
    expect(r.result.current.sanntidNede).toBe(false)
    act(() => db.kanal?.('frakoblet'))
    expect(r.result.current.sanntidNede).toBe(true)
    // En annen endrer uten at klokken når fram; en henting av en annen måned lykkes, men kanalen er fortsatt nede.
    ferieFraAnnen('2026-12-03')
    act(() => r.result.current.vis(JAN.fra, JAN.til))
    await waitFor(() => expect(r.result.current.hentet(JAN.fra, JAN.til)).toBe(true))
    await vent(300)
    expect(r.result.current.sanntidNede).toBe(true)
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.away)
    const hentinger = db.hentinger.length

    // Ingen ny henting og ingen ny tilkobling av seg selv mens den er nede.
    await vent(600)
    expect(db.hentinger).toHaveLength(hentinger)

    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.vacation)
  })

  it('sier fra når kanalen ikke kommer opp første gang', async () => {
    const r = await vis('planner')
    expect(r.result.current.sanntidNede).toBe(false)
    act(() => db.kanal?.('frakoblet'))
    expect(r.result.current.sanntidNede).toBe(true)
  })

  it('står når hentingen etter tilkoblingen feiler, og går bort når «Prøv igjen» lykkes med kanalen oppe', async () => {
    lagret('a', '2026-12-03', S.away)
    const r = await vis('planner')
    act(() => db.kanal?.('frakoblet'))
    ferieFraAnnen('2026-12-03')
    db.feil.set(MANED.fra, 1)
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(r.result.current.hentefeil).not.toBeNull())
    expect(r.result.current.sanntidNede).toBe(true)
    act(() => r.result.current.provIgjen())
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    expect(celle(r.result.current.state, 'a', '2026-12-03')?.statusId).toBe(S.vacation)
  })

  it('en henting som begynte før tilkoblingen, friskmelder den ikke', async () => {
    const r = await vis('planner')
    act(() => db.kanal?.('frakoblet'))
    let slipp = () => {}
    db.vent = new Promise<void>((ok) => (slipp = ok))
    act(() => r.result.current.vis(JAN.fra, JAN.til))
    await waitFor(() => expect(db.hentinger.at(-1)).toEqual(JAN))
    // Kanalen kommer opp mens januar hentes; svaret som er underveis, kan være lest før en endring.
    act(() => db.kanal?.('tilkoblet'))
    await vent(300)
    db.vent = null
    await act(async () => slipp())
    await waitFor(() => expect(r.result.current.sanntidNede).toBe(false))
    // Januar er hentet på nytt etter tilkoblingen, ikke bare godtatt fra svaret som var underveis.
    expect(db.hentinger.filter((h) => h.fra === JAN.fra).length).toBe(2)
  })
})

describe('når rollen ikke kan bekreftes på nytt (A-FRI-04, A-FRI-06, A-TIL-01, A-TIL-04)', () => {
  const FAGMILJO = { id: 'sandkasse', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'sandkasse' } as const
  const DES = '2026-12-03'
  const vent = (ms: number) => act(async () => void (await new Promise((ok) => setTimeout(ok, ms))))
  const iDb = (personId: string, dag: string) => db.celler.get(`${dag}|${personId}`)?.entry.statusId ?? null

  async function side() {
    render(<Personalside fagmiljo={FAGMILJO} onGaaTil={() => {}} onLukk={() => {}} onFinnesIkke={() => {}} />)
    await waitFor(() => expect(rute('a', DES)).not.toBeNull())
    await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
    return userEvent.setup()
  }
  const medarbeiderfanen = () => screen.queryByRole('link', { name: 'Medarbeidere' })
  const angre = () => screen.queryByRole('button', { name: /^Angre: / })
  const fritaksbryter = () => screen.queryByRole('switch', { name: 'Vaktfritak' }) as HTMLInputElement | null
  /** Setter en status i boblen, som gir en endring å angre. */
  async function settFerie(u: ReturnType<typeof userEvent.setup>, personId: string, dag: string) {
    await u.click(rute(personId, dag))
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Ferie/ }))
    await waitFor(() => expect(iDb(personId, dag)).toBe(S.vacation))
    await u.keyboard('{Escape}')
    await waitFor(() => expect(angre()).not.toBeNull())
  }
  /** Kanalen går ned, rollen endres i databasen imens, og kanalen kommer opp igjen; grunnlaget og desember feiler. */
  async function nedgraderMensNede(rolle: Role) {
    act(() => db.kanal?.('frakoblet'))
    db.rolle = rolle
    db.medFritak = false
    db.grunnlagsfeil = 1
    db.feil.set(MANED.fra, 1)
    const kall = db.grunnlagskall
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/kunne ikke bekreftes på nytt/))
    expect(db.grunnlagskall).toBe(kall + 1)
  }
  /** Ingenting fra den forrige rollen: ingen kalender, faner, boble, fritak, historikk eller meldinger. */
  function laast() {
    expect(rute('a', DES)).toBeNull()
    expect(document.querySelector('.kal')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fritaksbryter()).toBeNull()
    expect(medarbeiderfanen()).toBeNull()
    expect(screen.queryByRole('button', { name: /Angre|Gjør om|Velg flere/ })).toBeNull()
    expect(document.querySelector('.kmelding')).toBeNull()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  }
  async function provIgjen(u: ReturnType<typeof userEvent.setup>) {
    await u.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(rute('a', DES)).not.toBeNull())
    await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
  }

  it('kalenderen fra mellomlageret låses når grunnlaget ikke kan hentes på nytt ved retur (#898)', async () => {
    innlogget.id = 'testbruker'
    onTestFinished(() => void (innlogget.id = null))
    const u = await side()
    expect(medarbeiderfanen()).not.toBeNull()
    // Et sidebytte og tilbake: det som alt er hentet, vises med en gang, og grunnlaget hentes på nytt og feiler.
    cleanup()
    db.grunnlagsfeil = 1
    const kall = db.grunnlagskall
    render(<Personalside fagmiljo={FAGMILJO} onGaaTil={() => {}} onLukk={() => {}} onFinnesIkke={() => {}} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/kunne ikke bekreftes på nytt/))
    expect(db.grunnlagskall).toBe(kall + 1)
    laast()
    await provIgjen(u)
    expect(medarbeiderfanen()).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('en lokal administrator som er nedgradert mens kanalen var nede, ser verken fritakene, historikken eller fanene før den nye rollen er bekreftet', async () => {
    db.medFritak = true
    lagret('a', DES, S.away)
    fritakFraAnnen('a', DES, true)
    const u = await side()
    expect(medarbeiderfanen()).not.toBeNull()
    await u.click(rute('a', DES))
    expect(fritaksbryter()?.checked).toBe(true)
    await u.keyboard('{Escape}')
    await settFerie(u, 'b', DES)

    await nedgraderMensNede('planner')
    laast()
    // Ingenting hentes på nytt av seg selv.
    const kall = db.grunnlagskall
    await vent(600)
    expect(db.grunnlagskall).toBe(kall)
    laast()

    // «Prøv igjen» feiler også: siden står låst.
    db.grunnlagsfeil = 1
    await u.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(db.grunnlagskall).toBe(kall + 1))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/kunne ikke bekreftes på nytt/))
    laast()

    // Lykkes det, er kalenderen bygget opp på nytt med den nye rollen: uten fritakene og historikken.
    const hentinger = db.hentinger.length
    await provIgjen(u)
    expect(db.hentinger.length).toBeGreaterThan(hentinger)
    expect(angre()).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await u.click(rute('a', DES))
    expect(fritaksbryter()).toBeNull()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /^Ferie/ })).toBeTruthy()
    await u.keyboard('{Escape}')
    // Angre-tasten gjør heller ingenting med den gamle historikken.
    await u.keyboard('{Control>}z{/Control}')
    await vent(300)
    expect(iDb('b', DES)).toBe(S.vacation)
    expect(db.endringer).toHaveLength(1)
  })

  it('en vaktplanansvarlig som er blitt kollega mens kanalen var nede, kan ikke endre noe før rollen er bekreftet, og ingenting av det gamle kommer tilbake', async () => {
    db.rolle = 'planner'
    lagret('a', DES, S.away)
    const u = await side()
    await settFerie(u, 'b', DES)
    expect(screen.queryByRole('button', { name: 'Velg flere' })).not.toBeNull()

    await nedgraderMensNede('reader')
    laast()

    await provIgjen(u)
    expect(medarbeiderfanen()).toBeNull()
    expect(angre()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Velg flere' })).toBeNull()
    await u.click(rute('a', DES))
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /^Ferie/ })).toBeNull()
    await u.keyboard('{Escape}')
    await u.keyboard('{Control>}z{/Control}')
    await vent(300)
    expect(db.endringer).toHaveLength(1)
  })

  it('med den samme rollen etter et nytt forsøk er kalenderen hentet helt på nytt, uten den gamle historikken', async () => {
    db.medFritak = true
    lagret('a', DES, S.away)
    fritakFraAnnen('a', DES, true)
    const u = await side()
    await settFerie(u, 'b', DES)
    act(() => db.kanal?.('frakoblet'))
    // En annen endrer imens; rollen er den samme.
    fritakFraAnnen('a', DES, false)
    db.grunnlagsfeil = 1
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/kunne ikke bekreftes på nytt/))
    laast()
    db.medFritak = true
    await provIgjen(u)
    expect(medarbeiderfanen()).not.toBeNull()
    expect(angre()).toBeNull()
    await u.click(rute('a', DES))
    expect(fritaksbryter()?.checked).toBe(false)
  })
})

describe('et vaktfritak fra en annen lokal administrator og egne merknader (A-NY-12, K-DAT-2, K-DAT-4, A-FRI-04)', () => {
  const K = '2026-12-03|a'
  const fritakIDb = () => !!db.celler.get(K)!.entry.exempt
  const merknadIDb = () => db.celler.get(K)!.entry.note
  const vist = (r: Kilde) => celle(r.result.current.state, 'a', '2026-12-03')
  /** En ny merknad på cellen med domenekommandoen, som detaljene i boblen. */
  const merknad = (rolle: Role, note: string) => (s: PlannerState) => {
    const x = updateDetails(s, rolle, celle(s, 'a', '2026-12-03')!.id, { note })
    expect(x.applied).toBe(true)
    return x.state
  }
  const lagre = async (r: Kilde, rolle: Role, note: string) => {
    let ok = false
    await act(async () => {
      ok = await r.result.current.commit('Merknad', merknad(rolle, note)(r.result.current.state))
    })
    return ok
  }

  for (const [hva, for_, etter] of [
    ['gir', false, true],
    ['fjerner', true, false],
  ] as const) {
    it(`lar ikke en egen merknad eller angre bygge på et eldre fritak når en annen ${hva} det før dørklokken har ringt`, async () => {
      db.medFritak = true
      lagret('a', '2026-12-03', S.away, 1)
      if (for_) fritakFraAnnen('a', '2026-12-03', true)
      const r = await vis('localAdmin')
      expect(!!vist(r)?.exempt).toBe(for_)

      // Fritaket endres før merknaden lagres: hele endringen avvises, fritaket står, og måneden hentes på nytt.
      fritakFraAnnen('a', '2026-12-03', etter)
      expect(await lagre(r, 'localAdmin', 'Rom 2')).toBe(false)
      expect([fritakIDb(), merknadIDb()]).toEqual([etter, undefined])
      await waitFor(() => expect(!!vist(r)?.exempt).toBe(etter))

      // Merknaden lagres, og fritaket endres tilbake etterpå: angre avvises og gjenoppretter ikke det gamle fritaket.
      expect(await lagre(r, 'localAdmin', 'Rom 3')).toBe(true)
      fritakFraAnnen('a', '2026-12-03', for_)
      act(() => r.result.current.undo())
      await waitFor(() => expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error' }))
      expect([fritakIDb(), merknadIDb()]).toEqual([for_, 'Rom 3'])
      await waitFor(() => expect(!!vist(r)?.exempt).toBe(for_))
    })

    it(`lar ikke gjør om bygge på et eldre fritak når en annen ${hva} det etter angre`, async () => {
      db.medFritak = true
      lagret('a', '2026-12-03', S.away, 1)
      if (for_) fritakFraAnnen('a', '2026-12-03', true)
      const r = await vis('localAdmin')
      expect(await lagre(r, 'localAdmin', 'Rom 2')).toBe(true)
      act(() => r.result.current.undo())
      await waitFor(() => expect([merknadIDb(), r.result.current.redoLabel]).toEqual([undefined, 'Merknad']))

      fritakFraAnnen('a', '2026-12-03', etter)
      act(() => r.result.current.redo())
      await waitFor(() => expect(r.result.current.toasts.at(-1)).toMatchObject({ tone: 'error' }))
      expect([fritakIDb(), merknadIDb()]).toEqual([etter, undefined])
    })
  }

  it('gir ingen fritaksavhengig konflikt for en rolle som ikke ser fritaket, og fritaket står', async () => {
    lagret('a', '2026-12-03', S.away, 1)
    const r = await vis('planner')
    fritakFraAnnen('a', '2026-12-03', true)
    expect(await lagre(r, 'planner', 'Rom 2')).toBe(true)
    expect(db.endringer.at(-1)![0]).not.toHaveProperty('fritak_revisjon')
    fritakFraAnnen('a', '2026-12-03', false)
    fritakFraAnnen('a', '2026-12-03', true)
    await steg(r, 'undo', { 'a|2026-12-03': S.away }, { undo: null, redo: 'Merknad' })
    expect([fritakIDb(), merknadIDb()]).toEqual([true, undefined])
    expect(db.endringer.at(-1)![0]).not.toHaveProperty('fritak')
  })
})

describe('flytteboblen og en endring i sanntid mellom slipp og valg (A-FLY-02, A-FLY-04, A-NY-12)', () => {
  const ENDRET = 'Kalenderen er endret. Velg på nytt.'
  const A = '2026-12-03'
  const B = '2026-12-08'
  const sett = { k: null as null | ReturnType<typeof useKalender> }

  function Flyttekalender() {
    const k = useKalender()
    sett.k = k
    const { vis } = k
    useEffect(() => vis(MANED.fra, MANED.til), [vis])
    return <Rutenett state={k.state} folk={['a', 'b']} datoer={[A, B]} />
  }

  /** Planleggeren slipper Hjemmekontor fra a 3. desember på Borte hos b 8. desember, og valgboblen åpnes. */
  async function slippet() {
    lagret('a', A, S.homeOffice, 1)
    lagret('b', B, S.away, 2)
    render(
      <Kalenderdata fagmiljo="sandkasse" grunnlag={grunnlag('planner')} hentGrunnlag={hentGrunnlag}>
        <FlyttProvider>
          <Flyttekalender />
        </FlyttProvider>
      </Kalenderdata>,
    )
    const u = userEvent.setup()
    await u.click(await screen.findByText(`Flytt a ${A}`))
    await u.keyboard('{ArrowRight}{ArrowDown}{Enter}')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Flytt og erstatt Borte')).toBeTruthy()
    return { u, dialog }
  }

  /** En annen lagrer cellen til b: ny revisjon i databasen. */
  function endretAvAnnen(endring: Partial<CalendarEntry>) {
    const c = db.celler.get(`${B}|b`)!
    db.celler.set(`${B}|b`, { ...c, entry: { ...c.entry, ...endring }, revisjon: ++db.sisteRevisjon })
  }
  const ring = () =>
    act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
  const iDbB = () => db.celler.get(`${B}|b`)!.entry

  it('en ny status hos b gir nye valg med beskjed, sender ingenting, og den nye statusen står', async () => {
    const { u, dialog } = await slippet()
    endretAvAnnen({ statusId: S.vacation })
    await ring()
    await waitFor(() => expect(within(dialog).getByText(ENDRET)).toBeTruthy())
    expect(within(dialog).queryByText('Flytt og erstatt Borte')).toBeNull()
    expect(db.endringer).toEqual([])

    await u.click(within(dialog).getByText('Avbryt'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(db.endringer).toEqual([])
    expect([iDb('a', A), iDbB().statusId]).toEqual([S.homeOffice, S.vacation])
  })

  it('en ny merknad hos b gir valgene på nytt; et nytt valg sender bare de to cellene, med revisjonen som ble vist, og merknaden følger med', async () => {
    const { u, dialog } = await slippet()
    endretAvAnnen({ note: 'Rom 2' })
    await ring()
    await waitFor(() => expect(within(dialog).getByText(ENDRET)).toBeTruthy())
    expect(db.endringer).toEqual([])

    await u.click(within(dialog).getByText('Bytt statusene'))
    await waitFor(() => expect(db.endringer).toHaveLength(1))
    expect(db.endringer[0]!.map((e) => [e.medarbeider, e.dato, e.revisjon, e.status, e.merknad]).sort()).toEqual([
      ['a', A, 1, S.away, 'Rom 2'],
      ['b', B, 3, S.homeOffice, null],
    ])
    expect(db.celler.get(`${A}|a`)!.entry).toMatchObject({ statusId: S.away, note: 'Rom 2' })
    expect(sett.k!.toasts).toEqual([])
  })

  it('en endring som ikke er hentet ennå, gir konflikt i stedet for å bli overskrevet', async () => {
    const { u, dialog } = await slippet()
    endretAvAnnen({ statusId: S.vacation })
    await u.click(within(dialog).getByText('Flytt og erstatt Borte'))
    await waitFor(() => expect(sett.k!.toasts.at(-1)).toMatchObject({ tone: 'error', message: 'Cellen er endret av en annen. Kalenderen hentes på nytt.' }))
    expect(db.endringer.at(-1)!.find((e) => e.medarbeider === 'b')).toMatchObject({ revisjon: 2 })
    expect([iDb('a', A), iDbB().statusId]).toEqual([S.homeOffice, S.vacation])
  })

  it('en endring av en annen celle lar valgene stå, og flyttingen sender bare sine egne celler', async () => {
    const { u, dialog } = await slippet()
    lagret('b', '2026-12-20', S.away, ++db.sisteRevisjon)
    await ring()
    await waitFor(() => expect(sett.k!.state.entries).toHaveLength(3))
    expect(within(dialog).queryByText(ENDRET)).toBeNull()

    await u.click(within(dialog).getByText('Flytt og erstatt Borte'))
    await waitFor(() => expect(db.endringer).toHaveLength(1))
    expect(db.endringer[0]!.map((e) => [e.medarbeider, e.dato, e.revisjon, e.status]).sort()).toEqual([
      ['a', A, 1, null],
      ['b', B, 2, S.homeOffice],
    ])
    expect(iDb('b', '2026-12-20')).toBe(S.away)
  })
})

describe('hele kalenderen (A-FLT-01, A-BOB-04, A-MRK-03, A-KAL-08)', () => {

  async function visKalender(g: Kalendergrunnlag = grunnlag('planner')) {
    render(
      <ShortcutVisibilityProvider>
        <Kalenderdata fagmiljo="sandkasse" grunnlag={g} hentGrunnlag={hentGrunnlag}>
          <FlyttProvider>
            <Kalender />
          </FlyttProvider>
          <Meldinger />
        </Kalenderdata>
      </ShortcutVisibilityProvider>,
    )
    await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
    return userEvent.setup()
  }
  const valgt = () =>
    [...document.querySelectorAll<HTMLElement>('button[aria-selected="true"]')].map((b) => `${b.dataset.malPerson}|${b.dataset.malDato}`).sort()
  const velgFlere = () => screen.getByRole('button', { name: 'Velg flere' })
  const ingenBoble = () => expect(document.querySelector('[role="dialog"]')).toBeNull()

  it('en melding som vises og lukkes, tegner ikke rutenettet på nytt (#1112)', async () => {
    lagret('a', '2026-12-02', S.homeOffice)
    const fanget = { k: null as null | ReturnType<typeof useKalender> }
    function Fanger() {
      fanget.k = useKalender()
      return null
    }
    render(
      <ShortcutVisibilityProvider>
        <Kalenderdata fagmiljo="sandkasse" grunnlag={grunnlag('planner')} hentGrunnlag={hentGrunnlag}>
          <FlyttProvider>
            <Kalender />
          </FlyttProvider>
          <Fanger />
          <Meldinger />
        </Kalenderdata>
      </ShortcutVisibilityProvider>,
    )
    await waitFor(() => expect(rute('a', '2026-12-02')).toBeTruthy())
    const tegnet = await tegnetFerdig()

    act(() => fanget.k!.notify('Syntetisk melding', 'info'))
    expect(await screen.findByText('Syntetisk melding')).toBeTruthy()
    expect(fanget.k!.toasts).toHaveLength(1)
    expect(rutenett.tegninger).toBe(tegnet)

    act(() => fanget.k!.dismiss(fanget.k!.toasts[0]!.id))
    await waitFor(() => expect(screen.queryByText('Syntetisk melding')).toBeNull())
    expect(rutenett.tegninger).toBe(tegnet)

    // En endret registrering tegner det: telleren virker.
    lagret('b', '2026-12-03', S.away, ++db.sisteRevisjon)
    await act(async () => {
      db.ringer?.(1, { maned: '2026-12-01' })
      await vi.advanceTimersByTimeAsync(300)
    })
    await waitFor(() => expect(rutenett.tegninger).toBeGreaterThan(tegnet))
  })

  describe('flervalget', () => {
    it('Ctrl+klikk velger direkte uten boblen, og Shift+klikk velger fra den forrige cellen; vanlig klikk i valgmodus velger også', async () => {
      const u = await visKalender()
      expect(velgFlere().getAttribute('aria-pressed')).toBe('false')
      await u.keyboard('{Control>}')
      await u.click(rute('a', '2026-12-01'))
      await u.keyboard('{/Control}')
      expect(velgFlere().getAttribute('aria-pressed')).toBe('true')
      ingenBoble()
      expect(valgt()).toEqual(['a|2026-12-01'])

      await u.keyboard('{Shift>}')
      await u.click(rute('b', '2026-12-03'))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02', 'a|2026-12-03', 'b|2026-12-01', 'b|2026-12-02', 'b|2026-12-03'])
      expect(within(screen.getByRole('region', { name: 'Flervalg' })).getByText('6 valgt')).toBeTruthy()

      // Et vanlig klikk i valgmodus tar cellen ut igjen, og Cmd+klikk virker som Ctrl.
      await u.click(rute('a', '2026-12-02'))
      await u.keyboard('{Meta>}')
      await u.click(rute('b', '2026-12-04'))
      await u.keyboard('{/Meta}')
      expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-03', 'b|2026-12-01', 'b|2026-12-02', 'b|2026-12-03', 'b|2026-12-04'])
      ingenBoble()
      expect(db.endringer).toEqual([])
    })

    it('dobbeltklikk i valgmodus sletter ingenting og gir ingen forhåndsvisning; utenfor valgmodus sletter det som før', async () => {
      lagret('a', '2026-12-02', S.duty1)
      lagret('a', '2026-12-03', S.homeOffice)
      const u = await visKalender()
      await u.click(velgFlere())
      await u.dblClick(rute('a', '2026-12-02'))
      expect(valgt()).toEqual([])
      ingenBoble()
      expect(db.endringer).toEqual([])
      expect(iDb('a', '2026-12-02')).toBe(S.duty1)

      // Ctrl+dobbeltklikk utenfor valgmodus velger også bare.
      await u.click(velgFlere())
      await u.keyboard('{Control>}')
      await u.dblClick(rute('a', '2026-12-03'))
      await u.keyboard('{/Control}')
      expect(velgFlere().getAttribute('aria-pressed')).toBe('true')
      expect(db.endringer).toEqual([])

      // Utenfor valgmodus sletter dobbeltklikk statusen (A-BOB-04).
      await u.click(velgFlere())
      await u.dblClick(rute('a', '2026-12-03'))
      await waitFor(() => expect(iDb('a', '2026-12-03')).toBeNull())
      expect(db.endringer).toHaveLength(1)
      expect(iDb('a', '2026-12-02')).toBe(S.duty1)
    })

    it('Shift+klikk i dagsvisningen velger radene slik de står der, og bare de cellene lagres', async () => {
      // Grunnlisten er a, b, c; b er borte, så dagsvisningen viser a og c under Til stede og b under Fraværende.
      lagret('b', I_DAG, S.away)
      const g = grunnlag('planner')
      const u = await visKalender({ ...g, medarbeidere: [...g.medarbeidere, medarbeider('c')] })
      await u.keyboard('d')
      await waitFor(() => expect(document.querySelector('.dagvisning')).not.toBeNull())
      expect([...document.querySelectorAll<HTMLElement>('button.dag__rad')].map((b) => b.dataset.malPerson)).toEqual(['a', 'c', 'b'])
      await u.keyboard('{Control>}')
      await u.click(rute('a', I_DAG))
      await u.keyboard('{/Control}')
      await u.keyboard('{Shift>}')
      await u.click(rute('c', I_DAG))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual([`a|${I_DAG}`, `c|${I_DAG}`])

      const linje = screen.getByRole('region', { name: 'Flervalg' })
      await u.click(within(linje).getByRole('button', { name: 'Sett status' }))
      // Ingen status erstattes og ingenting hoppes over: lagres med en gang, uten «Før lagring» (P7c).
      await u.click(screen.getByRole('button', { name: 'Hjemmekontor' }))
      expect(screen.queryByRole('dialog', { name: 'Før lagring' })).toBeNull()
      await waitFor(() => expect(db.endringer).toHaveLength(1))
      expect(db.endringer[0]!.map((e) => [e.medarbeider, e.dato, e.status]).sort()).toEqual([
        ['a', I_DAG, S.homeOffice],
        ['c', I_DAG, S.homeOffice],
      ])
      expect(iDb('b', I_DAG)).toBe(S.away)
    })

    it('Shift+klikk etter bytte av uke eller visning velger bare cellen, og de valgte cellene står', async () => {
      const u = await visKalender()
      await u.keyboard('{Control>}')
      await u.click(rute('a', '2026-12-01'))
      await u.keyboard('{/Control}')
      // Neste uke: ankeret vises ikke, så Shift+klikk gir ikke et område over to uker.
      await u.click(screen.getByRole('button', { name: 'Neste' }))
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      await u.keyboard('{Shift>}')
      await u.click(rute('b', '2026-12-09'))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual(['b|2026-12-09'])
      await u.click(screen.getByRole('button', { name: 'Forrige' }))
      await waitFor(() => expect(valgt()).toEqual(['a|2026-12-01']))

      // Tidslinjen etter et valg i uka: ankeret glemmes ved byttet, så Shift+klikk velger bare cellen.
      await u.keyboard('{Control>}')
      await u.click(rute('a', '2026-12-02'))
      await u.keyboard('{/Control}')
      await u.keyboard('l')
      await waitFor(() => expect(document.querySelector('.rutenett--tidslinje')).not.toBeNull())
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      await u.keyboard('{Shift>}')
      await u.click(rute('b', '2026-12-04'))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02', 'b|2026-12-04', 'b|2026-12-09'])
      expect(within(screen.getByRole('region', { name: 'Flervalg' })).getByText('4 valgt')).toBeTruthy()
    })

    it('måneden avslutter flervalget: kortklikk åpner statusboblen, dobbeltklikk sletter, og bare den cellen lagres', async () => {
      lagret('a', '2026-12-03', S.homeOffice)
      lagret('b', '2026-12-04', S.away)
      const u = await visKalender()
      await u.keyboard('{Control>}')
      await u.click(rute('a', '2026-12-01'))
      await u.click(rute('b', '2026-12-02'))
      await u.keyboard('{/Control}')
      expect(valgt()).toEqual(['a|2026-12-01', 'b|2026-12-02'])

      await u.keyboard('m')
      await waitFor(() => expect(document.querySelector('.mkort')).not.toBeNull())
      expect(screen.queryByRole('region', { name: 'Flervalg' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Velg flere' })).toBeNull()
      await u.click(rute('a', '2026-12-03'))
      const boble = screen.getByRole('dialog')
      await u.click(within(boble).getByRole('button', { name: /^Ferie/ }))
      await waitFor(() => expect(iDb('a', '2026-12-03')).toBe(S.vacation))
      expect(db.endringer).toEqual([[expect.objectContaining({ medarbeider: 'a', dato: '2026-12-03', status: S.vacation })]])
      await u.keyboard('{Escape}')
      await u.dblClick(rute('b', '2026-12-04'))
      await waitFor(() => expect(iDb('b', '2026-12-04')).toBeNull())
      expect(db.endringer).toHaveLength(2)

      // Tilbake i uka er utvalget tomt, og valgmodus er av.
      await u.keyboard('u')
      await waitFor(() => expect(document.querySelector('.mkort')).toBeNull())
      expect(velgFlere().getAttribute('aria-pressed')).toBe('false')
      expect(valgt()).toEqual([])
      expect(screen.queryByRole('region', { name: 'Flervalg' })).toBeNull()
    })

    it('en kollega velger bare egne celler med Ctrl+klikk og Shift+klikk, uten melding om de andre (P7c)', async () => {
      const u = await visKalender(grunnlag('reader', 'a'))
      await u.keyboard('{Control>}')
      await u.click(rute('b', '2026-12-02'))
      await u.keyboard('{/Control}')
      expect(valgt()).toEqual([])
      await u.keyboard('{Control>}')
      await u.click(rute('a', '2026-12-02'))
      await u.keyboard('{/Control}')
      await u.keyboard('{Shift>}')
      await u.click(rute('b', '2026-12-03'))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual(['a|2026-12-02', 'a|2026-12-03'])
      expect(screen.queryAllByText(OWN_BLOCK.other)).toEqual([])
    })

    describe('langt trykk med finger (#672, 2.12.2026)', () => {
      /** Pekerhendelser som jsdom ikke har: en musehendelse med pekerens felt, her med finger. */
      function finger(type: string, el: Element, x = 100, y = 100, id = 7) {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
        Object.defineProperty(e, 'pointerId', { value: id })
        Object.defineProperty(e, 'pointerType', { value: 'touch' })
        act(() => void el.dispatchEvent(e))
      }
      const hold = (ms: number = OMRADETRYKK.holdMs + 50) => act(() => new Promise<void>((ok) => setTimeout(ok, ms)))
      const klikk = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
      /** Et trykk på `el`: holdt i `ms`, løftet, og så klikket nettleseren sender etterpå. */
      async function trykk(el: Element, ms?: number) {
        finger('pointerdown', el)
        if (ms !== 0) await hold(ms)
        finger('pointerup', el)
        klikk(el)
      }
      const rot = () => document.querySelector<HTMLElement>('.kalender')!
      beforeEach(() => {
        document.elementFromPoint = () => null
      })
      afterEach(() => {
        delete (document as { elementFromPoint?: unknown }).elementFromPoint
      })

      it('velger det samme området som Shift+klikk fra startcellen, uten å flytte noe; kort trykk velger én celle, og rulling velger ingenting', async () => {
        lagret('a', '2026-12-01', S.homeOffice)
        lagret('b', '2026-12-03', S.away)
        const u = await visKalender()
        await u.click(velgFlere())
        // Uten startcelle gjelder ikke områdevalget.
        expect(rot().hasAttribute('data-omradetrykk')).toBe(false)
        await u.click(rute('a', '2026-12-01'))
        expect(rot().hasAttribute('data-omradetrykk')).toBe(true)

        // Langt trykk på statusen i sluttcellen: området velges, ingen drag, og klikket etterpå tar ikke cellen ut igjen.
        const status = rute('b', '2026-12-03').querySelector('[data-flytt]')!
        expect(status).toBeTruthy()
        finger('pointerdown', status)
        await hold()
        expect(drar()).toBe(false)
        expect(rute('b', '2026-12-03').hasAttribute('data-omrade-bekreftet')).toBe(true)
        finger('pointerup', status)
        act(() => void status.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02', 'a|2026-12-03', 'b|2026-12-01', 'b|2026-12-02', 'b|2026-12-03'])
        ingenBoble()

        // Et kort trykk velger eller tar ut én celle som før.
        await trykk(rute('a', '2026-12-02'), 0)
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-03', 'b|2026-12-01', 'b|2026-12-02', 'b|2026-12-03'])

        // Fingeren beveger seg før tiden: rulling, ingenting velges.
        finger('pointerdown', rute('b', '2026-12-05'))
        finger('pointermove', rute('b', '2026-12-05'), 100, 140)
        await hold()
        finger('pointerup', rute('b', '2026-12-05'), 100, 140)
        // Løftet før tiden: et vanlig trykk, som velger bare cellen.
        await trykk(rute('b', '2026-12-04'), OMRADETRYKK.holdMs - 200)
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-03', 'b|2026-12-01', 'b|2026-12-02', 'b|2026-12-03', 'b|2026-12-04'])
        expect(drar()).toBe(false)
        expect(db.endringer).toEqual([])
        expect(iDb('b', '2026-12-03')).toBe(S.away)
        expect(iDb('a', '2026-12-01')).toBe(S.homeOffice)
      })

      it('svelger bare klikket etter gesten: et nytt, raskt trykk går gjennom, også når klikket uteblir eller berøringen avbrytes', async () => {
        const u = await visKalender()
        await u.click(velgFlere())
        await u.click(rute('a', '2026-12-01'))
        // Langt trykk, løftet, men nettleseren sender ikke klikk: det neste raske trykket på en annen celle velger den.
        finger('pointerdown', rute('a', '2026-12-02'))
        await hold()
        finger('pointerup', rute('a', '2026-12-02'))
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02'])
        await trykk(rute('b', '2026-12-04'), 0)
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02', 'b|2026-12-04'])

        // Langt trykk, så rulling som avbryter berøringen (pointercancel, uten klikk): det neste raske trykket går gjennom.
        finger('pointerdown', rute('a', '2026-12-05'))
        await hold()
        expect(valgt()).toContain('a|2026-12-05')
        finger('pointercancel', rute('a', '2026-12-05'))
        await trykk(rute('b', '2026-12-01'), 0)
        expect(valgt()).toContain('b|2026-12-01')

        // Et klikk på en annen kontroll rett etter gesten går også gjennom: «Avslutt» avslutter flervalget.
        finger('pointerdown', rute('a', '2026-12-06'))
        await hold()
        finger('pointerup', rute('a', '2026-12-06'))
        klikk(within(screen.getByRole('region', { name: 'Flervalg' })).getByRole('button', { name: 'Avslutt' }))
        expect(velgFlere().getAttribute('aria-pressed')).toBe('false')
        expect(db.endringer).toEqual([])
      })

      it('to fingre avbryter gesten, også når den andre er utenfor rutenettet; en finger etterpå virker som før', async () => {
        const u = await visKalender()
        await u.click(velgFlere())
        await u.click(rute('a', '2026-12-01'))
        // Finger 1 på B, finger 2 på C før tiden, finger 1 løftes, finger 2 holdes: ingenting velges.
        finger('pointerdown', rute('b', '2026-12-02'), 100, 100, 7)
        finger('pointerdown', rute('b', '2026-12-03'), 200, 100, 8)
        finger('pointerup', rute('b', '2026-12-02'), 100, 100, 7)
        await hold()
        finger('pointerup', rute('b', '2026-12-03'), 200, 100, 8)
        expect(valgt()).toEqual(['a|2026-12-01'])
        // Begge holdes i ro.
        finger('pointerdown', rute('b', '2026-12-02'), 100, 100, 7)
        finger('pointerdown', rute('b', '2026-12-03'), 200, 100, 8)
        await hold()
        finger('pointerup', rute('b', '2026-12-02'), 100, 100, 7)
        finger('pointerup', rute('b', '2026-12-03'), 200, 100, 8)
        expect(valgt()).toEqual(['a|2026-12-01'])
        // Den andre fingeren utenfor rutenettet avbryter også.
        finger('pointerdown', rute('b', '2026-12-03'), 100, 100, 7)
        finger('pointerdown', document.body, 300, 600, 9)
        await hold()
        finger('pointerup', rute('b', '2026-12-03'), 100, 100, 7)
        finger('pointerup', document.body, 300, 600, 9)
        expect(valgt()).toEqual(['a|2026-12-01'])
        expect(rute('b', '2026-12-03').hasAttribute('data-omrade-bekreftet')).toBe(false)

        // Med én finger igjen virker gesten som før.
        await trykk(rute('b', '2026-12-02'))
        expect(valgt()).toEqual(['a|2026-12-01', 'a|2026-12-02', 'b|2026-12-01', 'b|2026-12-02'])
        expect(drar()).toBe(false)
        expect(db.endringer).toEqual([])
      })

      it('uten «Velg flere» er et langt trykk på en status fortsatt dra og slipp', async () => {
        lagret('a', '2026-12-02', S.homeOffice)
        await visKalender()
        const status = rute('a', '2026-12-02').querySelector('[data-flytt]')!
        finger('pointerdown', status)
        await hold()
        expect(drar()).toBe(true)
        finger('pointerup', status)
        expect(drar()).toBe(false)
        expect(valgt()).toEqual([])
        expect(db.endringer).toEqual([])
      })

      it('en kollega velger bare egne celler i området, uten melding om de andre (P7c)', async () => {
        const u = await visKalender(grunnlag('reader', 'a'))
        await u.click(velgFlere())
        await u.click(rute('a', '2026-12-02'))
        await trykk(rute('b', '2026-12-04'))
        expect(valgt()).toEqual(['a|2026-12-02', 'a|2026-12-03', 'a|2026-12-04'])
        expect(screen.queryAllByText(OWN_BLOCK.other)).toEqual([])
        ingenBoble()
      })
    })
  })

  it('viser at kalenderen ikke oppdateres av seg selv mens sanntiden er nede, og ikke etter at den er tilbake', async () => {
    await visKalender()
    const tekst = /Kalenderen oppdateres ikke av seg selv nå/
    expect(screen.queryByText(tekst)).toBeNull()
    act(() => db.kanal?.('frakoblet'))
    expect(screen.getByText(tekst)).toBeTruthy()
    act(() => db.kanal?.('tilkoblet'))
    await waitFor(() => expect(screen.queryByText(tekst)).toBeNull())
  })

  describe('I dag (A-DAG-03)', () => {
    /** Venter ut bilderutene fokuseringen bruker. */
    const rammer = () => act(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => ok())))))

    it('T går til i dag i raden som sist hadde fokus, én gang: senere navigasjon og et nytt døgn tar ikke fokus fra en annen kontroll', async () => {
      const u = await visKalender()
      act(() => rute('b', '2026-12-03').focus())
      await u.keyboard('t')
      await waitFor(() => expect(document.activeElement).toBe(rute('b', I_DAG)))

      // En annen kontroll har fokus: å bla, bytte visning og et nytt døgn flytter det ikke.
      const knapp = velgFlere()
      act(() => knapp.focus())
      await u.keyboard('{Alt>}{ArrowRight}{/Alt}')
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      await rammer()
      expect(document.activeElement).toBe(knapp)
      await u.keyboard('d')
      await rammer()
      await u.keyboard('u')
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      await rammer()
      expect(document.activeElement).toBe(knapp)
      // Tilbake til uka med i dag, så det nye døgnet vises der.
      await u.keyboard('{Alt>}{ArrowLeft}{/Alt}')
      await waitFor(() => expect(rute('b', '2026-12-02')).toBeTruthy())
      await rammer()
      expect(document.activeElement).toBe(knapp)
      await act(async () => {
        vi.setSystemTime(new Date('2026-12-02T00:00:30+01:00'))
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await waitFor(() => expect(document.querySelector('[aria-current="date"] [data-idag-fokus]')?.closest('[aria-current="date"]')?.textContent ?? '').toMatch(/\b2\b/))
      await rammer()
      expect(document.activeElement).toBe(knapp)

      // Knappen I dag fokuserer igjen, i den samme raden.
      await u.click(screen.getAllByRole('button', { name: 'I dag' })[0]!)
      await waitFor(() => expect(document.activeElement).toBe(rute('b', '2026-12-02')))
    })
  })

  describe('tidslinjen', () => {
    it('en status med merknad eller klokkeslett har en synlig prikk; uten har den ingen, og forklaringen står', async () => {
      lagret('a', '2026-12-02', S.duty1)
      lagret('a', '2026-12-03', S.homeOffice)
      lagret('b', '2026-12-04', S.away)
      db.celler.get('2026-12-02|a')!.entry.note = 'Rom 2'
      db.celler.get('2026-12-03|a')!.entry.time = { start: 8 * 60, end: 12 * 60 }
      const u = await visKalender()
      await u.keyboard('l')
      await waitFor(() => expect(document.querySelector('.rutenett--tidslinje')).not.toBeNull())
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      const prikk = (p: string, dag: string) => !!rute(p, dag).querySelector('.kalendermerke__prikk')
      expect([prikk('a', '2026-12-02'), prikk('a', '2026-12-03'), prikk('b', '2026-12-04')]).toEqual([true, true, false])
      expect(rute('a', '2026-12-02').dataset.hint).toContain('Rom 2')
      expect(rute('a', '2026-12-03').dataset.hint).toContain('08:00')
      expect(rute('a', '2026-12-02').getAttribute('aria-label')).toContain('Rom 2')
    })
  })

  describe('rollene, plussknappen, flervalget og hurtigtastene (P7c, #672)', () => {
    /** Gå til visningen med tasten og vent til den er hentet. */
    const tilVisning = async (u: ReturnType<typeof userEvent.setup>, tast: string, klasse: string) => {
      await u.keyboard(tast)
      await waitFor(() => expect(document.querySelector(klasse)).not.toBeNull())
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
    }
    /** Alt som markerer en tom plass: «Udekket», prikkene, de tomme månedskortene og «Ikke publisert». */
    const markeringer = () =>
      [...document.querySelectorAll<HTMLElement>('[data-udekket], [data-mangler], [data-upublisert], .dekning__prikk, .mkort--udekket, .dag__udekket, .kolhode__udekket')].length +
      screen.queryAllByText(/Udekket|Ikke publisert|ikke publisert ennå/).length

    it('kollegaen ser publiserte vakter, men ingen tomme plasser i noen av de fire visningene', async () => {
      lagret('b', '2026-12-02', S.duty1)
      const u = await visKalender(grunnlag('reader', 'a'))
      expect(rute('b', '2026-12-02').getAttribute('aria-label')).toContain('Vakt 1')
      expect(markeringer()).toBe(0)
      await tilVisning(u, 'm', '.maned')
      expect(document.querySelector('.mkort')?.textContent).toContain('Syntetisk b')
      expect(markeringer()).toBe(0)
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      expect(markeringer()).toBe(0)
      await tilVisning(u, 'd', '.dagvisning')
      expect(markeringer()).toBe(0)
      await tilVisning(u, 'u', '.rutenett--uke')
    })

    it('vaktplanansvarlig ser «Udekket» fra i dag til og med siste publiserte dag, ikke før og ikke etter', async () => {
      db.publisertTil = '2026-12-03'
      const u = await visKalender({ ...grunnlag('planner'), publisertTil: '2026-12-03' })
      const merket = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((el) => el.querySelector<HTMLElement>('[aria-label]')?.getAttribute('aria-label')?.match(/\d+\. \w+/)?.[0])
      // Uka 30. nov–6. des: mandag er passert, torsdag 3. desember er siste publiserte dag.
      expect(merket('thead th[data-udekket]')).toEqual(['1. desember', '2. desember', '3. desember'])
      expect(screen.queryAllByText(/Ikke publisert/)).toEqual([])
      await tilVisning(u, 'm', '.maned')
      expect([...document.querySelectorAll<HTMLElement>('.maned__dag[data-udekket]')].map((el) => el.dataset.malDato)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
      expect(document.querySelectorAll('.mkort--udekket').length).toBe(6)
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      expect([...document.querySelectorAll<HTMLElement>('th[data-udekket]')].map((el) => el.dataset.datoHode)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
      await tilVisning(u, 'd', '.dagvisning')
      expect(document.querySelector('.dag__udekket')).not.toBeNull()
      await u.click(screen.getByRole('button', { name: 'Forrige' }))
      await waitFor(() => expect(document.querySelector('.dag__udekket')).toBeNull())
      await tilVisning(u, 'u', '.rutenett--uke')
    })

    it('en kollega får ingen redigering av en annens celle: en tom celle er inaktiv, en status vises bare til lesing', async () => {
      lagret('b', '2026-12-03', S.homeOffice)
      const u = await visKalender(grunnlag('reader', 'a'))
      expect(rute('b', '2026-12-02').getAttribute('aria-disabled')).toBe('true')
      await u.click(rute('b', '2026-12-02'))
      ingenBoble()
      rute('b', '2026-12-02').focus()
      await u.keyboard('{Enter}')
      ingenBoble()
      // Ctrl+klikk velger heller ingenting og starter ikke flervalget.
      await u.keyboard('{Control>}')
      await u.click(rute('b', '2026-12-03'))
      await u.keyboard('{/Control}')
      expect(velgFlere().getAttribute('aria-pressed')).toBe('false')
      ingenBoble()
      expect(rute('b', '2026-12-03').hasAttribute('aria-disabled')).toBe(false)
      await u.click(rute('b', '2026-12-03'))
      const boble = screen.getByRole('dialog')
      expect(boble.textContent).toContain('Hjemmekontor')
      expect(boble.textContent).not.toContain(OWN_BLOCK.other)
      expect(within(boble).queryByRole('toolbar')).toBeNull()
      expect(within(boble).queryByRole('button', { name: /Ferie/ })).toBeNull()
      expect(screen.queryAllByText(OWN_BLOCK.other)).toEqual([])
      // Egne celler kan fortsatt redigeres.
      await u.keyboard('{Escape}')
      expect(rute('a', '2026-12-02').hasAttribute('aria-disabled')).toBe(false)
      await u.click(rute('a', '2026-12-02'))
      expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Ferie/ })).toBeTruthy()
      expect(db.endringer).toEqual([])
    })

    it('plussknappen åpner statusvelgeren direkte for en kollega, og medarbeidervalget uten pilknappen til dagen for vaktplanansvarlig', async () => {
      const pluss = (d: string) => document.querySelector<HTMLElement>(`.maned__dag[data-mal-dato="${d}"] .maned__pluss[aria-label^="Legg til status"]`)
      let u = await visKalender(grunnlag('reader', 'a'))
      await tilVisning(u, 'm', '.maned')
      // En tidligere dag kan ikke endres: ingen plussknapp der.
      expect(pluss('2026-11-30')).toBeNull()
      await u.click(pluss('2026-12-02')!)
      let boble = screen.getByRole('dialog')
      expect(boble.textContent).toContain('Syntetisk a')
      expect(within(boble).queryByRole('button', { name: 'Gå til dagsvisning på denne dagen' })).toBeNull()
      await u.click(within(boble).getByRole('button', { name: /^Ferie/ }))
      await waitFor(() => expect(iDb('a', '2026-12-02')).toBe(S.vacation))
      await u.keyboard('{Escape}')
      await tilVisning(u, 'u', '.rutenett--uke')
      cleanup()

      u = await visKalender()
      await tilVisning(u, 'm', '.maned')
      await u.click(pluss('2026-12-03')!)
      boble = screen.getByRole('dialog')
      expect(within(boble).queryByRole('button', { name: 'Gå til dagsvisning på denne dagen' })).toBeNull()
      await u.click(within(boble).getByRole('button', { name: /Syntetisk b/ }))
      await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Vakt 1/ }))
      await waitFor(() => expect(iDb('b', '2026-12-03')).toBe(S.duty1))
      await u.keyboard('{Escape}')
      // Datotallet åpner fortsatt dagen.
      await u.click(screen.getByRole('button', { name: /^Fredag 4\. desember 2026/ }))
      await waitFor(() => expect(document.querySelector('.dagvisning')).not.toBeNull())
      await tilVisning(u, 'u', '.rutenett--uke')
    })

    it('L bytter til tidslinjen (#894), og verken Å eller H bytter visning (#686)', async () => {
      const u = await visKalender()
      await u.keyboard('h')
      await u.keyboard('å')
      expect(document.querySelector('.rutenett--tidslinje')).toBeNull()
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      expect(screen.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')).toBe('Tidslinje')
    })

    /** Valgene i visningsvelgeren (dagsvisningen har egne trinnbrytere for inndeling og sortering). */
    const visningsvalg = () => [...screen.getByRole('slider', { name: 'Visning' }).closest('.trinnbryter')!.querySelectorAll('.trinnbryter__valg')]
    it('på smale flater står ingen tastemerker, heller ikke med «Vis hurtigtaster»; velgeren viser navnene helt ut (#686, #1111)', async () => {
      localStorage.setItem('far:hurtigtaster', 'vis')
      vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }))
      try {
        await visKalender()
        expect(document.querySelector('.hurtigtast')).toBeNull()
        expect(visningsvalg().map((v) => v.textContent)).toEqual(['Dag', 'Måned', 'Tidslinje'])
      } finally {
        vi.unstubAllGlobals()
        localStorage.removeItem('far:hurtigtaster')
      }
    })

    it('med «Vis hurtigtaster» står tastene ved I dag og inni hvert valg i visningsvelgeren («Dag [D]»); uten står de ikke', async () => {
      await visKalender()
      expect(document.querySelector('.hurtigtast')).toBeNull()
      cleanup()
      localStorage.setItem('far:hurtigtaster', 'vis')
      try {
        await visKalender()
        expect(within(screen.getByRole('button', { name: /I dag/ })).getByText('T')).toBeTruthy()
        expect(visningsvalg().map((v) => [v.firstChild?.textContent, v.querySelector('.hurtigtast .tast')?.textContent])).toEqual([
          ['Dag', 'D'],
          ['Uke', 'U'],
          ['Måned', 'M'],
          ['Tidslinje', 'L'],
        ])
        // Ingen egne merker ved siden av velgeren lenger.
        expect(document.querySelectorAll('.hurtigtast')).toHaveLength(5)
      } finally {
        localStorage.removeItem('far:hurtigtaster')
      }
    })
  })

  describe('radene i en periode (A-KAL-08)', () => {
    /** c begynner 1. mars, d slutter 27. januar; i dag er 1. desember. */
    const medPerioder = (): Kalendergrunnlag => {
      const g = grunnlag('planner')
      return { ...g, medarbeidere: [...g.medarbeidere, medarbeider('c', { aktivFra: '2027-03-01' }), medarbeider('d', { aktivTil: '2027-01-27' })] }
    }
    const rader = () => [...new Set([...document.querySelectorAll<HTMLElement>('button[data-mal-person]')].map((b) => b.dataset.malPerson))].sort()
    async function tilUka(u: ReturnType<typeof userEvent.setup>, uker: number) {
      for (let i = 0; i < uker; i++) await u.click(screen.getByRole('button', { name: 'Neste' }))
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
    }

    it('gir ingen rad til den som begynner etter eller har sluttet før uka, men beholder dagene utenfor medlemskapet inne i en uke', async () => {
      const u = await visKalender(medPerioder())
      expect(rader()).toEqual(['a', 'b', 'd'])
      // Uka 25.–31. januar: d slutter onsdag og har «Ikke aktiv» resten av uka.
      await tilUka(u, 8)
      expect(rader()).toEqual(['a', 'b', 'd'])
      expect(rute('d', '2027-01-28').getAttribute('aria-label')).toContain('Ikke aktiv')
      expect(rute('d', '2027-01-27').getAttribute('aria-label')).not.toContain('Ikke aktiv')
      // Uka 15.–21. februar: verken c eller d.
      await tilUka(u, 3)
      expect(rader()).toEqual(['a', 'b'])
      // Uka 1.–7. mars: c er med.
      await tilUka(u, 2)
      expect(rader()).toEqual(['a', 'b', 'c'])
    })

    it('gir en rad til den som har en registrering i uka, også utenfor medlemskapet', async () => {
      lagret('d', '2027-02-16', S.away)
      const u = await visKalender(medPerioder())
      await tilUka(u, 11)
      expect(rader()).toEqual(['a', 'b', 'd'])
    })

    it('flervalget velger ikke en tom dag utenfor medlemskapet, og lagrer bare den gyldige dagen', async () => {
      const u = await visKalender(medPerioder())
      await tilUka(u, 8)
      await u.keyboard('{Control>}')
      await u.click(rute('d', '2027-01-27'))
      await u.click(rute('d', '2027-01-28'))
      await u.keyboard('{/Control}')
      expect(valgt()).toEqual(['d|2027-01-27'])
      expect(screen.getAllByText('Medarbeideren er ikke med i kalenderen denne dagen.').length).toBeGreaterThan(0)
      // Shift+klikk over grensen tar bare med dagene i medlemskapet.
      await u.keyboard('{Shift>}')
      await u.click(rute('d', '2027-01-29'))
      await u.keyboard('{/Shift}')
      expect(valgt()).toEqual(['d|2027-01-27'])
      const linje = screen.getByRole('region', { name: 'Flervalg' })
      await u.click(within(linje).getByRole('button', { name: 'Sett status' }))
      // Den ene valgte dagen kan endres uten følger: lagres med en gang (P7c).
      await u.click(screen.getByRole('button', { name: 'Ferie' }))
      await waitFor(() => expect(db.endringer).toHaveLength(1))
      expect(db.endringer[0]!.map((e) => [e.medarbeider, e.dato, e.status])).toEqual([['d', '2027-01-27', S.vacation]])
    })

    it('en registrering utenfor medlemskapet kan velges og fjernes; en ny status der hoppes over med årsaken', async () => {
      lagret('d', '2027-01-28', S.away)
      const u = await visKalender(medPerioder())
      await tilUka(u, 8)
      await u.keyboard('{Control>}')
      await u.click(rute('d', '2027-01-27'))
      await u.click(rute('d', '2027-01-28'))
      await u.keyboard('{/Control}')
      expect(valgt()).toEqual(['d|2027-01-27', 'd|2027-01-28'])
      const linje = screen.getByRole('region', { name: 'Flervalg' })
      await u.click(within(linje).getByRole('button', { name: 'Sett status' }))
      await u.click(screen.getByRole('button', { name: 'Ferie' }))
      const for_ = screen.getByRole('dialog', { name: 'Før lagring' })
      expect(for_.textContent).toContain('ikke aktiv')
      await u.click(within(for_).getByRole('button', { name: 'Sett Ferie' }))
      await waitFor(() => expect(db.endringer).toHaveLength(1))
      expect(db.endringer[0]!.map((e) => [e.medarbeider, e.dato, e.status])).toEqual([['d', '2027-01-27', S.vacation]])
      expect(iDb('d', '2027-01-28')).toBe(S.away)
      // Fjern status virker også utenfor medlemskapet.
      await u.click(within(linje).getByRole('button', { name: 'Avslutt' }))
      await u.dblClick(rute('d', '2027-01-28'))
      await waitFor(() => expect(iDb('d', '2027-01-28')).toBeNull())
    })

    /** Bytter visning med tasten og venter til den er tegnet og hentet. */
    async function tilVisning(u: ReturnType<typeof userEvent.setup>, tast: 'd' | 'u' | 'm' | 'l', klasse: string) {
      await u.keyboard(tast)
      await waitFor(() => expect(document.querySelector(klasse)).not.toBeNull())
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
    }
    /** Det cellen sier i hver av de fire visningene: navnet i uke og tidslinjen, raden i dagen, kortet i måneden. */
    async function iAlleVisninger(u: ReturnType<typeof userEvent.setup>, personId: string, dag: string) {
      const tekst = () => rute(personId, dag).getAttribute('aria-label') ?? rute(personId, dag).textContent ?? ''
      const ut: Record<string, string> = { uke: tekst() }
      await tilVisning(u, 'd', '.dagvisning')
      ut.dag = rute(personId, dag).textContent ?? ''
      await tilVisning(u, 'm', '.mkort, .mklynge')
      ut.maned = tekst()
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      ut.tidslinje = tekst()
      return ut
    }

    it('en registrering etter at medlemskapet er slutt, står med samme status i alle fire visningene og dekker ingenting', async () => {
      // d sluttet 27. januar; Borte 16. februar står likevel, i uka, dagen, måneden og tidslinjen.
      lagret('d', '2027-02-16', S.away)
      const u = await visKalender(medPerioder())
      await tilUka(u, 11)
      const vist = await iAlleVisninger(u, 'd', '2027-02-16')
      for (const [hvor, t] of Object.entries(vist)) expect([hvor, t.includes('Borte')]).toEqual([hvor, true])
      // En dag uten registrering utenfor medlemskapet er fortsatt «Ikke aktiv».
      expect(document.querySelector('button[data-mal-person="d"][data-mal-dato="2027-02-17"]')?.getAttribute('aria-label')).toContain('Ikke aktiv')
    })

    it('en som er meldt inn igjen etter et langt opphold, er «Ikke aktiv» før den nye perioden, ikke «Ikke registrert»', async () => {
      const g = grunnlag('planner')
      const e: Medarbeider = {
        ...medarbeider('e'),
        syntetisk: false,
        perioder: [
          { fra: '2024-01-01', til: '2024-06-30' },
          { fra: '2027-06-01', til: null },
        ],
      }
      const u = await visKalender({ ...g, medarbeidere: [...g.medarbeidere, e, medarbeider('c', { aktivFra: '2027-06-01' })] })
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      await u.click(screen.getByRole('button', { name: 'Neste' }))
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      expect(rute('e', '2027-03-10').getAttribute('aria-label')).toContain('Ikke aktiv')
      expect(rute('e', '2027-06-10').getAttribute('aria-label')).not.toMatch(/Ikke aktiv|Ikke registrert/)
      // c er ny fra juni: før det er hen ikke registrert.
      expect(rute('c', '2027-03-10').getAttribute('aria-label')).toContain('Ikke registrert')
    })

    it('en nyansatt er skravert som «Ikke begynt» fra hen ble lagt til og frem til oppstartsdatoen (#1067)', async () => {
      const g = grunnlag('planner')
      const f: Medarbeider = { ...medarbeider('f'), syntetisk: false, perioder: [{ fra: '2027-03-15', til: null, lagtTil: '2027-03-01' }] }
      const u = await visKalender({ ...g, medarbeidere: [...g.medarbeidere, f] })
      await tilVisning(u, 'l', '.rutenett--tidslinje')
      await u.click(screen.getByRole('button', { name: 'Neste' }))
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      expect(rute('f', '2027-02-26').getAttribute('aria-label')).toContain('Ikke registrert')
      expect(rute('f', '2027-03-10').getAttribute('aria-label')).toContain('Ikke begynt')
      expect(rute('f', '2027-03-10').closest('td')?.classList.contains('utenfor')).toBe(true)
      expect(rute('f', '2027-03-16').getAttribute('aria-label')).not.toMatch(/Ikke begynt|Ikke aktiv|Ikke registrert/)
    })

    it('A-REV-11: den nyansatte selv ser «Du begynner …» øverst og har raden sin med «Ikke begynt» i uka og dagen; en kollega ser ingen av delene (#1158)', async () => {
      const med = (meg: string): Kalendergrunnlag => {
        const g = grunnlag('reader', meg)
        return { ...g, medarbeidere: [...g.medarbeidere, { ...medarbeider('f'), syntetisk: false, perioder: [{ fra: '2027-01-11', til: null, lagtTil: '2026-11-20' }] }] }
      }
      const u = await visKalender(med('f'))
      const linje = () => document.querySelector('.oppstartslinje')
      expect(linje()?.querySelector('.oppstartslinje__tekst')?.textContent).toBe('Du begynner mandag 11. januar 2027.')
      expect(linje()?.querySelector('a')?.getAttribute('href')).toBe('#/personal/kalender/dag/2027-01-11')
      // Uka i dag: raden står der, skravert og med synlig tekst.
      expect(rute('f', I_DAG).textContent).toBe('Ikke begynt')
      expect(rute('f', I_DAG).closest('td')?.classList.contains('utenfor')).toBe(true)
      await tilVisning(u, 'd', '.dagvisning')
      expect(document.querySelector('#dag-gruppe-venter')?.textContent).toBe('Ikke begynt 1')
      expect(rute('f', I_DAG).textContent).toMatch(/Ikke begynt$/)
      cleanup()
      // En kollega: ingen linje, og den som ikke har begynt, har ingen rad før uka hun begynner.
      const k = await visKalender(med('a'))
      expect(linje()).toBeNull()
      expect(rute('a', I_DAG)).not.toBeNull()
      expect(rute('f', I_DAG)).toBeNull()
      await tilVisning(k, 'd', '.dagvisning')
      expect(document.querySelector('#dag-gruppe-venter')).toBeNull()
    })

    it('en status fra et eldre oppsett har navnet den hadde da, i alle fire visningene og i leseboblen for en kollega', async () => {
      const g = grunnlag('reader', 'b')
      const naa = g.regelsett[0]!
      const for_ = { ...naa, statuses: naa.statuses.map((x) => (x.id === S.away ? { ...x, name: 'Borte før' } : x)) }
      lagret('a', '2026-11-10', S.away)
      const u = await visKalender({ ...g, regelsett: [for_, { ...naa, version: 2, effectiveFrom: '2026-11-20' }] })
      for (let i = 0; i < 3; i++) await u.click(screen.getByRole('button', { name: 'Forrige' }))
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      await u.click(rute('a', '2026-11-10'))
      expect(within(screen.getByRole('dialog')).getByText('Borte før')).toBeTruthy()
      await u.keyboard('{Escape}')
      const vist = await iAlleVisninger(u, 'a', '2026-11-10')
      for (const [hvor, t] of Object.entries(vist)) expect([hvor, t.includes('Borte før')]).toEqual([hvor, true])
    })
  })
})
