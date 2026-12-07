/**
 * Nettleserkontrollen av dra og slipp i «Tilpass forsiden» (issue #706,
 * docs/forside.md): ⋮-håndtaket til venstre for hvert panel, draget låst til
 * loddrett, det som dras, holdes inne i vinduets ramme, og en plassholder
 * viser hvor panelet havner. Et slipp tas i bruk og lagres også når vinduet
 * lukkes, en knapp trykkes eller det lagrede oppsettet kommer midt i draget
 * eller slippet (T7–T10), og på mobil også i den lange, rullbare lista med
 * personalpanelene i Sandkasse (T11). Går brukeren fra forsiden rett etter
 * slippet (T12), eller logger en annen inn i en annen fane mens draget og et
 * trykk venter (T13), skrives ingenting gammelt, og det som vises, er det som
 * er lagret. I det lokale testmiljøet (docs/qa-testmiljo.md):
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/tilpassdranettleser.ts
 */
import { randomBytes } from 'node:crypto'
import { arbeidsfagmiljoet, byttFagmiljoITopp } from './fagmiljovalg'
import { innen, klient, krev, lagKontroll, vent, type Side } from './kontroll'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { kjorMigrasjon, SANDKASSE, sikreSandkasse } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'

const { punkt, bilde, paa, oppsettFeilet, rapport } = lagKontroll('tilpassdra')
const PC = { viewport: { width: 1440, height: 1000 } }
const MOBIL = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }

const SYNLIGE = ['viktig_nytt', 'aktuelt', 'grupper', 'oppgaver', 'favoritter'] as const
const SKJULTE = ['fagsider', 'ideer', 'diskusjoner'] as const

type Rute = { x: number; y: number; width: number; height: number }

const vindu = (side: Side) => side.getByRole('dialog', { name: 'Tilpass forsiden' })
/** Panelene i vinduet, slik de står nå. */
const rekkefolge = (side: Side): Promise<string[]> =>
  vindu(side)
    .locator('.tilpass > [data-dnd-id]')
    .evaluateAll((e: HTMLElement[]) => e.map((r) => r.dataset.dndId!))
const handtak = (side: Side, modul: string) => vindu(side).locator(`[data-dnd-id="${modul}"] .draghandtak`)

async function apne(side: Side): Promise<void> {
  if (await vindu(side).isVisible()) return
  await side.getByRole('button', { name: 'Tilpass forsiden' }).click()
  await vindu(side).waitFor()
  // Dra-og-slippet hentes først når vinduet åpnes.
  await innen(10_000, 'dra og slipp klart', async () => (await vindu(side).locator('.tilpass > [data-dnd-id][tabindex]').count()) > 0)
}

/** Det som dras nå, og plassholderen, med rammen rundt. */
async function underveis(side: Side) {
  return side.evaluate(() => {
    const rute = (e: Element | null) => {
      if (!e) return null
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const holdere = [...document.querySelectorAll('.tilpass > [data-dnd-placeholder]')]
    return {
      dras: rute(document.querySelector('[data-dnd-dragging]')),
      plassholdere: holdere.length,
      plassholder: rute(holdere[0] ?? null),
      kant: holdere[0] ? getComputedStyle(holdere[0]).borderTopStyle : '',
      synlig: holdere[0] ? getComputedStyle(holdere[0]).visibility : '',
      ramme: rute(document.querySelector('dialog[open] .modallag__panel')),
    }
  })
}

const inni = (r: Rute, ramme: Rute) =>
  r.x >= ramme.x - 1 && r.y >= ramme.y - 1 && r.x + r.width <= ramme.x + ramme.width + 1 && r.y + r.height <= ramme.y + ramme.height + 1

/**
 * Trykker knappen i vinduet med navnet (etiketten eller teksten) med en gang,
 * og sier om slippet fortsatt ble gjort ferdig da.
 */
const trykkStraks = (side: Side, navn: string): Promise<{ underveis: boolean; fant: boolean }> =>
  side.evaluate((navn: string) => {
    const knapp = [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === navn)
    const underveis = document.querySelector('[data-dnd-dragging], [data-dnd-placeholder]') !== null
    knapp?.click()
    return { underveis, fant: !!knapp }
  }, navn)

const draetErOver = (side: Side) => innen(5_000, 'draget er ferdig', async () => (await side.locator('[data-dnd-dragging], [data-dnd-placeholder]').count()) === 0)

/**
 * Drar med musa fra håndtaket til `dy`/`dx` fra der det begynte, og gir det
 * som ses underveis. `straks` er en knapp som trykkes med en gang etter
 * slippet, mens det gjøres ferdig.
 */
async function draMedMus(side: Side, modul: string, dy: number, dx: number, slutt: 'slipp' | 'avbryt', bildenavn?: string, straks?: string) {
  const boks = await handtak(side, modul).boundingBox()
  krev(boks, `fant ikke håndtaket til ${modul}`)
  const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
  const for_ = await vindu(side).locator(`[data-dnd-id="${modul}"]`).boundingBox()
  await side.mouse.move(x, y)
  await side.mouse.down()
  await side.mouse.move(x, y + 8, { steps: 2 })
  await side.mouse.move(x + dx, y + dy, { steps: 25 })
  await vent(400)
  const sett = await underveis(side)
  if (bildenavn) await bilde(side, bildenavn)
  let trykk: Awaited<ReturnType<typeof trykkStraks>> | null = null
  if (slutt === 'slipp') {
    await side.mouse.up()
    if (straks) trykk = await trykkStraks(side, straks)
  } else {
    await side.keyboard.press('Escape')
    await side.mouse.up()
  }
  await draetErOver(side)
  await vent(300)
  return { ...sett, startX: for_!.x, trykk }
}

/** Drar med fingeren fra håndtaket `dy` opp eller ned, og gir det som ses underveis. */
async function draMedFinger(side: Side, modul: string, dy: number, bildenavn?: string) {
  const boks = await handtak(side, modul).boundingBox()
  krev(boks, `fant ikke håndtaket til ${modul}`)
  const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
  const cdp = await side.context().newCDPSession(side)
  const beroring = (type: string, px?: number, py?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: px === undefined ? [] : [{ x: px, y: py, id: 1 }] })
  await beroring('touchStart', x, y)
  await vent(350)
  for (let i = 1; i <= 20; i++) {
    await beroring('touchMove', x + i * 6, y + (dy * i) / 20)
    await vent(16)
  }
  await vent(400)
  const sett = await underveis(side)
  if (bildenavn) await bilde(side, bildenavn)
  await beroring('touchEnd')
  await draetErOver(side)
  await cdp.detach()
  return sett
}

const radhoyde = async (side: Side, modul: string) => (await vindu(side).locator(`[data-dnd-id="${modul}"]`).boundingBox())!.height
const navnPaa = (side: Side, modul: string): Promise<string> => vindu(side).locator(`[data-dnd-id="${modul}"]`).getAttribute('data-navn')
const lik = (a: readonly unknown[], b: readonly unknown[]) => a.join('|') === b.join('|')

type Klient = Awaited<ReturnType<typeof klient>>

async function lagret(ada: Klient): Promise<string[]> {
  const { data } = await ada.from('brukerinnstillinger').select('verdi').eq('nokkel', 'forside.moduler').maybeSingle()
  return ((data?.verdi ?? []) as { modul: string }[]).map((v) => v.modul)
}

/** Det lagrede er det samme som vises, for panelene som vises. */
const erLagret = (k: Klient, rader: string[]) => innen(5_000, 'lagret i databasen', async () => lik((await lagret(k)).filter((m) => rader.includes(m)), rader))

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const passord = randomBytes(18).toString('base64url')
await sikreTestkonto(s, 'qa-chat-ada', passord, ['Ada', 'Testesen'])
await sikreTestkonto(s, 'qa-chat-bo', passord, ['Bo', 'Testesen'])
const miljo = await apneTestmiljo()
try {
  const ada = await klient(s, 'qa-chat-ada', passord)
  const oppsett = [...SYNLIGE.map((modul) => ({ modul, synlig: true })), ...SKJULTE.map((modul) => ({ modul, synlig: false }))]
  const settOppsett = async () => {
    const { error } = await ada.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi: oppsett }, { onConflict: 'bruker_id,nokkel' })
    if (error) throw new Error(`oppsettet ble ikke lagret: ${error.message}`)
  }
  await settOppsett()

  const pc: Side = paa(await miljo.brukerside('qa-chat-ada', passord, PC))
  await pc.goto(`${miljo.url}/#/`)
  await pc.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })

  await punkt('T1 PC: ⋮-håndtak til venstre for hvert panel, ikke for det som står fast', async () => {
    paa(pc)
    await apne(pc)
    type Rad = { dras: boolean; handtak: boolean; venstre: boolean; synlig: number }
    const rader: Rad[] = await vindu(pc)
      .locator('.tilpass > li')
      .evaluateAll((e: HTMLElement[]) =>
        e.map((r) => {
          const h = r.querySelector('.draghandtak')
          const bryter = r.querySelector('[role="switch"], .tilpass__fast')
          return {
            dras: r.hasAttribute('data-dnd-id'),
            handtak: !!h,
            venstre: h && bryter ? h.getBoundingClientRect().right <= bryter.getBoundingClientRect().left : false,
            synlig: h ? Number(getComputedStyle(h).opacity) : 0,
          }
        }),
      )
    const dras = rader.filter((r) => r.dras)
    krev(dras.length >= 5, `${dras.length} paneler kan dras`)
    krev(
      dras.every((r) => r.handtak && r.venstre && r.synlig >= 0.5),
      'et panel mangler håndtaket til venstre, eller det er nesten usynlig',
    )
    krev(
      rader.filter((r) => !r.dras).every((r) => !r.handtak),
      'en rad som står fast, har håndtak',
    )
    await bilde(pc, '01-tilpass-pc')
    return `${dras.length} paneler med håndtak, ${rader.length - dras.length} faste uten`
  })

  await punkt('T2 PC: dra ned med musa, også på skrå: bare loddrett, med plassholder, og lagres', async () => {
    paa(pc)
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const radhoyde = (await vindu(pc).locator(`[data-dnd-id="${for_[0]}"]`).boundingBox())!.height
    const sett = await draMedMus(pc, for_[0]!, radhoyde * 2.1, 220, 'slipp', '02-dra-pc')
    krev(sett.dras, 'ingenting ble dratt')
    krev(Math.abs(sett.dras.x - sett.startX) <= 1, `det som dras, flyttet seg sidelengs (${Math.round(sett.dras.x - sett.startX)} px)`)
    krev(sett.plassholdere === 1 && sett.kant === 'dashed' && sett.synlig === 'visible', `plassholder: ${JSON.stringify(sett)}`)
    const etter = await rekkefolge(pc)
    const ventet = [for_[1], for_[2], for_[0], ...for_.slice(3)]
    krev(etter.join('|') === ventet.join('|'), `etter: ${etter.join(' | ')}`)
    await innen(5_000, 'lagret i databasen', async () => (await lagret(ada)).filter((m) => etter.includes(m)).join('|') === etter.join('|'))
    // React og siden er enige: knappene flytter videre fra det nye.
    await vindu(pc).getByRole('button', { name: /^Flytt .* opp$/ }).nth(2).click()
    const knapp = await rekkefolge(pc)
    krev(knapp.join('|') === [for_[1], for_[0], for_[2], ...for_.slice(3)].join('|'), `etter opp-knappen: ${knapp.join(' | ')}`)
    return `${for_.join(' | ')} → ${etter.join(' | ')}`
  })

  await punkt('T3 PC: langt utenfor vinduet holdes det som dras, inne i rammen; Escape avbryter', async () => {
    paa(pc)
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const svar: string[] = []
    for (const [navn, dy, dx] of [
      ['ned og til venstre', 900, -700],
      ['opp og til høyre', -900, 700],
    ] as const) {
      const sett = await draMedMus(pc, for_[2]!, dy, dx, 'avbryt', navn.startsWith('ned') ? '03-utenfor-pc' : undefined)
      krev(sett.dras && sett.ramme, `ingenting ble dratt (${navn})`)
      krev(inni(sett.dras, sett.ramme), `utenfor rammen (${navn}): ${JSON.stringify(sett.dras)} i ${JSON.stringify(sett.ramme)}`)
      krev((await rekkefolge(pc)).join('|') === for_.join('|'), `Escape la det ikke tilbake (${navn})`)
      svar.push(`${navn}: inne`)
    }
    return svar.join(', ')
  })

  await punkt('T4 PC: tastaturet løfter raden med mellomrom og flytter med piltastene', async () => {
    paa(pc)
    await apne(pc)
    const for_ = await rekkefolge(pc)
    await vindu(pc).locator(`[data-dnd-id="${for_[0]}"]`).focus()
    await pc.keyboard.press('Space')
    await vent(250)
    await pc.keyboard.press('ArrowDown')
    await vent(400)
    await pc.keyboard.press('Space')
    const ventet = [for_[1], for_[0], ...for_.slice(2)]
    await innen(5_000, 'flyttet', async () => (await rekkefolge(pc)).join('|') === ventet.join('|'))
    // Ferdig først når slippet er over og lagret; dnd-kit flytter raden før det.
    await innen(5_000, 'slippet er over', async () => (await pc.locator('[data-dnd-dragging], [data-dnd-placeholder]').count()) === 0)
    await innen(5_000, 'lagret i databasen', async () => (await lagret(ada)).filter((m) => ventet.includes(m)).join('|') === ventet.join('|'))
    return (await rekkefolge(pc)).join(' | ')
  })

  await punkt('T5 mørkt tema på PC, mens det dras', async () => {
    paa(pc)
    await pc.emulateMedia({ colorScheme: 'dark' })
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const radhoyde = (await vindu(pc).locator(`[data-dnd-id="${for_[0]}"]`).boundingBox())!.height
    // Midt mellom to plasser, så både det som dras og plassholderen ses.
    const sett = await draMedMus(pc, for_[0]!, radhoyde * 1.5, 0, 'avbryt', '04-dra-pc-moerkt')
    await pc.emulateMedia({ colorScheme: 'light' })
    krev(sett.plassholdere === 1, 'ingen plassholder')
    return 'plassholder vises'
  })

  await punkt('T6 mobil: dra med fingeren i håndtaket', async () => {
    await settOppsett()
    const side: Side = paa(await miljo.brukerside('qa-chat-ada', passord, MOBIL))
    try {
      await side.goto(`${miljo.url}/#/`)
      await side.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
      await apne(side)
      await bilde(side, '05-tilpass-mobil')
      const for_ = await rekkefolge(side)
      const sett = await draMedFinger(side, for_[0]!, (await radhoyde(side, for_[0]!)) * 2.1, '06-dra-mobil')
      krev(sett.dras && sett.ramme && inni(sett.dras, sett.ramme), `utenfor rammen eller ikke dratt: ${JSON.stringify(sett)}`)
      krev(sett.plassholdere === 1, 'ingen plassholder')
      const etter = await rekkefolge(side)
      krev(etter.join('|') === [for_[1], for_[2], for_[0], ...for_.slice(3)].join('|'), `etter: ${etter.join(' | ')}`)
      return `${for_[0]} til plass 3`
    } finally {
      await side.close()
    }
  })
  await punkt('T7 PC: slipp og lukk vinduet med en gang: flyttingen står og er lagret', async () => {
    paa(pc)
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const sett = await draMedMus(pc, for_[0]!, (await radhoyde(pc, for_[0]!)) * 2.1, 0, 'slipp', undefined, 'Ferdig')
    krev(sett.trykk?.fant && sett.trykk.underveis, `«Ferdig» ble ikke trykket mens slippet ble gjort ferdig: ${JSON.stringify(sett.trykk)}`)
    await innen(3_000, 'vinduet lukket', async () => !(await vindu(pc).isVisible()))
    const ventet = [for_[1], for_[2], for_[0], ...for_.slice(3)]
    await erLagret(ada, ventet as string[])
    await apne(pc)
    const etter = await rekkefolge(pc)
    krev(lik(etter, ventet), `etter gjenåpning: ${etter.join(' | ')}`)
    krev((await pc.locator('[data-dnd-placeholder], [data-dnd-dragging]').count()) === 0, 'en plassholder ble liggende igjen')
    return etter.join(' | ')
  })

  await punkt('T8 PC: «Flytt opp» rett etter slippet bygger på slippet', async () => {
    paa(pc)
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const sett = await draMedMus(pc, for_[0]!, (await radhoyde(pc, for_[0]!)) * 2.1, 0, 'slipp', undefined, `Flytt ${await navnPaa(pc, for_[3]!)} opp`)
    krev(sett.trykk?.fant && sett.trykk.underveis, `knappen ble ikke trykket mens slippet ble gjort ferdig: ${JSON.stringify(sett.trykk)}`)
    // Slippet: 1 2 0 3 …; så 3 ett steg opp: 1 2 3 0 …
    const ventet = [for_[1], for_[2], for_[3], for_[0], ...for_.slice(4)] as string[]
    await innen(3_000, 'begge flyttingene', async () => lik(await rekkefolge(pc), ventet))
    await erLagret(ada, ventet)
    await vent(500)
    krev(lik(await rekkefolge(pc), ventet), 'rekkefølgen endret seg etterpå')
    return ventet.join(' | ')
  })

  await punkt('T9 PC: «Gjenopprett standard» rett etter slippet gjelder etter slippet', async () => {
    paa(pc)
    await apne(pc)
    // Standarden, slik appen gjenoppretter den uten noe drag; så et oppsett som ikke er standarden.
    await vindu(pc).getByRole('button', { name: 'Gjenopprett standard' }).click()
    const ventet = await rekkefolge(pc)
    await vindu(pc).getByRole('button', { name: `Flytt ${await navnPaa(pc, ventet[2]!)} opp`, exact: true }).click()
    await erLagret(ada, await rekkefolge(pc))
    const for_ = await rekkefolge(pc)
    krev(!lik(for_, ventet), 'oppsettet er alt standarden')
    const sett = await draMedMus(pc, for_[0]!, (await radhoyde(pc, for_[0]!)) * 2.1, 0, 'slipp', undefined, 'Gjenopprett standard')
    krev(sett.trykk?.fant && sett.trykk.underveis, `knappen ble ikke trykket mens slippet ble gjort ferdig: ${JSON.stringify(sett.trykk)}`)
    await innen(3_000, 'standarden', async () => lik(await rekkefolge(pc), ventet))
    await erLagret(ada, ventet)
    return ventet.join(' | ')
  })

  await punkt('T10 PC: det lagrede oppsettet kommer midt i draget: lista står, og slippet vinner', async () => {
    paa(pc)
    // Et lagret oppsett med en annen rekkefølge, som kommer først når draget er i gang.
    const annet = [...oppsett].reverse()
    const { error } = await ada.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi: annet }, { onConflict: 'bruker_id,nokkel' })
    krev(!error, `oppsettet ble ikke lagret: ${error?.message}`)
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
      await pc.reload()
      await pc.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
      await apne(pc)
      const for_ = await rekkefolge(pc)
      const boks = (await handtak(pc, for_[0]!).boundingBox())!
      const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
      await pc.mouse.move(x, y)
      await pc.mouse.down()
      await pc.mouse.move(x, y + 8, { steps: 2 })
      await pc.mouse.move(x, y + (await radhoyde(pc, for_[1]!)) * 2.1, { steps: 25 })
      await vent(300)
      slipp()
      await innen(5_000, 'det lagrede er hentet', async () => kom)
      await vent(800)
      const midt = await underveis(pc)
      krev(midt.dras && midt.plassholdere === 1, `draget ble avbrutt da det lagrede kom: ${JSON.stringify(midt)}`)
      await pc.mouse.up()
      await draetErOver(pc)
      const ventet = [for_[1], for_[2], for_[0], ...for_.slice(3)] as string[]
      await innen(3_000, 'slippet', async () => lik(await rekkefolge(pc), ventet))
      await erLagret(ada, ventet)
      await vent(1_000)
      const etter = await rekkefolge(pc)
      krev(lik(etter, ventet), `det lagrede overskrev slippet: ${etter.join(' | ')}`)
      return `${for_.join(' | ')} → ${etter.join(' | ')}`
    } finally {
      slipp()
      await pc.unroute('**/rest/v1/brukerinnstillinger*', rute)
    }
  })

  await punkt('T11 mobil: den lange, rullbare lista med personalpanelene i Sandkasse', async () => {
    const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
    sikreSandkasse(s, adminId)
    kjorMigrasjon(s, 'personal_gjentakelse_utproving')
    const admin = await klient(s, 'qa-admin', adminpassord)
    const { data: for_lagret } = await admin.from('brukerinnstillinger').select('verdi').eq('nokkel', 'forside.moduler').maybeSingle()
    const pcAdmin: Side = paa(await miljo.brukerside('qa-admin', adminpassord, PC))
    await pcAdmin.goto(`${miljo.url}/#/`)
    const fra = await arbeidsfagmiljoet(pcAdmin)
    if (fra !== SANDKASSE) await byttFagmiljoITopp(pcAdmin, SANDKASSE)
    const side: Side = paa(await miljo.brukerside('qa-admin', adminpassord, MOBIL))
    try {
      await side.goto(`${miljo.url}/#/`)
      await side.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
      await apne(side)
      const for_ = await rekkefolge(side)
      krev(for_.some((m) => m.startsWith('personal_')), `ingen personalpaneler: ${for_.join(' | ')}`)
      const kropp = vindu(side).locator('.modallag__kropp')
      const rulles = await kropp.evaluate((e: HTMLElement) => e.scrollHeight - e.clientHeight)
      krev(rulles > 40, `lista rulles ikke (${rulles} px)`)
      await bilde(side, '07-lang-liste-mobil')
      await kropp.evaluate((e: HTMLElement) => (e.scrollTop = e.scrollHeight))
      await vent(300)
      const sist = for_.at(-1)!
      const sett = await draMedFinger(side, sist, -(await radhoyde(side, sist)) * 2.1, '08-lang-liste-dra-mobil')
      krev(sett.dras && sett.ramme && inni(sett.dras, sett.ramme), `utenfor rammen eller ikke dratt: ${JSON.stringify(sett)}`)
      krev(sett.plassholdere === 1, 'ingen plassholder')
      const n = for_.length
      const ventet = [...for_.slice(0, n - 3), sist, ...for_.slice(n - 3, n - 1)]
      await innen(3_000, 'flyttet', async () => lik(await rekkefolge(side), ventet))
      await erLagret(admin, ventet)
      return `${n} paneler, rulles ${rulles} px; ${sist} to plasser opp`
    } finally {
      await side.close()
      if (fra !== SANDKASSE) await byttFagmiljoITopp(pcAdmin, fra).catch(() => undefined)
      await pcAdmin.close()
      if (for_lagret) await admin.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi: for_lagret.verdi }, { onConflict: 'bruker_id,nokkel' })
      else await admin.from('brukerinnstillinger').delete().eq('nokkel', 'forside.moduler')
    }
  })

  await punkt('T12 PC: slipp og gå fra forsiden med en gang, og tilbake: det som vises, er det som er lagret', async () => {
    paa(pc)
    await settOppsett()
    await pc.reload()
    await pc.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
    await apne(pc)
    const for_ = await rekkefolge(pc)
    const boks = (await handtak(pc, for_[0]!).boundingBox())!
    const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
    await pc.mouse.move(x, y)
    await pc.mouse.down()
    await pc.mouse.move(x, y + 8, { steps: 2 })
    await pc.mouse.move(x, y + (await radhoyde(pc, for_[0]!)) * 2.1, { steps: 25 })
    await vent(300)
    await pc.mouse.up()
    // Fra forsiden før slippet er gjort ferdig, og rett tilbake.
    const underveis = await pc.evaluate(() => {
      const ventet = document.querySelector('[data-dnd-dragging], [data-dnd-placeholder]') !== null
      location.hash = '#/grupper'
      return ventet
    })
    krev(underveis, 'slippet var alt gjort ferdig da forsiden ble forlatt')
    await vent(100)
    await pc.evaluate(() => (location.hash = '#/'))
    await pc.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
    await vent(2_500)
    await apne(pc)
    const vist = await rekkefolge(pc)
    const iBasen = (await lagret(ada)).filter((m) => vist.includes(m))
    krev(lik(vist, iBasen), `vist ${vist.join(' | ')}, lagret ${iBasen.join(' | ')}`)
    await vent(1_000)
    krev(lik(await rekkefolge(pc), vist), 'rekkefølgen endret seg etterpå')
    krev((await pc.locator('[data-dnd-placeholder], [data-dnd-dragging]').count()) === 0, 'en plassholder ble liggende igjen')
    return `${lik(vist, for_) ? 'slippet gjaldt ikke' : 'slippet gjaldt'}: ${vist.join(' | ')}`
  })

  await punkt('T13 PC: Bo logger inn i en annen fane mens Adas drag og trykk venter: ingenting skrives på noen av kontoene', async () => {
    paa(pc)
    const bo = await klient(s, 'qa-chat-bo', passord)
    const boOppsett = [...SYNLIGE].reverse().map((modul) => ({ modul, synlig: true }))
    const { error } = await bo.from('brukerinnstillinger').upsert({ nokkel: 'forside.moduler', verdi: boOppsett }, { onConflict: 'bruker_id,nokkel' })
    krev(!error, `Bos oppsett ble ikke lagret: ${error?.message}`)
    await settOppsett()
    await pc.reload()
    await pc.getByRole('button', { name: 'Tilpass forsiden' }).waitFor({ timeout: 30_000 })
    await apne(pc)
    const [adaFor, boFor] = [await lagret(ada), await lagret(bo)]
    const for_ = await rekkefolge(pc)
    const boks = (await handtak(pc, for_[0]!).boundingBox())!
    const [x, y] = [boks.x + boks.width / 2, boks.y + boks.height / 2]
    await pc.mouse.move(x, y)
    await pc.mouse.down()
    await pc.mouse.move(x, y + 8, { steps: 2 })
    await pc.mouse.move(x, y + (await radhoyde(pc, for_[0]!)) * 2.1, { steps: 25 })
    await vent(300)
    // Et trykk som venter på draget.
    const trykk = await trykkStraks(pc, `Flytt ${await navnPaa(pc, for_[3]!)} opp`)
    krev(trykk.fant && trykk.underveis, `knappen ble ikke trykket under draget: ${JSON.stringify(trykk)}`)
    // I en annen fane: Ada logger ut, og Bo logger inn.
    const fane: Side = await pc.context().newPage()
    try {
      await fane.goto(`${miljo.url}/#/`)
      await fane.getByRole('button', { name: /^Kontoen din/ }).click({ timeout: 30_000 })
      await fane.getByRole('button', { name: /Logg ut/ }).click()
      await fane.locator('input[name=username]').waitFor({ timeout: 30_000 })
      await fane.fill('input[name=username]', 'qa-chat-bo')
      await fane.fill('input[name=password]', passord)
      await fane.click('button:has-text("Logg inn")')
      await fane.waitForSelector('input[name=username]', { state: 'detached', timeout: 30_000 })
    } finally {
      await fane.close()
    }
    await pc.mouse.up()
    // Fanen med draget er nå Bos.
    await pc.getByRole('button', { name: /^Kontoen din – Bo/ }).waitFor({ timeout: 30_000 })
    await vent(2_500)
    const [adaEtter, boEtter] = [await lagret(ada), await lagret(bo)]
    krev(lik(adaEtter, adaFor), `Adas oppsett ble endret: ${adaEtter.join(' | ')}`)
    krev(lik(boEtter, boFor), `Bos oppsett ble endret: ${boEtter.join(' | ')}`)
    await apne(pc)
    const vist = await rekkefolge(pc)
    // Panelene Bo ikke har lagret noe om, står skjult nederst.
    krev(lik(vist.filter((m) => boEtter.includes(m)), boEtter.filter((m) => vist.includes(m))), `vist ${vist.join(' | ')}, Bos lagrede ${boEtter.join(' | ')}`)
    return `Ada ${adaEtter.join(' | ')}; Bo ${boEtter.join(' | ')}, og Bos vises`
  })
} catch (e) {
  oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
rapport()
