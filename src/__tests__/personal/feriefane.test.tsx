// @vitest-environment jsdom
/**
 * Fanen Ferie og de ferieansvarlige i Medarbeidere (#1041, etappe B #1043,
 * docs/personal.md §6.6), mot testdatabasen (PGlite) i Sandkasse, med bare
 * syntetiske medarbeidere:
 *
 * - ønskene står med navnet, datoene og arbeidsdagene; utvalget skiller
 *   ønsker om fri fra ferie lagt inn uten godkjenning, og filtrene virker;
 * - en vurdering lagres med en gang og står med hvem som vurderte; en
 *   vurdering en annen ferieansvarlig har endret imens, gir en melding og det
 *   som står nå;
 * - linjen nederst teller godkjenningene og avvisningene, dialogen sier hva
 *   som bekreftes (også det filtrene skjuler), og avvisning av ferie
 *   medarbeideren har lagt inn selv krever et eget kryss;
 * - den lokale administratoren utpeker de ferieansvarlige i Medarbeidere;
 * - «Endringer» viser endringene i godkjent ferie med antallet på fanen, og
 *   gjenoppretter eller avklarer dem; «Arkiv» viser vedtakene og de avklarte
 *   endringene, og omgjør et vedtak gjennom «…»-menyen (#1046).
 *
 * Tilgangen, revisjonene og bekreftelsen håndheves av databasen
 * (ferie.db.test.ts); her prøves det fanen viser og sender.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { datospenn } from '@delt/personal/forlop'
import { datoliste } from '@delt/personal/perioder'
import { sporVedUtlasting } from '../hjelp/utlasting'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { nullstillMellomlageret } from '../hjelp/mellomlager'
import { ukefordeler } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag as lesDb, kalender, migrasjon, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
  klokker: new Set<import('../../sanntid/dorklokke').Dorklokkevalg>(),
  /**
   * Et nettbrudd for det neste kallet til funksjonen: `tapt` utfører det og mister svaret, `feil` når aldri
   * databasen. `vent` holder kallet til løftet er innfridd.
   */
  brudd: null as null | { funksjon: string; slag: 'tapt' | 'feil'; vent?: Promise<void> },
}))

const NETTBRUDD = { data: null, error: { message: 'Failed to fetch' } }

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      const b = t.brudd?.funksjon === funksjon ? t.brudd : null
      if (b) t.brudd = null
      await b?.vent
      if (b?.slag === 'feil') return NETTBRUDD
      const svar = await (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
      return b?.slag === 'tapt' ? NETTBRUDD : svar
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
vi.mock('../../auth/rettigheter', async (original) => ({ ...(await original<object>()), harFunksjon: () => true }))

const { Ferieside } = await import('../../personal/ferie/Ferieside')
const { Medarbeidere } = await import('../../personal/medarbeidere/Medarbeidere')
const { Regler } = await import('../../personal/regler/Regler')
const { GJENNOMGANG } = await import('../../personal/regler/Virkning')
const { lesGrunnlag } = await import('../../personal/grunnlag')

let p: Personaldatabase
let S: Fagmiljoreferanse
let iDag: string
let alma: string
let ansvarlig: string
let ansvarligNavn: string
const uke = ukefordeler(() => iDag, 1)
const dager = (fra: string, n: number) => Array.from({ length: n }, (_, i) => addDays(fra, i))

/** Setter dagene til statusen som Alma (vanligB med «Vis som»), eller for en annen som den lokale administratoren. */
async function settDager(datoer: readonly string[], status: string | null, medarbeider = alma) {
  const rader = (await kalender(p, 'arkitektB', datoer[0]!, datoer.at(-1)!)).oppforinger.filter((o) => o.medarbeider === medarbeider)
  const endringer = datoer.map((dato) => ({ medarbeider, dato, revisjon: rader.find((o) => o.dato === dato)?.revisjon ?? null, status }))
  await p.kall(medarbeider === alma ? 'vanligB' : 'arkitektB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify(endringer)])
}

/** Ringer dørklokken for ferien, så fanen henter på nytt. */
const ring = () =>
  act(() => {
    for (const x of t.klokker) x.vedRinging(null, { slag: 'ferie' })
  })

async function visFane(som = 'systemarkitekt') {
  t.bruker = p.id(som)
  const g = lesGrunnlag(await p.kall(som, 'select public.personal_grunnlag($1)', [p.S]))
  const r = render(<Ferieside fagmiljo={S} grunnlag={g} hentPaNytt={async () => true} />)
  await screen.findByText(/ønsker?,|Ingen ferieønsker|Ingen ønsker passer/)
  return r
}

const vurderingen = (fra: string, til: string) => screen.getByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(fra, til, iDag)}` })
const velg = (slider: HTMLElement, n: 0 | 1 | 2) => fireEvent.change(slider, { target: { value: String(n) } })
const radene = () => p.db.query<{ deler: { vurdering?: string }[]; revisjon: number }>('select deler, revisjon from personal.ferievurderinger where medarbeider_id = $1 order by fra', [alma]).then((r) => r.rows)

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
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.somServer((tx) => tx.exec(migrasjon('personal_ferie_utproving')))
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'på', 'Testmiljø i testen')`, [p.S])
  const g = await lesDb(p, 'arkitektB')
  iDag = g.i_dag
  alma = g.medarbeidere.find((m) => m.navn === 'Alma Berg')!.id
  const annen = g.medarbeidere.find((m) => m.syntetisk && m.id !== alma)!
  ansvarlig = annen.id
  ansvarligNavn = annen.navn
  S = { id: p.S, nokkel: 'sandkasse', navn: 'Sandkasse', standard: false, apent: true, ikon: 'sandkasse' } as Fagmiljoreferanse
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, alma])
  await p.kall('systemarkitekt', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
}, 120_000)

afterEach(() => {
  cleanup()
  nullstillMellomlageret()
  // Underfanen huskes i nettleserfanen; hver prøve begynner i «Ferieønsker».
  sessionStorage.clear()
})

afterAll(async () => {
  await p.db.close()
})

describe('de ferieansvarlige i Medarbeidere', () => {
  it('utpekes av den lokale administratoren blant medarbeiderne', async () => {
    t.bruker = p.id('arkitektB')
    const g = lesGrunnlag(await p.kall('arkitektB', 'select public.personal_grunnlag($1)', [p.S]))
    render(<Medarbeidere fagmiljo={S} grunnlag={g} hentPaNytt={async () => true} />)
    const del = (await screen.findByRole('heading', { name: 'Ferieansvarlige' })).closest('section')!
    const boks = await within(del).findByRole('checkbox', { name: ansvarligNavn })
    expect((boks as HTMLInputElement).checked).toBe(false)
    await userEvent.click(boks)
    await waitFor(() => expect((within(del).getByRole('checkbox', { name: ansvarligNavn }) as HTMLInputElement).checked).toBe(true))
    expect(await p.kall('arkitektB', 'select public.personal_ferieansvarlige($1)', [p.S])).toEqual([{ medarbeider: ansvarlig, fra: expect.any(String) }])
  })
})

describe('fanen Ferie', () => {
  it('viser ønskene med datoene og arbeidsdagene, og skiller dem fra ferie uten godkjenning', async () => {
    const man = uke.mandag(14)
    await settDager(dager(man, 3), S_ID.wishOff)
    await settDager([addDays(man, 7)], S_ID.vacation)
    await visFane()
    expect(vurderingen(man, addDays(man, 2))).toBeTruthy()
    expect(screen.getByText('3 arbeidsdager')).toBeTruthy()
    // Standardutvalget er Begge (#1229): også ferien lagt inn uten godkjenning, som står bare i dem.
    expect((screen.getByRole('slider', { name: 'Vis' }) as HTMLInputElement).value).toBe('2')
    expect(screen.getByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(addDays(man, 7), addDays(man, 7), iDag)}` })).toBeTruthy()
    expect(screen.getByText(/Ferie uten ledergodkjenning$/, { selector: '.ferie__meta' })).toBeTruthy()
    fireEvent.change(screen.getByRole('slider', { name: 'Vis' }), { target: { value: '0' } })
    expect(screen.queryByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(addDays(man, 7), addDays(man, 7), iDag)}` })).toBeNull()
    // Filteret på datoene.
    fireEvent.change(screen.getByLabelText('Fra'), { target: { value: addDays(man, 3) } })
    expect(screen.queryByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(man, addDays(man, 2), iDag)}` })).toBeNull()
    expect(screen.getByText('Ingen ønsker passer utvalget og filtrene.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Nullstill filtrene' }))
    expect(vurderingen(man, addDays(man, 2))).toBeTruthy()
  })

  it('bryterne har navnet synlig, og «Vis alle» viser det utvalget og filtrene skjuler (#1111)', async () => {
    await visFane()
    expect([...document.querySelectorAll('.ferie__valgnavn')].map((e) => e.textContent)).toEqual(expect.arrayContaining(['Visning', 'Vis', 'Grupper etter']))
    // Ferien uten ledergodkjenning er skjult av utvalget «Ferieønsker».
    fireEvent.change(screen.getByRole('slider', { name: 'Vis' }), { target: { value: '0' } })
    expect(screen.getByText(/skjult av utvalget eller filtrene/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Vis alle' }))
    expect((screen.getByRole('slider', { name: 'Vis' }) as HTMLInputElement).value).toBe('2')
    expect(screen.queryByText(/skjult av utvalget eller filtrene/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Vis alle' })).toBeNull()
  })

  it('lagrer vurderingen med en gang, med hvem som vurderte, og viser en endring fra en annen', async () => {
    const man = uke.mandag(14)
    await visFane()
    velg(vurderingen(man, addDays(man, 2)), 1)
    await waitFor(async () => expect((await radene())[0]?.deler[0]?.vurdering).toBe('godkjenn'))
    // Vurderingen er foreløpig til den er bekreftet, og det står på linjen (#1111).
    expect(await screen.findByText(new RegExp(`^Foreløpig, ikke bekreftet\\. Vurdert av ${ansvarligNavn}, `))).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Bekreftelse' })).getByText('1 godkjenning')).toBeTruthy()
    // En annen ferieansvarlig (her den samme medarbeideren i en annen økt) avviser imens.
    const [rad] = await radene()
    const o = { fra: man, til: addDays(man, 2) }
    await p.kall('systemarkitekt', 'select public.personal_vurder_ferie($1, $2, $3, $4, $5, $6, $7)', [p.S, alma, 'onske', o.fra, o.til, JSON.stringify([{ ...o, vurdering: 'avvis' }]), rad!.revisjon])
    await ring()
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Bekreftelse' })).getByText('1 avvisning')).toBeTruthy())
    expect(vurderingen(man, addDays(man, 2)).getAttribute('aria-valuetext')).toBe('Avvis')
    // Tilbake til «Ikke vurdert»: raden går bort, og linjen nederst med den.
    velg(vurderingen(man, addDays(man, 2)), 0)
    await waitFor(async () => expect(await radene()).toEqual([]))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Bekreftelse' })).toBeNull())
  })

  it('beholder det siste valget som ikke ble lagret når lagringen feiler', async () => {
    const man = uke.mandag(200)
    await settDager(dager(man, 2), S_ID.wishOff)
    await visFane()
    let slipp!: () => void
    t.brudd = { funksjon: 'personal_vurder_ferie', slag: 'feil', vent: new Promise<void>((ok) => (slipp = ok)) }
    velg(vurderingen(man, addDays(man, 1)), 1)
    velg(vurderingen(man, addDays(man, 1)), 2)
    // Fanen spør før den lukkes mens vurderingen lagres, og mens den ikke ble lagret (#941).
    expect(sporVedUtlasting()).toBe(true)
    slipp()
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(vurderingen(man, addDays(man, 1)).getAttribute('aria-valuetext')).toBe('Avvis')
    expect(sporVedUtlasting()).toBe(true)
    // «Prøv igjen» lagrer det som står.
    await userEvent.click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(async () => expect((await radene()).map((r) => r.deler[0]?.vurdering)).toEqual(['avvis']))
    await waitFor(() => expect(sporVedUtlasting()).toBe(false))
    velg(vurderingen(man, addDays(man, 1)), 0)
    await waitFor(async () => expect(await radene()).toEqual([]))
    await settDager(dager(man, 2), null)
  })

  it('bruker aldri svaret på en tidligere bekreftelse for en ny liste, også når svaret ble borte', async () => {
    const man = uke.mandag(230)
    const neste = uke.mandag(260)
    await settDager(dager(man, 2), S_ID.wishOff)
    await visFane()
    velg(vurderingen(man, addDays(man, 1)), 1)
    const linje = screen.getByRole('region', { name: 'Bekreftelse' })
    await waitFor(() => expect((within(linje).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    let dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    // Bekreftelsen går gjennom, men svaret kommer aldri frem.
    t.brudd = { funksjon: 'personal_bekreft_ferie', slag: 'tapt' }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await within(dialog).findByText(/Det er uvisst om bekreftelsen gikk gjennom/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    // Et nytt ønske vurderes og bekreftes: det behandles, ikke besvares med svaret fra den forrige.
    await settDager(dager(neste, 2), S_ID.wishOff)
    await ring()
    await waitFor(() => vurderingen(neste, addDays(neste, 1)))
    velg(vurderingen(neste, addDays(neste, 1)), 1)
    await waitFor(() => expect((within(screen.getByRole('region', { name: 'Bekreftelse' })).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(within(screen.getByRole('region', { name: 'Bekreftelse' })).getByRole('button', { name: 'Bekreft' }))
    dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await screen.findByText(/^Bekreftet: 1 godkjenning og 0 avvisninger\./)).toBeTruthy()
    const statuser = (await kalender(p, 'arkitektB', man, addDays(neste, 1))).oppforinger.filter((o) => o.medarbeider === alma).map((o) => `${o.dato} ${o.status}`)
    expect(statuser).toEqual([...dager(man, 2), ...dager(neste, 2)].map((d) => `${d} ${S_ID.vacation}`))
  })

  it('bekrefter alle vurderte ønsker, også de filtrene skjuler, og krever et eget kryss for å avvise ferie lagt inn selv', async () => {
    const man = uke.mandag(14)
    await visFane()
    velg(vurderingen(man, addDays(man, 2)), 1)
    fireEvent.change(screen.getByRole('slider', { name: 'Vis' }), { target: { value: '1' } })
    const ferien = screen.getByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(addDays(man, 7), addDays(man, 7), iDag)}` })
    velg(ferien, 2)
    const linje = screen.getByRole('region', { name: 'Bekreftelse' })
    await waitFor(() => expect((within(linje).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    expect(within(linje).getByText('1 godkjenning')).toBeTruthy()
    expect(within(linje).getByText('1 avvisning')).toBeTruthy()
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    const dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    // Ønsket om fri er skjult av utvalget nå, men bekreftes også.
    expect(within(dialog).getByText('1 av dem er skjult av utvalget eller filtrene nå, og bekreftes også.')).toBeTruthy()
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
    const bekreft = within(dialog).getByRole('button', { name: 'Bekreft og varsle' })
    expect((bekreft as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Ja, fjern denne ferien fra kalenderen' }))
    await userEvent.click(bekreft)
    expect(await screen.findByText(/^Bekreftet: 1 godkjenning og 1 avvisning\./)).toBeTruthy()
    const statuser = (await kalender(p, 'arkitektB', man, addDays(man, 7))).oppforinger.filter((o) => o.medarbeider === alma).map((o) => `${o.dato} ${o.status}`)
    expect(statuser).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
    expect(await radene()).toEqual([])
  })

  it('viser og bekrefter bare dagene fra i dag for et ønske som har begynt, og sier at de passerte står (#1153)', async () => {
    const kollega = (await lesDb(p, 'arkitektB')).medarbeidere.find((m) => m.syntetisk && m.id !== alma && m.id !== ansvarlig)!
    const d = dager(addDays(iDag, -3), 8)
    await settDager(d, S_ID.wishOff, kollega.id)
    await p.kall('systemarkitekt', 'select public.personal_vurder_ferie($1, $2, $3, $4, $5, $6, $7)', [p.S, kollega.id, 'onske', d[0], d[7], JSON.stringify([{ fra: d[0], til: d[7], vurdering: 'avvis' }]), null])
    await visFane()
    const linje = await screen.findByRole('region', { name: 'Bekreftelse' })
    expect(within(linje).getByText('1 avvisning')).toBeTruthy()
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    const dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    // Linjen gjelder i dag til ønskets slutt, ikke de tre dagene som er passert.
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${kollega.navn}, ${datospenn(iDag, d[7]!, iDag)}`])
    expect(within(dialog).getByText(/Bekreftelsen gjelder fra i dag: dager som er passert, står som de er\./)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await screen.findByText(/^Bekreftet: 0 godkjenninger og 1 avvisning\./)).toBeTruthy()
    const igjen = (await kalender(p, 'arkitektB', d[0]!, d[7]!)).oppforinger.filter((o) => o.medarbeider === kollega.id).map((o) => o.dato)
    expect(igjen).toEqual(d.slice(0, 3))
    await settDager(igjen, null, kollega.id)
  })
})

describe('Endringer og Arkiv (#1046)', () => {
  const statuserFor = async (fra: string, til: string) =>
    (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === alma).map((o) => `${o.dato} ${o.status}`)
  const apne = async (fane: RegExp) => {
    await userEvent.click(screen.getByRole('tab', { name: fane }))
    return screen.getByRole('tabpanel')
  }

  it('viser en endring i godkjent ferie med antallet på fanen, og gjenoppretter den etter dialogen', async () => {
    // Ferien 14 dager fram ble godkjent over; Alma fjerner den midterste dagen selv.
    const man = uke.mandag(14)
    await settDager([addDays(man, 1)], null)
    await visFane()
    expect(screen.getByRole('tab', { name: /^Endringer.*1 til oppfølging/ })).toBeTruthy()
    const del = await apne(/^Endringer/)
    const liste = await within(del).findByRole('list', { name: 'Endringer i godkjent ferie' })
    expect(within(liste).getByText(`Opprinnelig ferie ${datospenn(man, addDays(man, 2), iDag)}`)).toBeTruthy()
    expect(within(liste).getByText(`${datospenn(addDays(man, 1), addDays(man, 1), iDag)} fjernet`)).toBeTruthy()
    expect(within(liste).getByText(/^Endret av Alma Berg/)).toBeTruthy()
    await userEvent.click(within(liste).getByRole('button', { name: 'Gjenopprett' }))
    const dialog = await screen.findByRole('dialog', { name: 'Gjenopprette ferien?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gjenopprett' }))
    // Alt er gjenopprettet, så saken er avklart.
    expect(await within(del).findByText('Ingen endringer i godkjent ferie venter på oppfølging.')).toBeTruthy()
    expect(await statuserFor(man, addDays(man, 2))).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
  })

  it('avklarer en endring uten kommentar, og arkivet viser den og omgjør vedtaket i «…»-menyen', async () => {
    const man = uke.mandag(14)
    await settDager([addDays(man, 2)], null)
    await visFane()
    let del = await apne(/^Endringer/)
    const liste = await within(del).findByRole('list', { name: 'Endringer i godkjent ferie' })
    await userEvent.click(within(liste).getByRole('button', { name: 'Avklart' }))
    expect(await within(del).findByText('Ingen endringer i godkjent ferie venter på oppfølging.')).toBeTruthy()
    await waitFor(async () =>
      expect((await p.db.query('select 1 from personal.feriesaker where medarbeider_id = $1 and avklart_kl is null', [alma])).rows).toEqual([]),
    )
    del = await apne(/^Arkiv/)
    const arkivet = await within(del).findByRole('list', { name: 'Arkivet' })
    // Begge endringene er avklart: den som ble gjenopprettet over, og denne.
    expect(within(arkivet).getAllByText(new RegExp(`^Endring i godkjent ferie, avklart av ${ansvarligNavn}`))).toHaveLength(2)
    // Godkjent ferie avvises i stedet: dagen Alma fjernet, røres ikke.
    await userEvent.click(within(arkivet).getByRole('button', { name: `Omgjør vedtaket for Alma Berg, ${datospenn(man, addDays(man, 2), iDag)}` }))
    await userEvent.click(within(arkivet).getByRole('button', { name: 'Avvis i stedet' }))
    const dialog = await screen.findByRole('dialog', { name: 'Avvise i stedet?' })
    expect(within(dialog).getByText(`${datospenn(addDays(man, 2), addDays(man, 2), iDag)} er endret i kalenderen siden vedtaket eller passert, og røres ikke.`)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avvis og varsle' }))
    expect(await within(del).findByText(/Vedtaket for Alma Berg er omgjort\./)).toBeTruthy()
    expect(await statuserFor(man, addDays(man, 2))).toEqual([])
    const vedtak = await p.db.query<{ beslutning: string; opphevet: boolean }>(
      `select beslutning, opphevet_kl is not null as opphevet from personal.ferievedtak where medarbeider_id = $1 and $2::date = any(datoer) order by vedtatt_kl`,
      [alma, man],
    )
    expect(vedtak.rows).toEqual([
      { beslutning: 'godkjent', opphevet: true },
      { beslutning: 'avvist', opphevet: false },
    ])
    // Det nye vedtaket kan omgjøres tilbake.
    await waitFor(() => within(screen.getByRole('list', { name: 'Arkivet' })).getByRole('button', { name: `Omgjør vedtaket for Alma Berg, ${datospenn(man, addDays(man, 1), iDag)}` }))
  })

  it('gjenoppretter også en dag der ferien står igjen uten godkjenning, og dialogen sier at bare godkjenningen kommer tilbake (#1154)', async () => {
    // Godkjent ferie mandag–onsdag; Alma fjerner tirsdagen og onsdagen og legger ferien inn igjen selv på tirsdagen.
    const man = uke.mandag(134)
    const [tir, ons] = [addDays(man, 1), addDays(man, 2)]
    await settDager(dager(man, 3), S_ID.wishOff)
    await visFane()
    velg(vurderingen(man, ons), 1)
    await userEvent.click(within(screen.getByRole('region', { name: 'Bekreftelse' })).getByRole('button', { name: 'Bekreft' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await screen.findByText(/^Bekreftet: 1 godkjenning/)).toBeTruthy()
    await settDager([tir, ons], null)
    await settDager([tir], S_ID.vacation)
    const godkjente = async () =>
      (await p.db.query<{ dato: string }>(`select to_char(dato, 'YYYY-MM-DD') as dato from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3 order by dato`, [alma, man, ons])).rows.map((r) => r.dato)
    expect(await godkjente()).toEqual([man])
    await ring()
    const del = await apne(/^Endringer/)
    const liste = await within(del).findByRole('list', { name: 'Endringer i godkjent ferie' })
    const sak = (await within(liste).findByText(`${datospenn(tir, ons, iDag)} fjernet`)).closest('li')!
    await userEvent.click(within(sak).getByRole('button', { name: 'Gjenopprett' }))
    const dialog = await screen.findByRole('dialog', { name: 'Gjenopprette ferien?' })
    expect(within(dialog).getByText(`Alma Berg får ferien ${datospenn(ons, ons, iDag)} tilbake i kalenderen, godkjent av leder som før.`)).toBeTruthy()
    expect(
      within(dialog).getByText(`Alma Berg har alt ferien ${datospenn(tir, tir, iDag)} i kalenderen, uten godkjenning. Den blir godkjent av leder som før, og registreringen endres ikke.`),
    ).toBeTruthy()
    expect(within(dialog).getByText('Medarbeideren får ingen ny beskjed.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gjenopprett' }))
    await waitFor(async () => expect(await godkjente()).toEqual([man, tir, ons]))
    expect(await statuserFor(man, ons)).toEqual(dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
  })

  it('viser de faktiske datoene i arkivet når et vedtak har hull på en arbeidsdag', async () => {
    // Godkjent ferie mandag–fredag; Alma har hjemmekontor tirsdag, og vedtaket avvises i stedet.
    const man = uke.mandag(120)
    const uten = [man, ...dager(addDays(man, 2), 3)]
    await settDager(dager(man, 5), S_ID.wishOff)
    await visFane()
    velg(vurderingen(man, addDays(man, 4)), 1)
    await userEvent.click(within(screen.getByRole('region', { name: 'Bekreftelse' })).getByRole('button', { name: 'Bekreft' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await screen.findByText(/^Bekreftet: 1 godkjenning/)).toBeTruthy()
    await settDager([addDays(man, 1)], S_ID.homeOffice)
    const del = await apne(/^Arkiv/)
    const arkivet = await within(del).findByRole('list', { name: 'Arkivet' })
    await userEvent.click(within(arkivet).getByRole('button', { name: `Omgjør vedtaket for Alma Berg, ${datospenn(man, addDays(man, 4), iDag)}` }))
    await userEvent.click(within(arkivet).getByRole('button', { name: 'Avvis i stedet' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Avvise i stedet?' })).getByRole('button', { name: 'Avvis og varsle' }))
    expect(await within(del).findByText(/Vedtaket for Alma Berg er omgjort\./)).toBeTruthy()
    // Det nye vedtaket gjelder ikke tirsdag: datoene vises med hullet, ikke som mandag–fredag.
    const vist = datoliste(uten, iDag)
    expect(vist).not.toBe(datospenn(man, addDays(man, 4), iDag))
    await waitFor(() => within(screen.getByRole('list', { name: 'Arkivet' })).getByRole('button', { name: `Omgjør vedtaket for Alma Berg, ${vist}` }))
    expect(within(screen.getByRole('list', { name: 'Arkivet' })).getAllByText(vist).length).toBeGreaterThan(0)
  })
})

describe('bemanningen (#1047)', () => {
  it('viser de sårbare periodene i scenarioet, oppdaterer dem med vurderingen og advarer i bekreftelsen', async () => {
    const g = await lesDb(p, 'arkitektB')
    const gruppe = (g.regelsett.at(-1)!.staffingLevels as { groups: { name: string; categories: string[] }[] }).groups[0]!
    const lis = g.medarbeidere.filter((m) => m.stilling !== null && gruppe.categories.includes(m.stilling) && m.aktiv_til === null)
    expect(lis.length).toBeGreaterThanOrEqual(3)
    const dag = uke.mandag(300)
    const [x, , z, ...resten] = lis
    // Alle i gruppen unntatt tre (x, en til og z) har ferie dagen; x ønsker fri.
    for (const m of resten) await settDager([dag], S_ID.vacation, m.id)
    await settDager([dag], S_ID.wishOff, x!.id)
    await visFane()
    const periodene = () => screen.queryByRole('list', { name: 'Sårbare perioder' })
    const perioden = (n: number) =>
      within(periodene()!).getByRole('button', { name: new RegExp(`${datospenn(dag, dag, iDag)}.*${gruppe.name} ${n}`) })
    const omDagen = () => (periodene() ? within(periodene()!).queryByRole('button', { name: new RegExp(datospenn(dag, dag, iDag)) }) : null)
    const scenario = (n: 0 | 1) => fireEvent.change(screen.getByRole('slider', { name: 'Bemanning' }), { target: { value: String(n) } })
    // Foreløpige vurderinger: ønsket er ikke vurdert og regnes som om det ikke fantes, så alle tre er der.
    await screen.findByText('Sårbare perioder')
    expect(omDagen()).toBeNull()
    // Med alle ønsker innvilget er bare de to andre der: sårbar.
    scenario(1)
    expect(perioden(2).getAttribute('data-niva')).toBe('sarbar')
    scenario(0)
    // z får hjemmekontor (ikke til stede): to med de foreløpige vurderingene, én når ønsket godkjennes.
    await settDager([dag], S_ID.homeOffice, z!.id)
    await ring()
    await waitFor(() => expect(perioden(2).getAttribute('data-niva')).toBe('sarbar'))
    velg(screen.getByRole('slider', { name: `Vurdering av ${x!.navn}, ${datospenn(dag, dag, iDag)}` }), 1)
    await waitFor(() => expect(perioden(1).getAttribute('data-niva')).toBe('kritisk'))
    // Et trykk på perioden viser ønskene som berører den.
    await userEvent.click(perioden(1))
    expect((screen.getByLabelText('Fra') as HTMLInputElement).value).toBe(dag)
    const linje = screen.getByRole('region', { name: 'Bekreftelse' })
    await waitFor(() => expect((within(linje).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    const dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    expect(within(dialog).getByText(/Godkjenningene medfører svært sårbar bemanning på 1 arbeidsdag\./)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))

    // Tidslinjen: ønsket med vurderingen, bemanningen øverst, og vurderingen kan endres derfra.
    fireEvent.change(screen.getByRole('slider', { name: 'Visning' }), { target: { value: '1' } })
    const tidslinjen = await screen.findByRole('region', { name: 'Tidslinje over ferieønskene' })
    expect(screen.queryByRole('slider', { name: 'Grupper etter' })).toBeNull()
    const onsket = (hva: string) => within(tidslinjen).getByRole('button', { name: `${x!.navn}, ${datospenn(dag, dag, iDag)}, ferieønske, ${hva}` })
    expect(onsket('foreløpig godkjent')).toBeTruthy()
    expect(within(tidslinjen).getByTitle(new RegExp(`^${gruppe.name}, .*: 1 tilgjengelige \\(svært sårbar\\)$`)).textContent).toBe('1')
    await userEvent.click(onsket('foreløpig godkjent'))
    velg(screen.getByRole('slider', { name: `Vurdering av ${x!.navn}, ${datospenn(dag, dag, iDag)}` }), 2)
    await waitFor(() => expect(onsket('foreløpig avvist').getAttribute('aria-pressed')).toBe('true'))
    expect(within(tidslinjen).getByTitle(new RegExp(`^${gruppe.name}, .*: 2 tilgjengelige \\(sårbar\\)$`))).toBeTruthy()
  })
})

describe('ferieplanleggingen og stillingsgruppene i fanen Regler (#1047)', () => {
  it('lar den lokale administratoren endre tersklene og stillingene, viser endringene i gjennomgangen og lagrer dem', async () => {
    t.bruker = p.id('arkitektB')
    const g = lesGrunnlag(await p.kall('arkitektB', 'select public.personal_grunnlag($1)', [p.S]))
    render(<Regler fagmiljo={S} grunnlag={g} hentPaNytt={async () => true} />)
    // Ferieplanleggingen fra utprøvingen: Ønske om fri blir Ferie, med teksten ved endring.
    const ferie = (await screen.findByRole('heading', { name: 'Ferieplanlegging' })).closest('section')!
    expect((within(ferie).getByRole('checkbox', { name: 'Ferieønsker behandles i fanen Ferie' }) as HTMLInputElement).checked).toBe(true)
    expect((within(ferie).getByRole('combobox', { name: 'Ferieønsket' }) as HTMLSelectElement).value).toBe(S_ID.wishOff)
    expect((within(ferie).getByRole('combobox', { name: 'Et godkjent ønske blir' }) as HTMLSelectElement).value).toBe(S_ID.vacation)
    expect((within(ferie).getByRole('textbox', { name: /Tekst når godkjent ferie endres/ }) as HTMLTextAreaElement).value).toMatch(/GAT/)
    // De tidligere prøvene har godkjent ferie fra i dag, så feriestatusen er låst (databasen avviser et bytte).
    const feriestatus = within(ferie).getByRole('combobox', { name: 'Et godkjent ønske blir' }) as HTMLSelectElement
    await waitFor(() => expect(feriestatus.disabled).toBe(true))
    expect(within(ferie).getByText('Kan ikke byttes så lenge det finnes godkjent ferie fra i dag.')).toBeTruthy()
    expect((within(ferie).getByRole('combobox', { name: 'Ferieønsket' }) as HTMLSelectElement).disabled).toBe(false)
    // Avspasering kan også godkjennes av leder (#1236); ønsket og ferien selv er ikke blant valgene.
    const andre = within(ferie).getByRole('group', { name: 'Leder godkjenner også (valgfri)' })
    const avspasering = within(andre).getByRole('checkbox', { name: 'Avspasering' }) as HTMLInputElement
    expect(avspasering.checked).toBe(false)
    expect(within(andre).queryByRole('checkbox', { name: /^(Ferie|Ønske om fri)$/ })).toBeNull()
    await userEvent.click(avspasering)

    const del = screen.getByRole('heading', { name: 'Sårbar bemanning' }).closest('section')!
    const tabell = within(del).getByRole('table', { name: 'Stillingsgrupper' })
    const [forste] = within(tabell).getAllByRole('row').slice(1)
    const navn = (within(forste!).getByRole('textbox', { name: 'Navnet på stillingsgruppe 1' }) as HTMLInputElement).value
    const sarbar = within(forste!).getByRole('textbox', { name: 'Sårbar under, stillingsgruppe 1' })
    await userEvent.clear(sarbar)
    await userEvent.type(sarbar, '4')
    // En ny gruppe med en stilling ingen annen gruppe har; de andre gruppenes stillinger kan ikke velges.
    await userEvent.click(within(del).getByRole('button', { name: 'Legg til stillingsgruppe' }))
    const ny = within(tabell).getAllByRole('row').at(-1)!
    const nr = within(tabell).getAllByRole('row').length - 1
    const nyttNavn = within(ny).getByRole('textbox', { name: `Navnet på stillingsgruppe ${nr}` })
    await userEvent.clear(nyttNavn)
    await userEvent.type(nyttNavn, 'Andre')
    const stillinger = within(within(ny).getByRole('group', { name: `Stillinger i stillingsgruppe ${nr}` })).getAllByRole('checkbox') as HTMLInputElement[]
    expect(stillinger.some((x) => x.disabled)).toBe(true)
    const ledig = stillinger.find((x) => !x.disabled)!
    const stilling = ledig.closest('label')!.textContent!
    await userEvent.click(ledig)
    await userEvent.click(screen.getByRole('button', { name: 'Gjennomgå endringer' }))
    const dialog = await screen.findByRole('dialog', { name: GJENNOMGANG })
    const linjer = within(within(dialog).getByRole('region', { name: 'Endringene' }))
      .getAllByRole('listitem')
      .map((x) => x.textContent)
    expect(linjer).toEqual([
      'Ferieplanleggingen endres: leder godkjenner også Avspasering som medarbeiderne legger inn selv.',
      `Stillingsgruppen «${navn}» er sårbar under 4, svært sårbar under 2.`, `Stillingsgruppen «Andre» legges til med ${stilling}: sårbar under 3, svært sårbar under 2.`])
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Lagre' }))
    await waitFor(async () => {
      const r = (await lesDb(p, 'arkitektB')).regelsett.at(-1)!
      expect((r.staffingLevels as { groups: { name: string; vulnerableBelow: number }[] }).groups.map((x) => `${x.name} ${x.vulnerableBelow}`)).toEqual(
        expect.arrayContaining([`${navn} 4`, 'Andre 3']),
      )
      expect((r.vacation as { approvalStatuses?: string[] }).approvalStatuses).toEqual([S_ID.timeOff])
    })
  })
})

describe('delvis vurdering (#1048)', () => {
  it('deler ønsket i menyen, vurderer delene hver for seg og bekrefter dem', async () => {
    // Alma ønsker fri en uke; mandag–onsdag godkjennes, torsdag–fredag avvises.
    const man = uke.mandag(330)
    const forste = dager(man, 3)
    const andre = dager(addDays(man, 3), 2)
    await settDager([...forste, ...andre], S_ID.wishOff)
    await visFane()
    await userEvent.click(screen.getByRole('button', { name: `Flere valg for ønsket til Alma Berg, ${datospenn(man, andre.at(-1)!, iDag)}` }))
    await userEvent.click(await screen.findByRole('button', { name: 'Del opp ønsket' }))
    const dialog = await screen.findByRole('dialog', { name: 'Del opp ønsket' })
    fireEvent.change(within(dialog).getByLabelText('Første del slutter'), { target: { value: forste.at(-1)! } })
    expect(within(within(dialog).getByRole('list', { name: 'Delene' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      datospenn(forste[0]!, forste.at(-1)!, iDag),
      datospenn(andre[0]!, andre.at(-1)!, iDag),
    ])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Del opp' }))
    velg(await screen.findByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(forste[0]!, forste.at(-1)!, iDag)}` }), 1)
    velg(screen.getByRole('slider', { name: `Vurdering av Alma Berg, ${datospenn(andre[0]!, andre.at(-1)!, iDag)}` }), 2)
    await waitFor(async () => expect((await radene()).map((r) => r.deler.map((d) => d.vurdering ?? '-').join('/'))).toContain('godkjenn/avvis'))
    const linje = screen.getByRole('region', { name: 'Bekreftelse' })
    await waitFor(() => expect((within(linje).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })).getByRole('button', { name: 'Bekreft og varsle' }))
    // Vurderingene fra prøven over (en annen medarbeider) bekreftes også.
    expect(await screen.findByText(/^Bekreftet: 1 godkjenning og \d avvisninger?\./)).toBeTruthy()
    const statuser = (await kalender(p, 'arkitektB', man, andre.at(-1)!)).oppforinger.filter((o) => o.medarbeider === alma).map((o) => `${o.dato} ${o.status}`)
    expect(statuser).toEqual(forste.map((d) => `${d} ${S_ID.vacation}`))
  })
})

describe('avspasering lagt inn selv (#1236)', () => {
  // Fanen Regler over har tatt med Avspasering blant statusene leder godkjenner.
  it('står uten ledergodkjenning i lista og godkjennes i den samme bekreftelsen som ferieønskene', async () => {
    const man = uke.mandag(160)
    await settDager(dager(man, 2), S_ID.timeOff)
    await settDager([addDays(man, 7)], S_ID.wishOff)
    await visFane()
    expect(screen.getByText(/Avspasering uten ledergodkjenning$/, { selector: '.ferie__meta' })).toBeTruthy()
    expect(screen.getByText('Uten ledergodkjenning')).toBeTruthy()
    velg(vurderingen(man, addDays(man, 1)), 1)
    velg(vurderingen(addDays(man, 7), addDays(man, 7)), 1)
    const linje = screen.getByRole('region', { name: 'Bekreftelse' })
    await waitFor(() => expect((within(linje).getByRole('button', { name: 'Bekreft' }) as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(within(linje).getByRole('button', { name: 'Bekreft' }))
    const dialog = await screen.findByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(
      expect.arrayContaining([`Alma Berg, ${datospenn(man, addDays(man, 1), iDag)} (avspasering lagt inn selv)`]),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bekreft og varsle' }))
    expect(await screen.findByText(/^Bekreftet: 2 godkjenninger og 0 avvisninger\./)).toBeTruthy()
    // Avspaseringen står som før, nå godkjent; ønsket om fri ble ferie.
    const statuser = (await kalender(p, 'arkitektB', man, addDays(man, 7))).oppforinger.filter((o) => o.medarbeider === alma).map((o) => `${o.dato} ${o.status}`)
    expect(statuser).toEqual([...dager(man, 2).map((d) => `${d} ${S_ID.timeOff}`), `${addDays(man, 7)} ${S_ID.vacation}`])
    const godkjent = await p.db.query<{ dato: string }>('select dato::text from personal.feriegodkjenninger where medarbeider_id = $1 and dato between $2 and $3 order by dato', [alma, man, addDays(man, 7)])
    expect(godkjent.rows.map((r) => r.dato)).toEqual([...dager(man, 2), addDays(man, 7)])
  })
})
