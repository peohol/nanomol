/**
 * Vaktforespørslene slik nettleseren får dem (`public.personal_vaktforesporsler`
 * og `public.personal_vaktforesporsel`, #1242, docs/personal.md §6.7), og
 * tekstene de vises med. Bare den innloggedes egne: de hen skal svare på
 * (`innkommende`), de hen har sendt (`utgaende`), og vaktene i fagmiljøet som
 * har en aktiv forespørsel (`bundne`), uten hvem som er spurt. Byttene en
 * kollega har foreslått mens en har fri, kommer for seg (`ventende`, #1258):
 * de kan ses og besvares i «Min plan» og fra bjella, men varsles og løper
 * først når en er tilbake, så banneret og vinduet tar dem ikke med.
 *
 * Tekstene har vakten som en pille (`Riktekst`): «Kan du overta [Vakt 1]
 * tirsdag 29. desember?», og svarfristen sett fra nå: «kl. 08.13 i morgen»
 * (`svarinnen`, Peder 22.12.2026).
 */
import { formatDateLong } from '@delt/personal/dates'
import { fristtekst, svarinnen } from '@delt/personal/vaktforesporsler'
import type { IsoDate, StatusDefinition, TimeRange } from '@delt/personal/types'
import { liste, objekt, tekst } from '../kalender/data'
import { lesBilde, type Profilbilde } from '../medarbeidere/modell'

/** Adressen til serverendepunktet (`api/personal-vaktforesporsler.js`). */
export const FORESPORSELADRESSE = '/api/personal-vaktforesporsler'

export type Foresporselsart = 'overtakelse' | 'bytte'
export type Foresporselstilstand = 'aktiv' | 'gjennomfort' | 'avslatt' | 'utlopt' | 'ingen' | 'trukket' | 'ugyldig' | 'bortfalt' | 'for_sent'

/** Slik en status tegnes, som i kalenderen: navnet, tonen og ikonet fra oppsettet (`personal.statusmerke`). */
export type Statusutseende = Pick<StatusDefinition, 'name' | 'icon' | 'tone' | 'wish'>

/** En registrering den dagen eller en av de nærmeste vaktene, i mottakerens egen kalender. */
export interface Kalenderlinje {
  dato?: IsoDate
  status: string
  navn: string
  utseende: Statusutseende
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
  utseende: Statusutseende
  oppforing: string
  sluttfrist: number
  /** Når den som har forespørselen nå, må svare: mottakeren selv, eller kollegaen i et bytte. */
  svarfrist: number | null
  /** Et bytte som venter på at kollegaen er tilbake (#1258): når hen varsles, og den ventede svarfristen. Fristen løper ikke. */
  varsling: { kl: number; frist: number } | null
  /** Mottakeren har sett den i vinduet (på en av enhetene). */
  vist: boolean
  /** Kollegaens vakt i et bytte, med kollegaens navn, kortnavn («Jonas») og profilbilde. */
  motpart: { dato: IsoDate; oppforing: string; navn: string; kort: string; bilde?: Profilbilde } | null
  /** Hvem som foreslår byttet (bare i et bytte: en overtakelse sier aldri hvem som gir vakten bort). */
  initiativtaker: string | null
  /** Kortnavnet til den som foreslår byttet: «Alma», eller «Alma B.» når en annen heter Alma (`personal.kortnavn`). */
  initiativtakerKort: string | null
  /** Profilbildet til den som foreslår byttet, når hen har et. */
  initiativtakerbilde?: Profilbilde
  /** Mottakerens egne registreringer den dagen hen ville fått vakten. */
  dagen: Kalenderlinje[]
  /** Mottakerens nærmeste vakter før og etter. */
  naermeste: Kalenderlinje[]
  /** Bare i et testmiljø, til den som sendte den: den syntetiske medarbeideren som har den nå (prøvehjelpen). */
  testmottaker?: { navn: string; svarfrist: number | null }
}

export interface Foresporsler {
  /** Serverens klokke da de ble lest (ms), så fristene regnes mot den og ikke enhetens. */
  naa: number
  /** Når de ble lest, etter enhetens klokke: forskjellen mot `naa` retter enhetens klokke. */
  lest: number
  iDag: IsoDate
  tidssone: string
  innkommende: Vaktforesporsel[]
  /** Byttene hen kan se og svare på mens hen har fri, uten at fristen løper (eldst først, #1258). */
  ventende: Vaktforesporsel[]
  utgaende: Vaktforesporsel[]
  /** Vaktene i fagmiljøet med en aktiv forespørsel: de kan ikke gis bort eller byttes nå. */
  bundne: ReadonlySet<string>
  /** Et testmiljø: prøvehjelpen («Hopp til svarfristen») vises der for systemarkitekter. */
  testmiljo: boolean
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
/** Tonen og ikonet til statusen; uten dem en nøytral tone og reserveikonet (`statusikon`). */
export const utseende = (o: Record<string, unknown>, navn: string): Statusutseende => ({
  name: navn,
  icon: tekst(o.ikon) ?? '',
  tone: tekst(o.tone) ?? 'slate',
  ...(o.onske === true ? { wish: true } : {}),
})

const linjer = (v: unknown): Kalenderlinje[] =>
  liste(v).flatMap((x) => {
    const o = objekt(x)
    const status = tekst(o.status)
    if (!status) return []
    const t = tidsrom(o.tid)
    const dato = tekst(o.dato) as IsoDate | null
    const navn = tekst(o.navn) ?? status
    return [
      {
        status,
        navn,
        utseende: utseende(o, navn),
        ...(dato ? { dato } : {}),
        ...(t ? { tid: t } : {}),
      },
    ]
  })

/** Fornavnet, når databasen ikke ga kortnavnet. */
const fornavn = (navn: string): string => navn.trim().split(/\s+/)[0] ?? navn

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
  const navn = tekst(o.navn) ?? 'Vakten'
  const initiativtakerbilde = art === 'bytte' ? lesBilde(o.initiativtaker_bilde).bilde : undefined
  return {
    id,
    fagmiljo: tekst(o.fagmiljo) ?? '',
    art,
    rolle,
    tilstand: (tekst(o.tilstand) ?? 'aktiv') as Foresporselstilstand,
    dato,
    status: tekst(o.status) ?? '',
    navn,
    utseende: utseende(o, navn),
    oppforing,
    sluttfrist,
    svarfrist: tid(o.svarfrist),
    varsling: lesVarsling(o.varsling),
    vist: tekst(o.vist) !== null,
    motpart:
      art === 'bytte' && motpartDato && motpartOppforing
        ? {
            dato: motpartDato,
            oppforing: motpartOppforing,
            navn: tekst(m.navn) ?? 'Kollegaen',
            kort: tekst(m.kort) ?? fornavn(tekst(m.navn) ?? 'Kollegaen'),
            ...lesBilde(m.bilde),
          }
        : null,
    initiativtaker: art === 'bytte' ? (tekst(o.initiativtaker) ?? 'En kollega') : null,
    initiativtakerKort: art === 'bytte' ? (tekst(o.initiativtaker_kort) ?? fornavn(tekst(o.initiativtaker) ?? 'En kollega')) : null,
    ...(initiativtakerbilde ? { initiativtakerbilde } : {}),
    dagen: linjer(o.dagen),
    naermeste: linjer(o.naermeste),
    ...testmottaker(o.testmottaker),
  }
}

const lesVarsling = (v: unknown): Vaktforesporsel['varsling'] => {
  const o = objekt(v)
  const kl = tid(o.kl)
  const frist = tid(o.frist)
  return kl !== null && frist !== null ? { kl, frist } : null
}

const testmottaker = (v: unknown): Pick<Vaktforesporsel, 'testmottaker'> => {
  const o = objekt(v)
  const navn = tekst(o.navn)
  return navn ? { testmottaker: { navn, svarfrist: tid(o.svarfrist) } } : {}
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
    ventende: les(o.ventende),
    utgaende: les(o.utgaende),
    bundne: new Set(liste(o.bundne).flatMap((x) => tekst(x) ?? [])),
    testmiljo: o.testmiljo === true,
  }
}

export function lesEnkeltforesporsel(v: unknown, lest = Date.now()): Enkeltforesporsel {
  const o = objekt(v)
  const f = lesForesporsel(o)
  const tidssone = tekst(o.tidssone) ?? TIDSSONE
  // Aktiv for den innloggede: hen har den nå (også mens hen har fri), eller har sendt den og den er ikke avsluttet.
  if (f && f.tilstand === 'aktiv' && (f.rolle === 'initiativtaker' || f.svarfrist !== null || f.varsling))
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

/**
 * En tekst med vaktene som piller: ren tekst, eller deler der en vakt tegnes
 * som pillen i kalenderen (`Riktekst` i `Vaktpille.tsx`). Det samme formatet
 * som delene i bjella (`personal.vaktforesporsel_melding`).
 */
export type Tekstdel = string | { vakt: Statusutseende }
export type Riktekst = string | readonly Tekstdel[]

/** Teksten uten pillene, til skjermlesere og titler: vakten med navnet. */
export const rentekst = (t: Riktekst): string => (typeof t === 'string' ? t : t.map((d) => (typeof d === 'string' ? d : d.vakt.name)).join(''))

/** «torsdag 14. januar», som i overskriftene og bjella. */
export const dag = (dato: IsoDate): string => formatDateLong(dato, false)

/** «Vakt 1 torsdag 14. januar» som ren tekst. */
export const vakttekst = (navn: string, dato: IsoDate): string => `${navn} ${dag(dato)}`

/** Vakten i forespørselen som pille, og dagen: «[Vakt 1] torsdag 14. januar». */
export const vakten = (f: Pick<Vaktforesporsel, 'utseende'>, dato: IsoDate): Tekstdel[] => [{ vakt: f.utseende }, ` ${dag(dato)}`]

/** «Svar innen» … sett fra serverens klokke `naa`: «kl. 08.13», «kl. 08.13 i morgen» eller «ca. 3 dager». */
export const frist = (tidssone: string, ms: number, naa: number): string => svarinnen(tidssone, ms, naa)

/** Et tidspunkt med hele datoen: «mandag 11. januar kl. 08.00», til varslingen og den ventede fristen (#1258). */
export const tidspunkt = (tidssone: string, ms: number): string => fristtekst(tidssone, ms)

/** Hva mottakeren av et bytte får og gir: «[Vakt 1] torsdag 31. desember i stedet for fredag 8. januar». */
const byttet = (f: Vaktforesporsel, far: IsoDate, gir: IsoDate): Tekstdel[] => [{ vakt: f.utseende }, ` ${dag(far)} i stedet for ${dag(gir)}`]

/** Spørsmålet til mottakeren som ren tekst: «Kan du overta Vakt 1 tirsdag 29. desember?» eller «Vil du bytte vakt med Alma?». */
export function sporsmal(f: Vaktforesporsel): string {
  return f.art === 'bytte' ? `Vil du bytte vakt med ${f.initiativtakerKort}?` : `Kan du overta ${vakttekst(f.navn, f.dato)}?`
}

/** «Kan du overta [Vakt 1] tirsdag 29. desember?» */
export const overtakelsessporsmal = (f: Vaktforesporsel): Tekstdel[] => ['Kan du overta ', ...vakten(f, f.dato), '?']

/** «Alma spør om du kan ta [Vakt 1] torsdag 31. desember i stedet for fredag 8. januar.» */
export const byttesporsmal = (f: Vaktforesporsel): Tekstdel[] =>
  f.motpart ? [`${f.initiativtakerKort} spør om du kan ta `, ...byttet(f, f.dato, f.motpart.dato), '.'] : overtakelsessporsmal(f)

/** Det mottakeren har den dagen hen ville fått vakten, når det er ingenting. */
export const INGEN_ANDRE = 'Du har ingen andre oppgaver den dagen.'

/** Etter et svar som gikk gjennom: «Du har overtatt [Vakt 1] tirsdag 29. desember.» eller «Du har nå [Vakt 1] … i stedet for …». */
export function gjennomfort(f: Vaktforesporsel): Tekstdel[] {
  if (f.art === 'bytte' && f.motpart)
    return f.rolle === 'initiativtaker' ? ['Du har nå ', ...byttet(f, f.motpart.dato, f.dato), '.'] : ['Du har nå ', ...byttet(f, f.dato, f.motpart.dato), '.']
  return ['Du har overtatt ', ...vakten(f, f.dato), '.']
}

/** Hvor mange timer det er igjen til fristen, når det er så lite at markeringen blir sterkere. */
export const SNART_TIMER = 12

/** Er fristen nær (innen {@link SNART_TIMER} timer), etter serverens klokke? */
export const snart = (svarfrist: number | null, naa: number): boolean => svarfrist !== null && svarfrist - naa <= SNART_TIMER * 3_600_000

/** Serverens klokke nå, regnet fra da forespørslene ble lest. */
export const serverklokke = (f: Pick<Foresporsler, 'naa' | 'lest'>, enhet = Date.now()): number => f.naa + (enhet - f.lest)

/** «Venter på varsling» til kollegaen i et bytte er tilbake (#1258), ellers «Venter på svar»; ingen for en overtakelse. */
export const statustittel = (f: Vaktforesporsel): string | null => (f.art !== 'bytte' ? null : f.varsling ? 'Venter på varsling' : 'Venter på svar')

/**
 * Status for en utgående forespørsel, til den som sendte den (§6.7: initiativtakeren får aldri vite hvem som er spurt om en
 * overtakelse), med ett avsnitt per opplysning: hva byttet gir, og når kollegaen varsles eller må svare.
 */
export function statustekst(f: Vaktforesporsel, tidssone: string, naa: number): Tekstdel[][] {
  if (f.art !== 'bytte' || !f.motpart) return [['Søker etter noen som kan overta vakten.']]
  const { kort, dato } = f.motpart
  const far: Tekstdel[] = [`Hvis ${kort} godtar, får du `, ...byttet(f, dato, f.dato), '.']
  if (f.varsling) {
    const { kl, frist: ventet } = f.varsling
    const varsles = kl > naa ? `varsles ${tidspunkt(tidssone, kl)}` : 'varsles om kort tid'
    return [far, [`${kort} ${varsles}, men kan svare før det. Forventet svarfrist er ${tidspunkt(tidssone, ventet)}. Tidspunktene kan endre seg.`]]
  }
  return f.svarfrist ? [far, [`${kort} svarer innen ${frist(tidssone, f.svarfrist, naa)}.`]] : [far]
}

/** Til mottakeren av et bytte hen kan svare på mens hen har fri (#1258). */
export const SVAR_NA = 'Du kan svare allerede nå hvis du ønsker det. Svarfristen begynner først å løpe når du er tilbake på jobb.'

const TALL = ['null', 'en', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti']
/** Et antall i ord: «tre», og fra elleve med siffer. */
export const tallord = (n: number): string => TALL[n] ?? String(n)

/** Byttene som gjelder den samme av mottakerens egne vakter, samlet (eldst først), så de kan sammenlignes (#1258). */
export function perVakt(f: readonly Vaktforesporsel[]): Vaktforesporsel[][] {
  const m = new Map<string, Vaktforesporsel[]>()
  for (const x of f) {
    const n = x.motpart?.oppforing ?? x.id
    m.set(n, [...(m.get(n) ?? []), x])
  }
  return [...m.values()]
}

/** «To kolleger». */
export const kolleger = (n: number): string => `${tallord(n).replace(/^./, (b) => b.toUpperCase())} kolleger`

/** «To kolleger vil bytte til seg [Vakt 1] tirsdag 19. januar.» over byttene som gjelder den samme vakten. */
export const flereBytter = (f: Vaktforesporsel, antall: number): Tekstdel[] => [`${kolleger(antall)} vil bytte til seg `, ...vakten(f, f.motpart?.dato ?? f.dato), '.']
export const VELG_EN = 'Du kan godta ett av byttene. Da faller de andre bort.'

export const ANSVAR = 'Du har fortsatt ansvar for vakten.'

/** Det som står når lenken gjelder en forespørsel som ikke lenger er aktiv for den innloggede. */
export function avsluttettekst(e: Extract<Enkeltforesporsel, { aktiv: false }>, naa = Date.now()): Riktekst {
  const f = e.foresporsel
  const tilstand = f?.tilstand ?? e.tilstand
  if (f?.rolle === 'initiativtaker') {
    const vakt = vakten(f, f.dato)
    switch (tilstand) {
      case 'gjennomfort':
        return f.art === 'bytte' ? gjennomfort(f) : ['En kollega har overtatt ', ...vakt, '.']
      case 'ingen':
        return ['Ingen kunne overta ', ...vakt, `. ${ANSVAR} Kontakt vaktplanansvarlig hvis du ikke kan ha den.`]
      case 'avslatt':
      case 'utlopt':
        return [`Byttet med ${f.motpart?.kort ?? 'kollegaen'} ble ikke noe av. Du har fortsatt `, ...vakt, '.']
      case 'bortfalt':
        return ['Vaktbyttet er ikke lenger mulig. Vakten du ønsket å bytte med, er ikke lenger tilgjengelig. Du har fortsatt ', ...vakt, '.']
      case 'for_sent':
        return [`Vaktbyttet er ikke lenger mulig. ${f.motpart?.kort ?? 'Kollegaen'} vil ikke ha tilstrekkelig tid til å svare før vakten. Du har fortsatt `, ...vakt, '.']
      case 'trukket':
        return 'Du har trukket forespørselen. Vaktplanen er ikke endret.'
      case 'aktiv':
        return statustekst(f, e.tidssone, naa)[0] ?? ''
      default:
        return 'Forespørselen kan ikke gjennomføres lenger, og er avsluttet. Se vaktplanen for hvem som har vakten.'
    }
  }
  if (tilstand === 'gjennomfort' && f) return gjennomfort(f)
  if (tilstand === 'utlopt') return 'Fristen for å svare er ute. Du trenger ikke gjøre noe.'
  return 'Forespørselen er ikke aktiv lenger. Du trenger ikke gjøre noe.'
}

/** Delene i et varsel i bjella (`deler` i hendelsen): tekst og vakter; `null` når varselet er eldre og bare har teksten. */
export function lesDeler(v: unknown): Tekstdel[] | null {
  const deler = liste(v).flatMap((x): Tekstdel[] => {
    const o = objekt(x)
    const t = tekst(o.t)
    if (t !== null) return [t]
    const vakt = objekt(o.vakt)
    const navn = tekst(vakt.navn)
    return navn ? [{ vakt: utseende(vakt, navn) }] : []
  })
  return deler.length ? deler : null
}
