// @vitest-environment jsdom
/**
 * Periodeendringen i appen (`usePeriodeendring`, #862) mot den ekte
 * databasen (PGlite med alle migrasjonene), gjennom kalenderens data og
 * kladdlaget som i nettleseren: forhåndsvisningen er planen mot det som
 * vises, lagringen er ett steg i kalenderens Angre og Gjør om, og en plan
 * regnet før en annen endret en celle, lagres ikke (`foreldet`).
 *
 * Statusseriene hentes først når noe trenger dem, og bare med funksjonen
 * `personal-gjentakelser` (kontrollen av #898: uten den gir kallet P0002).
 *
 * Bare syntetiske medarbeidere i Sandkasse; adminB er vaktplanansvarlig.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { Periodeoperasjon } from '@delt/personal/periodeplan'
import { INGEN_RETTIGHETER, RettigheterKilde } from '../../auth/rettigheter'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase, bruker: 'adminB' as string, kall: [] as string[] }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push(funksjon)
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
  }),
}))
vi.mock('../../auth/innstillinger', () => ({ hentInnstilling: async () => null, lagreSisteValg: () => async () => {} }))
vi.mock('../../gruppechat/dorklokke', () => ({ lagAbonner: () => () => () => {} }))

const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { Kladdlaget } = await import('../../personal/kalender/Kladdlag')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { usePeriodeendring } = await import('../../personal/perioder/periodeendring')

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

/** En mandag minst `n` dager frem der uka er uten helligdager. */
function mandag(n: number): string {
  let d = addDays(iDag, n)
  for (;;) {
    while (weekdayIndex(d) !== 0) d = addDays(d, 1)
    if (!Array.from({ length: 7 }, (_, i) => addDays(d, i)).some((x) => holidaysForYear(Number(x.slice(0, 4))).has(x))) return d
    d = addDays(d, 7)
  }
}
const sett = (medarbeider: string, dato: string, status: string | null, revisjon: number | null = null) =>
  p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status }])])
const rader = async (fra: string, til: string) => (await kalender(p, 'arkitektB', fra, til)).oppforinger.map((o) => [o.dato, o.medarbeider, o.status]).sort()

beforeAll(async () => {
  p = await byggPersonaldatabase()
  t.p = p
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

afterEach(() => cleanup())

/** Kalenderen med kladdlaget og periodeendringen, som vaktplanansvarlig, med tidsrommet hentet (og gjentakelsene på). */
async function apne(fra: string, til: string, gjentakelser = true) {
  t.bruker = 'adminB'
  const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'adminB')), p.S)
  const rettigheter = { ...INGEN_RETTIGHETER, funksjoner: gjentakelser ? [{ funksjon: 'personal-gjentakelser', fagmiljo: p.S }] : [] }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RettigheterKilde verdi={rettigheter}>
      <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
        <Kladdlaget>{children}</Kladdlaget>
      </Kalenderdata>
    </RettigheterKilde>
  )
  const r = renderHook(
    () => {
      const kal = useKalender()
      const periode = usePeriodeendring()
      const { vis } = kal
      useEffect(() => vis(fra, til), [vis])
      return { kal, periode }
    },
    { wrapper },
  )
  await waitFor(() => expect(r.result.current.kal.hentet(fra, til)).toBe(true))
  return r
}

describe('usePeriodeendring', () => {
  it('henter statusseriene først når en plan trenger dem, og aldri uten gjentakelsene', async () => {
    const man = mandag(14)
    t.kall = []
    const uten = await apne(man, addDays(man, 4), false)
    const op: Periodeoperasjon = { art: 'sett', medarbeider: id('Alma Berg'), status: S_ID.duty1, fra: man, til: man }
    act(() => void uten.result.current.periode.forhandsvis(op))
    await act(async () => {})
    expect(uten.result.current.periode.aktiv).toBe(false)
    expect(t.kall).not.toContain('personal_statusserier')
    uten.unmount()

    t.kall = []
    const med = await apne(man, addDays(man, 4))
    await act(async () => {})
    expect(t.kall).not.toContain('personal_statusserier')
    expect(med.result.current.periode.serier).toBeNull()
    act(() => void med.result.current.periode.forhandsvis(op))
    await waitFor(() => expect(med.result.current.periode.serier).not.toBeNull())
    expect(t.kall.filter((k) => k === 'personal_statusserier')).toHaveLength(1)
  })

  it('lagrer A/B/C med bekreftelsen som ett steg som angres og gjøres om i kalenderen', async () => {
    const man = mandag(14)
    const [tir, ons, tor, fre] = [1, 2, 3, 4].map((n) => addDays(man, n)) as [string, string, string, string]
    const [A, B, C] = [id('Alma Berg'), id('Maja Holte'), id('Jonas Vik')]
    await sett(A, man, S_ID.duty1)
    await sett(B, tir, S_ID.duty1)
    await sett(C, ons, S_ID.duty1)
    await sett(B, tor, S_ID.duty1)
    const for_ = await rader(man, fre)
    const r = await apne(man, fre)
    const op: Periodeoperasjon = { art: 'kanter', periode: { medarbeider: A, status: S_ID.duty1, fra: man, til: man }, fra: man, til: fre }
    // Seriene leses først; til da står planen sperret.
    await waitFor(() => expect(r.result.current.periode.forhandsvis(op).sperret).toEqual([]))
    expect(r.result.current.periode.forhandsvis(op).trengerValg).toEqual(['overtakelse'])
    // Uten valget lagres ingenting.
    const uten = await r.result.current.periode.lagre(r.result.current.periode.forhandsvis(op))
    expect(uten.utfall).toBe('avvist')

    const plan = r.result.current.periode.forhandsvis(op, { overtakelse: 'bekreft' })
    let utfall: Awaited<ReturnType<typeof r.result.current.periode.lagre>> | undefined
    await act(async () => {
      utfall = await r.result.current.periode.lagre(plan)
    })
    expect(utfall).toEqual({ utfall: 'lagret' })
    const etter = await rader(man, fre)
    await waitFor(() => expect(r.result.current.kal.undoLabel).not.toBeNull())
    // En flytting til samme start sendes ikke, og gir ikke noe nytt angresteg.
    const steg = r.result.current.kal.undoLabel
    const samme = r.result.current.periode.forhandsvis({ art: 'flytt', periode: { medarbeider: A, status: S_ID.duty1, fra: man, til: fre }, nyFra: man })
    expect(await r.result.current.periode.lagre(samme)).toEqual({ utfall: 'uendret' })
    expect(r.result.current.kal.undoLabel).toBe(steg)
    expect(await rader(man, fre)).toEqual(etter)
    expect(etter).toEqual([man, tir, ons, tor, fre].map((d) => [d, A, S_ID.duty1]).sort())
    await waitFor(() => expect(r.result.current.kal.undoLabel).not.toBeNull())
    expect(r.result.current.kal.toasts.at(-1)).toMatchObject({ tone: 'success', undoable: true })

    act(() => r.result.current.kal.undo())
    await waitFor(async () => expect(await rader(man, fre)).toEqual(for_))
    await waitFor(() => expect(r.result.current.kal.redoLabel).not.toBeNull())
    act(() => r.result.current.kal.redo())
    await waitFor(async () => expect(await rader(man, fre)).toEqual(etter))
    // Kalenderen viser det som er lagret.
    await waitFor(() => expect(r.result.current.kal.state.entries.filter((e) => e.date >= man && e.date <= fre).every((e) => e.personId === A)).toBe(true))
  })

  it('lagrer ingenting når en celle er endret av en annen siden planen ble regnet, og gir planen på nytt', async () => {
    const man = mandag(35)
    const tir = addDays(man, 1)
    const [A, B] = [id('Alma Berg'), id('Maja Holte')]
    await sett(A, man, S_ID.duty1)
    await sett(B, tir, S_ID.duty1)
    const r = await apne(man, tir)
    const op: Periodeoperasjon = { art: 'kanter', periode: { medarbeider: A, status: S_ID.duty1, fra: man, til: man }, fra: man, til: tir }
    await waitFor(() => expect(r.result.current.periode.forhandsvis(op).sperret).toEqual([]))
    const plan = r.result.current.periode.forhandsvis(op, { overtakelse: 'bekreft' })
    // En annen endrer Bs vakt imens (uten at dørklokken har ringt).
    const b = (await kalender(p, 'arkitektB', tir, tir)).oppforinger.find((o) => o.medarbeider === B)!
    await sett(B, tir, S_ID.duty2, b.revisjon)
    let utfall: Awaited<ReturnType<typeof r.result.current.periode.lagre>> | undefined
    await act(async () => {
      utfall = await r.result.current.periode.lagre(plan)
    })
    expect(utfall?.utfall).toBe('foreldet')
    expect(await rader(man, tir)).toEqual(
      [
        [man, A, S_ID.duty1],
        [tir, B, S_ID.duty2],
      ].sort(),
    )
  })
})
