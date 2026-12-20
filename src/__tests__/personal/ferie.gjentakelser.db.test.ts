/**
 * En registrering ferieflyten gir tilbake, hører til gjentakelsen den ble
 * tatt ut av (#1145, docs/personal.md §6.6; funnet av forløpssimulatoren i
 * revisjonen #1072, frø 1016).
 *
 * Forløpet fra frøet: en periode med «Ønske om fri» over en helg endres som
 * en gjentakelse fra den femte dagen («Denne og alle fremtidige»), den
 * ferieansvarlige godkjenner dagene som står igjen, og vedtaket omgjøres til
 * «Ikke vurdert». Før sto ønsket da to steder: i en ny periode, og i den
 * gamle gjentakelsen med et unntak på hver dato. Prøvene var røde før
 * migrasjonen `*_personal_ferie_gjentakelse.sql` (ikke kontrollprøvene).
 *
 * Sandkasse (`feriemiljo.ts`), bare syntetiske medarbeidere; hver prøve har
 * sin egen medarbeider.
 */
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { serieendringFra, type Seriedel, type Serieunntak } from '@delt/personal/statusserier'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { byggFeriemiljo, OMGJOR, S_ID, type Miljo, type Onske } from './feriemiljo'

interface Serie {
  id: string
  medarbeider: string
  revisjon: number
  deler: Seriedel[]
  unntak: Serieunntak[]
}

let m: Miljo
const uke = ukefordeler(() => m.iDag, 6)

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

const LAGRE_SERIE = 'select public.personal_lagre_statusserie($1, $2, $3, $4, $5)'
const ENDRE_SERIE = 'select public.personal_endre_statusserie($1, $2, $3, $4, $5, $6, $7)'
const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

const serier = async (medarbeider: string) =>
  (await m.p.kall<Serie[]>('arkitektB', 'select public.personal_statusserier($1)', [m.p.S])).filter((s) => s.medarbeider === medarbeider)

/** Kaller funksjonen; ved konflikter (opptatte datoer) en gang til med dem valgt bort, som i dialogen. */
async function utenKonflikter(sql: string, args: (utelat: string[] | null) => unknown[]): Promise<void> {
  const f = await m.p.feil('adminB', sql, args(null))
  if (!f) return
  expect(f.code, f.message).toBe('22023')
  const { konflikter } = JSON.parse(f.detail ?? '{}') as { konflikter: { dato: string }[] }
  await m.p.kall('adminB', sql, args(konflikter.map((k) => k.dato)))
}

/**
 * Gjentakelsene, registreringene og unntakene for medarbeideren, uten det som
 * skifter ved hver lagring (registreringens ID og revisjon): det en omgjøring
 * til «Ikke vurdert» skal sette tilbake.
 */
async function bilde(medarbeider: string, fra: string, til: string) {
  const rader = await m.tabell<{ dato: string; status: string; serie: string | null }>(
    `select to_char(o.dato, 'YYYY-MM-DD') as dato, o.status_id as status, o.serie
     from personal.oppforinger o where o.medarbeider_id = $1 and o.dato between $2 and $3 order by o.dato, o.status_id`,
    [medarbeider, fra, til],
  )
  const deler = await m.tabell<{ serie: string; status: string; fra: string; til: string | null; frekvens: string }>(
    `select d.serie_id as serie, d.status_id as status, to_char(d.fra, 'YYYY-MM-DD') as fra, to_char(d.til, 'YYYY-MM-DD') as til, d.regel ->> 'frekvens' as frekvens
     from personal.statusserier s join personal.statusseriedeler d on d.serie_id = s.id
     where s.medarbeider_id = $1 order by d.fra, d.serie_id`,
    [medarbeider],
  )
  const unntak = await m.tabell<{ serie: string; dato: string; art: string }>(
    `select u.serie_id as serie, to_char(u.dato, 'YYYY-MM-DD') as dato, u.art
     from personal.statusserier s join personal.statusserieunntak u on u.serie_id = s.id
     where s.medarbeider_id = $1 order by u.dato, u.serie_id`,
    [medarbeider],
  )
  return { rader, deler, unntak }
}

const onsketMed = async (medarbeider: string, dato: string, art: Onske['art'] = 'onske') =>
  (await m.onsker()).find((o) => o.medarbeider === medarbeider && o.art === art && o.datoer.includes(dato))!

/** Ønsket som dekker datoen, vurdert i sin helhet og bekreftet. Gir vedtakets ID. */
async function vedta(medarbeider: string, dato: string, vurdering: 'godkjenn' | 'avvis', art: Onske['art'] = 'onske'): Promise<string> {
  const o = await onsketMed(medarbeider, dato, art)
  const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering }], null))!
  return (await m.bekreft([v])).vedtak[0]!
}
const omgjor = async (vedtak: string, beslutning: 'godkjent' | 'avvist' | 'ikke_vurdert') =>
  m.p.kall<{ vedtak: string | null }>('systemarkitekt', OMGJOR, [m.p.S, vedtak, beslutning, (await m.vedtaket(vedtak)).omgjorbare])

/**
 * Forløpet fra frø 1016 for medarbeideren: «Ønske om fri» lørdag–fredag som
 * én periode, endret som en gjentakelse fra onsdag («Denne og alle
 * fremtidige»: Forskning den samme ukedagen hver måned). Igjen står ønsket
 * lørdag–tirsdag som forekomster av en gjentakelse som ikke lenger er en
 * periode. Gir lørdagen og gjentakelsens ID.
 */
async function periodeEndretSomGjentakelse(medarbeider: string, man: string): Promise<{ lor: string; tir: string; serie: string }> {
  const lor = addDays(man, -2)
  await m.legg('adminB', medarbeider, m.dager(lor, 7), S_ID.wishOff)
  const [periode, ...flere] = await serier(medarbeider)
  expect(flere).toEqual([])
  expect(periode!.deler.map((d) => [d.fra, d.til, d.status])).toEqual([[lor, addDays(man, 4), S_ID.wishOff]])
  const regel: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: { type: 'antall', antall: 2 } }
  const e = serieendringFra(periode!, { omfang: 'fremtidige', dato: addDays(man, 2), iDag: m.iDag, handling: 'endre', endring: { status: S_ID.research }, regel })
  await utenKonflikter(ENDRE_SERIE, (utelat) => [m.p.S, periode!.id, periode!.revisjon, JSON.stringify(e.deler), null, json(utelat), JSON.stringify(e.unntak)])
  const tir = addDays(man, 1)
  expect(await m.statuser(medarbeider, lor, addDays(man, 4))).toEqual([...m.dager(lor, 4).map((d) => `${d} ${S_ID.wishOff}`), `${addDays(man, 2)} ${S_ID.research}`])
  return { lor, tir, serie: periode!.id }
}

describe('omgjøring til «Ikke vurdert» der ønsket er forekomster av en gjentakelse (#1145)', () => {
  it('godkjent → «Ikke vurdert»: ønsket står igjen ett sted, i gjentakelsen det ble tatt ut av (frø 1016)', async () => {
    const hvem = m.id('Tobias Lunde')
    const man = uke.mandag(28)
    const { lor, tir, serie } = await periodeEndretSomGjentakelse(hvem, man)
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, lor, slutt)
    expect(for_.rader.filter((r) => r.status === S_ID.wishOff).map((r) => r.serie)).toEqual([serie, serie, serie, serie])

    const vedtak = await vedta(hvem, man, 'godkjenn')
    expect(await m.statuser(hvem, lor, tir)).toEqual(m.dager(lor, 4).map((d) => `${d} ${S_ID.vacation}`))
    expect(await m.godkjente(hvem, lor, tir)).toEqual(m.dager(lor, 4))

    await omgjor(vedtak, 'ikke_vurdert')
    const etter = await bilde(hvem, lor, slutt)
    // Én gjentakelse har ønsket (ingen ny periode oppå den gamle delen), uten unntak, med de fire dagene som forekomster.
    expect(etter.deler.filter((d) => d.status === S_ID.wishOff)).toEqual([{ serie, status: S_ID.wishOff, fra: lor, til: tir, frekvens: 'dag' }])
    expect(etter.unntak.filter((u) => u.dato <= tir)).toEqual([])
    expect(etter).toEqual(for_)
    expect(await m.godkjente(hvem, lor, tir)).toEqual([])
    expect((await onsketMed(hvem, man)).datoer).toEqual(m.dager(lor, 4))
  })

  it('avvist → «Ikke vurdert»: ønsket som kommer tilbake, er forekomster av den samme gjentakelsen', async () => {
    const hvem = m.id('Sanna Myhre')
    const man = uke.mandag(28)
    const { lor, tir, serie } = await periodeEndretSomGjentakelse(hvem, man)
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, lor, slutt)

    const avslag = await vedta(hvem, man, 'avvis')
    expect(await m.statuser(hvem, lor, tir)).toEqual([])
    expect((await bilde(hvem, lor, slutt)).unntak.filter((u) => u.dato <= tir).map((u) => [u.serie, u.art])).toEqual(m.dager(lor, 4).map(() => [serie, 'slettet']))

    await omgjor(avslag, 'ikke_vurdert')
    expect(await bilde(hvem, lor, slutt)).toEqual(for_)
  })

  it('godkjent → avvist → «Ikke vurdert»: også da står ønsket igjen bare i gjentakelsen', async () => {
    const hvem = m.id('Ingrid Falk')
    const man = uke.mandag(28)
    const { lor, tir } = await periodeEndretSomGjentakelse(hvem, man)
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, lor, slutt)

    const godkjent = await vedta(hvem, man, 'godkjenn')
    const avslag = (await omgjor(godkjent, 'avvist')).vedtak!
    expect(await m.statuser(hvem, lor, tir)).toEqual([])
    await omgjor(avslag, 'ikke_vurdert')
    expect(await bilde(hvem, lor, slutt)).toEqual(for_)
  })

  it('et ønske som gjentas hver uke: datoen som ble godkjent og omgjort, er en forekomst av gjentakelsen igjen', async () => {
    const hvem = m.annen
    const man = uke.mandag(28)
    const fre = addDays(man, 4)
    const del: Seriedel = { fra: fre, anker: fre, status: S_ID.wishOff, regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'antall', antall: 3 } } }
    await utenKonflikter(LAGRE_SERIE, (utelat) => [m.p.S, hvem, JSON.stringify([del]), null, json(utelat)])
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, man, slutt)
    expect(for_.rader.map((r) => r.dato)).toEqual([fre, addDays(fre, 7), addDays(fre, 14)])
    const serie = for_.rader[0]!.serie
    expect(serie).not.toBeNull()

    const vedtak = await vedta(hvem, addDays(fre, 7), 'godkjenn')
    expect((await bilde(hvem, man, slutt)).unntak.map((u) => [u.serie, u.dato, u.art])).toEqual([[serie, addDays(fre, 7), 'endret']])
    await omgjor(vedtak, 'ikke_vurdert')
    expect(await bilde(hvem, man, slutt)).toEqual(for_)
  })

  it('godkjent ferie som gjentas hver uke: en dato som fjernes og gjenopprettes fra saken, er en forekomst av gjentakelsen igjen', async () => {
    const hvem = m.id('Jonas Vik')
    const man = uke.mandag(28)
    const fre = addDays(man, 4)
    const del: Seriedel = { fra: fre, anker: fre, status: S_ID.vacation, regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'antall', antall: 2 } } }
    await utenKonflikter(LAGRE_SERIE, (utelat) => [m.p.S, hvem, JSON.stringify([del]), null, json(utelat)])
    // Hver fredag er sitt eget «Ferie uten ledergodkjenning»; den første godkjennes.
    await vedta(hvem, fre, 'godkjenn', 'ferie')
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, man, slutt)
    expect(for_.unntak).toEqual([])

    await m.fjern('adminB', hvem, [fre], S_ID.vacation)
    expect((await bilde(hvem, man, slutt)).unntak.map((u) => [u.dato, u.art])).toEqual([[fre, 'slettet']])
    const sak = (await m.saker()).find((s) => s.medarbeider === hvem)!
    await m.p.kall('systemarkitekt', 'select public.personal_gjenopprett_feriesak($1, $2, $3)', [m.p.S, sak.id, sak.gjenopprettbare])
    expect(await bilde(hvem, man, slutt)).toEqual(for_)
    expect(await m.godkjente(hvem, man, slutt)).toEqual([fre])
  })

  it('kontroll: en vanlig periode der dagene i midten godkjennes og omgjøres, er den samme perioden som før', async () => {
    const hvem = m.alma
    const man = uke.mandag(28)
    await m.legg('adminB', hvem, m.dager(man, 5), S_ID.wishOff)
    const slutt = addDays(man, 40)
    const for_ = await bilde(hvem, man, slutt)
    expect(for_.deler.map((d) => [d.fra, d.til])).toEqual([[man, addDays(man, 4)]])

    const o = await onsketMed(hvem, man)
    const midten = { fra: addDays(man, 1), til: addDays(man, 2), vurdering: 'godkjenn' as const }
    const v = (await m.vurder(o, [{ fra: man, til: man }, midten, { fra: addDays(man, 3), til: addDays(man, 4) }], null))!
    const vedtak = (await m.bekreft([v])).vedtak[0]!
    expect(await m.godkjente(hvem, man, slutt)).toEqual([midten.fra, midten.til])

    await omgjor(vedtak, 'ikke_vurdert')
    expect(await bilde(hvem, man, slutt)).toEqual(for_)
  })

  it('kontroll: et ønske som er endret etter at det ble tatt ut av gjentakelsen, knyttes ikke til den', async () => {
    const hvem = m.id('Emil Østby')
    const man = uke.mandag(28)
    const fre = addDays(man, 4)
    const del: Seriedel = { fra: fre, anker: fre, status: S_ID.wishOff, regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'antall', antall: 2 } } }
    await utenKonflikter(LAGRE_SERIE, (utelat) => [m.p.S, hvem, JSON.stringify([del]), null, json(utelat)])
    const vedtak = await vedta(hvem, fre, 'godkjenn')
    // Ferien får en merknad etter godkjenningen, så registreringen er ikke lenger lik forekomsten gjentakelsen hadde.
    const [ferie] = await m.rader(hvem, fre)
    await m.p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [m.p.S, JSON.stringify([{ medarbeider: hvem, dato: fre, oppforing: ferie!.id, revisjon: ferie!.revisjon, status: S_ID.vacation, merknad: 'Hytta' }])])
    await omgjor(vedtak, 'ikke_vurdert')
    const etter = await bilde(hvem, man, addDays(man, 6))
    expect(etter.rader).toEqual([{ dato: fre, status: S_ID.wishOff, serie: null }])
    expect(etter.unntak.map((u) => [u.dato, u.art])).toEqual([[fre, 'endret']])
  })
})
