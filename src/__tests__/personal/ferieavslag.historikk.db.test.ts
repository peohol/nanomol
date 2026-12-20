/**
 * Avviste ferieregistreringer i historikken (#1104, docs/personal.md §6.6
 * «Avvisning», docs/personal-database.md «Avslagene i historikken»): bare de
 * ferieansvarlige ser en avvist registrering; for alle andre har den aldri
 * stått der. Prøvene går gjennom sporene som viste avslaget likevel:
 * seriebildene (`serier` i de to historikkoppslagene), den eldre
 * `personal_historikk` og overgangen fra en status ønsket erstattet.
 *
 * I Sandkasse (S, `personal`, `personal-gjentakelser` og `personal-ferie` på)
 * er arkitektB lokal administrator og adminB vaktplanansvarlig, ingen av dem
 * ferieansvarlige. vanligB er, med «Vis som», den syntetiske medarbeideren
 * Alma Berg; systemarkitekt er, med «Vis som», den ferieansvarlige. Med «Vis
 * som» den ferieansvarlige ser adminB det de ferieansvarlige ser. Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { lesHistorikk, type Versjon } from '@delt/personal/historikk'
import { periodenesBrodager } from '@delt/personal/rules'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { hentRegistreringshistorikk } from '../../personal/historikk/api'
import type { Person } from '../hjelp/persongalleri'
import { ukefordeler } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag, kalender, migrasjon, tilstand, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase, bruker: 'adminB' as string }))

// Klienten kaller funksjonene i testdatabasen som den innloggede, med navngitte argumenter som PostgREST.
vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
let alma: string
let ansvarlig: string
const uke = ukefordeler(() => iDag, 1)
const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const REGISTRERING = 'select public.personal_registreringshistorikk($1, $2, $3, $4)'
const OVERSIKT = 'select public.personal_endringshistorikk($1, $2)'
const GAMMEL = 'select public.personal_historikk($1, $2, $3)'
/** Lokal administrator og vaktplanansvarlig, begge uten ferieansvar. */
const UTEN_FERIEANSVAR = ['arkitektB', 'adminB'] as const

interface Rad {
  id: number
  medarbeider: string
  dato: string
  opphav?: string
  foer?: { status: string }
  etter?: { status: string }
  oppforing?: string
}
interface Seriebilde {
  serie: string
  medarbeider: string
  kl: string
  hendelse: string
  dato?: string
  deler?: { fra: string; til?: string; status: string; merknad?: string }[]
  unntak?: { dato: string; art: string }[]
}
interface Historikk {
  rader: Rad[]
  serier: Seriebilde[]
  celler?: { dato: string; status: string }[]
}
type Del = { fra: string; til: string; vurdering: 'godkjenn' | 'avvis' }

const dager = (fra: string, n: number) => Array.from({ length: n }, (_, i) => addDays(fra, i))
const almas = async (fra: string, til: string) => (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === alma)
const statuser = async (fra: string, til: string) => (await almas(fra, til)).map((o) => `${o.dato} ${o.status}`).sort()

/** Setter Almas dager til statusen som Alma selv (vanligB), fra det som står der; flere dager på rad blir en periode (en serie). */
async function settDager(datoer: readonly string[], status: string, merknad?: string) {
  const rader = await almas(datoer[0]!, datoer.at(-1)!)
  const endringer = datoer.map((dato) => ({ medarbeider: alma, dato, revisjon: rader.find((o) => o.dato === dato)?.revisjon ?? null, status, ...(merknad ? { merknad } : {}) }))
  await p.kall('vanligB', ENDRE, [p.S, JSON.stringify(endringer)])
}

/** Den ferieansvarlige vurderer Almas ønske fra `fra` med delene og bekrefter. */
async function vedta(fra: string, deler: (onske: { fra: string; til: string }) => Del[]) {
  const o = (await p.kall<{ onsker: { medarbeider: string; art: string; fra: string; til: string }[] }>('systemarkitekt', 'select public.personal_ferie($1)', [p.S])).onsker.find(
    (x) => x.medarbeider === alma && x.fra === fra,
  )!
  expect(o, 'ønsket finnes').toBeTruthy()
  const v = (await p.kall<{ id: string; revisjon: number }>('systemarkitekt', 'select public.personal_vurder_ferie($1, $2, $3, $4, $5, $6, $7)', [p.S, alma, o.art, o.fra, o.til, JSON.stringify(deler(o)), null]))!
  return (await p.kall<{ vedtak: string[] }>('systemarkitekt', 'select public.personal_bekreft_ferie($1, $2, $3)', [p.S, randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])).vedtak
}
const avvisAlt = (fra: string) => vedta(fra, (o) => [{ fra: o.fra, til: o.til, vurdering: 'avvis' }])
const godkjennAlt = async (fra: string) => (await vedta(fra, (o) => [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }]))[0]!

/** Den ferieansvarlige omgjør vedtaket (fanen Ferie, Arkiv) på dagene som kan endres. Gir det nye vedtaket, når det er ett. */
async function omgjor(vedtak: string, beslutning: 'avvist' | 'godkjent' | 'ikke_vurdert') {
  const arkiv = await p.kall<{ vedtak: { id: string; omgjorbare: string[] }[] }>('systemarkitekt', 'select public.personal_ferie_arkiv($1, $2, $3)', [p.S, addDays(iDag, -30), addDays(iDag, 400)])
  const v = arkiv.vedtak.find((x) => x.id === vedtak)!
  expect(v.omgjorbare.length, 'dager som kan omgjøres').toBeGreaterThan(0)
  return (await p.kall<{ vedtak: string | null }>('systemarkitekt', 'select public.personal_omgjor_ferievedtak($1, $2, $3, $4)', [p.S, vedtak, beslutning, v.omgjorbare])).vedtak
}

/** Kjører `fn` med adminB som den ferieansvarlige («Vis som»). */
async function somFerieansvarlig<T>(fn: () => Promise<T>): Promise<T> {
  await p.kall('adminB', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
  try {
    return await fn()
  } finally {
    await p.kall('adminB', 'select public.personal_vis_som($1, null, null)', [p.S])
  }
}

const sok = () => JSON.stringify({ kl_fra: new Date(Date.now() - 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString() })
const registrering = (person: Person, fra: string, til: string) => p.kall<Historikk>(person, REGISTRERING, [p.S, alma, fra, til])
const oversikt = (person: Person) => p.kall<Historikk>(person, OVERSIKT, [p.S, sok()])
const kort = (rader: readonly Rad[]) => rader.map((r) => `${r.dato} ${r.foer?.status ?? '-'}→${r.etter?.status ?? '-'}`)
/** Seriebildene som sier noe om en av datoene: en del over den, et unntak på den eller en hendelse for den. */
const bilderOm = (serier: readonly Seriebilde[], datoer: readonly string[]) =>
  serier.filter(
    (b) =>
      b.medarbeider === alma &&
      datoer.some((d) => b.dato === d || b.unntak?.some((u) => u.dato === d) || b.deler?.some((x) => x.fra <= d && (x.til ?? '9999-12-31') >= d)),
  )
/** Alt svaret sier om Alma på datoene, som tekst (svaret dekker også ukene rundt, med de andre prøvenes dager). */
const om = (h: Historikk, datoer: readonly string[]) =>
  JSON.stringify({ rader: h.rader.filter((r) => r.medarbeider === alma && datoer.includes(r.dato)), serier: bilderOm(h.serier, datoer), celler: (h.celler ?? []).filter((c) => datoer.includes(c.dato)) })

beforeAll(async () => {
  p = await byggPersonaldatabase()
  t.p = p
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Testmiljø i testen')`, [f, p.S])
  await p.somServer((tx) => tx.exec(migrasjon('personal_ferie_utproving')))
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  alma = g.medarbeidere.find((m) => m.navn === 'Alma Berg')!.id
  ansvarlig = g.medarbeidere.find((m) => m.syntetisk && m.id !== alma)!.id
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, alma])
  await p.kall('systemarkitekt', 'select public.personal_vis_som($1, null, $2)', [p.S, ansvarlig])
  await p.kall('arkitektB', 'select public.personal_sett_ferieansvarlig($1, $2, true)', [p.S, ansvarlig])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('et avvist ferieønske i historikken', () => {
  it('står ikke i seriebildene for andre enn de ferieansvarlige når en del av en periode avvises', async () => {
    const man = uke.mandag(14)
    const fre = addDays(man, 4)
    const godkjente = dager(man, 2)
    const avviste = dager(addDays(man, 2), 3)
    // Et ønske over flere dager lagres som en periode (en serie). Mandag–tirsdag godkjennes, onsdag–fredag avvises.
    await settDager(dager(man, 5), S_ID.wishOff, 'Hytta')
    expect((await almas(man, fre)).every((o) => !!o.serie)).toBe(true)
    await vedta(man, () => [
      { fra: man, til: godkjente[1]!, vurdering: 'godkjenn' },
      { fra: avviste[0]!, til: fre, vurdering: 'avvis' },
    ])
    expect(await statuser(man, fre)).toEqual(godkjente.map((d) => `${d} ${S_ID.vacation}`))

    for (const person of UTEN_FERIEANSVAR) {
      const h = await registrering(person, man, fre)
      // De avviste dagene har aldri stått der: verken rader, serier med ønsket over dem, unntak eller hendelser.
      expect(kort(h.rader.filter((r) => r.medarbeider === alma && avviste.includes(r.dato))), person).toEqual([])
      expect(bilderOm(h.serier, avviste), person).toEqual([])
      // Ingen serie med ønsket følger med; perioden med den godkjente ferien gjør det.
      expect(h.serier.filter((b) => b.deler?.some((d) => d.status === S_ID.wishOff)), person).toEqual([])
      expect(h.serier.some((b) => b.deler?.some((d) => d.status === S_ID.vacation && d.fra === man && d.til === godkjente[1])), person).toBe(true)
      // De godkjente dagene står i loggen som før: ønsket som ble ferie.
      expect(kort(h.rader.filter((r) => r.medarbeider === alma && godkjente.includes(r.dato))).sort(), person).toEqual(
        godkjente.flatMap((d) => [`${d} -→${S_ID.wishOff}`, `${d} ${S_ID.wishOff}→${S_ID.vacation}`]).sort(),
      )
      // Den samlede oversikten: heller ikke der.
      const s = await oversikt(person)
      expect(kort(s.rader.filter((r) => r.medarbeider === alma && avviste.includes(r.dato))), person).toEqual([])
      expect(bilderOm(s.serier, avviste), person).toEqual([])
    }

    // De ferieansvarlige ser alt som før: ønsket over alle fem dagene, og de tre som ble fjernet ved avslaget.
    await somFerieansvarlig(async () => {
      const h = await registrering('adminB', man, fre)
      expect(h.rader.filter((r) => r.opphav === 'ferieavslag').map((r) => r.dato).sort()).toEqual(avviste)
      const onske = h.serier.filter((b) => b.deler?.some((d) => d.status === S_ID.wishOff))
      expect(onske[0]!.deler).toEqual([expect.objectContaining({ fra: man, til: fre, status: S_ID.wishOff, merknad: 'Hytta' })])
      expect([...new Set(onske.flatMap((b) => (b.unntak ?? []).filter((u) => u.art === 'slettet').map((u) => u.dato)))].sort()).toEqual(avviste)
      const s = await oversikt('adminB')
      expect(s.serier.filter((b) => b.medarbeider === alma && b.hendelse === 'unntak' && avviste.includes(b.dato ?? '')).map((b) => b.dato).sort()).toEqual(avviste)
    })
  })

  it('står ikke i seriebildene når hele perioden avvises, og andre perioder vises som før', async () => {
    const man = uke.mandag(28)
    const fre = addDays(man, 4)
    const uka = dager(man, 5)
    // En periode med Hjemmekontor uka etter, som ikke har noe med ønsket å gjøre.
    const nesteMan = uke.mandag(35)
    const nesteUke = dager(nesteMan, 5)
    await settDager(nesteUke, S_ID.homeOffice)
    await settDager(uka, S_ID.wishOff)
    await avvisAlt(man)
    expect(await statuser(man, fre)).toEqual([])

    for (const person of UTEN_FERIEANSVAR) {
      const h = await registrering(person, man, fre)
      expect(om(h, uka), person).toBe(JSON.stringify({ rader: [], serier: [], celler: [] }))
      expect(h.serier.some((b) => b.deler?.some((d) => d.status === S_ID.homeOffice && d.fra === nesteMan && d.til === nesteUke[4])), person).toBe(true)
      const s = await oversikt(person)
      expect(bilderOm(s.serier, uka), person).toEqual([])
      expect(s.rader.filter((r) => r.medarbeider === alma && uka.includes(r.dato)), person).toEqual([])
    }
    await somFerieansvarlig(async () => {
      const h = await registrering('adminB', man, fre)
      expect(bilderOm(h.serier, uka).some((b) => b.unntak?.filter((u) => u.art === 'slettet').length === 5)).toBe(true)
    })
  })

  it('står ikke i den eldre personal_historikk for andre enn de ferieansvarlige', async () => {
    const man = uke.mandag(42)
    const ds = dager(man, 2)
    await settDager(ds, S_ID.wishOff)
    await avvisAlt(man)
    const gammel = async (person: Person) => (await p.kall<Rad[]>(person, GAMMEL, [p.S, man, ds[1]])).filter((r) => r.medarbeider === alma)
    for (const person of UTEN_FERIEANSVAR) expect(kort(await gammel(person)), person).toEqual([])
    await somFerieansvarlig(async () => {
      expect(kort(await gammel('adminB')).sort()).toEqual([...ds.map((d) => `${d} -→${S_ID.wishOff}`), ...ds.map((d) => `${d} ${S_ID.wishOff}→-`)].sort())
    })
  })

  it('viser en status ønsket erstattet, som om den sto hele tiden: avslaget ga den tilbake (#1153)', async () => {
    const man = uke.mandag(56)
    await settDager([man], S_ID.homeOffice)
    await settDager([man], S_ID.wishOff)
    await avvisAlt(man)
    expect(await statuser(man, man)).toEqual([`${man} ${S_ID.homeOffice}`])
    const naa = (await almas(man, man))[0]!

    for (const person of UTEN_FERIEANSVAR) {
      const h = await registrering(person, man, man)
      const rader = h.rader.filter((r) => r.medarbeider === alma && r.dato === man)
      // Hjemmekontor ble lagt inn og står der; ønsket, avslaget og tilbakeføringen har aldri stått der.
      expect(kort(rader), person).toEqual([`${man} -→${S_ID.homeOffice}`])
      expect(om(h, [man]), person).not.toContain(S_ID.wishOff)
      expect(om(h, [man]), person).not.toContain('ferieavslag')
      // Raden gjelder registreringen som står der nå, lagt inn av Alma.
      expect(rader[0]!.oppforing, person).toBe(naa.id)
      expect(rader[0]!.opphav, person).toBeUndefined()
      expect(kort((await p.kall<Rad[]>(person, GAMMEL, [p.S, man, man])).filter((r) => r.medarbeider === alma)), person).toEqual([`${man} -→${S_ID.homeOffice}`])
      expect(kort((await oversikt(person)).rader.filter((r) => r.medarbeider === alma && r.dato === man)), person).toEqual([`${man} -→${S_ID.homeOffice}`])
    }

    // Slik vinduet leser historikken: Hjemmekontor er versjonen som gjelder, uten noe hull.
    t.bruker = 'adminB'
    const data = await hentRegistreringshistorikk(p.S, alma, man, man)
    const g = await grunnlag(p, 'adminB')
    const lest = lesHistorikk(data, { fridag: periodenesBrodager(tilstand(g, []), iDag) })
    const navn = (v: Versjon) => v.registrering?.status ?? 'ingen'
    expect(lest.versjoner(man).map(navn)).toEqual([S_ID.homeOffice, 'ingen'])

    // De ferieansvarlige ser hele forløpet, med tilbakeføringen sist.
    await somFerieansvarlig(async () => {
      const h = await registrering('adminB', man, man)
      expect(kort(h.rader.filter((r) => r.medarbeider === alma && r.dato === man))).toEqual([
        `${man} -→${S_ID.homeOffice}`,
        `${man} ${S_ID.homeOffice}→${S_ID.wishOff}`,
        `${man} ${S_ID.wishOff}→-`,
        `${man} -→${S_ID.homeOffice}`,
      ])
    })
  })

  it('viser en forekomst av en gjentakelse ønsket erstattet, som om den aldri var ute av gjentakelsen (#1153)', async () => {
    const man = uke.mandag(140)
    const fre = addDays(man, 4)
    await p.kall('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [
      p.S,
      alma,
      JSON.stringify([{ fra: fre, anker: fre, status: S_ID.research, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(fre) + 1], slutt: { type: 'antall', antall: 3 } } }]),
    ])
    await settDager([fre], S_ID.wishOff)
    await avvisAlt(fre)
    expect(await statuser(man, addDays(fre, 14))).toEqual([fre, addDays(fre, 7), addDays(fre, 14)].map((d) => `${d} ${S_ID.research}`))

    for (const person of UTEN_FERIEANSVAR) {
      const h = await registrering(person, fre, fre)
      expect(kort(h.rader.filter((r) => r.medarbeider === alma && r.dato === fre)), person).toEqual([`${fre} -→${S_ID.research}`])
      // Gjentakelsen har én revisjon (den ble lagt inn), og datoen har aldri vært et unntak.
      const bilder = h.serier.filter((b) => b.medarbeider === alma && b.deler?.some((d) => d.status === S_ID.research && d.fra === fre))
      expect(bilder.map((b) => [b.hendelse, b.unntak]), person).toEqual([['endring', []]])
      expect((await oversikt(person)).serier.filter((b) => b.serie === bilder[0]!.serie).map((b) => b.hendelse), person).toEqual(['endring'])
      expect(om(h, [fre]), person).not.toContain(S_ID.wishOff)
    }
    // De ferieansvarlige ser at forekomsten ble tatt ut og knyttet til igjen.
    await somFerieansvarlig(async () => {
      const h = await registrering('adminB', fre, fre)
      const bilder = h.serier.filter((b) => b.medarbeider === alma && b.deler?.some((d) => d.status === S_ID.research && d.fra === fre))
      expect(bilder.map((b) => b.hendelse)).toEqual(['endring', 'unntak', 'gjenopprettet'])
    })
  })

  it('viser en periode ønsket erstattet, uten ønsket: dagene står, og perioden er kommet tilbake som en ny periode (#1153)', async () => {
    const man = uke.mandag(70)
    const fre = addDays(man, 4)
    const uka = dager(man, 5)
    await settDager(uka, S_ID.homeOffice)
    await settDager(uka, S_ID.wishOff)
    await avvisAlt(man)
    expect(await statuser(man, fre)).toEqual(uka.map((d) => `${d} ${S_ID.homeOffice}`))
    expect(new Set((await almas(man, fre)).map((o) => o.serie)).size).toBe(1)
    for (const person of UTEN_FERIEANSVAR) {
      const h = await registrering(person, man, fre)
      expect(kort(h.rader.filter((r) => r.medarbeider === alma && uka.includes(r.dato))).sort(), person).toEqual(uka.map((d) => `${d} -→${S_ID.homeOffice}`))
      expect(om(h, uka), person).not.toContain(S_ID.wishOff)
      // Kjent begrensning (docs/personal-database.md): periodens egen historikk viser at den gamle perioden ble tømt
      // da ønsket kom, og at en ny kom ved avslaget, i én revisjon; ønsket og avslaget vises ikke.
      const hjemme = h.serier.filter((b) => b.deler?.some((d) => d.status === S_ID.homeOffice && d.fra === man && d.til === fre))
      const serier = [...new Set(hjemme.map((b) => b.serie))]
      expect(serier, person).toHaveLength(2)
      expect(h.serier.filter((b) => b.serie === serier[0]).at(-1)!.deler, person).toEqual([])
      expect(h.serier.filter((b) => b.serie === serier[1]).map((b) => b.hendelse), person).toEqual(['endring'])
    }
  })
})

describe('en godkjent ferie som omgjøres til avvist', () => {
  /** Det de fire oppslagene gir om Alma på datoene, for en uten ferieansvar: radene kort, og alt som tekst. */
  async function sett(person: Person, datoer: readonly string[]) {
    const h = await registrering(person, datoer[0]!, datoer.at(-1)!)
    const s = await oversikt(person)
    const gammel = (await p.kall<Rad[]>(person, GAMMEL, [p.S, datoer[0], datoer.at(-1)])).filter((r) => r.medarbeider === alma)
    return {
      registrering: kort(h.rader.filter((r) => r.medarbeider === alma && datoer.includes(r.dato))).sort(),
      oversikt: kort(s.rader.filter((r) => r.medarbeider === alma && datoer.includes(r.dato))).sort(),
      gammel: kort(gammel).sort(),
      serier: [...bilderOm(h.serier, datoer), ...bilderOm(s.serier, datoer)],
      tekst: om(h, datoer) + om(s, datoer) + JSON.stringify(gammel),
    }
  }

  it('skjuler også ønsket ferien kom fra, og viser statusen ønsket erstattet, som om den sto hele tiden (#1153)', async () => {
    const man = uke.mandag(84)
    const ds = dager(man, 2)
    // Hjemmekontor mandag; så et ønske mandag–tirsdag med merknad, som godkjennes (ønsket blir Ferie med ny ID) og omgjøres til avvist.
    await settDager([man], S_ID.homeOffice)
    await settDager(ds, S_ID.wishOff, 'Hytta')
    const vedtak = await godkjennAlt(man)
    expect(await statuser(man, ds[1]!)).toEqual(ds.map((d) => `${d} ${S_ID.vacation}`))
    await omgjor(vedtak, 'avvist')
    // Avslaget gir tilbake det ønsket erstattet, også gjennom godkjenningen.
    expect(await statuser(man, ds[1]!)).toEqual([`${man} ${S_ID.homeOffice}`])

    const ventet = [`${man} -→${S_ID.homeOffice}`]
    for (const person of UTEN_FERIEANSVAR) {
      const x = await sett(person, ds)
      expect(x.registrering, person).toEqual(ventet)
      expect(x.oversikt, person).toEqual(ventet)
      expect(x.gammel, person).toEqual(ventet)
      expect(x.serier, person).toEqual([])
      for (const skjult of [S_ID.wishOff, S_ID.vacation, 'Hytta', 'ferieavslag']) expect(x.tekst, `${person}: ${skjult}`).not.toContain(skjult)
    }
    // Raden gjelder registreringen som står der nå.
    const h = await registrering('adminB', man, ds[1]!)
    expect(h.rader.filter((r) => r.medarbeider === alma && r.dato === man).map((r) => r.oppforing)).toEqual([(await almas(man, man))[0]!.id])

    await somFerieansvarlig(async () => {
      const f = await registrering('adminB', man, ds[1]!)
      expect(kort(f.rader.filter((r) => r.medarbeider === alma && r.dato === man))).toEqual([
        `${man} -→${S_ID.homeOffice}`,
        `${man} ${S_ID.homeOffice}→${S_ID.wishOff}`,
        `${man} ${S_ID.wishOff}→${S_ID.vacation}`,
        `${man} ${S_ID.vacation}→-`,
        `${man} -→${S_ID.homeOffice}`,
      ])
      expect(bilderOm(f.serier, ds).some((b) => b.deler?.some((d) => d.status === S_ID.wishOff && d.merknad === 'Hytta'))).toBe(true)
    })
  })

  it('skjuler hele kjeden når ønsket er godkjent, tilbakestilt, godkjent igjen og til slutt avvist', async () => {
    const man = uke.mandag(98)
    const ds = dager(man, 3)
    await settDager(ds, S_ID.wishOff)
    await omgjor(await godkjennAlt(man), 'ikke_vurdert')
    expect(await statuser(man, ds[2]!)).toEqual(ds.map((d) => `${d} ${S_ID.wishOff}`))
    await omgjor(await godkjennAlt(man), 'avvist')
    expect(await statuser(man, ds[2]!)).toEqual([])
    for (const person of UTEN_FERIEANSVAR) {
      const x = await sett(person, ds)
      expect([x.registrering, x.oversikt, x.gammel, x.serier], person).toEqual([[], [], [], []])
      expect(x.tekst, person).not.toContain(S_ID.wishOff)
      expect(x.tekst, person).not.toContain(S_ID.vacation)
    }
    await somFerieansvarlig(async () => {
      const f = await registrering('adminB', man, ds[2]!)
      expect(f.rader.filter((r) => r.medarbeider === alma && ds.includes(r.dato) && r.opphav === 'ferieavslag').map((r) => r.dato).sort()).toEqual(ds)
    })
  })

  it('skjuler ikke ønsket bak en godkjent ferie som står', async () => {
    const man = uke.mandag(112)
    const ds = dager(man, 2)
    await settDager(ds, S_ID.wishOff)
    await godkjennAlt(man)
    for (const person of UTEN_FERIEANSVAR)
      expect((await sett(person, ds)).registrering, person).toEqual(ds.flatMap((d) => [`${d} -→${S_ID.wishOff}`, `${d} ${S_ID.wishOff}→${S_ID.vacation}`]).sort())
  })
})
