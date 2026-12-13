/**
 * Nettleserkontrollen av aktivitetseditoren og den felles
 * gjentakelsesdialogen (#701, løp B, §10.3 i docs/personal-aktiviteter.md;
 * A-AKT-UX-03, A-AKT-UX-04, A-GJT-UX-01 og del av A-AKT-UX-08) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse. Systemarkitekten `qa-admin` ser som
 * Alma («Vis som»), som i personalaktivitetnettleser.ts:
 *
 * - E1 ny aktivitet: fire bolker, kategorien på trinnbryteren med ikon, «Hele dagen»
 *   valgt og ingen klokkeslett, datofeltene viser hele datoen;
 * - E2 «Utvalgte personer»: gruppert etter stilling, pillene med bilde eller
 *   initialer og avmerking, valgt med pekeren og tastaturet, og lagret
 *   heldag med personene i databasen;
 * - E3 redigering: den lagrede aktiviteten åpnes med heldag og personene,
 *   «Tilpasset …» med to sifre i intervallet og tre i antallet, og fokuset
 *   tilbake på «Gjenta» etter dialogen;
 * - E4 underdialogen lukkes for seg (Escape, Avbryt), fokuset kommer
 *   tilbake, og det ulagrede i editoren står (bevaringen over en
 *   oppdatering av appen prøves i aktivitetsredigering.test.tsx);
 * - E5 statusenes «Gjenta …»: den samme dialogen, med de samme kontrollene;
 * - E6 større skrift: datoene og klokkeslettene vises hele;
 * - E7 smal skjerm med berøring og mørkt tema: ingen sidelengs rulling,
 *   pillene minst 44 px, navnene på valgene for kategori og målgruppe står
 *   synlige innenfor valget (ikonene viker først, #793), og dialogen;
 * - E8 en passert aktivitet med lang beskrivelse, for Jonas alene (§13):
 *   eieren («som» Alma, utenfor målgruppen) legger den inn på en dato som
 *   har passert, åpner den fra «Administrer» i redigeringen og endrer den;
 *   Jonas åpner den fra kalenderen og får den rene lesevisningen med hele
 *   teksten, uten felt, Lagre, Slett eller overføring.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), og loggen
 * for dem, fjernes før og etter. Statusen i E5 lagres ikke.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalaktivitetseditornettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, punkt, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, id, statusI, tilKalenderen, visSomKollega, celle, boble, settStatus, lukkBoble } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const ONS = addDays(MAN, 2)
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'
const QA = 'QA Editor'

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`,
  )
  glemVisSom(s, adminId)
}
rydd()

const dialog = (side: Side, navn: RegExp | string) => side.getByRole('dialog', { name: navn })
/** Trinnbryteren med skalaen `navn` i dialogen. */
const bryterI = (d: Side, navn: string) => d.locator('.trinnbryter', { has: d.page().getByRole('slider', { name: navn, exact: true }) })
/** «Utvalgte personer» («Personer») på trinnbryteren for målgruppen. */
const velgPersoner = (d: Side) => bryterI(d, 'Hvem gjelder den?').locator('.trinnbryter__valg', { hasText: 'Personer' }).click()
const radenFor = (tittel: string) =>
  lokalSql(s, `select coalesce((select coalesce(fra_min::text, '') || '|' || coalesce(til_min::text, '') || '|' || (malgruppe ->> 'type') || '|' || coalesce(jsonb_array_length(malgruppe -> 'personer'), 0) from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${tittel}' limit 1), '')`)

/** Får datofeltene plass til hele verdien? Teksten måles med feltets egen skrift mot plassen innenfor polstringen. */
const datofeltene = (side: Side) =>
  side.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>('dialog[open] .datofelt__inndata')].map((f) => {
      const st = getComputedStyle(f)
      const c = document.createElement('canvas').getContext('2d')!
      c.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`
      // Den lengste verdien feltet kan vise: også AM/PM når nettleseren er på engelsk.
      const vist = f.type === 'date' ? '30.12.2026' : '12:59 PM'
      const plass = f.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight)
      return { felt: f.getAttribute('aria-label') ?? f.id, plass: Math.round(plass), trenger: Math.round(c.measureText(vist).width), bredde: Math.round(f.getBoundingClientRect().width) }
    }),
  )

let gjeldende: Side = null
const gpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
  punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })

/** Til fanen «Aktiviteter» og «Ny aktivitet». */
async function nyEditor(side: Side) {
  await side.goto(`${miljo.url}/#/personal/aktiviteter`)
  await innen(15_000, 'fanen', () => side.getByRole('tab', { name: 'Mine' }).isVisible())
  await side.getByRole('button', { name: 'Ny aktivitet' }).first().click()
  const d = dialog(side, 'Ny aktivitet')
  await innen(5_000, 'redigeringen', () => d.isVisible())
  return d
}

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)
  await tilKalenderen(admin)
  await visSomKollega(admin, ALMA)

  await gpunkt('E1 ny aktivitet: fire bolker, kategorien med ikon, «Hele dagen» valgt, hele datoen synlig', async () => {
    const d = await nyEditor(admin)
    krev(await d.getByRole('checkbox', { name: 'Hele dagen' }).isChecked(), '«Hele dagen» er ikke valgt')
    krev((await d.getByLabel('Fra', { exact: true }).count()) === 0, 'klokkeslettet vises ved heldag')
    const kategorier = await bryterI(d, 'Kategori').locator('.trinnbryter__valg').count()
    krev(kategorier >= 4, `${kategorier} kategorier`)
    krev((await d.locator('.aktred__bolk').count()) === 4, 'ikke fire bolker')
    const felt = await datofeltene(admin)
    krev(felt.every((f: { plass: number; trenger: number }) => f.plass >= f.trenger), `datoen får ikke plass: ${JSON.stringify(felt)}`)
    await bilde(admin, 'e1-ny-pc-lyst')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await bilde(admin, 'e1-ny-pc-morkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    return `${kategorier} kategorier, datofeltene ${felt.map((f: { bredde: number }) => f.bredde).join('/')} px`
  })

  await gpunkt('E2 «Utvalgte personer»: grupper, piller med avmerking, peker og tastatur, lagret heldag', async () => {
    const d = dialog(admin, 'Ny aktivitet')
    await d.getByLabel('Tittel').fill(QA)
    await d.getByLabel(/Beskrivelse/).fill('Kort syntetisk beskrivelse.\nAndre linje.')
    await d.getByLabel('Dato', { exact: true }).fill(ONS)
    await velgPersoner(d)
    const grupper = await d.locator('.malgruppe__gruppenavn').allInnerTexts()
    krev(grupper.length >= 1, 'ingen grupper')
    await d.getByRole('checkbox', { name: ALMA }).click({ position: { x: 12, y: 12 } })
    krev(await d.getByRole('checkbox', { name: ALMA }).isChecked(), 'Alma er ikke valgt')
    krev((await d.locator('.malgruppe__pille[data-valgt] .malgruppe__hake').count()) === 1, 'avmerkingsikonet mangler')
    // Tastaturet: Tab til neste pille og mellomrom.
    await d.getByRole('checkbox', { name: ALMA }).focus()
    await admin.keyboard.press('Tab')
    await admin.keyboard.press('Space')
    krev((await d.locator('.malgruppe').getByRole('checkbox', { checked: true }).count()) === 2, 'tastaturet valgte ingen')
    const teller = await d.locator('.malgruppe__teller').innerText()
    await bilde(admin, 'e2-personer-pc-lyst')
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => (await d.count()) === 0)
    const rad = radenFor(QA)
    krev(/^\|\|personer\|2$/.test(rad), `raden: ${rad}`)
    return `grupper ${grupper.join(', ')}; «${teller}»`
  })

  await gpunkt('E3 redigering: heldag og personene står, «Tilpasset …» med 2 og 3 sifre, fokus tilbake', async () => {
    // Mine viser denne uka først (#793); aktiviteten står neste uke.
    await admin.getByRole('button', { name: 'Neste' }).click()
    await admin.locator('.aktivitetsrad', { hasText: QA }).first().click()
    const d = dialog(admin, 'Endre aktivitet')
    await innen(10_000, 'redigeringen', () => d.isVisible())
    krev(await d.getByRole('checkbox', { name: 'Hele dagen' }).isChecked(), 'heldag er borte')
    krev((await d.getByRole('slider', { name: 'Hvem gjelder den?' }).getAttribute('aria-valuetext')) === 'Utvalgte personer', 'målgruppen er byttet')
    krev((await d.locator('.malgruppe').getByRole('checkbox', { checked: true }).count()) === 2, 'personene er borte')
    await d.getByLabel('Gjenta', { exact: true }).focus()
    await d.getByLabel('Gjenta', { exact: true }).selectOption({ label: 'Tilpasset …' })
    const g = dialog(admin, /Tilpasset gjentakelse/)
    await innen(5_000, 'dialogen', () => g.isVisible())
    await g.getByLabel('Intervall').fill('12')
    await g.getByRole('radio', { name: 'Etter et antall ganger' }).check()
    await g.getByLabel('Antall ganger', { exact: true }).fill('365')
    const tall = await g.locator('.gjenta__tall').evaluateAll((l: HTMLInputElement[]) => l.map((f) => f.scrollWidth <= f.clientWidth))
    krev(tall.every(Boolean), 'tallene får ikke plass')
    const skrift = await admin.evaluate(() => {
      const f = (sel: string) => getComputedStyle(document.querySelector(sel)!).fontFamily
      return [f('dialog[open] .gjenta__merke'), f('dialog[open] .felt__merkelapp')]
    })
    krev(skrift[0] === skrift[1], `skriften i dialogen: ${skrift.join(' / ')}`)
    const oppsummering = await g.locator('.gjenta__oppsummering').innerText()
    await bilde(admin, 'e3-tilpasset-pc-lyst')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await bilde(admin, 'e3-tilpasset-pc-morkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    await g.getByRole('button', { name: 'Ferdig' }).click()
    await innen(3_000, 'fokus tilbake på «Gjenta»', async () => (await admin.evaluate(() => document.activeElement?.closest('.gjenta__velger') !== null)) === true)
    await d.getByRole('button', { name: 'Avbryt' }).click()
    return oppsummering
  })

  await gpunkt('E4 underdialogen lukkes for seg: Escape og Avbryt beholder det ulagrede i editoren', async () => {
    await admin.keyboard.press('Escape')
    await admin.keyboard.press('Escape')
    const d = await nyEditor(admin)
    await d.getByLabel('Tittel').fill('QA Ulagret')
    await d.getByRole('checkbox', { name: 'Hele dagen' }).uncheck()
    await d.getByLabel('Gjenta', { exact: true }).focus()
    await d.getByLabel('Gjenta', { exact: true }).selectOption({ label: 'Tilpasset …' })
    const g = dialog(admin, /Tilpasset gjentakelse/)
    await innen(5_000, 'dialogen', () => g.isVisible())
    await admin.keyboard.press('Escape')
    await innen(3_000, 'dialogen lukket', async () => (await g.count()) === 0)
    krev(await d.isVisible(), 'editoren lukket seg med underdialogen')
    await innen(3_000, 'fokus tilbake på «Gjenta»', async () => (await admin.evaluate(() => document.activeElement?.closest('.gjenta__velger') !== null)) === true)
    await d.getByLabel('Gjenta', { exact: true }).focus()
    await d.getByLabel('Gjenta', { exact: true }).selectOption({ label: 'Tilpasset …' })
    await g.getByRole('button', { name: 'Avbryt' }).click()
    krev((await d.getByLabel('Tittel').inputValue()) === 'QA Ulagret', 'tittelen er borte')
    krev((await d.getByLabel('Fra', { exact: true }).inputValue()) === '09:00', 'klokkeslettet er borte')
    await d.getByRole('button', { name: 'Avbryt' }).click()
  })

  await gpunkt('E5 statusenes «Gjenta …»: den samme dialogen med de samme kontrollene', async () => {
    // En tom celle tre uker frem får Hjemmekontor for prøven, og blir tom igjen etterpå; regelen lagres ikke.
    const dag = addDays(ONS, 14)
    krev(statusI(ALMA, dag) === '', `${ALMA} har alt en status ${dag}`)
    try {
      await tilKalenderen(admin)
      await admin.keyboard.press('u')
      await admin.getByRole('button', { name: 'I dag' }).first().click()
      for (let m = startOfWeek(I_DAG); m < startOfWeek(dag); m = addDays(m, 7)) await admin.getByRole('button', { name: 'Neste' }).click()
      await innen(10_000, 'uka', () => celle(admin, ALMA, dag).isVisible())
      await settStatus(admin, ALMA, dag, 'Hjemmekontor')
      await innen(10_000, 'Hjemmekontor lagret', async () => statusI(ALMA, dag) === 'hjemmekontor')
      await lukkBoble(admin)
      await celle(admin, ALMA, dag).click()
      await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
      const knapp = boble(admin).getByRole('button', { name: 'Gjenta …' })
      await knapp.focus()
      await knapp.click()
      const g = dialog(admin, /Tilpasset gjentakelse/)
      await innen(5_000, 'dialogen', () => g.isVisible())
      krev((await g.getByRole('slider', { name: 'Enhet' }).count()) === 1, 'enheten står ikke på trinnbryteren')
      krev((await g.locator('.gjenta__tall').count()) === 2 && (await g.locator('.datofelt').count()) === 1, 'ikke de samme kontrollene')
      await bilde(admin, 'e5-status-tilpasset-pc-lyst')
      await g.getByRole('button', { name: 'Avbryt' }).click()
      await innen(3_000, 'fokus tilbake på «Gjenta …»', async () => (await admin.evaluate(() => document.activeElement?.textContent?.includes('Gjenta …') === true)) === true)
      await lukkBoble(admin)
    } finally {
      sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and medarbeider_id = '${id(ALMA)}' and dato = '${dag}' and serie is null`)
    }
  })

  await gpunkt('E6 større skrift: datoene og klokkeslettene vises hele', async () => {
    const d = await nyEditor(admin)
    await admin.evaluate(() => (document.documentElement.style.fontSize = '125%'))
    await d.getByRole('checkbox', { name: 'Hele dagen' }).uncheck()
    const felt = await datofeltene(admin)
    krev(felt.length === 4 && felt.every((f: { plass: number; trenger: number }) => f.plass >= f.trenger), `får ikke plass: ${JSON.stringify(felt)}`)
    await bilde(admin, 'e6-stor-skrift')
    await admin.evaluate(() => (document.documentElement.style.fontSize = ''))
    await d.getByRole('button', { name: 'Avbryt' }).click()
    return felt.map((f: { felt: string; bredde: number }) => `${f.felt} ${f.bredde}`).join(', ')
  })

  await gpunkt('E7 smal skjerm med berøring og mørkt tema: ingen sidelengs rulling, piller på 44 px, navnene på valgene synlige', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      const d = await nyEditor(mobil)
      // Navnene står synlige og innenfor sitt valg, også på 390 px; et skjema viser aldri bare ikoner.
      for (const navn of ['Kategori', 'Hvem gjelder den?']) {
        const merker: { tekst: string; synlig: boolean }[] = await bryterI(d, navn).evaluate((b: Element) =>
          [...b.querySelectorAll('.trinnbryter__valg')].map((v) => {
            const m = v.querySelector('.trinnbryter__merke')
            const r = m?.getBoundingClientRect()
            const rv = v.getBoundingClientRect()
            const synlig = !!m && !!r && getComputedStyle(m).visibility !== 'hidden' && r.width > 0 && r.left >= rv.left - 0.5 && r.right <= rv.right + 0.5
            return { tekst: m?.textContent ?? '', synlig }
          }),
        )
        krev(merker.length > 0 && merker.every((m) => m.synlig), `${navn}: navnene står ikke synlige: ${JSON.stringify(merker)}`)
      }
      await velgPersoner(d)
      await d.getByRole('checkbox', { name: ALMA }).tap()
      const m = await mobil.evaluate(() => {
        const d = document.querySelector('dialog[open]')!
        const kropp = d.querySelector('.modallag__kropp') ?? d
        const piller = [...d.querySelectorAll('.malgruppe__pille')].map((p) => p.getBoundingClientRect().height)
        return { side: document.documentElement.scrollWidth, bredde: window.innerWidth, kropp: kropp.scrollWidth - kropp.clientWidth, lavest: Math.min(...piller) }
      })
      await bilde(mobil, 'e7-mobil-morkt-editor')
      await d.locator('.malgruppe').scrollIntoViewIfNeeded()
      await bilde(mobil, 'e7-mobil-morkt-personer')
      krev(m.side <= m.bredde && m.kropp <= 0, `ruller sidelengs: ${JSON.stringify(m)}`)
      krev(m.lavest >= 44, `pillene er ${m.lavest} px`)
      await d.getByLabel('Gjenta', { exact: true }).focus()
      await d.getByLabel('Gjenta', { exact: true }).selectOption({ label: 'Tilpasset …' })
      await innen(5_000, 'dialogen', () => dialog(mobil, /Tilpasset gjentakelse/).isVisible())
      await bilde(mobil, 'e7-mobil-morkt-tilpasset')
      await mobil.emulateMedia({ colorScheme: 'light' })
      await bilde(mobil, 'e7-mobil-lyst-tilpasset')
      return `pillene ${m.lavest} px`
    } finally {
      await mobil.context().close()
    }
  })

  await gpunkt('E8 passert aktivitet med lang beskrivelse: eieren legger inn og endrer den bakover i tid, leseren i kalenderen får lesevisningen', async () => {
    const TITTEL = 'QA Historisk'
    const FOR = addDays(I_DAG, -3)
    const tekst = Array.from({ length: 14 }, (_, i) => `Linje ${i + 1}: syntetisk tekst for en passert aktivitet som skal stå i sin helhet i lesevisningen.`).join('\n')
    await visSomKollega(admin, ALMA)
    const d = await nyEditor(admin)
    await d.getByLabel('Tittel').fill(TITTEL)
    await d.getByLabel(/Beskrivelse/).fill(tekst)
    // En dato som har passert (§13).
    await d.getByLabel('Dato', { exact: true }).fill(FOR)
    await velgPersoner(d)
    await d.getByRole('checkbox', { name: JONAS }).click({ position: { x: 12, y: 12 } })
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => (await d.count()) === 0)
    krev(lokalSql(s, `select start from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${TITTEL}'`).trim() === FOR, 'aktiviteten er ikke lagret på datoen som har passert')

    /** Krever den rene lesevisningen med hele teksten. */
    const krevLesevisning = async (side: Side, hvem: string) => {
      const v = dialog(side, TITTEL)
      await innen(10_000, `vinduet for ${hvem}`, () => v.isVisible())
      krev((await v.getByRole('textbox').count()) === 0, `${hvem}: vinduet har tekstfelt`)
      krev((await v.getByRole('checkbox').count()) + (await v.getByRole('radio').count()) + (await v.getByRole('slider').count()) === 0, `${hvem}: vinduet har valg`)
      for (const knapp of [/Lagre/, /Slett/, /Overfør/, /Avbryt/]) krev((await v.getByRole('button', { name: knapp }).count()) === 0, `${hvem}: vinduet har ${knapp}`)
      const vist = await v.locator('.aktred__tekst').innerText()
      krev(vist.trim() === tekst, `${hvem}: teksten er ikke hel (${vist.length} av ${tekst.length} tegn)`)
      const klippet = await v.locator('.aktred__tekst').evaluate((e: HTMLElement) => e.scrollHeight > e.clientHeight + 1)
      krev(!klippet, `${hvem}: teksten er klippet`)
      return v
    }

    // Eieren, utenfor målgruppen: fra «Administrer», med tidsrommet bakover.
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    const fane = admin.getByRole('tab', { name: 'Administrer' })
    await innen(15_000, 'fanen Administrer', () => fane.isVisible())
    await fane.click()
    await innen(10_000, 'tidsrommet', () => admin.getByLabel('Fra', { exact: true }).isVisible())
    await admin.getByLabel('Fra', { exact: true }).fill(FOR)
    const rad = admin.locator('.aktivitetsserie', { hasText: TITTEL })
    await innen(10_000, 'raden', () => rad.isVisible())
    await rad.getByRole('button', { name: 'Endre', exact: true }).click()
    const eier = dialog(admin, 'Endre aktivitet')
    await innen(10_000, 'redigeringen for eieren', () => eier.isVisible())
    krev((await eier.getByLabel('Tittel').inputValue()) === TITTEL, 'eieren: tittelen står ikke i redigeringen')
    krev(await eier.getByRole('button', { name: 'Slett' }).isVisible(), 'eieren: Slett mangler')
    await eier.getByLabel('Tittel').fill(`${TITTEL} rettet`)
    await bilde(admin, 'e8-eier-historikk-pc')
    await eier.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'endringen lagret', async () => (await eier.count()) === 0)
    krev(lokalSql(s, `select count(*) from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${TITTEL} rettet' and start = '${FOR}'`).trim() === '1', 'endringen er ikke lagret')

    // Leseren i målgruppen: fra dagen i kalenderen.
    await visSomKollega(admin, JONAS)
    await tilKalenderen(admin, `#/personal/kalender/dag/${FOR}`)
    const brikke = admin.locator('.kalakt--dag .aktivitetsrad', { hasText: TITTEL })
    await innen(15_000, 'aktiviteten i dagen', () => brikke.isVisible())
    await brikke.click()
    await krevLesevisning(admin, 'leseren')
    await bilde(admin, 'e8-leser-historikk-pc')
    await admin.keyboard.press('Escape')
    await visSomKollega(admin, ALMA)
    return `lagt inn og endret ${FOR}; ${tekst.length} tegn hele for leseren`
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
