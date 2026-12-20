/**
 * Fordelerne simuleringen kan kjøre: dagens motor, og alternativer å
 * sammenligne den med på nøyaktig samme verden (docs/personal-simulering.md).
 *
 * - `motor`: fordelingen slik appen bruker den (`proposeAllocation` og
 *   `acceptProposal`).
 * - `enkel`: en bevisst enkel regel uten søk og kostnadsfunksjon. Dag for
 *   dag får den som ligger lengst etter sin forventede andel det siste året,
 *   vakten, men ikke den som hadde vakt i går eller har i morgen når en annen
 *   kan. Den viser hvor mye motorens søk og vekter faktisk gir, og er en
 *   uavhengig kontroll: den bruker ingenting av motorens regnestykke.
 */
import { acceptsDuty, STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays, holidayName, weekdayIndex } from '@delt/personal/dates'
import { acceptProposal, proposeAllocation } from '@delt/personal/allocation/proposal'
import { peopleForDate } from '@delt/personal/rules'
import { dutyShareAt } from '@delt/personal/dutyShare'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import type { Fordeler } from './forlop'
import { hash } from './tilfeldig'

export const motor: Fordeler = (state, request, iDag) => acceptProposal(state, 'planner', proposeAllocation(state, 'planner', request, iDag), iDag)

const erArbeidsdag = (dag: IsoDate) => weekdayIndex(dag) < 5 && !holidayName(dag, 'no')

/**
 * Den enkle regelen. Forventet andel er §6.2 og §6.4 regnet rett fram:
 * dagens plasser fordelt etter stillingsvekt × vaktandel × fritaksfaktor
 * blant aktive og kvalifiserte (for en lettere oppgave likt på alle uten
 * fritak), over de siste 365 dagene og perioden så langt.
 */
export const enkel: Fordeler = (state, request, iDag) => {
  const start = request.from < iDag ? iDag : request.from
  const behov = state.rules.staffing.filter((r) => r.perWeekday.some((n) => n > 0))
  const typer = behov.map((r) => r.statusId)
  const oppgaver = new Set(behov.filter((r) => r.kind === 'task').map((r) => r.statusId))
  const statuser = new Map(state.rules.statuses.map((s) => [s.id, s]))
  const publisert = (d: IsoDate) => !request.allowPublished && !!state.publishedThrough && d <= state.publishedThrough

  // «Fordel på nytt»: de åpne vaktene i perioden tas ut. «Fyll hull»: alt som står, beholdes.
  const apen = (e: CalendarEntry) => request.mode === 'new' && typer.includes(e.statusId) && e.date >= start && e.date <= request.to && !e.locked && !publisert(e.date)
  let entries = state.entries.filter((e) => !apen(e))

  const celle = new Map<string, CalendarEntry[]>()
  const perDag = new Map<IsoDate, CalendarEntry[]>()
  const leggTil = (e: CalendarEntry) => {
    const k = `${e.personId}|${e.date}`
    celle.set(k, [...(celle.get(k) ?? []), e])
    if (typer.includes(e.statusId)) perDag.set(e.date, [...(perDag.get(e.date) ?? []), e])
  }
  entries.forEach(leggTil)
  const iCelle = (id: string, d: IsoDate) => celle.get(`${id}|${d}`) ?? []
  const fritak = (id: string, d: IsoDate) => iCelle(id, d).some((e) => e.statusId === S.vacation || e.statusId === S.training || (e.statusId === S.away && e.exempt === true))

  const vekter = (t: string, d: IsoDate): Map<string, number> => {
    const ut = new Map<string, number>()
    if (!erArbeidsdag(d)) return ut
    const rolle = behov.find((r) => r.statusId === t)?.categoryWeights
    for (const p of peopleForDate(state, d, iDag)) {
      if (!p.active || !p.qualifications.includes(t) || fritak(p.id, d)) continue
      const w = oppgaver.has(t) ? 1 : (rolle?.[p.categoryId] ?? 1) * dutyShareAt(state, p.id, d)
      if (w > 0) ut.set(p.id, w)
    }
    return ut
  }

  // Saldo per type og medarbeider: forventet minus faktisk de siste 365 dagene før perioden.
  const saldo = new Map<string, Map<string, number>>(typer.map((t) => [t, new Map()]))
  const pluss = (t: string, id: string, x: number) => saldo.get(t)!.set(id, (saldo.get(t)!.get(id) ?? 0) + x)
  for (let d = addDays(request.to, -364); d < start; d = addDays(d, 1)) {
    for (const t of typer) {
      const satt = (perDag.get(d) ?? []).filter((e) => e.statusId === t)
      if (!satt.length) continue
      const w = vekter(t, d)
      const sum = [...w.values()].reduce((a, b) => a + b, 0)
      if (sum > 0) for (const [id, x] of w) pluss(t, id, (satt.length * x) / sum)
      for (const e of satt) pluss(t, e.personId, -1)
    }
  }

  const sisteVakt = new Map<string, IsoDate>()
  for (const e of entries) if (typer.includes(e.statusId) && !oppgaver.has(e.statusId) && e.date < start && (sisteVakt.get(e.personId) ?? '') < e.date) sisteVakt.set(e.personId, e.date)
  const harVakt = (id: string, d: IsoDate, typeSett: (t: string) => boolean) => iCelle(id, d).some((e) => typer.includes(e.statusId) && typeSett(e.statusId))

  let nr = 0
  for (let d = start; d <= request.to; d = addDays(d, 1)) {
    if (publisert(d) || !erArbeidsdag(d)) continue
    // Vaktene først, så de lettere oppgavene blant dem som er ledige etterpå (§6.4).
    for (const t of [...typer].sort((a, b) => Number(oppgaver.has(a)) - Number(oppgaver.has(b)))) {
      const r = behov.find((x) => x.statusId === t)!
      const trengs = r.perWeekday[weekdayIndex(d)] ?? 0
      const w = vekter(t, d)
      const sum = [...w.values()].reduce((a, b) => a + b, 0)
      const oppgave = oppgaver.has(t)
      for (let k = (perDag.get(d) ?? []).filter((e) => e.statusId === t).length; k < trengs; k++) {
        // Dagens forventning regnes med i saldoen når plassen fylles (en udekket plass gir ingen forventning, §6.1).
        const idag = (id: string) => (sum > 0 ? (w.get(id) ?? 0) / sum : 0)
        let best: { id: string; poeng: number } | null = null
        for (const p of peopleForDate(state, d, iDag)) {
          if (!p.active || !p.qualifications.includes(t)) continue
          if (!oppgave && dutyShareAt(state, p.id, d) <= 0) continue
          const andre = iCelle(p.id, d)
          if (andre.some((e) => typer.includes(e.statusId) || oppgave || !acceptsDuty(statuser.get(e.statusId), t))) continue
          // Lengst etter først. Vakt i går eller i morgen (samme slag) trekker kraftig ned, i forgårs litt.
          const samme = (x: string) => oppgaver.has(x) === oppgave
          const naer = harVakt(p.id, addDays(d, -1), samme) || harVakt(p.id, addDays(d, 1), samme) ? 3 : harVakt(p.id, addDays(d, -2), samme) || harVakt(p.id, addDays(d, 2), samme) || harVakt(p.id, addDays(d, -3), samme) ? 1 : 0
          // Likt ellers: en fast, men vilkårlig rekkefølge som ikke følger medarbeiderlisten.
          const poeng = (saldo.get(t)!.get(p.id) ?? 0) + idag(p.id) - naer + (hash(`${p.id}|${d}|${t}`) % 1000) * 1e-9
          if (!best || poeng > best.poeng) best = { id: p.id, poeng }
        }
        if (!best) continue
        for (const id of w.keys()) pluss(t, id, idag(id))
        const ny: CalendarEntry = { id: `enkel-${iDag}-${(nr += 1)}`, personId: best.id, date: d, statusId: t, ruleVersion: state.rules.version }
        // Uten flere statuser samme dag erstatter vakten et møte som godtar den (§6.3).
        const kombinerer = !!statuser.get(t)?.combinesWith?.length
        if (!kombinerer) {
          const bort = new Set(iCelle(best.id, d).map((e) => e.id))
          if (bort.size) {
            entries = entries.filter((e) => !bort.has(e.id))
            celle.set(`${best.id}|${d}`, [])
          }
        }
        entries.push(ny)
        leggTil(ny)
        pluss(t, best.id, -1)
      }
    }
  }
  return { ...state, entries }
}
