/**
 * Diskusjonene uten database: sidene trådene står på og kan flyttes til,
 * hvem som kan slette en tråd, lesingen av det databasen svarer, grupperingen i kategorier, flyttingene slik lista viser
 * dem før de er lagret, reglene for navn og emoji, og søket.
 */
import { describe, expect, it } from 'vitest'
import {
  STOFFREGISTERSIDE,
  UKATEGORISERTE,
  adresseForSide,
  diskusjonsoverskrift,
  diskusjonssideFor,
  diskusjonssider,
  fortolkningsemne,
  emojiFeil,
  erEnEmoji,
  flyttDiskusjon,
  flyttKategori,
  grupper,
  gruppeside,
  kanSletteDiskusjon,
  kanStyreDiskusjon,
  kategorinavnFeil,
  lesDiskusjonsoversikt,
  lesDiskusjonsside,
  lesDiskusjonstekster,
  lesDiskusjonstraad,
  navnPaaSide,
  personalForSide,
  personalside,
  ruteForSide,
  siderekkevidde,
  sokIDiskusjoner,
  viserSiden,
  type Diskusjon,
  type Diskusjonskategori,
  type Diskusjonsoversikt,
} from '../diskusjoner/modell'
import { lesRute } from '../domain/rute'

const kategori = (id: string, navn: string, emoji: string, posisjon: number): Diskusjonskategori => ({ id, navn, emoji, posisjon })

const traad = (id: string, kategori_id: string | null, posisjon: number, ekstra: Partial<Diskusjon> = {}): Diskusjon => ({
  id,
  kategori_id,
  forfatter_id: 'ada',
  tittel: `Tråd ${id}`,
  posisjon,
  opprettet_kl: '2026-09-30T10:00:00Z',
  arkivert_kl: null,
  siste_kl: '2026-09-30T10:00:00Z',
  kommentarer: 0,
  nye_kommentarer: 0,
  usett: false,
  hjerter: 0,
  mitt_hjerte: false,
  ...ekstra,
})

const OVERSIKT: Diskusjonsoversikt = {
  kategorier: [kategori('b', 'Bivirkninger', '🩺', 1), kategori('a', 'Dosering', '💊', 0)],
  diskusjoner: [
    traad('1', 'a', 1),
    traad('2', 'a', 0, { usett: true }),
    traad('3', 'b', 0),
    traad('4', null, 0),
    traad('5', 'a', 2, { arkivert_kl: '2026-09-29T10:00:00Z' }),
    traad('6', 'b', 1, { arkivert_kl: '2026-09-30T09:00:00Z' }),
  ],
  kan_moderere: false,
}

const FAGMILJO = '3f1e2d4c-0000-4000-8000-0000000000aa'
const ANNET = '3f1e2d4c-0000-4000-8000-0000000000bb'

describe('sidene', () => {
  it('har diskusjoner på fagsidene og på fortolkningen av én analytt, ikke på forsiden eller søkesiden', () => {
    expect(diskusjonssideFor({ side: 'stoff', stoff: 'bupropion' })).toBe('stoff:bupropion')
    expect(diskusjonssideFor({ side: 'fortolkning', analytt: 'diaz-dmi-oxa' })).toBe('fortolkning:diaz-dmi-oxa')
    expect(diskusjonssideFor({ side: 'fortolkning' })).toBeNull()
    expect(diskusjonssideFor({ side: 'sok', q: 'x' })).toBeNull()
    // Helsiden for stoffregisteret har sine egne.
    expect(diskusjonssideFor({ side: 'stoffregister' })).toBe(STOFFREGISTERSIDE)
  })

  it('leder tilbake til siden tråden står på', () => {
    expect(adresseForSide('stoff:bupropion')).toBe('#/stoff/bupropion')
    expect(adresseForSide('fortolkning:hbup')).toBe('#/fortolkning/hbup')
    expect(ruteForSide('fortolkning:hbup')).toEqual({ side: 'fortolkning', analytt: 'hbup' })
    expect(ruteForSide('stoff:bupropion')).toEqual({ side: 'stoff', stoff: 'bupropion' })
    expect(adresseForSide(STOFFREGISTERSIDE)).toBe('#/stoffregister')
    expect(ruteForSide(STOFFREGISTERSIDE)).toEqual({ side: 'stoffregister' })
  })

  it('godtar bare sider med formen databasen krever', () => {
    expect(lesDiskusjonsside('stoff:bupropion')).toBe('stoff:bupropion')
    expect(lesDiskusjonsside(STOFFREGISTERSIDE)).toBe(STOFFREGISTERSIDE)
    for (const ugyldig of ['stoff:', 'stoff:Bupropion', 'annet:x', 'fortolkning:a--b', 42, null]) {
      expect(lesDiskusjonsside(ugyldig)).toBeNull()
    }
  })

  it('lister sidene en tråd kan flyttes til, alfabetisk og hver én gang', () => {
    const sider = diskusjonssider(
      [
        { slug: 'litium', navn: 'Litium' },
        { slug: 'alprazolam', navn: 'Alprazolam' },
        { slug: 'litium', navn: 'Litium igjen' },
        { slug: 'Ugyldig nøkkel', navn: 'Ugyldig' },
      ],
      [
        { kode: 'LI', visningsnavn: 'Litium' },
        { kode: 'DIAZ+DMI', visningsnavn: '' },
      ],
    )
    expect(sider.fagsider).toEqual([
      { side: 'stoff:alprazolam', navn: 'Alprazolam' },
      { side: 'stoff:litium', navn: 'Litium' },
    ])
    expect(sider.fortolkninger).toEqual([
      { side: 'fortolkning:diaz-dmi', navn: 'Fortolkning av DIAZ+DMI' },
      { side: 'fortolkning:li', navn: 'Fortolkning av Litium' },
    ])
  })

  it('gir overskriften over diskusjonene med typen side og det den handler om', () => {
    expect(diskusjonsoverskrift('stoff:thc', 'THC')).toBe('Diskusjoner om fagsiden til THC')
    expect(diskusjonsoverskrift('stoff:litium', 'Litium')).toBe('Diskusjoner om fagsiden til litium')
    expect(diskusjonsoverskrift('stoff:venlafaksin', 'O-desmetylvenlafaksin')).toBe('Diskusjoner om fagsiden til O-desmetylvenlafaksin')
    expect(diskusjonsoverskrift('fortolkning:amtnorsum', fortolkningsemne({ kode: 'AMTNORSUM', visningsnavn: 'Sum: Amitriptylin + nortriptylin' }))).toBe(
      'Diskusjoner om fortolkningen til amitriptylin + nortriptylin',
    )
    expect(diskusjonsoverskrift('fortolkning:diaz-dmi', fortolkningsemne({ kode: 'DIAZ+DMI', visningsnavn: '' }))).toBe(
      'Diskusjoner om fortolkningen til DIAZ+DMI',
    )
    expect(diskusjonsoverskrift(STOFFREGISTERSIDE, 'Stoffregisteret')).toBe('Diskusjoner om stoffregisteret')
    // Gruppens navn står som gruppen har skrevet det.
    expect(diskusjonsoverskrift(gruppeside('3f1e2d4c-0000-4000-8000-000000000001'), 'Akuttgruppa')).toBe('Diskusjoner i gruppen Akuttgruppa')
    // Uten emne, før analytten er lest.
    expect(diskusjonsoverskrift('fortolkning:li', '')).toBe('Diskusjoner')
  })
})

describe('Personal', () => {
  const side = personalside(FAGMILJO)

  it('har ett sett diskusjoner for alle sidene i Personal, i fagmiljøet personalfunksjonene gjelder', () => {
    expect(side).toBe(`personal:${FAGMILJO}`)
    expect(personalForSide(side)).toBe(FAGMILJO)
    expect(personalForSide('stoff:litium')).toBeNull()
    for (const rute of [{ side: 'personal' }, { side: 'personal', fane: 'kalender' }, { side: 'personal', fane: 'aktiviteter' }, { side: 'personal', fane: 'regler', fagmiljo: FAGMILJO }] as const) {
      expect(diskusjonssideFor(rute, FAGMILJO)).toBe(side)
      // En lenke til en tråd her åpner den i menyen som står.
      expect(viserSiden(rute, side, side)).toBe(true)
    }
    // Uten funksjonen, og når adressen gjelder et annet fagmiljø (tilbudet om å bytte), ingen.
    expect(diskusjonssideFor({ side: 'personal' })).toBeNull()
    expect(diskusjonssideFor({ side: 'personal', fane: 'kalender', fagmiljo: ANNET }, FAGMILJO)).toBeNull()
    expect(viserSiden({ side: 'personal', fane: 'kalender', fagmiljo: ANNET }, side, side)).toBe(false)
    expect(viserSiden({ side: 'stoff', stoff: 'litium' }, side)).toBe(false)
    // En tråd i Personal i et annet fagmiljø enn det menyen viser, fører dit, også fra en adresse uten fagmiljø.
    expect(viserSiden({ side: 'personal', fane: 'kalender' }, side, personalside(ANNET))).toBe(false)
    expect(viserSiden({ side: 'personal', fane: 'kalender' }, side, null)).toBe(false)
    expect(viserSiden({ side: 'personal', fane: 'kalender', fagmiljo: FAGMILJO }, side, null)).toBe(true)
  })

  it('leder til Personal i fagmiljøet, og heter «Personal»', () => {
    expect(adresseForSide(side)).toBe(`#/personal/${FAGMILJO}`)
    expect(ruteForSide(side)).toEqual({ side: 'personal', fagmiljo: FAGMILJO })
    expect(lesRute(adresseForSide(side))).toEqual(ruteForSide(side))
    expect(diskusjonsoverskrift(side, 'Personal')).toBe('Diskusjoner i Personal')
    expect(navnPaaSide(diskusjonssider([], []), side)).toBe('Personal')
  })

  it('godtar bare et fagmiljø som siden', () => {
    expect(lesDiskusjonsside(side)).toBe(side)
    expect(lesDiskusjonsside('personal:kalender')).toBeNull()
    expect(lesDiskusjonsside('personal:')).toBeNull()
  })
})

describe('slettingen', () => {
  const kommentar = (forfatter_id: string | null, slettet = false) => ({ forfatter_id, slettet })
  const traadMed = (ekstra: Partial<{ forfatter_id: string | null; arkivert_kl: string | null; kommentarer: { forfatter_id: string | null; slettet: boolean }[] }> = {}) =>
    ({ forfatter_id: 'ada', arkivert_kl: null, kommentarer: [], ...ekstra }) as Parameters<typeof kanSletteDiskusjon>[0]

  it('lar den som startet tråden slette den før andre har skrevet i den', () => {
    expect(kanSletteDiskusjon(traadMed(), 'ada', false)).toBe(true)
    expect(kanSletteDiskusjon(traadMed({ kommentarer: [kommentar('ada'), kommentar(null, true)] }), 'ada', false)).toBe(true)
    expect(kanSletteDiskusjon(traadMed({ kommentarer: [kommentar('ada'), kommentar('bo')] }), 'ada', false)).toBe(false)
    expect(kanSletteDiskusjon(traadMed(), 'bo', false)).toBe(false)
    expect(kanSletteDiskusjon(traadMed({ arkivert_kl: '2026-09-29T10:00:00Z' }), 'ada', false)).toBe(false)
  })

  it('lar en moderator slette alle tråder, også arkiverte med andres innlegg', () => {
    expect(kanSletteDiskusjon(traadMed({ arkivert_kl: '2026-09-29T10:00:00Z', kommentarer: [kommentar('bo')] }), 'admin', true)).toBe(true)
  })
})

describe('styringen', () => {
  it('lar bare den som startet tråden, eller en moderator, endre overskriften, flytte og arkivere', () => {
    expect(kanStyreDiskusjon({ forfatter_id: 'ada' }, 'ada', false)).toBe(true)
    expect(kanStyreDiskusjon({ forfatter_id: 'ada' }, 'bo', false)).toBe(false)
    expect(kanStyreDiskusjon({ forfatter_id: 'ada' }, 'bo', true)).toBe(true)
    // En tråd fra en slettet bruker styres bare av moderatorene.
    expect(kanStyreDiskusjon({ forfatter_id: null }, 'bo', false)).toBe(false)
  })

  it('skiller sidene som er felles for alle, fra fortolkningene som hører til et fagmiljø', () => {
    expect(siderekkevidde('stoff:litium')).toBe('felles')
    expect(siderekkevidde(STOFFREGISTERSIDE)).toBe('felles')
    expect(siderekkevidde('fortolkning:li')).toBe('fortolkning')
    // Personal i et fagmiljø er sin egen: en tråd der kan ikke flyttes noe sted.
    expect(siderekkevidde(personalside(FAGMILJO))).toBe(`personal:${FAGMILJO}`)
  })
})

describe('lesingen', () => {
  it('leser oversikten og utelater rader uten formen', () => {
    const lest = lesDiskusjonsoversikt({
      kategorier: [{ id: 'a', navn: 'Dosering', emoji: '💊', posisjon: 0 }, { id: 'x' }, 'tull'],
      diskusjoner: [{ id: '1', kategori_id: 'a', tittel: 'T', posisjon: '2', kommentarer: 3, usett: true, opprettet_kl: 'k' }, {}],
    })
    expect(lest.kategorier).toEqual([{ id: 'a', navn: 'Dosering', emoji: '💊', posisjon: 0 }])
    expect(lest.diskusjoner).toHaveLength(1)
    expect(lest.diskusjoner[0]).toMatchObject({ id: '1', posisjon: 2, kommentarer: 3, usett: true, siste_kl: 'k', arkivert_kl: null })
    // Bare et uttrykkelig ja fra databasen gjør den innloggede til moderator.
    expect(lest.kan_moderere).toBe(false)
    expect(lesDiskusjonsoversikt({ kategorier: [], diskusjoner: [], kan_moderere: 'ja' }).kan_moderere).toBe(false)
    expect(lesDiskusjonsoversikt({ kategorier: [], diskusjoner: [], kan_moderere: true }).kan_moderere).toBe(true)
    expect(lesDiskusjonsoversikt(null)).toEqual({ kategorier: [], diskusjoner: [], kan_moderere: false })
  })

  it('leser tråden, og tar ikke med teksten i et skjult innlegg', () => {
    const tekst = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hei' }] }] }
    const rad = { id: 't', side: 'stoff:x', tittel: 'T', tekst, skjult: false, opprettet_kl: 'k', lest_kl: 'l', kommentarer: [] }
    expect(lesDiskusjonstraad(rad)?.tekst.content?.[0]?.content?.[0]?.text).toBe('Hei')
    expect(lesDiskusjonstraad(rad)?.kan_moderere).toBe(false)
    expect(lesDiskusjonstraad({ ...rad, kan_moderere: true })?.kan_moderere).toBe(true)
    expect(lesDiskusjonstraad({ ...rad, skjult: true })?.tekst.content?.[0]?.content).toBeUndefined()
    // Om det skjulte kan vises igjen, gjelder bare det som er skjult.
    expect(lesDiskusjonstraad({ ...rad, skjult: true, kan_vises: true })?.kan_vises).toBe(true)
    expect(lesDiskusjonstraad({ ...rad, kan_vises: true })?.kan_vises).toBe(false)
    const kommentar = { id: 'k', tekst, slettet: false, opprettet_kl: 'k' }
    const kommentarer = lesDiskusjonstraad({
      ...rad,
      kommentarer: [
        { ...kommentar, id: 'a', skjult: true, kan_vises: true },
        { ...kommentar, id: 'b', skjult: true },
        { ...kommentar, id: 'c', kan_vises: true },
      ],
    })?.kommentarer
    expect(kommentarer?.map((k) => [k.id, k.skjult, k.kan_vises])).toEqual([
      ['a', true, true],
      ['b', true, false],
      ['c', false, false],
    ])
    expect(lesDiskusjonstraad({ ...rad, side: 'feil' })).toBeNull()
    expect(lesDiskusjonstraad(null)).toBeNull()
  })

  it('gjør innleggene om til ren tekst til søket', () => {
    const avsnitt = (tekst: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
    expect(lesDiskusjonstekster([{ id: 't', tittel: 'T', tekster: [avsnitt('Første'), avsnitt(''), avsnitt('Andre')] }])).toEqual([
      { id: 't', tittel: 'T', tekster: ['Første', 'Andre'] },
    ])
  })
})

describe('grupperingen', () => {
  it('ordner kategoriene og trådene etter plassen, og samler de uten kategori og de arkiverte', () => {
    const { kategorier, ukategoriserte, arkiv } = grupper(OVERSIKT)
    expect(kategorier.map((g) => [g.kategori.id, g.diskusjoner.map((d) => d.id)])).toEqual([
      ['a', ['2', '1']],
      ['b', ['3']],
    ])
    expect(ukategoriserte.map((d) => d.id)).toEqual(['4'])
    // Den sist arkiverte først.
    expect(arkiv.map((d) => d.id)).toEqual(['6', '5'])
  })

  it('flytter en tråd mellom kategoriene og holder plassene tette i begge', () => {
    const flyttet = grupper(flyttDiskusjon(OVERSIKT, '2', 'b', 1))
    expect(flyttet.kategorier.map((g) => g.diskusjoner.map((d) => [d.id, d.posisjon]))).toEqual([
      [['1', 0]],
      [
        ['3', 0],
        ['2', 1],
      ],
    ])
  })

  it('flytter en tråd ut av «Ukategoriserte», og en plass utenfor lista blir sist', () => {
    const flyttet = grupper(flyttDiskusjon(OVERSIKT, '4', 'a', 99))
    expect(flyttet.ukategoriserte).toEqual([])
    expect(flyttet.kategorier[0]!.diskusjoner.map((d) => d.id)).toEqual(['2', '1', '4'])
  })

  it('flytter en kategori', () => {
    expect(grupper(flyttKategori(OVERSIKT, 'b', 0)).kategorier.map((g) => g.kategori.id)).toEqual(['b', 'a'])
    expect(flyttKategori(OVERSIKT, 'finnes-ikke', 0)).toBe(OVERSIKT)
  })
})

describe('navnene og emojiene', () => {
  it('kjenner én emoji fra bokstaver, tall og flere emojier', () => {
    for (const emoji of ['💊', '⚠️', '👩🏽‍⚕️', '🇳🇴', '🩺']) expect(erEnEmoji(emoji), emoji).toBe(true)
    for (const ikke of ['', 'A', '1', '💊💊', 'ø', '→', ' ']) expect(erEnEmoji(ikke), ikke).toBe(false)
  })

  it('krever unike navn og emojier på siden, og holder «Ukategoriserte» og 🫧 av veien', () => {
    const kategorier = OVERSIKT.kategorier
    expect(kategorinavnFeil('  ', kategorier)).toBe('Gi kategorien et navn.')
    expect(kategorinavnFeil('dosering', kategorier)).toBe('En annen kategori på siden har det navnet.')
    expect(kategorinavnFeil('Dosering', kategorier, 'a')).toBeNull()
    expect(kategorinavnFeil('ukategoriserte', kategorier)).toBe(`«${UKATEGORISERTE.navn}» er reservert.`)
    expect(kategorinavnFeil('x'.repeat(61), kategorier)).toMatch(/høyst 60/)
    expect(kategorinavnFeil('x'.repeat(60), kategorier)).toBeNull()
    expect(emojiFeil('💊', kategorier)).toBe('En annen kategori på siden har den emojien.')
    expect(emojiFeil('💊', kategorier, 'a')).toBeNull()
    expect(emojiFeil(UKATEGORISERTE.emoji, kategorier)).toMatch(/reservert/)
    expect(emojiFeil('ab', kategorier)).toBe('Skriv inn én emoji.')
    expect(emojiFeil('', kategorier)).toBe('Velg en emoji.')
  })
})

describe('søket', () => {
  const tekster = [
    { id: '1', tittel: 'Tråd 1', tekster: ['Hva med dosering ved nyresvikt?', 'Halver dosen.'] },
    { id: '3', tittel: 'Tråd 3', tekster: ['Kvalme er vanlig.'] },
  ]

  it('finner tråder der hvert ord står i overskriften eller et innlegg, med et utdrag', () => {
    const treff = sokIDiskusjoner('tråd nyresvikt', OVERSIKT.diskusjoner, tekster)
    expect(treff.map((t) => t.diskusjon.id)).toEqual(['1'])
    expect(treff[0]!.utdrag).toBe('Hva med dosering ved nyresvikt?')
  })

  it('gir ikke utdrag når alt står i overskriften, og tar med de arkiverte', () => {
    const treff = sokIDiskusjoner('TRÅD', OVERSIKT.diskusjoner, tekster)
    expect(treff.map((t) => t.diskusjon.id)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(treff.every((t) => t.utdrag === null)).toBe(true)
  })

  it('finner ingenting uten søk, eller når ett ord mangler', () => {
    expect(sokIDiskusjoner('  ', OVERSIKT.diskusjoner, tekster)).toEqual([])
    expect(sokIDiskusjoner('kvalme nyresvikt', OVERSIKT.diskusjoner, tekster)).toEqual([])
  })
})
