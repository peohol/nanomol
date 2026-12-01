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
import { TekstSkjema } from '../components/stoffside/Skjemaer'
import { glemBildet, oppdaterOgTaVare, taBilde } from '../oppdatering/bevaring'
import { rensInnleggstekst, tekstTilLagring } from '../traad/modell'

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

/** Roten i en renset figur uten størrelse: nettleserens 300 × 150, skrevet inn i fila. */
const STANDARDROT = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150" viewBox="0 0 300 150">'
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

  it('godtar bare lenker innad i figuren, og ingen punktbilder', () => {
    const svg = renset(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>
        <use xlink:href="#g"/><use href="https://andre.no/x.svg#a"/><use href="data:image/svg+xml;base64,PHN2Zy8+"/>
        <image href="https://andre.no/x.png" width="1" height="1"/>
        <image xlink:href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>
        <image href="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="1" height="1"/>
        <rect width="2" height="2" href="data:image/png;base64,iVBORw0KGgo="/>
        <a href="#g"><circle r="1" xlink:href="data:image/png;base64,iVBORw0KGgo="/></a>
        <rect width="1" height="1" fill="url(#g)" stroke="url(https://andre.no/m)"/>
        <path d="M0 0" style="fill:url('https://andre.no/x')"/>
        <path d="M1 1" style="fill:url(#g);stroke:black"/>
      </svg>`,
    )
    expect(svg).toContain('<use href="#g"/>')
    expect(svg).toContain('<rect width="2" height="2"/>')
    expect(svg).toContain('<g><circle r="1"/></g>')
    expect(svg).toContain('<rect width="1" height="1" fill="url(#g)"/>')
    expect(svg).toContain('<path d="M0 0"/>')
    expect(svg).toContain('<path d="M1 1" style="fill:url(#g);stroke:black"/>')
    expect(svg).not.toMatch(/andre\.no|svg\+xml|data:|<image/)
  })

  it('avviser en figur der alt som tegner, er fjernet, også når bare noe usynlig står igjen', () => {
    const tom = (innhold: string) => rensSvg(`<svg xmlns="http://www.w3.org/2000/svg">${innhold}</svg>`)
    for (const innhold of [
      '<image href="https://andre.no/x.png" width="10" height="10"/>',
      '<image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/>',
      '<use href="https://andre.no/x.svg#a"/>',
      '<g><use/></g>',
      '<text> </text>',
      '<defs><path id="p" d="M0 0L9 9"/></defs><title>Bare tittel</title>',
    ]) {
      expect(tom(innhold), innhold).toEqual({ ok: false, feil: 'Figuren er tom etter at det som ikke er tillatt, er fjernet.' })
    }
    expect(tom('<text>A</text>').ok).toBe(true)
    expect(tom('<defs><path id="p" d="M0 0L9 9"/></defs><g><use href="#p"/></g>').ok).toBe(true)
  })

  it('bygger stilarkene opp på nytt av det som bare tegner', () => {
    const svg = renset(
      `<svg xmlns="http://www.w3.org/2000/svg">
        <style>@import url(https://andre.no/a.css);</style>
        <style><![CDATA[ .a { fill: url(https://andre.no/x) } ]]></style>
        <style>/* Illustrator */ .b > .c { fill: red; stroke : #000 ; } .d{fill:blue}</style>
        <rect class="b" width="1" height="1"/>
      </svg>`,
    )
    expect(svg).toBe(STANDARDROT + '<style>.b &gt; .c{fill:red;stroke:#000}.d{fill:blue}</style><rect class="b" width="1" height="1"/></svg>')
  })

  it('fjerner animasjoner, @-regler og ressurser i CSS, også uten url(...)', () => {
    const svg = renset(
      `<svg xmlns="http://www.w3.org/2000/svg">
        <style>
          @keyframes snurr { from { transform: rotate(0) } to { transform: rotate(360deg) } }
          @font-face { font-family: X; src: url(https://andre.no/x.woff) }
          @media screen { .m { fill: red } }
          .a { animation: snurr 1s infinite; transition: fill 1s; fill: green }
          .b { fill: image-set("https://andre.no/x.png" 1x) }
          .c { background: url(https://andre.no/x.png); cursor: url(x.cur), auto }
          .d { fill: var(--x); stroke: attr(data-x) }
          .e { fill: red } } .f { fill: blue }
        </style>
        <rect class="a" width="1" height="1" style="animation-name: snurr; fill: image-set('x.png' 1x); stroke: rgb(0, 0, 0)"/>
        <rect fill="image-set('x.png' 1x)" stroke="rgb(1,2,3)" width="1" height="1" transform="translate(1 2) rotate(3)"/>
      </svg>`,
    )
    expect(svg).toBe(
      STANDARDROT + '<style>.a{fill:green}.e{fill:red}.f{fill:blue}</style>' +
        '<rect class="a" width="1" height="1" style="stroke:rgb(0, 0, 0)"/>' +
        '<rect stroke="rgb(1,2,3)" width="1" height="1" transform="translate(1 2) rotate(3)"/></svg>',
    )
  })

  it('beholder én href per element, med href foran xlink:href som i SVG 2, og renser til det samme igjen', () => {
    const kilde = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <defs><circle id="a" r="1"/><circle id="b" r="2"/></defs>
      <use href="#a" xlink:href="#a"/><use xlink:href="#b" href="#a"/><use href="https://andre.no/x" xlink:href="#b"/>
    </svg>`
    const svg = renset(kilde)
    expect(svg).toContain('<use href="#a"/><use href="#a"/><use/>')
    expect(renset(svg)).toBe(svg)
    // Lagret, lest og lagret igjen er figuren den samme.
    const lagret = rensDokument(JSON.parse(JSON.stringify(rensDokument({ type: 'doc', content: [figur(kilde)] }))))
    expect(finnNoder(lagret, NODER.figur)[0]!.attrs).toEqual({ svg })
  })

  it('renser hver normalisering til seg selv', () => {
    const kilder = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="50%" height="50%" viewBox="0 0 4 2"><a href="#x"><rect id="x" width="1" height="1"/></a></svg>',
      '<svg width="20px" height="10"><text xml:space="preserve">  a  </text><text xml:space="x">b</text><rect width="1" height="1"/></svg>',
      '<?xml version="1.0"?><!-- k --><svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[ a > b { fill : red } ]]></style><g style=" fill : red ; ; stroke:blue "><path d="M0 0"/></g></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><text>&lt;&amp;&gt;"\'</text><rect width="1" height="1" aria-label="a &quot;b&quot;"/></svg>',
    ]
    for (const kilde of kilder) {
      const svg = renset(kilde)
      expect(renset(svg)).toBe(svg)
    }
  })

  it('avviser en dypt nestet eller svært sammensatt fil med grunnen, uten å kaste', () => {
    const dyp = `<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(50_000)}<rect/>${'</g>'.repeat(50_000)}</svg>`
    expect(rensSvg(dyp)).toEqual({ ok: false, feil: 'Figuren har for mange eller for dypt nestede deler.' })
    const mange = `<svg xmlns="http://www.w3.org/2000/svg">${'<metadata/>'.repeat(250_000)}<rect/></svg>`
    expect(rensSvg(mange)).toEqual({ ok: false, feil: 'Figuren har for mange eller for dypt nestede deler.' })
    // En lagret figur som er slik, vises ikke, men siden tegnes.
    const dokument = rensDokument({ type: 'doc', content: [figur(dyp, [{ type: 'text', text: 'Teksten står' }])] })
    expect(dokument.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'Teksten står' }] }])
    expect(() => render(<Riktekst dokument={{ type: 'doc', content: [figur(dyp)] } as Riktekstdokument} />)).not.toThrow()
  })

  it('beholder teksten, mellomrommene i den og tittelen, og er idempotent', () => {
    const utfall = rensSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20" width="100%"><title> Plasma\n konsentrasjon </title><text x="1">Tid <tspan>(h)</tspan> &amp; dose</text></svg>',
    )
    expect(utfall).toEqual({
      ok: true,
      tittel: 'Plasma konsentrasjon',
      naturlig: { bredde: 10, hoyde: 20 },
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20" viewBox="0 0 10 20"><title> Plasma\n konsentrasjon </title><text x="1">Tid <tspan>(h)</tspan> &amp; dose</text></svg>',
    })
    const svg = renset(ENKEL)
    expect(renset(svg)).toBe(svg)
  })

  it('leser filer fra Illustrator med entiteter i DOCTYPE, og håndskrevne uten navnerom', () => {
    expect(
      renset('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [ <!ENTITY ns_svg "http://www.w3.org/2000/svg"> ]><svg xmlns="&ns_svg;"><rect width="1" height="1"/></svg>'),
    ).toBe(STANDARDROT + '<rect width="1" height="1"/></svg>')
    expect(renset('﻿  <svg><circle r="1"/></svg>')).toBe(STANDARDROT + '<circle r="1"/></svg>')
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

const avsnitt = (tekst: string) => ({ type: 'paragraph', content: [{ type: 'text', text: tekst }] })
const tekst = (t: string) => [{ type: 'text', text: t }]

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
    await user.upload(
      vindu.querySelector('input[type=file]') as HTMLInputElement,
      svgfil('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><image href="https://andre.no/x.png" width="100" height="100"/></svg>', 'lenket.svg'),
    )
    await waitFor(() => expect(within(vindu).getByRole('alert').textContent).toBe('Figuren er tom etter at det som ikke er tillatt, er fjernet.'))
    expect((within(vindu).getByRole('button', { name: 'Sett inn figuren' }) as HTMLButtonElement).disabled).toBe(true)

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

  /** Editoren i feltet, som TipTap henger på det. */
  const editoren = (navn = 'Tekst') => (screen.getByRole('textbox', { name: navn }) as HTMLElement & { editor: Editor }).editor
  /** Bildetekstene og avsnittene i rekkefølge, og hvilken figur som står hvor. */
  const blokkene = (dokument: Riktekstdokument | undefined, figurer: Record<string, string>) =>
    (dokument?.content ?? []).map((n) =>
      n.type === NODER.figur ? `figur ${Object.entries(figurer).find(([, svg]) => svg === n.attrs?.svg)?.[0] ?? '?'}: ${klartekst(n)}` : klartekst(n),
    )

  it('leser ikke en fil som er for stor', async () => {
    const les = vi.spyOn(FileReader.prototype, 'readAsText')
    visEditor()
    const vindu = await (async () => {
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Sett inn figur (SVG)' }))
      return screen.getByRole('dialog', { name: 'Sett inn figur' })
    })()
    const stor = svgfil(ENKEL, 'stor.svg')
    Object.defineProperty(stor, 'size', { value: SVG_KILDE_MEST + 1 })
    await act(async () => {
      fireEvent.drop(vindu.querySelector('.figurvindu__slipp')!, { dataTransfer: { files: [stor] } })
    })
    expect(within(vindu).getByRole('alert').textContent).toBe('Fila er for stor. Største SVG-fil er 5 MB.')
    expect(les).not.toHaveBeenCalled()
    les.mockRestore()
  })

  it('setter inn og bytter figuren der vinduet ble åpnet fra, også når vinduet kommer tilbake etter «Oppdater nå»', async () => {
    const user = userEvent.setup()
    const svg = { A: renset(ENKEL), B: renset(ENKEL.replace('Kurve', 'B')), ny: renset(ENKEL.replace('Kurve', 'Ny')), byttet: renset(ENKEL.replace('Kurve', 'Byttet')) }
    let dokument = rensDokument({
      type: 'doc',
      content: [avsnitt('Første'), figur(svg.A, tekst('A')), avsnitt('Andre'), figur(svg.B, tekst('B')), avsnitt('Siste')],
    })
    let endringer = visEditor({ dokument })
    /** Appen oppdateres med vinduet åpent, og tegnes opp igjen med utkastet slik det sto. */
    const oppdater = () => {
      oppdaterOgTaVare(vi.fn())
      cleanup()
      glemBildet()
      endringer = visEditor({ dokument })
    }

    // Markøren står sist i «Andre» når vinduet åpnes.
    await screen.findByRole('button', { name: 'Sett inn figur (SVG)' })
    editoren().commands.setTextSelection(19)
    await user.click(screen.getByRole('button', { name: 'Sett inn figur (SVG)' }))
    let vindu = screen.getByRole('dialog', { name: 'Sett inn figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(ENKEL.replace('Kurve', 'Ny'), 'ny.svg'))
    await within(vindu).findByRole('img', { name: 'Ny' })

    oppdater()
    vindu = await screen.findByRole('dialog', { name: 'Sett inn figur' })
    await within(vindu).findByRole('img', { name: 'Ny' })
    // Markøren i den nye editoren står et annet sted; figuren kommer likevel der vinduet ble åpnet fra.
    expect(editoren().state.selection.from).not.toBe(19)
    await user.click(within(vindu).getByRole('button', { name: 'Sett inn figuren' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    dokument = endringer.at(-1)!
    expect(blokkene(dokument, svg)).toEqual(['Første', 'figur A: A', 'Andre', 'figur ny: ', 'figur B: B', 'Siste'])

    // Bytt den siste figuren, oppdater, og bytt.
    await user.click(screen.getAllByRole('button', { name: 'Bytt figur' })[2]!)
    vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(ENKEL.replace('Kurve', 'Byttet'), 'byttet.svg'))
    await within(vindu).findByRole('img', { name: 'Byttet' })
    oppdater()
    vindu = await screen.findByRole('dialog', { name: 'Bytt figur' })
    await user.click(await within(vindu).findByRole('button', { name: 'Bytt figuren' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(blokkene(endringer.at(-1), svg)).toEqual(['Første', 'figur A: A', 'Andre', 'figur ny: ', 'figur byttet: B', 'Siste'])
  })

  it('lukker ikke vinduet i stillhet når stedet ikke finnes lenger etter en oppdatering', async () => {
    const user = userEvent.setup()
    const dokument = rensDokument({ type: 'doc', content: [avsnitt('Første'), figur(ENKEL, tekst('A')), avsnitt('Andre')] })
    let endringer = visEditor({ dokument })
    await user.click(await screen.findByRole('button', { name: 'Bytt figur' }))
    let vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(ENKEL.replace('Kurve', 'Annen')))
    await within(vindu).findByRole('img', { name: 'Annen' })
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    // Utkastet som kommer tilbake, er et annet enn det vinduet ble åpnet i.
    endringer = visEditor({ dokument: rensDokument({ type: 'doc', content: [avsnitt('Bare tekst nå')] }) })
    vindu = await screen.findByRole('dialog', { name: 'Bytt figur' })
    await user.click(await within(vindu).findByRole('button', { name: 'Bytt figuren' }))
    expect(within(vindu).getByRole('alert').textContent).toBe('Figuren som skulle byttes, finnes ikke lenger. Lukk vinduet og velg «Bytt figur» ved figuren igjen.')
    expect(screen.getByRole('dialog', { name: 'Bytt figur' })).toBe(vindu)
    expect(finnNoder(endringer.at(-1), NODER.figur)).toHaveLength(0)
  })

  /** Åpner vinduet ved figuren eller markøren, velger `fil`, og lar appen oppdatere seg til `etterpå`. */
  async function vinduEtterOppdatering(dokument: Riktekstdokument, etterpa: Riktekstdokument, knapp: 'Bytt figur' | number, fil: string) {
    const user = userEvent.setup()
    visEditor({ dokument })
    await screen.findByRole('button', { name: 'Sett inn figur (SVG)' })
    if (typeof knapp === 'number') editoren().commands.setTextSelection(knapp)
    await user.click(typeof knapp === 'number' ? screen.getByRole('button', { name: 'Sett inn figur (SVG)' }) : screen.getAllByRole('button', { name: knapp })[0]!)
    let vindu = screen.getByRole('dialog')
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(fil))
    await within(vindu).findByRole('img', { name: 'Ny' })
    expect(oppdaterOgTaVare(vi.fn())).toBe(true)
    cleanup()
    glemBildet()
    const endringer = visEditor({ dokument: etterpa })
    vindu = await screen.findByRole('dialog')
    await user.click(await within(vindu).findByRole('button', { name: /^(Sett inn|Bytt) figuren$/ }))
    return { vindu, endringer }
  }

  it('setter ikke inn eller bytter i et annet utkast med samme lengde, som når to figurer har byttet plass', async () => {
    const [a, b] = [ENKEL.replace('Kurve', 'Aaaaa'), ENKEL.replace('Kurve', 'Bbbbb')]
    const ny = ENKEL.replace('Kurve', 'Ny')
    const for_ = rensDokument({ type: 'doc', content: [avsnitt('Første'), figur(a, tekst('A')), figur(b, tekst('B'))] })
    const byttetPlass = rensDokument({ type: 'doc', content: [avsnitt('Første'), figur(b, tekst('B')), figur(a, tekst('A'))] })
    expect(JSON.stringify(byttetPlass).length).toBe(JSON.stringify(for_).length)
    let { vindu, endringer } = await vinduEtterOppdatering(for_, byttetPlass, 'Bytt figur', ny)
    expect(within(vindu).getByRole('alert').textContent).toBe('Figuren som skulle byttes, finnes ikke lenger. Lukk vinduet og velg «Bytt figur» ved figuren igjen.')
    expect(endringer).toEqual([])
    cleanup()

    // En tekst som er endret til en annen med samme lengde.
    const tekstFor = rensDokument({ type: 'doc', content: [avsnitt('Første'), avsnitt('Andre')] })
    const tekstEtter = rensDokument({ type: 'doc', content: [avsnitt('Første'), avsnitt('Annen')] })
    ;({ vindu, endringer } = await vinduEtterOppdatering(tekstFor, tekstEtter, 8, ny))
    expect(within(vindu).getByRole('alert').textContent).toBe(
      'Stedet i teksten der figuren skulle stå, finnes ikke lenger. Lukk vinduet, sett markøren der figuren skal stå, og prøv igjen.',
    )
    expect(endringer).toEqual([])
  })

  it('krasjer ikke og endrer ingenting når utkastet som kommer tilbake, er kortere enn der figuren sto', async () => {
    const ny = ENKEL.replace('Kurve', 'Ny')
    const langt = rensDokument({ type: 'doc', content: [avsnitt('En lang tekst foran figuren. '.repeat(20)), figur(FORMER.kvadratisk, tekst('A'))] })
    const kort = rensDokument({ type: 'doc', content: [avsnitt('Kort')] })
    const { vindu, endringer } = await vinduEtterOppdatering(langt, kort, 'Bytt figur', ny)
    expect(within(vindu).getByRole('alert').textContent).toBe('Figuren som skulle byttes, finnes ikke lenger. Lukk vinduet og velg «Bytt figur» ved figuren igjen.')
    // Vinduet beholder «Auto» når figuren ikke finnes, og utkastet er det samme.
    expect((within(vindu).getByLabelText('Bredde') as HTMLSelectElement).value).toBe('auto')
    expect(endringer).toEqual([])
    expect(editoren().getJSON()).toEqual(kort)
  })

  it('tar vare på et utkast med store figurer bare én gang, og laster ikke på nytt når det ikke får plass', async () => {
    const user = userEvent.setup()
    /** En lovlig figur på omtrent `kB` kilobyte. */
    const stor = (navn: string, kB: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>${navn}</title>${'<path d="M0 0L1 1"/>'.repeat(Math.round((kB * 1000) / 21))}</svg>`
    const [a, b, ny] = [renset(stor('A', 400)), renset(stor('B', 400)), stor('Ny', 400)]
    render(
      <TekstSkjema
        tittel="Tekst"
        start={{ dokument: rensDokument({ type: 'doc', content: [figur(a, tekst('A')), figur(b, tekst('B'))] }) }}
        referanser={[]}
        onLagre={async () => undefined}
        onAvbryt={() => undefined}
      />,
    )
    await user.click((await screen.findAllByRole('button', { name: 'Bytt figur' }))[0]!)
    const vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, svgfil(ny, 'ny.svg'))
    await within(vindu).findByRole('img', { name: 'Ny' })

    // Utkastet (to figurer) og den valgte fila står én gang hver; utgangspunktet og stedet er fingeravtrykk.
    const bildet = JSON.stringify(taBilde()).length
    const enGang = JSON.stringify([a, b, ny]).length
    expect(bildet).toBeGreaterThan(enGang)
    expect(bildet).toBeLessThan(enGang * 1.05)

    // Er lagringen i fanen full, står utkastet og vinduet som før, og siden lastes ikke på nytt.
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Lagringen er full', 'QuotaExceededError')
    })
    const lastInn = vi.fn()
    try {
      expect(oppdaterOgTaVare(lastInn)).toBe(false)
    } finally {
      full.mockRestore()
    }
    expect(lastInn).not.toHaveBeenCalled()
    expect(within(screen.getByRole('dialog', { name: 'Bytt figur' })).getByRole('img', { name: 'Ny' })).toBeTruthy()
    sessionStorage.clear()
  })
})

describe('figurene utenfor fagsidene', () => {
  const kopiert = `<figure data-figur="" data-svg="${ENKEL.replace(/"/g, '&quot;')}" class="figur"><img class="figur__bilde" src="${svgAdresse(ENKEL)}" alt=""><div><figcaption class="figur__tekst">Bildetekst</figcaption></div></figure><p>Etter</p>`
  const limInn = (referanser: boolean) => {
    // jsdom har ikke utklippstavlehendelsen ProseMirror lager for innlimingen.
    globalThis.ClipboardEvent ??= class extends Event {
      clipboardData = null
    } as unknown as typeof ClipboardEvent
    const endringer: Riktekstdokument[] = []
    render(<Rikteksteditor dokument={rensDokument(null)} onEndre={(d) => endringer.push(d)} etikett="Tekst" referanser={referanser} />)
    ;(screen.getByRole('textbox', { name: 'Tekst' }) as HTMLElement & { editor: Editor }).editor.view.pasteHTML(kopiert)
    return endringer.at(-1)!
  }

  it('blir bildeteksten sin når en kopiert figur limes inn i en tekst uten figurer, og står på fagsidene', () => {
    const utenfor = limInn(false)
    expect(finnNoder(utenfor, NODER.figur)).toHaveLength(0)
    expect(klartekst(utenfor)).toContain('Bildetekst')
    cleanup()
    const fagside = limInn(true)
    expect(finnNoder(fagside, NODER.figur)[0]!.attrs).toEqual({ svg: renset(ENKEL) })
  })

  it('lagres og vises ikke i diskusjoner, idéer og oppgaver', () => {
    const medFigur = { type: 'doc', content: [figur(ENKEL, [{ type: 'text', text: 'Bildetekst' }]), { type: 'paragraph', content: [{ type: 'text', text: 'Etter' }] }] }
    expect(tekstTilLagring(medFigur as Riktekstdokument)).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Bildetekst' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Etter' }] },
      ],
    })
    expect(tekstTilLagring({ type: 'doc', content: [figur(ENKEL)] } as Riktekstdokument)).toBeNull()
    expect(finnNoder(rensInnleggstekst(medFigur), NODER.figur)).toHaveLength(0)
  })
})

describe('figurene fra agentene', () => {
  const NOKKEL = 'far_' + 'a'.repeat(64)
  /** Databasen: nøkkelen er kjent (eller ikke), og handlingen svarer `{ok: true}`. */
  const klient = (kjent = true) => {
    const rpc = vi.fn(async (funksjon: string) => ({ data: funksjon === 'kuratering_agent_kjent' ? kjent : { ok: true }, error: null }))
    return { rpc, klient: { rpc } as unknown as SupabaseClient }
  }
  const skriv = (endringer: unknown[]) =>
    new Request('https://x/api/kuratering', {
      method: 'POST',
      headers: { authorization: `Bearer ${NOKKEL}`, 'content-type': 'application/json' },
      body: JSON.stringify({ handling: 'skriv', data: { gren: 'g', forventet_revisjon: 1, endringer } }),
    })
  const sett = (svg: string) => ({ sett: 'k1', innhold: { data: { dokument: { type: 'doc', content: [figur(svg, [{ type: 'text', text: 'Bildetekst' }])] } } } })
  const handlingen = (rpc: ReturnType<typeof klient>['rpc']) => rpc.mock.calls.find(([f]) => f === 'kuratering_agent') as unknown as [string, { data: unknown }] | undefined

  it('renses før databasen ser dem, etter at nøkkelen er kontrollert', async () => {
    const k = klient()
    const svar = await behandleKuratering(skriv([sett(ENKEL.replace('<circle', '<circle onload="x()"'))]), {}, k)
    expect(svar.status).toBe(200)
    expect(k.rpc.mock.calls.map(([f]) => f)).toEqual(['kuratering_agent_kjent', 'kuratering_agent'])
    const data = handlingen(k.rpc)![1].data as { endringer: unknown[] }
    expect(finnNoder(data.endringer, NODER.figur)[0]!.attrs).toEqual({ svg: renset(ENKEL) })
    expect(data).toMatchObject({ gren: 'g', forventet_revisjon: 1 })
  })

  it('renser ingenting for en ukjent nøkkel', async () => {
    const k = klient(false)
    const svar = await behandleKuratering(skriv([sett(ENKEL)]), {}, k)
    expect(svar.status).toBe(403)
    expect(await svar.json()).toEqual({ kode: '42501', feil: 'Agentnøkkelen er ukjent eller ikke lenger gyldig.' })
    expect(k.rpc.mock.calls.map(([f]) => f)).toEqual(['kuratering_agent_kjent'])
  })

  it('avvises med grunnen når en figur ikke kan brukes, uten å sende den til databasen', async () => {
    const k = klient()
    const dyp = `<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(5_000)}<rect/>${'</g>'.repeat(5_000)}</svg>`
    const lenket = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://andre.no/x.png" width="9" height="9"/></svg>'
    const svar = await behandleKuratering(skriv([sett(ENKEL), sett('<p>ikke svg</p>'), sett(dyp), sett(lenket)]), {}, k)
    expect(svar.status).toBe(400)
    expect(await svar.json()).toEqual({
      kode: '22023',
      feil:
        'Figurene kunne ikke brukes. Figur 2: Fila er ikke en SVG-figur. Figur 3: Figuren har for mange eller for dypt nestede deler. ' +
        'Figur 4: Figuren er tom etter at det som ikke er tillatt, er fjernet.',
    })
    expect(handlingen(k.rpc)).toBeUndefined()
  })

  it('avviser data som er for dypt nestet, uten å kaste', async () => {
    let dyp: unknown = figur(ENKEL)
    for (let i = 0; i < 300; i++) dyp = [dyp]
    expect(rensFigurer({ endringer: dyp }).feil).toEqual(['Dataene er for dypt nestet.'])
  })

  it('lar data uten figurer være urørt, og spør ikke databasen om nøkkelen', async () => {
    const data = { gren: 'g', endringer: [{ ny: 'x', data: { type: 'doc', content: [{ type: 'paragraph' }] } }] }
    expect(rensFigurer(data)).toEqual({ verdi: data, feil: [] })
    const k = klient()
    expect((await behandleKuratering(skriv([{ sett: 'k1', innhold: {} }]), {}, k)).status).toBe(200)
    expect(k.rpc.mock.calls.map(([f]) => f)).toEqual(['kuratering_agent'])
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
    expect(forste.verdi).toMatch(/^Figur 1: Kurve \(1 kB, [0-9a-f]{8}, bredde Auto\)$/)
    expect(figurfelt(ENKEL.replace('r="4"', 'r="3"'))!.verdi).not.toBe(forste.verdi)
  })

  it('viser bredden, så en ny bredde synes', () => {
    const medBredde = innholdsfelter('innholdselement', {
      ...kort(ENKEL),
      data: { dokument: { type: 'doc', content: [{ ...figur(ENKEL), attrs: { svg: ENKEL, bredde: 50 } }] } },
    } as unknown as Innholdselementinnhold).find((f) => f.nokkel === 'figurer')!
    expect(medBredde.verdi).toMatch(/^Figur 1: Kurve \(1 kB, [0-9a-f]{8}, bredde 50 %\)$/)
    expect(medBredde.verdi.replace(' 50 %', ' Auto')).toBe(figurfelt(ENKEL)!.verdi)
  })
})

/* --- Størrelsen ------------------------------------------------------------ */

/** En figur med `bredde` på figurnoden. */
const medBredde = (svg: string, bredde: unknown, bildetekst?: unknown[]) => ({ ...figur(svg, bildetekst), attrs: { svg, bredde } })
/** Figurer med svært ulik form: svært høy, svært bred, liten og kvadratisk. */
const FORMER = {
  hoy: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 1000"><title>Høy</title><rect width="40" height="1000"/></svg>',
  bred: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3000 20"><title>Bred</title><rect width="3000" height="20"/></svg>',
  liten: '<svg xmlns="http://www.w3.org/2000/svg" width="16px" height="16px"><title>Liten</title><circle cx="8" cy="8" r="6"/></svg>',
  kvadratisk: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><title>Kvadratisk</title><rect width="200" height="200"/></svg>',
}

describe('størrelsen på figurene', () => {
  it('lagrer bredden som et helt tall fra 10 til 100 på figurnoden, og ellers ingen bredde («Auto»)', () => {
    const attrs = (bredde: unknown) => rensDokument({ type: 'doc', content: [medBredde(ENKEL, bredde)] }).content![0]!.attrs
    for (const [inn, ut] of [[50, 50], ['60%', 60], ['75 %', 75], [33.4, 33], [10, 10], [100, 100]] as const) {
      expect(attrs(inn), String(inn)).toEqual({ svg: renset(ENKEL), bredde: ut })
    }
    for (const inn of [undefined, null, 'auto', ' AUTO ', 9, 101, 0, -5, 'stor', '50px', true, Number.NaN, [50], {}]) {
      expect(attrs(inn), String(inn)).toEqual({ svg: renset(ENKEL) })
    }
    // SVG-en er den samme med og uten bredde, og rensingen gir det samme igjen.
    const dokument = rensDokument({ type: 'doc', content: [medBredde(ENKEL, 40, tekst('Bildetekst'))] })
    expect(rensDokument(dokument)).toEqual(dokument)
    expect(finnNoder(dokument, NODER.figur)[0]!.attrs!.svg).toBe(renset(ENKEL))
  })

  it('kjenner den naturlige størrelsen fra width og height, enhetene og viewBox', () => {
    const naturlig = (rot: string) => {
      const utfall = rensSvg(`<svg xmlns="http://www.w3.org/2000/svg" ${rot}><rect width="1" height="1"/></svg>`)
      if (!utfall.ok) throw new Error(utfall.feil)
      return utfall.naturlig
    }
    expect(naturlig('width="200" height="100"')).toEqual({ bredde: 200, hoyde: 100 })
    expect(naturlig('viewBox="0 0 40 1000"')).toEqual({ bredde: 40, hoyde: 1000 })
    expect(naturlig('viewBox="0 0 3000 20"')).toEqual({ bredde: 3000, hoyde: 20 })
    expect(naturlig('width="16px" height="16px"')).toEqual({ bredde: 16, hoyde: 16 })
    expect(naturlig('width="10mm" height="5mm"')).toEqual({ bredde: 37.7953, hoyde: 18.8976 })
    expect(naturlig('width="300" viewBox="0 0 2 1"')).toEqual({ bredde: 300, hoyde: 150 })
    expect(naturlig('width="100%" viewBox="0 0 50 50"')).toEqual({ bredde: 50, hoyde: 50 })
    expect(naturlig('')).toEqual({ bredde: 300, hoyde: 150 })
  })

  it('skriver den samme størrelsen inn i fila, også for uvanlige filer, så nettleseren tegner figuren så stor som visningene regner med', () => {
    const rens = (rot: string, innhold = '<rect width="1" height="1"/>') => rensSvg(`<svg xmlns="http://www.w3.org/2000/svg" ${rot}>${innhold}</svg>`)
    const roten = (rot: string, innhold?: string) => {
      const utfall = rens(rot, innhold)
      if (!utfall.ok) throw new Error(utfall.feil)
      expect(renset(utfall.svg), 'renses til seg selv').toBe(utfall.svg)
      return [/^<svg[^>]*>/.exec(utfall.svg)![0], utfall.naturlig] as const
    }
    const rot = (b: string, h: string, vb: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${b}" height="${h}" viewBox="${vb}">`
    // `auto` og prosent gir ingen størrelse; viewBox gir den, ikke 300 × 150.
    expect(roten('width="auto" height="auto" viewBox="0 0 100 1000"')).toEqual([rot('100', '1000', '0 0 100 1000'), { bredde: 100, hoyde: 1000 }])
    expect(roten('width="50%" height="auto" viewBox="0,0,30,10"')).toEqual([rot('30', '10', '0 0 30 10'), { bredde: 30, hoyde: 10 }])
    // Det som mangler, regnes ut av forholdet i viewBox, ellers som nettleseren gjør: 300 bred eller 150 høy.
    expect(roten('height="20" viewBox="0 0 2 1"')).toEqual([rot('40', '20', '0 0 2 1'), { bredde: 40, hoyde: 20 }])
    expect(roten('width="80"')).toEqual([rot('80', '150', '0 0 80 150'), { bredde: 80, hoyde: 150 }])
    expect(roten('height="0" width="0"')).toEqual([STANDARDROT, { bredde: 300, hoyde: 150 }])
    // En viewBox som ikke kan brukes, byttes mot en som viser tegningen slik den er.
    expect(roten('width="10" height="10" viewBox="0 0 -5 10"')).toEqual([rot('10', '10', '0 0 10 10'), { bredde: 10, hoyde: 10 }])
    // Tallene i en gyldig viewBox står urørt, så et forskjøvet koordinatsystem med liten utstrekning ikke flyttes.
    expect(roten('width="100" height="100" viewBox="1000001 0 1 1"', '<rect x="1000001" y="0" width="1" height="1"/>')).toEqual([
      rot('100', '100', '1000001 0 1 1'),
      { bredde: 100, hoyde: 100 },
    ])
    expect(roten('width="100" height="200" viewBox=" 1000001.123456789,-0.5, 1e-3  2E-3 "')[0]).toBe(rot('100', '200', '1000001.123456789 -0.5 1e-3 2E-3'))
    // Tall som SVG ikke leser (som heksadesimaler), gir ingen viewBox, som i nettleseren.
    expect(roten('width="10" height="10" viewBox="0x0 0 5 5"')[0]).toBe(rot('10', '10', '0 0 10 10'))
    // Små positive mål blir aldri 0, og enhetene regnes om til piksler.
    expect(roten('width="0.05" height="0.02"')).toEqual([rot('0.05', '0.02', '0 0 0.05 0.02'), { bredde: 0.05, hoyde: 0.02 }])
    expect(roten('width="0.001in" height="1e-1cm"')).toEqual([rot('0.096', '3.77953', '0 0 0.096 3.77953'), { bredde: 0.096, hoyde: 3.77953 }])
    // CSS kan ikke gi roten en annen størrelse enn den i fila: rotens egen stil mister den,
    // og setter et stilark størrelse, låses roten med !important.
    expect(roten('width="10" height="20" style="width:500px;fill:red;height:5px"')[0]).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20" viewBox="0 0 10 20" style="fill:red">',
    )
    expect(roten('width="10" height="20" style="width:500px"', '<style>svg{width:1px;height:1px;fill:blue}</style><rect width="1" height="1"/>')[0]).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20" viewBox="0 0 10 20" style="width:10px !important;height:20px !important">',
    )
    // Geometrien i CSS for resten av figuren står, i stilark og i stil.
    const stolper = rensSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><style>.bar{width:20px;height:70px;fill:red}</style><rect class="bar" x="10" y="10"/><rect x="50" y="10" style="width:20px;height:70px;fill:blue"/></svg>',
    )
    expect(stolper).toMatchObject({
      ok: true,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" style="width:100px !important;height:100px !important"><style>.bar{width:20px;height:70px;fill:red}</style><rect class="bar" x="10" y="10"/><rect x="50" y="10" style="width:20px;height:70px;fill:blue"/></svg>',
    })
    expect(renset(renset(stolper.ok ? stolper.svg : ''))).toBe(stolper.ok && stolper.svg)
    // Det som er for lite til å sees eller for stort til å tegnes, avvises med grunnen.
    const feil = 'Figuren har en størrelse som ikke kan vises. Bredden og høyden må være fra 0,01 til 100\u00a0000 piksler.'
    for (const mal of ['width="0.001" height="10"', 'width="10" height="200000"', 'viewBox="0 0 1 1e-9"', 'width="1e-300" height="1"']) {
      expect(rens(mal), mal).toEqual({ ok: false, feil })
    }
  })

  it('viser høye, brede, små og kvadratiske figurer i sin egen størrelse eller den valgte bredden, med forholdet bevart', () => {
    const { container } = render(
      <Riktekst
        dokument={rensDokument({
          type: 'doc',
          content: [figur(FORMER.hoy), figur(FORMER.bred), figur(FORMER.liten), figur(FORMER.kvadratisk), medBredde(FORMER.kvadratisk, 50), medBredde(FORMER.hoy, 100)],
        })}
      />,
    )
    const stil = [...container.querySelectorAll<HTMLElement>('.figur__flate')].map((f) => [
      f.style.getPropertyValue('--figur-onsket'),
      Number(f.style.getPropertyValue('--figur-forhold')),
    ])
    expect(stil).toEqual([
      ['calc(40px + 2 * var(--figur-luft))', 0.04],
      ['calc(3000px + 2 * var(--figur-luft))', 150],
      ['calc(16px + 2 * var(--figur-luft))', 1],
      ['calc(200px + 2 * var(--figur-luft))', 1],
      ['50%', 1],
      ['100%', 0.04],
    ])
  })

  /** Editoren med dokumentet, og endringene den sender. */
  const visEditor = (dokument: Riktekstdokument) => {
    const endringer: Riktekstdokument[] = []
    render(<Rikteksteditor dokument={dokument} onEndre={(d) => endringer.push(d)} etikett="Tekst" referanser />)
    return endringer
  }
  const fil = (svg: string) => new File([svg], 'figur.svg', { type: 'image/svg+xml' })

  it('endrer bredden ved figuren i editoren, og viser den med en gang', async () => {
    const user = userEvent.setup()
    const endringer = visEditor(rensDokument({ type: 'doc', content: [figur(FORMER.kvadratisk, tekst('Står'))] }))
    const valg = (await screen.findByLabelText('Bredde')) as HTMLSelectElement
    expect(valg.value).toBe('auto')
    expect([...valg.options].map((o) => o.text)).toEqual(['Auto', '10 %', '20 %', '30 %', '40 %', '50 %', '60 %', '70 %', '80 %', '90 %', '100 %'])

    await user.selectOptions(valg, '50')
    expect(finnNoder(endringer.at(-1), NODER.figur)[0]!.attrs).toEqual({ svg: renset(FORMER.kvadratisk), bredde: 50 })
    expect(document.querySelector<HTMLElement>('.figur__flate')!.style.getPropertyValue('--figur-onsket')).toBe('50%')
    expect(klartekst(endringer.at(-1)!)).toBe('Står')

    await user.selectOptions(screen.getByLabelText('Bredde'), 'auto')
    expect(finnNoder(endringer.at(-1), NODER.figur)[0]!.attrs).toEqual({ svg: renset(FORMER.kvadratisk) })
  })

  it('viser en bredde fra en agent som ikke står i lista, som et valg', async () => {
    visEditor(rensDokument({ type: 'doc', content: [medBredde(ENKEL, 35)] }))
    const valg = (await screen.findByLabelText('Bredde')) as HTMLSelectElement
    expect(valg.value).toBe('35')
    expect([...valg.options].map((o) => o.value)).toContain('35')
  })

  it('velges når figuren settes inn, og beholdes når SVG-en byttes', async () => {
    const user = userEvent.setup()
    let endringer = visEditor(rensDokument({ type: 'doc', content: [avsnitt('Før')] }))
    await user.click(await screen.findByRole('button', { name: 'Sett inn figur (SVG)' }))
    let vindu = screen.getByRole('dialog', { name: 'Sett inn figur' })
    expect((within(vindu).getByLabelText('Bredde') as HTMLSelectElement).value).toBe('auto')
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, fil(FORMER.bred))
    await within(vindu).findByRole('img', { name: 'Bred' })
    await user.selectOptions(within(vindu).getByLabelText('Bredde'), '30')
    await user.click(within(vindu).getByRole('button', { name: 'Sett inn figuren' }))
    expect(finnNoder(endringer.at(-1), NODER.figur)[0]!.attrs).toEqual({ svg: renset(FORMER.bred), bredde: 30 })
    cleanup()

    // Byttes SVG-en, står bredden figuren hadde, i vinduet og etterpå.
    endringer = visEditor(rensDokument({ type: 'doc', content: [medBredde(FORMER.kvadratisk, 70, tekst('Bildetekst'))] }))
    await user.click(await screen.findByRole('button', { name: 'Bytt figur' }))
    vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    expect((within(vindu).getByLabelText('Bredde') as HTMLSelectElement).value).toBe('70')
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, fil(FORMER.hoy))
    await within(vindu).findByRole('img', { name: 'Høy' })
    await user.click(within(vindu).getByRole('button', { name: 'Bytt figuren' }))
    let byttet = finnNoder(endringer.at(-1), NODER.figur)[0]!
    expect(byttet.attrs).toEqual({ svg: renset(FORMER.hoy), bredde: 70 })
    expect(klartekst(byttet)).toBe('Bildetekst')

    // Bredden kan også endres i vinduet når figuren byttes.
    await user.click(screen.getByRole('button', { name: 'Bytt figur' }))
    vindu = screen.getByRole('dialog', { name: 'Bytt figur' })
    await user.upload(vindu.querySelector('input[type=file]') as HTMLInputElement, fil(FORMER.liten))
    await within(vindu).findByRole('img', { name: 'Liten' })
    await user.selectOptions(within(vindu).getByLabelText('Bredde'), 'auto')
    await user.click(within(vindu).getByRole('button', { name: 'Bytt figuren' }))
    byttet = finnNoder(endringer.at(-1), NODER.figur)[0]!
    expect(byttet.attrs).toEqual({ svg: renset(FORMER.liten) })
  })

  it('følger med når kortet lagres og åpnes igjen', async () => {
    const user = userEvent.setup()
    const lagret: Riktekstdokument[] = []
    const vis = (dokument: Riktekstdokument) =>
      render(
        <TekstSkjema
          tittel="Tekst"
          start={{ dokument }}
          referanser={[]}
          onLagre={async ({ data }) => void lagret.push(data.dokument)}
          onAvbryt={() => undefined}
        />,
      )
    vis(rensDokument({ type: 'doc', content: [medBredde(FORMER.kvadratisk, 40)] }))
    await user.selectOptions(await screen.findByLabelText('Bredde'), '80')
    await user.click(screen.getByRole('button', { name: 'Lagre utkast' }))
    await waitFor(() => expect(lagret).toHaveLength(1))
    expect(finnNoder(lagret[0], NODER.figur)[0]!.attrs).toEqual({ svg: renset(FORMER.kvadratisk), bredde: 80 })
    cleanup()

    vis(rensDokument(lagret[0]))
    expect(((await screen.findByLabelText('Bredde')) as HTMLSelectElement).value).toBe('80')
    expect(document.querySelector<HTMLElement>('.figur__flate')!.style.getPropertyValue('--figur-onsket')).toBe('80%')
  })

  it('kan settes av agentene, også som tekst, og avvises med grunnen når den ikke kan brukes', () => {
    const data = (bredde: unknown) => ({ endringer: [{ innhold: { data: { dokument: { type: 'doc', content: [medBredde(ENKEL, bredde)] } } } }] })
    const attrs = (v: unknown) => finnNoder(v, NODER.figur)[0]!.attrs
    expect(attrs(rensFigurer(data(60)).verdi)).toEqual({ svg: renset(ENKEL), bredde: 60 })
    expect(attrs(rensFigurer(data('45%')).verdi)).toEqual({ svg: renset(ENKEL), bredde: 45 })
    expect(attrs(rensFigurer(data('auto')).verdi)).toEqual({ svg: renset(ENKEL) })
    expect(attrs(rensFigurer(data(null)).verdi)).toEqual({ svg: renset(ENKEL) })
    expect(rensFigurer(data(150)).feil).toEqual(['Figur 1: Bredden må være et tall fra 10 til 100 (prosent av bredden i kortet), eller «auto».'])
    expect(rensFigurer({ endringer: [{ ...medBredde('<p/>', 'bred') }] }).feil).toEqual([
      'Figur 1: Fila er ikke en SVG-figur. Bredden må være et tall fra 10 til 100 (prosent av bredden i kortet), eller «auto».',
    ])
  })
})

/* --- Den forstørrede visningen --------------------------------------------- */

describe('figuren i full størrelse', () => {
  /** Flaten i laget er 800 × 600 piksler. */
  const flaten = () => {
    const bredde = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('figurforstorrelse__flate') ? 800 : 0
    })
    const hoyde = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('figurforstorrelse__flate') ? 600 : 0
    })
    return () => {
      bredde.mockRestore()
      hoyde.mockRestore()
    }
  }
  const vis = (svg: string, bildetekst?: unknown[]) =>
    render(<Riktekst dokument={rensDokument({ type: 'doc', content: [avsnitt('Før'), figur(svg, bildetekst)] })} />)
  const bildet = (vindu: HTMLElement) => vindu.querySelector<HTMLImageElement>('.figurforstorrelse__bilde')!
  const storrelse = (vindu: HTMLElement) => [bildet(vindu).style.width, bildet(vindu).style.height]

  it('åpnes med et trykk på figuren, med hele figuren, bildeteksten og knappene for å forstørre', async () => {
    const tilbake = flaten()
    try {
      const user = userEvent.setup()
      vis(FORMER.kvadratisk, [{ type: 'text', text: 'Syntetisk ', marks: [{ type: 'italic' }] }, { type: 'text', text: 'bildetekst' }])
      await user.click(screen.getByRole('button', { name: /Vis figuren større/ }))
      const vindu = screen.getByRole('dialog', { name: 'Kvadratisk' })
      // Hele figuren: den kvadratiske fyller høyden på 600, med 16 piksler luft rundt.
      expect(storrelse(vindu)).toEqual(['568px', '568px'])
      expect(within(vindu).getByRole('img', { name: 'Kvadratisk' })).toBe(bildet(vindu))
      expect(vindu.querySelector('.figurforstorrelse__tekst')!.innerHTML).toBe('<p><em>Syntetisk </em>bildetekst</p>')
      expect((within(vindu).getByRole('button', { name: 'Forminsk' }) as HTMLButtonElement).disabled).toBe(true)
      expect((within(vindu).getByRole('button', { name: 'Hele figuren' }) as HTMLButtonElement).disabled).toBe(true)

      await user.click(within(vindu).getByRole('button', { name: 'Forstørr' }))
      expect(storrelse(vindu)).toEqual(['852px', '852px'])
      expect((within(vindu).getByRole('button', { name: 'Hele figuren' }) as HTMLButtonElement).disabled).toBe(false)
      await user.click(within(vindu).getByRole('button', { name: 'Hele figuren' }))
      expect(storrelse(vindu)).toEqual(['568px', '568px'])

      await user.click(within(vindu).getByRole('button', { name: 'Lukk figuren' }))
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      tilbake()
    }
  })

  it('viser høye og brede figurer hele, og forstørrer med tastene, Ctrl og hjulet, og dobbeltklikk, men ikke over grensen', async () => {
    const tilbake = flaten()
    try {
      const user = userEvent.setup()
      vis(FORMER.hoy)
      await user.click(screen.getByRole('button', { name: /Vis figuren større/ }))
      let vindu = screen.getByRole('dialog', { name: 'Høy' })
      expect(storrelse(vindu)).toEqual(['22.72px', '568px'])
      cleanup()

      vis(FORMER.bred)
      await user.click(screen.getByRole('button', { name: /Vis figuren større/ }))
      vindu = screen.getByRole('dialog', { name: 'Bred' })
      expect(storrelse(vindu)).toEqual(['768px', `${768 / 150}px`])
      const flate = vindu.querySelector<HTMLElement>('.figurforstorrelse__flate')!
      expect(document.activeElement).toBe(flate)

      fireEvent.keyDown(flate, { key: '+' })
      expect(storrelse(vindu)[0]).toBe('1152px')
      fireEvent.keyDown(flate, { key: '0' })
      expect(storrelse(vindu)[0]).toBe('768px')
      // Hjulet alene ruller; med Ctrl forstørrer det.
      fireEvent.wheel(flate, { deltaY: -100 })
      expect(storrelse(vindu)[0]).toBe('768px')
      fireEvent.wheel(flate, { deltaY: -100, ctrlKey: true })
      expect(parseFloat(storrelse(vindu)[0]!)).toBeCloseTo(768 * Math.exp(0.2))
      fireEvent.doubleClick(flate)
      expect(storrelse(vindu)[0]).toBe('768px')
      fireEvent.doubleClick(flate)
      expect(storrelse(vindu)[0]).toBe('1920px')
      for (let i = 0; i < 20; i++) fireEvent.keyDown(flate, { key: '+' })
      expect(storrelse(vindu)[0]).toBe('7680px')
      expect((within(vindu).getByRole('button', { name: 'Forstørr' }) as HTMLButtonElement).disabled).toBe(true)
      for (let i = 0; i < 20; i++) fireEvent.keyDown(flate, { key: '-' })
      expect(storrelse(vindu)[0]).toBe('768px')
    } finally {
      tilbake()
    }
  })

  it('viser hele figuren også når den er ti tusen ganger høyere enn bred, og forstørrer den uten å regne feil', async () => {
    const tilbake = flaten()
    try {
      const user = userEvent.setup()
      vis('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 10000"><title>Strek</title><rect width="1" height="10000"/></svg>')
      await user.click(screen.getByRole('button', { name: /Vis figuren større/ }))
      const vindu = screen.getByRole('dialog', { name: 'Strek' })
      expect(storrelse(vindu)).toEqual([`${568 / 10000}px`, '568px'])
      const flate = vindu.querySelector<HTMLElement>('.figurforstorrelse__flate')!
      fireEvent.keyDown(flate, { key: '+' })
      expect(storrelse(vindu)).toEqual([`${(568 * 1.5) / 10000}px`, '852px'])
      expect([flate.scrollLeft, flate.scrollTop].every(Number.isFinite)).toBe(true)
      fireEvent.doubleClick(flate)
      expect(storrelse(vindu)[1]).toBe('568px')
    } finally {
      tilbake()
    }
  })

  it('åpner bare den figuren som ble trykket på, også når to like figurer har hver sin bildetekst, og etter «Oppdater nå»', async () => {
    const user = userEvent.setup()
    const vis2 = () =>
      render(<Riktekst dokument={rensDokument({ type: 'doc', content: [figur(FORMER.kvadratisk, tekst('Første')), avsnitt('Mellom'), figur(FORMER.kvadratisk, tekst('Andre'))] })} />)
    const apnet = async () => {
      const vinduer = await screen.findAllByRole('dialog')
      expect(vinduer).toHaveLength(1)
      return vinduer[0]!.querySelector('.figurforstorrelse__tekst')!.textContent
    }
    const oppdater = () => {
      expect(oppdaterOgTaVare(vi.fn())).toBe(true)
      cleanup()
      glemBildet()
      vis2()
    }
    for (const [i, bildetekst] of [[1, 'Andre'], [0, 'Første']] as const) {
      vis2()
      await user.click(screen.getAllByRole('button', { name: /Vis figuren større/ })[i]!)
      expect(await apnet()).toBe(bildetekst)
      oppdater()
      expect(await apnet()).toBe(bildetekst)
      await user.click(screen.getByRole('button', { name: 'Lukk figuren' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      cleanup()
    }
  })

  it('står åpen igjen etter «Oppdater nå»', async () => {
    const user = userEvent.setup()
    vis(FORMER.kvadratisk)
    await user.click(screen.getByRole('button', { name: /Vis figuren større/ }))
    expect(oppdaterOgTaVare(vi.fn())).toBe(true)
    cleanup()
    glemBildet()
    vis(FORMER.kvadratisk)
    expect(await screen.findByRole('dialog', { name: 'Kvadratisk' })).toBeTruthy()
  })
})
