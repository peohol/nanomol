/**
 * Nettleserkontrollen av kalenderens varsler (P6, #640, docs/personal.md §8.9
 * og docs/enhetsvarsler.md) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med de syntetiske kontoene `qa-admin` (som «Vis som» Alma Berg i Sandkasse)
 * og `qa-kal-bo`, og bare de syntetiske medarbeiderne:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/kalendervarslernettleser.ts
 *
 * Push-tjenesten og Edge-funksjonen etterlignes som i chatvarslene
 * (`pushhjelp.ts`); varselet leveres til tjenestearbeideren gjennom DevTools.
 * Det som står igjen for fysiske enheter (K-VAR-4), er levering gjennom en
 * ekte push-tjeneste og visningen på låseskjermen.
 *
 * - K1 påslag i «Mine vakter»: abonnementet lagres for kontoen, påminnelsen
 *   for Vakt 1 lagres og planlegges for den publiserte vakten;
 * - K2 to faner: de samme valgene i begge, og av i den ene står av i den
 *   andre uten ny lasting (og på igjen);
 * - K3 varselet er nøytralt, og et trykk åpner dagen i Sandkasse, med tilbud
 *   om bytte når brukeren arbeider i et annet fagmiljø;
 * - K4 utlogging mens slettingen hos serveren holdes forbi fristen:
 *   abonnementet er avsluttet på enheten med en gang (push-tjenesten leverer
 *   ikke lenger til det gamle endepunktet), raden står til slettingen kommer
 *   frem, og den nye kontoen ser av i begge faner og slår på et eget
 *   abonnement imens; etterpå er bare den gamle raden borte;
 * - K5 av når nettleseren ikke svarer på avslutningen: tjenestearbeideren
 *   avregistreres og tar abonnementet med seg;
 * - K6 avviser nettleseren både avslutningen og avregistreringen, sier
 *   bryteren fra og står på, og av virker når nettleseren svarer igjen;
 * - K7 på og utlogging: ingen abonnementer igjen.
 */
import { randomBytes } from 'node:crypto'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, krev, logg, punkt, rapport, SANDKASSE, sikreMedlem, sikreSandkasse, STANDARD, tilAdressen, type Side } from './personalhjelp'
import { AVVIS, falskPushtjeneste, HOLD, levertTil, nokkeltjeneste } from './pushhjelp'
import { apneTestmiljo } from './testmiljo'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
const boPassord = randomBytes(18).toString('base64url')
const boId = await sikreTestkonto(s, 'qa-kal-bo', boPassord, ['Bo', 'Prøvesen'])
sikreMedlem(s, boId, sandkasse)
// Personal for alle medlemmene av Sandkasse mens kontrollen kjører (ellers bare for systemarkitekter), som qa-admin.
const somAdmin = (q: string) => lokalSql(s, `begin; select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true); ${q}; commit;`)
const personalFor = lokalSql(s, `select intern.funksjonstilstand('personal', '${sandkasse}')`)
const settPersonal = (tilstand: string) =>
  somAdmin(`select public.sett_funksjonsbryter('personal', '${sandkasse}', '${tilstand}', 'QA: kalenderens varsler for to syntetiske kontoer')`)
if (personalFor !== 'på') settPersonal('på')

const sql = (q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
const verdi = (q: string) => lokalSql(s, q)
const ALMA = 'Alma Berg'
const alma = verdi(`select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${ALMA}'`)
const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
const begge = `('${adminId}', '${boId}')`
const abonnementer = (bruker: string) => verdi(`select coalesce(string_agg(endepunkt, ' '), '') from public.pushabonnementer where bruker_id = '${bruker}'`)

function rydd() {
  sql(`delete from public.pushabonnementer where bruker_id in ${begge}`)
  sql(`delete from personal.paaminnelser where bruker_id in ${begge}`)
  sql(`delete from public.enhetsvarselvalg where bruker_id in ${begge}`)
  sql(`delete from intern.enhetsvarsler where bruker_id in ${begge}`)
  sql(`delete from personal.kladder where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${I_DAG}'`)
  glemVisSom(s, adminId)
}
rydd()
// Alma har Vakt 1 tirsdag neste uke i den publiserte planen, og qa-admin ser kalenderen som henne.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(TIR, 14)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
sql(
  `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select '${sandkasse}', '${alma}', '${TIR}', 'vakt1', (personal.oppsett_for('${sandkasse}', '${TIR}')).versjon`,
)
sql(`insert into personal.vis_som (bruker_id, fagmiljo_id, rolle, medarbeider_id) values ('${adminId}', '${sandkasse}', 'reader', '${alma}')`)
logg(`Sandkasse ${sandkasse}, Alma har Vakt 1 ${TIR}`)

const MINE = '#/kalender/mine'
const varsler = (side: Side) => side.locator('section.kalendervarsler')
const enheten = (side: Side) => varsler(side).getByRole('switch', { name: /Varsler på denne enheten/ })
const formalet = (side: Side) => varsler(side).getByRole('switch', { name: /Påminnelser om vakter og oppgaver/ })
const paa = async (side: Side) => (await enheten(side).getAttribute('aria-checked')) === 'true' || (await enheten(side).isChecked())

async function tilMineVakter(side: Side, fagmiljo: string) {
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await side.locator('.forside__tittel').first().innerText()) !== fagmiljo) await byttFagmiljo(side, fagmiljo)
  await tilAdressen(side, MINE)
  await enheten(side).waitFor({ timeout: 30_000 })
}
async function slaa(side: Side, pa: boolean) {
  await enheten(side).click({ force: true })
  await innen(20_000, pa ? 'på' : 'av', async () => (await paa(side)) === pa && !(await enheten(side).isDisabled()))
  const feil = await varsler(side).locator('.skjemafeil').allInnerTexts()
  krev(feil.length === 0, `feil: ${feil.join(' | ')}`)
}
async function loggUt(side: Side) {
  await side.goto(`${miljo.url}/#/`)
  for (let i = 0; i < 3 && (await side.getByRole('dialog').count()) > 0; i++) await side.keyboard.press('Escape')
  await side.getByRole('button', { name: /^Kontoen din/ }).click({ timeout: 30_000 })
  await side.getByRole('button', { name: /Logg ut/ }).click()
  await side.locator('input[name=username]').waitFor({ timeout: 30_000 })
}
async function loggInn(side: Side, brukernavn: string, passord: string) {
  await side.locator('input[name=username]').waitFor({ timeout: 30_000 })
  await side.fill('input[name=username]', brukernavn)
  await side.fill('input[name=password]', passord)
  await side.click('button:has-text("Logg inn")')
  await side.waitForSelector('input[name=username]', { state: 'detached', timeout: 30_000 })
}

// Det hodeløse skallet svarer «denied» på varsler, uansett tillatelse.
const miljo = await apneTestmiljo({ helChromium: true })
try {
  const en: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1300, height: 900 } })
  const kontekst = en.context()
  await kontekst.grantPermissions(['notifications'])
  await nokkeltjeneste(kontekst)
  await falskPushtjeneste(kontekst)
  await en.reload()
  const konsoll: string[] = []
  en.on('pageerror', (e: Error) => konsoll.push(e.message))
  let to: Side = null
  /** Et punkt med bilder av begge faner når det feiler. */
  const kpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
    punkt(kode, async () => {
      try {
        return await arbeid()
      } catch (e) {
        const navn = kode.split(' ')[0]
        for (const [i, side] of [en, to].entries()) if (side && !side.isClosed()) await bilde(side, `feil-${navn}-fane-${i + 1}`)
        throw e
      }
    })

  await kpunkt('K1 påslag i «Mine vakter»: abonnementet og påminnelsen lagres og planlegges for den publiserte vakten', async () => {
    await tilMineVakter(en, SANDKASSE)
    krev(!(await paa(en)), 'står på før noe er valgt')
    await slaa(en, true)
    krev(abonnementer(adminId) !== '', 'ingen rad hos serveren')
    if (!(await formalet(en).isChecked())) await formalet(en).click({ force: true })
    await innen(15_000, 'formålet på', () => formalet(en).isChecked())
    const vakt1 = varsler(en).getByRole('group', { name: 'Vakt 1' })
    await vakt1.getByRole('button', { name: 'Legg til påminnelse' }).click()
    await innen(15_000, 'påminnelsen lagret', async () => verdi(`select count(*) from personal.paaminnelser where bruker_id = '${adminId}' and status_id = 'vakt1'`) === '1')
    await innen(15_000, 'planlagt', async () => verdi(`select count(*) from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null`) !== '0')
    await varsler(en).scrollIntoViewIfNeeded()
    await bilde(en, 'k1-mine-vakter-pa')
    return abonnementer(adminId).split('/').at(-1)
  })

  await kpunkt('K2 to faner: de samme valgene i begge, og av i den ene står av i den andre uten ny lasting', async () => {
    to = await kontekst.newPage()
    await tilMineVakter(to, SANDKASSE)
    krev(await paa(to), 'fane 2 viser av')
    await innen(15_000, 'påminnelsen i fane 2', async () => (await varsler(to).getByRole('group', { name: 'Vakt 1' }).locator('li').count()) === 1)
    await slaa(to, false)
    await innen(10_000, 'fane 1 viser av', async () => !(await paa(en)))
    krev(abonnementer(adminId) === '', `rader igjen: ${abonnementer(adminId)}`)
    await slaa(en, true)
    await innen(10_000, 'fane 2 viser på', () => paa(to))
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k2-fane-2')
  })

  await kpunkt('K3 varselet er nøytralt, og et trykk åpner dagen i Sandkasse etter tilbudet om bytte', async () => {
    const rad = JSON.parse(
      verdi(
        `select json_build_object('tittel', tittel, 'tekst', tekst, 'sti', sti, 'merke', merke)::text from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null order by kl limit 1`,
      ),
    ) as { tittel: string; tekst: string; sti: string; merke: string }
    krev(rad.sti === `#/kalender/dag/${TIR}/${sandkasse}`, `adressen ${rad.sti}`)
    krev(!/Vakt|Alma|Berg/.test(`${rad.tittel} ${rad.tekst}`), `teksten sier for mye: ${rad.tittel}: ${rad.tekst}`)
    const cdp = await kontekst.newCDPSession(en)
    const registreringer: { registrationId: string; scopeURL: string }[] = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (h: { registrations: { registrationId: string; scopeURL: string }[] }) => registreringer.push(...h.registrations))
    await cdp.send('ServiceWorker.enable')
    await innen(10_000, 'registreringen', async () => registreringer.some((r) => r.scopeURL.startsWith(miljo.url)))
    const registrering = registreringer.find((r) => r.scopeURL.startsWith(miljo.url))!
    const arbeider = () => kontekst.serviceWorkers().find((w: Side) => w.url().endsWith('/chatvarsler.js'))
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(miljo.url).origin, registrationId: registrering.registrationId, data: JSON.stringify(rad) })
    const vist = async () =>
      (await arbeider().evaluate(async () => {
        const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
        return (await r.getNotifications()).map((n) => ({ tittel: n.title, tekst: n.body, sti: (n.data as { sti?: string })?.sti }))
      })) as { tittel: string; tekst: string; sti: string }[]
    await innen(5_000, 'varselet', async () => (await vist()).length > 0)
    const [v] = await vist()
    krev(v!.sti === rad.sti && v!.tittel === rad.tittel && v!.tekst === rad.tekst, JSON.stringify(v))
    // Brukeren arbeider i et annet fagmiljø når varselet trykkes på.
    await to.close()
    await byttFagmiljo(en, STANDARD)
    await arbeider()
      .evaluate((sti: string) => (globalThis as unknown as { apne: (s: string) => Promise<unknown> }).apne(sti), rad.sti)
      .catch(() => undefined)
    await innen(10_000, 'adressen', async () => (await en.evaluate(() => location.hash)) === rad.sti)
    const bytte = en.getByRole('button', { name: `Bytt til ${SANDKASSE}` })
    await bytte.waitFor({ timeout: 15_000 })
    const ingress = await en.locator('.gruppeside__ingress').innerText()
    krev(ingress.includes(`du arbeider nå i ${STANDARD}`), ingress)
    await bilde(en, 'k3-tilbud-om-bytte')
    await bytte.click()
    await innen(20_000, 'dagen i Sandkasse', async () => (await en.locator('.dagvisning').count()) > 0)
    await bilde(en, 'k3-dagen')
    return `«${v!.tittel}: ${v!.tekst}» → ${rad.sti.replace(sandkasse, '<Sandkasse>')}`
  })

  /** Setter `nokkel` i det lokale lageret (felles for fanene), eller fjerner den. */
  const lagret = (nokkel: string, pa: boolean) => en.evaluate(([n, p]: [string, boolean]) => (p ? localStorage.setItem(n, '1') : localStorage.removeItem(n)), [nokkel, pa])
  const tjenestearbeidere = (side: Side) => side.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) as Promise<number>

  await kpunkt('K4 utlogging mens slettingen hos serveren holdes forbi fristen: avsluttet på enheten med en gang, og den nye kontoen slipper til', async () => {
    const gammelt = abonnementer(adminId)
    krev(gammelt !== '' && (await levertTil(en)) === gammelt, `qa-admin har ikke varsler på: ${gammelt}`)
    const SLETT = '**/rest/v1/rpc/slett_pushabonnement'
    let slipp: () => void = () => undefined
    const holdt = new Promise<void>((ok) => (slipp = ok))
    let sendt = 0
    await kontekst.route(SLETT, async (route: Side) => {
      sendt++
      await holdt
      await route.continue()
    })
    await loggUt(en)
    krev(sendt === 1, `slettinger sendt før utloggingen: ${sendt}`)
    krev((await levertTil(en)) === null, 'abonnementet står på enheten etter utloggingen')
    krev(abonnementer(adminId) === gammelt, 'slettingen kom frem før den ble sluppet')
    await loggInn(en, 'qa-kal-bo', boPassord)
    to = await kontekst.newPage()
    await tilMineVakter(en, SANDKASSE)
    await tilMineVakter(to, SANDKASSE)
    for (const side of [en, to]) krev(!(await paa(side)), 'den nye kontoen ser på')
    // Påslaget for den nye kontoen venter ikke på slettingen til den gamle.
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    const nytt = abonnementer(boId)
    krev(nytt !== '' && nytt !== gammelt, `qa-kal-bo: ${nytt}`)
    krev(abonnementer(adminId) === gammelt, 'den gamle raden er borte før slettingen ble sluppet')
    krev((await levertTil(en)) === nytt, 'push-tjenesten leverer til et annet endepunkt enn det nye')
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k4-ny-konto-mens-slettingen-venter')
    slipp()
    await innen(15_000, 'den gamle raden slettet', async () => abonnementer(adminId) === '')
    krev(abonnementer(boId) === nytt, `qa-kal-bo etter slettingen: ${abonnementer(boId)}`)
    await kontekst.unroute(SLETT)
    return `${gammelt.split('/').at(-1)} (slettet etter fristen) → ${nytt.split('/').at(-1)}`
  })

  await kpunkt('K5 av når nettleseren ikke svarer på avslutningen: tjenestearbeideren avregistreres og tar abonnementet med seg', async () => {
    krev((await tjenestearbeidere(en)) === 1, 'ingen tjenestearbeider før')
    await lagret(HOLD, true)
    const start = Date.now()
    await slaa(en, false)
    const tid = Date.now() - start
    krev((await levertTil(en)) === null, 'abonnementet står')
    krev((await tjenestearbeidere(en)) === 0, 'tjenestearbeideren står')
    krev(abonnementer(boId) === '', `rader igjen: ${abonnementer(boId)}`)
    await innen(10_000, 'fane 2 viser av', async () => !(await paa(to)))
    await lagret(HOLD, false)
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    krev(abonnementer(boId) !== '', 'ingen rad etter påslaget')
    return `av etter ${(tid / 1000).toFixed(1)} s`
  })

  await kpunkt('K6 avviser nettleseren både avslutningen og avregistreringen, sier bryteren fra og står på', async () => {
    const endepunkt = await levertTil(en)
    await lagret(AVVIS, true)
    await enheten(en).click({ force: true })
    const feiltekst = async () => (await varsler(en).locator('.skjemafeil').allInnerTexts()).join(' ')
    await innen(15_000, 'feilen', async () => (await feiltekst()).includes('avsluttet ikke'))
    await innen(5_000, 'ferdig', async () => !(await enheten(en).isDisabled()))
    krev(await paa(en), 'bryteren står av mens enheten fortsatt kan få varsler')
    krev(await paa(to), 'fane 2 viser av')
    krev((await levertTil(en)) === endepunkt, 'abonnementet er borte')
    await varsler(en).scrollIntoViewIfNeeded()
    await bilde(en, 'k6-nettleseren-avviser')
    const vist = await feiltekst()
    await lagret(AVVIS, false)
    await slaa(en, false)
    await innen(10_000, 'fane 2 viser av', async () => !(await paa(to)))
    krev((await levertTil(en)) === null, 'abonnementet står etter av')
    return vist
  })

  await kpunkt('K7 på og utlogging: ingen abonnementer igjen', async () => {
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    await loggUt(to)
    await innen(10_000, 'ingen rader', async () => verdi(`select count(*) from public.pushabonnementer where bruker_id in ${begge}`) === '0')
    krev((await levertTil(en)) === null, 'abonnementet står etter utloggingen')
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })
} finally {
  rydd()
  if (personalFor !== 'på') settPersonal(personalFor)
  await miljo.avslutt()
  rapport()
}
