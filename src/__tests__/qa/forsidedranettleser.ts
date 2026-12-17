/**
 * Nettleserkontrollen av panelene på forsiden, som brukeren tilpasser rett på
 * siden (issue #978, docs/forside.md): to kolonner, ⋯-håndtaket øverst på
 * kortet og × i hjørnet når pekeren står over det, en plassholder der
 * panelet havner mens de andre viker, og det som dras, holdes inne i
 * kolonnene (D1–D4); mens noe dras, er alle panelene foldet til overskriften
 * (#985). Tastaturet løfter med håndtaket (D5). × tar bort og +
 * legger til (D6). Et slipp tas i bruk og lagres også når en knapp trykkes
 * eller det lagrede oppsettet kommer midt i draget (D7–D8). På mobil dras
 * det med fingeren (D9), også et høyt panel forbi alle de andre (D10), og i Sandkasse står standarden med «Dagen i dag» til
 * venstre og «Ukens aktiviteter» og Nanomeldinger til høyre (#1014) (D11). Et panel som dras over i den andre
 * kolonnen, settes ikke opp på nytt, og Nanomeldinger står der lista var rullet (D12). I det lokale
 * testmiljøet (docs/qa-testmiljo.md):
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/forsidedranettleser.ts
 */
import { randomBytes } from 'node:crypto'
import { arbeidsfagmiljoet, byttFagmiljoITopp } from './fagmiljovalg'
import { innen, klient, krev, lagKontroll, vent, type Side } from './kontroll'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { kjorMigrasjon, SANDKASSE, sikreSandkasse } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('forsidedra')
const PC = { viewport: { width: 1440, height: 1000 } }
const MOBIL = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }

/** Oppsettet testen begynner med: tre til venstre, to til høyre, resten tatt bort. */
const OPPSETT = [
  { modul: 'viktig_nytt', synlig: true, kolonne: 'venstre' },
  { modul: 'aktuelt', synlig: true, kolonne: 'venstre' },
  { modul: 'favoritter', synlig: true, kolonne: 'venstre' },
  { modul: 'grupper', synlig: true, kolonne: 'hoyre' },
  { modul: 'oppgaver', synlig: true, kolonne: 'hoyre' },
  { modul: 'nanomeldinger', synlig: false },
  { modul: 'fagsider', synlig: false },
  { modul: 'ideer', synlig: false },
  { modul: 'diskusjoner', synlig: false },
]

type Rute = { x: number; y: number; width: number; height: number }
type Kolonner = { venstre: string[]; hoyre: string[] }

/** Panelene på forsiden, kolonne for kolonne. */
const kolonner = (side: Side): Promise<Kolonner> =>
  side.evaluate(() => {
    const i = (k: string) => [...document.querySelectorAll<HTMLElement>(`[data-dnd-container="${k}"] > [data-dnd-id]`)].map((e) => e.dataset.dndId!)
    return { venstre: i('venstre'), hoyre: i('hoyre') }
  })
const kort = (side: Side, modul: string) => side.locator(`[data-dnd-id="${modul}"]`)
const handtak = (side: Side, modul: string) => kort(side, modul).locator(':scope > .draghandtak')
const lik = (a: Kolonner, b: Kolonner) => JSON.stringify(a) === JSON.stringify(b)
const vis = (k: Kolonner) => `venstre ${k.venstre.join(', ')} | høyre ${k.hoyre.join(', ')}`

/** Forsiden er klar, med dra-og-slippet lastet (håndtaket har fått tastene fra dnd-kit). */
async function klar(side: Side): Promise<void> {
  await side.locator('.forside__paneler [data-dnd-id]').first().waitFor({ timeout: 30_000 })
  await innen(10_000, 'dra og slipp klart', async () => (await side.locator('.forside__paneler .draghandtak[aria-roledescription]').count()) > 0)
}

/** Det som dras nå, og plassholderen, med flaten rundt kolonnene. */
async function underveis(side: Side) {
  return side.evaluate(() => {
    const rute = (e: Element | null) => {
      if (!e) return null
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const holdere = [...document.querySelectorAll('.forside__kolonne > [data-dnd-placeholder]')]
    return {
      dras: rute(document.querySelector('[data-dnd-dragging]')),
      plassholdere: holdere.length,
      plassholder: rute(holdere[0] ?? null),
      kolonne: (holdere[0]?.parentElement as HTMLElement | undefined)?.dataset.dndContainer ?? '',
      kant: holdere[0] ? getComputedStyle(holdere[0]).borderTopStyle : '',
      ramme: rute(document.querySelector('.forside__paneler')),
      // Alle panelene foldet til overskriften (#985): det høyeste kortet, også det som dras.
      samlet: document.querySelector('.forside__paneler')?.hasAttribute('data-samlet') ?? false,
      hoyest: Math.max(...[...document.querySelectorAll('.forside__modul')].map((e) => e.getBoundingClientRect().height)),
    }
  })
}

/** Et foldet kort er ikke høyere enn overskriften med luften rundt. */
const FOLDET = 130
/** «Dagen i dag» beholder datoen og «Gå til kalenderen» som overskrift. */
const FOLDET_MED_DATO = 180

/** Etter draget: panelene er foldet ut igjen, og flaten har ikke noe igjen av draget. */
const foldetUt = (side: Side) =>
  innen(3_000, 'panelene foldet ut igjen', async () =>
    side.evaluate(() => {
      const flate = document.querySelector<HTMLElement>('.forside__paneler')!
      return !flate.hasAttribute('data-samlet') && flate.style.minHeight === '' && flate.style.paddingTop === ''
    }),
  )

const inni = (r: Rute, ramme: Rute) =>
  r.x >= ramme.x - 2 && r.y >= ramme.y - 2 && r.x + r.width <= ramme.x + ramme.width + 2 && r.y + r.height <= ramme.y + ramme.height + 2

const draetErOver = (side: Side) => innen(5_000, 'draget er ferdig', async () => (await side.locator('[data-dnd-dragging], [data-dnd-placeholder]').count()) === 0)

/** Trykker knappen med navnet med en gang, og sier om slippet fortsatt ble gjort ferdig da. */
const trykkStraks = (side: Side, navn: string): Promise<{ underveis: boolean; fant: boolean }> =>
  side.evaluate((navn: string) => {
    const knapp = [...document.querySelectorAll<HTMLButtonElement>('.forside button')].find((b) => b.getAttribute('aria-label') === navn)
    const underveis = document.querySelector('[data-dnd-dragging], [data-dnd-placeholder]') !== null
    knapp?.click()
    return { underveis, fant: !!knapp }
  }, navn)

/** Drar med musa fra håndtaket til punktet `til` (i vinduet), og gir det som ses underveis. */
async function draMedMus(side: Side, modul: string, til: (start: { x: number; y: number }) => { x: number; y: number } | Promise<{ x: number; y: number }>, slutt: 'slipp' | 'avbryt', valg: { bilde?: string; straks?: string } = {}) {
  await kort(side, modul).hover()
  const boks = await handtak(side, modul).boundingBox()
  krev(boks, `fant ikke håndtaket til ${modul}`)
  const start = { x: boks.x + boks.width / 2, y: boks.y + boks.height / 2 }
  await side.mouse.move(start.x, start.y)
  await side.mouse.down()
  await side.mouse.move(start.x, start.y + 8, { steps: 2 })
  // Målet leses når panelene er foldet sammen, slik brukeren ser dem da.
  await vent(150)
  const mal = await til(start)
  await side.mouse.move(mal.x, mal.y, { steps: 30 })
  await vent(450)
  const sett = await underveis(side)
  if (valg.bilde) await bilde(side, valg.bilde)
  let trykk: Awaited<ReturnType<typeof trykkStraks>> | null = null
  if (slutt === 'slipp') {
    await side.mouse.up()
    if (valg.straks) trykk = await trykkStraks(side, valg.straks)
  } else {
    await side.keyboard.press('Escape')
    await side.mouse.up()
  }
  await draetErOver(side)
  await vent(300)
  return { ...sett, trykk }
}

/** Midt på et kort, eller rett over det (`over`), der et panel slippes for å havne foran det. */
async function punktVed(side: Side, modul: string, hvor: 'over' | 'midt' | 'under') {
  const b = (await kort(side, modul).boundingBox())!
  const y = hvor === 'over' ? b.y + b.height * 0.2 : hvor === 'midt' ? b.y + b.height / 2 : b.y + b.height * 0.85
  return { x: b.x + b.width / 2, y }
}

type Klient = Awaited<ReturnType<typeof klient>>

/** Panelene en bruker har; Ada er ikke med i Personal. */
type Har = (modul: string) => boolean
const utenPersonal: Har = (m) => !m.startsWith('personal_')

/**
 * Kolonnene i det lagrede oppsettet, eller `null` når noe synlig mangler
 * kolonne (standarden, der appen avleder dem). Hvert drag, × og + lagrer
 * kolonnen på alle panelene, så her trengs ikke appens egen avledning.
 */
async function lagret(k: Klient, har: Har = utenPersonal): Promise<Kolonner | null> {
  const { data } = await k.from('brukerinnstillinger').select('verdi').eq('nokkel', 'forside.moduler').maybeSingle()
  const valg = (Array.isArray(data?.verdi) ? data.verdi : []) as { modul: string; synlig: boolean; kolonne?: 'venstre' | 'hoyre' }[]
  const kol: Kolonner = { venstre: [], hoyre: [] }
  for (const v of valg) {
    if (!v.synlig || !har(v.modul)) continue
    if (!v.kolonne) return null
    kol[v.kolonne].push(v.modul)
  }
  return kol
}

/** Det lagrede er det samme som vises. */
const erLagret = (k: Klient, vist: Kolonner, har?: Har) =>
  innen(5_000, 'lagret i databasen', async () => {
    const l = await lagret(k, har)
    return l !== null && lik(l, vist)
  })

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const passord = randomBytes(18).toString('base64url')
await sikreTestkonto(s, 'qa-chat-ada', passord, ['Ada', 'Testesen'])
const miljo = await apneTestmiljo()
try {
  const ada = await klient(s, 'qa-chat-ada', passord)
  const settOppsett = async (verdi: unknown = OPPSETT) => {
    const { error } = await ada.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi }, { onConflict: 'bruker_id,nokkel' })
    if (error) throw new Error(`oppsettet ble ikke lagret: ${error.message}`)
  }
  await settOppsett()

  const pc: Side = paa(await miljo.brukerside('qa-chat-ada', passord, PC))
  const nyForside = async (side: Side = pc) => {
    await side.goto(`${miljo.url}/#/`)
    await side.reload()
    await klar(side)
    await vent(500)
  }
  await nyForside()

  await punkt('D1 PC: to kolonner, uten «Tilpass forsiden»; ⋯ øverst på midten og × i hjørnet når pekeren står over kortet', async () => {
    paa(pc)
    const k = await kolonner(pc)
    krev(lik(k, { venstre: ['viktig_nytt', 'aktuelt', 'favoritter'], hoyre: ['grupper', 'oppgaver'] }), vis(k))
    krev((await pc.getByRole('button', { name: 'Tilpass forsiden' }).count()) === 0, '«Tilpass forsiden» står fortsatt')
    const synlighet = () =>
      pc.evaluate(() => {
        const k = document.querySelector('[data-dnd-id="aktuelt"]')!
        const h = k.querySelector(':scope > .draghandtak')!
        const x = k.querySelector(':scope > .forside__lukk')!
        const [rk, rh, rx] = [k.getBoundingClientRect(), h.getBoundingClientRect(), x.getBoundingClientRect()]
        return {
          handtak: Number(getComputedStyle(h).opacity),
          lukk: Number(getComputedStyle(x).opacity),
          midt: Math.abs(rh.left + rh.width / 2 - (rk.left + rk.width / 2)),
          topp: rh.top - rk.top,
          hjorne: { hoyre: rx.right - rk.right, topp: rx.top - rk.top },
        }
      })
    await pc.mouse.move(5, 5)
    await vent(300)
    const uten = await synlighet()
    krev(uten.handtak === 0 && uten.lukk === 0, `synlig uten peker: ${JSON.stringify(uten)}`)
    await kort(pc, 'aktuelt').hover()
    await vent(400)
    const med = await synlighet()
    krev(med.handtak === 1 && med.lukk === 1, `ikke synlig med peker: ${JSON.stringify(med)}`)
    krev(med.midt <= 1 && med.topp >= 0 && med.topp <= 4, `håndtaket står ikke øverst på midten: ${JSON.stringify(med)}`)
    krev(med.hjorne.hoyre > 0 && med.hjorne.topp < 0, `× står ikke i hjørnet: ${JSON.stringify(med.hjorne)}`)
    await bilde(pc, '01-forside-peker-pc')
    return vis(k)
  })

  await punkt('D2 PC: dra ned i samme kolonne: plassholder, de andre viker, og det lagres', async () => {
    paa(pc)
    const sett = await draMedMus(pc, 'viktig_nytt', () => punktVed(pc, 'favoritter', 'under'), 'slipp', { bilde: '02-dra-ned-pc' })
    krev(sett.dras && sett.plassholdere === 1 && sett.kant === 'dashed', `plassholder: ${JSON.stringify(sett)}`)
    krev(sett.samlet && sett.hoyest <= FOLDET, `panelene var ikke foldet sammen under draget (høyeste ${Math.round(sett.hoyest)} px)`)
    await foldetUt(pc)
    const etter = await kolonner(pc)
    krev(lik(etter, { venstre: ['aktuelt', 'favoritter', 'viktig_nytt'], hoyre: ['grupper', 'oppgaver'] }), vis(etter))
    await erLagret(ada, etter)
    return vis(etter)
  })

  await punkt('D3 PC: dra til den andre kolonnen, øverst: det havner der, og det lagres', async () => {
    paa(pc)
    const for_ = await kolonner(pc)
    const sett = await draMedMus(pc, 'favoritter', () => punktVed(pc, 'grupper', 'over'), 'slipp', { bilde: '03-dra-til-hoyre-pc' })
    krev(sett.kolonne === 'hoyre', `plassholderen stod i ${sett.kolonne || 'ingen'} kolonne`)
    const etter = await kolonner(pc)
    const ventet = { venstre: for_.venstre.filter((m) => m !== 'favoritter'), hoyre: ['favoritter', ...for_.hoyre] }
    krev(lik(etter, ventet), vis(etter))
    await erLagret(ada, etter)
    return vis(etter)
  })

  await punkt('D4 PC: det som dras, holdes inne i kolonnene: aldri over toppen, under bunnen eller utenfor på sidene; Escape avbryter', async () => {
    paa(pc)
    const for_ = await kolonner(pc)
    const svar: string[] = []
    for (const [navn, dx, dy] of [
      ['opp og til venstre', -900, -900],
      ['ned og til høyre', 900, 1400],
    ] as const) {
      await pc.evaluate(() => window.scrollTo({ top: 0 }))
      const sett = await draMedMus(pc, 'aktuelt', (p) => ({ x: Math.max(1, Math.min(1439, p.x + dx)), y: Math.max(1, Math.min(999, p.y + dy)) }), 'avbryt', {
        bilde: navn.startsWith('opp') ? '04-utenfor-pc' : undefined,
      })
      krev(sett.dras && sett.ramme, `ingenting ble dratt (${navn})`)
      krev(inni(sett.dras, sett.ramme), `utenfor kolonnene (${navn}): ${JSON.stringify(sett.dras)} i ${JSON.stringify(sett.ramme)}`)
      await innen(3_000, `Escape la det tilbake (${navn})`, async () => lik(await kolonner(pc), for_))
      svar.push(`${navn}: inne`)
    }
    return svar.join(', ')
  })

  await punkt('D5 PC: tastaturet løfter med håndtaket og flytter med piltastene, også til den andre kolonnen', async () => {
    paa(pc)
    const for_ = await kolonner(pc)
    const modul = for_.venstre[0]!
    await handtak(pc, modul).focus()
    await vent(400)
    const synlig = await handtak(pc, modul).evaluate((e: HTMLElement) => Number(getComputedStyle(e).opacity))
    krev(synlig === 1, `håndtaket synes ikke med fokus (${synlig})`)
    await pc.keyboard.press('Space')
    await vent(250)
    await pc.keyboard.press('ArrowDown')
    await vent(400)
    await pc.keyboard.press('Space')
    const ventet = { venstre: [for_.venstre[1]!, modul, ...for_.venstre.slice(2)], hoyre: for_.hoyre }
    await innen(5_000, 'flyttet', async () => lik(await kolonner(pc), ventet))
    await draetErOver(pc)
    await erLagret(ada, ventet)
    // Til høyre med piltasten.
    await handtak(pc, modul).focus()
    await pc.keyboard.press('Space')
    await vent(250)
    await pc.keyboard.press('ArrowRight')
    await vent(400)
    await pc.keyboard.press('Space')
    await draetErOver(pc)
    await vent(300)
    const etter = await kolonner(pc)
    krev(etter.hoyre.includes(modul), `piltasten til høyre flyttet det ikke dit: ${vis(etter)}`)
    await erLagret(ada, etter)
    krev((await pc.evaluate(() => document.activeElement?.classList.contains('draghandtak'))) === true, 'fokus står ikke på håndtaket etter slippet')
    return vis(etter)
  })

  await punkt('D6 PC: × tar bort, + legger til nederst i den korteste kolonnen, og gjenoppretter standarden', async () => {
    paa(pc)
    await settOppsett()
    await nyForside()
    await kort(pc, 'aktuelt').hover()
    await pc.getByRole('button', { name: 'Ta bort Aktuelt for deg fra forsiden' }).click()
    await innen(3_000, 'tatt bort', async () => !(await kolonner(pc)).venstre.includes('aktuelt'))
    await erLagret(ada, { venstre: ['viktig_nytt', 'favoritter'], hoyre: ['grupper', 'oppgaver'] })
    krev((await pc.evaluate(() => document.activeElement?.closest('[data-dnd-id]')?.getAttribute('data-dnd-id'))) === 'favoritter', 'fokus gikk ikke til panelet under')
    await pc.getByRole('button', { name: 'Legg til panel' }).click()
    const meny = pc.getByRole('group', { name: 'Legg til panel' })
    await meny.waitFor()
    const valg: string[] = await meny.getByRole('button').evaluateAll((e: HTMLElement[]) => e.map((b) => b.textContent?.trim() ?? ''))
    krev(valg.includes('Aktuelt for deg') && valg.includes('Nanomeldinger') && !valg.includes('Mine grupper'), `valgene: ${valg.join(', ')}`)
    await bilde(pc, '05-legg-til-pc')
    // Kolonnene er like lange i antall; høyden avgjør.
    const hoyder = await pc.evaluate(() => ['venstre', 'hoyre'].map((k) => document.querySelector(`[data-dnd-container="${k}"]`)!.getBoundingClientRect().height))
    const kortest = hoyder[1]! < hoyder[0]! ? 'hoyre' : 'venstre'
    await meny.getByRole('button', { name: 'Oppdaterte fagsider' }).click()
    await innen(3_000, 'lagt til', async () => (await kolonner(pc))[kortest].at(-1) === 'fagsider')
    await erLagret(ada, await kolonner(pc))
    await pc.getByRole('button', { name: 'Legg til panel' }).click()
    await pc.getByRole('group', { name: 'Legg til panel' }).getByRole('button', { name: 'Gjenopprett standard' }).click()
    // Uten personalpanelene er standarden bare Nanomeldinger, til venstre (#1014).
    await innen(3_000, 'standarden', async () => lik(await kolonner(pc), { venstre: ['nanomeldinger'], hoyre: [] }))
    const standard = await kolonner(pc)
    // Standarden lagres uten kolonner; appen avleder dem. Etter ny innlasting er den den samme.
    await innen(5_000, 'standarden lagret', async () => (await lagret(ada)) === null)
    await nyForside()
    krev(lik(await kolonner(pc), standard), `etter ny innlasting: ${vis(await kolonner(pc))}`)
    return `fagsider nederst ${kortest}; standarden: ${vis(standard)}`
  })

  await punkt('D7 PC: × rett etter slippet bygger på slippet', async () => {
    paa(pc)
    await settOppsett()
    await nyForside()
    const sett = await draMedMus(pc, 'viktig_nytt', () => punktVed(pc, 'favoritter', 'under'), 'slipp', { straks: 'Ta bort Mine oppgaver fra forsiden' })
    krev(sett.trykk?.fant && sett.trykk.underveis, `× ble ikke trykket mens slippet ble gjort ferdig: ${JSON.stringify(sett.trykk)}`)
    const ventet = { venstre: ['aktuelt', 'favoritter', 'viktig_nytt'], hoyre: ['grupper'] }
    await innen(3_000, 'begge endringene', async () => lik(await kolonner(pc), ventet))
    await erLagret(ada, ventet)
    await vent(500)
    krev(lik(await kolonner(pc), ventet), 'rekkefølgen endret seg etterpå')
    return vis(ventet)
  })

  await punkt('D8 PC: det lagrede oppsettet kommer midt i draget: kortene står, og slippet vinner', async () => {
    paa(pc)
    await settOppsett()
    // Forsiden viser oppsettet og husker det, så det står mens det neste hentes (#1014: standarden har for
    // få paneler til å dra i).
    await nyForside()
    // Et lagret oppsett med en annen rekkefølge, som kommer først når draget er i gang.
    let slipp: () => void = () => undefined
    const holdt = new Promise<void>((ok) => (slipp = ok))
    let kom = false
    const rute = async (r: Side) => {
      const adresse = decodeURIComponent(r.request().url())
      if (r.request().method() !== 'GET' || !adresse.includes('forside.moduler')) return r.fallback()
      await holdt
      await r.fallback()
      kom = true
    }
    await pc.route('**/rest/v1/brukerinnstillinger*', rute)
    try {
      // Ut av forsiden og inn igjen i appen: den nye forsiden henter det lagrede, som holdes tilbake.
      await pc.goto(`${miljo.url}/#/grupper`)
      await vent(500)
      await pc.goto(`${miljo.url}/#/`)
      await klar(pc)
      await settOppsett([...OPPSETT].reverse().map((v) => ({ ...v, kolonne: v.kolonne === 'venstre' ? 'hoyre' : 'venstre' })))
      const for_ = await kolonner(pc)
      const modul = for_.venstre[0]!
      await kort(pc, modul).hover()
      const boks = (await handtak(pc, modul).boundingBox())!
      const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
      const mal = await punktVed(pc, for_.venstre.at(-1)!, 'under')
      await pc.mouse.move(x, y)
      await pc.mouse.down()
      await pc.mouse.move(x, y + 8, { steps: 2 })
      await pc.mouse.move(mal.x, mal.y, { steps: 30 })
      await vent(300)
      slipp()
      await innen(5_000, 'det lagrede er hentet', async () => kom)
      await vent(800)
      const midt = await underveis(pc)
      krev(midt.dras && midt.plassholdere === 1, `draget ble avbrutt da det lagrede kom: ${JSON.stringify(midt)}`)
      await pc.mouse.up()
      await draetErOver(pc)
      const ventet = { venstre: [...for_.venstre.slice(1), modul], hoyre: for_.hoyre }
      await innen(3_000, 'slippet', async () => lik(await kolonner(pc), ventet))
      await erLagret(ada, ventet)
      await vent(1_000)
      krev(lik(await kolonner(pc), ventet), `det lagrede overskrev slippet: ${vis(await kolonner(pc))}`)
      return vis(ventet)
    } finally {
      slipp()
      await pc.unroute('**/rest/v1/brukerinnstillinger*', rute)
    }
  })

  await punkt('D9 mobil: én kolonne, ⋯ og × står framme, og et panel dras med fingeren inne i kolonnen', async () => {
    await settOppsett()
    const side: Side = paa(await miljo.brukerside('qa-chat-ada', passord, MOBIL))
    try {
      await nyForside(side)
      const for_ = await kolonner(side)
      const synlig = await handtak(side, 'aktuelt').evaluate((e: HTMLElement) => Number(getComputedStyle(e).opacity))
      krev(synlig === 1, `håndtaket står ikke framme på berøringsskjerm (${synlig})`)
      await bilde(side, '06-forside-mobil')
      const boks = (await handtak(side, 'viktig_nytt').boundingBox())!
      const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
      const cdp = await side.context().newCDPSession(side)
      const beroring = (type: string, px?: number, py?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: px === undefined ? [] : [{ x: px, y: py, id: 1 }] })
      await beroring('touchStart', x, y)
      await vent(350)
      await beroring('touchMove', x, y + 6)
      await vent(150)
      const mal = await punktVed(side, 'aktuelt', 'under')
      for (let i = 1; i <= 20; i++) {
        await beroring('touchMove', x + i * 15, y + 6 + ((mal.y - y - 6) * i) / 20)
        await vent(16)
      }
      await vent(400)
      const sett = await underveis(side)
      await bilde(side, '07-dra-mobil')
      await beroring('touchEnd')
      await draetErOver(side)
      await cdp.detach()
      krev(sett.dras && sett.ramme && inni(sett.dras, sett.ramme), `utenfor kolonnen eller ikke dratt: ${JSON.stringify(sett)}`)
      krev(sett.plassholdere === 1, 'ingen plassholder')
      const etter = await kolonner(side)
      krev(lik(etter, { venstre: ['aktuelt', 'viktig_nytt', 'favoritter'], hoyre: for_.hoyre }), vis(etter))
      await erLagret(ada, etter)
      return vis(etter)
    } finally {
      await side.close()
    }
  })

  await punkt('D10 mobil: et høyt panel dras forbi alle de andre, også dem under kanten; alle foldes til overskriften, panelet blir under fingeren, og de foldes ut igjen', async () => {
    // Nanomeldinger, det høyeste panelet, øverst.
    await settOppsett([{ modul: 'nanomeldinger', synlig: true, kolonne: 'venstre' }, ...OPPSETT.filter((v) => v.modul !== 'nanomeldinger')])
    const side: Side = paa(await miljo.brukerside('qa-chat-ada', passord, MOBIL))
    try {
      await nyForside(side)
      await side.locator('.nanopanel').waitFor({ timeout: 30_000 })
      await vent(800)
      const for_ = await kolonner(side)
      krev(for_.venstre[0] === 'nanomeldinger', vis(for_))
      const hoydeFor = (await kort(side, 'nanomeldinger').boundingBox())!.height
      const boks = (await handtak(side, 'nanomeldinger').boundingBox())!
      const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
      const cdp = await side.context().newCDPSession(side)
      const beroring = (type: string, px?: number, py?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: px === undefined ? [] : [{ x: px, y: py, id: 1 }] })
      await beroring('touchStart', x, y)
      await vent(350)
      await beroring('touchMove', x, y + 6)
      await vent(200)
      // Grepet holder: håndtaket står fortsatt under fingeren etter sammenfoldingen.
      const loftet = (await handtak(side, 'nanomeldinger').boundingBox())!
      const avvik = Math.abs(loftet.y + loftet.height / 2 - (y + 6))
      await bilde(side, '12-loftet-mobil')
      const loftetSett = await underveis(side)
      // Kolonnene står tett under hverandre også når flaten holdes høy.
      const glipe = await side.evaluate(() => {
        const [v, h] = ['venstre', 'hoyre'].map((k) => document.querySelector(`[data-dnd-container="${k}"]`)!.getBoundingClientRect())
        return h!.top - v!.bottom
      })
      // Ned mot kanten, der siden ruller av seg selv, til det siste panelet er passert.
      const sist = for_.hoyre.at(-1) ?? for_.venstre.at(-1)!
      const bunn = side.viewportSize()!.height - 24
      let [px, py] = [x, y + 6]
      const flytt = async (nx: number, ny: number, steg: number) => {
        for (let i = 1; i <= steg; i++) {
          await beroring('touchMove', px + ((nx - px) * i) / steg, py + ((ny - py) * i) / steg)
          await vent(16)
        }
        ;[px, py] = [nx, ny]
      }
      await flytt(x, bunn, 25)
      await innen(8_000, 'det siste panelet er rullet fram', async () => {
        await flytt(px, py === bunn ? bunn - 1 : bunn, 1)
        const forbi = await underveis(side)
        return forbi.plassholder !== null && (await punktVed(side, sist, 'under')).y < bunn - 40
      })
      const mal = await punktVed(side, sist, 'under')
      await flytt(x, Math.min(bunn, mal.y + 40), 15)
      await vent(400)
      const sett = await underveis(side)
      await bilde(side, '12-hoyt-panel-mobil')
      await beroring('touchEnd')
      await draetErOver(side)
      await cdp.detach()
      krev(loftetSett.samlet && loftetSett.hoyest <= FOLDET, `panelene var ikke foldet sammen (høyeste ${Math.round(loftetSett.hoyest)} px, høyden før ${Math.round(hoydeFor)} px)`)
      krev(glipe <= 40, `${Math.round(glipe)} px tom luft mellom kolonnene mens panelene var foldet`)
      krev(avvik <= 3, `håndtaket flyttet seg ${Math.round(avvik)} px fra fingeren da panelene ble foldet`)
      await foldetUt(side)
      const etter = await kolonner(side)
      const alle = [...etter.venstre, ...etter.hoyre]
      krev(alle.at(-1) === 'nanomeldinger', `Nanomeldinger havnet ikke nederst: ${vis(etter)}`)
      await erLagret(ada, etter)
      const hoydeEtter = (await kort(side, 'nanomeldinger').boundingBox())!.height
      krev(Math.abs(hoydeEtter - hoydeFor) <= 2, `Nanomeldinger ble ikke like høyt igjen (${Math.round(hoydeFor)} → ${Math.round(hoydeEtter)} px)`)
      krev(sett.samlet, 'panelene ble foldet ut før slippet')
      return `${Math.round(hoydeFor)} px høyt panel; sammenfoldet høyeste ${Math.round(loftetSett.hoyest)} px; grepet ${Math.round(avvik)} px; ${vis(etter)}`
    } finally {
      await side.close()
    }
  })

  await punkt('D11 PC i Sandkasse: standarden har «Dagen i dag» til venstre og «Ukens aktiviteter» og Nanomeldinger til høyre (#1014), og Nanomeldinger dras øverst til høyre', async () => {
    const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
    sikreSandkasse(s, adminId)
    kjorMigrasjon(s, 'personal_gjentakelse_utproving')
    const admin = await klient(s, 'qa-admin', adminpassord)
    const { data: for_lagret } = await admin.from('brukerinnstillinger').select('verdi').eq('nokkel', 'forside.moduler').maybeSingle()
    await admin.from('brukerinnstillinger').delete().eq('nokkel', 'forside.moduler')
    const side: Side = paa(await miljo.brukerside('qa-admin', adminpassord, PC))
    const fra = await (async () => {
      await side.goto(`${miljo.url}/#/`)
      return arbeidsfagmiljoet(side)
    })()
    try {
      if (fra !== SANDKASSE) await byttFagmiljoITopp(side, SANDKASSE)
      await nyForside(side)
      await side.getByRole('region', { name: 'Dagen i dag' }).waitFor({ timeout: 30_000 })
      const for_ = await kolonner(side)
      krev(lik(for_, { venstre: ['personal_dagen'], hoyre: ['personal_ukens_aktiviteter', 'nanomeldinger'] }), `standarden: ${vis(for_)}`)
      await bilde(side, '08-sandkasse-standard-pc')
      const sett = await draMedMus(side, 'nanomeldinger', () => punktVed(side, for_.hoyre[0]!, 'over'), 'slipp', { bilde: '09-sandkasse-dra-pc' })
      // Også Personals paneler foldes: «Dagen i dag» til datoen, aktivitetene til overskriften.
      krev(sett.samlet && sett.hoyest <= FOLDET_MED_DATO, `panelene var ikke foldet sammen i Sandkasse (høyeste ${Math.round(sett.hoyest)} px)`)
      await foldetUt(side)
      const etter = await kolonner(side)
      krev(etter.venstre[0] === 'personal_dagen' && etter.hoyre[0] === 'nanomeldinger', vis(etter))
      await erLagret(admin, etter, () => true)
      await side.evaluate(() => window.scrollTo({ top: 0 }))
      await side.mouse.move(5, 5)
      await vent(500)
      await bilde(side, '10-sandkasse-nanomeldinger-til-hoyre-pc')
      await side.emulateMedia({ colorScheme: 'dark' })
      await vent(300)
      await bilde(side, '11-sandkasse-pc-moerkt')
      await side.emulateMedia({ colorScheme: 'light' })
      return vis(etter)
    } finally {
      if (fra !== SANDKASSE) await byttFagmiljoITopp(side, fra).catch(() => undefined)
      await side.close()
      if (for_lagret) await admin.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi: for_lagret.verdi }, { onConflict: 'bruker_id,nokkel' })
      else await admin.from('brukerinnstillinger').delete().eq('nokkel', 'forside.moduler')
    }
  })

  await punkt('D12 PC: Nanomeldinger dras til den andre kolonnen: panelet settes ikke opp på nytt, og lista står der den var rullet', async () => {
    paa(pc)
    // Førti syntetiske meldinger fra Ada i fagmiljøets samtale, alle lest, så lista ruller.
    const adaId = lokalSql(s, `select id from public.profiles where username = 'qa-chat-ada'`)
    const fagmiljo = lokalSql(s, `select fagmiljo_id from public.medlemskap where bruker_id = '${adaId}' order by primaer desc limit 1`)
    lokalSql(
      s,
      `insert into public.nanosamtaler (fagmiljo_id) values ('${fagmiljo}') on conflict do nothing;
       do $$ declare samtale uuid := (select id from public.nanosamtaler where fagmiljo_id = '${fagmiljo}'); begin
         for i in 1..40 loop
           with c as (update public.nanosamtaler set siste_nr = siste_nr + 1, siste_endring = siste_endring + 1, endret_kl = now() where id = samtale returning siste_nr, siste_endring)
           insert into public.nanomeldinger (samtale_id, nr, forfatter_id, fagmiljo_id, klient_id, tekst, format, skrevet_kl, endring)
           select samtale, c.siste_nr, '${adaId}', '${fagmiljo}', gen_random_uuid(), 'Prøvemelding ' || c.siste_nr, '[]'::jsonb, now() - make_interval(mins => 120 - i), c.siste_endring from c;
         end loop;
         insert into public.nanolest (samtale_id, bruker_id, lest)
         select samtale, '${adaId}', int8multirange(int8range(1, siste_nr + 1)) from public.nanosamtaler where id = samtale
         on conflict (samtale_id, bruker_id) do update set lest = excluded.lest;
       end $$;`,
    )
    await settOppsett([{ modul: 'nanomeldinger', synlig: true, kolonne: 'venstre' }, ...OPPSETT.filter((v) => v.modul !== 'nanomeldinger')])
    await nyForside()
    const logg = pc.locator('.nanopanel .nanologg').first()
    await logg.waitFor({ timeout: 30_000 })
    await innen(10_000, 'meldingene er hentet', async () => (await logg.locator('[data-nr]').count()) >= 20)
    // Rullet et stykke opp, ikke nederst, og panelet merket, så det ses om det settes opp på nytt.
    const plass = () =>
      pc.evaluate(() => {
        const el = document.querySelector<HTMLElement>('.nanopanel .nanologg')!
        const rader = [...el.querySelectorAll<HTMLElement>('[data-nr]')]
        const topp = rader.find((r) => r.getBoundingClientRect().bottom > el.getBoundingClientRect().top + 1)!
        return { nr: topp.dataset.nr, fra: Math.round(topp.getBoundingClientRect().top - el.getBoundingClientRect().top), nederst: el.scrollHeight - el.scrollTop - el.clientHeight < 8 }
      })
    await pc.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.nanopanel .nanologg')!
      el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2)
      ;(document.querySelector('.nanopanel') as HTMLElement & { qaMerke?: boolean }).qaMerke = true
    })
    await vent(600)
    const for_ = await plass()
    krev(!for_.nederst, `lista står nederst før draget: ${JSON.stringify(for_)}`)
    const sett = await draMedMus(pc, 'nanomeldinger', () => punktVed(pc, 'grupper', 'over'), 'slipp')
    krev(sett.samlet && sett.kolonne === 'hoyre', `draget: ${JSON.stringify(sett)}`)
    await foldetUt(pc)
    const etter = await kolonner(pc)
    krev(etter.hoyre[0] === 'nanomeldinger', vis(etter))
    await vent(600)
    const samme = await pc.evaluate(() => (document.querySelector('.nanopanel') as HTMLElement & { qaMerke?: boolean }).qaMerke === true)
    krev(samme, 'Nanomeldinger ble satt opp på nytt da panelet kom over i den andre kolonnen')
    const naa = await plass()
    await bilde(pc, '13-nanomeldinger-rullet-etter-drag-pc')
    krev(naa.nr === for_.nr && Math.abs(naa.fra - for_.fra) <= 3, `lista flyttet seg: ${JSON.stringify(for_)} → ${JSON.stringify(naa)}`)
    await erLagret(ada, etter)
    return `øverst melding ${naa.nr} (${for_.fra} → ${naa.fra} px); ${vis(etter)}`
  })
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
