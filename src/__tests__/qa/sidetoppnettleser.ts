/**
 * Nettleserkontrollen av sidetoppen (#667): sidene begynner rett under
 * toppmenyen, og fagmiljøet står i toppmenyen (`Fagmiljomeny`) i stedet for
 * øverst på sidene. I det lokale testmiljøet (docs/qa-testmiljo.md), med bare
 * syntetiske kontoer og det syntetiske Sandkasse:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/sidetoppnettleser.ts
 *
 * Punktene:
 * - T1 en konto med bare ett fagmiljø (`qa-sidetopp-vanlig`): ingen
 *   fagmiljøknapp og intet fagmiljønavn noe sted, forsiden begynner rett under
 *   toppmenyen, og «Tilpass forsiden» står under panelene;
 * - T2 systemarkitekten med flere å velge mellom: ikonet og navnet i
 *   toppmenyen til venstre for kontoen, og bytte til Sandkasse og tilbake
 *   derfra;
 * - T3 kalenderen i Sandkasse: ingen fagmiljønavn over den, og den begynner
 *   like tett under toppmenyen som forsiden;
 * - T4 mobil (390 og 320 px) og mørkt tema: knappen er bare ikonet, i
 *   trykkstørrelse, og siden blir aldri bredere enn vinduet.
 */
import { randomBytes } from 'node:crypto'
import { arbeidsfagmiljoet, byttFagmiljoITopp, FAGMILJOKNAPP } from './fagmiljovalg'
import { krev, lagKontroll, type Side } from './kontroll'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { innen, SANDKASSE, sikreSandkasse, STANDARD } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('sidetopp')
const PC = { viewport: { width: 1440, height: 900 } }
const MOBIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
/**
 * Mest luft mellom toppmenyen og det første på siden: luften under menyen
 * (14 px) og scenens egen (28 px), som over fagsidene, med litt slingring.
 * Før #667 var den 82 px på PC.
 */
const MEST_LUFT = 48

/** Luften mellom toppmenyens pille og det første elementet `velger` finner. */
const luft = (side: Side, velger: string): Promise<number> =>
  side.evaluate((v: string) => {
    const pille = document.querySelector('.toppmeny__pille')!.getBoundingClientRect()
    const forste = document.querySelector(v)!.getBoundingClientRect()
    return Math.round(forste.top - pille.bottom)
  }, velger)

const sidelengs = (side: Side): Promise<boolean> => side.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)

async function forsiden(side: Side) {
  await side.goto(`${miljoUrl()}/#/`)
  await side.locator('.forside__hovedhandling').waitFor({ timeout: 30_000 })
}

let url = ''
const miljoUrl = () => url

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const vanligpassord = randomBytes(18).toString('base64url')
await sikreTestkonto(s, 'qa-sidetopp-vanlig', vanligpassord, ['Siri', 'Sidetopp'])
sikreSandkasse(s, adminId)
const miljo = await apneTestmiljo()
url = miljo.url
try {
  await punkt('T1 bare ett fagmiljø: ingen fagmiljøknapp eller navn, forsiden rett under toppmenyen', async () => {
    const vanlig = paa(await miljo.brukerside('qa-sidetopp-vanlig', vanligpassord, PC))
    await forsiden(vanlig)
    await vanlig.waitForTimeout(1500)
    krev((await vanlig.getByRole('button', { name: FAGMILJOKNAPP }).count()) === 0, 'fagmiljøknappen vises')
    krev((await vanlig.getByText(STANDARD, { exact: true }).count()) === 0, `«${STANDARD}» står på siden`)
    krev((await vanlig.getByRole('heading', { level: 1 }).first().textContent()) === 'Forside', 'overskriften er ikke «Forside»')
    const over = await luft(vanlig, '.forside > :not(.kun-skjermleser)')
    krev(over <= MEST_LUFT, `${over} px luft over forsiden`)
    const etter: boolean = await vanlig.evaluate(() => {
      const paneler = document.querySelector('.forside__paneler')
      const tilpass = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Tilpass forsiden')
      return !!paneler && !!tilpass && !!(paneler.compareDocumentPosition(tilpass) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    krev(etter, '«Tilpass forsiden» står ikke under panelene')
    await bilde(vanlig, 't1-ett-fagmiljo-pc')
    await vanlig.context().close()
    return `${over} px luft`
  })

  const admin = paa(await miljo.brukerside('qa-admin', adminpassord, PC))
  await forsiden(admin)

  await punkt('T2 flere fagmiljøer: ikon og navn i toppmenyen, og bytte derfra', async () => {
    paa(admin)
    await innen(10_000, 'fagmiljøet i toppmenyen', async () => (await arbeidsfagmiljoet(admin)) !== '')
    const knapp = admin.getByRole('button', { name: FAGMILJOKNAPP })
    const plass = await knapp.evaluate((k: HTMLElement) => {
      const konto = document.querySelector('.kontomeny__knapp')!.getBoundingClientRect()
      return { foran: k.getBoundingClientRect().right <= konto.left, ikon: !!k.querySelector('[data-ikon]'), synlig: k.querySelector('.fagmiljomeny__navn')!.checkVisibility() }
    })
    krev(plass.foran, 'knappen står ikke til venstre for kontoen')
    krev(plass.ikon && plass.synlig, 'ikonet eller navnet mangler')
    const fra = await arbeidsfagmiljoet(admin)
    const til = fra === SANDKASSE ? STANDARD : SANDKASSE
    await knapp.click()
    await bilde(admin, 't2-meny-apen-pc')
    await admin.keyboard.press('Escape')
    await byttFagmiljoITopp(admin, til)
    krev((await admin.locator('.forside__hovedhandling').count()) === 1, 'forsiden står ikke etter byttet')
    if (til !== SANDKASSE) await byttFagmiljoITopp(admin, SANDKASSE)
    await bilde(admin, 't2-sandkasse-pc')
    return til === SANDKASSE ? `${fra} → ${til}` : `${fra} → ${til} → ${SANDKASSE}`
  })

  await punkt('T3 kalenderen: uten fagmiljønavn, like tett under toppmenyen som forsiden', async () => {
    paa(admin)
    await admin.evaluate(() => (window.location.hash = '#/personal/kalender'))
    await innen(20_000, 'kalenderen', async () => (await admin.locator('.personalside .gruppeside__hode').count()) > 0)
    const hode: string = await admin.locator('.personalside .gruppeside__hode').innerText()
    krev(!hode.includes(SANDKASSE), `«${SANDKASSE}» står over kalenderen`)
    krev((await admin.locator('.personalside .gruppeside__overtittel').count()) === 0, 'overtittelen står der')
    const over = await luft(admin, '.personalside .gruppeside__hode')
    krev(over <= MEST_LUFT, `${over} px luft over kalenderen`)
    await bilde(admin, 't3-kalender-pc')
    return `${over} px luft`
  })

  await punkt('T4 mobil og mørkt tema: bare ikonet, i trykkstørrelse, og ingen sidelengs rulling', async () => {
    const svar: string[] = []
    for (const bredde of [390, 320]) {
      const mobil = paa(await miljo.brukerside('qa-admin', adminpassord, { ...MOBIL, viewport: { ...MOBIL.viewport, width: bredde } }))
      await forsiden(mobil)
      await innen(10_000, 'fagmiljøet i toppmenyen', async () => (await arbeidsfagmiljoet(mobil)) !== '')
      const knapp = await mobil.getByRole('button', { name: FAGMILJOKNAPP }).evaluate((k: HTMLElement) => ({
        bredde: Math.round(k.getBoundingClientRect().width),
        navn: k.querySelector('.fagmiljomeny__navn')!.checkVisibility(),
      }))
      krev(!knapp.navn, `navnet står i knappen ved ${bredde} px`)
      krev(knapp.bredde >= 44, `knappen er ${knapp.bredde} px ved ${bredde} px`)
      krev(!(await sidelengs(mobil)), `forsiden ruller sidelengs ved ${bredde} px`)
      const over = await luft(mobil, '.forside > :not(.kun-skjermleser)')
      await bilde(mobil, `t4-forside-${bredde}`)
      if (bredde === 390) {
        await mobil.emulateMedia({ colorScheme: 'dark' })
        await mobil.getByRole('button', { name: FAGMILJOKNAPP }).click()
        await bilde(mobil, 't4-meny-apen-390-moerkt')
        await mobil.keyboard.press('Escape')
        await mobil.evaluate(() => (window.location.hash = '#/personal/kalender'))
        await innen(20_000, 'kalenderen', async () => (await mobil.locator('.personalside .gruppeside__hode').count()) > 0)
        krev(!(await sidelengs(mobil)), 'kalenderen ruller sidelengs')
        await bilde(mobil, 't4-kalender-390-moerkt')
      }
      svar.push(`${bredde} px: knapp ${knapp.bredde} px, ${over} px luft`)
      await mobil.context().close()
    }
    return svar.join('; ')
  })

  // Tilbake i standardfagmiljøet, så de andre kontrollene ser kontoen som før.
  paa(admin)
  await byttFagmiljoITopp(admin, STANDARD)
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
