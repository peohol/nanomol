/**
 * Kurateringsgrenene (`docs/kurateringsgrener.md`, fase B2), prøvd mot en ekte
 * database bygd av migrasjonene, slik agentene (gjennom serveren, som
 * tjenesterollen) og administratorene (gjennom appen) når dem:
 *
 * - en gren endrer verken den publiserte siden eller noens utkast før den
 *   publiseres, og prøvepubliseringen etterlater ingen spor;
 * - grenen endrer bare sin egen side, og aldri en referanse som finnes;
 * - statusovergangene, rollene, at ingen godkjenner sitt eget arbeid, og at en
 *   godkjenning gjelder nøyaktig én revisjon;
 * - en ny kontrollrunde for den samme revisjonen når kuratoren har svart på
 *   vurderingen uten å rette, der den siste vurderingen er den som gjelder;
 * - publiseringen er samlet: alt eller ingenting, med rapporten i
 *   endringsloggen og én ny sideversjon;
 * - konflikter med hovedversjonen og upubliserte utkast stopper publiseringen;
 * - en ny referanse en annen gren alt har publisert, brukes i stedet for å
 *   lages på nytt;
 * - blindfasen i en de novo-kuratering, og bivirkningsimporter i grenen.
 *
 * Innholdet er syntetisk.
 */
import type { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { PANELREKKEFOLGE } from '../faginnhold/paneler'
import { finnNoder, NODER, rensDokument } from '../faginnhold/riktekst'
import { ROLLER } from '../kuratorprotokoll/agentklient'
import { kontrollerDekning, kontrollpunkter, tomMatrise } from '../kuratorprotokoll/dekning'
import { lagNokkel, nokkelmigrasjon, nokkelSha256 } from '../kuratorprotokoll/nokler'
import { SELVTESTKRAV, SELVTESTPORTER, tomSelvtest } from '../kuratorprotokoll/selvtest'
import { arkiverKurateringer, arkivrapport, type ArkivValg, type Kryptering } from '../drift/kurateringsarkiv'
import { pakkUtArkivet } from '../drift/sikkerhetskopi/kopi'
import { S3 } from '../drift/sikkerhetskopi/s3'
import { ARKIVBOTTE, type Arkivinnhold } from '../kuratering/arkiv'
import { behandleKuratering, behandleKurateringMcp } from '../kuratering/endepunkt'
import { AGENTHANDLINGER } from '../kuratering/handlinger'
import { lagKurateringsklient } from '../kuratering/klient'
import { uendret } from '../kuratorprotokoll/grenlager'
import { uteblittForhandsvisning, type Teknisk as Provepublisering } from '../kuratering/modell'
import { FalskS3 } from './hjelp/falskS3'
import { faginnholdskall, feilFra, nyDatabase, opprettBruker, som, type Faginnholdskall } from './hjelp/testdatabase'

const DOK = (tekst: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
const MAL = JSON.parse(readFileSync(new URL('../../supabase/maler/bivirkningsimport.json', import.meta.url), 'utf8'))

type Json = Record<string, unknown>

interface Sammendrag {
  id: string
  stoff: string
  status: string
  revisjon: number
  runde: number
  blindfase?: boolean
  konflikt: boolean
  teknisk_ok?: boolean
  grunnversjon: number
  publisert_versjon?: number
}

interface Teknisk {
  ok: boolean
  feil?: string
  kode?: string
  rapport_ok: boolean
  rapportfeil?: string
  seksjoner?: { seksjon: string; art: string }[]
}

let db: PGlite
let admin: string
let leser: string
let kall: Faginnholdskall
let claude: string
let chatgpt: string
let lopenummer = 0

/** Et kall fra serveren for en agent: tjenesterollen, med agentnøkkelen. */
async function agent<T = Json>(nokkel: string, handling: string, data: Json = {}): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'service_role', true)`)
    await tx.query(`select set_config('request.jwt.claims', '{"role": "service_role"}', true)`)
    await tx.query(`select set_config('request.method', 'POST', true)`)
    const { rows } = await tx.query<{ svar: T }>('select public.kuratering_agent($1, $2, $3::jsonb) as svar', [
      nokkel,
      handling,
      JSON.stringify(data),
    ])
    return rows[0]!.svar
  })
}

const adm = <T = Json>(handling: string, data: Json = {}, hvem = admin) =>
  kall.rpc<{ kuratering_admin: T }>(hvem, 'kuratering_admin', { handling, data }).then((r) => r.kuratering_admin)

const kort = (side: string, panel: string, tekst: string, ekstra: Json = {}) => ({
  infoside: side,
  panel,
  posisjon: 0,
  elementtype: 'riktekst',
  data: { dokument: DOK(tekst) },
  referanser: [] as string[],
  ...ekstra,
})

async function publisert<T = Json>(slug: string) {
  return (await kall.fasit<{ s: T }>(`select public.les_stoff($1, 'publisert') as s`, [slug]))[0]!.s
}

async function antall() {
  return (
    await kall.fasit<{ endringer: number; revisjoner: number; versjoner: number; kilder: number }>(
      `select (select count(*) from public.innholdsendringer)::int as endringer,
              (select count(*) from public.objektrevisjoner)::int as revisjoner,
              (select count(*) from public.sideversjoner)::int as versjoner,
              (select count(*) from bivirkninger.kilder)::int as kilder`,
    )
  )[0]!
}

/** En publisert fagside med et doseringskort og et indikasjonskort med en kilde. */
async function nyFagside(navn = 'Grenstoff') {
  lopenummer += 1
  const side = (await kall.opprett('infoside', { navn: `${navn} ${lopenummer}` })).id
  await kall.publiser(side, 1)
  const slug = (await kall.fasit<{ slug: string }>('select slug from public.infosider where objekt_id = $1 limit 1', [side]))[0]!.slug
  const ref = (await kall.opprett('referanse', { tittel: 'Gammel kilde', forfattere: 'A', aar: '2020', lenke: `https://example.org/gren/${lopenummer}` })).id
  await kall.publiser(ref, 1)
  const dosering = (await kall.opprett('innholdselement', kort(side, 'dosering', 'Gammel dosering'))).id
  await kall.publiser(dosering, 1)
  const indikasjon = (await kall.opprett('innholdselement', kort(side, 'indikasjon', 'Gammel indikasjon', { referanser: [ref] }))).id
  await kall.publiser(indikasjon, 1)
  return { side, slug, ref, dosering, indikasjon }
}

const DOKUMENTER = ['evidensjournal', 'dekningsmatrise', 'selvtest']

/** Syntetiske arbeidsdokumenter som har formen i `docs/kuratorprotokoll.md`. */
async function gyldigeDokumenter(): Promise<Record<string, Json>> {
  const { punkter, krav, porter } = (
    await kall.fasit<{ punkter: string[]; krav: string[]; porter: string[] }>(
      'select kuratering.kontrollpunkter() as punkter, kuratering.selvtestkrav() as krav, kuratering.selvtestporter() as porter',
    )
  )[0]!
  return {
    evidensjournal: {
      modus: 'kuratering',
      kunnskapsgrense: '2026-10-16',
      hovedkilder: [{ omrade: 'dosering', kilde: 'Syntetisk kilde', kontrollert: '2026-10-16' }],
      sok: [{ domene: 'dosering', hva: 'Syntetisk søk', funn: 'Ett treff' }],
      pastander: [{ pastand: 'Syntetisk påstand', grunnlag: 'Syntetisk kilde', evidensstyrke: 'moderat' }],
    },
    blindprotokoll: {
      kontrollpunkter: ['dosering'],
      kilder: [{ domene: 'dosering', kilde: 'Syntetisk kilde' }],
      konklusjoner: ['Syntetisk konklusjon'],
      adversarial: 'Syntetisk motargument vurdert.',
    },
    dekningsmatrise: {
      modus: 'kuratering',
      modell_sha256: '0'.repeat(64),
      omrader: punkter.map((nokkel) => ({ nokkel, status: 'beholdt_etter_kontroll', begrunnelse: 'Kontrollert.', kilder: ['Syntetisk kilde'], sok: [], artefakt: '', bevis: 'Lest.' })),
    },
    selvtest: {
      krav: krav.map((k) => ({ krav: k, status: 'bestatt', bevis: 'Syntetisk bevis' })),
      porter: porter.map((p) => ({ port: p, status: 'bestatt', bevis: 'Syntetisk bevis' })),
    },
  }
}

async function medDokumenter(gren: string, arter = DOKUMENTER) {
  const dokumenter = await gyldigeDokumenter()
  for (const art of arter) await agent(claude, 'dokument', { gren, art, innhold: dokumenter[art] })
}

/** En gren med en kuratering som består prøvepubliseringen. */
async function kuratertGren(navn?: string, formaal = 'Syntetisk kuratering') {
  const s = await nyFagside(navn)
  const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal })
  const nyRef = crypto.randomUUID()
  const svar = await agent<{ revisjon: number; teknisk: Teknisk; nye: string[] }>(claude, 'skriv', {
    gren: g.id,
    forventet_revisjon: 0,
    melding: 'Første utkast',
    endringer: [
      { ny: 'referanse', id: nyRef, innhold: { tittel: 'Ny kilde', forfattere: 'B', aar: '2026', lenke: `https://example.org/ny/${lopenummer}` } },
      { sett: s.dosering, innhold: kort(s.side, 'dosering', 'Ny dosering', { referanser: [nyRef] }) },
      { ny: 'innholdselement', innhold: kort(s.side, 'farmakokinetikk', 'Ny kinetikk') },
      { fjern: s.indikasjon },
      {
        rapport: {
          oppsummering: 'Syntetisk kuratering',
          seksjoner: [
            { seksjon: 'dosering', endret: ['Doseringen skrevet om'] },
            { seksjon: 'farmakokinetikk', nytt: ['Kinetikk lagt til'] },
            { seksjon: 'indikasjon', fjernet: ['Indikasjonen fjernet'] },
          ],
          kildegrunnlag: ['Ny kilde (2026)'],
        },
      },
    ],
  })
  return { ...s, gren: g.id, nyRef, svar }
}

async function tilGodkjent(gren: string) {
  await medDokumenter(gren)
  await agent(claude, 'til_kontroll', { gren, revisjon: 1 })
  return agent<Sammendrag>(chatgpt, 'vurder', { gren, revisjon: 1, runde: 1, beslutning: 'godkjent', begrunnelse: 'Kontrollert mot kildene.' })
}

beforeAll(async () => {
  db = await nyDatabase()
  admin = await opprettBruker(db, { brukernavn: 'grenadmin', fornavn: 'Gro', etternavn: 'Gren', rolle: 'admin', systemarkitekt: true })
  leser = await opprettBruker(db, { brukernavn: 'grenleser', fornavn: 'Lars', etternavn: 'Leser', rolle: 'user' })
  kall = faginnholdskall(db, admin)
  claude = (await adm<{ nokkel: string }>('ny_agentnokkel', { agent: 'claude-monografkurator' })).nokkel
  chatgpt = (await adm<{ nokkel: string }>('ny_agentnokkel', { agent: 'chatgpt-monografkurator' })).nokkel
}, 180_000)

describe('tilgangen', () => {
  it('tilbyr agentene nøyaktig de handlingene databasen har for dem', async () => {
    const [rad] = await kall.fasit<{ h: string[] }>('select kuratering.handlinger(false) as h')
    expect([...rad!.h].sort()).toEqual(AGENTHANDLINGER.map((h) => h.navn).sort())
  })

  it('slipper bare inn agenter med en gyldig nøkkel, og bare gjennom serveren', async () => {
    expect(claude).toMatch(/^far_[0-9a-f]{64}$/)
    expect((await feilFra(() => agent('far_' + '0'.repeat(64), 'oversikt')))?.code).toBe('42501')
    expect((await feilFra(() => kall.rpc(admin, 'kuratering_agent', { nokkel: claude, handling: 'oversikt', data: {} })))?.code).toBe('42501')
    expect((await feilFra(() => kall.les(admin, 'select * from kuratering.grener')))?.code).toBe('42501')
    expect((await feilFra(() => adm('oversikt', {}, leser)))?.code).toBe('42501')
    // Nøkkelen lagres bare som SHA-256.
    const lagret = await kall.fasit<{ n: string }>(`select nokkel_sha256 as n from kuratering.agenter where agent = 'claude-monografkurator'`)
    expect(lagret[0]!.n).toMatch(/^[0-9a-f]{64}$/)
    expect(lagret[0]!.n).not.toContain(claude.slice(4, 20))
    const liste = await adm<{ agent: string; har_nokkel: boolean; roller: string[] }[]>('agenter')
    expect(liste).toEqual(expect.arrayContaining([expect.objectContaining({ agent: 'claude-monografkurator', har_nokkel: true, roller: ['kurator'] })]))
  })

  it('har en egen agent for hver rolle i kurateringsprosjektet, og nøkkelmigrasjonen slipper den inn', async () => {
    const agenter = await kall.fasit<{ agent: string; roller: string[]; navn: string }>(
      'select a.agent, a.roller, e.navn from kuratering.agenter a join public.endringsagenter e on e.nokkel = a.agent',
    )
    for (const [rolle, { agent: navn }] of Object.entries(ROLLER)) {
      expect(agenter).toContainEqual(expect.objectContaining({ agent: navn, roller: [rolle] }))
    }
    // Navnene brukeren ser, sier «monografi».
    for (const a of agenter) expect(a.navn).not.toMatch(/monograf(?!i)/i)

    const nokkel = lagNokkel()
    const { agent: kontrollor } = ROLLER.kontrollor
    expect((await feilFra(() => agent(nokkel, 'oversikt')))?.code).toBe('42501')
    await db.exec(nokkelmigrasjon([{ agent: kontrollor, sha256: nokkelSha256(nokkel) }]))
    expect(Array.isArray(await agent(nokkel, 'oversikt'))).toBe(true)
    const [lagret] = await kall.fasit<{ n: string }>(`select nokkel_sha256 as n from kuratering.agenter where agent = '${kontrollor}'`)
    expect(lagret!.n).toBe(nokkelSha256(nokkel))
    // En agent som ikke finnes, stopper migrasjonen.
    await expect(db.exec(nokkelmigrasjon([{ agent: 'finnes-ikke', sha256: nokkelSha256(nokkel) }]))).rejects.toThrow(/finnes-ikke/)
  })

  it('lar bare kuratorer åpne grener, og bare én aktiv per side', async () => {
    const s = await nyFagside()
    expect((await feilFra(() => agent(chatgpt, 'apne', { stoff: s.slug, formaal: 'Forsøk' })))?.code).toBe('42501')
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Syntetisk' })
    expect(g).toMatchObject({ stoff: s.slug, status: 'arbeid', revisjon: 0, konflikt: false })
    expect((await feilFra(() => agent(claude, 'apne', { stoff: s.slug, formaal: 'Igjen' })))?.code).toBe('PT409')
    expect((await feilFra(() => adm('forkast', { gren: g.id, grunn: 'Test' })))).toBeNull()
    expect((await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Ny runde' })).status).toBe('arbeid')
  })
})

describe('isolasjonen', () => {
  it('endrer ingenting publisert og etterlater ingen spor før grenen publiseres', async () => {
    const s = await nyFagside()
    const for_ = await publisert(s.slug)
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Isolasjon' })
    const telt = await antall()
    const svar = await agent<{ revisjon: number; teknisk: Teknisk }>(claude, 'skriv', {
      gren: g.id,
      forventet_revisjon: 0,
      endringer: [{ sett: s.dosering, innhold: kort(s.side, 'dosering', 'Endret i grenen') }],
    })
    expect(svar.revisjon).toBe(1)
    expect(svar.teknisk).toMatchObject({ ok: true, rapport_ok: false, seksjoner: [{ seksjon: 'dosering', art: 'endret' }] })
    expect(await antall()).toEqual(telt)
    expect(await publisert(s.slug)).toEqual(for_)
    expect(await kall.revisjoner(s.dosering)).toHaveLength(1)

    // Forhåndsvisningen er siden slik den ville blitt publisert.
    const lest = await agent<{ grenrevisjon: { forhandsvisning: { stoff: { elementer: { innhold: Json }[] } } } }>(chatgpt, 'les', { gren: g.id })
    expect(JSON.stringify(lest.grenrevisjon.forhandsvisning.stoff)).toContain('Endret i grenen')
    expect(JSON.stringify(lest.grenrevisjon.forhandsvisning.stoff)).not.toContain('Gammel dosering')
  })

  it('endrer bare sin egen side og aldri en referanse som finnes', async () => {
    const s = await nyFagside()
    const annen = await nyFagside('Annenside')
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Grenser' })
    const skriv = (endringer: Json[]) => feilFra(() => agent(claude, 'skriv', { gren: g.id, forventet_revisjon: 0, endringer }))
    expect((await skriv([{ sett: s.ref, innhold: { tittel: 'Endret', forfattere: 'A', aar: '2020', lenke: 'https://example.org/x' } }]))?.message).toContain(
      'kan ikke endres i en gren',
    )
    expect((await skriv([{ sett: annen.dosering, innhold: kort(annen.side, 'dosering', 'Annen') }]))?.message).toContain('hører ikke til fagsiden')
    expect((await skriv([{ ny: 'innholdselement', innhold: kort(annen.side, 'dosering', 'Annen') }]))?.message).toContain('fagsiden grenen gjelder')
    expect((await skriv([{ sett: s.side, innhold: { navn: 'Nytt navn', slug: s.slug, panelreferanser: {} } }]))?.message).toContain('navnet og nøkkelen')
    expect(
      (await skriv([{ ny: 'referanse', innhold: { tittel: 'Dobbel', forfattere: 'A', aar: '2020', lenke: `https://example.org/gren/${lopenummer - 1}` } }]))
        ?.message,
    ).toContain('Bruk den')
    // En ny referanse i grenen kontrolleres på nytt når den endres.
    const ny = crypto.randomUUID()
    const nyRef = (lenke: string) => ({ tittel: 'Ny', forfattere: 'A', aar: '2026', lenke })
    expect((await skriv([{ ny: 'referanse', id: ny, innhold: nyRef('https://example.org/egen') }, { sett: ny, innhold: nyRef('') }]))?.message).toContain(
      'må ha en lenke',
    )
    expect(
      (await skriv([{ ny: 'referanse', id: ny, innhold: nyRef('https://example.org/egen') }, { sett: ny, innhold: nyRef(`https://example.org/gren/${lopenummer}`) }]))
        ?.message,
    ).toContain('Bruk den')
    expect(
      (
        await skriv([
          { ny: 'referanse', innhold: nyRef('https://example.org/a') },
          { ny: 'referanse', id: ny, innhold: nyRef('https://example.org/b') },
          { sett: ny, innhold: nyRef('https://example.org/a') },
        ])
      )?.message,
    ).toContain('alt en ny referanse med lenken')
    expect(await skriv([{ ny: 'referanse', id: ny, innhold: nyRef('https://example.org/egen') }, { sett: ny, innhold: nyRef('https://example.org/egen') }])).toBeNull()
    expect((await feilFra(() => agent(chatgpt, 'skriv', { gren: g.id, forventet_revisjon: 0, endringer: [{ rapport: null }] })))?.code).toBe('42501')
    expect((await feilFra(() => agent(claude, 'skriv', { gren: g.id, forventet_revisjon: 3, endringer: [{ rapport: null }] })))?.code).toBe('PT409')
  })

  it('melder en feil databasen ville stoppet, uten å stoppe lagringen i grenen', async () => {
    const s = await nyFagside()
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Feil' })
    // To tekstkort i samme panel er ikke lov på siden.
    const svar = await agent<{ teknisk: Teknisk }>(claude, 'skriv', {
      gren: g.id,
      forventet_revisjon: 0,
      endringer: [{ ny: 'innholdselement', innhold: kort(s.side, 'dosering', 'Et kort til') }],
    })
    expect(svar.teknisk.ok).toBe(false)
    expect(svar.teknisk.feil).toBeTruthy()
    expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: g.id, revisjon: 1 })))?.message).toContain('Prøvepubliseringen må bestå')
  })
})

describe('kontrollen', () => {
  it('går gjennom kontrollrunder, og en godkjenning gjelder nøyaktig én revisjon', async () => {
    const k = await kuratertGren()
    expect(k.svar.teknisk).toMatchObject({ ok: true, rapport_ok: true })

    expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })))?.message).toMatch(/dekningsmatrise mangler.*evidensjournal mangler.*selvtest mangler/)
    // Tomme eller mangelfulle dokumenter er ikke nok: grenen sendes ikke til kontroll, og feilen sier hva som mangler.
    const gyldige = await gyldigeDokumenter()
    const matrise = gyldige.dekningsmatrise as { omrader: Json[] }
    for (const [art, innhold, melding] of [
      ['dekningsmatrise', {}, 'dekningsmatrise: omrader må være en liste'],
      ['dekningsmatrise', { ...matrise, omrader: matrise.omrader.slice(1) }, 'dekningsmatrise: identitet står 0 ganger'],
      ['dekningsmatrise', { ...matrise, omrader: [{ ...matrise.omrader[0], kilder: [''] }, ...matrise.omrader.slice(1)] }, 'uten tomme oppføringer'],
      ['selvtest', {}, 'selvtest: krav må være en liste'],
      ['selvtest', { ...gyldige.selvtest, porter: [{ port: 'provepublisering', status: 'gjenstar', bevis: 'Ikke kjørt' }] }, 'porten provepublisering er ikke bestått (gjenstar)'],
      ['evidensjournal', { kunnskapsgrense: '2026-10-16', hovedkilder: [], sok: [{ domene: '', hva: ' ' }] }, 'evidensjournal: hovedkilder må ha minst én kilde'],
    ] as const) {
      await medDokumenter(k.gren)
      await agent(claude, 'dokument', { gren: k.gren, art, innhold })
      expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })))?.message).toContain(melding)
    }
    expect((await adm<{ manglende_dokumenter: string[] }>('les', { gren: k.gren })).manglende_dokumenter).toEqual(['evidensjournal'])
    await medDokumenter(k.gren)
    expect((await adm<{ manglende_dokumenter: string[] }>('les', { gren: k.gren })).manglende_dokumenter).toEqual([])
    expect((await agent<Sammendrag>(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })).status).toBe('klar')
    expect((await feilFra(() => agent(claude, 'skriv', { gren: k.gren, forventet_revisjon: 1, endringer: [{ rapport: null }] })))?.message).toContain(
      'kan ikke endres',
    )

    // Kuratoren kan ikke vurdere selv; kontrolløren ber om endringer.
    expect((await feilFra(() => agent(claude, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'godkjent', begrunnelse: 'Selv' })))?.code).toBe('42501')
    // Også en godkjenning må si hva som er kontrollert.
    for (const begrunnelse of [undefined, '', '   ']) {
      const feil = await feilFra(() => agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'godkjent', begrunnelse }))
      expect(feil).toMatchObject({ code: '22023', message: expect.stringContaining('må ha en begrunnelse') })
    }
    const tilbake = await agent<Sammendrag>(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Doseringen trenger kilde.' })
    expect(tilbake.status).toBe('tilbakemelding')

    const rettet = await agent<{ status: string; revisjon: number }>(claude, 'skriv', {
      gren: k.gren,
      forventet_revisjon: 1,
      endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', 'Ny dosering, rettet', { referanser: [k.nyRef] }) }],
    })
    expect(rettet).toMatchObject({ status: 'retting', revisjon: 2 })
    expect((await agent<Sammendrag>(claude, 'til_kontroll', { gren: k.gren, revisjon: 2 })).runde).toBe(2)

    // En godkjenning av den forrige revisjonen avvises.
    expect((await feilFra(() => agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 2, beslutning: 'godkjent', begrunnelse: 'Gammel' })))?.code).toBe('PT409')
    expect((await agent<Sammendrag>(chatgpt, 'vurder', { gren: k.gren, revisjon: 2, runde: 2, beslutning: 'godkjent', begrunnelse: 'Rettet.' })).status).toBe(
      'godkjent',
    )

    // En ny endring etter godkjenningen opphever den.
    await agent(claude, 'skriv', {
      gren: k.gren,
      forventet_revisjon: 2,
      endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', 'Ny dosering, endret etter godkjenning', { referanser: [k.nyRef] }) }],
    })
    const lest = await adm<{ status: string; hindringer: string[] }>('les', { gren: k.gren })
    expect(lest.status).toBe('retting')
    expect(lest.hindringer.join(' ')).toContain('ikke faglig godkjent')
    expect((await feilFra(() => agent(claude, 'publiser', { gren: k.gren, revisjon: 3 })))?.message).toContain('Bare en godkjent gren')
  })

  it('godtar bare en selvtest der hvert obligatoriske krav og hver port står én gang og er bestått', async () => {
    const { selvtest } = (await gyldigeDokumenter()) as { selvtest: { krav: Json[]; porter: Json[] } }
    const feil = async (innhold: Json) =>
      (await kall.fasit<{ f: string[] }>(`select kuratering.dokumentfeil('selvtest', $1::jsonb) as f`, [JSON.stringify(innhold)]))[0]!.f
    const medKrav = (nokkel: string, endring: Record<string, string>) => ({
      ...selvtest,
      krav: selvtest.krav.map((k) => ((k as { krav: string }).krav === nokkel ? { ...(k as object), ...endring } : k)),
    })

    expect(await feil(selvtest)).toEqual([])
    // Et stoff uten norsk preparatomtale: bare kravene om preparatomtalene kan være ikke_relevant.
    expect(await feil(medKrav('kildetroskap_preparatomtale', { status: 'ikke_relevant', bevis: 'Ingen norsk preparatomtale' }))).toEqual([])

    for (const [innhold, melding] of [
      [{ ...selvtest, porter: selvtest.porter.map((p) => ({ ...(p as object), status: 'gjenstar' })) }, 'porten funksjonstest er ikke bestått (gjenstar)'],
      [{ ...selvtest, porter: [...selvtest.porter.slice(0, 3), { port: 'funksjonstest', status: 'ikke_bestatt', bevis: 'Feilet' }] }, 'porten funksjonstest er ikke bestått (ikke_bestatt)'],
      [medKrav('evidensstyrke', { status: 'ikke_bestatt' }), 'kravet evidensstyrke er ikke bestått (ikke_bestatt)'],
      [medKrav('ingenting_finnes_pa', { status: 'ikke_relevant' }), 'kravet ingenting_finnes_pa gjelder alltid og kan ikke være ikke_relevant'],
      [medKrav('faste_kort', { bevis: ' ' }), 'selvtest: krav må være en liste der hver oppføring har krav, status og bevis'],
      [{ ...selvtest, krav: selvtest.krav.slice(1) }, 'kravet kildetroskap_preparatomtale mangler'],
      [{ ...selvtest, krav: [...selvtest.krav, selvtest.krav[0]] }, 'kravet kildetroskap_preparatomtale står 2 ganger'],
      [{ ...selvtest, porter: [...selvtest.porter, { port: 'Alt ser fint ut', status: 'bestatt', bevis: 'Ja' }] }, 'Alt ser fint ut er ikke et av punktene i porter'],
      [{ ...selvtest, porter: [] }, 'selvtest: porter må være en liste'],
    ] as const) {
      expect((await feil(innhold)).join(' | ')).toContain(melding)
    }

    // Den gamle, løse formen med ett vilkårlig krav og én port holder ikke lenger.
    const lost = await feil({
      krav: [{ krav: 'Hver påstand har kilde', status: 'bestatt', bevis: 'Dekningsmatrisen' }],
      porter: [{ port: 'Prøvepubliseringen', status: 'bestatt', bevis: 'Revisjon 1' }],
    })
    expect(lost).toEqual(expect.arrayContaining(['selvtest: kravet offentlig_repo mangler.', 'selvtest: porten funksjonstest mangler.']))
    expect(lost.length).toBeGreaterThanOrEqual(15)
  })

  it('fører kort sikkerhetsfilteret stoppet som utsatt, urørt eller ikke lagt til, og selvtesten må si at de ikke er kontrollert', async () => {
    const k = await kuratertGren('Utsattstoff')
    const gyldige = await gyldigeDokumenter()
    const URORT = 'toksisitet_forgiftning/Toksiske konsentrasjoner'
    const MANGLER = 'viktige_data/alvorlig_intoksikasjon'
    const utsatt = (nokkel: string, endring: Json = {}) => ({
      nokkel,
      status: 'utsatt_sikkerhetsfilter',
      begrunnelse: 'Stoppet av sikkerhetsfilteret: syntetisk begrunnelse.',
      kilder: [],
      sok: ['Syntetisk forsøk i en egen kort økt'],
      artefakt: '',
      bevis: '',
      ...endring,
    })
    const matrise = (omrader: Record<string, Json>) => ({
      ...(gyldige.dekningsmatrise as Json),
      omrader: (gyldige.dekningsmatrise as { omrader: Json[] }).omrader.map((o) => omrader[o.nokkel as string] ?? o),
    })
    // Kortet står urørt fra grunnversjonen (med kilden det har der), eller det er ikke lagt til: begge uten bevis.
    const begge = matrise({ [URORT]: utsatt(URORT, { kilder: ['Kilden kortet har i grunnversjonen'] }), [MANGLER]: utsatt(MANGLER) })
    const dbFeil = async (art: string, innhold: unknown) =>
      (await kall.fasit<{ f: string[] }>(`select kuratering.dokumentfeil($1, $2::jsonb) as f`, [art, JSON.stringify(innhold)]))[0]!.f
    expect(await dbFeil('dekningsmatrise', begge)).toEqual([])
    // Men det må si hva som ble forsøkt, og ha en begrunnelse.
    expect(await dbFeil('dekningsmatrise', matrise({ [MANGLER]: utsatt(MANGLER, { sok: [] }) }))).toEqual([
      `dekningsmatrise: ${MANGLER}: et område sikkerhetsfilteret stoppet, må si hva som ble forsøkt (sok).`,
    ])
    expect(await dbFeil('dekningsmatrise', matrise({ [MANGLER]: utsatt(MANGLER, { begrunnelse: ' ' }) }))).toEqual([`dekningsmatrise: ${MANGLER} mangler begrunnelse.`])

    // Selvtesten må nevne hvert utsatt punkt i beviset for porten dekning; en del av en lengre nøkkel teller ikke.
    const utsatteFeil = async (bevis: string, m: unknown = begge) =>
      (
        await kall.fasit<{ f: string[] }>(`select kuratering.selvtest_utsatte_feil($1::jsonb, $2::jsonb) as f`, [
          JSON.stringify({ porter: [{ port: 'dekning', status: 'bestatt', bevis }] }),
          JSON.stringify(m),
        ])
      )[0]!.f
    const melding = (nokkel: string) => `selvtest: beviset for porten dekning må nevne ${nokkel}, som sikkerhetsfilteret stoppet og ikke er kontrollert.`
    expect(await utsatteFeil('Syntetisk bevis')).toEqual([melding(URORT), melding(MANGLER)].sort())
    expect(await utsatteFeil(`Ikke kontrollert: ${MANGLER}.`)).toEqual([melding(URORT)])
    expect(await utsatteFeil(`Ikke kontrollert: ${URORT}; ${MANGLER}.`)).toEqual([])
    expect(await utsatteFeil(`Ikke kontrollert: ${URORT}.`, matrise({ toksisitet_forgiftning: utsatt('toksisitet_forgiftning') }))).toEqual([melding('toksisitet_forgiftning')])
    expect(await utsatteFeil('Syntetisk bevis', gyldige.dekningsmatrise)).toEqual([])

    // Sammen med de andre dokumentene i grenen: en selvtest som ikke sier det, stopper til_kontroll.
    await medDokumenter(k.gren)
    await agent(claude, 'dokument', { gren: k.gren, art: 'dekningsmatrise', innhold: begge })
    expect((await adm<{ manglende_dokumenter: string[] }>('les', { gren: k.gren })).manglende_dokumenter).toEqual(['selvtest'])
    expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })))?.message).toContain(melding(MANGLER))
    const selvtest = gyldige.selvtest as { krav: Json[]; porter: Json[] }
    await agent(claude, 'dokument', {
      gren: k.gren,
      art: 'selvtest',
      innhold: { ...selvtest, porter: selvtest.porter.map((p) => (p.port === 'dekning' ? { ...p, bevis: `Dekker modellen. Stoppet av sikkerhetsfilteret, ikke kontrollert: ${URORT}; ${MANGLER}.` } : p)) },
    })
    expect((await adm<{ manglende_dokumenter: string[] }>('les', { gren: k.gren })).manglende_dokumenter).toEqual([])
    expect((await agent<Sammendrag>(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })).status).toBe('klar')

    // Køen får nøklene til de utsatte punktene, i modellens rekkefølge, og ingen fagtekst.
    const ko = await db.transaction(async (tx) => {
      await tx.query(`select set_config('role', 'service_role', true)`)
      return (await tx.query<{ s: Json[] }>('select public.kuratering_kostatus() as s')).rows[0]!.s
    })
    expect(ko.find((g) => g.id === k.gren)!.utsatte).toEqual([MANGLER, URORT])
    expect(JSON.stringify(ko)).not.toContain('Stoppet av sikkerhetsfilteret')
  })

  it('lar en administrator vurdere, stanse, gjenoppta og forkaste', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    expect((await adm<Sammendrag>('stans', { gren: k.gren, grunn: 'Pause' })).status).toBe('stanset')
    expect((await feilFra(() => agent(claude, 'skriv', { gren: k.gren, forventet_revisjon: 1, endringer: [{ rapport: null }] })))?.code).toBe('22023')
    expect((await adm<Sammendrag>('gjenoppta', { gren: k.gren })).status).toBe('retting')
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    expect((await adm<Sammendrag>('vurder', { gren: k.gren, revisjon: 1, runde: 2, beslutning: 'godkjent', begrunnelse: 'Kontrollert av Gro.' })).status).toBe(
      'godkjent',
    )
    expect((await adm<Sammendrag>('forkast', { gren: k.gren })).status).toBe('arkivert')
    expect(JSON.stringify(await publisert(k.slug))).toContain('Gammel dosering')
  })
})

describe('publiseringen', () => {
  it('publiserer hele grenen samlet, med rapporten og én ny sideversjon', async () => {
    const k = await kuratertGren()
    await tilGodkjent(k.gren)
    const versjonerFor = (await kall.fasit<{ n: number }>('select count(*)::int as n from public.sideversjoner where infoside = $1', [k.side]))[0]!.n

    const svar = await adm<{ ok: boolean; versjon: number }>('publiser', { gren: k.gren, revisjon: 1 })
    expect(svar.ok).toBe(true)

    const lest = await publisert<{ elementer: { id: string; innhold: { panel: string } }[] }>(k.slug)
    const side = JSON.stringify(lest)
    expect(side).toContain('Ny dosering')
    expect(side).toContain('Ny kinetikk')
    expect(side).toContain('Ny kilde')
    expect(lest.elementer.find((e) => e.id === k.indikasjon)!.innhold.panel).toBe('fjernet')

    const versjoner = await kall.fasit<{ nr: number; endring_id: string; opphav: string }>(
      'select nr, endring_id, opphav from public.sideversjoner where infoside = $1 order by nr desc',
      [k.side],
    )
    expect(versjoner).toHaveLength(versjonerFor + 1)
    expect(svar.versjon).toBe(versjoner[0]!.nr)
    expect(versjoner[0]!.opphav).toBe('gren')

    const [endring] = await kall.fasit<{ agent: string; art: string; gren: string; utfort_av: string; rapport: Json; oppsummering: string }>(
      'select agent, art, gren, utfort_av, rapport, oppsummering from public.innholdsendringer where id = $1',
      [versjoner[0]!.endring_id],
    )
    expect(endring).toMatchObject({ agent: 'claude-monografkurator', art: 'kuratering', gren: k.gren, utfort_av: admin, oppsummering: 'Syntetisk kuratering' })
    expect(JSON.stringify(endring!.rapport)).toContain('Doseringen skrevet om')

    // Revisjonene er skrevet av kuratoren og publisert av administratoren.
    const revisjoner = await kall.revisjoner(k.dosering)
    expect(revisjoner.at(-1)).toMatchObject({ utfort_av_fornavn: 'Claude', utfort_av_etternavn: 'monografikurator' })
    expect(revisjoner.at(-1)!.innhold).toMatchObject({ panel: 'dosering' })
    const [publisering] = await kall.fasit<{ utfort_av: string }>(
      'select utfort_av from public.objektpubliseringer where objekt_id = $1 order by revisjon desc limit 1',
      [k.dosering],
    )
    expect(publisering!.utfort_av).toBe(admin)
    await kall.forventSamsvar(k.dosering)

    const etter = await adm<Sammendrag>('les', { gren: k.gren })
    expect(etter).toMatchObject({ status: 'publisert', publisert_versjon: svar.versjon })
    expect((await agent<Sammendrag>(claude, 'apne', { stoff: k.slug, formaal: 'Neste' })).status).toBe('arbeid')
  })

  it('kan publiseres av kuratoren selv etter en uavhengig godkjenning', async () => {
    const k = await kuratertGren()
    expect((await feilFra(() => agent(chatgpt, 'publiser', { gren: k.gren, revisjon: 1 })))?.code).toBe('42501')
    await tilGodkjent(k.gren)
    // Dokumentene kontrolløren vurderte, kan ikke byttes ut etter godkjenningen.
    expect((await feilFra(() => agent(claude, 'dokument', { gren: k.gren, art: 'evidensjournal', innhold: { annen: true } })))?.message).toContain(
      'få nye dokumenter',
    )
    expect((await agent<{ ok: boolean }>(claude, 'publiser', { gren: k.gren, revisjon: 1 })).ok).toBe(true)
    expect(JSON.stringify(await publisert(k.slug))).toContain('Ny kinetikk')
  })

  it('gir revisjonene en kilde som får plass og kan leses, uansett hvor langt formålet er', async () => {
    const kilde = async (formaal: string, revisjon = 1) =>
      (await kall.fasit<{ k: string }>('select kuratering.revisjonskilde($1, $2) as k', [formaal, revisjon]))[0]!.k
    const ord = (tegn: number) => 'Syntetisk formål med mange ord '.repeat(20).slice(0, tegn - 1) + 'x'

    // Et formål som får plass, står som før: 17 tegn foran, 17 bak, og 266 til formålet i første revisjon.
    expect(await kilde('Syntetisk kuratering')).toBe('Kurateringsgren: Syntetisk kuratering (grenrevisjon 1)')
    expect(await kilde(ord(266))).toBe(`Kurateringsgren: ${ord(266)} (grenrevisjon 1)`)
    expect(await kilde(ord(266))).toHaveLength(300)
    expect(await kilde(ord(265), 10)).toBe(`Kurateringsgren: ${ord(265)} (grenrevisjon 10)`)

    // Ett tegn mer, og formålet kortes ved en ordgrense og merkes, så halen alltid står.
    for (const [formaal, revisjon] of [[ord(267), 1], [ord(266), 10], [ord(336), 3], [ord(500), 1], [ord(500), 12345]] as const) {
      const k = await kilde(formaal, revisjon)
      const hale = `… (grenrevisjon ${revisjon})`
      expect(k.length).toBeLessThanOrEqual(300)
      expect(k.length).toBeGreaterThan(300 - 45)
      expect(k.startsWith('Kurateringsgren: Syntetisk formål')).toBe(true)
      expect(k.endsWith(hale)).toBe(true)
      const beholdt = k.slice('Kurateringsgren: '.length, -hale.length)
      expect(formaal.startsWith(`${beholdt} `)).toBe(true)
      expect(beholdt).toBe(beholdt.trimEnd())
    }
    // Uten en ordgrense i nærheten kuttes det der plassen tar slutt.
    expect(await kilde('y'.repeat(500))).toBe(`Kurateringsgren: ${'y'.repeat(265)}… (grenrevisjon 1)`)
    expect(await kilde(`${'y'.repeat(200)} ${'z'.repeat(299)}`)).toBe(`Kurateringsgren: ${'y'.repeat(200)} ${'z'.repeat(64)}… (grenrevisjon 1)`)

    // Hele veien: en gren med det lengste formålet som kan lagres, prøvepubliseres og publiseres.
    const k = await kuratertGren('Langt formål', ord(500))
    expect(k.svar.teknisk).toMatchObject({ ok: true, rapport_ok: true })
    await tilGodkjent(k.gren)
    expect((await adm<{ ok: boolean }>('publiser', { gren: k.gren, revisjon: 1 })).ok).toBe(true)
    const [revisjon] = await kall.fasit<{ kilde: string }>(
      'select kilde from public.objektrevisjoner where objekt_id = $1 order by revisjon desc limit 1',
      [k.dosering],
    )
    expect(revisjon!.kilde).toBe(await kilde(ord(500)))
    expect(revisjon!.kilde.length).toBeLessThanOrEqual(300)
    expect(revisjon!.kilde).toMatch(/^Kurateringsgren: Syntetisk formål .*… \(grenrevisjon 1\)$/)
  })

  it('stopper ved en konflikt med hovedversjonen, og godkjenningen faller bort når grenen oppdateres', async () => {
    const k = await kuratertGren()
    await tilGodkjent(k.gren)
    // Noen publiserer doseringen på vanlig måte i mellomtiden.
    await kall.lagre(k.dosering, 1, kort(k.side, 'dosering', 'Manuell dosering'))
    await kall.publiser(k.dosering, 2)
    const telt = await antall()

    const svar = await adm<{ ok: boolean; status: string; kode: string }>('publiser', { gren: k.gren, revisjon: 1 })
    expect(svar).toMatchObject({ ok: false, status: 'blokkert', kode: 'PT409' })
    expect(svar).not.toHaveProperty('aarsak')
    expect(await antall()).toEqual(telt)
    expect(JSON.stringify(await publisert(k.slug))).toContain('Manuell dosering')

    const oppdatert = await agent<Sammendrag & { endret_i_hovedversjonen: string[] }>(claude, 'oppdater_grunnlag', { gren: k.gren })
    expect(oppdatert).toMatchObject({ status: 'retting', revisjon: 2, konflikt: false, endret_i_hovedversjonen: [k.dosering] })
    const lest = await adm<{ hindringer: string[] }>('les', { gren: k.gren })
    expect(lest.hindringer.join(' ')).toContain('ikke faglig godkjent')
  })

  it('overtar ikke et upublisert utkast fra vanlig redigering, og sier at det er det som står i veien', async () => {
    const k = await kuratertGren()
    await tilGodkjent(k.gren)
    await kall.lagre(k.dosering, 1, kort(k.side, 'dosering', 'Påbegynt manuelt'))
    type Stoppet = { ok: boolean; status: string; feil: string; kode: string; aarsak?: string; objekter?: { id: string; type: string }[] }
    const publiser = () => adm<Stoppet>('publiser', { gren: k.gren, revisjon: 1 })
    const svar = await publiser()
    // Samme kode som en samtidighetskonflikt, men årsaken og objektene står for seg, og grenen er fortsatt godkjent.
    expect(svar).toMatchObject({
      ok: false,
      status: 'godkjent',
      kode: 'PT409',
      aarsak: 'utkast_i_veien',
      objekter: [{ id: k.dosering, type: 'innholdselement' }],
    })
    expect(svar.feil).toBe(
      `Objektet ${k.dosering} har et upublisert utkast fra vanlig redigering. Det må publiseres eller tilbakestilles i appen før grenen kan publiseres.`,
    )
    const [utkast] = await kall.fasit<{ revisjon: number }>(`select revisjon from public.objekttilstander where objekt_id = $1 and tilstand = 'utkast'`, [
      k.dosering,
    ])
    expect(utkast!.revisjon).toBe(2)
    expect(JSON.stringify((await kall.revisjoner(k.dosering)).at(-1)!.innhold)).toContain('Påbegynt manuelt')

    // Et nytt forsøk stopper likt, og hendelsen føres én gang.
    expect(await publiser()).toMatchObject({ ok: false, status: 'godkjent', aarsak: 'utkast_i_veien' })
    const lest = await adm<{ status: string; hendelser: { hendelse: string; fra?: string; til?: string; data?: Json }[] }>('les', { gren: k.gren })
    expect(lest.status).toBe('godkjent')
    expect(lest.hendelser.filter((h) => h.hendelse === 'publisering_feilet')).toMatchObject([
      { fra: 'godkjent', til: 'godkjent', data: { kode: 'PT409', aarsak: 'utkast_i_veien', objekter: [{ id: k.dosering, type: 'innholdselement' }] } },
    ])

    // Utkastet tilbakestilles til det publiserte i appen. Det er en ny revisjon, men ingenting å miste:
    // grenen publiseres uten ny kontroll, og tilbakestillingen selv publiserer ingenting.
    await kall.gjenopprett(k.dosering, 2, 1)
    expect(JSON.stringify(await publisert(k.slug))).not.toContain('Ny dosering')
    expect(await publiser()).toMatchObject({ ok: true, status: 'publisert' })
    expect(JSON.stringify(await publisert(k.slug))).toContain('Ny dosering')
    expect(JSON.stringify(await publisert(k.slug))).not.toContain('Påbegynt manuelt')
  })

  it('prøvepubliseringen sier også at et utkast står i veien, og nevner alle objektene', async () => {
    const s = await nyFagside()
    await kall.lagre(s.dosering, 1, kort(s.side, 'dosering', 'Påbegynt manuelt'))
    await kall.lagre(s.indikasjon, 1, kort(s.side, 'indikasjon', 'Også påbegynt'))
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Syntetisk kuratering' })
    const svar = await agent<{ teknisk: Provepublisering }>(claude, 'skriv', {
      gren: g.id,
      forventet_revisjon: 0,
      endringer: [
        { sett: s.dosering, innhold: kort(s.side, 'dosering', 'Ny dosering') },
        { sett: s.indikasjon, innhold: kort(s.side, 'indikasjon', 'Ny indikasjon') },
        { rapport: { oppsummering: 'Syntetisk', seksjoner: [{ seksjon: 'dosering', endret: ['Skrevet om'] }, { seksjon: 'indikasjon', endret: ['Skrevet om'] }] } },
      ],
    })
    const ider = [s.dosering, s.indikasjon].sort()
    expect(svar.teknisk).toMatchObject({ ok: false, kode: 'PT409', aarsak: 'utkast_i_veien' })
    expect(svar.teknisk.objekter?.map((o) => o.id).sort()).toEqual(ider)
    expect(svar.teknisk.feil).toBe(
      `Objektene ${ider.join(', ')} har et upublisert utkast fra vanlig redigering. Det må publiseres eller tilbakestilles i appen før grenen kan publiseres.`,
    )
  })

  it('tar bivirkningsimportene i grenen med i publiseringen, og bare da', async () => {
    const s = await nyFagside('Bivirkningsgren')
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'SPC' })
    const imp = structuredClone(MAL)
    imp.stoff = s.slug
    const telt = await antall()
    const svar = await agent<{ teknisk: Teknisk }>(claude, 'skriv', {
      gren: g.id,
      forventet_revisjon: 0,
      endringer: [
        { bivirkninger: { importer: [imp] } },
        { rapport: { oppsummering: 'SPC lagt inn', seksjoner: [{ seksjon: 'bivirkninger', nytt: ['Bivirkningene fra preparatomtalen'] }] } },
      ],
    })
    expect(svar.teknisk).toMatchObject({ ok: true, rapport_ok: true })
    expect((await antall()).kilder).toBe(telt.kilder)
    const lest = await agent<{ grenrevisjon: { forhandsvisning: { bivirkninger: { kilder: unknown[] } } } }>(chatgpt, 'les', { gren: g.id })
    expect(lest.grenrevisjon.forhandsvisning.bivirkninger.kilder).toHaveLength(1)
    // En tråd kan festes til preparatomtalen i grenen, men ikke til en som ikke finnes.
    await agent(chatgpt, 'kommenter', { gren: g.id, anker: { kilde: imp.kilde.nokkel }, tekst: 'Kontroller frekvensene.' })
    expect((await feilFra(() => agent(chatgpt, 'kommenter', { gren: g.id, anker: { kilde: 'oppdiktet-spc' }, tekst: 'x' })))?.message).toContain('preparatomtalen')

    await tilGodkjent(g.id)
    expect((await adm<{ ok: boolean }>('publiser', { gren: g.id, revisjon: 1 })).ok).toBe(true)
    const [lestEtter] = await kall.fasit<{ b: { kilder: unknown[] } }>('select public.les_bivirkninger($1) as b', [s.slug])
    expect(lestEtter!.b.kilder).toHaveLength(1)
  })
})

describe('delte referanser', () => {
  const nyLenke = () => `https://example.org/delt/${crypto.randomUUID()}`

  /** En gren på en ny fagside der doseringskortet siterer en ny referanse, både som kilde og i teksten. */
  async function grenMedReferanse(id: string, lenke: string) {
    const s = await nyFagside('Delt kilde')
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Delt kilde' })
    const dokument = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dosering med delt kilde' }, { type: 'sitering', attrs: { referanser: [id] } }] }] }
    const svar = await agent<{ teknisk: Teknisk }>(claude, 'skriv', {
      gren: g.id,
      forventet_revisjon: 0,
      endringer: [
        { ny: 'referanse', id, innhold: { tittel: 'Delt kilde', forfattere: 'C', aar: '2026', lenke } },
        { sett: s.dosering, innhold: kort(s.side, 'dosering', '', { referanser: [id], data: { dokument } }) },
        {
          rapport: {
            oppsummering: 'Delt kilde',
            seksjoner: [{ seksjon: 'dosering', endret: ['Doseringen fikk en ny kilde'] }],
            kildegrunnlag: ['Delt kilde (2026)'],
          },
        },
      ],
    })
    expect(svar.teknisk).toMatchObject({ ok: true, rapport_ok: true })
    await tilGodkjent(g.id)
    return { ...s, gren: g.id }
  }

  const prov = async (gren: string) =>
    (await kall.fasit<{ t: Teknisk }>(`select kuratering.prov(g, kuratering.tilstand(g)) -> 'teknisk' as t from kuratering.grener g where g.id = $1`, [gren]))[0]!.t
  const medLenke = (lenke: string) => kall.fasit<{ objekt_id: string }>('select distinct objekt_id from public.referanser where lenke = $1', [lenke])
  const publiserteKoblinger = (objekt: string) =>
    kall.fasit<{ niva: string; referanse_id: string }>(
      `select niva::text, referanse_id from public.referansekoblinger where objekt_id = $1 and tilstand = 'publisert' order by nr`,
      [objekt],
    )

  for (const [hvordan, sammeId] of [
    ['med samme ID', true],
    ['med en annen ID og samme lenke', false],
  ] as const) {
    it(`bruker en ny referanse en annen gren alt har publisert, ${hvordan}`, async () => {
      const lenke = nyLenke()
      const forste = crypto.randomUUID()
      const andre = sammeId ? forste : crypto.randomUUID()
      const a = await grenMedReferanse(forste, lenke)
      const b = await grenMedReferanse(andre, lenke)
      expect((await adm<{ ok: boolean }>('publiser', { gren: a.gren, revisjon: 1 })).ok).toBe(true)

      // Prøvepubliseringen og publiseringen av den andre grenen går, og lager ingen ny referanse.
      expect(await prov(b.gren)).toMatchObject({ ok: true, rapport_ok: true })
      expect(await medLenke(lenke)).toEqual([{ objekt_id: forste }])
      expect((await adm<{ ok: boolean }>('publiser', { gren: b.gren, revisjon: 1 })).ok).toBe(true)
      expect(await adm<Sammendrag>('les', { gren: b.gren })).toMatchObject({ status: 'publisert' })

      expect(await medLenke(lenke)).toEqual([{ objekt_id: forste }])
      expect((await kall.fasit<{ n: number }>('select count(*)::int as n from public.redigerbare_objekter where id = $1', [andre]))[0]!.n).toBe(sammeId ? 1 : 0)
      // Kortet på den andre siden siterer den publiserte referansen, som kilde og i teksten.
      expect(await publiserteKoblinger(b.dosering)).toEqual([
        { niva: 'element', referanse_id: forste },
        { niva: 'inline', referanse_id: forste },
      ])
      const side = JSON.stringify(await publisert(b.slug))
      expect(side).toContain('Dosering med delt kilde')
      if (!sammeId) expect(side).not.toContain(andre)
      await kall.forventSamsvar(b.dosering)
    })
  }

  const utkastrevisjon = async (objekt: string) =>
    (await kall.fasit<{ revisjon: number }>('select revisjon from public.objektstatus where id = $1', [objekt]))[0]!.revisjon

  for (const [hva, sammeId] of [
    ['et upublisert utkast med en annen lenke', true],
    ['et arkivert utkast', false],
  ] as const) {
    it(`bruker ikke en publisert referanse som har ${hva}, men stopper som en konflikt`, async () => {
      const lenke = nyLenke()
      const forste = crypto.randomUUID()
      const a = await grenMedReferanse(forste, lenke)
      const b = await grenMedReferanse(sammeId ? forste : crypto.randomUUID(), lenke)
      expect((await adm<{ ok: boolean }>('publiser', { gren: a.gren, revisjon: 1 })).ok).toBe(true)

      // Noen redigerer den publiserte referansen på vanlig måte uten å publisere.
      const innhold = { tittel: 'Delt kilde', forfattere: 'C', aar: '2026', lenke }
      if (sammeId) {
        await kall.lagre(forste, await utkastrevisjon(forste), { ...innhold, lenke: nyLenke() })
      } else {
        // En sitert referanse kan ikke arkiveres; kortet slutter å sitere den i utkastet først.
        await kall.lagre(a.dosering, await utkastrevisjon(a.dosering), kort(a.side, 'dosering', 'Uten kilden'))
        await kall.lagre(forste, await utkastrevisjon(forste), { ...innhold, arkivert: true })
      }

      expect(await prov(b.gren)).toMatchObject({ ok: false, kode: 'PT409' })
      const telt = await antall()
      const svar = await adm<{ ok: boolean; status: string; kode: string; feil: string }>('publiser', { gren: b.gren, revisjon: 1 })
      expect(svar).toMatchObject({ ok: false, status: 'blokkert', kode: 'PT409' })
      expect(svar.feil).toContain('under redigering')
      expect(await antall()).toEqual(telt)
      expect(await medLenke(lenke)).toEqual([{ objekt_id: forste }])
      expect(JSON.stringify(await publisert(b.slug))).toContain('Gammel dosering')
    })
  }

  // PGlite kjører én transaksjon om gangen, så to samtidige publiseringer kan
  // ikke prøves her; låsen per lenke de ville ventet på, kan det.
  it('låser hver ny lenke på tvers av sidene mens grenen publiseres', async () => {
    const lenke = nyLenke()
    const b = await grenMedReferanse(crypto.randomUUID(), lenke)
    const laaste = await db.transaction(async (tx) => {
      await tx.query('select kuratering.utfor(g, kuratering.tilstand(g), kuratering.forfatter(g), true) from kuratering.grener g where g.id = $1', [b.gren])
      const { rows } = await tx.query<{ n: number }>(
        `select count(*)::int as n from pg_locks l
         where l.locktype = 'advisory' and l.granted and l.pid = pg_backend_pid()
           and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('referanselenke:' || lower(btrim($1)), 0)`,
        [` ${lenke.toUpperCase()} `],
      )
      await tx.rollback()
      return rows[0]!.n
    })
    expect(laaste).toBe(1)
  })

  it('stopper som en konflikt når ID-en er tatt av en referanse med en annen lenke', async () => {
    const id = crypto.randomUUID()
    const a = await grenMedReferanse(id, nyLenke())
    const b = await grenMedReferanse(id, nyLenke())
    expect((await adm<{ ok: boolean }>('publiser', { gren: a.gren, revisjon: 1 })).ok).toBe(true)

    expect(await prov(b.gren)).toMatchObject({ ok: false, kode: 'PT409' })
    const telt = await antall()
    const svar = await adm<{ ok: boolean; status: string; kode: string; feil: string }>('publiser', { gren: b.gren, revisjon: 1 })
    expect(svar).toMatchObject({ ok: false, status: 'blokkert', kode: 'PT409' })
    expect(svar.feil).toContain('alt er i bruk')
    const [grunn] = await kall.fasit<{ status_grunn: string }>('select status_grunn from kuratering.grener where id = $1', [b.gren])
    expect(grunn!.status_grunn).toMatch(/^Konflikt: /)
    expect(await antall()).toEqual(telt)
    expect(JSON.stringify(await publisert(b.slug))).toContain('Gammel dosering')
  })
})

describe('gjenopprettingen', () => {
  const versjonNaa = async (side: string) =>
    (await kall.fasit<{ nr: number }>('select max(nr)::int as nr from public.sideversjoner where infoside = $1', [side]))[0]!.nr
  const importer = (slug: string, tekst: string) => {
    const imp = structuredClone(MAL)
    imp.stoff = slug
    imp.organsystemer[0].frekvenser[0].bivirkninger[0] = tekst
    return db.query('select bivirkninger.importer($1::jsonb)', [JSON.stringify(imp)])
  }
  const innholdIVersjon = async (slug: string, nr: number) => {
    const [v] = await kall.fasit<{ v: { elementer: { id: string; innhold: Json }[]; bivirkninger: unknown[] } }>(
      'select public.les_sideversjon($1, $2) as v',
      [slug, nr],
    )
    return v!.v
  }

  /** En side der doseringen er skrevet om, indikasjonen fjernet, et kort lagt til og en bivirkningskilde importert etter `nr`. */
  async function endretSide() {
    const s = await nyFagside('Gjenopprettstoff')
    await importer(s.slug, 'Syntetisk hodepine')
    const nr = await versjonNaa(s.side)
    await kall.lagre(s.dosering, 1, kort(s.side, 'dosering', 'Senere dosering'))
    await kall.publiser(s.dosering, 2)
    await kall.lagre(s.indikasjon, 1, { ...kort(s.side, 'fjernet', 'Gammel indikasjon'), referanser: [s.ref] })
    await kall.publiser(s.indikasjon, 2)
    const senere = (await kall.opprett('innholdselement', kort(s.side, 'farmakokinetikk', 'Senere kinetikk'))).id
    await kall.publiser(senere, 1)
    const imp = structuredClone(MAL)
    imp.stoff = s.slug
    imp.kilde.nokkel = 'senere-kilde'
    await db.query('select bivirkninger.importer($1::jsonb)', [JSON.stringify(imp)])
    return { ...s, nr, senere }
  }

  it('tar en eldre versjon tilbake som en gren, forhåndsvist, og publiserer den som en ny versjon', async () => {
    const s = await endretSide()
    expect(JSON.stringify(await publisert(s.slug))).toContain('Senere dosering')
    const [biv] = await kall.les<{ gammel: { kilder: { nokkel: string }[] }; naa: { kilder: unknown[] } }>(
      leser,
      'select public.les_sideversjon_bivirkninger($1, $2) as gammel, public.les_bivirkninger($1) as naa',
      [s.slug, s.nr],
    )
    expect(biv!.gammel.kilder.map((k) => k.nokkel)).not.toContain('senere-kilde')
    expect(biv!.naa.kilder).toHaveLength(biv!.gammel.kilder.length + 1)

    expect((await feilFra(() => adm('gjenopprett_versjon', { stoff: s.slug, nr: s.nr }, leser)))?.code).toBe('42501')
    expect((await feilFra(() => agent(claude, 'gjenopprett_versjon', { stoff: s.slug, nr: s.nr })))?.code).toBe('22023')

    const telt = await antall()
    const g = await adm<Sammendrag & { fra_versjon: number; merknader: string[]; grenrevisjon: { teknisk: Teknisk; forhandsvisning: Json } }>(
      'gjenopprett_versjon',
      { stoff: s.slug, nr: s.nr, grunn: 'Feil i senere endring' },
    )
    expect(g).toMatchObject({ status: 'arbeid', art: 'gjenoppretting', revisjon: 1, fra_versjon: s.nr })
    expect(g.grenrevisjon.teknisk, JSON.stringify(g.grenrevisjon.teknisk)).toMatchObject({ ok: true })
    const visning = JSON.stringify(g.grenrevisjon.forhandsvisning)
    expect(visning).toContain('Gammel dosering')
    expect(visning).toContain('Gammel indikasjon')
    expect(visning).not.toContain('senere-kilde')
    // Ingenting er publisert ennå, og prøven har ikke etterlatt noe.
    expect(JSON.stringify(await publisert(s.slug))).toContain('Senere dosering')
    expect((await antall()).versjoner).toBe(telt.versjoner)

    const svar = await adm<{ ok: boolean; versjon: number }>('publiser', { gren: g.id, revisjon: 1 })
    expect(svar.ok).toBe(true)
    const [versjon] = await kall.fasit<{ opphav: string }>('select opphav from public.sideversjoner where infoside = $1 and nr = $2', [s.side, svar.versjon])
    expect(versjon!.opphav).toBe('gjenoppretting')

    // Kortene og bivirkningskildene er som i den gamle versjonen.
    const gammel = await innholdIVersjon(s.slug, s.nr)
    const ny = await innholdIVersjon(s.slug, svar.versjon)
    const kortene = (v: typeof gammel) => Object.fromEntries(v.elementer.map((e) => [e.id, e.innhold]))
    expect(kortene(ny)).toEqual(kortene(gammel))
    expect(ny.bivirkninger.map((b) => (b as { nokkel: string }).nokkel)).toEqual(gammel.bivirkninger.map((b) => (b as { nokkel: string }).nokkel))
    const lest = await publisert<{ elementer: { id: string; innhold: { panel: string } }[] }>(s.slug)
    expect(lest.elementer.find((e) => e.id === s.senere)!.innhold.panel).toBe('fjernet')
    await kall.forventSamsvar(s.indikasjon)

    const [endring] = await kall.fasit<{ gren: string; oppsummering: string; utfort_av: string }>(
      'select e.gren, e.oppsummering, e.utfort_av from public.innholdsendringer e join public.sideversjoner v on v.endring_id = e.id where v.infoside = $1 and v.nr = $2',
      [s.side, svar.versjon],
    )
    expect(endring).toMatchObject({ gren: g.id, utfort_av: admin })
    expect(endring!.oppsummering).toContain(`Gjenoppretting av versjon ${s.nr}`)
  })

  it('tar ikke tilbake den gjeldende versjonen, eller ved siden av en aktiv gren', async () => {
    const s = await nyFagside('Gjenopprettstopp')
    const naa = await versjonNaa(s.side)
    expect((await feilFra(() => adm('gjenopprett_versjon', { stoff: s.slug, nr: naa })))?.code).toBe('22023')
    expect((await feilFra(() => adm('gjenopprett_versjon', { stoff: s.slug, nr: naa + 5 })))?.code).toBe('PT404')
    await kall.lagre(s.dosering, 1, kort(s.side, 'dosering', 'Endret'))
    await kall.publiser(s.dosering, 2)
    await agent(claude, 'apne', { stoff: s.slug, formaal: 'Pågår' })
    expect((await feilFra(() => adm('gjenopprett_versjon', { stoff: s.slug, nr: naa })))?.code).toBe('PT409')
  })

  it('blokkeres når siden publiseres på nytt før gjenopprettingen er publisert', async () => {
    const s = await endretSide()
    const g = await adm<Sammendrag>('gjenopprett_versjon', { stoff: s.slug, nr: s.nr })
    await kall.lagre(s.dosering, 2, kort(s.side, 'dosering', 'Enda senere'))
    await kall.publiser(s.dosering, 3)
    const svar = await adm<{ ok: boolean; status: string; kode: string }>('publiser', { gren: g.id, revisjon: 1 })
    expect(svar).toMatchObject({ ok: false, status: 'blokkert', kode: 'PT409' })
    expect(JSON.stringify(await publisert(s.slug))).toContain('Enda senere')
  })
})

describe('kommentarene', () => {
  interface Traad {
    id: string
    art: string
    status: string
    venter_pa_kurator?: boolean
    anker?: Json
    kommentarer: { tekst: string; handling: string; kurator?: boolean }[]
  }

  it('holder sperrende tråder åpne til kontrolløren lukker dem, gjennom flere kontrollrunder', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })

    // Kontrolløren fester en sperrende tråd til et felt i doseringskortet og ber om endringer.
    const traad = await agent<{ traad: string }>(chatgpt, 'kommenter', {
      gren: k.gren,
      art: 'sperrende',
      anker: { objekt: k.dosering, felt: 'Tekst' },
      tekst: 'Doseringen mangler kilde for maksdosen.',
    })
    expect((await feilFra(() => agent(chatgpt, 'kommenter', { gren: k.gren, anker: { objekt: crypto.randomUUID() }, tekst: 'x' })))?.code).toBe('22023')
    expect((await feilFra(() => agent(claude, 'kommenter', { gren: k.gren, art: 'sperrende', tekst: 'Egen sperre' })))?.code).toBe('42501')
    expect((await feilFra(() => agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'godkjent', begrunnelse: 'ok' })))?.message).toMatch(/Sperrende kommentar er åpen/)
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Se kommentaren.' })

    // Kuratoren retter, men kan ikke sende til ny runde før den har svart i tråden.
    await agent(claude, 'skriv', {
      gren: k.gren,
      forventet_revisjon: 1,
      endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', 'Ny dosering med kilde', { referanser: [k.nyRef] }) }],
    })
    expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 2 })))?.message).toMatch(/venter på svar/)
    await agent(claude, 'kommenter', { gren: k.gren, svar_pa: traad.traad, tekst: 'Kilde lagt til i revisjon 2.' })
    expect((await feilFra(() => agent(claude, 'lukk_kommentar', { gren: k.gren, kommentar: traad.traad })))?.code).toBe('42501')
    expect((await agent<Sammendrag>(claude, 'til_kontroll', { gren: k.gren, revisjon: 2 })).runde).toBe(2)

    // Den åpne tråden sperrer fortsatt godkjenningen, til kontrolløren lukker den.
    const lest = await agent<{ traader: Traad[]; hindringer: string[] }>(chatgpt, 'les', { gren: k.gren })
    expect(lest.traader[0]).toMatchObject({ art: 'sperrende', status: 'apen', venter_pa_kurator: false, anker: { objekt: k.dosering, felt: 'Tekst' } })
    expect(lest.traader[0]!.kommentarer.map((x) => x.kurator ?? false)).toEqual([false, true])
    expect(lest.hindringer.join(' ')).toMatch(/Sperrende kommentar er åpen/)
    await agent(chatgpt, 'lukk_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'Kontrollert mot kilden.', klient_id: 'lukk-r2-0001' })
    expect((await agent<Sammendrag>(chatgpt, 'vurder', { gren: k.gren, revisjon: 2, runde: 2, beslutning: 'godkjent', begrunnelse: 'Kontrollert.' })).status).toBe('godkjent')

    // En lukket tråd kan åpnes igjen, og sperrer da publiseringen.
    await agent(chatgpt, 'gjenapne_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'Fant en feil til.', klient_id: 'apne-r2-0001' })
    expect((await feilFra(() => adm('publiser', { gren: k.gren, revisjon: 2 })))?.message).toMatch(/Sperrende kommentar/)
    await adm('lukk_kommentar', { gren: k.gren, kommentar: traad.traad })
    expect((await adm<{ ok: boolean }>('publiser', { gren: k.gren, revisjon: 2 })).ok).toBe(true)
    // Etter publiseringen er grenen avsluttet, og trådene står som historikk.
    expect((await feilFra(() => agent(chatgpt, 'kommenter', { gren: k.gren, tekst: 'For sent' })))?.code).toBe('22023')
    expect((await feilFra(() => adm('gjenapne_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'For sent' })))?.message).toContain('avsluttet')
    expect((await feilFra(() => adm('lukk_kommentar', { gren: k.gren, kommentar: lest.traader[0]!.id })))?.message).toContain('avsluttet')
    expect((await adm<Traad[]>('kommentarer', { gren: k.gren }))[0]!.kommentarer.map((x) => x.handling)).toEqual([
      'kommentar', 'kommentar', 'lukket', 'gjenapnet', 'lukket',
    ])
  })

  it('lar en annen kontrollør lukke de sperrende trådene til en kontrollør som er slått av', async () => {
    const kontrollor = lagNokkel()
    await db.exec(nokkelmigrasjon([{ agent: ROLLER.kontrollor.agent, sha256: nokkelSha256(kontrollor) }]))
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    const traad = await agent<{ traad: string }>(chatgpt, 'kommenter', {
      gren: k.gren,
      art: 'sperrende',
      anker: { objekt: k.dosering, felt: 'Tekst' },
      tekst: 'Doseringen mangler kilde.',
    })
    const lukk = (nokkel: string) =>
      agent(nokkel, 'lukk_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'Kontrollert.', klient_id: 'lukk-overtatt-0001' })
    expect((await feilFra(() => lukk(kontrollor)))?.code).toBe('42501')
    await db.exec(`update kuratering.agenter set aktiv = false where agent = 'chatgpt-monografkurator'`)
    try {
      // Kuratoren kan fortsatt ikke lukke den.
      expect((await feilFra(() => lukk(claude)))?.code).toBe('42501')
      expect(await lukk(kontrollor)).toMatchObject({ traad: traad.traad, status: 'lukket' })
    } finally {
      await db.exec(`update kuratering.agenter set aktiv = true where agent = 'chatgpt-monografkurator'`)
    }
  })

  it('gir en ny svarplikt når kontrolløren åpner en tråd igjen med et nytt funn', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    const traad = await agent<{ traad: string }>(chatgpt, 'kommenter', {
      gren: k.gren,
      art: 'sperrende',
      anker: { objekt: k.dosering, felt: 'Tekst' },
      tekst: 'Doseringen mangler kilde.',
    })
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Se tråden.' })
    const rett = async (revisjon: number, tekst: string) =>
      agent(claude, 'skriv', {
        gren: k.gren,
        forventet_revisjon: revisjon - 1,
        endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', tekst, { referanser: [k.nyRef] }) }],
      })
    const venter = async () =>
      (await agent<{ traader: Traad[] }>(chatgpt, 'les', { gren: k.gren })).traader.find((t) => t.id === traad.traad)!.venter_pa_kurator

    // Svar fra kuratoren, og kontrolløren lukker tråden.
    await rett(2, 'Dosering med kilde')
    await agent(claude, 'kommenter', { gren: k.gren, svar_pa: traad.traad, tekst: 'Kilde lagt til i revisjon 2.' })
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 2 })
    await agent(chatgpt, 'lukk_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'Kontrollert.', klient_id: 'lukk-r2-0001' })

    // Kontrolløren åpner den igjen med et nytt funn: tråden venter på kuratoren igjen, også i appen.
    await agent(chatgpt, 'gjenapne_kommentar', { gren: k.gren, kommentar: traad.traad, tekst: 'Maksdosen stemmer ikke med kilden.', klient_id: 'apne-r2-0001' })
    expect(await venter()).toBe(true)
    expect((await adm<Traad[]>('kommentarer', { gren: k.gren })).find((t) => t.id === traad.traad)).toMatchObject({ status: 'apen', venter_pa_kurator: true })
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 2, runde: 2, beslutning: 'endringer', begrunnelse: 'Se den gjenåpnede tråden.' })

    // En ny revisjon kan ikke sendes til kontroll før kuratoren har svart på det nye funnet.
    await rett(3, 'Dosering med rettet maksdose')
    expect((await feilFra(() => agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 3 })))?.message).toMatch(/venter på svar/)
    await agent(claude, 'kommenter', { gren: k.gren, svar_pa: traad.traad, tekst: 'Maksdosen rettet i revisjon 3.' })
    expect(await venter()).toBe(false)
    expect((await agent<Sammendrag>(claude, 'til_kontroll', { gren: k.gren, revisjon: 3 })).runde).toBe(3)
  })

  it('lar kuratoren skrive merknader og andre ikke lese grenens tråder', async () => {
    const k = await kuratertGren()
    const merknad = await agent<{ traad: string }>(claude, 'kommenter', { gren: k.gren, anker: { seksjon: 'dosering' }, tekst: 'Usikker på barnedosen.' })
    // Et anker må peke på noe som finnes: et felt i et objekt, og en kjent seksjon.
    for (const [anker, melding] of [
      [{ felt: 'Tekst' }, 'høre til et objekt'],
      [{ seksjon: 'doseringg' }, 'ukjent seksjon'],
    ] as const) {
      expect((await feilFra(() => agent(claude, 'kommenter', { gren: k.gren, anker, tekst: 'x' })))?.message).toContain(melding)
    }
    expect((await adm<Traad[]>('kommentarer', { gren: k.gren, apne: true }))[0]).toMatchObject({ id: merknad.traad, art: 'merknad' })
    expect((await feilFra(() => adm('kommentarer', { gren: k.gren }, leser)))?.code).toBe('42501')
    await agent(claude, 'lukk_kommentar', { gren: k.gren, kommentar: merknad.traad, klient_id: 'lukk-merknad-1' })
    expect(await adm<Traad[]>('kommentarer', { gren: k.gren, apne: true })).toEqual([])
    const [rad] = await kall.fasit<{ id: string }>('select id from kuratering.kommentarer where traad = $1 limit 1', [merknad.traad])
    expect((await feilFra(() => db.query('update kuratering.kommentarer set tekst = $1 where id = $2', ['x', rad!.id])))?.code).toBe('42501')
  })

  // Kontrolløren gjennom MCP-koblingen, med databasen bak: lese grenen og
  // fortsette i en tråd den alt har skrevet i, der et nytt forsøk med samme
  // klient_id ikke gir en kommentar til.
  it('lar kontrolløren lese en gren og svare i en eksisterende tråd gjennom MCP-koblingen, nøyaktig én gang', async () => {
    const logg = vi.spyOn(console, 'info').mockImplementation(() => {})
    const mcpKlient = {
      rpc: async (_funksjon: string, a: { nokkel: string; handling: string; data: Json }) => {
        try {
          return { data: await agent(a.nokkel, a.handling, a.data), error: null }
        } catch (e) {
          const f = e as { code?: string; message?: string }
          return { data: null, error: { code: f.code, message: f.message } }
        }
      },
    } as unknown as SupabaseClient
    let id = 0
    const verktoy = async (name: string, args: Json) => {
      const kropp = { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }
      const foresporsel = new Request('https://x/api/kuratering-mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${chatgpt}` },
        body: JSON.stringify(kropp),
      })
      const { result } = (await (await behandleKurateringMcp(foresporsel, {}, { klient: mcpKlient })).json()) as {
        result: { isError: boolean; structuredContent: Json & { kode?: string } }
      }
      return result
    }
    try {
      const k = await kuratertGren()
      await medDokumenter(k.gren)
      await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })

      const lest = await verktoy('les', { gren: k.gren })
      expect(lest).toMatchObject({ isError: false, structuredContent: { id: k.gren, status: 'klar' } })
      const rot = {
        gren: k.gren,
        anker: { dokument: 'evidensjournal' },
        tekst: 'Delkontroll av revisjon 1: doseringen kontrollert mot kilden.',
        klient_id: `${k.gren}-r1-1`,
      }
      const forste = await verktoy('kommenter', rot)
      expect(forste).toMatchObject({ isError: false, structuredContent: { lagret: true, klient_id: `${k.gren}-r1-1` } })
      const traad = forste.structuredContent.traad as string

      // Svaret på det første forsøket kom aldri fram, så kontrolløren prøver igjen.
      const svar = { gren: k.gren, svar_pa: traad, tekst: 'Videreført: kinetikken kontrollert; ingen nye funn.', klient_id: `${k.gren}-r1-2` }
      const lagret = await verktoy('kommenter', svar)
      const igjen = await verktoy('kommenter', svar)
      expect(lagret.structuredContent).toMatchObject({ lagret: true, traad })
      expect(lagret.structuredContent.alt_lagret).toBeUndefined()
      expect(igjen).toMatchObject({ isError: false, structuredContent: { lagret: true, alt_lagret: true, id: lagret.structuredContent.id, traad } })

      // Den samme ID-en for en annen tekst eller en annen tråd er en feil, og lagrer ingenting.
      expect((await verktoy('kommenter', { ...svar, tekst: 'En annen tekst.' })).structuredContent).toMatchObject({ kode: 'PT409' })
      expect((await verktoy('kommenter', { ...svar, svar_pa: undefined })).structuredContent).toMatchObject({ kode: 'PT409' })
      expect((await verktoy('kommenter', { ...svar, klient_id: 'kort' })).structuredContent).toMatchObject({ kode: '22023' })
      // En ny tråd er den samme bare med den samme arten og det samme ankeret.
      expect((await verktoy('kommenter', rot)).structuredContent).toMatchObject({ alt_lagret: true, id: traad })
      expect((await verktoy('kommenter', { ...rot, art: 'sperrende' })).structuredContent).toMatchObject({ kode: 'PT409' })
      expect((await verktoy('kommenter', { ...rot, anker: { dokument: 'selvtest' } })).structuredContent).toMatchObject({ kode: 'PT409' })
      expect((await verktoy('kommenter', { ...rot, anker: undefined })).structuredContent).toMatchObject({ kode: 'PT409' })
      // Og et svar er ikke den nye tråden det første forsøket åpnet, selv i den samme tråden.
      expect((await verktoy('kommenter', { gren: k.gren, svar_pa: traad, tekst: rot.tekst, klient_id: rot.klient_id })).structuredContent).toMatchObject({ kode: 'PT409' })

      const trader = (await verktoy('kommentarer', { gren: k.gren })).structuredContent as unknown as { resultat: Traad[] }
      const kommentarer = trader.resultat.find((t) => t.id === traad)!.kommentarer as unknown as Json[]
      expect(kommentarer.map((x) => x.klient_id)).toEqual([`${k.gren}-r1-1`, `${k.gren}-r1-2`])
      expect(trader.resultat).toHaveLength(1)
      // Kommentarene vurderer ingenting: grenen venter fortsatt på kontrolløren.
      expect((await agent<{ status: string }>(chatgpt, 'status', { gren: k.gren })).status).toBe('klar')
      // Den samme ID-en kan brukes av en annen agent.
      expect((await agent<Json>(claude, 'kommenter', { ...svar, tekst: 'Kuratorens svar.' })).alt_lagret).toBeUndefined()
      expect(logg.mock.calls.map(([linje]) => JSON.parse(String(linje)).utfall)).toEqual(['ok', 'ok', 'ok', 'ok', 'PT409', 'PT409', '22023', 'ok', 'PT409', 'PT409', 'PT409', 'PT409', 'ok'])
    } finally {
      logg.mockRestore()
    }
  })
})

describe('en ny kontrollrunde uten endringer', () => {
  interface Lest {
    status: string
    hindringer: string[]
    vurderinger: { revisjon: number; beslutning: string; gjelder_denne: boolean }[]
    hendelser: { hendelse: string; fra?: string; revisjon: number; data?: Json }[]
  }
  const les = (gren: string) => agent<Lest>(chatgpt, 'les', { gren })
  const tilKontroll = (gren: string, revisjon = 1) => agent<Sammendrag>(claude, 'til_kontroll', { gren, revisjon })
  const avvist = (gren: string, revisjon = 1) => feilFra(() => tilKontroll(gren, revisjon))
  const vurder = async (gren: string, beslutning: string, revisjon = 1) =>
    agent<Sammendrag>(chatgpt, 'vurder', {
      gren,
      revisjon,
      runde: (await agent<Sammendrag>(chatgpt, 'status', { gren })).runde,
      beslutning,
      begrunnelse: `Syntetisk vurdering: ${beslutning}.`,
    })
  const runder = async (gren: string) =>
    (await les(gren)).hendelser.filter((h) => h.hendelse === 'til_kontroll').map((h) => [h.fra, h.revisjon, h.data])

  it('sender den samme revisjonen fra tilbakemelding til en ny runde når kuratoren har svart, og en godkjenning da kan publiseres', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await tilKontroll(k.gren)
    // En merknad fra før vurderingen er ikke et svar på den.
    const merknad = await agent<{ traad: string }>(claude, 'kommenter', { gren: k.gren, tekst: 'Doseringen bygger på preparatomtalen.' })
    expect((await vurder(k.gren, 'endringer')).status).toBe('tilbakemelding')
    expect(await avvist(k.gren)).toMatchObject({ code: '22023', message: expect.stringContaining('Svar på vurderingen') })
    // Heller ikke å lukke en tråd, eller en kommentar fra kontrolløren.
    await agent(claude, 'lukk_kommentar', { gren: k.gren, kommentar: merknad.traad, klient_id: 'lukk-merknad-1' })
    await agent(chatgpt, 'kommenter', { gren: k.gren, tekst: 'Kilden er ikke kontrollert ferdig.' })
    expect((await avvist(k.gren))?.message).toContain('Svar på vurderingen')
    expect((await feilFra(() => agent(chatgpt, 'til_kontroll', { gren: k.gren, revisjon: 1 })))?.code).toBe('42501')

    await agent(claude, 'kommenter', { gren: k.gren, anker: { dokument: 'evidensjournal' }, tekst: 'Ingenting å rette: kilden står i evidensjournalen.' })
    expect(await tilKontroll(k.gren)).toMatchObject({ status: 'klar', revisjon: 1, runde: 2 })
    // Hendelsen viser at runden er uten endringer; den første runden er det ikke.
    expect(await runder(k.gren)).toEqual([
      ['tilbakemelding', 1, { runde: 2, uten_endringer: true }],
      ['arbeid', 1, { runde: 1 }],
    ])
    expect((await feilFra(() => agent(claude, 'publiser', { gren: k.gren, revisjon: 1 })))?.message).toContain('Bare en godkjent gren')

    // Godkjenningen i den nye runden er den som gjelder, og grenen kan publiseres.
    expect((await vurder(k.gren, 'godkjent')).status).toBe('godkjent')
    const godkjent = await les(k.gren)
    expect(godkjent.hindringer).toEqual([])
    expect(godkjent.vurderinger.map((v) => [v.revisjon, v.beslutning, v.gjelder_denne])).toEqual([
      [1, 'endringer', false],
      [1, 'godkjent', true],
    ])
    expect((await agent<{ ok: boolean }>(claude, 'publiser', { gren: k.gren, revisjon: 1 })).ok).toBe(true)
    expect(JSON.stringify(await publisert(k.slug))).toContain('Ny kinetikk')
  })

  it('avvises mens en sperrende tråd venter på svar fra kuratoren', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await tilKontroll(k.gren)
    const traad = await agent<{ traad: string }>(chatgpt, 'kommenter', {
      gren: k.gren,
      art: 'sperrende',
      anker: { objekt: k.dosering, felt: 'Tekst' },
      tekst: 'Maksdosen mangler kilde.',
    })
    await vurder(k.gren, 'endringer')
    // En merknad svarer på vurderingen, men ikke i tråden som venter.
    await agent(claude, 'kommenter', { gren: k.gren, tekst: 'Svar følger i tråden.' })
    expect(await avvist(k.gren)).toMatchObject({ code: '22023', message: expect.stringMatching(/1 sperrende kommentar\(er\) venter på svar/) })
    await agent(claude, 'kommenter', { gren: k.gren, svar_pa: traad.traad, tekst: 'Maksdosen står i preparatomtalen; ingenting å rette.' })
    expect(await tilKontroll(k.gren)).toMatchObject({ status: 'klar', revisjon: 1, runde: 2 })
    // Tråden sperrer godkjenningen til kontrolløren har lukket den.
    expect((await feilFra(() => vurder(k.gren, 'godkjent')))?.message).toMatch(/Sperrende kommentar er åpen/)
  })

  it('stiller de samme kravene som ellers: den siste revisjonen, dokumentene og den siste versjonen av fagsiden', async () => {
    const k = await kuratertGren()
    await agent(claude, 'skriv', {
      gren: k.gren,
      forventet_revisjon: 1,
      endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', 'Ny dosering, andre utkast', { referanser: [k.nyRef] }) }],
    })
    await medDokumenter(k.gren)
    await tilKontroll(k.gren, 2)
    await vurder(k.gren, 'endringer', 2)
    await agent(claude, 'kommenter', { gren: k.gren, tekst: 'Ingenting å rette.' })
    expect(await avvist(k.gren, 1)).toMatchObject({ code: 'PT409', message: expect.stringContaining('Grenen er på revisjon 2, ikke 1') })
    await agent(claude, 'dokument', { gren: k.gren, art: 'selvtest', innhold: {} })
    expect((await avvist(k.gren, 2))?.message).toContain('selvtest: krav må være en liste')
    await medDokumenter(k.gren, ['selvtest'])
    // Noen publiserer siden på vanlig måte i mellomtiden: grenen må oppdateres først.
    await kall.lagre(k.dosering, 1, kort(k.side, 'dosering', 'Manuell dosering'))
    await kall.publiser(k.dosering, 2)
    expect(await avvist(k.gren, 2)).toMatchObject({ code: 'PT409', message: expect.stringContaining('publisert på nytt') })
    expect((await les(k.gren)).status).toBe('tilbakemelding')
  })

  it('lar aldri en eldre godkjenning gjelde etter en senere «endringer» av samme revisjon', async () => {
    const k = await kuratertGren()
    await tilGodkjent(k.gren)
    // En administrator stanser og gjenopptar den godkjente grenen, og den samme revisjonen kontrolleres på nytt.
    await adm('stans', { gren: k.gren, grunn: 'Ny kontroll' })
    expect((await adm<Sammendrag>('gjenoppta', { gren: k.gren })).status).toBe('retting')
    expect(await tilKontroll(k.gren)).toMatchObject({ status: 'klar', revisjon: 1, runde: 2 })
    expect((await runder(k.gren))[0]).toEqual(['retting', 1, { runde: 2, uten_endringer: true }])
    await vurder(k.gren, 'endringer')

    const etter = await les(k.gren)
    expect(etter.vurderinger.map((v) => [v.beslutning, v.gjelder_denne])).toEqual([
      ['godkjent', false],
      ['endringer', true],
    ])
    expect(etter.hindringer).toContain('Revisjon 1 er ikke faglig godkjent.')
    expect((await feilFra(() => adm('publiser', { gren: k.gren, revisjon: 1 })))?.message).toContain('Bare en godkjent gren')

    // Heller ikke etter en ny runde uten endringer gjelder den eldre godkjenningen.
    await agent(claude, 'kommenter', { gren: k.gren, tekst: 'Kontrollert på nytt; ingenting å rette.' })
    expect(await tilKontroll(k.gren)).toMatchObject({ status: 'klar', runde: 3 })
    expect((await les(k.gren)).hindringer).toContain('Revisjon 1 er ikke faglig godkjent.')
    expect((await feilFra(() => agent(claude, 'publiser', { gren: k.gren, revisjon: 1 })))?.message).toContain('Bare en godkjent gren')
    expect((await vurder(k.gren, 'godkjent')).status).toBe('godkjent')
    expect((await adm<{ ok: boolean }>('publiser', { gren: k.gren, revisjon: 1 })).ok).toBe(true)
  })
})

describe('et kall som gjentas etter et tapt svar', () => {
  interface Lest {
    vurderinger: unknown[]
    hendelser: { hendelse: string }[]
  }
  const les = (gren: string) => agent<Lest>(chatgpt, 'les', { gren })

  it('lagrer en innsending, en vurdering og en publisering nøyaktig én gang, og avviser en annen vurdering og en eldre runde', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    const inn = await agent<Json>(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    expect(inn).toMatchObject({ status: 'klar', runde: 1 })
    expect(inn.alt_lagret).toBeUndefined()
    expect(await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })).toMatchObject({ status: 'klar', runde: 1, alt_lagret: true })

    const endringer = { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Doseringen trenger kilde.' }
    // Uten runden vet ikke OUSFAR hvilken runde vurderingen gjelder.
    const { runde: _, ...utenRunde } = endringer
    expect(await feilFra(() => agent(chatgpt, 'vurder', utenRunde))).toMatchObject({ code: '22023', message: expect.stringContaining('Kontrollrunden mangler') })
    expect(await feilFra(() => agent(chatgpt, 'vurder', { ...endringer, runde: 0 }))).toMatchObject({ code: 'PT409', message: expect.stringContaining('kontrollrunde 1, ikke 0') })
    expect(await agent(chatgpt, 'vurder', endringer)).toMatchObject({ status: 'tilbakemelding' })
    expect(await agent(chatgpt, 'vurder', endringer)).toMatchObject({ status: 'tilbakemelding', alt_lagret: true })
    expect(await agent(chatgpt, 'vurder', { ...endringer, begrunnelse: `  ${endringer.begrunnelse} ` })).toMatchObject({ alt_lagret: true })
    // En annen vurdering av den samme revisjonen, eller den samme fra en annen, avvises, og ingenting lagres.
    for (const [hvem, data] of [
      [() => agent(chatgpt, 'vurder', { ...endringer, beslutning: 'godkjent' }), 'en annen beslutning'],
      [() => agent(chatgpt, 'vurder', { ...endringer, begrunnelse: 'Noe annet.' }), 'en annen begrunnelse'],
      [() => adm('vurder', endringer), 'en annen'],
    ] as const) {
      expect(await feilFra(hvem), data).toMatchObject({ code: 'PT409', message: expect.stringContaining('er alt vurdert i kontrollrunde 1') })
    }
    expect((await les(k.gren)).vurderinger).toHaveLength(1)

    // En ny runde med samme revisjon: et kall fra den forrige runden lander ikke i den nye.
    await agent(claude, 'kommenter', { gren: k.gren, tekst: 'Kilden står i evidensjournalen.' })
    expect(await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })).toMatchObject({ status: 'klar', runde: 2 })
    expect(await feilFra(() => agent(chatgpt, 'vurder', endringer))).toMatchObject({ code: 'PT409', message: expect.stringContaining('kontrollrunde 2, ikke 1') })
    const godkjenning = { ...endringer, runde: 2, beslutning: 'godkjent', begrunnelse: 'Kontrollert mot kildene.' }
    expect(await agent(chatgpt, 'vurder', godkjenning)).toMatchObject({ status: 'godkjent' })
    expect(await agent(chatgpt, 'vurder', godkjenning)).toMatchObject({ status: 'godkjent', alt_lagret: true })
    expect((await les(k.gren)).vurderinger).toHaveLength(2)

    const versjoner = (await antall()).versjoner
    const publisering = await agent<Json>(claude, 'publiser', { gren: k.gren, revisjon: 1 })
    expect(publisering).toMatchObject({ ok: true, status: 'publisert' })
    expect(await agent(claude, 'publiser', { gren: k.gren, revisjon: 1 })).toEqual({ ...publisering, alt_lagret: true })
    expect((await antall()).versjoner).toBe(versjoner + 1)
    expect((await les(k.gren)).hendelser.filter((h) => h.hendelse === 'publisert')).toHaveLength(1)
    // Også etter publiseringen gjelder det ellers: en annen revisjon avvises.
    expect((await feilFra(() => agent(claude, 'publiser', { gren: k.gren, revisjon: 2 })))?.code).toBe('PT409')
  })

  it('lukker og åpner en tråd igjen nøyaktig én gang, også når et gammelt forsøk kommer fram etter en ny handling', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    const { traad } = await agent<{ traad: string }>(chatgpt, 'kommenter', {
      gren: k.gren,
      art: 'sperrende',
      anker: { objekt: k.dosering, felt: 'Tekst' },
      tekst: 'Maksdosen mangler kilde.',
    })
    const lukk = { gren: k.gren, kommentar: traad, tekst: 'Kilden er kontrollert.', klient_id: `${k.gren}-lukk-1` }
    const apne = { gren: k.gren, kommentar: traad, tekst: 'Kilden sier noe annet.', klient_id: `${k.gren}-apne-1` }
    const handlinger = async () =>
      (await agent<{ id: string; status: string; kommentarer: { handling: string }[] }[]>(chatgpt, 'kommentarer', { gren: k.gren })).find((t) => t.id === traad)!

    // En agent må gi lukkingen og gjenåpningen en klient-ID.
    for (const [handling, data] of [['lukk_kommentar', lukk], ['gjenapne_kommentar', apne]] as const) {
      const { klient_id: _, ...uten } = data
      expect(await feilFra(() => agent(chatgpt, handling, uten)), handling).toMatchObject({ code: '22023', message: expect.stringContaining('klient_id mangler') })
    }

    expect(await agent(chatgpt, 'lukk_kommentar', lukk)).toEqual({ traad, status: 'lukket', klient_id: lukk.klient_id })
    expect(await agent(chatgpt, 'lukk_kommentar', lukk)).toEqual({ traad, status: 'lukket', klient_id: lukk.klient_id, alt_lagret: true })
    // En ny lukking av en lukket tråd avvises; en ID som er brukt, kan ikke brukes for noe annet, heller ikke for en kommentar.
    expect(await feilFra(() => agent(chatgpt, 'lukk_kommentar', { ...lukk, klient_id: `${k.gren}-lukk-2` }))).toMatchObject({ code: '22023', message: 'Tråden er alt lukket.' })
    expect(await feilFra(() => agent(chatgpt, 'lukk_kommentar', { ...lukk, tekst: 'Noe annet.' }))).toMatchObject({ code: 'PT409', message: expect.stringContaining('alt brukt for noe annet') })
    expect(await feilFra(() => agent(chatgpt, 'gjenapne_kommentar', { ...apne, klient_id: lukk.klient_id }))).toMatchObject({ code: 'PT409' })
    expect(await feilFra(() => agent(chatgpt, 'kommenter', { gren: k.gren, svar_pa: traad, tekst: lukk.tekst, klient_id: lukk.klient_id }))).toMatchObject({
      code: 'PT409',
    })

    // Tråden åpnes igjen. Et gammelt forsøk på lukkingen som kommer fram nå, er alt lagret og lukker den ikke.
    expect(await agent(chatgpt, 'gjenapne_kommentar', apne)).toEqual({ traad, status: 'apen', klient_id: apne.klient_id })
    expect(await agent(chatgpt, 'lukk_kommentar', lukk)).toEqual({ traad, status: 'apen', klient_id: lukk.klient_id, alt_lagret: true })
    expect(await agent(chatgpt, 'gjenapne_kommentar', apne)).toEqual({ traad, status: 'apen', klient_id: apne.klient_id, alt_lagret: true })
    expect(await feilFra(() => agent(chatgpt, 'gjenapne_kommentar', { ...apne, klient_id: `${k.gren}-apne-2` }))).toMatchObject({ code: '22023', message: 'Tråden er åpen.' })
    expect(await handlinger()).toMatchObject({ status: 'apen', kommentarer: [{ handling: 'kommentar' }, { handling: 'lukket' }, { handling: 'gjenapnet' }] })

    // Og omvendt: lukket igjen, og den gamle gjenåpningen åpner den ikke.
    const lukkIgjen = { ...lukk, tekst: 'Rettet og kontrollert.', klient_id: `${k.gren}-lukk-3` }
    expect(await agent(chatgpt, 'lukk_kommentar', lukkIgjen)).toEqual({ traad, status: 'lukket', klient_id: lukkIgjen.klient_id })
    expect(await agent(chatgpt, 'gjenapne_kommentar', apne)).toEqual({ traad, status: 'lukket', klient_id: apne.klient_id, alt_lagret: true })
    expect((await handlinger()).status).toBe('lukket')

    // En administrator i appen sender ingen klient-ID, og trådens status avgjør som før.
    expect(await adm('gjenapne_kommentar', { gren: k.gren, kommentar: traad, tekst: 'Gro ser på den.' })).toEqual({ traad, status: 'apen' })
    expect(await feilFra(() => adm('gjenapne_kommentar', { gren: k.gren, kommentar: traad, tekst: 'Igjen.' }))).toMatchObject({ message: 'Tråden er åpen.' })
    expect((await handlinger()).kommentarer.map((x) => x.handling)).toEqual(['kommentar', 'lukket', 'gjenapnet', 'lukket', 'gjenapnet'])
  })

  it('sier i oversikten hva som venter på hvem, og siden når', async () => {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    await agent(chatgpt, 'kommenter', { gren: k.gren, art: 'sperrende', anker: { objekt: k.dosering, felt: 'Tekst' }, tekst: 'Maksdosen mangler kilde.' })
    await agent(chatgpt, 'kommenter', { gren: k.gren, tekst: 'Ellers ser det bra ut.' })
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Se trådene.' })
    const [gren] = await adm<(Sammendrag & Json)[]>('oversikt', { stoff: k.slug })
    expect(gren).toMatchObject({ status: 'tilbakemelding', apne_sperrer: 1, venter_pa_kurator: 2 })
    const vurdert = (await les(k.gren)).hendelser.find((h) => h.hendelse === 'vurdert') as { kl?: string } | undefined
    expect(gren!.status_kl).toBe(vurdert?.kl)
    // En avsluttet gren har ingen tråder som venter.
    await adm('forkast', { gren: k.gren, grunn: 'Syntetisk' })
    const [forkastet] = await adm<Json[]>('oversikt', { stoff: k.slug, alle: true })
    expect(forkastet).toMatchObject({ status: 'arkivert' })
    expect(forkastet).not.toHaveProperty('apne_sperrer')
  })
})

describe('statusen og agentene', () => {
  it('gir en liten status uten fagtekst til den som kan lese grenen, med det kuratoren gjør nå', async () => {
    const k = await kuratertGren('Statusstoff')
    const annen = await kuratertGren('Annet statusstoff')
    const forAnnen = (await adm<Json>('status', { gren: annen.gren })).kurator_sist_kl
    await agent(claude, 'aktivitet', { gren: k.gren, tekst: 'Kontrollerer doseringen', seksjon: 'dosering', objekt: k.dosering })
    const status = await adm<Json>('status', { gren: k.gren })
    // Det kuratoren gjør i én gren, gjør ikke en annen av grenene dens aktiv.
    expect(Date.parse(String(status.kurator_sist_kl))).toBeGreaterThan(Date.parse(String(forAnnen)))
    expect((await adm<Json>('status', { gren: annen.gren })).kurator_sist_kl).toBe(forAnnen)
    expect(Object.keys(status).sort()).toEqual(
      ['aktivitet', 'apne_sperrer', 'blindfase', 'endring', 'id', 'konflikt', 'kurator_sist_kl', 'oppdatert_kl', 'revisjon', 'runde', 'status'].sort(),
    )
    expect(status).toMatchObject({ id: k.gren, status: 'arbeid', revisjon: 1, apne_sperrer: 0, aktivitet: { tekst: 'Kontrollerer doseringen', objekt: k.dosering } })
    expect(JSON.stringify(status)).not.toContain('Ny dosering')
    expect(await agent<Json>(chatgpt, 'status', { gren: k.gren })).toMatchObject({ revisjon: 1 })
    const traad = await agent<{ traad: string }>(chatgpt, 'kommenter', { gren: k.gren, tekst: 'Mangler kilde.', art: 'sperrende' })
    const etterTraad = await adm<{ apne_sperrer: number; endring: number }>('status', { gren: k.gren })
    expect(etterTraad.apne_sperrer).toBe(1)
    // Et svar i tråden endrer ikke sperrene, men gir en ny endring, og lesingen har den samme.
    await agent(claude, 'kommenter', { gren: k.gren, svar_pa: traad.traad, tekst: 'Kilde lagt til.' })
    const etterSvar = await adm<{ apne_sperrer: number; endring: number }>('status', { gren: k.gren })
    expect(etterSvar.apne_sperrer).toBe(1)
    expect(etterSvar.endring).toBeGreaterThan(etterTraad.endring)
    expect((await adm<{ endring: number }>('les', { gren: k.gren })).endring).toBe(etterSvar.endring)
    // Aktiviteten alene er ingen endring.
    await agent(claude, 'aktivitet', { gren: k.gren, tekst: 'Leser kilden' })
    expect((await adm<{ endring: number }>('status', { gren: k.gren })).endring).toBe(etterSvar.endring)
    expect((await feilFra(() => adm('status', { gren: k.gren }, leser)))?.code).toBe('42501')
    expect((await feilFra(() => adm('status', { gren: crypto.randomUUID() })))?.code).toBe('PT404')
  })

  it('gir kurateringskøen grenene uten fagtekst, bare gjennom serveren', async () => {
    const k = await kuratertGren('Køstoff')
    const kostatus = () =>
      db.transaction(async (tx) => {
        await tx.query(`select set_config('role', 'service_role', true)`)
        const { rows } = await tx.query<{ s: Json[] }>('select public.kuratering_kostatus() as s')
        return rows[0]!.s
      })
    const rad = (await kostatus()).find((g) => g.id === k.gren)!
    expect(Object.keys(rad).sort()).toEqual(['art', 'id', 'kuratorjobber', 'oppdatert_kl', 'publisert_kl', 'revisjon', 'runde', 'status', 'stoff', 'utsatte'])
    expect(rad).toMatchObject({ stoff: k.slug, art: 'kuratering', status: 'arbeid', revisjon: 1, utsatte: [], kuratorjobber: [] })
    expect((await feilFra(() => kall.les(admin, 'select public.kuratering_kostatus()')))?.code).toBe('42501')

    // Kuratorjobbene i den siste evidensjournalen: bare grennavnene, aldri teksten rundt dem.
    const evidensjournal = (await gyldigeDokumenter()).evidensjournal as Record<string, Json>
    await agent(claude, 'dokument', { gren: k.gren, art: 'evidensjournal', innhold: { ...evidensjournal, kuratorjobber: ['kuratorjobb/eldre-1'] } })
    await agent(claude, 'dokument', {
      gren: k.gren,
      art: 'evidensjournal',
      innhold: { ...evidensjournal, kuratorjobber: ['kuratorjobb/spc-1 (preparatomtaler 0000-1, syntetisk fagtekst)', ' kuratorjobb/spc-1', 'kuratorjobb/test-2', 'main', 'ikke kuratorjobb/x', 7, { gren: 'kuratorjobb/objekt' }] },
    })
    const etter = (await kostatus()).find((g) => g.id === k.gren)!
    expect(etter.kuratorjobber).toEqual(['kuratorjobb/spc-1', 'kuratorjobb/test-2'])
    expect(JSON.stringify(etter)).not.toContain('syntetisk fagtekst')
  })

  it('gir kurateringskøen det samme svaret som da listene ble lest ut av dokumentene ved hvert kall', async () => {
    // Fasiten er spørringen funksjonen hadde før listene ble lagret på grenen.
    const les = (fil: string) => readFileSync(new URL(`../../supabase/migrations/${fil}`, import.meta.url), 'utf8')
    const gammel = /as \$\$([\s\S]*?)\$\$;/.exec(les('20261116081000_kostatus_kuratorjobber.sql'))![1]!
    const sammenlign = async () => {
      const [svar] = await kall.fasit<{ gammel: Json[]; ny: Json[] }>(`select (${gammel}) as gammel, public.kuratering_kostatus() as ny`)
      expect(svar!.ny).toEqual(svar!.gammel)
      return svar!.ny
    }
    const dokument = (gren: string, art: string, innhold: Json) => agent(claude, 'dokument', { gren, art, innhold })
    const [a, b] = (await kall.fasit<{ p: string[] }>('select kuratering.kontrollpunkter() as p'))[0]!.p
    const utsatt = (nokkel: unknown) => ({ nokkel, status: 'utsatt_sikkerhetsfilter' })

    // Grener i flere statuser: uten dokumenter, til kontroll, publisert og forkastet.
    const uten = await kuratertGren('Uten dokumenter')
    const klar = await kuratertGren('Til kontroll')
    await medDokumenter(klar.gren)
    await agent(claude, 'til_kontroll', { gren: klar.gren, revisjon: 1 })
    const ferdig = await kuratertGren('Ferdig')
    await tilGodkjent(ferdig.gren)
    await adm('publiser', { gren: ferdig.gren, revisjon: 1 })
    const forkastet = await kuratertGren('Forkastet')
    await dokument(forkastet.gren, 'dekningsmatrise', { omrader: [utsatt(a)] })
    await agent(claude, 'forkast', { gren: forkastet.gren })
    await sammenlign()

    // Flere versjoner, i en annen rekkefølge enn modellens, doble, ukjente og ugyldige oppføringer.
    const g = await kuratertGren('Mange versjoner')
    await dokument(g.gren, 'dekningsmatrise', { omrader: [utsatt(b), utsatt('ikke_et_kontrollpunkt'), 'tekst', 7, null, utsatt(null), utsatt(a), utsatt(b), { nokkel: a, status: 'dekket' }] })
    await dokument(g.gren, 'evidensjournal', { kuratorjobber: ['kuratorjobb/b-2 (syntetisk)', 'kuratorjobb/a-1', 'kuratorjobb/b-2', 7, null] })
    expect((await sammenlign()).find((x) => x.id === g.gren)).toMatchObject({ utsatte: [a, b], kuratorjobber: ['kuratorjobb/a-1', 'kuratorjobb/b-2'] })
    // Grenen har det dokumentet sier; hva som er et kontrollpunkt, avgjøres når statusen leses.
    expect((await kall.fasit<{ utsatte: string[] }>('select utsatte from kuratering.grener where id = $1', [g.gren]))[0]!.utsatte).toContain('ikke_et_kontrollpunkt')
    for (const innhold of [{ omrader: { nokkel: a, status: 'utsatt_sikkerhetsfilter' } }, { omrader: 'x' }, {}, { omrader: [utsatt(b)] }]) {
      await dokument(g.gren, 'dekningsmatrise', innhold)
      await sammenlign()
    }
    for (const innhold of [{ kuratorjobber: 'kuratorjobb/tekst' }, { kuratorjobber: { gren: 'kuratorjobb/objekt' } }, {}, { kuratorjobber: ['kuratorjobb/c-3'] }]) {
      await dokument(g.gren, 'evidensjournal', innhold)
      await sammenlign()
    }
    // Den siste versjonen bestemmer, også om en eldre legges inn etterpå.
    await kall.fasit(
      `insert into kuratering.dokumenter (gren, infoside, art, versjon, innhold)
       select d.gren, d.infoside, d.art, 0, $2::jsonb from kuratering.dokumenter d where d.gren = $1 and d.versjon = 1 and d.art in ('dekningsmatrise', 'evidensjournal')`,
      [g.gren, JSON.stringify({ omrader: [utsatt(a)], kuratorjobber: ['kuratorjobb/eldst'] })],
    )
    const etter = await sammenlign()
    expect(etter.find((x) => x.id === g.gren)).toMatchObject({ utsatte: [b], kuratorjobber: ['kuratorjobb/c-3'] })
    expect(etter.find((x) => x.id === uten.gren)).toMatchObject({ utsatte: [], kuratorjobber: [] })
    expect(etter.find((x) => x.id === forkastet.gren)).toMatchObject({ status: 'arkivert', utsatte: [a] })
    expect(new Set(etter.map((x) => x.status)).size).toBeGreaterThanOrEqual(4)

    // Migrasjonen fyller listene for grenene som fantes: de samme listene som utløseren har satt.
    const fyll = /\nupdate kuratering\.grener g\nset utsatte[\s\S]*?;\n/.exec(les('20261220085000_kostatus_uten_dokumentlesing.sql'))![0]
    const lister = () => kall.fasit('select id, utsatte, kuratorjobber from kuratering.grener order by id')
    const satt = await lister()
    expect(JSON.stringify(satt)).toContain('kuratorjobb/c-3')
    await kall.fasit(`update kuratering.grener set utsatte = '{}', kuratorjobber = '{}'`)
    await kall.fasit(fyll)
    expect(await lister()).toEqual(satt)
    await sammenlign()
  })

  it('gir alle innloggede kurateringene per fagside, uten fagtekst og uten de forkastede', async () => {
    const pagaar = await kuratertGren('Oversiktsstoff')
    const forkastet = await kuratertGren('Forkastet oversiktsstoff')
    await adm('forkast', { gren: forkastet.gren, grunn: 'Syntetisk' })
    const publisert = await kuratertGren('Publisert oversiktsstoff')
    await tilGodkjent(publisert.gren)
    await adm('publiser', { gren: publisert.gren, revisjon: 1 })
    const rader = await kall.les<{ r: Json[] }>(leser, 'select public.les_kurateringer() as r').then((r) => r[0]!.r)
    const etter = (stoff: string) => rader.filter((r) => r.stoff === stoff)
    expect(etter(pagaar.slug)).toEqual([{ stoff: pagaar.slug, art: 'kuratering', status: 'arbeid', opprettet_kl: expect.any(String), status_kl: expect.any(String) }])
    expect(etter(forkastet.slug)).toEqual([])
    expect(etter(publisert.slug)).toEqual([expect.objectContaining({ status: 'publisert', publisert_kl: expect.any(String) })])
    expect(JSON.stringify(rader)).not.toMatch(/Ny dosering|Syntetisk kuratering|formaal|kurator/)
    // Kurateringene gjort med en migrasjon, med tidspunktet i versjonen.
    expect(etter('thc').map((r) => r.publisert_kl)).toEqual(['2026-10-10T04:51:00+00:00', '2026-10-10T08:00:00+00:00'])
    expect((await feilFra(() => kall.les(null, 'select public.les_kurateringer()')))?.code).toBe('42501')
  })

  it('har hver migrasjon som kuraterte en fagside før kurateringsgrenene, i lista over kurateringer', async () => {
    const mappe = new URL('../../supabase/migrations/', import.meta.url)
    const filer = readdirSync(mappe).filter((f) => f.endsWith('.sql')).sort()
    const forventet = filer.flatMap((f) => {
      const treff = /intern\.kuratering_start\('([^']+)'/.exec(readFileSync(new URL(f, mappe), 'utf8'))
      return treff ? [{ migrasjon: f, stoff: treff[1] }] : []
    })
    const lista = await kall.fasit<{ migrasjon: string; stoff: string }>('select migrasjon, stoff from kuratering.migrasjonskurateringer order by migrasjon')
    expect(lista).toEqual(forventet)
  })

  it('har hver handling i lista som en funksjon, og gir Claude-kuratoren en nøkkel uten at nøkkelen står i repoet', async () => {
    const mangler = await kall.fasit<{ handling: string }>(
      `select h.handling from kuratering.handlingsliste h
       where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'kuratering' and p.proname = 'h_' || h.handling)`,
    )
    expect(mangler).toEqual([])
    const fil = readFileSync(new URL('../../supabase/migrations/20261016070000_kurateringsagenter.sql', import.meta.url), 'utf8')
    expect(fil).toMatch(/nokkel_sha256 = '[0-9a-f]{64}'/)
    expect(fil).not.toMatch(/far_[0-9a-f]{32,}/)
  })
})

describe('belastningen på databasen', () => {
  it('sier i statusen alt agentklienten trenger for å gjenbruke en lest gren, også at siden er publisert på nytt', async () => {
    const k = await kuratertGren('Lagerstoff')
    const lest = await agent<Json>(claude, 'les', { gren: k.gren })
    const status = () => agent<Json>(claude, 'status', { gren: k.gren })
    expect(uendret(lest, await status())).toBe(true)
    expect(uendret(await agent<Json>(claude, 'les', { gren: k.gren, revisjon: 1 }), await status())).toBe(true)
    // Aktiviteten og en kommentar er synlige i svaret, så begge gjør det gammelt.
    await agent(claude, 'aktivitet', { gren: k.gren, tekst: 'Leser kilden' })
    expect(uendret(lest, await status())).toBe(false)
    const etterAktiviteten = await agent<Json>(claude, 'les', { gren: k.gren })
    expect(uendret(etterAktiviteten, await status())).toBe(true)
    await agent(chatgpt, 'kommenter', { gren: k.gren, tekst: 'Mangler kilde.', art: 'sperrende' })
    expect(uendret(etterAktiviteten, await status())).toBe(false)
    // Siden publiseres på nytt utenfor grenen: ingen hendelse i grenen, men svaret er gammelt.
    const forKonflikten = await agent<Json>(claude, 'les', { gren: k.gren })
    await kall.lagre(k.dosering, 1, kort(k.side, 'dosering', 'Endret i appen'))
    await kall.publiser(k.dosering, 2)
    expect(await status()).toMatchObject({ konflikt: true, endring: forKonflikten.endring })
    expect(uendret(forKonflikten, await status())).toBe(false)
  })

  it('slår opp koblingene til siden og kortene i indeksen når manifestet lages, i stedet for å lese hele tabellen', async () => {
    const [rad] = await kall.fasit<{ kilde: string }>(
      `select prosrc as kilde from pg_proc where oid = 'intern.sidemanifest(uuid)'::regprocedure`,
    )
    const plan = await db.transaction(async (tx) => {
      await tx.query('set local enable_seqscan = off')
      return (await tx.query(`explain (format json) ${rad!.kilde.replaceAll('p_side', `'${crypto.randomUUID()}'::uuid`)}`)).rows
    })
    const oppslag: Json[] = []
    const samle = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if ((v as Json)['Relation Name'] === 'referansekoblinger') oppslag.push(v as Json)
      Object.values(v).forEach(samle)
    }
    samle(plan)
    expect(oppslag.length).toBeGreaterThan(0)
    // Uten betingelsen i indeksen leses alle koblingene, også om indeksen brukes.
    for (const o of oppslag) expect(JSON.stringify(o['Index Cond'] ?? o['Plans'] ?? null)).toContain('objekt_id')
  })

  it('tar med referansene til siden og de publiserte kortene i manifestet, hver én gang', async () => {
    const s = await nyFagside('Manifeststoff')
    // Den samme kilden på to kort.
    const kort2 = (await kall.opprett('innholdselement', kort(s.side, 'farmakokinetikk', 'Enda et kort', { referanser: [s.ref] }))).id
    const manifest = async () =>
      (await kall.fasit<{ m: { referanser: { id: string }[]; elementer: { id: string }[] } }>('select intern.sidemanifest($1) as m', [s.side]))[0]!.m
    expect((await manifest()).elementer.map((e) => e.id)).not.toContain(kort2)
    await kall.publiser(kort2, 1)
    expect((await manifest()).referanser.map((r) => r.id)).toEqual([s.ref])
    expect((await manifest()).elementer.map((e) => e.id).sort()).toEqual([s.dosering, s.indikasjon, kort2].sort())
  })
})

describe('innholdsmodellen i databasen', () => {
  it('har de samme seksjonene som fagsiden', async () => {
    const [rad] = await kall.fasit<{ s: string[] }>('select kuratering.seksjoner() as s')
    expect(rad!.s).toEqual([...PANELREKKEFOLGE])
  })

  it('har de samme kontrollpunktene som dekningsmatrisen, og godtar og avviser de samme matrisene som kuratorverktøyet', async () => {
    const [rad] = await kall.fasit<{ p: string[] }>('select kuratering.kontrollpunkter() as p')
    expect(rad!.p).toEqual(kontrollpunkter())
    const dbFeil = async (m: unknown) =>
      (await kall.fasit<{ f: string[] }>(`select kuratering.dokumentfeil('dekningsmatrise', $1::jsonb) as f`, [JSON.stringify(m)]))[0]!.f
    const m = tomMatrise('de_novo')
    for (const o of m.omrader) Object.assign(o, { begrunnelse: 'Kontrollert.', kilder: ['SPC'], sok: [], bevis: 'Lest.' })
    expect(kontrollerDekning(m)).toEqual([])
    expect(await dbFeil(m)).toEqual([])
    m.omrader[0]!.kilder = ['']
    expect(kontrollerDekning(m)).toHaveLength(1)
    expect(await dbFeil(m)).toHaveLength(1)
    m.omrader[0]!.kilder = ['SPC']
    // Et punkt sikkerhetsfilteret stoppet: urørt fra grunnversjonen eller ikke lagt til, uten bevis, men med det som ble forsøkt.
    const stoppet = { status: 'utsatt_sikkerhetsfilter' as const, begrunnelse: 'Stoppet av sikkerhetsfilteret.', sok: ['Syntetisk forsøk'], bevis: '' }
    Object.assign(m.omrader[1]!, stoppet, { kilder: ['Kilden i grunnversjonen'] })
    Object.assign(m.omrader[2]!, stoppet, { kilder: [] })
    expect(kontrollerDekning(m)).toEqual([])
    expect(await dbFeil(m)).toEqual([])
    m.omrader[2]!.sok = []
    expect(kontrollerDekning(m)).toHaveLength(1)
    expect(await dbFeil(m)).toHaveLength(1)
    // Et punkt som står to ganger, ett som mangler, og oppføringer uten nøkkel.
    m.omrader[2]!.sok = ['Syntetisk forsøk']
    const [forste, andre, ...resten] = m.omrader
    expect(await dbFeil({ ...m, omrader: [forste, forste, ...resten, { status: 'x' }, 'tekst'] })).toEqual([
      `dekningsmatrise: ${forste!.nokkel} står 2 ganger (skal stå én gang).`,
      `dekningsmatrise: ${andre!.nokkel} står 0 ganger (skal stå én gang).`,
      'dekningsmatrise: (uten nøkkel) er ikke et kontrollpunkt.',
      'dekningsmatrise: (uten nøkkel) er ikke et kontrollpunkt.',
    ])
    expect(await dbFeil({ ...m, omrader: [] })).toHaveLength(kontrollpunkter().length)
  })

  it('har de samme punktene i selvtesten som kuratorverktøyet', async () => {
    const [rad] = await kall.fasit<{ krav: string[]; ikke_relevant: string[]; porter: string[] }>(
      'select kuratering.selvtestkrav() as krav, kuratering.selvtestkrav_kan_vaere_ikke_relevant() as ikke_relevant, kuratering.selvtestporter() as porter',
    )
    expect(rad!.krav).toEqual(SELVTESTKRAV.map((k) => k.nokkel))
    expect(rad!.ikke_relevant).toEqual(SELVTESTKRAV.filter((k) => 'kan_vaere_ikke_relevant' in k).map((k) => k.nokkel))
    expect(rad!.porter).toEqual(SELVTESTPORTER.map((p) => p.nokkel))
    // Malen fra verktøyet har hvert punkt, men holder ikke før status og bevis er fylt ut.
    const mal = tomSelvtest()
    const dbFeil = async (s: unknown) =>
      (await kall.fasit<{ f: string[] }>(`select kuratering.dokumentfeil('selvtest', $1::jsonb) as f`, [JSON.stringify(s)]))[0]!.f
    expect(await dbFeil(mal)).toHaveLength(2)
    for (const o of [...mal.krav, ...mal.porter]) Object.assign(o, { status: 'bestatt', bevis: 'Syntetisk bevis' })
    expect(await dbFeil(mal)).toEqual([])
  })
})

describe('de novo', () => {
  it('holder fagteksten fra før skjult for kuratoren til blindfasen er avsluttet', async () => {
    const s = await nyFagside('Denovo')
    const g = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'De novo', art: 'de_novo' })
    expect(g.blindfase).toBe(true)
    const blind = JSON.stringify(await agent(claude, 'les', { gren: g.id }))
    expect(blind).toContain(s.dosering)
    expect(blind).not.toContain('Gammel dosering')
    expect(JSON.stringify(await agent(chatgpt, 'les', { gren: g.id }))).toContain('Gammel dosering')

    expect((await feilFra(() => agent(claude, 'avslutt_blindfase', { gren: g.id })))?.message).toContain('blindprotokoll mangler. evidensjournal mangler.')
    // Tomme plassholdere avslutter ikke blindfasen.
    for (const art of ['blindprotokoll', 'evidensjournal']) await agent(claude, 'dokument', { gren: g.id, art, innhold: {} })
    const tomme = (await feilFra(() => agent(claude, 'avslutt_blindfase', { gren: g.id })))?.message
    expect(tomme).toContain('blindprotokoll: kilder må ha minst én kilde fra det egne søket')
    expect(tomme).toContain('evidensjournal: sok må beskrive minst ett søk')
    expect((await agent<Sammendrag>(claude, 'les', { gren: g.id })).blindfase).toBe(true)
    await medDokumenter(g.id, ['blindprotokoll', 'evidensjournal'])
    expect((await agent<Sammendrag>(claude, 'avslutt_blindfase', { gren: g.id })).blindfase).toBe(false)
    expect(JSON.stringify(await agent(claude, 'les', { gren: g.id }))).toContain('Gammel dosering')
    expect((await feilFra(() => agent(claude, 'dokument', { gren: g.id, art: 'blindprotokoll', innhold: { etterpå: true } })))?.message).toContain(
      'avsluttet',
    )
  })
})

/** Et kall slik agenten sender det, gjennom serverendepunktet med den gitte oppkoblingen mot databasen. */
async function kallServeren<T = Json>(klient: SupabaseClient, nokkel: string, handling: string, data: Json): Promise<{ status: number; kropp: T }> {
  const foresporsel = new Request('https://x/api/kuratering', {
    method: 'POST',
    headers: { authorization: `Bearer ${nokkel}`, 'content-type': 'application/json' },
    body: JSON.stringify({ handling, data }),
  })
  const svar = await behandleKuratering(foresporsel, {}, { klient })
  return { status: svar.status, kropp: (await svar.json()) as T }
}

describe('historikken', () => {
  it('hjelperne andre funksjoner kaller for hver rad, er skrevet i plpgsql', async () => {
    // En SQL-funksjon med `set search_path` planlegges på nytt for hvert kall fra en annen funksjon på
    // Postgres 17 (produksjonen). Testdatabasen er Postgres 18 og viser ikke kostnaden, så språket kontrolleres her.
    const HJELPERE = ['kuratorjobber_i', 'revisjon_beholdes', 'utsatte_i']
    const rader = await kall.fasit<{ navn: string; sprak: string; oppsett: string[] | null }>(
      `select p.proname as navn, l.lanname as sprak, p.proconfig as oppsett
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_language l on l.oid = p.prolang
       where n.nspname = 'kuratering' and p.proname = any($1)
       order by 1`,
      [HJELPERE],
    )
    expect(rader).toEqual(HJELPERE.map((navn) => ({ navn, sprak: 'plpgsql', oppsett: ['search_path=""'] })))
  })

  it('kan ikke endres eller slettes', async () => {
    const k = await kuratertGren()
    expect((await feilFra(() => db.query('update kuratering.grenrevisjoner set melding = $1', ['x'])))?.code).toBe('42501')
    expect((await feilFra(() => db.query('delete from kuratering.hendelser')))?.code).toBe('42501')
    expect((await feilFra(() => db.query('delete from kuratering.grener where id = $1', [k.gren])))?.code).toBe('42501')
    const hendelser = await adm<{ hendelser: { hendelse: string }[] }>('les', { gren: k.gren })
    expect(hendelser.hendelser.map((h) => h.hendelse)).toContain('apnet')
  })

  /** En publisert gren: rev. 1 fikk «endringer», rev. 2 og 3 var arbeid underveis, rev. 4 ble godkjent og publisert. Dokumentene har to versjoner. */
  async function publisertEtterFireRevisjoner() {
    const k = await kuratertGren()
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 1 })
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Doseringen trenger kilde.' })
    for (const forventet of [1, 2, 3]) {
      await agent(claude, 'skriv', {
        gren: k.gren,
        forventet_revisjon: forventet,
        melding: `Retting ${forventet}`,
        endringer: [{ sett: k.dosering, innhold: kort(k.side, 'dosering', `Ny dosering, retting ${forventet}`, { referanser: [k.nyRef] }) }],
      })
    }
    await medDokumenter(k.gren)
    await agent(claude, 'til_kontroll', { gren: k.gren, revisjon: 4 })
    await agent(chatgpt, 'vurder', { gren: k.gren, revisjon: 4, runde: 2, beslutning: 'godkjent', begrunnelse: 'Rettet.' })
    await agent(claude, 'publiser', { gren: k.gren, revisjon: 4 })
    return k
  }

  /** Lar det se ut som grenen ble avsluttet for så mange døgn siden. */
  const avsluttetFor = (gren: string, dogn: number) =>
    db.query(`update kuratering.grener set oppdatert_kl = now() - $2::float8 * interval '1 day' where id = $1`, [gren, dogn])

  const rydd = async (grener?: number) =>
    (await db.query<{ n: number }>('select kuratering.rydd_arbeidshistorikk($1) as n', [grener ?? null])).rows[0]!.n

  type Lest = { grenrevisjon: { revisjon: number; fingeravtrykk: string; melding?: string; tilstand?: Json; forhandsvisning?: Json; teknisk: Provepublisering } }
  /** Grenen slik agenten og appen leser den, uten tidspunktet testen selv flytter på. */
  const les = async (gren: string, revisjon?: number) => {
    const { oppdatert_kl: _, ...lest } = await adm<Lest & { oppdatert_kl: string }>('les', { gren, revisjon })
    return lest as Lest
  }
  type Dokument = { art: string; versjon: number; innhold: Json | null; innhold_fjernet?: string; grunn?: string }
  const dokument = (gren: string, art: string, versjon?: number) => adm<Dokument>('les_dokument', { gren, art, versjon })

  /** Alt i grenen som ryddingen ikke skal røre: radene uten det store innholdet, og vurderingene, hendelsene og kommentarene hele. */
  const urort = async (gren: string) =>
    (
      await kall.fasit<{ j: Json }>(
        `select jsonb_build_object(
           'revisjoner', (select jsonb_agg(to_jsonb(r) - array['innhold', 'forhandsvisning', 'teknisk'] || jsonb_build_object('teknisk', r.teknisk - array['tilstand_fjernet', 'forhandsvisning_fjernet']) order by r.revisjon)
             from kuratering.grenrevisjoner r where r.gren = $1),
           'dokumenter', (select jsonb_agg(to_jsonb(d) - array['innhold', 'fjernet_kl'] order by d.id) from kuratering.dokumenter d where d.gren = $1),
           'vurderinger', (select jsonb_agg(to_jsonb(v) order by v.id) from kuratering.vurderinger v where v.gren = $1),
           'hendelser', (select jsonb_agg(to_jsonb(h) order by h.id) from kuratering.hendelser h where h.gren = $1),
           'kommentarer', (select jsonb_agg(to_jsonb(c) order by c.id) from kuratering.kommentarer c where c.gren = $1)
         ) as j`,
        [gren],
      )
    )[0]!.j

  it('sletter arbeidet underveis når grenen har vært avsluttet lenger enn fristen, og bare det', async () => {
    const k = await publisertEtterFireRevisjoner()
    const apen = await kuratertGren()
    await medDokumenter(apen.gren)
    await medDokumenter(apen.gren)
    await agent(claude, 'skriv', { gren: apen.gren, forventet_revisjon: 1, endringer: [{ sett: apen.dosering, innhold: kort(apen.side, 'dosering', 'Enda en') }] })
    // En forkastet gren: rev. 1 fikk «endringer», rev. 2 var arbeid underveis, rev. 3 er den siste.
    const forkastet = await kuratertGren()
    await medDokumenter(forkastet.gren)
    await agent(claude, 'til_kontroll', { gren: forkastet.gren, revisjon: 1 })
    await agent(chatgpt, 'vurder', { gren: forkastet.gren, revisjon: 1, runde: 1, beslutning: 'endringer', begrunnelse: 'Syntetisk.' })
    for (const forventet of [1, 2]) {
      await agent(claude, 'skriv', { gren: forkastet.gren, forventet_revisjon: forventet, endringer: [{ sett: forkastet.dosering, innhold: kort(forkastet.side, 'dosering', `Forkastes ${forventet}`) }] })
    }
    await agent(claude, 'forkast', { gren: forkastet.gren, grunn: 'Syntetisk' })

    const for_ = {
      revisjoner: await Promise.all([1, 2, 3, 4].map((n) => les(k.gren, n))),
      siste: await les(k.gren),
      dokumenter: await Promise.all(DOKUMENTER.map((art) => dokument(k.gren, art))),
      urort: await urort(k.gren),
      apen: await kall.fasit('select to_jsonb(r) as r from kuratering.grenrevisjoner r where r.gren = $1 order by r.revisjon', [apen.gren]),
      apneDokumenter: await kall.fasit('select to_jsonb(d) as d from kuratering.dokumenter d where d.gren = $1 order by d.id', [apen.gren]),
      publisert: await publisert(k.slug),
    }
    for (const r of for_.revisjoner) expect(r.grenrevisjon).toMatchObject({ tilstand: expect.anything(), forhandsvisning: expect.anything() })

    // Innenfor fristen står alt, også i en avsluttet gren.
    expect(await rydd()).toBe(0)
    expect(await les(k.gren, 2)).toEqual(for_.revisjoner[1])

    // Fristen står ett sted, og grenene telles fra det grenen ble avsluttet.
    const dogn = Number((await kall.fasit<{ dogn: number }>(`select extract(epoch from kuratering.arbeidshistorikk_frist()) / 86400 as dogn`))[0]!.dogn)
    await avsluttetFor(k.gren, dogn - 0.5)
    expect(await rydd()).toBe(0)
    for (const gren of [k.gren, forkastet.gren, apen.gren]) await avsluttetFor(gren, dogn + 1)
    expect((await kall.fasit<{ id: string }>('select id from kuratering.arbeidshistorikk_venter order by 1')).map((r) => r.id)).toEqual([k.gren, forkastet.gren].sort())

    // Noen om gangen, de som har ventet lengst først; til slutt ingen igjen.
    await avsluttetFor(forkastet.gren, dogn + 2)
    expect(await rydd(1)).toBe(1)
    expect(await les(k.gren, 2)).toEqual(for_.revisjoner[1])
    expect(await rydd()).toBe(1)
    expect(await rydd()).toBe(0)
    expect(await kall.fasit('select id from kuratering.arbeidshistorikk_venter')).toEqual([])

    // Den siste (publiserte) revisjonen og de som er vurdert eller sendt til kontroll, beholder tilstanden og alt annet.
    // Grenen er publisert, så forhåndsvisningen er borte også der: siden står som den publiserte versjonen.
    const utenVisning = ({ grenrevisjon: { forhandsvisning: _, teknisk, ...r }, ...resten }: Lest) => {
      const { forhandsvisning_fjernet, ...provd } = teknisk
      return { ...resten, grenrevisjon: { ...r, teknisk: provd }, forhandsvisning_fjernet }
    }
    expect(utenVisning(for_.siste).forhandsvisning_fjernet).toBeUndefined()
    for (const [etter, far] of [
      [await les(k.gren), for_.siste],
      [await les(k.gren, 1), for_.revisjoner[0]!],
      [await les(k.gren, 4), for_.revisjoner[3]!],
    ] as const) {
      expect(etter.grenrevisjon).not.toHaveProperty('forhandsvisning')
      expect(etter.grenrevisjon.tilstand).toEqual(far.grenrevisjon.tilstand)
      expect(utenVisning(etter)).toEqual({ ...utenVisning(far), forhandsvisning_fjernet: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
    }
    expect((await adm<Sammendrag>('les', { gren: k.gren })).publisert_versjon).toBe((await kall.fasit<{ nr: number }>('select max(nr) as nr from public.sideversjoner where infoside = $1', [k.side]))[0]!.nr)
    // Mellomrevisjonene står som rader, uten tilstand og forhåndsvisning, og sier hvorfor.
    for (const n of [2, 3]) {
      const { grenrevisjon: r, ...resten } = await les(k.gren, n)
      const { grenrevisjon: far, ...restenFor } = for_.revisjoner[n - 1]!
      expect(resten).toEqual(restenFor)
      expect(r).not.toHaveProperty('tilstand')
      expect(r).not.toHaveProperty('forhandsvisning')
      const { tilstand_fjernet, forhandsvisning_fjernet, ...teknisk } = r.teknisk
      expect(tilstand_fjernet).toMatch(/^\d{4}-\d\d-\d\d$/)
      expect(forhandsvisning_fjernet).toBe(tilstand_fjernet)
      expect(teknisk).toEqual(far.teknisk)
      expect(r).toMatchObject({ revisjon: n, fingeravtrykk: far.fingeravtrykk, melding: far.melding })
      expect(uteblittForhandsvisning(r.teknisk)).toMatch(/slettet for å spare plass/)
    }
    // Den siste versjonen av hvert dokument står; de eldre er tømt og sier hvorfor.
    expect(await Promise.all(DOKUMENTER.map((art) => dokument(k.gren, art)))).toEqual(for_.dokumenter)
    for (const art of DOKUMENTER) {
      expect((await dokument(k.gren, art, 2)).innhold).toEqual(for_.dokumenter.find((d) => d.art === art)!.innhold)
      expect(await dokument(k.gren, art, 1)).toEqual({
        art,
        versjon: 1,
        kl: expect.any(String),
        innhold: null,
        innhold_fjernet: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        grunn: expect.stringContaining('Den siste versjonen står'),
      })
    }
    // Ingen rad er borte, og vurderingene, hendelsene og kommentarene er urørt.
    expect(await urort(k.gren)).toEqual(for_.urort)
    // Det publiserte er urørt, og en åpen gren er urørt uansett alder.
    expect(await publisert(k.slug)).toEqual(for_.publisert)
    expect(await kall.fasit('select to_jsonb(r) as r from kuratering.grenrevisjoner r where r.gren = $1 order by r.revisjon', [apen.gren])).toEqual(for_.apen)
    expect(await kall.fasit('select to_jsonb(d) as d from kuratering.dokumenter d where d.gren = $1 order by d.id', [apen.gren])).toEqual(for_.apneDokumenter)
    // Den forkastede grenen beholder den vurderte og den siste revisjonen hele, med forhåndsvisningen:
    // der finnes ingen publisert versjon å vise i stedet.
    expect(
      await kall.fasit(
        `select revisjon, innhold is not null as tilstand, forhandsvisning is not null as forhandsvisning, teknisk ? 'forhandsvisning_fjernet' as merket
         from kuratering.grenrevisjoner where gren = $1 order by revisjon`,
        [forkastet.gren],
      ),
    ).toEqual([
      { revisjon: 1, tilstand: true, forhandsvisning: true, merket: false },
      { revisjon: 2, tilstand: false, forhandsvisning: false, merket: true },
      { revisjon: 3, tilstand: true, forhandsvisning: true, merket: false },
    ])
    // Siden kan kurateres videre som før.
    expect((await agent<Sammendrag>(claude, 'apne', { stoff: k.slug, formaal: 'Neste' })).status).toBe('arbeid')
  })

  it('slipper bare ryddingen gjennom vernet, og bare for å tømme arbeidet underveis i en avsluttet gren', async () => {
    const k = await publisertEtterFireRevisjoner()
    const apen = await kuratertGren()
    await medDokumenter(apen.gren)
    await medDokumenter(apen.gren)
    await agent(claude, 'skriv', { gren: apen.gren, forventet_revisjon: 1, endringer: [{ sett: apen.dosering, innhold: kort(apen.side, 'dosering', 'Enda en') }] })
    const forkastet = await kuratertGren()
    await agent(claude, 'skriv', { gren: forkastet.gren, forventet_revisjon: 1, endringer: [{ sett: forkastet.dosering, innhold: kort(forkastet.side, 'dosering', 'Forkastes') }] })
    await agent(claude, 'forkast', { gren: forkastet.gren, grunn: 'Syntetisk' })

    /** Én oppdatering slik ryddingen gjør den, med eller uten merket ryddingen setter. */
    const forsok = (sporring: string, parametre: unknown[], rydder = true) =>
      feilFra(() =>
        db.transaction(async (tx) => {
          if (rydder) await tx.query(`select set_config('kuratering.rydder_arbeidshistorikk', 'ja', true)`)
          await tx.query(sporring, parametre)
          await tx.rollback()
        }),
      )
    const TOM_REVISJON = `innhold = null, forhandsvisning = null, teknisk = teknisk || '{"tilstand_fjernet": "2026-12-20", "forhandsvisning_fjernet": "2026-12-20"}'`
    const tomRevisjon = (gren: string, revisjon: number, ekstra = '', rydder = true) =>
      forsok(`update kuratering.grenrevisjoner set ${TOM_REVISJON}${ekstra} where gren = $1 and revisjon = $2`, [gren, revisjon], rydder)
    const tomVisning = (gren: string, revisjon: number, ekstra = '', rydder = true) =>
      forsok(
        `update kuratering.grenrevisjoner set forhandsvisning = null, teknisk = teknisk || '{"forhandsvisning_fjernet": "2026-12-20"}'${ekstra} where gren = $1 and revisjon = $2`,
        [gren, revisjon],
        rydder,
      )
    const tomtDokument = (gren: string, versjon: number, ekstra = '', rydder = true) =>
      forsok(`update kuratering.dokumenter set innhold = null, fjernet_kl = now()${ekstra} where gren = $1 and art = 'selvtest' and versjon = $2`, [gren, versjon], rydder)

    // Det ryddingen gjør, går: en mellomrevisjon og en eldre dokumentversjon i en avsluttet gren.
    expect(await tomRevisjon(k.gren, 2)).toBeNull()
    expect(await tomtDokument(k.gren, 1)).toBeNull()
    // Uten ryddingen er vernet som før.
    expect((await tomRevisjon(k.gren, 2, '', false))?.code).toBe('42501')
    expect((await tomtDokument(k.gren, 1, '', false))?.code).toBe('42501')
    // I en publisert gren også forhåndsvisningen alene, i revisjonene som beholdes; tilstanden må stå som den er.
    expect(await tomVisning(k.gren, 4)).toBeNull()
    expect(await tomVisning(k.gren, 1)).toBeNull()
    expect((await tomVisning(k.gren, 4, '', false))?.code).toBe('42501')
    expect((await tomVisning(k.gren, 4, `, innhold = '{}'`))?.code).toBe('42501')
    expect((await tomVisning(k.gren, 4, `, melding = 'x'`))?.code).toBe('42501')
    // Ikke i en forkastet gren, der forhåndsvisningen er den eneste visningen som finnes.
    expect((await tomVisning(forkastet.gren, 2))?.code).toBe('42501')
    expect(await tomRevisjon(forkastet.gren, 1)).toBeNull()
    // Ikke tilstanden i den siste revisjonen eller i en som er vurdert eller sendt til kontroll,
    // ikke den siste dokumentversjonen, og ingenting i en åpen gren.
    expect((await tomRevisjon(k.gren, 4))?.code).toBe('42501')
    expect((await tomRevisjon(k.gren, 1))?.code).toBe('42501')
    expect((await tomVisning(apen.gren, 1))?.code).toBe('42501')
    expect((await tomtDokument(k.gren, 2))?.code).toBe('42501')
    expect((await tomRevisjon(apen.gren, 1))?.code).toBe('42501')
    expect((await tomtDokument(apen.gren, 1))?.code).toBe('42501')
    // Ikke sletting, og ikke de andre tabellene.
    expect((await forsok('delete from kuratering.grenrevisjoner where gren = $1 and revisjon = 2', [k.gren]))?.code).toBe('42501')
    expect((await forsok('delete from kuratering.dokumenter where gren = $1', [k.gren]))?.code).toBe('42501')
    expect((await forsok(`update kuratering.vurderinger set begrunnelse = 'x' where gren = $1`, [k.gren]))?.code).toBe('42501')
    expect((await forsok(`update kuratering.hendelser set hendelse = 'x' where gren = $1`, [k.gren]))?.code).toBe('42501')
    // Bare halvveis: tilstanden uten forhåndsvisningen, eller uten merket som sier hvorfor.
    expect((await forsok('update kuratering.grenrevisjoner set innhold = null where gren = $1 and revisjon = 2', [k.gren]))?.code).toBe('42501')
    expect((await forsok('update kuratering.grenrevisjoner set innhold = null, forhandsvisning = null where gren = $1 and revisjon = 2', [k.gren]))?.code).toBe('23514')
    expect((await forsok('update kuratering.dokumenter set innhold = null where gren = $1 and versjon = 1', [k.gren]))?.code).toBe('42501')
    // Resultatet av prøvepubliseringen kan ikke endres i samme slengen.
    expect(
      (await forsok(`update kuratering.grenrevisjoner set innhold = null, forhandsvisning = null, teknisk = '{"ok": false, "tilstand_fjernet": "x"}' where gren = $1 and revisjon = 2`, [k.gren]))?.code,
    ).toBe('42501')

    // Ingen annen kolonne kan endres samtidig. Lista kommer fra databasen, så en ny kolonne er med uten at testen endres.
    const ANNEN_VERDI: Record<string, (k: string) => string> = {
      uuid: () => 'gen_random_uuid()',
      integer: (k) => `${k} + 1000`,
      bigint: (k) => `${k} + 1000`,
      boolean: (k) => `not ${k}`,
      text: (k) => `coalesce(${k}, '') || 'x'`,
      'timestamp with time zone': (k) => `coalesce(${k}, now()) + interval '1 second'`,
    }
    for (const [tabell, tomt, fri] of [
      ['grenrevisjoner', (ekstra: string) => tomRevisjon(k.gren, 2, ekstra), ['innhold', 'forhandsvisning', 'teknisk']],
      ['dokumenter', (ekstra: string) => tomtDokument(k.gren, 1, ekstra), ['innhold', 'fjernet_kl']],
    ] as const) {
      const kolonner = await kall.fasit<{ kolonne: string; type: string }>(
        `select column_name::text as kolonne, data_type::text as type from information_schema.columns
         where table_schema = 'kuratering' and table_name = $1 and is_identity = 'NO' and not (column_name = any ($2))`,
        [tabell, [...fri]],
      )
      expect(kolonner.length).toBeGreaterThan(5)
      for (const { kolonne, type } of kolonner) {
        expect(ANNEN_VERDI, `${tabell}.${kolonne} (${type})`).toHaveProperty([type])
        expect((await tomt(`, ${kolonne} = ${ANNEN_VERDI[type]!(kolonne)}`))?.code, `${tabell}.${kolonne}`).toBe('42501')
      }
    }

    // Forsøkene over ble rullet tilbake: alt står.
    expect(await kall.fasit('select count(*)::int as n from kuratering.grenrevisjoner where gren = $1 and innhold is not null', [k.gren])).toEqual([{ n: 4 }])
    // Agentene og appen kommer ikke til ryddingen.
    for (const rolle of ['anon', 'authenticated', 'service_role']) {
      const feil = await feilFra(() =>
        db.transaction(async (tx) => {
          await tx.query(`select set_config('role', $1, true)`, [rolle])
          await tx.query('select kuratering.rydd_arbeidshistorikk()')
        }),
      )
      expect(feil?.code, rolle).toBe('42501')
    }
  })

  describe('arkivet', () => {
    /** Kryptering som i `sikkerhetskopi-pakking.test.ts`: `openssl` finnes i CI, `age` ikke alltid. */
    const kryptering: Kryptering = (mottakere) => {
      const felles = ['-aes-256-ctr', '-pbkdf2', '-pass', `pass:${mottakere.join()}`]
      return { krypter: ['openssl', 'enc', ...felles], dekrypter: ['openssl', 'enc', '-d', ...felles, '-in'] }
    }

    /** Storage og databasen slik tjenesterollen når dem, med en feil som kan legges inn. */
    class Arkivmiljo {
      readonly filer = new Map<string, Buffer>()
      readonly kall: string[] = []
      feil: (kall: string, sti?: string) => boolean = () => false
      /** Kjøres før et kall slippes fram. */
      for: (kall: string) => Promise<void> = async () => undefined
      constructor(readonly s3: S3) {}

      klient = {
        rpc: async (funksjon: string, a: Json = {}) => {
          this.kall.push(funksjon)
          await this.for(funksjon)
          if (this.feil(funksjon)) return { data: null, error: { code: '57014', message: 'syntetisk' } }
          try {
            if (funksjon === 'kuratering_admin') return { data: await adm(a.handling as string, a.data as Json), error: null }
            const data = await db.transaction(async (tx) => {
              await tx.query(`select set_config('role', 'service_role', true)`)
              const navn = Object.keys(a)
              const { rows } = await tx.query<{ svar: unknown }>(`select public.${funksjon}(${navn.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as svar`, Object.values(a))
              return rows[0]!.svar
            })
            return { data, error: null }
          } catch (e) {
            const f = e as { code?: string; message?: string }
            return { data: null, error: { code: f.code, message: f.message } }
          }
        },
        storage: {
          from: (botte: string) => ({
            upload: async (sti: string, data: Buffer) => {
              this.kall.push('upload')
              expect(botte).toBe(ARKIVBOTTE)
              if (this.feil('upload', sti)) return { data: null, error: { message: 'syntetisk' } }
              this.filer.set(sti, data)
              await db.query('delete from storage.objects where bucket_id = $1 and name = $2', [botte, sti])
              await db.query('insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [botte, sti, { size: data.length }])
              return { data: { path: sti }, error: null }
            },
            download: async (sti: string) => {
              this.kall.push('download')
              const data = this.filer.get(sti)
              if (!data || this.feil('download', sti)) return { data: null, error: { message: 'syntetisk' } }
              return { data: new Blob([new Uint8Array(data)]), error: null }
            },
          }),
        },
      } as unknown as SupabaseClient

      arkiver = (valg: Partial<ArkivValg> = {}) => arkiverKurateringer({ s3: this.s3, klient: this.klient, mottakere: ['mottaker'], kryptering, ...valg })
    }

    /** Én publisert og én forkastet gren, ryddet og klare til å arkiveres, og en åpen gren som er like gammel. */
    async function ryddedeGrener() {
      // Det tidligere tester har latt stå, skal ikke være med her.
      await db.exec(`begin; select set_config('intern.sletter_stoffside', (select string_agg(distinct infoside::text, ',') from kuratering.grener), true);
        delete from kuratering.arkiv; delete from storage.objects where bucket_id = '${ARKIVBOTTE}'; commit`)
      await db.exec(`update kuratering.grener set ryddet_kl = null`)
      const k = await publisertEtterFireRevisjoner()
      const forkastet = await kuratertGren()
      await medDokumenter(forkastet.gren)
      await agent(claude, 'forkast', { gren: forkastet.gren, grunn: 'Syntetisk' })
      const apen = await kuratertGren()
      await medDokumenter(apen.gren)
      await avsluttetFor(k.gren, 4)
      await avsluttetFor(forkastet.gren, 3)
      await avsluttetFor(apen.gren, 4)
      while ((await rydd(100)) > 0);
      await db.query('update kuratering.grener set ryddet_kl = null where not (id = any ($1))', [[k.gren, forkastet.gren]])
      return { k, forkastet, apen }
    }

    const iDatabasen = async (gren: string) =>
      (
        await kall.fasit<{ revisjoner: number; dokumenter: number }>(
          `select (select count(*)::int from kuratering.grenrevisjoner where gren = $1 and (innhold is not null or forhandsvisning is not null)) as revisjoner,
                  (select count(*)::int from kuratering.dokumenter where gren = $1 and innhold is not null) as dokumenter`,
          [gren],
        )
      )[0]!

    let lager: FalskS3
    let s3: S3
    beforeAll(async () => {
      lager = await new FalskS3().start()
      s3 = new S3({ ...lager.oppsett(), naa: () => lager.naa })
      return () => lager.stopp()
    })

    it('flytter innholdet ut av databasen, og agentene og appen får nøyaktig de samme svarene', async () => {
      const { k, forkastet, apen } = await ryddedeGrener()
      const m = new Arkivmiljo(s3)
      const app = lagKurateringsklient(m.klient)
      const lesAlt = async () => ({
        agent: await Promise.all(
          [k.gren, forkastet.gren].flatMap((gren) => [
            kallServeren(m.klient, chatgpt, 'les', { gren }),
            kallServeren(m.klient, chatgpt, 'les', { gren, revisjon: 1 }),
            kallServeren(m.klient, claude, 'kommentarer', { gren }),
            ...DOKUMENTER.map((art) => kallServeren(m.klient, claude, 'les_dokument', { gren, art })),
          ]),
        ),
        mellomrevisjon: await kallServeren(m.klient, claude, 'les', { gren: k.gren, revisjon: 2 }),
        eldreDokument: await kallServeren(m.klient, claude, 'les_dokument', { gren: k.gren, art: 'selvtest', versjon: 1 }),
        app: await app.les(forkastet.gren),
      })
      const for_ = await lesAlt()
      expect(for_.agent.every((s) => s.status === 200)).toBe(true)
      expect(for_.app.grenrevisjon?.forhandsvisning).toBeTruthy()
      const urortFor = await urort(k.gren)
      const apenFor = await iDatabasen(apen.gren)

      const r = await m.arkiver()
      expect(r).toMatchObject({ arkivert: 2, nyKopi: 0, varsler: [], status: { arkivert: 2, venter: 0, uten_fil: 0, uten_gren: 0 } })
      expect(arkivrapport(r)).toContain('Arkivert i natt: 2.')
      expect(await iDatabasen(k.gren)).toEqual({ revisjoner: 0, dokumenter: 0 })
      expect(await iDatabasen(forkastet.gren)).toEqual({ revisjoner: 0, dokumenter: 0 })
      expect(await iDatabasen(apen.gren)).toEqual(apenFor)

      m.kall.length = 0
      expect(await lesAlt()).toEqual(for_)
      expect(m.kall).toContain('download')
      // Radene, vurderingene, hendelsene og kommentarene står i databasen.
      const uten = (j: Json) => ({
        ...j,
        revisjoner: (j.revisjoner as { teknisk: Json }[]).map(({ teknisk: { arkivert: _, ...teknisk }, ...rad }) => ({ ...rad, teknisk })),
        dokumenter: (j.dokumenter as Json[]).map(({ arkivert: _, ...rad }) => rad),
      })
      expect(uten(await urort(k.gren))).toEqual(uten(urortFor))
      // Siden viser den publiserte versjonen uten å spørre arkivet.
      m.feil = (kallet) => kallet === 'download'
      expect((await app.les(k.gren)).publisert_versjon).toBeTypeOf('number')

      // Kan ikke arkivet leses, sier svaret det, og ingenting ser tomt ut.
      const nede = await kallServeren(m.klient, claude, 'les_dokument', { gren: k.gren, art: 'selvtest' })
      expect(nede.status).toBe(503)
      expect(nede.kropp).toMatchObject({ kode: 'arkiv', feil: expect.stringContaining('Ingenting er borte') })
      await expect(app.les(forkastet.gren)).rejects.toThrow('arkivet kunne ikke leses')
      // Heller ikke en fil med et annet innhold godtas.
      m.feil = () => false
      const [stiA, stiB] = [...m.filer.keys()] as [string, string]
      const byttet = new Map(m.filer)
      m.filer.set(stiA, byttet.get(stiB)!).set(stiB, byttet.get(stiA)!)
      expect((await kallServeren(m.klient, claude, 'les_dokument', { gren: k.gren, art: 'selvtest' })).status).toBe(503)
      // Bare den som kan lese grenen, får vite hvor arkivet er.
      expect((await kallServeren(m.klient, 'x'.repeat(40), 'les_dokument', { gren: k.gren, art: 'selvtest' })).status).toBe(403)

      // En ny kjøring har ingenting å gjøre.
      m.kall.length = 0
      expect(await m.arkiver()).toMatchObject({ arkivert: 0, nyKopi: 0, varsler: [] })
      expect(m.kall).not.toContain('upload')
      // Siden kan kurateres videre.
      expect((await agent<Sammendrag>(claude, 'apne', { stoff: k.slug, formaal: 'Neste' })).status).toBe('arbeid')
    })

    it('gir aldri kuratoren mer fra arkivet enn databasen ga, og ber en gammel app om å lastes på nytt', async () => {
      await ryddedeGrener()
      const s = await nyFagside('Arkivert blind')
      const { id: gren } = await agent<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'De novo', art: 'de_novo' })
      await agent(claude, 'skriv', {
        gren, forventet_revisjon: 0, melding: 'Skrevet blindt',
        endringer: [{ ny: 'innholdselement', innhold: kort(s.side, 'farmakokinetikk', 'Ny kinetikk') }],
      })
      await agent(claude, 'forkast', { gren, grunn: 'Syntetisk' })
      await avsluttetFor(gren, 3)
      while ((await rydd(100)) > 0);

      const m = new Arkivmiljo(s3)
      const les = async () => ({ kurator: await kallServeren(m.klient, claude, 'les', { gren }), kontrollor: await kallServeren(m.klient, chatgpt, 'les', { gren }) })
      const for_ = await les()
      expect(JSON.stringify(for_.kurator.kropp)).not.toContain('Gammel dosering')
      expect(JSON.stringify((for_.kontrollor.kropp as { grenrevisjon?: Json }).grenrevisjon?.forhandsvisning)).toContain('Gammel dosering')
      await m.arkiver()
      expect(await iDatabasen(gren)).toEqual({ revisjoner: 0, dokumenter: 0 })
      expect(await les()).toEqual(for_)

      // En app fra før arkivet ville vist visningen som en som aldri ble laget.
      expect((await feilFra(() => adm('les', { gren })))?.message).toBe('Kurateringen er arkivert. Last appen på nytt for å se den.')
      expect((await lagKurateringsklient(m.klient).les(gren)).grenrevisjon?.forhandsvisning).toBeTruthy()
    })

    it('mister ingenting når kjøringen avbrytes, feiler eller gjentas', async () => {
      const { k, forkastet } = await ryddedeGrener()
      const grener = [k.gren, forkastet.gren]
      const for_ = await Promise.all(grener.map(iDatabasen))
      const staar = async () => expect(await Promise.all(grener.map(iDatabasen))).toEqual(for_)
      const m = new Arkivmiljo(s3)

      // Storage tar ikke imot, gir ikke tilbake, eller gir noe annet tilbake.
      m.feil = (kallet) => kallet === 'upload'
      expect(await m.arkiver()).toMatchObject({ arkivert: 0, varsler: [expect.stringContaining('2 kurateringer kunne ikke arkiveres')] })
      await staar()
      m.feil = (kallet) => kallet === 'download'
      expect(await m.arkiver()).toMatchObject({ arkivert: 0 })
      await staar()
      const feilFil = new Arkivmiljo(s3)
      feilFil.filer.set = function (sti: string, data: Buffer) {
        return Map.prototype.set.call(this, sti, data.subarray(0, data.length - 9)) as Map<string, Buffer>
      }
      expect(await feilFil.arkiver()).toMatchObject({ arkivert: 0 })
      await staar()

      // Kopilageret svarer ikke.
      m.feil = () => false
      lager.forbigaende = { igjen: 1, status: 403, kode: 'AccessDenied', retryAfter: undefined }
      await expect(m.arkiver()).rejects.toThrow()
      await staar()
      const uten = new S3({ ...lager.oppsett(), naa: () => lager.naa })
      uten.leggInn = async () => { throw new Error('syntetisk') }
      await expect(m.arkiver({ s3: uten })).rejects.toThrow('syntetisk')
      await staar()
      // Pakken som kommer tilbake, er en annen enn den som ble sendt.
      const annen = new S3({ ...lager.oppsett(), naa: () => lager.naa })
      annen.hent = async (_navn, _versjon, til) => writeFileSync(til, 'noe annet')
      await expect(m.arkiver({ s3: annen })).rejects.toThrow()
      await staar()

      // Innholdet er endret etter at det ble lest: databasen nekter å tømme den ene, og den andre går.
      m.for = async (kallet) => {
        if (kallet !== 'kuratering_arkiver') return
        m.for = async () => undefined
        await db.query(`update kuratering.grener set formaal = formaal || ' endret' where id = $1`, [k.gren])
      }
      expect(await m.arkiver()).toMatchObject({ arkivert: 1, varsler: [expect.stringContaining('1 kurateringer')], status: { arkivert: 1, venter: 1 } })
      expect(await iDatabasen(k.gren)).toEqual(for_[0])
      // Neste kjøring tar resten; fila fra forrige forsøk hører ikke til noe, og er urørt.
      expect(await m.arkiver()).toMatchObject({ arkivert: 1, varsler: [], status: { arkivert: 2, venter: 0, uten_fil: 0, uten_gren: 1 } })

      // Det samme kallet igjen gjør ingenting; et annet innhold avvises.
      const [rad] = await kall.fasit<{ sha256: string; bytes: number }>('select sha256, bytes::int as bytes from kuratering.arkiv where gren = $1', [k.gren])
      const igjen = (sum: string) => m.klient.rpc('kuratering_arkiver', { gren: k.gren, sha256: sum, fil_sha256: sum, bytes: rad!.bytes, kopi: 'x' })
      expect(await igjen(rad!.sha256)).toMatchObject({ data: false, error: null })
      expect(await igjen('0'.repeat(64))).toMatchObject({ error: { code: 'PT409' } })
    })

    it('arkiverer aldri en åpen eller nylig avsluttet gren, og slipper ingenting annet gjennom vernet', async () => {
      const { k, apen } = await ryddedeGrener()
      const m = new Arkivmiljo(s3)
      const arkiver = async (gren: string) => {
        const { data } = await m.klient.rpc('kuratering_arkiv_tekst', { gren })
        const { sha256 } = data as { sha256: string }
        await db.query('insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [ARKIVBOTTE, `${gren}/${sha256}.json.gz`, { size: 1 }])
        return m.klient.rpc('kuratering_arkiver', { gren, sha256, fil_sha256: sha256, bytes: 1, kopi: 'x' })
      }
      expect(await arkiver(apen.gren)).toMatchObject({ error: { code: 'PT409', message: expect.stringContaining('avsluttet og ryddet') } })
      const fersk = await kuratertGren()
      await agent(claude, 'forkast', { gren: fersk.gren, grunn: 'Syntetisk' })
      expect(await arkiver(fersk.gren)).toMatchObject({ error: { code: 'PT409' } })
      // Uten fila i arkivet, eller med en annen størrelse enn den som er lest tilbake, tømmes ingenting.
      const { data } = await m.klient.rpc('kuratering_arkiv_tekst', { gren: k.gren })
      const { sha256 } = data as { sha256: string }
      const utenFil = () => m.klient.rpc('kuratering_arkiver', { gren: k.gren, sha256, fil_sha256: sha256, bytes: 5, kopi: 'x' })
      expect(await utenFil()).toMatchObject({ error: { message: 'Fila finnes ikke i arkivet.' } })
      await db.query('insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [ARKIVBOTTE, `${k.gren}/${sha256}.json.gz`, { size: 4 }])
      expect(await utenFil()).toMatchObject({ error: { message: 'Fila finnes ikke i arkivet.' } })

      // Vernet: innholdet kan bare tømmes for en gren med en rad i arkivet, og bare innholdet.
      const forsok = (sporring: string, gren: string) =>
        feilFra(() =>
          db.transaction(async (tx) => {
            await tx.query(`select set_config('kuratering.arkiverer', $1, true)`, [gren])
            await tx.query(sporring, [gren])
            await tx.rollback()
          }),
        )
      const TOM = `update kuratering.dokumenter set innhold = null, arkivert = true where gren = $1 and innhold is not null`
      expect((await forsok(TOM, k.gren))?.code).toBe('42501')
      expect((await m.arkiver()).arkivert).toBe(2)
      expect((await forsok(`update kuratering.grenrevisjoner set melding = 'x' where gren = $1`, k.gren))?.code).toBe('42501')
      expect((await forsok(`update kuratering.dokumenter set arkivert = false where gren = $1 and arkivert`, k.gren))?.code).toBe('42501')
      expect((await forsok(`update kuratering.vurderinger set begrunnelse = 'x' where gren = $1`, k.gren))?.code).toBe('42501')
      expect((await forsok(`update kuratering.arkiv set sha256 = repeat('0', 64) where gren = $1`, k.gren))?.code).toBe('42501')
      expect((await forsok(`delete from kuratering.arkiv where gren = $1`, k.gren))?.code).toBe('42501')

      // Bare tjenesterollen når inngangene, og bare systemarkitektene leser bøtta i appen.
      for (const rolle of ['anon', 'authenticated']) {
        for (const kallet of ['kuratering_arkiv_status()', 'kuratering_arkiv_neste(1)', `kuratering_arkiv_tekst('${k.gren}')`, `kuratering_arkiver('${k.gren}', '', '', 1, '')`, `kuratering_arkiv_uten_kopi('{}', 1)`, `kuratering_arkiv_ny_kopi('{}', '')`]) {
          const feil = await feilFra(() =>
            db.transaction(async (tx) => {
              await tx.query(`select set_config('role', $1, true)`, [rolle])
              await tx.query(`select public.${kallet}`)
            }),
          )
          expect(feil?.code, `${rolle} ${kallet}`).toBe('42501')
        }
      }
      const synlige = (bruker: string) =>
        som(db, bruker, async (tx) => (await tx.query<{ n: number }>('select count(*)::int as n from storage.objects where bucket_id = $1', [ARKIVBOTTE])).rows[0]!.n)
      expect(await synlige(admin)).toBeGreaterThan(0)
      expect(await synlige(leser)).toBe(0)
      expect((await feilFra(() => som(db, admin, (tx) => tx.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [ARKIVBOTTE, 'x']))))?.code).toBe('42501')
    })

    it('har en låst, kryptert kopi som gir filene tilbake, og lager en ny når den mangler eller nøklene er byttet', async () => {
      const { k, forkastet } = await ryddedeGrener()
      const m = new Arkivmiljo(s3)
      expect(await m.arkiver({ perPakke: 1 })).toMatchObject({ arkivert: 2 })
      const rader = () => kall.fasit<{ gren: string; navn: string; sha256: string; bytes: number; arkiv: string }>(
        'select gren, sti as navn, fil_sha256 as sha256, bytes::int as bytes, kopi as arkiv from kuratering.arkiv order by gren')
      const forst = await rader()
      expect(new Set(forst.map((r) => r.arkiv)).size).toBe(2)
      for (const r of forst) {
        const [v] = (await s3.versjoner('arkiv/')).filter((x) => x.navn === `arkiv/${r.arkiv}`)
        expect((await s3.las(v!.navn, v!.versjon))!.til > new Date(lager.naa.getTime() + 300 * 86_400_000).toISOString()).toBe(true)
        expect(await s3.slett(v!.navn, v!.versjon)).toBe('last')
      }

      // Gjenopprettingen: pakkene hentet fra kopilageret gir nøyaktig filene databasen viser til.
      const gjenopprett = async (mottaker: string) => {
        const mappe = mkdtempSync(join(tmpdir(), 'ousfar-arkivprove-'))
        try {
          const fra = join(mappe, 'fra')
          mkdirSync(fra)
          const versjoner = await s3.versjoner('arkiv/')
          const filer = (await rader()).map(({ gren: _, ...f }) => ({ bucket: ARKIVBOTTE, ...f }))
          for (const f of filer) await s3.hent(`arkiv/${f.arkiv}`, versjoner.find((v) => v.navn === `arkiv/${f.arkiv}`)!.versjon, join(fra, f.arkiv))
          await pakkUtArkivet({ filer }, fra, kryptering([mottaker], mappe).dekrypter, mappe, mappe)
          const funnet = filer.map((f) => readFileSync(join(mappe, 'filer', ARKIVBOTTE, f.navn)))
          filer.forEach((f, i) => expect(createHash('sha256').update(funnet[i]!).digest('hex')).toBe(f.sha256))
          await expect(pakkUtArkivet({ filer: [{ ...filer[0]!, sha256: '0'.repeat(64) }] }, fra, kryptering([mottaker], mappe).dekrypter, mappe, mappe)).rejects.toThrow('ikke den kopien viser til')
          await expect(pakkUtArkivet({ filer: [{ ...filer[0]!, arkiv: 'borte' }] }, fra, kryptering([mottaker], mappe).dekrypter, mappe, mappe)).rejects.toThrow('mangler')
          return funnet.map((d) => JSON.parse(gunzipSync(d).toString('utf8')) as Arkivinnhold)
        } finally {
          rmSync(mappe, { recursive: true, force: true })
        }
      }
      const tilbake = await gjenopprett('mottaker')
      expect(tilbake.map((t) => t.gren.id).sort()).toEqual([k.gren, forkastet.gren].sort())
      for (const t of tilbake) expect(t.dokumenter.filter((d) => d.innhold).map((d) => d.art).sort()).toEqual([...DOKUMENTER].sort())

      // En pakke er borte: bare den kurateringen får en ny kopi, fra arkivet.
      lager.versjoner.splice(lager.versjoner.findIndex((v) => v.navn === `arkiv/${forst[0]!.arkiv}`), 1)
      expect(await m.arkiver()).toMatchObject({ arkivert: 0, nyKopi: 1, varsler: [] })
      const andre = await rader()
      expect(andre[0]!.arkiv).not.toBe(forst[0]!.arkiv)
      expect(andre[1]).toEqual(forst[1])
      // Nøklene er byttet: alle får en kopi den nye nøkkelen åpner.
      expect(await m.arkiver({ mottakere: ['ny'] })).toMatchObject({ arkivert: 0, nyKopi: 2 })
      expect(await gjenopprett('ny')).toEqual(tilbake)
      expect(await m.arkiver({ mottakere: ['ny'] })).toMatchObject({ nyKopi: 0 })
      // En fil som er borte fra arkivet, varsles.
      await db.query('delete from storage.objects where name = $1', [forst[0]!.navn])
      expect((await m.arkiver({ mottakere: ['ny'] })).varsler).toEqual([expect.stringContaining('1 arkiverte kurateringer mangler fila')])
    })
  })
})

describe('figurene', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Syntetisk kurve</title><circle cx="5" cy="5" r="4"/></svg>'
  const RENSET = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><title>Syntetisk kurve</title><circle cx="5" cy="5" r="4"/></svg>'

  /** Serverens oppkobling: tjenesterollen, som i produksjonen. */
  const tjenesteklient = {
    rpc: async (funksjon: string, a: { nokkel: string; handling?: string; data?: Json }) => {
      try {
        if (funksjon === 'kuratering_agent') return { data: await agent(a.nokkel, a.handling!, a.data), error: null }
        const data = await db.transaction(async (tx) => {
          await tx.query(`select set_config('role', 'service_role', true)`)
          return (await tx.query<{ svar: unknown }>(`select public.${funksjon}($1) as svar`, [a.nokkel])).rows[0]!.svar
        })
        return { data, error: null }
      } catch (e) {
        const f = e as { code?: string; message?: string }
        return { data: null, error: { code: f.code, message: f.message } }
      }
    },
  } as unknown as SupabaseClient
  const gjennomServeren = <T = Json>(nokkel: string, handling: string, data: Json) => kallServeren<T>(tjenesteklient, nokkel, handling, data)

  it('går fra agenten gjennom serveren, kontrollen og publiseringen til siden, renset, med bredden og siteringen i bildeteksten, og holdes utenfor søket', async () => {
    const s = await nyFagside('Figurstoff')
    const apnet = await gjennomServeren<Sammendrag>(claude, 'apne', { stoff: s.slug, formaal: 'Syntetisk figur' })
    expect(apnet.status).toBe(200)
    const gren = apnet.kropp.id
    const nyRef = crypto.randomUUID()
    const dokument = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Syntetisk dosering' }] },
        {
          type: 'figur',
          attrs: { svg: SVG.replace('<circle', '<script>alert(1)</script><circle onload="x()"'), bredde: '60 %' },
          content: [
            { type: 'text', text: 'Syntetisk bildetekst ' },
            { type: 'sitering', attrs: { referanser: [nyRef] } },
          ],
        },
      ],
    }
    const endringer = [
      { ny: 'referanse', id: nyRef, innhold: { tittel: 'Figurkilde', forfattere: 'C', aar: '2026', lenke: `https://example.org/figur/${lopenummer}` } },
      { sett: s.dosering, innhold: { ...kort(s.side, 'dosering', ''), data: { dokument }, referanser: [nyRef] } },
      {
        rapport: {
          oppsummering: 'Syntetisk figur',
          seksjoner: [{ seksjon: 'dosering', endret: ['Figur med bildetekst lagt til'] }],
          kildegrunnlag: ['Figurkilde (2026)'],
        },
      },
    ]

    // En ukjent nøkkel kommer ikke forbi kontrollen før rensingen, og ingenting lagres.
    const ukjent = await gjennomServeren(lagNokkel(), 'skriv', { gren, forventet_revisjon: 0, melding: 'x', endringer })
    expect(ukjent).toEqual({ status: 403, kropp: { kode: '42501', feil: 'Agentnøkkelen er ukjent eller ikke lenger gyldig.' } })
    // En figur som ikke kan brukes, avvises med grunnen.
    const feil = await gjennomServeren(claude, 'skriv', {
      gren,
      forventet_revisjon: 0,
      melding: 'x',
      endringer: [{ sett: s.dosering, innhold: { ...kort(s.side, 'dosering', ''), data: { dokument: { type: 'doc', content: [{ type: 'figur', attrs: { svg: '<p/>' } }] } } } }],
    })
    expect(feil).toEqual({ status: 400, kropp: { kode: '22023', feil: 'Figurene kunne ikke brukes. Figur 1: Fila er ikke en SVG-figur.' } })
    const breddefeil = await gjennomServeren(claude, 'skriv', {
      gren,
      forventet_revisjon: 0,
      melding: 'x',
      endringer: [{ sett: s.dosering, innhold: { ...kort(s.side, 'dosering', ''), data: { dokument: { type: 'doc', content: [{ type: 'figur', attrs: { svg: SVG, bredde: 150 } }] } } } }],
    })
    expect(breddefeil).toEqual({
      status: 400,
      kropp: { kode: '22023', feil: 'Figurene kunne ikke brukes. Figur 1: Bredden må være et tall fra 10 til 100 (prosent av bredden i kortet), eller «auto».' },
    })
    expect((await agent<Sammendrag>(claude, 'les', { gren })).revisjon).toBe(0)

    const skrevet = await gjennomServeren<{ revisjon: number; teknisk: Teknisk }>(claude, 'skriv', { gren, forventet_revisjon: 0, melding: 'Figur', endringer })
    expect(skrevet.status).toBe(200)
    expect(skrevet.kropp.teknisk.ok).toBe(true)
    await tilGodkjent(gren)
    expect((await adm<{ ok: boolean }>('publiser', { gren, revisjon: 1 })).ok).toBe(true)

    // Siden: figuren lagret renset, og vist med bildeteksten og siteringen; kilden publisert.
    const lest = await publisert<{ elementer: { id: string; innhold: { data: { dokument: Json }; referanser: string[] } }[]; referanser: { id: string }[] }>(s.slug)
    const element = lest.elementer.find((e) => e.id === s.dosering)!
    expect(finnNoder(element.innhold.data.dokument, NODER.figur)[0]!.attrs).toEqual({ svg: RENSET, bredde: 60 })
    expect(rensDokument(element.innhold.data.dokument)).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Syntetisk dosering' }] },
        {
          type: 'figur',
          attrs: { svg: RENSET, bredde: 60 },
          content: [{ type: 'figurtekst', content: [{ type: 'text', text: 'Syntetisk bildetekst ' }, { type: 'sitering', attrs: { referanser: [nyRef] } }] }],
        },
      ],
    })
    expect(element.innhold.referanser).toEqual([nyRef])
    expect(lest.referanser.map((r) => r.id)).toContain(nyRef)

    // Søket: siden som en vanlig bruker leser den der, med bildeteksten, men uten SVG-en.
    const iderSql = `(select array_agg(objekt_id) from public.infosider where tilstand = 'publisert' and slug = $1)`
    const sok = await som(db, leser, async (tx) => (await tx.query<{ s: Json }>(`select public.les_stoffer_utvalg('publisert', ${iderSql}) as s`, [s.slug])).rows[0]!.s)
    const sokeside = (sok.sider as { stoff: { slug: string }; elementer: { id: string; innhold: { data: { dokument: Json } } }[] }[]).find(
      (side) => side.stoff.slug === s.slug,
    )!
    const iSoket = sokeside.elementer.find((e) => e.id === s.dosering)!.innhold.data.dokument
    expect(JSON.stringify(sok)).not.toContain('<svg')
    expect((iSoket.content as Json[])[1]).toEqual({ ...(element.innhold.data.dokument.content as Json[])[1], attrs: { svg: '', bredde: 60 } })
    // Resten av svaret er det samme som før figurene ble tatt ut.
    const utenSvg = (v: Json) => JSON.parse(JSON.stringify(v).split(JSON.stringify(RENSET)).join('""')) as Json
    const alle = await som(db, leser, async (tx) =>
      (await tx.query<{ s: Json }>(`select public.stoffsider_som_json(${iderSql}, 'publisert') as s`, [s.slug])).rows[0]!.s,
    )
    expect(sok).toEqual(utenSvg(alle))
  })
})
