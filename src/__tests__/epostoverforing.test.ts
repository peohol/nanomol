/**
 * Overføringen til OUS-adresser (#731, docs/innlogging.md, «Overgangen»):
 * migrasjonen som bare kjøres i produksjonen, kjørt her mot syntetiske
 * kontoer. Reelle medlemmer får `brukernavn@ous-hf.no` på den samme kontoen,
 * tekniske og syntetiske kontoer holdes utenfor, ett avvik stopper alt, og
 * tilbakeføringen legger de interne adressene tilbake.
 */
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { OUS_DOMENE } from '@delt/epost'
import { feilFra, grunnlagsdatabase, kjorMigrasjoner, migrasjonsfiler, nyDatabase, opprettBruker } from './hjelp/testdatabase'
import { testkopier } from './hjelp/testkopier'

const MAPPE = resolve(__dirname, '../../supabase/migrations')
const FIL = '20261206100100_ous_adresser.sql'
const migrasjonen = readFileSync(resolve(MAPPE, FIL), 'utf8')
const sandkassen = readFileSync(resolve(MAPPE, '20261118073100_sandkasse.sql'), 'utf8')

type Konto = 'peohol' | 'maxhag' | 'vanlig' | 'tidligere' | 'bot' | 'syntetisk'

let basis: PGlite
let db: PGlite
// En egen kopi av grunnlaget per test; en kopi forrige test lot stå urørt, brukes om igjen.
const kopier = testkopier(() => basis)
const id = {} as Record<Konto, string>

beforeAll(async () => {
  basis = await nyDatabase()
  const konto = (brukernavn: string, systemarkitekt = false) =>
    opprettBruker(basis, { brukernavn, fornavn: 'Test', etternavn: brukernavn, rolle: 'user', systemarkitekt, lokalAdmin: systemarkitekt })
  id.peohol = await konto('peohol', true)
  id.maxhag = await konto('maxhag', true)
  id.vanlig = await konto('vanlig.bruker')
  id.tidligere = await konto('tidligere.medlem')
  id.bot = await konto('teknisk.bot')
  await basis.query(`insert into intern.tekniske_kontoer (bruker_id, formaal) values ($1, 'Syntetisk teknisk konto i testen.')`, [id.bot])
  // Et tidligere medlem er fortsatt et reelt medlem: kontoen får adressen, men ikke tilgang.
  await basis.exec(`select set_config('ousfar.tilgangsgrunn', 'Test: tidligere medlem', false)`)
  await basis.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1`, [id.tidligere])
  // Sandkasse som testmiljø, og en syntetisk konto som bare er medlem der.
  await basis.exec(sandkassen)
  await basis.exec(`update public.fagmiljoer set testmiljo = true where nokkel = 'sandkasse'`)
  const sandkasse = (await basis.query<{ id: string }>(`select id from public.fagmiljoer where nokkel = 'sandkasse'`)).rows[0]!.id
  await basis.query('select public.kontooperasjon_klarer_konto($1, $2, $3)', [id.peohol, 'syntetisk', sandkasse])
  id.syntetisk = (
    await basis.query<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [`syntetisk@${INTERN_AUTH_DOMENE}`])
  ).rows[0]!.id
  // E-postidentiteten slik Supabase Auth har den.
  await basis.query(
    `insert into auth.identities (user_id, provider, provider_id, identity_data)
     select u.id, 'email', u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', false)
     from auth.users u`,
  )
  // Alle har et passord, som i produksjonen før overgangen.
  await basis.exec(`update auth.users set encrypted_password = 'hash'`)
}, 120_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

beforeEach(async () => {
  db = await kopier.neste()
})

async function adresser(): Promise<Record<string, string>> {
  const { rows } = await db.query<{ username: string; email: string; identitet: string }>(
    `select p.username, u.email, i.identity_data ->> 'email' as identitet
     from public.profiles p join auth.users u on u.id = p.id
     left join auth.identities i on i.user_id = p.id and i.provider = 'email'
     order by p.username`,
  )
  for (const r of rows) expect(r.identitet, r.username).toBe(r.email)
  return Object.fromEntries(rows.map((r) => [r.username, r.email]))
}

const modus = async () => (await db.query<{ m: string }>('select intern.innloggingsmodus() as m')).rows[0]!.m
const intern = (brukernavn: string) => `${brukernavn}@${INTERN_AUTH_DOMENE}`
const ous = (brukernavn: string) => `${brukernavn}@${OUS_DOMENE}`

it('holder migrasjonen utenfor nye databaser og testdatabasen', async () => {
  expect(migrasjonsfiler()).toContain(FIL)
  const kjort: string[] = []
  const tom = await grunnlagsdatabase()
  await kjorMigrasjoner(tom, { bare: [FIL], kjort: (fil) => kjort.push(fil) })
  await tom.close()
  expect(kjort).toEqual([])
})

describe('overføringen', () => {
  it('gir de reelle medlemmene OUS-adressen på den samme kontoen, og setter modusen til overgang', async () => {
    const for_ = await db.query<{ id: string; username: string }>('select id, username from public.profiles order by username')
    await db.exec(migrasjonen)
    expect(await adresser()).toEqual({
      maxhag: ous('maxhag'),
      peohol: ous('peohol'),
      syntetisk: intern('syntetisk'),
      'teknisk.bot': intern('teknisk.bot'),
      'tidligere.medlem': ous('tidligere.medlem'),
      'vanlig.bruker': ous('vanlig.bruker'),
    })
    // De samme kontoene, ID-ene og brukernavnene.
    expect((await db.query('select id, username from public.profiles order by username')).rows).toEqual(for_.rows)
    expect(await modus()).toBe('overgang')
    // Ikke bekreftet før en kode har virket, og den gamle adressen er tatt vare på.
    expect((await db.query('select count(*)::int as n from intern.epostbekreftelser')).rows).toEqual([{ n: 0 }])
    const { rows } = await db.query<{ gammel_epost: string; ny_epost: string }>(
      `select gammel_epost, ny_epost from intern.epostoverforinger where bruker_id = $1`,
      [id.vanlig],
    )
    expect(rows).toEqual([{ gammel_epost: intern('vanlig.bruker'), ny_epost: ous('vanlig.bruker') }])
    // Hver endring står i tilgangsloggen, uten aktør og med grunnen.
    const logg = await db.query<{ n: number }>(
      `select count(*)::int as n from public.tilgangslogg where handling = 'epost.update' and aktor is null and grunn like 'Overgangen%'`,
    )
    expect(logg.rows[0]!.n).toBe(4)
  })

  it('kan kjøres igjen uten å endre noe', async () => {
    await db.exec(migrasjonen)
    const etter = await adresser()
    const logg = (await db.query<{ n: number }>(`select count(*)::int as n from public.tilgangslogg where handling = 'epost.update'`)).rows[0]!.n
    await db.exec(migrasjonen)
    expect(await adresser()).toEqual(etter)
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.tilgangslogg where handling = 'epost.update'`)).rows[0]!.n).toBe(logg)
  })

  it('stopper uten å endre noe når en adresse er i bruk eller reservert, eller kontoen ikke stemmer', async () => {
    /** Gir kontoen en annen adresse uten å gå gjennom overføringen. */
    const flytt = (bruker: string, epost: string) =>
      `select set_config('nanomol.epostendring', '${bruker}', true); update auth.users set email = '${epost}' where id = '${bruker}'`
    const tilfeller: [string, () => string, RegExp][] = [
      ['i bruk', () => flytt(id.peohol, ous('vanlig.bruker')), /adressen er i bruk av en annen konto/],
      ['reservert', () => `insert into public.kontoreservasjoner (username, epost) values ('ny.konto', '${ous('maxhag')}')`, /adressen er reservert for en ny konto/],
      ['feil intern adresse', () => flytt(id.vanlig, intern('noe.annet')), /den interne adressen svarer ikke til brukernavnet/],
    ]
    for (const [navn, oppsett, melding] of tilfeller) {
      const kopi = (await basis.clone()) as PGlite
      try {
        await kopi.exec(`begin; ${oppsett()}; commit;`)
        const for_ = (await kopi.query('select id, email from auth.users order by id')).rows
        const feil = await feilFra(() => kopi.exec(migrasjonen))
        expect(feil?.message, navn).toMatch(melding)
        expect(feil?.message, navn).not.toMatch(/peohol|maxhag|vanlig/)
        expect((await kopi.query('select id, email from auth.users order by id')).rows, navn).toEqual(for_)
        expect((await kopi.query<{ m: string }>('select intern.innloggingsmodus() as m')).rows[0]!.m, navn).toBe('passord')
      } finally {
        await kopi.close()
      }
    }
  })

  it('logger ingen ut', async () => {
    await db.query(`insert into auth.sessions (user_id) values ($1)`, [id.vanlig])
    await db.exec(migrasjonen)
    expect((await db.query(`select 1 from auth.sessions where user_id = $1`, [id.vanlig])).rows).toHaveLength(1)
  })
})

describe('tilbakeføringen', () => {
  it('legger de interne adressene tilbake og setter modusen til passord, men lar en ny adresse fra en administrator stå', async () => {
    await db.exec(migrasjonen)
    await db.exec(`select set_config('ousfar.tilgangsgrunn', 'Test: ny adresse', false)`)
    await db.query(`select intern.sett_epost($1, 'vanlig@helse.no', false)`, [id.vanlig])
    const { rows } = await db.query<{ svar: unknown }>(`select intern.tilbakefor_ous_adresser('Test') as svar`)
    expect(rows[0]!.svar).toEqual({ tilbakefort: 3, endret_siden: 1, uten_passord: 0, bare_kode: 0, modus: 'passord' })
    expect(await adresser()).toEqual({
      maxhag: intern('maxhag'),
      peohol: intern('peohol'),
      syntetisk: intern('syntetisk'),
      'teknisk.bot': intern('teknisk.bot'),
      'tidligere.medlem': intern('tidligere.medlem'),
      'vanlig.bruker': 'vanlig@helse.no',
    })
    // Kan overføres på nytt etterpå.
    await db.query(`select intern.sett_epost($1, $2, false)`, [id.vanlig, 'vanlig2@helse.no'])
    await db.exec(migrasjonen)
    expect((await adresser()).peohol).toBe(ous('peohol'))
  })

  /** En økt for kontoen, startet med `metode`, med en fornyelsesnøkkel. */
  const nyOkt = async (bruker: string, metode: string) => {
    const okt = (await db.query<{ id: string }>(`insert into auth.sessions (user_id) values ($1) returning id`, [bruker])).rows[0]!.id
    await db.query(
      `insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), $1, now(), now(), $2)`,
      [okt, metode],
    )
    await db.query(`insert into auth.refresh_tokens (token, user_id, session_id) values ($1, $2, $3)`, [`t-${okt}`, bruker, okt])
    return okt
  }

  it('avslutter øktene som ble startet med kode på OUS-adressen, men ikke passordøktene', async () => {
    const forPassord = await nyOkt(id.peohol, 'password')
    await db.exec(migrasjonen)
    const medKode = await nyOkt(id.peohol, 'otp')
    const etterPassord = await nyOkt(id.peohol, 'password')
    const annen = await nyOkt(id.maxhag, 'otp')
    await db.query(`select intern.tilbakefor_ous_adresser('Test')`)
    const { rows } = await db.query<{ id: string }>('select id from auth.sessions where id = any($1)', [[forPassord, medKode, etterPassord, annen]])
    // maxhag er også tilbakeført: koden hans gjaldt OUS-adressen.
    expect(rows.map((r) => r.id).sort()).toEqual([forPassord, etterPassord].sort())
    const nokler = await db.query<{ s: string }>('select session_id::text as s from auth.refresh_tokens where session_id = any($1)', [[medKode, annen]])
    expect(nokler.rows).toEqual([])
  })

  it('stenger ingen ute: en konto uten passord beholder OUS-adressen, og modusen står i overgang', async () => {
    await db.exec(migrasjonen)
    // Passordet ble fjernet i oppsettet etter kode (`kontooperasjon_fjern_midlertidig_passord`).
    await db.query(`update auth.users set encrypted_password = '' where id = $1`, [id.vanlig])
    const medKode = await nyOkt(id.vanlig, 'otp')
    const forste = await db.query<{ svar: unknown }>(`select intern.tilbakefor_ous_adresser('Test') as svar`)
    expect(forste.rows[0]!.svar).toEqual({ tilbakefort: 3, endret_siden: 0, uten_passord: 1, bare_kode: 1, modus: 'overgang' })
    expect((await adresser())['vanlig.bruker']).toBe(ous('vanlig.bruker'))
    expect((await db.query('select 1 from auth.sessions where id = $1', [medKode])).rows).toHaveLength(1)
    // Nødprosedyren: kontoen får et passord, og tilbakeføringen kjøres igjen.
    await db.query(`update auth.users set encrypted_password = 'midlertidig' where id = $1`, [id.vanlig])
    const andre = await db.query<{ svar: unknown }>(`select intern.tilbakefor_ous_adresser('Test igjen') as svar`)
    expect(andre.rows[0]!.svar).toEqual({ tilbakefort: 1, endret_siden: 0, uten_passord: 0, bare_kode: 0, modus: 'passord' })
    expect((await adresser())['vanlig.bruker']).toBe(intern('vanlig.bruker'))
  })

  it('setter ikke modusen til passord når en ny konto bare har kode', async () => {
    await db.exec(migrasjonen)
    // En konto opprettet i overgangen, med ekte adresse og uten passord.
    await db.exec(`select set_config('ousfar.tilgangsgrunn', 'Test: ny konto', false)`)
    await db.query(`select intern.sett_epost($1, 'ny@helse.no', false)`, [id.syntetisk])
    await db.query(`update auth.users set encrypted_password = '' where id = $1`, [id.syntetisk])
    const { rows } = await db.query<{ svar: { modus: string; bare_kode: number } }>(`select intern.tilbakefor_ous_adresser('Test') as svar`)
    expect(rows[0]!.svar).toMatchObject({ bare_kode: 1, modus: 'overgang' })
    // En teknisk konto teller ikke.
    await db.query(`update auth.users set encrypted_password = 'hash' where id = $1`, [id.syntetisk])
    await db.query(`select intern.sett_epost($1, 'bot@helse.no', false)`, [id.bot])
    await db.query(`update auth.users set encrypted_password = '' where id = $1`, [id.bot])
    const igjen = await db.query<{ svar: { modus: string } }>(`select intern.tilbakefor_ous_adresser('Test') as svar`)
    expect(igjen.rows[0]!.svar.modus).toBe('passord')
  })

  it('krever en grunn, og kan ikke kalles fra appen eller Edge-funksjonene', async () => {
    expect((await feilFra(() => db.query(`select intern.tilbakefor_ous_adresser(' ')`)))?.message).toBe('Skriv en grunn.')
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const feil = await feilFra(() =>
        db.transaction(async (tx) => {
          await tx.query(`select set_config('role', $1, true)`, [rolle])
          await tx.query(`select intern.overfor_til_ous_adresser('x')`)
        }),
      )
      expect(feil?.code, rolle).toBe('42501')
    }
  })
})
