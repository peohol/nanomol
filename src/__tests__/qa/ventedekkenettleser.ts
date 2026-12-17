/**
 * Nettleserkontrollen av venteindikatoren over innhold som hentes på nytt
 * (`Ventedekke`, #1018, docs/venteindikator.md «Henting på nytt»). I det
 * lokale testmiljøet (docs/qa-testmiljo.md):
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/ventedekkenettleser.ts
 *
 * En fagside gjøres høyere enn vinduet, hentingen av den holdes igjen, og
 * «Rediger» trykkes. Punktene: figuren kommer, står godt inne i den delen av
 * vinduet som er fri for toppmenyen og dokken, øverst på siden og rullet
 * ned, på PC og på mobil (med dokken), og er borte når siden er hentet.
 */
import { innen, krev, lagKontroll, vent, type Side } from './kontroll'
import { sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('ventedekke')
const PC = { viewport: { width: 1280, height: 800 } }
const MOBIL = { viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }
const STOFF = 'sertralin'
/** Så langt figuren minst skal stå fra kanten av det frie området. */
const MARG = 24

interface Maling {
  figur: { topp: number; bunn: number }
  fri: { topp: number; bunn: number }
  dokk: boolean
}

/** Figurens plass og den delen av vinduet som er fri for toppmenyen og dokken. */
const mal = (side: Side): Promise<Maling | null> =>
  side.evaluate(() => {
    const figur = document.querySelector('.ventedekke__lag .vent')?.getBoundingClientRect()
    if (!figur) return null
    const midt = innerHeight / 2
    let topp = 0
    let bunn = innerHeight
    for (const e of document.querySelectorAll('header.toppmeny *')) {
      const r = e.getBoundingClientRect()
      if (!r.height || !r.width || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      if (r.bottom <= midt) topp = Math.max(topp, r.bottom)
      else if (r.top >= midt) bunn = Math.min(bunn, r.top)
    }
    return { figur: { topp: figur.top, bunn: figur.bottom }, fri: { topp, bunn }, dokk: document.documentElement.hasAttribute('data-dokk') }
  })

/**
 * Åpner fagsiden høyere enn vinduet, ruller til `rull`, holder hentingen av
 * siden igjen og trykker «Rediger». Gir målingen mens figuren står, og
 * kontrollerer at den er borte når siden er hentet.
 */
async function redigerMensDetHentes(side: Side, navn: string, rull: number): Promise<string> {
  paa(side)
  await side.goto(`${side.url().split('#')[0]}#/stoff/${STOFF}`)
  await side.locator('.stoffside__paneler[aria-busy="false"]').waitFor({ timeout: 30_000 })
  await side.addStyleTag({ content: '.stoffside__paneler { min-block-size: 3000px; }' })
  await side.evaluate((y: number) => scrollTo(0, y), rull)
  let slipp = () => {}
  const holdt = new Promise<void>((ok) => (slipp = ok))
  await side.route('**/rest/v1/rpc/les_stoff*', async (rute: Side) => {
    await holdt
    // Videre til miljøets egne ruter (trafikkvakten), som svarer på den.
    await rute.fallback().catch(() => undefined)
  })
  try {
    await side.getByRole('button', { name: 'Rediger', exact: true }).first().click()
    await side.locator('.stoffside__paneler[aria-busy="true"]').waitFor({ timeout: 5_000 })
    await side.locator('.ventedekke__lag .vent').waitFor({ timeout: 5_000 })
    await vent(400)
    const m = await mal(side)
    await bilde(side, navn)
    krev(m, 'figuren mangler')
    const { figur, fri } = m
    krev(figur.topp >= fri.topp + MARG, `figuren står for høyt: ${Math.round(figur.topp)} px, toppmenyen slutter ved ${Math.round(fri.topp)}`)
    krev(figur.bunn <= fri.bunn - MARG, `figuren står for lavt: ${Math.round(figur.bunn)} px, ${m.dokk ? 'dokken' : 'vinduet'} begynner ved ${Math.round(fri.bunn)}`)
    slipp()
    await side.locator('.stoffside__paneler[aria-busy="false"]').waitFor({ timeout: 30_000 })
    await innen(3_000, 'figuren borte', async () => (await side.locator('.ventedekke__lag').count()) === 0)
    return `figuren ${Math.round(figur.topp)}–${Math.round(figur.bunn)} px i det frie området ${Math.round(fri.topp)}–${Math.round(fri.bunn)} px${m.dokk ? ' (med dokken)' : ''}`
  } finally {
    slipp()
    await side.unroute('**/rest/v1/rpc/les_stoff*')
  }
}

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const miljo = await apneTestmiljo()
try {
  // Hvert punkt i en ny kontekst, så fagsiden åpnes i lesemodus.
  const ny = async (valg: Record<string, unknown>): Promise<Side> => {
    const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
    await side.goto(`${miljo.url}/#/`)
    return side
  }
  await punkt('V1 PC, øverst på en høy fagside', async () => redigerMensDetHentes(await ny(PC), 'v1-pc-overst', 0))
  await punkt('V2 PC, rullet ned på en høy fagside', async () => redigerMensDetHentes(await ny(PC), 'v2-pc-rullet', 1500))
  await punkt('V3 mobil med dokken, øverst på en høy fagside', async () => {
    const svar = await redigerMensDetHentes(await ny(MOBIL), 'v3-mobil-overst', 0)
    krev(svar.includes('dokken'), 'dokken står ikke på mobil')
    return svar
  })
  await punkt('V4 mobil med dokken, rullet ned på en høy fagside', async () => {
    const svar = await redigerMensDetHentes(await ny(MOBIL), 'v4-mobil-rullet', 1500)
    krev(svar.includes('dokken'), 'dokken står ikke på mobil')
    return svar
  })
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
