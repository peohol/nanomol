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
 * - Låsen lagres med vakten i kladden (A-PUB-04), og «Avbryt» kan angres (A-PUB-10).
 *
 * Bare syntetiske medarbeidere i Sandkasse.
 */
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { setStatus } from '@delt/personal/commands'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { setEntryLocked } from '@delt/personal/allocation/proposal'
import type { PlannerState } from '@delt/personal/types'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, grunnlag, kalender, type Personaldatabase } from './database'

/** Databasen og den innloggede, for klienten og dørklokken under. */
const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  ringer: null as null | ((n: number | null, rad?: Record<string, unknown> | null) => void),
}))

// Klienten kaller funksjonene i testdatabasen som den innloggede, med navngitte argumenter som PostgREST.
vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      const navn = Object.keys(argumenter)
      const sql = `select public.${funksjon}(${navn.map((n, i) => `${n} => $${i + 1}`).join(', ')})`
      const verdier = navn.map((n) => (argumenter[n] !== null && typeof argumenter[n] === 'object' ? JSON.stringify(argumenter[n]) : argumenter[n]))
      try {
        return { data: await t.p!.kall(t.bruker, sql, verdier), error: null }
      } catch (e) {
        const f = e as { code?: string; message?: string; detail?: string }
        return { data: null, error: { code: f.code, message: f.message, details: f.detail } }
      }
    },
  }),
}))
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
// Dørklokken ringer når testen sier det, som sanntiden gjør etter en endring fra en annen.
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_fagmiljo: string, valg: { vedRinging: (n: number | null, rad?: Record<string, unknown> | null) => void }) => {
    t.ringer = valg.vedRinging
    return () => {
      t.ringer = null
    }
  },
}))

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { Kladdlaget, useKladd, udekketIPlanen } = await import('../../personal/kalender/Kladdlag')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { erUpublisert } = await import('../../personal/kalender/visning')
const { Kalender } = await import('../../personal/kalender/Kalender')
const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')

let p: Personaldatabase
let iDag: string
/** Ti hverdager uten helligdag på rad, fra en uke frem. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const V1 = S_ID.duty1
const V2 = S_ID.duty2

function arbeidsdag(n: number): string {
  let d = addDays(iDag, n)
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1)
  return d
}

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
  p = await byggPersonaldatabase()
  t.p = p
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  for (let d = arbeidsdag(7); dag.length < 10; d = arbeidsdag(Math.round((Date.parse(d) - Date.parse(iDag)) / 864e5) + 1)) dag.push(d)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

// Hver test begynner med en tom kalender uten kladd og uten publisert omfang: alle vakter fra i dag hører til kladden.
beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

afterEach(() => cleanup())

/** Kalenderens data med kladdlaget, som den innloggede ser dem, med de ti dagene hentet. */
async function apne(bruker: Person) {
  cleanup()
  t.bruker = bruker
  const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, bruker)), p.S)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
      <Kladdlaget>{children}</Kladdlaget>
    </Kalenderdata>
  )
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
  await waitFor(() => expect(r.result.current.k.arbeider).toBe(false))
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
    expect(erUpublisert(kk.state, dag[0]!, kk.today)).toBe(true)
  })

  it('en operativ status fra vaktplanansvarlig tar cellen ut av kladden', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[1]!, V1))).toBe(true)
    expect(await lagre(r, 'Ferie satt', status('Alma Berg', dag[1]!, S_ID.vacation))).toBe(true)
    expect((await iDatabasen('Alma Berg', dag[1]!))?.status).toBe(S_ID.vacation)
    await ringKladd(r)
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

    let ok = false
    await act(async () => {
      ok = await r.result.current.k.fjernKonflikter()
    })
    expect(ok).toBe(true)
    expect(r.result.current.k.kladd).toBeNull()
    expect(r.result.current.kal.undoLabel).toBe('1 konflikt fjernet fra kladden')
  })

  it('publiserer med bekreftelse av de udekkede plassene, og tilbaketrekkingen gjør publiseringen til kladd igjen', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[5]!, V1))).toBe(true)
    const n = udekketIPlanen(r.result.current.k.plan)
    expect(n).toBeGreaterThan(0)

    let svar: Awaited<ReturnType<typeof r.result.current.k.publiser>> = { ok: false }
    await act(async () => {
      svar = await r.result.current.k.publiser(n + 1)
    })
    expect(svar).toEqual({ ok: false, udekket: n })
    expect(r.result.current.k.kladd).not.toBeNull()

    await act(async () => {
      svar = await r.result.current.k.publiser(n)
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
      trukket = await r.result.current.k.trekkTilbake()
    })
    expect(trukket).toBe(true)
    const { kal, k } = r.result.current
    expect(k.sistePublisering).toBeNull()
    expect(k.operativ.publishedThrough).toBe(addDays(iDag, -1))
    expect(celle(k.operativ, 'Alma Berg', dag[5]!)).toBeUndefined()
    expect(k.erKladd(celle(kal.state, 'Alma Berg', dag[5]!))).toBe(true)
    expect(await iDatabasen('Alma Berg', dag[5]!)).toBeUndefined()
  })

  it('låser vakten i kladden, og «Avbryt» forkaster kladden og kan angres', async () => {
    const r = await apne('adminB')
    expect(await lagre(r, 'Vakt 1 satt', status('Alma Berg', dag[6]!, V1))).toBe(true)
    expect(await lagre(r, 'Vakt 2 satt', status('Maja Holte', dag[6]!, V2))).toBe(true)
    const vakt = celle(r.result.current.kal.state, 'Alma Berg', dag[6]!)!
    expect(await lagre(r, 'Låst', (s) => setEntryLocked(s, 'planner', vakt.id, true))).toBe(true)
    expect(r.result.current.k.kladd!.celler.find((c) => c.personId === id('Alma Berg'))?.ny?.locked).toBe(true)
    expect(celle(r.result.current.kal.state, 'Alma Berg', dag[6]!)?.locked).toBe(true)

    let ok = false
    await act(async () => {
      ok = await r.result.current.k.avbryt()
    })
    expect(ok).toBe(true)
    expect(r.result.current.k.kladd).toBeNull()
    expect(r.result.current.kal.undoLabel).toBe('Kladden forkastet')
    await steg(r, 'undo')
    const celler = r.result.current.k.kladd!.celler.map((c) => [c.personId, c.ny?.statusId, !!c.ny?.locked]).sort()
    expect(celler).toEqual(
      [
        [id('Alma Berg'), V1, true],
        [id('Maja Holte'), V2, false],
      ].sort(),
    )
  })

  describe('hele kalenderen', () => {
    /** Kalenderen slik siden viser den, som den innloggede, ved uka med `dag[0]`. */
    async function visKalender(bruker: Person) {
      cleanup()
      t.bruker = bruker
      const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, bruker)), p.S)
      render(
        <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
          <Kladdlaget>
            <FlyttProvider>
              <Kalender />
            </FlyttProvider>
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

    it('kladden har stiplet ramme i uke, måned og helår, og kollegene ser bare at dagen ikke er publisert', async () => {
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
      expect(document.querySelector('[data-upublisert]')).toBeTruthy()
    })
  })
})
