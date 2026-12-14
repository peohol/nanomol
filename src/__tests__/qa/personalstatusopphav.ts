/**
 * Nettleserkontrollen av infoknappen i statusboblen som viser hvem som la inn
 * statusen, og når (#955; docs/personal-design.md §4) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse.
 *
 * - SO1 PC, uka: en status lagt inn av `qa-admin` (planlegger) for Ida viser
 *   «Lagt inn» med navnet, rollen og tidspunktet; en ny merknad gir «Sist
 *   endret». Knappen står øverst til høyre i hodet.
 * - SO2 «Vis som» kollega Alma Berg: Almas egen status sier «Av deg», og en
 *   annens status har ingen infoknapp.
 * - SO3 mobil (berøring, mørkt tema): et trykk på knappen i arket viser det
 *   samme.
 *
 * Registreringene og kladden i Sandkasse fra 70 dager før i dag fjernes før og
 * etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalstatusopphav.ts
 */
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { boble, celle, lukkBoble, settStatus, iDb, visSomKollega, avsluttVisSom } = k
const { dag, NAVN, rydd, tilVisning, apneBoble } = periodehjelp(s, sandkasse, k, adminId)

rydd()
logg(`Sandkasse ${sandkasse}, uka fra ${dag(0)}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
const knapp = (side: Side) => boble(side).getByRole('button', { name: 'Hvem la inn statusen?' })
const tips = (side: Side) => side.locator('.tipsboble .statusopphav')

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('SO1 PC: hvem la inn statusen og hvem endret den sist, bak infoknappen øverst til høyre', async () => {
    await tilVisning(admin, 'u', dag(1))
    await settStatus(admin, NAVN.ida, dag(1), 'Hjemmekontor')
    await iDb(NAVN.ida, dag(1), 'hjemmekontor', admin)
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1))
    // Knappen står øverst til høyre i hodet.
    const hode = await boble(admin).locator('.statusboble__hode').boundingBox()
    const i = await knapp(admin).boundingBox()
    krev(hode && i && i.x + i.width > hode.x + hode.width - 40 && i.y < hode.y + 30, `infoknappen står ikke øverst til høyre (${JSON.stringify({ hode, i })})`)
    await knapp(admin).hover()
    await innen(5_000, 'opphavet', async () => /Lagt inn/.test((await tips(admin).innerText().catch(() => '')) ?? ''))
    const tekst = (await tips(admin).innerText()).replace(/\s+/g, ' ')
    krev(/Lagt inn Av .+ \((lokal administrator|vaktplanansvarlig)\) \d{1,2}\. \S+ \d{4}, \d{2}:\d{2}/.test(tekst), `teksten: ${tekst}`)
    krev(!/Sist endret/.test(tekst), `«Sist endret» før noen endring: ${tekst}`)
    await bilde(admin, 'so1-lagt-inn')

    // En merknad er en endring.
    await admin.mouse.move(5, 5)
    await boble(admin).getByRole('button', { name: 'Merknad', exact: true }).click()
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).fill('Skriver rapport')
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).press('Enter')
    await innen(10_000, 'merknaden lagret', async () => lokalSql(s, `select coalesce((select merknad from personal.oppforinger where medarbeider_id = '${k.id(NAVN.ida)}' and dato = '${dag(1)}'), '')`) === 'Skriver rapport')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1))
    await knapp(admin).hover()
    await innen(5_000, '«Sist endret»', async () => /Sist endret/.test((await tips(admin).innerText().catch(() => '')) ?? ''))
    await bilde(admin, 'so1-sist-endret')
    await lukkBoble(admin)
    return tekst
  })

  await qa.punkt('SO2 «Vis som» Alma Berg: «Av deg» på egen status, ingen infoknapp på en annens', async () => {
    await visSomKollega(admin, NAVN.alma)
    await tilVisning(admin, 'u', dag(2))
    await settStatus(admin, NAVN.alma, dag(2), 'Hjemmekontor')
    await iDb(NAVN.alma, dag(2), 'hjemmekontor', admin)
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.alma, dag(2))
    await knapp(admin).hover()
    await innen(5_000, '«Av deg»', async () => /Lagt inn\s*Av deg/.test((await tips(admin).innerText().catch(() => '')) ?? ''))
    await bilde(admin, 'so2-av-deg')
    await lukkBoble(admin)
    await celle(admin, NAVN.ida, dag(1)).first().click()
    await innen(5_000, 'Idas boble', () => boble(admin).isVisible())
    krev((await knapp(admin).count()) === 0, 'infoknappen står på en annens status for en kollega')
    await lukkBoble(admin)
    await avsluttVisSom(admin)
  })

  await qa.punkt('SO3 mobil, mørkt: et trykk på infoknappen i arket viser hvem som la inn statusen', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await tilVisning(mobil, 'd', dag(1))
    await celle(mobil, NAVN.ida, dag(1)).first().tap()
    await innen(5_000, 'arket', () => boble(mobil).isVisible())
    await knapp(mobil).tap()
    await innen(5_000, 'opphavet', async () => /Lagt inn/.test((await tips(mobil).innerText().catch(() => '')) ?? ''))
    await bilde(mobil, 'so3-mobil-moerkt')
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
