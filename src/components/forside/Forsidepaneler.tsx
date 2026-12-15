import { useMemo, useRef } from 'react'
import {
  ALLE,
  erForsidemodul,
  erKolonne,
  erStandard,
  flyttTil,
  FORSIDEMODULER,
  gjenopprettStandard,
  kolonnene,
  KOLONNER,
  leggTil,
  skjul,
  skjulteModuler,
  type Forsidemodul,
  type Forsideoppsett,
  type Kolonne,
  type Tilgang,
} from '../../forside/moduler'
import { useFastplass } from '../../hooks/useFastplass'
import { HANDTAK, useEtterDrag, useSortering, type Dragveileder, type Flytting } from '../../hooks/useSortering'
import { Draghandtak } from '../Draghandtak'
import { Ikonknapp } from '../Ikonknapp'
import { Menyvalg, Nedtrekksmeny } from '../toppmeny/Nedtrekksmeny'
import { Forsidepanel } from './Forsidepanel'
import type { Endreoppsett } from './useForsideoppsett'

export interface ForsidepanelerProps {
  oppsett: Forsideoppsett
  /** Panelene brukeren har; de andre finnes ikke her, og valget for dem står. */
  tilgang?: Tilgang
  /**
   * Tar det nye oppsettet i bruk med en gang og lagrer det. Endringen er en
   * funksjon av oppsettet som gjelder når den tas i bruk (`useForsideoppsett`).
   */
  onEndre: Endreoppsett
}

/** `data-slag` på panelene, og det kolonnene tar imot. */
const PANEL = 'panel'
const KOLONNENAVN: Record<Kolonne, string> = { venstre: 'venstre kolonne', hoyre: 'høyre kolonne' }
const navnPaaKolonne = (kolonne: string) => (erKolonne(kolonne) ? KOLONNENAVN[kolonne] : kolonne)

/**
 * Alle panelene, også det som dras, foldes til overskriften i det draget
 * begynner, før dnd-kit måler, og ut igjen når det er over (som i Huskis).
 * Det gir kort vei forbi et høyt panel, også på mobil. `useSortering` holder
 * panelet man tok i, under pekeren, og flaten like høy til draget er over.
 */
function samlet(flate: { current: HTMLElement | null }): Dragveileder {
  return {
    loft: () => {
      if (flate.current) flate.current.dataset.samlet = ''
    },
    slipp: () => {
      if (flate.current) delete flate.current.dataset.samlet
    },
  }
}

/**
 * Panelene på forsiden, i to kolonner (under hverandre på smal skjerm), og
 * brukerens oppsett av dem rett på siden (docs/forside.md, #978):
 *
 * - Et panel dras i ⋯-håndtaket øverst på kortet, som kommer fram når pekeren
 *   står over kortet eller det har fokus (`useSortering`, Smett): de andre
 *   viker, en plassholder viser hvor det havner, og det holdes inne i
 *   kolonnene, aldri over det øverste, under det nederste eller utenfor på
 *   siden. Tastaturet løfter med håndtaket, med mellomrom og piltastene.
 *   Mens et panel dras, er alle panelene foldet til overskriften (`samlet`),
 *   så også et panel som er høyere enn skjermen, kan dras forbi de andre.
 * - × i hjørnet tar panelet bort fra forsiden.
 * - + under panelene legger til et panel brukeren har tatt bort, nederst i
 *   den korteste kolonnen, og gjenoppretter standarden.
 *
 * Hver endring gjelder og lagres med en gang. Paneler brukeren ikke har,
 * finnes ikke her, og valget for dem står.
 */
export function Forsidepaneler({ oppsett, tilgang: tilgangNaa = ALLE, onEndre }: ForsidepanelerProps) {
  // Endres tilgangen midt i et drag, tegnes panelene om først når draget er over.
  const tilgang = useEtterDrag(tilgangNaa)
  const flate = useRef<HTMLDivElement>(null)
  const kolonner = kolonnene(oppsett, tilgang)
  const skjulte = skjulteModuler(oppsett, tilgang)
  const standard = erStandard(oppsett, tilgang)

  /**
   * En endring fra knappene. Mens et drag og slippet etter det gjøres
   * ferdig, venter den (`naarIkkeDrar`), så React ikke tegner om det dnd-kit
   * holder i; den bygger da på slippet, ikke på det som var.
   */
  const endre = (endring: (naa: Forsideoppsett) => Forsideoppsett) => onEndre(endring, { etterDrag: true })

  /**
   * Fokus til håndtaket på et panel når det er tegnet, eller til + når det ikke
   * finnes. Har brukeren gått videre før det (som inn i +-menyen), står fokus
   * der: det flyttes bare fra der det var, eller når det forsvant med knappen.
   */
  const fokuser = (modul: Forsidemodul | undefined) => {
    const fra = document.activeElement
    requestAnimationFrame(() => {
      const naa = document.activeElement
      if (naa && naa !== document.body && naa !== fra) return
      const rot = flate.current?.parentElement
      const kort = [...(rot?.querySelectorAll<HTMLElement>('[data-dnd-id]') ?? [])].find((k) => k.dataset.dndId === modul)
      const mal = kort?.querySelector<HTMLElement>(HANDTAK)
      ;(mal ?? rot?.querySelector<HTMLElement>('.forside__leggtil button'))?.focus()
    })
  }

  // Dra og slipp: `til` er kolonnen og `indeks` plassen der, blant panelene brukeren så. Ingenting
  // annet har endret dem under draget, så slippet tas i bruk med en gang, før det som venter.
  const dratt = ({ id, til, indeks }: Flytting) => {
    if (erForsidemodul(id) && erKolonne(til)) onEndre((naa) => flyttTil(naa, id, til, indeks, tilgang))
  }
  const veileder = useMemo(() => samlet(flate), [])
  // Innholdet i et panel som dras over i den andre kolonnen, står med det brukeren holdt på med.
  const plass = useFastplass<Forsidemodul>('forside__innhold')
  useSortering(flate, dratt, navnPaaKolonne, true, { loddrett: false, rullInne: false, innenfor: '.forside__paneler', aktivator: 'handtak', veileder })

  const taBort = (modul: Forsidemodul, kolonne: Kolonne) => {
    const liste = kolonner[kolonne]
    const i = liste.indexOf(modul)
    endre((naa) => skjul(naa, modul, tilgang))
    fokuser(liste[i + 1] ?? liste[i - 1])
  }

  /** Den korteste kolonnen, eller den siste når de står under hverandre, så panelet kommer ved +. */
  const nyKolonne = (): Kolonne => {
    const [v, h] = KOLONNER.map((k) => flate.current?.querySelector(`[data-dnd-container="${k}"]`)?.getBoundingClientRect())
    if (!v || !h || h.top >= v.bottom) return 'hoyre'
    return h.height < v.height ? 'hoyre' : 'venstre'
  }

  return (
    <>
      <div ref={flate} className="forside__paneler">
        {KOLONNER.map((kolonne) => (
          <div key={kolonne} className="forside__kolonne" data-dnd-container={kolonne} data-tar={PANEL}>
            {kolonner[kolonne].map((modul) => {
              const { tittel, fast } = FORSIDEMODULER[modul]
              return (
                <div key={modul} className="forside__modul" data-dnd-id={modul} data-slag={PANEL} data-navn={tittel} tabIndex={-1}>
                  <Draghandtak tittel={`Flytt ${tittel}`} fokuserbar liggende />
                  {!fast && (
                    <Ikonknapp
                      ikon="close"
                      etikett={`Ta bort ${tittel} fra forsiden`}
                      variant="kant"
                      storrelse="liten"
                      className="forside__lukk"
                      onClick={() => taBort(modul, kolonne)}
                    />
                  )}
                  <div ref={plass.feste(modul)} />
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {KOLONNER.flatMap((kolonne) => kolonner[kolonne]).map((modul) => plass.innhold(modul, <Forsidepanel modul={modul} />))}
      {(skjulte.length > 0 || !standard) && (
        <div className="forside__leggtil">
          <Nedtrekksmeny knapp={{ ikon: 'plus', etikett: 'Legg til panel', variant: 'kant' }} etikett="Legg til panel" lag="forsidepaneler" lat>
            {(lukk) => (
              <>
                {skjulte.map((modul) => (
                  <Menyvalg
                    key={modul}
                    ikon={FORSIDEMODULER[modul].ikon}
                    tekst={FORSIDEMODULER[modul].tittel}
                    onClick={() => {
                      const kolonne = nyKolonne()
                      endre((naa) => leggTil(naa, modul, kolonne, tilgang))
                      lukk()
                      fokuser(modul)
                    }}
                  />
                ))}
                {!standard && (
                  <Menyvalg
                    ikon="reset"
                    tekst="Gjenopprett standard"
                    onClick={() => {
                      endre((naa) => gjenopprettStandard(naa, tilgang))
                      lukk()
                    }}
                  />
                )}
              </>
            )}
          </Nedtrekksmeny>
        </div>
      )}
    </>
  )
}
