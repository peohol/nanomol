/**
 * Mellomlageret for personalkalenderen (#898, docs/personal.md §8.7 «Data, server og
 * samtidighet», «Mellomlageret»): det som alt er hentet av grunnlaget, månedene, forløpene og
 * aktivitetene, så en flate som vises igjen (kalenderen, «Dagen i dag», «Mine
 * vakter» og aktivitetene), viser det med en gang og bare henter det som
 * mangler eller kan være endret, i bakgrunnen.
 *
 * - **Bare i minnet**, aldri i `localStorage`, IndexedDB eller annet varig
 *   lager. Det gjelder én innlogget bruker i ett fagmiljø, og månedene,
 *   forløpene og aktivitetene i tillegg én visning: rollen og medarbeideren
 *   (også den simulerte i «Vis som»). Et bytte av bruker (`vedOktskifte`),
 *   fagmiljø, rolle eller medarbeider tømmer det som gjaldt det forrige, før
 *   noe nytt legges inn; ingenting leses på tvers.
 * - **Ferskt eller ikke:** lageret lytter selv på dørklokken
 *   (`abonnerKalender`) så lenge det holder noe, også når ingen flate vises.
 *   En del er fersk når den er hentet etter alt som kan ha endret den: en
 *   ringing for måneden, grunnlaget, gjentakelsene eller aktivitetene, og
 *   siste gang kanalen ble koblet til eller fra. Bare det som ikke er ferskt,
 *   hentes på nytt.
 * - **Grunnlaget** (rollen, medarbeiderne, oppsettet) vises ikke fra lageret
 *   når det har ringt siden det ble hentet: da kan rollen være en annen, og
 *   flaten henter det som første gang.
 * - Ingen har brukt lageret på {@link UTLOP_MS}: det tømmes, og kanalen
 *   slippes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { vedOktskifte } from '../../auth/oktskifte'
import { useProfil } from '../../auth/okt'
import type { Henting } from '../../hooks/useHenting'
import type { CalendarEntry } from '@delt/personal/types'
import type { Personalgrunnlag } from '../grunnlag'
import type { Kalendersvar } from './api'
import { manederI, manedFor, type Celleversjon, type Maned } from './data'
import { abonnerKalender, kanalOppe, ringingen } from './klokke'

/** Så lenge lageret står uten at noen bruker det. */
export const UTLOP_MS = 15 * 60_000
/** Så mange forløp og aktivitetsutsnitt lageret husker (de siste). */
const MAKS_DELER = 24

/** Bruker og fagmiljø: det lageret gjelder. */
export interface Lagernokkel {
  bruker: string
  fagmiljo: string
}

/** En måned slik `personal_kalender` ga den, med grunnlagets dørklokke da den ble lest. */
export interface Lagretmaned {
  entries: CalendarEntry[]
  versjoner: Map<string, Celleversjon>
  klokke: string | null
}

/** Det som ligger i lageret, og om det er ferskt. */
export interface Lest<T> {
  verdi: T
  fersk: boolean
}

/** Delene som ikke er måneder: forløpene og aktivitetene for et tidsrom. */
export type Delslag = 'forlop' | 'aktiviteter'

type Ringeslag = 'grunnlag' | 'serier' | 'aktiviteter'

interface Lagret<T> {
  verdi: T
  /** Når hentingen begynte ({@link naa}). */
  ved: number
}

interface Lager {
  bruker: string
  fagmiljo: string
  oppe: boolean
  /** Siste gang kanalen ble koblet til eller fra: det som er hentet før, kan ha mistet en ringing. */
  forbindelse: number
  ringt: Map<Maned, number>
  /** Siste ringing for en måned, hvilken som helst. */
  sisteManed: number
  slag: Record<Ringeslag, number>
  grunnlag: Lagret<Personalgrunnlag> | null
  /** Rollen og medarbeideren månedene og delene gjelder (`visningFor`). */
  visning: string | null
  maneder: Map<Maned, Lagret<Lagretmaned>>
  deler: Map<string, Lagret<unknown>>
  brukere: number
  utloper: ReturnType<typeof setTimeout> | null
  stopp: () => void
}

let klokke = 0
/** Et tidspunkt i lagerets egen rekkefølge: hentes det noe, tas det når hentingen begynner. */
export const naa = (): number => (klokke += 1)

let lager: Lager | null = null

/** Visningen månedene gjelder: rollen og medarbeideren («Vis som» gir den simulerte). */
export const visningFor = (rolle: string, meg: string | null): string => `${rolle}|${meg ?? ''}`

/** Visningen et grunnlag fra databasen gir. */
const visningAv = (g: Personalgrunnlag): string => visningFor(g.rolle, typeof g.svar.meg === 'string' ? g.svar.meg : null)

const sammeNokkel = (l: Lager | null, k: Lagernokkel): l is Lager => !!l && l.bruker === k.bruker && l.fagmiljo === k.fagmiljo

/** Tømmer lageret og slipper kanalen. */
export function tomMellomlageret(): void {
  const l = lager
  lager = null
  if (!l) return
  if (l.utloper) clearTimeout(l.utloper)
  l.stopp()
}
vedOktskifte(tomMellomlageret)

/** Lageret for nøkkelen; et lager for en annen bruker eller et annet fagmiljø tømmes først. */
function lagerFor(k: Lagernokkel): Lager {
  if (sammeNokkel(lager, k)) return lager
  tomMellomlageret()
  const l: Lager = {
    ...k,
    oppe: kanalOppe(k.fagmiljo),
    forbindelse: naa(),
    ringt: new Map(),
    sisteManed: 0,
    slag: { grunnlag: 0, serier: 0, aktiviteter: 0 },
    grunnlag: null,
    visning: null,
    maneder: new Map(),
    deler: new Map(),
    brukere: 0,
    utloper: null,
    stopp: () => {},
  }
  lager = l
  l.stopp = abonnerKalender(k.fagmiljo, {
    vedRinging: (_n, rad) => {
      const r = ringingen(rad)
      const t = naa()
      if (r.slag === 'maned') {
        l.ringt.set(r.maned, t)
        l.sisteManed = t
      } else if (r.slag !== 'kladd' && r.slag !== 'ferie' && r.slag !== 'feriekalender') l.slag[r.slag] = t
    },
    vedStatus: (status) => {
      l.oppe = status === 'tilkoblet'
      l.forbindelse = naa()
    },
  })
  planleggUtlop(l)
  return l
}

function planleggUtlop(l: Lager) {
  if (l.utloper) clearTimeout(l.utloper)
  l.utloper = l.brukere ? null : setTimeout(() => lager === l && tomMellomlageret(), UTLOP_MS)
}

/**
 * En flate bruker lageret: det står så lenge noen bruker det, og
 * {@link UTLOP_MS} etter. Gir funksjonen som slutter å bruke det.
 */
export function brukLageret(k: Lagernokkel): () => void {
  const l = lagerFor(k)
  l.brukere += 1
  planleggUtlop(l)
  let sluppet = false
  return () => {
    if (sluppet) return
    sluppet = true
    l.brukere -= 1
    if (lager === l) planleggUtlop(l)
  }
}

/** Det siste som kan ha endret delen. */
function sistEndret(l: Lager, del: 'grunnlag' | { maned: Maned } | Delslag): number {
  const felles = l.forbindelse
  if (del === 'grunnlag') return Math.max(felles, l.slag.grunnlag)
  // Hvem en aktivitet angår, følger medlemskapet og gruppene (grunnlaget).
  if (del === 'aktiviteter') return Math.max(felles, l.slag.grunnlag, l.slag.aktiviteter)
  if (del === 'forlop') return Math.max(felles, l.slag.grunnlag, l.slag.serier, l.sisteManed)
  return Math.max(felles, l.slag.grunnlag, l.ringt.get(del.maned) ?? 0)
}

const fersk = (l: Lager, ved: number, del: Parameters<typeof sistEndret>[1]) => l.oppe && ved > sistEndret(l, del)

// --- Grunnlaget --------------------------------------------------------------------------------

/**
 * Grunnlaget som er hentet, eller `null`: ikke hentet, eller endret siden
 * (ringt), så rollen kan være en annen.
 */
export function lesGrunnlaget(k: Lagernokkel): Lest<Personalgrunnlag> | null {
  const l = lager
  if (!sammeNokkel(l, k) || !l.grunnlag || l.slag.grunnlag > l.grunnlag.ved) return null
  return { verdi: l.grunnlag.verdi, fersk: fersk(l, l.grunnlag.ved, 'grunnlag') }
}

/**
 * Legger inn grunnlaget hentingen som begynte ved `ved`, ga. Er det likt det
 * som ligger der, gis det samme objektet tilbake, så det som bygger på det,
 * ikke regnes ut på nytt. En annen rolle eller medarbeider tømmer månedene og
 * delene.
 */
export function skrivGrunnlaget(k: Lagernokkel, verdi: Personalgrunnlag, ved: number): Personalgrunnlag {
  const l = lagerFor(k)
  if (l.grunnlag && l.grunnlag.ved > ved) return verdi
  const likt = l.grunnlag && JSON.stringify(l.grunnlag.verdi.svar) === JSON.stringify(verdi.svar) && l.grunnlag.verdi.rolle === verdi.rolle
  const ny = likt ? l.grunnlag!.verdi : verdi
  l.grunnlag = { verdi: ny, ved }
  byttVisning(l, visningAv(ny))
  return ny
}

/** Glemmer grunnlaget (det kan ikke bekreftes, eller kalenderen finnes ikke lenger). */
export function glemGrunnlaget(k: Lagernokkel): void {
  if (sammeNokkel(lager, k)) {
    lager.grunnlag = null
    byttVisning(lager, null)
  }
}

/**
 * Kan noe hentet for `visning` legges inn? Bare når lageret gjelder den
 * visningen, eller ingen ennå; et svar for en visning som er byttet bort
 * (et kall som begynte før «Vis som»), legges ikke inn.
 */
function iVisning(l: Lager, visning: string | null): boolean {
  if (l.visning === null && visning !== null) l.visning = visning
  return l.visning === visning
}

function byttVisning(l: Lager, visning: string | null) {
  if (l.visning === visning) return
  l.visning = visning
  l.maneder = new Map()
  l.deler = new Map()
}

// --- Månedene ----------------------------------------------------------------------------------

/** Månedene som er hentet for visningen, med om hver er fersk. */
export function lesManedene(k: Lagernokkel, visning: string): Map<Maned, Lest<Lagretmaned>> {
  const l = lager
  const ut = new Map<Maned, Lest<Lagretmaned>>()
  if (!sammeNokkel(l, k) || l.visning !== visning) return ut
  for (const [m, x] of l.maneder) ut.set(m, { verdi: x.verdi, fersk: fersk(l, x.ved, { maned: m }) })
  return ut
}

/** Månedene i et svar fra `personal_kalender`, slik de legges i lageret (også dem uten registreringer). */
export function lagredeManeder(svar: Kalendersvar): [Maned, Lagretmaned][] {
  const per = new Map<Maned, Lagretmaned>()
  for (const o of svar.oppforinger) {
    const m = manedFor(o.entry.date)
    const x: Lagretmaned = per.get(m) ?? { entries: [], versjoner: new Map(), klokke: svar.grunnlagsklokke }
    x.entries.push(o.entry)
    x.versjoner.set(o.entry.id, o.versjon)
    per.set(m, x)
  }
  // Også månedene uten registreringer er hentet.
  for (const m of manederI(svar.fra, svar.til)) if (!per.has(m)) per.set(m, { entries: [], versjoner: new Map(), klokke: svar.grunnlagsklokke })
  return [...per]
}

/**
 * Legger inn månedene for visningen. `ved` er når hentingen begynte; uten
 * `ved` (cellene etter en egen endring) beholder måneden tidspunktet den
 * hadde, så den ikke regnes som ferskere enn hentingen.
 */
export function skrivManedene(k: Lagernokkel, visning: string, maneder: Iterable<readonly [Maned, Lagretmaned]>, ved?: number): void {
  const l = lagerFor(k)
  if (!iVisning(l, visning)) return
  for (const [m, verdi] of maneder) {
    const forrige = l.maneder.get(m)
    if (ved !== undefined && forrige && forrige.ved > ved) continue
    l.maneder.set(m, { verdi, ved: ved ?? forrige?.ved ?? 0 })
  }
}

// --- Forløpene og aktivitetene -----------------------------------------------------------------

/**
 * En egen endring av aktivitetene: alle tidsrommene som er hentet, regnes som
 * endret med en gang, også før dørklokken ringer, så en annen flate (forsiden
 * etter kalenderen) viser endringen og ikke det gamle.
 */
export function merkEndret(k: Lagernokkel, slag: 'aktiviteter'): void {
  if (sammeNokkel(lager, k)) lager.slag[slag] = naa()
}

const delnokkel = (slag: Delslag, fra: string, til: string) => `${slag}|${fra}|${til}`

/**
 * Forløpene eller aktivitetene for tidsrommet, om de er hentet for visningen.
 * Med `visning` lik `null` gjelder de visningen lageret har nå (aktivitetene
 * på forsiden, som ikke kjenner rollen): et bytte av visning tømmer dem.
 */
export function lesDelen<T>(k: Lagernokkel, visning: string | null, slag: Delslag, fra: string, til: string): Lest<T> | null {
  const l = lager
  if (!sammeNokkel(l, k) || (visning !== null && l.visning !== visning)) return null
  const x = l.deler.get(delnokkel(slag, fra, til))
  return x ? { verdi: x.verdi as T, fersk: fersk(l, x.ved, slag) } : null
}

/** Visningen lageret gjelder nå, til å ta vare på når en henting begynner (`skrivDelen`). */
export const gjeldendeVisning = (k: Lagernokkel): string | null => (sammeNokkel(lager, k) ? lager.visning : null)

/** Legger inn forløpene eller aktivitetene hentingen som begynte ved `ved` (for `visning`), ga. */
export function skrivDelen<T>(k: Lagernokkel, visning: string | null, slag: Delslag, fra: string, til: string, verdi: T, ved: number): void {
  const l = lagerFor(k)
  if (!iVisning(l, visning)) return
  const n = delnokkel(slag, fra, til)
  const forrige = l.deler.get(n)
  if (forrige && forrige.ved > ved) return
  l.deler.delete(n)
  l.deler.set(n, { verdi, ved })
  while (l.deler.size > MAKS_DELER) l.deler.delete(l.deler.keys().next().value!)
}

/**
 * Den innlogget brukerens ID, eller `null` utenfor en økt (en flate prøvd for
 * seg, uten innlogging): da brukes ikke lageret.
 */
export function useBrukerId(): string | null {
  try {
    return useProfil().id
  } catch {
    return null
  }
}

/** Nøkkelen for lageret, og at flaten bruker det mens den vises; `null` uten bruker eller fagmiljø. */
export function useLagernokkel(fagmiljo: string | null): Lagernokkel | null {
  const bruker = useBrukerId()
  const k = useMemo(() => (bruker && fagmiljo ? { bruker, fagmiljo } : null), [bruker, fagmiljo])
  useEffect(() => (k ? brukLageret(k) : undefined), [k])
  return k
}

// --- Hentingen ---------------------------------------------------------------------------------

/**
 * Som `useHenting` (`src/hooks/useHenting.ts`), men det som ligger i lageret
 * (`fraLager`), vises med en gang, også når flaten vises igjen eller
 * konteksten byttes til en som alt er hentet; så hentes det på nytt i
 * bakgrunnen, uten «laster». Er det som ligger der ferskt, hentes ingenting.
 * Ved en feil står det som vises; `feilet` sier at det kanskje er foreldet.
 *
 * `kontekst` er det svaret gjelder for (bruker og fagmiljø). Byttes den,
 * vises aldri noe fra den forrige. `utsnitt` er det som ellers velger hva som
 * hentes (tidsrommet): byttes det, står det forrige til det nye er lest fra
 * lageret eller hentet. `hentPaNytt` henter alltid (etter en egen endring).
 */
export function useLagretHenting<T>(
  kontekst: string | null,
  fraLager: () => Lest<T> | null,
  hent: () => Promise<T>,
  utsnitt = '',
): { tilstand: Henting<T>; feilet: boolean; hentPaNytt: () => Promise<boolean> } {
  const start = (): { kontekst: string | null; tilstand: Henting<T> } => {
    const x = kontekst ? fraLager() : null
    return { kontekst, tilstand: x ? { status: 'klar', data: x.verdi } : { status: 'laster' } }
  }
  const [vist, settVist] = useState(start)
  const [feilet, settFeilet] = useState(false)
  const siste = useRef(0)
  const ref = useRef({ kontekst, fraLager, hent })
  ref.current = { kontekst, fraLager, hent }

  const hentPaNytt = useCallback((): Promise<boolean> => {
    const denne = (siste.current += 1)
    const k = ref.current.kontekst
    settVist((v) => (v.kontekst === k && v.tilstand.status === 'feil' ? { kontekst: k, tilstand: { status: 'laster' } } : v))
    return ref.current.hent().then(
      (data) => {
        if (denne !== siste.current) return false
        settVist({ kontekst: k, tilstand: { status: 'klar', data } })
        settFeilet(false)
        return true
      },
      (feil: unknown) => {
        if (denne !== siste.current) return false
        const melding = feil instanceof Error ? feil.message : String(feil)
        settVist((v) => (v.kontekst === k && v.tilstand.status === 'klar' ? v : { kontekst: k, tilstand: { status: 'feil', melding } }))
        settFeilet(true)
        return false
      },
    )
  }, [])

  // Første gang, ved hver ny kontekst og hvert nytt utsnitt: det som ligger i lageret, vises, og det som ikke er ferskt,
  // hentes. Et nytt utsnitt som ikke ligger der, viser det forrige til det er hentet.
  useEffect(() => {
    if (!kontekst) return
    const x = ref.current.fraLager()
    settVist((v) => (x ? { kontekst, tilstand: { status: 'klar', data: x.verdi } } : v.kontekst === kontekst ? v : { kontekst, tilstand: { status: 'laster' } }))
    settFeilet(false)
    if (!x?.fersk) void hentPaNytt()
    // Et svar på en henting som begynte før, gjelder det forrige utsnittet og legges ikke over.
    else siste.current += 1
  }, [kontekst, utsnitt, hentPaNytt])

  // En annen kontekst enn den som er vist: ingenting fra den forrige.
  const tilstand: Henting<T> = vist.kontekst === kontekst ? vist.tilstand : { status: 'laster' }
  return { tilstand, feilet, hentPaNytt }
}
