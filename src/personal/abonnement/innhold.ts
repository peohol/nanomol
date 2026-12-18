/**
 * Innholdet i et kalenderabonnement (#993, docs/personal-kalenderabonnement.md):
 * fra det `public.personal_kalenderabonnement_hent` gir, til hendelsene i
 * kalenderfila (`lagIcs`).
 *
 * Databasen har alt avgjort hva medarbeideren får se: bare egne registreringer
 * i den operative kalenderen (publiserte vakter), egne forløp og aktivitetene
 * som gjelder hen etter målgruppen, uten merknader, beskrivelser og fritak.
 * Her avgjøres bare hvordan det blir hendelser, med kalenderens egne regler og
 * grenser:
 *
 * - **Forløpene** (`personal_forlop`) er periodene slik kalenderen viser dem.
 *   Et forløp blir én heldagshendelse over alle dagene, også tomme fridager
 *   periodene går over. Det deles der statusen ikke gjelder: ved unntak i en
 *   serie og ved dager med en annen registrering. Har en dag i perioden
 *   klokkeslett, blir hver registrerte dag en hendelse for seg, med tiden.
 * - **Valgene** (`abonnementsslag`) avgjør om en status er med, som vakt eller
 *   som øvrig status, etter regelsettet for datoen (`rulesForDate`).
 * - **Aktivitetene** blir én hendelse per forekomst, med klokkeslett når den
 *   er på én dag og har tid.
 *
 * UID-ene er stabile så lenge hendelsen er den samme (statusen og første
 * dag), og bundet til abonnementet, så ingen ID fra kalenderen står i fila.
 */
import { addDays, isIsoDate } from '@delt/personal/dates'
import { statusFamily } from '@delt/personal/catalog'
import { rulesForDate } from '@delt/personal/rules'
import { abonnementsslag, lesAbonnementsvalg, type Abonnementsvalg } from '@delt/personal/kalenderabonnement'
import type { IsoDate, RuleSet, Unit } from '@delt/personal/types'
import { personaladresse } from '../../domain/rute'
import { lesEnhet, liste, objekt, tall, tekst } from '../kalender/data'
import type { Kalenderhendelse, Kalenderinnhold } from './ics'

/** Én egen registrering slik hentingen gir den. */
interface Registrering {
  dato: IsoDate
  status: string
  tid?: { start: number; slutt: number }
  endret?: string
}

/** Ett eget forløp (periode) slik hentingen gir det. */
interface Periode {
  status: string
  fra: IsoDate
  til: IsoDate
  unntak: Set<IsoDate>
}

interface Aktivitet {
  id: string
  dato: IsoDate
  sluttdato: IsoDate
  fra?: number
  til?: number
  tittel: string
  endret?: string
}

/** Det `public.personal_kalenderabonnement_hent` gir, lest og kontrollert. */
export interface Abonnementsgrunnlag {
  /** Abonnementets ID: gjør UID-ene unike uten å avsløre noe fra kalenderen. */
  abonnement: string
  fagmiljo: string
  iDag: IsoDate
  fra: IsoDate
  til: IsoDate
  enhet: Unit
  valg: Abonnementsvalg
  regelsett: RuleSet[]
  registreringer: Registrering[]
  perioder: Periode[]
  /** Siste endring per dag (også slettinger), fra endringsloggen. */
  endringer: Map<IsoDate, string>
  /** Sist oppsettet eller abonnementets valg ble endret (statusnavn, hva som er med). */
  grunnendret?: string
  aktiviteter: Aktivitet[]
}

const dato = (v: unknown): IsoDate | null => (isIsoDate(v) ? v : null)

function lesTid(v: unknown): { start: number; slutt: number } | undefined {
  const o = objekt(v)
  const start = tall(o.start) ?? tall(o.fra)
  const slutt = tall(o.end) ?? tall(o.til)
  return start !== null && slutt !== null && start >= 0 && start < slutt && slutt <= 1440 ? { start, slutt } : undefined
}

/** Svaret fra databasen, eller `null` når det mangler noe vesentlig. */
export function lesAbonnementsgrunnlag(v: unknown): Abonnementsgrunnlag | null {
  const o = objekt(v)
  const abonnement = tekst(o.abonnement)
  const fagmiljo = tekst(o.fagmiljo)
  const iDag = dato(o.i_dag)
  const fra = dato(o.fra)
  const til = dato(o.til)
  const regelsett = (liste(o.regelsett) as RuleSet[]).filter((r) => typeof r?.version === 'number' && Array.isArray(r.statuses)).sort((a, b) => a.version - b.version)
  if (!abonnement || !fagmiljo || !iDag || !fra || !til || !regelsett.length) return null
  return {
    abonnement,
    fagmiljo,
    iDag,
    fra,
    til,
    enhet: lesEnhet(o.enhet, fagmiljo),
    valg: lesAbonnementsvalg(o.valg),
    regelsett,
    registreringer: liste(o.oppforinger).flatMap((x) => {
      const r = objekt(x)
      const d = dato(r.dato)
      const status = tekst(r.status)
      if (!d || !status) return []
      const tid = lesTid(r.tid)
      return [{ dato: d, status, ...(tid ? { tid } : {}), ...(tekst(r.endret) ? { endret: r.endret as string } : {}) }]
    }),
    perioder: liste(o.forlop).flatMap((x) => {
      const f = objekt(x)
      const status = tekst(f.status)
      const fra = dato(f.fra)
      const til = dato(f.til)
      if (!status || !fra || !til || til < fra) return []
      return [{ status, fra, til, unntak: new Set(liste(f.unntak).flatMap((u) => dato(u) ?? [])) }]
    }),
    endringer: new Map(Object.entries(objekt(o.endringer)).flatMap(([d, kl]) => (dato(d) && tekst(kl) ? [[d, kl as string] as const] : []))),
    ...(tekst(o.grunnendret) ? { grunnendret: o.grunnendret as string } : {}),
    aktiviteter: liste(o.aktiviteter).flatMap((x) => {
      const a = objekt(x)
      const id = tekst(a.id)
      const d = dato(a.dato)
      const tittel = tekst(a.tittel)
      if (!id || !d || !tittel) return []
      const slutt = dato(a.sluttdato) ?? d
      const fra = tall(a.fra)
      const til = tall(a.til)
      return [{ id, dato: d, sluttdato: slutt < d ? d : slutt, tittel, ...(fra !== null ? { fra } : {}), ...(til !== null ? { til } : {}), ...(tekst(a.endret) ? { endret: a.endret as string } : {}) }]
    }),
  }
}

const KATEGORI = { vakt: 'Vakt', status: 'Status', aktivitet: 'Aktivitet' } as const

/** Navnet en status har i abonnementet: det kalenderen viser, og et ønske sier at det er et ønske. */
export function statusnavn(rules: RuleSet, statusId: string): string | null {
  const s = rules.statuses.find((x) => x.id === statusFamily(rules, statusId))
  if (!s) return null
  return s.wish && !/ønske/i.test(s.name) ? `Ønske: ${s.name}` : s.name
}

/** Det seneste av to tidspunkter (ISO 8601 fra databasen, sammenlignet som tid). */
const senest = (a: string | undefined, b: string | undefined): string | undefined => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b)

/**
 * Hendelsene i abonnementet. `opphav` er adressen til Nanomol (som lenken),
 * så hver hendelse kan lenke tilbake til dagen.
 */
export function abonnementshendelser(g: Abonnementsgrunnlag, opphav: string): Kalenderhendelse[] {
  const tilstand = { unit: g.enhet, rules: g.regelsett[g.regelsett.length - 1]!, ruleVersions: g.regelsett.slice(0, -1) }
  const reglerFor = (d: IsoDate) => rulesForDate(tilstand, d, g.iDag)
  const slagFor = (d: IsoDate, status: string) => abonnementsslag(g.valg, reglerFor(d), status)
  const url = (d: IsoDate) => `${opphav}/${personaladresse(undefined, d, g.fagmiljo)}`
  const uid = (...deler: string[]) => `${deler.join('-')}.${g.abonnement}@nanomol.no`
  // Registreringene hver dag (flere statuser samme dag, #1028).
  const pa = new Map<IsoDate, Registrering[]>()
  for (const r of g.registreringer) pa.set(r.dato, [...(pa.get(r.dato) ?? []), r])
  const sistEndret = (d: IsoDate) => (pa.get(d) ?? []).reduce<string | undefined>((m, r) => senest(m, r.endret), undefined)
  // Sist endret for en hendelse fra `fra` til `til`: registreringene, endringene
  // dagen før, i og etter (en periode som krymper eller vokser), og oppsettet.
  const endretMellom = (fra: IsoDate, til: IsoDate): string | null => {
    let m = g.grunnendret
    for (let d = addDays(fra, -1); d <= addDays(til, 1); d = addDays(d, 1)) {
      m = senest(m, g.endringer.get(d))
      if (d >= fra && d <= til) m = senest(m, sistEndret(d))
    }
    return m ?? null
  }
  const dekket = new Set<Registrering>()
  const ut: Kalenderhendelse[] = []

  // Én hendelse for en registrert dag, med tiden når den har en. Den samme statusen flere ganger samme dag
  // (Møte) får et nummer etter den første, så UID-ene er ulike.
  const dag = (r: Registrering) => {
    const slag = slagFor(r.dato, r.status)
    const tittel = statusnavn(reglerFor(r.dato), r.status)
    if (!slag || !tittel) return
    const n = (pa.get(r.dato) ?? []).filter((x) => x.status === r.status).indexOf(r)
    ut.push({ uid: n > 0 ? uid('d', r.status, r.dato, String(n + 1)) : uid('d', r.status, r.dato), tittel, fra: r.dato, til: r.dato, tid: r.tid ?? null, endret: endretMellom(r.dato, r.dato), url: url(r.dato), kategori: KATEGORI[slag] })
  }

  for (const p of g.perioder) {
    // Delene av perioden der statusen gjelder, høyst til vinduets slutt. Før
    // vinduet kjenner vi bare forløpet og unntakene, og stoler på dem, så
    // starten (og UID-en) står fast mens vinduet flytter seg.
    const deler: { fra: IsoDate; til: IsoDate }[] = []
    let start: IsoDate | null = null
    let forrige: IsoDate | null = null
    const slutt = p.til > g.til ? g.til : p.til
    for (let d = p.fra; d <= slutt; d = addDays(d, 1)) {
      const rs = pa.get(d) ?? []
      const har = !p.unntak.has(d) && (d < g.fra ? true : rs.some((r) => r.status === p.status))
      const annen = p.unntak.has(d) || (rs.length > 0 && !rs.some((r) => r.status === p.status))
      if (har) {
        start ??= d
        forrige = d
      } else if (annen && start) {
        deler.push({ fra: start, til: forrige! })
        start = forrige = null
      }
    }
    // En periode som fortsetter etter vinduet, går til vinduets slutt; ellers til siste dag med statusen.
    if (start) deler.push({ fra: start, til: p.til > g.til ? slutt : forrige! })
    for (const del of deler) {
      if (del.til < g.fra) continue
      const registrerte: Registrering[] = []
      let flere = false
      for (let d = del.fra; d <= del.til; d = addDays(d, 1)) {
        // En registrering hører til ett forløp: to møter samme dag er to forløp med de samme dagene (#1028).
        const like = (pa.get(d) ?? []).filter((r) => r.status === p.status && !dekket.has(r))
        flere ||= like.length > 1
        for (const r of like) registrerte.push(r), dekket.add(r)
      }
      if (!registrerte.length) continue
      // Med klokkeslett, eller flere av statusen samme dag (to møter), blir hver registrering sin egen hendelse.
      if (flere || registrerte.some((r) => r.tid)) {
        registrerte.forEach(dag)
        continue
      }
      const slag = slagFor(del.fra, p.status)
      const tittel = statusnavn(reglerFor(del.fra), p.status)
      if (!slag || !tittel) continue
      ut.push({ uid: uid('p', p.status, del.fra), tittel, fra: del.fra, til: del.til, tid: null, endret: endretMellom(del.fra, del.til), url: url(del.fra), kategori: KATEGORI[slag] })
    }
  }
  // Registreringer ingen periode dekker (for sikkerhets skyld): én hendelse hver.
  for (const r of [...pa.values()].flat()) if (!dekket.has(r) && r.dato >= g.fra && r.dato <= g.til) dag(r)

  for (const a of g.aktiviteter) {
    const enDag = a.dato === a.sluttdato
    const tid = enDag && a.fra !== undefined && a.til !== undefined && a.fra >= 0 && a.fra < a.til && a.til <= 1440 ? { start: a.fra, slutt: a.til } : null
    ut.push({ uid: uid('a', a.id.replace(/[^A-Za-z0-9-]/g, '-')), tittel: a.tittel, fra: a.dato, til: a.sluttdato, tid, endret: senest(a.endret, g.grunnendret) ?? null, url: url(a.dato), kategori: KATEGORI.aktivitet })
  }
  return ut
}

/** Kalenderen for abonnementet: navnet etter fagmiljøet, klokkeslettene i fagmiljøets tidssone. */
export function abonnementskalender(g: Abonnementsgrunnlag, opphav: string): Kalenderinnhold {
  return {
    navn: g.enhet.name ? `Nanomol – ${g.enhet.name}` : 'Nanomol',
    tidssone: g.enhet.timeZone,
    hendelser: abonnementshendelser(g, opphav),
  }
}
