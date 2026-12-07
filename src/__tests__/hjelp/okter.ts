/**
 * Økter og innlogginger i databasetestene for innloggingen med
 * tilgangsnøkkel og mobil: rollene Auth og nettleseren har, påstandene i
 * tokenet og øktene i `auth.sessions`. Hvert tilfelle kjøres i en
 * transaksjon som rulles tilbake.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { feilFra } from './testdatabase'

/** `isolert` kjører arbeidet og ruller alltid tilbake, og gir feilen eller `null`; `ok` krever at det gikk. */
export function isolering(db: () => PGlite) {
  /** Kjører arbeidet og ruller alltid tilbake. Gir feilen, eller `null`. */
  const isolert = (arbeid: (tx: Transaction) => Promise<unknown>) => {
    return feilFra(() =>
      db().transaction(async (tx) => {
        await arbeid(tx)
        await tx.rollback()
      }),
    )
  }

  /** Som `isolert`, men arbeidet skal gå uten feil, også forventningene i det. */
  const ok = async (arbeid: (tx: Transaction) => Promise<unknown>): Promise<void> => {
    expect(await isolert(arbeid)).toBeNull()
  }
  return { isolert, ok }
}

export const naa = () => Math.floor(Date.now() / 1000)

/** Måtene økten er startet på, med tidspunktet i sekunder siden 1970. */
export type Amr = [metode: string, tidspunkt: number][]

/** Krav i tokenet: rollen, og for en innlogget også adressen, økten og `amr`. */
export interface Krav {
  sub?: string
  epost?: string
  okt?: string
  amr?: Amr
}

export async function som(tx: Transaction, rolle: string, krav: Krav = {}): Promise<void> {
  await tx.query(`select set_config('role', $1, true)`, [rolle])
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify(
      krav.sub
        ? {
            sub: krav.sub,
            role: rolle,
            email: krav.epost,
            session_id: krav.okt,
            amr: (krav.amr ?? []).map(([method, timestamp]) => ({ method, timestamp })),
          }
        : { role: rolle },
    ),
  ])
}

export async function somPostgres(tx: Transaction): Promise<void> {
  await tx.query(`select set_config('role', 'postgres', true)`)
  await tx.query(`select set_config('request.jwt.claims', '', true)`)
}

export async function adresse(tx: Transaction, bruker: string): Promise<string> {
  const { rows } = await tx.query<{ epost: string }>('select lower(email) as epost from auth.users where id = $1', [bruker])
  return rows[0]!.epost
}

/** En økt i Auth, startet med `metode` (som `auth.mfa_amr_claims` fører den). */
export async function nyOkt(tx: Transaction, bruker: string, metode = 'otp'): Promise<string> {
  await somPostgres(tx)
  const { rows } = await tx.query<{ id: string }>('insert into auth.sessions (user_id) values ($1) returning id', [bruker])
  const okt = rows[0]!.id
  await tx.query(
    `insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), $1, now(), now(), $2)`,
    [okt, metode],
  )
  return okt
}

/** Den innloggede i en økt: kontoen, økten og hvordan og når den logget inn. */
export interface Innlogget {
  bruker: string
  okt: string
  amr?: Amr
  /** Adressen i tokenet; ellers kontoens adresse nå. */
  epost?: string
}

export async function somInnlogget(tx: Transaction, hvem: Innlogget): Promise<void> {
  const epost = hvem.epost ?? (await adresse(tx, hvem.bruker))
  await som(tx, 'authenticated', { sub: hvem.bruker, epost, okt: hvem.okt, amr: hvem.amr })
}
