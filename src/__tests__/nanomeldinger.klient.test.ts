import { describe, expect, it } from 'vitest'
import type { Profilkort } from '@delt/profil'
import { NANOGRENSER, type Nanomelding, type Nanosamtaleendring, type Nanoside } from '../nanomeldinger/modell'
import { enLinje, fraDokument, kortAdresse, lengde, lenkeadresse, tekstbiter, tilDokument, type Tekstnode } from '../nanomeldinger/tekst'
import {
  altLest,
  dekker,
  fraSide,
  medEldre,
  medEndringer,
  medMelding,
  nesteUtlop,
  tarEldre,
  utenMelding,
  utenUleste,
  utenUtgatte,
  type Nanosamtale,
  type Nanoventende,
} from '../nanomeldinger/tilstand'
import {
  eldsteUleste,
  fanetall,
  hengerSammen,
  internlenke,
  navnene,
  plassholder,
  ulesteOver,
  ulesteUnder,
} from '../components/nanomeldinger/nanovisning'
import { reaksjonsnavn, sitatnavn, SLETTET_KONTO } from '../components/meldinger/meldingsvisning'

/**
 * Klientens del av nanomeldingene uten database og uten nettleser
 * (docs/nanomeldinger.md): teksten, sammenflettingen og det visningen regner
 * ut. Databasen prøves i `nanomeldinger.test.ts`, og hele flaten i
 * `qa/nanomeldingernettleser.ts`.
 */

const TIME = 60 * 60 * 1000
const START = Date.parse('2026-12-10T08:00:00Z')
const kl = (timer: number) => new Date(START + timer * TIME).toISOString()

const person = (id: string, fornavn: string, etternavn: string): Profilkort => ({
  id,
  username: id,
  first_name: fornavn,
  last_name: etternavn,
  avatar_path: null,
  updated_at: kl(0),
  stilling_id: null,
})
const KARI = person('kari', 'Kari', 'Nordmann')
const OLA_H = person('olah', 'Ola', 'Hansen')
const OLA_N = person('olan', 'Ola', 'Nilsen')

function melding(nr: number, felt: Partial<Nanomelding> = {}): Nanomelding {
  return {
    id: `m${nr}`,
    nr,
    endring: nr,
    forfatter: KARI,
    fagmiljo: null,
    tekst: `Syntetisk melding ${nr}`,
    format: [],
    skrevet_kl: kl(nr),
    redigert_kl: null,
    egen: false,
    klient_id: null,
    kan_endre_til: null,
    kan_slette: false,
    svar_til: null,
    reaksjoner: [],
    ...felt,
  }
}

function side(meldinger: Nanomelding[], felt: Partial<Nanoside> = {}): Nanoside {
  return {
    samtale: 's1',
    meldinger,
    flere_eldre: false,
    siste_endring: Math.max(0, ...meldinger.map((m) => m.endring)),
    kan_moderere: false,
    uleste: [],
    uleste_antall: 0,
    ...felt,
  }
}

function endring(felt: Partial<Nanosamtaleendring> = {}): Nanosamtaleendring {
  return { samtale: 's1', tilgang: true, forny: false, meldinger: [], levende: null, siste_endring: 0, kan_moderere: false, uleste: [], uleste_antall: 0, ...felt }
}

const avsnitt = (...content: Tekstnode[]): Tekstnode => ({ type: 'doc', content: [{ type: 'paragraph', content }] })
const tekst = (text: string, ...merker: string[]): Tekstnode => ({ type: 'text', text, ...(merker.length && { marks: merker.map((type) => ({ type })) }) })

describe('teksten i en nanomelding', () => {
  it('teller tegn som databasen: i kodepunkter, ikke i kodeenheter', () => {
    expect(lengde('abc')).toBe(3)
    expect(lengde('🎉')).toBe(1)
    expect(lengde('å🎉å')).toBe(3)
  })

  it('gjør linjeskift til mellomrom og tar bort tegn som ikke kan brukes', () => {
    expect(enLinje('én\nto\r\ntre\tfire')).toBe('én to tre fire')
    expect(enLinje(`a${String.fromCharCode(0x2028)}b`)).toBe('a b')
    expect(enLinje(`a${String.fromCharCode(0x202e)}b${String.fromCharCode(0x7)}c`)).toBe('abc')
  })

  it('leser formateringen som spenn i kodepunkter, og slår sammen det som står inntil hverandre', () => {
    const lest = fraDokument(avsnitt(tekst('🎉 Syntetisk '), tekst('viktig', 'bold'), tekst(' og', 'bold', 'italic'), tekst(' ferdig', 'strike')))
    expect(lest.tekst).toBe('🎉 Syntetisk viktig og ferdig')
    expect(lest.format).toEqual([
      { t: 'f', fra: 12, til: 21 },
      { t: 'k', fra: 18, til: 21 },
      { t: 's', fra: 21, til: 28 },
    ])
  })

  it('tar bort tomrom i endene og flytter spennene etter', () => {
    const lest = fraDokument(avsnitt(tekst('  '), tekst(' fet ', 'bold'), tekst('  ')))
    expect(lest).toEqual({ tekst: 'fet', format: [{ t: 'f', fra: 0, til: 3 }] })
    expect(fraDokument(avsnitt(tekst('   ', 'bold')))).toEqual({ tekst: '', format: [] })
  })

  it('slipper bare gjennom de fire slagene formatering, og bare lenker til http og https', () => {
    const lenke = (href: string): Tekstnode => ({ type: 'text', text: 'her', marks: [{ type: 'link', attrs: { href } }] })
    expect(fraDokument(avsnitt(tekst('kode', 'code'), tekst(' understreket', 'underline'))).format).toEqual([])
    expect(fraDokument(avsnitt(lenke('https://nanomol.no/#/verktoy'))).format).toEqual([{ t: 'l', fra: 0, til: 3, url: 'https://nanomol.no/#/verktoy' }])
    for (const farlig of ['javascript:alert(1)', 'data:text/html,x', 'mailto:a@example.org', 'https://a b']) {
      expect(fraDokument(avsnitt(lenke(farlig))).format, farlig).toEqual([])
    }
  })

  it('setter flere avsnitt og linjeskift etter hverandre på én linje', () => {
    const dokument: Tekstnode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [tekst('én'), { type: 'hardBreak' }, tekst('to')] },
        { type: 'paragraph', content: [tekst('tre\nfire')] },
      ],
    }
    expect(fraDokument(dokument).tekst).toBe('én to tre fire')
  })

  it('gir samme tekst og formatering tilbake når en melding hentes inn i skrivefeltet og ut igjen', () => {
    const sendt = fraDokument(avsnitt(tekst('Se '), tekst('her', 'bold', 'italic'), { type: 'text', text: ' 🎉 lenke', marks: [{ type: 'link', attrs: { href: 'https://example.org/a' } }] }))
    expect(fraDokument(tilDokument(sendt))).toEqual(sendt)
    expect(tilDokument({ tekst: '', format: [] })).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('godtar adresser med og uten protokoll, og avviser det som ikke er en nettadresse', () => {
    expect(lenkeadresse(' nanomol.no/#/verktoy ')).toBe('https://nanomol.no/#/verktoy')
    expect(lenkeadresse('http://example.org')).toBe('http://example.org')
    expect(lenkeadresse('')).toBeNull()
    expect(lenkeadresse('javascript:alert(1)')).toBeNull()
    expect(lenkeadresse('bare et ord')).toBeNull()
    expect(lenkeadresse('ord')).toBeNull()
  })

  it('deler teksten i biter, og gjør adresser som står skrevet, til lenker uten sluttegnet', () => {
    expect(tekstbiter('Les https://example.org/side. Takk!', [{ t: 'f', fra: 0, til: 3 }])).toEqual([
      { tekst: 'Les', fet: true },
      { tekst: ' ' },
      { tekst: 'https://example.org/side', url: 'https://example.org/side', utskrevet: true },
      { tekst: '. Takk!' },
    ])
  })

  it('overser spenn utenfor teksten og lenker som ikke kan åpnes', () => {
    expect(
      tekstbiter('kort', [
        { t: 'f', fra: 10, til: 20 },
        { t: 'l', fra: 0, til: 4, url: 'javascript:alert(1)' },
        { t: 'k', fra: -2, til: 2 },
      ]),
    ).toEqual([{ tekst: 'kort' }])
    expect(tekstbiter('lenket tekst', [{ t: 'l', fra: 0, til: 6, url: 'https://example.org' }])).toEqual([{ tekst: 'lenket', url: 'https://example.org' }, { tekst: ' tekst' }])
  })

  it('viser en utskrevet adresse i kortform', () => {
    expect(kortAdresse('https://www.example.org/')).toBe('example.org')
    expect(kortAdresse(`https://example.org/${'a'.repeat(80)}`)).toHaveLength(42)
  })
})

describe('sammenflettingen av en samtale', () => {
  const ventende = (klient_id: string): Nanoventende => ({ klient_id, tekst: 'Syntetisk', format: [], svar_til: null, sendt_kl: kl(9), status: 'sender', feil: null })

  it('tar bare den nyeste versjonen av en melding, uansett rekkefølgen den kommer i', () => {
    const start = fraSide(side([melding(1), melding(2)]))
    const endret = melding(1, { endring: 5, tekst: 'Endret', redigert_kl: kl(3) })
    const etter = medMelding(medMelding(start, endret), melding(1))
    expect(etter.meldinger.map((m) => m.tekst)).toEqual(['Endret', 'Syntetisk melding 2'])
    expect(medMelding(etter, melding(1))).toBe(etter)
  })

  it('tar en ventende melding bort når den bekreftede står i lista', () => {
    const start: Nanosamtale = { ...fraSide(side([melding(1)])), ventende: [ventende('k1'), ventende('k2')] }
    const etter = medMelding(start, melding(2, { egen: true, klient_id: 'k1' }))
    expect(etter.ventende.map((v) => v.klient_id)).toEqual(['k2'])
    expect(fraSide(side([melding(1), melding(3, { egen: true, klient_id: 'k2' })]), etter).ventende).toEqual([])
  })

  it('fjerner det som er slettet når endringene sier hva som lever, men lar det stå som er nyere enn svaret', () => {
    const start = medMelding(fraSide(side([melding(1), melding(2), melding(3)])), melding(9, { endring: 9 }))
    const etter = medEndringer(start, endring({ levende: [1, 3], siste_endring: 4, kan_moderere: true, uleste: [3], uleste_antall: 1 }))
    expect(etter.meldinger.map((m) => m.nr)).toEqual([1, 3, 9])
    expect(etter.kanModerere).toBe(true)
    // Telleren følger svaret, ikke meldingen som kom fra et eget kall imens.
    expect(etter.sisteEndring).toBe(4)
    expect([...etter.uleste]).toEqual([3])
  })

  it('legger eldre meldinger foran uten å flytte endringstelleren', () => {
    const start = fraSide(side([melding(5), melding(6)], { flere_eldre: true }))
    const etter = medEldre(start, side([melding(3), melding(4)], { flere_eldre: false, siste_endring: 99 }), 5)
    expect(etter.meldinger.map((m) => m.nr)).toEqual([3, 4, 5, 6])
    expect(etter.flereEldre).toBe(false)
    expect(etter.sisteEndring).toBe(6)
  })

  it('tar ikke inn en eldre side som er lest før en sletting samtalen alt har fått med seg', () => {
    const start = { ...fraSide(side([melding(5), melding(6)], { flere_eldre: true })), henterEldre: true }
    // Melding 4 slettes (endring 7) mens siden med 3 og 4, lest ved endring 6, er underveis.
    const slettet = medEndringer(start, endring({ levende: [5, 6], siste_endring: 7 }), 5)
    const foreldet = side([melding(3), melding(4)], { flere_eldre: false, siste_endring: 6 })
    expect(tarEldre(slettet, foreldet, 5)).toBe(false)
    const etter = medEldre(slettet, foreldet, 5)
    expect(etter.meldinger.map((m) => m.nr)).toEqual([5, 6])
    // Det er fortsatt eldre å hente, og hentingen står ikke som pågående.
    expect(etter.flereEldre).toBe(true)
    expect(etter.henterEldre).toBe(false)
    // Senere endringer sier ikke lenger hva som lever, så den slettede hadde blitt stående.
    expect(medEndringer(etter, endring({ siste_endring: 7 }), 5).meldinger.map((m) => m.nr)).toEqual([5, 6])
    // Den samme siden lest på nytt har slettingen med seg.
    const fersk = medEldre(etter, side([melding(3)], { flere_eldre: false, siste_endring: 7 }), 5)
    expect(fersk.meldinger.map((m) => m.nr)).toEqual([3, 5, 6])
  })

  it('tar ikke inn en eldre side som er hentet for noe annet enn det som nå er eldst', () => {
    const start = fraSide(side([melding(5), melding(6)], { flere_eldre: true }))
    const sidenFor8 = side([melding(6), melding(7)], { flere_eldre: true, siste_endring: 9 })
    expect(medEldre(start, sidenFor8, 8)).toBe(start)
    expect(medEldre(start, side([melding(3)], { samtale: 's2', siste_endring: 9 }), 5)).toBe(start)
  })

  it('lar et endringssvar som ble bedt om før de eldre kom, bare gjelde det det ble bedt om', () => {
    const start = fraSide(side([melding(5), melding(6)], { flere_eldre: true }))
    const utvidet = medEldre(start, side([melding(3), melding(4)], { flere_eldre: false, siste_endring: 6 }), 5)
    // Svaret ble bedt om fra og med 5: melding 6 er slettet, og melding 4 er endret uten at svaret har den.
    const svar = endring({ levende: [5], siste_endring: 8 })
    expect(dekker(utvidet, 5)).toBe(false)
    const delvis = medEndringer(utvidet, svar, 5)
    expect(delvis.meldinger.map((m) => m.nr)).toEqual([3, 4, 5])
    // Telleren står, så neste henting ber om det samme med alt.
    expect(delvis.sisteEndring).toBe(6)
    const alt = medEndringer(delvis, endring({ meldinger: [melding(4, { endring: 8, tekst: 'Endret' })], levende: [3, 4, 5], siste_endring: 8 }), 3)
    expect(alt.meldinger.map((m) => m.tekst)).toEqual(['Syntetisk melding 3', 'Endret', 'Syntetisk melding 5'])
    expect(alt.sisteEndring).toBe(8)
    expect(dekker(start, null)).toBe(true)
    expect(dekker(start, 5)).toBe(true)
  })

  it('lar en endret melding eldre enn det som er hentet, vente til de eldre hentes', () => {
    const start = fraSide(side([melding(5), melding(6)], { flere_eldre: true }))
    const etter = medEndringer(start, endring({ meldinger: [melding(2, { endring: 8 })], siste_endring: 8 }))
    expect(etter.meldinger.map((m) => m.nr)).toEqual([5, 6])
  })

  it('gjør aldri ulest igjen det som er sett på denne enheten', () => {
    const start = fraSide(side([melding(1), melding(2), melding(3)], { uleste: [1, 2, 3], uleste_antall: 3 }))
    const sett = utenUleste(start, [2])
    expect([...sett.uleste]).toEqual([1, 3])
    expect(sett.ulesteAntall).toBe(2)
    // Et svar som var underveis da meldingen ble sett, sier fortsatt at den er ulest.
    const etter = medEndringer(sett, endring({ siste_endring: 3, uleste: [1, 2, 3], uleste_antall: 3 }))
    expect([...etter.uleste]).toEqual([1, 3])
    expect(etter.ulesteAntall).toBe(2)
    const lest = altLest(etter)
    expect(lest.ulesteAntall).toBe(0)
    expect(altLest(lest)).toBe(lest)
  })

  it('teller også uleste som er eldre enn det klienten kjenner', () => {
    const start = fraSide(side([melding(600)], { uleste: [600], uleste_antall: 520 }))
    expect(start.ulesteAntall).toBe(520)
    expect(utenUleste(start, [600]).ulesteAntall).toBe(519)
  })

  it('tar en slettet melding helt bort: raden, tallet og sitatene av den', () => {
    const svar = { id: 'm1', nr: 1, forfatter: KARI, tekst: 'Syntetisk melding 1', skrevet_kl: kl(1) }
    const start = fraSide(side([melding(1), melding(2, { svar_til: svar })], { uleste: [1, 2], uleste_antall: 2 }))
    const etter = utenMelding(start, 'm1')
    expect(etter.meldinger.map((m) => [m.nr, m.svar_til])).toEqual([[2, null]])
    expect(etter.ulesteAntall).toBe(1)
    expect(utenMelding(etter, 'finnes-ikke')).toBe(etter)
  })

  it('tar utgåtte meldinger bort uten å vente på serveren, også sitater av en original som ikke er hentet', () => {
    const levetid = NANOGRENSER.levetid_sekunder * 1000
    const gammeltSvar = { id: 'm0', nr: 0, forfatter: KARI, tekst: 'Eldre', skrevet_kl: kl(0) }
    const start = fraSide(side([melding(1), melding(2, { svar_til: gammeltSvar }), melding(3)], { uleste: [1, 3], uleste_antall: 2 }))
    expect(nesteUtlop(start, NANOGRENSER)).toBe(Date.parse(kl(0)) + levetid)
    // Originalen til sitatet er ute, meldingene står.
    const forst = utenUtgatte(start, Date.parse(kl(0)) + levetid, NANOGRENSER)
    expect(forst.meldinger.map((m) => [m.nr, m.svar_til?.id ?? null])).toEqual([
      [1, null],
      [2, null],
      [3, null],
    ])
    expect(nesteUtlop(forst, NANOGRENSER)).toBe(Date.parse(kl(1)) + levetid)
    const sa = utenUtgatte(forst, Date.parse(kl(1)) + levetid, NANOGRENSER)
    expect(sa.meldinger.map((m) => m.nr)).toEqual([2, 3])
    expect(sa.ulesteAntall).toBe(1)
    expect(utenUtgatte(sa, Date.parse(kl(1)) + levetid, NANOGRENSER)).toBe(sa)
    expect(nesteUtlop(null, NANOGRENSER)).toBeNull()
  })

  it('finner første utløp også når meldingene ikke står i den rekkefølgen de ble skrevet', () => {
    const start = fraSide(side([melding(1, { skrevet_kl: kl(5) }), melding(2, { skrevet_kl: kl(2) })]))
    expect(nesteUtlop(start, NANOGRENSER)).toBe(Date.parse(kl(2)) + NANOGRENSER.levetid_sekunder * 1000)
  })
})

describe('det visningen regner ut', () => {
  it('bruker korte navn i fagmiljøet og hele navn i hele Nanomol', () => {
    const meldinger = [melding(1), melding(2, { forfatter: OLA_H }), melding(3, { forfatter: OLA_N }), melding(4, { egen: true, forfatter: person('meg', 'Ada', 'Test') }), melding(5, { forfatter: null })]
    const lokalt = navnene(meldinger, 'lokal')
    expect(meldinger.map(lokalt)).toEqual(['Kari', 'Ola H', 'Ola N', 'Du', SLETTET_KONTO])
    const nasjonalt = navnene(meldinger, 'nasjonal')
    expect(meldinger.map(nasjonalt)).toEqual(['Kari Nordmann', 'Ola Hansen', 'Ola Nilsen', 'Du', SLETTET_KONTO])
  })

  it('gir sitatet fornavnet, «Du» for egne og et nøytralt navn for en slettet konto', () => {
    const svar = { id: 'm1', nr: 1, forfatter: KARI, tekst: 'x', skrevet_kl: kl(1) }
    expect(sitatnavn(svar, 'meg')).toBe('Kari')
    expect(sitatnavn(svar, 'kari')).toBe('Du')
    expect(sitatnavn({ ...svar, forfatter: null }, 'meg')).toBe(SLETTET_KONTO)
  })

  it('lar meldinger fra samme avsender henge sammen bare når fagmiljøet er det samme', () => {
    const a = melding(1, { skrevet_kl: kl(1), fagmiljo: 'A' })
    const naer = new Date(Date.parse(kl(1)) + 60_000).toISOString()
    expect(hengerSammen(a, melding(2, { skrevet_kl: naer, fagmiljo: 'A' }))).toBe(true)
    expect(hengerSammen(a, melding(2, { skrevet_kl: naer, fagmiljo: 'B' }))).toBe(false)
    expect(hengerSammen(a, melding(2, { skrevet_kl: naer, fagmiljo: 'A', forfatter: OLA_H }))).toBe(false)
    expect(hengerSammen(undefined, a)).toBe(false)
  })

  it('skriver hvem som har reagert, tallet i fanen og hvem meldingen går til', () => {
    expect(reaksjonsnavn({ min: true, hvem: ['Kari Nordmann', 'Ola Hansen'] })).toBe('Du, Kari Nordmann og Ola Hansen')
    expect(reaksjonsnavn({ min: false, hvem: ['Kari Nordmann'] })).toBe('Kari Nordmann')
    expect(fanetall(7)).toBe('7')
    expect(fanetall(140)).toBe('99+')
    expect(plassholder('lokal', 'OUS Klinisk farmakologi')).toBe('Skriv til OUS Klinisk farmakologi …')
    expect(plassholder('nasjonal', 'OUS Klinisk farmakologi')).toBe('Skriv til hele Nanomol …')
  })

  it('teller uleste over og under det som står i bildet', () => {
    const samtale = { uleste: new Set([4, 5, 9, 12]), ulesteAntall: 6 }
    expect(eldsteUleste(samtale)).toBe(4)
    expect(eldsteUleste({ uleste: new Set<number>() })).toBeNull()
    // To er eldre enn det klienten kjenner, og to står over meldingen øverst i bildet.
    expect(ulesteOver(samtale, 9)).toBe(4)
    expect(ulesteUnder(samtale, 9)).toBe(1)
    expect(ulesteUnder(samtale, null)).toBe(0)
  })

  it('gir en lenke til Nanomol navnet på stedet, og lar andre adresser stå som de er', () => {
    const kilder = { her: 'http://127.0.0.1:4173', register: null, katalog: null }
    expect(internlenke('https://nanomol.no/#/verktoy/bytte-antidepressiv', kilder)).toEqual({ til: '#/verktoy/bytte-antidepressiv', navn: 'Bytte antidepressiv', ikon: 'verktoy' })
    expect(internlenke('http://127.0.0.1:4173/#/verktoy/finnes-ikke', kilder)).toEqual({ til: '#/verktoy/finnes-ikke', navn: null, ikon: null })
    expect(internlenke('https://example.org/#/verktoy/bytte-antidepressiv', kilder)).toBeNull()
    expect(internlenke('https://nanomol.no/annet#/verktoy', kilder)).toBeNull()
    expect(internlenke('ikke en adresse', kilder)).toBeNull()
  })

  it('gir ikke navn til en fagside eller en fortolkning leseren ikke selv har i appen', () => {
    const kilder = { her: 'https://nanomol.no', register: null, katalog: null }
    expect(internlenke('https://nanomol.no/#/stoff/citalopram', kilder)?.navn ?? null).toBeNull()
  })
})
