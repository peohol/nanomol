import { addDays } from '@delt/personal/dates'
import { useId } from 'react'
import { Button } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { useBevart } from '../../oppdatering/Bevaring'
import { kortDato } from '../datoer'
import { settOppstart } from '../kommandoer'
import { oppstart, periodestart, type Innstillinger, type Medarbeider, type Medarbeidergrunnlag } from './modell'

/**
 * Den første arbeidsdagen for en som er lagt inn før hen begynner (#1067).
 * Før den står medarbeideren skravert i kalenderen («Ikke begynt») og regnes
 * ikke med; det som alt er lagt inn fra i dag til dagen før, fjernes.
 * Databasen avgjør reglene (`personal_sett_oppstart`); feilen derfra vises.
 */
export function Oppstart({
  fagmiljo,
  medarbeider: m,
  grunnlag: { iDag },
  arbeider,
  onLagre,
}: {
  fagmiljo: string
  medarbeider: Medarbeider
  grunnlag: Medarbeidergrunnlag
  arbeider: boolean
  onLagre: (endring: () => Promise<Innstillinger>) => Promise<boolean>
}) {
  const id = useId()
  const naa = oppstart(m)
  // Tidligst dagen etter at medarbeideren ble lagt til.
  const tidligst = addDays(naa?.lagtTil ?? periodestart(m), 1)
  // Uten en lagret dato står feltet tomt: en forhåndsutfylt dato ser ut som en lagret verdi (#1111).
  const [dato, setDato] = useBevart(`personal-oppstart-${m.id}`, naa?.dato ?? '')
  const sett = (ny: string | null) => onLagre(() => settOppstart(fagmiljo, m.id, ny, m.revisjon))

  return (
    <section className="personalvaktandel" aria-labelledby={`${id}-tittel`}>
      <h3 id={`${id}-tittel`} className="personalvaktandel__hode">
        <span>Første arbeidsdag</span>
        {naa && <strong>{kortDato(naa.dato)}</strong>}
      </h3>
      {naa && (
        <ul className="personalvaktandel__liste" aria-label="Oppstartsdato">
          <li>
            <span>
              Lagt til {kortDato(naa.lagtTil)}, {naa.dato > iDag ? 'begynner' : 'begynte'} {kortDato(naa.dato)}
            </span>
            <Button variant="kant" icon={<Ikon navn="trash" />} disabled={arbeider} onClick={() => void sett(null)} aria-label="Fjern oppstartsdatoen">
              Fjern
            </Button>
          </li>
        </ul>
      )}
      <form
        className="personalvaktandel__rad"
        aria-label="Første arbeidsdag"
        onSubmit={(e) => {
          e.preventDefault()
          void sett(dato)
        }}
      >
        <label className="felt">
          <span className="felt__merkelapp">{naa ? 'Ny dato' : 'Dato'}</span>
          <input className="felt__inndata" type="date" min={tidligst} required value={dato} aria-describedby={`${id}-hjelp`} onChange={(e) => setDato(e.target.value)} />
        </label>
        <Button type="submit" variant="kant" disabled={arbeider || !dato || dato === naa?.dato}>
          Sett
        </Button>
      </form>
      <p className="felt__hjelp" id={`${id}-hjelp`}>
        For en nyansatt som er lagt inn før hen begynner. Dagene før står skravert i kalenderen som «Ikke begynt», uten vakter, og det som alt er lagt inn
        der, fjernes.
      </p>
    </section>
  )
}
