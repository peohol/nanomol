/**
 * «Gjenopprett» i Endringer (fanen Ferie) når ferien står igjen uten
 * godkjenning (#1154, Peder 20.12.2026 i #1115; docs/personal.md §6.6,
 * A-REV-06), mot testdatabasen bygd av migrasjonene, i Sandkasse med
 * syntetiske medarbeidere.
 *
 * Den første prøven er revisjonens reproduksjon A2F-08 snudd til vedtatt
 * atferd: en publisert vakt erstatter godkjent ferie, publiseringen trekkes
 * tilbake, og saken kan gi datoen godkjenningen igjen. De andre prøver det
 * samme når medarbeideren selv har lagt ferien inn igjen, og det som ikke
 * skal endres.
 */
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, settPublisertTil } from './database'
import { byggFeriemiljo, GJENOPPRETT_SAK, S_ID, type Miljo, type Sak } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
interface Kladd {
  kladd: { revisjon: number } | null
  sistePublisering: { id: number } | null
}
const kladd = () => m.p.kall<Kladd>('adminB', KLADD, [m.p.S])
async function publiser() {
  const k = await kladd()
  const f = await m.p.feil('adminB', PUBLISER, [m.p.S, k.kladd!.revisjon, 0])
  if (f?.code === 'PT428') await m.p.kall('adminB', PUBLISER, [m.p.S, k.kladd!.revisjon, (JSON.parse(f.detail!) as { udekket: number }).udekket])
  else if (f) throw new Error(f.message)
}
const sakFor = async (vedtak: string) => (await m.saker()).find((s) => s.vedtak.id === vedtak)
const gjenopprett = (sak: Sak, datoer: readonly string[]) => m.p.kall<Sak>('systemarkitekt', GJENOPPRETT_SAK, [m.p.S, sak.id, datoer])
const beskjeder = async () => (await m.tabell<{ n: number }>('select count(*)::int as n from personal.feriebeskjeder where medarbeider_id = $1', [m.alma]))[0]!.n
const vurderinger = async (fra: string) =>
  (await m.tabell<{ n: number }>('select count(*)::int as n from personal.ferievurderinger where medarbeider_id = $1 and fra = $2', [m.alma, fra]))[0]!.n

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

describe('«Gjenopprett» godkjenner også datoene der ferien står igjen uten godkjenning', () => {
  it('A2F-08: en publisert vakt erstattet godkjent ferie, publiseringen trekkes tilbake, og saken gir datoen godkjenningen igjen', async () => {
    const man = uke.mandag(70)
    const vedtak = await m.behandle(man, 2, 'godkjenn')
    await settPublisertTil(m.p, addDays(m.iDag, 7))
    try {
      const ferie = (await m.rader(m.alma, man))[0]!
      await m.p.kall('adminB', ENDRE_KLADD, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: man, revisjon: null, erstatter: [{ oppforing: ferie.id, revisjon: ferie.revisjon }], status: S_ID.duty1 }])])
      await publiser()
      expect(await m.statuser(m.alma, man)).toEqual([`${man} ${S_ID.duty1}`])
      expect(await m.godkjente(m.alma, man)).toEqual([])
      // Med vakten på dagen er det ingenting å gjenopprette: nyere registreringer overskrives aldri.
      expect(await sakFor(vedtak)).toMatchObject({ fjernet: [man], avklart_kl: null, gjenopprettbare: [], uten_godkjenning: [] })

      // Publiseringen trekkes tilbake: ferien står igjen, uten godkjenningen (ingen dato får den uten et vedtak).
      const siste = (await kladd()).sistePublisering!
      await m.p.kall('adminB', 'select public.personal_trekk_tilbake($1, $2)', [m.p.S, siste.id])
      expect(await m.statuser(m.alma, man)).toEqual([`${man} ${S_ID.vacation}`])
      expect(await m.godkjente(m.alma, man)).toEqual([])
      expect(await m.onskeFor(m.alma, man, 'ferie')).toMatchObject({ til: man })
      const sak = (await sakFor(vedtak))!
      expect(sak).toMatchObject({ gjenopprettbare: [man], uten_godkjenning: [man] })

      const [foer] = await m.rader(m.alma, man)
      const sendt = await beskjeder()
      const etter = await gjenopprett(sak, sak.gjenopprettbare)
      // Datoen har godkjenningen fra det samme vedtaket igjen, saken er avklart, og ferien er ikke lenger et ønske.
      expect(etter).toMatchObject({ gjenopprettet: [man], avklart_som: m.ansvarlig, gjenopprettbare: [], uten_godkjenning: [] })
      expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2))
      expect(await m.tabell('select vedtak_id from personal.feriegodkjenninger where medarbeider_id = $1 and dato = $2', [m.alma, man])).toEqual([{ vedtak_id: vedtak }])
      expect(await m.onskeFor(m.alma, man, 'ferie')).toBeUndefined()
      expect(await sakFor(vedtak)).toBeUndefined()
      // Registreringen som sto, er ikke rørt, og medarbeideren får ingen ny beskjed.
      expect((await m.rader(m.alma, man)).map((o) => [o.id, o.revisjon])).toEqual([[foer!.id, foer!.revisjon]])
      expect(await beskjeder()).toBe(sendt)
    } finally {
      await m.p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [m.p.S]))
      await settPublisertTil(m.p, ALT_PUBLISERT)
    }
  })

  it('ferie medarbeideren selv har lagt inn igjen, får godkjenningen og beholder merknaden; ledige datoer får ferien som før, og vurderingen av ønsket går bort', async () => {
    const man = uke.mandag(84)
    const [tir, ons] = [addDays(man, 1), addDays(man, 2)]
    const vedtak = await m.behandle(man, 3, 'godkjenn')
    await m.fjern('vanligB', m.alma, [tir, ons])
    await m.legg('vanligB', m.alma, [tir], S_ID.vacation, 'Reiser tirsdag kveld')
    // Tirsdagen er nå «Ferie uten ledergodkjenning», og den ferieansvarlige har vurdert den foreløpig.
    const o = (await m.onskeFor(m.alma, tir, 'ferie'))!
    expect(o).toMatchObject({ fra: tir, til: tir })
    await m.vurder(o, [{ fra: tir, til: tir, vurdering: 'godkjenn' }], null)
    expect(await vurderinger(tir)).toBe(1)

    const sak = (await sakFor(vedtak))!
    expect(sak).toMatchObject({ fjernet: [tir, ons], gjenopprettbare: [tir, ons], uten_godkjenning: [tir] })
    // Datoene må være nøyaktig de som kan gjenopprettes nå.
    expect(await m.p.feilkode('systemarkitekt', GJENOPPRETT_SAK, [m.p.S, sak.id, [ons]])).toBe('PT409')
    const [foer] = await m.rader(m.alma, tir)
    const sendt = await beskjeder()
    expect(await gjenopprett(sak, sak.gjenopprettbare)).toMatchObject({ gjenopprettet: [tir, ons], avklart_som: m.ansvarlig })
    expect(await m.statuser(m.alma, man, ons)).toEqual(m.dager(man, 3).map((d) => `${d} ${S_ID.vacation}`))
    expect(await m.godkjente(m.alma, man, ons)).toEqual(m.dager(man, 3))
    expect((await m.rader(m.alma, tir)).map((r) => [r.id, r.revisjon, r.merknad])).toEqual([[foer!.id, foer!.revisjon, 'Reiser tirsdag kveld']])
    expect(await m.onskeFor(m.alma, tir, 'ferie')).toBeUndefined()
    expect(await vurderinger(tir)).toBe(0)
    expect(await beskjeder()).toBe(sendt)
  })

  it('rører ikke en dato som har fått en annen status, eller som alt er godkjent i et nytt vedtak', async () => {
    const man = uke.mandag(98)
    const [tir, ons] = [addDays(man, 1), addDays(man, 2)]
    const vedtak = await m.behandle(man, 3, 'godkjenn')
    await m.fjern('vanligB', m.alma, [tir, ons])
    await m.legg('vanligB', m.alma, [ons], S_ID.homeOffice)
    await m.legg('vanligB', m.alma, [tir], S_ID.vacation)
    expect(await sakFor(vedtak)).toMatchObject({ gjenopprettbare: [tir], uten_godkjenning: [tir] })
    // Den ferieansvarlige godkjenner tirsdagen i et nytt vedtak i stedet: datoen har godkjenningen derfra, og saken
    // har ingenting å gjenopprette.
    const o = (await m.onskeFor(m.alma, tir, 'ferie'))!
    const v = (await m.vurder(o, [{ fra: tir, til: tir, vurdering: 'godkjenn' }], null))!
    const nytt = (await m.bekreft([v])).vedtak[0]!
    expect(await m.tabell('select vedtak_id from personal.feriegodkjenninger where medarbeider_id = $1 and dato = $2', [m.alma, tir])).toEqual([{ vedtak_id: nytt }])
    const sak = await sakFor(vedtak)
    expect(sak?.gjenopprettbare ?? []).toEqual([])
    if (sak) expect(await m.p.feilkode('systemarkitekt', GJENOPPRETT_SAK, [m.p.S, sak.id, [tir]])).toBe('PT409')
    expect(await m.statuser(m.alma, man, ons)).toEqual([`${man} ${S_ID.vacation}`, `${tir} ${S_ID.vacation}`, `${ons} ${S_ID.homeOffice}`])
    expect(await m.tabell('select vedtak_id from personal.feriegodkjenninger where medarbeider_id = $1 and dato = $2', [m.alma, tir])).toEqual([{ vedtak_id: nytt }])
  })
})
