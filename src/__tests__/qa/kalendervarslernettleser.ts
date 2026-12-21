/**
 * Nettleserkontrollen av kalenderens varsler (P6, #640, docs/personal.md §8.9
 * og docs/enhetsvarsler.md) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med de syntetiske kontoene `qa-admin` (som «Vis som» Alma Berg i Sandkasse)
 * og `qa-kal-bo`, og bare de syntetiske medarbeiderne:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/kalendervarslernettleser.ts
 *
 * Bryteren for enheten står i varselinnstillingene (bjella → ⚙); i «Mine
 * vakter» står bare kalenderens to brytere (#687). K2–K15 slår enheten av og
 * på i varselinnstillingene (`tilInnstillingene`).
 *
 * Push-tjenesten og Edge-funksjonen etterlignes som i chatvarslene
 * (`pushhjelp.ts`); varselet leveres til tjenestearbeideren gjennom DevTools.
 * Det som står igjen for fysiske enheter (K-VAR-4), er levering gjennom en
 * ekte push-tjeneste og visningen på låseskjermen.
 *
 * - K1 påslag i «Min plan» (#687): bryteren for påminnelsene slår på
 *   enheten og formålet (abonnementet lagres for kontoen), Vakt 1 står med
 *   skjoldet, og påminnelsen lagres på én rad og planlegges for den
 *   publiserte vakten;
 * - K2 to faner: de samme valgene i begge, og av for enheten i
 *   varselinnstillingene i den ene står av i «Min plan» i den andre uten ny
 *   lasting (og på igjen derfra);
 * - K3 med enheten bundet til mottakeren viser varselet Personals tekst
 *   (egen oppgave og dag etter #691, aldri navnet), og et trykk åpner dagen
 *   serveren sendte (i et annet fagmiljø med tilbud om å bytte); uten bindingen den faste teksten og bare Kalender (#805);
 * - K4 utlogging mens synkroniseringen i en ny fane (lagringen) og
 *   slettingen hos serveren holdes forbi fristen: abonnementet er avsluttet på
 *   enheten med en gang (push-tjenesten leverer ikke lenger til det gamle
 *   endepunktet), raden står til slettingen kommer frem, og den nye kontoen
 *   ser av i begge faner og slår på et eget abonnement etter høyst
 *   serverfristen; en sen lagring etterpå gir ikke noe abonnement på enheten,
 *   bare en rad for et avsluttet endepunkt, som serveren sletter når
 *   push-tjenesten sier at det er borte;
 * - K5 svarer ikke nettleseren på avslutningen, sier bryteren fra innen
 *   fristen og står på (tjenestearbeideren avregistreres ikke), og av virker
 *   når nettleseren svarer igjen;
 * - K6 avviser nettleseren avslutningen, sier bryteren fra og står på, og av
 *   virker når nettleseren svarer igjen;
 * - K7 på og utlogging: ingen abonnementer igjen;
 * - K8 utlogging når nettleseren avviser avslutningen og slettingen hos
 *   serveren holdes: varslene som vises, fjernes, og varselet viser innholdet
 *   før (enheten bundet til kontoen) og bare den faste teksten etter, mens
 *   abonnementet og raden står;
 *   innloggingssiden sier fra, og knappen der avslutter abonnementet når
 *   nettleseren svarer igjen;
 * - K9 tillatelsesdialogen i én fane holder ikke enheten: en annen konto
 *   logger inn og slår på imens, og dialogen endrer ingenting når den lukkes;
 * - K10 «Slå av varslene» fra en innloggingsside som står igjen i en annen
 *   fane, satt i kø bak påslaget til den nye kontoen, avslutter ikke det,
 *   heller ikke et nytt trykk etterpå;
 * - K11 oppdateringen fra versjonen på main (docs/chatvarsler.md,
 *   «Oppdateringen»): et abonnement laget av main, med eieren lagret slik main
 *   gjorde, og den gamle tjenestearbeideren aktiv med et varsel med innhold.
 *   Mens appen er lukket, viser den gamle arbeideren det serveren nå sender:
 *   bare den faste teksten, og (restvinduet) et varsel sendt før
 *   oppdateringen med innholdet. Når appen åpnes i to faner, beholdes
 *   abonnementet og eieren føres inn på nytt etter at serveren har bekreftet
 *   det; den nye arbeideren tar over mens fanene er åpne, fjerner alle
 *   varslene den gamle viste, og viser den faste teksten;
 * - K12 logikken fra main (`hjelp/framain/enhet.ts`) i en fane som ikke er
 *   lastet på nytt, samtidig med en ny: av og på der uten synkronisering
 *   imellom gir et nytt abonnement som den nye fanen bekrefter hos serveren
 *   og viser som på, også etter ny lasting;
 * - K13 etter et kontobytte tar et påslag i den gamle fanen for den forrige
 *   kontoen ikke abonnementet fra kontoen som er logget inn: de nye fanene
 *   gir det tilbake, og den forrige kontoen får ingen rad;
 * - K14 den kjente overgangsbegrensningen (docs/chatvarsler.md,
 *   «Oppdateringen»): et avslag i en gammel fane som ikke har fått med seg
 *   kontobyttet, avslutter abonnementet til kontoen som er logget inn; ingen
 *   annen konto får det, de nye fanene viser av, og det slås på igjen. Et OK
 *   her betyr at følgene er de beskrevne, ikke at kravet er oppfylt;
 * - K15 én innlogging i hele nettleseren: når en fane logger ut og en annen
 *   konto logger inn, følger en annen fane med uten ny lasting (samme
 *   klient og økt som på main, `src/auth/klient.ts` og `src/auth/okt.tsx`),
 *   så en fane bare viser en tidligere konto i den tiden det tar.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { buildSync } from 'esbuild'
import { oktKakenavn, tilgangstokenFra } from '../../auth/vegg'
import { EIERNOKKEL, TIDLIGERE_EIERNOKKEL } from '../../chatvarsler/enhet'
import { FAST_VARSEL, tilEnheten } from '@delt/enhetsvarsel'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, krev, logg, punkt, rapport, SANDKASSE, sikreMedlem, sikreSandkasse, STANDARD, tilAdressen, vent, type Side } from './personalhjelp'
import { ABONNEMENT, AVVIS, falskPushtjeneste, HOLD, levertTil, nokkeltjeneste } from './pushhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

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
// Sandkasse viser egen oppgave og dag (#691). Migrasjonen fører det inn når Sandkasse finnes; her lages den etter migrasjonene.
sql(`insert into personal.varselinnhold (fagmiljo_id, oppgave_og_dag, grunnlag) values ('${sandkasse}', true, 'QA: som migrasjonen for #691') on conflict (fagmiljo_id) do nothing`)
logg(`Sandkasse ${sandkasse}, Alma har Vakt 1 ${TIR}`)

const MINE = '#/personal/min-plan'
/** Varselinnstillingene (bjella → ⚙), med bryteren for enheten. */
const varsler = (side: Side) => side.getByRole('dialog', { name: 'Varselinnstillinger' })
const enheten = (side: Side) => varsler(side).getByRole('switch', { name: /Varsler på denne enheten/ })
/** Kalenderens varsler nederst i «Min plan». */
const mine = (side: Side) => side.locator('section.kalendervarsler')
const paaminnelsene = (side: Side) => mine(side).getByRole('switch', { name: 'Send meg påminnelser om vakter og oppgaver' })
/** Trykker på bryteren uten å gå via skjermposisjonen, så et trykk ikke går tapt når siden flytter seg mens den lastes. */
const trykk = (side: Side) => enheten(side).evaluate((e: HTMLInputElement) => e.click())
const paa = async (side: Side) => (await enheten(side).getAttribute('aria-checked')) === 'true' || (await enheten(side).isChecked())

async function tilMineVakter(side: Side, fagmiljo: string) {
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(side)) !== fagmiljo) await byttFagmiljo(side, fagmiljo)
  await tilAdressen(side, MINE)
  await paaminnelsene(side).waitFor({ timeout: 30_000 })
}
/** Åpner varselinnstillingene fra bjella, om de ikke alt er åpne. */
async function apneInnstillingene(side: Side) {
  if (!(await varsler(side).isVisible())) {
    const liste = side.getByRole('dialog', { name: 'Varsler' })
    if (!(await liste.isVisible())) await side.getByRole('button', { name: /^Varsler( \(\d+ uleste\))?$/ }).click({ timeout: 30_000 })
    await liste.getByRole('button', { name: 'Varselinnstillinger' }).click({ timeout: 15_000 })
  }
  await enheten(side).waitFor({ timeout: 30_000 })
}
/** «Min plan» i fagmiljøet, med varselinnstillingene åpne over. */
async function tilInnstillingene(side: Side, fagmiljo: string) {
  await tilMineVakter(side, fagmiljo)
  await apneInnstillingene(side)
}
/** Det siste appen skrev i konsollen (advarsler og feil), til feilmeldingene. */
const sidelogg: string[] = []
let sidenr = 0
const lyttPa = (side: Side) => {
  const nr = ++sidenr
  side.on('console', (m: Side) => {
    if (['warning', 'error'].includes(m.type())) sidelogg.push(`${nr}: ${m.text().slice(0, 300)}`)
  })
}
async function slaa(side: Side, pa: boolean) {
  await innen(15_000, 'bryteren klar', async () => !(await enheten(side).isDisabled()))
  await trykk(side)
  await innen(20_000, pa ? 'på' : 'av', async () => (await paa(side)) === pa && !(await enheten(side).isDisabled())).catch(async (e: Error) => {
    const lager = await side.evaluate((n: string[]) => n.map((k) => localStorage.getItem(k)), [EIERNOKKEL, TIDLIGERE_EIERNOKKEL, ABONNEMENT]).catch(() => null)
    const tilstand = { pa: await paa(side), sperret: await enheten(side).isDisabled(), feil: await varsler(side).locator('.skjemafeil').allInnerTexts(), lager, siden: sidelogg.slice(-8) }
    throw new Error(`${e.message} (${JSON.stringify(tilstand)})`)
  })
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
  kontekst.on('page', lyttPa)
  lyttPa(en)
  await kontekst.grantPermissions(['notifications'])
  await nokkeltjeneste(kontekst)
  await falskPushtjeneste(kontekst)
  await en.reload()
  const konsoll: string[] = []
  en.on('pageerror', (e: Error) => konsoll.push(e.message))
  let to: Side = null
  type Vist = { tittel: string; tekst: string; sti: string }
  /** Tjenestearbeideren for varslene i `k` (den siste nettleseren har startet). */
  const arbeider = (k: Side = kontekst) => k.serviceWorkers().filter((w: Side) => w.url().endsWith('/chatvarsler.js')).at(-1)
  /** Varslene tjenestearbeideren i `k` viser nå. */
  const visteVarsler = async (k: Side = kontekst) =>
    (await arbeider(k).evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      return (await r.getNotifications()).map((n) => ({ tittel: n.title, tekst: n.body, sti: (n.data as { sti?: string })?.sti }))
    })) as Vist[]
  /**
   * Leverer `data` til tjenestearbeideren gjennom DevTools, slik push-tjenesten ville gjort; gir varselet den viser.
   * Varslene som vises fra før, fjernes først, med mindre `behold` er satt.
   */
  async function vistEtterPush(side: Side, data: object, behold = false): Promise<Vist> {
    const k = side.context()
    const cdp = await k.newCDPSession(side)
    type Registrering = { registrationId: string; scopeURL: string; isDeleted: boolean }
    const registreringer: Registrering[] = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (h: { registrations: Registrering[] }) => registreringer.push(...h.registrations))
    await cdp.send('ServiceWorker.enable')
    const gjeldende = () => registreringer.filter((r) => r.scopeURL.startsWith(miljo.url)).at(-1)
    await innen(10_000, 'registreringen', async () => gjeldende()?.isDeleted === false)
    if (!behold)
      await arbeider(k).evaluate(async () => {
        const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
        for (const n of await r.getNotifications()) n.close()
      })
    const for_ = (await visteVarsler(k)).map((v) => JSON.stringify(v))
    /** Varselet som er kommet til (nettleseren gir dem ikke alltid i rekkefølgen de ble vist). */
    const nytt = async () => {
      const igjen = [...for_]
      return (await visteVarsler(k)).find((v) => {
        const i = igjen.indexOf(JSON.stringify(v))
        if (i < 0) return true
        igjen.splice(i, 1)
        return false
      })
    }
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(miljo.url).origin, registrationId: gjeldende()!.registrationId, data: JSON.stringify(data) })
    await innen(5_000, 'varselet', async () => (await nytt()) !== undefined)
    await cdp.detach()
    return (await nytt())!
  }
  /** Et punkt med bilder av begge faner når det feiler. */
  /** `QA_PUNKTER=K11` (eller flere, med komma) kjører bare de punktene. */
  const bare = process.env.QA_PUNKTER?.split(',')
  const kpunkt = async (kode: string, arbeid: () => Promise<string | void>) => {
    const navn = kode.split(' ')[0]!
    if (bare && !bare.includes(navn)) return
    await punkt(kode, async () => {
      try {
        return await arbeid()
      } catch (e) {
        for (const [i, side] of [en, to].entries()) if (side && !side.isClosed()) await bilde(side, `feil-${navn}-fane-${i + 1}`)
        throw e
      }
    })
  }

  await kpunkt('K1 påslag i «Min plan»: bryteren for påminnelsene slår på enheten og formålet, og påminnelsen står på én rad og planlegges', async () => {
    await tilMineVakter(en, SANDKASSE)
    const p = paaminnelsene(en)
    krev((await mine(en).getByRole('switch').count()) === 2, 'ikke to brytere i «Min plan»')
    krev((await mine(en).getByRole('switch', { name: /Varsler på denne enheten/ }).count()) === 0, 'egen bryter for enheten i «Min plan»')
    krev(!(await p.isChecked()), 'står på før noe er valgt')
    await innen(15_000, 'bryteren klar', async () => !(await p.isDisabled()))
    await p.evaluate((e: HTMLInputElement) => e.click())
    await innen(20_000, 'på', () => p.isChecked())
    krev(abonnementer(adminId) !== '', 'ingen rad hos serveren')
    const valgt = (formal: string) => verdi(`select coalesce((select pa::text from public.enhetsvarselvalg where bruker_id = '${adminId}' and formal = '${formal}'), '')`)
    krev(valgt('kalender') === 'true', 'påminnelsene er ikke valgt')
    krev(valgt('kalenderendring') !== 'true', 'endringsvarselet ble også slått på')
    const vakt1 = mine(en).getByRole('group', { name: 'Vakt 1' })
    // Ikonet kommer med statusene fra planen i fanen.
    await innen(15_000, 'Vakt 1 med ikonet', async () => (await vakt1.locator('legend .statusikon svg').count()) === 1)
    await vakt1.getByRole('button', { name: 'Legg til påminnelse' }).click()
    await innen(15_000, 'påminnelsen lagret', async () => verdi(`select count(*) from personal.paaminnelser where bruker_id = '${adminId}' and status_id = 'vakt1'`) === '1')
    await innen(15_000, 'planlagt', async () => verdi(`select count(*) from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null`) !== '0')
    // Én påminnelse er én rad: når, klokkeslettet og «Fjern» side om side, uten «kl.».
    const rad = vakt1.locator('li').first()
    const bokser = await Promise.all(['select', 'input[type=time]', 'button'].map(async (v) => (await rad.locator(v).boundingBox())!))
    const midt = bokser.map((b) => b.y + b.height / 2)
    krev(Math.max(...midt) - Math.min(...midt) < 4 && bokser[0]!.x < bokser[1]!.x && bokser[1]!.x < bokser[2]!.x, `ikke én rad: ${JSON.stringify(bokser)}`)
    krev(!(await rad.innerText()).includes('kl.'), 'raden har «kl.»')
    await mine(en).scrollIntoViewIfNeeded()
    await bilde(en, 'k1-mine-vakter-pa')
    await en.emulateMedia({ colorScheme: 'dark' })
    await vent(300)
    await bilde(en, 'k1-mine-vakter-pa-moerkt')
    await en.emulateMedia({ colorScheme: 'light' })
    return abonnementer(adminId).split('/').at(-1)
  })

  await kpunkt('K2 to faner: de samme valgene i begge, og av i den ene står av i den andre uten ny lasting', async () => {
    to = await kontekst.newPage()
    await tilInnstillingene(to, SANDKASSE)
    krev(await paa(to), 'fane 2 viser av')
    await innen(15_000, 'påminnelsen i fane 2', async () => (await varsler(to).getByRole('group', { name: 'Vakt 1' }).locator('li').count()) === 1)
    // Under bjella er raden som før, med «kl.» (bare «Min plan» har den kompakte raden).
    krev((await varsler(to).getByRole('group', { name: 'Vakt 1' }).locator('li label.paaminnelser__kl').innerText()).trim() === 'kl.', '«kl.» mangler under bjella')
    await slaa(to, false)
    await innen(10_000, 'fane 1 viser av', async () => !(await paaminnelsene(en).isChecked()))
    krev(abonnementer(adminId) === '', `rader igjen: ${abonnementer(adminId)}`)
    // På igjen fra «Min plan»: påminnelsene var fortsatt valgt, så bare enheten slås på.
    await innen(15_000, 'bryteren klar', async () => !(await paaminnelsene(en).isDisabled()))
    await paaminnelsene(en).evaluate((e: HTMLInputElement) => e.click())
    await innen(20_000, 'fane 1 viser på', () => paaminnelsene(en).isChecked())
    await innen(10_000, 'fane 2 viser på', () => paa(to))
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k2-fane-2')
  })

  const fast = (v: Vist) => v.tittel === FAST_VARSEL.tittel && v.tekst === FAST_VARSEL.tekst
  const synlige = async () => (await visteVarsler()).length

  await kpunkt('K3 varselet viser Personals tekst med egen oppgave og dag når enheten er bundet, ellers den faste teksten, og et trykk åpner dagen', async () => {
    const rad = JSON.parse(
      verdi(
        `select json_build_object('tittel', tittel, 'tekst', tekst, 'sti', sti, 'merke', merke)::text from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null order by kl limit 1`,
      ),
    ) as { tittel: string; tekst: string; sti: string; merke: string }
    // Serveren sender fortsatt dagen og fagmiljøet; tjenestearbeideren bruker bare delen av appen.
    krev(rad.sti === `#/kalender/dag/${TIR}/${sandkasse}`, `adressen ${rad.sti}`)
    krev(/^Vakt 1 /.test(rad.tittel) && /Trykk for å se dagen\.$/.test(rad.tekst), `teksten sier ikke vakten og dagen: ${rad.tittel}: ${rad.tekst}`)
    krev(!/Alma|Berg/.test(`${rad.tittel} ${rad.tekst}`), `teksten sier for mye: ${rad.tittel}: ${rad.tekst}`)
    // Uten innholdet for mottakeren (som fra en server før #805): den faste teksten og bare Kalender.
    const gammel = await vistEtterPush(en, rad)
    krev(fast(gammel) && gammel.sti === '#/kalender', JSON.stringify(gammel))
    // Til en annen konto enn den som er logget inn: det samme.
    const annen = await vistEtterPush(en, tilEnheten(rad, boId))
    krev(fast(annen) && annen.sti === '#/kalender', JSON.stringify(annen))
    // Enheten er bundet til mottakeren: Personals tekst og hele adressen.
    const v = await vistEtterPush(en, tilEnheten(rad, adminId))
    krev(v.tittel === rad.tittel && v.tekst === rad.tekst && v.sti === rad.sti, JSON.stringify(v))
    // Brukeren arbeider i et annet fagmiljø når varselet trykkes på; appens tilgangskontroll gjelder dagen.
    await to.close()
    await byttFagmiljo(en, STANDARD)
    await arbeider()
      .evaluate((data: unknown) => (globalThis as unknown as { apne: (d: unknown) => Promise<unknown> }).apne(data), { sti: rad.sti, mottaker: adminId })
      .catch(() => undefined)
    // Dagen i det andre fagmiljøet: tilbud om å bytte (P6), og ingenting fra kalenderen der før byttet.
    // Appen skriver den eldre adressen om til siden under Personal (#925).
    const dagen = rad.sti.replace(/^#\/kalender\//, '#/personal/kalender/')
    await innen(10_000, 'dagen', async () => (await en.evaluate(() => location.hash)) === dagen)
    await innen(10_000, 'tilbud om bytte', async () => (await en.getByRole('button', { name: `Bytt til ${SANDKASSE}` }).count()) === 1)
    await vent(1500)
    krev((await en.evaluate(() => location.hash)) === dagen, 'adressen endret seg etter trykket')
    krev(!/Vakt 1|Alma/.test(await en.locator('body').innerText()), 'kalenderen i det andre fagmiljøet vises før byttet')
    await bilde(en, 'k3-kalenderen')
    return `«${v.tittel}: ${v.tekst}» → ${v.sti}`
  })

  /** Setter `nokkel` i det lokale lageret (felles for fanene), eller fjerner den. */
  const lagret = (nokkel: string, pa: boolean) => [en, to].find((side) => side && !side.isClosed())!.evaluate(([n, p]: [string, boolean]) => (p ? localStorage.setItem(n, '1') : localStorage.removeItem(n)), [nokkel, pa])
  const tjenestearbeidere = (side: Side) => side.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) as Promise<number>

  /** Holder kallene til `rpc` tilbake (høyst `antall`) til den gitte funksjonen kalles; gir hvor mange som er sendt. */
  async function holdTilbake(rpc: string, antall = Infinity) {
    const rute = `**/rest/v1/rpc/${rpc}`
    let slipp: () => void = () => undefined
    const holdt = new Promise<void>((ok) => (slipp = ok))
    let sendt = 0
    await kontekst.route(rute, async (route: Side) => {
      if (++sendt <= antall) await holdt
      await route.continue()
    })
    return {
      sendt: () => sendt,
      slipp: async () => {
        slipp()
        await vent(300)
        await kontekst.unroute(rute)
      },
    }
  }
  /** Som når push-tjenesten sier at et endepunkt er borte: serveren sletter raden (`chatvarsel_kvitter`). */
  const borte = (endepunkt: string) =>
    lokalSql(s, `select public.chatvarsel_kvitter(jsonb_build_array(jsonb_build_object('endepunkt', '${endepunkt}', 'slag', 'gruppe', 'samtale', null, 'kl', now(), 'svar', 'borte')))`)

  await kpunkt('K4 utlogging mens synkroniseringen i den andre fanen og slettingen holdes forbi fristen: avsluttet på enheten med en gang, og den nye kontoen slipper til', async () => {
    const gammelt = abonnementer(adminId)
    krev(gammelt !== '' && (await levertTil(en)) === gammelt, `qa-admin har ikke varsler på: ${gammelt}`)
    // Fane 2 åpnes og synkroniserer abonnementet; lagringen når ikke frem.
    const lagring = await holdTilbake('lagre_pushabonnement', 1)
    to = await kontekst.newPage()
    await tilInnstillingene(to, SANDKASSE)
    await innen(15_000, 'synkroniseringen sendt', async () => lagring.sendt() === 1)
    const sletting = await holdTilbake('slett_pushabonnement')
    await loggUt(en)
    krev(sletting.sendt() === 1, `slettinger sendt før utloggingen: ${sletting.sendt()}`)
    krev((await levertTil(en)) === null, 'abonnementet står på enheten etter utloggingen')
    krev(abonnementer(adminId) === gammelt, 'slettingen kom frem før den ble sluppet')
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilInnstillingene(en, SANDKASSE)
    await tilInnstillingene(to, SANDKASSE)
    for (const side of [en, to]) krev(!(await paa(side)), 'den nye kontoen ser på')
    // Påslaget for den nye kontoen venter høyst serverfristen på den hengende synkroniseringen.
    const start = Date.now()
    await slaa(to, true)
    const tid = Date.now() - start
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    const nytt = abonnementer(boId)
    krev(nytt !== '' && nytt !== gammelt, `qa-kal-bo: ${nytt}`)
    krev((await levertTil(en)) === nytt, 'push-tjenesten leverer til et annet endepunkt enn det nye')
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k4-ny-konto-mens-kallene-venter')
    // Slettingen kommer frem først, så den sene lagringen: den gjelder et endepunkt som er avsluttet på enheten.
    await sletting.slipp()
    await innen(15_000, 'den gamle raden slettet', async () => abonnementer(adminId) === '')
    await lagring.slipp()
    await innen(15_000, 'den sene lagringen', async () => abonnementer(adminId) === gammelt)
    krev((await levertTil(en)) === nytt, 'den sene lagringen ga et abonnement på enheten')
    borte(gammelt)
    krev(abonnementer(adminId) === '', `qa-admin har rader igjen: ${abonnementer(adminId)}`)
    krev(abonnementer(boId) === nytt, `qa-kal-bo etter slettingen: ${abonnementer(boId)}`)
    return `${gammelt.split('/').at(-1)} → ${nytt.split('/').at(-1)}; påslaget ventet ${(tid / 1000).toFixed(1)} s`
  })

  /** Slår av i `side` mens nettleseren ikke avslutter (`hindring`): feilen vises innen fristen, og bryteren står på. */
  async function avUtenAvslutning(side: Side, hindring: string) {
    const endepunkt = await levertTil(side)
    await lagret(hindring, true)
    const start = Date.now()
    await trykk(side)
    const feiltekst = async () => (await varsler(side).locator('.skjemafeil').allInnerTexts()).join(' ')
    await innen(15_000, 'feilen', async () => (await feiltekst()).includes('avsluttet ikke'))
    await innen(5_000, 'ferdig', async () => !(await enheten(side).isDisabled()))
    const tid = Date.now() - start
    krev(await paa(side), 'bryteren står av mens enheten fortsatt kan få varsler')
    krev((await levertTil(side)) === endepunkt, 'abonnementet er borte')
    krev((await tjenestearbeidere(side)) === 1, 'tjenestearbeideren er avregistrert')
    await varsler(side).scrollIntoViewIfNeeded()
    return { tid, vist: await feiltekst() }
  }

  await kpunkt('K5 svarer ikke nettleseren på avslutningen, sier bryteren fra innen fristen og står på', async () => {
    const { tid, vist } = await avUtenAvslutning(en, HOLD)
    krev(tid < 6_000, `feilen kom etter ${tid} ms`)
    await bilde(en, 'k5-nettleseren-svarer-ikke')
    await lagret(HOLD, false)
    await slaa(en, false)
    krev((await levertTil(en)) === null, 'abonnementet står')
    krev(abonnementer(boId) === '', `rader igjen: ${abonnementer(boId)}`)
    await innen(10_000, 'fane 2 viser av', async () => !(await paa(to)))
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    krev(abonnementer(boId) !== '', 'ingen rad etter påslaget')
    return `feilen etter ${(tid / 1000).toFixed(1)} s: ${vist}`
  })

  await kpunkt('K6 avviser nettleseren avslutningen, sier bryteren fra og står på', async () => {
    const { vist } = await avUtenAvslutning(en, AVVIS)
    krev(await paa(to), 'fane 2 viser av')
    await bilde(en, 'k6-nettleseren-avviser')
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
  })

  await kpunkt('K8 utlogging når nettleseren avviser avslutningen og slettingen henger: varslene fjernes, varselet viser bare den faste teksten, og innloggingssiden sier fra', async () => {
    const INNHOLD = { tittel: 'QA-gruppa', tekst: '2 uleste meldinger', sti: '#/chat/gruppe/0f8e3c1a-1111-4222-8333-944445555666', merke: 'qa' }
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilInnstillingene(en, SANDKASSE)
    await slaa(en, true)
    const endepunkt = await levertTil(en)
    const inne = await vistEtterPush(en, tilEnheten(INNHOLD, boId))
    krev(inne.tittel === INNHOLD.tittel && inne.sti === INNHOLD.sti, `innlogget: ${JSON.stringify(inne)}`)
    const sletting = await holdTilbake('slett_pushabonnement')
    await lagret(AVVIS, true)
    await loggUt(en)
    krev(sletting.sendt() === 1, `slettinger sendt før utloggingen: ${sletting.sendt()}`)
    krev((await levertTil(en)) === endepunkt, 'abonnementet er borte, men nettleseren avviste avslutningen')
    krev(abonnementer(boId) === endepunkt, 'raden er borte før slettingen ble sluppet')
    krev((await synlige()) === 0, 'varselet fra før utloggingen vises fortsatt')
    // Push til det gamle endepunktet mens slettingen venter: den samme faste teksten.
    const ute = await vistEtterPush(en, tilEnheten(INNHOLD, boId))
    krev(fast(ute) && ute.sti === '#/chat', `utlogget: ${JSON.stringify(ute)}`)
    const merknad = en.locator('.uavklartevarsler')
    await merknad.waitFor({ timeout: 15_000 })
    await bilde(en, 'k8-innloggingen-sier-fra')
    const knapp = merknad.getByRole('button', { name: 'Slå av varslene i denne nettleseren' })
    await knapp.click()
    await innen(10_000, 'feilen', async () => (await merknad.locator('.skjemafeil').count()) > 0)
    const feil = await merknad.locator('.skjemafeil').innerText()
    krev(feil.includes('nettleserens innstillinger'), feil)
    await lagret(AVVIS, false)
    await knapp.click()
    await innen(10_000, 'merknaden borte', async () => (await merknad.count()) === 0)
    krev((await levertTil(en)) === null, 'abonnementet står')
    await sletting.slipp()
    await innen(15_000, 'raden slettet', async () => abonnementer(boId) === '')
    return `«${ute.tittel}: ${ute.tekst}»; ${feil}`
  })

  /** Logger inn `brukernavn` i `side` og slår på i «Min plan»; gir hvor lenge påslaget tok. */
  async function innOgPa(side: Side, brukernavn: string, passord: string) {
    await loggInn(side, brukernavn, passord)
    await tilInnstillingene(side, SANDKASSE)
    const start = Date.now()
    await slaa(side, true)
    return Date.now() - start
  }

  await kpunkt('K9 tillatelsesdialogen i én fane holder ikke enheten: en annen konto logger inn og slår på imens', async () => {
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilInnstillingene(en, SANDKASSE)
    // Som en dialog brukeren lar stå: tillatelsen er ikke gitt i fane 1, og svaret kommer når skriptet vil.
    await en.addInitScript(() => {
      const g = globalThis as unknown as { qaTillatelse?: string; qaSvar?: (s: string) => void }
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => g.qaTillatelse ?? 'default' })
      Notification.requestPermission = () => new Promise((ok) => (g.qaSvar = (s: string) => ok((g.qaTillatelse = s) as NotificationPermission)))
    })
    await en.reload()
    await apneInnstillingene(en)
    await innen(15_000, 'bryteren klar', async () => !(await enheten(en).isDisabled()))
    krev((await en.evaluate(() => Notification.permission)) === 'default', 'tillatelsen er gitt i fane 1')
    await trykk(en)
    await innen(10_000, 'dialogen', () => en.evaluate(() => typeof (globalThis as unknown as { qaSvar?: unknown }).qaSvar === 'function'))
    // Bo går fra dialogen; qa-admin logger inn i fane 2 og slår på.
    await loggUt(to)
    const tid = await innOgPa(to, 'qa-admin', adminpassord)
    krev(tid < 5_000, `påslaget ventet ${tid} ms på dialogen`)
    const admin = abonnementer(adminId)
    krev(admin !== '' && (await levertTil(to)) === admin, `qa-admin: ${admin}`)
    // Dialogen lukkes med ja: påslaget gjaldt Bo, som ikke er logget inn lenger, og endrer ingenting.
    await en.evaluate(() => (globalThis as unknown as { qaSvar?: (s: string) => void }).qaSvar?.('granted')).catch(() => undefined)
    await vent(2_000)
    krev(abonnementer(boId) === '', `Bo fikk en rad: ${abonnementer(boId)}`)
    krev(abonnementer(adminId) === admin && (await levertTil(to)) === admin, 'qa-admin sitt abonnement er endret')
    await tilInnstillingene(to, SANDKASSE)
    krev(await paa(to), 'qa-admin ser av')
    await en.close()
    return `påslaget i fane 2 tok ${(tid / 1000).toFixed(1)} s mens dialogen sto`
  })

  await kpunkt('K10 «Slå av varslene» fra en innloggingsside som står igjen, satt i kø bak påslaget til den nye kontoen, avslutter ikke det', async () => {
    // qa-admin logger ut mens nettleseren avviser avslutningen: abonnementet står igjen.
    await lagret(AVVIS, true)
    await loggUt(to)
    const gammelt = await levertTil(to)
    krev(gammelt !== null, 'abonnementet ble avsluttet')
    // En fane som ikke får med seg innloggingen i de andre (som en fane som henger etter).
    const tre: Side = await kontekst.newPage()
    await tre.addInitScript(() => {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await tre.goto(`${miljo.url}/#/`)
    const merknad = tre.locator('.uavklartevarsler')
    const knapp = merknad.getByRole('button', { name: 'Slå av varslene i denne nettleseren' })
    await merknad.waitFor({ timeout: 30_000 })
    // Bo logger inn i fane 2 mens nettleseren fortsatt avviser: synkroniseringen får ikke avsluttet det gamle.
    await loggInn(to, 'qa-kal-bo', boPassord)
    await tilInnstillingene(to, SANDKASSE)
    krev((await levertTil(to)) === gammelt, 'det gamle abonnementet ble avsluttet ved innloggingen')
    await lagret(AVVIS, false)
    // Bo slår på; lagringen holdes, så påslaget holder enheten (det gamle avsluttes først).
    const lagring = await holdTilbake('lagre_pushabonnement', 1)
    await innen(15_000, 'bryteren klar', async () => !(await enheten(to).isDisabled()))
    await trykk(to)
    await innen(5_000, 'lagringen sendt', async () => lagring.sendt() === 1)
    krev((await tre.locator('input[name=username]').count()) === 1, 'fane 3 fikk med seg innloggingen')
    // Trykket i fane 3 settes i kø bak påslaget.
    await knapp.click({ timeout: 3_000 })
    await vent(300)
    await lagring.slipp()
    await innen(20_000, 'på', async () => (await paa(to)) && !(await enheten(to).isDisabled()))
    const nytt = abonnementer(boId)
    await vent(1_500)
    krev(nytt !== '' && nytt !== gammelt && (await levertTil(to)) === nytt, `Bo: ${nytt}, på enheten: ${await levertTil(to)}`)
    // Fane 3 tror fortsatt at ingen er logget inn, og viser nå merknaden for Bo sitt abonnement. Et trykk der endrer ingenting.
    await innen(10_000, 'merknaden i fane 3', async () => (await merknad.count()) > 0)
    await knapp.click({ timeout: 5_000 })
    await vent(1_500)
    krev((await levertTil(to)) === nytt && abonnementer(boId) === nytt, 'Bo sitt abonnement ble avsluttet')
    await tilInnstillingene(to, SANDKASSE)
    krev(await paa(to), 'Bo ser av')
    await bilde(to, 'k10-bo-beholder-varslene')
    await tre.close()
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `${String(gammelt).split('/').at(-1)} avsluttet av påslaget; ${nytt.split('/').at(-1)} står etter to trykk i fane 3`
  })

  /** Versjonen fra main før P6 (#642), som enhetene og fanene som ikke er lastet på nytt, har: kopiene i `hjelp/framain/`. */
  const framain = new URL('../hjelp/framain/', import.meta.url)
  /** En ny nettleser med `brukernavn` logget inn, varsler tillatt, og push-tjenesten og nøkkelen etterlignet. */
  async function nyNettleser(brukernavn: string, passord: string) {
    const side: Side = await miljo.brukerside(brukernavn, passord, { viewport: { width: 1300, height: 900 } })
    const k = side.context()
    await k.grantPermissions(['notifications'])
    const { nokkel } = await nokkeltjeneste(k)
    await falskPushtjeneste(k)
    return { side, k, nokkel }
  }
  const tomAlle = () => sql(`delete from public.pushabonnementer where bruker_id in ${begge}`)

  await kpunkt('K11 oppdateringen fra main: abonnementet beholdes, og den nye tjenestearbeideren tar over og fjerner de gamle varslene', async () => {
    if (to && !to.isClosed()) await to.close()
    tomAlle()
    const gammel = readFileSync(new URL('chatvarsler.js', framain), 'utf8')
    const fraMain = createHash('sha256').update(gammel).digest('hex')
    // En ny nettleser med versjonen fra main: tjenestearbeideren og eieren slik main lagret den.
    const { side: forste, k } = await nyNettleser('qa-kal-bo', boPassord)
    const ARBEIDER = '**/chatvarsler.js'
    await k.route(ARBEIDER, (route: Side) => route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'cache-control': 'no-cache' }, body: gammel }))
    await forste.reload()
    await tilInnstillingene(forste, SANDKASSE)
    await slaa(forste, true)
    const endepunkt = await levertTil(forste)
    krev(endepunkt !== null && abonnementer(boId) === endepunkt, `abonnementet: ${endepunkt}, hos serveren: ${abonnementer(boId)}`)
    const ny = (w: Side) => w.evaluate(() => typeof (globalThis as { overta?: unknown }).overta === 'function') as Promise<boolean>
    krev(!(await ny(arbeider(k))), 'tjenestearbeideren er ikke den fra main')
    await forste.evaluate(([n, gml, konto]: [string, string, string]) => {
      localStorage.removeItem(n)
      localStorage.setItem(gml, konto)
    }, [EIERNOKKEL, TIDLIGERE_EIERNOKKEL, boId])
    // Den gamle arbeideren viser det serveren sendte før: innholdet.
    const INNHOLD = { tittel: 'QA-gruppa', tekst: '2 uleste meldinger', sti: '#/chat/gruppe/0f8e3c1a-1111-4222-8333-944445555666', merke: 'qa' }
    const gammeltVarsel = await vistEtterPush(forste, INNHOLD)
    krev(gammeltVarsel.tittel === INNHOLD.tittel, `den gamle arbeideren viste ${JSON.stringify(gammeltVarsel)}`)
    // Appen lukkes; serveren sender nå bare den faste teksten, og den gamle arbeideren viser den.
    const tom: Side = await k.newPage()
    await forste.close()
    const lukket = await vistEtterPush(tom, tilEnheten(INNHOLD, boId), true)
    krev(fast(lukket) && lukket.sti === '#/chat', `appen lukket: ${JSON.stringify(lukket)}`)
    // Restvinduet: et varsel serveren sendte før oppdateringen, som push-tjenesten leverer først nå, viser den gamle arbeideren med innholdet.
    const sendtFor = await vistEtterPush(tom, { ...INNHOLD, tittel: 'QA-gruppa 2', merke: 'qa-2' }, true)
    krev(sendtFor.tittel === 'QA-gruppa 2', `sendt før oppdateringen: ${JSON.stringify(sendtFor)}`)
    krev((await visteVarsler(k)).length === 3, 'et varsel er borte før oppdateringen')
    // Appen åpnes i to faner med den nye koden; abonnementet beholdes og eieren føres inn etter serveren.
    await k.unroute(ARBEIDER)
    const faner: Side[] = []
    for (let i = 0; i < 2; i++) {
      const side: Side = await k.newPage()
      await tilInnstillingene(side, SANDKASSE)
      await innen(15_000, `fane ${i + 1} viser på etter oppdateringen`, () => paa(side))
      faner.push(side)
    }
    await tom.close()
    const eierskap = await innen(15_000, 'eieren ført inn', async () => (await faner[0].evaluate((n: string) => localStorage.getItem(n), EIERNOKKEL)) !== null)
    const lagretEier = JSON.parse(await faner[0].evaluate((n: string) => localStorage.getItem(n), EIERNOKKEL)) as { konto: string; endepunkt: string }
    krev(lagretEier.konto === boId && lagretEier.endepunkt === endepunkt, `eieren: ${JSON.stringify(lagretEier)}`)
    krev((await levertTil(faner[0])) === endepunkt && abonnementer(boId) === endepunkt, 'abonnementet er byttet eller borte')
    // Nettleseren ser etter en ny versjon mens fanene er åpne (det gjør den ved navigering og minst hvert døgn).
    for (const side of faner) await side.evaluate(() => navigator.serviceWorker.addEventListener('controllerchange', () => ((globalThis as { qaByttet?: number }).qaByttet = 1 + ((globalThis as { qaByttet?: number }).qaByttet ?? 0))))
    await faner[1].evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update())
    // Uten `skipWaiting` ville den nye ventet til alle fanene var lukket.
    await innen(15_000, 'den nye arbeideren aktiv', () =>
      faner[1].evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration()
        return !!r && !r.installing && !r.waiting && r.active?.state === 'activated'
      }),
    )
    for (const [i, side] of faner.entries())
      await innen(10_000, `fane ${i + 1} styres av den nye`, async () => ((await side.evaluate(() => (globalThis as { qaByttet?: number }).qaByttet ?? 0)) as number) > 0)
    await innen(10_000, 'de gamle varslene fjernet', async () => (await visteVarsler(k)).length === 0)
    const etter = await vistEtterPush(faner[0], INNHOLD)
    krev(fast(etter) && etter.sti === '#/chat', `etter oppdateringen: ${JSON.stringify(etter)}`)
    for (const side of faner) krev(await paa(side), 'en fane viser av etter overtakelsen')
    krev((await levertTil(faner[0])) === endepunkt && abonnementer(boId) === endepunkt, 'abonnementet er byttet eller borte etter overtakelsen')
    await varsler(faner[0]).scrollIntoViewIfNeeded()
    await bilde(faner[0], 'k11-etter-oppdateringen')
    await k.close()
    return `main ${fraMain.slice(0, 8)}; eieren ført inn etter ${(eierskap / 1000).toFixed(1)} s; ${endepunkt!.split('/').at(-1)} beholdt; tre gamle varsler fjernet`
  })

  /**
   * Logikken fra main (`hjelp/framain/enhet.ts`) i en fane i nettleseren, som en fane som ikke er lastet på nytt:
   * på en tom side i appens adresse, så den ikke har den nye koden, med serverkallene med innloggingen som gjelder i
   * nettleseren når de sendes, slik main gjorde (sendt herfra, med økten fra informasjonskapselen), og nøkkelen fra
   * `nokkeltjeneste`. Gir funksjoner som kjører `slaPa` og `slaAv` der.
   */
  async function gammelFane(k: Side, vapid: string) {
    const kode = buildSync({ entryPoints: [new URL('enhet.ts', framain).pathname], bundle: true, format: 'iife', globalName: 'OusfarFraMain', write: false }).outputFiles[0]!.text
    const TOM = `${miljo.url}/qa-gammel-fane.html`
    await k.route(TOM, (route: Side) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>gammel fane</title>' }))
    await k.exposeFunction('qaGammelRpc', async (navn: string, kropp: object) => {
      const kaker = (await k.cookies(miljo.url)) as { name: string; value: string }[]
      const token = tilgangstokenFra(kaker.map((c) => `${c.name}=${c.value}`).join('; '), oktKakenavn(s.API_URL))
      if (!token) throw new Error('Ikke logget inn.')
      const svar = await fetch(`${s.API_URL}/rest/v1/rpc/${navn}`, {
        method: 'POST',
        headers: { apikey: s.PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(kropp),
      })
      if (!svar.ok) throw new Error(`${navn}: ${svar.status} ${await svar.text()}`)
    })
    const side: Side = await k.newPage()
    await side.goto(TOM)
    await side.addScriptTag({ content: kode })
    await side.evaluate(
      ([nokkel, grunn]: [string, string]) => {
        const g = globalThis as unknown as {
          OusfarFraMain: { lagChatvarsler: (avh: unknown) => unknown }
          qaGammelRpc: (navn: string, kropp: object) => Promise<void>
          qaGammel: unknown
        }
        g.qaGammel = g.OusfarFraMain.lagChatvarsler({
          navigator,
          vindu: window,
          lager: localStorage,
          server: {
            nokkel: async () => nokkel,
            lagre: (a: object) => g.qaGammelRpc('lagre_pushabonnement', a),
            slett: (endepunkt: string) => g.qaGammelRpc('slett_pushabonnement', { endepunkt }),
          },
          grunnadresse: grunn,
        })
      },
      [vapid, `${miljo.url}/`],
    )
    type Gammel = { slaPa: (b: string) => Promise<string>; slaAv: () => Promise<string> }
    return {
      slaPa: (bruker: string) => side.evaluate((b: string) => ((globalThis as unknown as { qaGammel: Gammel }).qaGammel.slaPa(b)), bruker) as Promise<string>,
      slaAv: () => side.evaluate(() => (globalThis as unknown as { qaGammel: Gammel }).qaGammel.slaAv()) as Promise<string>,
    }
  }
  const eierskapI = async (side: Side) => JSON.parse((await side.evaluate((n: string) => localStorage.getItem(n), EIERNOKKEL)) ?? 'null') as { konto: string; endepunkt: string } | null

  /** Den nye fanen og den gamle i K12–K14, som bygger på hverandre. */
  let k12: { ny: Side; k: Side; gammel: Awaited<ReturnType<typeof gammelFane>> } | null = null
  const fraK12 = () => {
    krev(k12 !== null, 'K12 er ikke kjørt')
    return k12!
  }
  const kort = (e: string | null) => e?.split('/').at(-1) ?? 'ingen'

  await kpunkt('K12 en fane med koden fra main samtidig med en ny: av og på der beholder det nye abonnementet, bekreftet hos serveren og vist som på', async () => {
    tomAlle()
    const { side: ny, k, nokkel } = await nyNettleser('qa-kal-bo', boPassord)
    await ny.reload()
    await tilInnstillingene(ny, SANDKASSE)
    await slaa(ny, true)
    const e1 = (await levertTil(ny))!
    const gammel = await gammelFane(k, nokkel)
    k12 = { ny, k, gammel }
    // Av og på i den gamle fanen, uten synkronisering imellom.
    krev((await gammel.slaAv()) === 'av', 'den gamle slo ikke av')
    krev((await gammel.slaPa(boId)) === 'pa', 'den gamle slo ikke på')
    const e2 = (await levertTil(ny))!
    krev(e2 !== null && e2 !== e1, `abonnementet etter den gamle: ${e2}`)
    await innen(15_000, 'eieren for det nye abonnementet', async () => (await eierskapI(ny))?.endepunkt === e2)
    await innen(15_000, 'den nye fanen viser på', () => paa(ny))
    krev(abonnementer(boId) === e2 && (await levertTil(ny)) === e2, `Bo: ${abonnementer(boId)}, på enheten: ${await levertTil(ny)}`)
    await ny.reload()
    await tilInnstillingene(ny, SANDKASSE)
    await innen(15_000, 'på etter ny lasting', () => paa(ny))
    krev(abonnementer(boId) === e2 && (await levertTil(ny)) === e2, 'abonnementet er avsluttet etter ny lasting')
    return `${kort(e1)} → ${kort(e2)}`
  })

  await kpunkt('K13 etter et kontobytte: et påslag i en gammel fane som ikke har fått med seg byttet, tar ikke abonnementet fra kontoen som er logget inn', async () => {
    const { ny, gammel } = fraK12()
    // Bo logger ut i den nye fanen, qa-admin logger inn og slår på; den gamle tror fortsatt at Bo er logget inn.
    await loggUt(ny)
    await loggInn(ny, 'qa-admin', adminpassord)
    await tilInnstillingene(ny, SANDKASSE)
    await slaa(ny, true)
    const e3 = (await levertTil(ny))!
    await gammel.slaPa(boId).catch(() => undefined)
    await innen(15_000, 'eieren gitt tilbake til qa-admin', async () => (await ny.evaluate((n: string) => localStorage.getItem(n), TIDLIGERE_EIERNOKKEL)) === adminId)
    await innen(15_000, 'den nye fanen viser på', () => paa(ny))
    krev((await levertTil(ny)) === e3 && (await eierskapI(ny))?.endepunkt === e3, `på enheten: ${kort(await levertTil(ny))}`)
    krev(abonnementer(adminId) === e3 && abonnementer(boId) === '', `rader: Bo «${abonnementer(boId)}», qa-admin «${abonnementer(adminId)}»`)
    return `${kort(e3)} beholdt for qa-admin, ingen rad for Bo`
  })

  await kpunkt('K14 kjent overgangsbegrensning, ikke et oppfylt krav: et avslag i en gammel fane som ikke har fått med seg kontobyttet, avslutter abonnementet til kontoen som er logget inn; ingen annen konto får det, de nye fanene viser av, og det slås på igjen', async () => {
    const { ny, k, gammel } = fraK12()
    const e4 = (await levertTil(ny))!
    await gammel.slaAv()
    await innen(15_000, 'av etter den gamle', async () => !(await paa(ny)) && (await levertTil(ny)) === null)
    krev(abonnementer(boId) === '' && !abonnementer(adminId).includes(e4), `rader: Bo «${abonnementer(boId)}», qa-admin «${abonnementer(adminId)}»`)
    await bilde(ny, 'k14-etter-den-gamle-fanen')
    await slaa(ny, true)
    const e5 = (await levertTil(ny))!
    krev(e5 !== null && abonnementer(adminId) === e5, 'ikke slått på igjen')
    await k.close()
    return `${kort(e4)} avsluttet av den gamle fanen; slått på igjen: ${kort(e5)}`
  })

  await kpunkt('K15 en fane følger med når en annen logger ut og inn (én innlogging i hele nettleseren, samme klient og økt som på main)', async () => {
    tomAlle()
    const { side: a, k } = await nyNettleser('qa-kal-bo', boPassord)
    await tilInnstillingene(a, SANDKASSE)
    const b: Side = await k.newPage()
    await b.goto(`${miljo.url}/#/`)
    await b.getByRole('button', { name: /^Kontoen din/ }).waitFor({ timeout: 30_000 })
    let fra = Date.now()
    await loggUt(b)
    await a.locator('input[name=username]').waitFor({ timeout: 10_000 })
    const ut = Date.now() - fra
    fra = Date.now()
    await loggInn(b, 'qa-admin', adminpassord)
    await a.locator('input[name=username]').waitFor({ state: 'detached', timeout: 10_000 })
    // Innloggingssiden er borte; appen tegnes rett etter (kontoknappen kommer når profilen er hentet).
    await innen(10_000, 'fane 1 viser appen etter innloggingen', async () => (await a.evaluate(() => location.hash)) !== '' && (await a.getByRole('button', { name: /^Kontoen din/ }).count()) > 0)
    const inn = Date.now() - fra
    await k.close()
    return `fane 1 viste innloggingssiden ${(ut / 1000).toFixed(1)} s etter at utloggingen begynte, og appen igjen ${(inn / 1000).toFixed(1)} s etter at innloggingen begynte, uten ny lasting`
  })
} finally {
  rydd()
  if (personalFor !== 'på') settPersonal(personalFor)
  await miljo.avslutt()
  rapport()
}
