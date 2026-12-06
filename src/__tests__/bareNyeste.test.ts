// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useBareNyeste } from '../hooks/useBareNyeste'

describe('useBareNyeste', () => {
  it('lar bare den nyeste hentingen gjelde, inntil den forkastes eller komponenten er borte', () => {
    const { result, rerender, unmount } = renderHook(() => useBareNyeste())
    const forste = result.current.start()
    const andre = result.current.start()
    expect(forste()).toBe(false)
    expect(andre()).toBe(true)
    // Fast identitet: samme funksjoner etter ny tegning, og hentingen gjelder fortsatt.
    const { start } = result.current
    rerender()
    expect(result.current.start).toBe(start)
    expect(andre()).toBe(true)
    result.current.forkast()
    expect(andre()).toBe(false)
    const tredje = result.current.start()
    unmount()
    expect(tredje()).toBe(false)
  })
})
