/**
 * Teksten i en nanomelding (docs/nanomeldinger.md, «Teksten»): én linje ren
 * tekst, med formateringen som spenn ved siden av (`Formatspenn`, i
 * Unicode-kodepunkter). Her gjøres det skrivefeltet har (et ProseMirror-
 * dokument med ett avsnitt) om til den formen og tilbake, og teksten deles i
 * biter visningen tegner. Ingen HTML leses eller lages noe sted: en melding
 * kan derfor aldri bære med seg noe annet enn tekst, fire slags formatering
 * og adresser som begynner med http eller https.
 */
import { erNanolenke, type Formatspenn, type Formattype } from './modell'

/** Merkene i skrivefeltet, og typen de lagres som. */
const MERKETYPER: Readonly<Record<string, Formattype>> = { bold: 'f', italic: 'k', strike: 's', link: 'l' }
const MERKENAVN: Readonly<Record<Formattype, string>> = { f: 'bold', k: 'italic', s: 'strike', l: 'link' }

/** Et merke på en tekstnode i skrivefeltet. */
export interface Merke {
  type: string
  attrs?: Record<string, unknown>
}

/** En node i skrivefeltets dokument, slik TipTap gir det som JSON. */
export interface Tekstnode {
  type?: string
  text?: string
  marks?: Merke[]
  content?: Tekstnode[]
}

/** Det som sendes: teksten og spennene i den. */
export interface Nanotekst {
  tekst: string
  format: Formatspenn[]
}

/** Linjeskift, tabulatorer og linjeskilletegn, som blir mellomrom. */
const LINJESKIFT = /[\t\n\v\f\r\u0085\u2028\u2029]+/g
/** Styretegn og tegnene som snur skriveretningen, som databasen avviser. */
// eslint-disable-next-line no-control-regex
const UBRUKELIGE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g

/** Lengden i Unicode-kodepunkter, slik databasen teller tegnene. */
export function lengde(tekst: string): number {
  let n = 0
  for (const _ of tekst) n += 1
  return n
}

/** Teksten på én linje: linjeskift blir mellomrom, og tegn som ikke kan brukes, tas bort. */
export function enLinje(tekst: string): string {
  return tekst.replace(LINJESKIFT, ' ').replace(UBRUKELIGE, '')
}

/** Adressen slik den lagres: med https foran når den mangler, eller `null` når den ikke kan brukes. */
export function lenkeadresse(skrevet: string): string | null {
  const t = skrevet.trim()
  if (t === '') return null
  const url = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`
  if (!erNanolenke(url)) return null
  try {
    return new URL(url).hostname.includes('.') || new URL(url).hostname === 'localhost' ? url : null
  } catch {
    return null
  }
}

const sammeSpenn = (a: Formatspenn, b: Formatspenn) => a.t === b.t && a.url === b.url

/**
 * Teksten og spennene i skrivefeltets dokument. Tomrom i endene tas bort, og
 * spennene følger med. Merker feltet ikke skal ha, og lenker som ikke er til
 * http eller https, faller bort.
 */
export function fraDokument(dokument: Tekstnode | null | undefined): Nanotekst {
  let tekst = ''
  let posisjon = 0
  const spenn: Formatspenn[] = []
  /** Det siste spennet av hver slag, så tekst som står inntil hverandre med samme merke, blir ett spenn. */
  const apne = new Map<string, Formatspenn>()

  const les = (node: Tekstnode) => {
    if (node.type === 'hardBreak') return leggTil(' ', [])
    if (typeof node.text === 'string') return leggTil(enLinje(node.text), node.marks ?? [])
    const barn = node.content ?? []
    barn.forEach((b, i) => {
      // Skulle dokumentet ha flere avsnitt (innliming), står de etter hverandre med mellomrom.
      if (i > 0 && b.type === 'paragraph') leggTil(' ', [])
      les(b)
    })
  }

  const leggTil = (bit: string, merker: Merke[]) => {
    const n = lengde(bit)
    if (n === 0) return
    for (const merke of merker) {
      const t = MERKETYPER[merke.type]
      if (!t) continue
      const url = t === 'l' ? merke.attrs?.href : undefined
      if (t === 'l' && !erNanolenke(url)) continue
      const nytt: Formatspenn = t === 'l' ? { t, fra: posisjon, til: posisjon + n, url: url as string } : { t, fra: posisjon, til: posisjon + n }
      const forrige = apne.get(t)
      if (forrige && forrige.til === posisjon && sammeSpenn(forrige, nytt)) forrige.til = nytt.til
      else {
        spenn.push(nytt)
        apne.set(t, nytt)
      }
    }
    tekst += bit
    posisjon += n
  }

  if (dokument) les(dokument)

  // Tomrom i endene bort, og spennene flyttet etter.
  const foran = lengde(tekst) - lengde(tekst.trimStart())
  const ren = tekst.trim()
  const slutt = lengde(ren)
  const format = spenn
    .map((s) => ({ ...s, fra: Math.max(0, s.fra - foran), til: Math.min(slutt, s.til - foran) }))
    .filter((s) => s.til > s.fra)
    .sort((a, b) => a.fra - b.fra || a.til - b.til || a.t.localeCompare(b.t))
  return { tekst: ren, format }
}

/** Grensene (i kodepunkter) der formateringen skifter, med teksten delt etter dem. */
function deler(tekst: string, format: readonly Formatspenn[]): { tekst: string; fra: number; til: number }[] {
  const tegn = [...tekst]
  const grenser = new Set([0, tegn.length])
  for (const s of format) {
    if (s.fra < tegn.length) grenser.add(Math.max(0, s.fra))
    grenser.add(Math.min(tegn.length, s.til))
  }
  const sortert = [...grenser].sort((a, b) => a - b)
  return sortert.slice(0, -1).map((fra, i) => ({ tekst: tegn.slice(fra, sortert[i + 1]).join(''), fra, til: sortert[i + 1]! }))
}

/** Skrivefeltets dokument for en melding som skal endres. */
export function tilDokument({ tekst, format }: Nanotekst): Tekstnode {
  const content = deler(tekst, format)
    .filter((d) => d.tekst !== '')
    .map((d): Tekstnode => {
      const marks = format
        .filter((s) => s.fra <= d.fra && s.til >= d.til)
        .map((s): Merke => (s.t === 'l' ? { type: MERKENAVN.l, attrs: { href: s.url } } : { type: MERKENAVN[s.t] }))
      return marks.length ? { type: 'text', text: d.tekst, marks } : { type: 'text', text: d.tekst }
    })
  return { type: 'doc', content: [content.length ? { type: 'paragraph', content } : { type: 'paragraph' }] }
}

/** Et tomt dokument. */
export const TOMT_DOKUMENT: Tekstnode = { type: 'doc', content: [{ type: 'paragraph' }] }

/** En bit av teksten med formateringen den har. */
export interface Tekstbit {
  tekst: string
  fet?: true
  kursiv?: true
  strek?: true
  /** Adressen når biten er en lenke: fra formateringen, eller en adresse som står skrevet ut i teksten. */
  url?: string
  /** Lenken står skrevet ut som adresse i teksten (ikke som lenket tekst). */
  utskrevet?: true
}

/** Adresser skrevet rett i teksten. Tegn som avslutter en setning, hører ikke med. */
const ADRESSE = /https?:\/\/[^\s<>"'`\\]+/gi
const SLUTTEGN = /[.,;:!?)\]}»”’]+$/

/** Deler en bit uten lenke der det står adresser i den. */
function medAdresser(bit: Tekstbit): Tekstbit[] {
  const ut: Tekstbit[] = []
  let sist = 0
  for (const treff of bit.tekst.matchAll(ADRESSE)) {
    const url = treff[0].replace(SLUTTEGN, '')
    if (!erNanolenke(url)) continue
    const start = treff.index
    if (start > sist) ut.push({ ...bit, tekst: bit.tekst.slice(sist, start) })
    ut.push({ ...bit, tekst: url, url, utskrevet: true })
    sist = start + url.length
  }
  if (sist === 0) return [bit]
  if (sist < bit.tekst.length) ut.push({ ...bit, tekst: bit.tekst.slice(sist) })
  return ut
}

/**
 * Teksten delt i biter med lik formatering, i rekkefølge. Spenn utenfor
 * teksten og lenker som ikke kan åpnes, overses; den første lenken vinner der
 * to ligger over hverandre. Adresser som står skrevet i teksten, blir lenker.
 */
export function tekstbiter(tekst: string, format: readonly Formatspenn[] = []): Tekstbit[] {
  const gyldige = format.filter((s) => s.fra >= 0 && s.til > s.fra && (s.t !== 'l' || erNanolenke(s.url)))
  const biter = deler(tekst, gyldige)
    .filter((d) => d.tekst !== '')
    .map((d): Tekstbit => {
      const har = (t: Formattype) => gyldige.find((s) => s.t === t && s.fra <= d.fra && s.til >= d.til)
      const lenke = har('l')
      return {
        tekst: d.tekst,
        ...(har('f') && { fet: true }),
        ...(har('k') && { kursiv: true }),
        ...(har('s') && { strek: true }),
        ...(lenke?.url && { url: lenke.url }),
      }
    })
  const ut: Tekstbit[] = []
  for (const bit of biter.flatMap((b) => (b.url ? [b] : medAdresser(b)))) {
    const forrige = ut.at(-1)
    // En lenke over flere biter (fet midt i lenketeksten) er fortsatt flere biter; lik formatering slås sammen.
    if (
      forrige &&
      forrige.url === bit.url &&
      forrige.fet === bit.fet &&
      forrige.kursiv === bit.kursiv &&
      forrige.strek === bit.strek &&
      !forrige.utskrevet &&
      !bit.utskrevet
    )
      forrige.tekst += bit.tekst
    else {
      ut.push({ ...bit, ...(bit.url && !bit.utskrevet && bit.tekst === bit.url && { utskrevet: true as const }) })
    }
  }
  return ut
}

/** En utskrevet adresse i kortform: uten protokoll og «www.», og kuttet når den er lang. */
export function kortAdresse(url: string, mest = 42): string {
  const uten = url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
  const tegn = [...uten]
  return tegn.length <= mest ? uten : `${tegn.slice(0, mest - 1).join('')}…`
}
