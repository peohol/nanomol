import type { RuleImpact } from '@delt/personal/commands'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate, PlannerState, RuleSet, StaffCategory, StaffingRequirement } from '@delt/personal/types'
import { useMemo, type ReactNode } from 'react'
import { andelsprognoser, endringer, FORDELINGSVALG, prosent, type Endring } from './konsekvens'
import { UKEDAGER, visTall } from './modell'
import { Virkningsliste } from './Dekning'

/** Hva hver slags endring påvirker, kort. Bare de slagene utkastet har, vises. */
const BETYDNING: Record<Exclude<Endring['slag'], 'annet'>, { tittel: string; betyr: string }> = {
  bemanning: {
    tittel: 'Bemanningsbehov',
    betyr: 'Det nye behovet gjelder fra i dag, og kalenderen viser dekningen etter det med en gang. Vakter som står, flyttes ikke.',
  },
  rollevekt: {
    tittel: 'Rollevekt',
    betyr:
      'Rollevekten er relativ: den sier hvor stor andel en medarbeider i stillingen skal ha av vakttypen sammenlignet med de andre stillingene. Halv vekt betyr ikke halvparten så mange vakter; andelen avhenger også av hvor mange som kan ta vakten, og av vaktandelene deres. Vekten gjelder fra i dag: forventet antall og avvik i vaktbelastningen regnes med den for dagene fra i dag, også for vakter som alt er publisert. Vaktene som er tildelt, står som før, og fordelingen bruker vekten når et nytt forslag beregnes.',
  },
  belastning: {
    tittel: 'Belastning',
    betyr: 'Belastningen påvirker hvordan vaktene spres i tid (avstand, jevn belastning og ukedager), ikke hvor mange vakter hver skal ha.',
  },
  fordeling: {
    tittel: 'Avanserte valg',
    betyr:
      'Innstillingene veies mot de andre målene i fordelingen. Harde krav og dekning går alltid foran. Hvor mye et forslag endres, avhenger av medarbeiderne og kalenderen, og ses først i et nytt forslag.',
  },
}

/**
 * Det som bare brukes av fordelingen, og derfor først virker ved neste
 * forslag. Rollevekten er ikke med: den inngår også i forventet antall i
 * vaktbelastningen (`allocation/expected.ts`) og virker der fra i dag.
 */
const VED_NESTE = new Set<Endring['slag']>(['belastning', 'fordeling'])

/** «2 → 1», eller «0 (nytt behov)» når verdien er valgt sammen med et nytt behov. */
const fraTil = (for_: number | null, etter: number) => (for_ === null ? `${visTall(etter)} (nytt behov)` : `${visTall(for_)} → ${visTall(etter)}`)

/** Ukedagene og helligdagene i et behov, som «man, tir, ons» eller «man 2, tir 1». */
function behovstekst(b: StaffingRequirement | null, jaNei: boolean): string {
  if (!b) return 'ikke bemannet'
  const dager = b.perWeekday.flatMap((n, i) => (n > 0 ? [jaNei ? UKEDAGER[i]!.kort.toLowerCase() : `${UKEDAGER[i]!.kort.toLowerCase()} ${n}`] : []))
  if (!dager.length) return 'ingen dager'
  return `${dager.join(', ')}${b.onHolidays ? ', også helligdager' : ''}`
}

/**
 * Konsekvensvurderingen i dialogen «Hva vil de foreslåtte endringene
 * medføre?» (P7c, #672, A-REG-04/07): hva som er endret, hva det betyr i
 * praksis, og hva som ikke endres. Rollevekten forklares som relativ vekt,
 * med den forventede andelen per stilling som prognose når den kan regnes
 * ut (`andelsprognoser`); bemanningen med dagene der dekningen endres
 * (`ruleImpact`). Tallene som vises, er regnet ut; ingenting annet tallfestes.
 * `tilstand`, `iDag` og `virkning` er med når grunnlaget er hentet.
 */
export function Konsekvenser({
  gjeldende,
  utkast,
  kategorier,
  grunnlag,
}: {
  gjeldende: RuleSet
  utkast: RuleSet
  kategorier: readonly StaffCategory[]
  grunnlag: { tilstand: PlannerState; iDag: IsoDate; virkning: RuleImpact; forslag: boolean } | null
}) {
  const endret = useMemo(() => endringer(gjeldende, utkast), [gjeldende, utkast])
  const prognoser = useMemo(
    () => (grunnlag ? andelsprognoser(grunnlag.tilstand, gjeldende, utkast, grunnlag.iDag, endret) : []),
    [grunnlag, gjeldende, utkast, endret],
  )
  const statuser = useMemo(() => new Map([...statusIndex(gjeldende), ...statusIndex(utkast)]), [gjeldende, utkast])
  const status = (id: string) => statuser.get(id)?.name ?? id
  const stillinger = new Map([...kategorier, ...(grunnlag?.tilstand.categories ?? [])].map((k) => [k.id, k.name]))
  const stilling = (id: string) => stillinger.get(id) ?? 'Ukjent stilling'
  const felt = new Map(FORDELINGSVALG.map((v) => [v.felt, v]))

  const linje = (e: Endring): ReactNode => {
    switch (e.slag) {
      case 'bemanning': {
        const jaNei = statuser.get(e.statusId)?.uniquePerDay === true
        return `${status(e.statusId)}: ${behovstekst(e.for_, jaNei)} → ${behovstekst(e.etter, jaNei)}`
      }
      case 'rollevekt':
        return `${stilling(e.stilling)} på ${status(e.statusId)}: ${fraTil(e.for_, e.etter)}`
      case 'belastning':
        return `${status(e.statusId)}: ${fraTil(e.for_, e.etter)}`
      case 'fordeling':
        return (
          <>
            {felt.get(e.felt)!.navn}: {fraTil(e.for_, e.etter)}
            <span className="personalregler__forklaring"> {felt.get(e.felt)!.forklaring}</span>
          </>
        )
      case 'annet':
        return 'Andre deler av oppsettet er også endret.'
    }
  }

  const slag = (Object.keys(BETYDNING) as (keyof typeof BETYDNING)[]).filter((k) => endret.some((e) => e.slag === k))
  const annet = endret.some((e) => e.slag === 'annet')
  const vedNeste = slag.filter((k) => VED_NESTE.has(k)).map((k) => BETYDNING[k].tittel.toLowerCase())
  const v = grunnlag?.virkning
  const dekning = v && (v.coverage.length > 0 || v.newlyInvalid.length > 0 || v.newlyValid.length > 0 || v.presence.length > 0)

  return (
    <>
      {slag.map((k) => (
        <section key={k} className="personalregler__endring" aria-label={BETYDNING[k].tittel}>
          <h3>{BETYDNING[k].tittel}</h3>
          <ul>
            {endret
              .filter((e) => e.slag === k)
              .map((e, i) => (
                <li key={i}>{linje(e)}</li>
              ))}
          </ul>
          <p>{BETYDNING[k].betyr}</p>
          {k === 'rollevekt' && grunnlag && <Prognoser prognoser={prognoser} status={status} stilling={stilling} />}
          {k === 'bemanning' && v && !dekning && <p>Ingen dager fra i dag får endret dekning, og ingen registreringer påvirkes.</p>}
        </section>
      ))}
      {annet && <p>{linje({ slag: 'annet' })}</p>}
      {v && dekning && grunnlag && <Virkningsliste virkning={v} tilstand={grunnlag.tilstand} utkast={utkast} />}
      <section className="personalregler__endring" aria-label="Dette endres ikke">
        <h3>Dette endres ikke</h3>
        <ul>
          <li>Publiserte vakter flyttes ikke, og publiserte planer fordeles ikke på nytt.</li>
          <li>Registreringer og historikk endres ikke. Tidligere dager vurderes etter reglene som gjaldt da.</li>
          {vedNeste.length > 0 && (
            <li>
              Endret {liste(vedNeste)} virker først når et nytt forslag beregnes i Vaktfordeling.
            </li>
          )}
        </ul>
        {grunnlag?.forslag && <p className="notis">Forslaget i Vaktfordeling er beregnet med de gamle reglene og må beregnes på nytt etter lagringen.</p>}
      </section>
    </>
  )
}

/** «a», «a og b», «a, b og c». */
const liste = (deler: readonly string[]) => (deler.length < 2 ? (deler[0] ?? '') : `${deler.slice(0, -1).join(', ')} og ${deler.at(-1)}`)

/** Den forventede andelen per stilling før og etter, merket som prognose, med forutsetningene. */
function Prognoser({ prognoser, status, stilling }: { prognoser: ReturnType<typeof andelsprognoser>; status: (id: string) => string; stilling: (id: string) => string }) {
  if (!prognoser.length) return <p className="personaltabell__dempet">Ingen kan ta vakttypen i dag, så andelen kan ikke beregnes.</p>
  return (
    <>
      {prognoser.map((p) => {
        const tittel = `Forventet andel av ${status(p.statusId)} (prognose)`
        return (
          <div key={p.statusId} className="personalregler__endring">
            <p className="personalregler__tabelltittel">{tittel}</p>
            <div className="personaltabell__ramme">
              <table className="personaltabell" aria-label={tittel}>
                <thead>
                  <tr>
                    <th scope="col">Stilling</th>
                    <th scope="col" className="personaltabell__tall">
                      Nå
                    </th>
                    <th scope="col" className="personaltabell__tall">
                      Etter endringen
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {p.rader.map((r) => (
                    <tr key={r.stilling}>
                      <th scope="row">{stilling(r.stilling)}</th>
                      <td className="personaltabell__tall">{r.for_ === null ? 'Ikke bemannet' : prosent(r.for_)}</td>
                      <td className="personaltabell__tall">{prosent(r.etter)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
      <p className="personaltabell__dempet">
        Prognosen er regnet ut med dagens medarbeidere, kvalifikasjoner og vaktandeler, som om alle er like tilgjengelige. Den faktiske fordelingen avhenger også av
        fravær, tidligere vakter og de andre reglene.
      </p>
    </>
  )
}
