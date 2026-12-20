// @vitest-environment jsdom
/**
 * Editoren i skjemaene hentes først når et skjema vises
 * (`Rikteksteditorlast.tsx`). Til den er hentet, står plassen dens der
 * (`Editorramme.tsx`): med de samme knappene, så skjemaet er like høyt før og
 * etter, med teksten, og med et felt fokuset kan stå i. Editoren tar fokuset
 * over når den kommer, men ikke fra et felt brukeren har flyttet seg til. Er
 * den hentet på forhånd, står editoren der med en gang.
 *
 * Høyden i piksler måles i nettleseren (`qa/editorplassnettleser.ts`); her
 * holdes det som gir den, likt.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RikteksteditorProps } from '../components/stoffside/Editorramme'
import { rensDokument } from '../faginnhold/riktekst'

afterEach(cleanup)

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  // Editoren ruller markøren inn i synsfeltet når den får fokuset.
  Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

/** Slipper editoren inn: til da venter hentingen, som på et tregt nett. */
let slipp: () => void

// Hver test får koden sin på nytt, så editoren ikke er hentet fra testen før.
beforeEach(() => {
  vi.resetModules()
  const sluppet = new Promise<void>((ok) => (slipp = ok))
  vi.doMock('../components/stoffside/Rikteksteditor', async (ekte) => {
    await sluppet
    return ekte()
  })
})

const TEKST = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Det som alt står der.' }] }] }

type Valg = Partial<RikteksteditorProps>

async function skjema(valg: Valg = {}) {
  const { Rikteksteditorlast } = await import('../components/stoffside/Rikteksteditorlast')
  const editor = <Rikteksteditorlast dokument={rensDokument(TEKST)} onEndre={() => {}} etikett="Kommentar" referanser={false} {...valg} />
  return { Rikteksteditorlast, editor }
}

async function vis(valg: Valg = {}) {
  const { editor } = await skjema(valg)
  const vist = render(
    <>
      {editor}
      <input aria-label="Et annet felt" />
    </>,
  )
  return { ...vist, opptatt: () => vist.container.querySelector('.rikteksteditor[aria-busy="true"]') }
}

const feltet = () => screen.getByRole('textbox', { name: 'Kommentar' })

/** Editoren er kommet: feltet kan skrives i. */
async function editoren() {
  slipp()
  await waitFor(() => expect(feltet().classList).toContain('ProseMirror'))
  return feltet()
}

/** Raden med knappene: navnene i rekkefølge, og skillene mellom gruppene. */
const knapperad = (container: HTMLElement) =>
  [...container.querySelectorAll('.verktoyrad > *')].map((del) => `${del.className}: ${del.getAttribute('aria-label') ?? ''} ${del.textContent}`)

describe('plassen til editoren mens den hentes', () => {
  it.each<[string, Valg]>([
    ['med referansene, som på fagsidene', { referanser: true }],
    ['uten referansene, som i idéene', {}],
    ['med direktelenkene, som i diskusjonene', { direktelenker: true }],
    ['kompakt, som i kommentarene', { kompakt: true }],
    ['med justerbar høyde og hjelpetekst', { justerbar: true, hjelp: 'Skriv kort.' }],
  ])('har samme form som editoren %s', async (_navn, valg) => {
    const { container, opptatt } = await vis(valg)
    expect(opptatt()).not.toBeNull()
    const for_ = { knapper: knapperad(container), felt: feltet().className, hjelp: container.querySelector('.rikteksteditor__hjelp')?.textContent }
    expect(for_.knapper.length).toBeGreaterThan(10)
    // Knappene står der, men virker ikke før editoren er hentet.
    expect(container.querySelector<HTMLElement>('.verktoyrad')!.inert).toBe(true)

    const felt = await editoren()
    expect(opptatt()).toBeNull()
    expect(knapperad(container)).toEqual(for_.knapper)
    expect(felt.className.split(' ')).toEqual(expect.arrayContaining(for_.felt.split(' ')))
    expect(container.querySelector('.rikteksteditor__hjelp')?.textContent).toBe(for_.hjelp)
    expect(container.querySelector<HTMLElement>('.verktoyrad')!.inert).toBe(false)
  })

  it('viser teksten som alt står der, uten at den kan skrives i ennå', async () => {
    await vis()
    expect(feltet().textContent).toBe('Det som alt står der.')
    expect(feltet().getAttribute('aria-readonly')).toBe('true')
    // Feltet tar markøren som editoren, men det som tastes, blir ikke stående.
    expect(feltet().getAttribute('contenteditable')).toBe('true')
    const tastet = new Event('beforeinput', { bubbles: true, cancelable: true })
    feltet().dispatchEvent(tastet)
    expect(tastet.defaultPrevented).toBe(true)
    expect((await editoren()).textContent).toBe('Det som alt står der.')
  })
})

describe('fokuset mens editoren hentes', () => {
  it('står i feltet når skjemaet ber om det, og følger med til editoren', async () => {
    await vis({ autofokus: true })
    const plass = feltet()
    expect(document.activeElement).toBe(plass)

    const felt = await editoren()
    expect(felt).not.toBe(plass)
    await waitFor(() => expect(document.activeElement).toBe(felt))
  })

  it('følger med til editoren når skjemaet har satt det i feltet', async () => {
    await vis()
    expect(document.activeElement).toBe(document.body)
    // Som vinduet rundt skjemaet gjør med det første feltet når det åpnes.
    feltet().focus()

    const felt = await editoren()
    await waitFor(() => expect(document.activeElement).toBe(felt))
  })

  it('tas ikke fra et felt brukeren har flyttet seg til', async () => {
    await vis({ autofokus: true })
    const annet = screen.getByRole('textbox', { name: 'Et annet felt' })
    annet.focus()

    await editoren()
    await new Promise((ferdig) => requestAnimationFrame(() => requestAnimationFrame(ferdig)))
    expect(document.activeElement).toBe(annet)
  })

  it('settes ikke i editoren når ingen har bedt om det', async () => {
    await vis()
    await editoren()
    await new Promise((ferdig) => requestAnimationFrame(() => requestAnimationFrame(ferdig)))
    expect(document.activeElement).toBe(document.body)
  })
})

describe('editoren hentet på forhånd', () => {
  it('vises med en gang, med fokuset der skjemaet ber om det', async () => {
    const { Rikteksteditorlast, editor } = await skjema({ autofokus: true })
    slipp()
    await Rikteksteditorlast.forhandslast()
    const { container } = render(editor)
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
    expect(within(container).getByRole('textbox', { name: 'Kommentar' }).classList).toContain('ProseMirror')
    await waitFor(() => expect(document.activeElement).toBe(feltet()))
  })
})
