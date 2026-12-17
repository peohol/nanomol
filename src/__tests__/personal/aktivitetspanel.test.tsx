// @vitest-environment jsdom
/**
 * Panelene for de felles aktivitetene på forsiden (#701, B4, A-AKT-06) mot
 * den ekte databasen (PGlite med alle migrasjonene), som den innloggede:
 *
 * - Panelet viser dagens forekomster som angår den innloggede, med kategori
 *   og tid; kategoripanelet bare sin kategori.
 * - «Ukens aktiviteter» (#1007) viser aktivitetene med kategoriens ikon, og en
 *   status fra en aktivitet bare som aktiviteten.
 * - Målgruppen gjelder: en aktivitet for andre gir verken rad eller telling.
 * - En rad åpner aktiviteten; en tom dag gir én linje; dørklokken henter på
 *   nytt.
 * - Uten funksjonen, eller uten medlemskap, vises ikke panelet (`P0002`).
 * - Hver standardkategori har sitt valgfrie panel med kategoriens ikon.
 *
 * Bare syntetiske kontoer i et syntetisk fagmiljø.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { STANDARDKATEGORIER, type Aktivitetsinndata } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import type { Fagmiljoreferanse } from '../../auth/rettigheter'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'
import { nullstillMellomlageret } from '../hjelp/mellomlager'

const t = vi.hoisted(() => ({
  p: null as null | import('./database').Personaldatabase,
  bruker: '' as string,
  kall: [] as string[],
  klokker: new Set<import('../../gruppechat/dorklokke').Dorklokkevalg>(),
  /** Funksjonene som feiler (som når nettet svikter) neste gang de kalles. */
  feilEnGang: new Set<string>(),
}))

vi.mock('../../auth/klient', () => ({
  klient: () => ({
    // Kalenderens dørklokke (`personal_klokker`), som planen i «Ukens aktiviteter» leser: ingen endringer.
    from: () => {
      const sporring = { select: () => sporring, eq: () => sporring, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) }
      return sporring
    },
    rpc: async (funksjon: string, argumenter: Record<string, unknown>) => {
      t.kall.push(funksjon)
      if (t.feilEnGang.delete(funksjon)) return { data: null, error: { code: '08006', message: 'Nettverksfeil i testen.' } }
      return (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter)
    },
  }),
}))
vi.mock('../../gruppechat/dorklokke', () => ({
  lagAbonner: () => (_gruppe: string | null, valg: import('../../gruppechat/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
  },
}))
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: t.bruker }) }))

const { Aktivitetspanel } = await import('../../personal/aktiviteter/Aktivitetspanel')
const { Ukensaktiviteter } = await import('../../personal/agenda/Ukensaktiviteter')
const { INGEN_RETTIGHETER, RettigheterKilde } = await import('../../auth/rettigheter')
const { STATUS_IDS } = await import('@delt/personal/catalog')
const { REGISTRERTE_MODULER } = await import('../../forside/registrerte')
const { STANDARDKOLONNER } = await import('../../forside/standard')
const { UTDATERT } = await import('../../personal/kalender/deler')

let p: Personaldatabase
let Q: Fagmiljoreferanse
let k: Record<'Ada' | 'Kari' | 'Ola', string>
let iDag: string

const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: iDag,
  dager: 1,
  fra: 23 * 60,
  til: 23 * 60 + 30,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})
const opprett = (a: Aktivitetsinndata) => p.kall<unknown>(k.Ada, 'select public.personal_opprett_aktivitet($1, $2)', [Q.id, JSON.stringify(a)])
const settAktiviteter = (tilstand: string) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, $2, 'Test av panelene')`, [Q.id, tilstand])
const ring = (rad: Record<string, unknown>) =>
  act(() => {
    for (const kl of t.klokker) kl.vedRinging(null, rad)
  })

function vis(som: string, kategori?: string, tittel = 'Dagens aktiviteter') {
  t.bruker = som
  return render(<Aktivitetspanel fagmiljo={Q} tittel={tittel} ikon="kalender" kategori={kategori} />)
}
const panel = (tittel = 'Dagens aktiviteter') => screen.findByRole('region', { name: tittel })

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
  const q = await syntetiskFagmiljo(p, { nokkel: 'akt-panel', navn: 'Fagmiljø Q', administrator: 'Ada', medlemmer: { Ada: 'Ada', Kari: 'Kari', Ola: 'Ola' } })
  k = q.konto
  Q = { id: q.id, nokkel: 'akt-panel', navn: 'Fagmiljø Q' } as Fagmiljoreferanse
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [q.id]),
  )
  await settAktiviteter('på')
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [q.id])).rows[0]!.d
  const ola = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [q.id, k.Ola])).rows[0]!.id
  await opprett(aktivitet())
  await opprett(aktivitet({ kategori: 'sosialt', tittel: 'Kaffe og kake', fra: null, til: null }))
  await opprett(aktivitet({ tittel: 'Bare for Ola', malgruppe: { type: 'personer', personer: [ola] } }))
  await opprett(aktivitet({ tittel: 'I morgen', start: addDays(iDag, 1) }))
}, 120_000)

afterEach(async () => {
  cleanup()
  t.kall.length = 0
  await nullstillMellomlageret()
})
afterAll(async () => {
  await p?.db.close()
})

describe('panelene for de felles aktivitetene (#701, A-AKT-06)', () => {
  it('«Dagens aktiviteter» viser dagens aktiviteter for den innloggede, med kategori og tid', async () => {
    vis(k.Kari)
    const kort = await panel()
    await within(kort).findByText('Fagmøte')
    expect(within(kort).getByText('Kaffe og kake')).toBeTruthy()
    expect(within(kort).getByText('Møter')).toBeTruthy()
    expect(within(kort).getByText('Hele dagen')).toBeTruthy()
    // En aktivitet for andre gir verken rad eller telling; i morgen står ikke.
    expect(within(kort).queryByText('Bare for Ola')).toBeNull()
    expect(within(kort).queryByText('I morgen')).toBeNull()
    expect(within(kort).getByRole('link', { name: /Alle aktiviteter/ }).getAttribute('href')).toBe('#/personal/aktiviteter')
  })

  it('radene har beskrivelsen og tiden i dag; flere enn tre gir lenken med antallet (§10.2)', async () => {
    const ekstra = [
      await opprett(aktivitet({ tittel: 'Seminar', beskrivelse: 'Rom 3.\nTa med pc.', dager: 3, fra: 8 * 60, til: 15 * 60 })),
      await opprett(aktivitet({ tittel: 'Sent møte', fra: 23 * 60 + 30, til: 23 * 60 + 45 })),
    ]
    try {
      vis(k.Kari)
      const kort = await panel()
      // Seminaret over tre dager begynner i dag («Fra 08:00»), og beskrivelsen står under (de andre dagene: aktivitetskomponenter).
      const seminar = (await within(kort).findByText('Seminar')).closest('li')!
      expect(within(seminar).getByText('Fra 08:00')).toBeTruthy()
      expect(within(seminar).getByText(/^Rom 3\./).textContent).toBe('Rom 3.\nTa med pc.')
      // Høyst tre rader; lenken sier hvor mange flere det er i dag.
      expect(within(kort).getAllByRole('listitem').length).toBe(3)
      expect(within(kort).queryByText('Sent møte')).toBeNull()
      expect(within(kort).getByRole('link', { name: 'Alle aktiviteter (1 til i dag)' }).getAttribute('href')).toBe('#/personal/aktiviteter')
    } finally {
      for (const svar of ekstra as { serier: { id: string; revisjon: number }[] }[])
        await p.kall(k.Ada, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q.id, svar.serier[0]!.id, svar.serier[0]!.revisjon, 'hele', null])
    }
  })

  it('viser aktiviteten for målgruppen', async () => {
    vis(k.Ola)
    expect(await within(await panel()).findByText('Bare for Ola')).toBeTruthy()
  })

  it('kategoripanelet viser bare kategorien, og en tom dag som én linje', async () => {
    vis(k.Kari, 'sosialt', 'Dagens sosiale aktiviteter')
    const kort = await panel('Dagens sosiale aktiviteter')
    await within(kort).findByText('Kaffe og kake')
    expect(within(kort).queryByText('Fagmøte')).toBeNull()
    cleanup()
    vis(k.Kari, 'informasjon', 'Dagens informasjon')
    expect(await within(await panel('Dagens informasjon')).findByText('Ingenting i denne kategorien i dag.')).toBeTruthy()
  })

  it('en rad åpner aktiviteten', async () => {
    vis(k.Kari)
    await userEvent.click(await within(await panel()).findByText('Kaffe og kake'))
    const vindu = await screen.findByRole('dialog', { name: /Kaffe og kake/ })
    expect(within(vindu).getByText('Sosialt')).toBeTruthy()
  })

  it('henter på nytt når dørklokken ringer for aktivitetene', async () => {
    vis(k.Kari)
    await within(await panel()).findByText('Fagmøte')
    await opprett(aktivitet({ tittel: 'Ekstra møte' }))
    ring({ slag: 'aktiviteter', maned: null })
    expect(await within(await panel()).findByText('Ekstra møte', {}, { timeout: 3000 })).toBeTruthy()
  })

  it('viser det som alt er hentet, og sier rolig fra når grunnlaget ikke kan hentes på nytt (#898)', async () => {
    vis(k.Kari)
    await within(await panel()).findByText('Fagmøte')
    cleanup()
    // Et sidebytte og tilbake: aktivitetene står med en gang, og grunnlaget hentes på nytt og feiler.
    t.feilEnGang.add('personal_grunnlag')
    vis(k.Kari)
    expect(within(await panel()).getByText('Fagmøte')).toBeTruthy()
    await waitFor(() => expect(screen.getByText(UTDATERT, { exact: false })).toBeTruthy())
    await userEvent.setup().click(screen.getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(screen.queryByText(UTDATERT, { exact: false })).toBeNull())
    expect(within(await panel()).getByText('Fagmøte')).toBeTruthy()
  })

  it('vises ikke uten funksjonen eller uten medlemskap (P0002)', async () => {
    await settAktiviteter('av')
    try {
      const { container } = vis(k.Kari)
      await waitFor(() => expect(t.kall).toContain('personal_aktiviteter'))
      await waitFor(() => expect(container.textContent).toBe(''))
    } finally {
      await settAktiviteter('på')
    }
    cleanup()
    await avsluttMedlemskap(p.db, k.Ola, Q.id)
    const { container } = vis(k.Ola)
    await waitFor(() => expect(t.kall).toContain('personal_grunnlag'))
    await waitFor(() => expect(container.textContent).toBe(''))
  })

  it('har et valgfritt panel for hver standardkategori, med kategoriens ikon og funksjonen', () => {
    const moduler = REGISTRERTE_MODULER as Record<string, { tittel: string; ikon: string; funksjon?: string }>
    // Panelet for alle aktivitetene i dag er erstattet av «Ukens aktiviteter» (#1007).
    expect(moduler.personal_aktiviteter).toBeUndefined()
    for (const kat of STANDARDKATEGORIER)
    {
      expect(moduler[`personal_aktiviteter_${kat.nokkel}`], kat.nokkel).toMatchObject({ ikon: kat.ikon, funksjon: 'personal-aktiviteter' })
      expect(Object.values(STANDARDKOLONNER).flat(), kat.nokkel).not.toContain(`personal_aktiviteter_${kat.nokkel}`)
    }
  })
})

describe('Ukens aktiviteter med de felles aktivitetene (#1007)', () => {
  const visUken = (som: string) => {
    t.bruker = som
    const funksjoner = ['personal', 'personal-aktiviteter'].map((funksjon) => ({ funksjon, fagmiljo: Q.id }))
    return render(
      <RettigheterKilde verdi={{ ...INGEN_RETTIGHETER, funksjoner }}>
        <Ukensaktiviteter fagmiljo={Q} tittel="Ukens aktiviteter" ikon="aktiviteter" />
      </RettigheterKilde>,
    )
  }

  it('viser dagens aktiviteter for den innloggede med kategoriens ikon, og en status fra en aktivitet bare som aktiviteten', async () => {
    const kari = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q.id, k.Kari])).rows[0]!.id
    const kurs = (await opprett(aktivitet({ tittel: 'Kurs', fra: 22 * 60, til: 23 * 60, malgruppe: { type: 'personer', personer: [kari], status: STATUS_IDS.away } }))) as {
      serier: { id: string; revisjon: number }[]
    }
    try {
      visUken(k.Kari)
      const kort = await panel('Ukens aktiviteter')
      const idag = await waitFor(() => {
        const d = kort.querySelector<HTMLElement>('[data-idag]')
        expect(d?.textContent).toContain('Kurs')
        return d!
      })
      const rader = [...idag.querySelectorAll<HTMLElement>('.agenda__post')]
      const titler = rader.map((r) => [r.dataset.slag, r.querySelector('.agenda__overskrift')?.textContent])
      // Kurset står én gang, som aktiviteten: statusen det gir Kari, står ikke i tillegg.
      expect(titler.filter(([, tittel]) => tittel?.includes('Kurs'))).toEqual([['aktivitet', 'Møter: Kurs']])
      expect(rader.filter((r) => r.dataset.slag !== 'aktivitet')).toEqual([])
      expect(titler.map(([, tittel]) => tittel)).toEqual(expect.arrayContaining(['Sosialt: Kaffe og kake', 'Møter: Fagmøte']))
      expect(kort.textContent).not.toContain('Bare for Ola')
      // En rad åpner aktiviteten i det samme vinduet som i kalenderen.
      await userEvent.click(within(idag).getByRole('button', { name: /Kaffe og kake/ }))
      expect(await screen.findByRole('dialog', { name: /Kaffe og kake/ })).toBeTruthy()
    } finally {
      await p.kall(k.Ada, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q.id, kurs.serier[0]!.id, kurs.serier[0]!.revisjon, 'hele', null])
    }
  })
})
