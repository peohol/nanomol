/**
 * Medarbeiderne slik Medarbeidere-fanen trenger dem, lest fra grunnlaget
 * databasen gir (`public.personal_grunnlag`, docs/personal-database.md,
 * «1:1 med medlemmene» og «Innstillingene»), og vaktandelen endret med
 * domenefunksjonene (`dutyShare.ts`), så appen gir de samme feilene som
 * serveren før noe sendes.
 *
 * Grunnlaget er det databasen avgjør. Det som står her, er bare visningen;
 * hver endring kontrolleres på nytt på serveren (K-TIL-2).
 */
import { can } from '@delt/personal/permissions'
import { addDays } from '@delt/personal/dates'
import { dutySharePercentAt, periodTense, removeOrdinaryDutyShare, removeTemporaryDutyShare, setOrdinaryDutyShare, upsertTemporaryDutyShare } from '@delt/personal/dutyShare'
import type { DutyShareSchedule, IsoDate, PlannerState, Role, StaffCategory, StatusDefinition } from '@delt/personal/types'
import type { Personalgrunnlag } from '../grunnlag'

export interface Kvalifikasjonsperiode {
  status: string
  fra: IsoDate
  til: IsoDate | null
}

/**
 * En periode medarbeideren er med i kalenderen (`personal.perioder_json`).
 * Delen som begynner på oppstartsdatoen (#1067), har `lagtTil`: den første
 * dagen medarbeideren var lagt til, men ikke hadde begynt. Delen som slutter
 * på siste arbeidsdag (#1237) før medlemskapet, har `medlemTil`: medlemskapets
 * siste dag, `null` når det er åpent; `til` er da siste arbeidsdag.
 */
export interface Medlemsperiode {
  fra: IsoDate
  til: IsoDate | null
  lagtTil?: IsoDate
  medlemTil?: IsoDate | null
}

export interface Medarbeider {
  id: string
  navn: string
  /** Stillingen fra profilen; `null` når den mangler (B14). */
  stilling: string | null
  syntetisk: boolean
  aktivFra: IsoDate
  aktivTil: IsoDate | null
  perioder: Medlemsperiode[]
  revisjon: number
  vaktandel: DutyShareSchedule
  /** Bare for planleggerne; ellers tom. */
  kvalifikasjoner: Kvalifikasjonsperiode[]
  /** Vaktene er ikke valgt i den gjeldende perioden (`personal.er_ny`); bare for planleggerne. */
  ny: boolean
  /** Profilbildet: stien i bøtta og når profilen sist ble endret. Mangler uten bilde. */
  bilde?: Profilbilde
}

/** Et profilbilde slik databasen gir det: stien i den private bøtta og når profilen sist ble endret. */
export interface Profilbilde {
  sti: string
  endret: string
}

/** Innstillingene slik kommandoene gir dem tilbake. */
export interface Innstillinger {
  id: string
  revisjon: number
  kvalifikasjoner: Kvalifikasjonsperiode[]
  vaktandel: DutyShareSchedule
  ny: boolean
  /** Periodene etter endringen, når serveren gir dem (fra #1067). */
  perioder?: Medlemsperiode[]
}

const tekst = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const objekt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

const TOM_VAKTANDEL: DutyShareSchedule = { ordinary: [], temporary: [] }

function lesVaktandel(v: unknown): DutyShareSchedule {
  const o = objekt(v)
  return Array.isArray(o.ordinary) && Array.isArray(o.temporary) ? (o as unknown as DutyShareSchedule) : TOM_VAKTANDEL
}

function lesKvalifikasjoner(v: unknown): Kvalifikasjonsperiode[] {
  return liste(v).flatMap((k) => {
    const o = objekt(k)
    const status = tekst(o.status)
    const fra = tekst(o.fra)
    return status && fra ? [{ status, fra, til: tekst(o.til) }] : []
  })
}

/** Navnet på en medarbeider hvis konto er slettet (B9): serveren gir da ikke noe navn. */
export const TIDLIGERE_MEDARBEIDER = 'Tidligere medarbeider'

function lesMedarbeider(v: unknown): Medarbeider | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const aktivFra = tekst(o.aktiv_fra)
  if (!id || !aktivFra) return null
  return {
    id,
    navn: tekst(o.navn) ?? TIDLIGERE_MEDARBEIDER,
    stilling: tekst(o.stilling),
    syntetisk: o.syntetisk === true,
    aktivFra,
    aktivTil: tekst(o.aktiv_til),
    perioder: lesPerioder(o.perioder),
    revisjon: typeof o.revisjon === 'number' ? o.revisjon : 0,
    vaktandel: lesVaktandel(o.vaktandel),
    kvalifikasjoner: lesKvalifikasjoner(o.kvalifikasjoner),
    ny: o.ny === true,
    ...lesBilde(o.bilde),
  }
}

function lesPerioder(v: unknown): Medlemsperiode[] {
  return liste(v).flatMap((p) => {
    const x = objekt(p)
    const fra = tekst(x.fra)
    const lagtTil = tekst(x.lagtTil)
    return fra ? [{ fra, til: tekst(x.til), ...(lagtTil ? { lagtTil } : {}), ...('medlemTil' in x ? { medlemTil: tekst(x.medlemTil) } : {}) }] : []
  })
}

/** Profilbildet fra databasen (`{ sti, endret }`), som et felt som mangler uten bilde. */
export function lesBilde(v: unknown): Pick<Medarbeider, 'bilde'> {
  const o = objekt(v)
  const sti = tekst(o.sti)
  const endret = tekst(o.endret)
  return sti && endret ? { bilde: { sti, endret } } : {}
}

export function lesInnstillinger(v: unknown): Innstillinger {
  const o = objekt(v)
  return {
    id: tekst(o.id) ?? '',
    revisjon: typeof o.revisjon === 'number' ? o.revisjon : 0,
    kvalifikasjoner: lesKvalifikasjoner(o.kvalifikasjoner),
    vaktandel: lesVaktandel(o.vaktandel),
    ny: o.ny === true,
    ...(Array.isArray(o.perioder) ? { perioder: lesPerioder(o.perioder) } : {}),
  }
}

/** Det fanen viser: dagens dato i fagmiljøet, medarbeiderne, stillingene og oppgavene som krever kvalifikasjon. */
export interface Medarbeidergrunnlag {
  iDag: IsoDate
  rolle: Role
  medarbeidere: Medarbeider[]
  stillinger: StaffCategory[]
  /** Oppgavene i dagens oppsett som krever kvalifikasjon og kan velges. */
  oppgaver: StatusDefinition[]
}

export function lesMedarbeidergrunnlag(g: Personalgrunnlag): Medarbeidergrunnlag {
  const regelsett = liste(g.svar.regelsett)
  const gjeldende = objekt(regelsett[regelsett.length - 1])
  return {
    iDag: tekst(g.svar.i_dag) ?? '',
    rolle: g.rolle,
    medarbeidere: liste(g.svar.medarbeidere).flatMap((m) => lesMedarbeider(m) ?? []),
    stillinger: liste(g.svar.kategorier) as StaffCategory[],
    oppgaver: (liste(gjeldende.statuses) as StatusDefinition[]).filter((s) => s.requiresQualification && s.active),
  }
}

/**
 * Periodene medarbeideren er med i kalenderen, uten dagene før
 * oppstartsdatoen (`personal.perioder_json`, også for de syntetiske). Ingen
 * perioder: aldri med, som `personal.aktiv_paa` (avsluttet før oppstart, #1114).
 */
export const medlemsperioder = (m: Medarbeider): readonly Medlemsperiode[] => m.perioder

/** Medlemskapets siste dag i perioden, også når siste arbeidsdag er før (#1237); `null` når det er åpent. */
const medlemTil = (p: Medlemsperiode): IsoDate | null => (p.medlemTil !== undefined ? p.medlemTil : p.til)

/**
 * Med i planleggingen etter i dag: ellers kan innstillingene ikke endres
 * (`personal.aktiv_fremover`). Etter medlemskapet, ikke siste arbeidsdag, så
 * datoen kan fjernes igjen (#1237).
 */
export function erMedFremover(m: Medarbeider, iDag: IsoDate): boolean {
  if (m.syntetisk) return m.aktivTil === null || m.aktivTil > iDag
  return m.perioder.some((p) => {
    const til = medlemTil(p)
    return til === null || til > iDag
  })
}

/**
 * Begynnelsen av medarbeiderens gjeldende periode, som databasen
 * (`personal.er_ny`): den siste medlemskapsperioden, eller `aktiv_fra`. En
 * oppstartsdato flytter den ikke.
 */
export function periodestart(m: Medarbeider): IsoDate {
  return m.perioder.reduce((siste, p) => ((p.lagtTil ?? p.fra) > siste ? (p.lagtTil ?? p.fra) : siste), m.perioder.length ? '' : m.aktivFra)
}

/** Den gjeldende (siste) perioden, som databasen setter datoene for. */
const gjeldende = (m: Medarbeider): Medlemsperiode | undefined => m.perioder.reduce<Medlemsperiode | undefined>((a, p) => (!a || p.fra > a.fra ? p : a), undefined)

/**
 * Oppstartsdatoen i den gjeldende perioden (#1067): den første arbeidsdagen,
 * og dagen medarbeideren ble lagt til. `null` uten oppstartsdato.
 */
export function oppstart(m: Medarbeider): { dato: IsoDate; lagtTil: IsoDate } | null {
  const siste = gjeldende(m)
  return siste?.lagtTil ? { dato: siste.fra, lagtTil: siste.lagtTil } : null
}

/** Siste arbeidsdag i den gjeldende perioden (#1237); `null` uten. */
export function slutt(m: Medarbeider): IsoDate | null {
  const siste = gjeldende(m)
  return siste?.medlemTil !== undefined ? siste.til : null
}

/** Den første arbeidsdagen til en medarbeider som er lagt til, men ikke har begynt `iDag` (#1158); ellers `null`. */
export function begynner(m: Medarbeider | undefined, iDag: IsoDate): IsoDate | null {
  const o = m ? oppstart(m) : null
  return o && iDag < o.dato ? o.dato : null
}

/** Har medarbeideren ennå ikke begynt dagen: lagt til, men før oppstartsdatoen (#1067)? */
export const ikkeBegyntPaa = (m: Medarbeider, dag: IsoDate): boolean => medlemsperioder(m).some((p) => p.lagtTil !== undefined && p.lagtTil <= dag && dag < p.fra)

/** Har medarbeideren sluttet dagen: etter siste arbeidsdag, men fortsatt medlem (#1237)? */
export const sluttetPaa = (m: Medarbeider, dag: IsoDate): boolean =>
  medlemsperioder(m).some((p) => p.medlemTil !== undefined && p.til !== null && p.til < dag && (p.medlemTil === null || dag <= p.medlemTil))

/** Kvalifikasjonene som gjelder i dag. */
export function kvalifisertI(m: Medarbeider, iDag: IsoDate): string[] {
  return [...new Set(m.kvalifikasjoner.filter((k) => k.fra <= iDag && (k.til === null || iDag <= k.til)).map((k) => k.status))].sort()
}

/** Lesemodellen gir kvalifikasjonene bare dem som planlegger (`editCalendar`, som `personal_grunnlag`). */
export const serKvalifikasjoner = (rolle: Role): boolean => can(rolle, 'editCalendar')

/** Om rollen kan åpne en medarbeider og endre noe; serveren kontrollerer hver endring. */
export const kanEndreMedarbeidere = (rolle: Role): boolean => can(rolle, 'editPeople') || can(rolle, 'editDutyShare')

/**
 * Ny i kalenderen: vaktene er ikke valgt i den gjeldende perioden, så en
 * planlegger bør velge dem (§8.5). Databasen avgjør det (`personal.er_ny`), og
 * et valg uten vakter kvitterer også.
 */
export const erNy = (m: Medarbeider): boolean => m.ny

/**
 * Medarbeiderne fanen viser: de som er med fremover, for planleggerne de nye
 * først, ellers i rekkefølgen fra databasen.
 */
export function iFanen(g: Medarbeidergrunnlag): Medarbeider[] {
  const med = g.medarbeidere.filter((m) => erMedFremover(m, g.iDag))
  if (!serKvalifikasjoner(g.rolle)) return med
  return [...med.filter(erNy), ...med.filter((m) => !erNy(m))]
}

export const vaktandelI = (m: Medarbeider, dag: IsoDate): number => dutySharePercentAt(m.vaktandel, dag)

/** En ordinær vaktandel som periode: til dagen før den neste begynner. */
export interface OrdinaerPeriode {
  fra: IsoDate
  til: IsoDate | null
  prosent: number
  tid: 'past' | 'current' | 'future'
}

/**
 * Den ordinære vaktandelen som perioder, tidligere, gjeldende og fremtidige
 * (§6.2), med når hver gjelder etter `periodTense`. Bare de fremtidige kan
 * fjernes; de andre står som historikk.
 */
export function ordinaerePerioder(m: Medarbeider, iDag: IsoDate): OrdinaerPeriode[] {
  const sortert = [...m.vaktandel.ordinary].sort((a, b) => a.from.localeCompare(b.from))
  return sortert.map((o, i) => {
    const neste = sortert[i + 1]
    const til = neste ? addDays(neste.from, -1) : null
    return { fra: o.from, til, prosent: o.percent, tid: periodTense({ from: o.from, to: til ?? undefined }, iDag) }
  })
}

/**
 * En endring av vaktandelen, gjort med domenefunksjonene på denne ene
 * medarbeideren. De trenger bare medarbeideren og vaktandelene av tilstanden,
 * og kaster `DomainError` med de samme meldingene som serveren.
 */
export type Vaktandelendring =
  | { slag: 'ordinaer'; fra: IsoDate; prosent: number }
  | { slag: 'fjern-ordinaer'; fra: IsoDate }
  | { slag: 'midlertidig'; fra: IsoDate; til: IsoDate; prosent: number; id?: string }
  | { slag: 'fjern-midlertidig'; id: string }

export function endreVaktandel(m: Medarbeider, rolle: Role, endring: Vaktandelendring, iDag: IsoDate): DutyShareSchedule {
  const tilstand = { people: [{ id: m.id }], dutyShares: { [m.id]: m.vaktandel } } as unknown as PlannerState
  const etter = (() => {
    switch (endring.slag) {
      case 'ordinaer':
        return setOrdinaryDutyShare(tilstand, rolle, m.id, endring.fra, endring.prosent, iDag)
      case 'fjern-ordinaer':
        return removeOrdinaryDutyShare(tilstand, rolle, m.id, endring.fra, iDag)
      case 'midlertidig':
        return upsertTemporaryDutyShare(tilstand, rolle, m.id, { id: endring.id, from: endring.fra, to: endring.til, percent: endring.prosent }, iDag)
      case 'fjern-midlertidig':
        return removeTemporaryDutyShare(tilstand, rolle, m.id, endring.id, iDag)
    }
  })()
  return etter.dutyShares[m.id] ?? TOM_VAKTANDEL
}

