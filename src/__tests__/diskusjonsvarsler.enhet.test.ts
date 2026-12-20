/**
 * Varsler på enheten om nye kommentarer i diskusjonene (#805,
 * docs/enhetsvarsler.md, «Diskusjonene»): formålet `diskusjon` følger varslene
 * i bjella, med de samme mottakerne, den samme tilgangen og valget for
 * `aktive_diskusjoner`, og teksten har bare navnene.
 *
 * Oppsettet: persongalleriet, med syntetiske fornavn så tekstene kan leses.
 * `vanligA` (Ada) har startet begge trådene: en felles på en fagside og en i
 * fortolkningen i fagmiljø A.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { VARSELFORMAL } from '../enhetsvarsler/formal'
import { delAvAppen } from '@delt/enhetsvarsel'
import { navneliste } from '@delt/oppramsing'
import { kortnavn } from '@delt/profil'
import { fortolkningsnokkel, kanoniskAdresse, lesRute } from '../domain/rute'
import { diskusjonsoverskrift, fortolkningsemne, gruppeside, PERSONALNAVN, personalside, STOFFREGISTERSIDE, type Diskusjonsside } from '../diskusjoner/modell'
import { syntetiskeFagsiderSql } from './hjelp/syntetiskeFagsider'
import { avsluttMedlemskap, byggPersongalleri, leggInnTestdata, opprettMedlem, type Person, type Persongalleri, type Testdata } from './hjelp/persongalleri'
import { nyDatabase, opprettBruker, som } from './hjelp/testdatabase'
import { testkopier } from './hjelp/testkopier'
import { nyttAbonnement } from './hjelp/webpush'

const DOK = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hemmelig kommentartekst' }] }] })
/** Ada startet tråden på fagsiden; den syntetiske fagsiden er ikke publisert, så stedet er det generelle. */
const SLUTT = ' har kommentert diskusjonen din om en fagside.'
const FOLGER = ' har kommentert en diskusjon du følger om en fagside.'

const FORNAVN: Partial<Record<Person, string>> = {
  vanligA: 'Ada',
  adminA: 'Bo',
  dobbeltAB: 'Cy',
  systemarkitekt: 'Dag',
  redaktorNasjonal: 'Eva',
  redaktorRessursA: 'Ada',
}

let basis: PGlite
let db: PGlite
// En egen kopi av grunnlaget per test; en kopi forrige test lot stå urørt, brukes om igjen.
const kopier = testkopier(() => basis)
let galleri: Persongalleri
let data: Testdata
/** Primærmedlem i B og også medlem i A, så medlemskapet i A kan avsluttes. */
let fia: string

type Hvem = Person | 'fia'
const id = (p: Hvem) => (p === 'fia' ? fia : galleri.id[p])

const kall = (p: Hvem, sql: string, parametre: unknown[] = []) =>
  som(db, id(p), async (tx) => (await tx.query<Record<string, unknown>>(sql, parametre)).rows[0])

const kommenter = async (p: Hvem, traad: string, svarPa: string | null = null) =>
  (await kall(p, 'insert into public.diskusjonskommentarer (diskusjon_id, forelder_id, tekst) values ($1, $2, $3) returning id', [traad, svarPa, DOK]))!
    .id as string

/** Formålet på, og en enhet. */
const slaPa = async (p: Hvem) => {
  await kall(p, `select public.sett_enhetsvarselvalg('diskusjon', true)`)
  const e = await nyttAbonnement()
  await kall(p, 'select public.lagre_pushabonnement($1, $2, $3)', [e.abonnement.endepunkt, e.abonnement.p256dh, e.abonnement.auth])
}

interface Rad {
  nokkel: string
  tittel: string
  tekst: string
  sti: string
  merke: string
  data: { innlegg: string }
  versjon: number
  fagmiljo_id: string | null
}

const varslene = async (p: Hvem) =>
  (
    await db.query<Rad>(
      `select nokkel, tittel, tekst, sti, merke, data, versjon, fagmiljo_id from intern.enhetsvarsler
       where formal = 'diskusjon' and bruker_id = $1 order by nokkel`,
      [id(p)],
    )
  ).rows

const kontroll = async (p: Hvem, traad: string, innlegg: string) =>
  (
    await db.query<{ ok: boolean }>(`select intern.diskusjon_enhetsvarselkontroll($1, $2, $3, null) as ok`, [
      id(p),
      traad,
      JSON.stringify({ innlegg }),
    ])
  ).rows[0]!.ok

beforeAll(async () => {
  basis = await nyDatabase()
  galleri = await byggPersongalleri(basis)
  data = await leggInnTestdata(basis, galleri)
  fia = await opprettBruker(basis, { brukernavn: 'test.fia', fornavn: 'Fia', etternavn: 'Flytter', rolle: 'user' })
  await opprettMedlem(basis, fia, galleri.fagmiljo.B, { primaer: true })
  await opprettMedlem(basis, fia, galleri.fagmiljo.A)
  for (const [p, navn] of Object.entries(FORNAVN)) {
    await basis.query('update public.profiles set first_name = $2 where id = $1', [galleri.id[p as Person], navn])
  }
}, 180_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

beforeEach(async () => {
  db = await kopier.neste()
})

describe('formålet', () => {
  it('finnes for alle med et aktivt medlemskap, og er av som standard', async () => {
    const formal = (await kall('vanligA', 'select public.mine_enhetsvarselformal() as v'))!.v as { formal: string; pa: boolean }[]
    expect(formal).toContainEqual({ formal: 'diskusjon', pa: false })
    // Appen kjenner det, så bryteren vises.
    expect(VARSELFORMAL.diskusjon?.tittel).toBeTruthy()
  })

  it('planlegger ingenting før formålet er på og det finnes en enhet', async () => {
    await kommenter('adminA', data.fagsidetraad)
    expect(await varslene('vanligA')).toEqual([])
    await kall('vanligA', `select public.sett_enhetsvarselvalg('diskusjon', true)`)
    await kommenter('adminA', data.fagsidetraad)
    expect(await varslene('vanligA')).toEqual([])
    // Varslet i bjella som før.
    const { rows } = await db.query(`select 1 from public.varsler where mottaker_id = $1 and kategori = 'mine_diskusjoner'`, [id('vanligA')])
    expect(rows).toHaveLength(1)
  })
})

describe('varselet', () => {
  it('sier hvem som har kommentert og hvor, og åpner kommentaren, uten teksten eller overskriften', async () => {
    await slaPa('vanligA')
    const k = await kommenter('adminA', data.fagsidetraad)
    expect(await varslene('vanligA')).toEqual([
      {
        nokkel: data.fagsidetraad,
        tittel: 'Nanomol',
        tekst: `Bo${SLUTT}`,
        sti: `#/diskusjon/${data.fagsidetraad}/${k}`,
        merke: `diskusjon:${data.fagsidetraad}`,
        data: { innlegg: k },
        versjon: 1,
        fagmiljo_id: null,
      },
    ])
    expect(JSON.stringify(await varslene('vanligA'))).not.toMatch(/Hemmelig|Felles tråd/)
    // Den som skrev kommentaren, får ikke varsel om den.
    await slaPa('adminA')
    await kommenter('adminA', data.fagsidetraad)
    expect(await varslene('adminA')).toEqual([])
  })

  it('bytter ut varselet om samme tråd og samler navnene, den siste først', async () => {
    await slaPa('vanligA')
    await kommenter('adminA', data.fagsidetraad)
    await kommenter('dobbeltAB', data.fagsidetraad)
    let [v] = await varslene('vanligA')
    expect(v).toMatchObject({ tekst: `Cy og Bo${SLUTT}`, versjon: 2 })
    await kommenter('adminA', data.fagsidetraad)
    ;[v] = await varslene('vanligA')
    expect(v!.tekst).toBe(`Bo og Cy${SLUTT}`)
    await kommenter('systemarkitekt', data.fagsidetraad)
    const sist = await kommenter('redaktorNasjonal', data.fagsidetraad)
    const alle = await varslene('vanligA')
    expect(alle).toHaveLength(1)
    expect(alle[0]).toMatchObject({ tekst: `Eva, Dag og 2 andre${SLUTT}`, sti: `#/diskusjon/${data.fagsidetraad}/${sist}` })
  })

  it('gir hver tråd sitt eget varsel, så de ikke erstatter hverandre', async () => {
    await slaPa('vanligA')
    await kommenter('adminA', data.fagsidetraad)
    await kommenter('adminA', data.fortolkningstraad)
    expect((await varslene('vanligA')).map((v) => v.merke).sort()).toEqual(
      [`diskusjon:${data.fagsidetraad}`, `diskusjon:${data.fortolkningstraad}`].sort(),
    )
  })

  it('skiller to med samme fornavn som chatten gjør', async () => {
    await slaPa('vanligA')
    await kommenter('redaktorRessursA', data.fagsidetraad)
    await kommenter('adminA', data.fagsidetraad)
    // Ada (forfatteren) er mottakeren; den andre Ada skilles bare når to i lista heter det samme.
    expect((await varslene('vanligA'))[0]!.tekst).toBe(`Bo og Ada${SLUTT}`)
    await db.query('update public.profiles set first_name = $2 where id = $1', [id('adminA'), 'Ada'])
    await kommenter('adminA', data.fagsidetraad)
    // Etternavnene i persongalleriet er «adminA» og «redaktorRessursA».
    expect((await varslene('vanligA'))[0]!.tekst).toBe(`Ada A og Ada R${SLUTT}`)
  })

  it('åpner forsiden når enheten bare kan vise delen av appen', () => {
    const sti = `#/diskusjon/${data.fagsidetraad}/${data.fagsidetraad}`
    expect(delAvAppen(sti)).toBe('#/diskusjon')
    for (const del of ['#/diskusjon', '#/diskusjon/', '#/ide', '#/IDE']) {
      expect(lesRute(del).side, del).toBe('forside')
      expect(kanoniskAdresse(del), del).toBe('#/')
    }
    expect(lesRute('#/diskusjonene').side).toBe('ukjent')
  })
})

describe('de samme mottakerne og valgene som bjella', () => {
  it('varsler dem som har vært aktive i tråden, til de slår kategorien av i varselinnstillingene', async () => {
    await kommenter('adminA', data.fagsidetraad)
    await slaPa('adminA')
    await kommenter('dobbeltAB', data.fagsidetraad)
    expect((await varslene('adminA')).map((v) => v.tekst)).toEqual([`Cy${FOLGER}`])

    await db.query(`insert into public.brukerinnstillinger (bruker_id, nokkel, verdi) values ($1, 'varsler.valg', '{"aktive_diskusjoner": false}')`, [
      id('adminA'),
    ])
    const k = await kommenter('systemarkitekt', data.fagsidetraad)
    // Det ventende varselet er ikke byttet ut, og kontrollen stopper det.
    expect((await varslene('adminA')).map((v) => v.tekst)).toEqual([`Cy${FOLGER}`])
    expect(await kontroll('adminA', data.fagsidetraad, k)).toBe(false)
  })

  it('varsler aldri den som ikke lenger kan lese tråden', async () => {
    await kommenter('fia', data.fortolkningstraad)
    await slaPa('fia')
    await avsluttMedlemskap(db, fia, galleri.fagmiljo.A)
    await kommenter('adminA', data.fortolkningstraad)
    expect(await varslene('fia')).toEqual([])
  })
})

describe('kontrollen rett før utsending', () => {
  it('slipper varselet gjennom så lenge kommentaren er ulest og står', async () => {
    await slaPa('vanligA')
    const k = await kommenter('adminA', data.fagsidetraad)
    expect(await kontroll('vanligA', data.fagsidetraad, k)).toBe(true)
    // Ikke for en annen tråd, et annet innlegg eller med et fagmiljø.
    expect(await kontroll('vanligA', data.fortolkningstraad, k)).toBe(false)
    expect(
      (await db.query<{ ok: boolean }>(`select intern.diskusjon_enhetsvarselkontroll($1, $2, $3, $4) as ok`, [
        id('vanligA'),
        data.fagsidetraad,
        JSON.stringify({ innlegg: k }),
        galleri.fagmiljo.A,
      ])).rows[0]!.ok,
    ).toBe(false)
    expect(await kontroll('vanligA', 'ikke-en-id', k)).toBe(false)
  })

  it('stopper det når tråden er lest', async () => {
    await slaPa('vanligA')
    const k = await kommenter('adminA', data.fagsidetraad)
    await kall('vanligA', 'select public.merk_diskusjon_sett($1, now() + interval $$1 minute$$)', [data.fagsidetraad])
    expect(await kontroll('vanligA', data.fagsidetraad, k)).toBe(false)
  })

  it('stopper det når kommentaren er slettet', async () => {
    await slaPa('vanligA')
    const k = await kommenter('adminA', data.fagsidetraad)
    await kall('adminA', 'delete from public.diskusjonskommentarer where id = $1', [k])
    expect(await kontroll('vanligA', data.fagsidetraad, k)).toBe(false)
  })

  it('stopper det når medlemskapet i fagmiljøet tråden hører til, er avsluttet', async () => {
    await kommenter('fia', data.fortolkningstraad)
    await slaPa('fia')
    const k = await kommenter('adminA', data.fortolkningstraad)
    expect(await varslene('fia')).toHaveLength(1)
    expect(await kontroll('fia', data.fortolkningstraad, k)).toBe(true)
    await avsluttMedlemskap(db, fia, galleri.fagmiljo.A)
    expect(await kontroll('fia', data.fortolkningstraad, k)).toBe(false)
  })

  it('går gjennom den felles kontrollen før utsending', async () => {
    await slaPa('vanligA')
    await kommenter('adminA', data.fagsidetraad)
    const { rows } = await db.query<{ ok: boolean }>(
      `select intern.enhetsvarsel_tillatt(v) as ok from intern.enhetsvarsler v where v.formal = 'diskusjon' and v.bruker_id = $1`,
      [id('vanligA')],
    )
    expect(rows).toEqual([{ ok: true }])
    await kall('vanligA', `select public.sett_enhetsvarselvalg('diskusjon', false)`)
    const etter = await db.query<{ ok: boolean }>(
      `select intern.enhetsvarsel_tillatt(v) as ok from intern.enhetsvarsler v where v.formal = 'diskusjon' and v.bruker_id = $1`,
      [id('vanligA')],
    )
    expect(etter.rows).toEqual([{ ok: false }])
  })
})

describe('navnene', () => {
  it('er de samme korte navnene som i chatten', async () => {
    const personer: [Person, string, string][] = [
      ['vanligA', 'Ola', 'Nordmann'],
      ['adminA', 'ola ', 'Aas'],
      ['dobbeltAB', 'Kari', 'Berg'],
      ['systemarkitekt', 'Kari', 'Bakke'],
      ['redaktorNasjonal', 'Per', ''],
      ['redaktorRessursA', 'Per', 'Holm'],
      ['adminB', '', 'Uten Fornavn'],
      ['vanligB', '', ''],
    ]
    for (const [p, fornavn, etternavn] of personer) {
      await db.query('update public.profiles set first_name = $2, last_name = $3 where id = $1', [id(p), fornavn, etternavn])
    }
    const ider = personer.map(([p]) => id(p))
    const { rows } = await db.query<{ id: string; first_name: string; last_name: string; username: string }>(
      'select id, first_name, last_name, username from public.profiles where id = any($1)',
      [ider],
    )
    const forventet = kortnavn(rows)
    for (const utvalg of [ider, ider.slice(0, 2), ider.slice(2, 4), ider.slice(4)]) {
      const svar = await db.query<{ n: string[] }>('select intern.varselnavn($1) as n', [utvalg])
      const iUtvalg = kortnavn(rows.filter((r) => utvalg.includes(r.id)))
      expect(svar.rows[0]!.n).toEqual(utvalg.map((i) => iUtvalg.get(i)))
    }
    expect(forventet.get(id('vanligA'))).toBe('Ola N')
  })
})

describe('stedet', () => {
  /** Stedet i varselet, og det samme slik appen sier det over diskusjonene («Diskusjoner om …»). */
  const sted = async (side: string, fagmiljo: string | null = null) =>
    (await db.query<{ s: string }>('select intern.diskusjonssted($1, $2) as s', [side, fagmiljo])).rows[0]!.s
  const somAppen = (side: string, emne: string) => diskusjonsoverskrift(side as Diskusjonsside, emne).replace(/^Diskusjoner /, '')

  it('er det samme som i overskriften over diskusjonene i appen', async () => {
    // En publisert fagside.
    await som(db, id('systemarkitekt'), (tx) =>
      tx.exec(syntetiskeFagsiderSql({ sider: 1, elementerPerSide: 1, referanserPerSide: 3, uvedkommendeReferanser: 0, tekstlengde: 20 })),
    )
    const side = (await db.query<{ slug: string; navn: string }>(`select slug, navn from public.infosider where tilstand = 'publisert' order by navn limit 1`)).rows[0]!
    expect(await sted(`stoff:${side.slug}`)).toBe(somAppen(`stoff:${side.slug}`, side.navn))
    expect(await sted(`stoff:${side.slug}`)).toMatch(/^om fagsiden til syntetisk stoff/)

    // Fortolkningene i fagmiljøenes analyttkataloger, med nøkkelen appen gir dem.
    const oppforinger = (
      await db.query<{ fagmiljo: string; koder: string; visningsnavn: string }>(
        `select o.fagmiljo_id as fagmiljo, o.visningsnavn,
           (select string_agg(k.kode, ' · ' order by k.posisjon) from public.analyttkatalog_koder k where k.fagmiljo_id = o.fagmiljo_id and k.nokkel = o.nokkel) as koder
         from public.analyttkatalog_oppforinger o order by o.fagmiljo_id, o.posisjon`,
      )
    ).rows.filter((o) => o.koder)
    expect(oppforinger.length).toBeGreaterThan(0)
    const sett = new Set<string>()
    for (const o of oppforinger) {
      const fside = `fortolkning:${fortolkningsnokkel(o.koder)}`
      if (sett.has(`${o.fagmiljo}|${fside}`)) continue
      sett.add(`${o.fagmiljo}|${fside}`)
      expect(await sted(fside, o.fagmiljo), fside).toBe(somAppen(fside, fortolkningsemne({ kode: o.koder, visningsnavn: o.visningsnavn })))
    }

    // Stoffregisteret og en gruppe.
    expect(await sted(STOFFREGISTERSIDE)).toBe(somAppen(STOFFREGISTERSIDE, 'Stoffregisteret'))
    const gruppe = (await kall('adminA', 'select public.opprett_gruppe($1, $2, $3) as g', ['Lithiumgruppen', 'Syntetisk', galleri.fagmiljo.A]))!.g as string
    expect(await sted(gruppeside(gruppe))).toBe(somAppen(gruppeside(gruppe), 'Lithiumgruppen'))

    // Personal i et fagmiljø (#970).
    const personal = personalside(galleri.fagmiljo.B)
    expect(await sted(personal, galleri.fagmiljo.B)).toBe(somAppen(personal, PERSONALNAVN))
  })

  it('er det generelle når siden ikke finnes', async () => {
    expect(await sted('stoff:finnes-ikke')).toBe('om en fagside')
    expect(await sted('fortolkning:finnes-ikke', galleri.fagmiljo.A)).toBe('om en fortolkning')
    expect(await sted('gruppe:00000000-0000-4000-8000-000000000000')).toBe('i en gruppe')
  })

  it('står i varselet, med «diskusjonen din» bare for den som startet den', async () => {
    await som(db, id('systemarkitekt'), (tx) =>
      tx.exec(syntetiskeFagsiderSql({ sider: 1, elementerPerSide: 1, referanserPerSide: 3, uvedkommendeReferanser: 0, tekstlengde: 20 })),
    )
    const side = (await db.query<{ slug: string; navn: string }>(`select slug, navn from public.infosider where tilstand = 'publisert' order by navn limit 1`)).rows[0]!
    // Den publiserte fagsiden får nøkkelen til siden tråden står på.
    await db.query(`update public.infosider set slug = 'syntetisk-stoff' where slug = $1`, [side.slug])
    await kommenter('adminA', data.fagsidetraad)
    await slaPa('vanligA')
    await slaPa('adminA')
    await kommenter('dobbeltAB', data.fagsidetraad)
    const navn = side.navn.charAt(0).toLowerCase() + side.navn.slice(1)
    expect((await varslene('vanligA'))[0]!.tekst).toBe(`Cy og Bo har kommentert diskusjonen din om fagsiden til ${navn}.`)
    expect((await varslene('adminA'))[0]!.tekst).toBe(`Cy har kommentert en diskusjon du følger om fagsiden til ${navn}.`)
  })
})

describe('navnelista', () => {
  it('er den samme i databasen som i appen', async () => {
    const navn = ['Ada', 'Bo', 'Cy', 'Dag', 'Eva']
    for (let n = 0; n <= navn.length; n++) {
      const { rows } = await db.query<{ t: string }>('select intern.navneliste($1) as t', [navn.slice(0, n)])
      expect(rows[0]!.t).toBe(navneliste(navn.slice(0, n)))
    }
  })
})
