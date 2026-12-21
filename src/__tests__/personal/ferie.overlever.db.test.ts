/**
 * Godkjenninger, ferieansvar, vurderinger og beskjeder følger det de gjelder
 * (#1105, docs/personal.md §6.6): regresjonsprøver for funnene A2F-01, -04,
 * -05, -09, -11, -12 og A2V-03 fra revisjonen #1072. Hver prøve var rød før
 * migrasjonen `*_personal_ferie_overlever.sql`.
 *
 * Første del går i Sandkasse (`feriemiljo.ts`). Andre del går i et syntetisk
 * fagmiljø med kontoer som medarbeidere, for der kan et medlemskap avsluttes:
 * Ada er lokal administrator, Pia vaktplanansvarlig, Kari ferieansvarlig, Nina
 * og Ole kolleger. Bare syntetiske kontoer og medarbeidere.
 */
import { withMultipleStatuses } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { withVacationPlanning } from '@delt/personal/ferie'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, grunnlag, kalender, nyOppsettversjon, settPublisertTil, syntetiskFagmiljo } from './database'
import { ARKIV, BEKREFT, BESKJEDER, byggFeriemiljo, ENDRE, FERIE, FERIEKALENDER, OMGJOR, S_ID, SAKER, VURDER, type Miljo, type Onske, type Vedtak, type Vurdering } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const uten = ({ vacation: _, ...r }: Record<string, unknown>) => r
const vurderinger = (id: string) => m.tabell('select 1 from personal.ferievurderinger where id = $1', [id])

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

describe('ferieplanleggingen slås av og på i oppsettet', () => {
  it('en godkjent dato som mister ferien mens planleggingen er av, mister godkjenningen og gir en sak; ny ferie der er ikke godkjent', async () => {
    const man = uke.mandag(14)
    const tir = addDays(man, 1)
    const vedtak = await m.behandle(man, 3, 'godkjenn')
    expect(await m.godkjente(m.alma, man, addDays(man, 2))).toEqual(m.dager(man, 3))
    const ferie = (await m.p.kall<{ regelsett: { vacation?: unknown }[] }>('arkitektB', 'select public.personal_grunnlag($1)', [m.p.S])).regelsett.at(-1)!.vacation

    // Lokal administrator slår ferieplanleggingen av; imens sletter Alma ferien tirsdag i kalenderen.
    await nyOppsettversjon(m.p, uten)
    try {
      await m.fjern('vanligB', m.alma, [tir])
    } finally {
      // Planleggingen slås på igjen, med de samme statusene.
      await nyOppsettversjon(m.p, (r) => ({ ...r, vacation: ferie }))
    }
    expect(await m.statuser(m.alma, man, addDays(man, 2))).toEqual([`${man} ${S_ID.vacation}`, `${addDays(man, 2)} ${S_ID.vacation}`])
    // §6.6: «en dato som mister ferien … mister godkjenningen» – også mens planleggingen var av; saken ligger der for de ferieansvarlige.
    expect(await m.godkjente(m.alma, man, addDays(man, 2))).toEqual([man, addDays(man, 2)])
    expect((await m.saker()).filter((s) => s.vedtak.id === vedtak).map((s) => s.fjernet)).toEqual([[tir]])

    // Alma legger selv inn Ferie tirsdag igjen: «Nye datoer får aldri godkjenning uten et vedtak».
    await m.legg('vanligB', m.alma, [tir], S_ID.vacation)
    expect(await m.onskeFor(m.alma, tir, 'ferie')).toMatchObject({ fra: tir, til: tir })
    const kal = await m.p.kall<{ godkjente: { medarbeider: string; dato: string; status: string }[] }>('adminB', FERIEKALENDER, [m.p.S])
    expect(kal.godkjente.filter((g) => g.medarbeider === m.alma).map((g) => g.dato)).not.toContain(tir)
    expect(kal.godkjente).toContainEqual({ medarbeider: m.alma, dato: man, status: S_ID.vacation })
    expect(await m.p.kall('vanligB', 'select public.personal_feriegodkjenning($1, $2, $3)', [m.p.S, m.alma, tir])).toMatchObject({ godkjent: false })
  })

  it('en godkjent dato der ferien erstattes med en annen status mens planleggingen er av, mister også godkjenningen', async () => {
    const man = uke.mandag(21)
    await m.behandle(man, 2, 'godkjenn')
    const ferie = (await m.p.kall<{ regelsett: { vacation?: unknown }[] }>('arkitektB', 'select public.personal_grunnlag($1)', [m.p.S])).regelsett.at(-1)!.vacation
    await nyOppsettversjon(m.p, uten)
    try {
      await m.bytt('vanligB', m.alma, [man], S_ID.vacation, S_ID.homeOffice)
      // Bare merknaden endres på den andre dagen: godkjenningen står.
      const tir = (await m.rader(m.alma, addDays(man, 1)))[0]!
      await m.p.kall('vanligB', ENDRE, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: tir.dato, oppforing: tir.id, revisjon: tir.revisjon, status: tir.status, merknad: 'Reiser tidlig' }])])
    } finally {
      await nyOppsettversjon(m.p, (r) => ({ ...r, vacation: ferie }))
    }
    expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual([addDays(man, 1)])
  })

  it('kontroll: med bryteren «personal-ferie» av (ikke oppsettet) oppheves godkjenningen som vanlig, med sak', async () => {
    const man = uke.mandag(28)
    const vedtak = await m.behandle(man, 3, 'godkjenn')
    await m.bryter('personal-ferie', 'av')
    try {
      await m.fjern('vanligB', m.alma, [addDays(man, 1)])
    } finally {
      await m.bryter('personal-ferie', 'på')
    }
    expect(await m.godkjente(m.alma, man, addDays(man, 2))).toEqual([man, addDays(man, 2)])
    expect((await m.saker()).filter((s) => s.vedtak.id === vedtak).map((s) => s.fjernet)).toEqual([[addDays(man, 1)]])
  })
})

describe('ønskestatusen byttes med åpne foreløpige vurderinger', () => {
  it('vurderingene av ønsker nullstilles, og gjelder ikke igjen når ønskestatusen byttes tilbake; vurderingen av egenregistrert ferie står', async () => {
    const man = uke.mandag(42)
    await m.legg('vanligB', m.alma, m.dager(man, 2), S_ID.wishOff)
    const o = (await m.onskeFor(m.alma, man))!
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    // Egenregistrert ferie uka etter («Ferie uten ledergodkjenning»), også foreløpig vurdert.
    const neste = addDays(man, 7)
    await m.legg('vanligB', m.alma, [neste], S_ID.vacation)
    const f = (await m.onskeFor(m.alma, neste, 'ferie'))!
    const vf = (await m.vurder(f, [{ fra: f.fra, til: f.til, vurdering: 'godkjenn' }], null))!

    // En ny ønskestatus (en kopi av Ønske om fri) blir ønskestatusen.
    await nyOppsettversjon(m.p, (r) => {
      const statuses = r.statuses as { id: string; name: string }[]
      const ny = { ...statuses.find((s) => s.id === S_ID.wishOff)!, id: 'onske-ferie', name: 'Ønske om ferie' }
      return { ...r, statuses: [...statuses, ny], displayPriority: [...(r.displayPriority as string[]), 'onske-ferie'], vacation: { ...(r.vacation as object), wishStatus: 'onske-ferie' } }
    })
    try {
      expect(await m.onskeFor(m.alma, man)).toBeUndefined()
      // §6.6: «En ny ønskestatus gir nye ønsker, så de foreløpige vurderingene som ikke er bekreftet, nullstilles.»
      expect(await vurderinger(v.id)).toEqual([])
      expect(await vurderinger(vf.id)).toHaveLength(1)
    } finally {
      await nyOppsettversjon(m.p, (r) => ({ ...r, vacation: { ...(r.vacation as object), wishStatus: S_ID.wishOff } }))
    }
    // Ønskestatusen er byttet tilbake: ønsket er der igjen, ikke vurdert.
    expect((await m.onskeFor(m.alma, man))!.vurdering).toBeNull()
    expect((await m.onskeFor(m.alma, neste, 'ferie'))!.vurdering).toMatchObject({ id: vf.id })
    expect((await m.p.feil('systemarkitekt', BEKREFT, [m.p.S, crypto.randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])]))?.code).toBe('PT409')
  })
})

describe('omgjøringen i Arkiv', () => {
  /** Almas ønske mandag (merknad, låst) og tirsdag (kl. 12–16), avvist. Gir avslagets vedtak. */
  async function avvistOnske(man: string): Promise<string> {
    await m.p.kall('vanligB', ENDRE, [m.p.S, JSON.stringify([
      { medarbeider: m.alma, dato: man, oppforing: null, revisjon: null, status: S_ID.wishOff, merknad: 'Bryllup, helst hele dagen' },
      { medarbeider: m.alma, dato: addDays(man, 1), oppforing: null, revisjon: null, status: S_ID.wishOff, tid: { start: 12 * 60, end: 16 * 60 } },
    ])])
    await m.tabell('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [m.alma, man])
    const o = (await m.onskeFor(m.alma, man))!
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
    const avslag = (await m.bekreft([v])).vedtak[0]!
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual([])
    return avslag
  }
  const innhold = async (man: string) => (await m.rader(m.alma, man, addDays(man, 1))).map((r) => [r.status, r.merknad, r.tid, r.laast])

  it('avvist → «Ikke vurdert» gir ønsket tilbake med merknaden og klokkeslettet det hadde', async () => {
    const man = uke.mandag(84)
    const avslag = await avvistOnske(man)
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'ikke_vurdert', (await m.vedtaket(avslag)).omgjorbare])
    expect(await innhold(man)).toEqual([
      [S_ID.wishOff, 'Bryllup, helst hele dagen', undefined, true],
      [S_ID.wishOff, undefined, { start: 720, end: 960 }, undefined],
    ])
    expect((await m.onskeFor(m.alma, man))!.merknader).toEqual(['Bryllup, helst hele dagen'])
  })

  it('avvist → godkjent gir ferien med merknaden og klokkeslettet ønsket hadde, og godkjenningen', async () => {
    const man = uke.mandag(91)
    const avslag = await avvistOnske(man)
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'godkjent', (await m.vedtaket(avslag)).omgjorbare])
    expect(await innhold(man)).toEqual([
      [S_ID.vacation, 'Bryllup, helst hele dagen', undefined, true],
      [S_ID.vacation, undefined, { start: 720, end: 960 }, undefined],
    ])
    expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2))
  })

  it('godkjent → avvist → «Ikke vurdert» gir også ønsket tilbake slik det var (avslaget av den godkjente ferien)', async () => {
    const man = uke.mandag(105)
    await m.p.kall('vanligB', ENDRE, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: man, oppforing: null, revisjon: null, status: S_ID.wishOff, merknad: 'Flytting', tid: { start: 8 * 60, end: 12 * 60 } }])])
    const o = (await m.onskeFor(m.alma, man))!
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    const godkjent = (await m.bekreft([v])).vedtak[0]!
    const { vedtak: avslag } = await m.p.kall<{ vedtak: string }>('systemarkitekt', OMGJOR, [m.p.S, godkjent, 'avvist', (await m.vedtaket(godkjent)).omgjorbare])
    expect(await m.statuser(m.alma, man)).toEqual([])
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'ikke_vurdert', (await m.vedtaket(avslag)).omgjorbare])
    expect((await m.rader(m.alma, man)).map((r) => [r.status, r.merknad, r.tid])).toEqual([[S_ID.wishOff, 'Flytting', { start: 480, end: 720 }]])
  })

  it('en vurdering av «Ferie uten ledergodkjenning» nullstilles når ønsket endres av en omgjøring ved siden av', async () => {
    const man = uke.mandag(98)
    // Egenregistrert ferie mandag–onsdag godkjennes; så legger Alma til torsdag–fredag, som vurderes foreløpig.
    await m.legg('vanligB', m.alma, m.dager(man, 3), S_ID.vacation)
    const o1 = (await m.onskeFor(m.alma, man, 'ferie'))!
    const v1 = (await m.vurder(o1, [{ fra: o1.fra, til: o1.til, vurdering: 'godkjenn' }], null))!
    const vedtak = (await m.bekreft([v1])).vedtak[0]!
    const tor = addDays(man, 3)
    await m.legg('vanligB', m.alma, m.dager(tor, 2), S_ID.vacation)
    const o2 = (await m.onskeFor(m.alma, tor, 'ferie'))!
    expect(o2.datoer).toEqual(m.dager(tor, 2))
    const v2 = (await m.vurder(o2, [{ fra: o2.fra, til: o2.til, vurdering: 'avvis' }], null))!

    // Godkjenningen av mandag–onsdag settes tilbake til «Ikke vurdert»: ønsket er nå mandag–fredag, et nytt ønske.
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, vedtak, 'ikke_vurdert', (await m.vedtaket(vedtak)).omgjorbare])
    expect(await m.onskeFor(m.alma, man, 'ferie')).toMatchObject({ til: addDays(man, 4), vurdering: null })
    // §6.6: «Endres datoene i et ønske …, er det et nytt ønske, og vurderingen nullstilles».
    expect(await vurderinger(v2.id)).toEqual([])

    // Godkjennes mandag–onsdag på nytt, er torsdag–fredag et ønske ingen har vurdert.
    const o3 = (await m.onskeFor(m.alma, man, 'ferie'))!
    const v3 = (await m.vurder(o3, [{ fra: man, til: addDays(man, 2), vurdering: 'godkjenn' }, { fra: tor, til: addDays(man, 4) }], null))!
    await m.bekreft([v3])
    expect((await m.onskeFor(m.alma, tor, 'ferie'))!.vurdering).toBeNull()
  })

  // Omgjøringen sletter godkjenningene før den endrer registreringene. Underveis ser mandag–fredag ut som
  // ett ønske; vurderingen skal måles mot det som står til slutt (utløseren på godkjenningene er utsatt).
  for (const [i, beslutning] of (['ikke_vurdert', 'avvist'] as const).entries()) {
    it(`godkjent ønske → ${beslutning}: vurderingen av egenregistrert ferie rett etter står`, async () => {
      const man = uke.mandag(133 + 7 * i)
      const vedtak = await m.behandle(man, 2, 'godkjenn')
      const ons = addDays(man, 2)
      await m.legg('vanligB', m.alma, m.dager(ons, 3), S_ID.vacation)
      const z = (await m.onskeFor(m.alma, ons, 'ferie'))!
      const vz = (await m.vurder(z, [{ fra: z.fra, til: z.til, vurdering: 'godkjenn' }], null))!
      await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, vedtak, beslutning, (await m.vedtaket(vedtak)).omgjorbare])
      expect((await m.onskeFor(m.alma, ons, 'ferie'))!.datoer).toEqual(m.dager(ons, 3))
      expect(await vurderinger(vz.id)).toHaveLength(1)
    })
  }

  it('kontroll: en vurdering av et annet ønske hos samme medarbeider står når en godkjenning ved siden av omgjøres', async () => {
    const man = uke.mandag(112)
    const vedtak = await m.behandle(man, 2, 'godkjenn')
    // Et eget ønske torsdag–fredag samme uke, foreløpig vurdert.
    const tor = addDays(man, 3)
    await m.legg('vanligB', m.alma, m.dager(tor, 2), S_ID.wishOff)
    const o = (await m.onskeFor(m.alma, tor))!
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, vedtak, 'avvist', (await m.vedtaket(vedtak)).omgjorbare])
    expect(await vurderinger(v.id)).toHaveLength(1)
    expect(await m.bekreft([v])).toMatchObject({ godkjent: 1 })
  })
})

describe('beskjeden om godkjenningen i Sandkasse', () => {
  const beskjeder = async () => (await m.p.kall<{ beskjeder: { beslutning: string; fra: string }[] }>('vanligB', BESKJEDER, [m.p.S])).beskjeder.map((b) => `${b.beslutning} ${b.fra}`)

  it('gjelder så lenge minst én dato har godkjenningen, og går bort når den siste er fjernet', async () => {
    const man = uke.mandag(126)
    await m.behandle(man, 2, 'godkjenn')
    expect(await beskjeder()).toContain(`godkjent ${man}`)
    await m.fjern('vanligB', m.alma, [man])
    expect(await beskjeder()).toContain(`godkjent ${man}`)
    await m.fjern('vanligB', m.alma, [addDays(man, 1)])
    expect(await beskjeder()).not.toContain(`godkjent ${man}`)
  })
})

describe('i et fagmiljø med kontoer som medarbeidere', () => {
  let R: string
  let konto: Record<'ada' | 'pia' | 'kari' | 'nina' | 'ole', string>
  const med = new Map<string, string>()
  const legg = (person: string, medarbeider: string, datoer: string[], status: string) =>
    m.p.kall(person, ENDRE, [R, JSON.stringify(datoer.map((dato) => ({ medarbeider, dato, oppforing: null, revisjon: null, status })))])
  const statuser = async (medarbeider: string, fra: string, til: string) =>
    (await kalender(m.p, konto.ada, fra, til, R)).oppforinger.filter((o) => o.medarbeider === medarbeider).map((o) => `${o.dato} ${o.status}`)
  const onsker = async () => (await m.p.kall<{ onsker: Onske[] }>(konto.kari, FERIE, [R])).onsker
  const vurder = (o: Onske, v: 'godkjenn' | 'avvis') =>
    m.p.kall<Vurdering>(konto.kari, VURDER, [R, o.medarbeider, o.art, o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til, vurdering: v }]), null])
  async function behandle(medarbeider: string, fra: string, n: number, v: 'godkjenn' | 'avvis') {
    await legg(konto.ada, medarbeider, m.dager(fra, n), S_ID.wishOff)
    const o = (await onsker()).find((x) => x.medarbeider === medarbeider && x.fra === fra)!
    const vurdering = await vurder(o, v)
    return (await m.p.kall<{ vedtak: string[] }>(konto.kari, BEKREFT, [R, crypto.randomUUID(), JSON.stringify([{ id: vurdering.id, revisjon: vurdering.revisjon }])])).vedtak[0]!
  }
  const vedtaket = async (id: string) =>
    (await m.p.kall<{ vedtak: Vedtak[] }>(konto.kari, ARKIV, [R, addDays(m.iDag, -10), addDays(m.iDag, 500)])).vedtak.find((v) => v.id === id)!
  const godkjente = async (medarbeider: string) =>
    (await m.tabell<{ d: string }>('select dato::text as d from personal.feriegodkjenninger where medarbeider_id = $1 order by dato', [medarbeider])).map((x) => x.d)
  const beskjeder = async (person: string) =>
    (await m.p.kall<{ beskjeder: { beslutning: string; fra: string }[] }>(person, BESKJEDER, [R])).beskjeder.map((b) => `${b.beslutning} ${b.fra}`)
  const kan = (person: string, handling: string) => m.p.kall<string[]>(person, 'select public.personal_kan($1, $2)', [R, [handling]])
  const ansvarlige = async () => (await m.p.kall<{ medarbeider: string }[]>(konto.ada, 'select public.personal_ferieansvarlige($1)', [R])).map((f) => f.medarbeider)

  beforeAll(async () => {
    const p = m.p
    const f = await syntetiskFagmiljo(p, { nokkel: 'test-ferie', navn: 'Fagmiljø Ferie', administrator: 'ada', medlemmer: { ada: 'Ada', pia: 'Pia', kari: 'Kari', nina: 'Nina', ole: 'Ole' }, planleggere: ['pia'] })
    R = f.id
    konto = f.konto
    await settPublisertTil(p, ALT_PUBLISERT, R)
    for (const fn of ['personal-gjentakelser', 'personal-aktiviteter', 'personal-ferie']) {
      await p.somServer((tx) => tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [fn, R]))
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk i testen')`, [fn, R])
    }
    await nyOppsettversjon(p, (r) => withVacationPlanning(withMultipleStatuses(r as never)) as unknown as Record<string, unknown>, R)
    for (const x of (await grunnlag(p, konto.ada, R)).medarbeidere) med.set(x.navn.split(' ')[0]!.toLowerCase(), x.id)
    await p.kall(konto.ada, 'select public.personal_sett_ferieansvarlig($1, $2, true)', [R, med.get('kari')])
  }, 120_000)

  it('medarbeideren slutter og kommer tilbake: ferien og godkjenningene er borte uten sak, og beskjeden «godkjent» gjelder ikke lenger', async () => {
    const nina = med.get('nina')!
    const man = uke.mandag(21)
    const godkjent = await behandle(nina, man, 3, 'godkjenn')
    const avvist = await behandle(nina, addDays(man, 7), 2, 'avvis')
    expect(await beskjeder(konto.nina)).toEqual([`godkjent ${man}`, `avvist ${addDays(man, 7)}`])
    await avsluttMedlemskap(m.p.db, konto.nina, R)
    expect(await statuser(nina, man, addDays(man, 20))).toEqual([])
    expect(await godkjente(nina)).toEqual([])
    // §6.6: en medarbeider som ikke er aktiv på datoen, gir ingen sak.
    expect(await m.tabell('select 1 from personal.feriesaker where medarbeider_id = $1', [nina])).toEqual([])

    await opprettMedlem(m.p.db, konto.nina, R, { primaer: true })
    expect(await vedtaket(godkjent)).toMatchObject({ opphevet_kl: null, omgjorbare: [] })
    expect(await vedtaket(avvist)).toMatchObject({ opphevet_kl: null, omgjorbare: m.dager(addDays(man, 7), 2) })
    // Ingen av dagene har ferie eller godkjenning, så banneret om godkjenningen er borte; avslaget har markeringen sin.
    expect(await beskjeder(konto.nina)).toEqual([`avvist ${addDays(man, 7)}`])
  })

  it('første arbeidsdag flyttes over godkjent ferie og tilbake: beskjeden «godkjent» gjelder ikke lenger', async () => {
    const ole = med.get('ole')!
    const man = uke.mandag(42)
    await behandle(ole, man, 3, 'godkjenn')
    expect(await beskjeder(konto.ole)).toEqual([`godkjent ${man}`])
    const rev = async () => ((await grunnlag(m.p, konto.ada, R)).medarbeidere as unknown as { id: string; revisjon: number }[]).find((x) => x.id === ole)!.revisjon
    // De tre godkjente feriedagene fjernes, og det må bekreftes (#1157).
    const bekreftet = JSON.stringify({ vakter: 0, oppgaver: 0, feriedager: 3, andre: 0, kladdvakter: 0 })
    await m.p.kall(konto.ada, 'select public.personal_sett_oppstart($1, $2, $3, $4, $5)', [R, ole, addDays(man, 8), await rev(), bekreftet])
    await m.p.kall(konto.ada, 'select public.personal_sett_oppstart($1, $2, $3, $4)', [R, ole, null, await rev()])
    expect(await statuser(ole, man, addDays(man, 2))).toEqual([])
    expect(await godkjente(ole)).toEqual([])
    expect(await beskjeder(konto.ole)).toEqual([])
  })

  it('den ferieansvarlige slutter: utpekingen opphører og føres i tilgangsloggen, og hen er ikke ferieansvarlig igjen før en ny utpeking', async () => {
    const kari = med.get('kari')!
    expect(await kan(konto.kari, 'manageVacation')).toEqual(['manageVacation'])
    expect(await ansvarlige()).toEqual([kari])
    await avsluttMedlemskap(m.p.db, konto.kari, R)
    await avsluttMedlemskap(m.p.db, konto.pia, R)
    // Listen til den lokale administratoren viser ingen som ikke er medarbeider.
    expect(await ansvarlige()).toEqual([])
    expect(await m.tabell('select 1 from personal.ferieansvarlige where medarbeider_id = $1 and til is null', [kari])).toEqual([])

    await opprettMedlem(m.p.db, konto.kari, R, { primaer: true })
    await opprettMedlem(m.p.db, konto.pia, R, { primaer: true })
    // Som den vaktplanansvarlige (K-TIL-5): kollega til hen utpekes på nytt.
    expect(await kan(konto.pia, 'editCalendar')).toEqual([])
    expect(await kan(konto.kari, 'manageVacation')).toEqual([])
    expect(await m.p.feilkode(konto.kari, SAKER, [R])).not.toBeNull()
    expect(
      await m.tabell(`select handling, grunn from public.tilgangslogg where fagmiljo_id = $1 and handling like 'ferieansvarlige.%' order by id`, [R]),
    ).toEqual([
      { handling: 'ferieansvarlige.insert', grunn: 'Personal: utpekt som ferieansvarlig' },
      { handling: 'ferieansvarlige.update', grunn: 'Personal: ikke lenger ferieansvarlig (medarbeideren har sluttet)' },
    ])

    // En ny utpeking gir ferieansvaret tilbake.
    await m.p.kall(konto.ada, 'select public.personal_sett_ferieansvarlig($1, $2, true)', [R, kari])
    expect(await kan(konto.kari, 'manageVacation')).toEqual(['manageVacation'])
    expect(await ansvarlige()).toEqual([kari])
  })
})
