/**
 * Databasen avviser fødselsnumre også på de eldre skrivefeltene (#446 punkt 1,
 * docs/pasientopplysninger.md): diskusjonene, idéene, gruppene,
 * gruppeoppgavene og endringsforslagene. Bare en tekst som er ny eller
 * endret, kontrolleres; rader som finnes, berøres ikke. Alle numrene lages av
 * syntetiske datoer; ingen gyldige fødselsnumre står i repoet.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { PASIENTREGEL } from '@delt/pasientopplysninger'
import { syntetiskPersonnummer } from './hjelp/syntetiskPersonnummer'
import { feilFra, nyDatabase, opprettBruker, som } from './hjelp/testdatabase'

const FNR = syntetiskPersonnummer(14, 3, 87)
const AVVIST = { code: '22023', message: PASIENTREGEL.avvist }
const DOK = (...deler: object[]) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: deler }] })
const tekst = (t: string, marks?: object[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })

/** Tabellene og tekstkolonnene som kontrolleres, som i migrasjonen. */
const FLATER: Record<string, string[]> = {
  diskusjoner: ['tittel', 'tekst'],
  diskusjonskommentarer: ['tekst'],
  ideer: ['tittel', 'tekst'],
  idekommentarer: ['tekst'],
  gruppeoppgaver: ['tittel', 'beskrivelse'],
  grupper: ['navn', 'beskrivelse'],
  endringsforslag: ['forslag', 'begrunnelse', 'kilder', 'vedtak_begrunnelse'],
  endringsforslag_hendelser: ['tekst'],
}

let db: PGlite
let ada: string

const sql = <T = Record<string, unknown>>(bruker: string, tekst: string, parametre: unknown[] = []) =>
  som(db, bruker, async (tx) => (await tx.query<T>(tekst, parametre)).rows)

beforeAll(async () => {
  db = await nyDatabase()
  ada = await opprettBruker(db, { brukernavn: 'ada.l', fornavn: 'Ada', etternavn: 'Lovelace', rolle: 'user' })
  // En tabell med de samme slagene kolonner, så regelen kan prøves uten hver tabells forutsetninger.
  await db.exec(`
    create table public.provetekster (id int primary key, tittel text, tekst jsonb, kilder jsonb, annet int);
    create trigger avvis_personnummer before insert or update of tittel, tekst, kilder on public.provetekster
      for each row execute function intern.avvis_personnummer('tittel', 'tekst', 'kilder');
  `)
}, 60_000)

describe('fødselsnumre på de eldre skrivefeltene (#446)', () => {
  it('hver flate har utløseren på tekstkolonnene sine', async () => {
    const { rows } = await db.query<{ tabell: string; def: string }>(
      `select c.relname as tabell, pg_get_triggerdef(t.oid) as def
       from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where t.tgname = 'avvis_personnummer' and n.nspname = 'public' and c.relname <> 'provetekster'`,
    )
    const funnet = Object.fromEntries(rows.map((r) => [r.tabell, r.def]))
    expect(Object.keys(funnet).sort()).toEqual(Object.keys(FLATER).sort())
    for (const [tabell, kolonner] of Object.entries(FLATER)) {
      expect(funnet[tabell]).toContain('BEFORE INSERT OR UPDATE')
      expect(funnet[tabell]).toContain(`avvis_personnummer(${kolonner.map((k) => `'${k}'`).join(', ')})`)
    }
  })

  it('avviser et nummer i tekst, i riktekst også når formateringen deler det, og i kildene', async () => {
    const sett = (id: number, felt: string, verdi: string) => db.query(`insert into public.provetekster (id, ${felt}) values ($1, $2)`, [id, verdi])
    expect(await feilFra(() => sett(1, 'tittel', `Pasient ${FNR}`))).toMatchObject(AVVIST)
    expect(await feilFra(() => sett(2, 'tekst', DOK(tekst(`Se ${FNR}.`))))).toMatchObject(AVVIST)
    expect(await feilFra(() => sett(3, 'tekst', DOK(tekst(FNR.slice(0, 6)), tekst(FNR.slice(6), [{ type: 'bold' }]))))).toMatchObject(AVVIST)
    expect(await feilFra(() => sett(4, 'kilder', JSON.stringify([{ tekst: 'Notat' }, { tekst: `Nr. ${FNR}` }])))).toMatchObject(AVVIST)
    // Vanlige tall, tomme felt og to avsnitt som bare står etter hverandre, går.
    await sett(5, 'tittel', 'Konsentrasjonen var 1250 nmol/L')
    await sett(6, 'tekst', JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [tekst(FNR.slice(0, 6))] }, { type: 'paragraph', content: [tekst(FNR.slice(6))] }] }))
    await db.query('insert into public.provetekster (id) values (7)')
  })

  it('berører ikke rader som finnes, før teksten endres', async () => {
    // En eldre rad med et nummer, lagt inn forbi utløserne som før regelen.
    await db.exec(`set session_replication_role = replica; insert into public.provetekster (id, tittel) values (10, 'Gammel ${FNR}'); set session_replication_role = origin;`)
    await db.query('update public.provetekster set annet = 1, tittel = tittel where id = 10')
    expect(await feilFra(() => db.query(`update public.provetekster set tittel = $1 where id = 10`, [`Ny ${FNR}`]))).toMatchObject(AVVIST)
    await db.query(`update public.provetekster set tittel = 'Rettet' where id = 10`)
  })

  it('når brukeren som skriver selv, også der den innloggede skriver rett i tabellen', async () => {
    const ide = (tittel: string, tekst: string | null = null) =>
      sql(ada, `insert into public.ideer (kategori, tittel, tekst) values ('fag', $1, $2) returning id`, [tittel, tekst])
    expect(await feilFra(() => ide(`Idé ${FNR}`))).toMatchObject(AVVIST)
    expect(await feilFra(() => ide('Idé', DOK(tekst(FNR))))).toMatchObject(AVVIST)
    const [{ id }] = (await ide('En idé')) as [{ id: string }]
    expect(await feilFra(() => sql(ada, 'insert into public.idekommentarer (ide_id, tekst) values ($1, $2)', [id, DOK(tekst(FNR))]))).toMatchObject(AVVIST)

    const kategori = (await sql<{ id: string }>(ada, `select public.opprett_diskusjonskategori('stoff:testside-446', 'Dosering', '💊') as id`))[0]!.id
    expect(
      await feilFra(() => sql(ada, 'select public.opprett_diskusjon($1, $2, $3, $4)', ['stoff:testside-446', kategori, 'Tråd', DOK(tekst(FNR))])),
    ).toMatchObject(AVVIST)
  })
})
