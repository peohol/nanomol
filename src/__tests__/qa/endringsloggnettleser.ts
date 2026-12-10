/**
 * Nettleserkontrollen av endringsloggen ti om gangen (issue #532,
 * docs/endringslogg.md «Slik får appen loggen»), i det lokale testmiljøet
 * (docs/qa-testmiljo.md):
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/endringsloggnettleser.ts
 *
 * Punktene: appen henter ingen side av loggen før den åpnes; loggen viser de
 * ti nyeste med fokus på den øverste; «Vis flere» henter ti til og flytter
 * fokuset til den første av dem, med tastaturet; på mobil og i mørkt tema.
 * Loggen åpnes fra valget helt nederst i hovedmenyen (#867); ingenting står
 * fast i hjørnet av vinduet for den.
 */
import { krev, lagKontroll, type Side } from './kontroll'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('endringslogg')
const PC = { viewport: { width: 1440, height: 900 } }
const MOBIL = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }
/** Pakkene med sidene av loggen (`chunkFileNames` i `vite.config.ts`). */
const SIDEPAKKE = /\/assets\/klinisk-endringslogg-\d+-/

const miljo = await apneTestmiljo()

/** Pakkene med sider av loggen siden har hentet, fra nå av. */
function sidehentinger(side: Side): string[] {
  const hentet: string[] = []
  side.on('request', (f: { url(): string }) => {
    if (SIDEPAKKE.test(f.url())) hentet.push(f.url())
  })
  return hentet
}

const foringer = (side: Side) => side.locator('dialog[open] .logg__liste > li').count()

/** Valget i hovedmenyen som åpner loggen. */
const VALGET = '.sidemeny [data-menyvalg="endringslogg"]'

/** Åpner hovedmenyen på øverste nivå (menyen husker nivået den sto på). */
async function apneMenyen(side: Side) {
  await side.locator('.menyknapp').waitFor({ timeout: 30_000 })
  await side.locator('.menyknapp').click()
  const rot = side.locator('.sidemeny .sidemeny__rot, .sidemeny .sidemeny__tilbake').first()
  while (await rot.isVisible()) await rot.click()
  await side.locator(VALGET).waitFor({ timeout: 5_000 })
  // Panelet glir inn; bildene tas når det står.
  await side.waitForTimeout(800)
}

/** Åpner loggen fra hovedmenyen. */
async function fraMenyen(side: Side) {
  await apneMenyen(side)
  await side.locator(VALGET).click()
  await side.locator('dialog[open] .loggskuff').first().waitFor({ timeout: 15_000 })
}

async function apneLoggen(side: Side) {
  // Et lag som står åpent fra før (det huskes), lukkes først.
  if (await side.locator('dialog[open]').count()) await side.keyboard.press('Escape')
  await side.goto(`${miljo.url}/#/`)
  await fraMenyen(side)
}

try {
  const pc: Side = paa(await miljo.side(PC))

  await punkt('E0 ingen versjonsknapp i hjørnet; valget står nederst i hovedmenyen med versjonen', async () => {
    await pc.goto(`${miljo.url}/#/`)
    await pc.locator('.menyknapp').waitFor({ timeout: 30_000 })
    krev((await pc.locator('.versjonspille').count()) === 0, 'versjonspillen finnes fortsatt')
    await apneMenyen(pc)
    const plass = await pc.evaluate((valget: string) => {
      const valg = document.querySelector(valget)!.getBoundingClientRect()
      const omrade = document.querySelector('.sidemeny__innhold')!.getBoundingClientRect()
      const andre = [...document.querySelectorAll('.sidemeny .menyvalg')].filter((v) => !v.matches(valget))
      return { under: omrade.bottom - valg.bottom, lavest: Math.max(...andre.map((v) => v.getBoundingClientRect().bottom)), topp: valg.top }
    }, VALGET)
    krev(plass.topp > plass.lavest, 'valget står ikke under de andre')
    krev(plass.under < 80, `${Math.round(plass.under)} px under valget`)
    const tekst = await pc.locator(VALGET).innerText()
    krev(/Endringslogg\s+v\d+\.\d+\.\d+/.test(tekst), `teksten er «${tekst}»`)
    await bilde(pc, '00-menyen-pc')
    await pc.keyboard.press('Escape')
    return tekst.replace(/\s+/g, ' ')
  })

  await punkt('E1 ingen side av loggen før den åpnes, så de ti nyeste med fokus', async () => {
    const hentet = sidehentinger(pc)
    await pc.goto(`${miljo.url}/#/`)
    await pc.locator('.menyknapp').waitFor({ timeout: 30_000 })
    // Litt tid til det appen henter av seg selv når den står.
    await pc.waitForTimeout(3_000)
    krev(hentet.length === 0, `hentet før åpning: ${hentet.join(', ')}`)
    await fraMenyen(pc)
    const antall = await foringer(pc)
    krev(antall === 10, `viser ${antall} føringer`)
    const fokus = await pc.evaluate(() => document.activeElement?.className)
    krev(fokus === 'loggskuff__tittel', `fokus på ${fokus}`)
    await bilde(pc, '01-ti-nyeste-pc')
    return `${antall} føringer, ${hentet.length} sidepakke(r) hentet ved åpning`
  })

  await punkt('E2 «Vis flere» med tastaturet henter ti til og flytter fokus til den første av dem', async () => {
    const knapp = pc.getByRole('button', { name: 'Vis flere' })
    await knapp.focus()
    await pc.keyboard.press('Enter')
    await pc.waitForFunction(() => document.querySelectorAll('dialog[open] .logg__liste > li').length === 20)
    const fokus = await pc.evaluate(() => {
      const titler = [...document.querySelectorAll('dialog[open] .loggskuff__tittel')]
      return titler.indexOf(document.activeElement as Element)
    })
    krev(fokus === 10, `fokus på føring ${fokus}`)
    await bilde(pc, '02-vis-flere-pc')
    return '20 føringer, fokus på nr. 11'
  })

  await punkt('E3 mørkt tema', async () => {
    await pc.emulateMedia({ colorScheme: 'dark' })
    await apneLoggen(pc)
    await pc.getByRole('button', { name: 'Vis flere' }).scrollIntoViewIfNeeded()
    await bilde(pc, '03-ti-nyeste-pc-moerkt')
    await pc.emulateMedia({ colorScheme: 'light' })
  })

  await punkt('E4 mobil', async () => {
    const mobil: Side = paa(await miljo.side(MOBIL))
    await mobil.goto(`${miljo.url}/#/`)
    await apneMenyen(mobil)
    await bilde(mobil, '00-menyen-mobil')
    await mobil.keyboard.press('Escape')
    await apneLoggen(mobil)
    krev((await foringer(mobil)) === 10, 'ti føringer')
    await mobil.getByRole('button', { name: 'Vis flere' }).scrollIntoViewIfNeeded()
    await bilde(mobil, '04-vis-flere-mobil')
  })
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
