// @vitest-environment jsdom
/**
 * Mellomlageret for personalkalenderen og den felles dørklokkekanalen (#898,
 * docs/personal.md §8.7 «Data, server og samtidighet», «Mellomlageret»):
 *
 * - Bare i minnet, for én bruker i ett fagmiljø og én visning (rollen og
 *   medarbeideren, også i «Vis som»). Et bytte av bruker, fagmiljø, visning
 *   eller økt tømmer det, og et svar for en visning som er byttet bort, legges
 *   ikke inn.
 * - Ferskt bare med dørklokken tilkoblet og uten ringing siden hentingen.
 * - Én kanal per fagmiljø, delt av alle som lytter, som står en stund etter
 *   den siste.
 *
 * Bare syntetiske data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEntry } from '@delt/personal/types'
import type { Dorklokkevalg } from '../../gruppechat/dorklokke'
import type { Personalgrunnlag } from '../../personal/grunnlag'

const t = vi.hoisted(() => ({
  /** Kanalene som er åpnet, med lytteren hver fikk. */
  kanaler: [] as { fagmiljo: string; valg: Dorklokkevalg; stoppet: boolean }[],
}))

vi.mock('../../auth/klient', () => ({ klient: () => ({}) }))
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (fagmiljo: string, valg: Dorklokkevalg) => {
    const k = { fagmiljo, valg, stoppet: false }
    t.kanaler.push(k)
    return () => void (k.stoppet = true)
  },
}))

const m = await import('../../personal/kalender/mellomlager')
const { abonnerKalender, KANAL_ETTERSLEP_MS, stoppKanalene } = await import('../../personal/kalender/klokke')
const { meldOktskifte } = await import('../../auth/oktskifte')

const A = { bruker: 'bruker-a', fagmiljo: 'fm-1' }
const B = { bruker: 'bruker-b', fagmiljo: 'fm-1' }
const ANNET = { bruker: 'bruker-a', fagmiljo: 'fm-2' }

const grunnlag = (rolle: string, meg: string | null): Personalgrunnlag => ({ rolle, svar: { meg, medarbeidere: [] } }) as unknown as Personalgrunnlag
const maned = (dato: string) => ({ entries: [{ personId: 'p1', date: dato, statusId: 's1' } as unknown as CalendarEntry], versjoner: new Map(), klokke: null })
const kanal = (fagmiljo = 'fm-1') => t.kanaler.filter((k) => k.fagmiljo === fagmiljo && !k.stoppet).at(-1)!
const status = (s: 'tilkoblet' | 'frakoblet', fagmiljo = 'fm-1') => kanal(fagmiljo).valg.vedStatus(s)
const ring = (rad: Record<string, unknown>, fagmiljo = 'fm-1') => kanal(fagmiljo).valg.vedRinging(1, rad)

beforeEach(() => {
  m.tomMellomlageret()
  stoppKanalene()
  t.kanaler = []
})
afterEach(() => vi.useRealTimers())

describe('mellomlageret holder ingenting på tvers', () => {
  it('gir ingenting til en annen bruker eller et annet fagmiljø, og tømmes når en annen tar det i bruk', () => {
    const v = m.visningFor('reader', 'p1')
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    m.skrivManedene(A, v, [['2026-12', maned('2026-12-03')]], m.naa())
    expect(m.lesGrunnlaget(B)).toBeNull()
    expect(m.lesManedene(B, v).size).toBe(0)
    expect(m.lesGrunnlaget(ANNET)).toBeNull()
    m.brukLageret(B)()
    // Den forriges data er borte, også for den forrige selv.
    expect(m.lesGrunnlaget(A)).toBeNull()
    expect(m.lesManedene(A, v).size).toBe(0)
  })

  it('tømmes ved øktskifte (utlogging eller en annen innlogging)', () => {
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    meldOktskifte()
    expect(m.lesGrunnlaget(A)).toBeNull()
  })

  it('glemmer månedene og delene når rollen eller medarbeideren («Vis som») byttes', () => {
    const kollega = m.visningFor('reader', 'p1')
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    m.skrivManedene(A, kollega, [['2026-12', maned('2026-12-03')]], m.naa())
    m.skrivDelen(A, kollega, 'forlop', '2026-12-01', '2026-12-31', ['forløp'], m.naa())
    // «Vis som» en annen medarbeider: et nytt grunnlag med en annen `meg`.
    m.skrivGrunnlaget(A, grunnlag('reader', 'p2'), m.naa())
    expect(m.lesManedene(A, kollega).size).toBe(0)
    expect(m.lesDelen(A, null, 'forlop', '2026-12-01', '2026-12-31')).toBeNull()
    // En annen rolle for den samme medarbeideren gjelder heller ikke.
    m.skrivGrunnlaget(A, grunnlag('planner', 'p2'), m.naa())
    expect(m.lesManedene(A, m.visningFor('reader', 'p2')).size).toBe(0)
  })

  it('legger ikke inn et svar for en visning som er byttet bort mens det ble hentet', () => {
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    const gammel = m.gjeldendeVisning(A)
    const ved = m.naa()
    m.skrivGrunnlaget(A, grunnlag('reader', 'p2'), m.naa())
    m.skrivManedene(A, gammel!, [['2026-12', maned('2026-12-03')]], ved)
    m.skrivDelen(A, gammel, 'aktiviteter', '2026-12-01', '2026-12-31', ['gammel'], ved)
    expect(m.lesManedene(A, gammel!).size).toBe(0)
    expect(m.lesManedene(A, m.visningFor('reader', 'p2')).size).toBe(0)
    expect(m.lesDelen(A, null, 'aktiviteter', '2026-12-01', '2026-12-31')).toBeNull()
  })

  it('bruker aldri nettleserens lagring', () => {
    const skriv = vi.spyOn(Storage.prototype, 'setItem')
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    m.skrivManedene(A, m.visningFor('reader', 'p1'), [['2026-12', maned('2026-12-03')]], m.naa())
    m.skrivDelen(A, null, 'aktiviteter', '2026-12-01', '2026-12-31', [], m.naa())
    expect(skriv).not.toHaveBeenCalled()
    expect(localStorage.length + sessionStorage.length).toBe(0)
    skriv.mockRestore()
  })

  it('tømmes når ingen har brukt det på en stund', () => {
    vi.useFakeTimers()
    const slipp = m.brukLageret(A)
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    vi.advanceTimersByTime(m.UTLOP_MS * 2)
    expect(m.lesGrunnlaget(A)).not.toBeNull()
    slipp()
    vi.advanceTimersByTime(m.UTLOP_MS + 1)
    expect(m.lesGrunnlaget(A)).toBeNull()
    // Kanalen slippes også, etter den samme pausen som etter et sidebytte.
    vi.advanceTimersByTime(KANAL_ETTERSLEP_MS)
    expect(kanal()).toBeUndefined()
  })
})

describe('det som er ferskt, følger dørklokken', () => {
  const v = m.visningFor('reader', 'p1')

  it('er aldri ferskt uten dørklokken, og en ringing gjør bare den måneden gammel', () => {
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    m.skrivManedene(A, v, [['2026-12', maned('2026-12-03')], ['2027-01', maned('2027-01-04')]], m.naa())
    expect([...m.lesManedene(A, v).values()].map((x) => x.fersk)).toEqual([false, false])
    status('tilkoblet')
    // Det som ble hentet før tilkoblingen, kan ha mistet en ringing.
    expect([...m.lesManedene(A, v).values()].map((x) => x.fersk)).toEqual([false, false])
    m.skrivManedene(A, v, [['2026-12', maned('2026-12-03')], ['2027-01', maned('2027-01-04')]], m.naa())
    expect([...m.lesManedene(A, v).values()].map((x) => x.fersk)).toEqual([true, true])
    ring({ maned: '2027-01-01' })
    expect(Object.fromEntries([...m.lesManedene(A, v)].map(([k, x]) => [k, x.fersk]))).toEqual({ '2026-12': true, '2027-01': false })
    status('frakoblet')
    expect([...m.lesManedene(A, v).values()].map((x) => x.fersk)).toEqual([false, false])
  })

  it('viser ikke grunnlaget fra lageret når det har ringt, og aktivitetene blir gamle av sin egen ringing og en egen endring', () => {
    m.brukLageret(A)
    status('tilkoblet')
    m.skrivGrunnlaget(A, grunnlag('reader', 'p1'), m.naa())
    m.skrivDelen(A, m.gjeldendeVisning(A), 'aktiviteter', '2026-12-01', '2026-12-31', ['a'], m.naa())
    expect(m.lesGrunnlaget(A)?.fersk).toBe(true)
    expect(m.lesDelen(A, null, 'aktiviteter', '2026-12-01', '2026-12-31')?.fersk).toBe(true)
    ring({ slag: 'aktiviteter' })
    expect(m.lesGrunnlaget(A)?.fersk).toBe(true)
    expect(m.lesDelen(A, null, 'aktiviteter', '2026-12-01', '2026-12-31')?.fersk).toBe(false)
    m.skrivDelen(A, m.gjeldendeVisning(A), 'aktiviteter', '2026-12-01', '2026-12-31', ['b'], m.naa())
    m.merkEndret(A, 'aktiviteter')
    expect(m.lesDelen(A, null, 'aktiviteter', '2026-12-01', '2026-12-31')?.fersk).toBe(false)
    ring({})
    expect(m.lesGrunnlaget(A)).toBeNull()
  })

  it('lar ikke et eldre svar erstatte et nyere', () => {
    const tidlig = m.naa()
    m.skrivManedene(A, v, [['2026-12', maned('2026-12-04')]], m.naa())
    m.skrivManedene(A, v, [['2026-12', maned('2026-12-03')]], tidlig)
    expect(m.lesManedene(A, v).get('2026-12')!.verdi.entries[0]!.date).toBe('2026-12-04')
  })
})

describe('den felles dørklokkekanalen', () => {
  it('åpner én kanal per fagmiljø for alle som lytter, og står en stund etter den siste', () => {
    vi.useFakeTimers()
    const en = { vedRinging: vi.fn(), vedStatus: vi.fn() }
    const to = { vedRinging: vi.fn(), vedStatus: vi.fn() }
    const slipp1 = abonnerKalender('fm-1', en)
    status('tilkoblet')
    const slipp2 = abonnerKalender('fm-1', to)
    expect(t.kanaler).toHaveLength(1)
    // Den som kommer når kanalen er oppe, får ingen «tilkoblet»: det den henter, er lest etter at kanalen sto.
    expect(to.vedStatus).not.toHaveBeenCalled()
    ring({ maned: '2026-12-01' })
    expect([en.vedRinging.mock.calls.length, to.vedRinging.mock.calls.length]).toEqual([1, 1])
    status('frakoblet')
    const tre = { vedRinging: vi.fn(), vedStatus: vi.fn() }
    const slipp3 = abonnerKalender('fm-1', tre)
    expect(tre.vedStatus).toHaveBeenCalledWith('frakoblet')
    slipp1()
    slipp2()
    slipp3()
    vi.advanceTimersByTime(KANAL_ETTERSLEP_MS - 1)
    // Et sidebytte innen etterslepet bruker den samme kanalen.
    const slipp4 = abonnerKalender('fm-1', en)
    expect(t.kanaler).toHaveLength(1)
    slipp4()
    vi.advanceTimersByTime(KANAL_ETTERSLEP_MS)
    expect(t.kanaler[0]!.stoppet).toBe(true)
  })
})
