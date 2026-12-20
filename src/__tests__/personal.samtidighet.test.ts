/**
 * Personalkalenderen ved samtidige transaksjoner, på ekte Postgres med hele
 * databasestrukturen (#616, docs/personal-database.md, «Samtidighet»; K-DAT-3).
 * Se `fagmiljoer.samtidighet.test.ts` for oppsettet.
 *
 * To planleggere endrer den samme cellen, eller gir den samme vakten til hver
 * sin medarbeider samme dag, samtidig. Den andre venter på låsen for datoen og
 * avvises når den første er ferdig: med konflikt (`PT409`) eller med
 * regelbruddet. Ingen endring går tapt, og grensene holder også rett i
 * tabellen. Fritaket mot en samtidig statusendring, to lagringer av
 * oppsettet, og oppsettet mot kalenderen gir det samme. En kommando som kjøres
 * mens en annen fjerner tilgangen til den som handler, venter på
 * tilgangsendringen og kontrolleres etter den. I `repeatable read` stoppes
 * endringene (`25001`).
 *
 * P2c (#620): i et syntetisk fagmiljø som ikke er testmiljø, der medlemmene er
 * medarbeiderne, ryddes en registrering eller kvalifikasjon som ble lagret like
 * før medlemskapet ble avsluttet, og en som venter på avslutningen, avvises,
 * også rett i tabellen. To endringer av innstillingene fra den samme revisjonen
 * gir konflikt. «Vis som» tas som en tilgangsendring: en lagring som er i
 * gang, blir ferdig først, og en som venter, kontrolleres mot den nye rollen.
 *
 * P4a (#633): vaktplankladden. To publiseringer av den samme kladden, en
 * publisering mot en samtidig endring i kladden og mot en kollegas egen status
 * i den samme cellen (K-KLA-5), og en tilbaketrekking mot en samtidig endring
 * av en publisert vakt: den andre venter og avvises, ingenting går tapt. En
 * planleggers endring i kalenderen og en publisering i samme måned venter på
 * hverandre, i begge rekkefølger, uten vranglås.
 *
 * P4d (#633): grunnlaget for fordelingen leses etter tilgangslåsen, med rollen
 * og dataene fra det samme øyeblikket: en endring av tilgangen som er i gang,
 * blir ferdig først, og en som kommer etter, venter på lesingen.
 *
 * P6 (#640): en kollega lagrer påminnelsene (den første, en endret eller den
 * siste fjernet) mens en planlegger publiserer en endring av kollegaens dag.
 * Vaktens commit venter på lagringen, i begge rekkefølger, og fasiten er én
 * planlagt påminnelse for en fremtidig egen oppgave når valget står, med det
 * siste klokkeslettet, og ingen når det er fjernet.
 *
 * P4e (#643): reglene lagres bare mot grunnlaget virkningen ble regnet ut fra.
 * En endring i kalenderen, kvalifikasjonene eller et medlemskap som er i gang,
 * gjør at lagringen venter og avvises (`PT412`); en endring som kommer etter,
 * venter på lagringen og kontrolleres mot de nye reglene.
 *
 * #701: to endringer av den samme felles aktiviteten fra den samme revisjonen
 * (hele serien, en deling mot én forekomst, en overføring mot eierens endring)
 * gir konflikt (`PT409`) uten tap eller dubletter, og en endring som venter på
 * at medlemskapet, administratorrollen eller aktivitetene fjernes, avvises.
 *
 * Bare syntetiske kontoer og medarbeidere, i syntetiske fagmiljøer.
 */
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { addDays, holidaysForYear, todayIn, weekdayIndex } from '@delt/personal/dates'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startportSql } from '../faginnhold/migrasjonshistorikk'
import { lagStrukturdatabase, Okt, psql, SERVER, slettDatabaser } from './hjelp/ektepostgres'

const KONTO = {
  admin: '00000000-0000-4000-8000-0000000000e1',
  planlegger1: '00000000-0000-4000-8000-0000000000e2',
  planlegger2: '00000000-0000-4000-8000-0000000000e3',
  kollega: '00000000-0000-4000-8000-0000000000e4',
} as const

const S = `(select id from public.fagmiljoer where nokkel = 'sandkasse')`
/** Et syntetisk fagmiljø som ikke er testmiljø, der medlemmene er medarbeiderne (P2c, #620). */
const R = `(select id from public.fagmiljoer where nokkel = 'test-reelt')`
const ENHET = { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }
const UTPROVING = (() => {
  const mappe = resolve(__dirname, '../../supabase/migrations')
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
const som = (bruker: string) =>
  `select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"${bruker}","role":"authenticated"}', true);`

/** En tirsdag minst to uker frem, i en uke uten helligdager. */
function tirsdag(): string {
  const iDag = todayIn('Europe/Oslo')
  let d = addDays(iDag, 15 - weekdayIndex(iDag))
  while ([0, 1, 2, 3, 4].some((i) => holidaysForYear(Number(addDays(d, i).slice(0, 4))).has(addDays(d, i)))) d = addDays(d, 7)
  return d
}

describe.skipIf(!SERVER)('samtidige endringer i personalkalenderen (ekte Postgres)', () => {
  const mal = `ousfar_personalkalender_${process.pid}_${Date.now()}`
  const databaser: string[] = []
  let ider: Record<string, string> = {}
  /** Medarbeiderne i R, etter kontoen. */
  let iR: Record<string, string> = {}
  const dato = tirsdag()

  beforeAll(() => {
    databaser.push(mal)
    lagStrukturdatabase(mal)
    psql(mal, OPPSETT)
    ider = JSON.parse(psql(mal, 'select json_object_agg(syntetisk_navn, id) from personal.medarbeidere where syntetisk_navn is not null'))
    iR = JSON.parse(psql(mal, `select json_object_agg(bruker_id, id) from personal.medarbeidere where fagmiljo_id = ${R}`))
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

  describe('i read committed, som data-API-et bruker', () => {
    it('gir konflikt når to lagrer oppsettet fra den samme versjonen', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', lagre(db)(KONTO.admin), lagre(db)(KONTO.planlegger1))
      expect(r.steg).toBe('PT409')
      expect(versjoner(db)).toBe('1,2')
    }, 30_000)

    it('gir konflikt, ikke tap, når to legger inn en status i den samme tomme cellen', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }]), endre(KONTO.planlegger2, [{ navn: 'Alma Berg', status: 'ferie' }]))
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('gir konflikt når to endrer den samme cellen fra den samme revisjonen', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])} commit;`)
      const revisjon = celler(db)[0]!.revisjon
      const r = await samtidig(
        db,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]),
        endre(KONTO.planlegger2, [{ navn: 'Alma Berg', revisjon, status: 'hjemmekontor' }]),
      )
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => c.status)).toEqual(['ferie'])
    }, 30_000)

    it('gir vakten til bare én når to tildeler den til hver sin samme dag', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }]), endre(KONTO.planlegger2, [{ navn: 'Tobias Lunde', status: 'vakt1' }]))
      // Regelbruddet: «Vakt 1 er alt tildelt samme dag.»
      expect(r.steg).toBe('22023')
      expect(celler(db).filter((c) => c.status === 'vakt1').map((c) => c.navn)).toEqual(['Alma Berg'])
    }, 30_000)

    it('holder grensen rett i tabellen, forbi kommandoene', async () => {
      const db = nyDatabase()
      const ny = (navn: string) =>
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider[navn]}', '${dato}', 'vakt1', 1);`
      const r = await samtidig(db, 'read committed', ny('Alma Berg'), ny('Tobias Lunde'))
      // Den andre venter på datoen, og stoppes av grensen ved commit.
      expect([r.steg, r.commit]).toEqual(['00000', '23514'])
      expect(celler(db).filter((c) => c.status === 'vakt1').map((c) => c.navn)).toEqual(['Alma Berg'])
    }, 30_000)

    it('holder kombinasjonsreglene rett i tabellen når to legger inn hver sin status samme dag (#1028)', async () => {
      // Sandkasse har ingen kombinasjoner: to registreringer samme dag kan aldri stå sammen.
      const db = nyDatabase()
      const ny = (status: string) =>
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider['Alma Berg']}', '${dato}', '${status}', 1);`
      const r = await samtidig(db, 'read committed', ny('borte'), ny('hjemmekontor'))
      // Den andre venter på datoen, og stoppes av kombinasjonskontrollen ved commit.
      expect([r.steg, r.commit]).toEqual(['00000', '23514'])
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('avviser den andre av to nye registreringer samme dag med registreringsformen når de ikke kan kombineres (#1028)', async () => {
      const db = nyDatabase()
      const ny = (bruker: string, status: string) =>
        `${som(bruker)} select public.personal_endre_kalender(${S}, '${JSON.stringify([
          { medarbeider: ider['Alma Berg'], dato, oppforing: null, revisjon: null, status },
        ])}');`
      const r = await samtidig(db, 'read committed', ny(KONTO.planlegger1, 'borte'), ny(KONTO.planlegger2, 'hjemmekontor'))
      // «Borte kan ikke kombineres med hjemmekontor.»: ingenting fjernes uten at det er bedt om.
      expect(r.steg).toBe('22023')
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('gir konflikt når fritaket settes mens statusen endres', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const r = await samtidig(
        db,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'hjemmekontor' }]),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`,
      )
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => [c.status, c.fritak])).toEqual([['hjemmekontor', false]])
    }, 30_000)

    it('gir en vanlig konflikt eller en lagret endring, ingen vranglås, når fritaket og flere celler samme dag endres samtidig', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const fritak = `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`
      const merknad = endre(KONTO.planlegger1, [
        { navn: 'Tobias Lunde', status: 'ferie' },
        { navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', merknad: 'Rom 2' },
      ])
      // Fritaket først: merknaden har den samme revisjonen og lagres etterpå.
      expect(await samtidig(db, 'read committed', fritak, merknad)).toEqual({ steg: '00000', commit: '00000' })
      // Merknaden først: fritaket mot den gamle revisjonen er en vanlig konflikt.
      const db2 = nyDatabase()
      psql(db2, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o2 = celler(db2)[0]!
      const r = await samtidig(
        db2,
        'read committed',
        endre(KONTO.planlegger1, [
          { navn: 'Tobias Lunde', status: 'ferie' },
          { navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', merknad: 'Rom 2' },
        ]),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o2.revisjon}, ${o2.fritak_revisjon});`,
      )
      expect(r.steg).toBe('PT409')
      // Begge rekkefølgene lagrer hele merknadsendringen; fritaket bare når det kom først.
      expect(celler(db).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', true], ['Tobias Lunde', 'ferie', false]])
      expect(celler(db2).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', false], ['Tobias Lunde', 'ferie', false]])
    }, 30_000)

    it('lagrer en status med fritak i én transaksjon: et samtidig fritak eller en samtidig status gir konflikt for hele endringen', async () => {
      // Angre som gjenoppretter Borte med fritak for Noor og samtidig en annen celle, mens fritaket endres av en annen.
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const angre = endre(KONTO.admin, [
        { navn: 'Tobias Lunde', status: 'ferie' },
        { navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon },
      ])
      const fritak = `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`
      const r = await samtidig(db, 'read committed', fritak, angre)
      expect(r.steg).toBe('PT409')
      // Ingen del av angringen er lagret: Tobias har ingen status, og fritaket er det den andre satte.
      expect(celler(db).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', true]])

      // En samtidig ny status i den samme cellen: angringen med fritak avvises helt.
      const db2 = nyDatabase()
      psql(db2, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'hjemmekontor' }])} commit;`)
      const o2 = celler(db2)[0]!
      const r2 = await samtidig(
        db2,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'ferie' }]),
        endre(KONTO.admin, [
          { navn: 'Tobias Lunde', status: 'ferie' },
          { navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', fritak: true },
        ]),
      )
      expect(r2.steg).toBe('PT409')
      expect(celler(db2).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'ferie', false]])
    }, 30_000)

    it('lar ikke en foreldet sletting eller erstatning fjerne et nyere fritak, i begge rekkefølger, og ikke angre over det', async () => {
      const borte = `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`
      const resultat = (db: string) => celler(db).map((c) => [c.navn, c.status, c.fritak])
      for (const ny of [null, 'hjemmekontor'] as const) {
        // A gir fritak (den ordinære revisjonen er den samme); B fjerner eller erstatter med fritaksrevisjonen fra før.
        const db = nyDatabase()
        psql(db, borte)
        const o = celler(db)[0]!
        const gi = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon }])
        const fjern = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: ny, fritak_revisjon: o.fritak_revisjon }])
        expect((await samtidig(db, 'read committed', gi, fjern)).steg, `fritak først, så ${ny ?? 'sletting'}`).toBe('PT409')
        expect(resultat(db)).toEqual([['Noor Aasen', 'borte', true]])
        // Motsatt rekkefølge: B først, så avvises fritaket fra den gamle hentingen.
        const db2 = nyDatabase()
        psql(db2, borte)
        const o2 = celler(db2)[0]!
        const fjern2 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: ny, fritak_revisjon: o2.fritak_revisjon }])
        const gi2 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', fritak: true, fritak_revisjon: o2.fritak_revisjon }])
        expect((await samtidig(db2, 'read committed', fjern2, gi2)).steg, `${ny ?? 'sletting'} først, så fritak`).toBe('PT409')
        expect(resultat(db2)).toEqual(ny ? [['Noor Aasen', ny, false]] : [])
      }
      // Angre etter en annens fritak: B satte Borte i stedet for Ferie, A gir fritak, B angrer til Ferie med det B så.
      const db3 = nyDatabase()
      psql(db3, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'ferie' }])} commit;`)
      psql(db3, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: celler(db3)[0]!.revisjon, status: 'borte' }])} commit;`)
      const b = celler(db3)[0]!
      const gi3 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: b.revisjon, status: 'borte', fritak: true, fritak_revisjon: b.fritak_revisjon }])
      const angre = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: b.revisjon, status: 'ferie', fritak_revisjon: b.fritak_revisjon }])
      expect((await samtidig(db3, 'read committed', gi3, angre)).steg).toBe('PT409')
      expect(resultat(db3)).toEqual([['Noor Aasen', 'borte', true]])
    }, 60_000)

    it('lar ikke en merknad eller angre av den bygge på et eldre fritak, i begge rekkefølger og begge retninger', async () => {
      const merknad = (db: string) => psql(db, `select coalesce(string_agg(coalesce(merknad, '-'), ','), '') from personal.oppforinger where dato = '${dato}'`)
      const tilstand = (db: string) => [...celler(db).map((c) => [c.navn, c.status, c.fritak]), merknad(db)]
      for (const [for_, etter] of [
        [false, true],
        [true, false],
      ] as const) {
        const start = (db: string) => {
          psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
          if (for_) {
            const o = celler(db)[0]!
            psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon }])} commit;`)
          }
          return celler(db)[0]!
        }
        // Hele cellen slik A ser den, med fritaket endret.
        const fritak = (o: { revisjon: number; fritak_revisjon: number }, tekst?: string) =>
          endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', ...(tekst ? { merknad: tekst } : {}), fritak: etter, fritak_revisjon: o.fritak_revisjon }])
        const notat = (o: { revisjon: number; fritak_revisjon: number }, tekst?: string) =>
          endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', ...(tekst ? { merknad: tekst } : {}), fritak_revisjon: o.fritak_revisjon }])

        // A endrer fritaket mens B lagrer en merknad fra den samme hentingen, i begge rekkefølger.
        const db = nyDatabase()
        const o = start(db)
        expect((await samtidig(db, 'read committed', fritak(o), notat(o, 'Rom 2'))).steg, `fritak ${etter}, så merknad`).toBe('PT409')
        expect(tilstand(db)).toEqual([['Noor Aasen', 'borte', etter], '-'])
        const db2 = nyDatabase()
        const o2 = start(db2)
        expect((await samtidig(db2, 'read committed', notat(o2, 'Rom 2'), fritak(o2))).steg, `merknad, så fritak ${etter}`).toBe('PT409')
        expect(tilstand(db2)).toEqual([['Noor Aasen', 'borte', for_], 'Rom 2'])

        // B har lagret merknaden; A endrer fritaket; B angrer merknaden med det B fikk tilbake: avvist, fritaket står.
        const b = celler(db2)[0]!
        expect((await samtidig(db2, 'read committed', fritak(b, 'Rom 2'), notat(b))).steg).toBe('PT409')
        expect(tilstand(db2)).toEqual([['Noor Aasen', 'borte', etter], 'Rom 2'])
      }
    }, 60_000)

    it('tar datoen før raden også for fritaket, så ingen venter i ring', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const [en, to, tre] = [new Okt(db), new Okt(db), new Okt(db)]
      try {
        expect(await en.kjor(`begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'ferie' }])}`)).toBe('00000')
        const fritak = to.send(`begin; ${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`)()
        expect(await to.venterFortsatt(fritak, 500)).toBe(true)
        // Fritaket venter på datoen uten å holde raden: en tredje får raden straks.
        expect(await tre.kjor(`begin; select 1 from personal.oppforinger where medarbeider_id = '${ider['Noor Aasen']}' and dato = '${dato}' for update nowait; rollback;`)).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await fritak).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
        tre.avslutt()
      }
    }, 30_000)

    describe('når oppsettet fjerner en status samtidig som den tas i bruk', () => {
      const utenHjemmekontor = (db: string) => {
        const regler = JSON.parse(psql(db, `select regler from personal.oppsett where fagmiljo_id = ${S} and versjon = 1`))
        regler.statuses = regler.statuses.filter((x: { id: string }) => x.id !== 'hjemmekontor')
        return `${som(KONTO.admin)} select public.personal_lagre_oppsett(${S}, '${JSON.stringify({
          enhet: ENHET,
          regler,
        })}', 1);`
      }
      const direkte = `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select ${S}, id, '${dato}', 'hjemmekontor', 1 from personal.medarbeidere where syntetisk_navn = 'Alma Berg';`

      it('avviser registreringen når oppsettet lagres først, også rett i tabellen', async () => {
        for (const [hva, registrering, feil] of [
          ['kommandoen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'hjemmekontor' }]), '22023'],
          ['tabellen', direkte, '23514'],
        ] as const) {
          const db = nyDatabase()
          const r = await samtidig(db, 'read committed', utenHjemmekontor(db), registrering)
          expect(r.steg, hva).toBe(feil)
          expect(versjoner(db), hva).toBe('1,2')
          expect(celler(db), hva).toEqual([])
        }
      }, 60_000)

      it('avviser oppsettet når registreringen lagres først', async () => {
        for (const [hva, registrering] of [
          ['kommandoen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'hjemmekontor' }])],
          ['tabellen', direkte],
        ] as const) {
          const db = nyDatabase()
          const r = await samtidig(db, 'read committed', registrering, utenHjemmekontor(db))
          expect(r.steg, hva).toBe('22023')
          expect(versjoner(db), hva).toBe('1')
          expect(celler(db).map((c) => c.status), hva).toEqual(['hjemmekontor'])
        }
      }, 60_000)
    })
  })

  // P2c (#620): medarbeiderne i R følger medlemskapene (B13, K-MED-3), og
  // innstillingene har en revisjon per medarbeider (K-MED-2).
  describe('når medlemskapet eller innstillingene endres samtidig, i et fagmiljø der medlemmene er medarbeiderne', () => {
    const kollega = () => iR[KONTO.kollega]!
    const endreR = (bruker: string, status: string, revisjon: number | null = null) =>
      `${som(bruker)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    const direkteR = () =>
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${R}, '${kollega()}', '${dato}', 'borte', 1);`
    /** Det `avslutt_medlemskap` gjør, for kollegaen i R. */
    const avsluttKollega = `select intern.las_tilgang(null, 'Syntetisk test: medlemskap avsluttet');
      update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R} and status <> 'deaktivert';`
    const cellerR = (db: string) =>
      psql(db, `select coalesce(string_agg(status_id, ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${kollega()}'`)
    const aapen = (db: string) => psql(db, `select count(*) from personal.medarbeiderperioder where medarbeider_id = '${kollega()}' and til is null`)
    const revisjon = (db: string) => Number(psql(db, `select revisjon from personal.medarbeidere where id = '${kollega()}'`))
    const kvalifikasjoner = (bruker: string, statuser: string[], rev: number) =>
      `${som(bruker)} select public.personal_sett_kvalifikasjoner(${R}, '${kollega()}', '${JSON.stringify(statuser)}', ${rev});`
    const vaktandel = (bruker: string, prosent: number, rev: number) =>
      `${som(bruker)} select public.personal_lagre_vaktandel(${R}, '${kollega()}', '${JSON.stringify({ ordinary: [{ from: dato, percent: prosent }], temporary: [] })}', ${rev});`
    const aktiveKvalifikasjoner = (db: string) =>
      psql(db, `select coalesce(string_agg(status_id, ',' order by status_id), '') from personal.kvalifikasjoner where medarbeider_id = '${kollega()}' and til is null`)

    it('rydder en registrering som ble lagret like før medlemskapet ble avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endreR(KONTO.planlegger1, 'borte'), avsluttKollega)
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(cellerR(db)).toBe('')
      expect(aapen(db)).toBe('0')
    }, 30_000)

    it('avviser en registrering som venter på at medlemskapet avsluttes', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', avsluttKollega, endreR(KONTO.planlegger1, 'borte'))
      // «… var ikke registrert som medarbeider denne dagen.»
      expect(r.steg).toBe('22023')
      expect(cellerR(db)).toBe('')
    }, 30_000)

    it('holder det samme rett i tabellen, der bare oppsettet låses', async () => {
      const direkte = direkteR()
      const db = nyDatabase()
      expect(await samtidig(db, 'read committed', direkte, avsluttKollega)).toEqual({ steg: '00000', commit: '00000' })
      expect(cellerR(db)).toBe('')
      const db2 = nyDatabase()
      expect((await samtidig(db2, 'read committed', avsluttKollega, direkte)).steg).toBe('23514')
      expect(cellerR(db2)).toBe('')
    }, 60_000)

    it('avviser en endring av innstillingene som venter på at medlemskapet avsluttes', async () => {
      for (const [hva, endring] of [
        ['kvalifikasjonene', (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev)],
        ['vaktandelen', (rev: number) => vaktandel(KONTO.planlegger1, 50, rev)],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', avsluttKollega, endring(revisjon(db)))
        // «… er ikke lenger medarbeider.», ikke en konflikt.
        expect(r.steg, hva).toBe('22023')
        expect(aktiveKvalifikasjoner(db), hva).toBe('')
        expect(psql(db, `select count(*) from personal.vaktandeler where medarbeider_id = '${kollega()}'`), hva).toBe('0')
      }
    }, 60_000)

    it('avslutter kvalifikasjonene som ble satt like før medlemskapet ble avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', kvalifikasjoner(KONTO.planlegger1, ['vakt1'], revisjon(db)), avsluttKollega)
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(aktiveKvalifikasjoner(db)).toBe('')
    }, 30_000)

    it('gir konflikt, ikke tap, når to endrer innstillingene fra den samme revisjonen', async () => {
      for (const [hva, forst, andre, resultat] of [
        [
          'kvalifikasjonene',
          (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev),
          (rev: number) => kvalifikasjoner(KONTO.planlegger2, ['vakt2'], rev),
          (db: string) => aktiveKvalifikasjoner(db),
        ],
        [
          'vaktandelen',
          (rev: number) => vaktandel(KONTO.planlegger1, 50, rev),
          (rev: number) => vaktandel(KONTO.planlegger2, 80, rev),
          (db: string) => psql(db, `select plan -> 'ordinary' -> 0 ->> 'percent' from personal.vaktandeler where medarbeider_id = '${kollega()}'`),
        ],
        [
          'kvalifikasjonene mot vaktandelen',
          (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev),
          (rev: number) => vaktandel(KONTO.planlegger2, 80, rev),
          (db: string) => `${aktiveKvalifikasjoner(db)}|${psql(db, `select count(*) from personal.vaktandeler where medarbeider_id = '${kollega()}'`)}`,
        ],
      ] as const) {
        const db = nyDatabase()
        const rev = revisjon(db)
        const r = await samtidig(db, 'read committed', forst(rev), andre(rev))
        expect(r.steg, hva).toBe('PT409')
        expect(resultat(db), hva).toBe(hva === 'vaktandelen' ? '50' : hva === 'kvalifikasjonene' ? 'vakt1' : 'vakt1|0')
        expect(revisjon(db), hva).toBe(rev + 1)
      }
    }, 90_000)
  })

  // Kontrollene etter en lås ville sett tilstanden fra før ventingen (`personal.krev_ferske_data`).
  describe('i repeatable read', () => {
    /** Det som endrer kalenderen eller oppsettet, med navnet i testen. */
    const endringer = (db: string): [string, string][] => [
      ['lagring av oppsettet', lagre(db)(KONTO.admin)],
      ['utpeking', `${som(KONTO.admin)} select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger1}', true);`],
      ['kvalifikasjon rett i tabellen', `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) select id, 'vakt1', '2099-01-01' from personal.medarbeidere limit 1;`],
      ['endring i kalenderen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])],
      ['fritak', `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Alma Berg']}', '${dato}', true, 1, 1);`],
      ['oppføring rett i tabellen', `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider['Alma Berg']}', '${dato}', 'borte', 1);`],
      ['kvalifikasjonene', `${som(KONTO.planlegger1)} select public.personal_sett_kvalifikasjoner(${R}, '${iR[KONTO.kollega]}', '["vakt1"]', 1);`],
      ['vaktandelen', `${som(KONTO.planlegger1)} select public.personal_lagre_vaktandel(${R}, '${iR[KONTO.kollega]}', '{"ordinary":[{"from":"${dato}","percent":50}],"temporary":[]}', 1);`],
      ['avsluttet medlemskap', `update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R};`],
      ['«Vis som»', visSom(KONTO.admin, 'reader')],
    ]

    it('stopper endringene heller enn å avgjøre dem på gamle data', async () => {
      const db = nyDatabase()
      for (const [hva, sql] of endringer(db)) {
        const okt = new Okt(db)
        try {
          expect(await okt.kjor('begin isolation level repeatable read;')).toBe('00000')
          expect(await okt.kjor(sql), hva).toBe('25001')
        } finally {
          okt.avslutt()
        }
      }
      expect(versjoner(db)).toBe('1')
      expect(celler(db)).toEqual([])
      expect(psql(db, `select count(*) from personal.medarbeiderperioder where medarbeider_id = '${iR[KONTO.kollega]}' and til is null`)).toBe('1')
      expect(simuleringer(db)).toBe('0')
    }, 30_000)
  })

  // Data-API-et kjører hver forespørsel i read committed, og tilgangsendringene krever det (`intern.las_tilgang`).
  describe('når tilgangen fjernes samtidig', () => {
    it('venter med utpekingen av en vaktplanansvarlig, og avviser den når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), `${som(KONTO.admin)} select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger2}', false);`)
      expect(r.steg).toBe('42501')
      expect(psql(db, `select count(*) from personal.vaktplanansvarlige where bruker_id = '${KONTO.planlegger2}' and fagmiljo_id = ${S} and til is null`)).toBe('1')
    }, 30_000)

    it('venter med lagringen av oppsettet, og avviser den når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.planlegger1), lagre(db)(KONTO.planlegger1))
      expect(r.steg).toBe('42501')
      expect(versjoner(db)).toBe('1')
    }, 30_000)

    it('venter med endringen i kalenderen, og skjuler funksjonen når medlemskapet er avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger1), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }]))
      // Uten medlemskap finnes ikke funksjonen for brukeren (K-SKJ-3).
      expect(r.steg).toBe('P0002')
      expect(celler(db)).toEqual([])
    }, 30_000)

    it('venter med fritaket, og avviser det når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const r = await samtidig(
        db,
        'read committed',
        fjernAdmin(KONTO.admin),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`,
      )
      expect(r.steg).toBe('42501')
      expect(celler(db).map((c) => c.fritak)).toEqual([false])
    }, 30_000)
  })

  // «Vis som» endrer rollen alle kommandoene kontrollerer, og tas som de andre tilgangsendringene.
  describe('når «Vis som» endres samtidig', () => {
    it('lar en lagring som er i gang bli ferdig før rollen senkes', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', lagre(db)(KONTO.admin), visSom(KONTO.admin, 'reader'))
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(versjoner(db)).toBe('1,2')
      expect(psql(db, `select rolle from personal.vis_som where bruker_id = '${KONTO.admin}'`)).toBe('reader')
    }, 30_000)

    it('avviser en lagring som venter på at rollen senkes', async () => {
      for (const [hva, endring] of [
        ['oppsettet', (db: string) => lagre(db)(KONTO.admin)],
        ['kalenderen', () => endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])],
      ] as const) {
        const db = nyDatabase()
        const bruker = hva === 'oppsettet' ? KONTO.admin : KONTO.planlegger1
        const r = await samtidig(db, 'read committed', visSom(bruker, 'reader'), endring(db))
        expect(r.steg, hva).toBe('42501')
        expect(versjoner(db), hva).toBe('1')
        expect(celler(db), hva).toEqual([])
      }
    }, 60_000)

    it('venter på at tilgangen fjernes, og kontrollerer valget mot rollen etterpå', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      // Uten administratorrollen er administratoren en kollega, og «Vis som» kan ikke gi mer.
      expect((await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), visSom(KONTO.admin, 'planner'))).steg).toBe('42501')
      // Uten medlemskap finnes ikke funksjonen for brukeren (K-SKJ-3).
      expect((await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger2), visSom(KONTO.planlegger2, 'reader'))).steg).toBe('P0002')
      expect(simuleringer(db)).toBe('0')
    }, 60_000)
  })

  // P4d (#633): grunnlaget for forslaget, vurderingen og belastningen leses med rollen fra det samme øyeblikket.
  describe('når tilgangen endres mens grunnlaget for fordelingen leses (K-DAT-1, K-TIL-2)', () => {
    /** Tjenesterollens lesing for planlegger1, som stopper med 22012 når rollen i svaret ikke er `rolle`. */
    const les = (rolle: string) =>
      `select set_config('role', 'service_role', true);
       select 1 / ((public.personal_fordelingsgrunnlag(${S}, '${KONTO.planlegger1}', '${dato}', '${dato}') ->> 'rolle') = '${rolle}')::int;`

    it('venter på at administratorrollen fjernes, og leses med rollen etterpå', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      expect(await samtidig(db, 'read committed', fjernAdmin(KONTO.planlegger1), les('planner'))).toEqual({ steg: '00000', commit: '00000' })
    }, 30_000)

    it('venter på at kalenderredigeringen eller medlemskapet tas bort, og avviser lesingen', async () => {
      for (const [hva, endring, kode] of [
        ['«Vis som»', visSom(KONTO.planlegger1, 'reader'), '42501'],
        ['medlemskapet', avsluttMedlemskap(KONTO.planlegger1), 'P0002'],
      ] as const) {
        const db = nyDatabase()
        expect((await samtidig(db, 'read committed', endring, les('planner'))).steg, hva).toBe(kode)
      }
    }, 60_000)

    it('en lesing som er i gang, blir ferdig med rollen den begynte med, før rollen endres', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      expect(await samtidig(db, 'read committed', les('localAdmin'), fjernAdmin(KONTO.planlegger1))).toEqual({ steg: '00000', commit: '00000' })
    }, 30_000)
  })

  // A-NY-12 (#631): kollegaen endrer egne statuser med den samme kommandoen, låsen og revisjonen som planleggerne.
  describe('når en kollega og en planlegger endrer kollegaens celle samtidig', () => {
    const kollega = () => iR[KONTO.kollega]!
    const endreR = (bruker: string, status: string | null, revisjon: number | null = null) =>
      `${som(bruker)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    const cellen = (db: string) =>
      psql(
        db,
        `select coalesce(string_agg(status_id || ':' || revisjon, ','), '') from personal.oppforinger where medarbeider_id = '${kollega()}' and dato = '${dato}'`,
      )
    const revisjon = (db: string) => Number(cellen(db).split(':')[1])

    it('gir konflikt, ikke lydløs overskriving, hvem som enn kommer først', async () => {
      for (const [forst, andre, status] of [
        [KONTO.planlegger1, KONTO.kollega, 'borte'],
        [KONTO.kollega, KONTO.planlegger1, 'hjemmekontor'],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', endreR(forst, status), endreR(andre, status === 'borte' ? 'hjemmekontor' : 'borte'))
        expect(r.steg, forst).toBe('PT409')
        expect(cellen(db).split(':')[0], forst).toBe(status)
      }
    }, 60_000)

    it('avviser angringen når planleggeren har endret cellen, også mens endringen pågår', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreR(KONTO.kollega, 'hjemmekontor')} commit;`)
      const egen = revisjon(db)
      // Angre er en ny, validert endring fra revisjonen kollegaen så (A-NY-12).
      const r = await samtidig(db, 'read committed', endreR(KONTO.planlegger1, 'borte', egen), endreR(KONTO.kollega, null, egen))
      expect(r.steg).toBe('PT409')
      expect(cellen(db).split(':')[0]).toBe('borte')
      const planleggerens = cellen(db)
      const okt = new Okt(db)
      try {
        expect(await okt.kjor(`begin; ${endreR(KONTO.kollega, null, egen)}`)).toBe('PT409')
        expect(await okt.kjor('rollback;')).toBe('00000')
      } finally {
        okt.avslutt()
      }
      expect(cellen(db)).toBe(planleggerens)
    }, 30_000)

    it('lar kollegaen angre sin egen endring når ingen andre har rørt cellen', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreR(KONTO.kollega, 'hjemmekontor')} commit;`)
      psql(db, `begin; ${endreR(KONTO.kollega, null, revisjon(db))} commit;`)
      expect(cellen(db)).toBe('')
    }, 30_000)
  })

  // Dørklokken (#631) har én rad per fagmiljø og måned, og en endring over flere
  // måneder ringer dem i stigende rekkefølge, så to endringer ikke kan låse hverandre.
  describe('når to endringer over de samme to månedene ringer dørklokken samtidig', () => {
    /** De to første virkedagene i måneden etter `dato` og i måneden etter den. */
    const dager = (() => {
      const virkedag = (d: string) => weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)
      const forste = (maned: string) => {
        const ut: string[] = []
        for (let d = `${maned}-01`; ut.length < 2; d = addDays(d, 1)) if (virkedag(d)) ut.push(d)
        return ut
      }
      const a = addDays(`${dato.slice(0, 7)}-01`, 40).slice(0, 7)
      const b = addDays(`${a}-01`, 40).slice(0, 7)
      return { a, b, i_a: forste(a), i_b: forste(b) }
    })()
    const endreDager = (bruker: string, navn: string, datoer: string[]) =>
      `${som(bruker)} select public.personal_endre_kalender(${S}, '${JSON.stringify(
        datoer.map((d) => ({ medarbeider: ider[navn], dato: d, revisjon: null, status: 'borte' })),
      )}');`

    it('venter heller enn å gi vranglås, når forespørslene lister månedene i motsatt rekkefølge', async () => {
      const db = nyDatabase()
      psql(db, `insert into public.personal_klokker (fagmiljo_id, maned) values (${S}, '${dager.a}-01'), (${S}, '${dager.b}-01') on conflict do nothing;`)
      const holder = new Okt(db)
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        // En tredje holder den andre måneden, så den første endringen står midt i ringingen.
        expect(await holder.kjor(`begin; select 1 from public.personal_klokker where fagmiljo_id = ${S} and maned = '${dager.b}-01' for update;`)).toBe('00000')
        expect(await en.kjor('begin;')).toBe('00000')
        expect(await to.kjor('begin;')).toBe('00000')
        // Den første lister den senere måneden først, den andre den tidligere.
        const svarEn = en.send(endreDager(KONTO.planlegger1, 'Alma Berg', [dager.i_b[0]!, dager.i_a[0]!]))()
        expect(await en.venterFortsatt(svarEn, 500)).toBe(true)
        const svarTo = to.send(endreDager(KONTO.planlegger2, 'Noor Aasen', [dager.i_a[1]!, dager.i_b[1]!]))()
        expect(await to.venterFortsatt(svarTo, 500)).toBe(true)
        expect(await holder.kjor('commit;')).toBe('00000')
        // Uten fast rekkefølge ville den første nå vente på den tidligere måneden, som den andre holder (40P01).
        expect(await svarEn).toBe('00000')
        expect(await to.venterFortsatt(svarTo, 300)).toBe(true)
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await svarTo).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
      } finally {
        holder.avslutt()
        en.avslutt()
        to.avslutt()
      }
      expect(psql(db, `select count(*) from personal.oppforinger where fagmiljo_id = ${S}`)).toBe('4')
    }, 30_000)
  })

  // Fritaksraden og den vanlige raden for samme måned: to slag, men én låserekkefølge (K-DAT-2, K-DAT-3).
  describe('når den ene endrer bare fritaket og den andre det de andre ser, i samme måned', () => {
    /** Fire virkedager i en måned frem, med Borte for Noor Aasen og begge radene i dørklokken. */
    const dager = (() => {
      const maned = addDays(`${dato.slice(0, 7)}-01`, 40).slice(0, 7)
      const ut: string[] = []
      for (let d = `${maned}-01`; ut.length < 4; d = addDays(d, 1)) if (weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)) ut.push(d)
      return ut as [string, string, string, string]
    })()
    const noor = () => ider['Noor Aasen']
    const celle = (db: string, dag: string) =>
      JSON.parse(
        psql(db, `select json_build_object('revisjon', revisjon, 'fritak_revisjon', fritak_revisjon) from personal.oppforinger where medarbeider_id = '${noor()}' and dato = '${dag}'`),
      ) as { revisjon: number; fritak_revisjon: number }
    const endreCeller = (endringer: Record<string, unknown>[]) =>
      `${som(KONTO.admin)} select public.personal_endre_kalender(${S}, '${JSON.stringify(endringer)}');`
    /** Bare fritaket, som endring i `personal_endre_kalender`. */
    const fritak = (db: string, dag: string) => {
      const c = celle(db, dag)
      return { medarbeider: noor(), dato: dag, revisjon: c.revisjon, status: 'borte', fritak: true, fritak_revisjon: c.fritak_revisjon }
    }
    /** Bare fritaket, med `personal_sett_fritak`. */
    const settFritak = (db: string, dag: string) => {
      const c = celle(db, dag)
      return `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${noor()}', '${dag}', true, ${c.revisjon}, ${c.fritak_revisjon});`
    }
    const merknad = (db: string, dag: string) => {
      const c = celle(db, dag)
      return { medarbeider: noor(), dato: dag, revisjon: c.revisjon, status: 'borte', merknad: 'Rom 2', fritak_revisjon: c.fritak_revisjon }
    }
    const forbered = () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreCeller(dager.map((d) => ({ medarbeider: noor(), dato: d, revisjon: null, status: 'borte' })))} commit;`)
      // Fritaksraden finnes også: et fritak gitt og fjernet igjen før testen.
      for (const pa of [true, false]) {
        const c = celle(db, dager[0])
        psql(db, `begin; ${endreCeller([{ medarbeider: noor(), dato: dager[0], revisjon: c.revisjon, status: 'borte', fritak: pa, fritak_revisjon: c.fritak_revisjon }])} commit;`)
      }
      expect(psql(db, `select string_agg(slag, ',' order by slag) from public.personal_klokker where fagmiljo_id = ${S} and maned = '${dager[0].slice(0, 7)}-01'`)).toBe(
        'fritak,kalender',
      )
      return db
    }
    const slutt = (db: string) =>
      psql(
        db,
        `select string_agg(to_char(dato, 'DD') || ':' || fritak || ':' || coalesce(merknad, '-'), ',' order by dato) from personal.oppforinger where medarbeider_id = '${noor()}'`,
      )
    const ventet = (() => {
      const [d1, d2, d3, d4] = dager.map((d) => d.slice(8))
      return `${d1}:true:-,${d2}:false:Rom 2,${d3}:false:Rom 2,${d4}:true:-`
    })()

    for (const vei of ['endre', 'sett_fritak'] as const) {
      it(`lagrer begge når A har tatt fritaket og venter på den vanlige raden som B holder, og B så endrer et fritak (${vei})`, async () => {
        const db = forbered()
        const [d1, d2, d3, d4] = dager
        const [a, b] = [new Okt(db), new Okt(db)]
        try {
          expect(await a.kjor('begin;')).toBe('00000')
          expect(await b.kjor('begin;')).toBe('00000')
          // B lagrer en merknad dag 3 og holder den vanlige raden for måneden.
          expect(await b.kjor(endreCeller([merknad(db, d3)]))).toBe('00000')
          // A endrer bare fritaket dag 1 og så merknaden dag 2, og venter på den vanlige raden.
          if (vei === 'sett_fritak') expect(await a.kjor(settFritak(db, d1))).toBe('00000')
          const svarA = a.send(endreCeller(vei === 'endre' ? [fritak(db, d1), merknad(db, d2)] : [merknad(db, d2)]))()
          expect(await a.venterFortsatt(svarA, 500)).toBe(true)
          // B endrer bare fritaket dag 4. Med fritaksraden låst underveis ville B nå vente på A, og A på B (40P01).
          expect(await b.kjor(vei === 'endre' ? endreCeller([fritak(db, d4)]) : settFritak(db, d4))).toBe('00000')
          expect(await b.kjor('commit;')).toBe('00000')
          expect(await svarA).toBe('00000')
          expect(await a.kjor('commit;')).toBe('00000')
        } finally {
          a.avslutt()
          b.avslutt()
        }
        expect(slutt(db)).toBe(ventet)
      }, 30_000)
    }

    it('lagrer begge når hver kommando har fritaket og merknaden i motsatt rekkefølge, mens en tredje holder den vanlige raden', async () => {
      const db = forbered()
      const [d1, d2, d3, d4] = dager
      const maned = `${d1.slice(0, 7)}-01`
      const [holder, a, b] = [new Okt(db), new Okt(db), new Okt(db)]
      try {
        expect(await holder.kjor(`begin; select 1 from public.personal_klokker where fagmiljo_id = ${S} and maned = '${maned}' and slag = 'kalender' for update;`)).toBe(
          '00000',
        )
        expect(await a.kjor('begin;')).toBe('00000')
        expect(await b.kjor('begin;')).toBe('00000')
        const svarA = a.send(endreCeller([fritak(db, d1), merknad(db, d2)]))()
        expect(await a.venterFortsatt(svarA, 500)).toBe(true)
        const svarB = b.send(endreCeller([merknad(db, d3), fritak(db, d4)]))()
        expect(await b.venterFortsatt(svarB, 500)).toBe(true)
        expect(await holder.kjor('commit;')).toBe('00000')
        expect(await svarA).toBe('00000')
        expect(await a.kjor('commit;')).toBe('00000')
        expect(await svarB).toBe('00000')
        expect(await b.kjor('commit;')).toBe('00000')
      } finally {
        holder.avslutt()
        a.avslutt()
        b.avslutt()
      }
      expect(slutt(db)).toBe(ventet)
      // Begge radene er ringt, fritaksraden ved slutten av transaksjonene.
      expect(psql(db, `select count(*) from public.personal_klokker where fagmiljo_id = ${S} and maned = '${maned}' and siste_endring > now() - interval '1 minute'`)).toBe('2')
    }, 30_000)
  })

  // P4a (#633): kladden, publiseringen og tilbaketrekkingen (docs/personal-database.md, «Kladden»).
  describe('når kladden publiseres, endres eller trekkes tilbake samtidig', () => {
    const neste = addDays(dato, 1)
    const tredje = addDays(dato, 2)
    type Kladdendring = { navn: string; dag?: string; status: string | null; fagmiljo?: string; medarbeider?: string }
    /** En kopi av databasen uten publisert omfang: vaktene fra i dag hører til kladden. */
    const utenPublisering = () => {
      const db = nyDatabase()
      psql(db, `delete from personal.vaktplaner;`)
      return db
    }
    const tall = (db: string, sql: string) => {
      const ut = psql(db, sql)
      return ut === '' ? null : Number(ut)
    }
    const kladdendring = (db: string, bruker: string, endringer: Kladdendring[], fagmiljo = S) =>
      `${som(bruker)} select public.personal_endre_kladd(${fagmiljo}, '${JSON.stringify(
        endringer.map(({ navn, dag = dato, status, medarbeider = ider[navn]! }) => ({
          medarbeider,
          dato: dag,
          revisjon: tall(db, `select c.revisjon from personal.kladdceller c where c.medarbeider_id = '${medarbeider}' and c.dato = '${dag}'`),
          erstatter_revisjon: tall(db, `select o.revisjon from personal.oppforinger o where o.medarbeider_id = '${medarbeider}' and o.dato = '${dag}'`),
          status,
        })),
      )}');`
    const kladdrevisjon = (db: string, fagmiljo = S) => tall(db, `select revisjon from personal.kladder where fagmiljo_id = ${fagmiljo}`)
    /**
     * Publiserer kladden slik den står, med de udekkede plassene den gir (det
     * brukeren bekrefter): Vakt 2 den første dagen med bare Vakt 1 i kladden, og
     * hver av vaktene én dag med to.
     */
    const publiser = (db: string, bruker: string, fagmiljo = S, udekket = 1) =>
      `${som(bruker)} select public.personal_publiser_kladd(${fagmiljo}, ${kladdrevisjon(db, fagmiljo)}, ${udekket});`
    const forbered = (db: string, bruker: string, endringer: Kladdendring[], fagmiljo = S) => psql(db, `begin; ${kladdendring(db, bruker, endringer, fagmiljo)} commit;`)
    const operativ = (db: string, fagmiljo = S) =>
      psql(
        db,
        `select coalesce(string_agg(coalesce(m.syntetisk_navn, 'R') || ':' || to_char(o.dato, 'DD') || ':' || o.status_id, ',' order by o.dato, m.syntetisk_navn), '')
         from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id where o.fagmiljo_id = ${fagmiljo}`,
      )
    const dd = (d: string) => d.slice(8)

    it('to publiseringer av den samme kladden: den andre venter og får konflikt (A-PUB-03)', async () => {
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const r = await samtidig(db, 'read committed', publiser(db, KONTO.planlegger1), publiser(db, KONTO.planlegger2))
      expect(r.steg).toBe('PT409')
      expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      expect(psql(db, `select count(*) from personal.publiseringer`)).toBe('1')
    }, 30_000)

    it('en endring i kladden og en publisering: den som kommer sist, venter og avvises, i begge rekkefølger', async () => {
      // Endringen først: publiseringen av den forrige kladden venter og avvises.
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const pub = publiser(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', kladdendring(db, KONTO.planlegger2, [{ navn: 'Noor Aasen', status: 'vakt2' }]), pub)
      expect(r.steg).toBe('PT409')
      expect(operativ(db)).toBe('')
      expect(psql(db, `select count(*) from personal.kladdceller`)).toBe('2')
      // Publiseringen først: endringen venter og avvises, for dagen er publisert nå («… er i publisert plan …»).
      const db2 = utenPublisering()
      forbered(db2, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const r2 = await samtidig(db2, 'read committed', publiser(db2, KONTO.planlegger1), kladdendring(db2, KONTO.planlegger2, [{ navn: 'Noor Aasen', status: 'vakt2' }]))
      expect(r2.steg).toBe('22023')
      expect(operativ(db2)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      expect(psql(db2, `select count(*) from personal.kladder`)).toBe('0')
    }, 60_000)

    it('en kollegas egen status og en publisering i den samme cellen: ingenting går tapt eller overskrives lydløst (K-KLA-5)', async () => {
      const kollega = iR[KONTO.kollega]!
      for (const forst of ['kollega', 'publisering'] as const) {
        const db = utenPublisering()
        psql(db, `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ('${kollega}', 'vakt1', '2026-01-01');`)
        forbered(db, KONTO.planlegger1, [{ navn: 'R', medarbeider: kollega, status: 'vakt1' }], R)
        const egen = `${som(KONTO.kollega)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega, dato, revisjon: null, status: 'ferie' }])}');`
        const pub = publiser(db, KONTO.planlegger1, R)
        const r = forst === 'kollega' ? await samtidig(db, 'read committed', egen, pub) : await samtidig(db, 'read committed', pub, egen)
        // Kollegaen først: vakten i kladden er i konflikt, og publiseringen avvises. Publiseringen først: kollegaens celle har en vakt nå.
        expect(r.steg, forst).toBe(forst === 'kollega' ? '22023' : 'PT409')
        expect(operativ(db, R), forst).toBe(`R:${dd(dato)}:${forst === 'kollega' ? 'ferie' : 'vakt1'}`)
      }
    }, 60_000)

    it('en endring av en publisert vakt og en tilbaketrekking: den som kommer sist, avvises, i begge rekkefølger (A-PUB-09)', async () => {
      const lag = () => {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
        psql(db, `begin; ${publiser(db, KONTO.planlegger1)} commit;`)
        return db
      }
      const publisering = (db: string) => psql(db, `select max(id) from personal.publiseringer`)
      const merknad = (db: string) =>
        `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([
          { medarbeider: ider['Alma Berg'], dato, revisjon: tall(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}'`), status: 'vakt1', merknad: 'Byttet' },
        ])}');`
      const trekk = (db: string) => `${som(KONTO.planlegger1)} select public.personal_trekk_tilbake(${S}, ${publisering(db)});`
      const db = lag()
      // «… fordi kalenderen er endret etter publiseringen …»
      expect((await samtidig(db, 'read committed', merknad(db), trekk(db))).steg).toBe('22023')
      expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      const db2 = lag()
      expect((await samtidig(db2, 'read committed', trekk(db2), merknad(db2))).steg).toBe('PT409')
      expect(operativ(db2)).toBe('')
    }, 60_000)

    it('en endring i kalenderen som tar en vakt ut av kladden, og en endring av den samme kladdcellen eller en publisering: den som kommer sist, venter og avvises (P4b)', async () => {
      const alma = ider['Alma Berg']!
      const ferie = (db: string) =>
        `${som(KONTO.planlegger1)} select public.personal_endre_kalender_med_kladd(${S}, '${JSON.stringify([{ medarbeider: alma, dato, revisjon: null, status: 'ferie' }])}', '${JSON.stringify([
          { medarbeider: alma, dato, revisjon: tall(db, `select revisjon from personal.kladdceller where medarbeider_id = '${alma}' and dato = '${dato}'`) },
        ])}', '[]');`
      const kladden = (db: string) =>
        psql(db, `select coalesce(string_agg(c.status_id || ':' || to_char(c.dato, 'DD'), ',' order by c.dato), '') from personal.kladdceller c where c.fagmiljo_id = ${S}`)
      const lag = () => {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [
          { navn: 'Alma Berg', status: 'vakt1' },
          { navn: 'Noor Aasen', dag: neste, status: 'vakt2' },
        ])
        return db
      }
      for (const forst of ['ferie', 'kladd'] as const) {
        const db = lag()
        const a = ferie(db)
        const b = kladdendring(db, KONTO.planlegger2, [{ navn: 'Alma Berg', status: 'vakt2' }])
        const r = forst === 'ferie' ? await samtidig(db, 'read committed', a, b) : await samtidig(db, 'read committed', b, a)
        expect(r.steg, forst).toBe('PT409')
        expect([operativ(db), kladden(db)], forst).toEqual(forst === 'ferie' ? [`Alma Berg:${dd(dato)}:ferie`, `vakt2:${dd(neste)}`] : ['', `vakt2:${dd(dato)},vakt2:${dd(neste)}`])
      }
      for (const forst of ['ferie', 'publisering'] as const) {
        const db = lag()
        const a = ferie(db)
        const b = publiser(db, KONTO.planlegger2, S, 2)
        const r = forst === 'ferie' ? await samtidig(db, 'read committed', a, b) : await samtidig(db, 'read committed', b, a)
        expect(r.steg, forst).toBe('PT409')
        expect(operativ(db), forst).toBe(forst === 'ferie' ? `Alma Berg:${dd(dato)}:ferie` : `Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(neste)}:vakt2`)
      }
    }, 90_000)

    it('en planleggers endring i kalenderen og en publisering samme uke venter på hverandre, uten vranglås, i begge rekkefølger', async () => {
      for (const forst of ['endring', 'publisering'] as const) {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [
          { navn: 'Alma Berg', status: 'vakt1' },
          { navn: 'Noor Aasen', dag: neste, status: 'vakt2' },
        ])
        const pub = publiser(db, KONTO.planlegger1, S, 2)
        const endring = `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([{ medarbeider: ider['Tobias Lunde'], dato: tredje, revisjon: null, status: 'ferie' }])}');`
        const r = forst === 'endring' ? await samtidig(db, 'read committed', endring, pub) : await samtidig(db, 'read committed', pub, endring)
        expect(r, forst).toEqual({ steg: '00000', commit: '00000' })
        expect(operativ(db), forst).toBe(`Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(neste)}:vakt2,Tobias Lunde:${dd(tredje)}:ferie`)
      }
    }, 60_000)

    describe('med et automatisk forslag i kladden (P4c, A-PUB-03, K-DAT-5)', () => {
      const grunnlagFra = addDays(dato, -7)
      const grunnlagTil = addDays(dato, 45)
      /** En dag i en annen måned uten kladdcelle, men i grunnlaget. */
      const senere = addDays(dato, 35)
      const request = { from: dato, to: dato, mode: 'repair', allowPublished: false }
      /** Avtrykket av grunnlaget nå, lest for en vaktplanansvarlig som i endepunktet. */
      const avtrykk = (db: string, fagmiljo = S) =>
        psql(
          db,
          `begin; select set_config('request.jwt.claims', '{"sub":"${KONTO.planlegger1}","role":"authenticated"}', true);
           select personal.avtrykk(personal.forslagsgrunnlag(${fagmiljo}, '${grunnlagFra}', '${grunnlagTil}')); commit;`,
        )
          .split('\n')
          .at(-1)!
      /** Forslaget på kladden med avtrykket av grunnlaget nå, slik `personal_lagre_forslag` lagrer det. */
      const medForslag = (db: string, fagmiljo = S) =>
        psql(
          db,
          `update personal.kladder set forslag = jsonb_build_object('request', '${JSON.stringify(request)}'::jsonb, 'notater', '[]'::jsonb,
             'grunnlagFra', '${grunnlagFra}', 'grunnlagTil', '${grunnlagTil}', 'laget', now()), forslag_avtrykk = '${avtrykk(db, fagmiljo)}'
           where fagmiljo_id = ${fagmiljo};`,
        )
      const foreldet = (db: string, fagmiljo = S) =>
        psql(
          db,
          `begin; select set_config('request.jwt.claims', '{"sub":"${KONTO.planlegger1}","role":"authenticated"}', true);
           select personal.forslag_foreldet(k) from personal.kladder k where k.fagmiljo_id = ${fagmiljo}; commit;`,
        )
          .split('\n')
          .at(-1)
      const ferieSenere = (fagmiljo = S, medarbeider = ider['Tobias Lunde']) =>
        `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${fagmiljo}, '${JSON.stringify([{ medarbeider, dato: senere, revisjon: null, status: 'ferie' }])}');`
      /** Et administrativt fritak (`personal_sett_fritak`) på Borte for Noor Aasen den senere dagen. */
      const fritakSenere = (db: string) => {
        const c = JSON.parse(psql(db, `select json_build_object('r', revisjon, 'f', fritak_revisjon) from personal.oppforinger where medarbeider_id = '${ider['Noor Aasen']}' and dato = '${senere}'`)) as {
          r: number
          f: number
        }
        return `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${senere}', true, ${c.r}, ${c.f});`
      }
      const lag = () => {
        const db = utenPublisering()
        psql(db, `begin; ${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([{ medarbeider: ider['Noor Aasen'], dato: senere, revisjon: null, status: 'borte' }])}'); commit;`)
        forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
        medForslag(db)
        expect(foreldet(db)).toBe('f')
        return db
      }

      it('en endring i grunnlaget en annen dag uten kladdcelle, også bare et fritak, og en publisering: publiseringen venter og avviser det endrede grunnlaget', async () => {
        for (const endring of ['status', 'fritak'] as const) {
          const db = lag()
          const r = await samtidig(db, 'read committed', endring === 'status' ? ferieSenere() : fritakSenere(db), publiser(db, KONTO.planlegger1))
          expect(r.steg, endring).toBe('22023')
          expect(foreldet(db), endring).toBe('t')
          expect(psql(db, `select count(*) from personal.publiseringer`), endring).toBe('0')
        }
        // Publiseringen først: endringen venter og lagres etterpå.
        const db = lag()
        expect(await samtidig(db, 'read committed', publiser(db, KONTO.planlegger1), ferieSenere())).toEqual({ steg: '00000', commit: '00000' })
        expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(senere)}:borte,Tobias Lunde:${dd(senere)}:ferie`)
      }, 90_000)

      it('en publisering som selv utvider publisert omfang, gjør ikke sitt eget forslag foreldet', () => {
        const db = lag()
        expect(psql(db, `begin; ${publiser(db, KONTO.planlegger1)} commit;`)).toMatch(/"kladd": ?null/)
        expect(psql(db, `select publisert_til from personal.vaktplaner where fagmiljo_id = ${S}`)).toBe(dato)
      }, 30_000)

      it('en ny stilling for en medarbeider og en publisering i fagmiljøet: publiseringen venter og avviser det endrede grunnlaget (#602)', async () => {
        const kollega = iR[KONTO.kollega]!
        const db = utenPublisering()
        psql(db, `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ('${kollega}', 'vakt1', '2026-01-01');`)
        forbered(db, KONTO.planlegger1, [{ navn: 'R', medarbeider: kollega, status: 'vakt1' }], R)
        medForslag(db, R)
        const stilling = `${som(KONTO.admin)} select public.sett_stilling('${KONTO.kollega}', (select s.id from public.stillinger s where s.id is distinct from (select p.stilling_id from public.profiles p where p.id = '${KONTO.kollega}') order by s.navn limit 1));`
        const r = await samtidig(db, 'read committed', stilling, publiser(db, KONTO.planlegger1, R))
        expect(r.steg).toBe('22023')
        expect(foreldet(db, R)).toBe('t')
      }, 30_000)

      it('lagringen av et forslag og en endring i grunnlaget: den som kommer sist, venter, og et endret grunnlag avviser lagringen', async () => {
        const forslag = { request, notater: [], grunnlagFra, grunnlagTil }
        const lagre = (db: string) =>
          `select set_config('role', 'service_role', true); select public.personal_lagre_forslag(${S}, '${KONTO.planlegger1}', null, '[]', '${JSON.stringify(forslag)}', '${avtrykk(db)}');`
        const db = utenPublisering()
        expect((await samtidig(db, 'read committed', ferieSenere(), lagre(db))).steg).toBe('PT409')
        expect(psql(db, `select count(*) from personal.kladder`)).toBe('0')
        const db2 = utenPublisering()
        expect(await samtidig(db2, 'read committed', lagre(db2), ferieSenere())).toEqual({ steg: '00000', commit: '00000' })
        // Forslaget uten endringer står i kladden, og er foreldet etter endringen.
        expect(foreldet(db2)).toBe('t')
      }, 60_000)

      it('holder bare sitt eget fagmiljø: en endring i et annet fagmiljø venter ikke på publiseringen', async () => {
        const db = lag()
        const [a, b] = [new Okt(db), new Okt(db)]
        try {
          expect(await a.kjor('begin;')).toBe('00000')
          expect(await a.kjor(publiser(db, KONTO.planlegger1))).toBe('00000')
          expect(await b.kjor('begin;')).toBe('00000')
          const svar = b.send(ferieSenere(R, iR[KONTO.planlegger2]))()
          expect(await b.venterFortsatt(svar, 500)).toBe(false)
          expect(await svar).toBe('00000')
          expect(await b.kjor('commit;')).toBe('00000')
          expect(await a.kjor('commit;')).toBe('00000')
        } finally {
          a.avslutt()
          b.avslutt()
        }
      }, 30_000)
    })

    it('stopper kladden og publiseringen i repeatable read heller enn å avgjøre dem på gamle data', async () => {
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const okt = new Okt(db)
      try {
        for (const sql of [kladdendring(db, KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'vakt2' }]), publiser(db, KONTO.planlegger1)]) {
          expect(await okt.kjor('begin isolation level repeatable read;')).toBe('00000')
          expect(await okt.kjor(sql)).toBe('25001')
          expect(await okt.kjor('rollback;')).toBe('00000')
        }
      } finally {
        okt.avslutt()
      }
    }, 30_000)
  })

  // P4e (#643): reglene lagres bare mot det virkningen ble regnet ut fra. Lagringen tar
  // oppsettlåsen eksklusivt før stempelet leses; det som endrer kalenderen eller
  // medarbeiderne, tar den delt (eller tilgangslåsen), og er da enten med i stempelet
  // eller venter til lagringen er ferdig og kontrolleres mot de nye reglene.
  describe('når reglene lagres mens kalenderen eller medarbeiderne endres (P4e)', () => {
    const stempel = (db: string, f = S) => psql(db, `select personal.virkningsstempel(${f})`)
    const versjonerI = (db: string, f: string) => psql(db, `select string_agg(versjon::text, ',' order by versjon) from personal.oppsett where fagmiljo_id = ${f}`)
    /** `personal_lagre_regler` som den lokale administratoren, med stempelet virkningen ble regnet ut fra. */
    const lagreRegler = (db: string, f: string, st: string, endre: (regler: { statuses: { id: string }[] }) => void = () => undefined) => {
      const regler = JSON.parse(psql(db, `select regler from personal.oppsett where fagmiljo_id = ${f} and versjon = 1`))
      endre(regler)
      return `${som(KONTO.admin)} select public.personal_lagre_regler(${f}, '${JSON.stringify({ enhet: ENHET, regler })}', 1, '${st}');`
    }
    const utenHjemmekontor = (r: { statuses: { id: string }[] }) => {
      r.statuses = r.statuses.filter((x) => x.id !== 'hjemmekontor')
    }

    it('avviser lagringen (PT412) når en endring i kalenderen var i gang, og lagrer ingenting', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }]), lagreRegler(db, S, stempel(db)))
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, S)).toBe('1')
      expect(celler(db).map((c) => c.status)).toEqual(['vakt1'])
    }, 30_000)

    it('lar en endring i kalenderen vente på lagringen og kontrolleres mot de nye reglene', async () => {
      for (const [hva, status, resultat] of [
        ['en status de nye reglene fjerner', 'hjemmekontor', '22023'],
        ['en status de nye reglene beholder', 'vakt1', '00000'],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', lagreRegler(db, S, stempel(db), utenHjemmekontor), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status }]))
        expect(r.steg, hva).toBe(resultat)
        expect(versjonerI(db, S), hva).toBe('1,2')
        const lagret = psql(db, `select coalesce(string_agg(status_id || ':' || regelversjon, ','), '') from personal.oppforinger where fagmiljo_id = ${S} and dato = '${dato}'`)
        expect(lagret, hva).toBe(resultat === '00000' ? 'vakt1:2' : '')
      }
    }, 60_000)

    it('avviser lagringen når kvalifikasjonene ble endret mens den ventet', async () => {
      const db = nyDatabase()
      const alma = ider['Alma Berg']!
      const rev = psql(db, `select revisjon from personal.medarbeidere where id = '${alma}'`)
      const st = stempel(db)
      const r = await samtidig(
        db,
        'read committed',
        `${som(KONTO.planlegger1)} select public.personal_sett_kvalifikasjoner(${S}, '${alma}', '["vakt1"]', ${rev});`,
        lagreRegler(db, S, st),
      )
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, S)).toBe('1')
    }, 30_000)

    it('avviser lagringen når et medlemskap ble avsluttet mens den ventet, der medlemmene er medarbeiderne', async () => {
      const db = nyDatabase()
      const st = stempel(db, R)
      const r = await samtidig(
        db,
        'read committed',
        `select intern.las_tilgang(null, 'Syntetisk test: medlemskap avsluttet');
         update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R} and status <> 'deaktivert';`,
        lagreRegler(db, R, st),
      )
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, R)).toBe('1')
    }, 30_000)

    it('lagrer når ingenting er endret, og stempelet er da et annet etterpå', async () => {
      const db = nyDatabase()
      const st = stempel(db)
      expect(psql(db, `begin; ${lagreRegler(db, S, st)} commit;`)).toContain('"version": 2')
      expect(versjonerI(db, S)).toBe('1,2')
      expect(stempel(db)).not.toBe(st)
    }, 30_000)
  })

  // K-DAT-6 (personal.md §8.7 «Ytelse»): et fagmiljø med 30 medarbeidere og statuser hele arbeidsåret.
  describe('når påminnelsene lagres mens kollegaens vakt endres (P6, K-VAR-1), i et fagmiljø der medlemmene er medarbeiderne', () => {
    const kollega = () => iR[KONTO.kollega]!
    type Valg = { status: string; dager: number; kl: string }[]
    const DAGEN_FOER: Valg = [{ status: 'referent', dager: 1, kl: '15:00' }]
    const versjonen = (db: string) => psql(db, `select personal.paaminnelsesversjon(${R}, '${KONTO.kollega}')`)
    /** Kollegaens lagring av valgene, fra versjonen som er lagret nå (som appen). */
    const lagreValg = (db: string, valg: Valg) =>
      `${som(KONTO.kollega)} select public.personal_lagre_paaminnelser(${R}, '${JSON.stringify(valg)}', '${versjonen(db)}');`
    /** Planleggerens publiserte endring av kollegaens dag. */
    const vakt = (status: string | null, revisjon: number | null = null) =>
      `${som(KONTO.planlegger1)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    /** De planlagte påminnelsene til kollegaen, med klokkeslettet i Oslo. */
    const planlagt = (db: string) =>
      psql(
        db,
        `select coalesce(string_agg(to_char(kl at time zone 'Europe/Oslo', 'YYYY-MM-DD HH24:MI'), ',' order by kl), '')
         from intern.enhetsvarsler where formal = 'kalender' and bruker_id = '${KONTO.kollega}' and ferdig_kl is null`,
      )
    const dagenFoer = (kl: string) => `${addDays(dato, -1)} ${kl}`

    /**
     * Lagringen og vakten i hver sin transaksjon, i rekkefølgen `forst`. Den
     * som lagrer valgene, holder låsen for kollegaens påminnelser til den er
     * ferdig, så vaktens commit venter på den (uten vranglås), og avgjør
     * deretter med det som er lagret.
     */
    async function samtidigLagring(db: string, forst: 'lagringen' | 'vakten', valg: Valg, status: string | null, revisjon: number | null = null) {
      const lagring = new Okt(db)
      const endring = new Okt(db)
      const lagre = lagreValg(db, valg)
      try {
        expect(await lagring.kjor('begin;')).toBe('00000')
        expect(await endring.kjor('begin;')).toBe('00000')
        for (const steg of forst === 'lagringen' ? [() => lagring.kjor(lagre), () => endring.kjor(vakt(status, revisjon))] : [() => endring.kjor(vakt(status, revisjon)), () => lagring.kjor(lagre)])
          expect(await steg()).toBe('00000')
        const commit = endring.send('commit;')()
        expect(await endring.venterFortsatt(commit, 500)).toBe(true)
        expect(await lagring.kjor('commit;')).toBe('00000')
        expect(await commit).toBe('00000')
      } finally {
        lagring.avslutt()
        endring.avslutt()
      }
    }

    for (const forst of ['lagringen', 'vakten'] as const) {
      it(`planlegger én påminnelse når den første lagres mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        await samtidigLagring(db, forst, DAGEN_FOER, 'referent')
        expect(planlagt(db)).toBe(dagenFoer('15:00'))
      }, 30_000)

      it(`planlegger ingen når den siste fjernes mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} commit;`)
        await samtidigLagring(db, forst, [], 'referent')
        expect(planlagt(db)).toBe('')
      }, 30_000)

      it(`planlegger den nye når den endres mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} commit;`)
        await samtidigLagring(db, forst, [{ status: 'referent', dager: 1, kl: '08:00' }], 'referent')
        expect(planlagt(db)).toBe(dagenFoer('08:00'))
      }, 30_000)
    }

    it('planlegger én når vakten er publisert før den første påminnelsen lagres', async () => {
      const db = nyDatabase()
      const lagring = new Okt(db)
      const endring = new Okt(db)
      try {
        // Lagringens transaksjon er åpnet før vakten publiseres, men lagrer etterpå.
        expect(await lagring.kjor('begin;')).toBe('00000')
        expect(await endring.kjor(`begin; ${vakt('referent')} commit;`)).toBe('00000')
        expect(await lagring.kjor(lagreValg(db, DAGEN_FOER))).toBe('00000')
        expect(await lagring.kjor('commit;')).toBe('00000')
      } finally {
        lagring.avslutt()
        endring.avslutt()
      }
      expect(planlagt(db)).toBe(dagenFoer('15:00'))
    }, 30_000)

    it('avlyser påminnelsen når vakten fjernes mens valget lagres på nytt', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} ${vakt('referent')} commit;`)
      expect(planlagt(db)).toBe(dagenFoer('15:00'))
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${kollega()}' and dato = '${dato}'`))
      await samtidigLagring(db, 'lagringen', DAGEN_FOER, null, revisjon)
      expect(planlagt(db)).toBe('')
    }, 30_000)
  })

  // Felles aktiviteter (#701, docs/personal-aktiviteter.md §9.5): en kommando låser hele roten til serien den gjelder
  // (`personal.las_aktivitet`), så to endringer av den samme serien fra den samme revisjonen gir konflikt, og en
  // endring som venter på en tilgangsendring eller på at aktivitetene slås av, kontrolleres etter den.
  describe('når to endrer den samme aktiviteten, eller tilgangen endres, samtidig (#701)', () => {
    /** En ny database med aktivitetene på i Sandkasse og en ukentlig aktivitet planlegger 1 eier, fire tirsdager fra `dato`. */
    function aktivitetsdatabase(): { db: string; serie: string } {
      const db = nyDatabase()
      psql(
        db,
        `begin;
         select set_config('ousfar.tilgangsgrunn', 'Aktivitetene på i testmiljøet for samtidighetstesten', true);
         insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-aktiviteter', ${S}, 'på')
           on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand;
         commit;
         begin; ${som(KONTO.planlegger1)} select public.personal_opprett_aktivitet(${S}, '${JSON.stringify(aktiviteten('Fagmøte'))}'); commit;`,
      )
      return { db, serie: psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S}`) }
    }
    const aktiviteten = (tittel: string, start = dato) => ({
      kategori: 'mote',
      tittel,
      beskrivelse: null,
      start,
      dager: 1,
      fra: 9 * 60,
      til: 10 * 60,
      regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall: 4 } },
      malgruppe: { type: 'alle' },
    })
    const endreAktivitet = (bruker: string, serie: string, omfang: string, fra: string | null, tittel: string, revisjon: number | string = 1) =>
      `${som(bruker)} select public.personal_endre_aktivitet(${S}, '${serie}', ${revisjon}, '${omfang}', ${fra ? `'${fra}'` : 'null'}, '${JSON.stringify(aktiviteten(tittel, fra ?? dato))}');`
    const overforAktivitet = (bruker: string, serie: string, fra: string) =>
      `${som(bruker)} select public.personal_overfor_aktivitet(${S}, '${serie}', 1, '${fra}', '${KONTO.planlegger2}');`
    /** Segmentene: tittel, eier og revisjon, i rekkefølge. */
    const segmenter = (db: string) =>
      JSON.parse(
        psql(
          db,
          `select coalesce(json_agg(json_build_object('tittel', tittel, 'eier', eier, 'gyldig_fra', gyldig_fra) order by coalesce(gyldig_fra, start)), '[]')
           from personal.aktivitetsserier where fagmiljo_id = ${S}`,
        ),
      ) as { tittel: string; eier: string | null; gyldig_fra: string | null }[]
    /** Forekomstene de fire ukene, med unntakene (`personal.aktivitetsforekomster`). */
    const forekomster = (db: string) =>
      psql(db, `select string_agg(dato || ' ' || tittel, ',' order by dato) from personal.aktivitetsforekomster(${S}, '${dato}', '${addDays(dato, 27)}')`)
    const uker = [0, 7, 14, 21].map((d) => addDays(dato, d))

    it('gir konflikt, ikke tap, når eieren og den lokale administratoren endrer hele serien fra den samme revisjonen', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(db, 'read committed', endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens'), endreAktivitet(KONTO.admin, serie, 'hele', null, 'Administratorens'))
      expect(r.steg).toBe('PT409')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Eierens'])
      expect(forekomster(db)).toBe(uker.map((d) => `${d} Eierens`).join(','))
    }, 30_000)

    it('gir konflikt, uten dubletter, når eieren deler serien og den lokale administratoren endrer bare én forekomst', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(
        db,
        'read committed',
        endreAktivitet(KONTO.planlegger1, serie, 'fremtidige', uker[2]!, 'Fra uke tre'),
        endreAktivitet(KONTO.admin, serie, 'bare_denne', uker[3]!, 'Bare uke fire'),
      )
      expect(r.steg).toBe('PT409')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte', 'Fra uke tre'])
      expect(psql(db, `select count(*) from personal.aktivitetsunntak`)).toBe('0')
      expect(forekomster(db)).toBe([`${uker[0]} Fagmøte`, `${uker[1]} Fagmøte`, `${uker[2]} Fra uke tre`, `${uker[3]} Fra uke tre`].join(','))
    }, 30_000)

    it('gir konflikt når eieren endrer serien mens den lokale administratoren overfører den, i begge rekkefølger', async () => {
      for (const forst of ['overføringen', 'endringen'] as const) {
        const { db, serie } = aktivitetsdatabase()
        const overforing = overforAktivitet(KONTO.admin, serie, uker[1]!)
        const endring = endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens')
        const r = await samtidig(db, 'read committed', forst === 'overføringen' ? overforing : endring, forst === 'overføringen' ? endring : overforing)
        expect(r.steg, forst).toBe('PT409')
        if (forst === 'overføringen') {
          expect(segmenter(db).map((x) => [x.tittel, x.eier]), forst).toEqual([
            ['Fagmøte', KONTO.planlegger1],
            ['Fagmøte', KONTO.planlegger2],
          ])
        } else {
          expect(segmenter(db).map((x) => [x.tittel, x.eier]), forst).toEqual([['Eierens', KONTO.planlegger1]])
        }
        expect(psql(db, `select count(*) from personal.aktivitetslogg`), forst).toBe('2')
      }
    }, 60_000)

    it('gir konflikt når to eiere endrer hver sin del av den samme serien fra den samme revisjonen (roten er låst)', async () => {
      const { db, serie } = aktivitetsdatabase()
      psql(db, `begin; ${overforAktivitet(KONTO.admin, serie, uker[2]!)} commit;`)
      const revisjon = psql(db, `select r.revisjon from personal.aktivitetsrotter r join personal.aktivitetsserier s on s.rot = r.rot where s.id = '${serie}'`)
      const andre = psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S} and gyldig_fra is not null`)
      const r = await samtidig(
        db,
        'read committed',
        endreAktivitet(KONTO.planlegger1, serie, 'bare_denne', uker[0]!, 'Første', revisjon),
        endreAktivitet(KONTO.planlegger2, andre, 'bare_denne', uker[3]!, 'Fjerde', revisjon),
      )
      expect(r.steg).toBe('PT409')
      expect(psql(db, `select count(*) from personal.aktivitetsunntak`)).toBe('1')
      expect(forekomster(db)).toBe([`${uker[0]} Første`, `${uker[1]} Fagmøte`, `${uker[2]} Fagmøte`, `${uker[3]} Fagmøte`].join(','))
    }, 30_000)

    it('gir konflikt når eieren angrer mens den lokale administratoren endrer den samme serien, i begge rekkefølger', async () => {
      for (const forst of ['angringen', 'endringen'] as const) {
        const { db, serie } = aktivitetsdatabase()
        psql(db, `begin; ${endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens')} commit;`)
        const logg = psql(db, `select max(id) from personal.aktivitetslogg`)
        const angring = `${som(KONTO.planlegger1)} select public.personal_angre_aktivitet(${S}, ${logg});`
        const endring = endreAktivitet(KONTO.admin, serie, 'hele', null, 'Administratorens', 2)
        const r = await samtidig(db, 'read committed', forst === 'angringen' ? angring : endring, forst === 'angringen' ? endring : angring)
        expect(r.steg, forst).toBe('PT409')
        expect(segmenter(db).map((x) => x.tittel), forst).toEqual([forst === 'angringen' ? 'Fagmøte' : 'Administratorens'])
        expect(psql(db, `select count(*) from personal.aktivitetslogg`), forst).toBe('3')
        expect(psql(db, `select revisjon from personal.aktivitetsrotter`), forst).toBe('3')
      }
    }, 60_000)

    it('venter med eierens endring, og skjuler funksjonen når medlemskapet er avsluttet', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger1), endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Etter avsluttet medlemskap'))
      expect(r.steg).toBe('P0002')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)

    it('venter med overføringen, og avviser den når administratorrollen er fjernet', async () => {
      const { db, serie } = aktivitetsdatabase()
      giAdmin(db, KONTO.planlegger2)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), overforAktivitet(KONTO.admin, serie, uker[1]!))
      expect(r.steg).toBe('42501')
      expect(segmenter(db).map((x) => x.eier)).toEqual([KONTO.planlegger1])
    }, 30_000)

    it('venter med en ny aktivitet, og skjuler funksjonen når aktivitetene slås av', async () => {
      const { db } = aktivitetsdatabase()
      const r = await samtidig(
        db,
        'read committed',
        `select intern.las_tilgang(null, 'Syntetisk test: aktivitetene slått av');
         update public.funksjonsbrytere set tilstand = 'av' where funksjon = 'personal-aktiviteter' and fagmiljo_id = ${S};`,
        `${som(KONTO.planlegger2)} select public.personal_opprett_aktivitet(${S}, '${JSON.stringify(aktiviteten('For sent'))}');`,
      )
      expect(r.steg).toBe('P0002')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)

    it('stopper endringen i repeatable read (25001)', async () => {
      const { db, serie } = aktivitetsdatabase()
      const en = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level repeatable read;')).toBe('00000')
        expect(await en.kjor(endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Uten lås'))).toBe('25001')
        await en.kjor('rollback;')
      } finally {
        en.avslutt()
      }
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)
  })

  describe('når en gjentakende status endres samtidig med serien eller cellene (#701, A2)', () => {
    /** Tre tirsdager fra `dato`, som én del. */
    const deler = (status: string, antall = 3) =>
      JSON.stringify([{ fra: dato, anker: dato, status, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall } } }])
    const lagreSerie = (bruker: string, status = 'hjemmekontor', navn = 'Alma Berg', antall = 3) =>
      `${som(bruker)} select public.personal_lagre_statusserie(${S}, '${ider[navn]}', '${deler(status, antall)}', null, null);`
    const endreSerie = (bruker: string, serie: { id: string; revisjon: string }, status: string) =>
      `${som(bruker)} select public.personal_endre_statusserie(${S}, '${serie.id}', ${serie.revisjon}, '${deler(status)}', null, null, null);`
    const serien = (db: string, navn = 'Alma Berg') => {
      const [id, revisjon] = psql(db, `select id || ',' || personal.serierevisjon(id) from personal.statusserier where medarbeider_id = '${ider[navn]}'`).split(',')
      return { id: id!, revisjon: revisjon! }
    }
    const revisjonPaa = (db: string, d: string) =>
      Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${d}'`))
    /** Koden en kommando gir i en egen transaksjon som rulles tilbake. */
    async function prov(db: string, sql: string) {
      const okt = new Okt(db)
      try {
        expect(await okt.kjor('begin;')).toBe('00000')
        const kode = await okt.kjor(sql)
        await okt.kjor('rollback;')
        return kode
      } finally {
        okt.avslutt()
      }
    }

    it('revisjonen fanger to endringer på hver sin dag, også når den siste lagres først og serien leses imellom', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      // Seks tirsdager, så to av dem er i hver sin måned (dørklokken låser én rad per måned).
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1, 'hjemmekontor', 'Alma Berg', 6)} commit;`)
      // En tirsdag i en annen måned er endret for seg og gitt seriens innhold igjen: den kan knyttes til serien igjen.
      const d2 = [7, 14, 21, 28, 35].map((n) => addDays(dato, n)).find((d) => d.slice(0, 7) !== dato.slice(0, 7))!
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', dato: d2, revisjon: revisjonPaa(db, d2), status: 'ferie' }])} commit;`)
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', dato: d2, revisjon: revisjonPaa(db, d2), status: 'hjemmekontor' }])} commit;`)
      const s = serien(db)
      const en = new Okt(db)
      const to = new Okt(db)
      let lest: { id: string; revisjon: string }
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Den første endrer den første tirsdagen i kalenderen («Bare denne dagen»), uten å låse serien …
        expect(await en.kjor(endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon: revisjonPaa(db, dato), status: 'ferie' }]))).toBe('00000')
        // … den andre knytter den andre tirsdagen til serien igjen og lagres først.
        expect(
          await to.kjor(`${som(KONTO.planlegger2)} select public.personal_gjenopprett_serieforekomst(${S}, '${s.id}', '${d2}', ${revisjonPaa(db, d2)});`),
        ).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
        // Klienten leser serien etter den andre og før den første.
        lest = serien(db)
        expect(await en.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(serien(db).revisjon).not.toBe(lest.revisjon)
      expect(await prov(db, endreSerie(KONTO.planlegger1, lest, 'forskning'))).toBe('PT409')
      expect(await prov(db, endreSerie(KONTO.planlegger1, serien(db), 'forskning'))).toBe('00000')
    }, 30_000)

    it('ingen vranglås: utvidelsen før et forslag venter på en annen serie som endres i de samme dagene, uten å holde dagene', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} ${lagreSerie(KONTO.planlegger1, 'hjemmekontor', 'Noor Aasen')} commit;`)
      // Begge seriene har dagene sine igjen å skrive (som før timejobben).
      psql(db, `update personal.statusserier set materialisert_til = '${addDays(dato, -1)}';`)
      const b = serien(db, 'Noor Aasen')
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Endringen av den andre serien har låst serieraden (kommandoens første lås) …
        expect(await to.kjor(`select 1 from personal.statusserier where id = '${b.id}' for no key update;`)).toBe('00000')
        // … utvidelsen før forslaget venter på den, uten å ha låst noen dag …
        const dekning = en.send(`${som(KONTO.planlegger1)} select public.personal_seriedekning(${S});`)()
        expect(await en.venterFortsatt(dekning, 500)).toBe(true)
        // … så endringen får dagene og blir ferdig, og utvidelsen etter den.
        expect(await to.kjor(endreSerie(KONTO.planlegger2, b, 'forskning'))).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
        expect(await dekning).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(psql(db, `select string_agg(o.status_id, ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${ider['Noor Aasen']}' and o.serie is not null`)).toBe(
        'forskning,forskning,forskning',
      )
    }, 30_000)
    const statuser = (db: string) =>
      psql(db, `select string_agg(o.status_id || ':' || (o.serie is not null), ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${ider['Alma Berg']}' and o.dato >= '${dato}'`)

    it('gir konflikt når to endrer serien fra den samme revisjonen, og den første står helt', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const r = await samtidig(db, 'read committed', endreSerie(KONTO.planlegger1, s, 'forskning'), endreSerie(KONTO.planlegger2, s, 'borte'))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('forskning:true,forskning:true,forskning:true')
      expect(psql(db, `select count(*) from personal.statusseriehistorikk`)).toBe('2')
    }, 30_000)

    it('en celle endret i en forekomst gir serien ny revisjon: en serieendring fra revisjonen før avvises', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]), endreSerie(KONTO.planlegger2, s, 'borte'))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('ferie:false,hjemmekontor:true,hjemmekontor:true')
      expect(psql(db, `select dato || ':' || art from personal.statusserieunntak`)).toBe(`${dato}:endret`)
    }, 30_000)

    it('ingen vranglås: en celleendring som har låst dagen, blir ferdig mens serieendringen venter, og serieendringen avvises', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Den første har låst dagen (som kalenderkommandoen gjør først) …
        expect(await en.kjor(`select personal.las_oppsett(${S}); select personal.las_dag(${S}, '${dato}');`)).toBe('00000')
        // … den andre låser serien og venter på dagen …
        const svar = to.send(endreSerie(KONTO.planlegger2, s, 'borte'))()
        expect(await to.venterFortsatt(svar, 500)).toBe(true)
        // … og den første endrer forekomsten: unntaket og den nye revisjonen uten å vente på serien.
        expect(await en.kjor(endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]))).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await svar).toBe('PT409')
        expect(await to.kjor('rollback;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(statuser(db)).toBe('ferie:false,hjemmekontor:true,hjemmekontor:true')
      expect(psql(db, `select string_agg(hendelse, ',' order by revisjon) from personal.statusseriehistorikk`)).toBe('endring,unntak')
    }, 30_000)

    it('ingen vranglås: en celleendring venter på en serieendring i den samme dagen, og avvises når forekomsten er byttet', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const r = await samtidig(db, 'read committed', endreSerie(KONTO.planlegger2, s, 'borte'), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('borte:true,borte:true,borte:true')
    }, 30_000)

    it('en ny serie venter på en celle som lagres i den samme dagen, og ser den som opptatt', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'ferie' }]), lagreSerie(KONTO.planlegger2))
      expect(r.steg).toBe('22023')
      expect(statuser(db)).toBe('ferie:false')
      expect(psql(db, `select count(*) from personal.statusserier`)).toBe('0')
    }, 30_000)
  })

  describe('når en periodeendring lagres samtidig med en annen endring (#862)', () => {
    const uka = () => [0, 1, 2, 3].map((n) => addDays(dato, n - 1)) as [string, string, string, string]
    /** En periodeendring (`personal_endre_perioder`) med cellene og seriene for `navn`, og valgene. */
    const periode = (bruker: string, navn: string, status: string, ekstra: Record<string, unknown>, valg: Record<string, string> | null = null) =>
      `${som(bruker)} select public.personal_endre_perioder(${S}, '${JSON.stringify({ medarbeider: ider[navn], status, ...ekstra })}', ${valg ? `'${JSON.stringify(valg)}'` : 'null'});`
    const vakt = (navn: string, d: string, revisjon: number | null, status: string | null) => ({ medarbeider: ider[navn], dato: d, revisjon, status, tid: null, merknad: null })
    const revisjon = (db: string, navn: string, d: string) =>
      Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider[navn]}' and dato = '${d}'`))
    const statuser = (db: string, fra: string, til: string) =>
      psql(
        db,
        `select string_agg(o.dato || ' ' || m.syntetisk_navn || ' ' || o.status_id, ', ' order by o.dato, m.syntetisk_navn)
         from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id where o.fagmiljo_id = ${S} and o.dato between '${fra}' and '${til}'`,
      )

    it('gir den samme vakten til bare én når to tar den over samtidig, uten vranglås', async () => {
      const db = nyDatabase()
      const [man, tir] = uka()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Maja Holte', dato: tir, status: 'vakt1' }])} commit;`)
      const r = revisjon(db, 'Maja Holte', tir)
      const ta = (bruker: string, navn: string) =>
        periode(
          bruker,
          navn,
          'vakt1',
          { celler: [vakt('Maja Holte', tir, r, null), vakt(navn, man, null, 'vakt1'), vakt(navn, tir, null, 'vakt1')], overtakelser: [{ medarbeider: ider['Maja Holte'], dato: tir }] },
          { overtakelse: 'bekreft' },
        )
      const svar = await samtidig(db, 'read committed', ta(KONTO.planlegger1, 'Alma Berg'), ta(KONTO.planlegger2, 'Tobias Lunde'))
      // Den andre venter på datoene og avvises: Majas vakt har en ny revisjon (tom).
      expect(svar.steg).toBe('PT409')
      expect(statuser(db, man, tir)).toBe(`${man} Alma Berg vakt1, ${tir} Alma Berg vakt1`)
    }, 30_000)

    it('venter på en vanlig endring samme uke og omvendt, uten vranglås, når perioden er en serie', async () => {
      for (const forst of ['periode', 'vanlig'] as const) {
        const db = nyDatabase()
        medGjentakelser(db)
        const [man, , ons, tor] = uka()
        const ferie = periode(KONTO.planlegger1, 'Alma Berg', 'ferie', {
          serier: [{ art: 'ny', deler: [{ fra: man, anker: man, til: tor, status: 'ferie', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } } }], utelat: [] }],
        })
        const vanlig = endre(KONTO.planlegger2, [
          { navn: 'Tobias Lunde', dato: tor, status: 'hjemmekontor' },
          { navn: 'Tobias Lunde', dato: ons, status: 'hjemmekontor' },
        ])
        const svar = forst === 'periode' ? await samtidig(db, 'read committed', ferie, vanlig) : await samtidig(db, 'read committed', vanlig, ferie)
        expect(svar.steg, forst).toBe('00000')
        expect(svar.commit, forst).toBe('00000')
        expect(statuser(db, man, tor).split(', ').filter((x) => x.includes('Alma Berg'))).toEqual([man, addDays(man, 1), ons, tor].map((d) => `${d} Alma Berg ferie`))
      }
    }, 60_000)
  })

  describe('med 30 medarbeidere og statuser hele arbeidsåret', () => {
    const FRIST_MS = 1000
    const ar = Number(todayIn('Europe/Oslo').slice(0, 4))
    const fra = `${ar}-01-01`
    const til = `${ar}-12-31`

    /**
     * Fyller Sandkasse rett i tabellene, som superbruker og uten utløserne:
     * det er lesingen som måles. 18 syntetiske medarbeidere til, og for hver
     * hverdag én med Vakt 1, én med Vakt 2 og resten med andre statuser, med
     * noen tomme celler.
     */
    const fyll = (db: string) =>
      psql(
        db,
        `begin;
         set local session_replication_role = replica;
         insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra)
         select ${S}, 'Ytelse ' || chr(64 + i), '${fra}' from generate_series(1, 18) i;
         with m as (select id, row_number() over (order by id) n from personal.medarbeidere where fagmiljo_id = ${S}),
         d as (select dag::date, row_number() over (order by dag) k from generate_series('${fra}'::date, '${til}'::date, '1 day') dag where extract(isodow from dag) < 6)
         insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon, merknad)
         select ${S}, m.id, d.dag,
           case (m.n + d.k) % 30 when 0 then 'vakt1' when 1 then 'vakt2'
             else (array['borte', 'ferie', 'hjemmekontor', 'forskning', 'undervisning', 'avspasering', 'onske-fri', 'opplaering'])[1 + (m.n * 7 + d.k) % 8] end,
           1, case when (m.n + d.k) % 11 = 0 then 'Syntetisk merknad' end
         from m cross join d where (m.n * 3 + d.k) % 9 <> 0
           and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = d.dag);
         commit;
         analyze personal.oppforinger;
         select count(*) from personal.medarbeidere where fagmiljo_id = ${S};`,
      )

    /** Kjøretiden til ett kall som den innloggede, målt av psql, og tallet kallet gir. */
    const tidFor = (db: string, bruker: string, sporring: string) => {
      const ut = psql(
        db,
        `begin; ${som(bruker)}
         \\timing on
         ${sporring};
         \\timing off
         commit;`,
      )
      const tid = /Time: ([\d.]+) ms/.exec(ut)
      const antall = /^(\d+)$/m.exec(ut)
      return { ms: Number(tid![1]), antall: Number(antall![1]) }
    }
    /** Kjøretiden til ett kall av `personal_kalender` for hele året. */
    const kjoretid = (db: string, bruker: string) =>
      tidFor(db, bruker, `select jsonb_array_length(public.personal_kalender(${S}, '${fra}', '${til}') -> 'oppforinger')`)

    it('svarer på under ett sekund for hele året, for administratoren, planleggeren og en kollega (K-DAT-6)', () => {
      const db = nyDatabase()
      expect(fyll(db).split('\n').at(-1)).toBe('30')
      // Kollegaen får i tillegg serverens vurdering av kvalifikasjonen per vakt (P7b); ingen av de syntetiske
      // medarbeiderne er kvalifisert, så hver vakt vurderes og flagges.
      psql(db, `insert into public.medlemskap (bruker_id, fagmiljo_id) values ('${KONTO.kollega}', ${S});`)
      const lagret = Number(psql(db, `select count(*) from personal.oppforinger where fagmiljo_id = ${S} and dato between '${fra}' and '${til}'`))
      expect(lagret).toBeGreaterThan(30 * 250 * 0.85)
      for (const [hvem, bruker] of [
        ['lokal administrator', KONTO.admin],
        ['vaktplanansvarlig', KONTO.planlegger1],
        ['kollega', KONTO.kollega],
      ] as const) {
        const { ms, antall } = kjoretid(db, bruker)
        expect(antall, hvem).toBe(lagret)
        expect(ms, `K-DAT-6: personal_kalender for ${ar} som ${hvem} tok ${ms} ms med ${antall} oppføringer, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
      }
    }, 120_000)

    it('gir de felles aktivitetene for det lengste tidsrommet på under ett sekund, med realistiske gjentakelser og unntak (#701, A-AKT-09)', () => {
      const db = nyDatabase()
      expect(fyll(db).split('\n').at(-1)).toBe('30')
      const fagmiljo = psql(db, `select ${S}`)
      const iDag = psql(db, `select personal.i_dag(${S})`)
      const slutt = addDays(iDag, 399)
      const personer = JSON.parse(psql(db, `select json_agg(id) from (select id from personal.medarbeidere where fagmiljo_id = ${S} order by id limit 10) m`)) as string[]
      const uke = (ukedager: number[], intervall = 1) => ({ frekvens: 'uke', intervall, ukedager, slutt: { type: 'aldri' } })
      const grunn = { kategori: 'mote', beskrivelse: null, start: iDag, dager: 1, fra: 9 * 60, til: 10 * 60, regel: null, malgruppe: { type: 'alle' } }
      // Ukemøter hver hverdag, et morgenmøte, noe sosialt annenhver uke, informasjon hver fjerde uke, en
      // prosjektgruppe for ti, og tjue enkeltaktiviteter (noen over flere dager) gjennom året.
      const aktiviteter = [
        ...[1, 2, 3, 4, 5].map((d) => ({ tittel: `Ukemøte ${d}`, regel: uke([d]) })),
        { tittel: 'Morgenmøte', regel: uke([1, 2, 3, 4, 5]), fra: 8 * 60, til: 8 * 60 + 15 },
        { tittel: 'Fredagskaffe', kategori: 'sosialt', regel: uke([5], 2), fra: null, til: null },
        { tittel: 'Informasjon fra ledelsen', kategori: 'informasjon', regel: uke([3], 4) },
        { tittel: 'Prosjektgruppe', regel: uke([2]), malgruppe: { type: 'personer', personer } },
        ...Array.from({ length: 20 }, (_, i) => ({ tittel: `Enkeltaktivitet ${i + 1}`, kategori: 'paaminnelse', start: addDays(iDag, i * 17), dager: 1 + (i % 3) })),
      ]
      psql(
        db,
        `begin;
         select set_config('ousfar.tilgangsgrunn', 'Aktivitetene på i testmiljøet for ytelsestesten', true);
         insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-aktiviteter', ${S}, 'på')
           on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand;
         commit;
         begin; ${som(KONTO.planlegger1)}
         ${aktiviteter.map((a) => `select public.personal_opprett_aktivitet(${S}, '${JSON.stringify({ ...grunn, ...a })}');`).join('\n')}
         commit;`,
      )
      // Et slettet unntak i hver serie, og en flyttet forekomst i morgenmøtet.
      const unntak = psql(
        db,
        `select string_agg(format('select public.personal_slett_aktivitet(%L, %L, 1, %L, %L);', '${fagmiljo}', serie_id, 'bare_denne', dato), ' ')
         from (select distinct on (serie_id) serie_id, dato from personal.aktivitetsforekomster(${S}, '${addDays(iDag, 10)}', '${addDays(iDag, 40)}') where gjentas order by serie_id, dato) x`,
      )
      psql(db, `begin; ${som(KONTO.planlegger1)} ${unntak} commit;`)
      const morgen = psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S} and tittel = 'Morgenmøte'`)
      const flyttes = psql(db, `select min(dato) from personal.aktivitetsforekomster(${S}, '${addDays(iDag, 50)}', '${addDays(iDag, 80)}') where serie_id = '${morgen}'`)
      const flyttet = { ...grunn, ...aktiviteter[5], start: flyttes, fra: 8 * 60 + 30, til: 8 * 60 + 45, regel: null, tittel: 'Morgenmøte (flyttet)' }
      psql(db, `begin; ${som(KONTO.planlegger1)} select public.personal_endre_aktivitet(${S}, '${morgen}', 2, 'bare_denne', '${flyttes}', '${JSON.stringify(flyttet)}'); commit;`)
      expect(Number(psql(db, `select count(*) from personal.aktivitetsunntak u join personal.aktivitetsserier s on s.id = u.serie_id where s.fagmiljo_id = ${S}`))).toBe(10)

      // Kollegaen ser som en av de ti i prosjektgruppen («Vis som» i testmiljøet).
      psql(db, `insert into public.medlemskap (bruker_id, fagmiljo_id) values ('${KONTO.kollega}', ${S});`)
      psql(db, `begin; ${som(KONTO.kollega)} select public.personal_vis_som(${S}, null, '${personer[0]}'); commit;`)
      const forventet = Number(psql(db, `select count(*) from personal.aktivitetsforekomster(${S}, '${iDag}', '${slutt}')`))
      expect(forventet).toBeGreaterThan(600)
      const kollega = tidFor(db, KONTO.kollega, `select jsonb_array_length(public.personal_aktiviteter(${S}, '${iDag}', '${slutt}'))`)
      // Alle forekomstene angår henne, uten dubletter.
      expect(kollega.antall).toBe(forventet)
      expect(
        Number(
          psql(db, `begin; ${som(KONTO.kollega)} select count(distinct f ->> 'id') from jsonb_array_elements(public.personal_aktiviteter(${S}, '${iDag}', '${slutt}')) f; commit;`).split('\n').find((l) => /^\d+$/.test(l)),
        ),
      ).toBe(forventet)
      expect(kollega.ms, `A-AKT-09: personal_aktiviteter for 400 dager tok ${kollega.ms} ms med ${kollega.antall} forekomster, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
      const admin = tidFor(db, KONTO.admin, `select jsonb_array_length(public.personal_aktivitetsserier(${S}, '${iDag}', '${slutt}') -> 'serier')`)
      expect(admin.antall).toBe(aktiviteter.length)
      console.log(`[ytelse] A-AKT-09: ${kollega.antall} forekomster på ${kollega.ms} ms, ${admin.antall} serier på ${admin.ms} ms`)
      expect(admin.ms, `A-AKT-09: personal_aktivitetsserier for 400 dager tok ${admin.ms} ms, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
    }, 120_000)
  })
})
