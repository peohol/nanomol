/**
 * Kjøring av scenariene over flere frø, sammendrag av målene og
 * sammenligning mellom to kjøringer (for eksempel `main` mot en gren, eller
 * dagens motor mot et alternativ).
 */
import { evaluer, type Evaluering, type Fordeling } from './fasit'
import { simuler, type Fordeler } from './forlop'
import { lagVerden, type Scenario } from './scenarier'
import { tilfeldig } from './tilfeldig'

export interface Enkeltkjoring {
  fro: number
  evaluering: Evaluering
}

export interface Scenarioresultat {
  scenario: string
  fordeler: string
  kjoringer: Enkeltkjoring[]
}

export function kjorScenario(s: Scenario, fordelernavn: string, fordeler: Fordeler, fro: readonly number[], meld?: (tekst: string) => void): Scenarioresultat {
  const kjoringer = fro.map((f): Enkeltkjoring => {
    const rng = tilfeldig(f)
    const verden = lagVerden(s, rng)
    const t0 = performance.now()
    const forlop = simuler(verden, fordeler, s.plan, rng.gren('forlop'), { kontrollerStabilitet: true })
    const evaluering = evaluer(forlop)
    meld?.(`  ${s.id} frø ${f}: ${Math.round((performance.now() - t0) / 100) / 10} s`)
    return { fro: f, evaluering }
  })
  return { scenario: s.id, fordeler: fordelernavn, kjoringer }
}

// ---------------------------------------------------------------------------
// Sammendrag
// ---------------------------------------------------------------------------

/** Ett nøkkeltall over frøene: gjennomsnittet og det dårligste (høyeste). */
export interface Tall {
  snitt: number
  verst: number
}

const tall = (verdier: number[]): Tall => ({ snitt: verdier.length ? verdier.reduce((a, b) => a + b, 0) / verdier.length : 0, verst: verdier.length ? Math.max(...verdier) : 0 })

export interface Typesammendrag {
  statusId: string
  /** Udekkede plasser i prosent av behovet. */
  udekket: Tall
  /** |antall − forventet| over 365 dager: gjennomsnitt, 95-prosentil og høyeste, i antall vakter. */
  avvikSnitt: Tall
  avvikP95: Tall
  avvikMaks: Tall
  /** 95-prosentilen i prosent av forventet antall. */
  relativtP95: Tall
  /** Endring i gjennomsnittlig avvik per år. */
  trend: Tall
  ukedag: Tall
}

export interface Sammendrag {
  scenario: string
  fordeler: string
  fro: number
  typer: Typesammendrag[]
  /** Udekkede vakter og oppgaver som kunne vært dekket (antall; skal være 0 for vaktene). */
  unodigVakter: Tall
  unodigOppgaver: Tall
  /** Andelen vakter dagen etter forrige og neste arbeidsdag etter forrige (også fredag–mandag), andelen arbeidsuker med to eller flere vakter, og flest i én uke. */
  dagenEtter: Tall
  nesteArbeidsdag: Tall
  ukerMedTo: Tall
  maksPerUke: Tall
  sammeKategori: Tall
  /** Brudd på absolutte krav (skal være 0). */
  brudd: Tall
  endringerPerHull: Tall
  /** Endringer når «Fyll hull» kjøres rett etter et godtatt forslag (skal være 0). */
  ustabilitet: Tall
  msSnitt: Tall
  msMaks: Tall
}

export function sammendrag(r: Scenarioresultat): Sammendrag {
  const e = r.kjoringer.map((k) => k.evaluering)
  const typer = (e[0]?.typer ?? []).map((t0, i): Typesammendrag => {
    const av = <K extends 'avvik365' | 'relativt365'>(felt: K, del: keyof Fordeling) => tall(e.map((x) => x.typer[i]![felt][del]))
    return {
      statusId: t0.statusId,
      udekket: tall(e.map((x) => (x.typer[i]!.plasser ? (100 * (x.typer[i]!.plasser - x.typer[i]!.dekket)) / x.typer[i]!.plasser : 0))),
      avvikSnitt: av('avvik365', 'snitt'),
      avvikP95: av('avvik365', 'p95'),
      avvikMaks: av('avvik365', 'maks'),
      relativtP95: av('relativt365', 'p95'),
      trend: tall(e.map((x) => x.typer[i]!.trend)),
      ukedag: tall(e.map((x) => x.typer[i]!.ukedag)),
    }
  })
  return {
    scenario: r.scenario,
    fordeler: r.fordeler,
    fro: r.kjoringer.length,
    typer,
    unodigVakter: tall(e.map((x) => x.unodigUdekket.vakter)),
    unodigOppgaver: tall(e.map((x) => x.unodigUdekket.oppgaver)),
    dagenEtter: tall(e.map((x) => 100 * x.tetthet.dagenEtter)),
    nesteArbeidsdag: tall(e.map((x) => 100 * x.tetthet.nesteArbeidsdag)),
    ukerMedTo: tall(e.map((x) => 100 * x.tetthet.ukerMedTo)),
    maksPerUke: tall(e.map((x) => x.tetthet.maksPerUke)),
    sammeKategori: tall(e.map((x) => 100 * x.sammeKategori)),
    brudd: tall(e.map((x) => x.brudd.length)),
    endringerPerHull: tall(e.flatMap((x) => (x.endringerPerHull === null ? [] : [x.endringerPerHull]))),
    ustabilitet: tall(e.flatMap((x) => (x.ustabilitet === null ? [] : [x.ustabilitet]))),
    msSnitt: tall(e.map((x) => x.ms.snitt)),
    msMaks: tall(e.map((x) => x.ms.maks)),
  }
}

const f = (x: number, d = 2) => x.toFixed(d).replace('.', ',')
const par = (t: Tall, d = 2) => `${f(t.snitt, d)} (${f(t.verst, d)})`

/** Sammendraget som tekst (Markdown-tabell). Tallene er gjennomsnitt over frøene, med det dårligste frøet i parentes. */
export function somTekst(liste: readonly Sammendrag[]): string {
  const linjer: string[] = []
  linjer.push('| Scenario | Fordeler | Type | Udekket % | Avvik snitt | Avvik p95 | Avvik maks | p95 i % | Trend/år | Ukedag |')
  linjer.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const s of liste)
    for (const t of s.typer)
      linjer.push(
        `| ${s.scenario} | ${s.fordeler} | ${t.statusId} | ${par(t.udekket)} | ${par(t.avvikSnitt)} | ${par(t.avvikP95)} | ${par(t.avvikMaks)} | ${par(t.relativtP95, 0)} | ${par(t.trend)} | ${par(t.ukedag)} |`,
      )
  linjer.push('')
  linjer.push('| Scenario | Fordeler | Frø | Unødig udekket vakt | Unødig udekket oppgave | Dagen etter % | Neste arbeidsdag % | Uker med ≥2 vakter % | Flest per uke | Samme kategori % | Brudd | Endringer per hull | Ustabilitet | ms snitt | ms maks |')
  linjer.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const s of liste)
    linjer.push(
      `| ${s.scenario} | ${s.fordeler} | ${s.fro} | ${par(s.unodigVakter, 1)} | ${par(s.unodigOppgaver, 1)} | ${par(s.dagenEtter, 1)} | ${par(s.nesteArbeidsdag, 1)} | ${par(s.ukerMedTo, 1)} | ${par(s.maksPerUke, 1)} | ${par(s.sammeKategori, 1)} | ${par(s.brudd, 0)} | ${par(s.endringerPerHull)} | ${par(s.ustabilitet)} | ${par(s.msSnitt, 0)} | ${par(s.msMaks, 0)} |`,
    )
  return linjer.join('\n')
}

/**
 * Sammenligning av to kjøringer (samme scenarier og frø): endringen i
 * nøkkeltallene fra `for_` til `etter`. Bare det som har endret seg merkbart,
 * tas med.
 */
export function sammenlign(for_: readonly Sammendrag[], etter: readonly Sammendrag[]): string {
  const linjer: string[] = ['| Scenario | Type | Mål | Før | Etter | Endring |', '| --- | --- | --- | --- | --- | --- |']
  const rad = (scenario: string, type: string, navn: string, a: number, b: number, d = 2) => {
    if (Math.abs(a - b) < 0.5 * 10 ** -d) return
    linjer.push(`| ${scenario} | ${type} | ${navn} | ${f(a, d)} | ${f(b, d)} | ${b > a ? '+' : ''}${f(b - a, d)} |`)
  }
  for (const b of etter) {
    const a = for_.find((x) => x.scenario === b.scenario)
    if (!a) continue
    b.typer.forEach((tb, i) => {
      const ta = a.typer[i]
      if (!ta) return
      rad(b.scenario, tb.statusId, 'Udekket %', ta.udekket.snitt, tb.udekket.snitt)
      rad(b.scenario, tb.statusId, 'Avvik snitt', ta.avvikSnitt.snitt, tb.avvikSnitt.snitt)
      rad(b.scenario, tb.statusId, 'Avvik p95', ta.avvikP95.snitt, tb.avvikP95.snitt)
      rad(b.scenario, tb.statusId, 'Avvik maks (verste frø)', ta.avvikMaks.verst, tb.avvikMaks.verst)
      rad(b.scenario, tb.statusId, 'Trend/år', ta.trend.snitt, tb.trend.snitt)
      rad(b.scenario, tb.statusId, 'Ukedag', ta.ukedag.snitt, tb.ukedag.snitt)
    })
    rad(b.scenario, '', 'Unødig udekket vakt', a.unodigVakter.snitt, b.unodigVakter.snitt, 1)
    rad(b.scenario, '', 'Unødig udekket oppgave', a.unodigOppgaver.snitt, b.unodigOppgaver.snitt, 1)
    rad(b.scenario, '', 'Dagen etter %', a.dagenEtter.snitt, b.dagenEtter.snitt, 1)
    rad(b.scenario, '', 'Neste arbeidsdag %', a.nesteArbeidsdag.snitt, b.nesteArbeidsdag.snitt, 1)
    rad(b.scenario, '', 'Uker med ≥2 vakter %', a.ukerMedTo.snitt, b.ukerMedTo.snitt, 1)
    rad(b.scenario, '', 'Samme kategori %', a.sammeKategori.snitt, b.sammeKategori.snitt, 1)
    rad(b.scenario, '', 'Brudd', a.brudd.snitt, b.brudd.snitt, 0)
    rad(b.scenario, '', 'Endringer per hull', a.endringerPerHull.snitt, b.endringerPerHull.snitt)
    rad(b.scenario, '', 'Ustabilitet', a.ustabilitet.snitt, b.ustabilitet.snitt)
  }
  return linjer.length > 2 ? linjer.join('\n') : 'Ingen merkbare forskjeller.'
}
