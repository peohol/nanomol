// @vitest-environment jsdom
/**
 * Personalpanelene på forsiden og fanen «Mine vakter» (P5, #638) mot den
 * ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - «Dagen i dag» viser bare den publiserte planen, også for
 *   vaktplanansvarlige: kladden hentes aldri. En tom plass står som «Udekket»
 *   bare for vaktplanansvarlige, fra i dag innen den publiserte planen; ellers
 *   står den ikke, heller ikke som «Ikke publisert» (A-NY-09, K-UI-4, P7c).
 * - Datopilene, «I dag» og «Gå til kalenderen» til dagen i dagsvisningen.
 * - Feiler en ny henting, vises feilen, ikke det som var hentet før; uten
 *   kalenderen (`P0002`) vises ingenting (K-SKJ-2).
 * - «Mine vakter» viser bare egne publiserte vakter og oppgaver, med lenke
 *   til dagen, på forsiden de tre neste og i fanen alle uke for uke (A-NY-10).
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
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, isoWeek, startOfWeek, weekdayIndex } from '@delt/personal/dates'
import type { CalendarEntry } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import type { Person } from '../hjelp/persongalleri'
import { byggPersonaldatabase, grunnlag, kalender, settPublisertTil, type Personaldatabase } from './database'
import { tidsromTekst } from '../../personal/tidsrom'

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
const { Minevakterpanel, Minevakterside, minehendelser, mineTidsrom, MINE_DAGER } = await import('../../personal/mine/Minevakter')
const { vakttall } = await import('../../personal/mine/Vakttall')
const { hentLesbarplan, lesbarplan } = await import('../../personal/forside/plan')
const { SANNTID_NEDE } = await import('../../personal/kalender/deler')
const { HENTER_ENDRINGER } = await import('../../personal/forside/Foreldet')
const { DATOSJEKK_MS } = await import('../../personal/kalender/klokke')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { lesKalendergrunnlag } = await import('../../personal/kalender/data')
const { Kalenderdata } = await import('../../personal/kalender/Kalenderdata')
const { Kladdlaget } = await import('../../personal/kalender/Kladdlag')
const { Kalender } = await import('../../personal/kalender/Kalender')
const { FlyttProvider } = await import('../../personal/kalender/flytting/Flytting')
const { dato } = await import('../../personal/kalender/visning')
const { REGISTRERTE_MODULER } = await import('../../forside/registrerte')

let p: Personaldatabase
let iDag: string
let fagmiljo: Fagmiljoreferanse
/** Hverdager uten helligdag, fra i morgen. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const V1 = S_ID.duty1
const V2 = S_ID.duty2

function arbeidsdag(fra: string): string {
  let d = fra
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1)
  return d
}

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
  for (let d = arbeidsdag(addDays(iDag, 1)); dag.length < 8; d = arbeidsdag(addDays(d, 1))) dag.push(d)
  fagmiljo = { id: p.S, nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'laboratorium' }
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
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
const synlig = () => act(() => document.dispatchEvent(new Event('visibilitychange')))
/** Kallene til funksjonen siden `fra` (en lengde av `t.kall`). */
const kallTil = (funksjon: string, fra: number) => t.kall.slice(fra).filter((k) => k === funksjon).length
const plass = (navn: string) => [...document.querySelectorAll<HTMLElement>('.dagen__plass')].filter((el) => el.querySelector('.dagen__plasstype')?.textContent === navn)

describe('Dagen i dag på forsiden', () => {
  it('er registrert øverst på forsiden for dem som har personalfunksjonen, og Mine vakter blant panelene', () => {
    expect(REGISTRERTE_MODULER.personal_dagen).toMatchObject({ funksjon: 'personal', plass: 'topp', standard: true })
    expect(REGISTRERTE_MODULER.personal_mine_vakter).toMatchObject({ funksjon: 'personal', standard: true })
    expect('plass' in REGISTRERTE_MODULER.personal_mine_vakter).toBe(false)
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
    expect(plass('Vakt 1').map((el) => el.querySelector('.dagen__navn')?.textContent)).toEqual(['Alma Berg'])
    expect(plass('Vakt 2').length).toBeGreaterThan(0)
    expect(plass('Vakt 2').every((el) => el.hasAttribute('data-udekket'))).toBe(true)
    expect(screen.getAllByText('Udekket').length).toBeGreaterThan(0)
    // Alma står én gang: i plassen, ikke også blant medarbeiderne.
    expect([...document.querySelectorAll('.dagen__personnavn')].map((el) => el.textContent)).not.toContain('Alma Berg')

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
    expect(plass('Vakt 1').map((el) => el.querySelector('.dagen__navn')?.textContent)).toEqual(['Alma Berg'])
    expect(plass('Vakt 2')).toEqual([])
    expect(document.querySelector('[data-udekket]')).toBeNull()
    expect(screen.queryByText('Udekket')).toBeNull()
    await tilDag(dag[1]!)
    expect(document.querySelector('.dagen__plass')).toBeNull()
    expect(screen.queryByText('Ikke publisert')).toBeNull()
  })

  it('blar med like piler, går tilbake med «I dag» og lenker til dagen i kalenderen', async () => {
    await dagen('vanligB')
    const u = userEvent.setup()
    const lenke = () => screen.getByRole('link', { name: 'Gå til kalenderen' }).getAttribute('href')
    expect(lenke()).toBe(`#/kalender/dag/${iDag}`)
    expect(screen.queryByRole('button', { name: 'I dag' })).toBeNull()
    // Over månedsskiftet hentes en ny måned; pilene står imens, så fokus blir der det var.
    for (let i = 0; i < 35; i++) await u.click(screen.getByRole('button', { name: 'Neste dag' }))
    const fram = addDays(iDag, 35)
    await waitFor(() => expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(fram)))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neste dag' }))
    expect(lenke()).toBe(`#/kalender/dag/${fram}`)
    await u.click(screen.getByRole('button', { name: 'Forrige dag' }))
    expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(addDays(fram, -1)))
    await u.click(screen.getByRole('button', { name: 'I dag' }))
    await waitFor(() => expect(document.querySelector('.dagen__dato')?.textContent).toBe(dato.lang(iDag)))
    expect(screen.queryByRole('button', { name: 'I dag' })).toBeNull()
  })

  it('viser en merknad bare i forklaringen, og medarbeiderkortene er ingen knapper eller lenker', async () => {
    await settPublisertTil(p, dag[0]!)
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: S_ID.vacation, merknad: 'Syntetisk merknad' }]),
    ])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    const merknad = document.querySelector<HTMLElement>('.dagen__merknad')
    expect(merknad?.dataset.hint).toContain('Syntetisk merknad')
    expect(merknad?.tabIndex).toBe(0)
    expect(document.querySelectorAll('.dagen__innhold a, .dagen__innhold button')).toHaveLength(0)
  })

  it('viser feilen, ikke det som var hentet, når en ny henting feiler, og ingenting uten kalenderen', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 1')).toHaveLength(1)
    t.feilEnGang.add('personal_kalender')
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(screen.getByText('Kunne ikke hente dette nå.')).toBeTruthy())
    expect(document.body.textContent).not.toContain('Alma Berg')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(plass('Vakt 1')).toHaveLength(1))

    t.finnesIkke.add('personal_grunnlag')
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(document.querySelector('.dagen')).toBeNull())
    expect(document.body.textContent).toBe('')
  })
})

describe('Mine vakter', () => {
  it('tidsrommet går fra i dag et år fram, og et år til for hvert steg', () => {
    const d = '2026-12-01'
    expect(mineTidsrom({ iDag: d })).toEqual({ fra: d, til: addDays(d, MINE_DAGER - 1) })
    expect(mineTidsrom({ iDag: d }, 3)).toEqual({ fra: d, til: addDays(d, 3 * MINE_DAGER - 1) })
  })

  it('viser på forsiden de tre neste egne publiserte vaktene og oppgavene, med lenke til dagen, aldri kladden eller andres', async () => {
    await settPublisertTil(p, dag[3]!)
    await operativt(
      ['Alma Berg', dag[0]!, V1],
      ['Alma Berg', dag[1]!, S_ID.vacation],
      ['Alma Berg', dag[2]!, V2],
      ['Maja Holte', dag[1]!, V1],
      ['Alma Berg', dag[3]!, V1],
    )
    await iKladden(['Alma Berg', dag[5]!, V1])
    await vis('vanligB', <Minevakterpanel fagmiljo={fagmiljo} tittel="Mine vakter" ikon="kalender" />, () => document.querySelector('.hendelser, .oppsummering__tom'))
    const rader = [...document.querySelectorAll<HTMLAnchorElement>('.hendelse')]
    expect(rader.map((a) => [a.querySelector('.hendelse__tittel')?.textContent, a.getAttribute('href')])).toEqual([
      ['Vakt 1', `#/kalender/dag/${dag[0]}`],
      ['Vakt 2', `#/kalender/dag/${dag[2]}`],
      ['Vakt 1', `#/kalender/dag/${dag[3]}`],
    ])
    expect(screen.getByRole('link', { name: 'Alle mine vakter' }).getAttribute('href')).toBe('#/kalender/mine')
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('har ingen rader uten egen medarbeider i kalenderen', async () => {
    const g = lesKalendergrunnlag(lesGrunnlag(await grunnlag(p, 'vanligB')), p.S)
    const entry: CalendarEntry = { id: 'syntetisk', personId: id('Alma Berg'), date: dag[0]!, statusId: V1, ruleVersion: 1 }
    const tidsrom = mineTidsrom(g)
    expect(minehendelser(lesbarplan(g, [entry], tidsrom)).map((h) => h.til)).toEqual([`#/kalender/dag/${dag[0]}`])
    expect(minehendelser(lesbarplan({ ...g, meg: null }, [entry], tidsrom))).toEqual([])
  })

  it('viser i fanen alle egne kommende uke for uke', async () => {
    const senere = arbeidsdag(addDays(iDag, 40))
    await settPublisertTil(p, senere)
    await operativt(['Alma Berg', dag[0]!, V1], ['Alma Berg', dag[6]!, V2], ['Alma Berg', senere, V1])
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minevakter__uke, .oppsummering__tom'))
    const uker = [...new Set([dag[0]!, dag[6]!, senere].map(startOfWeek))]
    expect([...document.querySelectorAll('.minevakter__ukenavn')].map((h) => h.textContent)).toEqual(uker.map((u) => `Uke ${isoWeek(u)}`))
    expect([...document.querySelectorAll('.hendelse')].map((a) => a.getAttribute('href'))).toEqual([dag[0], dag[6], senere].map((d) => `#/kalender/dag/${d}`))
    // Fanen henter grunnlaget selv, før og etter vaktene, så de hører til samme publisering.
    expect(t.kall.filter((k) => k === 'personal_grunnlag').length).toBeGreaterThanOrEqual(2)
    expect(t.kall).not.toContain('personal_kladd')
  })
})

describe('vakttallene i fanen Mine vakter (A-BEL-06)', () => {
  /** Fanen som den innloggede, til vakttallene er regnet. */
  async function fanen(bruker: Person) {
    t.bruker = bruker
    const g = lesGrunnlag(await grunnlag(p, bruker))
    await vis(bruker, <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minevakter__tall table, .minevakter__tall .oppsummering__tom'))
    const tabell = document.querySelector('.minevakter__tall table')!
    return {
      hode: [...tabell.querySelectorAll('thead th')].map((th) => th.textContent),
      rader: [...tabell.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent)),
      tekst: document.querySelector('.minevakter__tall')!.textContent!,
    }
  }

  it('viser bare antallet per vakttype og medarbeider i den publiserte planen, for en kollega, og det samme med og uten et skjult fritak', async () => {
    await settPublisertTil(p, dag[3]!)
    await operativt(['Alma Berg', dag[0]!, V1], ['Alma Berg', dag[2]!, V1], ['Maja Holte', dag[1]!, V2], ['Maja Holte', dag[3]!, S_ID.away])
    // En vakt i kladden etter publisert plan telles ikke.
    await iKladden(['Maja Holte', dag[5]!, V1])
    const uten = await fanen('vanligB')
    expect(uten.hode).toEqual(['Medarbeider', 'Vakt 1', 'Vakt 2'])
    const rad = (navn: string) => uten.rader.find((r) => r[0] === navn)
    expect(rad('Alma Berg')).toEqual(['Alma Berg', '2', '0'])
    expect(rad('Maja Holte')).toEqual(['Maja Holte', '0', '1'])
    // Ingen forventet antall, avvik, vaktandel eller ledige dager.
    expect(uten.tekst).not.toMatch(/Forventet|Avvik|%|Ledige|Vaktandel/i)
    expect(t.kall).not.toContain('personal_kladd')

    // Et administrativt fritak på Majas Borte endrer ikke noe kollegaen ser.
    const borte = (await kalender(p, 'arkitektB', dag[3]!, dag[3]!)).oppforinger.find((o) => o.medarbeider === id('Maja Holte'))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Maja Holte'), dag[3], borte.revisjon, (borte as { fritak_revisjon?: number }).fritak_revisjon ?? null])
    const med = await fanen('vanligB')
    expect(med).toEqual(uten)
  })

  it('avviser et selvvalgt tidsrom over 731 dager uten å hente det', async () => {
    await vis(
      'vanligB',
      <Minevakterside fagmiljo={fagmiljo} grunnlag={lesGrunnlag(await grunnlag(p, 'vanligB'))} hentPaNytt={async () => true} />,
      () => document.querySelector('.minevakter__videre') && document.querySelector('.minevakter__tall table, .minevakter__tall .oppsummering__tom'),
    )
    fireEvent.change(screen.getByRole('slider', { name: 'Tidsrom' }), { target: { value: '2' } })
    const fra = screen.getByLabelText('Fra') as HTMLInputElement
    const til = screen.getByLabelText('Til') as HTMLInputElement
    expect(fra.value).not.toBe('')
    // Det selvvalgte tidsrommet begynner der hurtigvalget var, og hentes ferdig først.
    const tekst = () => document.querySelector('.minevakter__tall .minevakter__dempet')?.textContent ?? ''
    await waitFor(() => expect(tekst()).toContain(`planen ${tidsromTekst(fra.value, til.value)} (`))
    await new Promise((r) => setTimeout(r, 100))
    const kall = t.kall.length
    fireEvent.change(til, { target: { value: addDays(fra.value, 731) } })
    expect((await screen.findByRole('alert')).textContent).toContain('høyst 731 dager')
    expect(t.kall.slice(kall)).not.toContain('personal_kalender')
    fireEvent.change(til, { target: { value: addDays(fra.value, 730) } })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    // 731 dager hentes i to kall (personal_kalender tar høyst 400).
    await waitFor(() => expect(t.kall.slice(kall).filter((k) => k === 'personal_kalender')).toHaveLength(2))
  })
})

describe('vakttallene og Mine vakter over flere kalenderkall (kontrollen av PR #641)', () => {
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
    // Dørklokken var endret, så begge delene ble hentet én gang til.
    expect(n).toBe(4)
    const v1 = plan.state.entries.filter((e) => e.statusId === V1)
    expect(v1.map((e) => [e.personId, e.date])).toEqual([[id('Alma Berg'), r[tilNavn]]])
    // Uavhengig fasit: én vakt før og én etter flyttingen.
    const tall = vakttall(plan, r.fra, r.til)
    expect(tall.rader.find((x) => x.navn === 'Alma Berg')?.antall[tall.typer.findIndex((x) => x.id === V1)]).toBe(1)
    expect(minehendelser(plan).map((h) => [h.tittel, h.dato])).toEqual([['Vakt 1', r[tilNavn]]])
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('viser alle som er med i kalenderen i tidsrommet med 0, også uten noen vakter', async () => {
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minevakter__videre') && document.querySelector('.minevakter__tall table'))
    const tabell = document.querySelector('.minevakter__tall table')!
    const rader = [...tabell.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent))
    const lest = lesKalendergrunnlag(g, p.S)
    expect(rader.map((r) => r[0]).sort()).toEqual(lest.medarbeidere.filter((m) => m.aktivTil === null || m.aktivTil >= addDays(iDag, -90)).map((m) => m.navn).sort())
    expect(rader.every((r) => r.slice(1).every((c) => c === '0'))).toBe(true)
    expect(document.querySelector('.minevakter__tall')!.textContent).toContain('0 betyr ingen vakter av typen')
  })
})

describe('fersk plan fra samme publisering (kontrollen av PR #641)', () => {
  it('henter dagen på nytt når dørklokken ringer for måneden, men ikke for en måned utenfor', async () => {
    await settPublisertTil(p, dag[0]!)
    await operativt(['Alma Berg', dag[0]!, V1])
    await dagen('adminB')
    await tilDag(dag[0]!)
    expect(plass('Vakt 1').map((el) => el.querySelector('.dagen__navn')?.textContent)).toEqual(['Alma Berg'])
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
    await new Promise((r) => setTimeout(r, 400))
    expect(kallTil('personal_kalender', kall)).toBe(0)
    ring({ maned: dag[0] })
    await waitFor(() => expect(plass('Vakt 1').map((el) => el.querySelector('.dagen__navn')?.textContent)).toEqual(['Maja Holte']))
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
    await waitFor(() => expect(plass('Vakt 1').map((el) => el.querySelector('.dagen__navn')?.textContent)).toEqual(['Alma Berg']))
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
    const panel = <Minevakterpanel fagmiljo={fagmiljo} tittel="Mine vakter" ikon="kalender" />
    const r = render(panel)
    await waitFor(() => expect(t.kall).toContain('personal_grunnlag'))
    t.bruker = 'adminB'
    r.rerender(<>{panel}</>)
    await waitFor(() => expect(document.querySelector('.oppsummering__tom')).not.toBeNull())
    slipp()
    await new Promise((r) => setTimeout(r, 300))
    expect(document.querySelectorAll('.hendelse')).toHaveLength(0)
  })

  it('tar bort panelet når kalenderen avvises med 42501 i vaktkallet, og forklaringsboblen lukkes når det den forklarer forsvinner', async () => {
    await settPublisertTil(p, dag[0]!)
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: S_ID.vacation, merknad: 'Syntetisk merknad' }]),
    ])
    await dagen('vanligB')
    await tilDag(dag[0]!)
    act(() => document.querySelector<HTMLElement>('.dagen__merknad')!.focus())
    const boble = () => document.querySelector<HTMLElement>('.khint')
    expect(boble()?.hidden).toBe(false)
    t.feilEnGang.add('personal_kalender')
    synlig()
    await waitFor(() => expect(screen.getByText('Kunne ikke hente dette nå.')).toBeTruthy())
    await waitFor(() => expect(boble()?.hidden).toBe(true))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(document.querySelector('.dagen__merknad')).not.toBeNull())

    // Medlemskapet opphører mellom grunnlaget og vaktene.
    t.avslag = '42501'
    t.foer.set('personal_kalender', async () => {
      t.finnesIkke.add('personal_kalender')
      t.finnesIkke.add('personal_grunnlag')
    })
    synlig()
    await waitFor(() => expect(document.querySelector('.dagen')).toBeNull())
    expect(document.body.textContent).toBe('')
    expect(boble()).toBeNull()
  })
})

describe('fanen Mine vakter når alle kommende og følger tilgangen', () => {
  async function fanen(hentPaNytt = vi.fn(async () => true)) {
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={hentPaNytt} />, () => document.querySelector('.minevakter__videre'))
    return hentPaNytt
  }
  const lenker = () => [...document.querySelectorAll('.minevakter__uke .hendelse')].map((a) => a.getAttribute('href'))

  it('viser en oppgave langt fram uten publisert plan, og når lenger med «Vis et år til»', async () => {
    const om90 = arbeidsdag(addDays(iDag, 90))
    const om400 = arbeidsdag(addDays(iDag, 400))
    // Opplæring fordeles ikke, så den står i den operative planen uten publisert omfang.
    await operativt(['Alma Berg', om90, S_ID.training], ['Alma Berg', om400, S_ID.training])
    await fanen()
    expect(lenker()).toEqual([`#/kalender/dag/${om90}`])
    const ettAr = addDays(iDag, MINE_DAGER - 1)
    expect(document.querySelector('.minevakter__videre')?.textContent).toContain(`Til og med ${dato.dagMnd(ettAr)} ${ettAr.slice(0, 4)}`)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Vis et år til' }))
    await waitFor(() => expect(lenker()).toEqual([om90, om400].map((d) => `#/kalender/dag/${d}`)))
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
    await waitFor(() => expect(document.querySelector('.minevakter__videre')).toBeNull())
    expect(hentPaNytt).toHaveBeenCalled()
  })

  it('henter på nytt ved midnatt i fagmiljøets tidssone, også når siden står synlig', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date())
      const hentPaNytt = vi.fn(async () => true)
      t.bruker = 'vanligB'
      const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
      render(<Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={hentPaNytt} />)
      const vent = async (ok: () => boolean) => {
        for (let i = 0; i < 200 && !ok(); i++) await act(() => new Promise((r) => setTimeout(r, 25)))
        expect(ok()).toBe(true)
      }
      await vent(() => !!document.querySelector('.minevakter__videre'))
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

describe('de fire flatene sier fra når det som vises, kanskje ikke er gjeldende (kontrollen av PR #641)', () => {
  /** Dagen i dag, panelet, fanens liste og vakttallene samtidig, som kollegaen (Alma). */
  async function alleFire() {
    t.bruker = 'vanligB'
    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis(
      'vanligB',
      <>
        <Dagenidag fagmiljo={fagmiljo} tittel="Dagen i dag" ikon="kalender" />
        <Minevakterpanel fagmiljo={fagmiljo} tittel="Mine vakter" ikon="kalender" />
        <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />
      </>,
      () =>
        document.querySelector('.dagen__innhold, .dagen__tom') &&
        document.querySelector('.oppsummering .hendelse') &&
        document.querySelector('.minevakter__videre') &&
        document.querySelector('.minevakter__tall table'),
    )
  }
  const beskjeder = (tekst: string) => screen.queryAllByText(tekst, { exact: false }).length
  const almasVakt1 = () => document.querySelector(`.oppsummering a.hendelse[href="#/kalender/dag/${dag[0]}"]`)
  const almaV1 = () => [...document.querySelectorAll('.minevakter__tall tbody tr')].find((tr) => tr.children[0]?.textContent === 'Alma Berg')?.children[1]?.textContent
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

  it('mens dørklokken er nede, sier alle fire fra til de er hentet etter ny tilkobling', async () => {
    await alleFire()
    expect(beskjeder(SANNTID_NEDE)).toBe(0)
    kanalen('frakoblet')
    expect(beskjeder(SANNTID_NEDE)).toBe(4)
    // Vakten byttes bort mens dørklokken er nede: ingen ringing når fram.
    const alma = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, status: null },
        { medarbeider: id('Maja Holte'), dato: dag[0], revisjon: null, status: V1 },
      ]),
    ])
    // Den gamle vakten står fortsatt, men alle fire sier at endringer kan mangle.
    expect(almasVakt1()).not.toBeNull()
    expect(beskjeder(SANNTID_NEDE)).toBe(4)
    sperr()
    kanalen('tilkoblet')
    await new Promise((r) => setTimeout(r, 400))
    // Hentingen etter tilkoblingen tar tid: beskjeden står til den er ferdig.
    expect(beskjeder(SANNTID_NEDE)).toBe(4)
    apne()
    await waitFor(() => expect(beskjeder(SANNTID_NEDE)).toBe(0))
    expect(almasVakt1()).toBeNull()
    expect(almaV1()).toBe('0')
  })

  it('merker det gamle mens en endret måned hentes, og en fjernet vakt står ikke som gjeldende etterpå', async () => {
    await alleFire()
    const alma = (await kalender(p, 'adminB', dag[0]!, dag[0]!)).oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag[0], revisjon: alma.revisjon, status: null }])])
    sperr()
    ring({ maned: iDag })
    ring({ maned: dag[0] })
    await waitFor(() => expect(beskjeder(HENTER_ENDRINGER)).toBe(4))
    // Det gamle står bare merket mens det hentes.
    expect(almasVakt1()).not.toBeNull()
    apne()
    await waitFor(() => expect(beskjeder(HENTER_ENDRINGER)).toBe(0))
    expect(almasVakt1()).toBeNull()
    expect(almaV1()).toBe('0')
  })

  it('viser ingenting av det gamle mens grunnlaget hentes på nytt etter at det ringer', async () => {
    await alleFire()
    sperr()
    ring()
    expect(almasVakt1()).toBeNull()
    expect(document.querySelector('.minevakter__uke')).toBeNull()
    expect(document.querySelector('.minevakter__tall table')).toBeNull()
    expect(document.querySelector('.dagen__innhold, .dagen__tom')).toBeNull()
    apne()
    await waitFor(() => expect(almasVakt1()).not.toBeNull())
    expect(document.querySelector('.minevakter__tall table')).not.toBeNull()
  })
})

describe('veien fra forsiden til en oppgave etter det første året', () => {
  it('viser «Alle mine vakter» også når det neste året er tomt, og fanen når oppgaven', async () => {
    const om400 = arbeidsdag(addDays(iDag, 400))
    await operativt(['Alma Berg', om400, S_ID.training])
    await vis('vanligB', <Minevakterpanel fagmiljo={fagmiljo} tittel="Mine vakter" ikon="kalender" />, () => document.querySelector('.oppsummering__tom'))
    const ettAr = addDays(iDag, MINE_DAGER - 1)
    expect(document.querySelector('.oppsummering__tom')?.textContent).toBe(`Ingen publiserte vakter eller oppgaver til og med ${dato.dagMnd(ettAr)} ${ettAr.slice(0, 4)}.`)
    expect(screen.getByRole('link', { name: 'Alle mine vakter' }).getAttribute('href')).toBe('#/kalender/mine')

    const g = lesGrunnlag(await grunnlag(p, 'vanligB'))
    await vis('vanligB', <Minevakterside fagmiljo={fagmiljo} grunnlag={g} hentPaNytt={async () => true} />, () => document.querySelector('.minevakter__videre'))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Vis et år til' }))
    await waitFor(() => expect(document.querySelector(`.minevakter__uke a.hendelse[href="#/kalender/dag/${om400}"]`)).not.toBeNull())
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
