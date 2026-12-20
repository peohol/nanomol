/**
 * System Bot (#698): den tekniske kontoen `kuratortest` («Kurator Bot») blir
 * `systembot` («System Bot») med Sandkasse som eneste fagmiljø. Migrasjonen
 * kjøres bare i produksjonen, der kontoen finnes; her kjøres den mot
 * syntetiske kontoer med de samme navnene, etter migrasjonen som oppretter
 * Sandkasse. Til slutt leser kontoen appen slik automatikken gjør det.
 */
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { internAuthAdresse } from '@delt/brukernavn'
import { lesRettigheter } from '../auth/rettigheter'
import { lagFaginnholdslager } from '../faginnhold/lagring'
import { lagFaginnholdsleser } from '../faginnhold/lesing'
import { publiseringsplan } from '../faginnhold/stoffside'
import { malRegisteret } from '../kurateringsko/maling'
import { funksjonstest, kontrollerBruker } from '../kuratorjobb/funksjonstest'
import { SYSTEMBOT } from '../kuratorjobb/testbruker'
import { AMITRIPTYLIN, synkroniserUtdrag } from './hjelp/fest'
import { byggPersonaldatabase, grunnlag, migrasjon, type Personaldatabase } from './personal/database'
import { faginnholdskall, feilFra, grunnlagsdatabase, kjorMigrasjoner, migrasjonsfiler, nyDatabase, opprettBruker, som } from './hjelp/testdatabase'
import { testkopier } from './hjelp/testkopier'

const MAPPE = resolve(__dirname, '../../supabase/migrations')
const FIL = '20261203131900_systembot.sql'
const migrasjonen = readFileSync(resolve(MAPPE, FIL), 'utf8')
const sandkassen = readFileSync(resolve(MAPPE, '20261118073100_sandkasse.sql'), 'utf8')
const PASSORD = 'syntetisk-hash'

type Konto = 'peohol' | 'maxhag' | 'bot' | 'vanlig'

let basis: PGlite
let db: PGlite
// En egen kopi av grunnlaget per test; en kopi forrige test lot stå urørt, brukes om igjen.
const kopier = testkopier(() => basis)
let id: Record<Konto, string>

beforeAll(async () => {
  basis = await nyDatabase()
  await synkroniserUtdrag(basis)
  const konto = (brukernavn: string, fornavn: string, etternavn: string, systemarkitekt = false) =>
    opprettBruker(basis, { brukernavn, fornavn, etternavn, rolle: 'user', systemarkitekt })
  id = {
    peohol: await konto('peohol', 'Test', 'peohol', true),
    maxhag: await konto('maxhag', 'Test', 'maxhag', true),
    bot: await konto('kuratortest', 'Kurator', 'Bot'),
    vanlig: await konto('vanlig.bruker', 'Vanlig', 'Bruker'),
  }
  // Passordet og identiteten slik Supabase Auth har dem.
  await basis.query(`update auth.users set encrypted_password = $2 where id = $1`, [id.bot, PASSORD])
  await basis.query(
    `insert into auth.identities (user_id, provider, provider_id, identity_data)
     values ($1::uuid, 'email', $2, jsonb_build_object('sub', $2::text, 'email', $3::text, 'email_verified', false))`,
    [id.bot, id.bot, internAuthAdresse('kuratortest')],
  )
  // Sandkasse slik den er i produksjonen: opprettet av migrasjonen, og testmiljø (#598).
  await basis.exec(sandkassen)
  await basis.exec(`
    select set_config('ousfar.tilgangsgrunn', 'Test: Sandkasse er testmiljø', false);
    update public.fagmiljoer set testmiljo = true where nokkel = 'sandkasse';
  `)
}, 120_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

/**
 * Migrasjonen kjørte i produksjonen 3.12.2026, før vakten på auth.users (#731)
 * kom. Vakten slipper bare gjennom en ny adresse databasen selv har slått på
 * for kontoen; her slås den på for hele økten, slik det var den gang.
 */
async function utenEpostvakt(database: PGlite, bruker: string): Promise<void> {
  await database.query(`select set_config('nanomol.epostendring', $1, false)`, [bruker])
}

beforeEach(async () => {
  db = await kopier.neste()
  await utenEpostvakt(db, id.bot)
})

async function konto() {
  const { rows } = await db.query<{ id: string; username: string; navn: string; role: string; email: string; passord: string; identitet: string; sperret: boolean }>(
    `select p.id, p.username, p.first_name || ' ' || p.last_name as navn, p.role, u.email, u.encrypted_password as passord,
       i.identity_data ->> 'email' as identitet, coalesce(u.banned_until > now(), false) as sperret
     from public.profiles p join auth.users u on u.id = p.id
     left join auth.identities i on i.user_id = p.id and i.provider = 'email'
     where p.id = $1`,
    [id.bot],
  )
  const { rows: medlemskap } = await db.query<{ nokkel: string; status: string; primaer: boolean; avsluttet: boolean }>(
    `select f.nokkel, m.status, m.primaer, m.til is not null as avsluttet from public.medlemskap m
     join public.fagmiljoer f on f.id = m.fagmiljo_id where m.bruker_id = $1 order by f.nokkel`,
    [id.bot],
  )
  return { ...rows[0]!, medlemskap }
}

it('holder migrasjonen utenfor nye databaser og testdatabasen', async () => {
  expect(migrasjonsfiler()).toContain(FIL)
  const kjort: string[] = []
  const tom = await grunnlagsdatabase()
  await kjorMigrasjoner(tom, { bare: [FIL], kjort: (fil) => kjort.push(fil) })
  await tom.close()
  expect(kjort).toEqual([])
})

describe('migrasjonen', () => {
  it('gir kontoen det nye navnet og Sandkasse som eneste fagmiljø, med samme ID og passord', async () => {
    expect((await konto()).medlemskap).toEqual([{ nokkel: 'ous-klinisk-farmakologi', status: 'aktiv', primaer: true, avsluttet: false }])
    await db.exec(migrasjonen)
    expect(await konto()).toEqual({
      id: id.bot,
      username: SYSTEMBOT,
      navn: 'System Bot',
      role: 'user',
      email: internAuthAdresse(SYSTEMBOT),
      passord: PASSORD,
      identitet: internAuthAdresse(SYSTEMBOT),
      sperret: false,
      medlemskap: [
        // Avsluttet, ikke slettet.
        { nokkel: 'ous-klinisk-farmakologi', status: 'deaktivert', primaer: true, avsluttet: true },
        { nokkel: 'sandkasse', status: 'aktiv', primaer: true, avsluttet: false },
      ],
    })
    const rettigheter = lesRettigheter((await som(db, id.bot, (tx) => tx.query<{ r: unknown }>('select public.mine_rettigheter() as r'))).rows[0]!.r)
    expect(rettigheter.arbeidsfagmiljo?.nokkel).toBe('sandkasse')
    expect(rettigheter.mineFagmiljoer.map((f) => f.nokkel)).toEqual(['sandkasse'])
    expect(rettigheter.systemarkitekt).toBe(false)
    expect(rettigheter.administrerer).toEqual([])
    // Tilgangsloggen har grunnen.
    const { rows } = await db.query<{ grunn: string }>(`select distinct grunn from public.tilgangslogg where bruker_id = $1 and grunn like 'System Bot%'`, [id.bot])
    expect(rows).toHaveLength(1)
    // De andre kontoene er urørt.
    const { rows: andre } = await db.query<{ username: string }>(`select username from public.profiles where id <> $1 order by 1`, [id.bot])
    expect(andre.map((r) => r.username)).toEqual(['maxhag', 'peohol', 'vanlig.bruker'])
  })

  it('tåler å kjøres på nytt uten å endre noe', async () => {
    await db.exec(migrasjonen)
    const for_ = await konto()
    await db.exec(migrasjonen)
    expect(await konto()).toEqual(for_)
  })

  it('gir aldri kontoen flere rettigheter: stopper for en systemarkitekt, en administrator eller en lokal administrator', async () => {
    const forsok = async (oppsett: string) => {
      const kopi = (await basis.clone()) as PGlite
      await kopi.exec(`select set_config('ousfar.tilgangsgrunn', 'Test', false); ${oppsett}`)
      const feil = await feilFra(() => kopi.exec(migrasjonen))
      const { rows } = await kopi.query<{ username: string }>(`select username from public.profiles where id = $1`, [id.bot])
      await kopi.close()
      return { feil: feil?.message, brukernavn: rows[0]!.username }
    }
    for (const oppsett of [
      `insert into public.systemroller (bruker_id, rolle) values ('${id.bot}', 'systemarkitekt');`,
      `update public.profiles set role = 'admin' where id = '${id.bot}';`,
      `insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) select '${id.bot}', id from public.fagmiljoer where standard;`,
    ]) {
      expect(await forsok(oppsett)).toEqual({ feil: expect.stringMatching(/ikke en vanlig bruker/), brukernavn: 'kuratortest' })
    }
  })

  it('stopper når Sandkasse ikke er et testmiljø, eller brukernavnet er tatt', async () => {
    await db.exec(`
      select set_config('ousfar.tilgangsgrunn', 'Test', false);
      update public.fagmiljoer set testmiljo = false where nokkel = 'sandkasse';
    `)
    expect((await feilFra(() => db.exec(migrasjonen)))?.message).toMatch(/aktivt, åpent testmiljø/)

    const kopi = (await basis.clone()) as PGlite
    await opprettBruker(kopi, { brukernavn: SYSTEMBOT, fornavn: 'Annen', etternavn: 'Konto', rolle: 'user' })
    expect((await feilFra(() => kopi.exec(migrasjonen)))?.message).toMatch(/nøyaktig én konto/)
    await kopi.close()
    expect((await konto()).username).toBe('kuratortest')
  })
})

describe('System Bot i Sandkasse leser det automatikken trenger', () => {
  beforeEach(async () => {
    // En publisert fagside koblet til FEST, slik som i funksjonstesten.
    const kall = faginnholdskall(db, id.peohol)
    const lager = lagFaginnholdslager(kall.klientFor(id.peohol))
    const side = (await lager.opprettUtkast('infoside', { navn: 'Amitriptylin' })).id
    await lager.opprettUtkast('innholdselement', {
      infoside: side,
      posisjon: 0,
      panel: 'preparater',
      elementtype: 'legemiddelkobling',
      data: { virkestoff: [{ fest_id: AMITRIPTYLIN, navn: 'Amitriptylin' }] },
    })
    const leser = lagFaginnholdsleser(kall.klientFor(id.peohol))
    for (const steg of publiseringsplan(await leser.lesStoffside('amitriptylin', 'utkast'))) await lager.publiserUtkast(steg.id, steg.revisjon)
    await db.exec(migrasjonen)
  })

  it('kuratorjobbenes funksjonstest: fagsiden, stofflista, endringsloggen og FEST', async () => {
    const klient = faginnholdskall(db, id.peohol).klientFor(id.bot)
    expect((await kontrollerBruker(klient)).map((k) => k.status)).toEqual(['ok'])
    const resultat = await funksjonstest(klient, 'amitriptylin')
    const utfall = Object.fromEntries(resultat.kontroller.map((k) => [k.id, k.status]))
    expect(utfall).toMatchObject({ les_stoff: 'ok', utkast_skjult: 'ok', stoffliste: 'ok', endringslogg: 'ok', fest: 'ok', interaksjoner: 'ok' })
    // Publiseringene står på personen som gjorde dem, ikke på System Bot eller en agent.
    const logg = resultat.kontroller.find((k) => k.id === 'endringslogg')!.antall!
    expect(logg.endringer).toBeGreaterThan(0)
    expect(logg).toMatchObject({ personer: logg.endringer, agenter: 0 })
  })

  it('kurateringskøen: stoffregisteret og fagsidene, uten sider som ikke kan leses', async () => {
    const maling = await malRegisteret(faginnholdskall(db, id.peohol).klientFor(id.bot), new Date().toISOString())
    expect(maling.feilet).toBe(0)
    expect(maling.stoffer.find((s) => s.stoff === 'amitriptylin')?.maal?.side).toBe(true)
  })
})

describe('personalkalenderen: piloten i OUS Klinisk farmakologi hadde alt knyttet kontoen til kalenderen', () => {
  // Som i produksjonen 3.12.2026: kontoen var medlem av OUS Klinisk farmakologi
  // (fagmiljø A i galleriet) da den skjermede piloten startet, og ble medarbeider.
  let p: Personaldatabase
  let bot: string
  let A: string

  interface Rad { id: string; bruker_id: string | null; aktiv_til: string | null }
  const medarbeidere = async (fagmiljo: string) =>
    (await p.db.query<Rad>(`select id, bruker_id, aktiv_til::text from personal.medarbeidere where fagmiljo_id = $1 order by id`, [fagmiljo])).rows
  const historikk = async (unntatt: string) =>
    (
      await p.db.query<{ t: string; n: number }>(
        `select 'perioder' as t, count(*)::int as n from personal.medarbeiderperioder x join personal.medarbeidere m on m.id = x.medarbeider_id where m.bruker_id is distinct from $1
         union all select 'logg', count(*)::int from personal.innstillingslogg x join personal.medarbeidere m on m.id = x.medarbeider_id where m.bruker_id is distinct from $1`,
        [unntatt],
      )
    ).rows

  beforeEach(async () => {
    p = await byggPersonaldatabase()
    A = p.galleri.fagmiljo.A
    bot = await opprettBruker(p.db, { brukernavn: 'kuratortest', fornavn: 'Kurator', etternavn: 'Bot', rolle: 'user' })
    await utenEpostvakt(p.db, bot)
    await p.somServer((tx) => tx.exec(migrasjon('personal_pilot_klinisk_farmakologi')))
    expect((await medarbeidere(A)).some((m) => m.bruker_id === bot)).toBe(true)
  }, 120_000)

  afterEach(async () => {
    await p.db.close()
  })

  it('fjerner den feilaktige medarbeideren helt, og lar de andre medarbeiderne og historikken deres være', async () => {
    const andre = (await medarbeidere(A)).filter((m) => m.bruker_id !== bot)
    const forHistorikk = await historikk(bot)
    const forGrunnlag = await grunnlag(p, 'systemarkitekt', A)
    expect(forGrunnlag.medarbeidere.map((m) => m.navn)).toContain('Kurator Bot')

    await p.somServer((tx) => tx.exec(migrasjonen))

    expect(await medarbeidere(A)).toEqual(andre)
    expect(await historikk(bot)).toEqual(forHistorikk)
    const { rows } = await p.db.query(`select 1 from personal.medarbeidere where bruker_id = $1`, [bot])
    expect(rows).toEqual([])
    // Kalenderen og planleggingen ser den ikke, verken i dag eller bakover.
    const etter = await grunnlag(p, 'systemarkitekt', A)
    expect(etter.medarbeidere.map((m) => m.navn)).not.toContain('Kurator Bot')
    expect(etter.medarbeidere.map((m) => m.navn)).not.toContain('System Bot')
    expect(etter.medarbeidere).toHaveLength(forGrunnlag.medarbeidere.length - 1)
    // Sandkasse følger ikke medlemmene: kontoen blir ingen medarbeider der heller.
    expect((await medarbeidere(p.S)).some((m) => m.bruker_id === bot)).toBe(false)
    // Vernet er på igjen.
    const annen = andre[0]!.id
    expect((await feilFra(() => p.somServer((tx) => tx.query(`delete from personal.medarbeiderperioder where medarbeider_id = $1`, [annen]))))?.message).toMatch(/kan ikke fjernes/)
    expect((await feilFra(() => p.somServer((tx) => tx.query(`delete from personal.innstillingslogg where medarbeider_id = $1`, [annen]))))?.message).toMatch(/kan ikke endres/)
  })

  it('stopper uten å endre noe når kontoen har mer enn medlemskapet i kalenderen', async () => {
    await p.somServer((tx) =>
      tx.query(
        `insert into personal.innstillingslogg (fagmiljo_id, medarbeider_id, aktor, hva, foer, etter)
         select fagmiljo_id, id, $2, 'vaktandel', null, '{}'::jsonb from personal.medarbeidere where bruker_id = $1`,
        [bot, p.id('systemarkitekt')],
      ),
    )
    await stopperUtenEndring()
  })

  it('stopper uten å endre noe når et lagret forslag nevner kontoen, også uten en kladdcelle', async () => {
    // Forslagsteksten viser til medarbeideren som {{person:<id>}}; uten
    // medarbeideren ville kalenderen vist «Ukjent» der.
    await p.somServer((tx) =>
      tx.query(
        `insert into personal.kladder (fagmiljo_id, fra, til, forslag, forslag_avtrykk)
         select m.fagmiljo_id, current_date, current_date + 6,
           jsonb_build_object('request', '{}'::jsonb, 'grunnlagFra', current_date::text, 'grunnlagTil', (current_date + 6)::text,
             'notater', jsonb_build_array('Ledig vakt: {{person:' || m.id || '}} kan ta den.')),
           md5('forslag')
         from personal.medarbeidere m where m.bruker_id = $1
         on conflict (fagmiljo_id) do update set forslag = excluded.forslag, forslag_avtrykk = excluded.forslag_avtrykk`,
        [bot],
      ),
    )
    const { rows: celler } = await p.db.query(
      `select 1 from personal.kladdceller x join personal.medarbeidere m on m.id = x.medarbeider_id where m.bruker_id = $1`,
      [bot],
    )
    expect(celler).toEqual([])
    await stopperUtenEndring()
  })

  /** Migrasjonen stopper, og kontoen er fortsatt `kuratortest` og medarbeider i A. */
  const stopperUtenEndring = async () => {
    expect((await feilFra(() => p.somServer((tx) => tx.exec(migrasjonen))))?.message).toMatch(/mer enn medlemskapet i en personalkalender/)
    expect((await medarbeidere(A)).some((m) => m.bruker_id === bot && m.aktiv_til === null)).toBe(true)
    const { rows } = await p.db.query<{ username: string }>(`select username from public.profiles where id = $1`, [bot])
    expect(rows[0]!.username).toBe('kuratortest')
  }
})
