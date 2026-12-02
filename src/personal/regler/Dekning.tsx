import type { CoverageChange, RuleImpact } from '@delt/personal/commands'
import { personById, statusIndex, type Presence } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { useMemo, useState } from 'react'
import { Button } from '../../components/Button'
import { dato, flertall } from '../kalender/visning'
import { Statusnavn } from './navn'

/** Så mange rader vises i hver liste; resten telles. */
export const MAKS_RADER = 50

const TILSTEDE: Record<Presence, string> = { present: 'til stede', away: 'fraværende', off: 'ikke arbeidsdag' }

/**
 * Dekningen vises i én liste, med én rad per dag og status der behovet, de
 * udekkede plassene eller overskuddet (gyldige registreringer utover behovet,
 * som står og ikke blir ugyldige) endres. Bare flere udekkede plasser er merket.
 */
const DEKNING = [
  { kolonne: 'Behov', for_: 'requiredBefore', etter: 'required', merkFlere: false },
  { kolonne: 'Udekket', for_: 'missingBefore', etter: 'missingAfter', merkFlere: true },
  { kolonne: 'Overskudd', for_: 'surplusBefore', etter: 'surplusAfter', merkFlere: false },
] as const satisfies readonly { kolonne: string; for_: keyof CoverageChange; etter: keyof CoverageChange; merkFlere: boolean }[]

const fraTil = (for_: number, etter: number) => (for_ === etter ? `${etter}` : `${for_} → ${etter}`)

/**
 * Oppsummeringen over dekningen: hvor mange dager som får flere eller færre
 * udekkede plasser og mer eller mindre overskudd, og den første av dem, så en
 * konsekvens langt frem i tid ikke forsvinner bak de første radene.
 */
const OPPSUMMERING: readonly { tekst: string; gjelder: (c: CoverageChange) => boolean; merk?: true }[] = [
  { tekst: 'Flere udekkede plasser', gjelder: (c) => c.missingAfter > c.missingBefore, merk: true },
  { tekst: 'Færre udekkede plasser', gjelder: (c) => c.missingAfter < c.missingBefore },
  { tekst: 'Mer overskudd', gjelder: (c) => c.surplusAfter > c.surplusBefore },
  { tekst: 'Mindre overskudd', gjelder: (c) => c.surplusAfter < c.surplusBefore },
]

export function Virkningsliste({ virkning, tilstand, utkast }: { virkning: RuleImpact; tilstand: PlannerState; utkast: RuleSet }) {
  const statuser = useMemo(() => new Map([...statusIndex(tilstand.rules), ...statusIndex(utkast)]), [tilstand.rules, utkast])
  const navn = (id: string) => personById(tilstand, id)?.name ?? 'Ukjent medarbeider'
  const status = (id: string) => <Statusnavn def={statuser.get(id)} merke />
  const sortert = <T,>(liste: readonly T[], e: (x: T) => CalendarEntry) =>
    [...liste].sort((a, b) => e(a).date.localeCompare(e(b).date) || navn(e(a).personId).localeCompare(navn(e(b).personId), 'nb'))
  const oppsummering = OPPSUMMERING.map((o) => ({ ...o, dager: [...new Set(virkning.coverage.filter(o.gjelder).map((c) => c.date))] })).filter((o) => o.dager.length)

  return (
    <>
      {virkning.coverage.length > 0 && (
        <Liste
          tittel="Endret behov og dekning"
          kolonner={['Dato', 'Status', ...DEKNING.map((k) => k.kolonne)]}
          rader={virkning.coverage}
          nokkel={(c) => `${c.date}|${c.statusId}`}
          rad={(c) => (
            <>
              <td>{dato.kort(c.date)}</td>
              <td>{status(c.statusId)}</td>
              {DEKNING.map(({ kolonne, for_, etter, merkFlere }) => (
                <td key={kolonne} className={`personaltabell__tall${merkFlere && c[etter] > c[for_] ? ' personalregler__verre' : ''}`}>
                  {fraTil(c[for_], c[etter])}
                </td>
              ))}
            </>
          )}
        >
          {oppsummering.length > 0 && (
            <ul className="personalregler__oppsummering" aria-label="Oppsummering av dekningen">
              {oppsummering.map(({ tekst, dager, merk }) => (
                <li key={tekst} className={merk ? 'personalregler__verre' : undefined}>
                  {tekst}: {flertall(dager.length, 'dag', 'dager')}, første {dato.kort(dager[0]!)}
                  {dager.length > 1 && `, siste ${dato.kort(dager.at(-1)!)}`}
                </li>
              ))}
            </ul>
          )}
        </Liste>
      )}
      {virkning.newlyInvalid.length > 0 && (
        <Liste
          tittel="Blir ugyldige"
          kolonner={['Medarbeider', 'Dato', 'Status', 'Hvorfor']}
          rader={sortert(virkning.newlyInvalid, (x) => x.entry)}
          nokkel={({ entry }) => entry.id}
          rad={({ entry, reasons }) => (
            <>
              <td>{navn(entry.personId)}</td>
              <td>{dato.kort(entry.date)}</td>
              <td>{status(entry.statusId)}</td>
              <td className="personalregler__arsak">{reasons.join(' ')}</td>
            </>
          )}
        />
      )}
      {virkning.newlyValid.length > 0 && (
        <Liste
          tittel="Blir gyldige"
          kolonner={['Medarbeider', 'Dato', 'Status']}
          rader={sortert(virkning.newlyValid, (x) => x)}
          nokkel={(e) => e.id}
          rad={(e) => (
            <>
              <td>{navn(e.personId)}</td>
              <td>{dato.kort(e.date)}</td>
              <td>{status(e.statusId)}</td>
            </>
          )}
        />
      )}
      {virkning.presence.length > 0 && (
        <Liste
          tittel="Endret tilstedeværelse"
          kolonner={['Medarbeider', 'Dato', 'Før', 'Etter']}
          rader={virkning.presence}
          nokkel={(p) => `${p.date}|${p.personId}`}
          rad={(p) => (
            <>
              <td>{navn(p.personId)}</td>
              <td>{dato.kort(p.date)}</td>
              <td>{TILSTEDE[p.before]}</td>
              <td>{TILSTEDE[p.after]}</td>
            </>
          )}
        />
      )}
    </>
  )
}

/**
 * En liste i virkningen. De første {@link MAKS_RADER} radene vises først, og
 * «Vis alle» viser resten, så hver konsekvens kan ses før lagring.
 */
function Liste<T>({
  tittel,
  kolonner,
  rader,
  nokkel,
  rad,
  children,
}: {
  tittel: string
  kolonner: readonly string[]
  rader: readonly T[]
  nokkel: (rad: T) => string
  rad: (rad: T) => React.ReactNode
  children?: React.ReactNode
}) {
  const [alle, settAlle] = useState(false)
  const flere = rader.length > MAKS_RADER
  return (
    <section className="personalregler__liste">
      <h3>
        {tittel}: {rader.length}
      </h3>
      {children}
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
          <tbody>
            {(alle ? rader : rader.slice(0, MAKS_RADER)).map((x) => (
              <tr key={nokkel(x)}>{rad(x)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {flere && (
        <div className="personalregler__flere">
          <p className="personaltabell__dempet">{alle ? `Viser alle ${rader.length} radene.` : `Viser de første ${MAKS_RADER} av ${rader.length} radene.`}</p>
          <Button variant="kant" aria-expanded={alle} aria-label={`${alle ? 'Vis færre' : `Vis alle ${rader.length}`} i ${tittel}`} onClick={() => settAlle(!alle)}>
            {alle ? 'Vis færre' : `Vis alle ${rader.length}`}
          </Button>
        </div>
      )}
    </section>
  )
}
