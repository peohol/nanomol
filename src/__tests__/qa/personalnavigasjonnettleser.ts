/**
 * Nettleserkontrollen av navigasjonen i Personal (#925) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse:
 *
 * - NV1 menyen under «Personal» har sidene rollen ser, de samme som fanene:
 *   alle seks for den lokale administratoren, og bare Kalender og Min plan
 *   (og Aktiviteter med funksjonen) for en kollega i «Vis som»;
 * - NV2 «Tilbake til forsiden» står øverst; et bytte av fane legger ingenting
 *   i historikken, så knappen og nettleserens tilbake går til forsiden;
 * - NV3 ut av Personal og inn igjen: kalenderen står i tidslinjen på datoen
 *   den sto, også etter en fagside og nettleserens tilbake, og `#/personal`
 *   åpner siden brukeren sist var på (Vaktfordeling);
 * - NV4 de eldre adressene under `#/kalender`, også fra varslene, skrives om
 *   til sidene under `#/personal/`;
 * - NV5 mobil i mørkt tema: knappen og fanene øverst;
 * - NV6 ingen feil i konsollen.
 *
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=NV1,NV3] npx vite-node src/__tests__/qa/personalnavigasjonnettleser.ts
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kjorMigrasjon, krev, qapunkter, rapport, SANDKASSE, sikreSandkasse, tilAdressen, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const I_DAG = todayIn('Europe/Oslo')
/** En dag et kvartal fram, så kalenderen tydelig ikke står på i dag. */
const SENERE = addDays(I_DAG, 95)

/** Visningsvalgene på kontoen og «Vis som», så hver kjøring begynner likt. */
function rydd() {
  lokalSql(s, `delete from public.brukerinnstillinger where bruker_id = '${adminId}' and nokkel = 'personal.kalender.${sandkasse}'`)
  glemVisSom(s, adminId)
}

const qa = qapunkter()
const fpunkt = qa.punkt
const miljo = await apneTestmiljo()
const konsoll: string[] = []
async function nySide(valg: Record<string, unknown>): Promise<Side> {
  const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
  side.on('pageerror', (e: Error) => konsoll.push(e.message))
  side.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  return side
}

const hash = (side: Side): Promise<string> => side.evaluate(() => location.hash)
const faner = (side: Side) => side.getByRole('navigation', { name: 'Kalender', exact: true })
const valgtFane = (side: Side): Promise<string> => faner(side).locator('a[aria-current="page"]').innerText()
const tittel = (side: Side): Promise<string> => side.locator('.kalender .kal__tittel').first().innerText()
async function kalenderKlar(side: Side) {
  await innen(20_000, 'kalenderen', async () => (await side.locator('.kalender').count()) > 0 && (await side.locator('.kal__henter').count()) === 0)
}

/** Åpner hovedmenyen og undermenyen «Personal», og gir navnene på valgene der. */
async function personalmenyen(side: Side): Promise<string[]> {
  const knapp = side.locator('button.menyknapp')
  if ((await knapp.getAttribute('aria-expanded')) !== 'true') await knapp.click()
  const meny = side.getByRole('navigation', { name: 'Meny', exact: true })
  // Menyen husker nivået den sist sto på: først opp til hovedmenyen.
  for (const etikett of ['Til hovedmenyen', /^Tilbake til/]) {
    const opp = meny.getByRole('button', { name: etikett })
    if (await opp.count()) await opp.first().click()
  }
  await meny.getByRole('button', { name: /^Personal/ }).first().click()
  await vent(600)
  return meny.locator('.menyniva a.menyvalg .menyvalg__navn').allInnerTexts()
}

try {
  rydd()
  const admin = await nySide({ viewport: { width: 1440, height: 900 } })
  qa.side = admin

  await fpunkt('NV1 menyen under «Personal» har sidene rollen ser, de samme som fanene', async () => {
    await tilAdressen(admin, '#/')
    const valg = await personalmenyen(admin)
    await bilde(admin, 'nv1-meny-administrator')
    krev(valg.join('|').startsWith('Kalender|Min plan'), `valgene ${valg.join(', ')}`)
    for (const navn of ['Vaktfordeling', 'Medarbeidere', 'Regler']) krev(valg.includes(navn), `${navn} mangler: ${valg.join(', ')}`)
    // Valget går rett til siden.
    await admin.getByRole('navigation', { name: 'Meny', exact: true }).getByRole('link', { name: 'Vaktfordeling' }).click()
    await innen(10_000, 'Vaktfordeling', async () => (await hash(admin)) === '#/personal/vaktfordeling')
    await innen(10_000, 'fanen', async () => (await valgtFane(admin)) === 'Vaktfordeling')
    const fanenavn = await faner(admin).locator('a').allInnerTexts()
    krev(JSON.stringify(fanenavn) === JSON.stringify(valg), `fanene ${fanenavn.join(', ')} ≠ menyen ${valg.join(', ')}`)
    // En kollega i «Vis som»: menyen følger rollen.
    const visSom = admin.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption('reader')
    await innen(15_000, 'fanene for en kollega', async () => !(await faner(admin).locator('a', { hasText: 'Vaktfordeling' }).count()))
    const somKollega = await personalmenyen(admin)
    await bilde(admin, 'nv1-meny-kollega')
    await admin.keyboard.press('Escape')
    krev(!somKollega.includes('Vaktfordeling') && !somKollega.includes('Medarbeidere') && !somKollega.includes('Regler'), `som kollega: ${somKollega.join(', ')}`)
    glemVisSom(s, adminId)
    return `administrator: ${valg.join(', ')}; kollega: ${somKollega.join(', ')}`
  })

  await fpunkt('NV2 «Tilbake til forsiden» øverst; fanene legger ingenting i historikken', async () => {
    await admin.goto(`${miljo.url}/#/`)
    await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await personalmenyen(admin)
    await admin.getByRole('navigation', { name: 'Meny', exact: true }).getByRole('link', { name: 'Kalender' }).click()
    await kalenderKlar(admin)
    const tilbake = admin.getByRole('button', { name: 'Tilbake til forsiden' })
    await innen(5_000, '«Tilbake til forsiden»', () => tilbake.isVisible())
    await bilde(admin, 'nv2-tilbake-kalender')
    const lengde: number = await admin.evaluate(() => history.length)
    for (const fane of ['Min plan', 'Vaktfordeling', 'Kalender', 'Medarbeidere']) {
      await faner(admin).getByRole('link', { name: fane }).click()
      await innen(10_000, fane, async () => (await valgtFane(admin)) === fane)
    }
    krev((await admin.evaluate(() => history.length)) === lengde, 'et bytte av fane la noe i historikken')
    krev(await tilbake.isVisible(), 'knappen er borte på Medarbeidere')
    await tilbake.click()
    await innen(10_000, 'forsiden', async () => ['#/', '', '#'].includes(await hash(admin)))
    // Nettleserens tilbake gjør det samme.
    await admin.goForward()
    await innen(10_000, 'Medarbeidere igjen', async () => (await hash(admin)) === '#/personal/medarbeidere')
    await admin.goBack()
    await innen(10_000, 'forsiden med tilbake', async () => ['#/', '', '#'].includes(await hash(admin)))
    return `${lengde} oppføringer før og etter fire faner`
  })

  await fpunkt('NV3 ut av Personal og inn igjen: kalenderen står der den sto, og #/personal åpner siden man sist var på', async () => {
    // Tidslinjen et kvartal fram.
    await tilAdressen(admin, `#/personal/kalender/dag/${SENERE}`)
    await kalenderKlar(admin)
    await admin.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await admin.keyboard.press('l')
    await innen(15_000, 'tidslinjen', async () => (await admin.locator('.kalender .rutenett--tidslinje').count()) > 0)
    await vent(800)
    const for_ = await tittel(admin)
    await bilde(admin, 'nv3-for')
    // Til en fagside fra menyen, og tilbake til forsiden med nettleserens tilbake.
    await tilAdressen(admin, '#/stoffregister')
    await innen(10_000, 'stoffregisteret', async () => (await admin.locator('.personalside').count()) === 0)
    await admin.goto(`${miljo.url}/#/`)
    await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    // Inn igjen fra menyen.
    await personalmenyen(admin)
    await admin.getByRole('navigation', { name: 'Meny', exact: true }).getByRole('link', { name: 'Kalender' }).click()
    await kalenderKlar(admin)
    await innen(15_000, 'tidslinjen igjen', async () => (await admin.locator('.kalender .rutenett--tidslinje').count()) > 0)
    await vent(800)
    const etter = await tittel(admin)
    await bilde(admin, 'nv3-etter')
    krev(etter === for_, `kalenderen sto på «${for_}», nå på «${etter}»`)
    // Vaktfordelingen, ut med nettleserens tilbake, og inn igjen med #/personal.
    await faner(admin).getByRole('link', { name: 'Vaktfordeling' }).click()
    await innen(10_000, 'Vaktfordeling', async () => (await valgtFane(admin)) === 'Vaktfordeling')
    await admin.goBack()
    await innen(10_000, 'ute av Personal', async () => !(await hash(admin)).startsWith('#/personal'))
    await tilAdressen(admin, '#/personal')
    await innen(10_000, '#/personal blir Vaktfordeling', async () => (await hash(admin)) === '#/personal/vaktfordeling')
    krev((await valgtFane(admin)) === 'Vaktfordeling', 'feil fane')
    return `«${for_}» før og etter; #/personal → Vaktfordeling`
  })

  await fpunkt('NV4 de eldre adressene under #/kalender skrives om til sidene under #/personal/', async () => {
    const ut: string[] = []
    for (const [gammel, ny] of [
      ['#/kalender', '#/personal/kalender'],
      ['#/kalender/mine', '#/personal/min-plan'],
      ['#/personal/mine-vakter', '#/personal/min-plan'],
      ['#/kalender/medarbeidere', '#/personal/medarbeidere'],
      [`#/kalender/dag/${I_DAG}/${sandkasse}`, `#/personal/kalender`],
    ] as const) {
      await admin.goto('about:blank')
      await admin.goto(`${miljo.url}/${gammel}`)
      await innen(20_000, `${gammel} → ${ny}`, async () => (await hash(admin)) === ny)
      ut.push(`${gammel} → ${ny}`)
    }
    return ut.join('; ')
  })

  await fpunkt('NV5 mobil i mørkt tema: knappen og fanene øverst', async () => {
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true })
    await tilAdressen(mobil, '#/personal/kalender')
    await kalenderKlar(mobil)
    const knapp = mobil.getByRole('button', { name: /^Tilbake til / })
    await innen(5_000, 'knappen', () => knapp.isVisible())
    const boks = await knapp.boundingBox()
    krev(boks && boks.x >= 0 && boks.x + boks.width <= 390, `knappen utenfor skjermen (${JSON.stringify(boks)})`)
    await bilde(mobil, 'nv5-mobil-moerkt')
    await mobil.close()
  })

  await fpunkt('NV6 ingen feil i konsollen', async () => {
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
