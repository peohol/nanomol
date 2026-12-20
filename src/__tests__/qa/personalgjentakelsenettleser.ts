/**
 * Nettleserkontrollen av de gjentakende statusene (#701 A2 og #752,
 * docs/personal-aktiviteter.md §2.3, §9.3–9.4 og §11) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse, der funksjonen `personal-gjentakelser`
 * står på `utprøving` (systemarkitekten `qa-admin`):
 *
 * - G1 feltet «Gjenta» i statusboblen: hver uke, forekomstene i kalenderen og
 *   i databasen til horisonten, og regelen i feltet for en forekomst;
 * - G2 konfliktene før lagring: en opptatt dato vises, ingenting lagres før
 *   «Lagre uten disse datoene», og det som sto der, står;
 * - G3 en ny status for en forekomst spør om omfanget, og «Bare denne dagen»
 *   (forvalget) løsriver den;
 * - G4 Slett med «Denne og alle fremtidige»: tidligere forekomster står;
 * - G5 «Vis som» kollega: egne serier med feltet «Gjenta», en annens celle
 *   bare til lesing uten det;
 * - G6 smal skjerm med berøring og mørkt tema: arket med feltet, Slett spør om
 *   omfanget, og Avbryt endrer ingenting, uten sidelengs rulling;
 * - G7 bare merknaden for «Denne og alle fremtidige»: statusen og takten står,
 *   de tidligere datoene er uendret;
 * - G8 «Angre» i meldingen gir serien den forrige listen igjen;
 * - G9 listen «Gjentakelser» med regelen og den bortvalgte datoen, og «Åpne»
 *   som åpner forekomsten i dagsvisningen;
 * - G10 i månedsvisningen: «Hele gjentakelsen» sletter også den første forekomsten
 *   (den opprinnelige registreringen), og «Angre» gir den tilbake;
 * - G11 «Gjentas ikke» for «Denne og alle fremtidige»: datoen står, de
 *   senere fjernes;
 * - G12 merknaden og så en annen status uten Enter (feltet forlates med
 *   klikket): ett valg med begge, Avbryt endrer ingenting; og «Tilpasset …»
 *   uten datoen statusen står på, kan ikke lagres;
 * - G13 merknaden og så Slett med en ekte konflikt: slettingen vises først
 *   når konflikten er avgjort, både etter Avbryt og etter «Lagre uten disse
 *   datoene», og Avbryt i konflikten lagrer ikke merknaden;
 * - G14 merknaden og så «Gjentas ikke» (feltet forlates når «Gjenta» får
 *   fokus): ett valg som nevner datoen som står, Avbryt endrer ingenting, og
 *   merknaden lagres på datoen som står når serien avsluttes;
 * - G15 fridagene (#1159): «Hver uke» hopper over helligdagen, og med krysset
 *   «Også på fridager» i «Tilpasset …» står gjentakelsen der også.
 *
 * Seriene og registreringene i Sandkasse fra neste uke fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalgjentakelsenettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { erFridag, helligdagMellomArbeidsdager } from '../personal/arbeidsdager'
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
/** Unntakene uten fridagene gjentakelsen hopper over av seg selv (#1159, G15). */
const egneUnntak = (navn: string): string =>
  unntak(navn)
    .split(',')
    .filter((u) => !(u.endsWith(':hoppet_over') && erFridag(u.slice(0, 10))))
    .join(',')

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
/** Feltet «Gjenta» i boblen, og regelen det står på. */
const gjenta = (side: Side) => boble(side).getByRole('combobox', { name: 'Gjenta' })
const valgtRegel = (side: Side): Promise<string> => gjenta(side).evaluate((el: HTMLSelectElement) => el.selectedOptions[0]?.textContent ?? '')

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

  await gpunkt('G1 «Gjenta» i boblen: hver uke til horisonten, og regelen i feltet for en forekomst', async () => {
    await tilUke(admin, MAN)
    await settStatus(admin, NAVN.alma, TIR, 'Hjemmekontor')
    await innen(10_000, 'Hjemmekontor lagret', async () => statusI(NAVN.alma, TIR) === 'hjemmekontor')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.alma, TIR)
    krev((await valgtRegel(admin)) === 'Gjentas ikke', `feltet: ${await valgtRegel(admin)}`)
    krev((await boble(admin).getByRole('button', { name: /^(Gjenta …|Endre gjentakelsen|Stopp)$/ }).count()) === 0, 'de gamle knappene står')
    await bilde(admin, 'g1-boble')
    await gjenta(admin).selectOption({ label: 'Hver uke på tirsdag' })
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.alma).length > 40)
    const n = forekomster(NAVN.alma)
    // Hver tirsdag fra datoen, uten tirsdagene som er helligdager (#1159, G15).
    const ventet: string[] = []
    for (let d = TIR; d <= n.at(-1)!; d = addDays(d, 7)) if (!erFridag(d)) ventet.push(d)
    krev(n.join() === ventet.join(), `ikke hver uke: ${n.slice(0, 4).join(', ')}`)
    krev(n.at(-1)! <= addDays(I_DAG, 366), `forbi horisonten: ${n.at(-1)}`)
    await lukkBoble(admin)
    await tilUke(admin, addDays(MAN, 14))
    await apneBoble(admin, NAVN.alma, addDays(TIR, 14))
    await innen(10_000, 'regelen i feltet', async () => (await valgtRegel(admin)) === 'Hver uke på tirsdag')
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
    await gjenta(admin).selectOption({ label: 'Hver uke på torsdag' })
    const k = dialog(admin, /Noen datoer er opptatt/)
    await innen(10_000, 'konfliktene', () => k.isVisible())
    const tekst = await k.innerText()
    krev(tekst.includes(opptatt.split('-').reverse().join('.')), `datoen står ikke: ${tekst}`)
    krev(forekomster(NAVN.sanna).length === 0, 'noe ble lagret før ja')
    await bilde(admin, 'g2-konflikter')
    await k.getByRole('button', { name: 'Lagre uten disse datoene' }).click()
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.sanna).length > 40)
    krev(statusI(NAVN.sanna, opptatt) === 'ferie', 'den opptatte datoen er endret')
    krev(egneUnntak(NAVN.sanna) === `${opptatt}:utelatt`, `unntakene: ${unntak(NAVN.sanna)}`)
    await innen(5_000, 'konfliktene lukket', async () => (await k.count()) === 0)
    await vent(300)
    await lukkBoble(admin)
    return `${forekomster(NAVN.sanna).length} forekomster, ${opptatt} utelatt`
  })

  await gpunkt('G3 ny status for en forekomst: spør om omfanget, og «Bare denne dagen» løsriver den', async () => {
    const dag = addDays(TIR, 7)
    await tilUke(admin, addDays(MAN, 7))
    await settStatus(admin, NAVN.alma, dag, 'Ferie')
    const d = dialog(admin, /Endre gjentakelse/)
    await innen(10_000, 'omfanget', () => d.isVisible())
    krev(await d.getByLabel(/^Bare denne dagen/).isChecked(), '«Bare denne dagen» er ikke forvalgt')
    krev(statusI(NAVN.alma, dag) === 'hjemmekontor', 'lagret før valget')
    await bilde(admin, 'g3-omfang')
    await d.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(10_000, 'Ferie lagret', async () => statusI(NAVN.alma, dag) === 'ferie')
    await lukkBoble(admin)
    krev(!forekomster(NAVN.alma).includes(dag), 'forekomsten er fortsatt i serien')
    krev(egneUnntak(NAVN.alma) === `${dag}:endret`, `unntakene: ${unntak(NAVN.alma)}`)
    krev(statusI(NAVN.alma, addDays(dag, 7)) === 'hjemmekontor', 'neste uke er endret')
    await apneBoble(admin, NAVN.alma, dag)
    krev((await valgtRegel(admin)) === 'Gjentas ikke', 'den løsrevne viser fortsatt regelen')
    await lukkBoble(admin)
  })

  await gpunkt('G4 Slett med «Denne og alle fremtidige»: tidligere forekomster står', async () => {
    const fra = addDays(TIR, 21)
    const for_ = forekomster(NAVN.alma)
    await tilUke(admin, addDays(MAN, 21))
    await apneBoble(admin, NAVN.alma, fra)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på tirsdag')
    await boble(admin).getByRole('button', { name: 'Slett' }).click()
    const d = dialog(admin, /Slette gjentakelse/)
    await innen(5_000, 'omfanget', () => d.isVisible())
    await d.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'g4-slett')
    await d.getByRole('button', { name: 'Slett', exact: true }).click()
    await innen(15_000, 'slettet', async () => forekomster(NAVN.alma).every((x) => x < fra))
    const etter = forekomster(NAVN.alma)
    krev(etter.length === for_.filter((x) => x < fra).length && etter.length > 0, `før ${for_.length}, etter ${etter.length}`)
    krev(statusI(NAVN.alma, fra) === '', 'datoen står')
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
      // Serien er stoppet i G4, så regelen har en sluttdato.
      await innen(10_000, 'egen serie', async () => (await valgtRegel(admin)).startsWith('Hver uke på tirsdag'))
      await bilde(admin, 'g5-egen')
      await lukkBoble(admin)
      await apneBoble(admin, NAVN.jonas, TIR)
      await vent(500)
      krev((await gjenta(admin).count()) === 0, '«Gjenta» for en annen')
      await lukkBoble(admin)
    } finally {
      await avsluttVisSom(admin)
    }
  })

  await gpunkt('G6 smal skjerm med berøring og mørkt tema: arket med feltet, og Avbryt i Slett endrer ingenting', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil, `#/personal/kalender/dag/${TOR}`)
      await mobil.locator(`button[data-mal-person="${id(NAVN.sanna)}"][data-mal-dato="${TOR}"]`).first().tap()
      const ark = mobil.locator('[role="dialog"][data-ark]')
      await innen(5_000, 'arket', () => ark.isVisible())
      await innen(10_000, 'regelen', async () => (await valgtRegel(mobil)) === 'Hver uke på torsdag')
      const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(mobil, 'g6-smal-mork')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
      const for_ = forekomster(NAVN.sanna)
      await ark.getByRole('button', { name: 'Slett' }).tap()
      const d = dialog(mobil, /Slette gjentakelse/)
      await innen(5_000, 'omfanget', () => d.isVisible())
      await bilde(mobil, 'g6-slett')
      await d.getByRole('button', { name: 'Avbryt' }).tap()
      await innen(5_000, 'lukket', async () => (await d.count()) === 0)
      krev(forekomster(NAVN.sanna).join() === for_.join(), 'Avbryt endret serien')
    } finally {
      await mobil.context().close()
    }
  })

  const innholdFra = (navn: string, fra: string) =>
    lokalSql(s, `select string_agg(o.status_id || '/' || coalesce(o.merknad, ''), ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${id(navn)}' and o.serie is not null and o.dato >= '${fra}' and o.dato < '${addDays(fra, 21)}'`)

  await gpunkt('G7 bare merknaden for «Denne og alle fremtidige»: statusen og takten står', async () => {
    const fra = addDays(TOR, 7)
    const for_ = forekomster(NAVN.sanna)
    await tilUke(admin, addDays(MAN, 7))
    await apneBoble(admin, NAVN.sanna, fra)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på torsdag')
    await boble(admin).getByRole('button', { name: 'Merknad' }).click()
    const felt = boble(admin).getByRole('textbox', { name: 'Merknad' })
    await felt.fill('Prosjekt')
    await felt.press('Enter')
    const valg = dialog(admin, /Endre gjentakelse/)
    await innen(10_000, 'omfanget', () => valg.isVisible())
    await valg.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'g7-merknad')
    await valg.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(15_000, 'endret', async () => innholdFra(NAVN.sanna, fra).startsWith('hjemmekontor/Prosjekt'))
    await lukkBoble(admin)
    krev(innholdFra(NAVN.sanna, TOR).split(',')[0] === 'hjemmekontor/', 'den tidligere forekomsten er endret')
    const etter = innholdFra(NAVN.sanna, fra).split(',')
    krev(etter.length >= 2 && etter.every((x) => x === 'hjemmekontor/Prosjekt'), `fra datoen: ${etter.join(',')}`)
    krev(forekomster(NAVN.sanna).join() === for_.join(), 'datoene er endret')
  })

  await gpunkt('G8 «Angre» i meldingen gir serien den forrige listen igjen', async () => {
    const fra = addDays(TOR, 7)
    const angre = admin.getByRole('button', { name: 'Angre' }).last()
    await innen(5_000, '«Angre» i meldingen', () => angre.isVisible())
    await angre.click()
    await innen(15_000, 'angret', async () => innholdFra(NAVN.sanna, fra).startsWith('hjemmekontor/,'))
    const etter = innholdFra(NAVN.sanna, fra).split(',')
    krev(etter.length >= 2 && etter.every((x) => x === 'hjemmekontor/'), `etter angre: ${etter.join(',')}`)
    krev(unntak(NAVN.sanna).includes(':utelatt'), `den bortvalgte datoen: ${unntak(NAVN.sanna)}`)
  })

  await gpunkt('G9 listen «Gjentakelser»: regelen, den bortvalgte datoen og «Åpne» til forekomsten', async () => {
    await tilUke(admin, MAN)
    await admin.getByRole('button', { name: 'Gjentakelser' }).click()
    const d = dialog(admin, /^Gjentakelser$/)
    await innen(10_000, 'listen', () => d.getByText(`${NAVN.sanna}: Hjemmekontor`).isVisible())
    krev((await d.getByRole('button', { name: /^(Endre|Stopp)$/ }).count()) === 0, 'de gamle knappene står')
    for (const x of await d.locator('details summary').all()) await x.click()
    const tekst = await d.innerText()
    krev(tekst.includes('Hver uke på torsdag'), `regelen: ${tekst}`)
    krev(tekst.includes('valgt bort'), `den bortvalgte: ${tekst}`)
    await bilde(admin, 'g9-liste')
    await d.getByRole('button', { name: new RegExp(`^Åpne ${NAVN.sanna}`) }).first().click()
    await innen(10_000, 'boblen i dagsvisningen', async () => (await d.count()) === 0 && (await valgtRegel(admin).catch(() => '')) === 'Hver uke på torsdag')
    krev((await boble(admin).innerText()).includes(NAVN.sanna), 'boblen gjelder ikke Sanna')
    await bilde(admin, 'g9-apnet')
    await lukkBoble(admin)
  })

  await gpunkt('G10 månedsvisningen: «Hele gjentakelsen» sletter også den første forekomsten, og «Angre» gir den tilbake', async () => {
    await tilUke(admin, MAN)
    await apneBoble(admin, NAVN.jonas, TIR)
    await gjenta(admin).selectOption({ label: 'Hver uke på tirsdag' })
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.jonas).length > 40)
    krev(forekomster(NAVN.jonas)[0] === TIR, 'den opprinnelige registreringen er ikke første forekomst')
    await lukkBoble(admin)
    await admin.keyboard.press('m')
    const dag = addDays(TIR, 7)
    await innen(10_000, 'måneden', () => celle(admin, NAVN.jonas, dag).isVisible())
    await apneBoble(admin, NAVN.jonas, dag)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på tirsdag')
    await boble(admin).getByRole('button', { name: 'Slett' }).click()
    const d = dialog(admin, /Slette gjentakelse/)
    await innen(5_000, 'omfanget', () => d.isVisible())
    const valg = await d.getByRole('radio').evaluateAll((r: HTMLInputElement[]) => r.map((x) => x.labels?.[0]?.textContent?.trim() ?? ''))
    krev(valg.length === 3 && valg[2] === 'Hele gjentakelsen', `valgene: ${valg.join(' | ')}`)
    await d.getByLabel('Hele gjentakelsen').check()
    await bilde(admin, 'g10-hele')
    await d.getByRole('button', { name: 'Slett', exact: true }).click()
    await innen(15_000, 'slettet', async () => statusI(NAVN.jonas, TIR) === '' && forekomster(NAVN.jonas).length === 0)
    const angre = admin.getByRole('button', { name: 'Angre' }).last()
    await innen(5_000, '«Angre» i meldingen', () => angre.isVisible())
    await angre.click()
    await innen(15_000, 'angret', async () => statusI(NAVN.jonas, TIR) === 'hjemmekontor' && forekomster(NAVN.jonas).length > 40)
    return `${forekomster(NAVN.jonas).length} forekomster tilbake fra ${TIR}`
  })

  await gpunkt('G11 «Gjentas ikke» for «Denne og alle fremtidige»: datoen står, de senere fjernes', async () => {
    const fra = addDays(TIR, 14)
    await tilUke(admin, addDays(MAN, 14))
    await apneBoble(admin, NAVN.jonas, fra)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på tirsdag')
    await gjenta(admin).selectOption({ label: 'Gjentas ikke' })
    const d = dialog(admin, /Endre gjentakelse/)
    await innen(5_000, 'omfanget', () => d.isVisible())
    krev((await d.getByLabel(/^Bare denne dagen/).count()) === 0, '«Bare denne dagen» for en regel')
    await d.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'g11-gjentas-ikke')
    await d.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(15_000, 'avsluttet', async () => forekomster(NAVN.jonas).at(-1) === fra)
    krev(statusI(NAVN.jonas, addDays(fra, 7)) === '', 'neste uke står')
    krev(forekomster(NAVN.jonas).join() === [TIR, addDays(TIR, 7), fra].join(), `forekomstene: ${forekomster(NAVN.jonas).join()}`)
    await lukkBoble(admin)
  })

  await gpunkt('G12 merknad og så en status uten Enter: ett valg, Avbryt endrer ingenting; en regel må ta med datoen', async () => {
    const dag = addDays(TOR, 21)
    const merknadI = () => lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${dag}'`)
    const skriv = async (tekst: string) => {
      await apneBoble(admin, NAVN.sanna, dag)
      await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på torsdag')
      const felt = boble(admin).getByRole('textbox', { name: 'Merknad' })
      if (!(await felt.isVisible())) await boble(admin).getByRole('button', { name: 'Merknad' }).click()
      await felt.fill(tekst)
      // Feltet forlates med et klikk på en annen status, uten Enter.
      await boble(admin).getByRole('button', { name: 'Forskning', exact: true }).click()
      const d = dialog(admin, /Endre gjentakelse/)
      await innen(10_000, 'omfanget', () => d.isVisible())
      await vent(500)
      krev((await admin.getByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ }).count()) === 1, 'mer enn ett valg')
      return d
    }
    await tilUke(admin, addDays(MAN, 21))
    let d = await skriv('Blur')
    await d.getByRole('button', { name: 'Avbryt' }).click()
    await innen(5_000, 'lukket', async () => (await d.count()) === 0)
    await vent(500)
    krev(statusI(NAVN.sanna, dag) === 'hjemmekontor' && merknadI() === '', `Avbryt lagret: ${statusI(NAVN.sanna, dag)}/${merknadI()}`)
    await lukkBoble(admin).catch(() => {})
    d = await skriv('Blur')
    await d.getByLabel('Denne og alle fremtidige').check()
    await bilde(admin, 'g12-merknad-og-status')
    await d.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(15_000, 'begge lagret', async () => innholdFra(NAVN.sanna, dag).startsWith('forskning/Blur,forskning/Blur'))
    krev(innholdFra(NAVN.sanna, addDays(TOR, 7)).startsWith('hjemmekontor/,forskning/Blur'), `før datoen: ${innholdFra(NAVN.sanna, addDays(TOR, 7))}`)
    await lukkBoble(admin).catch(() => {})
    // «Tilpasset …» uten torsdagen kan ikke lagres for en status.
    await apneBoble(admin, NAVN.sanna, dag)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === 'Hver uke på torsdag')
    await gjenta(admin).selectOption({ label: 'Tilpasset …' })
    const t = dialog(admin, /Tilpasset gjentakelse/)
    await innen(5_000, 'dialogen', () => t.isVisible())
    await t.getByRole('button', { name: 'fredag' }).click()
    await t.getByRole('button', { name: 'torsdag' }).click()
    await innen(5_000, 'feilen', async () => (await t.getByRole('alert').innerText()).startsWith('Regelen må ta med'))
    krev(await t.getByRole('button', { name: 'Ferdig' }).isDisabled(), '«Ferdig» kan trykkes')
    await bilde(admin, 'g12-regel-uten-datoen')
    await t.getByRole('button', { name: 'Avbryt' }).click()
    await lukkBoble(admin).catch(() => {})
  })

  await gpunkt('G13 merknad og så Slett med en ekte konflikt: slettingen venter til konflikten er avgjort (Avbryt og «Lagre uten disse datoene»)', async () => {
    const dag = addDays(TOR, 7)
    const opptatt = addDays(TOR, 14)
    // Den opptatte datoen ble hoppet over: en vanlig endring vurderer den på nytt, og den er fortsatt opptatt.
    sql(`update personal.statusserieunntak u set art = 'hoppet_over' from personal.statusserier x where x.id = u.serie_id and x.medarbeider_id = '${id(NAVN.sanna)}' and u.dato = '${opptatt}'`)
    const merknadI = () => lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${dag}'`)
    const antall = (navn: RegExp) => admin.getByRole('dialog', { name: navn }).count()
    async function merknadOgSlett(tekst: string) {
      await apneBoble(admin, NAVN.sanna, dag)
      await innen(10_000, 'regelen', async () => (await valgtRegel(admin)).startsWith('Hver uke på torsdag'))
      const felt = boble(admin).getByRole('textbox', { name: 'Merknad' })
      if (!(await felt.isVisible())) await boble(admin).getByRole('button', { name: 'Merknad' }).click()
      await felt.fill(tekst)
      await boble(admin).getByRole('button', { name: 'Slett' }).click()
      const d = dialog(admin, /Endre gjentakelse/)
      await innen(10_000, 'valget for merknaden', () => d.isVisible())
      krev((await antall(/Slette gjentakelse/)) === 0, 'slettingen vises før merknaden er avgjort')
      await d.getByLabel('Denne og alle fremtidige').check()
      await d.getByRole('button', { name: 'Lagre', exact: true }).click()
      const k = dialog(admin, /Noen datoer er opptatt/)
      await innen(10_000, 'konflikten', () => k.isVisible())
      await vent(500)
      krev((await antall(/Slette gjentakelse/)) === 0, 'slettingen vises over konflikten')
      return k
    }
    await tilUke(admin, addDays(MAN, 7))
    let k = await merknadOgSlett('Konflikt')
    await bilde(admin, 'g13-konflikt')
    await k.getByRole('button', { name: 'Avbryt' }).click()
    let sl = dialog(admin, /Slette gjentakelse/)
    await innen(10_000, 'slettingen etter Avbryt', () => sl.isVisible())
    krev(merknadI() === '', `merknaden ble lagret: ${merknadI()}`)
    await sl.getByRole('button', { name: 'Avbryt' }).click()
    await innen(5_000, 'lukket', async () => (await antall(/(Endre|Slette|Flytte) gjentakelse/)) === 0)
    krev(statusI(NAVN.sanna, dag) === 'hjemmekontor', 'Avbryt slettet datoen')
    await lukkBoble(admin).catch(() => {})
    k = await merknadOgSlett('Konflikt')
    await k.getByRole('button', { name: 'Lagre uten disse datoene' }).click()
    sl = dialog(admin, /Slette gjentakelse/)
    await innen(15_000, 'slettingen etter lagringen', () => sl.isVisible())
    krev(merknadI() === 'Konflikt', `merknaden: ${merknadI()}`)
    krev(statusI(NAVN.sanna, opptatt) === 'ferie', 'den opptatte datoen er endret')
    await bilde(admin, 'g13-sletting-etterpa')
    await sl.getByRole('button', { name: 'Avbryt' }).click()
    await innen(5_000, 'lukket', async () => (await antall(/(Endre|Slette|Flytte) gjentakelse/)) === 0)
    krev(statusI(NAVN.sanna, dag) === 'hjemmekontor', 'Avbryt slettet datoen')
    await lukkBoble(admin).catch(() => {})
  })

  await gpunkt('G14 merknad og så «Gjentas ikke»: ett valg, Avbryt endrer ingenting, og merknaden står på datoen som står', async () => {
    const dag = addDays(TOR, 28)
    const merknadI = () => lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${dag}'`)
    const for_ = merknadI()
    const skriv = async (tekst: string) => {
      await apneBoble(admin, NAVN.sanna, dag)
      await innen(10_000, 'regelen', async () => (await valgtRegel(admin)).startsWith('Hver uke på torsdag'))
      const felt = boble(admin).getByRole('textbox', { name: 'Merknad' })
      if (!(await felt.isVisible())) await boble(admin).getByRole('button', { name: 'Merknad' }).click()
      await felt.fill(tekst)
      // Feltet forlates når «Gjenta» får fokus (blur), og så velges «Gjentas ikke».
      await gjenta(admin).focus()
      await gjenta(admin).selectOption({ label: 'Gjentas ikke' })
      const d = dialog(admin, /Endre gjentakelse/)
      await innen(10_000, 'omfanget', () => d.isVisible())
      await vent(500)
      krev((await admin.getByRole('dialog', { name: /(Endre|Slette|Flytte) gjentakelse/ }).count()) === 1, 'mer enn ett valg')
      krev((await d.getByLabel(/^Bare denne dagen/).count()) === 0, '«Bare denne dagen» for «Gjentas ikke»')
      return d
    }
    await tilUke(admin, addDays(MAN, 28))
    let d = await skriv('Siste')
    await d.getByLabel('Hele gjentakelsen').check()
    await innen(5_000, 'teksten for hele serien', async () => (await d.innerText()).includes('med endringen, og alle senere datoer fjernes'))
    await bilde(admin, 'g14-hele-serien')
    await d.getByRole('button', { name: 'Avbryt' }).click()
    await innen(5_000, 'lukket', async () => (await d.count()) === 0)
    await vent(500)
    krev(merknadI() === for_ && forekomster(NAVN.sanna, dag).length > 10, `Avbryt lagret: ${merknadI()}/${forekomster(NAVN.sanna, dag).length}`)
    await lukkBoble(admin).catch(() => {})
    d = await skriv('Siste')
    await d.getByLabel('Denne og alle fremtidige').check()
    krev((await d.innerText()).includes('med endringen'), `teksten: ${await d.innerText()}`)
    await bilde(admin, 'g14-denne-og-fremtidige')
    await d.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(15_000, 'avsluttet', async () => forekomster(NAVN.sanna).at(-1) === dag)
    krev(merknadI() === 'Siste', `merknaden: ${merknadI()}`)
    krev(lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${addDays(dag, -7)}'`) === for_, 'uka før er endret')
    await lukkBoble(admin).catch(() => {})
  })

  await gpunkt('G15 fridagene: «Hver uke» hopper over helligdagen, og «Også på fridager» tar den med', async () => {
    // Fra ukedagen uka før en helligdag, så gjentakelsen treffer den.
    const fri = helligdagMellomArbeidsdager(MAN, 7)
    const dag = addDays(fri, -7)
    const ukedag = new Intl.DateTimeFormat('nb-NO', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${dag}T12:00:00Z`))
    rydd()
    await admin.reload()
    await tilUke(admin, startOfWeek(dag))
    await settStatus(admin, NAVN.sanna, dag, 'Hjemmekontor')
    await lukkBoble(admin).catch(() => {})
    await apneBoble(admin, NAVN.sanna, dag)
    await gjenta(admin).selectOption({ label: `Hver uke på ${ukedag}` })
    await innen(15_000, 'forekomstene', async () => forekomster(NAVN.sanna, dag).length > 20)
    krev(!forekomster(NAVN.sanna, dag).includes(fri), `står på helligdagen ${fri}`)
    krev(forekomster(NAVN.sanna, dag).includes(addDays(fri, 7)), `mangler uka etter ${fri}`)
    krev(unntak(NAVN.sanna).split(',').includes(`${fri}:hoppet_over`), `unntakene: ${unntak(NAVN.sanna)}`)
    krev((await admin.getByRole('dialog', { name: /Konflikt|opptatt/i }).count()) === 0, 'helligdagen ble en konflikt')
    await lukkBoble(admin).catch(() => {})
    // Krysset står av for en vanlig ukedag, og forhåndsvisningen har ikke helligdagen.
    await apneBoble(admin, NAVN.sanna, dag)
    await innen(10_000, 'regelen', async () => (await valgtRegel(admin)) === `Hver uke på ${ukedag}`)
    await gjenta(admin).selectOption({ label: 'Tilpasset …' })
    const t = dialog(admin, /Tilpasset gjentakelse/)
    await innen(5_000, 'dialogen', () => t.isVisible())
    const kryss = t.getByRole('checkbox', { name: 'Også på fridager' })
    krev(!(await kryss.isChecked()), 'krysset står på fra starten')
    await bilde(admin, 'g15-uten-fridager')
    await kryss.check()
    await bilde(admin, 'g15-med-fridager')
    await t.getByRole('button', { name: 'Ferdig' }).click()
    const omfang = dialog(admin, /Endre gjentakelse/)
    await innen(10_000, 'omfanget eller lagret', async () => (await omfang.isVisible()) || forekomster(NAVN.sanna, dag).includes(fri))
    if (await omfang.isVisible()) {
      await omfang.getByLabel('Hele gjentakelsen').check()
      await omfang.getByRole('button', { name: 'Lagre', exact: true }).click()
    }
    await innen(15_000, 'helligdagen er med', async () => forekomster(NAVN.sanna, dag).includes(fri))
    krev(!unntak(NAVN.sanna).includes(fri), `unntaket står: ${unntak(NAVN.sanna)}`)
    await lukkBoble(admin).catch(() => {})
    await apneBoble(admin, NAVN.sanna, dag)
    await innen(10_000, 'regelen med fridagene', async () => (await valgtRegel(admin)).includes('også på fridager'))
    await bilde(admin, 'g15-regelen')
    await lukkBoble(admin).catch(() => {})
    return `${ukedag} ${dag}, helligdagen ${fri}`
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
