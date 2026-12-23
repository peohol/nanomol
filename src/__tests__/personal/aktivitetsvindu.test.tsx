// @vitest-environment jsdom
/**
 * Vinduet for en aktivitet (#701, `Aktivitetsvindu`) mot den ekte databasen
 * (PGlite med alle migrasjonene), som den innloggede: valget holder bare
 * identiteten, og forekomsten slås opp på nytt hver gang vinduet settes opp
 * (som etter en oppdatering av appen):
 *
 * - en forekomst den innloggede bare ser, vises; den den innloggede eier,
 *   redigeres, også når hen ikke er i målgruppen;
 * - etter en endring av målgruppen som tar den innloggede ut, lukkes vinduet,
 *   også det som står åpent når dørklokken ringer, og det åpne vinduet følger
 *   en ny tittel og et nytt eierskap;
 * - en forekomst flyttet mer enn 400 dager fram, eller til før seriens første
 *   dato (eieren utenfor målgruppen), åpnes for datoen den har;
 * - etter en overføring ser den tidligere eieren den faktiske forekomstens
 *   detaljer når hen er i målgruppen, og ellers ingenting, aldri redigeringen
 *   av en brukt identitet;
 * - etter at medlemskapet er avsluttet, vises ingenting av aktiviteten, bare
 *   meldingen fra databasen;
 * - et valg fra et annet fagmiljø finner ingenting der og lukkes.
 *
 * Bare syntetiske kontoer i syntetiske fagmiljøer.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Aktivitetsinndata, Aktivitetsserie, Malgruppe } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../sanntid/dorklokke').Dorklokkevalg>(),
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter),
  }),
}))
vi.mock('../../sanntid/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../sanntid/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: t.bruker }) }))

const { Aktivitetsvindu } = await import('../../personal/aktiviteter/Aktivitetsvindu')
const { forekomstvalg } = await import('../../personal/aktiviteter/aktivitetsvalg')
const { lesGrunnlag } = await import('../../personal/grunnlag')
type Aktivitetsvalg = import('../../personal/aktiviteter/aktivitetsvalg').Aktivitetsvalg

let p: Personaldatabase
let Q: string
let R: string
let k: Record<'Ada' | 'Kari' | 'Ola', string>
let ola: string
let iDag: string

/** En aktivitet fra om to dager. Gjentakelsene står også på fridager (`fridager: true`), så testene er de samme hele året, også i julen (#1252). */
const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: addDays(iDag, 2),
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})
const opprett = (som: string, a: Aktivitetsinndata) =>
  p.kall<{ serier: Aktivitetsserie[] }>(som, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(a)]).then((s) => s.serier[0]!)
const endre = (som: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p
    .kall<{ serier: Aktivitetsserie[] }>(som, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
    .then((x) => x.serier)
/** Ukedagen (1 er mandag). */
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
/** Dørklokken ringer for aktivitetene. */
const ring = () =>
  act(() => {
    for (const k of t.klokker) k.vedRinging(null, { slag: 'aktiviteter' })
  })

/** Setter opp vinduet som `som`, som etter en oppdatering av appen med det bevarte valget. */
async function vis(som: string, valg: Aktivitetsvalg, fagmiljo = Q) {
  t.bruker = som
  const g = lesGrunnlag(await p.kall(som, 'select public.personal_grunnlag($1)', [Q]))
  const lukk = vi.fn()
  render(<Aktivitetsvindu fagmiljo={fagmiljo} grunnlag={g} valg={valg} onEndret={() => {}} onLukk={lukk} />)
  return lukk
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
  const q = await syntetiskFagmiljo(p, { nokkel: 'akt-vindu', navn: 'Fagmiljø Q', administrator: 'Ada', medlemmer: { Ada: 'Ada', Kari: 'Kari', Ola: 'Ola' } })
  const r = await syntetiskFagmiljo(p, { nokkel: 'akt-vindu-r', navn: 'Fagmiljø R', administrator: 'Rune', medlemmer: { Rune: 'Rune' } })
  Q = q.id
  R = r.id
  k = q.konto
  for (const f of [Q, R]) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [f]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Test av vinduet')`, [f])
  }
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [Q])).rows[0]!.d
  ola = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, k.Ola])).rows[0]!.id
}, 120_000)

afterEach(() => cleanup())
afterAll(async () => {
  await p?.db.close()
})

describe('vinduet for en aktivitet (#701)', () => {
  it('holder bare identiteten og datoen', () => {
    expect(forekomstvalg({ id: 'r:2026-12-09', dato: '2026-12-10' })).toEqual({ slag: 'forekomst', id: 'r:2026-12-09', dato: '2026-12-10' })
  })

  it('viser en forekomst den innloggede ser, og lukkes når målgruppen ikke lenger tar hen med', async () => {
    const s = await opprett(k.Ada, aktivitet({ tittel: 'For alle' }))
    const valg = forekomstvalg({ id: `${s.rot}:${s.start}`, dato: s.start })
    let lukk = await vis(k.Kari, valg)
    expect(await screen.findByRole('dialog', { name: /For alle/ })).toBeTruthy()
    expect(lukk).not.toHaveBeenCalled()
    cleanup()
    await p.kall(k.Ada, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [
      Q,
      s.id,
      s.revisjon,
      'hele',
      null,
      JSON.stringify(aktivitet({ tittel: 'For alle', malgruppe: { type: 'personer', personer: [ola] } })),
    ])
    lukk = await vis(k.Kari, valg)
    await waitFor(() => expect(lukk).toHaveBeenCalled())
    expect(screen.queryByRole('dialog', { name: /For alle/ })).toBeNull()
  })

  it('redigerer en aktivitet eieren ikke er i målgruppen for, og er borte i et annet fagmiljø', async () => {
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Karis for Ola', malgruppe: { type: 'personer', personer: [ola] } }))
    const valg = forekomstvalg({ id: `${s.rot}:${s.start}`, dato: s.start })
    const lukk = await vis(k.Kari, valg)
    expect(await screen.findByRole('dialog', { name: 'Endre aktivitet' })).toBeTruthy()
    expect(lukk).not.toHaveBeenCalled()
    cleanup()
    const annet = await vis(k.Kari, valg, R)
    await waitFor(() => expect(annet).toHaveBeenCalled())
  })

  it('følger endringer mens vinduet står åpent: en ny tittel, og lukkes når målgruppen ikke lenger tar den innloggede med', async () => {
    let s = await opprett(k.Ada, aktivitet({ tittel: 'Åpent' }))
    const lukk = await vis(k.Kari, forekomstvalg({ id: `${s.rot}:${s.start}`, dato: s.start }))
    expect(await screen.findByRole('dialog', { name: /Åpent/ })).toBeTruthy()
    s = (await endre(k.Ada, s, 'hele', null, aktivitet({ tittel: 'Åpent endret' })))[0]!
    ring()
    expect(await screen.findByRole('dialog', { name: /Åpent endret/ })).toBeTruthy()
    await endre(k.Ada, s, 'hele', null, aktivitet({ tittel: 'Åpent endret', malgruppe: { type: 'personer', personer: [ola] } }))
    ring()
    await waitFor(() => expect(lukk).toHaveBeenCalled())
  })

  it('går fra redigeringen til detaljene i det samme vinduet når eierskapet overføres', async () => {
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Karis serie', regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5, 6, 7], fridager: true, slutt: { type: 'antall', antall: 2 } } as never }))
    const lukk = await vis(k.Kari, forekomstvalg({ id: `${s.rot}:${s.start}`, dato: s.start }))
    expect(await screen.findByRole('dialog', { name: 'Endre aktivitet' })).toBeTruthy()
    await p.kall(k.Ada, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, iDag, k.Ola])
    ring()
    expect(await screen.findByRole('dialog', { name: /Karis serie/ })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Endre aktivitet' })).toBeNull()
    expect(lukk).not.toHaveBeenCalled()
  })

  it('åpner en forekomst flyttet mer enn 400 dager fram, for datoen den har', async () => {
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Langt', regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5, 6, 7], fridager: true, slutt: { type: 'antall', antall: 2 } } as never }))
    const langt = addDays(iDag, 450)
    await endre(k.Kari, s, 'bare_denne', s.start, aktivitet({ tittel: 'Langt fram', start: langt }))
    const lukk = await vis(k.Kari, forekomstvalg({ id: `${s.rot}:${s.start}`, dato: langt }))
    expect(await screen.findByRole('dialog', { name: 'Endre aktivitet' })).toBeTruthy()
    expect(screen.getByDisplayValue('Langt fram')).toBeTruthy()
    expect(lukk).not.toHaveBeenCalled()
  })

  it('redigerer en forekomst flyttet til før seriens første dato, for eieren utenfor målgruppen', async () => {
    const anker = addDays(iDag, 450)
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Tidlig', start: anker, malgruppe: { type: 'personer', personer: [ola] }, regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5, 6, 7], fridager: true, slutt: { type: 'antall', antall: 2 } } as never }))
    const fram = addDays(iDag, 1)
    await endre(k.Kari, s, 'bare_denne', anker, aktivitet({ tittel: 'Tidlig flyttet', start: fram, malgruppe: { type: 'personer', personer: [ola] } }))
    const lukk = await vis(k.Kari, forekomstvalg({ id: `${s.rot}:${anker}`, dato: fram }))
    expect(await screen.findByRole('dialog', { name: 'Endre aktivitet' })).toBeTruthy()
    expect(screen.getByDisplayValue('Tidlig flyttet')).toBeTruthy()
    expect(lukk).not.toHaveBeenCalled()
  })

  it('viser den tidligere eieren den faktiske forekomsten etter at den er overført, aldri en brukt identitet som sin', async () => {
    const tilfeller: [string, Malgruppe][] = [
      ['Overført synlig', { type: 'alle' }],
      ['Overført skjult', { type: 'personer', personer: [ola] }],
    ]
    for (const [tittel, malgruppe] of tilfeller) {
      const start = addDays(iDag, 1)
      const uke = (n: number) => addDays(start, 7 * n)
      const s = await opprett(k.Kari, aktivitet({ tittel, start, regel: { frekvens: 'uke', intervall: 1, ukedager: [ukedag(start)], fridager: true, slutt: { type: 'aldri' } } as never }))
      const flyttet = addDays(uke(3), 1)
      const [e] = await endre(k.Kari, s, 'bare_denne', uke(0), aktivitet({ tittel: `${tittel} flyttet`, start: flyttet, malgruppe }))
      // Overføringen fra uke 2: den flyttede forekomsten står for seg selv hos Ola, og Karis del har bare den brukte identiteten.
      await p.kall(k.Ada, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, e!.id, e!.revisjon, uke(2), k.Ola])
      const lukk = await vis(k.Kari, forekomstvalg({ id: `${s.rot}:${uke(0)}`, dato: flyttet }))
      if (malgruppe.type === 'alle') {
        expect(await screen.findByRole('dialog', { name: new RegExp(`${tittel} flyttet`) }), tittel).toBeTruthy()
        expect(lukk, tittel).not.toHaveBeenCalled()
      } else {
        await waitFor(() => expect(lukk, tittel).toHaveBeenCalled())
        expect(screen.queryByText(new RegExp(`${tittel} flyttet`)), tittel).toBeNull()
      }
      expect(screen.queryByRole('dialog', { name: 'Endre aktivitet' }), tittel).toBeNull()
      cleanup()
    }
  })

  it('viser ingenting av aktiviteten når medlemskapet er avsluttet', async () => {
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Olas møte' }))
    const valg = forekomstvalg({ id: `${s.rot}:${s.start}`, dato: s.start })
    const grunnlag = lesGrunnlag(await p.kall(k.Ola, 'select public.personal_grunnlag($1)', [Q]))
    await avsluttMedlemskap(p.db, k.Ola, Q)
    t.bruker = k.Ola
    const lukk = vi.fn()
    render(<Aktivitetsvindu fagmiljo={Q} grunnlag={grunnlag} valg={valg} onEndret={() => {}} onLukk={lukk} />)
    // Uten noe annet medlemskap sier databasen det, og ingenting av aktiviteten vises.
    expect(await screen.findByText(/ikke lenger et aktivt medlemskap/)).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Endre aktivitet' })).toBeNull()
    expect(screen.queryByDisplayValue('Olas møte')).toBeNull()
    expect(lukk).not.toHaveBeenCalled()
  })
})
