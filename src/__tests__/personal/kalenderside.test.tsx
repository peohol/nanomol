// @vitest-environment jsdom
/**
 * Personalkalenderen i appen (#606, docs/personal.md §8.3 og §8.8), med
 * innloggingen og databasen erstattet og bare syntetiske fagmiljøer:
 *
 * - Uten personalfunksjonen i fagmiljøet den innloggede arbeider i, er
 *   `#/personal/kalender` nøyaktig som en ukjent adresse, «Personal» står ikke i
 *   menyen, databasen spørres ikke, og koden i `src/personal/` hentes ikke
 *   (K-SKJ-2, K-SKJ-8). Det gjelder også en systemarkitekt med funksjonen i
 *   et annet fagmiljø.
 * - Med funksjonen står sidene rollen ser under Personal i menyen, siden
 *   viser fagmiljøet og fanene rollen databasen gir, og en fane rollen ikke
 *   har, blir kalenderen. `#/personal` er siden brukeren sist var på, og de
 *   eldre adressene under `#/kalender` skrives om (#925).
 * - Svarer databasen «Finnes ikke.» (funksjonen er slått av siden), er siden,
 *   tittelen og menyen igjen som for en ukjent adresse.
 *
 * Testene som viser at koden ikke er hentet, står først: når den først er
 * hentet, blir den værende i testkjøringen.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nullstillMellomlageret } from '../hjelp/mellomlager'

/** Det databasen svarer og det appen har spurt om, og om personalkoden er hentet. */
const db = vi.hoisted(() => ({
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  /** Fagmiljøene den innloggede har personalfunksjonen i. */
  personal: [] as string[],
  /** Rollen `personal_grunnlag` gir, eller feilkoden den svarer med. */
  grunnlag: { rolle: 'localAdmin' } as { rolle: string } | { feil: string },
  personalkodeHentet: false,
  /** Personalpanelene på forsiden (P5). */
  forsidekodeHentet: false,
}))

vi.mock('../../personal/Personalside', async (original) => {
  db.personalkodeHentet = true
  return original()
})
vi.mock('../../personal/forside/Dagenidag', async (original) => {
  db.forsidekodeHentet = true
  return original()
})
vi.mock('../../personal/agenda/Ukensaktiviteter', async (original) => {
  db.forsidekodeHentet = true
  return original()
})
vi.mock('../../auth/okt', () => ({
  useProfil: () => ({ id: 'syntetisk-bruker', role: 'admin', first_name: 'Sara', last_name: 'Syntetisk', username: 'sara' }),
}))
vi.mock('../../auth/klient', async () => {
  const { DAGENS_REGELSETT, publiserteRader } = await import('../hjelp/dagensregler')
  const { scenarioregeldata } = await import('../hjelp/etggrunnlag')
  const { OUS_KATALOGSVAR } = await import('../hjelp/ouskatalogkilde')
  const { thcRegelsettutgave } = await import('../hjelp/thcgrunnlag')
  const { GRUNNSTRUKTUR } = await import('../hjelp/registerstruktur')
  const vanlige = publiserteRader(DAGENS_REGELSETT)
  const thc = thcRegelsettutgave()
  const rader: Record<string, unknown> = {
    ...vanlige,
    les_kommentarer: [...vanlige.les_kommentarer, ...thc.kommentarer],
    les_thc_regelsett: thc.regelsett,
    les_scenarioregler: scenarioregeldata(),
    les_analyttkatalog: OUS_KATALOGSVAR,
    les_stoffregister: { ...GRUNNSTRUKTUR, sider: [] },
  }
  const sandkasse = { id: 'sandkasse', nokkel: 'sandkasse', navn: 'Sandkasse' }
  const annet = { id: 'annet', nokkel: 'syntetisk-lab', navn: 'Syntetisk lab' }
  return {
    klient: () => ({
      rpc: async (funksjon: string, argumenter: Record<string, unknown> = {}) => {
        db.kall.push({ funksjon, argumenter })
        if (funksjon === 'mine_rettigheter') {
          return {
            data: {
              systemarkitekt: true,
              administrerer: [sandkasse],
              arbeidsfagmiljo: sandkasse,
              mine_fagmiljoer: [sandkasse, annet],
              funksjoner: db.personal.map((fagmiljo) => ({ funksjon: 'personal', fagmiljo })),
            },
            error: null,
          }
        }
        if (funksjon === 'personal_kan') {
          // Handlingene rollen gir, som `personal.kan` i databasen (#925).
          const { can } = await import('@delt/personal/permissions')
          const g = db.grunnlag
          return 'feil' in g
            ? { data: null, error: { code: g.feil, message: 'Finnes ikke.' } }
            : { data: (argumenter.handlinger as string[]).filter((h) => can(g.rolle as 'reader', h as 'view')), error: null }
        }
        if (funksjon === 'personal_grunnlag') {
          return 'feil' in db.grunnlag
            ? { data: null, error: { code: db.grunnlag.feil, message: db.grunnlag.feil === 'P0002' ? 'Finnes ikke.' : 'intern feil' } }
            : { data: { ...db.grunnlag, medarbeidere: [] }, error: null }
        }
        return { data: rader[funksjon] ?? null, error: null }
      },
      // Dørklokken, som siden lytter på for mellomlageret (#898); ingen ringinger i testen.
      channel: () => {
        const kanal = { on: () => kanal, subscribe: () => kanal }
        return kanal
      },
      removeChannel: async () => undefined,
    }),
  }
})
vi.mock('../../components/konto/Kontomeny', () => ({ Kontomeny: () => null }))

const { default: App } = await import('../../App')
const { TipsLag } = await import('../../components/Tips')
const { ShortcutVisibilityProvider } = await import('../../hooks/useShortcutVisibility')

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= function () {}
  window.scrollTo = () => {}
})

beforeEach(async () => {
  await nullstillMellomlageret()
  db.kall = []
  db.personal = []
  db.grunnlag = { rolle: 'localAdmin' }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function visApp(adresse: string) {
  window.location.hash = adresse
  render(
    <TipsLag>
      <ShortcutVisibilityProvider>
        <App />
      </ShortcutVisibilityProvider>
    </TipsLag>,
  )
  await waitFor(() => expect(document.querySelector('.port[data-oppstart]')).toBeNull())
}

/** Det en ukjent adresse viser: overskriften, tittelen og siden appen sier den står på. */
async function somUkjentAdresse(adresse: string) {
  expect(await screen.findByRole('heading', { level: 1, name: 'Siden finnes ikke' })).toBeTruthy()
  expect(window.location.hash).toBe(adresse)
  // Tittelen settes når siden er vist, og kan komme litt etter overskriften.
  await waitFor(() => expect(document.title).toBe('Siden finnes ikke – Nanomol'))
  expect(document.querySelector('.app')?.getAttribute('data-side')).toBe('ukjent')
}

/** Navnene på valgene i hovedmenyens øverste nivå. */
async function hovedvalgene() {
  await userEvent.click(screen.getByRole('button', { name: 'Vis menyen' }))
  const meny = screen.getByRole('navigation', { name: 'Meny' })
  const liste = meny.querySelector<HTMLElement>('.menyavsnitt__liste')!
  return { meny, navn: [...liste.children].map((li) => (li.querySelector('a, button')?.textContent ?? '').trim()) }
}

describe('uten personalfunksjonen i fagmiljøet', () => {
  it('er #/personal/kalender som en ukjent adresse, uten Personal i menyen, uten kall og uten personalkoden', async () => {
    await visApp('#/personal/kalender')
    await somUkjentAdresse('#/personal/kalender')
    const { navn } = await hovedvalgene()
    expect(navn.some((n) => n.startsWith('Personal'))).toBe(false)
    expect(db.kall.some((k) => k.funksjon.startsWith('personal_'))).toBe(false)
    expect(db.personalkodeHentet).toBe(false)
  })

  it('er det samme for en systemarkitekt med funksjonen bare i et annet fagmiljø, også på en fane', async () => {
    db.personal = ['annet']
    await visApp('#/personal/medarbeidere')
    await somUkjentAdresse('#/personal/medarbeidere')
    const { navn } = await hovedvalgene()
    expect(navn.some((n) => n.startsWith('Personal'))).toBe(false)
    expect(db.kall.some((k) => k.funksjon.startsWith('personal_'))).toBe(false)
    expect(db.personalkodeHentet).toBe(false)
  })

  it('har ingen personalpaneler på forsiden, og en dag i kalenderen er en ukjent adresse', async () => {
    db.personal = ['annet']
    await visApp('#/')
    await waitFor(() => expect(document.querySelector('.forside__paneler')).not.toBeNull())
    expect(screen.queryByRole('region', { name: 'Dagen i dag' })).toBeNull()
    expect(screen.queryByText('Ukens aktiviteter')).toBeNull()
    cleanup()
    await visApp('#/personal/kalender/dag/2026-12-01')
    await somUkjentAdresse('#/personal/kalender/dag/2026-12-01')
    expect(db.kall.some((k) => k.funksjon.startsWith('personal_'))).toBe(false)
    expect(db.personalkodeHentet).toBe(false)
    expect(db.forsidekodeHentet).toBe(false)
  })
})

describe('med personalfunksjonen i fagmiljøet', () => {
  it('har Kalender under Personal, og siden viser fanene til den lokale administratoren, med fagmiljøet i toppmenyen', async () => {
    db.personal = ['sandkasse']
    await visApp('#/')
    const { meny, navn } = await hovedvalgene()
    expect(navn).toContain('Personal')
    await userEvent.click(within(meny).getByRole('button', { name: /^Personal/ }))
    const kalender = within(meny).getByRole('link', { name: 'Kalender' })
    expect(kalender.getAttribute('href')).toBe('#/personal/kalender')
    // Personalkoden hentes først når siden vises.
    expect(db.personalkodeHentet).toBe(false)

    act(() => {
      window.location.hash = '#/personal/kalender'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    // Første gang hentes og omformes hele personalkoden, som kan ta mer enn standardsekundet på en delt CI-maskin.
    const overskrift = await screen.findByRole('heading', { level: 1, name: 'Kalender' }, { timeout: 10_000 })
    expect(db.personalkodeHentet).toBe(true)
    // Overskriften er aldri synlig, heller ikke før fanene er hentet (#853).
    expect(overskrift.classList.contains('kun-skjermleser')).toBe(true)
    // Tittelen settes i en effekt etter overskriften; på en travel CI-maskin kan den komme et øyeblikk senere.
    await waitFor(() => expect(document.title).toBe('Kalender – Nanomol'))
    // Fagmiljøet står i toppmenyen, ikke over kalenderen (#667).
    expect(screen.getByRole('button', { name: 'Fagmiljø: Sandkasse' })).toBeTruthy()
    expect(document.querySelector('.personalside .gruppeside__hode')!.textContent).not.toContain('Sandkasse')
    expect(db.kall.filter((k) => k.funksjon === 'personal_grunnlag').map((k) => k.argumenter)).toEqual([{ fagmiljo: 'sandkasse' }])
    const faner = await screen.findByRole('navigation', { name: 'Kalender' })
    // Med fanene er faneknappen «Kalender» den synlige overskriften; overskriften er bare for skjermlesere og fokus (#668).
    expect(screen.getByRole('heading', { level: 1, name: 'Kalender' }).classList.contains('kun-skjermleser')).toBe(true)
    expect(within(faner).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Kalender', '#/personal/kalender', 'page'],
      ['Min plan', '#/personal/min-plan', null],
      ['Vaktfordeling', '#/personal/vaktfordeling', null],
      ['Medarbeidere', '#/personal/medarbeidere', null],
      ['Regler', '#/personal/regler', null],
    ])
  })

  it('har sidene rollen ser under Personal i menyen, de samme som fanene (#925)', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { rolle: 'planner' }
    await visApp('#/')
    const { meny } = await hovedvalgene()
    await userEvent.click(within(meny).getByRole('button', { name: /^Personal/ }))
    const lenker = () => within(meny).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])
    await waitFor(() =>
      expect(lenker()).toEqual([
        ['Kalender', '#/personal/kalender'],
        ['Min plan', '#/personal/min-plan'],
        ['Vaktfordeling', '#/personal/vaktfordeling'],
        ['Medarbeidere', '#/personal/medarbeidere'],
      ]),
    )
    expect(db.kall.filter((k) => k.funksjon === 'personal_kan').every((k) => k.argumenter.fagmiljo === 'sandkasse')).toBe(true)
  })

  it('kommer tilbake til siden brukeren sist var på, og en fane bytter side uten en ny oppføring i historikken (#925)', async () => {
    db.personal = ['sandkasse']
    await visApp('#/personal/kalender')
    const faner = await screen.findByRole('navigation', { name: 'Kalender' }, { timeout: 10_000 })
    // «Tilbake til …» øverst, som på de andre sidene.
    expect(screen.getByRole('button', { name: /^Tilbake til / })).toBeTruthy()
    const lengde = window.history.length
    await userEvent.click(within(faner).getByRole('link', { name: 'Vaktfordeling' }))
    await waitFor(() => expect(window.location.hash).toBe('#/personal/vaktfordeling'))
    expect(window.history.length).toBe(lengde)
    const gaaTil = (adresse: string) =>
      act(() => {
        window.location.hash = adresse
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
    gaaTil('#/')
    await waitFor(() => expect(document.querySelector('.personalside')).toBeNull())
    // `#/personal`, som varselet på enheten og menyen åpner: siden brukeren sist var på.
    gaaTil('#/personal')
    await waitFor(() => expect(window.location.hash).toBe('#/personal/vaktfordeling'))
    const igjen = await screen.findByRole('navigation', { name: 'Kalender' })
    expect(within(igjen).getByRole('link', { name: 'Vaktfordeling' }).getAttribute('aria-current')).toBe('page')
  })

  it('skriver de eldre adressene under #/kalender om til sidene i Personal (#925)', async () => {
    db.personal = ['sandkasse']
    await visApp('#/kalender/mine')
    await waitFor(() => expect(window.location.hash).toBe('#/personal/min-plan'))
    const faner = await screen.findByRole('navigation', { name: 'Kalender' }, { timeout: 10_000 })
    expect(within(faner).getByRole('link', { name: 'Min plan' }).getAttribute('aria-current')).toBe('page')
  })

  it('skriver den gamle adressen til «Mine vakter» om til «Min plan» (#1007)', async () => {
    db.personal = ['sandkasse']
    await visApp('#/personal/mine-vakter')
    await waitFor(() => expect(window.location.hash).toBe('#/personal/min-plan'))
    const faner = await screen.findByRole('navigation', { name: 'Kalender' }, { timeout: 10_000 })
    expect(within(faner).getByRole('link', { name: 'Min plan' }).getAttribute('aria-current')).toBe('page')
  })

  it('har Dagen i dag øverst og Ukens aktiviteter blant panelene på forsiden, uten å hente kladden', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { rolle: 'planner' }
    await visApp('#/')
    expect(await screen.findByRole('region', { name: 'Dagen i dag' })).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Ukens aktiviteter' })).toBeTruthy()
    await waitFor(() => expect(db.kall.filter((k) => k.funksjon === 'personal_grunnlag').length).toBeGreaterThan(0))
    expect(db.forsidekodeHentet).toBe(true)
    expect(db.kall.filter((k) => k.funksjon.startsWith('personal_')).every((k) => k.argumenter.fagmiljo === 'sandkasse')).toBe(true)
    expect(db.kall.some((k) => k.funksjon === 'personal_kladd')).toBe(false)
    // Kalenderen har ikke noe oppsett i denne testen: panelene feiler for seg, resten av forsiden står.
    expect((await screen.findAllByText('Kunne ikke hente dette nå.')).length).toBeGreaterThan(0)
  })

  it('viser Medarbeidere for vaktplanansvarlige, med adressen til fanen', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { rolle: 'planner' }
    await visApp('#/personal/medarbeidere')
    const faner = await screen.findByRole('navigation', { name: 'Kalender' })
    expect(within(faner).getByRole('link', { name: 'Medarbeidere' }).getAttribute('aria-current')).toBe('page')
    expect(await screen.findByText('Ingen medarbeidere ennå.')).toBeTruthy()
    expect(window.location.hash).toBe('#/personal/medarbeidere')
  })

  it('gir en vaktplanansvarlig ikke Regler: adressen blir kalenderen (P4e)', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { rolle: 'planner' }
    await visApp('#/personal/regler')
    await waitFor(() => expect(window.location.hash).toBe('#/personal/kalender'))
    const faner = await screen.findByRole('navigation', { name: 'Kalender' })
    expect(within(faner).queryByRole('link', { name: 'Regler' })).toBeNull()
    expect(db.kall.some((k) => ['personal_virkningsgrunnlag', 'personal_lagre_regler', 'personal_lagre_oppsett'].includes(k.funksjon))).toBe(false)
  })

  it('gir en kollega kalenderen og Min plan, og en fane hen ikke har, blir kalenderen', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { rolle: 'reader' }
    await visApp('#/personal/medarbeidere')
    expect(await screen.findByText('Kalenderen har ikke noe oppsett ennå.')).toBeTruthy()
    await waitFor(() => expect(window.location.hash).toBe('#/personal/kalender'))
    const faner = await screen.findByRole('navigation', { name: 'Kalender' })
    expect(within(faner).getAllByRole('link').map((a) => a.textContent)).toEqual(['Kalender', 'Min plan'])
    expect(screen.queryByText('Ingen medarbeidere ennå.')).toBeNull()
  })

  it.each(['P0002', '42501'])('er en ukjent adresse, også i menyen, når databasen svarer %s for kalenderen', async (kode) => {
    db.personal = ['sandkasse']
    db.grunnlag = { feil: kode }
    await visApp('#/personal/kalender')
    const rettighetskall = () => db.kall.filter((k) => k.funksjon === 'mine_rettigheter').length
    const forAvvisningen = rettighetskall()
    await somUkjentAdresse('#/personal/kalender')
    expect(screen.queryByRole('heading', { level: 1, name: 'Kalender' })).toBeNull()
    // Rettighetene hentes på nytt, og menyen har ikke Personal, selv om de
    // gamle rettighetene fortsatt sier at funksjonen finnes.
    await waitFor(() => expect(rettighetskall()).toBeGreaterThan(forAvvisningen))
    const { navn } = await hovedvalgene()
    expect(navn.some((n) => n.startsWith('Personal'))).toBe(false)
    // Grunnlaget hentes ikke igjen for den samme siden.
    expect(db.kall.filter((k) => k.funksjon === 'personal_grunnlag')).toHaveLength(1)
  })

  it('viser feilen med Prøv igjen når grunnlaget ikke kunne hentes', async () => {
    db.personal = ['sandkasse']
    db.grunnlag = { feil: 'XX000' }
    await visApp('#/personal/kalender')
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Noe gikk galt/)
    // Heller ikke uten fanene står overskriften synlig; siden har navnet for skjermlesere (#853).
    expect(screen.getByRole('heading', { level: 1, name: 'Kalender' }).classList.contains('kun-skjermleser')).toBe(true)
    db.grunnlag = { rolle: 'reader' }
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    expect(await screen.findByText('Kalenderen har ikke noe oppsett ennå.')).toBeTruthy()
  })
})
