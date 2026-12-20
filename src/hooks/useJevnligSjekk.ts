import { useEffect } from 'react'

/** Hvor ofte appen ser etter noe nytt mens den står åpen. */
export const SJEKK_HVER = 5 * 60_000

/**
 * Minste avstand mellom to statussjekker ({@link useStatussjekk}) når det er
 * fokus eller synlighet som utløser den siste. Den som veksler mellom vinduer
 * flere ganger i minuttet, får én sjekk i minuttet, ikke én per veksling.
 */
export const STATUSAVSTAND_MS = 60_000

/**
 * Hvor ofte appen ser etter det som endres sjelden ({@link useSjeldenSjekk}).
 */
export const SJELDEN_HVER = 30 * 60_000

/**
 * Når fanen blir synlig igjen, sender nettleseren både `visibilitychange` og
 * `focus`, rett etter hverandre. Kommer den andre innen så lang tid etter den
 * første, er det det samme fanebyttet.
 */
export const SAMME_FANEBYTTE_MS = 1000

type Hendelse = 'synlig' | 'fokus'

/**
 * Kjører `sjekk` med én gang, når fanen får fokus eller blir synlig igjen, og
 * når det er gått `hver` siden forrige sjekk mens fanen er synlig. `sjekk`
 * bør ha fast identitet. Et fanebytte gir én sjekk, selv om nettleseren sier
 * fra både at fanen er synlig og at den har fått fokus.
 *
 * Med en `minsteavstand` sjekkes det ved fokus og synlighet med én gang bare
 * når forrige sjekk er eldre enn den. Ellers venter sjekken til avstanden er
 * gått, og flere hendelser i ventetiden gir den ene sjekken. Uten (standard)
 * gir hver hendelse en sjekk, for det som må være ferskt i det brukeren
 * kommer tilbake, som nødstoppen for verktøyene.
 *
 * Kroken styrer bare når appen spør av seg selv. Den som har `sjekk`, kan
 * kalle den når som helst (etter en egen endring, når en dørklokke ringer).
 */
export function useJevnligSjekk(sjekk: () => void, hver = SJEKK_HVER, minsteavstand = 0): void {
  useEffect(() => {
    let sist = 0
    /** Når den neste sjekken er satt opp til å gå. */
    let neste = 0
    let tidsur: number | undefined
    /** Den andre hendelsen i fanebyttet som nettopp kom, og fristen for den. */
    let ventet: { hendelse: Hendelse; til: number } | null = null

    const planlegg = (om: number) => {
      window.clearTimeout(tidsur)
      neste = Date.now() + om
      tidsur = window.setTimeout(() => {
        if (document.visibilityState === 'visible') kjor()
        else planlegg(hver)
      }, om)
    }
    const kjor = () => {
      sist = Date.now()
      planlegg(hver)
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
      const tidligst = sist + minsteavstand
      if (na >= tidligst) kjor()
      else if (neste > tidligst) planlegg(tidligst - na)
    }
    const naarSynlig = () => vedHendelse('synlig')
    const naarFokus = () => vedHendelse('fokus')
    kjor()
    window.addEventListener('focus', naarFokus)
    document.addEventListener('visibilitychange', naarSynlig)
    return () => {
      window.clearTimeout(tidsur)
      window.removeEventListener('focus', naarFokus)
      document.removeEventListener('visibilitychange', naarSynlig)
    }
  }, [sjekk, hver, minsteavstand])
}

/**
 * {@link useJevnligSjekk} for det appen viser om kontoen og det som venter
 * (rettighetene, bjella, idélaget, gruppene og samtalelistene): hvert femte
 * minutt, og ved fokus og synlighet høyst én gang i minuttet
 * ({@link STATUSAVSTAND_MS}). Dette er visning; tilgangen kontrollerer
 * databasen ved hvert kall, og en bruker uten tilgang stoppes ved det første
 * (`tilgangsstans.ts`). Sammen er disse sjekkene den største posten av kall
 * ingen har bedt om (#1076), så de går ikke oftere enn brukeren kan merke.
 */
export function useStatussjekk(sjekk: () => void): void {
  useJevnligSjekk(sjekk, SJEKK_HVER, STATUSAVSTAND_MS)
}

/**
 * {@link useJevnligSjekk} for det som endres sjelden og ikke haster, som
 * tilsynet med datakildene: hver halvtime ({@link SJELDEN_HVER}). Fokus og
 * synlighet gir ingen sjekk før det er gått så lang tid siden den forrige.
 * Det som må vises med én gang etter en handling, henter den som har `sjekk`,
 * selv.
 */
export function useSjeldenSjekk(sjekk: () => void): void {
  useJevnligSjekk(sjekk, SJELDEN_HVER, SJELDEN_HVER)
}
