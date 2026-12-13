/**
 * Nettleserkontrollen av flyttingen, synligheten og statusen fra aktivitetene
 * (#828, docs/personal-aktiviteter.md §12; A-AKT-ST-01–05) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse. Systemarkitekten `qa-admin` ser som
 * Alma («Vis som»):
 *
 * - S0 som kollega kan Alma ikke gi Jonas en status («Gir status» stengt med
 *   forklaringen), bare seg selv;
 * - S1 som vaktplanansvarlig: ny aktivitet for Alma og Jonas, «Synlig for
 *   alle» og «Gir status» Borte, lagret: begge får Borte fra aktiviteten i
 *   databasen (S2–S5 som kollega igjen);
 * - S2 uka: Almas Borte er merket, og et trykk spør om overstyring; Nei
 *   endrer ingenting, Ja gir boblen, og Hjemmekontor blir hennes egen;
 * - S3 Slett av den egne spør om aktivitetens status skal tilbake; Ja gir
 *   Borte fra aktiviteten igjen;
 * - S4 «Slå av for meg» i aktiviteten tar statusen bort for Alma, og på igjen
 *   gir den tilbake;
 * - S5 som Maja, som aktiviteten ikke gjelder: pillen står dempet, og hun har
 *   ingen status;
 * - S6 som vaktplanansvarlig dras pillen fra onsdag til fredag: aktiviteten
 *   og statusene flytter.
 *
 * Statusen fra aktiviteten har aktivitetens navn som merknad (#891): i
 * databasen (S1), i cellens forklaring (S2, S5) og i boblen (S5), og navnet
 * følger ikke med til en annen status (S2).
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), og cellene
 * den rører, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalaktivitetsstatusnettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
// Aktivitetene på utprøving i Sandkasse, som i de andre kontrollene av aktivitetene.
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, id, tilKalenderen, visSomKollega, visSomRolle, celle, boble } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const UKE = Array.from({ length: 7 }, (_, i) => addDays(MAN, i))
const [, , ONS, , FRE] = UKE as [string, string, string, string, string]
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'
const MAJA = 'Maja Holte'
const QA = 'QA Statusmøte'

const bryter = () => lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)

/** Cellene kontrollen rører, for de tre. */
const cellene = () => `medarbeider_id in ('${id(ALMA)}', '${id(JONAS)}', '${id(MAJA)}') and dato in ('${ONS}', '${FRE}')`

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %';
     delete from personal.oppforinger where ${cellene()}`,
  )
  glemVisSom(s, adminId)
}

/** Merknaden i cellen i databasen, eller tom. */
const merknad = (navn: string, dag: string) =>
  lokalSql(s, `select coalesce((select merknad from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${dag}'), '')`)

/** Cellen i databasen som `status|fra aktiviteten`, eller tom. */
const iDb = (navn: string, dag: string) =>
  lokalSql(s, `select coalesce((select status_id || '|' || (aktivitet_rot is not null) from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${dag}'), '')`)
const venterPaa = (navn: string, dag: string, onsket: string) => innen(15_000, `${navn} ${dag}: «${onsket}» (har «${iDb(navn, dag)}»)`, async () => iDb(navn, dag) === onsket)

rydd()
krev(['utprøving', 'på'].includes(bryter()), `aktivitetene står på «${bryter()}» i Sandkasse`)

let gjeldende: Side = null
const gpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
  punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })

const dialog = (side: Side, navn: RegExp | string) => side.getByRole('dialog', { name: navn })
const bryterI = (d: Side, navn: string) => d.locator('.trinnbryter', { has: d.page().getByRole('slider', { name: navn, exact: true }) })
/** Cellen for dagen i aktivitetsraden i uka. */
const radcelle = (side: Side, dag: string) => side.locator('tr.kalakt--rad td').nth(UKE.indexOf(dag))
const pillen = (side: Side, dag: string) => radcelle(side, dag).locator('.kalakt__brikke', { hasText: QA })

async function uka(side: Side, dag = ONS) {
  await tilKalenderen(side, `#/personal/kalender/dag/${dag}`)
  await side.keyboard.press('u')
  await innen(10_000, 'aktivitetsraden i uka', () => side.locator('tr.kalakt--rad').isVisible())
}

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)
  await tilKalenderen(admin)
  await visSomKollega(admin, ALMA)

  /** Ny aktivitet i fanen Aktiviteter: redigeringen, med «Personer» og bare de valgte (`navn`) avkrysset. */
  const nyForPersoner = async (...navn: string[]) => {
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    await innen(15_000, 'fanen', () => admin.getByRole('tab', { name: 'Mine' }).isVisible())
    await admin.getByRole('button', { name: 'Ny aktivitet' }).first().click()
    const d = dialog(admin, 'Ny aktivitet')
    await innen(5_000, 'redigeringen', () => d.isVisible())
    await bryterI(d, 'Hvem gjelder den?').locator('.trinnbryter__valg', { hasText: 'Personer' }).click()
    for (const n of [ALMA, JONAS]) {
      const boks = d.getByRole('checkbox', { name: n })
      if ((await boks.isChecked()) !== navn.includes(n)) await boks.click({ position: { x: 12, y: 12 } })
    }
    return d
  }

  await gpunkt('S0 som kollega: ingen status til andre, bare til seg selv', async () => {
    const d = await nyForPersoner(ALMA, JONAS)
    const status = d.getByLabel(/Gir status/)
    krev(await status.isDisabled(), '«Gir status» kan velges av en kollega for andre')
    krev(await d.getByText(/Bare vaktplanansvarlige kan gi andre en status/).isVisible(), 'forklaringen mangler')
    await status.scrollIntoViewIfNeeded()
    await bilde(admin, 's0-kollega-gir-ikke-andre-status')
    await d.getByRole('checkbox', { name: JONAS }).click({ position: { x: 12, y: 12 } })
    krev(await status.isEnabled(), '«Gir status» er stengt også for en selv')
    await admin.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => (await d.count()) === 0)
    // Aktiviteten som gir andre en status, lages som vaktplanansvarlig (fortsatt som Alma).
    await visSomRolle(admin, 'planner', ALMA)
  })

  await gpunkt('S1 ny aktivitet for Alma og Jonas, synlig for alle, gir Borte', async () => {
    const d = await nyForPersoner(ALMA, JONAS)
    await d.getByLabel('Tittel').fill(QA)
    await d.getByLabel('Dato', { exact: true }).fill(ONS)
    await d.getByRole('switch', { name: 'Synlig for alle' }).check({ force: true })
    const valg = await d.getByLabel(/Gir status/).locator('option').allInnerTexts()
    krev(valg.includes('Borte') && !valg.some((v: string) => /^Vakt/.test(v)), `statusvalgene: ${valg.join(', ')}`)
    await d.getByLabel(/Gir status/).selectOption({ label: 'Borte' })
    await d.getByRole('switch', { name: 'Synlig for alle' }).scrollIntoViewIfNeeded()
    await bilde(admin, 's1-ny-aktivitet')
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => (await d.count()) === 0)
    const m = lokalSql(s, `select malgruppe::text from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${QA}'`)
    krev(/"synlig": true/.test(m) && /"status": "borte"/.test(m), `målgruppen: ${m}`)
    await venterPaa(ALMA, ONS, 'borte|true')
    await venterPaa(JONAS, ONS, 'borte|true')
    krev(iDb(MAJA, ONS) === '', 'Maja fikk en status')
    krev(merknad(ALMA, ONS) === QA && merknad(JONAS, ONS) === QA, `merknadene: ${merknad(ALMA, ONS)} / ${merknad(JONAS, ONS)}`)
    await visSomKollega(admin, ALMA)
    return `statusvalg: ${valg.join(', ')}`
  })

  await gpunkt('S2 overstyring: merket i cellen, spørsmålet, Nei og Ja, Hjemmekontor blir hennes egen', async () => {
    await uka(admin)
    const c = celle(admin, ALMA, ONS)
    await innen(10_000, 'Borte med aktivitetens navn i cellen', async () => ((await c.getAttribute('aria-label')) ?? '').endsWith(`: Borte, ${QA}`))
    await bilde(admin, 's2-uka-status-fra-aktivitet')
    await c.click()
    const sp = dialog(admin, 'Status fra en aktivitet')
    await innen(5_000, 'spørsmålet', () => sp.isVisible())
    const tekst = (await sp.innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes(`Du har allerede status Borte via aktiviteten ${QA}.`) && tekst.includes('Ønsker du å overstyre denne med en annen status?'), `teksten: ${tekst}`)
    await bilde(admin, 's2-sporsmal-overstyre')
    await sp.getByRole('button', { name: 'Nei' }).click()
    await innen(5_000, 'ingen boble', async () => (await admin.locator('[role="dialog"]').count()) === 0)
    await c.click()
    await sp.getByRole('button', { name: 'Ja' }).click()
    await innen(5_000, 'statusboblen', () => boble(admin).getByRole('button', { name: 'Hjemmekontor', exact: true }).isVisible())
    krev(await boble(admin).getByText(`Fra aktiviteten ${QA}.`).isVisible(), 'boblen sier ikke hvor statusen kommer fra')
    await bilde(admin, 's2-boble-etter-ja')
    await boble(admin).getByRole('button', { name: 'Hjemmekontor', exact: true }).click()
    await venterPaa(ALMA, ONS, 'hjemmekontor|false')
    krev(merknad(ALMA, ONS) === '', `aktivitetens navn fulgte med til Hjemmekontor: ${merknad(ALMA, ONS)}`)
    await admin.keyboard.press('Escape')
    return tekst
  })

  await gpunkt('S3 Slett av den egne spør om aktivitetens status skal tilbake; Ja gir Borte igjen', async () => {
    await innen(5_000, 'boblen lukket', async () => (await admin.locator('[role="dialog"]').count()) === 0)
    await celle(admin, ALMA, ONS).click()
    await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
    await boble(admin).getByRole('button', { name: 'Slett' }).click()
    const sp = dialog(admin, 'Gjenopprette aktivitetens status?')
    await innen(5_000, 'spørsmålet', () => sp.isVisible())
    const tekst = (await sp.innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes(`Du er fra tidligere tildelt aktiviteten ${QA}. Denne gir deg status Borte.`), `teksten: ${tekst}`)
    await bilde(admin, 's3-sporsmal-gjenopprette')
    await sp.getByRole('button', { name: 'Ja' }).click()
    await vent(800)
    const meldinger: string[] = await admin.locator('.kmelding').allInnerTexts()
    try {
      await venterPaa(ALMA, ONS, 'borte|true')
    } catch (e) {
      throw new Error(`${(e as Error).message}; meldinger: ${meldinger.join(' / ')}`)
    }
    return tekst
  })

  await gpunkt('S4 «Slå av for meg»: statusen borte for Alma, på igjen gir den tilbake', async () => {
    await uka(admin)
    await pillen(admin, ONS).click()
    const d = dialog(admin, /aktivitet|QA/)
    await innen(10_000, 'aktiviteten', () => d.getByRole('switch', { name: 'Slå av for meg' }).isVisible())
    await d.getByRole('switch', { name: 'Slå av for meg' }).scrollIntoViewIfNeeded()
    await d.getByRole('switch', { name: 'Slå av for meg' }).click({ force: true })
    await venterPaa(ALMA, ONS, '')
    await venterPaa(JONAS, ONS, 'borte|true')
    await innen(10_000, 'bryteren på', () => d.getByRole('switch', { name: 'Slå av for meg' }).isChecked())
    await bilde(admin, 's4-sla-av-for-meg')
    await d.getByRole('switch', { name: 'Slå av for meg' }).click({ force: true })
    await venterPaa(ALMA, ONS, 'borte|true')
    await admin.keyboard.press('Escape')
  })

  await gpunkt('S5 som Maja: pillen står dempet, og hun har ingen status', async () => {
    await visSomKollega(admin, MAJA)
    await uka(admin)
    await innen(10_000, 'pillen', () => pillen(admin, ONS).isVisible())
    krev((await pillen(admin, ONS).getAttribute('data-andres')) === '', 'pillen er ikke merket som ikke hennes')
    krev(/gjelder ikke deg/.test((await pillen(admin, ONS).getAttribute('aria-label')) ?? ''), 'skjermleserteksten mangler')
    krev(iDb(MAJA, ONS) === '', 'Maja har en status')
    await bilde(admin, 's5-synlig-for-maja')
    // Jonas' status fra aktiviteten, til lesing for Maja: navnet i forklaringen og i boblen, én gang.
    const c = celle(admin, JONAS, ONS)
    krev(((await c.getAttribute('aria-label')) ?? '').endsWith(`: Borte, ${QA}`), `forklaringen: ${await c.getAttribute('aria-label')}`)
    await c.click()
    await innen(5_000, 'boblen', () => boble(admin).getByText(`Fra aktiviteten ${QA}.`).isVisible())
    krev((await boble(admin).getByText(QA).count()) === 1, 'navnet står mer enn én gang i boblen')
    await bilde(admin, 's5-boble-for-maja')
    await admin.keyboard.press('Escape')
    await visSomKollega(admin, ALMA)
  })

  await gpunkt('S6 dra pillen fra onsdag til fredag: aktiviteten og statusene flytter', async () => {
    // Aktiviteten gir andre en status, så bare en vaktplanansvarlig kan flytte den.
    await visSomRolle(admin, 'planner', ALMA)
    await uka(admin)
    const a = (await pillen(admin, ONS).boundingBox())!
    const b = (await radcelle(admin, FRE).boundingBox())!
    await admin.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 12; i++) await admin.mouse.move(a.x + a.width / 2 + ((b.x + b.width / 2 - a.x - a.width / 2) * i) / 12, a.y + a.height / 2 + ((b.y + b.height / 2 - a.y - a.height / 2) * i) / 12)
    await vent(200)
    await bilde(admin, 's6-drar')
    await admin.mouse.up()
    await innen(15_000, 'flyttet i databasen', async () => lokalSql(s, `select start::text from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${QA}'`) === FRE)
    await venterPaa(ALMA, FRE, 'borte|true')
    await venterPaa(JONAS, FRE, 'borte|true')
    await venterPaa(ALMA, ONS, '')
    await innen(10_000, 'pillen på fredag', () => pillen(admin, FRE).isVisible())
    await bilde(admin, 's6-flyttet')
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
