/**
 * Personals stilark treffer bare Personals egne elementer (#1084).
 *
 * Appen har ett globalt navnerom for CSS, og stilarkene til kalenderen blir
 * liggende i dokumentet etter at brukeren har forlatt den. En velger som
 * begynner med et attributt eller et element (`[data-drar] *`,
 * `th[data-udekket]`), treffer derfor også resten av appen: `[data-drar]`
 * skjulte musepekeren på kanthåndtaket og i stoffregisteret, og `[data-flyttes]`
 * tonet ned detaljkortene på fagsidene (#846).
 *
 * Reglene, for hver velger på øverste nivå i `src/personal/**\/*.css`:
 *
 * 1. Første ledd har en klasse (`.celle`, `td.idag`, `:where(.kalender) …`,
 *    `:is(.tone-green, …)`), eller står på dokumentet (`:root…`,
 *    `:where(:root)[…]`).
 * 2. Et attributt på dokumentet er enten felles tilstand Personal leser
 *    ({@link FELLES_PA_DOKUMENTET}), eller et navn ingen kode utenfor
 *    `src/personal/` bruker.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DRAG } from '../../personal/kalender/drag'

/** Tilstand felles kode setter på dokumentet, og som stilarkene i Personal kan lese. */
const FELLES_PA_DOKUMENTET = ['data-tema', 'data-bevegelse', 'data-dokk', 'data-chatmeny', 'data-diskusjonsmeny']

const filer = (rot: string, slutt: RegExp) =>
  readdirSync(rot, { recursive: true, encoding: 'utf8' })
    .filter((f) => slutt.test(f))
    .map((f) => `${rot}/${f.replaceAll('\\', '/')}`)

const utenKommentarer = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

/** Deler på komma utenfor parenteser og hakeparenteser. */
function delPaKomma(tekst: string): string[] {
  const ut: string[] = []
  let dybde = 0
  let start = 0
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i]
    if (c === '(' || c === '[') dybde++
    else if (c === ')' || c === ']') dybde--
    else if (c === ',' && dybde === 0) {
      ut.push(tekst.slice(start, i))
      start = i + 1
    }
  }
  ut.push(tekst.slice(start))
  return ut.map((s) => s.trim()).filter(Boolean)
}

interface Velger {
  fil: string
  /** Linjen regelen begynner på. */
  linje: number
  velger: string
}

/** Velgerne på øverste nivå i et stilark: også inne i `@media` o.l., men ikke trinnene i `@keyframes`. */
export function velgere(fil: string, kilde: string): Velger[] {
  const css = utenKommentarer(kilde)
  const ut: Velger[] = []
  /** Blokkene vi står i: `regel` er en stilregel eller noe uten velgere under seg, `gruppe` er `@media` o.l. */
  const stabel: ('regel' | 'gruppe')[] = []
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === ';') start = i + 1
    else if (c === '}') {
      stabel.pop()
      start = i + 1
    } else if (c === '{') {
      const hode = css.slice(start, i).trim()
      const gruppe = /^@(media|supports|layer|container|scope)\b/.test(hode)
      if (!hode.startsWith('@') && stabel.every((s) => s === 'gruppe')) {
        const linje = css.slice(0, start).split('\n').length + (css.slice(start, i).match(/^\s*/)?.[0].split('\n').length ?? 1) - 1
        for (const velger of delPaKomma(hode)) ut.push({ fil, linje, velger })
      }
      stabel.push(gruppe ? 'gruppe' : 'regel')
      start = i + 1
    }
  }
  return ut
}

/** Første ledd i en velger: fram til det første mellomrommet eller den første kombinatoren utenfor parenteser. */
function forsteLedd(velger: string): string {
  let dybde = 0
  for (let i = 0; i < velger.length; i++) {
    const c = velger[i]!
    if (c === '(' || c === '[') dybde++
    else if (c === ')' || c === ']') dybde--
    else if (dybde === 0 && /[\s>+~]/.test(c)) return velger.slice(0, i)
  }
  return velger
}

const paDokumentet = (ledd: string) => /^(:root|:where\(:root\))(?![\w-])/.test(ledd)

/** Har leddet en klasse? Et ledende `:where(…)` eller `:is(…)` må ha en i hvert alternativ. */
function harKlasse(ledd: string): boolean {
  const funksjon = /^:(?:where|is)\(/.exec(ledd)
  if (funksjon) {
    let dybde = 0
    for (let i = funksjon[0].length - 1; i < ledd.length; i++) {
      if (ledd[i] === '(') dybde++
      else if (ledd[i] === ')' && --dybde === 0) {
        const alternativer = delPaKomma(ledd.slice(funksjon[0].length, i))
        return alternativer.every((a) => harKlasse(forsteLedd(a))) || harKlasse(ledd.slice(i + 1))
      }
    }
    return false
  }
  // En klasse i selve leddet, ikke inne i `:not(…)` eller et attributt.
  return /^(?:[a-z][\w-]*)?(?:\[[^\]]*\]|:(?!not\()[\w-]+(?:\([^)]*\))?|::[\w-]+)*\.[\w-]/.test(ledd)
}

const stilark = filer('src/personal', /\.css$/)
const alle = stilark.flatMap((fil) => velgere(fil, readFileSync(fil, 'utf8')))

describe('leseren av stilarkene', () => {
  it('finner velgerne på øverste nivå, også i @media, og hopper over @keyframes og kommentarer', () => {
    const css = `/* [data-x] { } */
.a,
[data-b] > .c { color: red; }
@media (width < 10px) { th.d:is(.e, .f) { color: blue } }
@keyframes g { 50% { opacity: 0 } }
:where(.h, .i)[data-j] .k { --l: 1; }`
    expect(velgere('x.css', css).map((v) => `${v.linje}: ${v.velger}`)).toEqual(['2: .a', '2: [data-b] > .c', '4: th.d:is(.e, .f)', '6: :where(.h, .i)[data-j] .k'])
  })

  it('skiller ledd med en klasse fra ledd uten', () => {
    for (const ledd of ['.a', 'td.a', '.a[data-b]', ':where(.a)', ':where(.a, .b)[data-c]', ':is(.a, .b)', 'a.b:hover', '[data-a].b']) expect(harKlasse(ledd), ledd).toBe(true)
    for (const ledd of ['[data-a]', 'th', 'th[data-a]', 'th:not(.a)', ':is([data-a], .b)', ':where([data-a])', '*', "[class*='tone-']"]) expect(harKlasse(ledd), ledd).toBe(false)
    expect(paDokumentet(':root')).toBe(true)
    expect(paDokumentet(":root[data-tema='lyst']")).toBe(true)
    expect(paDokumentet(':where(:root)[data-x]')).toBe(true)
    expect(paDokumentet(':rooted')).toBe(false)
  })
})

describe('stilarkene i Personal', () => {
  it('leses alle sammen', () => {
    expect(stilark.length).toBeGreaterThan(20)
    expect(alle.length).toBeGreaterThan(1000)
  })

  it('har ingen velger som begynner med et attributt eller et element uten klasse', () => {
    const funn = alle.filter((v) => {
      const ledd = forsteLedd(v.velger)
      return !paDokumentet(ledd) && !harKlasse(ledd)
    })
    expect(funn.map((v) => `${v.fil}:${v.linje}: ${v.velger}`)).toEqual([])
  })

  it('regner ut statusfargene for hver tone som har en systemfarge', () => {
    // Tonene er en fast liste i stilarket (ingen velger på en del av klassenavnet): de to listene må følges.
    const css = utenKommentarer(readFileSync('src/personal/kalender/kalender.css', 'utf8'))
    const medFarge = [...css.matchAll(/^\.(tone-[\w-]+)\s*\{\s*--system-farge:/gm)].map((m) => m[1]!)
    const utregnet = /^:is\(([^)]*)\)\s*\{\s*--status-flate:/m.exec(css)?.[1]?.split(',').map((k) => k.trim().replace(/^\./, ''))
    expect(medFarge.length).toBeGreaterThanOrEqual(10)
    expect(utregnet).toEqual(medFarge)
  })

  it('bruker bare egne navn, eller kjent felles tilstand, på dokumentet', () => {
    const navn = new Set<string>()
    for (const v of alle) {
      const ledd = forsteLedd(v.velger)
      if (!paDokumentet(ledd)) continue
      // `:has(…)` ser på Personals egne elementer, ikke på dokumentets attributter.
      for (const m of ledd.replace(/:has\(.*\)/, '').matchAll(/\[([\w-]+)/g)) navn.add(m[1]!)
    }
    expect(navn).toContain(DRAG)
    const egne = [...navn].filter((n) => !FELLES_PA_DOKUMENTET.includes(n))
    expect(egne.length).toBeGreaterThan(0)
    const utenfor = filer('src', /\.(tsx?|css)$/).filter((f) => !f.startsWith('src/personal/') && !f.startsWith('src/__tests__/'))
    expect(utenfor.length).toBeGreaterThan(100)
    const funn = utenfor.flatMap((fil) => {
      const kilde = readFileSync(fil, 'utf8')
      return egne.filter((n) => new RegExp(`${n}(?![\\w-])`).test(kilde)).map((n) => `${fil}: ${n}`)
    })
    expect(funn).toEqual([])
  })
})
