/**
 * Nettleserkontrollen av fullsidevisningen og rullingen i kalenderen (#902,
 * docs/personal-design.md §4 «Fullsidevisning», A-KAL-12) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse:
 *
 * - FS1 vanlig visning: tidslinjen og uka har ett loddrett rulleområde (siden),
 *   også med høye rader, og overskriftene står under toppmenyen når siden er
 *   rullet;
 * - FS2 fullsidevisningen dekker vinduet uten toppmenyen, radene fyller høyden
 *   ned til bunnen i uke og tidslinje, i lyst og mørkt tema, og datoen ved
 *   venstre kant står når den slås av og på;
 * - FS3 et lavt vindu: radene står i minste høyde, og bare rutenettet ruller;
 * - FS4 navnekolonnen: sidelengs gjør radene høyere med raden man holder i
 *   under pekeren, opp og ned ruller, et klikk endrer ingenting, og «Tilpass
 *   radhøyden» fyller høyden igjen; FS4b det samme i uka, der høyden man
 *   velger, står etter slippet og når tilpasningen slås av og på, mens
 *   tidslinjen fortsatt fyller høyden (valget gjelder per visning);
 * - FS5 skuffen med filtrene åpnes med pekeren og står etter et klikk, Escape
 *   lukker skuffen, så fullsidevisningen, uten å gå til forsiden, og F slår den
 *   av og på;
 * - FS6 smal berøringsskjerm i mørkt tema;
 * - FS7 ingen feil i konsollen;
 * - FS8 kalenderens egne vinduer kan brukes i fullsidevisningen: «Ny
 *   aktivitet» fylles ut og lagres, og fullsidevisningen står etterpå;
 * - FS9 dag og måned i fullsidevisningen står i full høyde (ingen dag klemt
 *   eller klippet) og ruller i flaten, på PC og mobil; i et høyt vindu fyller
 *   månedens rutenett høyden (#910);
 * - FS10 uke og tidslinje: radene blir aldri lavere enn at tabellen fyller
 *   høyden, verken med navnekolonnen, håndtaket, en lagret lav høyde eller et
 *   høyere vindu (#910);
 * - FS11 uke og tidslinje: håndtaket for radhøyden vises ikke, tar ingen plass
 *   og fanger ikke pekeren i fullsidevisningen; med tastaturet kommer det fram
 *   og virker som før (#915), også i vanlig visning (#943);
 * - FS12 navnekolonnen endrer radhøyden også i vanlig tidslinje, og ett drag
 *   mot vinduets venstre kant gir den laveste høyden (fyllhøyden i
 *   fullsidevisningen), selv om navnet står nær kanten (#943);
 * - FS13 uke og tidslinje: når tabellen får plass, står det ikke noe loddrett
 *   rullefelt, heller ikke når innhold kommer etter hvert eller når vinduet
 *   blir lavere etter et drag til bunnen; med høyere rader ruller rammen
 *   (#965).
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=FS2,FS4] npx vite-node src/__tests__/qa/personalfullsidenettleser.ts
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, qapunkter, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
const { sql, id, tilKalenderen } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'

/** Registreringene i Sandkasse rundt i dag, visningsvalgene og «Vis som». */
function rydd() {
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${addDays(I_DAG, -40)}' and '${addDays(I_DAG, 60)}'`)
  lokalSql(s, `delete from public.brukerinnstillinger where bruker_id = '${adminId}' and nokkel = 'personal.kalender.${sandkasse}'`)
  glemVisSom(s, adminId)
  ryddAktivitet()
}
const FS8_TITTEL = 'QA fullside'
/** Aktiviteten FS8 lager. */
const ryddAktivitet = () =>
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${FS8_TITTEL}');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${FS8_TITTEL}'`,
  )
const antallOppforinger = () => lokalSql(s, `select count(*) from personal.oppforinger where fagmiljo_id = '${sandkasse}'`)

/** Det hver visningstast viser. */
const VISNINGSROT = { d: '.dagvisning', u: '.rutenett--uke', m: '.maned', l: '.rutenett--tidslinje' } as const

/** Visningen fra dagsvisningen på datoen (adressen), så tasten (D, U, M, L). */
async function tilVisning(side: Side, tast: keyof typeof VISNINGSROT, dato = I_DAG) {
  await tilKalenderen(side, `#/personal/kalender/dag/${dato}`)
  await side.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await side.keyboard.press(tast)
  await innen(15_000, 'visningen', async () => (await side.locator(`.kalender ${VISNINGSROT[tast]}`).count()) > 0)
  await vent(400)
}

/**
 * Dag og måned i fullsidevisningen: innholdet står i full høyde (ingen dag eller rad er klemt eller klippet) og ruller
 * i flaten, ikke på siden.
 */
const naturligHoyde = (side: Side, rot: string, deler: string) =>
  side.evaluate(
    ([rot, deler]: [string, string]) => {
      const flate = document.querySelector<HTMLElement>('.kalender[data-fullside] > .kal__flate')!
      const r = flate.querySelector<HTMLElement>(rot)!
      const klemte = [...r.querySelectorAll<HTMLElement>(deler)].filter((e) => e.offsetHeight > 0 && e.scrollHeight > e.clientHeight + 1)
      return {
        rotKlemt: r.scrollHeight > r.clientHeight + 1,
        klemte: klemte.length,
        forste: klemte[0]?.className ?? '',
        flateRuller: flate.scrollHeight > flate.clientHeight + 1,
        // Hvor mye av flatens høyde (innenfor margen) innholdet ikke fyller.
        ledig: Math.round(flate.clientHeight - parseFloat(getComputedStyle(flate).paddingTop) - parseFloat(getComputedStyle(flate).paddingBottom) - r.offsetHeight),
        sideRuller: document.documentElement.scrollHeight > innerHeight + 1,
      }
    },
    [rot, deler],
  )

/** Fullsidevisningen på med knappen i verktøylinjen. */
async function fullsidePa(side: Side) {
  await side.getByRole('button', { name: 'Fullsidevisning (F)' }).click()
  await innen(5_000, 'fullsidevisningen', async () => (await side.locator('.kalender[data-fullside]').count()) > 0)
  await vent(400)
}

/** Målene av rammen, tabellen og siden: hvem som ruller loddrett, og hvor overskriftene står. */
const maal = (side: Side) =>
  side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
    const t = r.querySelector('table')!
    const hode = t.querySelector('thead')!.getBoundingClientRect()
    const rr = r.getBoundingClientRect()
    const rader = [...t.querySelectorAll<HTMLElement>('tbody tr')].filter((tr) => tr.querySelector('[data-mal-person]'))
    return {
      rammeRuller: r.scrollHeight > r.clientHeight + 1,
      rammeOy: getComputedStyle(r).overflowY,
      sideRuller: document.documentElement.scrollHeight > innerHeight + 1,
      tabell: t.getBoundingClientRect().height,
      rammeInnside: r.clientHeight,
      rammeBunn: rr.bottom,
      rammeTopp: rr.top,
      vinduHoyde: innerHeight,
      hodeTopp: hode.top,
      rad: rader[0]?.getBoundingClientRect().height ?? 0,
      rader: rader.length,
      venstre: r.scrollLeft,
    }
  })

/** Drar fra midt i Jonas' navn til `tilX` (og `dy` loddrett) i små steg; gir pekerens x ved starten. */
async function draNavn(side: Side, tilX: (x: number) => number, dy = 0) {
  const b = (await side.locator('.kalender .rutenett tbody tr').filter({ has: side.locator(`[data-mal-person="${id(JONAS)}"]`) }).locator('th').boundingBox())!
  const x = b.x + b.width / 2
  const y = b.y + b.height / 2
  await side.mouse.move(x, y)
  await side.mouse.down()
  const mal = tilX(x)
  for (let i = 1; i <= 12; i++) {
    await side.mouse.move(x + ((mal - x) * i) / 12, y + (dy * i) / 12)
    await vent(20)
  }
  await vent(100)
  await side.mouse.up()
  await vent(250)
  return x
}

/** Det enheten husker under nøkkelen. */
const lagretPa = (side: Side, k: string): Promise<string | null> => side.evaluate((k: string) => localStorage.getItem(k), k)

/** Datoen i datooverskriften like til høyre for navnekolonnen. */
const datoVedKanten = (side: Side): Promise<string> =>
  side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
    const kant = r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0) + 52
    return [...r.querySelectorAll<HTMLElement>('[data-dato-hode]')].find((h) => h.getBoundingClientRect().right > kant)?.dataset.datoHode ?? ''
  })

const qa = qapunkter()
const fpunkt = qa.punkt
const miljo = await apneTestmiljo()
const konsoll: string[] = []
async function nySide(valg: Record<string, unknown>): Promise<Side> {
  const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
  side.on('pageerror', (e: Error) => konsoll.push(e.message))
  side.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  return side
}

try {
  rydd()
  // Et par statuser, så pillene synes i bildene.
  for (const [navn, dag, status] of [
    [ALMA, I_DAG, 'ferie'],
    [ALMA, addDays(I_DAG, 1), 'ferie'],
    [JONAS, addDays(I_DAG, 2), 'hjemmekontor'],
  ] as const)
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ('${sandkasse}', '${id(navn)}', '${dag}', '${status}', (personal.oppsett_for('${sandkasse}', '${dag}')).versjon) on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id`,
    )
  const admin = await nySide({ viewport: { width: 1440, height: 900 } })
  qa.side = admin
  // Standardhøyden i vanlig visning, og radene fyller høyden i fullsidevisningen (det enheten husker, nullstilles).
  const nullstillEnheten = () =>
    admin.evaluate(() => {
      for (const k of ['personal.kalender.tidslinje.radhoyde', 'personal.kalender.fullside.radhoyde', 'personal.kalender.fullside.ukehoyde', 'personal.kalender.fullside.tilpass.uke', 'personal.kalender.fullside.tilpass.tidslinje'])
        localStorage.removeItem(k)
    })
  await nullstillEnheten()

  await fpunkt('FS1 vanlig visning: ett loddrett rulleområde (siden), og overskriftene følger med under toppmenyen', async () => {
    const ut: string[] = []
    // Høye rader i tidslinjen (tre ganger), så rutenettet blir høyere enn vinduet.
    await admin.evaluate(() => localStorage.setItem('personal.kalender.tidslinje.radhoyde', '3'))
    // Et lavt vindu, så også uka er høyere enn det.
    await admin.setViewportSize({ width: 1440, height: 640 })
    for (const tast of ['l', 'u'] as const) {
      await tilVisning(admin, tast)
      await admin.evaluate(() => scrollTo(0, 0))
      const for_ = await maal(admin)
      krev(!for_.rammeRuller && for_.rammeOy === 'hidden', `rammen ruller loddrett (${JSON.stringify(for_)})`)
      await admin.evaluate(() => {
        const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
        scrollTo(0, r.getBoundingClientRect().top + scrollY + 160)
      })
      await vent(300)
      const etter = await maal(admin)
      const { toppmeny, linje, klipp } = await admin.evaluate(() => {
        const p = document.createElement('div')
        p.style.height = 'var(--toppmeny-offset)'
        document.body.append(p)
        const h = p.getBoundingClientRect().height
        p.remove()
        // Den lukkede chatboblen står øverst til venstre; går rammen inn under den (tidslinjen), står overskriftene
        // under boblen (personal-design.md §4).
        const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
        const rr = r.getBoundingClientRect()
        const b = document.querySelector<HTMLElement>('.chatboble')?.getBoundingClientRect()
        const under = b && b.width > 0 && b.right > rr.left && b.left < rr.right ? b.bottom + 8 : 0
        return { toppmeny: h, linje: Math.max(h, under), klipp: Number(/inset\(([\d.]+)px/.exec(getComputedStyle(r).clipPath)?.[1] ?? 0) }
      })
      // Under toppmenyen (og boblen), eller ved rammens topp når siden ikke kunne rulles så langt.
      const forventet = Math.max(linje, etter.rammeTopp)
      krev(etter.rammeTopp < toppmeny, `siden ble ikke rullet forbi rammens topp (${Math.round(etter.rammeTopp)} px)`)
      krev(Math.abs(etter.hodeTopp - forventet) <= 2, `overskriftene står ved ${Math.round(etter.hodeTopp)} px, ikke ved ${Math.round(forventet)} px`)
      // Det som er rullet over overskriftene, er klippet bort.
      krev(Math.abs(etter.rammeTopp + klipp - etter.hodeTopp) <= 2, `rammen er klippet ved ${Math.round(etter.rammeTopp + klipp)} px, overskriftene står ved ${Math.round(etter.hodeTopp)} px`)
      await bilde(admin, `fs1-${tast === 'l' ? 'tidslinje' : 'uke'}-siden-rullet`)
      ut.push(`${tast === 'l' ? 'tidslinje' : 'uke'}: tabell ${Math.round(for_.tabell)} px, overskrift ved ${Math.round(etter.hodeTopp)} px`)
      await admin.evaluate(() => scrollTo(0, 0))
    }
    await admin.setViewportSize({ width: 1440, height: 900 })
    await nullstillEnheten()
    return ut.join('; ')
  })

  await fpunkt('FS2 fullsidevisningen dekker vinduet, radene fyller høyden, og posisjonen står', async () => {
    const ut: string[] = []
    for (const tast of ['u', 'l'] as const) {
      await tilVisning(admin, tast)
      const dato = tast === 'l' ? await datoVedKanten(admin) : ''
      await fullsidePa(admin)
      // Toppmenyen er dekket: øverst i vinduet står kalenderens list.
      const overst = await admin.evaluate(() => !!document.elementFromPoint(innerWidth / 2, 8)?.closest('.kalender[data-fullside]'))
      krev(overst, 'kalenderen dekker ikke toppen av vinduet')
      krev(await admin.locator('header.toppmeny').evaluate((el: Element) => !!el.closest('[inert]')), 'toppmenyen er ikke inert')
      const m = await maal(admin)
      krev(!m.sideRuller, 'siden bak ruller')
      krev(!m.rammeRuller, `rutenettet ruller loddrett (${Math.round(m.tabell)} px i ${m.rammeInnside} px)`)
      krev(m.rammeInnside - m.tabell <= 3, `tabellen fyller ikke ned til bunnen (${Math.round(m.tabell)} av ${m.rammeInnside} px)`)
      krev(m.vinduHoyde - m.rammeBunn <= 16, `rammen slutter ${Math.round(m.vinduHoyde - m.rammeBunn)} px over bunnen`)
      if (tast === 'l') {
        const inne = await datoVedKanten(admin)
        krev(inne === dato, `datoen ved kanten flyttet seg: ${dato} → ${inne}`)
      }
      for (const tema of ['light', 'dark'] as const) {
        await admin.emulateMedia({ colorScheme: tema })
        await bilde(admin, `fs2-${tast === 'l' ? 'tidslinje' : 'uke'}-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      }
      await admin.emulateMedia({ colorScheme: 'light' })
      await admin.getByRole('button', { name: 'Avslutt fullsidevisning' }).click()
      await innen(5_000, 'vanlig visning', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      if (tast === 'l') {
        const ute = await datoVedKanten(admin)
        krev(ute === dato, `datoen ved kanten flyttet seg etter fullsidevisningen: ${dato} → ${ute}`)
      }
      ut.push(`${tast === 'l' ? 'tidslinje' : 'uke'}: ${m.rader} rader à ${Math.round(m.rad)} px, ${Math.round(m.tabell)}/${m.rammeInnside} px`)
    }
    return ut.join('; ')
  })

  await fpunkt('FS3 et lavt vindu: radene står i minste høyde, og bare rutenettet ruller', async () => {
    await admin.setViewportSize({ width: 1280, height: 420 })
    const ut: string[] = []
    for (const tast of ['l', 'u'] as const) {
      await tilVisning(admin, tast)
      await fullsidePa(admin)
      const m = await maal(admin)
      krev(m.rammeRuller && !m.sideRuller, `rulleområdene: ${JSON.stringify(m)}`)
      const minst = await admin.evaluate(
        (v: string) => {
          const p = document.createElement('div')
          p.style.height = v
          document.querySelector('.kalender .rutenett-ramme')!.append(p)
          const h = p.getBoundingClientRect().height
          p.remove()
          return h
        },
        tast === 'l' ? 'var(--kal-tidslinje-celle)' : 'var(--kal-celle-hoyde)',
      )
      krev(m.rad >= minst - 1, `radene er lavere enn den minste høyden (${m.rad} < ${minst})`)
      await bilde(admin, `fs3-lavt-${tast === 'l' ? 'tidslinje' : 'uke'}`)
      await admin.keyboard.press('Escape')
      ut.push(`${tast === 'l' ? 'tidslinje' : 'uke'}: rad ${Math.round(m.rad)} px (minst ${Math.round(minst)})`)
    }
    await admin.setViewportSize({ width: 1440, height: 900 })
    return ut.join('; ')
  })

  await fpunkt('FS4 navnekolonnen: sidelengs endrer radhøyden med raden under pekeren, opp og ned ruller, ingen data endres', async () => {
    const for_ = antallOppforinger()
    await tilVisning(admin, 'l')
    await fullsidePa(admin)
    const fylt = await maal(admin)
    const navn = admin.locator('.kalender .rutenett tbody tr').filter({ has: admin.locator(`[data-mal-person="${id(JONAS)}"]`) }).locator('th')
    const b = (await navn.boundingBox())!
    const x = b.x + b.width / 2
    const y = b.y + b.height / 2
    // Et klikk uten bevegelse endrer ingenting.
    await admin.mouse.click(x, y)
    await vent(200)
    krev((await maal(admin)).rad === fylt.rad, 'et klikk i navnekolonnen endret radhøyden')
    // Høyere rader (mot høyre) og panorering oppover i samme bevegelse: raden man holder i, følger pekeren.
    await admin.mouse.move(x, y)
    await admin.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await admin.mouse.move(x + i * 25, y - i * 6)
      await vent(20)
    }
    await vent(100)
    const hoy = await maal(admin)
    const under = (await navn.boundingBox())!
    const py = y - 72
    await admin.mouse.up()
    await vent(200)
    krev(hoy.rad > fylt.rad + 4, `radene ble ikke høyere (${fylt.rad} → ${hoy.rad})`)
    krev(py >= under.y - 2 && py <= under.y + under.height + 2, `raden fulgte ikke pekeren (${Math.round(py)} mot ${Math.round(under.y)}–${Math.round(under.y + under.height)})`)
    krev(hoy.rammeRuller, 'rutenettet ruller ikke loddrett med høye rader')
    // Rett ned: rutenettet ruller (raden følger pekeren nedover), radhøyden står.
    const b2 = (await navn.boundingBox())!
    const topp = await admin.locator('.kalender .rutenett-ramme').evaluate((r: HTMLElement) => r.scrollTop)
    await admin.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await admin.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2 + i * 10)
      await vent(20)
    }
    await vent(100)
    await admin.mouse.up()
    const rullet = await admin.locator('.kalender .rutenett-ramme').evaluate((r: HTMLElement) => r.scrollTop)
    krev(rullet < topp - 40, `rutenettet ble ikke rullet (${topp} → ${rullet})`)
    krev(Math.abs((await maal(admin)).rad - hoy.rad) <= 1, 'radhøyden endret seg ved et drag rett ned')
    // Lavere (mot venstre): lavere rader.
    const b3 = (await navn.boundingBox())!
    await admin.mouse.move(b3.x + b3.width / 2, b3.y + b3.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 10; i++) {
      await admin.mouse.move(b3.x + b3.width / 2 - i * 20, b3.y + b3.height / 2)
      await vent(20)
    }
    await admin.mouse.up()
    await vent(200)
    const lavere = await maal(admin)
    krev(lavere.rad < hoy.rad - 4, `radene ble ikke lavere (${hoy.rad} → ${lavere.rad})`)
    krev(lavere.rad >= fylt.rad - 1 && lavere.rammeInnside - lavere.tabell <= 3, `radene ble lavere enn fyllhøyden (${fylt.rad} → ${lavere.rad}), luft under tabellen (#910)`)
    await bilde(admin, 'fs4-hoye-rader')
    krev(antallOppforinger() === for_, 'gesten endret registreringene')
    // «Tilpass radhøyden» fyller høyden igjen.
    await admin.getByRole('button', { name: /Filtre og valg/ }).click()
    const tilpass = admin.getByRole('button', { name: 'Tilpass radhøyden' })
    krev((await tilpass.getAttribute('aria-pressed')) === 'false', 'Tilpass radhøyden står på etter at radhøyden ble justert')
    await tilpass.click()
    await vent(300)
    const igjen = await maal(admin)
    krev(Math.abs(igjen.rad - fylt.rad) <= 1, `radene fyller ikke høyden igjen (${igjen.rad} mot ${fylt.rad})`)
    await admin.keyboard.press('Escape')
    await admin.keyboard.press('Escape')
    return `fylt ${Math.round(fylt.rad)} px, lavere ${Math.round(lavere.rad)} px, høyere ${Math.round(hoy.rad)} px, tilpasset ${Math.round(igjen.rad)} px`
  })

  await fpunkt('FS4b uka: høyden man velger i navnekolonnen, står etter slippet og etter «Tilpass radhøyden» av og på; tidslinjen fyller fortsatt høyden', async () => {
    await nullstillEnheten()
    await tilVisning(admin, 'u')
    await fullsidePa(admin)
    const fylt = await maal(admin)
    const navn = admin.locator('.kalender .rutenett tbody tr').filter({ has: admin.locator(`[data-mal-person="${id(JONAS)}"]`) }).locator('th')
    const b = (await navn.boundingBox())!
    await admin.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 10; i++) {
      await admin.mouse.move(b.x + b.width / 2 + i * 25, b.y + b.height / 2)
      await vent(20)
    }
    await vent(100)
    const under = await maal(admin)
    await admin.mouse.up()
    await vent(400)
    const etter = await maal(admin)
    krev(under.rad > fylt.rad + 4, `radene ble ikke høyere under draget (${fylt.rad} → ${under.rad})`)
    krev(Math.abs(etter.rad - under.rad) <= 1, `høyden sprang tilbake etter slippet (${under.rad} → ${etter.rad})`)
    // «Tilpass radhøyden» på fyller høyden igjen; av igjen gir den valgte høyden tilbake.
    await admin.getByRole('button', { name: /Filtre og valg/ }).click()
    const tilpass = admin.getByRole('button', { name: 'Tilpass radhøyden' })
    krev((await tilpass.getAttribute('aria-pressed')) === 'false', 'Tilpass radhøyden står på etter at radhøyden ble justert')
    await tilpass.click()
    await vent(300)
    krev(Math.abs((await maal(admin)).rad - fylt.rad) <= 1, 'radene fyller ikke høyden igjen')
    await tilpass.click()
    await vent(300)
    const av = await maal(admin)
    krev(Math.abs(av.rad - etter.rad) <= 1, `den valgte høyden kom ikke tilbake da tilpasningen ble slått av (${etter.rad} mot ${av.rad})`)
    // Tidslinjen har sitt eget valg og fyller fortsatt høyden.
    await admin.keyboard.press('Escape')
    await admin.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await admin.keyboard.press('l')
    await innen(15_000, 'tidslinjen', async () => (await admin.locator('.kalender[data-fullside] .rutenett--tidslinje').count()) > 0)
    await vent(500)
    const linje = await maal(admin)
    krev(linje.rammeInnside - linje.tabell <= 3 && !linje.rammeRuller, `tidslinjen fyller ikke høyden etter valget i uka: ${JSON.stringify(linje)}`)
    await admin.keyboard.press('Escape')
    await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    return `uke: fylt ${Math.round(fylt.rad)} px, under draget ${Math.round(under.rad)}, etter slippet ${Math.round(etter.rad)}, tilpasning av ${Math.round(av.rad)}; tidslinje ${linje.rader} à ${Math.round(linje.rad)} px`
  })

  await fpunkt('FS5 skuffen med pekeren og klikk, Escape lukker skuffen og så fullsidevisningen, F av og på', async () => {
    await tilVisning(admin, 'l')
    await admin.keyboard.press('f')
    await innen(5_000, 'fullsidevisningen med F', async () => (await admin.locator('.kalender[data-fullside]').count()) > 0)
    const knapp = admin.getByRole('button', { name: /Filtre og valg/ })
    const skuff = admin.locator('.fullside__skuff')
    await knapp.hover()
    await innen(2_000, 'skuffen åpnet med pekeren', async () => (await skuff.getAttribute('data-apen')) !== null)
    krev(await admin.getByRole('group', { name: 'Hopp til måned' }).isVisible(), 'hurtignavigasjonen står ikke i skuffen')
    await bilde(admin, 'fs5-skuff')
    // Skuffen legger seg over rutenettet: ingenting flytter seg.
    const ramme = (await admin.locator('.kalender .rutenett-ramme').boundingBox())!
    await admin.mouse.move(ramme.x + ramme.width / 2, ramme.y + ramme.height - 20)
    await innen(2_000, 'skuffen lukket når pekeren gikk', async () => (await skuff.getAttribute('data-apen')) === null)
    const ramme2 = (await admin.locator('.kalender .rutenett-ramme').boundingBox())!
    krev(ramme.y === ramme2.y, 'rutenettet flyttet seg da skuffen ble åpnet')
    await knapp.click()
    await admin.mouse.move(ramme.x + ramme.width / 2, ramme.y + ramme.height - 20)
    await vent(600)
    krev((await skuff.getAttribute('data-apen')) !== null, 'skuffen lukket seg etter et klikk')
    await admin.keyboard.press('Escape')
    await innen(2_000, 'skuffen lukket med Escape', async () => (await skuff.getAttribute('data-apen')) === null)
    krev((await admin.locator('.kalender[data-fullside]').count()) === 1, 'Escape lukket fullsidevisningen sammen med skuffen')
    await admin.keyboard.press('Escape')
    await innen(2_000, 'fullsidevisningen avsluttet med Escape', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    await vent(300)
    krev(admin.url().includes('#/personal/kalender'), `Escape gikk videre fra kalenderen (${admin.url()})`)
    await admin.keyboard.press('f')
    await innen(5_000, 'F igjen', async () => (await admin.locator('.kalender[data-fullside]').count()) > 0)
    await admin.keyboard.press('f')
    await innen(5_000, 'F av', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    return 'ok'
  })

  await fpunkt('FS6 smal berøringsskjerm i mørkt tema', async () => {
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })
    await tilVisning(mobil, 'l')
    await mobil.getByRole('button', { name: 'Fullsidevisning (F)' }).tap()
    await innen(5_000, 'fullsidevisningen', async () => (await mobil.locator('.kalender[data-fullside]').count()) > 0)
    await vent(400)
    const m = await maal(mobil)
    krev(!m.sideRuller && m.rammeInnside - m.tabell <= 3, `mobil: ${JSON.stringify(m)}`)
    const bred = await mobil.evaluate(() => document.querySelector('.fullside__list')!.scrollWidth <= innerWidth)
    krev(bred, 'listen er bredere enn skjermen')
    await bilde(mobil, 'fs6-mobil-tidslinje')
    await mobil.getByRole('button', { name: /Filtre og valg/ }).tap()
    await innen(2_000, 'skuffen med trykk', async () => (await mobil.locator('.fullside__skuff').getAttribute('data-apen')) !== null)
    await bilde(mobil, 'fs6-mobil-skuff')
    await mobil.close()
    return `${m.rader} rader à ${Math.round(m.rad)} px`
  })

  await fpunkt('FS8 «Ny aktivitet» kan fylles ut og lagres i fullsidevisningen', async () => {
    ryddAktivitet()
    await tilVisning(admin, 'u')
    await fullsidePa(admin)
    const ny = admin.getByRole('button', { name: /^Ny aktivitet, / }).first()
    await ny.scrollIntoViewIfNeeded()
    await ny.hover()
    await ny.click()
    const d = admin.getByRole('dialog', { name: 'Ny aktivitet' })
    await innen(5_000, 'vinduet «Ny aktivitet»', () => d.isVisible())
    krev((await d.evaluate((e: HTMLElement) => e.closest('[inert]') === null)) === true, 'vinduet er inert')
    await d.getByLabel('Tittel').fill(FS8_TITTEL)
    await bilde(admin, 'fs8-ny-aktivitet')
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => (await d.count()) === 0)
    const lagret = lokalSql(s, `select count(*) from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${FS8_TITTEL}'`)
    krev(lagret === '1', `aktiviteten ble ikke lagret (${lagret})`)
    krev((await admin.locator('.kalender[data-fullside]').count()) === 1, 'fullsidevisningen ble avsluttet')
    await admin.keyboard.press('Escape')
    await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    ryddAktivitet()
    return 'lagret'
  })

  await fpunkt('FS9 dag og måned i fullsidevisningen står i full høyde og ruller i flaten, på PC og mobil (#910)', async () => {
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const lav = await nySide({ viewport: { width: 1280, height: 560 } })
    const svar: string[] = []
    for (const [side, navn, fullside] of [
      [admin, 'pc', () => fullsidePa(admin)],
      [lav, 'pc-lav', () => fullsidePa(lav)],
      [mobil, 'mobil', async () => {
        await mobil.getByRole('button', { name: 'Fullsidevisning (F)' }).tap()
        await innen(5_000, 'fullsidevisningen', async () => (await mobil.locator('.kalender[data-fullside]').count()) > 0)
        await vent(400)
      }],
    ] as const) {
      for (const [tast, deler] of [
        ['m', '.maned__dag'],
        ['d', '.dag__rad'],
      ] as const) {
        await tilVisning(side, tast)
        await fullside()
        const m = await naturligHoyde(side, VISNINGSROT[tast], deler)
        krev(!m.rotKlemt && m.klemte === 0 && !m.sideRuller, `${navn} ${tast}: ${JSON.stringify(m)}`)
        // Måneden: på mobil og i et lavt vindu ruller listen eller rutenettet i flaten; i et høyt vindu fyller rutenettet høyden.
        if (tast === 'm') krev(navn === 'pc' ? !m.flateRuller && Math.abs(m.ledig) <= 2 : m.flateRuller, `${navn} måned: ${JSON.stringify(m)}`)
        await bilde(side, `fs9-${navn}-${tast === 'm' ? 'maned' : 'dag'}`)
        await side.keyboard.press('f')
        await innen(5_000, 'F av', async () => (await side.locator('.kalender[data-fullside]').count()) === 0)
        svar.push(`${navn} ${tast} ok`)
      }
    }
    await mobil.close()
    await lav.close()
    return svar.join(', ')
  })

  await fpunkt('FS10 uke og tidslinje: radene blir aldri lavere enn at tabellen fyller høyden, med navnekolonnen, håndtaket, en lagret lav høyde eller et høyere vindu (#910)', async () => {
    const svar: string[] = []
    /** Ingen luft under tabellen: den fyller rammen (eller ruller). */
    const utenLuft = async (hva: string) => {
      const m = await maal(admin)
      krev(m.rammeInnside - m.tabell <= 3, `${hva}: luft under tabellen (${Math.round(m.rammeInnside - m.tabell)} px): ${JSON.stringify(m)}`)
      return m
    }
    for (const [tast, lagret, handtak] of [
      ['u', 'personal.kalender.fullside.ukehoyde', 'Radhøyde i uka'],
      ['l', 'personal.kalender.fullside.radhoyde', 'Radhøyde i tidslinjen'],
    ] as const) {
      await nullstillEnheten()
      await tilVisning(admin, tast)
      await fullsidePa(admin)
      const fylt = await utenLuft(`${tast} fylt`)
      // Langt mot venstre i navnekolonnen: radene stopper ved fyllhøyden, også under draget.
      const navn = admin.locator('.kalender .rutenett tbody tr').filter({ has: admin.locator(`[data-mal-person="${id(JONAS)}"]`) }).locator('th')
      const b = (await navn.boundingBox())!
      await admin.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await admin.mouse.down()
      for (let i = 1; i <= 12; i++) {
        await admin.mouse.move(b.x + b.width / 2 - i * 30, b.y + b.height / 2)
        await vent(20)
      }
      await vent(100)
      const under = await utenLuft(`${tast} under draget mot venstre`)
      await admin.mouse.up()
      await vent(300)
      const etter = await utenLuft(`${tast} etter draget mot venstre`)
      krev(Math.abs(under.rad - fylt.rad) <= 1 && Math.abs(etter.rad - fylt.rad) <= 1, `${tast}: radene ble lavere enn fyllhøyden (${fylt.rad} → ${under.rad} → ${etter.rad})`)
      // Høyere i navnekolonnen, så Home og dobbeltklikk i håndtaket: tilbake til fyllhøyden, ikke lavere.
      await admin.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await admin.mouse.down()
      for (let i = 1; i <= 8; i++) {
        await admin.mouse.move(b.x + b.width / 2 + i * 25, b.y + b.height / 2)
        await vent(20)
      }
      await admin.mouse.up()
      await vent(300)
      krev((await maal(admin)).rad > fylt.rad + 4, `${tast}: radene ble ikke høyere`)
      const h = admin.getByRole('separator', { name: handtak })
      await h.focus()
      await admin.keyboard.press('Home')
      await vent(300)
      const home = await utenLuft(`${tast} Home i håndtaket`)
      krev(Math.abs(home.rad - fylt.rad) <= 1, `${tast}: Home ga ${home.rad} mot fyllhøyden ${fylt.rad}`)
      // En lav høyde lagret på enheten (og tilpasningen av) gir fortsatt ingen luft.
      await admin.evaluate(([k, v]: [string, string]) => (localStorage.setItem(k, '1'), localStorage.setItem(v, 'nei')), [lagret, `personal.kalender.fullside.tilpass.${tast === 'u' ? 'uke' : 'tidslinje'}`])
      await admin.keyboard.press('Escape')
      await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      await tilVisning(admin, tast)
      await fullsidePa(admin)
      await utenLuft(`${tast} lagret lav høyde`)
      // Et høyere vindu: radene vokser med.
      await admin.setViewportSize({ width: 1440, height: 1100 })
      await vent(500)
      const hoyt = await utenLuft(`${tast} høyere vindu`)
      await admin.setViewportSize({ width: 1440, height: 900 })
      await vent(300)
      await admin.keyboard.press('Escape')
      await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      svar.push(`${tast}: fylt ${Math.round(fylt.rad)} px, høyere vindu ${Math.round(hoyt.rad)} px`)
    }
    await nullstillEnheten()
    return svar.join('; ')
  })

  await fpunkt('FS11 uke og tidslinje: håndtaket for radhøyden er skjult, også i vanlig visning, men virker med tastaturet (#915, #943)', async () => {
    const svar: string[] = []
    /** Håndtaket under rammen: om det synes, om pekeren treffer det, og om det tar plass under rammen. */
    const handtaket = () =>
      admin.evaluate(() => {
        const flate = document.querySelector<HTMLElement>('.kalender .rutenett-flate')!
        const h = flate.querySelector<HTMLElement>(':scope > .kanthandtak')
        if (!h) return null
        const b = h.getBoundingClientRect()
        const ramme = flate.querySelector<HTMLElement>('.rutenett-ramme')!.getBoundingClientRect()
        const treff = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return {
          synlig: getComputedStyle(h).opacity !== '0',
          treffes: !!treff && h.contains(treff),
          plass: Math.round(flate.getBoundingClientRect().bottom - ramme.bottom),
          fokus: h.matches(':focus-visible'),
        }
      })
    // Vanlig visning: heller ikke der synes håndtaket eller tar plass (#943); radhøyden endres i navnekolonnen (FS12).
    await nullstillEnheten()
    await tilVisning(admin, 'l')
    const vanlig = await handtaket()
    krev(!!vanlig && !vanlig.synlig && !vanlig.treffes && vanlig.plass <= 1, `vanlig tidslinje: ${JSON.stringify(vanlig)}`)
    for (const [tast, navn] of [
      ['u', 'Radhøyde i uka'],
      ['l', 'Radhøyde i tidslinjen'],
    ] as const) {
      await nullstillEnheten()
      await tilVisning(admin, tast)
      await fullsidePa(admin)
      const skjult = await handtaket()
      krev(!!skjult && !skjult.synlig && !skjult.treffes && skjult.plass <= 1, `${tast} fullside: ${JSON.stringify(skjult)}`)
      const fylt = await maal(admin)
      krev(fylt.rammeInnside - fylt.tabell <= 3, `${tast}: luft under tabellen: ${JSON.stringify(fylt)}`)
      await bilde(admin, `fs11-${tast === 'u' ? 'uke' : 'tidslinje'}-uten-handtak`)
      // Med tastaturet: håndtaket kommer fram i fokus, og pil ned (kanten nedover) gjør radene høyere.
      await admin.keyboard.press('Shift')
      await admin.getByRole('separator', { name: navn }).focus()
      const iFokus = await handtaket()
      krev(!!iFokus && iFokus.fokus && iFokus.synlig, `${tast} i fokus: ${JSON.stringify(iFokus)}`)
      await bilde(admin, `fs11-${tast === 'u' ? 'uke' : 'tidslinje'}-tastatur`)
      await admin.keyboard.press('ArrowDown')
      await vent(300)
      krev((await maal(admin)).rad > fylt.rad + 1, `${tast}: pil ned gjorde ikke radene høyere`)
      await admin.keyboard.press('Escape')
      await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      svar.push(`${tast}: skjult, ${Math.round(fylt.rad)} px → høyere med tastaturet`)
    }
    await nullstillEnheten()
    return svar.join('; ')
  })

  await fpunkt('FS12 navnekolonnen endrer radhøyden også i vanlig visning, og ett drag mot vinduets venstre kant gir den laveste (#943)', async () => {
    const svar: string[] = []
    const for_ = antallOppforinger()
    const dra = (tilX: (x: number) => number, dy = 0) => draNavn(admin, tilX, dy)
    const lagret = (k: string) => lagretPa(admin, k)

    // Vanlig tidslinje: navnekolonnen kan gripes, mot høyre høyere rader (opptil tre ganger), husket på enheten.
    await nullstillEnheten()
    await tilVisning(admin, 'l')
    const standard = await maal(admin)
    const peker = await admin.locator('.kalender .rutenett tbody th').first().evaluate((th: HTMLElement) => getComputedStyle(th).cursor)
    krev(peker === 'grab', `pekeren over navnekolonnen er «${peker}», ikke en hånd`)
    await dra((x) => x + 240)
    const hoy = await maal(admin)
    krev(hoy.rad >= 2.8 * standard.rad && (await lagret('personal.kalender.tidslinje.radhoyde')) === '3', `vanlig: ${standard.rad} → ${hoy.rad} px, lagret ${await lagret('personal.kalender.tidslinje.radhoyde')}`)
    krev(hoy.rammeOy === 'hidden' && !hoy.rammeRuller, 'rammen i vanlig visning ruller loddrett')
    await bilde(admin, 'fs12-vanlig-hoye-rader')
    // Mot venstre: navnet står bare noen titalls punkter fra vinduets kant, men ett drag dit gir den laveste høyden.
    const x0 = await dra(() => 8)
    const lav = await maal(admin)
    krev(Math.abs(lav.rad - standard.rad) <= 1 && (await lagret('personal.kalender.tidslinje.radhoyde')) === '1', `vanlig ut fra ${Math.round(x0)} px: ${hoy.rad} → ${lav.rad} px (standard ${standard.rad})`)
    svar.push(`vanlig: ${standard.rad} → ${hoy.rad} px, og tilbake med ${Math.round(x0 - 8)} px til venstre`)
    // Et kort drag mot venstre gjør radene litt lavere, ikke straks lavest.
    await dra((x) => x + 240)
    await dra((x) => x - 10)
    const litt = Number(await lagret('personal.kalender.tidslinje.radhoyde'))
    krev(litt > 1.3 && litt < 3, `10 px mot venstre ga radhøyden ${litt}`)

    // Fullsidevisningen: fra høye rader tilbake til fyllhøyden i ett drag mot kanten.
    await nullstillEnheten()
    await tilVisning(admin, 'l')
    await fullsidePa(admin)
    const fylt = await maal(admin)
    await dra((x) => x + 300)
    const full = await maal(admin)
    krev(full.rad > fylt.rad * 2, `fullside: radene ble ikke høyere (${fylt.rad} → ${full.rad})`)
    await dra(() => 8)
    const tilbake = await maal(admin)
    krev(Math.abs(tilbake.rad - fylt.rad) <= 1, `fullside: ${full.rad} px tilbake til ${tilbake.rad} px, fyllhøyden er ${fylt.rad} px`)
    svar.push(`fullside: ${fylt.rad} → ${full.rad} → ${tilbake.rad} px`)
    await admin.keyboard.press('Escape')
    await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
    krev(antallOppforinger() === for_, 'gesten endret registreringene')
    await nullstillEnheten()
    return svar.join('; ')
  })

  await fpunkt('FS13 uke og tidslinje: uten loddrett rullefelt når tabellen får plass, også når innhold kommer etter hvert eller vinduet blir lavere etter et drag til bunnen; høyere rader ruller (#965)', async () => {
    const svar: string[] = []
    /** Rammen fyller høyden uten noe å rulle til, og uten rullefelt (`overflow-y: hidden`). */
    const utenRullefelt = async (hva: string) => {
      const m = await maal(admin)
      krev(!m.rammeRuller && m.rammeInnside - m.tabell <= 3 && m.rammeOy === 'hidden', `${hva}: ${JSON.stringify(m)}`)
      return m
    }
    /** Ut av fullsidevisningen og inn igjen, så den lagrede høyden leses på nytt. */
    const innIgjen = async (tast: 'u' | 'l') => {
      await admin.keyboard.press('Escape')
      await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      await tilVisning(admin, tast)
      await fullsidePa(admin)
    }
    for (const [tast, lagret, visning, handtak] of [
      ['l', 'personal.kalender.fullside.radhoyde', 'tidslinje', 'Radhøyde i tidslinjen'],
      ['u', 'personal.kalender.fullside.ukehoyde', 'uke', 'Radhøyde i uka'],
    ] as const) {
      await nullstillEnheten()
      await tilVisning(admin, tast)
      await fullsidePa(admin)
      await utenRullefelt(`${visning} fylt`)
      // Innhold som gjør en rad høyere etter at høyden er tilpasset (som aktiviteter eller skrift som kommer senere).
      await admin.evaluate(() => {
        const ekstra = document.createElement('div')
        ekstra.id = 'qa-fs13'
        ekstra.style.height = '60px'
        document.querySelector('.kalender .rutenett-ramme tbody tr td')!.append(ekstra)
      })
      await vent(400)
      await utenRullefelt(`${visning} etter innhold som kom senere`)
      await admin.evaluate(() => document.getElementById('qa-fs13')?.remove())
      await vent(400)
      const fylt = await utenRullefelt(`${visning} etter at innholdet ble borte`)
      const fyll = Number(await admin.locator('.kalender .rutenett-ramme').getAttribute('data-fyll'))
      // En lagret høyere høyde (og tilpasningen av): rammen ruller loddrett.
      await admin.evaluate(([k, v, t]: [string, string, string]) => (localStorage.setItem(k, v), localStorage.setItem(t, 'nei')), [lagret, String(Math.ceil(fyll * 150) / 100), `personal.kalender.fullside.tilpass.${visning}`])
      await innIgjen(tast)
      const hoy = await maal(admin)
      krev(hoy.rammeRuller && hoy.rammeOy === 'auto', `${visning} høyere rader ruller ikke: ${JSON.stringify(hoy)}`)
      // Dratt ned til bunnen i navnekolonnen: den minste høyden lagres, så radene fyller høyden også i et lavere vindu.
      await draNavn(admin, () => 8)
      krev((await lagretPa(admin, lagret)) === '1', `${visning}: lagret ${await lagretPa(admin, lagret)} etter draget til bunnen`)
      await utenRullefelt(`${visning} dratt til bunnen`)
      await admin.setViewportSize({ width: 1440, height: 820 })
      await vent(500)
      const lavere = await utenRullefelt(`${visning} lavere vindu etter draget`)
      await admin.setViewportSize({ width: 1440, height: 900 })
      await vent(300)
      // Fra fyllhøyden: hvert trykk på tastaturet gjør radene høyere, også små steg (Codex på PR #968).
      const fra = await utenRullefelt(`${visning} tilbake i høyere vindu`)
      await admin.getByRole('separator', { name: handtak }).focus()
      await admin.keyboard.press('ArrowDown')
      await vent(300)
      const ett = await maal(admin)
      await admin.keyboard.press('ArrowDown')
      await vent(300)
      const to = await maal(admin)
      krev(ett.rad > fra.rad + 0.5 && to.rad > ett.rad + 0.5, `${visning}: tastaturet ga ${fra.rad} → ${ett.rad} → ${to.rad} px`)
      await bilde(admin, `fs13-${visning}`)
      await admin.keyboard.press('Escape')
      await innen(2_000, 'ut av fullsidevisningen', async () => (await admin.locator('.kalender[data-fullside]').count()) === 0)
      svar.push(`${visning}: ${Math.round(fylt.tabell)}/${fylt.rammeInnside} px, lavere vindu ${Math.round(lavere.tabell)}/${lavere.rammeInnside} px`)
    }
    await nullstillEnheten()
    return svar.join('; ')
  })

  await fpunkt('FS7 ingen feil i konsollen', async () => {
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
