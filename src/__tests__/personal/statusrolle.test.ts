/**
 * Statusenes roller (A1-03, #1114; docs/personal-database.md, «Statusenes roller»): én klassifisering i
 * `catalog.ts` som fordelingen, kladden, periodeplanen, Min plan, påminnelsene, gjentakelsene og
 * kalenderabonnementet bygger på, mot fasiten i `statusroller.ts`. Paritet med `personal.fordeles`,
 * `personal.er_oppgave` og `personal.kan_gjentas` står i `paritet.db.test.ts`.
 *
 * Bare syntetiske data.
 */
import { DEFAULT_STAFFING, defaultRuleSet, REFERENT_TASK, statusrolle, taskStatusIds, withReferentTask } from '@delt/personal/catalog'
import { allocatedTypes } from '@delt/personal/allocation/model'
import { vaktstatuser } from '@delt/personal/kalenderabonnement'
import { reminderTasks } from '@delt/personal/reminders'
import { kanGjentas } from '@delt/personal/statusserier'
import type { RuleSet, StaffingRequirement } from '@delt/personal/types'
import { describe, expect, it } from 'vitest'
import { erVakt } from '../../personal/agenda/agenda'
import { FASIT, medStatus } from './statusroller'

const STANDARDREGLER = defaultRuleSet()

describe('statusrolle: én klassifisering av statusene (A1-03)', () => {
  for (const rad of FASIT) {
    const [bemanning, behov, fremhevet, enPerDag, aktiv, rolle, ...flagg] = rad
    it(`${bemanning}${bemanning === 'ingen' ? '' : behov ? ' med behov' : ' uten behov'}${fremhevet ? ', fremhevet' : ''}${enPerDag ? ', én per dag' : ''}${aktiv ? '' : ', ikke aktiv'}: ${rolle}`, () => {
      const regler = medStatus([bemanning, behov, fremhevet, enPerDag, aktiv])
      const r = statusrolle(regler, 'x')
      expect([r.rolle, ...[r.fordeles, r.vakt, r.fremhevet, r.paaminnes, r.plass, r.enkeltvis].map(Number)]).toEqual([rolle, ...flagg])
      // Flatene bruker rollen, ingen egen regel.
      expect(vaktstatuser(regler).has('x'), 'kalenderabonnementets vakter').toBe(r.vakt)
      expect(erVakt({ id: 'x' }, regler), 'vakt i Min plan').toBe(r.vakt || r.fremhevet)
      expect(taskStatusIds(regler).has('x'), 'lettere oppgaver').toBe(r.rolle === 'oppgave')
      expect(allocatedTypes({ rules: regler }).some((k) => k.statusId === 'x'), 'fordelingen og kladden').toBe(r.fordeles)
      expect(reminderTasks(regler).some((s) => s.id === 'x'), 'påminnelsene').toBe(r.paaminnes)
      expect(kanGjentas(regler, 'x'), 'gjentakelsene').toBe(aktiv && !r.enkeltvis)
    })
  }

  it('en status med bemanningsbehov som ikke finnes i katalogen, fordeles ikke', () => {
    const ukjent: StaffingRequirement = { statusId: 'borte-fra-katalogen', perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false }
    const regler: RuleSet = { ...STANDARDREGLER, staffing: [...STANDARDREGLER.staffing, ukjent] }
    expect(statusrolle(regler, 'borte-fra-katalogen')).toMatchObject({ rolle: 'vakt', fordeles: false, vakt: false, plass: true })
    expect(allocatedTypes({ rules: regler }).map((k) => k.statusId)).not.toContain('borte-fra-katalogen')
  })

  it('pilotoppsettet: Vakt 1 og 2 er vakter, Referent en lettere oppgave som ikke er vakt i abonnementet', () => {
    const regler = withReferentTask({ ...STANDARDREGLER, staffing: [...DEFAULT_STAFFING] })
    expect([...vaktstatuser(regler)].sort()).toEqual(['vakt1', 'vakt2'])
    expect([...taskStatusIds(regler)]).toEqual([REFERENT_TASK.statusId])
    expect(allocatedTypes({ rules: regler }).map((k) => k.statusId).sort()).toEqual(['referent', 'vakt1', 'vakt2'])
    expect(statusrolle(regler, 'hjemmekontor').rolle).toBe('vanlig')
  })
})
