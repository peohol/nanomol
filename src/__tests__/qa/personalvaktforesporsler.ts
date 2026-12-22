/**
 * Nettleserkontrollen av vaktforespørslene, «Gi bort vakten» og «Bytt vakt»
 * (#1242, docs/personal.md §6.7, docs/personal-design.md «Vaktforespørsler»),
 * i det lokale testmiljøet (docs/qa-testmiljo.md), med `qa-admin` som
 * systemarkitekt og «Vis som» de syntetiske medarbeiderne i Sandkasse.
 * Serverendepunktet kjøres her mot den lokale databasen (appen serveres uten
 * Vercels funksjoner), uten e-post.
 *
 * - VF1 PC: Alma gir bort en vakt fra statusboblen: bekreftelsen, merket på
 *   vakten og status med «Trekk forespørselen» i boblen.
 * - VF2 Prøvehjelpen sier hvem som er spurt; et valg i «Vis som» av
 *   mottakeren er en ny inngang, og vinduet kommer av seg selv uten at siden
 *   lastes på nytt. Escape svarer ikke, banneret på forsiden står, og vinduet
 *   kommer ikke igjen.
 * - VF3 Prøvehjelpen i Min plan: «Hopp til svarfristen» gir forespørselen
 *   videre, og den forrige ser den ikke lenger.
 * - VF4 Den neste overtar vakten fra Min plan, og vaktplanen er oppdatert.
 * - VF5 «Bytt vakt»: fremhevingen, lista,
 *   bekreftelsen («Spørre Jonas om å bytte vakt?»), og kollegaen godtar;
 *   på smal skjerm får pillene med datoen inni plass.
 * - VF6 Dra en egen vakt over en kollegas: bekreftelsen kommer, Escape
 *   avbryter, ingenting sendes.
 * - VF7 Mobil, mørkt: banneret og vinduet som ark, og svaret gis rett i
 *   banneret.
 * - VF8 Bytte med en som har fri (#1258): klokkene på målene og forklaringen,
 *   bekreftelsen med utsatt varsling og med begrenset tid, «Venter på
 *   varsling» hos den som spurte, begge byttene samlet hos kollegaen uten
 *   vindu og banner, og etter «Hopp til varslingen» den eldste med vindu og
 *   banner, mens den andre har falt bort og ikke kommer tilbake.
 *
 * Registreringene, forespørslene og «Vis som» i Sandkasse ryddes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalvaktforesporsler.ts
 */
import { addDays, toUtc } from '@delt/personal/dates'
import { behandleVaktforesporsler } from '../../personal/foresporsler/endepunkt'
import { FORESPORSELADRESSE } from '../../personal/foresporsler/modell'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, erstattDagene, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

/** Teksten på én linje, så pillene og profilbildene ikke deler setningene. */
const enLinje = (t: string) => t.replace(/\s+/g, ' ').trim()

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_vaktforesporsler_utproving')
// Skjermingen fra vaktforespørsler kommer bare med i produksjonen; her som der, fra i dag.
kjorMigrasjon(s, 'personal_vaktforesporsler_skjerming')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, boble, celle, lukkBoble, visSomRolle, tilKalenderen } = k
const { dag, NAVN, rydd: ryddKalenderen, tilVisning, apneBoble } = periodehjelp(s, sandkasse, k, adminId)

/** Hverdagen nærmest etter `n` dager fra mandagen om to uker (vaktene ligger på arbeidsdager; ingen helligdager da). */
const arbeidsdag = (n: number) => {
  let d = dag(n)
  while ([0, 6].includes(toUtc(d).getUTCDay())) d = addDays(d, 1)
  return d
}
const D_GI = arbeidsdag(2)
const D_ALMA = arbeidsdag(8)
const D_JONAS = arbeidsdag(9)
const D_SANNA = arbeidsdag(10)
/** Jonas' andre vakt, som står blant de nærmeste vaktene hans når han blir spurt om et bytte. */
const D_JONAS2 = arbeidsdag(22)

function rydd() {
  sql(`delete from personal.vaktforesporsler where fagmiljo_id = '${sandkasse}'; delete from personal.mottatte_vaktforesporsler where fagmiljo_id = '${sandkasse}'`)
  ryddKalenderen()
}
/** Vakt 1 til medarbeiderne på dagene, i den publiserte planen. */
function vakter(liste: readonly [string, string][]) {
  sql(
    `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(dag(0), 120)}')
     on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til;
     ${erstattDagene(
       ['fagmiljo_id', 'medarbeider_id', 'dato', 'status_id', 'regelversjon'],
       liste.map(([navn, d]) => `('${sandkasse}', '${id(navn)}', '${d}', 'vakt1', (personal.oppsett_for('${sandkasse}', '${d}')).versjon)`),
     )}`,
  )
}
/** Ferie de første `antall` dagene fra mandagen denne uken (de to ukene før `dag(0)`). */
const ferie = (navn: string, antall: number) =>
  sql(
    erstattDagene(
      ['fagmiljo_id', 'medarbeider_id', 'dato', 'status_id', 'regelversjon'],
      Array.from({ length: antall }, (_, i) => dag(i - 14)).map((d) => `('${sandkasse}', '${id(navn)}', '${d}', 'ferie', (personal.oppsett_for('${sandkasse}', '${d}')).versjon)`),
    ),
  )
const aktivMottaker = (f: string) =>
  lokalSql(s, `select coalesce((select m.medarbeider_id::text from personal.vaktforesporsel_mottakere m where m.foresporsel_id = '${f}' and m.avsluttet is null), '')`)
const navnFor = (medarbeider: string) => lokalSql(s, `select syntetisk_navn from personal.medarbeidere where id = '${medarbeider}'`)
const foresporselFor = (navn: string, d: string) =>
  lokalSql(
    s,
    `select coalesce((select f.id::text from personal.vaktforesporsler f join personal.oppforinger o on o.id = f.oppforing_id where o.medarbeider_id = '${id(navn)}' and f.dato = '${d}' and f.tilstand = 'aktiv'), '')`,
  )
const oppforingFor = (navn: string, d: string) =>
  lokalSql(s, `select id from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${d}' and status_id = 'vakt1'`)
const vaktI = (navn: string, d: string) =>
  lokalSql(s, `select coalesce((select status_id from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${d}' and status_id = 'vakt1'), '')`)

/** Serverendepunktet, kjørt her mot den lokale databasen for siden. */
async function medForesporslene(side: Side) {
  const env = { SUPABASE_URL: s.API_URL, SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: s.SECRET_KEY }
  await side.route(`**${FORESPORSELADRESSE}`, async (rute: Side) => {
    const r = rute.request()
    const svar = await behandleVaktforesporsler(new Request(r.url(), { method: r.method(), headers: r.headers(), body: r.postData() ?? undefined }), env, undefined, null)
    await rute.fulfill({ status: svar.status, headers: Object.fromEntries(svar.headers), body: await svar.text() })
  })
}
/** «Vis som» kollega og medarbeideren, på Personal-siden. */
async function som(side: Side, navn: string) {
  await tilKalenderen(side)
  await visSomRolle(side, 'reader', navn)
}
const vindu = (side: Side) => side.locator('dialog.modallag[open]')
const banner = (side: Side) => side.getByRole('region', { name: 'Vaktforespørsler' })
async function tilForsiden(side: Side) {
  await side.goto('about:blank')
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
}

rydd()
vakter([
  [NAVN.alma, D_GI],
  [NAVN.alma, D_ALMA],
  [NAVN.jonas, D_JONAS],
  [NAVN.jonas, D_JONAS2],
  [NAVN.sanna, D_SANNA],
])
// Sanna har ferie nå (to uker fra i dag): hun varsles først når hun er tilbake.
ferie(NAVN.sanna, 12)
logg(`Sandkasse ${sandkasse}: Alma ${D_GI} og ${D_ALMA}, Jonas ${D_JONAS}, Sanna ${D_SANNA}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
let f1 = ''
let mottaker1 = ''

try {
  const pc: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = pc
  await medForesporslene(pc)
  await pc.goto(`${miljo.url}/#/`)
  await pc.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(pc)) !== SANDKASSE) await byttFagmiljo(pc, SANDKASSE)

  await qa.punkt('VF1 PC: Alma gir bort vakten fra statusboblen', async () => {
    await som(pc, NAVN.alma)
    await tilVisning(pc, 'u', D_GI)
    await apneBoble(pc, NAVN.alma, D_GI)
    await bilde(pc, 'vf1-boble')
    await boble(pc).getByRole('button', { name: 'Gi bort vakten' }).click()
    const dialog = vindu(pc)
    await innen(5_000, 'bekreftelsen', () => dialog.isVisible())
    const tittel = enLinje(await dialog.locator('.modallag__tittel').innerText())
    krev(/^Gi bort Vakt 1 \S+ \d+\. \S+\?$/.test(tittel), `tittelen: ${tittel}`)
    krev((await dialog.locator('textarea, input[type="text"]').count()) === 0, 'bekreftelsen har et felt for grunn')
    await bilde(pc, 'vf1-bekreftelse')
    await dialog.getByRole('button', { name: 'Send forespørsel' }).click()
    await innen(10_000, 'forespørselen i databasen', async () => foresporselFor(NAVN.alma, D_GI) !== '')
    f1 = foresporselFor(NAVN.alma, D_GI)
    mottaker1 = aktivMottaker(f1)
    krev(mottaker1, 'ingen er spurt')
    // Merket på vakten, og status med «Trekk forespørselen» i boblen; ikke hvem som er spurt.
    await innen(10_000, 'merket på vakten', async () => (await celle(pc, NAVN.alma, D_GI).locator('[data-foresporsel]').count()) > 0 || (await pc.locator(`[data-foresporsel]`).count()) > 0)
    await apneBoble(pc, NAVN.alma, D_GI)
    const tekst = await boble(pc).innerText()
    krev(/Søker etter noen som kan overta vakten/.test(tekst) && /fortsatt ansvar/.test(tekst), `boblen: ${tekst}`)
    krev(!tekst.includes(navnFor(mottaker1)), 'boblen sier hvem som er spurt')
    krev(await boble(pc).getByRole('button', { name: 'Trekk forespørselen' }).isVisible(), '«Trekk forespørselen» mangler')
    await bilde(pc, 'vf1-status')
    await lukkBoble(pc)
    return `spurt: ${navnFor(mottaker1)}`
  })

  await qa.punkt('VF2 Mottakeren: prøvehjelpen sier hvem, vinduet av seg selv ved «Vis som», Escape svarer ikke, banneret står', async () => {
    // Alma (testmiljø, systemarkitekt): hvem som har forespørselen nå, så den som prøver vet hvem hen skal vise som.
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    const hjelp = pc.locator('.vfliste .vfprove__mottaker')
    await innen(15_000, 'hvem som er spurt', async () => (await hjelp.count()) > 0)
    krev((await hjelp.first().innerText()).includes(navnFor(mottaker1)), `prøvehjelpen: ${await hjelp.first().innerText()}`)
    // Et nytt valg i «Vis som», uten å laste siden på nytt: vinduet kommer for den nye.
    await som(pc, navnFor(mottaker1))
    await innen(15_000, 'vinduet', () => vindu(pc).isVisible())
    const tekst = enLinje(await vindu(pc).innerText())
    krev(/Kan du overta Vakt 1/.test(tekst) && /Svar innen/.test(tekst), `vinduet: ${tekst}`)
    krev(!tekst.includes(NAVN.alma), 'vinduet sier hvem som gir bort vakten')
    const fokus = await pc.evaluate(() => document.activeElement?.textContent ?? '')
    krev(fokus === 'Bestem senere', `fokus på «${fokus}», ikke «Bestem senere»`)
    await bilde(pc, 'vf2-vindu')
    await pc.keyboard.press('Escape')
    await innen(5_000, 'vinduet lukket', async () => !(await vindu(pc).isVisible()))
    krev(aktivMottaker(f1) === mottaker1, 'Escape svarte')
    await tilForsiden(pc)
    await innen(10_000, 'banneret', () => banner(pc).isVisible())
    krev(!(await vindu(pc).isVisible()), 'vinduet kom igjen på forsiden')
    await bilde(pc, 'vf2-banner')
    await tilForsiden(pc)
    await innen(10_000, 'banneret igjen', () => banner(pc).isVisible())
    krev(!(await vindu(pc).isVisible()), 'vinduet kom igjen')
  })

  let mottaker2 = ''
  await qa.punkt('VF3 Prøvehjelpen: «Hopp til svarfristen» gir forespørselen videre', async () => {
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    const liste = pc.locator('.vfliste')
    await innen(15_000, 'Min plan med forespørselen', () => liste.isVisible())
    await bilde(pc, 'vf3-min-plan')
    await liste.getByRole('button', { name: 'Hopp til svarfristen' }).first().click()
    await innen(15_000, 'en ny mottaker', async () => !['', mottaker1].includes(aktivMottaker(f1)))
    mottaker2 = aktivMottaker(f1)
    await innen(10_000, 'borte for den forrige', async () => (await pc.locator('.vfliste__inn .vfkort').count()) === 0)
    return `videre til ${navnFor(mottaker2)}`
  })

  await qa.punkt('VF4 Den neste overtar vakten fra Min plan', async () => {
    // «Vis som» er en inngang: vinduet kommer; «Bestem senere», og svaret gis i Min plan.
    await som(pc, navnFor(mottaker2))
    await innen(15_000, 'vinduet', () => vindu(pc).isVisible())
    await vindu(pc).getByRole('button', { name: 'Bestem senere' }).click()
    await innen(5_000, 'vinduet lukket', async () => !(await vindu(pc).isVisible()))
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    const kort = pc.locator('.vfliste .vfkort').first()
    await innen(15_000, 'kortet', () => kort.isVisible())
    await kort.getByRole('button', { name: 'Overta vakten' }).click()
    await innen(15_000, 'vakten flyttet', async () => vaktI(navnFor(mottaker2), D_GI) === 'vakt1' && vaktI(NAVN.alma, D_GI) === '')
    await innen(10_000, 'utfallet', async () => /Du har overtatt Vakt 1/.test(enLinje(await pc.locator('.vfliste').innerText())))
    await bilde(pc, 'vf4-overtatt')
  })

  await qa.punkt('VF5 «Bytt vakt»: fremhevingen, lista, bekreftelsen, og kollegaen godtar', async () => {
    await som(pc, NAVN.alma)
    await tilVisning(pc, 'm', D_ALMA)
    await apneBoble(pc, NAVN.alma, D_ALMA)
    await boble(pc).getByRole('button', { name: 'Bytt vakt' }).click()
    const linje = pc.getByRole('region', { name: 'Bytt vakt' })
    await innen(15_000, 'lista', async () => (await linje.locator('.byttelinje__valg').count()) > 0)
    await innen(5_000, 'markert', async () => (await pc.locator('[data-byttemal="gyldig"]').count()) > 0)
    const modus = await pc.evaluate(() => document.documentElement.getAttribute('data-byttemodus'))
    krev(modus === 'klar', `byttemodus: ${modus}`)
    await bilde(pc, 'vf5-byttemodus')
    // Jonas, den første vakten hans: bekreftelsen.
    await linje.locator('.byttelinje__valg', { hasText: NAVN.jonas }).first().click()
    const dialog = vindu(pc)
    await innen(5_000, 'bekreftelsen', () => dialog.isVisible())
    const bekreftelse = enLinje(await dialog.innerText())
    krev(/Spørre .*Jonas om å bytte vakt\?/.test(enLinje(await dialog.locator('.modallag__tittel').innerText())), `tittelen: ${bekreftelse}`)
    krev(/Hvis Jonas godtar, får du Vakt 1 \S+ \d+\. \S+ i stedet for \S+ \d+\. \S+\./.test(bekreftelse), `setningen: ${bekreftelse}`)
    krev(!/Vaktplanen endres først/.test(bekreftelse), 'teksten om når planen endres står fortsatt')
    await bilde(pc, 'vf5-bekreftelse')
    await dialog.getByRole('button', { name: 'Send forslaget' }).click()
    await innen(10_000, 'forslaget', async () => foresporselFor(NAVN.alma, D_ALMA) !== '')
    const f = foresporselFor(NAVN.alma, D_ALMA)
    krev(aktivMottaker(f) === id(NAVN.jonas), 'Jonas er ikke spurt')
    // Jonas godtar i vinduet, som kommer av seg selv når han vises.
    await som(pc, NAVN.jonas)
    await innen(15_000, 'vinduet', () => vindu(pc).isVisible())
    const mottatt = enLinje(await vindu(pc).innerText())
    krev(/Vil du bytte vakt med .*Alma\?/.test(enLinje(await vindu(pc).locator('.modallag__tittel').innerText())), `tittelen: ${mottatt}`)
    krev(/Alma spør om du kan ta Vakt 1 \S+ \d+\. \S+ i stedet for \S+ \d+\. \S+\./.test(mottatt), `byttesetningen: ${mottatt}`)
    krev(/Dine nærmeste vakter/.test(mottatt) && /Svar innen (kl\. \d\d\.\d\d|ca\. \d+ dager)/.test(mottatt), `vinduet: ${mottatt}`)
    await bilde(pc, 'vf5-mottaker')
    // Smal skjerm: vinduet med pillene får plass uten å rulle sidelengs, og datoen inne i hver pille står på én linje.
    await pc.setViewportSize({ width: 390, height: 844 })
    await innen(5_000, 'pillene på mobil', async () => (await vindu(pc).locator('.vfpille').first().isVisible()))
    const smal = await vindu(pc).evaluate((d: HTMLElement) => {
      const datoer = [...d.querySelectorAll('.vfpille__dato')] as HTMLElement[]
      const linje = (e: HTMLElement) => e.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(e).fontSize)
      const innenfor = [...d.querySelectorAll('.vfpille')].every((p) => p.getBoundingClientRect().right <= d.getBoundingClientRect().right + 1)
      return { over: d.scrollWidth - d.clientWidth, enLinje: datoer.every(linje), innenfor, antall: datoer.length }
    })
    krev(smal.over <= 1 && smal.enLinje && smal.innenfor && smal.antall > 0, `pillene på mobil: ${JSON.stringify(smal)}`)
    await bilde(pc, 'vf5-mottaker-mobil')
    await pc.setViewportSize({ width: 1440, height: 1000 })
    await vindu(pc).getByRole('button', { name: 'Godta bytte' }).click()
    await innen(15_000, 'byttet', async () => vaktI(NAVN.jonas, D_ALMA) === 'vakt1' && vaktI(NAVN.alma, D_JONAS) === 'vakt1')
    await pc.keyboard.press('Escape')
    // Bjella: vakten som pille, og hvem varselet gjelder (testmiljø).
    await pc.locator('button[aria-label^="Varsler"]').first().click()
    const varsler = pc.getByRole('dialog', { name: 'Varsler' })
    await innen(10_000, 'pillen i bjella', async () => (await varsler.locator('.varsel__tittel .vfpille').count()) > 0)
    const iBjella = enLinje(await varsler.innerText())
    krev(/Du har nå Vakt 1 \S+ \d+\. \S+ i stedet for \S+ \d+\. \S+\./.test(iBjella) && iBjella.includes(`til ${NAVN.jonas}`), `bjella: ${iBjella.slice(0, 400)}`)
    await bilde(pc, 'vf5-bjella')
    await pc.keyboard.press('Escape')
  })

  await qa.punkt('VF6 Dra en egen vakt over en kollegas: bekreftelsen, Escape avbryter', async () => {
    // Etter byttet i VF5 har Alma Vakt 1 på Jonas' dag, og Jonas på Almas (punktet kan også kjøres alene).
    const almasDag = vaktI(NAVN.alma, D_ALMA) ? D_ALMA : D_JONAS
    const jonasDag = almasDag === D_ALMA ? D_JONAS : D_ALMA
    await som(pc, NAVN.alma)
    await tilVisning(pc, 'u', almasDag)
    const kilde = pc.locator(`[data-oppforing="${oppforingFor(NAVN.alma, almasDag)}"]`).first()
    const mal = pc.locator(`[data-oppforing="${oppforingFor(NAVN.jonas, jonasDag)}"]`).first()
    await innen(10_000, 'vaktene', async () => (await kilde.count()) > 0 && (await mal.count()) > 0)
    krev((await kilde.getAttribute('data-bytt')) !== null, 'vakten kan ikke dras til et bytte')
    const a = (await kilde.boundingBox())!
    const b = (await mal.boundingBox())!
    await pc.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await pc.mouse.down()
    await pc.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 })
    await innen(10_000, 'byttemodus', async () => (await pc.evaluate(() => document.documentElement.getAttribute('data-byttemodus'))) === 'klar')
    await pc.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
    await bilde(pc, 'vf6-dra')
    await pc.mouse.up()
    await innen(5_000, 'bekreftelsen', () => vindu(pc).isVisible())
    await bilde(pc, 'vf6-bekreftelse')
    await pc.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => !(await vindu(pc).isVisible()))
    await pc.keyboard.press('Escape')
    await innen(5_000, 'byttemodus av', async () => (await pc.evaluate(() => document.documentElement.getAttribute('data-byttemodus'))) === null)
    krev(foresporselFor(NAVN.alma, almasDag) === '', 'et forslag ble sendt')
  })

  await qa.punkt('VF7 Mobil, mørkt: banneret og vinduet som ark', async () => {
    // En ny forespørsel til Henrik, sendt som Alma.
    vakter([[NAVN.alma, arbeidsdag(15)]])
    await som(pc, NAVN.alma)
    await tilVisning(pc, 'u', arbeidsdag(15))
    await apneBoble(pc, NAVN.alma, arbeidsdag(15))
    await boble(pc).getByRole('button', { name: 'Gi bort vakten' }).click()
    await vindu(pc).getByRole('button', { name: 'Send forespørsel' }).click()
    await innen(10_000, 'forespørselen', async () => foresporselFor(NAVN.alma, arbeidsdag(15)) !== '')
    const f7 = foresporselFor(NAVN.alma, arbeidsdag(15))
    const m = aktivMottaker(f7)
    await som(pc, navnFor(m))
    // Vinduet kom alt på PC-en ved «Vis som»; som usett igjen, så det kommer av seg selv på mobilen.
    await innen(15_000, 'vinduet på PC', () => vindu(pc).isVisible())
    await pc.keyboard.press('Escape')
    await innen(10_000, 'merket sett', async () => lokalSql(s, `select count(*) from personal.vaktforesporsel_mottakere where foresporsel_id = '${f7}' and vist_kl is not null`) === '1')
    sql(`update personal.vaktforesporsel_mottakere set vist_kl = null where foresporsel_id = '${f7}'`)
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await medForesporslene(mobil)
    await mobil.goto(`${miljo.url}/#/`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await innen(15_000, 'vinduet', () => vindu(mobil).isVisible())
    await bilde(mobil, 'vf7-vindu-mobil')
    await vindu(mobil).getByRole('button', { name: 'Bestem senere' }).tap()
    await innen(10_000, 'banneret', () => banner(mobil).isVisible())
    await bilde(mobil, 'vf7-banner-mobil')
    const bredde = await mobil.evaluate(() => document.documentElement.scrollWidth)
    krev(bredde <= 390, `siden er bredere enn skjermen (${bredde})`)
    const iBanneret = enLinje(await banner(mobil).innerText())
    krev(/Kan du overta Vakt 1/.test(iBanneret) && /Svar innen/.test(iBanneret), `banneret: ${iBanneret}`)
    // Svaret gis rett i banneret: avslaget sender vakten videre, og utfallet står der til det lukkes.
    await banner(mobil).getByRole('button', { name: 'Avslå' }).tap()
    await innen(15_000, 'avslaget', async () => aktivMottaker(f7) !== m)
    await innen(5_000, 'utfallet i banneret', () => banner(mobil).getByRole('button', { name: 'Lukk' }).isVisible())
    await bilde(mobil, 'vf7-banner-svart')
  })

  await qa.punkt('VF8 Bytte med en som har fri: klokkene, bekreftelsen, svar mens hen har fri, varslingen, og bortfallet', async () => {
    qa.side = pc
    rydd()
    const D_HENRIK = arbeidsdag(11)
    vakter([
      [NAVN.alma, D_ALMA],
      [NAVN.jonas, D_JONAS],
      [NAVN.sanna, D_SANNA],
      [NAVN.henrik, D_HENRIK],
    ])
    ferie(NAVN.sanna, 12)
    // Henrik er tilbake fredag kl. 11, dagen før helgen før Almas vakt: under halvparten av normal tid til sluttfristen.
    ferie(NAVN.henrik, 18)
    sql(
      erstattDagene(
        ['fagmiljo_id', 'medarbeider_id', 'dato', 'status_id', 'regelversjon', 'fra_min', 'til_min'],
        [`('${sandkasse}', '${id(NAVN.henrik)}', '${dag(4)}', 'borte', (personal.oppsett_for('${sandkasse}', '${dag(4)}')).versjon, 480, 660)`],
      ),
    )
    const linje = pc.getByRole('region', { name: 'Bytt vakt' })
    const valget = (navn: string) => linje.locator('.byttelinje__valg', { hasText: navn })
    const start = async (navn: string, d: string) => {
      await som(pc, navn)
      await tilVisning(pc, 'm', d)
      await apneBoble(pc, navn, d)
      await boble(pc).getByRole('button', { name: 'Bytt vakt' }).click()
      await innen(15_000, 'lista', async () => (await linje.locator('.byttelinje__valg').count()) > 0)
    }
    const bekreftSanna = async (fra: string, d: string) => {
      await valget(NAVN.sanna).click()
      await innen(5_000, 'bekreftelsen', () => vindu(pc).isVisible())
      const t = enLinje(await vindu(pc).innerText())
      krev(/Sanna er for tiden utilgjengelig, og varsles først mandag \d+\. januar kl\. 08\.00\./.test(t) && /Forventet svarfrist er/.test(t) && !/ferie/i.test(t), `bekreftelsen: ${t}`)
      if (fra === NAVN.alma) await bilde(pc, 'vf8-bekreftelse-utsatt')
      await vindu(pc).getByRole('button', { name: 'Bekreft forespørsel' }).click()
      await innen(10_000, 'forespørselen', async () => foresporselFor(fra, d) !== '')
      return foresporselFor(fra, d)
    }

    await start(NAVN.alma, D_ALMA)
    const klokke = async (navn: string, d: string) => pc.locator(`[data-oppforing="${oppforingFor(navn, d)}"]`).first().getAttribute('data-byttevarsling')
    await innen(5_000, 'klokkene', async () => (await klokke(NAVN.sanna, D_SANNA)) === 'utsatt')
    krev((await klokke(NAVN.henrik, D_HENRIK)) === 'begrenset' && (await klokke(NAVN.jonas, D_JONAS)) === null, 'klokkene på Henrik og Jonas')
    krev(/Utsatt varsling:.*Begrenset tid:/.test(enLinje(await linje.innerText())), 'forklaringen mangler')
    await bilde(pc, 'vf8-klokkene')
    await pc.setViewportSize({ width: 390, height: 844 })
    await pc.waitForTimeout(300)
    await bilde(pc, 'vf8-klokkene-mobil')
    await pc.setViewportSize({ width: 1440, height: 1000 })
    await valget(NAVN.henrik).click()
    await innen(5_000, 'bekreftelsen', () => vindu(pc).isVisible())
    krev(/Begrenset tid til å svare Henrik får omtrent \d arbeidstimer/.test(enLinje(await vindu(pc).innerText())), `begrenset: ${enLinje(await vindu(pc).innerText())}`)
    await bilde(pc, 'vf8-bekreftelse-begrenset')
    await vindu(pc).getByRole('button', { name: 'Avbryt' }).click()
    const eldst = await bekreftSanna(NAVN.alma, D_ALMA)
    krev(aktivMottaker(eldst) === '', 'Sanna er varslet mens hun har fri')
    await apneBoble(pc, NAVN.alma, D_ALMA)
    krev(/Venter på varsling/.test(await boble(pc).innerText()), 'boblen hos den som spurte')
    await bilde(pc, 'vf8-boble-venter')
    await lukkBoble(pc)
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    await innen(15_000, 'Min plan', async () => /Venter på varsling/.test(enLinje(await pc.locator('.vfliste').innerText())))
    await bilde(pc, 'vf8-min-plan-venter')

    // Jonas foreslår det samme, uten å få vite om Alma.
    await start(NAVN.jonas, D_JONAS)
    const nyest = await bekreftSanna(NAVN.jonas, D_JONAS)

    // Sanna, mens hun har fri: verken vindu eller banner, men begge i Min plan, og i boblen for sin egen vakt.
    await som(pc, NAVN.sanna)
    await tilForsiden(pc)
    await pc.waitForTimeout(1500)
    krev(!(await vindu(pc).isVisible()) && !(await banner(pc).isVisible()), 'vinduet eller banneret kom mens hun har fri')
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    const gruppe = pc.getByRole('group', { name: '2 forslag om samme vakt' })
    await innen(15_000, 'gruppen', () => gruppe.isVisible())
    await bilde(pc, 'vf8-gruppe')
    await pc.setViewportSize({ width: 390, height: 844 })
    await pc.waitForTimeout(300)
    await bilde(pc, 'vf8-gruppe-mobil')
    await pc.setViewportSize({ width: 1440, height: 1000 })
    await tilVisning(pc, 'u', D_SANNA)
    await apneBoble(pc, NAVN.sanna, D_SANNA)
    krev(/To kolleger foreslår/.test(await boble(pc).innerText()) && (await boble(pc).getByRole('button', { name: 'Gi bort vakten' }).isVisible()), 'boblen for den egne vakten')
    await bilde(pc, 'vf8-boble-mottaker')
    await boble(pc).getByRole('button', { name: 'Se forespørslene' }).click()
    await innen(5_000, 'vinduet', () => vindu(pc).isVisible())
    await vindu(pc).getByRole('button', { name: 'Bestem senere' }).click()

    // Tilbake på jobb, fra den nyeste forespørselen: den eldste varsles, den andre faller bort. (Bjella går til den som vises
    // idet noe skjer, så den prøves her hos Jonas; teksten til kollegaen i `vaktforesporselendepunkt.test.ts`.)
    await som(pc, NAVN.jonas)
    await pc.goto(`${miljo.url}/#/personal/min-plan`)
    await pc.locator('.vfliste').getByRole('button', { name: 'Hopp til varslingen' }).first().click()
    await innen(15_000, 'varslet', async () => aktivMottaker(eldst) === id(NAVN.sanna))
    krev(lokalSql(s, `select tilstand from personal.vaktforesporsler where id = '${nyest}'`) === 'bortfalt', 'den nyeste falt ikke bort')
    await pc.locator('button[aria-label^="Varsler"]').first().click()
    const varsler = pc.getByRole('dialog', { name: 'Varsler' })
    await innen(20_000, 'bortfallet i bjella', async () => /Vaktbyttet er ikke lenger mulig/.test(enLinje(await varsler.innerText())))
    await bilde(pc, 'vf8-bjella')
    await pc.keyboard.press('Escape')
    await som(pc, NAVN.sanna)
    await innen(15_000, 'vinduet', () => vindu(pc).isVisible())
    const t = enLinje(await vindu(pc).innerText())
    krev(/Alma spør/.test(t) && !/Jonas/.test(t) && /Svar innen/.test(t), `vinduet: ${t}`)
    await bilde(pc, 'vf8-varslet')
    await vindu(pc).getByRole('button', { name: 'Avslå' }).click()
    await innen(10_000, 'avslaget', async () => aktivMottaker(eldst) === '')
    krev(foresporselFor(NAVN.jonas, D_JONAS) === '', 'den som falt bort, kom tilbake')
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
