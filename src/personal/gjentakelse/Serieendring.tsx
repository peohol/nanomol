/**
 * «Endre gjentakelsen» for en gjentakende status (#701, A2,
 * docs/personal-aktiviteter.md §9.3): statusen, klokkeslettet, merknaden og
 * regelen for «Denne og alle fremtidige» eller «Hele serien». «Gjentas ikke»
 * stopper serien fra datoen. Utkastet tas vare på ved en oppdatering av appen
 * (`useBevart`); serveren avgjør alt på nytt.
 */
import { useId } from 'react'
import { formatDateNo, formatTime, isValidRange, parseTime } from '@delt/personal/dates'
import { nesteForekomst, type Gjentakelse } from '@delt/personal/gjentakelse'
import { checkNote, NOTE_MAX_LENGTH } from '@delt/personal/privacy'
import { sammeRegel, type Serieinnhold } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { Bryter } from '../../components/Bryter'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from '../kalender/deler'
import { Gjentavelger } from './Gjentavalg'
import { utkastFra, vurder } from './utkast'
import './gjentakelse.css'

export interface Serieendringsvalg {
  id: string
  navn: string
}

export interface SerieendringProps {
  apen: boolean
  /** Navnet utkastet tas vare på under ved en oppdatering av appen. */
  navn: string
  /** Datoen endringen gjelder fra; en ny regel telles fra den. */
  fra: IsoDate
  innhold: Serieinnhold
  regel: Gjentakelse
  /** Datoen `regel` telles fra (delens anker): med den samme regelen står takten og antallet. */
  anker: IsoDate
  /** Statusene som kan gjentas; den serien har, står med selv om den ikke kan det lenger. */
  statuser: readonly Serieendringsvalg[]
  opptatt?: boolean
  /** `regel` null: «Gjentas ikke», serien stoppes fra datoen. */
  onLagre: (ny: { innhold: Serieinnhold; regel: Gjentakelse | null }) => void
  onLukk: () => void
}

export function Serieendring(props: SerieendringProps) {
  return props.apen ? <Innhold {...props} /> : null
}

interface Utkast {
  status: string
  heleDagen: boolean
  fra: string
  til: string
  merknad: string
  regel: Gjentakelse | null
}

const tilFelt = (m: number | undefined) => (m === undefined ? '' : formatTime(m))

function Innhold({ navn, fra, innhold, regel, anker, statuser, opptatt, onLagre, onLukk }: Omit<SerieendringProps, 'apen'>) {
  const id = useId()
  const [u, settU] = useBevart<Utkast>(`serieendring/${navn}`, () => ({
    status: innhold.status,
    heleDagen: !innhold.tid,
    fra: tilFelt(innhold.tid?.start),
    til: tilFelt(innhold.tid?.end),
    merknad: innhold.merknad ?? '',
    regel,
  }))
  const endre = (x: Partial<Utkast>) => settU((f) => ({ ...f, ...x }))
  const merknad = checkNote(u.merknad)
  const start = parseTime(u.fra)
  const slutt = parseTime(u.til)
  const tid = !u.heleDagen && start !== null && slutt !== null ? { start, end: slutt } : null
  const tidFeil = !u.heleDagen && !(tid && isValidRange(tid)) ? 'Til må være senere enn Fra.' : null
  // Den samme regelen telles fortsatt fra ankeret; en ny fra datoen.
  const uendret = !!u.regel && sammeRegel(u.regel, regel)
  const vurdering = u.regel && !uendret ? vurder(fra, utkastFra(fra, u.regel)) : null
  const neste = u.regel ? (uendret ? nesteForekomst(anker, regel, fra) : (vurdering?.forste[0] ?? null)) : null
  const feil = (merknad.ok ? null : merknad.error) ?? tidFeil ?? vurdering?.feil ?? null
  const valg = statuser.some((s) => s.id === u.status) ? statuser : [{ id: u.status, navn: u.status }, ...statuser]

  function lagre() {
    if (feil || !merknad.ok) return
    onLagre({
      innhold: { status: u.status, ...(tid ? { tid } : {}), ...(merknad.value ? { merknad: merknad.value } : {}) },
      regel: u.regel,
    })
  }

  return (
    <Modallag
      apen
      tittel="Endre gjentakelsen"
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={!!feil || opptatt} onClick={lagre}>
            {u.regel ? 'Lagre' : 'Stopp gjentakelsen'}
          </Knapp>
        </div>
      }
    >
      <form
        className="gjenta"
        onSubmit={(e) => {
          e.preventDefault()
          lagre()
        }}
      >
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={`${id}-status`}>
            Status
          </label>
          <select id={`${id}-status`} className="felt__inndata" value={u.status} onChange={(e) => endre({ status: e.target.value })}>
            {valg.map((s) => (
              <option key={s.id} value={s.id}>
                {s.navn}
              </option>
            ))}
          </select>
        </div>
        <Bryter pa={u.heleDagen} onEndre={(heleDagen) => endre({ heleDagen })}>
          Hele dagen
        </Bryter>
        {!u.heleDagen ? (
          <div className="statusboble__tidsrom">
            <label className="felt">
              <span className="felt__merkelapp">Fra</span>
              <input className="felt__inndata" type="time" value={u.fra} onChange={(e) => endre({ fra: e.target.value })} />
            </label>
            <label className="felt">
              <span className="felt__merkelapp">Til</span>
              <input className="felt__inndata" type="time" value={u.til} onChange={(e) => endre({ til: e.target.value })} aria-invalid={tidFeil ? true : undefined} />
            </label>
          </div>
        ) : null}
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={`${id}-merknad`}>
            Merknad
          </label>
          <textarea
            id={`${id}-merknad`}
            className="felt__inndata"
            rows={2}
            maxLength={NOTE_MAX_LENGTH + 20}
            value={u.merknad}
            onChange={(e) => endre({ merknad: e.target.value })}
            aria-invalid={merknad.ok ? undefined : true}
          />
        </div>
        <Gjentavelger navn={`serieendring/${navn}`} start={fra} regel={u.regel} regelStart={uendret ? anker : fra} onEndre={(r) => endre({ regel: r })} />
        <div className="gjenta__vurdering" aria-live="polite">
          {feil ? (
            <p className="gjenta__feil" role="alert">
              {feil}
            </p>
          ) : u.regel ? (
            neste === fra ? null : (
              <p className="gjenta__merknad">{neste ? `Den første datoen er ${formatDateNo(neste)}.` : `Gjentakelsen har ingen datoer fra ${formatDateNo(fra)}.`}</p>
            )
          ) : (
            <p className="gjenta__merknad">Gjentakelsen stoppes fra og med {formatDateNo(fra)}. Datoene før står som før.</p>
          )}
        </div>
      </form>
    </Modallag>
  )
}
