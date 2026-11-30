/**
 * Hvordan innholdet i hver objekttype deles i felt når historikken
 * sammenligner to revisjoner (se `historikk.ts`). Strukturert innhold
 * sammenlignes felt for felt, ikke som én lang tekst.
 */
import { scenariofelter } from '../regler/scenarioredigering'
import { regelsettfelter } from '../regler/visning'
import { jsonfelter, type Felt } from './historikk'
import type { Innhold, Innholdselementinnhold, Objekttype } from './modell'
import { FJERNET, panelFor } from './paneler'
import { formaterReferanse } from './referanser'
import { finnNoder, NODER } from './riktekst'
import { lesFigurbredde, rensSvg, svgFingeravtrykk } from './svg'
import { thcfelter } from './thcregler'
import { elementtekster, type Elementtekst } from './sok'

const TEKSTNAVN: Partial<Record<Elementtekst['felt'], string>> = {
  preparat: 'Preparat',
  overskrift: 'Overskrift',
  fritekst: 'Tekst',
  tabell: 'Rad',
  verdi: 'Verdi',
}

function antall(n: number, en: string, flere: string): string {
  return n === 0 ? 'Ingen' : `${n} ${n === 1 ? en : flere}`
}

/**
 * Figurene i kortet, så det synes i historikken når en figur er satt inn,
 * fjernet, byttet eller har fått en annen bredde: tittelen i figuren,
 * størrelsen, et fingeravtrykk og bredden i teksten. Bildeteksten
 * sammenlignes med den andre teksten.
 */
function figurfelt(data: unknown): Felt[] {
  const figurer = finnNoder(data, NODER.figur).map((f, i) => {
    const svg = rensSvg(f.attrs?.svg)
    if (!svg.ok) return `Figur ${i + 1}: kan ikke vises`
    const bredde = lesFigurbredde(f.attrs?.bredde) ?? null
    const kB = Math.max(1, Math.round(svg.svg.length / 1000))
    return `Figur ${i + 1}: ${svg.tittel ?? 'uten tittel'} (${kB} kB, ${svgFingeravtrykk(svg.svg)}, bredde ${bredde === null ? 'Auto' : `${bredde} %`})`
  })
  return figurer.length > 0 ? [{ nokkel: 'figurer', navn: 'Figurer', verdi: figurer.join('\n') }] : []
}

function elementfelter(innhold: Innholdselementinnhold): Felt[] {
  const panel = innhold.panel === FJERNET ? 'Fjernet fra siden' : (panelFor(innhold.panel)?.tittel ?? innhold.panel)
  const tekster = elementtekster(innhold.elementtype, innhold.data)
  const flere = (felt: Elementtekst['felt']) => tekster.filter((t) => t.felt === felt).length > 1
  const nummer = new Map<string, number>()
  const felter = tekster.map(({ felt, tekst, navn: egetNavn }): Felt => {
    // Et felt med eget navn («Mål», «Effekt») sammenlignes med samme felt i den andre revisjonen.
    if (egetNavn) return { nokkel: egetNavn, navn: egetNavn, verdi: tekst, tekst: true }
    const nr = (nummer.get(felt) ?? 0) + 1
    nummer.set(felt, nr)
    const navn = TEKSTNAVN[felt] ?? felt
    return { nokkel: `${felt}-${nr}`, navn: flere(felt) ? `${navn} ${nr}` : navn, verdi: tekst, tekst: true }
  })
  return [
    { nokkel: 'panel', navn: 'Panel', verdi: panel },
    { nokkel: 'plass', navn: 'Plass i panelet', verdi: String(innhold.posisjon + 1) },
    ...felter,
    ...figurfelt(innhold.data),
    { nokkel: 'kilder', navn: 'Kilder for kortet', verdi: antall(innhold.referanser?.length ?? 0, 'kilde', 'kilder') },
  ]
}

const FELTER: { [T in Objekttype]: (innhold: Innhold[T]) => Felt[] } = {
  infoside: (innhold) => [
    { nokkel: 'navn', navn: 'Navn', verdi: innhold.navn },
    ...Object.entries(innhold.panelreferanser ?? {}).map(([nokkel, ider]) => ({
      nokkel: `kilder-${nokkel}`,
      navn: `Kilder for ${panelFor(nokkel)?.tittel ?? nokkel}`,
      verdi: antall(ider.length, 'kilde', 'kilder'),
    })),
  ],
  laboratorieanalytt: (innhold) => jsonfelter(innhold),
  innholdselement: elementfelter,
  referanse: (innhold) => [
    { nokkel: 'referanse', navn: 'Referanse', verdi: formaterReferanse(innhold), tekst: true },
    { nokkel: 'arkivert', navn: 'Arkivert', verdi: innhold.arkivert ? 'Ja' : 'Nei' },
  ],
  // Regelsettet peker på kommentarene; uten navnene for hånden vises ID-en.
  // Fortolkningsreglene gir historikken navnene (se Fortolkningsregler).
  intervallregelsett: (innhold) => regelsettfelter(innhold, (id) => id),
  kommentar: (innhold) => [
    { nokkel: 'navn', navn: 'Navn', verdi: innhold.navn },
    { nokkel: 'tekst', navn: 'Tekst', verdi: innhold.tekst, tekst: true },
    { nokkel: 'plassholdere', navn: 'Plassholdere', verdi: innhold.plassholdere.join(', ') || 'Ingen' },
  ],
  // Som for intervallregelsettene: redigeringen gir historikken tekstene.
  thc_regelsett: (innhold) => thcfelter(innhold, (nokkel) => innhold.tekstbolker[nokkel]),
  scenarioregelsett: (innhold) => scenariofelter(innhold, (id) => id),
}

/** Feltene historikken sammenligner for et objekt av typen. */
export function innholdsfelter<T extends Objekttype>(type: T, innhold: Innhold[T]): Felt[] {
  return FELTER[type](innhold)
}
