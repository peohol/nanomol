/**
 * Nettleserkontrollen av fraværsperiodene og de sammenhengende statusene
 * (#843, docs/personal-aktiviteter.md §14; A-PER-01–03) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse (systemarkitekten `qa-admin`, lokal
 * administrator der):
 *
 * - P1 en ny periode i statusboblen: «Periode» ved «Fraværende», Ferie fra i
 *   dag til og med en dato, og Borte fra neste mandag på ubestemt tid;
 * - P2 uka: Borte som én pille med «Inntil videre» under «Borte hele uken»,
 *   Ønske om fri stiplet og ikke flyttet;
 * - P3 en dag i perioden: datoene i boblen, en annen status spør, «bare denne
 *   dagen» gir et unntak, og «Fjern unntak» gir dagen perioden igjen;
 * - P4 «Avslutt det planlagte fraværet f.o.m. denne dagen»;
 * - P5 omgjøringen: like registreringer mandag–fredag og mandagen etter blir
 *   én periode over helgen, og «Hver dag» blir en periode med beskjed;
 * - P6 dagen og forsiden viser når fraværet slutter;
 * - P7 måneden med ikoner og antall, og navnene ved et trykk;
 * - P8 året med pillene og sluttdatoen ved kanten;
 * - P9 smal skjerm: uka og boblen med periodevalgene.
 *
 * Seriene og registreringene i Sandkasse fra i dag fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalfravaersperiodenettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, kjorMigrasjonsblokk, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
// Sandkasse fantes ikke da migrasjonene ble kjørt: periodene og fridagsregelen nå.
kjorMigrasjonsblokk(s, 'personal_fravaersperioder', 'fravaersperioder')

const { sql, id, statusI, celle, boble, tilKalenderen, settStatus, lukkBoble } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const UKE = Array.from({ length: 7 }, (_, i) => addDays(MAN, i))
const [, , ONS, TOR, FRE] = UKE as [string, string, string, string, string]
const FERIESLUTT = addDays(I_DAG, 5)
const NAVN = { alma: 'Alma Berg', jonas: 'Jonas Vik', emil: 'Emil Østby', tobias: 'Tobias Lunde', ida: 'Ida Strand' }

function rydd() {
  sql(`delete from personal.statusserier where fagmiljo_id = '${sandkasse}'; delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${I_DAG}'`)
  glemVisSom(s, adminId)
}
rydd()
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, neste uke fra ${MAN}`)
krev(lokalSql(s, `select (personal.gjeldende_oppsett('${sandkasse}')).regler ->> 'periodsBridgeDaysOff'`) === 'true', 'Sandkasse har ikke fridagsregelen')

/** Seriene til medarbeideren som `fra..til|status` (til tom uten slutt). */
const perioder = (navn: string): string =>
  lokalSql(
    s,
    `select coalesce(string_agg(d.fra || '..' || coalesce(d.til::text, '') || '|' || d.status_id, ',' order by d.fra), '') from personal.statusseriedeler d join personal.statusserier x on x.id = d.serie_id where x.medarbeider_id = '${id(navn)}'`,
  )

async function tilVisning(side: Side, tast: string, dag: string) {
  await tilKalenderen(side, `#/kalender/dag/${dag}`)
  // «å» sendes ikke som hurtigtast av Playwright; året velges i visningsvelgeren.
  if (tast === 'å') await side.getByText('År', { exact: true }).first().click()
  else if (tast !== 'd') await side.keyboard.press(tast)
  await vent(400)
}
async function apneBoble(side: Side, navn: string, dag: string) {
  await celle(side, navn, dag).click()
  await innen(5_000, 'statusboblen', () => boble(side).isVisible())
}
/** Begge merkene i bryteren «Denne dagen | Periode» står på én linje, hele (ikke klippet eller brutt). */
async function bryterenLesbar(side: Side) {
  const merker = boble(side).locator('.statusvalg__hode .trinnbryter__valg')
  const maal: { h: number; sw: number; cw: number }[] = await merker.evaluateAll((els: HTMLElement[]) => els.map((el) => ({ h: el.getBoundingClientRect().height, sw: el.scrollWidth, cw: el.clientWidth })))
  krev(maal.length === 2 && maal.every((m) => m.sw <= m.cw + 1 && m.h < 40), `bryteren: ${JSON.stringify(maal)}`)
}
const tilPeriode = (side: Side) => boble(side).locator('.trinnbryter', { has: side.getByRole('slider', { name: 'Fravær', exact: true }) }).locator('.trinnbryter__valg', { hasText: 'Periode' }).click()
const periodegruppe = (side: Side) => boble(side).getByRole('group', { name: 'Periode' })
const meldinger = (side: Side): Promise<string[]> => side.locator('.kmelding').allInnerTexts()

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
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1400 } })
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

  await gpunkt('P1 ny periode: Ferie fra i dag til en dato, og Borte fra neste mandag på ubestemt tid', async () => {
    await tilVisning(admin, 'd', I_DAG)
    await apneBoble(admin, NAVN.jonas, I_DAG)
    await bryterenLesbar(admin)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(FERIESLUTT)
    await bilde(admin, 'p1-ny-periode-ferie')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'Ferie-perioden i databasen', async () => perioder(NAVN.jonas) === `${I_DAG}..${FERIESLUTT}|ferie`)
    await lukkBoble(admin)

    await tilVisning(admin, 'u', MAN)
    await apneBoble(admin, NAVN.alma, MAN)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Borte', exact: true }).click()
    await periodegruppe(admin).getByLabel('Ubestemt tid').check()
    krev((await periodegruppe(admin).getByLabel('Til og med').count()) === 0, 'Til står med «Ubestemt tid»')
    await bilde(admin, 'p1-ny-periode-borte-ubestemt')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'Borte-perioden i databasen', async () => perioder(NAVN.alma) === `${MAN}..|borte`)
    await lukkBoble(admin)

    // Emil ønsker fri hele neste uke.
    await apneBoble(admin, NAVN.emil, MAN)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Ønske om fri', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(addDays(MAN, 6))
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'ønsket i databasen', async () => perioder(NAVN.emil) === `${MAN}..${addDays(MAN, 6)}|onske-fri`)
    await lukkBoble(admin)
    return (await meldinger(admin)).join(' / ')
  })

  await gpunkt('P2 uka: én pille med «Inntil videre» under «Borte hele uken», ønsket stiplet og ikke flyttet', async () => {
    await tilVisning(admin, 'u', MAN)
    await innen(10_000, 'pillen', () => celle(admin, NAVN.alma, MAN).locator('.pille__merke').isVisible())
    const skille = admin.locator('tr.rutenett__skille')
    krev((await skille.innerText()).trim() === 'Borte hele uken', 'overskriften «Borte hele uken» mangler')
    const etter: string[] = await admin.locator('tr.rutenett__skille ~ tr th.radhode').allInnerTexts()
    krev(etter.some((t) => t.includes('Alma')) && !etter.some((t) => t.includes('Emil')), `under «Borte hele uken»: ${etter.join(', ')}`)
    const merke = (await celle(admin, NAVN.alma, MAN).locator('.pille__merke').innerText()).replace(/\s+/g, ' ')
    krev(/Borte/.test(merke) && /Inntil videre/.test(merke), `pillen: ${merke}`)
    krev((await admin.locator(`tr:has(button[data-mal-person="${id(NAVN.alma)}"]) .pille__merke`).count()) === 1, 'flere piller for Alma')
    await skille.scrollIntoViewIfNeeded()
    await bilde(admin, 'p2-uka-piller-borte-hele-uken')
    return merke
  })

  await gpunkt('P3 en dag i perioden: datoene, en annen status spør, unntaket og «Fjern unntak»', async () => {
    await apneBoble(admin, NAVN.alma, ONS)
    await innen(10_000, 'periodevalgene', () => periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).isVisible())
    krev((await periodegruppe(admin).getByLabel('Fra').inputValue()) === MAN, 'Fra er ikke periodens start')
    await bilde(admin, 'p3-dag-i-perioden')
    await boble(admin).getByRole('button', { name: 'Hjemmekontor', exact: true }).click()
    const d = admin.getByRole('dialog', { name: 'Planlagt fravær' })
    await innen(5_000, 'spørsmålet', () => d.isVisible())
    const tekst = (await d.innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes('Dagen inngår i en periode med planlagt fravær') && tekst.includes('Hva vil du gjøre?'), `teksten: ${tekst}`)
    await bilde(admin, 'p3-sporsmal-annen-status')
    await d.getByRole('button', { name: /Sett statusen bare denne dagen/ }).click()
    await innen(10_000, 'Hjemmekontor onsdag', async () => statusI(NAVN.alma, ONS) === 'hjemmekontor')
    krev(perioder(NAVN.alma) === `${MAN}..|borte`, `perioden endret: ${perioder(NAVN.alma)}`)
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.alma, ONS)
    const fjern = boble(admin).getByRole('button', { name: 'Fjern unntak' })
    await innen(10_000, '«Fjern unntak»', () => fjern.isVisible())
    await bilde(admin, 'p3-unntak')
    await fjern.click()
    await innen(10_000, 'Borte onsdag igjen', async () => statusI(NAVN.alma, ONS) === 'borte')
    // Dagen er knyttet til perioden igjen, uten unntak.
    const iSerien = () => lokalSql(s, `select (serie is not null) || '|' || (select count(*) from personal.statusserieunntak u where u.serie_id = o.serie or u.dato = '${ONS}') from personal.oppforinger o where medarbeider_id = '${id(NAVN.alma)}' and dato = '${ONS}'`)
    await innen(10_000, `onsdag i perioden (${iSerien()})`, async () => iSerien() === 'true|0')
    await lukkBoble(admin)
    return tekst
  })

  await gpunkt('P4 avslutt fraværet fra torsdag', async () => {
    await apneBoble(admin, NAVN.alma, TOR)
    await boble(admin).getByRole('button', { name: 'Avslutt det planlagte fraværet f.o.m. denne dagen' }).click()
    await innen(10_000, 'perioden slutter onsdag', async () => perioder(NAVN.alma) === `${MAN}..${ONS}|borte`)
    krev(statusI(NAVN.alma, TOR) === '' && statusI(NAVN.alma, FRE) === '', 'torsdag eller fredag har fortsatt status')
    await lukkBoble(admin)
    await bilde(admin, 'p4-avsluttet')
    return (await meldinger(admin)).join(' / ')
  })

  await gpunkt('P5 omgjøringen over helgen, og «Hver dag» som blir en periode med beskjed', async () => {
    // Samme uke som Jonas' ferie slutter, så måneden har to med Ferie den mandagen (P7).
    const neste = MAN
    const dager = [0, 1, 2, 3, 4, 7].map((i) => addDays(neste, i))
    await tilVisning(admin, 'u', neste)
    for (const d of dager.slice(0, 5)) {
      await settStatus(admin, NAVN.tobias, d, 'Ferie')
      await innen(10_000, `Ferie ${d}`, async () => statusI(NAVN.tobias, d) === 'ferie')
      await lukkBoble(admin)
    }
    await tilVisning(admin, 'u', dager[5]!)
    await settStatus(admin, NAVN.tobias, dager[5]!, 'Ferie')
    await innen(10_000, `Ferie ${dager[5]}`, async () => statusI(NAVN.tobias, dager[5]!) === 'ferie')
    await lukkBoble(admin)
    const n = lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', 'QA', true); select personal.gjor_om_til_perioder('${sandkasse}'); commit;`)
      .split('\n')
      .find((l) => /^\d+$/.test(l))
    krev(perioder(NAVN.tobias) === `${neste}..${dager[5]}|ferie`, `perioden: ${perioder(NAVN.tobias)} (${n})`)
    krev(statusI(NAVN.tobias, addDays(neste, 5)) === 'ferie', 'lørdagen er ikke med i perioden')
    await tilVisning(admin, 'u', neste)
    await celle(admin, NAVN.tobias, neste).scrollIntoViewIfNeeded()
    await bilde(admin, 'p5-omgjort-over-helgen')

    const ida = addDays(MAN, 21)
    await tilVisning(admin, 'u', ida)
    await settStatus(admin, NAVN.ida, ida, 'Borte')
    await innen(10_000, 'Borte for Ida', async () => statusI(NAVN.ida, ida) === 'borte')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.ida, ida)
    await boble(admin).getByRole('combobox', { name: 'Gjenta' }).selectOption({ label: 'Hver dag' })
    await innen(10_000, 'beskjeden', async () => (await meldinger(admin)).some((m) => /gjort om automatisk til en periode/.test(m)))
    await innen(10_000, 'Idas periode', async () => perioder(NAVN.ida) === `${ida}..|borte`)
    await bilde(admin, 'p5-hver-dag-blir-periode')
    await lukkBoble(admin)
    return (await meldinger(admin)).find((m) => /gjort om/.test(m))
  })

  await gpunkt('P6 dagen og forsiden viser når fraværet slutter', async () => {
    await tilVisning(admin, 'd', I_DAG)
    const rad = await celle(admin, NAVN.jonas, I_DAG).innerText()
    krev(/t\.o\.m\./.test(rad), `dagen: ${rad}`)
    await bilde(admin, 'p6-dagen')
    await admin.goto(`${miljo.url}/#/`)
    const forside = async () => ((await admin.locator('body').innerText()) as string).replace(/\s+/g, ' ')
    await innen(20_000, 'forsiden med Ferie', async () => /Ferie t\.o\.m\. /.test(await forside()))
    const tekst = (await forside()).match(/Ferie t\.o\.m\. [^A-ZÆØÅ]*/)?.[0]
    krev(/neste uke|i morgen|mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag/.test(tekst ?? ''), `forsiden er ikke relativ: ${tekst}`)
    await bilde(admin, 'p6-forsiden')
    return `dagen: ${rad.replace(/\s+/g, ' ')}; forsiden: ${tekst}`
  })

  await gpunkt('P7 måneden: ikoner med antall, og navnene ved et trykk', async () => {
    await tilVisning(admin, 'm', MAN)
    const dag = admin.locator(`.maned__dag[data-mal-dato="${MAN}"]`)
    await innen(10_000, 'klyngene', async () => (await dag.locator('.mklynge').count()) > 0)
    const grupper: string[] = await dag.locator('.maned__gruppenavn').allInnerTexts()
    krev(grupper.includes('Fraværende'), `gruppene: ${grupper.join(', ')}`)
    await bilde(admin, 'p7-maneden')
    const ferie = dag.locator('.mklynge[data-hint^="Ferie"]').first()
    krev((await ferie.locator('.mklynge__antall').innerText()) === '2', 'Ferie står ikke med 2')
    await ferie.click()
    const navn = admin.locator('.mklynge__boble')
    await innen(5_000, 'navnene', () => navn.isVisible())
    await bilde(admin, 'p7-maneden-navn')
    await navn.getByRole('button', { name: /Tobias/ }).click()
    await innen(5_000, 'statusboblen for Tobias', () => boble(admin).getByRole('group', { name: 'Periode' }).isVisible())
    await bilde(admin, 'p7-maneden-boble')
    await lukkBoble(admin)
    return grupper.join(', ')
  })

  await gpunkt('P8 året: pillene og sluttdatoen ved kanten', async () => {
    await tilVisning(admin, 'å', MAN)
    await innen(10_000, 'pillene i året', async () => (await admin.locator('.pille__merke').count()) > 0)
    await bilde(admin, 'p8-aret')
  })

  await gpunkt('P9 smal skjerm: uka og periodevalgene', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    gjeldende = mobil
    await tilVisning(mobil, 'u', MAN)
    await innen(10_000, 'uka', () => celle(mobil, NAVN.emil, MAN).isVisible())
    await bilde(mobil, 'p9-mobil-uka')
    await celle(mobil, NAVN.jonas, I_DAG).click().catch(async () => {
      await tilVisning(mobil, 'd', I_DAG)
      await celle(mobil, NAVN.jonas, I_DAG).click()
    })
    await innen(10_000, 'periodevalgene', () => boble(mobil).getByRole('group', { name: 'Periode' }).isVisible())
    await bryterenLesbar(mobil)
    await bilde(mobil, 'p9-mobil-boble')
    krev((await mobil.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, 'siden ruller sidelengs')
    gjeldende = admin
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
