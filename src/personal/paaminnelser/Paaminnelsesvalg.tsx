import { compareReminders, daysBeforeLabel, nextReminder, REMINDER_LIMITS, type Reminder } from '@delt/personal/reminders'
import type { StatusDefinition } from '@delt/personal/types'
import { useEffect, useId, useMemo, useRef } from 'react'
import { useProfil } from '../../auth/okt'
import { useRettigheter } from '../../auth/rettigheter'
import { Button } from '../../components/Button'
import { useDeltlager } from '../../hooks/deltlager'
import { useBevart } from '../../oppdatering/Bevaring'
import { personalfagmiljo } from '../../personaltilgang'
import { StatusIkon } from '../kalender/deler'
import { PAAMINNELSESTJENESTE, type Paaminnelsestjeneste } from './api'
import { INGEN_PAAMINNELSER, paaminnelseslager } from './lager'
import './paaminnelser.css'

const DAGER = Array.from({ length: REMINDER_LIMITS.maxDaysBefore + 1 }, (_, d) => d)

/**
 * Påminnelsene om egne vakter og oppgaver (P6, A-NY-11, docs/personal.md
 * §8.9): for hver oppgavetype i kalenderen i fagmiljøet den innloggede
 * arbeider i, hvor mange dager før og hvilket klokkeslett, høyst
 * {@link REMINDER_LIMITS.perTask} per oppgavetype. Hver endring lagres med en
 * gang (én om gangen, `lager.ts`), og databasen planlegger påminnelsene på
 * nytt. Vises under valget
 * «Påminnelser om vakter og oppgaver» i varselinnstillingene, og i fanen
 * «Mine vakter» (`Kalendervarsler`), der oppgavetypene står med statusikonet
 * fra oppsettet (`statuser`) og uten innledningen (`utenInnledning`, #687).
 */
export function Paaminnelsesvalg({
  tjeneste = PAAMINNELSESTJENESTE,
  statuser,
  utenInnledning,
}: {
  tjeneste?: Paaminnelsestjeneste
  /** Statusene i oppsettet: oppgavetypene vises med ikonet sitt. */
  statuser?: ReadonlyMap<string, StatusDefinition>
  /** Uten teksten om hva påminnelsene er (der bryteren alt sier det). */
  utenInnledning?: boolean
}) {
  const fagmiljo = personalfagmiljo(useRettigheter())
  const bruker = useProfil().id
  const id = useId()
  const fagmiljoId = fagmiljo?.id ?? null
  // Lageret for den innloggede i fagmiljøet, delt med det andre stedet valgene vises.
  const lager = useMemo(() => (fagmiljoId ? paaminnelseslager(tjeneste, bruker, fagmiljoId) : null), [tjeneste, bruker, fagmiljoId])
  const { valg, feil, henterPaNytt } = useDeltlager(lager, INGEN_PAAMINNELSER)
  const lagre = (neste: Reminder[]) => void lager?.endre(neste)

  if (!fagmiljo) {
    return <p className="paaminnelser__merknad">Påminnelsene gjelder kalenderen i fagmiljøet du arbeider i.</p>
  }
  if (!valg) {
    return feil ? (
      <div className="paaminnelser">
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
        <div>
          <Button variant="kant" onClick={() => lager?.provIgjen()}>
            Prøv igjen
          </Button>
        </div>
      </div>
    ) : null
  }

  const alle = valg.paaminnelser
  const bytt = (gammel: Reminder, ny: Reminder) => lagre(alle.map((r) => (r === gammel ? ny : r)))

  return (
    <div className="paaminnelser" role="group" aria-labelledby={`${id}-tittel`} aria-busy={henterPaNytt}>
      <p id={`${id}-tittel`} className={utenInnledning ? 'kun-skjermleser' : 'paaminnelser__merknad'}>
        Påminnelser om dine publiserte vakter og oppgaver i {fagmiljo.navn}, etter klokka der. Låseskjermen viser ikke hva oppgaven er.
      </p>
      {!valg.medarbeider && <p className="paaminnelser__merknad">Du er ikke medarbeider i kalenderen her, så du får ingen påminnelser ennå.</p>}
      {valg.oppgaver.length === 0 && <p className="paaminnelser__merknad">Kalenderen har ingen vakter eller oppgaver å minne om.</p>}
      {valg.oppgaver.map((o) => {
        const mine = alle.filter((r) => r.statusId === o.status).sort(compareReminders)
        const ny = nextReminder(o.status, alle)
        const status = statuser?.get(o.status)
        return (
          // Mens valgene hentes på nytt etter en avvist lagring, kan ingenting endres.
          <fieldset key={o.status} className="paaminnelser__oppgave" disabled={henterPaNytt}>
            <legend className="paaminnelser__navn">
              {status && <StatusIkon def={status} />}
              {o.navn}
            </legend>
            {mine.length === 0 && <p className="paaminnelser__merknad">Ingen påminnelse.</p>}
            {mine.length > 0 && (
              <ul className="paaminnelser__liste">
                {mine.map((r, i) => (
                  <Rad key={`${r.daysBefore}-${r.time}-${i}`} fagmiljo={fagmiljoId} navn={o.navn} paaminnelse={r} onEndre={(n) => bytt(r, n)} onFjern={() => lagre(alle.filter((x) => x !== r))} />
                ))}
              </ul>
            )}
            {ny && (
              <Button variant="kant" onClick={() => lagre([...alle, ny])}>
                Legg til påminnelse
              </Button>
            )}
          </fieldset>
        )
      })}
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
    </div>
  )
}

/**
 * Én påminnelse: når (dager før) og klokkeslettet, som lagres når feltet
 * forlates. Et klokkeslett som ikke er lagret ennå, kommer tilbake etter en
 * oppdatering av appen.
 */
function Rad({
  fagmiljo,
  navn,
  paaminnelse,
  onEndre,
  onFjern,
}: {
  fagmiljo: string | null
  navn: string
  paaminnelse: Reminder
  onEndre: (r: Reminder) => void
  onFjern: () => void
}) {
  const [tid, setTid] = useBevart(`kalenderpaaminnelse/${fagmiljo}/${paaminnelse.statusId}/${paaminnelse.daysBefore}/${paaminnelse.time}`, paaminnelse.time)
  // Et nytt lagret klokkeslett erstatter utkastet; det bevarte står når raden kommer tilbake.
  const lagretTid = useRef(paaminnelse.time)
  useEffect(() => {
    if (lagretTid.current === paaminnelse.time) return
    lagretTid.current = paaminnelse.time
    setTid(paaminnelse.time)
  }, [paaminnelse.time, setTid])
  const lagreTid = () => {
    if (tid && tid !== paaminnelse.time) onEndre({ ...paaminnelse, time: tid })
  }
  return (
    <li className="paaminnelser__rad">
      <select
        className="felt__inndata paaminnelser__naar"
        aria-label={`${navn}: når`}
        value={paaminnelse.daysBefore}
        onChange={(e) => onEndre({ ...paaminnelse, daysBefore: Number(e.target.value) })}
      >
        {DAGER.map((d) => (
          <option key={d} value={d}>
            {daysBeforeLabel(d)}
          </option>
        ))}
      </select>
      <input
        className="felt__inndata paaminnelser__kl"
        type="time"
        aria-label={`${navn}: klokkeslett`}
        value={tid}
        onChange={(e) => setTid(e.target.value)}
        onBlur={lagreTid}
        onKeyDown={(e) => {
          if (e.key === 'Enter') lagreTid()
        }}
      />
      <Button variant="kant" aria-label={`Fjern påminnelsen for ${navn.toLowerCase()} ${daysBeforeLabel(paaminnelse.daysBefore).toLowerCase()} kl. ${paaminnelse.time}`} onClick={onFjern}>
        Fjern
      </Button>
    </li>
  )
}
