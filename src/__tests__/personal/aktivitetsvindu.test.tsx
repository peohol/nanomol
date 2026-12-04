// @vitest-environment jsdom
/**
 * Vinduet for en aktivitet (#701, `Aktivitetsvindu`) mot den ekte databasen
 * (PGlite med alle migrasjonene), som den innloggede: valget holder bare
 * identiteten, og forekomsten slås opp på nytt hver gang vinduet settes opp
 * (som etter en oppdatering av appen):
 *
 * - en forekomst den innloggede bare ser, vises; den den innloggede eier,
 *   redigeres, også når hen ikke er i målgruppen;
 * - etter en endring av målgruppen som tar den innloggede ut, lukkes vinduet;
 * - etter at medlemskapet er avsluttet, vises ingenting av aktiviteten, bare
 *   meldingen fra databasen;
 * - et valg fra et annet fagmiljø finner ingenting der og lukkes.
 *
 * Bare syntetiske kontoer i syntetiske fagmiljøer.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Aktivitetsinndata, Aktivitetsserie } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter),
  }),
}))
vi.mock('../../gruppechat/dorklokke', () => ({ lagAbonner: () => () => () => {} }))
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: t.bruker }) }))

const { Aktivitetsvindu, forekomstvalg } = await import('../../personal/aktiviteter/Aktivitetsvindu')
const { lesGrunnlag } = await import('../../personal/grunnlag')
type Aktivitetsvalg = import('../../personal/aktiviteter/Aktivitetsvindu').Aktivitetsvalg

let p: Personaldatabase
let Q: string
let R: string
let k: Record<'Ada' | 'Kari' | 'Ola', string>
let ola: string
let iDag: string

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
