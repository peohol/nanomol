/**
 * Rikteksten på stoffsidene: formen den lagres på, og det som kan
 * leses ut av den.
 *
 * Teksten lagres som et ProseMirror-dokument i JSON — samme form som editoren
 * (TipTap, som i Slaids) arbeider med, og samme form som referansesystemet
 * leter etter siteringer i. Formateringen er bevisst begrenset: fet, kursiv,
 * understreking, senket og hevet skrift, kode, overskrifter i to nivåer,
 * sitater, punktlister, nummererte lister, skillelinjer, lenker,
 * referanser, direktelenker (lenkebrikker til en diskusjon, en idé eller en
 * kommentar, se `src/direktelenker/`), konsentrasjoner (tall med enhet som
 * vises i måleenheten leseren har valgt, se `src/enheter/konsentrasjon.ts`)
 * og figurer (SVG på en egen linje, med en valgfri bildetekst, se `svg.ts`).
 * Fontstørrelse, farger og justering finnes ikke; vanlig fritekst er
 * venstrejustert og ser lik ut overalt.
 *
 * Alt som leses fra databasen, går gjennom {@link rensDokument} før det vises.
 * Det som ikke er på lista over tillatte noder og merker, blir ikke vist som
 * formatering — teksten i det beholdes — og lenker må være nettadresser.
 * En figur renses etter tillatt-listen i `svg.ts`; kan den ikke brukes, står
 * bildeteksten igjen som et avsnitt. Figurene hører til fagsidene: andre
 * tekster renses med `figurer: false`, og der blir bildeteksten et avsnitt.
 */
import { lesLenkemal } from '../direktelenker/mal'
import { FORBINDELSESNOKKEL, lesTekstkonsentrasjon } from '../enheter/konsentrasjon'
import { SITERING } from './referanser'
import { FIGURNODE, figurattributter, lesFigurbredde, rensSvg, type Svgutfall } from './svg'

export interface Tekstmerke {
  type: string
  attrs?: Record<string, unknown>
}

export interface Riktekstnode {
  type: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: Tekstmerke[]
  content?: Riktekstnode[]
}

/** Et helt dokument: `{ type: 'doc', content: [...] }`. */
export interface Riktekstdokument extends Riktekstnode {
  type: 'doc'
}

/** Nodene som kan stå i en riktekst. Navnene er TipTaps. */
export const NODER = {
  dokument: 'doc',
  avsnitt: 'paragraph',
  overskrift: 'heading',
  skillelinje: 'horizontalRule',
  sitat: 'blockquote',
  tekst: 'text',
  linjeskift: 'hardBreak',
  punktliste: 'bulletList',
  nummerertListe: 'orderedList',
  listepunkt: 'listItem',
  sitering: SITERING,
  direktelenke: 'direktelenke',
  konsentrasjon: 'konsentrasjon',
  /** En SVG-figur (`attrs.svg`) på en egen linje, med nøyaktig én `figurtekst`. */
  figur: FIGURNODE,
  /** Bildeteksten under en figur: tekst, siteringer og det andre som kan stå i et avsnitt. Kan være tom. */
  figurtekst: 'figurtekst',
} as const

/** Merkene tekst kan ha. Navnene er TipTaps. */
export const MERKER = {
  fet: 'bold',
  kursiv: 'italic',
  understreket: 'underline',
  senket: 'subscript',
  hevet: 'superscript',
  kode: 'code',
  lenke: 'link',
} as const

/** Overskriftsnivåene teksten kan ha: 1 er den største. */
export const OVERSKRIFTSNIVAER = [1, 2] as const
export type Overskriftsniva = (typeof OVERSKRIFTSNIVAER)[number]

/** Attributtet overskriftene vises med, så nivået kan leses tilbake og styles uansett element. */
export const OVERSKRIFTSATTRIBUTT = 'data-niva'

/**
 * Elementet en overskrift på `niva` vises som når teksten står under en
 * overskrift på nivå `over`: nivå 1 er ett nivå under den, så strukturen
 * henger sammen for skjermlesere.
 */
export function overskriftselement(over: number, niva: Overskriftsniva): `h${1 | 2 | 3 | 4 | 5 | 6}` {
  return `h${Math.min(Math.max(over, 0) + niva, 6) as 1 | 2 | 3 | 4 | 5 | 6}`
}

/** Overskriftsnivået i nodens `attrs`. Et dypere nivå enn de som finnes, blir det dypeste; noe ugyldig blir nivå 1. */
export function overskriftsniva(attrs: unknown): Overskriftsniva {
  const niva = Number(erObjekt(attrs) ? attrs.level : undefined)
  return OVERSKRIFTSNIVAER.filter((n) => n <= niva).pop() ?? OVERSKRIFTSNIVAER[0]
}

const TILLATTE_NODER = new Set<string>(Object.values(NODER))
const TILLATTE_MERKER = new Set<string>(Object.values(MERKER))

/** Nodene som inneholder blokker; tekst som havner rett i dem, pakkes i et avsnitt. */
const BLOKKBEHOLDERE = new Set<string>([NODER.dokument, NODER.listepunkt, NODER.sitat])
const LISTER = new Set<string>([NODER.punktliste, NODER.nummerertListe])

/** Et tomt dokument: ett tomt avsnitt, slik editoren lager det. */
export function tomtDokument(): Riktekstdokument {
  return { type: 'doc', content: [{ type: NODER.avsnitt }] }
}

/** Sant for en nettadresse lenker kan peke på. */
export function erTrygLenke(verdi: unknown): verdi is string {
  return typeof verdi === 'string' && /^https?:\/\/\S+$/i.test(verdi.trim())
}

function erObjekt(verdi: unknown): verdi is Record<string, unknown> {
  return typeof verdi === 'object' && verdi !== null && !Array.isArray(verdi)
}

function rensMerker(merker: unknown): Tekstmerke[] | undefined {
  if (!Array.isArray(merker)) return undefined
  const rensede = merker.flatMap((merke): Tekstmerke[] => {
    if (!erObjekt(merke) || typeof merke.type !== 'string' || !TILLATTE_MERKER.has(merke.type)) return []
    if (merke.type !== MERKER.lenke) return [{ type: merke.type }]
    const href = erObjekt(merke.attrs) ? merke.attrs.href : undefined
    return erTrygLenke(href) ? [{ type: MERKER.lenke, attrs: { href: href.trim() } }] : []
  })
  return rensede.length > 0 ? rensede : undefined
}

/** Lengste navn en lenkebrikke lagres med. */
export const LENKEETIKETT_MEST = 300

/**
 * En lenkebrikke: målet og navnet den fikk da den ble satt inn. Peker den
 * ikke på noe gyldig, blir navnet stående som tekst.
 */
function rensDirektelenke(attrs: unknown): Riktekstnode[] {
  const raa = erObjekt(attrs) && typeof attrs.etikett === 'string' ? attrs.etikett.replace(/\s+/g, ' ').trim() : ''
  const etikett = raa.slice(0, LENKEETIKETT_MEST)
  const mal = lesLenkemal(attrs)
  if (!mal) return etikett ? [{ type: NODER.tekst, text: etikett }] : []
  return [{ type: NODER.direktelenke, attrs: { ...mal, etikett } }]
}

/**
 * En merket konsentrasjon: tallet og enheten som i kilden, og forbindelsen.
 * Kan den ikke leses som en konsentrasjon OUSFAR kan regne om, blir den
 * stående som vanlig tekst.
 */
function rensKonsentrasjon(attrs: unknown): Riktekstnode[] {
  const felt = (navn: string) => (erObjekt(attrs) && typeof attrs[navn] === 'string' ? attrs[navn].trim() : '')
  const verdi = felt('verdi')
  const enhet = felt('enhet')
  const forbindelse = FORBINDELSESNOKKEL.test(felt('forbindelse')) ? felt('forbindelse') : null
  if (lesTekstkonsentrasjon({ verdi, enhet })) return [{ type: NODER.konsentrasjon, attrs: { verdi, enhet, forbindelse } }]
  const tekst = [verdi, enhet].filter(Boolean).join(' ')
  return tekst ? [{ type: NODER.tekst, text: tekst }] : []
}

function siteringsider(attrs: unknown): string[] {
  const ider = erObjekt(attrs) ? attrs.referanser : undefined
  return Array.isArray(ider) ? [...new Set(ider.filter((id): id is string => typeof id === 'string'))] : []
}

/**
 * Nodene i `innhold`, renset. En node som ikke er tillatt, erstattes av
 * innholdet sitt, så teksten i den ikke går tapt.
 */
/** Hva en riktekst kan ha i tillegg til det alle har. */
interface Rensevalg {
  /** Figurer (SVG); bare på fagsidene. */
  figurer: boolean
}

function rensInnhold(innhold: unknown, valg: Rensevalg): Riktekstnode[] {
  if (!Array.isArray(innhold)) return []
  return innhold.flatMap((node): Riktekstnode[] => {
    if (!erObjekt(node) || typeof node.type !== 'string') return []

    if (node.type === NODER.tekst) {
      if (typeof node.text !== 'string' || node.text === '') return []
      const marks = rensMerker(node.marks)
      return [{ type: NODER.tekst, text: node.text, ...(marks && { marks }) }]
    }
    if (node.type === NODER.sitering) {
      const referanser = siteringsider(node.attrs)
      return referanser.length > 0 ? [{ type: SITERING, attrs: { referanser } }] : []
    }
    if (node.type === NODER.direktelenke) return rensDirektelenke(node.attrs)
    if (node.type === NODER.konsentrasjon) return rensKonsentrasjon(node.attrs)
    if (node.type === NODER.linjeskift || node.type === NODER.skillelinje) return [{ type: node.type }]
    if (node.type === NODER.figur) return rensFigur(node, valg)
    if (!TILLATTE_NODER.has(node.type) || node.type === NODER.dokument) return rensInnhold(node.content, valg)

    const content = rensInnhold(node.content, valg)
    if (LISTER.has(node.type)) {
      const punkter = content.filter((n) => n.type === NODER.listepunkt)
      return punkter.length > 0 ? [{ type: node.type, content: punkter }] : []
    }
    if (BLOKKBEHOLDERE.has(node.type)) return [{ type: node.type, content: blokker(content) }]
    // Et avsnitt og en overskrift inneholder bare tekstnivå; en bildetekst utenfor en figur blir et avsnitt.
    const tekstniva = tekstnivaI(content)
    return [
      {
        type: node.type === NODER.figurtekst ? NODER.avsnitt : node.type,
        ...(node.type === NODER.overskrift && { attrs: { level: overskriftsniva(node.attrs) } }),
        ...(tekstniva.length > 0 && { content: tekstniva }),
      },
    ]
  })
}

/** Tekstnivået i nodene, med tekstnivået i blokker som ikke kan stå der, løftet opp. */
function tekstnivaI(noder: Riktekstnode[]): Riktekstnode[] {
  return noder.flatMap((n) => (erTekstniva(n) ? [n] : (n.content ?? []).filter(erTekstniva)))
}

/**
 * En figur: SVG-en renset, og bildeteksten. Bildeteksten kan stå i en
 * `figurtekst` eller, som agentene kan skrive den, rett i figuren. Kan
 * figuren ikke brukes, står bildeteksten igjen som et avsnitt.
 */
function rensFigur(node: Record<string, unknown>, valg: Rensevalg): Riktekstnode[] {
  const svg: Svgutfall = valg.figurer ? rensSvg(erObjekt(node.attrs) ? node.attrs.svg : undefined) : { ok: false, feil: '' }
  const tekst = tekstnivaI(rensInnhold(node.content, valg).flatMap((n) => (n.type === NODER.avsnitt ? (n.content ?? []) : [n])))
  const innhold = tekst.length > 0 ? { content: tekst } : {}
  if (!svg.ok) return tekst.length > 0 ? [{ type: NODER.avsnitt, ...innhold }] : []
  const bredde = erObjekt(node.attrs) ? (lesFigurbredde(node.attrs.bredde) ?? null) : null
  return [{ type: NODER.figur, attrs: figurattributter(svg.svg, bredde), content: [{ type: NODER.figurtekst, ...innhold }] }]
}

function erTekstniva(node: Riktekstnode): boolean {
  return (
    node.type === NODER.tekst ||
    node.type === NODER.sitering ||
    node.type === NODER.direktelenke ||
    node.type === NODER.konsentrasjon ||
    node.type === NODER.linjeskift
  )
}

/** Blokker for en blokkbeholder: løs tekst samles i avsnitt, og beholderen er aldri tom. */
function blokker(innhold: Riktekstnode[]): Riktekstnode[] {
  const resultat: Riktekstnode[] = []
  let lose: Riktekstnode[] = []
  const tom = () => {
    if (lose.length > 0) resultat.push({ type: NODER.avsnitt, content: lose })
    lose = []
  }
  for (const node of innhold) {
    if (erTekstniva(node)) lose.push(node)
    else {
      tom()
      resultat.push(node)
    }
  }
  tom()
  return resultat.length > 0 ? resultat : [{ type: NODER.avsnitt }]
}

/**
 * Et dokument fra databasen eller editoren, renset til det som kan vises.
 * Alt som ikke er et dokument, blir et tomt dokument. Med `figurer: false`
 * (tekstene utenfor fagsidene) blir en figur bildeteksten sin, som et avsnitt.
 */
export function rensDokument(verdi: unknown, { figurer = true }: Partial<Rensevalg> = {}): Riktekstdokument {
  if (!erObjekt(verdi) || verdi.type !== NODER.dokument) return tomtDokument()
  return { type: 'doc', content: blokker(rensInnhold(verdi.content, { figurer })) }
}

/** Sant når dokumentet verken har tekst, siteringer, lenkebrikker, konsentrasjoner eller figurer. */
export function erTomt(dokument: Riktekstnode): boolean {
  if (dokument.type === NODER.tekst) return !dokument.text?.trim()
  if (dokument.type === NODER.sitering || dokument.type === NODER.direktelenke || dokument.type === NODER.konsentrasjon || dokument.type === NODER.figur) return false
  return (dokument.content ?? []).every(erTomt)
}

/**
 * Teksten i dokumentet uten formatering, med blokkene på hver sin linje.
 * Siteringene er ikke tekst og utelates, og en figur er bildeteksten sin; en lenkebrikke er navnet sitt, og en
 * konsentrasjon tallet og enheten som i kilden, eller slik `konsentrasjon`
 * skriver den (i leserens måleenhet, i oppsummeringene). Brukes av søket.
 */
export function klartekst(dokument: Riktekstnode, konsentrasjon: Konsentrasjonsskriver = konsentrasjonstekst): string {
  if (dokument.type === NODER.tekst) return dokument.text ?? ''
  if (dokument.type === NODER.konsentrasjon) return konsentrasjon(dokument.attrs)
  if (dokument.type === NODER.direktelenke) return typeof dokument.attrs?.etikett === 'string' ? dokument.attrs.etikett : ''
  if (dokument.type === NODER.linjeskift) return '\n'
  const deler = (dokument.content ?? []).map((n) => klartekst(n, konsentrasjon))
  return BLOKKBEHOLDERE.has(dokument.type) || LISTER.has(dokument.type) ? deler.filter(Boolean).join('\n') : deler.join('')
}

/** Skriver en konsentrasjon i teksten (attributtene til noden) som tekst. */
export type Konsentrasjonsskriver = (attrs: unknown) => string

/** En konsentrasjon som tekst, med tallet og enheten som i kilden: «50–200 nmol/L». */
export function konsentrasjonstekst(attrs: unknown): string {
  if (!erObjekt(attrs)) return ''
  return [attrs.verdi, attrs.enhet].filter((d): d is string => typeof d === 'string' && d !== '').join(' ')
}

/**
 * Nodene av typen `type` i et dokument, eller hvor som helst i data med
 * dokumenter i (som kortene på en side), i rekkefølgen de står og slik de er
 * lagret: `finnNoder(elementer, NODER.konsentrasjon)`.
 */
export function finnNoder(verdi: unknown, type: string): Riktekstnode[] {
  if (Array.isArray(verdi)) return verdi.flatMap((v) => finnNoder(v, type))
  if (!erObjekt(verdi)) return []
  if (verdi.type === type) return [verdi as unknown as Riktekstnode]
  return Object.values(verdi).flatMap((v) => finnNoder(v, type))
}
