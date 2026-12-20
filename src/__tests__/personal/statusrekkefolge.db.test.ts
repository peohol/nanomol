/**
 * Rekkefølgen statusene samme dag legges inn i, skal ikke ha noe å si (§6.5; revisjonen #1072, A2S-1), og
 * egen-sperrene i appen (`ownChangeBlocker`, own.ts) skal svare som databasen (`personal.egen_sperre`; A2S-6).
 * Prøvene samler avvikene, så `expect` til slutt viser alt som ble funnet.
 *
 * - **Rask utgave (alltid):** alle parene i begge rekkefølger, hver åttende trippel i alle seks, og hele
 *   sammenligningen av egen-sperrene (over tusen endringer). Under et halvt minutt.
 * - **Hele:** `REKKEFOLGE_ALT=1` tar alle triplene (ca. to minutter):
 *     REKKEFOLGE_ALT=1 npx vitest run src/__tests__/personal/statusrekkefolge.db.test.ts
 *
 * Bare syntetiske data (Sandkasse).
 */
import { STATUS_IDS as S, statusFamily } from '@delt/personal/catalog'
import { combinesWithAll } from '@delt/personal/kombinasjoner'
import { ownChangeBlocker } from '@delt/personal/own'
import { dayExempt, entryAt, freeForNew, presenceOf, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggA2S, endret, ENDRE, type A2S } from './revisjon-a2s-felles'

let a: A2S
let tor: string
let regler: RuleSet
let alle: string[]
const ALMA = 'Alma Berg'

/** Hele kjøringen, eller den raske utgaven: hver åttende trippel. */
const ALT = !!process.env.REKKEFOLGE_ALT
const medIUtvalget = (nr: number) => ALT || nr % 8 === 0

beforeAll(async () => {
  a = await byggA2S()
  tor = a.ukedag(10, 3)
  regler = rulesForDate(await a.tilstand(tor, tor), tor, a.iDag)
  alle = regler.statuses.map((s) => s.id)
}, 120_000)

afterAll(async () => {
  await a.p.db.close()
})

/**
 * PGlite (testdatabasen) gir «54001 stack depth limit exceeded» etter ca. 2 900 avviste kommandoer i den samme
 * instansen (prøvd for seg i revisjonen #1072: 12 000 lagrede endringer går fint, 2 960 avviste stopper). Det er en
 * egenskap ved testdatabasen, ikke ved appen, så prøvene bygger databasen på nytt før grensen.
 */
let avviste = 0
async function nyDatabaseVedBehov() {
  if (avviste < 2000) return
  await a.p.db.close()
  a = await byggA2S()
  avviste = 0
}

const tomDag = () => a.p.somServer((tx) => tx.query('delete from personal.oppforinger where fagmiljo_id = $1 and dato = $2', [a.p.S, tor]))

/** Legger statusene til én etter én (hver sin transaksjon) som planlegger; gir hvilke som ble lagret. */
async function leggTil(rekke: readonly string[]): Promise<{ lagret: string[]; svar: string[] }> {
  await tomDag()
  const lagret: string[] = []
  const svar: string[] = []
  for (const s of rekke) {
    const r = await a.endre('adminB', [a.ny(ALMA, tor, s)])
    svar.push(r)
    if (r === 'lagret') lagret.push(s)
    else avviste++
  }
  return { lagret, svar }
}

const permutasjoner = <T,>(x: readonly T[]): T[][] => (x.length <= 1 ? [[...x]] : x.flatMap((v, i) => permutasjoner([...x.slice(0, i), ...x.slice(i + 1)]).map((r) => [v, ...r])))

/** Det som avledes av dagen: hovedstatusens familie, tilstedeværelse, ledig for vakt 1/2 og referent, og vaktfritak. */
function avledet(state: PlannerState) {
  const m = a.id(ALMA)
  const hoved = entryAt(state, m, tor)
  return {
    hoved: hoved ? statusFamily(regler, hoved.statusId) : null,
    hovedId: hoved?.statusId ?? null,
    tilstede: presenceOf(state, m, tor, a.iDag),
    ledig1: freeForNew(state, { personId: m, date: tor, statusId: S.duty1 }, a.iDag).length === 0,
    ledig2: freeForNew(state, { personId: m, date: tor, statusId: S.duty2 }, a.iDag).length === 0,
    ledigRef: freeForNew(state, { personId: m, date: tor, statusId: S.referent }, a.iDag).length === 0,
    fritak: dayExempt(state, m, tor, a.iDag),
  }
}

describe('rekkefølgen statusene legges inn i (vaktplanansvarlig, enkeltkommandoer)', () => {
  it('par: hvert par godtas eller avvises likt i begge rekkefølger, og som kombinasjonstabellen', async () => {
    const avvik: string[] = []
    for (let i = 0; i < alle.length; i++) {
      for (let j = i; j < alle.length; j++) {
        const [x, y] = [alle[i]!, alle[j]!]
        await nyDatabaseVedBehov()
        const xy = await leggTil([x, y])
        const yx = await leggTil([y, x])
        const forventet = combinesWithAll(regler, [x], y)
        const fikk = [xy.lagret.length === 2, yx.lagret.length === 2]
        if (fikk[0] !== forventet || fikk[1] !== forventet) avvik.push(`${x} + ${y}: forventet ${forventet}, fikk ${x}→${y}: ${xy.svar[1]} | ${y}→${x}: ${yx.svar[1]}`)
      }
    }
    expect(avvik).toEqual([])
  }, 300_000)

  it('tripler som kan stå sammen: alle seks rekkefølger gir de samme registreringene og det samme avledet', async () => {
    const avvik: string[] = []
    let [nr, antall] = [0, 0]
    for (let i = 0; i < alle.length; i++)
      for (let j = i; j < alle.length; j++)
        for (let k = j; k < alle.length; k++) {
          const sett = [alle[i]!, alle[j]!, alle[k]!]
          const ok = combinesWithAll(regler, [sett[0]!], sett[1]!) && combinesWithAll(regler, [sett[0]!, sett[1]!], sett[2]!)
          if (!ok || !medIUtvalget(nr++)) continue
          antall++
          const sluttilstander = new Set<string>()
          for (const rekke of permutasjoner(sett)) {
            const r = await leggTil(rekke)
            sluttilstander.add(JSON.stringify({ lagret: [...r.lagret].sort(), ...avledet(await a.tilstand(tor, tor)) }))
          }
          if (sluttilstander.size !== 1) avvik.push(`${sett.join(' + ')}: ${[...sluttilstander].join(' || ')}`)
        }
    expect(avvik).toEqual([])
    expect(antall).toBeGreaterThan(20)
  }, 600_000)

  it('tripler som ikke kan stå sammen: hvert steg godtas bare når det kan kombineres med alt som står (ingen rekkefølge slipper noe gjennom)', async () => {
    const avvik: string[] = []
    let nr = 0
    // Et utvalg: hovedstatusene pluss «Ja»-svarene.
    const utvalg = alle.filter((s) => statusFamily(regler, s) === s || s === S.meetingDuty || s === S.teachingDuty)
    for (let i = 0; i < utvalg.length; i++)
      for (let j = i + 1; j < utvalg.length; j++)
        for (let k = j + 1; k < utvalg.length; k++) {
          if (!medIUtvalget(nr++)) continue
          const sett = [utvalg[i]!, utvalg[j]!, utvalg[k]!]
          for (const rekke of permutasjoner(sett)) {
            await nyDatabaseVedBehov()
            const r = await leggTil(rekke)
            const forventet: string[] = []
            for (const s of rekke) if (combinesWithAll(regler, forventet, s)) forventet.push(s)
            if (JSON.stringify(r.lagret) !== JSON.stringify(forventet)) avvik.push(`${rekke.join(' → ')}: lagret ${r.lagret.join(',')} forventet ${forventet.join(',')} (${r.svar.join(' | ')})`)
          }
        }
    expect(avvik).toEqual([])
  }, 900_000)
})

describe('paritet: egen-sperrene i appen (own.ts) mot databasen (personal.egen_sperre)', () => {
  it('samme svar og samme melding for hver endring kollegaen kan prøve, med flere statuser, vaktvalg og passerte datoer', async () => {
    const m = () => a.id(ALMA)
    const fortid = (() => {
      // En torsdag før i dag, etter at oppsettet med kombinasjonene ikke gjaldt (oppsettet gjelder fra i dag).
      let d = a.iDag
      do d = new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
      while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 4)
      return d
    })()
    type Grunn = { status: string; laast?: boolean; merknad?: string }[]
    const grunntilstander: Grunn[] = [
      [],
      [{ status: S.duty1 }],
      [{ status: S.duty2 }],
      [{ status: S.referent }],
      [{ status: S.meeting }],
      [{ status: S.meetingDuty }],
      [{ status: S.meetingDuty2 }],
      [{ status: S.teaching }],
      [{ status: S.teachingDuty }],
      [{ status: S.homeOffice }],
      [{ status: S.vacation }],
      [{ status: S.duty1 }, { status: S.meetingDuty }],
      [{ status: S.duty1 }, { status: S.meeting }],
      [{ status: S.duty2 }, { status: S.meetingDuty2 }],
      [{ status: S.duty2 }, { status: S.teachingDuty2 }, { status: S.meetingDuty }],
      [{ status: S.duty1 }, { status: S.teaching }],
      [{ status: S.referent }, { status: S.meeting }],
      [{ status: S.homeOffice }, { status: S.research }],
      [{ status: S.training }, { status: S.meetingDuty }],
      [{ status: S.homeOffice, laast: true }],
      [{ status: S.duty1 }, { status: S.meetingDuty, laast: true }],
      [{ status: S.meeting, merknad: 'Rom 1' }, { status: S.meeting, merknad: 'Rom 2' }],
    ]
    const avvik: string[] = []
    let antall = 0
    for (const dato of [tor, fortid]) {
      for (const grunn of dato === fortid ? grunntilstander.slice(0, 2).concat([[{ status: S.homeOffice }]]) : grunntilstander) {
        await a.p.somServer((tx) => tx.query('delete from personal.oppforinger where fagmiljo_id = $1 and dato = $2', [a.p.S, dato]))
        for (const x of grunn) {
          const r = await a.endre('adminB', [a.ny(ALMA, dato, x.status, { ...(x.laast ? { laast: true } : {}), ...(x.merknad ? { merknad: x.merknad } : {}) })])
          if (r !== 'lagret') throw new Error(`Grunntilstanden ${JSON.stringify(grunn)} på ${dato} kunne ikke bygges: ${r}`)
        }
        const before = await a.tilstand(dato, dato)
        const celle = await a.dagen(ALMA, dato)
        const navn = `[${grunn.map((x) => x.status + (x.laast ? '🔒' : '')).join(', ')}] ${dato === fortid ? '(fortid)' : ''}`
        const prov = async (hva: string, endringer: unknown[], after: PlannerState) => {
          antall++
          const app = ownChangeBlocker(before, after, m(), a.iDag)
          const r = await a.p.prov('vanligB', ENDRE, [a.p.S, JSON.stringify(endringer)])
          const db = 'feil' in r ? `${r.feil.code} ${r.feil.message}` : 'lagret'
          const dbSperre = db.startsWith('42501 ') ? db.slice(6) : null
          if (app !== dbSperre) avvik.push(`${navn} ${hva}: appen ${app === null ? 'tillater' : `«${app}»`}, databasen ${dbSperre === null ? `tillater (${db})` : `«${dbSperre}»`}`)
        }
        const med = (e: CalendarEntry[]): PlannerState => ({ ...before, entries: e })
        const nyRad = (statusId: string, ekstra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id: 'ny', personId: m(), date: dato, statusId, ruleVersion: before.rules.version, ...ekstra })
        for (const s of alle) await prov(`+ ${s}`, [a.ny(ALMA, dato, s)], med([...before.entries, nyRad(s)]))
        for (const o of celle) {
          const e = before.entries.find((x) => x.id === o.id)!
          const uten = before.entries.filter((x) => x.id !== o.id)
          await prov(`slett ${o.status}`, [endret(o, null)], med(uten))
          await prov(`merknad på ${o.status}`, [endret(o, o.status, { merknad: 'Ny merknad' })], med([...uten, { ...e, note: 'Ny merknad' }]))
          await prov(`klokkeslett på ${o.status}`, [endret(o, o.status, { tid: { start: 600, end: 660 }, ...(o.merknad ? { merknad: o.merknad } : {}) })], med([...uten, { ...e, time: { start: 600, end: 660 } }]))
          for (const s of alle) {
            if (s === o.status) continue
            // Appen: en ny status er en ny registrering (entryFromPlan), uten lås og fritak.
            await prov(`${o.status} → ${s}`, [endret(o, s, o.merknad ? { merknad: o.merknad } : {})], med([...uten, nyRad(s, e.note ? { note: e.note } : {})]))
          }
        }
      }
    }
    expect(avvik).toEqual([])
    expect(antall).toBeGreaterThan(1000)
  }, 900_000)
})
