/**
 * Tilgangsnøklene (passkeys, piloten for systemarkitektene, #736,
 * docs/tilgangsnokler.md) i en ekte nettleser mot ekte Supabase Auth, i det
 * lokale testmiljøet (docs/qa-testmiljo.md). Enhetene er virtuelle
 * WebAuthn-nøkkelringer i Chromium (som en telefon eller PC med
 * fingeravtrykk/ansikt/PIN), én per enhet:
 *
 *  1. en systemarkitekt logger inn med kode på PC-en, legger til en nøkkel
 *     og gir den navn; samme enhet kan ikke få to nøkler;
 *  2. på mobilen, innlogget med passord (ikke fersk nok), kreves en ny
 *     engangskode før nøkkel nummer to legges til;
 *  3. innlogging med nøkkel, med og uten «Hold meg innlogget»; «Logg ut»;
 *  4. en fjernet nøkkel kan ikke lenger logge inn, men den andre kan;
 *  5. serveren håndhever avgrensningen: andre brukere får ingen nøkler
 *     (verken i appen eller rett mot Auth), piloten av og en tilbaketrukket
 *     systemarkitektrolle stenger nøkkelinnloggingen, og engangskoden
 *     virker hele tiden;
 *  6. feil adresse (127.0.0.1 i stedet for localhost) viser ingen nøkkel;
 *  7. ny e-postadresse fjerner nøklene.
 *
 * Bilder av innloggingssiden og nøkkellisten (PC og mobil) legges i
 * `QA_BILDER` når den er satt. Modus og pilot settes tilbake etterpå. Kjøres
 * med
 *
 *   npx vite-node src/__tests__/qa/tilgangsnokkelflyt.ts
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { HUSK_KAKE } from '../../auth/oktlagring'
import { NOKKELMELDING } from '../../auth/meldinger'
import { admin, anonym, lesModus, nyKonto, settModus, vent, ventPaaKode } from './engangskodehjelp'
import { BRUKERNAVN, lokalSql, startLokalDatabase, type Status } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

type Pw = any

const logg = (tekst: string) => console.log(`[tilgangsnøkler] ${tekst}`)
function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

const PC = { viewport: { width: 1300, height: 1000 } }
const MOBIL = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 }
/** Ventetiden før en ny kode til samme adresse. */
const KODEPAUSE_MS = 61_000
const GRUNN = 'QA: tilgangsnøkler'

const BILDER = process.env.QA_BILDER
async function bilde(side: Pw, navn: string) {
  if (!BILDER) return
  mkdirSync(BILDER, { recursive: true })
  await side.screenshot({ path: join(BILDER, `${navn}.png`) })
}

function settPilot(s: Status, paa: boolean) {
  lokalSql(s, `select set_config('ousfar.tilgangsgrunn', '${GRUNN}', false); update intern.tilgangsnokkel_pilot set paa = ${paa};`)
}
const antallNokler = (s: Status, bruker: string) => Number(lokalSql(s, `select count(*) from auth.webauthn_credentials where user_id = '${bruker}'`))

/** En virtuell nøkkelring på siden, med brukerbekreftelse (fingeravtrykk/PIN) og som svarer av seg selv. */
async function nokkelring(side: Pw) {
  const cdp = await side.context().newCDPSession(side)
  await cdp.send('WebAuthn.enable', { enableUI: false })
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return {
    async antall(): Promise<number> {
      return ((await cdp.send('WebAuthn.getCredentials', { authenticatorId })) as { credentials: unknown[] }).credentials.length
    },
  }
}

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const miljo = await apneTestmiljo()
  // Nøklene er bundet til `localhost` lokalt; 127.0.0.1 er «feil adresse».
  const url = miljo.url.replace('127.0.0.1', 'localhost')
  const modusFor = lesModus(s)
  const pilotFor = lokalSql(s, 'select intern.tilgangsnokkel_pilot()') === 't'
  const aktor = lokalSql(s, `select id from public.profiles where username = '${BRUKERNAVN}'`)
  const a = admin(s)
  try {
    settModus(s, 'overgang')
    settPilot(s, true)

    const merke = randomBytes(3).toString('hex')
    const epost = `qa.nokkel.${merke}@nanomol-test.no`
    const passord = randomBytes(18).toString('base64url')
    const sa = await nyKonto(s, aktor, `qa-nokkel-${merke}`, epost)
    lokalSql(s, `insert into public.systemroller (bruker_id, rolle, tildelt_av) values ('${sa}', 'systemarkitekt', '${aktor}')`)
    {
      const { error } = await a.auth.admin.updateUserById(sa, { password: passord })
      if (error) throw error
    }

    const apne = async (valg: Record<string, unknown>, adresse = url) => {
      const side = await miljo.tomside(valg)
      const ring = await nokkelring(side)
      await side.goto(adresse, { waitUntil: 'networkidle' })
      return { k: side.context(), side, ring }
    }
    const ventInnlogget = (side: Pw) => side.waitForFunction(() => !document.querySelector('input[name=email], input[name="one-time-code"], input[name=username]'), null, { timeout: 30_000 })
    const nokkelknapp = (side: Pw) => side.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' })
    const synlig = (l: Pw): Promise<boolean> => l.waitFor({ timeout: 15_000 }).then(() => true, () => false)
    const varsel = (side: Pw, tekst: string) => side.getByText(tekst).waitFor({ timeout: 20_000 })

    let sisteKode = 0
    const medKode = async (side: Pw, adresse: string) => {
      const pause = sisteKode + KODEPAUSE_MS - Date.now()
      if (pause > 0) await vent(pause)
      await side.getByLabel('E-postadresse').fill(adresse)
      const start = Date.now()
      await side.getByRole('button', { name: 'Send engangskode' }).click()
      const { kode } = await ventPaaKode(s, adresse, start)
      sisteKode = start
      await side.getByLabel('Engangskode').fill(kode)
      await ventInnlogget(side)
    }
    const medPassord = async (side: Pw, adresse: string, pw: string) => {
      await side.getByRole('button', { name: 'Logg inn med passord i stedet' }).click()
      await side.fill('input[name=username]', adresse)
      await side.fill('input[name=password]', pw)
      await side.click('button:has-text("Logg inn")')
      await ventInnlogget(side)
    }
    const loggUt = async (side: Pw) => {
      await side.getByRole('button', { name: /^Kontoen din/ }).click()
      await side.getByRole('button', { name: 'Logg ut' }).click()
      await side.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
    }
    const apnePanel = async (side: Pw) => {
      await side.getByRole('button', { name: /^Kontoen din/ }).click()
      await side.getByRole('button', { name: 'Endre navn, stilling og profilbilde' }).click()
      const panel = side.getByRole('dialog')
      await panel.waitFor()
      return panel
    }
    const lukkPanel = async (side: Pw) => {
      await side.keyboard.press('Escape')
      await side.getByRole('dialog').waitFor({ state: 'detached' })
    }

    // 1. PC: innlogging med kode, første nøkkel.
    const pc = await apne(PC)
    krev(await synlig(nokkelknapp(pc.side)), 'PC: innloggingssiden tilbyr tilgangsnøkkel når piloten står på')
    await bilde(pc.side, 'innlogging-pc')
    await medKode(pc.side, epost)
    let panel = await apnePanel(pc.side)
    await panel.getByRole('heading', { name: 'Tilgangsnøkler' }).waitFor()
    krev(await synlig(panel.getByText('Du har ingen tilgangsnøkler ennå.')), 'PC: panelet viser at systemarkitekten ingen nøkler har')
    await panel.getByRole('button', { name: 'Legg til tilgangsnøkkel' }).click()
    await panel.getByLabel('Navn på nøkkelen').waitFor({ timeout: 20_000 })
    krev((await pc.ring.antall()) === 1 && antallNokler(s, sa) === 1, 'PC: en fersk kodeinnlogging gir nøkkel uten ny kode, lagret både på enheten og i Auth')
    await panel.getByLabel('Navn på nøkkelen').fill('Jobb-PC-en')
    await panel.getByRole('button', { name: 'Lagre navnet' }).click()
    await panel.getByText('Navnet er lagret.').waitFor()
    krev(lokalSql(s, `select friendly_name from auth.webauthn_credentials where user_id = '${sa}'`) === 'Jobb-PC-en', 'PC: navnet er lagret i Auth')
    krev(
      lokalSql(s, `select count(*) from public.tilgangslogg where bruker_id = '${sa}' and handling = 'tilgangsnokkel.insert' and grunn = 'Ny tilgangsnøkkel'`) === '1',
      'den nye nøkkelen er ført i tilgangsloggen',
    )
    krev(
      lokalSql(
        s,
        `select (etter ->> 'okt') in (select id::text from auth.sessions where user_id = '${sa}')
         from public.tilgangslogg where bruker_id = '${sa}' and handling = 'tilgangsnokkel.insert'`,
      ) === 't',
      'loggen viser økten som bestod ferskhetskravet',
    )
    await panel.getByRole('button', { name: 'Legg til tilgangsnøkkel' }).click()
    await varsel(panel, NOKKELMELDING.finnesAllerede)
    krev(antallNokler(s, sa) === 1, 'PC: samme enhet får ikke to nøkler for kontoen')
    await bilde(pc.side, 'nokler-pc')
    await lukkPanel(pc.side)

    // 2. Mobilen, innlogget med passord: en ny kode kreves før nøkkel nummer to.
    const mobil = await apne(MOBIL)
    await medPassord(mobil.side, epost, passord)
    panel = await apnePanel(mobil.side)
    await panel.getByText('Jobb-PC-en', { exact: true }).waitFor()
    await panel.getByRole('button', { name: 'Legg til tilgangsnøkkel' }).click()
    await panel.getByText('Bekreft at det er deg').waitFor()
    krev(antallNokler(s, sa) === 1 && (await mobil.ring.antall()) === 0, 'mobil: innlogget med passord kreves en engangskode før en ny nøkkel')
    {
      const pause = sisteKode + KODEPAUSE_MS - Date.now()
      if (pause > 0) await vent(pause)
      const start = Date.now()
      await panel.getByRole('button', { name: 'Send engangskode' }).click()
      const { kode } = await ventPaaKode(s, epost, start)
      sisteKode = start
      await bilde(mobil.side, 'fersk-kode-mobil')
      await panel.getByLabel('Engangskode').fill(kode)
    }
    await panel.getByLabel('Navn på nøkkelen').waitFor({ timeout: 20_000 })
    krev((await mobil.ring.antall()) === 1 && antallNokler(s, sa) === 2, 'mobil: etter koden er nøkkel nummer to lagt til')
    await panel.getByLabel('Navn på nøkkelen').fill('Mobilen')
    await panel.getByRole('button', { name: 'Lagre navnet' }).click()
    await panel.getByText('Navnet er lagret.').waitFor()
    await bilde(mobil.side, 'nokler-mobil')
    await lukkPanel(mobil.side)
    await loggUt(mobil.side)

    // 3. Innlogging med nøkkel på PC-en, uten og med «Hold meg innlogget».
    await loggUt(pc.side)
    await nokkelknapp(pc.side).click()
    await ventInnlogget(pc.side)
    let kaker = (await pc.k.cookies()) as { name: string; value: string; expires: number }[]
    krev(kaker.find((c) => c.name === HUSK_KAKE)?.value === '0', 'PC: nøkkelen gir innlogging, uten «husk» som standard')
    krev(
      lokalSql(s, `select (last_used_at is not null)::text from auth.webauthn_credentials where user_id = '${sa}' and friendly_name = 'Jobb-PC-en'`) === 'true',
      'PC: Auth fører når nøkkelen sist ble brukt',
    )
    await loggUt(pc.side)
    await pc.side.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }).check()
    await nokkelknapp(pc.side).click()
    await ventInnlogget(pc.side)
    kaker = (await pc.k.cookies()) as { name: string; value: string; expires: number }[]
    krev(kaker.find((c) => c.name === HUSK_KAKE)?.value === '1', 'PC: «Hold meg innlogget» gjelder også nøkkelinnlogging')
    // En nøkkelinnlogging er fersk nok til en ny nøkkel uten kode (her: samme enhet, avvist av enheten).
    {
      const { data } = await anonym(s).auth.signInWithPassword({ email: epost, password: passord })
      const brukerklient = anonym(s)
      await brukerklient.auth.setSession(data.session!)
      const { error } = await brukerklient.rpc('apne_nokkelregistrering')
      krev(error?.code === '28000', 'en passordøkt er ikke fersk nok til å åpne for en ny nøkkel (serveren)')
    }

    // 4. PC-en fjerner mobilnøkkelen; den kan ikke lenger logge inn.
    panel = await apnePanel(pc.side)
    await panel.getByText('Mobilen', { exact: true }).waitFor()
    const mobilrad = panel.locator('.nokler__rad', { hasText: 'Mobilen' })
    await mobilrad.getByRole('button', { name: 'Fjern' }).click()
    await panel.getByRole('button', { name: 'Fjern nøkkelen' }).click()
    await panel.getByText('Nøkkelen er fjernet.', { exact: false }).waitFor()
    krev(antallNokler(s, sa) === 1, 'PC: nøkkelen er fjernet i Auth')
    krev(
      lokalSql(s, `select count(*) from public.tilgangslogg where bruker_id = '${sa}' and handling = 'tilgangsnokkel.delete'`) === '1',
      'fjerningen er ført i tilgangsloggen',
    )
    await lukkPanel(pc.side)
    await nokkelknapp(mobil.side).click()
    await varsel(mobil.side, NOKKELMELDING.ukjentNokkel)
    krev((await mobil.side.getByLabel('E-postadresse').count()) === 1, 'mobil: en fjernet nøkkel gir ikke innlogging, og meldingen viser veien videre')

    // 5. Serveren håndhever avgrensningen.
    await loggUt(pc.side)
    settPilot(s, false)
    await nokkelknapp(pc.side).click()
    await varsel(pc.side, NOKKELMELDING.ikkeForKontoen)
    krev((await pc.side.getByLabel('E-postadresse').count()) === 1, 'piloten av: nøkkelen avvises av serveren, selv om siden fortsatt viser knappen')
    settPilot(s, true)
    lokalSql(s, `update public.systemroller set tilbakekalt_kl = now(), tilbakekalt_av = '${aktor}' where bruker_id = '${sa}'`)
    await pc.side.getByText(NOKKELMELDING.ikkeForKontoen).waitFor({ state: 'visible' })
    await nokkelknapp(pc.side).click()
    await vent(2000)
    krev((await pc.side.getByLabel('E-postadresse').count()) === 1, 'tilbaketrukket systemarkitektrolle: nøkkelen avvises')
    await medKode(pc.side, epost)
    krev(true, 'engangskoden virker når nøkkelen ikke gjør det')
    panel = await apnePanel(pc.side)
    await vent(1000)
    krev((await panel.getByRole('heading', { name: 'Tilgangsnøkler' }).count()) === 0, 'uten systemarkitektrollen viser panelet ingen tilgangsnøkler')
    await lukkPanel(pc.side)
    lokalSql(s, `insert into public.systemroller (bruker_id, rolle, tildelt_av) values ('${sa}', 'systemarkitekt', '${aktor}')`)

    // En vanlig bruker: ingen nøkler, verken i appen eller rett mot Auth.
    const vanlig = `qa.vanlig.${merke}@nanomol-test.no`
    const vanligId = await nyKonto(s, aktor, `qa-vanlig-${merke}`, vanlig)
    {
      const andre = await apne(PC)
      await medKode(andre.side, vanlig)
      const p = await apnePanel(andre.side)
      await vent(1000)
      krev((await p.getByRole('heading', { name: 'Tilgangsnøkler' }).count()) === 0, 'vanlig bruker: panelet viser ingen tilgangsnøkler')
      await lukkPanel(andre.side)
      await andre.k.close()

      // Rett mot API-et, med en fersk kodeøkt: databasen sier nei.
      const klient = anonym(s)
      await vent(KODEPAUSE_MS) // ventetiden etter koden i nettleseren over
      const start = Date.now()
      const { error: sendt } = await klient.auth.signInWithOtp({ email: vanlig, options: { shouldCreateUser: false } })
      if (sendt) throw sendt
      const { kode } = await ventPaaKode(s, vanlig, start)
      const { error: inn } = await klient.auth.verifyOtp({ email: vanlig, token: kode, type: 'email' })
      if (inn) throw inn
      const { error: apning } = await klient.rpc('apne_nokkelregistrering')
      krev(apning?.code === '42501', 'vanlig bruker: serveren åpner ikke for en ny nøkkel')
      const token = (await klient.auth.getSession()).data.session!.access_token
      const svar = await fetch(`${s.API_URL}/auth/v1/passkeys/registration/options`, {
        method: 'POST',
        headers: { apikey: s.PUBLISHABLE_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      })
      krev(svar.status >= 400, `vanlig bruker: Auth gir ingen registreringsutfordring (HTTP ${svar.status})`)
      krev(antallNokler(s, vanligId) === 0, 'vanlig bruker: ingen nøkkel lagret')
    }

    // 6. Feil adresse: 127.0.0.1 er ikke nøkkeldomenet.
    {
      const feil = await apne(PC, miljo.url)
      await feil.side.getByLabel('E-postadresse').waitFor()
      krev((await nokkelknapp(feil.side).count()) === 0, 'feil adresse: innloggingssiden viser ingen nøkkel')
      await feil.k.close()
    }

    // 7. En administrator gir kontoen ny e-postadresse (`public.endre_epost`): nøklene fjernes.
    // En systemarkitekt får ikke ny adresse av en annen, så rollen trekkes tilbake først.
    {
      lokalSql(s, `update public.systemroller set tilbakekalt_kl = now(), tilbakekalt_av = '${aktor}' where bruker_id = '${sa}' and tilbakekalt_kl is null`)
      const ny = `qa.nokkel.ny.${merke}@nanomol-test.no`
      lokalSql(
        s,
        `begin;
         select set_config('role', 'authenticated', true);
         select set_config('request.jwt.claims', '{"sub":"${aktor}","role":"authenticated"}', true);
         select public.endre_epost('${sa}', '${ny}');
         commit;`,
      )
      krev(antallNokler(s, sa) === 0, 'ny e-postadresse fjerner alle nøklene')
      krev(
        lokalSql(s, `select count(*) from public.tilgangslogg where bruker_id = '${sa}' and handling = 'tilgangsnokkel.delete' and grunn like 'Ny e-postadresse%' and aktor = '${aktor}'`) === '1',
        'fjerningen ved ny adresse er ført i tilgangsloggen med administratoren og grunnen',
      )
    }
    logg('alt i orden')
  } finally {
    settModus(s, modusFor)
    settPilot(s, pilotFor)
    await miljo.avslutt()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
process.exit(0)
