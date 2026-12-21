/**
 * Påminnelsene om egne vakter og oppgaver og varselet ved endring i egen
 * publisert plan (P6, #640, docs/personal.md §8.9, docs/personal-database.md,
 * «Påminnelser og endringsvarsel»): A-NY-11, K-VAR-1–3, B7 og B10, mot
 * testdatabasen med de felles varslene på enheten (#600).
 *
 * I det syntetiske fagmiljøet R (ikke testmiljø, syntetisk godkjenning) er
 * medlemmene medarbeiderne: Kari (kollegaR) og Ola (annenR) er kolleger, Pia
 * (planR) vaktplanansvarlig og Ada (adminR) lokal administrator. I Sandkasse
 * (S, funksjonen på) er vanligB, med «Vis som», den syntetiske medarbeideren
 * Alma Berg, og adminB vaktplanansvarlig. Bare syntetiske kontoer og
 * medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { reminderErrors, type Reminder } from '@delt/personal/reminders'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { arbeidsdagFra, arbeidsdag as arbeidsdagEtter, arbeidsdager as arbeidsdagerEtter } from './arbeidsdager'
import { ALT_PUBLISERT, PILOT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let R: string
const konto = { adminR: '', planR: '', kollegaR: '', annenR: '' }
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

/** Det som venter på å sendes for formålet, slik databasen har det. */
interface Varsel {
  bruker_id: string
  nokkel: string
  fagmiljo_id: string
  tittel: string
  tekst: string
  sti: string
  kl: string
  data: Record<string, unknown>
  tillatt: boolean
}

const varsler = (formal: string, bruker?: string): Promise<Varsel[]> =>
  p.somServer(async (tx) =>
    (
      await tx.query<Varsel>(
        `select v.bruker_id, v.nokkel, v.fagmiljo_id, v.tittel, v.tekst, v.sti, to_char(v.kl at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as kl,
                v.data, intern.enhetsvarsel_tillatt(v) as tillatt
         from intern.enhetsvarsler v where v.formal = $1 and ($2::uuid is null or v.bruker_id = $2) order by v.kl, v.nokkel`,
        [formal, bruker ?? null],
      )
    ).rows,
  )
const glem = (formal: string) => p.somServer((tx) => tx.query('delete from intern.enhetsvarsler where formal = $1', [formal]))

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const HENT = 'select public.personal_paaminnelser($1)'
const LAGRE = 'select public.personal_lagre_paaminnelser($1, $2, $3)'

interface Svar {
  oppgaver: { status: string; navn: string }[]
  paaminnelser: { status: string; dager: number; kl: string }[]
  versjon: string
  medarbeider: boolean
}

/** Versjonen av valgene slik `person` ser dem nå. */
const versjon = async (person: string, fagmiljo = R) => (await p.kall<Svar>(person, HENT, [fagmiljo])).versjon

/** Lagrer valgene som `person`, fra versjonen hen ser nå. */
const lagre = async (person: string, valg: { status: string; dager: number; kl: string }[], fagmiljo = R) =>
  p.kall<Svar>(person, LAGRE, [fagmiljo, JSON.stringify(valg), await versjon(person, fagmiljo)])

/** Setter cellen som `person`, fra revisjonen den har nå. */
async function sett(person: string, medarbeider: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}, fagmiljo = R, admin = konto.adminR) {
  const celle = (await kalender(p, admin, dato, dato, fagmiljo)).oppforinger.find((o) => o.medarbeider === medarbeider)
  await p.kall(person, ENDRE, [fagmiljo, JSON.stringify([{ medarbeider, dato, revisjon: celle?.revisjon ?? null, status, ...ekstra }])])
}

const arbeidsdag = (n: number) => arbeidsdagEtter(iDag, n)
/** `n` ulike arbeidsdager etter hverandre, den første minst `fra` dager frem (over en helg eller påsken kan `arbeidsdag` gi samme dag). */
const arbeidsdager = (fra: number, n: number) => arbeidsdagerEtter(iDag, fra, n)

/** Den siste søndagen i måneden (1–12) i året: sommertiden begynner i mars og slutter i oktober i Europa. */
function sisteSondag(aar: number, maned: number): string {
  const d = new Date(Date.UTC(aar, maned, 0))
  d.setUTCDate(d.getUTCDate() - d.getUTCDay())
  return d.toISOString().slice(0, 10)
}
/** Den neste overgangen minst en uke frem: søndagen og om sommertiden begynner. */
function nesteOvergang(fra: string): { sondag: string; sommer: boolean } {
  for (let aar = Number(fra.slice(0, 4)); ; aar++)
    for (const [maned, sommer] of [[3, true], [10, false]] as const) {
      const sondag = sisteSondag(aar, maned)
      if (sondag > addDays(fra, 7)) return { sondag, sommer }
    }
}
const dagerMellom = (fra: string, til: string) => Math.round((Date.parse(til) - Date.parse(fra)) / 86_400_000)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  for (const m of (await grunnlag(p, 'arkitektB')).medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])

  const r = await syntetiskFagmiljo(p, {
    nokkel: 'test-reelt-r',
    navn: 'Fagmiljø R',
    administrator: 'adminR',
    medlemmer: { adminR: 'Ada', planR: 'Pia', kollegaR: 'Kari', annenR: 'Ola' },
    planleggere: ['planR'],
  })
  R = r.id
  Object.assign(konto, r.konto)
  await settPublisertTil(p, ALT_PUBLISERT, R)
  const g = await grunnlag(p, konto.adminR, R)
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  // Hver test begynner uten valg, registreringer fra i dag i R og planlagte varsler.
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.paaminnelser')
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1 and dato >= $2', [R, iDag])
  })
  await glem('kalender')
  await glem('kalenderendring')
})

describe('formålene i varselinnstillingene', () => {
  it('har påminnelsene og endringsvarselet for dem som har kalenderen, av som standard, og chatten som før', async () => {
    const formal = await p.kall<{ formal: string; pa: boolean }[]>(konto.kollegaR, 'select public.mine_enhetsvarselformal()')
    expect(formal.filter((f) => f.formal.startsWith('kalender'))).toEqual([
      { formal: 'kalender', pa: false },
      { formal: 'kalenderendring', pa: false },
    ])
    expect(formal.some((f) => f.formal === 'chat')).toBe(true)
    // Uten kalenderen i et eget fagmiljø finnes de ikke.
    const uten = await p.kall<{ formal: string }[]>('vanligA', 'select public.mine_enhetsvarselformal()')
    expect(uten.map((f) => f.formal)).not.toContain('kalender')
    expect(await p.feilkode('vanligA', `select public.sett_enhetsvarselvalg('kalender', true)`)).toBe('P0002')
  })
})

describe('valgene (A-NY-11)', () => {
  it('viser bare oppgavetypene i fagmiljøet og lagrer egne valg', async () => {
    const svar = await p.kall<Svar>(konto.kollegaR, 'select public.personal_paaminnelser($1)', [R])
    expect(svar.oppgaver.map((o) => o.status)).toEqual([S_ID.duty1, S_ID.duty2, S_ID.referent])
    expect(svar.oppgaver.map((o) => o.navn)).toEqual(['Vakt 1', 'Vakt 2', 'Referent'])
    expect(svar.paaminnelser).toEqual([])
    expect(svar.medarbeider).toBe(true)
    const lagret = await lagre(konto.kollegaR, [
      { status: S_ID.referent, dager: 0, kl: '08:00' },
      { status: S_ID.duty1, dager: 1, kl: '15:00' },
    ])
    expect(lagret.paaminnelser).toEqual([
      { status: S_ID.duty1, dager: 1, kl: '15:00' },
      { status: S_ID.referent, dager: 0, kl: '08:00' },
    ])
    // Valgene er den enkeltes egne: en kollega ser sine, ikke Karis.
    expect((await p.kall<Svar>(konto.annenR, 'select public.personal_paaminnelser($1)', [R])).paaminnelser).toEqual([])
  })

  it('avviser feil form med de samme meldingene som domenet', async () => {
    const oppgaver = [S_ID.duty1, S_ID.duty2, S_ID.referent]
    const tilfeller: Reminder[][] = [
      [{ statusId: S_ID.vacation, daysBefore: 0, time: '08:00' }],
      [{ statusId: S_ID.duty1, daysBefore: 8, time: '08:00' }],
      [{ statusId: S_ID.duty1, daysBefore: 1.5, time: '08:00' }],
      [{ statusId: S_ID.duty1, daysBefore: -1, time: '08:00' }],
      [{ statusId: S_ID.duty1, daysBefore: 0, time: '24:00' }],
      [{ statusId: S_ID.duty1, daysBefore: 0, time: '8:00' }],
      [
        { statusId: S_ID.duty1, daysBefore: 0, time: '08:00' },
        { statusId: S_ID.duty1, daysBefore: 0, time: '08:00' },
      ],
      [0, 1, 2, 3].map((d) => ({ statusId: S_ID.duty1, daysBefore: d, time: '08:00' })),
      [
        { statusId: 'ukjent', daysBefore: 9, time: 'x' },
        { statusId: 'ukjent', daysBefore: 9, time: 'x' },
      ],
    ]
    for (const t of tilfeller) {
      const feil = reminderErrors(t, oppgaver)
      expect(feil.length, JSON.stringify(t)).toBeGreaterThan(0)
      const f = await p.feil(konto.kollegaR, LAGRE, [R, JSON.stringify(t.map((r) => ({ status: r.statusId, dager: r.daysBefore, kl: r.time }))), await versjon(konto.kollegaR)])
      expect(f?.code).toBe('22023')
      expect(f?.message).toBe(feil.join(' '))
    }
    expect(reminderErrors([{ statusId: S_ID.duty1, daysBefore: 7, time: '23:59' }], oppgaver)).toEqual([])
    for (const feilform of ['{}', '[1]', '[{"status": "vakt1", "dager": 1}]', '[{"status": "vakt1", "dager": 1, "kl": "08:00", "navn": "x"}]'])
      expect(await p.feilkode(konto.kollegaR, LAGRE, [R, feilform, await versjon(konto.kollegaR)]), feilform).toBe('22023')
  })

  it('gir ingen tilgang uten kalenderen i fagmiljøet', async () => {
    // En kollega i et annet fagmiljø, en uten medlemskap og etter avsluttet medlemskap.
    expect(await p.feilkode(konto.kollegaR, HENT, [p.S])).toBe('P0002')
    expect(await p.feilkode('vanligA', HENT, [R])).toMatch(/^(P0002|42501)$/)
    expect(await p.feilkode('vanligA', LAGRE, [R, '[]', null])).toMatch(/^(P0002|42501)$/)
  })

  it('lagrer ikke over valg som er endret siden de ble lest (en annen fane eller enhet)', async () => {
    const start = await versjon(konto.kollegaR)
    const etter = await lagre(konto.kollegaR, [{ status: S_ID.referent, dager: 1, kl: '15:00' }])
    expect(etter.versjon).not.toBe(start)
    // Lista fra før lagringen avvises, og ingenting endres.
    const f = await p.feil(konto.kollegaR, LAGRE, [R, '[]', start])
    expect(f?.code).toBe('PT409')
    expect(f?.message).toBe('Påminnelsene er endret et annet sted. Valgene er hentet på nytt.')
    expect(await p.feilkode(konto.kollegaR, LAGRE, [R, '[]', null])).toBe('PT409')
    expect((await p.kall<Svar>(konto.kollegaR, HENT, [R])).paaminnelser).toEqual([{ status: S_ID.referent, dager: 1, kl: '15:00' }])
    // Versjonen følger innholdet: de samme valgene har den samme versjonen, og en annens valg rører den ikke.
    await lagre(konto.annenR, [{ status: S_ID.referent, dager: 0, kl: '07:00' }])
    expect(await versjon(konto.kollegaR)).toBe(etter.versjon)
    expect((await lagre(konto.kollegaR, [])).versjon).toBe(start)
  })

  it('godtar aldri en lagring med en annen kontos versjon, heller ikke med de samme valgene', async () => {
    // Begge har ingen valg: versjonene er likevel ulike, så en lagring en tidligere økt satte i gang, avvises for den nye kontoen.
    const kari = await versjon(konto.kollegaR)
    const ola = await versjon(konto.annenR)
    expect(kari).not.toBe(ola)
    expect(await p.feilkode(konto.annenR, LAGRE, [R, JSON.stringify([{ status: S_ID.referent, dager: 1, kl: '15:00' }]), kari])).toBe('PT409')
    expect((await p.kall<Svar>(konto.annenR, HENT, [R])).paaminnelser).toEqual([])
    // Det samme for et annet fagmiljø.
    expect(await versjon('vanligB', p.S)).not.toBe(kari)
  })
})

describe('planleggingen (K-VAR-1, K-VAR-2)', () => {
  it('planlegger påminnelsene for egne publiserte oppgaver, til rett tid i fagmiljøets tidssone', async () => {
    const kari = id('Kari Testesen')
    // To ulike arbeidsdager: `arbeidsdag(10)` og `arbeidsdag(12)` er samme mandag når den første er en lørdag (#665).
    const [dag, hjemme] = arbeidsdager(10, 2) as [string, string]
    await lagre(konto.kollegaR, [
      { status: S_ID.referent, dager: 0, kl: '08:00' },
      { status: S_ID.referent, dager: 1, kl: '15:30' },
    ])
    expect(await varsler('kalender')).toEqual([])
    await sett(konto.planR, kari, dag, S_ID.referent)
    const v = await varsler('kalender', konto.kollegaR)
    expect(v.map((x) => x.nokkel)).toEqual([`p:${R}:${konto.kollegaR}:${dag}:1:1530:${S_ID.referent}`, `p:${R}:${konto.kollegaR}:${dag}:0:0800:${S_ID.referent}`])
    // Ett døgn før og samme dag, i Oslo-tid (sommer- eller vintertid etter dagen).
    const utc = (dato: string, kl: string) => new Date(new Date(`${dato}T${kl}:00Z`).getTime() - osloOffset(dato) * 3_600_000).toISOString().replace('.000', '')
    expect(v.map((x) => x.kl)).toEqual([utc(addDays(dag, -1), '15:30'), utc(dag, '08:00')])
    for (const x of v) {
      expect(x.fagmiljo_id).toBe(R)
      expect(x.sti).toBe(`#/kalender/dag/${dag}/${R}`)
      expect(x.tillatt).toBe(false) // valget for formålet står av
      // Låseskjermen: nøytral tekst uten oppgave, dag eller navn (B7, K-VAR-2).
      expect(x.tittel).toBe('Påminnelse fra kalenderen')
      expect(x.tekst).toBe('Du har en vakt eller oppgave i kalenderen. Trykk for å se den.')
      expect(x.data).toEqual({ medarbeider: kari, dato: dag, status: S_ID.referent, dager: x.data.dager, kl: x.data.kl })
    }
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalender', true)`)
    expect((await varsler('kalender', konto.kollegaR)).map((x) => x.tillatt)).toEqual([true, true])
    // Bare for oppgaver: en annen egen status gir ingen påminnelse, og ingen andre får Karis.
    await sett(konto.kollegaR, kari, hjemme, S_ID.homeOffice)
    expect(await varsler('kalender', konto.kollegaR)).toHaveLength(2)
    expect((await varsler('kalender')).every((x) => x.bruker_id === konto.kollegaR)).toBe(true)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalender', false)`)
  })

  it('avlyser og planlegger på nytt ved endring og bytte, og når valgene endres', async () => {
    const kari = id('Kari Testesen')
    const ola = id('Ola Testesen')
    const [dag, annen] = arbeidsdager(11, 2) as [string, string]
    await lagre(konto.kollegaR, [{ status: S_ID.referent, dager: 0, kl: '08:00' }])
    await lagre(konto.annenR, [{ status: S_ID.referent, dager: 2, kl: '12:00' }])
    await sett(konto.planR, kari, dag, S_ID.referent)
    expect((await varsler('kalender', konto.kollegaR)).map((x) => x.data.dato)).toEqual([dag])
    // Referenten går over til Ola: Karis påminnelse avlyses, Ola får sin etter sitt eget valg.
    await p.kall(konto.planR, ENDRE, [
      R,
      JSON.stringify([
        { medarbeider: kari, dato: dag, revisjon: (await kalender(p, konto.adminR, dag, dag, R)).oppforinger.find((o) => o.medarbeider === kari)!.revisjon, status: null },
        { medarbeider: ola, dato: dag, revisjon: null, status: S_ID.referent },
      ]),
    ])
    expect(await varsler('kalender', konto.kollegaR)).toEqual([])
    expect((await varsler('kalender', konto.annenR)).map((x) => [x.data.dato, x.data.dager])).toEqual([[dag, 2]])
    // Flyttet til en annen dag: det gamle avlyses, det nye planlegges.
    await sett(konto.planR, ola, dag, null)
    await sett(konto.planR, ola, annen, S_ID.referent)
    expect((await varsler('kalender', konto.annenR)).map((x) => x.data.dato)).toEqual([annen])
    // Nytt valg: planlagt på nytt; ingen valg: alt avlyst.
    await lagre(konto.annenR, [{ status: S_ID.referent, dager: 0, kl: '07:15' }])
    expect((await varsler('kalender', konto.annenR)).map((x) => x.nokkel)).toEqual([`p:${R}:${konto.annenR}:${annen}:0:0715:${S_ID.referent}`])
    await lagre(konto.annenR, [])
    expect(await varsler('kalender', konto.annenR)).toEqual([])
    // En merknad alene endrer ingenting, og en passert dag får ingen påminnelse.
    await lagre(konto.annenR, [{ status: S_ID.referent, dager: 0, kl: '07:15' }])
    const foer = await varsler('kalender', konto.annenR)
    await sett(konto.planR, ola, annen, S_ID.referent, { merknad: 'Møterom 2' })
    expect(await varsler('kalender', konto.annenR)).toEqual(foer)
    await sett(konto.planR, ola, annen, null)
  })

  it('planlegger på nytt når en annen status blir en oppgave i den samme cellen, og omvendt (ny ID for ny status)', async () => {
    const kari = id('Kari Testesen')
    const dag = arbeidsdag(12)
    await lagre(konto.kollegaR, [{ status: S_ID.referent, dager: 0, kl: '08:00' }])
    await sett(konto.planR, kari, dag, S_ID.homeOffice)
    expect(await varsler('kalender', konto.kollegaR)).toEqual([])
    await sett(konto.planR, kari, dag, S_ID.referent)
    expect((await varsler('kalender', konto.kollegaR)).map((x) => [x.data.dato, x.data.status])).toEqual([[dag, S_ID.referent]])
    await sett(konto.planR, kari, dag, S_ID.homeOffice)
    expect(await varsler('kalender', konto.kollegaR)).toEqual([])
    await sett(konto.planR, kari, dag, null)
  })

  it('følger sommertiden: tidspunktet er klokkeslettet i Oslo på begge sider av overgangen', async () => {
    const kari = id('Kari Testesen')
    const { sondag, sommer } = nesteOvergang(iDag)
    const dag = arbeidsdagFra(addDays(sondag, 1))
    const tilSondag = dagerMellom(sondag, dag)
    expect(tilSondag + 1).toBeLessThanOrEqual(7)
    await lagre(konto.kollegaR, [
      { status: S_ID.referent, dager: tilSondag, kl: '15:00' },
      { status: S_ID.referent, dager: tilSondag + 1, kl: '15:00' },
    ])
    await sett(konto.planR, kari, dag, S_ID.referent)
    const kl = (await varsler('kalender', konto.kollegaR)).map((x) => x.kl)
    // Lørdagen før overgangen og søndagen den skjer (etter kl. 03): +1 og +2 timer om våren, omvendt om høsten.
    const lordag = addDays(sondag, -1)
    expect(kl).toEqual(sommer ? [`${lordag}T14:00:00Z`, `${sondag}T13:00:00Z`] : [`${lordag}T13:00:00Z`, `${sondag}T14:00:00Z`])
    await sett(konto.planR, kari, dag, null)
  })

  it('gir aldri påminnelser om kladden, bare om det som er publisert', async () => {
    const kari = id('Kari Testesen')
    await lagre(konto.kollegaR, [{ status: S_ID.referent, dager: 0, kl: '08:00' }])
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)
    await settPublisertTil(p, iDag, R)
    const dag = arbeidsdag(15)
    await p.kall(konto.planR, 'select public.personal_endre_kladd($1, $2)', [
      R,
      JSON.stringify([{ medarbeider: kari, dato: dag, revisjon: null, erstatter_revisjon: null, status: S_ID.referent }]),
    ])
    expect(await varsler('kalender')).toEqual([])
    expect(await varsler('kalenderendring')).toEqual([])
    // Publisert: påminnelsen og endringsvarselet kommer.
    const kladd = await p.kall<{ kladd: { revisjon: number } }>(konto.planR, 'select public.personal_kladd($1)', [R])
    const udekket = await p.feil(konto.planR, 'select public.personal_publiser_kladd($1, $2, $3)', [R, kladd.kladd.revisjon, 0])
    const n = udekket ? (JSON.parse(udekket.detail ?? '{}') as { udekket: number }).udekket : 0
    if (udekket) await p.kall(konto.planR, 'select public.personal_publiser_kladd($1, $2, $3)', [R, kladd.kladd.revisjon, n])
    expect((await varsler('kalender', konto.kollegaR)).map((x) => x.data.dato)).toEqual([dag])
    expect((await varsler('kalenderendring', konto.kollegaR)).map((x) => x.nokkel)).toEqual([`e:${R}`])
    await settPublisertTil(p, ALT_PUBLISERT, R)
    await sett(konto.planR, kari, dag, null)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })
})

describe('kontrollen rett før utsending (K-VAR-1, K-VAR-3)', () => {
  it('stopper når tildelingen, valget, medlemskapet eller funksjonen er borte', async () => {
    const ola = id('Ola Testesen')
    const dag = arbeidsdag(9)
    await lagre(konto.annenR, [{ status: S_ID.referent, dager: 0, kl: '08:00' }])
    await p.kall(konto.annenR, `select public.sett_enhetsvarselvalg('kalender', true)`)
    await sett(konto.planR, ola, dag, S_ID.referent)
    const [v] = await varsler('kalender', konto.annenR)
    expect(v!.tillatt).toBe(true)
    const kontroll = (bruker: string, data: Record<string, unknown> = v!.data, nokkel = v!.nokkel, fagmiljo = R) =>
      p.somServer(async (tx) => (await tx.query<{ ok: boolean }>('select personal.varselkontroll($1, $2, $3, $4) as ok', [bruker, nokkel, data, fagmiljo])).rows[0]!.ok)
    expect(await kontroll(konto.annenR)).toBe(true)
    // En annen mottaker, en annen oppgave, et annet fagmiljø eller et valg som ikke står.
    expect(await kontroll(konto.kollegaR)).toBe(false)
    expect(await kontroll(konto.annenR, { ...v!.data, status: S_ID.duty1 })).toBe(false)
    expect(await kontroll(konto.annenR, v!.data, v!.nokkel, p.S)).toBe(false)
    expect(await kontroll(konto.annenR, { ...v!.data, kl: '09:00' })).toBe(false)
    expect(await kontroll(konto.annenR, v!.data, 'x:noe')).toBe(false)
    // Valget for formålet slått av.
    await p.kall(konto.annenR, `select public.sett_enhetsvarselvalg('kalender', false)`)
    expect((await varsler('kalender', konto.annenR))[0]!.tillatt).toBe(false)
    await p.kall(konto.annenR, `select public.sett_enhetsvarselvalg('kalender', true)`)
    // Funksjonen slått av i fagmiljøet, og på igjen.
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'av', 'Av i testen')`, [R])
    expect((await varsler('kalender', konto.annenR))[0]!.tillatt).toBe(false)
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'På igjen i testen')`, [R])
    expect((await varsler('kalender', konto.annenR))[0]!.tillatt).toBe(true)
    // Registreringen fjernet: påminnelsen er avlyst, og kontrollen stopper den også om den sto igjen.
    await sett(konto.planR, ola, dag, null)
    expect(await varsler('kalender', konto.annenR)).toEqual([])
    expect(await kontroll(konto.annenR)).toBe(false)
    // Avsluttet medlemskap stopper alt (sist, siden det ikke kan tas tilbake her).
    await sett(konto.planR, ola, dag, S_ID.referent)
    expect((await varsler('kalender', konto.annenR))[0]!.tillatt).toBe(true)
    const [igjen] = await varsler('kalender', konto.annenR)
    await avsluttMedlemskap(p.db, konto.annenR, R)
    // Avlyst når medarbeideren går ut av planen, og stoppet om den sto igjen.
    expect((await varsler('kalender', konto.annenR)).every((x) => !x.tillatt)).toBe(true)
    expect(await kontroll(konto.annenR, igjen!.data, igjen!.nokkel)).toBe(false)
  })
})

describe('varsel ved endring i egen publisert plan (B10)', () => {
  it('går til den som har valgt det, når en annen endrer en egen vakt eller oppgave', async () => {
    const kari = id('Kari Testesen')
    const [dag, neste] = arbeidsdager(16, 2) as [string, string]
    // Av som standard: ingen varsel.
    await sett(konto.planR, kari, dag, S_ID.referent)
    expect(await varsler('kalenderendring')).toEqual([])
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)
    await sett(konto.planR, kari, dag, null)
    const [v, ...flere] = await varsler('kalenderendring')
    expect(flere).toEqual([])
    expect(v).toMatchObject({
      bruker_id: konto.kollegaR,
      nokkel: `e:${R}`,
      fagmiljo_id: R,
      tittel: 'Planen din er endret',
      tekst: 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.',
      sti: `#/kalender/mine/${R}`,
      data: { medarbeider: kari },
      tillatt: true,
    })
    // Venter to minutter etter endringen, så en serie endringer gir ett varsel.
    const kl = await p.somServer(async (tx) => (await tx.query<{ s: number }>(`select extract(epoch from kl - now())::integer as s from intern.enhetsvarsler where formal = 'kalenderendring'`)).rows[0]!.s)
    expect(kl).toBe(120)
    await sett(konto.planR, kari, dag, S_ID.referent)
    await sett(konto.planR, kari, neste, S_ID.referent)
    expect(await varsler('kalenderendring')).toHaveLength(1)
    await sett(konto.planR, kari, neste, null)
    await sett(konto.planR, kari, dag, null)
  })

  it('går ikke for egne endringer, andre statuser, merknader eller fritak', async () => {
    const kari = id('Kari Testesen')
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)
    // Fire ulike dager, så ingen av endringene skriver over en annen, og Pias Referent ikke faller på Karis dag (Referent er unik per dag, #665).
    const [dag, hjemme, borteDag, piasDag] = arbeidsdager(18, 4) as [string, string, string, string]
    await sett(konto.planR, kari, dag, S_ID.referent)
    await glem('kalenderendring')
    // Egen endring av en status uten oppgave.
    await sett(konto.kollegaR, kari, hjemme, S_ID.homeOffice)
    // En vaktplanansvarlig setter en status uten oppgave.
    await sett(konto.planR, kari, borteDag, S_ID.away)
    // Merknad på oppgaven, og fritak på Borte.
    await sett(konto.planR, kari, dag, S_ID.referent, { merknad: 'Ta med protokollen' })
    const borte = (await kalender(p, konto.adminR, borteDag, borteDag, R)).oppforinger.find((o) => o.medarbeider === kari)!
    await p.kall(konto.adminR, 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [R, kari, borteDag, borte.revisjon, borte.fritak_revisjon])
    expect(await varsler('kalenderendring')).toEqual([])
    // En annen uten valget får ingenting.
    await sett(konto.planR, id('Pia Testesen'), piasDag, S_ID.referent)
    expect(await varsler('kalenderendring')).toEqual([])
    for (const [m, d] of [[kari, dag], [kari, hjemme], [kari, borteDag], [id('Pia Testesen'), piasDag]] as const) await sett(konto.planR, m, d, null)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })
})

describe('endringsvarselet sier hva som er endret, der det er ført inn etter avklaringen (#691, B7)', () => {
  const UKEDAG = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag']
  const MANED = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember']
  /** Fasit skrevet uavhengig av SQL-en: «tirsdag 29. desember». */
  const datofrase = (d: string) => `${UKEDAG[weekdayIndex(d)]} ${Number(d.slice(8))}. ${MANED[Number(d.slice(5, 7)) - 1]}`
  const endring = async () => {
    const v = await varsler('kalenderendring', konto.kollegaR)
    expect(v.length).toBeLessThanOrEqual(1)
    return v[0]
  }
  const kontroll = (v: Varsel, data: Record<string, unknown> = v.data) =>
    p.somServer(async (tx) => (await tx.query<{ ok: boolean }>('select personal.varselkontroll($1, $2, $3, $4) as ok', [v.bruker_id, v.nokkel, data, R])).rows[0]!.ok)

  beforeAll(async () => {
    await p.somServer((tx) => tx.query(`insert into personal.varselinnhold (fagmiljo_id, oppgave_og_dag, grunnlag) values ($1, true, 'Syntetisk avklaring i testen')`, [R]))
  })
  afterAll(async () => {
    await p.somServer((tx) => tx.query('delete from personal.varselinnhold where fagmiljo_id = $1', [R]))
  })

  it('én ny, fjernet eller endret oppgave: hvilken og hvilken dag, og trykk åpner dagen', async () => {
    const kari = id('Kari Testesen')
    const dag = arbeidsdag(16)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)

    await sett(konto.planR, kari, dag, S_ID.referent)
    expect(await endring()).toMatchObject({
      tittel: 'Planen din er endret',
      tekst: `Du har fått Referent ${datofrase(dag)}.`,
      sti: `#/kalender/dag/${dag}/${R}`,
      tillatt: true,
    })

    // Etter at varselet er sendt, er det som står nå, grunnlaget for det neste.
    await glem('kalenderendring')
    // Byttet til en status uten oppgave: oppgaven er tatt bort, den nye statusen nevnes ikke.
    await sett(konto.planR, kari, dag, S_ID.homeOffice)
    expect(await endring()).toMatchObject({ tekst: `Referent ${datofrase(dag)} er tatt bort fra deg.`, sti: `#/kalender/dag/${dag}/${R}` })

    // Ny tid på den samme oppgaven.
    await sett(konto.planR, kari, dag, S_ID.referent)
    await glem('kalenderendring')
    await sett(konto.planR, kari, dag, S_ID.referent, { tid: { start: 600, end: 660 } })
    expect((await endring())!.tekst).toBe(`Referent ${datofrase(dag)} er endret.`)

    // En merknad alene gir fortsatt ikke noe varsel.
    await glem('kalenderendring')
    await sett(konto.planR, kari, dag, S_ID.referent, { tid: { start: 600, end: 660 }, merknad: 'Møterom 2' })
    expect(await endring()).toBeUndefined()

    await sett(konto.planR, kari, dag, null)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })

  it('slår sammen en serie endringer, og stopper varselet når summen er ingen endring', async () => {
    const kari = id('Kari Testesen')
    const [dag, neste] = arbeidsdager(18, 2) as [string, string]
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)

    await sett(konto.planR, kari, dag, S_ID.referent)
    await sett(konto.planR, kari, neste, S_ID.referent)
    const flere = (await endring())!
    expect(flere).toMatchObject({ tekst: '2 av vaktene eller oppgavene dine er endret.', sti: `#/kalender/mine/${R}`, tillatt: true })
    expect(await kontroll(flere)).toBe(true)
    // Et varsel som ikke stemmer med det som er endret, sendes ikke.
    expect(await kontroll(flere, { ...flere.data, sjekk: 'feil' })).toBe(false)
    // Kontrollen regner fra dagen varselet ble planlagt (`fra`), ikke fra «i dag» når det sendes: går midnatt
    // imellom, faller ikke gårsdagen ut av kontrollsummen. Regnet fra en senere dag stemmer den ikke.
    expect(flere.data.fra).toBe(iDag)
    expect(await kontroll(flere, { ...flere.data, fra: addDays(neste, 1) })).toBe(false)

    // Den ene tatt tilbake: bare den andre står igjen.
    await sett(konto.planR, kari, neste, null)
    expect(await endring()).toMatchObject({ tekst: `Du har fått Referent ${datofrase(dag)}.`, sti: `#/kalender/dag/${dag}/${R}` })

    // Begge tatt tilbake: ingenting å si. Varselet som venter, stoppes rett før utsending.
    await sett(konto.planR, kari, dag, null)
    const igjen = (await endring())!
    expect(igjen.tillatt).toBe(false)
    expect(await kontroll(igjen)).toBe(false)

    // Uten avklaringen er teksten nøytral igjen.
    await glem('kalenderendring')
    await p.somServer((tx) => tx.query('delete from personal.varselinnhold where fagmiljo_id = $1', [R]))
    await sett(konto.planR, kari, dag, S_ID.referent)
    expect(await endring()).toMatchObject({ tekst: 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.', sti: `#/kalender/mine/${R}`, data: { medarbeider: kari } })
    await p.somServer((tx) => tx.query(`insert into personal.varselinnhold (fagmiljo_id, oppgave_og_dag, grunnlag) values ($1, true, 'Syntetisk avklaring i testen')`, [R]))

    await sett(konto.planR, kari, dag, null)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })

  it('blir nøytralt når en lang plan endres på én gang, så varselet holder seg innenfor grensen for data', async () => {
    const kari = id('Kari Testesen')
    const dager = arbeidsdager(30, 130)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)
    await p.kall(konto.planR, ENDRE, [R, JSON.stringify(dager.map((dato) => ({ medarbeider: kari, dato, revisjon: null, status: S_ID.referent })))])
    const stor = (await endring())!
    expect(stor).toMatchObject({ tekst: 'Vaktene eller oppgavene dine i kalenderen er endret. Trykk for å se dem.', sti: `#/kalender/mine/${R}`, tillatt: true })
    expect(stor.data).toEqual({ medarbeider: kari, stor: true })
    // Til det er sendt, er det nøytralt også ved neste endring.
    await sett(konto.planR, kari, dager[0]!, null)
    expect((await endring())!.data).toEqual({ medarbeider: kari, stor: true })
    await glem('kalenderendring')
    await sett(konto.planR, kari, dager[1]!, null)
    expect((await endring())!.tekst).toBe(`Referent ${datofrase(dager[1]!)} er tatt bort fra deg.`)
    await p.somServer((tx) => tx.query('delete from personal.oppforinger where fagmiljo_id = $1 and dato >= $2', [R, iDag]))
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })

  it('viser aldri fravær, fritak, merknader eller andres opplysninger', async () => {
    const kari = id('Kari Testesen')
    const [dag, borteDag, piasDag] = arbeidsdager(20, 3) as [string, string, string]
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', true)`)
    await sett(konto.planR, kari, dag, S_ID.referent, { merknad: 'Ta med protokollen' })
    await sett(konto.planR, kari, borteDag, S_ID.away)
    await sett(konto.planR, id('Pia Testesen'), piasDag, S_ID.referent)
    const v = (await endring())!
    expect(v.tekst).toBe(`Du har fått Referent ${datofrase(dag)}.`)
    const alt = JSON.stringify(v)
    for (const ord of ['protokollen', S_ID.away, 'Pia', piasDag, borteDag]) expect(alt).not.toContain(ord)
    for (const [m, d] of [[kari, dag], [kari, borteDag], [id('Pia Testesen'), piasDag]] as const) await sett(konto.planR, m, d, null)
    await p.kall(konto.kollegaR, `select public.sett_enhetsvarselvalg('kalenderendring', false)`)
  })
})

describe('«Vis som» i testmiljøet og innholdet på låseskjermen', () => {
  it('følger den syntetiske medarbeideren brukeren prøver kalenderen som', async () => {
    const alma = id('Alma Berg')
    const dag = arbeidsdag(8)
    await lagre('vanligB', [{ status: S_ID.duty1, dager: 1, kl: '15:00' }], p.S)
    const celle = (await kalender(p, 'arkitektB', dag, dag, p.S)).oppforinger.find((o) => o.medarbeider === alma)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: alma, dato: dag, revisjon: celle?.revisjon ?? null, status: S_ID.duty1 }])])
    expect((await varsler('kalender', p.id('vanligB'))).map((x) => [x.fagmiljo_id, x.data.dato, x.data.status])).toEqual([[p.S, dag, S_ID.duty1]])
    // Som en annen syntetisk medarbeider: Almas påminnelse avlyses.
    const annen = [...ider.entries()].find(([navn, mid]) => navn !== 'Alma Berg' && mid !== alma && navn !== 'Kari Testesen')!
    await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, annen[1]])
    expect((await varsler('kalender', p.id('vanligB'))).filter((x) => x.data.medarbeider === alma)).toEqual([])
    await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, alma])
    expect((await varsler('kalender', p.id('vanligB'))).map((x) => x.data.dato)).toEqual([dag])
  })

  it('viser egen oppgave og dag bare der det er ført inn etter avklaringen i §3.4 (B7)', async () => {
    const kari = id('Kari Testesen')
    const dag = arbeidsdag(22)
    await lagre(konto.kollegaR, [
      { status: S_ID.referent, dager: 0, kl: '08:00' },
      { status: S_ID.referent, dager: 1, kl: '15:00' },
      { status: S_ID.referent, dager: 3, kl: '15:00' },
    ])
    await sett(konto.planR, kari, dag, S_ID.referent)
    await p.somServer((tx) => tx.query(`insert into personal.varselinnhold (fagmiljo_id, oppgave_og_dag, grunnlag) values ($1, true, 'Syntetisk avklaring i testen')`, [R]))
    const ukedag = ['mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag', 'søndag'][weekdayIndex(dag)]
    const maned = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'][Number(dag.slice(5, 7)) - 1]
    // Ordlyden Peder godkjente 21.12.2026 (#691): datoen i teksten når tittelen sier «i dag» eller «i morgen».
    const dato = `${ukedag} ${Number(dag.slice(8))}. ${maned}`
    const Dato = dato[0]!.toUpperCase() + dato.slice(1)
    expect((await varsler('kalender', konto.kollegaR)).map((x) => [x.tittel, x.tekst])).toEqual([
      [`Referent ${dato}`, 'Trykk for å se dagen.'],
      ['Referent i morgen', `${Dato}. Trykk for å se dagen.`],
      ['Referent i dag', `${Dato}. Trykk for å se dagen.`],
    ])
    await p.somServer((tx) => tx.query('delete from personal.varselinnhold where fagmiljo_id = $1', [R]))
    expect(new Set((await varsler('kalender', konto.kollegaR)).map((x) => x.tittel))).toEqual(new Set(['Påminnelse fra kalenderen']))
    await sett(konto.planR, kari, dag, null)
  })

  it('planlegger på nytt når oppsettet endres: en status som ikke lenger er en oppgave, gir ingen påminnelse', async () => {
    const kari = id('Kari Testesen')
    const dag = arbeidsdag(23)
    await lagre(konto.kollegaR, [{ status: S_ID.referent, dager: 0, kl: '08:00' }])
    await sett(konto.planR, kari, dag, S_ID.referent)
    expect(await varsler('kalender', konto.kollegaR)).toHaveLength(1)
    const g = await grunnlag(p, konto.adminR, R)
    const versjon = g.regelsett.at(-1)!.version
    const regler = { ...PILOT, statuses: PILOT.statuses.map((s) => (s.id === S_ID.referent ? { ...s, highlighted: false } : s)) }
    await p.kall(konto.adminR, 'select public.personal_lagre_oppsett($1, $2, $3)', [
      R,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler }),
      versjon,
    ])
    expect(await varsler('kalender', konto.kollegaR)).toEqual([])
    expect((await p.kall<Svar>(konto.kollegaR, 'select public.personal_paaminnelser($1)', [R])).oppgaver.map((o) => o.status)).toEqual([S_ID.duty1, S_ID.duty2])
    await p.kall(konto.adminR, 'select public.personal_lagre_oppsett($1, $2, $3)', [
      R,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: PILOT }),
      versjon + 1,
    ])
    expect(await varsler('kalender', konto.kollegaR)).toHaveLength(1)
    await sett(konto.planR, kari, dag, null)
  })
})

/** Oslos avstand til UTC på datoen, i timer (sommertid fra siste søndag i mars til siste søndag i oktober). */
function osloOffset(dato: string): number {
  const aar = Number(dato.slice(0, 4))
  return dato >= sisteSondag(aar, 3) && dato < sisteSondag(aar, 10) ? 2 : 1
}
