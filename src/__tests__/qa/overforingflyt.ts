/**
 * Overgangen til OUS-adresser (docs/innlogging.md, «Overgangen», trinn 3) mot
 * ekte Supabase Auth og Mailpit i det lokale testmiljøet
 * (docs/qa-testmiljo.md). Ingen produksjon og ingen ekte e-post; bare
 * syntetiske kontoer. Overføringen og tilbakeføringen er de samme
 * funksjonene produksjonsmigrasjonen kaller:
 *
 *  1. en syntetisk konto med intern adresse og passord, medlem av et
 *     fagmiljø som ikke er testmiljø, logger inn med passord før overgangen;
 *  2. overføringen gir den `brukernavn@ous-hf.no` på den samme kontoen og
 *     setter modusen til `overgang`;
 *  3. passordøkten fra før fornyes, på den samme kontoen og med den nye
 *     adressen;
 *  4. passordet virker med den nye adressen, og i nettleseren med
 *     brukernavnet alene, gjennom passordknappen på innloggingssiden (som
 *     QA-innloggingen i `testmiljo.ts`);
 *  5. en kode til den nye adressen logger inn på den samme kontoen;
 *  6. tilbakeføringen gir den interne adressen tilbake, avslutter kodeøkten
 *     og lar passordøkten stå.
 *
 * Alle kontoene overføringen tar med i det lokale miljøet, må ha et passord,
 * så tilbakeføringen gir dem den interne adressen igjen. Modusen settes
 * tilbake til det den var. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/overforingflyt.ts
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
import { innloggingsmetode } from '@delt/engangskode'
import { internAuthAdresse } from '@delt/brukernavn'
import { ousAdresse } from '@delt/epost'
import { anonym, lesModus, settModus, ventPaaKode } from './engangskodehjelp'
import { lokalSql, sikreTestkonto, startLokalDatabase, type Status } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

const logg = (tekst: string) => console.log(`[overføring] ${tekst}`)
function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

async function medPassord(s: Status, adresse: string, passord: string): Promise<SupabaseClient | null> {
  const klient = anonym(s)
  const { error } = await klient.auth.signInWithPassword({ email: adresse, password: passord })
  return error ? null : klient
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

async function okt(klient: SupabaseClient) {
  const {
    data: { session },
  } = await klient.auth.getSession()
  if (!session) return null
  const pastander = JSON.parse(Buffer.from(session.access_token.split('.')[1]!, 'base64url').toString())
  return { id: session.user.id, epost: session.user.email, metode: innloggingsmetode(pastander) }
}

const adresseTil = (s: Status, id: string) => lokalSql(s, `select lower(email) from auth.users where id = '${id}'`)
const kjor = (s: Status, sql: string) => lokalSql(s, `select set_config('ousfar.tilgangsgrunn', 'QA: overgangen til OUS-adresser', false); ${sql}`)

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const modusFor = lesModus(s)
  const miljo = await apneTestmiljo()
  let overfort = false
  try {
    settModus(s, 'passord')
    const merke = randomBytes(3).toString('hex')
    const brukernavn = `qa-overforing-${merke}`
    const passord = `Qa-${randomBytes(12).toString('base64url')}`
    const id = await sikreTestkonto(s, brukernavn, passord, ['QA', 'Overføring'])
    // Medlem av et fagmiljø som ikke er testmiljø, som et reelt medlem (om kontoen ikke alt er det).
    lokalSql(
      s,
      `insert into public.medlemskap (bruker_id, fagmiljo_id)
       select '${id}', f.id from public.fagmiljoer f
       where not f.testmiljo and not exists (
         select 1 from public.medlemskap m join public.fagmiljoer g on g.id = m.fagmiljo_id where m.bruker_id = '${id}' and not g.testmiljo
       )
       order by f.nokkel limit 1`,
    )

    // Overføringen tar alle kontoene i planen. Hver av dem må kunne føres tilbake.
    const plan = lokalSql(
      s,
      `select coalesce(string_agg(p.brukernavn || ': ' || coalesce(p.avvik, 'uten passord'), '; '), '')
       from intern.epostoverforing_plan() p join auth.users u on u.id = p.bruker_id
       where p.avvik is not null or coalesce(u.encrypted_password, '') = ''`,
    )
    if (plan !== '') throw new Error(`Det lokale miljøet har kontoer overføringen ikke kan føre tilbake: ${plan}`)
    krev(lokalSql(s, `select count(*) from intern.epostoverforing_plan() where bruker_id = '${id}'`) === '1', 'kontoen er med i planen')

    // 1. Passordøkten før overgangen.
    const intern = internAuthAdresse(brukernavn)
    const ny = ousAdresse(brukernavn)
    const forOvergangen = await medPassord(s, intern, passord)
    krev(forOvergangen && (await okt(forOvergangen))?.metode === 'password', 'kontoen logger inn med passord før overgangen')

    // 2. Overføringen.
    kjor(s, `select intern.overfor_til_ous_adresser('QA: overgangen')`)
    overfort = true
    krev(adresseTil(s, id) === ny && lesModus(s) === 'overgang', 'overføringen gir OUS-adressen på den samme kontoen og modusen overgang')

    // 3. Fornyelsen av passordøkten fra før.
    const fornyet = await forOvergangen.auth.refreshSession()
    krev(!fornyet.error && fornyet.data.session?.user.id === id && fornyet.data.session.user.email === ny, 'passordøkten fra før fornyes, på den samme kontoen og med den nye adressen')

    // 4. Passordet etter overgangen.
    const etterOvergangen = await medPassord(s, ny, passord)
    krev(etterOvergangen && (await okt(etterOvergangen))?.id === id, 'passordet virker med den nye adressen')
    krev(!(await medPassord(s, intern, passord)), 'men ikke med den interne, som er borte')
    const side = await miljo.brukerside(brukernavn, passord)
    krev((await side.locator('input[name=username]').count()) === 0, 'i nettleseren virker brukernavnet og passordet, gjennom passordknappen i overgangen')
    await side.context().close()

    // 5. Koden til den nye adressen.
    const medKoden = await medKode(s, ny)
    const kodeokt = await okt(medKoden)
    krev(kodeokt?.id === id && kodeokt.metode === 'otp', 'en kode til den nye adressen logger inn på den samme kontoen')

    // 6. Tilbakeføringen.
    const svar = JSON.parse(kjor(s, `select intern.tilbakefor_ous_adresser('QA: tilbakeføringen')::text`).split('\n').pop()!) as Record<string, unknown>
    overfort = false
    krev(adresseTil(s, id) === intern && svar.uten_passord === 0, `tilbakeføringen gir den interne adressen tilbake (${JSON.stringify(svar)})`)
    const kodenEtter = await medKoden.auth.refreshSession()
    krev(kodenEtter.error && !kodenEtter.data.session, 'kodeøkten kan ikke fornyes etter tilbakeføringen')
    krev(!(await forOvergangen.auth.refreshSession()).error, 'passordøkten står')
    krev(await medPassord(s, intern, passord), 'passordet virker med den interne adressen igjen')
    krev(lesModus(s) === (svar.bare_kode === 0 ? 'passord' : 'overgang'), `modusen er ${svar.modus}`)
    logg('alt i orden')
  } finally {
    if (overfort) kjor(s, `select intern.tilbakefor_ous_adresser('QA: opprydding')`)
    settModus(s, modusFor)
    await miljo.avslutt()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
process.exit(0)
