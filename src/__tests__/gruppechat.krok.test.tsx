// @vitest-environment jsdom
/**
 * `useGruppechat` i React: den gir det kontrolleren vet, bytter abonnement når
 * gruppen byttes, rydder opp når visningen forsvinner, og holder på det som
 * ikke er bekreftet sendt, til samtalen åpnes igjen eller kontoen i fanen
 * skifter. Kallene og kanalen er erstattet; reglene for sanntiden prøves i
 * `gruppechat.sanntid.test.ts`.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { syntetiskeMeldinger } from './hjelp/testchat'

const abonnement = vi.hoisted(() => ({ aktive: new Set<string>(), alle: [] as string[] }))

vi.mock('../gruppechat/sanntid', () => ({
  abonnerPaGruppechat: (gruppe: string, valg: { vedStatus: (s: string) => void }) => {
    abonnement.aktive.add(gruppe)
    abonnement.alle.push(gruppe)
    queueMicrotask(() => valg.vedStatus('tilkoblet'))
    return () => abonnement.aktive.delete(gruppe)
  },
}))

vi.mock('../gruppechat/api', async (importer) => ({
  ...(await importer<typeof import('../gruppechat/api')>()),
  lesGruppechat: vi.fn(async (gruppe: string) => ({
    meldinger: syntetiskeMeldinger(gruppe === 'gruppe-a' ? 2 : 3),
    flere_eldre: false,
    siste_endring: 3,
    lest_til_nr: 0,
    kan_skrive: true,
    kan_moderere: false,
    lesere: { medlemmer: 3, systemarkitekter: true },
    grenser: { maks_tegn: 4000, maks_per_minutt: 20 },
  })),
  hentChatendringer: vi.fn(async () => ({ meldinger: [], siste_endring: 3, flere: false })),
  // Tregt nett: sendingene får aldri svar.
  sendGruppemelding: vi.fn(() => new Promise(() => undefined)),
}))

vi.mock('../varsler/api', () => ({ oppfriskVarsler: vi.fn() }))

const { useGruppechat } = await import('../gruppechat/useGruppechat')
const { sendGruppemelding } = await import('../gruppechat/api')
const { meldOktskifte } = await import('../auth/oktskifte')
const sendinger = vi.mocked(sendGruppemelding)

afterEach(() => {
  cleanup()
  useGruppechat.glem()
  abonnement.aktive.clear()
  abonnement.alle = []
  sendinger.mockClear()
})

/** En samtale som lukkes mens en sending er underveis. */
async function lukketMedSendingUnderveis() {
  const forste = renderHook(() => useGruppechat('gruppe-a'))
  await waitFor(() => expect(forste.result.current.status).toBe('klar'))
  act(() => forste.result.current.send('Rakk ikke fram'))
  await waitFor(() => expect(sendinger).toHaveBeenCalledTimes(1))
  act(() => forste.unmount())
  // Kontrollerne uten noe ventende glemmes like etter at den siste visningen er borte.
  await act(async () => undefined)
}

describe('useGruppechat', () => {
  it('gir meldingene, og bytter abonnement når gruppen byttes', async () => {
    const { result, rerender } = renderHook(({ gruppe }) => useGruppechat(gruppe), { initialProps: { gruppe: 'gruppe-a' } })
    await waitFor(() => expect(result.current.status).toBe('klar'))
    expect(result.current.meldinger).toHaveLength(2)
    expect(result.current.tilkobling).toBe('tilkoblet')
    expect([...abonnement.aktive]).toEqual(['gruppe-a'])

    rerender({ gruppe: 'gruppe-b' })
    await waitFor(() => expect(result.current.meldinger).toHaveLength(3))
    expect([...abonnement.aktive]).toEqual(['gruppe-b'])
  })

  it('stopper abonnementet når visningen forsvinner', async () => {
    const { result, unmount } = renderHook(() => useGruppechat('gruppe-a'))
    await waitFor(() => expect(result.current.status).toBe('klar'))
    act(() => unmount())
    expect(abonnement.aktive.size).toBe(0)
  })

  it('deler én kontroller mellom visningene av samme gruppe, som chatmenyen og gruppesiden', async () => {
    const forste = renderHook(() => useGruppechat('gruppe-a'))
    const andre = renderHook(() => useGruppechat('gruppe-a'))
    await waitFor(() => expect(andre.result.current.status).toBe('klar'))
    // Ett abonnement, og det samme utsnittet i begge.
    expect(abonnement.alle).toEqual(['gruppe-a'])
    expect(andre.result.current).toBe(forste.result.current)
    act(() => forste.result.current.send('Fra menyen'))
    expect(andre.result.current.ventende.map((v) => v.tekst)).toEqual(['Fra menyen'])
    // Står den ene igjen, står abonnementet; når begge er borte, stoppes det.
    act(() => forste.unmount())
    expect([...abonnement.aktive]).toEqual(['gruppe-a'])
    act(() => andre.unmount())
    expect(abonnement.aktive.size).toBe(0)
  })

  it('holder på det som ikke er bekreftet sendt, og sender det når samtalen åpnes igjen', async () => {
    await lukketMedSendingUnderveis()
    expect(abonnement.aktive.size).toBe(0)

    const igjen = renderHook(() => useGruppechat('gruppe-a'))
    expect(igjen.result.current.ventende.map((v) => [v.tekst, v.status])).toEqual([['Rakk ikke fram', 'sender']])
    await waitFor(() => expect(sendinger).toHaveBeenCalledTimes(2))
    const klientId = sendinger.mock.calls.map((kall) => kall[1])
    expect(klientId[1]).toBe(klientId[0])
    // En annen samtale har ikke meldingen.
    const annen = renderHook(() => useGruppechat('gruppe-b'))
    expect(annen.result.current.ventende).toEqual([])
  })

  it('glemmer det som ventet, når kontoen i fanen skifter, så det aldri sendes for den neste', async () => {
    await lukketMedSendingUnderveis()
    act(() => meldOktskifte())
    const neste = renderHook(() => useGruppechat('gruppe-a'))
    await waitFor(() => expect(neste.result.current.status).toBe('klar'))
    expect(neste.result.current.ventende).toEqual([])
    expect(sendinger).toHaveBeenCalledTimes(1)
  })

  it('starter en åpen samtale på nytt, uten det som ventet, når kontoen i fanen skifter', async () => {
    const { result } = renderHook(() => useGruppechat('gruppe-a'))
    await waitFor(() => expect(result.current.status).toBe('klar'))
    act(() => result.current.send('Skrevet av den forrige kontoen'))
    act(() => result.current.send('Står i køen'))
    await waitFor(() => expect(sendinger).toHaveBeenCalledTimes(1))

    act(() => meldOktskifte())
    await waitFor(() => expect(result.current.status).toBe('klar'))
    expect(result.current.ventende).toEqual([])
    expect(result.current.meldinger).toHaveLength(2)
    expect([...abonnement.aktive]).toEqual(['gruppe-a'])
    // Det som sto i køen, ble aldri sendt.
    expect(sendinger).toHaveBeenCalledTimes(1)
  })

  it('oppfriskAlle henter rettighetene på nytt i samtalene som står åpne, og bare dem', async () => {
    const api = await import('../gruppechat/api')
    const lesninger = vi.mocked(api.lesGruppechat)
    const a = renderHook(() => useGruppechat('gruppe-a'))
    const b = renderHook(() => useGruppechat('gruppe-b'))
    await waitFor(() => expect(a.result.current.status).toBe('klar'))
    await waitFor(() => expect(b.result.current.status).toBe('klar'))
    b.unmount()
    lesninger.mockClear()
    await act(async () => useGruppechat.oppfriskAlle())
    await waitFor(() => expect(lesninger).toHaveBeenCalledTimes(1))
    expect(lesninger.mock.calls[0]![0]).toBe('gruppe-a')
  })
})
