/**
 * Avslaget gir tilbake det ønsket erstattet (#1153, Peder 20.12.2026 i #1115;
 * docs/personal.md §6.6, A-REV-02), mot testdatabasen bygd av migrasjonene,
 * i Sandkasse med syntetiske medarbeidere:
 *
 * - statusen ønsket ble byttet fra, og det som ble fjernet i samme lagring,
 *   står igjen etter avslaget, slik det sto (klokkeslett, merknad);
 * - en forekomst av en gjentakelse hører til gjentakelsen igjen;
 * - opphavet («hvem la inn statusen») er det samme som før ønsket;
 * - avslaget kan omgjøres også den dagen, og et nytt avslag gir det samme
 *   tilbake igjen.
 *
 * Prøvene er revisjonens reproduksjon (A2F-06) snudd til vedtatt atferd, med
 * kontroller for det som ikke skal gis tilbake. Historikken for andre enn de
 * ferieansvarlige prøves i `ferieavslag.historikk.db.test.ts`.
 */
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { byggFeriemiljo, ENDRE, OMGJOR, S_ID, type Miljo } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const LAGRE_SERIE = 'select public.personal_lagre_statusserie($1, $2, $3, null, null)'
const ENDRE_SERIE = 'select public.personal_endre_statusserie($1, $2, $3, $4, null, null, null)'
const OPPRETT = 'select public.personal_opprett_aktivitet($1, $2)'
const OPPHAV = 'select public.personal_statusopphav($1, $2, $3, $4)'
const REGISTRERING = 'select public.personal_registreringshistorikk($1, $2, $3, $4)'
const FRITAK = 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)'
const ukentlig = (fra: string, status: string) =>
  JSON.stringify([{ fra, anker: fra, status, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(fra) + 1], slutt: { type: 'antall', antall: 3 } } }])
const aktivitet = (start: string, personer: string[], status: string, tittel: string) =>
  JSON.stringify({ kategori: 'mote', tittel, beskrivelse: null, start, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'personer', personer, status } })
interface Opphav {
  lagt_inn?: { kl: string; slag: string; medarbeider?: string }
  endret?: { kl: string; slag: string }
}
const opphav = (dato: string, oppforing: string, person = 'adminB') => m.p.kall<Opphav>(person, OPPHAV, [m.p.S, m.alma, dato, oppforing])
const unntak = (dato: string) =>
  m.tabell('select 1 from personal.statusserieunntak u join personal.statusserier s on s.id = u.serie_id where s.medarbeider_id = $1 and u.dato = $2', [m.alma, dato])
/** Avviser Almas ønske som begynner `fra`, og gir vedtaket. */
async function avvis(fra: string): Promise<string> {
  const o = (await m.onskeFor(m.alma, fra))!
  const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
  return (await m.bekreft([v])).vedtak[0]!
}
const omgjor = async (vedtak: string, beslutning: 'godkjent' | 'avvist' | 'ikke_vurdert') =>
  (await m.p.kall<{ vedtak: string | null }>('systemarkitekt', OMGJOR, [m.p.S, vedtak, beslutning, (await m.vedtaket(vedtak)).omgjorbare])).vedtak

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

describe('avslaget gir tilbake det ønsket erstattet', () => {
  it('en forekomst av en gjentakelse står igjen og hører til gjentakelsen (A2F-06)', async () => {
    const man = uke.mandag(14)
    const fre = addDays(man, 4)
    await m.p.kall('adminB', LAGRE_SERIE, [m.p.S, m.alma, ukentlig(fre, S_ID.homeOffice)])
    const serie = (await m.rader(m.alma, fre))[0]!.serie
    expect(serie).toBeTruthy()
    await m.legg('vanligB', m.alma, m.dager(man, 4), S_ID.wishOff)
    await m.bytt('vanligB', m.alma, [fre], S_ID.homeOffice, S_ID.wishOff)
    expect(await unntak(fre)).toHaveLength(1)
    await avvis(man)

    // Uka er tom, bortsett fra fredagen som hadde Hjemmekontor før ønsket; de senere forekomstene står.
    expect(await m.statuser(m.alma, man, addDays(fre, 14))).toEqual([fre, addDays(fre, 7), addDays(fre, 14)].map((d) => `${d} ${S_ID.homeOffice}`))
    const tilbake = (await m.rader(m.alma, fre))[0]!
    expect(tilbake.serie).toBe(serie)
    expect(await unntak(fre)).toEqual([])
    // Opphavet er som for de andre forekomstene: den som la inn gjentakelsen, da den ble lagt inn.
    const neste = (await m.rader(m.alma, addDays(fre, 7)))[0]!
    expect(await opphav(fre, tilbake.id)).toEqual(await opphav(addDays(fre, 7), neste.id))
  })

  it('en enkeltstående status står igjen med klokkeslettet og merknaden, og med opphavet den hadde', async () => {
    const man = uke.mandag(21)
    await m.p.kall('vanligB', ENDRE, [
      m.p.S,
      JSON.stringify([{ medarbeider: m.alma, dato: man, oppforing: null, revisjon: null, status: S_ID.homeOffice, tid: { start: 480, end: 720 }, merknad: 'Hjemme til lunsj' }]),
    ])
    const foer = (await m.rader(m.alma, man))[0]!
    const opphavFoer = await opphav(man, foer.id)
    expect(opphavFoer.lagt_inn).toMatchObject({ slag: 'egen', medarbeider: m.alma })
    await m.bytt('vanligB', m.alma, [man], S_ID.homeOffice, S_ID.wishOff)
    await avvis(man)

    const etter = await m.rader(m.alma, man)
    expect(etter).toHaveLength(1)
    expect(etter[0]).toMatchObject({ status: S_ID.homeOffice, tid: { start: 480, end: 720 }, merknad: 'Hjemme til lunsj' })
    expect(etter[0]!.id).not.toBe(foer.id)
    // «Lagt inn» er Alma den gangen, ikke den ferieansvarlige ved avslaget; det gjelder alle som spør.
    for (const person of ['adminB', 'arkitektB', 'vanligB']) expect(await opphav(man, etter[0]!.id, person), person).toEqual(opphavFoer)
  })

  it('det som ble fjernet i samme lagring som ønsket kom, står også igjen', async () => {
    const man = uke.mandag(28)
    await m.legg('vanligB', m.alma, [man], S_ID.homeOffice)
    await m.legg('vanligB', m.alma, [man], S_ID.meeting, 'Fagmøte')
    const rader = await m.rader(m.alma, man)
    const hjemme = rader.find((o) => o.status === S_ID.homeOffice)!
    const mote = rader.find((o) => o.status === S_ID.meeting)!
    // Flervalget: Hjemmekontor byttes til ønsket, og møtet tas ut i samme lagring.
    await m.p.kall('vanligB', ENDRE, [
      m.p.S,
      JSON.stringify([
        { medarbeider: m.alma, dato: man, oppforing: hjemme.id, revisjon: hjemme.revisjon, status: S_ID.wishOff },
        { medarbeider: m.alma, dato: man, oppforing: mote.id, revisjon: mote.revisjon, status: null },
      ]),
    ])
    expect(await m.statuser(m.alma, man)).toEqual([`${man} ${S_ID.wishOff}`])
    await avvis(man)
    expect(await m.statuser(m.alma, man)).toEqual([`${man} ${S_ID.homeOffice}`, `${man} ${S_ID.meeting}`].sort())
    expect((await m.rader(m.alma, man)).find((o) => o.status === S_ID.meeting)!.merknad).toBe('Fagmøte')
  })

  it('avslaget kan omgjøres også dagen der noe ble gitt tilbake, og et nytt avslag gir det tilbake igjen', async () => {
    const man = uke.mandag(35)
    const tir = addDays(man, 1)
    const dager = m.dager(man, 3)
    await m.legg('vanligB', m.alma, [tir], S_ID.homeOffice)
    const opphavFoer = await opphav(tir, (await m.rader(m.alma, tir))[0]!.id)
    await m.legg('vanligB', m.alma, [man, addDays(man, 2)], S_ID.wishOff)
    await m.bytt('vanligB', m.alma, [tir], S_ID.homeOffice, S_ID.wishOff)
    const avslag = await avvis(man)
    expect(await m.statuser(m.alma, man, dager[2])).toEqual([`${tir} ${S_ID.homeOffice}`])

    // Hjemmekontor står der bare fordi avslaget ga den tilbake: hele ønsket kan omgjøres.
    expect((await m.vedtaket(avslag)).omgjorbare).toEqual(dager)
    const godkjent = (await omgjor(avslag, 'godkjent'))!
    expect(await m.statuser(m.alma, man, dager[2])).toEqual(dager.map((d) => `${d} ${S_ID.vacation}`))
    expect(await m.godkjente(m.alma, man, dager[2])).toEqual(dager)

    // Ferien omgjøres til avvist: Hjemmekontor står igjen, fortsatt lagt inn av Alma.
    const nyttAvslag = (await omgjor(godkjent, 'avvist'))!
    expect(await m.statuser(m.alma, man, dager[2])).toEqual([`${tir} ${S_ID.homeOffice}`])
    const tilbake = (await m.rader(m.alma, tir))[0]!
    expect(await opphav(tir, tilbake.id)).toEqual(opphavFoer)

    // Til «Ikke vurdert» og avvist en gang til: det samme.
    expect((await m.vedtaket(nyttAvslag)).omgjorbare).toEqual(dager)
    await omgjor(nyttAvslag, 'ikke_vurdert')
    expect(await m.statuser(m.alma, man, dager[2])).toEqual(dager.map((d) => `${d} ${S_ID.wishOff}`))
    const tredje = await avvis(man)
    expect(await m.statuser(m.alma, man, dager[2])).toEqual([`${tir} ${S_ID.homeOffice}`])

    // Endrer Alma statusen etterpå, er dagen hennes egen: avslaget kan ikke lenger omgjøres der.
    const hjemme = (await m.rader(m.alma, tir))[0]!
    await m.p.kall('vanligB', ENDRE, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: tir, oppforing: hjemme.id, revisjon: hjemme.revisjon, status: S_ID.homeOffice, merknad: 'Venter på rørlegger' }])])
    expect((await m.vedtaket(tredje)).omgjorbare).toEqual([man, dager[2]])
  })

  it('en status med vaktfritak står igjen med fritaket, og avslaget kan fortsatt omgjøres den dagen', async () => {
    const man = uke.mandag(91)
    await m.legg('vanligB', m.alma, [man], S_ID.away)
    const borte = (await m.rader(m.alma, man))[0]!
    await m.p.kall('arkitektB', FRITAK, [m.p.S, m.alma, man, borte.revisjon, borte.fritak_revisjon])
    // Den lokale administratoren (ikke ferieansvarlig) ser fritaket i opphavet og historikken.
    const opphavFoer = await opphav(man, borte.id, 'arkitektB')
    const historikk = async () =>
      (await m.p.kall<{ rader: { kl: string; etter: unknown }[] }>('arkitektB', REGISTRERING, [m.p.S, m.alma, man, man])).rader.map((r) => [r.kl, r.etter])
    const historikkFoer = await historikk()
    expect(JSON.stringify(historikkFoer)).toContain('fritak')
    await m.bytt('vanligB', m.alma, [man], S_ID.away, S_ID.wishOff)
    const avslag = await avvis(man)

    const etter = await m.rader(m.alma, man)
    expect(etter).toHaveLength(1)
    expect(etter[0]).toMatchObject({ status: S_ID.away, fritak: true })
    // Fritaket skrives sammen med statusen: det er ikke en endring etter avslaget, verken for omgjøringen …
    expect((await m.vedtaket(avslag)).omgjorbare).toEqual([man])
    // … eller for den som ikke skal se avslaget: opphavet og historikken er som før ønsket.
    expect(await opphav(man, etter[0]!.id, 'arkitektB')).toEqual(opphavFoer)
    expect(await historikk()).toEqual(historikkFoer)
  })
})

describe('det som ikke gis tilbake', () => {
  it('en status fra en felles aktivitet kommer tilbake av seg selv, én gang', async () => {
    const man = uke.mandag(42)
    await m.p.kall('adminB', OPPRETT, [m.p.S, aktivitet(man, [m.alma], S_ID.meeting, 'Fagdag')])
    await m.legg('vanligB', m.alma, [man], S_ID.wishOff)
    expect(await m.statuser(m.alma, man)).toEqual([`${man} ${S_ID.wishOff}`])
    await avvis(man)
    const rader = await m.rader(m.alma, man)
    expect(rader.map((o) => o.status)).toEqual([S_ID.meeting])
    expect(rader[0]!.aktivitet).toBeTruthy()
  })

  it('en forekomst av en gjentakelse som er slettet siden, kommer ikke tilbake', async () => {
    const man = uke.mandag(49)
    const fre = addDays(man, 4)
    await m.p.kall('adminB', LAGRE_SERIE, [m.p.S, m.alma, ukentlig(fre, S_ID.research)])
    const serie = (await m.rader(m.alma, fre))[0]!.serie!
    await m.bytt('vanligB', m.alma, [fre], S_ID.research, S_ID.wishOff)
    const { revisjon } = (await m.p.kall<{ id: string; revisjon: number }[]>('adminB', 'select public.personal_statusserier($1)', [m.p.S])).find((s) => s.id === serie)!
    await m.p.kall('adminB', ENDRE_SERIE, [m.p.S, serie, revisjon, '[]'])
    await avvis(fre)
    expect(await m.statuser(m.alma, man, addDays(fre, 14))).toEqual([])
  })

  it('et ønske lagt på en tom dag gir ingenting tilbake, og ferieønsker som avvises i samme bekreftelse, behandles hver for seg', async () => {
    const man = uke.mandag(56)
    const tir = addDays(man, 1)
    await m.legg('vanligB', m.alma, [man], S_ID.wishOff)
    await m.legg('adminB', m.annen, [tir], S_ID.homeOffice)
    await m.bytt('adminB', m.annen, [tir], S_ID.homeOffice, S_ID.wishOff)
    const onsker = [(await m.onskeFor(m.alma, man))!, (await m.onskeFor(m.annen, tir))!]
    const vurderinger = []
    for (const o of onsker) vurderinger.push((await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!)
    expect(await m.bekreft(vurderinger)).toMatchObject({ avvist: 2 })
    expect(await m.statuser(m.alma, man, tir)).toEqual([])
    expect(await m.statuser(m.annen, man, tir)).toEqual([`${tir} ${S_ID.homeOffice}`])
  })
})
