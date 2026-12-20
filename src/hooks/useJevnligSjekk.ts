import { useEffect } from 'react'
import { folgBruk, merkBrukt, sistBrukt, vedNesteBruk } from './bruk'

/** Hvor ofte appen ser etter noe nytt mens den står åpen. */
export const SJEKK_HVER = 5 * 60_000

/**
 * Minste avstand mellom to statusrunder (`useStatussjekk.ts`) når det er
 * fokus eller synlighet som utløser den siste. Den som veksler mellom vinduer
 * flere ganger i minuttet, får én sjekk i minuttet, ikke én per veksling.
 */
export const STATUSAVSTAND_MS = 60_000

/**
 * Hvor ofte appen ser etter det som endres sjelden (tilsynet med datakildene,
 * chatvalgene), og etter statusen mens ingen rører fanen (`useStatussjekk.ts`).
 */
export const SJELDEN_HVER = 30 * 60_000

/**
 * Når fanen blir synlig igjen, sender nettleseren både `visibilitychange` og
 * `focus`, rett etter hverandre. Kommer den andre innen så lang tid etter den
 * første, er det det samme fanebyttet.
 */
export const SAMME_FANEBYTTE_MS = 1000

type Hendelse = 'synlig' | 'fokus'

export interface Sjekkvalg {
  /** Minste tid mellom to sjekker når fokus eller synlighet utløser den siste. */
  minsteavstand?: number
  /**
   * Så ofte det sjekkes mens ingen rører fanen (lengre enn `hver`). Uten
   * sjekkes det like ofte enten fanen brukes eller ikke.
   */
  urortHver?: number
  /** `false`: den første sjekken er alt gjort av den som starter klokka. */
  straks?: boolean
}

/**
 * Kjører `sjekk` med én gang, når fanen får fokus eller blir synlig igjen, og
 * når det er gått `hver` siden forrige sjekk mens fanen er synlig. Et
 * fanebytte gir én sjekk, selv om nettleseren sier fra både at fanen er
 * synlig og at den har fått fokus. Svaret stopper klokka.
 *
 * Med en `minsteavstand` sjekkes det ved fokus og synlighet med én gang bare
 * når forrige sjekk er eldre enn den. Ellers venter sjekken til avstanden er
 * gått, og flere hendelser i ventetiden gir den ene sjekken. Uten (standard)
 * gir hver hendelse en sjekk, for det som må være ferskt i det brukeren
 * kommer tilbake, som nødstoppen for verktøyene.
 *
 * Med `urortHver` hopper klokka over sjekken når ingen har rørt fanen etter
 * den forrige (`bruk.ts`). Sjekken tas da igjen i det fanen
 * brukes, og senest når det er gått `urortHver` siden den forrige. En fane
 * som står synlig og urørt hele dagen, spør altså sjelden, og den som kommer
 * tilbake til den, får ferske svar ved første bevegelse.
 */
export function startJevnligSjekk(
  sjekk: () => void,
  hver = SJEKK_HVER,
  { minsteavstand = 0, urortHver = 0, straks = true }: Sjekkvalg = {},
): () => void {
  let sist = 0
  /** Når den neste sjekken er satt opp til å gå. */
  let neste = 0
  let tidsur: number | undefined
  /** Den andre hendelsen i fanebyttet som nettopp kom, og fristen for den. */
  let ventet: { hendelse: Hendelse; til: number } | null = null
  /** Avlyser ventingen på at en urørt fane brukes. */
  let avlys: (() => void) | undefined
  /** Når bruken av en urørt fane sist utløste en sjekk. */
  let tattIgjen = 0
  const hviler = urortHver > hver
  if (hviler) folgBruk()

  const planlegg = (om: number) => {
    window.clearTimeout(tidsur)
    avlys?.()
    avlys = undefined
    neste = Date.now() + om
    tidsur = window.setTimeout(vedKlokka, om)
  }
  const vedKlokka = () => {
    if (document.visibilityState !== 'visible') return planlegg(hver)
    const tilHvilesjekk = sist + urortHver - Date.now()
    if (!hviler || tilHvilesjekk <= 0 || sistBrukt() > sist) return kjor()
    // Ingen har rørt fanen siden forrige sjekk: vent til noen gjør det.
    planlegg(tilHvilesjekk)
    avlys = vedNesteBruk(() => {
      tattIgjen = Date.now()
      kjor()
    })
  }
  const merk = () => {
    sist = Date.now()
    planlegg(hver)
  }
  const kjor = () => {
    merk()
    sjekk()
  }
  const vedHendelse = (hendelse: Hendelse) => {
    if (document.visibilityState !== 'visible') return
    const na = Date.now()
    if (ventet && ventet.hendelse === hendelse && na < ventet.til) {
      ventet = null
      return
    }
    ventet = { hendelse: hendelse === 'synlig' ? 'fokus' : 'synlig', til: na + SAMME_FANEBYTTE_MS }
    // Den som kommer til fanen, bruker den; en sjekk som utsettes til
    // minsteavstanden er gått, skal ikke hoppes over som urørt.
    if (hviler) merkBrukt()
    // Trykket som ga vinduet fokus, har alt tatt igjen sjekken.
    if (na - tattIgjen < SAMME_FANEBYTTE_MS) return
    const tidligst = sist + minsteavstand
    if (na >= tidligst) kjor()
    else if (neste > tidligst) planlegg(tidligst - na)
  }
  const naarSynlig = () => vedHendelse('synlig')
  const naarFokus = () => vedHendelse('fokus')
  if (straks) kjor()
  else merk()
  window.addEventListener('focus', naarFokus)
  document.addEventListener('visibilitychange', naarSynlig)
  return () => {
    window.clearTimeout(tidsur)
    avlys?.()
    window.removeEventListener('focus', naarFokus)
    document.removeEventListener('visibilitychange', naarSynlig)
  }
}

/**
 * {@link startJevnligSjekk} mens komponenten står. `sjekk` bør ha fast
 * identitet. Kroken styrer bare når appen spør av seg selv. Den som har
 * `sjekk`, kan kalle den når som helst (etter en egen endring, når en
 * dørklokke ringer). Statusen i menyene har sin egen, felles runde
 * (`useStatussjekk.ts`).
 */
export function useJevnligSjekk(sjekk: () => void, hver = SJEKK_HVER, { minsteavstand = 0, urortHver = 0 }: Sjekkvalg = {}): void {
  useEffect(() => startJevnligSjekk(sjekk, hver, { minsteavstand, urortHver }), [sjekk, hver, minsteavstand, urortHver])
}
