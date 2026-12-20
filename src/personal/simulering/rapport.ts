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

/** Ett nøkkeltall over frøene: gjennomsnittet, det dårligste (høyeste) frøet og summen. */
export interface Tall {
  snitt: number
  verst: number
  sum: number
}

const tall = (verdier: number[]): Tall => {
  const sum = verdier.reduce((a, b) => a + b, 0)
  return { snitt: verdier.length ? sum / verdier.length : 0, verst: verdier.length ? Math.max(...verdier) : 0, sum }
}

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
/** Et tall uten avrunding som kan skjule det: hele tall som de er, ellers inntil fire desimaler. */
const noyaktig = (x: number) => String(Number(x.toFixed(4))).replace('.', ',')
/** Målene som skal være null: summen over frøene og det dårligste frøet, så ett enkelt tilfelle i ett frø synes. */
const iAlt = (t: Tall) => `${noyaktig(t.sum)} (${noyaktig(t.verst)})`
const fortegn = (x: number, tekst: string) => `${x > 0 ? '+' : ''}${tekst}`

/**
 * Sammendraget som tekst (Markdown-tabell). Tallene er gjennomsnitt over
 * frøene, med det dårligste frøet i parentes. Brudd er summen over frøene,
 * fordi et gjennomsnitt avrundet til hele tall skjuler ett brudd i ett frø.
 */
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
  linjer.push('| Scenario | Fordeler | Frø | Unødig udekket vakt | Unødig udekket oppgave | Dagen etter % | Neste arbeidsdag % | Uker med ≥2 vakter % | Flest per uke | Samme kategori % | Brudd i alt | Endringer per hull | Ustabilitet | ms snitt | ms maks |')
  linjer.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const s of liste)
    linjer.push(
      `| ${s.scenario} | ${s.fordeler} | ${s.fro} | ${par(s.unodigVakter, 1)} | ${par(s.unodigOppgaver, 1)} | ${par(s.dagenEtter, 1)} | ${par(s.nesteArbeidsdag, 1)} | ${par(s.ukerMedTo, 1)} | ${par(s.maksPerUke, 1)} | ${par(s.sammeKategori, 1)} | ${iAlt(s.brudd)} | ${par(s.endringerPerHull)} | ${par(s.ustabilitet)} | ${par(s.msSnitt, 0)} | ${par(s.msMaks, 0)} |`,
    )
  return linjer.join('\n')
}

/** Det som skal sammenlignes: samme scenario og samme fordeler før og etter. */
interface Par {
  for_: Sammendrag
  etter: Sammendrag
}

/**
 * Kobler før og etter på scenario og fordeler. Har et scenario nøyaktig én
 * kjøring på hver side med ulik fordeler (dagens motor mot et alternativ),
 * sammenlignes de to. Alt annet uten motstykke meldes, så det ikke ser ut
 * som om det er sammenlignet.
 */
function koble(for_: readonly Sammendrag[], etter: readonly Sammendrag[]): { par: Par[]; alene: string[] } {
  const navn = (s: Sammendrag) => `${s.scenario} (${s.fordeler})`
  const ledige = new Set(for_)
  const par: Par[] = []
  const uten: Sammendrag[] = []
  for (const b of etter) {
    const a = [...ledige].find((x) => x.scenario === b.scenario && x.fordeler === b.fordeler)
    if (a) {
      ledige.delete(a)
      par.push({ for_: a, etter: b })
    } else uten.push(b)
  }
  const alene: string[] = []
  for (const b of uten) {
    const kandidater = [...ledige].filter((x) => x.scenario === b.scenario)
    if (kandidater.length === 1 && uten.filter((x) => x.scenario === b.scenario).length === 1) {
      ledige.delete(kandidater[0]!)
      par.push({ for_: kandidater[0]!, etter: b })
    } else alene.push(`${navn(b)} finnes bare etter`)
  }
  for (const a of ledige) alene.push(`${navn(a)} finnes bare før`)
  return { par, alene }
}

/**
 * Sammenligning av to kjøringer (samme scenarier, fordelere og frø):
 * endringen i nøkkeltallene fra `for_` til `etter`. Av de vanlige målene tas
 * bare det som har endret seg merkbart, med. Målene som skal være null
 * (brudd, unødig udekket og ustabilitet), vises ved enhver endring, som
 * summen over frøene med det dårligste frøet i parentes.
 */
export function sammenlign(for_: readonly Sammendrag[], etter: readonly Sammendrag[]): string {
  const rader: string[] = []
  const merknader: string[] = []
  const { par, alene } = koble(for_, etter)
  for (const { for_: a, etter: b } of par) {
    const fordeler = a.fordeler === b.fordeler ? b.fordeler : `${a.fordeler} → ${b.fordeler}`
    const linje = (type: string, navn: string, celler: string) => rader.push(`| ${b.scenario} | ${fordeler} | ${type} | ${navn} | ${celler} |`)
    const rad = (type: string, navn: string, x: number, y: number, d = 2) => {
      if (Math.abs(x - y) < 0.5 * 10 ** -d) return
      linje(type, navn, `${f(x, d)} | ${f(y, d)} | ${fortegn(y - x, f(y - x, d))}`)
    }
    const skalVaereNull = (navn: string, x: Tall, y: Tall) => {
      if (x.sum === y.sum && x.verst === y.verst) return
      linje('', `${navn}, i alt (verste frø)`, `${iAlt(x)} | ${iAlt(y)} | ${fortegn(y.sum - x.sum, noyaktig(y.sum - x.sum))}`)
    }
    if (a.fro !== b.fro) merknader.push(`${b.scenario} (${fordeler}): ulikt antall frø, ${a.fro} før og ${b.fro} etter. Summene kan ikke sammenlignes direkte.`)
    for (const tb of b.typer) {
      const ta = a.typer.find((t) => t.statusId === tb.statusId)
      if (!ta) {
        merknader.push(`${b.scenario} (${fordeler}): ${tb.statusId} finnes bare etter.`)
        continue
      }
      rad(tb.statusId, 'Udekket %', ta.udekket.snitt, tb.udekket.snitt)
      rad(tb.statusId, 'Avvik snitt', ta.avvikSnitt.snitt, tb.avvikSnitt.snitt)
      rad(tb.statusId, 'Avvik p95', ta.avvikP95.snitt, tb.avvikP95.snitt)
      rad(tb.statusId, 'Avvik maks (verste frø)', ta.avvikMaks.verst, tb.avvikMaks.verst)
      rad(tb.statusId, 'Trend/år', ta.trend.snitt, tb.trend.snitt)
      rad(tb.statusId, 'Ukedag', ta.ukedag.snitt, tb.ukedag.snitt)
    }
    skalVaereNull('Unødig udekket vakt', a.unodigVakter, b.unodigVakter)
    skalVaereNull('Unødig udekket oppgave', a.unodigOppgaver, b.unodigOppgaver)
    rad('', 'Dagen etter %', a.dagenEtter.snitt, b.dagenEtter.snitt, 1)
    rad('', 'Neste arbeidsdag %', a.nesteArbeidsdag.snitt, b.nesteArbeidsdag.snitt, 1)
    rad('', 'Uker med ≥2 vakter %', a.ukerMedTo.snitt, b.ukerMedTo.snitt, 1)
    rad('', 'Samme kategori %', a.sammeKategori.snitt, b.sammeKategori.snitt, 1)
    skalVaereNull('Brudd', a.brudd, b.brudd)
    rad('', 'Endringer per hull', a.endringerPerHull.snitt, b.endringerPerHull.snitt)
    skalVaereNull('Ustabilitet', a.ustabilitet, b.ustabilitet)
  }
  merknader.push(...alene.map((x) => `Ikke sammenlignet: ${x}.`))
  const tabell = rader.length ? ['| Scenario | Fordeler | Type | Mål | Før | Etter | Endring |', '| --- | --- | --- | --- | --- | --- | --- |', ...rader].join('\n') : par.length ? 'Ingen merkbare forskjeller.' : 'Ingenting å sammenligne.'
  return [tabell, ...merknader].join('\n\n')
}
