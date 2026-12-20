/**
 * Målrettede eksperimenter ved siden av langtidssimuleringen
 * (docs/personal-simulering.md):
 *
 * - `rekkefolge`: påvirker medarbeidernes rekkefølge i listen fordelingen?
 * - `eksakt`: små problemer løst ved uttømmende søk, som fasit for hvor nær
 *   motorens søk kommer det beste etter motorens egen kostnadsfunksjon.
 * - `sokegap`: problemer i full størrelse, hentet fra simuleringen, løst med
 *   et langt grundigere søk (simulert størkning), for å se hvor mye motorens
 *   raske søk lar ligge igjen.
 * - `folsomhet`: hvor mye endres planen når én liten ting i kalenderen endres?
 */
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { buildProblem, type AllocationRequest, type Problem } from '@delt/personal/allocation/model'
import { proposeAllocation } from '@delt/personal/allocation/proposal'
import { improve, Solution, solve } from '@delt/personal/allocation/search'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { evaluer } from './fasit'
import { motor } from './fordelere'
import { fordelte, simuler } from './forlop'
import { lagVerden, type Scenario } from './scenarier'
import { tilfeldig, type Tilfeldig } from './tilfeldig'
import { erArbeidsdag, regelsett, tilstand, KATEGORIER } from './verden'

// ---------------------------------------------------------------------------
// Rekkefølgen på medarbeiderne
// ---------------------------------------------------------------------------

export interface Rekkefolgeresultat {
  /** Andelen vakter og oppgaver som gikk til samme medarbeider samme dag som i grunnrekkefølgen, per stokking. */
  like: number[]
  /** Største forskjell i antall for én medarbeider og type mellom to rekkefølger. */
  storsteForskjell: number
  /** Endring i avvik (antall − forventet, alle typer samlet) per plass lenger ned i listen. Rundt 0: ingen fordel av å stå først. */
  avvikPerPlass: number
  /** Det samme for vakter neste arbeidsdag etter forrige (antall per medarbeider). */
  tettePerPlass: number
}

export function rekkefolge(s: Scenario, fro: number, stokkinger: number): Rekkefolgeresultat {
  const kjor = (ordning: readonly string[] | undefined) => {
    const rng = tilfeldig(fro)
    const verden = lagVerden(s, rng)
    const forlop = simuler(verden, motor, { ...s.plan, ...(ordning ? { rekkefolge: ordning } : {}) }, rng.gren('forlop'))
    return { verden, forlop, evaluering: evaluer(forlop, ordning) }
  }
  const grunn = kjor(undefined)
  const typer = new Set(fordelte(grunn.verden))
  const nokler = (entries: CalendarEntry[]) => new Set(entries.filter((e) => typer.has(e.statusId)).map((e) => `${e.date}|${e.statusId}|${e.personId}`))
  const a = nokler(grunn.forlop.entries)
  const ider = grunn.verden.medarbeidere.map((m) => m.id)
  const stokker = tilfeldig(fro).gren('stokking')
  const like: number[] = []
  let storst = 0
  const punkter: { plass: number; avvik: number; tette: number }[] = []
  const tetteFor = (entries: CalendarEntry[], id: string) => {
    const datoer = entries.filter((e) => e.personId === id && typer.has(e.statusId)).map((e) => e.date).sort()
    let n = 0
    for (let i = 1; i < datoer.length; i++) {
      let neste = addDays(datoer[i - 1]!, 1)
      while (!erArbeidsdag(neste)) neste = addDays(neste, 1)
      if (neste === datoer[i]) n += 1
    }
    return n
  }
  for (let k = 0; k < stokkinger; k++) {
    const ordning = stokker.stokk(ider)
    const r = kjor(ordning)
    const b = nokler(r.forlop.entries)
    let felles = 0
    for (const x of b) if (a.has(x)) felles += 1
    like.push(b.size ? felles / b.size : 1)
    r.evaluering.typer.forEach((t, i) =>
      t.personer.forEach((p, j) => {
        storst = Math.max(storst, Math.abs(p.antall - grunn.evaluering.typer[i]!.personer[j]!.antall))
      }),
    )
    ordning.forEach((id, plass) => {
      const avvik = r.evaluering.typer.reduce((n, t) => n + (t.personer.find((p) => p.id === id)?.avvik ?? 0), 0)
      punkter.push({ plass, avvik, tette: tetteFor(r.forlop.entries, id) })
    })
  }
  const stigning = (y: (p: (typeof punkter)[number]) => number) => {
    const n = punkter.length
    const mx = punkter.reduce((s0, p) => s0 + p.plass, 0) / n
    const my = punkter.reduce((s0, p) => s0 + y(p), 0) / n
    let teller = 0
    let nevner = 0
    for (const p of punkter) {
      teller += (p.plass - mx) * (y(p) - my)
      nevner += (p.plass - mx) ** 2
    }
    return nevner ? teller / nevner : 0
  }
  return { like, storsteForskjell: storst, avvikPerPlass: stigning((p) => p.avvik), tettePerPlass: stigning((p) => p.tette) }
}

// ---------------------------------------------------------------------------
// Eksakt fasit for små problemer
// ---------------------------------------------------------------------------

/** Den beste løsningen ved uttømmende søk: færrest udekkede, så lavest kostnad (motorens egen). */
export function eksaktBeste(pr: Problem): { uncovered: number; cost: number; noder: number } {
  const sol = new Solution(pr)
  const dager = [...pr.slotsByDay.keys()].sort((a, b) => a - b)
  const plasser = dager.flatMap((d) => pr.slotsByDay.get(d)!)
  let best = { uncovered: Infinity, cost: Infinity }
  let noder = 0
  let udekket = 0
  const besok = (k: number) => {
    if (udekket > best.uncovered) return
    if (k === plasser.length) {
      const sc = sol.score()
      if (sc.uncovered < best.uncovered || (sc.uncovered === best.uncovered && sc.cost < best.cost - 1e-12)) best = { uncovered: sc.uncovered, cost: sc.cost }
      return
    }
    const slot = plasser[k]!
    for (const p of pr.slots[slot]!.candidates) {
      if (!sol.feasible([[slot, p]])) continue
      noder += 1
      sol.apply([[slot, p]])
      besok(k + 1)
      sol.apply([[slot, -1]])
    }
    udekket += 1
    besok(k + 1)
    udekket -= 1
  }
  besok(0)
  return { ...best, noder }
}

/** Et lite, tilfeldig problem: fire medarbeidere, noen dager, tidligere vakter og noen statuser. */
export function liteProblem(rng: Tilfeldig, dager: number, toVakter: boolean): { state: PlannerState; request: AllocationRequest; iDag: IsoDate } {
  const iDag: IsoDate = '2027-03-01'
  const grunn = regelsett('standard')
  const regler = toVakter ? grunn : { ...grunn, staffing: grunn.staffing.filter((r) => r.statusId === S.duty1) }
  const people = ['l1', 'l2', 'o1', 'o2'].map((id) => ({ id, name: id, categoryId: id.startsWith('l') ? 'lis' : 'overlege', qualifications: ([S.duty1, S.duty2] as string[]).filter(() => rng.sjanse(0.9)), active: true }))
  const entries: CalendarEntry[] = []
  // Tidligere vakter de siste fire ukene, tilfeldig fordelt.
  for (let d = addDays(iDag, -28); d < iDag; d = addDays(d, 1)) {
    if (!erArbeidsdag(d)) continue
    const stokket = rng.stokk(people)
    regler.staffing.forEach((r, i) => {
      const p = stokket.find((x, j) => j >= i && x.qualifications.includes(r.statusId))
      if (p && rng.sjanse(0.9)) entries.push({ id: `h-${d}-${r.statusId}`, personId: p.id, date: d, statusId: r.statusId, ruleVersion: regler.version })
    })
  }
  const arbeidsdager: IsoDate[] = []
  for (let d = iDag; arbeidsdager.length < dager; d = addDays(d, 1)) if (erArbeidsdag(d)) arbeidsdager.push(d)
  for (const p of people)
    for (const d of arbeidsdager) {
      const u = rng.tall()
      const statusId = u < 0.08 ? S.vacation : u < 0.16 ? S.research : u < 0.22 ? S.meetingDuty : u < 0.26 ? S.meetingDuty2 : u < 0.3 ? S.away : null
      if (statusId) entries.push({ id: `r-${p.id}-${d}`, personId: p.id, date: d, statusId, ruleVersion: regler.version })
    }
  const state: PlannerState = {
    unit: { id: 'sim', name: 'Simulert fagmiljø', workYearStartMonth: 1, timeZone: 'Europe/Oslo', hideWeekendsByDefault: false },
    categories: structuredClone(KATEGORIER),
    people,
    rules: regler,
    ruleVersions: [],
    ruleVersionSeq: regler.version,
    peopleFrom: '2000-01-01',
    peopleHistory: [],
    entries,
    dutyShares: {},
  }
  return { state, request: { from: arbeidsdager[0]!, to: arbeidsdager[arbeidsdager.length - 1]!, mode: 'new' }, iDag }
}

export interface Eksaktresultat {
  problemer: number
  /** Problemer der motoren fant like god dekning som det beste. */
  likDekning: number
  /** Problemer der motoren også fant den laveste kostnaden. */
  optimale: number
  /** Kostnaden over det beste, i prosent av det beste, for dem som ikke var optimale: gjennomsnitt og største. */
  gapSnitt: number
  gapMaks: number
  /** Det samme i kostnadsenheter (én vakt for mye i historisk utjevning koster 20 med standardvektene). */
  gapAbsoluttMaks: number
}

export function eksakt(antall: number, fro: number, dager = 4, toVakter = true): Eksaktresultat {
  const rng = tilfeldig(fro)
  let likDekning = 0
  let optimale = 0
  const gap: number[] = []
  let absMaks = 0
  for (let i = 0; i < antall; i++) {
    const { state, request, iDag } = liteProblem(rng.gren(`p${i}`), dager, toVakter)
    const pr = buildProblem(state, request, iDag)
    const motoren = solve(pr).solution.score()
    const beste = eksaktBeste(pr)
    if (motoren.uncovered === beste.uncovered) likDekning += 1
    else continue
    if (motoren.cost <= beste.cost + 1e-9) optimale += 1
    else {
      gap.push((100 * (motoren.cost - beste.cost)) / Math.max(beste.cost, 1e-9))
      absMaks = Math.max(absMaks, motoren.cost - beste.cost)
    }
  }
  return { problemer: antall, likDekning, optimale, gapSnitt: gap.length ? gap.reduce((a, b) => a + b, 0) / gap.length : 0, gapMaks: gap.length ? Math.max(...gap) : 0, gapAbsoluttMaks: absMaks }
}

// ---------------------------------------------------------------------------
// Grundigere søk på problemer i full størrelse
// ---------------------------------------------------------------------------

/**
 * Simulert størkning fra motorens løsning: tilfeldige flyttinger og bytter
 * over hele perioden, der dårligere løsninger godtas med avtagende
 * sannsynlighet, og det beste funnet finpusses med motorens lokale søk.
 * Dekningen blir aldri dårligere.
 */
export function grundigSok(pr: Problem, rng: Tilfeldig, steg: number): { cost: number; uncovered: number } {
  const sol = solve(pr).solution
  const start = sol.score()
  let naa = start.cost
  let best = { cost: start.cost, valg: Int32Array.from(sol.person) }
  const n = pr.slots.length
  if (!n) return { cost: start.cost, uncovered: start.uncovered }
  for (let i = 0; i < steg; i++) {
    const t = 4 * (1 - i / steg) ** 2 + 0.01
    const a = rng.heltall(0, n - 1)
    let endring: [number, number][]
    if (rng.sjanse(0.5)) {
      const kand = pr.slots[a]!.candidates
      if (!kand.length) continue
      endring = [[a, rng.velg(kand)]]
    } else {
      const b = rng.heltall(0, n - 1)
      if (a === b) continue
      endring = [
        [a, sol.person[b]!],
        [b, sol.person[a]!],
      ]
    }
    if (endring.every(([sl, p]) => sol.person[sl] === p) || !sol.feasible(endring)) continue
    const d = sol.delta(endring)
    if (d.uncovered > 0) continue
    if (d.uncovered < 0 || d.cost < 0 || rng.tall() < Math.exp(-d.cost / t)) {
      sol.apply(endring)
      naa += d.cost
      if (naa < best.cost - 1e-9) best = { cost: naa, valg: Int32Array.from(sol.person) }
    }
  }
  sol.apply(Array.from(best.valg, (p, sl) => [sl, p] as [number, number]))
  improve(sol)
  const slutt = sol.score()
  return { cost: slutt.cost, uncovered: slutt.uncovered }
}

export interface Sokegap {
  problemer: number
  /** Motorens kostnad over det grundige søkets, i prosent: gjennomsnitt og største. */
  gapSnitt: number
  gapMaks: number
  /** Det samme i kostnadsenheter per plass i perioden. */
  perPlass: number
}

/** Problemene hentes fra en simulering av scenariet: hver planperiode etter det første halvåret. */
export function sokegap(s: Scenario, fro: number, steg: number, maks = 12): Sokegap {
  const rng = tilfeldig(fro)
  const verden = lagVerden(s, rng)
  const gap: number[] = []
  let perPlass = 0
  let sett = 0
  const fordeler: typeof motor = (state, request, iDag) => {
    if (request.mode === 'new' && request.from > addDays(verden.start, 182) && sett < maks) {
      sett += 1
      const pr = buildProblem(state, request, iDag)
      const m = solve(pr).solution.score()
      const g = grundigSok(pr, rng.gren(`sok${sett}`), steg)
      if (g.uncovered === m.uncovered) {
        gap.push((100 * (m.cost - g.cost)) / Math.max(g.cost, 1e-9))
        perPlass += (m.cost - g.cost) / Math.max(1, pr.slots.length)
      }
    }
    return motor(state, request, iDag)
  }
  simuler(verden, fordeler, s.plan, rng.gren('forlop'))
  return { problemer: gap.length, gapSnitt: gap.length ? gap.reduce((a, b) => a + b, 0) / gap.length : 0, gapMaks: gap.length ? Math.max(...gap) : 0, perPlass: gap.length ? perPlass / gap.length : 0 }
}

// ---------------------------------------------------------------------------
// Følsomhet for små endringer
// ---------------------------------------------------------------------------

export interface Folsomhet {
  forsok: number
  /** Andelen av periodens vakter som får en annen medarbeider når én medarbeider blir opptatt én dag uten vakt: ved helt ny fordeling, ved «Fordel på nytt» over den forrige planen, og ved «Fyll hull». */
  fraBunnen: number
  fordelPaaNytt: number
  fyllHull: number
}

/** En fireukersplan i scenariets fagmiljø, uten og med én ekstra status hos en som ikke hadde vakt den dagen. */
export function folsomhet(s: Scenario, fro: number, forsok: number): Folsomhet {
  const rng = tilfeldig(fro)
  const verden = lagVerden(s, rng)
  const typer = new Set(fordelte(verden))
  // Et halvt år med historikk først.
  const halvaar = addDays(verden.start, 26 * 7 - 1)
  const forlop = simuler({ ...verden, slutt: halvaar }, motor, s.plan, rng.gren('forlop'))
  const iDag = addDays(halvaar, 1)
  const kjent = verden.registreringer.filter((r) => r.kjent <= iDag && r.dato > halvaar).map((r): CalendarEntry => ({ id: `k-${r.personId}-${r.dato}`, personId: r.personId, date: r.dato, statusId: r.statusId, ruleVersion: verden.regler.version, ...(r.fritak ? { exempt: true } : {}) }))
  const entries = [...forlop.entries.filter((e) => e.date <= halvaar), ...kjent]
  const request: AllocationRequest = { from: iDag, to: addDays(iDag, 27), mode: 'new' }
  const grunn = tilstand(verden, iDag, entries)
  const plan = proposeAllocation(grunn, 'planner', request, iDag).state
  const vakter = (st: PlannerState) => new Map(st.entries.filter((e) => typer.has(e.statusId) && e.date >= request.from && e.date <= request.to).map((e) => [`${e.date}|${e.statusId}`, e.personId]))
  const a = vakter(plan)
  const ulike = (b: Map<string, string>) => {
    let n = 0
    for (const [k, p] of a) if (b.get(k) !== p) n += 1
    return a.size ? n / a.size : 0
  }
  const sum = { fraBunnen: 0, fordelPaaNytt: 0, fyllHull: 0 }
  let gjort = 0
  const trekk = rng.gren('folsomhet')
  for (let i = 0; i < forsok * 20 && gjort < forsok; i++) {
    const m = trekk.velg(verden.medarbeidere)
    const dato = addDays(request.from, trekk.heltall(0, 27))
    if (!erArbeidsdag(dato) || plan.entries.some((e) => e.personId === m.id && e.date === dato)) continue
    const ekstra: CalendarEntry = { id: 'ekstra', personId: m.id, date: dato, statusId: S.homeOffice, ruleVersion: verden.regler.version }
    sum.fraBunnen += ulike(vakter(proposeAllocation({ ...grunn, entries: [...entries, ekstra] }, 'planner', request, iDag).state))
    const medPlan = { ...plan, entries: [...plan.entries, ekstra] }
    sum.fordelPaaNytt += ulike(vakter(proposeAllocation(medPlan, 'planner', request, iDag).state))
    sum.fyllHull += ulike(vakter(proposeAllocation(medPlan, 'planner', { ...request, mode: 'repair' }, iDag).state))
    gjort += 1
  }
  return { forsok: gjort, fraBunnen: gjort ? sum.fraBunnen / gjort : 0, fordelPaaNytt: gjort ? sum.fordelPaaNytt / gjort : 0, fyllHull: gjort ? sum.fyllHull / gjort : 0 }
}
