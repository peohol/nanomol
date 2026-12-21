/**
 * Navnet Nanomol og de to adressene (docs/nanomol-navnebytte.md, #720).
 *
 * - De statiske filene som ikke kan lese `_delt/identitet.ts`, har de samme
 *   verdiene som den.
 * - Brukerflaten (koden appen, kanten og Edge-funksjonene viser) har ikke det
 *   gamle appnavnet, med de bevisste unntakene listet under.
 * - Databasefunksjonene har det nye navnet i meldingene, men beholder
 *   protokollteksten for avsluttet medlemskap.
 * - Gjenkjenningen av avsluttet medlemskap er uavhengig av appnavnet, også for
 *   svar fra en server som sender den gamle teksten, og appen viser den aldri
 *   rått.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { FAST_VARSEL } from '@delt/enhetsvarsel'
import { APPNAVN, BESKRIVELSE, DATASYNK_BRUKERAGENT, fanetittel, KANONISK_ADRESSE, ORDMERKE, PRODUKSJONSADRESSER, REPO, REPO_ADRESSE } from '@delt/identitet'
import { PASIENTREGEL } from '@delt/pasientopplysninger'
import {
  AVSLUTTET_MEDLEMSKAP,
  AVSLUTTET_MEDLEMSKAP_VISNING,
  erAvsluttetMedlemskap,
  visningstekst,
} from '@delt/profil'
import { lesTilgangFra, vedAvsluttetTilgang } from '../auth/tilgangsstans'
import { NASJONALT_AV } from '../components/konto/Redaktorer'
import { BRUKERAGENT as CYPINFO_BRUKERAGENT } from '../cypinfo/api'
import { REPO as ENDRINGSLOGG_REPO } from '../endringslogg/modell'
import { BRUKERAGENT as FP_BRUKERAGENT } from '../farmakologiportalen/api'
import { BRUKERAGENT as PUBCHEM_BRUKERAGENT } from '../kjemi/pubchem'
import { nyDatabase } from './hjelp/testdatabase'

const ROT = resolve(__dirname, '../..')
const les = (sti: string) => readFileSync(resolve(ROT, sti), 'utf8')
const GAMMELT = 'OUSFAR'
/** Det gamle navnet som ord, ikke i navn på hemmeligheter og miljøvariabler (`OUSFAR_TESTPASSORD` o.l., `docs/nanomol-navnebytte.md` «Stabile identifikatorer»). */
const GAMMELT_ORD = new RegExp(`\\b${GAMMELT}(?!_)`)

describe('identiteten', () => {
  it('er Nanomol, med ordmerket i små bokstaver, to fulle innganger og nanomol.no som kanonisk', () => {
    expect(APPNAVN).toBe('Nanomol')
    expect(ORDMERKE).toBe(APPNAVN.toLowerCase())
    expect(PRODUKSJONSADRESSER).toEqual(['https://ousfar.vercel.app', 'https://nanomol.no'])
    expect(KANONISK_ADRESSE).toBe('https://nanomol.no')
    for (const a of PRODUKSJONSADRESSER) expect(new URL(a).origin).toBe(a)
    expect(fanetittel('Stoffregister')).toBe('Stoffregister – Nanomol')
  })

  it('har repoet peohol/nanomol, som synkroniseringene og endringsloggen viser til (N4)', () => {
    expect(REPO).toBe('peohol/nanomol')
    expect(REPO_ADRESSE).toBe('https://github.com/peohol/nanomol')
    expect(DATASYNK_BRUKERAGENT).toBe('Nanomol-datasynk/1.0 (+https://github.com/peohol/nanomol)')
    for (const agent of [CYPINFO_BRUKERAGENT, FP_BRUKERAGENT, PUBCHEM_BRUKERAGENT]) expect(agent).toBe(DATASYNK_BRUKERAGENT)
    expect(ENDRINGSLOGG_REPO).toBe(REPO_ADRESSE)
  })

  it('står likt i filene som ikke kan lese den', () => {
    const manifest = JSON.parse(les('public/manifest.webmanifest')) as Record<string, unknown>
    expect(manifest).toMatchObject({ name: APPNAVN, short_name: APPNAVN, description: BESKRIVELSE })
    // Identiteten til den installerte appen er opprinnelsen og `id`; den endres ikke (§8).
    expect(manifest).toMatchObject({ id: './', start_url: './', scope: './' })

    const index = les('index.html')
    expect(index).toContain(`<title>${APPNAVN}</title>`)
    expect(index).toContain(`<meta name="description" content="${BESKRIVELSE}" />`)

    // Tjenestearbeideren viser det samme som serveren sender (`FAST_VARSEL`).
    const arbeider = les('public/chatvarsler.js')
    expect(arbeider).toContain(`const TITTEL = '${APPNAVN}'`)
    expect(arbeider).toContain(`const TEKST = '${FAST_VARSEL.tekst}'`)
    expect(arbeider).toContain(`const MERKE = '${FAST_VARSEL.merke}'`)
    expect(FAST_VARSEL.tittel).toBe(APPNAVN)
  })
})

/**
 * Filer og mapper der det gamle navnet fortsatt står i kode, med grunnen.
 * Alt annet i brukerflaten skal være fritt for det. Kommentarer telles ikke.
 */
const UNNTAK: Readonly<Record<string, string>> = {
  'src/verktoy/': 'OUSFAR Verktøy eier tekstene; regeltekstene inngår i fingeravtrykket (§3.5)',
  'src/components/verktoy/': 'OUSFAR Verktøy eier tekstene (§3.5)',
  'src/data/verktoy/': 'OUSFAR Verktøy (§3.5)',
  'src/drift/sikkerhetskopi/': 'sikkerhetskopien er pauset og endres ikke (#615)',
  'supabase/functions/_delt/profil.ts': 'protokollteksten for avsluttet medlemskap, varig (§3.4)',
}

/** Det appen, kanten og Edge-funksjonene viser fram, uten tester og historikk. */
const BRUKERFLATE = ['src', 'public', 'api', 'supabase/functions', 'middleware.ts', 'index.html']
const UTENFOR = ['src/__tests__/', 'src/data/endringer/', 'src/data/endringshistorikk.ts']
const KODEFIL = /\.(ts|tsx|js|mjs|json|css|html|webmanifest)$/

function filer(sti: string): string[] {
  const full = resolve(ROT, sti)
  if (!statSync(full).isDirectory()) return [sti]
  return readdirSync(full).flatMap((navn) => filer(relative(ROT, join(full, navn))))
}

/** Koden uten kommentarer: blokkommentarer, og `//` der en linjekommentar kan begynne. */
function utenKommentarer(kode: string): string {
  return kode.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
}

/**
 * Begge adressene er fulle innganger til den samme appen (N3, §9 i planen):
 * ingen sender videre til den andre, lenker til brukerne følger adressen de er
 * på, og bare maskinkallene bruker den kanoniske.
 */
describe('begge adressene', () => {
  it('sender aldri videre fra den ene til den andre', () => {
    const vercel = JSON.parse(les('vercel.json')) as Record<string, unknown>
    for (const felt of ['redirects', 'rewrites', 'routes']) expect(vercel, felt).not.toHaveProperty(felt)
    const kant = utenKommentarer(les('middleware.ts'))
    expect(kant).not.toMatch(/redirect|Location|30[1278]/i)
  })

  it('lar bare maskinkallene bruke den kanoniske adressen, ikke lenker til brukerne', () => {
    const brukere = filer('src')
      .filter((f) => KODEFIL.test(f) && !f.startsWith('src/__tests__/'))
      .filter((f) => utenKommentarer(les(f)).includes('KANONISK_ADRESSE'))
    // Auth-innstillingene (site_url) er en serverinnstilling: e-postene har bare
    // koden og ingen lenke (docs/innlogging.md). En e-post fra serveren har ingen
    // adresse brukeren er på, så lenken i den går til den kanoniske (#1243).
    expect(brukere).toEqual(['src/drift/authInnstillinger.ts', 'src/kuratorprotokoll/agentklient.ts', 'src/server/epost.ts'])
  })

  it('har maskinkallene i arbeidsflytene på den kanoniske adressen', () => {
    const adresser = filer('.github/workflows')
      .flatMap((f) => [...les(f).matchAll(/^\s*(?:OUSFAR_KO_)?ADRESSE: (\S+)$/gm)].map((m) => `${f}: ${m[1]}`))
    expect(adresser).toHaveLength(6)
    for (const a of adresser) expect(a.split(': ')[1]!.startsWith(`${KANONISK_ADRESSE}/api/`), a).toBe(true)
  })
})

describe('brukerflaten', () => {
  it('har ikke det gamle appnavnet, utenom de listede unntakene', () => {
    const treff = BRUKERFLATE.flatMap(filer)
      .filter((f) => KODEFIL.test(f) && !UTENFOR.some((u) => f.startsWith(u)))
      .filter((f) => !Object.keys(UNNTAK).some((u) => f.startsWith(u)))
      .flatMap((f) =>
        utenKommentarer(les(f))
          .split('\n')
          .filter((linje) => GAMMELT_ORD.test(linje))
          .map((linje) => `${f}: ${linje.trim()}`),
      )
    expect(treff).toEqual([])
  })

  it('har protokollteksten bare der den hører hjemme', () => {
    expect(utenKommentarer(les('supabase/functions/_delt/profil.ts')).match(new RegExp(GAMMELT, 'g'))).toHaveLength(1)
  })
})

describe('databasen', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nyDatabase()
  })

  /** Linjene med det gamle navnet i funksjonene i appens skjemaer. */
  async function gamleLinjer(): Promise<string[]> {
    const { rows } = await db.query<{ funksjon: string; linje: string }>(
      `select n.nspname || '.' || p.proname as funksjon, l.linje
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       cross join lateral regexp_split_to_table(p.prosrc, E'\\n') as l (linje)
       where n.nspname in ('public', 'intern', 'personal') and l.linje like '%' || $1 || '%'
       order by 1, 2`,
      [GAMMELT],
    )
    return rows.map((r) => `${r.funksjon}: ${r.linje.trim()}`)
  }

  it('har det nye navnet i meldingene og prosjektnavnene, og beholder bare protokollteksten', async () => {
    const igjen = await gamleLinjer()
    const protokoll = igjen.filter((l) => l.includes(AVSLUTTET_MEDLEMSKAP))
    expect(igjen.filter((l) => !protokoll.includes(l))).toEqual([])
    expect(protokoll.map((l) => l.split(':')[0]).sort()).toEqual([
      'intern.krev_aktivt_medlemskap',
      'intern.medlemskapsavslag',
      'intern.opprettelsesavslag',
    ])
  })

  it('har prosjektnavnene med Nanomol (N4)', async () => {
    const { rows } = await db.query<{ funksjon: string }>(
      `select n.nspname || '.' || p.proname as funksjon
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where p.prosrc like '%' || $1 || ' Fag har avklart%' order by 1`,
      [APPNAVN],
    )
    expect(rows.map((r) => r.funksjon)).toEqual(['intern.kontroller_redaktoransvar', 'public.tildel_redaktoransvar'])
    expect(NASJONALT_AV).toContain(`${APPNAVN} Fag`)
    const { rows: funksjoner } = await db.query<{ beskrivelse: string }>(`select beskrivelse from public.funksjoner where nokkel like 'personal%'`)
    expect(funksjoner.length).toBeGreaterThan(0)
    for (const f of funksjoner) expect(f.beskrivelse).not.toMatch(GAMMELT_ORD)
  })

  it('avviser fødselsnumre med teksten appen har', async () => {
    // Selve avslaget med syntetiske numre prøves i `p7grunnmur.test.ts`.
    const { rows } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'krev_uten_personnummer'`)
    expect(rows[0]?.src).toContain(`'${PASIENTREGEL.avvist}'`)
    expect(PASIENTREGEL.avvist).toContain(APPNAVN)
  })

  it('stenger egenregistrering med det nye navnet', async () => {
    const { rows } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'handter_ny_auth_bruker'`)
    expect(rows[0]?.src).toContain(`'${APPNAVN} er lukket. Kontoer opprettes bare av en administrator.'`)
  })
})

describe('avsluttet medlemskap uavhengig av appnavnet', () => {
  it('kjenner igjen både protokollteksten og visningsteksten, men ikke andre avslag', () => {
    expect(AVSLUTTET_MEDLEMSKAP).toBe('Du har ikke lenger et aktivt medlemskap i OUSFAR.')
    expect(AVSLUTTET_MEDLEMSKAP_VISNING).toBe('Du har ikke lenger et aktivt medlemskap i Nanomol.')
    for (const tekst of [AVSLUTTET_MEDLEMSKAP, AVSLUTTET_MEDLEMSKAP_VISNING, JSON.stringify({ code: '42501', message: AVSLUTTET_MEDLEMSKAP })])
      expect(erAvsluttetMedlemskap(tekst), tekst).toBe(true)
    for (const tekst of ['Du administrerer ikke dette fagmiljøet.', 'Brukeren har ikke et aktivt medlemskap i Nanomol.', 'Du har ikke lenger et aktivt medlemskap i fagmiljøet'])
      expect(erAvsluttetMedlemskap(tekst), tekst).toBe(false)
  })

  it('gjør protokollteksten om til visningsteksten og lar resten stå', () => {
    expect(visningstekst(`{"message":"${AVSLUTTET_MEDLEMSKAP}"}`)).toBe(`{"message":"${AVSLUTTET_MEDLEMSKAP_VISNING}"}`)
    expect(visningstekst('Noe annet.')).toBe('Noe annet.')
    expect(visningstekst(AVSLUTTET_MEDLEMSKAP_VISNING)).toBe(AVSLUTTET_MEDLEMSKAP_VISNING)
  })

  describe('svarene appen henter', () => {
    let meldt = 0
    let av: () => void = () => undefined
    beforeAll(() => {
      av = vedAvsluttetTilgang(() => meldt++)
    })
    afterEach(() => {
      meldt = 0
    })

    it('gir avslaget videre med visningsteksten, og samme status og hoder', async () => {
      for (const [status, kropp] of [
        [403, JSON.stringify({ code: '42501', message: AVSLUTTET_MEDLEMSKAP })],
        [403, JSON.stringify({ feil: AVSLUTTET_MEDLEMSKAP })],
        [401, AVSLUTTET_MEDLEMSKAP],
      ] as const) {
        const inn = new Response(kropp, { status, headers: { 'content-type': 'application/json', 'x-merke': 'ja' } })
        const ut = await lesTilgangFra(inn)
        expect(ut.status).toBe(status)
        expect(ut.headers.get('x-merke')).toBe('ja')
        const tekst = await ut.text()
        expect(tekst).not.toContain(GAMMELT)
        expect(tekst).toContain(AVSLUTTET_MEDLEMSKAP_VISNING)
      }
      expect(meldt).toBe(3)
    })

    it('lar alle andre svar være, uten å lese dem', async () => {
      for (const inn of [
        new Response(AVSLUTTET_MEDLEMSKAP, { status: 200 }),
        new Response(JSON.stringify({ message: 'Du administrerer ikke dette fagmiljøet.' }), { status: 403 }),
        new Response('{}', { status: 500 }),
      ])
        expect(await lesTilgangFra(inn)).toBe(inn)
      expect(meldt).toBe(0)
      av()
    })
  })
})
