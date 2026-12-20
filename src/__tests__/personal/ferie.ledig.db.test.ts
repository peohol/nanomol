/**
 * Ferievedtakene og kalenderen (#1153, Peder 20.12.2026 i #1115;
 * docs/personal.md §6.6, A-REV-01 og A-REV-03), mot testdatabasen bygd av
 * migrasjonene, i Sandkasse med syntetiske medarbeidere:
 *
 * - en dag der det eneste som står, er en status fra en felles aktivitet, er
 *   ledig for ferie ved omgjøring i Arkiv og «Gjenopprett» etter en sak;
 * - bekreftelsen gjelder bare datoene fra i dag.
 *
 * Prøvene er revisjonens reproduksjoner (A2F-03, A2F-10) snudd til vedtatt
 * atferd, med kontroller for det som ikke skal endres.
 */
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { byggFeriemiljo, GJENOPPRETT_SAK, OMGJOR, S_ID, type Miljo } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const OPPRETT = 'select public.personal_opprett_aktivitet($1, $2)'
const aktivitet = (start: string, personer: string[], status: string, tittel: string) =>
  JSON.stringify({ kategori: 'mote', tittel, beskrivelse: null, start, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'personer', personer, status } })

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

describe('en dag med bare en status fra en felles aktivitet er ledig for ferie', () => {
  it('avvist → godkjent gir ferien også dagen der møtet fra aktiviteten kom tilbake, med godkjenning', async () => {
    const man = uke.mandag(14)
    const ons = addDays(man, 2)
    await m.p.kall('adminB', OPPRETT, [m.p.S, aktivitet(ons, [m.alma], S_ID.meeting, 'Fagdag')])
    await m.legg('vanligB', m.alma, m.dager(man, 5), S_ID.wishOff)
    const o = (await m.onskeFor(m.alma, man))!
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
    const avslag = (await m.bekreft([v])).vedtak[0]!
    // Møtet fra aktiviteten kommer tilbake av seg selv når ønsket er borte.
    expect(await m.statuser(m.alma, man, addDays(man, 4))).toEqual([`${ons} ${S_ID.meeting}`])

    const ved = await m.vedtaket(avslag)
    expect(ved.omgjorbare).toEqual(m.dager(man, 5))
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'godkjent', ved.omgjorbare])
    expect(await m.statuser(m.alma, man, addDays(man, 4))).toEqual(m.dager(man, 5).map((d) => `${d} ${S_ID.vacation}`))
    expect(await m.godkjente(m.alma, man, addDays(man, 4))).toEqual(m.dager(man, 5))

    // Fjernes ferien den dagen, kommer møtet tilbake.
    await m.fjern('vanligB', m.alma, [ons], S_ID.vacation)
    expect(await m.statuser(m.alma, ons)).toEqual([`${ons} ${S_ID.meeting}`])
  })

  it('avvist → «Ikke vurdert» gir ønsket tilbake også den dagen', async () => {
    const man = uke.mandag(21)
    const tir = addDays(man, 1)
    await m.p.kall('adminB', OPPRETT, [m.p.S, aktivitet(tir, [m.alma], S_ID.teaching, 'Internundervisning')])
    const avslag = await m.behandle(man, 3, 'avvis')
    expect(await m.statuser(m.alma, man, addDays(man, 2))).toEqual([`${tir} ${S_ID.teaching}`])
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'ikke_vurdert', (await m.vedtaket(avslag)).omgjorbare])
    expect(await m.statuser(m.alma, man, addDays(man, 2))).toEqual(m.dager(man, 3).map((d) => `${d} ${S_ID.wishOff}`))
  })

  it('godkjent ferie som fjernes en dag med en aktivitet, kan gjenopprettes fra saken og får godkjenningen igjen', async () => {
    const man = uke.mandag(28)
    const ons = addDays(man, 2)
    const vedtak = await m.behandle(man, 5, 'godkjenn')
    // Aktiviteten kommer etter godkjenningen: Alma får ingen status (ferien står), kollegaen får den.
    await m.p.kall('adminB', OPPRETT, [m.p.S, aktivitet(ons, [m.alma, m.annen], S_ID.teaching, 'Internundervisning')])
    expect(await m.statuser(m.alma, ons)).toEqual([`${ons} ${S_ID.vacation}`])
    // Alma sletter ferien onsdag: statusen fra aktiviteten kommer med en gang.
    await m.fjern('vanligB', m.alma, [ons], S_ID.vacation)
    expect(await m.statuser(m.alma, ons)).toEqual([`${ons} ${S_ID.teaching}`])

    const sak = (await m.saker()).find((s) => s.vedtak.id === vedtak)!
    expect(sak.fjernet).toEqual([ons])
    expect(sak.gjenopprettbare).toEqual([ons])
    await m.p.kall('systemarkitekt', GJENOPPRETT_SAK, [m.p.S, sak.id, [ons]])
    expect(await m.statuser(m.alma, man, addDays(man, 4))).toEqual(m.dager(man, 5).map((d) => `${d} ${S_ID.vacation}`))
    expect(await m.godkjente(m.alma, man, addDays(man, 4))).toEqual(m.dager(man, 5))
    // Kollegaen er urørt.
    expect(await m.statuser(m.annen, ons)).toEqual([`${ons} ${S_ID.teaching}`])
  })

  it('kontroll: en dag med en håndsatt status er ikke ledig, heller ikke når statusen fra en aktivitet er endret for hånd', async () => {
    const man = uke.mandag(35)
    const [tir, ons] = [addDays(man, 1), addDays(man, 2)]
    await m.p.kall('adminB', OPPRETT, [m.p.S, aktivitet(ons, [m.alma], S_ID.meeting, 'Fagdag')])
    const avslag = await m.behandle(man, 3, 'avvis')
    // Etter avslaget legger Alma selv inn Hjemmekontor tirsdag og skriver en merknad på møtet onsdag.
    await m.legg('vanligB', m.alma, [tir], S_ID.homeOffice)
    const mote = (await m.rader(m.alma, ons))[0]!
    await m.p.kall('vanligB', 'select public.personal_endre_kalender($1, $2)', [m.p.S, JSON.stringify([
      { medarbeider: m.alma, dato: ons, oppforing: mote.id, revisjon: mote.revisjon, status: S_ID.meeting, merknad: 'Kommer litt sent' },
    ])])

    const ved = await m.vedtaket(avslag)
    expect(ved.omgjorbare).toEqual([man])
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'godkjent', ved.omgjorbare])
    expect(await m.statuser(m.alma, man, ons)).toEqual([`${man} ${S_ID.vacation}`, `${tir} ${S_ID.homeOffice}`, `${ons} ${S_ID.meeting}`])
    expect(await m.godkjente(m.alma, man, ons)).toEqual([man])
  })
})

describe('bekreftelsen gjelder bare datoene fra i dag', () => {
  /** Et ønske fra tre dager før i dag til fire dager etter, lagt inn av planleggeren. */
  async function paabegynt(medarbeider: string) {
    const d = m.dager(addDays(m.iDag, -3), 8)
    await m.legg('adminB', medarbeider, d, S_ID.wishOff)
    const o = (await m.onsker()).find((x) => x.medarbeider === medarbeider && x.fra === d[0])!
    expect(o.datoer).toEqual(d)
    return { d, o, passert: d.filter((x) => x < m.iDag), fremover: d.filter((x) => x >= m.iDag) }
  }

  it('et avslag av et ønske som har begynt, lar de passerte dagene stå; vedtaket og omgjøringen gjelder fra i dag', async () => {
    const { d, o, passert, fremover } = await paabegynt(m.annen)
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'avvis' }], null))!
    const avslag = (await m.bekreft([v])).vedtak[0]!
    expect(await m.statuser(m.annen, d[0]!, d.at(-1)!)).toEqual(passert.map((x) => `${x} ${S_ID.wishOff}`))
    const ved = await m.vedtaket(avslag)
    expect(ved).toMatchObject({ fra: fremover[0], til: fremover.at(-1) })
    expect(ved.omgjorbare).toEqual(fremover)
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'ikke_vurdert', ved.omgjorbare])
    expect(await m.statuser(m.annen, d[0]!, d.at(-1)!)).toEqual(d.map((x) => `${x} ${S_ID.wishOff}`))
    await m.fjern('adminB', m.annen, d)
  })

  it('en godkjenning gir ferie og godkjenning bare fra i dag', async () => {
    const { d, o, passert, fremover } = await paabegynt(m.annen)
    const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!
    expect(await m.bekreft([v])).toMatchObject({ godkjent: 1, avvist: 0 })
    expect(await m.statuser(m.annen, d[0]!, d.at(-1)!)).toEqual([
      ...passert.map((x) => `${x} ${S_ID.wishOff}`),
      ...fremover.map((x) => `${x} ${S_ID.vacation}`),
    ])
    expect(await m.godkjente(m.annen, d[0]!, d.at(-1)!)).toEqual(fremover)
  })

  it('kontroll: et ønske som begynner i dag eller senere, behandles i sin helhet', async () => {
    const man = uke.mandag(49)
    const vedtak = await m.behandle(man, 4, 'godkjenn')
    expect(await m.vedtaket(vedtak)).toMatchObject({ fra: man, til: addDays(man, 3) })
    expect(await m.godkjente(m.alma, man, addDays(man, 3))).toEqual(m.dager(man, 4))
  })
})
