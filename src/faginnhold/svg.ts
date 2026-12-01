/**
 * Figurene på fagsidene: SVG renset etter en tillatt-liste.
 *
 * En SVG-fil er et XML-dokument som kan inneholde skript, hendelser,
 * HTML (`foreignObject`), animasjoner, og adresser til eksterne ressurser.
 * Det som lagres og vises, er bare en statisk tegning: elementene og
 * attributtene i listene under, i SVG-navnerommet, med lenker bare innad i
 * figuren (`#id`). Punktbilder (`image`) tas ikke med, heller ikke innebygde:
 * de kan være animerte (GIF, APNG, WebP), og en figur er en tegning.
 * Stilarkene og `style`-attributtene bygges opp på nytt av reglene og
 * egenskapene som står i listene, med verdier som bare kan bruke funksjonene
 * i {@link CSS_FUNKSJONER}; `@`-regler (`@import`, `@font-face`,
 * `@keyframes` …) og animasjoner og overganger i CSS fjernes, som
 * SMIL-animasjonene. Alt annet fjernes med innholdet sitt; kommentarer,
 * metadata, prosesseringsinstruksjoner og navnerommene fra tegneprogrammene
 * også.
 *
 * Arbeidet er avgrenset før det begynner: fila er høyst
 * {@link SVG_KILDE_MEST} tegn, og treet høyst {@link DYBDE_MEST} nivåer dypt
 * og {@link DELER_MEST} deler stort. Alt som ikke kan leses, gir et utfall
 * med grunnen, aldri et unntak.
 *
 * Figuren renses når den velges i editoren, når agentene skriver den
 * (`src/kuratering/endepunkt.ts`), og hver gang en riktekst leses
 * (`rensDokument`). I tillegg vises den alltid som `<img>`, der nettleseren
 * verken kjører skript eller henter noe utenfra, så selv en figur som skulle
 * slippe forbi rensingen, ikke kan gjøre noe.
 *
 * Størrelsen i teksten er ikke en del av SVG-en: figurnoden har bredden som
 * en egen egenskap ({@link FIGURBREDDE}), og fila forblir som den er.
 *
 * Parseren er `saxes`, som også leser FEST, og som virker likt i nettleseren
 * og på serveren. Rensingen er idempotent: renset SVG renses til seg selv.
 * Modulen importerer bare `saxes` og fingeravtrykkene, så serverendepunktene
 * kan bruke den direkte.
 */
import { SaxesParser, type SaxesTagNS } from 'saxes'
import { fnv1a } from '../oppdatering/fingeravtrykk.js'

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

/**
 * Presentasjonsegenskapene: som attributter og i CSS (stilarkene og
 * `style`). Verdiene deres kontrolleres som CSS ({@link erTrygCssverdi}).
 */
const PRESENTASJON = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color',
  'display', 'visibility', 'clip-path', 'clip-rule', 'mask', 'filter', 'marker-start', 'marker-mid',
  'marker-end', 'paint-order', 'vector-effect', 'shape-rendering', 'text-rendering', 'image-rendering',
  'color-interpolation', 'color-interpolation-filters', 'stop-color', 'stop-opacity', 'flood-color',
  'flood-opacity', 'lighting-color', 'overflow', 'mix-blend-mode', 'isolation', 'transform', 'transform-origin',
  // Skrift og tekst
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-stretch',
  'font-size-adjust', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift',
  'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode', 'direction', 'unicode-bidi', 'white-space',
]
const PRESENTASJONSATTRIBUTTER = new Set(PRESENTASJON)

/**
 * Det som kan stå i CSS: presentasjonsegenskapene og noen få til, som
 * tegneprogrammene skriver, og geometrien i SVG 2 (`width` og `height` på et
 * rektangel). Rotens størrelse kan CSS ikke endre ({@link laasRotstorrelse}).
 */
const CSS_EGENSKAPER = new Set([
  ...PRESENTASJON,
  'font', 'font-feature-settings', 'font-kerning', 'line-height', 'text-transform', 'transform-box',
  'marker', 'mask-type', 'enable-background', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height',
])

const ATTRIBUTTER = new Set([
  ...PRESENTASJON,
  // Felles
  'id', 'class', 'style', 'lang', 'role', 'aria-label', 'aria-hidden',
  // Geometri
  'viewBox', 'preserveAspectRatio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy',
  'r', 'rx', 'ry', 'fx', 'fy', 'fr', 'd', 'points', 'pathLength',
  // Tekst
  'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust', 'startOffset', 'method', 'spacing', 'side',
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

/** En lenke innad i figuren. Aldri en adresse utenfor. */
const TRYGG_HREF = /^#[\w.:-]+$/

/** Elementene en lenke (`href`) betyr noe på: de som viser til noe annet i figuren. */
const HREF_ELEMENTER = new Set(['use', 'textPath', 'linearGradient', 'radialGradient', 'pattern', 'filter'])

/** Attributtverdier: `url(...)` bare til noe i figuren, og ingenting som kan hente eller kjøre noe. */
const FARLIG_VERDI = /@import|expression\s*\(|javascript:|vbscript:|\\|<\/?\s*style|-moz-binding|behavior\s*:/i
const URL = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi

function erTrygVerdi(verdi: string): boolean {
  if (FARLIG_VERDI.test(verdi)) return false
  for (const [, , adresse] of verdi.matchAll(URL)) if (!/^#[\w.:-]+$/.test(adresse!.trim())) return false
  // Et `url(` som ikke ble lest som en hel url(...) over, kan skjule noe.
  return (verdi.match(/url\s*\(/gi)?.length ?? 0) === [...verdi.matchAll(URL)].length
}

/**
 * Funksjonene en CSS-verdi kan bruke: farger, transformasjoner, regning,
 * filtre og `url(#id)`. Ingen kan hente noe utenfra; `image-set`, `image`,
 * `cross-fade`, `element`, `attr`, `var` og de andre står ikke her.
 */
const CSS_FUNKSJONER = new Set([
  'url', 'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'calc', 'min', 'max', 'clamp',
  'matrix', 'translate', 'translatex', 'translatey', 'rotate', 'scale', 'scalex', 'scaley', 'skew', 'skewx', 'skewy',
  'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale', 'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia',
])

/** En CSS-verdi som bare tegner: kjente funksjoner, `url` bare til `#id`, og ingen tegn som bryter ut av verdien. */
function erTrygCssverdi(verdi: string): boolean {
  if (verdi === '' || /[@\\<>{};]/.test(verdi) || !erTrygVerdi(verdi)) return false
  for (const [, navn] of verdi.matchAll(/([\w-]+)\s*\(/g)) if (!CSS_FUNKSJONER.has(navn!.toLowerCase())) return false
  // Et `(` uten et funksjonsnavn foran (etter et tegn som ikke er en del av et navn).
  return !/(^|[^\w\s-])\s*\(/.test(verdi)
}

const utenKommentarer = (css: string) => css.replace(/\/\*[\s\S]*?(\*\/|$)/g, ' ')
const sammentrukket = (tekst: string) => tekst.replace(/\s+/g, ' ').trim()

/** Deklarasjonene som er tillatt, som `egenskap:verdi;…`; tom når ingen er det. */
function rensDeklarasjoner(css: string): string {
  return utenKommentarer(css)
    .split(';')
    .flatMap((deklarasjon) => {
      const kolon = deklarasjon.indexOf(':')
      if (kolon < 0) return []
      const egenskap = sammentrukket(deklarasjon.slice(0, kolon)).toLowerCase()
      const verdi = sammentrukket(deklarasjon.slice(kolon + 1))
      return CSS_EGENSKAPER.has(egenskap) && erTrygCssverdi(verdi) ? [`${egenskap}:${verdi}`] : []
    })
    .join(';')
}

/** En selektor som bare velger: navn, klasser, ID-er, attributter og kombinatorer. */
const TRYGG_SELEKTOR = /^[\w\s.#,>+~*:()[\]="'|^$-]+$/

/**
 * Et stilark bygd opp på nytt av reglene som er tillatt: vanlige regler med
 * en trygg selektor og de tillatte deklarasjonene. `@`-regler fjernes med
 * innholdet sitt, og det som ikke kan leses som en regel, likeså.
 */
function rensStilark(css: string): string {
  const tekst = utenKommentarer(css)
  const regler: string[] = []
  let start = 0
  for (let i = 0; i < tekst.length; i++) {
    const tegn = tekst[i]
    if (tegn === ';' || tegn === '}') {
      // En `@`-regel uten blokk, eller noe løst: det tas ikke med.
      start = i + 1
      continue
    }
    if (tegn !== '{') continue
    // Blokken går til den samsvarende `}`, med blokkene inni.
    let dybde = 1
    let slutt = i + 1
    while (slutt < tekst.length && dybde > 0) {
      if (tekst[slutt] === '{') dybde += 1
      else if (tekst[slutt] === '}') dybde -= 1
      slutt += 1
    }
    const selektor = sammentrukket(tekst.slice(start, i))
    const blokk = tekst.slice(i + 1, slutt - 1)
    if (dybde === 0 && !selektor.startsWith('@') && TRYGG_SELEKTOR.test(selektor) && !blokk.includes('{')) {
      const deklarasjoner = rensDeklarasjoner(blokk)
      if (deklarasjoner) regler.push(`${selektor}{${deklarasjoner}}`)
    }
    i = slutt - 1
    start = slutt
  }
  return regler.join('')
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

/** Størrelsen figuren har av seg selv, i CSS-piksler. */
export interface Naturligstorrelse {
  bredde: number
  hoyde: number
}

export type Svgutfall =
  | {
      ok: true
      svg: string
      /** Teksten i `<title>` øverst i figuren, til skjermlesere. */
      tittel: string | null
      /** Størrelsen fila oppgir (`width`/`height`, ellers `viewBox`), som figuren vises i når den har plass. */
      naturlig: Naturligstorrelse
    }
  | { ok: false; feil: string }

/**
 * Bredden en figur kan få i teksten, i prosent av innholdsbredden i kortet
 * (`attrs.bredde` på figurnoden). Uten den er bredden «Auto»: figurens egen
 * størrelse. Figuren er uansett aldri bredere enn kortet eller høyere enn
 * 70 % av skjermhøyden.
 */
export const FIGURBREDDE = { minst: 10, mest: 100 } as const

/** Bredden i prosent, eller `null` for «Auto». */
export type Figurbredde = number | null

/**
 * Bredden slik den lagres: et helt tall fra {@link FIGURBREDDE}.minst til
 * .mest, `null` for «Auto» (også når den mangler eller er `"auto"`), og
 * `undefined` når verdien ikke kan brukes. Tall som tekst, også med `%`,
 * godtas, og desimaler avrundes.
 */
export function lesFigurbredde(verdi: unknown): Figurbredde | undefined {
  if (verdi === undefined || verdi === null) return null
  if (typeof verdi === 'string' && /^\s*auto\s*$/i.test(verdi)) return null
  const tall = typeof verdi === 'number' ? verdi : typeof verdi === 'string' && /^\s*\d+(\.\d+)?\s*%?\s*$/.test(verdi) ? parseFloat(verdi) : NaN
  if (!Number.isFinite(tall)) return undefined
  const hel = Math.round(tall)
  return hel >= FIGURBREDDE.minst && hel <= FIGURBREDDE.mest ? hel : undefined
}

/** Attributtene til en figurnode: SVG-en, og bredden bare når den ikke er «Auto». */
export function figurattributter(svg: string, bredde: Figurbredde): { svg: string; bredde?: number } {
  return bredde === null ? { svg } : { svg, bredde }
}

/** Den minste og største siden en figur kan ha, i piksler: utenfor er den for liten til å sees eller for stor til å tegnes. */
export const FIGURSIDE = { minst: 0.01, mest: 100_000 } as const

const FEIL = {
  mangler: 'Figuren mangler SVG.',
  forStorKilde: `Fila er for stor. Største SVG-fil er ${Math.round(SVG_KILDE_MEST / 1_000_000)} MB.`,
  ugyldig: 'Fila kunne ikke leses som SVG.',
  ikkeSvg: 'Fila er ikke en SVG-figur.',
  tom: 'Figuren er tom etter at det som ikke er tillatt, er fjernet.',
  sammensatt: 'Figuren har for mange eller for dypt nestede deler.',
  storrelse: `Figuren har en størrelse som ikke kan vises. Bredden og høyden må være fra ${FIGURSIDE.minst.toLocaleString('nb-NO')} til ${FIGURSIDE.mest.toLocaleString('nb-NO')} piksler.`,
  bredde: `Bredden må være et tall fra ${FIGURBREDDE.minst} til ${FIGURBREDDE.mest} (prosent av bredden i kortet), eller «auto».`,
} as const

/** Grunnen til at en fil på `tegn` tegn (eller byte) er for stor til å leses, eller `null`. */
export function forStorSvgfil(tegn: number): string | null {
  return tegn > SVG_KILDE_MEST ? FEIL.forStorKilde : null
}

/** Hvor dypt elementene kan stå inni hverandre; tegneprogrammene bruker noen titalls nivåer. */
const DYBDE_MEST = 256

/** Hvor mange elementer og tekster fila kan ha, også de som fjernes. */
const DELER_MEST = 200_000

/** Kastes for å stoppe lesingen når fila er for sammensatt. */
class ForSammensatt extends Error {}

function forStor(tegn: number): string {
  return `Figuren er for stor (${Math.ceil(tegn / 1000)} kB). Største figur er ${SVG_MEST / 1000} kB.`
}

/** Et attributt slik det lagres, eller `null` når det fjernes. */
function rensAttributt(element: string, a: { uri: string; local: string; prefix: string; value: string }): [string, string] | null {
  const verdi = a.value
  if (a.prefix === 'xmlns' || (a.prefix === '' && a.local === 'xmlns')) return null
  if (a.uri === XML_NAVNEROM) return a.local === 'space' ? ['xml:space', verdi === 'preserve' ? 'preserve' : 'default'] : null
  const href = (a.uri === XLINK_NAVNEROM || a.uri === '') && a.local === 'href'
  if (href) return HREF_ELEMENTER.has(element) && TRYGG_HREF.test(verdi.trim()) ? ['href', verdi.trim()] : null
  if (a.uri !== '' || !ATTRIBUTTER.has(a.local)) return null
  if (a.local === 'style') {
    const stil = rensDeklarasjoner(verdi)
    return stil ? ['style', stil] : null
  }
  if (PRESENTASJONSATTRIBUTTER.has(a.local)) return erTrygCssverdi(sammentrukket(verdi)) ? [a.local, verdi] : null
  return erTrygVerdi(verdi) ? [a.local, verdi] : null
}

/**
 * Attributtene på et element, renset, hvert navn én gang. `href` går foran
 * `xlink:href`, som i SVG 2: står begge, gjelder `href`, også når den fjernes.
 */
function rensAttributter(element: string, attributter: SaxesTagNS['attributes']): [string, string][] {
  const alle = Object.values(attributter)
  const harHref = alle.some((a) => a.uri === '' && a.local === 'href')
  const ut = new Map<string, string>()
  for (const a of alle) {
    if (harHref && a.uri === XLINK_NAVNEROM && a.local === 'href') continue
    const renset = rensAttributt(element, a)
    if (renset && !ut.has(renset[0])) ut.set(renset[0], renset[1])
  }
  return [...ut]
}

function lesElementer(kilde: string): Element | 'sammensatt' | null {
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
  let deler = 0
  const tell = () => {
    deler += 1
    if (deler > DELER_MEST || stabel.length > DYBDE_MEST) throw new ForSammensatt()
  }
  parser.on('opentag', (tag: SaxesTagNS) => {
    tell()
    const forelder = stabel.at(-1)
    // Inni noe som er fjernet, fjernes alt.
    if (stabel.length > 0 && forelder === null) return void stabel.push(null)
    const lokalt = SOM_GRUPPE.has(tag.local) ? 'g' : tag.local
    // En håndskrevet fil uten navnerom regnes som SVG.
    if ((tag.uri !== SVG_NAVNEROM && tag.uri !== '') || !ELEMENTER.has(lokalt) || (stabel.length === 0 && lokalt !== 'svg')) {
      if (stabel.length === 0) feil = true
      return void stabel.push(null)
    }
    const attrs = rensAttributter(lokalt, tag.attributes)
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
    if (!forelder) return
    tell()
    forelder.barn.push(t)
  }
  parser.on('text', tekst)
  parser.on('cdata', tekst)

  try {
    parser.write(kilde).close()
  } catch (e) {
    if (e instanceof ForSammensatt) return 'sammensatt'
    return null
  }
  return feil ? null : rot
}

/** Lengdeenhetene i SVG, i CSS-piksler. */
const ENHETER: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, ex: 8 }

/** En lengde i piksler, eller `null` når den ikke gir noen (som `auto`, prosent og 0). */
function lengde(verdi: string | undefined): number | null {
  const m = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(verdi ?? '')
  const enhet = m ? ENHETER[m[2]!.toLowerCase()] : undefined
  const px = m && enhet ? parseFloat(m[1]!) * enhet : NaN
  return Number.isFinite(px) && px > 0 ? px : null
}

/** Et tall slik SVG skriver det, uten heksadesimaler, uendelig og annet `Number` godtar. */
const SVG_TALL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

/** Et tall slik det skrives i figuren: seks gjeldende sifre er nok, og det blir det samme når figuren renses igjen. */
const somTall = (v: number) => String(Number(v.toPrecision(6)))

/**
 * Rotelementet får navnerommet og en endelig størrelse: `width` og `height`
 * i piksler, og en `viewBox`, så figuren kan skaleres. Størrelsen er den
 * nettleseren gir figuren av seg selv: `width`/`height`, det som mangler av
 * dem regnet ut av forholdet i `viewBox`, ellers 300 × 150. Med den samme
 * størrelsen i fila tegner alle nettlesere figuren like stor som visningene
 * regner med. Gir `null` når størrelsen ikke kan brukes.
 */
function rensRot(rot: Element): Naturligstorrelse | null {
  const attr = new Map(rot.attrs)
  // Tallene i viewBox står som i fila, bare med mellomrom mellom: å runde dem av ville flytte tegningen.
  const deler = attr.get('viewBox')?.trim().split(/[\s,]+/)
  const tall = deler?.every((d) => SVG_TALL.test(d)) ? deler.map(Number) : undefined
  const viewBox = tall?.length === 4 && tall.every(Number.isFinite) && tall[2]! > 0 && tall[3]! > 0 ? tall : null
  const forhold = viewBox ? viewBox[2]! / viewBox[3]! : null
  let bredde = lengde(attr.get('width'))
  let hoyde = lengde(attr.get('height'))
  if (bredde === null && hoyde === null) [bredde, hoyde] = viewBox ? [viewBox[2]!, viewBox[3]!] : [300, 150]
  else if (hoyde === null) hoyde = forhold ? bredde! / forhold : 150
  else if (bredde === null) bredde = forhold ? hoyde * forhold : 300
  const storrelse = { bredde: Number(bredde!.toPrecision(6)), hoyde: Number(hoyde.toPrecision(6)) }
  if ([storrelse.bredde, storrelse.hoyde].some((side) => !(side >= FIGURSIDE.minst && side <= FIGURSIDE.mest))) return null
  const [b, h] = [somTall(storrelse.bredde), somTall(storrelse.hoyde)]
  // Uten viewBox er tegningen i piksler, så den samme størrelsen viser den slik den var.
  const ramme = viewBox ? deler!.join(' ') : `0 0 ${b} ${h}`
  for (const navn of ['xmlns', 'width', 'height', 'viewBox']) attr.delete(navn)
  rot.attrs = [['xmlns', SVG_NAVNEROM], ['width', b], ['height', h], ['viewBox', ramme], ...attr]
  return storrelse
}

function skriv(element: Element, iTekst = false): string {
  const tekst = iTekst || TEKSTELEMENTER.has(element.navn)
  const barn = element.barn
    .map((b) => (typeof b === 'string' ? (tekst || b.trim() !== '' ? escape(b) : '') : skriv(b, tekst)))
    .join('')
  const attrs = element.attrs.map(([n, v]) => ` ${n}="${escape(v)}"`).join('')
  return barn === '' ? `<${element.navn}${attrs}/>` : `<${element.navn}${attrs}>${barn}</${element.navn}>`
}

/** Stilarkene bygges opp på nytt av det som er tillatt; et som blir tomt, fjernes. */
function rensStiler(element: Element): void {
  element.barn = element.barn.filter((b) => {
    if (typeof b === 'string') return true
    if (b.navn === 'style') {
      const css = rensStilark(b.barn.filter((x): x is string => typeof x === 'string').join(''))
      b.barn = [css]
      return css !== ''
    }
    rensStiler(b)
    return true
  })
}

/** Om et stilark i figuren setter `width` eller `height`, på hva det enn er. */
function stilarkMedStorrelse(element: Element): boolean {
  return element.barn.some(
    (b) => typeof b !== 'string' && (b.navn === 'style' ? b.barn.some((x) => typeof x === 'string' && /[{;](width|height):/.test(x)) : stilarkMedStorrelse(b)),
  )
}

const STORRELSE_I_CSS = /^(width|height):/

/**
 * Roten beholder størrelsen i fila også når CSS prøver å endre den: `width`
 * og `height` i rotens egen stil fjernes, og setter et stilark dem (som kan
 * gjelde roten, eller bare rektanglene), får roten dem i stilen med
 * `!important`, som går foran stilarkene. Geometrien til resten av figuren
 * står urørt.
 */
function laasRotstorrelse(rot: Element, { bredde, hoyde }: Naturligstorrelse): void {
  const stil = rot.attrs.find(([navn]) => navn === 'style')?.[1] ?? ''
  const egne = stil.split(';').filter((d) => d !== '' && !STORRELSE_I_CSS.test(d))
  const laast = stilarkMedStorrelse(rot) ? [`width:${somTall(bredde)}px !important`, `height:${somTall(hoyde)}px !important`] : []
  const ny = [...egne, ...laast].join(';')
  const uten = rot.attrs.filter(([navn]) => navn !== 'style')
  rot.attrs = ny === '' ? uten : rot.attrs.some(([navn]) => navn === 'style') ? rot.attrs.map(([n, v]) => [n, n === 'style' ? ny : v]) : [...uten, ['style', ny]]
}

/** Formene: de tegner noe selv. */
const FORMER = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

/** Elementene som bare samler andre, og tegner det de inneholder. */
const GRUPPER = new Set(['svg', 'g', 'switch'])

const tekstI = (element: Element): string => element.barn.map((b) => (typeof b === 'string' ? b : tekstI(b))).join('')

/**
 * Om noe i elementet blir tegnet: en form, en tekst med innhold eller en `use`
 * som viser til noe, rett i figuren eller i en gruppe. Det som bare står i
 * `defs`, en tittel, et stilark eller et utsnitt, tegner ingenting, og en
 * `use` uten lenke heller ikke.
 */
function harTegning(element: Element): boolean {
  return element.barn.some((b) => {
    if (typeof b === 'string') return false
    if (FORMER.has(b.navn)) return true
    if (b.navn === 'use') return b.attrs.some(([navn]) => navn === 'href')
    if (b.navn === 'text') return tekstI(b).trim() !== ''
    return GRUPPER.has(b.navn) && harTegning(b)
  })
}

function forsteTittel(rot: Element): string | null {
  const tittel = rot.barn.find((b): b is Element => typeof b !== 'string' && b.navn === 'title')
  const tekst = tittel?.barn.filter((b): b is string => typeof b === 'string').join('').replace(/\s+/g, ' ').trim()
  return tekst || null
}

/** De siste utfallene, etter kilden. Bare kilder som kan være en lagret figur, og til sammen høyst {@link HUSKES_TEGN} tegn. */
const UTFALL = new Map<string, Svgutfall>()
const HUSKES = 32
const HUSKES_TEGN = 4_000_000
let husketTegn = 0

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
  if (kilde.length <= SVG_MEST) {
    UTFALL.set(kilde, utfall)
    husketTegn += kilde.length
    for (const nokkel of UTFALL.keys()) {
      if (UTFALL.size <= HUSKES && husketTegn <= HUSKES_TEGN) break
      UTFALL.delete(nokkel)
      husketTegn -= nokkel.length
    }
  }
  return utfall
}

function rensUtenMinne(kilde: string): Svgutfall {
  const forStorFil = forStorSvgfil(kilde.length)
  if (forStorFil) return { ok: false, feil: forStorFil }
  try {
    // Et byte order mark eller mellomrom foran XML-deklarasjonen er vanlig i filer.
    const rot = lesElementer(kilde.replace(/^\uFEFF/, '').trimStart())
    if (rot === 'sammensatt') return { ok: false, feil: FEIL.sammensatt }
    if (!rot) return { ok: false, feil: /<svg[\s>]/i.test(kilde) ? FEIL.ugyldig : FEIL.ikkeSvg }
    const naturlig = rensRot(rot)
    if (!naturlig) return { ok: false, feil: FEIL.storrelse }
    rensStiler(rot)
    laasRotstorrelse(rot, naturlig)
    if (!harTegning(rot)) return { ok: false, feil: FEIL.tom }
    const svg = skriv(rot)
    if (svg.length > SVG_MEST) return { ok: false, feil: forStor(svg.length) }
    // Den samme strengen når rensingen ikke endret noe, så den ikke holdes to ganger.
    return { ok: true, svg: svg === kilde ? kilde : svg, tittel: forsteTittel(rot), naturlig }
  } catch {
    return { ok: false, feil: FEIL.ugyldig }
  }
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
  return fnv1a(svg)
}

const erObjekt = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Hvor dypt data fra agentene kan være nestet; et dokument er noen titalls nivåer. */
const DATADYBDE_MEST = 200

/** Sant når dataene har en figur. Billig: bare typene leses. */
export function harFigurer(verdi: unknown): boolean {
  const gaa = (v: unknown, dybde: number): boolean => {
    if (dybde > DATADYBDE_MEST) return false
    if (Array.isArray(v)) return v.some((x) => gaa(x, dybde + 1))
    if (!erObjekt(v)) return false
    return v.type === FIGURNODE || Object.values(v).some((x) => gaa(x, dybde + 1))
  }
  return gaa(verdi, 0)
}

/**
 * Figurene i data med dokumenter i (som endringene en agent skriver), rensede,
 * med det som ikke kan brukes, som en feil per figur. Resten av dataene er
 * urørt; `rensDokument` tar det andre når teksten leses. Data som er nestet
 * dypere enn {@link DATADYBDE_MEST} nivåer, avvises.
 */
export function rensFigurer(verdi: unknown): { verdi: unknown; feil: string[] } {
  const feil: string[] = []
  let nr = 0
  const gaa = (v: unknown, dybde: number): unknown => {
    if (dybde > DATADYBDE_MEST) throw new ForSammensatt()
    if (Array.isArray(v)) return v.map((x) => gaa(x, dybde + 1))
    if (!erObjekt(v)) return v
    const ut = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, gaa(x, dybde + 1)]))
    if (ut.type !== FIGURNODE) return ut
    nr += 1
    const attrs = erObjekt(ut.attrs) ? ut.attrs : {}
    const svg = rensSvg(attrs.svg)
    const bredde = lesFigurbredde(attrs.bredde)
    const grunner = [...(svg.ok ? [] : [svg.feil]), ...(bredde === undefined ? [FEIL.bredde] : [])]
    if (!svg.ok || bredde === undefined) {
      feil.push(`Figur ${nr}: ${grunner.join(' ')}`)
      return ut
    }
    const { bredde: _bredde, ...andre } = attrs
    return { ...ut, attrs: { ...andre, ...figurattributter(svg.svg, bredde) } }
  }
  try {
    return { verdi: gaa(verdi, 0), feil }
  } catch {
    return { verdi, feil: ['Dataene er for dypt nestet.'] }
  }
}
