/**
 * Forløpssimulatoren: periodene og de gjentakende statusene.
 *
 * - `periode-sett`: en ny periode (også på ubestemt tid, med klokkeslett og merknad).
 * - `periode-endre`: forleng, forkort, flytt starten, flytt hele, del (fjern
 *   noen dager midt i), avslutt, fjern, bytt status, ny merknad, gjør ubestemt.
 * - `serie-ny`: en gjentakende status (hver uke, annenhver uke, hver måned …),
 *   også laget fra en registrering som står (kilden).
 * - `serie-endre`: endre eller slette med omfanget «bare denne», «denne og
 *   senere» eller «alle», og angre av opprettelsen (frigi).
 *
 * Periodene planlegges med appens egen planlegger (`planleggPeriode`) mot det
 * aktøren får lese, og lagres med `personal_endre_perioder`, slik appen gjør:
 * planleggeren er her «appen» som lager kommandoen, ikke fasiten. Etterpå
 * kontrolleres det planen lovet (dagene som skulle få statusen) mot tabellene.
 */
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { kanLagres, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodereferanse, type Periodevalg } from '@delt/personal/periodeplan'
import { endreFra, nySerie, serieendringFra, type Statusserie } from '@delt/personal/statusserier'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import { lesStatusserie } from '../../../personal/gjentakelse/statusserieapi'
import type { Celleversjon } from '../../../personal/kalender/data'
import { erstatning, lesKladdsvar } from '../../../personal/kalender/kladdmodell'
import { periodekall } from '../../../personal/perioder/periodelagring'
import { tilstand, type Grunnlag, type Oppforing } from '../database'
import { EGNE, redigerer, tilfeldigDato, tilfeldigFeriestart, tilfeldigMerknad, tilfeldigTid } from './app'
import type { Bilde } from './bilde'
import { BEMANNET, pluss, ukedag } from './fasit'
import { aktive, aktivePlanleggere } from './hendelser-kalender'
import type { Prng } from './prng'
import { hoppet, somUtfall, type Hendelse, type Hendelsestype, type Kontekst, type Utfall } from './typer'
import type { Navn, Rpcsvar, Verden } from './verden'

const kalender = async (v: Verden, aktor: Navn, fra: string, til: string): Promise<Oppforing[]> => {
  const svar = await v.rpc(aktor, 'personal_kalender', { fagmiljo: v.F, fra, til })
  if (svar.error) throw new Error(`Kalenderen kunne ikke leses: ${svar.error.message}`)
  return (svar.data as { oppforinger: Oppforing[] }).oppforinger
}

/** Tidsbruken i planleggeren (ms), til å se hvor tiden går. */
export const plantid = { n: 0, ms: 0 }

/** Kalenderen slik aktøren ser den i tidsrommet, som grunnlaget appens periodeplanlegger får. */
export async function se(v: Verden, aktor: Navn, fra: string, til: string) {
  const g = (await v.rpc(aktor, 'personal_grunnlag', { fagmiljo: v.F })).data as Grunnlag
  const rader = await kalender(v, aktor, fra, til)
  const state: PlannerState = tilstand(g, rader)
  const versjoner = new Map<string, Celleversjon>(rader.map((o) => [o.id, { revisjon: o.revisjon, ...(o.fritak_revisjon !== undefined ? { fritakRevisjon: o.fritak_revisjon } : {}) }]))
  const rediger = redigerer(aktor)
  const kladdsvar = rediger ? await v.rpc(aktor, 'personal_kladd', { fagmiljo: v.F }) : null
  const kladd: Kladd | null = kladdsvar && !kladdsvar.error ? lesKladdsvar(kladdsvar.data).kladd : null
  const seriesvar = await v.rpc(aktor, 'personal_statusserier', { fagmiljo: v.F })
  const serier: Statusserie[] = seriesvar.error ? [] : (seriesvar.data as unknown[]).flatMap((s) => lesStatusserie(s) ?? [])
  const versjon = (e: CalendarEntry) => versjoner.get(e.id)
  const iDag = g.i_dag
  const g2: Periodegrunnlag = {
    state: kladd ? kladdTilstand(state, kladd, iDag).state : state,
    role: g.rolle as Role,
    meg: v.medarbeider.get(aktor) ?? null,
    today: iDag,
    serier,
    revisjon: (e) => versjon(e)?.revisjon,
    // Appen vet hva den har hentet: utenfor vinduet planlegger den ikke.
    hentet: (a, b) => a >= fra && b <= til,
    ...(rediger ? { lag: { operativ: state, kladd } } : {}),
  }
  return {
    iDag,
    state,
    serier,
    rader,
    plan: (op: Periodeoperasjon, valg?: Periodevalg) => {
      const t0 = performance.now()
      try {
        return planleggPeriode(g2, op, valg)
      } finally {
        plantid.n += 1
        plantid.ms += performance.now() - t0
      }
    },
    kall: (pl: Periodeplan) => periodekall(pl.endring, { versjon, erstatter: erstatning(state, (e) => versjon(e)?.revisjon, () => new Error('Ikke hentet.')) }),
  }
}

/** Planlegger med valgene dialogen ville bedt om (bare dem), og lagrer. */
async function planleggOgLagre(k: Kontekst, hvem: Navn, fra: string, til: string, op: (s: Awaited<ReturnType<typeof se>>) => Periodeoperasjon | string, valg: Periodevalg): Promise<Utfall> {
  const s = await se(k.v, hvem, fra, til)
  const operasjon = op(s)
  if (typeof operasjon === 'string') return hoppet(operasjon)
  let plan: Periodeplan
  try {
    plan = s.plan(operasjon)
    if (plan.trengerValg.length) plan = s.plan(operasjon, Object.fromEntries(plan.trengerValg.map((x) => [x, valg[x]])) as Periodevalg)
  } catch (e) {
    return { type: 'hoppet', notat: `planleggeren kastet: ${(e as Error).message.slice(0, 160)}`, kode: 'PLAN' }
  }
  if (plan.sperret.length) return hoppet(`appen sperrer: ${plan.sperret[0]!.grunn}`)
  if (!kanLagres(plan)) return hoppet('planen kan ikke lagres (ingen endring)')
  let kall: unknown
  try {
    kall = s.kall(plan)
  } catch (e) {
    return hoppet(`kallet kunne ikke lages: ${(e as Error).message.slice(0, 120)}`)
  }
  const send = () => k.v.rpc(hvem, 'personal_endre_perioder', { fagmiljo: k.v.F, endring: kall, valg: plan.valg })
  const svar = await send()
  const e0 = plan.endring as unknown as { medarbeider: string; status: string }
  const lovet = plan.resultat.datoer
  const status = (operasjon as { status?: string }).status ?? e0.status
  return somUtfall(svar, {
    gjenta: send,
    ...(svar.error?.code === '22023' ? { observasjon: `O2 appens plan kunne lagres, men databasen avviste den (22023): ${svar.error.message.replace(/\d{4}-\d\d-\d\d|\d\d?\.\d\d?\.\d{4}/g, 'D').replace(/[A-ZÆØÅ][a-zæøå]+ Testesen/g, 'N').slice(0, 90)}` } : {}),
    notat: `${operasjon.art} ${plan.resultat.fra}–${plan.resultat.til ?? '∞'} (${plan.resultat.dager} d)${plan.trengerValg.length ? ` valg: ${JSON.stringify(plan.valg)}` : ''}`,
    // Det planen lovet: dagene i resultatet har statusen etterpå (bemannede statuser kan ligge i kladden og kontrolleres ikke her).
    etterkontroll:
      operasjon.art === 'fjern' || operasjon.art === 'flere' || operasjon.art === 'gjenopprett' || BEMANNET.has(status)
        ? undefined
        : (_for: Bilde, etter: Bilde) => {
            const har = new Set(etter.oppforinger.filter((r) => r.m === e0.medarbeider && r.status === status).map((r) => r.dato))
            const mangler = lovet.filter((d) => d >= s.iDag && d >= fra && d <= til && !har.has(d))
            return mangler.length ? [`appen lovet ${status} på ${mangler.slice(0, 6).join(', ')}${mangler.length > 6 ? ' …' : ''} (${k.v.navn.get(e0.medarbeider)}), men registreringene mangler etter lagringen`] : []
          },
  })
}

const VALG = (r: Prng): Periodevalg => ({
  andre: r.sjanse(0.6) ? 'erstatt' : 'behold',
  overtakelse: r.sjanse(0.5) ? 'bekreft' : 'behold',
  tid: r.sjanse(0.5) ? 'eksisterende' : 'ny',
  merknad: r.sjanse(0.5) ? 'eksisterende' : 'ny',
})

/** Statusene som typisk settes som perioder. */
const PERIODESTATUSER: readonly (readonly [string, number])[] = [
  ['ferie', 22], ['borte', 20], ['avspasering', 8], ['onske-fri', 12], ['forskning', 10], ['hjemmekontor', 8], ['opplaering', 8], ['undervisning', 3], ['mote', 3], ['vakt1', 3], ['vakt2', 3],
]
const UBESTEMT = new Set(['borte', 'forskning', 'opplaering'])

// --- periode-sett ---------------------------------------------------------------------------------

interface Periodesett extends Hendelse {
  t: 'periode-sett'
  hvem: Navn
  m: Navn
  status: string
  fra: string
  /** Kalenderdager; uten: ubestemt tid. */
  dager?: number
  tid?: { start: number; end: number }
  merknad?: string
  valg: Periodevalg
}

const periodeSett: Hendelsestype = {
  vekt: 12,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    const planleggere = aktivePlanleggere(k)
    const egen = r.sjanse(0.7) || !planleggere.length
    const hvem = egen ? r.velg(folk) : r.velg(planleggere)
    const m = egen ? hvem : r.velg(folk)
    const status = r.vektet(PERIODESTATUSER.filter(([s]) => !BEMANNET.has(s) || !egen))
    const fra = status === 'ferie' || status === 'onske-fri' ? (r.sjanse(0.6) ? tilfeldigFeriestart(r, k.bilde.iDag) : tilfeldigDato(r, k.bilde.iDag)) : tilfeldigDato(r, k.bilde.iDag)
    const ubestemt = UBESTEMT.has(status) && r.sjanse(0.1)
    const dager = r.vektet([[r.heltall(2, 5), 45], [r.heltall(6, 12), 30], [r.heltall(13, 26), 20], [1, 5]] as const)
    return { t: 'periode-sett', hvem, m, status, fra, ...(ubestemt ? {} : { dager }), tid: tilfeldigTid(r, 0.08), merknad: tilfeldigMerknad(r, 0.2), valg: VALG(r) } satisfies Periodesett
  },
  async utfor(h0, k) {
    const h = h0 as Periodesett
    const mid = k.v.medarbeider.get(h.m)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    const til = h.dager ? pluss(h.fra, h.dager - 1) : undefined
    return planleggOgLagre(k, h.hvem, pluss(h.fra, -21), pluss(til ?? h.fra, til ? 21 : 150), () => ({ art: 'sett', medarbeider: mid, status: h.status, fra: h.fra, ...(til ? { til } : {}), ...(h.tid ? { tid: h.tid } : {}), ...(h.merknad ? { merknad: h.merknad } : {}) }), h.valg)
  },
}

// --- periode-endre --------------------------------------------------------------------------------

type Slag = 'forleng' | 'forkort' | 'start' | 'flytt' | 'del' | 'avslutt' | 'fjern' | 'status' | 'merknad' | 'ubestemt'
interface Periodeendre extends Hendelse {
  t: 'periode-endre'
  hvem: Navn
  /** «Den n-te» perioden aktøren kan endre, i fast rekkefølge. */
  nr: number
  slag: Slag
  /** Antall dager (med fortegn der det gir mening). */
  n: number
  status?: string
  merknad?: string
  valg: Periodevalg
}

interface Forlopsrad {
  medarbeider: string
  status: string
  fra: string
  til?: string | null
  serie?: string | null
}

/** Periodene (forløpene på minst to dager, eller lagret som serie) aktøren kan endre, i fast rekkefølge. */
export async function perioder(v: Verden, aktor: Navn, iDag: string): Promise<Forlopsrad[] | Rpcsvar> {
  const svar = await v.rpc(aktor, 'personal_forlop', { fagmiljo: v.F, fra: pluss(iDag, -14), til: pluss(iDag, 180) })
  if (svar.error) return svar
  const meg = v.medarbeider.get(aktor)
  return (svar.data as Forlopsrad[])
    .filter((f) => (redigerer(aktor) || f.medarbeider === meg) && (f.til == null || f.til >= iDag) && (f.til == null || f.til > f.fra || !!f.serie))
    .sort((a, b) => (v.navn.get(a.medarbeider) ?? '').localeCompare(v.navn.get(b.medarbeider) ?? '') || a.fra.localeCompare(b.fra) || a.status.localeCompare(b.status))
}

const periodeEndre: Hendelsestype = {
  vekt: 14,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    const planleggere = aktivePlanleggere(k)
    const hvem = r.sjanse(0.7) || !planleggere.length ? r.velg(folk) : r.velg(planleggere)
    const slag = r.vektet([['forleng', 22], ['forkort', 16], ['start', 10], ['flytt', 14], ['del', 12], ['avslutt', 6], ['fjern', 8], ['status', 6], ['merknad', 4], ['ubestemt', 2]] as const)
    const n = r.heltall(1, 9) * (r.sjanse(0.3) ? -1 : 1)
    return { t: 'periode-endre', hvem, nr: r.heltall(0, 60), slag, n, ...(slag === 'status' ? { status: r.vektet(EGNE) } : {}), ...(slag === 'merknad' ? { merknad: tilfeldigMerknad(r, 0.8) } : {}), valg: VALG(r) } satisfies Periodeendre
  },
  async utfor(h0, k) {
    const h = h0 as Periodeendre
    const iDag = k.bilde.iDag
    const alle = await perioder(k.v, h.hvem, iDag)
    if (!Array.isArray(alle)) return somUtfall(alle, { notat: 'periodene kunne ikke leses' })
    if (!alle.length) return hoppet('ingen perioder å endre')
    const f = alle[h.nr % alle.length]!
    const p: Periodereferanse = { medarbeider: f.medarbeider, status: f.status, fra: f.fra, ...(f.til ? { til: f.til } : {}), ...(f.serie ? { serie: f.serie } : {}) }
    const slutt = f.til ?? pluss(iDag > f.fra ? iDag : f.fra, 30)
    const lengde = Math.max(1, Math.round((Date.parse(slutt) - Date.parse(f.fra)) / 86_400_000) + 1)
    const a = Math.abs(h.n)
    let op: Periodeoperasjon | string
    switch (h.slag) {
      case 'forleng':
        op = f.til ? { art: 'kanter', periode: p, fra: f.fra, til: pluss(f.til, a) } : 'perioden er på ubestemt tid'
        break
      case 'forkort':
        op = !f.til ? { art: 'fjern', periode: p, fra: pluss(iDag, a) } : pluss(f.til, -a) >= f.fra ? { art: 'kanter', periode: p, fra: f.fra, til: pluss(f.til, -a) } : 'perioden er for kort'
        break
      case 'start':
        op = f.til && pluss(f.fra, h.n) <= f.til ? { art: 'kanter', periode: p, fra: pluss(f.fra, h.n), til: f.til } : !f.til ? { art: 'kanter', periode: p, fra: pluss(f.fra, h.n) } : 'perioden er for kort'
        break
      case 'flytt':
        op = { art: 'flytt', periode: p, nyFra: pluss(f.fra, h.n * (a % 3 === 0 ? 7 : 1)) }
        break
      case 'del': {
        // Noen dager midt i perioden fjernes, så den blir to.
        if (lengde < 3) {
          op = 'perioden er for kort til å deles'
          break
        }
        const fra = pluss(f.fra, 1 + (a % (lengde - 2)))
        const til = pluss(fra, Math.min(a % 3, Math.max(0, lengde - 3)))
        op = til < slutt ? { art: 'fjern', periode: p, fra, til } : 'perioden er for kort til å deles'
        break
      }
      case 'avslutt':
        op = { art: 'fjern', periode: p, fra: pluss(f.fra > iDag ? f.fra : iDag, a % lengde) }
        break
      case 'fjern':
        op = { art: 'fjern', periode: p }
        break
      case 'status':
        op = h.status === f.status ? 'samme status' : { art: 'kanter', periode: p, fra: f.fra, ...(f.til ? { til: f.til } : {}), status: h.status! }
        break
      case 'merknad':
        op = { art: 'kanter', periode: p, fra: f.fra, ...(f.til ? { til: f.til } : {}), merknad: h.merknad ?? null }
        break
      case 'ubestemt':
        op = UBESTEMT.has(f.status) && f.til ? { art: 'kanter', periode: p, fra: f.fra } : 'statusen kan ikke ha ubestemt tid'
        break
    }
    const fraVindu = pluss(f.fra < iDag ? f.fra : iDag, -40)
    const tilVindu = pluss(slutt, 60)
    return planleggOgLagre(k, h.hvem, pluss(fraVindu < f.fra ? fraVindu : f.fra, -21), tilVindu, () => op, h.valg)
  },
}

// --- gjentakende statuser -------------------------------------------------------------------------

const REGLER = (r: Prng, start: string): Gjentakelse => {
  const slutt = r.vektet([
    [{ type: 'aldri' } as const, 45],
    [{ type: 'antall', antall: r.heltall(2, 12) } as const, 25],
    [{ type: 'dato', dato: pluss(start, r.heltall(14, 200)) } as const, 30],
  ] as const)
  const dag = ukedag(start)
  return r.vektet([
    [{ frekvens: 'uke', intervall: 1, ukedager: [dag], slutt } as Gjentakelse, 40],
    [{ frekvens: 'uke', intervall: 2, ukedager: [dag], slutt } as Gjentakelse, 20],
    [{ frekvens: 'uke', intervall: 1, ukedager: [...new Set([dag, ((dag + 1) % 5) + 1])].sort((a, b) => a - b), slutt } as Gjentakelse, 12],
    [{ frekvens: 'dag', intervall: r.heltall(1, 3), slutt: slutt.type === 'aldri' ? { type: 'antall', antall: r.heltall(3, 10) } : slutt } as Gjentakelse, 8],
    [{ frekvens: 'maned', intervall: 1, manedsvalg: r.sjanse(0.5) ? 'dato' : 'ukedag', slutt } as Gjentakelse, 15],
    [{ frekvens: 'ar', intervall: 1, slutt } as Gjentakelse, 5],
  ] as const)
}

const SERIESTATUSER: readonly (readonly [string, number])[] = [['hjemmekontor', 30], ['forskning', 20], ['undervisning', 15], ['mote', 15], ['mote-vakt', 4], ['avspasering', 5], ['onske-fri', 6], ['borte', 5]]

interface Serieny extends Hendelse {
  t: 'serie-ny'
  hvem: Navn
  m: Navn
  status: string
  start: string
  regel: Gjentakelse
  tid?: { start: number; end: number }
  merknad?: string
  /** Lages fra registreringen som står på startdatoen (kilden), når den finnes. */
  fraCelle: boolean
  /** Etter konfliktene: velg bort datoene (ellers avbryt). */
  utelat: boolean
}

function lesKonflikter(detaljer: string | undefined): string[] {
  try {
    const d = JSON.parse(detaljer ?? 'null') as { konflikter?: { dato: string }[] } | null
    return (d?.konflikter ?? []).map((x) => x.dato)
  } catch {
    return []
  }
}

const serieNy: Hendelsestype = {
  vekt: 7,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    const planleggere = aktivePlanleggere(k)
    const egen = r.sjanse(0.75) || !planleggere.length
    const hvem = egen ? r.velg(folk) : r.velg(planleggere)
    const m = egen ? hvem : r.velg(folk)
    let start = tilfeldigDato(r, k.bilde.iDag, { langt: false })
    let status = r.vektet(SERIESTATUSER)
    const fraCelle = r.sjanse(0.35)
    if (fraCelle) {
      const mid = k.v.medarbeider.get(m)
      const mulige = k.bilde.oppforinger.filter((x) => x.m === mid && x.dato >= k.bilde.iDag && !x.serie && !x.aktRot && !BEMANNET.has(x.status))
      if (mulige.length) {
        const x = r.velg(mulige)
        start = x.dato
        status = x.status
      }
    }
    return { t: 'serie-ny', hvem, m, status, start, regel: REGLER(r, start), tid: tilfeldigTid(r, 0.3), merknad: tilfeldigMerknad(r, 0.25), fraCelle, utelat: r.sjanse(0.8) } satisfies Serieny
  },
  async utfor(h0, k) {
    const h = h0 as Serieny
    const mid = k.v.medarbeider.get(h.m)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    const deler = nySerie(h.start, { status: h.status, ...(h.tid ? { tid: h.tid } : {}), ...(h.merknad ? { merknad: h.merknad } : {}) }, h.regel)
    let kilde: { dato: string; revisjon?: number } | null = null
    if (h.fraCelle) {
      const rader = (await kalender(k.v, h.hvem, h.start, h.start)).filter((x) => x.medarbeider === mid && x.status === h.status && !x.serie)
      if (rader.length === 1) kilde = { dato: h.start, revisjon: rader[0]!.revisjon }
    }
    const send = (utelat: string[] | null) => k.v.rpc(h.hvem, 'personal_lagre_statusserie', { fagmiljo: k.v.F, medarbeider: mid, deler, kilde, utelat })
    let svar = await send(null)
    let utelatt: string[] = []
    if (svar.error?.code === '22023' && h.utelat) {
      utelatt = lesKonflikter(svar.error.details)
      if (utelatt.length) svar = await send(utelatt)
    }
    return somUtfall(svar, { notat: utelatt.length ? `${utelatt.length} datoer valgt bort` : undefined, ikkeIdempotent: true })
  },
}

interface Serieendre extends Hendelse {
  t: 'serie-endre'
  hvem: Navn
  nr: number
  /** Forekomsten endringen gjøres fra: den n-te fra i dag. */
  forekomst: number
  omfang: 'denne' | 'fremtidige' | 'hele'
  handling: 'endre' | 'slette' | 'frigi' | 'stopp'
  endring?: { status?: string; tid?: { start: number; end: number } | null; merknad?: string | null }
  regel?: Gjentakelse
  utelat: boolean
}

const serieEndre: Hendelsestype = {
  vekt: 9,
  lag(r, k) {
    if (!k.bilde.serier.length) return null
    const folk = aktive(k)
    if (!folk.length) return null
    const planleggere = aktivePlanleggere(k)
    const hvem = r.sjanse(0.7) || !planleggere.length ? r.velg(folk) : r.velg(planleggere)
    const handling = r.vektet([['endre', 60], ['slette', 25], ['frigi', 5], ['stopp', 10]] as const)
    const omfang = r.vektet([['denne', 35], ['fremtidige', 40], ['hele', 25]] as const)
    const endring = r.vektet([
      [{ merknad: tilfeldigMerknad(r, 0.7) ?? null }, 30],
      [{ tid: tilfeldigTid(r, 0.7) ?? null }, 30],
      [{ status: r.vektet(SERIESTATUSER) }, 25],
      [undefined, 15],
    ] as const)
    return { t: 'serie-endre', hvem, nr: r.heltall(0, 40), forekomst: r.heltall(0, 6), omfang, handling, ...(endring ? { endring } : {}), ...(!endring || r.sjanse(0.2) ? { regel: REGLER(r, tilfeldigDato(r, k.bilde.iDag, { langt: false })) } : {}), utelat: r.sjanse(0.8) } satisfies Serieendre
  },
  async utfor(h0, k) {
    const h = h0 as Serieendre
    const iDag = k.bilde.iDag
    const svar0 = await k.v.rpc(h.hvem, 'personal_statusserier', { fagmiljo: k.v.F })
    if (svar0.error) return somUtfall(svar0, { notat: 'gjentakelsene kunne ikke leses' })
    // Også en periode lagret som serie: den står i listen over gjentakelser og kan endres der.
    const serier = (svar0.data as unknown[])
      .flatMap((s) => lesStatusserie(s) ?? [])
      .sort((a, b) => (k.v.navn.get(a.medarbeider) ?? '').localeCompare(k.v.navn.get(b.medarbeider) ?? '') || JSON.stringify(a.deler).localeCompare(JSON.stringify(b.deler)))
    if (!serier.length) return hoppet('ingen gjentakelser')
    const s = serier[h.nr % serier.length]!
    const rader = (await kalender(k.v, h.hvem, iDag, pluss(iDag, 150))).filter((x) => x.serie === s.id).sort((a, b) => a.dato.localeCompare(b.dato))
    if (!rader.length) return hoppet('gjentakelsen har ingen forekomster fra i dag')
    const rad = rader[h.forekomst % rader.length]!
    const innhold = { ...(h.endring ?? {}) }

    if (h.handling === 'frigi') {
      // Angre av opprettelsen: serien fjernes, og den første forekomsten gis tilbake som vanlig registrering.
      const forste = rader[0]!
      const send = () => k.v.rpc(h.hvem, 'personal_endre_statusserie', { fagmiljo: k.v.F, serie: s.id, forventet_revisjon: s.revisjon, deler: endreFra(s.deler, s.deler[0]!.fra, null), kilde: { dato: forste.dato, frigi: true }, utelat: null, unntak: [] })
      return somUtfall(await send(), { gjenta: send })
    }
    if (h.omfang === 'denne') {
      // «Bare denne»: forekomsten endres eller slettes som en vanlig registrering (blir et unntak i serien).
      const del = s.deler.find((d) => d.fra <= rad.dato && (!d.til || rad.dato <= d.til))
      const status = h.handling === 'slette' ? null : (innhold.status ?? rad.status)
      const tid = innhold.tid === undefined ? (rad.tid ?? del?.tid) : innhold.tid
      const merknad = innhold.merknad === undefined ? rad.merknad : innhold.merknad
      const endring = { medarbeider: rad.medarbeider, dato: rad.dato, oppforing: rad.id, revisjon: rad.revisjon, status, ...(status && tid ? { tid } : {}), ...(status && merknad ? { merknad } : {}) }
      const funksjon = redigerer(h.hvem) ? 'personal_endre_kalender_med_kladd' : 'personal_endre_kalender'
      const send = () => k.v.rpc(h.hvem, funksjon, { fagmiljo: k.v.F, endringer: [endring], ...(redigerer(h.hvem) ? { kladd_ut: [], kladd_inn: [] } : {}) })
      return somUtfall(await send(), { gjenta: send })
    }
    const e = serieendringFra(s, {
      omfang: h.omfang,
      dato: rad.dato,
      iDag,
      handling: h.handling === 'slette' ? 'slette' : 'endre',
      ...(h.handling === 'endre' && h.endring ? { endring: h.endring } : {}),
      ...(h.handling === 'stopp' ? { regel: null } : h.handling === 'endre' && h.regel ? { regel: h.regel } : {}),
    })
    const send = (utelat: string[] | null) => k.v.rpc(h.hvem, 'personal_endre_statusserie', { fagmiljo: k.v.F, serie: s.id, forventet_revisjon: s.revisjon, deler: e.deler, kilde: null, utelat, unntak: e.unntak })
    let svar = await send(null)
    let utelatt: string[] | null = null
    if (svar.error?.code === '22023' && h.utelat) {
      const k2 = lesKonflikter(svar.error.details)
      if (k2.length) {
        utelatt = k2
        svar = await send(utelatt)
      }
    }
    return somUtfall(svar, { gjenta: () => send(utelatt), notat: utelatt ? `${utelatt.length} datoer valgt bort` : undefined })
  },
}

export const PERIODEHENDELSER: Record<string, Hendelsestype> = { 'periode-sett': periodeSett, 'periode-endre': periodeEndre, 'serie-ny': serieNy, 'serie-endre': serieEndre }
