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

/** Innholdet i hver `:<pseudo>(…)` på toppnivå i en sammensatt velger (ikke inni en annen parentes). */
function argumenter(sammensatt: string, pseudo: string): string[] {
  const ut: string[] = []
  const merke = `:${pseudo}(`
  let dybde = 0
  for (let i = 0; i < sammensatt.length; i++) {
    if (dybde === 0 && sammensatt.startsWith(merke, i)) {
      const start = i + merke.length
      let j = start
      for (let indre = 1; j < sammensatt.length; j++) {
        if (sammensatt[j] === '(') indre++
        if (sammensatt[j] === ')' && --indre === 0) break
      }
      ut.push(sammensatt.slice(start, j))
      i = j
      continue
    }
    if (sammensatt[i] === '(') dybde++
    if (sammensatt[i] === ')') dybde--
  }
  return ut
}

const KLASSE = /\.(-?[_a-zA-Z][\w-]*)/g
const ATTRIBUTT = /\[\s*(data-[\w-]+)/g

/** Det et element må ha for at en sammensatt velger skal treffe det. */
export interface Krav {
  klasser: string[]
  attributter: string[]
}

const fjernParenteser = (tekst: string) => tekst.replace(/\([^()]*(\([^()]*\))*[^()]*\)/g, '')

/**
 * Det en sammensatt velger krever av elementet selv, som alternativer: ett
 * `Krav` per måte velgeren kan treffe på. `.a:is(.b, .c)` gir `.a.b` og
 * `.a.c`. Det som står i `:not(…)`, krever ikke noe. Det i `:has(…)` teller
 * bare med `medHas` (for dokumentroten: `:root:has(.egen)` gjelder bare mens
 * noe eget står i dokumentet).
 */
export function krav(sammensatt: string, { medHas = false } = {}): Krav[] {
  const ytre = fjernParenteser(sammensatt)
  const grunn: Krav = {
    klasser: [...ytre.replace(/\[[^\]]*\]/g, '').matchAll(KLASSE)].map((m) => m[1]!),
    attributter: [...ytre.matchAll(ATTRIBUTT)].map((m) => m[1]!),
  }
  const grupper = [
    ...['is', 'where'].flatMap((p) => argumenter(sammensatt, p)).map((liste) =>
      velgerliste(liste).flatMap((v) => krav(sammensatte(v).at(-1)!, { medHas })),
    ),
    // `:has(…)` krever at hele den relative velgeren står i dokumentet: alle leddene, per alternativ.
    ...(medHas ? argumenter(sammensatt, 'has').map((liste) => velgerliste(liste).flatMap((v) => kombiner(sammensatte(v).map((d) => krav(d))))) : []),
  ]
  return kombiner([[grunn], ...grupper])
}

/** Alle måtene å oppfylle én av hver gruppe på: `[[a], [b, c]]` → `[a+b, a+c]`. */
const kombiner = (grupper: Krav[][]): Krav[] =>
  grupper.reduce<Krav[]>(
    (alle, gruppe) =>
      alle.flatMap((k) => gruppe.map((g) => ({ klasser: [...k.klasser, ...g.klasser], attributter: [...k.attributter, ...g.attributter] }))),
    [{ klasser: [], attributter: [] }],
  )

/**
 * Klassene en sammensatt velger krever av elementet selv, når hvert
 * alternativ (se `krav`) krever minst én; ellers ingen.
 */
export function ankerklasser(sammensatt: string): string[] {
  const alternativer = krav(sammensatt)
  return alternativer.every((k) => k.klasser.length > 0) ? alternativer.flatMap((k) => k.klasser) : []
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
