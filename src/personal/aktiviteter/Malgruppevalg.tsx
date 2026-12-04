/**
 * Hvem en aktivitet gjelder (§3.2, A-AKT-02): alle i fagmiljøet, utvalgte
 * stillinger eller utvalgte personer. Stillingen vurderes per dato på
 * serveren, med stillingshistorikken; personene er medarbeiderne som er med
 * fremover. Serveren avviser en tom målgruppe og personer utenfor fagmiljøet.
 */
import { useId } from 'react'
import type { Malgruppe } from '@delt/personal/aktiviteter'
import type { StaffCategory } from '@delt/personal/types'

export interface Malgruppeperson {
  id: string
  navn: string
}

const VALG: { type: Malgruppe['type']; tekst: string }[] = [
  { type: 'alle', tekst: 'Alle i fagmiljøet' },
  { type: 'stillinger', tekst: 'Utvalgte stillinger' },
  { type: 'personer', tekst: 'Utvalgte personer' },
]

const tom = (type: Malgruppe['type']): Malgruppe =>
  type === 'alle' ? { type } : type === 'stillinger' ? { type, stillinger: [] } : { type, personer: [] }

const veksle = (liste: readonly string[], id: string, valgt: boolean) => (valgt ? [...liste.filter((x) => x !== id), id] : liste.filter((x) => x !== id))

export function Malgruppevalg({
  malgruppe,
  stillinger,
  personer,
  disabled,
  onEndre,
}: {
  malgruppe: Malgruppe
  stillinger: readonly StaffCategory[]
  personer: readonly Malgruppeperson[]
  disabled?: boolean
  onEndre: (m: Malgruppe) => void
}) {
  const id = useId()
  const avkryssinger = (alle: readonly { id: string; navn: string }[], valgte: readonly string[], endre: (liste: string[]) => void, navn: string) => (
    <div className="avkryssinger aktivitet__malgruppeliste" role="group" aria-label={navn}>
      {alle.map((x) => (
        <label key={x.id} className="avkryssing">
          <input type="checkbox" checked={valgte.includes(x.id)} disabled={disabled} onChange={(e) => endre(veksle(valgte, x.id, e.target.checked))} />
          {x.navn}
        </label>
      ))}
    </div>
  )
  return (
    <fieldset className="personalfelt aktivitet__malgruppe">
      <legend className="felt__merkelapp">Hvem gjelder den?</legend>
      <div className="aktivitet__malgruppevalg">
        {VALG.map((v) => (
          <label key={v.type} className="avkryssing">
            <input
              type="radio"
              name={`${id}-malgruppe`}
              checked={malgruppe.type === v.type}
              disabled={disabled}
              onChange={() => onEndre(tom(v.type))}
            />
            {v.tekst}
          </label>
        ))}
      </div>
      {malgruppe.type === 'stillinger' &&
        avkryssinger(
          stillinger.map((s) => ({ id: s.id, navn: s.name })),
          malgruppe.stillinger,
          (liste) => onEndre({ type: 'stillinger', stillinger: liste }),
          'Stillinger',
        )}
      {malgruppe.type === 'personer' &&
        avkryssinger(personer, malgruppe.personer, (liste) => onEndre({ type: 'personer', personer: liste }), 'Personer')}
    </fieldset>
  )
}
