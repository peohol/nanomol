/**
 * Nettleserkontrollen av oppstartsdatoen (#1067; docs/personal-database.md,
 * «Oppstartsdato») i det lokale testmiljøet (docs/qa-testmiljo.md), med bare
 * syntetiske kontoer og en syntetisk nyansatt i Sandkasse, «Nora Nyansatt»,
 * lagt til i dag og fjernet igjen til slutt.
 *
 * - OS1 PC: Medarbeidere → Nora → «Første arbeidsdag» settes til om 10 dager;
 *   lista merker henne «Begynner …», og ferien hun hadde lagt inn om 3 dager,
 *   er fjernet.
 * - OS2 PC, tidslinjen: dagene fra i dag til dagen før er skravert «Ikke
 *   begynt»; fra oppstartsdatoen er hun med.
 * - OS3 mobil, mørkt: redigeringen med datoen, og «Fjern» gjør dagene vanlige
 *   igjen.
 * - OS4 PC, sett som Nora selv («Vis som», #1158, A-REV-11): «Du begynner
 *   <dag og dato>.» øverst i kalenderen og i «Dagen i dag» på forsiden, raden
 *   hennes i uka med synlig «Ikke begynt», gruppen «Ikke begynt» i dagen, og
 *   «Vis dagen» åpner den første arbeidsdagen, der hun er med som de andre.
 * - OS5 mobil, sett som Nora: linjen på forsiden og i kalenderen uten
 *   sidelengs rulling, og raden hennes i dagen.
 * - OS6 PC: en kollega («Vis som» Alma Berg) ser verken linjen eller en rad for
 *   Nora denne uka, og uten oppstartsdato er linjen borte også for Nora.
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personaloppstart.ts
 */
import { addDays } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { dato } from '../../personal/kalender/visning'
import { bilde, byttFagmiljo, innen, kalenderhjelp, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, SYNTETISK, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { celle, sql, tilKalenderen, visSomKollega } = k
const { I_DAG, rydd, tilVisning } = periodehjelp(s, sandkasse, k, adminId)

const NORA = 'Nora Nyansatt'
const OPPSTART = addDays(I_DAG, 10)
const fjernNora = () =>
  sql(`begin; set local session_replication_role = replica;
       delete from personal.innstillingslogg where medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${NORA}');
       delete from personal.oppforinger where medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${NORA}');
       delete from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${NORA}'; commit;`)
rydd()
fjernNora()
sql(`insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra) values ('${sandkasse}', '${NORA}', '${I_DAG}')`)
const nora = lokalSql(s, `select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${NORA}'`)
sql(`insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
     values ('${sandkasse}', '${nora}', '${addDays(I_DAG, 3)}', 'ferie', (personal.oppsett_for('${sandkasse}', '${addDays(I_DAG, 3)}')).versjon)`)
const oppstartIDb = () => lokalSql(s, `select coalesce(oppstart::text, '') from personal.medarbeidere where id = '${nora}'`)
/** Oppstartsdatoen rett i databasen, for punktene som ser kalenderen som Nora (redigeringen prøves i OS1 og OS3). */
const settOppstartIDb = (d: string | null) => sql(`update personal.medarbeidere set oppstart = ${d ? `'${d}'` : 'null'} where id = '${nora}'`)
/** Kalenderen åpnet på i dag: den husker ellers dagen den sist viste. */
const I_DAG_ADRESSE = `#/personal/kalender/dag/${I_DAG}`
const LINJE = `Du begynner ${dato.iSetning(OPPSTART)}.`
logg(`Sandkasse ${sandkasse}, Nora ${nora}, oppstart ${OPPSTART}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()

async function tilMedarbeidere(side: Side) {
  await side.goto(`${miljo.url}/#/personal/medarbeidere`)
  await side.getByRole('table').waitFor({ timeout: 30_000 })
}
const rad = (side: Side) => side.getByRole('row').filter({ has: side.getByRole('rowheader', { name: new RegExp(NORA) }) })

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  /** Utgangen fra vinduet: «Lukk» når bare det som lagres med en gang, er endret, ellers «Avbryt» (#1111). */
  const utgang = (dialog: Side) => dialog.getByRole('button', { name: /^(Lukk|Avbryt)$/ })

  await qa.punkt('OS1 PC: «Første arbeidsdag» i redigeringen, merket i lista, og ferien før datoen fjernet', async () => {
    await tilMedarbeidere(admin)
    await rad(admin).getByRole('button').click()
    const dialog = admin.getByRole('dialog')
    await dialog.waitFor()
    const skjema = dialog.getByRole('form', { name: 'Første arbeidsdag' })
    await skjema.getByLabel('Dato').fill(OPPSTART)
    await bilde(admin, 'os1-redigering-for')
    await skjema.getByRole('button', { name: 'Sett' }).click()
    await innen(10_000, 'oppstartsdatoen lagret', async () => oppstartIDb() === OPPSTART)
    await innen(10_000, '«Lagt til … begynner …»', async () => /Lagt til .+, begynner .+/.test(await dialog.innerText()))
    await bilde(admin, 'os1-redigering-etter')
    await utgang(dialog).click()
    await innen(10_000, 'merket i lista', async () => /Begynner/.test(await rad(admin).innerText()))
    const ferie = lokalSql(s, `select count(*) from personal.oppforinger where medarbeider_id = '${nora}'`)
    krev(ferie === '0', `ferien før oppstartsdatoen står fortsatt (${ferie})`)
    await bilde(admin, 'os1-lista')
  })

  await qa.punkt('OS2 PC, tidslinjen: «Ikke begynt» skravert før oppstartsdatoen, med fra datoen', async () => {
    await tilVisning(admin, 'l', I_DAG)
    const for_ = celle(admin, NORA, addDays(OPPSTART, -1)).first()
    await for_.scrollIntoViewIfNeeded()
    const etikett = (await for_.getAttribute('aria-label')) ?? ''
    krev(/Ikke begynt/.test(etikett), `dagen før: ${etikett}`)
    krev(await for_.evaluate((el: Element) => !!el.closest('td.utenfor')), 'dagen før er ikke skravert')
    const etter = (await celle(admin, NORA, OPPSTART).first().getAttribute('aria-label')) ?? ''
    krev(!/Ikke begynt|Ikke aktiv|Ikke registrert/.test(etter), `oppstartsdatoen: ${etter}`)
    await bilde(admin, 'os2-tidslinje')
    return etikett
  })

  await qa.punkt('OS3 mobil, mørkt: datoen i redigeringen, og «Fjern» gjør dagene vanlige igjen', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await tilMedarbeidere(mobil)
    await bilde(mobil, 'os3-mobil-lista')
    await rad(mobil).getByRole('button').tap()
    const dialog = mobil.getByRole('dialog')
    await dialog.waitFor()
    await dialog.getByRole('heading', { name: 'Første arbeidsdag' }).scrollIntoViewIfNeeded()
    await bilde(mobil, 'os3-mobil-redigering')
    await dialog.getByRole('button', { name: 'Fjern oppstartsdatoen' }).tap()
    await innen(10_000, 'oppstartsdatoen fjernet', async () => oppstartIDb() === '')
    await utgang(dialog).tap()
    await tilVisning(mobil, 'l', I_DAG)
    const dagen = celle(mobil, NORA, addDays(OPPSTART, -1)).first()
    await dagen.scrollIntoViewIfNeeded()
    const etikett = (await dagen.getAttribute('aria-label')) ?? ''
    krev(!/Ikke begynt/.test(etikett), `etter «Fjern»: ${etikett}`)
  })

  /** Linjen på siden: teksten og adressen «Vis dagen» går til, eller `null` når den ikke står der. */
  const linjen = async (side: Side, hvor = '') => {
    const l = side.locator(`${hvor} .oppstartslinje`.trim())
    if (!(await l.count())) return null
    return { tekst: (await l.locator('.oppstartslinje__tekst').innerText()).trim(), til: await l.getByRole('link', { name: 'Vis dagen' }).getAttribute('href') }
  }
  const forsiden = async (side: Side) => {
    await side.goto('about:blank')
    await side.goto(`${miljo.url}/#/`)
    await side.locator('.dagen__innhold, .dagen__tom').first().waitFor({ timeout: 30_000 })
  }
  const ingenSiderulling = (side: Side) => side.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

  await qa.punkt('OS4 PC, som Nora selv: «Du begynner …» i kalenderen og på forsiden, egen rad med «Ikke begynt» i uka og dagen, og «Vis dagen» (#1158)', async () => {
    qa.side = admin
    settOppstartIDb(OPPSTART)
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await visSomKollega(admin, NORA)
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await innen(20_000, 'linjen i kalenderen', async () => (await linjen(admin))?.tekst === LINJE)
    krev((await linjen(admin))!.til === `#/personal/kalender/dag/${OPPSTART}`, `«Vis dagen» går til ${(await linjen(admin))!.til}`)
    // Uka: raden hennes står der, øverst som egen rad, skravert og med synlig tekst.
    await admin.keyboard.press('u')
    const iUka = celle(admin, NORA, I_DAG).first()
    await iUka.waitFor({ timeout: 15_000 })
    krev(/Ikke begynt/.test(await iUka.innerText()), `uka: «${await iUka.innerText()}»`)
    krev(await iUka.evaluate((el: Element) => !!el.closest('td.utenfor')), 'uka: dagen er ikke skravert')
    const forst = await admin.locator('.rutenett tbody tr').first().locator('button[data-mal-person]').first().getAttribute('data-mal-person')
    krev(forst === nora, `uka: raden øverst er ${forst}, ikke Nora`)
    await bilde(admin, 'os4-uke')
    // Dagen: egen gruppe øverst, så hun ikke telles blant dem som er til stede.
    await admin.keyboard.press('d')
    await admin.locator('#dag-gruppe-venter').waitFor({ timeout: 15_000 })
    const gruppe = (await admin.locator('#dag-gruppe-venter').innerText()).replace(/\s+/g, ' ').trim()
    krev(gruppe === 'Ikke begynt 1', `dagen: gruppen heter «${gruppe}»`)
    krev((await admin.locator('.dag__gruppenavn').first().getAttribute('id')) === 'dag-gruppe-venter', 'dagen: gruppen står ikke først')
    krev(/Ikke begynt/.test(await celle(admin, NORA, I_DAG).first().innerText()), 'dagen: raden sier ikke «Ikke begynt»')
    await bilde(admin, 'os4-dag')
    // «Vis dagen» åpner den første arbeidsdagen: der er hun med som de andre.
    await admin.locator('.oppstartslinje').getByRole('link', { name: 'Vis dagen' }).click()
    await celle(admin, NORA, OPPSTART).first().waitFor({ timeout: 15_000 })
    krev((await admin.locator('#dag-gruppe-venter').count()) === 0, 'den første arbeidsdagen har fortsatt gruppen «Ikke begynt»')
    krev(!/Ikke begynt/.test((await celle(admin, NORA, OPPSTART).first().getAttribute('aria-label')) ?? ''), 'den første arbeidsdagen er «Ikke begynt»')
    await bilde(admin, 'os4-forste-dag')
    await forsiden(admin)
    await innen(20_000, 'linjen i «Dagen i dag»', async () => (await linjen(admin, '.dagen'))?.tekst === LINJE)
    await bilde(admin, 'os4-forsiden')
    return LINJE
  })

  await qa.punkt('OS5 mobil, som Nora selv: linjen på forsiden og i kalenderen uten sidelengs rulling, og raden i dagen (#1158)', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })
    qa.side = mobil
    await forsiden(mobil)
    await innen(20_000, 'linjen i «Dagen i dag»', async () => (await linjen(mobil, '.dagen'))?.tekst === LINJE)
    krev(await ingenSiderulling(mobil), 'forsiden ruller sidelengs')
    await bilde(mobil, 'os5-mobil-forsiden')
    await tilKalenderen(mobil, I_DAG_ADRESSE)
    await innen(20_000, 'linjen i kalenderen', async () => (await linjen(mobil))?.tekst === LINJE)
    await mobil.locator('#dag-gruppe-venter').waitFor({ timeout: 15_000 })
    krev(/Ikke begynt/.test(await celle(mobil, NORA, I_DAG).first().innerText()), 'dagen: raden sier ikke «Ikke begynt»')
    krev(await ingenSiderulling(mobil), 'kalenderen ruller sidelengs')
    const boks = await mobil.locator('.oppstartslinje').boundingBox()
    await bilde(mobil, 'os5-mobil-dag')
    await mobil.close()
    return `linjen ${Math.round(boks!.height)} px høy på 390 px`
  })

  await qa.punkt('OS6 PC: en kollega ser verken linjen eller en rad for Nora denne uka, og uten oppstartsdato er linjen borte for Nora', async () => {
    qa.side = admin
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await visSomKollega(admin, SYNTETISK)
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await admin.keyboard.press('u')
    await celle(admin, SYNTETISK, I_DAG).first().waitFor({ timeout: 15_000 })
    krev((await linjen(admin)) === null, 'en kollega ser linjen')
    krev((await celle(admin, NORA, I_DAG).count()) === 0, 'en kollega ser en rad for Nora før hun har begynt')
    await forsiden(admin)
    krev((await linjen(admin)) === null, 'en kollega ser linjen på forsiden')
    // Uten oppstartsdato er Nora med fra i dag: ingen linje, og en vanlig rad.
    settOppstartIDb(null)
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await visSomKollega(admin, NORA)
    await tilKalenderen(admin, I_DAG_ADRESSE)
    await admin.keyboard.press('u')
    await celle(admin, NORA, I_DAG).first().waitFor({ timeout: 15_000 })
    krev((await linjen(admin)) === null, 'linjen står uten oppstartsdato')
    krev(!/Ikke begynt/.test((await celle(admin, NORA, I_DAG).first().getAttribute('aria-label')) ?? ''), 'raden er «Ikke begynt» uten oppstartsdato')
  })
} finally {
  rydd()
  fjernNora()
  await miljo.avslutt()
  rapport()
}
