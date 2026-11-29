import { compareReminders, daysBeforeLabel, nextReminder, REMINDER_LIMITS, reminderErrors, type Reminder } from '@delt/personal/reminders'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useRettigheter } from '../../auth/rettigheter'
import { Button } from '../../components/Button'
import { useBevart } from '../../oppdatering/Bevaring'
import { personalfagmiljo } from '../../personaltilgang'
import { PAAMINNELSESTJENESTE, type Paaminnelsestjeneste, type Paaminnelsesvalg as Valg } from './api'
import './paaminnelser.css'

const DAGER = Array.from({ length: REMINDER_LIMITS.maxDaysBefore + 1 }, (_, d) => d)
const UVENTET = 'Kunne ikke lagre påminnelsene. Prøv igjen.'

/**
 * Påminnelsene om egne vakter og oppgaver (P6, A-NY-11, docs/personal.md
 * §8.9): for hver oppgavetype i kalenderen i fagmiljøet den innloggede
 * arbeider i, hvor mange dager før og hvilket klokkeslett, høyst
 * {@link REMINDER_LIMITS.perTask} per oppgavetype. Hver endring lagres med en
 * gang, og databasen planlegger påminnelsene på nytt. Vises under valget
 * «Påminnelser om vakter og oppgaver» i varselinnstillingene, og i fanen
 * «Mine vakter» (`Kalendervarsler`).
 */
export function Paaminnelsesvalg({ tjeneste = PAAMINNELSESTJENESTE }: { tjeneste?: Paaminnelsestjeneste }) {
  const fagmiljo = personalfagmiljo(useRettigheter())
  const [valg, setValg] = useState<Valg | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  // Det siste valget. Lagringene går én om gangen, og en som er gått forbi
  // av et nyere valg før den er sendt, sendes ikke: databasen får dem i
  // samme rekkefølge som de ble gjort, og et eldre svar overskriver ikke et
  // nyere valg på skjermen.
  const sist = useRef(0)
  const ko = useRef<Promise<void>>(Promise.resolve())
  const id = useId()
  const fagmiljoId = fagmiljo?.id ?? null

  useEffect(() => {
    if (!fagmiljoId) return
    let aktiv = true
    setValg(null)
    tjeneste.hent(fagmiljoId).then(
      (v) => aktiv && setValg(v),
      () => aktiv && setFeil('Fikk ikke hentet påminnelsene.'),
    )
    return () => {
      aktiv = false
    }
  }, [tjeneste, fagmiljoId])

  const lagre = useCallback(
    async (neste: Reminder[]) => {
      if (!fagmiljoId || !valg) return
      const feilene = reminderErrors(neste, valg.oppgaver.map((o) => o.status))
      setValg({ ...valg, paaminnelser: neste })
      if (feilene.length) {
        setFeil(feilene.join(' '))
        return
      }
      setFeil(null)
      const nr = ++sist.current
      const send = async () => {
        if (nr !== sist.current) return
        try {
          const svar = await tjeneste.lagre(fagmiljoId, neste)
          if (nr === sist.current) setValg(svar)
        } catch (aarsak) {
          if (nr !== sist.current) return
          setFeil(aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)
          await tjeneste.hent(fagmiljoId).then(setValg, () => undefined)
        }
      }
      ko.current = ko.current.then(send)
      await ko.current
    },
    [fagmiljoId, tjeneste, valg],
  )

  if (!fagmiljo) {
    return <p className="paaminnelser__merknad">Påminnelsene gjelder kalenderen i fagmiljøet du arbeider i.</p>
  }
  if (!valg) {
    return feil ? (
      <p className="skjemafeil" role="alert">
        {feil}
      </p>
    ) : null
  }

  const alle = valg.paaminnelser
  const bytt = (gammel: Reminder, ny: Reminder) => void lagre(alle.map((r) => (r === gammel ? ny : r)))

  return (
    <div className="paaminnelser" role="group" aria-labelledby={`${id}-tittel`}>
      <p id={`${id}-tittel`} className="paaminnelser__merknad">
        Påminnelser om dine publiserte vakter og oppgaver i {fagmiljo.navn}, etter klokka der. Låseskjermen viser ikke hva oppgaven er.
      </p>
      {!valg.medarbeider && <p className="paaminnelser__merknad">Du er ikke medarbeider i kalenderen her, så du får ingen påminnelser ennå.</p>}
      {valg.oppgaver.length === 0 && <p className="paaminnelser__merknad">Kalenderen har ingen vakter eller oppgaver å minne om.</p>}
      {valg.oppgaver.map((o) => {
        const mine = alle.filter((r) => r.statusId === o.status).sort(compareReminders)
        const ny = nextReminder(o.status, alle)
        return (
          <fieldset key={o.status} className="paaminnelser__oppgave">
            <legend className="paaminnelser__navn">{o.navn}</legend>
            {mine.length === 0 && <p className="paaminnelser__merknad">Ingen påminnelse.</p>}
            {mine.length > 0 && (
              <ul className="paaminnelser__liste">
                {mine.map((r, i) => (
                  <Rad key={`${r.daysBefore}-${r.time}-${i}`} fagmiljo={fagmiljoId} navn={o.navn} paaminnelse={r} onEndre={(n) => bytt(r, n)} onFjern={() => void lagre(alle.filter((x) => x !== r))} />
                ))}
              </ul>
            )}
            {ny && (
              <Button variant="kant" onClick={() => void lagre([...alle, ny])}>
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
        className="felt__inndata"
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
      <label className="paaminnelser__kl">
        <span aria-hidden="true">kl.</span>
        <input
          className="felt__inndata"
          type="time"
          aria-label={`${navn}: klokkeslett`}
          value={tid}
          onChange={(e) => setTid(e.target.value)}
          onBlur={lagreTid}
          onKeyDown={(e) => {
            if (e.key === 'Enter') lagreTid()
          }}
        />
      </label>
      <Button variant="kant" aria-label={`Fjern påminnelsen for ${navn.toLowerCase()} ${daysBeforeLabel(paaminnelse.daysBefore).toLowerCase()} kl. ${paaminnelse.time}`} onClick={onFjern}>
        Fjern
      </Button>
    </li>
  )
}
