/**
 * Avspasering og andre statuser leder godkjenner (#1236, Peder 21.12.2026,
 * docs/personal.md §6.6), mot testdatabasen bygd av migrasjonene, i Sandkasse
 * med syntetiske medarbeidere og Avspasering i `vacation.approvalStatuses`
 * (`withTimeOffApproval`):
 *
 * - avspasering lagt inn selv står som avspasering uten ledergodkjenning, et
 *   ønske av arten `status:avspasering`, og bare med statusen i oppsettet;
 * - den godkjennes og avvises i samme bekreftelse som ønskene og ferien:
 *   godkjent står den med godkjenningen, avvist fjernes den, og avslaget gir
 *   tilbake det den erstattet;
 * - godkjenningen gjelder statusen vedtaket godkjente: en dato som får ferie i
 *   stedet, mister den, og «Gjenopprett» og omgjøringen legger avspaseringen
 *   inn igjen, ikke ferie;
 * - kalenderen og beskjedene sier hvilken status det gjelder;
 * - vurderingene nullstilles når statusen tas ut av oppsettet, men
 *   godkjenningene står.
 */
import { addDays } from '@delt/personal/dates'
import { withTimeOffApproval } from '@delt/personal/ferie'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { nyOppsettversjon } from './database'
import { BESKJEDER, byggFeriemiljo, FERIEKALENDER, GJENOPPRETT_SAK, OMGJOR, S_ID, VURDER, type Miljo } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const AVSPASERING = `status:${S_ID.timeOff}` as const

interface Kalender {
  godkjente: { medarbeider: string; dato: string; status: string }[]
  avslag: { vedtak: string; datoer: string[]; art: string }[]
}
const kalenderen = () => m.p.kall<Kalender>('vanligB', FERIEKALENDER, [m.p.S])
const beskjeder = async () =>
  (await m.p.kall<{ beskjeder: { beslutning: string; fra: string; art: string; navn: string | null }[] }>('vanligB', BESKJEDER, [m.p.S])).beskjeder
/** Vurderer Almas ønske som begynner `fra` (med arten), og bekrefter. Gir vedtaket. */
async function behandle(fra: string, art: string, vurdering: 'godkjenn' | 'avvis'): Promise<string> {
  const o = (await m.onskeFor(m.alma, fra, art as never))!
  expect(o, `${art} ${fra}`).toBeDefined()
  const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering }], null))!
  return (await m.bekreft([v])).vedtak[0]!
}
const omgjor = async (vedtak: string, beslutning: 'godkjent' | 'avvist' | 'ikke_vurdert') =>
  m.p.kall<{ vedtak: string | null }>('systemarkitekt', OMGJOR, [m.p.S, vedtak, beslutning, (await m.vedtaket(vedtak)).omgjorbare])

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})

describe('avspasering i ferieplanleggingen (#1236)', () => {
  it('står som avspasering uten ledergodkjenning bare når oppsettet har statusen', async () => {
    const man = uke.mandag(3)
    await m.legg('vanligB', m.alma, m.dager(man, 2), S_ID.timeOff)
    expect(await m.onskeFor(m.alma, man)).toBeUndefined()
    await nyOppsettversjon(m.p, (r) => withTimeOffApproval(r as unknown as RuleSet) as unknown as Record<string, unknown>)
    expect(await m.onskeFor(m.alma, man)).toMatchObject({ art: AVSPASERING, til: addDays(man, 1), arbeidsdager: 2, vurdering: null })
    // Bare statusene i oppsettet: en annen status eller en art med feil form kan ikke vurderes.
    const deler = JSON.stringify([{ fra: man, til: addDays(man, 1), vurdering: 'godkjenn' }])
    expect(await m.p.feilkode('systemarkitekt', VURDER, [m.p.S, m.alma, `status:${S_ID.homeOffice}`, man, addDays(man, 1), deler, null])).toBe('PT409')
    expect(await m.p.feilkode('systemarkitekt', VURDER, [m.p.S, m.alma, 'status:Avspasering', man, addDays(man, 1), deler, null])).toBe('22023')
  })

  it('godkjennes sammen med ønsker og ferie i én bekreftelse, og står med godkjenningen', async () => {
    const man = uke.mandag(10)
    await m.legg('vanligB', m.alma, [man], S_ID.wishOff)
    await m.legg('vanligB', m.alma, [addDays(man, 1)], S_ID.vacation)
    await m.legg('vanligB', m.alma, [addDays(man, 2), addDays(man, 3)], S_ID.timeOff)
    const vurderinger = []
    for (const [fra, art] of [[man, 'onske'], [addDays(man, 1), 'ferie'], [addDays(man, 2), AVSPASERING]] as const) {
      const o = (await m.onskeFor(m.alma, fra, art))!
      vurderinger.push((await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null))!)
    }
    expect(await m.bekreft(vurderinger)).toMatchObject({ godkjent: 3, avvist: 0 })
    expect(await m.statuser(m.alma, man, addDays(man, 3))).toEqual([
      `${man} ${S_ID.vacation}`,
      `${addDays(man, 1)} ${S_ID.vacation}`,
      `${addDays(man, 2)} ${S_ID.timeOff}`,
      `${addDays(man, 3)} ${S_ID.timeOff}`,
    ])
    expect(await m.godkjente(m.alma, man, addDays(man, 3))).toEqual(m.dager(man, 4))
    expect(await m.onskeFor(m.alma, addDays(man, 2))).toBeUndefined()
    // Kalenderen sier hvilken status godkjenningen gjelder, og beskjeden hva som ble godkjent.
    const k = await kalenderen()
    expect(k.godkjente).toContainEqual({ medarbeider: m.alma, dato: addDays(man, 2), status: S_ID.timeOff })
    expect(k.godkjente).toContainEqual({ medarbeider: m.alma, dato: man, status: S_ID.vacation })
    expect(await beskjeder()).toContainEqual(expect.objectContaining({ beslutning: 'godkjent', fra: addDays(man, 2), art: AVSPASERING, navn: 'Avspasering' }))
    expect(await beskjeder()).toContainEqual(expect.objectContaining({ beslutning: 'godkjent', fra: man, art: 'onske', navn: null }))
  })

  it('mister godkjenningen når datoen får ferie i stedet, og «Gjenopprett» legger avspaseringen inn igjen', async () => {
    const man = uke.mandag(17)
    await m.legg('vanligB', m.alma, m.dager(man, 2), S_ID.timeOff)
    const vedtak = await behandle(man, AVSPASERING, 'godkjenn')
    await m.bytt('vanligB', m.alma, [addDays(man, 1)], S_ID.timeOff, S_ID.vacation)
    expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual([man])
    // Ferien som kom i stedet, er ferie uten ledergodkjenning, ikke godkjent.
    expect(await m.onskeFor(m.alma, addDays(man, 1), 'ferie')).toMatchObject({ til: addDays(man, 1) })
    let sak = (await m.saker()).find((s) => s.vedtak.id === vedtak)!
    expect(sak).toMatchObject({ fjernet: [addDays(man, 1)], gjenopprettbare: [] })
    await m.fjern('vanligB', m.alma, [addDays(man, 1)])
    sak = (await m.saker()).find((s) => s.vedtak.id === vedtak)!
    expect(sak.gjenopprettbare).toEqual([addDays(man, 1)])
    await m.p.kall('systemarkitekt', GJENOPPRETT_SAK, [m.p.S, sak.id, sak.gjenopprettbare])
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2).map((d) => `${d} ${S_ID.timeOff}`))
    expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2))
  })

  it('avvist fjernes den og gir tilbake det den erstattet; omgjort til godkjent kommer avspaseringen tilbake', async () => {
    const man = uke.mandag(24)
    await m.legg('adminB', m.alma, [addDays(man, 1)], S_ID.homeOffice, 'Syntetisk merknad')
    await m.legg('vanligB', m.alma, [man], S_ID.timeOff)
    await m.bytt('vanligB', m.alma, [addDays(man, 1)], S_ID.homeOffice, S_ID.timeOff)
    const vedtak = await behandle(man, AVSPASERING, 'avvis')
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual([`${addDays(man, 1)} ${S_ID.homeOffice}`])
    expect((await m.rader(m.alma, addDays(man, 1)))[0]!.merknad).toBe('Syntetisk merknad')
    expect((await kalenderen()).avslag).toContainEqual(expect.objectContaining({ vedtak, art: AVSPASERING }))
    expect(await beskjeder()).toContainEqual(expect.objectContaining({ beslutning: 'avvist', fra: man, navn: 'Avspasering' }))
    // Historikken fører fjerningen som et avslag (skjult for andre enn de ferieansvarlige).
    expect(await m.tabell(`select 1 from personal.endringer where medarbeider_id = $1 and dato = $2 and opphav = 'ferieavslag'`, [m.alma, man])).toHaveLength(1)

    const svar = await omgjor(vedtak, 'godkjent')
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2).map((d) => `${d} ${S_ID.timeOff}`))
    expect(await m.godkjente(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2))
    expect(await m.vedtaket(svar.vedtak!)).toMatchObject({ art: AVSPASERING, beslutning: 'godkjent' })
  })

  it('omgjort fra godkjent til avvist fjernes avspaseringen, og tilbake til «Ikke vurdert» står den uten godkjenning', async () => {
    const man = uke.mandag(31)
    await m.legg('vanligB', m.alma, m.dager(man, 2), S_ID.timeOff)
    const a = await behandle(man, AVSPASERING, 'godkjenn')
    const avvist = (await omgjor(a, 'avvist')).vedtak!
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual([])
    const b = (await omgjor(avvist, 'ikke_vurdert')).vedtak
    expect(b).toBeNull()
    expect(await m.statuser(m.alma, man, addDays(man, 1))).toEqual(m.dager(man, 2).map((d) => `${d} ${S_ID.timeOff}`))
    expect(await m.onskeFor(m.alma, man)).toMatchObject({ art: AVSPASERING, til: addDays(man, 1), vurdering: null })
  })

  it('nullstiller vurderingene når statusen tas ut av oppsettet, men godkjenningene står', async () => {
    const man = uke.mandag(38)
    await m.legg('vanligB', m.alma, [man], S_ID.timeOff)
    await m.legg('vanligB', m.alma, [addDays(man, 2)], S_ID.wishOff)
    for (const [fra, art] of [[man, AVSPASERING], [addDays(man, 2), 'onske']] as const) {
      const o = (await m.onskeFor(m.alma, fra, art))!
      await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }], null)
    }
    const godkjentFor = await m.godkjente(m.alma, uke.mandag(10), addDays(uke.mandag(10), 3))
    await nyOppsettversjon(m.p, (r) => {
      const { approvalStatuses: _a, ...vacation } = r.vacation as Record<string, unknown>
      return { ...r, vacation }
    })
    expect(await m.onskeFor(m.alma, man)).toBeUndefined()
    // Ønsket om fri har den samme statusen og beholder vurderingen; avspaseringens er borte.
    expect((await m.onskeFor(m.alma, addDays(man, 2), 'onske'))!.vurdering).not.toBeNull()
    expect(await m.tabell(`select 1 from personal.ferievurderinger where medarbeider_id = $1 and art = $2`, [m.alma, AVSPASERING])).toEqual([])
    expect(await m.godkjente(m.alma, uke.mandag(10), addDays(uke.mandag(10), 3))).toEqual(godkjentFor)
  })
})
