import { useRef } from 'react'
import {
  ALLE,
  erForsidemodul,
  erStandard,
  flytt,
  flyttTil,
  FORSIDEMODULER,
  gjenopprettStandard,
  plassFor,
  settSynlig,
  tilgjengeligeValg,
  type Forsidemodul,
  type Forsideoppsett,
  type Tilgang,
} from '../../forside/moduler'
import { useEtterDrag, useSortering, type Flytting } from '../../hooks/useSortering'
import { Bryter } from '../Bryter'
import { Button } from '../Button'
import { Draghandtak } from '../Draghandtak'
import { Ikonknapp } from '../Ikonknapp'
import { Merke } from '../Merke'
import { Modallag } from '../Modallag'
import type { Endreoppsett } from './useForsideoppsett'

export interface TilpassforsidenProps {
  apen: boolean
  onLukk: () => void
  oppsett: Forsideoppsett
  /** Panelene brukeren har; de andre finnes ikke her, og valget for dem står. */
  tilgang?: Tilgang
  /**
   * Tar det nye oppsettet i bruk med en gang og lagrer det. Endringen er en
   * funksjon av oppsettet som gjelder når den tas i bruk (`useForsideoppsett`).
   */
  onEndre: Endreoppsett
}

/** `data-dnd-container` på lista panelene dras i, og `data-slag` på dem. */
const PANELLISTE = 'paneler'
const PANEL = 'panel'

/**
 * «Tilpass forsiden» (planen §4.4, skisse 05): én bryter per panel, og
 * «Gjenopprett standard». Panelene flyttes med dra og slipp i ⋮-håndtaket
 * (`useSortering`, #706): bare opp og ned, inne i vinduet, med en plassholder
 * der panelet havner. Opp/ned-knappene gjør det samme med ett trykk, og
 * tastaturet løfter raden med mellomrom. Fortolkningen står alltid øverst og
 * kan ikke skjules. Et panel i feltet øverst står rett under den, uten opp/ned.
 * Paneler brukeren ikke har, står ikke her. Hver endring gjelder med en gang;
 * «Ferdig» lukker bare.
 */
export function Tilpassforsiden({ apen, onLukk, oppsett, tilgang: tilgangNaa = ALLE, onEndre }: TilpassforsidenProps) {
  // Endres tilgangen midt i et drag, tegnes lista om først når draget er over.
  const tilgang = useEtterDrag(tilgangNaa)
  /** Opp- og ned-knappene, så fokus kan gå til den andre når et panel er flyttet helt ut. */
  const knapper = useRef(new Map<string, HTMLButtonElement>())
  const knapp = (modul: Forsidemodul, retning: 'opp' | 'ned') => (element: HTMLButtonElement | null) => {
    if (element) knapper.current.set(`${modul}:${retning}`, element)
    else knapper.current.delete(`${modul}:${retning}`)
  }

  const valg = tilgjengeligeValg(oppsett, tilgang)
  const topp = valg.filter((v) => plassFor(v.modul) === 'topp')
  const paneler = valg.filter((v) => plassFor(v.modul) === 'paneler')
  const kanFlytte = (modul: Forsidemodul, retning: -1 | 1) => flytt(oppsett, modul, retning, tilgang) !== oppsett

  /**
   * En endring fra knappene og bryterne. Mens et drag og slippet etter det
   * gjøres ferdig, venter den (`naarIkkeDrar`), så React ikke tegner om lista
   * dnd-kit holder i; den bygger da på slippet, ikke på det som var.
   */
  const endre = (endring: (naa: Forsideoppsett) => Forsideoppsett) => onEndre(endring, { etterDrag: true })

  const flyttModul = (modul: Forsidemodul, retning: -1 | 1) =>
    endre((naa) => {
      const nytt = flytt(naa, modul, retning, tilgang)
      // Står panelet nå ytterst, kan knappen ikke trykkes igjen; fokus går til den andre.
      if (flytt(nytt, modul, retning, tilgang) === nytt) {
        const annen = retning === -1 ? 'ned' : 'opp'
        requestAnimationFrame(() => knapper.current.get(`${modul}:${annen}`)?.focus())
      }
      return nytt
    })

  // Dra og slipp i ⋮-håndtaket. `indeks` er plassen blant panelene i lista brukeren så; ingenting
  // annet har endret den under draget, så slippet tas i bruk med en gang, før det som venter.
  const brett = useRef<HTMLDivElement>(null)
  const dratt = ({ id, indeks }: Flytting) => {
    if (erForsidemodul(id)) onEndre((naa) => flyttTil(naa, id, indeks, tilgang))
  }
  useSortering(brett, dratt, () => 'panelene', apen, { rullInne: false, innenfor: '.modallag__panel' })

  const bryter = (modul: Forsidemodul, synlig: boolean) => (
    <>
      <Bryter pa={synlig} onEndre={(pa) => endre((naa) => settSynlig(naa, modul, pa))} className="tilpass__bryter">
        {FORSIDEMODULER[modul].tittel}
      </Bryter>
      <span className="tilpass__status" aria-hidden="true">
        {synlig ? 'På' : 'Av'}
      </span>
    </>
  )

  return (
    <Modallag
      apen={apen}
      tittel="Tilpass forsiden"
      meta="Forsiden"
      ikon="gears"
      onLukk={onLukk}
      fot={
        <div className="tilpass__fot">
          <Button variant="subtle" disabled={erStandard(oppsett, tilgang)} onClick={() => endre((naa) => gjenopprettStandard(naa, tilgang))}>
            Gjenopprett standard
          </Button>
          <Button onClick={onLukk}>Ferdig</Button>
        </div>
      }
    >
      <div ref={brett}>
        <ul className="tilpass" data-dnd-container={PANELLISTE} data-tar={PANEL}>
          <li className="tilpass__rad tilpass__rad--fast">
            <Draghandtak />
            <span className="tilpass__fast">Fortolkning</span>
            <Merke tone="flate">Alltid øverst</Merke>
          </li>
          {topp.map(({ modul, synlig }) =>
            FORSIDEMODULER[modul].fast ? (
              <li key={modul} className="tilpass__rad tilpass__rad--fast">
                <Draghandtak />
                <span className="tilpass__fast">{FORSIDEMODULER[modul].tittel}</span>
                <Merke tone="flate">Øverst</Merke>
              </li>
            ) : (
              <li key={modul} className="tilpass__rad tilpass__rad--topp">
                <Draghandtak />
                {bryter(modul, synlig)}
                <Merke tone="flate">Øverst</Merke>
              </li>
            ),
          )}
          {paneler.map(({ modul, synlig }) => {
            const { tittel } = FORSIDEMODULER[modul]
            return (
              <li key={modul} className="tilpass__rad" data-dnd-id={modul} data-slag={PANEL} data-navn={tittel}>
                <Draghandtak tittel={`Dra for å flytte ${tittel}`} />
                {bryter(modul, synlig)}
                <Ikonknapp
                  ref={knapp(modul, 'opp')}
                  ikon="opp"
                  etikett={`Flytt ${tittel} opp`}
                  variant="stille"
                  storrelse="liten"
                  utenTips
                  disabled={!kanFlytte(modul, -1)}
                  onClick={() => flyttModul(modul, -1)}
                />
                <Ikonknapp
                  ref={knapp(modul, 'ned')}
                  ikon="ned"
                  etikett={`Flytt ${tittel} ned`}
                  variant="stille"
                  storrelse="liten"
                  utenTips
                  disabled={!kanFlytte(modul, 1)}
                  onClick={() => flyttModul(modul, 1)}
                />
              </li>
            )
          })}
        </ul>
      </div>
      <p className="tilpass__merknad">Valgene følger deg på alle maskiner. Innholdet følger fagmiljøet du har valgt.</p>
    </Modallag>
  )
}
