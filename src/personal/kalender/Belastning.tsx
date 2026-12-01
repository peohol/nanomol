/**
 * Vaktbelastningen i fanen Vaktfordeling (A-BEL-01–05, personal-design.md
 * §5): per vakttype og medarbeider antallet vakter i et tidsrom, og med
 * fritaksmyndighet forventet antall og avviket, også uten forslag. Med en
 * kladd skilles det som står fra før (den publiserte planen), det kladden
 * endrer (lagt til minus fjernet) og antallet etter publisering, over
 * nøyaktig det samme tidsrommet og uten dobbelttelling. Tallene regnes på
 * serveren (de bygger på vaktfritaket, A-FRI-04) og hentes på nytt når
 * kalenderen eller kladden endres.
 *
 * Overskriften er tidsrommet med datoene; hver kolonne har et info-ikon med en
 * kort forklaring. Avviket vises som liggende stolper med null i midten: for
 * få til venstre (blå), for mange til høyre (rød), med tallet ved siden av og
 * avviket som tekst for skjermlesere i hver rad (A-BEL-04). Med kladd er
 * stolpen før kladden en ramme og stolpen etter publisering fylt.
 */
import { useMemo, type ReactNode } from 'react'
import { checkWorkloadPeriod, deviation, MAX_WORKLOAD_DAYS, type WorkloadRow } from '@delt/personal/allocation'
import { addDays } from '@delt/personal/dates'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Panelhode } from '../../components/Panelhode'
import { Trinnbryter } from '../../components/Trinnbryter'
import { useBevart } from '../../oppdatering/Bevaring'
import { Infoikon } from '../Infoikon'
import { dagerI, gyldigTidsromvalg, TIDSROMVALG, tidsromTekst, valgtTidsrom } from '../tidsrom'
import { Knapp } from './deler'
import { useKalender } from './Kalenderdata'
import { hentBelastning } from './kladd'
import { useKladd } from './Kladdlag'
import { Svarstatus, useServersvar } from './serversvar'
import { dato } from './visning'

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

/** Forklaringene bak info-ikonene, med og uten kladd. */
const FORKLARING = {
  vakter: 'Vakter av typen i den publiserte planen i tidsrommet.',
  fraFor: 'Vakter i den publiserte planen i tidsrommet, før kladden.',
  endring:
    'Det kladden endrer i tidsrommet: vakter den legger til minus vakter den fjerner. Når den gjør begge deler, står antallene i parentes. En vakt som flyttes til en annen, er fjernet hos den ene og lagt til hos den andre.',
  etter: 'Vakter fra før pluss endringen: slik planen blir i tidsrommet når kladden publiseres.',
  forventet: (medKladd: boolean) =>
    `Medarbeiderens rettferdige andel av vaktene i tidsrommet, regnet dag for dag etter stillingsvekt, vaktandel og vaktfritak. ${medKladd ? 'Gjelder planen etter publisering.' : 'Gjelder vaktene som står i planen.'}`,
  avvik: (medKladd: boolean) =>
    medKladd
      ? 'Vakter etter publisering minus forventet. Mot høyre (rødt): flere enn forventet; mot venstre (blått): færre. Den tomme stolpen er avviket før kladden.'
      : 'Vakter minus forventet. Mot høyre (rødt): flere enn forventet; mot venstre (blått): færre.',
}

/** En kolonneoverskrift med info-ikon. */
function Kolonne({ navn, forklaring }: { navn: string; forklaring: ReactNode }) {
  return (
    <th scope="col">
      <span className="vaktfordeling__kolonne">
        {navn}
        <Infoikon etikett={`Om ${navn.toLowerCase()}`} forklaring={forklaring} />
      </span>
    </th>
  )
}

/** Det kladden endrer for én medarbeider: netto, og lagt til og fjernet når den gjør begge deler. */
function Endring({ c }: { c: NonNullable<WorkloadRow['change']> }) {
  const netto = c.added - c.removed
  const begge = c.added > 0 && c.removed > 0
  return (
    <>
      <span aria-hidden={begge || undefined}>{netto ? medFortegn(netto) : '0'}</span>
      {begge ? (
        <>
          <small className="vaktfordeling__delsum" aria-hidden="true">
            {' '}
            (+{c.added} −{c.removed})
          </small>
          <span className="kun-skjermleser">
            {medFortegn(netto)}: {c.added} lagt til, {c.removed} fjernet
          </span>
        </>
      ) : null}
    </>
  )
}

export function Belastning() {
  const { fagmiljo, today, state } = useKalender()
  const k = useKladd()
  const [valg, settValg] = useBevart(`personal-belastning-${fagmiljo}`, () => ({ tidsrom: '3', type: '', fra: today, til: addDays(today, 90) }))
  // Hurtigvalgene slutter der planen slutter: kladden, den publiserte planen eller i dag.
  const slutt = [k.kladd?.til, k.operativ.publishedThrough].reduce<IsoDate>((a, d) => (d && d > a ? d : a), today)
  const tidsrom = gyldigTidsromvalg(valg.tidsrom)
  const { fra, til } = valgtTidsrom(valg, slutt)
  const periodefeil = checkWorkloadPeriod(fra, til)
  const b = useServersvar(periodefeil ? null : JSON.stringify([fagmiljo, fra, til]), () => hentBelastning(fagmiljo, fra, til))
  const navn = useMemo(() => statusIndex(state.rules), [state.rules])
  const typer = b.svar?.types ?? []
  const type = typer.find((t) => t.statusId === valg.type) ?? typer[0]
  const detaljert = !!b.svar?.exemptionDetails
  const plan = b.svar?.plan
  const medKladd = !!plan && !!type?.rows.some((r) => r.after)
  const rader = type?.rows ?? []
  // Tallene som vises: etter publisering med kladd, ellers planen slik den står.
  const vist = (r: WorkloadRow) => (medKladd && r.after ? r.after : r.before)
  const skala = Math.max(0.5, ...rader.flatMap((r) => [Math.abs(deviation(r.before) ?? 0), Math.abs((r.after && deviation(r.after)) ?? 0)]))
  return (
    <section className="vaktfordeling__belastning" aria-labelledby="belastning-tittel" aria-busy={b.henter}>
      <div className="vaktfordeling__hode">
        <Panelhode id="belastning-tittel" ikon="history">
          Vaktbelastning{periodefeil ? '' : ` ${tidsromTekst(fra, til)}`}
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
            valg={TIDSROMVALG}
            verdi={tidsrom}
            onVelg={(t) => settValg((v) => (t === 'selv' ? { ...v, tidsrom: t, fra, til } : { ...v, tidsrom: t }))}
          />
        </div>
      </div>
      {tidsrom === 'selv' ? (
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
          {dagerI(fra, til)} dager.
          {medKladd && plan ? ` Kladden gjelder ${tidsromTekst(plan.from, plan.to)}.` : ''}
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
              Vaktbelastning for {navn.get(type!.statusId)?.name ?? 'vakttypen'}, {tidsromTekst(fra, til)}
            </caption>
            <thead>
              <tr>
                <th scope="col">Medarbeider</th>
                {medKladd ? (
                  <>
                    <Kolonne navn="Vakter fra før" forklaring={FORKLARING.fraFor} />
                    <Kolonne navn="Endring" forklaring={FORKLARING.endring} />
                    <Kolonne navn="Vakter etter publisering" forklaring={FORKLARING.etter} />
                  </>
                ) : (
                  <Kolonne navn="Vakter" forklaring={FORKLARING.vakter} />
                )}
                {detaljert ? (
                  <>
                    <Kolonne navn="Forventet" forklaring={FORKLARING.forventet(medKladd)} />
                    <Kolonne navn="Avvik" forklaring={FORKLARING.avvik(medKladd)} />
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rader.map((r) => {
                const for_ = deviation(r.before)
                const avvik = deviation(vist(r))
                const forventet = vist(r).expected
                return (
                  <tr key={r.personId}>
                    <th scope="row">
                      {r.name} {r.share.max < 100 || r.share.min < r.share.max ? <Merke>{prosent(r.share)}</Merke> : null}
                      {r.share.segments.length > 1 ? (
                        <small className="vaktfordeling__tidslinje">{r.share.segments.map((x) => `${x.percent} % fra ${dato.dagMnd(x.from)}`).join(', ')}</small>
                      ) : null}
                    </th>
                    <td>{r.before.count}</td>
                    {medKladd ? (
                      <>
                        <td>
                          <Endring c={r.change ?? { added: 0, removed: 0 }} />
                        </td>
                        <td>{vist(r).count}</td>
                      </>
                    ) : null}
                    {detaljert ? (
                      <>
                        <td>{forventet !== null ? tall(forventet) : ''}</td>
                        <td className="vaktfordeling__avvik">
                          <span className="avvik" aria-hidden="true">
                            <span className="avvik__akse" />
                            {medKladd ? (
                              <span className="avvik__stolpe" data-retning={(for_ ?? 0) < 0 ? 'for-faa' : 'for-mange'} data-for="" style={stolpe(for_ ?? 0, skala)} />
                            ) : null}
                            <span className="avvik__stolpe" data-retning={(avvik ?? 0) < 0 ? 'for-faa' : 'for-mange'} data-etter={medKladd ? '' : undefined} style={stolpe(avvik ?? 0, skala)} />
                          </span>
                          <span className="avvik__tall" aria-hidden="true">
                            {avvik !== null ? medFortegn(avvik) : ''}
                          </span>
                          <span className="kun-skjermleser">
                            {avvik !== null ? (medKladd ? `Etter publisering ${avvikstekst(avvik)}` : avvikstekst(avvik)) : ''}
                            {medKladd && for_ !== null ? `; før kladden ${avvikstekst(for_)}` : ''}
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
