// @vitest-environment jsdom
/**
 * Fanen «Aktiviteter» og aktivitetene i kalenderen (#701, B2–B4) mot den
 * ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - **Mine:** forekomstene som angår den innloggede en uke, fire uker eller
 *   resten av året om gangen, gruppert på dag med tiden foran, med Forrige,
 *   Neste og «I dag», kategorifilter og knappene for gjentakende og
 *   enkeltstående (A-AKT-04, #793).
 * - **Ny aktivitet:** en kollega lager en aktivitet, og den står i lista
 *   (A-AKT-01).
 * - **Administrer:** administratoren ser alle seriene med eier, endrer hele
 *   serien gjennom serievalget, angrer og gjør om i meldingen, og ser
 *   historikken; en slettet forekomst gjenopprettes, også den eneste i en
 *   serie (den står i lista med Gjenopprett); tidsrommet avgrenser;
 *   en kollega ser bare sine egne (A-AKT-02, A-AKT-03, A-AKT-07, §9.3).
 * - **Historikk og gjenoppretting (#957 del 2):** historikken for en aktivitet
 *   med hva hver hendelse endret, gjenoppretting av én forekomst og av hele
 *   aktiviteten gjennom forhåndsvisningen, avvisningen når aktiviteten er
 *   endret imens, de slettede aktivitetene, og historikken fra redigeringen.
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
import { kortDato } from '@delt/personal/forlop'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { nullstillMellomlageret } from '../hjelp/mellomlager'
import { medPekerhendelser, trykkPaaValg } from '../hjelp/pekerhendelser'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
  /** Når sann, feiler lesingen av aktivitetene, som når nettet er borte. */
  nettFeil: false,
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../sanntid/dorklokke').Dorklokkevalg>(),
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      if (t.nettFeil && funksjon === 'personal_aktiviteter') throw new Error('Failed to fetch')
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
  }),
}))
vi.mock('../../sanntid/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../sanntid/dorklokke').Dorklokkevalg) => {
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

/**
 * En aktivitet fra i morgen. Gjentakelsene i testen står også på fridager (`fridager: true`), så forekomstene ikke
 * avhenger av når testen kjører: ellers hopper de over helligdagene, som 25. og 26. desember.
 */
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

/**
 * Fanen som `som`. Mine viser fire uker fra denne uka, så aktivitetene de neste dagene står der uansett hvilken ukedag
 * testen kjører (`uke` viser bare uka som står).
 */
async function visFane(som: string, visning: 'Uke' | '4 uker' = '4 uker') {
  t.bruker = som
  const g = await grunnlag(som)
  const r = render(<Aktiviteterside fagmiljo={Q} grunnlag={g} hentPaNytt={async () => true} />)
  if (visning !== 'Uke') trykkPaaValg(visning)
  return r
}

/** Merkene på trinnbryteren med navnet `navn`, i rekkefølgen de står. */
const merkene = (navn: string) =>
  [...screen.getByRole('slider', { name: navn }).closest('.trinnbryter')!.querySelectorAll('.trinnbryter__valg')].map((v) => v.textContent)
/** Valget som står på trinnbryteren med navnet `navn`. */
const valgt = (navn: string) => screen.getByRole('slider', { name: navn }).getAttribute('aria-valuetext')
/** Knappen som viser eller skjuler gjentakende eller enkeltstående, og om den er trykket inn. */
const slagknapp = (navn: string) => within(screen.getByRole('group', { name: 'Vis gjentakende og enkeltstående' })).getByRole('button', { name: navn })
const vises = (navn: string) => slagknapp(navn).getAttribute('aria-pressed') === 'true'
/**
 * Venter til perioden i Mine er hentet: dagene står, eller «Ingen aktiviteter …». Uansett ukedag: uka kan ha
 * aktiviteter på flere dager, eller ingen (søndag, når de begynner i morgen), så ingen bestemt dag forutsettes.
 */
const periodenHentet = () =>
  waitFor(() => expect(screen.queryAllByRole('heading', { level: 4 }).length + screen.queryAllByText(/^Ingen aktiviteter/).length).toBeGreaterThan(0))

beforeAll(async () => {
  medPekerhendelser()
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
  await opprett(aktivitet({ regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5, 6, 7], fridager: true, slutt: { type: 'antall', antall: 3 } } }))
  await opprett(aktivitet({ kategori: 'sosialt', tittel: 'Sommerfest', beskrivelse: BESKRIVELSE, start: addDays(iDag, 2), dager: 2, fra: null, til: null }))
}, 120_000)

afterEach(async () => {
  t.nettFeil = false
  cleanup()
  await nullstillMellomlageret()
})
afterAll(async () => {
  await p?.db.close()
})

describe('fanen Aktiviteter (#701, B2/B3)', () => {
  it('Mine viser aktivitetene gruppert på dag med tiden foran, og kategorifilteret avgrenser', async () => {
    await visFane(k.Kari)
    await waitFor(() => expect(screen.getAllByText('Fagmøte')).toHaveLength(3))
    // Sommerfesten varer i to dager og står begge dagene, som i kalenderen.
    expect(screen.getAllByText('Sommerfest')).toHaveLength(2)
    // Dagen står over aktivitetene, og tiden til venstre for kortet: start og slutt under hverandre, eller hele dagen.
    const imorgen = screen.getByRole('heading', { name: /^I morgen, / })
    const dagen = imorgen.closest('section')!
    expect(within(dagen).getByText('Fagmøte').closest('.aktivitetstid')!.querySelector('.aktivitetstid__klokke')!.textContent).toBe('09:0010:00')
    expect(screen.getAllByText('Sommerfest')[0]!.closest('.aktivitetstid')!.querySelector('.aktivitetstid__klokke')!.textContent).toBe('Hele dagen')
    // Skjermleseren får tiden i knappen som åpner aktiviteten.
    expect(within(dagen).getByRole('button', { name: /Fagmøte/ }).textContent).toContain('09:00–10:00')
    // Kategoriene står på trinnbryteren med «Alle» først og standardkategoriene i fast rekkefølge, også uten aktiviteter (§10.2).
    expect(merkene('Vis kategori')).toEqual(['Alle', 'Møter', 'Sosialt', 'Påminnelser', 'Informasjon'])
    expect(valgt('Vis kategori')).toBe('Alle')
    trykkPaaValg('Sosialt')
    expect(valgt('Vis kategori')).toBe('Sosialt')
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getAllByText('Sommerfest')).toHaveLength(2)
    trykkPaaValg('Informasjon')
    expect(screen.getByText(/^Ingen aktiviteter i kategorien Informasjon i uke \d+–\d+\.$/)).toBeTruthy()
    trykkPaaValg('Alle')
    expect(screen.getAllByText('Fagmøte')).toHaveLength(3)
  })

  it('Mine viser én uke, fire uker eller resten av året, og blar med Forrige, Neste og «I dag» (#793)', async () => {
    await visFane(k.Kari, 'Uke')
    expect(merkene('Vis')).toEqual(['Uke', '4 uker', 'År'])
    expect(valgt('Vis')).toBe('Uke')
    const tittel = () => screen.getByRole('heading', { level: 2 }).firstChild!.textContent
    const uke = tittel()
    expect(uke).toMatch(/^Uke \d+$/)
    // I ukesvisningen er uka tittelen; ingen egen ukeoverskrift i lista.
    await periodenHentet()
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Neste' }))
    expect(tittel()).not.toBe(uke)
    await userEvent.click(screen.getByRole('button', { name: 'Forrige' }))
    await userEvent.click(screen.getByRole('button', { name: 'Forrige' }))
    await userEvent.click(screen.getByRole('button', { name: /I dag/ }))
    expect(tittel()).toBe(uke)
    // Fire uker: ukene står for seg.
    trykkPaaValg('4 uker')
    expect(tittel()).toMatch(/^Uke \d+–\d+$/)
    expect((await screen.findAllByRole('heading', { level: 3, name: /^Uke \d+/ })).length).toBeGreaterThan(0)
    // Året: inneværende år fra i dag; neste år er hele året, og «I dag» går tilbake.
    trykkPaaValg('År')
    expect(tittel()).toBe(`Resten av ${iDag.slice(0, 4)}`)
    await userEvent.click(screen.getByRole('button', { name: 'Neste' }))
    expect(tittel()).toBe(String(Number(iDag.slice(0, 4)) + 1))
    // Alt + piltast blar og T går til i dag, som i kalenderen.
    fireEvent.keyDown(window, { key: 't' })
    expect(tittel()).toBe(`Resten av ${iDag.slice(0, 4)}`)
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true })
    expect(tittel()).toBe(String(Number(iDag.slice(0, 4)) - 1))
    fireEvent.keyDown(window, { key: 'u' })
    expect(valgt('Vis')).toBe('Uke')
    // «Vis tidligere» og «Vis et år til» er borte.
    expect(screen.queryByRole('button', { name: 'Vis tidligere' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Vis et år til' })).toBeNull()
  })

  it('Mine viser feilen med «Prøv igjen» når neste periode ikke kan hentes, ikke den forrige perioden under den nye tittelen (#793)', async () => {
    await visFane(k.Kari, 'Uke')
    const tittel = () => screen.getByRole('heading', { level: 2 }).firstChild!.textContent
    await periodenHentet()
    t.nettFeil = true
    await userEvent.click(screen.getByRole('button', { name: 'Neste' }))
    const neste = tittel()
    const provIgjen = await screen.findByRole('button', { name: 'Prøv igjen' })
    // Uka som sto, er borte, og det står ingen «Ingen aktiviteter i …» for en uke som ikke er hentet.
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0)
    expect(screen.queryByText(/^Ingen aktiviteter/)).toBeNull()
    expect(document.querySelector('[aria-busy]')).toBeNull()
    // Med nettet tilbake henter «Prøv igjen» uka som er bedt om.
    t.nettFeil = false
    await userEvent.click(provIgjen)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Prøv igjen' })).toBeNull())
    expect(tittel()).toBe(neste)
    await periodenHentet()
  })

  it('Mine og Administrer viser og skjuler gjentakende og enkeltstående aktiviteter hver for seg (#750, #793)', async () => {
    await visFane(k.Ada)
    await waitFor(() => expect(screen.getAllByText('Fagmøte')).toHaveLength(3))
    // To knapper som slås av og på hver for seg, med øyet; begge er på til de slås av.
    expect(vises('Gjentakende')).toBe(true)
    expect(vises('Enkeltstående')).toBe(true)
    await userEvent.click(slagknapp('Gjentakende'))
    expect(vises('Gjentakende')).toBe(false)
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getAllByText('Sommerfest').length).toBeGreaterThan(0)
    // Begge skjult: tomlisten sier hva som er skjult og hvordan man ser dem igjen.
    await userEvent.click(slagknapp('Enkeltstående'))
    expect(screen.queryByText('Sommerfest')).toBeNull()
    expect(screen.getByText(ALT_SKJULT)).toBeTruthy()
    // Bare de gjentakende; sammen med kategorien sier tomlisten begge deler.
    await userEvent.click(slagknapp('Gjentakende'))
    expect(screen.getAllByText('Fagmøte').length).toBe(3)
    expect(screen.queryByText('Sommerfest')).toBeNull()
    trykkPaaValg('Sosialt')
    expect(screen.getByText(/^Ingen gjentakende aktiviteter i kategorien Sosialt i uke /)).toBeTruthy()
    trykkPaaValg('Alle')

    // Valget gjelder hele fanen: Administrer viser fortsatt bare seriene som gjentas.
    await userEvent.click(screen.getByRole('tab', { name: 'Administrer' }))
    expect(await screen.findByText('Fagmøte')).toBeTruthy()
    expect(screen.queryByText('Sommerfest')).toBeNull()
    expect(vises('Enkeltstående')).toBe(false)
    await userEvent.click(slagknapp('Enkeltstående'))
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    await userEvent.click(slagknapp('Gjentakende'))
    expect(screen.queryByText('Fagmøte')).toBeNull()
    expect(screen.getByText('Sommerfest')).toBeTruthy()
    await userEvent.click(slagknapp('Enkeltstående'))
    expect(screen.getByText(ALT_SKJULT)).toBeTruthy()
  })

  it('beskrivelsen står synlig i Mine og i Administrer, som ren tekst, og et trykk på den åpner ikke aktiviteten (§10.2)', async () => {
    await visFane(k.Kari)
    const tekst = (await screen.findAllByText(/^Grilling i bakgården/))[0]!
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
    const valg = await screen.findByRole('dialog', { name: 'Endre gjentakelse' })
    await userEvent.click(within(valg).getByRole('radio', { name: /Hele gjentakelsen/ }))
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
    // Endringen, angringen og «Gjør om» er gjort rett etter hverandre av den samme: én hendelse, med leddene under (#957 §2).
    const rad = (await within(logg).findByText('Slik den står nå')).closest('li')!
    expect(within(rad).getByText('Fagmøte med lunsj')).toBeTruthy()
    expect(within(rad).getByText(/^Vis de \d endringene$/)).toBeTruthy()
    expect(within(rad).getByText('Angret')).toBeTruthy()
    expect(within(rad).getByText('Gjort om')).toBeTruthy()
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
      JSON.stringify(aktivitet({ tittel: 'Ukemøte', start: addDays(iDag, 3), regel: { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'antall', antall: 3 } } as never })),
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
      JSON.stringify(aktivitet({ tittel: 'Eneste', start: addDays(iDag, 6), regel: { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'antall', antall: 1 } } as never })),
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

describe('historikken og gjenopprettingen for en aktivitet (#957 del 2, §15)', () => {
  type Svar = { serier: { id: string; rot: string; revisjon: number }[]; logg: number }
  const UKENTLIG = { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'antall', antall: 4 } } as never
  const start = () => addDays(iDag, 4)
  const klubb = (a: Partial<Aktivitetsinndata> = {}) => aktivitet({ tittel: 'Journalklubb', start: start(), regel: UKENTLIG, ...a })
  const revisjon = async (rot: string) => (await p.db.query<{ revisjon: number }>('select revisjon from personal.aktivitetsrotter where rot = $1', [rot])).rows[0]!.revisjon
  const endre = async (som: string, s: { id: string; rot: string }, a: Aktivitetsinndata) =>
    p.kall<Svar>(som, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q.id, s.id, await revisjon(s.rot), 'hele', null, JSON.stringify(a)])
  const slett = async (som: string, s: { id: string; rot: string }, omfang: 'bare_denne' | 'hele', dato: string | null) =>
    p.kall<Svar>(som, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q.id, s.id, await revisjon(s.rot), omfang, dato])
  const unntak = async (serie: string) => (await p.db.query<{ t: string }>(`select dato::text || ' ' || art as t from personal.aktivitetsunntak where serie_id = $1 order by dato`, [serie])).rows.map((x) => x.t)
  const titler = async (rot: string) => (await p.db.query<{ tittel: string }>('select tittel from personal.aktivitetsserier where rot = $1 order by start', [rot])).rows.map((x) => x.tittel)
  let s: { id: string; rot: string }
  const uke2 = () => addDays(start(), 7)
  /** Åpner Administrer som `som` og gir kortet for aktiviteten med tittelen. */
  const administrer = async (som: string, tittel: string) => {
    await visFane(som)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    return (await screen.findByText(tittel)).closest('li')!
  }
  const historikk = async (kort: HTMLElement) => {
    await userEvent.click(within(kort).getByRole('button', { name: 'Historikk' }))
    const vindu = await screen.findByRole('dialog', { name: /Historikk/ })
    await within(vindu).findByText('Slik den står nå')
    return { vindu, rader: [...vindu.querySelectorAll<HTMLElement>('.kalenderhistorikk__liste > li')] }
  }

  it('viser hendelsene nyest først, med hva hver endret, hvem og når, og «Gjenopprett» bare der noe skiller', async () => {
    // Eieren lager serien, den lokale administratoren endrer tittelen, og eieren sletter én forekomst.
    s = (await p.kall<Svar>(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [Q.id, JSON.stringify(klubb())])).serier[0]!
    await endre(k.Ada, s, klubb({ tittel: 'Journalklubb i auditoriet' }))
    await slett(k.Kari, s, 'bare_denne', uke2())
    const { rader } = await historikk(await administrer(k.Kari, 'Journalklubb i auditoriet'))
    expect(rader).toHaveLength(3)
    const [naa, endret, opprettet] = rader as [HTMLElement, HTMLElement, HTMLElement]
    expect(within(naa).getByText('Journalklubb i auditoriet')).toBeTruthy()
    expect(within(naa).getByText(/^Endret av deg$/)).toBeTruthy()
    expect(within(naa).getByText(`Forekomsten ${kortDato(uke2(), iDag)} er slettet.`)).toBeTruthy()
    expect(within(naa).getByText(/1 forekomst slettet/)).toBeTruthy()
    expect(within(naa).queryByRole('button', { name: /^Gjenopprett/ })).toBeNull()
    expect(within(endret).getByText(/^Endret av Ada/)).toBeTruthy()
    expect(within(endret).getByText('Tittel: «Journalklubb» → «Journalklubb i auditoriet».')).toBeTruthy()
    expect(within(opprettet).getByText('Journalklubb')).toBeTruthy()
    expect(within(opprettet).getByText(/^Opprettet av deg$/)).toBeTruthy()
    // Før aktiviteten ble opprettet, fantes den ikke: ingen rad, og ingenting å gjenopprette.
    expect(within(endret).getByRole('button', { name: /^Gjenopprett Journalklubb i auditoriet/ })).toBeTruthy()
    expect(within(opprettet).getByRole('button', { name: /^Gjenopprett Journalklubb slik/ })).toBeTruthy()
  })

  it('gjenoppretter én forekomst uten å spørre om omfanget når bare den skiller, og Angre gir slettingen tilbake', async () => {
    const { rader } = await historikk(await administrer(k.Kari, 'Journalklubb i auditoriet'))
    await userEvent.click(within(rader[1]!).getByRole('button', { name: /^Gjenopprett/ }))
    const vindu = await screen.findByRole('dialog', { name: 'Gjenopprett forekomsten?' })
    expect(within(vindu).queryByRole('radio')).toBeNull()
    expect(within(vindu).getByText(`Forekomsten ${kortDato(uke2(), iDag)}: slettet → følger serien.`)).toBeTruthy()
    await userEvent.click(within(vindu).getByRole('button', { name: 'Gjenopprett' }))
    expect(await screen.findByText(`Journalklubb i auditoriet ${kortDato(uke2(), iDag)} er gjenopprettet.`)).toBeTruthy()
    // Historikken lukkes med forhåndsvisningen, og forekomsten følger serien igjen.
    expect(screen.queryByRole('dialog', { name: /Historikk/ })).toBeNull()
    expect(await unntak(s.id)).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Angre' }))
    await waitFor(async () => expect(await unntak(s.id)).toEqual([`${uke2()} slettet`]))
  })

  it('gjenoppretter hele aktiviteten slik den var, med valget mellom hele og forekomsten, og sier fra når den er endret imens', async () => {
    const kort = await administrer(k.Kari, 'Journalklubb i auditoriet')
    const { vindu: logg, rader } = await historikk(kort)
    // Gjenopprettingen av forekomsten står for seg i historikken, og angringen etter den.
    expect(within(logg).getByText(/^Gjenopprettet av deg$/)).toBeTruthy()
    expect(within(logg).getByText(/^Angret av deg$/)).toBeTruthy()
    await userEvent.click(within(rader[rader.length - 1]!).getByRole('button', { name: /^Gjenopprett Journalklubb slik/ }))
    const vindu = await screen.findByRole('dialog', { name: 'Gjenopprett aktiviteten?' })
    expect(within(vindu).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual([
      'Hele aktiviteten, slik den var',
      `Bare forekomsten ${kortDato(uke2(), iDag)} (følger serien igjen)`,
    ])
    expect((within(vindu).getByRole('radio', { name: 'Hele aktiviteten, slik den var' }) as HTMLInputElement).checked).toBe(true)
    expect(within(vindu).getByText('Tittel: «Journalklubb i auditoriet» → «Journalklubb».')).toBeTruthy()
    expect(within(vindu).getByText(`Forekomsten ${kortDato(uke2(), iDag)} følger serien igjen.`)).toBeTruthy()
    // Den lokale administratoren endrer aktiviteten mens forhåndsvisningen står: ingenting lagres, og den regnes på nytt.
    await endre(k.Ada, s, klubb({ tittel: 'Journalklubb i auditoriet', beskrivelse: 'Ta med artikkelen.' }))
    await userEvent.click(within(vindu).getByRole('button', { name: 'Gjenopprett' }))
    expect(await screen.findByText(/^Aktiviteten er endret mens du så på dette/)).toBeTruthy()
    expect(await titler(s.rot)).toEqual(['Journalklubb i auditoriet'])
    const ny = await screen.findByRole('dialog', { name: 'Gjenopprett aktiviteten?' })
    expect(await within(ny).findByText('Beskrivelse er endret.')).toBeTruthy()
    // Revisjonen hentes på nytt med lista: nå lagres gjenopprettingen.
    await waitFor(async () => {
      await userEvent.click(within(ny).getByRole('button', { name: 'Gjenopprett' }))
      expect(await titler(s.rot)).toEqual(['Journalklubb'])
    })
    expect(await screen.findByText('Journalklubb er gjenopprettet.')).toBeTruthy()
    expect(await unntak(s.id)).toEqual([])
  })

  it('viser de slettede aktivitetene først når de åpnes, og gjenoppretter en slettet aktivitet med den samme eieren', async () => {
    await slett(k.Kari, s, 'hele', null)
    expect(await titler(s.rot)).toEqual([])
    await visFane(k.Kari)
    await userEvent.click(await screen.findByRole('tab', { name: 'Administrer' }))
    const apne = await screen.findByRole('button', { name: 'Vis slettede aktiviteter' })
    expect(screen.queryByText('Journalklubb')).toBeNull()
    await userEvent.click(apne)
    const slettede = screen.getByRole('region', { name: 'Slettede aktiviteter' })
    const kort = (await within(slettede).findByText('Journalklubb')).closest('li')!
    expect(within(kort).getByText(/Slettet av deg/)).toBeTruthy()
    // Historikken for den slettede aktiviteten kan åpnes herfra.
    await userEvent.click(within(kort).getByRole('button', { name: 'Historikk for Journalklubb' }))
    const logg = await screen.findByRole('dialog', { name: /Historikk/ })
    expect((await within(logg).findByText('Slik den står nå')).closest('li')!.textContent).toContain('Slettet')
    await userEvent.click(within(logg).getByRole('button', { name: /Lukk/ }))
    await userEvent.click(within(kort).getByRole('button', { name: 'Gjenopprett Journalklubb' }))
    const vindu = await screen.findByRole('dialog', { name: 'Gjenopprett den slettede aktiviteten?' })
    expect(within(vindu).getByText('Aktiviteten vises igjen for dem den gjaldt, med den samme eieren.')).toBeTruthy()
    await userEvent.click(within(vindu).getByRole('button', { name: 'Gjenopprett' }))
    expect(await within(slettede).findByText('Ingen slettede aktiviteter.')).toBeTruthy()
    expect(await titler(s.rot)).toEqual(['Journalklubb'])
    expect((await p.db.query<{ eier: string }>('select eier::text from personal.aktivitetsserier where rot = $1', [s.rot])).rows[0]!.eier).toBe(k.Kari)
    // Aktiviteten står igjen i lista over dem eieren administrerer.
    await waitFor(() => expect(screen.getAllByText('Journalklubb').length).toBeGreaterThan(0))
  })

  it('åpner historikken fra redigeringen av aktiviteten', async () => {
    const kort = await administrer(k.Kari, 'Journalklubb')
    await userEvent.click(within(kort).getByRole('button', { name: 'Endre' }))
    const redigering = await screen.findByRole('dialog', { name: 'Endre aktivitet' })
    await userEvent.click(within(redigering).getByRole('button', { name: 'Vis historikk' }))
    const logg = await screen.findByRole('dialog', { name: /Historikk/ })
    expect(await within(logg).findByText('Slik den står nå')).toBeTruthy()
    expect(within(logg).getAllByText(/^Gjenopprettet av deg$/).length).toBeGreaterThan(0)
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
    // Hver dag har «+» for en ny aktivitet den dagen i raden, også med aktiviteter; i måneden står den på datolinjen (§13).
    const nye = within(rad).getAllByRole('button', { name: /^Ny aktivitet/ })
    expect(nye.length).toBe(dager.length)
    expect(within(screen.getByTestId(dager[4]!)).queryByRole('button', { name: /^Ny aktivitet/ })).toBeNull()
    await userEvent.click(nye[4]!)
    const vindu = await screen.findByRole('dialog', { name: 'Ny aktivitet' })
    expect((within(vindu).getByLabelText('Dato') as HTMLInputElement).value).toBe(dager[4])
  })
})
