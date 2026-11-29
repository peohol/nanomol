import { ruleImpact, type RuleImpact } from '@delt/personal/commands'
import { personById, statusIndex, type Presence } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { abonnerKalender, useDagensDato } from '../kalender/Kalenderdata'
import { dato, flertall } from '../kalender/visning'
import { GRUNNLAG_ENDRET, hentVirkningsgrunnlag, lagreRegler, type Virkningsgrunnlag } from './api'

/** Koden databasen gir når rollen ikke (lenger) gir tilgang. */
const TILGANG_MANGLER = '42501'

/** Så mange rader vises i hver liste; resten telles. */
export const MAKS_RADER = 50

const TILSTEDE: Record<Presence, string> = { present: 'til stede', away: 'fraværende', off: 'ikke arbeidsdag' }

/** Hvor lenge ringingene fra dørklokken samles før virkningen regnes ut på nytt. */
const RINGEPAUSE_MS = 300

/** Avvisningen databasen gir når kalenderen ikke finnes for den innloggede, eller rollen ikke gir tilgang. */
const erTilgangsfeil = (e: unknown) => e instanceof FinnesIkke || (e instanceof Kalenderfeil && e.kode === TILGANG_MANGLER)

type Henting = { status: 'laster' } | { status: 'feil'; melding: string } | { status: 'klar'; data: Virkningsgrunnlag }

/**
 * Virkningen av utkastet før det lagres (A-REG-04, K-KON-3): fra i dag og
 * minst 365 dager frem, eller til den siste registreringen, regnet med
 * domenets `ruleImpact` på et grunnlag hentet i én sammenheng (`api.ts`).
 * Ingenting av det som er lagret, endres: registreringer som blir ugyldige,
 * står og vises i kalenderen til en planlegger rydder.
 *
 * Virkningen som vises, er alltid den som lagres: den regnes ut på nytt når
 * dørklokken ringer for fagmiljøet, når siden har hentet grunnlaget på nytt og
 * når dagen skifter, og databasen avviser en lagring fra et grunnlag som er
 * endret (`PT412`). Mens den regnes ut på nytt, eller når det ikke gikk, vises
 * ingen virkning og ingenting kan lagres. Avviser databasen tilgangen
 * (`42501`, eller funksjonen er borte), hentes også siden på nytt.
 * «Lagre» sender versjonen utkastet bygger på; har en annen lagret en ny
 * versjon imens, forkastes utkastet (A-REG-05).
 */
export function Virkning({
  fagmiljo,
  versjon,
  kilde,
  tidssone,
  utkast,
  onLukk,
  onLagret,
  onEndretImens,
}: {
  fagmiljo: string
  /** Versjonen av oppsettet utkastet bygger på. */
  versjon: number
  /** Sidens grunnlag: hentes det på nytt, regnes virkningen ut på nytt. */
  kilde: unknown
  /** Fagmiljøets tidssone, for dagskiftet. */
  tidssone: string
  utkast: RuleSet
  onLukk: () => void
  onLagret: () => void
  /** Databasen har en nyere versjon enn utkastet bygger på, eller rollen er en annen: siden hentes på nytt. */
  onEndretImens: () => void
}) {
  const [tilstand, setTilstand] = useState<Henting>({ status: 'laster' })
  const [arbeider, setArbeider] = useState(false)
  /** Virkningen er regnet ut på nytt fordi grunnlaget ble endret mens dialogen sto åpen. */
  const [fornyet, setFornyet] = useState(false)
  const vedEndretImens = useRef(onEndretImens)
  vedEndretImens.current = onEndretImens

  const siste = useRef(0)
  const hent = useCallback(async () => {
    const denne = ++siste.current
    // Det gamle grunnlaget vises ikke mens det nye hentes, og ikke om det ikke kan hentes.
    setTilstand({ status: 'laster' })
    try {
      const data = await hentVirkningsgrunnlag(fagmiljo)
      if (denne === siste.current) setTilstand({ status: 'klar', data })
    } catch (e) {
      if (denne !== siste.current) return
      setTilstand({ status: 'feil', melding: e instanceof Error ? e.message : 'Virkningen kunne ikke regnes ut. Prøv igjen.' })
      if (erTilgangsfeil(e)) vedEndretImens.current()
    }
  }, [fagmiljo])
  const fornye = useCallback(() => {
    setFornyet(true)
    void hent()
  }, [hent])

  // Første gang, og når siden har hentet grunnlaget på nytt.
  const forsteKilde = useRef(kilde)
  useEffect(() => {
    if (forsteKilde.current === kilde) void hent()
    else fornye()
  }, [kilde, hent, fornye])

  // Dørklokken: en endring i kalenderen, medarbeiderne eller kladden i fagmiljøet.
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: () => {
        if (tidtaker) clearTimeout(tidtaker)
        tidtaker = setTimeout(fornye, RINGEPAUSE_MS)
      },
      vedStatus: () => undefined,
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, fornye])

  const grunnlag = tilstand.status === 'klar' ? tilstand.data : null

  // Ny dag i fagmiljøets tidssone: virkningen gjelder fra den.
  const iDagNaa = useDagensDato(tidssone)
  const fornyetFor = useRef<string | null>(null)
  useEffect(() => {
    if (!grunnlag || iDagNaa <= grunnlag.iDag || fornyetFor.current === iDagNaa) return
    fornyetFor.current = iDagNaa
    fornye()
  }, [grunnlag, iDagNaa, fornye])

  const virkning = useMemo(() => (grunnlag ? ruleImpact(grunnlag.tilstand, utkast, grunnlag.iDag) : null), [grunnlag, utkast])

  // Et grunnlag med en annen versjon enn utkastet bygger på: en annen har lagret imens.
  const annenVersjon = grunnlag !== null && grunnlag.versjon !== versjon
  useEffect(() => {
    if (annenVersjon) vedEndretImens.current()
  }, [annenVersjon])

  const lagre = async () => {
    if (!grunnlag) return
    setArbeider(true)
    try {
      await lagreRegler(fagmiljo, grunnlag, utkast, versjon)
      onLagret()
      return
    } catch (e) {
      // Ved en konflikt står «Lagre» sperret til oppsettet er hentet på nytt og utkastet forkastet.
      if (e instanceof Kalenderfeil && e.konflikt) return onEndretImens()
      if (e instanceof Kalenderfeil && e.kode === GRUNNLAG_ENDRET) fornye()
      else {
        // Ingen virkning står igjen som om den kunne lagres.
        setTilstand({ status: 'feil', melding: e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.' })
        if (erTilgangsfeil(e)) onEndretImens()
      }
    } finally {
      setArbeider(false)
    }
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
          <Button onClick={() => void lagre()} disabled={arbeider || !virkning || annenVersjon}>
            Lagre
          </Button>
        </div>
      }
    >
      <div className="personalregler__virkning">
        <p>Registreringene, historikken og den publiserte planen endres ikke.</p>
        {fornyet && tilstand.status !== 'feil' && (
          <p className="notis" role="status">
            {tilstand.status === 'laster'
              ? 'Kalenderen er endret. Virkningen regnes ut på nytt …'
              : 'Kalenderen ble endret mens du så på virkningen. Dette er virkningen slik den er nå.'}
          </p>
        )}
        {tilstand.status === 'laster' && !fornyet && <p className="personaltomt">Regner ut virkningen …</p>}
        {tilstand.status === 'feil' && (
          <div>
            <p className="skjemafeil" role="alert">
              {tilstand.melding}
            </p>
            <Button variant="kant" onClick={() => void hent()}>
              Prøv igjen
            </Button>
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
