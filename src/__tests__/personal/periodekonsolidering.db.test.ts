/**
 * Konsolideringen av eksisterende perioder (#860 del E, #865;
 * `20261210120000_personal_konsolider_perioder.sql`, docs/personal-database.md):
 * `personal.konsolider_perioder` kjører den felles normaliseringen
 * (`personal.normaliser_perioder`, #861) over alt som alt ligger i kalenderen,
 * også bakover i tid, og avbryter ved ethvert tap.
 *
 * - Vernet: en normalisering som sletter, endrer innhold, skriver på en
 *   arbeidsdag, tar bort et unntak inne i en periode, sletter revisjonssporet,
 *   rører kladden eller ikke er stabil ved omkjøring, avbryter med avviket.
 *   Bare koblingen til serien og nye rader på brodager er lov.
 * - Det syntetiske utgangspunktet med alle tilfellene i fasiten (A-GPER-07)
 *   konsolideres tapsfritt og stabilt.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * adminB vaktplanansvarlig. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, eachDay, weekdayIndex } from '@delt/personal/dates'
import { PERIODEREGEL } from '@delt/personal/perioder'
import type { Seriedel } from '@delt/personal/statusserier'
import type { Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { arbeidsdagFra, ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, migrasjon, settPublisertTil, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!


interface Sammendrag {
  endret: number
  registreringer: number
  koblet: number
  brodager: number
  unntak_trimmet: number
  serier: number
}
const konsolider = (tx: Transaction) => tx.query<{ s: Sammendrag }>('select personal.konsolider_perioder($1) as s', [p.S]).then((r) => r.rows[0]!.s)

/** Kjører konsolideringen med en annen normalisering (rullet tilbake): avviket den gir, eller null. */
async function medNormalisering(kropp: string): Promise<Record<string, number> | null> {
  try {
    await p.somServer(async (tx) => {
      await tx.exec(`create or replace function personal.normaliser_perioder(fagmiljo uuid, medarbeider uuid, fra date, til date)
        returns integer language plpgsql security definer set search_path = '' as $f$ ${kropp} $f$;`)
      await konsolider(tx)
      throw new Error('ingen feil')
    })
  } catch (e) {
    const m = /: (\{.*\})$/.exec((e as Error).message)
    if (m) return JSON.parse(m[1]!) as Record<string, number>
    if ((e as Error).message === 'ingen feil') return null
    throw e
  }
  return null
}

/** Setter statusen på dagen som vaktplanansvarlig, over det som står der (med revisjonen). */
async function sett(medarbeider: string, dato: string, status: string | null, ekstra: object = {}) {
  const { rows } = await p.db.query<{ r: string }>('select revisjon::text as r from personal.oppforinger where medarbeider_id = $1 and dato = $2', [medarbeider, dato])
  const revisjon = rows[0] ? Number(rows[0].r) : null
  return p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status, ...ekstra }])])
}
const lagre = (medarbeider: string, deler: Seriedel[], utelat: string[] | null = null) =>
  p.kall<{ serie: { id: string } }>('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, $4)', [p.S, medarbeider, JSON.stringify(deler), utelat && JSON.stringify(utelat)])

/**
 * Ukene prøvene får, tre uker uten helligdager om ikke annet er sagt. Konsolideringen gjelder hele Sandkasse, så
 * ingen prøver får uker som overlapper.
 */
const ukene = ukefordeler(() => iDag, 3)
const mandag = ukene.mandag
/** Arbeidsdagene 28.12.–5.1. det neste årsskiftet som er minst en måned frem. */
const arsskiftet = () => {
  const aar = Number(addDays(iDag, 30).slice(0, 4))
  return eachDay(`${aar}-12-28`, `${aar + 1}-01-05`).filter((d) => arbeidsdagFra(d) === d)
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  // Periodene går over fridagene i Sandkasse, som i piloten.
  await p.somServer(async (tx) => {
    await tx.query(
      `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
       select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg,
         regler || '{"periodsBridgeDaysOff": true}'
       from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
      [p.S],
    )
  })
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  // Årsskiftet prøven av konsolideringen bruker, deles ikke ut som uke til andre prøver.
  ukene.holdAv(arsskiftet())
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('migrasjonen', () => {
  it('fjerner den gamle omgjøringen, og funksjonene er bare for migrasjonene', async () => {
    const { rows } = await p.db.query<{ n: string }>(
      `select p.proname as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
       where s.nspname = 'personal' and p.proname in ('gjor_om_til_perioder', 'konsolider_perioder') order by 1`,
    )
    expect(rows.map((r) => r.n)).toEqual(['konsolider_perioder'])
    for (const rolle of ['anon', 'authenticated', 'service_role'])
      expect((await p.db.query<{ ok: boolean }>(`select has_function_privilege($1, 'personal.konsolider_perioder(uuid)', 'execute') as ok`, [rolle])).rows[0]!.ok).toBe(false)
  })
})

describe('vernet mot tap', () => {
  let serie: string
  let inne: string
  let kant: string
  let fri: string
  let arbeidsdag: string
  let opplaering: string
  let hull: string

  beforeAll(async () => {
    const tobias = id('Tobias Lunde')
    const man = mandag(21)
    // Kladden går over uka etter de tre.
    ukene.holdAv(eachDay(addDays(man, 21), addDays(man, 27)))
    // En periode man.–fre. neste uke med et unntak onsdag (en annen status) og fredag (kanten).
    serie = (await lagre(tobias, [{ fra: man, til: addDays(man, 11), anker: man, status: S_ID.vacation, regel: PERIODEREGEL }])).serie.id
    inne = addDays(man, 2)
    kant = addDays(man, 11)
    fri = addDays(man, 5)
    arbeidsdag = addDays(man, 14)
    // Opplæring i to uker: én periode, tom i helgen.
    opplaering = (await lagre(id('Henrik Dahl'), [{ fra: man, til: addDays(man, 11), anker: man, status: S_ID.training, regel: PERIODEREGEL }], [5, 6].map((n) => addDays(man, n)))).serie.id
    hull = addDays(man, 1)
    await p.somServer(async (tx) => {
      await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
      await tx.query('delete from personal.oppforinger where medarbeider_id = $1 and dato = $2', [id('Henrik Dahl'), hull])
      await tx.query('delete from personal.statusserieunntak where serie_id = $1 and dato = $2', [opplaering, hull])
    })
    await sett(tobias, inne, S_ID.homeOffice)
    await sett(tobias, addDays(inne, 1), S_ID.vacation, { merknad: 'Fly' })
    await sett(tobias, kant, S_ID.homeOffice)
    // En kladdcelle, som konsolideringen aldri skal røre.
    await p.somServer(async (tx) => {
      const k = await tx.query<{ id: string }>(`insert into personal.kladder (fagmiljo_id, fra, til) values ($1, $2, $3) returning id`, [p.S, man, addDays(man, 27)])
      await tx.query(
        `insert into personal.kladdceller (kladd_id, fagmiljo_id, medarbeider_id, dato, status_id) values ($1, $2, $3, $4, $5)`,
        [k.rows[0]!.id, p.S, id('Ida Strand'), addDays(man, 21), S_ID.duty1],
      )
    })
  })

  it('godtar en normalisering som ikke endrer noe', async () => {
    expect(await medNormalisering('begin return 0; end;')).toBeNull()
  })

  it('godtar at registreringer kobles til en serie og at et kantunntak trimmes', async () => {
    expect(
      await medNormalisering(`begin
        update personal.oppforinger o set serie = '${serie}' where o.medarbeider_id = medarbeider and o.dato = '${kant}' and o.serie is null;
        delete from personal.statusserieunntak u where u.serie_id = '${serie}' and u.dato = '${kant}';
        update personal.statusseriedeler d set til = '${addDays(kant, -1)}' where d.serie_id = '${serie}';
        update personal.statusserier x set siste = '${addDays(kant, -1)}' where x.id = '${serie}';
        return 0; end;`),
    ).toBeNull()
  })

  it('godtar et trimmet kantunntak også når en gjentakelse på en annen ukedag går over datoen', async () => {
    // Perioden går til og med kanten, med et unntak der (dagen har en annen status), og en løpende
    // gjentakelse på en annen ukedag hos den samme medarbeideren går over datoen.
    const for_ = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ fra: string; til: string; siste: string }>(
        `select d.fra::text as fra, d.til::text as til, x.siste::text as siste from personal.statusseriedeler d
         join personal.statusserier x on x.id = d.serie_id where x.id = $1 order by d.fra desc limit 1`,
        [serie],
      )
      await tx.query('update personal.statusseriedeler set til = $3 where serie_id = $1 and fra = $2', [serie, rows[0]!.fra, kant])
      await tx.query('update personal.statusserier set siste = $2 where id = $1', [serie, kant])
      await tx.query(
        `insert into personal.statusserieunntak (serie_id, dato, art, grunn, oppforing)
         select $1, $2, 'endret', 'Annen status', o.id from personal.oppforinger o where o.medarbeider_id = $3 and o.dato = $2`,
        [serie, kant, id('Tobias Lunde')],
      )
      return rows[0]!
    })
    const gjentakelse = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ id: string }>(
        `insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til) values ($1, $2, $3) returning id`,
        [p.S, id('Tobias Lunde'), addDays(kant, -60)],
      )
      const fra = addDays(kant, -67)
      await tx.query(`insert into personal.statusseriedeler (serie_id, fra, anker, status_id, regel) values ($1, $2, $2, $3, $4)`, [
        rows[0]!.id,
        fra,
        S_ID.homeOffice,
        JSON.stringify({ frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(fra) + 1], slutt: { type: 'aldri' } }),
      ])
      return rows[0]!.id
    })
    try {
      expect(
        await medNormalisering(`begin
          delete from personal.statusserieunntak u where u.serie_id = '${serie}' and u.dato = '${kant}';
          update personal.statusseriedeler d set til = '${addDays(kant, -1)}' where d.serie_id = '${serie}' and d.fra = '${for_.fra}';
          update personal.statusserier x set siste = '${addDays(kant, -1)}' where x.id = '${serie}';
          return 0; end;`),
      ).toBeNull()
      // Men et unntak inne i perioden som forsvinner, stopper fortsatt.
      expect(await medNormalisering(`begin delete from personal.statusserieunntak u where u.serie_id = '${serie}' and u.dato = '${inne}'; return 0; end;`)).toMatchObject({ unntak_borte: 1 })
    } finally {
      await p.somServer(async (tx) => {
        await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
        await tx.query('delete from personal.statusserier where id = $1', [gjentakelse])
        await tx.query('delete from personal.statusserieunntak where serie_id = $1 and dato = $2', [serie, kant])
        await tx.query('update personal.statusseriedeler set til = $3 where serie_id = $1 and fra = $2', [serie, for_.fra, for_.til])
        await tx.query('update personal.statusserier set siste = $2 where id = $1', [serie, for_.siste])
      })
    }
  })

  it('stopper når en registrering forsvinner eller får annet innhold', async () => {
    expect(await medNormalisering(`begin delete from personal.oppforinger o where o.medarbeider_id = '${id('Tobias Lunde')}' and o.dato = '${inne}'; return 1; end;`)).toMatchObject({ forsvunnet: 1 })
    expect(await medNormalisering(`begin update personal.oppforinger o set merknad = 'Annet' where o.medarbeider_id = '${id('Tobias Lunde')}' and o.dato = '${inne}'; return 1; end;`)).toMatchObject({ endret: 1 })
  })

  it('stopper ved en ny registrering utenfor en serieperiode, på et unntak eller med annen status, men ikke i et tomt hull i perioden', async () => {
    const ny = (person: string, dato: string, status: string, iSerie: string | null) => `begin
      perform set_config('personal.serieoperasjon', 'ja', true);
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon, serie)
      select fagmiljo, medarbeider, '${dato}', '${status}', (personal.oppsett_for(fagmiljo, '${dato}')).versjon, ${iSerie ? `'${iSerie}'` : 'null'}
      where medarbeider = '${id(person)}'
        and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = normaliser_perioder.medarbeider and o.dato = '${dato}');
      if found then return 1; end if;
      return 0; end;`
    expect(await medNormalisering(ny('Tobias Lunde', arbeidsdag, S_ID.vacation, serie))).toMatchObject({ nye_utenfor_perioder: 1 })
    // Lørdagen i Opplæringsperioden er et unntak (Opplæring skrives ikke på fridagene) og fylles aldri.
    expect(await medNormalisering(ny('Henrik Dahl', fri, S_ID.training, opplaering))).toMatchObject({ nye_utenfor_perioder: 1 })
    expect(await medNormalisering(ny('Henrik Dahl', addDays(fri, 14), S_ID.training, opplaering))).toMatchObject({ nye_utenfor_perioder: 1 })
    // Tirsdagen manglet i serien uten unntak (et hull i materialiseringen): å fylle den er lov, men bare med periodens status og i serien.
    expect(await medNormalisering(ny('Henrik Dahl', hull, S_ID.training, null))).toMatchObject({ nye_utenfor_perioder: 1 })
    expect(await medNormalisering(ny('Henrik Dahl', hull, S_ID.research, opplaering))).toMatchObject({ nye_utenfor_perioder: 1 })
    expect(await medNormalisering(ny('Henrik Dahl', hull, S_ID.training, opplaering))).toBeNull()
  })

  it('stopper når et unntak inne i perioden forsvinner eller et nytt dukker opp', async () => {
    expect(await medNormalisering(`begin delete from personal.statusserieunntak u where u.serie_id = '${serie}' and u.dato = '${inne}'; return 1; end;`)).toMatchObject({ unntak_borte: 1 })
    expect(
      await medNormalisering(`begin insert into personal.statusserieunntak (serie_id, dato, art) values ('${serie}', '${addDays(inne, 2)}', 'utelatt') on conflict do nothing; return 1; end;`),
    ).toMatchObject({ nye_unntak: 1 })
  })

  it('godtar at et unntak forsvinner når dagen tas inn i perioden med samme status og innholdet uendret', async () => {
    const ta = (dato: string) => `begin
      perform set_config('personal.serieoperasjon', 'ja', true);
      update personal.oppforinger o set serie = '${serie}' where o.medarbeider_id = '${id('Tobias Lunde')}' and o.dato = '${dato}';
      delete from personal.statusserieunntak u where u.serie_id = '${serie}' and u.dato = '${dato}';
      return 0; end;`
    // Torsdagen har Ferie med en egen merknad (et «endret»-unntak) og kan tas inn; onsdagen har Hjemmekontor og kan ikke.
    expect(await medNormalisering(ta(addDays(inne, 1)))).toBeNull()
    expect(await medNormalisering(ta(inne))).toMatchObject({ unntak_borte: 1 })
  })

  it('stopper når en serie slettes med revisjonssporet', async () => {
    const avvik = await medNormalisering(`begin
      update personal.oppforinger o set serie = null where o.serie = '${serie}';
      delete from personal.statusserier x where x.id = '${serie}'; return 1; end;`)
    expect(avvik).toMatchObject({ spor_borte: expect.any(Number) })
  })

  it('stopper når en serie uten slutt får andre deler (en gjentakelse gjort om til en periode)', async () => {
    const start = mandag(200)
    const serie = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ id: string }>(
        `insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til) values ($1, $2, personal.seriehorisont($1)) returning id`,
        [p.S, id('Sanna Myhre')],
      )
      await tx.query(`insert into personal.statusseriedeler (serie_id, fra, anker, status_id, regel) values ($1, $2, $2, $3, $4)`, [
        rows[0]!.id,
        start,
        S_ID.homeOffice,
        JSON.stringify({ frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } }),
      ])
      return rows[0]!.id
    })
    expect(
      await medNormalisering(`begin
        update personal.statusseriedeler d set regel = '${JSON.stringify(PERIODEREGEL)}' where d.serie_id = '${serie}';
        return 0; end;`),
    ).toMatchObject({ ubestemt_endret: 2 })
    // Starten bakover er lov.
    expect(
      await medNormalisering(`begin
        update personal.statusseriedeler d set fra = d.fra - 7, anker = d.anker - 7 where d.serie_id = '${serie}' and d.fra = '${start}';
        return 0; end;`),
    ).toBeNull()
    // Nye deler foran den gamle starten er også lov, men ikke en ny del etter den.
    const del_ = (fra: number, til: number) =>
      `insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, regel) select '${serie}', '${addDays(start, fra)}', '${addDays(start, til)}', '${addDays(start, fra)}', '${S_ID.homeOffice}', '${JSON.stringify(PERIODEREGEL)}' on conflict do nothing`
    expect(await medNormalisering(`begin ${del_(-14, -10)}; return 0; end;`)).toBeNull()
    expect(await medNormalisering(`begin ${del_(14, 16)}; return 0; end;`)).toMatchObject({ ubestemt_endret: 1 })
    await p.somServer((tx) => tx.query('delete from personal.statusserier where id = $1', [serie]))
  })

  it('stopper når kladden endres', async () => {
    expect(await medNormalisering(`begin update personal.kladdceller c set merknad = 'Annet' where c.fagmiljo_id = fagmiljo; return 1; end;`)).toMatchObject({ kladd: 1 })
  })

  it('stopper når en ny kjøring endrer noe', async () => {
    expect(await medNormalisering(`begin return 1; end;`)).toMatchObject({ omkjoring: expect.any(Number) })
  })
})

describe('konsolideringen av et syntetisk utgangspunkt (A-GPER-07)', () => {
  /** Registreringer rett i databasen (uten normaliseringen, som data fra før #860). */
  const direkte = (navn: string, datoer: readonly string[], status: string, ekstra: { merknad?: string; laast?: boolean; tid?: [number, number] } = {}) =>
    p.somServer(async (tx) => {
      for (const d of datoer)
        await tx.query(
          `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, merknad, laast, fra_min, til_min, regelversjon)
           values ($1, $2, $3, $4, $5, $6, $7, $8, (personal.oppsett_for($1, $3::date)).versjon)`,
          [p.S, id(navn), d, status, ekstra.merknad ?? null, ekstra.laast ?? false, ekstra.tid?.[0] ?? null, ekstra.tid?.[1] ?? null],
        )
    })
  /** Medarbeideren har vært med lenge, så datoer før i dag angår dem. */
  const medLenge = (navn: string) =>
    p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.medarbeiderperioder set fra = fra - 200 where medarbeider_id = $1', [id(navn)])
    })
  const hverdager = (man: string, uker = 1) => Array.from({ length: uker * 7 }, (_, i) => addDays(man, i)).filter((d) => weekdayIndex(d) < 5)
  /** Seriene med deler for medarbeideren som `fra..til|status|merknad`. */
  const perioder = async (navn: string) =>
    (
      await p.db.query<{ p: string }>(
        `select string_agg(d.fra || '..' || coalesce(d.til::text, '') || '|' || d.status_id || '|' || coalesce(d.merknad, ''), ',' order by d.fra) as p
         from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id where x.medarbeider_id = $1 group by x.id order by min(d.fra)`,
        [id(navn)],
      )
    ).rows.map((r) => r.p)
  /** Hver registrering i Sandkasse som `medarbeider|dato|status|tid|merknad|lås|fritak` (uten serie og revisjon). */
  const innholdet = async () =>
    new Set(
      (
        await p.db.query<{ r: string }>(
          `select concat_ws('|', medarbeider_id, dato, status_id, fra_min, til_min, merknad, laast, fritak, aktivitet_rot) as r from personal.oppforinger where fagmiljo_id = $1`,
          [p.S],
        )
      ).rows.map((x) => x.r),
    )

  let man: string
  let fortid: string
  let for_: Set<string>
  let sammendrag: Sammendrag
  let apen: string
  let borte: string
  let borteDeler: string
  let etterHorisont: string
  let apneDeler: string
  const deler = async (serie: string) =>
    (await p.db.query<{ d: string }>(`select string_agg(concat_ws('|', fra, til, anker, status_id, regel), ',' order by fra) as d from personal.statusseriedeler where serie_id = $1`, [serie])).rows[0]!.d

  beforeAll(async () => {
    // Registreringene i en uke frem står bare den første uka; to uker før i dag (forløpene går over helgen, #951).
    man = mandag(140, 1)
    fortid = mandag(-70, 2)
    for (const n of ['Maja Holte', 'Sanna Myhre']) await medLenge(n)
    // 1. Ferie man.–fre. og man.–tir. uka etter, enkeltdager før i dag (helgen tom; minst to arbeidsdager på hver side, #951).
    await direkte('Maja Holte', [...hverdager(fortid), addDays(fortid, 7), addDays(fortid, 8)], S_ID.vacation)
    // 2. Forskning tre dager med to ulike merknader og et klokkeslett én dag.
    await direkte('Sanna Myhre', [fortid, addDays(fortid, 1)], S_ID.research, { merknad: 'Prosjektarbeid' })
    await direkte('Sanna Myhre', [addDays(fortid, 2)], S_ID.research, { merknad: 'Undervisning', tid: [480, 720] })
    // 3. Borte over årsskiftet, som enkeltdager på arbeidsdagene (1.1. og helgen er fridager).
    await direkte('Noor Aasen', arsskiftet(), S_ID.away)
    // 4. Vakt 1 tre dager på rad: forløp, ingen serie.
    await direkte('Ida Strand', hverdager(man).slice(0, 3), S_ID.duty1)
    // 5. Ferie med en låst dag midt i: to perioder, den låste står for seg.
    await direkte('Jonas Vik', [man, addDays(man, 1)], S_ID.vacation)
    await direkte('Jonas Vik', [addDays(man, 2)], S_ID.vacation, { laast: true })
    await direkte('Jonas Vik', [addDays(man, 3), addDays(man, 4)], S_ID.vacation)
    // 6. Hjemmekontor med en arbeidsdag uten status imellom: brytes.
    await direkte('Emil Østby', [man, addDays(man, 1), addDays(man, 3)], S_ID.homeOffice)
    // 7. En gjentakelse alle arbeidsdager uten slutt (fra før #860, rett i databasen): ingen periode.
    apen = await p.somServer(async (tx) => {
      await tx.query("select set_config('personal.serieoperasjon', 'ja', true)")
      const { rows } = await tx.query<{ id: string }>(
        `insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til) values ($1, $2, personal.seriehorisont($1)) returning id`,
        [p.S, id('Fredrik Solvik')],
      )
      await tx.query(`insert into personal.statusseriedeler (serie_id, fra, anker, status_id, regel) values ($1, $2, $2, $3, $4)`, [
        rows[0]!.id,
        man,
        S_ID.homeOffice,
        JSON.stringify({ frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } }),
      ])
      await tx.query(`select personal.skriv_statusserie(x, $2, x.materialisert_til, '{}', true, null, null, '{}') from personal.statusserier x where x.id = $1`, [rows[0]!.id, man])
      return rows[0]!.id
    })
    apneDeler = await deler(apen)
    // 8. Borte på ubestemt tid, og en Borte-dag rett etter det serien har skrevet (kontrollen av #871).
    borte = (await lagre(id('Ingrid Falk'), [{ fra: man, anker: man, status: S_ID.away, regel: PERIODEREGEL }])).serie.id
    etterHorisont = addDays((await p.db.query<{ d: string }>('select materialisert_til::text as d from personal.statusserier where id = $1', [borte])).rows[0]!.d, 1)
    await direkte('Ingrid Falk', [etterHorisont], S_ID.away)
    // Gjentakelsen og perioden er skrevet ut året: ingen annen prøve får de dagene.
    ukene.holdAv(eachDay(addDays(man, 7), etterHorisont))
    borteDeler = await deler(borte)
    for_ = await innholdet()
    sammendrag = await p.somServer((tx) => konsolider(tx))
  })

  it('slår sammen kjedene, også over helgen og årsskiftet, med de daterte opplysningene i delene', async () => {
    expect(await perioder('Maja Holte')).toEqual([`${fortid}..${addDays(fortid, 8)}|${S_ID.vacation}|`])
    expect(await perioder('Sanna Myhre')).toEqual([
      `${fortid}..${addDays(fortid, 1)}|${S_ID.research}|Prosjektarbeid,${addDays(fortid, 2)}..${addDays(fortid, 2)}|${S_ID.research}|Undervisning`,
    ])
    expect(await perioder('Noor Aasen')).toEqual([`${arsskiftet()[0]}..${arsskiftet().at(-1)}|${S_ID.away}|`])
  })

  it('lar vakter, en låst dag og en arbeidsdag uten status stå som før', async () => {
    expect(await perioder('Ida Strand')).toEqual([])
    expect(await perioder('Jonas Vik')).toEqual([`${man}..${addDays(man, 1)}|${S_ID.vacation}|`, `${addDays(man, 3)}..${addDays(man, 4)}|${S_ID.vacation}|`])
    expect(await perioder('Emil Østby')).toEqual([`${man}..${addDays(man, 1)}|${S_ID.homeOffice}|`])
  })

  it('lar en gjentakelse alle arbeidsdager uten slutt stå som gjentakelse, uten helgene', async () => {
    expect(await deler(apen)).toBe(apneDeler)
    const helg = (await p.db.query<{ n: number }>(`select count(*)::int as n from personal.oppforinger where serie = $1 and extract(isodow from dato) > 5`, [apen])).rows[0]!.n
    expect(helg).toBe(0)
  })

  it('lar en dag rett etter det en periode på ubestemt tid har skrevet, stå som egen registrering til serien skrives videre', async () => {
    expect(await deler(borte)).toBe(borteDeler)
    const { rows } = await p.db.query<{ serie: string | null; status_id: string }>('select serie, status_id from personal.oppforinger where medarbeider_id = $1 and dato = $2', [id('Ingrid Falk'), etterHorisont])
    expect(rows).toEqual([{ serie: null, status_id: S_ID.away }])
  })

  it('er tapsfri: alt innhold står, og det som er nytt, er bare helgene i periodene', async () => {
    const etter = await innholdet()
    expect([...for_].filter((r) => !etter.has(r))).toEqual([])
    const nye = [...etter].filter((r) => !for_.has(r)).map((r) => r.split('|').slice(1, 3).join('|'))
    expect(nye.every((r) => weekdayIndex(r.split('|')[0]!) >= 5)).toBe(true)
    expect(nye.length).toBe(sammendrag.brodager)
    expect(sammendrag.endret).toBeGreaterThan(0)
    expect(sammendrag.koblet).toBeGreaterThan(0)
  })

  it('endrer ingenting ved en ny kjøring, heller ikke gjennom migrasjonens blokk', async () => {
    const igjen = await p.somServer((tx) => konsolider(tx))
    expect(igjen).toMatchObject({ endret: 0, koblet: 0, brodager: 0, unntak_trimmet: 0 })
    const blokk = /do \$konsolider_perioder\$[\s\S]*?\$konsolider_perioder\$;/.exec(migrasjon('personal_konsolider_perioder'))![0]
    const for2 = await innholdet()
    await p.somServer((tx) => tx.exec(blokk))
    expect(await innholdet()).toEqual(for2)
  })
})
