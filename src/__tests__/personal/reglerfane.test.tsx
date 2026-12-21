// @vitest-environment jsdom
/**
 * Fanen Regler (P4e, #643, docs/personal.md §8.6, A-REG-01–06, A-STA-06,
 * A-NY-15, A-NY-19, K-KON-3/4) i appen, mot databasen bygd av migrasjonene og
 * bare syntetiske medarbeidere i Sandkasse:
 *
 * - statuskatalogen står skrivebeskyttet med vaktfritaket, og de avanserte
 *   valgene er skjult til de åpnes;
 * - en endret bemanning viser virkningen fra i dag og minst 365 dager frem,
 *   eller til den siste registreringen, hentet i tidsrom kalenderen tar imot,
 *   før noe lagres; lagringen gir en ny versjon fra i dag og endrer ingen
 *   registrering;
 * - et ugyldig utkast gir domenets feil, og ingenting sendes;
 * - har en annen lagret imens, avviser databasen lagringen, og utkastet
 *   forkastes med en melding (A-REG-05);
 * - et forslag i kladden blir foreldet, og virkningen sier fra;
 * - virkningen skjules med en gang dørklokken ringer, forbindelsen til den
 *   brytes eller en versjonskonflikt avvises, og ingenting kan lagres før den
 *   er regnet ut på nytt (også ved gjenoppkobling uten ringing, og når et
 *   eldre svar kommer sist);
 * - dialogen kan ikke lukkes mens lagringen pågår, og etter lagringen vises
 *   ikke de gamle reglene som gjeldende før de nye er hentet;
 * - et «Legg til»-valg følger ikke med til et nytt utkast eller en ny versjon,
 *   og overskriver aldri et behov som finnes;
 * - bare den som kan endre reglene, får lese hvor langt kalenderen går og
 *   lagre: ikke vaktplanansvarlig, kollega, systemarkitekt uten medlemskap,
 *   et annet fagmiljø eller «Vis som» med en lavere rolle (K-TIL-3).
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { allocationSettings, defaultRuleSet, STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { arbeidsdagFra } from './arbeidsdager'
import type { CoverageChange } from '@delt/personal/commands'
import type { RuleSet } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, migrasjon, settPublisertTil, ALT_PUBLISERT, syntetiskFagmiljo, type Personaldatabase } from './database'
import { nullstillMellomlageret } from '../hjelp/mellomlager'
import { sporVedUtlasting } from '../hjelp/utlasting'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'arkitektB' as string,
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  /** Gjøres én gang, før det `nr`-te kallet til `funksjon`: en endring mellom to av fanens kall. */
  foer: null as null | { funksjon: string; nr: number; gjor: () => Promise<unknown> },
  ringer: [] as ((hendelse: unknown) => void)[],
  /** Kanalenes status: testen bryter og gjenoppretter forbindelsen selv med `forbindelse()`. */
  status: [] as ((status: string) => void)[],
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push({ funksjon, argumenter })
      const foer = t.foer
      if (foer?.funksjon === funksjon && t.kall.filter((k) => k.funksjon === funksjon).length === foer.nr) {
        t.foer = null
        await foer.gjor()
      }
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
    // Kalenderen dørklokken hører til, vises bare når fanen forsvinner; ingen ringinger i testen.
    // Dørklokken: testen ringer selv med `ring()`.
    channel: () => {
      const kanal = {
        on: (_slag: string, _filter: unknown, vedHendelse: (h: unknown) => void) => (t.ringer.push(vedHendelse), kanal),
        subscribe: (vedStatus?: (status: string) => void) => (vedStatus && t.status.push(vedStatus), kanal),
      }
      return kanal
    },
    removeChannel: async () => undefined,
    auth: { getSession: async () => ({ data: { session: { access_token: (await import('./database')).testtoken(t.bruker) } } }) },
  }),
}))

const { Personalside } = await import('../../personal/Personalside')
const { behandleFordeling } = await import('../../personal/fordeling/endepunkt')
const { lagForslag } = await import('../../personal/kalender/kladd')
const { erEndret, leggTilBehov, settRollevekt, tidsrom } = await import('../../personal/regler/modell')
const { BELASTNING_FORKLARING, FORDELINGSVALG } = await import('../../personal/regler/konsekvens')
const { dato } = await import('../../personal/kalender/visning')
const { MAKS_RADER } = await import('../../personal/regler/Dekning')
const { GJENNOMGANG } = await import('../../personal/regler/Virkning')
const { glemBildet, oppdaterOgTaVare } = await import('../../oppdatering/bevaring')

let p: Personaldatabase
let iDag: string
let fagmiljo: Fagmiljoreferanse
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const VIRKNING = 'select public.personal_virkningsgrunnlag($1)'
const LAGRE = 'select public.personal_lagre_regler($1, $2, $3, $4)'
const siste = async (person: string, f: string) => (await p.kall<{ siste: string | null }>(person, VIRKNING, [f])).siste
const ENHET = { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }

/** Den n-te mandagen fra i dag som ikke er helligdag. */
function mandag(n: number): string {
  let d = iDag
  let funnet = -1
  for (;;) {
    if (weekdayIndex(d) === 0 && !holidaysForYear(Number(d.slice(0, 4))).has(d) && ++funnet === n) return d
    d = addDays(d, 1)
  }
}

beforeAll(async () => {
  // «Avanserte valg» ruller seg inn i vinduet når den er åpnet; jsdom har ikke rullingen.
  Element.prototype.scrollIntoView ??= function () {}
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // Serverendepunktet for forslaget kjøres i prosessen, mot testdatabasen.
  vi.stubGlobal('fetch', async (adresse: string, init?: RequestInit) => behandleFordeling(new Request(`http://lokal${adresse}`, init), {}, fordelingsoppsett(p)))
  p = await byggPersonaldatabase()
  t.p = p
  fagmiljo = { id: p.S, nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'sandkasse' } as Fagmiljoreferanse
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await settPublisertTil(p, ALT_PUBLISERT)
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  await nullstillMellomlageret()
  t.bruker = 'arkitektB'
  t.kall = []
  t.foer = null
  t.ringer = []
  t.status = []
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

const kallTil = (funksjon: string) => t.kall.filter((k) => k.funksjon === funksjon).map((k) => k.argumenter)
/** Tabellen i virkningen med endret behov, udekkede plasser og overskudd. */
const DEKNING = 'Endret behov og dekning'
/** Cellene etter datoen i radene for dagen i en tabell i virkningen. */
const raderPa = (tabell: HTMLElement, dag: string) =>
  within(tabell)
    .getAllByRole('row')
    .map((r) => within(r).queryAllByRole('cell').map((c) => c.textContent))
    .filter((celler) => celler[0] === dato.kort(dag))
    .map((celler) => celler.slice(1))
/** Teksten i et element med mellomrommene samlet. */
const tekst = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()
const endringene = (dialog: HTMLElement) => within(within(dialog).getByRole('region', { name: 'Endringene' })).getAllByRole('listitem').map(tekst)
const versjoner = async () => (await grunnlag(p, 'arkitektB')).regelsett as unknown as RuleSet[]

/** Lagrer en ny versjon av oppsettet direkte, som en annen lokal administrator. */
const lagreEnAnnenVersjon = async (endre: (r: Omit<RuleSet, 'version' | 'effectiveFrom'>) => Omit<RuleSet, 'version' | 'effectiveFrom'> = (r) => r) => {
  const gjeldende = (await versjoner()).at(-1)!
  const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
  await p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [p.S, JSON.stringify({ enhet: ENHET, regler: endre(regler) }), gjeldende.version])
}

async function visFanen() {
  render(<Personalside fagmiljo={fagmiljo} fane="regler" onGaaTil={vi.fn()} onLukk={vi.fn()} onFinnesIkke={vi.fn()} />)
  return screen.findByRole('table', { name: 'Statuser' })
}

describe('fanen Regler', () => {
  it('viser statuskatalogen skrivebeskyttet med vaktfritaket, og skjuler de avanserte valgene', async () => {
    const katalog = await visFanen()
    const rad = (navn: string) => within(katalog).getByRole('rowheader', { name: new RegExp(navn) }).closest('tr')!
    expect(within(katalog).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Status', 'Gruppe', 'Vaktfritak'])
    expect(within(rad('Ferie')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Fraværende', 'Alltid'])
    expect(within(rad('Borte')).getAllByRole('cell').at(-1)!.textContent).toBe('Når administrator gir det')
    expect(within(rad('Vakt 1')).getAllByRole('cell').at(-1)!.textContent).toBe('Nei')
    // Ingenting i katalogen kan endres her (A-STA-06).
    expect(katalog.querySelectorAll('input, select, button')).toHaveLength(0)
    // Bemanningen og rollevekten står fremme; belastningen og vektene bak «Avanserte valg» (A-NY-15).
    expect(screen.getByRole('checkbox', { name: 'Vakt 1 på mandag' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })).toBeTruthy()
    expect(screen.getByText('Avanserte valg').closest('details')!.open).toBe(false)
    // Lørdag er ikke arbeidsdag: ingen avkrysning.
    expect(screen.queryByRole('checkbox', { name: 'Vakt 1 på lørdag' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    // Statusene kan ikke endres her, og fanen sier hvordan de endres (P7c).
    expect(screen.getByText('Disse reglene kan ikke endres her. Kontakt systemarkitekten hvis du ønsker å endre dem.')).toBeTruthy()
    // Bemanningen er ja/nei per dag: ingen «Antall per dag» over avkrysningene.
    expect(screen.queryByText(/Antall per dag/)).toBeNull()
    expect(screen.getByText('Kryss av dagene statusen skal bemannes. Bare disse fordeles automatisk.')).toBeTruthy()
  })

  it('viser rollevekt bare for stillingene medarbeiderne i fagmiljøet har, ikke hele stillingslisten (P7c)', async () => {
    const g = await grunnlag(p, 'arkitektB')
    // Appen har flere stillinger enn de to medarbeiderne i Sandkasse har.
    expect(g.kategorier.length).toBeGreaterThan(2)
    await visFanen()
    const tabell = screen.getByRole('table', { name: 'Rollevekt' })
    expect(within(tabell).getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['LIS', 'Overlege'])
    expect(screen.queryByText(/mangler stilling/)).toBeNull()
  })

  it('gir hvert avanserte valg et info-ikon med en kort forklaring, og holder valgene sammenfoldet (P7c)', async () => {
    await visFanen()
    const avansert = screen.getByText('Avanserte valg').closest('details')!
    expect(avansert.open).toBe(false)
    await userEvent.click(screen.getByText('Avanserte valg'))
    const forklaring = (knapp: HTMLElement) => document.getElementById(knapp.getAttribute('aria-describedby')!)!.textContent
    for (const { navn, forklaring: tekst } of FORDELINGSVALG) {
      const knapp = within(avansert).getByRole('button', { name: `Om ${navn.toLowerCase()}` })
      // En knapp: tastatur og trykk når den, og forklaringen er knyttet til den for skjermlesere.
      expect(knapp.tagName).toBe('BUTTON')
      expect(forklaring(knapp)).toBe(tekst)
    }
    for (const vakt of ['Vakt 1', 'Vakt 2']) expect(forklaring(within(avansert).getByRole('button', { name: `Om belastning for ${vakt}` }))).toBe(BELASTNING_FORKLARING)
  })

  /** Datoene i virkningen der antallet udekkede plasser endres. */
  const udekkedeDatoer = (dialog: HTMLElement) =>
    within(within(dialog).getByRole('table', { name: DEKNING }))
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell'))
      .filter((celler) => celler[3]!.textContent!.includes('→'))
      .map((celler) => celler[0]!.textContent)

  // Kjøres før lagringen i neste test, mens Vakt 2 fortsatt har behov på mandager.
  it('viser alle konsekvensene før lagring, også et nytt overskudd etter de første 50 radene', async () => {
    // Alma har en gyldig, publisert Vakt 2 på den 61. mandagen; uten vakt 2 på mandager blir den et overskudd.
    const sen = mandag(60)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: sen, revisjon: null, status: S_ID.duty2 }])])
    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog')
    const dekning = await within(dialog).findByRole('table', { name: DEKNING })
    const antall = Number(within(dialog).getByRole('heading', { name: new RegExp(`^${DEKNING}: `) }).textContent!.split(': ')[1])
    expect(antall).toBeGreaterThan(MAKS_RADER)
    // Oppsummeringen sier straks at det kommer et overskudd, og hvilken dag.
    const oppsummering = within(within(dialog).getByRole('list', { name: 'Oppsummering av dekningen' })).getAllByRole('listitem').map((x) => x.textContent)
    expect(oppsummering).toContain(`Mer overskudd: 1 dag, første ${dato.kort(sen)}`)
    expect(oppsummering.find((x) => x!.startsWith('Færre udekkede plasser'))).toMatch(new RegExp(`^Færre udekkede plasser: ${antall - 1} dager, første ${dato.kort(mandag(0))}`))
    // De første radene vises; «Vis alle» viser resten, med dagen og verdiene før og etter, uten å lagre.
    expect(within(dekning).getAllByRole('row')).toHaveLength(MAKS_RADER + 1)
    expect(raderPa(dekning, sen)).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: `Vis alle ${antall} i ${DEKNING}` }))
    expect(within(dekning).getAllByRole('row')).toHaveLength(antall + 1)
    expect(raderPa(dekning, sen)).toEqual([['Vakt 2', '1 → 0', '0', '0 → 1']])
    await userEvent.click(within(dialog).getByRole('button', { name: `Vis færre i ${DEKNING}` }))
    expect(within(dekning).getAllByRole('row')).toHaveLength(MAKS_RADER + 1)
    expect(kallTil('personal_lagre_regler')).toEqual([])
  })

  it('viser virkningen fra i dag til den siste registreringen før lagring, og lagrer en ny versjon fra i dag uten å endre registreringene', async () => {
    const vakt = mandag(1)
    const ferie = addDays(iDag, 500)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: vakt, revisjon: null, status: S_ID.duty2 }])])
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Noor Aasen'), dato: ferie, revisjon: null, status: S_ID.vacation }])])
    const for_ = await versjoner()
    const registreringer = (await kalender(p, 'arkitektB', iDag, addDays(iDag, 400))).oppforinger

    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }))
    const lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    await userEvent.click(within(lagring).getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog')
    const dekning = await within(dialog).findByRole('table', { name: DEKNING })
    // Kalenderen er hentet fra i dag til den siste registreringen, i tidsrom på høyst 400 dager.
    // Stempelet for grunnlaget er lest før og etter, og var det samme.
    expect(kallTil('personal_virkningsgrunnlag')).toEqual([{ fagmiljo: p.S }, { fagmiljo: p.S }])
    expect(kallTil('personal_kalender')).toEqual(tidsrom(iDag, ferie).map((x) => ({ fagmiljo: p.S, ...x })))
    expect(kallTil('personal_kalender')).toHaveLength(2)
    // Den tekniske kontrollhorisonten vises ikke som en forklaring (P7c).
    expect(within(dialog).queryByText(/Vurdert til og med/)).toBeNull()
    // Én rad per dag: den første mandagen uten vakt 2 får én plass mindre å dekke,
    // og Almas vakt står og er gyldig, men er nå et overskudd. Ingen registrering blir ugyldig.
    expect(within(dekning).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Dato', 'Status', 'Behov', 'Udekket', 'Overskudd'])
    expect(raderPa(dekning, mandag(0))).toEqual([['Vakt 2', '1 → 0', '1 → 0', '0']])
    expect(raderPa(dekning, vakt)).toEqual([['Vakt 2', '1 → 0', '0', '0 → 1']])
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(vakt))
    expect(within(dialog).queryByRole('table', { name: 'Blir ugyldige' })).toBeNull()
    expect(kallTil('personal_lagre_regler')).toEqual([])

    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er lagret og gjelder fra i dag.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [lagret] = kallTil('personal_lagre_regler') as [{ oppsett: { enhet: unknown; regler: Record<string, unknown> }; forventet_versjon: number; forventet_stempel: string }]
    expect(lagret.forventet_versjon).toBe(for_.at(-1)!.version)
    expect(Object.keys(lagret.oppsett.regler)).not.toContain('version')
    expect(Object.keys(lagret.oppsett.regler)).not.toContain('effectiveFrom')
    const etter = await versjoner()
    expect(etter).toHaveLength(for_.length + 1)
    expect(etter.at(-1)).toMatchObject({ effectiveFrom: iDag })
    expect(etter.at(-1)!.staffing.find((s) => s.statusId === S_ID.duty2)!.perWeekday[0]).toBe(0)
    // Ingen registrering er endret eller fjernet (A-REG-04).
    expect((await kalender(p, 'arkitektB', iDag, addDays(iDag, 400))).oppforinger).toEqual(registreringer)
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
  })

  /** Alma tar Vakt 2 på dagen, slik en vaktplanansvarlig gjør i kalenderen. */
  const vakt2 = (dag: string) => p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag, revisjon: null, status: S_ID.duty2 }])])
  async function apneVirkningen() {
    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('table', { name: DEKNING })
    return dialog
  }
  /** Dørklokken ringer for en endring i måneden dagen hører til. */
  const ring = (dag: string) => {
    for (const r of t.ringer) r({ new: { fagmiljo_id: p.S, slag: 'kalender', maned: `${dag.slice(0, 7)}-01`, siste_endring: Date.now() } })
  }
  /** Forbindelsen til dørklokken brytes (`CHANNEL_ERROR`) eller er oppe (`SUBSCRIBED`). */
  const forbindelse = (status: 'CHANNEL_ERROR' | 'SUBSCRIBED') => act(() => t.status.forEach((s) => s(status)))
  /** Holder det neste kallet til `funksjon` igjen til `slipp` kalles; `feil` gjør at det avvises. */
  function holdNeste(funksjon: string, feil?: Error) {
    let slipp!: () => void
    const venter = new Promise<void>((r) => (slipp = r))
    t.foer = { funksjon, nr: kallTil(funksjon).length + 1, gjor: () => venter.then(() => (feil ? Promise.reject(feil) : undefined)) }
    return () => slipp()
  }
  /** Ingen virkning vises, og ingenting kan lagres. */
  const sperret = (dialog: HTMLElement) => {
    expect(within(dialog).queryByRole('table', { name: DEKNING })).toBeNull()
    expect((within(dialog).getByRole('button', { name: 'Lagre' }) as HTMLButtonElement).disabled).toBe(true)
  }

  it('leser grunnlaget på nytt når kalenderen endres mellom kallene, i begge rekkefølger', async () => {
    // Etter kallet før kalenderen: Almas vakt kommer med, og stempelet etter er et annet.
    t.foer = { funksjon: 'personal_kalender', nr: 1, gjor: () => vakt2(mandag(3)) }
    let dialog = await apneVirkningen()
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(3)))
    expect(udekkedeDatoer(dialog)).toContain(dato.kort(mandag(2)))
    expect(kallTil('personal_virkningsgrunnlag')).toHaveLength(4)
    cleanup()
    t.kall = []
    sessionStorage.clear()
    // Etter kalenderen, før stempelet leses igjen: det som ble hentet, brukes ikke.
    t.foer = { funksjon: 'personal_virkningsgrunnlag', nr: 2, gjor: () => vakt2(mandag(4)) }
    dialog = await apneVirkningen()
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(4)))
    expect(kallTil('personal_virkningsgrunnlag')).toHaveLength(4)
    expect(kallTil('personal_lagre_regler')).toEqual([])
  })

  it('viser den nye virkningen før noe lagres når kalenderen endres mens den står åpen', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    expect(udekkedeDatoer(dialog)).toContain(dato.kort(mandag(5)))
    await vakt2(mandag(5))
    // Den nye hentingen holdes igjen: imens vises ingen virkning, og ingenting kan lagres.
    let slipp!: () => void
    t.foer = { funksjon: 'personal_virkningsgrunnlag', nr: kallTil('personal_virkningsgrunnlag').length + 1, gjor: () => new Promise<void>((r) => (slipp = r)) }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await within(dialog).findByText('Kalenderen er endret. Konsekvensene regnes ut på nytt …')).toBeTruthy()
    expect(within(dialog).queryByRole('table', { name: DEKNING })).toBeNull()
    expect((within(dialog).getByRole('button', { name: 'Lagre' }) as HTMLButtonElement).disabled).toBe(true)
    slipp()
    // Databasen avviste lagringen, og den nye virkningen er hentet; ingenting er lagret.
    expect(await within(dialog).findByText('Kalenderen ble endret mens du så på gjennomgangen. Dette er konsekvensene slik de er nå.')).toBeTruthy()
    await within(dialog).findByRole('table', { name: DEKNING })
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(5)))
    expect(await versjoner()).toHaveLength(for_.length)
    const [avvist, godtatt] = kallTil('personal_lagre_regler') as { forventet_stempel: string }[]
    expect(godtatt).toBeUndefined()
    // Med den nye virkningen kan det lagres.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await screen.findByText('Reglene er lagret og gjelder fra i dag.')
    expect(await versjoner()).toHaveLength(for_.length + 1)
    expect((kallTil('personal_lagre_regler') as { forventet_stempel: string }[])[1]!.forventet_stempel).not.toBe(avvist!.forventet_stempel)
  })

  it('regner ut virkningen på nytt når dørklokken ringer, og når dagen skifter mens den står åpen', async () => {
    const dialog = await apneVirkningen()
    const for_ = kallTil('personal_virkningsgrunnlag').length
    await vakt2(mandag(6))
    for (const ring of t.ringer) ring({ new: { fagmiljo_id: p.S, slag: 'kalender', maned: `${mandag(6).slice(0, 7)}-01`, siste_endring: Date.now() } })
    expect(await within(dialog).findByText('Kalenderen ble endret mens du så på gjennomgangen. Dette er konsekvensene slik de er nå.')).toBeTruthy()
    await waitFor(() => expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(6))))
    expect(kallTil('personal_virkningsgrunnlag').length).toBeGreaterThanOrEqual(for_ + 2)
    // Ny dag: virkningen hentes på nytt, én gang, og kan bekreftes og lagres.
    const forDagen = kallTil('personal_virkningsgrunnlag').length
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(Date.now() + 86_400_000))
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(kallTil('personal_virkningsgrunnlag').length).toBeGreaterThan(forDagen))
      await within(dialog).findByRole('table', { name: DEKNING })
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((r) => setTimeout(r, 100))
      const etter = kallTil('personal_virkningsgrunnlag').length
      expect(etter - forDagen).toBeLessThanOrEqual(4)
      // Den nye dagen gjelder også i databasen her (PGlite følger klokken): virkningen fra den kan bekreftes.
      // Den lagres ikke, så de neste testene har dagen i dag.
      await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Lagre' }) as HTMLButtonElement).disabled).toBe(false))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Tilbake' }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('skjuler virkningen med en gang dørklokken ringer, og viser bare den siste ved flere raske ringinger med forsinket svar', async () => {
    const dialog = await apneVirkningen()
    expect(udekkedeDatoer(dialog)).toContain(dato.kort(mandag(10)))
    const slipp = holdNeste('personal_virkningsgrunnlag')
    const for_ = kallTil('personal_virkningsgrunnlag').length
    act(() => {
      ring(mandag(10))
      ring(mandag(10))
    })
    // Før noe er hentet: den gamle virkningen står ikke som gjeldende.
    sperret(dialog)
    expect(within(dialog).getByText('Kalenderen er endret. Konsekvensene regnes ut på nytt …')).toBeTruthy()
    // Den første hentingen står og venter; imens endres kalenderen og det ringer igjen.
    await waitFor(() => expect(kallTil('personal_virkningsgrunnlag').length).toBe(for_ + 1))
    await vakt2(mandag(10))
    act(() => ring(mandag(10)))
    sperret(dialog)
    // Den andre hentingen gir den nye virkningen; svaret på den første, som kommer etter, brukes ikke.
    await within(dialog).findByRole('table', { name: DEKNING })
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(10)))
    slipp()
    await waitFor(() => expect(kallTil('personal_virkningsgrunnlag').length - for_).toBe(4))
    await new Promise((r) => setTimeout(r, 400))
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(10)))
    // Ringingene ble samlet: to hentinger, hver med stempelet før og etter.
    expect(kallTil('personal_virkningsgrunnlag').length - for_).toBe(4)
    expect(kallTil('personal_lagre_regler')).toEqual([])
  })

  it('skjuler virkningen når forbindelsen brytes, og regner den ut på nytt når den er tilbake, uten at det har ringt', async () => {
    const dialog = await apneVirkningen()
    await forbindelse('SUBSCRIBED')
    await within(dialog).findByRole('table', { name: DEKNING })
    expect(udekkedeDatoer(dialog)).toContain(dato.kort(mandag(9)))
    await forbindelse('CHANNEL_ERROR')
    sperret(dialog)
    expect(within(dialog).getByText('Forbindelsen til kalenderen er brutt. Konsekvensene vises igjen når den er tilbake.')).toBeTruthy()
    // En endring mens forbindelsen er nede, ringer ikke.
    await vakt2(mandag(9))
    await new Promise((r) => setTimeout(r, 50))
    sperret(dialog)
    const slipp = holdNeste('personal_virkningsgrunnlag')
    await forbindelse('SUBSCRIBED')
    expect(within(dialog).getByText('Forbindelsen til kalenderen er tilbake. Konsekvensene regnes ut på nytt …')).toBeTruthy()
    sperret(dialog)
    slipp()
    expect(await within(dialog).findByText('Forbindelsen til kalenderen var brutt. Dette er konsekvensene slik de er nå.')).toBeTruthy()
    expect(udekkedeDatoer(dialog)).not.toContain(dato.kort(mandag(9)))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tilbake' }))
    expect(kallTil('personal_lagre_regler')).toEqual([])
  })

  it('viser ikke virkningen igjen når tilgangen er borte etter et brudd i forbindelsen, og fanen forsvinner', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    await forbindelse('CHANNEL_ERROR')
    await p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner'])
    try {
      await forbindelse('SUBSCRIBED')
      sperret(dialog)
      await waitFor(() => expect(screen.queryByRole('table', { name: 'Statuser' })).toBeNull())
      expect(screen.queryByRole('table', { name: DEKNING })).toBeNull()
    } finally {
      await p.kall('arkitektB', 'select public.personal_vis_som($1, null, null)', [p.S])
    }
    expect(kallTil('personal_lagre_regler')).toEqual([])
    expect(await versjoner()).toHaveLength(for_.length)
  })

  it('sperrer Lagre etter en versjonskonflikt mens siden henter den nye versjonen, og forkaster utkastet når den er hentet (A-REG-05)', async () => {
    const dialog = await apneVirkningen()
    await lagreEnAnnenVersjon((r) => ({ ...r, allocation: { ...r.allocation, spacing: 6 } }) as typeof r)
    const slipp = holdNeste('personal_grunnlag')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await within(dialog).findByText('En annen har lagret nye regler imens. Utkastet forkastes når de er hentet.')).toBeTruthy()
    sperret(dialog)
    await new Promise((r) => setTimeout(r, 400))
    sperret(dialog)
    slipp()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    expect(kallTil('personal_lagre_regler')).toHaveLength(1)
  })

  it('holder Lagre sperret etter en versjonskonflikt når siden ikke kan hente den nye versjonen', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    await lagreEnAnnenVersjon()
    const slipp = holdNeste('personal_grunnlag', new Error('Forbindelsen er brutt i testen'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await within(dialog).findByText('En annen har lagret nye regler imens. Utkastet forkastes når de er hentet.')
    slipp()
    await new Promise((r) => setTimeout(r, 400))
    // Siden låser seg, eller dialogen står sperret: ingen virkning og ingen lagring.
    expect(screen.queryByRole('table', { name: DEKNING })).toBeNull()
    const lagre = screen.queryByRole('button', { name: 'Lagre' }) as HTMLButtonElement | null
    if (lagre) expect(lagre.disabled).toBe(true)
    // Heller ikke når det ringer.
    act(() => ring(mandag(2)))
    await new Promise((r) => setTimeout(r, 400))
    expect(screen.queryByRole('table', { name: DEKNING })).toBeNull()
    expect(kallTil('personal_lagre_regler')).toHaveLength(1)
    expect(await versjoner()).toHaveLength(for_.length + 1)
  })

  it('spør før fanen lukkes mens reglene er endret og ikke lagret, og ikke etter «Forkast» (#941)', async () => {
    await visFanen()
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }))
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Forkast endringer' }))
    expect(sporVedUtlasting()).toBe(false)
  })

  it('tar ikke med et «Legg til»-valg til et nytt utkast etter «Forkast»', async () => {
    await visFanen()
    const velg = () => screen.getByRole('combobox', { name: 'Status som skal bemannes' }) as HTMLSelectElement
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }))
    await userEvent.selectOptions(velg(), [...velg().options].find((o) => o.value)!.value)
    await userEvent.click(screen.getByRole('button', { name: 'Forkast endringer' }))
    expect(velg().value).toBe('')
    expect((screen.getByRole('button', { name: 'Legg til' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lar ikke et bevart «Legg til»-valg overskrive et behov en annen har lagt til', async () => {
    await visFanen()
    const velg = () => screen.getByRole('combobox', { name: 'Status som skal bemannes' }) as HTMLSelectElement
    const kandidat = [...velg().options].find((o) => o.value)!
    await userEvent.selectOptions(velg(), kandidat.value)
    // Valget overlever en oppdatering av appen.
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    await visFanen()
    expect(velg().value).toBe(kandidat.value)
    // En annen legger til behovet med egne tall og vekter.
    const deres = { statusId: kandidat.value, perWeekday: [1, 0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number, number], onHolidays: false, categoryWeights: { lis: 3 }, load: 2 }
    await lagreEnAnnenVersjon((r) => ({ ...r, staffing: [...r.staffing, deres] }))
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(Date.now() + 86_400_000))
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(screen.queryByRole('option', { name: kandidat.textContent! })).toBeNull())
    } finally {
      vi.useRealTimers()
    }
    // Ingen «Legg til» står med det gamle valget.
    const legg = screen.queryByRole('button', { name: 'Legg til' }) as HTMLButtonElement | null
    if (legg) expect(legg.disabled).toBe(true)
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    // Og domenet endrer aldri et behov som finnes.
    const gjeldende = (await versjoner()).at(-1)!
    expect(leggTilBehov(gjeldende, kandidat.value, [true, true, true, true, true, false, false])).toBe(gjeldende)
    expect(gjeldende.staffing.find((s) => s.statusId === kandidat.value)).toEqual(deres)
  })

  it('lar ikke dialogen lukkes mens lagringen pågår, og beholder utkastet når den avvises', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    const tilbake = () => within(dialog).getByRole('button', { name: 'Tilbake' }) as HTMLButtonElement
    const slipp = holdNeste('personal_lagre_regler', new Error('Forbindelsen er brutt i testen'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect(tilbake().disabled).toBe(true))
    // Ingen vei ut: Tilbake, Escape og lukkeknappen.
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lukk gjennomgangen' }))
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(dialog.hasAttribute('open')).toBe(true)
    slipp()
    // Avvist: dialogen kan lukkes igjen, og utkastet står.
    await waitFor(() => expect(tilbake().disabled).toBe(false))
    await userEvent.click(tilbake())
    expect(screen.getByRole('region', { name: 'Ulagrede endringer' })).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }) as HTMLInputElement).checked).toBe(false)
    expect(await versjoner()).toHaveLength(for_.length)
  })

  it('viser ikke de gamle reglene som gjeldende etter lagringen, mens de nye hentes', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    const slipp = holdNeste('personal_grunnlag')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er lagret. De nye reglene hentes …')).toBeTruthy()
    // Lagret, men ikke hentet: verken de gamle eller de nye verdiene står som gjeldende eller kan endres.
    expect(screen.queryByRole('checkbox', { name: 'Vakt 2 på mandag' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    expect(screen.queryByText('Reglene er lagret og gjelder fra i dag.')).toBeNull()
    expect(await versjoner()).toHaveLength(for_.length + 1)
    slipp()
    expect(await screen.findByText('Reglene er lagret og gjelder fra i dag.')).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }) as HTMLInputElement).checked).toBe(false)
    // Tilbake som før, så de neste testene har den vanlige bemanningen.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    await userEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }) as HTMLInputElement).checked).toBe(true))
  })

  it('viser ikke de gamle reglene etter lagringen når de nye ikke kan hentes, og viser de nye etter et nytt forsøk', async () => {
    const dialog = await apneVirkningen()
    const slipp = holdNeste('personal_grunnlag', new Error('Forbindelsen er brutt i testen'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    slipp()
    await screen.findByRole('button', { name: 'Prøv igjen' })
    expect(screen.queryByRole('checkbox', { name: 'Vakt 2 på mandag' })).toBeNull()
    expect(screen.queryByText('Reglene er lagret og gjelder fra i dag.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }) as HTMLInputElement).checked).toBe(false))
    // Tilbake som før.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    await userEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Lagre' }))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Vakt 2 på mandag' }) as HTMLInputElement).checked).toBe(true))
  })

  it('skjuler virkningen og henter siden på nytt når funksjonen er slått av (P0002)', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    const grunnlagFor = kallTil('personal_grunnlag').length
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'av', 'Av i testen')`, [p.S])
    try {
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
      await waitFor(() => expect(screen.queryByRole('table', { name: DEKNING })).toBeNull())
      await waitFor(() => expect(kallTil('personal_grunnlag').length).toBeGreaterThan(grunnlagFor))
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
    }
    expect(await versjoner()).toHaveLength(for_.length)
  })

  it('skjuler den forrige virkningen når den nye hentingen etter PT412 avvises (42501)', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    await vakt2(mandag(7))
    t.foer = {
      funksjon: 'personal_virkningsgrunnlag',
      nr: kallTil('personal_virkningsgrunnlag').length + 1,
      gjor: () => p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner']),
    }
    try {
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
      await waitFor(() => expect(screen.queryByRole('table', { name: DEKNING })).toBeNull())
      await waitFor(() => expect(screen.queryByRole('table', { name: 'Statuser' })).toBeNull())
      expect(await versjoner()).toHaveLength(for_.length)
      expect(kallTil('personal_lagre_regler')).toHaveLength(1)
    } finally {
      await p.kall('arkitektB', 'select public.personal_vis_som($1, null, null)', [p.S])
    }
  })

  it('forkaster feltteksten sammen med utkastet, også i fanen som står (uten ny innlasting)', async () => {
    await visFanen()
    const felt = () => screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }) as HTMLInputElement
    const forkastet = felt().value
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }))
    await userEvent.clear(felt())
    await userEvent.type(felt(), '3,')
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    await visFanen()
    // Teksten er tilbake uten fokus; «Forkast» tar den med utkastet.
    expect(felt().value).toBe('3,')
    expect(document.activeElement).not.toBe(felt())
    await userEvent.click(screen.getByRole('button', { name: 'Forkast endringer' }))
    expect(felt().value).toBe(forkastet)
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()

    // Det samme når en annen lagrer en ny versjon mens fanen står: teksten følger ikke med til den.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }))
    await userEvent.clear(felt())
    await userEvent.type(felt(), '4,')
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    await visFanen()
    expect(felt().value).toBe('4,')
    const gjeldende = (await versjoner()).at(-1)!
    const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
    await p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [p.S, JSON.stringify({ enhet: ENHET, regler }), gjeldende.version])
    // Siden henter grunnlaget på nytt (her ved et dagskifte), og utkastet er foreldet.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(Date.now() + 86_400_000))
      document.dispatchEvent(new Event('visibilitychange'))
      expect(await screen.findByText('Reglene er endret av noen andre siden du begynte. Her er de som gjelder nå.')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
    expect(felt().value).not.toBe('4,')
  })

  it('lagrer ingenting når rollen ikke lenger gir tilgang, og fanen forsvinner', async () => {
    const for_ = await versjoner()
    const dialog = await apneVirkningen()
    // I en annen fane velger den samme personen «Vis som» vaktplanansvarlig.
    await p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner'])
    try {
      await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
      await waitFor(() => expect(screen.queryByRole('table', { name: 'Statuser' })).toBeNull())
      expect(await versjoner()).toHaveLength(for_.length)
      expect(kallTil('personal_lagre_regler')).toHaveLength(1)
    } finally {
      await p.kall('arkitektB', 'select public.personal_vis_som($1, null, null)', [p.S])
    }
  })

  it('gir domenets feil for et ugyldig utkast, og sender ingenting', async () => {
    await visFanen()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '11')
    let lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    expect(within(lagring).getByRole('alert').textContent).toBe('Rollevekter må være tall mellom 0 og 10.')
    expect((within(lagring).getByRole('button', { name: 'Gjennomgå endringer' }) as HTMLButtonElement).disabled).toBe(true)
    // Komma er desimaltegn, og et tomt felt teller 1 (A-NY-19).
    await userEvent.clear(felt)
    await userEvent.type(felt, '2,5')
    expect(within(lagring).queryByRole('alert')).toBeNull()
    await userEvent.clear(felt)
    expect((felt as HTMLInputElement).placeholder).toBe('1')
    // De avanserte valgene: vektene i fordelingen og belastningen, med domenets grenser.
    await userEvent.click(screen.getByText('Avanserte valg'))
    const vekt = screen.getByRole('textbox', { name: 'Historisk utjevning' })
    await userEvent.clear(vekt)
    await userEvent.type(vekt, '150')
    // Utkastet var likt det gjeldende da rollevekten ble tømt, så linjen er ny.
    lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    expect(within(lagring).getByRole('alert').textContent).toBe('Vektene i vaktfordelingen må være tall mellom 0 og 100.')
    await userEvent.clear(vekt)
    await userEvent.type(vekt, '20')
    const belastning = screen.getByRole('textbox', { name: 'Belastning for Vakt 2' })
    await userEvent.clear(belastning)
    await userEvent.type(belastning, '0')
    expect(within(lagring).getByRole('alert').textContent).toBe('Belastning må være et tall mellom 0,1 og 10.')
    // Alle innstillingene i fordelingen kan stilles, også det korte vinduet og stabiliteten.
    expect(screen.getByRole('textbox', { name: 'Stabilitet ved ny fordeling' })).toBeTruthy()
    const vindu = screen.getByRole('textbox', { name: 'Det korte vinduet (dager)' })
    await userEvent.clear(vindu)
    await userEvent.type(vindu, '5')
    expect(within(lagring).getByRole('alert').textContent).toContain('Det korte vinduet må være mellom 7 og 120 dager.')
    expect(kallTil('personal_lagre_regler')).toEqual([])
    expect(kallTil('personal_virkningsgrunnlag')).toEqual([])
    expect(kallTil('personal_lagre_regler')).toEqual([])
  })

  it('tar vare på det som står i et tallfelt når appen oppdateres', async () => {
    await visFanen()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '2,')
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    await visFanen()
    expect((screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }) as HTMLInputElement).value).toBe('2,')
    // Har en annen lagret en ny versjon før appen er oppe igjen, står feltet som i den nye versjonen.
    await userEvent.clear(screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }), '3,')
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    const gjeldende = (await versjoner()).at(-1)!
    const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
    await p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [p.S, JSON.stringify({ enhet: ENHET, regler }), gjeldende.version])
    await visFanen()
    expect((screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }) as HTMLInputElement).value).not.toBe('3,')
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
  })

  it('henter oppsettet med den nye dagen når fanen står åpen over midnatt (K-DAT-4)', async () => {
    await visFanen()
    const for_ = kallTil('personal_grunnlag').length
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(Date.now() + 86_400_000))
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(kallTil('personal_grunnlag').length).toBe(for_ + 1))
      // Gir databasen fortsatt den gamle dagen, hentes det ikke om igjen og om igjen.
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((r) => setTimeout(r, 50))
      expect(kallTil('personal_grunnlag').length).toBe(for_ + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('forkaster utkastet når en annen har lagret imens (A-REG-05)', async () => {
    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }))
    const lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    await userEvent.click(within(lagring).getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('table', { name: DEKNING })

    // En annen lagrer en ny versjon mens virkningen står åpen.
    const for_ = await versjoner()
    const gjeldende = for_.at(-1)!
    const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
    await p.kall('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [
      p.S,
      JSON.stringify({ enhet: ENHET, regler: { ...regler, allocation: { ...regler.allocation, spacing: 7 } } }),
      gjeldende.version,
    ])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er endret av noen andre siden du begynte. Her er de som gjelder nå.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    expect((screen.getByRole('checkbox', { name: 'Vakt 1 på fredag' }) as HTMLInputElement).checked).toBe(true)
    // Bare den andres versjon er lagret.
    const etter = await versjoner()
    expect(etter).toHaveLength(for_.length + 1)
    expect(etter.at(-1)!.allocation?.spacing).toBe(7)
  })

  it('sier fra når et forslag i kladden blir foreldet', async () => {
    t.bruker = 'adminB'
    const fra = mandag(2)
    await lagForslag(p.S, { from: fra, to: addDays(fra, 4), mode: 'new' }, null)
    t.bruker = 'arkitektB'
    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på torsdag' }))
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Forslaget i Vaktfordeling er beregnet med de gamle reglene og må beregnes på nytt etter lagringen.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await screen.findByText('Reglene er lagret og gjelder fra i dag.')
    const kladd = (await p.kall<{ kladd: { forslag: { foreldet: boolean } } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
    expect(kladd.forslag.foreldet).toBe(true)
  })
})

describe('gjennomgangen av endringene (P7c)', () => {
  it('lagrer ingenting før gjennomgangen, og forklarer en endret rollevekt med forventet fordeling før og etter som prognose', async () => {
    const for_ = await versjoner()
    const vakt1 = for_.at(-1)!.staffing.find((s) => s.statusId === S_ID.duty1)!
    const lis = (await grunnlag(p, 'arkitektB')).kategorier.find((k) => k.name === 'LIS')!.id
    expect(vakt1.categoryWeights?.[lis]).toBe(2)
    await visFanen()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '1')
    // Handlingslinjen nederst: forkast eller gjennomgå. Ingenting er sendt.
    const lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    expect(within(lagring).getAllByRole('button').map((b) => b.textContent)).toEqual(['Forkast endringer', 'Gjennomgå endringer'])
    expect(within(lagring).queryByRole('button', { name: 'Lagre' })).toBeNull()
    await userEvent.click(within(lagring).getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    const vurdering = await within(dialog).findByRole('region', { name: 'Vurdering av Vakt 1' })
    expect(kallTil('personal_lagre_regler')).toEqual([])

    expect(endringene(dialog)).toEqual(['Rollevekten for LIS på Vakt 1 reduseres fra 2 til 1.'])
    // Uavhengig fasit: seks av sju LIS og fire av fem overleger er kvalifisert for Vakt 1, alle med vaktandel 100 %.
    // Før: 6 · 2 = 12 mot 4 · 1 = 4 av 16, altså 75 % og 25 %. Etter: 6 mot 4 av 10, altså 60 % og 40 %.
    // Halvert vekt gir 20 % færre forventede Vakt 1 per LIS, ikke 50 %, og 60 % flere per overlege.
    expect([...vurdering.querySelectorAll('p, li')].map(tekst)).toEqual([
      'Bare de som er kvalifisert for Vakt 1, er med: 6 av 7 i LIS-gruppen og 4 av 5 i Overlege-gruppen.',
      'Dagens regler gir følgende forventede fordeling for hver 16 Vakt 1 som fordeles:',
      'De 6 medarbeiderne i LIS-gruppen har 2 vakter hver.',
      'De 4 medarbeiderne i Overlege-gruppen har 1 vakt hver.',
      'Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.',
      'Med de foreslåtte reglene vil LIS og Overlege i utgangspunktet få like mange Vakt 1 per medarbeider.',
      'Altså får',
      'LIS 60 % (6 av 10) av vaktene. Dette tilsvarer 20 % færre vakter per medarbeider.',
      'Overlege 40 % (4 av 10) av vaktene. Dette tilsvarer 60 % flere vakter per medarbeider.',
    ])
    // Vakt 1 står overalt som en pille med statusikonet, også i overskriften: ingen omtale utenfor pillene.
    const piller = [...dialog.querySelectorAll('.personalregler__merke')].filter((m) => m.textContent === 'Vakt 1')
    expect(piller.length).toBe(5)
    for (const m of piller) expect(m.querySelector('.statusikon svg')).not.toBeNull()
    const utenPiller = dialog.cloneNode(true) as HTMLElement
    for (const m of utenPiller.querySelectorAll('.personalregler__merke')) m.remove()
    expect([...utenPiller.querySelectorAll('h3, p, li')].filter((e) => e.textContent!.includes('Vakt 1')).map(tekst)).toEqual([])
    // Ingen bemanning er endret: ingen dekningstabell, ingen tabell for prognosen og ingen teknisk horisont.
    expect(within(dialog).queryByRole('table')).toBeNull()
    expect(within(dialog).queryByText(/Vurdert til og med/)).toBeNull()
    // Rollevekten virker straks på forventet antall og avvik, så den står ikke blant det som først virker ved neste forslag (ChatGPT-kontrollen av #676).
    const forutsetninger = within(dialog).getByRole('region', { name: 'Forutsetninger' })
    // (Et forslag fra de tidligere testene kan stå i kladden; da følger merknaden om det.)
    expect([...forutsetninger.querySelectorAll('p')].map(tekst).slice(0, 2)).toEqual([
      'Beregningene over er en prognose. Den faktiske vaktfordelingen kan avvike fra prognosen på grunn av tilgjengelighet, vaktfritak og utjevning av tidligere vaktbelastning.',
      'Allerede tildelte vakter og historikken endres ikke. Forventet vaktbelastning beregnes etter de nye reglene fra i dag.',
    ])
    expect(within(dialog).queryByText(/virker først/)).toBeNull()

    // «Tilbake» lagrer ingenting, og utkastet står; «Forkast endringer» tar det bort.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tilbake' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(kallTil('personal_lagre_regler')).toEqual([])
    expect((screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }) as HTMLInputElement).value).toBe('1')
    await userEvent.click(screen.getByRole('button', { name: 'Forkast endringer' }))
    expect((screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' }) as HTMLInputElement).value).toBe('2')
    expect(screen.queryByRole('region', { name: 'Ulagrede endringer' })).toBeNull()
    expect(await versjoner()).toEqual(for_)
  })

  it('forklarer en endret bemanning som en endring i dekningen fra i dag, og et avansert valg med hva det påvirker', async () => {
    await visFanen()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vakt 1 på tirsdag' }))
    await userEvent.click(screen.getByText('Avanserte valg'))
    const avstand = screen.getByRole('textbox', { name: 'Avstand mellom vakter' })
    await userEvent.clear(avstand)
    await userEvent.type(avstand, '9')
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    await within(dialog).findByRole('table', { name: DEKNING })
    // Dagene før og etter, med tirsdag bare før (de tidligere testene har endret andre dager).
    const [linje, avansert] = endringene(dialog)
    const [, for_, etter] = /^Bemanningsbehovet for Vakt 1 endres fra (.+) til (.+)\.$/.exec(linje!)!
    expect(for_!.split(', ')).toEqual(expect.arrayContaining(['man', 'tir']))
    expect(etter!.split(', ')).toEqual(for_!.split(', ').filter((d) => d !== 'tir'))
    // Antallet vakter som fordeles, skilt fra fordelingen mellom gruppene.
    const antall = for_!.split(', ').length
    expect([...within(dialog).getByRole('region', { name: 'Vurdering av Vakt 1' }).querySelectorAll('p')].map(tekst)).toEqual([
      `Bemanningsbehovet endrer hvor mange Vakt 1 som skal fordeles: fra ${antall} til ${antall - 1} per vanlig uke (uker med helligdager kan ha færre). Rollevektene er uendret, så den relative vektingen mellom gruppene er den samme.`,
    ])
    expect(within(dialog).getByText(/Det nye bemanningsbehovet gjelder fra i dag, og kalenderen viser dekningen etter det med en gang/)).toBeTruthy()
    const spacing = FORDELINGSVALG.find((v) => v.felt === 'spacing')!
    expect(avansert).toBe(`«Avstand mellom vakter» økes fra ${String(await gjeldendeSpacing())} til 9. ${spacing.forklaring}`)
    expect(within(dialog).getByText('Endret avanserte valg virker først når et nytt forslag beregnes i Vaktfordeling.')).toBeTruthy()
    expect(within(dialog).queryByText(/Beregningene over er en prognose/)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tilbake' }))
    await userEvent.click(screen.getByRole('button', { name: 'Forkast endringer' }))
  })

  it('sier at en endret rollevekt virker straks på forventet antall, mens en publisert vakt står uendret etter lagringen', async () => {
    // En publisert Vakt 1 hos en LIS på den første arbeidsdagen fra i dag.
    const dag = arbeidsdagFra(iDag)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag, revisjon: null, status: S_ID.duty1 }])])
    const registreringer = (await kalender(p, 'arkitektB', iDag, addDays(iDag, 400))).oppforinger
    expect(registreringer).toEqual(expect.arrayContaining([expect.objectContaining({ dato: dag, status: S_ID.duty1 })]))
    const for_ = await versjoner()
    await visFanen()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '1')
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    await within(dialog).findByRole('region', { name: 'Vurdering av Vakt 1' })
    expect(within(dialog).getByText('Allerede tildelte vakter og historikken endres ikke. Forventet vaktbelastning beregnes etter de nye reglene fra i dag.')).toBeTruthy()
    expect(within(dialog).queryByText(/virker først/)).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er lagret og gjelder fra i dag.')).toBeTruthy()
    const etter = await versjoner()
    expect(etter).toHaveLength(for_.length + 1)
    const lis = (await grunnlag(p, 'arkitektB')).kategorier.find((k) => k.name === 'LIS')!.id
    expect(etter.at(-1)!.staffing.find((s) => s.statusId === S_ID.duty1)!.categoryWeights?.[lis]).toBe(1)
    // Vakten og alle andre registreringer står uendret.
    expect((await kalender(p, 'arkitektB', iDag, addDays(iDag, 400))).oppforinger).toEqual(registreringer)
    // Tilbake til vekten før, så de neste testene har Sandkassens oppsett.
    await lagreEnAnnenVersjon((r) => ({ ...r, staffing: for_.at(-1)!.staffing }))
  })

  it('viser og forklarer rollevekt og belastning valgt sammen med et nytt bemanningsbehov, og lagrer det som ble vist', async () => {
    // Referent uten bemanningsbehov, som i katalogen (de tidligere testene kan ha lagt det til).
    await lagreEnAnnenVersjon((r) => ({ ...r, staffing: r.staffing.filter((b) => b.statusId !== S_ID.referent) }))
    const for_ = await versjoner()
    await visFanen()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status som skal bemannes' }), 'Referent')
    await userEvent.click(screen.getByRole('button', { name: 'Legg til' }))
    const vekt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Referent' })
    await userEvent.clear(vekt)
    await userEvent.type(vekt, '0')
    await userEvent.click(screen.getByText('Avanserte valg'))
    const last = screen.getByRole('textbox', { name: 'Belastning for Referent' })
    await userEvent.clear(last)
    await userEvent.type(last, '3')
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    await within(dialog).findByRole('table', { name: DEKNING })

    const [bemanning, rollevekt, belastning] = endringene(dialog)
    expect(bemanning).toMatch(/^Referent skal bemannes: man, tir/)
    expect(rollevekt).toBe('Rollevekten for LIS på Referent settes til 0.')
    expect(belastning).toBe(`Belastningen for Referent settes til 3. ${BELASTNING_FORKLARING}`)
    // Referent har ikke vært bemannet: ingen fordeling før, og med LIS 0 går hele den forventede andelen til overlegene.
    const vurdering = [...within(dialog).getByRole('region', { name: 'Vurdering av Referent' }).querySelectorAll('p, li')].map(tekst)
    expect(vurdering).toEqual([
      'Referent bemannes ikke med dagens regler.',
      // Referent krever ingen kvalifikasjon: alle sju LIS og fem overleger er med i grunnlaget.
      'De foreslåtte reglene gir følgende forventede fordeling for hver 5 Referent som fordeles:',
      'De 7 medarbeiderne i LIS-gruppen er ikke med i fordelingen (rollevekt 0).',
      'De 5 medarbeiderne i Overlege-gruppen får 1 vakt hver.',
      'Altså får Overlege-gruppen alle vaktene.',
    ])
    expect(within(dialog).getByText('Endret belastning virker først når et nytt forslag beregnes i Vaktfordeling.')).toBeTruthy()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er lagret og gjelder fra i dag.')).toBeTruthy()
    const lis = (await grunnlag(p, 'arkitektB')).kategorier.find((k) => k.name === 'LIS')!.id
    const lagret = (await versjoner()).at(-1)!.staffing.find((s) => s.statusId === S_ID.referent)!
    expect(lagret).toMatchObject({ categoryWeights: { [lis]: 0 }, load: 3 })
    expect(lagret.perWeekday[0]).toBe(1)
    await lagreEnAnnenVersjon((r) => ({ ...r, staffing: for_.at(-1)!.staffing }))
  })
})

const gjeldendeSpacing = async () => {
  const r = (await versjoner()).at(-1)!
  return allocationSettings(r).spacing
}

describe('fast bemanning (P7c, piloten og Sandkasse)', () => {
  it('skjuler redigeringen av bemanningen, gir Sandkasse pilotens bemanning, og lar rollevekten endres og lagres', async () => {
    const for_ = await versjoner()
    // Bare blokken som gir den nye versjonen: formkontrollen der er erstattet av en senere migrasjon (`period`, #843).
    const blokk = /do \$fast_bemanning\$[\s\S]*?\$fast_bemanning\$;/.exec(migrasjon('personal_fast_bemanning'))![0]
    await p.somServer((tx) => tx.exec(blokk))
    // Bare én ny versjon, også når migrasjonen kjøres på nytt.
    await p.somServer((tx) => tx.exec(blokk))
    const fast = await versjoner()
    expect(fast).toHaveLength(for_.length + 1)
    const ny = fast.at(-1)!
    expect(ny.fixedStaffing).toBe(true)
    expect(ny.effectiveFrom).toBe(iDag)
    // Pilotens bemanning: én Vakt 1 og én Vakt 2 hver ordinære ukedag, med rollevektene og belastningen som sto.
    expect(ny.staffing.map(({ statusId, perWeekday, onHolidays }) => ({ statusId, perWeekday, onHolidays }))).toEqual(
      [S_ID.duty1, S_ID.duty2].map((statusId) => ({ statusId, perWeekday: [1, 1, 1, 1, 1, 0, 0], onHolidays: false })),
    )
    for (const s of ny.staffing) {
      const gammel = for_.at(-1)!.staffing.find((x) => x.statusId === s.statusId)!
      expect([s.categoryWeights, s.load]).toEqual([gammel.categoryWeights, gammel.load])
    }

    await visFanen()
    expect(screen.queryByRole('heading', { name: 'Bemanningsbehov' })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText(/Antall per dag/)).toBeNull()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for Overlege på Vakt 2' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '3')
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    await within(dialog).findByRole('region', { name: 'Vurdering av Vakt 2' })
    expect(endringene(dialog)).toEqual(['Rollevekten for Overlege på Vakt 2 økes fra 2 til 3.'])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await screen.findByText('Reglene er lagret og gjelder fra i dag.')
    const lagret = (await versjoner()).at(-1)!
    expect(lagret.version).toBe(ny.version + 1)
    expect(lagret.fixedStaffing).toBe(true)
    expect(lagret.staffing.map((s) => [s.statusId, s.perWeekday, s.onHolidays])).toEqual(ny.staffing.map((s) => [s.statusId, s.perWeekday, s.onHolidays]))
    const overlege = (await grunnlag(p, 'arkitektB')).kategorier.find((k) => k.name === 'Overlege')!.id
    expect(lagret.staffing.find((s) => s.statusId === S_ID.duty2)!.categoryWeights?.[overlege]).toBe(3)
  })

  it('avviser et ugyldig flagg for fast bemanning på serveren (K-KON-4)', async () => {
    const gjeldende = (await versjoner()).at(-1)!
    const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
    const feil = await p.feil('arkitektB', 'select public.personal_lagre_oppsett($1, $2, $3)', [
      p.S,
      JSON.stringify({ enhet: ENHET, regler: { ...regler, fixedStaffing: 'ja' } }),
      gjeldende.version,
    ])
    expect(feil?.message).toContain('«fixedStaffing» i reglene har feil type')
  })
})

describe('tilgangen på serveren (K-TIL-2/3)', () => {
  it('gir den siste registreringen fra i dag bare til den som kan endre reglene', async () => {
    const forbi = addDays(iDag, -10)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Emil Østby'), dato: forbi, revisjon: null, status: S_ID.vacation }])])
    const grunnlaget = await p.kall<{ i_dag: string; siste: string; stempel: string }>('arkitektB', VIRKNING, [p.S])
    expect(grunnlaget).toEqual({ i_dag: iDag, siste: addDays(iDag, 500), stempel: expect.stringMatching(/^[0-9a-f]{32}$/) })
    // Vaktplanansvarlig, kollega og systemarkitekt uten medlemskap: avvist.
    const oppsett = JSON.stringify({ enhet: ENHET, regler: defaultRuleSet() })
    const versjon = (await versjoner()).at(-1)!.version
    for (const person of ['adminB', 'vanligB'] as const) {
      expect(await p.feilkode(person, VIRKNING, [p.S]), person).toBe('42501')
      expect(await p.feilkode(person, LAGRE, [p.S, oppsett, versjon, grunnlaget.stempel]), person).toBe('42501')
    }
    expect(await p.feilkode('systemarkitekt', VIRKNING, [p.S])).toMatch(/^(42501|P0002)$/)
    expect(await p.feilkode('systemarkitekt', LAGRE, [p.S, oppsett, versjon, grunnlaget.stempel])).toMatch(/^(42501|P0002)$/)
    // «Vis som» med en lavere rolle gjelder også her (K-SKJ-7).
    await p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner'])
    expect(await p.feilkode('arkitektB', VIRKNING, [p.S])).toBe('42501')
    expect(await p.feilkode('arkitektB', LAGRE, [p.S, oppsett, versjon, grunnlaget.stempel])).toBe('42501')
    expect(await p.feilkode('arkitektB', 'select public.personal_lagre_oppsett($1, $2, 1)', [p.S, oppsett])).toBe('42501')
    await p.kall('arkitektB', 'select public.personal_vis_som($1, null, null)', [p.S])
    expect(await p.kall('arkitektB', VIRKNING, [p.S])).toEqual(grunnlaget)
    expect((await versjoner()).at(-1)!.version).toBe(versjon)
  })

  it('lagrer bare når grunnlaget er det virkningen ble regnet ut fra (A-REG-04, K-KON-3)', async () => {
    const gjeldende = (await versjoner()).at(-1)!
    const { version: _v, effectiveFrom: _f, ...regler } = gjeldende
    const oppsett = JSON.stringify({ enhet: ENHET, regler: { ...regler, allocation: { ...regler.allocation, spacing: 5 } } })
    const { stempel } = await p.kall<{ stempel: string }>('arkitektB', VIRKNING, [p.S])
    // Et stempel som ikke er det gjeldende, og en registrering etter at stempelet ble lest: avvist, ingenting lagret.
    expect(await p.feilkode('arkitektB', LAGRE, [p.S, oppsett, gjeldende.version, 'et annet'])).toBe('PT412')
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: mandag(8), revisjon: null, status: S_ID.duty2 }])])
    expect(await p.feilkode('arkitektB', LAGRE, [p.S, oppsett, gjeldende.version, stempel])).toBe('PT412')
    // En eldre versjon er fortsatt en konflikt med en annens lagring (A-REG-05).
    const nytt = await p.kall<{ stempel: string }>('arkitektB', VIRKNING, [p.S])
    expect(nytt.stempel).not.toBe(stempel)
    expect(await p.feilkode('arkitektB', LAGRE, [p.S, oppsett, gjeldende.version - 1, nytt.stempel])).toBe('PT409')
    expect((await versjoner()).at(-1)!.version).toBe(gjeldende.version)
    // Med det gjeldende stempelet lagres en ny versjon, og stempelet følger med.
    await p.kall('arkitektB', LAGRE, [p.S, oppsett, gjeldende.version, nytt.stempel])
    expect((await versjoner()).at(-1)).toMatchObject({ version: gjeldende.version + 1, effectiveFrom: iDag, allocation: { spacing: 5 } })
    expect((await p.kall<{ stempel: string }>('arkitektB', VIRKNING, [p.S])).stempel).not.toBe(nytt.stempel)
  })

  it('gir ingenting fra et annet fagmiljø, og tar ikke med kladden', async () => {
    const annet = await syntetiskFagmiljo(p, { nokkel: 'annet-regler', navn: 'Annet regler', administrator: 'Ada', medlemmer: { Ada: 'Ada', Bo: 'Bo' } })
    expect(await siste(annet.konto.Ada, annet.id)).toBeNull()
    expect(await p.feilkode(annet.konto.Ada, VIRKNING, [p.S])).toMatch(/^(42501|P0002)$/)
    expect(await p.feilkode('arkitektB', VIRKNING, [annet.id])).toMatch(/^(42501|P0002)$/)
    expect(await p.feilkode(annet.konto.Bo, VIRKNING, [annet.id])).toBe('42501')
    // Forslaget i kladden (testen over) ligger før den siste registreringen; en kladdcelle lenger frem teller ikke.
    const kladd = (await p.kall<{ kladd: { revisjon: number } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
    await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, kladd.revisjon])
    await settPublisertTil(p, addDays(iDag, 550))
    const sen = arbeidsdagFra(addDays(iDag, 600))
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: sen, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1, tid: null, merknad: null }]),
    ])
    expect((await p.kall<{ kladd: { celler: unknown[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd.celler).toHaveLength(1)
    expect(await siste('arkitektB', p.S)).toBe(addDays(iDag, 500))
  })
})

describe('modellen', () => {
  it('deler et tidsrom i hentinger på høyst 400 dager etter starten', () => {
    expect(tidsrom('2026-01-01', '2026-01-01')).toEqual([{ fra: '2026-01-01', til: '2026-01-01' }])
    expect(tidsrom('2026-01-01', '2027-02-05')).toEqual([{ fra: '2026-01-01', til: '2027-02-05' }])
    expect(tidsrom('2026-01-01', '2027-02-06')).toEqual([
      { fra: '2026-01-01', til: '2027-02-05' },
      { fra: '2027-02-06', til: '2027-02-06' },
    ])
  })

  it('fjerner en tom rollevekt, og ser bort fra rekkefølgen på feltene', () => {
    const r = defaultRuleSet()
    const uten = settRollevekt(r, S_ID.duty1, 'lis', undefined)
    expect(uten.staffing[0]!.categoryWeights).toEqual({ overlege: 1 })
    expect(settRollevekt(settRollevekt(uten, S_ID.duty1, 'overlege', undefined), S_ID.duty1, 'x', undefined).staffing[0]).not.toHaveProperty('categoryWeights')
    const omstokket = { ...r, staffing: r.staffing.map((s) => Object.fromEntries(Object.entries(s).reverse()) as typeof s) }
    expect(erEndret(omstokket, r)).toBe(false)
    expect(erEndret(uten, r)).toBe(true)
  })

  it('regner forventet andel per stilling som motoren, med vaktandel og kvalifikasjon, og bare når noen kan ta vakten (P7c)', async () => {
    const { endringer } = await import('../../personal/regler/konsekvens')
    const { fordeling, medarbeidergrunnlag, vurderinger } = await import('../../personal/regler/prognose')
    const andeler = (t: typeof tilstand, r: RuleSet) => {
      const f = fordeling(medarbeidergrunnlag(t, r, S_ID.duty1, dag), r.staffing.find((b) => b.statusId === S_ID.duty1)!)
      return f.slag === 'fordeling' ? Object.fromEntries(f.andeler.map((a) => [a.stilling, a.andel])) : f
    }
    const { makeState, person } = await import('./fixtures')
    const dag = '2026-03-02'
    const tilstand = {
      ...makeState(),
      people: [person('a', 'lis'), person('b', 'lis'), person('c', 'overlege'), person('d', 'overlege', [S_ID.duty2]), { ...person('e', 'lis'), active: false }],
      dutyShares: { b: { ordinary: [{ from: '2026-01-01', percent: 50 }], temporary: [] } },
    }
    const regler = tilstand.rules
    // Vakt 1, LIS 2 og overlege 1: a 2, b 2 · 0,5 = 1, c 1 (d er ikke kvalifisert, e er ikke aktiv). LIS 3/4, overlege 1/4.
    expect(andeler(tilstand, regler)).toEqual({ lis: 0.75, overlege: 0.25 })
    // LIS 1: a 1, b 0,5, c 1. LIS 1,5/2,5 = 60 %: halv vekt gir ikke halv andel.
    const halv = settRollevekt(regler, S_ID.duty1, 'lis', 1)
    expect(andeler(tilstand, halv)).toEqual({ lis: 0.6, overlege: 0.4 })
    const endret = endringer(regler, halv)
    expect(endret).toEqual([{ slag: 'rollevekt', statusId: S_ID.duty1, stilling: 'lis', for_: 2, etter: 1 }])
    expect(vurderinger(tilstand, regler, halv, dag, endret).map((v) => v.statusId)).toEqual([S_ID.duty1])
    // Ingen kan ta vakten: ingen tall, men en grunn.
    expect(andeler({ ...tilstand, people: [] }, regler)).toEqual({ slag: 'ingen', grunn: 'ingen-kvalifiserte' })
    expect(vurderinger({ ...tilstand, people: [] }, regler, halv, dag, endret)[0]!.prognose).toEqual({
      for_: { slag: 'ingen', grunn: 'ingen-kvalifiserte' },
      etter: { slag: 'ingen', grunn: 'ingen-kvalifiserte' },
    })
    // En tom vekt teller 1, så å tømme en vekt på 1 er ingen endring; alt annet enn det fanen endrer, vises som «annet».
    expect(endringer(regler, settRollevekt(regler, S_ID.duty1, 'overlege', undefined))).toEqual([])
    expect(endringer(regler, { ...regler, fixedStaffing: true })).toEqual([{ slag: 'annet' }])
  })

  it('regner forventet antall i vaktbelastningen med den nye rollevekten fra lagringsdagen, uten å endre en publisert vakt', async () => {
    const { makeState, person, added, d } = await import('./fixtures')
    const { commitRules } = await import('@delt/personal/commands')
    const { workload } = await import('@delt/personal/allocation/workload')
    const dag = '2026-03-02'
    const s = added({ ...makeState(), people: [person('a', 'lis'), person('c', 'overlege')] }, d('a', dag, S_ID.duty1))
    const rader = (x: typeof s) => workload(x, dag, dag, dag).types.find((t) => t.statusId === S_ID.duty1)!.rows.map((r) => [r.personId, r.before.count, r.before.expected])
    // LIS 2 og overlege 1: forventet ⅔ og ⅓.
    expect(rader(s)).toEqual([['a', 1, 2 / 3], ['c', 0, 1 / 3]])
    const etter = commitRules(s, 'localAdmin', settRollevekt(s.rules, S_ID.duty1, 'lis', 1), dag)
    // Samme vakt, men forventet ½ og ½ med en gang, uten noe nytt forslag.
    expect(etter.entries).toEqual(s.entries)
    expect(rader(etter)).toEqual([['a', 1, 0.5], ['c', 0, 0.5]])
  })

  it('tar med rollevekt og belastning valgt sammen med et nytt behov i endringene og prognosen', async () => {
    const { endringer } = await import('../../personal/regler/konsekvens')
    const { vurderinger } = await import('../../personal/regler/prognose')
    const { makeState, person } = await import('./fixtures')
    const tilstand = { ...makeState(), people: [person('a', 'lis'), person('c', 'overlege')] }
    const regler = tilstand.rules
    expect(regler.staffing.some((b) => b.statusId === S_ID.referent)).toBe(false)
    const nytt = { ...regler, staffing: [...regler.staffing, { statusId: S_ID.referent, perWeekday: [1, 0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number, number], onHolidays: false, categoryWeights: { lis: 0 }, load: 3 }] }
    const endret = endringer(regler, nytt)
    expect(endret).toEqual([
      { slag: 'bemanning', statusId: S_ID.referent, for_: null, etter: nytt.staffing.at(-1) },
      { slag: 'rollevekt', statusId: S_ID.referent, stilling: 'lis', for_: null, etter: 0 },
      { slag: 'belastning', statusId: S_ID.referent, for_: null, etter: 3 },
    ])
    const [v] = vurderinger(tilstand, regler, nytt, '2026-03-02', endret)
    expect(v!.prognose!.for_).toBeNull()
    expect(v!.prognose!.etter).toMatchObject({ slag: 'fordeling', andeler: [{ stilling: 'lis', andel: 0 }, { stilling: 'overlege', andel: 1 }] })
    // Et nytt behov uten egne valg gir bare bemanningen.
    const enkelt = { ...regler, staffing: [...regler.staffing, { ...nytt.staffing.at(-1)!, categoryWeights: undefined, load: undefined }] }
    expect(endringer(regler, enkelt).map((e) => e.slag)).toEqual(['bemanning'])
  })
})

describe('listene i virkningen', () => {
  /** Syntetisk virkning: 60 dager med én udekket plass mindre, og deretter én dag med en udekket plass mer. */
  it('oppsummerer og viser en økning i udekkede plasser som kommer etter de første 50 radene', async () => {
    const { Virkningsliste } = await import('../../personal/regler/Dekning')
    const { makeState } = await import('./fixtures')
    const tilstand = makeState()
    const fra = '2027-01-04'
    const rad = (n: number, endring: Partial<CoverageChange>): CoverageChange => ({
      date: addDays(fra, 7 * n), statusId: S_ID.duty2, requiredBefore: 1, required: 1, missingBefore: 0, missingAfter: 0, surplusBefore: 0, surplusAfter: 0, ...endring,
    })
    const ferre = Array.from({ length: 60 }, (_, n) => rad(n, { requiredBefore: 1, required: 0, missingBefore: 1 }))
    const flere = rad(60, { missingAfter: 1 })
    render(<Virkningsliste virkning={{ coverage: [...ferre, flere], newlyInvalid: [], newlyValid: [], presence: [], horizon: flere.date }} tilstand={tilstand} utkast={tilstand.rules} />)

    const tabell = screen.getByRole('table', { name: DEKNING })
    const oppsummering = within(screen.getByRole('list', { name: 'Oppsummering av dekningen' })).getAllByRole('listitem')
    expect(oppsummering.map((x) => x.textContent)).toEqual([
      `Flere udekkede plasser: 1 dag, første ${dato.kort(flere.date)}`,
      `Færre udekkede plasser: 60 dager, første ${dato.kort(fra)}, siste ${dato.kort(ferre.at(-1)!.date)}`,
    ])
    expect(oppsummering[0]!.className).toContain('personalregler__verre')
    expect(raderPa(tabell, flere.date)).toEqual([])
    expect(screen.getByText(`Viser de første ${MAKS_RADER} av 61 radene.`)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: `Vis alle 61 i ${DEKNING}` }))
    expect(raderPa(tabell, flere.date)).toEqual([['Vakt 2', '1', '0 → 1', '0']])
    const celle = within(tabell).getAllByRole('row').at(-1)!.querySelectorAll('td')[3]!
    expect(celle.className).toContain('personalregler__verre')
    expect(screen.getByRole('button', { name: `Vis færre i ${DEKNING}` }).getAttribute('aria-expanded')).toBe('true')
  })

  it('viser alle radene uten knapp når det er 50 eller færre', async () => {
    const { Virkningsliste } = await import('../../personal/regler/Dekning')
    const { makeState } = await import('./fixtures')
    const tilstand = makeState()
    const coverage = Array.from({ length: MAKS_RADER }, (_, n): CoverageChange => ({
      date: addDays('2027-01-04', 7 * n), statusId: S_ID.duty2, requiredBefore: 1, required: 0, missingBefore: 1, missingAfter: 0, surplusBefore: 0, surplusAfter: 0,
    }))
    render(<Virkningsliste virkning={{ coverage, newlyInvalid: [], newlyValid: [], presence: [], horizon: coverage.at(-1)!.date }} tilstand={tilstand} utkast={tilstand.rules} />)
    expect(within(screen.getByRole('table', { name: DEKNING })).getAllByRole('row')).toHaveLength(MAKS_RADER + 1)
    expect(screen.queryByRole('button', { name: /^Vis alle/ })).toBeNull()
  })
})
