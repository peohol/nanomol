/**
 * Førstegangsoppsettet gjennom de ekte Edge-funksjonene (koden som rulles
 * ut, i en lokal Deno) og Supabase Auth i det lokale testmiljøet (docs/innlogging.md, «Førstegangsoppsettet»;
 * docs/qa-testmiljo.md). Ingen nettleser og ingen produksjon; bare
 * syntetiske kontoer.
 *
 *  A. overgang: en ny konto opprettet med e-post (`opprett-bruker`) logger
 *     inn med kode og fullfører oppsettet uten passord: passordet røres ikke,
 *     økten står og kan fornyes;
 *  B. overgang, uten jobbpostkassen: en administrator gir et midlertidig
 *     passord (`nytt-passord`), brukeren logger inn med adressen og det, og
 *     velger sitt eget i oppsettet; da avsluttes øktene, det midlertidige
 *     slutter å virke, og det nye virker med adressen kontoen har;
 *  C. overgang: et midlertidig passord, men innlogging med kode: det
 *     midlertidige fjernes, og økten med kode står og kan fornyes, mens en
 *     økt noen startet med det midlertidige passordet før oppsettet, ikke
 *     kan fornyes;
 *  D. passord: en konto med ekte adresse velger passord i oppsettet, og
 *     appen kan logge inn igjen med adressen serveren gir;
 *  E. kode: ingen midlertidige passord.
 *
 * Modusen settes tilbake til det den var. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/oppsettflyt.ts
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
import { innloggingsmetode } from '@delt/engangskode'
import { internAuthAdresse } from '@delt/brukernavn'
import { anonym, lesModus, settModus, vent, ventPaaKode } from './engangskodehjelp'
import { lokalSql, sikreAdministrator, startFunksjoner, startLokalDatabase, type Status } from './lokalmiljo'

const logg = (tekst: string) => console.log(`[oppsett] ${tekst}`)

function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

/** Adressen Edge-funksjonene svarer på (`startFunksjoner`). */
let funksjoner = ''

/** Kaller en Edge-funksjon med økten til `klient`, og gir status og svar. */
async function funksjon(s: Status, klient: SupabaseClient, navn: string, kropp: Record<string, unknown>) {
  const {
    data: { session },
  } = await klient.auth.getSession()
  const svar = await fetch(`${funksjoner}/${navn}`, {
    method: 'POST',
    headers: { apikey: s.PUBLISHABLE_KEY, Authorization: `Bearer ${session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(kropp),
  })
  return { status: svar.status, data: (await svar.json().catch(() => null)) as Record<string, unknown> | null }
}

async function medKode(s: Status, epost: string): Promise<SupabaseClient> {
  const klient = anonym(s)
  const start = Date.now()
  const { error } = await klient.auth.signInWithOtp({ email: epost, options: { shouldCreateUser: false } })
  if (error) throw error
  const { kode } = await ventPaaKode(s, epost, start)
  const { error: feil } = await klient.auth.verifyOtp({ email: epost, token: kode, type: 'email' })
  if (feil) throw feil
  return klient
}

async function medPassord(s: Status, adresse: string, passord: string): Promise<SupabaseClient | null> {
  const klient = anonym(s)
  const { error } = await klient.auth.signInWithPassword({ email: adresse, password: passord })
  return error ? null : klient
}

async function metode(klient: SupabaseClient): Promise<string | null> {
  const {
    data: { session },
  } = await klient.auth.getSession()
  return session ? innloggingsmetode(JSON.parse(Buffer.from(session.access_token.split('.')[1]!, 'base64url').toString())) : null
}

const passordhash = (s: Status, id: string) => lokalSql(s, `select coalesce(encrypted_password, '') from auth.users where id = '${id}'`)
const okter = (s: Status, id: string) => Number(lokalSql(s, `select count(*) from auth.sessions where user_id = '${id}'`))
const venterPaOppsett = (s: Status, id: string) => lokalSql(s, `update public.profiles set onboarding_completed = false where id = '${id}'`)

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const adminpassord = await sikreAdministrator(s)
  const { adresse, stopp } = await startFunksjoner(s)
  funksjoner = adresse
  const modusFor = lesModus(s)
  const merke = randomBytes(3).toString('hex')
  try {
    settModus(s, 'overgang')
    const administrator = await medPassord(s, internAuthAdresse('qa-admin'), adminpassord)
    krev(administrator, 'administratoren logger inn med passord i overgangen')

    // A. Ny konto med e-post, innlogging med kode, oppsett uten passord.
    const epostA = `qa.oppsett.${merke}@nanomol-test.no`
    const ny = await funksjon(s, administrator, 'opprett-bruker', { brukernavn: `qa-oppsett-${merke}`, epost: epostA })
    krev(ny.status === 200 && ny.data?.epost === epostA && !('midlertidigPassord' in (ny.data ?? {})), 'opprett-bruker lager kontoen med e-post og uten passord')
    const idA = lokalSql(s, `select id from auth.users where email = '${epostA}'`)
    krev(lokalSql(s, `select onboarding_completed from public.profiles where id = '${idA}'`) === 'f', 'kontoen venter på oppsettet')
    const brukerA = await medKode(s, epostA)
    krev((await metode(brukerA)) === 'otp', 'økten er startet med kode')
    const hashA = passordhash(s, idA)
    // Et passord i kroppen hjelper ikke: koden avgjør.
    const oppsettA = await funksjon(s, brukerA, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test', passord: 'Et-passord-som-ikke-skal-settes-1' })
    krev(oppsettA.status === 200 && !oppsettA.data?.epost, `oppsettet går uten passord (${oppsettA.status})`)
    krev(lokalSql(s, `select onboarding_completed and not must_change_password from public.profiles where id = '${idA}'`) === 't', 'kontoen er åpnet')
    // En ny konto får et tilfeldig passord ingen kjenner av Auth; det fjernes som et midlertidig.
    krev([hashA, ''].includes(passordhash(s, idA)), 'passordet er ikke byttet (bare et ukjent er fjernet)')
    krev(!(await medPassord(s, epostA, 'Et-passord-som-ikke-skal-settes-1')), 'passordet i kroppen er ikke satt')
    krev(okter(s, idA) >= 1, 'økten står')
    const fornyetA = await brukerA.auth.refreshSession()
    krev(!fornyetA.error && fornyetA.data.session, 'og kan fornyes etter oppsettet')

    // B. Uten jobbpostkassen: midlertidig passord, innlogging med adressen, eget passord.
    const nyttB = await funksjon(s, administrator, 'nytt-passord', { brukerId: idA })
    const midlertidigB = nyttB.data?.midlertidigPassord
    krev(nyttB.status === 200 && typeof midlertidigB === 'string', `nytt-passord gir et midlertidig passord i overgangen (${nyttB.status})`)
    krev(lokalSql(s, `select must_change_password from public.profiles where id = '${idA}'`) === 't', 'og kontoen må gjennom oppsettet igjen')
    const passordA = await medPassord(s, epostA, midlertidigB)
    krev(passordA, 'brukeren logger inn med adressen og det midlertidige passordet')
    krev((await metode(passordA)) === 'password', 'økten er startet med passord')
    const utenPassord = await funksjon(s, passordA, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test' })
    krev(utenPassord.status === 400, `oppsettet krever et eget passord etter et midlertidig (${utenPassord.status})`)
    const egetB = `Eget-${randomBytes(9).toString('base64url')}-9`
    const oppsettB = await funksjon(s, passordA, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test', passord: egetB })
    krev(oppsettB.status === 200 && oppsettB.data?.epost === epostA, `oppsettet setter passordet og sier hvilken adresse appen logger inn med (${oppsettB.status})`)
    krev(okter(s, idA) === 0, 'passordbyttet avslutter øktene')
    krev(!(await medPassord(s, epostA, midlertidigB)), 'det midlertidige passordet virker ikke lenger')
    krev(await medPassord(s, epostA, egetB), 'det egne passordet virker med adressen kontoen har')
    krev(!(await medPassord(s, internAuthAdresse(`qa-oppsett-${merke}`), egetB)), 'men ikke med adressen brukernavnet gir')
    krev(await medKode(s, epostA), 'og koden virker fortsatt')

    // C. Midlertidig passord, men innlogging med kode: det midlertidige fjernes,
    // økten med kode står, og en økt startet med det midlertidige avsluttes.
    const nyttC = await funksjon(s, administrator, 'nytt-passord', { brukerId: idA })
    const midlertidigC = nyttC.data?.midlertidigPassord as string
    // Noen andre fikk tak i det midlertidige passordet og logget inn først.
    const uvedkommende = await medPassord(s, epostA, midlertidigC)
    krev(uvedkommende && (await metode(uvedkommende)) === 'password', 'en annen klient logger inn med det midlertidige passordet før oppsettet')
    const brukerC = await medKode(s, epostA)
    krev((await metode(brukerC)) === 'otp', 'brukeren logger inn med kode')
    const oppsettC = await funksjon(s, brukerC, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test' })
    krev(oppsettC.status === 200, `oppsettet etter kode går uten passord (${oppsettC.status})`)
    krev(passordhash(s, idA) === '', 'det midlertidige passordet er fjernet')
    krev(!(await medPassord(s, epostA, midlertidigC)), 'og virker ikke')
    const fornyetUvedkommende = await uvedkommende.auth.refreshSession()
    krev(fornyetUvedkommende.error && !fornyetUvedkommende.data.session, 'økten startet med det midlertidige passordet kan ikke fornyes')
    krev(okter(s, idA) >= 1 && !(await brukerC.auth.refreshSession()).error, 'økten med kode står og kan fornyes')

    // D. Modus passord, konto med ekte adresse: eget passord, ny innlogging med adressen.
    settModus(s, 'passord')
    const nyttD = await funksjon(s, administrator, 'nytt-passord', { brukerId: idA })
    const passordD = await medPassord(s, epostA, nyttD.data?.midlertidigPassord as string)
    krev(passordD, 'i modus passord logger kontoen inn med adressen og det midlertidige passordet')
    const egetD = `Eget-${randomBytes(9).toString('base64url')}-8`
    const oppsettD = await funksjon(s, passordD, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test', passord: egetD })
    krev(oppsettD.status === 200 && oppsettD.data?.epost === epostA, 'oppsettet gir adressen kontoen har')
    krev(await medPassord(s, oppsettD.data!.epost as string, egetD), 'og appen logger inn igjen med den og det nye passordet')

    // E. Modus kode: ingen midlertidige passord.
    settModus(s, 'kode')
    const nyttE = await funksjon(s, administrator, 'nytt-passord', { brukerId: idA })
    krev(nyttE.status === 409, `nytt-passord avvises i modus kode (${nyttE.status})`)
    venterPaOppsett(s, idA)
    const brukerE = await medKode(s, epostA)
    const oppsettE = await funksjon(s, brukerE, 'fullfor-oppsett', { fornavn: 'Ada', etternavn: 'Test' })
    krev(oppsettE.status === 200 && okter(s, idA) >= 1, 'oppsettet med kode går, og økten står')

    await vent(0)
    logg('alt i orden')
  } finally {
    settModus(s, modusFor)
    stopp()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
