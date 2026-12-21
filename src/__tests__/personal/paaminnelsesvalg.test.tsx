// @vitest-environment jsdom
/**
 * Påminnelsene i appen (P6, A-NY-11): valgene per oppgavetype under
 * «Påminnelser om vakter og oppgaver» i varselinnstillingene og i
 * «Min plan» (`Kalendervarsler`), med syntetiske data og falske kall.
 */
import { REMINDER_LIMITS, type Reminder } from '@delt/personal/reminders'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INGEN_RETTIGHETER, type Fagmiljoreferanse, type Rettigheter } from '../../auth/rettigheter'
import { VARSELTEKST, type Formaltjeneste } from '../../components/varsler/Enhetsvarsler'
import type { Chatvarsler, Varseltilstand } from '../../chatvarsler/enhet'
import { VARSELFORMAL } from '../../enhetsvarsler/formal'
import type { Paaminnelsestjeneste, Paaminnelsesvalg as Valg } from '../../personal/paaminnelser/api'
import { lesPaaminnelsesvalg } from '../../personal/paaminnelser/api'
import { KALENDERBRYTER, KALENDERFORMAL, KALENDERVARSLER_RAMME, Kalendervarsler } from '../../personal/paaminnelser/Kalendervarsler'
import type { StatusDefinition } from '@delt/personal/types'
import { meldOktskifte } from '../../auth/oktskifte'
import { glemBildet, oppdaterOgTaVare } from '../../oppdatering/bevaring'
import { Paaminnelsesvalg } from '../../personal/paaminnelser/Paaminnelsesvalg'
import { sporVedUtlasting } from '../hjelp/utlasting'

const LAB: Fagmiljoreferanse = { id: 'lab', nokkel: 'lab', navn: 'Syntetisk lab', standard: true, apent: true, ikon: 'laboratorium' }
let rettigheter: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: LAB, mineFagmiljoer: [LAB], funksjoner: [{ funksjon: 'personal', fagmiljo: 'lab' }] }

vi.mock('../../auth/rettigheter', async (original) => ({
  ...(await original<typeof import('../../auth/rettigheter')>()),
  useRettigheter: () => rettigheter,
}))
let profil = 'meg'
vi.mock('../../auth/okt', () => ({ useProfil: () => ({ id: profil }) }))
vi.mock('../../auth/klient', () => ({ klient: () => ({}) }))

afterEach(() => {
  cleanup()
  // Lagrene lever til økten slutter.
  meldOktskifte()
  glemBildet()
  sessionStorage.clear()
})

const OPPGAVER = [
  { status: 'vakt1', navn: 'Vakt 1' },
  { status: 'referent', navn: 'Referent' },
]

const KONFLIKT = 'Påminnelsene er endret et annet sted. Valgene er hentet på nytt.'

/**
 * En falsk database per fagmiljø: lagrer det den får når versjonen stemmer,
 * og svarer med det, som `personal_lagre_paaminnelser`.
 */
function falsk(start: Reminder[] = [], lagre?: Paaminnelsestjeneste['lagre']) {
  const lagret = new Map<string, { liste: Reminder[]; versjon: number }>()
  const hos = (f: string) => lagret.get(f) ?? (lagret.set(f, { liste: f === 'lab' ? start : [], versjon: 1 }), lagret.get(f)!)
  const svar = (f: string): Valg => ({ oppgaver: OPPGAVER, paaminnelser: hos(f).liste, versjon: `v${hos(f).versjon}`, medarbeider: true })
  const t: Paaminnelsestjeneste = {
    hent: vi.fn(async (f: string) => svar(f)),
    lagre: vi.fn(
      lagre ??
        (async (f: string, l: readonly Reminder[], versjon: string | null) => {
          if (versjon !== svar(f).versjon) throw new Error(KONFLIKT)
          lagret.set(f, { liste: [...l], versjon: hos(f).versjon + 1 })
          return svar(f)
        }),
    ),
  }
  /** Det som er lagret i fagmiljøet; `endre` lagrer et annet sted (en annen fane). */
  return { t, lagret: (f = 'lab') => hos(f).liste, endre: (l: Reminder[], f = 'lab') => lagret.set(f, { liste: l, versjon: hos(f).versjon + 1 }), svar }
}

describe('valgene per oppgavetype', () => {
  it('legger til, endrer og fjerner påminnelser, og lagrer hver endring med en gang', async () => {
    const { t, lagret } = falsk()
    render(<Paaminnelsesvalg tjeneste={t} />)
    const vakt = await screen.findByRole('group', { name: 'Vakt 1' })
    expect(within(vakt).getByText('Ingen påminnelse.')).toBeTruthy()
    await userEvent.click(within(vakt).getByRole('button', { name: 'Legg til påminnelse' }))
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }]))
    expect(t.lagre).toHaveBeenLastCalledWith('lab', [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], 'v1', 'meg')
    // Når: samme dag.
    await userEvent.selectOptions(within(vakt).getByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 0, time: '15:00' }]))
    // Klokkeslettet lagres når feltet forlates.
    const kl = within(vakt).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    await userEvent.clear(kl)
    await userEvent.type(kl, '07:30')
    expect(lagret()[0]!.time).toBe('15:00')
    await userEvent.tab()
    await waitFor(() => expect(lagret()).toEqual([{ statusId: 'vakt1', daysBefore: 0, time: '07:30' }]))
    await userEvent.click(within(vakt).getByRole('button', { name: /Fjern påminnelsen for vakt 1 samme dag kl\. 07:30/ }))
    await waitFor(() => expect(lagret()).toEqual([]))
  })

  it(`tillater høyst ${REMINDER_LIMITS.perTask} per oppgavetype, og to like lagres ikke`, async () => {
    const tre = [0, 1, 2].map((d) => ({ statusId: 'referent', daysBefore: d, time: '08:00' }))
    const { t } = falsk(tre)
    render(<Paaminnelsesvalg tjeneste={t} />)
    const referent = await screen.findByRole('group', { name: 'Referent' })
    expect(within(referent).queryByRole('button', { name: 'Legg til påminnelse' })).toBeNull()
    expect(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' })).toBeTruthy()
    // Den første (to dager før) gjort lik den neste: feilen vises, og ingenting sendes.
    await userEvent.selectOptions(within(referent).getAllByRole('combobox')[0]!, 'Dagen før')
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'To påminnelser er like.')
    expect(t.lagre).not.toHaveBeenCalled()
  })

  it('lagrer én om gangen, i rekkefølge, og hopper over et valg som er gått forbi før det er sendt', async () => {
    const ventende: { liste: Reminder[]; versjon: string | null; svar: () => void }[] = []
    let n = 1
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], (_f, l, versjon) =>
      new Promise((ferdig) =>
        ventende.push({ liste: [...l], versjon, svar: () => ferdig({ oppgaver: OPPGAVER, paaminnelser: [...l], versjon: `v${++n}`, medarbeider: true }) }),
      ),
    )
    render(<Paaminnelsesvalg tjeneste={t} />)
    await screen.findByRole('group', { name: 'Vakt 1' })
    // Raden tegnes på nytt for hvert valg, så feltet hentes hver gang.
    const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
    await userEvent.selectOptions(naar(), 'Samme dag')
    await userEvent.selectOptions(naar(), '2 dager før')
    await userEvent.selectOptions(naar(), '3 dager før')
    // Bare det første er sendt; de neste venter på svaret.
    expect(ventende.map((v) => v.liste[0]!.daysBefore)).toEqual([0])
    // Fanen spør før den lukkes mens endringene venter på å bli lagret (#941).
    expect(sporVedUtlasting()).toBe(true)
    ventende[0]!.svar()
    // Det mellomste er gått forbi og sendes aldri; det siste sendes etter det første.
    await waitFor(() => expect(ventende.map((v) => v.liste[0]!.daysBefore)).toEqual([0, 3]))
    expect(sporVedUtlasting()).toBe(true)
    ventende[1]!.svar()
    await waitFor(() => expect(naar().value).toBe('3'))
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
    expect(t.lagre).toHaveBeenCalledTimes(2)
    // Hver lagring bygger på versjonen den forrige ga.
    expect(ventende.map((v) => v.versjon)).toEqual(['v1', 'v2'])
  })

  it('spør før fanen lukkes mens et nytt klokkeslett ikke er lagret, og ikke ellers (#941)', async () => {
    const start = [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }]
    const { t } = falsk(start)
    render(<Paaminnelsesvalg tjeneste={t} />)
    const kl = within(await screen.findByRole('group', { name: 'Vakt 1' })).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.clear(kl)
    await userEvent.type(kl, '06:45')
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
  })

  it('tar vare på et klokkeslett som ikke er lagret ennå, når appen oppdateres', async () => {
    const start = [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }]
    const { t } = falsk(start)
    render(<Paaminnelsesvalg tjeneste={t} />)
    const kl = within(await screen.findByRole('group', { name: 'Vakt 1' })).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    await userEvent.clear(kl)
    await userEvent.type(kl, '06:45')
    // «Oppdater nå» før feltet er forlatt: den nye versjonen viser utkastet, og ingenting er lagret.
    oppdaterOgTaVare(vi.fn())
    cleanup()
    glemBildet()
    render(<Paaminnelsesvalg tjeneste={falsk(start).t} />)
    const igjen = within(await screen.findByRole('group', { name: 'Vakt 1' })).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    expect(igjen.value).toBe('06:45')
    expect(t.lagre).not.toHaveBeenCalled()
  })

  it('viser aldri eller lagrer valgene fra ett fagmiljø i et annet, også med et forsinket svar, men lagrer det som ventet, ferdig der det hører til', async () => {
    const B: Fagmiljoreferanse = { ...LAB, id: 'lab-b', nokkel: 'lab-b', navn: 'Syntetisk lab B', standard: false }
    const vakt = { statusId: 'vakt1', daysBefore: 1, time: '15:00' }
    let slipp: () => void = () => undefined
    const { t, svar } = falsk([vakt], async (f, l) => {
      // Lagringen i A henger til den slippes.
      if (f === 'lab') await new Promise<void>((r) => (slipp = r))
      return { ...svar(f), paaminnelser: [...l], versjon: 'ny' }
    })
    const før = rettigheter
    try {
      const { rerender } = render(<Paaminnelsesvalg tjeneste={t} />)
      const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
      // Enda en endring i A venter bak den som henger.
      await userEvent.selectOptions(naar(), '3 dager før')
      expect(t.lagre).toHaveBeenCalledTimes(1)
      // Bytte til B: A sine valg forsvinner med en gang, og B sine hentes.
      rettigheter = { ...før, arbeidsfagmiljo: B, mineFagmiljoer: [LAB, B], funksjoner: [...før.funksjoner, { funksjon: 'personal', fagmiljo: 'lab-b' }] }
      rerender(<Paaminnelsesvalg tjeneste={t} />)
      expect(screen.queryByRole('combobox', { name: 'Vakt 1: når' })).toBeNull()
      expect(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByText('Ingen påminnelse.')).toBeTruthy()
      // Svaret fra A kommer: det vises ikke i B. Det som ventet i A, lagres ferdig i A, med A sin liste.
      slipp()
      await waitFor(() => expect(t.lagre).toHaveBeenCalledTimes(2))
      expect(t.lagre).toHaveBeenLastCalledWith('lab', [{ ...vakt, daysBefore: 3 }], 'ny', 'meg')
      expect(screen.queryByRole('combobox', { name: 'Vakt 1: når' })).toBeNull()
      // Den neste endringen i B lagres i B, med B sin liste.
      await userEvent.click(within(screen.getByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' }))
      await waitFor(() => expect(t.lagre).toHaveBeenCalledTimes(3))
      expect(t.lagre).toHaveBeenLastCalledWith('lab-b', [vakt], 'v1', 'meg')
    } finally {
      rettigheter = før
    }
  })

  it('forkaster det som venter når en lagring feiler, og viser det som er lagret', async () => {
    let feil: (e: Error) => void = () => undefined
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], () => new Promise((_, avvis) => (feil = avvis)))
    render(<Paaminnelsesvalg tjeneste={t} />)
    const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    // En ny endring mens den første lagres.
    await userEvent.selectOptions(naar(), '3 dager før')
    feil(new Error('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.'))
    expect((await screen.findByRole('alert')).textContent).toBe('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    // Det som er lagret vises igjen, og den ventende endringen er ikke sendt.
    await waitFor(() => expect(naar().value).toBe('1'))
    expect(t.lagre).toHaveBeenCalledTimes(1)
    expect(t.hent).toHaveBeenCalledTimes(2)
    // Den forkastede endringen holder ikke fanen igjen.
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
  })

  it('deler valgene mellom varselinnstillingene og «Min plan»', async () => {
    const { t, lagret } = falsk()
    render(
      <>
        <section aria-label="Varselinnstillingene">
          <Paaminnelsesvalg tjeneste={t} />
        </section>
        <section aria-label="Min plan">
          <Paaminnelsesvalg tjeneste={t} />
        </section>
      </>,
    )
    const innstillinger = within(await screen.findByRole('region', { name: 'Varselinnstillingene' }))
    const mine = within(screen.getByRole('region', { name: 'Min plan' }))
    await userEvent.click(within(await innstillinger.findByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' }))
    // Begge viser den nye, og den neste fra det andre stedet bygger på den.
    expect(await mine.findByRole('combobox', { name: 'Vakt 1: når' })).toBeTruthy()
    await userEvent.click(within(mine.getByRole('group', { name: 'Referent' })).getByRole('button', { name: 'Legg til påminnelse' }))
    await waitFor(() => expect(lagret()).toHaveLength(2))
    expect(innstillinger.getAllByRole('combobox')).toHaveLength(2)
    expect(t.hent).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('skriver ikke over valg som er lagret et annet sted, men henter dem', async () => {
    const { t, lagret, endre } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }])
    render(<Paaminnelsesvalg tjeneste={t} />)
    await screen.findByRole('combobox', { name: 'Vakt 1: når' })
    // En annen fane har lagret noe annet siden lista ble hentet.
    endre([{ statusId: 'referent', daysBefore: 2, time: '08:00' }])
    await userEvent.click(within(screen.getByRole('group', { name: 'Referent' })).getByRole('button', { name: 'Legg til påminnelse' }))
    expect((await screen.findByRole('alert')).textContent).toBe(KONFLIKT)
    expect(lagret()).toEqual([{ statusId: 'referent', daysBefore: 2, time: '08:00' }])
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Vakt 1: når' })).toBeNull())
    expect(within(screen.getByRole('group', { name: 'Referent' })).getAllByRole('combobox')).toHaveLength(1)
  })

  it('lar ingenting endres mens valgene hentes på nytt etter en avvist lagring', async () => {
    const { t, lagret, endre, svar } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }])
    render(<Paaminnelsesvalg tjeneste={t} />)
    await screen.findByRole('combobox', { name: 'Vakt 1: når' })
    // En annen fane lagrer Y; hentingen etter avvisningen henger til den slippes.
    const y = [{ statusId: 'referent', daysBefore: 2, time: '08:00' }]
    endre(y)
    let slipp: () => void = () => undefined
    vi.mocked(t.hent).mockImplementationOnce((f) => new Promise((r) => (slipp = () => r(svar(f)))))
    await userEvent.click(within(screen.getByRole('group', { name: 'Referent' })).getByRole('button', { name: 'Legg til påminnelse' }))
    expect((await screen.findByRole('alert')).textContent).toBe(KONFLIKT)
    // Imens er alle valgene stengt, og et forsøk på å endre sendes ikke.
    const referent = screen.getByRole('group', { name: 'Referent' })
    expect(referent).toHaveProperty('disabled', true)
    await userEvent.click(within(screen.getByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: /Fjern påminnelsen/ }))
    expect(t.lagre).toHaveBeenCalledTimes(1)
    slipp()
    // Y vises slik den er lagret, og kan endres igjen.
    await waitFor(() => expect(screen.getByRole('group', { name: 'Referent' })).toHaveProperty('disabled', false))
    expect(screen.queryByRole('combobox', { name: 'Vakt 1: når' })).toBeNull()
    expect(lagret()).toEqual(y)
    await userEvent.click(within(screen.getByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' }))
    await waitFor(() => expect(lagret()).toEqual([...y, { statusId: 'vakt1', daysBefore: 1, time: '15:00' }]))
  })

  it('viser ingen valg når de ikke kan hentes på nytt, før «Prøv igjen»', async () => {
    const { t, lagret, endre } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }])
    render(<Paaminnelsesvalg tjeneste={t} />)
    await screen.findByRole('combobox', { name: 'Vakt 1: når' })
    endre([])
    vi.mocked(t.hent).mockRejectedValueOnce(new Error('Nettet er nede.'))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    expect(await screen.findByText(`${KONFLIKT} Fikk ikke hentet påminnelsene.`)).toBeTruthy()
    // Ingen valg å bygge videre på.
    expect(screen.queryByRole('group', { name: 'Vakt 1' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    expect(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByText('Ingen påminnelse.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lagret()).toEqual([])
    expect(t.lagre).toHaveBeenCalledTimes(1)
  })

  it('sender eller viser aldri noe den forrige kontoen satte i gang, når en annen logger inn', async () => {
    const vakt = { statusId: 'vakt1', daysBefore: 1, time: '15:00' }
    let slipp: () => void = () => undefined
    const { t, svar } = falsk([vakt], async (f, l) => {
      if (profil === 'meg') await new Promise<void>((r) => (slipp = r))
      return { ...svar(f), paaminnelser: [...l], versjon: 'ny' }
    })
    try {
      const { rerender } = render(<Paaminnelsesvalg tjeneste={t} />)
      const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
      // Enda en lagring venter bak den som henger.
      await userEvent.selectOptions(naar(), '3 dager før')
      expect(t.lagre).toHaveBeenCalledTimes(1)
      // En annen logger inn i den samme appen: valgene hentes for den nye kontoen.
      profil = 'annen'
      rerender(<Paaminnelsesvalg tjeneste={t} />)
      await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(naar().value).toBe('1'))
      // Det forsinkede svaret vises ikke, og det som ventet, sendes ikke.
      slipp()
      await new Promise((r) => setTimeout(r, 20))
      expect(naar().value).toBe('1')
      expect(t.lagre).toHaveBeenCalledTimes(1)
    } finally {
      profil = 'meg'
    }
  })

  it('lagrer to endringer ferdig når siden lukkes mens den første venter, og viser dem når den åpnes igjen', async () => {
    const v: (() => void)[] = []
    const { t, lagret, svar } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }])
    const ekte = vi.mocked(t.lagre).getMockImplementation()!
    vi.mocked(t.lagre).mockImplementation(async (...a) => {
      await new Promise<void>((r) => v.push(r))
      return ekte(...a)
    })
    const { unmount } = render(<Paaminnelsesvalg tjeneste={t} />)
    const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    await userEvent.click(within(screen.getByRole('group', { name: 'Referent' })).getByRole('button', { name: 'Legg til påminnelse' }))
    // Lukket mens den første venter: begge lagres likevel, i rekkefølge.
    unmount()
    v[0]!()
    await waitFor(() => expect(v).toHaveLength(2))
    v[1]!()
    await waitFor(() => expect(lagret()).toHaveLength(2))
    expect(lagret()).toEqual([
      { statusId: 'vakt1', daysBefore: 0, time: '15:00' },
      { statusId: 'referent', daysBefore: 1, time: '15:00' },
    ])
    render(<Paaminnelsesvalg tjeneste={t} />)
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Vakt 1' })).toHaveProperty('disabled', false))
    expect(naar().value).toBe('0')
    expect(svar('lab').paaminnelser).toEqual(lagret())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sier fra neste gang når en endring ikke ble lagret mens siden var lukket', async () => {
    let avvis: (e: Error) => void = () => undefined
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], () => new Promise((_, a) => (avvis = a)))
    const { unmount } = render(<Paaminnelsesvalg tjeneste={t} />)
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Vakt 1: når' }), '3 dager før')
    unmount()
    avvis(new Error('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.'))
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
    // Åpnet igjen: feilen over det som er lagret, og den neste endringen er ikke sendt.
    render(<Paaminnelsesvalg tjeneste={t} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    await waitFor(() => expect(screen.getByRole('group', { name: 'Vakt 1' })).toHaveProperty('disabled', false))
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' }).value).toBe('1')
    expect(t.lagre).toHaveBeenCalledTimes(1)
  })

  it('sender ikke det som venter etter øktskiftet, og viser ikke svar som kommer etterpå, uten at siden åpnes på nytt', async () => {
    let slipp: () => void = () => undefined
    const { t, svar } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], async (f, l) => {
      await new Promise<void>((r) => (slipp = r))
      return { ...svar(f), paaminnelser: [...l], versjon: 'ny' }
    })
    render(<Paaminnelsesvalg tjeneste={t} />)
    const naar = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Vakt 1: når' })
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Vakt 1: når' }), 'Samme dag')
    await userEvent.selectOptions(naar(), '3 dager før')
    // Utlogging, eller en annen som logger inn: siden står som den er.
    act(() => meldOktskifte())
    slipp()
    await new Promise((r) => setTimeout(r, 20))
    expect(t.lagre).toHaveBeenCalledTimes(1)
    expect(t.lagre).toHaveBeenLastCalledWith('lab', [{ statusId: 'vakt1', daysBefore: 0, time: '15:00' }], 'v1', 'meg')
    // Svaret er ikke vist: siden viser fortsatt det siste valget, som ikke er sendt.
    expect(naar().value).toBe('3')
    expect(t.hent).toHaveBeenCalledTimes(1)
  })

  it('viser feilen fra databasen og henter valgene på nytt', async () => {
    const { t } = falsk([], async () => {
      throw new Error('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    })
    render(<Paaminnelsesvalg tjeneste={t} />)
    await userEvent.click(within(await screen.findByRole('group', { name: 'Vakt 1' })).getByRole('button', { name: 'Legg til påminnelse' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Påminnelser kan bare gjelde vaktene og oppgavene i kalenderen.')
    await waitFor(() => expect(t.hent).toHaveBeenCalledTimes(2))
  })

  it('sier fra uten kalenderen i fagmiljøet man arbeider i, og henter ingenting', async () => {
    const { t } = falsk()
    const før = rettigheter
    rettigheter = { ...før, funksjoner: [] }
    render(<Paaminnelsesvalg tjeneste={t} />)
    expect(screen.getByText('Påminnelsene gjelder kalenderen i fagmiljøet du arbeider i.')).toBeTruthy()
    expect(t.hent).not.toHaveBeenCalled()
    rettigheter = før
  })
})

/** En falsk enhet som starter i `start`; `slaPa` gir tilstanden etter påslaget. */
function enhet(start: Varseltilstand, slaPa: () => Promise<Varseltilstand> = async () => 'pa'): Chatvarsler {
  return {
    tilstand: vi.fn(async () => start),
    lytt: vi.fn(() => () => undefined),
    slaPa: vi.fn(slaPa),
    slaAv: vi.fn(async () => 'av' as const),
    synk: vi.fn(async () => undefined),
    vedUtlogging: vi.fn(async () => undefined),
    uavklart: vi.fn(async () => null),
    ryddEnheten: vi.fn(async () => undefined),
  }
}

/** Formålene i databasen: chat og kalenderens to, med valgene i `pa`. */
function formaltjeneste(pa: Partial<Record<string, boolean>> = {}): Formaltjeneste {
  return {
    hent: vi.fn(async () => ['chat', 'kalender', 'kalenderendring'].map((formal) => ({ formal, pa: pa[formal] ?? false }))),
    sett: vi.fn(async () => undefined),
  }
}

const bryter = (formal: keyof typeof KALENDERBRYTER) => screen.findByRole<HTMLInputElement>('switch', { name: KALENDERBRYTER[formal] })

describe('varslene i «Min plan» (#687)', () => {
  it('har én overskrift og bare de to bryterne, endringene øverst og uten forklaring', async () => {
    const { t } = falsk()
    render(<Kalendervarsler varsler={enhet('av')} tjeneste={formaltjeneste()} paaminnelser={t} />)
    await bryter('kalender')
    expect(screen.getByRole('heading', { name: 'Varsler på denne enheten' })).toBeTruthy()
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(screen.getAllByRole('switch').map((b) => b.closest('label')!.textContent)).toEqual([KALENDERBRYTER.kalenderendring, KALENDERBRYTER.kalender])
    expect(screen.queryByRole('switch', { name: /Chatmeldinger/ })).toBeNull()
    expect(document.querySelector('.varselinnstilling__forklaring')).toBeNull()
    // Rekkevidden står bak et info-ikon ved overskriften, ikke som tekst under bryterne.
    const info = screen.getByRole('button', { name: 'Om varslene på denne enheten' })
    expect(info.getAttribute('aria-describedby') ? document.getElementById(info.getAttribute('aria-describedby')!)?.textContent : KALENDERVARSLER_RAMME).toBe(KALENDERVARSLER_RAMME)
  })

  it('et avslag gjelder kontoen: på en annen enhet står valget av også (ingen valg per enhet)', async () => {
    const f = formaltjeneste({ kalenderendring: true })
    const t = falsk().t
    render(
      <>
        <div data-testid="pc">
          <Kalendervarsler varsler={enhet('pa')} tjeneste={f} paaminnelser={t} />
        </div>
        <div data-testid="telefon">
          <Kalendervarsler varsler={enhet('pa')} tjeneste={f} paaminnelser={t} />
        </div>
      </>,
    )
    const pc = within(screen.getByTestId('pc'))
    const telefon = within(screen.getByTestId('telefon'))
    const her = await pc.findByRole<HTMLInputElement>('switch', { name: KALENDERBRYTER.kalenderendring })
    const der = await telefon.findByRole<HTMLInputElement>('switch', { name: KALENDERBRYTER.kalenderendring })
    await waitFor(() => expect([her.checked, der.checked, her.disabled]).toEqual([true, true, false]))
    await userEvent.click(her)
    await waitFor(() => expect([her.checked, der.checked]).toEqual([false, false]))
    expect(f.sett).toHaveBeenCalledWith('kalenderendring', false, 'meg')
  })

  it('når enheten slås på, gjelder også de andre valgene kontoen alt har', async () => {
    const v = enhet('av')
    const f = formaltjeneste({ chat: true, kalenderendring: true })
    render(<Kalendervarsler varsler={v} tjeneste={f} paaminnelser={falsk().t} />)
    const endring = await bryter('kalenderendring')
    const paaminnelser = await bryter('kalender')
    await waitFor(() => expect(paaminnelser.disabled).toBe(false))
    expect(endring.checked).toBe(false)
    await userEvent.click(paaminnelser)
    await waitFor(() => expect([paaminnelser.checked, endring.checked]).toEqual([true, true]))
    // Bare påminnelsene ble lagret; endringsvarselet var alt valgt for kontoen.
    expect(f.sett).toHaveBeenCalledTimes(1)
    expect(f.sett).toHaveBeenCalledWith('kalender', true, 'meg')
  })

  it('slår på enheten og så formålet, og viser påminnelsene med statusikonet', async () => {
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '14:44' }])
    const v = enhet('av')
    const f = formaltjeneste()
    const statuser = new Map([['vakt1', { id: 'vakt1', name: 'Vakt 1', icon: 'shield-1', tone: 'vakt' } as unknown as StatusDefinition]])
    render(<Kalendervarsler varsler={v} tjeneste={f} paaminnelser={t} statuser={statuser} />)
    const b = await bryter('kalender')
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(b.checked).toBe(false)
    await userEvent.click(b)
    await waitFor(() => expect(b.checked).toBe(true))
    expect(v.slaPa).toHaveBeenCalledWith('meg')
    expect(f.sett).toHaveBeenCalledWith('kalender', true, 'meg')
    expect(f.sett).toHaveBeenCalledTimes(1)
    // Tidspunktene under, med skjoldet foran navnet og alt på én rad, uten «kl.».
    const vakt = await screen.findByRole('group', { name: 'Vakt 1' })
    expect(vakt.querySelector('legend .statusikon')).not.toBeNull()
    const rad = within(vakt).getByRole('listitem')
    expect([...rad.children].map((c) => c.tagName)).toEqual(['SELECT', 'INPUT', 'BUTTON'])
    expect(rad.textContent).not.toContain('kl.')
    // Endringsvarselet er ikke valgt, så det står av selv om enheten er på.
    expect((await bryter('kalenderendring')).checked).toBe(false)
  })

  it('slår bare på formålet når enheten alt er på, og bare av formålet (enheten står)', async () => {
    const v = enhet('pa')
    const f = formaltjeneste({ chat: true })
    render(<Kalendervarsler varsler={v} tjeneste={f} paaminnelser={falsk().t} />)
    const b = await bryter('kalenderendring')
    await waitFor(() => expect(b.disabled).toBe(false))
    await userEvent.click(b)
    await waitFor(() => expect(b.checked).toBe(true))
    await userEvent.click(b)
    await waitFor(() => expect(b.checked).toBe(false))
    expect(f.sett).toHaveBeenNthCalledWith(1, 'kalenderendring', true, 'meg')
    expect(f.sett).toHaveBeenNthCalledWith(2, 'kalenderendring', false, 'meg')
    expect(v.slaPa).not.toHaveBeenCalled()
    expect(v.slaAv).not.toHaveBeenCalled()
  })

  it('står av når enheten er av, selv om formålet er valgt (et annet sted)', async () => {
    render(<Kalendervarsler varsler={enhet('av')} tjeneste={formaltjeneste({ kalender: true, kalenderendring: true })} paaminnelser={falsk().t} />)
    const b = await bryter('kalender')
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(b.checked).toBe(false)
    expect((await bryter('kalenderendring')).checked).toBe(false)
    expect(screen.queryByRole('group', { name: 'Vakt 1' })).toBeNull()
  })

  it('lagrer ikke formålet når enheten ikke kan slås på', async () => {
    const v = enhet('av', async () => 'blokkert')
    const f = formaltjeneste()
    render(<Kalendervarsler varsler={v} tjeneste={f} paaminnelser={falsk().t} />)
    const b = await bryter('kalenderendring')
    await waitFor(() => expect(b.disabled).toBe(false))
    await userEvent.click(b)
    expect(await screen.findByText(VARSELTEKST.blokkert)).toBeTruthy()
    expect(b.checked).toBe(false)
    expect(b.disabled).toBe(true)
    expect(f.sett).not.toHaveBeenCalled()
  })

  it.each(['blokkert', 'hjemskjerm', 'ustottet'] as const)('er låst og sier hvorfor når enheten er «%s»', async (tilstand) => {
    render(<Kalendervarsler varsler={enhet(tilstand)} tjeneste={formaltjeneste({ kalender: true })} paaminnelser={falsk().t} />)
    expect(await screen.findByText(VARSELTEKST[tilstand])).toBeTruthy()
    for (const b of screen.getAllByRole<HTMLInputElement>('switch')) expect([b.checked, b.disabled]).toEqual([false, true])
  })

  it('vises ikke for den som ikke har kalenderens formål', async () => {
    const f: Formaltjeneste = { hent: vi.fn(async () => [{ formal: 'chat', pa: true }]), sett: vi.fn(async () => undefined) }
    const { container } = render(<Kalendervarsler varsler={enhet('pa')} tjeneste={f} />)
    await waitFor(() => expect(f.hent).toHaveBeenCalled())
    await act(async () => undefined)
    expect(container.innerHTML).toBe('')
  })
})

describe('de to utgavene av påminnelsene (kontrollen av PR #689)', () => {
  const STATUSER = new Map([['vakt1', { id: 'vakt1', name: 'Vakt 1', icon: 'shield-1', tone: 'vakt' } as unknown as StatusDefinition]])

  it('under bjella som før: innledningen, «kl.» foran klokkeslettet og ingen ikoner', async () => {
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '14:44' }])
    const { container } = render(<Paaminnelsesvalg tjeneste={t} statuser={STATUSER} />)
    const vakt = await screen.findByRole('group', { name: 'Vakt 1' })
    expect(container.querySelector('.paaminnelser--kompakt')).toBeNull()
    expect(container.querySelector('.paaminnelser__merknad')?.textContent).toContain('Låseskjermen viser ikke hva oppgaven er.')
    expect(vakt.querySelector('.statusikon')).toBeNull()
    const kl = within(vakt).getByLabelText<HTMLInputElement>('Vakt 1: klokkeslett')
    expect(kl.closest('label.paaminnelser__kl')?.textContent).toBe('kl.')
  })

  it('i «Min plan» kompakt: ikonet, ingen «kl.», og innledningen bare for skjermleser', async () => {
    const { t } = falsk([{ statusId: 'vakt1', daysBefore: 1, time: '14:44' }])
    const { container } = render(<Paaminnelsesvalg tjeneste={t} statuser={STATUSER} kompakt />)
    const vakt = await screen.findByRole('group', { name: 'Vakt 1' })
    expect(container.querySelector('.paaminnelser--kompakt')).not.toBeNull()
    const innledning = [...container.querySelectorAll('p')].find((p) => p.textContent?.includes('Låseskjermen'))
    expect(innledning?.className).toBe('kun-skjermleser')
    expect(vakt.querySelector('legend .statusikon')).not.toBeNull()
    expect(container.querySelector('label.paaminnelser__kl')).toBeNull()
    expect(within(vakt).getByRole('listitem').textContent).not.toContain('kl.')
  })
})

describe('formålene i appen', () => {
  it('står i varselinnstillingene med påminnelsene under', () => {
    expect(Object.keys(VARSELFORMAL)).toEqual(expect.arrayContaining([...KALENDERFORMAL]))
    expect(VARSELFORMAL.kalender!.Innstillinger).toBeTruthy()
  })

  it('leser svaret fra databasen og hopper over det som har feil form', () => {
    expect(
      lesPaaminnelsesvalg({
        oppgaver: [{ status: 'vakt1', navn: 'Vakt 1', ikon: 'shield-1' }, { status: 1 }],
        paaminnelser: [{ status: 'vakt1', dager: 1, kl: '15:00' }, { status: 'vakt1', dager: '1', kl: '15:00' }],
        medarbeider: true,
      }),
    ).toEqual({ oppgaver: [{ status: 'vakt1', navn: 'Vakt 1' }], paaminnelser: [{ statusId: 'vakt1', daysBefore: 1, time: '15:00' }], versjon: null, medarbeider: true })
    expect(lesPaaminnelsesvalg({ versjon: 'abc' }).versjon).toBe('abc')
    expect(lesPaaminnelsesvalg(null)).toEqual({ oppgaver: [], paaminnelser: [], versjon: null, medarbeider: false })
  })
})
