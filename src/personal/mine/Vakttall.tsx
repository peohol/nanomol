/**
 * Vakttallene i fanen «Mine vakter» (P5, A-BEL-06, docs/personal.md §6.2 og
 * §8.4): det faktiske antallet vakter per vakttype og medarbeider i et
 * tidsrom, i den publiserte planen, for alle roller.
 *
 * Bare antallet vises. Forventet antall, avvik, vaktandel og ledige dager
 * hører til vaktbelastningen for dem med myndighet (A-BEL-05, A-FRI-04), og
 * tas aldri med her. Vakttypene er de som fordeles i tidsrommet (domenets
 * `workloadTypes`), og tallene telles i nettleseren fra registreringene rollen
 * alt får lese (`personal_kalender`, uten fritak og uten kladd).
 *
 * Utvalget er alle medarbeidere som er med i kalenderen minst én dag i
 * tidsrommet, også dem uten vakter (0 betyr ingen vakter av typen der), og
 * avhenger verken av fritak, vaktandel, kvalifikasjoner eller forventet
 * belastning.
 */
import { useCallback, useMemo } from 'react'
import { checkWorkloadPeriod, MAX_WORKLOAD_DAYS, workloadTypes } from '@delt/personal/allocation'
import { addDays } from '@delt/personal/dates'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { Trinnbryter, type Trinnvalg } from '../../components/Trinnbryter'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Faneinnhold } from '../faner'
import { aktivI, type Kalendergrunnlag } from '../kalender/data'
import { dato, sammenlign } from '../kalender/visning'
import { Foreldet } from '../forside/Foreldet'
import { useLesbarplan, type Lesbarplan } from '../forside/plan'

/** Hurtigvalgene for tidsrommet i dager, og det selvvalgte, som i vaktbelastningen (A-BEL-01). */
const TIDSROM: readonly Trinnvalg<string>[] = [
  { verdi: '91', merke: '3 mnd' },
  { verdi: '365', merke: '12 mnd' },
  { verdi: 'selv', merke: 'Selvvalgt' },
]

interface Valg {
  tidsrom: string
  fra: IsoDate
  til: IsoDate
}

/** Siste dag hurtigvalgene regner til: så langt planen er publisert, ellers i dag. */
const slutten = (g: Pick<Kalendergrunnlag, 'iDag' | 'publisertTil'>): IsoDate => (g.publisertTil && g.publisertTil > g.iDag ? g.publisertTil : g.iDag)

/** Tidsrommet valget gir. */
export function vakttallTidsrom(valg: Valg, g: Pick<Kalendergrunnlag, 'iDag' | 'publisertTil'>): { fra: IsoDate; til: IsoDate } {
  if (valg.tidsrom === 'selv') return { fra: valg.fra, til: valg.til }
  const til = slutten(g)
  return { fra: addDays(til, -(Number(valg.tidsrom) - 1)), til }
}

export interface Vakttall {
  /** Vakttypene, i oppsettets rekkefølge. */
  typer: { id: string; navn: string }[]
  /** Medarbeiderne alfabetisk, med antallet per vakttype (samme rekkefølge som `typer`). */
  rader: { id: string; navn: string; antall: number[] }[]
}

/** Antallet per vakttype og medarbeider i tidsrommet, for alle som er med i kalenderen der. */
export function vakttall(plan: Lesbarplan, fra: IsoDate, til: IsoDate): Vakttall {
  const navn = statusIndex(plan.state.rules)
  const typer = workloadTypes(plan.state, fra, til, plan.today).map((id) => ({ id, navn: navn.get(id)?.name ?? id }))
  const type = new Map(typer.map((t, i) => [t.id, i]))
  const rader = new Map(
    plan.grunnlag.medarbeidere.filter((m) => aktivI(m, fra, til)).map((m) => [m.id, { id: m.id, navn: m.navn, antall: typer.map(() => 0) }]),
  )
  for (const e of plan.state.entries) {
    const i = type.get(e.statusId)
    const rad = rader.get(e.personId)
    if (i !== undefined && rad && e.date >= fra && e.date <= til) rad.antall[i]! += 1
  }
  return { typer, rader: [...rader.values()].sort((a, b) => sammenlign(a.navn, b.navn)) }
}

export function Vakttallseksjon({ fagmiljo }: Pick<Faneinnhold, 'fagmiljo'>) {
  const [valg, settValg] = useBevart<Valg>(`personal.vakttall.${fagmiljo.id}`, () => ({ tidsrom: '91', fra: '', til: '' }))
  const nokkel = JSON.stringify(valg)
  const tidsrom = useCallback((g: Kalendergrunnlag) => vakttallTidsrom(valg, g), [nokkel]) // eslint-disable-line react-hooks/exhaustive-deps
  // Et ugyldig selvvalgt tidsrom hentes ikke: det sies fra om i stedet.
  const feil = valg.tidsrom === 'selv' ? checkWorkloadPeriod(valg.fra, valg.til) : null
  const tilstand = useLesbarplan(fagmiljo.id, `vakttall|${nokkel}`, feil ? null : tidsrom)
  const plan = tilstand.status === 'klar' ? tilstand.plan : null
  const tall = useMemo(() => (plan && !feil ? vakttall(plan, plan.tidsrom.fra, plan.tidsrom.til) : null), [plan, feil])
  const velg = (t: string) =>
    settValg((v) => {
      if (t !== 'selv' || !plan) return { ...v, tidsrom: t }
      // Det selvvalgte begynner der hurtigvalget var.
      const naa = vakttallTidsrom(v, plan.grunnlag)
      return { tidsrom: t, fra: v.fra || naa.fra, til: v.til || naa.til }
    })
  return (
    <section className="minevakter__tall" aria-labelledby="vakttall-tittel" aria-busy={tilstand.status === 'laster'}>
      <div className="minevakter__tallhode">
        <h2 className="minevakter__overskrift" id="vakttall-tittel">
          Vakttall
        </h2>
        <Trinnbryter etikett="Tidsrom" valg={TIDSROM} verdi={valg.tidsrom} onVelg={velg} />
      </div>
      {valg.tidsrom === 'selv' ? (
        <div className="minevakter__skjema">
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
              aria-invalid={!!feil}
              onChange={(e) => settValg((v) => ({ ...v, til: e.target.value }))}
            />
          </label>
        </div>
      ) : null}
      {feil ? (
        <p className="minevakter__advarsel" role="alert">
          {feil} Høyst {MAX_WORKLOAD_DAYS} dager.
        </p>
      ) : tilstand.status === 'finnesIkke' ? null : !plan || !tall ? (
        <Panelstatus innhold={tilstand.status === 'feil' ? tilstand : { status: 'laster' }} />
      ) : (
        <>
          <Foreldet utdatert={tilstand.status === 'klar' ? tilstand.utdatert : null} />
          <p className="minevakter__dempet">
            Antall vakter i den publiserte planen, {dato.dagMnd(plan.tidsrom.fra)} {plan.tidsrom.fra.slice(0, 4)}–{dato.dagMnd(plan.tidsrom.til)}{' '}
            {plan.tidsrom.til.slice(0, 4)}, begge dagene med. Alle som er med i kalenderen i tidsrommet, står her; 0 betyr ingen vakter av typen.
          </p>
          {tall.typer.length && tall.rader.length ? (
            <div className="personaltabell__ramme">
              <table className="personaltabell">
                <caption className="kun-skjermleser">Vakttall per medarbeider</caption>
                <thead>
                  <tr>
                    <th scope="col">Medarbeider</th>
                    {tall.typer.map((t) => (
                      <th key={t.id} scope="col" className="personaltabell__midt">
                        {t.navn}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tall.rader.map((r) => (
                    <tr key={r.id} aria-current={r.id === plan.grunnlag.meg ? 'true' : undefined} className={r.id === plan.grunnlag.meg ? 'minevakter__meg' : undefined}>
                      <th scope="row">{r.navn}</th>
                      {r.antall.map((n, i) => (
                        <td key={tall.typer[i]!.id} className="personaltabell__midt">
                          {n}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="oppsummering__tom">Ingen vakttyper eller medarbeidere i tidsrommet.</p>
          )}
        </>
      )}
    </section>
  )
}
