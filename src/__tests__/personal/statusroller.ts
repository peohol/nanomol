/**
 * Fasiten for statusenes roller (A1-03, #1114), skrevet for hånd: én rad per kombinasjon av bemanningsbehov (ingen,
 * vakt, lettere oppgave), behov over null, fremhevet, én per dag og aktiv. Brukes av `statusrolle.test.ts` og
 * pariteten mot SQL i `paritet.db.test.ts`. Bare syntetiske data.
 */
import { defaultRuleSet, type Statusrolle } from '@delt/personal/catalog'
import type { RuleSet, StaffingRequirement, StatusDefinition } from '@delt/personal/types'

const STANDARDREGLER = defaultRuleSet()

type Bemanning = 'ingen' | 'vakt' | 'oppgave'
/** [bemanning, behov over null, fremhevet, én per dag, aktiv] → [rolle, fordeles, vakt, fremhevet, påminnes, plass, enkeltvis] */
export type Rad = [Bemanning, boolean, boolean, boolean, boolean, Statusrolle['rolle'], 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1, 0 | 1]

// prettier-ignore
export const FASIT: Rad[] = [
  ['ingen',   false, false, false, true,  'vanlig',  0, 0, 0, 0, 0, 0],
  ['ingen',   false, false, true,  true,  'vanlig',  0, 0, 0, 0, 1, 1],
  ['ingen',   false, true,  false, true,  'uthevet', 0, 0, 1, 1, 0, 1],
  ['ingen',   false, true,  true,  true,  'uthevet', 0, 0, 1, 1, 1, 1],
  ['ingen',   false, true,  false, false, 'uthevet', 0, 0, 1, 0, 0, 1],
  ['vakt',    false, false, false, true,  'vakt',    0, 0, 0, 0, 1, 1],
  ['vakt',    false, false, true,  true,  'vakt',    0, 0, 0, 0, 1, 1],
  ['vakt',    false, true,  false, true,  'vakt',    0, 0, 1, 1, 1, 1],
  ['vakt',    false, true,  true,  true,  'vakt',    0, 0, 1, 1, 1, 1],
  ['vakt',    true,  false, false, true,  'vakt',    1, 1, 0, 0, 1, 1],
  ['vakt',    true,  false, true,  true,  'vakt',    1, 1, 0, 0, 1, 1],
  ['vakt',    true,  true,  false, true,  'vakt',    1, 1, 1, 1, 1, 1],
  ['vakt',    true,  true,  true,  true,  'vakt',    1, 1, 1, 1, 1, 1],
  ['vakt',    true,  true,  true,  false, 'vakt',    1, 1, 1, 0, 1, 1],
  ['oppgave', false, false, false, true,  'oppgave', 0, 0, 0, 0, 1, 1],
  ['oppgave', false, false, true,  true,  'oppgave', 0, 0, 0, 0, 1, 1],
  ['oppgave', false, true,  false, true,  'oppgave', 0, 0, 1, 1, 1, 1],
  ['oppgave', false, true,  true,  true,  'oppgave', 0, 0, 1, 1, 1, 1],
  ['oppgave', true,  false, false, true,  'oppgave', 1, 0, 0, 0, 1, 1],
  ['oppgave', true,  false, true,  true,  'oppgave', 1, 0, 0, 0, 1, 1],
  ['oppgave', true,  true,  false, true,  'oppgave', 1, 0, 1, 1, 1, 1],
  ['oppgave', true,  true,  true,  true,  'oppgave', 1, 0, 1, 1, 1, 1],
]

/** Regelsettet med én syntetisk status `x` med egenskapene i raden, ved siden av standardstatusene. */
export function medStatus([bemanning, behov, fremhevet, enPerDag, aktiv]: readonly [Bemanning, boolean, boolean, boolean, boolean]): RuleSet {
  const x: StatusDefinition = { ...STANDARDREGLER.statuses.find((s) => s.id === 'hjemmekontor')!, id: 'x', name: 'X', highlighted: fremhevet, uniquePerDay: enPerDag, active: aktiv, present: true }
  const krav: StaffingRequirement[] =
    bemanning === 'ingen' ? [] : [{ statusId: 'x', perWeekday: behov ? [0, 1, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0, 0], onHolidays: false, ...(bemanning === 'oppgave' ? { kind: 'task' as const } : {}) }]
  return { ...STANDARDREGLER, statuses: [...STANDARDREGLER.statuses, x], staffing: [...STANDARDREGLER.staffing, ...krav] }
}

export const ROLLERADER = FASIT.map((r) => r.slice(0, 5) as [Bemanning, boolean, boolean, boolean, boolean])
