/**
 * Tekstene i endringshistorikken (#957, docs/personal-design.md §4): hva en
 * registrering var, hva som skjedde med den, hvem som gjorde det, og hva en
 * gjenoppretting gjelder. Bare tekst: ingenting her regner historikken
 * (`@delt/personal/historikk`) eller henter noe.
 *
 * Hvem og når skrives som i infoknappen i statusboblen (`statusopphav.ts`,
 * #955), så de to stedene aldri sier det ulikt.
 */
import { datospenn, kortDato } from '@delt/personal/forlop'
import type { Aktor, Celletilstand, Gjenopprettingsomfang, Handling, Hendelse, Oversiktsart, Oversiktshendelse, Registrering, Versjon } from '@delt/personal/historikk'
import { datoliste, opplysninger, opplysningstekst, somSpenn, spenntekst } from '@delt/personal/perioder'
import { beskrivSerie } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { formatRange } from '@delt/personal/dates'
import type { Opphavsrad } from '../kalender/api'
import { liste } from '../kalender/meldingstekst'
import { opphavstekst, opphavstid, type Opphavsvalg } from '../kalender/statusopphav'

/** Det tekstene trenger av kalenderen: navnene, og hvem «deg» er. */
export interface Tekstgrunnlag extends Opphavsvalg {
  /** Statusens navn slik reglene for datoen har det. */
  statusnavn: (status: string, dato: IsoDate) => string
  iDag: IsoDate
  tidssone: string
}

const liten = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1)

export const INGEN_REGISTRERING = 'Ingen registrering'

/** Hvem eller hva en handling kom fra, i formen infoknappen bruker (#955). */
export function opphavsrad(h: Pick<Handling, 'kl' | 'aktor' | 'art' | 'opphav'>, aktorer: readonly Aktor[], medarbeider: string): Opphavsrad {
  const a = h.aktor === undefined ? undefined : aktorer[h.aktor]
  const hvem = a ? { ...(a.medarbeider ? { medarbeider: a.medarbeider } : {}), ...(a.navn ? { navn: a.navn } : {}), ...(a.rolle ? { rolle: a.rolle } : {}) } : {}
  // En automatisk endring: opphavet (vaktfordelingen med den som publiserte, et avsluttet medlemskap med den som
  // avsluttet), ellers systemet.
  if (h.opphav) return { kl: h.kl, slag: h.opphav, ...(h.opphav === 'fordeling' || h.opphav === 'medlemskap' || h.opphav === 'vaktforesporsel' ? hvem : {}) }
  if (h.art === 'automatisk') return { kl: h.kl, slag: 'system' }
  if (!a) return { kl: h.kl, slag: 'ukjent' }
  return { kl: h.kl, slag: a.medarbeider === medarbeider ? 'egen' : 'planlegger', ...hvem }
}

/** Hva som skjedde med registreringen i hendelsen, sett fra før og etter. */
export type Hendelsesverb = 'lagt_inn' | 'endret' | 'fjernet' | 'flyttet'

export function hendelsesverb(foer: Pick<Versjon, 'registrering'>, etter: Pick<Versjon, 'registrering' | 'flyttet'>): Hendelsesverb {
  if (!etter.registrering) return 'fjernet'
  if (etter.flyttet) return 'flyttet'
  return foer.registrering ? 'endret' : 'lagt_inn'
}

const VERB: Record<Hendelsesverb, string> = {
  lagt_inn: 'Lagt inn',
  endret: 'Endret',
  fjernet: 'Fjernet',
  flyttet: 'Flyttet',
}

/** Merket for hva slags hendelse det er, når den ikke er en vanlig manuell endring. */
export function hendelsesmerke(h: Pick<Handling, 'art' | 'motpart'>): string | null {
  if (h.art === 'gjenoppretting') return 'Gjenoppretting'
  if (h.art === 'publisering') return 'Publisering'
  if (h.art === 'tilbaketrekking') return 'Tilbaketrekking'
  if (h.motpart) return h.motpart.retning === 'bytte' ? 'Vaktbytte' : 'Vaktovertakelse'
  return h.art === 'automatisk' ? 'Automatisk' : null
}

/** «Vakten gikk til Kari», «Overtatt fra Ola», «Byttet med Kari». */
function motpartstekst(m: NonNullable<Handling['motpart']>, g: Tekstgrunnlag): string {
  const navn = liste(m.medarbeidere.map((id) => (id === g.meg ? 'deg' : (g.navnFor(id) ?? 'en kollega'))))
  return m.retning === 'til' ? `Vakten gikk til ${navn}` : m.retning === 'fra' ? `Overtatt fra ${navn}` : `Byttet med ${navn}`
}

/**
 * Hva som skjedde og hvem som gjorde det, som en setning uten punktum:
 * «Lagt inn av Kari selv», «Endret automatisk fra en aktivitet»,
 * «Gjenopprettet av deg til slik det sto 12. des. 2026, 09:15»,
 * «Publisert av Ola (vaktplanansvarlig)».
 */
export function handlingstekst(h: Handling, verb: Hendelsesverb, aktorer: readonly Aktor[], medarbeider: string, g: Tekstgrunnlag): string {
  const hvem = liten(opphavstekst(opphavsrad(h, aktorer, medarbeider), g))
  const deler: string[] = []
  switch (h.art) {
    case 'gjenoppretting': {
      // Henvisningen til tilstanden som ble valgt (`personal.gjenopprettinger`).
      const t = h.gjenoppretting
      deler.push(`Gjenopprettet ${hvem}${t ? ` til slik det sto ${t.foer ? 'før ' : ''}${opphavstid(t.tilstand, g.tidssone)}` : ''}`)
      break
    }
    case 'publisering':
      deler.push(h.opphav === 'fordeling' ? `${VERB[verb]} ${hvem}` : `Publisert ${hvem}`)
      break
    case 'tilbaketrekking':
      deler.push(`Publiseringen ble trukket tilbake ${hvem}`)
      break
    default:
      deler.push(`${VERB[verb]} ${hvem}`)
  }
  if (h.motpart) deler.push(motpartstekst(h.motpart, g))
  return deler.join('. ')
}

/** Fra–til for to tidspunkt: «14. des. 2026, 09:12–09:15», og bare ett når de vises likt. */
export function tidsrom(forste: string, siste: string, tidssone: string): string {
  const a = opphavstid(forste, tidssone)
  const b = opphavstid(siste, tidssone)
  if (a === b) return b
  const kl = new Intl.DateTimeFormat('nb-NO', {
    timeStyle: 'short',
    timeZone: tidssone,
  })
  const dag = new Intl.DateTimeFormat('nb-NO', {
    dateStyle: 'medium',
    timeZone: tidssone,
  })
  const sammeDag = dag.format(new Date(forste)) === dag.format(new Date(siste))
  return sammeDag ? `${dag.format(new Date(siste))}, ${kl.format(new Date(forste))}–${kl.format(new Date(siste))}` : `${a}–${b}`
}

/** Tidspunktet for en hendelse; for flere handlinger slått sammen: fra den første til den siste. */
export function hendelsestid(h: Pick<Hendelse, 'ledd'>, tidssone: string): string {
  const forste = h.ledd[0]?.handling?.kl
  const siste = h.ledd[h.ledd.length - 1]?.handling?.kl
  return siste ? tidsrom(forste ?? siste, siste, tidssone) : ''
}

/** Datoene en registrering gjelder: «4.–17. jan.», «fra 4. jan., inntil videre». */
export const registreringsdatoer = (r: Pick<Registrering, 'fra' | 'til' | 'apen'>, iDag: IsoDate): string =>
  r.apen ? `fra ${kortDato(r.fra, iDag)}, inntil videre` : datospenn(r.fra, r.til, iDag)

export interface Registreringstekst {
  /** «Ferie 4.–17. jan.», eller «Ingen registrering». */
  tittel: string
  /** Klokkeslettet, merknaden, gjentakelsen, unntakene og det andre som hører til, hver for seg. */
  detaljer: string[]
}

/** En registrering slik historikken viser den. */
export function registreringstekst(r: Registrering | null, g: Tekstgrunnlag): Registreringstekst {
  if (!r) return { tittel: INGEN_REGISTRERING, detaljer: [] }
  const detaljer: string[] = []
  if (r.gjentakelse) detaljer.push(`Gjentas: ${liten(beskrivSerie(r.gjentakelse, r.fra))}`)
  const o = opplysningstekst(opplysninger(r.dager), { fra: r.fra, ...(r.apen ? {} : { til: r.til }) }, g.iDag)
  if (o.tid) detaljer.push(`Kl. ${o.tid}`)
  if (o.merknad) detaljer.push(`Merknad: ${o.merknad}`)
  if (r.unntak.length) detaljer.push(`Unntatt: ${datoliste(r.unntak, g.iDag)}`)
  const laast = r.dager.filter((d) => d.laast).map((d) => d.dato)
  if (laast.length) detaljer.push(laast.length === r.dager.length ? 'Låst' : `Låst: ${datoliste(laast, g.iDag)}`)
  if (r.aktivitet) detaljer.push('Fra en felles aktivitet')
  if (r.fritak) detaljer.push('Med administrativt vaktfritak')
  return {
    tittel: `${g.statusnavn(r.status, r.fra)} ${registreringsdatoer(r, g.iDag)}`,
    detaljer,
  }
}

/** Valget av omfang i forhåndsvisningen (#957 §5–7), med de konkrete datoene der de finnes. */
export function omfangstekst(omfang: Gjenopprettingsomfang, maal: Registrering | null, naa: Registrering | null, dato: IsoDate, iDag: IsoDate): string {
  const r = maal ?? naa
  switch (omfang) {
    case 'dag':
      return 'Gjenopprett bare denne dagen'
    case 'forekomst':
      return 'Gjenopprett bare denne forekomsten'
    case 'periode':
      return `Gjenopprett hele perioden${r ? ` (${registreringsdatoer(r, iDag)})` : ''}`
    case 'fremtidige':
      return `Gjenopprett denne og fremtidige forekomster (fra ${kortDato(dato > iDag ? dato : iDag, iDag)})`
    case 'gjentakelse':
      return `Gjenopprett hele gjentakelsen (fra ${kortDato(iDag, iDag)})`
  }
}

/** Tittelen på forhåndsvisningen: «Gjenopprett tidligere status?», «Gjenopprett ferie 4.–17. jan.?». */
export function gjenopprettingstittel(omfang: Gjenopprettingsomfang, maal: Registrering | null, g: Tekstgrunnlag): string {
  if (!maal) return 'Gjenopprett til ingen registrering?'
  if (omfang === 'dag' || omfang === 'forekomst') return 'Gjenopprett tidligere status?'
  const navn = g.statusnavn(maal.status, maal.fra).toLowerCase()
  if (omfang === 'periode') return `Gjenopprett ${navn} ${registreringsdatoer(maal, g.iDag)}?`
  return `Gjenopprett gjentakelsen av ${navn}?`
}

/** Teksten i angrelisten og meldingen etter en gjenoppretting. */
export function gjenopprettingsmelding(omfang: Gjenopprettingsomfang, maal: Registrering | null, dato: IsoDate, g: Tekstgrunnlag): string {
  if (!maal) return `Gjenopprettet: ingen registrering ${kortDato(dato, g.iDag)}`
  const navn = g.statusnavn(maal.status, maal.fra)
  if (omfang === 'dag' || omfang === 'forekomst') return `Gjenopprettet: ${navn} ${kortDato(dato, g.iDag)}`
  if (omfang === 'periode') return `Gjenopprettet: ${navn} ${registreringsdatoer(maal, g.iDag)}`
  return `Gjenopprettet: gjentakelsen av ${navn.toLowerCase()}`
}

/** En celle i oversikten: «Hjemmekontor», med klokkeslettet og merknaden når den har dem. */
export function celletekst(c: Celletilstand | undefined, dato: IsoDate, g: Tekstgrunnlag): string {
  if (!c) return INGEN_REGISTRERING.toLowerCase()
  const ekstra = [c.tid ? `kl. ${formatRange(c.tid)}` : null, c.merknad ? `«${c.merknad}»` : null].filter(Boolean)
  return `${g.statusnavn(c.status, dato)}${ekstra.length ? ` (${ekstra.join(', ')})` : ''}`
}

/** Én linje i en hendelse i oversikten: det dagene gikk fra og til, og datoene det gjelder. */
export interface Oversiktslinje {
  foer: string
  etter: string
  datoer: IsoDate[]
}

/** Dagene i hendelsen samlet etter hva de gikk fra og til, i datorekkefølge. */
export function oversiktslinjer(h: Pick<Oversiktshendelse, 'dager'>, g: Tekstgrunnlag): Oversiktslinje[] {
  const ut = new Map<string, Oversiktslinje>()
  for (const d of h.dager) {
    const foer = celletekst(d.foer, d.dato, g)
    const etter = celletekst(d.etter, d.dato, g)
    const nokkel = `${foer}|${etter}`
    const linje = ut.get(nokkel) ?? { foer, etter, datoer: [] }
    linje.datoer.push(d.dato)
    ut.set(nokkel, linje)
  }
  return [...ut.values()]
}

export const OVERSIKTSART: Record<Oversiktsart, string> = {
  opprettet: 'Opprettet',
  endret: 'Endret',
  slettet: 'Slettet',
  gjenopprettet: 'Gjenopprettet',
}

/** Så mange linjer av en hendelse i oversikten vises før resten samles i «og N til». */
export const MAKS_OVERSIKTSLINJER = 4

/** Hvem som gjorde en hendelse i oversikten: «av deg», «automatisk fra en aktivitet», «publisert av Ola (vaktplanansvarlig)». */
export function oversiktshvem(h: Pick<Oversiktshendelse, 'kl' | 'aktor' | 'art' | 'opphav' | 'medarbeider' | 'motpart'>, aktorer: readonly Aktor[], g: Tekstgrunnlag): string {
  const hvem = liten(opphavstekst(opphavsrad(h, aktorer, h.medarbeider), g))
  const forst = h.art === 'publisering' && h.opphav !== 'fordeling' ? `publisert ${hvem}` : h.art === 'tilbaketrekking' ? `publiseringen trukket tilbake ${hvem}` : hvem
  return h.motpart ? `${forst}. ${motpartstekst(h.motpart, g)}` : forst
}

/** Datoene som tekst, med høyst `maks` spenn: en gjentakelse uten slutt gir aldri en endeløs liste. */
export function kortDatoliste(datoer: readonly IsoDate[], iDag: IsoDate, bro?: (dato: IsoDate) => boolean, maks = 6): string {
  const spenn = somSpenn(datoer, bro)
  if (spenn.length <= maks) return spenntekst(spenn, iDag)
  const vist = spenn.slice(0, maks)
  const siste = vist[vist.length - 1]!.til
  const resten = new Set(datoer.filter((d) => d > siste)).size
  return `${spenntekst(vist, iDag)} og ${resten === 1 ? '1 dag' : `${resten} dager`} til`
}
