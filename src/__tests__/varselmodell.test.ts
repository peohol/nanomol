/**
 * Varslene som rene funksjoner: valgene, føringene i endringsloggen som
 * varsler, tallet på bjella og tekstene.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Endring } from '../domain/versjon'
import {
  DATABASEKATEGORIER,
  arkiverEndringer,
  etterKilde,
  gjenopprettEndringer,
  KATEGORIREKKEFOLGE,
  kategorierIGrupper,
  antallUleste,
  endringsvarsler,
  erValgt,
  deletekst,
  diskusjonstekst,
  endredeDeler,
  favorittside,
  favorittsted,
  idetekst,
  erForslagsvarsel,
  erGruppevarsel,
  forslagstekst,
  gruppemaal,
  gruppetekst,
  varselgruppe,
  varselgruppeoppgave,
  ressurstekst,
  varselforslag,
  lesEndringsloggstatus,
  lesVarselliste,
  lesVarselvalg,
  merkEndringerLest,
  merketall,
  navneliste,
  objekttekst,
  samleVarsler,
  startstatus,
  VARSELKATEGORIER,
  type Databasevarsel,
} from '../varsler/modell'

const endring = (versjon: string, dato: string, ekstra: Partial<Endring> = {}): Endring => ({
  id: versjon,
  versjon,
  dato,
  sammendrag: `Versjon ${versjon}`,
  typer: ['Funksjonalitet'],
  omfang: 'Mindre omfang',
  punkter: ['Noe'],
  ...ekstra,
})

const LOGG = [
  endring('1.3.0', '2026-09-29', { endrerFortolkning: true }),
  endring('1.2.0', '2026-09-20', { varsleFunksjonsendring: true }),
  endring('1.1.0', '2026-08-01', { varsleFunksjonsendring: true }),
  endring('1.0.0', '2026-07-01'),
]
const NAA = new Date('2026-09-29T15:00:00')

describe('kategoriene og valgene', () => {
  it('har de samme kategoriene som databasen', () => {
    const mappe = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
    // Alle migrasjonene i den rekkefølgen de kjører: typen, så verdiene som er lagt til senere.
    const sql = readdirSync(mappe)
      .filter((navn) => navn.endsWith('.sql'))
      .sort()
      .map((navn) => readFileSync(mappe + navn, 'utf8'))
      .join('\n')
    const verdier = /create type public\.varselkategori as enum \(([^)]*)\)/.exec(sql)![1]!.match(/'([^']+)'/g)!
    const lagtTil = [...sql.matchAll(/alter type public\.varselkategori add value '([^']+)'/g)].map((treff) => treff[1]!)
    expect([...verdier.map((v) => v.slice(1, -1)), ...lagtTil]).toEqual([...DATABASEKATEGORIER])
    expect(KATEGORIREKKEFOLGE).toEqual(expect.arrayContaining([...DATABASEKATEGORIER, 'funksjonalitet']))
  })

  it('grupperer kategoriene etter hva de gjelder, hver kategori i bjella i én gruppe', () => {
    const grupper = kategorierIGrupper()
    expect(grupper.map((g) => g.gruppe)).toEqual(['fortolkning', 'ideer', 'diskusjoner', 'grupper', 'forslag', 'favoritter', 'appen'])
    // Alle utenom chatten, som står på chatknappen (D4b), og de uten valg: vaktforespørslene (#1242) og driften (#1286).
    expect(grupper.flatMap((g) => g.kategorier).sort()).toEqual(KATEGORIREKKEFOLGE.filter((k) => !['gruppechat', 'vaktforesporsler', 'drift'].includes(k)).sort())
    expect(grupper.find((g) => g.gruppe === 'ideer')!.kategorier).toEqual(['mine_ideer', 'aktive_ideer', 'nye_ideer'])
    expect(grupper.find((g) => g.gruppe === 'favoritter')!.kategorier).toEqual(['favoritter', 'favorittdiskusjoner'])
    expect(grupper.find((g) => g.gruppe === 'forslag')!.kategorier).toEqual(['mine_forslag', 'forslag_til_behandling'])
    expect(grupper.find((g) => g.gruppe === 'grupper')!.kategorier).toEqual(['gruppeideer', 'gruppeoppgaver'])
  })

  it('viser kategorien for forslag til behandling bare for behandlerne', () => {
    const forslag = (behandler: boolean) => kategorierIGrupper(behandler).find((g) => g.gruppe === 'forslag')!.kategorier
    expect(forslag(true)).toEqual(['mine_forslag', 'forslag_til_behandling'])
    expect(forslag(false)).toEqual(['mine_forslag'])
    expect(VARSELKATEGORIER.mine_forslag.obligatorisk).toBe(true)
    expect(erValgt('forslag_til_behandling', {})).toBe(true)
    expect(erValgt('forslag_til_behandling', { forslag_til_behandling: false })).toBe(false)
  })

  it('holder de obligatoriske på, og bruker standarden til brukeren har valgt', () => {
    const valg = lesVarselvalg({ fortolkning: false, aktive_ideer: false, favoritter: 'ja', ukjent: true })
    expect(valg).toEqual({ fortolkning: false, aktive_ideer: false })
    expect(erValgt('fortolkning', valg)).toBe(true)
    expect(erValgt('kritisk_faglig', { kritisk_faglig: false })).toBe(true)
    expect(erValgt('mine_ideer', valg)).toBe(true)
    expect(erValgt('aktive_ideer', valg)).toBe(false)
    expect(erValgt('funksjonalitet', valg)).toBe(true)
    expect(erValgt('favoritter', valg)).toBe(false)
    expect(erValgt('favoritter', { favoritter: true })).toBe(true)
    expect(lesVarselvalg(null)).toEqual({})
  })

  it('har favorittene og de nye idéene av til brukeren slår dem på', () => {
    for (const kategori of ['favoritter', 'nye_ideer'] as const) {
      expect(erValgt(kategori, {})).toBe(false)
      expect(erValgt(kategori, { [kategori]: true })).toBe(true)
    }
  })
})

describe('endringsloggen', () => {
  it('lar en ny bruker begynne med den nyeste føringen som varsel', () => {
    expect(startstatus(LOGG)).toEqual({ fra: '1.2.0', lest: [], arkivert: [] })
    expect(endringsvarsler(LOGG, startstatus(LOGG), NAA).map((v) => [v.endring.versjon, v.kategori, v.lest])).toEqual([
      ['1.3.0', 'fortolkning', false],
    ])
  })

  it('viser de uleste og de leste fra de siste 30 dagene', () => {
    const status = { fra: '1.0.0', lest: ['1.1.0', '1.2.0'], arkivert: [] }
    expect(endringsvarsler(LOGG, status, NAA).map((v) => [v.endring.versjon, v.kategori, v.lest])).toEqual([
      ['1.3.0', 'fortolkning', false],
      ['1.2.0', 'funksjonalitet', true],
    ])
  })

  it('flytter starten forbi de eldste leste som har passert fristen', () => {
    const status = merkEndringerLest(LOGG, { fra: '1.0.0', lest: [], arkivert: [] }, ['1.1.0', '1.3.0'], NAA)
    expect(status).toEqual({ fra: '1.1.0', lest: ['1.3.0'], arkivert: [] })
    // 1.2.0 er ulest og holder 1.3.0 igjen.
    expect(merkEndringerLest(LOGG, status, ['1.2.0'], NAA)).toEqual({ fra: '1.1.0', lest: ['1.3.0', '1.2.0'], arkivert: [] })
  })

  it('varsler ikke føringer som ikke merkes i appen, og lar dem ikke holde starten igjen', () => {
    const logg = [
      endring('1.3.1', '2026-09-29', { utenVarsel: true }),
      ...LOGG.slice(0, 2),
      endring('1.1.1', '2026-08-02', { utenVarsel: true }),
      ...LOGG.slice(2),
    ]
    expect(startstatus(logg)).toEqual({ fra: '1.2.0', lest: [], arkivert: [] })
    expect(endringsvarsler(logg, { fra: '1.0.0', lest: [], arkivert: [] }, NAA).map((v) => v.endring.versjon)).toEqual(['1.3.0', '1.2.0', '1.1.0'])
    expect(merkEndringerLest(logg, { fra: '1.0.0', lest: [], arkivert: [] }, ['1.1.0'], NAA)).toEqual({ fra: '1.1.1', lest: [], arkivert: [] })
    // En endring i fortolkningen varsles alltid.
    const begge = [endring('1.4.0', '2026-09-29', { utenVarsel: true, endrerFortolkning: true }), ...LOGG]
    expect(endringsvarsler(begge, { fra: '1.3.0', lest: [], arkivert: [] }, NAA).map((v) => [v.endring.versjon, v.kategori])).toEqual([['1.4.0', 'fortolkning']])
  })

  it('lar vanlige versjonsendringer forbli i loggen uten å utløse varsler', () => {
    const logg = [
      endring('2.5.0', '2026-09-29'),
      endring('2.4.0', '2026-09-29', { utenVarsel: true, varsleFunksjonsendring: true }),
      endring('2.3.0', '2026-09-29', { kritiskFagligVarsel: true, utenVarsel: true }),
      endring('2.2.0', '2026-09-29', { endrerFortolkning: true }),
      endring('2.1.0', '2026-09-29', { varsleFunksjonsendring: true }),
      endring('2.0.0', '2026-09-29'),
    ]
    expect(startstatus(logg)).toEqual({ fra: '2.2.0', lest: [], arkivert: [] })
    expect(endringsvarsler(logg, { fra: '0.0.0', lest: [], arkivert: [] }, NAA).map((v) => [v.endring.versjon, v.kategori])).toEqual([
      ['2.3.0', 'kritisk_faglig'],
      ['2.2.0', 'fortolkning'],
      ['2.1.0', 'funksjonalitet'],
    ])
    expect(startstatus([endring('3.0.0', '2026-09-29')]).fra).toBe('0.0.0')
  })

  it('leser bare en gyldig status', () => {
    expect(lesEndringsloggstatus({ fra: '1.2.0', lest: ['1.3.0', 'x', 4] })).toEqual({ fra: '1.2.0', lest: ['1.3.0'], arkivert: [] })
    expect(lesEndringsloggstatus({ fra: 'x' })).toBeNull()
    expect(lesEndringsloggstatus(null)).toBeNull()
  })

  it('arkiverer føringer som lest, henter dem fram igjen, og glemmer dem når de har passert fristen', () => {
    const arkivert = arkiverEndringer(LOGG, { fra: '1.1.0', lest: [], arkivert: [] }, ['1.3.0'], NAA)
    expect(arkivert).toEqual({ fra: '1.1.0', lest: ['1.3.0'], arkivert: ['1.3.0'] })
    expect(endringsvarsler(LOGG, arkivert, NAA).map((v) => [v.endring.versjon, v.lest, v.arkivert])).toEqual([
      ['1.3.0', true, true],
      ['1.2.0', false, false],
    ])
    expect(gjenopprettEndringer(arkivert, ['1.3.0'])).toEqual({ fra: '1.1.0', lest: ['1.3.0'], arkivert: [] })
    // 1.1.0 har passert fristen: den flyttes forbi, og står ikke lenger i arkivet.
    expect(arkiverEndringer(LOGG, { fra: '1.0.0', lest: [], arkivert: [] }, ['1.1.0'], NAA)).toEqual({ fra: '1.1.0', lest: [], arkivert: [] })
  })
})

const ideVarsel = (ekstra: Partial<Databasevarsel> = {}): Databasevarsel => ({
  kilde: 'database',
  id: 'v1',
  kategori: 'mine_ideer',
  ide: { id: 'i1', tittel: 'Mørk modus', forfatterId: 'kari', gruppe: null },
  hendelser: [
    { kl: '2026-09-29T10:00:00Z', av: 'ola', kommentar: 'k1', svarTil: null },
    { kl: '2026-09-29T11:00:00Z', av: 'per', kommentar: 'k2', svarTil: 'kari' },
    { kl: '2026-09-29T12:00:00Z', av: 'ola', kommentar: 'k3', svarTil: null },
  ],
  oppdatert_kl: '2026-09-29T12:00:00Z',
  lest: false,
  arkivert: false,
  ...ekstra,
})

const NAVN: Record<string, string> = { ola: 'Ola', per: 'Per', kari: 'Kari' }
const navn = (id: string) => NAVN[id] ?? id

describe('tekstene', () => {
  it('lister navnene, de siste først og hver én gang', () => {
    expect(navneliste(['Ola'])).toBe('Ola')
    expect(navneliste(['Ola', 'Per'])).toBe('Ola og Per')
    expect(navneliste(['Ola', 'Per', 'Kari'])).toBe('Ola, Per og Kari')
    expect(navneliste(['Ola', 'Per', 'Kari', 'Liv'])).toBe('Ola, Per og 2 andre')
    expect(idetekst(ideVarsel(), 'kari', navn)).toBe('Ola og Per kommenterte idéen din')
  })

  it('sier svar når det bare er svar til deg, og aktive når du bare har kommentert', () => {
    const svar = ideVarsel({ ide: { id: 'i1', tittel: 'x', forfatterId: 'ola', gruppe: null }, hendelser: [{ kl: '', av: 'per', kommentar: 'k', svarTil: 'kari' }] })
    expect(idetekst(svar, 'kari', navn)).toBe('Per svarte på kommentaren din')
    expect(idetekst({ ...svar, kategori: 'aktive_ideer' }, 'kari', navn)).toBe('Per kommenterte en idé du har kommentert')
  })

  it('sier hvem som skrev en ny idé', () => {
    const ny = ideVarsel({ kategori: 'nye_ideer', ide: { id: 'i2', tittel: 'Utskrift', forfatterId: 'ola', gruppe: null }, hendelser: [{ kl: '', av: 'ola' }] })
    expect(idetekst(ny, 'kari', navn)).toBe('Ola skrev en ny idé')
  })

  it('navngir kommentarer og regelsett', () => {
    expect(objekttekst({ id: '1', type: 'kommentar', navn: 'AMIS – innenfor', analyttkode: 'AMIS' })).toBe('Kommentaren «AMIS – innenfor»')
    expect(objekttekst({ id: '2', type: 'scenarioregelsett', navn: 'DIAZ · DMI', analyttkode: 'DIAZ' })).toBe('Reglene for DIAZ · DMI')
  })

  it('sier hvilken favorittside som er endret, og hvilke deler, i sidens rekkefølge', () => {
    const side = (navn: string) => ({ id: 's1', navn, stoff: 'bupropion' })
    const varsel = ideVarsel({
      kategori: 'favoritter',
      ide: null,
      hendelser: [
        { kl: '', av: 'ola', side: side('Bupropion'), deler: ['farmakokinetikk'] },
        { kl: '', av: 'per', side: side('Bupropion'), deler: ['dosering', 'navn'] },
        { kl: '', av: 'ola', side: side('Bupropion XL'), deler: ['farmakokinetikk', 'identitet'] },
      ],
    })
    expect(favorittside(varsel)?.navn).toBe('Bupropion XL')
    const deler = endredeDeler(varsel)
    expect(deler).toEqual(['navn', 'identitet', 'dosering', 'farmakokinetikk'])
    expect(deletekst(deler)).toBe('Navnet, Identitet, Dosering og Farmakokinetikk')
    // Lenken går til den første delen som er et sted på siden.
    expect(favorittsted(deler)).toEqual(['dosering'])
    expect(favorittsted(['navn'])).toEqual([])
  })

  it('viser over ni som «9+»', () => {
    expect(merketall(3)).toBe('3')
    expect(merketall(10)).toBe('9+')
  })
})

describe('samlet', () => {
  it('teller de uleste i kategoriene brukeren har valgt', () => {
    const endringer = endringsvarsler(LOGG, { fra: '1.1.0', lest: [], arkivert: [] }, NAA)
    const uleste = { mine_ideer: 2, aktive_ideer: 3, fortolkning: 1 }
    expect(antallUleste(uleste, endringer, {})).toBe(2 + 3 + 1 + 2)
    expect(antallUleste(uleste, endringer, { aktive_ideer: false, funksjonalitet: false })).toBe(2 + 1 + 1)
  })

  it('viser de uleste først, og ellers de nyeste først, bare i valgte kategorier', () => {
    const endringer = endringsvarsler(LOGG, { fra: '1.1.0', lest: ['1.2.0'], arkivert: [] }, NAA)
    const gammel = ideVarsel({ id: 'gammel', oppdatert_kl: '2026-09-01T10:00:00Z' })
    const aktiv = ideVarsel({ id: 'aktiv', kategori: 'aktive_ideer', oppdatert_kl: '2026-09-29T23:00:00Z' })
    const lest = ideVarsel({ id: 'lest', lest: true, oppdatert_kl: '2026-09-29T14:00:00Z' })
    const ider = (valg = {}) => samleVarsler([gammel, aktiv, lest, ...endringer], valg).map((v) => v.id)
    expect(ider()).toEqual(['aktiv', 'endring:1.3.0', 'gammel', 'lest', 'endring:1.2.0'])
    expect(ider({ aktive_ideer: false, funksjonalitet: false })).toEqual(['endring:1.3.0', 'gammel', 'lest'])
  })

  it('deler varslene i føringer og varsler fra databasen', () => {
    const endringer = endringsvarsler(LOGG, { fra: '1.1.0', lest: [], arkivert: [] }, NAA)
    expect(etterKilde([ideVarsel({ id: 'a' }), ...endringer, ideVarsel({ id: 'b' })])).toEqual({
      versjoner: ['1.3.0', '1.2.0'],
      ider: ['a', 'b'],
    })
  })

  it('leser svaret fra databasen og hopper over det som ikke har formen', () => {
    const liste = lesVarselliste({
      lest_kl: '2026-09-29T12:00:00Z',
      varsler: [
        {
          id: 'v1',
          kategori: 'fortolkning',
          ide: null,
          hendelser: [{ kl: 'x', av: 'a', objekt: { id: 'o', type: 'kommentar', navn: 'N', analyttkode: null } }],
          oppdatert_kl: 'x',
          lest_kl: null,
        },
        {
          id: 'v4',
          kategori: 'favoritter',
          ide: null,
          hendelser: [{ kl: 'x', av: 'a', side: { id: 's', navn: 'Litium', stoff: 'litium' }, deler: ['tdm', 4] }],
          oppdatert_kl: 'x',
          lest_kl: 'x',
          arkivert_kl: 'x',
        },
        { id: 'v2', kategori: 'ukjent', hendelser: [{}] },
        { id: 'v3', kategori: 'mine_ideer', hendelser: [] },
      ],
    })
    expect(liste.varsler.map((v) => [v.id, v.lest, v.arkivert, v.hendelser[0]!.objekt?.navn])).toEqual([
      ['v1', false, false, 'N'],
      ['v4', true, true, undefined],
    ])
    expect(liste.varsler[1]!.hendelser[0]).toMatchObject({ side: { id: 's', navn: 'Litium', stoff: 'litium' }, deler: ['tdm'] })
  })

  it('leser tråden i et diskusjonsvarsel og den nye kommentaren i den', () => {
    const [varsel, utenSide] = lesVarselliste({
      lest_kl: 'x',
      varsler: [
        {
          id: 'd1',
          kategori: 'mine_diskusjoner',
          ide: null,
          diskusjon: { id: 't', tittel: 'Dosering ved nyresvikt', side: 'stoff:litium', forfatter_id: 'kari' },
          hendelser: [{ kl: 'x', av: 'per', innlegg: 'k1', svar_til: null }],
          oppdatert_kl: 'x',
          lest_kl: null,
        },
        {
          id: 'd2',
          kategori: 'aktive_diskusjoner',
          diskusjon: { id: 't', tittel: 'T', side: 'ugyldig' },
          hendelser: [{ kl: 'x', av: 'per', innlegg: 'k2' }],
          oppdatert_kl: 'x',
        },
      ],
    }).varsler
    expect(varsel!.diskusjon).toEqual({ id: 't', tittel: 'Dosering ved nyresvikt', side: 'stoff:litium', forfatterId: 'kari' })
    expect(varsel!.hendelser[0]).toMatchObject({ kommentar: 'k1', svarTil: null })
    expect(utenSide!.diskusjon).toBeNull()
  })
})

describe('tekstene for diskusjonene', () => {
  const traadvarsel = (ekstra: Partial<Databasevarsel> = {}): Databasevarsel =>
    ideVarsel({ kategori: 'mine_diskusjoner', ide: null, diskusjon: { id: 't', tittel: 'T', side: 'stoff:litium', forfatterId: 'kari' }, ...ekstra })

  it('sier om det er tråden din, et svar til deg, en tråd du har vært med i, eller en ny tråd på en favorittside', () => {
    expect(diskusjonstekst(traadvarsel(), 'kari', navn)).toBe('Ola og Per kommenterte tråden din')
    const svar = traadvarsel({ hendelser: [{ kl: '', av: 'per', kommentar: 'k', svarTil: 'kari' }] })
    expect(diskusjonstekst(svar, 'kari', navn)).toBe('Per svarte på kommentaren din')
    expect(diskusjonstekst({ ...svar, kategori: 'aktive_diskusjoner' }, 'kari', navn)).toBe('Per kommenterte en tråd du har kommentert')
    const ny = traadvarsel({ kategori: 'favorittdiskusjoner', hendelser: [{ kl: '', av: 'ola' }] })
    expect(diskusjonstekst(ny, 'kari', navn)).toBe('Ola startet en ny tråd på en favorittside')
  })

  it('har kommentarer i egne diskusjoner som obligatoriske, og nye tråder på favorittsider av til de slås på', () => {
    expect(erValgt('mine_diskusjoner', { mine_diskusjoner: false })).toBe(true)
    expect(erValgt('aktive_diskusjoner', {})).toBe(true)
    expect(erValgt('favorittdiskusjoner', {})).toBe(false)
    expect(erValgt('favorittdiskusjoner', { favorittdiskusjoner: true })).toBe(true)
  })
})

describe('endringsforslagene', () => {
  const lest = (hendelser: unknown[], kategori = 'mine_forslag') =>
    lesVarselliste({ lest_kl: 'x', varsler: [{ id: 'f1', kategori, hendelser, oppdatert_kl: 'x', lest_kl: null }] }).varsler[0]!
  const citalopram = { id: 'f', ressurs: { type: 'infoside', navn: 'Citalopram', analyttkode: null } }

  it('leser forslaget og hva som skjedde, og hopper over et forslag med feil form', () => {
    const varsel = lest([
      { kl: 'x', av: 'ola', art: 'tatt', forslag: citalopram },
      { kl: 'x', av: 'ola', art: 'godkjent', forslag: { id: 'f' } },
    ])
    expect(erForslagsvarsel(varsel)).toBe(true)
    expect(varsel.hendelser.map((h) => [h.art, h.forslag?.id])).toEqual([
      ['tatt', 'f'],
      ['godkjent', undefined],
    ])
    expect(varselforslag(varsel)).toEqual(citalopram)
    expect(erForslagsvarsel(lest([{ kl: 'x', av: 'ola' }], 'mine_ideer'))).toBe(false)
  })

  it('sier det siste som skjedde, med dem som gjorde det', () => {
    const mitt = lest([
      { kl: 'x', av: 'ola', art: 'tatt', forslag: citalopram },
      { kl: 'x', av: 'ola', art: 'presisering_bedt', forslag: citalopram },
    ])
    if (!erForslagsvarsel(mitt)) throw new Error('ikke et forslagsvarsel')
    expect(forslagstekst(mitt, navn)).toBe('Ola ber om en presisering av forslaget ditt')
    const nytt = lest(
      [
        { kl: 'x', av: 'ola', art: 'opprettet', forslag: citalopram },
        { kl: 'x', av: 'per', art: 'opprettet', forslag: citalopram },
      ],
      'forslag_til_behandling',
    )
    if (!erForslagsvarsel(nytt)) throw new Error('ikke et forslagsvarsel')
    expect(forslagstekst(nytt, navn)).toBe('Per og Ola foreslo en endring')
    const ukjent = lest([{ kl: 'x', av: 'ola', art: 'noe_nytt', forslag: citalopram }])
    if (!erForslagsvarsel(ukjent)) throw new Error('ikke et forslagsvarsel')
    expect(forslagstekst(ukjent, navn)).toBe('Ola oppdaterte et forslag')
  })

  it('navngir fagsiden eller regelsettet', () => {
    expect(ressurstekst(citalopram.ressurs)).toBe('Citalopram')
    expect(ressurstekst({ type: 'intervallregelsett', navn: 'AMIS', analyttkode: 'AMIS' })).toBe('Reglene for AMIS')
    expect(ressurstekst({ type: 'thc_regelsett', navn: null, analyttkode: 'THC' })).toBe('Reglene for THC')
  })
})

describe('gruppene (P6b)', () => {
  const gruppe = { id: 'g1', navn: 'Hepatologi' }
  const oppgave = { id: 'o1', tittel: 'Lag en sjekkliste', gruppe }
  const les = (varsel: Record<string, unknown>) => lesVarselliste({ lest_kl: 'x', varsler: [{ id: 'v', oppdatert_kl: 'x', ...varsel }] }).varsler[0]

  it('leser gruppen idéen hører til, og oppgaven hendelsen gjelder', () => {
    const ny = les({ kategori: 'gruppeideer', ide: { id: 'i1', tittel: 'Ny rutine', forfatter_id: 'ola', gruppe }, hendelser: [{ kl: 'x', av: 'ola' }] })!
    expect(ny.ide).toEqual({ id: 'i1', tittel: 'Ny rutine', forfatterId: 'ola', gruppe })
    expect(varselgruppe(ny)).toEqual(gruppe)
    const tildelt = les({ kategori: 'gruppeoppgaver', ide: null, hendelser: [{ kl: 'x', av: 'per', art: 'tildelt', gruppeoppgave: oppgave }] })!
    expect(varselgruppeoppgave(tildelt)).toEqual(oppgave)
    expect(varselgruppe(tildelt)).toEqual(gruppe)
    // En oppgave uten gruppe har ikke formen, og står ikke.
    const uten = les({ kategori: 'gruppeoppgaver', ide: null, hendelser: [{ kl: 'x', av: 'per', art: 'tildelt', gruppeoppgave: { id: 'o2', tittel: 'x' } }] })!
    expect(varselgruppeoppgave(uten)).toBeNull()
  })

  it('sier hva som skjedde i gruppen, med dem som gjorde det', () => {
    const varsel = (kategori: 'gruppeideer' | 'gruppeoppgaver', hendelser: Databasevarsel['hendelser']) => {
      const v = ideVarsel({ kategori, hendelser })
      if (!erGruppevarsel(v)) throw new Error('ikke et gruppevarsel')
      return v
    }
    expect(gruppetekst(varsel('gruppeideer', [{ kl: 'x', av: 'ola' }, { kl: 'x', av: 'per' }]), navn)).toBe('Per og Ola skrev en ny idé')
    expect(gruppetekst(varsel('gruppeoppgaver', [{ kl: 'x', av: 'per', art: 'tildelt', gruppeoppgave: oppgave }]), navn)).toBe('Per ga deg en oppgave')
    expect(gruppetekst(varsel('gruppeoppgaver', [{ kl: 'x', av: 'per', art: 'ikke_aktuell' }]), navn)).toBe('Per merket idéen din «Ikke aktuelt»')
    expect(
      gruppetekst(
        varsel('gruppeoppgaver', [
          { kl: 'x', av: 'per', art: 'ikke_aktuell' },
          { kl: 'x', av: 'ola', art: 'gjenapnet' },
          { kl: 'x', av: 'ola', art: 'gjort_om', gruppeoppgave: oppgave },
        ]),
        navn,
      ),
    ).toBe('Ola gjorde idéen din om til en oppgave')
    expect(gruppetekst(varsel('gruppeoppgaver', [{ kl: 'x', av: 'per', art: 'fullfort', gruppeoppgave: oppgave }]), navn)).toBe('Per merket oppgaven fra idéen din fullført')
    expect(gruppetekst(varsel('gruppeoppgaver', [{ kl: 'x', av: 'per', art: 'noe_nytt' }]), navn)).toBe('Per oppdaterte en oppgave')
    expect(erGruppevarsel(ideVarsel())).toBe(false)
  })

  it('leder til oppgaven man har fått eller som er fullført, ellers til idéen, og til gruppen uten noen av dem', () => {
    const ide = { id: 'i1', tittel: 'Sjekkliste', forfatterId: 'kari', gruppe }
    const med = (art: string, medIde: boolean) =>
      gruppemaal(ideVarsel({ kategori: 'gruppeoppgaver', ide: medIde ? ide : null, hendelser: [{ kl: 'x', av: 'per', art, gruppeoppgave: oppgave }] }))
    expect(med('tildelt', false)).toEqual({ slag: 'oppgave', gruppe: 'g1', id: 'o1' })
    expect(med('fullfort', true)).toEqual({ slag: 'oppgave', gruppe: 'g1', id: 'o1' })
    expect(med('gjort_om', true)).toEqual({ slag: 'ide', gruppe: 'g1', id: 'i1' })
    expect(gruppemaal(ideVarsel({ kategori: 'gruppeoppgaver', ide, hendelser: [{ kl: 'x', av: 'per', art: 'ikke_aktuell' }] }))).toEqual({
      slag: 'ide',
      gruppe: 'g1',
      id: 'i1',
    })
    expect(gruppemaal(ideVarsel({ kategori: 'mine_ideer', ide: { ...ide, gruppe: null } }))).toBeNull()
  })
})

describe('gruppechatten er ute av bjella (D4b)', () => {
  const chatvarsel = (lest: boolean) =>
    lesVarselliste({
      lest_kl: '2026-11-17T10:00:00Z',
      varsler: [
        {
          id: `chat-${lest}`,
          kategori: 'gruppechat',
          hendelser: [{ kl: '2026-11-17T09:00:00Z', gruppechat: { id: 'g', navn: 'Syntetisk gruppe' }, antall: 4, til_nr: 12 }],
          oppdatert_kl: '2026-11-17T09:00:00Z',
          lest_kl: lest ? '2026-11-17T09:30:00Z' : null,
        },
      ],
    }).varsler[0]!

  it('står ikke i innstillingene, og er aldri valgt, heller ikke med et eldre valg', () => {
    for (const behandler of [true, false]) {
      expect(kategorierIGrupper(behandler).flatMap((g) => g.kategorier)).not.toContain('gruppechat')
    }
    expect(erValgt('gruppechat', {})).toBe(false)
    expect(erValgt('gruppechat', { gruppechat: true })).toBe(false)
  })

  it('telles ikke på bjella og vises ikke i vinduet, lest eller ulest', () => {
    expect(antallUleste({ gruppechat: 3, mine_ideer: 1 }, [], { gruppechat: true })).toBe(1)
    const ide = ideVarsel({ id: 'ide' })
    expect(samleVarsler([chatvarsel(false), chatvarsel(true), ide], { gruppechat: true }).map((v) => v.id)).toEqual(['ide'])
  })
})
