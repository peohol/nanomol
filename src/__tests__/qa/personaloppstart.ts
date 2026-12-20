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
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personaloppstart.ts
 */
import { addDays } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { celle, sql } = k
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
} finally {
  rydd()
  fjernNora()
  await miljo.avslutt()
  rapport()
}
