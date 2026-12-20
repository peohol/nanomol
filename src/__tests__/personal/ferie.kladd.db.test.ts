/**
 * Ferievedtak på en dag der planleggeren har lagt en vakt i kladden (#1155,
 * Peder 20.12.2026 i #1115 spørsmål 4; docs/personal.md §6.6 og K-KLA-2), mot
 * testdatabasen bygd av migrasjonene, i Sandkasse med syntetiske medarbeidere.
 *
 * Den første prøven er revisjonens reproduksjon A2F-07 snudd til vedtatt
 * atferd: kladdevakten står i kladden med konflikt etter godkjenningen, og
 * planleggeren ser den. De andre prøver det samme for et avslag og en
 * omgjøring, og at en kladdevakt som fortsatt kan stå, ikke merkes.
 */
import { addDays } from '@delt/personal/dates'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, settPublisertTil } from './database'
import { byggFeriemiljo, OMGJOR, S_ID, type Miljo } from './feriemiljo'

let m: Miljo
const uke = ukefordeler(() => m.iDag, 1)
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
interface Kladd {
  kladd: { revisjon: number; celler: { medarbeider: string; dato: string; revisjon: number; konflikt: boolean; ny: { status: string } | null }[] } | null
}
const kladd = () => m.p.kall<Kladd>('adminB', KLADD, [m.p.S])
/** Kladdcellene slik planleggeren ser dem: dato, status og om cellen er i konflikt. */
const celler = async () => ((await kladd()).kladd?.celler ?? []).map((c) => [c.dato, c.ny?.status ?? null, c.konflikt])
/** Planleggeren legger en vakt i kladden i stedet for registreringene som står på dagen. */
async function leggVakt(dato: string, status: string = S_ID.duty1) {
  const erstatter = (await m.rader(m.alma, dato)).map((o) => ({ oppforing: o.id, revisjon: o.revisjon }))
  await m.p.kall('adminB', ENDRE_KLADD, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato, revisjon: null, erstatter, status }])])
}
/** Den ferieansvarlige (en kollega uten innsyn i kladden) vurderer ønsket fra datoen og bekrefter. */
async function vedta(fra: string, vurdering: 'godkjenn' | 'avvis') {
  const o = (await m.onskeFor(m.alma, fra))!
  const v = (await m.vurder(o, [{ fra: o.fra, til: o.til, vurdering }], null))!
  return (await m.bekreft([v])).vedtak[0]!
}

beforeAll(async () => {
  m = await byggFeriemiljo()
}, 120_000)
afterAll(async () => {
  await m.p.db.close()
})
// Kladden gjelder dager som ikke er publisert, og hver prøve begynner uten kladd.
beforeEach(() => settPublisertTil(m.p, addDays(m.iDag, 7)))
afterEach(async () => {
  await m.p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [m.p.S]))
  await settPublisertTil(m.p, ALT_PUBLISERT)
})

describe('et ferievedtak under en kladd', () => {
  it('A2F-07: godkjenningen lar planleggerens vakt stå i kladden som en konflikt, også når den ferieansvarlige ikke ser kladden', async () => {
    const tir = addDays(uke.mandag(56), 1)
    await m.legg('vanligB', m.alma, [tir], S_ID.wishOff)
    await leggVakt(tir)
    expect(await celler()).toEqual([[tir, S_ID.duty1, false]])
    expect(await m.p.feilkode('systemarkitekt', KLADD, [m.p.S])).toBe('42501')

    await vedta(tir, 'godkjenn')
    // Ferien står i kalenderen, og vakten står i kladden: planleggeren ser at den ikke lenger kan legges.
    expect(await m.statuser(m.alma, tir)).toEqual([`${tir} ${S_ID.vacation}`])
    expect(await celler()).toEqual([[tir, S_ID.duty1, true]])
    // En kladd med konflikt kan ikke publiseres (K-KLA-3) ...
    const k = (await kladd()).kladd!
    expect(await m.p.feilkode('adminB', PUBLISER, [m.p.S, k.revisjon, 0])).not.toBeNull()
    expect(await m.statuser(m.alma, tir)).toEqual([`${tir} ${S_ID.vacation}`])
    // ... før planleggeren har tatt vakten ut. Ferien og godkjenningen står.
    await m.p.kall('adminB', ENDRE_KLADD, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: tir, revisjon: k.celler[0]!.revisjon, fjern: true }])])
    expect(await celler()).toEqual([])
    expect(await m.godkjente(m.alma, tir)).toEqual([tir])
  })

  it('et avslag fjerner ønsket vakten skulle erstatte, og kladdevakten står med konflikt til planleggeren har lagt den på nytt', async () => {
    const tir = addDays(uke.mandag(63), 1)
    await m.legg('vanligB', m.alma, [tir], S_ID.wishOff)
    await leggVakt(tir)
    await vedta(tir, 'avvis')
    expect(await m.statuser(m.alma, tir)).toEqual([])
    expect(await celler()).toEqual([[tir, S_ID.duty1, true]])
    // Lagt på nytt over den tomme dagen er den gyldig igjen.
    const c = (await kladd()).kladd!.celler[0]!
    await m.p.kall('adminB', ENDRE_KLADD, [m.p.S, JSON.stringify([{ medarbeider: m.alma, dato: tir, revisjon: c.revisjon, erstatter: [], status: S_ID.duty1 }])])
    expect(await celler()).toEqual([[tir, S_ID.duty1, false]])
  })

  it('en omgjøring til godkjent gir ferien tilbake under en kladdevakt, som da står med konflikt', async () => {
    const tir = addDays(uke.mandag(77), 1)
    await m.legg('vanligB', m.alma, [tir], S_ID.wishOff)
    const avslag = await vedta(tir, 'avvis')
    await leggVakt(tir)
    expect(await celler()).toEqual([[tir, S_ID.duty1, false]])
    const v = await m.vedtaket(avslag)
    await m.p.kall('systemarkitekt', OMGJOR, [m.p.S, avslag, 'godkjent', v.omgjorbare])
    expect(await m.statuser(m.alma, tir)).toEqual([`${tir} ${S_ID.vacation}`])
    expect(await celler()).toEqual([[tir, S_ID.duty1, true]])
  })

  it('en kladdevakt på en annen dag enn vedtaket gjelder, er ikke i konflikt', async () => {
    const man = uke.mandag(91)
    const tir = addDays(man, 1)
    await m.legg('vanligB', m.alma, [tir], S_ID.wishOff)
    await leggVakt(man)
    await vedta(tir, 'godkjenn')
    expect(await celler()).toEqual([[man, S_ID.duty1, false]])
  })
})
