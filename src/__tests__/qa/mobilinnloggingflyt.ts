/**
 * Logg inn på en PC med mobilen (#757, docs/mobilinnlogging.md) i en ekte
 * nettleser mot ekte Supabase Auth og den ekte Edge-funksjonen, i det lokale
 * testmiljøet (docs/qa-testmiljo.md). Mobilen har en virtuell nøkkelring
 * (fingeravtrykk/ansikt); PC-en har ingen, og bruker adressen nøklene ikke
 * virker på (127.0.0.1, som den gamle adressen):
 *
 *  1. PC-en tilbyr «Logg inn med mobilen» når bryteren står på, og viser en
 *     QR-kode og en kode;
 *  2. mobilen åpner lenken fra QR-koden, godkjenner med tilgangsnøkkelen, og
 *     PC-en logges inn i en egen økt (`otp`), uten «husk» som standard; det
 *     er ført i tilgangsloggen, og databasen har bare chifferet så lenge
 *     det trengs;
 *  3. koden skrevet for hånd under Tilgangsnøkler, med «Hold meg innlogget»;
 *  4. serveren håndhever avgrensningen: en brukt kode, en økt med engangskode
 *     (ikke nøkkel), en vanlig bruker og bryteren av avvises rett mot
 *     Edge-funksjonen, og en kode som går ut, sier fra på PC-en;
 *  5. bryteren av: knappen forsvinner, og engangskoden virker.
 *
 * Bilder av PC-en og mobilen legges i `QA_BILDER` når den er satt. Modus og
 * brytere settes tilbake etterpå. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/mobilinnloggingflyt.ts
 */
import { randomBytes } from 'node:crypto'
import { HUSK_KAKE } from '../../auth/oktlagring'
import { MOBILSVAR } from '@delt/mobilinnlogging'
import { MOBILMELDING } from '../../auth/meldinger'
import { lesModus, nyKonto, settModus, vent, ventPaaKode } from './engangskodehjelp'
import { BRUKERNAVN, lokalSql, startFunksjoner, startLokalDatabase, type Status } from './lokalmiljo'
import { bilde, lagretOkt, MOBIL, nokkelring, PC } from './nokkelhjelp'
import { apneTestmiljo } from './testmiljo'

type Pw = any

const logg = (tekst: string) => console.log(`[mobilinnlogging] ${tekst}`)
function krev(betingelse: unknown, hva: string): asserts betingelse {
  if (!betingelse) throw new Error(`Feilet: ${hva}`)
  logg(`ok: ${hva}`)
}

const GRUNN = 'QA: innlogging med mobilen'
/** Ventetiden før en ny kode til samme adresse. */
const KODEPAUSE_MS = 61_000

function settBrytere(s: Status, paa: boolean, mobil: boolean) {
  lokalSql(
    s,
    `select set_config('ousfar.tilgangsgrunn', '${GRUNN}', false); update intern.tilgangsnokkel_pilot set paa = ${paa}, mobilinnlogging = ${mobil};`,
  )
}

/** `amr` i tilgangstokenet. */
function paastander(token: string): { sub?: string; amr?: { method: string }[] } {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as { sub?: string; amr?: { method: string }[] }
}

function metoder(token: string): string[] {
  return (paastander(token).amr ?? []).map((a) => a.method)
}

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const funksjoner = await startFunksjoner(s)
  const miljo = await apneTestmiljo()
  // Nøklene er bundet til `localhost`; PC-en bruker 127.0.0.1, der de ikke virker.
  const nokkelurl = miljo.url.replace('127.0.0.1', 'localhost')
  const pcurl = miljo.url.replace('localhost', '127.0.0.1')
  const modusFor = lesModus(s)
  const [paaFor, mobilFor] = lokalSql(s, 'select paa, mobilinnlogging from intern.tilgangsnokkel_pilot').split('|').map((v) => v === 't')
  const aktor = lokalSql(s, `select id from public.profiles where username = '${BRUKERNAVN}'`)
  try {
    settModus(s, 'overgang')
    settBrytere(s, true, true)

    const merke = randomBytes(3).toString('hex')
    const epost = `qa.mobil.${merke}@nanomol-test.no`
    const sa = await nyKonto(s, aktor, `qa-mobil-${merke}`, epost)
    lokalSql(s, `insert into public.systemroller (bruker_id, rolle, tildelt_av) values ('${sa}', 'systemarkitekt', '${aktor}')`)
    const vanligEpost = `qa.vanlig.${merke}@nanomol-test.no`
    await nyKonto(s, aktor, `qa-vanlig-${merke}`, vanligEpost)

    /** Kallene til Edge-funksjonene går til de ekte funksjonene i en lokal Deno (`startFunksjoner`). */
    const tilFunksjonene = async (side: Pw) => {
      await side.route('**/functions/v1/**', async (rute: Pw) => {
        const navn = new URL(rute.request().url()).pathname.split('/').pop()
        const svar = await rute.fetch({ url: `${funksjoner.adresse}/${navn}` })
        await rute.fulfill({ response: svar })
      })
    }
    const apne = async (valg: Record<string, unknown>, adresse: string, medRing: boolean) => {
      const side = await miljo.tomside(valg)
      const ring = medRing ? await nokkelring(side) : null
      await tilFunksjonene(side)
      await side.goto(adresse, { waitUntil: 'networkidle' })
      return { k: side.context(), side, ring }
    }
    const ventInnlogget = (side: Pw, ms = 30_000) =>
      side.waitForFunction(() => !document.querySelector('input[name=email], input[name="one-time-code"], input[name=username], .mobilinnlogging'), null, { timeout: ms })
    const mobilknapp = (side: Pw) => side.getByRole('button', { name: 'Logg inn med mobilen' })
    const synlig = (l: Pw, ms = 15_000): Promise<boolean> => l.waitFor({ timeout: ms }).then(() => true, () => false)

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
    const apnePanel = async (side: Pw) => {
      await side.getByRole('button', { name: /^Kontoen din/ }).click()
      await side.getByRole('button', { name: 'Endre navn, stilling og profilbilde' }).click()
      const panel = side.getByRole('dialog')
      await panel.waitFor()
      return panel
    }
    /** Koden PC-en viser, lest fra QR-kodens beskrivelse. */
    const pckode = async (side: Pw): Promise<string> => {
      const etikett: string = await side.getByRole('img', { name: /QR-kode for innlogging med mobilen/ }).getAttribute('aria-label', { timeout: 20_000 })
      return /Koden er ([A-Z0-9]{3}) ([A-Z0-9]{3})/.exec(etikett)!.slice(1).join('')
    }
    /** Et kall rett mot Edge-funksjonen med et tilgangstoken, uten appen. */
    const godkjennDirekte = async (token: string, kode: string, konto = paastander(token).sub) => {
      const svar = await fetch(`${funksjoner.adresse}/mobilinnlogging`, {
        method: 'POST',
        headers: { apikey: s.PUBLISHABLE_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ kode, konto }),
      })
      return { status: svar.status, feil: ((await svar.json()) as { feil?: string }).feil }
    }

    // Mobilen: innlogget med kode, legger til en tilgangsnøkkel og logger inn med den.
    const mobil = await apne(MOBIL, nokkelurl, true)
    await medKode(mobil.side, epost)
    {
      const panel = await apnePanel(mobil.side)
      await panel.getByRole('button', { name: 'Legg til tilgangsnøkkel' }).click()
      await panel.getByLabel('Navn på nøkkelen').waitFor({ timeout: 20_000 })
      krev((await mobil.ring!.antall()) === 1, 'mobil: tilgangsnøkkelen er lagt til')
      krev(await synlig(panel.getByRole('heading', { name: 'Logg inn på en PC' })), 'mobil: panelet tilbyr å godkjenne en kode for hånd')
      await mobil.side.keyboard.press('Escape')
    }

    // 1. PC-en tilbyr innlogging med mobilen og viser QR-koden.
    const pc = await apne(PC, pcurl, false)
    krev(await synlig(mobilknapp(pc.side)), 'PC: «Logg inn med mobilen» tilbys på den gamle adressen')
    krev((await pc.side.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }).count()) === 0, 'PC: tilgangsnøkkel tilbys ikke der')
    await bilde(pc.side, 'mobilinnlogging-pc-start')
    await mobilknapp(pc.side).click()
    const kode = await pckode(pc.side)
    krev(/^[A-Z2-9]{6}$/.test(kode), `PC: QR-koden og koden ${kode} vises`)
    await bilde(pc.side, 'mobilinnlogging-pc-qr')
    const foresporsel = lokalSql(s, `select id from intern.mobilinnlogginger where kode = '${kode}'`)
    krev(foresporsel !== '', 'forespørselen er lagret med koden')

    // 2. Mobilen åpner lenken fra QR-koden og godkjenner.
    await mobil.side.goto(`${nokkelurl}/?mobilinnlogging=${kode}`, { waitUntil: 'networkidle' })
    const vindu = mobil.side.getByRole('dialog', { name: 'Logge inn på PC-en?' })
    krev(await synlig(vindu), 'mobil: lenken åpner godkjenningen')
    krev(!(await mobil.side.evaluate(() => window.location.search)).includes('mobilinnlogging'), 'mobil: koden er tatt ut av adressen')
    krev(await synlig(vindu.getByText(`${kode.slice(0, 3)} ${kode.slice(3)}`)), 'mobil: koden står i vinduet, til å sammenligne')
    krev(await synlig(vindu.getByText(/^Laget kl\. \d{2}:\d{2}$/)), 'mobil: vinduet viser når koden ble laget')
    await bilde(mobil.side, 'mobilinnlogging-mobil-godkjenn')
    await vindu.getByRole('button', { name: 'Godkjenn med tilgangsnøkkel' }).click()
    krev(await synlig(vindu.getByText('Godkjent. PC-en logger inn nå.'), 30_000), 'mobil: godkjent etter tilgangsnøkkelen')
    await bilde(mobil.side, 'mobilinnlogging-mobil-godkjent')
    await vindu.getByRole('button', { name: 'Lukk', exact: true }).click()
    await vindu.waitFor({ state: 'detached' })
    await ventInnlogget(pc.side)
    {
      const okt = await lagretOkt(pc.k)
      krev(metoder(okt.access_token).includes('otp'), 'PC: logget inn i en egen økt (otp)')
      const kaker = (await pc.k.cookies()) as { name: string; value: string }[]
      krev(kaker.find((c) => c.name === HUSK_KAKE)?.value === '0', 'PC: uten «Hold meg innlogget» som standard')
      const mobilokt = await lagretOkt(mobil.k)
      krev(metoder(mobilokt.access_token).includes('passkey'), 'mobil: fortsatt innlogget, nå med tilgangsnøkkelen')
      krev((await godkjennDirekte(mobilokt.access_token, kode)).status === 404, 'en brukt kode kan ikke godkjennes på nytt')
    }
    krev(
      lokalSql(s, `select count(*) from public.tilgangslogg where bruker_id = '${sa}' and handling = 'mobilinnlogging.update'`) === '2',
      'godkjenningen og hentingen er ført i tilgangsloggen',
    )
    krev(lokalSql(s, `select count(*) from intern.mobilinnlogginger where chiffer is not null`) === '0', 'databasen har ikke lenger innloggingen, heller ikke kryptert')
    await bilde(pc.side, 'mobilinnlogging-pc-innlogget')

    // 3. Koden for hånd, med «Hold meg innlogget».
    const pc2 = await apne(PC, pcurl, false)
    await mobilknapp(pc2.side).click()
    const kode2 = await pckode(pc2.side)
    await pc2.side.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }).check()
    {
      const panel = await apnePanel(mobil.side)
      const felt = panel.getByLabel('Koden på PC-skjermen')
      await felt.fill(`${kode2.slice(0, 3).toLowerCase()} ${kode2.slice(3)}`)
      await bilde(mobil.side, 'mobilinnlogging-mobil-for-hand')
      await panel.getByRole('button', { name: 'Godkjenn med tilgangsnøkkel' }).click()
      krev(await synlig(panel.getByText('Godkjent. PC-en logger inn nå.'), 30_000), 'mobil: koden skrevet for hånd er godkjent')
      await mobil.side.keyboard.press('Escape')
    }
    await ventInnlogget(pc2.side)
    {
      const kaker = (await pc2.k.cookies()) as { name: string; value: string }[]
      krev(kaker.find((c) => c.name === HUSK_KAKE)?.value === '1', 'PC 2: «Hold meg innlogget» valgt mens den ventet, gjelder')
    }

    // 4. Serveren håndhever avgrensningen.
    const pc3 = await apne(PC, pcurl, false)
    await mobilknapp(pc3.side).click()
    const kode3 = await pckode(pc3.side)
    {
      // En økt med engangskode, ikke tilgangsnøkkel.
      const kodeokt = await lagretOkt(pc.k)
      const svar = await godkjennDirekte(kodeokt.access_token, kode3)
      krev(svar.status === 401 && svar.feil === 'Bekreft med tilgangsnøkkelen på nytt.', 'en økt med engangskode kan ikke godkjenne')
    }
    {
      // En vanlig bruker, innlogget med kode.
      const vanligPc = await apne(PC, pcurl, false)
      await medKode(vanligPc.side, vanligEpost)
      const svar = await godkjennDirekte((await lagretOkt(vanligPc.k)).access_token, kode3)
      krev(svar.status === 403, 'en vanlig bruker kan ikke godkjenne')
      await vanligPc.k.close()
    }
    {
      // En nøkkel for en annen konto enn den mobilen var logget inn med.
      const svar = await godkjennDirekte((await lagretOkt(mobil.k)).access_token, kode3, '00000000-0000-4000-8000-000000000000')
      krev(svar.status === 409 && svar.feil === MOBILSVAR.annenKonto, 'en nøkkel for en annen konto godkjenner ingenting')
    }
    {
      // Bryteren av: også mobilen med fersk nøkkel avvises.
      settBrytere(s, true, false)
      const svar = await godkjennDirekte((await lagretOkt(mobil.k)).access_token, kode3)
      krev(svar.status === 403, 'bryteren av stopper godkjenningen')
      settBrytere(s, true, true)
    }
    lokalSql(s, `update intern.mobilinnlogginger set utloper_kl = now() - interval '10 seconds' where kode = '${kode3}'`)
    krev(await synlig(pc3.side.getByText(MOBILMELDING.utlopt), 20_000), 'PC: en kode som gikk ut, sier fra')
    await bilde(pc3.side, 'mobilinnlogging-pc-utlopt')
    krev(await synlig(pc3.side.getByRole('button', { name: 'Lag en ny kode' })), 'PC: en ny kode kan lages')

    // 5. Bryteren av: ingen knapp, og engangskoden virker.
    settBrytere(s, true, false)
    const pc4 = await apne(PC, pcurl, false)
    await pc4.side.getByLabel('E-postadresse').waitFor()
    krev((await mobilknapp(pc4.side).count()) === 0, 'bryteren av: PC-en tilbyr ikke innlogging med mobilen')
    await medKode(pc4.side, epost)
    krev(true, 'bryteren av: engangskoden virker')
    await mobil.side.goto(`${nokkelurl}/?mobilinnlogging=${kode3}`, { waitUntil: 'networkidle' })
    krev(!(await synlig(mobil.side.getByRole('dialog', { name: 'Logge inn på PC-en?' }), 3_000)), 'bryteren av: QR-lenken åpner ingenting på mobilen')
  } finally {
    settModus(s, modusFor)
    settBrytere(s, paaFor!, mobilFor!)
    funksjoner.stopp()
    await miljo.avslutt()
  }
}

await main().catch((feil: unknown) => {
  console.error(feil instanceof Error ? feil : JSON.stringify(feil))
  process.exit(1)
})
process.exit(0)
