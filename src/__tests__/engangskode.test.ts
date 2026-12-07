/**
 * Innlogging med engangskode på e-post: grunnlaget i databasen (#731,
 * docs/innlogging.md).
 *
 * Kroken Supabase Auth kaller før hvert tilgangstoken, vakten på auth.users,
 * innloggingsmodusen, endringen av e-postadressen etter myndighetshierarkiet
 * og nødprosedyren, kjørt med rollene Auth, nettleseren og Edge-funksjonene
 * har. Hvert tilfelle kjøres i en transaksjon som rulles tilbake. Selve
 * Auth-tjenesten (koden, levetiden, begrensningene) prøves i det lokale
 * testmiljøet (`src/__tests__/qa/engangskodeflyt.ts`).
 */
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { INTERN_AUTH_DOMENE } from '@delt/brukernavn'
import { brukernavnForslag, erGyldigEpost, normaliserEpost, ousAdresse } from '@delt/epost'
import { feilFra, nyDatabase, opprettBruker } from './hjelp/testdatabase'

const KF = 'ous-klinisk-farmakologi'

type Navn = 'peohol' | 'maxhag' | 'adminkf' | 'bruker' | 'bruker2' | 'bot'

let db: PGlite
const id = {} as Record<Navn, string>

beforeAll(async () => {
  db = await nyDatabase()
  const konto = (brukernavn: Navn, rolle: 'user' | 'admin' = 'user', systemarkitekt = false, lokalAdmin = false) =>
    opprettBruker(db, { brukernavn, fornavn: 'Test', etternavn: brukernavn, rolle, systemarkitekt, lokalAdmin })
  id.peohol = await konto('peohol', 'admin', true, true)
  id.maxhag = await konto('maxhag', 'user', true)
  id.adminkf = await konto('adminkf', 'admin', false, true)
  id.bruker = await konto('bruker')
  id.bruker2 = await konto('bruker2')
  id.bot = await konto('bot')
  await db.query(`insert into intern.tekniske_kontoer (bruker_id, formaal) values ($1, 'Syntetisk teknisk konto i testen.')`, [id.bot])
  await db.query(
    `insert into auth.identities (user_id, provider, provider_id, identity_data)
     select u.id, 'email', u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', false)
     from auth.users u`,
  )
}, 120_000)

afterAll(async () => {
  await db.close()
})

/** Kjører arbeidet og ruller alltid tilbake. Gir feilen, eller `null`. */
function isolert(arbeid: (tx: Transaction) => Promise<unknown>) {
  return feilFra(() =>
    db.transaction(async (tx) => {
      await arbeid(tx)
      await tx.rollback()
    }),
  )
}

/** Som `isolert`, men arbeidet skal gå uten feil, også forventningene i det. */
async function ok(arbeid: (tx: Transaction) => Promise<unknown>): Promise<null> {
  expect(await isolert(arbeid)).toBeNull()
  return null
}

async function settModus(tx: Transaction, modus: 'passord' | 'overgang' | 'kode'): Promise<void> {
  await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: innloggingsmodus', true)`)
  await tx.query('update intern.innloggingsmodus set modus = $1', [modus])
}

async function somRolle(tx: Transaction, rolle: string, sub?: string): Promise<void> {
  await tx.query(`select set_config('role', $1, true)`, [rolle])
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rolle } : { role: rolle })])
}

/** Adressen kontoen fikk i testen, slik Auth har den i tokenet. */
const adresseTil = (bruker: string) =>
  `${(Object.keys(id) as Navn[]).find((navn) => id[navn] === bruker)}@${INTERN_AUTH_DOMENE}`

/** Hendelsen Supabase Auth sender kroken, med adressen Auth leste kontoen med. */
function hendelse(bruker: string, metode: string, amr: string[], epost = adresseTil(bruker)) {
  return {
    user_id: bruker,
    authentication_method: metode,
    claims: {
      sub: bruker,
      email: epost,
      role: 'authenticated',
      aal: 'aal1',
      amr: amr.map((method) => ({ method, timestamp: 1765000000 })),
    },
  }
}

/**
 * Det Auth gjør når en kode brukes: tømmer kolonnen med koden, som ble sendt
 * for et minutt siden. Den samme transaksjonen lager så tokenet.
 */
async function brukOppKode(tx: Transaction, bruker: string): Promise<void> {
  await tx.query(`update auth.users set recovery_token = 'hash', recovery_sent_at = now() - interval '1 minute' where id = $1`, [bruker])
  await tx.query(`update auth.users set recovery_token = '' where id = $1`, [bruker])
}

/** Kroken som Auth kaller den. En innlogging med kode har brukt opp en kode først, om ikke `brukOpp` er usann. */
async function krok(tx: Transaction, h: unknown, brukOpp = true): Promise<Record<string, unknown>> {
  const { user_id, authentication_method } = h as { user_id: string; authentication_method: string }
  if (brukOpp && authentication_method === 'otp') await brukOppKode(tx, user_id)
  await somRolle(tx, 'supabase_auth_admin')
  const { rows } = await tx.query<{ svar: Record<string, unknown> }>('select public.tilgangstoken_hook($1) as svar', [
    JSON.stringify(h),
  ])
  await tx.query(`select set_config('role', 'postgres', true)`)
  return rows[0]!.svar
}

describe('e-postadressene', () => {
  const ADRESSER = [
    'peohol@ous-hf.no',
    'ola.nordmann@ous-hf.no',
    'kari-n@helse-sorost.no',
    'a.b_c+d@sub.domene.no',
    'x1@e.co',
    'Peohol@OUS-HF.no',
    ' peohol@ous-hf.no',
    'peohol@ous-hf',
    'peohol@@ous-hf.no',
    '.peohol@ous-hf.no',
    'peo..hol@ous-hf.no',
    'peohol@-ous.no',
    'peo hol@ous-hf.no',
    'pæohol@ous-hf.no',
    `peohol@${INTERN_AUTH_DOMENE}`,
    `${'a'.repeat(65)}@ous-hf.no`,
    `${'a'.repeat(64)}@ous-hf.no`,
    '',
  ]

  it('appen, Edge-funksjonene og databasen er enige om hva en gyldig adresse er', async () => {
    for (const adresse of ADRESSER) {
      const { rows } = await db.query<{ gyldig: boolean }>('select public.epost_er_gyldig($1) as gyldig', [adresse])
      expect([adresse, rows[0]!.gyldig]).toEqual([adresse, erGyldigEpost(adresse)])
    }
    expect(erGyldigEpost('peohol@ous-hf.no')).toBe(true)
    expect(erGyldigEpost('Peohol@OUS-HF.no')).toBe(false)
    expect(erGyldigEpost(normaliserEpost(' Peohol@OUS-HF.no '))).toBe(true)
  })

  it('utleder OUS-adressen og et brukernavn av adressen', () => {
    expect(ousAdresse('peohol')).toBe('peohol@ous-hf.no')
    expect(() => ousAdresse('Ikke gyldig')).toThrow()
    expect(brukernavnForslag('Ola.Nordmann@helse.no')).toBe('ola.nordmann')
    expect(brukernavnForslag('a+b@helse.no')).toBeNull()
  })
})

describe('innloggingsmodusen', () => {
  it('står på passord, og innloggingssiden kan lese den uten innlogging', async () => {
    await ok(async (tx) => {
      await somRolle(tx, 'anon')
      const { rows } = await tx.query<{ modus: string }>('select public.innloggingsmodus() as modus')
      expect(rows[0]!.modus).toBe('passord')
    })
  })

  it('kan ikke leses eller endres fra nettleseren', async () => {
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const feil = await isolert(async (tx) => {
        await somRolle(tx, rolle, rolle === 'authenticated' ? id.peohol : undefined)
        await tx.query(`update intern.innloggingsmodus set modus = 'kode'`)
      })
      expect(feil?.code).toBe('42501')
    }
  })

  it('fører hver endring i tilgangsloggen og kan ikke slettes', async () => {
    const feil = await isolert(async (tx) => {
      await settModus(tx, 'overgang')
      const { rows } = await tx.query<{ foer: unknown; etter: unknown; grunn: string }>(
        `select foer, etter, grunn from public.tilgangslogg where handling = 'innloggingsmodus.update' order by id desc limit 1`,
      )
      expect(rows[0]).toEqual({ foer: { modus: 'passord' }, etter: { modus: 'overgang' }, grunn: 'Test: innloggingsmodus' })
      await tx.query('delete from intern.innloggingsmodus')
    })
    expect(feil?.code).toBe('42501')
    const ugyldig = await isolert((tx) => settModus(tx, 'noe annet' as 'kode'))
    expect(ugyldig?.code).toBe('23514')
  })
})

describe('kroken før hvert tilgangstoken', () => {
  it('slipper alt gjennom uendret så lenge modusen er passord eller overgang', async () => {
    for (const modus of ['passord', 'overgang'] as const) {
      await ok(async (tx) => {
        await settModus(tx, modus)
        for (const h of [
          hendelse(id.bruker, 'password', ['password']),
          hendelse(id.peohol, 'token_refresh', ['password']),
          hendelse(id.bruker, 'otp', ['otp']),
        ]) {
          expect(await krok(tx, h)).toEqual(h)
        }
      })
    }
  })

  it('avviser passord for mennesker i modus kode, også når en gammel økt fornyes', async () => {
    await ok(async (tx) => {
      await settModus(tx, 'kode')
      for (const bruker of [id.bruker, id.peohol, id.adminkf]) {
        for (const h of [
          hendelse(bruker, 'password', ['password']),
          hendelse(bruker, 'token_refresh', ['password']),
          hendelse(bruker, 'token_refresh', ['otp', 'password']),
        ]) {
          const svar = await krok(tx, h)
          expect(svar.error).toEqual({
            http_code: 403,
            message: 'Innlogging med passord er avviklet. Logg inn med en engangskode på e-post.',
          })
        }
        const kode = hendelse(bruker, 'otp', ['otp'])
        expect(await krok(tx, kode)).toEqual(kode)
        const fornyet = hendelse(bruker, 'token_refresh', ['otp'])
        expect(await krok(tx, fornyet)).toEqual(fornyet)
      }
    })
  })

  it('slipper en teknisk konto gjennom med passord i modus kode', async () => {
    await ok(async (tx) => {
      await settModus(tx, 'kode')
      for (const h of [hendelse(id.bot, 'password', ['password']), hendelse(id.bot, 'token_refresh', ['password'])]) {
        expect(await krok(tx, h)).toEqual(h)
      }
    })
  })

  it('tåler en hendelse uten amr', async () => {
    await ok(async (tx) => {
      await settModus(tx, 'kode')
      const h = { user_id: id.bruker, authentication_method: 'otp', claims: { sub: id.bruker } }
      expect(await krok(tx, h)).toEqual(h)
      const passord = { user_id: id.bruker, authentication_method: 'password', claims: { sub: id.bruker, amr: null } }
      expect((await krok(tx, passord)).error).toBeTruthy()
    })
  })

  it('fører inn at postkassen er bekreftet første gang en engangskode virker', async () => {
    await ok(async (tx) => {
      const bekreftet = async () =>
        (await tx.query<{ b: boolean }>('select intern.epost_bekreftet($1) as b', [id.bruker2])).rows[0]!.b
      expect(await bekreftet()).toBe(false)
      await krok(tx, hendelse(id.bruker2, 'password', ['password']))
      await krok(tx, hendelse(id.bruker2, 'token_refresh', ['otp']))
      expect(await bekreftet()).toBe(false)
      await krok(tx, hendelse(id.bruker2, 'otp', ['otp']))
      expect(await bekreftet()).toBe(true)
      const { rows } = await tx.query<{ epost: string }>('select epost from intern.epostbekreftelser where bruker_id = $1', [id.bruker2])
      expect(rows[0]!.epost).toBe(`bruker2@${INTERN_AUTH_DOMENE}`)
    })
  })

  it('avviser et token laget med en adresse kontoen ikke lenger har, og bekrefter ikke den nye postkassen', async () => {
    await ok(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: ny adresse', true)`)
      await tx.query(`select intern.sett_epost($1, 'ny.adresse@ous-hf.no', true)`, [id.bruker2])
      for (const metode of ['otp', 'token_refresh', 'password']) {
        const svar = await krok(tx, hendelse(id.bruker2, metode, [metode === 'password' ? 'password' : 'otp']))
        expect(svar).toEqual({ error: { http_code: 401, message: 'Kontoen har fått en ny e-postadresse. Logg inn med en ny kode.' } })
      }
      const bekreftet = await tx.query('select 1 from intern.epostbekreftelser where bruker_id = $1', [id.bruker2])
      expect(bekreftet.rows).toHaveLength(0)
      // Med den nye adressen (en ny kode til den nye postkassen) går det, og postkassen er bekreftet.
      const h = hendelse(id.bruker2, 'otp', ['otp'], 'Ny.Adresse@ous-hf.no')
      expect(await krok(tx, h)).toEqual(h)
      const { rows } = await tx.query<{ b: boolean }>('select intern.epost_bekreftet($1) as b', [id.bruker2])
      expect(rows[0]!.b).toBe(true)
    })
  })

  it('gir ikke noe token for en kode uten at en kode som fortsatt fantes, ble brukt opp i samme transaksjon', async () => {
    const UTEN = { error: { http_code: 401, message: 'Koden virker ikke lenger. Be om en ny kode.' } }
    await ok(async (tx) => {
      expect(await krok(tx, hendelse(id.bruker, 'otp', ['otp']), false)).toEqual(UTEN)
      // En kode som allerede var tømt (trukket tilbake av en adresseendring), gir ingen merke.
      await tx.query(`update auth.users set recovery_token = '', recovery_sent_at = null where id = $1`, [id.bruker])
      expect(await krok(tx, hendelse(id.bruker, 'otp', ['otp']), false)).toEqual(UTEN)
      // Heller ikke en kode sendt etter at transaksjonen begynte (til en ny adresse mens Auth ventet).
      await tx.query(`update auth.users set recovery_token = 'hash', recovery_sent_at = clock_timestamp() + interval '1 second' where id = $1`, [id.bruker])
      await tx.query(`update auth.users set recovery_token = '' where id = $1`, [id.bruker])
      expect(await krok(tx, hendelse(id.bruker, 'otp', ['otp']), false)).toEqual(UTEN)
      // Merket gjelder bare kontoen koden hørte til.
      await brukOppKode(tx, id.bruker2)
      expect(await krok(tx, hendelse(id.bruker, 'otp', ['otp']), false)).toEqual(UTEN)
    })
    await ok(async (tx) => {
      // Det samme gjennom kodetabellen: bare en kode til kontoens gjeldende adresse.
      const kode = (adresse: string) =>
        tx.query(
          `insert into auth.one_time_tokens (user_id, token_type, token_hash, relates_to, created_at)
           values ($1, 'recovery_token', md5(random()::text), $2, now() at time zone 'utc' - interval '1 minute')`,
          [id.bruker, adresse],
        )
      await tx.query(`select set_config('nanomol.brukt_kode', '', true)`)
      await kode(adresseTil(id.bruker).toUpperCase())
      await tx.query(`delete from auth.one_time_tokens where user_id = $1`, [id.bruker])
      const h = hendelse(id.bruker, 'otp', ['otp'])
      expect(await krok(tx, h, false)).toEqual(h)
    })
  })

  it('gir ikke noe token for lenker, PKCE-innløsning eller andre veier enn passord, kode og fornyelse', async () => {
    await ok(async (tx) => {
      for (const metode of ['magiclink', 'recovery', 'invite', 'email_change', 'email/signup', 'oauth']) {
        await brukOppKode(tx, id.bruker)
        expect(await krok(tx, hendelse(id.bruker, metode, [metode]))).toEqual({
          error: { http_code: 403, message: 'Denne innloggingsmåten brukes ikke i Nanomol.' },
        })
      }
    })
  })

  it('lagrer en ny kode bare for kontoens gjeldende adresse', async () => {
    const lagre = (adresse: string, type = 'recovery_token') =>
      isolert(async (tx) => {
        await somRolle(tx, 'supabase_auth_admin')
        await tx.query(`select set_config('role', 'postgres', true)`)
        await tx.query(
          `insert into auth.one_time_tokens (user_id, token_type, token_hash, relates_to) values ($1, $2, md5(random()::text), $3)`,
          [id.bruker, type, adresse],
        )
      })
    expect(await lagre(adresseTil(id.bruker))).toBeNull()
    expect(await lagre(adresseTil(id.bruker).toUpperCase())).toBeNull()
    expect((await lagre('gammel@ous-hf.no'))?.code).toBe('42501')
    expect((await lagre('gammel@ous-hf.no', 'confirmation_token'))?.code).toBe('42501')
    // Koden til en ny adresse Auth selv vil bekrefte (som vakten uansett stopper), gjelder den nye.
    expect(await lagre('ny@ous-hf.no', 'email_change_token_new')).toBeNull()
  })

  it('kan bare kalles av Auth', async () => {
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const feil = await isolert(async (tx) => {
        await somRolle(tx, rolle, rolle === 'authenticated' ? id.bruker : undefined)
        await tx.query('select public.tilgangstoken_hook($1)', [JSON.stringify(hendelse(id.bruker, 'otp', ['otp']))])
      })
      expect(feil?.code).toBe('42501')
    }
  })
})

describe('vakten på auth.users', () => {
  it('stopper en ny adresse som ikke kommer fra databasen selv', async () => {
    const direkte = await isolert((tx) =>
      tx.query(`update auth.users set email = 'ny@ous-hf.no' where id = $1`, [id.bruker]),
    )
    expect(direkte?.code).toBe('42501')
    expect(direkte?.message).toBe('E-postadressen endres bare av en administrator i Nanomol.')
    // Selvbetjent bytte i Auth legger adressen i `email_change` til den er bekreftet.
    const ventende = await isolert((tx) =>
      tx.query(`update auth.users set email_change = 'ny@ous-hf.no' where id = $1`, [id.bruker]),
    )
    expect(ventende?.code).toBe('42501')
    // Slått på for en annen konto gjelder ikke denne.
    const annen = await isolert(async (tx) => {
      await tx.query(`select set_config('nanomol.epostendring', $1, true)`, [id.bruker2])
      await tx.query(`update auth.users set email = 'ny@ous-hf.no' where id = $1`, [id.bruker])
    })
    expect(annen?.code).toBe('42501')
  })

  it('lar Auth skrive resten av raden, som ved hver innlogging', async () => {
    expect(
      await ok((tx) => tx.query(`update auth.users set updated_at = now(), email_change = '' where id = $1`, [id.bruker])),
    ).toBeNull()
  })

  it('stopper passord for mennesker i modus kode, også for nye kontoer, men ikke for tekniske kontoer', async () => {
    for (const modus of ['passord', 'overgang'] as const) {
      expect(
        await ok(async (tx) => {
          await settModus(tx, modus)
          await tx.query(`update auth.users set encrypted_password = 'ny-hash' where id = $1`, [id.bruker])
        }),
      ).toBeNull()
    }
    const menneske = await isolert(async (tx) => {
      await settModus(tx, 'kode')
      await tx.query(`update auth.users set encrypted_password = 'ny-hash' where id = $1`, [id.peohol])
    })
    expect(menneske?.code).toBe('42501')
    expect(
      await ok(async (tx) => {
        await settModus(tx, 'kode')
        await tx.query(`update auth.users set encrypted_password = 'ny-hash' where id = $1`, [id.bot])
        // Å fjerne et passord er alltid lov.
        await tx.query(`update auth.users set encrypted_password = '' where id = $1`, [id.bruker])
      }),
    ).toBeNull()
    // En ny konto blir til uten passordet Auth gir den (`createUser` uten passord gir et tilfeldig).
    await ok(async (tx) => {
      await settModus(tx, 'kode')
      await tx.query(`insert into public.kontoreservasjoner (username) values ('nypassord')`)
      const { rows } = await tx.query<{ p: string }>(
        `insert into auth.users (email, encrypted_password) values ($1, 'hash') returning encrypted_password as p`,
        [`nypassord@${INTERN_AUTH_DOMENE}`],
      )
      expect(rows[0]!.p).toBe('')
    })
  })
})

describe('førstegangsoppsettet etter en innlogging med kode', () => {
  const fjern = (tx: Transaction, bruker: string) =>
    tx.query('select public.kontooperasjon_fjern_midlertidig_passord($1)', [bruker])

  /** En økt for kontoen, startet med `metode`, med en fornyelsesnøkkel. */
  const nyOkt = async (tx: Transaction, bruker: string, metode: string) => {
    const { rows } = await tx.query<{ id: string }>(`insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1) returning id`, [bruker])
    const okt = rows[0]!.id
    await tx.query(
      `insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), $1, now(), now(), $2)`,
      [okt, metode],
    )
    await tx.query(`insert into auth.refresh_tokens (token, user_id, session_id) values ($1, $2, $3)`, [`qa-${okt}`, bruker, okt])
    return okt
  }

  it('fjerner det midlertidige passordet og passordøktene, men ikke øktene med kode, i alle modusene', async () => {
    for (const modus of ['passord', 'overgang', 'kode'] as const) {
      await ok(async (tx) => {
        // Gitt før modusen ble `kode`, eller i de andre modusene.
        await tx.query(`update auth.users set encrypted_password = 'midlertidig' where id = $1`, [id.bruker])
        await tx.query(`update public.profiles set must_change_password = true where id = $1`, [id.bruker])
        // Noen logget inn med det midlertidige passordet før brukeren fullførte med kode.
        const medPassord = await nyOkt(tx, id.bruker, 'password')
        const medKode = await nyOkt(tx, id.bruker, 'otp')
        // En annen kontos passordøkt røres ikke.
        const annen = await nyOkt(tx, id.bot, 'password')
        await settModus(tx, modus)
        await somRolle(tx, 'service_role')
        await fjern(tx, id.bruker)
        await tx.query(`select set_config('role', 'postgres', true)`)
        const { rows } = await tx.query<{ p: string }>('select encrypted_password as p from auth.users where id = $1', [id.bruker])
        expect(rows[0]!.p).toBe('')
        const igjen = await tx.query<{ id: string }>('select id from auth.sessions where id = any($1)', [[medPassord, medKode, annen]])
        expect(igjen.rows.map((r) => r.id).sort()).toEqual([medKode, annen].sort())
        const nokler = await tx.query<{ s: string }>('select session_id::text as s from auth.refresh_tokens where session_id = any($1)', [[medPassord, medKode]])
        expect(nokler.rows.map((r) => r.s)).toEqual([medKode])
      })
    }
  })

  it('gjelder bare en konto som venter på oppsettet, aldri en teknisk konto', async () => {
    const uten = await isolert(async (tx) => {
      await tx.query(`update public.profiles set must_change_password = false where id = $1`, [id.bruker])
      await fjern(tx, id.bruker)
    })
    expect(uten?.code).toBe('42501')
    const teknisk = await isolert(async (tx) => {
      await tx.query(`update public.profiles set must_change_password = true where id = $1`, [id.bot])
      await fjern(tx, id.bot)
    })
    expect(teknisk?.code).toBe('42501')
  })

  it('kan bare kalles av Edge-funksjonene', async () => {
    for (const rolle of ['anon', 'authenticated']) {
      const feil = await isolert(async (tx) => {
        await tx.query(`update public.profiles set must_change_password = true where id = $1`, [id.bruker])
        await somRolle(tx, rolle, id.bruker)
        await fjern(tx, id.bruker)
      })
      expect(feil?.code, rolle).toBe('42501')
    }
  })
})

describe('ny e-postadresse', () => {
  async function endre(aktor: string, mal: string, epost: string, tx: Transaction) {
    await somRolle(tx, 'authenticated', aktor)
    const { rows } = await tx.query<{ svar: { bruker: string; epost: string; bekreftet: boolean } }>(
      'select public.endre_epost($1, $2) as svar',
      [mal, epost],
    )
    await tx.query(`select set_config('role', 'postgres', true)`)
    return rows[0]!.svar
  }

  it('en systemarkitekt gir en bruker ny adresse: Auth, identiteten og loggen, og brukeren logges ut', async () => {
    await ok(async (tx) => {
      await tx.query(`insert into auth.sessions (user_id) values ($1)`, [id.bruker])
      await tx.query(`insert into intern.epostbekreftelser (bruker_id, epost) values ($1, 'gammel@ous-hf.no')`, [id.bruker])
      const svar = await endre(id.peohol, id.bruker, ' Ola.Nordmann@Ous-HF.no ', tx)
      expect(svar).toEqual({ bruker: id.bruker, epost: 'ola.nordmann@ous-hf.no', bekreftet: false })
      const { rows } = await tx.query<{ email: string; idn: string; okter: number; bekreftelser: number }>(
        `select u.email,
                (select i.identity_data ->> 'email' from auth.identities i where i.user_id = u.id) as idn,
                (select count(*)::int from auth.sessions s where s.user_id = u.id) as okter,
                (select count(*)::int from intern.epostbekreftelser b where b.bruker_id = u.id) as bekreftelser
         from auth.users u where u.id = $1`,
        [id.bruker],
      )
      expect(rows[0]).toEqual({ email: 'ola.nordmann@ous-hf.no', idn: 'ola.nordmann@ous-hf.no', okter: 0, bekreftelser: 0 })
      const logg = await tx.query<{ aktor: string; foer: unknown; etter: unknown }>(
        `select aktor, foer, etter from public.tilgangslogg where handling = 'epost.update' and bruker_id = $1`,
        [id.bruker],
      )
      expect(logg.rows).toEqual([
        { aktor: id.peohol, foer: { epost: `bruker@${INTERN_AUTH_DOMENE}` }, etter: { epost: 'ola.nordmann@ous-hf.no' } },
      ])
      // Samme adresse igjen endrer ingenting.
      await endre(id.peohol, id.bruker, 'ola.nordmann@ous-hf.no', tx)
      const igjen = await tx.query(`select 1 from public.tilgangslogg where handling = 'epost.update' and bruker_id = $1`, [id.bruker])
      expect(igjen.rows).toHaveLength(1)
    })
  })

  it('trekker tilbake alle kodene og lenkene som er sendt til den gamle adressen, og bare for den kontoen', async () => {
    await ok(async (tx) => {
      const UBRUKT = `
        update auth.users set confirmation_token = 'k', confirmation_sent_at = now(), recovery_token = 'g',
          recovery_sent_at = now(), email_change_token_current = 'n1', email_change_token_new = 'n2',
          email_change_sent_at = now(), email_change_confirm_status = 1, reauthentication_token = 'r',
          reauthentication_sent_at = now(), phone_change_token = 't', phone_change_sent_at = now()
        where id = any($1::uuid[])`
      await tx.query(UBRUKT, [[id.bruker, id.bruker2]])
      for (const bruker of [id.bruker, id.bruker2]) {
        await tx.query(
          `insert into auth.one_time_tokens (user_id, token_type, token_hash, relates_to)
           select $1, t, md5(random()::text), (select email from auth.users where id = $1)
           from unnest(array['confirmation_token', 'recovery_token', 'email_change_token_new']) t`,
          [bruker],
        )
      }
      await tx.query(`insert into auth.flow_state (user_id) values ($1), ($2)`, [id.bruker, id.bruker2])
      await endre(id.peohol, id.bruker, 'ola.nordmann@ous-hf.no', tx)
      const flyt = await tx.query<{ user_id: string }>('select user_id from auth.flow_state')
      expect(flyt.rows).toEqual([{ user_id: id.bruker2 }])
      const ventende = `
        select (select count(*)::int from auth.one_time_tokens t where t.user_id = u.id) as koder,
               concat(u.confirmation_token, u.recovery_token, u.email_change_token_current, u.email_change_token_new,
                      u.reauthentication_token, u.phone_change_token, u.email_change) as tokener,
               num_nonnulls(u.confirmation_sent_at, u.recovery_sent_at, u.email_change_sent_at,
                            u.reauthentication_sent_at, u.phone_change_sent_at) as tidspunkter,
               u.email_change_confirm_status as status
        from auth.users u where u.id = $1`
      expect((await tx.query(ventende, [id.bruker])).rows[0]).toEqual({ koder: 0, tokener: '', tidspunkter: 0, status: 0 })
      expect((await tx.query(ventende, [id.bruker2])).rows[0]).toEqual({ koder: 3, tokener: 'kgn1n2rt', tidspunkter: 5, status: 1 })
    })
  })

  it('samme adresse lagret på nytt beholder bekreftelsen, øktene og kodene', async () => {
    await ok(async (tx) => {
      await endre(id.peohol, id.bruker, 'ola.nordmann@ous-hf.no', tx)
      await tx.query(`insert into auth.sessions (user_id) values ($1)`, [id.bruker])
      await tx.query(`insert into intern.epostbekreftelser (bruker_id, epost) values ($1, 'ola.nordmann@ous-hf.no')`, [id.bruker])
      await tx.query(`update auth.users set recovery_token = 'g' where id = $1`, [id.bruker])
      const svar = await endre(id.peohol, id.bruker, ' Ola.Nordmann@OUS-HF.no ', tx)
      expect(svar).toEqual({ bruker: id.bruker, epost: 'ola.nordmann@ous-hf.no', bekreftet: true })
      const { rows } = await tx.query<{ okter: number; token: string; logg: number }>(
        `select (select count(*)::int from auth.sessions where user_id = $1) as okter,
                (select recovery_token from auth.users where id = $1) as token,
                (select count(*)::int from public.tilgangslogg where handling = 'epost.update' and bruker_id = $1) as logg`,
        [id.bruker],
      )
      expect(rows[0]).toEqual({ okter: 1, token: 'g', logg: 1 })
    })
  })

  it('følger myndigheten for nytt passord', async () => {
    const tilfeller: [Navn, Navn, string | null][] = [
      ['peohol', 'bruker', null],
      ['peohol', 'adminkf', null],
      ['maxhag', 'bruker', null],
      ['adminkf', 'bruker', null],
      ['peohol', 'maxhag', 'En systemarkitekt kan ikke få ny e-postadresse av en annen.'],
      ['peohol', 'peohol', 'Du kan ikke endre din egen e-postadresse. Be en administrator om det.'],
      ['adminkf', 'peohol', 'En administrator eller systemarkitekt kan ikke få ny e-postadresse av deg.'],
      ['bruker', 'bruker2', 'Handlingen krever at du er administrator i et fagmiljø.'],
    ]
    for (const [aktor, mal, melding] of tilfeller) {
      const feil = await isolert((tx) => endre(id[aktor], id[mal], 'ny.adresse@helse.no', tx))
      expect([aktor, mal, feil?.message ?? null]).toEqual([aktor, mal, melding])
    }
  })

  it('avviser en ugyldig adresse og en som er i bruk', async () => {
    const ugyldig = await isolert((tx) => endre(id.peohol, id.bruker, 'ikke en adresse', tx))
    expect(ugyldig).toMatchObject({ code: '22023', message: 'Skriv inn en gyldig e-postadresse.' })
    const intern = await isolert((tx) => endre(id.peohol, id.bruker, `bruker2@${INTERN_AUTH_DOMENE}`, tx))
    expect(intern?.code).toBe('22023')
    const opptatt = await isolert(async (tx) => {
      await endre(id.peohol, id.bruker2, 'felles@ous-hf.no', tx)
      await endre(id.peohol, id.bruker, 'FELLES@ous-hf.no', tx)
    })
    expect(opptatt).toMatchObject({ code: '23505', message: 'E-postadressen er allerede i bruk.' })
  })

  it('kan ikke kalles uten innlogging', async () => {
    const feil = await isolert(async (tx) => {
      await somRolle(tx, 'anon')
      await tx.query('select public.endre_epost($1, $2)', [id.bruker, 'x@ous-hf.no'])
    })
    expect(feil?.code).toBe('42501')
  })
})

describe('medlemslista', () => {
  type Rad = { username: string; epost: string | null; epost_bekreftet: boolean; endre_epost: boolean }
  async function oversikt(tx: Transaction, aktor: string): Promise<Map<string, Rad>> {
    await somRolle(tx, 'authenticated', aktor)
    const fagmiljo = (await tx.query<{ id: string }>('select id from public.fagmiljoer where nokkel = $1', [KF])).rows[0]!.id
    const { rows } = await tx.query<Rad>('select username, epost, epost_bekreftet, endre_epost from public.medlemsoversikt($1)', [fagmiljo])
    await tx.query(`select set_config('role', 'postgres', true)`)
    return new Map(rows.map((r) => [r.username, r]))
  }

  it('viser den ekte adressen, ikke den interne, og om en kode til den har virket', async () => {
    await ok(async (tx) => {
      expect((await oversikt(tx, id.peohol)).get('bruker')).toMatchObject({ epost: null, epost_bekreftet: false })
      await tx.query(`select intern.sett_epost($1, 'ola@helse.no', false)`, [id.bruker])
      expect((await oversikt(tx, id.peohol)).get('bruker')).toMatchObject({ epost: 'ola@helse.no', epost_bekreftet: false })
      await krok(tx, hendelse(id.bruker, 'otp', ['otp'], 'ola@helse.no'))
      expect((await oversikt(tx, id.peohol)).get('bruker')).toMatchObject({ epost: 'ola@helse.no', epost_bekreftet: true })
    })
  })

  it('gir «ny e-postadresse» etter den samme myndigheten som nytt passord', async () => {
    await ok(async (tx) => {
      const sa = await oversikt(tx, id.peohol)
      expect(sa.get('bruker')?.endre_epost).toBe(true)
      expect(sa.get('maxhag')?.endre_epost).toBe(false)
      expect(sa.get('peohol')?.endre_epost).toBe(false)
      const lokal = await oversikt(tx, id.adminkf)
      expect(lokal.get('bruker')?.endre_epost).toBe(true)
      expect(lokal.get('peohol')?.endre_epost).toBe(false)
    })
  })
})

describe('nødprosedyren', () => {
  it('gir en systemarkitekt ny adresse fra SQL-editoren, med grunnen i loggen', async () => {
    await ok(async (tx) => {
      const { rows } = await tx.query<{ epost: string }>(
        `select intern.nodendre_epost('PEOHOL', 'peohol@ous-hf.no', 'Mistet tilgangen til postkassen') as epost`,
      )
      expect(rows[0]!.epost).toBe('peohol@ous-hf.no')
      const logg = await tx.query<{ grunn: string; aktor: string | null }>(
        `select grunn, aktor from public.tilgangslogg where handling = 'epost.update' and bruker_id = $1`,
        [id.peohol],
      )
      expect(logg.rows).toEqual([{ grunn: 'Nødprosedyre: Mistet tilgangen til postkassen', aktor: null }])
    })
    const utenGrunn = await isolert((tx) => tx.query(`select intern.nodendre_epost('peohol', 'peohol@ous-hf.no', ' ')`))
    expect(utenGrunn?.code).toBe('22023')
  })

  it('kan ikke kalles fra appen eller Edge-funksjonene', async () => {
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const feil = await isolert(async (tx) => {
        await somRolle(tx, rolle, rolle === 'authenticated' ? id.peohol : undefined)
        await tx.query(`select intern.nodendre_epost('bruker', 'x@ous-hf.no', 'grunn')`)
      })
      expect(feil?.code).toBe('42501')
    }
  })
})

describe('ny konto med ekte adresse', () => {
  async function klarer(tx: Transaction, aktor: string, brukernavn: string, epost: string) {
    await somRolle(tx, 'service_role')
    const fagmiljo = (await tx.query<{ id: string }>('select id from public.fagmiljoer where nokkel = $1', [KF])).rows[0]!.id
    await tx.query('select public.kontooperasjon_klarer_konto($1, $2, $3, $4)', [aktor, brukernavn, fagmiljo, epost])
    await tx.query(`select set_config('role', 'postgres', true)`)
  }

  it('blir til med brukernavnet fra reservasjonen og medlemskap i fagmiljøet', async () => {
    await ok(async (tx) => {
      await klarer(tx, id.adminkf, 'kari', 'Kari.Nordmann@helse.no')
      const { rows } = await tx.query<{ id: string }>(`insert into auth.users (email) values ('kari.nordmann@helse.no') returning id`)
      const profil = await tx.query<{ username: string; medlem: boolean }>(
        `select p.username, exists (select 1 from public.medlemskap m where m.bruker_id = p.id and m.status = 'aktiv') as medlem
         from public.profiles p where p.id = $1`,
        [rows[0]!.id],
      )
      expect(profil.rows[0]).toEqual({ username: 'kari', medlem: true })
    })
  })

  it('blir ikke til uten reservasjon, eller med en annen adresse enn den reserverte', async () => {
    const uten = await isolert((tx) => tx.query(`insert into auth.users (email) values ('ingen@helse.no')`))
    expect(uten).toMatchObject({ code: '42501', message: 'Nanomol er lukket. Kontoer opprettes bare av en administrator.' })
    const annen = await isolert(async (tx) => {
      await klarer(tx, id.adminkf, 'kari', 'kari@helse.no')
      await tx.query(`insert into auth.users (email) values ('noen.andre@helse.no')`)
    })
    expect(annen?.code).toBe('42501')
    // Den interne adressen gir ikke en konto reservert for en ekte adresse.
    const intern = await isolert(async (tx) => {
      await klarer(tx, id.adminkf, 'kari', 'kari@helse.no')
      await tx.query(`insert into auth.users (email) values ($1)`, [`kari@${INTERN_AUTH_DOMENE}`])
    })
    expect(intern?.code).toBe('42501')
  })

  it('avviser en adresse som alt er i bruk eller reservert for et annet brukernavn', async () => {
    const opptatt = await isolert(async (tx) => {
      await tx.query(`select set_config('nanomol.epostendring', $1, true)`, [id.bruker])
      await tx.query(`update auth.users set email = 'tatt@helse.no' where id = $1`, [id.bruker])
      await klarer(tx, id.adminkf, 'kari', 'tatt@helse.no')
    })
    expect(opptatt).toMatchObject({ code: '23505', message: 'E-postadressen er allerede i bruk.' })
    const reservert = await isolert(async (tx) => {
      await klarer(tx, id.adminkf, 'kari', 'kari@helse.no')
      await klarer(tx, id.adminkf, 'kari2', 'kari@helse.no')
    })
    expect(reservert?.code).toBe('23505')
    const ugyldig = await isolert((tx) => klarer(tx, id.adminkf, 'kari', 'kari'))
    expect(ugyldig?.code).toBe('22023')
  })

  it('reservasjonen kan fortsatt skrives direkte av Edge-funksjonene og oppstartsskriptet', async () => {
    await ok(async (tx) => {
      await somRolle(tx, 'service_role')
      await tx.query(`insert into public.kontoreservasjoner (username, reservert_kl) values ('kari', now())
        on conflict (username) do update set reservert_kl = excluded.reservert_kl`)
      await tx.query(`update public.kontoreservasjoner set epost = 'kari@helse.no' where username = 'kari'`)
    })
  })

  it('kan bare klareres av Edge-funksjonene', async () => {
    const feil = await isolert(async (tx) => {
      await somRolle(tx, 'authenticated', id.peohol)
      await tx.query('select public.kontooperasjon_klarer_konto($1, $2, null, $3)', [id.peohol, 'kari', 'kari@helse.no'])
    })
    expect(feil?.code).toBe('42501')
  })
})
