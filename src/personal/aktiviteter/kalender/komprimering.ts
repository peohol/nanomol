/**
 * Hvordan aktivitetene på én dag vises i en celle i uka, måneden og tidslinjen
 * (§10.4 i docs/personal-aktiviteter.md): én eller to aktiviteter som
 * piller med ikon og tittel når plassen tillater det; fra tre én kompakt
 * indikator med ikon og antall per kategori; og totalantallet som siste
 * reserve, når heller ikke kategoriene får plass, og alltid i tidslinjen.
 *
 * Plassen er cellens bredde i rem, så regelen følger skriftstørrelsen.
 * Breddene for hver form er anslag fra stilarket (`kalenderaktiviteter.css`)
 * og er med vilje litt romslige: heller komprimere en dag for tidlig enn å
 * presse en tittel så den ikke kan leses.
 */
import { STANDARDKATEGORIER, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'

export interface Kategoritall {
  kategori: Aktivitetskategori
  antall: number
}

export type Aktivitetsform =
  | { slag: 'tom' }
  | { slag: 'piller'; forekomster: readonly Aktivitetsforekomst[] }
  | { slag: 'kategorier'; kategorier: readonly Kategoritall[]; antall: number }
  | { slag: 'total'; antall: number }

/** Grensene og breddene (rem) regelen bygger på. */
export const KOMPRIMERING = {
  /** Høyst så mange piller; flere gir kategoriene. */
  maksPiller: 2,
  /** Minste bredde der en pille med ikon og tittel er til å lese. */
  pillebredde: 4.5,
  /** Indre luft til venstre og høyre i en indikator. */
  luft: 0.75,
  /** Ikonet og luften til tallet. */
  ikon: 1.125,
  /** Ett siffer. */
  siffer: 0.55,
  /** Mellom kategoriene i indikatoren. */
  mellom: 0.375,
} as const

const STANDARDREKKEFOLGE = new Map(STANDARDKATEGORIER.map((k, i) => [k.nokkel, i]))

/** Standardkategoriene i katalogens rekkefølge, så de andre etter navn: samme rekkefølge hver dag. */
function sammenlignKategorier(a: Aktivitetskategori, b: Aktivitetskategori): number {
  const ia = STANDARDREKKEFOLGE.get(a.nokkel) ?? Infinity
  const ib = STANDARDREKKEFOLGE.get(b.nokkel) ?? Infinity
  if (ia !== ib) return ia < ib ? -1 : 1
  return a.navn.localeCompare(b.navn, 'nb') || (a.nokkel < b.nokkel ? -1 : a.nokkel > b.nokkel ? 1 : 0)
}

/** Antallet per kategori på dagen, i fast rekkefølge. */
export function kategoritall(liste: readonly Aktivitetsforekomst[]): Kategoritall[] {
  const m = new Map<string, Kategoritall>()
  for (const f of liste) {
    const k = m.get(f.kategori.nokkel)
    if (k) k.antall++
    else m.set(f.kategori.nokkel, { kategori: f.kategori, antall: 1 })
  }
  return [...m.values()].sort((a, b) => sammenlignKategorier(a.kategori, b.kategori))
}

const sifre = (n: number) => String(n).length

/** Anslått bredde (rem) på indikatoren med ikon og antall for hver kategori. */
export const kategoribredde = (k: readonly Kategoritall[]) =>
  KOMPRIMERING.luft + k.reduce((sum, x) => sum + KOMPRIMERING.ikon + sifre(x.antall) * KOMPRIMERING.siffer, 0) + Math.max(0, k.length - 1) * KOMPRIMERING.mellom

/**
 * Formen for dagens aktiviteter i en celle med `plass` rem. `kompakt`
 * (tidslinjen) gir alltid totalantallet. Uten kjent plass (før cellen er målt)
 * gjelder bare antallsgrensen.
 */
export function aktivitetsform(liste: readonly Aktivitetsforekomst[], plass?: number, kompakt?: boolean): Aktivitetsform {
  if (!liste.length) return { slag: 'tom' }
  if (kompakt) return { slag: 'total', antall: liste.length }
  const kjent = plass !== undefined && plass > 0
  if (liste.length <= KOMPRIMERING.maksPiller && (!kjent || plass >= KOMPRIMERING.pillebredde)) return { slag: 'piller', forekomster: liste }
  const kategorier = kategoritall(liste)
  if (!kjent || kategoribredde(kategorier) <= plass) return { slag: 'kategorier', kategorier, antall: liste.length }
  return { slag: 'total', antall: liste.length }
}
