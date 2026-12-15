/**
 * Det chatten og nanomeldingene viser likt ved en melding
 * (docs/gruppechat.md, «Reaksjoner og svar»): handlingsmenyen med
 * reaksjonene og handlingene, reaksjonene under meldingen, sitatet over et
 * svar og linjen over skrivefeltet mens det svares. Stilene står i
 * `src/styles/meldingshandlinger.css`; fargen er `--melding-tone`, som hver
 * flate setter selv.
 */
import { useCallback, useRef } from 'react'
import type { Reaksjon } from '../../gruppechat/modell'
import { useMenyplassering } from '../../hooks/useMenyplassering'
import { useOverlag } from '../../hooks/useOverlag'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Ikonknapp } from '../Ikonknapp'
import { useTips } from '../Tips'
import { reaksjonsnavn } from './meldingsvisning'
import '../../styles/meldingshandlinger.css'

/** Én handling i menyen, som «Svar», «Endre» eller «Slett». */
export interface Meldingshandling {
  ikon: Ikonnavn
  /** Navnet for skjermlesere og i tipset. */
  etikett: string
  /** Navnet ved ikonet på berøringsskjerm; ellers `etikett`. */
  kort?: string
  onClick: () => void
}

/**
 * Plasseringen i en liste, med pilen mot meldingsteksten (`data-meldingstekst`
 * i raden). Siden og justeringen setter stilarket etter skjermen
 * (`--meny-side` osv.).
 */
const I_LISTA = { iListe: true, pil: '[data-meldingstekst]' } as const

/**
 * Menyen ved en melding: reaksjonene først, så handlingene. Den står ikke
 * fast ved hver melding, men der pekeren eller fokuset står, og ved
 * meldingen når den er trykket på (`useRadvalg`). Uten `reaksjonsvalg` står
 * bare handlingene.
 *
 * Menyen løftes til det øverste laget (`useOverlag`) og plasseres ved raden
 * sin (`[data-melding]`) innenfor den delen av lista som synes
 * (`useMenyplassering`): på PC helst over raden, på berøringsskjerm helst
 * under meldingen, og på den andre siden når det ikke er plass. Som en
 * snakkeboble har den en pil som peker på meldingsteksten. Den står
 * fortsatt inne i raden i dokumentet, så pekeren, fokuset og trykkene hører
 * til meldingen.
 */
export function Meldingshandlinger({
  etikett,
  reaksjonsvalg,
  reaksjoner,
  onReager,
  handlinger,
}: {
  /** Hva gruppen heter for skjermlesere: «Handlinger for meldingen fra Kari». */
  etikett: string
  reaksjonsvalg: readonly string[]
  /** Reaksjonene meldingen har nå, så de den innloggede har gitt, står trykket inn. */
  reaksjoner: readonly Reaksjon[]
  onReager: (emoji: string) => void
  handlinger: readonly Meldingshandling[]
}) {
  const meny = useRef<HTMLDivElement | null>(null)
  const rad = useRef<HTMLElement | null>(null)
  // Før layout-effektene, så raden er funnet når menyen plasseres.
  const fest = useCallback((el: HTMLDivElement | null) => {
    meny.current = el
    rad.current = el?.parentElement?.closest<HTMLElement>('[data-melding]') ?? null
  }, [])
  const tom = reaksjonsvalg.length === 0 && handlinger.length === 0
  useOverlag(meny, !tom)
  useMenyplassering(rad, meny, !tom, I_LISTA)

  if (tom) return null
  return (
    <div ref={fest} className="meldingshandlinger" role="group" aria-label={etikett}>
      {reaksjonsvalg.length > 0 && (
        <span className="meldingshandlinger__tegnrad">
          {reaksjonsvalg.map((emoji) => {
            const min = reaksjoner.some((r) => r.emoji === emoji && r.min)
            return (
              <button
                key={emoji}
                type="button"
                className="meldingshandlinger__tegn"
                aria-pressed={min}
                aria-label={min ? `Ta bort ${emoji}` : `Reager med ${emoji}`}
                onClick={() => onReager(emoji)}
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            )
          })}
        </span>
      )}
      {reaksjonsvalg.length > 0 && handlinger.length > 0 && <span className="meldingshandlinger__skille" aria-hidden="true" />}
      {handlinger.length > 0 && (
        <span className="meldingshandlinger__valg">
          {handlinger.map((h) => (
            <Ikonknapp
              key={h.etikett}
              ikon={h.ikon}
              etikett={h.etikett}
              variant="stille"
              storrelse="liten"
              onClick={h.onClick}
              innhold={
                <>
                  <Ikon navn={h.ikon} storrelse="ui" />
                  <span className="meldingshandlinger__navn" aria-hidden="true">
                    {h.kort ?? h.etikett}
                  </span>
                </>
              }
            />
          ))}
        </span>
      )}
    </div>
  )
}

/** Én reaksjon under meldingen: tegnet og antallet. Et trykk gir eller tar bort den innloggedes egen. */
function Reaksjonsbrikke({ reaksjon, kanReagere, onVeksle }: { reaksjon: Reaksjon; kanReagere: boolean; onVeksle: () => void }) {
  const hvem = reaksjonsnavn(reaksjon)
  const tips = useTips(hvem, { skjermleser: false })
  return (
    <button
      {...tips.props}
      type="button"
      className="reaksjon"
      aria-pressed={reaksjon.min}
      aria-disabled={!kanReagere || undefined}
      aria-label={`${reaksjon.emoji} ${reaksjon.antall}: ${hvem}.${kanReagere ? (reaksjon.min ? ' Ta bort reaksjonen din' : ' Reager med den samme') : ''}`}
      onClick={() => {
        if (kanReagere) onVeksle()
      }}
    >
      <span className="reaksjon__tegn" aria-hidden="true">
        {reaksjon.emoji}
      </span>
      <span className="reaksjon__antall" aria-hidden="true">
        {reaksjon.antall}
      </span>
    </button>
  )
}

/**
 * Reaksjonene under en melding. Hvem som har reagert, står i tipset, og
 * skrevet ut under når meldingen er valgt (trykk eller tastatur), der det
 * ikke finnes tips.
 */
export function Reaksjonsliste({
  reaksjoner,
  valgt,
  kanReagere,
  onVeksle,
}: {
  reaksjoner: readonly Reaksjon[]
  valgt: boolean
  kanReagere: boolean
  onVeksle: (emoji: string) => void
}) {
  if (reaksjoner.length === 0) return null
  return (
    <>
      <ul className="reaksjoner" aria-label="Reaksjoner">
        {reaksjoner.map((r) => (
          <li key={r.emoji}>
            <Reaksjonsbrikke reaksjon={r} kanReagere={kanReagere} onVeksle={() => onVeksle(r.emoji)} />
          </li>
        ))}
      </ul>
      {valgt && (
        <ul className="reaksjoner__hvem">
          {reaksjoner.map((r) => (
            <li key={r.emoji}>
              <span aria-hidden="true">{r.emoji}</span> {reaksjonsnavn(r)}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * Sitatet over et svar: hvem og de første ordene, og et trykk går til
 * originalen. Uten `onHopp` (et svar som ikke er sendt ennå) står det bare.
 */
export function Svarhenvisning({ navn, tekst, onHopp }: { navn: string; tekst: string | null; onHopp?: () => void }) {
  const innhold = (
    <>
      <span className="svarhenvisning__pil" aria-hidden="true">
        ↪
      </span>
      <span className="kun-skjermleser">Svar til </span>
      <span className="svarhenvisning__navn">{navn}</span>
      <span className="svarhenvisning__tekst" data-slettet={tekst === null || undefined}>
        {tekst ?? 'Meldingen er slettet'}
      </span>
    </>
  )
  return onHopp ? (
    <button type="button" className="svarhenvisning" onClick={onHopp}>
      {innhold}
    </button>
  ) : (
    <p className="svarhenvisning" data-venter="">
      {innhold}
    </p>
  )
}

/** Linjen over skrivefeltet: hva som skrives (et svar, eller en endring), med et kryss som avbryter. */
export function Svarlinje({ navn, sitat, endrer = false, onAvbryt }: { navn: string | null; sitat: string | null; endrer?: boolean; onAvbryt: () => void }) {
  return (
    <div className="svarlinje">
      <span className="svarlinje__hva">
        {endrer ? (
          'Redigerer meldingen'
        ) : (
          <>
            <span aria-hidden="true">↪ </span>
            Svarer <strong>{navn}</strong>
          </>
        )}
      </span>
      {sitat !== null && <span className="svarlinje__sitat">{sitat}</span>}
      <Ikonknapp ikon="close" etikett={endrer ? 'Avbryt endringen' : 'Avbryt svaret'} variant="stille" storrelse="liten" onClick={onAvbryt} />
    </div>
  )
}
