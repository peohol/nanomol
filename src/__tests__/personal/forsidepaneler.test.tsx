// @vitest-environment jsdom
/**
 * Personalpanelene på forsiden og fanen «Min plan» (P5, #638, #1007) mot den
 * ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - «Dagen i dag» viser bare den publiserte planen, også for
 *   vaktplanansvarlige: kladden hentes aldri. En tom plass står som «Udekket»
 *   bare for vaktplanansvarlige, fra i dag innen den publiserte planen; ellers
 *   står den ikke, heller ikke som «Ikke publisert» (A-NY-09, K-UI-4, P7c).
 * - Datopilene, «I dag» og «Gå til kalenderen» til dagen i dagsvisningen.
 * - Feiler en ny henting i bakgrunnen, står det som var hentet, med en
 *   rolig beskjed om at det kan være utdatert og «Prøv igjen» (#898); uten
 *   kalenderen (`P0002`) vises ingenting (K-SKJ-2).
 * - «Ukens aktiviteter» og «Min plan» viser bare egne publiserte vakter og
 *   statuser, aldri kladden eller andres, med lenke til dagen: på forsiden
 *   uka, med «Neste vakt» og blaing, og i fanen alt fra i dag uke for uke, med
 *   «Bare vakter» (A-NY-10). Sammenstillingen har egne tester
 *   (`agenda.test.ts`).
 * - En dag åpnet fra en lenke vises i dagsvisningen uten å endre visningen
 *   brukeren har lagret.
 * - Planen holder seg fersk (dørklokken, ny tilkobling, ny dag), grunnlaget
 *   og vaktene hører til samme publisering, og et svar for en annen
 *   innlogging vises aldri (kontrollen av PR #641).
 *
 * Bare syntetiske medarbeidere i Sandkasse.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { addDays, isoWeek, startOfWeek } from '@delt/personal/dates'
import { arbeidsdagFra, arbeidsdager } from './arbeidsdager'
import { synligEtterEnStund } from './fanebytte'
import type { CalendarEntry, RuleSet } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import type { Person } from '../hjelp/persongalleri'
import { nullstillMellomlageret } from '../hjelp/mellomlager'
import { byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, settPublisertTil, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  kall: [] as string[],
  /** Funksjoner som feiler én gang, som et brudd i nettverket. */
  feilEnGang: new Set<string>(),
  /** Funksjoner som svarer at kalenderen ikke finnes, med koden i `avslag`. */
  finnesIkke: new Set<string>(),
  avslag: 'P0002',
  /** Noe som skjer i databasen rett før neste kall til funksjonen (én gang). */
  foer: new Map<string, () => Promise<void>>(),
  /** Neste kall til funksjonen venter til løftet er innfridd (én gang). */
  vent: new Map<string, Promise<void>>(),
  /** Alle kall til databasen venter til løftet er innfridd (en henting som tar tid). */
  sperre: null as null | Promise<void>,
  /** Kalles før hvert kall til en funksjon i databasen (for endringer mellom to bestemte kall). */
  underveis: null as null | ((funksjon: string) => Promise<void>),
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../gruppechat/dorklokke').Dorklokkevalg>(),
  /** Visningsvalget på kontoen, og det som er lagret av det. */
  innstilling: null as unknown,
  lagret: [] as unknown[],
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    // Dørklokkens rader, lest som den innloggede (radsikkerheten gjelder).
    from: (tabell: string) => {
      const filter: Record<string, unknown> = {}
      const kjor = async () => {
        t.kall.push(`les:${tabell}`)
        if (tabell !== 'personal_klokker') throw new Error(`Ukjent tabell i testen: ${tabell}`)
        const data = await t.p!.kall(
          t.bruker,
          `select coalesce(jsonb_agg(jsonb_build_object('maned', k.maned, 'siste_endring', k.siste_endring)), '[]'::jsonb)
           from public.personal_klokker k where k.fagmiljo_id = $1 and k.slag = $2`,
          [filter.fagmiljo_id, filter.slag],
        )
        return { data, error: null }
      }
      const sporring = {
        select: () => sporring,
        eq: (kolonne: string, verdi: unknown) => {
          filter[kolonne] = verdi
          return sporring
        },
        then: (ok: (v: unknown) => unknown, feil: (e: unknown) => unknown) => kjor().then(ok, feil),
      }
      return sporring
    },
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      if (t.sperre) await t.sperre
      await t.underveis?.(funksjon)
      const vent = t.vent.get(funksjon)
      if (vent) {
        t.vent.delete(funksjon)
        await vent
      }
      const foer = t.foer.get(funksjon)
      if (foer) {
        t.foer.delete(funksjon)
        await foer()
      }
      t.kall.push(funksjon)
      if (t.feilEnGang.delete(funksjon)) return { data: null, error: { code: '08006', message: 'Nettverksfeil i testen.' } }
      if (t.finnesIkke.has(funksjon)) return { data: null, error: { code: t.avslag, message: 'Finnes ikke.' } }
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
  }),
}))
vi.mock('../../auth/innstillinger', () => ({
  hentInnstilling: async () => t.innstilling,
  lagreSisteValg: () => async (v: unknown) => {
    t.lagret.push(v)
  },
}))
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../gruppechat/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))
// Den innloggede er den testen kaller databasen som.
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: t.bruker }) }))

const { Dagenidag } = await import('../../personal/forside/Dagenidag')
const { Ukensaktiviteter } = await import('../../personal/agenda/Ukensaktiviteter')
const { Minplanside, minplanrom, MIN_PLAN_DAGER } = await import('../../personal/agenda/Minplan')
const { agendaposter, ukespenn, uketittel } = await import('../../personal/agenda/agenda')
const { hentLesbarplan, lesbarplan } = await import('../../personal/forside/plan')
const { SANNTID_NEDE, UTDATERT } = await import('../../personal/kalender/deler')
const { DATOSJEKK_MS } = await import('../../personal/kalender/klokke')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { iKall, lesKalendergrunnlag, manederI } = await import('../../personal/kalender/data')
const { Kalenderdata, useKalender } = await import('../../personal/kalender/Kalenderdata')
const { Kladdlaget } = await import('../../personal/kalender/Kladdlag')
const { Kalender } = await import('../../personal/kalender/Kalender')
const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')
const { dato } = await import('../../personal/kalender/visning')
const { REGISTRERTE_MODULER } = await import('../../forside/registrerte')
const { STANDARDKOLONNER } = await import('../../forside/standard')

let p: Personaldatabase
let iDag: string
let fagmiljo: Fagmiljoreferanse
/** Hverdager uten helligdag, fra i morgen. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const V1 = S_ID.duty1
const V2 = S_ID.duty2

/** Den første hverdagen uten helligdag fra og med `fra`. */
const arbeidsdag = (fra: string) => arbeidsdagFra(fra)

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
  p = await byggPersonaldatabase()
  t.p = p
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  // vanligB er kollega og ser kalenderen som Alma Berg (K-SKJ-7).
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  dag.push(...arbeidsdager(iDag, 1, 8))
  fagmiljo = { id: p.S, nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'laboratorium' }
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  await nullstillMellomlageret()
  t.kall = []
  t.feilEnGang.clear()
  t.finnesIkke.clear()
  t.avslag = 'P0002'
  t.foer.clear()
  t.vent.clear()
  t.underveis = null
  t.sperre = null
  t.innstilling = null
  t.lagret = []
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

afterEach(() => cleanup())

/** Setter operative statuser som vaktplanansvarlig (publisert omfang må dekke vaktene). */
const operativt = (...celler: [navn: string, dato: string, status: string][]) =>
  p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
    p.S,
    JSON.stringify(celler.map(([navn, d, status]) => ({ medarbeider: id(navn), dato: d, revisjon: null, status }))),
  ])
/** Legger vakter i kladden som vaktplanansvarlig. */
const iKladden = (...celler: [navn: string, dato: string, status: string][]) =>
  p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
    p.S,
    JSON.stringify(celler.map(([navn, d, status]) => ({ medarbeider: id(navn), dato: d, revisjon: null, erstatter_revisjon: null, status }))),
  ])

/** Viser en komponent som den innloggede, og venter til den er hentet. */
async function vis(bruker: Person, innhold: React.ReactNode, ferdig: () => unknown) {
  cleanup()
  t.bruker = bruker
  const r = render(<>{innhold}</>)
  await waitFor(() => expect(ferdig()).toBeTruthy(), { timeout: 10_000 })
  return r
}
const dagen = (bruker: Person) => vis(bruker, <Dagenidag fagmiljo={fagmiljo} tittel="Dagen i dag" ikon="kalender" />, () => document.querySelector('.dagen__innhold, .dagen__tom'))
/** Blar fram til dagen med pilen, og venter til den vises. */
async function tilDag(d: string) {
  const u = userEvent.setup()
  while (document.querySelector('.dagen__dato')?.textContent !== dato.lang(d)) await u.click(screen.getByRole('button', { name: 'Neste dag' }))
  await waitFor(() => expect(document.querySelector('.dagen__innhold, .dagen__tom')).not.toBeNull())
}
/** Dørklokken ringer for raden (en måned, eller grunnlaget uten `maned`). */
const ring = (rad: Record<string, unknown> = {}) =>
  act(() => {
    for (const k of t.klokker) k.vedRinging(null, rad)
  })
const kanalen = (status: 'tilkoblet' | 'frakoblet') =>
  act(() => {
    for (const k of t.klokker) k.vedStatus(status)
  })
/** Siden blir synlig igjen etter en stund, så planen hentes på nytt (#1112). */
const synlig = () => act(() => synligEtterEnStund())
/** Kallene til funksjonen siden `fra` (en lengde av `t.kall`). */
const kallTil = (funksjon: string, fra: number) => t.kall.slice(fra).filter((k) => k === funksjon).length
/** Det synlige, korte navnet i et navnefelt (#791); hele navnet står bare for skjermlesere. */
const synligNavn = (el: Element | null | undefined) => el?.querySelector(':scope > [aria-hidden="true"]')?.textContent
const plass = (navn: string) => [...document.querySelectorAll<HTMLElement>('.dagen__plass')].filter((el) => el.querySelector('.dagen__plasstype')?.textContent === navn)

describe('Dagen i dag på forsiden', () => {
  it('er registrert med egen overskrift, for dem som har personalfunksjonen, øverst til venstre i standarden, og Ukens aktiviteter øverst til høyre (#1014)', () => {
    expect(REGISTRERTE_MODULER.personal_dagen).toMatchObject({ funksjon: 'personal', egenOverskrift: true })
    expect(REGISTRERTE_MODULER.personal_ukens_aktiviteter).toMatchObject({ funksjon: 'personal', erstatter: ['personal_mine_vakter', 'personal_aktiviteter'] })
    expect(STANDARDKOLONNER.venstre[0]).toBe('personal_dagen')
    expect(STANDARDKOLONNER.hoyre[0]).toBe('personal_ukens_aktiviteter')
  })

  it('viser bare den publiserte planen, også for vaktplanansvarlig: kladden hentes aldri, og en upublisert plass står ikke (P7c)', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    // Dagen etter er ikke publisert: vakten i kladden er bare et forslag.
    await iKladden(['Maja Holte', dag[1]!, V1])
    await dagen('adminB')
    expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(iDag))
    await tilDag(dag[0]!)
    // Vakt 1 har Alma; Vakt 2 er publisert og ikke dekket.
    expect(plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))).toEqual(['Alma'])
    expect(plass('Vakt 2').length).toBeGreaterThan(0)
    expect(plass('Vakt 2').every((el) => el.hasAttribute('data-udekket'))).toBe(true)
    expect(screen.getAllByText('Udekket').length).toBeGreaterThan(0)
    // Alma står én gang: i plassen, ikke også blant medarbeiderne.
    expect([...document.querySelectorAll('.dagen__personnavn')].map(synligNavn)).not.toContain('Alma')
    // Bare fornavnet synlig, hele navnet for skjermlesere, også blant medarbeiderne (#791).
    expect(plass('Vakt 1')[0]!.querySelector('.dagen__navn .kun-skjermleser')?.textContent).toBe('Alma Berg')
    const maja = [...document.querySelectorAll('.dagen__personnavn')].find((el) => el.textContent?.includes('Maja Holte'))
    expect([synligNavn(maja), maja?.querySelector('.kun-skjermleser')?.textContent]).toEqual(['Maja', 'Maja Holte'])

    // Etter den publiserte planen: ingen tomme plasser, verken «Udekket» eller «Ikke publisert», og ingenting fra kladden.
    await tilDag(dag[1]!)
    expect(plass('Vakt 1')).toEqual([])
    expect(plass('Vakt 2')).toEqual([])
    expect(screen.queryByText('Udekket')).toBeNull()
    expect(screen.queryByText('Ikke publisert')).toBeNull()
    // Maja står bare som til stede: vakten fra kladden vises ikke.
    expect([...document.querySelectorAll('.dagen__status')].some((el) => el.closest('li')?.textContent?.includes('Maja Holte') && el.textContent?.includes('Vakt 1'))).toBe(false)
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('kollegaen ser publiserte vakter med navn, men ingen tomme plasser (P7c)', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))).toEqual(['Alma'])
    expect(plass('Vakt 2')).toEqual([])
    expect(document.querySelector('[data-udekket]')).toBeNull()
    expect(screen.queryByText('Udekket')).toBeNull()
    await tilDag(dag[1]!)
    expect(document.querySelector('.dagen__plass')).toBeNull()
    expect(screen.queryByText('Ikke publisert')).toBeNull()
  })

  it('sier når et fravær slutter, men ikke på periodens siste dag (#1021)', async () => {
    // To hverdager etter hverandre (ingen helg imellom).
    const i = dag.findIndex((d, n) => dag[n + 1] === addDays(d, 1))
    const [forste, siste] = [dag[i]!, dag[i + 1]!]
    await operativt(['Maja Holte', forste, S_ID.away], ['Maja Holte', siste, S_ID.away])
    await dagen('vanligB')
    const majasSlutt = () => [...document.querySelectorAll('.dagen__personer li')].find((li) => li.textContent?.includes('Maja Holte'))?.querySelector('.dagen__slutt')?.textContent
    await tilDag(forste)
    await waitFor(() => expect(majasSlutt()).toMatch(/^t\.o\.m\. /))
    await tilDag(siste)
    expect([...document.querySelectorAll('.dagen__personer li')].find((li) => li.textContent?.includes('Maja Holte'))?.textContent).toMatch(/Borte/)
    expect(majasSlutt()).toBeUndefined()
  })

  it('A-REV-11: den som ikke har begynt, ser «Du begynner …» øverst med lenke til dagen; kollegene og den som har begynt, ser den ikke (#1158)', async () => {
    const sett = async (oppstart: string | null) => {
      const alma = (await grunnlag(p, 'adminB')).medarbeidere.find((m) => m.id === id('Alma Berg')) as unknown as { revisjon: number }
      await p.kall('adminB', 'select public.personal_sett_oppstart($1, $2, $3, $4)', [p.S, id('Alma Berg'), oppstart, alma.revisjon])
    }
    const linje = () => document.querySelector('.oppstartslinje')
    const forste = addDays(iDag, 10)
    await sett(forste)
    try {
      // vanligB ser kalenderen som Alma Berg, som nå er lagt til, men ikke har begynt.
      await dagen('vanligB')
      expect(linje()?.querySelector('.oppstartslinje__tekst')?.textContent).toBe(`Du begynner ${dato.iSetning(forste)}.`)
      expect(linje()?.querySelector('a')?.getAttribute('href')).toBe(`#/personal/kalender/dag/${forste}`)
      expect(linje()?.querySelector('a')?.textContent).toBe('Vis dagen')
      await dagen('adminB')
      expect(linje()).toBeNull()
    } finally {
      await sett(null)
    }
    await nullstillMellomlageret()
    await dagen('vanligB')
    expect(linje()).toBeNull()
  })

  it('blar med like piler, går tilbake med «I dag» og lenker til dagen i kalenderen', async () => {
    await dagen('vanligB')
    const u = userEvent.setup()
    const lenke = () => screen.getByRole('link', { name: 'Gå til kalenderen' }).getAttribute('href')
    expect(lenke()).toBe(`#/personal/kalender/dag/${iDag}`)
    expect(screen.queryByRole('button', { name: 'I dag' })).toBeNull()
    // Over månedsskiftet hentes en ny måned; pilene står imens, så fokus blir der det var.
    for (let i = 0; i < 35; i++) await u.click(screen.getByRole('button', { name: 'Neste dag' }))
    const fram = addDays(iDag, 35)
    await waitFor(() => expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(fram)))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neste dag' }))
    expect(lenke()).toBe(`#/personal/kalender/dag/${fram}`)
    await u.click(screen.getByRole('button', { name: 'Forrige dag' }))
    expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(addDays(fram, -1)))
    await u.click(screen.getByRole('button', { name: 'I dag' }))
    await waitFor(() => expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(iDag)))
    expect(screen.queryByRole('button', { name: 'I dag' })).toBeNull()
  })

  it('viser merknaden som tittel på statusen, uten forklaring, og medarbeiderkortene er ingen knapper eller lenker (#1051)', async () => {
    await settPublisertTil(p, dag[0]!)
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: S_ID.vacation, merknad: 'Syntetisk merknad' }]),
    ])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    const maja = [...document.querySelectorAll<HTMLElement>('.dagen__personer li')].find((li) => li.textContent?.includes('Maja Holte'))!
    expect([...maja.querySelectorAll('.dagen__annen')].map((x) => x.textContent)).toEqual(['Syntetisk merknad'])
    expect(document.querySelectorAll('.dagen [data-hint], .dagen [tabindex]')).toHaveLength(0)
    expect(document.querySelectorAll('.dagen__innhold a, .dagen__innhold button')).toHaveLength(0)
  })

  it('viser de andre statusene samme dag etter hovedstatusen, med merknaden som tittel (#1028, #1051)', async () => {
    // Kombinasjonene slås på i Sandkasse bare i denne prøven; versjonen tas bort etterpå (oppsett er ellers uforanderlig).
    await nyOppsettversjon(p, (r) => withCombinations(r as unknown as RuleSet) as unknown as Record<string, unknown>)
    try {
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
        p.S,
        JSON.stringify([
          { medarbeider: id('Maja Holte'), dato: iDag, oppforing: null, revisjon: null, status: S_ID.homeOffice },
          { medarbeider: id('Maja Holte'), dato: iDag, oppforing: null, revisjon: null, status: S_ID.research, merknad: 'Syntetisk prosjekt' },
        ]),
      ])
      await dagen('vanligB')
      const maja = [...document.querySelectorAll<HTMLElement>('.dagen__personer li')].filter((li) => li.textContent?.includes('Maja Holte'))
      expect(maja).toHaveLength(1)
      expect(maja[0]!.querySelector('.dagen__status')?.textContent).toMatch(/^Hjemmekontor/)
      expect([...maja[0]!.querySelectorAll('.dagen__annen')].map((x) => x.textContent)).toEqual(['Hjemmekontor', 'Syntetisk prosjekt'])
      expect(maja[0]!.querySelector('[data-hint]')).toBeNull()
    } finally {
      await p.somServer(async (tx) => {
        await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
        await tx.query(`set local session_replication_role = replica`)
        await tx.query('delete from personal.oppsett where fagmiljo_id = $1 and versjon = (select max(versjon) from personal.oppsett where fagmiljo_id = $1)', [p.S])
      })
    }
  })

  it('lar det som var hentet stå med en rolig beskjed når en ny henting feiler, og viser ingenting uten kalenderen', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 1')).toHaveLength(1)
    t.feilEnGang.add('personal_kalender')
    synlig()
    await waitFor(() => expect(screen.getByText(UTDATERT)).toBeTruthy())
    expect(plass('Vakt 1')).toHaveLength(1)
    expect(screen.queryByText('Kunne ikke hente dette nå.')).toBeNull()
    const kall = t.kall.length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(screen.queryByText(UTDATERT)).toBeNull())
    expect(kallTil('personal_kalender', kall)).toBeGreaterThan(0)
    expect(plass('Vakt 1')).toHaveLength(1)

    t.finnesIkke.add('personal_grunnlag')
    synlig()
    await waitFor(() => expect(document.querySelector('.dagen')).toBeNull())
    expect(document.body.textContent).toBe('')
  })
})

/** Overskriftene i agendaen slik de står på skjermen (uten det som bare er for skjermlesere). */
const overskrifter = (rot: ParentNode = document) =>
  [...rot.querySelectorAll('.agenda__overskrift')].map((el) => {
    const kopi = el.cloneNode(true) as Element
    for (const s of kopi.querySelectorAll('.kun-skjermleser')) s.remove()
    return kopi.textContent
  })
/** Dagene i agendaen, som lenkene til dagen i kalenderen. */
const agendadager = (rot: ParentNode = document) => [...rot.querySelectorAll('.agenda__datolenke')].map((a) => a.getAttribute('href'))
const ukepanel = (bruker: Person) =>
  vis(bruker, <Ukensaktiviteter fagmiljo={fagmiljo} tittel="Ukens aktiviteter" ikon="aktiviteter" />, () => document.querySelector('.ukeagenda__innhold'))
/** Blar fram til uka med dagen, og venter til den er hentet. */
async function tilUken(d: string) {
  const u = userEvent.setup()
  const tittel = uketittel(ukespenn(d), iDag)
  while (document.querySelector('.ukeagenda__uke')?.textContent !== tittel) await u.click(screen.getByRole('button', { name: 'Neste uke' }))
  await waitFor(() => expect(agendadager()).toContain(`#/personal/kalender/dag/${d}`))
}

describe('Ukens aktiviteter', () => {
  it('viser egne publiserte vakter og statuser i uka, aldri kladden eller andres, med lenke til dagen og til Min plan', async () => {
    await settPublisertTil(p, dag[3]!)
    // Uka har alltid noe å vise, uansett ukedag: dag[0] er i denne uka mandag–torsdag, den forrige arbeidsdagen
    // tirsdag–søndag (ellers står «Ingenting registrert denne uken» i stedet for dagene).
    const forrige = arbeidsdagFra(addDays(iDag, -1), -1)
    await operativt(['Alma Berg', dag[0]!, V1], ['Alma Berg', dag[1]!, S_ID.vacation], ['Maja Holte', dag[0]!, V2], ['Alma Berg', forrige, S_ID.vacation])
    // Etter den publiserte planen: bare et forslag.
    await iKladden(['Alma Berg', dag[4]!, V2])
    await ukepanel('vanligB')
    expect(document.querySelector('.ukeagenda__uke')?.textContent).toBe(uketittel(ukespenn(iDag), iDag))
    // I dag står alltid, også uten noe registrert.
    expect(document.querySelector('[data-idag] .agenda__idag')?.textContent).toBe('I dag')
    await tilUken(dag[0]!)
    const dagen0 = document.querySelector(`.agenda__datolenke[href="#/personal/kalender/dag/${dag[0]}"]`)!.closest('.agenda__dag')!
    expect(overskrifter(dagen0)).toEqual(['Vakt 1'])
    expect(overskrifter()).not.toContain('Vakt 2')
    expect(screen.getByRole('link', { name: /Min plan/ }).getAttribute('href')).toBe('#/personal/min-plan')
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('viser «Neste vakt» bare i denne uka når ingen vakt gjenstår, og blar dit og tilbake med «Denne uken»', async () => {
    const senere = arbeidsdag(addDays(ukespenn(iDag).til, 15))
    await settPublisertTil(p, senere)
    await operativt(['Alma Berg', senere, V2])
    await ukepanel('vanligB')
    const neste = await screen.findByRole('button', { name: /Neste vakt/ })
    expect(neste.textContent).toContain('Vakt 2, ')
    expect(screen.queryByRole('button', { name: 'Denne uken' })).toBeNull()
    const u = userEvent.setup()
    await u.click(neste)
    await waitFor(() => expect(document.querySelector('.ukeagenda__uke')?.textContent).toBe(uketittel(ukespenn(senere), iDag)))
    await waitFor(() => expect(overskrifter()).toEqual(['Vakt 2']))
    // En annen uke: alle dagene vises, uten «Neste vakt».
    expect(screen.queryByRole('button', { name: /Neste vakt/ })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Denne uken' }))
    await waitFor(() => expect(document.querySelector('.ukeagenda__uke')?.textContent).toBe(uketittel(ukespenn(iDag), iDag)))
    expect(screen.queryByRole('button', { name: 'Denne uken' })).toBeNull()
  })

  it('toner ned uka som står, og viser venteindikatoren over den mens en annen uke hentes (#1019)', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await ukepanel('vanligB')
    const dekke = () => document.querySelector('.ukeagenda > .ventedekke')!
    expect(dekke().querySelector('.ventedekke__innhold.ukeagenda__innhold')).not.toBeNull()
    expect(dekke().hasAttribute('data-henter')).toBe(false)
    // Henting som tar tid: denne uka har planen et år fram, så bakover er det som ikke er hentet
    // (fem uker tilbake er alltid i en annen måned).
    let slipp!: () => void
    t.sperre = new Promise<void>((ok) => (slipp = ok))
    const u = userEvent.setup()
    for (let i = 0; i < 5; i++) await u.click(screen.getByRole('button', { name: 'Forrige uke' }))
    await waitFor(() => expect(dekke().hasAttribute('data-henter')).toBe(true))
    expect(dekke().querySelector('.ukeagenda__innhold')!.getAttribute('aria-busy')).toBe('true')
    // Indikatoren kommer etter en liten stund, med forklaringen for skjermlesere.
    expect(await within(dekke() as HTMLElement).findByText('Henter uken …')).toBeTruthy()
    expect(dekke().querySelector('.ventedekke__flate .vent')).not.toBeNull()
    t.sperre = null
    slipp()
    await waitFor(() => expect(dekke().hasAttribute('data-henter')).toBe(false))
    expect(screen.queryByText('Henter uken …')).toBeNull()
  })

  it('sier fra med «Prøv igjen» når kalendergrunnlaget ikke kunne hentes første gang, og viser ingenting uten kalenderen', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    t.feilEnGang.add('personal_grunnlag')
    await vis('vanligB', <Ukensaktiviteter fagmiljo={fagmiljo} tittel="Ukens aktiviteter" ikon="aktiviteter" />, () => screen.queryByText('Kunne ikke hente dette nå.'))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(document.querySelector('.ukeagenda__innhold')).not.toBeNull())
    expect(screen.queryByText('Kunne ikke hente dette nå.')).toBeNull()

    await nullstillMellomlageret()
    t.finnesIkke.add('personal_grunnlag')
    const { container } = await vis('vanligB', <Ukensaktiviteter fagmiljo={fagmiljo} tittel="Ukens aktiviteter" ikon="aktiviteter" />, () => t.kall.includes('personal_grunnlag'))
    await waitFor(() => expect(container.textContent).toBe(''))
  })
})

describe('Min plan', () => {
  it('tidsrommet går fra i dag et år fram, og et år til for hvert steg', () => {
    const d = '2026-12-01'
    expect(minplanrom(d)).toEqual({ fra: d, til: addDays(d, MIN_PLAN_DAGER - 1) })
    expect(minplanrom(d, 3)).toEqual({ fra: d, til: addDays(d, 3 * MIN_PLAN_DAGER - 1) })
  })

  it('har ingen rader uten egen medarbeider i kalenderen', async () => {
    const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'vanligB')), p.S)
    const entry: CalendarEntry = { id: 'syntetisk', personId: id('Alma Berg'), date: dag[0]!, statusId: V1, ruleVersion: 1 }
    const tidsrom = minplanrom(g.iDag)
    const poster = (meg: string | null) => {
      const plan = lesbarplan({ ...g, meg }, [entry], tidsrom)
      return agendaposter({ state: plan.state, meg: plan.grunnlag.meg, today: plan.today, forekomster: [] }, tidsrom).map((x) => x.dag)
    }
    expect(poster(g.meg)).toEqual([dag[0]])
    expect(poster(null)).toEqual([])
  })

  it('viser i fanen alle egne kommende uke for uke, uten kollegenes eller kladden, og «Bare vakter» tar bort de andre statusene', async () => {
    const senere = arbeidsdag(addDays(iDag, 40))
    await settPublisertTil(p, senere)
    await operativt(['Alma Berg', dag[0]!, V1], ['Alma Berg', dag[1]!, S_ID.vacation], ['Alma Berg', dag[6]!, V2], ['Alma Berg', senere, V1], ['Maja Holte', dag[2]!, V1])
    await iKladden(['Alma Berg', arbeidsdag(addDays(senere, 1)), V2])
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minplanside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minplan__uke, .minplan .oppsummering__tom'))
    const dager = [dag[0]!, dag[1]!, dag[6]!, senere]
    const uker = [...new Set(dager.map(startOfWeek))]
    expect([...document.querySelectorAll('.minplan__ukenavn')].map((h) => h.textContent)).toEqual(uker.map((u) => uketittel(ukespenn(u), iDag)))
    expect(uker.every((u) => uketittel(ukespenn(u), iDag).startsWith(`Uke ${isoWeek(u)} · `))).toBe(true)
    expect(agendadager().filter((h) => h !== `#/personal/kalender/dag/${iDag}`)).toEqual(dager.map((d) => `#/personal/kalender/dag/${d}`))
    expect(overskrifter()).toEqual(['Vakt 1', 'Ferie', 'Vakt 2', 'Vakt 1'])
    const fane = document.querySelector('.minplan')!
    expect(fane.querySelector('table')).toBeNull()
    expect(fane.textContent).not.toContain('Maja Holte')

    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Bare vakter' }))
    await waitFor(() => expect(overskrifter()).toEqual(['Vakt 1', 'Vakt 2', 'Vakt 1']))
    // Fanen henter grunnlaget selv, før og etter vaktene, så de hører til samme publisering; kladden aldri.
    expect(t.kall.filter((k) => k === 'personal_grunnlag').length).toBeGreaterThanOrEqual(2)
    expect(t.kall).not.toContain('personal_kladd')
  })
})

describe('Planen over flere kalenderkall (kontrollen av PR #641)', () => {
  /** Et tidsrom på 731 dager der dagene på hver side av skillet mellom de to kallene er arbeidsdager. */
  function toKall() {
    for (let fra = addDays(iDag, 1); ; fra = addDays(fra, 1)) {
      const sist = addDays(fra, 365)
      const forst = addDays(fra, 366)
      if (arbeidsdag(sist) === sist && arbeidsdag(forst) === forst) return { fra, til: addDays(fra, 730), sist, forst }
    }
  }
  /** Flytter Almas Vakt 1 fra én dag til en annen som vaktplanansvarlig, i én endring. */
  async function flytt(fra: string, til: string) {
    const o = (await kalender(p, 'adminB', fra, fra)).oppforinger.find((x) => x.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: fra, revisjon: o.revisjon, status: null },
        { medarbeider: id('Alma Berg'), dato: til, revisjon: null, status: V1 },
      ]),
    ])
  }

  it.each([
    ['fram over skillet', 'sist', 'forst'],
    ['tilbake over skillet', 'forst', 'sist'],
  ] as const)('teller en vakt som flyttes %s mellom de to kallene, én gang', async (_navn, fraNavn, tilNavn) => {
    const r = toKall()
    await settPublisertTil(p, r.til)
    await operativt(['Alma Berg', r[fraNavn], V1])
    // Vakten flyttes etter det første kalenderkallet, før det andre.
    let n = 0
    t.underveis = async (funksjon) => {
      if (funksjon === 'personal_kalender' && ++n === 2) await flytt(r[fraNavn], r[tilNavn])
    }
    t.bruker = 'vanligB'
    const plan = (await hentLesbarplan(p.S, () => ({ fra: r.fra, til: r.til })))!
    // Dørklokken var endret, så alle delene (hele måneder, hentet samtidig, #898) ble hentet én gang til.
    expect(n).toBe(2 * iKall(manederI(r.fra, r.til)).length)
    const v1 = plan.state.entries.filter((e) => e.statusId === V1)
    expect(v1.map((e) => [e.personId, e.date])).toEqual([[id('Alma Berg'), r[tilNavn]]])
    // Uavhengig fasit: én vakt før og én etter flyttingen.
    const poster = agendaposter({ state: plan.state, meg: plan.grunnlag.meg, today: plan.today, forekomster: [] }, { fra: r.fra, til: r.til })
    expect(poster.filter((x) => x.slag === 'vakt').map((x) => [x.overskrift, x.dag])).toEqual([['Vakt 1', r[tilNavn]]])
    expect(t.kall).not.toContain('personal_kladd')
  })
})

describe('fersk plan fra samme publisering (kontrollen av PR #641)', () => {
  it('henter dagen på nytt når dørklokken ringer for måneden, men ikke for en måned utenfor', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('adminB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))).toEqual(['Alma'])
    // En annen bytter vakten mens oversikten står åpen.
    const alma = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, status: null },
        { medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: V1 },
      ]),
    ])
    const kall = t.kall.length
    ring({ maned: addDays(dag[0]!, 400) })
    // De felles aktivitetene ringer uten måned, men er ingen endring i grunnlaget (#701).
    ring({ slag: 'aktiviteter' })
    await new Promise((r) => setTimeout(r, 400))
    expect(kallTil('personal_kalender', kall)).toBe(0)
    expect(kallTil('personal_grunnlag', kall)).toBe(0)
    ring({ maned: dag[0] })
    await waitFor(() => expect(plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))).toEqual(['Maja']))
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('sier fra mens dørklokken er nede, og henter på nytt når den er koblet til igjen', async () => {
    await dagen('vanligB')
    expect(screen.queryByText(SANNTID_NEDE, { exact: false })).toBeNull()
    kanalen('frakoblet')
    expect(screen.getByText(SANNTID_NEDE, { exact: false })).toBeTruthy()
    const kall = t.kall.length
    kanalen('tilkoblet')
    await waitFor(() => expect(screen.queryByText(SANNTID_NEDE, { exact: false })).toBeNull())
    expect(kallTil('personal_kalender', kall)).toBeGreaterThan(0)
    expect(kallTil('personal_grunnlag', kall)).toBeGreaterThanOrEqual(2)
  })

  it('henter ikke på nytt for hvert fanebytte: høyst én gang i minuttet, og med en gang når det viste kan være foreldet (#1112)', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    const kall = t.kall.length
    const rettEtter = () => act(() => document.dispatchEvent(new Event('visibilitychange')))
    // Brukeren veksler mellom vinduene rett etter hentingen: ingen kall.
    for (let i = 0; i < 5; i += 1) rettEtter()
    await new Promise((r) => setTimeout(r, 300))
    expect(t.kall.slice(kall)).toEqual([])
    // Etter en stund hentes planen (rollen ringer ikke), og bare én gang for flere vekslinger på rad.
    synlig()
    for (let i = 0; i < 5; i += 1) rettEtter()
    await waitFor(() => expect(kallTil('personal_kalender', kall)).toBe(1))
    await new Promise((r) => setTimeout(r, 300))
    expect(kallTil('personal_kalender', kall)).toBe(1)
    // En henting som feilet, lar det viste stå som kanskje foreldet: da hentes det ved neste synlighet uansett.
    t.feilEnGang.add('personal_kalender')
    synlig()
    await waitFor(() => expect(screen.getByText(UTDATERT)).toBeTruthy())
    const etter = t.kall.length
    rettEtter()
    await waitFor(() => expect(screen.queryByText(UTDATERT)).toBeNull())
    expect(kallTil('personal_kalender', etter)).toBe(1)
  })

  it('viser en vakt publisert mellom kallene med publiseringen den hører til: Vakt 2 blir udekket', async () => {
    await dagen('adminB')
    await tilDag(dag[0]!)
    // Ikke publisert ennå: ingen tom plass.
    expect(plass('Vakt 2')).toEqual([])
    // Etter det første grunnlaget, før vaktene: Vakt 1 publiseres, Vakt 2 er udekket.
    t.foer.set('personal_kalender', async () => {
      await settPublisertTil(p, dag[0]!)
      await operativt(['Alma Berg', dag[0]!, V1])
    })
    const kall = t.kall.length
    synlig()
    await waitFor(() => expect(plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))).toEqual(['Alma']))
    expect(plass('Vakt 2').length).toBeGreaterThan(0)
    expect(plass('Vakt 2').every((el) => el.hasAttribute('data-udekket'))).toBe(true)
    // Grunnlaget var endret imens, så vaktene ble hentet én gang til med det nye.
    expect(kallTil('personal_kalender', kall)).toBe(2)
  })

  it('viser ingen tomme plasser for en vakt trukket tilbake mellom kallene, aldri udekket', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('adminB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 2').length).toBeGreaterThan(0)
    expect(plass('Vakt 2').every((el) => el.hasAttribute('data-udekket'))).toBe(true)
    t.foer.set('personal_kalender', async () => {
      await p.somServer(async (tx) => {
        await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
        await tx.query('update personal.vaktplaner set publisert_til = null where fagmiljo_id = $1', [p.S])
      })
    })
    synlig()
    await waitFor(() => expect(plass('Vakt 1')).toEqual([]))
    expect(plass('Vakt 2')).toEqual([])
    expect(screen.queryByText('Udekket')).toBeNull()
    expect(document.querySelector('.dagen__plass')).toBeNull()
  })

  it('kombinerer aldri grunnlaget for én innlogging med vaktene hentet for en annen', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    // I testmiljøet er «meg» medarbeideren i «Vis som»: Alma for kollegaen, ingen for den vaktplanansvarlige.
    const adminB = ((await grunnlag(p, 'adminB')) as { meg?: string | null }).meg ?? null
    expect(adminB).not.toBe(id('Alma Berg'))
    // Innloggingen byttes mellom grunnlaget og vaktene.
    t.bruker = 'vanligB'
    t.foer.set('personal_kalender', async () => {
      t.bruker = 'adminB'
    })
    const plan = (await hentLesbarplan(p.S, () => ({ fra: dag[0]!, til: dag[0]! })))!
    expect(plan.grunnlag.meg).toBe(adminB)
    expect(plan.grunnlag.rolle).toBe('planner')
  })

  it('viser aldri et sent svar for den forrige innloggingen etter et bytte', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    let slipp = () => {}
    t.vent.set('personal_kalender', new Promise<void>((r) => (slipp = r)))
    t.bruker = 'vanligB'
    const panel = <Ukensaktiviteter fagmiljo={fagmiljo} tittel="Ukens aktiviteter" ikon="aktiviteter" />
    const r = render(panel)
    await waitFor(() => expect(t.kall).toContain('personal_grunnlag'))
    t.bruker = 'adminB'
    r.rerender(<>{panel}</>)
    await waitFor(() => expect(document.querySelector('.ukeagenda .oppsummering__tom')).not.toBeNull())
    slipp()
    await new Promise((r) => setTimeout(r, 300))
    // Almas vakt står verken i uka eller som «Neste vakt».
    expect(document.querySelectorAll('.agenda__post, .ukeagenda__neste')).toHaveLength(0)
  })

  it('tar bort panelet når kalenderen avvises med 42501 i vaktkallet, og lar det viste stå når en henting feiler', async () => {
    await settPublisertTil(p, dag[0]!)
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: S_ID.vacation, merknad: 'Syntetisk merknad' }]),
    ])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    const merknad = () => [...document.querySelectorAll('.dagen__annen')].some((x) => x.textContent === 'Syntetisk merknad')
    expect(merknad()).toBe(true)
    // En henting som feiler, lar det viste stå (#898).
    t.feilEnGang.add('personal_kalender')
    synlig()
    await waitFor(() => expect(screen.getByText(UTDATERT)).toBeTruthy())
    expect(merknad()).toBe(true)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(screen.queryByText(UTDATERT)).toBeNull())
    expect(merknad()).toBe(true)

    // Medlemskapet opphører mellom grunnlaget og vaktene.
    t.avslag = '42501'
    t.foer.set('personal_kalender', async () => {
      t.finnesIkke.add('personal_kalender')
      t.finnesIkke.add('personal_grunnlag')
    })
    synlig()
    await waitFor(() => expect(document.querySelector('.dagen')).toBeNull())
    expect(document.body.textContent).toBe('')
  })
})

describe('fanen Min plan når alle kommende og følger tilgangen', () => {
  async function fanen(hentPaNytt = vi.fn(async () => true)) {
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minplanside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={hentPaNytt} />, () => document.querySelector('.minplan__videre'))
    return hentPaNytt
  }
  const lenker = () => agendadager(document.querySelector('.minplan__uker') ?? document)

  it('viser en oppgave langt fram uten publisert plan, og når lenger med «Vis et år til»', async () => {
    const om90 = arbeidsdag(addDays(iDag, 90))
    const om400 = arbeidsdag(addDays(iDag, 400))
    // Opplæring fordeles ikke, så den står i den operative planen uten publisert omfang.
    await operativt(['Alma Berg', om90, S_ID.training], ['Alma Berg', om400, S_ID.training])
    await fanen()
    expect(lenker()).toEqual([`#/personal/kalender/dag/${om90}`])
    const ettAr = addDays(iDag, MIN_PLAN_DAGER - 1)
    expect(document.querySelector('.minplan__videre')?.textContent).toContain(`Til og med ${dato.dagMnd(ettAr)} ${ettAr.slice(0, 4)}`)
    // Mens året hentes, står ukene nedtonet med venteindikatoren, og forklaringen ligger ikke inni noe opptatt (#1019).
    let slipp!: () => void
    t.sperre = new Promise<void>((ok) => (slipp = ok))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Vis et år til' }))
    const status = await screen.findByText('Henter planen …')
    expect(status.closest('.ventedekke')!.querySelector('.minplan__uker')!.getAttribute('aria-busy')).toBe('true')
    expect(status.closest('[aria-busy="true"]')).toBeNull()
    t.sperre = null
    slipp()
    await waitFor(() => expect(lenker()).toEqual([om90, om400].map((d) => `#/personal/kalender/dag/${d}`)))
    expect(screen.queryByText('Henter planen …')).toBeNull()
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('henter sidens grunnlag på nytt når grunnlaget ringer, og når kalenderen ikke finnes lenger', async () => {
    const hentPaNytt = await fanen()
    hentPaNytt.mockClear()
    ring()
    await waitFor(() => expect(hentPaNytt).toHaveBeenCalled())
    hentPaNytt.mockClear()
    t.finnesIkke.add('personal_grunnlag')
    ring({ maned: iDag })
    await waitFor(() => expect(document.querySelector('.minplan__videre')).toBeNull())
    expect(hentPaNytt).toHaveBeenCalled()
  })

  it('henter på nytt ved midnatt i fagmiljøets tidssone, også når siden står synlig', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date())
      const hentPaNytt = vi.fn(async () => true)
      t.bruker = 'vanligB'
      const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
      render(<Minplanside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={hentPaNytt} />)
      const vent = async (ok: () => boolean) => {
        for (let i = 0; i < 200 && !ok(); i++) await act(() => new Promise((r) => setTimeout(r, 25)))
        expect(ok()).toBe(true)
      }
      await vent(() => !!document.querySelector('.minplan__videre'))
      const kall = t.kall.length
      act(() => {
        vi.setSystemTime(new Date(Date.now() + 24 * 3600 * 1000))
        vi.advanceTimersByTime(DATOSJEKK_MS)
      })
      await vent(() => hentPaNytt.mock.calls.length > 0 && kallTil('personal_kalender', kall) > 0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('mellomlageret mellom kalenderen og forsiden (#898)', () => {
  it('viser forsiden igjen med en gang, uten å vente på nettet, og med en egen endring fra kalenderen', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    const vakt1 = () => plass('Vakt 1').map((el) => synligNavn(el.querySelector('.dagen__navn')))
    await dagen('adminB')
    await tilDag(dag[0]!)
    expect(vakt1()).toEqual(['Alma'])
    cleanup()

    // I kalenderen bytter vaktplanansvarlig vakten fra Alma til Maja.
    const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'adminB')), p.S)
    let kal!: ReturnType<typeof useKalender>
    function Fang() {
      kal = useKalender()
      return null
    }
    render(
      <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
        <Fang />
      </Kalenderdata>,
    )
    act(() => kal.vis(dag[0]!, dag[0]!))
    await waitFor(() => expect(kal.hentet(dag[0]!, dag[0]!)).toBe(true))
    const alma = kal.state.entries.find((e) => e.personId === id('Alma Berg') && e.date === dag[0])!
    const neste = { ...kal.state, entries: [...kal.state.entries.filter((e) => e !== alma), { ...alma, personId: id('Maja Holte') }] }
    await act(async () => void (await kal.commit('Bytt vakt', neste)))
    expect((await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.map((o) => o.medarbeider)).toEqual([id('Maja Holte')])
    cleanup()

    // Tilbake på forsiden: nettet står, men dagen vises med en gang, med endringen.
    let slipp = () => {}
    t.sperre = new Promise<void>((r) => (slipp = r))
    render(<Dagenidag fagmiljo={fagmiljo} tittel="Dagen i dag" ikon="kalender" />)
    expect(document.querySelector('.dagen__innhold, .dagen__tom')).not.toBeNull()
    expect(screen.queryByText('Henter', { exact: false })).toBeNull()
    await tilDag(dag[0]!)
    expect(vakt1()).toEqual(['Maja'])
    t.sperre = null
    slipp()
  })
})

describe('de tre flatene sier fra når det som vises, kanskje ikke er gjeldende (kontrollen av PR #641)', () => {
  /** Dagen i dag, panelet og fanens liste samtidig, som kollegaen (Alma). */
  async function alleTre() {
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis(
      'vanligB',
      <>
        <Dagenidag fagmiljo={fagmiljo} tittel="Dagen i dag" ikon="kalender" />
        <Ukensaktiviteter fagmiljo={fagmiljo} tittel="Ukens aktiviteter" ikon="aktiviteter" />
        <Minplanside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />
      </>,
      () => document.querySelector('.dagen__innhold, .dagen__tom') && almasVakt1() && document.querySelector('.minplan__videre'),
    )
  }
  const beskjeder = (tekst: string) => screen.queryAllByText(tekst, { exact: false }).length
  /** Almas vakt i panelet: dagen i uka, eller «Neste vakt» når den er senere. */
  const almasVakt1 = () => document.querySelector(`.ukeagenda .agenda__datolenke[href="#/personal/kalender/dag/${dag[0]}"], .ukeagenda__neste`)
  let slipp = () => {}
  const sperr = () => {
    t.sperre = new Promise<void>((r) => (slipp = r))
  }
  const apne = () => {
    t.sperre = null
    slipp()
  }

  beforeEach(async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
  })

  it('mens dørklokken er nede, sier alle tre fra til de er hentet etter ny tilkobling', async () => {
    await alleTre()
    expect(beskjeder(SANNTID_NEDE)).toBe(0)
    kanalen('frakoblet')
    expect(beskjeder(SANNTID_NEDE)).toBe(3)
    // Vakten byttes bort mens dørklokken er nede: ingen ringing når fram.
    const alma = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, status: null },
        { medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: V1 },
      ]),
    ])
    // Den gamle vakten står fortsatt, men alle tre sier at endringer kan mangle.
    expect(almasVakt1()).not.toBeNull()
    expect(beskjeder(SANNTID_NEDE)).toBe(3)
    sperr()
    kanalen('tilkoblet')
    await new Promise((r) => setTimeout(r, 400))
    // Hentingen etter tilkoblingen tar tid: beskjeden står til den er ferdig.
    expect(beskjeder(SANNTID_NEDE)).toBe(3)
    apne()
    await waitFor(() => expect(beskjeder(SANNTID_NEDE)).toBe(0))
    expect(almasVakt1()).toBeNull()
  })

  it('lar det gamle stå uten venteindikator mens en endret måned hentes, og en fjernet vakt står ikke som gjeldende etterpå', async () => {
    await alleTre()
    const alma = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, status: null }])])
    sperr()
    ring({ maned: iDag })
    ring({ maned: dag[0] })
    await new Promise((r) => setTimeout(r, 400))
    // En henting i bakgrunnen vises ikke (docs/venteindikator.md): det gamle står til det nye er hentet.
    expect(almasVakt1()).not.toBeNull()
    expect(document.querySelector('.vent')).toBeNull()
    apne()
    await waitFor(() => expect(almasVakt1()).toBeNull())
  })

  it('sier rolig fra på alle tre når en oppdatering feiler, og «Prøv igjen» henter på nytt', async () => {
    await alleTre()
    for (let i = 0; i < 3; i++) t.feilEnGang.add('personal_kalender')
    ring({ maned: iDag })
    ring({ maned: dag[0] })
    await waitFor(() => expect(beskjeder(UTDATERT)).toBeGreaterThan(0))
    expect(almasVakt1()).not.toBeNull()
    t.feilEnGang.clear()
    const u = userEvent.setup()
    for (const knapp of screen.getAllByRole('button', { name: 'Prøv igjen' })) await u.click(knapp)
    await waitFor(() => expect(beskjeder(UTDATERT)).toBe(0))
    expect(almasVakt1()).not.toBeNull()
  })

  it('viser ingenting av det gamle mens grunnlaget hentes på nytt etter at det ringer', async () => {
    await alleTre()
    sperr()
    ring()
    expect(almasVakt1()).toBeNull()
    expect(document.querySelector('.minplan__uke')).toBeNull()
    expect(document.querySelector('.dagen__innhold, .dagen__tom')).toBeNull()
    apne()
    await waitFor(() => expect(almasVakt1()).not.toBeNull())
    // Flatene hentes hver for seg, så «Min plan» kan komme litt etter dagen.
    await waitFor(() => expect(document.querySelector('.minplan__uke')).not.toBeNull())
  })
})

describe('veien fra forsiden til en oppgave etter det første året', () => {
  it('viser «Min plan» også når uka og det neste året er tomme, og fanen når oppgaven', async () => {
    const om400 = arbeidsdag(addDays(iDag, 400))
    await operativt(['Alma Berg', om400, S_ID.training])
    await ukepanel('vanligB')
    expect(document.querySelector('.ukeagenda .oppsummering__tom')?.textContent).toBe('Ingenting registrert denne uken.')
    expect(document.querySelector('.ukeagenda__neste')).toBeNull()
    expect(screen.getByRole('link', { name: /Min plan/ }).getAttribute('href')).toBe('#/personal/min-plan')

    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minplanside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minplan__videre'))
    const ettAr = addDays(iDag, MIN_PLAN_DAGER - 1)
    expect(document.querySelector('.minplan .oppsummering__tom')?.textContent).toBe(`Ingenting i planen din til og med ${dato.dagMnd(ettAr)} ${ettAr.slice(0, 4)}.`)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Vis et år til' }))
    await waitFor(() => expect(document.querySelector(`.minplan__uke .agenda__datolenke[href="#/personal/kalender/dag/${om400}"]`)).not.toBeNull())
  })
})

describe('en dag åpnet fra en lenke', () => {
  it('vises i dagsvisningen, uten å endre visningen brukeren har lagret', async () => {
    t.innstilling = { visning: 'maned', filter: { fremhev: [], skjult: [], helg: true }, dag: { kategori: 'tilstede', sortering: 'navn' } }
    t.bruker = 'vanligB'
    const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'vanligB')), p.S)
    const apnet = vi.fn()
    render(
      <Kalenderdata fagmiljo={p.S} grunnlag={g} hentGrunnlag={async () => true}>
        <Kladdlaget>
          <FlyttProvider>
            <Kalender apneDag={dag[4]} dagApnet={apnet} />
          </FlyttProvider>
        </Kladdlaget>
      </Kalenderdata>,
    )
    await waitFor(() => expect(document.querySelector('.dagvisning')).not.toBeNull())
    expect(apnet).toHaveBeenCalledTimes(1)
    expect(within(document.querySelector('.kal__tittel')!).getByText(new RegExp(dato.lang(dag[4]!).split(' ')[1]!))).toBeTruthy()
    // Det lagrede valget hentes og gjelder, men visningen står i dag til brukeren velger en annen.
    await new Promise((r) => setTimeout(r, 50))
    expect(document.querySelector('.dagvisning')).not.toBeNull()
    expect(t.lagret).toEqual([])
    fireEvent.change(screen.getByRole('slider', { name: 'Visning' }), { target: { value: '1' } })
    await waitFor(() => expect(document.querySelector('.dagvisning')).toBeNull())
    expect(t.lagret).toEqual([{ ...(t.innstilling as object), visning: 'uke' }])
    // Oppføringene for dagen er hentet som i kalenderen ellers.
    expect((await kalender(p, 'vanligB', dag[4]!, dag[4]!)).fra).toBe(dag[4])
  })
})
