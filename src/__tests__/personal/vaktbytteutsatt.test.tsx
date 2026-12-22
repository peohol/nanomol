// @vitest-environment jsdom
/**
 * Vaktbytte med en kollega som har fri, i nettleseren (#1258, docs/personal.md
 * §6.7 «Bytte med en som har fri»), med serveren og databasen erstattet og bare
 * syntetiske data:
 *
 * - byttemodusen: klokken på målene (begrenset går foran utsatt), med ord i lista og en forklaring, og at en kollega
 *   uten nok tid ikke kan velges, uten grunnen;
 * - bekreftelsen: ingenting ekstra når kollegaen varsles nå med normal tid, og ellers når hen varsles, den ventede
 *   fristen og den begrensede tiden, uten hvorfor;
 * - mottakeren mens hen har fri: byttene står i «Min plan», samlet når flere gjelder den samme vakten, kan besvares, og
 *   gir verken banner eller vindu av seg selv; å åpne et av dem merker det ikke som sett;
 * - den som spurte: «Venter på varsling» med tidspunktene.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import type { CalendarEntry } from '@delt/personal/types'
import { makeState } from './fixtures'

const NAA = Date.UTC(2027, 0, 4, 9, 0) // mandag 4. januar 2027 kl. 10.00 i Oslo
const kl = (d: string) => new Date(`${d}+01:00`).toISOString()
const rad = (id: string, personId: string, date: string): CalendarEntry => ({ id, personId, date, statusId: S.duty1, ruleVersion: 1 })
const TILSTAND = {
  ...makeState(),
  publishedThrough: '2027-12-31',
  entries: [rad('min', 'f1', '2027-01-21'), rad('na', 'f2', '2027-01-26'), rad('utsatt', 'f3', '2027-01-27'), rad('kort', 'f4', '2027-01-28'), rad('forsent', 'f5', '2027-01-29')],
}

const db = vi.hoisted(() => ({
  kall: [] as string[],
  svar: {} as Record<string, unknown>,
  enkelt: null as Record<string, unknown> | null,
  server: [] as Record<string, unknown>[],
  mal: [] as Record<string, unknown>[],
  ny: {} as Record<string, unknown>,
  beskjeder: [] as string[],
}))
vi.mock('../../auth/klient', () => ({
  klient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'syntetisk' } } }) },
    rpc: async (funksjon: string) => {
      db.kall.push(funksjon)
      if (funksjon === 'personal_vaktforesporsler')
        return { data: { naa: new Date(NAA).toISOString(), i_dag: '2027-01-04', tidssone: 'Europe/Oslo', innkommende: [], utgaende: [], bundne: [], ...db.svar }, error: null }
      if (funksjon === 'personal_vaktforesporsel') return { data: { ...db.enkelt, naa: new Date(NAA).toISOString(), tidssone: 'Europe/Oslo' }, error: null }
      return { data: 0, error: null }
    },
  }),
}))
vi.mock('../../sanntid/dorklokke', async (original) => ({ ...(await original<object>()), lagAbonner: () => () => () => {} }))
vi.mock('../../auth/rettigheter', async (original) => ({ ...(await original<object>()), harFunksjon: () => true, useRettigheter: () => ({ systemarkitekt: true }) }))
vi.mock('../../personal/kalender/Kalenderdata', async (original) => ({
  ...(await original<object>()),
  useKalender: () => ({ state: TILSTAND, today: '2027-01-04', meg: 'f1', fagmiljo: 'S', notify: (t: string) => db.beskjeder.push(t) }),
}))

const { VaktbytteProvider, useVaktbytte } = await import('../../personal/foresporsler/Vaktbytte')
const { Foresporselsliste } = await import('../../personal/foresporsler/Foresporselsliste')
const { Foresporselbeskjed } = await import('../../personal/foresporsler/Foresporselbeskjed')
const { stoppForesporslene } = await import('../../personal/foresporsler/lager')
const { apneVindu, vinduet } = await import('../../personal/foresporsler/Foresporselvindu')

beforeAll(() => {
  globalThis.CSS ??= {} as typeof CSS
  CSS.escape ??= (s: string) => s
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
    const kropp = JSON.parse(String(init?.body)) as Record<string, unknown>
    db.server.push(kropp)
    return new Response(JSON.stringify(kropp.handling === 'byttemal' ? { mal: db.mal } : { foresporsel: db.ny }), { status: 200 })
  }) as unknown as typeof fetch
})
afterEach(() => {
  cleanup()
  act(() => vinduet.sett(null))
  stoppForesporslene()
  vi.useRealTimers()
  Object.assign(db, { kall: [], svar: {}, enkelt: null, server: [], mal: [], ny: {}, beskjeder: [] })
})

const mal = (oppforing: string, dato: string, medarbeider: string, resten: object) => ({ oppforing, dato, medarbeider, gyldig: true, advarsler: [], ...resten })
const MAL = [
  mal('na', '2027-01-26', 'f2', { varsling: { kl: null, frist: kl('2027-01-07T10:00:00'), timer: 24, begrenset: false } }),
  mal('utsatt', '2027-01-27', 'f3', { varsling: { kl: kl('2027-01-11T08:00:00'), frist: kl('2027-01-13T08:00:00'), timer: 16, begrenset: false } }),
  mal('kort', '2027-01-28', 'f4', { varsling: { kl: kl('2027-01-19T08:00:00'), frist: kl('2027-01-20T08:00:00'), timer: 6, begrenset: true } }),
  mal('forsent', '2027-01-29', 'f5', { gyldig: false, forKortTid: 'Kollegaen vil ikke ha tilstrekkelig tid til å besvare forespørselen før vakten.' }),
]
function Kalender() {
  const vb = useVaktbytte()!
  return (
    <div>
      <button onClick={() => vb.start('min')}>Bytt</button>
      {TILSTAND.entries.map((e) => (
        <span key={e.id} className="kalendermerke" data-oppforing={e.id} />
      ))}
    </div>
  )
}
const merket = (id: string) => document.querySelector<HTMLElement>(`[data-oppforing="${id}"]`)!
async function byttemodus() {
  db.mal = MAL
  render(
    <VaktbytteProvider>
      <Kalender />
    </VaktbytteProvider>,
  )
  await waitFor(() => expect(merket('min').hasAttribute('data-bytt')).toBe(true))
  fireEvent.click(screen.getByText('Bytt'))
  await waitFor(() => expect(merket('na').dataset.byttemal).toBe('gyldig'))
  return screen.getByRole('region', { name: 'Bytt vakt' })
}
const infoen = () => screen.getByRole('dialog').querySelector('.vfdialog')!.textContent!

describe('byttemodusen', () => {
  it('merker målene med klokken, og sier det med ord i lista og forklaringen', async () => {
    const linje = await byttemodus()
    expect(['na', 'utsatt', 'kort', 'forsent'].map((id) => [merket(id).dataset.byttemal, merket(id).dataset.byttevarsling])).toEqual([
      ['gyldig', undefined],
      ['gyldig', 'utsatt'],
      ['gyldig', 'begrenset'],
      ['ugyldig', undefined],
    ])
    const valg = [...linje.querySelectorAll('.byttelinje__valg')]
    expect(valg.map((v) => v.querySelector('.byttelinje__merke')?.textContent ?? null)).toEqual([null, 'Utsatt varsling', 'Begrenset tid'])
    expect(within(linje).getByRole('list', { name: 'Klokkene' }).textContent).toBe('Utsatt varsling: varsles når kollegaen er tilbake.Begrenset tid: mindre tid enn normalt til å svare.')
    // Merkingen av kalenderen rører ikke klokkene i lista.
    expect(valg.map((v) => v.querySelector<HTMLElement>('.bytteklokke')?.dataset.klokke ?? null)).toEqual([null, 'utsatt', 'begrenset'])
  })

  it('uten nok tid: beskjeden i linja, ingen bekreftelse', async () => {
    const linje = await byttemodus()
    fireEvent.click(merket('forsent'))
    expect(within(linje).getByRole('status').textContent).toBe('Kollegaen vil ikke ha tilstrekkelig tid til å besvare forespørselen før vakten.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('bekreftelsen', () => {
  it('er som før når kollegaen varsles nå og har normal tid', async () => {
    await byttemodus()
    fireEvent.click(merket('na'))
    expect(infoen()).toMatch(/^Hvis .+ godtar, får du .+ tirsdag 26\. januar i stedet for torsdag 21\. januar\.$/)
    expect(screen.getByRole('button', { name: 'Send forslaget' })).toBeTruthy()
  })

  it('utsatt varsling: når kollegaen varsles, den ventede fristen og reservasjonen, aldri hvorfor', async () => {
    await byttemodus()
    fireEvent.click(merket('utsatt'))
    const t = infoen()
    expect(t).toContain('er for tiden utilgjengelig, og varsles først mandag 11. januar kl. 08.00. Forespørselen kan likevel ses og besvares i Nanomol allerede nå.')
    expect(t).toContain('Forventet svarfrist er onsdag 13. januar kl. 08.00.')
    expect(t).toContain('Din egen vakt er reservert til forespørselen er avsluttet.')
    expect(t).not.toMatch(/ferie|borte|\bhun\b|\bhan\b|Begrenset/i)
    db.ny = utgaende
    fireEvent.click(screen.getByRole('button', { name: 'Bekreft forespørsel' }))
    await waitFor(() => expect(db.beskjeder.at(-1)).toMatch(/^Forespørselen er registrert\. .+ varsles mandag 11\. januar kl\. 08\.00\.$/))
    expect(db.server.at(-1)).toEqual({ handling: 'ny', fagmiljo: 'S', art: 'bytte', oppforing: 'min', dato: '2027-01-21', motpart: 'utsatt', motpartDato: '2027-01-27' })
  })

  it('begrenset tid: når, hvor mange arbeidstimer, og at svaret kan utebli', async () => {
    await byttemodus()
    fireEvent.click(merket('kort'))
    const t = infoen()
    expect(t).toContain('varsles først tirsdag 19. januar kl. 08.00')
    expect(t).toMatch(/Begrenset tid til å svare.+ får omtrent 6 arbeidstimer på seg, og må svare innen onsdag 20\. januar kl\. 08\.00\. Det er derfor mulig at du ikke får svar i tide\./)
    expect(t).not.toContain('Forventet svarfrist')
  })
})

const VARSLING = { kl: kl('2027-01-11T08:00:00'), frist: kl('2027-01-13T08:00:00') }
const inn = (id: string, fra: string, dato: string, min = 'o-min') => ({
  id,
  fagmiljo: 'S',
  art: 'bytte',
  rolle: 'mottaker',
  tilstand: 'aktiv',
  dato,
  status: 'vakt1',
  navn: 'Vakt 1',
  tone: 'blue',
  ikon: 'shield-1',
  oppforing: `o-${id}`,
  sluttfrist: kl('2027-01-15T12:00:00'),
  svarfrist: null,
  varsling: VARSLING,
  vist: null,
  initiativtaker: fra,
  motpart: { dato: min === 'o-min' ? '2027-01-19' : '2027-02-02', oppforing: min, navn: 'Ola Testmann' },
  dagen: [],
  naermeste: [],
})
const utgaende = { ...inn('u', 'Ola Testmann', '2027-01-21'), rolle: 'initiativtaker', motpart: { dato: '2027-01-27', oppforing: 'utsatt', navn: 'Ingrid Testesen' } }

describe('mottakeren mens hen har fri', () => {
  it('ser byttene i «Min plan», samlet når de gjelder den samme vakten, og kan svare på det ene', async () => {
    db.svar = { ventende: [inn('a', 'Alma Testesen', '2027-01-26'), inn('b', 'Bo Testesen', '2027-01-28'), inn('c', 'Cato Testesen', '2027-02-04', 'o-annen')] }
    render(<Foresporselsliste fagmiljo="S" />)
    const gruppe = await screen.findByRole('group', { name: '2 forslag om samme vakt' })
    expect(gruppe.textContent).toContain('To kolleger vil bytte til seg Vakt 1 tirsdag 19. januar. Du kan godta ett av byttene. Da faller de andre bort.')
    expect(gruppe.querySelectorAll('.vfkort').length).toBe(2)
    // Forklaringen står én gang over de to, og én gang i kortet som står alene.
    expect(document.body.textContent!.split('Du kan svare allerede nå hvis du ønsker det. Svarfristen begynner først å løpe når du er tilbake på jobb.').length).toBe(3)
    expect(within(gruppe).getAllByText('Forventet svarfrist er onsdag 13. januar kl. 08.00.').length).toBe(2)
    expect(document.body.textContent).not.toContain('Svar innen')
    db.svar = { ventende: [inn('c', 'Cato Testesen', '2027-02-04', 'o-annen')] }
    fireEvent.click(within(gruppe).getAllByRole('button', { name: 'Godta bytte' })[1]!)
    await waitFor(() => expect(screen.queryByRole('group', { name: /samme vakt/ })).toBeNull())
    expect(db.server).toEqual([{ handling: 'svar', fagmiljo: 'S', foresporsel: 'b', svar: 'godta' }])
  })

  it('får verken banner eller vindu av seg selv, og et åpnet bytte regnes ikke som sett', async () => {
    db.svar = { ventende: [inn('a', 'Alma Testesen', '2027-01-26')] }
    render(<Foresporselbeskjed fagmiljo={{ id: 'S', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false } as never} />)
    await waitFor(() => expect(db.kall).toContain('personal_vaktforesporsler'))
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Vaktforespørsler' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    // Fra bjella: åpnes, kan besvares, og «Bestem senere» lukker uten å svare eller merke den sett.
    db.enkelt = inn('a', 'Alma Testesen', '2027-01-26')
    act(() => apneVindu({ fagmiljo: 'S', ider: ['a'], fraLenke: true }))
    const v = await screen.findByRole('dialog')
    await waitFor(() => expect(within(v).getByRole('button', { name: 'Godta bytte' })).toBeTruthy())
    expect(within(v).getByRole('button', { name: 'Avslå' })).toBeTruthy()
    expect(within(v).getByRole('link', { name: 'Se i kalenderen' })).toBeTruthy()
    fireEvent.click(within(v).getByRole('button', { name: 'Bestem senere' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(db.kall).not.toContain('personal_vaktforesporsel_vist')
    expect(db.server).toEqual([])
    // Tilbake på jobb: nå er den innkommende, og ved neste inngang kommer vinduet av seg selv.
    cleanup()
    stoppForesporslene()
    db.svar = { innkommende: [{ ...inn('a', 'Alma Testesen', '2027-01-26'), varsling: null, svarfrist: kl('2027-01-06T08:00:00') }] }
    render(<Foresporselbeskjed fagmiljo={{ id: 'S', nokkel: 'sandkasse', navn: 'Sandkasse', standard: false } as never} />)
    await screen.findByRole('dialog')
    expect(screen.getByRole('region', { name: 'Vaktforespørsler' })).toBeTruthy()
  })
})

describe('den som spurte', () => {
  it('ser «Venter på varsling» med tidspunktene, kan trekke, og har prøvehjelpen til varslingen', async () => {
    db.svar = { utgaende: [{ ...utgaende, testmottaker: { navn: 'Ingrid Testesen', svarfrist: null } }], testmiljo: true }
    render(<Foresporselsliste fagmiljo="S" />)
    const rad = (await screen.findByRole('button', { name: 'Trekk forespørselen' })).closest<HTMLElement>('.vfliste__utrad')!
    expect([...rad.querySelectorAll('.vfstatus p')].map((p) => p.textContent)).toEqual([
      'Venter på varsling',
      'Hvis Ingrid godtar, får du Vakt 1 onsdag 27. januar i stedet for torsdag 21. januar.',
      'Ingrid varsles mandag 11. januar kl. 08.00, men kan svare før det. Forventet svarfrist er onsdag 13. januar kl. 08.00. Tidspunktene kan endre seg.',
      'Du har fortsatt ansvar for vakten.',
    ])
    expect(within(rad).getByRole('button', { name: 'Trekk forespørselen' })).toBeTruthy()
    expect(within(rad).queryByRole('button', { name: 'Hopp til svarfristen' })).toBeNull()
    fireEvent.click(within(rad).getByRole('button', { name: 'Hopp til varslingen' }))
    await waitFor(() => expect(db.server).toEqual([{ handling: 'hopp', fagmiljo: 'S', foresporsel: 'u', til: 'varsling' }]))
  })
})
