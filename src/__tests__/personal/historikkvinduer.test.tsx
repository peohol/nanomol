// @vitest-environment jsdom
/**
 * Vinduene for endringshistorikken (#957, docs/personal.md §8.7) rendret mot
 * en enkel fake av kalenderkonteksten: inngangene («Vis historikk» i
 * statusboblen og «Endringshistorikk» blant filtrene) etter rollen,
 * historikken for én registrering, forhåndsvisningen av en gjenoppretting og
 * den samlede oversikten med filtrene, også endringene av de felles
 * aktivitetene i den (#957 §4 og §8, docs/personal-aktiviteter.md §15).
 *
 * Historikken regnes av den ekte `@delt/personal/historikk` og planen av den
 * ekte `planleggPeriode`; bare kallene mot databasen og lagringen er byttet
 * ut. Gjenopprettingen mot databasen er prøvd i endringshistorikk.db.test.ts
 * og aktivitetshistorikk.db.test.ts, og hele veien i nettleseren i
 * qa/personalendringshistorikk.ts og qa/personalaktivitetshistorikk.ts. Bare
 * syntetiske medarbeidere (`fixtures.ts`, `aktivitetsbilder.ts`).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import './hjelp'
import { ADA, foring, KARI, rad as aktivitetsrad, SOSIALT } from './aktivitetsbilder'
import { added, d, makeState } from './fixtures'
import type { Aktivitetsendring } from '@delt/personal/aktivitetshistorikk'
import { STATUS_IDS as S, withCombinations } from '@delt/personal/catalog'
import type { Celletilstand, Historikkdata, Loggrad, Naacelle, Registreringsdata } from '@delt/personal/historikk'
import { planleggPeriode, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import { glemBildet } from '../../oppdatering/bevaring'
import type { Aktivitetsendringer } from '../../personal/aktiviteter/api'
import type { Aktivitetsflate } from '../../personal/aktiviteter/kalender/flate'
import type { Personalgrunnlag } from '../../personal/grunnlag'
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
  /** Svarene på søkene venter på denne når den er satt, så en test kan la noe skje mens et søk er ute. */
  port: null as Promise<void> | null,
  lagret: [] as { plan: Periodeplan; gjenoppretting: unknown }[],
  svar: [] as Lagring[],
  /** Periodeendringene (`personal-gjentakelser`) er på. */
  aktiv: true,
  kladdIder: new Set<string>(),
  /** De felles aktivitetene (`personal-aktiviteter`) er på: kalenderen har flaten for dem. */
  aktiviteter: false,
  /** Søkene etter endringer av aktivitetene, og det loggen har: svaret er føringene i tidsrommet. */
  aktivitetssok: [] as { klFra: string; klTil: string }[],
  aktivitetslogg: { rader: [], revisjoner: {} } as import('../../personal/aktiviteter/api').Aktivitetsendringer,
  /** Feilen lesingen av aktivitetene gir, når den ikke går. */
  aktivitetsfeil: null as null | 'bortfalt' | 'feil',
  /** Oppslagene av historikken for én aktivitet, og gjenopprettingene som er sendt. */
  loggoppslag: [] as string[],
  gjenopprettet: [] as { logg: number; foer: boolean; revisjon: number }[],
  /** Dørklokkene som lytter. */
  klokker: new Set<import('../../gruppechat/dorklokke').Dorklokkevalg>(),
}))

vi.mock('../../personal/kalender/Kalenderdata', async () => {
  const React = await import('react')
  const Kontekst = React.createContext<unknown>(null)
  return { Kontekst, useKalender: () => React.useContext(Kontekst), useKalenderbilde: () => React.useContext(Kontekst) }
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
    const svar = t.sider.length > 1 ? t.sider.shift()! : t.sider[0]!
    return t.port ? t.port.then(() => svar) : Promise.resolve(svar)
  },
}))
vi.mock('../../personal/aktiviteter/api', async (original) => {
  const ekte = await original<typeof import('../../personal/aktiviteter/api')>()
  const { sammenlignKl } = await import('@delt/personal/historikk')
  return {
    ...ekte,
    hentAktivitetsendringer: (_fagmiljo: string, klFra: string, klTil: string) => {
      t.aktivitetssok.push({ klFra, klTil })
      if (t.aktivitetsfeil) return Promise.reject(t.aktivitetsfeil === 'bortfalt' ? new ekte.AktivitetFinnesIkke('Finnes ikke.') : new Error('Nettverket svarer ikke.'))
      return Promise.resolve({ ...t.aktivitetslogg, rader: t.aktivitetslogg.rader.filter((r) => sammenlignKl(r.tid, klFra) >= 0 && sammenlignKl(r.tid, klTil) < 0) })
    },
    hentLogg: (_fagmiljo: string, rot: string) => {
      t.loggoppslag.push(rot)
      return Promise.resolve(t.aktivitetslogg.rader.filter((r) => r.rot === rot))
    },
    gjenopprettAktivitetsversjon: (_fagmiljo: string, v: { logg: number; foer: boolean }, revisjon: number) => {
      t.gjenopprettet.push({ logg: v.logg, foer: v.foer, revisjon })
      return Promise.resolve({ serier: [], logg: 99 })
    },
  }
})
vi.mock('../../auth/okt', async (original) => ({ ...(await original<object>()), useProfil: () => ({ id: 'k-ola' }) }))
vi.mock('../../personal/kalender/klokke', async (original) => ({
  ...(await original<object>()),
  abonnerKalender: (_fagmiljo: string, valg: import('../../gruppechat/dorklokke').Dorklokkevalg) => {
    t.klokker.add(valg)
    return () => t.klokker.delete(valg)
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
const { Aktivitetskontekst } = await import('../../personal/aktiviteter/kalender/flate')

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
  t.aktiviteter = false
  t.aktivitetssok = []
  t.aktivitetslogg = { rader: [], revisjoner: {} }
  t.aktivitetsfeil = null
  t.loggoppslag = []
  t.gjenopprettet = []
  t.klokker.clear()
  flate = { paDag: () => [], apne: vi.fn(), visDag: vi.fn(), vis: vi.fn(), flytt: vi.fn(() => Promise.resolve()), utfort: vi.fn(), endret: vi.fn() }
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

/**
 * Som `oppsett`, med kombinasjonene for OUS Klinisk farmakologi (#1028): en dag kan ha flere registreringer, hver
 * med sin ID. `celler` er det som står nå, i kalenderen og i svaret.
 */
function oppsettFlere(rader: Loggrad[], celler: (Naacelle & { id: string })[], medarbeider = 'f1') {
  const state = makeState()
  t.state = {
    ...state,
    rules: withCombinations(state.rules),
    entries: celler.map((c) => ({ id: c.id, personId: medarbeider, date: c.dato, statusId: c.status, ruleVersion: state.rules.version, ...(c.merknad ? { note: c.merknad } : {}) })),
  }
  t.registrering = { ...TOMT, medarbeider, fra: '2026-10-01', til: '2027-01-31', rader, aktorer: AKTORER, celler }
}

// --- Kalenderkonteksten og inngangene ------------------------------------------------------------

let flyt: ReturnType<typeof useHistorikk>
function Fanger() {
  flyt = useHistorikk()
  return null
}
let klokke = 0
let settKlokke: (n: number) => void = () => {}
/** Aktivitetene i kalenderen, med spioner for det historikken ber den om; bare med funksjonen. */
let flate: Aktivitetsflate
function Fake({ role, meg, children }: { role: Role; meg: string | null; children: ReactNode }) {
  const [endringsklokke, sett] = React.useState(klokke)
  settKlokke = sett
  const verdi = { state: t.state, role, today: I_DAG, meg, fagmiljo: 'test', endringsklokke, notify: () => {} }
  return (
    <Kontekst.Provider value={verdi}>
      <Aktivitetskontekst.Provider value={t.aktiviteter ? flate : null}>{children}</Aktivitetskontekst.Provider>
    </Kontekst.Provider>
  )
}
const React = await import('react')

/** Grunnlaget for fagmiljøet, med de samme medarbeiderne som kalenderen: stillingen avgjør hvem en aktivitet for utvalgte stillinger gjelder. */
function grunnlag(): Personalgrunnlag {
  const { people, categories } = makeState()
  const medarbeidere = people.map((p) => ({ id: p.id, navn: p.name, stilling: p.categoryId, aktiv_fra: '2026-01-01', perioder: [{ fra: '2026-01-01', til: null }] }))
  return { rolle: 'planner', svar: { rolle: 'planner', i_dag: I_DAG, regelsett: [], kategorier: categories, medarbeidere } }
}

function vis({ role = 'planner', meg = 'f2', entry }: { role?: Role; meg?: string | null; entry?: CalendarEntry | undefined } = {}) {
  const onLukk = vi.fn()
  render(
    <Fake role={role} meg={meg}>
      <PeriodeflytProvider>
        <HistorikkProvider grunnlag={grunnlag()}>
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
    expect(plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter[0]?.statusId ?? null, c.etter[0]?.note ?? null]))).toEqual([[TIR, S.homeOffice, null]])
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
      return { celler: plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter[0]?.note ?? null])), utelat: plan.endringer.flatMap((e) => e.serier.flatMap((x) => x.utelat)) }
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

  it('en dag som nå har en status fra en felles aktivitet, utelates uten spørsmål, og forhåndsvisningen sier hvilken (#1154, A-REV-14)', async () => {
    /** Ferie hele uka; dagene fjernes en time senere, og torsdagen får Borte fra en felles aktivitet. */
    const medAktivitet = (fjernet: string[]) => {
      oppsett([
        ...UKE.map((dato) => rad('08:00:00', undefined, s(S.vacation), { dato })),
        ...fjernet.map((dato) => rad('09:00:00', s(S.vacation), undefined, { dato })),
        rad('10:00:00', undefined, s(S.away, 'Fagdag'), { dato: TOR, opphav: 'aktivitet' }),
      ])
      const forekomst = `r1:${TOR}`
      t.state = { ...t.state, entries: t.state.entries.map((e) => (e.date === TOR ? { ...e, activity: forekomst } : e)) }
      t.registrering = { ...t.registrering, celler: t.registrering.celler.map((c) => (c.dato === TOR ? { ...c, aktivitet: forekomst } : c)) }
    }
    medAktivitet([TOR, FRE])
    await apne(MAN)
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const f = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    // Statusen fra aktiviteten er ikke et valg: det spørres ikke om «Behold» eller «Erstatt».
    expect(within(f).queryByRole('radio')).toBeNull()
    expect(tekst(f)).toMatch(/Får ferie: 4\. des\.(?!\.)/)
    expect(tekst(f)).toMatch(/3\. des\. har en status fra en felles aktivitet og er ikke med i gjenopprettingen\. Statusen fjernes eller erstattes ikke her; medarbeideren kan slå den av for seg i statusboblen\./)
    expect(tekst(f)).not.toMatch(/ingenting annet å gjenopprette/)
    await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
    await ferdig()
    const { plan } = t.lagret[0]!
    expect(plan.gjenoppretting).toMatchObject({ faar: [FRE], aktivitet: [TOR] })
    // Torsdagen skrives ikke som celle, og serien skriver ikke på den.
    expect(plan.endringer.flatMap((e) => e.celler.map((c) => c.date))).not.toContain(TOR)
    expect(plan.endringer.flatMap((e) => e.serier.flatMap((x) => x.utelat))).toEqual([TOR])
    cleanup()

    // Bare dagen med aktiviteten skiller: det er ingenting å gjenopprette, og knappen er av.
    t.lagret = []
    medAktivitet([TOR])
    await apne(MAN)
    await velg(/^Ferie 30\. nov\.–4\. des\./)
    const g = vindu('Gjenopprett ferie 30. nov.–4. des.?')
    expect(tekst(g)).toMatch(/3\. des\. har en status fra en felles aktivitet og er ikke med i gjenopprettingen\..+Det er ingenting annet å gjenopprette\./)
    expect(tekst(g)).not.toMatch(/Får ferie/)
    expect((within(g).getByRole('button', { name: 'Gjenopprett' }) as HTMLButtonElement).disabled).toBe(true)
    expect(t.lagret).toEqual([])
  })

  describe('en dag med flere registreringer (#1028, #1107)', () => {
    /** Opplæring endret til Hjemmekontor; senere er Forskning lagt til ved siden av. */
    const medForskning = () =>
      oppsettFlere(
        [rad('08:00:00', undefined, s(S.training), { oppforing: 'o1' }), rad('09:00:00', s(S.training), s(S.homeOffice), { oppforing: 'o2', aktor: 1 }), rad('10:00:00', undefined, s(S.research), { oppforing: 'o3', aktor: 1 })],
        [
          { dato: TIR, status: S.homeOffice, id: 'o2' },
          { dato: TIR, status: S.research, id: 'o3' },
        ],
      )
    const apneFor = async (oppforing: string, dato = TIR) => {
      vis()
      act(() => flyt.apne('f1', dato, oppforing))
      await ferdig()
    }

    it('en annen registrering samme dag som måtte gå ut, står som konflikt, og ingenting erstattes uten valget', async () => {
      medForskning()
      await apneFor('o2')
      await velg(/^Opplæring/)
      const f = vindu('Gjenopprett tidligere status?')
      expect(tekst(f)).toMatch(/Hjemmekontor→blirOpplæring/)
      // Forskning kan ikke stå sammen med Opplæring: den nevnes, og «Behold» er valgt.
      expect(tekst(f)).toMatch(/1 dag har nyere registreringer eller endringer som ikke er en del av det du gjenoppretter:1\. des\.Forskning/)
      expect((within(f).getByRole('radio', { name: 'Behold nyere registreringer' }) as HTMLInputElement).checked).toBe(true)
      expect(tekst(f)).toMatch(/ingenting å gjenopprette\. Velg «Erstatt nyere registreringer» for å gjenopprette likevel\./)
      expect((within(f).getByRole('button', { name: 'Gjenopprett' }) as HTMLButtonElement).disabled).toBe(true)
      expect(t.lagret).toEqual([])

      await userEvent.click(within(f).getByRole('radio', { name: 'Erstatt nyere registreringer' }))
      expect(tekst(f)).not.toMatch(/ingenting å gjenopprette/)
      await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
      await ferdig()
      expect(t.lagret).toHaveLength(1)
      expect(t.lagret[0]!.plan.valg).toMatchObject({ andre: 'erstatt' })
      expect(t.lagret[0]!.plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter.map((x) => x.statusId)]))).toEqual([[TIR, [S.training]]])
    })

    it('en registrering som kan stå sammen med den gjenopprettede, står urørt og uten spørsmål', async () => {
      // Forskning endret til Hjemmekontor; senere er et møte lagt til. Forskning og Møte kan stå sammen.
      oppsettFlere(
        [rad('08:00:00', undefined, s(S.research), { oppforing: 'o1' }), rad('09:00:00', s(S.research), s(S.homeOffice), { oppforing: 'o2', aktor: 1 }), rad('10:00:00', undefined, s(S.meeting, 'Fagmøte'), { oppforing: 'o3', aktor: 1 })],
        [
          { dato: TIR, status: S.homeOffice, id: 'o2' },
          { dato: TIR, status: S.meeting, merknad: 'Fagmøte', id: 'o3' },
        ],
      )
      await apneFor('o2')
      await velg(/^Forskning/)
      const f = vindu('Gjenopprett tidligere status?')
      expect(within(f).queryByRole('radio')).toBeNull()
      expect(tekst(f)).not.toMatch(/nyere registreringer/)
      await userEvent.click(within(f).getByRole('button', { name: 'Gjenopprett' }))
      await ferdig()
      expect(t.lagret[0]!.plan.endringer.flatMap((e) => e.celler.map((c) => [c.date, c.etter.map((x) => x.statusId).sort()]))).toEqual([[TIR, [S.research, S.meeting].sort()]])
    })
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
    // Grensen gis videre som databasen ga den.
    expect(t.sok.at(-1)).toEqual({ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: kl('09:05:00') })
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

  it('beholder de eldre endringene som er hentet fram, når kalenderen endres: lista hentes på nytt like langt tilbake', async () => {
    const [a, b, c, e] = blandet().rader as [Loggrad, Loggrad, Loggrad, Loggrad]
    // Tre sider: den nyeste endringen, de to fra Ola, og den eldste.
    t.sider = [side([e], { neste: kl('10:00:00') }), side([c, b], { neste: kl('09:00:00') }), side([a])]
    await apne()
    const o = vindu('Endringshistorikk')
    await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
    await ferdig()
    expect(within(o).getByRole('status').textContent).toBe('3 endringer, hentet tilbake til 23. nov. 2026, 10:00')

    // En kollega legger inn noe mens vinduet står åpent: den nye raden kommer øverst, og de eldre står.
    const ny = rad('11:00:00', undefined, s(S.vacation), { medarbeider: 'f4', dato: FRE, aktor: 1 })
    t.sok = []
    t.sider = [side([ny, e], { neste: kl('10:00:00') }), side([c, b])]
    act(() => settKlokke(++klokke))
    await ferdig()
    // Hentet fra grensen for det som alt var hentet, slik databasen ga den, og side for side fram til nå.
    expect(t.sok).toEqual([
      { kl_fra: kl('09:00:00'), kl_til: '2026-11-24T23:00:00.000Z' },
      { kl_fra: kl('09:00:00'), kl_til: kl('10:00:00') },
    ])
    expect(linjer()).toHaveLength(4)
    expect(linjer()[0]).toMatch(/^Per HansenOpprettetingen registrering → ble Ferie/)
    expect(within(o).getByRole('status').textContent).toBe('4 endringer, hentet tilbake til 23. nov. 2026, 10:00')

    // «Vis eldre endringer» fortsetter fra det samme stedet som før.
    t.sider = [side([a])]
    await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
    await ferdig()
    expect(t.sok.at(-1)).toEqual({ kl_fra: '2026-11-17T23:00:00.000Z', kl_til: kl('09:00:00') })
    expect(linjer()).toHaveLength(5)
    expect(within(o).queryByRole('button', { name: 'Vis eldre endringer' })).toBeNull()

    // Alt er hentet: da hentes hele tidsrommet på nytt, også når databasen gir det i flere sider.
    t.sok = []
    t.sider = [side([ny, e], { neste: kl('10:00:00') }), side([c, b, a])]
    act(() => settKlokke(++klokke))
    await ferdig()
    expect(t.sok).toEqual([
      { kl_fra: '2026-11-17T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z' },
      { kl_fra: '2026-11-17T23:00:00.000Z', kl_til: kl('10:00:00') },
    ])
    expect(linjer()).toHaveLength(5)
    expect(within(o).queryByRole('button', { name: 'Vis eldre endringer' })).toBeNull()
  })

  it('viser de eldre endringene også når kalenderen endres mens de hentes, og henter så det nye (#1110, A2H-05)', async () => {
    const [a, b, c, e] = blandet().rader as [Loggrad, Loggrad, Loggrad, Loggrad]
    t.sider = [side([e], { neste: kl('10:00:00') }), side([c, b], { neste: kl('09:00:00') }), side([a])]
    await apne()
    const o = vindu('Endringshistorikk')
    expect(linjer()).toHaveLength(1)

    // Svaret på «Vis eldre endringer» er ute når en kollega endrer noe i kalenderen.
    let slipp = () => {}
    t.port = new Promise<void>((r) => (slipp = r))
    t.sok = []
    await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
    act(() => settKlokke(++klokke))
    // Ingen ny henting ennå: den ville forkastet svaret brukeren venter på.
    expect(t.sok).toHaveLength(1)
    const ny = rad('11:00:00', undefined, s(S.vacation), { medarbeider: 'f4', dato: FRE, aktor: 1 })
    t.port = null
    t.sider = [side([ny, e], { neste: kl('10:00:00') }), side([c, b])]
    await act(async () => slipp())
    // Side 2 er vist, og så er alt hentet på nytt like langt tilbake, med den nye endringen øverst.
    await ferdig()
    expect(t.sok.slice(1)).toEqual([
      { kl_fra: kl('09:00:00'), kl_til: '2026-11-24T23:00:00.000Z' },
      { kl_fra: kl('09:00:00'), kl_til: kl('10:00:00') },
    ])
    expect(linjer()).toHaveLength(4)
    expect(linjer()[0]).toMatch(/^Per HansenOpprettetingen registrering → ble Ferie/)
    expect(within(o).getByRole('status').textContent).toBe('4 endringer, hentet tilbake til 23. nov. 2026, 10:00')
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

  describe('med de felles aktivitetene (#957 §4 og §8)', () => {
    const KARI_F1 = { ...KARI, medarbeider: 'f1' }
    const OLA = { id: 'k-ola', navn: 'Ola Testmann', medarbeider: 'f2' }
    const FAGMOTE = [aktivitetsrad()]
    const FAGRAD = [aktivitetsrad({ tittel: 'Fagråd' })]
    /** Tre dager fra fredagen, bare for overlegene, eid av en lokal administrator som ikke er medarbeider. */
    const JULEBORD = [
      aktivitetsrad({ id: 's9', rot: 'r2', kategori: SOSIALT, tittel: 'Julebord', regel: null, start: FRE, dager: 3, malgruppe: { type: 'stillinger', stillinger: ['overlege'] }, eier: { id: ADA.id }, opprettet_av: { id: ADA.id } }),
    ]
    const endring = (rot: string, ...a: Parameters<typeof foring>): Aktivitetsendring => ({ ...foring(...a), rot })
    /** Kari opprettet fagmøtet, Ada julebordet, og den innloggede (Ola) ga fagmøtet et nytt navn. */
    const logg = (): Aktivitetsendringer => ({
      rader: [
        endring('r1', kl('08:30:00'), [], FAGMOTE, { aktor: KARI_F1 }),
        endring('r2', kl('09:30:00'), [], JULEBORD, { aktor: ADA }),
        endring('r1', kl('10:30:00'), FAGMOTE, FAGRAD, { aktor: OLA }),
      ],
      revisjoner: { r1: 7, r2: 2 },
    })
    const UKA = { klFra: '2026-11-17T23:00:00.000Z', klTil: '2026-11-24T23:00:00.000Z' }
    async function apneMed(aktiviteter = logg()) {
      t.aktiviteter = true
      t.aktivitetslogg = aktiviteter
      t.sider = [blandet()]
      await apne()
      return vindu('Endringshistorikk')
    }
    const velg = (o: HTMLElement, filter: string, valg: string) => userEvent.selectOptions(within(o).getByRole('combobox', { name: filter }), valg)
    const valgene = (o: HTMLElement, filter: string) => [...(within(o).getByRole('combobox', { name: filter }) as HTMLSelectElement).options].map((x) => x.textContent)
    /** Aktivitetene i lista, med navnet de har i raden. */
    const aktiviteter = () => [...vindu('Endringshistorikk').querySelectorAll('.kalenderhistorikk__liste > [data-aktivitet] strong')].map((e) => e.textContent)
    /** Dørklokken ringer for aktivitetene, og ringingene samles før det hentes. */
    const ring = () =>
      act(async () => {
        for (const k of t.klokker) k.vedRinging(null, { slag: 'aktiviteter' })
        await new Promise((r) => setTimeout(r, 300))
      })

    it('står i den samme lista som statusene, etter når endringen ble gjort, med hva som ble endret, datoene det gjelder og hvem', async () => {
      const o = await apneMed()
      // Hentet for det samme tidsrommet som statusene, uten noe før vinduet åpnes.
      expect(t.aktivitetssok).toEqual([UKA])
      expect(within(o).getByRole('status').textContent).toBe('7 endringer')
      const l = linjer()
      expect(l[0]).toBe('FagrådAktivitetEndretTittel: «Fagmøte» → «Fagråd».Gjelder fra 4. jan. 2027Vis historikkUtført 23. nov. 2026, 11:30, av deg')
      expect(l[1]).toMatch(/^Per HansenOpprettet/)
      expect(l[2]).toMatch(/^JulebordAktivitetOpprettet.+Gjelder 4\.–6\. des\.Vis historikkUtført 23\. nov\. 2026, 10:30, av Ada Admin$/)
      expect(l[3]).toMatch(/^Kari PrøvesenGjenopprettet/)
      expect(l[4]).toMatch(/^Kari PrøvesenSlettet/)
      expect(l[5]).toMatch(/^FagmøteAktivitetOpprettet.+Gjelder fra 4\. jan\. 2027Vis historikkUtført 23\. nov\. 2026, 09:30, av Kari Prøvesen$/)
      expect(l[6]).toMatch(/^Kari PrøvesenOpprettet/)
      // Endres en aktivitet mens vinduet står åpent, hentes lista på nytt.
      await ring()
      expect(t.aktivitetssok).toEqual([UKA, UKA])
      expect(t.sok).toHaveLength(2)
    })

    it('følger de samme filtrene: hva, endring, hvem som gjorde den, medarbeideren i målgruppen og datoene den gjelder', async () => {
      const o = await apneMed()
      expect(valgene(o, 'Hva')).toEqual(['Statuser, vakter og aktiviteter', 'Statuser', 'Vakter', 'Aktiviteter', 'Statuser fra aktiviteter'])
      await velg(o, 'Hva', 'Statuser')
      expect(aktiviteter()).toEqual([])
      expect(linjer()).toHaveLength(4)
      await velg(o, 'Hva', 'Aktiviteter')
      expect(aktiviteter()).toEqual(['Fagråd', 'Julebord', 'Fagmøte'])
      expect(within(o).getByRole('status').textContent).toBe('3 endringer (7 uten filtrene her)')

      await velg(o, 'Endring', 'Opprettet')
      expect(aktiviteter()).toEqual(['Julebord', 'Fagmøte'])
      await velg(o, 'Endring', 'Endret')
      expect(aktiviteter()).toEqual(['Fagråd'])
      await velg(o, 'Endring', 'Alle endringer')

      // Den samme personen i «Utført av», enten hen endret en status eller en aktivitet.
      expect(valgene(o, 'Utført av')).toEqual(['Alle', 'Ada Admin', 'Kari Prøvesen', 'Ola Testmann', 'Automatisk'])
      await velg(o, 'Utført av', 'Kari Prøvesen')
      expect(aktiviteter()).toEqual(['Fagmøte'])
      await velg(o, 'Hva', 'Statuser, vakter og aktiviteter')
      expect(linjer()).toHaveLength(2)
      await velg(o, 'Utført av', 'Ada Admin')
      expect(linjer()).toHaveLength(1)
      await velg(o, 'Utført av', 'Automatisk')
      expect(linjer()).toHaveLength(0)
      await velg(o, 'Utført av', 'Alle')
      await velg(o, 'Hva', 'Aktiviteter')

      // Medarbeideren: aktivitetene hen er i målgruppen for. Per er LIS, Ola overlege; julebordet er for overlegene.
      await velg(o, 'Medarbeider', 'Per Hansen')
      await ferdig()
      expect(aktiviteter()).toEqual(['Fagråd', 'Fagmøte'])
      await velg(o, 'Medarbeider', 'Ola Testmann')
      await ferdig()
      expect(aktiviteter()).toEqual(['Fagråd', 'Julebord', 'Fagmøte'])
      await velg(o, 'Medarbeider', 'Alle')
      await ferdig()

      // Datoene endringen gjelder: julebordet 4.–6. desember, fagmøtet hver mandag fra 4. januar og uten slutt.
      fireEvent.change(within(o).getByLabelText('Gjelder fra og med'), { target: { value: '2026-12-05' } })
      fireEvent.change(within(o).getByLabelText('Gjelder til og med'), { target: { value: '2026-12-05' } })
      await ferdig()
      expect(aktiviteter()).toEqual(['Julebord'])
      fireEvent.change(within(o).getByLabelText('Gjelder til og med'), { target: { value: '' } })
      fireEvent.change(within(o).getByLabelText('Gjelder fra og med'), { target: { value: '2027-06-01' } })
      await ferdig()
      expect(aktiviteter()).toEqual(['Fagråd', 'Fagmøte'])
      // Søket etter aktivitetene er bare tidsrommet endringene ble gjort i; resten filtreres i det som er hentet.
      expect(new Set(t.aktivitetssok.map((x) => JSON.stringify(x)))).toEqual(new Set([JSON.stringify(UKA)]))
    })

    it('uten aktivitetene i fagmiljøet hentes de ikke, og de er ikke et valg; nektes lesingen, vises statusene som før', async () => {
      t.sider = [blandet()]
      t.aktivitetslogg = logg()
      await apne()
      expect(t.aktivitetssok).toEqual([])
      expect(valgene(vindu('Endringshistorikk'), 'Hva')).toEqual(['Statuser, vakter og aktiviteter', 'Statuser', 'Vakter', 'Statuser fra aktiviteter'])
      expect(linjer()).toHaveLength(4)
      cleanup()

      // Aktivitetene er slått av eller medlemskapet er borte mens kalenderen står åpen: ingen aktiviteter, ingen feil.
      t.aktivitetsfeil = 'bortfalt'
      const o = await apneMed()
      expect(t.aktivitetssok).toHaveLength(1)
      expect(within(o).queryByRole('alert')).toBeNull()
      expect(linjer()).toHaveLength(4)
      cleanup()

      // En annen feil skjules ikke: lista ville vært ufullstendig uten at det syntes.
      t.aktivitetsfeil = 'feil'
      expect(tekst(within(await apneMed()).getByRole('alert'))).toBe('Endringshistorikken kunne ikke hentes. Nettverket svarer ikke.Prøv igjen')
      t.aktivitetsfeil = null
      await userEvent.click(within(vindu('Endringshistorikk')).getByRole('button', { name: 'Prøv igjen' }))
      await ferdig()
      expect(linjer()).toHaveLength(7)
    })

    it('åpner historikken for aktiviteten fra en rad; en gjenoppretting derfra står i kalenderens angreliste og lukker begge vinduene', async () => {
      const o = await apneMed()
      await velg(o, 'Hva', 'Aktiviteter')
      await userEvent.click(within(o).getByRole('button', { name: 'Vis historikk for aktiviteten Fagråd' }))
      const historikk = await screen.findByRole('dialog', { name: /^Historikk/ })
      expect(t.loggoppslag).toEqual(['r1'])
      const [naa, opprettet] = [...historikk.querySelectorAll<HTMLElement>('.kalenderhistorikk__liste > li')] as [HTMLElement, HTMLElement]
      expect(within(naa).getByText('Slik den står nå')).toBeTruthy()
      expect(within(naa).getByText('Endret av deg')).toBeTruthy()
      expect(within(opprettet).getByText('Opprettet av Kari Prøvesen')).toBeTruthy()
      // Oversikten står under med filtrene i behold.
      expect((within(vindu('Endringshistorikk')).getByRole('combobox', { name: 'Hva' }) as HTMLSelectElement).value).toBe('aktivitet')

      await userEvent.click(within(opprettet).getByRole('button', { name: /^Gjenopprett Fagmøte slik/ }))
      const forhandsvisning = await screen.findByRole('dialog', { name: 'Gjenopprett aktiviteten?' })
      expect(within(forhandsvisning).getByText('Tittel: «Fagråd» → «Fagmøte».')).toBeTruthy()
      await userEvent.click(within(forhandsvisning).getByRole('button', { name: 'Gjenopprett' }))
      await ferdig()
      // Med revisjonen aktiviteten har nå, så databasen avviser gjenopprettingen om den er endret imens.
      expect(t.gjenopprettet).toEqual([{ logg: t.aktivitetslogg.rader[0]!.id, foer: false, revisjon: 7 }])
      expect(flate.utfort).toHaveBeenCalledWith({ serier: [], logg: 99 }, 'Gjenopprettet «Fagmøte»', 'Fagmøte er gjenopprettet.')
      expect(flate.endret).toHaveBeenCalledTimes(1)
      // Kalenderen viser resultatet med meldingen og «Angre»: ingen vinduer står igjen.
      expect(screen.queryByRole('dialog')).toBeNull()
      // Oversikten åpner uten historikken neste gang.
      await userEvent.click(screen.getByRole('button', { name: 'Endringshistorikk' }))
      await ferdig()
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
    })

    it('lar historikken for en aktivitet stå når lista hentes på nytt, også når aktiviteten bare er blant de eldre endringene', async () => {
      const [a, b, c, e] = blandet().rader as [Loggrad, Loggrad, Loggrad, Loggrad]
      // Julebordet fikk et nytt navn. Begge endringene av det er eldre enn grensen for den første siden med statuser.
      const JULEFEST = [{ ...JULEBORD[0]!, tittel: 'Julefest' }]
      const loggen: Aktivitetsendringer = { rader: [...logg().rader, endring('r2', kl('09:40:00'), JULEBORD, JULEFEST, { aktor: ADA })], revisjoner: { r1: 7, r2: 2 } }
      const sider = () => [side([e], { neste: kl('10:00:00') }), side([c, b, a])]
      t.aktiviteter = true
      t.aktivitetslogg = loggen
      t.sider = sider()
      await apne()
      const o = vindu('Endringshistorikk')
      expect(aktiviteter()).toEqual(['Fagråd'])
      await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
      await ferdig()
      expect(aktiviteter()).toEqual(['Fagråd', 'Julefest', 'Julebord', 'Fagmøte'])
      await userEvent.click(within(o).getByRole('button', { name: 'Vis historikk for aktiviteten Julefest' }))
      const historikk = await screen.findByRole('dialog', { name: /^Historikk/ })
      expect(t.loggoppslag).toEqual(['r2'])

      // Noen endrer aktiviteten imens: begge sidene hentes på nytt, og historikken står åpen.
      t.aktivitetslogg = { ...loggen, revisjoner: { r1: 7, r2: 3 } }
      t.sider = sider()
      t.sok = []
      await ring()
      expect(t.sok).toHaveLength(2)
      expect(aktiviteter()).toEqual(['Fagråd', 'Julefest', 'Julebord', 'Fagmøte'])
      expect(screen.getByRole('dialog', { name: /^Historikk/ })).toBe(historikk)

      // En gjenoppretting derfra sendes med revisjonen aktiviteten har nå.
      const opprettet = [...historikk.querySelectorAll<HTMLElement>('.kalenderhistorikk__liste > li')].at(-1)!
      await userEvent.click(within(opprettet).getByRole('button', { name: /^Gjenopprett Julebord slik/ }))
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Gjenopprett aktiviteten?' })).getByRole('button', { name: 'Gjenopprett' }))
      await ferdig()
      expect(t.gjenopprettet).toEqual([{ logg: loggen.rader[1]!.id, foer: false, revisjon: 3 }])
    })

    it('glemmer aktiviteten historikken sto åpen for, når den ikke lenger er med i det som er hentet', async () => {
      const loggen = logg()
      const o = await apneMed(loggen)
      await userEvent.click(within(o).getByRole('button', { name: 'Vis historikk for aktiviteten Julebord' }))
      await screen.findByRole('dialog', { name: /^Historikk/ })

      // Lesingen av julebordet faller bort: historikken lukkes, og oversikten står.
      t.aktivitetslogg = { rader: loggen.rader.filter((r) => r.rot !== 'r2'), revisjoner: { r1: 7 } }
      await ring()
      expect(aktiviteter()).toEqual(['Fagråd', 'Fagmøte'])
      expect(screen.queryByRole('dialog', { name: /^Historikk/ })).toBeNull()
      expect(vindu('Endringshistorikk')).toBe(o)

      // Kommer det med igjen senere, åpner historikken seg ikke av seg selv.
      t.aktivitetslogg = loggen
      await ring()
      expect(aktiviteter()).toEqual(['Fagråd', 'Julebord', 'Fagmøte'])
      expect(screen.queryByRole('dialog', { name: /^Historikk/ })).toBeNull()
    })

    it('gir grensen for en side videre som databasen ga den, med mikrosekundene, og holder hvert kall innenfor 92 døgn', async () => {
      const [a, , , e] = blandet().rader as [Loggrad, Loggrad, Loggrad, Loggrad]
      // Siden med statuser er kuttet her. To aktiviteter ble opprettet i det samme millisekundet: én før grensen, én på den.
      const neste = '2026-11-01T10:00:00.123456+00:00'
      const enkel = (rot: string, tittel: string, tid: string) => endring(rot, tid, [], [aktivitetsrad({ id: `s-${rot}`, rot, tittel, regel: null })], { aktor: ADA })
      const o = await apneMed({
        rader: [enkel('r3', 'Rett før grensen', '2026-11-01T10:00:00.1234+00:00'), enkel('r4', 'På grensen', neste), enkel('r5', 'Etter grensen', kl('12:00:00'))],
        revisjoner: { r3: 1, r4: 1, r5: 1 },
      })
      t.sok = []
      t.aktivitetssok = []
      t.sider = [side([e], { neste }), side([a])]
      fireEvent.change(within(o).getByLabelText('Utført fra og med'), { target: { value: '2025-11-24' } })
      await ferdig()
      expect(t.sok).toEqual([{ kl_fra: '2026-08-24T23:00:00.000Z', kl_til: '2026-11-24T23:00:00.000Z' }])
      // Aktivitetene vises bare så langt tilbake som statusene er hentet.
      expect(aktiviteter()).toEqual(['Etter grensen', 'På grensen'])
      expect(within(o).getByRole('status').textContent).toBe('3 endringer, hentet tilbake til 1. nov. 2026, 11:00')

      await userEvent.click(within(o).getByRole('button', { name: 'Vis eldre endringer' }))
      await ferdig()
      // Den neste siden går til nøyaktig grensen, og begynner 92 døgn før millisekundet etter den.
      const side2 = { kl_fra: '2026-08-01T10:00:00.124Z', kl_til: neste }
      expect(t.sok.at(-1)).toEqual(side2)
      expect(t.aktivitetssok.at(-1)).toEqual({ klFra: side2.kl_fra, klTil: neste })
      expect(aktiviteter()).toEqual(['Etter grensen', 'På grensen', 'Rett før grensen'])
      expect(linjer()).toHaveLength(5)
      for (const x of t.sok) expect(Date.parse(x.kl_til) - Date.parse(x.kl_fra)).toBeLessThanOrEqual(92 * 86_400_000)
    })
  })
})
