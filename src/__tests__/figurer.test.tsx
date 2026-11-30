// @vitest-environment jsdom
/**
 * Figurene på fagsidene (`docs/faginnhold.md`, «Figurene»): rensingen av
 * SVG-en, figuren i rikteksten og i lesemodus, knappen og vinduet i editoren,
 * veien for agentene gjennom kurateringsendepunktet, og historikken.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { FIGURNODER } from '../components/stoffside/Figurnode'
import { Riktekst } from '../components/stoffside/Riktekst'
import { Rikteksteditor } from '../components/stoffside/Rikteksteditor'
import { innholdsfelter } from '../faginnhold/innholdsfelter'
import type { Innholdselementinnhold } from '../faginnhold/modell'
import { erTomt, finnNoder, klartekst, NODER, rensDokument, type Riktekstdokument } from '../faginnhold/riktekst'
import { rensFigurer, rensSvg, SVG_KILDE_MEST, SVG_MEST, svgAdresse } from '../faginnhold/svg'
import { behandleKuratering } from '../kuratering/endepunkt'

afterEach(cleanup)

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const ENKEL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Kurve</title><circle cx="5" cy="5" r="4"/></svg>'

const renset = (kilde: string) => {
  const utfall = rensSvg(kilde)
  if (!utfall.ok) throw new Error(utfall.feil)
  return utfall.svg
}

describe('rensingen av SVG', () => {
  it('fjerner skript, hendelser, HTML, animasjoner, metadata og navnerommene fra tegneprogrammene', () => {
    const svg = renset(
      `<?xml version="1.0"?><!-- laget i et tegneprogram -->
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
        width="100" height="50" onload="alert(1)" inkscape:version="1.3">
        <metadata><rdf>Forfatter</rdf></metadata>
        <script>alert(1)</script>
        <a xlink:href="javascript:alert(1)"><rect x="1" y="2" width="3" height="4" onclick="alert(2)" inkscape:label="lag"/></a>
        <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">HTML</div></foreignObject>
        <animate attributeName="href" to="javascript:alert(1)"/>
        <set attributeName="onload" to="alert(1)"/>
        <inkscape:hemmelig>skjult</inkscape:hemmelig>
      </svg>`,
    )
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><g><rect x="1" y="2" width="3" height="4"/></g></svg>',
    )
  })

  it('godtar bare lenker innad i figuren og innebygde punktbilder', () => {
    const svg = renset(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>
        <use xlink:href="#g"/><use href="https://andre.no/x.svg#a"/>
        <image href="https://andre.no/x.png" width="1" height="1"/>
        <image xlink:href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>
        <image href="data:image/svg+xml;base64,PHN2Zy8+" width="1" height="1"/>
        <rect width="1" height="1" fill="url(#g)" stroke="url(https://andre.no/m)"/>
        <path d="M0 0" style="fill:url('https://andre.no/x')"/>
        <path d="M1 1" style="fill:url(#g);stroke:black"/>
      </svg>`,
    )
    expect(svg).toContain('<use href="#g"/>')
    expect(svg).toContain('<image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>')
    expect(svg).toContain('<rect width="1" height="1" fill="url(#g)"/>')
    expect(svg).toContain('<path d="M0 0"/>')
    expect(svg).toContain('<path d="M1 1" style="fill:url(#g);stroke:black"/>')
    expect(svg).not.toMatch(/andre\.no|svg\+xml/)
  })

  it('fjerner et stilark som importerer eller henter noe, og beholder et som bare tegner', () => {
    const svg = renset(
      `<svg xmlns="http://www.w3.org/2000/svg">
        <style>@import url(https://andre.no/a.css);</style>
        <style><![CDATA[ .a { fill: url(https://andre.no/x) } ]]></style>
        <style>.b > .c { fill: red }</style>
        <rect class="b" width="1" height="1"/>
      </svg>`,
    )
    expect(svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><style>.b &gt; .c { fill: red }</style><rect class="b" width="1" height="1"/></svg>')
  })

  it('beholder teksten, mellomrommene i den og tittelen, og er idempotent', () => {
    const utfall = rensSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20" width="100%"><title> Plasma\n konsentrasjon </title><text x="1">Tid <tspan>(h)</tspan> &amp; dose</text></svg>',
    )
    expect(utfall).toEqual({
      ok: true,
      tittel: 'Plasma konsentrasjon',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20" width="10" height="20"><title> Plasma\n konsentrasjon </title><text x="1">Tid <tspan>(h)</tspan> &amp; dose</text></svg>',
    })
    const svg = renset(ENKEL)
    expect(renset(svg)).toBe(svg)
  })

  it('leser filer fra Illustrator med entiteter i DOCTYPE, og håndskrevne uten navnerom', () => {
    expect(
      renset('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [ <!ENTITY ns_svg "http://www.w3.org/2000/svg"> ]><svg xmlns="&ns_svg;"><rect width="1" height="1"/></svg>'),
    ).toBe('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')
    expect(renset('﻿  <svg><circle r="1"/></svg>')).toBe('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>')
  })

  it('avviser entiteter som blåser opp fila', () => {
    const verdi = 'x'.repeat(200)
    const bombe = `<!DOCTYPE svg [ <!ENTITY a "${verdi}"> ]><svg xmlns="http://www.w3.org/2000/svg"><text>${'&a;'.repeat(1000)}</text></svg>`
    expect(rensSvg(bombe)).toEqual({ ok: false, feil: 'Fila kunne ikke leses som SVG.' })
    const lang = `<!DOCTYPE svg [ <!ENTITY a "${'x'.repeat(201)}"> ]><svg xmlns="http://www.w3.org/2000/svg"><text>&a;</text></svg>`
    expect(rensSvg(lang).ok).toBe(false)
  })

  it('sier hvorfor en fil ikke kan brukes', () => {
    const feil = (kilde: unknown) => {
      const utfall = rensSvg(kilde)
      return utfall.ok ? null : utfall.feil
    }
    expect(feil('')).toBe('Figuren mangler SVG.')
    expect(feil(42)).toBe('Figuren mangler SVG.')
    expect(feil('<html><body/></html>')).toBe('Fila er ikke en SVG-figur.')
    expect(feil('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>')).toBe('Fila kunne ikke leses som SVG.')
    expect(feil('<svg xmlns="http://www.w3.org/2000/svg">&ukjent;<rect/></svg>')).toBe('Fila kunne ikke leses som SVG.')
    expect(feil('<svg xmlns="http://www.w3.org/2000/svg"><title>Bare tittel</title><script>x()</script></svg>')).toBe(
      'Figuren er tom etter at det som ikke er tillatt, er fjernet.',
    )
    const stor = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${'M0 0 '.repeat(SVG_MEST / 5)}"/></svg>`
    expect(feil(stor)).toMatch(/^Figuren er for stor \(\d+ kB\)\. Største figur er 500 kB\.$/)
    expect(feil('<svg>' + ' '.repeat(SVG_KILDE_MEST) + '</svg>')).toBe('Fila er for stor. Største SVG-fil er 5 MB.')
  })
})

const figur = (svg: unknown, bildetekst?: unknown[]) => ({
  type: 'figur',
  attrs: { svg },
  content: [{ type: 'figurtekst', ...(bildetekst && { content: bildetekst }) }],
})

describe('figuren i rikteksten', () => {
  it('renser SVG-en og beholder bildeteksten med referansene', () => {
    const dokument = rensDokument({
      type: 'doc',
      content: [
        figur(ENKEL.replace('<circle', '<circle onclick="x()"'), [
          { type: 'text', text: 'Konsentrasjon over tid ' },
          { type: 'sitering', attrs: { referanser: ['r1'] } },
        ]),
      ],
    })
    expect(dokument.content).toEqual([
      {
        type: 'figur',
        attrs: { svg: renset(ENKEL) },
        content: [{ type: 'figurtekst', content: [{ type: 'text', text: 'Konsentrasjon over tid ' }, { type: 'sitering', attrs: { referanser: ['r1'] } }] }],
      },
    ])
    expect(klartekst(dokument)).toBe('Konsentrasjon over tid ')
    expect(erTomt(rensDokument({ type: 'doc', content: [figur(ENKEL)] }))).toBe(false)
  })

  it('godtar bildeteksten rett i figuren, som agentene kan skrive den, og en figur uten bildetekst', () => {
    const dokument = rensDokument({
      type: 'doc',
      content: [{ type: 'figur', attrs: { svg: ENKEL }, content: [{ type: 'text', text: 'Rett i figuren' }] }, { type: 'figur', attrs: { svg: ENKEL } }],
    })
    expect(dokument.content).toEqual([
      { type: 'figur', attrs: { svg: renset(ENKEL) }, content: [{ type: 'figurtekst', content: [{ type: 'text', text: 'Rett i figuren' }] }] },
      { type: 'figur', attrs: { svg: renset(ENKEL) }, content: [{ type: 'figurtekst' }] },
    ])
  })

  it('lar bildeteksten stå som et avsnitt når figuren ikke kan brukes, og gjør en løs bildetekst til et avsnitt', () => {
    const dokument = rensDokument({
      type: 'doc',
      content: [
        figur('<script>alert(1)</script>', [{ type: 'text', text: 'Teksten står' }]),
        figur(undefined),
        { type: 'figurtekst', content: [{ type: 'text', text: 'Løs' }] },
      ],
    })
    expect(dokument.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Teksten står' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Løs' }] },
    ])
  })

  it('vises i lesemodus som et bilde med bildeteksten under, og aldri som SVG i siden', () => {
    const { container } = render(
      <Riktekst
        dokument={rensDokument({
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Før' }] },
            figur(ENKEL, [{ type: 'text', text: 'Fet', marks: [{ type: 'bold' }] }, { type: 'text', text: ' bildetekst' }]),
            figur(ENKEL.replace('<title>Kurve</title>', '')),
          ],
        })}
      />,
    )
    const [forste, andre] = [...container.querySelectorAll('figure')]
    const bilde = within(forste!).getByRole('img', { name: 'Kurve' }) as HTMLImageElement
    expect(bilde.src).toBe(svgAdresse(renset(ENKEL)))
    expect(forste!.querySelector('figcaption')!.innerHTML).toBe('<strong>Fet</strong> bildetekst')
    // Uten tittel og bildetekst heter bildet «Figur».
    expect(within(andre!).getByRole('img', { name: 'Figur' })).toBeTruthy()
    expect(andre!.querySelector('figcaption')).toBeNull()
    expect(container.querySelector('svg circle')).toBeNull()
  })
})

describe('figuren i editoren', () => {
  const visEditor = (props: { referanser?: boolean; dokument?: Riktekstdokument } = {}) => {
    const endringer: Riktekstdokument[] = []
    render(<Rikteksteditor dokument={props.dokument ?? rensDokument(null)} onEndre={(d) => endringer.push(d)} etikett="Tekst" referanser={props.referanser ?? true} />)
    return endringer
  }
  const svgfil = (innhold: string, navn = 'kurve.svg') => new File([innhold], navn, { type: 'image/svg+xml' })

  it('har knappen bare der referansene er slått på, altså på fagsidene', async () => {
    visEditor({ referanser: false })
    await screen.findByRole('button', { name: 'Sett inn spesialtegn' })
    expect(screen.queryByRole('button', { name: 'Sett inn figur (SVG)' })).toBeNull()
    cleanup()
    visEditor()
    expect((await screen.findByRole('button', { name: 'Sett inn figur (SVG)' })).getAttribute('aria-haspopup')).toBe('dialog')
  })

  it('setter inn en fil fra filutforskeren på en egen linje, renset, med markøren i bildeteksten', async () => {
    const user = userEvent.setup()
    const endringer = visEditor({ dokument: rensDokument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Før' }] }] }) })
    await user.click(await screen.findByRole('button', { name: 'Sett inn figur (SVG)' }))
    const vindu = screen.getByRole('dialog', { name: 'Sett inn figur' })
    const settInn = within(vindu).getByRole('button', { name: 'Sett inn figuren' }) as HTMLButtonElement
    expect(settInn.disabled).toBe(true)

    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(ENKEL.replace('<circle', '<circle onclick="x()"')))
    await within(vindu).findByRole('img', { name: 'Kurve' })
    expect(within(vindu).getByText(/kurve\.svg · 1 kB/)).toBeTruthy()
    await user.click(settInn)
    expect(screen.queryByRole('dialog', { name: 'Sett inn figur' })).toBeNull()

    const siste = endringer.at(-1)!
    expect(siste.content?.map((n) => n.type)).toContain('figur')
    expect(finnNoder(siste, NODER.figur)[0]!.attrs).toEqual({ svg: renset(ENKEL) })

    // Markøren står i bildeteksten: det som skrives, blir bildeteksten.
    await user.keyboard('Plasmakurve')
    expect(klartekst(finnNoder(endringer.at(-1), NODER.figur)[0]!)).toBe('Plasmakurve')
    // Enter gir et nytt avsnitt under figuren.
    await user.keyboard('{Enter}Etter')
    const blokker = endringer.at(-1)!.content!
    const plass = blokker.findIndex((n) => n.type === 'figur')
    expect(blokker[plass + 1]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'Etter' }] })
    expect(klartekst(endringer.at(-1)!)).toContain('Før')
  })

  it('tar imot en fil som dras og slippes, og sier fra om en fil som ikke er SVG', async () => {
    const user = userEvent.setup()
    const endringer = visEditor()
    await user.click(await screen.findByRole('button', { name: 'Sett inn figur (SVG)' }))
    const vindu = screen.getByRole('dialog', { name: 'Sett inn figur' })
    const felt = vindu.querySelector('.figurvindu__slipp')!

    fireEvent.dragOver(felt, { dataTransfer: { files: [], dropEffect: 'none' } })
    expect(felt.hasAttribute('data-over')).toBe(true)
    await act(async () => {
      fireEvent.drop(felt, { dataTransfer: { files: [new File(['x'], 'bilde.png', { type: 'image/png' })] } })
    })
    expect(within(vindu).getByRole('alert').textContent).toBe('Velg en SVG-fil (.svg).')
    expect(felt.hasAttribute('data-over')).toBe(false)

    await act(async () => {
      fireEvent.drop(felt, { dataTransfer: { files: [svgfil('<svg><script>x()</script></svg>')] } })
    })
    await waitFor(() => expect(within(vindu).getByRole('alert').textContent).toBe('Figuren er tom etter at det som ikke er tillatt, er fjernet.'))

    await act(async () => {
      fireEvent.drop(felt, { dataTransfer: { files: [svgfil(ENKEL, 'dradd.svg')] } })
    })
    await within(vindu).findByText(/dradd\.svg/)
    expect(within(vindu).queryByRole('alert')).toBeNull()
    // En ny fil som ikke kan brukes, tar bort den forrige, så den ikke settes inn ved et uhell.
    await act(async () => {
      fireEvent.drop(felt, { dataTransfer: { files: [new File(['x'], 'bilde.png', { type: 'image/png' })] } })
    })
    expect(within(vindu).queryByText(/dradd\.svg/)).toBeNull()
    expect((within(vindu).getByRole('button', { name: 'Sett inn figuren' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => {
      fireEvent.drop(felt, { dataTransfer: { files: [svgfil(ENKEL, 'dradd.svg')] } })
    })
    await within(vindu).findByText(/dradd\.svg/)
    await user.click(within(vindu).getByRole('button', { name: 'Sett inn figuren' }))
    expect(finnNoder(endringer.at(-1), NODER.figur)).toHaveLength(1)
  })

  it('bytter og fjerner figuren med knappene ved den', async () => {
    const user = userEvent.setup()
    const annen = ENKEL.replace('Kurve', 'Annen')
    const endringer = visEditor({ dokument: rensDokument({ type: 'doc', content: [figur(ENKEL, [{ type: 'text', text: 'Står' }])] }) })

    await user.click(await screen.findByRole('button', { name: 'Bytt figur' }))
    const vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(annen))
    await within(vindu).findByRole('img', { name: 'Annen' })
    await user.click(within(vindu).getByRole('button', { name: 'Bytt figuren' }))
    const byttet = finnNoder(endringer.at(-1), NODER.figur)
    expect(byttet).toHaveLength(1)
    expect(byttet[0]!.attrs).toEqual({ svg: renset(annen) })
    expect(klartekst(byttet[0]!)).toBe('Står')

    await user.click(screen.getByRole('button', { name: 'Fjern figuren' }))
    expect(finnNoder(endringer.at(-1), NODER.figur)).toHaveLength(0)
  })

  it('lar ikke noe som settes inn midt i bildeteksten, dele figuren i to', () => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), ...FIGURNODER],
      content: rensDokument({ type: 'doc', content: [figur(ENKEL, [{ type: 'text', text: 'Bildetekst' }])] }),
    })
    // Midt i «Bildetekst»: figuren (0), bildeteksten (1), teksten fra 2.
    editor.commands.setTextSelection(6)
    expect(editor.isActive(NODER.figurtekst)).toBe(true)
    editor.commands.setHorizontalRule()
    editor.commands.insertContent('<p>Ett</p><p>To</p>')
    expect(finnNoder(editor.getJSON(), NODER.figur)).toHaveLength(1)
    // Enter i bildeteksten gir et nytt avsnitt under figuren.
    editor.commands.setTextSelection(6)
    editor.commands.keyboardShortcut('Enter')
    expect(editor.getJSON().content!.map((n) => n.type)).toEqual(['figur', 'paragraph'])
    editor.destroy()
  })
})

describe('figurene fra agentene', () => {
  const NOKKEL = 'far_' + 'a'.repeat(64)
  const klient = () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ok: true }, error: null })
    return { rpc, klient: { rpc } as unknown as SupabaseClient }
  }
  const skriv = (endringer: unknown[]) =>
    new Request('https://x/api/kuratering', {
      method: 'POST',
      headers: { authorization: `Bearer ${NOKKEL}`, 'content-type': 'application/json' },
      body: JSON.stringify({ handling: 'skriv', data: { gren: 'g', forventet_revisjon: 1, endringer } }),
    })
  const sett = (svg: string) => ({ sett: 'k1', innhold: { data: { dokument: { type: 'doc', content: [figur(svg, [{ type: 'text', text: 'Bildetekst' }])] } } } })

  it('renses før databasen ser dem', async () => {
    const k = klient()
    const svar = await behandleKuratering(skriv([sett(ENKEL.replace('<circle', '<circle onload="x()"'))]), {}, k)
    expect(svar.status).toBe(200)
    const data = k.rpc.mock.calls[0]![1].data as { endringer: unknown[] }
    expect(finnNoder(data.endringer, NODER.figur)[0]!.attrs).toEqual({ svg: renset(ENKEL) })
    expect(data).toMatchObject({ gren: 'g', forventet_revisjon: 1 })
  })

  it('avvises med grunnen når en figur ikke kan brukes, uten å nå databasen', async () => {
    const k = klient()
    const svar = await behandleKuratering(skriv([sett(ENKEL), sett('<p>ikke svg</p>')]), {}, k)
    expect(svar.status).toBe(400)
    expect(await svar.json()).toEqual({ kode: '22023', feil: 'Figurene kunne ikke brukes. Figur 2: Fila er ikke en SVG-figur.' })
    expect(k.rpc).not.toHaveBeenCalled()
  })

  it('lar data uten figurer være urørt', () => {
    const data = { gren: 'g', endringer: [{ ny: 'x', data: { type: 'doc', content: [{ type: 'paragraph' }] } }] }
    expect(rensFigurer(data)).toEqual({ verdi: data, feil: [] })
  })
})

describe('figurene i historikken', () => {
  const kort = (svg: string | null): Innholdselementinnhold =>
    ({
      panel: 'dosering',
      posisjon: 0,
      elementtype: 'riktekst',
      data: { dokument: { type: 'doc', content: svg ? [figur(svg, [{ type: 'text', text: 'Bildetekst' }])] : [{ type: 'paragraph' }] } },
      referanser: [],
    }) as unknown as Innholdselementinnhold
  const figurfelt = (svg: string | null) => innholdsfelter('innholdselement', kort(svg)).find((f) => f.nokkel === 'figurer')

  it('viser figurene med tittel, størrelse og fingeravtrykk, så et bytte synes', () => {
    expect(figurfelt(null)).toBeUndefined()
    const forste = figurfelt(ENKEL)!
    expect(forste.verdi).toMatch(/^Figur 1: Kurve \(1 kB, [0-9a-f]{8}\)$/)
    expect(figurfelt(ENKEL.replace('r="4"', 'r="3"'))!.verdi).not.toBe(forste.verdi)
  })
})
