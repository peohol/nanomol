/**
 * Nettleserkontrollen av Escape og mellomrom i kalenderen (#899, del B av
 * #897; docs/personal-design.md §4 «Taster») i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med ekte taster og musebevegelser i en vanlig
 * skrivebordskontekst, bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse:
 *
 * - TA1 Escape i «Velg flere» avslutter flervalget og tømmer utvalget, i
 *   uka og tidslinjen, uten å gå til forsiden; en åpen meny lukkes først.
 * - TA2 Escape under et drag (periodegesten, zoomen i tidsradene) avbryter
 *   bare draget: ingenting endres, flervalget og siden står, og museknappen
 *   som slippes etterpå, åpner ingen boble.
 * - TA3 håndverktøyet: mellomrom holdt gir åpen hånd og aksentkant, et drag
 *   over statuser og tomme celler panorerer tidslinjen (lukket hånd)
 *   uten å endre noe eller åpne noe, og når tasten slippes, er alt som før;
 *   lyst og mørkt tema.
 * - TA4 mellomrom åpner ikke statusboblen og velger ikke i rutenettet (Enter
 *   gjør det), men virker som før i et tekstfelt og på knappen «Velg flere».
 * - TA5 modusen blir ikke hengende: tap av fokus mens tasten holdes, og
 *   tasten sluppet under draget (draget fullføres, så vanlig modus).
 * - TA7 lange drag med hånden over tidslinjevinduets grense, begge veier, uten
 *   hopp, og Escape midt i et langt drag tilbake der det begynte.
 * - TA8 mellomrom under en periodegest gir ingen hånd; gesten fortsetter, og
 *   først et nytt trykk på tasten gir hånden.
 * - TA9 håndverktøyet på skrå (#943): vannrett i rammen og loddrett på siden
 *   (vanlig visning) eller i rutenettet (fullsidevisningen), i samme drag;
 *   Escape setter begge tilbake.
 * - TA6 ingen feil i konsollen.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=TA1,TA3] npx vite-node src/__tests__/qa/personaltasternettleser.ts
 */
import { addDays } from '@delt/personal/dates'
import { DRAG } from '../../personal/kalender/drag'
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
const { celle, boble } = k
const { MAN, NAVN, rydd, perioder, registrer, tilVisning } = periodehjelp(s, sandkasse, k, adminId)
const dag = (n: number) => addDays(MAN, n)
const ALMA = NAVN.alma
const JONAS = NAVN.jonas

/** Alt som er registrert i Sandkasse fra uka før forløpet: det som ikke skal endres av noe her. */
const alt = () =>
  lokalSql(s, `select coalesce(string_agg(medarbeider_id || '|' || dato || '|' || status_id, ',' order by medarbeider_id, dato), '') from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(MAN, -7)}'`) +
  `#${perioder(ALMA)}#${perioder(JONAS)}`

/** Datoen ved venstre kant av tidslinjen (52 px til høyre for navnekolonnen, som tidslinjen selv måler). */
const kantdato = (side: Side): Promise<string> =>
  side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
    const kant = r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0) + 52
    return [...r.querySelectorAll<HTMLElement>('[data-dato-hode]')].find((h) => h.getBoundingClientRect().right > kant)!.dataset.datoHode!
  })
/** Den første datoen tidslinjen har tegnet (vinduets start). */
const vindusstart = (side: Side): Promise<string> => side.evaluate(() => document.querySelector<HTMLElement>('.tidslinje__ramme [data-dato-hode]')!.dataset.datoHode!)
const dagerMellom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

const qa = qapunkter()
const punkt = qa.punkt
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

/** Midten av cellen (rullet inn midt i rammen, så ingen kantrulling tar over). */
async function midten(side: Side, navn: string, dato: string) {
  const c = celle(side, navn, dato).first()
  await c.evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'center', inline: 'center' }))
  await vent(150)
  const b = await c.boundingBox()
  if (!b) throw new Error(`cellen ${navn} ${dato} synes ikke`)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const rull = (side: Side): Promise<number> => side.evaluate(() => Math.round(document.querySelector<HTMLElement>('.tidslinje__ramme')!.scrollLeft))
const modus = (side: Side): Promise<string | null> => side.evaluate(() => document.querySelector<HTMLElement>('.kalender')!.dataset.panorering ?? null)
const iKalenderen = async (side: Side) => (await side.evaluate(() => location.hash)).startsWith('#/personal/kalender')
const flervalgPa = async (side: Side) => (await side.getByRole('button', { name: 'Velg flere' }).getAttribute('aria-pressed')) === 'true'
const valgte = (side: Side): Promise<number> => side.locator('.kalender [aria-selected="true"]').count()
const bobler = (side: Side): Promise<number> => side.locator('[role="dialog"]').count()
/** Pekeren CSS gir i punktet (det Playwright ikke viser i skjermbildene). */
const pekerI = (side: Side, p: { x: number; y: number }): Promise<string> =>
  side.evaluate(([x, y]: number[]) => getComputedStyle(document.elementFromPoint(x!, y!)!).cursor, [p.x, p.y])

try {
  rydd()
  // En ferieperiode for Alma (tirsdag–torsdag) og en enkeltdag for Jonas, midt i forløpet.
  for (const d of [dag(1), dag(2), dag(3)]) registrer(ALMA, d, 'ferie')
  registrer(JONAS, dag(2), 'hjemmekontor')
  k.sql(`select personal.normaliser_perioder('${sandkasse}', '${k.id(ALMA)}', null, null)`)
  const admin = await nySide({ viewport: { width: 1440, height: 900 } })
  qa.side = admin
  logg(`Sandkasse ${sandkasse}, forløpet fra ${MAN}`)

  await punkt('TA1 Escape i «Velg flere» avslutter flervalget og tømmer utvalget, uten forsiden; en meny lukkes først', async () => {
    const ut: string[] = []
    for (const visning of ['u', 'l'] as const) {
      await tilVisning(admin, visning, dag(2))
      await admin.getByRole('button', { name: 'Velg flere' }).click()
      await celle(admin, JONAS, dag(0)).first().click()
      await celle(admin, JONAS, dag(1)).first().click()
      krev((await valgte(admin)) === 2, `${visning}: ${await valgte(admin)} valgt, ikke 2`)
      if (visning === 'u') await bilde(admin, 'ta1-velg-flere-uke')
      // En meny (filteret) over flervalget: Escape lukker bare den.
      await admin.getByRole('button', { name: /^Fremhev/ }).first().click()
      await innen(5_000, 'filtermenyen', async () => (await bobler(admin)) > 0)
      await admin.keyboard.press('Escape')
      await innen(5_000, 'menyen lukket', async () => (await bobler(admin)) === 0)
      krev((await flervalgPa(admin)) && (await valgte(admin)) === 2, `${visning}: Escape i menyen avsluttet også flervalget`)
      await admin.keyboard.press('Escape')
      await vent(300)
      krev(!(await flervalgPa(admin)), `${visning}: flervalget står etter Escape`)
      krev((await valgte(admin)) === 0 && (await admin.locator('.flervalgslinje').count()) === 0, `${visning}: utvalget eller linjen står etter Escape`)
      krev(await iKalenderen(admin), `${visning}: Escape gikk til ${await admin.evaluate(() => location.hash)}`)
      ut.push(`${visning}: meny, så flervalg`)
    }
    await bilde(admin, 'ta1-etter-escape-tidslinje')
    return ut.join('; ')
  })

  await punkt('TA2 Escape under et drag avbryter bare draget; ingenting endres, og slippet åpner ingenting', async () => {
    await tilVisning(admin, 'l', dag(2))
    const for_ = alt()
    // Periodegesten: hele ferieperioden dras to dager, Escape, så slippes knappen.
    const fra = await midten(admin, ALMA, dag(2))
    const kol = (await celle(admin, ALMA, dag(3)).first().boundingBox())!.x - (await celle(admin, ALMA, dag(2)).first().boundingBox())!.x
    const til = { x: fra.x + 2 * kol, y: fra.y }
    await admin.mouse.move(fra.x, fra.y)
    await admin.mouse.down()
    await admin.mouse.move(fra.x + 3, fra.y, { steps: 2 })
    await admin.mouse.move(til.x, til.y, { steps: 10 })
    await innen(5_000, 'gesten', () => admin.evaluate(() => document.documentElement.hasAttribute('data-periodegest')))
    await admin.keyboard.press('Escape')
    krev(!(await admin.evaluate(() => document.documentElement.hasAttribute('data-periodegest'))), 'gesten står etter Escape')
    await admin.mouse.up()
    await vent(600)
    krev((await bobler(admin)) === 0, 'slippet etter Escape åpnet en boble')
    krev(await iKalenderen(admin), 'Escape under draget gikk til forsiden')
    krev(alt() === for_, `periodegesten endret noe: ${alt()}`)
    // Zoomen i tidsradene: bredden og rullingen tilbake, og klikket på datoen åpner ikke dagen.
    const hode = admin.locator(`[data-dato-hode="${dag(2)}"]`)
    const b = (await hode.boundingBox())!
    const r0 = await rull(admin)
    const bredde0 = b.width
    await admin.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await admin.mouse.down()
    await admin.mouse.move(b.x + b.width / 2 - 60, b.y + b.height / 2 + 80, { steps: 10 })
    await vent(150)
    const zoomet = (await hode.boundingBox())!.width
    krev(zoomet > bredde0 * 1.3, `zoomen begynte ikke (${bredde0} → ${zoomet})`)
    await admin.keyboard.press('Escape')
    await vent(150)
    const etter = (await hode.boundingBox())!.width
    krev(Math.abs(etter - bredde0) < 1 && Math.abs((await rull(admin)) - r0) <= 1, `Escape la ikke tilbake bredden/rullingen (${bredde0}/${r0} → ${etter}/${await rull(admin)})`)
    await admin.mouse.up()
    await vent(400)
    krev((await admin.evaluate(() => location.hash)) === '#/personal/kalender' && (await admin.locator('.rutenett--tidslinje').count()) === 1, 'slippet etter Escape åpnet dagen')
    return `periodegest og zoom avbrutt, ingenting endret (zoom ${Math.round(bredde0)} → ${Math.round(zoomet)} → ${Math.round(etter)} px)`
  })

  await punkt('TA3 håndverktøyet: mellomrom holdt, dra over statuser og tomme celler panorerer bare; lyst og mørkt', async () => {
    const ut: string[] = []
    for (const tema of ['light', 'dark'] as const) {
      await admin.emulateMedia({ colorScheme: tema })
      await tilVisning(admin, 'l', dag(2))
      const for_ = alt()
      const fra = await midten(admin, ALMA, dag(2))
      await admin.mouse.move(fra.x, fra.y)
      await celle(admin, JONAS, dag(5)).first().focus()
      krev((await modus(admin)) === null, 'modusen før mellomrom')
      await admin.keyboard.down(' ')
      await vent(100)
      krev((await modus(admin)) === 'klar', `modusen er ${await modus(admin)}`)
      const peker = await pekerI(admin, fra)
      krev(peker === 'grab', `pekeren over perioden er «${peker}», ikke en åpen hånd`)
      const kant = await admin.evaluate(() => {
        const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const probe = document.createElement('span')
        probe.style.color = 'var(--aksent)'
        document.body.append(probe)
        const aksent = getComputedStyle(probe).color
        probe.remove()
        return getComputedStyle(r).borderTopColor === aksent
      })
      krev(kant, 'rammen har ikke aksentkanten')
      await bilde(admin, `ta3-hand-klar-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      const r0 = await rull(admin)
      await admin.mouse.down()
      await admin.mouse.move(fra.x - 200, fra.y + 40, { steps: 12 })
      krev((await modus(admin)) === 'drar', `modusen under draget er ${await modus(admin)}`)
      krev((await pekerI(admin, { x: fra.x - 200, y: fra.y + 40 })) === 'grabbing', 'ikke en lukket hånd under draget')
      const r1 = await rull(admin)
      krev(Math.abs(r1 - r0 - 200) <= 2, `rullingen ${r0} → ${r1}, ikke +200`)
      krev(!(await admin.evaluate((merke: string) => document.documentElement.hasAttribute('data-periodegest') || document.documentElement.hasAttribute(merke), DRAG)), 'en gest eller flytting begynte')
      await bilde(admin, `ta3-hand-drar-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      await admin.mouse.up()
      await vent(300)
      krev((await modus(admin)) === 'klar', 'modusen etter slippet mens tasten holdes')
      // Et klikk og et dobbeltklikk med hånden åpner og sletter ingenting.
      const tom = await midten(admin, JONAS, dag(3))
      await admin.mouse.click(tom.x, tom.y)
      await admin.mouse.dblclick(fra.x, fra.y)
      await vent(400)
      krev((await bobler(admin)) === 0, 'et klikk med hånden åpnet en boble')
      await admin.keyboard.up(' ')
      await vent(100)
      krev((await modus(admin)) === null, 'modusen står etter at tasten er sluppet')
      krev(alt() === for_, `håndverktøyet endret noe: ${alt()}`)
      // Vanlig modus igjen: et klikk på en tom celle åpner boblen.
      await admin.mouse.click(tom.x, tom.y)
      await innen(5_000, 'boblen etter vanlig klikk', async () => (await bobler(admin)) > 0)
      await admin.keyboard.press('Escape')
      await innen(5_000, 'boblen lukket', async () => (await bobler(admin)) === 0)
      ut.push(`${tema}: +${r1 - r0} px`)
    }
    await admin.emulateMedia({ colorScheme: 'light' })
    return ut.join('; ')
  })

  await punkt('TA4 mellomrom åpner ikke boblen og velger ikke i rutenettet (Enter gjør det), men virker i felt og knapper', async () => {
    await tilVisning(admin, 'l', dag(2))
    const c = celle(admin, JONAS, dag(3)).first()
    await c.focus()
    await admin.keyboard.press(' ')
    await vent(400)
    krev((await bobler(admin)) === 0, 'mellomrom åpnet statusboblen')
    await admin.keyboard.press('Enter')
    await innen(5_000, 'Enter åpner boblen', async () => (await bobler(admin)) > 0)
    // Mellomrom i et tekstfelt i boblen skriver et mellomrom.
    const felt = boble(admin).locator('input[type="text"], textarea').first()
    if (await felt.count()) {
      await felt.focus()
      await admin.keyboard.type('a b')
      krev((await felt.inputValue()).includes('a b'), 'mellomrom i feltet ble borte')
    }
    await admin.keyboard.press('Escape')
    await innen(5_000, 'boblen lukket', async () => (await bobler(admin)) === 0)
    // Mellomrom på «Velg flere» slår det på, og i flervalg velger mellomrom ikke cellen; Enter gjør det.
    await admin.getByRole('button', { name: 'Velg flere' }).focus()
    await admin.keyboard.press(' ')
    krev(await flervalgPa(admin), 'mellomrom på «Velg flere» virket ikke')
    await c.focus()
    await admin.keyboard.press(' ')
    await vent(200)
    krev((await valgte(admin)) === 0, 'mellomrom valgte cellen i flervalg')
    await admin.keyboard.press('Enter')
    krev((await valgte(admin)) === 1, 'Enter valgte ikke cellen')
    await admin.keyboard.press('Escape')
    krev(!(await flervalgPa(admin)), 'Escape avsluttet ikke flervalget')
    return 'mellomrom: ingen boble/valg i rutenettet; Enter: boble/valg; felt og knapp som før'
  })

  await punkt('TA5 modusen blir ikke hengende: tap av fokus, og tasten sluppet under draget', async () => {
    await tilVisning(admin, 'l', dag(2))
    await celle(admin, JONAS, dag(5)).first().focus()
    await admin.keyboard.down(' ')
    krev((await modus(admin)) === 'klar', 'modusen kom ikke')
    await admin.evaluate(() => window.dispatchEvent(new Event('blur')))
    krev((await modus(admin)) === null, 'modusen står etter tap av fokus')
    await admin.keyboard.up(' ')
    // Tasten slippes mens det dras: draget fullføres, så er modusen av.
    const fra = await midten(admin, JONAS, dag(3))
    await admin.mouse.move(fra.x, fra.y)
    await celle(admin, JONAS, dag(3)).first().focus()
    await admin.keyboard.down(' ')
    const r0 = await rull(admin)
    await admin.mouse.down()
    await admin.mouse.move(fra.x - 60, fra.y, { steps: 5 })
    await admin.keyboard.up(' ')
    krev((await modus(admin)) === 'drar', 'draget stanset da tasten ble sluppet')
    await admin.mouse.move(fra.x - 120, fra.y, { steps: 5 })
    await admin.mouse.up()
    krev((await modus(admin)) === null, 'modusen står etter slippet')
    krev(Math.abs((await rull(admin)) - r0 - 120) <= 2, 'draget ble ikke fullført')
    await vent(400)
    krev((await bobler(admin)) === 0, 'slippet åpnet en boble')
    return 'blur nullstiller; slipp under draget fullfører'
  })

  await punkt('TA7 lange drag med hånden over vindusgrensen begge veier, uten hopp; Escape tilbake til starten', async () => {
    await tilVisning(admin, 'l', dag(2))
    const ramme = (await admin.locator('.tidslinje__ramme').boundingBox())!
    const y = ramme.y + ramme.height * 0.6
    const venstre = ramme.x + 200
    const hoyre = ramme.x + ramme.width - 60
    /** Ett drag med hånden fra `fra` til `til` (x), i små steg; `slipp` usann holder knappen nede. */
    async function draHand(fra: number, til: number, slipp = true) {
      await admin.mouse.move(fra, y)
      await admin.mouse.down()
      const steg = 24
      for (let i = 1; i <= steg; i++) {
        await admin.mouse.move(fra + ((til - fra) * i) / steg, y)
        await vent(25)
      }
      if (slipp) await admin.mouse.up()
      await vent(500)
    }
    await celle(admin, JONAS, dag(2)).first().focus()
    await admin.keyboard.down(' ')
    const datoer = [await kantdato(admin)]
    // Bakover (dra mot høyre) fire ganger, så fremover like mange.
    for (const retning of [1, -1]) {
      for (let i = 0; i < 4; i++) {
        await (retning > 0 ? draHand(venstre, hoyre) : draHand(hoyre, venstre))
        datoer.push(await kantdato(admin))
      }
    }
    const steg = datoer.slice(1).map((d, i) => dagerMellom(datoer[i]!, d))
    krev(steg.slice(0, 4).every((n) => n < -15 && n > -60), `bakover: ${datoer.join(' → ')} (${steg.join(', ')})`)
    krev(steg.slice(4).every((n) => n > 15 && n < 60), `fremover: ${datoer.join(' → ')} (${steg.join(', ')})`)
    krev(Math.abs(dagerMellom(datoer[0]!, datoer[datoer.length - 1]!)) <= 3, `tilbake fram og tilbake: ${datoer[0]} → ${datoer[datoer.length - 1]}`)
    // Escape midt i et langt drag som går over vindusgrensen (vinduets første dato endres underveis): tilbake der
    // draget begynte. Et drag som ikke kom over grensen, slippes, og neste prøves.
    let start = ''
    let underveis = ''
    let etter = ''
    for (let forsok = 0; forsok < 12 && !etter; forsok++) {
      start = await kantdato(admin)
      const vindu = await vindusstart(admin)
      await draHand(venstre, hoyre, false)
      underveis = await kantdato(admin)
      logg(`  forsøk ${forsok}: ${start} → ${underveis}, vinduet ${vindu} → ${await vindusstart(admin)}`)
      if ((await vindusstart(admin)) === vindu) {
        await admin.mouse.up()
        await vent(400)
        continue
      }
      await admin.keyboard.press('Escape')
      await vent(400)
      await admin.mouse.up()
      await vent(400)
      etter = await kantdato(admin)
    }
    await admin.keyboard.up(' ')
    await vent(300)
    krev(!!etter, 'ingen av dragene gikk over vindusgrensen')
    krev(dagerMellom(underveis, start) > 15, `draget kom ikke langt nok før Escape (${start} → ${underveis})`)
    krev(Math.abs(dagerMellom(start, etter)) <= 1, `Escape: ${start} → ${underveis} → ${etter}`)
    krev((await bobler(admin)) === 0 && (await modus(admin)) === null, 'en boble eller hånden står etter Escape og slipp')
    return `${datoer.join(' → ')}; Escape ${underveis} → ${etter}`
  })

  await punkt('TA8 mellomrom under en periodegest gir ingen hånd; gesten fortsetter som før', async () => {
    rydd()
    for (const d of [dag(1), dag(2), dag(3)]) registrer(ALMA, d, 'ferie')
    k.sql(`select personal.normaliser_perioder('${sandkasse}', '${k.id(ALMA)}', null, null)`)
    await tilVisning(admin, 'l', dag(2))
    const fra = await midten(admin, ALMA, dag(2))
    const kol = (await celle(admin, ALMA, dag(3)).first().boundingBox())!.x - (await celle(admin, ALMA, dag(2)).first().boundingBox())!.x
    await admin.mouse.move(fra.x, fra.y)
    await admin.mouse.down()
    await admin.mouse.move(fra.x + 3, fra.y, { steps: 2 })
    await admin.mouse.move(fra.x + kol, fra.y, { steps: 6 })
    await innen(5_000, 'gesten', () => admin.evaluate(() => document.documentElement.hasAttribute('data-periodegest')))
    await admin.keyboard.down(' ')
    await vent(150)
    krev((await modus(admin)) === null, `hånden kom midt i gesten (${await modus(admin)})`)
    const kant = await admin.evaluate(() => getComputedStyle(document.querySelector('.tidslinje__ramme')!).borderTopColor)
    await admin.mouse.move(fra.x + 2 * kol, fra.y, { steps: 6 })
    krev(await admin.evaluate(() => document.documentElement.hasAttribute('data-periodegest')), 'gesten stanset')
    await admin.mouse.up()
    await vent(300)
    krev((await modus(admin)) === null, 'hånden kom da gesten var over, uten nytt trykk')
    await admin.keyboard.up(' ')
    await innen(10_000, 'perioden flyttet to dager', async () => perioder(ALMA).startsWith(`${dag(3)}..${dag(5)}|ferie`))
    await admin.keyboard.down(' ')
    krev((await modus(admin)) === 'klar', 'et nytt trykk ga ikke hånden')
    await admin.keyboard.up(' ')
    return `kant under gesten ${kant}; ${perioder(ALMA)}`
  })

  await punkt('TA9 håndverktøyet på skrå: vannrett i rammen og loddrett på siden, eller i rutenettet i fullsidevisningen; Escape setter begge tilbake (#943)', async () => {
    const ut: string[] = []
    /** Rullingen vannrett i rammen og loddrett der det ruller loddrett: siden, eller rammen i fullsidevisningen. */
    const rulling = (side: Side) =>
      side.evaluate(() => {
        const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const fullside = !!r.closest('.kalender[data-fullside]')
        return { x: r.scrollLeft, y: fullside ? r.scrollTop : scrollY }
      })
    /** Holder mellomrom og drar fra midt i Almas celle med (dx, dy) i små steg; `escape` avbryter før slippet. */
    async function draMedHand(dx: number, dy: number, escape = false) {
      // Fokus i rutenettet først (det kan rulle), så cellen midt i vinduet.
      await celle(admin, JONAS, dag(5)).first().focus()
      const fra = await midten(admin, ALMA, dag(2))
      await admin.mouse.move(fra.x, fra.y)
      const r0 = await rulling(admin)
      await admin.keyboard.down(' ')
      await vent(100)
      await admin.mouse.down()
      await admin.mouse.move(fra.x + dx, fra.y + dy, { steps: 15 })
      const r1 = await rulling(admin)
      if (escape) await admin.keyboard.press('Escape')
      await admin.mouse.up()
      await admin.keyboard.up(' ')
      await vent(300)
      return { r0, r1, r2: await rulling(admin) }
    }
    const for_ = alt()

    // Vanlig visning i et lavt vindu: siden er høyere enn vinduet og ruller loddrett.
    await admin.setViewportSize({ width: 1440, height: 560 })
    await tilVisning(admin, 'l', dag(2))
    await admin.evaluate(() => window.scrollTo(0, 0))
    const plass = await admin.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    krev(plass > 120, `siden ruller ikke loddrett nok til prøven (${plass} px)`)
    // midten() ruller cellen til midt i vinduet; et drag opp og til venstre flytter innholdet med pekeren.
    const vanlig = await draMedHand(-160, -90)
    krev(Math.abs(vanlig.r1.x - vanlig.r0.x - 160) <= 2, `vannrett ${vanlig.r0.x} → ${vanlig.r1.x}, ikke +160`)
    krev(Math.abs(vanlig.r1.y - vanlig.r0.y - 90) <= 2, `loddrett (siden) ${vanlig.r0.y} → ${vanlig.r1.y}, ikke +90`)
    ut.push(`vanlig: +${vanlig.r1.x - vanlig.r0.x}/+${vanlig.r1.y - vanlig.r0.y} px`)
    await bilde(admin, 'ta9-skraa-vanlig')
    // Escape midt i draget: begge tilbake.
    const avbrutt = await draMedHand(-120, 60, true)
    krev(Math.abs(avbrutt.r2.x - avbrutt.r0.x) <= 1 && Math.abs(avbrutt.r2.y - avbrutt.r0.y) <= 1, `Escape: ${JSON.stringify(avbrutt)}`)

    // Fullsidevisningen med høye rader: rutenettet ruller loddrett.
    await admin.evaluate(() => {
      localStorage.setItem('personal.kalender.fullside.tilpass.tidslinje', 'nei')
      localStorage.setItem('personal.kalender.fullside.radhoyde', '6')
    })
    await tilVisning(admin, 'l', dag(2))
    await admin.getByRole('button', { name: 'Fullsidevisning (F)' }).click()
    await innen(5_000, 'fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) > 0)
    await vent(400)
    const ruller = await admin.evaluate(() => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      return r.scrollHeight - r.clientHeight
    })
    krev(ruller > 120, `rutenettet ruller ikke loddrett i fullsidevisningen (${ruller} px)`)
    const full = await draMedHand(-140, -100)
    krev(Math.abs(full.r1.x - full.r0.x - 140) <= 2 && Math.abs(full.r1.y - full.r0.y - 100) <= 2, `fullside: ${JSON.stringify(full)}`)
    ut.push(`fullside: +${full.r1.x - full.r0.x}/+${full.r1.y - full.r0.y} px`)
    await bilde(admin, 'ta9-skraa-fullside')
    await admin.keyboard.press('Escape')
    await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    await admin.evaluate(() => {
      localStorage.removeItem('personal.kalender.fullside.tilpass.tidslinje')
      localStorage.removeItem('personal.kalender.fullside.radhoyde')
    })
    await admin.setViewportSize({ width: 1440, height: 900 })
    krev(alt() === for_, `håndverktøyet endret noe: ${alt()}`)
    return ut.join('; ')
  })

  await punkt('TA6 ingen feil i konsollen', async () => {
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
