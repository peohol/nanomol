// @vitest-environment jsdom
/**
 * Diskusjonsmenyen til høyre på en fagside eller fortolkningsside: boblen med
 * merket for noe nytt, åpning og lukking med knappene, kategoriene og
 * trådene, en ny tråd med ny kategori, søket, arkivet, én tråd med det bare
 * forfatteren eller en administrator ser, sletting og flytting til en annen
 * side, en tråd åpnet fra et varsel, menyen maksimert som helside, og
 * sanntiden (det andre skriver, kommer opp av seg selv).
 *
 * Økten og kallene mot databasen er erstattet; det er skjermbildene som prøves.
 * Dra-og-slipp prøves ikke her: testmiljøet har ingen peker (se `useSortering`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Profil } from '@delt/profil'
import type { Diskusjonsoversikt, Diskusjonssider, Diskusjonstraad } from '../diskusjoner/modell'

function profil(id: string, fornavn: string, ekstra: Partial<Profil> = {}): Profil {
  return {
    id,
    username: fornavn.toLowerCase(),
    first_name: fornavn,
    last_name: 'Nordmann',
    role: 'user',
    avatar_path: null,
    must_change_password: false,
    onboarding_completed: true,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    ...ekstra,
  }
}

const tilstand = vi.hoisted(() => ({ meg: null as unknown as Profil }))
const KARI = profil('kari', 'Kari')
const OLA = profil('ola', 'Ola')
const ADMIN = profil('admin', 'Anne', { role: 'admin' })

const DOK = (tekst: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
const KL = '2026-09-30T10:00:00Z'

const traad = (id: string, kategori_id: string | null, posisjon: number, tittel: string, ekstra = {}) => ({
  id,
  kategori_id,
  forfatter_id: 'ola',
  tittel,
  posisjon,
  opprettet_kl: KL,
  arkivert_kl: null,
  siste_kl: KL,
  kommentarer: 1,
  nye_kommentarer: 0,
  usett: false,
  hjerter: 0,
  mitt_hjerte: false,
  ...ekstra,
})

const OVERSIKT: Diskusjonsoversikt = {
  kan_moderere: false,
  kategorier: [
    { id: 'dos', navn: 'Dosering', emoji: '💊', posisjon: 0 },
    { id: 'biv', navn: 'Bivirkninger', emoji: '🩺', posisjon: 1 },
  ],
  diskusjoner: [
    traad('t1', 'dos', 0, 'Nyresvikt', { usett: true, nye_kommentarer: 1 }),
    traad('t2', 'dos', 1, 'Barn'),
    traad('t3', 'biv', 0, 'Kvalme', { usett: true }),
    traad('t4', null, 0, 'Uten hjem'),
    traad('t5', 'biv', 1, 'Gammel sak', { arkivert_kl: '2026-09-29T10:00:00Z' }),
  ],
}

const TRAAD: Diskusjonstraad = {
  id: 't1',
  side: 'stoff:litium',
  kan_moderere: false,
  kategori_id: 'dos',
  forfatter_id: 'ola',
  tittel: 'Nyresvikt',
  tekst: DOK('Hvordan doserer vi ved nyresvikt?'),
  skjult: false,
  kan_vises: false,
  opprettet_kl: KL,
  endret_kl: null,
  arkivert_kl: null,
  hjerter: 1,
  mitt_hjerte: false,
  lest_kl: '2026-09-30T12:00:00Z',
  sist_sett: null,
  kommentarer: [
    { id: 'k1', forelder_id: null, forfatter_id: 'kari', tekst: DOK('Halver dosen.'), slettet: false, skjult: false, opprettet_kl: KL, endret_kl: null, hjerter: 0, mitt_hjerte: false },
    { id: 'k2', forelder_id: null, forfatter_id: 'ola', tekst: DOK('Takk!'), slettet: false, skjult: false, opprettet_kl: KL, endret_kl: null, hjerter: 0, mitt_hjerte: false },
  ],
}

const SIDER: Diskusjonssider = {
  fagsider: [
    { side: 'stoff:litium', navn: 'Litium' },
    { side: 'stoff:valproat', navn: 'Valproat' },
  ],
  fortolkninger: [{ side: 'fortolkning:li', navn: 'Fortolkning av Litium' }],
  grupper: [],
}

/** Diskusjonene på siden en tråd flyttes til. */
const VALPROAT: Diskusjonsoversikt = {
  kan_moderere: false,
  kategorier: [{ id: 'vdos', navn: 'Dosering', emoji: '💊', posisjon: 0 }],
  diskusjoner: [],
}

const api = vi.hoisted(() => ({
  hentDiskusjoner: vi.fn(),
  hentDiskusjonstraad: vi.fn(),
  hentDiskusjonstekster: vi.fn(),
  merkDiskusjonSett: vi.fn(async () => {}),
  opprettKategori: vi.fn(async () => 'ny-kat'),
  endreKategori: vi.fn(async () => {}),
  flyttKategoriTil: vi.fn(async () => {}),
  losOppKategori: vi.fn(async () => {}),
  opprettDiskusjon: vi.fn(async () => 'ny-traad'),
  settTittel: vi.fn(async () => {}),
  settTekst: vi.fn(async () => {}),
  flyttDiskusjonTil: vi.fn(async () => {}),
  arkiverDiskusjon: vi.fn(async () => {}),
  flyttDiskusjonTilSide: vi.fn(async () => {}),
  slettDiskusjon: vi.fn(async () => {}),
  skjuling: { skjul: vi.fn(async () => {}), vis: vi.fn(async () => {}), fjern: vi.fn(async () => {}) },
  opprettKommentar: vi.fn(async () => {}),
  endreKommentar: vi.fn(async () => {}),
  slettKommentar: vi.fn(async () => {}),
  settHjerte: vi.fn(async () => {}),
  hentApen: vi.fn(),
  lagreApen: vi.fn(async () => {}),
  hentBredde: vi.fn(),
  lagreBredde: vi.fn(async () => {}),
}))

vi.mock('../diskusjoner/api', () => api)

/** Dørklokken: abonnementene menyen har, så testen kan ringe og si fra om kanalen. */
const klokke = vi.hoisted(() => {
  const abonnementer = new Set<{ side: string; valg: import('../sanntid/dorklokke').Dorklokkevalg }>()
  return {
    abonnementer,
    abonnerPaDiskusjoner: (side: string | null, valg: import('../sanntid/dorklokke').Dorklokkevalg) => {
      const a = { side: side ?? '', valg }
      abonnementer.add(a)
      // Kanalen kobles til som i appen, rett etter at abonnementet er startet.
      queueMicrotask(() => abonnementer.has(a) && valg.vedStatus('tilkoblet'))
      return () => void abonnementer.delete(a)
    },
    /** Noe er endret i tråden (eller i flere, med `null`) på siden. */
    ring: (diskusjon: string | null, side = 'stoff:litium') => {
      for (const a of abonnementer) if (a.side === side) a.valg.vedRinging(1, { side, diskusjon_id: diskusjon })
    },
    status: (status: import('../sanntid/dorklokke').Kanalstatus) => {
      for (const a of abonnementer) a.valg.vedStatus(status)
    },
  }
})
vi.mock('../diskusjoner/sanntid', () => ({ abonnerPaDiskusjoner: klokke.abonnerPaDiskusjoner }))
vi.mock('../auth/okt', () => ({ useProfil: () => tilstand.meg, useOkt: () => ({}) }))
vi.mock('../auth/avatarer', () => ({ useAvatarlenker: () => new Map() }))
vi.mock('../auth/api', () => ({ hentProfilkortFor: vi.fn(async (ider: readonly string[]) => [KARI, OLA, ADMIN].filter((p) => ider.includes(p.id))) }))

const { Diskusjonsmeny } = await import('../components/diskusjoner/Diskusjonsmeny')
const { sidenSomVises, taDiskusjon, visDiskusjon } = await import('../components/diskusjoner/diskusjonsvisning')
const { usePeriodetaster } = await import('../personal/kalender/deler')

beforeAll(() => {
  Element.prototype.scrollIntoView ??= function () {}
  Element.prototype.scrollTo ??= function () {}
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // TipTap måler markøren; jsdom har ingen oppsett å måle i.
  document.elementFromPoint ??= () => null
  Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

beforeEach(() => {
  tilstand.meg = KARI
  // Databasen sier om den innloggede kan moderere siden; i testene er det moderatoren Anne.
  const moderator = () => tilstand.meg.id === ADMIN.id
  api.hentDiskusjoner.mockImplementation(async (side: string) => ({
    ...(side === 'stoff:valproat' ? VALPROAT : OVERSIKT),
    kan_moderere: moderator(),
  }))
  api.hentDiskusjonstraad.mockImplementation(async () => ({ ...TRAAD, kan_moderere: moderator() }))
  api.hentDiskusjonstekster.mockResolvedValue([
    { id: 't2', tittel: 'Barn', tekster: ['Dosering hos barn under 12 år'] },
    { id: 't5', tittel: 'Gammel sak', tekster: ['Kvalme og dosering'] },
  ])
  api.hentApen.mockResolvedValue(null)
  api.hentBredde.mockResolvedValue(null)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const meny = () => screen.getByRole('complementary', { name: 'Diskusjoner om fagsiden til litium' })
const panel = () => meny().querySelector<HTMLElement>('.diskusjonspanel')!
const flyttelag = () => within(within(panel()).getByRole('dialog', { name: 'Flytt tråden' })).getByRole('form', { name: 'Flytt tråden' })
const boble = () => meny().querySelector<HTMLElement>('.diskusjonsboble')!

async function vis() {
  const bruker = userEvent.setup()
  render(<Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />)
  await within(meny()).findByRole('button', { name: 'Vis diskusjoner om fagsiden til litium, 2 med nytt' })
  return bruker
}

async function apne() {
  const bruker = await vis()
  await bruker.click(boble())
  await within(panel()).findByRole('heading', { name: /^Dosering/ })
  return bruker
}

describe('boblen', () => {
  it('står alene når menyen er lukket, med et merke for trådene med noe nytt, og gir plass i appen', async () => {
    await vis()
    expect(panel().hidden).toBe(true)
    expect(boble().hidden).toBe(false)
    expect(within(meny()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Vis diskusjoner om fagsiden til litium, 2 med nytt'])
    expect(boble().querySelector('.nyttmerke')!.textContent).toBe('2')
    // Teksten den viser med pekeren over, sier hvilken side diskusjonene gjelder; navnet er knappens.
    expect(boble().querySelector('.diskusjonsboble__tittel')!.textContent).toBe('Diskusjoner om fagsiden til litium')
    expect(boble().textContent).toContain('Trykk for å vise')
    expect(document.documentElement.dataset.diskusjonsmeny).toBe('lukket')
  })

  it('åpner ikke menyen når pekeren bare kommer inn over den', async () => {
    await vis()
    fireEvent.mouseEnter(boble())
    fireEvent.mouseEnter(meny())
    expect(panel().hidden).toBe(true)
  })

  it('åpner menyen med et trykk, lagrer det på brukeren og gir plass i appen', async () => {
    await apne()
    expect(boble().hidden).toBe(true)
    expect(api.lagreApen).toHaveBeenCalledWith(true)
    expect(document.documentElement.dataset.diskusjonsmeny).toBe('apen')
    // Overskriften sier hvilken side diskusjonene gjelder, på én linje uten sidenavnet under.
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe('Diskusjoner om fagsiden til litium')
    expect(panel().querySelector('.diskusjonspanel__side')).toBeNull()
    // Står åpen til lukkeknappen trykkes, også når pekeren går ut.
    fireEvent.mouseLeave(meny())
    expect(panel().hidden).toBe(false)
  })

  it('har ingen knapp for å holde menyen åpen, men «Maksimer» og «Lukk» i den rekkefølgen', async () => {
    await apne()
    const topp = panel().querySelector<HTMLElement>('.diskusjonspanel__topp')!
    expect(within(topp).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Maksimer', 'Lukk diskusjonene'])
  })

  it('lukkes med lukkeknappen, tilbake til boblen, og lagrer det', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: 'Lukk diskusjonene' }))
    expect(panel().hidden).toBe(true)
    expect(boble().hidden).toBe(false)
    expect(api.lagreApen).toHaveBeenLastCalledWith(false)
    expect(document.documentElement.dataset.diskusjonsmeny).toBe('lukket')
  })

  it('flytter fokus til lukkeknappen når den åpnes, og tilbake til boblen når den lukkes', async () => {
    const bruker = await vis()
    boble().focus()
    await bruker.keyboard('{Enter}')
    const lukk = within(panel()).getByRole('button', { name: 'Lukk diskusjonene' })
    await waitFor(() => expect(document.activeElement).toBe(lukk))
    await bruker.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(boble()))
    expect(panel().hidden).toBe(true)
  })

  it('står åpen med Escape, uten at tasten går videre til siden bak', async () => {
    await apne()
    const bak = vi.fn()
    window.addEventListener('keydown', bak)
    fireEvent.keyDown(within(panel()).getByRole('searchbox', { name: 'Søk i trådene' }), { key: 'Escape' })
    window.removeEventListener('keydown', bak)
    expect(bak).not.toHaveBeenCalled()
    expect(panel().hidden).toBe(false)
  })

  it('står åpen fra start når brukeren hadde den åpen', async () => {
    api.hentApen.mockResolvedValue(true)
    render(<Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />)
    await waitFor(() => expect(panel().hidden).toBe(false))
    expect(boble().hidden).toBe(true)
  })

  it('står åpen når brukeren åpnet den før det lagrede valget kom fram', async () => {
    let svar: (apen: boolean) => void = () => undefined
    api.hentApen.mockReturnValue(new Promise((ferdig) => (svar = ferdig)))
    await apne()
    await act(async () => svar(false))
    expect(panel().hidden).toBe(false)
  })

  it('har en kant som kan dras når den er åpen, og står i bredden brukeren har dratt den til', async () => {
    api.hentBredde.mockResolvedValue(600)
    const bruker = userEvent.setup()
    const { unmount } = render(<Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />)
    const rot = document.documentElement.style
    await waitFor(() => expect(rot.getPropertyValue('--diskusjonsbredde')).toBe('600px'))
    expect(within(meny()).queryByRole('separator', { name: 'Bredden på diskusjonene' })).toBeNull()
    await bruker.click(boble())
    expect(within(meny()).getByRole('separator', { name: 'Bredden på diskusjonene' })).toBeTruthy()
    unmount()
    expect(rot.getPropertyValue('--diskusjonsbredde')).toBe('')
  })

  it('lar bredden brukeren endrer, vinne over en lagret bredde som kommer for sent', async () => {
    let svar: (bredde: number) => void = () => undefined
    api.hentBredde.mockReturnValue(new Promise((ferdig) => (svar = ferdig)))
    await apne()
    fireEvent.keyDown(within(meny()).getByRole('separator', { name: 'Bredden på diskusjonene' }), { key: 'Home' })
    const valgt = document.documentElement.style.getPropertyValue('--diskusjonsbredde')
    await act(async () => svar(600))
    expect(document.documentElement.style.getPropertyValue('--diskusjonsbredde')).toBe(valgt)
  })
})

describe('siden menyen viser', () => {
  it('meldes så lenge menyen står, så en lenke til en tråd vet om den alt er der (#970)', async () => {
    const { unmount, rerender } = render(<Diskusjonsmeny side="personal:3f1e2d4c-0000-4000-8000-0000000000aa" emne="Personal" sider={SIDER} />)
    expect(sidenSomVises()).toBe('personal:3f1e2d4c-0000-4000-8000-0000000000aa')
    rerender(<Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />)
    expect(sidenSomVises()).toBe('stoff:litium')
    unmount()
    expect(sidenSomVises()).toBeNull()
  })
})

describe('maksimert', () => {
  it('dekker vinduet med oversikten, gjør resten inert og går tilbake til menyen med Escape', async () => {
    const bruker = userEvent.setup()
    const { container } = render(
      <div className="app">
        <main>Siden bak</main>
        <Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />
      </div>,
    )
    await bruker.click(await within(meny()).findByRole('button', { name: 'Vis diskusjoner om fagsiden til litium, 2 med nytt' }))
    const knapp = within(panel()).getByRole('button', { name: 'Maksimer' })
    expect(knapp.getAttribute('aria-pressed')).toBe('false')
    expect(knapp.getAttribute('title')).toBe('Maksimer')
    await bruker.click(knapp)
    expect(meny().hasAttribute('data-helside')).toBe(true)
    expect(knapp.getAttribute('aria-pressed')).toBe('true')
    expect(knapp.getAttribute('title')).toBe('Gjenopprett')
    expect(container.querySelector('main')!.hasAttribute('inert')).toBe(true)
    // Ingen kant å dra, og pekeren som går ut, lukker ingenting.
    expect(within(meny()).queryByRole('separator')).toBeNull()
    fireEvent.mouseLeave(meny())
    expect(panel().hidden).toBe(false)
    expect(within(panel()).getByRole('heading', { name: /^Dosering/ })).toBeTruthy()

    const bak = vi.fn()
    window.addEventListener('keydown', bak)
    fireEvent.keyDown(knapp, { key: 'Escape' })
    window.removeEventListener('keydown', bak)
    expect(bak).not.toHaveBeenCalled()
    expect(meny().hasAttribute('data-helside')).toBe(false)
    expect(container.querySelector('main')!.hasAttribute('inert')).toBe(false)
    // Tilbake i menyen, åpen som før.
    expect(panel().hidden).toBe(false)
  })

  it('lukkes helt med lukkeknappen, rett til boblen', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
    expect(meny().hasAttribute('data-helside')).toBe(true)
    await bruker.click(within(panel()).getByRole('button', { name: 'Lukk diskusjonene' }))
    expect(meny().hasAttribute('data-helside')).toBe(false)
    expect(panel().hidden).toBe(true)
    expect(boble().hidden).toBe(false)
    expect(api.lagreApen).toHaveBeenLastCalledWith(false)
  })

  it('gjør også en side som kommer til underveis, inert', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
    const ny = document.createElement('main')
    act(() => meny().parentElement!.append(ny))
    await waitFor(() => expect(ny.hasAttribute('inert')).toBe(true))
    fireEvent.keyDown(meny(), { key: 'Escape' })
    expect(ny.hasAttribute('inert')).toBe(false)
  })

  it('går tilbake til menyen åpen også når skjermen er blitt smal mens helsiden stod', async () => {
    const knapp = document.body.appendChild(Object.assign(document.createElement('button'), { className: 'diskusjonsknapp' }))
    try {
      const bruker = await apne()
      await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
      expect(meny().hasAttribute('data-mobil')).toBe(false)
      knapp.checkVisibility = () => true
      await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
      expect(meny().hasAttribute('data-mobil')).toBe(true)
    } finally {
      knapp.remove()
    }
  })

  it('viser én tråd, og knappen går tilbake til den samme tråden i menyen', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
    expect(meny().hasAttribute('data-helside')).toBe(true)
    expect(within(panel()).getByText('Hvordan doserer vi ved nyresvikt?')).toBeTruthy()
    await bruker.click(within(panel()).getByRole('button', { name: 'Maksimer' }))
    expect(meny().hasAttribute('data-helside')).toBe(false)
    expect(within(panel()).getByText('Hvordan doserer vi ved nyresvikt?')).toBeTruthy()
    expect(panel().hidden).toBe(false)
  })
})

describe('lista', () => {
  it('viser kategoriene med trådene i rekkefølge, «Ukategoriserte» øverst og arkivet lukket nederst', async () => {
    await apne()
    const kategorier = within(panel()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(kategorier).toEqual(['🫧Ukategoriserte', '💊Dosering1', '🩺Bivirkninger1', 'Arkiv1'])
    const dosering = panel().querySelector<HTMLElement>('[data-kategori="dos"]')!
    expect(within(dosering).getAllByRole('button', { name: /Nyresvikt|Barn/ }).map((b) => b.dataset.traad)).toEqual(['t1', 't2'])
    expect(within(dosering).getByRole('button', { name: /Nyresvikt/ }).querySelector('.nyttprikk')).toBeTruthy()
    // «Ukategoriserte» har ingen knapp for en ny tråd.
    const uten = panel().querySelector<HTMLElement>('.diskusjonskategori--ukategorisert')!
    expect(within(uten).queryByRole('button', { name: 'Ny tråd' })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: /Gammel sak/ })).toBeNull()
  })

  it.each([
    ['den som startet dem', () => OLA, true],
    ['en moderator', () => ADMIN, true],
    ['andre', () => KARI, false],
  ])('lar trådene dras av %s', async (_, hvem, dras) => {
    tilstand.meg = hvem()
    await apne()
    const rader = panel().querySelectorAll<HTMLElement>('.traadrad[data-dnd-id]')
    expect(rader.length).toBe(4)
    for (const rad of rader) {
      expect(rad.dataset.slag).toBe(dras ? 'traad' : 'traad-laast')
      expect(rad.querySelector('.draghandtak') !== null).toBe(dras)
    }
  })

  it('flytter en kategori med knappene og lagrer plassen', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: 'Handlinger for Dosering' }))
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt ned' }))
    expect(api.flyttKategoriTil).toHaveBeenCalledWith('dos', 1)
    const kategorier = [...panel().querySelectorAll('.kategoriliste > li')].map((li) => li.getAttribute('data-kategori'))
    expect(kategorier).toEqual(['biv', 'dos'])
  })

  it('løser opp en kategori etter en bekreftelse', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: 'Handlinger for Bivirkninger' }))
    await bruker.click(within(panel()).getByRole('button', { name: 'Løs opp Bivirkninger' }))
    expect(api.losOppKategori).not.toHaveBeenCalled()
    await bruker.click(within(panel()).getByRole('button', { name: /Bekreft at Bivirkninger løses opp/ }))
    expect(api.losOppKategori).toHaveBeenCalledWith('biv')
  })

  it('søker i overskriftene og innleggene, også i arkivet, og viser et utdrag', async () => {
    const bruker = await apne()
    await bruker.type(within(panel()).getByRole('searchbox', { name: 'Søk i trådene' }), 'dosering')
    const treff = await within(panel()).findByRole('list', { name: 'Treff' })
    expect(api.hentDiskusjonstekster).toHaveBeenCalledWith('stoff:litium')
    expect(within(treff).getAllByRole('button').map((b) => b.dataset.traad)).toEqual(['t2', 't5'])
    expect(treff.textContent).toContain('Dosering hos barn under 12 år')
  })
})

describe('en ny tråd', () => {
  it('lages i en ny kategori, med feil for et navn eller en emoji som er tatt eller reservert', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getAllByRole('button', { name: 'Ny tråd' }).at(-1)!)
    const skjema = within(panel()).getByRole('form', { name: 'Ny tråd' })
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Kategori' }), '＋ Ny kategori …')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Kategori' }), 'dosering')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Emoji' }), '🫧')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Overskrift' }), 'Interaksjoner')
    await bruker.click(within(skjema).getByRole('button', { name: 'Publiser' }))
    expect(within(skjema).getByRole('alert').textContent).toMatch(/reservert/)

    await bruker.click(within(skjema).getByRole('button', { name: '🧪' }))
    expect(within(skjema).getByRole('alert').textContent).toBe('En annen kategori på siden har det navnet.')
    const navn = within(skjema).getByRole('textbox', { name: 'Kategori' })
    await bruker.clear(navn)
    await bruker.type(navn, 'Interaksjoner')
    await bruker.click(within(skjema).getByRole('button', { name: 'Publiser' }))
    expect(api.opprettDiskusjon).toHaveBeenCalledWith('stoff:litium', {
      tittel: 'Interaksjoner',
      tekst: null,
      kategori: { navn: 'Interaksjoner', emoji: '🧪' },
    })
    await within(panel()).findByRole('heading', { name: 'Nyresvikt' })
  })

  it('begynner i kategorien den ble startet fra', async () => {
    const bruker = await apne()
    const biv = panel().querySelector<HTMLElement>('[data-kategori="biv"]')!
    await bruker.click(within(biv).getByRole('button', { name: 'Ny tråd' }))
    const valg = within(panel()).getByRole('combobox', { name: 'Kategori' }) as HTMLSelectElement
    expect(valg.value).toBe('biv')
  })
})

describe('sidens hurtigtaster', () => {
  /** En hurtigtast på siden bak, som D for dagsvisningen i kalenderen. */
  function Sidetaster({ dag }: { dag: () => void }) {
    usePeriodetaster(
      () => undefined,
      () => undefined,
      { d: dag },
    )
    return null
  }

  it('er ikke aktive i noen av skrivefeltene i diskusjonene, heller ikke innleggsfeltet (#975)', async () => {
    const dag = vi.fn()
    render(<Sidetaster dag={dag} />)
    const bruker = await apne()
    await bruker.click(within(panel()).getAllByRole('button', { name: 'Ny tråd' }).at(-1)!)
    const skjema = within(panel()).getByRole('form', { name: 'Ny tråd' })
    const innlegg = skjema.querySelector<HTMLElement>('[contenteditable="true"]')!
    expect(innlegg).not.toBeNull()
    innlegg.focus()
    for (const felt of [innlegg, within(skjema).getByRole('textbox', { name: 'Overskrift' })]) {
      felt.focus()
      fireEvent.keyDown(felt, { key: 'd' })
    }
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Kategori' }), '＋ Ny kategori …')
    const kategori = within(skjema).getByRole('textbox', { name: 'Kategori' })
    kategori.focus()
    fireEvent.keyDown(kategori, { key: 'd' })
    expect(dag).not.toHaveBeenCalled()

    // Utenfor diskusjonene virker tasten som før.
    act(() => kategori.blur())
    fireEvent.keyDown(document.body, { key: 'd' })
    expect(dag).toHaveBeenCalledTimes(1)
  })
})

describe('én tråd', () => {
  it('merkes som sett, men lar bare den som startet den eller en moderator styre den, og bare forfatteren endre innlegget', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await waitFor(() => expect(api.merkDiskusjonSett).toHaveBeenCalledWith({ ...TRAAD, kan_moderere: false }))

    expect(within(panel()).queryByRole('button', { name: 'Rediger innlegget' })).toBeNull()
    // Kari startet ikke tråden og er ingen moderator.
    for (const navn of ['Endre overskriften', 'Legg tråden i arkivet', 'Flytt tråden']) {
      expect(within(panel()).queryByRole('button', { name: navn })).toBeNull()
    }
    // Egen kommentar kan slettes, andres ikke.
    const kommentarer = panel().querySelectorAll<HTMLElement>('.kommentar')
    expect(within(kommentarer[0]!).getByRole('button', { name: 'Slett kommentaren' })).toBeTruthy()
    expect(within(kommentarer[1]!).queryByRole('button', { name: 'Slett kommentaren' })).toBeNull()
  })

  it.each([
    ['den som startet tråden', () => OLA],
    ['en moderator', () => ADMIN],
  ])('kan arkiveres og få ny overskrift av %s', async (_, hvem) => {
    tilstand.meg = hvem()
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    expect(within(panel()).getByRole('button', { name: 'Endre overskriften' })).toBeTruthy()
    expect(within(panel()).getByRole('button', { name: 'Flytt tråden' })).toBeTruthy()
    await bruker.click(within(panel()).getByRole('button', { name: 'Legg tråden i arkivet' }))
    await bruker.click(within(panel()).getByRole('button', { name: 'Bekreft at tråden legges i arkivet' }))
    expect(api.arkiverDiskusjon).toHaveBeenCalledWith('t1', true)
  })

  it('har «Alle tråder» fast over tråden, utenfor det som rulles, som søket i lista', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    const kropp = panel().querySelector<HTMLElement>('.diskusjonspanel__kropp')!
    expect(kropp.contains(within(panel()).getByRole('searchbox', { name: 'Søk i trådene' }))).toBe(false)
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    const tilbake = within(panel()).getByRole('button', { name: 'Alle tråder' })
    expect(kropp.contains(tilbake)).toBe(false)
    expect(within(panel()).queryByRole('searchbox')).toBeNull()
    // Overskriften og blyanten som endrer den, står også fast, under «Alle tråder».
    const overskrift = within(panel()).getByRole('heading', { name: 'Nyresvikt' })
    const blyant = within(panel()).getByRole('button', { name: 'Endre overskriften' })
    expect(kropp.contains(overskrift)).toBe(false)
    expect(overskrift.closest('.diskusjonspanel__traadhode')?.contains(blyant)).toBe(true)
    expect(panel().querySelector('.idehandlinger')?.contains(blyant)).toBe(false)
    // Hvem som skrev innlegget, og handlingene, står også fast, så et langt innlegg ikke skyver dem ned.
    const hode = overskrift.closest<HTMLElement>('.diskusjonspanel__traadhode')!
    expect(within(hode).getByText('Ola Nordmann')).toBeTruthy()
    expect(within(hode).getByRole('button', { name: 'Kopier lenke til tråden' }).textContent).toBe('Lenke')
    expect(within(hode).getByRole('button', { name: 'Flytt tråden' }).textContent).toBe('Flytt')
    // Kategorien velges i «Flytt», ikke i hodet.
    expect(within(hode).queryByRole('combobox')).toBeNull()
    expect(kropp.contains(within(panel()).getByText('Hvordan doserer vi ved nyresvikt?'))).toBe(true)
    await bruker.click(blyant)
    expect(within(panel()).getByRole('textbox', { name: 'Overskrift' }).closest('.diskusjonspanel__traadhode')).toBeTruthy()
    await bruker.keyboard('{Escape}')
    expect(within(panel()).getByRole('heading', { name: 'Nyresvikt' })).toBeTruthy()
    await bruker.click(tilbake)
    expect(within(panel()).queryByRole('button', { name: 'Alle tråder' })).toBeNull()
    expect(within(panel()).getByRole('heading', { name: /^Dosering/ })).toBeTruthy()
  })

  it('lar en moderator skjule innhold, men ikke slette andres kommentarer', async () => {
    tilstand.meg = ADMIN
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    expect(within(panel()).queryByRole('button', { name: 'Slett kommentaren' })).toBeNull()
    // Knappen på tråden sier at det er innlegget som skjules, ikke hele tråden.
    await bruker.click(within(panel()).getByRole('button', { name: 'Skjul innlegget' }))
    await bruker.click(within(panel()).getByRole('button', { name: 'Bekreft at innholdet i innlegget skjules' }))
    expect(api.skjuling.skjul).toHaveBeenCalledWith('t1', null)
    const kommentar = panel().querySelectorAll<HTMLElement>('.kommentar')[0]!
    await bruker.click(within(kommentar).getByRole('button', { name: 'Skjul innholdet i kommentaren' }))
    await bruker.click(within(kommentar).getByRole('button', { name: 'Bekreft at innholdet i kommentaren skjules' }))
    expect(api.skjuling.skjul).toHaveBeenCalledWith('t1', 'k1')
  })

  it('lar en moderator vise skjult innhold igjen, eller fjerne det for godt', async () => {
    tilstand.meg = ADMIN
    const [forste, andre] = TRAAD.kommentarer
    api.hentDiskusjonstraad.mockResolvedValue({
      ...TRAAD,
      kan_moderere: true,
      tekst: DOK(''),
      skjult: true,
      kan_vises: true,
      kommentarer: [
        { ...forste!, tekst: DOK(''), skjult: true, kan_vises: true },
        // Skjult før teksten ble tatt vare på: kan ikke vises igjen.
        { ...andre!, forfatter_id: 'kari', tekst: DOK(''), skjult: true, kan_vises: false },
      ],
    })
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    expect(await within(panel()).findAllByText('Innholdet er skjult av en moderator.')).toHaveLength(3)
    expect(within(panel()).queryByRole('button', { name: /^Skjul (innlegget|innholdet)/ })).toBeNull()

    await bruker.click(within(panel()).getByRole('button', { name: 'Vis igjen innholdet i innlegget' }))
    expect(api.skjuling.vis).toHaveBeenCalledWith('t1', null)
    const [kommentar, gammel] = panel().querySelectorAll<HTMLElement>('.kommentar')
    await bruker.click(within(kommentar!).getByRole('button', { name: 'Fjern for godt innholdet i kommentaren' }))
    expect(api.skjuling.fjern).not.toHaveBeenCalled()
    await bruker.click(within(kommentar!).getByRole('button', { name: 'Bekreft at innholdet i kommentaren fjernes for godt' }))
    expect(api.skjuling.fjern).toHaveBeenCalledWith('t1', 'k1')
    expect(within(gammel!).queryByRole('button', { name: /^Vis igjen|^Fjern for godt/ })).toBeNull()
  })

  it('lar ikke en vanlig bruker skjule eller vise igjen', async () => {
    tilstand.meg = OLA
    api.hentDiskusjonstraad.mockResolvedValue({
      ...TRAAD,
      kommentarer: [{ ...TRAAD.kommentarer[0]!, tekst: DOK(''), skjult: true, kan_vises: true }],
    })
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Innholdet er skjult av en moderator.')
    expect(within(panel()).queryByRole('button', { name: /^Skjul (innlegget|innholdet)|^Vis igjen|^Fjern for godt/ })).toBeNull()
  })

  it('er frosset i arkivet til den hentes tilbake', async () => {
    tilstand.meg = OLA
    api.hentDiskusjonstraad.mockResolvedValue({ ...TRAAD, arkivert_kl: '2026-09-29T10:00:00Z' })
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText(/Tråden kan leses, men ikke endres/)
    expect(within(panel()).queryByRole('button', { name: 'Endre overskriften' })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: 'Svar' })).toBeNull()
    await bruker.click(within(panel()).getByRole('button', { name: 'Hent tilbake' }))
    expect(api.arkiverDiskusjon).toHaveBeenCalledWith('t1', false)
  })

  it('lar heller ikke en moderator skjule noe i arkivet', async () => {
    tilstand.meg = ADMIN
    api.hentDiskusjonstraad.mockResolvedValue({ ...TRAAD, kan_moderere: true, arkivert_kl: '2026-09-29T10:00:00Z' })
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText(/Tråden kan leses, men ikke endres/)
    expect(within(panel()).queryByRole('button', { name: /^Skjul (innlegget|innholdet)/ })).toBeNull()
  })

  it('kan slettes av den som startet den bare til andre har skrevet i den', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    // Kari har kommentert.
    expect(within(panel()).queryByRole('button', { name: 'Slett tråden' })).toBeNull()
    cleanup()

    api.hentDiskusjonstraad.mockResolvedValue({ ...TRAAD, kommentarer: TRAAD.kommentarer.filter((k) => k.forfatter_id === 'ola') })
    const igjen = await apne()
    await igjen.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await igjen.click(within(panel()).getByRole('button', { name: 'Slett tråden' }))
    expect(api.slettDiskusjon).not.toHaveBeenCalled()
    const hentinger = api.hentDiskusjonstraad.mock.calls.length
    await igjen.click(within(panel()).getByRole('button', { name: 'Bekreft sletting av tråden' }))
    expect(api.slettDiskusjon).toHaveBeenCalledWith('t1')
    // Tilbake i lista, uten å prøve å hente den slettede tråden igjen.
    await within(panel()).findByRole('heading', { name: /^Dosering/ })
    expect(api.hentDiskusjonstraad).toHaveBeenCalledTimes(hentinger)
  })

  it('kan ikke slettes av andre, men av en moderator, også i arkivet', async () => {
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    expect(within(panel()).queryByRole('button', { name: 'Slett tråden' })).toBeNull()
    cleanup()

    tilstand.meg = ADMIN
    api.hentDiskusjonstraad.mockResolvedValue({ ...TRAAD, kan_moderere: true, arkivert_kl: '2026-09-29T10:00:00Z' })
    const admin = await apne()
    await admin.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText(/Tråden kan leses, men ikke endres/)
    expect(within(panel()).getByRole('button', { name: 'Slett tråden' })).toBeTruthy()
    // En arkivert tråd flyttes ikke.
    expect(within(panel()).queryByRole('button', { name: 'Flytt tråden' })).toBeNull()
  })

  it('flyttes til en annen side, i en kategori der, og følges dit', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    const sidevalg = within(skjema).getByRole('combobox', { name: 'Side' }) as HTMLSelectElement
    // Siden tråden står på, er valgt, med kategorien den står i; da er det ingenting å flytte.
    // En fortolkning hører til et fagmiljø, så en tråd fra en fagside kan ikke flyttes dit.
    expect([...sidevalg.options].map((o) => o.value)).toEqual(['stoff:litium', 'stoff:valproat', 'register:stoffregister'])
    expect(sidevalg.value).toBe('stoff:litium')
    expect(sidevalg.selectedOptions[0]!.textContent).toBe('Litium (denne siden)')
    expect((within(skjema).getByRole('combobox', { name: 'Kategori' }) as HTMLSelectElement).value).toBe('dos')
    expect(within(skjema).getByRole('button', { name: 'Flytt' })).toHaveProperty('disabled', true)

    await bruker.selectOptions(sidevalg, 'Valproat')
    const kategori = (await within(skjema).findByRole('combobox', { name: 'Kategori' })) as HTMLSelectElement
    expect(api.hentDiskusjoner).toHaveBeenCalledWith('stoff:valproat')
    expect(kategori.value).toBe('vdos')
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect(api.flyttDiskusjonTilSide).toHaveBeenCalledWith('t1', 'stoff:valproat', { id: 'vdos' })
    await waitFor(() => expect(window.location.hash).toBe('#/stoff/valproat'))
    // Menyen på den siden åpner tråden.
    expect(taDiskusjon('stoff:valproat')).toEqual({ diskusjon: 't1', kommentar: null })
  })

  it('flyttes til en ny kategori på den andre siden, med samme regler for navn og emoji', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Side' }), 'Valproat')
    await bruker.selectOptions(await within(skjema).findByRole('combobox', { name: 'Kategori' }), '＋ Ny kategori …')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Kategori' }), 'Dosering')
    await bruker.click(within(skjema).getByRole('button', { name: '🧪' }))
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect(within(skjema).getByRole('alert').textContent).toBe('En annen kategori på siden har det navnet.')
    expect(api.flyttDiskusjonTilSide).not.toHaveBeenCalled()

    const navn = within(skjema).getByRole('textbox', { name: 'Kategori' })
    await bruker.clear(navn)
    await bruker.type(navn, 'Graviditet')
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect(api.flyttDiskusjonTilSide).toHaveBeenCalledWith('t1', 'stoff:valproat', { navn: 'Graviditet', emoji: '🧪' })
  })

  it('flyttes til en annen kategori på siden den står på, sist der', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Kategori' }), '🩺 Bivirkninger')
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect(api.flyttDiskusjonTil).toHaveBeenCalledWith('t1', 'biv', Number.MAX_SAFE_INTEGER)
    expect(api.flyttDiskusjonTilSide).not.toHaveBeenCalled()
    await waitFor(() => expect(within(panel()).queryByRole('dialog')).toBeNull())
    // Tråden står åpen der den var.
    expect(within(panel()).getByText('Hvordan doserer vi ved nyresvikt?')).toBeTruthy()
  })

  it('flyttes til en ny kategori på siden den står på', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Kategori' }), '＋ Ny kategori …')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Kategori' }), 'Interaksjoner')
    await bruker.click(within(skjema).getByRole('button', { name: '🧪' }))
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect(api.opprettKategori).toHaveBeenCalledWith('stoff:litium', 'Interaksjoner', '🧪')
    await waitFor(() => expect(api.flyttDiskusjonTil).toHaveBeenCalledWith('t1', 'ny-kat', Number.MAX_SAFE_INTEGER))
    expect(api.flyttDiskusjonTilSide).not.toHaveBeenCalled()
  })

  it('henter lista på nytt når den nye kategorien er laget, men flyttingen feiler', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    await bruker.selectOptions(within(skjema).getByRole('combobox', { name: 'Kategori' }), '＋ Ny kategori …')
    await bruker.type(within(skjema).getByRole('textbox', { name: 'Kategori' }), 'Interaksjoner')
    await bruker.click(within(skjema).getByRole('button', { name: '🧪' }))
    api.flyttDiskusjonTil.mockRejectedValueOnce(new Error('Fikk ikke flyttet tråden.'))
    const hentinger = api.hentDiskusjoner.mock.calls.length
    await bruker.click(within(skjema).getByRole('button', { name: 'Flytt' }))
    expect((await within(skjema).findByRole('alert')).textContent).toBe('Fikk ikke flyttet tråden.')
    // Kategorien som ble laget, står i lista, så den kan velges når man prøver igjen.
    expect(api.hentDiskusjoner.mock.calls.length).toBeGreaterThan(hentinger)
  })

  it('Escape lukker flyttelaget, ikke menyen', async () => {
    tilstand.meg = OLA
    const bruker = await apne()
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await bruker.click(within(panel()).getByRole('button', { name: 'Flytt tråden' }))
    const skjema = flyttelag()
    // Menyen tar ikke tasten, så nettleseren lukker laget som vanlig.
    expect(fireEvent.keyDown(within(skjema).getByRole('combobox', { name: 'Side' }), { key: 'Escape' })).toBe(true)
    expect(panel().hidden).toBe(false)
    expect(within(panel()).getByText('Hvordan doserer vi ved nyresvikt?')).toBeTruthy()
  })

  it('åpnes fra et varsel når menyen for siden står', async () => {
    await vis()
    act(() => visDiskusjon('stoff:litium', 't1'))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    expect(panel().hidden).toBe(false)
    expect(boble().hidden).toBe(true)
    expect(meny().hasAttribute('data-mobil')).toBe(false)
  })

  it('åpnes fra et varsel også på smale flater, der menyen ellers står skjult til knappen i toppmenyen trykkes', async () => {
    const knapp = document.body.appendChild(Object.assign(document.createElement('button'), { className: 'diskusjonsknapp' }))
    knapp.checkVisibility = () => true
    try {
      await vis()
      act(() => visDiskusjon('stoff:litium', 't1'))
      await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
      expect(meny().hasAttribute('data-mobil')).toBe(true)
    } finally {
      knapp.remove()
    }
  })
})

describe('sanntiden', () => {
  const NY: Diskusjonstraad['kommentarer'][number] = {
    id: 'k3', forelder_id: null, forfatter_id: 'ola', tekst: DOK('Ny kommentar fra Ola.'), slettet: false, skjult: false,
    opprettet_kl: KL, endret_kl: null, hjerter: 0, mitt_hjerte: false,
  }

  it('viser det andre skriver i tråden som står åpen, uten å laste siden, og merker det som sett', async () => {
    const bruker = await apne()
    await act(async () => klokke.status('tilkoblet'))
    await bruker.click(within(panel()).getByRole('button', { name: /Nyresvikt/ }))
    await within(panel()).findByText('Hvordan doserer vi ved nyresvikt?')
    await waitFor(() => expect(api.merkDiskusjonSett).toHaveBeenCalledTimes(1))
    const lista = api.hentDiskusjoner.mock.calls.length

    api.hentDiskusjonstraad.mockResolvedValue({ ...TRAAD, kommentarer: [...TRAAD.kommentarer, NY], lest_kl: '2026-09-30T12:05:00Z' })
    await act(async () => klokke.ring('t1'))
    await within(panel()).findByText('Ny kommentar fra Ola.')
    await waitFor(() => expect(api.merkDiskusjonSett).toHaveBeenLastCalledWith(expect.objectContaining({ lest_kl: '2026-09-30T12:05:00Z' })))
    // En annen tråd på siden henter ikke denne på nytt, og lista bak tråden venter til den vises.
    const traaden = api.hentDiskusjonstraad.mock.calls.length
    await act(async () => klokke.ring('t2'))
    await new Promise((r) => setTimeout(r, 400))
    expect(api.hentDiskusjonstraad).toHaveBeenCalledTimes(traaden)
    expect(api.hentDiskusjoner).toHaveBeenCalledTimes(lista)
    await bruker.click(within(panel()).getByRole('button', { name: 'Alle tråder' }))
    await waitFor(() => expect(api.hentDiskusjoner.mock.calls.length).toBeGreaterThan(lista))
  })

  it('samler ringinger som kommer tett, og oppdaterer tallet på boblen når menyen er lukket', async () => {
    await vis()
    await act(async () => klokke.status('tilkoblet'))
    const for_ = api.hentDiskusjoner.mock.calls.length
    api.hentDiskusjoner.mockResolvedValue({
      ...OVERSIKT,
      diskusjoner: OVERSIKT.diskusjoner.map((d) => (d.id === 't2' ? { ...d, usett: true } : d)),
    })
    await act(async () => {
      klokke.ring('t2')
      klokke.ring('t3')
      klokke.ring(null)
    })
    await within(meny()).findByRole('button', { name: 'Vis diskusjoner om fagsiden til litium, 3 med nytt' })
    expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_ + 1)
  })

  it('henter ikke mens fanen er skjult, men med en gang den blir synlig', async () => {
    await vis()
    await act(async () => klokke.status('tilkoblet'))
    const for_ = api.hentDiskusjoner.mock.calls.length
    const synlighet = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      await act(async () => klokke.ring('t2'))
      await new Promise((r) => setTimeout(r, 400))
      expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_)
      synlighet.mockReturnValue('visible')
      await act(async () => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_ + 1))
    } finally {
      synlighet.mockRestore()
    }
  })

  it('ser etter nytt ved fanebytte bare når sanntiden ikke er tilkoblet, og henter alt etter et brudd', async () => {
    await vis()
    await act(async () => klokke.status('tilkoblet'))
    const for_ = api.hentDiskusjoner.mock.calls.length
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_)

    await act(async () => klokke.status('frakoblet'))
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_ + 1))

    // Tilbake: det som skjedde imens, hentes.
    await act(async () => klokke.status('tilkoblet'))
    await waitFor(() => expect(api.hentDiskusjoner).toHaveBeenCalledTimes(for_ + 2))
  })

  it('prøver igjen ved fanebytte når den første hentingen feilet, også med sanntiden tilkoblet', async () => {
    api.hentDiskusjoner.mockRejectedValueOnce(new Error('nettet'))
    render(<Diskusjonsmeny side="stoff:litium" emne="Litium" sider={SIDER} />)
    await waitFor(() => expect(api.hentDiskusjoner).toHaveBeenCalledTimes(1))
    await act(async () => window.dispatchEvent(new Event('focus')))
    await within(meny()).findByRole('button', { name: 'Vis diskusjoner om fagsiden til litium, 2 med nytt' })
    expect(api.hentDiskusjoner).toHaveBeenCalledTimes(2)
  })

  it('henter første gang når sanntiden er klar, én gang', async () => {
    await vis()
    await new Promise((r) => setTimeout(r, 400))
    expect(api.hentDiskusjoner).toHaveBeenCalledTimes(1)
  })

  it('lytter bare på siden som står, og slutter når menyen tas bort', async () => {
    const { unmount } = render(<Diskusjonsmeny side="stoff:valproat" emne="Valproat" sider={SIDER} />)
    expect([...klokke.abonnementer].map((a) => a.side)).toEqual(['stoff:valproat'])
    unmount()
    expect(klokke.abonnementer.size).toBe(0)
  })
})
