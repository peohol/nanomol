/**
 * Tilgangsnøklene (passkeys), piloten for systemarkitektene (#736,
 * docs/tilgangsnokler.md): databasedelen.
 *
 * Piloten, kroken før hvert tilgangstoken, åpningen for en ny nøkkel og
 * vaktene på Auths egne tabeller (`auth.webauthn_challenges` og
 * `auth.webauthn_credentials`), kjørt med rollene Auth og nettleseren har.
 * Hvert tilfelle kjøres i en transaksjon som rulles tilbake. Selve
 * WebAuthn-kontrollen (utfordringen, domenet, signaturen) gjør Supabase
 * Auth; den prøves mot ekte Auth og en virtuell nøkkel i det lokale
 * testmiljøet (`src/__tests__/qa/tilgangsnokkelflyt.ts`).
 */
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FERSK_INNLOGGING_MINUTTER, NOKKELAPNING_MINUTTER } from '@delt/tilgangsnokkel'
import { feilFra, nyDatabase, opprettBruker } from './hjelp/testdatabase'

type Navn = 'peohol' | 'maxhag' | 'adminkf' | 'bruker' | 'bot' | 'utestengt'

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
  id.bot = await konto('bot', 'user', true)
  id.utestengt = await konto('utestengt')
  await db.query(`insert into intern.tekniske_kontoer (bruker_id, formaal) values ($1, 'Syntetisk teknisk konto i testen.')`, [id.bot])
  await db.query(`select set_config('ousfar.tilgangsgrunn', 'Test: avsluttet medlemskap', false)`)
  await db.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1`, [id.utestengt])
  await db.query(`select set_config('ousfar.tilgangsgrunn', '', false)`)
  // Postkassene er bekreftet med en kode, som etter den første innloggingen.
  await db.query(`insert into intern.epostbekreftelser (bruker_id, epost) select u.id, lower(u.email) from auth.users u`)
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
async function ok(arbeid: (tx: Transaction) => Promise<unknown>): Promise<void> {
  expect(await isolert(arbeid)).toBeNull()
}

async function settPilot(tx: Transaction, paa: boolean): Promise<void> {
  await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: piloten', true)`)
  await tx.query('update intern.tilgangsnokkel_pilot set paa = $1', [paa])
  await tx.query(`select set_config('ousfar.tilgangsgrunn', '', true)`)
}

/** Meldingen fra vaktene, så testene ser at det er dem som stopper (ikke en manglende rettighet). */
const VAKTAVSLAG = 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.'

const naa = () => Math.floor(Date.now() / 1000)

/** Måtene økten er startet på, med tidspunktet i sekunder siden 1970. */
type Amr = [metode: string, tidspunkt: number][]

/** Økten i kravene når ingen annen er oppgitt. */
const OKT = '00000000-0000-4000-8000-0000000000a1'

async function som(tx: Transaction, rolle: string, sub?: string, amr: Amr = [], okt = OKT): Promise<void> {
  await tx.query(`select set_config('role', $1, true)`, [rolle])
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify(sub ? { sub, role: rolle, session_id: okt, amr: amr.map(([method, timestamp]) => ({ method, timestamp })) } : { role: rolle }),
  ])
}

async function somPostgres(tx: Transaction): Promise<void> {
  await tx.query(`select set_config('role', 'postgres', true)`)
  await tx.query(`select set_config('request.jwt.claims', '', true)`)
}

async function adresse(tx: Transaction, bruker: string): Promise<string> {
  const { rows } = await tx.query<{ epost: string }>('select lower(email) as epost from auth.users where id = $1', [bruker])
  return rows[0]!.epost
}

/** Kroken som Auth kaller den: med metoden og `amr` i kravene. */
async function krok(tx: Transaction, bruker: string, metode: string, amr: string[]): Promise<Record<string, unknown>> {
  const epost = await adresse(tx, bruker)
  if (metode === 'otp') {
    // Det Auth gjør når en kode brukes (som i engangskode.test.ts).
    await tx.query(`update auth.users set recovery_token = 'hash', recovery_sent_at = now() - interval '1 minute' where id = $1`, [bruker])
    await tx.query(`update auth.users set recovery_token = '' where id = $1`, [bruker])
  }
  await som(tx, 'supabase_auth_admin')
  const h = {
    user_id: bruker,
    authentication_method: metode,
    claims: { sub: bruker, email: epost, role: 'authenticated', aal: 'aal1', amr: amr.map((method) => ({ method, timestamp: naa() })) },
  }
  const { rows } = await tx.query<{ svar: Record<string, unknown> }>('select public.tilgangstoken_hook($1) as svar', [JSON.stringify(h)])
  await somPostgres(tx)
  return rows[0]!.svar
}

const avvist = (svar: Record<string, unknown>) => (svar.error as { http_code?: number } | undefined)?.http_code ?? null

/** Åpner registreringen som brukeren selv, gjennom API-et. */
async function apne(tx: Transaction, bruker: string, amr: Amr = [['otp', naa()]]): Promise<string> {
  await som(tx, 'authenticated', bruker, amr)
  const { rows } = await tx.query<{ utloper: string }>('select public.apne_nokkelregistrering() as utloper')
  await somPostgres(tx)
  return rows[0]!.utloper
}

/**
 * Det Auth gjør når en ny nøkkel lages: først utfordringen, så nøkkelen. Auth
 * skriver som eieren av tabellene, uten krav fra noen innlogget; vaktene
 * gjelder uansett hvem som skriver.
 */
async function nyUtfordring(tx: Transaction, bruker: string | null, type = 'registration'): Promise<string> {
  await somPostgres(tx)
  const { rows } = await tx.query<{ id: string }>('insert into auth.webauthn_challenges (user_id, challenge_type) values ($1, $2) returning id', [bruker, type])
  return rows[0]!.id
}

/** Auth bruker opp utfordringen når svaret fra enheten kommer, før nøkkelen lagres. */
async function brukOpp(tx: Transaction, utfordring: string): Promise<void> {
  await tx.query('delete from auth.webauthn_challenges where id = $1', [utfordring])
}

/** Bare lagringen av nøkkelen, uten utfordringen foran (som et kall utenom Auths flyt). */
async function lagreNokkel(tx: Transaction, bruker: string, navn = 'iCloud Keychain'): Promise<string> {
  await somPostgres(tx)
  const { rows } = await tx.query<{ id: string }>(
    'insert into auth.webauthn_credentials (user_id, friendly_name) values ($1, $2) returning id',
    [bruker, navn],
  )
  return rows[0]!.id
}

/** Hele registreringen slik Auth gjør den: utfordringen, svaret som bruker den opp, og nøkkelen. */
async function nyNokkel(tx: Transaction, bruker: string, navn = 'iCloud Keychain'): Promise<string> {
  await brukOpp(tx, await nyUtfordring(tx, bruker))
  return lagreNokkel(tx, bruker, navn)
}

async function antallNokler(tx: Transaction, bruker: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from auth.webauthn_credentials where user_id = $1', [bruker])
  return rows[0]!.n
}

describe('piloten', () => {
  it('står av, og innloggingssiden kan lese det uten innlogging', async () => {
    await ok(async (tx) => {
      await som(tx, 'anon')
      const { rows } = await tx.query<{ paa: boolean }>('select public.tilgangsnokkel_pilot() as paa')
      expect(rows[0]!.paa).toBe(false)
    })
  })

  it('føres i tilgangsloggen når den endres, og kan ikke slettes', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const { rows } = await tx.query<{ foer: unknown; etter: unknown; grunn: string }>(
        `select foer, etter, grunn from public.tilgangslogg where handling = 'tilgangsnokkel_pilot.update' order by id desc limit 1`,
      )
      expect(rows[0]).toEqual({ foer: { paa: false }, etter: { paa: true }, grunn: 'Test: piloten' })
    })
    expect((await isolert((tx) => tx.query('delete from intern.tilgangsnokkel_pilot')))?.code).toBe('42501')
    expect(await isolert((tx) => tx.query('insert into intern.tilgangsnokkel_pilot (id, paa) values (true, true)'))).not.toBeNull()
  })

  it('er utenfor rekkevidde for nettleseren', async () => {
    for (const sql of ['update intern.tilgangsnokkel_pilot set paa = true', 'select * from intern.nokkelregistreringer']) {
      const feil = await isolert(async (tx) => {
        await som(tx, 'authenticated', id.peohol)
        await tx.query(sql)
      })
      expect(feil?.code, sql).toBe('42501')
    }
  })

  it('gjelder bare systemarkitektene, ikke de tekniske kontoene, og bare når den står på', async () => {
    const kan = async (tx: Transaction, bruker: string) => {
      await som(tx, 'authenticated', bruker)
      const { rows } = await tx.query<{ kan: boolean }>('select public.kan_bruke_tilgangsnokler() as kan')
      await somPostgres(tx)
      return rows[0]!.kan
    }
    await ok(async (tx) => {
      expect(await kan(tx, id.peohol)).toBe(false)
      await settPilot(tx, true)
      expect(await kan(tx, id.peohol)).toBe(true)
      expect(await kan(tx, id.maxhag)).toBe(true)
      expect(await kan(tx, id.adminkf)).toBe(false)
      expect(await kan(tx, id.bruker)).toBe(false)
      expect(await kan(tx, id.bot)).toBe(false)
    })
    // Uten aktivt medlemskap: nei, som de andre funksjonene om den innloggede selv.
    await ok(async (tx) => {
      await settPilot(tx, true)
      expect(await kan(tx, id.utestengt)).toBe(false)
    })
  })
})

describe('kroken', () => {
  it('avviser tilgangsnøkkel så lenge piloten står av, også for systemarkitektene', async () => {
    await ok(async (tx) => {
      expect(avvist(await krok(tx, id.peohol, 'passkey', ['passkey']))).toBe(403)
      expect(avvist(await krok(tx, id.peohol, 'token_refresh', ['passkey']))).toBe(403)
    })
  })

  it('slipper tilgangsnøkkel gjennom for systemarkitektene når piloten står på, i alle modusene', async () => {
    for (const modus of ['passord', 'overgang', 'kode']) {
      await ok(async (tx) => {
        await settPilot(tx, true)
        await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: modus', true)`)
        await tx.query('update intern.innloggingsmodus set modus = $1', [modus])
        for (const bruker of [id.peohol, id.maxhag]) {
          expect(avvist(await krok(tx, bruker, 'passkey', ['passkey'])), modus).toBeNull()
          expect(avvist(await krok(tx, bruker, 'token_refresh', ['passkey'])), modus).toBeNull()
        }
      })
    }
  })

  it('avviser tilgangsnøkkel for alle andre, også de tekniske kontoene', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      for (const bruker of [id.adminkf, id.bruker, id.bot, id.utestengt]) {
        expect(avvist(await krok(tx, bruker, 'passkey', ['passkey']))).toBe(403)
        expect(avvist(await krok(tx, bruker, 'token_refresh', ['passkey']))).toBe(403)
      }
    })
  })

  it('fornyer ikke en nøkkeløkt når piloten slås av eller systemarkitektrollen er tilbakekalt', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      expect(avvist(await krok(tx, id.maxhag, 'token_refresh', ['passkey']))).toBeNull()
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: tilbakekalt', true)`)
      await tx.query(`update public.systemroller set tilbakekalt_kl = now() where bruker_id = $1`, [id.maxhag])
      expect(avvist(await krok(tx, id.maxhag, 'token_refresh', ['passkey']))).toBe(403)
      // Kode og passord som før.
      expect(avvist(await krok(tx, id.maxhag, 'otp', ['otp']))).toBeNull()
      expect(avvist(await krok(tx, id.peohol, 'token_refresh', ['passkey']))).toBeNull()
      await settPilot(tx, false)
      expect(avvist(await krok(tx, id.peohol, 'token_refresh', ['passkey']))).toBe(403)
      expect(avvist(await krok(tx, id.peohol, 'token_refresh', ['otp']))).toBeNull()
    })
  })

  it('regner en systemarkitekt som aktiv også uten medlemskap; nøklene stenges ved at rollen trekkes tilbake', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: avsluttet medlemskap', true)`)
      await tx.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1`, [id.maxhag])
      expect(avvist(await krok(tx, id.maxhag, 'passkey', ['passkey']))).toBeNull()
      await tx.query(`update public.systemroller set tilbakekalt_kl = now() where bruker_id = $1`, [id.maxhag])
      expect(avvist(await krok(tx, id.maxhag, 'passkey', ['passkey']))).toBe(403)
      expect(avvist(await krok(tx, id.maxhag, 'token_refresh', ['passkey']))).toBe(403)
    })
  })

  it('lar engangskoden, passordet og avvisningene ellers stå som før', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      expect(avvist(await krok(tx, id.bruker, 'otp', ['otp']))).toBeNull()
      expect(avvist(await krok(tx, id.bruker, 'password', ['password']))).toBeNull()
      for (const metode of ['magiclink', 'recovery', 'invite', 'email_change', 'oauth', 'webauthn', 'sso/saml']) {
        expect(avvist(await krok(tx, id.peohol, metode, [metode])), metode).toBe(403)
      }
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: modus', true)`)
      await tx.query(`update intern.innloggingsmodus set modus = 'kode'`)
      // Passord avvises for mennesker i modus kode, også systemarkitektene med nøkkel.
      expect(avvist(await krok(tx, id.peohol, 'password', ['password']))).toBe(403)
      expect(avvist(await krok(tx, id.peohol, 'token_refresh', ['passkey', 'password']))).toBe(403)
    })
  })
})

describe('åpningen for en ny nøkkel', () => {
  const kode = (forMinutter: number): Amr => [['otp', naa() - forMinutter * 60]]

  it('krever piloten, systemarkitekt og aktivt medlemskap', async () => {
    expect((await isolert((tx) => apne(tx, id.peohol)))?.code).toBe('42501')
    for (const bruker of [id.adminkf, id.bruker, id.bot, id.utestengt]) {
      const feil = await isolert(async (tx) => {
        await settPilot(tx, true)
        await apne(tx, bruker)
      })
      expect(feil?.code).toBe('42501')
    }
  })

  it(`krever en innlogging med kode eller nøkkel de siste ${FERSK_INNLOGGING_MINUTTER} minuttene`, async () => {
    const forsok = (amr: Amr) =>
      isolert(async (tx) => {
        await settPilot(tx, true)
        await apne(tx, id.peohol, amr)
      })
    expect(await forsok(kode(1))).toBeNull()
    expect(await forsok(kode(FERSK_INNLOGGING_MINUTTER - 1))).toBeNull()
    expect(await forsok([['passkey', naa() - 60]])).toBeNull()
    expect((await forsok(kode(FERSK_INNLOGGING_MINUTTER + 1)))?.code).toBe('28000')
    expect((await forsok([['password', naa()]]))?.code).toBe('28000')
    expect((await forsok([]))?.code).toBe('28000')
  })

  it('krever at postkassen er bekreftet med en kode', async () => {
    const feil = await isolert(async (tx) => {
      await settPilot(tx, true)
      await tx.query('delete from intern.epostbekreftelser where bruker_id = $1', [id.peohol])
      await apne(tx, id.peohol)
    })
    expect(feil?.code).toBe('28000')
  })

  it(`står i ${NOKKELAPNING_MINUTTER} minutter, som frister i databasen og appen er enige om`, async () => {
    await ok(async (tx) => {
      const { rows } = await tx.query<{ fersk: number; apen: number }>(
        `select extract(epoch from fersk)::int as fersk, extract(epoch from apen)::int as apen from intern.nokkelregistrering_frister()`,
      )
      expect(rows[0]).toEqual({ fersk: FERSK_INNLOGGING_MINUTTER * 60, apen: NOKKELAPNING_MINUTTER * 60 })
      await settPilot(tx, true)
      const utloper = new Date(await apne(tx, id.peohol)).getTime()
      expect(Math.abs(utloper - Date.now() - NOKKELAPNING_MINUTTER * 60_000)).toBeLessThan(60_000)
    })
  })
})

describe('vaktene på Auths tabeller', () => {
  it('stopper utfordringen til en ny nøkkel uten åpning, og slipper innloggingens', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await nyUtfordring(tx, null, 'authentication')
    })
    expect((await isolert((tx) => nyUtfordring(tx, id.peohol)))?.message).toBe(VAKTAVSLAG)
    const utenPilot = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await settPilot(tx, false)
      await nyUtfordring(tx, id.peohol)
    })
    expect(utenPilot?.message).toBe(VAKTAVSLAG)
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
    })
    // Registrering av en ny konto med nøkkel finnes ikke i Nanomol.
    const registrering = await isolert(async (tx) => {
      await settPilot(tx, true)
      await nyUtfordring(tx, null, 'signup')
    })
    expect(registrering?.message).toBe(VAKTAVSLAG)
  })

  it('lagrer en nøkkel bare med en åpning, og bruker den opp', async () => {
    expect((await isolert((tx) => nyNokkel(tx, id.peohol)))?.message).toBe(VAKTAVSLAG)
    const brukt = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyNokkel(tx, id.peohol)
      expect(await antallNokler(tx, id.peohol)).toBe(1)
      await nyNokkel(tx, id.peohol, 'Andre')
    })
    expect(brukt?.message).toBe(VAKTAVSLAG)
    // En ny åpning gir én nøkkel til: flere nøkler per konto.
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyNokkel(tx, id.peohol)
      await apne(tx, id.peohol)
      await nyNokkel(tx, id.peohol, 'YubiKey')
      expect(await antallNokler(tx, id.peohol)).toBe(2)
    })
  })

  it('gir én utfordring per åpning, så en annen økt ikke kan hente sin egen', async () => {
    const andre = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
    })
    expect(andre?.message).toBe(VAKTAVSLAG)
    // En ny åpning erstatter den forrige.
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
    })
  })

  it('lagrer nøkkelen bare når nettopp den bundne utfordringen er brukt opp', async () => {
    // Utfordringen står fortsatt: svaret er ikke kontrollert av Auth.
    const ubrukt = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
      await lagreNokkel(tx, id.peohol)
    })
    expect(ubrukt?.message).toBe(VAKTAVSLAG)
    // En eldre utfordring (fra en åpning som er erstattet) gir ingenting.
    const eldre = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      const gammel = await nyUtfordring(tx, id.peohol)
      await apne(tx, id.peohol)
      await nyUtfordring(tx, id.peohol)
      await brukOpp(tx, gammel)
      await lagreNokkel(tx, id.peohol)
    })
    expect(eldre?.message).toBe(VAKTAVSLAG)
    // Åpningen uten utfordring gir ingen nøkkel.
    const utenUtfordring = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await lagreNokkel(tx, id.peohol)
    })
    expect(utenUtfordring?.message).toBe(VAKTAVSLAG)
  })

  it('lar ikke en utfordring hentes etter fristen', async () => {
    const feil = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await tx.query(`update intern.nokkelregistreringer set utloper_kl = now() - interval '1 second'`)
      await nyUtfordring(tx, id.peohol)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })

  it('godtar ikke en utløpt åpning, en åpning for en annen konto eller en konto utenfor piloten', async () => {
    const utlopt = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await tx.query(`update intern.nokkelregistreringer set utloper_kl = now() - interval '1 second'`)
      await nyNokkel(tx, id.peohol)
    })
    expect(utlopt?.message).toBe(VAKTAVSLAG)
    const annen = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await nyNokkel(tx, id.maxhag)
    })
    expect(annen?.message).toBe(VAKTAVSLAG)
    const tilbakekalt = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.maxhag)
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: tilbakekalt', true)`)
      await tx.query(`update public.systemroller set tilbakekalt_kl = now() where bruker_id = $1`, [id.maxhag])
      await nyNokkel(tx, id.maxhag)
    })
    expect(tilbakekalt?.message).toBe(VAKTAVSLAG)
  })

  it('forsvinner med kontoen når den slettes, og fjerningen føres i loggen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.maxhag)
      await nyNokkel(tx, id.maxhag)
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: konto slettet', true)`)
      await tx.query('delete from auth.users where id = $1', [id.maxhag])
      expect(await antallNokler(tx, id.maxhag)).toBe(0)
      const { rows } = await tx.query<{ n: number }>(
        `select count(*)::int as n from public.tilgangslogg where bruker_id = $1 and handling = 'tilgangsnokkel.delete'`,
        [id.maxhag],
      )
      expect(rows[0]!.n).toBe(1)
    })
  })

  it('fører ny og fjernet nøkkel i tilgangsloggen, uten selve nøkkelen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      const nokkel = await nyNokkel(tx, id.peohol, 'Google Password Manager')
      await tx.query('delete from auth.webauthn_credentials where id = $1', [nokkel])
      const { rows } = await tx.query<{ aktor: string | null; handling: string; bruker_id: string; grunn: string; foer: unknown; etter: unknown }>(
        `select aktor, handling, bruker_id, grunn, foer, etter from public.tilgangslogg
         where handling like 'tilgangsnokkel.%' order by id`,
      )
      const beskrivelse = { id: nokkel, navn: 'Google Password Manager', aaguid: null }
      expect(rows).toEqual([
        // Med økten som bestod ferskhetskravet.
        { aktor: id.peohol, handling: 'tilgangsnokkel.insert', bruker_id: id.peohol, grunn: 'Ny tilgangsnøkkel', foer: null, etter: { ...beskrivelse, okt: OKT } },
        { aktor: null, handling: 'tilgangsnokkel.delete', bruker_id: id.peohol, grunn: 'Fjernet gjennom Supabase Auth', foer: beskrivelse, etter: null },
      ])
      expect(JSON.stringify(rows)).not.toMatch(/public_key|credential_id/)
    })
  })

  it('fjerner nøklene og åpningen når kontoen får en ny e-postadresse, og loggfører det', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.maxhag)
      await nyNokkel(tx, id.maxhag)
      await apne(tx, id.maxhag)
      await tx.query(`select intern.sett_epost($1, 'maxhag@ous-hf.no', true)`, [id.maxhag])
      expect(await antallNokler(tx, id.maxhag)).toBe(0)
      const { rows: apninger } = await tx.query('select 1 from intern.nokkelregistreringer where bruker_id = $1', [id.maxhag])
      expect(apninger).toEqual([])
      const { rows } = await tx.query<{ handling: string; grunn: string | null }>(
        `select handling, grunn from public.tilgangslogg where bruker_id = $1 and handling in ('tilgangsnokkel.delete', 'epost.update') order by id`,
        [id.maxhag],
      )
      // Grunnen gjelder bare nøklene; adresseendringen beholder sin egen.
      expect(rows).toEqual([
        { handling: 'tilgangsnokkel.delete', grunn: 'Ny e-postadresse' },
        { handling: 'epost.update', grunn: null },
      ])
    })
  })

  it('lar en nøkkel som er lagt til før en adresseendring, ikke overleve den, også når åpningen ble gitt for den gamle adressen', async () => {
    const feil = await isolert(async (tx) => {
      await settPilot(tx, true)
      await apne(tx, id.peohol)
      await tx.query(`select intern.sett_epost($1, 'peohol@ous-hf.no', true)`, [id.peohol])
      await nyNokkel(tx, id.peohol)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })
})
