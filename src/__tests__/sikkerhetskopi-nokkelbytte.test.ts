/**
 * Nøkkelbyttet for kopilageret (`src/drift/sikkerhetskopi/nokkelbytte.ts` og
 * `forsegling.ts`, `docs/drift-gjenoppretting.md`, «Nøkkelen til lageret»):
 * mot et falskt Backblaze og et falskt GitHub, ryddesteget i
 * `.github/workflows/lagernokkel.yml` mot det samme falske GitHub, og den
 * forseglede boksen mot en boks libsodium har laget.
 */
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { x25519 } from '@noble/curves/ed25519'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apne, forsegl } from '../drift/sikkerhetskopi/forsegling'
import { byttNokkel, bytterapport, type Bytteoppsett } from '../drift/sikkerhetskopi/nokkelbytte'
import { LAGER, NOKKELBYTTE, RETTIGHETER } from '../drift/sikkerhetskopi/drift'
import { lagernokkelFraMiljo, lagernokkelIderFraMiljo, nokkelpar } from '../drift/sikkerhetskopi/lager'

describe('den forseglede boksen (crypto_box_seal)', () => {
  // Laget med libsodium-wrappers 0.7.15: crypto_box_seal('ousfar-prøve', pk) med denne private nøkkelen.
  const privat = Buffer.from('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', 'hex')
  const fraLibsodium = 'PbShATb8/IrHRw9ZuthjPHiURB4qa7vtLuQvdTMpBhAbK9JPvtENcpfGH7D7EbLVmtpZzY4rc2VGZH7cvQ=='

  it('åpner en boks libsodium har forseglet, og en den selv har forseglet', () => {
    expect(new TextDecoder().decode(apne(Buffer.from(fraLibsodium, 'base64'), privat))).toBe('ousfar-prøve')
    const melding = randomBytes(40)
    const boks = forsegl(melding, x25519.getPublicKey(privat))
    expect(boks.length).toBe(32 + 16 + melding.length)
    expect(Buffer.from(apne(boks, privat))).toEqual(melding)
  })

  it('kan ikke åpnes med en annen nøkkel eller etter en endring', () => {
    const boks = forsegl(new TextEncoder().encode('hemmelig'), x25519.getPublicKey(privat))
    expect(() => apne(boks, x25519.utils.randomPrivateKey())).toThrow()
    boks[40] = boks[40]! ^ 1
    expect(() => apne(boks, privat)).toThrow()
  })
})

interface Nokkel {
  id: string
  hemmelig: string
  navn: string
  rettigheter: string[]
  bucketId: string | null
  /** En flerbøttenøkkel (laget med v4 av `b2_create_key`): bare v4 lister, godtar og sletter den. */
  flere?: string[]
}

describe('nøkkelparet i miljøet', () => {
  const h = NOKKELBYTTE.hemmeligheter
  it('leser paret, ellers de to gamle hemmelighetene, og stopper på et halvt par', () => {
    expect(lagernokkelFraMiljo({ [h.par]: nokkelpar('id1', 'n/ø+kkel') })).toEqual({ id: 'id1', nokkel: 'n/ø+kkel' })
    expect(lagernokkelFraMiljo({ [h.par]: nokkelpar('id1', 'a'), [h.gamle.id]: 'id2', [h.gamle.nokkel]: 'b' })).toEqual({ id: 'id1', nokkel: 'a' })
    expect(lagernokkelFraMiljo({ [h.gamle.id]: 'id2', [h.gamle.nokkel]: 'b' })).toEqual({ id: 'id2', nokkel: 'b' })
    expect(lagernokkelFraMiljo({})).toBeNull()
    for (const feil of ['utenkolon', ':nokkel', 'id:']) expect(() => lagernokkelFraMiljo({ [h.par]: feil })).toThrow(/keyID:nøkkel/)
    expect(() => lagernokkelFraMiljo({ [h.gamle.id]: 'id2' })).toThrow(/Bare den ene/)
  })

  it('finner ID-ene til de gamle nøklene fra det byttet faktisk får, uten selve nøklene', () => {
    expect(lagernokkelIderFraMiljo({ [h.par]: nokkelpar('id1', 'a:b') })).toEqual(['id1'])
    expect(lagernokkelIderFraMiljo({ [h.gamle.id]: 'id2' })).toEqual(['id2'])
    expect(lagernokkelIderFraMiljo({ [h.par]: nokkelpar('id1', 'a'), [h.gamle.id]: 'id2' })).toEqual(['id1', 'id2'])
    expect(lagernokkelIderFraMiljo({ [h.par]: nokkelpar('id2', 'a'), [h.gamle.id]: 'id2' })).toEqual(['id2'])
    expect(lagernokkelIderFraMiljo({ [h.par]: '', [h.gamle.id]: '' })).toEqual([])
    // Byttesteget får paret og den gamle ID-en, men aldri den gamle nøkkelen.
    const fil = readFileSync(fileURLToPath(new URL('../../.github/workflows/lagernokkel.yml', import.meta.url)), 'utf8')
    const steg = fil.slice(fil.indexOf('      - name: Byttet'), fil.indexOf('      - name: Kontrollen'))
    const env = [...steg.matchAll(/^ {10}(\w+): \$\{\{ secrets\.(\w+) \}\}$/gm)].map((m) => [m[1], m[2]])
    for (const [navn, kilde] of env) expect(navn).toBe(kilde)
    expect(env.map(([navn]) => navn).sort()).toEqual([...Object.values(NOKKELBYTTE.midlertidige), h.par, h.gamle.id].sort())
  })
})

describe('nøkkelbyttet', () => {
  const BOTTE = 'botte-kopi'
  const KONTO = 'konto1'
  const TOKEN = `github_pat_${randomBytes(12).toString('hex')}`
  const miljoPrivat = x25519.utils.randomPrivateKey()
  const h = NOKKELBYTTE.hemmeligheter
  let nokler: Nokkel[] = []
  let hemmeligheter: Map<string, string> = new Map()
  let tilbaketrukket: { autorisert: boolean; tokens: string[] }[] = []
  let opprettede: string[][] = []
  let ekstraForNye: string[] = []
  let avvisFørsteInnlogging = 0
  let githubGodtar = true
  /** Svaret på lagringen: `null` lagrer, et tall svarer med den statusen uten å lagre, `lagre-og-500` lagrer og svarer 500, `brudd` bryter forbindelsen. */
  let lagring: null | number | 'lagre-og-500' | 'brudd' = null
  /** `404`: tokenet ser ikke hemmelighetene, og GitHub svarer 404 på sletting og liste uten å slette. */
  let hemmelighetstilgang: 'ja' | '404' = 'ja'
  let offentlig: Uint8Array | null = null
  let slettFeiler = new Set<string>()
  /** Svarer 200 på slettingen, men nøkkelen står. */
  let slettesIkke = new Set<string>()
  /** `alltid`: `b2_list_keys` svarer 500; `etter-sletting`: bare etter at en nøkkel er slettet. */
  let listeFeiler: 'nei' | 'alltid' | 'etter-sletting' = 'nei'
  let slettetNoe = false
  let laas: 'på' | 'av' | 'uleselig' = 'på'
  /** Kallene til Backblaze som versjon og navn, for å se at hvert går til en dokumentert versjon. */
  let b2kall: string[] = []

  const alle = ['listKeys', 'writeKeys', 'deleteKeys', 'listBuckets', 'readBuckets', 'writeBuckets', 'bypassGovernance', 'listFiles', 'readFiles', 'writeFiles', 'deleteFiles']
  const hoved: Nokkel = { id: KONTO, hemmelig: 'hoved-hemmelig', navn: 'master', rettigheter: alle, bucketId: null }

  const kropp = (req: IncomingMessage) =>
    new Promise<Record<string, unknown>>((ok) => {
      let tekst = ''
      req.on('data', (d) => (tekst += d))
      req.on('end', () => ok(tekst ? JSON.parse(tekst) : {}))
    })

  // Som Backblazes dokumenterte API (apidocs, v3 og v4): formen på svarene, hvilke versjoner som godtar hvilke nøkler, og sidene i nøkkellisten.
  const server = createServer(async (req, res) => {
    const svar = (status: number, data?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(data === undefined ? '' : JSON.stringify(data))
    }
    const url = req.url ?? ''
    const basic = (): Nokkel | undefined => {
      const [id, hemmelig] = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':')
      return nokler.find((n) => n.id === id && n.hemmelig === hemmelig)
    }
    const innlogget = () => nokler.find((n) => req.headers.authorization === `T-${n.id}`)
    const botter = (n: Nokkel) => n.flere ?? (n.bucketId ? [n.bucketId] : null)
    const botteNavn = (id: string) => (id === BOTTE ? LAGER.bucket : `navn-${id}`)
    const innlogging = url.match(/^\/b2api\/(v3|v4)\/b2_authorize_account$/)
    if (innlogging) {
      const n = basic()
      b2kall.push(`${innlogging[1]} b2_authorize_account`)
      if (!n) return svar(401, { status: 401, code: 'unauthorized' })
      // En flerbøttenøkkel godtas bare av v4.
      if (innlogging[1] === 'v3' && n.flere) return svar(401, { status: 401, code: 'unauthorized' })
      if (n.id.startsWith('ny-') && avvisFørsteInnlogging-- > 0) return svar(401, { status: 401, code: 'unauthorized' })
      const felles = { absoluteMinimumPartSize: 5000000, apiUrl: adresse, downloadUrl: adresse, recommendedPartSize: 100000000, s3ApiUrl: LAGER.endepunkt }
      const storageApi =
        innlogging[1] === 'v3'
          ? { ...felles, bucketId: n.bucketId, bucketName: n.bucketId ? botteNavn(n.bucketId) : null, capabilities: n.rettigheter, namePrefix: null, infoType: 'storageApi' }
          : { ...felles, allowed: { buckets: botter(n)?.map((id) => ({ id, name: botteNavn(id) })) ?? null, capabilities: n.rettigheter, namePrefix: null }, infoType: 'storageApi' }
      return svar(200, { accountId: KONTO, apiInfo: { storageApi }, applicationKeyExpirationTimestamp: null, authorizationToken: `T-${n.id}` })
    }
    const v = url.match(/^\/b2api\/(v3|v4)\/(\w+)$/)
    if (v && req.method === 'POST') {
      const k = innlogget()
      if (!k) return svar(401, { status: 401, code: 'bad_auth_token' })
      const b = await kropp(req)
      const [, versjon, kall] = v
      b2kall.push(`${versjon} ${kall}`)
      const nekt = () => svar(401, { status: 401, code: 'unauthorized' })
      const ugyldig = () => svar(400, { status: 400, code: 'bad_request' })
      if (kall === 'b2_list_buckets') {
        if (!k.rettigheter.includes('listBuckets')) return nekt()
        const value = laas === 'uleselig' ? null : { defaultRetention: { mode: null, period: null }, isFileLockEnabled: laas === 'på' }
        return svar(200, {
          buckets: [{ accountId: KONTO, bucketId: BOTTE, bucketName: b.bucketName, bucketType: 'allPrivate', fileLockConfiguration: { isClientAuthorizedToRead: laas !== 'uleselig', value }, revision: 3 }],
        })
      }
      if (kall === 'b2_create_key') {
        if (!k.rettigheter.includes('writeKeys')) return nekt()
        // v4 tok bort `bucketId` til fordel for `bucketIds` og lager flerbøttenøkler.
        if (versjon === 'v3' ? 'bucketIds' in b : 'bucketId' in b) return ugyldig()
        const rett = b.capabilities as string[]
        opprettede.push(rett)
        const ny: Nokkel = {
          id: `ny-${opprettede.length}`,
          hemmelig: randomBytes(16).toString('base64'),
          navn: String(b.keyName),
          rettigheter: [...rett, ...ekstraForNye],
          bucketId: versjon === 'v3' ? ((b.bucketId as string | undefined) ?? null) : null,
          ...(versjon === 'v4' ? { flere: b.bucketIds as string[] } : {}),
        }
        nokler.push(ny)
        return svar(200, { accountId: KONTO, applicationKey: ny.hemmelig, applicationKeyId: ny.id, capabilities: ny.rettigheter, keyName: ny.navn, ...(versjon === 'v3' ? { bucketId: ny.bucketId } : { bucketIds: ny.flere }) })
      }
      if (kall === 'b2_delete_key') {
        if (!k.rettigheter.includes('deleteKeys')) return nekt()
        const n = nokler.find((x) => x.id === b.applicationKeyId)
        if (!n) return svar(400, { status: 400, code: 'bad_request' })
        // Hver nøkkeltype slettes med sin versjon.
        if ((versjon === 'v4') !== Boolean(n.flere) || slettFeiler.has(n.id)) return ugyldig()
        if (!slettesIkke.has(n.id)) nokler = nokler.filter((x) => x !== n)
        slettetNoe = true
        return svar(200, { accountId: KONTO, applicationKeyId: n.id, capabilities: n.rettigheter, keyName: n.navn })
      }
      if (kall === 'b2_list_keys') {
        if (!k.rettigheter.includes('listKeys')) return nekt()
        if (listeFeiler === 'alltid' || (listeFeiler === 'etter-sletting' && slettetNoe)) return svar(500, { status: 500, code: 'internal_error' })
        // v3 utelater flerbøttenøkler; neste side er en peker som ikke trenger å være en nøkkel-ID.
        const synlige = versjon === 'v4' ? nokler : nokler.filter((n) => !n.flere)
        const fra = b.startApplicationKeyId ? Number(String(b.startApplicationKeyId).replace('side-', '')) : 0
        const side = synlige.slice(fra, fra + 2)
        const info = (n: Nokkel) => ({
          accountId: KONTO,
          applicationKeyId: n.id,
          capabilities: n.rettigheter,
          expirationTimestamp: null,
          keyName: n.navn,
          namePrefix: null,
          options: ['s3'],
          ...(versjon === 'v4' ? { bucketIds: botter(n) } : { bucketId: n.bucketId }),
        })
        return svar(200, { keys: side.map(info), nextApplicationKeyId: fra + 2 < synlige.length ? `side-${fra + 2}` : null })
      }
      return svar(404)
    }
    if (url === '/credentials/revoke') {
      const b = await kropp(req)
      tilbaketrukket.push({ autorisert: Boolean(req.headers.authorization), tokens: b.credentials as string[] })
      return svar(202)
    }
    const sti = `/repos/peohol/ousfar/environments/${NOKKELBYTTE.miljo}/secrets`
    if (url.startsWith(sti)) {
      if (!githubGodtar || req.headers.authorization !== `Bearer ${TOKEN}`) return svar(401)
      const navn = url.slice(sti.length).replace(/^\//, '')
      if (navn === 'public-key') return svar(200, { key_id: 'k1', key: Buffer.from(offentlig ?? x25519.getPublicKey(miljoPrivat)).toString('base64') })
      if (navn.startsWith('?') && req.method === 'GET') {
        if (hemmelighetstilgang === '404') return svar(404)
        return svar(200, { total_count: hemmeligheter.size, secrets: [...hemmeligheter.keys()].map((name) => ({ name })) })
      }
      if (req.method === 'PUT') {
        const b = await kropp(req)
        if (lagring === 'brudd') return req.socket.destroy()
        if (typeof lagring === 'number') return svar(lagring)
        if (b.key_id !== 'k1') return svar(422)
        hemmeligheter.set(navn, new TextDecoder().decode(apne(Buffer.from(String(b.encrypted_value), 'base64'), miljoPrivat)))
        return svar(lagring === 'lagre-og-500' ? 500 : 201)
      }
      if (req.method === 'DELETE') return svar(hemmelighetstilgang === 'ja' && hemmeligheter.delete(navn) ? 204 : 404)
    }
    svar(404)
  })
  let adresse = ''
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise((ok) => server.close(ok)))

  const nettside: Nokkel = { id: 'nettside', hemmelig: 'x', navn: 'kopijobben', rettigheter: [...RETTIGHETER.kreves, 'bypassGovernance', 'writeBuckets'], bucketId: BOTTE }
  const forrige: Nokkel = { id: 'forrige', hemmelig: 'y', navn: `${NOKKELBYTTE.navnPrefiks}202611010000`, rettigheter: [...RETTIGHETER.ny], bucketId: BOTTE }
  const annenBotte: Nokkel = { id: 'annen', hemmelig: 'z', navn: `${NOKKELBYTTE.navnPrefiks}gammel`, rettigheter: ['readFiles'], bucketId: 'annen-botte' }
  const alleBotter: Nokkel = { id: 'alle', hemmelig: 'w', navn: 'noe annet', rettigheter: ['readFiles'], bucketId: null }
  const forHand = () => [nettside, forrige, annenBotte, alleBotter, hoved].map((n) => n.id).sort()

  beforeEach(() => {
    nokler = [hoved, nettside, forrige, annenBotte, alleBotter]
    hemmeligheter = new Map([
      [NOKKELBYTTE.midlertidige.id, KONTO],
      [NOKKELBYTTE.midlertidige.nokkel, hoved.hemmelig],
      [NOKKELBYTTE.midlertidige.github, TOKEN],
      [h.gamle.id, nettside.id],
      [h.gamle.nokkel, nettside.hemmelig],
    ])
    tilbaketrukket = []
    opprettede = []
    ekstraForNye = []
    avvisFørsteInnlogging = 0
    githubGodtar = true
    lagring = null
    hemmelighetstilgang = 'ja'
    offentlig = null
    slettFeiler = new Set()
    slettesIkke = new Set()
    listeFeiler = 'nei'
    slettetNoe = false
    laas = 'på'
    b2kall = []
  })

  const valg = (o: Partial<Bytteoppsett> = {}): Bytteoppsett => ({
    oppsett: { id: KONTO, nokkel: hoved.hemmelig },
    gamleIder: [nettside.id],
    github: { token: TOKEN, repo: 'peohol/ousfar' },
    b2Adresse: adresse,
    githubAdresse: adresse,
    naa: new Date('2026-11-28T10:00:00Z'),
    vent: async () => undefined,
    ...o,
  })
  const ider = () => nokler.map((n) => n.id).sort()
  const nye = () => nokler.filter((n) => n.id.startsWith('ny-'))

  it('lager en nøkkel med nøyaktig rettighetene jobben trenger, legger paret forseglet i én hemmelighet og sletter de gamle', async () => {
    avvisFørsteInnlogging = 1
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null, slettedeNokler: 2, oppsettsnokkel: 'hovednøkkel', funn: [] })
    expect(opprettede).toEqual([[...RETTIGHETER.ny]])
    const [ny] = nye()
    expect(ny).toMatchObject({ bucketId: BOTTE, navn: `${NOKKELBYTTE.navnPrefiks}202611281000` })
    expect(RETTIGHETER.forbudt.some((f) => ny!.rettigheter.includes(f))).toBe(false)
    // Paret, og de to gamle hemmelighetene er borte; de midlertidige rydder ryddesteget.
    expect(hemmeligheter.get(h.par)).toBe(nokkelpar(ny!.id, ny!.hemmelig))
    expect(lagernokkelFraMiljo(Object.fromEntries(hemmeligheter))).toEqual({ id: ny!.id, nokkel: ny!.hemmelig })
    expect([...hemmeligheter.keys()].sort()).toEqual([...Object.values(NOKKELBYTTE.midlertidige), h.par].sort())
    // Den gamle og den fra et tidligere bytte er slettet; nøkler for andre bøtter og hovednøkkelen er urørt.
    expect(ider()).toEqual([alleBotter.id, annenBotte.id, KONTO, ny!.id].sort())
    const rapport = bytterapport(r)
    expect(rapport).toMatch(/Byttet: /)
    expect(rapport).toMatch(/Lag en ny hovednøkkel i Backblaze nå/)
    for (const hemmelig of [ny!.hemmelig, hoved.hemmelig, TOKEN]) expect(rapport).not.toContain(hemmelig)
  })

  it('sletter en midlertidig nøkkel som ikke er hovednøkkelen', async () => {
    const midlertidig: Nokkel = { id: 'midlertidig', hemmelig: 'm', navn: 'bytte', rettigheter: alle, bucketId: null }
    nokler.push(midlertidig)
    const r = await byttNokkel(valg({ oppsett: { id: midlertidig.id, nokkel: midlertidig.hemmelig } }))
    expect(r).toMatchObject({ utfall: 'byttet', oppsettsnokkel: 'slettet' })
    expect(ider()).not.toContain(midlertidig.id)
  })

  it('sletter den nye nøkkelen igjen når den ikke består kontrollen', async () => {
    ekstraForNye = ['bypassGovernance']
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'uendret' })
    expect(r.stopp).toMatch(/aldri skal ha: bypassGovernance/)
    expect(ider()).toEqual(forHand())
    expect(hemmeligheter.has(h.par)).toBe(false)
    expect(bytterapport(r)).toMatch(/Uendret: kopijobben har fortsatt den gamle nøkkelen/)
  })

  it('sletter den nye nøkkelen og lar alt annet stå når GitHub avviser lagringen', async () => {
    lagring = 422
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'uendret', slettedeNokler: 0 })
    expect(r.stopp).toMatch(/ble ikke gjort/)
    expect(ider()).toEqual(forHand())
    expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)
    expect(hemmeligheter.has(h.par)).toBe(false)
  })

  it('sletter ingen nøkkel når det er uavklart om GitHub lagret paret', async () => {
    for (const svar of ['lagre-og-500', 'brudd', 503] as const) {
      nokler = [hoved, nettside, forrige, annenBotte, alleBotter]
      opprettede = []
      lagring = svar
      const r = await byttNokkel(valg())
      expect(r, String(svar)).toMatchObject({ utfall: 'uavklart', slettedeNokler: 0 })
      expect(r.stopp).toMatch(/svarte ikke sikkert/)
      // Både den nye og den gamle står, så den som er lagret, virker.
      expect(ider()).toEqual([...forHand(), 'ny-1'].sort())
      expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)
      expect(bytterapport(r)).toMatch(/Uavklart: /)
    }
  })

  it('lager ingen nøkkel når GitHub-tokenet ikke virker, den midlertidige nøkkelen ikke kan lage nøkler, eller en hemmelighet mangler', async () => {
    githubGodtar = false
    let r = await byttNokkel(valg())
    expect(r.stopp).toMatch(/godtok ikke tokenet/)
    githubGodtar = true
    const svak: Nokkel = { id: 'svak', hemmelig: 's', navn: 'svak', rettigheter: ['listBuckets'], bucketId: null }
    nokler.push(svak)
    r = await byttNokkel(valg({ oppsett: { id: svak.id, nokkel: svak.hemmelig } }))
    expect(r.stopp).toMatch(/mangler writeKeys, listKeys, deleteKeys/)
    r = await byttNokkel(valg({ oppsett: { id: KONTO } }))
    expect(r.stopp).toMatch(new RegExp(`Mangler ${NOKKELBYTTE.midlertidige.nokkel}`))
    expect(opprettede).toEqual([])
    // Uten tokenet slettes en midlertidig nøkkel som ikke er hovednøkkelen, likevel.
    const midlertidig: Nokkel = { id: 'midlertidig', hemmelig: 'm', navn: 'bytte', rettigheter: alle, bucketId: null }
    nokler.push(midlertidig)
    r = await byttNokkel(valg({ oppsett: { id: midlertidig.id, nokkel: midlertidig.hemmelig }, github: { repo: 'peohol/ousfar' } }))
    expect(r).toMatchObject({ utfall: 'uendret', oppsettsnokkel: 'slettet' })
    expect(ider()).not.toContain(midlertidig.id)
    expect(opprettede).toEqual([])
  })

  it('stopper på en midlertidig nøkkel Backblaze ikke godtar', async () => {
    const r = await byttNokkel(valg({ oppsett: { id: KONTO, nokkel: 'feil' } }))
    expect(r).toMatchObject({ utfall: 'uendret', oppsettsnokkel: 'ikke slettet' })
    expect(r.stopp).toMatch(/godtok ikke den midlertidige nøkkelen \(401\)/)
    expect(bytterapport(r)).toMatch(/Slett den der nå/)
  })

  it('bruker de dokumenterte API-versjonene: v4 for innlogging og lister, v3 for en vanlig nøkkel for én bøtte', async () => {
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null })
    expect(b2kall).not.toContain('v3 b2_authorize_account')
    expect(b2kall).toContain('v3 b2_create_key')
    expect(b2kall).toContain('v4 b2_list_buckets')
    expect(b2kall.filter((x) => x.endsWith('b2_delete_key'))).toEqual(['v3 b2_delete_key', 'v3 b2_delete_key'])
    // Den nye nøkkelen er en vanlig nøkkel, som også v3-innlogging godtar.
    expect(nye()[0]!.bucketId).toBe(BOTTE)
    expect(nye()[0]!.flere).toBeUndefined()
  })

  it('lager ingen nøkkel uten bekreftet Object Lock', async () => {
    for (const tilstand of ['av', 'uleselig'] as const) {
      laas = tilstand
      const r = await byttNokkel(valg())
      expect(r, tilstand).toMatchObject({ utfall: 'uendret' })
      expect(r.stopp).toMatch(/har ikke bekreftet Object Lock/)
    }
    expect(opprettede).toEqual([])
  })

  it('sletter en gammel nøkkel uten jobbens navn når ID-en kommer fra B2_KEY_ID alene', async () => {
    const r = await byttNokkel(valg({ gamleIder: lagernokkelIderFraMiljo({ [h.gamle.id]: nettside.id }) }))
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null, slettedeNokler: 2 })
    expect(ider()).not.toContain(nettside.id)
  })

  it('ser og sletter en flerbøttenøkkel som bare v4 viser, over flere sider, med v4', async () => {
    // Fire nøkler foran gir flere sider à to; den gamle står sist og vises ikke i v3.
    const fyll = Array.from({ length: 4 }, (_, i): Nokkel => ({ id: `fyll${i}`, hemmelig: 'f', navn: `annen${i}`, rettigheter: ['readFiles'], bucketId: 'annen-botte' }))
    const skjult: Nokkel = { ...nettside, id: 'skjult', bucketId: null, flere: [BOTTE] }
    nokler = [hoved, ...fyll, annenBotte, alleBotter, skjult]
    hemmeligheter.set(h.gamle.id, skjult.id)
    const r = await byttNokkel(valg({ gamleIder: [skjult.id] }))
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null, slettedeNokler: 1 })
    expect(ider()).not.toContain(skjult.id)
    expect(b2kall).toContain('v4 b2_delete_key')
    expect(hemmeligheter.has(h.gamle.id)).toBe(false)
  })

  it('blir rødt med det som må gjøres for hånd når den gamle nøkkelen gjelder mer enn kopibøtta, og beholder ID-en', async () => {
    const vid: Nokkel = { ...nettside, id: 'vid', bucketId: null, flere: [BOTTE, 'annen-botte'] }
    nokler.push(vid)
    const r = await byttNokkel(valg({ gamleIder: [vid.id] }))
    expect(r.utfall).toBe('byttet')
    expect(r.stopp).toMatch(/ryddingen er ikke fullført/)
    expect(r.stopp).toMatch(new RegExp(`slett nøkkelen «${vid.navn}», men ikke «${NOKKELBYTTE.navnPrefiks}202611281000»`))
    expect(ider()).toContain(vid.id)
    expect(hemmeligheter.has(h.gamle.id)).toBe(true)
  })

  /** En ny kjøring slik arbeidsflyten gjør den: ID-ene fra miljøet slik det står nå. */
  const nyKjoring = (o: Partial<Bytteoppsett> = {}) => {
    return byttNokkel(valg({ gamleIder: lagernokkelIderFraMiljo(Object.fromEntries(hemmeligheter)), naa: new Date('2026-11-29T10:00:00Z'), ...o }))
  }
  const ferdigRyddet = () => {
    expect(ider()).not.toContain(nettside.id)
    expect(ider().filter((id) => id.startsWith('ny-'))).toHaveLength(1)
    expect([...hemmeligheter.keys()].sort()).toEqual([...Object.values(NOKKELBYTTE.midlertidige), h.par].sort())
  }

  it('finner den opprinnelige nøkkelen igjen når byttet kjøres på nytt etter et uavklart bytte', async () => {
    lagring = 'lagre-og-500'
    let r = await byttNokkel(valg())
    expect(r.utfall).toBe('uavklart')
    // GitHub lagret paret; begge de gamle hemmelighetene står.
    expect(lagernokkelIderFraMiljo(Object.fromEntries(hemmeligheter))).toEqual(['ny-1', nettside.id])
    lagring = null
    r = await nyKjoring()
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null })
    ferdigRyddet()
  })

  it('beholder sporet etter en nøkkel som ikke kunne slettes, og rydder den ved neste kjøring', async () => {
    slettFeiler = new Set([nettside.id, forrige.id])
    let r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', slettedeNokler: 0 })
    expect(r.stopp).toMatch(new RegExp(`«${nettside.navn}» kunne ikke slettes`))
    expect(r.stopp).toMatch(new RegExp(`${h.gamle.id} og ${h.gamle.nokkel} står i miljøet`))
    expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)
    slettFeiler = new Set()
    r = await nyKjoring()
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null })
    ferdigRyddet()
    expect(ider()).not.toContain(forrige.id)
  })

  it('beholder sporet når nøklene ikke kan listes, og rydder ved neste kjøring', async () => {
    listeFeiler = 'alltid'
    let r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', slettedeNokler: 0 })
    expect(r.stopp).toMatch(/kunne ikke listes \(Backblaze svarte 500 på b2_list_keys\)/)
    expect(r.stopp).toMatch(new RegExp(`men ikke «${NOKKELBYTTE.navnPrefiks}202611281000»`))
    expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)
    expect(bytterapport(r)).toMatch(/Byttet: /)
    listeFeiler = 'nei'
    r = await nyKjoring()
    expect(r).toMatchObject({ utfall: 'byttet', stopp: null })
    ferdigRyddet()
  })

  it('regner en sletting som gjort først når en ny liste viser at nøkkelen er borte', async () => {
    listeFeiler = 'etter-sletting'
    let r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', slettedeNokler: 0 })
    expect(r.stopp).toMatch(/Slettingen av de gamle nøklene kunne ikke bekreftes/)
    expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)

    nokler = [hoved, nettside, forrige, annenBotte, alleBotter]
    listeFeiler = 'nei'
    slettesIkke = new Set([nettside.id])
    r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'byttet', slettedeNokler: 1 })
    expect(r.stopp).toMatch(new RegExp(`«${nettside.navn}» finnes fortsatt etter slettingen`))
    expect(hemmeligheter.get(h.gamle.id)).toBe(nettside.id)
  })

  it('blir rødt når slettingen av de gamle hemmelighetene ikke kan bekreftes', async () => {
    hemmelighetstilgang = '404'
    const r = await byttNokkel(valg())
    expect(r.utfall).toBe('byttet')
    expect(r.stopp).toMatch(new RegExp(`Slett ${h.gamle.id} og ${h.gamle.nokkel} i miljøet ${NOKKELBYTTE.miljo} i GitHub \\(sletting ikke bekreftet\\)`))
  })

  it('lager ingen nøkkel når GitHub gir en ugyldig nøkkel å forsegle til', async () => {
    offentlig = new Uint8Array(31).fill(9)
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'uendret' })
    expect(r.stopp).toMatch(/ikke en gyldig nøkkel å forsegle til/)
    expect(opprettede).toEqual([])
  })

  it('sletter den nye nøkkelen når forseglingen feiler før lagringen er sendt', async () => {
    offentlig = new Uint8Array(32)
    expect(() => forsegl(new Uint8Array(1), new Uint8Array(32))).toThrow()
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'uendret', slettedeNokler: 0 })
    expect(r.stopp).toMatch(/ble ikke gjort/)
    expect(opprettede).toHaveLength(1)
    expect(ider()).toEqual(forHand())
    expect(hemmeligheter.has(h.par)).toBe(false)
  })

  it('sletter den nye nøkkelen når den har en rettighet byttet ikke ba om', async () => {
    ekstraForNye = ['shareFiles']
    const r = await byttNokkel(valg())
    expect(r).toMatchObject({ utfall: 'uendret' })
    expect(r.stopp).toMatch(/\+shareFiles/)
    expect(ider()).toEqual(forHand())
    expect(hemmeligheter.has(h.par)).toBe(false)
  })

  describe('ryddesteget i arbeidsflyten', () => {
    const fil = readFileSync(fileURLToPath(new URL('../../.github/workflows/lagernokkel.yml', import.meta.url)), 'utf8')
    const steg = fil.slice(fil.indexOf('      - name: Ryddingen'))
    const verdi = (navn: string) => steg.match(new RegExp(`^ {10}${navn}: (.+)$`, 'm'))?.[1]
    const skript = steg
      .slice(steg.indexOf('        run: |\n') + '        run: |\n'.length)
      .split('\n')
      .filter((l) => l.startsWith('          ') || l === '')
      .map((l) => l.slice(10))
      .join('\n')

    it('kjører alltid, og rydder nøyaktig de midlertidige hemmelighetene i miljøet', () => {
      expect(steg).toMatch(/^ {8}if: always\(\)$/m)
      expect(verdi('MILJO')).toBe(NOKKELBYTTE.miljo)
      expect(verdi('MIDLERTIDIGE')?.split(' ')).toEqual(Object.values(NOKKELBYTTE.midlertidige))
      expect(steg).not.toMatch(/uses:|npm /)
    })

    const kjor = async (token?: string) => {
      const mappe = mkdtempSync(join(tmpdir(), 'ousfar-rydd-'))
      const sammendrag = join(mappe, 'sammendrag')
      try {
        const env = { PATH: process.env.PATH, GITHUB_API_URL: adresse, GITHUB_REPOSITORY: 'peohol/ousfar', GITHUB_STEP_SUMMARY: sammendrag, MILJO: verdi('MILJO'), MIDLERTIDIGE: verdi('MIDLERTIDIGE'), ...(token ? { KOPI_GITHUB_TOKEN: token } : {}) }
        const ut = await promisify(execFile)('bash', ['-e', '-c', skript], { env }).then(
          (r) => ({ kode: 0, logg: r.stdout }),
          (e: { code: number; stdout: string }) => ({ kode: e.code, logg: e.stdout }),
        )
        return { ...ut, sammendrag: readFileSync(sammendrag, 'utf8') }
      } finally {
        rmSync(mappe, { recursive: true, force: true })
      }
    }

    it('sletter de midlertidige hemmelighetene og trekker tokenet tilbake, uten å skrive det ut', async () => {
      const r = await kjor(TOKEN)
      expect(r.kode).toBe(0)
      expect([...hemmeligheter.keys()].sort()).toEqual(Object.values(h.gamle).sort())
      expect(tilbaketrukket).toEqual([{ autorisert: false, tokens: [TOKEN] }])
      expect(r.sammendrag).toMatch(/tatt imot forespørselen om å trekke tilbake tokenet/)
      expect(r.sammendrag).toMatch(/B2_OPPSETT_NOKKEL er slettet \(bekreftet/)
      expect(r.sammendrag).toMatch(/lager en ny hovednøkkel/)
      expect(r.logg + r.sammendrag).not.toContain(TOKEN)
    })

    it('blir rødt og sier hva som må slettes når tokenet mangler eller ikke virker', async () => {
      let r = await kjor()
      expect(r.kode).toBe(1)
      expect(r.sammendrag).toMatch(/KOPI_GITHUB_TOKEN manglet/)
      githubGodtar = false
      r = await kjor(TOKEN)
      expect(r.kode).toBe(1)
      expect(r.sammendrag).toMatch(/B2_OPPSETT_NOKKEL: slettingen kunne ikke bekreftes/)
      expect(hemmeligheter.has(NOKKELBYTTE.midlertidige.nokkel)).toBe(true)
    })

    it('regner ikke 404 uten tilgang som slettet', async () => {
      hemmelighetstilgang = '404'
      const r = await kjor(TOKEN)
      expect(r.kode).toBe(1)
      for (const navn of Object.values(NOKKELBYTTE.midlertidige)) expect(r.sammendrag).toMatch(new RegExp(`${navn}: slettingen kunne ikke bekreftes`))
      expect(r.sammendrag).not.toMatch(/er slettet/)
      expect(hemmeligheter.has(NOKKELBYTTE.midlertidige.nokkel)).toBe(true)
      expect(r.sammendrag).toMatch(/lager en ny hovednøkkel/)
    })
  })
})
