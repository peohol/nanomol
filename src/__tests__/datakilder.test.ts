/**
 * Driftstatusen for datakildene: lesefunksjonen administratorene bruker, mot
 * en ekte database bygd av migrasjonene, og vurderingen og anbefalingene appen
 * lager av den. Selve endringsdeteksjonen prøves der synkroniseringene prøves
 * (`kjemi.test.ts`, `cypinfo.test.ts`). ClinPGx og CPIC er tatt helt ut
 * (#437, #554): endringsloggen deres står i databasen, men sendes ikke.
 */
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  erForbigaende,
  GJENTATTE_FEIL,
  intervallDogn,
  jobbnavn,
  KILDEOPPSETT,
  kildeintervaller,
  kilderSomBorSesOver,
  lagDatakildeleser,
  lesDatakildestatus,
  medAvvistHenting,
  TOM_DATAKILDESTATUS,
  vurderKilder,
  type Datakildestatus,
  type Kjoring,
} from '../datakilder/status'
import { faginnholdskall, feilFra, nyDatabase, opprettBruker, type Faginnholdskall } from './hjelp/testdatabase'

describe('lesefunksjonen', () => {
  let db: PGlite
  let kall: Faginnholdskall
  let admin: string
  let bruker: string

  beforeAll(async () => {
    db = await nyDatabase()
    admin = await opprettBruker(db, { brukernavn: 'admin', fornavn: 'Ada', etternavn: 'Admin', rolle: 'admin', systemarkitekt: true })
    bruker = await opprettBruker(db, { brukernavn: 'leser', fornavn: 'Lea', etternavn: 'Leser', rolle: 'user' })
    kall = faginnholdskall(db, admin)

    // Kjøringer fra hver kilde, og endringer til dem. Føringen fra ClinPGx er
    // fra før kilden ble tatt ut, og har ingen kjøring lenger.
    await db.exec(`
      insert into pubchem.synkroniseringer (status, utlost_av, startet_kl, avsluttet_kl, parserversjon, antall)
      values ('fullfort', 'cron', '2026-09-21T03:15:00Z', '2026-09-21T03:20:00Z', 1, '{"hentet": 2}'),
             ('delvis', 'manuell', '2026-09-26T08:00:00Z', '2026-09-26T08:04:00Z', 1, '{"hentet": 1, "feilet": 1}');
      insert into cypinfo.synkroniseringer (status, utlost_av, startet_kl, avsluttet_kl, parserversjon)
      values ('fullfort', 'cron', '2026-09-22T03:45:00Z', '2026-09-22T03:46:00Z', 2),
             ('feilet', 'cron', '2026-09-26T09:00:00Z', '2026-09-26T09:00:10Z', null),
             -- Uendret, men uten parserversjon.
             ('uendret', 'manuell', '2026-09-26T10:00:00Z', '2026-09-26T10:00:05Z', null);
      insert into datakilder.endringer (kilde, synk_id, type, objekt_id, kontekst, art, niva, etikett, felt, foer, etter, spor, registrert_kl)
      values
        ('pubchem', 2, 'forbindelse', '2160', null, 'endret', 'klinisk', 'Amitriptyline',
         '{formel}', '{"formel": "Gammel"}', '{"formel": "Ny"}', '{}', '2026-09-26T08:02:00Z'),
        ('clinpgx', 2, 'klinisk', '1447954390', 'PA451333', 'fjernet', 'klinisk', 'CYP2C19 · *2', '{}', '{"id": "1447954390"}', null, '{}', '2026-09-26T08:03:00Z'),
        ('pubchem', 2, 'forbindelse', '2161', null, 'endret', 'metadata', 'Amlodipine', '{synonymer}', '{}', '{}', '{}', '2026-09-26T08:03:30Z'),
        ('cypinfo', 1, 'legemiddel', 'legemiddel', null, 'grunnlag', 'metadata', 'Første innlasting fra CYPinfo', '{}', null, null, '{"antall": 75}', '2026-09-22T03:46:00Z');
    `)
  }, 60_000)

  it('gir administratorer kjøringene med endringene talt opp, og de siste endringene uten transaksjons-ID', async () => {
    const status = lesDatakildestatus((await kall.klientFor(admin).rpc('datakilder_status', {})).data)
    expect(status.kjoringer.map((k) => [k.kilde, k.id, k.status])).toEqual([
      ['cypinfo', 3, 'uendret'],
      ['cypinfo', 2, 'feilet'],
      ['cypinfo', 1, 'fullfort'],
      ['pubchem', 2, 'delvis'],
      ['pubchem', 1, 'fullfort'],
    ])
    expect(status.kjoringer[3]).toMatchObject({ utlost_av: 'manuell', versjon: '1', endringer: { klinisk: 1, metadata: 1, grunnlag: 0 } })
    expect(status.kjoringer[2]).toMatchObject({ versjon: '2', endringer: { klinisk: 0, metadata: 0, grunnlag: 1 } })
    // Endringsloggen for ClinPGx sendes ikke, men står i tabellen.
    expect(status.endringer.map((e) => e.objekt_id)).toEqual(['2161', '2160', 'legemiddel'])
    const raa = JSON.stringify((await kall.klientFor(admin).rpc('datakilder_status', {})).data)
    expect(raa).not.toMatch(/clinpgx|cpic|"release"/)
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from datakilder.endringer where kilde = 'clinpgx'`)
    expect(rows[0]!.n).toBe(1)
    // Siste kjente versjon står selv om siste kjøring ikke fikk den oppgitt.
    expect(status.kilder).toEqual({
      // Den delvise kjøringen 26.09 er ikke en vellykket henting.
      pubchem: { versjon: '1', sist_vellykket_kl: expect.stringMatching(/^2026-09-21T03:20:00/) },
      cypinfo: { versjon: '2', sist_vellykket_kl: expect.stringMatching(/^2026-09-26T10:00:05/) },
    })
    expect(vurderKilder(status).find((v) => v.kilde === 'cypinfo')).toMatchObject({ versjon: '2' })
    expect(vurderKilder(status).map((v) => v.kilde)).toEqual(['fest', 'pubchem', 'farmakologiportalen', 'cypinfo'])

    // Grensen gjelder hver kilde for seg: mange nye føringer i den ene skyver ikke den andre ut.
    const { data } = await kall.klientFor(admin).rpc('datakilder_status', { antall: 1 })
    expect(JSON.stringify(data)).not.toContain('txid')
    expect(JSON.stringify(data)).not.toContain('"nr"')
    expect(lesDatakildestatus(data).endringer.map((e) => e.objekt_id)).toEqual(['2161', 'legemiddel'])
  })

  it('er bare for administratorer, og ingen andre når tabellene', async () => {
    const { error } = await kall.klientFor(bruker).rpc('datakilder_status', {})
    expect(error).toMatchObject({ code: '42501' })
    const tabell = await feilFra(() =>
      db.transaction(async (tx) => {
        await tx.query(`select set_config('role', 'authenticated', true)`)
        await tx.query('select * from datakilder.endringer')
      }),
    )
    expect(tabell?.code).toBe('42501')
  })

  it('leser statusen gjennom klienten, og ber serveren hente med innloggingen', async () => {
    const kalt: { url: string; init?: RequestInit }[] = []
    const klient = {
      ...kall.klientFor(admin),
      auth: { getSession: async () => ({ data: { session: { access_token: 'tokenet' } } }) },
    } as unknown as Parameters<typeof lagDatakildeleser>[0]
    const leser = lagDatakildeleser(klient, (async (url: string, init?: RequestInit) => {
      kalt.push({ url, init })
      return new Response(JSON.stringify({ status: 'uendret' }))
    }) as unknown as typeof fetch)
    expect((await leser.status()).kjoringer).toHaveLength(5)
    // Prikken på adminmenyen trenger bare kjøringene, ikke endringene.
    expect((await leser.status(1)).endringer.map((e) => e.objekt_id)).toEqual(['2161', 'legemiddel'])
    expect(await leser.hentNa('pubchem')).toEqual({ status: 'uendret' })
    expect(kalt).toEqual([{ url: '/api/pubchem-synk', init: { method: 'POST', headers: { authorization: 'Bearer tokenet' } } }])

    const avvist = lagDatakildeleser(klient, (async () => new Response(JSON.stringify({ feil: 'Ikke tilgang.' }), { status: 401 })) as unknown as typeof fetch)
    await expect(avvist.hentNa('cypinfo')).rejects.toThrow('Ikke tilgang.')

    // FEST hentes med samme innlogging, fra sitt eget endepunkt.
    await leser.hentNa('fest')
    expect(kalt.at(-1)).toEqual({ url: '/api/legemiddeldata-synk', init: { method: 'POST', headers: { authorization: 'Bearer tokenet' } } })
  })
})

describe('FEST i lesefunksjonen', () => {
  it('gir FEST-kjøringene med uttrekksdatoen som versjon og radene som ble byttet inn', async () => {
    const db = await nyDatabase()
    const admin = await opprettBruker(db, { brukernavn: 'admin', fornavn: 'Ada', etternavn: 'Admin', rolle: 'admin', systemarkitekt: true })
    await db.exec(`
      insert into legemiddeldata.synkroniseringer (kilde, status, utlost_av, startet_kl, avsluttet_kl, kildedato, antall, feil)
      values ('FEST', 'fullfort', 'cron', '2026-09-24T04:15:00Z', '2026-09-24T04:16:00Z', '2026-09-08T03:09:06',
              '{"merkevare": {"inn": 8962, "nye": 3, "endrede": 10, "utgatte": 1}, "pakning": {"inn": 10828, "nye": 2, "endrede": 0, "utgatte": 0}}', null),
             ('FEST', 'uendret', 'cron', '2026-09-25T04:15:00Z', '2026-09-25T04:15:05Z', null, null, null),
             ('FEST', 'feilet', 'manuell', '2026-09-26T08:00:00Z', '2026-09-26T08:00:40Z', null, null, 'Strukturkontrollen stoppet FEST-uttrekket.');
    `)
    const status = lesDatakildestatus((await faginnholdskall(db, admin).klientFor(admin).rpc('datakilder_status', {})).data)
    expect(status.kjoringer.map((k) => [k.kilde, k.id, k.status, k.utlost_av])).toEqual([
      ['fest', 3, 'feilet', 'manuell'],
      ['fest', 2, 'uendret', 'cron'],
      ['fest', 1, 'fullfort', 'cron'],
    ])
    expect(status.kjoringer[2]).toMatchObject({ versjon: '2026-09-08T03:09:06', rader: { nye: 5, endrede: 10, utgatte: 1 } })
    expect(status.kjoringer[0]).toMatchObject({ feil: 'Strukturkontrollen stoppet FEST-uttrekket.', rader: null })
    expect(status.kilder).toEqual({
      fest: { versjon: '2026-09-08T03:09:06', sist_vellykket_kl: expect.stringMatching(/^2026-09-25T04:15:05/) },
    })
  }, 60_000)

  it('vet når siste vellykkede henting var, også etter flere feilede enn kjøringene som følger med', async () => {
    const db = await nyDatabase()
    const admin = await opprettBruker(db, { brukernavn: 'admin', fornavn: 'Ada', etternavn: 'Admin', rolle: 'admin', systemarkitekt: true })
    await db.exec(`
      insert into legemiddeldata.synkroniseringer (kilde, status, startet_kl, avsluttet_kl, kildedato, antall)
      values ('FEST', 'fullfort', '2026-09-10T04:15:00Z', '2026-09-10T04:16:00Z', '2026-09-08T03:09:06', '{}');
      insert into legemiddeldata.synkroniseringer (kilde, status, startet_kl, avsluttet_kl, feil)
      select 'FEST', 'feilet', t, t + interval '1 minute', 'Strukturkontrollen stoppet FEST-uttrekket.'
      from generate_series(timestamptz '2026-09-14T04:15:00Z', timestamptz '2026-09-25T04:15:00Z', interval '1 day') t;
    `)
    const status = lesDatakildestatus((await faginnholdskall(db, admin).klientFor(admin).rpc('datakilder_status', {})).data)
    expect(status.kjoringer.map((k) => k.status)).toEqual(Array(10).fill('feilet'))
    const fest = vurderKilder(status, Date.parse('2026-09-26T12:00:00Z'), { fest: 1, pubchem: 7, cypinfo: 7 }).find((v) => v.kilde === 'fest')!
    expect(fest.sisteVellykkede).toBeNull()
    expect(fest.sistVellykketKl).toMatch(/^2026-09-10T04:16:00/)
    expect(fest).toMatchObject({ tilstand: 'feil', versjon: '2026-09-08T03:09:06' })
    expect(fest.melding).toContain('Nanomol bruker fortsatt siste gyldige FEST-data')
    expect(fest.melding).not.toContain('Ingen henting har lyktes ennå')
  }, 60_000)

  it('regner ikke en delvis kjøring som siste vellykkede henting, heller ikke før de ti som følger med', async () => {
    const db = await nyDatabase()
    const admin = await opprettBruker(db, { brukernavn: 'admin', fornavn: 'Ada', etternavn: 'Admin', rolle: 'admin', systemarkitekt: true })
    await db.exec(`
      insert into pubchem.synkroniseringer (status, utlost_av, startet_kl, avsluttet_kl, parserversjon)
      values ('fullfort', 'cron', '2026-09-01T03:15:00Z', '2026-09-01T03:20:00Z', 1),
             ('delvis', 'cron', '2026-09-02T03:15:00Z', '2026-09-02T03:20:00Z', 1);
      insert into pubchem.synkroniseringer (status, utlost_av, startet_kl, avsluttet_kl, feil)
      select 'feilet', 'cron', t, t + interval '1 minute', 'PubChem svarte 503'
      from generate_series(timestamptz '2026-09-10T03:15:00Z', timestamptz '2026-09-19T03:15:00Z', interval '1 day') t;
    `)
    const status = lesDatakildestatus((await faginnholdskall(db, admin).klientFor(admin).rpc('datakilder_status', {})).data)
    expect(status.kjoringer.filter((k) => k.kilde === 'pubchem').map((k) => k.status)).toEqual(Array(10).fill('feilet'))
    expect(status.kilder?.pubchem).toMatchObject({ versjon: '1', sist_vellykket_kl: expect.stringMatching(/^2026-09-01T03:20:00/) })
    const pubchem = vurderKilder(status, Date.parse('2026-09-20T12:00:00Z'), { pubchem: 7 }).find((v) => v.kilde === 'pubchem')!
    expect(pubchem).toMatchObject({ tilstand: 'feil', anbefaling: 'kodeagent', sistVellykketKl: expect.stringMatching(/^2026-09-01T03:20:00/) })
  }, 60_000)
})

/* --- Vurderingen ------------------------------------------------ */

const NA = Date.parse('2026-09-26T12:00:00Z')

function kjoring(kilde: Kjoring['kilde'], id: number, status: Kjoring['status'], startet: string, ekstra: Partial<Kjoring> = {}): Kjoring {
  return {
    kilde, id, status, utlost_av: 'cron', startet_kl: startet, avsluttet_kl: startet, versjon: null, feil: null,
    endringer: { klinisk: 0, metadata: 0, grunnlag: 0 },
    ...ekstra,
  }
}

const vurder = (kjoringer: Kjoring[], kilder?: Datakildestatus['kilder']) => {
  const status: Datakildestatus = { kjoringer, endringer: [], kilder }
  // Uten stansene (datakilder/stans.ts, prøvd i cpicstans.test.ts), så alle kildene vurderes etter kjøringene.
  return Object.fromEntries(vurderKilder(status, NA, { fest: 1, pubchem: 7, cypinfo: 7 }, {}).map((v) => [v.kilde, v]))
}

describe('vurderingen', () => {
  it('leser intervallet av cron-uttrykkene i vercel.json', () => {
    expect(intervallDogn('30 2 * * 1')).toBe(7)
    expect(intervallDogn('15 4 * * *')).toBe(1)
    expect(intervallDogn('0 3 1 * *')).toBeNull()
    expect(kildeintervaller()).toEqual({ fest: 1, pubchem: 7, farmakologiportalen: 1, cypinfo: 7 })
    // Farmakologiportalen og CYPinfo hentes fra GitHub Actions, ikke Vercel: intervallet står i oppsettet.
    expect(kildeintervaller([])).toEqual({ farmakologiportalen: 1, cypinfo: 7 })
    expect([jobbnavn(1), jobbnavn(7), jobbnavn(null)]).toEqual(['Nattlig jobb', 'Ukentlig jobb', 'Planlagt jobb'])
  })

  it('er i orden når siste henting lyktes innenfor intervallet, uten anbefaling', () => {
    const v = vurder([
      kjoring('pubchem', 2, 'fullfort', '2026-09-26T03:15:00Z', { endringer: { klinisk: 2, metadata: 5, grunnlag: 0 } }),
      kjoring('cypinfo', 1, 'uendret', '2026-09-22T03:45:00Z'),
    ])
    expect(v.pubchem).toMatchObject({ tilstand: 'ok', anbefaling: null, grunner: [], sistVellykketKl: '2026-09-26T03:15:00Z', mislyktesPaRad: 0 })
    expect(v.cypinfo).toMatchObject({ tilstand: 'ok', anbefaling: null })
  })

  it('er ukjent uten kjøringer, og henter mens en kjøring pågår', () => {
    expect(vurder([]).cypinfo).toMatchObject({ tilstand: 'ukjent', anbefaling: null, sistVellykketKl: null, melding: 'Ingen henting fra CYPinfo er logget ennå.' })
    expect(vurder([kjoring('cypinfo', 1, 'pagar', '2026-09-26T11:45:00Z')]).cypinfo).toMatchObject({ tilstand: 'henter', anbefaling: null })
    // Grensen for en kjøring som henger, er en halvtime.
    expect(vurder([kjoring('cypinfo', 1, 'pagar', '2026-09-26T11:30:00Z')]).cypinfo!.tilstand).toBe('henter')
    expect(vurder([kjoring('cypinfo', 1, 'pagar', '2026-09-26T11:29:00Z')]).cypinfo).toMatchObject({ tilstand: 'feil', anbefaling: 'hent', mislyktesPaRad: 1 })
  })

  it('anbefaler en ny henting ved én feil som sannsynligvis går over', () => {
    for (const feil of [
      'CYPinfo svarte 503 for /legemidler.',
      'FEST svarte 504 Gateway Timeout',
      'PubChem svarte 429 for CID 2160',
      'The operation was aborted due to timeout',
      'fetch failed',
      'canceling statement due to statement timeout',
    ]) {
      const v = vurder([
        kjoring('cypinfo', 3, 'feilet', '2026-09-26T09:00:00Z', { feil }),
        kjoring('cypinfo', 2, 'fullfort', '2026-09-22T03:45:00Z'),
      ]).cypinfo!
      expect(v, feil).toMatchObject({ tilstand: 'feil', anbefaling: 'hent', grunner: [], mislyktesPaRad: 1, sistMislyktesKl: '2026-09-26T09:00:00Z' })
      expect(erForbigaende(feil)).toBe(true)
    }
    // En feilet kjøring uten feiltekst sier ingenting om årsaken: prøv igjen først.
    expect(vurder([kjoring('pubchem', 2, 'feilet', '2026-09-26T09:00:00Z'), kjoring('pubchem', 1, 'fullfort', '2026-09-25T03:15:00Z')]).pubchem!.anbefaling).toBe('hent')
  })

  it('anbefaler en kodeagent når feilteksten tyder på noe som må rettes', () => {
    for (const feil of [
      'Strukturkontrollen stoppet FEST-uttrekket, trolig fordi DMP har endret formen på filen.',
      'Rapporten fra CYPinfo har en ny form: svaret er ikke et objekt.',
      'Farmakologiportalen svarte 401 for /analyser',
      'Formatet i Farmakologiportalen ser endret ut (mangler i mange rader: navn). Ingenting er byttet inn.',
    ]) {
      const v = vurder([
        kjoring('farmakologiportalen', 3, 'feilet', '2026-09-26T04:00:00Z', { feil }),
        kjoring('farmakologiportalen', 2, 'fullfort', '2026-09-25T04:00:00Z'),
      ]).farmakologiportalen!
      expect(v, feil).toMatchObject({ tilstand: 'feil', anbefaling: 'kodeagent', grunner: ['Feilmeldingen tyder ikke på et forbigående brudd.'] })
      expect(erForbigaende(feil)).toBe(false)
    }
  })

  it(`anbefaler en kodeagent etter ${GJENTATTE_FEIL} mislykkede hentinger på rad, også når hver av dem så forbigående ut`, () => {
    const v = vurder([
      kjoring('cypinfo', 4, 'feilet', '2026-09-26T09:00:00Z', { feil: 'CYPinfo svarte 503' }),
      kjoring('cypinfo', 3, 'delvis', '2026-09-25T09:00:00Z'),
      kjoring('cypinfo', 2, 'fullfort', '2026-09-22T03:45:00Z'),
      kjoring('cypinfo', 1, 'feilet', '2026-09-15T03:45:00Z', { feil: 'x' }),
    ]).cypinfo!
    expect(v).toMatchObject({ tilstand: 'feil', anbefaling: 'kodeagent', mislyktesPaRad: 2, grunner: ['Hentingen har mislyktes 2 ganger på rad.'] })
    expect(v.melding).toBe(`Siste henting feilet: CYPinfo svarte 503. ${KILDEOPPSETT.cypinfo.beholdt}`)
    expect(v.sisteVellykkede!.id).toBe(2)
  })

  it('regner en delvis henting som en feil, og ikke som vellykket', () => {
    const v = vurder([
      kjoring('pubchem', 2, 'delvis', '2026-09-26T03:15:00Z', { feil: 'CID 2160: Svaret fra PubChem har trolig endret form.' }),
      kjoring('pubchem', 1, 'fullfort', '2026-09-24T03:15:00Z'),
    ]).pubchem!
    expect(v).toMatchObject({ tilstand: 'feil', anbefaling: 'kodeagent', sistVellykketKl: '2026-09-24T03:15:00Z', sistMislyktesKl: '2026-09-26T03:15:00Z' })
    expect(v.melding).toBe(
      'Siste henting var delvis: det som feilet eller ble utsatt, står med dataene fra før. Feil: CID 2160: Svaret fra PubChem har trolig endret form.',
    )
    // Uten en vellykket blant kjøringene gjelder databasens, som heller ikke regner delvise kjøringer.
    expect(vurder([kjoring('pubchem', 2, 'delvis', '2026-09-26T03:15:00Z')], { pubchem: { versjon: '1', sist_vellykket_kl: '2026-09-20T03:15:00Z' } }).pubchem).toMatchObject({
      tilstand: 'feil',
      anbefaling: 'hent',
      sistVellykketKl: '2026-09-20T03:15:00Z',
      versjon: '1',
    })
  })

  it('er feil og anbefaler en kodeagent når den planlagte hentingen ikke har lyktes på intervallet og ett døgn til', () => {
    expect(vurder([kjoring('cypinfo', 1, 'fullfort', '2026-09-18T12:00:00Z')]).cypinfo!.tilstand).toBe('ok')
    expect(vurder([kjoring('cypinfo', 1, 'fullfort', '2026-09-18T11:59:00Z')]).cypinfo).toMatchObject({
      tilstand: 'feil',
      anbefaling: 'kodeagent',
      melding: 'Ingen vellykket henting på 8 døgn; CYPinfo hentes hver uke.',
      grunner: ['Ingen vellykket henting på 8 døgn, selv om CYPinfo skal hentes hver uke.'],
    })
    // Hver natt: gammel etter to døgn.
    expect(vurder([kjoring('fest', 1, 'uendret', '2026-09-24T12:00:00Z')]).fest!.tilstand).toBe('ok')
    expect(vurder([kjoring('fest', 1, 'uendret', '2026-09-24T11:59:00Z')]).fest).toMatchObject({ tilstand: 'feil', anbefaling: 'kodeagent' })
  })

  it('sier at de gyldige FEST-dataene brukes når en henting feilet, også når den vellykkede er eldre enn kjøringene som følger med', () => {
    const feilet = vurder([
      kjoring('fest', 2, 'feilet', '2026-09-26T04:15:00Z', { feil: 'Uttrekket ser ufullstendig ut: 0 rader av typen merkevare, mot 8962 i dag.' }),
      kjoring('fest', 1, 'fullfort', '2026-09-25T04:15:00Z', { versjon: '2026-09-08T03:09:06' }),
    ]).fest!
    expect(feilet).toMatchObject({
      tilstand: 'feil',
      versjon: '2026-09-08T03:09:06',
      sistVellykketKl: '2026-09-25T04:15:00Z',
      melding:
        'Siste henting feilet: Uttrekket ser ufullstendig ut: 0 rader av typen merkevare, mot 8962 i dag. ' +
        'Nanomol bruker fortsatt siste gyldige FEST-data; ingenting fra den feilede hentingen er tatt i bruk.',
    })
    const eldre = vurder([kjoring('fest', 20, 'feilet', '2026-09-26T04:15:00Z', { feil: 'x' })], {
      fest: { versjon: null, sist_vellykket_kl: '2026-09-10T04:16:00Z' },
    }).fest!
    expect(eldre).toMatchObject({ sisteVellykkede: null, sistVellykketKl: '2026-09-10T04:16:00Z' })
    expect(eldre.melding).toBe('Siste henting feilet: x. ' + KILDEOPPSETT.fest.beholdt)
    expect(vurder([kjoring('pubchem', 1, 'feilet', '2026-09-26T09:00:00Z', { feil: 'x' })]).pubchem!.melding).toBe(
      'Siste henting feilet: x. Ingen henting har lyktes ennå.',
    )
  })

  it('viser siste kjente versjon fra en kjøring som byttet inn noe', () => {
    const v = vurder([
      kjoring('cypinfo', 4, 'feilet', '2026-09-26T09:00:00Z', { versjon: '9' }),
      kjoring('cypinfo', 3, 'uendret', '2026-09-25T03:45:00Z'),
      kjoring('cypinfo', 2, 'fullfort', '2026-09-22T03:45:00Z', { versjon: '2' }),
    ])
    expect(v.cypinfo).toMatchObject({ versjon: '2' })
    expect(v.pubchem).toMatchObject({ versjon: null })
  })

  it('tar med en henting serveren avviste før den ble logget, men bare når ingen nyere kjøring står', () => {
    const status: Datakildestatus = { kjoringer: [kjoring('cypinfo', 2, 'fullfort', '2026-09-25T03:45:00Z')], endringer: [] }
    const avvist = medAvvistHenting(status, 'cypinfo', 2, 'Serveren svarte 500.', '2026-09-26T10:00:00Z')
    expect(avvist.kjoringer[0]).toMatchObject({ id: 3, status: 'feilet', utlost_av: 'manuell', feil: 'Serveren svarte 500.' })
    const v = vurderKilder(avvist, NA, { cypinfo: 7 }, {}).find((x) => x.kilde === 'cypinfo')!
    expect(v).toMatchObject({ tilstand: 'feil', anbefaling: 'hent', sistVellykketKl: '2026-09-25T03:45:00Z' })
    // Er hentingen logget (en nyere kjøring), gjelder den.
    expect(medAvvistHenting(status, 'cypinfo', 1, 'x', '2026-09-26T10:00:00Z')).toBe(status)
    expect(medAvvistHenting(TOM_DATAKILDESTATUS, 'fest', null, 'x', '2026-09-26T10:00:00Z').kjoringer).toMatchObject([{ kilde: 'fest', id: 1 }])
  })

  it('leser svaret defensivt', () => {
    expect(lesDatakildestatus(null)).toEqual(TOM_DATAKILDESTATUS)
    expect(
      lesDatakildestatus({
        kjoringer: [{ kilde: 'ukjent', id: 1, status: 'fullfort', startet_kl: 'x' }, { kilde: 'cypinfo', id: 2, status: 'rar', startet_kl: 'x' }],
        endringer: [{ id: 1, kilde: 'cypinfo', art: 'endret', type: 'genresultat', objekt_id: 'CYP2D6', registrert_kl: 'x', felt: ['a', 3] }, 'tull'],
      }),
    ).toEqual({
      kjoringer: [],
      endringer: [expect.objectContaining({ etikett: 'CYP2D6', niva: 'klinisk', felt: ['a'], spor: {} })],
      kilder: {},
    })
  })
})

describe('prikken på adminmenyen', () => {
  it('nevner kildene med feil eller ukjent status, med samme vurdering som panelet', () => {
    const iOrden = (['fest', 'pubchem', 'cypinfo'] as const).map((k, i) => kjoring(k, i + 1, 'uendret', '2026-09-26T04:00:00Z'))
    const status = (...kjoringer: Kjoring[]): Datakildestatus => ({ kjoringer: [...iOrden, ...kjoringer], endringer: [] })
    expect(kilderSomBorSesOver(status(kjoring('farmakologiportalen', 2, 'fullfort', '2026-09-26T04:40:00Z')), NA)).toEqual([])
    // En henting som pågår, er ikke ferdig, og bør ikke ses over.
    expect(kilderSomBorSesOver(status(kjoring('farmakologiportalen', 2, 'pagar', '2026-09-26T11:50:00Z')), NA)).toEqual([])
    expect(
      kilderSomBorSesOver(
        status(
          kjoring('farmakologiportalen', 3, 'feilet', '2026-09-26T04:40:00Z', { feil: 'Portalen svarte 503' }),
          kjoring('farmakologiportalen', 2, 'fullfort', '2026-09-25T04:40:00Z'),
        ),
        NA,
      ),
    ).toEqual(['Farmakologiportalen'])
    // En nattlig kilde som ikke har lyktes på over to døgn, og en kilde uten kjøringer.
    expect(kilderSomBorSesOver({ kjoringer: [...iOrden.slice(1), kjoring('farmakologiportalen', 2, 'fullfort', '2026-09-24T11:00:00Z')], endringer: [] }, NA)).toEqual([
      'FEST',
      'Farmakologiportalen',
    ])
  })
})
