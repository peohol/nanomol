/**
 * Serverendepunktet for vaktforespørslene (`src/personal/foresporsler`, #1242,
 * docs/personal.md §6.7) mot testdatabasen med alle migrasjonene, i Sandkasse
 * med de syntetiske medarbeiderne og «Vis som»:
 *
 * - «Gi bort vakten» spør én om gangen, den best egnede etter fordelingens
 *   regler, aldri noen som ikke kan ta vakten (kvalifikasjon, fri den dagen,
 *   en status som ikke godtar vakten);
 * - de som har fri nå (skjermet), hoppes over uten å regnes som spurt, og
 *   et avslag eller en frist som går ut, går videre til neste, uten at noen
 *   spørres to ganger;
 * - et bytte kontrolleres på begge sider, og en kollega som har fri nå, får
 *   ingen forespørsel; beskjeden sier ikke hvorfor;
 * - å godta vurderer alt på nytt og flytter vakten;
 * - klokken krever nøkkelen og går uten at noen har appen åpen, og e-postene
 *   sendes én gang hver.
 *
 * Supabase Auth er byttet ut med et oppdiktet token per person; kallene går
 * som PostgREST ville gjort dem. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withRequestShielding } from '@delt/personal/catalog'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { behandleVaktforesporsler } from '../../personal/foresporsler/endepunkt'
import type { Epostsender, Utgaende } from '../../server/epost'
import { arbeidsdager, dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, nyOppsettversjon, settPublisertTil, testtoken, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let dag: (n: number) => string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const navnFor = (medarbeider: string) => [...ider].find(([, v]) => v === medarbeider)?.[0]

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const KVALIFISERT_V1 = ['Jonas Vik', 'Sanna Myhre', 'Emil Østby', 'Noor Aasen', 'Tobias Lunde', 'Maja Holte', 'Fredrik Solvik', 'Ingrid Falk', 'Henrik Dahl']

/** E-postene «sendt» i testen. */
const sendt: (Utgaende & { lenke: string })[] = []
const sender: Epostsender = async (e) => {
  sendt.push(e)
  return true
}

async function kall(person: string | null, kropp: unknown, { metode = 'POST', token }: { metode?: string; token?: string } = {}) {
  const r = await behandleVaktforesporsler(
    new Request('http://lokal/api/personal-vaktforesporsler', {
      method: metode,
      headers: token ? { authorization: `Bearer ${token}` } : person ? { authorization: `Bearer ${testtoken(person)}` } : {},
      ...(metode === 'POST' ? { body: JSON.stringify(kropp) } : {}),
    }),
    { CRON_SECRET: 'klokkenokkel' },
    fordelingsoppsett(p),
    sender,
  )
  return { status: r.status, svar: (await r.json()) as Record<string, unknown> }
}
const klokke = () => kall(null, null, { metode: 'GET', token: 'klokkenokkel' })

async function rader(navn: string, dato: string): Promise<Oppforing[]> {
  return (await kalender(p, 'adminB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
}
async function legg(navn: string, datoer: readonly string[], status: string): Promise<void> {
  await p.kall('adminB', ENDRE, [p.S, JSON.stringify(datoer.map((dato) => ({ medarbeider: id(navn), dato, oppforing: null, revisjon: null, status })))])
}
async function fjern(navn: string, datoer: readonly string[]): Promise<void> {
  const r = (await kalender(p, 'adminB', datoer[0]!, datoer.at(-1)!)).oppforinger.filter((o) => o.medarbeider === id(navn) && datoer.includes(o.dato))
  await p.kall('adminB', ENDRE, [p.S, JSON.stringify(r.map((o) => ({ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status: null })))])
}
async function vakt(navn: string, dato: string): Promise<Oppforing> {
  await legg(navn, [dato], S_ID.duty1)
  return (await rader(navn, dato)).find((o) => o.status === S_ID.duty1)!
}
const mottakere = async (f: string) =>
  (await p.db.query<{ medarbeider_id: string; avsluttet: string | null }>('select medarbeider_id, avsluttet from personal.vaktforesporsel_mottakere where foresporsel_id = $1 order by spurt_kl, medarbeider_id', [f])).rows
const tilstand = async (f: string) => (await p.db.query<{ tilstand: string }>('select tilstand from personal.vaktforesporsler where id = $1', [f])).rows[0]?.tilstand
/** Viser vanligB og systemarkitekt som medarbeiderne. */
const visSom = (person: 'vanligB' | 'systemarkitekt', navn: string) => p.kall(person, 'select public.personal_vis_som($1, null, $2)', [p.S, id(navn)])
const giBort = (a: Oppforing) => kall('vanligB', { handling: 'ny', fagmiljo: p.S, art: 'overtakelse', oppforing: a.id, dato: a.dato })
const aktiv = async (f: string) => (await mottakere(f)).find((m) => m.avsluttet === null)?.medarbeider_id

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-vaktforesporsler']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [f, p.S]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk i testen')`, [f, p.S])
  }
  // Som i produksjonen etter skjermingsmigrasjonen: Ferie, Avspasering og Borte skjermer.
  await nyOppsettversjon(p, (r) => withRequestShielding(r as unknown as RuleSet) as unknown as Record<string, unknown>)
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  dag = dagfordeler(() => iDag)
  await visSom('vanligB', 'Alma Berg')
}, 120_000)
afterAll(async () => {
  await p.db.close()
})

describe('å gi bort en vakt', () => {
  it('spør én som kan ta vakten, aldri en som har fri den dagen, og går videre ved avslag uten å spørre noen to ganger', async () => {
    const d = dag(30)
    // Noor har ferie den dagen: kan ikke ta vakten, og spørres aldri.
    await legg('Noor Aasen', [d], S_ID.vacation)
    const a = await vakt('Alma Berg', d)
    const r = await giBort(a)
    expect(r.status, JSON.stringify(r.svar)).toBe(200)
    const f = (r.svar.foresporsel as { id: string; rolle: string }).id
    expect(r.svar.foresporsel).toMatchObject({ rolle: 'initiativtaker', tilstand: 'aktiv' })
    // Den som spurte, får ikke vite hvem som er spurt.
    expect(JSON.stringify(r.svar)).not.toMatch(new RegExp(KVALIFISERT_V1.map((n) => id(n)).join('|')))
    const spurt: string[] = []
    for (let i = 0; i < KVALIFISERT_V1.length; i++) {
      const m = await aktiv(f)
      if (!m) break
      expect(KVALIFISERT_V1.map(id), `${navnFor(m)} kan ta vakten`).toContain(m)
      expect(spurt).not.toContain(m)
      spurt.push(m)
      await visSom('systemarkitekt', navnFor(m)!)
      expect((await kall('systemarkitekt', { handling: 'svar', fagmiljo: p.S, foresporsel: f, svar: 'avsla' })).status).toBe(200)
    }
    // Alle som kunne, er spurt én gang; da er det ingen igjen, og den som spurte, får beskjed.
    expect(spurt.map(navnFor).sort()).toEqual(KVALIFISERT_V1.filter((n) => n !== 'Noor Aasen').sort())
    expect(await tilstand(f)).toBe('ingen')
    expect((await rader('Alma Berg', d)).map((o) => o.status)).toEqual([S_ID.duty1])
    // Ingenting om hvem som ble spurt eller sa nei, står igjen.
    expect(await mottakere(f)).toEqual([])
  })

  it('hopper over dem som har fri nå, uten å regne dem som spurt, og sier fra med en gang når ingen kan', async () => {
    const d = dag(40)
    const naa = arbeidsdager(iDag, 0, 5)
    const fri = KVALIFISERT_V1.filter((n) => n !== 'Henrik Dahl')
    // Alle utenom Henrik har ferie nå (de kan ta vakten om 40 dager).
    for (const n of fri) await legg(n, [iDag, ...naa.filter((x) => x !== iDag)], S_ID.vacation)
    const a = await vakt('Alma Berg', d)
    const r = await giBort(a)
    const f = (r.svar.foresporsel as { id: string }).id
    expect(await mottakere(f)).toEqual([{ medarbeider_id: id('Henrik Dahl'), avsluttet: null }])
    // Henrik sier nei: de andre har fortsatt fri, så forespørselen venter uten å spørre noen.
    await visSom('systemarkitekt', 'Henrik Dahl')
    await kall('systemarkitekt', { handling: 'svar', fagmiljo: p.S, foresporsel: f, svar: 'avsla' })
    expect(await tilstand(f)).toBe('aktiv')
    expect(await aktiv(f)).toBeUndefined()
    // De er tilbake: neste gang den vurderes, spørres en av dem.
    for (const n of fri) await fjern(n, [iDag, ...naa.filter((x) => x !== iDag)])
    await klokke()
    expect(fri.map(id)).toContain(await aktiv(f))
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])

    // En vakt ingen kan ta: beskjed med en gang, ingen forespørsel.
    const d2 = dag(41)
    for (const n of KVALIFISERT_V1) await legg(n, [d2], S_ID.vacation)
    const ingen = await giBort(await vakt('Alma Berg', d2))
    expect(ingen).toMatchObject({ status: 422, svar: { feil: expect.stringMatching(/^Ingen andre kan ta vakten/) } })
  })

  it('flytter vakten når mottakeren godtar, etter en ny kontroll', async () => {
    const d = dag(50)
    const a = await vakt('Alma Berg', d)
    const f = ((await giBort(a)).svar.foresporsel as { id: string }).id
    const m = navnFor((await aktiv(f))!)!
    // Klokken lar en som fortsatt kan ta vakten, beholde forespørselen.
    await klokke()
    expect(navnFor((await aktiv(f))!)).toBe(m)
    await visSom('systemarkitekt', m)
    // En annen enn den som har forespørselen, kan ikke godta.
    expect((await kall('vanligB', { handling: 'svar', fagmiljo: p.S, foresporsel: f, svar: 'godta' })).status).toBe(409)
    const r = await kall('systemarkitekt', { handling: 'svar', fagmiljo: p.S, foresporsel: f, svar: 'godta' })
    expect(r.status, JSON.stringify(r.svar)).toBe(200)
    expect(await rader('Alma Berg', d)).toEqual([])
    expect((await rader(m, d)).map((o) => o.status)).toEqual([S_ID.duty1])
    expect(await tilstand(f)).toBe('gjennomfort')
  })

  it('går videre når mottakeren får fri etter å ha blitt spurt, uten at det regnes som et avslag', async () => {
    const d = dag(60)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    const forste = (await aktiv(f))!
    // Ferie den dagen vakten gjelder: hen kan ikke ta den lenger.
    await legg(navnFor(forste)!, [d], S_ID.vacation)
    await klokke()
    const etter = await mottakere(f)
    expect(etter.find((x) => x.medarbeider_id === forste)?.avsluttet).toBe('uaktuell')
    expect(etter.filter((x) => x.avsluttet === null)).toHaveLength(1)
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])
  })

  it('beholder mottakeren som får fri sent i svartiden, når tiden hen alt har hatt er nok', async () => {
    const d = dag(62)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    const forste = (await aktiv(f))!
    // Spurt for to uker siden med fristen som før: det meste av svartiden er alt gått, uten fri.
    await p.db.query("update personal.vaktforesporsel_mottakere set spurt_kl = now() - interval '14 days' where foresporsel_id = $1 and medarbeider_id = $2", [f, forste])
    const fri = arbeidsdager(iDag, 0, 6)
    await legg(navnFor(forste)!, fri, S_ID.vacation)
    await klokke()
    expect((await mottakere(f)).filter((x) => x.avsluttet === null).map((x) => x.medarbeider_id)).toEqual([forste])
    await fjern(navnFor(forste)!, fri)
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])
  })
})

describe('å bytte vakt', () => {
  it('foreslår et lovlig bytte, og kollegaen godtar', async () => {
    const [d1, d2] = [dag(70), dag(71)]
    const a = await vakt('Alma Berg', d1)
    const b = await vakt('Jonas Vik', d2)
    const mal = await kall('vanligB', { handling: 'byttemal', fagmiljo: p.S, oppforing: a.id, dato: d1 })
    expect(mal.svar.mal).toContainEqual(expect.objectContaining({ oppforing: b.id, gyldig: true }))
    const r = await kall('vanligB', { handling: 'ny', fagmiljo: p.S, art: 'bytte', oppforing: a.id, dato: d1, motpart: b.id, motpartDato: d2 })
    expect(r.status, JSON.stringify(r.svar)).toBe(200)
    const f = (r.svar.foresporsel as { id: string }).id
    await visSom('systemarkitekt', 'Jonas Vik')
    expect((await kall('systemarkitekt', { handling: 'svar', fagmiljo: p.S, foresporsel: f, svar: 'godta' })).status).toBe(200)
    expect((await rader('Jonas Vik', d1)).map((o) => o.status)).toEqual([S_ID.duty1])
    expect((await rader('Alma Berg', d2)).map((o) => o.status)).toEqual([S_ID.duty1])
  })

  it('finner vakter ut den publiserte perioden, også langt etter den egne', async () => {
    const [d1, d2] = [dag(76), dag(160)]
    const a = await vakt('Alma Berg', d1)
    const b = await vakt('Jonas Vik', d2)
    const mal = await kall('vanligB', { handling: 'byttemal', fagmiljo: p.S, oppforing: a.id, dato: d1 })
    expect(mal.svar.mal).toContainEqual(expect.objectContaining({ oppforing: b.id, gyldig: true }))
  })

  it('sender ikke til en kollega som har fri nå, og sier ikke hvorfor', async () => {
    const [d1, d2] = [dag(72), dag(73)]
    const a = await vakt('Alma Berg', d1)
    const b = await vakt('Sanna Myhre', d2)
    const naa = arbeidsdager(iDag, 0, 10)
    await legg('Sanna Myhre', naa, S_ID.vacation)
    const mal = await kall('vanligB', { handling: 'byttemal', fagmiljo: p.S, oppforing: a.id, dato: d1 })
    expect(mal.svar.mal).toContainEqual(expect.objectContaining({ oppforing: b.id, gyldig: false, utilgjengelig: expect.stringMatching(/^Sanna Myhre er for tiden utilgjengelig for vaktforespørsler\./) }))
    const r = await kall('vanligB', { handling: 'ny', fagmiljo: p.S, art: 'bytte', oppforing: a.id, dato: d1, motpart: b.id, motpartDato: d2 })
    expect(r.status).toBe(422)
    expect(String(r.svar.feil)).toMatch(/utilgjengelig for vaktforespørsler\. Du kan sende en forespørsel fra \S+ \d+\. \S+\.$/)
    expect(String(r.svar.feil)).not.toMatch(/ferie/i)
    await fjern('Sanna Myhre', naa)
  })

  it('en tredje kan ikke skille en vakt med en aktiv forespørsel fra andre vakter som ikke kan byttes', async () => {
    const [d1, d2, d3, d4] = [dag(84), dag(85), dag(86), dag(87)]
    // Jonas foreslår et bytte med Noor: Noors vakt er bundet.
    await visSom('systemarkitekt', 'Jonas Vik')
    const j = await vakt('Jonas Vik', d1)
    const n = await vakt('Noor Aasen', d2)
    const r = await kall('systemarkitekt', { handling: 'ny', fagmiljo: p.S, art: 'bytte', oppforing: j.id, dato: d1, motpart: n.id, motpartDato: d2 })
    expect(r.status, JSON.stringify(r.svar)).toBe(200)
    // Maja har fri på Almas vaktdag: kan ikke ta den etter reglene.
    const a = await vakt('Alma Berg', d3)
    const m = await vakt('Maja Holte', d4)
    await legg('Maja Holte', [d3], S_ID.vacation)
    const mal = (await kall('vanligB', { handling: 'byttemal', fagmiljo: p.S, oppforing: a.id, dato: d3 })).svar.mal as Record<string, unknown>[]
    const form = (x: Record<string, unknown> | undefined) => x && { ...x, oppforing: undefined, dato: undefined, medarbeider: undefined }
    const bundet = form(mal.find((x) => x.oppforing === n.id))
    expect(bundet).toEqual(form(mal.find((x) => x.oppforing === m.id)))
    expect(bundet).toMatchObject({ gyldig: false, advarsler: [] })
    // Å foreslå det likevel: samme slags avslag som for Maja, uten ordet forespørsel.
    const mot = (b: Oppforing, d: string) => kall('vanligB', { handling: 'ny', fagmiljo: p.S, art: 'bytte', oppforing: a.id, dato: d3, motpart: b.id, motpartDato: d })
    const [tilNoor, tilMaja] = [await mot(n, d2), await mot(m, d4)]
    expect(tilNoor.status).toBe(tilMaja.status)
    expect(String(tilNoor.svar.feil)).toMatch(/^Noor Aasen kan ikke ta vakt 1 .* etter vaktplanens regler\.$/)
    expect(String(tilNoor.svar.feil)).not.toMatch(/forespørsel/i)
    await p.kall('systemarkitekt', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, (r.svar.foresporsel as { id: string }).id])
  })

  it('avviser et bytte kollegaen ikke kan ta etter reglene, uten å si hvorfor', async () => {
    const [d1, d2] = [dag(74), dag(75)]
    const a = await vakt('Alma Berg', d1)
    const b = await vakt('Maja Holte', d2)
    await legg('Maja Holte', [d1], S_ID.vacation)
    const r = await kall('vanligB', { handling: 'ny', fagmiljo: p.S, art: 'bytte', oppforing: a.id, dato: d1, motpart: b.id, motpartDato: d2 })
    expect(r).toMatchObject({ status: 422, svar: { feil: expect.stringMatching(/^Maja Holte kan ikke ta vakt 1 .* etter vaktplanens regler\.$/) } })
  })
})

describe('klokken og e-postene', () => {
  it('krever nøkkelen, og sender hver e-post én gang med lenken til forespørselen', async () => {
    expect((await kall(null, null, { metode: 'GET', token: 'feil' })).status).toBe(401)
    expect((await kall(null, null, { metode: 'GET' })).status).toBe(401)
    expect((await kall(null, { handling: 'ny' })).status).toBe(401)
    sendt.length = 0
    const d = dag(80)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    const til = sendt.filter((e) => e.lenke.includes(f))
    // I testmiljøet går e-posten til kontoen som viser medarbeideren (bare om noen gjør det).
    for (const e of til) {
      expect(e.lenke).toBe(`https://nanomol.no/#/personal/foresporsel/${f}/${p.S}`)
      expect(e.tekst).not.toContain('Alma')
    }
    const antall = sendt.length
    await klokke()
    expect(sendt.length).toBe(antall)
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])
  })

  it('går videre når svarfristen er ute, uten at noen har appen åpen', async () => {
    const d = dag(90)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    const forste = (await aktiv(f))!
    await p.somServer((tx) => tx.query(`update personal.vaktforesporsel_mottakere set svarfrist = now() - interval '1 second' where foresporsel_id = $1`, [f]))
    const r = await klokke()
    expect(r.status).toBe(200)
    expect(r.svar).toMatchObject({ feilet: 0 })
    const etter = await mottakere(f)
    expect(etter.find((x) => x.medarbeider_id === forste)?.avsluttet).toBe('utlopt')
    const ny = etter.find((x) => x.avsluttet === null)!.medarbeider_id
    expect(ny).not.toBe(forste)
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])
  })
})

describe('prøvehjelpen i testmiljøet', () => {
  const hopp = (person: string, f: string, til: string) => kall(person, { handling: 'hopp', fagmiljo: p.S, foresporsel: f, til })

  it('lar bare en systemarkitekt hoppe til fristene, og klokken går med en gang', async () => {
    const d = dag(100)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    const forste = (await aktiv(f))!
    // Svaret sier bare at det er et testmiljø (appen viser prøvehjelpen for systemarkitekter); en vanlig medarbeider kan ikke bruke den.
    const testmiljo = async (person: string) => (await p.kall<{ testmiljo: boolean }>(person, 'select public.personal_vaktforesporsler($1)', [p.S])).testmiljo
    expect(await testmiljo('vanligB')).toBe(true)
    expect((await hopp('vanligB', f, 'svarfrist')).status).toBe(404)
    expect(await aktiv(f)).toBe(forste)
    expect((await hopp('systemarkitekt', f, 'ukjent')).status).toBe(400)
    // Systemarkitekten i testmiljøet: svarfristen går ut, og den neste spørres med en gang.
    const r = await hopp('systemarkitekt', f, 'svarfrist')
    expect(r.status, JSON.stringify(r.svar)).toBe(200)
    const etter = await mottakere(f)
    expect(etter.find((x) => x.medarbeider_id === forste)?.avsluttet).toBe('utlopt')
    expect(etter.find((x) => x.avsluttet === null)?.medarbeider_id).not.toBe(forste)
    // Sluttfristen: ingen kunne, og vakten er fortsatt Almas.
    expect((await hopp('systemarkitekt', f, 'sluttfrist')).status).toBe(200)
    expect(await tilstand(f)).toBe('ingen')
    expect((await rader('Alma Berg', d)).map((o) => o.status)).toEqual([S_ID.duty1])
    // En avsluttet forespørsel kan ikke hoppes i.
    expect((await hopp('systemarkitekt', f, 'svarfrist')).status).toBe(409)
  })

  it('finnes ikke i et fagmiljø som ikke er et testmiljø', async () => {
    const d = dag(101)
    const f = ((await giBort(await vakt('Alma Berg', d))).svar.foresporsel as { id: string }).id
    // Fagmiljøet gjøres til et vanlig fagmiljø uten å slå av funksjonene (utløserne krever det ellers).
    const testmiljo = (verdi: boolean) =>
      p.somServer(async (tx) => {
        await tx.query('set local session_replication_role = replica')
        await tx.query('update public.fagmiljoer set testmiljo = $2 where id = $1', [p.S, verdi])
      })
    await testmiljo(false)
    try {
      expect((await hopp('systemarkitekt', f, 'svarfrist')).status).toBe(404)
    } finally {
      await testmiljo(true)
    }
    await p.kall('vanligB', 'select public.personal_trekk_vaktforesporsel($1, $2)', [p.S, f])
  })
})
