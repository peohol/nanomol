/**
 * Ingen stilark lekker ut over sin egen del av appen (#846, #1082).
 *
 * Appen har vanlig, global CSS: et stilark som er lastet, gjelder hele
 * dokumentet ut økten. Det har gått bra fordi nesten alle velgere begynner
 * med en klasse som hører til komponenten. To ganger har et områdes stilark
 * truffet felles kode med en velger som begynte med et attributt felles kode
 * også setter: `[data-flyttes]` tonet ned detaljkortene på fagsidene (#846),
 * og `[data-drar]` skjulte musepekeren når kanten på chatmenyen ble dratt
 * etter et besøk i Personal-kalenderen (#1084).
 *
 * Testen vokter regelen generelt:
 *
 * - **Et områdes stilark** (Personal, Verktøy) skal begynne hver velger med en
 *   klasse som er områdets egen, ikke en felles klasse. Unntaket er velgere
 *   for selve dokumentet (`:root`, `html`): de kan sette variabler, eller
 *   gjelde mens en tilstand bare området selv setter (et eget attributt eller
 *   en egen klasse) står på dokumentet, som en gest i kalenderen.
 * - **Et felles stilark** skal begynne hver velger med en klasse eller en
 *   tilstand på dokumentet. `base.css` og `tokens.css` er grunnstilen og står
 *   utenfor.
 *
 * Felles attributter og klasser finnes fra kilden: attributtene felles kode
 * og dra-og-slipp-biblioteket setter, og klassene i de felles stilarkene.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ankerklasser, erDokumentrot, krav, nevnte, sammensatte, stilregler, velgerliste, type Krav, type Stilregel } from './hjelp/stilark'

/**
 * Områdene som har egne stilark: mappene med koden deres, og stilark utenfor
 * dem (stier under `src/`). Et stilark i en av mappene hører også til området.
 */
const OMRADER = [
  { navn: 'Personal', kode: ['personal/'], stilark: [] },
  { navn: 'Verktøy', kode: ['verktoy/', 'components/verktoy/'], stilark: ['styles/verktoy.css'] },
] as const

/** Grunnstilen, som bevisst gjelder hele dokumentet. */
const GRUNNSTIL = new Set(['styles/base.css', 'styles/tokens.css'])

/**
 * Velgere som bevisst gjelder overalt, med grunnen. Listen skal ikke vokse:
 * avgrens heller velgeren.
 */
const UNNTAK: Record<string, string> = {
  // Dra-og-slipp-biblioteket (`@peohol/smett`) setter attributtene i alle
  // sorterbare lister, og utseendet under draget skal være likt i alle.
  'styles/sortering.css: [data-dnd-container][data-dnd-over]': 'felles utseende for dra og slipp',
  'styles/sortering.css: [data-dnd-id][data-dnd-dragging]': 'felles utseende for dra og slipp',
  'styles/sortering.css: [data-dnd-container] > [data-dnd-placeholder]': 'felles utseende for dra og slipp',
  'styles/sortering.css: [data-dnd-container] > [data-dnd-placeholder] > *': 'felles utseende for dra og slipp',
  // Et ikon står i mørk utgave i alt som er merket mørkt, også innenfor en lys side.
  "styles/ikon.css: [data-tema='moerkt'] .ikon": 'ikonene følger mørk tone der den står',
  // Høyden følger innholdet i alle tekstfelt, også de som ikke er rik tekst.
  'styles/skjema.css: :is(.rikteksteditor__tekst, textarea)': 'alle tekstfelt vokser med innholdet',
}

/**
 * Velgere i områdenes stilark som bryter regelen, og som eieren retter
 * (overlevert i saken). Testen feiler når en av dem er rettet, så lista
 * krymper: fjern linjen i samme endring.
 */
const KJENTE_BRUDD: Record<string, string> = {
  // Personal (#1084): idéenes statusmerke og forslagenes tidslinje får kalenderens utseende når kalenderen er lastet.
  'personal/kalender/visninger/visninger.css: .statusmerke': '#1084',
  'personal/kalender/visninger/visninger.css: .statusmerke [data-anim]': '#1084',
  'personal/kalender/visninger/visninger.css: .tidslinje': '#1084',
  // Personal (#1084): treffer alle felles knapper med `data-retning='forrige'`.
  "personal/kalender/kalender.css: :where(.knapp, .ikonknapp)[data-retning='forrige'] .ikon": '#1084',
  // Verktøy (#1085): en utskrift av hvilken som helst side blir blank når Verktøy har vært åpnet i økten.
  'styles/verktoy.css: body *': '#1085',
  // Verktøy (#1085): samme klassenavn som forslagenes og kalenderens tidslinje.
  'styles/verktoy.css: .tidslinje': '#1085',
  'styles/verktoy.css: .tidslinje .tidslinje__navn--utskrift': '#1085',
}

const filer = (mappe: string, slutt: RegExp) =>
  readdirSync(mappe, { recursive: true, encoding: 'utf8' })
    .filter((f) => slutt.test(f))
    .map((f) => f.replaceAll('\\', '/'))

const omradeFor = (fil: string) => OMRADER.find((o) => [...o.kode, ...o.stilark].some((sti) => fil.startsWith(sti)))
const erOmradekode = (fil: string) => OMRADER.some((o) => o.kode.some((k) => fil.startsWith(k)))

const stilark = filer('src', /\.css$/)
const regler = new Map(stilark.map((fil) => [fil, stilregler(readFileSync(`src/${fil}`, 'utf8'))]))

/** `data-`attributtene felles kode og biblioteket kan sette (`dataset.fooBar` er `data-foo-bar`). */
function attributterI(tekst: string): string[] {
  const direkte = [...tekst.matchAll(/data-[a-z][a-z0-9-]*[a-z0-9]/g)].map((m) => m[0])
  const datasett = [...tekst.matchAll(/dataset\.([a-zA-Z]+)/g)].map((m) => `data-${m[1]!.replace(/[A-Z]/g, (b) => `-${b.toLowerCase()}`)}`)
  return [...direkte, ...datasett]
}
const felleskode = filer('src', /\.tsx?$/).filter((f) => !f.startsWith('__tests__/') && !erOmradekode(f))
const FELLES_ATTRIBUTTER = new Set([
  ...felleskode.flatMap((f) => attributterI(readFileSync(`src/${f}`, 'utf8'))),
  ...filer('node_modules/@peohol/smett/dist', /\.js$/).flatMap((f) =>
    attributterI(readFileSync(`node_modules/@peohol/smett/dist/${f}`, 'utf8')),
  ),
])

const klasserI = (r: Stilregel[]) => r.flatMap((regel) => velgerliste(regel.velger).flatMap((v) => sammensatte(v).flatMap((s) => nevnte(s).klasser)))
const FELLES_KLASSER = new Set([...regler].filter(([fil]) => !omradeFor(fil)).flatMap(([, r]) => klasserI(r)))
/** Klassene som er felles eller hører til et annet område enn `omrade`: dem kan ikke området bygge på. */
const fremmedeKlasser = new Map(
  OMRADER.map((omrade) => [
    omrade,
    new Set([...FELLES_KLASSER, ...[...regler].filter(([fil]) => omradeFor(fil) && omradeFor(fil) !== omrade).flatMap(([, r]) => klasserI(r))]),
  ]),
)

/** Det velgeren `v` i stilarket `fil` bryter, eller `null`. */
function brudd(fil: string, v: string, egenskaper: string[]): string | null {
  const deler = sammensatte(v)
  const forsteIkkeRot = deler.findIndex((d) => !erDokumentrot(d))
  const rot = deler.slice(0, forsteIkkeRot === -1 ? deler.length : forsteIkkeRot)
  const resten = deler.slice(rot.length)
  const omrade = omradeFor(fil)
  if (!omrade) {
    if (resten.length === 0) return null
    return ankerklasser(resten[0]!).length > 0 || resten[0]!.startsWith('#') ? null : 'begynner ikke med en klasse'
  }
  const fremmede = fremmedeKlasser.get(omrade)!
  const egenKlasse = (k: Krav) => k.klasser.some((c) => !fremmede.has(c))
  const egetAttributt = (k: Krav) => k.attributter.some((a) => !FELLES_ATTRIBUTTER.has(a))
  // Hver måte velgeren kan treffe på, må kreve noe eget; det i `:not(…)` krever ingenting.
  if (rot.some((r) => krav(r, { medHas: true }).every((k) => egenKlasse(k) || egetAttributt(k)))) return null
  if (resten.length === 0) {
    return egenskaper.every((e) => e.startsWith('--')) ? null : `setter mer enn variabler på dokumentet uten en tilstand ${omrade.navn} eier`
  }
  const anker = ankerklasser(resten[0]!)
  // En egen klasse, eller en felles klasse med et attributt bare området setter (`.avkryssing[data-mangler]`).
  if (krav(resten[0]!).every((k) => egenKlasse(k) || (k.klasser.length > 0 && egetAttributt(k)))) return null
  return anker.length === 0 ? `begynner ikke med en klasse ${omrade.navn} eier` : `begynner med en klasse som ikke er ${omrade.navn} sin (${anker.join(', ')})`
}

const funn = [...regler]
  .filter(([fil]) => !GRUNNSTIL.has(fil))
  .flatMap(([fil, r]) =>
    r.flatMap((regel) =>
      velgerliste(regel.velger).flatMap((v) => {
        const grunn = brudd(fil, v, regel.egenskaper)
        return grunn ? [{ nokkel: `${fil}: ${v.replace(/\s+/g, ' ')}`, grunn }] : []
      }),
    ),
  )

describe('stilarkene holder seg innenfor sin del av appen', () => {
  it('finner stilarkene, felles kode og attributtene som har lekket før', () => {
    expect(stilark.length).toBeGreaterThan(50)
    expect(stilark.filter((f) => omradeFor(f)).length).toBeGreaterThan(10)
    // Attributtene bak #846 og #1084, og ett fra dra-og-slipp-biblioteket.
    for (const a of ['data-flyttes', 'data-apen', 'data-drar', 'data-dnd-placeholder']) expect(FELLES_ATTRIBUTTER, a).toContain(a)
    expect(FELLES_KLASSER).toContain('knapp')
  })

  it('har ingen velger som treffer det felles kode setter, utenom de navngitte unntakene', () => {
    const nye = funn.filter((f) => !(f.nokkel in UNNTAK) && !(f.nokkel in KJENTE_BRUDD)).map((f) => `${f.nokkel} — ${f.grunn}`)
    expect(nye).toEqual([])
  })

  it('har bare unntak og kjente brudd som fortsatt står', () => {
    const nokler = new Set(funn.map((f) => f.nokkel))
    expect(Object.keys({ ...UNNTAK, ...KJENTE_BRUDD }).filter((n) => !nokler.has(n))).toEqual([])
  })

  it('fanger en uavgrenset velger i et områdes stilark (som `[data-drar]`)', () => {
    expect(brudd('personal/kalender/flytting/flytting.css', '[data-drar] *', ['cursor'])).not.toBeNull()
    expect(brudd('personal/kalender/flytting/flytting.css', '[data-flyttes]', ['opacity'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':where(.knapp)[data-retning] .ikon', ['rotate'])).not.toBeNull()
    expect(brudd('styles/verktoy.css', 'body *', ['visibility'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root[data-tema] .knapp', ['color'])).not.toBeNull()
    // Samme klasse i to områder: Verktøy og Personal kan begge være lastet.
    expect(brudd('styles/verktoy.css', '.kalender', ['color'])).not.toBeNull()
    expect(brudd('styles/flater.css', 'details[open] > .detalj__kropp', ['grid-template-rows'])).not.toBeNull()
    // Hver gren i en liste må være avgrenset, ikke bare én (#1175).
    expect(brudd('personal/kalender/kalender.css', ':where(.tone-green, .knapp)', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':is(.tone-green, .knapp) .ikon', ['color'])).not.toBeNull()
    // Det som står i `:not(…)`, avgrenser ikke (#1175).
    expect(brudd('personal/kalender/kalender.css', ':root:not([data-eget]) *', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', 'html:not(.tone-green) .knapp', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', '.knapp:not([data-eget])', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', '.knapp:not(:is(.tone-green))', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root:has(:is(.knapp, .kalender)) .skuff', ['color'])).not.toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root:has(.knapp:not(.kalender)) .skuff', ['color'])).not.toBeNull()
    // Et stilark i områdets kodemappe hører til området.
    expect(brudd('components/verktoy/_k.css', '.knapp', ['color'])).not.toBeNull()
  })

  it('godtar velgere som er avgrenset', () => {
    expect(brudd('personal/kalender/kalender.css', ':where(.kalender) [data-flytt]', ['outline'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root[data-tema="moerkt"]', ['--kal-flate'])).toBeNull()
    expect(brudd('personal/kalender/flytting/flytting.css', ':where(:root)[data-kalenderdrag] *', ['cursor'])).toBeNull()
    expect(brudd('styles/flater.css', '.detalj[open] > .detalj__kropp', ['grid-template-rows'])).toBeNull()
    expect(brudd('styles/chat.css', ':root[data-chatmeny="apen"]', ['--x'])).toBeNull()
    expect(brudd('styles/verktoy.css', '.avkryssing[data-mangler]', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', '.tone-green:where(.knapp, .ikonknapp)', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':where(.tone-green, .kalender) .ikon', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root:has(.kalender) .knapp', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root:has(> body .kalender) .knapp', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', ':root:has(.kalender dialog[open]) .knapp', ['color'])).toBeNull()
    expect(brudd('personal/kalender/kalender.css', '.kalender:not(.knapp)', ['color'])).toBeNull()
  })
})
