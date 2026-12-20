/**
 * Forløpssimulatoren: øyeblikksbildet av databasen som fasiten leser.
 *
 * Bildet hentes rett fra tabellene som superbruker, altså uten å gå gjennom
 * lesefunksjonene som prøves. Det er grunnlaget for alle egenskapene, for
 * sammenligningen av hele tilstanden før og etter en avvist kommando, og for
 * sammenligningen av to forløp (uten ID-er og tidspunkter).
 */
import type { Verden } from './verden'

export interface Rad {
  id: string
  m: string
  dato: string
  status: string
  fra: number | null
  til: number | null
  merknad: string | null
  laast: boolean
  fritak: boolean
  regelversjon: number
  revisjon: number
  fritakRev: number
  serie: string | null
  aktRot: string | null
  aktDato: string | null
}
export interface Periode {
  m: string
  fra: string
  til: string | null
  oppstart: string | null
}
export interface Kladdcelle {
  id: string
  m: string
  dato: string
  status: string | null
  fra: number | null
  til: number | null
  merknad: string | null
  laast: boolean | null
  erstatter: unknown
  revisjon: number
  fraForslag: boolean
}
export interface Seriedel {
  fra: string
  til: string | null
  anker: string
  status: string
  fraMin: number | null
  tilMin: number | null
  merknad: string | null
  regel: Record<string, unknown>
}
export interface Serie {
  id: string
  m: string
  materialisertTil: string | null
  siste: string | null
  kilde: string | null
  deler: Seriedel[]
  unntak: { dato: string; art: string; grunn: string | null; oppforing: string | null }[]
  revisjoner: number
}
export interface Vedtak {
  id: string
  m: string
  art: 'onske' | 'ferie'
  beslutning: 'godkjent' | 'avvist'
  fra: string
  til: string
  datoer: string[]
  opphevet: boolean
  erstatter: string | null
  bekreftelse: string | null
}
export interface Sak {
  id: string
  m: string
  vedtak: string
  fjernet: string[]
  gjenopprettet: string[]
  avklart: boolean
  endretSom: string | null
}
export interface Loggrad {
  id: number
  m: string
  dato: string
  kl: string
  aktor: string | null
  foer: Record<string, unknown> | null
  etter: Record<string, unknown> | null
  opphav: string | null
  oppforing: string | null
}
export interface Aktivitet {
  id: string
  rot: string
  start: string
  gyldigFra: string | null
  slutt: string | null
  dager: number
  fraMin: number | null
  tilMin: number | null
  regel: unknown
  malgruppe: Record<string, unknown>
  tittel: string
  eier: string | null
}

export interface Bilde {
  iDag: string
  oppforinger: Rad[]
  perioder: Periode[]
  kladd: { id: string; fra: string; til: string; tillat: boolean; revisjon: number } | null
  kladdceller: Kladdcelle[]
  publisertTil: string | null
  serier: Serie[]
  uttrykkelige: { m: string; status: string; fra: string; til: string }[]
  godkjenninger: { m: string; dato: string; vedtak: string }[]
  vedtak: Vedtak[]
  saker: Sak[]
  avslag: { vedtak: string; m: string; datoer: string[]; slettet: boolean }[]
  vurderinger: { id: string; m: string; art: string; fra: string; til: string; datoer: string[]; deler: unknown; revisjon: number }[]
  beskjeder: { id: string; m: string; vedtak: string; beslutning: string; kvittert: boolean }[]
  ferieansvarlige: string[]
  kvalifikasjoner: { m: string; status: string; fra: string; til: string | null }[]
  aktiviteter: Aktivitet[]
  aktivitetsunntak: { serie: string; rot: string; dato: string; art: string; malgruppe: Record<string, unknown> | null }[]
  bortvalg: { rot: string; dato: string | null; m: string }[]
  /** Høyeste ID i endringsloggen. */
  loggMaks: number
  publiseringer: { id: number; fra: string; til: string; trukket: boolean; kl: string }[]
  gjenopprettinger: number
}

const SQL = /* sql */ `
select jsonb_build_object(
  'iDag', personal.i_dag($1)::text,
  'oppforinger', coalesce((select jsonb_agg(jsonb_build_object(
      'id', o.id, 'm', o.medarbeider_id, 'dato', o.dato::text, 'status', o.status_id, 'fra', o.fra_min, 'til', o.til_min, 'merknad', o.merknad,
      'laast', o.laast, 'fritak', o.fritak, 'regelversjon', o.regelversjon, 'revisjon', o.revisjon, 'fritakRev', o.fritak_revisjon,
      'serie', o.serie, 'aktRot', o.aktivitet_rot, 'aktDato', o.aktivitet_dato::text) order by o.dato, o.medarbeider_id, o.revisjon)
    from personal.oppforinger o where o.fagmiljo_id = $1), '[]'),
  'perioder', coalesce((select jsonb_agg(jsonb_build_object('m', p.medarbeider_id, 'fra', p.fra::text, 'til', p.til::text, 'oppstart', p.oppstart::text) order by p.medarbeider_id, p.fra)
    from personal.medarbeiderperioder p join personal.medarbeidere m on m.id = p.medarbeider_id where m.fagmiljo_id = $1), '[]'),
  'kladd', (select jsonb_build_object('id', k.id, 'fra', k.fra::text, 'til', k.til::text, 'tillat', k.tillat_publisert, 'revisjon', k.revisjon) from personal.kladder k where k.fagmiljo_id = $1),
  'kladdceller', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'm', c.medarbeider_id, 'dato', c.dato::text, 'status', c.status_id, 'fra', c.fra_min, 'til', c.til_min,
      'merknad', c.merknad, 'laast', c.laast, 'erstatter', c.erstatter, 'revisjon', c.revisjon, 'fraForslag', c.fra_forslag) order by c.dato, c.medarbeider_id)
    from personal.kladdceller c where c.fagmiljo_id = $1), '[]'),
  'publisertTil', (select v.publisert_til::text from personal.vaktplaner v where v.fagmiljo_id = $1),
  'serier', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'm', s.medarbeider_id, 'materialisertTil', s.materialisert_til::text, 'siste', s.siste::text, 'kilde', s.kilde,
      'deler', coalesce((select jsonb_agg(jsonb_build_object('fra', d.fra::text, 'til', d.til::text, 'anker', d.anker::text, 'status', d.status_id, 'fraMin', d.fra_min, 'tilMin', d.til_min,
          'merknad', d.merknad, 'regel', d.regel) order by d.fra) from personal.statusseriedeler d where d.serie_id = s.id), '[]'),
      'unntak', coalesce((select jsonb_agg(jsonb_build_object('dato', u.dato::text, 'art', u.art, 'grunn', u.grunn, 'oppforing', u.oppforing) order by u.dato)
          from personal.statusserieunntak u where u.serie_id = s.id), '[]'),
      'revisjoner', (select count(*) from personal.statusseriehistorikk h where h.serie_id = s.id) + s.ryddet) order by s.laget_kl, s.id)
    from personal.statusserier s where s.fagmiljo_id = $1), '[]'),
  'uttrykkelige', coalesce((select jsonb_agg(jsonb_build_object('m', u.medarbeider_id, 'status', u.status_id, 'fra', u.fra::text, 'til', u.til::text) order by u.medarbeider_id, u.fra, u.status_id)
    from personal.uttrykkelige_perioder u where u.fagmiljo_id = $1), '[]'),
  'godkjenninger', coalesce((select jsonb_agg(jsonb_build_object('m', g.medarbeider_id, 'dato', g.dato::text, 'vedtak', g.vedtak_id) order by g.medarbeider_id, g.dato)
    from personal.feriegodkjenninger g where g.fagmiljo_id = $1), '[]'),
  'vedtak', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'm', v.medarbeider_id, 'art', v.art, 'beslutning', v.beslutning, 'fra', v.fra::text, 'til', v.til::text,
      'datoer', (select coalesce(jsonb_agg(x::text order by x), '[]') from unnest(v.datoer) x), 'opphevet', v.opphevet_kl is not null, 'erstatter', v.erstatter, 'bekreftelse', v.bekreftelse_id)
      order by v.vedtatt_kl, v.medarbeider_id, v.fra, v.beslutning)
    from personal.ferievedtak v where v.fagmiljo_id = $1), '[]'),
  'saker', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'm', s.medarbeider_id, 'vedtak', s.vedtak_id,
      'fjernet', (select coalesce(jsonb_agg(x::text order by x), '[]') from unnest(s.fjernet) x),
      'gjenopprettet', (select coalesce(jsonb_agg(x::text order by x), '[]') from unnest(s.gjenopprettet) x),
      'avklart', s.avklart_kl is not null, 'endretSom', s.endret_som) order by s.opprettet_kl, s.medarbeider_id, s.fjernet)
    from personal.feriesaker s where s.fagmiljo_id = $1), '[]'),
  'avslag', coalesce((select jsonb_agg(jsonb_build_object('vedtak', a.vedtak_id, 'm', a.medarbeider_id,
      'datoer', (select coalesce(jsonb_agg(x::text order by x), '[]') from unnest(a.datoer) x), 'slettet', a.slettet_kl is not null) order by a.medarbeider_id, a.datoer)
    from personal.ferieavslag a where a.fagmiljo_id = $1), '[]'),
  'vurderinger', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'm', v.medarbeider_id, 'art', v.art, 'fra', v.fra::text, 'til', v.til::text,
      'datoer', (select coalesce(jsonb_agg(x::text order by x), '[]') from unnest(v.datoer) x), 'deler', v.deler, 'revisjon', v.revisjon) order by v.medarbeider_id, v.fra, v.art)
    from personal.ferievurderinger v where v.fagmiljo_id = $1), '[]'),
  'beskjeder', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'm', b.medarbeider_id, 'vedtak', b.vedtak_id, 'beslutning', b.beslutning, 'kvittert', b.kvittert_kl is not null)
      order by b.opprettet_kl, b.medarbeider_id, b.vedtak_id)
    from personal.feriebeskjeder b where b.fagmiljo_id = $1), '[]'),
  'ferieansvarlige', coalesce((select jsonb_agg(f.medarbeider_id order by f.medarbeider_id) from personal.ferieansvarlige f where f.fagmiljo_id = $1 and f.til is null), '[]'),
  'kvalifikasjoner', coalesce((select jsonb_agg(jsonb_build_object('m', k.medarbeider_id, 'status', k.status_id, 'fra', k.fra::text, 'til', k.til::text) order by k.medarbeider_id, k.status_id, k.fra)
    from personal.kvalifikasjoner k join personal.medarbeidere m on m.id = k.medarbeider_id where m.fagmiljo_id = $1), '[]'),
  'aktiviteter', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'rot', a.rot, 'start', a.start::text, 'gyldigFra', a.gyldig_fra::text, 'slutt', a.slutt::text, 'dager', a.dager,
      'fraMin', a.fra_min, 'tilMin', a.til_min, 'regel', a.regel, 'malgruppe', a.malgruppe, 'tittel', a.tittel, 'eier', a.eier) order by a.opprettet_kl, a.start, a.tittel)
    from personal.aktivitetsserier a where a.fagmiljo_id = $1), '[]'),
  'aktivitetsunntak', coalesce((select jsonb_agg(jsonb_build_object('serie', u.serie_id, 'rot', a.rot, 'dato', u.dato::text, 'art', u.art, 'malgruppe', u.malgruppe) order by u.serie_id, u.dato)
    from personal.aktivitetsunntak u join personal.aktivitetsserier a on a.id = u.serie_id where a.fagmiljo_id = $1), '[]'),
  'bortvalg', coalesce((select jsonb_agg(jsonb_build_object('rot', b.rot, 'dato', b.dato::text, 'm', b.medarbeider_id) order by b.rot, b.dato, b.medarbeider_id)
    from personal.aktivitetsbortvalg b where b.fagmiljo_id = $1), '[]'),
  'loggMaks', coalesce((select max(e.id) from personal.endringer e where e.fagmiljo_id = $1), 0),
  'publiseringer', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'fra', x.fra::text, 'til', x.til::text, 'trukket', x.trukket_tilbake_kl is not null, 'kl', x.kl) order by x.id)
    from personal.publiseringer x where x.fagmiljo_id = $1), '[]'),
  'gjenopprettinger', (select count(*) from personal.gjenopprettinger g where g.fagmiljo_id = $1)
) as b`

export async function taBilde(v: Verden): Promise<Bilde> {
  return (await v.sql<{ b: Bilde }>(SQL, [v.F]))[0]!.b
}

/** Radene i endringsloggen etter `etterId`, i rekkefølgen de ble skrevet. */
export async function loggEtter(v: Verden, etterId: number): Promise<Loggrad[]> {
  return v.sql<Loggrad>(
    `select e.id::int as id, e.medarbeider_id as m, e.dato::text as dato, e.kl::text as kl, e.aktor, e.foer, e.etter, e.opphav, e.oppforing_id as oppforing
       from personal.endringer e where e.fagmiljo_id = $1 and e.id > $2 order by e.id`,
    [v.F, etterId],
  )
}

/** Hele tilstanden som tekst, til sammenligningen før og etter en avvist kommando (ID-er og revisjoner er med). */
export const avtrykk = (b: Bilde): string => JSON.stringify(b)

/**
 * Innholdet uten ID-er, revisjoner og tidspunkter, med navnene i stedet for
 * medarbeider-ID-ene: to forløp som skal gi det samme, sammenlignes på dette.
 */
export function innhold(b: Bilde, navn: ReadonlyMap<string, string>): string {
  const n = (id: string) => navn.get(id) ?? id
  const rader = b.oppforinger
    .map((r) => [r.dato, n(r.m), r.status, r.fra, r.til, r.merknad, r.laast, r.fritak, r.serie ? 'serie' : '', r.aktRot ? 'aktivitet' : ''].join('|'))
    .sort()
  const kladd = b.kladdceller.map((c) => [c.dato, n(c.m), c.status, c.fra, c.til, c.merknad, c.laast].join('|')).sort()
  const serier = b.serier
    .filter((s) => s.deler.length > 0)
    .map((s) => [n(s.m), s.siste, JSON.stringify(s.deler), JSON.stringify(s.unntak.map((u) => [u.dato, u.art]))].join('|'))
    .sort()
  const godkjent = b.godkjenninger.map((g) => `${n(g.m)}|${g.dato}`).sort()
  const vedtak = b.vedtak.map((v) => [n(v.m), v.art, v.beslutning, v.fra, v.til, v.datoer.join(','), v.opphevet].join('|')).sort()
  const saker = b.saker.map((x) => [n(x.m), x.fjernet.join(','), x.gjenopprettet.join(','), x.avklart].join('|')).sort()
  const vurderinger = b.vurderinger.map((x) => [n(x.m), x.art, x.fra, x.til, JSON.stringify(x.deler)].join('|')).sort()
  const aktiviteter = b.aktiviteter.map((a) => [a.tittel, a.start, a.gyldigFra, a.slutt, a.dager, a.fraMin, a.tilMin, JSON.stringify(a.regel), JSON.stringify(a.malgruppe)].join('|')).sort()
  const perioder = b.perioder.map((x) => [n(x.m), x.fra, x.til, x.oppstart].join('|')).sort()
  const kval = b.kvalifikasjoner.map((x) => [n(x.m), x.status, x.fra, x.til].join('|')).sort()
  return JSON.stringify({ rader, kladd, serier, godkjent, publisertTil: b.publisertTil, vedtak, saker, vurderinger, beskjeder: b.beskjeder.length, aktiviteter, bortvalg: b.bortvalg.length, perioder, kval, uttrykkelige: b.uttrykkelige.map((u) => [n(u.m), u.status, u.fra, u.til].join('|')).sort() })
}
