import { INGEN_SIKKERHETSMARGIN } from './thcRegelsett'
import { dagerMellom, lesTall } from './thcTall'
import type { BeUrinFellesmodell } from './beUrinModell'

/**
 * Det modulen for benzoylekgonin i urin (`docs/benzoylekgonin-urin.md`) gjør
 * med inndataene før profilene vurderes (`beUrinProfiler.ts`): skjemaet,
 * kontrollen av feltene og prøvene, kvotienten
 * Q = kvotientfaktor · benzoylekgonin / kreatinin, og korreksjonen for
 * måleusikkerheten, R_korr = R_målt · exp(z · √(2 · (CV_BE² + CV_kreatinin²))),
 * z = Φ⁻¹(1 − margin).
 *
 * Alt klinisk står i modellen ({@link BeUrinFellesmodell}); her står bare
 * fremgangsmåten.
 */

/* --- Inndataene ------------------------------------------------------------ */

/** En prøve slik den tastes. */
export interface BeUrinProve {
  benzoylekgonin: string
  kreatinin: string
  /** ISO-dato fra datofeltet: «2026-07-04». */
  dato: string
}

export interface BeUrinInndata {
  forrige: BeUrinProve
  denne: BeUrinProve
  sikkerhetsmargin: number
  /**
   * Prøvene før forrige prøve, til den samlede vurderingen. Den er med så
   * snart det er lagt til en tidligere prøve, og bare da.
   */
  tidligere: BeUrinProve[]
}

/** Feltene i en prøve. */
export type BeUrinFelt = keyof BeUrinProve

export function tomBeUrinProve(): BeUrinProve {
  return { benzoylekgonin: '', kreatinin: '', dato: '' }
}

/** Et tomt skjema, med modellens standardmargin. */
export function tomBeUrinInndata(m: BeUrinFellesmodell): BeUrinInndata {
  return {
    forrige: tomBeUrinProve(),
    denne: tomBeUrinProve(),
    sikkerhetsmargin: m.standard_sikkerhetsmargin,
    tidligere: [],
  }
}

/**
 * Skjemaet slik det ble tatt vare på over en oppdatering av appen. Fra før
 * #576 kunne det ha tidligere prøver med den samlede vurderingen slått av
 * (`samletVurdering: false`); de var ikke med i fortolkningen, og tas derfor
 * ikke med nå heller, der hver tidligere prøve er med. `undefined` når det
 * lagrede ikke er et skjema.
 */
export function lesBevartBeUrinInndata(lagret: unknown): BeUrinInndata | undefined {
  if (!lagret || typeof lagret !== 'object' || Array.isArray(lagret)) return undefined
  const { samletVurdering, ...inndata } = lagret as BeUrinInndata & { samletVurdering?: unknown }
  if (!Array.isArray(inndata.tidligere)) return undefined
  return samletVurdering === false ? { ...inndata, tidligere: [] } : inndata
}

/** Sant for en ekte kalenderdato på formen datofeltet gir. */
export function erGyldigDato(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const tid = Date.parse(iso)
  return Number.isFinite(tid) && new Date(tid).toISOString().slice(0, 10) === iso
}

/**
 * Det som er galt med verdien i ett felt, kort, til å stå ved feltet; `null`
 * når feltet er tomt eller gyldig. Et tomt felt er ikke en feil: skjemaet er
 * bare ikke ferdig utfylt.
 */
export function feltfeil(prove: BeUrinProve, felt: BeUrinFelt): string | null {
  const verdi = prove[felt]
  if (verdi.trim() === '') return null
  if (felt === 'dato') return erGyldigDato(verdi) ? null : 'Ugyldig dato.'
  const tall = lesTall(verdi)
  if (tall === null) return 'Må være et tall.'
  if (tall > 0) return null
  // 0, ikke påvist og under kvantifiseringsgrensen kan modellen ikke vurdere.
  return felt === 'benzoylekgonin' ? 'Må være kvantifisert og over 0.' : 'Må være over 0.'
}

/** Q for en prøve, eller `null` når feltene ikke gir en kvantifisert, positiv kvotient. */
export function kvotient(prove: BeUrinProve, m: BeUrinFellesmodell): number | null {
  const b = lesTall(prove.benzoylekgonin)
  const k = lesTall(prove.kreatinin)
  if (b === null || !(b > 0) || k === null || !(k > 0)) return null
  const q = (m.kvotientfaktor * b) / k
  return Number.isFinite(q) && q > 0 ? q : null
}

/* --- Sammenligningen ------------------------------------------------------- */

/** log-standardavviket for ratioen mellom to prøver: √(2 · (CV_BE² + CV_kreatinin²)). */
export function logSd(m: BeUrinFellesmodell): number {
  const { cv_benzoylekgonin, cv_kreatinin } = m.maleusikkerhet
  return Math.sqrt(2 * (cv_benzoylekgonin ** 2 + cv_kreatinin ** 2))
}

/**
 * z for marginen: modellens, eller 0 for «Ingen (50 %)» også når modellen
 * ikke har den (bare figuren bruker det). `undefined` for en ukjent margin.
 */
export function zFor(m: BeUrinFellesmodell, margin: number): number | undefined {
  const z = m.sikkerhetsmarginer.find((s) => s.margin === margin)?.z
  return z ?? (margin === INGEN_SIKKERHETSMARGIN ? 0 : undefined)
}

/** Den målte ratioen korrigert med marginen: R_målt · exp(z · logSD). */
export function korrigertRatio(m: BeUrinFellesmodell, maltRatio: number, margin: number): number {
  const z = zFor(m, margin)
  // En ukjent margin ville gitt NaN, og NaN ligger aldri over noen profil:
  // en stille konklusjon. Fortolkningen avviser den før dette.
  if (z === undefined) throw new Error(`Sikkerhetsmarginen ${margin} finnes ikke i modellen.`)
  return maltRatio * Math.exp(z * logSd(m))
}

/* --- Prøvene ---------------------------------------------------------------- */

/** En prøve slik fortolkningen har lest den. */
export interface BeUrinLestProve {
  q: number
  /** ISO-dato. */
  dato: string
}

/** Navnet en tidligere prøve har i meldingene og i skjemaet. */
export function tidligereNavn(antall: number, i: number): string {
  return antall === 1 ? 'Tidligere prøve' : `Tidligere prøve ${i + 1}`
}

/**
 * Når ingen vurdering kan gis. `feil` er det som er galt utover det enkelte
 * feltet (rekkefølgen på datoene, samme dag, en kvotient som ikke lar seg
 * regne ut, en numerisk feil), kort, til å stå der vurderingen ellers står.
 * Tomme felt gir ingen melding, og et ugyldig felt sies ved feltet
 * ({@link feltfeil}): tom `feil` betyr at skjemaet ikke er ferdig utfylt.
 */
export interface BeUrinMangler {
  type: 'mangler'
  feil: string[]
}

const smaa = (tekst: string) => tekst.charAt(0).toLowerCase() + tekst.slice(1)

/**
 * Leser en prøve. `null` når et felt er tomt eller ugyldig; en kvotient som
 * ikke lar seg regne ut av gyldige tall, legges til `feil`.
 */
function lesProve(prove: BeUrinProve, navn: string, m: BeUrinFellesmodell, feil: string[]): BeUrinLestProve | null {
  const felt: BeUrinFelt[] = ['benzoylekgonin', 'kreatinin', 'dato']
  if (felt.some((f) => prove[f].trim() === '' || feltfeil(prove, f) !== null)) return null
  const q = kvotient(prove, m)
  if (q === null) {
    feil.push(`Kvotienten for ${smaa(navn)} lar seg ikke regne ut.`)
    return null
  }
  return { q, dato: prove.dato }
}

/** Meldingen når tersklene ikke lar seg regne ut for verdiene. */
export const NUMERISK_FEIL = 'Modellen kan ikke regne ut en vurdering for disse verdiene. Kontroller tallene.'

/** Meldingen når prøver fra samme dag ikke kan sammenlignes. */
export const SAMME_DAG_FEIL = 'Prøver fra samme dag kan ikke sammenlignes. Bruk en forrige prøve fra en tidligere dag.'

/** Hvordan inndataene leses. */
export interface BeUrinLeseregler {
  /** Prøver fra samme dag sammenlignes ikke: da gis bare {@link SAMME_DAG_FEIL}. */
  avvisSammeDag?: boolean
}

/** Inndataene slik vurderingen leser dem: det som mangler, eller prøvene. */
export type BeUrinLesteInndata =
  | BeUrinMangler
  | {
      type: 'lest'
      forrige: BeUrinLestProve
      denne: BeUrinLestProve
      /** Kalenderdøgn fra forrige prøve til denne. */
      dager: number
      /** De tidligere prøvene i den samlede vurderingen, nyeste først, med døgnene til denne prøven. Tom uten tidligere prøver. */
      tidligere: (BeUrinLestProve & { dager: number })[]
    }

/**
 * Validerer inndataene: prøvene, datoene, de tidligere prøvene og marginen.
 * Er et felt tomt eller ugyldig, eller noe annet galt, gis ingen prøver,
 * bare {@link BeUrinMangler}.
 */
export function lesBeUrinInndata(
  inn: BeUrinInndata,
  m: BeUrinFellesmodell,
  regler: BeUrinLeseregler = {},
): BeUrinLesteInndata {
  const feil: string[] = []
  const forrige = lesProve(inn.forrige, 'Forrige prøve', m, feil)
  const denne = lesProve(inn.denne, 'Denne prøven', m, feil)
  const mellom = forrige && denne ? dagerMellom(forrige.dato, denne.dato) : null
  if (mellom !== null && mellom < 0) feil.push('Denne prøven kan ikke være tatt før forrige prøve.')
  else if (mellom === 0 && regler.avvisSammeDag) feil.push(SAMME_DAG_FEIL)

  const { tidligere } = inn
  let utfylt = forrige !== null && denne !== null
  const tidligereLest = tidligere.map((prove, i) => {
    const navn = tidligereNavn(tidligere.length, i)
    const lest = lesProve(prove, navn, m, feil)
    if (!lest) utfylt = false
    else if (forrige && !(dagerMellom(lest.dato, forrige.dato) > 0)) feil.push(`${navn} må være tatt før forrige prøve.`)
    return lest
  })

  // Marginen kommer fra skjemaet, som kan leve lenger enn modellen det ble
  // fylt ut mot. En margin modellen ikke har, gir aldri en konklusjon.
  if (!m.sikkerhetsmarginer.some((s) => s.margin === inn.sikkerhetsmargin)) {
    feil.push('Sikkerhetsmarginen finnes ikke i modellen. Velg en av marginene som tilbys.')
  }

  if (feil.length > 0 || !utfylt || !forrige || !denne) return { type: 'mangler', feil }
  return {
    type: 'lest',
    forrige,
    denne,
    dager: mellom!,
    tidligere: (tidligereLest as BeUrinLestProve[])
      .map((p) => ({ ...p, dager: dagerMellom(p.dato, denne.dato) }))
      .sort((a, b) => a.dager - b.dager),
  }
}

/* --- Marginene i figuren ----------------------------------------------------- */

/**
 * Marginene figuren viser: den valgte, eller alle modellens med «Ingen (50 %)»
 * i tillegg når modellen ikke har den. Stigende.
 */
export function visningsmarginer(m: BeUrinFellesmodell, valgt: number, alle: boolean): number[] {
  if (!alle) return [valgt]
  const marginer = m.sikkerhetsmarginer.map((s) => s.margin)
  if (!marginer.includes(INGEN_SIKKERHETSMARGIN)) marginer.push(INGEN_SIKKERHETSMARGIN)
  return marginer.sort((a, b) => a - b)
}
