import { arter, ARTSNAVN, linje, teksterAvArt, type Markering, type Markorart } from './markering'

/**
 * Symbolet for én art (`markering.ts`; stilen står i `markorer.css`, som
 * alltid er lastet): en fylt prikk i aksentfargen for det som er usett, og
 * et utropstegn i en sirkel i den dempede varselfargen for det som krever
 * oppfølging. Formen skiller dem, ikke fargen alene.
 *
 * Med `etikett` er symbolet et bilde med den teksten; uten den er det pynt
 * ved en tekst som sier det samme.
 */
export function Markor({ art, etikett }: { art: Markorart; etikett?: string }) {
  return (
    <span className="markor" data-art={art} {...(etikett ? { role: 'img', 'aria-label': etikett } : { 'aria-hidden': true })}>
      {art === 'oppfolging' && (
        <svg viewBox="0 0 16 16" focusable="false" aria-hidden="true">
          <path d="M8 4.25v4.5" />
          <circle cx="8" cy="11.6" r="1.05" />
        </svg>
      )}
    </span>
  )
}

/**
 * Symbolene i hjørnet av en knapp, som menyknappen eller «Tilbake»: ett per
 * art som finnes, det som krever oppfølging først. Knappens navn sier hva
 * de gjelder (`beskrivelse` i `markering.ts`), så de er pynt for skjermlesere.
 */
export function Hjornemarkorer({ markeringer }: { markeringer: readonly Markering[] }) {
  const finnes = arter(markeringer)
  if (finnes.length === 0) return null
  return (
    <span className="hjornemarkorer" aria-hidden="true">
      {finnes.map((art) => (
        <Markor key={art} art={art} />
      ))}
    </span>
  )
}

/**
 * Linjene under et menyvalg: én per art, med symbolet foran en kort tekst.
 * Skjermlesere får artens navn foran, så symbolet aldri er alene om å si det.
 */
export function Markorlinjer({ markeringer }: { markeringer: readonly Markering[] }) {
  return arter(markeringer).map((art) => {
    const tekster = teksterAvArt(markeringer, art)
    return (
      <span key={art} className="markorlinje" data-art={art}>
        <Markor art={art} />
        <span className="markorlinje__tekst">
          <span className="kun-skjermleser">{ARTSNAVN[art]}: </span>
          <span aria-hidden="true">{linje(tekster)}</span>
          <span className="kun-skjermleser">{tekster.join(', ')}</span>
        </span>
      </span>
    )
  })
}
