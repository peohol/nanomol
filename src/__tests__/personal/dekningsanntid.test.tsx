// @vitest-environment jsdom
/**
 * Dekningen i en kalender som står åpen når kvalifikasjonene eller oppsettet
 * endres (P7b, #659, docs/personal.md §8.7 «Sanntid»), mot den ekte
 * databasen (PGlite med alle migrasjonene), som den innloggede.
 *
 * For roller som ikke ser kvalifikasjonene, bygger dekningen på serverens
 * vurdering i hver registrering (`ukvalifisert`, `personal_kalender`). Den
 * vurderingen bygger på grunnlaget, så når dørklokken ringer for grunnlaget,
 * hentes alt som er hentet på nytt, og et svar som var underveis, forkastes.
 * For vaktplanansvarlig er det kvalifikasjonene i grunnlaget som endres. Begge
 * rollene skal se den samme dekningen i kalenderen (`Kalenderdata`) som på
 * forsiden (`hentLesbarplan`), uten å laste siden på nytt:
 *
 * - kvalifikasjonen avsluttes og gis igjen;
 * - endringen skjer mens en annen måned vises, og den tidligere hentede
 *   måneden vises igjen;
 * - et svar som ble lest før endringen, kommer etter den;
 * - oppsettet endres, så statusen ikke lenger krever kvalifikasjon, og tilbake.
 *
 * Bare syntetiske medarbeidere i Sandkasse.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useCallback, useState, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, addMonths, endOfMonth, holidaysForYear, startOfMonth, weekdayIndex } from '@delt/personal/dates'
import { dayCoverage } from '@delt/personal/rules'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { byggPersonaldatabase, grunnlag, settPublisertTil } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  kall: [] as string[],
  /** Svaret på neste kall til funksjonen holdes tilbake til løftet er innfridd; det er lest før (én gang). */
  hold: new Map<string, Promise<void>>(),
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../gruppechat/dorklokke').Dorklokkevalg>(),
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    from: (tabell: string) => {
      const filter: Record<string, unknown> = {}
      const kjor = async () => {
        if (tabell !== 'personal_klokker') throw new Error(`Ukjent tabell i testen: ${tabell}`)
        const data = await t.p!.kall(
          t.bruker,
          `select coalesce(jsonb_agg(jsonb_build_object('maned', k.maned, 'siste_endring', k.siste_endring)), '[]'::jsonb)
           from public.personal_klokker k where k.fagmiljo_id = $1 and k.slag = $2`,
          [filter.fagmiljo_id, filter.slag],
        )
        return { data, error: null }
      }
      const sporring = {
        select: () => sporring,
        eq: (kolonne: string, verdi: unknown) => {
          filter[kolonne] = verdi
          return sporring
        },
        then: (ok: (v: unknown) => unknown, feil: (e: unknown) => unknown) => kjor().then(ok, feil),
      }
      return sporring
    },
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push(funksjon)
      const svar = await (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
      const hold = t.hold.get(funksjon)
      if (hold) {
        t.hold.delete(funksjon)
        await hold
      }
      return svar
    },
  }),
}))
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../gruppechat/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { hentLesbarplan } = await import('../../personal/forside/plan')

const V1 = S_ID.duty1
const ROLLER = { kollega: 'vanligB', vaktplanansvarlig: 'adminB' } as const
const VENT = { timeout: 10_000 }

let iDag: IsoDate
/** Vakten: en arbeidsdag minst en uke frem, og en dag i måneden etter. */
let vaktdag: IsoDate
let nesteManed: IsoDate
/** Den syntetiske medarbeideren med vakten. */
let medarbeider: string

const p = () => t.p!

function arbeidsdag(fra: IsoDate): IsoDate {
  let d = fra
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1)
  return d
}

/** Kvalifikasjonene vaktplanansvarlig gir medarbeideren i Medarbeidere (fra i dag), fra revisjonen som er lagret nå. */
async function kvalifiser(statuser: string[]) {
  const m = (await grunnlag(p(), 'adminB')).medarbeidere.find((x) => x.id === medarbeider) as unknown as { revisjon: number }
  await p().kall('adminB', 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [p().S, medarbeider, JSON.stringify(statuser), m.revisjon])
}

/** Lokal administrator lagrer oppsettet med Vakt 1 med eller uten krav om kvalifikasjon. */
async function kreverKvalifikasjon(krever: boolean) {
  const { version, effectiveFrom: _e, ...regler } = (await grunnlag(p(), 'arkitektB')).regelsett.at(-1)! as unknown as Record<string, unknown> & {
    version: number
    effectiveFrom: string
    statuses: { id: string; requiresQualification?: boolean }[]
  }
  const statuses = regler.statuses.map((s) => (s.id === V1 ? { ...s, requiresQualification: krever } : s))
  await p().kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [
    p().S,
    JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: { ...regler, statuses } }),
    version,
  ])
}

/** Dørklokken ringer for grunnlaget (eller for en måned med `{ maned }`), slik den gjør etter endringene over. */
const ring = (rad: Record<string, unknown> = { maned: null }) =>
  act(() => {
    for (const k of t.klokker) k.vedRinging(null, rad)
  })

/** Hvor mange som mangler på Vakt 1 vaktdagen. */
const mangler = (state: PlannerState) => dayCoverage(state, vaktdag, iDag).find((s) => s.status.id === V1)?.missing

/** Forsiden for vaktdagen, som den innloggede: grunnlaget og registreringene hentet sammen. */
async function forsiden() {
  const plan = await hentLesbarplan(p().S, () => ({ fra: vaktdag, til: vaktdag }))
  return mangler(plan!.state)
}

/** Kalenderen som står åpen for den innloggede, med grunnlaget hentet på nytt når den ber om det. */
async function apneKalenderen() {
  const forste = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p(), t.bruker)), p().S)
  function Med({ children }: { children: ReactNode }) {
    const [g, settG] = useState(forste)
    const hentGrunnlag = useCallback(async () => {
      settG(lesKalendergrunnlag(lesGrunnlag(await grunnlag(p(), t.bruker)), p().S))
      return true
    }, [])
    return (
      <Kalenderdata fagmiljo={p().S} grunnlag={g} hentGrunnlag={hentGrunnlag}>
        {children}
      </Kalenderdata>
    )
  }
  const r = renderHook(() => useKalender(), { wrapper: Med })
  const vis = async (dag: IsoDate) => {
    const [fra, til] = [startOfMonth(dag), endOfMonth(dag)]
    act(() => r.result.current.vis(fra, til))
    await waitFor(() => expect(r.result.current.hentet(fra, til)).toBe(true), VENT)
  }
  await vis(vaktdag)
  /** Venter til kalenderen er ferdig oppdatert og viser `n` som mangler, og kontrollerer at forsiden sier det samme. */
  const viser = async (n: number) => {
    await waitFor(() => {
      expect(r.result.current.oppdateres).toBe(false)
      expect(mangler(r.result.current.state)).toBe(n)
    }, VENT)
    expect(await forsiden()).toBe(n)
  }
  return { r, vis, viser }
}

beforeAll(async () => {
  t.p = await byggPersonaldatabase()
  await p().kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p().S])
  await p().kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p().S, p().id('adminB')])
  const g = await grunnlag(p(), 'adminB')
  iDag = g.i_dag
  vaktdag = arbeidsdag(addDays(iDag, 7))
  nesteManed = arbeidsdag(addMonths(startOfMonth(vaktdag), 1))
  medarbeider = g.medarbeidere[0]!.id
}, 120_000)

afterAll(async () => {
  await p().db.close()
})

// Hver rolle begynner med én gyldig, publisert Vakt 1 på vaktdagen, og Vakt 1 krever kvalifikasjon.
beforeEach(async () => {
  await p().somServer(async (tx) => {
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p().S])
    await tx.query('delete from personal.kvalifikasjoner where medarbeider_id = $1', [medarbeider])
    await tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, '2026-01-01')`, [medarbeider, V1])
  })
  await settPublisertTil(p(), nesteManed)
  await p().kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
    p().S,
    JSON.stringify([{ medarbeider, dato: vaktdag, revisjon: null, status: V1 }]),
  ])
  t.kall.length = 0
  t.hold.clear()
})

afterEach(() => {
  cleanup()
})

describe.each(Object.entries(ROLLER))('kalenderen står åpen som %s', (_navn, person) => {
  beforeEach(() => {
    t.bruker = person
  })

  it('dekningen følger kvalifikasjonen når den avsluttes og gis igjen, på begge flatene', async () => {
    const k = await apneKalenderen()
    await k.viser(0)
    await kvalifiser([])
    ring()
    await k.viser(1)
    await kvalifiser([V1])
    ring()
    await k.viser(0)
  })

  it('en måned som er hentet før endringen, viser den nye dekningen når den vises igjen', async () => {
    const k = await apneKalenderen()
    await k.viser(0)
    await k.vis(nesteManed)
    await kvalifiser([])
    ring()
    await waitFor(() => expect(k.r.result.current.oppdateres).toBe(false), VENT)
    await k.vis(vaktdag)
    await k.viser(1)
  })

  it('et svar som ble lest før endringen og kommer etter den, vises ikke som oppdatert', async () => {
    const k = await apneKalenderen()
    await k.viser(0)
    // Måneden hentes på nytt (en annen endring i måneden), og svaret er lest før kvalifikasjonen avsluttes.
    let slipp!: () => void
    t.hold.set('personal_kalender', new Promise<void>((ok) => (slipp = ok)))
    const for_ = t.kall.filter((f) => f === 'personal_kalender').length
    ring({ maned: vaktdag })
    await waitFor(() => expect(t.kall.filter((f) => f === 'personal_kalender').length).toBe(for_ + 1), VENT)
    await kvalifiser([])
    ring()
    // Ringingen er tatt imot (dørklokken samler ringingene i et kvart sekund) før det gamle svaret kommer.
    await act(() => new Promise<void>((ok) => setTimeout(ok, 400)))
    await act(async () => {
      slipp()
      await Promise.resolve()
    })
    // Det gamle svaret er forkastet: kalenderen er enten under oppdatering eller viser den nye dekningen.
    expect(k.r.result.current.oppdateres || mangler(k.r.result.current.state) === 1).toBe(true)
    await k.viser(1)
  })

  it('dekningen følger oppsettet når statusen ikke lenger krever kvalifikasjon, og tilbake', async () => {
    const k = await apneKalenderen()
    await kvalifiser([])
    ring()
    await k.viser(1)
    await kreverKvalifikasjon(false)
    ring()
    await k.viser(0)
    await kreverKvalifikasjon(true)
    ring()
    await k.viser(1)
  })
})
