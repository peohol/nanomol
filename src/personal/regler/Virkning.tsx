import { ruleImpact, type RuleImpact } from '@delt/personal/commands'
import { personById, statusIndex, type Presence } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import { Kalenderfeil } from '../kalender/api'
import { dato, flertall } from '../kalender/visning'
import { GRUNNLAG_ENDRET, hentVirkningsgrunnlag, lagreRegler } from './api'

/** Koden databasen gir når rollen ikke (lenger) gir tilgang. */
const TILGANG_MANGLER = '42501'

/** Så mange rader vises i hver liste; resten telles. */
export const MAKS_RADER = 50

const TILSTEDE: Record<Presence, string> = { present: 'til stede', away: 'fraværende', off: 'ikke arbeidsdag' }

/**
 * Virkningen av utkastet før det lagres (A-REG-04, K-KON-3): fra i dag og
 * minst 365 dager frem, eller til den siste registreringen, regnet med
 * domenets `ruleImpact` på et grunnlag hentet i én sammenheng (`api.ts`).
 * Ingenting av det som er lagret, endres: registreringer som blir ugyldige,
 * står og vises i kalenderen til en planlegger rydder.
 *
 * «Lagre» sender versjonen utkastet bygger på og stempelet for grunnlaget.
 * Har en annen lagret en ny versjon imens, forkastes utkastet (A-REG-05). Er
 * kalenderen, medarbeiderne eller dagen endret siden virkningen ble regnet
 * ut, avviser databasen lagringen, og den nye virkningen vises før noe kan
 * lagres: det som bekreftes, er alltid virkningen som lagres.
 */
export function Virkning({
  fagmiljo,
  versjon,
  utkast,
  onLukk,
  onLagret,
  onEndretImens,
}: {
  fagmiljo: string
  /** Versjonen av oppsettet utkastet bygger på. */
  versjon: number
  utkast: RuleSet
  onLukk: () => void
  onLagret: () => void
  /** Databasen har en nyere versjon enn utkastet bygger på, eller rollen er en annen. */
  onEndretImens: () => void
}) {
  const hent = useCallback(() => hentVirkningsgrunnlag(fagmiljo), [fagmiljo])
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const grunnlag = tilstand.status === 'klar' ? tilstand.data : null
  const virkning = useMemo(() => (grunnlag ? ruleImpact(grunnlag.tilstand, utkast, grunnlag.iDag) : null), [grunnlag, utkast])
  const [arbeider, setArbeider] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  /** Stempelet databasen avviste: virkningen som vises, er ikke lenger den som ville blitt lagret. */
  const [avvist, setAvvist] = useState<string | null>(null)
  const utdatert = grunnlag !== null && grunnlag.stempel === avvist

  // Et grunnlag med en annen versjon enn utkastet bygger på: en annen har lagret imens.
  const annenVersjon = grunnlag !== null && grunnlag.versjon !== versjon
  const vedEndretImens = useRef(onEndretImens)
  vedEndretImens.current = onEndretImens
  useEffect(() => {
    if (annenVersjon) vedEndretImens.current()
  }, [annenVersjon])

  const lagre = async () => {
    if (!grunnlag || utdatert) return
    setArbeider(true)
    setFeil(null)
    try {
      await lagreRegler(fagmiljo, grunnlag, utkast, versjon)
      onLagret()
      return
    } catch (e) {
      // Ved en konflikt står «Lagre» sperret til oppsettet er hentet på nytt og utkastet forkastet.
      if (e instanceof Kalenderfeil && e.konflikt) return onEndretImens()
      if (e instanceof Kalenderfeil && e.kode === GRUNNLAG_ENDRET) {
        setAvvist(grunnlag.stempel)
        void hentPaNytt()
      } else {
        setFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
        // Rollen kan være en annen nå: siden hentes på nytt, og fanen forsvinner om den ikke gjelder lenger.
        if (e instanceof Kalenderfeil && e.kode === TILGANG_MANGLER) onEndretImens()
      }
    }
    setArbeider(false)
  }

  return (
    <Modallag
      apen
      bred
      tittel="Virkningen fra i dag"
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <div className="personalregler__knapper">
          <Button variant="subtle" onClick={onLukk}>
            Tilbake
          </Button>
          <Button onClick={() => void lagre()} disabled={arbeider || !virkning || annenVersjon || utdatert}>
            Lagre
          </Button>
        </div>
      }
    >
      <div className="personalregler__virkning">
        <p>Registreringene, historikken og den publiserte planen endres ikke.</p>
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
        {tilstand.status === 'laster' && <p className="personaltomt">Regner ut virkningen …</p>}
        {tilstand.status === 'feil' && (
          <div>
            <p className="skjemafeil" role="alert">
              {tilstand.melding}
            </p>
            <Button variant="kant" onClick={() => void hentPaNytt()}>
              Prøv igjen
            </Button>
          </div>
        )}
        {avvist !== null && (
          <div className="notis" role="status">
            <p>{utdatert ? 'Kalenderen er endret siden virkningen ble regnet ut. Den nye virkningen må hentes før du kan lagre.' : 'Kalenderen ble endret mens du så på virkningen. Dette er virkningen slik den er nå.'}</p>
            {utdatert && tilstand.status === 'klar' && !arbeider && (
              <Button variant="kant" onClick={() => void hentPaNytt()}>
                Hent på nytt
              </Button>
            )}
          </div>
        )}
        {grunnlag?.forslag && (
          <p className="notis" role="status">
            Forslaget i Vaktfordeling må oppdateres etter lagringen.
          </p>
        )}
        {virkning && grunnlag && <Virkningsliste virkning={virkning} tilstand={grunnlag.tilstand} utkast={utkast} />}
      </div>
    </Modallag>
  )
}

function Virkningsliste({ virkning, tilstand, utkast }: { virkning: RuleImpact; tilstand: PlannerState; utkast: RuleSet }) {
  const statuser = useMemo(() => new Map([...statusIndex(tilstand.rules), ...statusIndex(utkast)]), [tilstand.rules, utkast])
  const navn = (id: string) => personById(tilstand, id)?.name ?? 'Ukjent medarbeider'
  const status = (id: string) => statuser.get(id)?.name ?? id
  const sortert = <T,>(liste: readonly T[], e: (x: T) => CalendarEntry) =>
    [...liste].sort((a, b) => e(a).date.localeCompare(e(b).date) || navn(e(a).personId).localeCompare(navn(e(b).personId), 'nb'))
  const ingen = !virkning.coverage.length && !virkning.newlyInvalid.length && !virkning.newlyValid.length && !virkning.presence.length

  return (
    <>
      <p className="personaltabell__dempet">Vurdert til og med {dato.langAar(virkning.horizon)}.</p>
      {ingen && <p>Ingen vakter eller registreringer påvirkes.</p>}
      {virkning.coverage.length > 0 && (
        <Liste tittel="Udekkede plasser" antall={virkning.coverage.length} kolonner={['Dato', 'Status', 'Før', 'Etter']}>
          {virkning.coverage.slice(0, MAKS_RADER).map((c) => (
            <tr key={`${c.date}|${c.statusId}`}>
              <td>{dato.kort(c.date)}</td>
              <td>{status(c.statusId)}</td>
              <td className="personaltabell__tall">{c.missingBefore}</td>
              <td className={`personaltabell__tall${c.missingAfter > c.missingBefore ? ' personalregler__verre' : ''}`}>{c.missingAfter}</td>
            </tr>
          ))}
        </Liste>
      )}
      {virkning.newlyInvalid.length > 0 && (
        <Liste tittel="Blir ugyldige" antall={virkning.newlyInvalid.length} kolonner={['Medarbeider', 'Dato', 'Status', 'Hvorfor']}>
          {sortert(virkning.newlyInvalid, (x) => x.entry)
            .slice(0, MAKS_RADER)
            .map(({ entry, reasons }) => (
              <tr key={entry.id}>
                <td>{navn(entry.personId)}</td>
                <td>{dato.kort(entry.date)}</td>
                <td>{status(entry.statusId)}</td>
                <td className="personalregler__arsak">{reasons.join(' ')}</td>
              </tr>
            ))}
        </Liste>
      )}
      {virkning.newlyValid.length > 0 && (
        <Liste tittel="Blir gyldige" antall={virkning.newlyValid.length} kolonner={['Medarbeider', 'Dato', 'Status']}>
          {sortert(virkning.newlyValid, (x) => x)
            .slice(0, MAKS_RADER)
            .map((e) => (
              <tr key={e.id}>
                <td>{navn(e.personId)}</td>
                <td>{dato.kort(e.date)}</td>
                <td>{status(e.statusId)}</td>
              </tr>
            ))}
        </Liste>
      )}
      {virkning.presence.length > 0 && (
        <Liste tittel="Endret tilstedeværelse" antall={virkning.presence.length} kolonner={['Medarbeider', 'Dato', 'Før', 'Etter']}>
          {virkning.presence.slice(0, MAKS_RADER).map((p) => (
            <tr key={`${p.date}|${p.personId}`}>
              <td>{navn(p.personId)}</td>
              <td>{dato.kort(p.date)}</td>
              <td>{TILSTEDE[p.before]}</td>
              <td>{TILSTEDE[p.after]}</td>
            </tr>
          ))}
        </Liste>
      )}
    </>
  )
}

function Liste({ tittel, antall, kolonner, children }: { tittel: string; antall: number; kolonner: readonly string[]; children: React.ReactNode }) {
  return (
    <section className="personalregler__liste">
      <h3>
        {tittel}: {antall}
      </h3>
      <div className="personaltabell__ramme">
        <table className="personaltabell" aria-label={tittel}>
          <thead>
            <tr>
              {kolonner.map((k) => (
                <th key={k} scope="col">
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {antall > MAKS_RADER && <p className="personaltabell__dempet">… og {flertall(antall - MAKS_RADER, 'rad', 'rader')} til.</p>}
    </section>
  )
}
