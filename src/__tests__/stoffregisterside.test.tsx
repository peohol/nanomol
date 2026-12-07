// @vitest-environment jsdom
/**
 * Helsiden for stoffregisteret (`#/stoffregister`), prøvd med et lager i
 * minnet som endrer inndelingen slik databasen gjør (`endreStruktur`):
 * kategoriene som seksjoner med stoffene som kort, oppsummeringen, veien til
 * fagsiden og fortolkningen, arkivet med angring, redigeringen med menyene
 * og papirkurven, som bare administratorer ser. Reglene i selve databasen
 * prøves i `stoffregisterdb.test.ts`.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Fagsidebanner, Fagsidemeny } from '../components/stoffregister/Fagsidestatus'
import { Registerhandlingskilde } from '../components/stoffregister/Registerhandling'
import { Stoffregisterside } from '../components/stoffregister/Stoffregisterside'
import { Toppmeny } from '../components/toppmeny/Toppmeny'
import { ToppmenyKilde } from '../components/toppmeny/Toppmenykilde'
import { TipsLag } from '../components/Tips'
import type { Endringskontekst } from '../endringslogg/operasjon'
import type { Kurateringsklient } from '../kuratering/klient'
import type { Kurateringsrad } from '../kuratering/sidestatus'
import type { Registerlager } from '../stoffregister/api'
import { StoffregisterkildeProvider, useLagStoffregisterkilde } from '../stoffregister/Stoffregisterkilde'
import { endreStruktur, type Registerdatabase, type Registerendring, type Registerside } from '../stoffregister/modell'
import { GRUNNSTRUKTUR, kategoriid } from './hjelp/registerstruktur'

beforeAll(() => {
  // Uten animasjoner, så kortene står åpne med en gang.
  window.matchMedia = ((sporring: string) => ({
    matches: sporring.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= function () {}
  window.scrollTo = () => {}
})

afterEach(cleanup)

const OPPSUMMERING = {
  type: 'doc' as const,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Et syntetisk sammendrag.' }] }],
}

/** En fagside registeret ikke har plassert, med bare et navn, og Bupropion med en oppsummering. */
const SIDER: Registerside[] = [
  { id: 'stoff', slug: 'teststoff', navn: 'Teststoff', innhold: false, oppsummering: null },
  { id: 'bup', slug: 'bupropion', navn: 'Bupropion', innhold: true, oppsummering: OPPSUMMERING },
]

/** Et lager i minnet: endringene gjøres som i databasen, og `les` gir det som står der nå. */
function lagLager(): Registerlager & { data: Registerdatabase } {
  const data: Registerdatabase = { sider: SIDER, struktur: GRUNNSTRUKTUR }
  const endre = async (e: Registerendring) => {
    data.struktur = endreStruktur(data.struktur, e)
  }
  let nye = 0
  return {
    data,
    les: vi.fn(async () => ({ sider: data.sider, struktur: data.struktur })),
    opprettKategori: vi.fn(async (navn: string, forelder: string | null) => {
      const id = `ny-${++nye}`
      const posisjon = data.struktur.kategorier.filter((k) => k.forelder === forelder).length
      data.struktur = {
        ...data.struktur,
        kategorier: [...data.struktur.kategorier, { id, forelder, navn, posisjon, ikon: null, arkivert_kl: null }],
      }
      return id
    }),
    endreKategori: vi.fn((kategori: string, navn: string) => endre({ type: 'endre-kategori', kategori, navn })),
    flyttKategori: vi.fn((kategori: string, forelder: string | null, indeks: number) =>
      endre({ type: 'flytt-kategori', kategori, forelder, indeks }),
    ),
    arkiverKategori: vi.fn((kategori: string, arkivert: boolean) => endre({ type: 'arkiver-kategori', kategori, arkivert })),
    slettKategori: vi.fn((kategori: string) => endre({ type: 'slett-kategori', kategori })),
    plasserStoff: vi.fn((stoff: string, fra: string | null, til: string | null) =>
      endre({ type: 'plasser-stoff', stoff, fra, til }),
    ),
    arkiverStoff: vi.fn((stoff: string, arkivert: boolean) =>
      endre({ type: 'sett-status', stoff, status: arkivert ? 'arkivert' : null }),
    ),
    slettStoff: vi.fn((stoff: string) => endre({ type: 'sett-status', stoff, status: 'papirkurv' })),
    gjenopprettStoff: vi.fn((stoff: string) => endre({ type: 'sett-status', stoff, status: null })),
    slettStoffForGodt: vi.fn((stoff: string) => endre({ type: 'sett-status', stoff, status: 'fjernet' })),
    tomPapirkurven: vi.fn(async () => {
      const i = data.struktur.status.filter((r) => r.status === 'papirkurv')
      data.struktur = {
        ...data.struktur,
        status: data.struktur.status.map((r) => (r.status === 'papirkurv' ? { ...r, status: 'fjernet' as const } : r)),
      }
      return i.length
    }),
    rydd: vi.fn(async () => 0),
  }
}

function Side({
  lager,
  admin,
  kanEndre = true,
  opprettSide,
  kuratering,
  children,
}: {
  lager: Registerlager
  admin: boolean
  /** Om den innloggede kan endre registeret; i de fleste testene kan vedkommende det. */
  kanEndre?: boolean
  opprettSide?: (navn: string, slug: string, endring: Endringskontekst) => Promise<void>
  kuratering?: Kurateringsklient
  children?: ReactNode
}) {
  const kilde = useLagStoffregisterkilde({ lager, admin, kanEndre, ...(opprettSide && { opprettSide }) })
  return (
    <ToppmenyKilde>
      <Toppmeny meny={null} konto={null} />
      <StoffregisterkildeProvider kilde={kilde}>
        {children ?? (
          <Stoffregisterside onLukk={onLukk} kuratering={kuratering} />
        )}
      </StoffregisterkildeProvider>
    </ToppmenyKilde>
  )
}

const onLukk = vi.fn()

async function vis({
  admin = false,
  kanEndre = true,
  lager = lagLager(),
  kuratering,
}: { admin?: boolean; kanEndre?: boolean; lager?: ReturnType<typeof lagLager>; kuratering?: Kurateringsklient } = {}) {
  onLukk.mockClear()
  render(
    <TipsLag>
      <Side lager={lager} admin={admin} kanEndre={kanEndre} kuratering={kuratering} />
    </TipsLag>,
  )
  await screen.findByText(/stoffer i \d+ kategorier/)
  return lager
}

/*
 * Registeret har hundrevis av knapper, og å regne ut navnet på hver av dem
 * koster i jsdom (stilen og etikettene slås opp i hele dokumentet for hver
 * knapp). Et søk etter en knapp med navn over hele siden tar derfor opptil et
 * sekund, og en test med mange slike kom av og til over tidsgrensen.
 * Hjelperne under leter derfor bare der knappen står: i toppmenyen, i menyen
 * som er åpen, i seksjonen eller i angremeldingen.
 */

/** Trykker på en av sidens handlinger i toppmenyen, som «Rediger stoffregisteret» eller «Ferdig». */
async function handling(navn: string) {
  const toppmeny = screen.getByRole('navigation', { name: 'Toppmeny' })
  await userEvent.click(within(toppmeny).getByRole('button', { name: navn }))
}

/** Går til redigeringen. */
async function rediger() {
  await handling('Rediger stoffregisteret')
}

/** Åpner menyen til kategorien eller stoffet med navnet i redigeringen, og gir menyen. */
async function meny(navn: string): Promise<HTMLElement> {
  const knapp = screen.getByRole('button', { name: `Mer for ${navn}` })
  await userEvent.click(knapp)
  return document.getElementById(knapp.getAttribute('aria-controls')!)!
}

/** Velger et valg i menyen. */
async function velg(valg: string | RegExp, i: HTMLElement) {
  await userEvent.click(within(i).getByRole('button', { name: valg }))
}

/**
 * Åpner seksjonen med navnet øverst på siden, eller kortet med navnet i `i`,
 * og gir det som står i det.
 */
async function apne(navn: string, i?: HTMLElement): Promise<HTMLElement> {
  const knapp = i
    ? within(i).getByRole('button', { name: new RegExp(`^${navn}`) })
    : within(screen.getByRole('heading', { level: 2, name: navn })).getByRole('button')
  if (knapp.getAttribute('aria-expanded') !== 'true') await userEvent.click(knapp)
  return document.getElementById(knapp.getAttribute('aria-controls')!)!
}

/** Angrer det som nettopp ble gjort, fra meldingen om det. */
async function angre() {
  await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Angre' }))
}

describe('lesevisningen', () => {
  it('viser en seksjon per kategori med underkategoriene som mellomtitler, og «Andre stoffer» sist', async () => {
    await vis()
    expect(screen.getByRole('heading', { level: 1, name: 'Stoffregister' })).toBeTruthy()
    expect(document.title).toBe('Stoffregister – Nanomol')
    const titler = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titler.slice(-2)).toEqual(['Andre stoffer', 'Arkiv'])
    const antidepressiver = await apne('Antidepressiver')
    expect(within(antidepressiver).getByRole('heading', { level: 3, name: 'NDRI' })).toBeTruthy()
  })

  it('åpner et stoff som kort med oppsummeringen og veien til fagsiden, uten fortolkningen', async () => {
    await vis()
    const kort = await apne('Bupropion', await apne('Antidepressiver'))
    expect(within(kort).getByText('Et syntetisk sammendrag.')).toBeTruthy()
    expect(within(kort).getByRole('link', { name: 'Åpne fagside' }).getAttribute('href')).toBe('#/stoff/bupropion')
    // Fortolkningen er et eget domene (docs/domener.md): ingen analysekoder og ingen vei dit.
    expect(within(kort).queryByRole('button', { name: 'Åpne fortolkning' })).toBeNull()
    expect(within(kort).queryByText(/HBUP|^Analyser/)).toBeNull()
    // Kortet er bare for å lese: det som endrer stoffet, står i redigeringen.
    expect(within(kort).queryByRole('button', { name: /Arkiver|Slett/ })).toBeNull()
    expect(within(kort).queryByRole('combobox')).toBeNull()

    const teststoff = await apne('Teststoff', await apne('Andre stoffer'))
    expect(within(teststoff).getByText('Ingen oppsummering ennå. Den skrives på fagsiden.')).toBeTruthy()
  })

  it('viser navnet og begynnelsen på oppsummeringen på et lukket kort', async () => {
    await vis()
    const antidepressiver = await apne('Antidepressiver')
    const lukket = within(antidepressiver).getByRole('button', { name: /^Bupropion/ })
    expect(lukket.getAttribute('aria-expanded')).toBe('false')
    // Det som vises på et lukket kort, er overskriften med navnet og begynnelsen på oppsummeringen.
    const hode = (knapp: HTMLElement) => knapp.closest('.stoffkort')!.querySelector('.skuff__hode')!.textContent
    expect(hode(lukket)).toBe('BupropionEt syntetisk sammendrag.')
    // Et stoff uten oppsummering viser bare navnet.
    expect(hode(within(antidepressiver).getByRole('button', { name: /^Sertralin/ }))).toBe('Sertralin')
  })

  it('lukker siden med Escape', async () => {
    await vis()
    await userEvent.keyboard('{Escape}')
    expect(onLukk).toHaveBeenCalled()
  })
})

describe('kurateringene', () => {
  const rad = (stoff: string, overstyr: Partial<Kurateringsrad>): Kurateringsrad => ({
    stoff,
    art: 'kuratering',
    status: 'publisert',
    opprettet_kl: '2026-10-01T08:00:00Z',
    ...overstyr,
  })
  /** Syntetiske kurateringer: publiserte, en som pågår etter en publisering, og en som pågår for første gang. */
  const RADER: Kurateringsrad[] = [
    rad('citalopram', { publisert_kl: '2026-10-06T11:45:00Z', opprettet_kl: '2026-10-06T11:45:00Z' }),
    rad('citalopram', { art: 'de_novo', opprettet_kl: '2026-10-11T08:00:00Z', publisert_kl: '2026-10-12T09:00:00Z' }),
    rad('ketamin', { publisert_kl: '2026-10-04T03:03:44Z', opprettet_kl: '2026-10-04T03:03:44Z' }),
    rad('thc', { publisert_kl: '2026-10-10T08:00:00Z', opprettet_kl: '2026-10-10T08:00:00Z' }),
    rad('thc', { status: 'klar', opprettet_kl: '2026-10-18T07:00:00Z', status_kl: '2026-10-19T07:00:00Z' }),
    rad('ghb', { art: 'de_novo', status: 'arbeid', opprettet_kl: '2026-10-19T10:00:00Z' }),
  ]
  const klient = () => ({ kurateringer: vi.fn(async () => RADER) }) as unknown as Kurateringsklient

  const fane = () => screen.getByRole('slider', { name: 'Vis' })
  const sortering = () => screen.getByRole('slider', { name: 'Sorter etter' })
  const navnene = (liste: HTMLElement) =>
    within(liste).getAllByRole('link').map((a) => a.textContent)

  async function kurateringsfanen(kuratering = klient()) {
    await vis({ kuratering })
    expect(fane().getAttribute('aria-valuetext')).toBe('Register')
    fireEvent.change(fane(), { target: { value: '1' } })
    return screen.findByRole('list', { name: 'Fagsidene' })
  }

  it('viser hver fagside én gang med én status, nyeste kuratering først og sidene uten sist', async () => {
    const liste = await kurateringsfanen()
    // Karbamazepin står i to kategorier, men bare én gang her.
    expect(navnene(liste).filter((n) => n === 'Karbamazepin')).toHaveLength(1)
    expect(navnene(liste).slice(0, 5)).toEqual(['GHB', 'THC', 'Citalopram', 'Ketamin', 'Agomelatin'])
    const linje = (navn: string) => within(liste).getByRole('link', { name: navn }).closest('li') as HTMLElement
    expect(linje('GHB').textContent).toMatch(/Pågår.*De novo-kuratering: kurateres, startet/)
    expect(linje('THC').textContent).toMatch(/Pågår.*Kuratering: til kontroll, startet .* · sist kuratert/)
    expect(linje('Citalopram').textContent).toMatch(/Kuratert.*SSRI · De novo-kuratering publisert .* · 2 kurateringer i alt/)
    expect(linje('Bupropion').textContent).toMatch(/Ikke kuratert.*NDRI$/)
    expect(screen.getByText(/2 pågår · 2 kuratert · \d+ ikke kuratert/)).toBeTruthy()
    // Redigeringen gjelder registeret, og knappen står bare der.
    expect(within(screen.getByRole('navigation', { name: 'Toppmeny' })).queryByRole('button', { name: 'Rediger stoffregisteret' })).toBeNull()
  })

  it('viser bare fagsidene med én status, og sorterer etter stoffgruppe i registerets rekkefølge', async () => {
    await kurateringsfanen()
    fireEvent.change(screen.getByRole('slider', { name: 'Vis fagsidene som er' }), { target: { value: '2' } })
    expect(navnene(screen.getByRole('list', { name: 'Fagsidene' }))).toEqual(['Citalopram', 'Ketamin'])
    fireEvent.change(screen.getByRole('slider', { name: 'Vis fagsidene som er' }), { target: { value: '0' } })
    fireEvent.change(sortering(), { target: { value: '2' } })
    expect(sortering().getAttribute('aria-valuetext')).toBe('Stoffgruppe')
    const grupper = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    // Stoffene som står rett i kategorien, kommer før underkategoriene.
    expect(grupper.slice(0, 3)).toEqual(['Antidepressiver', 'Antidepressiver › SSRI', 'Antidepressiver › SNRI'])
    expect(grupper.at(-1)).toBe('Andre stoffer')
    expect(grupper.indexOf('Stimulanter')).toBeLessThan(grupper.indexOf('Cannabinoider'))
    expect(navnene(screen.getByRole('list', { name: 'Cannabinoider' }))).toEqual(['CBD', 'THC'])
  })

  it('sier fra når kurateringene ikke kan hentes, og prøver igjen', async () => {
    const k = klient()
    vi.mocked(k.kurateringer).mockRejectedValueOnce(new Error('Nettverksfeil'))
    await vis({ kuratering: k })
    fireEvent.change(fane(), { target: { value: '1' } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/Fikk ikke hentet kurateringene. Nettverksfeil/)
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    expect(await screen.findByRole('list', { name: 'Fagsidene' })).toBeTruthy()
  })

  it('har ingen fane uten kurateringene', async () => {
    await vis()
    expect(screen.queryByRole('slider', { name: 'Vis' })).toBeNull()
  })
})

describe('arkivet og papirkurven', () => {
  it('arkiverer et stoff fra menyen i redigeringen, viser det i arkivet, og angrer', async () => {
    const lager = await vis()
    await rediger()
    await velg('Arkiver', await meny('Teststoff'))
    expect(lager.arkiverStoff).toHaveBeenCalledWith('teststoff', true)
    expect(await screen.findByText('Teststoff er arkivert.')).toBeTruthy()

    await handling('Ferdig')
    const arkiv = await apne('Arkiv')
    expect(within(arkiv).getByRole('link', { name: 'Teststoff' }).getAttribute('href')).toBe('#/stoff/teststoff')
    await angre()
    await waitFor(() => expect(lager.arkiverStoff).toHaveBeenLastCalledWith('teststoff', false))
    await waitFor(() => expect(within(arkiv).getByText('Ingenting er arkivert.')).toBeTruthy())
  })

  it('lar den som ikke kan endre registeret, lese det og arkivet, men ikke endre noe eller rydde papirkurven', async () => {
    const lager = lagLager()
    lager.data.struktur = endreStruktur(lager.data.struktur, { type: 'sett-status', stoff: 'teststoff', status: 'arkivert' })
    await vis({ kanEndre: false, lager })
    const toppmeny = screen.getByRole('navigation', { name: 'Toppmeny' })
    expect(within(toppmeny).queryByRole('button', { name: 'Rediger stoffregisteret' })).toBeNull()
    const arkiv = await apne('Arkiv')
    expect(within(arkiv).getByRole('link', { name: 'Teststoff' })).toBeTruthy()
    expect(within(arkiv).queryAllByRole('button')).toEqual([])
    expect(lager.rydd).not.toHaveBeenCalled()
  })

  it('rydder papirkurven når den som kan endre registeret, åpner det', async () => {
    const lager = await vis()
    await waitFor(() => expect(lager.rydd).toHaveBeenCalledOnce())
  })

  it('lar alle med rett til registeret slette en side med bare et navn, men bare systemarkitektene ser papirkurven', async () => {
    const lager = await vis()
    expect(screen.queryByRole('heading', { name: 'Papirkurv' })).toBeNull()
    await rediger()
    // Bupropion har innhold: andre enn systemarkitektene kan bare arkivere den.
    const bupropion = await meny('Bupropion')
    expect(within(bupropion).getByRole('button', { name: 'Arkiver' })).toBeTruthy()
    expect(within(bupropion).queryByRole('button', { name: /^Slett/ })).toBeNull()
    await userEvent.keyboard('{Escape}')

    await velg('Slett', await meny('Teststoff'))
    expect(lager.slettStoff).toHaveBeenCalledWith('teststoff')
    expect(await screen.findByText('Teststoff er slettet.')).toBeTruthy()
  })

  it('viser papirkurven for administratorer, med gjenoppretting og tømming', async () => {
    const lager = lagLager()
    lager.data.struktur = endreStruktur(lager.data.struktur, { type: 'sett-status', stoff: 'teststoff', status: 'papirkurv' })
    await vis({ admin: true, lager })
    const papirkurv = await apne('Papirkurv')
    expect(within(papirkurv).getByText(/slettes for godt etter 30 dager/)).toBeTruthy()
    expect(within(papirkurv).getByRole('link', { name: 'Teststoff' })).toBeTruthy()

    // Tømmingen står i overskriften til seksjonen, ikke i innholdet.
    const seksjon = screen.getByRole('region', { name: 'Papirkurv' })
    await userEvent.click(within(seksjon).getByRole('button', { name: 'Tøm papirkurven' }))
    await userEvent.click(within(seksjon).getByRole('button', { name: 'Bekreft tømming' }))
    expect(lager.tomPapirkurven).toHaveBeenCalled()
    await waitFor(() => expect(within(papirkurv).getByText('Papirkurven er tom.')).toBeTruthy())
  })
})

describe('redigeringen', () => {
  it('lager, gir nytt navn til og sletter en kategori, og viser det med en gang i lesevisningen', async () => {
    const lager = await vis()
    await rediger()
    expect(screen.getByText(/Stoffene står alltid alfabetisk/)).toBeTruthy()

    await userEvent.type(screen.getByRole('textbox', { name: 'Ny kategori' }), 'Testkategori{Enter}')
    expect(lager.opprettKategori).toHaveBeenCalledWith('Testkategori', null)
    await screen.findByRole('heading', { level: 3, name: 'Testkategori' })

    await velg('Gi nytt navn', await meny('Testkategori'))
    const felt = screen.getByRole('textbox', { name: 'Nytt navn på Testkategori' })
    await userEvent.clear(felt)
    await userEvent.type(felt, 'Omdøpt{Enter}')
    expect(lager.endreKategori).toHaveBeenCalledWith('ny-1', 'Omdøpt')
    await screen.findByRole('heading', { level: 3, name: 'Omdøpt' })

    // En tom kategori kan alle slette, men først når slettingen er bekreftet.
    const omdopt = await meny('Omdøpt')
    await velg('Slett', omdopt)
    expect(lager.slettKategori).not.toHaveBeenCalled()
    await velg('Bekreft sletting', omdopt)
    expect(lager.slettKategori).toHaveBeenCalledWith('ny-1')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Omdøpt' })).toBeNull())

    await handling('Ferdig')
    expect(screen.queryByRole('textbox', { name: 'Ny kategori' })).toBeNull()
  })

  it('flytter en kategori ned fra menyen, men ikke den øverste opp', async () => {
    const lager = await vis()
    await rediger()
    const forste = screen.getAllByRole('heading', { level: 3 })[0]!.textContent!
    const menyen = await meny(forste)
    expect(within(menyen).queryByRole('button', { name: 'Flytt opp' })).toBeNull()
    await velg('Flytt ned', menyen)
    expect(lager.flyttKategori).toHaveBeenCalledWith(forste, null, 1)
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 3 })[1]!.textContent).toBe(forste))
  })

  it('gjør en underkategori til en egen kategori fra menyen', async () => {
    const lager = await vis()
    await rediger()
    const menyen = await meny('NDRI')
    await velg('Flytt til', menyen)
    await velg('Egen kategori', menyen)
    const ndri = kategoriid('Antidepressiver', 'NDRI')
    expect(lager.flyttKategori).toHaveBeenCalledWith(ndri, null, expect.any(Number))
    expect(await screen.findByRole('heading', { level: 3, name: 'NDRI' })).toBeTruthy()
  })

  it('lar bare administratorer slette en kategori med stoffer', async () => {
    await vis()
    await rediger()
    const menyen = await meny('Antidepressiver')
    expect(within(menyen).getByRole('button', { name: 'Arkiver' })).toBeTruthy()
    expect(within(menyen).queryByRole('button', { name: 'Slett' })).toBeNull()
    cleanup()
    await vis({ admin: true })
    await rediger()
    expect(within(await meny('Antidepressiver')).getByRole('button', { name: 'Slett' })).toBeTruthy()
  })

  it('lukker og åpner kategoriene, hver for seg og alle på en gang', async () => {
    await vis()
    await rediger()
    const stoffer = () => screen.queryByRole('list', { name: 'Stoffene i SSRI' })
    expect(stoffer()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Skjul innholdet i Antidepressiver' }))
    expect(screen.getByRole('button', { name: 'Vis innholdet i Antidepressiver' }).getAttribute('aria-expanded')).toBe('false')
    // «Lukk alle» lukker kategoriene øverst, så bare overskriftene deres står igjen.
    await userEvent.click(screen.getByRole('button', { name: 'Lukk alle' }))
    const kategorier = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((n) => n !== 'Andre stoffer')
    for (const navn of kategorier) expect(screen.getByRole('button', { name: `Vis innholdet i ${navn}` })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Åpne alle' }))
    expect(screen.queryAllByRole('button', { name: /^Vis innholdet i/ })).toHaveLength(0)
    expect(stoffer()).toBeTruthy()
  })

  it('legger et stoff i en kategori fra menyen, og tar det ut igjen', async () => {
    const lager = await vis()
    await rediger()
    const ssri = kategoriid('Antidepressiver', 'SSRI')
    const menyen = await meny('Teststoff')
    await velg('Flytt til', menyen)
    await velg('SSRI', menyen)
    expect(lager.plasserStoff).toHaveBeenCalledWith('teststoff', null, ssri)
    // Stoffet står nå under SSRI, og ikke lenger i «Andre stoffer».
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Stoffene i SSRI' })).getByText('Teststoff')).toBeTruthy())
    expect(within(screen.getByRole('list', { name: 'Stoffene i Andre stoffer' })).queryByText('Teststoff')).toBeNull()
    await velg('Ta ut av SSRI', await meny('Teststoff'))
    expect(lager.plasserStoff).toHaveBeenLastCalledWith('teststoff', ssri, null)
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Stoffene i SSRI' })).queryByText('Teststoff')).toBeNull())
  })
})

describe('en ny fagside', () => {
  it('sier fra når siden er laget, men ikke kom i kategorien, og åpner den når man prøver igjen', async () => {
    const lager = lagLager()
    const opprettSide = vi.fn(async (navn: string, slug: string) => {
      lager.data.sider = [...lager.data.sider, { id: slug, slug, navn, innhold: false, oppsummering: null }]
    })
    vi.mocked(lager.plasserStoff).mockRejectedValueOnce(new Error('Kategorien finnes ikke lenger.'))
    render(
      <TipsLag>
        <Side lager={lager} admin opprettSide={opprettSide} />
      </TipsLag>,
    )
    await screen.findByText(/stoffer i \d+ kategorier/)
    await rediger()
    await userEvent.type(screen.getByRole('textbox', { name: 'Ny fagside' }), 'Nystoff')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kategori' }), kategoriid('Opioider'))
    await userEvent.click(screen.getByRole('button', { name: 'Lag fagside' }))
    expect(opprettSide).toHaveBeenCalledWith('Nystoff', 'nystoff', expect.objectContaining({ id: expect.any(String) }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Fagsiden «Nystoff» er laget, men ble ikke lagt i kategorien: Kategorien finnes ikke lenger.',
    )
    // Siden står nå i registeret; et nytt forsøk åpner den i stedet for å lage en til.
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Stoffene i Andre stoffer' })).getByText('Nystoff')).toBeTruthy())
    await userEvent.click(screen.getByRole('button', { name: 'Lag fagside' }))
    expect(window.location.hash).toBe('#/stoff/nystoff')
    expect(opprettSide).toHaveBeenCalledTimes(1)
  })

  it('fører siden og plasseringen som én endring, med oppsummeringen som ble skrevet', async () => {
    const lager = lagLager()
    const endringer: Endringskontekst[] = []
    lager.medEndring = vi.fn((endring: Endringskontekst) => {
      endringer.push(endring)
      return lager
    })
    const opprettSide = vi.fn(async (navn: string, slug: string) => {
      lager.data.sider = [...lager.data.sider, { id: slug, slug, navn, innhold: false, oppsummering: null }]
    })
    render(
      <TipsLag>
        <Side lager={lager} admin opprettSide={opprettSide} />
      </TipsLag>,
    )
    await screen.findByText(/stoffer i \d+ kategorier/)
    await rediger()
    const skjema = screen.getByRole('textbox', { name: 'Ny fagside' }).closest('form')!
    await userEvent.type(screen.getByRole('textbox', { name: 'Ny fagside' }), 'Annetstoff')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kategori' }), kategoriid('Opioider'))
    await userEvent.click(within(skjema).getByRole('button', { name: 'Legg til en kort oppsummering (valgfri)' }))
    await userEvent.type(within(skjema).getByRole('textbox', { name: /Kort oppsummering/ }), 'Ny side for Annetstoff')
    await userEvent.click(within(skjema).getByRole('button', { name: 'Lag fagside' }))
    await waitFor(() => expect(lager.plasserStoff).toHaveBeenCalledWith('annetstoff', null, kategoriid('Opioider')))
    const endring = (opprettSide.mock.calls[0] as unknown[])[2] as Endringskontekst
    expect(endring).toEqual({ id: expect.any(String), oppsummering: 'Ny side for Annetstoff' })
    // Plasseringen går gjennom lageret for den samme handlingen.
    expect(endringer).toEqual([endring])
  })
})

describe('på fagsiden', () => {
  /** Menyen og meldingen øverst på fagsiden til stoffet, slik `Stoffside` viser dem. */
  async function visFagside(slug: string, { admin = false, kanEndre = true, lager = lagLager() } = {}) {
    render(
      <TipsLag>
        <Side lager={lager} admin={admin} kanEndre={kanEndre}>
          <Registerhandlingskilde>
            <Fagsidebanner slug={slug} />
            <Fagsidemeny slug={slug} />
          </Registerhandlingskilde>
        </Side>
      </TipsLag>,
    )
    await waitFor(() => expect(lager.les).toHaveBeenCalled())
    return lager
  }

  it('arkiverer og sletter fagsiden fra menyen, og henter den tilbake fra meldingen', async () => {
    const lager = await visFagside('teststoff')
    await userEvent.click(await screen.findByRole('button', { name: 'Mer for fagsiden' }))
    expect(screen.getByRole('button', { name: /Slett fagsiden/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Arkiver fagsiden/ }))
    expect(lager.arkiverStoff).toHaveBeenCalledWith('teststoff', true)
    // En arkivert side har ingen meny, men en melding som henter den tilbake.
    expect(await screen.findByText(/Fagsiden er arkivert/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Mer for fagsiden' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Hent tilbake' }))
    expect(lager.arkiverStoff).toHaveBeenLastCalledWith('teststoff', false)
    expect(await screen.findByRole('button', { name: 'Mer for fagsiden' })).toBeTruthy()
  })

  it('gir ingen meny for registeret og ingen «Hent tilbake» til den som ikke kan endre det', async () => {
    const lager = lagLager()
    lager.data.struktur = endreStruktur(lager.data.struktur, { type: 'sett-status', stoff: 'teststoff', status: 'arkivert' })
    await visFagside('teststoff', { kanEndre: false, lager })
    expect(await screen.findByText(/Fagsiden er arkivert/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Hent tilbake' })).toBeNull()
    cleanup()
    await visFagside('sertralin', { kanEndre: false })
    expect(screen.queryByRole('button', { name: 'Mer for fagsiden' })).toBeNull()
  })

  it('lar systemarkitektene slette en fagside med innhold, også når fortolkningen har en analyse for stoffet', async () => {
    await visFagside('bupropion', { admin: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Mer for fagsiden' }))
    expect(screen.getByRole('button', { name: /Arkiver fagsiden/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Slett fagsiden/ })).toBeTruthy()
  })

  it('sier når en fagside i papirkurven slettes for godt, og gjenoppretter den', async () => {
    const lager = lagLager()
    lager.data.struktur = endreStruktur(lager.data.struktur, { type: 'sett-status', stoff: 'teststoff', status: 'papirkurv' })
    await visFagside('teststoff', { admin: true, lager })
    expect(await screen.findByText(/Fagsiden ligger i papirkurven og slettes for godt/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Gjenopprett' }))
    expect(lager.gjenopprettStoff).toHaveBeenCalledWith('teststoff')
    await waitFor(() => expect(screen.queryByText(/Fagsiden ligger i papirkurven/)).toBeNull())
  })
})

describe('når registeret ikke kan hentes', () => {
  it('sier fra, og prøver igjen', async () => {
    const lager = lagLager()
    vi.mocked(lager.les).mockRejectedValueOnce(new Error('Stoffregisteret er ikke satt opp i databasen ennå.'))
    render(
      <TipsLag>
        <Side lager={lager} admin={false} />
      </TipsLag>,
    )
    expect((await screen.findByRole('alert')).textContent).toContain('Stoffregisteret er ikke satt opp i databasen ennå.')
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    expect(await screen.findByText(/stoffer i \d+ kategorier/)).toBeTruthy()
  })
})
