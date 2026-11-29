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
 * - bare den som kan endre reglene, får lese hvor langt kalenderen går og
 *   lagre: ikke vaktplanansvarlig, kollega, systemarkitekt uten medlemskap,
 *   et annet fagmiljø eller «Vis som» med en lavere rolle (K-TIL-3).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { RuleSet } from '@delt/personal/types'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, settPublisertTil, ALT_PUBLISERT, syntetiskFagmiljo, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: 'arkitektB' as string,
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push({ funksjon, argumenter })
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
    auth: { getSession: async () => ({ data: { session: { access_token: (await import('./database')).testtoken(t.bruker) } } }) },
  }),
}))

const { Personalside } = await import('../../personal/Personalside')
const { behandleFordeling } = await import('../../personal/fordeling/endepunkt')
const { lagForslag } = await import('../../personal/kalender/kladd')
const { erEndret, settRollevekt, tidsrom } = await import('../../personal/regler/modell')
const { dato } = await import('../../personal/kalender/visning')
const { glemBildet, oppdaterOgTaVare } = await import('../../oppdatering/bevaring')

let p: Personaldatabase
let iDag: string
let fagmiljo: Fagmiljoreferanse
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const SISTE = 'select public.personal_siste_registrering($1)'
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

beforeEach(() => {
  t.bruker = 'arkitektB'
  t.kall = []
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

const kallTil = (funksjon: string) => t.kall.filter((k) => k.funksjon === funksjon).map((k) => k.argumenter)
const versjoner = async () => (await grunnlag(p, 'arkitektB')).regelsett as unknown as RuleSet[]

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
    await userEvent.click(within(lagring).getByRole('button', { name: 'Se virkningen og lagre' }))
    const dialog = await screen.findByRole('dialog')
    const udekket = await within(dialog).findByRole('table', { name: 'Udekkede plasser' })
    // Kalenderen er hentet fra i dag til den siste registreringen, i tidsrom på høyst 400 dager.
    expect(kallTil('personal_siste_registrering')).toEqual([{ fagmiljo: p.S }])
    expect(kallTil('personal_kalender')).toEqual(tidsrom(iDag, ferie).map((x) => ({ fagmiljo: p.S, ...x })))
    expect(kallTil('personal_kalender')).toHaveLength(2)
    expect(within(dialog).getByText(/^Vurdert til og med/).textContent).toContain(ferie.slice(0, 4))
    // Den første mandagen uten vakt 2 får én plass mindre å dekke; mandagen med Almas vakt endres ikke.
    const [forste] = within(udekket).getAllByRole('row').slice(1)
    expect(within(forste!).getAllByRole('cell').map((c) => c.textContent).slice(1)).toEqual(['Vakt 2', '1', '0'])
    const datoer = within(udekket).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent)
    expect(datoer).toContain(dato.kort(mandag(0)))
    expect(datoer).not.toContain(dato.kort(vakt))
    expect(kallTil('personal_lagre_oppsett')).toEqual([])

    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Reglene er lagret og gjelder fra i dag.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [lagret] = kallTil('personal_lagre_oppsett') as [{ oppsett: { enhet: unknown; regler: Record<string, unknown> }; forventet_versjon: number }]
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

  it('gir domenets feil for et ugyldig utkast, og sender ingenting', async () => {
    await visFanen()
    const felt = screen.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
    await userEvent.clear(felt)
    await userEvent.type(felt, '11')
    let lagring = screen.getByRole('region', { name: 'Ulagrede endringer' })
    expect(within(lagring).getByRole('alert').textContent).toBe('Rollevekter må være tall mellom 0 og 10.')
    expect((within(lagring).getByRole('button', { name: 'Se virkningen og lagre' }) as HTMLButtonElement).disabled).toBe(true)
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
    expect(kallTil('personal_lagre_oppsett')).toEqual([])
    expect(kallTil('personal_siste_registrering')).toEqual([])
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
    await userEvent.click(within(lagring).getByRole('button', { name: 'Se virkningen og lagre' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText(/^Vurdert til og med/)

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
    await userEvent.click(screen.getByRole('button', { name: 'Se virkningen og lagre' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Forslaget i Vaktfordeling må oppdateres etter lagringen.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lagre' }))
    await screen.findByText('Reglene er lagret og gjelder fra i dag.')
    const kladd = (await p.kall<{ kladd: { forslag: { foreldet: boolean } } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
    expect(kladd.forslag.foreldet).toBe(true)
  })
})

describe('tilgangen på serveren (K-TIL-2/3)', () => {
  it('gir den siste registreringen fra i dag bare til den som kan endre reglene', async () => {
    const forbi = addDays(iDag, -10)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Emil Østby'), dato: forbi, revisjon: null, status: S_ID.vacation }])])
    const siste = await p.kall<string>('arkitektB', SISTE, [p.S])
    expect(siste >= iDag).toBe(true)
    expect(siste).toBe(addDays(iDag, 500))
    // Vaktplanansvarlig, kollega og systemarkitekt uten medlemskap: avvist.
    for (const person of ['adminB', 'vanligB'] as const) expect(await p.feilkode(person, SISTE, [p.S]), person).toBe('42501')
    expect(await p.feilkode('systemarkitekt', SISTE, [p.S])).toMatch(/^(42501|P0002)$/)
    // «Vis som» med en lavere rolle gjelder også her (K-SKJ-7).
    await p.kall('arkitektB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner'])
    expect(await p.feilkode('arkitektB', SISTE, [p.S])).toBe('42501')
    expect(await p.feilkode('arkitektB', 'select public.personal_lagre_oppsett($1, $2, 1)', [p.S, JSON.stringify({ enhet: ENHET, regler: defaultRuleSet() })])).toBe('42501')
    await p.kall('arkitektB', 'select public.personal_vis_som($1, null, null)', [p.S])
    expect(await p.kall<string>('arkitektB', SISTE, [p.S])).toBe(siste)
  })

  it('gir ingenting fra et annet fagmiljø, og tar ikke med kladden', async () => {
    const annet = await syntetiskFagmiljo(p, { nokkel: 'annet-regler', navn: 'Annet regler', administrator: 'Ada', medlemmer: { Ada: 'Ada', Bo: 'Bo' } })
    expect(await p.kall(annet.konto.Ada, SISTE, [annet.id])).toBeNull()
    expect(await p.feilkode(annet.konto.Ada, SISTE, [p.S])).toMatch(/^(42501|P0002)$/)
    expect(await p.feilkode('arkitektB', SISTE, [annet.id])).toMatch(/^(42501|P0002)$/)
    expect(await p.feilkode(annet.konto.Bo, SISTE, [annet.id])).toBe('42501')
    // Forslaget i kladden (testen over) ligger før den siste registreringen; en kladdcelle lenger frem teller ikke.
    const kladd = (await p.kall<{ kladd: { revisjon: number } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
    await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, kladd.revisjon])
    await settPublisertTil(p, addDays(iDag, 550))
    const sen = addDays(iDag, 600)
    await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify([{ medarbeider: id('Alma Berg'), dato: sen, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1, tid: null, merknad: null }]),
    ])
    expect((await p.kall<{ kladd: { celler: unknown[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])).kladd.celler).toHaveLength(1)
    expect(await p.kall<string>('arkitektB', SISTE, [p.S])).toBe(addDays(iDag, 500))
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
})
