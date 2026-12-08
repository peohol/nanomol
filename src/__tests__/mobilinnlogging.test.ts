/**
 * Logg inn på en PC med mobilen (#757, docs/mobilinnlogging.md): databasedelen
 * og krypteringen.
 *
 * PC-ens forespørsel og svaret den venter på (uten innlogging), og mobilens
 * godkjenning slik Edge-funksjonen `mobilinnlogging` gjør den (som
 * `service_role`, med påstandene i tokenet). Selve innloggingen i Auth og
 * WebAuthn prøves mot ekte Auth i det lokale testmiljøet
 * (`src/__tests__/qa/mobilinnloggingflyt.ts`).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  FERSK_NOKKEL_SEKUNDER,
  FORESPORSEL_SEKUNDER,
  MOBILKODE_LENGDE,
  MOBILKODE_TEGN,
  dekrypter,
  erMobilkode,
  krypterTil,
  lagHemmelighet,
  lagMottaker,
  mobillenke,
  renMobilkode,
  visMobilkode,
} from '@delt/mobilinnlogging'
import { isolering, naa, nyOkt, som, somInnlogget, somPostgres, type Amr, type Innlogget } from './hjelp/okter'
import { feilFra, nyDatabase, opprettBruker } from './hjelp/testdatabase'

type Navn = 'peohol' | 'bruker' | 'bot'

let db: PGlite
const id = {} as Record<Navn, string>
let etterMigrasjonene: { paa: boolean; mobilinnlogging: boolean; grunn: string | null }

const MIGRASJON = readFileSync(resolve(__dirname, '../../supabase/migrations/20261207124000_mobilinnlogging.sql'), 'utf8')

beforeAll(async () => {
  db = await nyDatabase()
  etterMigrasjonene = (
    await db.query<{ paa: boolean; mobilinnlogging: boolean; grunn: string | null }>(
      `select p.paa, p.mobilinnlogging,
              (select grunn from public.tilgangslogg where handling = 'tilgangsnokkel_pilot.update'
                 and (etter ->> 'mobilinnlogging') is distinct from (foer ->> 'mobilinnlogging') order by id desc limit 1) as grunn
       from intern.tilgangsnokkel_pilot p`,
    )
  ).rows[0]!
  const konto = (brukernavn: Navn, systemarkitekt = false) =>
    opprettBruker(db, { brukernavn, fornavn: 'Test', etternavn: brukernavn, rolle: systemarkitekt ? 'admin' : 'user', systemarkitekt, lokalAdmin: systemarkitekt })
  id.peohol = await konto('peohol', true)
  id.bruker = await konto('bruker')
  id.bot = await konto('bot', true)
  await db.query(`insert into intern.tekniske_kontoer (bruker_id, formaal) values ($1, 'Syntetisk teknisk konto i testen.')`, [id.bot])
  // Postkassene er bekreftet med en kode, som etter den første innloggingen.
  await db.query(`insert into intern.epostbekreftelser (bruker_id, epost) select u.id, lower(u.email) from auth.users u`)
  // Testene slår bryterne på der de trenger dem (bare systemarkitektene, til
  // en test åpner for alle).
  await settBrytere(db, { paa: false, mobilinnlogging: false, alle_medlemmer: false })
}, 120_000)

afterAll(async () => {
  await db.close()
})

const { isolert, ok } = isolering(() => db)

async function settBrytere(tx: Pick<Transaction, 'query'>, brytere: { paa: boolean; mobilinnlogging: boolean; alle_medlemmer?: boolean }): Promise<void> {
  await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: bryterne', ${tx === db ? 'false' : 'true'})`)
  await tx.query('update intern.tilgangsnokkel_pilot set paa = $1, mobilinnlogging = $2, alle_medlemmer = coalesce($3, alle_medlemmer)', [
    brytere.paa,
    brytere.mobilinnlogging,
    brytere.alle_medlemmer ?? null,
  ])
  await tx.query(`select set_config('ousfar.tilgangsgrunn', '', ${tx === db ? 'false' : 'true'})`)
}

const paa = (tx: Transaction) => settBrytere(tx, { paa: true, mobilinnlogging: true })

/** PC-en: en hemmelighet og en offentlig nøkkel i riktig form. */
async function pc() {
  const mottaker = await lagMottaker()
  return { hemmelighet: lagHemmelighet(), mottaker }
}

interface Foresporsel {
  id: string
  kode: string
  utloper_kl: string
}

/** PC-en ber om en innlogging, uten innlogging. */
async function start(tx: Transaction, enhet: Awaited<ReturnType<typeof pc>>): Promise<Foresporsel> {
  await som(tx, 'anon')
  const { rows } = await tx.query<Foresporsel>('select * from public.mobilinnlogging_start($1, $2)', [enhet.hemmelighet, enhet.mottaker.offentlig])
  await somPostgres(tx)
  return rows[0]!
}

async function status(tx: Transaction, foresporsel: string, hemmelighet: string): Promise<{ status: string; chiffer: string | null }> {
  await som(tx, 'anon')
  const { rows } = await tx.query<{ status: string; chiffer: string | null }>('select * from public.mobilinnlogging_status($1, $2)', [foresporsel, hemmelighet])
  await somPostgres(tx)
  return rows[0]!
}

/** Påstandene i tokenet til mobilen, slik Edge-funksjonen gir dem videre. */
async function krav(tx: Transaction, hvem: Innlogget): Promise<Record<string, unknown>> {
  const { rows } = await tx.query<{ epost: string }>('select lower(email) as epost from auth.users where id = $1', [hvem.bruker])
  return {
    sub: hvem.bruker,
    role: 'authenticated',
    email: hvem.epost ?? rows[0]!.epost,
    session_id: hvem.okt,
    amr: (hvem.amr ?? []).map(([method, timestamp]) => ({ method, timestamp })),
  }
}

/** En mobil logget inn med tilgangsnøkkel nå. */
async function mobil(tx: Transaction, bruker: string, amr: Amr = [['passkey', naa()]]): Promise<Innlogget> {
  return { bruker, okt: await nyOkt(tx, bruker, amr[0]?.[0] ?? 'passkey'), amr }
}

async function forbered(tx: Transaction, hvem: Innlogget, kode: string, paastander?: Record<string, unknown>) {
  const k = paastander ?? (await krav(tx, hvem))
  await som(tx, 'service_role')
  const { rows } = await tx.query<{ id: string; nokkel: string; epost: string }>(
    'select * from public.kontooperasjon_mobilinnlogging_forbered($1, $2, $3)',
    [hvem.bruker, JSON.stringify(k), kode],
  )
  await somPostgres(tx)
  return rows[0]!
}

async function godkjenn(tx: Transaction, hvem: Innlogget, foresporsel: string, chiffer: string): Promise<void> {
  const k = await krav(tx, hvem)
  await som(tx, 'service_role')
  await tx.query('select public.kontooperasjon_mobilinnlogging_godkjenn($1, $2, $3, $4)', [hvem.bruker, JSON.stringify(k), foresporsel, chiffer])
  await somPostgres(tx)
}

/** Mobilen slår opp koden før godkjenningen, innlogget som `hvem`. */
async function slaOpp(tx: Transaction, hvem: Innlogget, kode: string): Promise<{ opprettet_kl: string; utloper_kl: string }[]> {
  await somInnlogget(tx, hvem)
  const { rows } = await tx.query<{ opprettet_kl: string; utloper_kl: string }>('select * from public.mobilinnlogging_foresporsel($1)', [kode])
  await somPostgres(tx)
  return rows
}

/** Prøver arbeidet i et lagringspunkt, så transaksjonen fortsetter. Gir feilkoden, eller `null`. */
async function feilkode(tx: Transaction, arbeid: () => Promise<unknown>): Promise<string | null> {
  await tx.query('savepoint forsok')
  const feil = await feilFra(arbeid)
  await tx.query(feil ? 'rollback to savepoint forsok' : 'release savepoint forsok')
  await somPostgres(tx)
  return (feil as { code?: string } | null)?.code ?? (feil ? 'ukjent' : null)
}

/** Hele godkjenningen slik Edge-funksjonen gjør den, med en innlogging kryptert til PC-en. */
async function godkjennHelt(tx: Transaction, hvem: Innlogget, kode: string, innlogging = 'token-hash') {
  const reservert = await forbered(tx, hvem, kode)
  await godkjenn(tx, hvem, reservert.id, await krypterTil(reservert.nokkel, innlogging))
  return reservert
}

describe('bryteren', () => {
  it('står på etter Peders ja (#757), med piloten, og grunnen i tilgangsloggen', () => {
    expect(etterMigrasjonene).toEqual({ paa: true, mobilinnlogging: true, grunn: 'Innlogging med mobilen slås på (#757, Peders ja 07.12.2026)' })
  })

  it('står bare på når også piloten gjør det, og kan leses uten innlogging', async () => {
    for (const [brytere, forventet] of [
      [{ paa: false, mobilinnlogging: false }, false],
      [{ paa: true, mobilinnlogging: false }, false],
      [{ paa: false, mobilinnlogging: true }, false],
      [{ paa: true, mobilinnlogging: true }, true],
    ] as const) {
      await ok(async (tx) => {
        await settBrytere(tx, brytere)
        await som(tx, 'anon')
        const { rows } = await tx.query<{ pa: boolean }>('select public.mobilinnlogging_pa() as pa')
        expect(rows[0]!.pa).toBe(forventet)
      })
    }
  })

  it('føres i tilgangsloggen med alle bryterne', async () => {
    await ok(async (tx) => {
      await paa(tx)
      const { rows } = await tx.query(`select foer, etter, grunn from public.tilgangslogg where handling = 'tilgangsnokkel_pilot.update' order by id desc limit 1`)
      expect(rows[0]).toEqual({
        foer: { paa: false, mobilinnlogging: false, alle_medlemmer: false },
        etter: { paa: true, mobilinnlogging: true, alle_medlemmer: false },
        grunn: 'Test: bryterne',
      })
    })
  })

  it('stopper PC-en og mobilen når den står av', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await settBrytere(tx, { paa: true, mobilinnlogging: false })
      expect(await feilkode(tx, () => start(tx, enhet))).toBe('42501')
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const peder = await mobil(tx, id.peohol)
      await settBrytere(tx, { paa: false, mobilinnlogging: true })
      expect(await feilkode(tx, () => forbered(tx, peder, foresporsel.kode))).toBe('42501')
      expect(await feilkode(tx, () => status(tx, foresporsel.id, enhet.hemmelighet))).toBe('42501')
    })
  })
})

describe('PC-ens forespørsel', () => {
  it('gir en kode i to minutter, og lagrer bare hashen av hemmeligheten', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      expect(erMobilkode(foresporsel.kode)).toBe(true)
      const igjen = (new Date(foresporsel.utloper_kl).getTime() - Date.now()) / 1000
      expect(igjen).toBeGreaterThan(FORESPORSEL_SEKUNDER - 10)
      expect(igjen).toBeLessThanOrEqual(FORESPORSEL_SEKUNDER + 1)
      const { rows } = await tx.query<{ hash: boolean; klartekst: boolean }>(
        `select hemmelighet = sha256(convert_to($2, 'UTF8')) as hash, position(convert_to($2, 'UTF8') in hemmelighet) > 0 as klartekst
         from intern.mobilinnlogginger where id = $1`,
        [foresporsel.id, enhet.hemmelighet],
      )
      expect(rows[0]).toEqual({ hash: true, klartekst: false })
      expect(await status(tx, foresporsel.id, enhet.hemmelighet)).toEqual({ status: 'venter', chiffer: null })
    })
  })

  it('avviser en hemmelighet eller nøkkel i feil form', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      for (const [hemmelighet, nokkel] of [
        ['for-kort', enhet.mottaker.offentlig],
        [enhet.hemmelighet, 'for-kort'],
        [enhet.hemmelighet, `${enhet.mottaker.offentlig.slice(0, 86)}!`],
        [null, enhet.mottaker.offentlig],
      ]) {
        expect(await feilkode(tx, () => start(tx, { hemmelighet: hemmelighet as string, mottaker: { ...enhet.mottaker, offentlig: nokkel as string } }))).toBe('22023')
      }
    })
  })

  it('begrenser hvor mange som kan stå åpne, og sletter de gamle', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      await tx.query(
        `insert into intern.mobilinnlogginger (hemmelighet, kode, nokkel, utloper_kl)
         select sha256(convert_to(i::text, 'UTF8')), 'A' || lpad(i::text, 5, '0'), $1, now() + interval '1 minute' from generate_series(1, 100) i`,
        [enhet.mottaker.offentlig],
      )
      expect(await feilkode(tx, () => start(tx, enhet))).toBe('53400')
      // Ti minutter etter at de gikk ut, slettes de, og det er plass igjen.
      await tx.query(`update intern.mobilinnlogginger set opprettet_kl = now() - interval '1 hour', utloper_kl = now() - interval '11 minutes'`)
      await start(tx, enhet)
      const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from intern.mobilinnlogginger')
      expect(rows[0]!.n).toBe(1)
    })
  })

  it('ryddes av seg selv 10–15 minutter etter at de gikk ut, også uten nye forespørsler', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const gammel = await start(tx, enhet)
      const fersk = await start(tx, enhet)
      await tx.query(`update intern.mobilinnlogginger set opprettet_kl = now() - interval '1 hour', utloper_kl = now() - interval '11 minutes' where id = $1`, [gammel.id])
      await tx.query(`update intern.mobilinnlogginger set opprettet_kl = now() - interval '1 hour', utloper_kl = now() - interval '9 minutes' where id = $1`, [fersk.id])
      await tx.query('select intern.mobilinnlogging_rydd()')
      const { rows } = await tx.query<{ id: string }>('select id from intern.mobilinnlogginger')
      expect(rows.map((r) => r.id)).toEqual([fersk.id])
    })
    // pg_cron kjører ryddingen hvert femte minutt der den finnes (i produksjon).
    expect(MIGRASJON).toMatch(/cron\.schedule\('mobilinnlogging-rydd', '\*\/5 \* \* \* \*', 'select intern\.mobilinnlogging_rydd\(\)'\)/)
  })

  it('svarer «utlopt» på feil hemmelighet, en ukjent forespørsel og en som har gått ut', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      expect(await status(tx, foresporsel.id, lagHemmelighet())).toEqual({ status: 'utlopt', chiffer: null })
      expect(await status(tx, '00000000-0000-4000-8000-000000000000', enhet.hemmelighet)).toEqual({ status: 'utlopt', chiffer: null })
      await tx.query(`update intern.mobilinnlogginger set utloper_kl = now() - interval '1 second' where id = $1`, [foresporsel.id])
      expect(await status(tx, foresporsel.id, enhet.hemmelighet)).toEqual({ status: 'utlopt', chiffer: null })
    })
  })
})

describe('oppslaget på mobilen før godkjenningen', () => {
  it('viser når koden ble laget og går ut, bare for en konto som kan godkjenne', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const peder = await mobil(tx, id.peohol, [['otp', naa()]])
      const [rad] = await slaOpp(tx, peder, foresporsel.kode.toLowerCase())
      expect(new Date(rad!.utloper_kl).getTime()).toBe(new Date(foresporsel.utloper_kl).getTime())
      expect(Math.abs(new Date(rad!.opprettet_kl).getTime() - Date.now())).toBeLessThan(60_000)
      expect(await slaOpp(tx, peder, 'ZZZZZZ')).toEqual([])

      // En vanlig bruker, en teknisk konto og alle når bryteren står av: avslag, ingenting om koden.
      expect(await feilkode(tx, async () => slaOpp(tx, await mobil(tx, id.bruker), foresporsel.kode))).toBe('42501')
      expect(await feilkode(tx, async () => slaOpp(tx, await mobil(tx, id.bot), foresporsel.kode))).toBe('42501')
      await settBrytere(tx, { paa: true, mobilinnlogging: false })
      expect(await feilkode(tx, () => slaOpp(tx, peder, foresporsel.kode))).toBe('42501')
    })
  })

  it('gir ingen rad for en kode som er godkjent eller har gått ut, og kan ikke kalles uten innlogging', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const peder = await mobil(tx, id.peohol)
      await godkjennHelt(tx, peder, foresporsel.kode)
      expect(await slaOpp(tx, peder, foresporsel.kode)).toEqual([])
      const ny = await start(tx, enhet)
      await tx.query(`update intern.mobilinnlogginger set utloper_kl = now() - interval '1 second' where id = $1`, [ny.id])
      expect(await slaOpp(tx, peder, ny.kode)).toEqual([])
      await som(tx, 'anon')
      expect(await feilkode(tx, () => tx.query('select * from public.mobilinnlogging_foresporsel($1)', [ny.kode]))).toBe('42501')
    })
  })
})

describe('godkjenningen fra mobilen', () => {
  it('gir PC-en innloggingen én gang, kryptert til den, og fører det i tilgangsloggen', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const peder = await mobil(tx, id.peohol)
      const reservert = await forbered(tx, peder, foresporsel.kode.toLowerCase())
      expect(reservert).toEqual({ id: foresporsel.id, nokkel: enhet.mottaker.offentlig, epost: expect.stringMatching(/@/) })
      await godkjenn(tx, peder, reservert.id, await krypterTil(reservert.nokkel, 'token-hash'))

      const svar = await status(tx, foresporsel.id, enhet.hemmelighet)
      expect(svar.status).toBe('godkjent')
      expect(await dekrypter(enhet.mottaker, svar.chiffer!)).toBe('token-hash')
      expect(await status(tx, foresporsel.id, enhet.hemmelighet)).toEqual({ status: 'utlopt', chiffer: null })
      const { rows: lagret } = await tx.query('select chiffer, bruker_id, godkjent_okt from intern.mobilinnlogginger where id = $1', [foresporsel.id])
      expect(lagret[0]).toEqual({ chiffer: null, bruker_id: id.peohol, godkjent_okt: peder.okt })

      const { rows } = await tx.query(
        `select aktor, bruker_id, etter ->> 'status' as status from public.tilgangslogg where handling = 'mobilinnlogging.update' order by id`,
      )
      expect(rows).toEqual([
        { aktor: id.peohol, bruker_id: id.peohol, status: 'godkjent' },
        { aktor: null, bruker_id: id.peohol, status: 'hentet' },
      ])
    })
  })

  it('krever en konto som kan bruke tilgangsnøkler', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      for (const bruker of [id.bruker, id.bot]) {
        expect(await feilkode(tx, async () => forbered(tx, await mobil(tx, bruker), foresporsel.kode))).toBe('42501')
      }
    })
  })

  it('virker for alle aktive medlemmer når den er åpnet for alle (#779), men ikke for de tekniske kontoene', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await settBrytere(tx, { paa: true, mobilinnlogging: true, alle_medlemmer: true })
      const foresporsel = await start(tx, enhet)
      expect(await feilkode(tx, async () => forbered(tx, await mobil(tx, id.bot), foresporsel.kode))).toBe('42501')
      const ola = await mobil(tx, id.bruker)
      expect(await slaOpp(tx, ola, foresporsel.kode)).toHaveLength(1)
      await godkjennHelt(tx, ola, foresporsel.kode)
      const svar = await status(tx, foresporsel.id, enhet.hemmelighet)
      expect(svar.status).toBe('godkjent')
      expect(await dekrypter(enhet.mottaker, svar.chiffer!)).toBe('token-hash')
    })
    // Et avsluttet medlemskap stenger igjen.
    await ok(async (tx) => {
      await settBrytere(tx, { paa: true, mobilinnlogging: true, alle_medlemmer: true })
      const foresporsel = await start(tx, enhet)
      const ola = await mobil(tx, id.bruker)
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: avsluttet medlemskap', true)`)
      await tx.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1`, [id.bruker])
      expect(await feilkode(tx, () => forbered(tx, ola, foresporsel.kode))).toBe('42501')
    })
  })

  it('krever en fersk innlogging med tilgangsnøkkel i en økt som fortsatt gjelder', async () => {
    const enhet = await pc()
    const gammel = naa() - FERSK_NOKKEL_SEKUNDER - 5
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const tilfeller: [string, () => Promise<unknown>][] = [
        ['engangskode', async () => forbered(tx, await mobil(tx, id.peohol, [['otp', naa()]]), foresporsel.kode)],
        ['passord', async () => forbered(tx, await mobil(tx, id.peohol, [['password', naa()]]), foresporsel.kode)],
        ['gammel nøkkel', async () => forbered(tx, await mobil(tx, id.peohol, [['passkey', gammel]]), foresporsel.kode)],
        ['bare fornyet', async () => forbered(tx, await mobil(tx, id.peohol, [['token_refresh', naa()], ['passkey', gammel]]), foresporsel.kode)],
        ['avsluttet økt', async () => {
          const peder = await mobil(tx, id.peohol)
          await tx.query('delete from auth.sessions where id = $1', [peder.okt])
          return forbered(tx, peder, foresporsel.kode)
        }],
        ['annen adresse i tokenet', async () => forbered(tx, { ...(await mobil(tx, id.peohol)), epost: 'en.annen@example.org' }, foresporsel.kode)],
        ['en annens token', async () => {
          const peder = await mobil(tx, id.peohol)
          return forbered(tx, peder, foresporsel.kode, { ...(await krav(tx, peder)), sub: id.bruker })
        }],
      ]
      for (const [navn, tilfelle] of tilfeller) {
        expect(await feilkode(tx, tilfelle), navn).toBe('28000')
      }
    })
  })

  it('godtar bare en åpen kode som ikke er godkjent', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const peder = await mobil(tx, id.peohol)
      expect(await feilkode(tx, () => forbered(tx, peder, 'ZZZZZZ'))).toBe('P0002')
      await godkjennHelt(tx, peder, foresporsel.kode)
      expect(await feilkode(tx, () => forbered(tx, peder, foresporsel.kode))).toBe('P0002')

      const annen = await start(tx, await pc())
      await tx.query(`update intern.mobilinnlogginger set utloper_kl = now() - interval '1 second' where id = $1`, [annen.id])
      expect(await feilkode(tx, () => forbered(tx, peder, annen.kode))).toBe('P0002')
    })
  })

  it('holder forespørselen for den ene økten som godkjenner, til den slipper den', async () => {
    const enhet = await pc()
    await ok(async (tx) => {
      await paa(tx)
      const foresporsel = await start(tx, enhet)
      const forste = await mobil(tx, id.peohol)
      const andre = await mobil(tx, id.peohol)
      const reservert = await forbered(tx, forste, foresporsel.kode)
      expect(await feilkode(tx, () => forbered(tx, andre, foresporsel.kode))).toBe('55P03')
      const chiffer = await krypterTil(reservert.nokkel, 'token-hash')
      expect(await feilkode(tx, () => godkjenn(tx, andre, reservert.id, chiffer))).toBe('P0002')
      // Samme økt kan prøve igjen.
      await forbered(tx, forste, foresporsel.kode)

      const k = await krav(tx, forste)
      await som(tx, 'service_role')
      await tx.query('select public.kontooperasjon_mobilinnlogging_slipp($1, $2, $3)', [forste.bruker, JSON.stringify(k), reservert.id])
      await somPostgres(tx)
      await forbered(tx, andre, foresporsel.kode)
      expect(await feilkode(tx, () => godkjenn(tx, andre, reservert.id, 'ikke et chiffer'))).toBe('22023')
      await godkjenn(tx, andre, reservert.id, chiffer)
    })
  })

  it('gir ikke ut innloggingen når kontoen ikke lenger kan bruke den, eller PC-en henter den for sent', async () => {
    await ok(async (tx) => {
      await paa(tx)
      const peder = await mobil(tx, id.peohol)

      const sen = await pc()
      const forsinket = await start(tx, sen)
      await godkjennHelt(tx, peder, forsinket.kode)
      await tx.query(`update intern.mobilinnlogginger set godkjent_kl = now() - interval '61 seconds' where id = $1`, [forsinket.id])
      expect(await status(tx, forsinket.id, sen.hemmelighet)).toEqual({ status: 'utlopt', chiffer: null })

      const enhet = await pc()
      const foresporsel = await start(tx, enhet)
      await godkjennHelt(tx, peder, foresporsel.kode)
      await tx.query(`insert into intern.tekniske_kontoer (bruker_id, formaal) values ($1, 'Test: kan ikke lenger bruke nøkler.')`, [id.peohol])
      expect(await status(tx, foresporsel.id, enhet.hemmelighet)).toEqual({ status: 'utlopt', chiffer: null })
      const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from intern.mobilinnlogginger where chiffer is not null')
      expect(rows[0]!.n).toBe(0)
    })
  })

  it('er utenfor rekkevidde for nettleseren, og tabellen også for serveren', async () => {
    const forbudt: [string, string][] = [
      ['authenticated', `select public.kontooperasjon_mobilinnlogging_forbered(gen_random_uuid(), '{}', 'ABCDEF')`],
      ['anon', `select public.kontooperasjon_mobilinnlogging_godkjenn(gen_random_uuid(), '{}', gen_random_uuid(), 'a.b.c')`],
      ['authenticated', `select public.kontooperasjon_mobilinnlogging_slipp(gen_random_uuid(), '{}', gen_random_uuid())`],
      ['anon', 'select * from intern.mobilinnlogginger'],
      ['service_role', 'select * from intern.mobilinnlogginger'],
      ['service_role', `select intern.mobilinnlogging_start('x', 'y')`],
      ['authenticated', 'update intern.tilgangsnokkel_pilot set mobilinnlogging = true'],
    ]
    for (const [rolle, sql] of forbudt) {
      const feil = await isolert(async (tx) => {
        await som(tx, rolle, rolle === 'authenticated' ? { sub: id.peohol } : {})
        await tx.query(sql)
      })
      expect((feil as { code?: string } | null)?.code, `${rolle}: ${sql}`).toBe('42501')
    }
  })
})

describe('de faste verdiene og krypteringen', () => {
  it('er de samme i appen og databasen', async () => {
    const { rows } = await db.query<{ gyldig: number; fersk: number }>(
      'select extract(epoch from gyldig)::int as gyldig, extract(epoch from fersk)::int as fersk from intern.mobilinnlogging_frister()',
    )
    expect(rows[0]).toEqual({ gyldig: FORESPORSEL_SEKUNDER, fersk: FERSK_NOKKEL_SEKUNDER })
    expect(MIGRASJON).toContain(`tegn constant text := '${MOBILKODE_TEGN}'`)
    expect(MIGRASJON).toContain(`for i in 0..${MOBILKODE_LENGDE - 1} loop`)
  })

  it('leser og viser koden slik brukeren skriver og ser den', () => {
    expect(renMobilkode(' abc-d e2 ')).toBe('ABCDE2')
    expect(erMobilkode('ABCDE2')).toBe(true)
    expect(erMobilkode('ABCDE0')).toBe(false)
    expect(erMobilkode('ABCDE')).toBe(false)
    expect(visMobilkode('ABCDE2')).toBe('ABC DE2')
    expect(mobillenke('ABCDE2')).toBe('https://nanomol.no/?mobilinnlogging=ABCDE2')
  })

  it('kan bare leses av PC-en det ble kryptert til, og ikke endres', async () => {
    const pcen = await lagMottaker()
    const annen = await lagMottaker()
    const chiffer = await krypterTil(pcen.offentlig, 'token-hash')
    expect(await dekrypter(pcen, chiffer)).toBe('token-hash')
    await expect(dekrypter(annen, chiffer)).rejects.toThrow()
    const [a, b, c] = chiffer.split('.') as [string, string, string]
    const endret = `${a}.${b}.${c.slice(0, -2)}${c.endsWith('AA') ? 'BB' : 'AA'}`
    await expect(dekrypter(pcen, endret)).rejects.toThrow()
    await expect(krypterTil('ikke en nøkkel', 'x')).rejects.toThrow()
    // Engangsnøkkelen er ny hver gang.
    expect(await krypterTil(pcen.offentlig, 'token-hash')).not.toBe(chiffer)
  })
})
