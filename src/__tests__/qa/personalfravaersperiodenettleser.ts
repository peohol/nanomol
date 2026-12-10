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
 * - P9 smal skjerm: uka og boblen med periodevalgene;
 * - P10 (#849) pillen er én flate uten skillelinjer, og slutten står til høyre
 *   for pilspissen, aldri oppå navnet eller pilen, og bare når den ikke synes;
 * - P11 (#849) like registreringer før i dag blir én periode med helgene;
 * - P12 (#849) Opplæring som periode over to uker: ett forløp og én pille over
 *   helgen, der helgen ikke får statusen;
 * - P13 (#849) dra og slipp av en dag i en periode i dagsvisningen: dagen
 *   flyttes alene og blir et unntak fra perioden;
 * - P14 (#851) Ferie mandag–fredag annenhver uke: én pille per blokk, ingen
 *   Ferie uka imellom, og «Fjern bare denne perioden» tar bort én blokk;
 * - P15 (#864) Borte inntil videre med ny Fra beholder den åpne slutten, og
 *   «Ubestemt tid» gjør en endelig periode til en periode inntil videre;
 * - P16 (#864) «Avslutt gjentakelsen f.o.m. denne perioden» fjerner blokken og
 *   alle senere blokker;
 * - P17 (#864) overtakelse: fokuset står på tittelen for hvert trinn, og ett
 *   Enter tar ingen vakter.
 *
 * `QA_PUNKTER=P15,P16` kjører bare de punktene (hvert punkt står for seg).
 *
 * Seriene og registreringene i Sandkasse fra i dag fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalfravaersperiodenettleser.ts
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

const { sql, id, statusI, celle, boble, tilKalenderen, settStatus, lukkBoble } = kalenderhjelp(s, sandkasse, () => miljo.url)
// Sandkasse fantes ikke da migrasjonene ble kjørt: fridagsregelen og Borte på ubestemt tid nå, som
// migrasjonene gir OUS Klinisk farmakologi (#843, og `indefinite` fra #861 i stedet for `period`).
sql(
  `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
  select g.fagmiljo_id, g.versjon + 1, greatest(personal.i_dag(g.fagmiljo_id), g.gjelder_fra), g.tidssone, g.arbeidsaar_start, g.skjul_helg, n.regler
  from personal.gjeldende_oppsett('${sandkasse}') g
  cross join lateral (select jsonb_set(g.regler || '{"periodsBridgeDaysOff": true}', '{statuses}', (
    select jsonb_agg(case when x.s ->> 'id' = 'borte' then (x.s - 'period') || '{"indefinite": true}' else x.s - 'period' end order by x.n)
    from jsonb_array_elements(g.regler -> 'statuses') with ordinality x (s, n))) as regler) n
  where n.regler is distinct from g.regler`,
)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const UKE = Array.from({ length: 7 }, (_, i) => addDays(MAN, i))
const [, , ONS, TOR, FRE] = UKE as [string, string, string, string, string]
const FERIESLUTT = addDays(I_DAG, 5)
const NAVN = { alma: 'Alma Berg', jonas: 'Jonas Vik', emil: 'Emil Østby', tobias: 'Tobias Lunde', ida: 'Ida Strand', noor: 'Noor Aasen', henrik: 'Henrik Dahl', sanna: 'Sanna Myhre', maja: 'Maja Holte' }

function rydd() {
  sql(`delete from personal.statusserier where fagmiljo_id = '${sandkasse}'; delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(I_DAG, -70)}'`)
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
  if (tast === 'å') await side.getByText(/^Å(r)?$/).first().click()
  else if (tast !== 'd') await side.keyboard.press(tast)
  await vent(400)
}
async function apneBoble(side: Side, navn: string, dag: string) {
  await celle(side, navn, dag).click()
  await innen(5_000, 'statusboblen', () => boble(side).isVisible())
}
/** Begge merkene i bryteren «Denne dagen | Periode» står på én linje, hele (ikke klippet eller brutt). */
async function bryterenLesbar(side: Side) {
  const merker = boble(side).locator('.statusboble__varighet .trinnbryter__valg')
  const maal: { h: number; sw: number; cw: number }[] = await merker.evaluateAll((els: HTMLElement[]) => els.map((el) => ({ h: el.getBoundingClientRect().height, sw: el.scrollWidth, cw: el.clientWidth })))
  krev(maal.length === 2 && maal.every((m) => m.sw <= m.cw + 1 && m.h < 40), `bryteren: ${JSON.stringify(maal)}`)
}
const tilPeriode = (side: Side) => boble(side).locator('.trinnbryter', { has: side.getByRole('slider', { name: 'Varighet', exact: true }) }).locator('.trinnbryter__valg', { hasText: 'Periode' }).click()
/** «Denne dagen»: statusvalgene for dagen (en dag i en periode åpner i «Periode», #864). */
const tilDag = (side: Side) => boble(side).locator('.trinnbryter', { has: side.getByRole('slider', { name: 'Varighet', exact: true }) }).locator('.trinnbryter__valg', { hasText: 'Denne dagen' }).click()
const pillene = (side: Side, navn: string) => side.locator(`tr:has(button[data-mal-person="${id(navn)}"]) .statuspille`)
/**
 * Pillen i raden er én flate (#849): cellene den spenner over har ingen synlige skillelinjer, og
 * navnet, pilen og slutten (når den står) ligger etter hverandre uten å overlappe, innenfor pillen
 * og innenfor den synlige delen av rammen.
 */
async function pillenHel(side: Side, navn: string) {
  const maal = await side.locator(`tr:has(button[data-mal-person="${id(navn)}"])`).evaluate((tr: HTMLElement) => {
    const pille = tr.querySelector('.statuspille') as HTMLElement
    const bunn = pille.getBoundingClientRect().bottom
    const boks = (sel: string) => {
      const el = pille.querySelector(sel) as HTMLElement | null
      if (!el || getComputedStyle(el).display === 'none') return null
      const r = el.getBoundingClientRect()
      // Et merke som har falt ned på neste linje, er skjult av pillen.
      return r.top >= bunn - 1 ? null : { l: r.left, r: r.right }
    }
    const linjer = [...tr.querySelectorAll('td.pille-hoyre')].map((td) => getComputedStyle(td).borderRightColor)
    const p = pille.getBoundingClientRect()
    const ramme = (tr.closest('[data-rull]') as HTMLElement).getBoundingClientRect()
    return { navn: boks('.statuspille__navn'), pil: boks('.statuspille__pil'), slutt: boks('.statuspille__slutt'), linjer, p: { l: p.left, r: p.right }, kant: Math.min(p.right, ramme.right) }
  })
  krev(maal.linjer.length > 0 && maal.linjer.every((c: string) => c === 'rgba(0, 0, 0, 0)'), `skillelinjer i pillen: ${maal.linjer.join(', ')}`)
  const { navn: n, pil, slutt } = maal
  krev(!n || !pil || n.r <= pil.l + 0.5, `navnet og pilen overlapper: ${JSON.stringify(maal)}`)
  krev(!slutt || (!!pil && pil.r <= slutt.l + 0.5 && slutt.r <= maal.kant + 0.5), `slutten står ikke til høyre for pilen: ${JSON.stringify(maal)}`)
  return maal
}
const periodegruppe = (side: Side) => boble(side).getByRole('group', { name: 'Periode' })
const meldinger = (side: Side): Promise<string[]> => side.locator('.kmelding').allInnerTexts()

let gjeldende: Side = null
const VALGTE = process.env.QA_PUNKTER?.split(',').map((x) => x.trim())
const gpunkt = async (kode: string, arbeid: () => Promise<string | void>) =>
  VALGTE && !VALGTE.includes(kode.split(' ')[0]!) ? undefined : punkt(kode, async () => {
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
    // Uka er tegnet på nytt med Alma under «Borte hele uken» før neste boble åpnes (radene flytter seg ellers under den).
    await innen(10_000, 'Alma under «Borte hele uken»', async () => (await admin.locator('tr.rutenett__skille ~ tr th.radhode').allInnerTexts()).some((t: string) => t.includes('Alma')))
    await vent(300)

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
    await innen(10_000, 'pillen', () => celle(admin, NAVN.alma, MAN).locator('.statuspille').isVisible())
    const skille = admin.locator('tr.rutenett__skille')
    krev((await skille.innerText()).trim() === 'Borte hele uken', 'overskriften «Borte hele uken» mangler')
    const etter: string[] = await admin.locator('tr.rutenett__skille ~ tr th.radhode').allInnerTexts()
    krev(etter.some((t) => t.includes('Alma')) && !etter.some((t) => t.includes('Emil')), `under «Borte hele uken»: ${etter.join(', ')}`)
    const merke = (await celle(admin, NAVN.alma, MAN).locator('.statuspille').innerText()).replace(/\s+/g, ' ')
    krev(/Borte/.test(merke) && /Inntil videre/.test(merke), `pillen: ${merke}`)
    krev((await pillene(admin, NAVN.alma).count()) === 1, 'flere piller for Alma')
    await pillenHel(admin, NAVN.alma)
    await skille.scrollIntoViewIfNeeded()
    await bilde(admin, 'p2-uka-piller-borte-hele-uken')
    return merke
  })

  await gpunkt('P3 en dag i perioden: datoene, en annen status spør, unntaket og «Fjern unntak»', async () => {
    await apneBoble(admin, NAVN.alma, ONS)
    await innen(10_000, 'periodevalgene', () => periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).isVisible())
    krev((await periodegruppe(admin).getByLabel('Fra').inputValue()) === MAN, 'Fra er ikke periodens start')
    await bilde(admin, 'p3-dag-i-perioden')
    await tilDag(admin)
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
    await innen(10_000, 'pillene i året', async () => (await admin.locator('.statuspille').count()) > 0)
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
    await mobil.keyboard.press('Escape')
    await tilVisning(mobil, 'å', MAN)
    await innen(10_000, 'pillene i året', async () => (await mobil.locator('.statuspille').count()) > 0)
    await bilde(mobil, 'p9-mobil-aret')
    krev((await mobil.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, 'siden ruller sidelengs')
    gjeldende = admin
  })

  await gpunkt('P10 året: én flate, slutten til høyre for pilen og bare når den ikke synes', async () => {
    // Smalere vindu, så året ruller sidelengs og en pille kan gå forbi kanten.
    await admin.setViewportSize({ width: 1000, height: 1400 })
    try {
      await tilVisning(admin, 'å', MAN)
      await innen(10_000, 'Tobias’ pille', () => pillene(admin, NAVN.tobias).first().isVisible())
      const jonas = await pillenHel(admin, NAVN.jonas)
      krev(!jonas.slutt, `slutten står selv om den synes: ${JSON.stringify(jonas)}`)
      // Rull så rammens høyre kant står ved 70 % av Tobias' pille: da synes ikke slutten, og den står.
      await pillene(admin, NAVN.tobias)
        .first()
        .evaluate((el: HTMLElement) => {
          const ramme = el.closest('[data-rull]') as HTMLElement
          const p = el.getBoundingClientRect()
          ramme.scrollLeft += p.left + p.width * 0.7 - ramme.getBoundingClientRect().right
        })
      await innen(5_000, 'slutten ved kanten', async () => (await pillene(admin, NAVN.tobias).first().getAttribute('data-utenfor')) !== null)
      const tobias = await pillenHel(admin, NAVN.tobias)
      krev(!!tobias.slutt, `slutten står ikke når den ikke synes: ${JSON.stringify(tobias)}`)
      await bilde(admin, 'p10-aret-pillene')
      return `Tobias: ${JSON.stringify(tobias)}`
    } finally {
      await admin.setViewportSize({ width: 1440, height: 1400 })
    }
  })

  await gpunkt('P11 like registreringer før i dag blir én periode med helgene', async () => {
    const man = startOfWeek(addDays(I_DAG, -35))
    const dager = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].map((i) => addDays(man, i))
    sql(`set local session_replication_role = replica; update personal.medarbeiderperioder set fra = least(fra, '${addDays(man, -7)}') where medarbeider_id = '${id(NAVN.noor)}'`)
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, laast, regelversjon)
       select '${sandkasse}', '${id(NAVN.noor)}', d::date, 'ferie', false, (personal.oppsett_for('${sandkasse}', d::date)).versjon
       from unnest(array['${dager.join("','")}']) d`,
    )
    sql(`select personal.gjor_om_til_perioder('${sandkasse}')`)
    krev(perioder(NAVN.noor) === `${man}..${dager.at(-1)}|ferie`, `perioden: ${perioder(NAVN.noor)}`)
    krev(statusI(NAVN.noor, addDays(man, 5)) === 'ferie' && statusI(NAVN.noor, addDays(man, 6)) === 'ferie', 'helgen før i dag er ikke med')
    await tilVisning(admin, 'u', man)
    await innen(10_000, 'pillen før i dag', () => celle(admin, NAVN.noor, man).locator('.statuspille').isVisible())
    krev((await pillene(admin, NAVN.noor).count()) === 1, 'flere piller for Noor')
    await bilde(admin, 'p11-for-i-dag')
  })

  await gpunkt('P12 Opplæring som periode i to uker: én pille over helgen, uten statusen i helgen', async () => {
    const man = addDays(MAN, 14)
    const til = addDays(man, 11)
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.henrik, man)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Opplæring', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(til)
    await bilde(admin, 'p12-ny-periode-opplaering')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'Opplæring-perioden i databasen', async () => perioder(NAVN.henrik) === `${man}..${til}|opplaering`)
    await lukkBoble(admin)
    krev(statusI(NAVN.henrik, addDays(man, 5)) === '', 'Opplæring står på lørdagen')
    await innen(10_000, 'pillen', () => celle(admin, NAVN.henrik, man).locator('.statuspille').isVisible())
    // Slutten kommer når forløpet utenfor uka er hentet og pillen er målt.
    const tekst = async () => (await celle(admin, NAVN.henrik, man).locator('.statuspille').innerText()).replace(/\s+/g, ' ')
    await innen(10_000, 'slutten i pillen', async () => /T\.o\.m\./.test(await tekst()))
    const pille = await tekst()
    krev(/Opplæring/.test(pille), `pillen i uka: ${pille}`)
    krev((await pillene(admin, NAVN.henrik).count()) === 1, 'flere piller for Henrik i uka')
    await bilde(admin, 'p12-uka-opplaering')
    await tilVisning(admin, 'å', man)
    await innen(10_000, 'pillen i året', () => pillene(admin, NAVN.henrik).first().isVisible())
    krev((await pillene(admin, NAVN.henrik).count()) === 1, 'flere piller for Henrik i året')
    await pillenHel(admin, NAVN.henrik)
    await bilde(admin, 'p12-aret-opplaering')
    return pille
  })

  await gpunkt('P13 dra og slipp av en dag i en periode: dagen flyttes alene og blir et unntak', async () => {
    const dag = addDays(MAN, 16)
    await tilVisning(admin, 'd', dag)
    const kilde = celle(admin, NAVN.henrik, dag).locator('[data-flytt]').first()
    await innen(10_000, 'Henriks Opplæring', () => kilde.isVisible())
    const a = (await kilde.boundingBox())!
    const b = (await celle(admin, NAVN.sanna, dag).boundingBox())!
    await admin.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 12; i++) await admin.mouse.move(a.x + ((b.x - a.x) * i) / 12 + a.width / 2, a.y + ((b.y - a.y) * i) / 12 + a.height / 2)
    await vent(200)
    await admin.mouse.up()
    await innen(10_000, 'flyttet', async () => statusI(NAVN.sanna, dag) === 'opplaering')
    await vent(600)
    const igjen = statusI(NAVN.henrik, dag)
    const unntak = lokalSql(s, `select u.art from personal.statusserieunntak u join personal.statusserier x on x.id = u.serie_id where x.medarbeider_id = '${id(NAVN.henrik)}' and u.dato = '${dag}'`)
    const sannasSerie = lokalSql(s, `select coalesce(serie::text, 'ingen') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${dag}'`)
    krev(igjen === '' && unntak !== '' && sannasSerie === 'ingen', `etter flyttingen: Henrik «${igjen}», unntak «${unntak}», Sannas serie ${sannasSerie}`)
    await bilde(admin, 'p13-flyttet')
    return `Henrik tom (unntak: ${unntak}); Sanna har Opplæring for seg`
  })

  await gpunkt('P14 Ferie mandag–fredag annenhver uke: én pille per blokk, og «Fjern bare denne perioden»', async () => {
    const man = addDays(MAN, 28)
    const til = addDays(man, 4)
    const slutt = addDays(til, 28)
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.maja, man)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(til)
    const gjentakelse = periodegruppe(admin).getByRole('group', { name: 'Gjentakelse' })
    await gjentakelse.getByLabel('Gjenta perioden').check()
    await gjentakelse.getByLabel('Gjentas', { exact: true }).selectOption({ label: 'Hver 2. uke' })
    await gjentakelse.getByLabel('Gjentas til og med').fill(slutt)
    await bilde(admin, 'p14-ny-periode-som-gjentas')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'perioden som gjentas i databasen', async () => perioder(NAVN.maja) === `${man}..${slutt}|ferie`)
    await lukkBoble(admin)
    krev(
      [0, 4, 7, 14, 18, 21, 28].map((i) => statusI(NAVN.maja, addDays(man, i))).join() === 'ferie,ferie,,ferie,ferie,,ferie',
      `dagene: ${[0, 4, 7, 14, 18, 21, 28].map((i) => statusI(NAVN.maja, addDays(man, i))).join()}`,
    )
    await tilVisning(admin, 'å', man)
    await innen(10_000, 'pillene i året', async () => (await pillene(admin, NAVN.maja).count()) === 3)
    await pillenHel(admin, NAVN.maja)
    await bilde(admin, 'p14-aret')
    const blokk = addDays(man, 14)
    await tilVisning(admin, 'u', blokk)
    await apneBoble(admin, NAVN.maja, addDays(blokk, 1))
    // Gjentakelsen står når serien er hentet.
    await innen(10_000, 'gjentakelsen i oppsummeringen', async () => /hver 2\. uke/i.test(await periodegruppe(admin).innerText()))
    const tekst = await periodegruppe(admin).innerText()
    await bilde(admin, 'p14-dag-i-perioden')
    await periodegruppe(admin).getByRole('button', { name: 'Fjern bare denne perioden' }).click()
    await innen(10_000, 'blokken fjernet', async () => statusI(NAVN.maja, blokk) === '' && statusI(NAVN.maja, addDays(blokk, 4)) === '')
    krev(statusI(NAVN.maja, man) === 'ferie' && statusI(NAVN.maja, addDays(man, 28)) === 'ferie', 'de andre blokkene er borte')
    await bilde(admin, 'p14-blokk-fjernet')
    return tekst.split('\n')[0]
  })

  /** Fra og Til og med i periodevalgene, og avkrysningen for ubestemt tid. */
  const datoene = () => ({ fra: periodegruppe(admin).getByLabel('Fra', { exact: true }), til: periodegruppe(admin).getByLabel('Til og med'), ubestemt: periodegruppe(admin).getByLabel('Ubestemt tid') })
  /** En ny periode i boblen: statusen, til-datoen (eller ubestemt tid), og Lagre. */
  async function nyPeriode(navn: string, fra: string, status: string, til: string | null) {
    await tilVisning(admin, 'u', fra)
    await apneBoble(admin, navn, fra)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: status, exact: true }).click()
    if (til) await datoene().til.fill(til)
    else await datoene().ubestemt.check()
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
  }

  await gpunkt('P15 Borte inntil videre: ny Fra beholder den åpne slutten, og «Ubestemt tid» på en endelig periode', async () => {
    // Ida og Noor uten perioder fra før (P5 og P11), og en onsdag, så Ida står i lista den uka (ikke under «Borte hele uken»).
    const de = `'${id(NAVN.ida)}', '${id(NAVN.noor)}'`
    sql(`delete from personal.statusserier where medarbeider_id in (${de}); delete from personal.oppforinger where medarbeider_id in (${de}) and dato >= '${I_DAG}'`)
    const fra = addDays(MAN, 37)
    await nyPeriode(NAVN.ida, fra, 'Borte', null)
    await innen(10_000, 'Borte inntil videre', async () => perioder(NAVN.ida) === `${fra}..|borte`)
    await lukkBoble(admin)
    // Pillen tegnes på nytt etter lagringen; trykket venter til den står stille.
    await vent(800)
    await apneBoble(admin, NAVN.ida, addDays(fra, 2))
    await innen(10_000, 'perioden i boblen', async () => (await datoene().fra.inputValue()) === fra)
    await datoene().fra.fill(addDays(fra, 1))
    await bilde(admin, 'p15-ny-fra')
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'ny start, fortsatt inntil videre', async () => perioder(NAVN.ida) === `${addDays(fra, 1)}..|borte`)
    krev(statusI(NAVN.ida, fra) === '' && statusI(NAVN.ida, addDays(fra, 20)) === 'borte', 'dagene etter endringen')
    await lukkBoble(admin)
    // Starten flyttet bakover til mandag: dagene før den gamle starten skrives også (#863).
    const man0 = addDays(fra, -2)
    await vent(800)
    await apneBoble(admin, NAVN.ida, addDays(fra, 2))
    await innen(10_000, 'perioden i boblen', async () => (await datoene().fra.inputValue()) === addDays(fra, 1))
    await datoene().fra.fill(man0)
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'starten bakover', async () => perioder(NAVN.ida) === `${man0}..|borte`)
    await innen(10_000, 'dagene før den gamle starten', async () => [0, 1, 2].every((i) => statusI(NAVN.ida, addDays(man0, i)) === 'borte'))
    await lukkBoble(admin)

    const man = addDays(MAN, 42)
    await nyPeriode(NAVN.noor, man, 'Borte', addDays(man, 4))
    await innen(10_000, 'Borte mandag–fredag', async () => perioder(NAVN.noor) === `${man}..${addDays(man, 4)}|borte`)
    await lukkBoble(admin)
    // Pillen tegnes på nytt etter lagringen; trykket venter til den står stille.
    await vent(800)
    await apneBoble(admin, NAVN.noor, addDays(man, 1))
    await innen(10_000, 'perioden i boblen', async () => (await datoene().til.inputValue()) === addDays(man, 4))
    await datoene().ubestemt.check()
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'inntil videre', async () => perioder(NAVN.noor) === `${man}..|borte`)
    krev(statusI(NAVN.noor, addDays(man, 10)) === 'borte', 'dagen etter den gamle slutten')
    await lukkBoble(admin)
    return `Ida ${perioder(NAVN.ida)}, Noor ${perioder(NAVN.noor)}`
  })

  await gpunkt('P16 «Avslutt gjentakelsen f.o.m. denne perioden» fjerner blokken og alle senere blokker', async () => {
    const man = addDays(MAN, 56)
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.henrik, man)
    await tilPeriode(admin)
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    await datoene().til.fill(addDays(man, 4))
    const gjentakelse = periodegruppe(admin).getByRole('group', { name: 'Gjentakelse' })
    await gjentakelse.getByLabel('Gjenta perioden').check()
    await gjentakelse.getByLabel('Gjentas', { exact: true }).selectOption({ label: 'Hver 2. uke' })
    await gjentakelse.getByLabel('Gjentas til og med').fill(addDays(man, 60))
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'perioden som gjentas', async () => statusI(NAVN.henrik, addDays(man, 28)) === 'ferie')
    await lukkBoble(admin)
    const blokk = addDays(man, 14)
    await tilVisning(admin, 'u', blokk)
    await apneBoble(admin, NAVN.henrik, addDays(blokk, 1))
    await innen(10_000, 'gjentakelsen i oppsummeringen', async () => /hver 2\. uke/i.test(await periodegruppe(admin).innerText()))
    await periodegruppe(admin).getByRole('button', { name: 'Avslutt gjentakelsen f.o.m. denne perioden' }).click()
    await innen(10_000, 'blokken og de senere fjernet', async () => [0, 4, 14, 28, 42].every((i) => statusI(NAVN.henrik, addDays(blokk, i)) === ''))
    krev(statusI(NAVN.henrik, man) === 'ferie', 'den første blokken står')
    await bilde(admin, 'p16-gjentakelsen-avsluttet')
    return perioder(NAVN.henrik)
  })

  await gpunkt('P17 overtakelse: fokuset på tittelen for hvert trinn, og Enter tar ingen vakter', async () => {
    const man = addDays(MAN, 70)
    // Vaktene er publisert over uka, så kollegenes vakter står i den operative planen (gjenopprettes etterpå).
    const publisert = lokalSql(s, `select coalesce(personal.publisert_til('${sandkasse}')::text, '')`)
    sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(man, 13)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
    try {
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       select '${sandkasse}', x.m::uuid, x.d::date, x.s, (personal.oppsett_for('${sandkasse}', x.d::date)).versjon
       from (values ('${id(NAVN.jonas)}', '${addDays(man, 1)}', 'vakt1'), ('${id(NAVN.emil)}', '${addDays(man, 2)}', 'vakt1'), ('${id(NAVN.sanna)}', '${addDays(man, 3)}', 'hjemmekontor')) x (m, d, s)`,
    )
    const fokus = () => admin.evaluate(() => `${document.activeElement?.tagName}|${document.activeElement?.textContent?.trim()}`)
    for (const [steg, navn] of [['overtakelse', NAVN.tobias], ['andre', NAVN.sanna]] as const) {
      await nyPeriode(navn, man, 'Vakt 1', addDays(man, 3))
      const dialog = admin.locator('dialog.modallag[open]')
      await innen(10_000, 'konsekvensdialogen', () => dialog.isVisible())
      if (steg === 'andre') {
        krev((await fokus()) === 'H2|Noen datoer har andre statuser', `fokus i første trinn: ${await fokus()}`)
        await dialog.getByRole('button', { name: /^Erstatt eksisterende statuser/ }).click()
        await innen(5_000, 'overtakelsestrinnet', () => dialog.getByRole('heading', { name: 'Bekreft overtakelse' }).isVisible())
      }
      krev((await fokus()) === 'H2|Bekreft overtakelse', `fokus i overtakelsen (${steg}): ${await fokus()}`)
      await bilde(admin, `p17-${steg}`)
      await admin.keyboard.press('Enter')
      await vent(600)
      krev(statusI(NAVN.jonas, addDays(man, 1)) === 'vakt1' && statusI(NAVN.emil, addDays(man, 2)) === 'vakt1', 'Enter tok vaktene')
      await admin.keyboard.press('Escape')
      await innen(5_000, 'dialogen lukket', async () => !(await dialog.isVisible()))
      await lukkBoble(admin)
    }
    } finally {
      sql(`update personal.vaktplaner set publisert_til = ${publisert ? `'${publisert}'` : 'null'} where fagmiljo_id = '${sandkasse}'`)
    }
    return 'tittelen har fokus i begge trinn'
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
