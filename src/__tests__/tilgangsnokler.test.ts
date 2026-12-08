/**
 * Tilgangsnøklene (passkeys) for systemarkitektene (#736) og, når de er
 * åpnet for alle, for alle aktive medlemmer (#779; docs/tilgangsnokler.md):
 * databasedelen.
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
import { adresse, isolering, naa, nyOkt, som, somInnlogget, somPostgres, type Amr, type Innlogget } from './hjelp/okter'
import { feilFra, nyDatabase, opprettBruker } from './hjelp/testdatabase'

type Navn = 'peohol' | 'maxhag' | 'adminkf' | 'bruker' | 'bot' | 'utestengt'

let db: PGlite
const id = {} as Record<Navn, string>
/** Bryterne og loggføringen slik migrasjonene etterlater dem, før testene styrer dem selv. */
let etterMigrasjonene: { paa: boolean; grunn: string | null; alle_medlemmer: boolean; alle_grunn: string | null }

beforeAll(async () => {
  db = await nyDatabase()
  const sisteGrunn = (bryter: string) =>
    `(select grunn from public.tilgangslogg where handling = 'tilgangsnokkel_pilot.update' and (etter ->> '${bryter}') is distinct from (foer ->> '${bryter}') order by id desc limit 1)`
  const { rows } = await db.query<typeof etterMigrasjonene>(
    `select p.paa, ${sisteGrunn('paa')} as grunn, p.alle_medlemmer, ${sisteGrunn('alle_medlemmer')} as alle_grunn
     from intern.tilgangsnokkel_pilot p`,
  )
  etterMigrasjonene = rows[0]!
  // Testene slår piloten på, og åpner for alle, der de trenger det.
  await db.query(`select set_config('ousfar.tilgangsgrunn', 'Test: piloten av', false)`)
  await db.query('update intern.tilgangsnokkel_pilot set paa = false, mobilinnlogging = false, alle_medlemmer = false')
  await db.query(`select set_config('ousfar.tilgangsgrunn', '', false)`)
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

const { isolert, ok } = isolering(() => db)


/** Prøver arbeidet i et lagringspunkt i transaksjonen, så den fortsetter etter en feil. Gir feilen, eller `null`. */
async function iLagringspunkt(tx: Transaction, arbeid: () => Promise<unknown>) {
  await tx.query('savepoint forsok')
  const feil = await feilFra(arbeid)
  await tx.query(feil ? 'rollback to savepoint forsok' : 'release savepoint forsok')
  await somPostgres(tx)
  return feil
}

async function settPilot(tx: Transaction, paa: boolean, alle_medlemmer?: boolean): Promise<void> {
  await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: piloten', true)`)
  await tx.query('update intern.tilgangsnokkel_pilot set paa = $1, alle_medlemmer = coalesce($2, alle_medlemmer)', [paa, alle_medlemmer ?? null])
  await tx.query(`select set_config('ousfar.tilgangsgrunn', '', true)`)
}

/** Piloten på og åpnet for alle aktive medlemmer (#779). */
const forAlle = (tx: Transaction) => settPilot(tx, true, true)

async function avsluttMedlemskap(tx: Transaction, bruker: string): Promise<void> {
  await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: avsluttet medlemskap', true)`)
  await tx.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1`, [bruker])
}

/** Meldingen fra vaktene, så testene ser at det er dem som stopper (ikke en manglende rettighet). */
const VAKTAVSLAG = 'En ny tilgangsnøkkel krever en fersk innlogging i Nanomol.'



async function okter(tx: Transaction, bruker: string): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>('select id from auth.sessions where user_id = $1 order by id', [bruker])
  return rows.map((r) => r.id)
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


/** En fersk innlogging med engangskode, i en ny økt. */
async function fersk(tx: Transaction, bruker: string): Promise<Innlogget> {
  return { bruker, okt: await nyOkt(tx, bruker), amr: [['otp', naa()]] }
}


/** Åpner registreringen som den innloggede, gjennom API-et. Gir når åpningen utløper. */
async function apne(tx: Transaction, hvem: Innlogget): Promise<string> {
  await somInnlogget(tx, hvem)
  const { rows } = await tx.query<{ utloper: string }>('select public.apne_nokkelregistrering() as utloper')
  await somPostgres(tx)
  return rows[0]!.utloper
}

/** Den innloggede godkjenner nøkkelen (ID-en, base64url) for utfordringen. */
async function godkjenn(tx: Transaction, hvem: Innlogget, utfordring: string, nokkel: string): Promise<void> {
  await somInnlogget(tx, hvem)
  await tx.query('select public.godkjenn_tilgangsnokkel($1, $2)', [utfordring, nokkel])
  await somPostgres(tx)
}

/**
 * Det Auth gjør når en ny nøkkel lages: utfordringen, så (etter enheten)
 * bruker den opp utfordringen og lagrer nøkkelen. Auth skriver som eieren av
 * tabellene, uten krav fra noen innlogget; vaktene gjelder uansett hvem som
 * skriver.
 */
async function nyUtfordring(tx: Transaction, bruker: string | null, type = 'registration'): Promise<string> {
  await somPostgres(tx)
  const { rows } = await tx.query<{ id: string }>('insert into auth.webauthn_challenges (user_id, challenge_type) values ($1, $2) returning id', [bruker, type])
  return rows[0]!.id
}

async function brukOpp(tx: Transaction, utfordring: string): Promise<void> {
  await tx.query('delete from auth.webauthn_challenges where id = $1', [utfordring])
}

/** En nøkkel-ID slik enheten lager den: tilfeldige byte, og base64url slik nettleseren viser dem. */
function nokkelId(): { tekst: string; byte: Buffer } {
  const byte = Buffer.from(Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)))
  return { tekst: byte.toString('base64url'), byte }
}

/** Auth lagrer nøkkelen (etter at svaret er kontrollert). */
async function lagreNokkel(tx: Transaction, bruker: string, id: Buffer = nokkelId().byte, navn = 'iCloud Keychain'): Promise<string> {
  await somPostgres(tx)
  const { rows } = await tx.query<{ id: string }>(
    'insert into auth.webauthn_credentials (user_id, credential_id, friendly_name) values ($1, $2, $3) returning id',
    [bruker, id, navn],
  )
  return rows[0]!.id
}

/** Hele registreringen slik appen og Auth gjør den, for den innloggede. */
async function nyNokkel(tx: Transaction, hvem: Innlogget, navn = 'iCloud Keychain'): Promise<string> {
  await apne(tx, hvem)
  const utfordring = await nyUtfordring(tx, hvem.bruker)
  const id = nokkelId()
  await godkjenn(tx, hvem, utfordring, id.tekst)
  await brukOpp(tx, utfordring)
  return lagreNokkel(tx, hvem.bruker, id.byte, navn)
}

async function antallNokler(tx: Transaction, bruker: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from auth.webauthn_credentials where user_id = $1', [bruker])
  return rows[0]!.n
}

describe('piloten', () => {
  it('står på og er åpnet for alle etter Peders ja (#736, #779), med grunnene i tilgangsloggen', () => {
    expect(etterMigrasjonene).toEqual({
      paa: true,
      grunn: 'Piloten med tilgangsnøkler slås på (#736, Peders ja 07.12.2026)',
      alle_medlemmer: true,
      alle_grunn: 'Tilgangsnøkler og innlogging med mobilen åpnes for alle medarbeiderne (#779, Peders ja 08.12.2026)',
    })
  })

  it('kan leses av innloggingssiden uten innlogging', async () => {
    for (const paa of [false, true]) {
      await ok(async (tx) => {
        await settPilot(tx, paa)
        await som(tx, 'anon')
        const { rows } = await tx.query<{ paa: boolean }>('select public.tilgangsnokkel_pilot() as paa')
        expect(rows[0]!.paa).toBe(paa)
      })
    }
  })

  it('føres i tilgangsloggen når den endres, og kan ikke slettes', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const { rows } = await tx.query<{ foer: unknown; etter: unknown; grunn: string }>(
        `select foer, etter, grunn from public.tilgangslogg where handling = 'tilgangsnokkel_pilot.update' order by id desc limit 1`,
      )
      expect(rows[0]).toEqual({
        foer: { paa: false, mobilinnlogging: false, alle_medlemmer: false },
        etter: { paa: true, mobilinnlogging: false, alle_medlemmer: false },
        grunn: 'Test: piloten',
      })
    })
    expect((await isolert((tx) => tx.query('delete from intern.tilgangsnokkel_pilot')))?.code).toBe('42501')
    expect(await isolert((tx) => tx.query('insert into intern.tilgangsnokkel_pilot (id, paa) values (true, true)'))).not.toBeNull()
  })

  it('er utenfor rekkevidde for nettleseren', async () => {
    for (const sql of [
      'update intern.tilgangsnokkel_pilot set paa = true',
      'select * from intern.nokkelregistreringer',
      'select * from intern.nokkelgodkjenninger',
      `select intern.fjern_tilgangsnokler(gen_random_uuid(), 'Test')`,
    ]) {
      const feil = await isolert(async (tx) => {
        await som(tx, 'authenticated', { sub: id.peohol })
        await tx.query(sql)
      })
      expect(feil?.code, sql).toBe('42501')
    }
  })

  it('gjelder bare systemarkitektene, ikke de tekniske kontoene, og bare når den står på', async () => {
    const kan = async (tx: Transaction, bruker: string) => {
      await som(tx, 'authenticated', { sub: bruker })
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

  it('gjelder alle aktive medlemmer når den er åpnet for alle (#779), fortsatt ikke de tekniske kontoene', async () => {
    const kan = async (tx: Transaction, bruker: string) => {
      await som(tx, 'authenticated', { sub: bruker })
      const { rows } = await tx.query<{ kan: boolean }>('select public.kan_bruke_tilgangsnokler() as kan')
      await somPostgres(tx)
      return rows[0]!.kan
    }
    await ok(async (tx) => {
      await settPilot(tx, false, true)
      expect(await kan(tx, id.bruker)).toBe(false)
      await forAlle(tx)
      for (const bruker of [id.peohol, id.maxhag, id.adminkf, id.bruker]) expect(await kan(tx, bruker)).toBe(true)
      for (const bruker of [id.bot, id.utestengt]) expect(await kan(tx, bruker)).toBe(false)
      // En systemarkitekt uten rollen er et vanlig medlem.
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: tilbakekalt', true)`)
      await tx.query(`update public.systemroller set tilbakekalt_kl = now() where bruker_id = $1`, [id.maxhag])
      expect(await kan(tx, id.maxhag)).toBe(true)
      await avsluttMedlemskap(tx, id.maxhag)
      expect(await kan(tx, id.maxhag)).toBe(false)
      await avsluttMedlemskap(tx, id.bruker)
      expect(await kan(tx, id.bruker)).toBe(false)
      // Tilbake til bare systemarkitektene.
      await settPilot(tx, true, false)
      expect(await kan(tx, id.adminkf)).toBe(false)
      expect(await kan(tx, id.peohol)).toBe(true)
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

  it('slipper tilgangsnøkkel gjennom for alle aktive medlemmer når den er åpnet for alle, og stenger ved avsluttet medlemskap', async () => {
    await ok(async (tx) => {
      await forAlle(tx)
      for (const bruker of [id.adminkf, id.bruker]) {
        expect(avvist(await krok(tx, bruker, 'passkey', ['passkey']))).toBeNull()
        expect(avvist(await krok(tx, bruker, 'token_refresh', ['passkey']))).toBeNull()
      }
      for (const bruker of [id.bot, id.utestengt]) {
        expect(avvist(await krok(tx, bruker, 'passkey', ['passkey']))).toBe(403)
        expect(avvist(await krok(tx, bruker, 'token_refresh', ['passkey']))).toBe(403)
      }
      await avsluttMedlemskap(tx, id.bruker)
      expect(avvist(await krok(tx, id.bruker, 'passkey', ['passkey']))).toBe(403)
      expect(avvist(await krok(tx, id.bruker, 'token_refresh', ['passkey']))).toBe(403)
      await settPilot(tx, true, false)
      expect(avvist(await krok(tx, id.adminkf, 'token_refresh', ['passkey']))).toBe(403)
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

/** Kjører arbeidet med piloten på, og gir feilen (eller `null`). */
const medPilot = (arbeid: (tx: Transaction) => Promise<unknown>) =>
  isolert(async (tx) => {
    await settPilot(tx, true)
    await arbeid(tx)
  })

describe('åpningen for en ny nøkkel', () => {
  it('krever piloten, systemarkitekt og aktivt medlemskap', async () => {
    expect((await isolert(async (tx) => apne(tx, await fersk(tx, id.peohol))))?.code).toBe('42501')
    for (const bruker of [id.adminkf, id.bruker, id.bot, id.utestengt]) {
      expect((await medPilot(async (tx) => apne(tx, await fersk(tx, bruker))))?.code).toBe('42501')
    }
  })

  it('åpnes for alle aktive medlemmer når det er åpnet for alle, ikke de tekniske kontoene eller avsluttede medlemskap', async () => {
    const medAlle = (arbeid: (tx: Transaction) => Promise<unknown>) =>
      isolert(async (tx) => {
        await forAlle(tx)
        await arbeid(tx)
      })
    for (const bruker of [id.adminkf, id.bruker]) {
      expect(await medAlle(async (tx) => apne(tx, await fersk(tx, bruker)))).toBeNull()
    }
    for (const bruker of [id.bot, id.utestengt]) {
      expect((await medAlle(async (tx) => apne(tx, await fersk(tx, bruker))))?.code).toBe('42501')
    }
  })

  it(`krever en innlogging med kode eller nøkkel de siste ${FERSK_INNLOGGING_MINUTTER} minuttene`, async () => {
    const forsok = (amr: Amr) => medPilot(async (tx) => apne(tx, { bruker: id.peohol, okt: await nyOkt(tx, id.peohol), amr }))
    const kode = (forMinutter: number): Amr => [['otp', naa() - forMinutter * 60]]
    expect(await forsok(kode(1))).toBeNull()
    expect(await forsok(kode(FERSK_INNLOGGING_MINUTTER - 1))).toBeNull()
    expect(await forsok([['passkey', naa() - 60]])).toBeNull()
    expect((await forsok(kode(FERSK_INNLOGGING_MINUTTER + 1)))?.code).toBe('28000')
    expect((await forsok([['password', naa()]]))?.code).toBe('28000')
    expect((await forsok([]))?.code).toBe('28000')
  })

  it('krever at økten i tokenet fortsatt finnes, er kontoens og ikke er utløpt', async () => {
    const forsok = (endre: (tx: Transaction, hvem: Innlogget) => Promise<Innlogget>) =>
      medPilot(async (tx) => {
        const hvem = await fersk(tx, id.peohol)
        await apne(tx, await endre(tx, hvem))
      })
    expect(await forsok(async (_tx, hvem) => hvem)).toBeNull()
    // Avsluttet (logget ut, eller slettet ved adresseendring eller fjernet nøkkel).
    expect(
      (
        await forsok(async (tx, hvem) => {
          await tx.query('delete from auth.sessions where id = $1', [hvem.okt])
          return hvem
        })
      )?.code,
    ).toBe('28000')
    // Utløpt (tidsavbrudd i Auth).
    expect(
      (
        await forsok(async (tx, hvem) => {
          await tx.query(`update auth.sessions set not_after = now() - interval '1 second' where id = $1`, [hvem.okt])
          return hvem
        })
      )?.code,
    ).toBe('28000')
    // En annen kontos økt, eller ingen gyldig økt i tokenet.
    expect((await forsok(async (tx, hvem) => ({ ...hvem, okt: await nyOkt(tx, id.maxhag) })))?.code).toBe('28000')
    expect((await forsok(async (_tx, hvem) => ({ ...hvem, okt: 'ikke-en-okt' })))?.code).toBe('28000')
  })

  it('krever at adressen i tokenet er kontoens adresse nå', async () => {
    expect((await medPilot(async (tx) => apne(tx, { ...(await fersk(tx, id.peohol)), epost: 'peohol@annen.example' })))?.code).toBe('28000')
  })

  it('krever at postkassen er bekreftet med en kode', async () => {
    const feil = await medPilot(async (tx) => {
      await tx.query('delete from intern.epostbekreftelser where bruker_id = $1', [id.peohol])
      await apne(tx, await fersk(tx, id.peohol))
    })
    expect(feil?.code).toBe('28000')
  })

  it(`står i ${NOKKELAPNING_MINUTTER} minutt, som frister i databasen og appen er enige om`, async () => {
    await ok(async (tx) => {
      const { rows } = await tx.query<{ fersk: number; apen: number }>(
        `select extract(epoch from fersk)::int as fersk, extract(epoch from apen)::int as apen from intern.nokkelregistrering_frister()`,
      )
      expect(rows[0]).toEqual({ fersk: FERSK_INNLOGGING_MINUTTER * 60, apen: NOKKELAPNING_MINUTTER * 60 })
      await settPilot(tx, true)
      const utloper = new Date(await apne(tx, await fersk(tx, id.peohol))).getTime()
      expect(Math.abs(utloper - Date.now() - NOKKELAPNING_MINUTTER * 60_000)).toBeLessThan(60_000)
    })
  })
})

describe('godkjenningen av nøkkelen', () => {
  it('lagrer nøyaktig nøkkelen enheten ga, økten og utfordringen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      const nokkel = nokkelId()
      await godkjenn(tx, hvem, utfordring, nokkel.tekst)
      const { rows } = await tx.query<{ okt_id: string; utfordring_id: string; nokkel_id: Uint8Array }>(
        'select okt_id, utfordring_id, nokkel_id from intern.nokkelgodkjenninger where bruker_id = $1',
        [id.peohol],
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]!.okt_id).toBe(hvem.okt)
      expect(rows[0]!.utfordring_id).toBe(utfordring)
      expect(Buffer.from(rows[0]!.nokkel_id).equals(nokkel.byte)).toBe(true)
    })
  })

  it('krever den samme ferske økten som åpningen', async () => {
    const feil = (endre: (tx: Transaction, hvem: Innlogget) => Promise<Innlogget>) =>
      medPilot(async (tx) => {
        const hvem = await fersk(tx, id.peohol)
        await apne(tx, hvem)
        const utfordring = await nyUtfordring(tx, id.peohol)
        await godkjenn(tx, await endre(tx, hvem), utfordring, nokkelId().tekst)
      })
    expect(await feil(async (_tx, hvem) => hvem)).toBeNull()
    // En eldre økt på samme konto, med passord eller en kode for lenge siden.
    expect((await feil(async (tx) => ({ bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'password'), amr: [['password', naa()]] })))?.code).toBe('28000')
    expect((await feil(async (tx) => ({ bruker: id.peohol, okt: await nyOkt(tx, id.peohol), amr: [['otp', naa() - 3600]] })))?.code).toBe('28000')
    // Den ferske økten er avsluttet (logget ut).
    expect(
      (
        await feil(async (tx, hvem) => {
          await tx.query('delete from auth.sessions where id = $1', [hvem.okt])
          return hvem
        })
      )?.code,
    ).toBe('28000')
  })

  it('godtar bare kontoens egen, gyldige registreringsutfordring', async () => {
    const forsok = (utfordring: (tx: Transaction) => Promise<string>) =>
      medPilot(async (tx) => {
        const hvem = await fersk(tx, id.peohol)
        await apne(tx, hvem)
        await godkjenn(tx, hvem, await utfordring(tx), nokkelId().tekst)
      })
    const GJELDER_IKKE = 'Utfordringen gjelder ikke lenger. Prøv igjen.'
    expect(await forsok((tx) => nyUtfordring(tx, id.peohol))).toBeNull()
    // Innloggingens utfordring, en annens, en utløpt, en brukt opp og en som ikke finnes.
    expect((await forsok((tx) => nyUtfordring(tx, null, 'authentication')))?.message).toBe(GJELDER_IKKE)
    expect(
      (
        await forsok(async (tx) => {
          await apne(tx, await fersk(tx, id.maxhag))
          return nyUtfordring(tx, id.maxhag)
        })
      )?.message,
    ).toBe(GJELDER_IKKE)
    expect(
      (
        await forsok(async (tx) => {
          const u = await nyUtfordring(tx, id.peohol)
          await tx.query(`update auth.webauthn_challenges set expires_at = now() - interval '1 second' where id = $1`, [u])
          return u
        })
      )?.message,
    ).toBe(GJELDER_IKKE)
    expect(
      (
        await forsok(async (tx) => {
          const u = await nyUtfordring(tx, id.peohol)
          await brukOpp(tx, u)
          return u
        })
      )?.message,
    ).toBe(GJELDER_IKKE)
    expect((await forsok(async () => crypto.randomUUID()))?.message).toBe(GJELDER_IKKE)
  })

  it('avviser en ugyldig nøkkel-ID', async () => {
    for (const nokkel of ['', 'kort', 'har+pluss/og/skraastrek==', 'x'.repeat(1367)]) {
      const feil = await medPilot(async (tx) => {
        const hvem = await fersk(tx, id.peohol)
        await apne(tx, hvem)
        await godkjenn(tx, hvem, await nyUtfordring(tx, id.peohol), nokkel)
      })
      expect(feil?.code, nokkel.slice(0, 20)).toBe('22023')
    }
  })

  it('krever piloten og en konto som kan bruke tilgangsnøkler', async () => {
    const feil = await isolert(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      await settPilot(tx, false)
      await godkjenn(tx, hvem, utfordring, nokkelId().tekst)
    })
    expect(feil?.code).toBe('42501')
  })
})

describe('vaktene på Auths tabeller', () => {
  it('stopper utfordringen til en ny nøkkel uten åpning, og slipper innloggingens', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await nyUtfordring(tx, null, 'authentication')
    })
    expect((await isolert((tx) => nyUtfordring(tx, id.peohol)))?.message).toBe(VAKTAVSLAG)
    expect((await medPilot((tx) => nyUtfordring(tx, id.peohol)))?.message).toBe(VAKTAVSLAG)
    const utenPilot = await medPilot(async (tx) => {
      await apne(tx, await fersk(tx, id.peohol))
      await settPilot(tx, false)
      await nyUtfordring(tx, id.peohol)
    })
    expect(utenPilot?.message).toBe(VAKTAVSLAG)
    const utlopt = await medPilot(async (tx) => {
      await apne(tx, await fersk(tx, id.peohol))
      await tx.query(`update intern.nokkelregistreringer set utloper_kl = now() - interval '1 second'`)
      await nyUtfordring(tx, id.peohol)
    })
    expect(utlopt?.message).toBe(VAKTAVSLAG)
    expect(
      await medPilot(async (tx) => {
        await apne(tx, await fersk(tx, id.peohol))
        await nyUtfordring(tx, id.peohol)
      }),
    ).toBeNull()
    // Registrering av en ny konto med nøkkel finnes ikke i Nanomol.
    expect((await medPilot((tx) => nyUtfordring(tx, null, 'signup')))?.message).toBe(VAKTAVSLAG)
  })

  it('lagrer nøkkelen den ferske økten godkjente, og flere nøkler per konto', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      await nyNokkel(tx, hvem)
      await nyNokkel(tx, hvem, 'YubiKey')
      expect(await antallNokler(tx, id.peohol)).toBe(2)
      // Åpningen og godkjenningen er brukt opp.
      const { rows } = await tx.query(
        `select 1 from intern.nokkelregistreringer where bruker_id = $1 union all select 1 from intern.nokkelgodkjenninger where bruker_id = $1`,
        [id.peohol],
      )
      expect(rows).toEqual([])
    })
  })

  it('lagrer nøkkelen til et vanlig medlem når det er åpnet for alle, men ikke etter at medlemskapet er avsluttet', async () => {
    await ok(async (tx) => {
      await forAlle(tx)
      await nyNokkel(tx, await fersk(tx, id.bruker))
      expect(await antallNokler(tx, id.bruker)).toBe(1)
    })
    const feil = await isolert(async (tx) => {
      await forAlle(tx)
      const hvem = await fersk(tx, id.bruker)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.bruker)
      const nokkel = nokkelId()
      await godkjenn(tx, hvem, utfordring, nokkel.tekst)
      await brukOpp(tx, utfordring)
      await avsluttMedlemskap(tx, id.bruker)
      await lagreNokkel(tx, id.bruker, nokkel.byte)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })

  it('lagrer ingen nøkkel uten godkjenning, og ingen annen nøkkel enn den godkjente', async () => {
    // Åpning og utfordring, men ingen godkjenning.
    const utenGodkjenning = await medPilot(async (tx) => {
      await apne(tx, await fersk(tx, id.peohol))
      const utfordring = await nyUtfordring(tx, id.peohol)
      await brukOpp(tx, utfordring)
      await lagreNokkel(tx, id.peohol)
    })
    expect(utenGodkjenning?.message).toBe(VAKTAVSLAG)
    // Godkjent én nøkkel, en annen lagres.
    const annenNokkel = await medPilot(async (tx) => {
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      await godkjenn(tx, hvem, utfordring, nokkelId().tekst)
      await brukOpp(tx, utfordring)
      await lagreNokkel(tx, id.peohol, nokkelId().byte)
    })
    expect(annenNokkel?.message).toBe(VAKTAVSLAG)
    // Godkjenningen er brukt opp: en nøkkel til krever en ny.
    const igjen = await medPilot(async (tx) => {
      await nyNokkel(tx, await fersk(tx, id.peohol))
      await lagreNokkel(tx, id.peohol)
    })
    expect(igjen?.message).toBe(VAKTAVSLAG)
  })

  it('lagrer nøkkelen først når Auth har brukt opp den godkjente utfordringen', async () => {
    const feil = await medPilot(async (tx) => {
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      const nokkel = nokkelId()
      await godkjenn(tx, hvem, utfordring, nokkel.tekst)
      await lagreNokkel(tx, id.peohol, nokkel.byte)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })

  it('lar ikke en eldre økt på samme konto legge til sin egen nøkkel mens en fersk økt holder på', async () => {
    const feil = await medPilot(async (tx) => {
      const fersken = await fersk(tx, id.peohol)
      const eldre: Innlogget = { bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'password'), amr: [['password', naa() - 3600]] }
      await apne(tx, fersken)
      // Åpningen gjelder kontoen, så Auth gir også den eldre økten en utfordring.
      const egen = await nyUtfordring(tx, id.peohol)
      const ferskUtfordring = await nyUtfordring(tx, id.peohol)
      await godkjenn(tx, fersken, ferskUtfordring, nokkelId().tekst)
      // Den eldre får ikke godkjent sin egen …
      expect((await iLagringspunkt(tx, () => godkjenn(tx, eldre, egen, nokkelId().tekst)))?.code).toBe('28000')
      // … og Auth får ikke lagret den.
      await brukOpp(tx, egen)
      await lagreNokkel(tx, id.peohol)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })

  it('lagrer ikke nøkkelen når den godkjennende økten er avsluttet, godkjenningen er utløpt eller kontoen ikke lenger kan', async () => {
    const etterGodkjenning = (mellom: (tx: Transaction, hvem: Innlogget) => Promise<unknown>, bruker = id.peohol) =>
      medPilot(async (tx) => {
        const hvem = await fersk(tx, bruker)
        await apne(tx, hvem)
        const utfordring = await nyUtfordring(tx, bruker)
        const nokkel = nokkelId()
        await godkjenn(tx, hvem, utfordring, nokkel.tekst)
        await brukOpp(tx, utfordring)
        await mellom(tx, hvem)
        await lagreNokkel(tx, bruker, nokkel.byte)
      })
    expect(await etterGodkjenning(async () => {})).toBeNull()
    expect((await etterGodkjenning((tx, hvem) => tx.query('delete from auth.sessions where id = $1', [hvem.okt])))?.message).toBe(VAKTAVSLAG)
    expect(
      (await etterGodkjenning((tx, hvem) => tx.query(`update auth.sessions set not_after = now() - interval '1 second' where id = $1`, [hvem.okt])))?.message,
    ).toBe(VAKTAVSLAG)
    expect((await etterGodkjenning((tx) => tx.query(`update intern.nokkelgodkjenninger set utloper_kl = now() - interval '1 second'`)))?.message).toBe(
      VAKTAVSLAG,
    )
    expect((await etterGodkjenning((tx) => settPilot(tx, false)))?.message).toBe(VAKTAVSLAG)
    const tilbakekalt = await etterGodkjenning(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: tilbakekalt', true)`)
      await tx.query(`update public.systemroller set tilbakekalt_kl = now() where bruker_id = $1`, [id.maxhag])
    }, id.maxhag)
    expect(tilbakekalt?.message).toBe(VAKTAVSLAG)
    // Godkjenningen gjelder kontoen som ga den, ikke en annen.
    const annen = await medPilot(async (tx) => {
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      const nokkel = nokkelId()
      await godkjenn(tx, hvem, utfordring, nokkel.tekst)
      await brukOpp(tx, utfordring)
      await lagreNokkel(tx, id.maxhag, nokkel.byte)
    })
    expect(annen?.message).toBe(VAKTAVSLAG)
  })

  it('lar ikke en nøkkel godkjent før en adresseendring, bli lagret etter den', async () => {
    const feil = await medPilot(async (tx) => {
      const hvem = await fersk(tx, id.peohol)
      await apne(tx, hvem)
      const utfordring = await nyUtfordring(tx, id.peohol)
      const nokkel = nokkelId()
      await godkjenn(tx, hvem, utfordring, nokkel.tekst)
      await brukOpp(tx, utfordring)
      await tx.query(`select intern.sett_epost($1, 'peohol@ous-hf.no', true)`, [id.peohol])
      await lagreNokkel(tx, id.peohol, nokkel.byte)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })

  it('fører ny og fjernet nøkkel i tilgangsloggen, med økten, uten selve nøkkelen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      const nokkel = await nyNokkel(tx, hvem, 'Google Password Manager')
      await tx.query('delete from auth.webauthn_credentials where id = $1', [nokkel])
      const { rows } = await tx.query<{ aktor: string | null; handling: string; bruker_id: string; grunn: string; foer: unknown; etter: unknown }>(
        `select aktor, handling, bruker_id, grunn, foer, etter from public.tilgangslogg
         where handling like 'tilgangsnokkel.%' order by id`,
      )
      const beskrivelse = { id: nokkel, navn: 'Google Password Manager', aaguid: null }
      expect(rows).toEqual([
        // Med økten som godkjente nøkkelen.
        { aktor: id.peohol, handling: 'tilgangsnokkel.insert', bruker_id: id.peohol, grunn: 'Ny tilgangsnøkkel', foer: null, etter: { ...beskrivelse, okt: hvem.okt } },
        { aktor: null, handling: 'tilgangsnokkel.delete', bruker_id: id.peohol, grunn: 'Fjernet gjennom Supabase Auth', foer: beskrivelse, etter: null },
      ])
      expect(JSON.stringify(rows)).not.toMatch(/public_key|credential_id/)
    })
  })

  it('forsvinner med kontoen når den slettes, og fjerningen føres i loggen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      await nyNokkel(tx, await fersk(tx, id.maxhag))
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

  it('fjerner nøklene, åpningen og godkjenningen når kontoen får en ny e-postadresse, og loggfører det', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.maxhag)
      await nyNokkel(tx, hvem)
      await apne(tx, hvem)
      await godkjenn(tx, hvem, await nyUtfordring(tx, id.maxhag), nokkelId().tekst)
      await tx.query(`select intern.sett_epost($1, 'maxhag@ous-hf.no', true)`, [id.maxhag])
      expect(await antallNokler(tx, id.maxhag)).toBe(0)
      const { rows: igjen } = await tx.query(
        `select 1 from intern.nokkelregistreringer where bruker_id = $1 union all select 1 from intern.nokkelgodkjenninger where bruker_id = $1`,
        [id.maxhag],
      )
      expect(igjen).toEqual([])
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

  it('lar ikke en åpning gitt for den gamle adressen gjelde etter en adresseendring', async () => {
    const feil = await medPilot(async (tx) => {
      await apne(tx, await fersk(tx, id.peohol))
      await tx.query(`select intern.sett_epost($1, 'peohol@ous-hf.no', true)`, [id.peohol])
      await nyUtfordring(tx, id.peohol)
    })
    expect(feil?.message).toBe(VAKTAVSLAG)
  })
})

describe('en fjernet nøkkel', () => {
  /** Fjerner nøkkelen fra appen, som den innloggede. */
  async function fjern(tx: Transaction, hvem: Innlogget, nokkel: string): Promise<void> {
    await somInnlogget(tx, hvem)
    await tx.query('select public.fjern_tilgangsnokkel($1)', [nokkel])
    await somPostgres(tx)
  }

  it('avslutter de andre innloggingene med tilgangsnøkkel på kontoen, ikke økten som fjerner den eller kodeøktene', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const pc = await fersk(tx, id.peohol)
      const nokkel = await nyNokkel(tx, pc)
      await nyNokkel(tx, pc, 'YubiKey')
      const mobil = await nyOkt(tx, id.peohol, 'passkey')
      const nettbrett = await nyOkt(tx, id.peohol, 'passkey')
      const her: Innlogget = { bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'passkey'), amr: [['passkey', naa()]] }
      const annenKonto = await nyOkt(tx, id.maxhag, 'passkey')
      await fjern(tx, her, nokkel)
      expect(await antallNokler(tx, id.peohol)).toBe(1)
      const igjen = await okter(tx, id.peohol)
      expect(igjen).toContain(pc.okt)
      expect(igjen).toContain(her.okt)
      expect(igjen).not.toContain(mobil)
      expect(igjen).not.toContain(nettbrett)
      expect(await okter(tx, id.maxhag)).toContain(annenKonto)
      const { rows } = await tx.query<{ aktor: string; grunn: string }>(
        `select aktor, grunn from public.tilgangslogg where handling = 'tilgangsnokkel.delete' order by id desc limit 1`,
      )
      expect(rows[0]).toEqual({ aktor: id.peohol, grunn: 'Fjernet av brukeren' })
    })
  })

  it('avslutter alle innloggingene med tilgangsnøkkel når den fjernes direkte gjennom Auth', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const pc = await fersk(tx, id.peohol)
      const nokkel = await nyNokkel(tx, pc)
      const mobil = await nyOkt(tx, id.peohol, 'passkey')
      await tx.query('delete from auth.webauthn_credentials where id = $1', [nokkel])
      const igjen = await okter(tx, id.peohol)
      expect(igjen).toContain(pc.okt)
      expect(igjen).not.toContain(mobil)
    })
  })

  it('kan bare fjernes av eieren, også når piloten står av', async () => {
    const annens = await medPilot(async (tx) => {
      const nokkel = await nyNokkel(tx, await fersk(tx, id.maxhag))
      await fjern(tx, await fersk(tx, id.peohol), nokkel)
    })
    expect(annens?.code).toBe('P0002')
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      const nokkel = await nyNokkel(tx, hvem)
      await settPilot(tx, false)
      await fjern(tx, hvem, nokkel)
      expect(await antallNokler(tx, id.peohol)).toBe(0)
    })
  })

  it('krever at økten som fjerner, fortsatt gjelder (ikke at den er fersk)', async () => {
    const forsok = (endre: (tx: Transaction, hvem: Innlogget) => Promise<Innlogget>) =>
      medPilot(async (tx) => {
        const pc = await fersk(tx, id.peohol)
        const nokkel = await nyNokkel(tx, pc)
        const mobil = await nyOkt(tx, id.peohol, 'passkey')
        const hvem = await endre(tx, { bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'passkey'), amr: [['passkey', naa() - 86_400]] })
        await fjern(tx, hvem, nokkel)
        expect(await antallNokler(tx, id.peohol)).toBe(0)
        expect(await okter(tx, id.peohol)).not.toContain(mobil)
      })
    // En gammel nøkkeløkt holder: fjerning skal være enkelt.
    expect(await forsok(async (_tx, hvem) => hvem)).toBeNull()
    // En avsluttet økt (tilbakekalt, men med et token som ennå ikke er utløpt) kan ikke fjerne nøkler eller logge ut andre.
    const tilbakekalt = await forsok(async (tx, hvem) => {
      await tx.query('delete from auth.sessions where id = $1', [hvem.okt])
      return hvem
    })
    expect(tilbakekalt?.code).toBe('28000')
    expect(
      (
        await forsok(async (tx, hvem) => {
          await tx.query(`update auth.sessions set not_after = now() - interval '1 second' where id = $1`, [hvem.okt])
          return hvem
        })
      )?.code,
    ).toBe('28000')
    expect((await forsok(async (tx, hvem) => ({ ...hvem, okt: await nyOkt(tx, id.maxhag) })))?.code).toBe('28000')
    expect((await forsok(async (_tx, hvem) => ({ ...hvem, okt: 'ikke-en-okt' })))?.code).toBe('28000')
    // Ingenting er fjernet eller logget ut av forsøket.
    await ok(async (tx) => {
      await settPilot(tx, true)
      const nokkel = await nyNokkel(tx, await fersk(tx, id.peohol))
      const mobil = await nyOkt(tx, id.peohol, 'passkey')
      const hvem: Innlogget = { bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'passkey') }
      await tx.query('delete from auth.sessions where id = $1', [hvem.okt])
      expect((await iLagringspunkt(tx, () => fjern(tx, hvem, nokkel)))?.code).toBe('28000')
      expect(await antallNokler(tx, id.peohol)).toBe(1)
      expect(await okter(tx, id.peohol)).toContain(mobil)
    })
  })

  it('for en kompromittert konto: avslutter alle nøkkeløktene også når ingen nøkler er igjen', async () => {
    await ok(async (tx) => {
      await settPilot(tx, true)
      const pc = await fersk(tx, id.peohol)
      const nokkel = await nyNokkel(tx, pc)
      const passord = await nyOkt(tx, id.peohol, 'password')
      // Eieren fjerner den siste nøkkelen fra en nøkkeløkt, som står.
      const her: Innlogget = { bruker: id.peohol, okt: await nyOkt(tx, id.peohol, 'passkey') }
      await fjern(tx, her, nokkel)
      expect(await antallNokler(tx, id.peohol)).toBe(0)
      expect(await okter(tx, id.peohol)).toContain(her.okt)
      const { rows } = await tx.query<{ n: number }>(`select intern.fjern_tilgangsnokler($1, 'Test: kompromittert') as n`, [id.peohol])
      expect(rows[0]!.n).toBe(0)
      const igjen = await okter(tx, id.peohol)
      expect(igjen).not.toContain(her.okt)
      // Kode- og passordøktene står.
      expect(igjen).toContain(pc.okt)
      expect(igjen).toContain(passord)
    })
  })

  it('for en kompromittert konto: fjerner alle nøklene og nøkkeløktene, med grunnen i loggen', async () => {
    expect((await isolert((tx) => tx.query(`select intern.fjern_tilgangsnokler($1, ' ')`, [id.peohol])))?.code).toBe('22023')
    await ok(async (tx) => {
      await settPilot(tx, true)
      const hvem = await fersk(tx, id.peohol)
      await nyNokkel(tx, hvem)
      await nyNokkel(tx, hvem, 'YubiKey')
      const mobil = await nyOkt(tx, id.peohol, 'passkey')
      await apne(tx, hvem)
      const { rows } = await tx.query<{ n: number }>(`select intern.fjern_tilgangsnokler($1, 'Test: mistet mobil') as n`, [id.peohol])
      expect(rows[0]!.n).toBe(2)
      expect(await antallNokler(tx, id.peohol)).toBe(0)
      expect(await okter(tx, id.peohol)).not.toContain(mobil)
      expect(await okter(tx, id.peohol)).toContain(hvem.okt)
      const { rows: apninger } = await tx.query('select 1 from intern.nokkelregistreringer where bruker_id = $1', [id.peohol])
      expect(apninger).toEqual([])
      const { rows: logg } = await tx.query<{ grunn: string }>(
        `select grunn from public.tilgangslogg where bruker_id = $1 and handling = 'tilgangsnokkel.delete'`,
        [id.peohol],
      )
      expect(logg).toEqual([{ grunn: 'Test: mistet mobil' }, { grunn: 'Test: mistet mobil' }])
    })
  })
})
