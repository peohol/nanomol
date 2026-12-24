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
 * For kollegaen bygger dekningen både på grunnlaget (om statusen krever
 * kvalifikasjon) og på serverens vurdering i registreringene. Grunnlaget og
 * månedene hentes hver for seg, så de vises som én oppdatering: til begge er
 * hentet etter ringingen, står det forrige bildet, merket som under
 * oppdatering. Det prøves med svaret på grunnlaget og på måneden holdt tilbake
 * hver for seg, med kravet slått på og av, med en ny ringing mens den første
 * oppdateringen pågår, og etter frakobling og tilkobling. Grunnlaget og
 * månedene vises bare sammen når de er lest fra samme versjon, også når bare
 * grunnlaget hentes på nytt uten ringing (ved midnatt eller direkte).
 *
 * Bare syntetiske medarbeidere i Sandkasse.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useMemo, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, addMonths, endOfMonth, startOfMonth } from '@delt/personal/dates'
import { arbeidsdagFra } from './arbeidsdager'
import { dayCoverage } from '@delt/personal/rules'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { byggPersonaldatabase, grunnlag, settPublisertTil } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  kall: [] as string[],
  /** Svaret på neste kall til funksjonen holdes tilbake til løftet er innfridd; det er lest før (én gang). */
  hold: new Map<string, Promise<void>>(),
  /** Funksjonene som har svart, i rekkefølge (etter at et holdt svar er sluppet). */
  svart: [] as string[],
  /** Neste kall til funksjonen venter med å lese fra databasen til løftet er innfridd (én gang). */
  forLesing: new Map<string, Promise<void>>(),
  /** Det kalenderen har vist, tegning for tegning: om måneden med vakten er hentet, om den oppdateres, og hvor mange som mangler. */
  vist: [] as { hentet: boolean; oppdateres: boolean; mangler: number | undefined }[],
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../sanntid/dorklokke').Dorklokkevalg>(),
  /** Dagens dato i appen, når testen har latt det bli midnatt (`null`: den virkelige). */
  iDag: null as string | null,
}))

vi.mock('@delt/personal/dates', async (original) => {
  const m = await original<typeof import('@delt/personal/dates')>()
  return { ...m, todayIn: (tidssone: string) => t.iDag ?? m.todayIn(tidssone) }
})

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
      const forLesing = t.forLesing.get(funksjon)
      if (forLesing) {
        t.forLesing.delete(funksjon)
        await forLesing
      }
      const svar = await (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
      const hold = t.hold.get(funksjon)
      if (hold) {
        t.hold.delete(funksjon)
        await hold
      }
      t.svart.push(funksjon)
      return svar
    },
  }),
}))
vi.mock('../../auth/okt', async (o) => ({ ...(await o<object>()), useProfil: () => ({ id: t.bruker }) }))
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
vi.mock('../../sanntid/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../sanntid/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { useGrunnlag } = await import('../../personal/lagretGrunnlag')
const { nullstillMellomlageret } = await import('../hjelp/mellomlager')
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

/** Den første hverdagen uten helligdag fra og med `fra`. */
const arbeidsdag = (fra: IsoDate) => arbeidsdagFra(fra)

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

/** Holder tilbake svaret på neste kall til funksjonen (det er lest før), og gir det som slipper det. */
function holdNeste(funksjon: string) {
  let slipp!: () => void
  t.hold.set(funksjon, new Promise<void>((ok) => (slipp = ok)))
  return () =>
    act(async () => {
      slipp()
      await new Promise((ok) => setTimeout(ok, 0))
    })
}

/** Holder neste kall til funksjonen tilbake før det leser fra databasen, og gir det som slipper det. */
function holdForLesing(funksjon: string) {
  let slipp!: () => void
  t.forLesing.set(funksjon, new Promise<void>((ok) => (slipp = ok)))
  return () =>
    act(async () => {
      slipp()
      await new Promise((ok) => setTimeout(ok, 0))
    })
}
/** Venter til et kall til funksjonen er begynt (og står og venter på å lese, med `holdForLesing`). */
const venterPaLesing = (funksjon: string) => waitFor(() => expect(t.forLesing.has(funksjon)).toBe(false), VENT)

/**
 * Kontrollerer at ingen tegning fra og med `fra` har vist den hentede måneden som ferdig oppdatert med en annen
 * dekning enn `n`: et bilde satt sammen av to versjoner av grunnlaget vises aldri som samstemt.
 */
function aldriFerdigMedAnnet(fra: number, n: number) {
  const feil = t.vist.slice(fra).filter((v) => v.hentet && !v.oppdateres && v.mangler !== n)
  expect(feil, 'en blandet tilstand vist som ferdig').toEqual([])
}

/** Venter til et kall til funksjonen er lest (det holdte svaret er tatt), og til et nytt svar fra `annen` er behandlet. */
async function lestOgSvart(holdt: string, annen: string, fra: number) {
  await waitFor(() => {
    expect(t.hold.has(holdt)).toBe(false)
    expect(t.svart.filter((f) => f === annen).length).toBeGreaterThan(fra)
  }, VENT)
  await act(() => new Promise<void>((ok) => setTimeout(ok, 50)))
}
const svar = (funksjon: string) => t.svart.filter((f) => f === funksjon).length

/**
 * Kalenderen som står åpen for den innloggede, i rammen slik siden har den: grunnlaget hentes
 * gjennom mellomlageret med `useGrunnlag` (bare den siste hentingen vises, og et uendret grunnlag
 * er det samme objektet, #898), og på nytt når kalenderen ber om det.
 */
async function apneKalenderen() {
  function Med({ children }: { children: ReactNode }) {
    const { tilstand, hentPaNytt } = useGrunnlag(p().S)
    const data = tilstand.status === 'klar' && tilstand.data.finnes ? tilstand.data.grunnlag : null
    const g = useMemo(() => (data ? lesKalendergrunnlag(data, p().S) : null), [data])
    if (!g) return null
    return (
      <Kalenderdata fagmiljo={p().S} grunnlag={g} hentGrunnlag={hentPaNytt}>
        {children}
      </Kalenderdata>
    )
  }
  const r = renderHook(
    () => {
      const k = useKalender()
      t.vist.push({ hentet: k.hentet(startOfMonth(vaktdag), endOfMonth(vaktdag)), oppdateres: k.oppdateres, mangler: mangler(k.state) })
      return k
    },
    { wrapper: Med },
  )
  await waitFor(() => expect(r.result.current).toBeTruthy(), VENT)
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
    // Ingen ny runde underveis ble til en feil («Kalenderen ble endret mens den ble hentet»).
    expect(r.result.current.hentefeil).toBeNull()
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
  await nullstillMellomlageret()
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
  t.svart.length = 0
  t.vist.length = 0
  t.hold.clear()
  t.forLesing.clear()
  t.iDag = null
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

describe('kalenderen står åpen som kollega: grunnlaget og månedene vises som én oppdatering', () => {
  // Vakt 1 krever kvalifikasjon ved starten av hver test (testene over kan ha slått kravet av).
  beforeEach(async () => {
    t.bruker = ROLLER.kollega
    await kreverKvalifikasjon(true)
  })

  /** Kalenderen er under oppdatering og viser fortsatt det forrige, samstemte bildet. */
  const underOppdatering = (k: Awaited<ReturnType<typeof apneKalenderen>>, n: number) => {
    expect(k.r.result.current.oppdateres).toBe(true)
    expect(mangler(k.r.result.current.state)).toBe(n)
  }

  it.each([
    ['på', 'grunnlaget'],
    ['på', 'måneden'],
    ['av', 'grunnlaget'],
    ['av', 'måneden'],
  ] as const)('kravet om kvalifikasjon slås %s, og svaret på %s kommer sist', async (retning, sist) => {
    const [for_, etter] = retning === 'på' ? [false, true] : [true, false]
    await kvalifiser([])
    await kreverKvalifikasjon(for_)
    const k = await apneKalenderen()
    const [gammel, ny] = [for_ ? 1 : 0, etter ? 1 : 0]
    await k.viser(gammel)
    const [holdt, annen] = sist === 'grunnlaget' ? ['personal_grunnlag', 'personal_kalender'] : ['personal_kalender', 'personal_grunnlag']
    const slipp = holdNeste(holdt)
    const fra = svar(annen)
    await kreverKvalifikasjon(etter)
    ring()
    await lestOgSvart(holdt, annen, fra)
    underOppdatering(k, gammel)
    const [kalender, grunnlaget] = [svar('personal_kalender'), svar('personal_grunnlag')]
    await slipp()
    await k.viser(ny)
    await act(() => new Promise<void>((ok) => setTimeout(ok, 300)))
    // Ikke flere kall etter svaret enn før mellomlageret (som på main): rundene som feiler, ville gi flere.
    expect(svar('personal_kalender') - kalender).toBeLessThanOrEqual(sist === 'grunnlaget' ? 1 : 2)
    expect(svar('personal_grunnlag') - grunnlaget).toBeLessThanOrEqual(sist === 'grunnlaget' ? 3 : 2)
  })

  it('en ny ringing mens den første oppdateringen pågår: bare det som er hentet etter den siste, vises', async () => {
    await kvalifiser([])
    const k = await apneKalenderen()
    await k.viser(1)
    const slippForste = holdNeste('personal_grunnlag')
    let fra = svar('personal_kalender')
    // Medarbeideren blir kvalifisert …
    await kvalifiser([V1])
    ring()
    await lestOgSvart('personal_grunnlag', 'personal_kalender', fra)
    underOppdatering(k, 1)
    // … og oppsettet endres før grunnlaget er kommet: Vakt 1 krever ikke lenger kvalifikasjon.
    const slippAndre = holdNeste('personal_grunnlag')
    fra = svar('personal_kalender')
    await kreverKvalifikasjon(false)
    ring()
    await lestOgSvart('personal_grunnlag', 'personal_kalender', fra)
    underOppdatering(k, 1)
    // Svaret på den første hentingen er forbigått av den andre, og avslutter ikke oppdateringen.
    await slippForste()
    await act(() => new Promise<void>((ok) => setTimeout(ok, 50)))
    underOppdatering(k, 1)
    await slippAndre()
    await k.viser(0)
  })

  it('frakobling og tilkobling: alt hentes på nytt som én oppdatering, og sanntiden friskmeldes', async () => {
    const k = await apneKalenderen()
    await k.viser(0)
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('frakoblet')
    })
    expect(k.r.result.current.sanntidNede).toBe(true)
    await kvalifiser([])
    const slipp = holdNeste('personal_grunnlag')
    const fra = svar('personal_kalender')
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('tilkoblet')
    })
    await lestOgSvart('personal_grunnlag', 'personal_kalender', fra)
    underOppdatering(k, 0)
    await slipp()
    await k.viser(1)
    expect(k.r.result.current.sanntidNede).toBe(false)
  })
})

/**
 * Lesningene havner på hver sin side av en endring i oppsettet, og dørklokken ringer ikke for den før alt er behandlet
 * (den kan være forsinket eller nede): grunnlaget og kalenderen svarer med grunnlagets dørklokke, og appen viser dem
 * bare sammen når klokkene er like. Ellers hentes alt på nytt, uten ny innlasting og uten ny ringing.
 */
describe('kalenderen står åpen som kollega: grunnlaget og månedene er lest fra samme versjon', () => {
  beforeEach(async () => {
    t.bruker = ROLLER.kollega
    await kvalifiser([])
    // Utgangspunktet: Vakt 1 krever ikke kvalifikasjon, så den ukvalifiserte vakten dekker plassen.
    await kreverKvalifikasjon(false)
  })

  it.each([
    ['måneden leses før endringen, grunnlaget etter', 'personal_grunnlag', 'personal_kalender'],
    ['grunnlaget leses før endringen, måneden etter', 'personal_kalender', 'personal_grunnlag'],
  ] as const)('%s', async (_navn, sist, forst) => {
    const k = await apneKalenderen()
    await k.viser(0)
    // En samlet oppdatering begynner (en annen endring i grunnlaget); den ene lesningen venter.
    const slipp = holdForLesing(sist)
    const fra = svar(forst)
    ring()
    await venterPaLesing(sist)
    await waitFor(() => expect(svar(forst)).toBeGreaterThan(fra), VENT)
    // Mellom lesningene: kravet om kvalifikasjon settes på. Dørklokken ringer ikke ennå.
    const etter = t.vist.length
    await kreverKvalifikasjon(true)
    await slipp()
    await k.viser(1)
    aldriFerdigMedAnnet(etter, 1)
    // Ringingen som kommer til slutt, endrer ingenting.
    ring()
    await k.viser(1)
  })

  /** Grunnlaget hentes på nytt uten ringing og uten at månedene hentes: ved midnatt, eller direkte fra kalenderen. */
  const hentGrunnlaget = {
    midnatt: () =>
      act(() => {
        t.iDag = addDays(iDag, 1)
        document.dispatchEvent(new Event('visibilitychange'))
      }),
    direkte: (k: Awaited<ReturnType<typeof apneKalenderen>>) =>
      act(() => {
        void k.r.result.current.bekreftTilgang()
      }),
  }

  it.each([
    ['midnatt', 'på'],
    ['midnatt', 'av'],
    ['direkte', 'på'],
    ['direkte', 'av'],
  ] as const)('nytt grunnlag fra en annen versjon enn den hentede måneden (%s, kravet slås %s), uten ringing', async (vei, retning) => {
    const [for_, etter] = retning === 'på' ? [false, true] : [true, false]
    const [gammel, ny] = [for_ ? 1 : 0, etter ? 1 : 0]
    await kreverKvalifikasjon(for_)
    const k = await apneKalenderen()
    await k.viser(gammel)
    const fra = svar('personal_kalender')
    // Oppsettet endres; dørklokken ringer ikke (forsinket eller nede).
    await kreverKvalifikasjon(etter)
    const slipp = holdNeste('personal_grunnlag')
    await hentGrunnlaget[vei](k)
    await waitFor(() => expect(t.hold.has('personal_grunnlag')).toBe(false), VENT)
    // Fra og med tegningen der det nye grunnlaget kommer.
    const vist = t.vist.length
    await slipp()
    // Måneden hentes på nytt av kalenderen selv (før forsiden spør), ikke av brukeren eller en ringing.
    await waitFor(() => expect(svar('personal_kalender')).toBeGreaterThan(fra), VENT)
    await k.viser(ny)
    aldriFerdigMedAnnet(vist, ny)
  })

  it('første henting: grunnlaget er lest før endringen og måneden etter, uten ringing', async () => {
    const slipp = holdForLesing('personal_kalender')
    const apnet = apneKalenderen()
    await venterPaLesing('personal_kalender')
    await kreverKvalifikasjon(true)
    await slipp()
    const k = await apnet
    await k.viser(1)
    aldriFerdigMedAnnet(0, 1)
  })

  it('tilkobling igjen: en endring mens kanalen var nede og en til mellom lesningene, uten ringing', async () => {
    await kreverKvalifikasjon(true)
    const k = await apneKalenderen()
    await k.viser(1)
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('frakoblet')
    })
    await kreverKvalifikasjon(false)
    const slipp = holdForLesing('personal_grunnlag')
    const fra = svar('personal_kalender')
    const etter = t.vist.length
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('tilkoblet')
    })
    await venterPaLesing('personal_grunnlag')
    await waitFor(() => expect(svar('personal_kalender')).toBeGreaterThan(fra), VENT)
    await kreverKvalifikasjon(true)
    await slipp()
    await k.viser(1)
    aldriFerdigMedAnnet(etter, 1)
    expect(k.r.result.current.sanntidNede).toBe(false)
  })
})

describe('kalenderen står åpen som kollega: grunnlaget er uendret (#898)', () => {
  beforeEach(async () => {
    t.bruker = ROLLER.kollega
    await kreverKvalifikasjon(true)
  })

  // Mellomlageret gir tilbake det samme grunnlaget når ingenting er endret: den samlede oppdateringen blir likevel
  // ferdig, og en annens endring etterpå vises.
  it('tilkobling igjen uten endringer: oppdateringen blir ferdig, og en annens nye vakt vises', async () => {
    const k = await apneKalenderen()
    await k.viser(0)
    const fra = svar('personal_grunnlag')
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('frakoblet')
    })
    act(() => {
      for (const kl of t.klokker) kl.vedStatus('tilkoblet')
    })
    await waitFor(() => expect(svar('personal_grunnlag')).toBeGreaterThan(fra), VENT)
    await k.viser(0)
    // En annen arbeidsdag i måneden kalenderen viser: den etter, eller den før når vaktdagen er månedens siste.
    const neste = arbeidsdag(addDays(vaktdag, 1))
    const dag = neste <= endOfMonth(vaktdag) ? neste : arbeidsdagFra(addDays(vaktdag, -1), -1)
    await p().kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p().S, JSON.stringify([{ medarbeider, dato: dag, revisjon: null, status: V1 }])])
    ring({ maned: dag })
    await waitFor(() => expect(k.r.result.current.state.entries.some((e) => e.date === dag && e.personId === medarbeider)).toBe(true), VENT)
    expect(k.r.result.current.oppdateres).toBe(false)
  })
})
