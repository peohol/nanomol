/**
 * Uavhengig evaluering av et simulert forløp. Alt her regnes direkte fra
 * verdenen (medarbeidernes ansettelse, stilling, kvalifikasjoner og
 * vaktandel dag for dag) og den ferdige kalenderen, etter reglene i
 * docs/personal.md §6.1–6.4, uten å bruke fordelingsmotorens kode
 * (`allocation/`) eller regelmotoren (`rules.ts`). Målene kan derfor avsløre
 * feil i motoren, og de gjelder like godt for en alternativ fordeler.
 *
 * Forventet antall (§6.2, §6.4): hver dag fordeles vaktene som faktisk står
 * i kalenderen, på de ansatte, kvalifiserte medarbeiderne etter vekten
 * stillingsvekt × vaktandel × fritaksfaktor (for en lettere oppgave bare
 * fritaksfaktoren).
 */
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays, diffDays, weekdayIndex } from '@delt/personal/dates'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { fordelte, type Forlop } from './forlop'
import { erAnsatt, erArbeidsdag, kategoriPaa, kvalifisertPaa, vaktandelPaa, type Medarbeider, type Verden } from './verden'

export interface Fordeling {
  snitt: number
  p95: number
  maks: number
}

export interface Personmaal {
  id: string
  /** Plassen i medarbeiderlisten fordeleren fikk (0 = først). */
  posisjon: number
  kategori: string
  antall: number
  forventet: number
  /** antall − forventet over hele forløpet. */
  avvik: number
  /** Største |antall − forventet| over 365 dager, målt ved hvert månedsskifte etter det første året. */
  maks365: number
}

export interface Typemaal {
  statusId: string
  oppgave: boolean
  /** Plasser etter bemanningsbehovet i hele forløpet, og dekkede plasser. */
  plasser: number
  dekket: number
  personer: Personmaal[]
  /** |antall − forventet| over hele forløpet, per medarbeider. */
  avvik: Fordeling
  /** |antall − forventet| over 365 dager, per medarbeider og månedsskifte etter det første året. */
  avvik365: Fordeling
  /** Det samme i prosent av forventet antall (bare der forventet er minst 3). */
  relativt365: Fordeling
  /** Endring i gjennomsnittlig |avvik over 365 dager| per år (lineær trend over månedsskiftene). Over null: ubalansen vokser. */
  trend: number
  /** Gjennomsnittlig |avvik over 365 dager| ved hvert månedsskifte etter det første året. */
  serie: number[]
  /** Skjevhet i ukedager: gjennomsnittlig avstand (total variasjon, 0–1) mellom medarbeiderens ukedagsfordeling og typens samlede. */
  ukedag: number
}

export interface Tetthetsmaal {
  /** Antall vakter (eller oppgaver) i alt. */
  antall: number
  /** Andelen som kom dagen etter medarbeiderens forrige (kalenderdager). */
  dagenEtter: number
  /** Andelen som kom neste arbeidsdag etter forrige (også fredag–mandag). */
  nesteArbeidsdag: number
  /** Andelen som kom innen tre kalenderdager etter forrige. */
  innenTre: number
  /** Andelen arbeidsuker (per medarbeider med minst én) med to eller flere, og med tre eller flere. */
  ukerMedTo: number
  ukerMedTre: number
  /** Flest i én arbeidsuke for én medarbeider. */
  maksPerUke: number
}

export interface Evaluering {
  typer: Typemaal[]
  /**
   * Udekkede plasser som beviselig kunne vært dekket (uttømmende søk dag for
   * dag): vakter i alt, og lettere oppgaver uten å gi slipp på en vakt.
   * Hvilken av to vakter som står udekket når bare én kan dekkes, teller ikke.
   */
  unodigUdekket: { vakter: number; oppgaver: number }
  /** Vaktene samlet (ikke de lettere oppgavene). */
  tetthet: Tetthetsmaal
  /** De lettere oppgavene samlet, når fagmiljøet har dem. */
  oppgavetetthet: Tetthetsmaal | null
  /** Andelen dager med to ulike vakter der begge har samme stillingskategori. */
  sammeKategori: number
  /** Brudd på de absolutte kravene blant vaktene fordeleren satte (skal være tom). */
  brudd: string[]
  /** «Fyll hull»: endringer per hull som skulle dekkes (1 = færrest mulige). */
  endringerPerHull: number | null
  /** «Fyll hull» rett etter et godtatt forslag: endringer per kontroll (skal være 0). */
  ustabilitet: number | null
  /** Gjennomsnittlig og lengste tid per «Fordel på nytt», i millisekunder. */
  ms: { snitt: number; maks: number }
}

const fordeling = (verdier: number[]): Fordeling => {
  if (!verdier.length) return { snitt: 0, p95: 0, maks: 0 }
  const s = [...verdier].sort((a, b) => a - b)
  return { snitt: s.reduce((a, b) => a + b, 0) / s.length, p95: s[Math.min(s.length - 1, Math.floor(0.95 * s.length))]!, maks: s[s.length - 1]! }
}

/** Stigningstallet til en rett linje gjennom punktene (minste kvadrater), per enhet av x. */
function stigning(ys: number[], xs: number[]): number {
  const n = ys.length
  if (n < 3) return 0
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let a = 0
  let b = 0
  for (let i = 0; i < n; i++) {
    a += (xs[i]! - mx) * (ys[i]! - my)
    b += (xs[i]! - mx) ** 2
  }
  return b ? a / b : 0
}

interface Grunnlag {
  verden: Verden
  dager: IsoDate[]
  /** Registreringene per medarbeider og dag. */
  celle: Map<string, CalendarEntry[]>
  typer: string[]
  oppgaver: Set<string>
}

const nokkel = (personId: string, dato: IsoDate) => `${personId}|${dato}`

function grunnlag(verden: Verden, entries: CalendarEntry[], utelatt: ReadonlySet<string>): Grunnlag {
  const celle = new Map<string, CalendarEntry[]>()
  for (const e of entries) {
    const k = nokkel(e.personId, e.date)
    const liste = celle.get(k)
    if (liste) liste.push(e)
    else celle.set(k, [e])
  }
  // Uten flere statuser samme dag erstatter vakten et møte som godtar den (§6.3), og møtet står da ikke lenger i
  // kalenderen. Medarbeideren har det fortsatt: evalueringen regner det med, så hen ikke ser ledig ut for en vakt møtet
  // ikke godtar.
  for (const r of verden.registreringer) {
    const k = nokkel(r.personId, r.dato)
    const liste = celle.get(k)
    if (!liste || utelatt.has(k) || liste.some((e) => e.statusId === r.statusId)) continue
    liste.push({ id: `erstattet-${k}`, personId: r.personId, date: r.dato, statusId: r.statusId, ruleVersion: verden.regler.version })
  }
  const dager: IsoDate[] = []
  for (let d = verden.start; d <= verden.slutt; d = addDays(d, 1)) dager.push(d)
  const oppgaver = new Set(verden.regler.staffing.filter((r) => r.kind === 'task').map((r) => r.statusId))
  return { verden, dager, celle, typer: fordelte(verden), oppgaver }
}

/**
 * Statusene som alltid gir vaktfritak, etter tabellen i §6.2, skrevet ut her og ikke lest fra
 * oppsettet: Ferie og Opplæring, og fra B24 (21.12.2026) Forskning, Undervisning og Ønske om fri.
 * Undervisning bare som hovedstatusen (svaret «Nei»); svarene som godtar vakter, har egne ID-er
 * og gir aldri vaktfritak.
 */
export const ALLTID_FRITAK: ReadonlySet<string> = new Set([S.vacation, S.training, S.research, S.teaching, S.wishOff])

/** Gir dagens registreringer vaktfritak (§6.2): en status som alltid gir det, eller Borte med innvilget administrativt fritak? */
export const girFritak = (dagens: readonly CalendarEntry[]): boolean =>
  dagens.some((e) => ALLTID_FRITAK.has(e.statusId) || (e.statusId === S.away && e.exempt === true))

/** Vaktfritak dagen (§6.2). */
function harFritak(g: Grunnlag, m: Medarbeider, dato: IsoDate): boolean {
  return girFritak(g.celle.get(nokkel(m.id, dato)) ?? [])
}

/** Vekten i fordelingen av dagens vakter (§6.2), eller dagens oppgave (§6.4). */
function vekt(g: Grunnlag, m: Medarbeider, statusId: string, dato: IsoDate): number {
  if (!erArbeidsdag(dato) || !erAnsatt(m, dato) || !kvalifisertPaa(m, statusId, dato) || harFritak(g, m, dato)) return 0
  if (g.oppgaver.has(statusId)) return 1
  const vekter = g.verden.regler.staffing.find((r) => r.statusId === statusId)?.categoryWeights
  return (vekter?.[kategoriPaa(m, dato)] ?? 1) * vaktandelPaa(m, dato)
}

/** Bemanningsbehovet dagen: antall per ukedag, ikke på helligdager. */
export function behov(verden: Verden, statusId: string, dato: IsoDate): number {
  const r = verden.regler.staffing.find((x) => x.statusId === statusId)
  if (!r || (!r.onHolidays && !erArbeidsdag(dato) && weekdayIndex(dato) < 5)) return 0
  return r.perWeekday[weekdayIndex(dato)] ?? 0
}

/** Godtar statusen at fordelingen legger vakten over den (§6.3)? Aldri for en lettere oppgave. */
function godtar(g: Grunnlag, annen: string, statusId: string): boolean {
  return !g.oppgaver.has(statusId) && (g.verden.regler.statuses.find((s) => s.id === annen)?.acceptsDuties?.includes(statusId) ?? false)
}

/** Er medarbeideren ledig for vakten når vaktene og oppgavene tenkes bort (alle andre statuser må godta den)? */
function ledigFor(g: Grunnlag, m: Medarbeider, statusId: string, dato: IsoDate): boolean {
  if (!erAnsatt(m, dato) || !kvalifisertPaa(m, statusId, dato)) return false
  if (!g.oppgaver.has(statusId) && vaktandelPaa(m, dato) <= 0) return false
  return (g.celle.get(nokkel(m.id, dato)) ?? []).every((e) => g.typer.includes(e.statusId) || godtar(g, e.statusId, statusId))
}

/**
 * Høyest mulig dekning en dag, ved uttømmende søk: først flest mulig vakter,
 * så flest mulig oppgaver uten å gi slipp på en vakt (§6.4). Gir antall
 * dekkede per type.
 */
function besteDekning(g: Grunnlag, dato: IsoDate): { vakter: number; oppgaver: number } {
  const plasser: string[] = []
  for (const t of g.typer) for (let k = 0; k < behov(g.verden, t, dato); k++) plasser.push(t)
  const kandidater = plasser.map((t) => g.verden.medarbeidere.filter((m) => ledigFor(g, m, t, dato)).map((m) => m.id))
  let best = { vakter: -1, oppgaver: -1 }
  const valg: (string | null)[] = []
  const brukt = new Set<string>()
  const besok = (k: number) => {
    if (k === plasser.length) {
      const vakter = valg.filter((p, i) => p && !g.oppgaver.has(plasser[i]!)).length
      const oppgaver = valg.filter((p, i) => p && g.oppgaver.has(plasser[i]!)).length
      if (vakter > best.vakter || (vakter === best.vakter && oppgaver > best.oppgaver)) best = { vakter, oppgaver }
      return
    }
    for (const p of kandidater[k]!) {
      if (brukt.has(p)) continue
      brukt.add(p)
      valg.push(p)
      besok(k + 1)
      valg.pop()
      brukt.delete(p)
    }
    valg.push(null)
    besok(k + 1)
    valg.pop()
  }
  besok(0)
  return best
}

function tetthet(g: Grunnlag, entries: CalendarEntry[], typer: Set<string>): Tetthetsmaal {
  const per = new Map<string, IsoDate[]>()
  for (const e of entries) {
    if (!typer.has(e.statusId) || e.date < g.verden.start || e.date > g.verden.slutt) continue
    const liste = per.get(e.personId)
    if (liste) liste.push(e.date)
    else per.set(e.personId, [e.date])
  }
  let antall = 0
  let dagenEtter = 0
  let neste = 0
  let innenTre = 0
  let uker = 0
  let to = 0
  let tre = 0
  let maks = 0
  const nesteArbeidsdag = (d: IsoDate) => {
    let x = addDays(d, 1)
    while (!erArbeidsdag(x)) x = addDays(x, 1)
    return x
  }
  for (const datoer of per.values()) {
    datoer.sort()
    antall += datoer.length
    const perUke = new Map<string, number>()
    datoer.forEach((d, i) => {
      const uke = addDays(d, -weekdayIndex(d))
      perUke.set(uke, (perUke.get(uke) ?? 0) + 1)
      if (!i) return
      const forrige = datoer[i - 1]!
      const gap = diffDays(forrige, d)
      if (gap === 1) dagenEtter += 1
      if (gap <= 3) innenTre += 1
      if (nesteArbeidsdag(forrige) === d) neste += 1
    })
    for (const n of perUke.values()) {
      uker += 1
      if (n >= 2) to += 1
      if (n >= 3) tre += 1
      maks = Math.max(maks, n)
    }
  }
  const andel = (n: number, av: number) => (av ? n / av : 0)
  return { antall, dagenEtter: andel(dagenEtter, antall), nesteArbeidsdag: andel(neste, antall), innenTre: andel(innenTre, antall), ukerMedTo: andel(to, uker), ukerMedTre: andel(tre, uker), maksPerUke: maks }
}

export function evaluer(forlop: Forlop, rekkefolge?: readonly string[]): Evaluering {
  const { verden, entries } = forlop
  const g = grunnlag(verden, entries, forlop.utelatt)
  const folk = verden.medarbeidere
  const posisjon = new Map((rekkefolge ?? folk.map((m) => m.id)).map((id, i) => [id, i]))
  const nDager = g.dager.length
  const perDag = new Map<IsoDate, CalendarEntry[]>()
  for (const e of entries) {
    if (!g.typer.includes(e.statusId)) continue
    const liste = perDag.get(e.date)
    if (liste) liste.push(e)
    else perDag.set(e.date, [e])
  }

  // Månedsskiftene etter det første året: der måles avviket over de siste 365 dagene.
  const malepunkter: number[] = []
  g.dager.forEach((d, k) => {
    if (k >= 365 && d.endsWith('-01')) malepunkter.push(k - 1)
  })

  // Dager med en udekket plass: kunne flere vært dekket?
  const unodigUdekket = { vakter: 0, oppgaver: 0 }
  for (const dato of g.dager) {
    const satt = perDag.get(dato) ?? []
    const dekket = (oppgave: boolean) => g.typer.filter((t) => g.oppgaver.has(t) === oppgave).reduce((n, t) => n + Math.min(behov(verden, t, dato), satt.filter((e) => e.statusId === t).length), 0)
    const trengs = g.typer.reduce((n, t) => n + behov(verden, t, dato), 0)
    if (dekket(false) + dekket(true) >= trengs) continue
    const beste = besteDekning(g, dato)
    unodigUdekket.vakter += Math.max(0, beste.vakter - dekket(false))
    if (beste.vakter <= dekket(false)) unodigUdekket.oppgaver += Math.max(0, beste.oppgaver - dekket(true))
  }

  const typer: Typemaal[] = g.typer.map((statusId) => {
    const oppgave = g.oppgaver.has(statusId)
    // Løpende summer per medarbeider: antall og forventet til og med hver dag.
    const antall = folk.map(() => new Float64Array(nDager + 1))
    const forventet = folk.map(() => new Float64Array(nDager + 1))
    const ukedager = folk.map(() => [0, 0, 0, 0, 0, 0, 0])
    let plasser = 0
    let dekket = 0
    g.dager.forEach((dato, k) => {
      const satt = (perDag.get(dato) ?? []).filter((e) => e.statusId === statusId)
      const trengs = behov(verden, statusId, dato)
      plasser += trengs
      dekket += Math.min(trengs, satt.length)
      const vekter = satt.length ? folk.map((m) => vekt(g, m, statusId, dato)) : null
      const sum = vekter ? vekter.reduce((a, b) => a + b, 0) : 0
      folk.forEach((m, i) => {
        const n = satt.filter((e) => e.personId === m.id).length
        if (n) ukedager[i]![weekdayIndex(dato)]! += n
        antall[i]![k + 1] = antall[i]![k]! + n
        forventet[i]![k + 1] = forventet[i]![k]! + (vekter && sum > 0 ? (satt.length * vekter[i]!) / sum : 0)
      })
    })
    const samlet = [0, 0, 0, 0, 0, 0, 0]
    for (const u of ukedager) u.forEach((n, wd) => (samlet[wd]! += n))
    const totalt = samlet.reduce((a, b) => a + b, 0)
    const skjevheter: number[] = []
    const alle365: number[] = []
    const relative: number[] = []
    const serie = malepunkter.map(() => 0)
    const medIPunkt = malepunkter.map(() => 0)
    const personer: Personmaal[] = folk.map((m, i) => {
      const a = antall[i]![nDager]!
      const f = forventet[i]![nDager]!
      let maks365 = 0
      malepunkter.forEach((k, j) => {
        const fa = antall[i]![k + 1]! - antall[i]![k + 1 - 365]!
        const ff = forventet[i]![k + 1]! - forventet[i]![k + 1 - 365]!
        if (!fa && ff < 1e-9) return
        const d = Math.abs(fa - ff)
        alle365.push(d)
        if (ff >= 3) relative.push((100 * d) / ff)
        serie[j]! += d
        medIPunkt[j]! += 1
        maks365 = Math.max(maks365, d)
      })
      if (a >= 15 && totalt) skjevheter.push(ukedager[i]!.reduce((s, n, wd) => s + Math.abs(n / a - samlet[wd]! / totalt), 0) / 2)
      return { id: m.id, posisjon: posisjon.get(m.id) ?? i, kategori: kategoriPaa(m, verden.slutt), antall: a, forventet: f, avvik: a - f, maks365 }
    })
    const snittserie = serie.map((s, j) => (medIPunkt[j] ? s / medIPunkt[j]! : 0))
    return {
      statusId,
      oppgave,
      plasser,
      dekket,
      personer,
      avvik: fordeling(personer.filter((p) => p.antall || p.forventet > 1e-9).map((p) => Math.abs(p.avvik))),
      avvik365: fordeling(alle365),
      relativt365: fordeling(relative),
      trend: stigning(snittserie, malepunkter.map((k) => k / 365)),
      serie: snittserie,
      ukedag: skjevheter.length ? skjevheter.reduce((a, b) => a + b, 0) / skjevheter.length : 0,
    }
  })

  // Samme stillingskategori på to ulike vakter samme dag.
  const vakttyper = new Set(g.typer.filter((t) => !g.oppgaver.has(t)))
  let toVakter = 0
  let sammeKategori = 0
  const brudd: string[] = []
  const medarbeider = new Map(folk.map((m) => [m.id, m]))
  for (const [dato, liste] of perDag) {
    if (dato < verden.start || dato > verden.slutt) continue
    const vakter = liste.filter((e) => vakttyper.has(e.statusId))
    if (vakter.length === 2 && vakter[0]!.statusId !== vakter[1]!.statusId) {
      toVakter += 1
      if (kategoriPaa(medarbeider.get(vakter[0]!.personId)!, dato) === kategoriPaa(medarbeider.get(vakter[1]!.personId)!, dato)) sammeKategori += 1
    }
    // De absolutte kravene (§6.1 punkt 1), for vaktene fordeleren selv satte.
    const sier = (e: CalendarEntry, hva: string) => brudd.push(`${dato} ${e.statusId} ${e.personId}: ${hva}`)
    for (const t of g.typer) if (liste.filter((e) => e.statusId === t).length > behov(verden, t, dato)) brudd.push(`${dato} ${t}: flere enn bemanningsbehovet`)
    for (const e of liste) {
      if (forlop.manuelle.has(e.id)) continue
      const m = medarbeider.get(e.personId)!
      if (!erArbeidsdag(dato)) sier(e, 'ikke arbeidsdag')
      if (!erAnsatt(m, dato)) sier(e, 'ikke ansatt')
      if (!kvalifisertPaa(m, e.statusId, dato)) sier(e, 'ikke kvalifisert')
      if (!g.oppgaver.has(e.statusId) && vaktandelPaa(m, dato) <= 0) sier(e, 'vaktandel 0 %')
      const andre = (g.celle.get(nokkel(e.personId, dato)) ?? []).filter((x) => x.id !== e.id)
      for (const x of andre) {
        if (g.typer.includes(x.statusId)) sier(e, `har også ${x.statusId}`)
        else if (!godtar(g, x.statusId, e.statusId)) sier(e, `opptatt med ${x.statusId}`)
      }
    }
  }

  const nye = forlop.kjoringer.filter((k) => k.modus === 'new')
  const hull = forlop.kjoringer.filter((k) => k.modus === 'repair' && k.hull > 0)
  const sumHull = hull.reduce((n, k) => n + k.hull, 0)
  return {
    typer,
    unodigUdekket,
    tetthet: tetthet(g, entries, vakttyper),
    oppgavetetthet: g.oppgaver.size ? tetthet(g, entries, g.oppgaver) : null,
    sammeKategori: toVakter ? sammeKategori / toVakter : 0,
    brudd,
    endringerPerHull: sumHull ? hull.reduce((n, k) => n + k.endringer, 0) / sumHull : null,
    ustabilitet: forlop.ustabilt.kontroller ? forlop.ustabilt.endringer / forlop.ustabilt.kontroller : null,
    ms: { snitt: nye.length ? nye.reduce((n, k) => n + k.ms, 0) / nye.length : 0, maks: nye.reduce((n, k) => Math.max(n, k.ms), 0) },
  }
}
