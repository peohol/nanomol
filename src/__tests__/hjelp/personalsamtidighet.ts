/**
 * Felles oppsett for samtidighetstestene i personalkalenderen
 * (`personal*.samtidighet.test.ts`), på ekte Postgres med hele
 * databasestrukturen. Se `fagmiljoer.samtidighet.test.ts` for oppsettet.
 *
 * Testene er delt i flere filer så de kan kjøres i hver sin del i CI (#1084);
 * hver fil bygger sin egen mal med `samtidighetsmiljo()` og lager en ny
 * database fra malen per test. Bare syntetiske kontoer og medarbeidere, i
 * syntetiske fagmiljøer.
 */
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { addDays, holidaysForYear, todayIn, weekdayIndex } from '@delt/personal/dates'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, expect } from 'vitest'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { lagStrukturdatabase, Okt, psql, slettDatabaser } from './ektepostgres'

export const KONTO = {
  admin: '00000000-0000-4000-8000-0000000000e1',
  planlegger1: '00000000-0000-4000-8000-0000000000e2',
  planlegger2: '00000000-0000-4000-8000-0000000000e3',
  kollega: '00000000-0000-4000-8000-0000000000e4',
} as const

export const S = `(select id from public.fagmiljoer where nokkel = 'sandkasse')`
/** Et syntetisk fagmiljø som ikke er testmiljø, der medlemmene er medarbeiderne (P2c, #620). */
export const R = `(select id from public.fagmiljoer where nokkel = 'test-reelt')`
export const ENHET = { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }
const UTPROVING = (() => {
  const mappe = resolve(__dirname, '../../../supabase/migrations')
  return readFileSync(resolve(mappe, readdirSync(mappe).find((f) => f.endsWith('_personal_utproving.sql'))!), 'utf8')
})()

/** Kontoene og et syntetisk Sandkasse med funksjonen på: en lokal administrator og to vaktplanansvarlige. */
const OPPSETT = /* sql */ `
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Syntetiske kontoer og Sandkasse for samtidighetstesten', true);
  ${Object.entries(KONTO)
    .map(
      ([navn, id]) => `
        insert into public.kontoreservasjoner (username) values ('test.pk${navn}');
        insert into auth.users (id, email) values ('${id}', 'test.pk${navn}@${INTERN_AUTH_DOMENE}');`,
    )
    .join('\n')}
  update public.profiles set must_change_password = false, onboarding_completed = true;
  ${startportSql('sandkasse')}
  insert into public.fagmiljoer (nokkel, navn, apent_for_medlemmer) values ('sandkasse', 'Sandkasse', true);
  update public.fagmiljoer set testmiljo = true where nokkel = 'sandkasse';
  insert into public.medlemskap (bruker_id, fagmiljo_id) select id, ${S} from auth.users where id in ('${KONTO.admin}', '${KONTO.planlegger1}', '${KONTO.planlegger2}');
  insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) values ('${KONTO.admin}', ${S});
  commit;
  begin;
  ${UTPROVING}
  commit;
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Funksjonen på i testmiljøet for samtidighetstesten', true);
  update public.funksjonsbrytere set tilstand = 'på' where funksjon = 'personal' and fagmiljo_id = ${S};
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"${KONTO.admin}","role":"authenticated"}', true);
  select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger1}', true);
  select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger2}', true);
  commit;
  begin;
  select set_config('ousfar.tilgangsgrunn', 'Syntetisk fagmiljø med en syntetisk godkjenning for samtidighetstesten', true);
  ${startportSql('test-reelt')}
  insert into public.fagmiljoer (nokkel, navn, apent_for_medlemmer) values ('test-reelt', 'Fagmiljø R', true);
  insert into public.medlemskap (bruker_id, fagmiljo_id) select id, ${R} from auth.users where id in (${Object.values(KONTO).map((k) => `'${k}'`).join(', ')});
  insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) values ('${KONTO.admin}', ${R});
  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal', ${R}, 'Syntetisk godkjenning i samtidighetstesten');
  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal', ${R}, 'på');
  select set_config('ousfar.regler', (select regler::text from personal.oppsett where fagmiljo_id = ${S} and versjon = 1), true);
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"${KONTO.admin}","role":"authenticated"}', true);
  select public.personal_lagre_oppsett(${R}, jsonb_build_object('enhet', '${JSON.stringify(ENHET)}'::jsonb, 'regler', current_setting('ousfar.regler')::jsonb), null);
  select public.personal_sett_vaktplanansvarlig(${R}, '${KONTO.planlegger1}', true);
  select public.personal_sett_vaktplanansvarlig(${R}, '${KONTO.planlegger2}', true);
  commit;
  -- Publisert omfang (P4): alt er publisert, som før kladden. Testene av kladden tar det bort.
  insert into personal.vaktplaner (fagmiljo_id, publisert_til) values (${S}, '2099-12-31'), (${R}, '2099-12-31');
`

/** Setter den innloggede slik data-API-et gjør det. */
export const som = (bruker: string) =>
  `select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"${bruker}","role":"authenticated"}', true);`

/** En tirsdag minst to uker frem, i en uke uten helligdager. */
function tirsdag(): string {
  const iDag = todayIn('Europe/Oslo')
  let d = addDays(iDag, 15 - weekdayIndex(iDag))
  while ([0, 1, 2, 3, 4].some((i) => holidaysForYear(Number(addDays(d, i).slice(0, 4))).has(addDays(d, i)))) d = addDays(d, 7)
  return d
}


/**
 * Malen med kontoene og fagmiljøene for én testfil, og hjelperne testene
 * bruker. Kalles øverst i filens `describe`; `beforeAll` bygger malen og
 * `afterAll` sletter databasene.
 */
export function samtidighetsmiljo() {
  const mal = `ousfar_personalkalender_${process.pid}_${Date.now()}`
  const databaser: string[] = []
  const ider: Record<string, string> = {}
  /** Medarbeiderne i R, etter kontoen. */
  const iR: Record<string, string> = {}
  const dato = tirsdag()

  beforeAll(() => {
    databaser.push(mal)
    lagStrukturdatabase(mal)
    psql(mal, OPPSETT)
    Object.assign(ider, JSON.parse(psql(mal, 'select json_object_agg(syntetisk_navn, id) from personal.medarbeidere where syntetisk_navn is not null')))
    Object.assign(iR, JSON.parse(psql(mal, `select json_object_agg(bruker_id, id) from personal.medarbeidere where fagmiljo_id = ${R}`)))
  }, 180_000)

  // Samme frist som oppsettet: fila lager en database per test, og hver sletting tvinger et kontrollpunkt (#1081).
  afterAll(() => {
    slettDatabaser(databaser)
  }, 180_000)

  function nyDatabase(): string {
    const db = `${mal}_${databaser.length}`
    psql('postgres', `create database ${db} template ${mal};`)
    databaser.push(db)
    return db
  }

  const endre = (
    bruker: string,
    endringer: { navn: string; dato?: string; revisjon?: number | null; status: string | null; merknad?: string; fritak?: boolean; fritak_revisjon?: number }[],
  ) =>
    `${som(bruker)} select public.personal_endre_kalender(${S}, '${JSON.stringify(
      endringer.map(({ navn, dato: d, revisjon, ...rest }) => ({ medarbeider: ider[navn], dato: d ?? dato, revisjon: revisjon ?? null, ...rest })),
    )}');`
  const celler = (db: string) =>
    JSON.parse(
      psql(
        db,
        `select coalesce(json_agg(json_build_object('navn', m.syntetisk_navn, 'status', o.status_id, 'revisjon', o.revisjon, 'fritak', o.fritak, 'fritak_revisjon', o.fritak_revisjon) order by m.syntetisk_navn), '[]')
         from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id where o.dato = '${dato}'`,
      ),
    ) as { navn: string; status: string; revisjon: number; fritak: boolean; fritak_revisjon: number }[]

  /**
   * Første transaksjon kjører `forst`, den andre sender `andre` og venter på
   * låsen til den første er ferdig. Gir svaret på det andre steget og på
   * commit (rollback når steget feilet).
   */
  async function samtidig(db: string, isolasjon: string, forst: string, andre: string): Promise<{ steg: string; commit: string }> {
    const en = new Okt(db)
    const to = new Okt(db)
    try {
      expect(await en.kjor(`begin isolation level ${isolasjon};`)).toBe('00000')
      expect(await to.kjor(`begin isolation level ${isolasjon};`)).toBe('00000')
      expect(await en.kjor(forst)).toBe('00000')
      const svar = to.send(andre)()
      expect(await to.venterFortsatt(svar, 500)).toBe(true)
      expect(await en.kjor('commit;')).toBe('00000')
      const steg = await svar
      const commit = await to.kjor(steg === '00000' ? 'commit;' : 'rollback;')
      return { steg, commit }
    } finally {
      en.avslutt()
      to.avslutt()
    }
  }

  /** Gjør brukeren til lokal administrator i Sandkasse, i tillegg til den som er der. */
  const giAdmin = (db: string, bruker: string) =>
    psql(db, `begin; select set_config('ousfar.tilgangsgrunn', 'Syntetisk test', true); insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) values ('${bruker}', ${S}); commit;`)
  /** Det `avslutt_medlemskap` gjør: tar tilgangslåsen og avslutter brukerens medlemskap i Sandkasse. */
  const avsluttMedlemskap = (bruker: string) =>
    `select intern.las_tilgang(null, 'Syntetisk test: medlemskap avsluttet');
     update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${bruker}' and fagmiljo_id = ${S} and status <> 'deaktivert';`
  /** Det en administrasjonsfunksjon gjør: tar tilgangslåsen og fjerner brukerens lokale administratorrolle. */
  const fjernAdmin = (bruker: string) =>
    `select intern.las_tilgang(null, 'Syntetisk test: lokal administrator fjernet');
     update public.fagmiljoadministratorer set til = now() where bruker_id = '${bruker}' and fagmiljo_id = ${S} and til is null;`
  const lagre = (db: string) => {
    const regler = psql(db, `select regler from personal.oppsett where fagmiljo_id = ${S} and versjon = 1`)
    return (bruker: string) =>
      `${som(bruker)} select public.personal_lagre_oppsett(${S}, '${JSON.stringify({
        enhet: ENHET,
        regler: JSON.parse(regler),
      })}', 1);`
  }
  const versjoner = (db: string) => psql(db, `select string_agg(versjon::text, ',' order by versjon) from personal.oppsett where fagmiljo_id = ${S}`)
  /** «Vis som» i Sandkasse (K-SKJ-7): en lavere rolle for den innloggede. */
  const visSom = (bruker: string, rolle: string) => `${som(bruker)} select public.personal_vis_som(${S}, '${rolle}', null);`
  const simuleringer = (db: string) => psql(db, `select count(*) from personal.vis_som`)
  /** Funksjonen `personal-gjentakelser` på i Sandkasse i denne databasen. */
  const medGjentakelser = (db: string) =>
    psql(
      db,
      `begin; select set_config('ousfar.tilgangsgrunn', 'Gjentakelser på i testmiljøet for samtidighetstesten', true);
       insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-gjentakelser', ${S}, 'på')
       on conflict on constraint funksjonsbrytere_pkey do update set tilstand = 'på'; commit;`,
    )

  return { ider, iR, dato, nyDatabase, endre, celler, samtidig, giAdmin, avsluttMedlemskap, fjernAdmin, lagre, versjoner, visSom, simuleringer, medGjentakelser }
}
