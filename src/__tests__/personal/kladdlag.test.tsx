// @vitest-environment jsdom
/**
 * Vaktplankladden i appen (`Kladdlag.tsx`, P4b, #633) mot den ekte
 * databasen (PGlite med alle migrasjonene): kalenderens data og kladdlaget
 * gjør de samme kallene som i nettleseren, som den innloggede.
 *
 * - En vakt etter publisert plan går i kladden: den vises for
 *   vaktplanansvarlig, men står ikke i den operative planen, og kollegene ser
 *   dagen som ikke publisert (A-PUB-01, K-KLA-1).
 * - En operativ status fra vaktplanansvarlig tar cellen ut av kladden (K-KLA-2).
 * - Angre og gjør om går ett steg av gangen, i laget steget hører til, i den
 *   rekkefølgen stegene ble gjort (A-ANG-01).
 * - En kollegas egen status gjør kladdcellen til en konflikt som ikke legges
 *   over, og som kan tas ut av kladden (K-TIL-7, A-PUB-06).
 * - Publiseringen krever bekreftelse av de udekkede plassene, med antallet
 *   databasen fant når det var et annet; tilbaketrekkingen gjør den til kladd
 *   igjen (A-PUB-02, A-PUB-03, A-PUB-09).
 * - Låsen lagres og fjernes med vakten i kladden, også ved angre og gjør om
 *   (A-PUB-04). «Avbryt» forkaster kladden slik den ble bekreftet (A-PUB-10).
 * - Bekreftelsene gjelder nøyaktig kladden og planen som ble vist, og den
 *   publiseringen som ble vist (A-PUB-02, A-PUB-09).
 * - En endring regnet ut fra det brukeren så, avvises når en berørt celle er
 *   endret siden, og andres endringer i andre celler står (K-DAT-2).
 * - En operativ endring som tar en vakt ut av kladden, setter den inn igjen
 *   når den angres, i samme kall (A-ANG-01, A-ANG-02).
 *
 * Bare syntetiske medarbeidere i Sandkasse.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { STATUS_IDS as S_ID, withReferentTask } from '@delt/personal/catalog'
import { setExemption, setStatus } from '@delt/personal/commands'
import { addDays } from '@delt/personal/dates'
import { arbeidsdag as arbeidsdagEtter, arbeidsdager } from './arbeidsdager'
import { setEntryLocked } from '@delt/personal/allocation/proposal'
import type { PlannerState, RuleSet } from '@delt/personal/types'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, migrasjon, nyOppsettversjon, publiserKladden, settPublisertTil, type Personaldatabase } from './database'

/** Databasen og den innloggede, for klienten og dørklokken under. */
const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  /** Funksjoner som feiler én gang, som et brudd i nettverket. */
  feilEnGang: new Set<string>(),
  /** Det neste kallet til funksjonen venter på løftet før det gjøres (et tregt nett på vei til databasen). */
  venterFor: new Map<string, Promise<void>>(),
  /** Svaret på det neste kallet til funksjonen venter på løftet etter at det er gjort (et tregt svar). */
  venterEtter: new Map<string, Promise<void>>(),
  ringer: null as null | ((n: number | null, rad?: Record<string, unknown> | null) => void),
  /** Sanntidens tilstand, som når kanalen kobles til igjen. */
  status: null as null | ((status: string) => void),
}))

// Klienten kaller funksjonene i testdatabasen som den innloggede, med navngitte argumenter som PostgREST.
vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      const for_ = t.venterFor.get(funksjon)
      t.venterFor.delete(funksjon)
      await for_
      if (t.feilEnGang.delete(funksjon)) return { data: null, error: { code: '08006', message: 'Nettverksfeil i testen.' } }
      const svar = await (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
      const etter = t.venterEtter.get(funksjon)
      t.venterEtter.delete(funksjon)
      if (!svar.error) await etter
      return svar
    },
    auth: { getSession: async () => ({ data: { session: { access_token: (await import('./database')).testtoken(t.bruker) } } }) },
  }),
}))
// Rutenettet telles hver gang det tegnes (#1112, `rutenettteller.ts`).
vi.mock('../../personal/kalender/visninger/Ukevisning', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/visninger/Ukevisning')>()
  return { ...ekte, Ukevisning: (await import('./rutenettteller')).tellende(ekte.Ukevisning) }
})
vi.mock('../../personal/kalender/visninger/Tidslinje', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/visninger/Tidslinje')>()
  return { ...ekte, Tidslinje: (await import('./rutenettteller')).tellende(ekte.Tidslinje) }
})
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
// Dørklokken ringer når testen sier det, som sanntiden gjør etter en endring fra en annen.
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_fagmiljo: string, valg: { vedRinging: (n: number | null, rad?: Record<string, unknown> | null) => void; vedStatus?: (status: string) => void }) => {
    t.ringer = valg.vedRinging
    t.status = valg.vedStatus ?? null
    return () => {
      t.ringer = null
      t.status = null
    }
  },
}))

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { rutenett, tegnetFerdig } = await import('./rutenettteller')
const { Kladdlaget, useKladd, udekketIPlanen, OPPDATERES } = await import('../../personal/kalender/Kladdlag')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { dato, dekningFor } = await import('../../personal/kalender/visning')
const { Kalender } = await import('../../personal/kalender/Kalender')
const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')
const { Vaktfordeling } = await import('../../personal/kalender/Vaktfordeling')
const { Meldinger } = await import('../../personal/kalender/deler')
const { behandleFordeling, KLADD_ANNEN } = await import('../../personal/fordeling/endepunkt')
const { FORDELINGSADRESSE } = await import('../../personal/kalender/kladdmodell')

let p: Personaldatabase
let iDag: string
/** Ti hverdager uten helligdag på rad, fra en uke frem. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
/** Handlingen i hvert kall til fordelingsendepunktet (forslag eller belastning). */
const fordelingskall: string[] = []
/** Det neste kallet med handlingen venter på løftet, eller svarer med statuskoden i stedet. */
const fordelingsvar = new Map<string, Promise<void> | number>()
/** Grunnlaget hentes på nytt (rollen bekreftes), som siden gjør det. */
const hentGrunnlag = vi.fn(async () => true)
const V1 = S_ID.duty1
const V2 = S_ID.duty2

/** Den første hverdagen uten helligdag minst `n` dager frem. */
const arbeidsdag = (n: number) => arbeidsdagEtter(iDag, n)

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // Serverendepunktet for forslaget kjøres i prosessen, mot testdatabasen.
  vi.stubGlobal('fetch', async (adresse: string, init?: RequestInit) => {
    expect(adresse).toBe(FORDELINGSADRESSE)
    const handling = (JSON.parse(String(init?.body ?? '{}')) as { handling?: string }).handling ?? 'forslag'
    fordelingskall.push(handling)
    const neste = fordelingsvar.get(handling)
    fordelingsvar.delete(handling)
    if (typeof neste === 'number') return new Response(JSON.stringify({ feil: `Testfeil ${neste}.` }), { status: neste })
    await neste
    return behandleFordeling(new Request(`http://lokal${adresse}`, init), {}, fordelingsoppsett(p))
  })
  p = await byggPersonaldatabase()
  t.p = p
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  dag.push(...arbeidsdager(iDag, 7, 10))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

// Hver test begynner med en tom kalender uten kladd og uten publisert omfang: alle vakter fra i dag hører til kladden.
beforeEach(async () => {
  fordelingsvar.clear()
  hentGrunnlag.mockClear()
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

afterEach(() => cleanup())

/** Kalenderens data med kladdlaget, som den innloggede ser dem, med de ti dagene hentet (`streng`: i StrictMode, som i utviklingsmodus). */
async function apne(bruker: Person, streng = false) {
  cleanup()
  t.bruker = bruker
  const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, bruker)), p.S)
  const lag = ({ children }: { children: ReactNode }) => (
    <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
      <Kladdlaget>{children}</Kladdlaget>
    </Kalenderdata>
  )
  const wrapper = streng ? ({ children }: { children: ReactNode }) => <StrictMode>{lag({ children })}</StrictMode> : lag
  const r = renderHook(
    () => {
      const kal = useKalender()
      const k = useKladd()
      const { vis } = kal
      useEffect(() => vis(dag[0]!, dag[9]!), [vis])
      return { kal, k }
    },
    { wrapper },
  )
  await waitFor(() => expect(r.result.current.kal.hentet(dag[0]!, dag[9]!) && r.result.current.k.hentet).toBe(true))
  return r
}
type Visning = Awaited<ReturnType<typeof apne>>

const celle = (s: PlannerState, navn: string, d: string) => s.entries.find((e) => e.personId === id(navn) && e.date === d)
/** Den operative cellen i databasen, slik den lokale administratoren ser den. */
const iDatabasen = async (navn: string, d: string) => (await kalender(p, 'arkitektB', d, d)).oppforinger.find((o) => o.medarbeider === id(navn))

/** Lagrer en endring av den viste planen slik visningene gjør (`commit`), og svarer om den ble lagret. */
async function lagre(r: Visning, label: string, endre: (s: PlannerState) => PlannerState): Promise<boolean> {
  const { kal } = r.result.current
  let ok = false
  await act(async () => {
    ok = await kal.commit(label, endre(kal.state))
  })
  return ok
}
const status = (navn: string, d: string, statusId: string) => (s: PlannerState) => {
  const res = setStatus(s, 'planner', { personId: id(navn), date: d, statusId }, { today: iDag })
  expect(res.applied).toBe(true)
  return res.state
}
/** Angrer eller gjør om, og venter til kallet er ferdig. */
async function steg(r: Visning, retning: 'undo' | 'redo') {
  await act(async () => r.result.current.kal[retning]())
  await waitFor(() => expect(r.result.current.k.arbeider || r.result.current.kal.lagrer()).toBe(false))
}
/** Et løfte testen slipper når den vil. */
function utsatt() {
  let slipp = () => {}
  const lofte = new Promise<void>((ok) => (slipp = ok))
  return { lofte, slipp }
}
/** Kladden i databasen: revisjonen og cellene med revisjonene. */
const kladdenNaa = async () => {
  const k = (await p.kall<{ kladd: { revisjon: number; celler: { medarbeider: string; dato: string; revisjon: number }[] } | null }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
  return k && { revisjon: k.revisjon, celler: k.celler.map((c) => [c.medarbeider, c.dato, c.revisjon]) }
}
/** Kladden får lov til å endre publisert plan (som etter en tilbaketrekking), og planen publiseres til og med `til`. */
async function tillatPublisert(til: string) {
  await p.somServer((tx) => tx.query('update personal.kladder set tillat_publisert = true where fagmiljo_id = $1', [p.S]))
  await settPublisertTil(p, til)
}
/** Dørklokken for kladden ringer, som etter en endring fra en annen. */
async function ringKladd(r: Visning) {
  const for_ = r.result.current.k.kladd
  act(() => t.ringer?.(1, { slag: 'kladd' }))
  await waitFor(() => expect(r.result.current.k.kladd).not.toBe(for_))
}

describe('kladden i kalenderen', () => {
  it('en vakt etter publisert plan går i kladden: vaktplanansvarlig ser den, den operative planen og kollegene ikke', async () => {
    const r = await apne('adminB')
    expect(r.result.current.k.planlegger).toBe(true)
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[0]!, V1))).toBe(true)
    const { kal, k } = r.result.current
    const vakt = celle(kal.state, 'Alma Berg', dag[0]!)
    expect(vakt?.statusId).toBe(V1)
    expect(k.erKladd(vakt)).toBe(true)
    expect(celle(k.operativ, 'Alma Berg', dag[0]!)).toBeUndefined()
    expect(k.kladd!.celler.map((c) => [c.personId, c.date, c.ny?.statusId])).toEqual([[id('Alma Berg'), dag[0], V1]])
    expect(await iDatabasen('Alma Berg', dag[0]!)).toBeUndefined()

    const kollega = await apne('vanligB')
    const { kal: kk, k: kk2 } = kollega.result.current
    expect(kk2.planlegger).toBe(false)
    expect(celle(kk.state, 'Alma Berg', dag[0]!)).toBeUndefined()
    // Dagen er ikke publisert: kollegaen ser verken kladden eller noen markering der (P7c).
    expect(kk.state.publishedThrough && dag[0]! <= kk.state.publishedThrough).toBeFalsy()
    expect(dekningFor(kk.state, dag[0]!, kk.today, false)).toEqual({ slots: [], udekket: [] })
  })

  it('en operativ status fra vaktplanansvarlig tar cellen ut av kladden', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[1]!, V1))).toBe(true)
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', dag[1]!, S_ID.vacation))).toBe(true)
    expect((await iDatabasen('Alma Berg', dag[1]!))?.status).toBe(S_ID.vacation)
    // Kladden kommer med svaret, før dørklokken ringer.
    expect(r.result.current.k.kladd).toBeNull()
    expect(celle(r.result.current.kal.state, 'Alma Berg', dag[1]!)?.statusId).toBe(S_ID.vacation)
  })

  it('angre og gjør om går ett steg av gangen, i laget steget hører til, i rekkefølgen stegene ble gjort', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Steg 1', status('Alma Berg', dag[2]!, V1))).toBe(true)
    expect(await lagre(r, 'Steg 2', status('Sanna Myhre', dag[3]!, S_ID.vacation))).toBe(true)
    expect(await lagre(r, 'Steg 3', status('Maja Holte', dag[2]!, V2))).toBe(true)
    const vist = () => {
      const s = r.result.current.kal.state
      return [
        celle(s, 'Alma Berg', dag[2]!)?.statusId ?? null,
        celle(s, 'Sanna Myhre', dag[3]!)?.statusId ?? null,
        celle(s, 'Maja Holte', dag[2]!)?.statusId ?? null,
      ]
    }
    expect(vist()).toEqual([V1, S_ID.vacation, V2])
    expect(r.result.current.kal.undoLabel).toBe('Steg 3')

    await steg(r, 'undo')
    expect(vist()).toEqual([V1, S_ID.vacation, null])
    expect(r.result.current.kal.undoLabel).toBe('Steg 2')
    await steg(r, 'undo')
    await waitFor(() => expect(vist()).toEqual([V1, null, null]))
    expect(await iDatabasen('Sanna Myhre', dag[3]!)).toBeUndefined()
    expect(r.result.current.kal.undoLabel).toBe('Steg 1')
    await steg(r, 'undo')
    expect(vist()).toEqual([null, null, null])
    expect(r.result.current.k.kladd).toBeNull()

    expect(r.result.current.kal.redoLabel).toBe('Steg 1')
    await steg(r, 'redo')
    expect(vist()).toEqual([V1, null, null])
    expect(r.result.current.kal.redoLabel).toBe('Steg 2')
    await steg(r, 'redo')
    await waitFor(() => expect(vist()).toEqual([V1, S_ID.vacation, null]))
    expect(r.result.current.kal.redoLabel).toBe('Steg 3')
    // Et nytt steg glemmer det som kunne gjøres om, i begge lagene.
    expect(await lagre(r, 'Steg 4', status('Maja Holte', dag[4]!, V1))).toBe(true)
    expect(r.result.current.kal.redoLabel).toBeNull()
  })

  it('en kollegas egen status gjør kladdcellen til en konflikt som ikke legges over, og som kan tas ut av kladden', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[4]!, V1))).toBe(true)
    // Alma Berg (vanligB med «Vis som») registrerer ferie selv.
    const k = await p.kall<{ kladd: { celler: { erstatter: unknown }[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])
    expect(k.kladd.celler[0]!.erstatter).toBeNull()
    await p.kall('vanligB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[4], revisjon: null, status: S_ID.vacation }]),
    ])
    await act(() => r.result.current.kal.hentPaNytt(dag[4]!, dag[4]!))
    await ringKladd(r)
    const { kal, k: lag } = r.result.current
    expect(lag.konflikter.map((c) => [c.personId, c.date])).toEqual([[id('Alma Berg'), dag[4]]])
    expect(celle(kal.state, 'Alma Berg', dag[4]!)?.statusId).toBe(S_ID.vacation)
    expect(lag.iKonflikt(id('Alma Berg'), dag[4]!)).toBeDefined()
    expect(lag.plan!.konflikter).toHaveLength(1)

    let ok = true
    // Bare konfliktene som ble vist: en annen liste tas ikke ut.
    await act(async () => {
      ok = await r.result.current.k.fjernKonflikter([])
    })
    expect(ok).toBe(false)
    expect(r.result.current.k.kladd?.celler).toHaveLength(1)
    await act(async () => {
      ok = await r.result.current.k.fjernKonflikter(r.result.current.k.konflikter)
    })
    expect(ok).toBe(true)
    expect(r.result.current.k.kladd).toBeNull()
    // En konflikt kan ikke settes inn igjen (den operative cellen er endret), så fjerningen er ikke et steg som kan angres.
    expect(r.result.current.kal.undoLabel).toBe('Vakt 1 satt')
  })

  it('publiserer med bekreftelse av de udekkede plassene, og tilbaketrekkingen gjør publiseringen til kladd igjen', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[5]!, V1))).toBe(true)
    const n = udekketIPlanen(r.result.current.k.plan)
    expect(n).toBeGreaterThan(0)

    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: false }
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, n + 1)
    })
    expect(svar).toEqual({ ok: false, udekket: n })
    expect(r.result.current.k.kladd).not.toBeNull()

    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, n)
    })
    expect(svar).toEqual({ ok: true })
    {
      const { kal, k } = r.result.current
      expect(k.kladd).toBeNull()
      expect(k.operativ.publishedThrough).toBe(dag[5])
      const vakt = celle(kal.state, 'Alma Berg', dag[5]!)
      expect(vakt?.statusId).toBe(V1)
      expect(k.erKladd(vakt)).toBe(false)
      expect(k.sistePublisering?.til).toBe(dag[5])
      expect(kal.undoLabel).toBeNull()
    }
    expect((await iDatabasen('Alma Berg', dag[5]!))?.status).toBe(V1)
    expect((await kalender(p, 'vanligB', dag[5]!, dag[5]!)).oppforinger).toHaveLength(1)

    let trukket = false
    await act(async () => {
      trukket = await r.result.current.k.trekkTilbake(r.result.current.k.sistePublisering!.id)
    })
    expect(trukket).toBe(true)
    const { kal, k } = r.result.current
    expect(k.sistePublisering).toBeNull()
    expect(k.operativ.publishedThrough).toBe(addDays(iDag, -1))
    expect(celle(k.operativ, 'Alma Berg', dag[5]!)).toBeUndefined()
    expect(k.erKladd(celle(kal.state, 'Alma Berg', dag[5]!))).toBe(true)
    expect(await iDatabasen('Alma Berg', dag[5]!)).toBeUndefined()
  })

  it('låser og låser opp vakten i kladden, også ved angre og gjør om, og publiserer den med låsen slik den står', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[6]!, V1))).toBe(true)
    const las = (laast: boolean) => (s: PlannerState) => setEntryLocked(s, 'planner', celle(s, 'Alma Berg', dag[6]!)!.id, laast)
    const iKladden = () => p.somServer(async (tx) => (await tx.query<{ laast: boolean }>('select laast from personal.kladdceller where fagmiljo_id = $1', [p.S])).rows[0]?.laast)
    const vist = () => !!celle(r.result.current.kal.state, 'Alma Berg', dag[6]!)?.locked
    expect(await lagre(r, 'Låst', las(true))).toBe(true)
    expect([vist(), await iKladden()]).toEqual([true, true])
    expect(await lagre(r, 'Låst opp', las(false))).toBe(true)
    expect([vist(), await iKladden()]).toEqual([false, false])
    await steg(r, 'undo')
    expect([vist(), await iKladden()]).toEqual([true, true])
    await steg(r, 'redo')
    expect([vist(), await iKladden()]).toEqual([false, false])
    await steg(r, 'undo')
    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: false }
    await act(async () => {
      const k = r.result.current.k
      svar = await k.publiser(k.grunnlag!, udekketIPlanen(k.plan))
    })
    expect(svar).toEqual({ ok: true })
    expect((await iDatabasen('Alma Berg', dag[6]!))?.laast).toBe(true)
  })

  it('«Avbryt» forkaster kladden slik den ble bekreftet, ikke en kladd en annen har endret siden', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[6]!, V1))).toBe(true)
    const sett = r.result.current.k.grunnlag!
    // En annen vaktplanansvarlig legger til en vakt i kladden.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[6], revisjon: null, erstatter_revisjon: null, status: V2 }]),
    ])
    await ringKladd(r)
    let ok = true
    await act(async () => {
      ok = await r.result.current.k.avbryt(sett)
    })
    expect(ok).toBe(false)
    expect(r.result.current.k.kladd?.celler).toHaveLength(2)

    await act(async () => {
      ok = await r.result.current.k.avbryt(r.result.current.k.grunnlag!)
    })
    expect(ok).toBe(true)
    expect(r.result.current.k.kladd).toBeNull()
    // Avbryt er ikke et steg som kan angres: stegene i kladden er glemt.
    expect(r.result.current.kal.undoLabel).toBeNull()
    expect((await p.kall<{ kladd: unknown }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd).toBeNull()
  })

  it('to endringer i samme kladdcelle angres og gjøres om etter hverandre, med revisjonskjeden bundet bare av egne steg', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1', status('Alma Berg', dag[7]!, V1))).toBe(true)
    expect(await lagre(r, 'Vakt 2', status('Alma Berg', dag[7]!, V2))).toBe(true)
    const vist = () => celle(r.result.current.kal.state, 'Alma Berg', dag[7]!)?.statusId ?? null
    expect(vist()).toBe(V2)
    await steg(r, 'undo')
    expect(vist()).toBe(V1)
    expect(r.result.current.kal.undoLabel).toBe('Vakt 1')
    await steg(r, 'undo')
    expect(vist()).toBeNull()
    expect(r.result.current.k.kladd).toBeNull()
    await steg(r, 'redo')
    expect(vist()).toBe(V1)
    await steg(r, 'redo')
    expect(vist()).toBe(V2)

    // En annen endrer cellen: angre stopper, og den andres arbeid står.
    const c = r.result.current.k.kladd!.celler[0]!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[7], revisjon: c.revisjon, erstatter_revisjon: null, status: V2, merknad: 'Fra en annen' }]),
    ])
    await ringKladd(r)
    await steg(r, 'undo')
    expect(r.result.current.k.kladd!.celler[0]!.ny?.note).toBe('Fra en annen')
    expect(vist()).toBe(V2)
  })

  it('en operativ status som tok en vakt ut av kladden, setter den inn igjen når den angres, og tar den ut igjen når den gjøres om', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[8]!, V1))).toBe(true)
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', dag[8]!, S_ID.vacation))).toBe(true)
    expect(r.result.current.k.kladd).toBeNull()
    await steg(r, 'undo')
    await waitFor(() => expect(celle(r.result.current.kal.state, 'Alma Berg', dag[8]!)?.statusId).toBe(V1))
    expect(await iDatabasen('Alma Berg', dag[8]!)).toBeUndefined()
    expect(r.result.current.k.kladd!.celler.map((c) => [c.personId, c.ny?.statusId])).toEqual([[id('Alma Berg'), V1]])
    await steg(r, 'redo')
    await waitFor(() => expect(celle(r.result.current.kal.state, 'Alma Berg', dag[8]!)?.statusId).toBe(S_ID.vacation))
    expect(r.result.current.k.kladd).toBeNull()

    // Er vakten i kladden endret av en annen etter en angre, gjøres ferien ikke om, og ingenting endres.
    await steg(r, 'undo')
    await waitFor(() => expect(r.result.current.k.kladd?.celler).toHaveLength(1))
    const c = r.result.current.k.kladd!.celler[0]!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[8], revisjon: c.revisjon, erstatter_revisjon: null, status: V1, merknad: 'Fra en annen' }]),
    ])
    await steg(r, 'redo')
    expect(await iDatabasen('Alma Berg', dag[8]!)).toBeUndefined()
    const k = await p.kall<{ kladd: { celler: { ny: { merknad?: string } }[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])
    expect(k.kladd.celler.map((x) => x.ny.merknad)).toEqual(['Fra en annen'])
  })

  it('en operativ endring tar aldri ut en kladdvakt den ikke så, og databasen avviser kladdceller med en annen revisjon', async () => {
    const r = await apne('adminB')
    const revisjon = (await kalender(p, 'adminB', dag[9]!, dag[9]!)).oppforinger.length
    expect(revisjon).toBe(0)
    // En annen legger en vakt i kladden etter at cellen ble vist; den nye kladden har ikke nådd denne fanen.
    const for_ = r.result.current.kal.state
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[9], revisjon: null, erstatter_revisjon: null, status: V1 }]),
    ])
    let ok = true
    await act(async () => {
      ok = await r.result.current.kal.commit('Ferie satt', status('Alma Berg', dag[9]!, S_ID.vacation)(for_), for_)
    })
    expect(ok).toBe(false)
    expect(await iDatabasen('Alma Berg', dag[9]!)).toBeUndefined()
    const k = await p.kall<{ kladd: { celler: unknown[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])
    expect(k.kladd.celler).toHaveLength(1)

    // Kommandoen selv: feil revisjon og en kladdcelle utenfor cellene som endres, avvises.
    const endring = JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[9], revisjon: null, status: S_ID.vacation }])
    const prov = (ut: unknown[], person = 'adminB') =>
      p.prov(person, 'select public.personal_endre_kalender_med_kladd($1, $2, $3, $4)', [p.S, endring, JSON.stringify(ut), '[]'])
    const feil = async (x: Awaited<ReturnType<typeof prov>>) => ('feil' in x ? x.feil.code : 'ok')
    const rev = (await p.kall<{ kladd: { celler: { revisjon: number }[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd.celler[0]!.revisjon
    expect(await feil(await prov([{ medarbeider: id('Alma Berg'), dato: dag[9], revisjon: rev + 1000 }]))).toBe('PT409')
    expect(await feil(await prov([{ medarbeider: id('Maja Holte'), dato: dag[9], revisjon: rev }]))).toBe('22023')
    expect(await feil(await prov([{ medarbeider: id('Alma Berg'), dato: dag[9], revisjon: rev }]))).toBe('ok')
    // Kollegene kan ikke bruke den.
    expect(await feil(await prov([], 'vanligB'))).toBe('42501')
  })

  it('et fritak alene fra lokal administrator tar ikke en kladdvakt i konflikt ut av kladden, og kladden er den samme for vaktplanansvarlig (K-TIL-7)', async () => {
    const d = dag[5]!
    const planlegger = await apne('adminB')
    expect(await lagre(planlegger, 'Vakt 1 satt', status('Alma Berg', d, V1))).toBe(true)
    // Alma registrerer Borte selv: kladdvakten er i konflikt.
    await p.kall('vanligB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: d, revisjon: null, status: S_ID.away }]),
    ])
    const for_ = await kladdenNaa()
    const r = await apne('arkitektB')
    expect(r.result.current.k.konflikter.map((c) => c.personId)).toEqual([id('Alma Berg')])
    const fritak = (paa: boolean) => (s: PlannerState) => setExemption(s, 'localAdmin', celle(s, 'Alma Berg', d)!.id, paa, iDag)
    const iDb = async () => !!(await iDatabasen('Alma Berg', d))?.fritak
    expect(await lagre(r, 'Fritak gitt', fritak(true))).toBe(true)
    expect([await iDb(), await kladdenNaa()]).toEqual([true, for_])
    expect(await lagre(r, 'Fritak fjernet', fritak(false))).toBe(true)
    expect([await iDb(), await kladdenNaa()]).toEqual([false, for_])
    await steg(r, 'undo')
    expect([await iDb(), await kladdenNaa()]).toEqual([true, for_])
    expect(r.result.current.k.konflikter).toHaveLength(1)
    // Vaktplanansvarlig uten myndighet over fritak ser den samme kladden, med de samme revisjonene og konflikten.
    const etter = await apne('adminB')
    expect(etter.result.current.k.kladd!.revisjon).toBe(for_!.revisjon)
    expect(etter.result.current.k.konflikter).toHaveLength(1)

    // Kommandoen selv: en kladdcelle oppgitt for et fritak alene avvises, og uten tar fritaket ingenting ut av kladden.
    const o = (await kalender(p, 'arkitektB', d, d)).oppforinger.find((x) => x.medarbeider === id('Alma Berg'))!
    const endring = JSON.stringify([{ medarbeider: id('Alma Berg'), dato: d, revisjon: o.revisjon, status: S_ID.away, fritak: false, fritak_revisjon: o.fritak_revisjon }])
    const prov = (ut: unknown[]) =>
      p.prov<{ kladd: { kladd: { revisjon: number } } }>('arkitektB', 'select public.personal_endre_kalender_med_kladd($1, $2, $3, $4)', [p.S, endring, JSON.stringify(ut), '[]'])
    const [m, dato, revisjon] = for_!.celler[0]!
    const avvist = await prov([{ medarbeider: m, dato, revisjon }])
    expect('feil' in avvist && avvist.feil.code).toBe('PT409')
    const lagret = await prov([])
    expect('ok' in lagret && lagret.ok.kladd.kladd.revisjon).toBe(for_!.revisjon)
    // Den gamle kommandoen er enig: et fritak alene tar ingenting ut av kladden.
    await p.kall('arkitektB', 'select public.personal_endre_kalender($1, $2)', [p.S, endring])
    expect([await iDb(), await kladdenNaa()]).toEqual([false, for_])
  })

  it('angre og gjør om går gjennom begge lagene i samme celle, to ganger, og stopper bare ved en annens endring', async () => {
    const d = dag[3]!
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', d, V1))).toBe(true)
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', d, S_ID.vacation))).toBe(true)
    const vist = () => celle(r.result.current.kal.state, 'Alma Berg', d)?.statusId ?? null
    for (let i = 0; i < 2; i++) {
      // Angre ferien setter vakten inn igjen i kladden med en ny revisjon; angre vakten tar nettopp den ut.
      await steg(r, 'undo')
      expect(vist()).toBe(V1)
      expect(await iDatabasen('Alma Berg', d)).toBeUndefined()
      await steg(r, 'undo')
      expect(vist()).toBeNull()
      expect(await kladdenNaa()).toBeNull()
      // Gjør om vakten gir den en ny revisjon; gjør om ferien tar ut nettopp den.
      await steg(r, 'redo')
      expect(vist()).toBe(V1)
      await steg(r, 'redo')
      expect(vist()).toBe(S_ID.vacation)
      expect((await iDatabasen('Alma Berg', d))?.status).toBe(S_ID.vacation)
      expect(await kladdenNaa()).toBeNull()
    }
    expect(r.result.current.kal.toasts.filter((m) => m.tone === 'error')).toEqual([])

    // En annen endrer vakten i kladden mellom stegene: angre stopper, og den andres arbeid står.
    await steg(r, 'undo')
    const c = r.result.current.k.kladd!.celler[0]!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: d, revisjon: c.revisjon, erstatter_revisjon: null, status: V1, merknad: 'Fra en annen' }]),
    ])
    await ringKladd(r)
    await steg(r, 'undo')
    expect(r.result.current.k.kladd!.celler[0]!.ny?.note).toBe('Fra en annen')
    expect(r.result.current.kal.toasts.some((m) => /kan ikke angres/.test(m.message))).toBe(true)
  })

  it('et steg i kladden som bygger på en operativ status, gjøres om etter egne angre og gjør om av statusen, to ganger', async () => {
    const d = dag[2]!
    const r = await apne('adminB')
    expect(await lagre(r, 'Borte satt', status('Alma Berg', d, S_ID.away))).toBe(true)
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', d, V1))).toBe(true)
    const erstatter = () => r.result.current.k.kladd?.celler[0]?.erstatter[0]?.statusId ?? null
    expect(erstatter()).toBe(S_ID.away)
    const vist = () => celle(r.result.current.kal.state, 'Alma Berg', d)?.statusId ?? null
    for (let i = 0; i < 2; i++) {
      await steg(r, 'undo')
      expect([vist(), r.result.current.k.kladd]).toEqual([S_ID.away, null])
      await steg(r, 'undo')
      expect(vist()).toBeNull()
      expect(await iDatabasen('Alma Berg', d)).toBeUndefined()
      // Borte får en ny revisjon; vakten i kladden bygger på den når den gjøres om.
      await steg(r, 'redo')
      expect((await iDatabasen('Alma Berg', d))?.status).toBe(S_ID.away)
      await steg(r, 'redo')
      expect([vist(), erstatter()]).toEqual([V1, S_ID.away])
    }
    expect(r.result.current.kal.toasts.filter((m) => m.tone === 'error')).toEqual([])
  })

  it('en endring som tok den siste vakten ut av en kladd med lov til å endre publisert plan, angres og gjøres om; tillatelsen gjenopprettes ikke over en annens arbeid', async () => {
    const d = dag[4]!
    const r0 = await apne('adminB')
    expect(await lagre(r0, 'Vakt 1 satt', status('Alma Berg', d, V1))).toBe(true)
    await tillatPublisert(dag[9]!)
    const r = await apne('adminB')
    expect(r.result.current.k.kladd?.tillatPublisert).toBe(true)
    const vist = () => celle(r.result.current.kal.state, 'Alma Berg', d)?.statusId ?? null
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', d, S_ID.vacation))).toBe(true)
    // Kladden står tom, med tillatelsen, så vakten kan settes inn igjen.
    expect((await kladdenNaa())?.celler).toEqual([])
    expect(r.result.current.k.kladd).toMatchObject({ tillatPublisert: true, celler: [] })
    for (let i = 0; i < 2; i++) {
      await steg(r, 'undo')
      expect(vist()).toBe(V1)
      expect(await iDatabasen('Alma Berg', d)).toBeUndefined()
      await steg(r, 'redo')
      expect(vist()).toBe(S_ID.vacation)
      expect((await kladdenNaa())?.celler).toEqual([])
    }
    expect(r.result.current.kal.toasts.filter((m) => m.tone === 'error')).toEqual([])

    // En annen avbryter den tomme kladden: angre gjenoppretter ikke tillatelsen, og ingenting endres.
    await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, (await kladdenNaa())!.revisjon])
    await ringKladd(r)
    await steg(r, 'undo')
    expect((await iDatabasen('Alma Berg', d))?.status).toBe(S_ID.vacation)
    expect(await kladdenNaa()).toBeNull()
    expect(r.result.current.kal.toasts.some((m) => m.tone === 'error' && /publisert plan/.test(m.message))).toBe(true)
  })

  it('angre setter ikke den siste vakten inn igjen i en kladd med lov til å endre publisert plan når en annen har lagt en vakt i cellen imens', async () => {
    const d = dag[5]!
    const r0 = await apne('adminB')
    expect(await lagre(r0, 'Vakt 1 satt', status('Alma Berg', d, V1))).toBe(true)
    await tillatPublisert(dag[9]!)
    const r = await apne('adminB')
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', d, S_ID.vacation))).toBe(true)
    expect(r.result.current.k.kladd).toMatchObject({ tillatPublisert: true, celler: [] })
    const ferie = (await iDatabasen('Alma Berg', d))!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: d, revisjon: null, erstatter_revisjon: ferie.revisjon, status: V2, merknad: 'Fra en annen' }]),
    ])
    await ringKladd(r)
    const denAndres = await kladdenNaa()
    expect(denAndres?.celler).toHaveLength(1)
    await steg(r, 'undo')
    expect((await iDatabasen('Alma Berg', d))?.status).toBe(S_ID.vacation)
    expect(await kladdenNaa()).toEqual(denAndres)
    expect(r.result.current.kal.toasts.some((m) => m.tone === 'error' && /endret/.test(m.message))).toBe(true)
  })

  it('«Prøv igjen» i kalenderen åpner ikke publiseringen før kalenderen er hentet, heller ikke når den feiler igjen', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[7]!, V1))).toBe(true)
    const publiser = async () => {
      let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: true }
      await act(async () => {
        svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))
      })
      return svar
    }
    t.feilEnGang.add('personal_kalender')
    await act(() => r.result.current.kal.hentPaNytt(dag[0]!, dag[9]!))
    expect(r.result.current.k.usikkert).toMatch(/Kalenderen kunne ikke hentes/)
    for (const feiler of [true, false]) {
      const u = utsatt()
      t.venterFor.set('personal_kalender', u.lofte)
      if (feiler) t.feilEnGang.add('personal_kalender')
      act(() => r.result.current.kal.provIgjen())
      // Feilen er borte straks, men det som vises, er ikke hentet ennå.
      expect(r.result.current.kal.hentefeil).toBeNull()
      expect(r.result.current.k.usikkert).toBe(OPPDATERES)
      expect(await publiser()).toEqual({ ok: false })
      expect(await iDatabasen('Alma Berg', dag[7]!)).toBeUndefined()
      await act(async () => u.slipp())
      if (feiler) await waitFor(() => expect(r.result.current.k.usikkert).toMatch(/Kalenderen kunne ikke hentes/))
      else await waitFor(() => expect(r.result.current.k.usikkert).toBeNull())
    }
    expect(await publiser()).toEqual({ ok: true })
  })

  it('et eldre svar på en egen endring skriver ikke over en nyere kladd fra en annen som er hentet imens', async () => {
    const r = await apne('adminB')
    const personer = () => r.result.current.k.kladd?.celler.map((c) => c.personId).sort() ?? null
    const fraEnAnnen = (navn: string, d: string) =>
      p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id(navn), dato: d, revisjon: null, erstatter_revisjon: null, status: V2 }]),
      ])
    // En endring i kladden: den er lagret, men svaret er underveis mens en annen legger til en vakt og dørklokken henter den.
    const endring = utsatt()
    t.venterEtter.set('personal_endre_kladd', endring.lofte)
    let lagret: Promise<boolean> = Promise.resolve(false)
    act(() => {
      lagret = r.result.current.kal.commit('Vakt 1 satt', status('Alma Berg', dag[8]!, V1)(r.result.current.kal.state))
    })
    await waitFor(async () => expect((await kladdenNaa())?.celler).toHaveLength(1))
    await fraEnAnnen('Maja Holte', dag[8]!)
    await ringKladd(r)
    const begge = [id('Alma Berg'), id('Maja Holte')].sort()
    expect(personer()).toEqual(begge)
    await act(async () => {
      endring.slipp()
      await lagret
    })
    await waitFor(() => expect(personer()).toEqual(begge))

    // En publisering: svaret (uten kladd) er underveis mens en annen lager en ny kladd.
    const publisering = utsatt()
    t.venterEtter.set('personal_publiser_kladd', publisering.lofte)
    let publisert: Promise<unknown> = Promise.resolve()
    act(() => {
      const { k } = r.result.current
      publisert = k.publiser(k.grunnlag!, udekketIPlanen(k.plan))
    })
    await waitFor(async () => expect(await kladdenNaa()).toBeNull())
    await fraEnAnnen('Sanna Myhre', dag[9]!)
    await ringKladd(r)
    expect(personer()).toEqual([id('Sanna Myhre')])
    await act(async () => {
      publisering.slipp()
      await publisert
    })
    await waitFor(() => expect(personer()).toEqual([id('Sanna Myhre')]))
    expect(r.result.current.k.operativ.publishedThrough).toBe(dag[8])
  })

  it('et eldre svar skriver ikke over en nyere kladd når to hentinger overlapper, og publiseringen venter til kladden er hentet', async () => {
    const r = await apne('adminB')
    const personer = () => r.result.current.k.kladd?.celler.map((c) => c.personId).sort() ?? null
    // A: endringen er lagret (R1), men svaret holdes igjen.
    const a = utsatt()
    t.venterEtter.set('personal_endre_kladd', a.lofte)
    let lagret: Promise<boolean> = Promise.resolve(false)
    act(() => {
      lagret = r.result.current.kal.commit('Vakt 1 satt', status('Alma Berg', dag[1]!, V1)(r.result.current.kal.state))
    })
    await waitFor(async () => expect((await kladdenNaa())?.celler).toHaveLength(1))
    // F1 henter R1, men svaret holdes igjen.
    const f1 = utsatt()
    t.venterEtter.set('personal_kladd', f1.lofte)
    act(() => t.ringer?.(1, { slag: 'kladd' }))
    await waitFor(() => expect(t.venterEtter.has('personal_kladd')).toBe(false))
    // B endrer kladden (R2), og F2 henter det.
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[1], revisjon: null, erstatter_revisjon: null, status: V2 }]),
    ])
    await ringKladd(r)
    const begge = [id('Alma Berg'), id('Maja Holte')].sort()
    expect(personer()).toEqual(begge)
    // A sitt eldre svar kommer mens F1 fortsatt pågår. Kladden hentes på nytt (F3, holdes igjen), og til den er ferdig, er det
    // som vises, usikkert, og publiseringen venter.
    const f3 = utsatt()
    t.venterEtter.set('personal_kladd', f3.lofte)
    await act(async () => {
      a.slipp()
      await lagret
    })
    await waitFor(() => expect(t.venterEtter.has('personal_kladd')).toBe(false))
    expect(r.result.current.k.usikkert).toBe(OPPDATERES)
    let svar: { ok: boolean } = { ok: true }
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))
    })
    expect(svar).toEqual({ ok: false })
    // F1 er eldre enn F3 og forkastes; F3 viser R2. Ingen dørklokke ringer.
    await act(async () => f1.slipp())
    expect(r.result.current.k.usikkert).toBe(OPPDATERES)
    await act(async () => f3.slipp())
    await waitFor(() => expect(r.result.current.k.usikkert).toBeNull())
    expect(personer()).toEqual(begge)
    expect((await kladdenNaa())?.celler).toHaveLength(2)
  })

  it('en endring regnet ut fra det brukeren så, avvises når den berørte cellen er endret siden, og andres endringer i andre celler står', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[0]!, V1))).toBe(true)
    const sett = r.result.current.kal.state
    // En annen bytter vakten i samme celle, og sanntiden henter det inn før endringen her sendes.
    const c = r.result.current.k.kladd!.celler[0]!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: c.revisjon, erstatter_revisjon: null, status: V2 },
        { medarbeider: id('Maja Holte'), dato: dag[1], revisjon: null, erstatter_revisjon: null, status: V1 },
      ]),
    ])
    await ringKladd(r)
    expect(() => r.result.current.kal.commit('Merknad', status('Alma Berg', dag[0]!, V1)(sett), sett)).toThrow(/endret mens du gjorde endringen/)
    expect(celle(r.result.current.kal.state, 'Alma Berg', dag[0]!)?.statusId).toBe(V2)

    // En uavhengig celle fra det samme utsnittet lagres, og den andres vakter står.
    let ok = false
    await act(async () => {
      ok = await r.result.current.kal.commit('Vakt 2 satt', status('Sanna Myhre', dag[2]!, V2)(sett), sett)
    })
    expect(ok).toBe(true)
    const vakter = r.result.current.k.kladd!.celler.map((x) => [x.personId, x.date, x.ny?.statusId]).sort()
    expect(vakter).toEqual(
      [
        [id('Alma Berg'), dag[0], V2],
        [id('Maja Holte'), dag[1], V1],
        [id('Sanna Myhre'), dag[2], V2],
      ].sort(),
    )
  })

  it('ingen endring i kladden, publisering eller Avbryt mens en endring i kalenderen venter, og to publiseringer samtidig gir én', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[3]!, V1))).toBe(true)
    let operativ: Promise<boolean> = Promise.resolve(false)
    act(() => {
      operativ = r.result.current.kal.commit('Ferie satt', status('Sanna Myhre', dag[3]!, S_ID.vacation)(r.result.current.kal.state))
    })
    expect(r.result.current.kal.lagrer()).toBe(true)
    expect(() => r.result.current.kal.commit('Vakt 2', status('Maja Holte', dag[3]!, V2)(r.result.current.kal.state))).toThrow(/Vent til/)
    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: true }
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))
    })
    expect(svar).toEqual({ ok: false })
    expect(await act(() => operativ)).toBe(true)
    expect(r.result.current.k.kladd).not.toBeNull()

    const { k } = r.result.current
    let a: { ok: boolean } = { ok: false }
    let b: { ok: boolean } = { ok: false }
    await act(async () => {
      ;[a, b] = await Promise.all([k.publiser(k.grunnlag!, udekketIPlanen(k.plan)), k.publiser(k.grunnlag!, udekketIPlanen(k.plan))])
    })
    expect([a.ok, b.ok].sort()).toEqual([false, true])
    expect(r.result.current.k.kladd).toBeNull()
  })

  it('publiseringen gjelder kladden og planen som ble bekreftet: en ny kladd med samme antall udekkede publiseres ikke', async () => {
    await settPublisertTil(p, addDays(dag[0]!, -1))
    const r = await apne('adminB')
    // Fasit: én Vakt 1 og én Vakt 2 hver av to arbeidsdager gir fire plasser; tre tildelinger gir én udekket.
    expect(await lagre(r, 'A', status('Alma Berg', dag[0]!, V1))).toBe(true)
    expect(await lagre(r, 'B', status('Maja Holte', dag[0]!, V2))).toBe(true)
    expect(await lagre(r, 'C', status('Sanna Myhre', dag[1]!, V1))).toBe(true)
    const plan = r.result.current.k.plan!
    expect([plan.fra, plan.til]).toEqual([dag[0], dag[1]])
    expect(plan.udekket.map((u) => [u.date, u.status.id, u.antall])).toEqual([[dag[1], V2, 1]])
    expect(plan.celler.map((c) => [c.date, c.for[0]?.statusId ?? null, c.etter?.statusId]).sort()).toEqual(
      [
        [dag[0], null, V1],
        [dag[0], null, V2],
        [dag[1], null, V1],
      ].sort(),
    )
    const sett = r.result.current.k.grunnlag!
    // En annen bytter hvem som har Vakt 1 den første dagen: samme antall udekkede, en annen plan.
    const celler = r.result.current.k.kladd!.celler
    const alma = celler.find((c) => c.personId === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, fjern: true },
        { medarbeider: id('Jonas Vik'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 },
      ]),
    ])
    await ringKladd(r)
    expect(udekketIPlanen(r.result.current.k.plan)).toBe(1)
    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: true }
    await act(async () => {
      svar = await r.result.current.k.publiser(sett, 1)
    })
    expect(svar).toEqual({ ok: false })
    expect(r.result.current.k.operativ.publishedThrough).toBe(addDays(dag[0]!, -1))
    expect(await iDatabasen('Jonas Vik', dag[0]!)).toBeUndefined()

    // Det databasen finner, bekreftes på nytt (PT428), og så publiseres planen som ble vist.
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, 0)
    })
    expect(svar).toEqual({ ok: false, udekket: 1 })
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, 1)
    })
    expect(svar).toEqual({ ok: true })
    expect((await iDatabasen('Jonas Vik', dag[0]!))?.status).toBe(V1)
  })

  it('tilbaketrekkingen gjelder publiseringen som ble bekreftet, ikke en nyere', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[4]!, V1))).toBe(true)
    await act(async () => void (await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))))
    const forste = r.result.current.k.sistePublisering!.id
    expect(await lagre(r, 'Vakt 2 satt', status('Maja Holte', dag[5]!, V2))).toBe(true)
    await act(async () => void (await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))))
    expect(r.result.current.k.sistePublisering!.id).not.toBe(forste)
    let ok = true
    await act(async () => {
      ok = await r.result.current.k.trekkTilbake(forste)
    })
    expect(ok).toBe(false)
    expect((await iDatabasen('Maja Holte', dag[5]!))?.status).toBe(V2)
  })

  it('en melding om en operativ endring kan ikke angre den etter en nyere endring i kladden, og en melding om et steg i kladden angrer det', async () => {
    const r = await apne('adminB')
    await act(async () => {
      await r.result.current.kal.commit('Ferie satt', status('Sanna Myhre', dag[6]!, S_ID.vacation)(r.result.current.kal.state), undefined, {
        tekst: 'Ferie satt.',
        tone: 'info',
      })
    })
    const ferie = r.result.current.kal.toasts.find((t) => t.message === 'Ferie satt.')!
    expect(ferie.undoable).toBe(true)
    await act(async () => {
      await r.result.current.kal.commit('Vakt 1 satt', status('Alma Berg', dag[6]!, V1)(r.result.current.kal.state), undefined, { tekst: 'Vakt 1 satt.', tone: 'info' })
    })
    expect(r.result.current.kal.toasts.find((t) => t.id === ferie.id)?.undoable).toBe(false)
    act(() => r.result.current.kal.angreFra(ferie.id))
    expect(celle(r.result.current.kal.state, 'Sanna Myhre', dag[6]!)?.statusId).toBe(S_ID.vacation)
    expect(celle(r.result.current.kal.state, 'Alma Berg', dag[6]!)?.statusId).toBe(V1)

    const vakt = r.result.current.kal.toasts.find((t) => t.message === 'Vakt 1 satt.')!
    expect(vakt.undoable).toBe(true)
    await act(async () => r.result.current.kal.angreFra(vakt.id))
    await waitFor(() => expect(celle(r.result.current.kal.state, 'Alma Berg', dag[6]!)).toBeUndefined())
    expect(celle(r.result.current.kal.state, 'Sanna Myhre', dag[6]!)?.statusId).toBe(S_ID.vacation)
  })

  it('en kladd som ikke kunne hentes på nytt, vises som usikker og kan ikke publiseres før «Prøv igjen» lykkes', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[7]!, V1))).toBe(true)
    t.feilEnGang.add('personal_kladd')
    act(() => t.ringer?.(1, { slag: 'kladd' }))
    await waitFor(() => expect(r.result.current.k.hentefeil).toBe('Nettverksfeil i testen.'))
    expect(r.result.current.k.usikkert).toMatch(/kunne ikke hentes på nytt/)
    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: true }
    await act(async () => {
      svar = await r.result.current.k.publiser(r.result.current.k.grunnlag!, udekketIPlanen(r.result.current.k.plan))
    })
    expect(svar).toEqual({ ok: false })
    expect(await iDatabasen('Alma Berg', dag[7]!)).toBeUndefined()
    act(() => r.result.current.k.provIgjen())
    await waitFor(() => expect(r.result.current.k.usikkert).toBeNull())
  })

  it('kladden hentes og lagres også i StrictMode, der effektene ryddes opp og settes opp på nytt', async () => {
    const r = await apne('adminB', true)
    expect(r.result.current.k.hentefeil).toBeNull()
    expect(await lagre(r, 'Vakt 1', status('Alma Berg', dag[0]!, V1))).toBe(true)
    await waitFor(() => expect(r.result.current.k.kladd?.celler).toHaveLength(1))
  })

  it('fanen Vaktfordeling viser en feil i hentingen av kalenderen med «Prøv igjen», ikke en henting som aldri blir ferdig', async () => {
    cleanup()
    t.bruker = 'adminB'
    t.feilEnGang.add('personal_kalender')
    const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'adminB')), p.S)
    render(
      <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
        <Kladdlaget>
          <Vaktfordeling />
        </Kladdlaget>
      </Kalenderdata>,
    )
    const feil = await screen.findByRole('alert')
    expect(feil.textContent).toContain('Nettverksfeil i testen.')
    expect(screen.queryByText('Henter kladden …')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await screen.findByText(/Det er ingen kladd nå/)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  describe('hele kalenderen', () => {
    /** Kalenderen slik siden viser den, som den innloggede, ved uka med `dag[0]`. */
    async function visKalender(bruker: Person, ved?: ReactNode) {
      cleanup()
      t.bruker = bruker
      const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, bruker)), p.S)
      render(
        <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
          <Kladdlaget>
            <FlyttProvider>
              <Kalender />
            </FlyttProvider>
            {ved}
          </Kladdlaget>
        </Kalenderdata>,
      )
      const u = userEvent.setup()
      await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      for (let i = 0; i < 6 && !rute('Alma Berg', dag[0]!); i++) {
        await u.click(screen.getByRole('button', { name: 'Neste' }))
        await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
      }
      expect(rute('Alma Berg', dag[0]!)).toBeTruthy()
      return u
    }
    const rute = (navn: string, d: string) => document.querySelector<HTMLElement>(`button[data-mal-person="${id(navn)}"][data-mal-dato="${d}"]`)

    it('en melding som vises og lukkes, tegner ikke rutenettet på nytt, heller ikke med en kladd (#1112)', async () => {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 }]),
      ])
      const fanget = { k: null as null | ReturnType<typeof useKalender> }
      function Fanger() {
        fanget.k = useKalender()
        return null
      }
      await visKalender('adminB', <Fanger />)
      await waitFor(() => expect(rute('Alma Berg', dag[0]!)!.querySelector('[data-kladd]')).toBeTruthy())
      const tegnet = await tegnetFerdig()

      act(() => fanget.k!.notify('Syntetisk melding', 'info'))
      await waitFor(() => expect(fanget.k!.toasts.map((m) => m.message)).toEqual(['Syntetisk melding']))
      expect(rutenett.tegninger).toBe(tegnet)
      act(() => fanget.k!.dismiss(fanget.k!.toasts[0]!.id))
      await waitFor(() => expect(fanget.k!.toasts).toEqual([]))
      expect(rutenett.tegninger).toBe(tegnet)
    })

    it('kladden har stiplet ramme i uke, måned og tidslinjen, og kollegene ser ingenting av den, heller ingen markering (P7c)', async () => {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 }]),
      ])
      const u = await visKalender('adminB')
      await waitFor(() => expect(rute('Alma Berg', dag[0]!)!.querySelector('[data-kladd]')).toBeTruthy())
      expect(rute('Alma Berg', dag[0]!)!.getAttribute('aria-label')).toMatch(/Vakt 1/)
      for (const tast of ['m', 'h']) {
        await u.keyboard(tast)
        await waitFor(() => expect(document.querySelector('.kal__henter')).toBeNull())
        await waitFor(() => expect(document.querySelectorAll('[data-kladd]')).toHaveLength(1))
      }

      await visKalender('vanligB')
      const etikett = rute('Alma Berg', dag[0]!)!.getAttribute('aria-label') ?? ''
      expect(etikett).not.toMatch(/Vakt 1/)
      expect(document.querySelector('[data-kladd]')).toBeNull()
      // Verken «Ikke publisert» eller «Udekket» (P7c).
      expect(document.querySelector('[data-upublisert], [data-mangler], [data-udekket]')).toBeNull()
      expect(screen.queryByText(/Ikke publisert|Udekket/)).toBeNull()
    })

    it('vaktfritaket i statusboblen på en status i konflikt med kladden tar ikke vakten ut av kladden (K-TIL-7)', async () => {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 }]),
      ])
      await p.kall('vanligB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, status: S_ID.away }]),
      ])
      const for_ = await kladdenNaa()
      const fritak = async () => !!(await iDatabasen('Alma Berg', dag[0]!))?.fritak
      const u = await visKalender('arkitektB')
      for (const paa of [true, false]) {
        await u.click(rute('Alma Berg', dag[0]!)!)
        const bryter = within(await screen.findByRole('dialog')).getByRole('switch', { name: 'Vaktfritak' })
        await u.click(bryter)
        await waitFor(async () => expect(await fritak()).toBe(paa))
        await u.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        expect(await kladdenNaa()).toEqual(for_)
      }
      expect(screen.queryAllByRole('alert')).toEqual([])
    })

    it('Ferie i statusboblen over den siste vakten i en kladd med lov til å endre publisert plan, angres og gjøres om med tastene', async () => {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 }]),
      ])
      await tillatPublisert(dag[9]!)
      const vakter = async () => (await kladdenNaa())?.celler.length ?? null
      const u = await visKalender('adminB')
      await waitFor(() => expect(rute('Alma Berg', dag[0]!)!.querySelector('[data-kladd]')).toBeTruthy())
      await u.click(rute('Alma Berg', dag[0]!)!)
      await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Ferie/ }))
      await waitFor(async () => expect((await iDatabasen('Alma Berg', dag[0]!))?.status).toBe(S_ID.vacation))
      expect(await vakter()).toBe(0)
      await u.keyboard('{Escape}')
      await u.keyboard('{Control>}z{/Control}')
      await waitFor(async () => expect(await vakter()).toBe(1))
      expect(await iDatabasen('Alma Berg', dag[0]!)).toBeUndefined()
      await waitFor(() => expect(rute('Alma Berg', dag[0]!)!.querySelector('[data-kladd]')).toBeTruthy())
      await u.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
      await waitFor(async () => expect((await iDatabasen('Alma Berg', dag[0]!))?.status).toBe(S_ID.vacation))
      expect(await vakter()).toBe(0)
      expect(screen.queryAllByRole('alert')).toEqual([])
    })

    it('låsen settes og fjernes i statusboblen og når databasen, også ved angre og gjør om med tastene', async () => {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: null, erstatter_revisjon: null, status: V1 }]),
      ])
      const laast = () => p.somServer(async (tx) => (await tx.query<{ laast: boolean }>('select laast from personal.kladdceller where fagmiljo_id = $1', [p.S])).rows[0]?.laast)
      const u = await visKalender('adminB')
      await waitFor(() => expect(rute('Alma Berg', dag[0]!)!.querySelector('[data-kladd]')).toBeTruthy())
      const boble = async () => {
        await u.click(rute('Alma Berg', dag[0]!)!)
        return within(await screen.findByRole('dialog'))
      }
      await u.click((await boble()).getByRole('button', { name: /^Lås$/ }))
      await waitFor(async () => expect(await laast()).toBe(true))
      await u.keyboard('{Escape}')
      await u.click((await boble()).getByRole('button', { name: /^Låst$/ }))
      await waitFor(async () => expect(await laast()).toBe(false))
      await u.keyboard('{Escape}')
      await u.keyboard('{Control>}z{/Control}')
      await waitFor(async () => expect(await laast()).toBe(true))
      await u.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
      await waitFor(async () => expect(await laast()).toBe(false))
    })
  })

  describe('fanen Vaktfordeling', () => {
    /** Fanen slik siden viser den, med meldingene, som den innloggede. */
    async function visFanen(bruker: Person = 'adminB') {
      cleanup()
      t.bruker = bruker
      const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, bruker)), p.S)
      render(
        <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={hentGrunnlag}>
          <Kladdlaget>
            <Vaktfordeling />
            <Meldinger />
          </Kladdlaget>
        </Kalenderdata>,
      )
      await waitFor(() => expect(screen.queryByText('Henter kladden …')).toBeNull())
      return userEvent.setup()
    }
    const kladdcelle = (navn: string, d: string, status: string, revisjon: number | null = null) =>
      p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id(navn), dato: d, revisjon, erstatter_revisjon: null, status }]),
      ])
    const ring = () => act(() => t.ringer?.(1, { slag: 'kladd' }))

    it('en bekreftelse kan ikke gis mens kalenderen hentes på nytt', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      await u.click(screen.getByRole('button', { name: 'Avbryt' }))
      const dialog = within(await screen.findByRole('dialog'))
      expect((dialog.getByRole('button', { name: 'Forkast kladden' }) as HTMLButtonElement).disabled).toBe(false)
      // En annen endrer kalenderen; dørklokken henter måneden på nytt, og svaret er underveis.
      const henting = utsatt()
      t.venterFor.set('personal_kalender', henting.lofte)
      act(() => t.ringer?.(1, { maned: dag[0] }))
      await dialog.findByText(OPPDATERES)
      expect((dialog.getByRole('button', { name: 'Forkast kladden' }) as HTMLButtonElement).disabled).toBe(true)
      await act(async () => henting.slipp())
      await waitFor(() => expect((dialog.getByRole('button', { name: 'Forkast kladden' }) as HTMLButtonElement).disabled).toBe(false))
      expect(dialog.queryByText(OPPDATERES)).toBeNull()
    })

    it('Avbryt ber om bekreftelse for kladden som ble vist, og en endring imens må ses før den kan bekreftes', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      await u.click(screen.getByRole('button', { name: 'Avbryt' }))
      const dialog = within(await screen.findByRole('dialog'))
      expect(dialog.getByText(/Dette kan ikke angres/)).toBeTruthy()
      await kladdcelle('Maja Holte', dag[0]!, V2)
      ring()
      await dialog.findByText('Kladden er endret mens bekreftelsen sto åpen.')
      expect(dialog.queryByRole('button', { name: 'Forkast kladden' })).toBeNull()
      await u.click(dialog.getByRole('button', { name: 'Se det nye grunnlaget' }))
      expect(dialog.getByText(/2 endringer i kladden forkastes/)).toBeTruthy()
      await u.click(dialog.getByRole('button', { name: 'Forkast kladden' }))
      await screen.findByText(/Det er ingen kladd nå/)
      expect((await p.kall<{ kladd: unknown }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd).toBeNull()
    })

    it('«Fjern konfliktene fra kladden» tar ut konfliktene som ble vist, som en egen handling uten angre', async () => {
      await kladdcelle('Alma Berg', dag[4]!, V1)
      await p.kall('vanligB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[4], revisjon: null, status: S_ID.vacation }]),
      ])
      const u = await visFanen()
      await screen.findByText(/En vakt i kladden er i konflikt/)
      await u.click(screen.getByRole('button', { name: 'Fjern konfliktene fra kladden' }))
      await screen.findByText(/Det er ingen kladd nå/)
      const melding = await screen.findByText('1 konflikt fjernet fra kladden.')
      expect(within(melding.closest('.kmelding') as HTMLElement).queryByRole('button', { name: 'Angre' })).toBeNull()
      expect((await iDatabasen('Alma Berg', dag[4]!))?.status).toBe(S_ID.vacation)
    })

    it('trekk tilbake gjelder publiseringen som ble vist; en nyere publisering imens må ses først', async () => {
      await kladdcelle('Alma Berg', dag[2]!, V1)
      await publiserKladden(p)
      const u = await visFanen()
      await u.click(await screen.findByRole('button', { name: 'Trekk tilbake siste publisering' }))
      const dialog = within(await screen.findByRole('dialog'))
      await kladdcelle('Maja Holte', dag[3]!, V2)
      await publiserKladden(p)
      ring()
      await dialog.findByText('En nyere publisering er gjort, eller denne kan ikke trekkes tilbake lenger.')
      expect(dialog.queryByRole('button', { name: 'Trekk tilbake' })).toBeNull()
      await u.click(dialog.getByRole('button', { name: 'Se det nye grunnlaget' }))
      await u.click(dialog.getByRole('button', { name: 'Trekk tilbake' }))
      await waitFor(async () => expect(await iDatabasen('Maja Holte', dag[3]!)).toBeUndefined())
      expect((await iDatabasen('Alma Berg', dag[2]!))?.status).toBe(V1)
    })

    it('en kladd som ikke kunne hentes på nytt, gir feilen med «Prøv igjen», og publisering og Avbryt er sperret til da', async () => {
      await kladdcelle('Alma Berg', dag[1]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      t.feilEnGang.add('personal_kladd')
      ring()
      expect((await screen.findByRole('alert')).textContent).toContain('Kladden kunne ikke hentes: Nettverksfeil i testen.')
      expect((screen.getByRole('button', { name: 'Publiser forslag' }) as HTMLButtonElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: 'Avbryt' }) as HTMLButtonElement).disabled).toBe(true)
      await u.click(screen.getByRole('button', { name: 'Prøv igjen' }))
      await waitFor(() => expect((screen.getByRole('button', { name: 'Publiser forslag' }) as HTMLButtonElement).disabled).toBe(false))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('endringstabellen viser en vakt som byttes fra Vakt 1 til Vakt 2 gjennomstreket under Vakt 1 og ny under Vakt 2', async () => {
      await settPublisertTil(p, dag[5]!)
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[5], revisjon: null, status: V1 }]),
      ])
      const op = (await kalender(p, 'adminB', dag[5]!, dag[5]!)).oppforinger[0]!
      // Kladden har lov til å endre publisert plan i sitt tidsrom (som et forslag), og bytter vakten.
      await p.somServer((tx) => tx.query('insert into personal.kladder (fagmiljo_id, fra, til, tillat_publisert) values ($1, $2, $2, true)', [p.S, dag[5]]))
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[5], revisjon: null, erstatter_revisjon: op.revisjon, status: V2 }]),
      ])
      await visFanen()
      const tabell = await screen.findByRole('table', { name: 'Endringene i kladden' })
      const kolonner = within(tabell).getAllByRole('columnheader').map((th) => th.textContent?.trim() ?? '')
      const rad = within(tabell).getAllByRole('row')[1]!
      const celler = within(rad).getAllByRole('cell')
      const under = (navn: string) => celler[kolonner.findIndex((k) => k.endsWith(navn)) - 1]!
      expect(under('Vakt 1').querySelector('s')?.textContent).toMatch(/Alma/)
      expect(under('Vakt 1').querySelector('strong')).toBeNull()
      expect(under('Vakt 2').querySelector('strong')?.textContent).toMatch(/Alma/)
      expect(under('Vakt 2').querySelector('s')).toBeNull()
    })

    it('en vakt over Møte står under vakten med «i stedet for møte», uten en egen kolonne for møtet (#878)', async () => {
      // Sandkasse får Møte som migrasjonen gir den, og mister versjonen igjen etter testen.
      const blokk = /do \$mote\$[\s\S]*?\$mote\$;/.exec(migrasjon('personal_mote_vaktvalg'))![0]
      await p.somServer((tx) => tx.exec(blokk))
      onTestFinished(() =>
        p.somServer(async (tx) => {
          await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
          await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
          // Et lagret oppsett er ellers uforanderlig; testen tar bare bort sin egen versjon.
          await tx.query('set local session_replication_role = replica')
          await tx.query('delete from personal.oppsett where fagmiljo_id = $1 and versjon = (select max(versjon) from personal.oppsett where fagmiljo_id = $1)', [p.S])
        }),
      )
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[6], revisjon: null, status: S_ID.meetingDuty2 }]),
      ])
      const mote = (await kalender(p, 'adminB', dag[6]!, dag[6]!)).oppforinger[0]!
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[6], revisjon: null, erstatter_revisjon: mote.revisjon, status: V2 }]),
      ])
      await visFanen()
      const tabell = await screen.findByRole('table', { name: 'Endringene i kladden' })
      const kolonner = within(tabell).getAllByRole('columnheader').map((th) => th.textContent?.trim() ?? '')
      expect(kolonner.filter((k) => k.endsWith('Møte'))).toEqual([])
      const rad = within(tabell).getAllByRole('row')[1]!
      const celler = within(rad).getAllByRole('cell')
      const vakt2 = celler[kolonner.findIndex((k) => k.endsWith('Vakt 2')) - 1]!
      expect(vakt2.querySelector('strong')?.textContent).toMatch(/Alma/)
      expect(vakt2.textContent).toContain('i stedet for møte')
    })

    it('«Lag forslag» legger forslaget i kladden, «Oppdater forslaget» fornyer et foreldet forslag, og det publiseres', async () => {
      cleanup()
      t.bruker = 'adminB'
      const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'adminB')), p.S)
      render(
        <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={hentGrunnlag}>
          <Kladdlaget>
            <Vaktfordeling />
          </Kladdlaget>
        </Kalenderdata>,
      )
      const u = userEvent.setup()
      const lag = await screen.findByRole('button', { name: 'Lag forslag' })
      const felt = (navn: string) => screen.getByLabelText(navn) as HTMLInputElement
      await u.clear(felt('Fra'))
      await u.type(felt('Fra'), dag[0]!)
      await u.clear(felt('Til'))
      await u.type(felt('Til'), dag[9]!)
      fireEvent.change(screen.getByRole('slider', { name: 'Hva skal gjøres' }), { target: { value: '1' } })
      expect(screen.getByRole('slider', { name: 'Hva skal gjøres' }).getAttribute('aria-valuetext')).toBe('Fordel på nytt')
      await u.click(lag)
      await screen.findByText('Ikke publisert')
      const kladd = (await kalender(p, 'adminB', dag[0]!, dag[9]!)).oppforinger
      expect(kladd).toEqual([])
      const lagret = (
        await p.kall<{ kladd: { celler: unknown[]; forslag: { request: { mode: string } } } }>('adminB', 'select public.personal_kladd($1)', [p.S])
      ).kladd
      expect(lagret.celler.length).toBeGreaterThan(0)
      expect(lagret.forslag.request.mode).toBe('new')
      expect(screen.getByRole('heading', { name: 'Nytt forslag i kladden' })).toBeTruthy()

      // En endring i kalenderen gjør forslaget foreldet; «Oppdater forslaget» fornyer det.
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: dag[4], revisjon: null, status: S_ID.vacation }]),
      ])
      act(() => t.ringer?.(1, { slag: 'kladd' }))
      await screen.findByText(/Oppdater forslaget for en ny vurdering/)
      expect((screen.getByRole('button', { name: /Publiser forslag/ }) as HTMLButtonElement).disabled).toBe(true)
      await u.click(screen.getByRole('button', { name: 'Oppdater forslaget' }))
      await waitFor(() => expect(screen.queryByText(/Oppdater forslaget for en ny vurdering/)).toBeNull())
      await waitFor(() => expect((screen.getByRole('button', { name: /Publiser forslag/ }) as HTMLButtonElement).disabled).toBe(false))
      await u.click(screen.getByRole('button', { name: /Publiser forslag/ }))
      const bekreft = screen.queryByRole('button', { name: /^Publiser med/ })
      if (bekreft) await u.click(bekreft)
      await screen.findByText(/Det er ingen kladd nå/)
      expect((await kalender(p, 'vanligB', dag[0]!, dag[9]!)).oppforinger.length).toBeGreaterThan(1)
    })

    /** Velger perioden i skjemaet for «Lag forslag». */
    async function velgPeriode(u: ReturnType<typeof userEvent.setup>, fra: string, til: string) {
      const felt = (navn: string) => within(screen.getByRole('region', { name: /Lag forslag|Nytt forslag i kladden/ })).getByLabelText(navn) as HTMLInputElement
      await u.clear(felt('Fra'))
      await u.type(felt('Fra'), fra)
      await u.clear(felt('Til'))
      await u.type(felt('Til'), til)
    }

    it('et forslag uten endringer, når alle er opptatt, vises i kladden med de udekkede plassene og publiseres med bekreftelse', async () => {
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([...ider.values()].map((m) => ({ medarbeider: m, dato: dag[0], revisjon: null, status: S_ID.vacation }))),
      ])
      const u = await visFanen()
      await velgPeriode(u, dag[0]!, dag[0]!)
      await u.click(screen.getByRole('button', { name: 'Lag forslag' }))
      await screen.findByText(/Forslaget endrer ingen vakter/)
      expect(screen.getByText(/0 endringer\..*2 plasser udekket/)).toBeTruthy()
      await u.click(screen.getByRole('button', { name: /Publiser forslag/ }))
      const dialog = within(await screen.findByRole('dialog'))
      // Dialogen sier hvem som ser plassene som udekket: planleggerne, ikke kollegene (`visUdekket`, #1110 A4-10).
      expect(dialog.getByText(/De står som udekket for vaktplanansvarlige og lokale administratorer\. Kollegene ser ingen tom plass\./)).toBeTruthy()
      expect(dialog.queryByText(/udekket for alle/)).toBeNull()
      await u.click(dialog.getByRole('button', { name: 'Publiser med 2 udekkede plasser' }))
      await screen.findByText(/Det er ingen kladd nå/)
      expect((await p.kall<{ publisertTil: string }>('adminB', 'select public.personal_kladd($1)', [p.S])).publisertTil).toBe(dag[0])
    })

    it('et nytt forslag på kladden må dekke hele kladden: skjemaet sier fra og kan utvide perioden', async () => {
      await kladdcelle('Sanna Myhre', dag[8]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      await velgPeriode(u, dag[0]!, dag[4]!)
      await screen.findByText(/Et nytt forslag må dekke hele kladden/)
      expect((screen.getByRole('button', { name: 'Lag forslag' }) as HTMLButtonElement).disabled).toBe(true)
      await u.click(screen.getByRole('button', { name: 'Utvid perioden til hele kladden' }))
      expect((screen.getByLabelText('Til') as HTMLInputElement).value).toBe(dag[8])
      expect(screen.queryByText(/Et nytt forslag må dekke hele kladden/)).toBeNull()
      expect((screen.getByRole('button', { name: 'Lag forslag' }) as HTMLButtonElement).disabled).toBe(false)
    })

    /** «Lag forslag» for de fem første dagene, i fanen, og venter til forslaget kan publiseres. */
    async function ferskForslag(u: ReturnType<typeof userEvent.setup>) {
      await velgPeriode(u, dag[0]!, dag[4]!)
      await u.click(screen.getByRole('button', { name: 'Lag forslag' }))
      await screen.findByRole('heading', { name: 'Nytt forslag i kladden' })
      await waitFor(() => expect(publiserForslag().disabled).toBe(false))
    }
    const publiserForslag = () => screen.getByRole('button', { name: /Publiser forslag/ }) as HTMLButtonElement
    const foreldetIDatabasen = async () =>
      (await p.kall<{ kladd: { forslag: { foreldet: boolean } } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd.forslag.foreldet
    /**
     * Dørklokken ringer for en endring som gjør forslaget foreldet; svaret på den nye hentingen av kladden holdes
     * tilbake, så det vises som usikkert, uten at noen prøver å publisere. Når svaret kommer, vises foreldelsen.
     */
    async function ringOgSeForeldet(rad: Record<string, unknown> | null) {
      expect(await foreldetIDatabasen()).toBe(true)
      expect(screen.queryByText(/Oppdater forslaget for en ny vurdering/)).toBeNull()
      const svar = utsatt()
      t.venterEtter.set('personal_kladd', svar.lofte)
      act(() => t.ringer?.(1, rad))
      await screen.findByText(OPPDATERES)
      expect(publiserForslag().disabled).toBe(true)
      await act(async () => svar.slipp())
      await screen.findByText(/Oppdater forslaget for en ny vurdering/)
      expect(publiserForslag().disabled).toBe(true)
      expect(screen.queryByText(OPPDATERES)).toBeNull()
    }

    it('en kladd utvidet for hånd etter forslaget, viser perioden forslaget er beregnet for, til «Oppdater forslaget» vurderer hele kladden (B19)', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      expect(screen.queryByText(/Forslaget er beregnet for/)).toBeNull()
      await kladdcelle('Sanna Myhre', dag[8]!, V1)
      ring()
      await screen.findByText(`Forslaget er beregnet for ${dato.dagMnd(dag[0]!)}–${dato.dagMnd(dag[4]!)}.`, { exact: false })
      await u.click(screen.getByRole('button', { name: 'Oppdater forslaget' }))
      await waitFor(() => expect(screen.queryByText(/Forslaget er beregnet for/)).toBeNull())
      expect((await p.kall<{ kladd: { forslag: { request: { to: string } } } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd.forslag.request.to).toBe(dag[8])
    })

    it('et forslag blir foreldet i en åpen fane når en annen retter en tidligere dag i en måned fanen ikke har hentet (K-KLA-4, A-PUB-03)', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      const tidligere = arbeidsdag(-40)
      await p.kall('arkitektB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: tidligere, revisjon: null, status: S_ID.vacation }]),
      ])
      await ringOgSeForeldet({ maned: tidligere })
    })

    it('et forslag blir foreldet i en åpen fane når grunnlaget endres uten nye registreringer (en kvalifikasjon)', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      const endre = (dager: number) =>
        p.somServer((tx) => tx.query(`update personal.kvalifikasjoner set fra = fra + $2::integer where medarbeider_id = $1`, [id('Noor Aasen'), dager]))
      await endre(-1)
      try {
        await ringOgSeForeldet(null)
      } finally {
        await endre(1)
      }
    })

    it('et forslag blir foreldet i en åpen fane når vaktandelen endres uten nye registreringer', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      const vaktandel = JSON.stringify({ ordinary: [{ from: dag[0], percent: 60 }], temporary: [] })
      await p.somServer((tx) => tx.query(`insert into personal.vaktandeler (medarbeider_id, plan) values ($1, $2)`, [id('Noor Aasen'), vaktandel]))
      try {
        await ringOgSeForeldet(null)
      } finally {
        await p.somServer((tx) => tx.query(`delete from personal.vaktandeler where medarbeider_id = $1`, [id('Noor Aasen')]))
      }
    })

    it('når kladden ikke kan hentes på nytt etter en slik endring, friskmeldes forslaget ikke', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      t.feilEnGang.add('personal_kladd')
      act(() => t.ringer?.(1, null))
      await screen.findByText(/Kladden kunne ikke hentes på nytt/)
      expect(publiserForslag().disabled).toBe(true)
    })

    it('et forslag hentes på nytt når dagen skifter mens fanen står åpen, og er usikkert til svaret kommer', async () => {
      const u = await visFanen()
      await ferskForslag(u)
      const svar = utsatt()
      t.venterEtter.set('personal_kladd', svar.lofte)
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${addDays(iDag, 1)}T00:00:30+01:00`), shouldAdvanceTime: true })
      try {
        act(() => void document.dispatchEvent(new Event('visibilitychange')))
        await screen.findByText(OPPDATERES)
        expect(publiserForslag().disabled).toBe(true)
        await act(async () => svar.slipp())
        await waitFor(() => expect(screen.queryByText(OPPDATERES)).toBeNull())
      } finally {
        vi.useRealTimers()
      }
    })

    it('«Lag forslag» på en kladd en annen har endret før dørklokken ringte, avvises, og den nye kladden hentes (A-PUB-10)', async () => {
      await kladdcelle('Sanna Myhre', dag[8]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      // En annen vaktplanansvarlig legger en vakt i kladden; siden har ikke fått beskjed ennå.
      await kladdcelle('Maja Holte', dag[3]!, V2)
      await velgPeriode(u, dag[0]!, dag[9]!)
      await u.click(screen.getByRole('button', { name: 'Lag forslag' }))
      await screen.findByText(KLADD_ANNEN)
      await screen.findByText(/2 endringer\./)
      const lagret = (await p.kall<{ kladd: { celler: { medarbeider: string }[]; forslag?: unknown } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
      expect(lagret.celler.map((c) => c.medarbeider).sort()).toEqual([id('Maja Holte'), id('Sanna Myhre')].sort())
      expect(lagret.forslag).toBeUndefined()
    })

    /** Overskriftene i vaktbelastningstabellen. */
    async function belastningskolonner() {
      const tabell = await screen.findByRole('table', { name: /^Vaktbelastning for/ })
      // Navnet uten forklaringen bak info-ikonet.
      const navn = (th: HTMLElement) => (th.querySelector('.vaktfordeling__kolonne')?.firstChild ?? th).textContent?.trim() ?? ''
      return { tabell, kolonner: within(tabell).getAllByRole('columnheader').map(navn) }
    }

    it('endringene åpner ingen vurdering, «Hvordan fordeles vaktene?» er lukket og forklarer fordelingen, og belastningen viser kladden uten forventet antall', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      const u = await visFanen()
      await screen.findByText(/1 endring\./)
      // Cellene i endringene er tekst, ikke knapper som åpner en vurdering (#672).
      const endringer = screen.getByRole('table', { name: 'Endringene i kladden' })
      expect(within(endringer).getByText('Alma')).toBeTruthy()
      expect(within(endringer).queryAllByRole('button')).toEqual([])
      expect(screen.queryByText(/Vis vurdering/)).toBeNull()
      // Forklaringen er lukket til den åpnes, og nevner verken tall eller en beste plan.
      const forklaring = screen.getByText('Hvordan fordeles vaktene?').closest('details') as HTMLDetailsElement
      expect(forklaring.open).toBe(false)
      await u.click(screen.getByText('Hvordan fordeles vaktene?'))
      await waitFor(() => expect(forklaring.open).toBe(true))
      expect(within(forklaring).getByText(/dekke flest mulig vakter/)).toBeTruthy()
      expect(within(forklaring).getByText(/Låste vakter, og publiserte vakter uten tillatelse/)).toBeTruthy()
      expect(within(forklaring).getAllByRole('listitem').length).toBeGreaterThan(1)
      expect(within(forklaring).getByText(/ikke nødvendigvis den beste mulige/)).toBeTruthy()
      expect(forklaring.textContent).not.toMatch(/\d/)
      expect(fordelingskall).not.toContain('vurdering')

      const { tabell, kolonner } = await belastningskolonner()
      expect(kolonner).toEqual(['Medarbeider', 'Vakter fra før', 'Endring', 'Vakter etter publisering'])
      const rad = within(tabell).getByRole('rowheader', { name: /Alma Berg/ }).closest('tr') as HTMLElement
      const celler = within(rad).getAllByRole('cell').map((c) => c.textContent)
      expect([celler[kolonner.indexOf('Vakter fra før') - 1], celler[kolonner.indexOf('Endring') - 1], celler[kolonner.indexOf('Vakter etter publisering') - 1]]).toEqual(['0', '+1', '1'])
      // Overskriften har tidsrommet med datoene, og «Ledige dager» er borte.
      expect(screen.getByRole('heading', { name: /^Vaktbelastning \d{1,2}\. / })).toBeTruthy()
      expect(screen.queryByText(/begge dagene med|Ledige dager/)).toBeNull()
      expect(screen.getByText(/vises bare for den som har myndighet over vaktfritak/)).toBeTruthy()
    })

    const antall = (handling: string) => fordelingskall.filter((h) => h === handling).length
    /** Venter til `handling` er hentet på nytt etter `gjor`. */
    async function hentesPaNytt(handling: string, gjor: () => void) {
      const for_ = antall(handling)
      gjor()
      await waitFor(() => expect(antall(handling)).toBeGreaterThan(for_))
    }

    it('belastningen hentes på nytt når kalenderen er endret der den ikke er hentet, når grunnlaget endres og ved ny tilkobling', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      await visFanen()
      await belastningskolonner()
      for (const [hva, gjor] of [
        ['en måned som ikke er hentet', () => act(() => t.ringer?.(1, { maned: addDays(dag[0]!, 200) }))],
        ['grunnlaget (kvalifikasjoner, vaktandel)', () => act(() => t.ringer?.(1, null))],
        ['ny tilkobling', () => act(() => t.status?.('tilkoblet'))],
      ] as const) {
        const for_ = antall('belastning')
        gjor()
        await waitFor(() => expect(antall('belastning'), hva).toBeGreaterThan(for_))
      }
    })

    it('belastningen hentes på nytt når dagen skifter, også for et fast tidsrom', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      await visFanen()
      await belastningskolonner()
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${addDays(iDag, 1)}T00:00:30+01:00`), shouldAdvanceTime: true })
      try {
        await hentesPaNytt('belastning', () => act(() => void document.dispatchEvent(new Event('visibilitychange'))))
      } finally {
        vi.useRealTimers()
      }
    })

    it('et nytt tidsrom viser aldri tallene fra det forrige, og et svar som ikke kunne hentes på nytt, merkes som ikke bekreftet', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      await visFanen()
      await belastningskolonner()
      // Et tregt svar for det nye tidsrommet: tabellen for det forrige står ikke imens.
      const tregt = utsatt()
      fordelingsvar.set('belastning', tregt.lofte)
      fireEvent.change(screen.getByRole('slider', { name: 'Tidsrom' }), { target: { value: '1' } })
      await screen.findByText('Regner ut vaktbelastningen …')
      expect(screen.queryByRole('table', { name: /^Vaktbelastning for/ })).toBeNull()
      await act(async () => tregt.slipp())
      const { tabell } = await belastningskolonner()
      expect(tabell.closest('[data-gammelt]')).toBeNull()
      // Det samme tidsrommet hentes på nytt og feiler: tallene står, merket som ikke bekreftet.
      fordelingsvar.set('belastning', 500)
      act(() => t.ringer?.(1, null))
      await screen.findByText('Vaktbelastningen under er fra før den siste endringen og ikke bekreftet.')
      expect((await belastningskolonner()).tabell.closest('[data-gammelt]')).not.toBeNull()
      // Et nytt forsøk lykkes: merket er borte.
      await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
      await waitFor(() => expect(screen.queryByText(/ikke bekreftet/)).toBeNull())
      expect((await belastningskolonner()).tabell.closest('[data-gammelt]')).toBeNull()
    })

    it('en avvist tilgang fjerner tallene i belastningen og bekrefter rollen på nytt', async () => {
      for (const kode of [401, 403, 404]) {
        await kladdcelle('Alma Berg', dag[0]!, V1)
        await visFanen()
        await belastningskolonner()
        hentGrunnlag.mockClear()
        fordelingsvar.set('belastning', kode)
        act(() => t.ringer?.(1, null))
        await waitFor(() => expect(screen.queryByRole('table', { name: /^Vaktbelastning for/ }), String(kode)).toBeNull())
        expect(hentGrunnlag, String(kode)).toHaveBeenCalled()
        await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
      }
    })

    it('med fritaksmyndighet har belastningen forventet antall og avviket', async () => {
      await kladdcelle('Alma Berg', dag[0]!, V1)
      await visFanen('arkitektB')
      await screen.findByText(/1 endring\./)
      const { kolonner } = await belastningskolonner()
      expect(kolonner).toEqual(['Medarbeider', 'Vakter fra før', 'Endring', 'Vakter etter publisering', 'Forventet', 'Avvik'])
      expect(screen.queryByText(/vises bare for den som har myndighet over vaktfritak/)).toBeNull()
      expect(screen.getAllByText(/for få|for mange|som forventet/).length).toBeGreaterThan(0)
    })

    // Sist i filen: oppsettet i Sandkasse får referentordningen og beholder den (#1026, A-REF-11, A-REF-12).
    it('Referent som lettere oppgave: forslaget fordeler den, kladden teller den for seg, forklaringen nevner den, og belastningen har en egen del', async () => {
      await nyOppsettversjon(p, (r) => withReferentTask(r as unknown as RuleSet) as unknown as Record<string, unknown>)
      await p.somServer((tx) =>
        tx.query(
          `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) select id, 'referent', personal.i_dag(fagmiljo_id) from personal.medarbeidere where fagmiljo_id = $1`,
          [p.S],
        ),
      )
      const torsdager = dag.filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 4)
      expect(torsdager.length).toBeGreaterThan(0)
      const u = await visFanen('arkitektB')
      const felt = (navn: string) => screen.getByLabelText(navn) as HTMLInputElement
      await u.clear(felt('Fra'))
      await u.type(felt('Fra'), dag[0]!)
      await u.clear(felt('Til'))
      await u.type(felt('Til'), dag[9]!)
      expect(screen.getByText(/Forslaget fordeler vaktene og referent i perioden/)).toBeTruthy()
      await u.click(screen.getByRole('button', { name: 'Lag forslag' }))
      await screen.findByText('Ikke publisert')
      const sammendrag = await screen.findByText(/Vakter i tidsrommet/)
      expect(sammendrag.textContent).toMatch(new RegExp(`Referent: 0 publisert, ${torsdager.length} med kladden\\.`))
      // Forklaringen har et eget avsnitt om oppgavene.
      await u.click(screen.getByText('Hvordan fordeles vaktene?'))
      expect(screen.getByText(/Referent fordeles etter vaktene/)).toBeTruthy()
      // Belastningen: vaktene som før, og referentoppgavene i en egen del med datoen for den siste.
      expect(await screen.findByRole('heading', { name: 'Referentoppgaver' })).toBeTruthy()
      const tabell = await screen.findByRole('table', { name: /^Oppgavebelastning for Referent/ })
      const navn = (th: HTMLElement) => (th.querySelector('.vaktfordeling__kolonne')?.firstChild ?? th).textContent?.trim() ?? ''
      expect(within(tabell).getAllByRole('columnheader').map(navn)).toEqual(['Medarbeider', 'Oppgaver fra før', 'Endring', 'Oppgaver etter publisering', 'Forventet', 'Avvik', 'Siste'])
      const vakttabell = screen.getByRole('table', { name: /^Vaktbelastning for/ })
      expect(within(vakttabell).queryByText('Siste')).toBeNull()
    })
  })
})
