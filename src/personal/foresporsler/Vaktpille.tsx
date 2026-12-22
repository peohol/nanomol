/**
 * Vaktene og personene i vaktforespørslene, tegnet som i kalenderen (#1242,
 * docs/personal-design.md «Vaktforespørsler», Peder 22.12.2026): en vakt er en
 * farget pille med statusens ikon og navn, med datoen på linjen under
 * («Tir 29. des»), og en person står med profilbildet foran navnet. Felles
 * for kortet i vinduet, banneret på forsiden og bekreftelsen av et bytte.
 */
import type { ReactNode } from 'react'
import type { IsoDate } from '@delt/personal/types'
import { ukedagsdato } from '../datoer'
import { Avatar, KIkon, StatusIkon } from '../kalender/deler'
import { toneKlasse } from '../kalender/visning'
import type { Profilbilde } from '../medarbeidere/modell'
import type { Statusutseende } from './modell'
import '../kalender/kalender.css'
import './foresporsler.css'

/** Statusen som en farget pille med ikonet, og datoen under når den er gitt. `etter` står i pillen etter navnet (klokkeslettet). */
export function Vaktpille({ utseende, dato, etter }: { utseende: Statusutseende; dato?: IsoDate | undefined; etter?: string | undefined }) {
  const pille = (
    <span className={`vfpille ${toneKlasse(utseende)}`}>
      <StatusIkon def={utseende} />
      <span className="vfpille__navn">{utseende.name}</span>
      {etter ? <span className="vfpille__etter">{etter}</span> : null}
    </span>
  )
  if (!dato) return pille
  return (
    <span className="vfvakt">
      {pille}
      <span className="vfvakt__dato">
        <KIkon navn="kalender" className="vfvakt__datoikon" />
        {ukedagsdato(dato)}
      </span>
    </span>
  )
}

/** En person i et bytte: navnet, profilbildet fra kalenderen (`id`) eller fra forespørselen (`bilde`). */
export interface Byttepart {
  navn: string
  id?: string | undefined
  bilde?: Profilbilde | undefined
}

/** Profilbildet foran navnet (eller initialene uten bilde). `navn` er det som står; bildet hører til `part`. */
export function Personmerke({ part, navn = part.navn, stor }: { part: Byttepart; navn?: ReactNode; stor?: boolean }) {
  return (
    <span className="vfperson" data-stor={stor ? '' : undefined}>
      <Avatar navn={part.navn} id={part.id} bilde={part.bilde} />
      <span className="vfperson__navn">{navn}</span>
    </span>
  )
}

/**
 * Hva hver av de to har nå og etter byttet: `du` har vakten `din`, `kollega`
 * har vakten `kollegaens`; etter byttet omvendt.
 */
export function Byttetabell({
  du,
  kollega,
  vakt,
  din,
  kollegaens,
}: {
  du: Byttepart
  kollega: Byttepart
  vakt: Statusutseende
  din: IsoDate
  kollegaens: IsoDate
}) {
  return (
    <table className="vfkort__bytte">
      <caption className="kun-skjermleser">Vaktene før og etter byttet</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">
            <Personmerke part={du} navn="Du" />
          </th>
          <th scope="col">
            <Personmerke part={kollega} />
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Nå</th>
          <td>
            <Vaktpille utseende={vakt} dato={din} />
          </td>
          <td>
            <Vaktpille utseende={vakt} dato={kollegaens} />
          </td>
        </tr>
        <tr data-etter="">
          <th scope="row">Etter bytte</th>
          <td>
            <Vaktpille utseende={vakt} dato={kollegaens} />
          </td>
          <td>
            <Vaktpille utseende={vakt} dato={din} />
          </td>
        </tr>
      </tbody>
    </table>
  )
}
