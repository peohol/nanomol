/**
 * System Bot (#698) ved samtidige transaksjoner, på ekte Postgres med hele
 * databasestrukturen. Se `fagmiljoer.samtidighet.test.ts` for oppsettet.
 *
 * Migrasjonen fjerner den feilaktige medarbeiderregistreringen kontoen fikk i
 * personalkalenderen til OUS Klinisk farmakologi, og slår av to historikkvern
 * imens. Den tar tilgangslåsen og oppsettlåsen for kalenderen før den
 * kontrollerer (K-DAT-3, docs/personal-database.md, «Samtidighet»), så:
 *
 * - en kalenderendring som er i gang, blir ferdig først, og migrasjonen ser
 *   den og stopper uten å endre noe;
 * - en kalenderendring som kommer etter, venter på migrasjonen og finner
 *   ingen medarbeider å skrive til.
 *
 * Bare syntetiske kontoer.
 */
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lagStrukturdatabase, Okt, psql, SERVER, slettDatabaser } from './hjelp/ektepostgres'

const MAPPE = resolve(__dirname, '../../supabase/migrations')
const fil = (navn: string) => readFileSync(resolve(MAPPE, readdirSync(MAPPE).find((f) => f.endsWith(`_${navn}.sql`))!), 'utf8')

const KONTO = {
  bot: '00000000-0000-4000-8000-0000000000b1',
  kollega: '00000000-0000-4000-8000-0000000000b2',
  peohol: '00000000-0000-4000-8000-0000000000b3',
  maxhag: '00000000-0000-4000-8000-0000000000b4',
} as const

const A = `(select id from public.fagmiljoer where nokkel = 'ous-klinisk-farmakologi')`
const BOTMEDARBEIDER = `(select id from personal.medarbeidere where bruker_id = '${KONTO.bot}' and fagmiljo_id = ${A})`

/**
 * Kontoene i A (standard), Sandkasse slik migrasjonen opprettet den (med de to
 * systemarkitektene som administratorer) og som testmiljø, og piloten som
 * knytter medlemmene i A til kalenderen.
 */
const OPPSETT = /* sql */ `
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Syntetiske kontoer for samtidighetstesten', true);
  insert into public.kontoreservasjoner (username) values ('kuratortest'), ('test.kollega'), ('peohol'), ('maxhag');
  insert into auth.users (id, email) values
    ('${KONTO.bot}', 'kuratortest@${INTERN_AUTH_DOMENE}'),
    ('${KONTO.kollega}', 'test.kollega@${INTERN_AUTH_DOMENE}'),
    ('${KONTO.peohol}', 'peohol@${INTERN_AUTH_DOMENE}'),
    ('${KONTO.maxhag}', 'maxhag@${INTERN_AUTH_DOMENE}');
  update public.profiles set must_change_password = false, onboarding_completed = true,
    first_name = case id when '${KONTO.bot}' then 'Kurator' else 'Test' end,
    last_name = case id when '${KONTO.bot}' then 'Bot' else username end;
  insert into public.systemroller (bruker_id, rolle) values ('${KONTO.peohol}', 'systemarkitekt'), ('${KONTO.maxhag}', 'systemarkitekt');
  commit;
  ${fil('sandkasse')}
  ;
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Sandkasse er testmiljø', true);
  update public.fagmiljoer set testmiljo = true where nokkel = 'sandkasse';
  commit;
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Piloten i testen', true);
  ${fil('personal_pilot_klinisk_farmakologi')}
  ;
  commit;
`

/**
 * Migrasjonen kjørte i produksjonen før vakten på auth.users (#731) kom. Vakten
 * slipper bare gjennom en ny adresse databasen selv har slått på for kontoen,
 * så det gjøres her, i migrasjonens transaksjon.
 */
const MIGRASJONEN = `select set_config('nanomol.epostendring', '${KONTO.bot}', true);\n${fil('systembot')}`

/** En innstilling for kontoens medarbeider, slik kalenderkommandoene lagrer den: tilgangslåsen og oppsettet delt først. */
const KALENDERENDRING = /* sql */ `
  select pg_advisory_xact_lock_shared(hashtextextended('ousfar.tilgang', 0)), personal.las_oppsett(${A});
  insert into personal.innstillingslogg (fagmiljo_id, medarbeider_id, aktor, hva, foer, etter)
  values (${A}, ${BOTMEDARBEIDER}, '${KONTO.kollega}', 'vaktandel', null, '{}'::jsonb);`

const TILSTAND = `
  select json_build_object(
    'brukernavn', (select username from public.profiles where id = '${KONTO.bot}'),
    'medarbeider', exists (select 1 from personal.medarbeidere where bruker_id = '${KONTO.bot}'),
    'kollega', exists (select 1 from personal.medarbeidere where bruker_id = '${KONTO.kollega}')
  )`

describe.skipIf(!SERVER)('System Bot og personalkalenderen samtidig (ekte Postgres)', () => {
  const mal = `ousfar_systembot_${process.pid}_${Date.now()}`
  const databaser: string[] = []
  const kopi = () => {
    const db = `${mal}_${databaser.length}`
    databaser.push(db)
    psql('postgres', `create database ${db} template ${mal};`)
    return db
  }

  beforeAll(() => {
    databaser.push(mal)
    lagStrukturdatabase(mal)
    psql(mal, OPPSETT)
  }, 180_000)

  afterAll(() => {
    slettDatabaser(databaser)
  })

  it('har kontoen som medarbeider i kalenderen før migrasjonen', () => {
    expect(JSON.parse(psql(mal, TILSTAND))).toEqual({ brukernavn: 'kuratortest', medarbeider: true, kollega: true })
  })

  it('venter på en kalenderendring som er i gang, ser den og stopper uten å endre noe', async () => {
    const db = kopi()
    const kalender = new Okt(db)
    const migrasjon = new Okt(db)
    try {
      expect(await kalender.kjor('begin;')).toBe('00000')
      expect(await kalender.kjor(KALENDERENDRING)).toBe('00000')
      expect(await migrasjon.kjor('begin;')).toBe('00000')
      const svar = migrasjon.send(MIGRASJONEN)()
      expect(await migrasjon.venterFortsatt(svar, 500)).toBe(true)
      expect(await kalender.kjor('commit;')).toBe('00000')
      expect(await svar).toBe('P0001')
      await migrasjon.kjor('rollback;')
    } finally {
      kalender.avslutt()
      migrasjon.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ brukernavn: 'kuratortest', medarbeider: true, kollega: true })
  }, 60_000)

  it('lar en kalenderendring som kommer etter, vente på migrasjonen, og da finnes ingen medarbeider å skrive til', async () => {
    const db = kopi()
    const kalender = new Okt(db)
    const migrasjon = new Okt(db)
    try {
      expect(await migrasjon.kjor('begin;')).toBe('00000')
      expect(await migrasjon.kjor(MIGRASJONEN)).toBe('00000')
      expect(await kalender.kjor('begin;')).toBe('00000')
      const svar = kalender.send(KALENDERENDRING)()
      expect(await kalender.venterFortsatt(svar, 500)).toBe(true)
      expect(await migrasjon.kjor('commit;')).toBe('00000')
      // Medarbeideren er borte: innstillingen har ingenting å høre til.
      expect(await svar).toBe('23502')
      await kalender.kjor('rollback;')
    } finally {
      kalender.avslutt()
      migrasjon.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ brukernavn: 'systembot', medarbeider: false, kollega: true })
    // Vernene er på igjen.
    expect(psql(db, `select count(*) from pg_trigger where tgname in ('innstillingslogg_uendret', 'medarbeiderperioder_kontroll') and tgenabled = 'O';`)).toBe('2')
  }, 60_000)
})
