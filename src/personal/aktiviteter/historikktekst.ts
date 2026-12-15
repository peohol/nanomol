/**
 * Tekstene i historikken og gjenopprettingen for de felles aktivitetene (#957
 * del 2, docs/personal-aktiviteter.md §15), uten React.
 *
 * `@delt/personal/aktivitetshistorikk` gjør loggen om til versjoner og
 * hendelser og sier hva som kan gjenopprettes. Her blir de til det brukeren
 * leser: aktiviteten slik den sto (`bildetekst`), hva en hendelse endret
 * (`endringslinjer`), hvem og når (`handlingstekst`, `hendelsestid`), og
 * valgene og konsekvensene i forhåndsvisningen. Feltene en aktivitet har,
 * står ett sted (`FELT`), så historikken og forhåndsvisningen viser de samme
 * og en ny egenskap ved aktivitetene legges til der.
 */
import type { Aktivitetsinndata, Aktivitetsserie } from '@delt/personal/aktiviteter'
import { segmentetsFra } from '@delt/personal/aktiviteter'
import {
  sammeBilde,
  samletSpenn,
  statusFraBilde,
  type Aktivitetsbilde,
  type Aktivitetsgjenoppretting,
  type Aktivitetshendelse,
  type Aktivitetsloggrad,
  type Aktivitetsversjon,
  type Datospenn,
  type Forekomstendring,
  type Forekomsttilstand,
} from '@delt/personal/aktivitetshistorikk'
import { addDays, formatRange } from '@delt/personal/dates'
import { datospenn, kortDato, setning } from '@delt/personal/forlop'
import { beskrivGjentakelse } from '@delt/personal/gjentakelse'
import type { Oversiktsart } from '@delt/personal/historikk'
import type { IsoDate, StaffCategory } from '@delt/personal/types'
import { tidsrom } from '../historikk/historikktekst'
import { flertall } from '../kalender/visning'
import { endring, malgruppetekst, utkastFraSerie } from './modell'

/** Det tekstene bygger på: dagen i dag, tidssonen, stillingene (målgruppen), statusnavnene og den innloggede. */
export interface Aktivitetstekstgrunnlag {
  iDag: IsoDate
  tidssone: string
  stillinger: readonly StaffCategory[]
  /** Navnet på statusen en aktivitet gir dem den gjelder (§12.3). */
  statusnavn: (id: string) => string
  /** Kontoen til den innloggede: «deg» i stedet for navnet. */
  meg: string | null
}

type G = Aktivitetstekstgrunnlag

// --- Innholdet i en rad eller en forekomst ---------------------------------------------------

/** Det en aktivitet inneholder, for en rad eller for en forekomst som er endret for seg. */
interface Innhold extends Aktivitetsinndata {
  kategorinavn: string
}

/** Innholdet i raden, eller i forekomsten med den opprinnelige datoen når den er endret for seg. */
function innhold(s: Aktivitetsserie, opprinnelig?: IsoDate): Innhold {
  const u = opprinnelig ? endring(s, opprinnelig) : undefined
  if (u && opprinnelig) return { ...utkastFraSerie(s, opprinnelig), regel: null, kategorinavn: (u.kategori ?? s.kategori).navn }
  return { kategori: s.kategori.nokkel, tittel: s.tittel, beskrivelse: s.beskrivelse, start: s.start, dager: s.dager, fra: s.fra, til: s.til, regel: s.regel, malgruppe: s.malgruppe, kategorinavn: s.kategori.navn }
}

const HELE_DAGEN = 'Hele dagen'

/** «Hver uke på tirsdag», «12. jan.» eller «12.–14. jan.». */
function naartekst(a: Innhold, g: G): string {
  if (a.regel) return `${beskrivGjentakelse(a.start, a.regel)}${a.dager > 1 ? ` (${a.dager} dager)` : ''}`
  return datospenn(a.start, addDays(a.start, a.dager - 1), g.iDag)
}

const tidtekst = (a: Innhold): string => (a.fra !== null && a.til !== null ? formatRange({ start: a.fra, end: a.til }) : HELE_DAGEN)

const gjeldertekst = (a: Innhold, g: G): string => `${malgruppetekst(a.malgruppe, g.stillinger)}${a.malgruppe.synlig ? ', synlig for alle' : ''}`

/**
 * Feltene i en aktivitet: navnet i historikken, teksten som vises, og verdien de sammenlignes på (teksten når
 * den ikke er oppgitt). En tom tekst betyr at feltet ikke har noe å vise («ingen»).
 */
interface Felt {
  navn: string
  tekst: (a: Innhold, g: G) => string
  verdi?: (a: Innhold) => unknown
  /** Vises bare som «… er endret»: innholdet er for langt for en linje. */
  bareEndret?: true
}

const FELT: readonly Felt[] = [
  { navn: 'Tittel', tekst: (a) => `«${a.tittel}»` },
  { navn: 'Kategori', tekst: (a) => a.kategorinavn, verdi: (a) => a.kategori },
  { navn: 'Når', tekst: naartekst, verdi: (a) => [a.start, a.dager, a.regel] },
  { navn: 'Klokkeslett', tekst: tidtekst },
  { navn: 'Gjelder', tekst: gjeldertekst, verdi: (a) => ({ ...a.malgruppe, status: undefined }) },
  { navn: 'Gir status', tekst: (a, g) => (a.malgruppe.status ? g.statusnavn(a.malgruppe.status) : ''), verdi: (a) => a.malgruppe.status ?? null },
  { navn: 'Beskrivelse', tekst: (a) => a.beskrivelse ?? '', bareEndret: true },
]

const INGEN = 'ingen'

/** En stabil tekst for sammenligningen, uavhengig av rekkefølgen på nøklene. */
function stabil(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stabil).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${k}:${stabil(x)}`)
      .join(',')}}`
  return JSON.stringify(v ?? null)
}

/** Feltene som er ulike, som «Tittel: «Fagmøte» → «Fagråd»». */
function feltlinjer(a: Innhold, b: Innhold, g: G): string[] {
  return FELT.flatMap((f) => {
    const verdi = f.verdi ?? ((x: Innhold) => f.tekst(x, g))
    if (stabil(verdi(a)) === stabil(verdi(b))) return []
    const [fra, til] = [f.tekst(a, g), f.tekst(b, g)]
    // Den samme teksten for to ulike verdier (to utvalg med like mange personer): da sier linjen bare at den er endret.
    return [f.bareEndret || fra === til ? `${f.navn} er endret` : `${f.navn}: ${fra || INGEN} → ${til || INGEN}`]
  })
}

// --- Aktiviteten slik den sto ---------------------------------------------------------------------

const radensSlutt = (s: Aktivitetsserie): IsoDate => (s.regel ? (s.slutt ?? '9999-12-31') : addDays(s.start, s.dager - 1))

/** Segmentene i bildet (uten forekomstene som står for seg selv), i rekkefølge. */
const segmenter = (bilde: Aktivitetsbilde): Aktivitetsserie[] => bilde.filter((s) => !s.opprinnelig).sort((a, b) => (segmentetsFra(a) < segmentetsFra(b) ? -1 : 1))

/** Raden som står for aktiviteten i et bilde: delen som gjelder i dag eller er den neste, ellers den siste. */
export function gjeldendeRad(bilde: Aktivitetsbilde, iDag: IsoDate): Aktivitetsserie | undefined {
  const s = segmenter(bilde)
  const alle = s.length ? s : [...bilde]
  return alle.find((x) => radensSlutt(x) >= iDag) ?? alle[alle.length - 1]
}

export const FANTES_IKKE = 'Aktiviteten fantes ikke'

export interface Bildetekst {
  tittel: string
  detaljer: string[]
}

/** Aktiviteten slik den sto: tittelen, og når, klokkeslettet, hvem den gjaldt og det som ellers skiller den ut. */
export function bildetekst(bilde: Aktivitetsbilde, g: G): Bildetekst {
  const s = gjeldendeRad(bilde, g.iDag)
  if (!s) return { tittel: FANTES_IKKE, detaljer: [] }
  const a = innhold(s)
  const deler = segmenter(bilde).length
  const unntak = bilde.flatMap((x) => x.unntak)
  const antall = (art: 'slettet' | 'endret') => unntak.filter((u) => u.art === art).length
  return {
    tittel: s.tittel,
    detaljer: [
      naartekst(a, g),
      tidtekst(a),
      gjeldertekst(a, g),
      a.malgruppe.status ? `Gir statusen ${g.statusnavn(a.malgruppe.status)}` : null,
      deler > 1 ? `${deler} deler` : null,
      antall('slettet') ? flertall(antall('slettet'), 'forekomst slettet', 'forekomster slettet') : null,
      antall('endret') ? flertall(antall('endret'), 'forekomst endret for seg', 'forekomster endret for seg') : null,
    ].filter((x): x is string => !!x),
  }
}

// --- Det en hendelse endret -----------------------------------------------------------------------

const TILSTAND: Record<Forekomsttilstand, string> = { folger: 'følger serien', slettet: 'slettet', endret: 'endret for seg' }

/** Så mange forekomster nevnes hver for seg; resten telles (en serie uten slutt gir aldri en endeløs liste). */
export const MAKS_FOREKOMSTER = 5

const eierident = (s: Aktivitetsserie): string => (s.eier ? `${s.eier.id}:${s.eier.som ?? ''}` : '')

/** Det forekomstene i raden gikk fra og til: «Forekomsten 12. jan. er slettet». */
function forekomstlinjer(a: Aktivitetsserie, b: Aktivitetsserie, g: G): string[] {
  const da = new Map(a.unntak.map((u) => [u.dato, u] as const))
  const naa = new Map(b.unntak.map((u) => [u.dato, u] as const))
  const linjer = [...new Set([...da.keys(), ...naa.keys()])].sort().flatMap((dato) => {
    const [x, y] = [da.get(dato), naa.get(dato)]
    // En identitet som er brukt opp, står som en egen rad: den nevnes der.
    if (x?.art === 'utlost' || y?.art === 'utlost' || stabil(x ?? null) === stabil(y ?? null)) return []
    const hvilken = `Forekomsten ${kortDato(dato, g.iDag)}`
    if (!y) return [`${hvilken} følger serien igjen`]
    if (y.art === 'slettet') return [`${hvilken} er slettet`]
    const felt = feltlinjer(x?.art === 'endret' ? innhold(a, dato) : { ...innhold(b), start: dato, regel: null }, innhold(b, dato), g)
    return [`${hvilken} er endret for seg${felt.length ? ` (${felt.join(', ')})` : ''}`]
  })
  if (linjer.length <= MAKS_FOREKOMSTER) return linjer
  return [...linjer.slice(0, MAKS_FOREKOMSTER), `${flertall(linjer.length - MAKS_FOREKOMSTER, 'forekomst', 'forekomster')} til er endret`]
}

/**
 * Det som skiller to bilder av aktiviteten, som korte linjer: feltene som er endret, forekomstene som er slettet,
 * endret for seg eller tilbake i serien, og delene som er kommet til eller borte. Tom når et av bildene er tomt
 * (da er aktiviteten opprettet eller slettet, og det sier hendelsen selv).
 */
export function endringslinjer(foer: Aktivitetsbilde, etter: Aktivitetsbilde, g: G): string[] {
  if (!foer.length || !etter.length) return []
  const A = new Map(foer.map((s) => [s.id, s] as const))
  const B = new Map(etter.map((s) => [s.id, s] as const))
  const linjer: string[] = []
  for (const b of etter) {
    const a = A.get(b.id)
    if (a) {
      linjer.push(...feltlinjer(innhold(a), innhold(b), g))
      if (eierident(a) !== eierident(b)) linjer.push('Eierskapet er overført')
      // Slutten på en del som er delt, følger av delen som begynner dagen etter: den nevnes der.
      const delt = b.slutt !== null && etter.some((x) => !A.has(x.id) && !x.opprinnelig && segmentetsFra(x) === addDays(b.slutt!, 1))
      if (a.slutt !== b.slutt && !delt) linjer.push(b.slutt ? `Siste dag er ${kortDato(b.slutt, g.iDag)}` : 'Serien har ikke lenger en siste dag')
      linjer.push(...forekomstlinjer(a, b, g))
    } else if (b.opprinnelig) {
      linjer.push(`Forekomsten ${kortDato(b.opprinnelig, g.iDag)} står for seg selv${b.start === b.opprinnelig ? '' : `, ${kortDato(b.start, g.iDag)}`}`)
    } else {
      // En ny del: sammenlignet med delen den er skilt ut fra.
      const fra = segmentetsFra(b)
      const kilde = segmenter(foer).find((x) => segmentetsFra(x) <= fra && radensSlutt(x) >= fra)
      const felt = kilde ? feltlinjer(innhold(kilde), innhold(b), g) : []
      if (kilde && eierident(kilde) !== eierident(b)) felt.push('ny eier')
      linjer.push(`Fra ${kortDato(fra, g.iDag)}: ${felt.length ? felt.join(', ') : 'en egen del'}`)
    }
  }
  for (const a of foer) {
    if (B.has(a.id)) continue
    linjer.push(a.opprinnelig ? `Forekomsten ${kortDato(a.start, g.iDag)}, som sto for seg selv, er fjernet` : `Delen fra ${kortDato(segmentetsFra(a), g.iDag)} er fjernet`)
  }
  return linjer.map(setning)
}

// --- Hvem, hva og når ---------------------------------------------------------------------------

export type Aktivitetsverb = 'opprettet' | 'endret' | 'slettet' | 'gjenopprettet' | 'overfort' | 'angret' | 'gjortOm' | 'angretEllerGjortOm' | 'folger'

const VERB: Record<Aktivitetsverb, string> = {
  opprettet: 'Opprettet',
  endret: 'Endret',
  slettet: 'Slettet',
  gjenopprettet: 'Gjenopprettet',
  overfort: 'Eierskapet overført',
  angret: 'Angret',
  gjortOm: 'Gjort om',
  angretEllerGjortOm: 'Angret eller gjort om',
  folger: 'Satt tilbake i serien',
}

/**
 * Om en føring med handlingen `angret` angret eller gjorde om: loggen sier bare at den snudde en tidligere føring.
 * Snudde den føringen rett før, er det en angring, og en angring av en angring er «gjort om». Ellers er det ikke kjent.
 */
function angreverb(versjoner: readonly Aktivitetsversjon[], i: number): Aktivitetsverb {
  const [denne, forrige] = [versjoner[i]?.rad, versjoner[i + 1]?.rad]
  if (!denne || !forrige || !sammeBilde(denne.etter ?? [], forrige.foer ?? [])) return 'angretEllerGjortOm'
  if (forrige.handling !== 'angret') return 'angret'
  const snudd = angreverb(versjoner, i + 1)
  return snudd === 'angret' ? 'gjortOm' : snudd === 'gjortOm' ? 'angret' : 'angretEllerGjortOm'
}

/**
 * Hva hendelsen var. En føring som står for seg, sier det selv (en gjenoppretting, en overføring, en angring);
 * ellers avgjør det aktiviteten gikk fra og til. `versjoner` er alle, nyest først (for angringene).
 */
export function hendelsesverb(h: Aktivitetshendelse, versjoner: readonly Aktivitetsversjon[]): Aktivitetsverb {
  const rad = h.ledd.length === 1 ? h.etter.rad : undefined
  if (rad?.gjenoppretting) return 'gjenopprettet'
  if (rad?.handling === 'overfort') return 'overfort'
  if (rad?.handling === 'angret') return angreverb(versjoner, versjoner.indexOf(h.etter))
  if (!h.foer.bilde.length && h.etter.bilde.length) return 'opprettet'
  if (h.foer.bilde.length && !h.etter.bilde.length) return 'slettet'
  if (rad?.handling === 'gjenopprettet') return 'folger'
  return 'endret'
}

/** Den som gjorde endringen: «deg», navnet, eller at kontoen er slettet. */
export const hvem = (rad: Pick<Aktivitetsloggrad, 'aktor'> | undefined, g: G): string =>
  !rad?.aktor ? 'en slettet konto' : rad.aktor.id === g.meg ? 'deg' : (rad.aktor.navn ?? 'en ukjent konto')

/** «Endret», «Gjort om»: hva hendelsen var, uten hvem. */
export const verbtekst = (verb: Aktivitetsverb): string => VERB[verb]

/** «Endret av Kari Nordmann», «Gjenopprettet av deg». */
export const handlingstekst = (verb: Aktivitetsverb, rad: Pick<Aktivitetsloggrad, 'aktor'> | undefined, g: G): string => `${VERB[verb]} av ${hvem(rad, g)}`

/** Ett ledd i en sammenslått hendelse, som en hendelse for seg: føringen, og aktiviteten rett før den. */
export const leddhendelse = (ledd: Aktivitetsversjon, foer: Aktivitetsversjon): Aktivitetshendelse => ({ foer, etter: ledd, ledd: [ledd], uendret: sammeBilde(foer.bilde, ledd.bilde) })

/** Tidspunktet for en hendelse; for flere føringer slått sammen: fra den første til den siste. */
export function hendelsestid(h: Pick<Aktivitetshendelse, 'ledd'>, g: G): string {
  const forste = h.ledd[0]?.rad?.tid
  const siste = h.ledd[h.ledd.length - 1]?.rad?.tid
  return siste ? tidsrom(forste ?? siste, siste, g.tidssone) : ''
}

// --- Den samlede endringshistorikken ----------------------------------------------------------------

/**
 * Hva hendelsen er i den samlede endringshistorikken (filteret «opprettelser, endringer, slettinger og
 * gjenopprettinger»): en gjenoppretting sier det selv, ellers avgjør det aktiviteten gikk fra og til.
 */
export function oversiktsart(verb: Aktivitetsverb, h: Pick<Aktivitetshendelse, 'foer' | 'etter'>): Oversiktsart {
  if (verb === 'gjenopprettet' || verb === 'folger') return 'gjenopprettet'
  if (!h.foer.bilde.length) return 'opprettet'
  return h.etter.bilde.length ? 'endret' : 'slettet'
}

/** Datoene en endring gjelder: «12. jan.», «12.–14. jan.», og «fra 12. jan.» for en serie uten slutt. */
export function gjelderdatoer(spenn: readonly Datospenn[], iDag: IsoDate): string | null {
  const s = samletSpenn(spenn)
  if (!s) return null
  return s.til === null ? `fra ${kortDato(s.fra, iDag)}` : datospenn(s.fra, s.til, iDag)
}

// --- Forhåndsvisningen av en gjenoppretting -------------------------------------------------------

/** Det brukeren gjenoppretter: hele aktiviteten, eller én forekomst. */
export type Gjenopprettingsvalg = { slag: 'hele' } | { slag: 'forekomst'; forekomst: Forekomstendring }

export const valgnokkel = (v: Gjenopprettingsvalg): string => (v.slag === 'hele' ? 'hele' : `${v.forekomst.serie}:${v.forekomst.dato}`)

/**
 * Valgene forhåndsvisningen tilbyr, i rekkefølge: hele aktiviteten når den kan settes tilbake, og forekomstene som
 * er ulike, de kommende først og høyst `MAKS_FOREKOMSTER`. `flere` er antallet forekomster som ikke fikk plass.
 */
export function gjenopprettingsvalg(m: Aktivitetsgjenoppretting, iDag: IsoDate): { valg: Gjenopprettingsvalg[]; flere: number } {
  const kommende = (e: Forekomstendring) => (e.dato >= iDag ? 0 : 1)
  const forekomster = [...m.forekomster].sort((a, b) => kommende(a) - kommende(b) || (a.dato < b.dato ? -1 : 1))
  const vist = forekomster.slice(0, MAKS_FOREKOMSTER)
  return {
    valg: [...(m.hele ? [{ slag: 'hele' as const }] : []), ...vist.map((forekomst) => ({ slag: 'forekomst' as const, forekomst }))],
    flere: forekomster.length - vist.length,
  }
}

/** «Hele aktiviteten, slik den var», «Bare forekomsten 12. jan. (følger serien igjen)». */
export function valgtekst(v: Gjenopprettingsvalg, m: Pick<Aktivitetsgjenoppretting, 'slettet'>, g: G): string {
  if (v.slag === 'hele') return m.slettet ? 'Hele aktiviteten, slik den sto da den ble slettet' : 'Hele aktiviteten, slik den var'
  const e = v.forekomst
  const blir = e.da === 'folger' ? 'følger serien igjen' : e.da === 'slettet' ? 'slettes, som den var' : 'endres for seg, som den var'
  return `Bare forekomsten ${kortDato(e.dato, g.iDag)} (${blir})`
}

/** Tittelen på forhåndsvisningen. */
export const gjenopprettingstittel = (v: Gjenopprettingsvalg, m: Pick<Aktivitetsgjenoppretting, 'slettet'>): string =>
  v.slag === 'forekomst' ? 'Gjenopprett forekomsten?' : m.slettet ? 'Gjenopprett den slettede aktiviteten?' : 'Gjenopprett aktiviteten?'

/** Meldingen etter en gjenoppretting: «Fagmøte er gjenopprettet.», «Fagmøte 12. jan. er gjenopprettet.». */
export const gjenopprettingsmelding = (v: Gjenopprettingsvalg, tittel: string, g: G): string =>
  `${tittel}${v.slag === 'forekomst' ? ` ${kortDato(v.forekomst.dato, g.iDag)}` : ''} er gjenopprettet.`

/** Det som endres når valget gjenopprettes: fra slik aktiviteten står nå, til slik den var. */
export function gjenopprettingslinjer(v: Gjenopprettingsvalg, versjon: Aktivitetsbilde, naa: Aktivitetsbilde, g: G): string[] {
  if (v.slag === 'hele') return endringslinjer(naa, versjon, g)
  const e = v.forekomst
  const [n, d] = [naa.find((s) => s.id === e.serie), versjon.find((s) => s.id === e.serie)]
  const felt = e.da === 'endret' && n && d ? feltlinjer(e.naa === 'endret' ? innhold(n, e.dato) : { ...innhold(n), start: e.dato, regel: null }, innhold(d, e.dato), g) : []
  return [`Forekomsten ${kortDato(e.dato, g.iDag)}: ${TILSTAND[e.naa]} → ${TILSTAND[e.da]}`, ...felt].map(setning)
}

export const EIERSKAP_ENDRET = 'Eierskapet er overført etter denne versjonen. Hele aktiviteten kan derfor ikke settes tilbake til den; en gjenoppretting endrer aldri eierskapet.'

/**
 * Konsekvensene brukeren skal se før gjenopprettingen bekreftes (#957 §8 og §10): at en slettet aktivitet kommer
 * tilbake for dem den gjaldt, og hva som skjer med statusen aktiviteten gir. Egne statuser, «Slå av for meg» og
 * rekkefølgen mellom aktiviteter står alltid (§12.3); databasen stemmer av statusene når kommandoen er lagret.
 */
export function konsekvenslinjer(v: Gjenopprettingsvalg, versjon: Aktivitetsbilde, naa: Aktivitetsbilde, g: G): string[] {
  const linjer: string[] = []
  const [da, na] = [statusFraBilde(versjon), statusFraBilde(naa)]
  const STAAR = 'En egen status, og «Slå av for meg», står som de er.'
  if (v.slag === 'forekomst') {
    if (da || na) linjer.push(`Statusen aktiviteten gir, følger forekomsten. ${STAAR}`)
    return linjer
  }
  if (!naa.length) linjer.push('Aktiviteten vises igjen for dem den gjaldt, med den samme eieren.')
  if (da && da !== na) linjer.push(`De aktiviteten gjelder, får igjen statusen ${g.statusnavn(da)} de dagene den varer. ${STAAR}`)
  else if (da) linjer.push(`Statusen ${g.statusnavn(da)}, som aktiviteten gir, følger dagene og målgruppen fra versjonen. ${STAAR}`)
  if (na && na !== da) linjer.push(`Statusen ${g.statusnavn(na)}, som aktiviteten gir nå, tas bort der den kom fra aktiviteten.`)
  return linjer
}
