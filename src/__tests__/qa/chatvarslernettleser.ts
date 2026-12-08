/**
 * Nettleserkontrollen av varslene om nye chatmeldinger (docs/chatvarsler.md)
 * i det lokale testmiljøet (docs/qa-testmiljo.md), med de syntetiske kontoene
 * `qa-chat-ada` og `qa-chat-bo`:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/chatvarslernettleser.ts
 *
 * Det lokale miljøet har ingen Edge-funksjoner, så kallene til `chatvarsel`
 * besvares i nettleseren med en nøkkel laget her. Push-tjenesten nås ikke
 * herfra: abonnementet hos den lages i nettleseren av skriptet, og varselet
 * leveres rett til tjenestearbeideren gjennom DevTools, slik nettleseren gjør
 * når det kommer fra push-tjenesten. Krypteringen og sendingen er prøvd i
 * `chatvarsler.test.ts` og `chatvarsler.webpush.test.ts`.
 *
 * Punktene: bryteren står av i varselinnstillingene (bjella → ⚙), med
 * «Chatmeldinger» under, og veien dit fra Innstillinger → Chat; å slå på lagrer
 * abonnementet; en ny direktemelding legges i køen og gir varsel til Ada; hver
 * push viser et varsel, også mens appen er i bruk; med enheten bundet til Ada
 * sier det hva det gjelder («Bo har sendt deg en melding.»), også med appen
 * lukket, og trykk åpner samtalen i vinduet som er åpent; mobil og mørkt tema;
 * utlogging sletter abonnementet og bindingen, og et varsel som likevel kommer,
 * viser bare den faste teksten (#805).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { internAuthAdresse } from '@delt/brukernavn'
import { chatvarselinnhold } from '@delt/chatvarsel'
import { FAST_VARSEL, tilEnheten } from '@delt/enhetsvarsel'
import { lokalSql, sikreTestkonto, slaPaFunksjoner, startLokalDatabase, type Status } from './lokalmiljo'
import { falskPushtjeneste, nokkeltjeneste } from './pushhjelp'
import { apneTestmiljo } from './testmiljo'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Side = any
const logg = (t: string) => console.log(`[chatvarsler] ${t}`)
const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

async function klient(s: Status, brukernavn: string, passord: string): Promise<SupabaseClient> {
  const k = createClient(s.API_URL, s.PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error } = await k.auth.signInWithPassword({ email: internAuthAdresse(brukernavn), password: passord })
  if (error) throw error
  return k
}
async function rpc<T>(k: SupabaseClient, navn: string, a: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await k.rpc(navn, a)
  if (error) throw new Error(`${navn}: ${error.message}`)
  return data as T
}

const utfall: { punkt: string; ok: boolean; merknad: string }[] = []
const mappe = process.env.QA_SKJERMBILDER
if (mappe) mkdirSync(mappe, { recursive: true })
async function bilde(side: Side, navn: string) {
  if (mappe) await side.screenshot({ path: join(mappe, `${navn}.png`) }).catch(() => undefined)
}
async function punkt(kode: string, arbeid: () => Promise<string | void>) {
  logg(kode)
  try {
    const m = (await arbeid()) ?? ''
    utfall.push({ punkt: kode, ok: true, merknad: m })
    logg(`  ok ${m}`)
  } catch (e) {
    const m = e instanceof Error ? e.message.split('\n')[0]! : String(e)
    utfall.push({ punkt: kode, ok: false, merknad: m })
    logg(`  FEIL ${m}`)
  }
}
function krev(b: unknown, hva: string): asserts b {
  if (!b) throw new Error(hva)
}
async function innen(ms: number, hva: string, sjekk: () => Promise<boolean>) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await sjekk().catch(() => false)) return Date.now() - start
    await vent(250)
  }
  throw new Error(`Ikke innen ${ms / 1000} s: ${hva}`)
}

const s = await startLokalDatabase()
const pw = { ada: randomBytes(18).toString('base64url'), bo: randomBytes(18).toString('base64url') }
const adaId = await sikreTestkonto(s, 'qa-chat-ada', pw.ada, ['Ada', 'Testesen'])
const boId = await sikreTestkonto(s, 'qa-chat-bo', pw.bo, ['Bo', 'Prøvesen'])
const begge = `('${adaId}', '${boId}')`
lokalSql(s, `delete from public.pushabonnementer where bruker_id in ${begge}; delete from intern.chatvarselko where avsender in ${begge};
  delete from public.direktemelding_blokkeringer where blokkerer in ${begge};
  delete from public.direktesamtaler where bruker_lav in ${begge} and bruker_hoy in ${begge};`)
const tilbakestillBrytere = slaPaFunksjoner(s, 'gruppechat_aktivert', 'direktemeldinger_aktivert')

// Det hodeløse skallet svarer «denied» på varsler, uansett tillatelse.
const miljo = await apneTestmiljo({ helChromium: true })
try {
  const adaK = await klient(s, 'qa-chat-ada', pw.ada)
  const boK = await klient(s, 'qa-chat-bo', pw.bo)
  for (const k of [adaK, boK]) await rpc(k, 'sett_chatvalg', { tillat: true, vis_aktiv: null })
  const samtale = await rpc<string>(adaK, 'aapne_direktesamtale', { mottaker: boId })

  let ada: Side = await miljo.brukerside('qa-chat-ada', pw.ada, { viewport: { width: 1440, height: 900 } })
  const kontekst = ada.context()
  await kontekst.grantPermissions(['notifications'])
  const { kall } = await nokkeltjeneste(kontekst)
  await falskPushtjeneste(kontekst)
  await ada.reload()

  /** Varselinnstillingene, slik man kommer dit fra chatinnstillingene: Innstillinger → Chat → «Varselinnstillinger». */
  async function aapneVarselinnstillinger(side: Side) {
    await side.goto(`${miljo.url}/#/`)
    await side.getByRole('button', { name: /^Kontoen din/ }).click({ timeout: 30_000 })
    await side.getByRole('button', { name: 'Innstillinger' }).click()
    const innstillinger = side.getByRole('dialog', { name: 'Innstillinger' })
    await innstillinger.getByRole('tab', { name: 'Chat' }).click()
    await innstillinger.getByRole('button', { name: 'Varselinnstillinger' }).click()
    return side.getByRole('dialog', { name: 'Varselinnstillinger' })
  }
  const bryter = (vindu: Side) => vindu.getByRole('switch', { name: /Varsler på denne enheten/ })

  await punkt('V1 bryteren står av i varselinnstillingene, med «Chatmeldinger» på under', async () => {
    const vindu = await aapneVarselinnstillinger(ada)
    await bryter(vindu).waitFor({ timeout: 15_000 })
    await bilde(ada, '01-innstillinger-av-pc')
    krev(!(await bryter(vindu).isChecked()), 'står på')
    const tekst = await vindu.locator('.enhetsvarsler').textContent()
    krev(tekst?.includes('Ingen varsler på denne enheten.'), `forklaringen: ${tekst}`)
    krev(await vindu.getByRole('switch', { name: /Chatmeldinger/ }).isChecked(), '«Chatmeldinger» står ikke på')
  })

  await punkt('V2 å slå på registrerer tjenestearbeideren og lagrer abonnementet', async () => {
    const vindu = ada.getByRole('dialog', { name: 'Varselinnstillinger' })
    await bryter(vindu).click({ force: true })
    await innen(20_000, 'på eller feil', async () => (await bryter(vindu).isChecked()) || (await vindu.locator('.skjemafeil').count()) > 0)
    const feil = await vindu.locator('.skjemafeil').textContent().catch(() => null)
    krev(await bryter(vindu).isChecked(), `ikke på: ${feil ?? 'ukjent'}`)
    krev(kall.includes('nokkel'), 'hentet ikke nøkkelen')
    const rad = lokalSql(s, `select count(*) from public.pushabonnementer where bruker_id = '${adaId}'`)
    krev(rad === '1', `abonnementer: ${rad}`)
    await bilde(ada, '02-innstillinger-pa-pc')
    await ada.keyboard.press('Escape')
    return lokalSql(s, `select split_part(endepunkt, '/', 3) from public.pushabonnementer where bruker_id = '${adaId}'`)
  })

  await punkt('V3 en ny direktemelding legges i køen, databasen ber selv om utsendingen, og varselet til Ada har avsenderens navn, men ikke meldingsteksten', async () => {
    // Adressen og nøkkelen i Vault, slik produksjonen har dem; kallet går til en port ingen lytter på.
    lokalSql(s, `select vault.create_secret('http://127.0.0.1:9/chatvarsel-utsending', 'chatvarsel_adresse'), vault.create_secret('qa-nokkel', 'chatvarsel_utloser')`)
    const kallFor = Number(lokalSql(s, `select count(*) from net.http_request_queue`)) + Number(lokalSql(s, `select count(*) from net._http_response`))
    await rpc(boK, 'send_direktemelding', { samtale, klient_id: crypto.randomUUID(), tekst: 'Syntetisk hemmelig tekst' })
    krev(lokalSql(s, `select count(*) from intern.chatvarselko where avsender = '${boId}'`) === '1', 'ikke i køen')
    const kallEtter = Number(lokalSql(s, `select count(*) from net.http_request_queue`)) + Number(lokalSql(s, `select count(*) from net._http_response`))
    krev(kallEtter === kallFor + 1, `pg_net-kall: ${kallFor} → ${kallEtter}`)
    lokalSql(s, `delete from vault.secrets where name in ('chatvarsel_adresse', 'chatvarsel_utloser')`)
    // Som Edge-funksjonen, etter ventetiden.
    await vent(2000)
    const varsler = lokalSql(s, `select public.chatvarsel_hent()::text`)
    const lest = JSON.parse(varsler) as { slag: string; samtale: string; uleste: number; gruppenavn: string | null }[]
    krev(lest.length === 1 && lest[0]!.slag === 'direkte' && lest[0]!.samtale === samtale && lest[0]!.uleste === 1, varsler)
    krev(!varsler.includes('Syntetisk'), 'meldingsteksten i varselet')
    krev(varsler.includes(`"mottaker": "${adaId}"`) && varsler.includes('"first_name": "Bo"'), `mottakeren eller avsenderen mangler: ${varsler}`)
    krev(lokalSql(s, `select count(*) from intern.chatvarselko where avsender = '${boId}'`) === '0', 'køen ble ikke tømt')
    lokalSql(s, `select public.chatvarsel_kvitter('${JSON.stringify(lest.map((v) => ({ ...v, svar: 'sendt' })))}'::jsonb)`)
    krev(lokalSql(s, `select count(*) from intern.chatvarselutsendinger`) === '0', 'varselet står igjen etter at det er sendt')
  })

  // Varselet slik tjenestearbeideren får det fra push-tjenesten (dekryptert).
  const innhold = tilEnheten(
    chatvarselinnhold({ slag: 'direkte', samtale, gruppenavn: null, uleste: 1, avsendere: [{ id: boId, first_name: 'Bo', last_name: 'Prøvesen', username: 'qa-chat-bo' }] }),
    adaId,
  )
  const cdp = await kontekst.newCDPSession(ada)
  const registreringer: { registrationId: string; scopeURL: string }[] = []
  cdp.on('ServiceWorker.workerRegistrationUpdated', (h: { registrations: { registrationId: string; scopeURL: string }[] }) =>
    registreringer.push(...h.registrations),
  )
  await cdp.send('ServiceWorker.enable')
  await innen(10_000, 'registreringen', async () => registreringer.some((r) => r.scopeURL.startsWith(miljo.url)))
  const registrering = registreringer.find((r) => r.scopeURL.startsWith(miljo.url))!
  const lever = () =>
    cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(miljo.url).origin, registrationId: registrering.registrationId, data: JSON.stringify(innhold) })
  const arbeider = () => kontekst.serviceWorkers().find((w: Side) => w.url().endsWith('/chatvarsler.js'))
  const synlige = async () =>
    (await arbeider().evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      return (await r.getNotifications()).map((n) => ({ tittel: n.title, tekst: n.body, merke: n.tag, sti: (n.data as { sti?: string })?.sti }))
    })) as { tittel: string; tekst: string; merke: string; sti: string }[]

  await punkt('V4 hver push viser et varsel, også mens appen er i bruk (userVisibleOnly)', async () => {
    await ada.bringToFront()
    await lever()
    await innen(5_000, 'varselet', async () => (await synlige()).length > 0)
    await arbeider().evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      for (const n of await r.getNotifications()) n.close()
    })
  })

  const lukkAlle = () =>
    arbeider().evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      for (const n of await r.getNotifications()) n.close()
    })

  await punkt('V5 med appen lukket sier varselet hva det gjelder, uten meldingsteksten', async () => {
    const annen: Side = await kontekst.newPage()
    await annen.goto('about:blank')
    await ada.close()
    await annen.bringToFront()
    await lever()
    await innen(5_000, 'varselet', async () => (await synlige()).length > 0)
    const [v] = await synlige()
    krev(v!.tittel === FAST_VARSEL.tittel && v!.tekst === 'Bo har sendt deg en melding.', JSON.stringify(v))
    krev(v!.sti === `#/chat/direkte/${samtale}` && v!.merke === `chat:direkte:${samtale}`, JSON.stringify(v))
    krev(!JSON.stringify(v).includes('Syntetisk'), 'meldingsteksten i varselet')
    ada = await kontekst.newPage()
    await annen.close()
    return `«${v!.tittel}: ${v!.tekst}»`
  })

  await punkt('V6 trykk på varselet åpner samtalen i vinduet som er åpent', async () => {
    await lukkAlle()
    await ada.goto(`${miljo.url}/#/`)
    await ada.getByRole('button', { name: /^Kontoen din/ }).waitFor({ timeout: 30_000 })
    // Det tjenestearbeideren gjør ved et trykk; å gi fokus krever et ekte trykk og kan avvises her.
    await arbeider()
      .evaluate((data: unknown) => (globalThis as unknown as { apne: (d: unknown) => Promise<unknown> }).apne(data), {
        sti: innhold.informativt.sti,
        mottaker: adaId,
      })
      .catch(() => undefined)
    await innen(10_000, 'adressen', async () => (await ada.evaluate(() => location.hash)) === `#/chat/direkte/${samtale}`)
    await ada.getByRole('main', { name: 'Grupper og samtaler' }).waitFor({ timeout: 20_000 })
    await bilde(ada, '03-samtalen-apnet-pc')
  })

  await punkt('V7 mobil og mørkt tema', async () => {
    const mobil: Side = await miljo.brukerside('qa-chat-bo', pw.bo, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const vindu = await aapneVarselinnstillinger(mobil)
    await bryter(vindu).waitFor({ timeout: 15_000 })
    await bilde(mobil, '04-innstillinger-mobil')
    await mobil.emulateMedia({ colorScheme: 'dark' })
    await bilde(mobil, '05-innstillinger-mobil-moerkt')
  })

  await punkt('V8 utlogging sletter abonnementet', async () => {
    await ada.goto(`${miljo.url}/#/`)
    // Innstillingene fra V2 står fortsatt åpne under varselinnstillingene.
    for (let i = 0; i < 3 && (await ada.getByRole('dialog').count()) > 0; i++) await ada.keyboard.press('Escape')
    await ada.getByRole('button', { name: /^Kontoen din/ }).click({ timeout: 30_000 })
    await ada.getByRole('button', { name: /Logg ut/ }).click()
    await ada.locator('input[name=username]').waitFor({ timeout: 20_000 })
    const igjen = lokalSql(s, `select count(*) from public.pushabonnementer where bruker_id = '${adaId}'`)
    krev(igjen === '0', `abonnementer igjen: ${igjen}`)
  })

  await punkt('V9 etter utlogging viser et varsel som likevel kommer, bare den faste teksten og delen av appen', async () => {
    await lukkAlle()
    await lever()
    await innen(5_000, 'varselet', async () => (await synlige()).length > 0)
    const [v] = await synlige()
    krev(v!.tittel === FAST_VARSEL.tittel && v!.tekst === FAST_VARSEL.tekst && v!.sti === '#/chat' && v!.merke === FAST_VARSEL.merke, JSON.stringify(v))
    return `«${v!.tittel}: ${v!.tekst}»`
  })
} finally {
  lokalSql(s, `delete from public.pushabonnementer where bruker_id in ${begge}`)
  tilbakestillBrytere()
  await miljo.avslutt()
  console.log('\nRESULTAT')
  for (const u of utfall) console.log(`${u.ok ? 'OK  ' : 'FEIL'} ${u.punkt} ${u.merknad}`)
  process.exit(utfall.every((u) => u.ok) ? 0 : 1)
}
