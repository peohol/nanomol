/**
 * Nettleserkontrollen av verktøylinjen i statusboblen når «Periode» er valgt
 * (#923; docs/personal-aktiviteter.md §14.7, A-PER-13) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse (`qa-admin` er vaktplanansvarlig der).
 *
 * - PV1 PC, uka: «Flytt» klikket med musen begynner i periodens første dag, som
 *   havner på målet (#926), og i dagen i «Denne dagen» (ingen hopp til cellen
 *   under pekeren), hele den
 *   nye plasseringen markeres, og et klikk flytter hele perioden; Angre gir
 *   den tilbake i ett steg.
 * - PV2 mobil (berøring), tidslinjen: «Flytt» begynner i periodens første dag og
 *   står i skjermen, og et trykk på en dag uka etter flytter perioden dit.
 * - PV3 «Merknad» er merknaden for hele perioden, og «Slett» fjerner hele
 *   perioden; Lås står bare i «Denne dagen».
 *
 * Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag
 * fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalperiodeverktoy.ts
 */
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikrePeriodeoppsett, sikreSandkasse, vent, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { id, celle, boble, angreNavn, angreEtter, lukkBoble } = k
const { MAN, dag: fraMan, NAVN, rydd, perioder, antallSerier, dagene, tilVisning, apneBoble, nyPeriode } = periodehjelp(s, sandkasse, k, adminId)
/** Fire uker etter `MAN`, så ingen av dagene er en helligdag rundt jul (MAN kan være uka med juledagene). */
const dag = (n: number) => fraMan(n + 28)

rydd()
logg(`Sandkasse ${sandkasse}, perioden fra ${dag(0)} (MAN ${MAN})`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
/** Cellen tastaturet og klikket står i mens et mål velges, som `person|dato`. */
const tastmal = (side: Side) => side.evaluate(() => {
  const el = document.querySelector<HTMLElement>('[data-tastmal]')
  return el ? `${el.dataset.malPerson ?? ''}|${el.dataset.malDato ?? ''}` : ''
})
/** Datoene som er markert som den nye plasseringen (målet og resten av perioden), sortert. */
const markert = (side: Side, person: string) =>
  side.evaluate(
    (p: string) =>
      [...new Set([...document.querySelectorAll<HTMLElement>(`[data-mal-person="${p}"][data-periodemal], [data-mal-person="${p}"][data-slippmal="ok"]`)].map((e) => e.dataset.malDato!))].sort().join(),
    person,
  )
const verktoy = (side: Side) => boble(side).getByRole('toolbar', { name: 'Verktøy' })
/** Perioden står i boblen («Periode» på en dag i en periode). */
const iPerioden = (side: Side) => boble(side).locator('[data-periodesammendrag]').isVisible()

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 2 })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)
  const ida = id(NAVN.ida)

  await qa.punkt('PV1 PC: «Flytt» i «Periode» begynner i periodens første dag og flytter hele perioden', async () => {
    await tilVisning(admin, 'u', dag(0))
    await nyPeriode(admin, NAVN.ida, dag(0), dag(2), 'Ferie')
    await innen(10_000, 'Ferie for Ida', async () => perioder(NAVN.ida) === `${dag(0)}..${dag(2)}|ferie`)
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1))
    await innen(10_000, '«Periode»', () => iPerioden(admin))
    krev((await verktoy(admin).getByRole('button', { name: /^Lås/ }).count()) === 0, 'Lås står i «Periode»')
    // Med musen (kontrollen av #924): når boblen lukkes, ligger en annen celle under pekeren; målet står likevel i
    // periodens første dag (den som havner på målet, #926) til musen flyttes, selv om boblen ble åpnet på dag 2.
    await verktoy(admin).getByRole('button', { name: 'Flytt', exact: true }).click()
    await innen(5_000, 'målet i periodens første dag', async () => (await tastmal(admin)) === `${ida}|${dag(0)}`)
    await vent(600)
    krev((await tastmal(admin)) === `${ida}|${dag(0)}`, `målet hoppet til ${await tastmal(admin)}`)
    const linje = await admin.getByRole('region', { name: 'Flytting' }).innerText()
    krev(/Velg hvor Ferie .* for Ida Strand skal flyttes/.test(linje.replace(/\s+/g, ' ')), `linjen: ${linje}`)
    // Med musen over onsdag (der mandag, periodens første dag, havner) markeres onsdag–fredag.
    await celle(admin, NAVN.ida, dag(3)).first().hover()
    await celle(admin, NAVN.ida, dag(2)).first().hover()
    await innen(5_000, 'den nye plasseringen markert', async () => (await markert(admin, ida)) === [dag(2), dag(3), dag(4)].join())
    await bilde(admin, 'pv1-flytt-perioden-pc')
    const forrige = await angreNavn(admin)
    await celle(admin, NAVN.ida, dag(2)).first().click()
    await innen(10_000, 'hele perioden flyttet', async () => perioder(NAVN.ida) === `${dag(2)}..${dag(4)}|ferie`)
    krev(dagene(NAVN.ida, dag(0), dag(4)) === ',,ferie,ferie,ferie', `dagene: ${dagene(NAVN.ida, dag(0), dag(4))}`)
    await angreEtter(admin, forrige)
    await innen(10_000, 'perioden tilbake', async () => perioder(NAVN.ida) === `${dag(0)}..${dag(2)}|ferie`)
    // «Denne dagen»: også der står målet i dagen etter et museklikk på «Flytt».
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1))
    await innen(10_000, '«Periode»', () => iPerioden(admin))
    await boble(admin).locator('.trinnbryter__valg', { hasText: 'Denne dagen' }).click()
    await verktoy(admin).getByRole('button', { name: 'Flytt', exact: true }).click()
    await innen(5_000, 'målet i dagen («Denne dagen»)', async () => (await tastmal(admin)) === `${ida}|${dag(1)}`)
    await vent(600)
    krev((await tastmal(admin)) === `${ida}|${dag(1)}`, `målet hoppet til ${await tastmal(admin)} («Denne dagen»)`)
    await admin.keyboard.press('Escape')
    await innen(5_000, 'flyttingen avbrutt', async () => (await tastmal(admin)) === '')
    return perioder(NAVN.ida)
  })

  await qa.punkt('PV2 mobil: tidslinjen hopper ikke, og et trykk uka etter flytter hele perioden', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    try {
      await mobil.goto(`${miljo.url}/#/`)
      await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
      if ((await arbeidsfagmiljoet(mobil)) !== SANDKASSE) await byttFagmiljo(mobil, SANDKASSE)
      await tilVisning(mobil, 'd', dag(1))
      const bryter = mobil.locator('.trinnbryter', { has: mobil.getByRole('slider', { name: 'Visning' }) })
      await bryter.locator('.trinnbryter__valg', { hasText: /^L$/ }).tap()
      await innen(10_000, 'tidslinjen', async () => /^Tidslinje$/.test((await mobil.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''))
      const c = celle(mobil, NAVN.ida, dag(1)).first()
      await c.evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'center', inline: 'center' }))
      await c.tap()
      await innen(5_000, 'statusboblen', () => boble(mobil).isVisible())
      await k.svarHva(mobil, 'Hele perioden')
      await innen(10_000, '«Periode»', () => iPerioden(mobil))
      await verktoy(mobil).getByRole('button', { name: 'Flytt', exact: true }).tap()
      await innen(5_000, 'målet i periodens første dag', async () => (await tastmal(mobil)) === `${ida}|${dag(0)}`)
      const boks = await celle(mobil, NAVN.ida, dag(0)).first().boundingBox()
      krev(!!boks && boks.x >= 0 && boks.x + boks.width <= 390 && boks.y >= 0 && boks.y + boks.height <= 844, `dagen står ikke i skjermen: ${JSON.stringify(boks)}`)
      const mal = celle(mobil, NAVN.ida, dag(7)).first()
      await mal.evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'center', inline: 'center' }))
      await vent(200)
      await bilde(mobil, 'pv2-flytt-perioden-mobil')
      await mal.tap()
      await innen(10_000, 'hele perioden flyttet', async () => perioder(NAVN.ida) === `${dag(7)}..${dag(9)}|ferie`)
      krev(dagene(NAVN.ida, dag(0), dag(2)) === ',,', `de gamle dagene: ${dagene(NAVN.ida, dag(0), dag(2))}`)
    } catch (e) {
      await bilde(mobil, 'feil-PV2-mobil')
      throw e
    } finally {
      await mobil.close()
    }
    return perioder(NAVN.ida)
  })

  await qa.punkt('PV3 «Merknad» og «Slett» i «Periode» gjelder hele perioden', async () => {
    await tilVisning(admin, 'u', dag(7))
    await apneBoble(admin, NAVN.ida, dag(8))
    await innen(10_000, '«Periode»', () => iPerioden(admin))
    await verktoy(admin).getByRole('button', { name: 'Merknad', exact: true }).click()
    await boble(admin).getByLabel('Merknad for hele perioden').fill('Kurs')
    await bilde(admin, 'pv3-merknad-for-perioden')
    await boble(admin).getByRole('button', { name: 'Lagre periode' }).click()
    const merknader = () =>
      lokalSql(s, `select coalesce(string_agg(coalesce(merknad, ''), ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${ida}' and dato between '${dag(7)}' and '${dag(9)}'`)
    await innen(10_000, 'merknaden hver dag', async () => merknader() === 'Kurs,Kurs,Kurs')
    await lukkBoble(admin).catch(() => undefined)
    await apneBoble(admin, NAVN.ida, dag(9))
    await innen(10_000, '«Periode»', () => iPerioden(admin))
    const forrige = await angreNavn(admin)
    await verktoy(admin).getByRole('button', { name: 'Slett', exact: true }).click()
    await innen(10_000, 'perioden borte', async () => antallSerier(NAVN.ida) === 0 && dagene(NAVN.ida, dag(7), dag(9)) === ',,')
    await lukkBoble(admin).catch(() => undefined)
    await angreEtter(admin, forrige)
    await innen(10_000, 'perioden tilbake', async () => dagene(NAVN.ida, dag(7), dag(9)) === 'ferie,ferie,ferie' && merknader() === 'Kurs,Kurs,Kurs')
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
