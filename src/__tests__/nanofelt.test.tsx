// @vitest-environment jsdom
/**
 * Skrivefeltet i nanomeldingene (`Nanofelt`) tåler kall som kommer etter at
 * det er lukket, som et sent fokus idet vinduet rundt lukkes (#1116): TipTap
 * har da ingen visning og kastet før «The editor view is not available».
 */
import { act, render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Nanofelt, type Nanofelthandtak } from '../components/nanomeldinger/Nanofelt'
import type { Tekstnode } from '../nanomeldinger/tekst'

const TOMT = { type: 'doc', content: [{ type: 'paragraph' }] } as Tekstnode
const MED_TEKST = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hei' }] }] } as Tekstnode
const vent = (ms: number) => act(async () => void (await new Promise((s) => setTimeout(s, ms))))

describe('Nanofelt', () => {
  it('lar fokus og ny tekst være uten følger når feltet er lukket', async () => {
    const handtak = createRef<Nanofelthandtak>()
    const onEndret = vi.fn()
    const vist = render(
      <Nanofelt handtak={handtak} dokument={TOMT} etikett="Ny melding" autofokus onEndret={onEndret} onSend={() => {}} onAvbryt={() => false} />,
    )
    await vent(10)
    const felt = handtak.current!
    // Mens feltet står, virker begge.
    felt.sett(MED_TEKST)
    expect(vist.container.textContent).toContain('Hei')
    expect(() => felt.fokus()).not.toThrow()

    vist.unmount()
    // TipTap tar ned redigeringen like etter at feltet er borte.
    await vent(10)
    expect(() => felt.fokus()).not.toThrow()
    expect(() => felt.sett(TOMT)).not.toThrow()
    expect(onEndret).not.toHaveBeenCalled()
  })
})
