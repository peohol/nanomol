import { ruleImpact, type RuleImpact } from '@delt/personal/commands'
import { personById, statusIndex, type Presence } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { useCallback, useMemo, useState } from 'react'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import { Kalenderfeil } from '../kalender/api'
import type { Kalendergrunnlag } from '../kalender/data'
import { dato, flertall } from '../kalender/visning'
import { hentVirkningsgrunnlag, lagreOppsett } from './api'

/** Så mange rader vises i hver liste; resten telles. */
export const MAKS_RADER = 50

const TILSTEDE: Record<Presence, string> = { present: 'til stede', away: 'fraværende', off: 'ikke arbeidsdag' }

/**
 * Virkningen av utkastet før det lagres (A-REG-04, K-KON-3): fra i dag og
 * minst 365 dager frem, eller til den siste registreringen, regnet med
 * domenets `ruleImpact` på kalenderen slik den står nå. Ingenting av det som
 * er lagret, endres: registreringer som blir ugyldige, står og vises i
 * kalenderen til en planlegger rydder. «Lagre» sender versjonen utkastet
 * bygger på; har en annen lagret imens, avviser databasen det (A-REG-05).
 */
export function Virkning({
  fagmiljo,
  grunnlag,
  utkast,
  onLukk,
  onLagret,
  onEndretImens,
}: {
  fagmiljo: string
  grunnlag: Kalendergrunnlag
  utkast: RuleSet
  onLukk: () => void
  onLagret: () => void
  /** Databasen har en nyere versjon enn utkastet bygger på. */
  onEndretImens: () => void
}) {
  const hent = useCallback(() => hentVirkningsgrunnlag(fagmiljo, grunnlag), [fagmiljo, grunnlag])
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const virkning = useMemo(
    () => (tilstand.status === 'klar' ? ruleImpact(tilstand.data.tilstand, utkast, grunnlag.iDag) : null),
    [tilstand, utkast, grunnlag.iDag],
  )
  const [arbeider, setArbeider] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  const versjon = grunnlag.regelsett[grunnlag.regelsett.length - 1]!.version

  const lagre = async () => {
    setArbeider(true)
    setFeil(null)
    try {
      await lagreOppsett(fagmiljo, grunnlag.enhet, utkast, versjon)
      onLagret()
    } catch (e) {
      // Ved en konflikt står «Lagre» sperret til oppsettet er hentet på nytt og utkastet forkastet.
      if (e instanceof Kalenderfeil && e.konflikt) return onEndretImens()
      setFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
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
          <Button onClick={() => void lagre()} disabled={arbeider || !virkning}>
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
        {tilstand.status === 'klar' && tilstand.data.forslag && (
          <p className="notis" role="status">
            Forslaget i Vaktfordeling må oppdateres etter lagringen.
          </p>
        )}
        {virkning && tilstand.status === 'klar' && <Virkningsliste virkning={virkning} tilstand={tilstand.data.tilstand} utkast={utkast} />}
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
