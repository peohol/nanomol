// @vitest-environment jsdom
/**
 * Vinduene for endringshistorikken (#957, docs/personal.md §8.7) rendret mot
 * en enkel fake av kalenderkonteksten: inngangene («Vis historikk» i
 * statusboblen og «Endringshistorikk» blant filtrene) etter rollen,
 * historikken for én registrering, forhåndsvisningen av en gjenoppretting og
 * den samlede oversikten med filtrene.
 *
 * Historikken regnes av den ekte `@delt/personal/historikk` og planen av den
 * ekte `planleggPeriode`; bare kallene mot databasen og lagringen er byttet
 * ut. Gjenopprettingen mot databasen er prøvd i endringshistorikk.db.test.ts,
 * og hele veien i nettleseren i qa/personalendringshistorikk.ts. Bare
 * syntetiske medarbeidere (`fixtures.ts`).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import './hjelp'
import { added, d, makeState } from './fixtures'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import type { Celletilstand, Historikkdata, Loggrad, Registreringsdata } from '@delt/personal/historikk'
import { planleggPeriode, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import { glemBildet } from '../../oppdatering/bevaring'
import type { Endringshistorikk, Historikksok } from '../../personal/historikk/api'

/** Tirsdag 24. november 2026. Uka som prøves, er den neste: mandag 30. november til fredag 4. desember. */
const I_DAG = '2026-11-24'
const MAN = '2026-11-30'
const TIR = '2026-12-01'
const ONS = '2026-12-02'
const TOR = '2026-12-03'
const FRE = '2026-12-04'
const UKE = [MAN, TIR, ONS, TOR, FRE]

type Lagring = { utfall: 'lagret' } | { utfall: 'uendret' } | { utfall: 'foreldet'; plan: Periodeplan } | { utfall: 'avvist'; melding: string }

const t = vi.hoisted(() => ({
  state: null as unknown as PlannerState,
  /** Oppslagene av historikken for en registrering, og svaret. */
  oppslag: [] as string[],
  registrering: null as unknown as Registreringsdata,
  /** Søkene i den samlede oversikten, og svarene i tur og orden (det siste gjentas). */
  sok: [] as Historikksok[],
  sider: [] as Endringshistorikk[],
  lagret: [] as { plan: Periodeplan; gjenoppretting: unknown }[],
  svar: [] as Lagring[],
  /** Periodeendringene (`personal-gjentakelser`) er på. */
  aktiv: true,
  kladdIder: new Set<string>(),
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst) }
})
vi.mock('../../personal/perioder/periodeendring', () => ({
  usePeriodeendring: () => ({
    forhandsvis: (op: Periodeoperasjon, valg: Periodevalg = {}) => planleggPeriode({ state: t.state, role: 'planner', meg: null, today: I_DAG, serier: [], revisjon: () => 1 }, op, valg),
    lagre: (plan: Periodeplan, gjenoppretting?: unknown) => {
      t.lagret.push({ plan, gjenoppretting })
      return Promise.resolve(t.svar.shift() ?? { utfall: 'lagret' })
    },
    serier: [],
    trengSerier: () => {},
    aktiv: t.aktiv,
  }),
}))
vi.mock('../../personal/historikk/api', async (original) => ({
  ...(await original<object>()),
  hentRegistreringshistorikk: (fagmiljo: string, medarbeider: string, fra: string, til: string) => {
    t.oppslag.push(`${fagmiljo} ${medarbeider} ${fra} ${til}`)
    return Promise.resolve(t.registrering)
  },
  hentEndringshistorikk: (_fagmiljo: string, sok: Historikksok) => {
    t.sok.push(sok)
    return Promise.resolve(t.sider.length > 1 ? t.sider.shift()! : t.sider[0]!)
  },
}))
vi.mock('../../personal/kalender/Kladdlag', async (original) => {
  const ekte = await original<typeof import('../../personal/kalender/Kladdlag')>()
  return {
    ...ekte,
    useKladd: () => {
      const lag = ekte.useKladd()
      return t.kladdIder.size ? { ...lag, erKladd: (e: CalendarEntry | undefined) => !!e && t.kladdIder.has(e.id) } : lag
    },
  }
})

const { Kontekst } = (await import('../../personal/kalender/Kalenderdata')) as unknown as { Kontekst: React.Context<unknown> }
const { PeriodeflytProvider } = await import('../../personal/perioder/Periodeflyt')
const { HistorikkProvider, Historikkknapp, Endringshistorikkknapp, useHistorikk } = await import('../../personal/historikk/Historikkflyt')

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
beforeEach(() => {
  t.oppslag = []
  t.sok = []
  t.sider = []
  t.lagret = []
  t.svar = []
  t.aktiv = true
  t.kladdIder = new Set()
})
afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

// --- Radene slik databasen gir dem ---------------------------------------------------------------

const kl = (tid: string, dag = '2026-11-23') => `${dag}T${tid}+00:00`
let lopenummer = 0
const rad = (tid: string, foer: Celletilstand | undefined, etter: Celletilstand | undefined, ekstra: Partial<Loggrad> = {}): Loggrad => ({
  id: ++lopenummer,
  medarbeider: 'f1',
  dato: TIR,
  kl: kl(tid),
  aktor: 0,
  ...(foer ? { foer } : {}),
  ...(etter ? { etter } : {}),
  ...ekstra,
})
const s = (status: string, merknad?: string): Celletilstand => ({ status, ...(merknad ? { merknad } : {}) })
/** f1 (Kari) selv, og f2 (Ola) som vaktplanansvarlig. */
const AKTORER = [{ medarbeider: 'f1' }, { medarbeider: 'f2', rolle: 'planner' as const }]
const TOMT = { serier: [], publiseringer: [], gjenopprettinger: [] }

/** Svaret for medarbeideren og kalenderen slik radene etterlater den: cellen nå er den siste radens `etter`. */
function oppsett(rader: Loggrad[], medarbeider = 'f1', ekstra: Partial<Registreringsdata> = {}) {
  const naa = new Map<string, Celletilstand | undefined>()
  for (const r of rader) naa.set(`${r.medarbeider}|${r.dato}`, r.etter)
  let state = makeState()
  for (const [nokkel, c] of naa) {
    const [person, dato] = nokkel.split('|') as [string, string]
    if (c) state = added(state, d(person, dato, c.status, c.merknad ? { note: c.merknad } : {}))
  }
  t.state = state
  t.registrering = {
    ...TOMT,
    medarbeider,
    fra: '2026-10-01',
    til: '2027-01-31',
    rader,
    aktorer: AKTORER,
    celler: [...naa].flatMap(([nokkel, c]) => (c && nokkel.startsWith(`${medarbeider}|`) ? [{ dato: nokkel.split('|')[1]!, ...c }] : [])),
    ...ekstra,
  }
}

// --- Kalenderkonteksten og inngangene ------------------------------------------------------------

let flyt: ReturnType<typeof useHistorikk>
function Fanger() {
  flyt = useHistorikk()
  return null
}
let klokke = 0
let settKlokke: (n: number) => void = () => {}
function Fake({ role, meg, children }: { role: Role; meg: string | null; children: ReactNode }) {
  const [endringsklokke, sett] = React.useState(klokke)
  settKlokke = sett
  const verdi = { state: t.state, role, today: I_DAG, meg, fagmiljo: 'test', endringsklokke, notify: () => {} }
  return <Kontekst.Provider value={verdi}>{children}</Kontekst.Provider>
}
const React = await import('react')

function vis({ role = 'planner', meg = 'f2', entry }: { role?: Role; meg?: string | null; entry?: CalendarEntry | undefined } = {}) {
  const onLukk = vi.fn()
  render(
    <Fake role={role} meg={meg}>
      <PeriodeflytProvider>
        <HistorikkProvider>
          <Fanger />
          <Endringshistorikkknapp />
          <Historikkknapp personId="f1" dato={TIR} entry={entry} onLukk={onLukk} />
        </HistorikkProvider>
      </PeriodeflytProvider>
    </Fake>,
  )
  return { onLukk }
}
const vindu = (navn: string | RegExp) => screen.getByRole('dialog', { name: navn })
const rader = () => [...vindu('Historikk').querySelectorAll('.kalenderhistorikk__liste > .kalenderhistorikk__rad')] as HTMLElement[]
const tekst = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim()
/** Lar løftene fra kallene lande. */
const ferdig = () => act(async () => {})

/** Hjemmekontor lagt inn av Kari selv; Ola endrer til Ferie og skriver en merknad 20 sekunder senere. */
const toHendelser = () => [rad('08:00:00', undefined, s(S.homeOffice)), rad('09:12:01', s(S.homeOffice), s(S.vacation), { aktor: 1 }), rad('09:12:21', s(S.vacation), s(S.vacation, 'Fra kl. 12'), { aktor: 1 })]

describe('inngangene til historikken (#957 §3, §4 og §9)', () => {
  it('står for vaktplanansvarlige og lokale administratorer, ikke for andre, heller ikke for egne statuser', () => {
    oppsett(toHendelser())
    for (const role of ['planner', 'localAdmin'] as const) {
      vis({ role })
      expect(flyt.tilgang).toBe(true)
      expect(screen.getByRole('button', { name: 'Vis historikk' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Endringshistorikk' })).toBeTruthy()
      cleanup()
    }
    // En medarbeider ser hvem som la inn egne statuser (#955), men ikke historikken.
    vis({ role: 'reader', meg: 'f1' })
    expect(flyt.tilgang).toBe(false)
    expect(screen.queryByRole('button', { name: 'Vis historikk' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Endringshistorikk' })).toBeNull()
    // Uten tilgang åpner ingenting, og ingenting hentes, heller ikke om inngangen kalles.
    act(() => {
      flyt.apne('f1', TIR)
      flyt.apneOversikt()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect([t.oppslag, t.sok]).toEqual([[], []])
  })

  it('«Vis historikk» står også for en tom celle, men ikke for en celle i vaktplankladden', () => {
    oppsett(toHendelser())
    const entry = t.state.entries.find((e) => e.personId === 'f1' && e.date === TIR)!
    // Uten registrering (en tom celle).
    vis()
    expect(screen.getByRole('button', { name: 'Vis historikk' })).toBeTruthy()
    cleanup()
    vis({ entry })
    expect(screen.getByRole('button', { name: 'Vis historikk' })).toBeTruthy()
    cleanup()
    t.kladdIder = new Set([entry.id])
    vis({ entry })
    expect(screen.queryByRole('button', { name: 'Vis historikk' })).toBeNull()
  })

  it('henter ingenting før vinduet åpnes; boblen lukkes når historikken åpner', async () => {
    oppsett(toHendelser())
    const { onLukk } = vis()
    expect([t.oppslag, t.sok]).toEqual([[], []])
    await userEvent.click(screen.getByRole('button', { name: 'Vis historikk' }))
    expect(onLukk).toHaveBeenCalledOnce()
    expect(t.oppslag).toEqual([`test f1 ${TIR} ${TIR}`])
    await ferdig()
    expect(vindu('Historikk')).toBeTruthy()
  })
})

describe('historikken for en registrering (#957 §2 og §3)', () => {
  async function apne() {
    vis()
    act(() => flyt.apne('f1', TIR))
    await ferdig()
  }

  it('viser den nyeste øverst og merket, hvem og når, og slår sammen det den samme personen gjorde rett etter hverandre', async () => {
    oppsett(toHendelser())
    await apne()
    expect(tekst(vindu('Historikk'))).toContain('Kari Prøvesen · Tirsdag 1. desember 2026')
    const r = rader()
    expect(r).toHaveLength(3)
    // Slik det står nå: Olas to endringer som én hendelse, med tiden for dem og uten «Gjenopprett».
    expect(tekst(r[0]!)).toMatch(/^Ferie 1\. des\.Slik det står nåMerknad: Fra kl\. 12Endret av deg23\. nov\. 2026, 10:12/)
    expect(r[0]!.querySelector(':scope > [data-gjenopprett-versjon]')).toBeNull()
    // Begge leddene står når hendelsen utvides, nyest først. Det nyeste er raden selv; mellomtilstanden (uten
    // merknaden) kan gjenopprettes.
    const ledd = r[0]!.querySelector('details')!
    expect(tekst(ledd.querySelector('summary')!)).toBe('Vis de 2 endringene')
    const steg = [...ledd.querySelectorAll('ol > li')]
    expect(steg).toHaveLength(2)
    expect(tekst(steg[0]!)).toMatch(/^Ferie 1\. des\. · Merknad: Fra kl\. 12 23\. nov\. 2026, 10:12$/)
    expect(tekst(steg[1]!)).toMatch(/^Ferie 1\. des\. 23\. nov\. 2026, 10:12Gjenopprett$/)
    // Mellomrommet står foran tidspunktet, ikke inni det: skilletegnet «·» (fra stilarket) får luft på begge sider.
    for (const li of steg) {
      const tid = li.querySelector('.kalenderhistorikk__tid')!
      expect([tid.previousSibling?.textContent, /^\d/.test(tid.textContent!)]).toEqual([' ', true])
    }
    // Det Kari la inn selv, og utgangspunktet.
    expect(tekst(r[1]!)).toMatch(/^Hjemmekontor 1\. des\.Lagt inn av Kari Prøvesen selv23\. nov\. 2026, 09:00Gjenopprett$/)
    expect(tekst(r[2]!)).toBe('Ingen registreringFør den første endringen.Gjenopprett')
  })

  it('skjuler en hendelse som endte der den begynte, til brukeren ber om den', async () => {
    oppsett([rad('08:00:00', undefined, s(S.homeOffice)), rad('09:12:01', s(S.homeOffice), s(S.vacation), { aktor: 1 }), rad('09:12:30', s(S.vacation), s(S.homeOffice), { aktor: 1 })])
    await apne()
    expect(rader().map((r) => tekst(r).slice(0, 20))).toEqual(['Hjemmekontor 1. des.', 'Ingen registreringFø'])
    await userEvent.click(screen.getByRole('checkbox', { name: 'Vis også endringer som ble gjort om med en gang (1)' }))
    expect(rader()).toHaveLength(3)
    expect(tekst(rader()[0]!)).toMatch(/Slik det står nå.*Endret av deg.*Vis de 2 endringene/)
  })

  it('sier fra når ingenting er ført for en tom celle, og når en registrering er eldre enn det som er oppbevart', async () => {
    oppsett([])
    await apne()
    expect(rader().map(tekst)).toEqual(['Ingen registreringSlik det står nåIngen endringer er ført for denne dagen.'])
    cleanup()
    // Ferien sto der før den eldste raden som er oppbevart: den vises, med forbeholdet, og bare dagen kan gjenopprettes.
    oppsett([rad('09:00:00', s(S.vacation), s(S.homeOffice), { aktor: 1 })])
    await apne()
    const eldste = rader()[1]!
    expect(tekst(eldste)).toMatch(/^Ferie 1\. des\.Slik det sto før den eldste endringen som er oppbevart\.Hvem som la det inn, og om det hørte til en periode eller en gjentakelse, er ikke kjent så langt tilbake\. Bare dagen kan gjenopprettes\.Gjenopprett$/)
  })

  it('henter én gang når vinduet åpnes, og på nytt hver gang kalenderen endres', async () => {
    oppsett(toHendelser())
    // Kalenderen er endret før vinduet åpnes: det er ingen grunn til å hente to ganger.
    klokke += 1
    await apne()
    expect(t.oppslag).toHaveLength(1)
    act(() => settKlokke(++klokke))
    await ferdig()
    expect(t.oppslag).toHaveLength(2)
  })
})

describe('forhåndsvisningen og gjenopprettingen (#957 §5, §6 og §10)', () => {
  async function apne(dato = TIR) {
    vis()
    act(() => flyt.apne('f1', dato))
    await ferdig()
  }
  const velg = async (rad: RegExp) => {
    const r = rader().find((x) => rad.test(tekst(x)))!
    await userEvent.click(within(r).getAllByRole('button', { name: /^Gjenopprett/ }).at(-1)!)
  }

  it('viser hva som står og hva som kommer tilbake; «Avbryt» lagrer ingenting; «Gjenopprett» lagrer planen med henvisningen', async () => {
    oppsett(toHendelser())
    await apne()
    await velg(/^Hjemmekontor/)
    const f = vindu('Gjenopprett tidligere status?')
    expect(tekst(f)).toMatch(/Kari Prøvesen · Tirsdag 1\. desember 2026Ferie→blirHjemmekontorEndringen gjelder bare denne dagen\./)
    // Ett omfang gir mening: det spørres ikke.
    expect(within(f).queryByRole('radio')).toBeNull()
    await userEvent.click(within(f).getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByRole('dialog', { name: /^Gjenopprett/ })).toBeNull()
    expect(t.lagret).toEqual([])
    expect(vindu('Historikk')).toBeTruthy()

    await velg(/^Hjemmekontor/)
    await userEvent.click(within(vindu('Gjenopprett tidligere status?')).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret).toHaveLength(1)
    const { plan, gjenoppretting } = t.lagret[0]!
    expect(plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter?.statusId ?? null, c.etter?.note ?? null]))).toEqual([[TIR, S.homeOffice, null]])
    // Henvisningen til tilstanden som ble valgt, og teksten i angrelisten.
    expect(gjenoppretting).toEqual({ merke: { medarbeider: 'f1', omfang: 'dag', fra: TIR, til: TIR, tilstand_kl: kl('08:00:00') }, tekst: 'Gjenopprettet: Hjemmekontor 1. des.' })
    // Alle vinduene lukkes, så kalenderen viser resultatet.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('gjenoppretter «ingen registrering» som det sto før den første endringen', async () => {
    oppsett(toHendelser())
    await apne()
    await velg(/^Ingen registrering/)
    const f = vindu('Gjenopprett til ingen registrering?')
    expect(tekst(f)).toMatch(/Ferie→blirIngen registrering/)
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret[0]!.gjenoppretting).toMatchObject({ merke: { omfang: 'dag', tilstand_kl: kl('08:00:00'), tilstand_foer: true }, tekst: 'Gjenopprettet: ingen registrering 1. des.' })
  })

  it('en forkortet periode: bare omfang som endrer noe, de nyere registreringene samlet, og «Behold» forhåndsvalgt', async () => {
    // Ferie hele uka; torsdagen og fredagen fjernes en time senere, og torsdagen får Hjemmekontor.
    const ferie = [...UKE.map((dato) => rad('08:00:00', undefined, s(S.vacation), { dato })), ...[TOR, FRE].map((dato) => rad('09:00:00', s(S.vacation), undefined, { dato })), rad('10:00:00', undefined, s(S.homeOffice), { dato: TOR })]
    oppsett(ferie)
    await apne(MAN)
    // Mandagen står som den gjorde: bare «hele perioden» gir mening, og det spørres ikke om omfanget.
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const f = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    expect(within(f).queryByRole('radio', { name: /^Gjenopprett / })).toBeNull()
    expect(tekst(f)).toMatch(/1 dag har nyere registreringer eller endringer som ikke er en del av det du gjenoppretter:3\. des\.Hjemmekontor/)
    expect((within(f).getByRole('radio', { name: 'Behold nyere registreringer som unntak i perioden' }) as HTMLInputElement).checked).toBe(true)
    // Ett punktum etter den forkortede måneden.
    expect(tekst(f)).toMatch(/Får ferie: 4\. des\.(?!\.)/)
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'behold' })
    expect(t.lagret[0]!.gjenoppretting).toMatchObject({ merke: { omfang: 'periode', fra: MAN, til: FRE, tilstand_kl: kl('08:00:00') }, tekst: 'Gjenopprettet: Ferie 30. nov.–4. des.' })
    cleanup()

    // Fra torsdagen, som har fått en annen status: dagen (forhåndsvalgt) eller hele perioden, og «Erstatt».
    t.lagret = []
    oppsett(ferie)
    await apne(TOR)
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const g = vindu('Gjenopprett tidligere status?')
    expect(within(g).getAllByRole('radio').map((r) => [tekst(r.closest('label')!), (r as HTMLInputElement).checked])).toEqual([
      ['Gjenopprett bare denne dagen', true],
      ['Gjenopprett hele perioden (30. nov.–4. des.)', false],
    ])
    await userEvent.click(within(g).getByRole('radio', { name: /hele perioden/ }))
    const h = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    await userEvent.click(within(h).getByRole('radio', { name: 'Erstatt nyere registreringer' }))
    await userEvent.click(within(h).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'erstatt' })
  })

  it('en nyere merknad på en dag som fortsatt er i perioden, står blant de nyere endringene: «Behold» lar den stå, «Erstatt» gir dagen innholdet fra da', async () => {
    // Ferie hele uka; torsdagen og fredagen fjernes en time senere, og så gir Ola tirsdagen en merknad.
    const ferie = [
      ...UKE.map((dato) => rad('08:00:00', undefined, s(S.vacation), { dato })),
      ...[TOR, FRE].map((dato) => rad('09:00:00', s(S.vacation), undefined, { dato })),
      rad('10:00:00', s(S.vacation), s(S.vacation, 'Fra kl. 12'), { dato: TIR, aktor: 1 }),
    ]
    /** Dagene planen skriver eller fjerner som celler, og dagene den nye serien ikke skal skrive på. */
    const skrevet = () => {
      const { plan } = t.lagret[0]!
      return { celler: plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter?.note ?? null])), utelat: plan.endringer.flatMap((e) => e.serier.flatMap((x) => x.utelat)) }
    }
    oppsett(ferie)
    await apne(MAN)
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const f = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    expect(tekst(f)).toMatch(/1 dag har nyere registreringer eller endringer som ikke er en del av det du gjenoppretter:1\. des\.Klokkeslett eller merknad endret senere/)
    expect((within(f).getByRole('radio', { name: 'Behold nyere registreringer som unntak i perioden' }) as HTMLInputElement).checked).toBe(true)
    expect(tekst(f)).toMatch(/Får ferie: 3\.–4\. des\.(?!\.)/)
    expect(tekst(f)).not.toMatch(/Får klokkeslettet og merknaden fra da/)
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'behold' })
    // Tirsdagen røres ikke: den skrives ikke som celle, og serien skriver ikke på den.
    expect(skrevet()).toEqual({ celler: [], utelat: [TIR] })
    cleanup()

    t.lagret = []
    oppsett(ferie)
    await apne(MAN)
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const g = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    await userEvent.click(within(g).getByRole('radio', { name: 'Erstatt nyere registreringer' }))
    expect(tekst(g)).toMatch(/Får klokkeslettet og merknaden fra da: 1\. des\./)
    await userEvent.click(within(g).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'erstatt' })
    expect(skrevet()).toEqual({ celler: [[TIR, null]], utelat: [] })
  })

  it('sier fra når ingenting står igjen å gjenopprette med de nyere registreringene beholdt, og lagrer ikke før «Erstatt» er valgt', async () => {
    // Ferie hele uka før denne (dag for dag, som alt før i dag); senere får onsdagen Hjemmekontor. Det er det eneste som skiller.
    const FORRIGE = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'] as const
    oppsett([...FORRIGE.map((dato) => rad('08:00:00', undefined, s(S.vacation), { dato })), rad('09:00:00', s(S.vacation), s(S.homeOffice), { dato: FORRIGE[2], aktor: 1 })])
    await apne(FORRIGE[0])
    await velg(/^Ferie 16\.–20\. nov\./)
    const f = vindu('Gjenopprett ferie 16.–20. nov.?')
    expect(tekst(f)).toMatch(/1 dag har nyere registreringer eller endringer som ikke er en del av det du gjenoppretter:18\. nov\.Hjemmekontor/)
    expect(tekst(f)).toMatch(/Når de nyere registreringene beholdes, er det ingenting å gjenopprette\./)
    expect((within(f).getByRole('button', { name: 'Gjenopprett' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(within(f).getByRole('radio', { name: 'Erstatt nyere registreringer' }))
    expect(tekst(f)).not.toMatch(/ingenting å gjenopprette/)
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.lagret).toHaveLength(1)
    expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'erstatt' })
  })

  it('en vakt som er gått til en kollega, tas ikke tilbake uten «Bekreft overtakelse»', async () => {
    // Kari hadde Vakt 1; i den samme handlingen gikk den til Per (f4).
    oppsett([rad('08:00:00', undefined, s(S.duty1)), rad('09:00:00', s(S.duty1), undefined, { aktor: 1 }), rad('09:00:00', undefined, s(S.duty1), { medarbeider: 'f4', aktor: 1 })])
    await apne()
    expect(tekst(rader()[0]!)).toMatch(/Fjernet av deg\. Vakten gikk til Per Hansen.*Vaktovertakelse/)
    await velg(/^Vakt 1/)
    await userEvent.click(within(vindu('Gjenopprett tidligere status?')).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    // Ingenting er lagret: overtakelsen bekreftes særskilt.
    expect(t.lagret).toEqual([])
    await userEvent.click(within(vindu('Bekreft overtakelse')).getByRole('button', { name: /^Bekreft overtakelse/ }))
    await ferdig()
    expect(t.lagret).toHaveLength(1)
    expect(t.lagret[0]!.plan.valg).toMatchObject({ overtakelse: 'bekreft' })
    expect(t.lagret[0]!.plan.overtakelser.map((o) => [o.fra, o.dato])).toEqual([['f4', TIR]])
  })

  it('lagrer ingenting når kalenderen er endret i mellomtiden: historikken hentes på nytt, og forhåndsvisningen sier fra', async () => {
    oppsett(toHendelser())
    await apne()
    await velg(/^Hjemmekontor/)
    t.svar = [{ utfall: 'foreldet', plan: null as unknown as Periodeplan }]
    await userEvent.click(within(vindu('Gjenopprett tidligere status?')).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(t.oppslag).toHaveLength(2)
    const f = vindu('Gjenopprett tidligere status?')
    expect(within(f).getByRole('status').textContent).toMatch(/Kalenderen er endret mens du så på dette\. Se over forhåndsvisningen på nytt\./)
    // En avvisning fra databasen står i vinduet, og ingenting lukkes.
    t.svar = [{ utfall: 'avvist', melding: 'Du har ikke tilgang til å endre denne dagen.' }]
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    expect(within(vindu('Gjenopprett tidligere status?')).getByRole('alert').textContent).toBe('Du har ikke tilgang til å endre denne dagen.')
  })

  it('viser historikken, men gjenoppretter ikke, der periodeendringene ikke er slått på', async () => {
    t.aktiv = false
    oppsett(toHendelser())
    await apne()
    await velg(/^Hjemmekontor/)
    const f = vindu('Gjenopprett tidligere status?')
    expect(tekst(f)).toContain('Gjenoppretting er ikke slått på i dette fagmiljøet ennå.')
    expect((within(f).getByRole('button', { name: 'Gjenopprett' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('den samlede endringshistorikken (#957 §4)', () => {
  const side = (rader: Loggrad[], ekstra: Partial<Endringshistorikk> = {}): Endringshistorikk => ({ ...(TOMT as Pick<Historikkdata, 'serier' | 'publiseringer' | 'gjenopprettinger'>), rader, aktorer: AKTORER, klFra: '', klTil: '', ...ekstra })
  /** Kari la inn Ferie på tirsdagen; Ola fjernet den, og gjenopprettet den to minutter senere. Per fikk Hjemmekontor av Ola. */
  const blandet = () =>
    side(
      [
        rad('08:00:00', undefined, s(S.vacation)),
        rad('09:00:00', s(S.vacation), undefined, { aktor: 1 }),
        rad('09:05:00', undefined, s(S.vacation), { aktor: 1 }),
        rad('10:00:00', undefined, s(S.homeOffice), { medarbeider: 'f4', dato: ONS, aktor: 1 }),
      ],
      { gjenopprettinger: [{ medarbeider: 'f1', kl: kl('09:05:00'), omfang: 'dag', fra: TIR, til: TIR, tilstand: kl('08:00:00') }] },
    )
  const linjer = () => [...vindu('Endringshistorikk').querySelectorAll('.kalenderhistorikk__liste > .kalenderhistorikk__rad')].map(tekst)
  async function apne() {
    oppsett(toHendelser())
    vis()
    await userEvent.click(screen.getByRole('button', { name: 'Endringshistorikk' }))
    await ferdig()
  }

  it('åpner med de siste sju dagene i fagmiljøets tidssone, og skiller når endringen ble gjort fra datoene den gjelder', async () => {
    t.sider = [blandet()]
    await apne()
    // 18.–24. november 2026 i Oslo (UTC+1): fra midnatt den første dagen til midnatt etter den siste.
    expect(t.sok).toEqual([{ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z' }])
    const o = vindu('Endringshistorikk')
    expect(within(o).getByRole('group', { name: 'Utført (når endringen ble gjort)' })).toBeTruthy()
    expect(within(o).getByRole('group', { name: 'Gjelder datoene (i kalenderen)' })).toBeTruthy()
    expect((within(o).getByLabelText('Utført fra og med') as HTMLInputElement).value).toBe('2026-11-18')
    expect((within(o).getByLabelText('Utført til og med') as HTMLInputElement).value).toBe(I_DAG)
    expect(within(o).getByRole('status').textContent).toBe('4 endringer')
    expect(linjer()).toEqual([
      'Per HansenOpprettetingen registrering → ble HjemmekontorGjelder 2. des.Vis historikkUtført 23. nov. 2026, 11:00, av deg',
      'Kari PrøvesenGjenopprettetingen registrering → ble FerieGjelder 1. des.Vis historikkUtført 23. nov. 2026, 10:05, av deg',
      'Kari PrøvesenSlettetFerie → ble ingen registreringGjelder 1. des.Vis historikkUtført 23. nov. 2026, 10:00, av deg',
      'Kari PrøvesenOpprettetingen registrering → ble FerieGjelder 1. des.Vis historikkUtført 23. nov. 2026, 09:00, av Kari Prøvesen selv',
    ])
  })

  it('lar databasen søke på tidsrom, medarbeider og datoer; hvem, hva og endring filtreres i det som er hentet', async () => {
    t.sider = [blandet()]
    await apne()
    const o = vindu('Endringshistorikk')
    // Medarbeideren og datoene endringen gjelder: et nytt søk i databasen.
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Medarbeider' }), 'Kari Prøvesen')
    await ferdig()
    expect(t.sok.at(-1)).toEqual({ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z', medarbeidere: ['f1'] })
    fireEvent.change(within(o).getByLabelText('Gjelder fra og med'), { target: { value: MAN } })
    fireEvent.change(within(o).getByLabelText('Gjelder til og med'), { target: { value: FRE } })
    await ferdig()
    expect(t.sok.at(-1)).toMatchObject({ medarbeidere: ['f1'], dato_fra: MAN, dato_til: FRE })
    // Tidsrommet endringene ble gjort i: fra en tidligere dato.
    fireEvent.change(within(o).getByLabelText('Utført fra og med'), { target: { value: '2026-11-01' } })
    await ferdig()
    expect(t.sok.at(-1)).toMatchObject({ kl_fra: '2026-10-31T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z' })
    const antallSok = t.sok.length

    // Resten filtreres i det som er hentet, uten nye kall.
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Endring' }), 'Gjenopprettet')
    expect(linjer()).toHaveLength(1)
    expect(linjer()[0]).toMatch(/^Kari PrøvesenGjenopprettet/)
    expect(within(o).getByRole('status').textContent).toBe('1 endring (4 uten filtrene her)')
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Endring' }), 'Alle endringer')
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Utført av' }), 'Kari Prøvesen')
    expect(linjer()).toHaveLength(1)
    expect(linjer()[0]).toMatch(/av Kari Prøvesen selv$/)
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Utført av' }), 'Alle')
    await userEvent.selectOptions(within(o).getByRole('combobox', { name: 'Hva' }), 'Vakter')
    expect(linjer()).toEqual([])
    expect(tekst(o)).toContain('Ingen endringer passer filtrene.')
    expect(t.sok).toHaveLength(antallSok)

    // «Nullstill filtrene» går tilbake til de siste sju dagene.
    await userEvent.click(within(o).getByRole('button', { name: 'Nullstill filtrene' }))
    await ferdig()
    expect(t.sok.at(-1)).toEqual({ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z' })
    expect(linjer()).toHaveLength(4)
  })

  it('henter lenger tilbake i biter på høyst 92 døgn, og videre med «Vis eldre endringer»', async () => {
    const [a, b, c, e] = blandet().rader as [Loggrad, Loggrad, Loggrad, Loggrad]
    // Det første svaret er kuttet på hele handlinger; resten kommer i det neste.
    t.sider = [side([e, c], { neste: kl('09:05:00') }), side([b, a])]
    await apne()
    const o = vindu('Endringshistorikk')
    expect(linjer()).toHaveLength(2)
    expect(within(o).getByRole('status').textContent).toBe('2 endringer, hentet tilbake til 23. nov. 2026, 10:05')
    await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
    await ferdig()
    expect(t.sok.at(-1)).toEqual({ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: new Date(kl('09:05:00')).toISOString() })
    expect(linjer()).toHaveLength(4)
    expect(within(o).queryByRole('button', { name: 'Vis eldre endringer' })).toBeNull()

    // Et år tilbake: søket deles i biter, og tomme tidsrom hoppes over til noe er funnet.
    t.sok = []
    t.sider = [side([]), side([]), side([a])]
    fireEvent.change(within(o).getByLabelText('Utført fra og med'), { target: { value: '2025-11-24' } })
    await ferdig()
    const dogn = (x: Historikksok) => (Date.parse(x.kl_til) - Date.parse(x.kl_fra)) / 86_400_000
    expect(t.sok.map(dogn)).toEqual([92, 92, 92])
    expect(t.sok[1]!.kl_til).toBe(t.sok[0]!.kl_fra)
    expect(linjer()).toHaveLength(1)
    expect(within(o).getByRole('button', { name: 'Vis eldre endringer' })).toBeTruthy()
  })

  it('åpner historikken for registreringen fra en rad, og går tilbake med filtrene i behold', async () => {
    t.sider = [blandet()]
    await apne()
    await userEvent.selectOptions(within(vindu('Endringshistorikk')).getByRole('combobox', { name: 'Endring' }), 'Gjenopprettet')
    await userEvent.click(within(vindu('Endringshistorikk')).getByRole('button', { name: 'Vis historikk for Kari Prøvesen, 1. des.' }))
    await ferdig()
    expect(t.oppslag).toEqual([`test f1 ${TIR} ${TIR}`])
    await userEvent.click(within(vindu('Historikk')).getByRole('button', { name: 'Tilbake til endringshistorikken' }))
    expect(screen.queryByRole('dialog', { name: 'Historikk' })).toBeNull()
    expect((within(vindu('Endringshistorikk')).getByRole('combobox', { name: 'Endring' }) as HTMLSelectElement).value).toBe('gjenopprettet')
  })
})
