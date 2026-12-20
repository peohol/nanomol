/**
 * Forløpssimulatoren: felles aktiviteter.
 *
 * - `aktivitet-ny`: en aktivitet (enkelt eller gjentatt), for alle, for en
 *   stilling eller for bestemte personer, av og til med «gir status» (Møte,
 *   Undervisning) og «synlig for alle».
 * - `aktivitet-endre`: ny tid, ny målgruppe, statusen av eller på, ny tittel,
 *   med omfanget «bare denne», «denne og senere» eller «hele serien».
 * - `aktivitet-slett`: med de samme omfangene.
 * - `aktivitet-bort`: «Slå av for meg» for én forekomst eller hele serien, og på igjen.
 */
import { erArbeidsdag, pluss, ukedag } from './fasit'
import { aktive } from './hendelser-kalender'
import type { Prng } from './prng'
import { hoppet, somUtfall, type Hendelsestype, type Kontekst } from './typer'
import { ADMIN, type Navn } from './verden'

interface Malgruppe {
  type: 'alle' | 'stillinger' | 'personer'
  stillinger?: string[]
  personer?: string[]
  synlig?: true
  status?: string
}
interface Serie {
  id: string
  rot: string
  revisjon: number
  kategori: { nokkel: string }
  tittel: string
  beskrivelse: string | null
  start: string
  gyldig_fra: string | null
  slutt: string | null
  dager: number
  fra: number | null
  til: number | null
  regel: Record<string, unknown> | null
  malgruppe: Malgruppe
}
interface Forekomst {
  id: string
  dato: string
  tittel: string
  kan_endre: boolean
  serie?: string
  opprinnelig?: string
  revisjon?: number
  gjelder_meg?: boolean
  status?: string
  bortvalgt?: 'denne' | 'alle'
  gjentas: boolean
}

const TITLER = ['Morgenmøte', 'Internundervisning', 'Fagdag', 'Fredagskaffe', 'Avdelingsmøte', 'Journalklubb', 'Sommerfest', 'HMS-runde']

function tilfeldigMalgruppe(r: Prng, k: Kontekst, medStatus: boolean): { type: string; stilling?: 'lis' | 'overlege'; personer?: Navn[]; synlig?: true; status?: string } {
  const type = r.vektet([['alle', 50], ['stillinger', 25], ['personer', 25]] as const)
  const tillegg = { ...(type !== 'alle' && r.sjanse(0.3) ? { synlig: true as const } : {}), ...(medStatus ? { status: r.velg(['mote', 'undervisning', 'mote-vakt']) } : {}) }
  if (type === 'stillinger') return { type, stilling: r.sjanse(0.5) ? 'lis' : 'overlege', ...tillegg }
  if (type === 'personer') return { type, personer: r.utvalg(aktive(k), r.heltall(1, 4)), ...tillegg }
  return { type, ...tillegg }
}

/** Målgruppen slik databasen tar imot den (ID-er i stedet for navn). */
function malgruppe(k: Kontekst, m: { type: string; stilling?: 'lis' | 'overlege'; personer?: Navn[]; synlig?: true; status?: string }): Malgruppe {
  const tillegg = { ...(m.synlig ? { synlig: true as const } : {}), ...(m.status ? { status: m.status } : {}) }
  if (m.type === 'stillinger') return { type: 'stillinger', stillinger: [k.v.stilling[m.stilling!]], ...tillegg }
  if (m.type === 'personer') return { type: 'personer', personer: (m.personer ?? []).flatMap((n) => k.v.medarbeider.get(n) ?? []), ...tillegg }
  return { type: 'alle', ...tillegg }
}

const aktivitetNy: Hendelsestype = {
  vekt: 5,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    let start = pluss(k.bilde.iDag, r.heltall(0, 45))
    while (!erArbeidsdag(start)) start = pluss(start, 1)
    const tid = r.sjanse(0.8) ? r.velg([[480, 540], [720, 780], [840, 930], [900, 960]] as const) : null
    const regel = r.sjanse(0.55) ? { frekvens: 'uke', intervall: r.velg([1, 1, 2]), ukedager: [ukedag(start)], slutt: r.sjanse(0.5) ? { type: 'aldri' } : { type: 'antall', antall: r.heltall(3, 10) } } : null
    return { t: 'aktivitet-ny', hvem: r.velg(folk), tittel: r.velg(TITLER), kategori: r.velg(['mote', 'sosialt', 'informasjon', 'paaminnelse']), start, dager: r.sjanse(0.9) ? 1 : r.heltall(2, 3), tid, regel, malgruppe: tilfeldigMalgruppe(r, k, r.sjanse(0.45)) }
  },
  async utfor(h, k) {
    const tid = h.tid as [number, number] | null
    const aktivitet = { kategori: h.kategori, tittel: h.tittel, beskrivelse: null, start: h.start, dager: h.dager, fra: tid?.[0] ?? null, til: tid?.[1] ?? null, regel: h.regel, malgruppe: malgruppe(k, h.malgruppe as never) }
    const svar = await k.v.rpc(h.hvem!, 'personal_opprett_aktivitet', { fagmiljo: k.v.F, aktivitet })
    // En ny aktivitet har ingen nøkkel: den samme sendt to ganger gir to aktiviteter (som to like møter kan finnes).
    return somUtfall(svar, { ikkeIdempotent: true })
  },
}

/** Seriene aktøren kan administrere, og forekomstene fra i dag, i fast rekkefølge. */
async function lesAktiviteter(k: Kontekst, hvem: Navn) {
  const [fra, til] = [k.bilde.iDag, pluss(k.bilde.iDag, 120)]
  const f = await k.v.rpc(hvem, 'personal_aktiviteter', { fagmiljo: k.v.F, fra, til })
  if (f.error) return f
  const s = await k.v.rpc(hvem, 'personal_aktivitetsserier', { fagmiljo: k.v.F, fra, til })
  const serier = s.error ? [] : ((Array.isArray(s.data) ? s.data : ((s.data as { serier?: Serie[] } | null)?.serier ?? [])) as Serie[])
  const forekomster = ((f.data ?? []) as Forekomst[]).slice().sort((a, b) => a.dato.localeCompare(b.dato) || a.tittel.localeCompare(b.tittel) || (a.opprinnelig ?? '').localeCompare(b.opprinnelig ?? ''))
  return { forekomster, serier }
}

/** Den som endrer en aktivitet, er oftest eieren, ellers lokal administrator (som kan administrere alle) eller en tilfeldig (som da oftest ikke kan). */
function forvalter(r: Prng, k: Kontekst): Navn | null {
  const folk = aktive(k)
  if (!folk.length) return null
  const eiere = k.bilde.aktiviteter.flatMap((a) => (a.eier ? (k.v.navn.get(a.eier) ?? []) : [])).filter((n) => folk.includes(n))
  return r.vektet([[eiere.length ? r.velg(eiere) : ADMIN, 60], [ADMIN, 25], [r.velg(folk), 15]] as const)
}

const OMFANG = (r: Prng) => r.vektet([['bare_denne', 35], ['fremtidige', 35], ['hele', 30]] as const)

const aktivitetEndre: Hendelsestype = {
  vekt: 5,
  lag(r, k) {
    if (!k.bilde.aktiviteter.length) return null
    const folk = aktive(k)
    if (!folk.length) return null
    const hva = r.vektet([['tid', 35], ['malgruppe', 25], ['status', 25], ['tittel', 15]] as const)
    return {
      t: 'aktivitet-endre', hvem: forvalter(r, k)!, nr: r.heltall(0, 40), omfang: OMFANG(r), hva,
      ...(hva === 'tid' ? { tid: r.velg([[510, 570], [780, 840], [600, 720], null] as const) } : {}),
      ...(hva === 'malgruppe' ? { malgruppe: tilfeldigMalgruppe(r, k, r.sjanse(0.4)) } : {}),
      ...(hva === 'status' ? { status: r.velg(['mote', 'undervisning', null]) } : {}),
      ...(hva === 'tittel' ? { tittel: r.velg(TITLER) } : {}),
    }
  },
  async utfor(h, k) {
    const les = await lesAktiviteter(k, h.hvem!)
    if ('error' in les) return somUtfall(les, { notat: 'aktivitetene kunne ikke leses' })
    const mulige = les.forekomster.filter((f) => f.kan_endre && f.serie)
    if (!mulige.length) return hoppet('ingen aktiviteter aktøren kan endre')
    const f = mulige[(h.nr as number) % mulige.length]!
    const s = les.serier.find((x) => x.id === f.serie)
    if (!s) return hoppet('serien til forekomsten ble ikke funnet')
    const omfang = f.gjentas ? (h.omfang as string) : 'hele'
    const tid = h.hva === 'tid' ? (h.tid as [number, number] | null) : s.fra !== null ? [s.fra, s.til!] : null
    const gruppe: Malgruppe = h.hva === 'malgruppe' ? malgruppe(k, h.malgruppe as never) : h.hva === 'status' ? { ...s.malgruppe, status: (h.status as string | null) ?? undefined } : s.malgruppe
    if (gruppe.status === undefined) delete gruppe.status
    const aktivitet = {
      kategori: s.kategori.nokkel, tittel: h.hva === 'tittel' ? h.tittel : s.tittel, beskrivelse: s.beskrivelse,
      // «Bare denne» gjelder forekomstens egen dato; ellers beholdes ankeret.
      start: omfang === 'bare_denne' ? f.dato : omfang === 'fremtidige' ? f.dato : s.start,
      dager: s.dager, fra: tid?.[0] ?? null, til: tid?.[1] ?? null, regel: omfang === 'bare_denne' ? null : s.regel, malgruppe: gruppe,
    }
    const kall = () => k.v.rpc(h.hvem!, 'personal_endre_aktivitet', { fagmiljo: k.v.F, serie: s.id, revisjon: f.revisjon ?? s.revisjon, omfang, dato: omfang === 'hele' ? null : (f.opprinnelig ?? f.dato), aktivitet })
    return somUtfall(await kall(), { gjenta: kall, notat: `${h.hva} ${omfang} ${f.tittel} ${f.dato}` })
  },
}

const aktivitetSlett: Hendelsestype = {
  vekt: 2,
  lag(r, k) {
    if (!k.bilde.aktiviteter.length) return null
    const folk = aktive(k)
    if (!folk.length) return null
    return { t: 'aktivitet-slett', hvem: forvalter(r, k)!, nr: r.heltall(0, 40), omfang: OMFANG(r) }
  },
  async utfor(h, k) {
    const les = await lesAktiviteter(k, h.hvem!)
    if ('error' in les) return somUtfall(les, { notat: 'aktivitetene kunne ikke leses' })
    const mulige = les.forekomster.filter((f) => f.kan_endre && f.serie)
    if (!mulige.length) return hoppet('ingen aktiviteter aktøren kan slette')
    const f = mulige[(h.nr as number) % mulige.length]!
    const omfang = f.gjentas ? (h.omfang as string) : 'hele'
    const kall = () => k.v.rpc(h.hvem!, 'personal_slett_aktivitet', { fagmiljo: k.v.F, serie: f.serie, revisjon: f.revisjon, omfang, dato: omfang === 'hele' ? null : (f.opprinnelig ?? f.dato) })
    return somUtfall(await kall(), { gjenta: kall, notat: `${omfang} ${f.tittel} ${f.dato}` })
  },
}

const aktivitetBort: Hendelsestype = {
  vekt: 4,
  lag(r, k) {
    if (!k.bilde.aktiviteter.length) return null
    const folk = aktive(k)
    if (!folk.length) return null
    return { t: 'aktivitet-bort', hvem: r.velg(folk), nr: r.heltall(0, 40), alle: r.sjanse(0.3), paaIgjen: r.sjanse(0.3) }
  },
  async utfor(h, k) {
    const les = await lesAktiviteter(k, h.hvem!)
    if ('error' in les) return somUtfall(les, { notat: 'aktivitetene kunne ikke leses' })
    // «Slå av for meg» for det som angår en selv; «på igjen» for det som er slått av.
    const mulige = les.forekomster.filter((f) => f.gjelder_meg !== false && (h.paaIgjen ? !!f.bortvalgt : !f.bortvalgt))
    if (!mulige.length) return hoppet(h.paaIgjen ? 'ingenting er slått av' : 'ingen aktiviteter som angår aktøren')
    const f = mulige[(h.nr as number) % mulige.length]!
    const alle = h.paaIgjen ? f.bortvalgt === 'alle' : !!h.alle && f.gjentas
    const kall = () => k.v.rpc(h.hvem!, 'personal_velg_bort_aktivitet', { fagmiljo: k.v.F, forekomst: f.id, dato: f.dato, alle, bort: !h.paaIgjen })
    const meg = k.v.medarbeider.get(h.hvem!)!
    const rot = f.id.split(':')[0]!
    return somUtfall(await kall(), {
      gjenta: kall,
      notat: `${h.paaIgjen ? 'på igjen' : 'av'} ${alle ? 'hele serien' : 'denne'} ${f.tittel} ${f.dato}`,
      // «Slå av for meg»: statusen aktiviteten ga meg den dagen, faller bort med en gang.
      etterkontroll: (_for, etter) =>
        !h.paaIgjen && etter.oppforinger.some((r) => r.m === meg && r.aktRot === rot && (alle ? r.dato >= etter.iDag : r.dato === f.dato))
          ? [`${h.hvem} slo av ${f.tittel} ${f.dato}${alle ? ' (hele serien)' : ''}, men statusen fra aktiviteten står`]
          : [],
    })
  },
}

export const AKTIVITETSHENDELSER: Record<string, Hendelsestype> = { 'aktivitet-ny': aktivitetNy, 'aktivitet-endre': aktivitetEndre, 'aktivitet-slett': aktivitetSlett, 'aktivitet-bort': aktivitetBort }
