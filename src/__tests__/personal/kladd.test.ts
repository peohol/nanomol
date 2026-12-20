import { describe, expect, it } from 'vitest'
import { STATUS_IDS as S, withCombinations, withReferentTask } from '@delt/personal/catalog'
import { entriesAt, entryAt } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import {
  DELT,
  fordelEndring,
  forslagsgrunnlag,
  kladdTilstand,
  medRevisjon,
  nyttForslagHinder,
  publiser,
  publiserbar,
  publiseringsplan,
  publisertKladdTilstand,
  publisertTilEtterTilbaketrekking,
  skillUtKladd,
  TILBAKETREKKING_ENDRET,
  TILBAKETREKKING_MS,
  trekkTilbake,
  utvidelseHinder,
  vaktGaarIKladden,
  type Kladd,
  type Kladdcelle,
  type Kladdforslag,
  vaktensOpphav,
} from '@delt/personal/kladd'
import { medSettFra } from '../../personal/kalender/kladdmodell'
import { added, d, makeState } from './fixtures'

/**
 * Vaktplankladden (personal-design.md §5, B19, docs/personal.md §8.4),
 * overført fra prototypens tester (`peohol/vaktplan@97c4bcd`,
 * `design/shared/prototype.test.ts`), med OUSFARs egne regler: konflikter
 * avgjøres av den ordinære revisjonen, så et vaktfritak aldri gir konflikt
 * (K-TIL-7), og kladden har aldri fritak. Syntetiske data.
 */

const IDAG = '2026-11-27'
const IGAAR = '2026-11-26'
const MAN = '2026-11-30'
const TIR = '2026-12-01'
const TOR = '2026-12-03'
const NAA = Date.UTC(2026, 10, 27, 12)

const at = (s: PlannerState, p: string, dag: string) => entryAt(s, p, dag)

/** Publisert til og med i dag; to vakter i kladden neste uke. */
function medKladd(): { op: PlannerState; kladd: Kladd } {
  let s: PlannerState = { ...makeState(), publishedThrough: IDAG }
  s = added(s, d('f1', MAN, S.duty1))
  s = added(s, d('f4', TIR, S.duty1))
  const { op, kladd } = skillUtKladd(s, IDAG)
  return { op, kladd: kladd! }
}

describe('kladden: Lag forslag → juster → Publiser forslag, Avbryt og Trekk tilbake (B19)', () => {
  it('kladden er bare synlig over den operative planen', () => {
    const { op, kladd } = medKladd()
    expect(op.entries).toHaveLength(0)
    expect(kladdTilstand(op, kladd, IDAG).state.entries).toHaveLength(2)
  })

  it('en manuell vakt på en upublisert dag havner i kladden; andre statuser er operative', () => {
    const { op, kladd } = medKladd()
    const visning = kladdTilstand(op, kladd, IDAG).state
    const f = fordelEndring(op, kladd, visning, added(visning, d('f5', TOR, S.duty1)), IDAG)
    expect(f.op.entries).toHaveLength(0)
    expect(f.kladd!.celler).toHaveLength(3)
    const g = fordelEndring(op, kladd, visning, added(visning, d('f3', TOR, S.away)), IDAG)
    expect(g.op.entries.map((e) => e.statusId)).toEqual([S.away])
    expect(g.kladd).toBe(kladd)
  })

  it('en status som erstatter en kladdvakt, gjelder operativt og tar cellen ut av kladden', () => {
    const { op, kladd } = medKladd()
    const visning = kladdTilstand(op, kladd, IDAG).state
    const f = fordelEndring(op, kladd, visning, added(visning, d('f1', MAN, S.vacation)), IDAG)
    expect(f.op.entries.map((e) => [e.personId, e.date, e.statusId])).toEqual([['f1', MAN, S.vacation]])
    expect(f.kladd!.celler.map((c) => [c.personId, c.date])).toEqual([['f4', TIR]])
  })

  describe('en samlet endring deles aldri lydløst mellom kladden og den operative planen', () => {
    /** Vakt 1 på en publisert mandag (eller en passert dag), flyttet til en tom, upublisert torsdag. */
    const flytt = (fra: string, publisertTil: string) => {
      const op = added({ ...makeState(), publishedThrough: publisertTil }, d('f1', fra, S.duty1))
      const neste = added({ ...op, entries: [] }, d('f1', TOR, S.duty1))
      return { op, neste }
    }

    it('publisert dag uten tillatelse: avvises med kort årsak, ingenting endres', () => {
      const { op, neste } = flytt(MAN, MAN)
      for (const kladd of [null, { fra: MAN, til: TOR, tillatPublisert: false, celler: [] }])
        expect(() => fordelEndring(op, kladd, op, neste, IDAG)).toThrow(DELT.publisert)
    })

    it('publisert dag med tillatelse: hele flyttingen i kladden; Avbryt etterlater planen urørt, Publiser gjør begge deler', () => {
      const { op, neste } = flytt(MAN, MAN)
      const f = fordelEndring(op, { fra: MAN, til: TOR, tillatPublisert: true, celler: [] }, op, neste, IDAG)
      expect(f.op).toBe(op)
      expect(f.kladd!.celler.map((c) => [c.personId, c.date, c.ny?.statusId ?? null])).toEqual([
        ['f1', MAN, null],
        ['f1', TOR, S.duty1],
      ])
      const p = publiser(f.op, f.kladd!, IDAG, NAA).op
      expect([at(p, 'f1', MAN), at(p, 'f1', TOR)?.statusId]).toEqual([undefined, S.duty1])
    })

    it('passert dag og kladden: avvises, ingen del blir operativ alene', () => {
      const { op, neste } = flytt(IGAAR, IDAG)
      expect(() => fordelEndring(op, null, op, neste, IDAG)).toThrow(DELT.fortid)
    })

    it('publisering avviser en kladdcelle i publisert plan uten tillatelse', () => {
      const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
      const kladd: Kladd = { fra: MAN, til: MAN, tillatPublisert: false, celler: [{ personId: 'f1', date: MAN, ny: null, erstatter: [at(op, 'f1', MAN)!] }] }
      expect(publiseringsplan(op, kladd, IDAG).ugyldige.join(' ')).toMatch(/publisert plan/)
      expect(() => publiser(op, kladd, IDAG, NAA)).toThrow(/publisert plan/)
      expect(publiserbar(publiseringsplan(op, { ...kladd, tillatPublisert: true }, IDAG))).toBe(true)
    })
  })

  it('en vakt går i kladden på en upublisert dag, i en celle som alt er i kladden, og i kladdens tidsrom med tillatelse (vaktGaarIKladden)', () => {
    const { op, kladd } = medKladd()
    // Publisert til og med i dag: i dag er operativ, mandag er kladd.
    expect(vaktGaarIKladden(op, kladd, IDAG, false)).toBe(false)
    expect(vaktGaarIKladden(op, kladd, MAN, false)).toBe(true)
    expect(vaktGaarIKladden(op, null, MAN, false)).toBe(true)
    // En publisert dag: bare når cellen alt er i kladden, eller kladden har lov til å endre publisert plan i tidsrommet.
    const publisert = { ...op, publishedThrough: TOR }
    expect(vaktGaarIKladden(publisert, kladd, MAN, false)).toBe(false)
    expect(vaktGaarIKladden(publisert, kladd, MAN, true)).toBe(true)
    expect(vaktGaarIKladden(publisert, { ...kladd, tillatPublisert: true }, MAN, false)).toBe(true)
    expect(vaktGaarIKladden(publisert, { ...kladd, tillatPublisert: true }, TOR, false)).toBe(kladd.til >= TOR)
  })

  it('der en vakt går i kladden, er det bare vaktendringer som legges der: en annen status gjelder med en gang (merket i statusboblen, #1111)', () => {
    // En gjeldende vakt på en publisert mandag, i tidsrommet der kladden har lov til å endre publisert plan.
    const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
    const kladd: Kladd = { fra: MAN, til: TOR, tillatPublisert: true, celler: [] }
    expect(vaktGaarIKladden(op, kladd, MAN, false)).toBe(true)
    const iKladden = (neste: PlannerState) => {
      const f = fordelEndring(op, kladd, op, neste, IDAG)
      expect(f.op).toBe(op)
      return f.kladd!.celler.map((c) => [c.personId, c.date, c.ny?.statusId ?? null, c.ny?.note ?? null])
    }
    // Bytte til en annen vakt, ny merknad på vakten og sletting av vakten venter alle på publisering.
    expect(iKladden(added(op, d('f1', MAN, S.duty2)))).toEqual([['f1', MAN, S.duty2, null]])
    expect(iKladden(added(op, { ...d('f1', MAN, S.duty1), note: 'Bytter med f4' }))).toEqual([['f1', MAN, S.duty1, 'Bytter med f4']])
    expect(iKladden({ ...op, entries: [] })).toEqual([['f1', MAN, null, null]])
    // Borte eller Ferie i stedet for vakten gjelder med en gang og synes for kollegene, uten kladd.
    for (const status of [S.away, S.vacation]) {
      const f = fordelEndring(op, kladd, op, added(op, d('f1', MAN, status)), IDAG)
      expect(f.op.entries.map((e) => [e.personId, e.date, e.statusId])).toEqual([['f1', MAN, status]])
      expect(f.kladd).toBe(kladd)
    }
  })

  it('en endring i en publisert vakt utenfor kladden gjelder operativt, uten kladd', () => {
    const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
    const f = fordelEndring(op, null, op, added(op, d('f4', MAN, S.duty1), true), IDAG)
    expect(f.op.entries.map((e) => [e.personId, e.date])).toEqual([['f4', MAN]])
    expect(f.kladd).toBeNull()
  })

  it('en konflikt holdes, teller ikke i dekningen og blokkerer publisering', () => {
    const { op, kladd } = medKladd()
    const etter = added(op, d('f1', MAN, S.vacation))
    const plan = publiseringsplan(etter, kladd, IDAG)
    expect(plan.konflikter.map((c) => c.personId)).toEqual(['f1'])
    expect(plan.udekket.some((u) => u.date === MAN)).toBe(true)
    expect(() => publiser(etter, kladd, IDAG, NAA)).toThrow(/konflikt/)
  })

  it('publiserer atomisk og kan trekkes tilbake innen 24 timer; forslaget blir kladd igjen', () => {
    const { op, kladd } = medKladd()
    const r = publiser(op, kladd, IDAG, NAA)
    expect(r.op.publishedThrough).toBe(TIR)
    expect(r.op.entries).toHaveLength(2)
    expect(() => trekkTilbake(r.op, r.publisering, null, IDAG, NAA + TILBAKETREKKING_MS, 'planner')).toThrow(/24 timene/)
    const t = trekkTilbake(r.op, r.publisering, null, IDAG, NAA + 1000, 'planner')
    expect(t.op.publishedThrough).toBe(IDAG)
    expect(t.op.entries).toHaveLength(0)
    expect(t.kladd!.celler).toHaveLength(2)
  })

  it('tilbaketrekking avvises i sin helhet når en av vaktene er endret etter publiseringen', () => {
    const { op, kladd } = medKladd()
    const r = publiser(op, kladd, IDAG, NAA)
    const endret = added(r.op, d('f5', MAN, S.duty1), true)
    expect(() => trekkTilbake(endret, r.publisering, null, IDAG, NAA + 1000, 'planner')).toThrow(/endret etter publiseringen/)
  })

  it('et foreldet forslag kan ikke publiseres før det er oppdatert (B19)', () => {
    const { op, kladd } = medKladd()
    const request = { from: MAN, to: TOR, mode: 'repair' as const }
    const medForslag: Kladd = { ...kladd, forslag: { request, grunnlag: forslagsgrunnlag(op, request, IDAG), notater: [], laget: '' } }
    expect(publiseringsplan(op, medForslag, IDAG).foreldet).toBe(false)
    const etter = added(op, d('f3', TOR, S.vacation))
    const plan = publiseringsplan(etter, medForslag, IDAG)
    expect(plan.foreldet).toBe(true)
    expect(publiserbar(plan)).toBe(false)
    expect(() => publiser(etter, medForslag, IDAG, NAA)).toThrow(/Oppdater forslaget/)
    expect(publiseringsplan(op, medForslag, TIR).foreldet).toBe(true)
    // Serverens vurdering går foran den lokale.
    expect(publiseringsplan(etter, { ...medForslag, forslag: { ...medForslag.forslag!, foreldet: false } }, IDAG).foreldet).toBe(false)
  })

  it('en kladd fra i går endrer aldri en passert dag (K-DAT-5)', () => {
    const { op, kladd } = medKladd()
    const v = kladdTilstand(op, kladd, TIR)
    expect(v.utlopte.map((c) => c.date)).toEqual([MAN])
    expect(v.state.entries.map((e) => e.date)).toEqual([TIR])
    const r = publiser(op, kladd, TIR, NAA)
    expect(r.op.entries.map((e) => [e.personId, e.date])).toEqual([['f4', TIR]])
    expect(r.plan.celler.map((c) => c.date)).toEqual([TIR])
    const f = fordelEndring(op, kladd, v.state, added(v.state, d('f5', MAN, S.duty1)), TIR)
    expect(f.op.entries.map((e) => [e.personId, e.date])).toEqual([['f5', MAN]])
    expect(f.kladd).toBe(kladd)
    expect(skillUtKladd({ ...makeState(), entries: [{ id: 'x', personId: 'f1', date: MAN, statusId: S.duty1, ruleVersion: 1 }] }, TIR).kladd).toBeNull()
  })

  /** Publisert til torsdag med f1 Vakt 1 mandag; en publisering fjerner vakten (mandag udekket). */
  function fjernetVakt() {
    const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
    const kladd: Kladd = { fra: MAN, til: TOR, tillatPublisert: true, celler: [{ personId: 'f1', date: MAN, ny: null, erstatter: [at(op, 'f1', MAN)!] }] }
    return publiser(op, kladd, IDAG, NAA)
  }

  it('tilbaketrekking gjenoppretter når ingenting annet er endret', () => {
    const r = fjernetVakt()
    expect(at(trekkTilbake(r.op, r.publisering, null, IDAG, NAA + 1000, 'planner').op, 'f1', MAN)?.statusId).toBe(S.duty1)
  })

  it('tilbaketrekking avvises når en nyere vakt i en annen celle ville gitt to like vakter', () => {
    const r = fjernetVakt()
    expect(() => trekkTilbake(added(r.op, d('f5', MAN, S.duty1)), r.publisering, null, IDAG, NAA + 1000, 'planner')).toThrow(/kan ikke trekkes tilbake/)
  })

  it('tilbaketrekking avvises når den gjenopprettede vakten er ugyldig (endret kvalifikasjon)', () => {
    const r = fjernetVakt()
    const uten = { ...r.op, people: r.op.people.map((p) => (p.id === 'f1' ? { ...p, qualifications: [S.duty2] } : p)) }
    expect(() => trekkTilbake(uten, r.publisering, null, IDAG, NAA + 1000, 'planner')).toThrow(/kan ikke trekkes tilbake/)
  })

  it('tilbaketrekking avvises når en nyere vakt ville stått etter den gjenopprettede publiseringsgrensen', () => {
    const { op, kladd } = medKladd()
    const r = publiser(op, kladd, IDAG, NAA)
    const nyere = added(r.op, d('f5', MAN, S.duty2))
    expect(() => trekkTilbake(nyere, r.publisering, null, IDAG, NAA + 1000, 'planner')).toThrow(/lagt inn etter publiseringen/)
  })

  it('publiseringsgrensen etter tilbaketrekking er aldri før i går og aldri etter publiseringens grense', () => {
    expect(publisertTilEtterTilbaketrekking(undefined, TIR, IDAG)).toBe(IGAAR)
    expect(publisertTilEtterTilbaketrekking(MAN, TIR, IDAG)).toBe(MAN)
    expect(publisertTilEtterTilbaketrekking('2026-11-01', IGAAR, IDAG)).toBe(IGAAR)
  })
})

describe('kladden og vaktfritaket i OUSFAR (K-TIL-7)', () => {
  /** Den ordinære revisjonen og fritaksrevisjonen per registrering, som i databasen. */
  function revisjoner() {
    const r = new Map<string, number>()
    return { r, gjeldende: medRevisjon((e: CalendarEntry) => r.get(e.id)) }
  }

  /** f1 har Vakt 1 mandag i publisert plan; kladden fjerner den. */
  function publisertMedKladd() {
    const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
    const e = at(op, 'f1', MAN)!
    const { r, gjeldende } = revisjoner()
    r.set(e.id, 3)
    const kladd: Kladd = { fra: MAN, til: TOR, tillatPublisert: true, celler: [{ personId: 'f1', date: MAN, ny: null, erstatter: [e], revisjon: 1, erstatterRevisjoner: { [e.id]: 3 } }] }
    return { op, e, r, gjeldende, kladd }
  }

  it('et nytt vaktfritak gir aldri konflikt; en ordinær endring gjør det', () => {
    const { op, e, r, gjeldende, kladd } = publisertMedKladd()
    const medFritak = { ...op, entries: op.entries.map((x) => (x.id === e.id ? { ...x, exempt: true } : x)) }
    expect(kladdTilstand(medFritak, kladd, IDAG, gjeldende).konflikter).toEqual([])
    r.set(e.id, 4)
    expect(kladdTilstand(op, kladd, IDAG, gjeldende).konflikter).toHaveLength(1)
  })

  it('en tom celle står så lenge den fortsatt er tom', () => {
    const op: PlannerState = { ...makeState(), publishedThrough: IDAG }
    const ny: CalendarEntry = { id: 'k1', personId: 'f1', date: MAN, statusId: S.duty1, ruleVersion: 1 }
    const kladd: Kladd = { fra: MAN, til: MAN, tillatPublisert: false, celler: [{ personId: 'f1', date: MAN, ny, erstatter: [], revisjon: 1, erstatterRevisjoner: {} }] }
    const { gjeldende } = revisjoner()
    expect(kladdTilstand(op, kladd, IDAG, gjeldende).anvendt).toHaveLength(1)
    const opptatt = added(op, d('f1', MAN, S.vacation))
    expect(kladdTilstand(opptatt, kladd, IDAG, gjeldende).konflikter).toHaveLength(1)
  })

  it('planen slik den blir publisert: fritaket står når statusen er den samme, og faller bort ved et statusbytte (personal.skriv_kalender_rader)', () => {
    const op0 = added(added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.away)), d('f2', MAN, S.away))
    const op = { ...op0, entries: op0.entries.map((x) => ({ ...x, exempt: true })) }
    const celle = (personId: string, statusId: string, note?: string) => {
      const erstatter = at(op, personId, MAN)!
      return { personId, date: MAN, erstatter: [erstatter], ny: { id: `k-${personId}`, personId, date: MAN, statusId, ruleVersion: erstatter.ruleVersion, ...(note ? { note } : {}) } }
    }
    const kladd: Kladd = { fra: MAN, til: MAN, tillatPublisert: true, celler: [celle('f1', S.away, 'Ny merknad'), celle('f2', S.vacation)] }
    const etter = publisertKladdTilstand(op, kladd, IDAG).state
    expect(at(etter, 'f1', MAN)).toMatchObject({ statusId: S.away, note: 'Ny merknad', exempt: true })
    expect(at(etter, 'f2', MAN)!.statusId).toBe(S.vacation)
    expect(at(etter, 'f2', MAN)!.exempt).toBeUndefined()
    // Uten fritak i den publiserte planen gir kladden ikke noe fritak, og kladdens egen visning har aldri fritak.
    expect(at(publisertKladdTilstand(op0, kladd, IDAG).state, 'f1', MAN)!.exempt).toBeUndefined()
    expect(at(kladdTilstand(op, kladd, IDAG).state, 'f1', MAN)!.exempt).toBeUndefined()
  })

  it('kladden lagrer aldri fritak, verken i den nye vakten eller i det den erstatter', () => {
    const op = added({ ...makeState(), publishedThrough: TOR }, d('f1', MAN, S.duty1))
    const e = at(op, 'f1', MAN)!
    const medFritak = { ...op, entries: op.entries.map((x) => (x.id === e.id ? { ...x, exempt: true } : x)) }
    const kladd: Kladd = { fra: MAN, til: TOR, tillatPublisert: true, celler: [] }
    const neste = { ...medFritak, entries: [{ ...e, exempt: true, note: 'Ny merknad' }] }
    const f = fordelEndring(medFritak, kladd, medFritak, neste, IDAG)
    const c = f.kladd!.celler[0]!
    expect(c.ny?.note).toBe('Ny merknad')
    expect(c.ny?.exempt).toBeUndefined()
    expect(c.erstatter[0]?.exempt).toBeUndefined()
  })

  it('en kladdcelle i konflikt bygger på den operative cellen når den endres igjen', () => {
    const { op, r, gjeldende, kladd } = publisertMedKladd()
    const etter = added(op, d('f1', MAN, S.duty1, { note: 'Endret operativt' }))
    const ny = at(etter, 'f1', MAN)!
    r.set(ny.id, 5)
    const visning = kladdTilstand(etter, kladd, IDAG, gjeldende)
    expect(visning.konflikter).toHaveLength(1)
    const f = fordelEndring(etter, kladd, visning.state, { ...visning.state, entries: [] }, IDAG, { gjeldende })
    const c = f.kladd!.celler[0]!
    expect(c.erstatter[0]?.note).toBe('Endret operativt')
    expect(c.erstatterRevisjoner).toBeUndefined()
    expect(c.revisjon).toBe(1)
  })

  it('et vaktfritak alene er operativt og rører aldri kladden; på en registrering fra kladden avvises det', () => {
    const { op, r, gjeldende, kladd } = publisertMedKladd()
    // Cellen er i konflikt: f1 er Borte i den operative planen.
    const borte = added(op, d('f1', MAN, S.away))
    const b = at(borte, 'f1', MAN)!
    r.set(b.id, 7)
    const visning = kladdTilstand(borte, kladd, IDAG, gjeldende)
    expect(visning.konflikter).toHaveLength(1)
    const fritak = (s: PlannerState, id: string) => ({ ...s, entries: s.entries.map((x) => (x.id === id ? { ...x, exempt: true } : x)) })
    const f = fordelEndring(borte, kladd, visning.state, fritak(visning.state, b.id), IDAG, { gjeldende })
    expect(f.kladd).toBe(kladd)
    expect(at(f.op, 'f1', MAN)?.exempt).toBe(true)

    const tom: PlannerState = { ...makeState(), publishedThrough: IDAG }
    const ny: CalendarEntry = { id: 'k1', personId: 'f1', date: MAN, statusId: S.away, ruleVersion: 1 }
    const egen: Kladd = { fra: MAN, til: MAN, tillatPublisert: false, celler: [{ personId: 'f1', date: MAN, ny, erstatter: [], revisjon: 1, erstatterRevisjoner: {} }] }
    const v = kladdTilstand(tom, egen, IDAG, revisjoner().gjeldende)
    expect(() => fordelEndring(tom, egen, v.state, fritak(v.state, 'k1'), IDAG, { gjeldende: revisjoner().gjeldende })).toThrow(DELT.fritak)
  })

  it('tilbaketrekking avvises også når bare fritaket er endret, med en generell årsak', () => {
    const { op, kladd } = medKladd()
    const r = publiser(op, kladd, IDAG, NAA)
    const e = at(r.op, 'f1', MAN)!
    const medFritak = { ...r.op, entries: r.op.entries.map((x) => (x.id === e.id ? { ...x, exempt: true } : x)) }
    expect(() => trekkTilbake(medFritak, r.publisering, null, IDAG, NAA + 1000, 'planner')).toThrow(/endret etter publiseringen/)
    expect(() => trekkTilbake(medFritak, r.publisering, null, IDAG, NAA + 1000, 'planner')).not.toThrow(/fritak/i)
  })

  it('årsaken lokaliserer ingen endring for roller uten myndighet over fritak (K-TIL-4/7)', () => {
    const { op, kladd } = medKladd()
    const r = publiser(op, kladd, IDAG, NAA)
    const e = at(r.op, 'f1', MAN)!
    const medFritak = { ...r.op, entries: r.op.entries.map((x) => (x.id === e.id ? { ...x, exempt: true } : x)) }
    const ordinaer = { ...r.op, entries: r.op.entries.map((x) => (x.id === e.id ? { ...x, note: 'Ny merknad' } : x)) }
    const begge = { ...medFritak, entries: medFritak.entries.map((x) => ({ ...x, note: 'Ny merknad' })) }
    const melding = (s: typeof op, role: Role) => {
      try {
        trekkTilbake(s, r.publisering, null, IDAG, NAA + 1000, role)
      } catch (err) {
        return (err as Error).message
      }
      return null
    }
    // Samme korte årsak for et rent fritak, en ordinær endring og flere celler.
    for (const s of [medFritak, ordinaer, begge]) expect(melding(s, 'planner')).toBe(TILBAKETREKKING_ENDRET)
    // Den som har myndighet over fritaket, får vite hvilke vakter.
    expect(melding(medFritak, 'localAdmin')).toMatch(/fordi 1 vakt er endret etter publiseringen \(Vakt 1 /)
    expect(melding(begge, 'localAdmin')).toMatch(/fordi 2 vakter er endret/)
  })
})

describe('et nytt forslag på kladden (B19, OUSFAR)', () => {
  const kladd = { fra: '2027-03-01', til: '2027-03-31', tillatPublisert: false }
  const i = (from: string, to: string, allowPublished = false) => ({ from, to, allowPublished })

  it('må dekke hele kladden fra i dag', () => {
    expect(nyttForslagHinder(null, i('2027-04-01', '2027-04-30'), '2027-01-10')).toBeNull()
    expect(nyttForslagHinder(kladd, i('2027-02-01', '2027-04-30'), '2027-01-10')).toBeNull()
    expect(nyttForslagHinder(kladd, i('2027-03-02', '2027-04-30'), '2027-01-10')).toMatch(/^Kladden gjelder 01\.03\.2027 til 31\.03\.2027\. Et nytt forslag må dekke hele kladden/)
    expect(nyttForslagHinder(kladd, i('2027-03-01', '2027-03-30'), '2027-01-10')).toMatch(/må dekke hele kladden/)
    // Fra i dag: passerte dager i kladden trenger ikke være med, og en passert kladd stiller ingen krav.
    expect(nyttForslagHinder(kladd, i('2027-03-15', '2027-04-30'), '2027-03-15')).toBeNull()
    expect(nyttForslagHinder(kladd, i('2027-04-02', '2027-04-30'), '2027-04-01')).toBeNull()
  })

  it('beholder tillatelsen til å endre publisert plan', () => {
    const tillatt = { ...kladd, tillatPublisert: true }
    expect(nyttForslagHinder(tillatt, i('2027-03-01', '2027-03-31'), '2027-01-10')).toMatch(/^Kladden har lov til å endre publisert plan/)
    expect(nyttForslagHinder(tillatt, i('2027-03-01', '2027-03-31', true), '2027-01-10')).toBeNull()
    expect(nyttForslagHinder(kladd, i('2027-03-01', '2027-03-31', true), '2027-01-10')).toBeNull()
  })
})

describe('en manuell endring som utvider kladden (B19, OUSFAR)', () => {
  const forslag = { request: { from: '2027-03-01', to: '2027-03-31', mode: 'repair' as const }, notater: [], laget: '' }
  const medForslag = { fra: '2027-03-01', til: '2027-03-31', tillatPublisert: false, forslag }

  it('med et forslag: delen som ikke har passert, høyst like lang som et forslag kan være', () => {
    expect(utvidelseHinder(medForslag, '2027-03-01', '2027-03-31', '2027-01-10', undefined)).toBeNull()
    // 01.03.2027 + 365 dager = 29.02.2028, den 366. dagen.
    expect(utvidelseHinder(medForslag, '2027-03-01', '2028-02-29', '2027-01-10', undefined)).toBeNull()
    expect(utvidelseHinder(medForslag, '2027-03-01', '2028-03-01', '2027-01-10', undefined)).toMatch(/^Kladden har et automatisk forslag.*høyst 366 dager.*01\.03\.2027 til 01\.03\.2028/)
    // Passerte dager i kladden teller ikke.
    expect(utvidelseHinder(medForslag, '2026-12-01', '2028-01-10', '2027-01-10', undefined)).toBeNull()
    expect(utvidelseHinder(medForslag, '2026-12-01', '2028-01-11', '2027-01-10', undefined)).toMatch(/10\.01\.2027 til 11\.01\.2028/)
    // Uten forslag kan en manuell kladd utvides som før.
    expect(utvidelseHinder({ ...medForslag, forslag: undefined }, '2027-03-01', '2029-01-01', '2027-01-10', undefined)).toBeNull()
  })

  it('med lov til å endre publisert plan: aldri over publiserte dager utenfor kladden', () => {
    const tillatt = { fra: '2027-03-01', til: '2027-03-31', tillatPublisert: true }
    expect(utvidelseHinder(tillatt, '2027-03-01', '2027-04-20', '2027-01-10', '2027-04-10')).toMatch(/^Kladden har lov til å endre publisert plan 01\.03\.2027 til 31\.03\.2027\./)
    expect(utvidelseHinder(tillatt, '2027-02-20', '2027-03-31', '2027-01-10', '2027-04-10')).toMatch(/^Kladden har lov til å endre publisert plan/)
    // Ingen publiserte dager imellom: ingen ny tillatelse.
    expect(utvidelseHinder(tillatt, '2027-03-01', '2027-04-20', '2027-01-10', '2027-03-31')).toBeNull()
    expect(utvidelseHinder(tillatt, '2027-02-20', '2027-03-31', '2027-03-01', '2027-04-10')).toBeNull()
    expect(utvidelseHinder({ ...tillatt, tillatPublisert: false }, '2027-02-20', '2027-04-20', '2027-01-10', '2027-04-10')).toBeNull()
  })

  it('fordelEndring avviser utvidelsen uten å endre kladden; et forslag selv kan alltid utvide den', () => {
    let op: PlannerState = { ...makeState(), publishedThrough: IDAG }
    op = added(op, d('f1', MAN, S.duty1))
    const { op: uten, kladd } = skillUtKladd(op, IDAG)
    const k: Kladd = { ...kladd!, forslag: { ...forslag, request: { ...forslag.request, from: MAN, to: TIR } } }
    const v = kladdTilstand(uten, k, IDAG).state
    // Kladden begynner dagen etter publisert plan, 28.11.2026; den 366. dagen er 28.11.2027.
    expect(k.fra).toBe('2026-11-28')
    const langt = '2027-11-29'
    expect(() => fordelEndring(uten, k, v, added(v, d('f4', langt, S.duty1)), IDAG)).toThrow(/høyst 366 dager/)
    expect(fordelEndring(uten, k, v, added(v, d('f4', '2027-11-26', S.duty1)), IDAG).kladd!.til).toBe('2027-11-26')
    expect(fordelEndring(uten, k, v, added(v, d('f4', langt, S.duty1)), IDAG, { alltidKladd: true }).kladd!.til).toBe(langt)
  })
})

describe('vaktens opphav i vurderingen (A-FKL-03)', () => {
  const celle = (revisjon?: number): Kladdcelle => ({ personId: 'f1', date: '2027-01-05', ny: null, erstatter: [], ...(revisjon !== undefined ? { revisjon } : {}) })
  const forslag = (celleklokke?: number): Kladdforslag => ({
    request: { from: '2027-01-04', to: '2027-01-15', mode: 'new' },
    notater: [],
    laget: '2026-12-01T12:00:00Z',
    ...(celleklokke !== undefined ? { celleklokke } : {}),
  })
  it('forslagets celler, celler endret for hånd etterpå, kladd uten forslag og den publiserte planen', () => {
    expect(vaktensOpphav(forslag(10), celle(9), '2027-01-05')).toBe('forslag')
    expect(vaktensOpphav(forslag(10), celle(10), '2027-01-05')).toBe('forslag')
    expect(vaktensOpphav(forslag(10), celle(11), '2027-01-05')).toBe('manuell')
    // Utenfor forslagets periode, eller uten forslag: lagt inn for hånd.
    expect(vaktensOpphav(forslag(10), celle(9), '2027-01-18')).toBe('manuell')
    expect(vaktensOpphav(undefined, celle(9), '2027-01-05')).toBe('manuell')
    // Et forslag uten celleklokke (lagret før den ble innført) kan ikke avgjøres.
    expect(vaktensOpphav(forslag(), celle(9), '2027-01-05')).toBe('kladd')
    // Ingen kladdcelle: vakten står i den operative (publiserte) planen.
    expect(vaktensOpphav(forslag(10), undefined, '2027-01-05')).toBe('plan')
  })
})

describe('kladden med flere statuser samme dag (#1028)', () => {
  const e = (id: string, personId: string, date: string, statusId: string): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1 })
  const statuser = (s: PlannerState, p: string, dag: string) => entriesAt(s, p, dag).map((x) => x.statusId).sort()
  /** Kombinasjonene for OUS Klinisk farmakologi, publisert til og med i dag, og et møte som godtar vakter på mandag. */
  function medMote(): PlannerState {
    const s = makeState()
    return { ...s, rules: withCombinations(s.rules), publishedThrough: IDAG, entries: [e('m1', 'f1', MAN, S.meetingDuty)] }
  }

  it('en vakt i kladden kommer ved siden av møtet som godtar den, uten å erstatte det', () => {
    const op = medMote()
    const f = fordelEndring(op, null, op, { ...op, entries: [...op.entries, e('v1', 'f1', MAN, S.duty1)] }, IDAG)
    expect(f.op.entries).toBe(op.entries)
    expect(f.kladd!.celler.map((c) => [c.ny?.statusId, c.erstatter])).toEqual([[S.duty1, []]])
    expect(statuser(kladdTilstand(f.op, f.kladd, IDAG).state, 'f1', MAN)).toEqual([S.duty1, S.meetingDuty].sort())
    // Publiseringen lar møtet stå.
    expect(publiseringsplan(f.op, f.kladd!, IDAG).celler.map((c) => [c.etter?.statusId, c.for])).toEqual([[S.duty1, []]])
  })

  it('en operativ endring lar kladdvakten stå når det nye kan kombineres med den, og tar den ut ellers', () => {
    const op = medMote()
    const { kladd } = fordelEndring(op, null, op, { ...op, entries: [...op.entries, e('v1', 'f1', MAN, S.duty1)] }, IDAG)
    const visning = kladdTilstand(op, kladd, IDAG).state
    const mote = fordelEndring(op, kladd, visning, { ...visning, entries: [...visning.entries, e('m2', 'f1', MAN, S.meetingDuty)] }, IDAG)
    expect(mote.kladd).toBe(kladd)
    expect(statuser(mote.op, 'f1', MAN)).toEqual([S.meetingDuty, S.meetingDuty])
    const kontor = fordelEndring(op, kladd, visning, { ...visning, entries: [...visning.entries, e('h1', 'f1', MAN, S.homeOffice)] }, IDAG)
    expect(kontor.kladd).toBeNull()
    expect(statuser(kontor.op, 'f1', MAN)).toEqual([S.homeOffice, S.meetingDuty].sort())
  })

  it('en kladdvakt som erstatter én av to statuser, lar den andre stå i visningen', () => {
    const op = { ...medMote(), entries: [e('m1', 'f1', MAN, S.meetingDuty), e('u1', 'f1', MAN, S.research)] }
    // Forskning kan ikke stå sammen med vakten, så den går ut; møtet står.
    const visning = op
    const f = fordelEndring(op, null, visning, { ...op, entries: [e('m1', 'f1', MAN, S.meetingDuty), e('v1', 'f1', MAN, S.duty1)] }, IDAG)
    expect(f.kladd!.celler.map((c) => [c.ny?.statusId, c.erstatter.map((x) => x.id)])).toEqual([[S.duty1, ['u1']]])
    expect(statuser(kladdTilstand(f.op, f.kladd, IDAG).state, 'f1', MAN)).toEqual([S.duty1, S.meetingDuty].sort())
    // Endres det den erstatter, er cellen i konflikt.
    const endret = { ...op, entries: [e('m1', 'f1', MAN, S.meetingDuty), { ...e('u1', 'f1', MAN, S.research), note: 'Ny' }] }
    expect(kladdTilstand(endret, f.kladd, IDAG).konflikter).toHaveLength(1)
  })
})

describe('en status kladdens vakt ikke har sett (#1108, K-KLA-2)', () => {
  const e = (id: string, personId: string, date: string, statusId: string): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1 })
  /** Pilotens kombinasjoner med Referent som lettere oppgave (§6.4), publisert til og med i dag. */
  function pilot(entries: CalendarEntry[] = []): PlannerState {
    const s = makeState()
    return { ...s, rules: withReferentTask(withCombinations(s.rules)), publishedThrough: IDAG, entries }
  }
  /** Kladdcellen slik databasen gir den: den nye statusen og statusene den har sett ved siden av seg. */
  const celle = (statusId: string, sett?: string[]): Kladdcelle => ({ personId: 'f1', date: TOR, ny: e('k1', 'f1', TOR, statusId), erstatter: [], ...(sett ? { sett } : {}) })
  const kladdMed = (c: Kladdcelle): Kladd => ({ fra: TOR, til: TOR, tillatPublisert: false, celler: [c] })
  const konflikt = (op: PlannerState, c: Kladdcelle) => kladdTilstand(op, kladdMed(c), IDAG).konflikter.length === 1

  // Fasiten følger §6.3–§6.5 direkte: hvem som er ledig for vakten, og hva planleggeren har sett.
  it.each([
    ['Møte (Nei) etter Vakt 1', S.duty1, [], S.meeting, true],
    ['Møte (Bare vakt 2) etter Vakt 1', S.duty1, [], S.meetingDuty2, true],
    ['Møte (Bare vakt 2) etter Vakt 2', S.duty2, [], S.meetingDuty2, false],
    ['Møte (Ja) etter Vakt 1', S.duty1, [], S.meetingDuty, false],
    ['Møte (Nei) som planleggeren så da vakten ble lagt', S.duty1, [S.meeting], S.meeting, false],
    ['svaret endret fra Ja til Nei etter at vakten ble lagt', S.duty1, [S.meetingDuty], S.meeting, true],
    ['Møte (Ja) etter Referent', S.referent, [], S.meetingDuty, true],
    ['Møte som planleggeren så da Referent ble lagt', S.referent, [S.meeting], S.meeting, false],
    ['svaret endret ved siden av Referent (samme status, §6.4)', S.referent, [S.meeting], S.meetingDuty, false],
  ])('%s', (_navn, vakt, sett, status, ventet) => {
    expect(konflikt(pilot([e('m1', 'f1', TOR, status)]), celle(vakt, sett))).toBe(ventet)
  })

  // En felles aktivitet spør ikke medarbeideren: møtet den gir, er ikke et svar på vaktvalget (§6.5).
  it.each([
    ['Møte fra en aktivitet etter Vakt 1', S.duty1, S.meeting, false],
    ['Hjemmekontor fra en aktivitet etter Vakt 1 (kan ikke kombineres)', S.duty1, S.homeOffice, true],
    ['Møte fra en aktivitet etter Referent', S.referent, S.meeting, true],
  ])('%s', (_navn, vakt, status, ventet) => {
    expect(konflikt(pilot([{ ...e('m1', 'f1', TOR, status), activity: 'a1' }]), celle(vakt, []))).toBe(ventet)
  })

  it('en celle som ikke er lagret ennå (uten `sett`), har sett alt som står der', () => {
    expect(konflikt(pilot([e('m1', 'f1', TOR, S.meeting)]), celle(S.duty1))).toBe(false)
  })

  it('konflikten teller ikke i dekningen og blokkerer publiseringen', () => {
    const op = pilot([e('m1', 'f1', TOR, S.meeting)])
    const plan = publiseringsplan(op, kladdMed(celle(S.duty1, [])), IDAG)
    expect(plan.konflikter).toHaveLength(1)
    expect(publiserbar(plan)).toBe(false)
    expect(plan.udekket.some((u) => u.date === TOR && u.status.id === S.duty1)).toBe(true)
    expect(() => publiser(op, kladdMed(celle(S.duty1, [])), IDAG, NAA)).toThrow(/i konflikt/)
  })

  it('en status planleggeren selv legger ved siden av kladdcellen, har kladden sett; cellen står', () => {
    const op = pilot()
    const kladd = kladdMed(celle(S.referent, []))
    const visning = kladdTilstand(op, kladd, IDAG).state
    const f = fordelEndring(op, kladd, visning, { ...visning, entries: [...visning.entries, e('m1', 'f1', TOR, S.meeting)] }, IDAG)
    expect(f.op.entries.map((x) => x.statusId)).toEqual([S.meeting])
    expect(f.kladd!.celler.map((c) => [c.ny?.statusId, c.sett])).toEqual([[S.referent, [S.meeting]]])
    expect(kladdTilstand(f.op, f.kladd, IDAG).konflikter).toHaveLength(0)
    // Den samme statusen fra en kollega uten at kladden har sett den, er en konflikt.
    expect(kladdTilstand(f.op, kladd, IDAG).konflikter).toHaveLength(1)
  })

  it('appen fører det endringen la ved siden av cellen, inn i kladden den har hentet (`medSettFra`)', () => {
    const hentet = kladdMed({ ...celle(S.referent, []), revisjon: 3 })
    const etter = kladdMed({ ...celle(S.referent, [S.meeting]), revisjon: 3 })
    expect(medSettFra(hentet, etter).celler[0]!.sett).toEqual([S.meeting])
    // Uendret kladd er samme objekt, og en celle som er lagret på nytt i mellomtiden, røres ikke.
    expect(medSettFra(etter, etter)).toBe(etter)
    expect(medSettFra(hentet, null)).toBe(hentet)
    const nyere = kladdMed({ ...celle(S.referent, []), revisjon: 4 })
    expect(medSettFra(nyere, etter)).toBe(nyere)
  })

  it('en kladdcelle i konflikt som legges på nytt, bygger på det som står der nå', () => {
    const op = pilot([e('m1', 'f1', TOR, S.meeting)])
    const kladd = kladdMed(celle(S.duty1, []))
    const visning = kladdTilstand(op, kladd, IDAG).state
    expect(entriesAt(visning, 'f1', TOR).map((x) => x.statusId)).toEqual([S.meeting])
    const f = fordelEndring(op, kladd, visning, { ...visning, entries: [...visning.entries, e('v2', 'f1', TOR, S.duty1)] }, IDAG)
    expect(kladdTilstand(f.op, f.kladd, IDAG).konflikter).toHaveLength(0)
    expect(f.kladd!.celler[0]!.sett).toBeUndefined()
  })
})
