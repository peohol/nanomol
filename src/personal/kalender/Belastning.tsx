/**
 * Vaktbelastningen i fanen Vaktfordeling (A-BEL-01–05, personal-design.md
 * §5): per vakttype og medarbeider vaktandelen, de ledige dagene, antallet,
 * og med fritaksmyndighet forventet antall og avviket, også uten forslag.
 * Med en kladd også antallet i kladden og samlet etter publisering, over
 * nøyaktig det samme tidsrommet. Tallene regnes på serveren (de bygger på
 * vaktfritaket, A-FRI-04) og hentes på nytt når kalenderen eller kladden
 * endres.
 *
 * Avviket vises som liggende stolper med null i midten: for få til venstre
 * (blå), for mange til høyre (rød), med tallet ved siden av og avviket som
 * tekst for skjermlesere i hver rad (A-BEL-04).
 */
import { useMemo } from 'react'
import { checkWorkloadPeriod, deviation, MAX_WORKLOAD_DAYS, type WorkloadRow } from '@delt/personal/allocation'
import { addDays } from '@delt/personal/dates'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Panelhode } from '../../components/Panelhode'
import { Trinnbryter, type Trinnvalg } from '../../components/Trinnbryter'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from './deler'
import { useKalender } from './Kalenderdata'
import { hentBelastning } from './kladd'
import { useKladd } from './Kladdlag'
import { Svarstatus, useServersvar } from './serversvar'
import { dato } from './visning'

/** Hurtigvalgene for tidsrommet i dager, og det selvvalgte (A-BEL-01). */
const TIDSROM: readonly Trinnvalg<string>[] = [
  { verdi: '91', merke: '3 mnd' },
  { verdi: '365', merke: '12 mnd' },
  { verdi: 'selv', merke: 'Selvvalgt' },
]

const tall = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })
const medFortegn = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${tall(Math.abs(n))}`
const prosent = (s: WorkloadRow['share']) => (s.min === s.max ? `${s.max} %` : `${s.min}–${s.max} %`)

/** Avviket som tekst for skjermlesere: tallet og retningen. */
const avvikstekst = (v: number) => `${medFortegn(v)}, ${v < 0 ? 'for få' : v > 0 ? 'for mange' : 'som forventet'}`

/** Stolpen for et avvik: til høyre fra midten for flere enn forventet, til venstre for færre. */
function stolpe(v: number, skala: number) {
  const b = (Math.min(Math.abs(v), skala) / skala) * 50
  return v >= 0 ? { left: '50%', width: `${b}%` } : { left: `${50 - b}%`, width: `${b}%` }
}

export function Belastning() {
  const { fagmiljo, today, state } = useKalender()
  const k = useKladd()
  const [valg, settValg] = useBevart(`personal-belastning-${fagmiljo}`, () => ({ tidsrom: '91', type: '', fra: today, til: addDays(today, 90) }))
  // Hurtigvalgene slutter der planen slutter: kladden, den publiserte planen eller i dag.
  const slutt = [k.kladd?.til, k.operativ.publishedThrough].reduce<IsoDate>((a, d) => (d && d > a ? d : a), today)
  const { fra, til } = valg.tidsrom === 'selv' ? valg : { fra: addDays(slutt, -(Number(valg.tidsrom) - 1)), til: slutt }
  const periodefeil = checkWorkloadPeriod(fra, til)
  const b = useServersvar(periodefeil ? null : JSON.stringify([fagmiljo, fra, til]), () => hentBelastning(fagmiljo, fra, til))
  const navn = useMemo(() => statusIndex(state.rules), [state.rules])
  const typer = b.svar?.types ?? []
  const type = typer.find((t) => t.statusId === valg.type) ?? typer[0]
  const detaljert = !!b.svar?.exemptionDetails
  const medKladd = !!b.svar?.plan && !!type?.rows.some((r) => r.after)
  const rader = type?.rows ?? []
  const skala = Math.max(0.5, ...rader.flatMap((r) => [Math.abs(deviation(r.before) ?? 0), Math.abs((r.after && deviation(r.after)) ?? 0)]))
  return (
    <section className="vaktfordeling__belastning" aria-labelledby="belastning-tittel" aria-busy={b.henter}>
      <div className="vaktfordeling__hode">
        <Panelhode id="belastning-tittel" ikon="history">
          Vaktbelastning
        </Panelhode>
        <div className="vaktfordeling__valg">
          {typer.length > 1 ? (
            <Trinnbryter
              etikett="Vakttype"
              valg={typer.map((t) => ({ verdi: t.statusId, merke: navn.get(t.statusId)?.name ?? t.statusId }))}
              verdi={type?.statusId ?? ''}
              onVelg={(t) => settValg((v) => ({ ...v, type: t }))}
            />
          ) : null}
          <Trinnbryter
            etikett="Tidsrom"
            valg={TIDSROM}
            verdi={valg.tidsrom}
            onVelg={(t) => settValg((v) => (t === 'selv' ? { ...v, tidsrom: t, fra, til } : { ...v, tidsrom: t }))}
          />
        </div>
      </div>
      {valg.tidsrom === 'selv' ? (
        <div className="vaktfordeling__skjema">
          <label className="felt">
            <span className="felt__merkelapp">Fra</span>
            <input className="felt__inndata" type="date" required value={valg.fra} onChange={(e) => settValg((v) => ({ ...v, fra: e.target.value }))} />
          </label>
          <label className="felt">
            <span className="felt__merkelapp">Til</span>
            <input
              className="felt__inndata"
              type="date"
              required
              min={valg.fra}
              value={valg.til}
              aria-invalid={!!periodefeil}
              onChange={(e) => settValg((v) => ({ ...v, til: e.target.value }))}
            />
          </label>
        </div>
      ) : null}
      {periodefeil ? (
        <p className="vaktfordeling__advarsel" role="alert">
          {periodefeil} Høyst {MAX_WORKLOAD_DAYS} dager.
        </p>
      ) : (
        <p className="vaktfordeling__dempet">
          {dato.dagMnd(fra)} {fra.slice(0, 4)}–{dato.dagMnd(til)} {til.slice(0, 4)}, begge dagene med.
          {medKladd ? ' «Etter» er samlet etter at kladden er publisert, over det samme tidsrommet.' : ''}
        </p>
      )}
      {b.feil ? (
        <div className="vaktfordeling__feil" role="alert">
          <p>{b.feil}</p>
          <Knapp variant="subtle" onClick={b.provIgjen}>
            Prøv igjen
          </Knapp>
        </div>
      ) : null}
      <Svarstatus s={b} hva="vaktbelastningen" />
      {!b.svar || periodefeil ? (
        b.feil || periodefeil ? null : (
          <p className="vaktfordeling__dempet" role="status">
            Regner ut vaktbelastningen …
          </p>
        )
      ) : !rader.length ? (
        <p className="vaktfordeling__dempet">Ingen vakter i tidsrommet.</p>
      ) : (
        <div className="personaltabell__ramme" data-gammelt={b.gammelt ? '' : undefined}>
          <table className="personaltabell vaktfordeling__belastningstabell">
            <caption className="kun-skjermleser">
              Vaktbelastning for {navn.get(type!.statusId)?.name ?? 'vakttypen'}, {dato.dagMnd(fra)}–{dato.dagMnd(til)}
            </caption>
            <thead>
              <tr>
                <th scope="col">Medarbeider</th>
                <th scope="col">Ledige dager</th>
                <th scope="col">Vakter</th>
                {medKladd ? (
                  <>
                    <th scope="col">I kladden</th>
                    <th scope="col">Etter</th>
                  </>
                ) : null}
                {detaljert ? (
                  <>
                    <th scope="col">Forventet</th>
                    <th scope="col">Avvik</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rader.map((r) => {
                const for_ = deviation(r.before)
                const etter = r.after ? deviation(r.after) : null
                return (
                  <tr key={r.personId}>
                    <th scope="row">
                      {r.name} {r.share.max < 100 || r.share.min < r.share.max ? <Merke>{prosent(r.share)}</Merke> : null}
                      {r.share.segments.length > 1 ? (
                        <small className="vaktfordeling__tidslinje">{r.share.segments.map((x) => `${x.percent} % fra ${dato.dagMnd(x.from)}`).join(', ')}</small>
                      ) : null}
                    </th>
                    <td>
                      {r.availability.free} av {r.availability.days}
                    </td>
                    <td>{r.before.count}</td>
                    {medKladd ? (
                      <>
                        <td>{r.planned ?? 0}</td>
                        <td>{r.after?.count ?? r.before.count}</td>
                      </>
                    ) : null}
                    {detaljert ? (
                      <>
                        <td>
                          {r.before.expected !== null ? tall(r.before.expected) : ''}
                          {medKladd && r.after?.expected != null ? ` → ${tall(r.after.expected)}` : ''}
                        </td>
                        <td className="vaktfordeling__avvik">
                          <span className="avvik" aria-hidden="true">
                            <span className="avvik__akse" />
                            <span className="avvik__stolpe" data-retning={(for_ ?? 0) < 0 ? 'for-faa' : 'for-mange'} data-for={medKladd ? '' : undefined} style={stolpe(for_ ?? 0, skala)} />
                            {medKladd ? (
                              <span className="avvik__stolpe" data-retning={(etter ?? 0) < 0 ? 'for-faa' : 'for-mange'} data-etter="" style={stolpe(etter ?? 0, skala)} />
                            ) : null}
                          </span>
                          <span className="avvik__tall" aria-hidden="true">
                            {for_ !== null ? medFortegn(for_) : ''}
                            {medKladd && etter !== null ? ` → ${medFortegn(etter)}` : ''}
                          </span>
                          <span className="kun-skjermleser">
                            {for_ !== null ? avvikstekst(for_) : ''}
                            {medKladd && etter !== null ? `; etter publisering ${avvikstekst(etter)}` : ''}
                          </span>
                        </td>
                      </>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {b.svar && !detaljert ? (
        <p className="vaktfordeling__dempet">Forventet antall og avviket vises bare for den som har myndighet over vaktfritak.</p>
      ) : null}
    </section>
  )
}
