/**
 * Oppryddingen av helgene etter den nye regelen for sammenslåing over
 * fridager (#953, oppfølging av #951; migrasjonen
 * `personal_helgene_etter_regelen`, docs/personal-aktiviteter.md §14.1): en
 * registrering på en lørdag eller søndag fjernes når ikke torsdag, fredag,
 * mandag og tirsdag rundt helgen har den samme statusen, og perioden den sto
 * i, deles der.
 *
 * Perioder lagret med den gamle regelen (serier over helgene) i Sandkasse, i
 * en egen database, så blokken i migrasjonen ser bare disse dataene. Bare
 * syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, eachDay } from '@delt/personal/dates'
import { SERIEHORISONT_DAGER } from '@delt/personal/statusserier'
import { PERIODEREGEL } from '@delt/personal/perioder'
import type { Seriedel } from '@delt/personal/statusserier'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, migrasjon, nyOppsettversjon, settPublisertTil, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const H = S_ID.homeOffice

const BLOKK = /do \$helger\$[\s\S]*?\$helger\$;/.exec(migrasjon('personal_helgene_etter_regelen'))![0]
const rydd = () => p.somServer((tx) => tx.exec(BLOKK))

const del = (fra: string, til: string | undefined, status = H): Seriedel => ({ fra, anker: fra, ...(til ? { til } : {}), status, regel: PERIODEREGEL })
const lagre = async (medarbeider: string, deler: Seriedel[]) =>
  (await p.kall<{ serie: { id: string } }>('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [p.S, medarbeider, JSON.stringify(deler)])).serie.id
const alleDager = eachDay
/** Ukene prøvene får, tre uker uten helligdager om ikke annet er sagt: `rydd` gjelder alle medarbeiderne, så ingen uker overlapper. */
const ukene = ukefordeler(() => iDag, 3)

/** Medarbeiderens registreringer (dato → serie) og periodene med deler (serie → delene), rett fra databasen. */
async function kalenderen(medarbeider: string) {
  return p.somServer(async (tx) => {
    const r = await tx.query<{ dato: string; serie: string | null }>(
      'select dato::text, serie from personal.oppforinger where medarbeider_id = $1 order by dato',
      [medarbeider],
    )
    const s = await tx.query<{ id: string; fra: string; til: string }>(
      `select x.id, min(d.fra)::text as fra, max(d.til)::text as til
       from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id
       where x.medarbeider_id = $1 group by x.id order by 2`,
      [medarbeider],
    )
    return { dager: new Map(r.rows.map((x) => [x.dato, x.serie])), perioder: s.rows }
  })
}
/** Periodene som [fra, til], og dagene som står uten periode. */
async function bildet(medarbeider: string) {
  const { dager, perioder } = await kalenderen(medarbeider)
  for (const s of perioder) expect([...dager].filter(([, x]) => x === s.id).map(([d]) => d)).toEqual(alleDager(s.fra, s.til))
  return { perioder: perioder.map((s) => [s.fra, s.til]), enkeltdager: [...dager].filter(([, x]) => x === null).map(([d]) => d) }
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await nyOppsettversjon(p, (r) => ({ ...r, periodsBridgeDaysOff: true }))
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('helgene etter regelen (#953)', () => {
  it('fjerner helgene uten to like dager på hver side, deler periodene der, og lar resten stå', async () => {
    // Tilfellene går til og med fredag i den tredje uka.
    const man = ukene.mandag(28)
    const d = (n: number) => addDays(man, n)
    const tilfeller = [
      // Fredag–mandag: to enkeltdager.
      { navn: 'Emil Østby', deler: [del(d(4), d(7))], perioder: [], enkeltdager: [d(4), d(7)] },
      // Torsdag–tirsdag: står.
      { navn: 'Tobias Lunde', deler: [del(d(3), d(8))], perioder: [[d(3), d(8)]], enkeltdager: [] },
      // Mandag–søndag: helgen i enden fjernes.
      { navn: 'Sanna Myhre', deler: [del(d(0), d(6))], perioder: [[d(0), d(4)]], enkeltdager: [] },
      // Torsdag–mandag: torsdag–fredag og en enkeltdag.
      { navn: 'Fredrik Solvik', deler: [del(d(3), d(7))], perioder: [[d(3), d(4)]], enkeltdager: [d(7)] },
      // To uker og en mandag: den første helgen står, den andre fjernes.
      { navn: 'Henrik Dahl', deler: [del(d(0), d(14))], perioder: [[d(0), d(11)]], enkeltdager: [d(14)] },
      // Fredag og to uker: fredagen står for seg, resten blir en ny periode over den helgen som står.
      { navn: 'Live Rønning', deler: [del(d(4), d(18))], perioder: [[d(7), d(18)]], enkeltdager: [d(4)] },
    ]
    for (const t of tilfeller) await lagre(id(t.navn), t.deler)
    // Med den gamle regelen sto helgene i periodene.
    expect((await kalenderen(id('Emil Østby'))).dager.size).toBe(4)

    await rydd()
    for (const t of tilfeller) expect([t.navn, await bildet(id(t.navn))]).toEqual([t.navn, { perioder: t.perioder, enkeltdager: t.enkeltdager }])

    // En ny kjøring endrer ingenting.
    const for_ = await Promise.all(tilfeller.map((t) => kalenderen(id(t.navn))))
    await rydd()
    expect(await Promise.all(tilfeller.map((t) => kalenderen(id(t.navn))))).toEqual(for_)
  })

  it('avbryter uten å endre noe når en periode uten slutt ville miste en helg', async () => {
    const m = id('Alma Berg')
    const man = ukene.mandag(140, 1)
    const fre = addDays(man, 4)
    await lagre(m, [del(fre, undefined)])
    // Perioden er skrevet ut året: ingen annen prøve får de dagene.
    ukene.holdAv(alleDager(addDays(man, 7), addDays(iDag, SERIEHORISONT_DAGER)))
    const for_ = await kalenderen(m)
    await expect(rydd()).rejects.toThrow(/uten slutt/)
    expect(await kalenderen(m)).toEqual(for_)
  })
})
