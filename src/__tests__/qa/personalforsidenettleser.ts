/**
 * Nettleserkontrollen av personalflatene på forsiden og fanen «Mine vakter»
 * (P5, #638, `docs/personal.md` §8.8) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse:
 *
 * - F1 «Dagen i dag» øverst på forsiden: datoen mellom like piler, de
 *   fremhevede oppgavene, gruppene og «Gå til kalenderen», uten noe kall til
 *   kladden, og en vakt en annen bytter, vises uten ny lasting (dørklokken)
 *   (A-NY-09, K-UI-4);
 * - F2 bare tastatur: pilene blar, «I dag» går tilbake, fokus blir stående
 *   (K-UI-2);
 * - F3 «Vis som» Alma Berg: «Mine vakter» viser hennes publiserte vakter,
 *   ikke andres, og raden åpner dagen i dagsvisningen (A-NY-10);
 * - F4 «Alle mine vakter» åpner fanen med vaktene uke for uke, og vakttallene
 *   viser bare antallet per vakttype og medarbeider (A-BEL-06);
 * - F5 smal skjerm med berøring, lyst og mørkt tema: ingen sidelengs rulling
 *   (K-UI-3).
 *
 * Registreringene i Sandkasse fra i dag og utover fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalforsidenettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { dato } from '../../personal/kalender/visning'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)

const sql = (q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
const id = (navn: string) => lokalSql(s, `select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${navn}'`)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const TIR = addDays(MAN, 1)
const TOR = addDays(MAN, 3)
const NESTE_TIR = addDays(TIR, 7)
const ALMA = 'Alma Berg'
const MAJA = 'Maja Holte'

function rydd() {
  sql(`delete from personal.kladder where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${I_DAG}'`)
  glemVisSom(s, adminId)
}
/** En operativ status, skrevet rett i databasen (bare syntetiske medarbeidere). */
const operativ = (navn: string, dag: string, status: string) =>
  sql(
    `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select '${sandkasse}', '${id(navn)}', '${dag}', '${status}', (personal.oppsett_for('${sandkasse}', '${dag}')).versjon on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id`,
  )
rydd()
sql(
  `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(NESTE_TIR, 7)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`,
)
operativ(ALMA, TIR, 'vakt1')
operativ(ALMA, NESTE_TIR, 'vakt2')
operativ(MAJA, TOR, 'vakt1')
logg(`Sandkasse ${sandkasse}, Alma har Vakt 1 ${TIR} og Vakt 2 ${NESTE_TIR}`)

let gjeldende: Side = null
const fpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
  punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })
const dagen = (side: Side) => side.getByRole('region', { name: 'Dagen i dag' })
const datoen = async (side: Side) => (await dagen(side).locator('.dagen__dato').innerText()).trim()
async function tilForsiden(side: Side) {
  await side.goto(`${miljo.url}/#/`)
  await side.reload()
  await innen(30_000, 'Dagen i dag', async () => (await dagen(side).locator('.dagen__innhold, .dagen__tom').count()) > 0)
}
const bredde = (side: Side): Promise<{ side: number; vindu: number }> =>
  side.evaluate(() => ({ side: document.documentElement.scrollWidth, vindu: document.documentElement.clientWidth }))

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  const kall: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  admin.on('request', (r: Side) => {
    const m = /\/rpc\/(personal_[a-z_]+)/.exec(r.url())
    if (m) kall.push(m[1]!)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await fpunkt('F1 Dagen i dag øverst på forsiden, bare den publiserte planen', async () => {
    kall.length = 0
    await tilForsiden(admin)
    // Feltet øverst står over panelene.
    const over: boolean = await admin.evaluate(() => {
      const topp = document.querySelector('.forside__topp')
      const paneler = document.querySelector('.forside__paneler')
      return !!topp && !!paneler && !!(topp.compareDocumentPosition(paneler) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    krev(over, 'Dagen i dag står ikke over panelene')
    const lenke = await dagen(admin).getByRole('link', { name: 'Gå til kalenderen' }).getAttribute('href')
    krev(lenke === `#/kalender/dag/${I_DAG}`, `«Gå til kalenderen» peker på ${lenke}`)
    // Fram til torsdag neste uke: Maja har Vakt 1.
    while ((await datoen(admin)) !== dato.lang(TOR)) await dagen(admin).getByRole('button', { name: 'Neste dag' }).click()
    await innen(10_000, 'Maja på Vakt 1', async () => (await dagen(admin).locator('.dagen__plass', { hasText: 'Vakt 1' }).innerText()).includes(MAJA))
    krev((await dagen(admin).getByRole('link', { name: 'Gå til kalenderen' }).getAttribute('href')) === `#/kalender/dag/${TOR}`, 'lenken følger ikke dagen')
    await bilde(admin, 'f1-dagen')
    // En annen bytter vakten mens forsiden står åpen: dørklokken henter dagen på nytt uten at siden lastes om.
    sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and medarbeider_id = '${id(MAJA)}' and dato = '${TOR}'`)
    operativ(ALMA, TOR, 'vakt1')
    await innen(15_000, 'Alma på Vakt 1 uten ny lasting', async () => (await dagen(admin).locator('.dagen__plass', { hasText: 'Vakt 1' }).innerText()).includes(ALMA))
    sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and medarbeider_id = '${id(ALMA)}' and dato = '${TOR}'`)
    operativ(MAJA, TOR, 'vakt1')
    await innen(15_000, 'Maja tilbake på Vakt 1', async () => (await dagen(admin).locator('.dagen__plass', { hasText: 'Vakt 1' }).innerText()).includes(MAJA))
    krev(!kall.includes('personal_kladd'), `forsiden hentet kladden: ${kall.join(', ')}`)
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `${await datoen(admin)}; kall: ${[...new Set(kall)].join(', ')}`
  })

  await fpunkt('F2 bare tastatur: pilene blar, «I dag» går tilbake, og fokus blir stående', async () => {
    await tilForsiden(admin)
    const forst = await datoen(admin)
    await dagen(admin).getByRole('button', { name: 'Neste dag' }).focus()
    for (let i = 0; i < 40; i++) await admin.keyboard.press('Enter')
    await innen(10_000, 'en annen dag', async () => (await datoen(admin)) !== forst)
    const fokus: string = await admin.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
    krev(/Neste dag/.test(fokus), `fokus er på «${fokus}»`)
    await dagen(admin).getByRole('button', { name: 'I dag' }).focus()
    await admin.keyboard.press('Enter')
    await innen(10_000, 'tilbake til i dag', async () => (await datoen(admin)) === forst)
    return `${forst} → 40 dager → tilbake`
  })

  await fpunkt('F3 «Vis som» Alma: Mine vakter viser hennes publiserte vakter, og raden åpner dagen', async () => {
    await admin.goto(`${miljo.url}/#/kalender`)
    await innen(20_000, 'kalenderen', async () => (await admin.locator('.kalender').count()) > 0)
    const visSom = admin.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption({ label: 'Kollega' })
    await innen(15_000, 'som kollega', async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'reader')
    await visSom.getByRole('combobox', { name: 'Som medarbeider' }).selectOption({ label: ALMA })
    await innen(15_000, `som ${ALMA}`, async () => (await visSom.getByRole('combobox', { name: 'Som medarbeider' }).inputValue()) === id(ALMA))
    await tilForsiden(admin)
    const panel = admin.locator('.oppsummering', { has: admin.getByRole('heading', { name: 'Mine vakter' }) })
    await innen(15_000, 'Mine vakter', async () => (await panel.locator('.hendelse').count()) > 0)
    const rader: string[] = await panel.locator('.hendelse').evaluateAll((a: HTMLAnchorElement[]) => a.map((x) => x.getAttribute('href') ?? ''))
    krev(JSON.stringify(rader) === JSON.stringify([`#/kalender/dag/${TIR}`, `#/kalender/dag/${NESTE_TIR}`]), `radene ${JSON.stringify(rader)}`)
    await bilde(admin, 'f3-mine-vakter')
    await panel.locator('.hendelse').first().click()
    await innen(20_000, 'dagsvisningen', async () => (await admin.locator('.dagvisning').count()) > 0)
    await innen(5_000, 'adressen er kalenderens', async () => (await admin.evaluate(() => location.hash)) === '#/kalender')
    await bilde(admin, 'f3-dagen-i-kalenderen')
    return rader.join(', ')
  })

  await fpunkt('F4 «Alle mine vakter» åpner fanen med vaktene uke for uke, og vakttallene', async () => {
    await tilForsiden(admin)
    await admin.getByRole('link', { name: 'Alle mine vakter' }).click()
    await innen(20_000, 'fanen', async () => (await admin.locator('.minevakter__uke').count()) > 0)
    krev((await admin.evaluate(() => location.hash)) === '#/kalender/mine', 'adressen er ikke #/kalender/mine')
    const uker = await admin.locator('.minevakter__ukenavn').allInnerTexts()
    krev(uker.length === 2, `ukene ${uker.join(', ')}`)
    krev((await admin.getByRole('navigation', { name: 'Kalender' }).getByRole('link', { name: 'Mine vakter' }).getAttribute('aria-current')) === 'page', 'fanen er ikke merket')
    // Vakttallene (A-BEL-06): bare antallet per vakttype og medarbeider i den publiserte planen.
    const tall = admin.locator('.minevakter__tall')
    await innen(20_000, 'vakttallene', async () => (await tall.locator('tbody tr').count()) > 0)
    const rad = async (navn: string) => (await tall.locator('tbody tr', { has: admin.getByRole('rowheader', { name: navn }) }).locator('td').allInnerTexts()).join('/')
    krev((await tall.locator('thead th').allInnerTexts()).join('/') === 'Medarbeider/Vakt 1/Vakt 2', 'kolonnene i vakttallene')
    krev((await rad(ALMA)) === '1/1', `Alma: ${await rad(ALMA)}`)
    krev((await rad(MAJA)) === '1/0', `Maja: ${await rad(MAJA)}`)
    krev(!/Forventet|Avvik|%/.test(await tall.innerText()), 'vakttallene viser mer enn antallet')
    await bilde(admin, 'f4-fanen')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await vent(300)
    await bilde(admin, 'f4-fanen-moerkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    return uker.join(', ')
  })

  await fpunkt('F5 smal skjerm med berøring, lyst og mørkt: ingen sidelengs rulling', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await tilForsiden(mobil)
      for (const tema of ['light', 'dark'] as const) {
        await mobil.emulateMedia({ colorScheme: tema })
        await vent(300)
        const m = await bredde(mobil)
        krev(m.side <= m.vindu, `${tema}: siden ruller sidelengs: ${m.side} > ${m.vindu}`)
        await bilde(mobil, `f5-forsiden-${tema}`)
      }
      const forst = await datoen(mobil)
      await dagen(mobil).getByRole('button', { name: 'Neste dag' }).tap()
      await innen(10_000, 'neste dag med berøring', async () => (await datoen(mobil)) !== forst)
      await mobil.emulateMedia({ colorScheme: 'light' })
    } finally {
      await mobil.context().close()
    }
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
