/**
 * Overføringen av eierskapet til en serie fra en dato (#701, B3, A-AKT-04):
 * bare den lokale administratoren, og serveren kontrollerer den på nytt.
 * Valgene tas vare på over en oppdatering av appen, og overføringen kan
 * angres som de andre kommandoene. Historikken for en aktivitet står i
 * `Aktivitetshistorikk.tsx` (#957).
 */
import { useCallback, useId, useState } from 'react'
import type { Aktivitetsserie } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import { skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { hentMedlemmer } from '../kommandoer'
import { aktivitetslabel, type Utfort } from './angring'
import { overforAktivitet } from './api'

/**
 * Hvem eierskapet kan overføres til: medlemmene uten den som eier serien nå. En rad laget «som» en syntetisk
 * medarbeider i et testmiljø (`eier.som`) eies av kontoen bare som den medarbeideren, så kontoen selv kan overta
 * den (§10.1).
 */
export const overforingskandidater = <M extends { bruker: string }>(medlemmer: readonly M[], eier: Aktivitetsserie['eier']): M[] =>
  medlemmer.filter((m) => !(m.bruker === eier?.id && !eier?.som))

/** Overføringen av eierskapet fra en dato (fra i dag), til et medlem av fagmiljøet. */
export function Overforing({
  fagmiljo,
  serie,
  iDag,
  onEndret,
  onUtfort,
  onLukk,
}: {
  fagmiljo: string
  serie: Aktivitetsserie
  iDag: IsoDate
  onEndret: () => void
  onUtfort?: Utfort
  onLukk: () => void
}) {
  const id = useId()
  const hent = useCallback(() => hentMedlemmer(fagmiljo), [fagmiljo])
  const { tilstand } = useHenting(hent, fagmiljo)
  const navn = `aktiviteter/${fagmiljo}/overfor/${serie.id}`
  const [eier, settEier] = useBevart(`${navn}/eier`, '')
  const [valgtFra, settFra] = useBevart(`${navn}/fra`, iDag)
  const fra = valgtFra < iDag ? iDag : valgtFra
  const [feil, settFeil] = useState<string | null>(null)
  const [arbeider, settArbeider] = useState(false)
  // Fanen spør før den lukkes mens overføringen er fylt ut og ikke gjort, eller gjøres (#941).
  useSkjemavakt(skjemastatus(eier !== '' || fra !== iDag, arbeider))
  const kandidater = tilstand.status === 'klar' ? overforingskandidater(tilstand.data, serie.eier) : []
  const overfor = async () => {
    if (!eier) return settFeil('Velg den nye eieren.')
    settArbeider(true)
    settFeil(null)
    try {
      const svar = await overforAktivitet(fagmiljo, { serie: serie.id, revisjon: serie.revisjon }, fra, eier)
      settEier('')
      settFra(iDag)
      onEndret()
      onUtfort?.(svar, aktivitetslabel('Overført', serie.tittel), 'Eierskapet er overført.')
      onLukk()
    } catch (e) {
      settFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
      onEndret()
    } finally {
      settArbeider(false)
    }
  }
  return (
    <Modallag
      apen
      tittel="Overfør eierskapet"
      meta={serie.tittel}
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <>
          <Button variant="subtle" onClick={onLukk}>
            Avbryt
          </Button>
          <Button disabled={arbeider || tilstand.status !== 'klar'} onClick={() => void overfor()}>
            Overfør
          </Button>
        </>
      }
    >
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      <p>Nå: {serie.eier?.navn ?? 'Ingen eier (kontoen er slettet)'}</p>
      {tilstand.status === 'feil' && (
        <p className="skjemafeil" role="alert">
          {tilstand.melding}
        </p>
      )}
      <div className="felt">
        <label className="felt__merkelapp" htmlFor={`${id}-eier`}>
          Ny eier
        </label>
        <select id={`${id}-eier`} className="felt__inndata" value={eier} disabled={arbeider} onChange={(e) => settEier(e.target.value)}>
          <option value="">Velg …</option>
          {kandidater.map((m) => (
            <option key={m.bruker} value={m.bruker}>
              {m.navn}
            </option>
          ))}
        </select>
      </div>
      {serie.regel && (
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={`${id}-fra`}>
            Fra og med
          </label>
          <input id={`${id}-fra`} type="date" className="felt__inndata" min={iDag} value={fra} disabled={arbeider} onChange={(e) => e.target.value && settFra(e.target.value)} />
          <p className="felt__hjelp">Tidligere forekomster beholder eieren de hadde.</p>
        </div>
      )}
    </Modallag>
  )
}
