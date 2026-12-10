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
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { PERIODEREGEL } from '@delt/personal/fravaersperioder'
import type { Seriedel } from '@delt/personal/statusserier'
import type { Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, migrasjon, settPublisertTil, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const BLOKK_843 = /do \$fravaersperioder\$[\s\S]*?\$fravaersperioder\$;/.exec(migrasjon('personal_fravaersperioder'))![0].replace(/\s*perform personal\.gjor_om_til_perioder\([^)]*\);/g, '')
const BLOKK_849 = /do \$periodestatuser\$[\s\S]*?\$periodestatuser\$;/.exec(migrasjon('personal_periodestatuser'))![0].replace(/\s*perform personal\.gjor_om_til_perioder\([^)]*\);/g, '')
const BLOKK_E = /do \$konsolider_perioder\$[\s\S]*?\$konsolider_perioder\$;/.exec(migrasjon('personal_konsolider_perioder'))![0]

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

/** En mandag minst `n` dager frem der de tre ukene fra den ikke har helligdager. */
function mandag(n: number): string {
  let d = addDays(iDag, n)
  for (;;) {
    while (weekdayIndex(d) !== 0) d = addDays(d, 1)
    const uker = Array.from({ length: 21 }, (_, i) => addDays(d, i))
    if (!uker.some((x) => holidaysForYear(Number(x.slice(0, 4))).has(x))) return d
    d = addDays(d, 7)
  }
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  // Periodene og fridagsregelen i Sandkasse, som migrasjonene gir de andre fagmiljøene.
  await p.somServer((tx) => tx.exec(BLOKK_843))
  await p.somServer((tx) => tx.exec(BLOKK_849))
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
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

  beforeAll(async () => {
    const tobias = id('Tobias Lunde')
    const man = mandag(21)
    // En periode man.–fre. neste uke med et unntak onsdag (en annen status) og fredag (kanten).
    serie = (await lagre(tobias, [{ fra: man, til: addDays(man, 11), anker: man, status: S_ID.vacation, regel: PERIODEREGEL }])).serie.id
    inne = addDays(man, 2)
    kant = addDays(man, 11)
    fri = addDays(man, 5)
    arbeidsdag = addDays(man, 14)
    // Opplæring i to uker: én periode, tom i helgen.
    opplaering = (await lagre(id('Henrik Dahl'), [{ fra: man, til: addDays(man, 11), anker: man, status: S_ID.training, regel: PERIODEREGEL }], [5, 6].map((n) => addDays(man, n)))).serie.id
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

  it('stopper når en registrering forsvinner eller får annet innhold', async () => {
    expect(await medNormalisering(`begin delete from personal.oppforinger o where o.medarbeider_id = '${id('Tobias Lunde')}' and o.dato = '${inne}'; return 1; end;`)).toMatchObject({ forsvunnet: 1 })
    expect(await medNormalisering(`begin update personal.oppforinger o set merknad = 'Annet' where o.medarbeider_id = '${id('Tobias Lunde')}' and o.dato = '${inne}'; return 1; end;`)).toMatchObject({ endret: 1 })
  })

  it('stopper ved en ny registrering på en arbeidsdag eller utenfor serien, men ikke på en brodag i den', async () => {
    const ny = (person: string, dato: string, status: string, iSerie: string | null) => `begin
      perform set_config('personal.serieoperasjon', 'ja', true);
      insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon, serie)
      select fagmiljo, medarbeider, '${dato}', '${status}', (personal.oppsett_for(fagmiljo, '${dato}')).versjon, ${iSerie ? `'${iSerie}'` : 'null'}
      where medarbeider = '${id(person)}' on conflict do nothing;
      if found then return 1; end if;
      return 0; end;`
    expect(await medNormalisering(ny('Tobias Lunde', arbeidsdag, S_ID.vacation, serie))).toMatchObject({ nye_utenfor_brodager: 1 })
    // Lørdagen i Opplæringsperioden er tom (Opplæring skrives ikke på fridagene, #849).
    expect(await medNormalisering(ny('Henrik Dahl', fri, S_ID.training, null))).toMatchObject({ nye_utenfor_brodager: 1 })
    expect(await medNormalisering(ny('Henrik Dahl', addDays(fri, 14), S_ID.training, opplaering))).toMatchObject({ nye_utenfor_brodager: 1 })
    expect(await medNormalisering(ny('Henrik Dahl', fri, S_ID.training, opplaering))).toBeNull()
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

  it('stopper når kladden endres', async () => {
    expect(await medNormalisering(`begin update personal.kladdceller c set merknad = 'Annet' where c.fagmiljo_id = fagmiljo; return 1; end;`)).toMatchObject({ kladd: 1 })
  })

  it('stopper når en ny kjøring endrer noe', async () => {
    expect(await medNormalisering(`begin return 1; end;`)).toMatchObject({ omkjoring: expect.any(Number) })
  })
})
