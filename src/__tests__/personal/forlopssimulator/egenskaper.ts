/**
 * Forløpssimulatoren: egenskapene (invariantene) som kontrolleres etter hvert steg.
 *
 * Hver egenskap leser øyeblikksbildet fra tabellene (`bilde.ts`) og reglene i
 * `fasit.ts`, som er skrevet etter dokumentene og ikke kaller domenekoden
 * eller databasens egne kontrollfunksjoner. En egenskap gir en liste med
 * brudd (tom når den holder).
 *
 * Legge til en egenskap: skriv en funksjon `(for, etter, steg) => string[]`,
 * før den opp i `TILSTAND` (bare bildet etter) eller `OVERGANG` (før og
 * etter), og gi den en ID og en henvisning til regelen.
 */
import type { Bilde, Loggrad, Rad } from './bilde'
import { BEMANNET, FLERE_GANGER, celle, erMed, familie, kanStaSammen, perCelle, pluss } from './fasit'
import type { Hendelse, Utfall } from './typer'

export interface Steginfo {
  hendelse: Hendelse
  utfall: Utfall
  /** Aktørens medarbeider-ID (når aktøren er medarbeider). */
  aktor: string | null
  /** Radene endringsloggen fikk i steget. */
  logg: Loggrad[]
  /** Navnet for en ID, til meldingene. */
  navn: (id: string) => string
  /** Første dag oppsettet med flere statuser gjelder (dagen verdenen ble bygd). */
  flereFra: string
}

type Tilstandsegenskap = (b: Bilde, s: Steginfo) => string[]
type Overgangsegenskap = (for_: Bilde, etter: Bilde, s: Steginfo) => string[]

const hvor = (s: Steginfo, r: Pick<Rad, 'm' | 'dato'>) => `${s.navn(r.m)} ${r.dato}`

// --- E01–E03: kombinasjonene (docs/personal.md §6.5, personal-database.md «Invariantene i databasen») ---

/** Alle statusene samme dag hos en medarbeider kan kombineres parvis; en status som ikke kan gjentas, står én gang. */
const kombinasjoner: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  for (const rader of perCelle(b.oppforinger).values()) {
    if (rader.length < 2) continue
    // Før oppsettet med flere statuser gjaldt: én status per dag (§7.2).
    if (rader[0]!.dato < s.flereFra) {
      brudd.push(`${hvor(s, rader[0]!)}: ${rader.length} statuser på en dag før flere statuser gjaldt (${rader.map((r) => r.status).join(', ')})`)
      continue
    }
    for (let i = 0; i < rader.length; i++)
      for (let j = i + 1; j < rader.length; j++) {
        const [a, c] = [rader[i]!, rader[j]!]
        const sammeFamilie = familie(a.status) === familie(c.status)
        const ok = sammeFamilie ? FLERE_GANGER.has(familie(a.status)) : kanStaSammen(a.status, c.status)
        if (!ok) brudd.push(`${hvor(s, a)}: ${a.status} og ${c.status} står samme dag`)
      }
  }
  return brudd
}

/** Høyst én bemannet status (vakt, Referent) per medarbeider og dag, og hver vakt og referenten høyst én gang per dag i fagmiljøet. */
const bemannet: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  for (const rader of perCelle(b.oppforinger).values()) {
    const vakter = rader.filter((r) => BEMANNET.has(r.status))
    if (vakter.length > 1) brudd.push(`${hvor(s, vakter[0]!)}: flere bemannede statuser (${vakter.map((r) => r.status).join(', ')})`)
  }
  const perDag = new Map<string, Rad[]>()
  for (const r of b.oppforinger) if (BEMANNET.has(r.status)) perDag.set(`${r.dato}|${r.status}`, [...(perDag.get(`${r.dato}|${r.status}`) ?? []), r])
  for (const [k, rader] of perDag) if (rader.length > 1) brudd.push(`${k}: ${rader.length} medarbeidere har den samme oppgaven (${rader.map((r) => s.navn(r.m)).join(', ')})`)
  // Det samme i kladden slik den vil bli publisert: én kladdcelle per medarbeider og dag.
  const kladd = new Set<string>()
  for (const c of b.kladdceller) {
    if (kladd.has(celle(c.m, c.dato))) brudd.push(`${s.navn(c.m)} ${c.dato}: to kladdceller i samme celle`)
    kladd.add(celle(c.m, c.dato))
  }
  return brudd
}

// --- E04: bare der medarbeideren er med (personal-database.md «1:1 med medlemmene», «Oppstartsdato») ---

const aktiv: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  for (const r of b.oppforinger) if (!erMed(b.perioder, r.m, r.dato)) brudd.push(`${hvor(s, r)}: ${r.status} på en dag medarbeideren ikke er med i kalenderen`)
  for (const c of b.kladdceller) if (c.dato >= b.iDag && !erMed(b.perioder, c.m, c.dato)) brudd.push(`${s.navn(c.m)} ${c.dato}: kladdcelle på en dag medarbeideren ikke er med`)
  return brudd
}

// --- E05: publisert omfang (personal-database.md «Publisert omfang») ---

/** En fordelt vakt fra i dag står i den operative planen bare til og med publisert dato. */
const publisert: Tilstandsegenskap = (b, s) =>
  b.oppforinger
    .filter((r) => BEMANNET.has(r.status) && r.dato >= b.iDag && (b.publisertTil === null || r.dato > b.publisertTil))
    .map((r) => `${hvor(s, r)}: ${r.status} står i den operative planen etter publisert omfang (${b.publisertTil ?? 'ingenting publisert'})`)

// --- E06: godkjent ferie (docs/personal.md §6.6) ---

/** En godkjenning står bare på en dato med feriestatusen, og et godkjent vedtak som står, dekker datoen. */
const feriegodkjenning: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  const ferie = new Set(b.oppforinger.filter((r) => r.status === 'ferie').map((r) => celle(r.m, r.dato)))
  const vedtak = new Map(b.vedtak.map((v) => [v.id, v]))
  for (const g of b.godkjenninger) {
    if (!ferie.has(celle(g.m, g.dato))) brudd.push(`${s.navn(g.m)} ${g.dato}: godkjenning uten feriestatusen`)
    const v = vedtak.get(g.vedtak)
    if (!v) brudd.push(`${s.navn(g.m)} ${g.dato}: godkjenning uten vedtak`)
    else if (v.m !== g.m || v.beslutning !== 'godkjent' || !v.datoer.includes(g.dato)) brudd.push(`${s.navn(g.m)} ${g.dato}: vedtaket dekker ikke datoen (${v.beslutning} ${v.fra}–${v.til})`)
    // Omgjøringen gjelder datoene fra i dag; passerte dager står som de ble (docs/personal.md §6.6 «Omgjøring»).
    else if (v.opphevet && g.dato >= b.iDag) brudd.push(`${s.navn(g.m)} ${g.dato}: godkjenningen står etter at vedtaket er omgjort`)
  }
  // Et avslag som står (ikke omgjort), etterlater ingen markering uten vedtak.
  for (const a of b.avslag) if (!vedtak.has(a.vedtak)) brudd.push(`${s.navn(a.m)}: avslagsmarkering uten vedtak`)
  return brudd
}

/**
 * Nye datoer får aldri godkjenning uten et vedtak, og en dato som mister
 * ferien (uansett vei inn), mister godkjenningen og får en oppfølgingssak. De
 * dokumenterte unntakene: endringer fra fanen Ferie lager ingen sak, passerte
 * datoer og en medarbeider som ikke er med på datoen gir ingen sak, og en
 * ferieansvarlig som endrer selv, får en sak som er avklart med en gang.
 */
const ferieovergang: Overgangsegenskap = (for_, etter, s) => {
  const brudd: string[] = []
  const nokkel = (g: { m: string; dato: string }) => celle(g.m, g.dato)
  const foer = new Map(for_.godkjenninger.map((g) => [nokkel(g), g]))
  const naa = new Map(etter.godkjenninger.map((g) => [nokkel(g), g]))
  const gamleVedtak = new Set(for_.vedtak.map((v) => v.id))
  const gamleSaker = new Set(for_.saker.map((x) => x.id))
  const nyeSaker = etter.saker.filter((x) => !gamleSaker.has(x.id))

  for (const [k, g] of naa) {
    const forrige = foer.get(k)
    if (forrige && forrige.vedtak === g.vedtak) continue
    // En ny godkjenning: bare fra fanen Ferie, med et nytt vedtak eller gjenopprettet fra saken om vedtaket.
    if (!s.utfall.ferie) brudd.push(`${s.navn(g.m)} ${g.dato}: datoen fikk godkjenning uten et vedtak (hendelsen ${s.hendelse.t})`)
    else if (gamleVedtak.has(g.vedtak) && s.hendelse.t !== 'feriesak') brudd.push(`${s.navn(g.m)} ${g.dato}: datoen fikk godkjenning fra et eldre vedtak uten gjenoppretting`)
  }

  const mistet = [...foer.values()].filter((g) => !naa.has(nokkel(g)))
  const erAnsvarlig = !!s.aktor && etter.ferieansvarlige.includes(s.aktor)
  for (const g of mistet) {
    const ferie = etter.oppforinger.some((r) => r.m === g.m && r.dato === g.dato && r.status === 'ferie')
    if (ferie && !s.utfall.ferie) brudd.push(`${s.navn(g.m)} ${g.dato}: godkjenningen forsvant selv om ferien står`)
    if (s.utfall.ferie) continue
    if (g.dato < etter.iDag || !erMed(etter.perioder, g.m, g.dato)) continue
    const sak = nyeSaker.find((x) => x.vedtak === g.vedtak && x.fjernet.includes(g.dato))
    if (!sak) brudd.push(`${s.navn(g.m)} ${g.dato}: godkjent ferie forsvant uten oppfølgingssak (hendelsen ${s.hendelse.t})`)
    else if (sak.avklart !== erAnsvarlig) brudd.push(`${s.navn(g.m)} ${g.dato}: saken er ${sak.avklart ? 'avklart' : 'åpen'}, men aktøren er ${erAnsvarlig ? '' : 'ikke '}ferieansvarlig`)
  }
  for (const sak of nyeSaker) {
    if (s.utfall.ferie) brudd.push(`${s.navn(sak.m)}: en endring fra fanen Ferie laget en oppfølgingssak`)
    for (const d of sak.fjernet) if (!mistet.some((g) => g.m === sak.m && g.dato === d)) brudd.push(`${s.navn(sak.m)} ${d}: saken nevner en dato som ikke mistet godkjenningen nå`)
  }
  return brudd
}

// --- E07: endringsloggen (personal-database.md «Endringsloggen») ---

const innholdAv = (r: Rad) => ({ status: r.status, fra: r.fra, til: r.til, merknad: r.merknad ?? null, laast: r.laast, fritak: r.fritak })
const likt = (a: ReturnType<typeof innholdAv>, b: ReturnType<typeof innholdAv>) => JSON.stringify(a) === JSON.stringify(b)

/** Innholdet i en loggrad (`etter` eller `foer`) på samme form som en registrering. */
export function logginnhold(j: Record<string, unknown> | null): ReturnType<typeof innholdAv> | null {
  if (!j) return null
  const tid = j.tid as { start: number; end: number } | undefined
  return { status: String(j.status), fra: tid?.start ?? null, til: tid?.end ?? null, merknad: (j.merknad as string | undefined) ?? null, laast: j.laast === true, fritak: j.fritak === true }
}

/** Hver endring i registreringene har en rad i endringsloggen, og den siste raden for registreringen sier det som står. */
const logg: Overgangsegenskap = (for_, etter, s) => {
  const brudd: string[] = []
  const foer = new Map(for_.oppforinger.map((r) => [r.id, r]))
  const naa = new Map(etter.oppforinger.map((r) => [r.id, r]))
  const siste = new Map<string, Loggrad>()
  for (const l of s.logg) if (l.oppforing) siste.set(l.oppforing, l)
  for (const id of new Set([...foer.keys(), ...naa.keys()])) {
    const [a, b] = [foer.get(id), naa.get(id)]
    if (a && b && likt(innholdAv(a), innholdAv(b))) continue
    const rad = (b ?? a)!
    const l = siste.get(id)
    // En registrering som går ut i et statusbytte, står som `foer` i raden for den nye registreringen i samme celle.
    if (!l && a && !b && s.logg.some((x) => x.m === a.m && x.dato === a.dato && x.foer && likt(logginnhold(x.foer)!, innholdAv(a)))) continue
    if (!l) {
      brudd.push(`${hvor(s, rad)}: ${a ? (b ? 'endret' : 'fjernet') : 'ny'} registrering (${rad.status}) uten rad i endringsloggen`)
      continue
    }
    const sagt = logginnhold(l.etter)
    if (b ? !sagt || !likt(sagt, innholdAv(b)) : sagt !== null) brudd.push(`${hvor(s, rad)}: loggen sier ${JSON.stringify(l.etter)}, men registreringen er ${b ? JSON.stringify(innholdAv(b)) : 'borte'}`)
    if (l.m !== rad.m || l.dato !== rad.dato) brudd.push(`${hvor(s, rad)}: loggraden gjelder en annen celle (${s.navn(l.m)} ${l.dato})`)
  }
  // Og omvendt: en loggrad om en registrering stemmer med det som står etterpå.
  for (const [id, l] of siste) {
    const b = naa.get(id)
    const sagt = logginnhold(l.etter)
    if (!b && sagt) brudd.push(`${s.navn(l.m)} ${l.dato}: loggen sier at ${sagt.status} står, men registreringen finnes ikke`)
  }
  return brudd
}

// --- E08: gjentakende statuser og perioder (personal-database.md «Gjentakende statuser», «Den felles periodemodellen») ---

const serier: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  const etterId = new Map(b.serier.map((x) => [x.id, x]))
  const rader = new Map(b.oppforinger.map((r) => [r.id, r]))
  for (const x of b.serier) {
    // Delene overlapper ikke.
    for (let i = 1; i < x.deler.length; i++) {
      const forrige = x.deler[i - 1]!
      if (forrige.til === null || forrige.til >= x.deler[i]!.fra) brudd.push(`${s.navn(x.m)}: delene i en gjentakelse overlapper (${forrige.fra}–${forrige.til ?? '∞'} og ${x.deler[i]!.fra})`)
    }
    for (const u of x.unntak) {
      // Et unntak hører til en dato serien har (en del dekker den).
      const dekket = x.deler.some((d) => d.fra <= u.dato && (d.til === null || u.dato <= d.til))
      if (!dekket && u.dato >= b.iDag) brudd.push(`${s.navn(x.m)} ${u.dato}: foreldreløst unntak (${u.art}) utenfor delene i gjentakelsen`)
      if (u.oppforing) {
        const r = rader.get(u.oppforing)
        if (r && (r.m !== x.m || r.dato !== u.dato)) brudd.push(`${s.navn(x.m)} ${u.dato}: unntaket peker på en registrering i en annen celle`)
        if (r && r.serie === x.id) brudd.push(`${s.navn(x.m)} ${u.dato}: registreringen er både unntak og forekomst av den samme gjentakelsen`)
      }
    }
  }
  for (const r of b.oppforinger) {
    if (!r.serie) continue
    const x = etterId.get(r.serie)
    if (!x) {
      brudd.push(`${hvor(s, r)}: forekomst av en gjentakelse som ikke finnes`)
      continue
    }
    if (x.m !== r.m) brudd.push(`${hvor(s, r)}: forekomst av en annen medarbeiders gjentakelse`)
    const del = x.deler.find((d) => d.fra <= r.dato && (d.til === null || r.dato <= d.til))
    if (!del) brudd.push(`${hvor(s, r)}: forekomsten (${r.status}) ligger utenfor delene i gjentakelsen`)
    else if (del.status !== r.status) brudd.push(`${hvor(s, r)}: forekomsten har ${r.status}, men delen i gjentakelsen har ${del.status}`)
    const unntak = x.unntak.find((u) => u.dato === r.dato)
    if (unntak && unntak.art !== 'endret') brudd.push(`${hvor(s, r)}: datoen er et unntak (${unntak.art}) i gjentakelsen, men forekomsten står`)
  }
  // To perioder (serier som gjelder hver dag) med den samme statusen for den samme medarbeideren overlapper ikke fra i dag:
  // én periode per medarbeider, status og tidsrom («Den felles periodemodellen»).
  const daglig = (d: { regel: Record<string, unknown> }) => d.regel.frekvens === 'dag' && d.regel.intervall === 1
  const slutt = (d: Bilde['serier'][number]['deler'][number]): string => {
    const r = d.regel.slutt as { type: string; dato?: string; antall?: number } | undefined
    const regelslutt = r?.type === 'dato' ? r.dato! : r?.type === 'antall' ? pluss(d.anker, r.antall! - 1) : '9999-12-31'
    return d.til !== null && d.til < regelslutt ? d.til : regelslutt
  }
  // Møte og Undervisning kan stå flere ganger samme dag, og kan derfor også ha flere perioder.
  const perioder = b.serier.flatMap((x) =>
    x.deler.filter((d) => daglig(d) && !FLERE_GANGER.has(familie(d.status))).map((d) => ({ serie: x.id, m: x.m, status: d.status, fra: d.fra, til: slutt(d), skrevetTil: x.materialisertTil })),
  )
  // En del der hver dag er slettet (en annen periode har tatt over dagene, f.eks. ved en gjenoppretting), står igjen
  // uten forekomster: «Tømte serier slettes aldri». Den er ingen periode; bare deler med forekomster i tidsrommet,
  // eller som vil få det (forbi det som er skrevet), teller.
  const forekomster = new Map<string, string[]>()
  for (const r of b.oppforinger) if (r.serie) forekomster.set(r.serie, [...(forekomster.get(r.serie) ?? []), r.dato])
  const lever = (p: (typeof perioder)[number], fra: string, til: string) =>
    (forekomster.get(p.serie) ?? []).some((d) => d >= fra && d <= til && d >= b.iDag) || (p.skrevetTil !== null && til > p.skrevetTil)
  for (let i = 0; i < perioder.length; i++)
    for (let j = i + 1; j < perioder.length; j++) {
      const [p, q] = [perioder[i]!, perioder[j]!]
      if (p.serie === q.serie || p.m !== q.m || p.status !== q.status) continue
      const [fra, til] = [p.fra > q.fra ? p.fra : q.fra, p.til < q.til ? p.til : q.til]
      if (fra <= til && til >= b.iDag && lever(p, fra, til) && lever(q, fra, til)) brudd.push(`${s.navn(p.m)}: to perioder med ${p.status} overlapper (${p.fra}–${p.til} og ${q.fra}–${q.til})`)
    }
  // To forekomster av den samme gjentakelsen samme dag.
  const sett = new Set<string>()
  for (const r of b.oppforinger) {
    if (!r.serie) continue
    const k = `${r.serie}|${r.dato}`
    if (sett.has(k)) brudd.push(`${hvor(s, r)}: to forekomster av den samme gjentakelsen samme dag`)
    sett.add(k)
  }
  return brudd
}

// --- E11: statuser fra felles aktiviteter (personal-database.md «Status fra en aktivitet og synlighet») ---

/**
 * En status fra en aktivitet hører til en aktivitet som finnes og gir den statusen, er aldri låst eller i en gjentakelse,
 * og står ikke hos den som har slått aktiviteten av. Statusen kan komme fra serien eller fra målgruppen én forekomst har
 * fått med «bare denne» (`aktivitetsunntak`), og medarbeideren kan ha svart på vaktvalget (`mote-vakt2` for `mote`, #1106).
 */
const aktivitetsstatus: Tilstandsegenskap = (b, s) => {
  const brudd: string[] = []
  const roter = new Map<string, Set<string>>()
  const gir = (rot: string, malgruppe: Record<string, unknown> | null) => {
    if (!roter.has(rot)) roter.set(rot, new Set())
    if (typeof malgruppe?.status === 'string') roter.get(rot)!.add(familie(malgruppe.status))
  }
  for (const a of b.aktiviteter) gir(a.rot, a.malgruppe)
  for (const u of b.aktivitetsunntak) gir(u.rot, u.malgruppe)
  for (const r of b.oppforinger) {
    if (!r.aktRot) continue
    // Passerte dager står som de ble.
    if (r.dato < b.iDag) continue
    const statuser = roter.get(r.aktRot)
    if (!statuser) brudd.push(`${hvor(s, r)}: ${r.status} fra en aktivitet som ikke finnes lenger`)
    else if (!statuser.has(familie(r.status))) brudd.push(`${hvor(s, r)}: ${r.status} fra en aktivitet som ikke gir den statusen (${[...statuser].join(', ') || 'ingen status'})`)
    if (r.laast || r.serie) brudd.push(`${hvor(s, r)}: statusen fra en aktivitet er ${r.laast ? 'låst' : 'i en gjentakelse'}`)
    if (b.bortvalg.some((x) => x.rot === r.aktRot && x.m === r.m && (x.dato === null || x.dato === r.aktDato))) brudd.push(`${hvor(s, r)}: statusen fra en aktivitet står selv om medarbeideren har slått aktiviteten av`)
  }
  return brudd
}

// --- E09: en avvist kommando endrer ingenting; en registrering mister ikke innhold uten en kommando ---

export const TILSTAND: Record<string, Tilstandsegenskap> = {
  'E01 kombinasjoner (§6.5)': kombinasjoner,
  'E02 én bemannet status og én per dag (§6.5)': bemannet,
  'E03 bare der medarbeideren er med': aktiv,
  'E04 vakter bare i publisert omfang': publisert,
  'E05 godkjenning bare med ferie og vedtak (§6.6)': feriegodkjenning,
  'E08 gjentakelser og perioder henger sammen': serier,
  'E11 statuser fra aktiviteter følger aktiviteten': aktivitetsstatus,
}

export const OVERGANG: Record<string, Overgangsegenskap> = {
  'E06 godkjent ferie: vedtak, tap og oppfølgingssak (§6.6)': ferieovergang,
  'E07 hver endring står i endringsloggen': logg,
}
