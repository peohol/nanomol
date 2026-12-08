// @vitest-environment jsdom
/**
 * Steg 2 på de publiserte regelsettene i databasen, prøvd i hele appen.
 *
 * - Knappene, pillene og kommentarene kommer fra regelsettet databasen gir,
 *   ikke fra noe som ligger i appen: et publisert regelsett med en annen
 *   grense og kommentar gir andre knapper og kopierer den nye teksten.
 * - Referanseområdet under analyttnavnet er fagmiljøets eget, fra
 *   analyttkatalogen (`les_analyttkatalog`). Fortolkningen leser ingenting fra
 *   fagsidene og lenker ikke dit (`docs/domener.md`).
 * - Mens regelsettene hentes, og når hentingen feiler eller koden ikke har
 *   noe regelsett, er det ingen knapper og ingenting å kopiere.
 * - «Prøv igjen» henter regelsettene på nytt.
 *
 * Regelsettene er de fra før byttet, eller syntetiske endringer av dem.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Intervallregelsett } from '../regler/modell'

type Svar = { data: Record<string, unknown> | null; error: unknown }

/**
 * Svaret databasen gir på neste henting av regelsettene: regelsettene og
 * kommentarene i hvert sitt kall, fra det samme svaret.
 */
const svar = vi.hoisted(() => ({
  neste: [] as (() => Promise<Svar>)[],
  aktivt: null as Promise<Svar> | null,
  /** Referanseområdene katalogen gir, etter koden; `null` gir fasiten. */
  referanseomrader: null as Record<string, { nedre: number | null; ovre: number | null; enhet: string }> | null,
}))

vi.mock('../auth/okt', () => ({
  useProfil: () => ({ role: 'user', first_name: 'Lars', last_name: 'Leser', username: 'leser' }),
}))
vi.mock('../auth/klient', async () => {
  const { OUS_KATALOGSVAR, medReferanseomrader } = await import('./hjelp/ouskatalogkilde')
  return {
    klient: () => ({
      rpc: async (funksjon: string) => {
        if (funksjon === 'les_analyttkatalog') {
          const data = svar.referanseomrader ? medReferanseomrader(OUS_KATALOGSVAR, svar.referanseomrader) : OUS_KATALOGSVAR
          return { data, error: null }
        }
        if (funksjon === 'les_intervallregelsett' && svar.neste.length > 0) svar.aktivt = svar.neste.shift()!()
        if (!['les_intervallregelsett', 'les_kommentarer'].includes(funksjon) || !svar.aktivt) {
          return { data: null, error: null }
        }
        const { data, error } = await svar.aktivt
        return { data: data?.[funksjon] ?? null, error }
      },
    }),
  }
})
vi.mock('../components/konto/Kontomeny', () => ({ Kontomeny: () => null }))

const { default: App } = await import('../App')
const { TipsLag } = await import('../components/Tips')
const { ShortcutVisibilityProvider } = await import('../hooks/useShortcutVisibility')
const { DAGENS_REGELSETT, dagensKommentar, dagensRegelsett } = await import('./hjelp/dagensregler')
const { publiserteRader } = await import('./hjelp/dagensregler')
const { REFERANSEOMRADER } = await import('./hjelp/referanseomrader')
const { regelsettvalg } = await import('../domain/valg')

/** Teksten på knappene regelsettet fra før byttet gir for NOR. */
const NOR_KNAPPER = regelsettvalg(dagensRegelsett('NOR')).map((v) => v.label)

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= function () {}
  window.scrollTo = () => {}
})

afterEach(() => {
  cleanup()
  svar.neste = []
  svar.aktivt = null
  svar.referanseomrader = null
})

beforeEach(() => {
  // Testene begynner i fortolkningssøket; appen åpner på forsiden.
  window.location.hash = '#/fortolkning'
})

/** Databasen svarer med disse regelsettene og kommentarene som de publiserte. */
function publisert(regelsett: Intervallregelsett[]) {
  return () => Promise.resolve({ data: publiserteRader(regelsett), error: null })
}

/** Databasen svarer når testen sier fra. */
function venter() {
  let svarNa!: () => void
  const lovnad = new Promise<void>((ferdig) => (svarNa = ferdig))
  svar.neste.push(() => lovnad.then(publisert(DAGENS_REGELSETT)))
  return svarNa
}

async function tilSteg2(kode: string) {
  const user = userEvent.setup()
  render(
    <TipsLag>
      <ShortcutVisibilityProvider>
        <App />
      </ShortcutVisibilityProvider>
    </TipsLag>,
  )
  await waitFor(() => expect(document.querySelector('.port[data-oppstart]')).toBeNull())
  await user.keyboard(kode.toLowerCase())
  // Står bare analytten igjen i søket, velger den seg selv. På en travel
  // testmaskin (CI) kan det skje før koden er skrevet ferdig (HBUP etter «hb»),
  // og da ville 1 velge et bånd i steg 2. Ellers velger 1 det første treffet.
  if (!screen.queryByRole('region', { name: 'Velg konsentrasjon' })) await user.keyboard('1')
  // Hele appen tegnes; på en travel testmaskin tar det mer enn standardsekundet.
  const steg = await screen.findByRole('region', { name: 'Velg konsentrasjon' }, { timeout: 5000 })
  return { user, steg }
}

function knappene(steg: HTMLElement): string[] {
  return [...steg.querySelectorAll('.bandknapp .bandknapp__verdi')].map((k) => k.textContent ?? '')
}

describe('steg 2 på regelsettene i databasen', () => {
  it('viser knappene og kopierer kommentaren det publiserte regelsettet gir', async () => {
    svar.neste.push(publisert(DAGENS_REGELSETT))
    const { user, steg } = await tilSteg2('NOR')
    await waitFor(() => expect(knappene(steg)).toEqual(NOR_KNAPPER))
    expect(NOR_KNAPPER.length).toBeGreaterThanOrEqual(3)
    await user.keyboard('2')
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(dagensKommentar('NOR', 'innenfor')))
  })

  it('følger et regelsett og en kommentar som er endret og publisert, uten at appen endres', async () => {
    const nor = dagensRegelsett('NOR')
    const ny = { id: nor.kommentarer[0]!.id, tekst: 'Syntetisk ny kommentar for testen.' }
    const endret: Intervallregelsett = {
      ...nor,
      skillepunkter: [nor.skillepunkter[0]! - 5, ...nor.skillepunkter.slice(1)],
      kommentarer: [ny, ...nor.kommentarer.slice(1)],
    }
    svar.neste.push(publisert(DAGENS_REGELSETT.map((r) => (r.analyttkode === 'NOR' ? endret : r))))
    const { user, steg } = await tilSteg2('NOR')
    await waitFor(() => expect(knappene(steg)[0]).toBe(`< ${nor.skillepunkter[0]! - 5}`))
    await user.keyboard('1')
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(ny.tekst))
  })

  it('viser referanseområdet fagmiljøets katalog har for koden', async () => {
    svar.referanseomrader = { ...REFERANSEOMRADER, NOR: { nedre: 210, ovre: 590, enhet: 'nmol/L' } }
    svar.neste.push(publisert(DAGENS_REGELSETT))
    const { steg } = await tilSteg2('NOR')
    await waitFor(() => expect(within(steg).getByText('210 – 590 nmol/L')).toBeTruthy())
  })

  it('gir HBUP sitt eget referanseområde, og koden er tekst, ikke en lenke til en fagside', async () => {
    svar.referanseomrader = { HBUP: { nedre: 510, ovre: 3900, enhet: 'nmol/L' } }
    svar.neste.push(publisert(DAGENS_REGELSETT))
    const { steg } = await tilSteg2('HBUP')
    await waitFor(() => expect(knappene(steg).length).toBeGreaterThan(0))
    expect(within(steg).getByRole('heading', { level: 1 }).textContent).toMatch(/^Hydroksybupropion/)
    expect(within(steg).getByText('510 – 3900 nmol/L')).toBeTruthy()
    // Fortolkningen og fagsidene er adskilte: ingen lenke dit, verken fra koden eller toppmenyen.
    expect(within(steg).queryAllByRole('link')).toEqual([])
    expect(screen.queryByRole('button', { name: /Åpne fagside/ })).toBeNull()
    // Hele appen tegnes i denne integrasjonstesten. CI kan bruke mer enn
    // fem sekunder på oppsett og tastaturhendelser; alle faglige krav beholdes.
  }, 15_000)

  it('gir en kode uten referanseområde i katalogen ikke noe referanseområde', async () => {
    svar.referanseomrader = { AMTNORSUM: { nedre: 300, ovre: 900, enhet: 'nmol/L' } }
    svar.neste.push(publisert(DAGENS_REGELSETT))
    const { steg } = await tilSteg2('NOR')
    await waitFor(() => expect(knappene(steg)).toEqual(NOR_KNAPPER))
    expect(within(steg).queryByText('Referanseområde')).toBeNull()
    expect(within(steg).queryByText('300 – 900 nmol/L')).toBeNull()
  })

  it('har ingen knapper mens regelsettene hentes, og viser referanseområdet når det er hentet', async () => {
    const svarNa = venter()
    const { user, steg } = await tilSteg2('NOR')
    expect(await within(steg).findByText('Henter fortolkningsreglene …')).toBeTruthy()
    expect(knappene(steg)).toEqual([])
    expect(within(steg).queryByText('Referanseområde')).toBeNull()
    expect(within(steg).queryByText('Ringegrense')).toBeNull()

    await navigator.clipboard.writeText('før')
    await user.keyboard('1')
    expect(await navigator.clipboard.readText()).toBe('før')

    svarNa()
    await waitFor(() => expect(knappene(steg)).toEqual(NOR_KNAPPER))
    expect(within(steg).getByText('Ringegrense')).toBeTruthy()
    expect(within(steg).getByText('200 – 600 nmol/L')).toBeTruthy()
  })

  it('sier fra når hentingen feiler, og henter på nytt med «Prøv igjen»', async () => {
    svar.neste.push(() => Promise.resolve({ data: null, error: { message: 'Nettverket svarte ikke.' } }))
    svar.neste.push(publisert(DAGENS_REGELSETT))
    const { user, steg } = await tilSteg2('NOR')
    const melding = await within(steg).findByRole('alert')
    expect(melding.textContent).toContain('Fikk ikke hentet fortolkningsreglene.')
    expect(knappene(steg)).toEqual([])

    await user.click(within(melding).getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(knappene(steg)).toEqual(NOR_KNAPPER))
    expect(within(steg).queryByRole('alert')).toBeNull()
  })

  it('sier fra når koden ikke har noe publisert regelsett', async () => {
    svar.neste.push(publisert(DAGENS_REGELSETT.filter((r) => r.analyttkode !== 'NOR')))
    const { steg } = await tilSteg2('NOR')
    expect((await within(steg).findByRole('alert')).textContent).toBe(
      'Det finnes ingen publiserte fortolkningsregler for NOR.',
    )
    expect(knappene(steg)).toEqual([])
    // Referanseområdet er katalogens, og står likevel.
    expect(within(steg).getByText('200 – 600 nmol/L')).toBeTruthy()
  })
})
