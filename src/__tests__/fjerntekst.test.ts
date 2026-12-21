/**
 * «Fjern teksten» (#446 punkt 2, K1–K4 i docs/pasientopplysninger.md):
 * systemarkitektene kan fjerne teksten der appen ellers ikke lar noen fjerne
 * den — en overført idé og tråden dens, en oppgave i en arkivert gruppe, et
 * endringsforslag og tidslinjen. Hver fjerning føres i tilgangsloggen uten
 * teksten, og tilgangsloggen tar ikke lenger kopi av gruppens beskrivelse
 * (K3). Bare syntetiske data.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { gjorTilSystemarkitekt } from './hjelp/persongalleri'
import { feilFra, nyDatabase, opprettBruker, som } from './hjelp/testdatabase'

const DOK = (tekst: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
const FJERNET = 'Teksten er fjernet.'

let db: PGlite
let arkitekt: string
let ada: string

const sql = <T = Record<string, unknown>>(bruker: string, tekst: string, parametre: unknown[] = []) =>
  som(db, bruker, async (tx) => (await tx.query<T>(tekst, parametre)).rows)
const fjern = (bruker: string, slag: string, id: string) => sql(bruker, 'select public.fjern_tekst($1, $2)', [slag, id])
/** Legger inn rader forbi utløserne og fremmednøklene, som om de sto der fra før. */
const fraFor = (setning: string, parametre: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.query('set local session_replication_role = replica')
    return (await tx.query<{ id: string }>(setning, parametre)).rows[0]!.id
  })
const logg = async (handling: string) =>
  (await db.query<{ aktor: string; grunn: string; foer: unknown; etter: unknown }>('select aktor, grunn, foer, etter from public.tilgangslogg where handling = $1 order by id', [handling])).rows

beforeAll(async () => {
  db = await nyDatabase()
  arkitekt = await opprettBruker(db, { brukernavn: 'arkitekt', fornavn: 'Ark', etternavn: 'Itekt', rolle: 'admin' })
  await gjorTilSystemarkitekt(db, arkitekt)
  ada = await opprettBruker(db, { brukernavn: 'ada.l', fornavn: 'Ada', etternavn: 'Lovelace', rolle: 'user' })
}, 60_000)

describe('«Fjern teksten» for systemarkitektene (#446)', () => {
  it('fjerner teksten i en overført idé og i den frosne tråden, og fører det i loggen uten teksten', async () => {
    const [{ id: ide }] = (await sql<{ id: string }>(ada, `insert into public.ideer (kategori, tittel, tekst) values ('fag', 'Sensitiv tittel', $1) returning id`, [DOK('Sensitiv tekst')])) as [{ id: string }]
    const [{ id: kommentar }] = (await sql<{ id: string }>(ada, 'insert into public.idekommentarer (ide_id, tekst) values ($1, $2) returning id', [ide, DOK('Sensitiv kommentar')])) as [{ id: string }]
    await sql(arkitekt, 'select public.overfor_ide($1)', [ide])
    // Den overførte idéen og tråden er frosset, også for forfatteren.
    expect(await feilFra(() => sql(ada, 'delete from public.idekommentarer where id = $1', [kommentar]))).toMatchObject({ code: '42501' })

    // Bare systemarkitektene.
    expect(await feilFra(() => fjern(ada, 'ide', ide))).toMatchObject({ code: '42501' })

    await fjern(arkitekt, 'ide', ide)
    await fjern(arkitekt, 'idekommentar', kommentar)
    const [i] = (await db.query<{ tittel: string; tekst: unknown }>('select tittel, tekst from public.ideer where id = $1', [ide])).rows
    expect(i).toEqual({ tittel: FJERNET, tekst: null })
    const [k] = (await db.query('select tekst, forfatter_id, slettet from public.idekommentarer where id = $1', [kommentar])).rows
    expect(k).toEqual({ tekst: null, forfatter_id: null, slettet: true })
    // Sporet til oppgaven står.
    expect((await db.query('select 1 from public.oppgaver where ide_id = $1', [ide])).rows).toHaveLength(1)

    const linjer = await logg('ideer.update')
    expect(linjer.at(-1)).toEqual({ aktor: arkitekt, grunn: 'Teksten er fjernet av en systemarkitekt.', foer: { id: ide }, etter: { id: ide, tekst_fjernet: true } })
    expect(JSON.stringify(await logg('idekommentarer.update'))).not.toContain('Sensitiv')
  })

  it('fjerner teksten i et endringsforslag og en hendelse i tidslinjen, som ellers ikke kan endres', async () => {
    const forslag = await fraFor(
      `insert into public.endringsforslag (ressurs_id, grunnrevisjon, forslag, begrunnelse, kilder, vedtak_begrunnelse)
       values (gen_random_uuid(), 1, 'Sensitivt forslag', 'Sensitiv begrunnelse', $1, null) returning id`,
      [JSON.stringify([{ tekst: 'Sensitiv kilde' }])],
    )
    const hendelse = await fraFor(`insert into public.endringsforslag_hendelser (forslag_id, art, tekst) values ($1, 'kommentar', 'Sensitiv kommentar') returning id::text as id`, [forslag])
    expect(await feilFra(() => db.query(`update public.endringsforslag_hendelser set tekst = 'x' where id = $1::bigint`, [hendelse]))).toMatchObject({ code: '42501' })

    await fjern(arkitekt, 'endringsforslag', forslag)
    await fjern(arkitekt, 'forslagshendelse', hendelse)
    const [f] = (await db.query('select forslag, begrunnelse, kilder, vedtak_begrunnelse from public.endringsforslag where id = $1', [forslag])).rows
    expect(f).toEqual({ forslag: FJERNET, begrunnelse: FJERNET, kilder: [], vedtak_begrunnelse: null })
    const [h] = (await db.query('select tekst from public.endringsforslag_hendelser where id = $1::bigint', [hendelse])).rows
    expect(h).toEqual({ tekst: FJERNET })
    // Låsen er på igjen etterpå.
    expect(await feilFra(() => db.query(`update public.endringsforslag_hendelser set tekst = 'x' where id = $1::bigint`, [hendelse]))).toMatchObject({ code: '42501' })
  })

  it('fjerner teksten i en oppgave, også i en arkivert gruppe, og sier fra når raden ikke finnes', async () => {
    const oppgave = await fraFor(`insert into public.gruppeoppgaver (gruppe_id, tittel, beskrivelse) values (gen_random_uuid(), 'Sensitiv oppgave', $1) returning id`, [DOK('Sensitiv')])
    await fjern(arkitekt, 'gruppeoppgave', oppgave)
    const [o] = (await db.query('select tittel, beskrivelse from public.gruppeoppgaver where id = $1', [oppgave])).rows
    expect(o).toEqual({ tittel: FJERNET, beskrivelse: null })

    expect(await feilFra(() => fjern(arkitekt, 'ide', '00000000-0000-4000-8000-000000000000'))).toMatchObject({ code: 'P0002' })
    expect(await feilFra(() => fjern(arkitekt, 'ukjent', oppgave))).toMatchObject({ code: '22023' })
  })

  it('K3: tilgangsloggen har ikke gruppens beskrivelse, bare at den ble endret', async () => {
    const gruppe = await fraFor(`insert into public.grupper (navn, beskrivelse, art) values ('Syntetisk gruppe', 'Gammel beskrivelse', 'tverrfaglig') returning id`)
    await db.query(`update public.grupper set beskrivelse = 'Ny beskrivelse' where id = $1`, [gruppe])
    const [linje] = (await db.query<{ foer: Record<string, unknown>; etter: Record<string, unknown> }>(
      `select foer, etter from public.tilgangslogg where handling = 'grupper.update' and etter ->> 'id' = $1`,
      [gruppe],
    )).rows
    expect(linje!.foer).not.toHaveProperty('beskrivelse')
    expect(linje!.etter).not.toHaveProperty('beskrivelse')
    expect(linje!.etter).toMatchObject({ beskrivelse_endret: true, navn: 'Syntetisk gruppe' })
  })
})
