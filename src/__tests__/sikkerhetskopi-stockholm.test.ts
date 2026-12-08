/**
 * Kopien av produksjonen lages på en midlertidig maskin hos Vercel i
 * Stockholm (`src/drift/sikkerhetskopi/stockholm.ts`), aldri på GitHubs
 * maskiner: endepunktet slipper bare inn nattjobben på `main` i miljøet
 * `backup`, gir hver kjøring bare sin egen maskin, sender hemmelighetene i en
 * fil og ikke i miljøet, og GitHub-jobben leser bare loggen.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { KJOREMILJO } from '../drift/sikkerhetskopi/drift'
import { KOMMANDOLINJE, MASKINMILJO, behandleKopijobb, kodemappe, kopikjoring, loggdel, tolkUtgang, type Maskin, type Maskiner } from '../drift/sikkerhetskopi/stockholm'
import { kjorIStockholm, lastHemmeligheter, lesHemmeligheter } from '../drift/sikkerhetskopi/stockholmJobb'
import { GITHUB_OIDC } from '../server/tilgang'

const SHA = 'a'.repeat(40)
const KRAV = {
  repository: 'peohol/nanomol',
  repository_id: GITHUB_OIDC.repoId,
  ref: 'refs/heads/main',
  workflow_ref: `peohol/nanomol/${KJOREMILJO.arbeidsflyt}@refs/heads/main`,
  event_name: 'schedule',
  environment: 'backup',
  run_id: '123',
  run_attempt: '2',
  sha: SHA,
}
const NAVN = `${KJOREMILJO.navnPrefiks}123-2`
/** Referansen GitHub-jobben bygger: bare versjoner og plattformobjekter, ingen data. */
const REFERANSE = { versjoner: { auth: '2.199.0' }, objekter: [{ type: 'tabell', navn: 'auth.users' }] }

describe('kjøringen tokenet gjelder', () => {
  it('er nattjobben på main i miljøet backup, med maskinnavn etter kjøringen og commiten', () => {
    expect(kopikjoring(KRAV)).toEqual({ navn: NAVN, sha: SHA })
    expect(kopikjoring({ ...KRAV, event_name: 'workflow_dispatch' })).toEqual({ navn: NAVN, sha: SHA })
  })

  it('avviser andre arbeidsflyter, grener, miljøer og ufullstendige krav', () => {
    expect(kopikjoring(null)).toBeNull()
    expect(kopikjoring({ ...KRAV, workflow_ref: 'peohol/nanomol/.github/workflows/ci.yml@refs/heads/main' })).toBeNull()
    expect(kopikjoring({ ...KRAV, ref: 'refs/heads/claude/noe' })).toBeNull()
    expect(kopikjoring({ ...KRAV, environment: undefined })).toBeNull()
    expect(kopikjoring({ ...KRAV, environment: 'annet' })).toBeNull()
    expect(kopikjoring({ ...KRAV, repository_id: '1' })).toBeNull()
    expect(kopikjoring({ ...KRAV, run_id: undefined })).toBeNull()
    expect(kopikjoring({ ...KRAV, run_id: '../x' })).toBeNull()
    expect(kopikjoring({ ...KRAV, sha: 'main' })).toBeNull()
  })
})

describe('hemmelighetene', () => {
  it('tar bare de kjente navnene, som tekst, og hopper over tomme', () => {
    expect(lesHemmeligheter({ B2_LAGERNOKKEL: 'id:n', KOPI_MOTTAKERE: '' })).toEqual({ B2_LAGERNOKKEL: 'id:n' })
    expect(lesHemmeligheter({ PATH: '/x' })).toBeNull()
    expect(lesHemmeligheter({ B2_LAGERNOKKEL: 1 })).toBeNull()
    expect(lesHemmeligheter([])).toBeNull()
    expect(lesHemmeligheter(null)).toBeNull()
  })

  it('leses fra fila på maskinen inn i miljøet, og fila slettes', () => {
    const fil = join(mkdtempSync(join(tmpdir(), 'kopi-')), 'h.json')
    writeFileSync(fil, JSON.stringify({ KOPI_SIGNERINGSNOKKEL: '-----BEGIN\nx\n-----END' }))
    const miljo: Record<string, string | undefined> = { KOPI_HEMMELIGHETER_FIL: fil }
    lastHemmeligheter(miljo)
    expect(miljo.KOPI_SIGNERINGSNOKKEL).toBe('-----BEGIN\nx\n-----END')
    expect(existsSync(fil)).toBe(false)
  })

  it('stopper på ukjent innhold i fila, og sletter den likevel', () => {
    const fil = join(mkdtempSync(join(tmpdir(), 'kopi-')), 'h.json')
    writeFileSync(fil, JSON.stringify({ NODE_OPTIONS: '--require x' }))
    const miljo: Record<string, string | undefined> = { KOPI_HEMMELIGHETER_FIL: fil }
    expect(() => lastHemmeligheter(miljo)).toThrow(/ukjent innhold/)
    expect(miljo.NODE_OPTIONS).toBeUndefined()
    expect(existsSync(fil)).toBe(false)
  })
})

describe('loggen i deler', () => {
  const tekst = (s: string) => new TextEncoder().encode(s)
  it('gir bare hele linjer mens kopien kjører, og resten når den er ferdig', () => {
    expect(loggdel(tekst('en\nto\ntr'), 0, false)).toEqual({ tekst: 'en\nto\n', neste: 6 })
    expect(loggdel(tekst('en\nto\ntr'), 6, false)).toEqual({ tekst: '', neste: 6 })
    expect(loggdel(tekst('en\nto\ntre'), 6, true)).toEqual({ tekst: 'tre', neste: 9 })
    expect(loggdel(tekst('æ\n'), 0, false)).toEqual({ tekst: 'æ\n', neste: 3 })
    expect(loggdel(tekst('en\n'), 99, true)).toEqual({ tekst: '', neste: 3 })
  })
})

describe('kommandoen på maskinen', () => {
  it('kjører skriptet i mappa koden klones til, og skriver utgangskoden til slutt', () => {
    expect(kodemappe('/vercel')).toBe('/vercel/nanomol')
    const mappe = mkdtempSync(join(tmpdir(), 'kopi-'))
    try {
      mkdirSync(join(mappe, 'scripts'))
      writeFileSync(join(mappe, KJOREMILJO.skript), 'echo i gang\nexit 3\n')
      // De samme kommandoene, med filene i prøvemappa i stedet for /tmp.
      const linje = KOMMANDOLINJE.replaceAll('/tmp/', `${mappe}/`)
      execFileSync('bash', ['-c', linje], { cwd: mappe })
      expect(readFileSync(join(mappe, 'kopi.logg'), 'utf8')).toBe('i gang\n')
      expect(tolkUtgang(readFileSync(join(mappe, 'kopi.utgang')))).toBe(3)
    } finally {
      rmSync(mappe, { recursive: true, force: true })
    }
  })

  it('tolker utgangskoden bare når fila er hel', () => {
    expect(tolkUtgang(null)).toBeNull()
    expect(tolkUtgang(new TextEncoder().encode(''))).toBeNull()
    expect(tolkUtgang(new TextEncoder().encode('0\n'))).toBe(0)
    expect(tolkUtgang(new TextEncoder().encode('127\n'))).toBe(127)
  })
})

function falskMaskin(logg = '', utgang: number | null = null) {
  const m = {
    filer: new Map<string, { innhold: string; modus: number }>(),
    startet: [] as { kommando: string; miljo: Record<string, string> }[],
    slettet: 0,
    logg,
    utgang,
  }
  const maskin: Maskin = {
    skrivFil: async (sti, innhold, modus) => void m.filer.set(sti, { innhold, modus }),
    start: async (kommando, miljo) => (m.startet.push({ kommando, miljo }), 'kmd_1'),
    lesFil: async (sti) =>
      sti === KJOREMILJO.filer.logg
        ? new TextEncoder().encode(m.logg)
        : sti === KJOREMILJO.filer.utgang && m.utgang !== null
          ? new TextEncoder().encode(`${m.utgang}\n`)
          : null,
    slett: async () => void m.slettet++,
  }
  return { m, maskin }
}

function kall(innhold: unknown, { metode = 'POST', token = 'gyldig' }: { metode?: string; token?: string | null } = {}) {
  return new Request('https://nanomol.no/api/sikkerhetskopi', {
    method: metode,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: metode === 'POST' ? JSON.stringify(innhold) : undefined,
  })
}

const sjekk = async (token: string) => (token === 'gyldig' ? KRAV : token === 'annet-miljo' ? { ...KRAV, environment: 'x' } : null)

describe('endepunktet', () => {
  it('slipper bare inn nattjobbens token, med POST', async () => {
    const maskiner: Maskiner = { lag: vi.fn(), hent: vi.fn() }
    expect((await behandleKopijobb(kall({}, { metode: 'GET' }), { maskiner, sjekk })).status).toBe(405)
    expect((await behandleKopijobb(kall({ handling: 'start', hemmeligheter: {} }, { token: null }), { maskiner, sjekk })).status).toBe(401)
    expect((await behandleKopijobb(kall({ handling: 'start', hemmeligheter: {} }, { token: 'feil' }), { maskiner, sjekk })).status).toBe(401)
    expect((await behandleKopijobb(kall({ handling: 'start', hemmeligheter: {} }, { token: 'annet-miljo' }), { maskiner, sjekk })).status).toBe(401)
    const kaster = async () => {
      throw new Error('nede')
    }
    expect((await behandleKopijobb(kall({ handling: 'start', hemmeligheter: {} }), { maskiner, sjekk: kaster })).status).toBe(401)
    expect(maskiner.lag).not.toHaveBeenCalled()
  })

  it('lager maskinen fra commiten, legger hemmelighetene i en fil bare eieren kan lese, og starter kopien uten dem i miljøet', async () => {
    const { m, maskin } = falskMaskin()
    const lag = vi.fn(async () => maskin)
    const r = await behandleKopijobb(kall({ handling: 'start', jobb: 'natt', hemmeligheter: { B2_LAGERNOKKEL: 'id:s3kr3t', KOPI_MOTTAKERE: 'age1x' }, referanse: REFERANSE }), { maskiner: { lag, hent: vi.fn() }, sjekk })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ kommando: 'kmd_1' })
    expect(lag).toHaveBeenCalledWith({ navn: NAVN, sha: SHA })
    expect(m.filer.get(KJOREMILJO.filer.hemmeligheter)).toEqual({ innhold: JSON.stringify({ B2_LAGERNOKKEL: 'id:s3kr3t', KOPI_MOTTAKERE: 'age1x' }), modus: 0o600 })
    expect(m.filer.get(KJOREMILJO.filer.referanse)).toEqual({ innhold: JSON.stringify(REFERANSE), modus: 0o644 })
    expect(m.startet).toEqual([{ kommando: KOMMANDOLINJE, miljo: { ...MASKINMILJO, KOPI_JOBB: 'natt' } }])
    expect(JSON.stringify(m.startet)).not.toMatch(/s3kr3t|age1x/)
  })

  it('avviser ukjente hemmeligheter og en manglende referanse før noen maskin lages', async () => {
    const lag = vi.fn()
    const maskiner = { lag, hent: vi.fn() }
    expect((await behandleKopijobb(kall({ handling: 'start', jobb: 'natt', hemmeligheter: { NODE_OPTIONS: '--require /x' }, referanse: REFERANSE }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'start', jobb: 'natt', hemmeligheter: {} }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'start', jobb: 'natt', hemmeligheter: {}, referanse: { versjoner: {} } }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'start', jobb: 'rm -rf /', hemmeligheter: {}, referanse: REFERANSE }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'start', hemmeligheter: {}, referanse: REFERANSE }), { maskiner, sjekk })).status).toBe(400)
    expect(lag).not.toHaveBeenCalled()
  })

  it('prøver maskinen med kontrollen, uten referanse og uten produksjonsdata', async () => {
    const { m, maskin } = falskMaskin()
    const r = await behandleKopijobb(kall({ handling: 'start', jobb: 'kontroll', hemmeligheter: { B2_LAGERNOKKEL: 'id:n' } }), { maskiner: { lag: async () => maskin, hent: vi.fn() }, sjekk })
    expect(r.status).toBe(200)
    expect(m.filer.has(KJOREMILJO.filer.referanse)).toBe(false)
    expect(m.startet[0]!.miljo.KOPI_JOBB).toBe('kontroll')
  })

  it('sletter maskinen hvis kopien ikke kan startes', async () => {
    const { m, maskin } = falskMaskin()
    maskin.start = async () => {
      throw new Error('nei')
    }
    const r = await behandleKopijobb(kall({ handling: 'start', jobb: 'natt', hemmeligheter: {}, referanse: REFERANSE }), { maskiner: { lag: async () => maskin, hent: vi.fn() }, sjekk })
    expect(r.status).toBe(502)
    expect(m.slettet).toBe(1)
  })

  it('gir loggen og sletter maskinen når kopien er ferdig, bare for kjøringens egen maskin', async () => {
    const { m, maskin } = falskMaskin('Verktøyene er klare.\nhal')
    const hent = vi.fn(async () => maskin)
    const status = async (fra: number) => (await behandleKopijobb(kall({ handling: 'status', kommando: 'kmd_1', fra }), { maskiner: { lag: vi.fn(), hent }, sjekk })).json()

    expect(await status(0)).toEqual({ ferdig: false, utgang: null, logg: 'Verktøyene er klare.\n', neste: 22 })
    expect(m.slettet).toBe(0)
    m.logg += 'v\n## Kopien\n'
    m.utgang = 0
    expect(await status(22)).toEqual({ ferdig: true, utgang: 0, logg: 'halv\n## Kopien\n', neste: 37 })
    expect(m.slettet).toBe(1)
    expect(hent).toHaveBeenCalledWith(NAVN)
  })

  it('svarer 404 når maskinen er borte, og 400 på feil kommando eller posisjon', async () => {
    const maskiner: Maskiner = { lag: vi.fn(), hent: async () => null }
    expect((await behandleKopijobb(kall({ handling: 'status', kommando: 'kmd_1', fra: 0 }), { maskiner, sjekk })).status).toBe(404)
    expect((await behandleKopijobb(kall({ handling: 'status', kommando: '../x', fra: 0 }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'status', kommando: 'kmd_1', fra: -1 }), { maskiner, sjekk })).status).toBe(400)
    expect((await behandleKopijobb(kall({ handling: 'noe' }), { maskiner, sjekk })).status).toBe(400)
  })

  it('sletter kjøringens maskin på forespørsel', async () => {
    const { m, maskin } = falskMaskin()
    const r = await behandleKopijobb(kall({ handling: 'stopp' }), { maskiner: { lag: vi.fn(), hent: async () => maskin }, sjekk })
    expect(r.status).toBe(200)
    expect(m.slettet).toBe(1)
  })
})

describe('GitHub-jobbens del', () => {
  const miljo = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.example/?x=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't',
    B2_LAGERNOKKEL: 'id:n',
    KOPI_MOTTAKERE: 'age1x',
    PATH: '/usr/bin',
  }

  function falskHent(statuser: (Record<string, unknown> | number)[]) {
    const kroppene: Record<string, unknown>[] = []
    const hent = vi.fn(async (adresse: string, valg?: RequestInit) => {
      if (adresse.startsWith('https://token.example')) return Response.json({ value: 'oidc' })
      expect(adresse).toBe(KJOREMILJO.adresse)
      expect((valg?.headers as Record<string, string>).Authorization).toBe('Bearer oidc')
      const kropp = JSON.parse(String(valg?.body)) as Record<string, unknown>
      kroppene.push(kropp)
      if (kropp.handling === 'start') return Response.json({ kommando: 'kmd_1' })
      if (kropp.handling === 'stopp') return Response.json({ stoppet: true })
      const neste = statuser.shift()!
      return typeof neste === 'number' ? Response.json({ feil: 'Vercel Sandbox: APIError 500.' }, { status: neste }) : Response.json(neste)
    })
    return { hent, kroppene }
  }

  it('sender bare de kjente hemmelighetene, viser loggen og gir utgangskoden', async () => {
    const { hent, kroppene } = falskHent([
      { ferdig: false, utgang: null, logg: 'en\n', neste: 3 },
      502,
      { ferdig: true, utgang: 0, logg: 'to\n', neste: 6 },
    ])
    const linjer: string[] = []
    const utgang = await kjorIStockholm({ jobb: 'natt', referanse: REFERANSE, miljo, hent, vent: async () => undefined, linje: (l) => linjer.push(l) })
    expect(utgang).toBe(0)
    expect(linjer).toEqual(['en', 'to'])
    expect(kroppene[0]).toEqual({ handling: 'start', jobb: 'natt', hemmeligheter: { B2_LAGERNOKKEL: 'id:n', KOPI_MOTTAKERE: 'age1x' }, referanse: REFERANSE })
    expect(kroppene.slice(1)).toEqual([
      { handling: 'status', kommando: 'kmd_1', fra: 0 },
      { handling: 'status', kommando: 'kmd_1', fra: 3 },
      { handling: 'status', kommando: 'kmd_1', fra: 3 },
    ])
  })

  it('gir opp etter for mange feil på rad', async () => {
    const { hent } = falskHent([500, 500, 500])
    await expect(kjorIStockholm({ jobb: 'natt', referanse: REFERANSE, miljo, hent, vent: async () => undefined, linje: () => undefined, feiltoleranse: 2 })).rejects.toThrow(/svarte 500: Vercel Sandbox: APIError 500/)
  })

  it('stopper maskinen og feiler når kopien ikke blir ferdig i tide', async () => {
    const { hent, kroppene } = falskHent([{ ferdig: false, utgang: null, logg: '', neste: 0 }])
    const na = vi.spyOn(Date, 'now')
    na.mockReturnValueOnce(0).mockReturnValue(KJOREMILJO.maksMinutter * 60_000 + 1)
    await expect(kjorIStockholm({ jobb: 'natt', referanse: REFERANSE, miljo, hent, vent: async () => undefined, linje: () => undefined })).rejects.toThrow(/ble ikke ferdig/)
    na.mockRestore()
    expect(kroppene.at(-1)).toEqual({ handling: 'stopp' })
  })

  it('sender ingenting når referansen er for stor for Vercel', async () => {
    const hent = vi.fn()
    const stor = { versjoner: {}, objekter: ['x'.repeat(KJOREMILJO.maksForesporselBytes)] }
    await expect(kjorIStockholm({ jobb: 'natt', referanse: stor, miljo, hent, linje: () => undefined })).rejects.toThrow(/for stor/)
    expect(hent).not.toHaveBeenCalled()
  })

  it('stopper uten OIDC-token', async () => {
    await expect(kjorIStockholm({ jobb: 'natt', referanse: REFERANSE, miljo: {}, hent: vi.fn(), linje: () => undefined })).rejects.toThrow(/OIDC-token/)
  })
})
