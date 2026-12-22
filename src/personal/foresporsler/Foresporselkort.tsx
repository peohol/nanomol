/**
 * Én innkommende vaktforespørsel, slik mottakeren ser den i vinduet og i «Min
 * plan» (#1242, docs/personal-design.md «Vaktforespørsler»): vakten, det
 * mottakeren alt har den dagen og de nærmeste vaktene, fristen med dato og
 * klokkeslett, og svarene.
 *
 * - En overtakelse sier aldri hvem som gir vakten bort, og aldri hvorfor
 *   mottakeren er spurt. Et bytte sier hvem som foreslår det, og viser hva
 *   hver av dem har nå og etter byttet.
 * - Vaktene står som fargede piller med datoen under, og personene med
 *   profilbildet foran navnet, som i kalenderen (`Vaktpille`).
 * - Å avslå er like lett som å godta: de to står side om side, like store, rød
 *   med kryss og grønn med hake som godkjenningen i Ferie (Peder 22.12.2026).
 *   «Bestem senere» og «Se i kalenderen» svarer ikke.
 */
import { useId } from 'react'
import { formatDateLong } from '@delt/personal/dates'
import { Knappelenke } from '../../components/Button'
import { personaladresse } from '../../domain/rute'
import { KIkon, Knapp } from '../kalender/deler'
import { klokkeslett } from '../kalender/visning'
import { frist, snart, sporsmal, type Kalenderlinje, type Vaktforesporsel } from './modell'
import type { Svar, Utfall } from './svar'
import { Byttetabell, Personmerke, Vaktpille } from './Vaktpille'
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

/** En linje fra mottakerens kalender som pille: klokkeslettet i pillen, datoen under når linjen har en. */
const Linjepille = ({ l }: { l: Kalenderlinje }) => <Vaktpille utseende={l.utseende} dato={l.dato} etter={klokkeslett(l.tid ? { time: l.tid } : undefined) || undefined} />

export function Foresporselkort({ f, tidssone, naa, onSvar, arbeider, utfall, onSenere, onSeKalender, niva = 2 }: Foresporselkortprops) {
  const id = useId()
  const H = niva === 2 ? 'h2' : 'h3'
  const bytte = f.art === 'bytte' && f.motpart
  const nar = f.svarfrist && snart(f.svarfrist, naa)
  const kollega = bytte ? { navn: f.initiativtaker ?? 'En kollega', bilde: f.initiativtakerbilde } : null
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
        {bytte ? <Personmerke part={kollega!} navn={sporsmal(f)} stor /> : sporsmal(f)}
      </H>
      {bytte ? (
        <Byttetabell du={{ navn: f.motpart!.navn, bilde: f.motpart!.bilde }} kollega={kollega!} vakt={f.utseende} din={f.motpart!.dato} kollegaens={f.dato} />
      ) : (
        <p className="vfkort__vakt">
          <Vaktpille utseende={f.utseende} dato={f.dato} />
        </p>
      )}
      <dl className="vfkort__kalender">
        <div>
          <dt>{bytte ? `${capitalize(formatDateLong(f.dato, false))} har du` : 'Denne dagen har du'}</dt>
          <dd className={f.dagen.length ? 'vfkort__piller' : undefined}>
            {f.dagen.length ? f.dagen.map((l, i) => <Linjepille key={`${l.status}-${i}`} l={l} />) : 'Ingen andre registrerte oppgaver'}
          </dd>
        </div>
        {f.naermeste.length ? (
          <div>
            <dt>Dine nærmeste vakter</dt>
            <dd className="vfkort__piller">
              {f.naermeste.map((l) => (
                <Linjepille key={`${l.dato}-${l.status}`} l={l} />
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
        <Knapp variant="primary" ikon="no" className="vfsvar" data-svar="avsla" disabled={arbeider} onClick={() => onSvar(f, 'avsla')}>
          Avslå
        </Knapp>
        <Knapp variant="primary" ikon="yes" className="vfsvar" data-svar="godta" disabled={arbeider} onClick={() => onSvar(f, 'godta')}>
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
