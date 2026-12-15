/**
 * Nettleserkontrollen av tidslinjen (#894, docs/personal-design.md §4
 * «Tidslinje», A-KAL-05) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse:
 *
 * - TL1 årstallet i hjørnet, januar med årstallet og den diskrete linjen ved
 *   årsskiftet, i lyst og mørkt tema;
 * - TL2 sammenhengende rulling fremover og bakover over årsskiftet med
 *   styreflaten (hjulet sidelengs): datoene ved venstre kant går jevnt
 *   fremover eller bakover uten hopp, også når nye måneder tegnes, og
 *   kalenderen viser aldri «Henter kalenderen» underveis;
 * - TL2b hjulet uten pauser over flere vinduer, også på en bred skjerm (2560 px)
 *   med Helg skjult: rullingen står aldri ved enden av det tegnede;
 * - TL3 hurtignavigasjonen: årsvelgeren og en måned går rett dit, med
 *   årstallet i hjørnet og tittelen, og «I dag» tilbake;
 * - TL4 posisjonen står når en status endres, når en annen endrer kalenderen
 *   (dørklokken) og når Helg skjules og vises igjen;
 * - TL5 smal berøringsskjerm i mørkt tema: hurtignavigasjonen bryter linjen
 *   uten sidelengs rulling av siden, og årstallet følger rullingen over
 *   årsskiftet;
 * - TL7 ingen biter av statuser blir liggende igjen ved venstre kant når
 *   tidslinjen panoreres til høyre forbi mange piller (#943);
 * - TL8 rullefeltet dras bakover og fremover forbi enden av det tegnede uten
 *   hopp: tidslinjen går bare så langt pekeren drar (#949);
 * - TL9 «I dag» ruller dagen i dag til midten av det som synes, fra et annet
 *   år, fra en dato i det samme vinduet og når dagen i dag alt synes (ved
 *   venstre kant og litt inn), og «I dag» peker ikke lenger
 *   noen vei (#974);
 * - TL10 når rullingen når enden av det tegnede før månedene bak den er
 *   hentet, står venteindikatoren ved den kanten til de kommer, og et hopp
 *   viser den med en gang på siden det hoppes mot (#974);
 * - TL6 ingen feil i konsollen.
 *
 * Periodegestene over årsskiftet står i `personalgenerelleperiodergester.ts`
 * (GP5g), og Forrige/Neste over årsskiftet i `personalvisningsdetaljer.ts`
 * (E9).
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=TL2,TL4] npx vite-node src/__tests__/qa/personaltidslinjenettleser.ts
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
const { sql, id, celle, boble, lukkBoble, tilKalenderen, statusI } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const AAR = Number(I_DAG.slice(0, 4))
const NYTTAR = `${AAR + 1}-01-01`
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'

/** Registreringene i Sandkasse fra 70 dager før i dag, visningsvalgene (Helg, som TL4 bytter) og «Vis som». */
function rydd() {
  sql(`delete from personal.statusserier where fagmiljo_id = '${sandkasse}'; delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(I_DAG, -70)}'`)
  lokalSql(s, `delete from public.brukerinnstillinger where bruker_id = '${adminId}' and nokkel = 'personal.kalender.${sandkasse}'`)
  glemVisSom(s, adminId)
}

/** Tidslinjen på datoen (åpnet som dag fra adressen, så L). */
async function tilTidslinjen(side: Side, dato: string) {
  await tilKalenderen(side, `#/personal/kalender/dag/${dato}`)
  await side.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await side.keyboard.press('l')
  await innen(15_000, 'tidslinjen', async () => (await side.locator('.kalender .rutenett--tidslinje').count()) > 0)
  await vent(500)
}

/** Det som står ved venstre kant: datoen 52 px til høyre for navnekolonnen (der tidslinjen måler den synlige dagen), årstallet i hjørnet, rullingen og vinduets første dato. */
const sikt = (side: Side): Promise<{ dato: string; x: number; aar: string; rull: number; start: string; tittel: string }> =>
  side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
    const kant = r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0) + 52
    const hoder = [...r.querySelectorAll<HTMLElement>('[data-dato-hode]')]
    const h = hoder.find((x) => x.getBoundingClientRect().right > kant)!
    return {
      dato: h.dataset.datoHode!,
      x: Math.round(h.getBoundingClientRect().left),
      aar: r.querySelector('.tidslinje__aar')?.textContent ?? '',
      rull: Math.round(r.scrollLeft),
      start: hoder[0]!.dataset.datoHode!,
      tittel: document.querySelector('.kal__tittel')?.textContent ?? '',
    }
  })

/** Det som måles i en bilderute: datoen ved venstre kant, vinduets første dato, rullingen og hvor langt den kan gå. */
interface Maal {
  dato: string
  start: string
  rull: number
  maks: number
}

/**
 * Datoen ved venstre kant og vinduets første dato i hver bilderute mens `arbeid` går, og om kalenderen noen gang viste
 * «Henter kalenderen».
 */
async function maalUnderveis(side: Side, arbeid: () => Promise<void>): Promise<{ maal: Maal[]; henter: boolean }> {
  await side.evaluate(() => {
    const w = window as unknown as { __tl: Maal[]; __tlHenter: boolean; __tlStopp: boolean }
    w.__tl = []
    w.__tlHenter = false
    w.__tlStopp = false
    const steg = () => {
      if (w.__tlStopp) return
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')
      if (document.querySelector('.kal__henter')) w.__tlHenter = true
      if (r) {
        const kant = r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0) + 52
        const hoder = r.querySelectorAll<HTMLElement>('[data-dato-hode]')
        let h: HTMLElement | undefined
        for (const x of hoder)
          if (x.getBoundingClientRect().right > kant) {
            h = x
            break
          }
        if (h) w.__tl.push({ dato: h.dataset.datoHode!, start: hoder[0]!.dataset.datoHode!, rull: r.scrollLeft, maks: r.scrollWidth - r.clientWidth })
      }
      requestAnimationFrame(steg)
    }
    requestAnimationFrame(steg)
  })
  await arbeid()
  return side.evaluate(() => {
    const w = window as unknown as { __tl: Maal[]; __tlHenter: boolean; __tlStopp: boolean }
    w.__tlStopp = true
    return { maal: w.__tl, henter: w.__tlHenter }
  })
}

const dagerMellom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

const qa = qapunkter()
const tpunkt = qa.punkt
// Rullefeltene tegnes, så TL8 kan dra i dem.
const miljo = await apneTestmiljo({ rullefelt: true })
const konsoll: string[] = []
const lyttEtterFeil = (side: Side) => {
  side.on('pageerror', (e: Error) => konsoll.push(e.message))
  side.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
}
async function nySide(valg: Record<string, unknown>): Promise<Side> {
  const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
  lyttEtterFeil(side)
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  return side
}

try {
  rydd()
  // Noen statuser på begge sider av nyttår, så det er noe å se og noe som hentes.
  for (const [navn, dag, status] of [
    [ALMA, addDays(NYTTAR, -3), 'ferie'],
    [ALMA, addDays(NYTTAR, -2), 'ferie'],
    [JONAS, addDays(NYTTAR, 2), 'hjemmekontor'],
    [JONAS, addDays(NYTTAR, 40), 'hjemmekontor'],
  ] as const)
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ('${sandkasse}', '${id(navn)}', '${dag}', '${status}', (personal.oppsett_for('${sandkasse}', '${dag}')).versjon) on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id`,
    )
  const admin = await nySide({ viewport: { width: 1440, height: 900 } })
  qa.side = admin
  logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, nyttår ${NYTTAR}`)

  await tpunkt('TL1 årstallet i hjørnet, januar med året og linjen ved årsskiftet, lyst og mørkt', async () => {
    await tilTidslinjen(admin, addDays(NYTTAR, -10))
    const m = await sikt(admin)
    krev(m.aar === String(AAR), `årstallet i hjørnet er «${m.aar}», ikke ${AAR}`)
    krev((await admin.getByRole('button', { name: `Januar ${AAR + 1}`, exact: true }).innerText()) === `Januar ${AAR + 1}`, 'januar uten årstall')
    const linje = await admin.evaluate((d: string) => {
      const th = document.querySelector<HTMLElement>(`[data-dato-hode="${d}"]`)!
      const st = getComputedStyle(th)
      return { klasse: th.classList.contains('aarsskifte'), bredde: st.borderLeftWidth, farge: st.borderLeftColor }
    }, NYTTAR)
    krev(linje.klasse && parseFloat(linje.bredde) >= 1, `ingen linje ved årsskiftet (${JSON.stringify(linje)})`)
    for (const tema of ['light', 'dark'] as const) {
      await admin.emulateMedia({ colorScheme: tema })
      await bilde(admin, `tl1-arsskifte-${tema === 'light' ? 'lyst' : 'moerkt'}`)
    }
    await admin.emulateMedia({ colorScheme: 'light' })
    return `${m.dato} ${m.aar}; linjen ${linje.bredde} ${linje.farge}`
  })

  await tpunkt('TL2 sammenhengende rulling fremover og bakover over årsskiftet, uten hopp og uten «Henter kalenderen»', async () => {
    const fra = `${AAR}-10-01`
    await tilTidslinjen(admin, fra)
    const r = admin.locator('.tidslinje__ramme')
    const b = (await r.boundingBox())!
    await admin.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    const ut: string[] = []
    for (const retning of [1, -1] as const) {
      const for_ = await sikt(admin)
      const { maal, henter } = await maalUnderveis(admin, async () => {
        // Som en styreflate: korte sveip med små pauser, og en lengre pause nå og da.
        for (let i = 0; i < 60; i++) {
          await admin.mouse.wheel(retning * 240, 0)
          await vent(i % 10 === 9 ? 500 : 40)
        }
        await vent(800)
      })
      const etter = await sikt(admin)
      krev(!henter, '«Henter kalenderen» kom underveis')
      const vinduer = new Set(maal.map((x: { start: string }) => x.start))
      krev(vinduer.size > 1, `vinduet ble aldri flyttet (${[...vinduer].join(', ')})`)
      // Datoen ved venstre kant går bare den ene veien, og aldri mer enn noen dager mellom to bilderuter.
      let verst = 0
      for (let i = 1; i < maal.length; i++) {
        const d = dagerMellom(maal[i - 1]!.dato, maal[i]!.dato) * retning
        krev(d >= 0, `datoen ved kanten gikk feil vei: ${maal[i - 1]!.dato} → ${maal[i]!.dato}`)
        verst = Math.max(verst, d)
      }
      krev(verst <= 20, `hopp på ${verst} dager mellom to bilderuter`)
      const over = Math.sign(Number(etter.dato.slice(0, 4)) - Number(for_.dato.slice(0, 4))) === retning
      krev(over, `kom ikke over årsskiftet: ${for_.dato} → ${etter.dato}`)
      krev(etter.aar === etter.dato.slice(0, 4), `årstallet i hjørnet er ${etter.aar} ved ${etter.dato}`)
      await bilde(admin, `tl2-rullet-${retning === 1 ? 'frem' : 'tilbake'}`)
      ut.push(`${for_.dato} → ${etter.dato} (${maal.length} bilder, ${vinduer.size} vinduer, største steg ${verst} d)`)
    }
    return ut.join('; ')
  })

  /**
   * Hjulet uten pauser (120 px hver bilderute) over flere vinduer i `retning`: rullingen står aldri ved enden av det
   * tegnede mens hjulet går, og datoen ved kanten går jevnt.
   */
  async function rullUtenPauser(retning: 1 | -1, steg: number) {
    const for_ = await sikt(admin)
    const { maal, henter } = await maalUnderveis(admin, async () => {
      for (let i = 0; i < steg; i++) {
        await admin.mouse.wheel(retning * 120, 0)
        await vent(16)
      }
    })
    const etter = await sikt(admin)
    krev(!henter, '«Henter kalenderen» kom underveis')
    // Den siste bilderuten kan stå etter at hjulet har stoppet; resten skal aldri stå ved enden.
    const ved = maal.slice(0, -1).filter((m) => (retning === 1 ? m.rull >= m.maks - 1 : m.rull <= 1))
    krev(!ved.length, `rullingen sto ved enden i ${ved.length} bilderuter (${ved.slice(0, 3).map((m) => `${m.dato} ${Math.round(m.rull)}/${m.maks}`).join(', ')})`)
    const vinduer = new Set(maal.map((x) => x.start))
    krev(vinduer.size > 2, `vinduet ble flyttet for sjelden (${[...vinduer].join(', ')})`)
    return `${for_.dato} → ${etter.dato} (${maal.length} bilder, ${vinduer.size} vinduer)`
  }

  await tpunkt('TL2b hjulet uten pauser fremover og bakover over flere vinduer, og på en bred skjerm med Helg skjult', async () => {
    const ut: string[] = []
    for (const [bredde, helg] of [
      [1440, true],
      [2560, false],
    ] as const) {
      await admin.setViewportSize({ width: bredde, height: 900 })
      await tilTidslinjen(admin, `${AAR}-10-01`)
      if (!helg) {
        await admin.getByRole('button', { name: /Helg/ }).first().click()
        await vent(600)
      }
      const r = (await admin.locator('.tidslinje__ramme').boundingBox())!
      await admin.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
      ut.push(`${bredde} px${helg ? '' : ' uten helg'}: ${await rullUtenPauser(1, 250)}; ${await rullUtenPauser(-1, 250)}`)
      if (!helg) await admin.getByRole('button', { name: /Helg/ }).first().click()
    }
    await admin.setViewportSize({ width: 1440, height: 900 })
    return ut.join(' | ')
  })

  await tpunkt('TL3 hurtignavigasjonen går til en måned i et annet år, og «I dag» tilbake', async () => {
    await tilTidslinjen(admin, I_DAG)
    const hopp = admin.getByRole('group', { name: 'Hopp til måned' })
    await hopp.getByRole('button', { name: /^Neste år/ }).click()
    await hopp.getByRole('button', { name: /^Neste år/ }).click()
    await hopp.getByRole('button', { name: `Gå til mars ${AAR + 2}` }).click()
    const mal = `${AAR + 2}-03-01`
    await innen(15_000, `mars ${AAR + 2} ved venstre kant`, async () => (await sikt(admin)).dato === mal)
    const m = await sikt(admin)
    krev(m.aar === String(AAR + 2), `årstallet i hjørnet er ${m.aar}`)
    krev(m.tittel.startsWith(`Mars ${AAR + 2}`), `tittelen er «${m.tittel}»`)
    krev((await hopp.getByRole('button', { name: `Gå til mars ${AAR + 2}` }).getAttribute('aria-current')) === 'date', 'mars er ikke markert som måneden som vises')
    await bilde(admin, 'tl3-hopp')
    await admin.getByRole('button', { name: 'I dag', exact: true }).click()
    await innen(15_000, 'tilbake til i dag', async () => (await admin.locator('.tidslinje__dato.idag').isVisible()) && (await sikt(admin)).aar === String(AAR))
    // Fokuset står på dagens dato også når vinduet rundt den måtte hentes og tegnes først.
    await innen(5_000, 'fokuset på i dag', async () =>
      admin.evaluate((d: string) => {
        const el = document.activeElement
        return !!el && (el.getAttribute('data-mal-dato') === d || el.getAttribute('data-dato-hode') === d || !!el.closest(`[data-dato-hode="${d}"]`))
      }, I_DAG),
    )
    const tilbake = await sikt(admin)
    return `${m.dato} (${m.tittel.trim()}), så ${tilbake.dato}`
  })

  await tpunkt('TL4 posisjonen står når en status endres, når en annen endrer kalenderen, og når Helg skjules og vises', async () => {
    const dato = addDays(NYTTAR, 31)
    await tilTidslinjen(admin, dato)
    const for_ = await sikt(admin)
    const ut: string[] = [`${for_.dato} ved ${for_.x}`]
    // En status i en celle litt inn i det synlige.
    const dag = addDays(for_.dato, 3)
    await celle(admin, ALMA, dag).click()
    await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
    await boble(admin).getByRole('button', { name: 'Hjemmekontor', exact: true }).click()
    await innen(10_000, 'lagret', async () => statusI(ALMA, dag) === 'hjemmekontor')
    await lukkBoble(admin).catch(() => undefined)
    await vent(800)
    const etterEndring = await sikt(admin)
    krev(etterEndring.dato === for_.dato && Math.abs(etterEndring.x - for_.x) <= 1, `endringen flyttet tidslinjen: ${JSON.stringify(etterEndring)}`)
    ut.push('endret')
    // En annen endrer en dag i det samme vinduet (dørklokken henter måneden på nytt).
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ('${sandkasse}', '${id(JONAS)}', '${addDays(dag, 1)}', 'ferie', (personal.oppsett_for('${sandkasse}', '${dag}')).versjon) on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id`,
    )
    await innen(15_000, 'endringen fra den andre', async () => (await celle(admin, JONAS, addDays(dag, 1)).getAttribute('aria-label'))?.includes('Ferie') ?? false)
    await vent(500)
    const etterAndre = await sikt(admin)
    krev(etterAndre.dato === for_.dato && Math.abs(etterAndre.x - for_.x) <= 1, `oppdateringen flyttet tidslinjen: ${JSON.stringify(etterAndre)}`)
    ut.push('oppdatert')
    // Helg av og på: dagen ved kanten (eller den neste viste) står der den sto.
    for (const gang of ['skjult', 'vist']) {
      await admin.getByRole('button', { name: /Helg/ }).first().click()
      await vent(600)
      const m = await sikt(admin)
      krev(m.dato >= for_.dato && dagerMellom(for_.dato, m.dato) <= 2 && Math.abs(m.x - for_.x) <= 40, `helgen ${gang}: ${JSON.stringify(m)}`)
      ut.push(`helg ${gang}: ${m.dato}`)
    }
    await bilde(admin, 'tl4-posisjon')
    return ut.join(', ')
  })

  await tpunkt('TL5 smal berøringsskjerm i mørkt tema: hurtignavigasjonen uten sidelengs rulling, årstallet følger over årsskiftet', async () => {
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })
    await tilTidslinjen(mobil, addDays(NYTTAR, -12))
    const side = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, vindu: document.documentElement.clientWidth }))
    krev(side.side <= side.vindu, `siden ruller sidelengs (${side.side} px i ${side.vindu} px)`)
    const hopp = (await mobil.getByRole('group', { name: 'Hopp til måned' }).boundingBox())!
    krev(hopp.x >= 0 && hopp.x + hopp.width <= side.vindu + 1, `hurtignavigasjonen går utenfor skjermen (${JSON.stringify(hopp)})`)
    const for_ = await sikt(mobil)
    await bilde(mobil, 'tl5-mobil-for')
    // Fingeren drar tidslinjen mot venstre, i små steg, over nyttår.
    for (let i = 0; i < 12; i++) {
      await mobil.evaluate(() => document.querySelector<HTMLElement>('.tidslinje__ramme')!.scrollBy(120, 0))
      await vent(60)
    }
    await vent(800)
    const etter = await sikt(mobil)
    krev(etter.dato >= NYTTAR && etter.aar === String(AAR + 1), `årstallet fulgte ikke: ${for_.dato} ${for_.aar} → ${etter.dato} ${etter.aar}`)
    await bilde(mobil, 'tl5-mobil-etter')
    await mobil.close()
    return `${for_.dato} ${for_.aar} → ${etter.dato} ${etter.aar}`
  })

  await tpunkt('TL7 ingen biter av statuser blir liggende igjen ved venstre kant når tidslinjen panoreres til høyre (#943)', async () => {
    const side = await nySide({ viewport: { width: 1440, height: 900 } })
    qa.side = side
    // Tredagers ferier for Alma og Jonas hver uke i et halvt år: mange piller som rulles forbi navnekolonnen.
    const rader: string[] = []
    for (const [i, navn] of [ALMA, JONAS].entries())
      for (let u = 0; u < 26; u++)
        for (let k = 0; k < 3; k++) {
          const d = addDays(I_DAG, u * 7 + i * 2 + k)
          rader.push(`('${sandkasse}', '${id(navn)}', '${d}', 'ferie', (personal.oppsett_for('${sandkasse}', '${d}')).versjon)`)
        }
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ${rader.join(', ')} on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id`,
    )
    await tilTidslinjen(side, I_DAG)
    /** Innhold i en pille som synes utenfor pillen selv, i den synlige delen av rammen (til høyre for navnekolonnen). */
    const rusk = () =>
      side.evaluate(() => {
        const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const rr = r.getBoundingClientRect()
        const venstre = rr.left + (Number(r.dataset.rull) || 0)
        const funn: string[] = []
        for (const inn of r.querySelectorAll<HTMLElement>('.statuspille__innhold')) {
          const pille = inn.parentElement!
          const p = pille.getBoundingClientRect()
          const klippet = getComputedStyle(pille).overflow !== 'visible'
          const i = inn.getBoundingClientRect()
          // Det av innholdet som synes: innenfor rammens synlige del, og innenfor pillen når den klipper.
          const fra = Math.max(i.left, venstre, klippet ? p.left : -Infinity)
          const til = Math.min(i.right, rr.right, klippet ? p.right : Infinity)
          const utenfor = Math.max(0, Math.min(til, p.left) - fra) + Math.max(0, til - Math.max(fra, p.right))
          if (til - fra > 0.5 && utenfor > 0.5) funn.push(`${Math.round(fra)}–${Math.round(til)} utenfor ${Math.round(p.left)}–${Math.round(p.right)}`)
        }
        return funn
      })
    const ved: string[] = []
    for (let i = 0; i < 16; i++) {
      await side.locator('.tidslinje__ramme').evaluate((r: HTMLElement) => (r.scrollLeft += 350))
      await vent(120)
      ved.push(...(await rusk()))
    }
    await vent(400)
    ved.push(...(await rusk()))
    await bilde(side, 'tl7-etter-panorering')
    krev(ved.length === 0, `${ved.length} biter utenfor pillene: ${ved.slice(0, 5).join('; ')}`)
    return `16 steg à 350 px uten rusk`
  })

  await tpunkt('TL8 rullefeltet dras bakover og fremover over vinduets ende uten hopp (#949)', async () => {
    const side = await nySide({ viewport: { width: 1440, height: 900 } })
    qa.side = side
    await tilTidslinjen(side, I_DAG)
    const r = side.locator('.tidslinje__ramme')
    const felt = await r.evaluate((el: HTMLElement) => el.offsetHeight - el.clientHeight - el.clientTop * 2)
    krev(felt > 0, 'rammen har ikke noe rullefelt å dra i (nettleseren skjuler det)')
    /** Midten av håndtaket i rullefeltet, regnet ut av rullingen (skinnen er trukket inn fra endene). */
    const handtak = () =>
      r.evaluate((el: HTMLElement) => {
        const b = el.getBoundingClientRect()
        const innrykk = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--runding-kort')) || 0
        const skinne = el.clientWidth - 2 * innrykk
        const lengde = Math.max(20, (skinne * el.clientWidth) / el.scrollWidth)
        const maks = el.scrollWidth - el.clientWidth
        return { x: b.left + el.clientLeft + innrykk + (maks ? (el.scrollLeft / maks) * (skinne - lengde) : 0) + lengde / 2, y: b.bottom - el.clientTop - (el.offsetHeight - el.clientHeight - el.clientTop * 2) / 2 }
      })
    const ut: string[] = []
    // Bakover til enden av det tegnede, slipp og bakover igjen (vinduet er flyttet), så fremover.
    const ender: string[] = []
    for (const retning of [-1, -1, 1] as const) {
      const for_ = await sikt(side)
      const h = await handtak()
      await side.mouse.move(h.x, h.y)
      const { maal } = await maalUnderveis(side, async () => {
        await side.mouse.down()
        // Pekeren dras sakte mot enden av feltet og holdes der en stund, som når man leter seg bakover.
        for (let i = 1; i <= 60; i++) {
          await side.mouse.move(h.x + retning * Math.min(i * 12, 700), h.y)
          await vent(30)
        }
        for (let i = 0; i < 20; i++) {
          await side.mouse.move(h.x + retning * (700 + (i % 2)), h.y)
          await vent(60)
        }
        await side.mouse.up()
        await vent(800)
      })
      const etter = await sikt(side)
      let verst = 0
      for (let i = 1; i < maal.length; i++) {
        const d = dagerMellom(maal[i - 1]!.dato, maal[i]!.dato) * retning
        krev(d >= -1, `datoen ved kanten gikk feil vei: ${maal[i - 1]!.dato} → ${maal[i]!.dato}`)
        verst = Math.max(verst, d)
      }
      const lengst = dagerMellom(for_.dato, etter.dato) * retning
      krev(lengst > 0, `tidslinjen flyttet seg ikke: ${for_.dato} → ${etter.dato}`)
      // Rullefeltet dekker høyst vinduet som sto da man begynte å dra (under et år).
      krev(lengst <= 300, `tidslinjen hoppet ${lengst} dager: ${for_.dato} → ${etter.dato}`)
      krev(verst <= 40, `hopp på ${verst} dager mellom to bilderuter`)
      await bilde(side, `tl8-rullefelt-${ender.length + 1}-${retning === 1 ? 'frem' : 'tilbake'}`)
      ut.push(`${for_.dato} → ${etter.dato} (${lengst} d, største steg ${verst} d)`)
      ender.push(etter.dato)
    }
    krev(ender[1]! < ender[0]!, `kom ikke lenger bakover etter at feltet var sluppet: ${ender[0]} → ${ender[1]}`)
    await side.close()
    qa.side = admin
    return ut.join('; ')
  })

  /** Hvor langt dagen i dag står fra midten av det som synes til høyre for navnekolonnen, og kolonnebredden, i px. */
  const fraMidten = (side: Side) =>
    side.evaluate((d: string) => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      const rr = r.getBoundingClientRect()
      const midt = (rr.left + (Number(r.dataset.rull) || 0) + rr.left + r.clientWidth) / 2
      const th = r.querySelector<HTMLElement>(`[data-dato-hode="${d}"]`)
      if (!th) return null
      const b = th.getBoundingClientRect()
      return { avvik: Math.round(b.left + b.width / 2 - midt), bredde: Math.round(b.width) }
    }, I_DAG)

  await tpunkt('TL9 «I dag» ruller dagen i dag til midten, fra et annet år, fra det samme vinduet og når den alt synes (#974)', async () => {
    const ut: string[] = []
    for (const [navn, fra, fil] of [
      ['annet år', `${AAR + 2}-03-01`, 'fra-annet-aar'],
      ['samme vindu', addDays(I_DAG, 40), 'samme-vindu'],
      // Dagen i dag synes alt: ved venstre kant (slik tidslinjen åpner på i dag) og litt inn.
      ['synlig ved kanten', I_DAG, 'synlig-ved-kanten'],
      ['synlig 10 dager unna', addDays(I_DAG, -10), 'synlig-10-dager'],
      ['synlig 25 dager unna', addDays(I_DAG, -25), 'synlig-25-dager'],
    ] as const) {
      await tilTidslinjen(admin, fra)
      await admin.getByRole('button', { name: 'I dag', exact: true }).click()
      await innen(15_000, `i dag midt i (${navn})`, async () => {
        const m = await fraMidten(admin)
        return !!m && Math.abs(m.avvik) <= m.bredde
      })
      // Den myke rullingen er ferdig og står der.
      await vent(800)
      const m = (await fraMidten(admin))!
      krev(Math.abs(m.avvik) <= m.bredde, `i dag står ${m.avvik} px fra midten (${navn})`)
      const pil = await admin.getByRole('button', { name: 'I dag', exact: true }).getAttribute('data-retning')
      krev(!pil, `«I dag» peker ${pil} når dagen i dag synes (${navn})`)
      await bilde(admin, `tl9-i-dag-${fil}`)
      ut.push(`${navn}: ${m.avvik} px fra midten (kolonne ${m.bredde} px)`)
    }
    // På en smal skjerm.
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await tilTidslinjen(mobil, addDays(I_DAG, 60))
    await mobil.getByRole('button', { name: 'I dag', exact: true }).click()
    await innen(15_000, 'i dag midt i (mobil)', async () => {
      const m = await fraMidten(mobil)
      return !!m && Math.abs(m.avvik) <= m.bredde
    })
    await vent(800)
    const m = (await fraMidten(mobil))!
    krev(Math.abs(m.avvik) <= m.bredde, `i dag står ${m.avvik} px fra midten på mobil`)
    await bilde(mobil, 'tl9-i-dag-mobil')
    await mobil.close()
    ut.push(`mobil: ${m.avvik} px`)
    return ut.join('; ')
  })

  await tpunkt('TL10 venteindikatoren ved kanten som hentes, når rullingen når enden og ved et hopp (#974)', async () => {
    const side = await nySide({ viewport: { width: 1440, height: 900 } })
    qa.side = side
    await tilTidslinjen(side, I_DAG)
    await vent(1500)
    // Kalenderen hentes tregt herfra, så rullingen når enden av det tegnede før de neste månedene er hentet.
    const TREG = '**/rest/v1/rpc/personal_kalender'
    await side.route(TREG, async (rute: Side) => {
      await vent(3000)
      await rute.continue().catch(() => undefined)
    })
    const lasting = (sideNavn: 'venstre' | 'hoyre') => side.locator(`.tidslinje__lasting[data-side="${sideNavn}"] .ventefelt__tekst`)
    const r = (await side.locator('.tidslinje__ramme').boundingBox())!
    await side.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    const ut: string[] = []
    let funnet = false
    for (let i = 0; i < 600 && !funnet; i++) {
      await side.mouse.wheel(240, 0)
      await vent(16)
      if (i % 10 === 9) funnet = await lasting('hoyre').isVisible()
    }
    await innen(3_000, 'venteindikatoren til høyre', () => lasting('hoyre').isVisible())
    const ved = await side.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      return { rull: Math.round(el.scrollLeft), maks: el.scrollWidth - el.clientWidth }
    })
    krev(ved.rull >= ved.maks - 48, `indikatoren står før rullingen er ved enden (${ved.rull}/${ved.maks})`)
    krev((await lasting('hoyre').innerText()).includes('Henter senere måneder'), 'feil tekst ved indikatoren')
    await bilde(side, 'tl10-kant-hoyre')
    for (const tema of ['dark'] as const) {
      await side.emulateMedia({ colorScheme: tema })
      await bilde(side, 'tl10-kant-hoyre-moerkt')
    }
    await side.emulateMedia({ colorScheme: 'light' })
    // Når månedene er hentet, forsvinner den, og man kan rulle videre.
    await innen(15_000, 'indikatoren borte', async () => (await side.locator('.tidslinje__lasting').count()) === 0)
    const etter = await side.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      return { rull: Math.round(el.scrollLeft), maks: el.scrollWidth - el.clientWidth }
    })
    krev(etter.rull < etter.maks - 48, `kan ikke rulle videre etter hentingen (${etter.rull}/${etter.maks})`)
    ut.push(`høyre ved ${ved.rull}/${ved.maks}, så ${etter.rull}/${etter.maks}`)
    // Et hopp langt bakover: indikatoren til venstre med en gang (etter den korte ventetiden).
    const hopp = side.getByRole('group', { name: 'Hopp til måned' })
    await hopp.getByRole('button', { name: /^Forrige år/ }).click()
    await hopp.getByRole('button', { name: /^Forrige år/ }).click()
    await hopp.getByRole('button', { name: `Gå til mars ${AAR - 1}` }).click()
    await innen(3_000, 'venteindikatoren til venstre', () => lasting('venstre').isVisible())
    krev((await lasting('venstre').innerText()).includes('Henter tidligere måneder'), 'feil tekst ved indikatoren til venstre')
    await bilde(side, 'tl10-hopp-venstre')
    await innen(15_000, `mars ${AAR - 1} ved venstre kant`, async () => (await sikt(side)).dato === `${AAR - 1}-03-01`)
    krev((await side.locator('.tidslinje__lasting').count()) === 0, 'indikatoren står igjen etter hoppet')
    ut.push('hopp til venstre')
    await side.unroute(TREG)
    await side.close()
    qa.side = admin
    return ut.join('; ')
  })

  await tpunkt('TL6 ingen feil i konsollen', async () => {
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
