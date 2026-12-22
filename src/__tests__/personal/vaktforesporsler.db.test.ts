/**
 * Vaktforespørslene i databasen, «Gi bort vakten» og «Bytt vakt» (#1242,
 * docs/personal.md §6.7, docs/personal-database.md «Vaktforespørslene»), mot
 * testdatabasen bygd av migrasjonene, i Sandkasse med syntetiske medarbeidere:
 *
 * | Konto | Rolle | «Vis som» |
 * | --- | --- | --- |
 * | adminB | vaktplanansvarlig | – |
 * | vanligB | kollega | Alma Berg (den som spør) |
 * | systemarkitekt | kollega | Jonas Vik (mottakeren) |
 * | arkitektB | lokal administrator | – |
 *
 * Hvem som spørres og fristene regnes på serveren (`vaktforesporsler.test.ts`
 * for reglene, `vaktforesporselendepunkt.test.ts` for motoren). Her prøves det
 * databasen holder: tilgangen, tilstanden, at bare den som har forespørselen
 * kan svare før fristen, at vakten flyttes i én transaksjon med de vanlige
 * reglene, varslene (bjella, enheten og e-posten, obligatorisk), utløseren
 * når planen endres, klokken og at ingenting om hvem som ble spurt, står
 * igjen når forespørselen er avsluttet.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, somTjenesten, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let dag: (n: number) => string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const OPPRETT = 'select public.personal_opprett_vaktforesporsel($1, $2, $3)'
const GODTA = 'select public.personal_godta_vaktforesporsel($1, $2, $3, $4)'
const STEG = 'select public.personal_vaktforesporsel_steg($1, $2, $3, $4)'
const GRUNNLAG = 'select public.personal_vaktforesporsel_grunnlag($1, $2, $3, $4, $5)'
const MINE = 'select public.personal_vaktforesporsler($1)'
const EN = 'select public.personal_vaktforesporsel($1, $2)'
const AVSLA = 'select public.personal_avsla_vaktforesporsel($1, $2)'
const TREKK = 'select public.personal_trekk_vaktforesporsel($1, $2)'
const VIST = 'select public.personal_vaktforesporsel_vist($1, $2)'
const FORFALT = 'select public.personal_vaktforesporsler_forfalt()'

interface Foresporsel {
  id: string
  art: 'overtakelse' | 'bytte'
  rolle: 'initiativtaker' | 'mottaker' | 'ingen'
  tilstand: string
  dato?: string
  svarfrist?: string
  initiativtaker?: string
  motpart?: { navn: string; dato: string }
  dagen?: { status: string; tone?: string; ikon?: string }[]
  naermeste?: { dato: string; status: string; tone?: string; ikon?: string }[]
  navn?: string
  tone?: string
  ikon?: string
  initiativtaker_bilde?: unknown
  testmottaker?: { navn: string; svarfrist: string }
}
interface Mine {
  innkommende: Foresporsel[]
  utgaende: Foresporsel[]
  bundne: string[]
}

const om = (timer: number) => new Date(Date.now() + timer * 3_600_000).toISOString()
const tabell = <R>(sql: string, parametre: unknown[] = []) => p.db.query<R>(sql, parametre).then((r) => r.rows)
const tjeneste = <R = unknown>(sql: string, parametre: unknown[] = []) => somTjenesten<R>(p, sql, parametre)
const feilSomTjeneste = async (sql: string, parametre: unknown[] = []) => {
  try {
    await tjeneste(sql, parametre)
    return null
  } catch (e) {
    return (e as { code?: string }).code ?? 'ukjent'
  }
}

async function rader(navn: string, dato: string): Promise<Oppforing[]> {
  return (await kalender(p, 'adminB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
}
/** Gir medarbeideren vakten (som vaktplanansvarlig, i den publiserte planen). */
async function vakt(navn: string, dato: string, status: string = S_ID.duty1, laast = false): Promise<Oppforing> {
  await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id(navn), dato, oppforing: null, revisjon: null, status, ...(laast ? { laast: true } : {}) }])])
  return (await rader(navn, dato)).find((o) => o.status === status)!
}
/** Det serveren sender med når mottakeren godtar: registreringene til begge på datoene. */
async function avtrykk(navn: string[], datoer: string[]) {
  const alle = (await kalender(p, 'adminB', [...datoer].sort()[0]!, [...datoer].sort().at(-1)!)).oppforinger
  return alle.filter((o) => navn.map(id).includes(o.medarbeider) && datoer.includes(o.dato)).map((o) => ({ id: o.id, revisjon: o.revisjon }))
}
const gi = (a: Oppforing, mottaker: string | null, svarfrist = om(24), sluttfrist = om(72)) =>
  tjeneste<Foresporsel>(OPPRETT, [
    p.S,
    p.id('vanligB'),
    JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist, ...(mottaker ? { mottaker: { medarbeider: id(mottaker), svarfrist } } : {}) }),
  ])
const bytt = (a: Oppforing, b: Oppforing, svarfrist = om(24), sluttfrist = om(72)) =>
  tjeneste<Foresporsel>(OPPRETT, [
    p.S,
    p.id('vanligB'),
    JSON.stringify({
      art: 'bytte', oppforing: a.id, revisjon: a.revisjon, motpart_oppforing: b.id, motpart_revisjon: b.revisjon, sluttfrist,
      mottaker: { medarbeider: b.medarbeider, svarfrist },
    }),
  ])
const godta = async (f: string, bruker = 'systemarkitekt', datoer?: string[]) => {
  const x = (await tabell<{ dato: string; motpart_dato: string | null }>(
    `select to_char(dato, 'YYYY-MM-DD') as dato, to_char(motpart_dato, 'YYYY-MM-DD') as motpart_dato from personal.vaktforesporsler where id = $1`, [f]))[0]!
  const d = datoer ?? [x.dato, ...(x.motpart_dato ? [x.motpart_dato] : [])]
  return tjeneste<Foresporsel>(GODTA, [p.S, p.id(bruker), f, JSON.stringify(await avtrykk(['Alma Berg', 'Jonas Vik'], d))])
}
const mine = (person: string) => p.kall<Mine>(person, MINE, [p.S])
/** Teksten med datoene i rekkefølge, som «… torsdag 14. januar i stedet for …» (dagen i måneden avgjør). */
const dager = (foran: string, a: string, mellom: string, b: string, etter: string) =>
  new RegExp(`^${foran} \\S+ ${Number(a.slice(8))}\\. \\S+ ${mellom} \\S+ ${Number(b.slice(8))}\\. \\S+${etter.replace('.', '\\.')}$`)
const tilstanden = async (f: string) => (await tabell<{ tilstand: string }>('select tilstand from personal.vaktforesporsler where id = $1', [f]))[0]?.tilstand
const mottakerne = (f: string) =>
  tabell<{ medarbeider_id: string; avsluttet: string | null }>('select medarbeider_id, avsluttet from personal.vaktforesporsel_mottakere where foresporsel_id = $1 order by spurt_kl', [f])
const bjella = (person: string, f: string) =>
  tabell<{ hendelser: { art: string; tekst: string; sti: string }[] }>(
    `select hendelser from public.varsler where mottaker_id = $1 and kategori = 'vaktforesporsler' and gruppe like $2`, [p.id(person), `vaktforesporsel:${f}:%`])
const epost = (person: string, f: string) =>
  tabell<{ nokkel: string; tekst: string; ferdig_kl: string | null; utfall: string | null }>(
    `select nokkel, tekst, ferdig_kl, utfall from intern.epostko where bruker_id = $1 and nokkel like $2 order by opprettet_kl`, [p.id(person), `vf:${f}:%`])
const push = (person: string, f: string) =>
  tabell<{ nokkel: string; tekst: string; ferdig_kl: string | null }>(
    `select nokkel, tekst, ferdig_kl from intern.enhetsvarsler where formal = 'vaktforesporsel' and bruker_id = $1 and nokkel like $2`, [p.id(person), `vf:${f}:%`])

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-vaktforesporsler']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [f, p.S]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk i testen')`, [f, p.S])
  }
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  dag = dagfordeler(() => iDag)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  await p.kall('systemarkitekt', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Jonas Vik')])
}, 120_000)
afterAll(async () => {
  await p.db.close()
})

describe('å gi bort en vakt', () => {
  it('lager forespørselen bare for den innloggede, om egen publisert vakt, og bare én aktiv per vakt', async () => {
    const a = await vakt('Alma Berg', dag(20))
    // Bare tjenesterollen kan lage en forespørsel (serveren vurderer reglene først).
    expect(await p.feilkode('vanligB', OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist: om(72) })])).toBe('42501')
    // En annens vakt, en gammel revisjon og en sluttfrist som er passert, avvises.
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('systemarkitekt'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist: om(72) })])).toBe('42501')
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon + 1, sluttfrist: om(72) })])).toBe('PT409')
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist: om(-1) })])).toBe('22023')
    // En mottaker kan ikke få en svarfrist etter sluttfristen.
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist: om(10), mottaker: { medarbeider: id('Jonas Vik'), svarfrist: om(11) } })])).toBe('22023')
    const f = await gi(a, 'Jonas Vik')
    expect(f).toMatchObject({ art: 'overtakelse', rolle: 'initiativtaker', tilstand: 'aktiv', dato: dag(20) })
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'overtakelse', oppforing: a.id, revisjon: a.revisjon, sluttfrist: om(72) })])).toBe('PT409')
    // Bare den som har vakten, får vite at den er bundet; ingen andre ser at den forsøkes gitt bort.
    expect((await mine('vanligB')).bundne).toContain(a.id)
    expect((await mine('adminB')).bundne).not.toContain(a.id)
    expect((await mine('systemarkitekt')).bundne).not.toContain(a.id)
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('viser mottakeren forespørselen med dagen og de nærmeste vaktene, og den som spurte ser aldri hvem som er spurt', async () => {
    const a = await vakt('Alma Berg', dag(21))
    await vakt('Jonas Vik', dag(25), S_ID.duty2)
    const f = await gi(a, 'Jonas Vik')
    const inn = (await mine('systemarkitekt')).innkommende.find((x) => x.id === f.id)!
    expect(inn).toMatchObject({ rolle: 'mottaker', dato: dag(21), svarfrist: expect.any(String) })
    expect(inn.naermeste).toContainEqual(expect.objectContaining({ dato: dag(25), status: S_ID.duty2 }))
    // I testmiljøet, der alle er syntetiske, står hvem som har den nå, bare som prøvehjelp. Ellers aldri: SQL-en krever
    // både testmiljøet og en syntetisk mottaker, og syntetiske medarbeidere finnes bare i et testmiljø.
    const { testmottaker, ...ut } = (await mine('vanligB')).utgaende.find((x) => x.id === f.id)!
    expect(testmottaker).toEqual({ navn: 'Jonas Vik', svarfrist: expect.any(String) })
    expect(ut.rolle).toBe('initiativtaker')
    expect(JSON.stringify(ut)).not.toContain(id('Jonas Vik'))
    expect(JSON.stringify(ut)).not.toContain('Jonas')
    // Andre ser ingenting, verken i lista eller med lenken, og tabellene er stengt.
    expect((await mine('arkitektB')).innkommende).toEqual([])
    expect(await p.kall('arkitektB', EN, [p.S, f.id])).toMatchObject({ rolle: 'ingen' })
    expect(await p.feilkode('vanligB', 'select count(*) from personal.vaktforesporsel_mottakere')).toBe('42501')
    expect(await p.feilkode('vanligB', 'select count(*) from personal.vaktforesporsler')).toBe('42501')
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('varsler mottakeren i bjella, på enheten og med e-post, uten navnet til den som spurte; trekkes den, tas alt bort', async () => {
    const a = await vakt('Alma Berg', dag(22))
    const f = await gi(a, 'Jonas Vik')
    expect((await bjella('systemarkitekt', f.id))[0]!.hendelser[0]).toMatchObject({ art: 'ny', tekst: expect.stringMatching(/^Kan du overta Vakt 1 /), sti: `#/personal/foresporsel/${f.id}/${p.S}` })
    // I bjella står vakten som en pille (delene), og i et testmiljø hvem varselet gjelder («Vis som»).
    expect((await bjella('systemarkitekt', f.id))[0]!.hendelser[0]).toMatchObject({
      tekstdeler: [{ t: 'Kan du overta ' }, { vakt: { navn: 'Vakt 1', tone: expect.any(String), ikon: expect.any(String) } }, { t: expect.stringMatching(/^ \S+ \d+\. \S+\?$/) }],
      til: 'Jonas Vik',
    })
    const [e] = await epost('systemarkitekt', f.id)
    expect(e).toMatchObject({ nokkel: `vf:${f.id}:${id('Jonas Vik')}:ny`, ferdig_kl: null })
    expect(e!.tekst).toMatch(/^Du har fått en vaktforespørsel i Nanomol\. Svar innen \S+ \d+\. \S+ kl\. \d\d\.\d\d\.$/)
    expect(e!.tekst).not.toContain('Alma')
    const [v] = await push('systemarkitekt', f.id)
    expect(v!.tekst).not.toContain('Alma')
    expect(v!.tekst).not.toContain('Vakt 1')
    // Den som spurte, får ingenting om at noen er spurt.
    expect(await bjella('vanligB', f.id)).toEqual([])
    // Bare den som spurte, kan trekke den.
    expect(await p.feilkode('systemarkitekt', TREKK, [p.S, f.id])).toBe('PT409')
    expect(await p.kall('vanligB', TREKK, [p.S, f.id])).toMatchObject({ tilstand: 'trukket' })
    expect(await p.feilkode('vanligB', TREKK, [p.S, f.id])).toBe('PT409')
    expect(await bjella('systemarkitekt', f.id)).toEqual([])
    expect((await epost('systemarkitekt', f.id))[0]).toMatchObject({ utfall: 'stoppet' })
    expect((await push('systemarkitekt', f.id))[0]?.ferdig_kl ?? 'borte').not.toBeNull()
    // Ingen beskjed til den som trakk den, og ingenting om mottakerne står igjen.
    expect(await bjella('vanligB', f.id)).toEqual([])
    expect(await mottakerne(f.id)).toEqual([])
    expect(await p.feilkode('systemarkitekt', AVSLA, [p.S, f.id])).toBe('PT409')
  })

  it('går videre når mottakeren avslår: ingen spørres to ganger, og et steg på en tilstand som er endret imens, gjør ingenting', async () => {
    const a = await vakt('Alma Berg', dag(23))
    const f = await gi(a, 'Jonas Vik')
    expect(await p.kall('systemarkitekt', AVSLA, [p.S, f.id])).toMatchObject({ tilstand: 'avslatt' })
    expect(await p.feilkode('systemarkitekt', AVSLA, [p.S, f.id])).toBe('PT409')
    expect(await tilstanden(f.id)).toBe('aktiv')
    expect(await mottakerne(f.id)).toEqual([{ medarbeider_id: id('Jonas Vik'), avsluttet: 'avslatt' }])
    expect(await bjella('systemarkitekt', f.id)).toEqual([])
    // Serveren får den til vurdering med en gang.
    expect(await tjeneste<{ id: string }[]>(FORFALT)).toContainEqual({ fagmiljo: p.S, id: f.id })
    // Steget krever tilstanden serveren så.
    expect(await feilSomTjeneste(STEG, [p.S, f.id, JSON.stringify({ aktiv: null, spurt: 0 }), JSON.stringify({ spor: { medarbeider: id('Sanna Myhre'), svarfrist: om(24) } })])).toBe('PT409')
    // Den som har avslått, kan ikke spørres igjen.
    expect(await feilSomTjeneste(STEG, [p.S, f.id, JSON.stringify({ aktiv: null, spurt: 1 }), JSON.stringify({ spor: { medarbeider: id('Jonas Vik'), svarfrist: om(24) } })])).toBe('23505')
    expect(await tjeneste(STEG, [p.S, f.id, JSON.stringify({ aktiv: null, spurt: 1 }), JSON.stringify({ spor: { medarbeider: id('Sanna Myhre'), svarfrist: om(24) } })])).toEqual({ tilstand: 'aktiv' })
    // Den som spurte, får ingen beskjed om avslaget; bare når ingen kunne.
    expect(await bjella('vanligB', f.id)).toEqual([])
    expect(await tjeneste(STEG, [p.S, f.id, JSON.stringify({ aktiv: id('Sanna Myhre'), spurt: 2 }), JSON.stringify({ avslutt_mottaker: 'uaktuell', avslutt: 'ingen' })])).toEqual({ tilstand: 'ingen' })
    expect((await bjella('vanligB', f.id))[0]!.hendelser[0]!.tekst).toMatch(/^Ingen kunne overta Vakt 1 .*\. Du har den fortsatt\. Kontakt vaktplanansvarlig/)
    expect(await mottakerne(f.id)).toEqual([])
    // Vakten er fortsatt Almas.
    expect((await rader('Alma Berg', dag(23))).map((o) => o.status)).toEqual([S_ID.duty1])
  })

  it('flytter vakten når mottakeren godtar, med låsen, uten merknad, med opphavet i loggen og uten det vanlige endringsvarselet', async () => {
    const d = dag(24)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: d, oppforing: null, revisjon: null, status: S_ID.duty1, merknad: 'Syntetisk merknad', laast: true }])])
    const a = (await rader('Alma Berg', d))[0]!
    const f = await gi(a, 'Jonas Vik')
    // Kalenderen må være slik serveren vurderte den.
    expect(await feilSomTjeneste(GODTA, [p.S, p.id('systemarkitekt'), f.id, JSON.stringify([])])).toBe('PT409')
    // Bare den som har forespørselen, kan godta.
    expect(await feilSomTjeneste(GODTA, [p.S, p.id('arkitektB'), f.id, JSON.stringify(await avtrykk(['Alma Berg'], [d]))])).toBe('PT409')
    const foer = (await tabell<{ n: number }>(`select count(*)::int as n from intern.enhetsvarsler where formal = 'kalenderendring' and bruker_id = $1`, [p.id('systemarkitekt')]))[0]!.n
    expect(await godta(f.id)).toMatchObject({ rolle: 'mottaker', tilstand: 'gjennomfort' })
    expect(await rader('Alma Berg', d)).toEqual([])
    expect(await rader('Jonas Vik', d)).toEqual([expect.objectContaining({ status: S_ID.duty1, laast: true })])
    expect((await rader('Jonas Vik', d))[0]!.merknad).toBeUndefined()
    const logg = await tabell<{ opphav: string | null; medarbeider_id: string }>(
      `select opphav, medarbeider_id from personal.endringer where dato = $1 and opphav = 'vaktforesporsel' order by id`, [d])
    expect(logg.map((x) => x.medarbeider_id).sort()).toEqual([id('Alma Berg'), id('Jonas Vik')].sort())
    expect((await tabell<{ n: number }>(`select count(*)::int as n from intern.enhetsvarsler where formal = 'kalenderendring' and bruker_id = $1`, [p.id('systemarkitekt')]))[0]!.n).toBe(foer)
    // Begge får beskjed, og forespørselen kan ikke godtas igjen.
    expect((await bjella('vanligB', f.id))[0]!.hendelser[0]!.tekst).toMatch(/^En kollega har overtatt Vakt 1 /)
    expect((await bjella('systemarkitekt', f.id))[0]!.hendelser[0]!.tekst).toMatch(/^Du har overtatt Vakt 1 /)
    expect(await feilSomTjeneste(GODTA, [p.S, p.id('systemarkitekt'), f.id, JSON.stringify(await avtrykk(['Alma Berg', 'Jonas Vik'], [d]))])).toBe('PT409')
    expect(await mottakerne(f.id)).toEqual([])
    expect((await mine('vanligB')).bundne).not.toContain(a.id)
  })

  it('avsluttes når vaktplanansvarlig tar bort vakten, og vurderes på nytt når mottakerens dag endres', async () => {
    const a = await vakt('Alma Berg', dag(26))
    const f = await gi(a, 'Jonas Vik')
    // Mottakerens kalender endres: serveren vurderer om hen fortsatt kan.
    await tjeneste(FORFALT)
    await vakt('Jonas Vik', dag(27), S_ID.homeOffice)
    expect(await tjeneste<{ id: string }[]>(FORFALT)).toContainEqual({ fagmiljo: p.S, id: f.id })
    const r = (await rader('Alma Berg', dag(26)))[0]!
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag(26), oppforing: r.id, revisjon: r.revisjon, status: null }])])
    expect(await tilstanden(f.id)).toBe('ugyldig')
    expect(await bjella('systemarkitekt', f.id)).toEqual([])
    expect((await bjella('vanligB', f.id))[0]!.hendelser[0]!.tekst).toMatch(/^Forespørselen om Vakt 1 .* gjelder ikke lenger/)
  })

  it('går videre når svarfristen er ute, og avsluttes når sluttfristen er passert', async () => {
    const a = await vakt('Alma Berg', dag(28))
    const f = await gi(a, 'Jonas Vik')
    await p.somServer((tx) => tx.query(`update personal.vaktforesporsel_mottakere set svarfrist = now() - interval '1 minute' where foresporsel_id = $1`, [f.id]))
    expect(await p.feilkode('systemarkitekt', AVSLA, [p.S, f.id])).toBe('PT409')
    expect(await feilSomTjeneste(GODTA, [p.S, p.id('systemarkitekt'), f.id, JSON.stringify(await avtrykk(['Alma Berg', 'Jonas Vik'], [dag(28)]))])).toBe('PT409')
    expect(await tjeneste<{ id: string }[]>(FORFALT)).toContainEqual({ fagmiljo: p.S, id: f.id })
    expect(await mottakerne(f.id)).toEqual([{ medarbeider_id: id('Jonas Vik'), avsluttet: 'utlopt' }])
    expect(await bjella('systemarkitekt', f.id)).toEqual([])
    await p.somServer((tx) => tx.query(`update personal.vaktforesporsler set sluttfrist = now() - interval '1 minute' where id = $1`, [f.id]))
    await tjeneste(FORFALT)
    expect(await tilstanden(f.id)).toBe('ingen')
    // En avsluttet forespørsel slettes etter 30 dager.
    await p.somServer((tx) => tx.query(`update personal.vaktforesporsler set avsluttet_kl = now() - interval '31 days' where id = $1`, [f.id]))
    await tjeneste(FORFALT)
    expect(await tilstanden(f.id)).toBeUndefined()
  })
})

describe('å bytte vakt', () => {
  it('bytter begge vaktene i én transaksjon når kollegaen godtar, og begge får beskjed', async () => {
    const [d1, d2] = [dag(30), dag(31)]
    const a = await vakt('Alma Berg', d1)
    const b = await vakt('Jonas Vik', d2)
    // Et bytte må ha en mottaker, og den er den andre vaktens medarbeider.
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'bytte', oppforing: a.id, revisjon: a.revisjon, motpart_oppforing: b.id, motpart_revisjon: b.revisjon, sluttfrist: om(72) })])).toBe('22023')
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'bytte', oppforing: a.id, revisjon: a.revisjon, motpart_oppforing: b.id, motpart_revisjon: b.revisjon, sluttfrist: om(72), mottaker: { medarbeider: id('Sanna Myhre'), svarfrist: om(24) } })])).toBe('22023')
    const f = await bytt(a, b)
    const inn = (await mine('systemarkitekt')).innkommende.find((x) => x.id === f.id)!
    expect(inn).toMatchObject({ art: 'bytte', initiativtaker: 'Alma Berg', motpart: expect.objectContaining({ dato: d2 }) })
    expect(inn).toMatchObject({ initiativtaker_kort: 'Alma', motpart: expect.objectContaining({ kort: 'Jonas' }) })
    expect((await bjella('systemarkitekt', f.id))[0]!.hendelser[0]!.tekst).toMatch(dager('Alma spør om du kan ta Vakt 1', d1, 'i stedet for', d2, '.'))
    // Begge vaktene er bundet, og hver ser bare sin egen; en tredje ser ingen av dem.
    expect((await mine('vanligB')).bundne).toContain(a.id)
    expect((await mine('vanligB')).bundne).not.toContain(b.id)
    expect((await mine('systemarkitekt')).bundne).toContain(b.id)
    expect((await mine('adminB')).bundne).not.toEqual(expect.arrayContaining([a.id]))
    expect((await mine('adminB')).bundne).not.toEqual(expect.arrayContaining([b.id]))
    // En ny forespørsel mot kollegaens bundne vakt avvises som enhver vakt som ikke kan byttes, ikke som «har en forespørsel».
    const c = await vakt('Alma Berg', dag(38))
    expect(await feilSomTjeneste(OPPRETT, [p.S, p.id('vanligB'), JSON.stringify({ art: 'bytte', oppforing: c.id, revisjon: c.revisjon, motpart_oppforing: b.id, motpart_revisjon: b.revisjon, sluttfrist: om(72), mottaker: { medarbeider: id('Jonas Vik'), svarfrist: om(24) } })])).toBe('22023')
    await godta(f.id)
    expect((await rader('Alma Berg', d1)).length + (await rader('Jonas Vik', d2)).length).toBe(0)
    expect((await rader('Jonas Vik', d1)).map((o) => o.status)).toEqual([S_ID.duty1])
    expect((await rader('Alma Berg', d2)).map((o) => o.status)).toEqual([S_ID.duty1])
    // Hver får vakten de har nå, i stedet for den de hadde.
    expect((await bjella('vanligB', f.id))[0]!.hendelser[0]!.tekst).toMatch(dager('Du har nå Vakt 1', d2, 'i stedet for', d1, '.'))
    expect((await bjella('systemarkitekt', f.id))[0]!.hendelser[0]!.tekst).toMatch(dager('Du har nå Vakt 1', d1, 'i stedet for', d2, '.'))
  })

  it('avsluttes når kollegaen avslår eller ikke svarer, uten å gå videre, og den som spurte får beskjed uten grunn', async () => {
    const [d1, d2, d3, d4] = [dag(32), dag(33), dag(34), dag(35)]
    const f = await bytt(await vakt('Alma Berg', d1), await vakt('Jonas Vik', d2))
    await p.kall('systemarkitekt', AVSLA, [p.S, f.id])
    expect(await tilstanden(f.id)).toBe('avslatt')
    expect((await bjella('vanligB', f.id))[0]!.hendelser[0]!.tekst).toMatch(/^Byttet ble ikke godtatt\. Du har fortsatt Vakt 1 \S+ \d+\. \S+\.$/)
    const g = await bytt(await vakt('Alma Berg', d3), await vakt('Jonas Vik', d4))
    await p.somServer((tx) => tx.query(`update personal.vaktforesporsel_mottakere set svarfrist = now() - interval '1 minute' where foresporsel_id = $1`, [g.id]))
    await tjeneste(FORFALT)
    expect(await tilstanden(g.id)).toBe('utlopt')
    expect((await bjella('vanligB', g.id))[0]!.hendelser[0]!.tekst).toMatch(/^Byttet ble ikke besvart i tide\. Du har fortsatt Vakt 1 /)
    expect(await mottakerne(g.id)).toEqual([])
  })

  it('avsluttes når vaktplanansvarlig flytter kollegaens vakt til en annen', async () => {
    const [d1, d2] = [dag(36), dag(37)]
    const b = await vakt('Jonas Vik', d2)
    const f = await bytt(await vakt('Alma Berg', d1), b)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([
      { medarbeider: id('Jonas Vik'), dato: d2, oppforing: b.id, revisjon: b.revisjon, status: null },
      { medarbeider: id('Sanna Myhre'), dato: d2, oppforing: null, revisjon: null, status: S_ID.duty1 },
    ])])
    expect(await tilstanden(f.id)).toBe('ugyldig')
    expect(await bjella('systemarkitekt', f.id)).toEqual([])
  })
})

describe('visningen', () => {
  it('gir navnet, tonen og ikonet fra oppsettet til vakten og kalenderen rundt, og profilbildene i et bytte', async () => {
    const a = await vakt('Alma Berg', dag(88))
    const b = await vakt('Jonas Vik', dag(89), S_ID.duty1)
    await vakt('Jonas Vik', dag(92), S_ID.duty2)
    const f = await bytt(a, b)
    const inn = (await mine('systemarkitekt')).innkommende.find((x) => x.id === f.id)!
    const oppsett = await tabell<{ d: { name: string; tone: string; icon: string } }>(
      'select personal.statusdef(personal.regler_for($1, $2::date), $3) as d', [p.S, dag(88), S_ID.duty1])
    expect(inn).toMatchObject({ navn: oppsett[0]!.d.name, tone: oppsett[0]!.d.tone, ikon: oppsett[0]!.d.icon })
    expect(inn.naermeste).toContainEqual(expect.objectContaining({ dato: dag(92), status: S_ID.duty2, tone: expect.any(String), ikon: expect.any(String) }))
    // De syntetiske medarbeiderne har ingen profil, så ingen bilder; nøklene står likevel.
    expect(inn).toHaveProperty('initiativtaker_bilde', null)
    expect(inn.motpart).toHaveProperty('bilde', null)
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('kortnavnet: fornavnet, med etternavnets initial når en annen har samme fornavn, og hele navnet når også initialen er lik', async () => {
    const kort = async (navn: string) =>
      (await tabell<{ k: string }>('select personal.kortnavn(m) as k from personal.medarbeidere m where m.fagmiljo_id = $1 and m.syntetisk_navn = $2', [p.S, navn]))[0]!.k
    const ny = (navn: string) =>
      p.somServer((tx) =>
        tx.query(
          `insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, syntetisk_stilling_id, aktiv_fra)
           select fagmiljo_id, $2, syntetisk_stilling_id, aktiv_fra from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn = 'Alma Berg'`,
          [p.S, navn],
        ),
      )
    expect(await kort('Alma Berg')).toBe('Alma')
    await ny('Alma Dahl')
    expect(await kort('Alma Berg')).toBe('Alma B.')
    expect(await kort('Alma Dahl')).toBe('Alma D.')
    await ny('Alma Brekke')
    expect(await kort('Alma Berg')).toBe('Alma Berg')
    expect(await kort('Alma Dahl')).toBe('Alma D.')
    await p.somServer((tx) => tx.query(`delete from personal.medarbeidere where fagmiljo_id = $1 and syntetisk_navn in ('Alma Dahl', 'Alma Brekke')`, [p.S]))
  })
})

describe('vinduet, tilgangen og varslene', () => {
  it('merker forespørselen som sett på alle enhetene, uten å svare på den', async () => {
    const f = await gi(await vakt('Alma Berg', dag(40)), 'Jonas Vik')
    expect(await p.kall('systemarkitekt', VIST, [p.S, [f.id]])).toBe(1)
    expect(await p.kall('systemarkitekt', VIST, [p.S, [f.id]])).toBe(0)
    // Den som spurte, kan ikke merke den.
    expect(await p.kall('vanligB', VIST, [p.S, [f.id]])).toBe(0)
    expect(await tilstanden(f.id)).toBe('aktiv')
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('dørklokken: bare medarbeideren ser raden sin, og den har ikke noe innhold', async () => {
    const f = await gi(await vakt('Alma Berg', dag(43)), 'Jonas Vik')
    const rader = (person: string) =>
      p.kall<string[]>(person, `select coalesce(array_agg(medarbeider_id::text order by medarbeider_id), '{}') from public.personal_foresporselklokker`)
    expect(await rader('vanligB')).toEqual([id('Alma Berg')])
    expect(await rader('systemarkitekt')).toEqual([id('Jonas Vik')])
    expect(await rader('adminB')).not.toContain(id('Alma Berg'))
    expect(await rader('adminB')).not.toContain(id('Jonas Vik'))
    const kolonner = await tabell<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'personal_foresporselklokker' order by ordinal_position`,
    )
    expect(kolonner.map((k) => k.column_name)).toEqual(['medarbeider_id', 'fagmiljo_id', 'siste_endring'])
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('er stengt når funksjonen er av i fagmiljøet', async () => {
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-vaktforesporsler', $1, 'av', 'Syntetisk i testen')`, [p.S])
    expect(await p.feilkode('vanligB', MINE, [p.S])).toBe('P0002')
    expect(await feilSomTjeneste(GRUNNLAG, [p.S, p.id('vanligB'), null, iDag, iDag])).toBe('P0002')
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-vaktforesporsler', $1, 'på', 'Syntetisk i testen')`, [p.S])
    expect(await p.feilkode('vanligB', MINE, [p.S])).toBeNull()
  })

  it('gir serveren grunnlaget med de mottatte forespørslene og hvem som kan svare', async () => {
    const g = await tjeneste<{ meg: string; kanSvare: string[]; mottatt: { medarbeider: string }[]; forslagsgrunnlag: { grunnlag: { medarbeidere: unknown[] } } }>(
      GRUNNLAG, [p.S, p.id('vanligB'), null, iDag, dag(40)])
    expect(g.meg).toBe(id('Alma Berg'))
    // I testmiljøet kan de syntetiske medarbeiderne svare (med «Vis som»).
    expect(g.kanSvare).toEqual(expect.arrayContaining([id('Jonas Vik'), id('Sanna Myhre')]))
    expect(g.mottatt.map((x) => x.medarbeider)).toContain(id('Jonas Vik'))
    expect(g.forslagsgrunnlag.grunnlag.medarbeidere.length).toBeGreaterThan(5)
    // Bare tjenesterollen.
    expect(await p.feilkode('vanligB', GRUNNLAG, [p.S, p.id('vanligB'), null, iDag, iDag])).toBe('42501')
  })

  it('har varsler som ikke kan slås av, og e-posten sendes én gang', async () => {
    const valg = await p.kall<{ formal: string }[]>('systemarkitekt', 'select public.mine_enhetsvarselformal()')
    expect(valg.map((x) => x.formal)).not.toContain('vaktforesporsel')
    expect(await p.feilkode('systemarkitekt', `select public.sett_enhetsvarselvalg('vaktforesporsel', false)`)).toBe('P0002')
    const f = await gi(await vakt('Alma Berg', dag(41)), 'Jonas Vik')
    const hentet = await tjeneste<{ id: string; nokkel: string; til: string; sti: string }[]>('select public.epost_hent()')
    const min = hentet.find((x) => x.sti === `#/personal/foresporsel/${f.id}/${p.S}`)!
    expect(min.nokkel).toBe(`vaktforesporsel:${p.id('systemarkitekt')}:vf:${f.id}:${id('Jonas Vik')}:ny`)
    // Holdt mens den sendes: hentes ikke to ganger.
    expect((await tjeneste<{ id: string }[]>('select public.epost_hent()')).map((x) => x.id)).not.toContain(min.id)
    await tjeneste('select public.epost_kvitter($1)', [JSON.stringify([{ id: min.id, sendt: true }])])
    expect((await epost('systemarkitekt', f.id))[0]).toMatchObject({ utfall: 'sendt' })
    // Bare tjenesterollen.
    expect(await p.feilkode('systemarkitekt', 'select public.epost_hent()')).toBe('42501')
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })

  it('sender ikke e-posten når forespørselen ikke er mottakerens lenger', async () => {
    const f = await gi(await vakt('Alma Berg', dag(42)), 'Jonas Vik')
    await p.kall('systemarkitekt', AVSLA, [p.S, f.id])
    const hentet = await tjeneste<{ sti: string }[]>('select public.epost_hent()')
    expect(hentet.map((x) => x.sti)).not.toContain(`#/personal/foresporsel/${f.id}/${p.S}`)
    await p.kall('vanligB', TREKK, [p.S, f.id])
  })
})

describe('oppsettet', () => {
  it('tar imot valget «Skjerm fra vaktforespørsler» som ja eller nei', async () => {
    const regler = (await p.somServer((tx) => tx.query<{ regler: { statuses: Record<string, unknown>[] } }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S]))).rows[0]!.regler
    const med = (v: unknown) => ({ ...regler, statuses: regler.statuses.map((s) => (s.id === S_ID.homeOffice ? { ...s, shieldsFromRequests: v } : s)) })
    const formfeil = (r: unknown) => p.somServer((tx) => tx.query<{ f: unknown }>('select personal.oppsettformfeil($1) as f', [JSON.stringify(r)])).then((x) => x.rows[0]!.f)
    expect(await formfeil(med(true))).toEqual([])
    expect(await formfeil(med("ja"))).not.toEqual([])
  })
})

// Sandkasse har bare syntetiske medarbeidere, så regelen prøves med en testkonto i et annet fagmiljø.
describe('profilbildet', () => {
  it('gis bare for et aktivt medlem av fagmiljøet', async () => {
    const F = p.galleri.fagmiljo.B
    const bruker = await opprettBruker(p.db, { brukernavn: 'test.bildevf', fornavn: 'Bilde', etternavn: 'Testesen', rolle: 'user' })
    await opprettMedlem(p.db, bruker, F)
    const m = await p.somServer(async (tx) =>
      (await tx.query<{ id: string }>(
        `insert into personal.medarbeidere (fagmiljo_id, bruker_id, aktiv_fra) values ($1, $2, current_date)
         on conflict (fagmiljo_id, bruker_id) do update set aktiv_fra = excluded.aktiv_fra returning id`, [F, bruker])).rows[0]!)
    const bilde = async () => (await tabell<{ b: unknown }>('select personal.medarbeiderbilde($1) as b', [m.id]))[0]!.b
    expect(await bilde()).toBeNull()
    await p.somServer((tx) => tx.query(`update public.profiles set avatar_path = id::text || '/avatar.webp' where id = $1`, [bruker]))
    expect(await bilde()).toEqual({ sti: `${bruker}/avatar.webp`, endret: expect.any(String) })
    await avsluttMedlemskap(p.db, bruker, F)
    expect(await bilde()).toBeNull()
  })
})
