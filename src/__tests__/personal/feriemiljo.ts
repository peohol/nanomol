/**
 * Felles oppsett for databasetestene av ferieplanleggingen i samspill med
 * resten av kalenderen (docs/personal.md §6.6), bygd i revisjonen #1072 og
 * brukt av `ferie.overlever.db.test.ts`.
 *
 * Sandkasse (S) med `personal`, `personal-gjentakelser`, `personal-aktiviteter`
 * og `personal-ferie` på, og oppsettet slik OUS Klinisk farmakologi har det:
 * flere statuser per dag (`withMultipleStatuses`) og ferieplanleggingen
 * (migrasjonen `*_personal_ferie_utproving.sql`).
 *
 * | Konto | Rolle | «Vis som» |
 * | --- | --- | --- |
 * | arkitektB | lokal administrator | – |
 * | adminB | vaktplanansvarlig | – |
 * | vanligB | kollega | Alma Berg (medarbeideren selv) |
 * | systemarkitekt | kollega | den ferieansvarlige medarbeideren |
 *
 * Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Onskeart } from '@delt/personal/ferie'
import { randomUUID } from 'node:crypto'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, migrasjon, nyOppsettversjon, PILOT, settPublisertTil, type Grunnlag, type Oppforing, type Personaldatabase } from './database'

export { S_ID }

export const ENDRE = 'select public.personal_endre_kalender($1, $2)'
export const FERIE = 'select public.personal_ferie($1)'
export const VURDER = 'select public.personal_vurder_ferie($1, $2, $3, $4, $5, $6, $7)'
export const BEKREFT = 'select public.personal_bekreft_ferie($1, $2, $3)'
export const SAKER = 'select public.personal_ferie_saker($1)'
export const GJENOPPRETT_SAK = 'select public.personal_gjenopprett_feriesak($1, $2, $3)'
export const ARKIV = 'select public.personal_ferie_arkiv($1, $2, $3)'
export const OMGJOR = 'select public.personal_omgjor_ferievedtak($1, $2, $3, $4)'
export const FERIEKALENDER = 'select public.personal_ferie_kalender($1)'
export const BESKJEDER = 'select public.personal_feriebeskjeder($1)'

export interface Del {
  fra: string
  til: string
  vurdering?: 'godkjenn' | 'avvis'
}
export interface Vurdering {
  id: string
  deler: Del[]
  revisjon: number
  vurdert_som: string | null
}
export interface Onske {
  medarbeider: string
  /** `onske`, `ferie` eller `status:<id>` for en annen status leder godkjenner (#1236). */
  art: Onskeart
  fra: string
  til: string
  datoer: string[]
  arbeidsdager: number
  merknader: string[]
  vurdering: Vurdering | null
}
export interface Sak {
  id: string
  medarbeider: string
  vedtak: { id: string; fra: string; til: string; datoer: string[] }
  fjernet: string[]
  gjenopprettet: string[]
  endret_som: string | null
  avklart_kl: string | null
  avklart_som?: string | null
  gjenopprettbare: string[]
  /** De av `gjenopprettbare` der ferien alt står uten godkjenning (#1154). */
  uten_godkjenning: string[]
}
export interface Vedtak {
  id: string
  medarbeider: string
  art: string
  beslutning: 'godkjent' | 'avvist'
  fra: string
  til: string
  datoer: string[]
  opphevet_kl: string | null
  erstatter: string | null
  erstattet_av: string | null
  omgjorbare: string[]
}

export interface Miljo {
  p: Personaldatabase
  iDag: string
  g: Grunnlag
  id: (navn: string) => string
  /** Medarbeideren vanligB er («Vis som»). */
  alma: string
  /** Den ferieansvarlige medarbeideren systemarkitekt er («Vis som»). */
  ansvarlig: string
  /** En annen syntetisk medarbeider, ikke ferieansvarlig før testen utpeker hen. */
  annen: string
  dager: (fra: string, n: number) => string[]
  rader: (medarbeider: string, fra: string, til?: string) => Promise<Oppforing[]>
  /** `dato status`, sortert, for medarbeideren i tidsrommet. */
  statuser: (medarbeider: string, fra: string, til?: string) => Promise<string[]>
  /** Legger statusen til på hver dato (registreringsformen, ny registrering). */
  legg: (person: Person | string, medarbeider: string, datoer: readonly string[], status: string, merknad?: string) => Promise<unknown>
  /** Fjerner registreringene med statusen (eller alle) på datoene, én transaksjon. */
  fjern: (person: Person | string, medarbeider: string, datoer: readonly string[], status?: string) => Promise<unknown>
  /** Bytter statusen på registreringene med `fra`-statusen på datoene. */
  bytt: (person: Person | string, medarbeider: string, datoer: readonly string[], fra: string, til: string) => Promise<unknown>
  onsker: (person?: Person | string) => Promise<Onske[]>
  onskeFor: (medarbeider: string, fra: string, art?: Onskeart) => Promise<Onske | undefined>
  vurder: (o: Pick<Onske, 'medarbeider' | 'art' | 'fra' | 'til'>, deler: Del[], revisjon: number | null, person?: Person | string) => Promise<Vurdering | null>
  bekreft: (vurderinger: Pick<Vurdering, 'id' | 'revisjon'>[], person?: Person | string, bekreftelse?: string) => Promise<{ godkjent: number; avvist: number; vedtak: string[] }>
  /** Ønske om fri fra `fra` i `n` dager for medarbeideren, vurdert og bekreftet. Gir vedtakets ID. */
  behandle: (fra: string, n: number, vurdering: 'godkjenn' | 'avvis', medarbeider?: string) => Promise<string>
  godkjente: (medarbeider: string, fra: string, til?: string) => Promise<string[]>
  saker: () => Promise<Sak[]>
  arkiv: (fra?: string, til?: string) => Promise<{ vedtak: Vedtak[]; saker: Sak[] }>
  vedtaket: (id: string) => Promise<Vedtak>
  tabell: <R>(sql: string, parametre?: unknown[]) => Promise<R[]>
  bryter: (funksjon: string, tilstand: 'på' | 'av' | 'utprøving') => Promise<unknown>
}

export async function byggFeriemiljo(): Promise<Miljo> {
  const p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  const bryter = (funksjon: string, tilstand: 'på' | 'av' | 'utprøving') =>
    p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Syntetisk i testen')`, [funksjon, p.S, tilstand])
  for (const f of ['personal', 'personal-gjentakelser', 'personal-aktiviteter', 'personal-ferie']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [f, p.S]),
    )
  }
  for (const f of ['personal', 'personal-gjentakelser', 'personal-aktiviteter']) await bryter(f, 'på')
  await nyOppsettversjon(p, () => withMultipleStatuses(structuredClone(PILOT)) as unknown as Record<string, unknown>)
  await p.somServer((tx) => tx.exec(migrasjon('personal_ferie_utproving')))
  await bryter('personal-ferie', 'på')
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  const iDag = g.i_dag
  const ider = new Map(g.medarbeidere.map((m) => [m.navn, m.id]))
  const id = (navn: string) => {
    const x = ider.get(navn)
    if (!x) throw new Error(`Fant ikke ${navn}`)
    return x
  }
  const alma = id('Alma Berg')
  const syntetiske = g.medarbeidere.filter((m) => m.syntetisk && m.id !== alma)
  const ansvarlig = syntetiske[0]!.id
  const annen = syntetiske[1]!.id
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, alma])
  await p.kall('systemarkitekt', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
  await p.kall('arkitektB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])

  const tabell = <R>(sql: string, parametre: unknown[] = []) => p.db.query<R>(sql, parametre).then((r) => r.rows)
  const dager = (fra: string, n: number) => Array.from({ length: n }, (_, i) => addDays(fra, i))
  const rader = async (medarbeider: string, fra: string, til = fra) => (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === medarbeider)
  const statuser = async (medarbeider: string, fra: string, til = fra) => (await rader(medarbeider, fra, til)).map((o) => `${o.dato} ${o.status}`).sort()
  const legg: Miljo['legg'] = (person, medarbeider, datoer, status, merknad) =>
    p.kall(person, ENDRE, [p.S, JSON.stringify(datoer.map((dato) => ({ medarbeider, dato, oppforing: null, revisjon: null, status, ...(merknad ? { merknad } : {}) })))])
  const fjern: Miljo['fjern'] = async (person, medarbeider, datoer, status) => {
    const r = (await rader(medarbeider, datoer[0]!, datoer.at(-1)!)).filter((o) => datoer.includes(o.dato) && (!status || o.status === status))
    return p.kall(person, ENDRE, [p.S, JSON.stringify(r.map((o) => ({ medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status: null })))])
  }
  const bytt: Miljo['bytt'] = async (person, medarbeider, datoer, fra, til) => {
    const r = (await rader(medarbeider, datoer[0]!, datoer.at(-1)!)).filter((o) => datoer.includes(o.dato) && o.status === fra)
    return p.kall(person, ENDRE, [p.S, JSON.stringify(r.map((o) => ({ medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status: til })))])
  }
  const onsker: Miljo['onsker'] = async (person = 'systemarkitekt') => (await p.kall<{ onsker: Onske[] }>(person, FERIE, [p.S])).onsker
  const onskeFor: Miljo['onskeFor'] = async (medarbeider, fra, art) => (await onsker()).find((o) => o.medarbeider === medarbeider && o.fra === fra && (!art || o.art === art))
  const vurder: Miljo['vurder'] = (o, deler, revisjon, person = 'systemarkitekt') =>
    p.kall<Vurdering | null>(person, VURDER, [p.S, o.medarbeider, o.art, o.fra, o.til, JSON.stringify(deler), revisjon])
  const bekreft: Miljo['bekreft'] = (vurderinger, person = 'systemarkitekt', bekreftelse = randomUUID()) =>
    p.kall(person, BEKREFT, [p.S, bekreftelse, JSON.stringify(vurderinger.map((v) => ({ id: v.id, revisjon: v.revisjon })))])
  const behandle: Miljo['behandle'] = async (fra, n, vurdering, medarbeider = alma) => {
    await legg('adminB', medarbeider, dager(fra, n), S_ID.wishOff)
    const o = (await onskeFor(medarbeider, fra))!
    const v = (await vurder(o, [{ fra: o.fra, til: o.til, vurdering }], null))!
    return (await bekreft([v])).vedtak[0]!
  }
  const godkjente: Miljo['godkjente'] = async (medarbeider, fra, til = fra) =>
    (await tabell<{ dato: string }>(`select to_char(dato, 'YYYY-MM-DD') as dato from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3 order by dato`, [medarbeider, fra, til])).map((x) => x.dato)
  const saker: Miljo['saker'] = () => p.kall<Sak[]>('systemarkitekt', SAKER, [p.S])
  const arkiv: Miljo['arkiv'] = (fra = addDays(iDag, -200), til = addDays(iDag, 500)) => p.kall('systemarkitekt', ARKIV, [p.S, fra, til])
  const vedtaket: Miljo['vedtaket'] = async (vid) => (await arkiv()).vedtak.find((v) => v.id === vid)!
  return { p, iDag, g, id, alma, ansvarlig, annen, dager, rader, statuser, legg, fjern, bytt, onsker, onskeFor, vurder, bekreft, behandle, godkjente, saker, arkiv, vedtaket, tabell, bryter }
}
