/**
 * «Del opp ønsket» (#1048, docs/personal.md §6.6): en diskret «…»-meny på
 * ønsket med oppdelingen og sammenslåingen. Delene er en del av den foreløpige
 * vurderingen (lagres med den, felles for de ferieansvarlige) og vurderes hver
 * for seg; først bekreftelsen gjør dem til godkjent og avvist ferie.
 */
import { useId, useState } from 'react'
import { datospenn } from '@delt/personal/forlop'
import type { Onskedel } from '@delt/personal/ferie'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { Menyvalg, Nedtrekksmeny } from '../../components/toppmeny/Nedtrekksmeny'
import { Knapp } from '../kalender/deler'
import { dato } from '../kalender/visning'
import type { Ferieonske } from './api'
import { delene, delingspunkter, delOpp, delspenn, slaSammen } from './modell'

export function Onskemeny({ o, hvem, iDag, onVurder }: { o: Ferieonske; hvem: string; iDag: IsoDate; onVurder: (o: Ferieonske, deler: Onskedel[]) => void }) {
  const id = useId()
  const punkter = delingspunkter(o)
  const deler = delene(o)
  const [deler_, settDeler] = useState(false)
  const [etter, settEtter] = useState<IsoDate>('')
  if (!punkter.length && deler.length < 2) return null
  const valgt = punkter.includes(etter) ? etter : (punkter[0] ?? '')
  const forslag = valgt ? delOpp(o, valgt) : deler
  return (
    <>
      <Nedtrekksmeny knapp={{ ikon: 'more', etikett: `Flere valg for ønsket til ${hvem}, ${datospenn(o.fra, o.til, iDag)}`, variant: 'stille', storrelse: 'liten' }} etikett="Ønsket" lag="ferieonske" lat>
        {(lukk) => (
          <>
            {punkter.length > 0 && (
              <Menyvalg
                ikon="split"
                tekst="Del opp ønsket"
                onClick={() => {
                  lukk()
                  settEtter('')
                  settDeler(true)
                }}
              />
            )}
            {deler.length > 1 && (
              <Menyvalg
                ikon="reset"
                tekst="Slå sammen delene"
                onClick={() => {
                  lukk()
                  onVurder(o, slaSammen(o))
                }}
              />
            )}
          </>
        )}
      </Nedtrekksmeny>
      <Modallag
        apen={deler_}
        tittel="Del opp ønsket"
        ikon="split"
        onLukk={() => settDeler(false)}
        fot={
          <div className="ferie__knapper">
            <Knapp variant="subtle" onClick={() => settDeler(false)}>
              Avbryt
            </Knapp>
            <Knapp
              variant="primary"
              data-autofocus=""
              disabled={!valgt}
              onClick={() => {
                onVurder(o, forslag)
                settDeler(false)
              }}
            >
              Del opp
            </Knapp>
          </div>
        }
      >
        <div className="ferie__dialog">
          <p>
            Ønsket til {hvem}, {datospenn(o.fra, o.til, iDag)}, deles i to, og delene vurderes hver for seg. Oppdelingen er foreløpig til du bekrefter, og
            medarbeideren ser bare hvilke datoer som ble godkjent og avvist.
          </p>
          <label className="felt" htmlFor={`${id}-etter`}>
            <span className="felt__etikett">Første del slutter</span>
            <select id={`${id}-etter`} className="felt__inndata" value={valgt} onChange={(e) => settEtter(e.target.value)}>
              {punkter.map((x) => (
                <option key={x} value={x}>
                  {dato.kort(x)}
                </option>
              ))}
            </select>
          </label>
          <ul className="ferie__oversikt" aria-label="Delene">
            {forslag.map((d) => {
              const s = delspenn(o, d)
              return <li key={`${d.fra}|${d.til}`}>{datospenn(s.fra, s.til, iDag)}</li>
            })}
          </ul>
        </div>
      </Modallag>
    </>
  )
}
