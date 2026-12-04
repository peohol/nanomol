/**
 * Nettleserkontrollen av de gjentakende statusene (#701, A2,
 * docs/personal-aktiviteter.md §2.3 og §9.3–9.4) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse, der funksjonen `personal-gjentakelser` står på
 * `utprøving` (systemarkitekten `qa-admin`):
 *
 * - G1 «Gjenta …» i statusboblen: hver uke, forekomstene i kalenderen og i
 *   databasen til horisonten, og regelen i boblen for en forekomst;
 * - G2 konfliktene før lagring: en opptatt dato vises, ingenting lagres før
 *   «Lagre uten disse datoene», og det som sto der, står;
 * - G3 «Bare denne»: en forekomst endret i boblen løsrives og kommer ikke
 *   tilbake;
 * - G4 «Stopp» for denne og alle fremtidige: tidligere forekomster står;
 * - G5 «Vis som» kollega: egne serier med «Endre gjentakelsen» og «Stopp»,
 *   en annens celle bare til lesing uten «Gjenta …»;
 * - G6 smal skjerm med berøring og mørkt tema: boblen som ark med
 *   gjentakelsen, uten sidelengs rulling;
 * - G7 «Endre gjentakelsen» for denne og alle fremtidige: ny status og
 *   merknad fra datoen, de tidligere står;
 * - G8 «Angre» i meldingen gir serien den forrige listen igjen;
 * - G9 listen «Gjentakelser» med regelen og den bortvalgte datoen.
 *
 * Seriene og registreringene i Sandkasse fra neste uke fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalgjentakelsenettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, id, statusI, celle, boble, tilKalenderen, settStatus, lukkBoble, visSomKollega, avsluttVisSom } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const TIR = addDays(MAN, 1)
const TOR = addDays(MAN, 3)
const NAVN = { alma: 'Alma Berg', jonas: 'Jonas Vik', sanna: 'Sanna Myhre' }

function rydd() {
  // Uten serien blir forekomstene vanlige registreringer (`serie` settes til null), og så slettes de.
  sql(`delete from personal.statusserier where fagmiljo_id = '${sandkasse}'; delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${MAN}'`)
  glemVisSom(s, adminId)
}
rydd()
logg(`Sandkasse ${sandkasse}, neste uke fra ${MAN}`)

/** Forekomstene av seriene til medarbeideren, som datoer. */
const forekomster = (navn: string, fra = MAN): string[] =>
  lokalSql(s, `select dato from personal.oppforinger where medarbeider_id = '${id(navn)}' and serie is not null and dato >= '${fra}' order by dato`)
    .split('\n')
    .filter(Boolean)
const unntak = (navn: string): string =>
  lokalSql(
    s,
    `select coalesce(string_agg(u.dato || ':' || u.art, ',' order by u.dato), '') from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id where x.medarbeider_id = '${id(navn)}'`,
  )

/** Til uke-visningen for uka som begynner `mandag` (neste uke eller senere). */
async function tilUke(side: Side, mandag: string) {
  await tilKalenderen(side)
  await side.keyboard.press('u')
  await side.getByRole('button', { name: 'I dag' }).first().click()
  for (let m = startOfWeek(I_DAG); m < mandag; m = addDays(m, 7)) await side.getByRole('button', { name: 'Neste' }).click()
  await innen(10_000, `uka ${mandag}`, () => celle(side, NAVN.alma, mandag).isVisible())
}
async function apneBoble(side: Side, navn: string, dag: string) {
  await celle(side, navn, dag).click()
  await innen(5_000, 'statusboblen', () => boble(side).isVisible())
}
const dialog = (side: Side, navn: RegExp) => side.getByRole('dialog', { name: navn })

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

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  admin.on('response', async (r: Side) => {
    if (/\/rest\/v1\//.test(r.url()) && r.status() >= 400) logg(`  ${r.status()} ${r.url().split('/').pop()}: ${await r.text().catch(() => '')}`)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await gpunkt('G1 «Gjenta …»: hver uke til horisonten, og regelen i boblen for en forekomst', async () => {
    await tilUke(admin, MAN)
    await settStatus(admin, NAVN.alma, TIR, 'Hjemmekontor')
    await innen(10_000, 'Hjemmekontor lagret', async () => statusI(NAVN.alma, TIR) === 'hjemmekontor')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.alma, TIR)
    await boble(admin).getByRole('button', { name: 'Gjenta …' }).click()
    const d = dialog(admin, /Tilpasset gjentakelse/)
    await innen(5_000, 'dialogen', () => d.isVisible())
    await bilde(admin, 'g1-dialog')
    await d.getByRole('button', { name: 'Ferdig' }).click()
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.alma).length > 50)
    const n = forekomster(NAVN.alma)
    krev(n[0] === TIR && n.every((x, i) => i === 0 || addDays(n[i - 1]!, 7) === x), `ikke hver uke: ${n.slice(0, 4).join(', ')}`)
    krev(n.at(-1)! <= addDays(I_DAG, 366), `forbi horisonten: ${n.at(-1)}`)
    await tilUke(admin, addDays(MAN, 14))
    await apneBoble(admin, NAVN.alma, addDays(TIR, 14))
    await innen(10_000, 'regelen i boblen', () => boble(admin).getByText('Hver uke på tirsdag').isVisible())
    await bilde(admin, 'g1-forekomst')
    await lukkBoble(admin)
    return `${n.length} forekomster, ${n[0]} til ${n.at(-1)}`
  })

  await gpunkt('G2 konfliktene vises før lagring, og det som sto der, står', async () => {
    const opptatt = addDays(TOR, 14)
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       select '${sandkasse}', '${id(NAVN.sanna)}', '${opptatt}', 'ferie', (personal.oppsett_for('${sandkasse}', '${opptatt}')).versjon`,
    )
    await tilUke(admin, MAN)
    await settStatus(admin, NAVN.sanna, TOR, 'Hjemmekontor')
    await innen(10_000, 'Hjemmekontor lagret', async () => statusI(NAVN.sanna, TOR) === 'hjemmekontor')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.sanna, TOR)
    await boble(admin).getByRole('button', { name: 'Gjenta …' }).click()
    await dialog(admin, /Tilpasset gjentakelse/).getByRole('button', { name: 'Ferdig' }).click()
    const k = dialog(admin, /Noen datoer er opptatt/)
    await innen(10_000, 'konfliktene', () => k.isVisible())
    const tekst = await k.innerText()
    krev(tekst.includes(opptatt.split('-').reverse().join('.')), `datoen står ikke: ${tekst}`)
    krev(forekomster(NAVN.sanna).length === 0, 'noe ble lagret før ja')
    await bilde(admin, 'g2-konflikter')
    await k.getByRole('button', { name: 'Lagre uten disse datoene' }).click()
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.sanna).length > 50)
    krev(statusI(NAVN.sanna, opptatt) === 'ferie', 'den opptatte datoen er endret')
    krev(unntak(NAVN.sanna) === `${opptatt}:utelatt`, `unntakene: ${unntak(NAVN.sanna)}`)
    return `${forekomster(NAVN.sanna).length} forekomster, ${opptatt} utelatt`
  })

  await gpunkt('G3 «Bare denne»: en forekomst endret i boblen løsrives', async () => {
    const dag = addDays(TIR, 7)
    await tilUke(admin, addDays(MAN, 7))
    await settStatus(admin, NAVN.alma, dag, 'Ferie')
    await innen(10_000, 'Ferie lagret', async () => statusI(NAVN.alma, dag) === 'ferie')
    await lukkBoble(admin)
    krev(!forekomster(NAVN.alma).includes(dag), 'forekomsten er fortsatt i serien')
    krev(unntak(NAVN.alma) === `${dag}:endret`, `unntakene: ${unntak(NAVN.alma)}`)
    await apneBoble(admin, NAVN.alma, dag)
    krev((await boble(admin).getByText('Hver uke på tirsdag').count()) === 0, 'den løsrevne viser fortsatt regelen')
    await lukkBoble(admin)
  })

  await gpunkt('G4 «Stopp» for denne og alle fremtidige: tidligere forekomster står', async () => {
    const fra = addDays(TIR, 21)
    const for_ = forekomster(NAVN.alma)
    await tilUke(admin, addDays(MAN, 21))
    await apneBoble(admin, NAVN.alma, fra)
    await innen(10_000, 'regelen', () => boble(admin).getByText('Hver uke på tirsdag').isVisible())
    await boble(admin).getByRole('button', { name: 'Stopp' }).click()
    const d = dialog(admin, /Slette gjentakende oppføring/)
    await d.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'g4-stopp')
    await d.getByRole('button', { name: 'OK' }).click()
    await innen(15_000, 'stoppet', async () => forekomster(NAVN.alma).every((x) => x < fra))
    const etter = forekomster(NAVN.alma)
    krev(etter.length === for_.filter((x) => x < fra).length && etter.length > 0, `før ${for_.length}, etter ${etter.length}`)
    return `${etter.length} forekomster står, til ${etter.at(-1)}`
  })

  await gpunkt('G5 «Vis som» kollega: egne serier kan endres, en annens celle bare leses', async () => {
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       select '${sandkasse}', '${id(NAVN.jonas)}', '${TIR}', 'hjemmekontor', (personal.oppsett_for('${sandkasse}', '${TIR}')).versjon`,
    )
    await tilUke(admin, MAN)
    await visSomKollega(admin, NAVN.alma)
    try {
      await tilUke(admin, MAN)
      await apneBoble(admin, NAVN.alma, TIR)
      await innen(10_000, 'egen serie', () => boble(admin).getByRole('button', { name: 'Endre gjentakelsen' }).isVisible())
      await bilde(admin, 'g5-egen')
      await lukkBoble(admin)
      await apneBoble(admin, NAVN.jonas, TIR)
      await vent(500)
      krev((await boble(admin).getByRole('button', { name: 'Gjenta …' }).count()) === 0, '«Gjenta …» for en annen')
      await lukkBoble(admin)
    } finally {
      await avsluttVisSom(admin)
    }
  })

  await gpunkt('G6 smal skjerm med berøring og mørkt tema: arket med gjentakelsen, uten sidelengs rulling', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil, `#/kalender/dag/${TOR}`)
      await mobil.locator(`button[data-mal-person="${id(NAVN.sanna)}"][data-mal-dato="${TOR}"]`).first().tap()
      await innen(5_000, 'arket', () => mobil.locator('[role="dialog"][data-ark]').isVisible())
      await innen(10_000, 'regelen', () => mobil.getByText('Hver uke på torsdag').isVisible().catch(() => false))
      const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(mobil, 'g6-smal-mork')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await mobil.context().close()
    }
  })

  const innholdFra = (navn: string, fra: string) =>
    lokalSql(s, `select string_agg(o.status_id || '/' || coalesce(o.merknad, ''), ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${id(navn)}' and o.serie is not null and o.dato >= '${fra}' and o.dato < '${addDays(fra, 21)}'`)

  await gpunkt('G7 «Endre gjentakelsen» fra en dato: ny status og merknad derfra, de tidligere står', async () => {
    const fra = addDays(TOR, 7)
    await tilUke(admin, addDays(MAN, 7))
    await apneBoble(admin, NAVN.sanna, fra)
    await innen(10_000, 'regelen', () => boble(admin).getByText('Hver uke på torsdag').isVisible())
    await boble(admin).getByRole('button', { name: 'Endre gjentakelsen' }).click()
    const valg = dialog(admin, /Endre gjentakende oppføring/)
    await valg.getByLabel('Denne og alle fremtidige').check()
    await valg.getByRole('button', { name: 'OK' }).click()
    const d = dialog(admin, /^Endre gjentakelsen$/)
    await innen(5_000, 'dialogen', () => d.isVisible())
    await d.getByLabel('Status').selectOption({ label: 'Forskning' })
    await d.getByLabel('Merknad').fill('Prosjekt')
    await bilde(admin, 'g7-endre')
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(15_000, 'endret', async () => statusI(NAVN.sanna, fra) === 'forskning')
    krev(statusI(NAVN.sanna, TOR) === 'hjemmekontor', 'den tidligere forekomsten er endret')
    const etter = innholdFra(NAVN.sanna, fra).split(',')
    krev(etter.length >= 2 && etter.every((x) => x === 'forskning/Prosjekt'), `fra datoen: ${etter.join(',')}`)
  })

  await gpunkt('G8 «Angre» i meldingen gir serien den forrige listen igjen', async () => {
    const fra = addDays(TOR, 7)
    const angre = admin.getByRole('button', { name: 'Angre' }).last()
    await innen(5_000, '«Angre» i meldingen', () => angre.isVisible())
    await angre.click()
    await innen(15_000, 'angret', async () => statusI(NAVN.sanna, fra) === 'hjemmekontor')
    const etter = innholdFra(NAVN.sanna, fra).split(',')
    krev(etter.length >= 2 && etter.every((x) => x === 'hjemmekontor/'), `etter angre: ${etter.join(',')}`)
    krev(unntak(NAVN.sanna).includes(':utelatt'), `den bortvalgte datoen: ${unntak(NAVN.sanna)}`)
  })

  await gpunkt('G9 listen «Gjentakelser»: regelen og den bortvalgte datoen', async () => {
    await tilUke(admin, MAN)
    await admin.getByRole('button', { name: 'Gjentakelser' }).click()
    const d = dialog(admin, /^Gjentakelser$/)
    await innen(10_000, 'listen', () => d.getByText(`${NAVN.sanna}: Hjemmekontor`).isVisible())
    for (const x of await d.locator('details summary').all()) await x.click()
    const tekst = await d.innerText()
    krev(tekst.includes('Hver uke på torsdag'), `regelen: ${tekst}`)
    krev(tekst.includes('valgt bort'), `den bortvalgte: ${tekst}`)
    await bilde(admin, 'g9-liste')
    await d.getByRole('button', { name: /^Lukk/ }).first().click()
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
