/**
 * Innloggingen med engangskode mot Supabase Auth i det lokale testmiljøet
 * (docs/innlogging.md, docs/qa-testmiljo.md): den ekte Auth-tjenesten med
 * kroken, vakten, malen, levetiden og begrensningene fra `supabase/config.toml`,
 * og e-posten fanget av Mailpit. Ingen nettleser og ingen produksjon.
 *
 * Syntetiske kontoer opprettes med en ekte adresse slik `opprett-bruker` gjør
 * det, og kontrollene går gjennom:
 *
 *  1. koden kommer i e-posten (malen, avsenderen, ingen lenke), og gir en økt
 *     for den samme bruker-ID-en; postkassen føres inn som bekreftet;
 *  2. en brukt, feil eller utløpt kode, og en ny kode før ventetiden, avvises;
 *  3. en ukjent adresse får ingen kode og ingen konto;
 *  4. en sperret konto får ingen økt;
 *  5. i modus `kode`: passord avvises for mennesker, også en gammel økt som
 *     fornyes, men ikke for en teknisk konto; ingen kan sette passord eller ny
 *     adresse mot Auth-API-et; en kodeøkt fornyes som før;
 *  6. «glemt passord» gir bare en kode, ingen vei til et passord;
 *  7. ny adresse fra en administrator (`public.endre_epost`): en kode som er
 *     sendt til den gamle adressen og ikke brukt, virker ikke lenger, verken
 *     med den gamle eller den nye adressen eller som tokenhash; øktene kan
 *     ikke fornyes, men tilgangstokenet som alt er utstedt, gjelder til det
 *     utløper (docs/innlogging.md, «Endring av e-postadressen»); en ny kode
 *     til den nye adressen gir en økt for den samme kontoen og bekrefter den
 *     nye postkassen.
 *
 * Modusen settes tilbake til det den var. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/engangskodeflyt.ts
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHash, randomBytes } from 'node:crypto'
import { EMNE, KODELENGDE } from '@delt/engangskode'
import { lokalSql, sikreAdministrator, startLokalDatabase, type Status } from './lokalmiljo'

const logg = (tekst: string) => console.log(`[engangskode] ${tekst}`)
const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

const anonym = (s: Status) => createClient(s.API_URL, s.PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
const admin = (s: Status) => createClient(s.API_URL, s.SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

/** Mailpit, som tar imot e-posten fra Auth lokalt. */
function postkasse(s: Status) {
  const base = ((s as unknown as Record<string, string>).MAILPIT_URL ?? (s as unknown as Record<string, string>).INBUCKET_URL ?? 'http://127.0.0.1:54324').replace(/\/$/, '')
  type Melding = { ID: string; Subject: string; From: { Name: string; Address: string } }
  return {
    async siste(adresse: string, etter: number): Promise<{ emne: string; fra: Melding['From']; html: string; kode: string } | null> {
      const svar = await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:${adresse}`)}`)
      const { messages = [] } = (await svar.json()) as { messages?: (Melding & { Created: string })[] }
      const ny = messages.find((m) => Date.parse(m.Created) >= etter - 1000)
      if (!ny) return null
      const hel = (await (await fetch(`${base}/api/v1/message/${ny.ID}`)).json()) as { HTML: string }
      const kode = new RegExp(`>(\\d{${KODELENGDE}})<`).exec(hel.HTML)?.[1] ?? ''
      return { emne: ny.Subject, fra: ny.From, html: hel.HTML, kode }
    },
  }
}

async function ventPaaKode(s: Status, adresse: string, etter: number) {
  for (let i = 0; i < 50; i++) {
    const e = await postkasse(s).siste(adresse, etter)
    if (e?.kode) return e
    await vent(200)
  }
  throw new Error(`Ingen kode kom til ${adresse}`)
}

/** En syntetisk konto med ekte adresse, opprettet slik `opprett-bruker` gjør det. */
async function nyKonto(s: Status, aktor: string, brukernavn: string, epost: string, fagmiljo: string | null = null): Promise<string> {
  const a = admin(s)
  const { error: klarering } = await a.rpc('kontooperasjon_klarer_konto', { aktor, brukernavn, fagmiljo, epost })
  if (klarering) throw klarering
  const { data, error } = await a.auth.admin.createUser({ email: epost, email_confirm: true })
  if (error) throw error
  await a.from('profiles').update({ first_name: 'QA', last_name: brukernavn, must_change_password: false, onboarding_completed: true }).eq('id', data.user.id)
  return data.user.id
}

function settModus(s: Status, modus: string): void {
  lokalSql(s, `select set_config('ousfar.tilgangsgrunn', 'QA: engangskodeflyt', false); update intern.innloggingsmodus set modus = '${modus}';`)
}

async function loggInnMedKode(s: Status, epost: string): Promise<{ klient: SupabaseClient; id: string }> {
  const klient = anonym(s)
  const start = Date.now()
  const { error } = await klient.auth.signInWithOtp({ email: epost, options: { shouldCreateUser: false } })
  if (error) throw error
  const { kode } = await ventPaaKode(s, epost, start)
  const { data, error: feil } = await klient.auth.verifyOtp({ email: epost, token: kode, type: 'email' })
  if (feil) throw feil
  return { klient, id: data.user!.id }
}

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  await sikreAdministrator(s)
  const aktor = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
  const modusFor = lokalSql(s, 'select intern.innloggingsmodus()')
  const merke = randomBytes(3).toString('hex')
  const epost = `qa.kode.${merke}@nanomol-test.no`
  const id = await nyKonto(s, aktor, `qa-kode-${merke}`, epost)
  try {
    settModus(s, 'overgang')

    // 1. Koden kommer, og gir en økt for den samme kontoen.
    const klient = anonym(s)
    const start = Date.now()
    const sendt = await klient.auth.signInWithOtp({ email: epost, options: { shouldCreateUser: false } })
    krev(!sendt.error, 'koden sendes til en registrert adresse')
    const e = await ventPaaKode(s, epost, start)
    // Avsenderen settes av SMTP-oppsettet i produksjonen (src/drift/authInnstillinger.ts);
    // lokalt sender Auth til Mailpit med sin egen standardavsender.
    krev(e.emne === EMNE, `e-posten har emnet «${EMNE}»`)
    krev(!/href|https?:/i.test(e.html), 'e-posten har ingen lenke')
    krev(e.kode.length === KODELENGDE, `koden har ${KODELENGDE} sifre`)

    const ny = await klient.auth.signInWithOtp({ email: epost, options: { shouldCreateUser: false } })
    krev(ny.error?.status === 429, `en ny kode før ventetiden avvises (${ny.error?.message})`)

    const feil = await klient.auth.verifyOtp({ email: epost, token: e.kode === '00000000' ? '11111111' : '00000000', type: 'email' })
    krev(feil.error, `en feil kode avvises (${feil.error?.message})`)

    const ok = await klient.auth.verifyOtp({ email: epost, token: e.kode, type: 'email' })
    krev(!ok.error && ok.data.user?.id === id, 'koden gir en økt for den samme bruker-ID-en')
    const amr = JSON.parse(Buffer.from(ok.data.session!.access_token.split('.')[1]!, 'base64url').toString()) as { amr: { method: string }[] }
    krev(amr.amr.some((a) => a.method === 'otp'), 'økten er merket som engangskode (amr otp)')
    krev(lokalSql(s, `select intern.epost_bekreftet('${id}')`) === 't', 'postkassen er ført inn som bekreftet')

    const igjen = await anonym(s).auth.verifyOtp({ email: epost, token: e.kode, type: 'email' })
    krev(igjen.error, `en brukt kode avvises (${igjen.error?.message})`)

    // 2. En utløpt kode: sendt for elleve minutter siden.
    await vent(61_000)
    const t2 = Date.now()
    await anonym(s).auth.signInWithOtp({ email: epost, options: { shouldCreateUser: false } })
    const gammel = await ventPaaKode(s, epost, t2)
    lokalSql(s, `update auth.users set recovery_sent_at = now() - interval '11 minutes' where id = '${id}'; update auth.one_time_tokens set created_at = now() - interval '11 minutes' where user_id = '${id}';`)
    const utlopt = await anonym(s).auth.verifyOtp({ email: epost, token: gammel.kode, type: 'email' })
    krev(utlopt.error, `en utløpt kode avvises (${utlopt.error?.message})`)

    // 3. En ukjent adresse.
    const ukjent = `ukjent.${merke}@nanomol-test.no`
    const t3 = Date.now()
    const svar = await anonym(s).auth.signInWithOtp({ email: ukjent, options: { shouldCreateUser: false } })
    await vent(1500)
    krev(svar.error && !(await postkasse(s).siste(ukjent, t3)), `en ukjent adresse får ingen kode (${svar.error?.message})`)
    krev(lokalSql(s, `select count(*) from auth.users where email = '${ukjent}'`) === '0', 'og ingen konto')

    // 4. En sperret konto.
    const sperret = `qa.sperret.${merke}@nanomol-test.no`
    const sperretId = await nyKonto(s, aktor, `qa-sperret-${merke}`, sperret)
    lokalSql(s, `update auth.users set banned_until = now() + interval '1 day' where id = '${sperretId}'`)
    const t4 = Date.now()
    await anonym(s).auth.signInWithOtp({ email: sperret, options: { shouldCreateUser: false } })
    const sk = await postkasse(s).siste(sperret, t4)
    const sv = sk ? await anonym(s).auth.verifyOtp({ email: sperret, token: sk.kode, type: 'email' }) : null
    krev(!sk || sv?.error, `en sperret konto får ingen økt (${sv?.error?.message ?? 'ingen kode sendt'})`)

    // 5. Modus kode.
    const passordkonto = `qa.passord.${merke}@nanomol-test.no`
    const passordId = await nyKonto(s, aktor, `qa-passord-${merke}`, passordkonto)
    const passord = randomBytes(18).toString('base64url')
    const satt = await admin(s).auth.admin.updateUserById(passordId, { password: passord })
    krev(!satt.error, 'i overgangen kan et passord fortsatt settes')
    const gammelOkt = anonym(s)
    const pw = await gammelOkt.auth.signInWithPassword({ email: passordkonto, password: passord })
    krev(!pw.error, 'i overgangen virker passordet')

    settModus(s, 'kode')
    const avvist = await anonym(s).auth.signInWithPassword({ email: passordkonto, password: passord })
    krev(avvist.error, `i modus kode avvises passordet (${avvist.error?.message})`)
    const fornyet = await gammelOkt.auth.refreshSession()
    krev(fornyet.error, `en passordøkt fra før kan ikke fornyes (${fornyet.error?.message})`)

    lokalSql(s, `insert into intern.tekniske_kontoer (bruker_id, formaal) values ('${passordId}', 'QA: syntetisk teknisk konto') on conflict do nothing`)
    const teknisk = await anonym(s).auth.signInWithPassword({ email: passordkonto, password: passord })
    krev(!teknisk.error, 'en teknisk konto logger fortsatt inn med passord')
    lokalSql(s, `delete from intern.tekniske_kontoer where bruker_id = '${passordId}'`)

    const kodeokt = await loggInnMedKode(s, passordkonto).catch(async () => {
      await vent(61_000)
      return loggInnMedKode(s, passordkonto)
    })
    const settPassord = await kodeokt.klient.auth.updateUser({ password: randomBytes(18).toString('base64url') })
    krev(settPassord.error, `en innlogget kan ikke sette passord (${settPassord.error?.message})`)
    const nyAdresse = await kodeokt.klient.auth.updateUser({ email: `annen.${merke}@nanomol-test.no` })
    krev(nyAdresse.error, `en innlogget kan ikke bytte adresse selv (${nyAdresse.error?.message})`)
    const adminPassord = await admin(s).auth.admin.updateUserById(passordId, { password: randomBytes(18).toString('base64url') })
    krev(adminPassord.error, `heller ikke med den hemmelige nøkkelen (${adminPassord.error?.message})`)
    const adminAdresse = await admin(s).auth.admin.updateUserById(passordId, { email: `annen.${merke}@nanomol-test.no` })
    krev(adminAdresse.error, `og ingen ny adresse med den hemmelige nøkkelen (${adminAdresse.error?.message})`)
    const kodeFornyet = await kodeokt.klient.auth.refreshSession()
    krev(!kodeFornyet.error, 'en kodeøkt fornyes i modus kode')

    // 6. «Glemt passord» gir bare en kode.
    await vent(61_000)
    const t6 = Date.now()
    const glemt = await anonym(s).auth.resetPasswordForEmail(passordkonto)
    krev(!glemt.error, '«glemt passord» svarer som vanlig')
    const gk = await ventPaaKode(s, passordkonto, t6)
    krev(!/href|https?:/i.test(gk.html), 'og sender bare en kode, uten lenke')
    const gjen = anonym(s)
    const go = await gjen.auth.verifyOtp({ email: passordkonto, token: gk.kode, type: 'recovery' })
    krev(!go.error, 'koden gir en vanlig kodeøkt')
    const gp = await gjen.auth.updateUser({ password: randomBytes(18).toString('base64url') })
    krev(gp.error, `men ikke et passord (${gp.error?.message})`)

    // 7. Ny adresse fra en administrator.
    const fagmiljo = lokalSql(s, `select fagmiljo_id from public.medlemskap where bruker_id = '${aktor}' and status <> 'deaktivert' order by fagmiljo_id limit 1`)
    const forAdresse = `qa.flytt.${merke}@nanomol-test.no`
    const etterAdresse = `qa.flyttet.${merke}@nanomol-test.no`
    const flyttId = await nyKonto(s, aktor, `qa-flytt-${merke}`, forAdresse, fagmiljo)
    const okt = await loggInnMedKode(s, forAdresse)
    const eget = () => okt.klient.from('profiles').select('id').eq('id', flyttId)
    krev((await eget()).data?.length === 1, 'kontoen er logget inn og leser sin egen profil')
    await vent(61_000)
    const t7 = Date.now()
    await anonym(s).auth.signInWithOtp({ email: forAdresse, options: { shouldCreateUser: false } })
    const ubrukt = await ventPaaKode(s, forAdresse, t7)
    const svar7 = lokalSql(
      s,
      `begin;
       select set_config('role', 'authenticated', true);
       select set_config('request.jwt.claims', '{"sub":"${aktor}","role":"authenticated"}', true);
       select public.endre_epost('${flyttId}', '${etterAdresse}');
       commit;`,
    )
    krev(svar7.includes(`"epost": "${etterAdresse}"`) && svar7.includes('"bekreftet": false'), 'administratoren gir kontoen ny adresse')
    for (const adresse of [forAdresse, etterAdresse]) {
      const v = await anonym(s).auth.verifyOtp({ email: adresse, token: ubrukt.kode, type: 'email' })
      krev(v.error, `koden til den gamle adressen virker ikke med ${adresse === forAdresse ? 'den gamle' : 'den nye'} adressen (${v.error?.message})`)
      for (const type of ['email', 'magiclink', 'recovery'] as const) {
        const token_hash = createHash('sha224').update(adresse + ubrukt.kode).digest('hex')
        const h = await anonym(s).auth.verifyOtp({ token_hash, type })
        krev(h.error, `heller ikke som tokenhash (${type}, ${adresse === forAdresse ? 'gammel' : 'ny'} adresse)`)
      }
    }
    krev(lokalSql(s, `select count(*) from auth.one_time_tokens where user_id = '${flyttId}'`) === '0', 'ingen ubrukte koder står igjen')
    const restToken = await eget()
    krev(!restToken.error && restToken.data?.length === 1, 'tilgangstokenet som alt var utstedt, virker til det utløper (inntil én time)')
    const fornyelse = await okt.klient.auth.refreshSession()
    krev(fornyelse.error, `men økten kan ikke fornyes (${fornyelse.error?.message})`)
    const t7b = Date.now()
    const nyKode = await anonym(s).auth.signInWithOtp({ email: etterAdresse, options: { shouldCreateUser: false } })
    krev(!nyKode.error, 'en ny kode kan sendes til den nye adressen med en gang')
    const nk = await ventPaaKode(s, etterAdresse, t7b)
    const nyOkt = await anonym(s).auth.verifyOtp({ email: etterAdresse, token: nk.kode, type: 'email' })
    krev(!nyOkt.error && nyOkt.data.user?.id === flyttId, 'og gir en økt for den samme kontoen')
    krev(lokalSql(s, `select intern.epost_bekreftet('${flyttId}')`) === 't', 'den nye postkassen er bekreftet')
    lokalSql(s, `select set_config('ousfar.tilgangsgrunn', 'QA: avsluttet medlemskap', false); update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${flyttId}';`)
    const etterStans = await eget()
    krev(etterStans.error || etterStans.data?.length === 0, `et avsluttet medlemskap stopper tilgangen med en gang, også for et gyldig token (${etterStans.error?.message ?? 'ingen rader'})`)

    logg('alt i orden')
  } finally {
    settModus(s, modusFor)
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
