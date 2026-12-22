// @vitest-environment jsdom
/**
 * Vaktforespørslene i nettleseren (#1242, docs/personal-design.md «Vaktforespørsler»), med databasen og
 * serverendepunktet erstattet og bare syntetiske data:
 *
 * - banneret på forsiden: antallet, nærmeste frist først, sterkere markering når fristen er nær, bare
 *   innkommende, ingenting når funksjonen er av, og svarene rett der (Peder 22.12.2026);
 * - vinduet åpnes av seg selv én gang for forespørsler mottakeren ikke har sett, og merker dem sett; Escape og
 *   «Bestem senere» lukker uten å svare, og det åpnes ikke igjen ved neste inngang; et nytt valg i «Vis som» er en
 *   inngang;
 * - avslå og godta er like enkle (samme knappetype, rød med kryss og grønn med hake), svaret sendes én gang, og
 *   forespørselen forsvinner fra banneret med en gang;
 * - vaktene står som fargede piller med statusens ikon og datoen inne i pillen, personene med profilbildet foran
 *   navnet, og fristen sett fra nå («kl. 16.00 i morgen»);
 * - med én forespørsel står spørsmålet i vinduets tittel;
 * - en overtakelse sier aldri hvem som gir vakten bort; et bytte sier i én setning hva mottakeren får i stedet for hva;
 * - en forespørsel som ikke er aktiv lenger, sier det uten å si hvorfor.
 *
 * At databasen gir den innloggede bare egne forespørsler, og ikke hvem som er spurt, prøves i
 * `vaktforesporsler.db.test.ts`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const T = 3_600_000
const NAA = Date.UTC(2027, 0, 11, 9, 0) // mandag 11. januar 2027 kl. 10.00 i Oslo

type Rad = Record<string, unknown>
const db = vi.hoisted(() => ({
  kall: [] as { funksjon: string; argumenter: Record<string, unknown> }[],
  innkommende: [] as Rad[],
  utgaende: [] as Rad[],
  av: false,
  server: [] as Record<string, unknown>[],
  serversvar: { status: 200, kropp: {} as Record<string, unknown> },
  /** Den ene forespørselen fra en lenke. */
  enkelt: null as Rad | null,
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'syntetisk' } } }) },
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      db.kall.push({ funksjon, argumenter })
      if (funksjon === 'personal_vaktforesporsler')
        return db.av
          ? { data: null, error: { message: 'Finnes ikke.', code: 'P0002' } }
          : {
              data: {
                naa: new Date(NAA).toISOString(),
                i_dag: '2027-01-11',
                tidssone: 'Europe/Oslo',
                innkommende: db.innkommende,
                utgaende: db.utgaende,
                bundne: [],
              },
              error: null,
            }
      if (funksjon === 'personal_vaktforesporsel')
        return db.enkelt
          ? { data: { ...db.enkelt, naa: new Date(NAA).toISOString(), tidssone: 'Europe/Oslo' }, error: null }
          : { data: null, error: { message: 'Finnes ikke.', code: 'P0002' } }
      if (funksjon === 'personal_vaktforesporsel_vist') return { data: (argumenter.foresporsler as unknown[]).length, error: null }
      return { data: null, error: { message: `Ukjent funksjon ${funksjon}` } }
    },
  }),
}))

/** Dørklokken: lytterne, så testen kan ringe som om noe ble endret på en annen enhet. */
const klokke = vi.hoisted(() => ({ lyttere: new Set<{ vedRinging: (n: number | null) => void }>() }))
vi.mock('../../sanntid/dorklokke', async (original) => ({
  ...(await original<object>()),
  lagAbonner: () => (_gruppe: string | null, valg: { vedRinging: (n: number | null) => void }) => {
    klokke.lyttere.add(valg)
    return () => klokke.lyttere.delete(valg)
  },
}))
const ring = () => {
  for (const l of [...klokke.lyttere]) l.vedRinging(null)
}

const { Foresporselbeskjed, bannertittel, UTFALL_I } = await import('../../personal/foresporsler/Foresporselbeskjed')
const { stoppForesporslene } = await import('../../personal/foresporsler/lager')
const { lesForesporsel } = await import('../../personal/foresporsler/modell')
const { Foresporselvinduet, nyInngang, vinduet } = await import('../../personal/foresporsler/Foresporselvindu')

const FAGMILJO = { id: 'S', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false } as unknown as import('../../auth/rettigheter').Fagmiljoreferanse

const overtakelse = (id: string, dato: string, svarfrist: number, vist = false): Rad => ({
  id,
  fagmiljo: 'S',
  art: 'overtakelse',
  rolle: 'mottaker',
  tilstand: 'aktiv',
  dato,
  status: 'vakt1',
  navn: 'Vakt 1',
  tone: 'blue',
  ikon: 'shield-1',
  oppforing: `o-${id}`,
  sluttfrist: new Date(NAA + 20 * 24 * T).toISOString(),
  svarfrist: new Date(svarfrist).toISOString(),
  vist: vist ? new Date(NAA - T).toISOString() : null,
  dagen: [{ status: 'hjemmekontor', navn: 'Hjemmekontor', tone: 'teal', ikon: 'house' }],
  naermeste: [{ dato: '2027-01-20', status: 'vakt2', navn: 'Vakt 2', tone: 'violet', ikon: 'shield-2' }],
})

const bytte = (id: string): Rad => ({
  ...overtakelse(id, '2027-01-26', NAA + 40 * T),
  art: 'bytte',
  initiativtaker: 'Ingrid Testesen',
  motpart: { dato: '2027-01-19', oppforing: 'o-min', navn: 'Ola Testmann' },
})

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NAA })
  globalThis.fetch = vi.fn(async (_adresse: string, init?: RequestInit) => {
    db.server.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify(db.serversvar.kropp), { status: db.serversvar.status })
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  act(() => vinduet.sett(null))
  stoppForesporslene()
  vi.useRealTimers()
  db.kall = []
  db.server = []
  db.innkommende = []
  db.utgaende = []
  db.av = false
  db.serversvar = { status: 200, kropp: {} }
  db.enkelt = null
})

const banner = () => screen.queryByRole('region', { name: 'Vaktforespørsler' })
const vindu = () => screen.queryByRole('dialog')
/** Teksten i elementet med klassen, med pillene og initialene i profilbildene som tekst. */
const tekst = (el: Element | null | undefined, klasse: string) => el?.querySelector(`.${klasse}`)?.textContent
/** Vinduets tittel. */
const tittel = (v: HTMLElement) => tekst(v, 'modallag__tittel')
/** Escape slik nettleseren gjør det: `cancel`, og lukking når ingen stanser den (jsdom lukker ikke selv). */
const escape = (el: HTMLElement) => {
  const dialog = el.closest('dialog')!
  if (fireEvent(dialog, new Event('cancel', { cancelable: true }))) act(() => dialog.close())
}
const vis = async () => {
  const r = render(<Foresporselbeskjed fagmiljo={FAGMILJO} />)
  await waitFor(() => expect(db.kall.some((k) => k.funksjon === 'personal_vaktforesporsler')).toBe(true))
  return r
}

describe('banneret på forsiden', () => {
  it('sier antallet i ord', () => {
    expect(bannertittel(1)).toBe('Du har en vaktforespørsel')
    expect(bannertittel(3)).toBe('Du har tre vaktforespørsler')
    expect(bannertittel(12)).toBe('Du har 12 vaktforespørsler')
  })

  it('viser den med nærmeste frist, med fristen i fagmiljøets tid sett fra nå, og ingen avsender', async () => {
    db.innkommende = [overtakelse('a', '2027-01-21', NAA + 30 * T, true), overtakelse('b', '2027-02-04', NAA + 60 * T, true)]
    await vis()
    const b = await waitFor(() => banner()!)
    expect(within(b).getByText('Du har to vaktforespørsler')).toBeTruthy()
    expect(tekst(b, 'vfbanner__sporsmal')).toBe('Kan du overta Vakt 1 torsdag 21. januar?')
    expect(b.querySelector('.vfbanner__sporsmal .vfpille')?.className).toBe('vfpille tone-blue')
    expect(tekst(b, 'vfkort__dagen')).toBe('Den dagen har du ogsåHjemmekontor')
    // Tirsdag 12. januar kl. 16.00 er i morgen.
    expect(tekst(b, 'vfbanner__frist')).toBe('Svar innen kl. 16.00 i morgen.')
    expect(b.hasAttribute('data-snart')).toBe(false)
    expect(within(b).getByRole('button', { name: 'Avslå' })).toBeTruthy()
    expect(within(b).getByRole('button', { name: 'Overta vakten' })).toBeTruthy()
    expect(within(b).getByRole('button', { name: 'Se alle (2)' })).toBeTruthy()
    expect(within(b).getByRole('link', { name: 'Se i kalenderen' }).getAttribute('href')).toContain('2027-01-21')
  })

  it('svaret gis rett i banneret, og utfallet står til det lukkes', async () => {
    db.innkommende = [{ ...overtakelse('bs', '2027-01-21', NAA + 30 * T, true), dagen: [] }]
    await vis()
    const b = await waitFor(() => banner()!)
    expect(within(b).queryByRole('button', { name: /Se alle/ })).toBeNull()
    expect(within(b).queryByText('Du har en vaktforespørsel')).toBeNull()
    expect(tekst(b, 'vfkort__dagen')).toBe('Du har ingen andre oppgaver den dagen.')
    db.innkommende = []
    await userEvent.setup({ advanceTimers: () => {} }).click(within(b).getByRole('button', { name: 'Overta vakten' }))
    await waitFor(() => expect(tekst(banner(), 'vfkort__utfall')).toBe('Du har overtatt Vakt 1 torsdag 21. januar.'))
    expect(db.server).toEqual([{ handling: 'svar', fagmiljo: 'S', foresporsel: 'bs', svar: 'godta' }])
    await userEvent.setup({ advanceTimers: () => {} }).click(within(banner()!).getByRole('button', { name: 'Lukk' }))
    await waitFor(() => expect(banner()).toBeNull())
  })

  it('utfallet lukker seg selv etter ti sekunder', async () => {
    db.innkommende = [{ ...overtakelse('bt', '2027-01-21', NAA + 30 * T, true), dagen: [] }]
    await vis()
    const b = await waitFor(() => banner()!)
    db.innkommende = []
    const frister = vi.spyOn(window, 'setTimeout')
    await userEvent.setup({ advanceTimers: () => {} }).click(within(b).getByRole('button', { name: 'Avslå' }))
    await waitFor(() => expect(tekst(banner(), 'vfkort__utfall')).toMatch(/^Du har takket nei/))
    // Den første fristen på ti sekunder er bannerets; `waitFor` setter sin egen etterpå.
    const lukk = frister.mock.calls.find(([, ms]) => ms === UTFALL_I)![0] as () => void
    frister.mockRestore()
    act(() => lukk())
    expect(UTFALL_I).toBe(10_000)
    expect(banner()).toBeNull()
  })

  it('markeres sterkere når fristen er nær, uten rødt', async () => {
    db.innkommende = [overtakelse('a', '2027-01-21', NAA + 5 * T, true)]
    await vis()
    const b = await waitFor(() => banner()!)
    expect(b.hasAttribute('data-snart')).toBe(true)
    expect(within(b).getByRole('img', { name: 'Fristen er nær' })).toBeTruthy()
  })

  it('viser ikke det en selv har sendt, og ingenting når funksjonen er av', async () => {
    db.utgaende = [{ ...overtakelse('u', '2027-01-21', NAA + 30 * T), rolle: 'initiativtaker' }]
    await vis()
    expect(banner()).toBeNull()
    cleanup()
    stoppForesporslene()
    db.av = true
    db.kall = []
    await vis()
    expect(banner()).toBeNull()
    expect(vindu()).toBeNull()
  })

  it('følger dørklokken: en ny forespørsel kommer uten at siden lastes på nytt, men vinduet venter til neste inngang', async () => {
    await vis()
    expect(banner()).toBeNull()
    db.innkommende = [overtakelse('a', '2027-01-21', NAA + 30 * T)]
    await act(async () => ring())
    await waitFor(() => expect(banner()).not.toBeNull())
    expect(vindu()).toBeNull()
  })

  it('et nytt valg i «Vis som» er en ny inngang: vinduet kommer for den nye medarbeiderens usette forespørsler', async () => {
    await vis()
    expect(vindu()).toBeNull()
    // Den nye medarbeideren har en forespørsel hen ikke har sett; den forrige hadde ingen.
    db.innkommende = [overtakelse('vs', '2027-01-21', NAA + 30 * T)]
    await act(async () => nyInngang('S'))
    await waitFor(() => expect(vindu()).not.toBeNull())
    expect(tittel(vindu()!)).toBe('Kan du overta Vakt 1 torsdag 21. januar?')
  })
})

describe('vinduet', () => {
  // Vinduet åpnes av seg selv én gang per forespørsel i økten: hver prøve bruker derfor sine egne.
  it('åpnes av seg selv én gang for det som ikke er sett, merker det sett, og Escape lukker uten å svare', async () => {
    db.innkommende = [overtakelse('a', '2027-01-21', NAA + 30 * T), overtakelse('b', '2027-02-04', NAA + 60 * T, true)]
    await vis()
    const v = await screen.findByRole('dialog')
    // Bare den som ikke er sett, med spørsmålet som vinduets tittel.
    expect(tittel(v)).toBe('Kan du overta Vakt 1 torsdag 21. januar?')
    expect(v.querySelector('.vfkort__sporsmal')).toBeNull()
    expect(within(v).queryByText(/4\. februar/)).toBeNull()
    await waitFor(() => expect(db.kall.find((k) => k.funksjon === 'personal_vaktforesporsel_vist')?.argumenter).toEqual({ fagmiljo: 'S', foresporsler: ['a'] }))
    // Fokus på «Bestem senere», ikke på et svar.
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Bestem senere'))
    escape(v)
    await waitFor(() => expect(vindu()).toBeNull())
    expect(db.server).toEqual([])
    expect(banner()).not.toBeNull()
    // Ny inngang til forsiden: ikke åpnet igjen.
    cleanup()
    await vis()
    await waitFor(() => expect(banner()).not.toBeNull())
    expect(vindu()).toBeNull()
  })

  it('avslå og godta er like enkle, og svaret går én gang', async () => {
    db.innkommende = [overtakelse('c', '2027-01-21', NAA + 30 * T)]
    await vis()
    const v = await screen.findByRole('dialog')
    const avsla = within(v).getByRole('button', { name: 'Avslå' })
    const godta = within(v).getByRole('button', { name: 'Overta vakten' })
    expect(avsla.className).toBe(godta.className)
    expect([avsla.dataset.svar, godta.dataset.svar]).toEqual(['avsla', 'godta'])
    expect([...avsla.querySelectorAll('.knapp__ikon')].length).toBe(1)
    expect([...godta.querySelectorAll('.knapp__ikon')].length).toBe(1)
    // Vakten og kalenderen rundt den som piller i statusens tone; de nærmeste vaktene med datoen inne i pillen («Ons 20. jan»).
    const piller = [...v.querySelectorAll('.vfpille')].map((p) => [p.className, p.textContent])
    expect(piller).toEqual([
      ['vfpille tone-blue', 'Vakt 1'],
      ['vfpille tone-teal', 'Hjemmekontor'],
      ['vfpille tone-violet', 'Vakt 2Ons 20. jan'],
    ])
    expect([...v.querySelectorAll('.vfpille .vfpille__dato')].map((d) => d.textContent)).toEqual(['Ons 20. jan'])
    expect(tekst(v, 'vfkort__naermeste')).toBe('Dine nærmeste vakterVakt 2Ons 20. jan')
    expect(tekst(v, 'vfkort__frist')).toBe('Svar innen kl. 16.00 i morgen.')
    db.innkommende = []
    const bruker = userEvent.setup({ advanceTimers: () => {} })
    await bruker.click(godta)
    await bruker.click(godta)
    await waitFor(() => expect(tekst(v, 'vfkort__utfall')).toBe('Du har overtatt Vakt 1 torsdag 21. januar.'))
    expect(db.server).toEqual([{ handling: 'svar', fagmiljo: 'S', foresporsel: 'c', svar: 'godta' }])
    expect(banner()).toBeNull()
    expect(within(v).getByRole('button', { name: 'Lukk' })).toBeTruthy()
  })

  it('sier fra uten grunn når forespørselen ikke er aktiv lenger', async () => {
    db.innkommende = [overtakelse('d', '2027-01-21', NAA + 30 * T)]
    db.serversvar = { status: 409, kropp: { feil: 'Ikke aktiv.' } }
    await vis()
    const v = await screen.findByRole('dialog')
    await userEvent.setup({ advanceTimers: () => {} }).click(within(v).getByRole('button', { name: 'Avslå' }))
    await waitFor(() => expect(within(v).getByText('Forespørselen er ikke aktiv lenger. Du trenger ikke gjøre noe.')).toBeTruthy())
  })

  it('fra en lenke: når forespørselen trekkes etterpå, forsvinner svarknappene', async () => {
    db.innkommende = [overtakelse('l', '2027-01-21', NAA + 30 * T, true)]
    db.enkelt = db.innkommende[0]!
    render(<Foresporselvinduet />)
    act(() => vinduet.sett({ fagmiljo: 'S', ider: ['l'], fraLenke: true }))
    const v = await screen.findByRole('dialog')
    await waitFor(() => expect(within(v).getByRole('button', { name: 'Avslå' })).toBeTruthy())
    // Trukket på en annen enhet: lageret får det med seg, og lenkesvaret står ikke igjen.
    db.innkommende = []
    db.enkelt = null
    await act(async () => ring())
    await waitFor(() => expect(within(v).getByText('Forespørselen er ikke aktiv lenger. Du trenger ikke gjøre noe.')).toBeTruthy())
    expect(within(v).queryByRole('button', { name: 'Avslå' })).toBeNull()
  })

  it('et bytte sier hvem som foreslår det, med profilbildet, og hva mottakeren får i stedet for hva', async () => {
    db.innkommende = [{ ...bytte('x'), initiativtaker_kort: 'Ingrid T.' }]
    await vis()
    const v = await screen.findByRole('dialog')
    // Profilbildet (her initialene, uten bilde) foran kortnavnet i tittelen.
    expect(tittel(v)).toBe('Vil du bytte vakt med ITIngrid T.?')
    expect(v.querySelector('.modallag__tittel .vfperson .kavatar')?.textContent).toBe('IT')
    expect(tekst(v, 'vfkort__byttesetning')).toBe('Ingrid T. spør om du kan ta Vakt 1 tirsdag 26. januar i stedet for tirsdag 19. januar.')
    expect(within(v).getByRole('button', { name: 'Godta bytte' })).toBeTruthy()
    // Banneret på forsiden har den samme setningen, med profilbildet foran.
    expect(tekst(banner(), 'vfbanner__sporsmal')).toBe('ITIngrid T. spør om du kan ta Vakt 1 tirsdag 26. januar i stedet for tirsdag 19. januar.')
  })

  it('en overtakelse har ingen profilbilder', async () => {
    db.innkommende = [overtakelse('y', '2027-01-21', NAA + 30 * T)]
    await vis()
    const v = await screen.findByRole('dialog')
    expect(v.querySelector('.kavatar')).toBeNull()
    expect(banner()?.querySelector('.kavatar')).toBeNull()
  })
})

describe('bjella', () => {
  it('tegner vakten i varselet som en pille, og sier i et testmiljø hvem varselet gjelder', async () => {
    const { lesVarselliste, vaktforesporselvarsel } = await import('../../varsler/modell')
    const { Varseltekst } = await import('../../personal/foresporsler/Varseltekst')
    const [varsel] = lesVarselliste({
      varsler: [
        {
          id: 'v1',
          kategori: 'vaktforesporsler',
          oppdatert_kl: new Date(NAA).toISOString(),
          hendelser: [
            {
              kl: new Date(NAA).toISOString(),
              art: 'byttet',
              tekst: 'Du har nå Vakt 1 torsdag 31. desember i stedet for tirsdag 12. januar.',
              tekstdeler: [{ t: 'Du har nå ' }, { vakt: { navn: 'Vakt 1', tone: 'blue', ikon: 'shield-1' } }, { t: ' torsdag 31. desember i stedet for tirsdag 12. januar.' }],
              til: 'Henrik Dahl',
              sti: '#/personal/foresporsel/f/S',
            },
          ],
        },
      ],
    }).varsler
    const v = vaktforesporselvarsel(varsel!)
    expect(v).toMatchObject({ til: 'Henrik Dahl', sti: '#/personal/foresporsel/f/S' })
    const { container } = render(<Varseltekst deler={v.deler} tekst={v.tekst} />)
    expect(container.textContent).toBe(v.tekst)
    expect(container.querySelector('.vfpille')?.className).toBe('vfpille tone-blue')
    cleanup()
    // Et eldre varsel uten delene: teksten som før.
    expect(render(<Varseltekst deler={null} tekst="Du har overtatt Vakt 1 tirsdag 29. desember." />).container.textContent).toBe(
      'Du har overtatt Vakt 1 tirsdag 29. desember.',
    )
  })
})

describe('forespørselen fra databasen', () => {
  it('leser tonen, ikonet og profilbildene, og en overtakelse får aldri initiativtakerens bilde', () => {
    const bilde = { sti: 'a/b.png', endret: '2027-01-01T00:00:00Z' }
    const b = lesForesporsel({ ...bytte('z'), initiativtaker_bilde: bilde, motpart: { ...(bytte('z').motpart as Rad), bilde } })!
    expect(b.utseende).toEqual({ name: 'Vakt 1', icon: 'shield-1', tone: 'blue' })
    expect(b.initiativtakerbilde).toEqual(bilde)
    expect(b.motpart?.bilde).toEqual(bilde)
    expect(b.naermeste[0]!.utseende).toEqual({ name: 'Vakt 2', icon: 'shield-2', tone: 'violet' })
    const o = lesForesporsel({ ...overtakelse('w', '2027-01-21', NAA), initiativtaker_bilde: bilde, onske: true })!
    expect(o.initiativtakerbilde).toBeUndefined()
    expect(o.utseende.wish).toBe(true)
    // Uten tone og ikon: en nøytral pille med reserveikonet.
    const u = lesForesporsel({ ...overtakelse('v', '2027-01-21', NAA), tone: null, ikon: null })!
    expect(u.utseende).toEqual({ name: 'Vakt 1', icon: '', tone: 'slate' })
  })
})
