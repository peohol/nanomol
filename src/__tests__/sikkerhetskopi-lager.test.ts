/**
 * Kopilageret (`src/drift/sikkerhetskopi/s3.ts` og `lager.ts`,
 * `docs/drift-gjenoppretting.md`, «Kopiene i drift»): signeringen mot AWS'
 * egne eksempler, og låsen, versjonene, innholdslisten, ryddingen, forbruket
 * og kontrollen av nøkkelen mot et falskt lager med Object Lock.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GJENTAK, Kallgrense, klasse, S3, S3Feil, signerForesporsel, TOM_SHA256, ventetid } from '../drift/sikkerhetskopi/s3'
import {
  bekreftKopi,
  delnavn,
  dagensKopi,
  finnFiler,
  forbruk,
  forlengLas,
  hentKopi,
  kalltekst,
  kontrollerNokkel,
  arkivnavn,
  kopinavn,
  lasTil,
  leggInnKopi,
  lesLageret,
  oppryddingsplan,
  provLageret,
  rydd,
  sisteHele,
  signaturnavn,
  tilsyn,
  trafikkSnitt,
  velgVersjon,
} from '../drift/sikkerhetskopi/lager'
import { lagSigneringsnokler, signer, type Delfil } from '../drift/sikkerhetskopi/signatur'
import { summerAv } from '../drift/sikkerhetskopi/kopi'
import { KVOTER, LAGER, OPPBEVARING_DOGN, PREFIKS } from '../drift/sikkerhetskopi/drift'
import { gyldigVersjon } from '../drift/sikkerhetskopi/referanse'
import { perDogn } from '../drift/sikkerhetskopi/natt'
import { nyePerTabell } from '../drift/sikkerhetskopi/deler'
import { FalskS3 } from './hjelp/falskS3'
import { bech32 } from '../drift/sikkerhetskopi/nokler'

const DOGN = 24 * 3600 * 1000
/** Offentlige age-nøkler med riktig form; ingen trenger å åpne noe her. */
const mottaker = () => bech32('age', randomBytes(32))
const MOTTAKERE = [mottaker()]

describe('signeringen av forespørslene (SigV4)', () => {
  // Eksemplene i AWS' dokumentasjon av SigV4 for S3, med nøklene der.
  const o = { endepunkt: 'https://examplebucket.s3.amazonaws.com', region: 'us-east-1', nokkelId: 'AKIAIOSFODNN7EXAMPLE', nokkel: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }
  const t = new Date('2013-05-24T00:00:00Z')
  const sig = (s: { hoder: Record<string, string> }) => /Signature=(\w+)/.exec(s.hoder.authorization!)![1]

  it('gir de samme signaturene som AWS sine eksempler', () => {
    expect(sig(signerForesporsel(o, 'GET', '/test.txt', {}, { range: 'bytes=0-9' }, TOM_SHA256, t))).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
    const innhold = createHash('sha256').update('Welcome to Amazon S3.').digest('hex')
    expect(
      sig(signerForesporsel(o, 'PUT', '/test$file.text', {}, { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, innhold, t)),
    ).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
    expect(sig(signerForesporsel(o, 'GET', '/', { lifecycle: '' }, {}, TOM_SHA256, t))).toBe('fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543')
    expect(sig(signerForesporsel(o, 'GET', '/', { 'max-keys': '2', prefix: 'J' }, {}, TOM_SHA256, t))).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7')
  })
})

describe('lageret med lås og versjoner', () => {
  const lager = new FalskS3()
  let s3: S3
  const mappe = mkdtempSync(join(tmpdir(), 'ousfar-lagertest-'))
  const fil = async (navn: string, innhold: Buffer | string) => {
    const sti = join(mappe, navn)
    writeFileSync(sti, innhold)
    return { fil: sti, ...(await summerAv(sti)) }
  }

  beforeAll(async () => {
    await lager.start()
    s3 = new S3({ ...lager.oppsett(), naa: () => lager.naa })
  })
  afterAll(async () => {
    await lager.stopp()
    rmSync(mappe, { recursive: true, force: true })
  })
  beforeEach(() => {
    lager.kallgrense = false
    lager.forbigaende = { igjen: 0, status: 500, kode: 'InternalError', retryAfter: undefined }
    lager.versjoner.length = 0
    lager.naa = new Date('2026-12-01T02:15:00Z')
    lager.sidestorrelse = 1000
  })

  it('låser en ny fil, nekter å slette den og å forkorte låsen, og sletter den når låsen er ute', async () => {
    const til = lasTil(lager.naa)
    const v = await s3.leggInn('kopier/a', await fil('a', 'innhold'), til)
    expect(await s3.las('kopier/a', v)).toEqual({ modus: 'GOVERNANCE', til })
    expect(await s3.slett('kopier/a', v)).toBe('last')
    await expect(s3.forleng('kopier/a', v, lasTil(lager.naa, 1))).rejects.toThrow(/403/)
    await s3.forleng('kopier/a', v, lasTil(lager.naa, 9))
    expect((await s3.las('kopier/a', v))?.til).toBe(lasTil(lager.naa, 9))
    lager.naa = new Date(lager.naa.getTime() + 10 * DOGN)
    expect(await s3.slett('kopier/a', v)).toBe('slettet')
    expect(await s3.versjoner()).toEqual([])
  })

  it('avviser en opplasting der innholdet ikke er det som ble oppgitt', async () => {
    const f = await fil('b', 'riktig')
    await expect(s3.leggInn('kopier/b', { ...f, md5: createHash('md5').update('feil').digest('hex') }, lasTil(lager.naa))).rejects.toThrow(/BadDigest/)
    await expect(s3.leggInn('kopier/b', { ...f, sha256: 'a'.repeat(64) }, lasTil(lager.naa))).rejects.toThrow(/SHA256|Signature/)
  })

  it('leser hele lista over versjoner side for side', async () => {
    lager.sidestorrelse = 2
    for (let i = 0; i < 5; i++) await s3.leggInn(`deler/${i}`, await fil(`d${i}`, `x${i}`), lasTil(lager.naa))
    await s3.leggInn('deler/0', await fil('d0b', 'ny versjon'), lasTil(lager.naa))
    const v = await s3.versjoner()
    expect(v).toHaveLength(6)
    expect(v.filter((x) => x.navn === 'deler/0')).toHaveLength(2)
  })

  // En hel kopi i lageret, lagt inn på tiden den ble laget og signert av jobben.
  const jobben = lagSigneringsnokler()
  async function lagKopi(laget: string, biter: string[], { utenSig = false, nokkel = jobben.privat, mottakere = MOTTAKERE } = {}) {
    const klokka = lager.naa
    lager.naa = new Date(laget)
    const deler: Delfil[] = []
    for (const b of biter) {
      const f = await fil(`bit-${b}`, `bit ${b}`)
      const identitet = createHash('sha256').update(b).digest('hex')
      if (!lager.versjoner.some((v) => v.navn === delnavn(identitet))) await s3.leggInn(delnavn(identitet), f, lasTil(laget))
      deler.push({ identitet, sha256: f.sha256, md5: f.md5, bytes: f.bytes })
    }
    const navn = `ousfar-kopi-${laget.replace(/[:.]/g, '-')}.tar.age`
    const k = await fil(navn, `kopi ${laget}`)
    await s3.leggInn(kopinavn(navn), k, lasTil(laget))
    if (!utenSig) await s3.leggInn(signaturnavn(navn), await fil(`${navn}.sig`, JSON.stringify(signer(navn, k.sha256, laget, nokkel, { md5: k.md5, bytes: k.bytes, deler, mottakere }))), lasTil(laget))
    lager.naa = klokka
    return { navn, deler }
  }

  it('regner bare en kopi med ekte signatur og alle filene som hel, og velger versjonen signaturen beskriver', async () => {
    const a = await lagKopi('2026-11-30T02:15:00.000Z', ['1', '2'])
    await lagKopi('2026-11-29T02:15:00.000Z', ['1', '3'], { nokkel: lagSigneringsnokler().privat })
    await lagKopi('2026-11-28T02:15:00.000Z', ['4'], { utenSig: true })
    // Noen med skrivetilgang legger en ny versjon over en bit: den brukes ikke.
    await s3.leggInn(delnavn(a.deler[0]!.identitet), await fil('falsk', 'falsk bit'), lasTil(lager.naa))
    const innhold = await lesLageret(s3, jobben.offentlig)
    expect(innhold.kopier.map((k) => [k.signatur.fil, k.hel])).toEqual([[a.navn, true]])
    expect(innhold.ugyldige).toHaveLength(1)
    const bit = innhold.kopier[0]!.filer.find((v) => v.navn === delnavn(a.deler[0]!.identitet))!
    expect(bit.etag).toBe(a.deler[0]!.md5)
    expect(sisteHele(innhold).kjente.size).toBe(2)
    expect(velgVersjon(innhold.versjoner, delnavn(a.deler[0]!.identitet), 'f'.repeat(32), 1)).toBeUndefined()
    // En bit som mangler, gjør kopien ufullstendig.
    const s = innhold.kopier[0]!.signatur
    expect(finnFiler(innhold.versjoner.filter((v) => v.navn !== delnavn(a.deler[1]!.identitet)), s).mangler).toEqual([delnavn(a.deler[1]!.identitet)])
  })

  it('legger inn en ny kopi med de nye bitene, forlenger låsen på de gjenbrukte og bekrefter at den er hel', async () => {
    const forrige = await lagKopi('2026-11-30T02:15:00.000Z', ['1', '2'])
    const forHand = await lesLageret(s3, jobben.offentlig)
    const ut = mkdtempSync(join(mappe, 'ut-'))
    const nyIdentitet = createHash('sha256').update('3').digest('hex')
    writeFileSync(join(mappe, 'ny.age'), 'bit 3')
    const { mkdirSync, copyFileSync } = await import('node:fs')
    mkdirSync(join(ut, 'deler'))
    copyFileSync(join(mappe, 'ny.age'), join(ut, 'deler', `${nyIdentitet}.age`))
    const ny = { identitet: nyIdentitet, ...(await summerAv(join(mappe, 'ny.age'))) }
    const laget = lager.naa.toISOString()
    const navn = `ousfar-kopi-${laget.replace(/[:.]/g, '-')}.tar.age`
    const k = await fil(navn, 'ny kopi')
    const deler = [forrige.deler[0]!, ny]
    writeFileSync(`${k.fil}.sig`, JSON.stringify(signer(navn, k.sha256, laget, jobben.privat, { md5: k.md5, bytes: k.bytes, deler, mottakere: MOTTAKERE })))
    // En egen forbindelse teller kallene til å legge inn og kontrollere kopien.
    const talt = new S3({ ...lager.oppsett(), naa: () => lager.naa })
    await leggInnKopi(talt, { fil: k.fil, ut, laget, deler, nye: [nyIdentitet], sha256: k.sha256, md5: k.md5, bytes: k.bytes }, forHand, summerAv)
    const gjenbrukt = lager.versjoner.find((v) => v.navn === delnavn(forrige.deler[0]!.identitet))!
    expect(gjenbrukt.las?.til).toBe(lasTil(laget))
    // Den andre biten i forrige kopi gjenbrukes ikke og får ikke lengre lås.
    expect(lager.versjoner.find((v) => v.navn === delnavn(forrige.deler[1]!.identitet))!.las?.til).toBe(lasTil('2026-11-30T02:15:00.000Z'))
    // Låsen på den gjenbrukte biten ble satt uten å leses først.
    expect(talt.kall).toEqual({ A: 4, B: 0, C: 0 })
    const b = await bekreftKopi(talt, jobben.offentlig, k.fil, [nyIdentitet], lasTil(laget), summerAv)
    expect(b).toMatchObject({ hel: true, avvik: [], filer: 4, hentetTilbake: 2 })
    expect(b.innhold.kopier.map((x) => x.signatur.fil)).toEqual([navn, forrige.navn])
    // Kontrollen leser de to signaturene, låsen på hver av de fire filene én gang og henter tilbake de to nye.
    expect(talt.kall).toEqual({ A: 4, B: 8, C: 1 })

    // Hentet til en mappe for gjenoppretting: alle filene, kontrollert mot signaturen.
    const hent = mkdtempSync(join(mappe, 'hent-'))
    const h = await hentKopi(s3, jobben.offentlig, hent, summerAv)
    expect(h.laget).toBe(laget)
    expect((await summerAv(h.kopi)).sha256).toBe(k.sha256)
    expect((await summerAv(join(hent, 'deler', `${nyIdentitet}.age`))).sha256).toBe(ny.sha256)
  })

  it('setter låsen uten å lese den først, og leser den bare når lageret nekter å forkorte den', async () => {
    const til = lasTil(lager.naa)
    const kort = await s3.leggInn('deler/kort.age', await fil('kort', 'kort'), lasTil(lager.naa, 1))
    const lang = await s3.leggInn('deler/lang.age', await fil('lang', 'lang'), lasTil(lager.naa, 9))
    const talt = new S3({ ...lager.oppsett(), naa: () => lager.naa })
    const filer = await talt.versjoner(PREFIKS.deler)
    expect(await forlengLas(talt, filer, til)).toBe(1)
    expect(talt.kall).toEqual({ A: 2, B: 1, C: 1 })
    expect(lager.versjoner.find((v) => v.versjon === kort)!.las?.til).toBe(til)
    expect(lager.versjoner.find((v) => v.versjon === lang)!.las?.til).toBe(lasTil(lager.naa, 9))
    // En fil som er borte, stopper med lagerets svar på forlengelsen.
    await expect(forlengLas(talt, [{ ...filer[0]!, versjon: 'borte' }], til)).rejects.toThrow(/Forlengelsen av låsen.*NoSuchVersion/)
  })

  it('teller kallene etter Backblazes transaksjonsklasser, slik lageret ser dem', async () => {
    expect(klasse('GET', 'deler/a.age', { versionId: '1' })).toBe('B')
    expect(klasse('GET', 'deler/a.age', { retention: '', versionId: '1' })).toBe('B')
    expect(klasse('HEAD', 'deler/a.age', {})).toBe('B')
    expect(klasse('GET', '', { 'object-lock': '' })).toBe('B')
    expect(klasse('GET', '', { versions: '' })).toBe('C')
    for (const metode of ['PUT', 'DELETE', 'POST']) expect(klasse(metode, 'deler/a.age', {})).toBe('A')
    for (const k of Object.keys(lager.kall)) delete lager.kall[k]
    const talt = new S3({ ...lager.oppsett(), naa: () => lager.naa })
    await provLageret(talt, lager.naa)
    const ser = (fra: string[]) => fra.reduce((n, art) => n + (lager.kall[art] ?? 0), 0)
    expect(talt.kall).toEqual({
      A: ser(['PUT objekt', 'PUT retention', 'DELETE objekt']),
      B: ser(['GET objekt', 'GET retention', 'GET object-lock']),
      C: ser(['GET versions']),
    })
    expect(talt.kall.B).toBeGreaterThan(0)
  })

  it('prøver igjen etter en pause når lageret er midlertidig utilgjengelig, og gir opp etter fire forsøk', async () => {
    const pauser: number[] = []
    const talt = new S3({ ...lager.oppsett(), naa: () => lager.naa, vent: async (ms) => void pauser.push(ms) })
    const f = await fil('gjentak', 'innhold som må fram')
    // To 500 InternalError (som 17.12.2026), så går opplastingen gjennom: fila strømmes på nytt hver gang.
    lager.forbigaende = { igjen: 2, status: 500, kode: 'InternalError', retryAfter: undefined }
    const versjon = await talt.leggInn('gjentak', f, lasTil(lager.naa))
    expect(lager.versjoner.filter((v) => v.navn === 'gjentak').map((v) => v.versjon)).toEqual([versjon])
    expect(talt.kall.A).toBe(3)
    expect(pauser).toEqual([GJENTAK.forsteVentMs, GJENTAK.forsteVentMs * 2])
    // Retry-After følges.
    pauser.length = 0
    lager.forbigaende = { igjen: 1, status: 503, kode: 'ServiceUnavailable', retryAfter: '7' }
    expect(await talt.versjoner()).toHaveLength(1)
    expect(pauser).toEqual([7000])
    // Fire feil på rad: feilen fra lageret, ikke flere forsøk.
    pauser.length = 0
    lager.forbigaende = { igjen: 5, status: 503, kode: 'ServiceUnavailable', retryAfter: undefined }
    const feil = await talt.versjoner().catch((e: unknown) => e)
    expect(feil).toBeInstanceOf(S3Feil)
    expect((feil as S3Feil).status).toBe(503)
    expect(pauser).toHaveLength(GJENTAK.forsok - 1)
    // En vanlig feil prøves ikke igjen.
    lager.forbigaende = { igjen: 0, status: 500, kode: 'InternalError', retryAfter: undefined }
    pauser.length = 0
    await expect(talt.hent('finnes-ikke', 'x', join(mappe, 'ut'))).rejects.toBeInstanceOf(S3Feil)
    expect(pauser).toEqual([])
  })

  it('prøver igjen når lageret ikke svarer, og stopper med en offentlig tekst', async () => {
    const pauser: number[] = []
    const borte = new S3({ ...lager.oppsett(), endepunkt: 'http://127.0.0.1:1', naa: () => lager.naa, vent: async (ms) => void pauser.push(ms) })
    await expect(borte.versjoner()).rejects.toThrow(/Kopilageret svarer ikke \(GET\)/)
    expect(pauser).toHaveLength(GJENTAK.forsok - 1)
    expect(borte.kall.C).toBe(GJENTAK.forsok)
  })

  it('venter som lageret ber om, ellers dobbelt så lenge hver gang, og aldri for lenge', () => {
    expect([1, 2, 3].map((n) => ventetid(n, null))).toEqual([2000, 4000, 8000])
    expect(ventetid(1, '5')).toBe(5000)
    expect(ventetid(1, 'Wed, 21 Oct 2026 07:28:00 GMT')).toBe(2000)
    expect(ventetid(10, null)).toBe(GJENTAK.lengstVentMs)
    expect(ventetid(1, '3600')).toBe(GJENTAK.lengstVentMs)
  })

  it('regner en signatur lagret to ganger (etter et nytt forsøk) som én kopi', async () => {
    const a = await lagKopi('2026-11-29T02:15:00.000Z', ['1', '2', '3'])
    const b = await lagKopi('2026-11-30T02:15:00.000Z', ['1', '2', '4'])
    const sig = lager.versjoner.find((v) => v.navn === signaturnavn(b.navn))!
    lager.naa = new Date('2026-11-30T02:15:05.000Z')
    await s3.leggInn(signaturnavn(b.navn), await fil('dobbel.sig', sig.data), lasTil(lager.naa))
    const innhold = await lesLageret(s3, jobben.offentlig)
    expect(innhold.kopier.map((k) => k.signatur.fil)).toEqual([b.navn, a.navn])
    expect(innhold.kopier[0]!.sigVersjon.versjon).toBe(sig.versjon)
    expect(innhold.ugyldige).toEqual([])
  })

  it('stopper når lageret avviser lesingen, i stedet for å tro at kopiene er borte', async () => {
    await lagKopi('2026-11-30T02:15:00.000Z', ['1'])
    expect((await lesLageret(s3, jobben.offentlig)).kopier).toHaveLength(1)
    lager.kallgrense = true
    const feil = await lesLageret(s3, jobben.offentlig).catch((e: unknown) => e)
    // Listen er en lesing også; uten den leses ingenting.
    expect(feil).toBeInstanceOf(Kallgrense)
    expect(String(feil)).toMatch(/døgnets grense for kall.*kl\. 00 UTC/)
    // Bare signaturene avvises (lista går gjennom): lesingen stopper likevel.
    lager.kallgrense = false
    const versjoner = await s3.versjoner()
    lager.kallgrense = true
    const bareSignaturene = Object.assign(Object.create(S3.prototype), s3, { versjoner: async () => versjoner }) as S3
    await expect(lesLageret(bareSignaturene, jobben.offentlig)).rejects.toBeInstanceOf(Kallgrense)
  })

  it('finner døgnets kopi, så bare det første planlagte tidspunktet tar en', async () => {
    await lagKopi('2026-11-30T02:15:00.000Z', ['1'])
    const innhold = await lesLageret(s3, jobben.offentlig)
    expect(dagensKopi(innhold, new Date('2026-11-30T23:59:00Z'))?.signatur.laget).toBe('2026-11-30T02:15:00.000Z')
    expect(dagensKopi(innhold, new Date('2026-12-01T00:01:00Z'))).toBeUndefined()
    // En kopi som ikke er hel, teller ikke.
    expect(dagensKopi({ ...innhold, kopier: innhold.kopier.map((k) => ({ ...k, hel: false })) }, new Date('2026-11-30T12:00:00Z'))).toBeUndefined()
  })

  it('stopper før signaturen legges inn når en gjenbrukt bit er borte', async () => {
    const forrige = await lagKopi('2026-11-30T02:15:00.000Z', ['1'])
    const forHand = await lesLageret(s3, jobben.offentlig)
    const borte = delnavn(forrige.deler[0]!.identitet)
    lager.versjoner.splice(lager.versjoner.findIndex((v) => v.navn === borte), 1)
    const k = await fil('ny.tar.age', 'ny')
    writeFileSync(`${k.fil}.sig`, '{}')
    const opplasting = { ...k, ut: mappe, laget: lager.naa.toISOString(), deler: forrige.deler, nye: [] }
    // Borte etter at lageret ble lest: låsen kan ikke forlenges.
    await expect(leggInnKopi(s3, opplasting, forHand, summerAv)).rejects.toThrow(/NoSuchVersion/)
    // Borte alt da lageret ble lest.
    await expect(leggInnKopi(s3, opplasting, { ...forHand, versjoner: forHand.versjoner.filter((v) => v.navn !== borte) }, summerAv)).rejects.toThrow(/Ingen signatur/)
    expect(lager.versjoner.some((v) => v.navn === signaturnavn('ny.tar.age'))).toBe(false)
  })

  it('rydder bare det som er utløpt og ikke brukes, og aldri uten en ny, hel kopi', async () => {
    const gammel = await lagKopi('2026-11-20T02:15:00.000Z', ['1', '2'])
    lager.naa = new Date('2026-11-21T00:00:00Z')
    await s3.leggInn('annet/fil', await fil('annet', 'x'), lasTil(lager.naa, 0))
    await s3.leggInn('deler/foreldreløs', await fil('f', 'x'), lasTil(lager.naa, 0))
    await s3.leggInn(arkivnavn('pakke.tar.age'), await fil('p', 'x'), lasTil(lager.naa, 0))
    lager.naa = new Date('2026-12-01T03:00:00Z')

    // Bare den gamle: ingen kopi fra det siste døgnet, så ingenting ryddes.
    let plan = oppryddingsplan(await lesLageret(s3, jobben.offentlig), lager.naa)
    expect(plan.slett).toEqual([])
    expect(plan.stopp).toMatch(/Ingen hel kopi/)

    const ny = await lagKopi('2026-12-01T02:15:00.000Z', ['1', '3'])
    plan = oppryddingsplan(await lesLageret(s3, jobben.offentlig), lager.naa)
    const navn = plan.slett.map((v) => v.navn).sort()
    // Den gamle kopien, signaturen, biten bare den brukte og den foreldreløse.
    expect(navn).toEqual([kopinavn(gammel.navn), signaturnavn(gammel.navn), delnavn(gammel.deler[1]!.identitet), 'deler/foreldreløs'].sort())
    // Biten den nye kopien gjenbruker, og alt utenfor kopienes mapper, står. Kurateringsarkivet er like gammelt som det som ryddes.
    expect(navn).not.toContain(delnavn(ny.deler[0]!.identitet))
    expect(plan.ukjente.map((v) => v.navn)).toEqual(['annet/fil'])
    const r = await rydd(s3, plan)
    expect(r).toMatchObject({ slettet: 4, last: 0 })
    expect(lager.versjoner.map((v) => v.navn)).toContain(arkivnavn('pakke.tar.age'))
    expect((await lesLageret(s3, jobben.offentlig)).kopier.map((k) => k.signatur.fil)).toEqual([ny.navn])
  })

  it('beholder den nyeste hele kopien selv om den er eldre enn oppbevaringstiden, og alt som er nytt', async () => {
    await lagKopi('2026-11-20T02:15:00.000Z', ['1'])
    lager.naa = new Date('2026-11-30T12:00:00Z')
    await s3.leggInn('deler/under-arbeid', await fil('u', 'x'), lasTil(lager.naa, 0))
    lager.naa = new Date('2026-12-01T03:00:00Z')
    const ny = await lagKopi('2026-12-01T02:15:00.000Z', ['2'])
    const innhold = await lesLageret(s3, jobben.offentlig)
    const plan = oppryddingsplan(innhold, lager.naa)
    expect(plan.slett.map((v) => v.navn)).not.toContain('deler/under-arbeid')
    expect(plan.slett.map((v) => v.navn)).not.toContain(kopinavn(ny.navn))
    // Uten den nye ville den gamle vært den nyeste og blitt stående, men den er for gammel til å la noe ryddes.
    expect(oppryddingsplan({ ...innhold, kopier: innhold.kopier.slice(1) }, lager.naa).stopp).toBeDefined()
    // Er den eldre kopien den nyeste hele, står filene dens: her er den nye ufullstendig.
    const utenNy = { ...innhold, kopier: [{ ...innhold.kopier[0]!, hel: false }, ...innhold.kopier.slice(1)] }
    const nyesteHele = utenNy.kopier[1]!
    lager.naa = new Date('2026-11-20T12:00:00Z')
    const p = oppryddingsplan(utenNy, lager.naa)
    for (const v of nyesteHele.filer) expect(p.slett).not.toContainEqual(v)
  })

  it('sier fra når den nyeste hele kopien er for gammel, ingen finnes, eller den er kryptert til andre nøkler', async () => {
    expect(tilsyn(await lesLageret(s3, jobben.offentlig), lager.naa).ok).toBe(false)
    await lagKopi('2026-11-30T02:15:00.000Z', ['1'])
    const innhold = await lesLageret(s3, jobben.offentlig)
    expect(tilsyn(innhold, new Date('2026-12-01T03:00:00Z')).ok).toBe(true)
    expect(tilsyn(innhold, new Date('2026-12-01T03:00:00Z'), [...MOTTAKERE].reverse()).ok).toBe(true)
    expect(tilsyn(innhold, new Date('2026-12-01T05:00:00Z'))).toMatchObject({ ok: false, melding: expect.stringMatching(/27 timer/) })
    // KOPI_MOTTAKERE er byttet, eller en nøkkel er lagt til: den nyeste kopien kan ikke åpnes med alle.
    for (const nye of [[mottaker()], [...MOTTAKERE, mottaker()]]) {
      expect(tilsyn(innhold, new Date('2026-12-01T03:00:00Z'), nye)).toMatchObject({ ok: false, melding: expect.stringMatching(/andre nøkler/) })
    }
  })

  it('rydder ingenting mens en kopi signert med en annen nøkkel er innenfor oppbevaringstiden', async () => {
    // Signeringsnøkkelen er byttet: den gamle kopien kan ikke kontrolleres, men skal stå i 7 døgn.
    const gammel = await lagKopi('2026-11-28T02:15:00.000Z', ['1', '2'], { nokkel: lagSigneringsnokler().privat })
    await lagKopi('2026-12-01T02:15:00.000Z', ['3'])
    lager.naa = new Date('2026-12-01T03:00:00Z')
    const plan = oppryddingsplan(await lesLageret(s3, jobben.offentlig), lager.naa)
    expect(plan).toMatchObject({ slett: [], stopp: expect.stringMatching(/kan ikke kontrolleres/) })
    // Når den er eldre enn oppbevaringstiden, ryddes den som før.
    lager.naa = new Date('2026-12-05T03:00:00Z')
    await lagKopi('2026-12-05T02:15:00.000Z', ['3'])
    const senere = oppryddingsplan(await lesLageret(s3, jobben.offentlig), lager.naa)
    expect(senere.stopp).toBeUndefined()
    expect(senere.slett.map((v) => v.navn)).toEqual(expect.arrayContaining([kopinavn(gammel.navn), signaturnavn(gammel.navn), ...gammel.deler.map((d) => delnavn(d.identitet))]))
  })

  it('prøver lageret med en syntetisk, låst fil som ikke kan slettes', async () => {
    expect(await provLageret(s3, lager.naa)).toEqual([])
    const prove = lager.versjoner.filter((v) => v.navn.startsWith('prove/'))
    expect(prove).toHaveLength(1)
    expect(prove[0]!.las?.modus).toBe('GOVERNANCE')
  })

  it('varsler før gratiskvotene nås', () => {
    expect(forbruk([], 10 * 1000 ** 2).varsler).toEqual([])
    const stor = forbruk([{ navn: 'x', versjon: '1', siste: true, endret: '', etag: '', bytes: KVOTER.lagerBytes * 0.8, slettemerke: false }], 0)
    expect(stor.varsler).toEqual([expect.stringMatching(/Kopilageret bruker 8\.00 GB/)])
    expect(forbruk([], 60 * 1000 ** 2).varsler).toEqual([expect.stringMatching(/1\.80 GB i måneden/)])
    // Lesekallene: én kjøring får bruke en del av døgnets gratiskall, ikke mer.
    const grense = (k: 'B' | 'C') => Math.ceil(KVOTER.kallDag[k] * KVOTER.kallVarsel)
    expect(forbruk([], 0, { A: 100_000, B: grense('B') - 1, C: grense('C') - 1 }).varsler).toEqual([])
    expect(forbruk([], 0, { A: 0, B: grense('B'), C: 0 }).varsler).toEqual([expect.stringMatching(new RegExp(`${grense('B')} kall i klasse B .*${KVOTER.kallDag.B} uten kostnad per døgn`))])
    expect(forbruk([], 0, { A: 0, B: 0, C: grense('C') }).varsler).toEqual([expect.stringMatching(/i klasse C/)])
    // Ikke etter en kjøring der alle bitene var nye; tallene står likevel.
    expect(forbruk([], 0, { A: 0, B: grense('B'), C: grense('C') }, false)).toMatchObject({ varsler: [], kall: { B: grense('B'), C: grense('C') } })
    expect(kalltekst({ A: 3, B: 2, C: 1 })).toBe(`Kall mot kopilageret: 2 i klasse B (av ${KVOTER.kallDag.B} per døgn uten kostnad), 1 i klasse C (av ${KVOTER.kallDag.C} per døgn uten kostnad); 3 i klasse A (uten kostnad).`)
  })

  it('godtar versjonene produksjonen oppgir, også med et tillegg i bildenavnet', () => {
    for (const v of ['v2.199.0', '1.100.0', '17.6.1.166', 'v1.100.1-version.1', 'v1.2.3-rc.2', 'v1.112.1-node-26.15.1']) expect(gyldigVersjon(v), v).toBe(true)
    for (const v of ['', 'latest', 'v1', 'v1.2.3-', 'v1.2.3 ; rm', 'v1.2.3-a..b', '../v1.2.3', 'v1.2.3--x', 'v1.2.3-x.-y']) expect(gyldigVersjon(v), v).toBe(false)
  })

  it('regner trafikken til ett døgn også når en natt uteble', () => {
    expect(perDogn(100, '2026-12-09T02:15:00Z', '2026-12-10T02:15:00Z')).toBe(100)
    expect(perDogn(100, '2026-12-08T02:15:00Z', '2026-12-10T02:15:00Z')).toBe(50)
    // En ekstra kopi samme dag ganges ikke opp.
    expect(perDogn(100, '2026-12-10T01:15:00Z', '2026-12-10T02:15:00Z')).toBe(100)
  })

  it('regner trafikken i snitt over de siste døgnene, uten nettene der alt ble hentet eller mottakerne byttet', () => {
    const del = (identitet: string, bytes = 10): Delfil => ({ identitet, sha256: 'a', md5: 'b', bytes })
    const kopi = (laget: string, deler: Delfil[], { bytes = 5, mottakere = MOTTAKERE, hel = true } = {}) => ({
      hel,
      signatur: { versjon: 2 as const, fil: laget, sha256: 'x', laget, bytes, deler, mottakere: [...mottakere].sort(), signatur: '', avsender: '' },
    })
    const fire = ['a', 'b', 'c', 'd'].map((x) => del(x))
    expect(trafikkSnitt([])).toBeUndefined()
    // Bare én kopi: ingenting å regne fra.
    expect(trafikkSnitt([kopi('2026-12-10T02:00:00Z', fire)])).toBeUndefined()
    // To vanlige netter: 5 + 10 og 5 + 20 byte over to døgn.
    const vanlige = [
      kopi('2026-12-10T02:00:00Z', fire),
      kopi('2026-12-11T02:00:00Z', [...fire.slice(0, 3), del('e')]),
      kopi('2026-12-12T02:00:00Z', [...fire.slice(0, 2), del('e'), del('f'), del('g')]),
    ]
    expect(trafikkSnitt(vanlige)).toBe(20)
    // En stor natt (en ny legemiddelutgave) trekker snittet opp, men ganges ikke opp til en måned alene.
    expect(trafikkSnitt([...vanlige, kopi('2026-12-13T02:00:00Z', [del('a'), del('e'), del('f'), del('g'), del('h', 60)])])).toBe(35)
    // En ekstra kopi samme døgn regnes med, men tiden er minst ett døgn.
    expect(trafikkSnitt([vanlige[0]!, kopi('2026-12-10T03:00:00Z', [...fire.slice(0, 3), del('e')])])).toBe(15)
    // Eldre enn vinduet, ikke hele, alt nytt eller nye mottakere: regnes ikke.
    const gammel = kopi('2026-12-01T02:00:00Z', [del('z')])
    const alt = kopi('2026-12-13T02:00:00Z', [del('p'), del('q'), del('r'), del('s')])
    expect(trafikkSnitt([gammel, ...vanlige])).toBe(20)
    // Vinduet: et vanlig par der den nyeste kopien er eldre enn sju døgn før den siste, regnes ikke
    // (uten vinduet ville de 1000 byte gitt 1060 byte over elleve døgn); et par som krysser grensen,
    // regnes med hele tiden det dekker: 15 + 15 + 25 byte over ti døgn.
    const forVinduet = [kopi('2026-12-01T02:00:00Z', fire), kopi('2026-12-02T02:00:00Z', [...fire.slice(0, 3), del('x', 1000)])]
    expect(trafikkSnitt(forVinduet)).toBe(1005)
    expect(trafikkSnitt([...forVinduet, ...vanlige])).toBe(5.5)
    expect(trafikkSnitt([...vanlige, { ...alt, hel: false }])).toBe(20)
    expect(trafikkSnitt([...vanlige, alt])).toBe(20)
    expect(trafikkSnitt([...vanlige, kopi('2026-12-13T02:00:00Z', vanlige[2]!.signatur.deler, { mottakere: [mottaker()] })])).toBe(20)
    expect(forbruk([], 20).varsler).toEqual([])
    expect(forbruk([], KVOTER.trafikkBytesManed).varsler).toEqual([expect.stringMatching(new RegExp(`snittet de siste ${KVOTER.trafikkDogn} døgnene`))])
  })

  it('oppsummerer de nye bitene per tabell, flest byte først', () => {
    const bit = (tabell: string, mb = 1) => ({ tabell, bytes: mb * 1000 ** 2 })
    // Flest byte først: det er de som koster trafikk.
    expect(nyePerTabell([bit('a.x'), bit('b.y', 3), bit('a.x'), bit('c.z', 0.5), bit('b.y'), bit('a.x')])).toBe('b.y 2 (4.0 MB), a.x 3 (3.0 MB), c.z 1 (0.5 MB)')
    expect(nyePerTabell([bit('a.x'), bit('b.y'), bit('c.z'), bit('c.z')], 1)).toBe('c.z 2 (2.0 MB), 2 andre 2 (2.0 MB)')
  })

  it('har oppbevaringstiden som i planen', () => {
    expect(OPPBEVARING_DOGN).toBe(7)
    expect(lasTil('2026-12-01T00:00:00.000Z')).toBe('2026-12-08T00:00:00.000Z')
  })
})

describe('kontrollen av Backblaze-nøkkelen', () => {
  let svar: unknown = {}
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(svar))
  })
  let adresse = ''
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  })
  afterAll(() => new Promise((ok) => server.close(ok)))

  const riktig = ['deleteFiles', 'listFiles', 'readBucketRetentions', 'readFileRetentions', 'readFiles', 'writeFileRetentions', 'writeFiles']
  const med = (allowed: Record<string, unknown>, s3ApiUrl: string = LAGER.endepunkt) => ({ apiInfo: { storageApi: { s3ApiUrl, allowed } } })

  it('godtar en nøkkel som bare gjelder kopibøtta, med rettighetene jobben trenger', async () => {
    svar = med({ buckets: [{ id: 'b', name: LAGER.bucket }], capabilities: [...riktig, 'shareFiles'], namePrefix: null })
    expect(await kontrollerNokkel('id', randomBytes(8).toString('hex'), adresse)).toMatchObject({ bucket: LAGER.bucket, ekstra: ['shareFiles'] })
  })

  it('stopper ved en hovednøkkel, en annen bøtte, en annen adresse, manglende eller farlige rettigheter', async () => {
    const proving = [
      [med({ buckets: null, capabilities: riktig }), /bare én bøtte/],
      [med({ buckets: [{ id: 'b', name: 'annen' }], capabilities: riktig }), /gjetter ikke/],
      [med({ buckets: [{ id: 'b', name: LAGER.bucket }], capabilities: riktig }, 'https://s3.us-west-004.backblazeb2.com'), /ligger på/],
      [med({ buckets: [{ id: 'b', name: LAGER.bucket }], capabilities: riktig.filter((r) => r !== 'writeFileRetentions') }), /mangler rettighetene writeFileRetentions/],
      [med({ buckets: [{ id: 'b', name: LAGER.bucket }], capabilities: [...riktig, 'bypassGovernance'] }), /aldri skal ha: bypassGovernance/],
      [med({ buckets: [{ id: 'b', name: LAGER.bucket }], capabilities: riktig, namePrefix: 'x/' }), /filprefiks/],
    ] as const
    for (const [s, feil] of proving) {
      svar = s
      await expect(kontrollerNokkel('id', 'n', adresse)).rejects.toThrow(feil)
    }
  })
})
