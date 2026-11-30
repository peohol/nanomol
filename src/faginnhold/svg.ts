/**
 * Figurene på fagsidene: SVG renset etter en tillatt-liste.
 *
 * En SVG-fil er et XML-dokument som kan inneholde skript, hendelser,
 * HTML (`foreignObject`), animasjoner som bytter lenker, og adresser til
 * eksterne ressurser. Det som lagres og vises, er bare det tegningen trenger:
 * elementene og attributtene i listene under, i SVG-navnerommet, med lenker
 * bare innad i figuren (`#id`) og innebygde punktbilder (`data:image/png` og
 * liknende). Alt annet fjernes med innholdet sitt; kommentarer, metadata,
 * prosesseringsinstruksjoner og navnerommene fra tegneprogrammene også.
 *
 * Figuren renses når den velges i editoren, når agentene skriver den
 * (`src/kuratering/endepunkt.ts`), og hver gang en riktekst leses
 * (`rensDokument`). I tillegg vises den alltid som `<img>`, der nettleseren
 * verken kjører skript eller henter noe utenfra, så selv en figur som skulle
 * slippe forbi rensingen, ikke kan gjøre noe.
 *
 * Parseren er `saxes`, som også leser FEST, og som virker likt i nettleseren
 * og på serveren. Rensingen er idempotent: renset SVG renses til seg selv.
 * Modulen importerer bare `saxes`, så serverendepunktene kan bruke den direkte.
 */
import { SaxesParser, type SaxesTagNS } from 'saxes'

/** Navnet på figurnoden i rikteksten (`NODER.figur`); står her så serveren kan bruke den uten resten av rikteksten. */
export const FIGURNODE = 'figur'

export const SVG_NAVNEROM = 'http://www.w3.org/2000/svg'
const XLINK_NAVNEROM = 'http://www.w3.org/1999/xlink'
const XML_NAVNEROM = 'http://www.w3.org/XML/1998/namespace'

/** Største figur som lagres, i tegn etter rensingen (omtrent byte). */
export const SVG_MEST = 500_000

/** Største fil som i det hele tatt leses; tegneprogrammene legger ofte mye som renses bort. */
export const SVG_KILDE_MEST = 5_000_000

/** Filtypen og MIME-typen editoren tar imot. */
export const SVG_FILTYPER = '.svg,image/svg+xml'

const ELEMENTER = new Set([
  // Struktur
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'style', 'switch',
  // Former
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  // Tekst
  'text', 'tspan', 'textPath',
  // Fyll, maling og utsnitt
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'marker',
  // Innebygde punktbilder (bare data:-adresser, se `erTrygHref`)
  'image',
  // Filtre
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix',
  'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA',
  'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feMerge', 'feMergeNode', 'feMorphology',
  'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
])

/** En lenke (`<a>`) er ingenting verdt i et bilde; den blir en gruppe, så innholdet står. */
const SOM_GRUPPE = new Set(['a'])

/** Elementene der mellomrom i teksten betyr noe. */
const TEKSTELEMENTER = new Set(['text', 'tspan', 'textPath', 'title', 'desc', 'style'])

const ATTRIBUTTER = new Set([
  // Felles
  'id', 'class', 'style', 'transform', 'transform-origin', 'lang', 'role', 'aria-label', 'aria-hidden',
  // Geometri
  'viewBox', 'preserveAspectRatio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy',
  'r', 'rx', 'ry', 'fx', 'fy', 'fr', 'd', 'points', 'pathLength',
  // Presentasjon
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color',
  'display', 'visibility', 'clip-path', 'clip-rule', 'mask', 'filter', 'marker-start', 'marker-mid',
  'marker-end', 'paint-order', 'vector-effect', 'shape-rendering', 'text-rendering', 'image-rendering',
  'color-interpolation', 'color-interpolation-filters', 'stop-color', 'stop-opacity', 'flood-color',
  'flood-opacity', 'lighting-color', 'overflow', 'mix-blend-mode', 'isolation',
  // Skrift og tekst
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-stretch',
  'font-size-adjust', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift',
  'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode', 'direction', 'unicode-bidi',
  'white-space', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust', 'startOffset', 'method', 'spacing', 'side',
  // Gradienter, mønstre, utsnitt og markører
  'href', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'patternUnits',
  'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'markerUnits', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient',
  // Filtre
  'filterUnits', 'primitiveUnits', 'in', 'in2', 'result', 'stdDeviation', 'edgeMode', 'mode', 'type',
  'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'order', 'kernelMatrix', 'divisor', 'bias', 'targetX',
  'targetY', 'preserveAlpha', 'surfaceScale', 'diffuseConstant', 'specularConstant', 'specularExponent',
  'kernelUnitLength', 'scale', 'xChannelSelector', 'yChannelSelector', 'baseFrequency', 'numOctaves',
  'seed', 'stitchTiles', 'radius', 'azimuth', 'elevation', 'z', 'pointsAtX', 'pointsAtY', 'pointsAtZ',
  'limitingConeAngle', 'tableValues', 'slope', 'intercept', 'amplitude', 'exponent',
])

/** Innad i figuren, eller et innebygd punktbilde. Aldri en adresse utenfor. */
const TRYGG_HREF = /^(#[\w.:-]+|data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+)$/

/** CSS og attributtverdier: `url(...)` bare til noe i figuren, og ingenting som kan hente eller kjøre noe. */
const FARLIG_VERDI = /@import|expression\s*\(|javascript:|vbscript:|\\|<\/?\s*style|-moz-binding|behavior\s*:/i
const URL = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi

function erTrygVerdi(verdi: string): boolean {
  if (FARLIG_VERDI.test(verdi)) return false
  for (const [, , adresse] of verdi.matchAll(URL)) if (!/^#[\w.:-]+$/.test(adresse!.trim())) return false
  // Et `url(` som ikke ble lest som en hel url(...) over, kan skjule noe.
  return (verdi.match(/url\s*\(/gi)?.length ?? 0) === [...verdi.matchAll(URL)].length
}

/** Hvor mye tekst entitetene i en fil til sammen kan bli til; mer avvises før parseren utvider dem. */
const ENTITETER_MEST = 100_000

/**
 * Enkle entiteter fra en DOCTYPE, som Illustrator lager dem
 * (`<!ENTITY ns_svg "http://…">`): korte verdier uten andre entiteter i. Blir
 * de til mer tekst enn {@link ENTITETER_MEST} der de brukes, er fila et
 * forsøk på å fylle minnet, og `null` avviser den.
 */
function entiteter(kilde: string): Record<string, string> | null {
  const doctype = /<!DOCTYPE[^[>]*\[([\s\S]*?)\]\s*>/i.exec(kilde)?.[1] ?? ''
  const ut: Record<string, string> = {}
  let utvidet = 0
  for (const [, navn, verdi] of [...doctype.matchAll(/<!ENTITY\s+([A-Za-z_][\w.-]*)\s+"([^"&<%]{0,200})"\s*>/g)].slice(0, 100)) {
    ut[navn!] = verdi!
    utvidet += kilde.split(`&${navn};`).length * verdi!.length
    if (utvidet > ENTITETER_MEST) return null
  }
  return ut
}

const tegn: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escape = (tekst: string) => tekst.replace(/[&<>"]/g, (t) => tegn[t]!)

interface Element {
  navn: string
  attrs: [string, string][]
  barn: (Element | string)[]
}

export type Svgutfall =
  | { ok: true; svg: string; /** Teksten i `<title>` øverst i figuren, til skjermlesere. */ tittel: string | null }
  | { ok: false; feil: string }

const FEIL = {
  mangler: 'Figuren mangler SVG.',
  forStorKilde: `Fila er for stor. Største SVG-fil er ${Math.round(SVG_KILDE_MEST / 1_000_000)} MB.`,
  ugyldig: 'Fila kunne ikke leses som SVG.',
  ikkeSvg: 'Fila er ikke en SVG-figur.',
  tom: 'Figuren er tom etter at det som ikke er tillatt, er fjernet.',
} as const

function forStor(tegn: number): string {
  return `Figuren er for stor (${Math.ceil(tegn / 1000)} kB). Største figur er ${SVG_MEST / 1000} kB.`
}

/** Et attributt slik det lagres, eller `null` når det fjernes. */
function rensAttributt(element: string, a: { uri: string; local: string; prefix: string; value: string }): [string, string] | null {
  const verdi = a.value
  if (a.prefix === 'xmlns' || (a.prefix === '' && a.local === 'xmlns')) return null
  if (a.uri === XML_NAVNEROM) return a.local === 'space' ? ['xml:space', verdi === 'preserve' ? 'preserve' : 'default'] : null
  const href = (a.uri === XLINK_NAVNEROM || a.uri === '') && a.local === 'href'
  if (href) return TRYGG_HREF.test(verdi.trim()) && (element !== 'image' || verdi.trim().startsWith('data:')) ? ['href', verdi.trim()] : null
  if (a.uri !== '' || !ATTRIBUTTER.has(a.local)) return null
  return erTrygVerdi(verdi) ? [a.local, verdi] : null
}

function lesElementer(kilde: string): Element | null {
  const egne = entiteter(kilde)
  if (!egne) return null
  const parser = new SaxesParser({ xmlns: true, position: false })
  Object.assign(parser.ENTITIES, egne)
  const stabel: (Element | null)[] = []
  let rot: Element | null = null
  let feil = false

  parser.on('error', () => {
    feil = true
  })
  parser.on('opentag', (tag: SaxesTagNS) => {
    const forelder = stabel.at(-1)
    // Inni noe som er fjernet, fjernes alt.
    if (stabel.length > 0 && forelder === null) return void stabel.push(null)
    const lokalt = SOM_GRUPPE.has(tag.local) ? 'g' : tag.local
    // En håndskrevet fil uten navnerom regnes som SVG.
    if ((tag.uri !== SVG_NAVNEROM && tag.uri !== '') || !ELEMENTER.has(lokalt) || (stabel.length === 0 && lokalt !== 'svg')) {
      if (stabel.length === 0) feil = true
      return void stabel.push(null)
    }
    const attrs = Object.values(tag.attributes).flatMap((a) => {
      const renset = rensAttributt(lokalt, a)
      return renset ? [renset] : []
    })
    const element: Element = { navn: lokalt, attrs, barn: [] }
    if (forelder) forelder.barn.push(element)
    else rot = element
    stabel.push(element)
  })
  parser.on('closetag', () => {
    stabel.pop()
  })
  const tekst = (t: string) => {
    const forelder = stabel.at(-1)
    if (forelder) forelder.barn.push(t)
  }
  parser.on('text', tekst)
  parser.on('cdata', tekst)

  try {
    parser.write(kilde).close()
  } catch {
    return null
  }
  return feil ? null : rot
}

/** Rotelementet får navnerommet og en `viewBox`, så figuren kan skaleres. */
function rensRot(rot: Element): void {
  const attr = new Map(rot.attrs)
  const tall = (v: string | undefined) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? parseFloat(v) : null)
  const bredde = tall(attr.get('width'))
  const hoyde = tall(attr.get('height'))
  if (!attr.has('viewBox') && bredde && hoyde) attr.set('viewBox', `0 0 ${bredde} ${hoyde}`)
  // En bredde i prosent gir ingen naturlig størrelse; viewBox gir den.
  if ([attr.get('width'), attr.get('height')].some((v) => v?.trim().endsWith('%'))) {
    attr.delete('width')
    attr.delete('height')
  }
  const viewBox = attr.get('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (!attr.has('width') && !attr.has('height') && viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2]! > 0 && viewBox[3]! > 0) {
    attr.set('width', String(viewBox[2]))
    attr.set('height', String(viewBox[3]))
  }
  attr.delete('xmlns')
  rot.attrs = [['xmlns', SVG_NAVNEROM], ...attr]
}

function skriv(element: Element, iTekst = false): string {
  const tekst = iTekst || TEKSTELEMENTER.has(element.navn)
  const barn = element.barn
    .map((b) => (typeof b === 'string' ? (tekst || b.trim() !== '' ? escape(b) : '') : skriv(b, tekst)))
    .join('')
  const attrs = element.attrs.map(([n, v]) => ` ${n}="${escape(v)}"`).join('')
  return barn === '' ? `<${element.navn}${attrs}/>` : `<${element.navn}${attrs}>${barn}</${element.navn}>`
}

/** Et `<style>`-element med noe farlig i fjernes helt; det samme gjør tomme tekster utenfor tekstelementene. */
function rensStiler(element: Element): void {
  element.barn = element.barn.filter((b) => {
    if (typeof b === 'string') return true
    if (b.navn === 'style') {
      const css = b.barn.filter((x): x is string => typeof x === 'string').join('')
      if (!erTrygVerdi(css)) return false
      b.barn = [css]
      return true
    }
    rensStiler(b)
    return true
  })
}

function harTegning(element: Element): boolean {
  return element.barn.some((b) => typeof b !== 'string' && (!['title', 'desc', 'style', 'defs'].includes(b.navn) || harTegning(b)))
}

function forsteTittel(rot: Element): string | null {
  const tittel = rot.barn.find((b): b is Element => typeof b !== 'string' && b.navn === 'title')
  const tekst = tittel?.barn.filter((b): b is string => typeof b === 'string').join('').replace(/\s+/g, ' ').trim()
  return tekst || null
}

const UTFALL = new Map<string, Svgutfall>()
const HUSKES = 32

/**
 * SVG-en renset etter tillatt-listen, eller hvorfor den ikke kan brukes.
 * Det samme svaret huskes for de siste figurene, så en side som tegnes på
 * nytt, ikke renser dem igjen.
 */
export function rensSvg(kilde: unknown): Svgutfall {
  if (typeof kilde !== 'string' || kilde.trim() === '') return { ok: false, feil: FEIL.mangler }
  const husket = UTFALL.get(kilde)
  if (husket) return husket
  const utfall = rensUtenMinne(kilde)
  if (UTFALL.size >= HUSKES) UTFALL.delete(UTFALL.keys().next().value!)
  UTFALL.set(kilde, utfall)
  return utfall
}

function rensUtenMinne(kilde: string): Svgutfall {
  if (kilde.length > SVG_KILDE_MEST) return { ok: false, feil: FEIL.forStorKilde }
  // Et byte order mark eller mellomrom foran XML-deklarasjonen er vanlig i filer.
  const rot = lesElementer(kilde.replace(/^﻿/, '').trimStart())
  if (!rot) return { ok: false, feil: /<svg[\s>]/i.test(kilde) ? FEIL.ugyldig : FEIL.ikkeSvg }
  rensRot(rot)
  rensStiler(rot)
  if (!harTegning(rot)) return { ok: false, feil: FEIL.tom }
  const svg = skriv(rot)
  if (svg.length > SVG_MEST) return { ok: false, feil: forStor(svg.length) }
  return { ok: true, svg, tittel: forsteTittel(rot) }
}

/** Adressen figuren vises med i `<img>`. */
export function svgAdresse(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * Et kort fingeravtrykk av figuren (FNV-1a, 32 bit), så historikken og
 * sammenligningen ser at en figur er byttet, uten å vise hele SVG-en.
 */
export function svgFingeravtrykk(svg: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < svg.length; i++) {
    h ^= svg.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const erObjekt = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Figurene i data med dokumenter i (som endringene en agent skriver), rensede,
 * med det som ikke kan brukes, som en feil per figur. Resten av dataene er
 * urørt; `rensDokument` tar det andre når teksten leses.
 */
export function rensFigurer(verdi: unknown): { verdi: unknown; feil: string[] } {
  const feil: string[] = []
  let nr = 0
  const gaa = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(gaa)
    if (!erObjekt(v)) return v
    const ut = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, gaa(x)]))
    if (ut.type !== FIGURNODE) return ut
    nr += 1
    const attrs = erObjekt(ut.attrs) ? ut.attrs : {}
    const svg = rensSvg(attrs.svg)
    if (!svg.ok) {
      feil.push(`Figur ${nr}: ${svg.feil}`)
      return ut
    }
    return { ...ut, attrs: { ...attrs, svg: svg.svg } }
  }
  return { verdi: gaa(verdi), feil }
}
