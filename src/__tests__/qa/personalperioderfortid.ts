/**
 * Nettleserkontrollen av #945 (docs/personal-aktiviteter.md §14.7, A-PER-14–16)
 * i det lokale testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer
 * og de syntetiske medarbeiderne i Sandkasse (`qa-admin` er vaktplanansvarlig
 * der).
 *
 * - PF1 PC, uka: en dag i en periode spør først «Hva vil du redigere?»;
 *   «Bare denne dagen» åpner «Denne dagen», «Hele perioden» perioden, og
 *   bryteren kan endre valget.
 * - PF2 PC: vaktplanansvarlige lager en periode som har vært, og flytter den en
 *   uke tidligere med «Flytt» i tidslinjen; Angre gir den tilbake.
 * - PF3 PC, tidslinjen: en forekomst i en vanlig gjentakelse dras til dagen
 *   etter; valget av omfang kommer, og «Denne og alle fremtidige» flytter alle
 *   de senere forekomstene like mye. Angre gir serien tilbake.
 * - PF4 PC, tidslinjen: en forekomst dras til før i dag; den flyttes alene som
 *   én dag (ingen periode på 0 dager), og resten av serien står.
 * - PF5 mobil: spørsmålet i arket nedenfra.
 * - PF6 PC: «Bare denne dagen» og «Flytt» i en periode flytter bare dagen, uten
 *   valget av omfang (kontrollen av #946).
 * - PF7 PC: spørsmålet får plass under dagen, hele menyen ikke; etter svaret
 *   får hele menyen plass uten å dekke dagen og uten rulling inni menyen: over
 *   dagen når det er plass der, ellers rulles dagen opp (#1039, #1111).
 *
 * Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag
 * fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalperioderfortid.ts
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
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { celle, boble, angreNavn, angreEtter, lukkBoble, settStatus } = k
const { I_DAG, MAN, NAVN, rydd, perioder, dagene, tilVisning, apneBoble, nyPeriode, tilPeriode, periodegruppe } = periodehjelp(s, sandkasse, k, adminId)
/** Fire uker etter `MAN` (som i PV), så ingen av dagene er en helligdag rundt jul. */
const dag = (n: number) => addDays(MAN, n + 28)
/** Mandagen tre uker før denne uka: dager som har vært. */
const FORBI = startOfWeek(addDays(I_DAG, -21))
const forbi = (n: number) => addDays(FORBI, n)
/** Gjentakelsen: hver uke fra tirsdagen etter `TIR0`, så forekomstene ligger fra i dag. */
const TIR0 = addDays(startOfWeek(I_DAG), 1 + (addDays(startOfWeek(I_DAG), 1) <= I_DAG ? 7 : 0))
const tir = (uke: number) => addDays(TIR0, 7 * uke)

rydd()
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, perioden fra ${dag(0)}, forbi ${FORBI}, gjentakelsen fra ${TIR0}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
/** Forekomstene i seriene til medarbeideren fra `fra`, som datoer med komma. */
const forekomster = (navn: string, fra: string, til: string) =>
  lokalSql(s, `select coalesce(string_agg(dato::text, ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${k.id(navn)}' and serie is not null and dato between '${fra}' and '${til}'`)
const sporsmal = (side: Side) => boble(side).getByRole('group', { name: 'Hva vil du redigere?' })
const varighet = (side: Side) => boble(side).getByRole('slider', { name: 'Varighet', exact: true }).getAttribute('aria-valuetext')
const iPerioden = (side: Side) => boble(side).locator('[data-periodesammendrag]').isVisible()
const verktoy = (side: Side) => boble(side).getByRole('toolbar', { name: 'Verktøy' })

/** Midten av cellen for medarbeideren og dagen, slik den står nå (uten å rulle). */
async function midten(side: Side, navn: string, dato: string) {
  const b = await celle(side, navn, dato).first().boundingBox()
  const vindu = side.viewportSize()
  if (!b || b.x < 0 || b.x + b.width > vindu.width) throw new Error(`cellen ${navn} ${dato} synes ikke`)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** Et drag med musen fra den ene cellen til den andre, sluppet; begge rulles inn først. */
async function dra(side: Side, navn: string, fra: string, til: string) {
  await celle(side, navn, fra).first().scrollIntoViewIfNeeded()
  await celle(side, navn, til).first().scrollIntoViewIfNeeded()
  await vent(200)
  const a = await midten(side, navn, fra)
  const b = await midten(side, navn, til)
  await side.mouse.move(a.x, a.y)
  await side.mouse.down()
  await side.mouse.move(a.x + 3, a.y, { steps: 2 })
  await side.mouse.move(b.x, b.y, { steps: 12 })
  await vent(150)
  await side.mouse.up()
}

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('PF1 PC: «Hva vil du redigere?» først, så boblen med valget i bryteren', async () => {
    await tilVisning(admin, 'u', dag(0))
    await nyPeriode(admin, NAVN.ida, dag(0), dag(2), 'Ferie')
    await innen(10_000, 'Ferie for Ida', async () => perioder(NAVN.ida) === `${dag(0)}..${dag(2)}|ferie`)
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1), false)
    await innen(10_000, 'spørsmålet', () => sporsmal(admin).isVisible())
    const knapper = await sporsmal(admin).getByRole('button').allInnerTexts()
    krev(knapper.join('|') === 'Hele perioden|Bare denne dagen', `knappene: ${knapper.join('|')}`)
    krev((await admin.evaluate(() => document.activeElement?.textContent)) === 'Hele perioden', '«Hele perioden» har ikke fokus')
    krev(/Ferie/.test(await sporsmal(admin).innerText()), 'perioden står ikke i spørsmålet')
    await bilde(admin, 'pf1-hva-vil-du-redigere-pc')
    await sporsmal(admin).getByRole('button', { name: 'Bare denne dagen' }).click()
    await innen(5_000, '«Denne dagen»', async () => (await varighet(admin)) === 'Denne dagen')
    krev(!(await iPerioden(admin)), 'perioden står i «Denne dagen»')
    await bilde(admin, 'pf1-bare-denne-dagen')
    // Valget kan endres i bryteren.
    await tilPeriode(admin)
    await innen(5_000, 'perioden', () => iPerioden(admin))
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, dag(1), 'Hele perioden')
    await innen(5_000, 'perioden', () => iPerioden(admin))
    krev((await varighet(admin)) === 'Periode', `bryteren: ${await varighet(admin)}`)
    await lukkBoble(admin)
  })

  await qa.punkt('PF2 PC: en periode som har vært, lages og flyttes en uke tidligere; Angre gir den tilbake', async () => {
    await tilVisning(admin, 'l', forbi(0))
    await apneBoble(admin, NAVN.noor, forbi(0))
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(forbi(2))
    await bilde(admin, 'pf2-ny-periode-forbi')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'Ferie forbi', async () => dagene(NAVN.noor, forbi(0), forbi(2)) === 'ferie,ferie,ferie')
    await lukkBoble(admin).catch(() => undefined)
    await apneBoble(admin, NAVN.noor, forbi(1), 'Hele perioden')
    await innen(10_000, 'perioden', () => iPerioden(admin))
    krev(!(await periodegruppe(admin).getByLabel('Fra', { exact: true }).isDisabled()), 'Fra står fast')
    await verktoy(admin).getByRole('button', { name: 'Flytt', exact: true }).click()
    await celle(admin, NAVN.noor, forbi(-7)).first().hover()
    await bilde(admin, 'pf2-flytt-forbi')
    const forrige = await angreNavn(admin)
    await celle(admin, NAVN.noor, forbi(-7)).first().click()
    // Ti dager fra en uke før: de tre første (flyttet) eller de tre siste (tilbake) har Ferie.
    const ferie = (forst: boolean) => Array.from({ length: 10 }, (_, i) => ((forst ? i < 3 : i >= 7) ? 'ferie' : '')).join()
    await innen(10_000, 'perioden flyttet en uke tidligere', async () => dagene(NAVN.noor, forbi(-7), forbi(2)) === ferie(true))
    await angreEtter(admin, forrige)
    await innen(10_000, 'perioden tilbake', async () => dagene(NAVN.noor, forbi(-7), forbi(2)) === ferie(false))
  })

  await qa.punkt('PF3 PC: en forekomst dratt i tidslinjen spør om omfanget; «Denne og alle fremtidige» flytter alle like mye', async () => {
    await tilVisning(admin, 'u', TIR0)
    await settStatus(admin, NAVN.alma, TIR0, 'Hjemmekontor')
    await innen(10_000, 'Hjemmekontor', async () => k.statusI(NAVN.alma, TIR0) === 'hjemmekontor')
    await boble(admin).getByRole('combobox', { name: 'Gjenta' }).selectOption({ label: /^Hver uke på tirsdag/ } as never).catch(async () => {
      const valg = await boble(admin).getByRole('combobox', { name: 'Gjenta' }).locator('option').allInnerTexts()
      await boble(admin).getByRole('combobox', { name: 'Gjenta' }).selectOption(valg.find((v: string) => /^Hver uke på tirsdag/.test(v))!)
    })
    await innen(10_000, 'gjentakelsen', async () => forekomster(NAVN.alma, TIR0, tir(2)) === [tir(0), tir(1), tir(2)].join())
    await lukkBoble(admin).catch(() => undefined)
    await tilVisning(admin, 'l', tir(1))
    const forrige = await angreNavn(admin)
    await dra(admin, NAVN.alma, tir(1), addDays(tir(1), 1))
    const d = admin.getByRole('dialog', { name: /Flytte gjentakelse/ })
    await innen(5_000, 'valget av omfang', () => d.isVisible())
    await d.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'pf3-omfang-flytting')
    await d.getByRole('button', { name: 'Flytt', exact: true }).click()
    const etter = [tir(0), addDays(tir(1), 1), addDays(tir(2), 1)].join()
    await innen(10_000, 'forekomstene flyttet én dag', async () => forekomster(NAVN.alma, TIR0, addDays(tir(2), 1)) === etter)
    await angreEtter(admin, forrige)
    await innen(10_000, 'serien tilbake', async () => forekomster(NAVN.alma, TIR0, addDays(tir(2), 1)) === [tir(0), tir(1), tir(2)].join())
  })

  await qa.punkt('PF4 PC: en forekomst dratt til før i dag er én dag, og resten av serien står', async () => {
    const mal = addDays(I_DAG, -5)
    await tilVisning(admin, 'l', I_DAG)
    await dra(admin, NAVN.alma, tir(1), mal)
    await innen(10_000, 'forekomsten flyttet alene', async () => k.statusI(NAVN.alma, mal) === 'hjemmekontor' && k.statusI(NAVN.alma, tir(1)) === '')
    krev((await admin.getByRole('dialog', { name: /Flytte gjentakelse/ }).count()) === 0, 'valget av omfang kom til en dato før i dag')
    krev(forekomster(NAVN.alma, TIR0, tir(2)) === [tir(0), tir(2)].join(), `serien: ${forekomster(NAVN.alma, TIR0, tir(2))}`)
    await bilde(admin, 'pf4-forekomst-forbi')
  })

  await qa.punkt('PF6 PC: «Bare denne dagen» og «Flytt» i en periode flytter bare dagen, uten valget av omfang', async () => {
    await tilVisning(admin, 'u', dag(7))
    await nyPeriode(admin, NAVN.henrik, dag(7), dag(9), 'Ferie')
    await innen(10_000, 'Ferie for Henrik', async () => dagene(NAVN.henrik, dag(7), dag(11)) === 'ferie,ferie,ferie,,')
    await lukkBoble(admin).catch(() => undefined)
    await apneBoble(admin, NAVN.henrik, dag(8), 'Bare denne dagen')
    await verktoy(admin).getByRole('button', { name: 'Flytt', exact: true }).click()
    await celle(admin, NAVN.henrik, dag(11)).first().click()
    await innen(10_000, 'bare dagen flyttet', async () => dagene(NAVN.henrik, dag(7), dag(11)) === 'ferie,,ferie,,ferie')
    krev((await admin.getByRole('dialog', { name: /Flytte gjentakelse/ }).count()) === 0, 'valget av omfang kom for en dag i en periode')
    await bilde(admin, 'pf6-dag-i-periode-flyttet')
  })

  await qa.punkt('PF7 PC: hele menyen får plassen den selv trenger, ikke bare plassen til spørsmålet', async () => {
    await tilVisning(admin, 'u', dag(0))
    if (!perioder(NAVN.ida).includes(`${dag(0)}..${dag(2)}|ferie`)) {
      await nyPeriode(admin, NAVN.ida, dag(0), dag(2), 'Ferie')
      await innen(10_000, 'Ferie for Ida', async () => perioder(NAVN.ida).includes(`${dag(0)}..${dag(2)}|ferie`))
      await lukkBoble(admin)
    }
    const apneSporsmalet = async () => {
      await apneBoble(admin, NAVN.ida, dag(1), false)
      await innen(10_000, 'spørsmålet', () => sporsmal(admin).isVisible())
    }
    await apneSporsmalet()
    const rute = celle(admin, NAVN.ida, dag(1)).first()
    const forSporsmal = (await boble(admin).boundingBox())!
    const anker = (await rute.boundingBox())!
    // Vinduet akkurat høyt nok til spørsmålet under dagen (10 px avstand, 12 px marg og litt til), ikke til hele menyen.
    // Siden velges når boblen åpnes, så den åpnes på nytt i det nye vinduet (uavhengig av hvor høyt dagen står fra før).
    const vindu = admin.viewportSize()!
    await lukkBoble(admin)
    await admin.setViewportSize({ width: vindu.width, height: Math.ceil(anker.y + anker.height + forSporsmal.height + 40) })
    await vent(300)
    await apneSporsmalet()
    krev((await boble(admin).getAttribute('data-side')) === 'under', 'spørsmålet står ikke under dagen')
    const a = (await rute.boundingBox())!
    krev(a.y > 300, `dagen står for høyt til prøven (${a.y})`)
    await bilde(admin, 'pf7-sporsmal-under')
    await sporsmal(admin).getByRole('button', { name: 'Hele perioden' }).click()
    await innen(5_000, 'perioden', () => iPerioden(admin))
    await vent(200)
    const side = await boble(admin).getAttribute('data-side')
    const b = (await boble(admin).boundingBox())!
    const r = (await rute.boundingBox())!
    const ruller = await boble(admin).locator('.boble__innhold').evaluate((el: HTMLElement) => el.scrollHeight - el.clientHeight)
    const hoyde = admin.viewportSize()!.height
    await bilde(admin, 'pf7-hele-menyen')
    krev(side === 'over' ? b.y + b.height <= r.y : b.y >= r.y + r.height, `menyen dekker dagen (står ${side})`)
    krev(ruller <= 1, `${ruller} px må rulles inni menyen`)
    krev(b.y >= 0 && b.y + b.height <= hoyde, 'menyen går utenfor vinduet')
    await lukkBoble(admin)
    await admin.setViewportSize(vindu)
  })

  await qa.punkt('PF5 mobil: spørsmålet i arket', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    try {
      await mobil.goto(`${miljo.url}/#/`)
      await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
      if ((await arbeidsfagmiljoet(mobil)) !== SANDKASSE) await byttFagmiljo(mobil, SANDKASSE)
      await tilVisning(mobil, 'd', dag(1))
      await celle(mobil, NAVN.ida, dag(1)).first().tap()
      await innen(10_000, 'spørsmålet', () => sporsmal(mobil).isVisible())
      await bilde(mobil, 'pf5-hva-vil-du-redigere-mobil')
      await sporsmal(mobil).getByRole('button', { name: 'Hele perioden' }).tap()
      await innen(10_000, 'perioden', () => iPerioden(mobil))
    } finally {
      await mobil.close()
    }
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
