// @vitest-environment jsdom
/**
 * Personalpanelene på forsiden og fanen «Mine vakter» (P5, #638) mot den
 * ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - «Dagen i dag» viser bare den publiserte planen, også for
 *   vaktplanansvarlige: kladden hentes aldri, og en tom plass etter den
 *   publiserte planen er «Ikke publisert», ikke «Udekket» (A-NY-09, K-UI-4).
 * - Datopilene, «I dag» og «I kalenderen» til dagen i dagsvisningen.
 * - Feiler en ny henting, vises feilen, ikke det som var hentet før; uten
 *   kalenderen (`P0002`) vises ingenting (K-SKJ-2).
 * - «Mine vakter» viser bare egne publiserte vakter og oppgaver, med lenke
 *   til dagen, på forsiden de tre neste og i fanen alle uke for uke (A-NY-10).
 * - En dag åpnet fra en lenke vises i dagsvisningen uten å endre visningen
 *   brukeren har lagret.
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

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'adminB' as string,
  kall: [] as string[],
  /** Funksjoner som feiler én gang, som et brudd i nettverket. */
  feilEnGang: new Set<string>(),
  /** Funksjoner som svarer at kalenderen ikke finnes. */
  finnesIkke: new Set<string>(),
  /** Visningsvalget på kontoen, og det som er lagret av det. */
  innstilling: null as unknown,
  lagret: [] as unknown[],
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push(funksjon)
      if (t.feilEnGang.delete(funksjon)) return { data: null, error: { code: '08006', message: 'Nettverksfeil i testen.' } }
      if (t.finnesIkke.has(funksjon)) return { data: null, error: { code: 'P0002', message: 'Finnes ikke.' } }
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
// «Varsler» nederst i «Mine vakter» (P6) hører til den innloggede.
vi.mock('../../auth/okt', async (original) => ({ ...(await original<typeof import('../../auth/okt')>()), useProfil: () => ({ id: t.bruker }) }))
vi.mock('../../gruppechat/dorklokke', () => ({ lagAbonner: () => () => () => {} }))

const { Dagenidag } = await import('../../personal/forside/Dagenidag')
const { Minevakterpanel, Minevakterside, minehendelser, mineTidsrom, MINE_DAGER, MINE_MAKS_DAGER } = await import('../../personal/mine/Minevakter')
const { lesbarplan } = await import('../../personal/forside/plan')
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
const plass = (navn: string) => [...document.querySelectorAll<HTMLElement>('.dagen__plass')].filter((el) => el.querySelector('.dagen__plasstype')?.textContent === navn)

describe('Dagen i dag på forsiden', () => {
  it('er registrert øverst på forsiden for dem som har personalfunksjonen, og Mine vakter blant panelene', () => {
    expect(REGISTRERTE_MODULER.personal_dagen).toMatchObject({ funksjon: 'personal', plass: 'topp', standard: true })
    expect(REGISTRERTE_MODULER.personal_mine_vakter).toMatchObject({ funksjon: 'personal', standard: true })
    expect('plass' in REGISTRERTE_MODULER.personal_mine_vakter).toBe(false)
  })

  it('viser bare den publiserte planen, også for vaktplanansvarlig: kladden hentes aldri, og en upublisert plass er ikke udekket', async () => {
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
    expect(plass('Vakt 2').every((el) => el.hasAttribute('data-udekket') && !el.hasAttribute('data-upublisert'))).toBe(true)
    expect(screen.getAllByText('Udekket').length).toBeGreaterThan(0)
    // Alma står én gang: i plassen, ikke også blant medarbeiderne.
    expect([...document.querySelectorAll('.dagen__personnavn')].map((el) => el.textContent)).not.toContain('Alma Berg')

    await tilDag(dag[1]!)
    const v1 = plass('Vakt 1')
    expect(v1.length).toBeGreaterThan(0)
    expect(v1.every((el) => el.hasAttribute('data-upublisert') && !el.hasAttribute('data-udekket'))).toBe(true)
    expect(v1.some((el) => el.textContent?.includes('Maja Holte'))).toBe(false)
    expect(screen.queryByText('Udekket')).toBeNull()
    expect(t.kall).not.toContain('personal_kladd')
  })

  it('blar med like piler, går tilbake med «I dag» og lenker til dagen i kalenderen', async () => {
    await dagen('vanligB')
    const u = userEvent.setup()
    const lenke = () => screen.getByRole('link', { name: 'I kalenderen' }).getAttribute('href')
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
  it('tidsrommet går fra i dag til det publiserte, minst og høyst så langt', () => {
    const d = '2026-12-01'
    expect(mineTidsrom({ iDag: d, publisertTil: null })).toEqual({ fra: d, til: addDays(d, MINE_DAGER) })
    expect(mineTidsrom({ iDag: d, publisertTil: addDays(d, 10) }).til).toBe(addDays(d, MINE_DAGER))
    expect(mineTidsrom({ iDag: d, publisertTil: addDays(d, 120) }).til).toBe(addDays(d, 120))
    expect(mineTidsrom({ iDag: d, publisertTil: addDays(d, 900) }).til).toBe(addDays(d, MINE_MAKS_DAGER))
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
    // Fanen bruker grunnlaget kalenderen alt har hentet.
    expect(t.kall).not.toContain('personal_grunnlag')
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
    await vis('vanligB', <Minevakterside fagmiljo={fagmiljo} grunnlag={lesGrunnlag(await grunnlag(p, 'vanligB'))} hentPaNytt={async () => true} />, () => document.querySelector('.minevakter__tall table, .minevakter__tall .oppsummering__tom'))
    fireEvent.change(screen.getByRole('slider', { name: 'Tidsrom' }), { target: { value: '2' } })
    const fra = screen.getByLabelText('Fra') as HTMLInputElement
    const til = screen.getByLabelText('Til') as HTMLInputElement
    expect(fra.value).not.toBe('')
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
