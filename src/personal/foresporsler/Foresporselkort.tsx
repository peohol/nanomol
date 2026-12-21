/**
 * Én innkommende vaktforespørsel, slik mottakeren ser den i vinduet og i «Min
 * plan» (#1242, docs/personal-design.md «Vaktforespørsler»): vakten, det
 * mottakeren alt har den dagen og de nærmeste vaktene, fristen med dato og
 * klokkeslett, og svarene.
 *
 * - En overtakelse sier aldri hvem som gir vakten bort, og aldri hvorfor
 *   mottakeren er spurt. Et bytte sier hvem som foreslår det, og viser hva
 *   hver av dem har nå og etter byttet.
 * - Å avslå er like lett som å godta: de to står side om side, like store og
 *   i samme form, uten farge som presser mot det ene. «Bestem senere» og «Se
 *   i kalenderen» svarer ikke.
 */
import { Fragment, useId } from 'react'
import { formatDateLong } from '@delt/personal/dates'
import { Knappelenke } from '../../components/Button'
import { personaladresse } from '../../domain/rute'
import { KIkon, Knapp } from '../kalender/deler'
import { klokkeslett } from '../kalender/visning'
import { frist, snart, sporsmal, vakttekst, type Kalenderlinje, type Vaktforesporsel } from './modell'
import type { Svar, Utfall } from './svar'
import './foresporsler.css'

export interface Foresporselkortprops {
  f: Vaktforesporsel
  tidssone: string
  /** Serverens klokke nå (ms), til markeringen når fristen er nær. */
  naa: number
  onSvar: (f: Vaktforesporsel, s: Svar) => void
  /** Et svar på denne er på vei: knappene er låst. */
  arbeider: boolean
  utfall?: Utfall | undefined
  /** «Bestem senere» (bare i vinduet). */
  onSenere?: (() => void) | undefined
  /** «Se i kalenderen» er trykket (vinduet lukkes, så kalenderen ses; tilbake i nettleseren går hit). */
  onSeKalender?: (() => void) | undefined
  /** Overskriftsnivået (2 i vinduet, 3 under en overskrift i «Min plan»). */
  niva?: 2 | 3
}

const linjetekst = (l: Kalenderlinje) => {
  const tid = klokkeslett(l.tid ? { time: l.tid } : undefined)
  return [l.navn, l.dato ? formatDateLong(l.dato, false) : null, tid].filter(Boolean).join(' ')
}

export function Foresporselkort({ f, tidssone, naa, onSvar, arbeider, utfall, onSenere, onSeKalender, niva = 2 }: Foresporselkortprops) {
  const id = useId()
  const H = niva === 2 ? 'h2' : 'h3'
  const bytte = f.art === 'bytte' && f.motpart
  const nar = f.svarfrist && snart(f.svarfrist, naa)
  if (utfall && utfall.tone !== 'feil') {
    return (
      <article className="vfkort vfkort--besvart" aria-labelledby={id}>
        <p id={id} className="vfkort__utfall" role="status">
          <KIkon navn={utfall.tone === 'ok' ? 'done' : 'minevakter'} className="vfkort__utfallsikon" />
          {utfall.tekst}
        </p>
      </article>
    )
  }
  return (
    <article className="vfkort" aria-labelledby={id} data-snart={nar ? '' : undefined}>
      <H id={id} className="vfkort__sporsmal">
        {sporsmal(f)}
      </H>
      {bytte ? (
        <table className="vfkort__bytte">
          <caption className="kun-skjermleser">Vaktene før og etter byttet</caption>
          <thead>
            <tr>
              <td />
              <th scope="col">Du</th>
              <th scope="col">{f.initiativtaker}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Nå</th>
              <td>{vakttekst(f.navn, f.motpart!.dato)}</td>
              <td>{vakttekst(f.navn, f.dato)}</td>
            </tr>
            <tr data-etter="">
              <th scope="row">Etter bytte</th>
              <td>{vakttekst(f.navn, f.dato)}</td>
              <td>{vakttekst(f.navn, f.motpart!.dato)}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p className="vfkort__vakt">
          <KIkon navn="vakt" className="vfkort__vaktikon" />
          <span>
            <strong>{f.navn}</strong> {formatDateLong(f.dato)}
          </span>
        </p>
      )}
      <dl className="vfkort__kalender">
        <div>
          <dt>{bytte ? `${capitalize(formatDateLong(f.dato, false))} har du` : 'Denne dagen har du'}</dt>
          <dd>{f.dagen.length ? f.dagen.map(linjetekst).join(', ') : 'Ingen andre registrerte oppgaver'}</dd>
        </div>
        {f.naermeste.length ? (
          <div>
            <dt>Dine nærmeste vakter</dt>
            <dd>
              {f.naermeste.map((l, i) => (
                <Fragment key={`${l.dato}-${l.status}`}>
                  {i ? <br /> : null}
                  {linjetekst(l)}
                </Fragment>
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
      {f.svarfrist ? (
        <p className="vfkort__frist">
          <KIkon navn="klokke" className="vfkort__fristikon" />
          Svar innen {frist(tidssone, f.svarfrist)}.
        </p>
      ) : null}
      {utfall ? (
        <p className="vfkort__feil" role="alert">
          {utfall.tekst}
        </p>
      ) : null}
      <div className="vfkort__svar" role="group" aria-label="Svar">
        <Knapp variant="sekundar" disabled={arbeider} onClick={() => onSvar(f, 'avsla')}>
          Avslå
        </Knapp>
        <Knapp variant="sekundar" disabled={arbeider} onClick={() => onSvar(f, 'godta')}>
          {f.art === 'bytte' ? 'Godta bytte' : 'Overta vakten'}
        </Knapp>
      </div>
      <div className="vfkort__andre">
        <Knappelenke
          variant="kant"
          href={personaladresse('kalender', f.dato, f.fagmiljo)}
          icon={<KIkon navn="kalender" storrelse="ui" />}
          onClick={onSeKalender}
        >
          Se i kalenderen
        </Knappelenke>
        {onSenere ? (
          <Knapp variant="subtle" onClick={onSenere}>
            Bestem senere
          </Knapp>
        ) : null}
      </div>
    </article>
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
