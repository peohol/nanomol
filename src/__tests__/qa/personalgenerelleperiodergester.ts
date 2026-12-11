/**
 * Nettleserkontrollen av årsgestene for periodene (#860 del C, #863;
 * docs/personal-design.md; A-GPER-05) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med ekte musebevegelser i en vanlig
 * skrivebordskontekst (gestene finnes bare med `(hover: hover) and (pointer:
 * fine)`), bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse.
 *
 * - GP5a dra en hel periode: grip midt i, den løftede pillen er gjennomsiktig,
 *   opprinnelsen stiplet, Fra/Til underveis; slipp gir den nye perioden; en
 *   vaktperiode viser konturen også på andres rader; Esc endrer ingenting.
 * - GP5b håndtakene: slutten ut og inn, starten inn, en enkeltdag blir en
 *   periode, og håndtakene står bare ved periodens ytterkanter.
 * - GP5c markering av tomme celler (også over en registrert status) åpner
 *   statusvalget med datoene; Esc endrer ingenting; et vanlig klikk åpner
 *   boblen for dagen.
 * - GP5d autorulling ved kanten av rutenettet.
 * - GP5f musepekeren viser det et drag gjør (#892): piksel for piksel over en
 *   enkeltdag, en periode og tomme celler er pekeren under musen (hånd, ⟷,
 *   cellemarkør eller vanlig) den samme som gesten et drag derfra begynner.
 * - GP5e en periode med ulik merknad og klokkeslett per dag flyttes over sin
 *   gamle plass, uten revisjonskonflikt, og opplysningene følger dagene (#884).
 * - GP5g over årsskiftet i tidslinjen: årsskiftelinjen, slutten dras inn i det
 *   nye året, hele perioden flyttes over nyttår, og en markering over nyttår
 *   åpner statusvalget (#894).
 *
 * Krokene (C): `data-periodegester` på radene der gestene virker,
 * `data-periodehandtak="start|slutt"`, `data-periodeloft`,
 * `data-periodeopprinnelse`, `data-periodemarkering`, og på cellene
 * `data-periodesammenslaas` og `data-periodekonflikt="egen|overtas"`, og
 * `[role="status"][data-periodedatoer]` med Fra/Til underveis.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalgenerelleperiodergester.ts
 */
import { addDays, startOfWeek } from '@delt/personal/dates'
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
// Sandkasse fantes ikke da migrasjonene ble kjørt: periodeoppsettet nå.
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, celle, boble, lukkBoble } = k
const { I_DAG, MAN, NAVN, rydd, perioder, dagene, registrer, egenOpplysning, tilVisning, nyPeriode, velg, rad } = periodehjelp(s, sandkasse, k, adminId)

/**
 * Forløpet (ti uker) begynner neste mandag, eller i uke 2 neste år når de ti ukene ville gått over nyttår, så jul og
 * nyttår (helligdager, som skjules med helgen) ikke blander seg inn. Årsskiftet prøves for seg i GP5g (#894).
 */
const START = MAN.slice(0, 4) === addDays(MAN, 70).slice(0, 4) ? MAN : startOfWeek(`${Number(MAN.slice(0, 4)) + 1}-01-08`)
const dag = (n: number) => addDays(START, n)
rydd()
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag(90)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, forløpet fra ${START}`)

/** Midten av cellen for medarbeideren og dagen i tidslinjen. */
async function midten(side: Side, navn: string, dato: string) {
  const c = celle(side, navn, dato).first()
  await c.scrollIntoViewIfNeeded()
  const b = await c.boundingBox()
  if (!b) throw new Error(`cellen ${navn} ${dato} synes ikke`)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** Musen ned i punktet, så i små steg til målet (forbi terskelen), uten å slippe. */
async function dra(side: Side, fra: { x: number; y: number }, til: { x: number; y: number }) {
  await side.mouse.move(fra.x, fra.y)
  await side.mouse.down()
  await side.mouse.move(fra.x + 3, fra.y, { steps: 2 })
  await side.mouse.move(til.x, til.y, { steps: 12 })
  await vent(150)
}
const datoerUnderveis = (side: Side) => side.locator('[role="status"][data-periodedatoer]').innerText()
/** Hvor dekkende flaten i elementet er (0–1): bakgrunnens alfa i det innerste barnet ganger elementets opasitet. */
const dekning = (side: Side, sel: string) =>
  side.locator(sel).first().evaluate((el: HTMLElement) => {
    const flate = (el.firstElementChild as HTMLElement | null) ?? el
    const farge = getComputedStyle(flate).backgroundColor
    const alfa = farge.match(/\/\s*([\d.]+)\s*\)$/) ?? farge.match(/^rgba\([^)]*,\s*([\d.]+)\)$/)
    return (alfa ? Number(alfa[1]) : 1) * Number(getComputedStyle(el).opacity)
  })
/** Håndtaket står i laget over rammen, ikke i raden. */
const handtaket = (side: Side, hvilket: 'start' | 'slutt') => side.locator(`[data-periodehandtak="${hvilket}"]`).first()
/**
 * Midten av håndtaket på cellen. Etter et slipp står forhåndsvisningen til lagringen er ferdig, og så
 * lenge viser gestlaget ingen håndtak (`aria-hidden` er av); det ventes det på først. Så beveges musen
 * over cellen til håndtaket synes: hovet måles bare ved en pekerbevegelse.
 */
async function handtakPunkt(side: Side, navn: string, dato: string, hvilket: 'start' | 'slutt') {
  const ledig = side.locator('.periodegester[aria-hidden="true"]')
  await innen(15_000, 'gestlaget er ferdig med forrige slipp', () => ledig.count().then((n: number) => n > 0))
  const { x, y } = await midten(side, navn, dato)
  const h = handtaket(side, hvilket)
  let i = 0
  let b: { x: number; y: number; width: number; height: number } | null = null
  await innen(5_000, `håndtaket ${hvilket} ${navn} ${dato}`, async () => {
    await side.mouse.move(x + (++i % 2 ? 2 : -2), y)
    b = (await h.isVisible()) ? await h.boundingBox() : null
    return b !== null
  }).catch(async (e: Error) => {
    const tilstand = await side.evaluate(
      ([px, py]: number[]) => ({
        under: document.elementFromPoint(px!, py!)?.className ?? null,
        lag: [...document.querySelectorAll('.periodegester *')].map((el) => el.getAttribute('data-periodehandtak') ?? el.className),
      }),
      [x, y],
    )
    throw new Error(`${e.message} (${JSON.stringify(tilstand)}, ${perioder(navn)})`)
  })
  const { x: hx, y: hy, width, height } = b!
  return { x: hx + width / 2, y: hy + height / 2 }
}
/**
 * Drar håndtaket på cellen til målet, uten å slippe. Synes håndtaket uten at gesten begynner, er det
 * en feil i appen (et håndtak som ser grepbart ut, men ikke tar imot trykket), ikke noe testen prøver forbi.
 */
async function draHandtak(side: Side, navn: string, dato: string, hvilket: 'start' | 'slutt', til: () => Promise<{ x: number; y: number }>) {
  await dra(side, await handtakPunkt(side, navn, dato, hvilket), await til())
  if (!(await side.evaluate(() => document.documentElement.hasAttribute('data-periodegest')))) {
    await side.mouse.up()
    throw new Error(`håndtaket ${hvilket} ${navn} ${dato} synes, men gesten begynte ikke`)
  }
}

const qa = qapunkter()
const gpunkt = qa.punkt

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1100 } })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  // Utgangspunktet: Ferie for Alma man.–fre. (uke 1), Vakt 1 for Emil tir. og tor. i uke 3.
  await tilVisning(admin, 'u', dag(0))
  await nyPeriode(admin, NAVN.alma, dag(0), dag(4), 'Ferie')
  await innen(10_000, 'Almas periode', async () => perioder(NAVN.alma) === `${dag(0)}..${dag(4)}|ferie`)
  await lukkBoble(admin)
  registrer(NAVN.emil, dag(15), 'vakt1')
  registrer(NAVN.emil, dag(17), 'vakt1')

  await gpunkt('GP5a dra hele perioden: løftet, opprinnelsen, datoene underveis, Esc og slipp', async () => {
    await tilVisning(admin, 'l', dag(0))
    krev((await rad(admin, NAVN.alma).locator('[data-periodegester]').count()) + (await admin.locator(`tr[data-periodegester]:has(button[data-mal-person="${id(NAVN.alma)}"])`).count()) > 0, 'ingen gester i raden')
    // Grip onsdagen (midt i), og dra én uke frem.
    await dra(admin, await midten(admin, NAVN.alma, dag(2)), await midten(admin, NAVN.alma, dag(9)))
    await innen(3_000, 'den løftede pillen', () => admin.locator('[data-periodeloft]').first().isVisible())
    const o = await dekning(admin, '[data-periodeloft]')
    krev(o > 0.2 && o < 0.95, `den løftede pillen er ikke gjennomsiktig (${o})`)
    krev(await admin.locator('[data-periodeopprinnelse]').first().isVisible(), 'opprinnelsen synes ikke')
    const underveis = await datoerUnderveis(admin)
    await bilde(admin, 'gp5a-drar')
    // Esc: ingenting endres.
    await admin.keyboard.press('Escape')
    await admin.mouse.up()
    await vent(400)
    krev(perioder(NAVN.alma) === `${dag(0)}..${dag(4)}|ferie`, `Esc endret perioden: ${perioder(NAVN.alma)}`)
    krev((await admin.locator('[data-periodeloft]').count()) === 0, 'løftet står etter Esc')
    // Slipp: slippdatoen er den nye starten, varigheten den samme.
    await dra(admin, await midten(admin, NAVN.alma, dag(2)), await midten(admin, NAVN.alma, dag(9)))
    await admin.mouse.up()
    await innen(10_000, 'perioden flyttet', async () => dagene(NAVN.alma, dag(7), dag(11)) === 'ferie,ferie,ferie,ferie,ferie' && dagene(NAVN.alma, dag(0), dag(4)) === ',,,,')
    return underveis
  })

  await gpunkt('GP5a vaktperiode over andres vakter: konturen på deres rader, og overtakelsen ved slipp', async () => {
    registrer(NAVN.sanna, dag(14), 'vakt1')
    await tilVisning(admin, 'l', dag(14))
    // Høyre håndtak på Sannas Vakt 1 mandag ut til fredag: tirsdag og torsdag er Emils.
    await draHandtak(admin, NAVN.sanna, dag(14), 'slutt', () => midten(admin, NAVN.sanna, dag(18)))
    const andres = await rad(admin, NAVN.emil).locator('td[data-periodekonflikt="overtas"]').count()
    krev(andres === 2, `konturen på Emils rad: ${andres}`)
    await bilde(admin, 'gp5a-kontur-andres-rad')
    await admin.mouse.up()
    await velg(admin, 'Bekreft overtakelse', /^Bekreft overtakelse av 2 Vakt 1/)
    await innen(10_000, 'Sanna har uka', async () => dagene(NAVN.sanna, dag(14), dag(18)) === 'vakt1,vakt1,vakt1,vakt1,vakt1')
    await lukkBoble(admin).catch(() => undefined)
    return `${andres} på andres rad`
  })

  await gpunkt('GP5b håndtakene: slutten ut og inn, starten inn, og en enkeltdag blir en periode', async () => {
    await tilVisning(admin, 'l', dag(7))
    const handtak = (navn: string, dato: string, hvilket: 'start' | 'slutt', til: string) => draHandtak(admin, navn, dato, hvilket, () => midten(admin, navn, til))
    // Slutten fra fre. til tir. uka etter (over helgen), så tilbake til ons.
    await handtak(NAVN.alma, dag(9), 'slutt', dag(15))
    await admin.mouse.up()
    await innen(10_000, 'utvidet', async () => perioder(NAVN.alma) === `${dag(7)}..${dag(15)}|ferie`)
    await handtak(NAVN.alma, dag(9), 'slutt', dag(9))
    await admin.mouse.up()
    await innen(10_000, 'forkortet', async () => perioder(NAVN.alma) === `${dag(7)}..${dag(9)}|ferie`)
    // Starten fra man. til tir.
    await handtak(NAVN.alma, dag(8), 'start', dag(8))
    await admin.mouse.up()
    await innen(10_000, 'starten flyttet', async () => perioder(NAVN.alma) === `${dag(8)}..${dag(9)}|ferie`)
    // En enkeltdag (Hjemmekontor for Jonas) dras ut til en periode på tre dager.
    registrer(NAVN.jonas, dag(21), 'hjemmekontor')
    await tilVisning(admin, 'l', dag(21))
    await handtak(NAVN.jonas, dag(21), 'slutt', dag(23))
    await admin.mouse.up()
    await innen(10_000, 'enkeltdagen ble en periode', async () => dagene(NAVN.jonas, dag(21), dag(23)) === 'hjemmekontor,hjemmekontor,hjemmekontor')
    await bilde(admin, 'gp5b-handtak')
  })

  await gpunkt('GP5c markering av tomme celler over en status åpner statusvalget med datoene; Esc og vanlig klikk', async () => {
    registrer(NAVN.noor, dag(30), 'opplaering')
    await tilVisning(admin, 'l', dag(28))
    // Esc midt i markeringen: ingenting.
    await dra(admin, await midten(admin, NAVN.noor, dag(28)), await midten(admin, NAVN.noor, dag(32)))
    await innen(3_000, 'markeringen', () => admin.locator('[data-periodemarkering]').first().isVisible())
    const underveis = await datoerUnderveis(admin)
    await bilde(admin, 'gp5c-markering')
    await admin.keyboard.press('Escape')
    await admin.mouse.up()
    await vent(400)
    krev((await boble(admin).count()) === 0 && dagene(NAVN.noor, dag(28), dag(32)) === ',,opplaering,,', 'Esc endret noe')
    // Bakover fra fredag til mandag, slipp: statusvalget med datoene.
    await dra(admin, await midten(admin, NAVN.noor, dag(32)), await midten(admin, NAVN.noor, dag(28)))
    await admin.mouse.up()
    await innen(5_000, 'statusvalget', () => boble(admin).isVisible())
    await boble(admin).getByRole('button', { name: 'Forskning', exact: true }).click()
    await boble(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await velg(admin, 'Noen datoer har andre statuser', 'Erstatt eksisterende statuser')
    await innen(10_000, 'perioden fra markeringen', async () => dagene(NAVN.noor, dag(28), dag(32)) === 'forskning,forskning,forskning,forskning,forskning')
    await lukkBoble(admin).catch(() => undefined)
    // Et vanlig klikk på en tom celle åpner boblen for dagen.
    await celle(admin, NAVN.noor, dag(35)).first().click()
    await innen(5_000, 'boblen for dagen', () => boble(admin).isVisible())
    await lukkBoble(admin)
    return underveis
  })

  await gpunkt('GP5e en periode med ulik merknad per dag flyttes over sin gamle plass (#884)', async () => {
    const fra = dag(42)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.tobias, fra, addDays(fra, 3), 'Forskning', 'Prosjektarbeid')
    await innen(10_000, 'perioden', async () => perioder(NAVN.tobias) !== '')
    await lukkBoble(admin)
    egenOpplysning(NAVN.tobias, addDays(fra, 2), 'Undervisning', [480, 720])
    await admin.reload() // dagens opplysning ble skrevet rett i databasen
    await tilVisning(admin, 'l', fra)
    // Grip den første dagen og flytt to dager frem: den nye plassen overlapper den gamle.
    await dra(admin, await midten(admin, NAVN.tobias, fra), await midten(admin, NAVN.tobias, addDays(fra, 2)))
    await admin.mouse.up()
    await innen(10_000, 'flyttet', async () => dagene(NAVN.tobias, fra, addDays(fra, 5)) === ',,forskning,forskning,forskning,forskning')
    const merknad = lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.tobias)}' and dato = '${addDays(fra, 4)}'`)
    krev(merknad === 'Undervisning', `merknaden fulgte ikke dagen: «${merknad}»`)
    krev((await admin.locator('.kmelding').allInnerTexts()).every((t: string) => !/endret av en annen/i.test(t)), 'revisjonskonflikt')
    return perioder(NAVN.tobias)
  })

  await gpunkt('GP5g over årsskiftet: slutten dras inn i det nye året, perioden flyttes over nyttår, og markeringen går over årsskiftet (#894)', async () => {
    const nyttar = `${Number(I_DAG.slice(0, 4)) + 1}-01-01`
    // Mandagen i uka med nyttårsaften: tre dager i desember (eller over nyttår), så slutten dras til onsdag uka etter.
    const man = startOfWeek(addDays(nyttar, -1))
    const d = (n: number) => addDays(man, n)
    await tilVisning(admin, 'u', man)
    await nyPeriode(admin, NAVN.henrik, man, d(2), 'Ferie')
    await innen(10_000, 'Henriks periode', async () => perioder(NAVN.henrik) === `${man}..${d(2)}|ferie`)
    await lukkBoble(admin)
    await tilVisning(admin, 'l', man)
    // Linjen står ved årets første viste dag (nyttårsdagen er skjult når helgen og helligdagene er det).
    krev((await admin.locator(`[data-dato-hode^="${nyttar.slice(0, 7)}"].aarsskifte`).count()) === 1, 'ingen årsskiftelinje ved årets første dag')
    await draHandtak(admin, NAVN.henrik, d(2), 'slutt', () => midten(admin, NAVN.henrik, d(9)))
    const underveis = await datoerUnderveis(admin)
    krev(underveis.includes(nyttar.slice(0, 4)), `datoene underveis sier ikke det nye året: ${underveis}`)
    await bilde(admin, 'gp5f-handtak-over-nyttar')
    await admin.mouse.up()
    await innen(10_000, 'forlenget over nyttår', async () => perioder(NAVN.henrik).startsWith(`${man}..`) && perioder(NAVN.henrik).endsWith(`..${d(9)}|ferie`))
    // Hele perioden en uke frem: den begynner fortsatt i desember eller like etter, og slutter i januar.
    await dra(admin, await midten(admin, NAVN.henrik, d(1)), await midten(admin, NAVN.henrik, d(8)))
    await admin.mouse.up()
    await innen(10_000, 'flyttet over nyttår', async () => perioder(NAVN.henrik).startsWith(`${d(7)}..`) && perioder(NAVN.henrik).endsWith(`..${d(16)}|ferie`))
    // Markering over nyttår: statusvalget åpnes med datoene, Esc endrer ingenting.
    await dra(admin, await midten(admin, NAVN.ida, d(2)), await midten(admin, NAVN.ida, d(9)))
    await innen(3_000, 'markeringen over nyttår', () => admin.locator('[data-periodemarkering]').first().isVisible())
    await bilde(admin, 'gp5f-markering-over-nyttar')
    await admin.mouse.up()
    await innen(5_000, 'statusvalget', () => boble(admin).isVisible())
    await admin.keyboard.press('Escape')
    await vent(400)
    krev(dagene(NAVN.ida, d(2), d(9)) === ',,,,,,,', 'markeringen endret noe')
    return `${perioder(NAVN.henrik)}; ${underveis.replace(/\s+/g, ' ')}`
  })

  await gpunkt('GP5f pekeren viser det et drag gjør, piksel for piksel (#892)', async () => {
    // Midt i vinduet, så ingen kantrulling flytter rutenettet underveis: en enkeltdag og en periode på tre dager.
    const fra = dag(49)
    registrer(NAVN.ida, addDays(fra, 1), 'hjemmekontor')
    for (const n of [3, 4, 5]) registrer(NAVN.ida, addDays(fra, n), 'forskning')
    await admin.reload()
    await tilVisning(admin, 'l', fra)
    await celle(admin, NAVN.ida, addDays(fra, 3)).first().evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'center', inline: 'center' }))
    await vent(400)
    // Klikket etter et avbrutt trykk skal ikke åpne boblen i radene; bare under denne prøven.
    await admin.evaluate(() => {
      const w = window as Window & { __stoppKlikk?: (e: Event) => void }
      w.__stoppKlikk = (e: Event) => {
        if (!(e.target instanceof Element) || !e.target.closest('tr[data-periodegester]')) return
        e.stopPropagation()
        e.preventDefault()
      }
      window.addEventListener('click', w.__stoppKlikk, true)
    })
    const pekerGest: Record<string, string> = { grab: 'flytt', 'ew-resize': 'kant', cell: 'markering' }
    const a = (await celle(admin, NAVN.ida, fra).first().boundingBox())!
    const z = (await celle(admin, NAVN.ida, addDays(fra, 6)).first().boundingBox())!
    const y = a.y + a.height / 2
    const avvik: string[] = []
    const flervalg = admin.getByRole('button', { name: /Velg flere/ }).first()
    /** Pekeren og draget i hvert punkt; gir gestene draget begynte. */
    const sveip = async (fra: number, til: number, steg: number, hva: string) => {
    const gester = new Set<string>()
    for (let x = fra; x < til; x += steg) {
      await admin.mouse.move(x, y + 1)
      await admin.mouse.move(x, y)
      const peker = await admin.evaluate(([px, py]: number[]) => getComputedStyle(document.elementFromPoint(px!, py!)!).cursor, [x, y])
      await admin.mouse.down()
      await admin.mouse.move(x, y + 3)
      await admin.mouse.move(x, y + 7)
      const gest = await admin.evaluate(() => document.documentElement.getAttribute('data-periodegest') ?? '')
      await admin.evaluate(() => window.dispatchEvent(new Event('blur')))
      await admin.mouse.up()
      const viser = pekerGest[peker] ?? ''
      const gjor = gest === 'start' || gest === 'slutt' ? 'kant' : gest
      gester.add(gjor)
      if (viser !== gjor) avvik.push(`${hva} ${x - Math.round(a.x)} px: pekeren ${peker}, draget ${gest || 'ingenting'}`)
    }
    return gester
    }
    const sett = await sveip(Math.round(a.x), z.x + z.width, 2, '')
    // Med «Velg flere» på gjør et drag ingenting: da står heller ingen hånd, ⟷ eller cellemarkør (#892).
    await flervalg.click()
    await innen(3_000, '«Velg flere» på', () => admin.locator('[aria-selected]').count().then((n: number) => n > 0))
    const iFlervalg = await sveip(Math.round(a.x), z.x + z.width, 6, 'Velg flere:')
    await flervalg.click()
    await vent(300)
    krev([...iFlervalg].join() === '', `draget gjorde noe i «Velg flere»: ${[...iFlervalg].join(', ')}`)
    await admin.evaluate(() => window.removeEventListener('click', (window as Window & { __stoppKlikk?: (e: Event) => void }).__stoppKlikk!, true))
    krev(avvik.length === 0, `pekeren og draget er ulike: ${avvik.slice(0, 8).join('; ')}`)
    krev(['flytt', 'kant', 'markering'].every((g) => sett.has(g)), `ikke alle gestene ble prøvd: ${[...sett].join(', ')}`)
    return `${[...sett].join(', ')} uten avvik`
  })

  await gpunkt('GP5d autorulling ved kanten', async () => {
    await tilVisning(admin, 'l', dag(0))
    const ramme = admin.locator('[data-rull]').first()
    const maal = () => ramme.evaluate((el: HTMLElement) => ({ x: el.scrollLeft, maks: el.scrollWidth - el.clientWidth, navn: Number(el.dataset.rull) || 0 }))
    const for_ = await maal()
    // Mot den kanten det er noe å rulle til (vinduet begynner og slutter ved kantene).
    const hoyre = for_.x < for_.maks / 2
    const b = (await ramme.boundingBox())!
    const start = await midten(admin, NAVN.maja, dag(1))
    await dra(admin, start, { x: hoyre ? b.x + b.width - 4 : b.x + for_.navn + 4, y: start.y })
    await vent(1_200)
    const etter = (await maal()).x
    await admin.keyboard.press('Escape')
    await admin.mouse.up()
    krev(hoyre ? etter > for_.x : etter < for_.x, `rullet ikke ${hoyre ? 'mot høyre' : 'mot venstre'}: ${for_.x} → ${etter}`)
    return `${hoyre ? 'høyre' : 'venstre'}: ${for_.x} → ${etter}`
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
