/**
 * Nanomeldingene i databasen (docs/nanomeldinger.md, «Testene»): tilgangen
 * lokalt og nasjonalt, skrivingen, svarene, reaksjonene, lesingen, levetiden,
 * modereringen og det som følger med (profilene, sanntiden, kopiene).
 *
 * Testene bruker persongalleriet og kaller databasen slik nettleseren gjør
 * det, som den innloggede. Hver test får sin egen kopi av databasen. `L` er
 * den lokale samtalen i fagmiljø A, `N` den nasjonale.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PASIENTREGEL } from '@delt/pasientopplysninger'
import { NANO_KONTROLL_SQL, NANO_RYDD_SQL } from '../drift/gruppechatLagringstid'
import { UTELATTE_TABELLER } from '../drift/sikkerhetskopi/manifest'
import {
  lesNanoapning,
  lesNanoendringer,
  lesNanomelding,
  lesNanoside,
  lesNanouleste,
  NANOGRENSER,
  type Formatspenn,
  type Nanotilstand,
} from '../nanomeldinger/modell'
import { avsluttMedlemskap, byggPersongalleri, fjernAlleMedlemskap, type Person, type Persongalleri } from './hjelp/persongalleri'
import { syntetiskPersonnummer } from './hjelp/syntetiskPersonnummer'
import { feilFra, nyDatabase, som } from './hjelp/testdatabase'
import { testkopier } from './hjelp/testkopier'

let basis: PGlite
let db: PGlite
// En egen kopi av grunnlaget per test; en kopi forrige test lot stå urørt, brukes om igjen.
const kopier = testkopier(() => basis)
let galleri: Persongalleri
let L: string
let N: string

const id = (p: Person) => galleri.id[p]
const INGEN = '00000000-0000-4000-8000-00000000dead'
const SAMTALEAVSLAG = { kode: '42501', melding: 'Samtalen finnes ikke, eller du har ikke tilgang til den.' }
const MELDINGSAVSLAG = { kode: '42501', melding: 'Meldingen finnes ikke, eller du har ikke tilgang til den.' }
const UTEN_MEDLEMSKAP = { kode: '42501', melding: 'Du har ikke lenger et aktivt medlemskap i OUSFAR.' }

const somPerson = <T>(person: Person, sql: string, parametre: unknown[] = [], i: PGlite = db) =>
  som(i, id(person), async (tx) => (await tx.query<T>(sql, parametre)).rows)

const verdi = async <T>(person: Person, sql: string, parametre: unknown[] = [], i: PGlite = db): Promise<T> =>
  Object.values((await somPerson<Record<string, T>>(person, sql, parametre, i))[0]!)[0] as T

const feil = async (arbeid: () => Promise<unknown>) => {
  const f = await feilFra(arbeid)
  return f ? { kode: f.code, melding: f.message } : null
}

let teller = 0
const nyKlientId = () => `00000000-0000-4000-9000-${String(++teller).padStart(12, '0')}`

const apne = async (p: Person, i: PGlite = db) => lesNanoapning(await verdi(p, 'select public.apne_nanomeldinger()', [], i))!
const les = async (p: Person, samtale: string, forNr: number | null = null, antall = 40) =>
  lesNanoside(await verdi(p, 'select public.les_nanomeldinger($1, $2, $3)', [samtale, forNr, antall]))!
const endringer = async (p: Person, tilstand: Nanotilstand[]) =>
  lesNanoendringer(await verdi(p, 'select public.nanomeldinger_endringer($1::jsonb)', [JSON.stringify(tilstand)]))!
const endring = async (p: Person, samtale: string, etter = 0, fraNr: number | null = null) =>
  (await endringer(p, [{ samtale, etter, fra_nr: fraNr }])).samtaler[0]!
const send = async (
  p: Person,
  samtale: string,
  tekst = 'Hei',
  { format = [], svarTil = null, klientId = nyKlientId() }: { format?: Formatspenn[]; svarTil?: string | null; klientId?: string } = {},
) =>
  lesNanomelding(
    await verdi(p, 'select public.send_nanomelding($1, $2, $3, $4::jsonb, $5)', [samtale, klientId, tekst, JSON.stringify(format), svarTil]),
  )!
const endre = async (p: Person, melding: string, tekst: string, format: Formatspenn[] = []) =>
  lesNanomelding(await verdi(p, 'select public.endre_nanomelding($1, $2, $3::jsonb)', [melding, tekst, JSON.stringify(format)]))!
const slett = (p: Person, melding: string) => verdi(p, 'select public.slett_nanomelding($1)', [melding])
const reager = async (p: Person, melding: string, emoji = '👍') =>
  lesNanomelding(await verdi(p, 'select public.reager_nanomelding($1, $2)', [melding, emoji]))!
const merk = async (p: Person, samtale: string, nr: number[] | null = null) =>
  lesNanouleste(await verdi(p, 'select public.merk_nanomeldinger_lest($1, $2::bigint[])', [samtale, nr]))

/** Rader direkte i databasen, forbi radsikkerheten. */
const rader = async <T>(sql: string, parametre: unknown[] = []) => (await db.query<T>(sql, parametre)).rows
const antall = async (tabell: string) => (await rader<{ n: number }>(`select count(*)::int as n from ${tabell}`))[0]!.n

/** Flytter publiseringen av meldingen bakover i tid. */
const eldes = (melding: string, hvorLenge: string) =>
  db.query(`update public.nanomeldinger set skrevet_kl = now() - $2::interval where id = $1`, [melding, hvorLenge])

/** Hver inngang til samtalen og meldingen, med feilen den gir (null: gikk). */
async function innganger(p: Person, samtale: string, melding: string) {
  return {
    les: await feil(() => les(p, samtale)),
    send: await feil(() => send(p, samtale)),
    merk: await feil(() => merk(p, samtale)),
    endre: await feil(() => endre(p, melding, 'Endret')),
    slett: await feil(() => slett(p, melding)),
    reager: await feil(() => reager(p, melding)),
  }
}

const UTEN_TILGANG = {
  les: SAMTALEAVSLAG,
  send: SAMTALEAVSLAG,
  merk: SAMTALEAVSLAG,
  endre: MELDINGSAVSLAG,
  slett: MELDINGSAVSLAG,
  reager: MELDINGSAVSLAG,
}

const ALLE_UTEN_MEDLEMSKAP = Object.fromEntries(Object.keys(UTEN_TILGANG).map((k) => [k, UTEN_MEDLEMSKAP]))

beforeAll(async () => {
  basis = await nyDatabase()
  galleri = await byggPersongalleri(basis)
  const apnet = await apne('vanligA', basis)
  L = apnet.lokal!.samtale
  N = apnet.nasjonal.samtale
}, 180_000)

afterAll(async () => {
  await kopier.lukk()
  await basis.close()
})

beforeEach(async () => {
  db = await kopier.neste()
})

describe('åpningen', () => {
  it('gir den lokale samtalen i fagmiljøet den innloggede arbeider i, den nasjonale og grensene', async () => {
    const a = await apne('vanligA')
    expect(a.fagmiljo).toMatchObject({ id: galleri.fagmiljo.A, navn: 'OUS Klinisk farmakologi' })
    expect(a.lokal).toMatchObject({ samtale: L, meldinger: [], flere_eldre: false, uleste: [], uleste_antall: 0, kan_moderere: false })
    expect(a.nasjonal).toMatchObject({ samtale: N, meldinger: [] })
    expect(a.grenser).toEqual({ ...NANOGRENSER, reaksjoner: [...NANOGRENSER.reaksjoner] })
    expect(Number.isNaN(Date.parse(a.tid))).toBe(false)
  })

  it('gir hvert fagmiljø sin egen lokale samtale, og alle den samme nasjonale', async () => {
    const b = await apne('vanligB')
    expect(b.fagmiljo?.id).toBe(galleri.fagmiljo.B)
    expect(b.lokal!.samtale).not.toBe(L)
    expect(b.nasjonal.samtale).toBe(N)
    expect((await apne('adminA')).lokal).toMatchObject({ samtale: L, kan_moderere: true })
  })

  it('gir ingen lokal samtale til en systemarkitekt som ser på et fagmiljø hen ikke er medlem av', async () => {
    await verdi('systemarkitekt', 'select public.velg_arbeidsfagmiljo($1)', [galleri.fagmiljo.B])
    const a = await apne('systemarkitekt')
    expect(a.fagmiljo?.id).toBe(galleri.fagmiljo.B)
    expect(a.lokal).toBeNull()
    expect(a.nasjonal).toMatchObject({ samtale: N, kan_moderere: true })
  })

  it('avgjør moderatorretten én gang per samtale, ikke én gang per melding (#1077)', async () => {
    // Fellesuttrykket med svaret er `materialized` i begge funksjonene som
    // lager meldingene (20261220084100_nanomeldinger_moderering_en_gang.sql);
    // uten det kalles `intern.kan_moderere_nanosamtale` for hver melding.
    for (let i = 0; i < 6; i++) await send('vanligA', L)
    await send('vanligA', N)
    await db.exec(`set track_functions = 'all'`)
    const kall = (sql: string, parametre: unknown[] = []) =>
      som(db, id('adminA'), async (tx) => {
        const teller = async () =>
          (await tx.query<{ n: number }>(
            `select coalesce(sum(calls), 0)::int as n from pg_stat_xact_user_functions where schemaname = 'intern' and funcname = 'kan_moderere_nanosamtale'`,
          )).rows[0]!.n
        const for_ = await teller()
        await tx.query(sql, parametre)
        return (await teller()) - for_
      })
    // To samtaler (den lokale og den nasjonale), sju meldinger.
    expect(await kall('select public.apne_nanomeldinger()')).toBe(2)
    const tilstand = [L, N].map((samtale) => ({ samtale, etter: 0, fra_nr: null }))
    expect(await kall('select public.nanomeldinger_endringer($1::jsonb)', [JSON.stringify(tilstand)])).toBe(2)
  })

  it('avviser den som ikke har aktivt medlemskap, og den som ikke er innlogget', async () => {
    expect(await feil(() => apne('utenMedlemskap'))).toEqual(UTEN_MEDLEMSKAP)
    expect(await feil(() => apne('tidligereAdmin'))).toEqual(UTEN_MEDLEMSKAP)
    expect((await feilFra(() => som(db, null, (tx) => tx.query('select public.apne_nanomeldinger()'))))?.code).toBe('42501')
  })
})

describe('tilgangen', () => {
  const LESER_LOKAL_A: readonly Person[] = ['vanligA', 'adminA', 'dobbeltAB', 'systemarkitekt']
  const LESER_IKKE_LOKAL_A: readonly Person[] = ['vanligB', 'adminB', 'arkitektB', 'avsluttetA']
  const UTEN: readonly Person[] = ['utenMedlemskap', 'tidligereAdmin']

  it('lar bare aktive medlemmer i fagmiljøet nå den lokale samtalen, gjennom hver inngang', async () => {
    const m = await send('vanligA', L)
    for (const p of LESER_LOKAL_A) {
      expect((await les(p, L)).meldinger.map((x) => x.id), p).toEqual([m.id])
      expect((await endring(p, L)).tilgang, p).toBe(true)
    }
    for (const p of LESER_IKKE_LOKAL_A) {
      expect(await innganger(p, L, m.id), p).toEqual(UTEN_TILGANG)
      expect(await endring(p, L), p).toMatchObject({ samtale: L, tilgang: false, meldinger: [], uleste: [], uleste_antall: 0 })
    }
    for (const p of UTEN) {
      expect(await innganger(p, L, m.id), p).toEqual(ALLE_UTEN_MEDLEMSKAP)
      expect(await feil(() => endring(p, L)), p).toEqual(UTEN_MEDLEMSKAP)
    }
    expect(await antall('public.nanomeldinger')).toBe(1)
    expect(await antall('public.nanoreaksjoner')).toBe(0)
  })

  it('lar alle med aktivt medlemskap nå den nasjonale samtalen, og ingen andre', async () => {
    const m = await send('vanligA', N)
    for (const p of [...LESER_LOKAL_A, ...LESER_IKKE_LOKAL_A]) {
      expect((await les(p, N)).meldinger.map((x) => x.id), p).toEqual([m.id])
    }
    for (const p of UTEN) expect(await innganger(p, N, m.id), p).toEqual(ALLE_UTEN_MEDLEMSKAP)
  })

  it('svarer likt for en samtale og en melding som ikke finnes', async () => {
    expect(await innganger('vanligA', INGEN, INGEN)).toEqual(UTEN_TILGANG)
    expect(await endring('vanligA', INGEN)).toMatchObject({ tilgang: false })
  })

  it('stenger nettleseren ute fra tabellene, og viser bare samtaleradene den innloggede leser', async () => {
    await send('vanligA', L)
    for (const tabell of ['nanomeldinger', 'nanoreaksjoner', 'nanolest']) {
      expect((await feilFra(() => somPerson('vanligA', `select * from public.${tabell}`)))?.code, tabell).toBe('42501')
    }
    const ser = async (p: Person) => (await somPerson<{ id: string }>(p, 'select id from public.nanosamtaler')).map((r) => r.id)
    expect((await ser('vanligA')).sort()).toEqual([L, N].sort())
    expect(await ser('vanligB')).toEqual([N])
    expect(await ser('arkitektB')).toEqual([N])
    expect(await ser('utenMedlemskap')).toEqual([])
    expect((await feilFra(() => som(db, null, (tx) => tx.query('select * from public.nanosamtaler'))))?.code).toBe('42501')
    expect((await feilFra(() => somPerson('vanligA', `update public.nanosamtaler set siste_nr = 9`)))?.code).toBe('42501')
  })

  it('tar tilgangen med en gang medlemskapet avsluttes', async () => {
    const lokalB = (await apne('vanligB')).lokal!.samtale
    const lokal = await send('adminB', lokalB)
    const nasjonal = await send('adminB', N)
    expect((await les('dobbeltAB', lokalB)).meldinger).toHaveLength(1)
    await avsluttMedlemskap(db, id('dobbeltAB'), galleri.fagmiljo.B)
    expect(await innganger('dobbeltAB', lokalB, lokal.id)).toEqual(UTEN_TILGANG)
    expect(await endring('dobbeltAB', lokalB)).toMatchObject({ tilgang: false, meldinger: [] })
    expect((await les('dobbeltAB', N)).meldinger).toHaveLength(1)
    expect(((await verdi('dobbeltAB', 'select public.mine_nanosamtaler()')) as string[]).sort()).toEqual([L, N].sort())
    await fjernAlleMedlemskap(db, id('dobbeltAB'))
    expect(await innganger('dobbeltAB', N, nasjonal.id)).toEqual(ALLE_UTEN_MEDLEMSKAP)
    expect(await somPerson('dobbeltAB', 'select id from public.nanosamtaler')).toEqual([])
  })
})

describe('sendingen', () => {
  it('gir meldingene løpenummer i samtalen, og den samme meldingen for samme klient-ID', async () => {
    const klientId = nyKlientId()
    const en = await send('vanligA', L, 'Første', { klientId })
    const igjen = await send('vanligA', L, 'Noe annet', { klientId })
    const to = await send('adminA', L, 'Andre')
    expect(en).toMatchObject({ nr: 1, tekst: 'Første', egen: true, klient_id: klientId, kan_slette: true, redigert_kl: null, fagmiljo: null })
    expect(igjen).toEqual(en)
    expect(to.nr).toBe(2)
    expect((await send('vanligA', N)).nr).toBe(1)
    const side = await les('adminA', L)
    expect(side.meldinger.map((m) => [m.nr, m.tekst, m.egen, m.klient_id])).toEqual([
      [1, 'Første', false, null],
      [2, 'Andre', true, to.klient_id],
    ])
    expect(side.meldinger[0]!.forfatter).toMatchObject({ id: id('vanligA'), first_name: expect.any(String) })
    expect(side.siste_endring).toBe(2)
  })

  it('avviser tom og for lang tekst, linjeskift, styretegn og tomrom i endene, uten å lagre noe', async () => {
    const ugyldig = { kode: '22023', melding: 'Meldingen har linjeskift eller tegn som ikke kan brukes.' }
    expect(await feil(() => send('vanligA', L, ''))).toEqual({ kode: '22023', melding: 'Meldingen er tom.' })
    expect(await feil(() => send('vanligA', L, '   '))).toEqual({ kode: '22023', melding: 'Meldingen er tom.' })
    expect(await feil(() => send('vanligA', L, 'a'.repeat(281)))).toEqual({ kode: '22023', melding: 'Meldingen er for lang. Den kan ha høyst 280 tegn.' })
    for (const tekst of ['to\nlinjer', 'vogn\rretur', 'tab\tulator', ' foran', 'bak ', 'snudd \u202e tekst', 'skille\u2028tegn']) {
      expect(await feil(() => send('vanligA', L, tekst)), JSON.stringify(tekst)).toEqual(ugyldig)
    }
    expect((await send('vanligA', L, '🎉'.repeat(280))).tekst).toHaveLength(560)
    expect(await antall('public.nanomeldinger')).toBe(1)
  })

  it('lagrer bare gyldig formatering: fet, kursiv, gjennomstreking og lenker til http og https', async () => {
    const format: Formatspenn[] = [
      { t: 'f', fra: 0, til: 3 },
      { t: 'k', fra: 4, til: 7 },
      { t: 's', fra: 4, til: 7 },
      { t: 'l', fra: 8, til: 13, url: 'https://example.org/a?b=c#d' },
    ]
    const m = await send('vanligA', L, 'fet kur lenke', { format })
    expect(m.format).toEqual(format)
    const lagret = (await rader<{ format: unknown }>('select format from public.nanomeldinger where id = $1', [m.id]))[0]!.format
    expect(lagret).toEqual(format)

    const ugyldig = { kode: '22023', melding: 'Formateringen i meldingen er ugyldig.' }
    const lenkefeil = { kode: '22023', melding: 'Lenken i meldingen er ugyldig. Bare adresser som begynner med http eller https, kan brukes.' }
    const prov = (f: unknown) =>
      feil(() => verdi('vanligA', 'select public.send_nanomelding($1, $2, $3, $4::jsonb)', [L, nyKlientId(), 'tekst', JSON.stringify(f)]))
    for (const f of [
      { ikke: 'liste' },
      ['tekst'],
      [{ t: 'u', fra: 0, til: 2 }],
      [{ t: 'f', fra: 2, til: 2 }],
      [{ t: 'f', fra: 0, til: 6 }],
      [{ t: 'f', fra: -1, til: 2 }],
      [{ t: 'f', fra: '0', til: 2 }],
      [{ t: 'f', fra: 0.5, til: 2 }],
      Array.from({ length: 41 }, () => ({ t: 'f', fra: 0, til: 1 })),
    ]) {
      expect(await prov(f), JSON.stringify(f).slice(0, 60)).toEqual(ugyldig)
    }
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.org', 'https://', 'https://a b', 'https://a"b', '//example.org', null]) {
      expect(await prov([{ t: 'l', fra: 0, til: 2, url }]), String(url)).toEqual(lenkefeil)
    }
    // Ukjente felt lagres ikke.
    const renset = await send('vanligA', L, 'tekst', { format: [{ t: 'f', fra: 0, til: 2, url: 'https://example.org', onclick: 'x' } as Formatspenn] })
    expect(renset.format).toEqual([{ t: 'f', fra: 0, til: 2 }])
    expect(await antall('public.nanomeldinger')).toBe(2)
  })

  it('avviser fødselsnumre i teksten og i lenkene, uten å gjengi teksten', async () => {
    const fnr = syntetiskPersonnummer(1, 1, 90)
    const avvist = { kode: '22023', melding: PASIENTREGEL.avvist }
    expect(await feil(() => send('vanligA', L, `Gjelder ${fnr}`))).toEqual(avvist)
    expect(await feil(() => send('vanligA', L, 'lenke', { format: [{ t: 'l', fra: 0, til: 5, url: `https://example.org/${fnr}` }] }))).toEqual(avvist)
    const m = await send('vanligA', L, 'Uten')
    expect(await feil(() => endre('vanligA', m.id, `Med ${fnr}`))).toEqual(avvist)
    expect(await antall('public.nanomeldinger')).toBe(1)
  })

  it('stopper den som sender for fort, på tvers av samtalene', async () => {
    for (let i = 0; i < NANOGRENSER.maks_per_minutt; i++) await send('vanligA', i % 2 ? L : N, `Melding ${i}`)
    const forFort = { kode: '54000', melding: 'Du sender meldinger for fort. Vent litt og prøv igjen.' }
    expect(await feil(() => send('vanligA', L))).toEqual(forFort)
    expect(await feil(() => send('vanligA', N))).toEqual(forFort)
    expect((await send('adminA', L)).nr).toBeGreaterThan(0)
    await db.query(`update public.nanomeldinger set skrevet_kl = now() - interval '61 seconds' where forfatter_id = $1`, [id('vanligA')])
    expect((await send('vanligA', L)).tekst).toBe('Hei')
  })

  it('viser fagmiljøet forfatteren arbeider i nasjonalt, og ikke lokalt eller andre medlemskap', async () => {
    expect((await send('vanligB', N)).fagmiljo).toBe('OUS Rettstoksikologi')
    expect((await send('dobbeltAB', N)).fagmiljo).toBe('OUS Klinisk farmakologi')
    await verdi('dobbeltAB', 'select public.velg_arbeidsfagmiljo($1)', [galleri.fagmiljo.B])
    expect((await send('dobbeltAB', N)).fagmiljo).toBe('OUS Rettstoksikologi')
    // Systemarkitekten ser på B uten å være medlem der: tilhørigheten er fortsatt A.
    await verdi('systemarkitekt', 'select public.velg_arbeidsfagmiljo($1)', [galleri.fagmiljo.B])
    expect((await send('systemarkitekt', N)).fagmiljo).toBe('OUS Klinisk farmakologi')
    expect((await send('vanligA', L)).fagmiljo).toBeNull()
    // Tilhørigheten er den ved publiseringen.
    const side = await les('vanligA', N)
    expect(side.meldinger.map((m) => m.fagmiljo)).toEqual(['OUS Rettstoksikologi', 'OUS Klinisk farmakologi', 'OUS Rettstoksikologi', 'OUS Klinisk farmakologi'])
  })
})

describe('svarene', () => {
  it('viser hvem og hva det svares på, slik originalen er nå', async () => {
    const original = await send('vanligA', L, 'Er det noen som har erfaring med den nye metoden?')
    const svar = await send('adminA', L, 'Ja, litt', { svarTil: original.id })
    expect(svar.svar_til).toMatchObject({ id: original.id, nr: 1, tekst: original.tekst, forfatter: { id: id('vanligA') } })

    const for_ = (await les('vanligA', L)).siste_endring
    await endre('vanligA', original.id, 'Har noen prøvd den nye metoden?')
    const e = await endring('adminA', L, for_)
    expect(e.meldinger.map((m) => m.id).sort()).toEqual([original.id, svar.id].sort())
    expect(e.meldinger.find((m) => m.id === svar.id)!.svar_til!.tekst).toBe('Har noen prøvd den nye metoden?')
  })

  it('korter ned lange sitater', async () => {
    const original = await send('vanligA', L, 'x'.repeat(280))
    expect((await send('adminA', L, 'Svar', { svarTil: original.id })).svar_til!.tekst).toBe('x'.repeat(140))
  })

  it('lar svaret stå uten sitat når originalen slettes eller utløper', async () => {
    const slettes = await send('vanligA', L, 'Slettes')
    const utloper = await send('vanligA', L, 'Utløper')
    const svar1 = await send('adminA', L, 'Svar 1', { svarTil: slettes.id })
    const svar2 = await send('adminA', L, 'Svar 2', { svarTil: utloper.id })
    const for_ = (await les('adminA', L)).siste_endring
    await slett('vanligA', slettes.id)
    await eldes(utloper.id, '169 hours')
    const e = await endring('dobbeltAB', L, for_, 1)
    expect(e.meldinger.map((m) => [m.id, m.svar_til])).toEqual([[svar1.id, null]])
    expect(e.levende).toEqual([svar1.nr, svar2.nr])
    expect((await les('dobbeltAB', L)).meldinger.map((m) => [m.tekst, m.svar_til])).toEqual([
      ['Svar 1', null],
      ['Svar 2', null],
    ])
  })

  it('sender svaret som en vanlig melding når originalen er borte eller står i en annen samtale', async () => {
    const annen = await send('vanligA', N, 'Nasjonalt')
    expect((await send('vanligA', L, 'Svar', { svarTil: annen.id })).svar_til).toBeNull()
    expect((await send('vanligA', L, 'Svar', { svarTil: INGEN })).svar_til).toBeNull()
  })
})

describe('endringen', () => {
  it('lar bare forfatteren endre, merker meldingen redigert og flytter ikke publiseringen', async () => {
    const m = await send('vanligA', L, 'Skrivefeli')
    expect(Date.parse(m.kan_endre_til!) - Date.parse(m.skrevet_kl)).toBe(NANOGRENSER.redigering_sekunder * 1000)
    expect(await feil(() => endre('adminA', m.id, 'Kuppet'))).toEqual({ kode: '42501', melding: 'Bare den som skrev meldingen, kan endre den.' })
    const endret = await endre('vanligA', m.id, 'Skrivefeil', [{ t: 'f', fra: 0, til: 5 }])
    expect(endret).toMatchObject({ tekst: 'Skrivefeil', format: [{ t: 'f', fra: 0, til: 5 }], skrevet_kl: m.skrevet_kl, nr: m.nr })
    expect(endret.redigert_kl).not.toBeNull()
    expect(endret.endring).toBeGreaterThan(m.endring)
    // Uendret tekst gir ingen ny endring.
    expect((await endre('vanligA', m.id, 'Skrivefeil', [{ t: 'f', fra: 0, til: 5 }])).endring).toBe(endret.endring)
    expect((await les('adminA', L)).meldinger[0]).toMatchObject({ kan_endre_til: null, egen: false })
  })

  it('stenger for endring etter 15 minutter, og forlenger aldri levetiden', async () => {
    const m = await send('vanligA', L)
    await eldes(m.id, '14 minutes')
    await endre('vanligA', m.id, 'Innenfor')
    await eldes(m.id, '16 minutes')
    expect(await feil(() => endre('vanligA', m.id, 'For sent'))).toEqual({ kode: '55000', melding: 'Meldingen kan ikke endres lenger.' })
    await eldes(m.id, '169 hours')
    expect((await les('vanligA', L)).meldinger).toEqual([])
  })
})

describe('slettingen og modereringen', () => {
  it('sletter helt: ingen plassholder, og reaksjonene forsvinner med meldingen', async () => {
    const m = await send('vanligA', L)
    const blir = await send('adminA', L, 'Blir')
    await reager('adminA', m.id)
    const for_ = (await les('dobbeltAB', L)).siste_endring
    await slett('vanligA', m.id)
    expect(await antall('public.nanomeldinger')).toBe(1)
    expect(await antall('public.nanoreaksjoner')).toBe(0)
    expect((await les('dobbeltAB', L)).meldinger.map((x) => x.id)).toEqual([blir.id])
    const e = await endring('dobbeltAB', L, for_, 1)
    expect(e).toMatchObject({ meldinger: [], levende: [blir.nr] })
    expect(e.siste_endring).toBeGreaterThan(for_)
    // Uten sletting siden sist: ingen liste over levende.
    expect((await endring('dobbeltAB', L, e.siste_endring, 1)).levende).toBeNull()
    expect(await feil(() => slett('vanligA', m.id))).toEqual(MELDINGSAVSLAG)
  })

  it('lar de lokale administratorene slette i sitt eget fagmiljø, og systemarkitektene nasjonalt', async () => {
    const ikkeDin = { kode: '42501', melding: 'Bare den som skrev meldingen, og de som modererer samtalen, kan slette den.' }
    const lokal = await send('vanligA', L)
    expect((await les('dobbeltAB', L)).meldinger[0]!.kan_slette).toBe(false)
    expect((await les('adminA', L)).meldinger[0]!.kan_slette).toBe(true)
    expect(await feil(() => slett('dobbeltAB', lokal.id))).toEqual(ikkeDin)
    await slett('adminA', lokal.id)

    const nasjonal = await send('vanligA', N)
    expect((await les('adminA', N)).kan_moderere).toBe(false)
    for (const p of ['adminA', 'adminB', 'vanligB'] as const) expect(await feil(() => slett(p, nasjonal.id)), p).toEqual(ikkeDin)
    expect((await les('arkitektB', N)).meldinger[0]!.kan_slette).toBe(true)
    await slett('arkitektB', nasjonal.id)
    expect(await antall('public.nanomeldinger')).toBe(0)
  })
})

describe('reaksjonene', () => {
  it('legger til med ett kall og fjerner med det neste, med antall, egne og hvem', async () => {
    const m = await send('vanligA', L)
    await reager('adminA', m.id, '👍')
    await reager('dobbeltAB', m.id, '👍')
    await reager('dobbeltAB', m.id, '🎉')
    const sett = (await reager('vanligA', m.id, '❤️')).reaksjoner
    expect(sett.map((r) => [r.emoji, r.antall, r.min])).toEqual([
      ['👍', 2, false],
      ['❤️', 1, true],
      ['🎉', 1, false],
    ])
    expect(sett[0]!.hvem).toHaveLength(2)
    expect(sett[1]!.hvem).toEqual([])
    const etter = (await reager('adminA', m.id, '👍')).reaksjoner
    expect(etter.map((r) => [r.emoji, r.antall, r.min])).toEqual([
      ['👍', 1, false],
      ['❤️', 1, false],
      ['🎉', 1, false],
    ])
  })

  it('tar bare imot det faste utvalget', async () => {
    const m = await send('vanligA', L)
    for (const emoji of ['👎', 'tekst', '', null]) {
      expect(await feil(() => verdi('adminA', 'select public.reager_nanomelding($1, $2)', [m.id, emoji])), String(emoji)).toEqual({
        kode: '22023',
        melding: 'Reaksjonen kan ikke brukes.',
      })
    }
    for (const emoji of NANOGRENSER.reaksjoner) await reager('adminA', m.id, emoji)
    expect(await antall('public.nanoreaksjoner')).toBe(NANOGRENSER.reaksjoner.length)
  })

  it('gir de andre endringen, uten å gjøre meldingen ulest eller lage varsler', async () => {
    const m = await send('vanligA', L)
    await merk('adminA', L, [m.nr])
    const for_ = (await les('adminA', L)).siste_endring
    const varsler = await antall('public.varsler')
    await reager('dobbeltAB', m.id)
    const e = await endring('adminA', L, for_, 1)
    expect(e.meldinger.map((x) => x.reaksjoner.map((r) => r.antall))).toEqual([[1]])
    expect(e).toMatchObject({ uleste: [], uleste_antall: 0, levende: null })
    expect((await endring('vanligA', L, for_, 1)).uleste_antall).toBe(0)
    expect(await antall('public.varsler')).toBe(varsler)
  })
})

describe('lesingen', () => {
  it('regner andres meldinger som uleste til de er sett, og aldri egne', async () => {
    await send('vanligA', L, 'En')
    await send('adminA', L, 'To')
    await send('vanligA', L, 'Tre')
    expect(await les('vanligA', L)).toMatchObject({ uleste: [2], uleste_antall: 1 })
    expect(await les('adminA', L)).toMatchObject({ uleste: [1, 3], uleste_antall: 2 })
    expect(await les('dobbeltAB', L)).toMatchObject({ uleste: [1, 2, 3], uleste_antall: 3 })
    expect((await apne('dobbeltAB')).lokal).toMatchObject({ uleste: [1, 2, 3], uleste_antall: 3 })
  })

  it('merker bare meldingene som er sett: den nyeste gjør ikke de eldre lest', async () => {
    for (let i = 0; i < 5; i++) await send('vanligA', L, `Melding ${i + 1}`)
    expect(await merk('adminA', L, [5])).toEqual({ uleste: [1, 2, 3, 4], uleste_antall: 4 })
    expect(await merk('adminA', L, [2, 3])).toEqual({ uleste: [1, 4], uleste_antall: 2 })
    // Numre som ikke finnes, endrer ingenting.
    expect(await merk('adminA', L, [0, -4, 99])).toEqual({ uleste: [1, 4], uleste_antall: 2 })
    // Lesingen gjelder brukeren, på alle enheter, og bare hen.
    expect(await endring('adminA', L, 99)).toMatchObject({ uleste: [1, 4], uleste_antall: 2, meldinger: [] })
    expect((await les('dobbeltAB', L)).uleste_antall).toBe(5)
    expect(await merk('adminA', L)).toEqual({ uleste: [], uleste_antall: 0 })
    await send('vanligA', L, 'Ny')
    expect((await les('adminA', L)).uleste).toEqual([6])
    expect((await les('adminA', N)).uleste_antall).toBe(0)
  })

  it('teller ikke slettede og utgåtte meldinger, og holder mengden kort', async () => {
    const en = await send('vanligA', L, 'En')
    const to = await send('vanligA', L, 'To')
    await send('vanligA', L, 'Tre')
    await send('vanligA', L, 'Fire')
    await slett('vanligA', to.id)
    await eldes(en.id, '169 hours')
    expect(await les('adminA', L)).toMatchObject({ uleste: [3, 4], uleste_antall: 2 })
    await merk('adminA', L, [4])
    const lest = (await rader<{ lest: string }>(`select lest::text from public.nanolest where bruker_id = $1`, [id('adminA')]))[0]!.lest
    expect(lest).toBe('{[1,3),[4,5)}')
  })

  it('gir sidene eldste først, med flere eldre når det finnes', async () => {
    for (let i = 0; i < 7; i++) await send(i % 2 ? 'vanligA' : 'adminA', L, `Melding ${i + 1}`)
    const nyeste = await les('dobbeltAB', L, null, 3)
    expect(nyeste.meldinger.map((m) => m.nr)).toEqual([5, 6, 7])
    expect(nyeste.flere_eldre).toBe(true)
    const eldre = await les('dobbeltAB', L, 5, 10)
    expect(eldre.meldinger.map((m) => m.nr)).toEqual([1, 2, 3, 4])
    expect(eldre.flere_eldre).toBe(false)
  })
})

describe('endringene', () => {
  it('gir det nye i flere samtaler i ett kall, bare for meldingene klienten har hentet', async () => {
    const l1 = await send('vanligA', L, 'Lokal 1')
    const l2 = await send('vanligA', L, 'Lokal 2')
    const n1 = await send('vanligB', N, 'Nasjonal 1')
    const svar = await endringer('adminA', [
      { samtale: L, etter: 0, fra_nr: 2 },
      { samtale: N, etter: 0, fra_nr: null },
    ])
    expect(svar.samtaler.map((s) => [s.samtale, s.tilgang, s.meldinger.map((m) => m.id)])).toEqual([
      [L, true, [l2.id]],
      [N, true, [n1.id]],
    ])
    expect(svar.samtaler[0]).toMatchObject({ siste_endring: 2, forny: false, levende: null, uleste: [1, 2], uleste_antall: 2, kan_moderere: true })
    expect((await endring('adminA', L, 2, 1)).meldinger).toEqual([])
    await endre('vanligA', l1.id, 'Lokal 1 endret')
    expect((await endring('adminA', L, 2, 2)).meldinger).toEqual([])
    expect((await endring('adminA', L, 2, 1)).meldinger.map((m) => m.tekst)).toEqual(['Lokal 1 endret'])
  })

  it('ber klienten hente på nytt når for mye er endret', async () => {
    await db.query(
      `insert into public.nanomeldinger (samtale_id, nr, forfatter_id, klient_id, tekst, endring)
       select $1, n, $2, gen_random_uuid(), 'Syntetisk ' || n, n from generate_series(1, 201) n`,
      [L, id('vanligA')],
    )
    await db.query(`update public.nanosamtaler set siste_nr = 201, siste_endring = 201 where id = $1`, [L])
    expect(await endring('adminA', L, 0)).toMatchObject({ forny: true, meldinger: [], siste_endring: 201, uleste_antall: 201 })
    expect((await endring('adminA', L, 1)).meldinger).toHaveLength(200)
  })

  it('avviser en tilstand uten formen', async () => {
    const ugyldig = { kode: '22023', melding: 'Ugyldig tilstand.' }
    const prov = (t: unknown) => feil(() => verdi('vanligA', 'select public.nanomeldinger_endringer($1::jsonb)', [JSON.stringify(t)]))
    for (const t of [null, {}, ['x'], [{ samtale: 'ikke-uuid' }], [{ samtale: L, etter: -1 }], [{ samtale: L, etter: 'x' }], Array(5).fill({ samtale: L })]) {
      expect(await prov(t), JSON.stringify(t)).toEqual(ugyldig)
    }
  })
})

describe('levetiden', () => {
  it('leser aldri ut en melding eldre enn 168 timer, heller ikke før den er slettet', async () => {
    const gammel = await send('vanligA', L, 'Gammel')
    const ny = await send('vanligA', L, 'Ny')
    await reager('adminA', gammel.id)
    await eldes(gammel.id, '167 hours 59 minutes')
    expect((await les('adminA', L)).meldinger).toHaveLength(2)
    await eldes(gammel.id, '168 hours 1 second')
    expect((await les('adminA', L)).meldinger.map((m) => m.id)).toEqual([ny.id])
    expect((await apne('adminA')).lokal).toMatchObject({ uleste: [2], uleste_antall: 1 })
    expect((await endring('adminA', L, 0)).meldinger.map((m) => m.id)).toEqual([ny.id])
    expect(await feil(() => reager('adminA', gammel.id))).toEqual(MELDINGSAVSLAG)
    expect(await feil(() => endre('vanligA', gammel.id, 'Igjen'))).toEqual(MELDINGSAVSLAG)
    expect(await feil(() => slett('vanligA', gammel.id))).toEqual(MELDINGSAVSLAG)
    expect(await verdi('vanligB', 'select public.mine_nanoforfattere()')).toEqual([])
  })

  it('sletter de utgåtte ved neste skriving i samtalen, med reaksjonene', async () => {
    const gammel = await send('vanligA', L, 'Gammel')
    await reager('adminA', gammel.id)
    await eldes(gammel.id, '169 hours')
    expect(await antall('public.nanomeldinger')).toBe(1)
    await send('adminA', L, 'Ny')
    expect((await rader<{ tekst: string }>('select tekst from public.nanomeldinger')).map((r) => r.tekst)).toEqual(['Ny'])
    expect(await antall('public.nanoreaksjoner')).toBe(0)
  })

  it('ryddes i alle samtaler av jobben, som kontrollerer at ingenting står igjen', async () => {
    const lokal = await send('vanligA', L)
    const nasjonal = await send('vanligB', N)
    const blir = await send('vanligB', N, 'Blir')
    await eldes(lokal.id, '8 days')
    await eldes(nasjonal.id, '30 days')
    expect((await rader(NANO_KONTROLL_SQL))[0]).toEqual({ gjenstar: 2, eldste_dager: 30, frist_dager: 7 })
    expect((await rader(NANO_RYDD_SQL))[0]).toEqual({ slettet: 2 })
    expect((await rader(NANO_KONTROLL_SQL))[0]).toEqual({ gjenstar: 0, eldste_dager: 0, frist_dager: 7 })
    expect((await rader<{ id: string }>('select id from public.nanomeldinger')).map((r) => r.id)).toEqual([blir.id])
    expect((await feilFra(() => somPerson('vanligA', 'select intern.rydd_nanomeldinger()')))?.code).toBe('42501')
  })
})

describe('det som følger med', () => {
  it('viser navnet og bildet til forfatterne av levende meldingene man leser, og ikke mer', async () => {
    const serProfilen = async (seer: Person, hvem: Person) =>
      (await somPerson<{ id: string }>(seer, 'select id from public.profiles where id = $1', [id(hvem)])).length === 1
    const kort = (seer: Person, hvem: Person) => verdi(seer, 'select public.profilkortdetaljer($1)', [id(hvem)])
    expect(await serProfilen('vanligB', 'vanligA')).toBe(false)
    await send('vanligA', L)
    expect(await serProfilen('vanligB', 'vanligA')).toBe(false)
    const nasjonal = await send('vanligA', N)
    expect(await serProfilen('vanligB', 'vanligA')).toBe(true)
    expect(await serProfilen('utenMedlemskap', 'vanligA')).toBe(false)
    // Kortet med stillingen og alle fagmiljøene følger fortsatt bare fagmiljøene og gruppene.
    expect(await kort('vanligB', 'vanligA')).toBeNull()
    await eldes(nasjonal.id, '169 hours')
    expect(await serProfilen('vanligB', 'vanligA')).toBe(false)
  })

  it('har bare samtaleradene i sanntiden, og ingen loggutløsere eller varsler', async () => {
    const publisert = (
      await rader<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'nano%'`)
    ).map((r) => r.tablename)
    expect(publisert).toEqual(['nanosamtaler'])
    const utlosere = await rader(
      `select tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal and c.relname in ('nanosamtaler', 'nanomeldinger', 'nanoreaksjoner', 'nanolest')`,
    )
    expect(utlosere).toEqual([])
    const [varsler, logg] = [await antall('public.varsler'), await antall('public.tilgangslogg')]
    const m = await send('vanligA', N, 'Hei alle')
    await send('vanligB', N, 'Hei', { svarTil: m.id })
    await reager('vanligB', m.id)
    await slett('arkitektB', m.id)
    expect(await antall('public.varsler')).toBe(varsler)
    expect(await antall('public.tilgangslogg')).toBe(logg)
  })

  it('holder meldingene og reaksjonene utenfor sikkerhetskopiene', () => {
    expect(Object.keys(UTELATTE_TABELLER)).toEqual(expect.arrayContaining(['public.nanomeldinger', 'public.nanoreaksjoner']))
  })

  it('fjerner meldingene til en konto som slettes fra reaksjonene, og lar meldingen stå uten forfatter', async () => {
    const m = await send('vanligA', N)
    await reager('vanligB', m.id)
    await db.query(`update public.nanomeldinger set forfatter_id = null where id = $1`, [m.id])
    const lest = (await les('vanligB', N)).meldinger[0]!
    expect(lest).toMatchObject({ forfatter: null, egen: false, kan_slette: false })
    expect((await les('vanligA', N)).meldinger[0]).toMatchObject({ egen: false, klient_id: null, kan_endre_til: null })
  })
})
