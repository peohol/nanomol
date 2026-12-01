/**
 * Ett sammenhengende arbeidsforløp i personalkalenderen (P7b, #659,
 * docs/personal.md §8, docs/personal-akseptmatrise.md): fra kollegenes egne
 * statuser, gjennom forslaget, kladden, konflikten og «Oppdater», til
 * publiseringen, påminnelsene, et vaktbytte, tilbaketrekkingen og et avsluttet
 * medlemskap. Alt går mot testdatabasen bygd av alle migrasjonene, gjennom de
 * samme kommandoene og det samme serverendepunktet (`behandleFordeling`) som
 * appen bruker, og vakttallene regnes med fanen «Mine vakter»s egen funksjon
 * (`vakttall`) fra det kollegaen får lese.
 *
 * Stegene bygger på hverandre og kjøres i rekkefølge. Datoene regnes fra
 * databasens «i dag»: `dag[0]`–`dag[9]` er ti arbeidsdager fra en uke frem
 * (den første planperioden) og `dag[10]`–`dag[14]` de fem neste (den andre).
 *
 * I det syntetiske fagmiljøet F (ikke testmiljø, syntetisk godkjenning) er
 * medlemmene medarbeiderne, hver med sin egen konto: Ada er lokal
 * administrator, Pia vaktplanansvarlig, og Kari, Ola, Siri, Tor og Une er
 * kolleger. Kari, Ola og Siri er kvalifisert for Vakt 1 og Vakt 2, Tor bare
 * for Vakt 1 og Une for ingen. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { medRevisjon, publiseringsplan, TILBAKETREKKING_ENDRET } from '@delt/personal/kladd'
import { OWN_BLOCK } from '@delt/personal/own'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { behandleFordeling } from '../../personal/fordeling/endepunkt'
import { lesbarplan } from '../../personal/forside/plan'
import { lesGrunnlag } from '../../personal/grunnlag'
import { lesKalendergrunnlag, lesOppforinger } from '../../personal/kalender/data'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { vakttall } from '../../personal/mine/Vakttall'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, publiserKladden, syntetiskFagmiljo, testtoken, tilstand, type Personaldatabase } from './database'

const V1 = S_ID.duty1
const V2 = S_ID.duty2
const VAKTER: ReadonlySet<string> = new Set([V1, V2])

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
const TREKK = 'select public.personal_trekk_tilbake($1, $2)'

let p: Personaldatabase
/** Fagmiljøet i forløpet. */
let F: string
let iDag: string
/** Arbeidsdagene i forløpet (se over). */
const dag: string[] = []

const MEDLEMMER = { adaF: 'Ada', piaF: 'Pia', kariF: 'Kari', olaF: 'Ola', siriF: 'Siri', torF: 'Tor', uneF: 'Une' } as const
type Fornavn = (typeof MEDLEMMER)[keyof typeof MEDLEMMER]
/** Kontoen til hver, etter fornavnet. */
const konto = {} as Record<Fornavn, string>
/** Medarbeideren til hver, etter fornavnet. */
const mid = {} as Record<Fornavn, string>
const navnPa = (medarbeider: string) => (Object.keys(mid) as Fornavn[]).find((n) => mid[n] === medarbeider) ?? medarbeider
/** Kollegene som kan ha vakter, med vaktene de er kvalifisert for. */
const KVALIFIKASJONER: Partial<Record<Fornavn, string[]>> = { Kari: [V1, V2], Ola: [V1, V2], Siri: [V1, V2], Tor: [V1], Une: [] }
/** Kollegene som har valgt påminnelser, men ikke endringsvarsel (Kari har valgt begge). */
const ANDRE = ['Ola', 'Siri', 'Tor'] as const

/** Det forløpet husker mellom stegene. */
const forlop = {
  /** Dagen to kolleger byttet vakt i kladden (steg 3). */
  byttedag: '',
  /** Vakten som ble låst i kladden (steg 3). */
  laast: null as null | Vakt,
  /** Vaktene kollegene så etter den første publiseringen (steg 5). */
  publisert: [] as Vakt[],
  /** Den første publiseringen. */
  pub1: 0,
  /** Vaktbyttet etter publiseringen (steg 7): Kari og en annen kollega bytter vaktdager. */
  vaktbytte: null as null | { status: string; motpart: (typeof ANDRE)[number]; kariFra: string; motpartFra: string },
}

interface Kladdcellejson {
  medarbeider: string
  dato: string
  revisjon: number
  konflikt: boolean
  erstatter: Record<string, unknown> | null
  ny: { status: string; laast?: boolean } | null
}
interface Kladdjson {
  publisertTil: string | null
  kladd: { id: string; fra: string; til: string; tillatPublisert: boolean; revisjon: number; celler: Kladdcellejson[]; forslag?: unknown } | null
  sistePublisering: { id: number; kl: string; frist: string; fra: string; til: string } | null
}

/** En vakt: hvem, hvilken dag, hvilken vakt, og om den er låst. */
interface Vakt {
  navn: Fornavn
  dato: string
  status: string
  laast?: boolean
}
const sortert = <T extends Vakt>(v: T[]) => [...v].sort((a, b) => a.dato.localeCompare(b.dato) || a.status.localeCompare(b.status) || a.navn.localeCompare(b.navn))

/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: string, sql: string, parametre: unknown[]): Promise<string> {
  const f = await p.feil(person, sql, parametre)
  return f ? `${f.code} ${f.message}` : 'lagret'
}

const kladdjson = (person: string = konto.Pia) => p.kall<Kladdjson>(person, KLADD, [F])

/** Vaktene i kladden, slik vaktplanansvarlig ser dem. */
async function kladdvakter(): Promise<(Vakt & { revisjon: number; konflikt: boolean })[]> {
  const k = (await kladdjson()).kladd
  return sortert(
    (k?.celler ?? [])
      .filter((c) => c.ny && VAKTER.has(c.ny.status))
      .map((c) => ({ navn: navnPa(c.medarbeider) as Fornavn, dato: c.dato, status: c.ny!.status, ...(c.ny!.laast ? { laast: true } : {}), revisjon: c.revisjon, konflikt: c.konflikt })),
  )
}
const utenRevisjon = (v: (Vakt & { revisjon?: number; konflikt?: boolean })[]) => v.map(({ revisjon: _r, konflikt: _k, ...x }) => x)

/** Den operative planen slik `person` får lese den: alle registreringene, eller bare vaktene. */
const operativt = async (person: string, fra = dag[0]!, til = dag[9]!) => (await kalender(p, person, fra, til, F)).oppforinger
async function operativeVakter(person: string, fra = dag[0]!, til = dag[9]!): Promise<Vakt[]> {
  return sortert(
    (await operativt(person, fra, til))
      .filter((o) => VAKTER.has(o.status))
      .map((o) => ({ navn: navnPa(o.medarbeider) as Fornavn, dato: o.dato, status: o.status, ...(o.laast ? { laast: true } : {}) })),
  )
}
/** Registreringen i cellen slik vaktplanansvarlig ser den, eller undefined. */
const celle = async (navn: Fornavn, dato: string) => (await operativt(konto.Pia, dato, dato)).find((o) => o.medarbeider === mid[navn])

/** En endring i den operative planen fra revisjonen cellen har nå. */
const endring = async (navn: Fornavn, dato: string, status: string | null) => ({ medarbeider: mid[navn], dato, revisjon: (await celle(navn, dato))?.revisjon ?? null, status })
const endre = async (person: string, endringer: Promise<Record<string, unknown>>[]) => svar(person, ENDRE, [F, JSON.stringify(await Promise.all(endringer))])
const avvist = (melding: string) => `42501 ${melding}`

/** En endring av kladdcellen fra revisjonene kladdcellen og den operative cellen har nå (slik kladdlaget sender den). */
async function kladdendring(navn: Fornavn, dato: string, status: string | null, ekstra: Record<string, unknown> = {}) {
  const c = (await kladdjson()).kladd?.celler.find((x) => x.medarbeider === mid[navn] && x.dato === dato)
  return { medarbeider: mid[navn], dato, revisjon: c?.revisjon ?? null, erstatter_revisjon: (await celle(navn, dato))?.revisjon ?? null, status, ...ekstra }
}

/** Serverendepunktet (`POST /api/personal-fordeling`) som `person`. */
async function fordeling(person: string, kropp: Record<string, unknown>): Promise<{ status: number; svar: Record<string, unknown>; tekst: string }> {
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: 'POST',
      headers: { authorization: `Bearer ${testtoken(person)}` },
      body: JSON.stringify({ fagmiljo: F, ...kropp }),
    }),
    {},
    fordelingsoppsett(p),
  )
  const tekst = await r.text()
  return { status: r.status, svar: JSON.parse(tekst) as Record<string, unknown>, tekst }
}
/** «Lag forslag» (`new`) eller «Oppdater forslaget» (`repair`) som vaktplanansvarlig, på kladden slik den er nå. */
const forslag = async (fra: string, til: string, modus: 'new' | 'repair') =>
  fordeling(konto.Pia, { fra, til, modus, forventetRevisjon: (await kladdjson()).kladd?.revisjon ?? null })

/** Vakttallene i fanen «Mine vakter» som `person` (`vakttall`), etter navn og vakttype, bare tallene over null. */
async function vakttallSom(person: string, fra: string, til: string) {
  const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, person, F)), F)
  const plan = lesbarplan(g, lesOppforinger((await kalender(p, person, fra, til, F)).oppforinger).map((o) => o.entry), { fra, til })
  const t = vakttall(plan, fra, til)
  return {
    typer: t.typer.map((x) => x.id),
    rader: t.rader.map((r) => r.navn),
    tall: Object.fromEntries(t.rader.flatMap((r) => t.typer.flatMap((x, i) => (r.antall[i]! > 0 ? [[`${r.navn}|${x.id}`, r.antall[i]!]] : [])))),
  }
}
/** Antallet per navn og vakttype i en liste vakter, på samme form. */
const tell = (vakter: Vakt[]) =>
  vakter.reduce<Record<string, number>>((a, v) => ({ ...a, [`${v.navn} Testesen|${v.status}`]: (a[`${v.navn} Testesen|${v.status}`] ?? 0) + 1 }), {})

/** Påminnelsene og endringsvarslene som venter på å sendes (`intern.enhetsvarsler`). */
interface Varsel {
  bruker_id: string
  nokkel: string
  data: { dato?: string; status?: string }
  tillatt: boolean
}
const varsler = (formal: 'kalender' | 'kalenderendring', bruker?: string): Promise<Varsel[]> =>
  p.somServer(
    async (tx) =>
      (
        await tx.query<Varsel>(
          `select v.bruker_id, v.nokkel, v.data, intern.enhetsvarsel_tillatt(v) as tillatt
           from intern.enhetsvarsler v where v.formal = $1 and v.fagmiljo_id = $2 and ($3::uuid is null or v.bruker_id = $3) order by v.kl, v.nokkel`,
          [formal, F, bruker ?? null],
        )
      ).rows,
  )
/** Dagene `navn` har påminnelser for. */
const paaminnelsesdager = async (navn: Fornavn) => [...new Set((await varsler('kalender', konto[navn])).map((v) => v.data.dato!))].sort()
/** Dagene `navn` har vakt i den operative planen. */
const vaktdager = async (navn: Fornavn, fra = dag[0]!, til = dag[14]!) => [...new Set((await operativeVakter(konto.Pia, fra, til)).filter((v) => v.navn === navn).map((v) => v.dato))].sort()

/** Lagrer påminnelsesvalgene som `navn`, fra versjonen hen ser nå (`personal_lagre_paaminnelser`). */
async function lagrePaaminnelser(navn: Fornavn, valg: { status: string; dager: number; kl: string }[]) {
  const { versjon } = await p.kall<{ versjon: string }>(konto[navn], 'select public.personal_paaminnelser($1)', [F])
  return p.kall<{ paaminnelser: unknown[] }>(konto[navn], 'select public.personal_lagre_paaminnelser($1, $2, $3)', [F, JSON.stringify(valg), versjon])
}

/** De første arbeidsdagene (hverdag uten helligdag) fra og med `fra`. */
function arbeidsdager(fra: string, n: number): string[] {
  const ut: string[] = []
  for (let d = fra; ut.length < n; d = addDays(d, 1)) if (weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)) ut.push(d)
  return ut
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const f = await syntetiskFagmiljo(p, { nokkel: 'test-arbeidsforlop', navn: 'Fagmiljø Arbeidsforløp', administrator: 'adaF', medlemmer: MEDLEMMER, planleggere: ['piaF'] })
  F = f.id
  for (const [k, fornavn] of Object.entries(MEDLEMMER) as [keyof typeof MEDLEMMER, Fornavn][]) konto[fornavn] = f.konto[k]
  const g = await grunnlag(p, konto.Pia, F)
  iDag = g.i_dag
  for (const m of g.medarbeidere) mid[m.navn.replace(' Testesen', '') as Fornavn] = m.id
  dag.push(...arbeidsdager(addDays(iDag, 7), 15))
  // Vaktplanansvarlig velger vaktene for hver kollega i Medarbeidere (kvalifikasjonene gjelder fra i dag).
  const revisjon = new Map((g.medarbeidere as (typeof g.medarbeidere[number] & { revisjon: number })[]).map((m) => [m.id, m.revisjon]))
  for (const [navn, statuser] of Object.entries(KVALIFIKASJONER) as [Fornavn, string[]][])
    await p.kall(konto.Pia, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [F, mid[navn], JSON.stringify(statuser), revisjon.get(mid[navn])])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('arbeidsforløpet fra egne statuser til avsluttet medlemskap (P7b)', () => {
  it('1. kollegene registrerer selv tilgjengeligheten fremover, og slår på påminnelser (A-NY-17, A-NY-18, A-NY-11)', async () => {
    expect((await grunnlag(p, konto.Kari, F)).rolle).toBe('reader')
    // Kari: Forskning i dag, og Ferie over flere dager (langt fravær) i én flervalgsendring.
    expect(await endre(konto.Kari, [endring('Kari', iDag, S_ID.research)])).toBe('lagret')
    expect(await endre(konto.Kari, [...dag.slice(0, 4), dag[9]!].map((d) => endring('Kari', d, S_ID.vacation)))).toBe('lagret')
    // Ola: Ønske om fri og Ferie; Siri: Forskning og Ferie; Tor: Borte som ordinær deltidsfri.
    expect(await endre(konto.Ola, [endring('Ola', dag[3]!, S_ID.wishOff), endring('Ola', dag[9]!, S_ID.vacation)])).toBe('lagret')
    expect(await endre(konto.Siri, [endring('Siri', dag[4]!, S_ID.research), endring('Siri', dag[9]!, S_ID.vacation)])).toBe('lagret')
    expect(await endre(konto.Tor, [endring('Tor', dag[5]!, S_ID.away), endring('Tor', dag[6]!, S_ID.away)])).toBe('lagret')
    // Alle ser statusene (kollegene ser kalenderen); ingen vakter er lagt inn.
    const som = (o: { medarbeider: string; dato: string; status: string }) => `${navnPa(o.medarbeider)} ${o.dato} ${o.status}`
    const forventet = [
      `Kari ${iDag} ${S_ID.research}`,
      ...[...dag.slice(0, 4), dag[9]!].map((d) => `Kari ${d} ${S_ID.vacation}`),
      `Ola ${dag[3]} ${S_ID.wishOff}`,
      `Ola ${dag[9]} ${S_ID.vacation}`,
      `Siri ${dag[4]} ${S_ID.research}`,
      `Siri ${dag[9]} ${S_ID.vacation}`,
      `Tor ${dag[5]} ${S_ID.away}`,
      `Tor ${dag[6]} ${S_ID.away}`,
    ].sort()
    expect((await operativt(konto.Une, iDag, dag[9]!)).map(som).sort()).toEqual(forventet)

    // Påminnelsene: Kari vil ha påminnelse dagen før hver vakt og varsel når en annen endrer planen hennes;
    // Ola, Siri og Tor vil ha påminnelse samme morgen, uten endringsvarsel. Une og Ada har ikke valgt noe.
    await lagrePaaminnelser('Kari', [
      { status: V1, dager: 1, kl: '15:00' },
      { status: V2, dager: 1, kl: '15:00' },
    ])
    for (const formal of ['kalender', 'kalenderendring']) await p.kall(konto.Kari, 'select public.sett_enhetsvarselvalg($1, true)', [formal])
    for (const navn of ANDRE) {
      await lagrePaaminnelser(navn, [
        { status: V1, dager: 0, kl: '07:30' },
        { status: V2, dager: 0, kl: '07:30' },
      ])
      await p.kall(konto[navn], `select public.sett_enhetsvarselvalg('kalender', true)`)
    }
    // Ingen vakter, ingen påminnelser; egne statuser gir aldri endringsvarsel.
    expect(await varsler('kalender')).toEqual([])
    expect(await varsler('kalenderendring')).toEqual([])
  })

  it('2. vaktplanansvarlig lager forslaget gjennom endepunktet: en kladd som respekterer statusene, med årsaken for den udekkede plassen (A-PUB-01, A-PUB-02, K-KLA-1, K-KLA-6)', async () => {
    // En kollega får ikke lage forslag og ser ingen kladd (A-PUB-08).
    expect((await fordeling(konto.Ola, { fra: dag[0], til: dag[9], modus: 'new', forventetRevisjon: null })).status).toBe(403)

    const r = await forslag(dag[0]!, dag[9]!, 'new')
    expect(r.status, r.tekst).toBe(200)
    const f = r.svar.forslag as { fairness: unknown; uncovered: { date: string; statusId: string; reasons: string[] }[] }
    // Vaktplanansvarlig har ikke myndighet over vaktfritaket: ingen forventede tall (A-FRI-04).
    expect(f.fairness).toBeNull()
    expect(r.tekst).not.toMatch(/exempt|fritak|forslagsgrunnlag|avtrykk/)
    // Én udekket plass: Vakt 2 den siste dagen, da Kari, Ola og Siri har ferie og Tor bare kan ta Vakt 1. Årsaken står ved plassen.
    expect(f.uncovered.map((u) => [u.date, u.statusId])).toEqual([[dag[9], V2]])
    expect(f.uncovered[0]!.reasons.length).toBeGreaterThan(0)
    expect(f.uncovered[0]!.reasons.join(' ')).toMatch(/Kari Testesen/)

    // Kladden er den databasen har.
    const k = lesKladdsvar(r.svar.kladd).kladd!
    expect(lesKladdsvar(await kladdjson()).kladd).toEqual(k)
    expect(k).toMatchObject({ fra: dag[0], til: dag[9], forslag: { foreldet: false } })
    const vakter = await kladdvakter()
    // Alle de andre 19 plassene er dekket, én per vakttype og dag.
    expect(vakter).toHaveLength(2 * 10 - 1)
    expect(new Set(vakter.map((v) => `${v.dato}|${v.status}`)).size).toBe(vakter.length)
    // Én status per dag: ingen vakt på en dag med egen status, og hver vakt til en som er kvalifisert for den.
    const statuser = new Set((await operativt(konto.Pia, dag[0], dag[9])).map((o) => `${navnPa(o.medarbeider)}|${o.dato}`))
    for (const v of vakter) {
      expect(statuser.has(`${v.navn}|${v.dato}`), `${v.navn} ${v.dato}`).toBe(false)
      expect(KVALIFIKASJONER[v.navn] ?? [], `${v.navn} ${v.status}`).toContain(v.status)
    }
    expect(new Set(vakter.map((v) => `${v.navn}|${v.dato}`)).size).toBe(vakter.length)
    expect(vakter.filter((v) => v.navn === 'Tor').every((v) => v.status === V1)).toBe(true)

    // Kollegene ser ingen kladd: ikke i kalenderen, og ikke kladden selv (K-KLA-1).
    for (const kollega of [konto.Ola, konto.Une]) {
      expect(await operativeVakter(kollega)).toEqual([])
      expect(await p.feilkode(kollega, KLADD, [F])).toBe('42501')
    }
    // Ingen påminnelser eller endringsvarsler om kladden (K-VAR-2).
    expect(await varsler('kalender')).toEqual([])
    expect(await varsler('kalenderendring')).toEqual([])
  })

  it('3. vaktplanansvarlig justerer kladden for hånd: bytter to vakter samme dag og låser en (A-PUB-01, A-PUB-04, K-KLA-6)', async () => {
    const vakter = await kladdvakter()
    const begge = new Set(['Kari', 'Ola', 'Siri'])
    // Den første dagen der begge som har vakt, er kvalifisert for begge vaktene.
    const byttedag = dag.slice(0, 9).find((d) => vakter.filter((v) => v.dato === d && begge.has(v.navn)).length === 2)!
    expect(byttedag).toBeDefined()
    const v1 = vakter.find((v) => v.dato === byttedag && v.status === V1)!.navn
    const v2 = vakter.find((v) => v.dato === byttedag && v.status === V2)!.navn
    // Én endring for byttet; hver for seg ville gitt to like vakter samme dag.
    expect(await svar(konto.Pia, ENDRE_KLADD, [F, JSON.stringify([await kladdendring(v1, byttedag, V2)])])).toMatch(/^22023 Vakt 2 er alt tildelt samme dag/)
    expect(await svar(konto.Pia, ENDRE_KLADD, [F, JSON.stringify([await kladdendring(v1, byttedag, V2), await kladdendring(v2, byttedag, V1)])])).toBe('lagret')
    forlop.byttedag = byttedag

    // En vakt låses (en avtale som fordelingen ikke skal røre): Siris første vakt en annen dag.
    const laas = (await kladdvakter()).find((v) => v.navn === 'Siri' && v.dato !== byttedag)!
    expect(await svar(konto.Pia, ENDRE_KLADD, [F, JSON.stringify([await kladdendring('Siri', laas.dato, laas.status, { laast: true })])])).toBe('lagret')
    forlop.laast = { navn: 'Siri', dato: laas.dato, status: laas.status, laast: true }

    const etter = utenRevisjon(await kladdvakter())
    const forventet = sortert(
      utenRevisjon(vakter).map((v) =>
        v.dato === byttedag ? { ...v, status: v.status === V1 ? V2 : V1 } : v.navn === 'Siri' && v.dato === laas.dato ? { ...v, laast: true } : v,
      ),
    )
    expect(etter).toEqual(forventet)
    // Den operative planen er urørt, og kollegene ser fortsatt ingen vakter.
    expect(await operativeVakter(konto.Pia)).toEqual([])
    expect(await operativeVakter(konto.Kari)).toEqual([])
  })

  it('4. en kollegas egen status på en dag med kladdevakt gir konflikt; publiseringen avvises til «Oppdater» har reparert med én endring (A-NY-20, K-KLA-2–4, A-PUB-03, A-FOR-14)', async () => {
    const vakter = await kladdvakter()
    const operative = await operativt(konto.Pia)
    const opptatt = (navn: Fornavn, d: string) => operative.some((o) => o.medarbeider === mid[navn] && o.dato === d) || vakter.some((v) => v.navn === navn && v.dato === d)
    // En kladdevakt (ikke den låste eller byttet) som en annen kvalifisert, ledig kollega kan ta.
    const konflikt = vakter.find(
      (v) =>
        !v.laast &&
        v.dato !== forlop.byttedag &&
        (Object.keys(KVALIFIKASJONER) as Fornavn[]).some((q) => q !== v.navn && KVALIFIKASJONER[q]!.includes(v.status) && !opptatt(q, v.dato)),
    )!
    expect(konflikt).toBeDefined()
    const holder = konflikt.navn

    // Kollegaen ser ingen vakt den dagen og registrerer Ferie selv: det lagres (B15 gjelder bare publiserte vakter).
    expect(await endre(konto[holder], [endring(holder, konflikt.dato, S_ID.vacation)])).toBe('lagret')
    expect((await celle(holder, konflikt.dato))?.status).toBe(S_ID.vacation)

    // Kladdevakten står i konflikt, de andre ikke, og forslaget er foreldet.
    const k = await kladdjson()
    expect(k.kladd!.celler.filter((c) => c.konflikt).map((c) => [navnPa(c.medarbeider), c.dato])).toEqual([[holder, konflikt.dato]])
    const kladd = lesKladdsvar(k).kladd!
    expect(kladd.forslag?.foreldet).toBe(true)
    // Den teller ikke i dekningen: plassen er udekket i planen slik den ville blitt publisert (domenet med revisjonene).
    const g = await grunnlag(p, konto.Pia, F)
    const oppforinger = (await kalender(p, konto.Pia, iDag, dag[9]!, F)).oppforinger
    const revisjoner = new Map(oppforinger.map((o) => [o.id, o.revisjon]))
    const plan = publiseringsplan(tilstand(g, oppforinger), kladd, iDag, medRevisjon((e) => revisjoner.get(e.id)))
    expect(plan.konflikter.map((c) => [navnPa(c.personId), c.date])).toEqual([[holder, konflikt.dato]])
    expect(plan.udekket.map((u) => [u.date, u.status.id])).toContainEqual([konflikt.dato, konflikt.status])

    // Publiseringen avvises, også med bekreftelse, og ingenting endres.
    for (const bekreftet of [0, 1, 2])
      expect(await svar(konto.Pia, PUBLISER, [F, k.kladd!.revisjon, bekreftet])).toBe(
        '22023 1 vakt i kladden er i konflikt med endringer i kalenderen. Oppdater forslaget eller fjern konfliktene før publisering.',
      )
    expect(await operativeVakter(konto.Pia)).toEqual([])

    // «Oppdater forslaget»: færrest mulige endringer. Bare plassen i konflikt får en annen; låsen og byttet står.
    const r = await forslag(dag[0]!, dag[9]!, 'repair')
    expect(r.status, r.tekst).toBe(200)
    const etter = await kladdvakter()
    expect(etter.filter((c) => c.konflikt)).toEqual([])
    const plassen = (v: Vakt) => v.dato === konflikt.dato && v.status === konflikt.status
    expect(utenRevisjon(etter).filter((v) => !plassen(v))).toEqual(utenRevisjon(vakter).filter((v) => !plassen(v)))
    expect(utenRevisjon(etter)).toContainEqual(forlop.laast)
    const ny = etter.filter(plassen)
    expect(ny).toHaveLength(1)
    expect(ny[0]!.navn).not.toBe(holder)
    expect(KVALIFIKASJONER[ny[0]!.navn]).toContain(konflikt.status)
    expect(lesKladdsvar(await kladdjson()).kladd!.forslag).toMatchObject({ request: { mode: 'repair' }, foreldet: false })
    // Kollegaens Ferie står.
    expect((await celle(holder, konflikt.dato))?.status).toBe(S_ID.vacation)
  })

  it('5. publiseringen krever bekreftelse av den udekkede plassen; så ser kollegene vaktene, og vakttallene stemmer (K-KLA-7, A-PUB-02, A-BEL-06, A-PUB-07)', async () => {
    const vakter = utenRevisjon(await kladdvakter())
    const { revisjon } = (await kladdjson()).kladd!
    const f = await p.feil(konto.Pia, PUBLISER, [F, revisjon, 0])
    expect([f?.code, f?.message, JSON.parse(f?.detail ?? '{}')]).toEqual(['PT428', '1 plass er udekket. Bekreft at forslaget publiseres med dem.', { udekket: 1 }])
    expect(await operativeVakter(konto.Ola)).toEqual([])

    const etter = await p.kall<Kladdjson>(konto.Pia, PUBLISER, [F, revisjon, 1])
    expect(etter).toMatchObject({ publisertTil: dag[9], kladd: null, sistePublisering: { fra: dag[0], til: dag[9] } })
    forlop.pub1 = etter.sistePublisering!.id

    // Kollegene ser nøyaktig vaktene fra kladden, med låsen.
    for (const kollega of [konto.Ola, konto.Une, konto.Kari]) expect(await operativeVakter(kollega)).toEqual(vakter)
    forlop.publisert = vakter
    expect(vakter).toContainEqual(forlop.laast)
    expect((await grunnlag(p, konto.Une, F)).publisertTil).toBe(dag[9])

    // Vakttallene i «Mine vakter» som kollega: bare antallet, og det er vaktene som ble publisert.
    const tall = await vakttallSom(konto.Une, dag[0]!, dag[9]!)
    expect(tall.typer).toEqual([V1, V2])
    expect(tall.rader).toEqual(['Ada', 'Kari', 'Ola', 'Pia', 'Siri', 'Tor', 'Une'].map((n) => `${n} Testesen`))
    expect(tall.tall).toEqual(tell(vakter))
    // Det samme antallet i vaktbelastningen vaktplanansvarlig ser, uten forventet antall (A-BEL-05).
    const b = await fordeling(konto.Pia, { handling: 'belastning', fra: dag[0], til: dag[9] })
    expect(b.status, b.tekst).toBe(200)
    const typer = (b.svar.belastning as { types: { statusId: string; rows: { personId: string; before: { count: number; expected: number | null } }[] }[] }).types
    const fraBelastning = Object.fromEntries(
      typer.flatMap((t) => t.rows.flatMap((r) => (r.before.count > 0 ? [[`${navnPa(r.personId)} Testesen|${t.statusId}`, r.before.count]] : []))),
    )
    expect(fraBelastning).toEqual(tall.tall)
    expect(typer.flatMap((t) => t.rows).every((r) => r.before.expected === null)).toBe(true)
  })

  it('6. påminnelsene planlegges for egne publiserte vakter, og endringsvarselet går til den som valgte det (A-NY-11, K-VAR-1, K-VAR-2, B10)', async () => {
    expect((await vaktdager('Kari')).length).toBeGreaterThan(0)
    for (const navn of ['Kari', ...ANDRE] as const) {
      expect(await paaminnelsesdager(navn), navn).toEqual(await vaktdager(navn))
      expect((await varsler('kalender', konto[navn])).every((v) => v.tillatt), navn).toBe(true)
    }
    // Én påminnelse per vakt etter valget: Kari dagen før kl. 15, de andre samme dag kl. 07.30.
    expect((await varsler('kalender', konto.Kari)).map((v) => v.nokkel)).toEqual((await vaktdager('Kari')).map((d) => `p:${F}:${konto.Kari}:${d}:1:1500`))
    for (const navn of ANDRE)
      expect((await varsler('kalender', konto[navn])).map((v) => v.nokkel), navn).toEqual((await vaktdager(navn)).map((d) => `p:${F}:${konto[navn]}:${d}:0:0730`))
    // Ingen andre får påminnelser: Une og Ada har ikke valgt dem, og Pia har ingen vakter.
    const mottakere = new Set<string>([konto.Kari, ...ANDRE.map((n) => konto[n])])
    expect((await varsler('kalender')).every((v) => mottakere.has(v.bruker_id))).toBe(true)
    // Publiseringen endret Karis plan: hun får endringsvarselet hun valgte; de andre valgte det ikke.
    expect((await varsler('kalenderendring')).map((v) => [v.bruker_id, v.nokkel])).toEqual([[konto.Kari, `e:${F}`]])
  })

  it('7. vaktplanansvarlig bytter to publiserte vakter mellom Kari og en kollega i én endring: påminnelsene følger vaktene, endringsvarselet går til den som valgte det, og vakten teller for den som har den (A-FOR-18, K-VAR-1, B10, A-ANG-02)', async () => {
    const vakter = await operativeVakter(konto.Pia)
    const statuser = new Set((await operativt(konto.Pia)).map((o) => `${navnPa(o.medarbeider)}|${o.dato}`))
    const harDag = (navn: Fornavn, d: string) => statuser.has(`${navn}|${d}`)
    // Kari og en kollega (først Ola) har den samme vakten hver sin dag, og er ledige den andres dag: de bytter vaktdager.
    let par: NonNullable<typeof forlop.vaktbytte> | null = null
    for (const motpart of ANDRE)
      for (const k of vakter.filter((v) => v.navn === 'Kari' && !v.laast))
        for (const o of vakter.filter((v) => v.navn === motpart && !v.laast && v.status === k.status && v.dato !== k.dato))
          if (!par && !harDag('Kari', o.dato) && !harDag(motpart, k.dato)) par = { status: k.status, motpart, kariFra: k.dato, motpartFra: o.dato }
    expect(par, 'Kari og en kollega har to vakter som kan byttes').not.toBeNull()
    const { status, motpart, kariFra, motpartFra } = par!
    forlop.vaktbytte = par
    // En tredje kollega leser vakttallene.
    const leser = konto.Une
    const tallFor = await vakttallSom(leser, dag[0]!, dag[9]!)
    // Endringsvarselet fra publiseringen er sendt (det som venter, er tømt), så bare byttet gir et nytt.
    await p.somServer((tx) => tx.query(`delete from intern.enhetsvarsler where formal = 'kalenderendring' and fagmiljo_id = $1`, [F]))

    expect(
      await endre(konto.Pia, [endring('Kari', kariFra, null), endring(motpart, kariFra, status), endring(motpart, motpartFra, null), endring('Kari', motpartFra, status)]),
    ).toBe('lagret')

    // Bare de fire cellene er endret: kollegaen har vakten Kari hadde, og omvendt; ingen andre vakter er rørt.
    const etter = await operativeVakter(konto[motpart])
    const flytt = (v: Vakt): Vakt =>
      v.status === status && v.dato === kariFra && v.navn === 'Kari'
        ? { ...v, navn: motpart }
        : v.status === status && v.dato === motpartFra && v.navn === motpart
          ? { ...v, navn: 'Kari' }
          : v
    expect(etter).toEqual(sortert(forlop.publisert.map(flytt)))

    // Påminnelsene er avlyst og planlagt på nytt for den som har vakten nå, etter hver sitt valg.
    expect(await paaminnelsesdager('Kari')).toEqual(await vaktdager('Kari'))
    expect(await paaminnelsesdager('Kari')).toContain(motpartFra)
    expect(await paaminnelsesdager('Kari')).not.toContain(kariFra)
    expect(await paaminnelsesdager(motpart)).toEqual(await vaktdager(motpart))
    expect(await paaminnelsesdager(motpart)).toContain(kariFra)
    expect(await paaminnelsesdager(motpart)).not.toContain(motpartFra)
    expect((await varsler('kalender', konto.Kari)).find((v) => v.data.dato === motpartFra)?.nokkel).toBe(`p:${F}:${konto.Kari}:${motpartFra}:1:1500`)
    expect((await varsler('kalender', konto[motpart])).find((v) => v.data.dato === kariFra)?.nokkel).toBe(`p:${F}:${konto[motpart]}:${kariFra}:0:0730`)
    // Endringsvarselet går bare til Kari, som valgte det; kollegaen valgte det ikke.
    expect((await varsler('kalenderendring')).map((v) => [v.bruker_id, v.nokkel, v.tillatt])).toEqual([[konto.Kari, `e:${F}`, true]])

    // Vakten teller for den som faktisk har den: hver dag for seg, og samlet er tallene de samme.
    const motpartsnavn = `${motpart} Testesen|${status}`
    expect((await vakttallSom(leser, kariFra, kariFra)).tall).toEqual(tell(etter.filter((v) => v.dato === kariFra)))
    expect((await vakttallSom(leser, kariFra, kariFra)).tall[motpartsnavn]).toBe(1)
    expect((await vakttallSom(leser, kariFra, kariFra)).tall[`Kari Testesen|${status}`]).toBeUndefined()
    expect((await vakttallSom(leser, motpartFra, motpartFra)).tall[`Kari Testesen|${status}`]).toBe(1)
    expect((await vakttallSom(leser, motpartFra, motpartFra)).tall[motpartsnavn]).toBeUndefined()
    expect((await vakttallSom(leser, dag[0]!, dag[9]!)).tall).toEqual(tallFor.tall)
  })

  it('8. negative tilfeller: egen publisert vakt, egne vakter, andres statuser, en ukvalifisert, og ingen kladd eller forventede tall for kollegene (A-NY-18, B15, A-TIL-02, A-PUB-08, A-BEL-05, K-KLA-1)', async () => {
    const { status, motpart, kariFra, motpartFra } = forlop.vaktbytte!
    const for_ = await operativt(konto.Pia, iDag, dag[14]!)
    // Kari prøver Ferie på dagen med sin egen publiserte vakt: avvist, og vakten står (B15).
    expect(await endre(konto.Kari, [endring('Kari', motpartFra, S_ID.vacation)])).toBe(avvist(OWN_BLOCK.duty))
    expect(await endre(konto.Kari, [endring('Kari', motpartFra, null)])).toBe(avvist(OWN_BLOCK.duty))
    // Kari prøver å tildele seg en vakt, i publisert plan og etter den.
    const ledig = dag.slice(4, 9).find((d) => !for_.some((o) => o.medarbeider === mid.Kari && o.dato === d)) ?? dag[12]!
    for (const d of [ledig, dag[12]!]) expect(await endre(konto.Kari, [endring('Kari', d, V1)]), d).toBe(avvist(OWN_BLOCK.allocated))
    // Kari prøver å endre Olas status og kollegaens vakt.
    expect(await endre(konto.Kari, [endring('Ola', dag[9]!, null)])).toBe(avvist(OWN_BLOCK.other))
    expect(await endre(konto.Kari, [endring(motpart, kariFra, null)])).toBe(avvist(OWN_BLOCK.other))
    // Ett sperret ledd stopper hele flervalget.
    expect(await endre(konto.Kari, [endring('Kari', dag[13]!, S_ID.homeOffice), endring('Ola', dag[13]!, S_ID.homeOffice)])).toBe(avvist(OWN_BLOCK.other))

    // Vaktplanansvarlig prøver å bytte Karis vakt til Une, som ikke er kvalifisert: avvist.
    expect(await endre(konto.Pia, [endring('Kari', motpartFra, null), endring('Une', motpartFra, status)])).toBe(
      `22023 Une Testesen er ikke kvalifisert for ${status === V1 ? 'vakt 1' : 'vakt 2'}.`,
    )
    expect(await operativt(konto.Pia, iDag, dag[14]!)).toEqual(for_)

    // Kollegene når verken kladden, kommandoene for den, forslaget eller vaktbelastningen med forventet antall (A-PUB-08, A-BEL-05).
    for (const [sql, parametre] of [
      [KLADD, [F]],
      [ENDRE_KLADD, [F, '[]']],
      [PUBLISER, [F, 1, 0]],
      [TREKK, [F, forlop.pub1]],
    ] as const)
      expect(await p.feilkode(konto.Kari, sql, [...parametre]), sql).toBe('42501')
    for (const kropp of [
      { fra: dag[10], til: dag[14], modus: 'new', forventetRevisjon: null },
      { handling: 'belastning', fra: dag[0], til: dag[9] },
      { handling: 'vurdering', dato: dag[0], status: V1 },
    ])
      expect((await fordeling(konto.Kari, kropp)).status, JSON.stringify(kropp)).toBe(403)
    // Det kollegaen leser, har ingen fritak, kladd, kvalifikasjoner eller forventede tall (bare oppsettets tekster nevner vaktfritaket).
    const lest = JSON.stringify([await grunnlag(p, konto.Kari, F), await kalender(p, konto.Kari, iDag, dag[14]!, F)])
    expect(lest).not.toMatch(/"(fritak|fritak_revisjon|exempt|kladd|kvalifikasjoner|expected|target|historyTarget|fairness)":/)
    expect(await operativt(konto.Pia, iDag, dag[14]!)).toEqual(for_)
  })

  it('9. tilbaketrekking: bare den siste publiseringen og bare uten senere endringer; den forrige planen kommer tilbake, og påminnelsene revideres (A-PUB-09, K-KLA-8)', async () => {
    // Den første publiseringen kan ikke trekkes tilbake: vaktbyttet har endret vaktene i den.
    expect(await svar(konto.Pia, TREKK, [F, forlop.pub1])).toBe(`22023 ${TILBAKETREKKING_ENDRET}`)

    // Den neste perioden: et nytt forslag, publisert.
    const r = await forslag(dag[10]!, dag[14]!, 'new')
    expect(r.status, r.tekst).toBe(200)
    const nye = utenRevisjon(await kladdvakter())
    expect(nye.length).toBeGreaterThan(0)
    expect(await varsler('kalender', konto.Kari)).toHaveLength((await vaktdager('Kari')).length)
    const ukeEn = Object.fromEntries(await Promise.all((['Kari', ...ANDRE] as const).map(async (n) => [n, await paaminnelsesdager(n)] as const)))
    const ukeEnVakter = await operativeVakter(konto.Ola)
    expect(await publiserKladden(p, konto.Pia, F)).toMatchObject({ kladd: null, publisertTil: dag[14] })
    const pub2 = (await kladdjson()).sistePublisering!
    expect(pub2.id).toBeGreaterThan(forlop.pub1)
    expect(await operativeVakter(konto.Ola, dag[10], dag[14])).toEqual(nye)
    for (const navn of ['Kari', ...ANDRE] as const) expect(await paaminnelsesdager(navn), navn).toEqual(await vaktdager(navn))
    expect(nye.some((v) => v.navn === 'Kari')).toBe(true)
    expect(await paaminnelsesdager('Kari')).not.toEqual(ukeEn.Kari)

    // En kollega kan ikke trekke den tilbake; vaktplanansvarlig kan, de første 24 timene.
    expect(await p.feilkode(konto.Ola, TREKK, [F, pub2.id])).toBe('42501')
    const etter = await p.kall<Kladdjson>(konto.Pia, TREKK, [F, pub2.id])
    // Den forrige operative planen: publisert til og med den siste dagen i den første perioden, og forslaget er kladd igjen.
    expect(etter.publisertTil).toBe(dag[9])
    expect((await grunnlag(p, konto.Ola, F)).publisertTil).toBe(dag[9])
    expect(await operativeVakter(konto.Ola, addDays(dag[9]!, 1), dag[14]!)).toEqual([])
    expect(await operativeVakter(konto.Ola)).toEqual(ukeEnVakter)
    expect(utenRevisjon(await kladdvakter())).toEqual(nye)
    expect(await p.feilkode(konto.Ola, KLADD, [F])).toBe('42501')
    // Påminnelsene for vaktene som ikke lenger er publisert, er avlyst; de fra den første perioden står.
    for (const navn of ['Kari', ...ANDRE] as const) expect(await paaminnelsesdager(navn), navn).toEqual(ukeEn[navn])
    expect((await varsler('kalender')).every((v) => v.data.dato! <= dag[9]!)).toBe(true)
    // Endringsvarsler bare til den som valgte dem.
    expect((await varsler('kalenderendring')).every((v) => v.bruker_id === konto.Kari)).toBe(true)
    // Den samme publiseringen kan ikke trekkes tilbake to ganger.
    expect(await svar(konto.Pia, TREKK, [F, pub2.id])).toMatch(/^22023 /)
  })

  it('10. Kari slutter: ute av den fremtidige planleggingen, uten tilgang og påminnelser, og historikken står (A-NY-05, K-MED-3, K-VAR-3)', async () => {
    expect((await kladdvakter()).some((v) => v.navn === 'Kari') || (await vaktdager('Kari')).length > 0).toBe(true)
    await avsluttMedlemskap(p.db, konto.Kari, F)

    // Ingen tilgang til kalenderen, påminnelsene eller kommandoene.
    for (const [sql, parametre] of [
      ['select public.personal_grunnlag($1)', [F]],
      ['select public.personal_kalender($1, $2, $3)', [F, iDag, dag[9]]],
      ['select public.personal_paaminnelser($1)', [F]],
      [ENDRE, [F, JSON.stringify([{ medarbeider: mid.Kari, dato: dag[12], revisjon: null, status: S_ID.vacation }])]],
    ] as const)
      expect(await p.feilkode(konto.Kari, sql, [...parametre]), sql).toMatch(/^(P0002|42501)$/)
    expect((await fordeling(konto.Kari, { handling: 'belastning', fra: dag[0], til: dag[9] })).status).toBe(404)

    // Påminnelsene og endringsvarselet stopper: vaktene etter i dag er tatt ut av planen.
    expect(await varsler('kalender', konto.Kari)).toEqual([])
    expect((await varsler('kalenderendring', konto.Kari)).every((v) => !v.tillatt)).toBe(true)
    // De andres påminnelser står.
    for (const navn of ANDRE) expect(await paaminnelsesdager(navn), navn).toEqual(await vaktdager(navn))

    // Ute av den fremtidige planleggingen: ingen registreringer etter i dag, ingen celler i kladden, kvalifikasjonene avsluttet i dag.
    expect((await operativt(konto.Pia, addDays(iDag, 1), dag[14]!)).filter((o) => o.medarbeider === mid.Kari)).toEqual([])
    expect((await kladdvakter()).filter((v) => v.navn === 'Kari')).toEqual([])
    const g = await grunnlag(p, konto.Pia, F)
    const kari = g.medarbeidere.find((m) => m.id === mid.Kari)!
    expect(kari.aktiv_til).toBe(iDag)
    expect(kari.kvalifikasjoner).toEqual([V1, V2].map((status) => ({ status, fra: iDag, til: iDag })))
    // Vaktplanansvarlig kan ikke gi henne vakter, verken i kladden eller i den publiserte planen.
    expect(await svar(konto.Pia, ENDRE_KLADD, [F, JSON.stringify([await kladdendring('Kari', dag[12]!, V1)])])).toMatch(/^22023 Kari Testesen var ikke registrert som medarbeider denne dagen/)
    // «Oppdater forslaget» fyller kladden uten henne.
    const k = (await kladdjson()).kladd!
    const r = await forslag(k.fra, k.til, 'repair')
    expect(r.status, r.tekst).toBe(200)
    expect((await kladdvakter()).some((v) => v.navn === 'Kari')).toBe(false)
    expect((await kladdvakter()).length).toBeGreaterThan(0)
    // Kollegenes vakttall for perioden etter i dag har henne ikke med.
    expect((await vakttallSom(konto.Ola, dag[0]!, dag[9]!)).rader).not.toContain('Kari Testesen')

    // Historikken står: registreringen i dag, og endringsloggen med vaktene hun hadde og at de ble tatt ut.
    expect((await celle('Kari', iDag))?.status).toBe(S_ID.research)
    const logg = await p.kall<{ medarbeider: string; dato: string; foer?: { status?: string }; etter?: { status?: string } }[]>(
      konto.Pia,
      'select public.personal_historikk($1, $2, $3)',
      [F, iDag, dag[9]],
    )
    const hennes = logg.filter((x) => x.medarbeider === mid.Kari)
    expect(hennes.some((x) => x.etter?.status === S_ID.vacation)).toBe(true)
    expect(hennes.some((x) => VAKTER.has(x.foer?.status ?? '') && !x.etter)).toBe(true)
    expect(hennes.some((x) => VAKTER.has(x.etter?.status ?? ''))).toBe(true)
  })
})
