/**
 * Nettleserkontrollen av de felles aktivitetene (#701, B2–B4,
 * docs/personal-aktiviteter.md §4) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse, der funksjonen `personal-aktiviteter` står på
 * `utprøving` (systemarkitekten `qa-admin`). I et testmiljø angår
 * aktivitetene den medarbeideren «Vis som» viser, så kontrollen ser som Alma:
 *
 * - AK1 fanen «Aktiviteter»: «Ny aktivitet» hver uke fra neste tirsdag, i
 *   databasen og i Mine;
 * - AK2 kalenderen: raden i uka og tidslinjen med forklaringen, titlene i
 *   måneden og seksjonen i dagen;
 * - AK3 «Bare denne dagen» fra kalenderen: én forekomst endres, de andre står;
 * - AK4 forsiden: «Ukens aktiviteter» med en aktivitet i dag, som åpnes (#1007);
 * - AK5 funksjonen av: fanen, raden og panelet er borte, og kommer tilbake;
 * - AK6 smal skjerm med berøring og mørkt tema: måneden med titlene og
 *   vinduet, uten sidelengs rulling.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), og loggen
 * for dem, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalaktivitetnettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, tilKalenderen, visSomKollega } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const TIR = addDays(MAN, 1)
const ALMA = 'Alma Berg'
const QA = 'QA Fagmøte'

const bryter = () => lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
const FOR = bryter()
const settBryter = (tilstand: string) =>
  sql(`update public.funksjonsbrytere set tilstand = '${tilstand}' where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`,
  )
  if (FOR && bryter() !== FOR) settBryter(FOR)
  glemVisSom(s, adminId)
}
rydd()
krev(FOR === 'utprøving' || FOR === 'på', `funksjonen står på «${FOR}» i Sandkasse`)
logg(`Sandkasse ${sandkasse}, neste uke fra ${MAN}`)

/** Forekomstene av QA-aktiviteten med tittelen, som datoer, fra databasen. */
const forekomster = (tittel = QA) =>
  lokalSql(s, `select string_agg(dato::text, ',' order by dato) from personal.aktivitetsforekomster('${sandkasse}', '${I_DAG}', '${addDays(I_DAG, 120)}') where tittel = '${tittel}'`)
    .split(',')
    .filter(Boolean)
const dialog = (side: Side, navn: RegExp | string) => side.getByRole('dialog', { name: navn })

/** Lager en aktivitet i fanen: tittel, dato og eventuelt gjentakelsen (teksten i nedtrekket). */
async function nyAktivitet(side: Side, tittel: string, dato: string, gjenta?: RegExp) {
  await side.getByRole('button', { name: 'Ny aktivitet' }).first().click()
  const d = dialog(side, 'Ny aktivitet')
  await innen(5_000, 'redigeringen', () => d.isVisible())
  await d.getByLabel('Tittel').fill(tittel)
  await d.getByLabel('Dato', { exact: true }).fill(dato)
  if (gjenta) {
    const valg = d.getByLabel('Gjenta')
    const etikett = (await valg.locator('option').allInnerTexts()).find((t: string) => gjenta.test(t))
    krev(etikett, `fant ikke gjentakelsen ${gjenta}`)
    await valg.selectOption({ label: etikett })
  }
  await bilde(side, `ny-${tittel.replace(/\W+/g, '-')}`)
  await d.getByRole('button', { name: 'Lagre' }).click()
  await innen(10_000, 'lagret', async () => (await d.count()) === 0)
}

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

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  admin.on('response', async (r: Side) => {
    if (/\/rest\/v1\//.test(r.url()) && r.status() >= 400) logg(`  ${r.status()} ${r.url().split('/').pop()}: ${await r.text().catch(() => '')}`)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await gpunkt('AK1 fanen «Aktiviteter»: en ny aktivitet hver uke, i databasen og i Mine', async () => {
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    await innen(15_000, 'fanen', () => admin.getByRole('tab', { name: 'Mine' }).isVisible())
    await nyAktivitet(admin, QA, TIR, /^Hver uke på tirsdag$/)
    await innen(10_000, 'forekomstene', async () => forekomster().length >= 10)
    const n = forekomster()
    krev(n[0] === TIR && n.every((x, i) => i === 0 || addDays(n[i - 1]!, 7) === x), `ikke hver uke: ${n.slice(0, 4).join(', ')}`)
    await innen(10_000, 'i Mine', async () => (await admin.locator('.aktivitetsrad', { hasText: QA }).count()) >= 10)
    await bilde(admin, 'ak1-mine')
    return `${n.length} forekomster de neste 120 dagene, fra ${n[0]}`
  })

  await gpunkt('AK2 kalenderen: raden i uka og tidslinjen, titlene i måneden og seksjonen i dagen', async () => {
    await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
    await innen(10_000, 'seksjonen i dagen', () => admin.locator('.kalakt--dag', { hasText: QA }).isVisible())
    await bilde(admin, 'ak2-dag')
    await admin.keyboard.press('u')
    const rad = admin.locator('tr.kalakt--rad')
    await innen(10_000, 'raden i uka', () => rad.getByText(QA).first().isVisible())
    const hint = await rad.locator('.kalakt__innhold').first().getAttribute('data-hint')
    krev(hint?.includes(QA) && hint.includes('09:00–10:00'), `forklaringen: ${hint}`)
    await bilde(admin, 'ak2-uke')
    await admin.keyboard.press('m')
    await innen(10_000, 'titlene i måneden', () => admin.locator('.kalakt--maned', { hasText: QA }).first().isVisible())
    await bilde(admin, 'ak2-maned')
    await trykkTast(admin, 'l')
    await innen(15_000, 'antallet i tidslinjen', () => admin.locator('tr.kalakt--kompakt .kalakt__antall').first().isVisible())
    await bilde(admin, 'ak2-tidslinje')
    return `${await admin.locator('tr.kalakt--kompakt .kalakt__antall').count()} dager med aktiviteter i tidslinjen`
  })

  await gpunkt('AK3 «Bare denne dagen» fra kalenderen: én forekomst endres, de andre står', async () => {
    const dag = addDays(TIR, 7)
    await tilKalenderen(admin, `#/personal/kalender/dag/${dag}`)
    await admin.locator('.kalakt--dag .aktivitetsrad', { hasText: QA }).click()
    const d = dialog(admin, 'Endre aktivitet')
    await innen(10_000, 'redigeringen', () => d.isVisible())
    await d.getByLabel('Tittel').fill(`${QA} flyttet`)
    await d.getByRole('button', { name: 'Lagre' }).click()
    const valg = dialog(admin, /Endre gjentakelse/)
    await innen(5_000, 'serievalget', () => valg.isVisible())
    await bilde(admin, 'ak3-serievalg')
    await valg.getByLabel(/^Bare denne dagen/).check()
    await valg.getByRole('button', { name: 'OK' }).click()
    await innen(10_000, 'endret', async () => forekomster(`${QA} flyttet`).join() === dag)
    krev(!forekomster().includes(dag) && forekomster().includes(TIR) && forekomster().includes(addDays(dag, 7)), `seriens forekomster: ${forekomster().slice(0, 4).join(', ')}`)
    await innen(10_000, 'den nye tittelen i dagen', () => admin.locator('.kalakt--dag', { hasText: `${QA} flyttet` }).isVisible())
  })

  await gpunkt('AK4 forsiden: «Ukens aktiviteter» viser en aktivitet i dag, og den åpnes', async () => {
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    await innen(15_000, 'fanen', () => admin.getByRole('tab', { name: 'Mine' }).isVisible())
    await nyAktivitet(admin, 'QA I dag', I_DAG)
    await admin.goto(`${miljo.url}/#/`)
    const panel = admin.getByRole('region', { name: 'Ukens aktiviteter' })
    await innen(20_000, 'panelet', () => panel.getByText('QA I dag').isVisible())
    await bilde(admin, 'ak4-forsiden')
    await panel.getByText('QA I dag').click()
    await innen(10_000, 'vinduet', () => admin.getByRole('dialog', { name: /QA I dag|Endre aktivitet/ }).isVisible())
    await admin.keyboard.press('Escape')
  })

  await gpunkt('AK5 funksjonen av: fanen, raden og panelet er borte, og kommer tilbake', async () => {
    settBryter('av')
    try {
      await admin.goto(`${miljo.url}/#/`)
      await admin.reload()
      await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
      await vent(1_500)
      krev((await admin.getByRole('region', { name: 'Ukens aktiviteter' }).getByText('QA I dag').count()) === 0, 'aktiviteten står i panelet')
      await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
      krev((await admin.getByRole('tab', { name: /Aktiviteter/ }).count()) === 0, 'fanen står')
      krev((await admin.locator('.kalakt').count()) === 0, 'aktivitetene står i kalenderen')
      await bilde(admin, 'ak5-av')
    } finally {
      settBryter(FOR)
    }
    // En ny innlasting viser den lagrede visningen (her tidslinjen, med antallet), ikke nødvendigvis dagen.
    await admin.reload()
    await innen(20_000, 'tilbake', async () => (await admin.locator('.kalakt').count()) > 0)
  })

  await gpunkt('AK6 smal skjerm med berøring og mørkt tema: måneden og vinduet, uten sidelengs rulling', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil, `#/personal/kalender/dag/${TIR}`)
      const brikke = mobil.locator('.kalakt--dag .aktivitetsrad', { hasText: QA })
      await innen(15_000, 'aktiviteten i dagen', () => brikke.isVisible())
      await brikke.tap()
      await innen(10_000, 'vinduet', () => mobil.getByRole('dialog').first().isVisible())
      const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(mobil, 'ak6-smal-mork')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await mobil.context().close()
    }
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
