/**
 * Ny e-postadresse og en engangskode samtidig (#731), på ekte Postgres med
 * hele databasestrukturen. Se `fagmiljoer.samtidighet.test.ts` for oppsettet.
 *
 * Auth-stegene er de Supabase Auth (v2.197/v2.199) gjør, i samme rekkefølge
 * og i én transaksjon (`internal/api/verify.go`, `mail.go`):
 *
 * - innlogging med kode: leser kontoen uten lås, sjekker koden, bruker den
 *   opp (`Recover`: tømmer `recovery_token`, sletter `one_time_tokens`),
 *   leser kontoen på nytt (`tx.Reload`), lager økten og kaller kroken med
 *   adressen den da leste;
 * - utsendelse av kode: leser kontoen uten lås, sender e-posten, lagrer
 *   koden i `auth.users` og i `one_time_tokens` med adressen den leste.
 *
 * `intern.sett_epost` låser kontoens rad til den er ferdig. Kontrakten: ingen
 * ny økt og ingen bekreftelse av en postkasse på grunnlag av en kode til en
 * adresse kontoen ikke lenger har.
 *
 * Bare syntetiske kontoer.
 */
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lagStrukturdatabase, Okt, psql, SERVER, slettDatabaser } from './hjelp/ektepostgres'

const KONTO = '00000000-0000-4000-8000-0000000000e1'
const GAMMEL = `test.epost@${INTERN_AUTH_DOMENE}`
const NY = 'test.epost@example.org'

const OPPSETT = /* sql */ `
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Syntetisk konto for samtidighetstesten', true);
  insert into public.kontoreservasjoner (username) values ('test.epost');
  insert into auth.users (id, email) values ('${KONTO}', '${GAMMEL}');
  insert into auth.identities (user_id, provider, provider_id, identity_data)
  values ('${KONTO}', 'email', '${KONTO}', jsonb_build_object('sub', '${KONTO}', 'email', '${GAMMEL}'));
  commit;
`

/** Endringen, som nødprosedyren og overføringen gjør den: i en migrasjon eller SQL-editoren. */
const ENDRING = /* sql */ `
  select set_config('ousfar.tilgangsgrunn', 'Samtidighetstesten', true);
  select intern.sett_epost('${KONTO}', '${NY}', true);`

/** En kode til den gamle adressen, sendt for et minutt siden, slik Auth lagrer den. */
const KODE = /* sql */ `
  update auth.users set recovery_token = 'hash-gammel', recovery_sent_at = now() - interval '1 minute' where id = '${KONTO}';
  insert into auth.one_time_tokens (user_id, token_type, token_hash, relates_to, created_at)
  values ('${KONTO}', 'recovery_token', 'hash-gammel', '${GAMMEL}', now() at time zone 'utc' - interval '1 minute');`

/** Auth leser kontoen med adressen fra innloggingen, uten lås, og finner koden. */
const LES = `select 1 from auth.users where id = '${KONTO}' and email = '${GAMMEL}' and recovery_token = 'hash-gammel';`

/** Auth bruker opp koden (`Recover`). */
const BRUK_OPP = `update auth.users set recovery_token = '' where id = '${KONTO}';`

/** Resten av innloggingen: koden slettes, kontoen leses på nytt, økten lages, og kroken kalles med adressen Auth nå leste. */
const FULLFOR = /* sql */ `
  delete from auth.one_time_tokens where user_id = '${KONTO}';
  insert into auth.sessions (user_id) values ('${KONTO}');
  do $$ begin
    if public.tilgangstoken_hook(jsonb_build_object(
      'user_id', '${KONTO}', 'authentication_method', 'otp',
      'claims', jsonb_build_object(
        'sub', '${KONTO}',
        'email', (select email from auth.users where id = '${KONTO}'),
        'amr', jsonb_build_array(jsonb_build_object('method', 'otp'))
      )
    )) ? 'error' then
      raise exception 'avvist' using errcode = '28000';
    end if;
  end $$;`

/** En utsendelse som har lest den gamle adressen, lagrer koden sin (`sendPasswordRecovery`). */
const LAGRE_KODE = `update auth.users set recovery_token = 'hash-ny-kode', recovery_sent_at = now() where id = '${KONTO}';`
const LAGRE_KODERAD = /* sql */ `
  delete from auth.one_time_tokens where user_id = '${KONTO}' and token_type = 'recovery_token';
  insert into auth.one_time_tokens (user_id, token_type, token_hash, relates_to)
  values ('${KONTO}', 'recovery_token', 'hash-ny-kode', '${GAMMEL}');`

const TILSTAND = `
  select json_build_object(
    'epost', (select email from auth.users where id = '${KONTO}'),
    'okter', (select count(*) from auth.sessions where user_id = '${KONTO}'),
    'bekreftet', intern.epost_bekreftet('${KONTO}'),
    'koder', (select count(*) from auth.one_time_tokens where user_id = '${KONTO}')
      + (select count(*) from auth.users where id = '${KONTO}' and recovery_token <> '')
  )`

describe.skipIf(!SERVER)('ny e-postadresse og en engangskode samtidig (ekte Postgres)', () => {
  const mal = `ousfar_engangskode_${process.pid}_${Date.now()}`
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

  it('uten adresseendring gir koden en økt og bekrefter postkassen (kontroll av stegene)', async () => {
    const db = kopi()
    psql(db, KODE)
    const auth = new Okt(db)
    try {
      expect(await auth.kjor('begin;')).toBe('00000')
      expect(await auth.kjor(LES)).toBe('00000')
      expect(await auth.kjor(BRUK_OPP)).toBe('00000')
      expect(await auth.kjor(FULLFOR)).toBe('00000')
      expect(await auth.kjor('commit;')).toBe('00000')
    } finally {
      auth.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: GAMMEL, okter: 1, bekreftet: true, koder: 0 })
  }, 60_000)

  it('en kode som ble lest før adressen ble endret, gir ingen økt, selv når Auth leser den nye adressen på nytt', async () => {
    const db = kopi()
    psql(db, KODE)
    const endring = new Okt(db)
    const auth = new Okt(db)
    try {
      expect(await auth.kjor('begin;')).toBe('00000')
      expect(await auth.kjor(LES)).toBe('00000')
      expect(await endring.kjor('begin;')).toBe('00000')
      expect(await endring.kjor(ENDRING)).toBe('00000')
      const brukt = auth.send(BRUK_OPP)()
      expect(await auth.venterFortsatt(brukt, 500)).toBe(true)
      expect(await endring.kjor('commit;')).toBe('00000')
      expect(await brukt).toBe('00000')
      expect(await auth.kjor(FULLFOR)).toBe('28000')
      await auth.kjor('rollback;')
    } finally {
      endring.avslutt()
      auth.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: NY, okter: 0, bekreftet: false, koder: 0 })
  }, 60_000)

  it('en kode som sendes mens adressen endres, blir ikke lagret', async () => {
    const db = kopi()
    const endring = new Okt(db)
    const utsending = new Okt(db)
    try {
      expect(await utsending.kjor('begin;')).toBe('00000')
      expect(await utsending.kjor(`select 1 from auth.users where id = '${KONTO}' and email = '${GAMMEL}';`)).toBe('00000')
      expect(await endring.kjor('begin;')).toBe('00000')
      expect(await endring.kjor(ENDRING)).toBe('00000')
      const lagret = utsending.send(LAGRE_KODE)()
      expect(await utsending.venterFortsatt(lagret, 500)).toBe(true)
      expect(await endring.kjor('commit;')).toBe('00000')
      expect(await lagret).toBe('00000')
      expect(await utsending.kjor(LAGRE_KODERAD)).toBe('42501')
      await utsending.kjor('rollback;')
    } finally {
      endring.avslutt()
      utsending.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: NY, okter: 0, bekreftet: false, koder: 0 })
  }, 60_000)

  it('en innlogging som har brukt opp koden før endringen, blir ferdig først, og endringen sletter økten', async () => {
    const db = kopi()
    psql(db, KODE)
    const endring = new Okt(db)
    const auth = new Okt(db)
    try {
      expect(await auth.kjor('begin;')).toBe('00000')
      expect(await auth.kjor(LES)).toBe('00000')
      expect(await auth.kjor(BRUK_OPP)).toBe('00000')
      expect(await endring.kjor('begin;')).toBe('00000')
      const svar = endring.send(ENDRING)()
      expect(await endring.venterFortsatt(svar, 500)).toBe(true)
      expect(await auth.kjor(FULLFOR)).toBe('00000')
      expect(await auth.kjor('commit;')).toBe('00000')
      expect(await svar).toBe('00000')
      expect(await endring.kjor('commit;')).toBe('00000')
    } finally {
      endring.avslutt()
      auth.avslutt()
    }
    // Bekreftelsen kroken førte inn, gjaldt den gamle adressen og er fjernet.
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: NY, okter: 0, bekreftet: false, koder: 0 })
  }, 60_000)
})
