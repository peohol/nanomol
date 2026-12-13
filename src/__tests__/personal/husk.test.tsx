// @vitest-environment jsdom
/**
 * Stedet brukeren sist var i Personal (`src/personal/husk.ts`, #925): det som
 * sier hvor brukeren var, huskes når siden forlates og kommer tilbake neste
 * gang, i fanen, for den innloggede. En annen bruker i den samme fanen ser det
 * ikke, og det som ikke har formen lenger, slipper ikke inn. Bare syntetiske
 * verdier.
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const innlogget = vi.hoisted(() => ({ id: 'bruker-a' as string | null }))
vi.mock('../../auth/okt', () => ({
  useProfil: () => {
    if (!innlogget.id) throw new Error('Ingen økt')
    return { id: innlogget.id }
  },
}))

const { glemHusket, useHusket, useSisteSide } = await import('../../personal/husk')

afterEach(() => {
  cleanup()
  glemHusket()
  innlogget.id = 'bruker-a'
})

/** Datoen i kalenderen, slik `Kalender.tsx` husker den. */
const dato = (start = '2026-12-13') => renderHook(() => useHusket<string>('personal.kalender.sandkasse.dato', start))

describe('det Personal husker (#925)', () => {
  it('husker datoen når siden forlates, og har den igjen neste gang', () => {
    const forste = dato()
    expect(forste.result.current[0]).toBe('2026-12-13')
    act(() => forste.result.current[1]('2026-12-07'))
    forste.unmount()
    expect(dato().result.current[0]).toBe('2026-12-07')
  })

  it('husker for den innloggede: en annen bruker i fanen begynner fra start, og uten innlogging huskes ingenting', () => {
    const a = dato()
    act(() => a.result.current[1]('2026-12-07'))
    a.unmount()
    innlogget.id = 'bruker-b'
    expect(dato().result.current[0]).toBe('2026-12-13')
    cleanup()
    innlogget.id = null
    const uten = dato()
    act(() => uten.result.current[1]('2026-01-01'))
    uten.unmount()
    expect(dato().result.current[0]).toBe('2026-12-13')
  })

  it('slipper ikke inn en verdi med en annen form, og en form kan lese og skrive', () => {
    sessionStorage.setItem('personal.sist/bruker-a/personal.kalender.sandkasse.dato', '42')
    expect(dato().result.current[0]).toBe('2026-12-13')
    cleanup()
    sessionStorage.setItem('personal.sist/bruker-a/personal.kalender.sandkasse.dato', '{ikke json')
    expect(dato().result.current[0]).toBe('2026-12-13')
    cleanup()
    const form = { lagre: (v: Set<string>) => [...v], les: (l: unknown) => (Array.isArray(l) ? new Set(l as string[]) : undefined) }
    const filter = () => renderHook(() => useHusket<Set<string>>('filter', () => new Set(['a']), form))
    const forste = filter()
    act(() => forste.result.current[1](new Set(['b', 'c'])))
    forste.unmount()
    expect([...filter().result.current[0]]).toEqual(['b', 'c'])
  })

  it('husker siden i Personal per fagmiljø', () => {
    const { result } = renderHook(() => useSisteSide<string>('sandkasse'))
    expect(result.current[0]()).toBeUndefined()
    act(() => result.current[1]('vaktfordeling'))
    expect(result.current[0]()).toBe('vaktfordeling')
    expect(renderHook(() => useSisteSide<string>('annet')).result.current[0]()).toBeUndefined()
  })
})
