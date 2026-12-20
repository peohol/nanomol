/**
 * Nettleserkontrollen av «Ukens aktiviteter» på forsiden og fanen «Min plan»
 * (#1007; docs/personal.md §8.8, docs/personal-design.md §3) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse, sett med «Vis som».
 *
 * - UA1 PC, lyst, Alma Berg: en travel uke i halv bredde. I dag med vakt
 *   (merknaden under), aktiviteter og «I dag»; tidligere dager sammenfoldet;
 *   en dag med flere enn tre poster viser de to viktigste og «Vis N til»;
 *   en status med merknad har merknaden som overskrift, og detaljene åpnes.
 * - UA2 de neste ukene: en nesten tom uke der en status fra en aktivitet bare
 *   står som aktiviteten, og en uke med ferie over årsskiftet, én gang, med en
 *   aktivitet midt i; «Denne uken» tilbake.
 * - UA3 «Neste vakt» når ingen vakt gjenstår denne uka, og den blar dit.
 * - UA4 pågående ferie (Jonas Vik): perioden står én gang, i dag, ikke under
 *   «Tidligere i uken».
 * - UA5 mobil, mørkt: panelet og «Min plan» uten sidelengs rulling.
 * - UA6 «Min plan» på PC, lyst og mørkt, med «Bare vakter»; den gamle adressen
 *   til «Mine vakter» åpner fanen.
 * - UA7 en uke som ikke er hentet (#1019): uka som står, tones ned med en gang,
 *   og venteindikatoren legges over den til den nye er her, uten at panelet
 *   flytter seg; lyst og mørkt.
 *
 * Registreringene, seriene, kladden og aktivitetene som begynner med «QA » i
 * Sandkasse fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalukeagenda.ts
 */
import { join } from 'node:path'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, erstattDagene, glemVisSom, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, mappe, qapunkter, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, tilKalenderen, visSomKollega, avsluttVisSom } = k

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(I_DAG)
/** Dag `n` regnet fra mandagen i denne uka. */
const dag = (n: number) => addDays(MAN, n)
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %';
     delete from personal.statusserier where fagmiljo_id = '${sandkasse}';
     delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(I_DAG, -70)}';
     delete from personal.kladder where fagmiljo_id = '${sandkasse}'`,
  )
  glemVisSom(s, adminId)
}
/** En registrering rett i den operative planen. */
const registrer = (navn: string, dato: string, status: string, merknad?: string, tid?: [number, number]) =>
  sql(
    erstattDagene(
      ['fagmiljo_id', 'medarbeider_id', 'dato', 'status_id', 'merknad', 'fra_min', 'til_min', 'regelversjon'],
      [
        `('${sandkasse}', '${id(navn)}', '${dato}', '${status}', ${merknad ? `'${merknad}'` : 'null'}, ${tid ? tid[0] : 'null::smallint'}, ${tid ? tid[1] : 'null::smallint'}, (personal.oppsett_for('${sandkasse}', '${dato}')).versjon)`,
      ],
    ),
  )
/** Den samme statusen hver dag fra–til, gjort om til en periode (#860). */
function periode(navn: string, fra: string, til: string, status: string, merknad?: string) {
  for (let d = fra; d <= til; d = addDays(d, 1)) registrer(navn, d, status, merknad)
  sql(`select personal.normaliser_perioder('${sandkasse}', '${id(navn)}', null, null)`)
}
/** En aktivitet laget av den syntetiske administratoren gjennom det samme kallet som appen bruker. */
function aktivitet(a: Record<string, unknown>) {
  const inn = { kategori: 'mote', beskrivelse: null, start: I_DAG, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle' }, ...a }
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
     select public.personal_opprett_aktivitet('${sandkasse}', $j$${JSON.stringify(inn)}$j$::jsonb); commit;`,
  )
}
const t = (h: number, m = 0) => h * 60 + m

rydd()
const bryter = lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
krev(bryter === 'utprøving' || bryter === 'på', `de felles aktivitetene står på «${bryter}» i Sandkasse`)
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag(40)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)

// Alma, denne uka: travel. Tidligere dager, i dag med vakt og aktiviteter, og en dag med mange poster.
const tidligere = [dag(0), dag(1)].filter((d) => d < I_DAG)
if (tidligere[0]) registrer(ALMA, tidligere[0], 'hjemmekontor')
if (tidligere[1]) registrer(ALMA, tidligere[1], 'vakt2')
registrer(ALMA, I_DAG, 'vakt1', 'Møte 13:00–14:00')
aktivitet({ tittel: 'QA Fagmøte', start: I_DAG, fra: t(8, 30), til: t(9) })
aktivitet({ tittel: 'QA Levere timelister', kategori: 'paaminnelse', start: I_DAG, fra: t(14), til: t(14, 15) })
// De to neste dagene når de ligger i denne uka: på lørdag er det bare søndagen igjen, og på søndag ingen (#1114).
// Uten dem ville postene havnet i neste uke, oppå det som står der, og punktene under ville sett en annen uke enn de venter.
const [MORGEN, TRAVEL] = [1, 2].map((n) => addDays(I_DAG, n)).filter((d) => d <= dag(6)) as [string?, string?]
if (MORGEN) registrer(ALMA, MORGEN, 'opplaering', 'Innføring i LC-MS/MS', [t(9), t(15)])
if (TRAVEL) {
  registrer(ALMA, TRAVEL, 'mote', 'Metodeutvalget', [t(10), t(11)])
  aktivitet({ tittel: 'QA Lunsjseminar om farmakogenetikk', start: TRAVEL, fra: t(11, 30), til: t(12, 15) })
  aktivitet({ tittel: 'QA Kakefredag', kategori: 'sosialt', start: TRAVEL, fra: t(14), til: t(15) })
  aktivitet({ tittel: 'QA Nytt prøvesvarsystem', kategori: 'informasjon', start: TRAVEL })
}
// Neste uke: nesten tom, med et kurs som gir Alma status «Borte» (vises bare som kurset).
const NESTE = startOfWeek(addDays(I_DAG, 7))
registrer(ALMA, NESTE, 'hjemmekontor')
aktivitet({ tittel: 'QA Kurs i massespektrometri', kategori: 'mote', start: addDays(NESTE, 1), fra: t(9), til: t(16), malgruppe: { type: 'personer', personer: [id(ALMA)], status: 'borte' } })
// Uka etter: ferie mandag–fredag (over årsskiftet i desember) med en aktivitet midt i, og en vakt uka etter.
const FERIE = startOfWeek(addDays(I_DAG, 14))
periode(ALMA, FERIE, addDays(FERIE, 4), 'ferie', 'Juleferie')
aktivitet({ tittel: 'QA Nyttårslunsj', kategori: 'sosialt', start: addDays(FERIE, 2), fra: t(12), til: t(13, 30) })
const SENERE_VAKT = addDays(startOfWeek(addDays(I_DAG, 21)), 1)
registrer(ALMA, SENERE_VAKT, 'vakt2')
// Jonas: en ferie som har begynt og varer til neste uke.
periode(JONAS, addDays(MAN, -3), addDays(NESTE, 4), 'ferie')
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, ferien fra ${FERIE}, neste vakt ${SENERE_VAKT}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
const panel = (side: Side) => side.getByRole('region', { name: 'Ukens aktiviteter' })
const uketittel = (side: Side) => panel(side).locator('.ukeagenda__uke')
/** Et utsnitt av elementet (som `bilde`, men bare elementet). */
async function utsnitt(el: Side, navn: string) {
  await vent(300)
  if (mappe) await el.screenshot({ path: join(mappe, `${navn}.png`) }).catch(() => undefined)
}
async function utenSidelengs(side: Side, hvor: string) {
  const m: { side: number; bredde: number } = await side.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
  krev(m.side <= m.bredde, `${hvor}: siden ruller sidelengs (${m.side} > ${m.bredde})`)
}
/** Overskriftene i agendaen slik de står (uten det som bare er for skjermlesere). */
const overskrifter = (el: Side): Promise<string[]> =>
  el.locator('.agenda__overskrift').evaluateAll((l: HTMLElement[]) =>
    l.map((x) => {
      const kopi = x.cloneNode(true) as HTMLElement
      for (const s of kopi.querySelectorAll('.kun-skjermleser')) s.remove()
      return kopi.textContent ?? ''
    }),
  )
async function tilForsiden(side: Side) {
  await side.goto(`${miljo.url}/#/`)
  await innen(30_000, 'panelet', async () => (await panel(side).locator('.agenda').count()) > 0)
  await vent(500)
}
const tema = (side: Side, morkt: boolean) => side.evaluate((m: boolean) => document.documentElement.setAttribute('data-tema', m ? 'moerkt' : 'lyst'), morkt)

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)
  await tilKalenderen(admin)
  await visSomKollega(admin, ALMA)

  await qa.punkt('UA1 PC, lyst: en travel uke i halv bredde, med «I dag», sammenfoldede dager og detaljene', async () => {
    await tilForsiden(admin)
    const p = panel(admin)
    const idag = p.locator('.agenda__dag[data-idag]')
    krev((await idag.locator('.agenda__idag').innerText()) === 'I dag', '«I dag» mangler')
    const iDagTitler = await overskrifter(idag)
    krev(iDagTitler.includes('Vakt 1') && iDagTitler.includes('QA Fagmøte') && iDagTitler.includes('QA Levere timelister'), `i dag: ${iDagTitler.join(' | ')}`)
    krev(/Møte 13:00–14:00/.test(await idag.locator('.agenda__post[data-slag="vakt"] .agenda__undertekst').innerText()), 'vaktens merknad står ikke under')
    if (tidligere.length) krev(/^Tidligere i uken \(\d+\)$/.test((await p.locator('.ukeagenda__tidligereknapp').innerText()).trim()), '«Tidligere i uken» mangler')
    const bredde = (await p.boundingBox())!.width
    krev(bredde < 720, `panelet er ${Math.round(bredde)} px bredt, ikke halv bredde`)
    await utsnitt(p, 'ua1-uke-lyst')
    // Dagen med flest poster: de to viktigste, med egen status først, og «Vis N til».
    const travel = p.locator('.agenda__dag', { has: admin.locator(`a[href="#/personal/kalender/dag/${TRAVEL ?? ''}"]`) })
    if (TRAVEL && (await travel.count())) {
      const forst = await overskrifter(travel)
      krev(forst.length === 2 && forst.includes('Metodeutvalget'), `sammenfoldet: ${forst.join(' | ')}`)
      await travel.getByRole('button', { name: /^Vis \d+ til/ }).click()
      krev((await overskrifter(travel)).length === 4, 'alle postene vises ikke')
    }
    if (tidligere.length) await p.locator('.ukeagenda__tidligereknapp').click()
    // Statusen med merknaden som overskrift står i morgen; på søndag er det ingen senere dag i uka å åpne.
    if (MORGEN) {
      await p.getByRole('button', { name: /Innføring i LC-MS\/MS/ }).click()
      await innen(5_000, 'detaljene', () => p.locator('.agenda__detaljer').first().isVisible())
    }
    await utsnitt(p, 'ua1-uke-apnet-lyst')
    await bilde(admin, 'ua1-forsiden-lyst')
    await tema(admin, true)
    await utsnitt(p, 'ua1-uke-apnet-morkt')
    await tema(admin, false)
    return `${iDagTitler.join(' | ')}${TRAVEL ? '' : MORGEN ? '; uten dagen med mange poster (lørdag)' : '; uten senere dager i uka (søndag)'}`
  })

  await qa.punkt('UA2 neste uker: et kurs med status bare som kurset, ferien over årsskiftet én gang, og «Denne uken»', async () => {
    await tilForsiden(admin)
    const p = panel(admin)
    await p.getByRole('button', { name: 'Neste uke' }).click()
    await innen(10_000, 'neste uke', async () => (await overskrifter(p)).includes('QA Kurs i massespektrometri'))
    const neste = await overskrifter(p)
    krev(neste.filter((x) => /Kurs i massespektrometri|Borte/.test(x)).length === 1, `kurset står mer enn én gang: ${neste.join(' | ')}`)
    krev((await p.getByRole('button', { name: 'Denne uken' }).count()) === 1, '«Denne uken» mangler')
    await utsnitt(p, 'ua2-nesten-tom-uke')
    await p.getByRole('button', { name: 'Neste uke' }).click()
    await innen(10_000, 'ferieuka', async () => (await overskrifter(p)).includes('Juleferie'))
    const ferie = await overskrifter(p)
    krev(ferie.filter((x) => x === 'Juleferie').length === 1, `ferien står mer enn én gang: ${ferie.join(' | ')}`)
    krev(ferie.includes('QA Nyttårslunsj'), 'aktiviteten midt i ferien mangler')
    await utsnitt(p, 'ua2-ferieuke')
    await p.getByRole('button', { name: 'Denne uken' }).click()
    await innen(10_000, 'denne uka', async () => (await p.locator('.agenda__dag[data-idag]').count()) === 1)
    krev(await uketittel(admin).evaluate((el: HTMLElement) => el === document.activeElement), 'fokus står ikke på uka')
    return `${ferie.join(' | ')}`
  })

  await qa.punkt('UA3 «Neste vakt» når ingen vakt gjenstår denne uka, og den blar dit', async () => {
    sql(`delete from personal.oppforinger where medarbeider_id = '${id(ALMA)}' and dato = '${I_DAG}'`)
    await tilForsiden(admin)
    const p = panel(admin)
    const neste = p.locator('.ukeagenda__neste')
    await innen(10_000, '«Neste vakt»', () => neste.isVisible())
    const tekst = (await neste.innerText()).replace(/\s+/g, ' ')
    krev(/^Neste vakt ·.*Vakt 2, tirsdag \d+\. januar/.test(tekst), `teksten: ${tekst}`)
    await utsnitt(p, 'ua3-neste-vakt')
    await neste.click()
    await innen(10_000, 'uka med vakten', async () => (await p.locator(`a[href="#/personal/kalender/dag/${SENERE_VAKT}"]`).count()) === 1)
    registrer(ALMA, I_DAG, 'vakt1', 'Møte 13:00–14:00')
    return tekst
  })

  await qa.punkt('UA4 pågående ferie (Jonas Vik): én gang, i dag, ikke under «Tidligere i uken»', async () => {
    await tilKalenderen(admin)
    await visSomKollega(admin, JONAS)
    try {
      await tilForsiden(admin)
      const p = panel(admin)
      // I dag: ferien én gang, og aktivitetene for alle.
      const egne = p.locator('.agenda__post:not([data-slag="aktivitet"])')
      const idag = await overskrifter(p.locator('.agenda__dag[data-idag] .agenda__post:not([data-slag="aktivitet"])'))
      krev(JSON.stringify(idag) === '["Ferie"]', `i dag: ${idag.join(' | ')}`)
      krev((await egne.count()) === 1, `${await egne.count()} egne poster i uka`)
      krev(/^Til og med /.test(await p.locator('.agenda__dag[data-idag] .agenda__post[data-slag="status"] .agenda__undertekst').innerText()), 'sluttdatoen mangler')
      krev((await p.locator('.ukeagenda__tidligereknapp').count()) === 0, 'ferien står under «Tidligere i uken»')
      await utsnitt(p, 'ua4-pagaende-ferie')
    } finally {
      await tilKalenderen(admin)
      await visSomKollega(admin, ALMA)
    }
  })

  await qa.punkt('UA5 mobil, mørkt: panelet og Min plan uten sidelengs rulling', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    try {
      await mobil.goto(`${miljo.url}/#/`)
      await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
      await tema(mobil, true)
      await tilForsiden(mobil)
      await tema(mobil, true)
      const p = panel(mobil)
      await p.scrollIntoViewIfNeeded()
      await utenSidelengs(mobil, 'forsiden')
      await utsnitt(p, 'ua5-mobil-uke-morkt')
      await tema(mobil, false)
      await utsnitt(p, 'ua5-mobil-uke-lyst')
      await mobil.goto(`${miljo.url}/#/personal/min-plan`)
      await innen(30_000, 'Min plan', async () => (await mobil.locator('.minplan__uke').count()) > 0)
      await tema(mobil, true)
      await utenSidelengs(mobil, 'Min plan')
      await bilde(mobil, 'ua5-mobil-min-plan-morkt')
    } finally {
      qa.side = admin
      await mobil.context().close()
    }
  })

  await qa.punkt('UA6 Min plan på PC med «Bare vakter», og den gamle adressen til «Mine vakter»', async () => {
    await admin.goto(`${miljo.url}/#/personal/mine-vakter`)
    await innen(30_000, 'Min plan', async () => (await admin.locator('.minplan__uke').count()) > 0)
    krev((await admin.evaluate(() => location.hash)) === '#/personal/min-plan', 'den gamle adressen ble ikke skrevet om')
    const alle = await overskrifter(admin.locator('.minplan__uker'))
    krev(alle.includes('Juleferie') && alle.includes('QA Kurs i massespektrometri') && alle.includes('Vakt 1'), `Min plan: ${alle.join(' | ')}`)
    await bilde(admin, 'ua6-min-plan-lyst')
    await tema(admin, true)
    await bilde(admin, 'ua6-min-plan-morkt')
    await tema(admin, false)
    await admin.getByRole('checkbox', { name: 'Bare vakter' }).check()
    await innen(5_000, 'bare vakter', async () => (await overskrifter(admin.locator('.minplan__uker'))).every((x) => /^Vakt /.test(x)))
    await bilde(admin, 'ua6-min-plan-bare-vakter')
    await admin.getByRole('checkbox', { name: 'Bare vakter' }).uncheck()
    return `${alle.length} poster`
  })

  await qa.punkt('UA7 en uke som hentes: den forrige nedtonet med venteindikatoren over (#1019)', async () => {
    await tilForsiden(admin)
    const p = panel(admin)
    const dekke = p.locator(':scope > .ventedekke')
    const forTopp = (await dekke.locator('.ukeagenda__innhold').boundingBox())!.y
    const rute = '**/rest/v1/rpc/personal_*'
    let slipp = () => {}
    const holdt = new Promise<void>((ok) => (slipp = ok))
    await admin.route(rute, async (r: Side) => {
      await holdt
      await r.fallback().catch(() => undefined)
    })
    try {
      // Denne uka har planen et år fram; fem uker tilbake er i en måned som ikke er hentet.
      for (let i = 0; i < 5; i++) await p.getByRole('button', { name: 'Forrige uke' }).click()
      await dekke.and(admin.locator('[data-henter]')).waitFor({ timeout: 5_000 })
      await dekke.locator('.ventedekke__lag .vent').waitFor({ timeout: 5_000 })
      krev((await dekke.locator('.ukeagenda__innhold').getAttribute('aria-busy')) === 'true', 'innholdet er ikke merket som opptatt')
      krev((await dekke.getByRole('status').innerText()).includes('Henter uken …'), 'forklaringen for skjermlesere mangler')
      const etterTopp = (await dekke.locator('.ukeagenda__innhold').boundingBox())!.y
      krev(Math.abs(etterTopp - forTopp) < 1, `innholdet flyttet seg: ${Math.round(forTopp)} → ${Math.round(etterTopp)} px`)
      const figur = (await dekke.locator('.vent').boundingBox())!
      const flate = (await dekke.boundingBox())!
      krev(figur.y >= flate.y && figur.y + figur.height <= flate.y + flate.height, 'figuren står utenfor uka')
      await utsnitt(p, 'ua7-henter-uke-lyst')
      await tema(admin, true)
      await utsnitt(p, 'ua7-henter-uke-morkt')
      await tema(admin, false)
      slipp()
      await innen(30_000, 'uka hentet', async () => (await dekke.and(admin.locator('[data-henter]')).count()) === 0)
      krev((await dekke.locator('.ventedekke__lag').count()) === 0, 'figuren står etter hentingen')
      return `innholdet ved ${Math.round(forTopp)} px før og under hentingen`
    } finally {
      slipp()
      await admin.unroute(rute)
    }
  })

  await avsluttVisSom(admin).catch(() => undefined)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
