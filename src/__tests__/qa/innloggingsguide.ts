/**
 * Skjermbildene til innloggingsguiden for medarbeiderne (engangskode på PC og
 * mobil, tilgangsnøkkel på mobilen, PC-en logget inn med mobilen), tatt med
 * den syntetiske kontoen Testo Testesen i det lokale testmiljøet
 * (docs/qa-testmiljo.md). Mobilen har en virtuell nøkkelring; PC-en bruker
 * adressen nøklene ikke virker på, som jobb-PC-ene.
 *
 * Bildene og PDF-en (`innloggingsguide.pdf`) legges i `GUIDE_MAPPE`
 * (standard /tmp/innloggingsguide). Teksten står i `innloggingsguideTekst.ts`.
 * Modus og brytere settes tilbake etterpå. Kjøres med
 *
 *   npx vite-node src/__tests__/qa/innloggingsguide.ts
 *
 * Kan Testo ikke bruke tilgangsnøkler med reglene på `main` (en vanlig
 * medarbeider i piloten for systemarkitektene), får kontoen
 * systemarkitektrollen i det lokale miljøet.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { AVSENDER, EMNE, NY_KODE_ETTER_SEKUNDER } from '@delt/engangskode'
import { lesModus, nyKonto, settModus, vent, ventPaaKode, type Epost } from './engangskodehjelp'
import { BRUKERNAVN, lokalSql, startFunksjoner, startLokalDatabase, type Status } from './lokalmiljo'
import { MOBIL as TELEFON, nokkelring } from './nokkelhjelp'
import { lagGuidePdf } from './guidePdf'
import { GUIDE } from './innloggingsguideTekst'
import { apneTestmiljo } from './testmiljo'

type Pw = any

const MAPPE = process.env.GUIDE_MAPPE ?? '/tmp/innloggingsguide'
const PERSON = { brukernavn: 'testo', fornavn: 'Testo', etternavn: 'Testesen', epost: 'testo@ous-hf.no' }
const PC = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
/** Litt lavere enn testenes mobil, så bildene får plass fire i bredden. */
const MOBIL = { ...TELEFON, viewport: { width: 412, height: 800 } }
const GRUNN = 'Lokal kjøring: innloggingsguiden'
/** Ventetiden før en ny kode til samme adresse, med ett sekunds slingring. */
const KODEPAUSE_MS = (NY_KODE_ETTER_SEKUNDER + 1) * 1000

const logg = (tekst: string) => console.log(`[guide] ${tekst}`)

/** Innloggingssiden uten tom bakgrunn rundt: det minste som rommer skjemaet, logoen og notisen under. */
async function kortet(side: Pw) {
  const r = await side.evaluate(() => {
    let el: Element | null = document.querySelector('form.skjema, .skjema')
    while (el && !el.textContent?.includes('Kontoer opprettes')) el = el.parentElement
    const b = el!.getBoundingClientRect()
    return { x: b.x, y: b.y, width: b.width, height: b.height }
  })
  const kant = 28
  return { x: Math.max(0, r.x - kant), y: Math.max(0, r.y - kant), width: r.width + 2 * kant, height: r.height + 2 * kant }
}

async function bilde(side: Pw, navn: string, beskjaer = false) {
  mkdirSync(MAPPE, { recursive: true })
  await vent(400)
  const clip = beskjaer ? await kortet(side) : undefined
  await side.screenshot({ path: join(MAPPE, `${navn}.png`), animations: 'disabled', ...(clip ? { clip } : {}) })
  logg(`bilde ${navn}`)
}

function settBrytere(s: Status, paa: boolean, mobil: boolean) {
  lokalSql(s, `select set_config('ousfar.tilgangsgrunn', '${GRUNN}', false); update intern.tilgangsnokkel_pilot set paa = ${paa}, mobilinnlogging = ${mobil};`)
}

/** E-posten slik den kommer fram, som eget bilde. */
async function epostbilde(miljo: Awaited<ReturnType<typeof apneTestmiljo>>, e: Epost, navn: string) {
  const side = await miljo.tomside({ viewport: { width: 560, height: 600 }, deviceScaleFactor: 2 })
  const hode = `<div style="font:14px/1.5 system-ui,sans-serif;padding:16px 20px;border-bottom:1px solid #ddd;background:#f6f7f8">
    <div><b>Fra:</b> ${AVSENDER.navn} &lt;${AVSENDER.adresse}&gt;</div><div><b>Til:</b> ${PERSON.epost}</div><div><b>Emne:</b> ${EMNE}</div></div>`
  await side.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0">${hode}${e.html}</body>`)
  const hoyde = await side.evaluate(() => document.body.scrollHeight)
  await side.setViewportSize({ width: 560, height: Math.min(hoyde, 1200) })
  await bilde(side, navn)
  await side.context().close()
}

async function main(): Promise<void> {
  const s = await startLokalDatabase()
  const funksjoner = await startFunksjoner(s)
  const miljo = await apneTestmiljo()
  const nokkelurl = miljo.url.replace('127.0.0.1', 'localhost')
  const pcurl = miljo.url.replace('localhost', '127.0.0.1')
  const modusFor = lesModus(s)
  const [paaFor, mobilFor] = lokalSql(s, 'select paa, mobilinnlogging from intern.tilgangsnokkel_pilot').split('|').map((v) => v === 't')
  const aktor = lokalSql(s, `select id from public.profiles where username = '${BRUKERNAVN}'`)
  try {
    settModus(s, 'overgang')
    settBrytere(s, true, true)

    // Testo Testesen, en vanlig medarbeider i et fagmiljø, uten nøkler.
    const fagmiljo = lokalSql(s, `select id from public.fagmiljoer where navn = 'OUS Klinisk farmakologi'`)
    let testo = lokalSql(s, `select id from public.profiles where username = '${PERSON.brukernavn}'`)
    if (!testo) testo = await nyKonto(s, aktor, PERSON.brukernavn, PERSON.epost, fagmiljo)
    lokalSql(s, `update public.profiles set first_name = '${PERSON.fornavn}', last_name = '${PERSON.etternavn}' where id = '${testo}'; delete from auth.webauthn_credentials where user_id = '${testo}'; delete from auth.sessions where user_id = '${testo}';`)
    if (lokalSql(s, `select intern.kan_bruke_tilgangsnokler('${testo}')`) !== 't')
      lokalSql(s, `insert into public.systemroller (bruker_id, rolle, tildelt_av) values ('${testo}', 'systemarkitekt', '${aktor}') on conflict do nothing`)

    const tilFunksjonene = async (side: Pw) => {
      await side.route('**/functions/v1/**', async (rute: Pw) => {
        const navn = new URL(rute.request().url()).pathname.split('/').pop()
        await rute.fulfill({ response: await rute.fetch({ url: `${funksjoner.adresse}/${navn}` }) })
      })
    }
    const apne = async (valg: Record<string, unknown>, adresse: string, medRing: boolean) => {
      const side = await miljo.tomside(valg)
      if (medRing) await nokkelring(side)
      await tilFunksjonene(side)
      await side.goto(adresse, { waitUntil: 'networkidle' })
      return side
    }
    const ventInnlogget = (side: Pw) =>
      side.waitForFunction(() => !document.querySelector('input[name=email], input[name="one-time-code"], input[name=username], .mobilinnlogging'), null, { timeout: 30_000 })
    const rolig = async (side: Pw) => {
      await side.waitForLoadState('networkidle').catch(() => undefined)
      await vent(1200)
    }

    /** Innlogging med engangskode, med bilder underveis. Innloggingen holdes igjen til koden er avbildet. */
    let sisteKode = 0
    const medKode = async (side: Pw, del: string, { epostnavn, husk = false, utsnitt }: { epostnavn?: string; husk?: boolean; utsnitt?: boolean } = {}) => {
      await side.getByLabel('E-postadresse').waitFor()
      await bilde(side, `${del}-1-innlogging`, utsnitt)
      await side.getByLabel('E-postadresse').fill(PERSON.epost)
      if (husk) await side.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }).check()
      await bilde(side, `${del}-2-epost`, utsnitt)
      const pause = sisteKode + KODEPAUSE_MS - Date.now()
      if (pause > 0) await vent(pause)
      const start = Date.now()
      await side.getByRole('button', { name: 'Send engangskode' }).click()
      const e = await ventPaaKode(s, PERSON.epost, start)
      sisteKode = start
      await side.getByLabel('Engangskode').waitFor()
      await bilde(side, `${del}-3-kodefelt`, utsnitt)
      if (epostnavn) await epostbilde(miljo, e, epostnavn)
      let slipp = () => {}
      const holdt = new Promise<void>((ok) => (slipp = ok))
      await side.route('**/auth/v1/verify**', async (rute: Pw) => {
        await holdt
        await rute.fallback()
      })
      await side.getByLabel('Engangskode').fill(e.kode)
      await bilde(side, `${del}-4-kode`, utsnitt)
      slipp()
      await ventInnlogget(side)
      await side.unroute('**/auth/v1/verify**')
      await rolig(side)
      await bilde(side, `${del}-5-innlogget`)
    }
    const apnePanel = async (side: Pw, del: string) => {
      await side.getByRole('button', { name: /^Kontoen din/ }).click()
      await vent(500)
      await bilde(side, `${del}-1-kontomeny`)
      await side.getByRole('button', { name: 'Endre navn, stilling og profilbilde' }).click()
      const panel = side.getByRole('dialog')
      await panel.waitFor()
      return panel
    }

    // Del 1: PC-en, første innlogging med engangskode.
    const pc = await apne(PC, pcurl, false)
    await medKode(pc, 'del1', { epostnavn: 'del1-epost', utsnitt: true })

    // Del 2: mobilen, med koden fra e-posten på PC-en.
    const mobil = await apne(MOBIL, nokkelurl, true)
    await medKode(mobil, 'del2', { husk: true })

    // Del 3: tilgangsnøkkel på mobilen.
    {
      const panel = await apnePanel(mobil, 'del3')
      const overskrift = panel.getByRole('heading', { name: 'Tilgangsnøkler' })
      await overskrift.scrollIntoViewIfNeeded()
      await bilde(mobil, 'del3-2-nokler')
      await panel.getByRole('button', { name: 'Legg til tilgangsnøkkel' }).click()
      await panel.getByLabel('Navn på nøkkelen').waitFor({ timeout: 20_000 })
      await bilde(mobil, 'del3-3-navn')
      await panel.getByLabel('Navn på nøkkelen').fill('Mobilen min')
      await panel.getByRole('button', { name: 'Lagre navnet' }).click()
      await panel.getByText('Navnet er lagret.').waitFor()
      await bilde(mobil, 'del3-4-lagret')
      await mobil.keyboard.press('Escape')
      await rolig(mobil)
    }

    // Neste gang på mobilen: logg inn med tilgangsnøkkelen.
    {
      await mobil.getByRole('button', { name: /^Kontoen din/ }).click()
      await mobil.getByRole('button', { name: 'Logg ut' }).click()
      await mobil.getByLabel('E-postadresse').waitFor({ timeout: 30_000 })
      await rolig(mobil)
      await bilde(mobil, 'del3-5-logg-inn-med-nokkel')
      await mobil.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }).click()
      await ventInnlogget(mobil)
      await rolig(mobil)
    }

    // Del 4: PC-en logges inn med mobilen.
    const pc2 = await apne(PC, pcurl, false)
    await pc2.getByRole('button', { name: 'Logg inn med mobilen' }).waitFor()
    await bilde(pc2, 'del4-1-innlogging', true)
    await pc2.getByRole('button', { name: 'Logg inn med mobilen' }).click()
    const etikett: string = await pc2.getByRole('img', { name: /QR-kode for innlogging med mobilen/ }).getAttribute('aria-label', { timeout: 20_000 })
    const kode = /Koden er ([A-Z0-9]{3}) ([A-Z0-9]{3})/.exec(etikett)!.slice(1).join('')
    await rolig(pc2)
    await bilde(pc2, 'del4-2-qr', true)
    await mobil.goto(`${nokkelurl}/?mobilinnlogging=${kode}`, { waitUntil: 'networkidle' })
    const vindu = mobil.getByRole('dialog', { name: 'Logge inn på PC-en?' })
    await vindu.waitFor({ timeout: 20_000 })
    await bilde(mobil, 'del4-3-godkjenn')
    await vindu.getByRole('button', { name: 'Godkjenn med tilgangsnøkkel' }).click()
    await vindu.getByText('Godkjent. PC-en logger inn nå.').waitFor({ timeout: 30_000 })
    await bilde(mobil, 'del4-4-godkjent')
    await vindu.getByRole('button', { name: 'Lukk', exact: true }).click()
    await ventInnlogget(pc2)
    await rolig(pc2)
    await bilde(pc2, 'del4-5-innlogget')

    // Uten kamera: koden for hånd under Tilgangsnøkler.
    const pc3 = await apne(PC, pcurl, false)
    await pc3.getByRole('button', { name: 'Logg inn med mobilen' }).click()
    const etikett3: string = await pc3.getByRole('img', { name: /QR-kode for innlogging med mobilen/ }).getAttribute('aria-label', { timeout: 20_000 })
    const kode3 = /Koden er ([A-Z0-9]{3}) ([A-Z0-9]{3})/.exec(etikett3)!.slice(1).join(' ')
    {
      await mobil.getByRole('button', { name: /^Kontoen din/ }).click()
      await mobil.getByRole('button', { name: 'Endre navn, stilling og profilbilde' }).click()
      const panel = mobil.getByRole('dialog')
      const felt = panel.getByLabel('Koden på PC-skjermen')
      await felt.scrollIntoViewIfNeeded()
      await felt.fill(kode3)
      await bilde(mobil, 'del4-6-for-hand')
    }
    const pdf = join(MAPPE, 'innloggingsguide.pdf')
    await lagGuidePdf(await miljo.tomside(), GUIDE, MAPPE, pdf)
    logg(`PDF: ${pdf}`)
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
