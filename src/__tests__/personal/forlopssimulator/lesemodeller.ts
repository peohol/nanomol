/**
 * Forløpssimulatoren: lesemodellene, slik hver rolle får dem, mot øyeblikksbildet fra
 * tabellene. Kontrollene er dyrere enn de andre (mange kall), og kjøres derfor
 * hvert n-te steg (`lesHver`) og til slutt, med et utvalg roller som bytter fra
 * runde til runde.
 *
 * - L1: `personal_kalender` gir hver rolle nøyaktig registreringene i
 *   tabellen for tidsrommet (ingen kladd, ingenting skjult), fritaket bare til
 *   lokal administrator, og «ukvalifisert» aldri til dem som redigerer.
 * - L2: kalenderen for et tidsrom er summen av hentingene måned for måned.
 * - L3: kladden er bare for dem som redigerer kalenderen; kollegene får den
 *   ikke, og kalenderen deres er den publiserte planen.
 * - L4: avviste ferieønsker: bare medarbeideren selv får markeringen, og bare
 *   de ferieansvarlige ser den avviste registreringen i historikken.
 * - L5: `personal_forlop` har ingen overlappende forløp for den samme
 *   statusen, og hvert forløp begynner og slutter på en registrering.
 * - L7: appens eget forløp (`forlopsoppslag`) er det samme som databasens
 *   (`personal_forlop`) for hver registrering.
 */
import type { Bilde, Rad } from './bilde'
import { FLERE_GANGER, erMed, familie, pluss } from './fasit'
import type { Forlop } from '@delt/personal/forlop'
import { forlopsoppslag } from '../../../personal/kalender/forlop'
import { tilstand, type Grunnlag, type Oppforing } from '../database'
import { registrerLesekontroll } from './simulator'
import type { Brudd } from './typer'
import { ADMIN, KOLLEGER, PLANLEGGERE, type Navn, type Verden } from './verden'

interface Vist {
  id: string
  medarbeider: string
  dato: string
  status: string
  tid?: { start: number; end: number }
  merknad?: string
  laast?: true
  revisjon: number
  fritak?: boolean
  fritak_revisjon?: number
  ukvalifisert?: true
}

const somVist = (r: Rad) => JSON.stringify([r.id, r.m, r.dato, r.status, r.fra, r.til, r.merknad ?? null, r.laast, r.revisjon])
const somTabell = (o: Vist) => JSON.stringify([o.id, o.medarbeider, o.dato, o.status, o.tid?.start ?? null, o.tid?.end ?? null, o.merknad ?? null, o.laast === true, o.revisjon])

/** Rollene som leser i denne runden: lokal administrator, en vaktplanansvarlig og to kolleger (de som er med). */
function lesere(v: Verden, b: Bilde, runde: number): Navn[] {
  // Den som har sluttet i dag, er med i kalenderen ut dagen, men har ikke lenger tilgang.
  const med = (n: Navn) => !!v.medarbeider.get(n) && erMed(b.perioder, v.medarbeider.get(n)!, b.iDag) && b.perioder.some((p) => p.m === v.medarbeider.get(n) && p.til === null)
  const kolleger = KOLLEGER.filter(med)
  const alle: Navn[] = [ADMIN, PLANLEGGERE[runde % PLANLEGGERE.length]!, ...(kolleger.length ? [kolleger[runde % kolleger.length]!, kolleger[(runde * 3 + 1) % kolleger.length]!] : [])]
  return alle.filter(med)
}

async function kalender(v: Verden, b: Bilde, navn: (id: string) => string, runde: number): Promise<Brudd[]> {
  const brudd: Brudd[] = []
  // Vinduet bytter: rundt i dag, de neste månedene, og av og til langt frem (sommeren, årsskiftet).
  const start = pluss(b.iDag, [-14, 20, 80, 170, 300][runde % 5]!)
  const [fra, til] = [start, pluss(start, 62)]
  const fasit = new Map(b.oppforinger.filter((r) => r.dato >= fra && r.dato <= til).map((r) => [r.id, r]))
  for (const hvem of lesere(v, b, runde)) {
    const svar = await v.rpc(hvem, 'personal_kalender', { fagmiljo: v.F, fra, til })
    if (svar.error) {
      brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `${hvem} får ikke lese kalenderen: ${svar.error.code} ${svar.error.message}` })
      continue
    }
    const vist = (svar.data as { oppforinger: Vist[] }).oppforinger
    const sett = new Set<string>()
    for (const o of vist) {
      const r = fasit.get(o.id)
      sett.add(o.id)
      if (!r) brudd.push({ egenskap: 'L3 kladden lekker ikke, og kollegene ser den publiserte planen', melding: `${hvem} ser ${o.status} for ${navn(o.medarbeider)} ${o.dato}, som ikke står i den operative planen` })
      else if (somVist(r) !== somTabell(o)) brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `${hvem} ser ${somTabell(o)}, men tabellen har ${somVist(r)}` })
      if ((o.fritak !== undefined || o.fritak_revisjon !== undefined) && hvem !== ADMIN) brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `${hvem} får fritaket for ${navn(o.medarbeider)} ${o.dato} uten å være lokal administrator` })
      if (hvem === ADMIN && r && (o.fritak !== r.fritak || o.fritak_revisjon !== r.fritakRev)) brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `administratoren ser fritak ${o.fritak}, tabellen har ${r.fritak} (${navn(o.medarbeider)} ${o.dato})` })
      if (o.ukvalifisert && (hvem === ADMIN || (PLANLEGGERE as readonly string[]).includes(hvem))) brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `${hvem} redigerer kalenderen, men får «ukvalifisert» (${navn(o.medarbeider)} ${o.dato})` })
    }
    for (const r of fasit.values()) if (!sett.has(r.id)) brudd.push({ egenskap: 'L1 kalenderen er tabellen for hver rolle', melding: `${hvem} ser ikke ${r.status} for ${navn(r.m)} ${r.dato}, som står i tabellen` })

    // L2: summen av månedene er vinduet.
    const deler: Vist[] = []
    for (let a = fra; a <= til; ) {
      const neste = `${a.slice(0, 7)}-01` === a ? pluss(`${a.slice(0, 8)}28`, 4).slice(0, 8) + '01' : pluss(`${a.slice(0, 8)}28`, 4).slice(0, 8) + '01'
      const b2 = pluss(neste, -1) < til ? pluss(neste, -1) : til
      const del = await v.rpc(hvem, 'personal_kalender', { fagmiljo: v.F, fra: a, til: b2 })
      if (del.error) brudd.push({ egenskap: 'L2 et vindu er summen av månedene', melding: `${hvem} ${a}–${b2}: ${del.error.message}` })
      else deler.push(...(del.data as { oppforinger: Vist[] }).oppforinger)
      a = neste
    }
    const [hele, sum] = [vist.map((o) => JSON.stringify(o)).sort().join('\n'), deler.map((o) => JSON.stringify(o)).sort().join('\n')]
    if (hele !== sum) brudd.push({ egenskap: 'L2 et vindu er summen av månedene', melding: `${hvem} ${fra}–${til}: ${vist.length} registreringer i ett kall, ${deler.length} måned for måned` })

    // L3: kladden er bare for dem som redigerer.
    const kladd = await v.rpc(hvem, 'personal_kladd', { fagmiljo: v.F })
    const redigerer = hvem === ADMIN || (PLANLEGGERE as readonly string[]).includes(hvem)
    if (!redigerer && !kladd.error) brudd.push({ egenskap: 'L3 kladden lekker ikke, og kollegene ser den publiserte planen', melding: `${hvem} er kollega, men får lese kladden` })
    if (redigerer && kladd.error) brudd.push({ egenskap: 'L3 kladden lekker ikke, og kollegene ser den publiserte planen', melding: `${hvem} redigerer kalenderen, men får ikke kladden: ${kladd.error.message}` })
    if (redigerer && !kladd.error) {
      const k = kladd.data as { kladd: { celler: unknown[] } | null; publisertTil: string | null }
      if ((k.kladd?.celler.length ?? 0) !== b.kladdceller.length) brudd.push({ egenskap: 'L3 kladden lekker ikke, og kollegene ser den publiserte planen', melding: `${hvem} ser ${k.kladd?.celler.length ?? 0} kladdceller, tabellen har ${b.kladdceller.length}` })
      if ((k.publisertTil ?? null) !== b.publisertTil) brudd.push({ egenskap: 'L3 kladden lekker ikke, og kollegene ser den publiserte planen', melding: `${hvem} ser publisert til ${k.publisertTil}, tabellen har ${b.publisertTil}` })
    }
  }
  return brudd
}

async function avslag(v: Verden, b: Bilde, navn: (id: string) => string, runde: number): Promise<Brudd[]> {
  const brudd: Brudd[] = []
  const egenskap = 'L4 avviste ønsker er bare synlige for medarbeideren og de ferieansvarlige'
  const vedtak = new Map(b.vedtak.map((x) => [x.id, x]))
  const godkjent = new Set(b.godkjenninger.map((g) => `${g.m}|${g.dato}`))
  for (const hvem of lesere(v, b, runde)) {
    const meg = v.medarbeider.get(hvem)!
    const svar = await v.rpc(hvem, 'personal_ferie_kalender', { fagmiljo: v.F })
    if (svar.error) {
      brudd.push({ egenskap, melding: `${hvem} får ikke lese feriemarkeringene: ${svar.error.message}` })
      continue
    }
    const d = svar.data as { avslag: { vedtak: string; datoer: string[] }[]; godkjente: { dato: string; medarbeider: string }[] }
    for (const a of d.avslag) {
      const x = vedtak.get(a.vedtak)
      if (!x) brudd.push({ egenskap, melding: `${hvem} får en avslagsmarkering uten vedtak` })
      else if (x.m !== meg) brudd.push({ egenskap, melding: `${hvem} ser avslaget til ${navn(x.m)} (${x.fra}–${x.til})` })
      else if (x.beslutning !== 'avvist' || x.opphevet) brudd.push({ egenskap, melding: `${hvem} ser en avslagsmarkering for et vedtak som ikke er et stående avslag (${x.beslutning}${x.opphevet ? ', omgjort' : ''})` })
    }
    const egne = b.avslag.filter((a) => a.m === meg && !a.slettet && !vedtak.get(a.vedtak)?.opphevet)
    if (egne.length !== d.avslag.length) brudd.push({ egenskap, melding: `${hvem} får ${d.avslag.length} avslagsmarkeringer, tabellen har ${egne.length} som står` })
    // Godkjent ferie vises for alle: nøyaktig datoene med godkjenning.
    const vist = new Set(d.godkjente.map((g) => `${g.medarbeider}|${g.dato}`))
    const frem = [...godkjent].filter((g) => g.split('|')[1]! >= b.iDag)
    for (const g of frem) if (!vist.has(g)) brudd.push({ egenskap: 'L6 godkjent ferie vises likt for alle', melding: `${hvem} ser ikke godkjenningen ${navn(g.split('|')[0]!)} ${g.split('|')[1]}` })
    for (const g of vist) if (!godkjent.has(g)) brudd.push({ egenskap: 'L6 godkjent ferie vises likt for alle', melding: `${hvem} ser en godkjenning som ikke finnes: ${navn(g.split('|')[0]!)} ${g.split('|')[1]}` })

    // Historikken: bare de som redigerer kalenderen når den, og bare de ferieansvarlige ser rader fra et avslag.
    const redigerer = hvem === ADMIN || (PLANLEGGERE as readonly string[]).includes(hvem)
    const ansvarlig = b.ferieansvarlige.includes(meg)
    const kl = v.naa()
    const sok = { kl_fra: new Date(kl.getTime() - 20 * 86_400_000).toISOString(), kl_til: new Date(kl.getTime() + 60_000).toISOString() }
    const historikk = await v.rpc(hvem, 'personal_endringshistorikk', { fagmiljo: v.F, sok })
    if (!redigerer && !historikk.error) brudd.push({ egenskap, melding: `${hvem} er kollega, men får lese endringshistorikken` })
    if (redigerer && !historikk.error && !ansvarlig) {
      const rader = (historikk.data as { rader: { opphav?: string; dato: string; medarbeider: string }[] }).rader.filter((r) => r.opphav === 'ferieavslag')
      if (rader.length) brudd.push({ egenskap, melding: `${hvem} er ikke ferieansvarlig, men ser ${rader.length} rader fra avslag i endringshistorikken (${navn(rader[0]!.medarbeider)} ${rader[0]!.dato})` })
      // Seriesporet skal heller ikke vise perioden ønsket var lagret som (#1104).
      {
        const avviste = b.vedtak.filter((x) => x.beslutning === 'avvist' && !x.opphevet && x.datoer.length > 1 && x.datoer[0]! >= b.iDag).slice(-3)
        for (const x of avviste) {
          const h = await v.rpc(hvem, 'personal_registreringshistorikk', { fagmiljo: v.F, medarbeider: x.m, fra: x.fra, til: x.til })
          const star = b.oppforinger.some((r) => r.m === x.m && r.dato >= x.fra && r.dato <= x.til && (r.status === 'onske-fri' || r.status === 'ferie'))
          // Sporet gjelder alle gjentakelsene og periodene til medarbeideren: det er delene som dekker de avviste dagene, som ikke skal stå der
          // (den godkjente delen av det samme ønsket står som en ferieperiode rett ved siden av).
          const spor = (h.data as { serier?: { deler?: { fra: string; til?: string | null; status: string }[] }[] } | null)?.serier ?? []
          const dekker = spor.some((serie) => (serie.deler ?? []).some((d) => (d.status === 'onske-fri' || d.status === 'ferie') && d.fra <= x.til && (d.til ?? '9999-12-31') >= x.fra))
          if (!h.error && !star && dekker)
            brudd.push({ egenskap, melding: `${hvem} er ikke ferieansvarlig, men seriesporet i registreringshistorikken viser det avviste ønsket til ${navn(x.m)} ${x.fra}–${x.til}` })
        }
      }
    }
  }
  return brudd
}

async function forlop(v: Verden, b: Bilde, navn: (id: string) => string, runde: number): Promise<Brudd[]> {
  const brudd: Brudd[] = []
  const egenskap = 'L5 forløpene overlapper ikke og begynner og slutter på en registrering'
  const hvem = lesere(v, b, runde)[runde % 2 === 0 ? 0 : 1] ?? ADMIN
  const [fra, til] = [pluss(b.iDag, -7), pluss(b.iDag, 120)]
  const svar = await v.rpc(hvem, 'personal_forlop', { fagmiljo: v.F, fra, til })
  if (svar.error) return [{ egenskap, melding: `${hvem} får ikke lese forløpene: ${svar.error.message}` }]
  const alle = svar.data as { medarbeider: string; status: string; fra: string; til?: string | null; serie?: string }[]
  const har = new Set(b.oppforinger.map((r) => `${r.m}|${r.status}|${r.dato}`))
  const grupper = new Map<string, typeof alle>()
  for (const f of alle) grupper.set(`${f.medarbeider}|${f.status}`, [...(grupper.get(`${f.medarbeider}|${f.status}`) ?? []), f])
  for (const [n, liste] of grupper) {
    const [m, status] = n.split('|') as [string, string]
    liste.sort((x, y) => x.fra.localeCompare(y.fra))
    for (const f of liste) {
      if (!har.has(`${m}|${status}|${f.fra}`)) brudd.push({ egenskap, melding: `${navn(m)} ${status}: forløpet ${f.fra}–${f.til ?? '∞'} begynner på en dag uten registreringen` })
      if (f.til && !har.has(`${m}|${status}|${f.til}`)) brudd.push({ egenskap, melding: `${navn(m)} ${status}: forløpet ${f.fra}–${f.til} slutter på en dag uten registreringen` })
      if (f.til && f.til < f.fra) brudd.push({ egenskap, melding: `${navn(m)} ${status}: forløpet slutter før det begynner (${f.fra}–${f.til})` })
    }
    if (FLERE_GANGER.has(familie(status))) continue
    for (let i = 1; i < liste.length; i++) {
      const forrige = liste[i - 1]!
      if (!forrige.til || forrige.til >= liste[i]!.fra) brudd.push({ egenskap, melding: `${navn(m)} ${status}: forløpene ${forrige.fra}–${forrige.til ?? '∞'} og ${liste[i]!.fra}–${liste[i]!.til ?? '∞'} overlapper` })
    }
  }
  return brudd
}

/**
 * L7: forløpet har to levende implementasjoner (A5-12 i revisjonen #1072). Innenfor tidsrommet appen har hentet,
 * regner den forløpet selv av registreringene (`forlopsoppslag`, `forlopRundt`); utenfor bruker den databasens
 * (`personal_forlop`). Her får appens oppslag det samme som appen får (kalenderen, grunnlaget og databasens forløp for
 * tidsrommet), og for hver registrering skal de to gi det samme forløpet: samme første og siste dag, og samme svar på
 * om det fortsetter uten slutt.
 */
async function forlopsparitet(v: Verden, b: Bilde, navn: (id: string) => string): Promise<Brudd[]> {
  const egenskap = 'L7 appens forløp er databasens (forlopRundt mot personal_forlop)'
  const [fra, til] = [pluss(b.iDag, -7), pluss(b.iDag, 120)]
  const [g, kal, svar] = [await v.rpc(ADMIN, 'personal_grunnlag', { fagmiljo: v.F }), await v.rpc(ADMIN, 'personal_kalender', { fagmiljo: v.F, fra, til }), await v.rpc(ADMIN, 'personal_forlop', { fagmiljo: v.F, fra, til })]
  const feil = [g, kal, svar].find((x) => x.error)?.error
  if (feil) return [{ egenskap, melding: `${ADMIN} får ikke lese kalenderen eller forløpene: ${feil.message}` }]
  const rader = (kal.data as { oppforinger: Oppforing[] }).oppforinger
  const kjente = svar.data as Forlop[]
  const oppslag = forlopsoppslag(tilstand(g.data as Grunnlag, rader), b.iDag, fra, til, kjente)
  const som = (f: Pick<Forlop, 'fra' | 'til' | 'apen'> | undefined) => (f ? `${f.fra}–${f.til}${f.apen ? ' og videre' : ''}` : 'ingen')
  const brudd: Brudd[] = []
  for (const o of rader) {
    const app = oppslag(o.medarbeider, o.dato, o.status, o.serie ?? null)
    // Databasens forløp som dekker dagen. En status som kan stå flere ganger samme dag (Møte, Undervisning), har ett forløp per serie.
    const dekker = kjente.filter((f) => f.medarbeider === o.medarbeider && f.status === o.status && f.fra <= o.dato && f.til >= o.dato)
    const db = dekker.length > 1 ? dekker.filter((f) => (f.serie ?? null) === (o.serie ?? null)) : dekker
    if (!db.some((f) => som(f) === som(app)))
      brudd.push({ egenskap, melding: `${navn(o.medarbeider)} ${o.status} ${o.dato}: appen regner forløpet ${som(app)}, databasen ${db.map(som).join(' / ') || 'ingen'}` })
    if (brudd.length >= 5) break
  }
  return brudd
}

/** Fører opp lesekontrollene i simulatoren (kalles én gang av den som kjører forløpene). */
export function medLesekontroller(): void {
  registrerLesekontroll('L1–L3 kalenderen og kladden for hver rolle', kalender)
  registrerLesekontroll('L4, L6 avslag og godkjent ferie for hver rolle', avslag)
  registrerLesekontroll('L5 forløpene', forlop)
  registrerLesekontroll('L7 appens forløp mot databasens', forlopsparitet)
}
