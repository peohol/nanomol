/**
 * Ny e-postadresse og en engangskode som sjekkes samtidig (#731), på ekte
 * Postgres med hele databasestrukturen. Se `fagmiljoer.samtidighet.test.ts`
 * for oppsettet.
 *
 * Supabase Auth leser kontoen, sjekker koden, lager økten og kaller kroken
 * før tilgangstokenet, alt i én transaksjon (`hookspgfunc` får Auths
 * transaksjon). `intern.sett_epost` låser kontoens rad til den er ferdig, så:
 *
 * - en innlogging som leste kontoen mens adressen ble endret, venter i kroken
 *   til endringen er ferdig, og får da ikke noe token: koden ble sendt til
 *   den gamle adressen;
 * - en innlogging som alt hadde laget økten sin før endringen begynte, blir
 *   ferdig først, og endringen sletter økten etterpå.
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

/** Det Auth gjør etter at koden er sjekket: lager økten. */
const OKT = `insert into auth.sessions (user_id) values ('${KONTO}');`

/** Kroken med adressen Auth leste kontoen med. Et avslag gir SQLSTATE 28000. */
const KROK = /* sql */ `
  do $$ begin
    if public.tilgangstoken_hook(jsonb_build_object(
      'user_id', '${KONTO}', 'authentication_method', 'otp',
      'claims', jsonb_build_object('sub', '${KONTO}', 'email', '${GAMMEL}', 'amr', jsonb_build_array(jsonb_build_object('method', 'otp')))
    )) ? 'error' then
      raise exception 'avvist' using errcode = '28000';
    end if;
  end $$;`

const TILSTAND = `
  select json_build_object(
    'epost', (select email from auth.users where id = '${KONTO}'),
    'okter', (select count(*) from auth.sessions where user_id = '${KONTO}'),
    'bekreftet', intern.epost_bekreftet('${KONTO}')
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

  it('en innlogging som leste kontoen under endringen, venter på den og får ikke noe token', async () => {
    const db = kopi()
    const endring = new Okt(db)
    const auth = new Okt(db)
    try {
      expect(await endring.kjor('begin;')).toBe('00000')
      expect(await endring.kjor(ENDRING)).toBe('00000')
      expect(await auth.kjor('begin;')).toBe('00000')
      // Auth leser kontoen med den gamle adressen: endringen er ikke ferdig.
      expect(await auth.kjor(`select 1 from auth.users where id = '${KONTO}' and email = '${GAMMEL}';`)).toBe('00000')
      const svar = auth.send(KROK)()
      expect(await auth.venterFortsatt(svar, 500)).toBe(true)
      expect(await endring.kjor('commit;')).toBe('00000')
      expect(await svar).toBe('28000')
      await auth.kjor('rollback;')
    } finally {
      endring.avslutt()
      auth.avslutt()
    }
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: NY, okter: 0, bekreftet: false })
  }, 60_000)

  it('en innlogging som har laget økten før endringen, blir ferdig først, og endringen sletter økten', async () => {
    const db = kopi()
    const endring = new Okt(db)
    const auth = new Okt(db)
    try {
      expect(await auth.kjor('begin;')).toBe('00000')
      expect(await auth.kjor(OKT)).toBe('00000')
      expect(await endring.kjor('begin;')).toBe('00000')
      const svar = endring.send(ENDRING)()
      expect(await endring.venterFortsatt(svar, 500)).toBe(true)
      expect(await auth.kjor(KROK)).toBe('00000')
      expect(await auth.kjor('commit;')).toBe('00000')
      expect(await svar).toBe('00000')
      expect(await endring.kjor('commit;')).toBe('00000')
    } finally {
      endring.avslutt()
      auth.avslutt()
    }
    // Bekreftelsen kroken førte inn, gjaldt den gamle adressen og er fjernet.
    expect(JSON.parse(psql(db, TILSTAND))).toEqual({ epost: NY, okter: 0, bekreftet: false })
  }, 60_000)
})
