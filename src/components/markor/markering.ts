/**
 * Oppmerksomhetsmarkørene (Issue #738; `docs/navigasjon.md`, «Markørene», og
 * `docs/designsystem.md`, «Oppmerksomhetsmarkører»). Det finnes to slags, og
 * de betyr noe forskjellig:
 *
 * - **usett**: noe nytt brukeren ikke har sett, som nye kommentarer på en
 *   idé. Blir borte når brukeren har sett det.
 * - **oppfølging**: et forhold som krever at noen gjør noe, som en
 *   invitasjon som venter på svar eller en datakilde som bør ses over. Blir
 *   borte først når forholdet er håndtert. Også en sjekk som feilet, er
 *   oppfølging: den skal aldri se ut som at ingenting venter.
 *
 * En markering er rene data. Den som eier statusen (idélaget,
 * administrasjonen, gruppene), lager den; menytreet bærer den oppover
 * (`meny/menytre.ts`) og visningen tegner den med `Markor`.
 */
export type Markorart = 'usett' | 'oppfolging'

/** Artene i rekkefølgen de står i: det som krever oppfølging, først. */
export const MARKORARTER: readonly Markorart[] = ['oppfolging', 'usett']

/** Hva arten heter for skjermlesere, foran teksten. Symbolet sier det samme for øyet. */
export const ARTSNAVN: Record<Markorart, string> = {
  oppfolging: 'Krever oppfølging',
  usett: 'Nytt',
}

export interface Markering {
  art: Markorart
  /** Teksten ved det som utløste markeringen, som «FEST og PubChem bør ses over». */
  tekst: string
  /**
   * Den kortere teksten på nivåene over, som «2 datakilder bør ses over».
   * Uten den står `tekst` der også.
   */
  over?: string
}

/** Noe nytt brukeren ikke har sett. */
export const usett = (tekst: string, over?: string): Markering => ({ art: 'usett', tekst, ...(over && { over }) })

/** Et forhold som krever oppfølging. */
export const oppfolging = (tekst: string, over?: string): Markering => ({ art: 'oppfolging', tekst, ...(over && { over }) })

/** En sjekk som feilet: en oppfølging, så det aldri ser ut som at ingenting venter. */
export const kunneIkkeSjekkes = (hva: string): Markering => oppfolging(`${hva} kunne ikke sjekkes`)

/** Markeringen slik den står på et nivå over der den ble utløst. */
export const settOvenfra = (m: Markering): Markering => (m.over ? { art: m.art, tekst: m.over } : m)

/** «1 invitasjon», «2 invitasjoner». */
export const antall = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`

/** «A», «A og B», «A, B og C». */
export function opplisting(deler: readonly string[]): string {
  if (deler.length <= 1) return deler[0] ?? ''
  return `${deler.slice(0, -1).join(', ')} og ${deler[deler.length - 1]}`
}

/** Tekstene av én art. Samme tekst to ganger står bare én gang. */
export function teksterAvArt(markeringer: readonly Markering[], art: Markorart): string[] {
  return [...new Set(markeringer.filter((m) => m.art === art).map((m) => m.tekst))]
}

/** Hvor mange tekster én linje viser før resten blir «og N til». */
const PER_LINJE = 2

/**
 * Én kort linje for tekstene av én art, som linja under et menyvalg:
 * «A», «A · B» eller «A · B · 2 til». Hele teksten står i skjermleserteksten.
 */
export function linje(tekster: readonly string[]): string {
  const synlige = tekster.slice(0, PER_LINJE)
  const resten = tekster.length - synlige.length
  return [...synlige, ...(resten > 0 ? [`${resten} til`] : [])].join(' · ')
}

/** Alt i markeringene, til skjermlesere: «Krever oppfølging: A, B. Nytt: C.» */
export function beskrivelse(markeringer: readonly Markering[]): string {
  return MARKORARTER.map((art) => {
    const tekster = teksterAvArt(markeringer, art)
    return tekster.length ? `${ARTSNAVN[art]}: ${tekster.join(', ')}.` : ''
  })
    .filter(Boolean)
    .join(' ')
}

/** Artene som finnes blant markeringene, i fast rekkefølge. */
export const arter = (markeringer: readonly Markering[]): Markorart[] => MARKORARTER.filter((art) => markeringer.some((m) => m.art === art))
