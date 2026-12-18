/**
 * Kalenderabonnementet i databasen (#993, docs/personal-kalenderabonnement.md):
 * å lage, endre, erstatte og avslutte abonnementet, hentingen med SHA-256 av
 * nøkkelen (bare tjenesterollen), tilgangen ved hver henting, at bare egne
 * opplysninger kommer med, og innholdet slik serveren gjør det om til
 * hendelser.
 *
 * I det syntetiske fagmiljøet R er medlemmene medarbeiderne: adminR er lokal
 * administrator, planR vaktplanansvarlig, kollegaR og annenR vanlige
 * medarbeidere. Fagmiljø Q har den samme kollegaR som medlem, for lekkasje på
 * tvers. Bare syntetiske kontoer og medarbeidere.
 */
import { createHash } from 'node:crypto'
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { ukefordeler } from './arbeidsdager'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { opprettMedlem } from '../hjelp/persongalleri'
import { abonnementshendelser, lesAbonnementsgrunnlag } from '../../personal/abonnement/innhold'
import { behandleKalender } from '../../personal/abonnement/endepunkt'
import { lagIcs } from '../../personal/abonnement/ics'
import { byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, rpcSom, settPublisertTil, ALT_PUBLISERT, somTjenesten, syntetiskFagmiljo, TJENESTEROLLEN, type Personaldatabase } from './database'

let p: Personaldatabase
let R: string
let Q: string
let iDag: string
let konto: Record<'adminR' | 'planR' | 'kollegaR' | 'annenR', string>
const m: Record<string, string> = {}

const STANDARD = { vakter: true, statuser: true, aktiviteter: true, statusvalg: {} }
const HENT = 'select public.personal_kalenderabonnement($1)'
const LAGRE = 'select public.personal_lagre_kalenderabonnement($1, $2, $3, $4)'
const AVSLUTT = 'select public.personal_avslutt_kalenderabonnement($1)'

type Abonnement = { valg: typeof STANDARD; sistHentet: string | null; lenkeLaget: string; endret: string }
const les = (person: string, fagmiljo = R) => p.kall<{ medarbeider: boolean; abonnement: Abonnement | null }>(person, HENT, [fagmiljo])
/** Lagrer slik vinduet gjør: med `endret` fra abonnementet slik det nettopp ble lest. */
const lagre = async (person: string, valg: unknown = STANDARD, nyLenke = false, fagmiljo = R) =>
  p.kall<{ abonnement: Abonnement; nokkel?: string }>(person, LAGRE, [fagmiljo, JSON.stringify(valg), nyLenke, (await les(person, fagmiljo)).abonnement?.endret ?? null])
const hash = (nokkel: string) => createHash('sha256').update(nokkel).digest('hex')
/** Hentingen slik serverendepunktet gjør den, med tjenesterollen. */
const hent = (nokkel: string) => somTjenesten<Record<string, unknown> | null>(p, 'select public.personal_kalenderabonnement_hent($1)', [hash(nokkel)])
const hendelser = async (nokkel: string) => {
  const g = lesAbonnementsgrunnlag(await hent(nokkel))
  return g ? abonnementshendelser(g, 'https://nanomol.test') : null
}
const titler = async (nokkel: string) => (await hendelser(nokkel))?.map((h) => `${h.fra}${h.til !== h.fra ? `–${h.til}` : ''} ${h.tittel}`).sort() ?? null

/** Den første mandagen minst `n` dager frem der de to ukene fra den er uten helligdager (prøvene bruker begge). */
const mandag = ukefordeler(() => iDag, 2).mandag

async function sett(person: string, medarbeider: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}) {
  const revisjon = (await kalender(p, konto.adminR, dato, dato, R)).oppforinger.find((o) => o.medarbeider === medarbeider)?.revisjon ?? null
  await p.kall(person, 'select public.personal_endre_kalender($1, $2)', [R, JSON.stringify([{ medarbeider, dato, revisjon, status, ...ekstra }])])
}

const slaPa = async (funksjon: string, fagmiljo: string) => {
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, fagmiljo]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, fagmiljo])
}
const bryter = (funksjon: string, fagmiljo: string, tilstand: 'av' | 'på') =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'Prøve i testen')`, [funksjon, fagmiljo, tilstand])

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const r = await syntetiskFagmiljo(p, {
    nokkel: 'abonnement-r',
    navn: 'Fagmiljø R',
    administrator: 'adminR',
    medlemmer: { adminR: 'Ada', planR: 'Pia', kollegaR: 'Kari', annenR: 'Ola' },
    planleggere: ['planR'],
  })
  R = r.id
  konto = r.konto
  await settPublisertTil(p, ALT_PUBLISERT, R)
  await slaPa('personal-aktiviteter', R)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [R])).rows[0]!.d
  for (const [navn, k] of Object.entries(konto)) {
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [R, k])).rows[0]!.id
  }
  const q = await syntetiskFagmiljo(p, { nokkel: 'abonnement-q', navn: 'Fagmiljø Q', administrator: 'adminQ', medlemmer: { adminQ: 'Quinn' } })
  Q = q.id
  await opprettMedlem(p.db, konto.kollegaR, Q)
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('funksjonen og porten', () => {
  it('er av og nektet i et fagmiljø uten godkjenning, også for den lokale administratoren', async () => {
    expect(await p.feilkode(konto.kollegaR, HENT, [R])).not.toBeNull()
    expect(await p.feilkode(konto.kollegaR, LAGRE, [R, JSON.stringify(STANDARD), false, null])).not.toBeNull()
    expect(await p.feilkode('systemarkitekt', `select public.sett_funksjonsbryter('personal-kalenderabonnement', $1, 'på', 'Uten godkjenning')`, [R])).not.toBeNull()
  })

  it('kan ikke hentes av en innlogget bruker, bare av tjenesterollen', async () => {
    await slaPa('personal-kalenderabonnement', R)
    const { nokkel } = await lagre(konto.annenR)
    expect(await p.feilkode(konto.annenR, 'select public.personal_kalenderabonnement_hent($1)', [hash(nokkel!)])).toBe('42501')
    expect(await hent(nokkel!)).not.toBeNull()
    await p.kall(konto.annenR, AVSLUTT, [R])
  })

  it('nekter den som ikke er medlem, og en kollega uten medarbeider får ikke lage noe', async () => {
    expect(await p.feilkode('vanligB', HENT, [R])).not.toBeNull()
    expect(await p.feilkode('vanligB', LAGRE, [R, JSON.stringify(STANDARD), false, null])).not.toBeNull()
  })
})

describe('å lage, endre, erstatte og avslutte', () => {
  it('lager abonnementet med en nøkkel som vises én gang og lagres bare som SHA-256', async () => {
    expect(await les(konto.kollegaR)).toEqual({ medarbeider: true, abonnement: null })
    const svar = await lagre(konto.kollegaR)
    expect(svar.nokkel).toMatch(/^[0-9a-f]{64}$/)
    expect(svar.abonnement.valg).toEqual(STANDARD)
    const lest = await les(konto.kollegaR)
    expect(lest.abonnement?.valg).toEqual(STANDARD)
    expect(JSON.stringify(lest)).not.toContain(svar.nokkel!)
    const { rows } = await p.db.query<{ h: string }>(`select encode(nokkel_hash, 'hex') as h from personal.kalenderabonnementer where bruker_id = $1`, [konto.kollegaR])
    expect(rows).toEqual([{ h: hash(svar.nokkel!) }])
    await p.kall(konto.kollegaR, AVSLUTT, [R])
  })

  it('avviser ugyldige valg med en melding brukeren kan lese', async () => {
    const feil = (valg: unknown) => p.feil(konto.kollegaR, LAGRE, [R, JSON.stringify(valg), false, null])
    expect((await feil({ ...STANDARD, vakter: false, statuser: false, aktiviteter: false }))?.message).toBe('Velg minst én ting å abonnere på.')
    expect((await feil({ ...STANDARD, ekstra: true }))?.message).toBe('Ukjente valg for abonnementet.')
    expect((await feil({ ...STANDARD, statusvalg: { 'Ikke gyldig': true } }))?.code).toBe('22023')
    expect((await feil({ vakter: true }))?.code).toBe('22023')
  })

  it('endrer valgene uten ny lenke, erstatter lenken så den gamle slutter å virke, og avslutter', async () => {
    const forste = (await lagre(konto.kollegaR)).nokkel!
    const endret = await lagre(konto.kollegaR, { ...STANDARD, aktiviteter: false })
    expect(endret.nokkel).toBeUndefined()
    expect(((await hent(forste)) as { valg: unknown }).valg).toEqual({ ...STANDARD, aktiviteter: false })
    expect((await les(konto.kollegaR)).abonnement?.sistHentet).not.toBeNull()

    const ny = (await lagre(konto.kollegaR, STANDARD, true)).nokkel!
    expect(ny).not.toBe(forste)
    expect(await hent(forste)).toBeNull()
    expect(await hent(ny)).not.toBeNull()

    expect(await p.kall(konto.kollegaR, AVSLUTT, [R])).toEqual({ avsluttet: true })
    expect(await hent(ny)).toBeNull()
    expect(await les(konto.kollegaR)).toEqual({ medarbeider: true, abonnement: null })
  })

  it('avviser lagring fra en eldre kopi av abonnementet (et annet vindu), så nyere valg ikke overskrives', async () => {
    const lagreSom = (valg: unknown, forventet: string | null, nyLenke = false) =>
      p.feil(konto.kollegaR, LAGRE, [R, JSON.stringify(valg), nyLenke, forventet])
    // Ett vindu ser ikke noe abonnement, et annet lager det: det første kan ikke lage et til.
    await lagre(konto.kollegaR)
    expect((await lagreSom(STANDARD, null))?.code).toBe('PT409')
    // Begge vinduene leser det; det ene slår av statusene, det andre (med den gamle kopien) kan ikke slå dem på igjen.
    const gammel = (await les(konto.kollegaR)).abonnement!.endret
    await lagre(konto.kollegaR, { ...STANDARD, statuser: false })
    expect((await lagreSom({ ...STANDARD, aktiviteter: false }, gammel))?.code).toBe('PT409')
    expect((await lagreSom(STANDARD, gammel, true))?.code).toBe('PT409')
    expect((await les(konto.kollegaR)).abonnement?.valg).toEqual({ ...STANDARD, statuser: false })
    // Avsluttet i et annet vindu: en eldre kopi lager det ikke på nytt.
    const sist = (await les(konto.kollegaR)).abonnement!.endret
    await p.kall(konto.kollegaR, AVSLUTT, [R])
    expect((await lagreSom(STANDARD, sist))?.code).toBe('PT409')
    expect((await les(konto.kollegaR)).abonnement).toBeNull()
  })

  it('gir ingenting for ukjente eller misdannede nøkler', async () => {
    expect(await hent('0'.repeat(64))).toBeNull()
    for (const h of ['', 'abc', 'Z'.repeat(64), `${'a'.repeat(64)}'`]) {
      expect(await somTjenesten(p, 'select public.personal_kalenderabonnement_hent($1)', [h])).toBeNull()
    }
  })
})

describe('tilgangen ved hver henting', () => {
  it('slutter å virke når funksjonen eller kalenderen slås av, og virker igjen når den slås på', async () => {
    const nokkel = (await lagre(konto.kollegaR)).nokkel!
    await bryter('personal-kalenderabonnement', R, 'av')
    expect(await hent(nokkel)).toBeNull()
    await bryter('personal-kalenderabonnement', R, 'på')
    expect(await hent(nokkel)).not.toBeNull()
    await bryter('personal', R, 'av')
    expect(await hent(nokkel)).toBeNull()
    await bryter('personal', R, 'på')
    expect(await hent(nokkel)).not.toBeNull()
    await p.kall(konto.kollegaR, AVSLUTT, [R])
  })

  it('slettes når medlemskapet avsluttes, og blir ikke gyldig igjen med et nytt medlemskap', async () => {
    const nokkel = (await lagre(konto.annenR)).nokkel!
    await p.somServer((tx) => tx.query(`update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = $1 and fagmiljo_id = $2`, [konto.annenR, R]))
    expect(await hent(nokkel)).toBeNull()
    expect((await p.db.query('select 1 from personal.kalenderabonnementer where bruker_id = $1', [konto.annenR])).rows).toEqual([])
    await p.somServer((tx) => tx.query(`update public.medlemskap set status = 'aktiv', til = null where bruker_id = $1 and fagmiljo_id = $2`, [konto.annenR, R]))
    expect(await hent(nokkel)).toBeNull()
  })

  it('bremser for mange hentinger av det samme abonnementet', async () => {
    const nokkel = (await lagre(konto.kollegaR)).nokkel!
    await p.somServer((tx) => tx.query(`update personal.kalenderabonnementer set hentinger_fra = now(), hentinger = personal.kalenderhentinger_per_vindu() where bruker_id = $1`, [konto.kollegaR]))
    expect(await hent(nokkel)).toEqual({ for_mange: true })
    await p.somServer((tx) => tx.query(`update personal.kalenderabonnementer set hentinger_fra = now() - interval '11 minutes' where bruker_id = $1`, [konto.kollegaR]))
    expect(await hent(nokkel)).not.toBeNull()
    await p.kall(konto.kollegaR, AVSLUTT, [R])
  })
})

describe('innholdet', () => {
  let nokkel: string
  let uke: string

  beforeAll(async () => {
    uke = mandag(14)
    // kollegaR: ferie hele uka (en periode), hjemmekontor med klokkeslett, et ønske og en vakt.
    for (let i = 0; i < 5; i++) await sett(konto.kollegaR, m.kollegaR!, addDays(uke, i), S_ID.vacation)
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 7), S_ID.homeOffice, { tid: { start: 8 * 60, end: 12 * 60 } })
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 8), S_ID.wishOff)
    await kvalifiser('kollegaR', S_ID.duty1)
    await kvalifiser('planR', S_ID.duty2)
    await sett(konto.adminR, m.kollegaR!, addDays(uke, 9), S_ID.duty1)
    // Kollegaene har egne statuser som aldri skal med.
    await sett(konto.annenR, m.annenR!, addDays(uke, 7), S_ID.research)
    await sett(konto.adminR, m.planR!, addDays(uke, 9), S_ID.duty2)
    await sett(konto.adminR, m.adminR!, addDays(uke, 10), S_ID.away)
    nokkel = (await lagre(konto.kollegaR)).nokkel!
  })

  /** Gir medarbeideren kvalifikasjonen for vakten. */
  async function kvalifiser(navn: string, status: string) {
    const g = await grunnlag(p, konto.adminR, R)
    const x = g.medarbeidere.find((y) => y.id === m[navn]) as unknown as { revisjon: number }
    await p.kall(konto.adminR, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [R, m[navn], JSON.stringify([status]), x.revisjon])
  }

  it('har bare egne vakter og statuser, ferien som én hendelse, uten ønsket som standard', async () => {
    expect(await titler(nokkel)).toEqual([`${uke}–${addDays(uke, 4)} Ferie`, `${addDays(uke, 7)} Hjemmekontor`, `${addDays(uke, 9)} Vakt 1`])
    const h = (await hendelser(nokkel))!
    expect(h.find((x) => x.tittel === 'Hjemmekontor')?.tid).toEqual({ start: 480, slutt: 720 })
    expect(h.find((x) => x.tittel === 'Vakt 1')?.kategori).toBe('Vakt')
    expect(new Set(h.map((x) => x.uid)).size).toBe(h.length)
  })

  it('tar med ønsket når det er valgt, og sier at det er et ønske', async () => {
    await lagre(konto.kollegaR, { ...STANDARD, statusvalg: { [S_ID.wishOff]: true } })
    expect(await titler(nokkel)).toContain(`${addDays(uke, 8)} Ønske om fri`)
    await lagre(konto.kollegaR, { ...STANDARD, vakter: false, statusvalg: { [S_ID.vacation]: false } })
    expect(await titler(nokkel)).toEqual([`${addDays(uke, 7)} Hjemmekontor`])
    await lagre(konto.kollegaR, { ...STANDARD, statuser: false })
    expect(await titler(nokkel)).toEqual([`${addDays(uke, 9)} Vakt 1`])
    await lagre(konto.kollegaR)
  })

  it('deler perioden der statusen ikke gjelder, og beholder UID-en for starten', async () => {
    const forUid = (await hendelser(nokkel))!.find((x) => x.tittel === 'Ferie')!.uid
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 2), S_ID.homeOffice)
    const h = (await hendelser(nokkel))!.filter((x) => x.tittel === 'Ferie')
    expect(h.map((x) => [x.fra, x.til])).toEqual([
      [uke, addDays(uke, 1)],
      [addDays(uke, 3), addDays(uke, 4)],
    ])
    expect(h[0]!.uid).toBe(forUid)
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 2), S_ID.vacation)
  })

  it('fjerner det som slettes, og en endret periode får et nyere endringstidspunkt', async () => {
    const for_ = (await hendelser(nokkel))!.find((x) => x.tittel === 'Ferie')!
    await new Promise((r) => setTimeout(r, 20))
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 4), null)
    const etter = (await hendelser(nokkel))!.find((x) => x.tittel === 'Ferie')!
    expect([etter.uid, etter.til]).toEqual([for_.uid, addDays(uke, 3)])
    expect(Date.parse(etter.endret!)).toBeGreaterThan(Date.parse(for_.endret!))
    await sett(konto.adminR, m.kollegaR!, addDays(uke, 9), null)
    expect((await titler(nokkel))!.some((t) => t.includes('Vakt 1'))).toBe(false)
  })

  it('tar bare med aktiviteter som gjelder medarbeideren etter målgruppen, uten beskrivelse', async () => {
    const opprett = (tittel: string, malgruppe: unknown, start = addDays(uke, 1)) =>
      p.kall(konto.adminR, 'select public.personal_opprett_aktivitet($1, $2)', [
        R,
        JSON.stringify({ kategori: 'mote', tittel, beskrivelse: 'Hemmelig beskrivelse', start, dager: 1, fra: 9 * 60, til: 10 * 60, regel: null, malgruppe }),
      ])
    await opprett('Fagmøte for alle', { type: 'alle' })
    await opprett('Bare for meg', { type: 'personer', personer: [m.kollegaR] })
    await opprett('Bare for andre', { type: 'personer', personer: [m.annenR] })
    await opprett('Synlig, men ikke for meg', { type: 'personer', personer: [m.annenR], synlig: true })
    const data = JSON.stringify(await hent(nokkel))
    expect(data).not.toContain('Hemmelig beskrivelse')
    const t = (await titler(nokkel))!.filter((x) => x.startsWith(addDays(uke, 1)) && !x.endsWith('Ferie'))
    expect(t.sort()).toEqual([`${addDays(uke, 1)} Bare for meg`, `${addDays(uke, 1)} Fagmøte for alle`])
    const a = (await hendelser(nokkel))!.find((x) => x.tittel === 'Bare for meg')!
    expect([a.tid, a.kategori]).toEqual([{ start: 540, slutt: 600 }, 'Aktivitet'])
    // Administratoren får heller ikke aktiviteter hen bare administrerer.
    const admin = (await lagre(konto.adminR)).nokkel!
    expect((await titler(admin))!.filter((x) => x.includes('Bare for'))).toEqual([])
    await p.kall(konto.adminR, AVSLUTT, [R])
  })

  it('gir aldri merknader, fritak eller kollegers opplysninger', async () => {
    await sett(konto.kollegaR, m.kollegaR!, addDays(uke, 15), S_ID.away, { merknad: 'Privat merknad' })
    const data = (await hent(nokkel))!
    const tekst = JSON.stringify(data)
    expect(tekst).not.toContain('Privat merknad')
    for (const annen of [m.annenR, m.planR, m.adminR]) expect(tekst).not.toContain(annen)
    expect(Object.keys((data.oppforinger as Record<string, unknown>[])[0]!).sort()).toEqual(expect.arrayContaining(['dato', 'status']))
    for (const o of data.oppforinger as Record<string, unknown>[]) for (const k of Object.keys(o)) expect(['dato', 'status', 'tid', 'endret']).toContain(k)
    expect(await titler(nokkel)).toContain(`${addDays(uke, 15)} Borte`)
  })

  it('en planlegger får bare sin egen kalender, og nøkkelen gir bare fagmiljøet den ble laget i', async () => {
    const plan = (await lagre(konto.planR)).nokkel!
    expect(await titler(plan)).toEqual([`${addDays(uke, 1)} Fagmøte for alle`, `${addDays(uke, 9)} Vakt 2`])
    expect((await hent(nokkel))!.fagmiljo).toBe(R)
    await slaPa('personal-kalenderabonnement', Q)
    expect(await les(konto.kollegaR, Q)).toEqual({ medarbeider: true, abonnement: null })
    const iQ = (await lagre(konto.kollegaR, STANDARD, false, Q)).nokkel!
    expect(await titler(iQ)).toEqual([])
    expect((await hent(iQ))!.fagmiljo).toBe(Q)
  })

  it('blir en gyldig kalenderfil gjennom serverendepunktet', async () => {
    const svar = await behandleKalender(new Request(`https://nanomol.test/api/kalender/${nokkel}.ics`), {}, () => new Date(), (h) => rpcSom(p, TJENESTEROLLEN)('personal_kalenderabonnement_hent', { nokkel_hash: h }))
    expect(svar.status).toBe(200)
    const ics = await svar.text()
    expect(ics).toContain('X-WR-CALNAME:Nanomol – Fagmiljø R')
    expect(ics).toContain('SUMMARY:Ferie')
    expect(ics).not.toContain('VALARM')
    expect(ics).toBe(lagIcs({ navn: 'Nanomol – Fagmiljø R', tidssone: 'Europe/Oslo', hendelser: (await hendelser(nokkel))! }))
    const ukjent = await behandleKalender(new Request(`https://nanomol.test/api/kalender/${'0'.repeat(64)}.ics`), {}, () => new Date(), (h) => rpcSom(p, TJENESTEROLLEN)('personal_kalenderabonnement_hent', { nokkel_hash: h }))
    expect(ukjent.status).toBe(404)
  })
})

describe('flere statuser samme dag (#1028)', () => {
  it('gir hver registrering sin egen hendelse, også to møter samme dag', async () => {
    await nyOppsettversjon(p, (r) => withCombinations(r as never) as unknown as Record<string, unknown>, R)
    const d = addDays(mandag(126), 1)
    const ny = (status: string, merknad?: string) => ({ medarbeider: m.kollegaR, dato: d, oppforing: null, revisjon: null, status, ...(merknad ? { merknad } : {}) })
    await p.kall(konto.adminR, 'select public.personal_endre_kalender($1, $2)', [R, JSON.stringify([ny(S_ID.homeOffice), ny(S_ID.meeting, 'Rom 1'), ny(S_ID.meeting, 'Rom 2')])])
    const nokkel = (await lagre(konto.kollegaR, STANDARD, true)).nokkel!
    const dagens = (await hendelser(nokkel))!.filter((h) => h.fra === d)
    expect(dagens.map((h) => h.tittel).sort()).toEqual(['Hjemmekontor', 'Møte', 'Møte'])
    expect(new Set(dagens.map((h) => h.uid)).size).toBe(3)
    // UID-ene er de samme ved neste henting.
    expect((await hendelser(nokkel))!.filter((h) => h.fra === d).map((h) => h.uid)).toEqual(dagens.map((h) => h.uid))
    await p.kall(konto.kollegaR, AVSLUTT, [R])
  })
  it('viser en aktivitet som gir en status, bare som aktiviteten når aktivitetene er med (kontroll av #1032)', async () => {
    const d = addDays(mandag(126), 3)
    await p.kall(konto.adminR, 'select public.personal_opprett_aktivitet($1, $2)', [
      R,
      JSON.stringify({ kategori: 'mote', tittel: 'Avdelingsmøte', beskrivelse: null, start: d, dager: 1, fra: 9 * 60, til: 10 * 60, regel: null, malgruppe: { type: 'personer', personer: [m.kollegaR], status: S_ID.meeting } }),
    ])
    await p.kall(konto.adminR, 'select public.personal_endre_kalender($1, $2)', [
      R,
      JSON.stringify([{ medarbeider: m.kollegaR, dato: d, oppforing: null, revisjon: null, status: S_ID.meeting, merknad: 'Eget' }]),
    ])
    const dagen = async (valg: unknown) => {
      const nokkel = (await lagre(konto.kollegaR, valg, true)).nokkel!
      return (await hendelser(nokkel))!.filter((h) => h.fra === d).map((h) => h.tittel).sort()
    }
    // Det egne møtet og aktiviteten, ikke også møtet aktiviteten gir.
    expect(await dagen(STANDARD)).toEqual(['Avdelingsmøte', 'Møte'])
    // Uten aktivitetene står statusen den gir, som en status.
    expect(await dagen({ ...STANDARD, aktiviteter: false })).toEqual(['Møte', 'Møte'])
    await p.kall(konto.kollegaR, AVSLUTT, [R])
  })
})
