/**
 * Fanen «Min plan» (`#/personal/min-plan`, #1007; før «Mine vakter»,
 * `#/personal/mine-vakter`, som fortsatt virker): det samme innholdet som
 * forsidepanelet «Ukens aktiviteter» (`agenda.ts`), fra i dag og et år fram,
 * og et år til for hvert «Vis et år til», så alt kan nås. Uke for uke og dag
 * for dag, med alle oppføringene (ingen begrensning per dag).
 *
 * - «Bare vakter» (av som standard, huskes i økten) viser bare vakter og
 *   fremhevede oppgaver: en ren oversikt over egne kommende vakter.
 * - Under lista: «Abonner på kalender» (#993) og varslene fra kalenderen
 *   (`Kalendervarsler`, P6), med oppgavetypene vist med statusikonene.
 * - Øverst vaktforespørslene (#1242, `Foresporselsliste`): de hen skal svare
 *   på, og de hen har sendt.
 * - Bare den innloggedes egne registreringer og aktivitetene som gjelder
 *   hen, ingen tall for andre (#687). Sidens grunnlag hentes på nytt når noe
 *   utenfor planen kan være endret (`hentPaNytt`), så tilgangen til fanen
 *   følger med.
 */
import { useCallback, useMemo, useState } from 'react'
import { addDays } from '@delt/personal/dates'
import { statusIndex } from '@delt/personal/rules'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { Button } from '../../components/Button'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { Ventedekke } from '../../components/venting/Ventedekke'
import { useBevart } from '../../oppdatering/Bevaring'
import { FORESPORSELFUNKSJON } from '../../personaltilgang'
import type { Faneinnhold } from '../faner'
import { Foresporselsliste } from '../foresporsler/Foresporselsliste'
import { useHusket } from '../husk'
import { Abonnementsknapp } from '../abonnement/Abonnement'
import { useAktivitetsangring } from '../aktiviteter/angring'
import { forekomstvalg, type Aktivitetsvalg } from '../aktiviteter/aktivitetsvalg'
import { Aktivitetsvindu } from '../aktiviteter/Aktivitetsvindu'
import { tidssoneFor } from '../kalender/data'
import { useDagensDato } from '../kalender/klokke'
import { dato } from '../kalender/visning'
import { Kalendervarsler } from '../paaminnelser/Kalendervarsler'
import { Agenda } from './Agenda'
import { Agendabeskjed, Agendamodell } from './Agendamodell'
import { perDag, perUke, ukespenn, uketittel, type Agendapost, type Agendauke, type Dagspenn } from './agenda'
import { useAgendadata } from './hent'
import '../kalender/kalender.css'
import './agenda.css'

/** Så mange dager fram hentes først, og så mange til for hvert «Vis et år til» (kalenderen henter høyst 400 dager i ett kall). */
export const MIN_PLAN_DAGER = 366

/** Tidsrommet i Min plan: fra i dag og `steg` ganger {@link MIN_PLAN_DAGER} dager. */
export const minplanrom = (iDag: IsoDate, steg = 1): Dagspenn => ({
  fra: iDag,
  til: addDays(iDag, MIN_PLAN_DAGER * steg - 1),
})

/** «16. des. 2027»: så langt lista er hentet. */
const tilOgMed = (t: Dagspenn) => `${dato.dagMnd(t.til)} ${t.til.slice(0, 4)}`

const lagUker = (poster: Agendapost[]): Agendauke[] => perUke(perDag(poster))

export function Minplanside({ fagmiljo, grunnlag, hentPaNytt }: Faneinnhold) {
  const iDag = useDagensDato(useMemo(() => tidssoneFor(grunnlag, fagmiljo.id), [grunnlag, fagmiljo.id]))
  const [steg, settSteg] = useState(1)
  const [bareVakter, settBareVakter] = useHusket<boolean>(`minplan/${fagmiljo.id}/bare-vakter`, false)
  const rom = useMemo(() => minplanrom(iDag, steg), [iDag, steg])
  const oppdater = useCallback(() => void hentPaNytt(), [hentPaNytt])
  const data = useAgendadata(fagmiljo.id, 'min-plan', rom, rom, oppdater)
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`minplan/${fagmiljo.id}/vindu`, null)
  const { utfort, melding } = useAktivitetsangring(fagmiljo.id, data.aktiviteterEndret)
  const apne = useCallback((f: Aktivitetsforekomst) => settVindu(forekomstvalg(f)), [settVindu])
  const lukk = useCallback(() => settVindu(null), [settVindu])
  // Statusene i oppsettet, så påminnelsene viser oppgavetypene med ikonene fra kalenderen.
  const rules = data.plan.status === 'klar' ? data.plan.plan.state.rules : null
  const statuser = useMemo(() => (rules ? statusIndex(rules) : undefined), [rules])
  const plan = data.plan
  const rettigheter = useRettigheter()
  const harForesporsler = harFunksjon(rettigheter, FORESPORSELFUNKSJON, fagmiljo.id)
  return (
    // Bare første henting: når mer hentes, merker Ventedekke ukene, og statusområdet dets skal ikke ligge inni noe opptatt.
    <div className="gruppeside__del minplan" aria-busy={plan.status === 'laster'}>
      {/* De innkommende vaktforespørslene øverst, også for vakter utenfor tidsrommet, og de egne diskret (#1242). */}
      {harForesporsler ? <Foresporselsliste fagmiljo={fagmiljo.id} /> : null}
      {plan.status === 'klar' ? (
        <>
          <div className="minplan__verktoy">
            <label className="avkryssing">
              <input type="checkbox" checked={bareVakter} onChange={(e) => settBareVakter(e.target.checked)} /> Bare vakter
            </label>
          </div>
          <Agendabeskjed utdatert={plan.utdatert} provIgjenPlan={plan.provIgjen} aktiviteter={data.aktiviteter} />
          <Agendamodell fagmiljo={fagmiljo.id} plan={plan.plan} aktiviteter={data.aktiviteter} rom={rom} iDag={iDag} bareVakter={bareVakter} lag={lagUker}>
            {(uker, henter) =>
              uker.length ? (
                <Ventedekke className="minplan__uker" henter={henter} tekst="Henter planen …">
                  {uker.map((u) => (
                    <section key={u.uke} className="minplan__uke" aria-labelledby={`minplan-uke-${u.uke}`}>
                      <h2 className="minplan__ukenavn" id={`minplan-uke-${u.uke}`}>
                        {uketittel(ukespenn(u.uke), iDag)}
                      </h2>
                      <Agenda dager={u.dager} iDag={iDag} onApneAktivitet={apne} />
                    </section>
                  ))}
                </Ventedekke>
              ) : (
                <p className="oppsummering__tom">
                  {bareVakter ? 'Ingen publiserte vakter' : 'Ingenting i planen din'} til og med {tilOgMed(rom)}.
                </p>
              )
            }
          </Agendamodell>
          <div className="minplan__videre">
            <p className="minplan__dempet">Til og med {tilOgMed(rom)}.</p>
            <Button variant="kant" disabled={plan.henter} onClick={() => settSteg((n) => n + 1)}>
              Vis et år til
            </Button>
            {/* #993: de samme vaktene, og mer, i kalenderappen. */}
            <Abonnementsknapp fagmiljo={fagmiljo.id} regler={rules} form="knapp" />
          </div>
        </>
      ) : plan.status === 'finnesIkke' ? null : (
        <Panelstatus innhold={plan} />
      )}
      <Kalendervarsler statuser={statuser} />
      {vindu ? <Aktivitetsvindu fagmiljo={fagmiljo.id} grunnlag={grunnlag} valg={vindu} onEndret={data.aktiviteterEndret} onUtfort={utfort} onLukk={lukk} /> : null}
      {melding}
    </div>
  )
}
