/**
 * Nettleserkontrollen av egen rad øverst i kalenderen (#901, del D av #897)
 * i det lokale testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer
 * og medarbeidere i Sandkasse:
 *
 * Sandkasse har bare syntetiske medarbeidere, så qa-admin har ingen egen rad
 * der; kontrollen ser kalenderen «Vis som» kollegaen Alma Berg, som da er egen
 * medarbeider (som i appen).
 *
 * - MR1 uka: egen rad (Alma) står øverst, rett under aktivitetsraden, med
 *   et svakt slør over hele raden (også helgen) og strek og fyll i
 *   navnekolonnen; i dag, pekeren og statusene står tydelig over sløret,
 *   i lyst og mørkt tema;
 * - MR2 uka: egen rad står øverst også når man selv er borte hele uken, og
 *   de andre som er borte hele uken, står under skillet;
 * - MR3 tidslinjen: egen rad øverst og fremhevet, med siktet over sløret,
 *   i lyst og mørkt tema;
 * - MR4 «Vis som» en annen kollega: den medarbeiderens rad står øverst og er
 *   fremhevet, ikke Almas; uten «Vis som» (ingen egen medarbeider i
 *   Sandkasse) er ingen rad fremhevet.
 *
 * Dagens dato settes ikke; statusene legges i inneværende uke og fjernes før
 * og etter.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=MR1,MR3] npx vite-node src/__tests__/qa/personalegenradnettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
// Funksjonene under utprøving i Sandkasse (gjentakelsene og aktivitetsraden).
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
const { sql, id, tilKalenderen, visSomKollega, avsluttVisSom } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(I_DAG)
const UKA = [0, 1, 2, 3, 4, 5, 6].map((d) => addDays(MAN, d))
const ALMA = 'Alma Berg'
const SANNA = 'Sanna Myhre'
const meg = id(ALMA)
krev(meg, `${ALMA} finnes ikke i Sandkasse`)

/** Registreringene i Sandkasse denne uka, visningsvalgene og «Vis som». */
function rydd() {
  sql(`delete from personal.statusserier where fagmiljo_id = '${sandkasse}'; delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${UKA[0]}' and '${UKA[6]}'`)
  lokalSql(s, `delete from public.brukerinnstillinger where bruker_id = '${adminId}' and nokkel = 'personal.kalender.${sandkasse}'`)
  glemVisSom(s, adminId)
}
rydd()
logg(`Sandkasse ${sandkasse}, uka fra ${MAN}, egen medarbeider ${meg}`)

/** Statusen for medarbeideren (ID) på datoene. */
function statuser(medarbeider: string, datoer: readonly string[], statusId: string) {
  sql(
    datoer
      .map(
        (d) => `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
                select '${sandkasse}', '${medarbeider}', '${d}', '${statusId}', (personal.oppsett_for('${sandkasse}', '${d}')).versjon`,
      )
      .join('; '),
  )
}

/** Personene i radene, i rekkefølge, med `—` for skillet «Borte hele uken» og om raden er merket som egen. */
const radene = (side: Side): Promise<{ id: string; meg: boolean }[]> =>
  side.evaluate(() =>
    [...document.querySelectorAll<HTMLTableRowElement>('.kalender .rutenett tbody tr')]
      .map((r) => ({ id: r.querySelector<HTMLElement>('[data-mal-person]')?.dataset.malPerson ?? (r.classList.contains('rutenett__skille') ? '—' : ''), meg: r.hasAttribute('data-meg') }))
      .filter((r) => r.id),
  )

/** Fargen i et punkt (CSS-piksler) i et skjermbilde av vinduet, som `[r, g, b]`. */
async function piksel(side: Side, x: number, y: number): Promise<number[]> {
  const png: Buffer = await side.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } })
  return side.evaluate(async (b64: string) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }, png.toString('base64'))
}
const avstand = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)

/** Midten av cellen (knappen) til medarbeideren på datoen. */
async function midt(side: Side, person: string, dato: string) {
  const b = await side.locator(`.kalender button[data-mal-person="${person}"][data-mal-dato="${dato}"]`).boundingBox()
  krev(b, `cellen ${person} ${dato} vises ikke`)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, v: b.x, o: b.y, h: b.height }
}

/**
 * Sløret i egen rad: en tom celle i egen rad mot den samme dagen i raden under, også på en helgedag, og streken i
 * navnekolonnen i aksentfargen. Gir avstandene som tekst.
 */
async function sloret(side: Side, hva: string, tom: string, helg: string | undefined, under: string) {
  await side.mouse.move(2, 2)
  await vent(200)
  const maal = async (dato: string) => {
    const a = await midt(side, meg, dato)
    const b = await midt(side, under, dato)
    // Nær cellens øvre kant, der ingen status eller «+» står.
    return avstand(await piksel(side, a.x, a.o + 3), await piksel(side, b.x, b.o + 3))
  }
  const vanlig = await maal(tom)
  krev(vanlig >= 3, `${hva}: egen rad skiller seg ikke fra raden under (${vanlig.toFixed(1)})`)
  krev(vanlig <= 40, `${hva}: sløret er for kraftig (${vanlig.toFixed(1)})`)
  const helgen = helg ? await maal(helg) : undefined
  if (helgen !== undefined) krev(helgen >= 3, `${hva}: sløret mangler i helgen (${helgen.toFixed(1)})`)
  const strek = await side.evaluate(() => {
    const th = document.querySelector<HTMLElement>('.kalender .rutenett tr[data-meg] > .radhode')!
    const r = th.getBoundingClientRect()
    const prove = document.createElement('i')
    prove.style.color = 'var(--kal-meg-kant)'
    th.append(prove)
    const farge = getComputedStyle(prove).color
    prove.remove()
    return { x: r.left + 1, y: r.top + r.height / 2, farge: farge.match(/[\d.]+/g)!.slice(0, 3).map(Number), vekt: getComputedStyle(th.querySelector('span:not(.kavatar)')!).fontWeight }
  })
  const p = await piksel(side, strek.x, strek.y)
  krev(avstand(p, strek.farge) <= 40, `${hva}: streken i navnekolonnen er ${p.join('/')}, ikke ${strek.farge.join('/')}`)
  krev(Number(strek.vekt) >= 600, `${hva}: navnet er ikke halvfett (${strek.vekt})`)
  return `slør ${vanlig.toFixed(1)}${helgen !== undefined ? `, helg ${helgen.toFixed(1)}` : ''}`
}

/** Pekeren på en celle i egen rad gir en synlig endring over sløret. */
async function pekeren(side: Side, hva: string, dato: string) {
  const a = await midt(side, meg, dato)
  const for_ = await piksel(side, a.x, a.o + 3)
  await side.mouse.move(a.x, a.y)
  await vent(250)
  const etter = await piksel(side, a.x, a.o + 3)
  await side.mouse.move(2, 2)
  krev(avstand(for_, etter) >= 6, `${hva}: pekeren synes ikke over sløret (${avstand(for_, etter).toFixed(1)})`)
  return avstand(for_, etter).toFixed(1)
}

/** En arbeidsdag (eller fridag) uten status i egen rad som står godt til høyre for tidslinjens navnekolonne. */
const synligDag = (side: Side, fridag = false): Promise<string> =>
  side.evaluate(([meg, fri]: [string, boolean]) => {
    const navn = document.querySelector('.kalender .rutenett tr[data-meg] > .radhode')!.getBoundingClientRect().right
    const hode = [...document.querySelectorAll<HTMLElement>(`.kalender [data-dato-hode]${fri ? '.fridag' : ':not(.fridag)'}:not(.idag)`)].find((th) => {
      const r = th.getBoundingClientRect()
      const celle = document.querySelector(`.kalender button[data-mal-person="${meg}"][data-mal-dato="${th.dataset.datoHode}"]`)
      return r.left > navn + 80 && r.right < innerWidth - 40 && !celle?.querySelector('.kalendermerke, .statuspille')
    })
    return hode!.dataset.datoHode!
  }, [meg, fridag])

/** Uka eller tidslinjen, og venter til rutenettet står. */
async function vis(side: Side, tast: 'u' | 'l') {
  await side.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await side.keyboard.press(tast)
  await innen(15_000, `visningen ${tast}`, async () => (await side.locator(`.kalender .rutenett--${tast === 'u' ? 'uke' : 'tidslinje'} tr[data-meg]`).count()) > 0)
  await vent(400)
}

const miljo = await apneTestmiljo()
const p = qapunkter()
try {
  const side: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  p.side = side
  const feil: string[] = []
  side.on('pageerror', (e: Error) => feil.push(e.message))
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  // En status i egen rad og hos Sanna, så statusene står over sløret i bildene.
  statuser(meg, [UKA[1]!], 'hjemmekontor')
  statuser(id(SANNA), [UKA[2]!], 'ferie')
  await tilKalenderen(side)
  await visSomKollega(side, ALMA)
  const tom = UKA.find((d) => d !== I_DAG && d !== UKA[1] && d !== UKA[2] && d < UKA[5]!) ?? UKA[3]!

  await p.punkt('MR1 uka: egen rad øverst med slør over hele raden og strek i navnekolonnen, i lyst og mørkt tema', async () => {
    await tilKalenderen(side)
    await vis(side, 'u')
    const ut: string[] = []
    for (const tema of ['light', 'dark'] as const) {
      await side.emulateMedia({ colorScheme: tema })
      await vent(300)
      const r = await radene(side)
      krev(r[0]?.id === meg && r[0].meg, `første rad er ${r[0]?.id}, ikke egen (${meg})`)
      krev(r.filter((x) => x.meg).length === 1, 'mer enn én rad er merket som egen')
      // Aktivitetsraden (om den vises) står over egen rad.
      const aktivitetForst = await side.evaluate(() => {
        const rader = [...document.querySelectorAll('.kalender .rutenett tbody tr')]
        const akt = rader.findIndex((x) => x.querySelector('.kalakt__hode'))
        return akt < 0 || akt < rader.findIndex((x) => x.hasAttribute('data-meg'))
      })
      krev(aktivitetForst, 'aktivitetsraden står ikke over egen rad')
      const under = r[1]!.id
      const helg = (await side.locator(`.kalender button[data-mal-person="${meg}"][data-mal-dato="${UKA[5]}"]`).count()) ? UKA[5] : undefined
      ut.push(`${tema}: ${await sloret(side, tema, tom, helg, under)}, peker ${await pekeren(side, tema, tom)}`)
      await bilde(side, `mr1-uke-${tema === 'light' ? 'lyst' : 'moerkt'}`)
    }
    await side.emulateMedia({ colorScheme: 'light' })
    return ut.join('; ')
  })

  await p.punkt('MR2 uka: egen rad øverst også når man er borte hele uken; andre som er borte, står under skillet', async () => {
    statuser(meg, UKA.filter((d) => d !== UKA[1]), 'ferie')
    sql(`update personal.oppforinger set status_id = 'ferie' where medarbeider_id = '${meg}' and dato = '${UKA[1]}'`)
    sql(`delete from personal.oppforinger where medarbeider_id = '${id(SANNA)}' and dato between '${UKA[0]}' and '${UKA[6]}'`)
    statuser(id(SANNA), UKA, 'ferie')
    await tilKalenderen(side)
    await vis(side, 'u')
    await innen(10_000, 'skillet «Borte hele uken»', async () => (await radene(side)).some((x) => x.id === '—'))
    const r = await radene(side)
    krev(r[0]?.id === meg && r[0].meg, `første rad er ${r[0]?.id}, ikke egen`)
    const skille = r.findIndex((x) => x.id === '—')
    krev(r.slice(skille + 1).some((x) => x.id === id(SANNA)), 'Sanna står ikke under skillet')
    krev(!r.slice(skille + 1).some((x) => x.id === meg), 'egen rad står også under skillet')
    await bilde(side, 'mr2-uke-borte-hele-uken')
    sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${UKA[0]}' and '${UKA[6]}' and medarbeider_id in ('${meg}', '${id(SANNA)}')`)
    statuser(meg, [UKA[1]!], 'hjemmekontor')
    return `${r.length - 1} rader, skillet som nr. ${skille + 1}`
  })

  await p.punkt('MR3 tidslinjen: egen rad øverst med slør og strek, siktet over sløret, i lyst og mørkt tema', async () => {
    await tilKalenderen(side)
    await vis(side, 'l')
    const ut: string[] = []
    for (const tema of ['light', 'dark'] as const) {
      await side.emulateMedia({ colorScheme: tema })
      await vent(300)
      const r = await radene(side)
      krev(r[0]?.id === meg && r[0].meg, `første rad er ${r[0]?.id}, ikke egen`)
      const dag = await synligDag(side)
      ut.push(`${tema}: ${await sloret(side, tema, dag, await synligDag(side, true), r[1]!.id)}, peker ${await pekeren(side, tema, dag)}`)
      await bilde(side, `mr3-tidslinje-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      // Siktet: pekeren på en celle i raden under markerer cellene over i kolonnen, også i egen rad.
      const b = await midt(side, r[1]!.id, dag)
      await side.mouse.move(b.x, b.y)
      await innen(3_000, 'siktet i egen rad', () => side.locator(`.kalender tr[data-meg] td[data-sikte]`).count().then((n: number) => n > 0))
      await bilde(side, `mr3-tidslinje-sikte-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      await side.mouse.move(2, 2)
    }
    await side.emulateMedia({ colorScheme: 'light' })
    return ut.join('; ')
  })

  await p.punkt('MR4 «Vis som» en annen kollega: den medarbeiderens rad øverst og fremhevet; uten egen medarbeider ingen', async () => {
    await tilKalenderen(side)
    await visSomKollega(side, SANNA)
    await vis(side, 'u')
    const r = await radene(side)
    krev(r[0]?.id === id(SANNA) && r[0].meg, `første rad er ${r[0]?.id}, ikke Sanna`)
    krev(!r.find((x) => x.id === meg)?.meg, 'Almas rad er fortsatt merket')
    await bilde(side, 'mr4-vis-som-sanna')
    await avsluttVisSom(side)
    await innen(15_000, 'uka uten «Vis som»', async () => (await side.locator('.kalender .rutenett--uke').count()) > 0)
    await vent(400)
    const uten = await radene(side)
    krev(uten.length > 0 && !uten.some((x) => x.meg), 'en rad er merket uten egen medarbeider')
    return `${r.length} rader`
  })

  await p.punkt('MR5 ingen feil i konsollen', async () => {
    krev(!feil.length, feil.join(' / '))
  })
} finally {
  await miljo.avslutt()
  rydd()
}
rapport()
