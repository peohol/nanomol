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
 *
 * De lettere oppgavene (som Referent, docs/personal.md §6.4) står i en egen
 * del under vaktene, med datoen for den siste oppgaven, og summeres aldri
 * inn i vakttallene.
 */
import { useMemo, type ReactNode } from 'react'
import { checkWorkloadPeriod, deviation, MAX_WORKLOAD_DAYS, type Workload, type WorkloadRow, type WorkloadType } from '@delt/personal/allocation'
import { addDays } from '@delt/personal/dates'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Panelhode } from '../../components/Panelhode'
import { Trinnbryter } from '../../components/Trinnbryter'
import { useBevart } from '../../oppdatering/Bevaring'
import { Infoikon } from '../Infoikon'
import { dagerI, gyldigTidsromvalg, TIDSROMVALG, tidsromTekst, valgtTidsrom } from '../tidsrom'
import { Knapp } from './deler'
import { useKalenderbilde } from './Kalenderdata'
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

/** Ordene i tabellen: vakter, eller de lettere oppgavene. */
interface Ord {
  /** «Vakter», «Oppgaver». */
  Flere: string
  /** «vakter», «oppgaver». */
  flere: string
  /** «En vakt», «En oppgave». */
  En: string
}
const VAKTER: Ord = { Flere: 'Vakter', flere: 'vakter', En: 'En vakt' }
const OPPGAVER: Ord = { Flere: 'Oppgaver', flere: 'oppgaver', En: 'En oppgave' }

/** Forklaringene bak info-ikonene, med og uten kladd. */
const FORKLARING = {
  antall: (o: Ord) => `${o.Flere} av typen i den publiserte planen i tidsrommet.`,
  fraFor: (o: Ord) => `${o.Flere} i den publiserte planen i tidsrommet, før kladden.`,
  endring: (o: Ord) =>
    `Det kladden endrer i tidsrommet: ${o.flere} den legger til minus ${o.flere} den fjerner. Når den gjør begge deler, står antallene i parentes. ${o.En} som flyttes til en annen, er fjernet hos den ene og lagt til hos den andre.`,
  etter: (o: Ord) => `${o.Flere} fra før pluss endringen: slik planen blir i tidsrommet når kladden publiseres.`,
  forventet: (o: Ord, medKladd: boolean) =>
    `${
      o === OPPGAVER
        ? 'Medarbeiderens rettferdige andel av oppgavene i tidsrommet: hver dag med oppgaven deles likt mellom de kvalifiserte uten vaktfritak, uansett stilling og vaktandel.'
        : 'Medarbeiderens rettferdige andel av vaktene i tidsrommet, regnet dag for dag etter stillingsvekt, vaktandel og vaktfritak.'
    } ${medKladd ? 'Gjelder planen etter publisering.' : `Gjelder ${o.flere} som står i planen.`}`,
  avvik: (o: Ord, medKladd: boolean) =>
    medKladd
      ? `${o.Flere} etter publisering minus forventet. Mot høyre (rødt): flere enn forventet; mot venstre (blått): færre. Den tomme stolpen er avviket før kladden.`
      : `${o.Flere} minus forventet. Mot høyre (rødt): flere enn forventet; mot venstre (blått): færre.`,
  siste: (medKladd: boolean) => `Datoen for den siste oppgaven i tidsrommet${medKladd ? ', etter publisering' : ''}.`,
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
  const { fagmiljo, today, state } = useKalenderbilde()
  const k = useKladd()
  const [valg, settValg] = useBevart(`personal-belastning-${fagmiljo}`, () => ({ tidsrom: '3', type: '', fra: today, til: addDays(today, 90) }))
  // Hurtigvalgene slutter der planen slutter: kladden, den publiserte planen eller i dag.
  const slutt = [k.kladd?.til, k.operativ.publishedThrough].reduce<IsoDate>((a, d) => (d && d > a ? d : a), today)
  const tidsrom = gyldigTidsromvalg(valg.tidsrom)
  const { fra, til } = valgtTidsrom(valg, slutt)
  const periodefeil = checkWorkloadPeriod(fra, til)
  const b = useServersvar(periodefeil ? null : JSON.stringify([fagmiljo, fra, til]), () => hentBelastning(fagmiljo, fra, til))
  const navn = useMemo(() => statusIndex(state.rules), [state.rules])
  // Vaktene og de lettere oppgavene hver for seg (en eldre server sier ikke `kind`: da er alt vakter).
  const typer = (b.svar?.types ?? []).filter((t) => t.kind !== 'task')
  const oppgaver = (b.svar?.types ?? []).filter((t) => t.kind === 'task')
  const type = typer.find((t) => t.statusId === valg.type) ?? typer[0]
  const detaljert = !!b.svar?.exemptionDetails
  const plan = b.svar?.plan
  const medKladd = !!plan && !!type?.rows.some((r) => r.after)
  const rader = type?.rows ?? []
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
      ) : (
        <>
          {!rader.length ? (
            <p className="vaktfordeling__dempet">Ingen vakter i tidsrommet.</p>
          ) : (
            <Tabell type={type!} navn={navn.get(type!.statusId)} svar={b.svar} gammelt={b.gammelt} ord={VAKTER} fra={fra} til={til} />
          )}
          {oppgaver.map((t) => {
            const def = navn.get(t.statusId)
            const tittel = `${def?.name ?? 'Andre'}oppgaver`
            return (
              <div key={t.statusId} className="vaktfordeling__oppgaver">
                <h3 className="vaktfordeling__deltittel">{tittel}</h3>
                <p className="vaktfordeling__dempet">Fordeles for seg og teller ikke med i vaktbelastningen.</p>
                {t.rows.length ? (
                  <Tabell type={t} navn={def} svar={b.svar!} gammelt={b.gammelt} ord={OPPGAVER} fra={fra} til={til} />
                ) : (
                  <p className="vaktfordeling__dempet">Ingen {tittel.toLowerCase()} i tidsrommet.</p>
                )}
              </div>
            )
          })}
        </>
      )}
      {b.svar && !detaljert ? (
        <p className="vaktfordeling__dempet">Forventet antall og avviket vises bare for den som har myndighet over vaktfritak.</p>
      ) : null}
    </section>
  )
}

/**
 * Tabellen for én type: antallet (med kladd fra før, endringen og etter
 * publisering), og med fritaksmyndighet forventet antall og avviket. For de
 * lettere oppgavene også datoen for den siste.
 */
function Tabell({
  type,
  navn,
  svar,
  gammelt,
  ord,
  fra,
  til,
}: {
  type: WorkloadType
  navn: StatusDefinition | undefined
  svar: Workload
  gammelt: boolean
  ord: Ord
  fra: IsoDate
  til: IsoDate
}) {
  const detaljert = svar.exemptionDetails
  const medKladd = !!svar.plan && type.rows.some((r) => r.after)
  const oppgave = ord === OPPGAVER
  const rader = type.rows
  // Tallene som vises: etter publisering med kladd, ellers planen slik den står.
  const vist = (r: WorkloadRow) => (medKladd && r.after ? r.after : r.before)
  const skala = Math.max(0.5, ...rader.flatMap((r) => [Math.abs(deviation(r.before) ?? 0), Math.abs((r.after && deviation(r.after)) ?? 0)]))
  return (
    <div className="personaltabell__ramme" data-gammelt={gammelt ? '' : undefined}>
      <table className="personaltabell vaktfordeling__belastningstabell">
        <caption className="kun-skjermleser">
          {oppgave ? 'Oppgavebelastning' : 'Vaktbelastning'} for {navn?.name ?? 'typen'}, {tidsromTekst(fra, til)}
        </caption>
        <thead>
          <tr>
            <th scope="col">Medarbeider</th>
            {medKladd ? (
              <>
                <Kolonne navn={`${ord.Flere} fra før`} forklaring={FORKLARING.fraFor(ord)} />
                <Kolonne navn="Endring" forklaring={FORKLARING.endring(ord)} />
                <Kolonne navn={`${ord.Flere} etter publisering`} forklaring={FORKLARING.etter(ord)} />
              </>
            ) : (
              <Kolonne navn={ord.Flere} forklaring={FORKLARING.antall(ord)} />
            )}
            {detaljert ? (
              <>
                <Kolonne navn="Forventet" forklaring={FORKLARING.forventet(ord, medKladd)} />
                <Kolonne navn="Avvik" forklaring={FORKLARING.avvik(ord, medKladd)} />
              </>
            ) : null}
            {oppgave ? <Kolonne navn="Siste" forklaring={FORKLARING.siste(medKladd)} /> : null}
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
                  {r.name} {!oppgave && (r.share.max < 100 || r.share.min < r.share.max) ? <Merke>{prosent(r.share)}</Merke> : null}
                  {!oppgave && r.share.segments.length > 1 ? (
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
                {oppgave ? <td>{r.last ? dato.kort(r.last) : '–'}</td> : null}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
