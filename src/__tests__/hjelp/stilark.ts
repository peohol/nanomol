/**
 * En liten leser av appens stilark, nok til å se hva en velger treffer:
 * reglene med velger og deklarasjoner, velgerne delt på komma, og hver velger
 * delt i sammensatte velgere. Stilarkene er vanlig CSS uten nøsting; reglene
 * i `@keyframes`, `@font-face` og `@property` er ikke velgere og hoppes over.
 */

export interface Stilregel {
  velger: string
  /** Navnene på egenskapene regelen setter, som `color` og `--flate`. */
  egenskaper: string[]
}

/** Gruppene som inneholder vanlige regler. De andre `@`-blokkene har ingen velgere. */
const GRUPPE = /^@(media|supports|container|layer|scope)\b/

export function stilregler(css: string): Stilregel[] {
  const tekst = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const regler: Stilregel[] = []
  const stabel: ('gruppe' | 'annet' | Stilregel)[] = []
  let buffer = ''
  for (const tegn of tekst) {
    if (tegn === '{') {
      const hode = buffer.trim()
      buffer = ''
      const over = stabel.at(-1)
      if (hode.startsWith('@')) stabel.push(GRUPPE.test(hode) ? 'gruppe' : 'annet')
      else if (over === undefined || over === 'gruppe') {
        const regel = { velger: hode, egenskaper: [] }
        regler.push(regel)
        stabel.push(regel)
      } else stabel.push('annet')
    } else if (tegn === '}') {
      leggTilEgenskap(stabel.at(-1), buffer)
      stabel.pop()
      buffer = ''
    } else if (tegn === ';') {
      leggTilEgenskap(stabel.at(-1), buffer)
      buffer = ''
    } else buffer += tegn
  }
  return regler
}

function leggTilEgenskap(regel: Stilregel | string | undefined, deklarasjon: string) {
  if (typeof regel !== 'object') return
  const navn = deklarasjon.split(':')[0]!.trim()
  if (navn) regel.egenskaper.push(navn)
}

/** Deler på tegnene i `skille` som står utenfor parenteser og hakeparenteser. */
function delPaToppniva(tekst: string, skille: RegExp): string[] {
  const deler: string[] = []
  let dybde = 0
  let del = ''
  for (const tegn of tekst) {
    if (tegn === '(' || tegn === '[') dybde++
    if (tegn === ')' || tegn === ']') dybde--
    if (dybde === 0 && skille.test(tegn)) {
      if (del.trim()) deler.push(del.trim())
      del = ''
    } else del += tegn
  }
  if (del.trim()) deler.push(del.trim())
  return deler
}

/** `a, b > c` → `['a', 'b > c']`. */
export const velgerliste = (velger: string) => delPaToppniva(velger, /,/)

/** `.a[x] > .b c` → `['.a[x]', '.b', 'c']` (kombinatorene faller bort). */
export const sammensatte = (velger: string) => delPaToppniva(velger, /[\s>+~]/)

/** Innholdet i `:is(…)`, `:where(…)` og `:has(…)` på toppnivå i en sammensatt velger. */
function argumenter(sammensatt: string, pseudo: string): string[] {
  const ut: string[] = []
  let i = sammensatt.indexOf(`:${pseudo}(`)
  while (i >= 0) {
    let dybde = 0
    let j = i + pseudo.length + 1
    const start = j + 1
    for (; j < sammensatt.length; j++) {
      if (sammensatt[j] === '(') dybde++
      if (sammensatt[j] === ')' && --dybde === 0) break
    }
    ut.push(sammensatt.slice(start, j))
    i = sammensatt.indexOf(`:${pseudo}(`, j)
  }
  return ut
}

/** Det som står utenfor parenteser og hakeparenteser i en sammensatt velger. */
const utenArgumenter = (sammensatt: string) => sammensatt.replace(/\[[^\]]*\]/g, '').replace(/\([^()]*(\([^()]*\))*[^()]*\)/g, '')

const KLASSE = /\.(-?[_a-zA-Z][\w-]*)/g
const ATTRIBUTT = /\[\s*(data-[\w-]+)/g

/**
 * Klassene en sammensatt velger krever av elementet selv. `:is(.a, .b)` og
 * `:where(.a, .b)` teller når hvert alternativ krever en klasse; da regnes
 * alle med. Klassene i `:not(…)` og `:has(…)` krever ikke noe av elementet.
 */
export function ankerklasser(sammensatt: string): string[] {
  const egne = [...utenArgumenter(sammensatt).matchAll(KLASSE)].map((m) => m[1]!)
  const alternativer = ['is', 'where'].flatMap((p) => argumenter(sammensatt, p))
  const fraAlternativer = alternativer.flatMap((liste) => {
    const valg = velgerliste(liste).map((v) => ankerklasser(sammensatte(v).at(-1)!))
    return valg.every((k) => k.length > 0) ? valg.flat() : []
  })
  return [...egne, ...fraAlternativer]
}

/** Alle `data-`attributtene og klassene som nevnes i en sammensatt velger, også inni parenteser. */
export function nevnte(sammensatt: string): { attributter: string[]; klasser: string[] } {
  return {
    attributter: [...sammensatt.matchAll(ATTRIBUTT)].map((m) => m[1]!),
    klasser: [...sammensatt.replace(/\[[^\]]*\]/g, '').matchAll(KLASSE)].map((m) => m[1]!),
  }
}

/** `:root`, `:where(:root)`, `html` og `body`, med eller uten tilstand: velgere for selve dokumentet. */
export const erDokumentrot = (sammensatt: string) => /^(:root|:where\(:root\)|html|body)(?![\w-])/.test(sammensatt)
