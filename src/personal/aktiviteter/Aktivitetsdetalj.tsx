/**
 * Lesevisningen av en aktivitet (#701, §10.1–10.3 i
 * docs/personal-aktiviteter.md): for den som ser forekomsten, men ikke kan
 * endre den, og for en passert forekomst, også når eieren eller den lokale
 * administratoren åpner den (historikken kan ikke endres, §9.3). Samme oppbygging som redigeringen, uten kontroller: tittel,
 * beskrivelse og kategori; tidspunktet; gjentakelsen; og hvem den gjelder.
 * Ingen lagre-, slette- eller overføringsknapper, og bare det lesesvaret
 * (`personal_aktiviteter`) gir den innloggede.
 */
import type { ReactNode } from 'react'
import { aktivitetstid, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { Aktivitetsvisning } from './modell'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { KIkon, type Kikonnavn } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { kategoriikon } from './visning'
import './aktivitetsredigering.css'

/** «Fredag 4. desember 2026», eller fra–til over flere dager. */
const datotekst = (f: Pick<Aktivitetsforekomst, 'dato' | 'sluttdato'>) =>
  f.dato === f.sluttdato ? dato.langAar(f.dato) : `${dato.langAar(f.dato)} – ${dato.langAar(f.sluttdato)}`

function Linje({ ikon, navn, children }: { ikon: Kikonnavn; navn: string; children: ReactNode }) {
  return (
    <div className="aktred__bolk aktred__linje">
      <dt className="felt__merkelapp">{navn}</dt>
      <dd>
        <KIkon navn={ikon} storrelse="ui" />
        <span>{children}</span>
      </dd>
    </div>
  )
}

export interface AktivitetsdetaljProps {
  forekomst: Aktivitetsvisning
  /** En kort merknad øverst, som at aktiviteten er passert. */
  merknad?: string
  /** Under detaljene: statusen aktiviteten gir, og «Slå av for meg» (`Statusbortvalg`, #828). */
  tillegg?: ReactNode
  onLukk: () => void
}

export function Aktivitetsdetalj({ forekomst: f, merknad, tillegg, onLukk }: AktivitetsdetaljProps) {
  return (
    <Modallag
      apen
      tittel={f.tittel}
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <div className="aktred__knapper">
          <Button variant="subtle" onClick={onLukk}>
            Lukk
          </Button>
        </div>
      }
    >
      {merknad && <p className="notis aktred__merknad">{merknad}</p>}
      <dl className="aktred__detalj">
        <div className="aktred__bolk">
          {f.beskrivelse && (
            <>
              <dt className="kun-skjermleser">Beskrivelse</dt>
              <dd className="aktred__tekst">{f.beskrivelse}</dd>
            </>
          )}
          <dt className="kun-skjermleser">Kategori</dt>
          <dd>
            <span className="aktred__kategori">
              <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
              {f.kategori.navn}
            </span>
          </dd>
        </div>
        <Linje ikon="kalender" navn="Tidspunkt">
          {datotekst(f)}, {aktivitetstid(f).toLowerCase()}
        </Linje>
        {f.gjentas && (
          <Linje ikon="gjenta" navn="Gjentakelse">
            {f.endret ? 'Del av en serie, endret for denne datoen' : 'Del av en serie'}
          </Linje>
        )}
        <Linje ikon="grupper" navn="Fagmiljø">
          {f.omfang.navn}
        </Linje>
      </dl>
      {tillegg}
    </Modallag>
  )
}
