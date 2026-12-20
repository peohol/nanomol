/**
 * «Hvordan fordeles vaktene?» i fanen Vaktfordeling (#672, A-FKL-01): én kort
 * forklaring av det automatiske forslaget i vanlig språk, lukket til den
 * åpnes. Den erstatter vurderingen av hver enkelt plass («Vis vurdering»),
 * som ikke ga nok praktisk nytte.
 *
 * Teksten følger motoren (`allocation/search.ts` og `cost.ts`): dekning
 * innenfor de harde reglene går foran, låste vakter og publiserte vakter uten
 * tillatelse endres ikke, og de myke målene avveies etter vektene i
 * fagmiljøets regler. Et mål vises bare når det veier noe der
 * (`allocationSettings`), så teksten aldri nevner et hensyn som er slått av.
 * Den lover ingen beste plan: søket finner en god samlet plan, ikke et bevist
 * optimum. De lettere oppgavene (som Referent, docs/personal.md §6.4) har
 * et eget kort avsnitt når fagmiljøet har dem.
 */
import { allocatedTypes } from '@delt/personal/allocation'
import { allocationSettings } from '@delt/personal/catalog'
import { statusIndex } from '@delt/personal/rules'
import type { AllocationSettings, PlannerState } from '@delt/personal/types'
import { Details } from '../../components/Details'

/** De myke målene i fordelingen, og når de gjelder (vektene og antall vakttyper som fordeles). */
const HENSYN: readonly { tekst: string; gjelder: (a: AllocationSettings, vakttyper: number) => boolean }[] = [
  {
    tekst: 'Utjevne forskjeller i tidligere vaktbelastning, basert på rollevekter, individuelle vaktandeler og vaktfritak.',
    gjelder: (a) => a.historyFairness > 0,
  },
  {
    tekst: 'Fordele vaktene i perioden etter rollevekter, individuelle vaktandeler og vaktfritak.',
    gjelder: (a) => a.historyFairness <= 0 && a.periodFairness > 0,
  },
  { tekst: 'Spre vaktene jevnt over tid.', gjelder: (a) => a.shortTerm > 0 },
  { tekst: 'Unngå at samme medarbeider får vakter tett etter hverandre, også fredag og mandag.', gjelder: (a) => a.spacing > 0 },
  { tekst: 'Variere hvilke ukedager medarbeiderne har vakt.', gjelder: (a) => a.weekday > 0 },
  { tekst: 'Gi ulike vakter samme dag til medarbeidere i ulike stillinger.', gjelder: (a, n) => a.mixedCategories > 0 && n > 1 },
  // «Fyll hull» bytter ut så få gyldige vakter som mulig; «Fordel på nytt» veier det med `stability`.
  { tekst: 'Beholde eksisterende gyldige tildelinger ved oppdatering av planen.', gjelder: () => true },
]

/** Hensynene som gjelder etter reglene i `state`. */
export const fordelingshensyn = (state: PlannerState): string[] => {
  const a = allocationSettings(state.rules)
  const n = allocatedTypes(state, 'duty').length
  return HENSYN.filter((h) => h.gjelder(a, n)).map((h) => h.tekst)
}

/** «Referent», «Referent og Protokoll»: navnene på de lettere oppgavene, eller null uten. */
export function oppgavenavn(state: PlannerState): string | null {
  const statuses = statusIndex(state.rules)
  const navn = allocatedTypes(state, 'task').map((r) => statuses.get(r.statusId)?.name ?? r.statusId)
  return navn.length ? (navn.length > 1 ? `${navn.slice(0, -1).join(', ')} og ${navn.at(-1)}` : navn[0]!) : null
}

export function Fordelingsforklaring({ state }: { state: PlannerState }) {
  const oppgaver = oppgavenavn(state)
  return (
    <Details summary="Hvordan fordeles vaktene?">
      <div className="vaktfordeling__forklaring">
        <p>
          Algoritmen søker å dekke flest mulig vakter innenfor gjeldende regler, medarbeidernes kvalifikasjoner og tilgjengelighet. Låste vakter, og publiserte
          vakter uten tillatelse til å endre den publiserte planen, endres ikke.
        </p>
        <p>Ved fordelingen forsøker algoritmen å:</p>
        <ul>
          {fordelingshensyn(state).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p>
          Hensynene avveies etter fagmiljøets fordelingsregler. Resultatet er et forslag til en god samlet plan, ikke nødvendigvis den beste mulige, og kan
          justeres manuelt før publisering.
        </p>
        {oppgaver ? (
          <p>
            {oppgaver} fordeles etter vaktene, blant dem som er kvalifisert og ikke har noen annen status den dagen. Alle kvalifiserte uten vaktfritak har like
            stor andel, uansett stilling og vaktandel. Oppgavene jevnes ut over tid og spres, men teller ikke med i vaktbelastningen. Står en oppgave udekket
            fordi de aktuelle har fått vakt, kan vakten gis til en annen ledig medarbeider når det ikke gjør vaktplanen vesentlig dårligere.
          </p>
        ) : null}
      </div>
    </Details>
  )
}
