// @vitest-environment jsdom
/**
 * Fanen «Aktiviteter» og aktivitetene i kalenderen (#701, B2–B4) mot den
 * ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - **Mine:** forekomstene som angår den innloggede, uke for uke, med
 *   kategorifilter (A-AKT-04).
 * - **Ny aktivitet:** en kollega lager en aktivitet, og den står i lista
 *   (A-AKT-01).
 * - **Administrer:** administratoren ser alle seriene med eier, endrer hele
 *   serien gjennom serievalget, angrer og gjør om i meldingen, og ser
 *   historikken; en slettet forekomst gjenopprettes, også den eneste i en
 *   serie (den står i lista med Gjenopprett); tidsrommet avgrenser;
 *   en kollega ser bare sine egne (A-AKT-02, A-AKT-03, A-AKT-07, §9.3).
 * - **Nektet tilgang:** når databasen nekter (`42501`, medlemskapet er
 *   avsluttet), forsvinner det som ble vist i Mine og Administrer.
 * - **Kalenderen:** titlene står i dagen og i raden i rutenettet, også hver
 *   dag en aktivitet over flere dager pågår, og et trykk åpner aktiviteten;
 *   en tom dag fra i dag har «+» for en ny (A-AKT-05, §4.1).
 *
 * Bare syntetiske kontoer i et syntetisk fagmiljø.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Aktivitetsinndata } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../gruppechat/dorklokke').Dorklokkevalg>(),
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter),
  }),
}))
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../gruppechat/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: t.bruker }) }))
// Funksjonen er på i fagmiljøet (databasen avgjør; her bare at kalenderen viser aktivitetene).
vi.mock('../../auth/rettigheter', async (original) => ({ ...(await original<object>()), harFunksjon: () => true }))

const { Aktiviteterside } = await import('../../personal/aktiviteter/Aktiviteterside')
const { Aktivitetskilde, AktiviteterIManed, AktivitetsradRutenett, useAktivitetsflate } = await import('../../personal/aktiviteter/Kalenderaktiviteter')
const { lesGrunnlag } = await import('../../personal/grunnlag')
const { ALT_SKJULT } = await import('../../personal/aktiviteter/visning')
type Personalgrunnlag = import('../../personal/grunnlag').Personalgrunnlag

let p: Personaldatabase
let Q: Fagmiljoreferanse
let k: Record<'Ada' | 'Kari' | 'Siv' | 'Tor', string>
let iDag: string

const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: addDays(iDag, 1),
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})
/** Beskrivelsen av sommerfesten, med et linjeskift: ren tekst, aldri HTML. */
const BESKRIVELSE = 'Grilling i bakgården.\n<b>Ta med</b> drikke.'
const opprett = (a: Aktivitetsinndata) => p.kall(k.Ada, 'select public.personal_opprett_aktivitet($1, $2)', [Q.id, JSON.stringify(a)])
/** Dørklokken ringer for aktivitetene. */
const ring = () =>
  act(() => {
    for (const x of t.klokker) x.vedRinging(null, { slag: 'aktiviteter' })
  })
const grunnlag = async (som: string) => lesGrunnlag(await p.kall(som, 'select public.personal_grunnlag($1)', [Q.id]))

async function visFane(som: string) {
  t.bruker = som
  const g = await grunnlag(som)
  return render(<Aktiviteterside fagmiljo={Q} grunnlag={g} hentPaNytt={async () => true} />)
}

beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  p = await byggPersonaldatabase()
  t.p = p
  const q = await syntetiskFagmiljo(p, { nokkel: 'akt-fane', navn: 'Fagmiljø Q', administrator: 'Ada', medlemmer: { Ada: 'Ada', Kari: 'Kari', Siv: 'Siv', Tor: 'Tor' } })
  k = q.konto
  Q = { id: q.id, nokkel: 'akt-fane', navn: 'Fagmiljø Q' } as Fagmiljoreferanse
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [q.id]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Test av fanen')`, [q.id])
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [q.id])).rows[0]!.d
  await opprett(aktivitet({ regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5, 6, 7], slutt: { type: 'antall', antall: 3 } } }))
  await opprett(aktivitet({ kategori: 'sosialt', tittel: 'Sommerfest', beskrivelse: BESKRIVELSE, start: addDays(iDag, 2), dager: 2, fra: null, til: null }))
}, 120_000)

afterEach(() => cleanup())
afterAll(async () => {
  await p?.db.close()
})

describe('fanen Aktiviteter (#701, B2/B3)', () => {
  it('Mine viser aktivitetene uke for uke, og kategorifilteret avgrenser', async () => {
    await visFane(k.Kari)
    expect((await screen.findAllByText('Fagmøte')).length).toBe(3)
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    // Kategoriene er segmenter med «Alle» først og standardkategoriene i fast rekkefølge, også uten aktiviteter (§10.2).
    const kategorier = screen.getByRole('radiogroup', { name: 'Vis kategori' })
    expect(within(kategorier).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['Alle', 'Møter', 'Sosialt', 'Påminnelser', 'Informasjon'])
    expect(within(kategorier).getByRole('radio', { name: 'Alle' })).toHaveProperty('checked', true)
    await userEvent.click(within(kategorier).getByRole('radio', { name: 'Sosialt' }))
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    await userEvent.click(within(kategorier).getByRole('radio', { name: 'Informasjon' }))
    expect(screen.getByText(/^Ingen aktiviteter i kategorien Informasjon til og med/)).toBeTruthy()
    await userEvent.click(within(kategorier).getByRole('radio', { name: 'Alle' }))
    expect((await screen.findAllByText('Fagmøte')).length).toBe(3)
  })

  it('Mine og Administrer viser og skjuler gjentakende og enkeltstående aktiviteter hver for seg (#750)', async () => {
    await visFane(k.Ada)
    expect((await screen.findAllByText('Fagmøte')).length).toBe(3)
    const avkrysning = (navn: string) =>
      within(screen.getByRole('group', { name: 'Vis gjentakende og enkeltstående' })).getByRole<HTMLInputElement>('checkbox', { name: navn })
    // Begge er på til de slås av.
    expect(avkrysning('Gjentakende').checked).toBe(true)
    expect(avkrysning('Enkeltstående').checked).toBe(true)
    await userEvent.click(avkrysning('Gjentakende'))
    expect(avkrysning('Gjentakende').checked).toBe(false)
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    // Begge skjult: tomlisten sier hva som er skjult og hvordan man ser dem igjen.
    await userEvent.click(avkrysning('Enkeltstående'))
    expect(screen.queryByText('Sommerfest')).toBeNull()
    expect(screen.getByText(ALT_SKJULT)).toBeTruthy()
    // Bare de gjentakende; sammen med kategorien sier tomlisten begge deler.
    await userEvent.click(avkrysning('Gjentakende'))
    expect(screen.getAllByText('Fagmøte').length).toBe(3)
    expect(screen.queryByText('Sommerfest')).toBeNull()
    const kategorier = screen.getByRole('radiogroup', { name: 'Vis kategori' })
    await userEvent.click(within(kategorier).getByRole('radio', { name: 'Sosialt' }))
    expect(screen.getByText(/^Ingen gjentakende aktiviteter i kategorien Sosialt til og med/)).toBeTruthy()
    await userEvent.click(within(kategorier).getByRole('radio', { name: 'Alle' }))

    // Valget gjelder hele fanen: Administrer viser fortsatt bare seriene som gjentas.
    await userEvent.click(screen.getByRole('tab', { name: 'Administrer' }))
    expect(await screen.findByText('Fagmøte')).toBeTruthy()
    expect(screen.queryByText('Sommerfest')).toBeNull()
    expect(avkrysning('Enkeltstående').checked).toBe(false)
    await userEvent.click(avkrysning('Enkeltstående'))
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    await userEvent.click(avkrysning('Gjentakende'))
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    await userEvent.click(avkrysning('Enkeltstående'))
    expect(screen.getByText(ALT_SKJULT)).toBeTruthy()
  })

  it('beskrivelsen står synlig i Mine og i Administrer, som ren tekst, og et trykk på den åpner ikke aktiviteten (§10.2)', async () => {
    await visFane(k.Kari)
    const tekst = await screen.findByText(/^Grilling i bakgården/)
    expect(tekst.textContent).toBe(BESKRIVELSE)
    expect(tekst.querySelector('b')).toBeNull()
    expect(tekst.closest('li')!.querySelector('.aktivitetsrad__tittel')!.textContent).toBe('Sommerfest')
    // Uten avkorting (jsdom måler ingen høyde) står ingen «Vis mer».
    expect(screen.queryByRole('button', { name: 'Vis mer' })).toBeNull()
    await userEvent.click(tekst)
    expect(screen.queryByRole('dialog')).toBeNull()
    // Uten beskrivelse står ingen tom linje under raden.
    expect(screen.getAllByText('Fagmøte')[0]!.closest('li')!.querySelector('.aktivitetsbeskrivelse')).toBeNull()
    cleanup()

    await visFane(k.Ada)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    const serie = (await screen.findByText('Sommerfest')).closest('li')!
    expect(within(serie).getByText(/^Grilling i bakgården/).textContent).toBe(BESKRIVELSE)
    await userEvent.click(within(serie).getByText(/^Grilling i bakgården/))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('en kollega lager en ny aktivitet, og den står i lista', async () => {
    await visFane(k.Kari)
    await screen.findAllByText('Fagmøte')
    await userEvent.click(screen.getByRole('button', { name: 'Ny aktivitet' }))
    const vindu = await screen.findByRole('dialog', { name: 'Ny aktivitet' })
    await userEvent.type(within(vindu).getByLabelText('Tittel'), 'Lunsjmøte')
    await userEvent.click(within(vindu).getByRole('button', { name: 'Lagre' }))
    expect(await screen.findByText('Lunsjmøte')).toBeTruthy()
  })

  it('Administrer: administratoren endrer hele serien og ser historikken; en kollega ser bare sine egne', async () => {
    await visFane(k.Ada)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    expect(await screen.findByText(/^Alle aktivitetene i fagmiljøet fra/)).toBeTruthy()
    const serie = (await screen.findByText('Fagmøte')).closest('li')!
    expect(within(serie).getByText(/Eier: Ada/)).toBeTruthy()
    await userEvent.click(within(serie).getByRole('button', { name: 'Endre' }))
    const vindu = await screen.findByRole('dialog', { name: 'Endre aktivitet' })
    const tittel = within(vindu).getByLabelText('Tittel')
    await userEvent.clear(tittel)
    await userEvent.type(tittel, 'Fagmøte med lunsj')
    await userEvent.click(within(vindu).getByRole('button', { name: 'Lagre' }))
    const valg = await screen.findByRole('dialog', { name: 'Endre gjentakende oppføring' })
    await userEvent.click(within(valg).getByRole('radio', { name: /Hele serien/ }))
    await userEvent.click(within(valg).getByRole('button', { name: 'OK' }))
    await screen.findByText('Fagmøte med lunsj')
    // Endringen kan angres i meldingen, og så gjøres om.
    await userEvent.click(await screen.findByRole('button', { name: 'Angre' }))
    expect(await screen.findByText('Fagmøte')).toBeTruthy()
    expect(await screen.findByText(/^Angret: Endret «Fagmøte med lunsj»/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Gjør om' }))
    const ny = (await screen.findByText('Fagmøte med lunsj')).closest('li')!
    await userEvent.click(within(ny).getByRole('button', { name: 'Historikk' }))
    const logg = await screen.findByRole('dialog', { name: /Historikk/ })
    await waitFor(() => expect(within(logg).getAllByText('Angret eller gjort om').length).toBe(2))
    await userEvent.click(within(logg).getByRole('button', { name: /Lukk/ }))
    // Tidsrommet avgrenser lista: bare i dag har ikke fagmøtet.
    fireEvent.change(screen.getByLabelText('Til og med'), { target: { value: iDag } })
    await waitFor(() => expect(screen.queryByText('Fagmøte med lunsj')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Fra i dag' }))
    expect(await screen.findByText('Fagmøte med lunsj')).toBeTruthy()
    cleanup()

    await visFane(k.Kari)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    expect(await screen.findByText(/^Aktivitetene du eier fra/)).toBeTruthy()
    expect(await screen.findByText('Lunsjmøte')).toBeTruthy()
    expect(screen.queryByText('Fagmøte med lunsj')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Overfør eierskap' })).toBeNull()
  })

  it('Administrer: en slettet forekomst kan gjenopprettes', async () => {
    const svar = await p.kall<{ serier: { id: string; revisjon: number }[] }>(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [
      Q.id,
      JSON.stringify(aktivitet({ tittel: 'Ukemøte', start: addDays(iDag, 3), regel: { frekvens: 'dag', intervall: 7, slutt: { type: 'antall', antall: 3 } } as never })),
    ])
    const s = svar.serier[0]!
    await p.kall(k.Kari, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q.id, s.id, s.revisjon, 'bare_denne', addDays(iDag, 10)])
    await visFane(k.Kari)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    const serie = (await screen.findByText('Ukemøte')).closest('li')!
    await userEvent.click(within(serie).getByRole('button', { name: /^Gjenopprett Ukemøte/ }))
    await waitFor(() => expect(within(serie).queryByRole('button', { name: /^Gjenopprett/ })).toBeNull())
    expect(await screen.findByText(/er gjenopprettet/)).toBeTruthy()
  })

  it('fjerner det som ble vist i Mine og Administrer når databasen nekter tilgangen etter at medlemskapet er avsluttet', async () => {
    await p.kall(k.Tor, 'select public.personal_opprett_aktivitet($1, $2)', [Q.id, JSON.stringify(aktivitet({ tittel: 'Tors møte', start: addDays(iDag, 8) }))])
    await visFane(k.Siv)
    expect((await screen.findAllByText('Fagmøte med lunsj')).length).toBeGreaterThan(0)
    await avsluttMedlemskap(p.db, k.Siv, Q.id)
    ring()
    await waitFor(() => expect(screen.queryByText('Fagmøte med lunsj')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    cleanup()

    await visFane(k.Tor)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    expect(await screen.findByText('Tors møte')).toBeTruthy()
    await avsluttMedlemskap(p.db, k.Tor, Q.id)
    ring()
    await waitFor(() => expect(screen.queryByText('Tors møte')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Administrer: en serie der den eneste forekomsten er slettet, står med Gjenopprett, og uten Endre til den er gjenopprettet', async () => {
    const svar = await p.kall<{ serier: { id: string; revisjon: number }[] }>(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [
      Q.id,
      JSON.stringify(aktivitet({ tittel: 'Eneste', start: addDays(iDag, 6), regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 1 } } as never })),
    ])
    const s = svar.serier[0]!
    await p.kall(k.Kari, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q.id, s.id, s.revisjon, 'bare_denne', addDays(iDag, 6)])
    await visFane(k.Kari)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    const serie = (await screen.findByText('Eneste')).closest('li')!
    expect(within(serie).queryByRole('button', { name: 'Endre' })).toBeNull()
    await userEvent.click(within(serie).getByRole('button', { name: /^Gjenopprett Eneste/ }))
    await waitFor(() => expect(within((screen.getByText('Eneste')).closest('li')!).getByRole('button', { name: 'Endre' })).toBeTruthy())
  })
})

/** Kalenderen i testen: viser tidsrommet og dagene med de to flatene. */
function Kalenderbit({ dager }: { dager: string[] }) {
  const flate = useAktivitetsflate()
  useEffect(() => flate?.vis(dager[0]!, dager[dager.length - 1]!), [flate, dager])
  return (
    <>
      <table>
        <tbody>
          <AktivitetsradRutenett dager={dager} />
        </tbody>
      </table>
      {dager.map((d) => (
        <div key={d} data-testid={d}>
          <AktiviteterIManed dag={d} />
        </div>
      ))}
    </>
  )
}

describe('aktivitetene i kalenderen (#701, B4)', () => {
  it('står i raden og i dagene, også hver dag en aktivitet over flere dager pågår, og et trykk åpner den', async () => {
    t.bruker = k.Kari
    const g: Personalgrunnlag = await grunnlag(k.Kari)
    const dager = [0, 1, 2, 3, 4].map((n) => addDays(iDag, n))
    render(
      <Aktivitetskilde fagmiljo={Q.id} grunnlag={g}>
        <Kalenderbit dager={dager} />
      </Aktivitetskilde>,
    )
    const rad = await screen.findByRole('row', { name: /Aktiviteter/ })
    await waitFor(() => expect(within(screen.getByTestId(dager[2]!)).getByText('Sommerfest')).toBeTruthy())
    // Dag 3 har tre aktiviteter (med Ukemøtet): ikon og antall per kategori i stedet for titlene (§10.4).
    expect(within(screen.getByTestId(dager[3]!)).getByRole('button', { name: /^3 aktiviteter, .*: 2 Møter, 1 Sosialt\. Vis dagen$/ })).toBeTruthy()
    expect(within(screen.getByTestId(dager[3]!)).queryByText('Sommerfest')).toBeNull()
    expect(within(screen.getByTestId(dager[4]!)).queryByText('Sommerfest')).toBeNull()
    expect(within(rad).getAllByText('Sommerfest').length).toBe(1)
    // Fagmøtet (endret til «med lunsj») de neste dagene, og ingenting i dag uten Karis eget.
    expect(within(screen.getByTestId(dager[1]!)).getByText('Fagmøte med lunsj')).toBeTruthy()
    await userEvent.click(within(screen.getByTestId(dager[1]!)).getByRole('button', { name: /^Fagmøte med lunsj/ }))
    expect(await screen.findByRole('dialog', { name: /Fagmøte med lunsj/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Lukk' }))
    // Hver dag fra i dag har «+» for en ny aktivitet den dagen, også med aktiviteter, i raden og i dagen.
    const tom = within(screen.getByTestId(dager[4]!)).getByRole('button', { name: /^Ny aktivitet/ })
    expect(within(rad).getAllByRole('button', { name: /^Ny aktivitet/ }).length).toBe(dager.length)
    await userEvent.click(tom)
    const vindu = await screen.findByRole('dialog', { name: 'Ny aktivitet' })
    expect((within(vindu).getByLabelText('Dato') as HTMLInputElement).value).toBe(dager[4])
  })
})
