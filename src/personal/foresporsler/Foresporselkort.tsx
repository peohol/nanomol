/**
 * Én innkommende vaktforespørsel, slik mottakeren ser den i vinduet og i «Min
 * plan» (#1242, docs/personal-design.md «Vaktforespørsler», Peder 22.12.2026):
 * spørsmålet med vakten som pille, det mottakeren alt har den dagen, de
 * nærmeste vaktene med datoen i pillen, fristen sett fra nå, og svarene.
 *
 * - En overtakelse sier aldri hvem som gir vakten bort, og aldri hvorfor
 *   mottakeren er spurt. Et bytte sier hvem som foreslår det, med
 *   profilbildet, og hva mottakeren får i stedet for hva, i én setning.
 * - I vinduet med én forespørsel står spørsmålet i vinduets tittel, og kortet
 *   har ingen egen overskrift (`utenOverskrift`).
 * - Å avslå er like lett som å godta: de to står side om side, like store, rød
 *   med kryss og grønn med hake som godkjenningen i Ferie. «Bestem senere» og
 *   «Se i kalenderen» svarer ikke. De samme svarene står i banneret på
 *   forsiden (`Svarknapper`).
 */
import { useId } from 'react'
import { Knappelenke } from '../../components/Button'
import { personaladresse } from '../../domain/rute'
import { KIkon, Knapp } from '../kalender/deler'
import { klokkeslett } from '../kalender/visning'
import { ANSVAR, frist, INGEN_ANDRE, snart, statustekst, statustittel, SVAR_NA, tidspunkt, type Kalenderlinje, type Vaktforesporsel } from './modell'
import type { Svar, Utfall } from './svar'
import { Byttesporsmal, Riktekst, Sporsmal, Vaktpille } from './Vaktpille'
import './foresporsler.css'

export interface Foresporselkortprops {
  f: Vaktforesporsel
  tidssone: string
  /** Serverens klokke nå (ms), til fristen og markeringen når den er nær. */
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
  /** Spørsmålet står alt i vinduets tittel: ingen overskrift i kortet. */
  utenOverskrift?: boolean
  /** Et av flere bytter om den samme vakten: at hen kan svare allerede nå, står over dem (#1258). */
  iGruppe?: boolean
}

/** En linje fra mottakerens kalender som pille: klokkeslettet etter navnet, datoen i pillen når linjen har en. */
const Linjepille = ({ l }: { l: Kalenderlinje }) => (
  <Vaktpille utseende={l.utseende} dato={l.dato} etter={klokkeslett(l.tid ? { time: l.tid } : undefined) || undefined} />
)

/** Det mottakeren alt har den dagen hen ville fått vakten, eller at det er ingenting. Også i banneret. */
export function Dagen({ f }: { f: Vaktforesporsel }) {
  if (!f.dagen.length) return <p className="vfkort__dagen">{INGEN_ANDRE}</p>
  return (
    <div className="vfkort__dagen">
      <p>Den dagen har du også</p>
      <p className="vfkort__piller">
        {f.dagen.map((l, i) => (
          <Linjepille key={`${l.status}-${i}`} l={l} />
        ))}
      </p>
    </div>
  )
}

/** «Svar innen kl. 08.13 i morgen.» med klokken foran; mens mottakeren har fri: at hen kan svare nå, og når fristen ventes (#1258). */
export function Svarfrist({ f, tidssone, naa, className, iGruppe }: { f: Vaktforesporsel; tidssone: string; naa: number; className: string; iGruppe?: boolean | undefined }) {
  if (f.varsling)
    return (
      <div className="vfkort__venter">
        {iGruppe ? null : <p>{SVAR_NA}</p>}
        <p className="vfkort__ansvar">Forventet svarfrist er {tidspunkt(tidssone, f.varsling.frist)}.</p>
      </div>
    )
  if (!f.svarfrist) return null
  return (
    <p className={className}>
      <KIkon navn="klokke" className="vfkort__fristikon" />
      Svar innen {frist(tidssone, f.svarfrist, naa)}.
    </p>
  )
}

/** Avslå og godta, side om side og like store. */
export function Svarknapper({ f, arbeider, onSvar }: Pick<Foresporselkortprops, 'f' | 'arbeider' | 'onSvar'>) {
  return (
    <div className="vfkort__svar" role="group" aria-label="Svar">
      <Knapp variant="primary" ikon="no" className="vfsvar" data-svar="avsla" disabled={arbeider} onClick={() => onSvar(f, 'avsla')}>
        Avslå
      </Knapp>
      <Knapp variant="primary" ikon="yes" className="vfsvar" data-svar="godta" disabled={arbeider} onClick={() => onSvar(f, 'godta')}>
        {f.art === 'bytte' ? 'Godta bytte' : 'Overta vakten'}
      </Knapp>
    </div>
  )
}

/** «Se i kalenderen» på dagen forespørselen gjelder. */
export const SeKalenderen = ({ f, onClick }: { f: Vaktforesporsel; onClick?: (() => void) | undefined }) => (
  <Knappelenke variant="kant" href={personaladresse('kalender', f.dato, f.fagmiljo)} icon={<KIkon navn="kalender" storrelse="ui" />} onClick={onClick}>
    Se i kalenderen
  </Knappelenke>
)

/** Status for en forespørsel den innloggede har sendt: tittelen, hva byttet gir, og når. Felles for «Min plan», vinduet og boblen. */
export function Status({ f, tidssone, naa }: { f: Vaktforesporsel; tidssone: string; naa: number }) {
  const tittel = statustittel(f)
  return (
    <div className="vfstatus">
      {tittel ? (
        <p>
          <strong>{tittel}</strong>
        </p>
      ) : null}
      {statustekst(f, tidssone, naa).map((t, i) => (
        <p key={i}>
          <Riktekst t={t} />
        </p>
      ))}
      <p className="vfkort__ansvar">{ANSVAR}</p>
    </div>
  )
}

/** Utfallet av et svar, der forespørselen sto: «Du har overtatt [Vakt 1] tirsdag 29. desember.» */
export function Utfallslinje({ utfall, id, className = 'vfkort__utfall' }: { utfall: Utfall; id?: string; className?: string }) {
  return (
    <p id={id} className={className} role="status">
      <KIkon navn={utfall.tone === 'ok' ? 'done' : 'minevakter'} className="vfkort__utfallsikon" />
      <span>
        <Riktekst t={utfall.tekst} />
      </span>
    </p>
  )
}

export function Foresporselkort({ f, tidssone, naa, onSvar, arbeider, utfall, onSenere, onSeKalender, niva = 2, utenOverskrift, iGruppe }: Foresporselkortprops) {
  const id = useId()
  const H = niva === 2 ? 'h2' : 'h3'
  const nar = f.svarfrist && snart(f.svarfrist, naa)
  if (utfall && utfall.tone !== 'feil') {
    return (
      <article className="vfkort vfkort--besvart" aria-labelledby={id}>
        <Utfallslinje utfall={utfall} id={id} />
      </article>
    )
  }
  return (
    <article className="vfkort" aria-labelledby={utenOverskrift ? undefined : id} data-snart={nar ? '' : undefined}>
      {utenOverskrift ? null : (
        <H id={id} className="vfkort__sporsmal">
          <Sporsmal f={f} />
        </H>
      )}
      {f.art === 'bytte' ? (
        <p className="vfkort__byttesetning">
          <Byttesporsmal f={f} />
        </p>
      ) : null}
      <Dagen f={f} />
      {f.naermeste.length ? (
        <div className="vfkort__naermeste">
          <p className="vfkort__etikett">Dine nærmeste vakter</p>
          <p className="vfkort__piller">
            {f.naermeste.map((l) => (
              <Linjepille key={`${l.dato}-${l.status}`} l={l} />
            ))}
          </p>
        </div>
      ) : null}
      <Svarfrist f={f} tidssone={tidssone} naa={naa} className="vfkort__frist" iGruppe={iGruppe} />
      {utfall ? (
        <p className="vfkort__feil" role="alert">
          <Riktekst t={utfall.tekst} />
        </p>
      ) : null}
      <Svarknapper f={f} arbeider={arbeider} onSvar={onSvar} />
      <div className="vfkort__andre">
        <SeKalenderen f={f} onClick={onSeKalender} />
        {onSenere ? (
          <Knapp variant="subtle" onClick={onSenere}>
            Bestem senere
          </Knapp>
        ) : null}
      </div>
    </article>
  )
}
