/**
 * Vaktforespørslene slik nettleseren får dem (`public.personal_vaktforesporsler`
 * og `public.personal_vaktforesporsel`, #1242, docs/personal.md §6.7), og
 * tekstene de vises med. Bare den innloggedes egne: de hen skal svare på
 * (`innkommende`), de hen har sendt (`utgaende`), og vaktene i fagmiljøet som
 * har en aktiv forespørsel (`bundne`), uten hvem som er spurt.
 *
 * Tekstene er de samme som i e-postene og varslene (`personal.vakttekst`,
 * `personal.fristtekst`): «Vakt 1 torsdag 14. januar», «onsdag 6. januar kl. 12.00».
 */
import { formatDateLong } from '@delt/personal/dates'
import { fristtekst } from '@delt/personal/vaktforesporsler'
import type { IsoDate, TimeRange } from '@delt/personal/types'
import { liste, objekt, tekst } from '../kalender/data'

/** Adressen til serverendepunktet (`api/personal-vaktforesporsler.js`). */
export const FORESPORSELADRESSE = '/api/personal-vaktforesporsler'

export type Foresporselsart = 'overtakelse' | 'bytte'
export type Foresporselstilstand = 'aktiv' | 'gjennomfort' | 'avslatt' | 'utlopt' | 'ingen' | 'trukket' | 'ugyldig'

/** En registrering den dagen eller en av de nærmeste vaktene, i mottakerens egen kalender. */
export interface Kalenderlinje {
  dato?: IsoDate
  status: string
  navn: string
  tid?: TimeRange
}

export interface Vaktforesporsel {
  id: string
  fagmiljo: string
  art: Foresporselsart
  rolle: 'initiativtaker' | 'mottaker'
  tilstand: Foresporselstilstand
  /** Vakten som gis bort, eller initiativtakerens vakt i et bytte. */
  dato: IsoDate
  status: string
  /** Statusnavnet: «Vakt 1». */
  navn: string
  oppforing: string
  sluttfrist: number
  /** Når den som har forespørselen nå, må svare: mottakeren selv, eller kollegaen i et bytte. */
  svarfrist: number | null
  /** Mottakeren har sett den i vinduet (på en av enhetene). */
  vist: boolean
  /** Kollegaens vakt i et bytte, med kollegaens navn. */
  motpart: { dato: IsoDate; oppforing: string; navn: string } | null
  /** Hvem som foreslår byttet (bare i et bytte: en overtakelse sier aldri hvem som gir vakten bort). */
  initiativtaker: string | null
  /** Mottakerens egne registreringer den dagen hen ville fått vakten. */
  dagen: Kalenderlinje[]
  /** Mottakerens nærmeste vakter før og etter. */
  naermeste: Kalenderlinje[]
}

export interface Foresporsler {
  /** Serverens klokke da de ble lest (ms), så fristene regnes mot den og ikke enhetens. */
  naa: number
  /** Når de ble lest, etter enhetens klokke: forskjellen mot `naa` retter enhetens klokke. */
  lest: number
  iDag: IsoDate
  tidssone: string
  innkommende: Vaktforesporsel[]
  utgaende: Vaktforesporsel[]
  /** Vaktene i fagmiljøet med en aktiv forespørsel: de kan ikke gis bort eller byttes nå. */
  bundne: ReadonlySet<string>
  /** Prøvehjelpen («Hopp til svarfristen»): bare for systemarkitekter i et testmiljø. */
  provehjelp: boolean
}

/** Én forespørsel fra lenken: som den innloggede får se den, eller at den ikke lenger er aktiv for hen. */
export type Enkeltforesporsel =
  | {
      aktiv: true
      foresporsel: Vaktforesporsel
      naa: number
      lest: number
      tidssone: string
    }
  | {
      aktiv: false
      tilstand: Foresporselstilstand | 'besvart' | 'avsluttet'
      foresporsel: Vaktforesporsel | null
      tidssone: string
    }

const tid = (v: unknown): number | null => {
  const t = tekst(v)
  const ms = t ? Date.parse(t) : NaN
  return Number.isFinite(ms) ? ms : null
}
const tidsrom = (v: unknown): TimeRange | undefined => {
  const o = objekt(v)
  return typeof o.start === 'number' && typeof o.end === 'number' ? { start: o.start, end: o.end } : undefined
}
const linjer = (v: unknown): Kalenderlinje[] =>
  liste(v).flatMap((x) => {
    const o = objekt(x)
    const status = tekst(o.status)
    if (!status) return []
    const t = tidsrom(o.tid)
    const dato = tekst(o.dato) as IsoDate | null
    return [
      {
        status,
        navn: tekst(o.navn) ?? status,
        ...(dato ? { dato } : {}),
        ...(t ? { tid: t } : {}),
      },
    ]
  })

/** En forespørsel fra databasen, eller `null` når den ikke er den innloggedes. */
export function lesForesporsel(v: unknown): Vaktforesporsel | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const rolle = o.rolle === 'initiativtaker' || o.rolle === 'mottaker' ? o.rolle : null
  const art = o.art === 'overtakelse' || o.art === 'bytte' ? o.art : null
  const dato = tekst(o.dato) as IsoDate | null
  const oppforing = tekst(o.oppforing)
  const sluttfrist = tid(o.sluttfrist)
  if (!id || !rolle || !art || !dato || !oppforing || sluttfrist === null) return null
  const m = objekt(o.motpart)
  const motpartDato = tekst(m.dato) as IsoDate | null
  const motpartOppforing = tekst(m.oppforing)
  return {
    id,
    fagmiljo: tekst(o.fagmiljo) ?? '',
    art,
    rolle,
    tilstand: (tekst(o.tilstand) ?? 'aktiv') as Foresporselstilstand,
    dato,
    status: tekst(o.status) ?? '',
    navn: tekst(o.navn) ?? 'Vakten',
    oppforing,
    sluttfrist,
    svarfrist: tid(o.svarfrist),
    vist: tekst(o.vist) !== null,
    motpart:
      art === 'bytte' && motpartDato && motpartOppforing
        ? {
            dato: motpartDato,
            oppforing: motpartOppforing,
            navn: tekst(m.navn) ?? 'Kollegaen',
          }
        : null,
    initiativtaker: art === 'bytte' ? (tekst(o.initiativtaker) ?? 'En kollega') : null,
    dagen: linjer(o.dagen),
    naermeste: linjer(o.naermeste),
  }
}

const TIDSSONE = 'Europe/Oslo'

export function lesForesporsler(v: unknown, lest = Date.now()): Foresporsler {
  const o = objekt(v)
  const les = (x: unknown) => liste(x).flatMap((f) => lesForesporsel(f) ?? [])
  return {
    naa: tid(o.naa) ?? lest,
    lest,
    iDag: (tekst(o.i_dag) ?? new Date(lest).toISOString().slice(0, 10)) as IsoDate,
    tidssone: tekst(o.tidssone) ?? TIDSSONE,
    innkommende: les(o.innkommende),
    utgaende: les(o.utgaende),
    bundne: new Set(liste(o.bundne).flatMap((x) => tekst(x) ?? [])),
    provehjelp: o.provehjelp === true,
  }
}

export function lesEnkeltforesporsel(v: unknown, lest = Date.now()): Enkeltforesporsel {
  const o = objekt(v)
  const f = lesForesporsel(o)
  const tidssone = tekst(o.tidssone) ?? TIDSSONE
  // Aktiv for den innloggede: hen har den nå, eller har sendt den og den er ikke avsluttet.
  if (f && f.tilstand === 'aktiv' && (f.rolle === 'initiativtaker' || f.svarfrist !== null))
    return {
      aktiv: true,
      foresporsel: f,
      naa: tid(o.naa) ?? lest,
      lest,
      tidssone,
    }
  return {
    aktiv: false,
    tilstand: (tekst(o.tilstand) ?? 'avsluttet') as Extract<Enkeltforesporsel, { aktiv: false }>['tilstand'],
    foresporsel: f,
    tidssone,
  }
}

// --- Tekstene --------------------------------------------------------------------------------------

/** «Vakt 1 torsdag 14. januar». */
export const vakttekst = (navn: string, dato: IsoDate): string => `${navn} ${formatDateLong(dato, false)}`

/** «onsdag 6. januar kl. 12.00» i fagmiljøets tidssone. */
export const frist = (tidssone: string, ms: number): string => fristtekst(tidssone, ms)

/** Spørsmålet til mottakeren: «Kan du overta Vakt 1 torsdag 14. januar?» eller «Ingrid foreslår å bytte vakt med deg». */
export function sporsmal(f: Vaktforesporsel): string {
  return f.art === 'bytte' ? `${f.initiativtaker} foreslår å bytte vakt med deg` : `Kan du overta ${vakttekst(f.navn, f.dato)}?`
}

/** Hvor mange timer det er igjen til fristen, når det er så lite at markeringen blir sterkere. */
export const SNART_TIMER = 12

/** Er fristen nær (innen {@link SNART_TIMER} timer), etter serverens klokke? */
export const snart = (svarfrist: number | null, naa: number): boolean => svarfrist !== null && svarfrist - naa <= SNART_TIMER * 3_600_000

/** Serverens klokke nå, regnet fra da forespørslene ble lest. */
export const serverklokke = (f: Pick<Foresporsler, 'naa' | 'lest'>, enhet = Date.now()): number => f.naa + (enhet - f.lest)

/** Status for en utgående forespørsel, til den som sendte den (§6.7: initiativtakeren får aldri vite hvem som er spurt). */
export function statustekst(f: Vaktforesporsel, tidssone: string): string {
  if (f.art === 'bytte' && f.motpart) {
    const svar = f.svarfrist ? ` Svarfrist ${frist(tidssone, f.svarfrist)}.` : ''
    return `Venter på svar fra ${f.motpart.navn} om bytte med ${vakttekst(f.navn, f.motpart.dato)}.${svar}`
  }
  return 'Søker etter noen som kan overta vakten.'
}

export const ANSVAR = 'Du har fortsatt ansvar for vakten.'

/** Det som står når lenken gjelder en forespørsel som ikke lenger er aktiv for den innloggede. */
export function avsluttettekst(e: Extract<Enkeltforesporsel, { aktiv: false }>): string {
  const f = e.foresporsel
  const tilstand = f?.tilstand ?? e.tilstand
  if (f?.rolle === 'initiativtaker') {
    const vakt = vakttekst(f.navn, f.dato)
    const hvem = f.motpart?.navn ?? 'Kollegaen'
    switch (tilstand) {
      case 'gjennomfort':
        return f.art === 'bytte'
          ? `Byttet med ${hvem} er gjennomført, og vaktplanen er oppdatert.`
          : `${vakt} er overtatt av en kollega, og vaktplanen er oppdatert.`
      case 'ingen':
        return `Ingen kunne overta ${vakt}. ${ANSVAR} Kontakt vaktplanansvarlig hvis du ikke kan ha den.`
      case 'avslatt':
      case 'utlopt':
        return `Byttet med ${hvem} ble ikke noe av. Du har fortsatt ${vakt}.`
      case 'trukket':
        return 'Du har trukket forespørselen. Vaktplanen er ikke endret.'
      case 'aktiv':
        return statustekst(f, e.tidssone)
      default:
        return 'Forespørselen kan ikke gjennomføres lenger, og er avsluttet. Se vaktplanen for hvem som har vakten.'
    }
  }
  if (tilstand === 'gjennomfort' && f)
    return f.art === 'bytte' ? `Byttet er gjennomført. Du har nå ${vakttekst(f.navn, f.dato)}.` : `Du har overtatt ${vakttekst(f.navn, f.dato)}.`
  if (tilstand === 'utlopt') return 'Fristen for å svare er ute. Du trenger ikke gjøre noe.'
  return 'Forespørselen er ikke aktiv lenger. Du trenger ikke gjøre noe.'
}
