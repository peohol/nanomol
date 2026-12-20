/**
 * Nettleserkontrollen av kalenderens aktivitetsflater (#701, §10.4 D,
 * A-AKT-UX-05, aktivitetsdelen av A-AKT-UX-06 og A-AKT-UX-08) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse, der `personal-aktiviteter` står på
 * `utprøving`. Kontrollen ser som Alma («Vis som»), som aktivitetene angår.
 * Neste uke får 0, 1, 2, 3 og 7 aktiviteter, lange titler, beskrivelser og
 * en aktivitet over to dager (titler som begynner med «QA »):
 *
 * - KA1 dagen: seksjonen «Aktiviteter» under medarbeiderne, med beskrivelsen
 *   og «Ny aktivitet», også for en dag i fortiden (§13);
 * - KA2 uka: ikon og «Aktiviteter» på én linje; én og to piller i
 *   statuspillenes høyde, ellips uten overheng; fra tre ikon og antall per
 *   kategori; «+» også på opptatte dager; boblen ved peker og tastaturfokus;
 *   indikatoren åpner dagslista med beskrivelsene, og en rad aktiviteten;
 * - KA3 måneden: piller og indikatorer, «+» for aktivitet med eget ikon på
 *   datolinjen, rett til høyre for «+» for status (#841), også i fortiden;
 * - KA4 tidslinjen: totalantallet i statuspillenes kompakte form, uten overheng,
 *   og dagslista ved trykk;
 * - KA5 større skrift: uka komprimerer tidligere, ingenting flyter over;
 * - KA6 smal skjerm med berøring og mørkt tema: måneden som liste med
 *   synlig «+», dagslista ved trykk og dagen, uten sidelengs rulling;
 * - KA7 funksjonen av: ingen aktivitetsflate, og måneden har bare «+» for status.
 *
 * Aktivitetene kontrollen lager, og loggen for dem, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalkalenderaktivitetnettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, tilKalenderen, visSomKollega } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const UKE = Array.from({ length: 7 }, (_, i) => addDays(MAN, i))
const [, TIR, ONS, TOR, FRE, LOR] = UKE as [string, string, string, string, string, string, string]
const ALMA = 'Alma Berg'
const LANG = 'QA Et svært langt fagmøte om tolkningen av analysene og veien videre'
const BESKRIVELSE = 'Første linje i beskrivelsen.\nAndre linje med mer tekst.\nTredje linje.'

const bryter = () => lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
const FOR = bryter()
const settBryter = (tilstand: string) =>
  sql(`update public.funksjonsbrytere set tilstand = '${tilstand}' where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`,
  )
  if (FOR && bryter() !== FOR) settBryter(FOR)
  glemVisSom(s, adminId)
}

/** En aktivitet for alle i Sandkasse, laget av `qa-admin` gjennom den vanlige kommandoen. */
function lag(tittel: string, kategori: string, start: string, a: { dager?: number; fra?: number | null; til?: number | null; beskrivelse?: string } = {}) {
  const aktivitet = {
    kategori,
    tittel,
    beskrivelse: a.beskrivelse ?? null,
    start,
    dager: a.dager ?? 1,
    fra: a.fra === undefined ? 9 * 60 : a.fra,
    til: a.til === undefined ? 10 * 60 : a.til,
    regel: null,
    malgruppe: { type: 'alle' },
  }
  lokalSql(
    s,
    `begin; select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
     select public.personal_opprett_aktivitet('${sandkasse}', '${JSON.stringify(aktivitet).replace(/'/g, "''")}'::jsonb); commit;`,
  )
}

rydd()
krev(FOR === 'utprøving' || FOR === 'på', `funksjonen står på «${FOR}» i Sandkasse`)
lag('QA Fagmøte', 'mote', TIR, { beskrivelse: BESKRIVELSE })
lag(LANG, 'mote', ONS, { fra: 13 * 60, til: 14 * 60 })
lag('QA Kake', 'sosialt', ONS, { fra: null, til: null })
lag('QA Møte 1', 'mote', TOR)
lag('QA Møte 2', 'mote', TOR, { fra: 11 * 60, til: 12 * 60 })
lag('QA Lunsj', 'sosialt', TOR, { fra: null, til: null, beskrivelse: 'Kantina i 2. etasje.' })
for (const [i, k] of ['mote', 'mote', 'sosialt', 'paaminnelse', 'paaminnelse', 'informasjon', 'informasjon'].entries())
  lag(`QA Fredag ${i + 1}`, k, FRE, { fra: (8 + i) * 60, til: (9 + i) * 60 })
lag('QA Hyttetur', 'sosialt', LOR, { dager: 2, fra: null, til: null })
logg(`Sandkasse ${sandkasse}, neste uke fra ${MAN}`)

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

/** Cellen for dagen i aktivitetsraden (uka og tidslinjen). */
const radcelle = (side: Side, dag: string) => side.locator('tr.kalakt--rad td').nth(UKE.indexOf(dag))

/** Elementer i `rot` som stikker ut av sin celle (`td` eller dagen i måneden). */
const overheng = (side: Side, velger: string) =>
  side.evaluate(
    (v: string) =>
      [...document.querySelectorAll<HTMLElement>(v)].filter((el) => {
        const c = el.closest('td, .maned__dag')
        if (!c) return false
        const a = el.getBoundingClientRect()
        const b = c.getBoundingClientRect()
        return a.right > b.right + 0.5 || a.left < b.left - 0.5
      }).length,
    velger,
  )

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

  await gpunkt('KA1 dagen: seksjonen under medarbeiderne, med beskrivelsen og «Ny aktivitet», også i fortiden', async () => {
    await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
    const seksjon = admin.getByRole('region', { name: /^Aktiviteter/ })
    await innen(15_000, 'seksjonen', () => seksjon.getByText('QA Fagmøte').isVisible())
    const rekke = await admin.evaluate(() => {
      const g = document.querySelector('.dag__grupper')!.getBoundingClientRect()
      const a = document.querySelector('.kalakt--dag')!.getBoundingClientRect()
      return a.top >= g.bottom
    })
    krev(rekke, 'seksjonen står ikke under medarbeiderne')
    krev(await seksjon.getByRole('heading', { name: /^Aktiviteter/ }).isVisible(), 'ingen synlig overskrift')
    krev(await seksjon.getByText('Andre linje med mer tekst.', { exact: false }).isVisible(), 'beskrivelsen vises ikke')
    krev(await seksjon.getByRole('button', { name: 'Ny aktivitet' }).isVisible(), '«Ny aktivitet» mangler')
    await bilde(admin, 'ka1-dag')
    await tilKalenderen(admin, `#/personal/kalender/dag/${addDays(I_DAG, -1)}`)
    await innen(10_000, 'seksjonen i går', () => admin.getByRole('region', { name: /^Aktiviteter/ }).isVisible())
    krev(await admin.getByRole('region', { name: /^Aktiviteter/ }).getByRole('button', { name: 'Ny aktivitet' }).isVisible(), '«Ny aktivitet» mangler i fortiden')
  })

  await gpunkt('KA2 uka: radhodet, pillene, indikatorene, «+», boblen og dagslista', async () => {
    await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
    await admin.keyboard.press('u')
    await innen(10_000, 'raden i uka', () => admin.locator('tr.kalakt--rad').getByText('QA Fagmøte').isVisible())
    // Ikonet og ordet på én linje.
    const hode = await admin.locator('.kalakt__hodenavn').evaluate((el: HTMLElement) => {
      const i = el.querySelector('svg')!.getBoundingClientRect()
      const t = el.querySelector('span')!.getBoundingClientRect()
      return Math.abs(i.top + i.height / 2 - (t.top + t.height / 2)) < 4 && t.left > i.right
    })
    krev(hode, 'ikonet og «Aktiviteter» står ikke på én linje')
    // Én og to piller, i statuspillenes høyde.
    krev((await radcelle(admin, TIR).locator('.kalakt__brikke').count()) === 1, 'tirsdag har ikke én pille')
    krev((await radcelle(admin, ONS).locator('.kalakt__brikke').count()) === 2, 'onsdag har ikke to piller')
    const hoyde = await admin.evaluate(() => {
      const a = document.querySelector('.kalakt__brikke')!.getBoundingClientRect().height
      const s = document.querySelector('td .kalendermerke:not(.kalakt__pille)')?.getBoundingClientRect().height
      return { a, s: s ?? null }
    })
    krev(hoyde.s === null || Math.abs(hoyde.a - hoyde.s) < 1, `pillen er ${hoyde.a} px, statuspillen ${hoyde.s} px`)
    const ellips = await radcelle(admin, ONS)
      .locator('.kalakt__tittel')
      .first()
      .evaluate((el: HTMLElement) => el.scrollWidth > el.clientWidth)
    krev(ellips, 'den lange tittelen er ikke avkortet')
    krev((await overheng(admin, 'tr.kalakt--rad .kalakt__pille')) === 0, 'en pille stikker ut av cellen')
    // Fra tre: ikon og antall per kategori, uten titler.
    const tor = radcelle(admin, TOR).locator('.kalakt__kategorier')
    krev((await tor.getAttribute('aria-label'))?.includes('2 Møter, 1 Sosialt'), `torsdag: ${await tor.getAttribute('aria-label')}`)
    krev((await radcelle(admin, TOR).getByText('QA Møte 1').count()) === 0, 'titlene står i en komprimert dag')
    const fre = await radcelle(admin, FRE).locator('.kalakt__kategorier, .kalakt__total').getAttribute('aria-label')
    krev(fre?.startsWith('7 aktiviteter'), `fredag: ${fre}`)
    // «+» på alle dager fra i dag, også de opptatte.
    const nye = await admin.locator('tr.kalakt--rad').getByRole('button', { name: /^Ny aktivitet/ }).count()
    krev(nye === 7, `${nye} «+» i uka`)
    // Boblen ved peker.
    await tor.hover()
    const boble = admin.locator('.khint[data-rik]')
    await innen(5_000, 'boblen ved peker', () => boble.isVisible())
    krev((await boble.locator('li').count()) === 3 && (await boble.locator('li svg').count()) === 3, 'boblen har ikke tre linjer med ikon')
    krev((await boble.innerText()).includes('QA Lunsj'), 'boblen mangler en tittel')
    await bilde(admin, 'ka2-uke-boble')
    // Og ved tastaturfokus, med den fulle tittelen.
    await admin.mouse.move(0, 0)
    await radcelle(admin, ONS).locator('.kalakt__brikke').first().focus()
    await innen(5_000, 'boblen ved fokus', async () => (await boble.isVisible()) && (await boble.innerText()).includes(LANG))
    await bilde(admin, 'ka2-uke-fokus')
    await admin.keyboard.press('Enter')
    await innen(10_000, 'vinduet for den lange', () => admin.getByRole('dialog').first().isVisible())
    await admin.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => (await admin.getByRole('dialog').count()) === 0)
    // Indikatoren åpner dagslista med beskrivelsene; en rad åpner aktiviteten.
    await tor.click()
    const liste = admin.getByRole('dialog', { name: /Aktiviteter/ })
    await innen(10_000, 'dagslista', () => liste.isVisible())
    krev((await liste.locator('.aktivitetsrad').count()) === 3, 'dagslista har ikke tre aktiviteter')
    krev(await liste.getByText('Kantina i 2. etasje.').isVisible(), 'beskrivelsen står ikke i dagslista')
    krev(await liste.getByRole('button', { name: 'Ny aktivitet' }).isVisible(), '«Ny aktivitet» mangler i dagslista')
    await bilde(admin, 'ka2-dagliste')
    await liste.locator('.aktivitetsrad', { hasText: 'QA Lunsj' }).click()
    await innen(10_000, 'aktiviteten fra lista', () => admin.getByRole('dialog', { name: /QA Lunsj|Endre aktivitet/ }).isVisible())
    // Lukkes aktiviteten, står dagslista igjen; Escape lukker den også.
    await admin.keyboard.press('Escape')
    await innen(5_000, 'tilbake til dagslista', () => liste.isVisible())
    await admin.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => (await admin.getByRole('dialog').count()) === 0)
    await bilde(admin, 'ka2-uke')
  })

  await gpunkt('KA3 måneden: piller, indikatorer og to tydelig ulike «+» side om side på datolinjen', async () => {
    await admin.keyboard.press('m')
    const dag = (d: string) => admin.locator(`.maned__dag[data-mal-dato="${d}"]`)
    await innen(10_000, 'måneden', () => dag(TIR).getByText('QA Fagmøte').isVisible())
    krev((await dag(ONS).locator('.kalakt__brikke.mkort').count()) === 2, 'onsdag har ikke to piller')
    krev((await dag(TOR).locator('.kalakt__kategorier, .kalakt__total').count()) === 1, 'torsdag er ikke komprimert')
    krev((await overheng(admin, '.kalakt--maned .kalakt__pille')) === 0, 'en pille stikker ut av dagen')
    await dag(TOR).hover()
    const akt = dag(TOR).getByRole('button', { name: /^Ny aktivitet/ })
    const status = dag(TOR).getByRole('button', { name: /^Legg til status/ })
    await innen(5_000, 'begge «+»', async () => (await akt.isVisible()) && ((await status.count()) === 0 || (await status.isVisible())))
    krev((await akt.locator('svg').count()) === 1, '«+» for aktivitet har ikke aktivitetsikonet')
    // Begge på datolinjen, aktivitetens rett til høyre for statusens, på samme høyde (#841).
    const linje = await dag(TOR).locator('.maned__datolinje').boundingBox()
    const a = await akt.boundingBox()
    krev(linje && a && a.y >= linje.y - 1 && a.y + a.height <= linje.y + linje.height + 1, `«+» for aktivitet står ikke på datolinjen: ${JSON.stringify({ linje, a })}`)
    if (await status.count()) {
      const st = (await status.boundingBox())!
      krev(a!.x >= st.x + st.width && a!.x - (st.x + st.width) < 12 && Math.abs(a!.y + a!.height / 2 - (st.y + st.height / 2)) < 2, `ikke rett til høyre for statusens: ${JSON.stringify({ st, a })}`)
    }
    // Ingen «+» under datolinjen, og «+» også på en dag i fortiden.
    krev((await dag(TOR).locator('.kalakt--maned').getByRole('button', { name: /^Ny aktivitet/ }).count()) === 0, '«+» står også under datolinjen')
    krev((await dag(addDays(I_DAG, -1)).getByRole('button', { name: /^Ny aktivitet/ }).count()) === 1, '«+» mangler i går')
    await bilde(admin, 'ka3-maned')
    // På mandagen står ukenummeret til høyre: «+» dekker det ikke, heller ikke på en smalere skjerm.
    for (const bredde of [1440, 1024]) {
      await admin.setViewportSize({ width: bredde, height: 900 })
      // De skjulte «+» tar ingen plass: dato, månedsnavn og ukenummer står hele på hver datolinje.
      const klemt = await admin.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.maned__datolinje')].filter((l) => {
          const r = l.getBoundingClientRect()
          return [...l.querySelectorAll('.maned__dato, .maned__uke')].some((e) => {
            const b = e.getBoundingClientRect()
            return b.left < r.left - 0.5 || b.right > r.right + 0.5 || e.scrollWidth > e.clientWidth + 0.5
          })
        }).length,
      )
      krev(klemt === 0, `${bredde} px: ${klemt} datolinjer er klemt`)
      await dag(MAN).hover()
      const u = (await dag(MAN).locator('.maned__uke').boundingBox())!
      const p = (await dag(MAN).getByRole('button', { name: /^Ny aktivitet/ }).boundingBox())!
      krev(p.x + p.width <= u.x, `${bredde} px: «+» dekker ukenummeret: ${JSON.stringify({ p, u })}`)
      if (bredde === 1024) await bilde(admin, 'ka3-maned-1024')
    }
    await admin.setViewportSize({ width: 1440, height: 900 })
    await akt.click()
    const ny = admin.getByRole('dialog', { name: 'Ny aktivitet' })
    await innen(10_000, 'ny aktivitet fra en opptatt dag', () => ny.isVisible())
    await admin.keyboard.press('Escape')
    await innen(5_000, 'lukket', async () => (await admin.getByRole('dialog').count()) === 0)
  })

  await gpunkt('KA4 tidslinjen: totalantallet uten overheng, og dagslista ved trykk', async () => {
    await trykkTast(admin, 'l')
    const fre = admin.locator(`tr.kalakt--kompakt td`).filter({ has: admin.locator(`[data-dato="${FRE}"]`) })
    await innen(15_000, 'antallet i tidslinjen', () => fre.locator('.kalakt__antall').isVisible())
    krev((await fre.locator('.kalakt__antall').innerText()) === '7', 'fredag viser ikke 7')
    krev((await overheng(admin, 'tr.kalakt--kompakt .kalakt__pille')) === 0, 'en indikator stikker ut av cellen')
    const h = await admin.evaluate(() => {
      const a = document.querySelector('tr.kalakt--kompakt .kalakt__pille')!.getBoundingClientRect().height
      const s = document.querySelector('td .kalendermerke--kompakt:not(.kalakt__pille)')?.getBoundingClientRect().height
      return { a, s: s ?? null }
    })
    krev(h.s === null || Math.abs(h.a - h.s) < 1, `indikatoren er ${h.a} px, statusen ${h.s} px`)
    await bilde(admin, 'ka4-tidslinje')
    await fre.locator('.kalakt__pille').click()
    await innen(10_000, 'dagslista', async () => (await admin.getByRole('dialog', { name: /Aktiviteter/ }).locator('.aktivitetsrad').count()) === 7)
    await admin.keyboard.press('Escape')
  })

  await gpunkt('KA5 større skrift: uka komprimerer tidligere, ingenting flyter over', async () => {
    await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
    await admin.keyboard.press('u')
    await innen(10_000, 'raden i uka', () => admin.locator('tr.kalakt--rad').isVisible())
    await admin.evaluate(() => (document.documentElement.style.fontSize = '150%'))
    await vent(500)
    krev((await overheng(admin, 'tr.kalakt--rad .kalakt__pille')) === 0, 'en pille stikker ut med større skrift')
    const former = await admin.locator('tr.kalakt--rad td').evaluateAll((td: HTMLElement[]) =>
      td.map((t) => (t.querySelector('.kalakt__brikke') ? 'piller' : t.querySelector('.kalakt__kategorier') ? 'kategorier' : t.querySelector('.kalakt__total') ? 'total' : 'tom')),
    )
    await bilde(admin, 'ka5-stor-skrift')
    await admin.evaluate(() => (document.documentElement.style.fontSize = ''))
    return `formene med 150 % skrift: ${former.join(', ')}`
  })

  await gpunkt('KA6 smal skjerm med berøring og mørkt tema: måneden, dagslista og dagen', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil, `#/personal/kalender/dag/${TOR}`)
      await innen(15_000, 'dagen', () => mobil.getByRole('region', { name: /^Aktiviteter/ }).getByText('QA Lunsj').isVisible())
      await bilde(mobil, 'ka6-dag-smal-mork')
      await mobil.keyboard.press('m')
      const dag = mobil.locator(`.maned__dag[data-mal-dato="${TOR}"]`)
      await innen(15_000, 'måneden', () => dag.locator('.kalakt__kategorier, .kalakt__total').isVisible())
      await dag.scrollIntoViewIfNeeded()
      const pluss = dag.getByRole('button', { name: /^Ny aktivitet/ })
      const synlig = await pluss.evaluate((el: HTMLElement) => Number(getComputedStyle(el).opacity))
      krev(synlig > 0.5, `«+» er nesten usynlig (${synlig})`)
      const b = await pluss.boundingBox()
      krev(b && b.height >= 36 && b.width >= 40, `«+» er for liten til berøring: ${JSON.stringify(b)}`)
      await bilde(mobil, 'ka6-maned-smal-mork')
      await dag.locator('.kalakt__kategorier, .kalakt__total').tap()
      await innen(10_000, 'dagslista', () => mobil.getByRole('dialog', { name: /Aktiviteter/ }).isVisible())
      await bilde(mobil, 'ka6-dagliste-smal-mork')
      const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await mobil.context().close()
    }
  })

  await gpunkt('KA7 funksjonen av: ingen aktivitetsflate, og måneden har bare «+» for status', async () => {
    settBryter('av')
    try {
      await tilKalenderen(admin, `#/personal/kalender/dag/${TOR}`)
      await admin.keyboard.press('m')
      await innen(10_000, 'måneden', () => admin.locator('.maned').isVisible())
      await vent(1_500)
      krev((await admin.locator('.kalakt').count()) === 0, 'aktivitetene står i kalenderen')
      krev((await admin.getByRole('button', { name: /^Ny aktivitet/ }).count()) === 0, '«+» for aktivitet står')
      await bilde(admin, 'ka7-av')
    } finally {
      settBryter(FOR)
    }
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
