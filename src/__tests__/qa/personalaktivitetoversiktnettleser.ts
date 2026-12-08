/**
 * Nettleserkontrollen av Aktiviteter-fanen og forsidepanelene etter
 * forbedringsrunden (#701, docs/personal-aktiviteter.md §10.2, A-AKT-UX-02 og
 * del av A-AKT-UX-08) i det lokale testmiljøet (docs/qa-testmiljo.md), med
 * bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse, der
 * funksjonen `personal-aktiviteter` står på `utprøving`. Kontrollen ser som
 * Alma («Vis som»), siden aktivitetene i et testmiljø angår den som vises:
 *
 * - AO1 Mine på bred skjerm: kategoriene på appens trinnbryter med ikon,
 *   «Alle» først og standardkategoriene i fast rekkefølge; et trykk og et
 *   drag av knotten avgrenser lista, piltastene flytter valget, og bryteren
 *   har samme bredde uansett valg (#793);
 * - AO2 beskrivelsene: synlige som standard, «Vis mer» bare for den lange,
 *   utvidelsen åpner ikke vinduet, «Vis mindre» kortet av igjen; tittelen
 *   åpner vinduet, Escape lukker;
 * - AO3 Administrer (uten «Vis som», som ikke arver administratorens
 *   myndighet): beskrivelsen under tittelen i serien, med «Vis mer»;
 * - AO4 forsiden: «Dagens aktiviteter» med høyst tre kompakte rader,
 *   beskrivelsen i tre linjer og lenken med antallet som ikke vises;
 * - AO5 større skrift og mørkt tema på bred skjerm: bryterne står på én
 *   linje (med bare ikonene når merkene ikke får plass), ingen sidelengs
 *   rulling;
 * - AO6 smal berøringsskjerm i mørkt tema: bryterne på én linje, trykkflatene
 *   er minst 44 px, «Vis mer» med trykk, ingen sidelengs rulling i fanen
 *   eller på forsiden.
 * - AO7 gjentakende og enkeltstående (#750, #793): to knapper med øyet som
 *   slås av og på hver for seg med mus og tastatur, i Mine og Administrer,
 *   og tomlisten sier hva som er skjult.
 * - AO8 periodene (#793): uke, fire uker og resten av året, Forrige, Neste og
 *   «I dag», dagene som overskrift og tiden med klokken til venstre for
 *   kortet, på linje med kortets første linje.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), og loggen
 * for dem, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalaktivitetoversiktnettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, tilKalenderen, visSomKollega, avsluttVisSom } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
const ALMA = 'Alma Berg'
const LANG = Array.from({ length: 8 }, (_, i) => `Punkt ${i + 1} på dagsordenen for fagmøtet.`).join('\n')
const LANG_LINJE = 'Informasjon om ventilasjonsarbeidet i laboratoriet. '.repeat(10).trim()

const bryter = () => lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`,
  )
  glemVisSom(s, adminId)
}

/** En aktivitet laget av den syntetiske administratoren gjennom det samme kallet som appen bruker. */
function opprett(a: Record<string, unknown>) {
  const aktivitet = { kategori: 'mote', beskrivelse: null, start: I_DAG, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle' }, ...a }
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
     select public.personal_opprett_aktivitet('${sandkasse}', $j$${JSON.stringify(aktivitet)}$j$::jsonb); commit;`,
  )
}

rydd()
const FOR = bryter()
krev(FOR === 'utprøving' || FOR === 'på', `funksjonen står på «${FOR}» i Sandkasse`)
opprett({ tittel: 'QA Fagmøte', beskrivelse: LANG, start: TIR, fra: 9 * 60, til: 10 * 60, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall: 6 } } })
opprett({ tittel: 'QA Sommerfest', kategori: 'sosialt', beskrivelse: 'Grilling i bakgården.\nTa med drikke.' })
opprett({ tittel: 'QA Påminnelse', kategori: 'paaminnelse', fra: 14 * 60, til: 14 * 60 + 15 })
opprett({ tittel: 'QA Ventilasjon', kategori: 'informasjon', beskrivelse: LANG_LINJE, fra: 7 * 60, til: 8 * 60 })
opprett({ tittel: 'QA Seminar med en svært lang tittel som må brytes på smale skjermer', beskrivelse: 'Rom 3.', dager: 3, fra: 8 * 60, til: 15 * 60 })
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, fagmøtet fra ${TIR}`)

/** Siden ruller ikke sidelengs. */
async function utenSidelengs(side: Side, hvor: string) {
  const m: { side: number; bredde: number } = await side.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
  krev(m.side <= m.bredde, `${hvor}: siden ruller sidelengs (${m.side} > ${m.bredde})`)
}
/** Trinnbryteren med skalaen `navn`. */
const bryterFor = (side: Side, navn: string) => side.locator('.trinnbryter', { has: side.getByRole('slider', { name: navn, exact: true }) })
const kategorivalg = (side: Side) => bryterFor(side, 'Vis kategori')
/** Valget med merket på en trinnbryter. */
const valget = (bryter: Side, merke: string) => bryter.locator('.trinnbryter__valg', { hasText: merke })
const valgtPa = async (side: Side, navn: string) => side.getByRole('slider', { name: navn, exact: true }).getAttribute('aria-valuetext')
const slagvalg = (side: Side) => side.getByRole('group', { name: 'Vis gjentakende og enkeltstående' })
/** Knappen for gjentakende eller enkeltstående, og om den står på. */
const slagknapp = (side: Side, navn: string) => slagvalg(side).getByRole('button', { name: navn })
const slagPa = async (side: Side, navn: string) => (await slagknapp(side, navn).getAttribute('aria-pressed')) === 'true'
/** Hver trinnbryter i fanen står på én linje: sporet er ikke høyere enn én rad med valg. */
async function paEnLinje(side: Side, hvor: string) {
  const hoyder: { spor: number; valg: number }[] = await side
    .locator('.aktiviteter .trinnbryter__spor')
    .evaluateAll((l: HTMLElement[]) => l.map((el) => ({ spor: el.getBoundingClientRect().height, valg: el.querySelector('.trinnbryter__valg')!.getBoundingClientRect().height })))
  for (const h of hoyder) krev(h.spor < h.valg * 1.6, `${hvor}: en bryter er brutt over flere linjer (${Math.round(h.spor)} px)`)
  return hoyder.length
}
/** Raden med tittelen, i hele siden eller innenfor et panel (`i`). */
const oppforing = (side: Side, tittel: string, i: Side = side) =>
  i.locator('.aktivitetsoppforing', { has: side.locator('.aktivitetsrad__tittel', { hasText: tittel }) }).first()

/**
 * Til fanen; med `vent` til Mine viser aktivitetene (som Alma), i fire uker, så fagmøtet neste uke står der (uka er
 * standard).
 */
async function tilFanen(side: Side, vent = true) {
  await side.goto(`${miljo.url}/#/kalender/aktiviteter`)
  await innen(15_000, 'fanen', () => side.getByRole('tab', { name: 'Mine' }).isVisible())
  if (!vent) return
  await innen(15_000, 'periodevalget', () => side.getByRole('slider', { name: 'Vis', exact: true }).isVisible())
  await valget(bryterFor(side, 'Vis'), '4 uker').click()
  await innen(15_000, 'Mine', () => oppforing(side, 'QA Fagmøte').isVisible())
}

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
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

  await punkt('AO1 Mine: kategoriene på trinnbryteren med ikon, trykk og drag avgrenser, piltastene flytter valget', async () => {
    await tilFanen(admin)
    const valg = kategorivalg(admin)
    const navn = (await valg.locator('.trinnbryter__valg').allInnerTexts()).map((t: string) => t.trim())
    krev(navn.join('|') === 'Alle|Møter|Sosialt|Påminnelser|Informasjon', `valgene: ${navn.join(', ')}`)
    krev((await valg.locator('.trinnbryter__symbol svg').count()) === 4, 'ikonene foran kategoriene')
    const bredde = async () => Math.round((await valg.boundingBox())!.width)
    const forst = await bredde()
    await bilde(admin, 'ao1-mine-lyst')
    await valget(valg, 'Sosialt').click()
    await innen(5_000, 'bare sosialt', async () => (await admin.locator('.aktivitetsoppforing').count()) === 1)
    krev(await oppforing(admin, 'QA Sommerfest').isVisible(), 'sommerfesten står')
    krev((await bredde()) === forst, `bryteren endret bredde: ${forst} → ${await bredde()} px`)
    await bilde(admin, 'ao1-sosialt')
    // Knotten dras fra «Sosialt» til «Informasjon».
    const fra = (await valget(valg, 'Sosialt').boundingBox())!
    const til = (await valget(valg, 'Informasjon').boundingBox())!
    await admin.mouse.move(fra.x + fra.width / 2, fra.y + fra.height / 2)
    await admin.mouse.down()
    await admin.mouse.move(til.x + til.width / 2, til.y + til.height / 2, { steps: 8 })
    await admin.mouse.up()
    await innen(5_000, 'dratt til informasjon', async () => (await valgtPa(admin, 'Vis kategori')) === 'Informasjon')
    krev(await oppforing(admin, 'QA Ventilasjon').isVisible(), 'informasjonen står')
    // Fra «Informasjon» flytter pil til venstre til «Påminnelser».
    await admin.keyboard.press('ArrowLeft')
    await innen(5_000, 'påminnelsene', async () => (await valgtPa(admin, 'Vis kategori')) === 'Påminnelser')
    krev(await oppforing(admin, 'QA Påminnelse').isVisible(), 'påminnelsen står')
    await valget(valg, 'Alle').click()
    await innen(5_000, 'alle igjen', () => oppforing(admin, 'QA Fagmøte').isVisible())
    krev((await bredde()) === forst, 'bryteren endret bredde med «Alle»')
    return `${await admin.locator('.aktivitetsoppforing').count()} rader med Alle, bryteren ${forst} px`
  })

  await punkt('AO2 beskrivelsene: synlige, «Vis mer» bare for den lange, utvidelsen åpner ikke vinduet; tittelen gjør', async () => {
    const mote = oppforing(admin, 'QA Fagmøte')
    const kort = oppforing(admin, 'QA Sommerfest')
    krev(await kort.getByText('Grilling i bakgården.').isVisible(), 'den korte beskrivelsen står')
    krev((await kort.getByRole('button', { name: 'Vis mer' }).count()) === 0, '«Vis mer» ved den korte')
    krev((await oppforing(admin, 'QA Påminnelse').locator('.aktivitetsbeskrivelse').count()) === 0, 'tom beskrivelse tar plass')
    const tekst = mote.locator('.aktivitetsbeskrivelse__tekst')
    const lav: number = await tekst.evaluate((el: HTMLElement) => el.getBoundingClientRect().height)
    await mote.getByRole('button', { name: 'Vis mer' }).click()
    krev((await admin.getByRole('dialog').count()) === 0, '«Vis mer» åpnet vinduet')
    const hoy: number = await tekst.evaluate((el: HTMLElement) => el.getBoundingClientRect().height)
    krev(hoy > lav * 1.4, `utvidet: ${lav} → ${hoy}`)
    krev((await mote.getByRole('button', { name: 'Vis mindre' }).getAttribute('aria-expanded')) === 'true', 'aria-expanded')
    await bilde(admin, 'ao2-utvidet')
    await mote.getByRole('button', { name: 'Vis mindre' }).click()
    await innen(5_000, 'kortet av igjen', async () => (await tekst.evaluate((el: HTMLElement) => el.getBoundingClientRect().height)) < hoy)
    await mote.locator('.aktivitetsrad').click()
    await innen(10_000, 'vinduet', () => admin.getByRole('dialog').first().isVisible())
    await admin.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => (await admin.getByRole('dialog').count()) === 0)
    return `fem linjer ${Math.round(lav)} px, hele ${Math.round(hoy)} px`
  })

  await punkt('AO3 Administrer: beskrivelsen står under tittelen i serien', async () => {
    // Aktivitetene er laget av qa-admin selv, ikke «som» Alma, og «Vis som» arver ikke administratorens
    // myndighet (§10.1): «Administrer» ses derfor uten «Vis som», og «Vis som» Alma igjen etterpå.
    await tilKalenderen(admin)
    await avsluttVisSom(admin)
    await tilFanen(admin, false)
    await admin.getByRole('tab', { name: 'Administrer' }).click()
    const serie = admin.locator('.aktivitetsserie', { hasText: 'QA Fagmøte' })
    await innen(15_000, 'serien', () => serie.isVisible())
    krev(await serie.locator('.aktivitetsserie__beskrivelse').getByText(/^Punkt 1/).isVisible(), 'beskrivelsen i serien')
    krev(await serie.getByRole('button', { name: 'Vis mer' }).isVisible(), '«Vis mer» i serien')
    await bilde(admin, 'ao3-administrer')
    await admin.getByRole('tab', { name: 'Mine' }).click()
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
  })

  await punkt('AO4 forsiden: høyst tre kompakte rader, beskrivelsen i tre linjer og lenken med antallet', async () => {
    await admin.goto(`${miljo.url}/#/`)
    const panel = admin.getByRole('region', { name: 'Dagens aktiviteter' })
    await innen(20_000, 'panelet', async () => (await panel.locator('.aktivitetsoppforing').count()) > 0)
    const rader = await panel.locator('.aktivitetsoppforing').count()
    krev(rader === 3, `${rader} rader`)
    const lenke = panel.getByRole('link', { name: /^Alle aktiviteter \(1 til i dag\)/ })
    krev(await lenke.isVisible(), 'lenken med antallet')
    const info = oppforing(admin, 'QA Ventilasjon', panel)
    krev((await info.locator('.aktivitetsbeskrivelse__tekst').getAttribute('style'))?.includes('--linjer: 3'), 'tre linjer i panelet')
    await info.getByRole('button', { name: 'Vis mer' }).click()
    krev((await admin.getByRole('dialog').count()) === 0, '«Vis mer» åpnet vinduet')
    await bilde(admin, 'ao4-forsiden-lyst')
    await info.getByRole('button', { name: 'Vis mindre' }).click()
    await oppforing(admin, 'QA Sommerfest', panel).locator('.aktivitetsrad').click()
    await innen(10_000, 'vinduet', () => admin.getByRole('dialog').first().isVisible())
    await admin.keyboard.press('Escape')
  })

  await punkt('AO5 større skrift og mørkt tema: bryterne på én linje, ingen sidelengs rulling', async () => {
    await admin.emulateMedia({ colorScheme: 'dark' })
    await admin.setViewportSize({ width: 1024, height: 900 })
    await tilFanen(admin)
    await admin.evaluate(() => {
      document.documentElement.style.fontSize = '150%'
    })
    await innen(5_000, 'bryterne målt', async () => (await kategorivalg(admin).count()) === 1)
    await paEnLinje(admin, 'større skrift')
    await utenSidelengs(admin, 'fanen med større skrift')
    await bilde(admin, 'ao5-stor-skrift-morkt')
    await admin.goto(`${miljo.url}/#/`)
    await innen(20_000, 'panelet', async () => (await admin.getByRole('region', { name: 'Dagens aktiviteter' }).locator('.aktivitetsoppforing').count()) > 0)
    await admin.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    await bilde(admin, 'ao5-forsiden-morkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    await admin.setViewportSize({ width: 1440, height: 900 })
  })

  await punkt('AO6 smal berøringsskjerm i mørkt tema: bryterne på én linje, store trykkflater, ingen sidelengs rulling', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil)
      await tilFanen(mobil)
      const hoyder: number[] = await mobil
        .locator('.aktiviteter .trinnbryter__spor, .aktiviteter__slag .filterpille')
        .evaluateAll((l: HTMLElement[]) => l.map((el) => el.getBoundingClientRect().height))
      krev(Math.min(...hoyder) >= 44, `trykkflatene: ${hoyder.join(', ')}`)
      await paEnLinje(mobil, 'mobil')
      await utenSidelengs(mobil, 'fanen på mobil')
      await bilde(mobil, 'ao6-mine-mobil-morkt')
      await oppforing(mobil, 'QA Fagmøte').getByRole('button', { name: 'Vis mer' }).tap()
      krev((await mobil.getByRole('dialog').count()) === 0, '«Vis mer» åpnet vinduet')
      await mobil.goto(`${miljo.url}/#/`)
      const panel = mobil.getByRole('region', { name: 'Dagens aktiviteter' })
      await innen(20_000, 'panelet', async () => (await panel.locator('.aktivitetsoppforing').count()) > 0)
      await panel.scrollIntoViewIfNeeded()
      await utenSidelengs(mobil, 'forsiden på mobil')
      await bilde(mobil, 'ao6-forsiden-mobil-morkt')
      return `bryterne og knappene ${Math.round(Math.min(...hoyder))}–${Math.round(Math.max(...hoyder))} px høye`
    } finally {
      await mobil.context().close()
    }
  })

  await punkt('AO7 gjentakende og enkeltstående er to knapper med øyet, i Mine og Administrer (#750, #793)', async () => {
    await tilFanen(admin)
    krev((await slagPa(admin, 'Gjentakende')) && (await slagPa(admin, 'Enkeltstående')), 'begge står på først')
    krev((await slagvalg(admin).locator('.filterpille svg').count()) === 2, 'øyet i begge knappene')
    await bilde(admin, 'ao7-mine-begge')
    await slagknapp(admin, 'Gjentakende').click()
    await innen(5_000, 'uten fagmøtet', async () => (await oppforing(admin, 'QA Fagmøte').count()) === 0)
    krev(!(await slagPa(admin, 'Gjentakende')), 'gjentakende er av')
    krev(await oppforing(admin, 'QA Sommerfest').isVisible(), 'sommerfesten står')
    await bilde(admin, 'ao7-mine-enkeltstaende')
    // Med tastaturet: mellomrom slår av og på.
    await slagknapp(admin, 'Enkeltstående').focus()
    await admin.keyboard.press('Space')
    await innen(5_000, 'begge skjult', () => admin.getByText(/^Både gjentakende og enkeltstående aktiviteter er skjult/).isVisible())
    await bilde(admin, 'ao7-mine-alt-skjult')
    await slagknapp(admin, 'Gjentakende').focus()
    await admin.keyboard.press('Space')
    await innen(5_000, 'bare fagmøtet', () => oppforing(admin, 'QA Fagmøte').isVisible())
    krev((await oppforing(admin, 'QA Sommerfest').count()) === 0, 'sommerfesten er skjult')
    await bilde(admin, 'ao7-mine-gjentakende')
    // Administrer uten «Vis som» (se AO3). Fanen lastes på nytt der, så valget står på begge igjen
    // (som kategorien); mellom Mine og Administrer i samme fane følger det med (aktivitetsfane.test.tsx).
    await tilKalenderen(admin)
    await avsluttVisSom(admin)
    await tilFanen(admin, false)
    await admin.getByRole('tab', { name: 'Administrer' }).click()
    const serie = (tittel: string) => admin.locator('.aktivitetsserie', { hasText: tittel })
    await innen(15_000, 'begge seriene', async () => (await serie('QA Fagmøte').isVisible()) && (await serie('QA Sommerfest').isVisible()))
    await slagknapp(admin, 'Enkeltstående').click()
    await innen(5_000, 'bare de gjentakende', async () => (await serie('QA Sommerfest').count()) === 0 && (await serie('QA Fagmøte').isVisible()))
    await bilde(admin, 'ao7-administrer-gjentakende')
    await slagknapp(admin, 'Enkeltstående').click()
    await slagknapp(admin, 'Gjentakende').click()
    await innen(5_000, 'bare de enkeltstående', async () => (await serie('QA Fagmøte').count()) === 0 && (await serie('QA Sommerfest').isVisible()))
    await bilde(admin, 'ao7-administrer-enkeltstaende')
    await utenSidelengs(admin, 'Administrer med filteret')
    await slagknapp(admin, 'Enkeltstående').click()
    await innen(5_000, 'begge skjult i Administrer', () => admin.getByText(/^Både gjentakende og enkeltstående aktiviteter er skjult/).isVisible())
    await slagknapp(admin, 'Gjentakende').click()
    await slagknapp(admin, 'Enkeltstående').click()
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
  })

  await punkt('AO8 periodene: uke, fire uker og resten av året, Forrige/Neste/«I dag», dagene og tiden foran kortet (#793)', async () => {
    await admin.goto(`${miljo.url}/#/kalender/aktiviteter`)
    const tittel = admin.locator('.aktiviteter .kal__tittel')
    await innen(15_000, 'uka', async () => /^Uke \d+/.test(await tittel.innerText()))
    krev((await valgtPa(admin, 'Vis')) === 'Uke', 'uka er standard')
    krev((await admin.getByRole('button', { name: 'Vis tidligere' }).count()) === 0, '«Vis tidligere» er borte')
    krev((await admin.getByRole('button', { name: 'Vis et år til' }).count()) === 0, '«Vis et år til» er borte')
    // I dag står sommerfesten under dagens overskrift, med «Hele dagen» foran kortet.
    const idag = admin.locator('.aktiviteter__dag[data-idag]')
    await innen(15_000, 'dagen i dag', () => idag.isVisible())
    krev(/^I dag, /.test(await idag.locator('.aktiviteter__dagnavn').innerText()), 'overskriften for i dag')
    const vent = admin.locator('.aktivitetstid', { has: admin.locator('.aktivitetsrad__tittel', { hasText: 'QA Ventilasjon' }) }).first()
    const klokke = (await vent.locator('.aktivitetstid__klokke').innerText()).replace(/\s+/g, ' ').trim()
    krev(klokke === '07:00 08:00', `tiden foran ventilasjonen: «${klokke}»`)
    // Starten står på linje med kortets første linje: midten av versalene og tallene (grunnlinjen minus en halv
    // versalhøyde, om lag 0,7 em) i samme høyde.
    const midt = async (l: Side): Promise<number> =>
      l.evaluate((el: HTMLElement) => {
        const merke = document.createElement('span')
        merke.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
        el.append(merke)
        const grunnlinje = merke.getBoundingClientRect().bottom
        merke.remove()
        return grunnlinje - 0.35 * parseFloat(getComputedStyle(el).fontSize)
      })
    const avvik = Math.abs((await midt(vent.locator('.aktivitetstid__start'))) - (await midt(vent.locator('.aktivitetsrad__tittel'))))
    krev(avvik <= 1.5, `starten står ${avvik.toFixed(1)} px fra tittelens midte`)
    await bilde(admin, 'ao8-uke-lyst')
    const uke = await tittel.innerText()
    await admin.getByRole('button', { name: 'Neste' }).click()
    await innen(5_000, 'neste uke', async () => (await tittel.innerText()) !== uke)
    await innen(15_000, 'fagmøtet neste uke', () => oppforing(admin, 'QA Fagmøte').isVisible())
    await bilde(admin, 'ao8-neste-uke')
    await admin.getByRole('button', { name: /I dag/ }).click()
    await innen(5_000, 'tilbake', async () => (await tittel.innerText()) === uke)
    await valget(bryterFor(admin, 'Vis'), '4 uker').click()
    await innen(15_000, 'fire uker', async () => /^Uke \d+–\d+/.test(await tittel.innerText()) && (await admin.locator('.aktiviteter__uke .minevakter__ukenavn').count()) >= 2)
    await bilde(admin, 'ao8-fire-uker')
    await valget(bryterFor(admin, 'Vis'), 'År').click()
    await innen(15_000, 'resten av året', async () => (await tittel.innerText()).startsWith(`Resten av ${I_DAG.slice(0, 4)}`))
    await admin.getByRole('button', { name: 'Neste' }).click()
    await innen(5_000, 'neste år', async () => (await tittel.innerText()).startsWith(String(Number(I_DAG.slice(0, 4)) + 1)))
    await bilde(admin, 'ao8-neste-ar')
    await admin.keyboard.press('t')
    await innen(5_000, 'T går til i dag', async () => (await tittel.innerText()).startsWith(`Resten av ${I_DAG.slice(0, 4)}`))
    await paEnLinje(admin, 'bred skjerm')
    await utenSidelengs(admin, 'periodene')
    // Mobil i lyst tema: tiden foran kortene og verktøylinjen uten sidelengs rulling.
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await tilKalenderen(mobil)
      await tilFanen(mobil)
      await paEnLinje(mobil, 'mobil, periodene')
      await utenSidelengs(mobil, 'periodene på mobil')
      await bilde(mobil, 'ao8-mobil-lyst')
    } finally {
      await mobil.context().close()
    }
    return `starten ${avvik.toFixed(1)} px fra tittelens midte`
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
