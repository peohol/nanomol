/**
 * Sammenhengende statuser i appen (#843, `@delt/personal/forlop`): databasens
 * forløp for tidsrommet en visning viser (`personal_forlop`), så slutten på et
 * fravær og «inntil videre» er kjent også utenfor det som er hentet, og
 * oppslaget visningene og forsiden bruker. Innenfor tidsrommet regnes
 * forløpet av registreringene slik de vises (også en endring som venter på
 * svar); databasen gir bare det som ligger utenfor.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, delTidsrom } from '@delt/personal/dates'
import { forlopRundt, type Forlop, type Uttrykkelig } from '@delt/personal/forlop'
import type { Datert, Periodeopplysninger } from '@delt/personal/perioder'
import { canCombine } from '@delt/personal/kombinasjoner'
import { cellIndex, cellKey, entriesAt, periodenesBrodager, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, RuleSet, TimeRange } from '@delt/personal/types'
import { MAKS_DAGER } from '../aktiviteter/hent'
import type { UttrykkeligFor } from './kladdmodell'
import { kall } from './api'
import { liste, objekt, tall, tekst } from './data'
import { gjeldendeVisning, lesDelen, naa, skrivDelen, useLagernokkel } from './mellomlager'

function lesDatert<T>(v: unknown, les: (x: unknown) => T | null): Datert<T>[] {
  return liste(v).flatMap((x) => {
    const o = objekt(x)
    const verdi = les(o.verdi)
    const spenn = liste(o.spenn).flatMap((s) => {
      const fra = tekst(objekt(s).fra)
      const til = tekst(objekt(s).til)
      return fra && til ? [{ fra, til }] : []
    })
    return verdi !== null && spenn.length ? [{ verdi, spenn }] : []
  })
}

const lesTid = (v: unknown): TimeRange | null => {
  const start = tall(objekt(v).start)
  const end = tall(objekt(v).end)
  return start !== null && end !== null ? { start, end } : null
}

/** Opplysningene slik `personal_forlop` gir dem (#860 A), eller `undefined` uten noen. */
function lesOpplysninger(v: unknown): Periodeopplysninger | undefined {
  const o = objekt(v)
  const merknader = lesDatert(o.merknader, tekst)
  const tider = lesDatert(o.tider, lesTid)
  return merknader.length || tider.length ? { merknader, tider } : undefined
}

/**
 * Forløpene som berører tidsrommet, med start og slutt også utenfor det, i kall på høyst 400 dager (et bredt vindu i
 * tidslinjen kan være lengre, #894). Et forløp over en grense kommer med én gang.
 */
export async function hentForlop(fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Forlop[]> {
  const svar = await Promise.all(delTidsrom(fra, til, MAKS_DAGER).map(([a, b]) => hentForlopBit(fagmiljo, a, b)))
  const sett = new Set<string>()
  return svar.flat().filter((f) => {
    const n = `${f.medarbeider}|${f.status}|${f.fra}|${f.serie ?? ''}`
    return !sett.has(n) && !!sett.add(n)
  })
}

const hentForlopBit = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Forlop[]> =>
  kall('personal_forlop', { fagmiljo, fra, til }, (svar) =>
    liste(svar).flatMap((x) => {
      const o = objekt(x)
      const medarbeider = tekst(o.medarbeider)
      const status = tekst(o.status)
      const f = tekst(o.fra)
      const t = tekst(o.til)
      const serie = tekst(o.serie)
      const unntak = liste(o.unntak).flatMap((u) => tekst(u) ?? [])
      const opplysninger = lesOpplysninger(o.opplysninger)
      const uttrykkelig = liste(o.uttrykkelig).flatMap((u) => {
        const fra = tekst(objekt(u).fra)
        const til = tekst(objekt(u).til)
        return fra && til ? [{ fra, til }] : []
      })
      return medarbeider && status && f && t
        ? [
            {
              medarbeider,
              status,
              fra: f,
              til: t,
              ...(o.apen === true ? { apen: true } : {}),
              ...(serie ? { serie } : {}),
              ...(unntak.length ? { unntak } : {}),
              ...(opplysninger ? { opplysninger } : {}),
              ...(uttrykkelig.length ? { uttrykkelig } : {}),
            },
          ]
        : []
    }),
  )

const INGEN: readonly UttrykkeligFor[] = []

/** Forløpet for en medarbeider og dag, eller `undefined` uten status. */
/**
 * Forløpet medarbeideren har på datoen: for `statusId` når dagen har flere statuser (#1028), ellers for hovedstatusen.
 * `serie` (`null`: uten serie) velger registreringen når dagen har statusen flere ganger (to møter).
 */
export type Forlopsoppslag = (personId: string, dato: IsoDate, statusId?: string, serie?: string | null) => Omit<Forlop, 'medarbeider'> | undefined

const INGEN_FORLOP: readonly Forlop[] = []

/**
 * Oppslaget for tidsrommet `fra`–`til` av registreringene i `state` (det som vises) og databasens forløp (`kjente`).
 * Forløpene går over tomme fridager der periodene går over fridagene (`periodenesBrodager`, #849), før og etter i dag
 * likt (#989). Et forløp regnes én gang og huskes for alle dagene i det (#1112): å slå opp hver dag i en periode på et
 * år er ett løp, ikke ett per dag.
 */
export function forlopsoppslag(
  state: PlannerState,
  today: IsoDate,
  fra: IsoDate,
  til: IsoDate,
  kjente: readonly Forlop[] = INGEN_FORLOP,
  /** De uttrykkelige periodene med dager i kladden (`personal_kladd`), for kladdvisningen (#951). */
  iKladden: readonly UttrykkeligFor[] = INGEN,
): Forlopsoppslag {
  const idx = cellIndex(state.entries as CalendarEntry[])
  const perPerson = new Map<string, Forlop[]>()
  for (const f of kjente) perPerson.set(f.medarbeider, [...(perPerson.get(f.medarbeider) ?? []), f])
  const husket = new Map<string, ReturnType<Forlopsoppslag>>()
  // Før og etter i dag likt (#989): som databasen.
  const brodag = periodenesBrodager(state, today)
  const broer = new Map<IsoDate, boolean>()
  const bro = (d: IsoDate) => {
    let b = broer.get(d)
    if (b === undefined) broer.set(d, (b = brodag(d)))
    return b
  }
  // De eksplisitte unntakene i serieperiodene (#860 A) og de uttrykkelige periodene over fridagene (#951) databasen
  // kjenner, per medarbeider og status.
  const unntak = new Map<string, Set<string>>()
  const uttrykkelig = new Map<string, Uttrykkelig[]>()
  for (const f of kjente) {
    const n = `${f.medarbeider}|${f.status}`
    for (const u of f.unntak ?? []) unntak.set(n, (unntak.get(n) ?? new Set()).add(u))
    for (const u of f.uttrykkelig ?? []) uttrykkelig.set(n, [...(uttrykkelig.get(n) ?? []), { status: f.status, ...u }])
  }
  for (const { medarbeider, ...u } of iKladden) uttrykkelig.set(`${medarbeider}|${u.status}`, [...(uttrykkelig.get(`${medarbeider}|${u.status}`) ?? []), u])
  // Møte og Undervisning er bare forløpet til sin egen serie (#1028): om statusen kan stå flere ganger den dagen.
  const flerePer = new Map<RuleSet, Map<string, boolean>>()
  const flere = (dato: IsoDate, status: string) => {
    const regler = rulesForDate(state, dato, today)
    let per = flerePer.get(regler)
    if (!per) flerePer.set(regler, (per = new Map()))
    let svar = per.get(status)
    if (svar === undefined) per.set(status, (svar = canCombine(regler, status, status)))
    return svar
  }
  return (personId, dato, statusId, serie) => {
    const liste = (d: IsoDate) => (d >= fra && d <= til && idx.has(cellKey(personId, d)) ? entriesAt(state, personId, d, today) : [])
    // En dag uten status har ikke noe forløp.
    if (!liste(dato).length) return undefined
    // Statusen forløpet gjelder: den som er spurt etter, ellers hovedstatusen; på andre dager registreringen med
    // den, eller hovedstatusen der (en annen status avslutter forløpet).
    const hoved = statusId ?? liste(dato)[0]?.statusId
    const nokkel = (d: IsoDate) => `${cellKey(personId, d)}|${hoved ?? ''}|${serie === undefined ? '' : (serie ?? '-')}`
    const k = nokkel(dato)
    if (husket.has(k)) return husket.get(k)
    // Med statusen flere ganger samme dag: registreringen i serien som er spurt etter.
    const celle = (d: IsoDate) => {
      const l = liste(d)
      return l.find((e) => e.statusId === hoved && (serie === undefined || (e.series ?? null) === serie)) ?? l.find((e) => e.statusId === hoved) ?? l[0]
    }
    const f = forlopRundt(
      {
        status: (d) => celle(d)?.statusId,
        fra,
        til,
        bro,
        innhold: (d) => {
          const e = celle(d)
          return { ...(e?.time ? { tid: e.time } : {}), ...(e?.note ? { merknad: e.note } : {}), ...(e?.series ? { serie: e.series } : {}) }
        },
        unntak: (d, status) => !!unntak.get(`${personId}|${status}`)?.has(d) && celle(d)?.statusId !== status,
        uttrykkelig: (status) => uttrykkelig.get(`${personId}|${status}`) ?? [],
        flere: (status) => flere(dato, status),
      },
      dato,
      perPerson.get(personId),
    )
    husket.set(k, f)
    // De andre dagene med statusen i det samme forløpet gir det samme svaret for det samme spørsmålet (løpet fra
    // hver av dem ender på de samme dagene), så de slås ikke opp hver for seg. Ikke for en status som kan stå flere
    // ganger samme dag: der er forløpet serien til registreringen på dagen det spørres om.
    if (f && f.status === hoved && !flere(dato, hoved))
      for (let d = f.fra < fra ? fra : f.fra, siste = f.til > til ? til : f.til; d <= siste; d = addDays(d, 1))
        if (d !== dato && celle(d)?.statusId === hoved && !flere(d, hoved)) husket.set(nokkel(d), f)
    return f
  }
}

/**
 * Oppslaget for tidsrommet `fra`–`til`: registreringene (det som vises) og
 * databasens forløp, hentet på nytt når tidsrommet eller `klokke` endres (en
 * ringing i kalenderen, en ny plan på forsiden); til det er gjort, gjelder de
 * forrige. Feiler hentingen, regnes forløpene bare av det som er hentet (`forlopsoppslag`).
 */
export function useForlop(
  fagmiljo: string,
  state: PlannerState,
  today: IsoDate,
  fra: IsoDate,
  til: IsoDate,
  klokke: unknown,
  /** De uttrykkelige periodene med dager i kladden (`personal_kladd`), for kladdvisningen (#951). */
  iKladden: readonly UttrykkeligFor[] = INGEN,
): Forlopsoppslag {
  const k = useLagernokkel(fagmiljo)
  /** Forløpene for tidsrommet i mellomlageret (#898), med om de er ferske. */
  const lagret = (f: IsoDate, t: IsoDate) => (k ? lesDelen<Forlop[]>(k, null, 'forlop', f, t) : null)
  const [kjente, settKjente] = useState<{ fagmiljo: string; forlop: Forlop[] }>(() => ({ fagmiljo, forlop: lagret(fra, til)?.verdi ?? [] }))
  const forrigeKlokke = useRef(klokke)
  useEffect(() => {
    let aktiv = true
    const endret = forrigeKlokke.current !== klokke
    forrigeKlokke.current = klokke
    const x = lagret(fra, til)
    if (x) settKjente((f) => (f.forlop === x.verdi ? f : { fagmiljo, forlop: x.verdi }))
    // Det som ligger i lageret og er ferskt, hentes ikke på nytt, med mindre kalenderen har ringt siden.
    if (x?.fersk && !endret) return
    const ved = naa()
    const visning = k && gjeldendeVisning(k)
    hentForlop(fagmiljo, fra, til)
      .then((forlop) => {
        if (k) skrivDelen(k, visning ?? null, 'forlop', fra, til, forlop, ved)
        if (aktiv) settKjente({ fagmiljo, forlop })
      })
      .catch(() => aktiv && !x && settKjente({ fagmiljo, forlop: [] }))
    return () => {
      aktiv = false
    }
  }, [fagmiljo, fra, til, klokke]) // eslint-disable-line react-hooks/exhaustive-deps
  // Forløpene fra forrige tidsrom gjelder til de nye er hentet (de er like sanne, bare kanskje ikke alle), så
  // pillene ved kantene ikke blinker når tidslinjen flyttes (#894).
  const brukbare = kjente.fagmiljo === fagmiljo ? kjente.forlop : INGEN_FORLOP
  return useMemo(() => forlopsoppslag(state, today, fra, til, brukbare, iKladden), [state, today, brukbare, fra, til, iKladden])
}
