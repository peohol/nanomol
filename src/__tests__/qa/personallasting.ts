/**
 * Nettleserkontrollen av innlastingen i personalkalenderen (#898,
 * `docs/personal.md` §8.8 «Data og mellomlager») i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og medarbeidere i
 * Sandkasse. Sidene byttes inne i appen (adressen), som når brukeren klikker,
 * så mellomlageret i minnet står:
 *
 * - LA1 kalenderen vises igjen med en gang etter forsiden: uten «Henter
 *   kalenderen» og uten nye kall etter månedene eller forløpene; en endring
 *   fra en annen hentes i bakgrunnen, og tidslinjen står der den sto;
 * - LA2 en egen endring i kalenderen står med en gang i «Dagen i dag», også
 *   mens nettet er tregt;
 * - LA3 «Vis som» en kollega og tilbake henter kalenderen på nytt for den nye
 *   visningen og viser aldri den forrige imens;
 * - LA4 feiler en oppdatering i bakgrunnen, står det som vises, med en rolig
 *   beskjed og «Prøv igjen», lyst og mørkt;
 * - LA5 kan grunnlaget ikke hentes på nytt når kalenderen vises igjen, er
 *   rollen ikke bekreftet: siden låses uten kalender og faner (A-TIL-04) til
 *   «Prøv igjen» lykkes.
 *
 * Registreringene i Sandkasse fra i dag og utover fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personallasting.ts
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
const { sql, id, celle, boble, iDb, visSomKollega, avsluttVisSom } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const ALMA = 'Alma Berg'
const MAJA = 'Maja Holte'

function rydd() {
  sql(`delete from personal.kladder where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${I_DAG}'`)
  glemVisSom(s, adminId)
}
rydd()
sql(
  `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(I_DAG, 14)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`,
)
sql(
  `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select '${sandkasse}', '${id(ALMA)}', '${I_DAG}', 'vakt1', (personal.oppsett_for('${sandkasse}', '${I_DAG}')).versjon`,
)
logg(`Sandkasse ${sandkasse}, Alma har Vakt 1 i dag (${I_DAG})`)

let gjeldende: Side = null
const lpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
  punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })

/** Til en side inne i appen, uten å laste den på nytt (som et klikk i menyen). */
const tilAdressen = (side: Side, adresse: string) => side.evaluate((a: string) => void (location.hash = a), adresse)
/** Beskjeden når en oppdatering feilet (`UTDATERT` i `kalender/deler.tsx`; modulen kan ikke lastes her). */
const UTDATERT = /Det nyeste kunne ikke hentes/
const dagen = (side: Side) => side.getByRole('region', { name: 'Dagen i dag' })
const vakt = (side: Side, navn: string) => dagen(side).locator('.dagen__plass', { hasText: navn }).innerText()

/** Merker om «Henter kalenderen» noen gang står i siden fra nå (`henterSett`). */
const fangHenter = (side: Side) =>
  side.evaluate(() => {
    const w = window as unknown as { __laHenter: boolean; __laVakt?: MutationObserver }
    w.__laHenter = !!document.querySelector('.kal__henter')
    w.__laVakt?.disconnect()
    w.__laVakt = new MutationObserver(() => {
      if (document.querySelector('.kal__henter')) w.__laHenter = true
    })
    w.__laVakt.observe(document.body, { childList: true, subtree: true })
  })
const henterSett = (side: Side): Promise<boolean> => side.evaluate(() => (window as unknown as { __laHenter: boolean }).__laHenter)

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  const kall: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('request', (r: Side) => {
    const m = /\/rpc\/(personal_[a-z_]+)/.exec(r.url())
    if (m) kall.push(m[1]!)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await lpunkt('LA1 kalenderen vises igjen med en gang etter forsiden, uten «Henter» og uten nye månedskall', async () => {
    await tilAdressen(admin, '#/personal/kalender')
    await innen(20_000, 'kalenderen', async () => (await admin.locator('.kalender').count()) > 0 && (await admin.locator('.kal__henter').count()) === 0)
    await trykkTast(admin, 'l')
    await innen(10_000, 'tidslinjen', async () => (await admin.locator('.tidslinje__ramme [data-mal-person]').count()) > 0)
    // Forhentingen rundt vinduet får gjøre seg ferdig (et svar som kommer etter et sidebytte, legges også i lageret).
    await vent(1500)
    await tilAdressen(admin, '#/')
    await innen(10_000, 'Dagen i dag', async () => (await dagen(admin).locator('.dagen__innhold, .dagen__tom').count()) > 0)
    await vent(1500)
    kall.length = 0
    await fangHenter(admin)
    const t = Date.now()
    await tilAdressen(admin, '#/personal/kalender')
    await innen(5_000, 'tidslinjen igjen', async () => (await admin.locator('.tidslinje__ramme [data-mal-person]').count()) > 0)
    const ms = Date.now() - t
    await vent(1500)
    krev(!(await henterSett(admin)), '«Henter kalenderen» kom da kalenderen ble vist igjen')
    krev(ms < 1500, `kalenderen brukte ${ms} ms`)
    krev(!kall.includes('personal_kalender') && !kall.includes('personal_forlop'), `nye kall etter det som alt var hentet: ${kall.join(', ')}`)
    const forste = [...new Set(kall)].join(', ') || 'ingen'
    // En annen endrer i morgen: dørklokken henter måneden i bakgrunnen, og tidslinjen står der den sto.
    const rull = await admin.evaluate(() => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      r.scrollLeft += 300
      return r.scrollLeft
    })
    await vent(500)
    kall.length = 0
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select '${sandkasse}', '${id(MAJA)}', '${addDays(I_DAG, 1)}', 'hjemmekontor', (personal.oppsett_for('${sandkasse}', '${I_DAG}')).versjon`,
    )
    await innen(15_000, 'måneden hentet etter ringingen', async () => kall.includes('personal_kalender'))
    await vent(1000)
    const igjen = await admin.evaluate(() => document.querySelector<HTMLElement>('.tidslinje__ramme')!.scrollLeft)
    krev(!(await henterSett(admin)), '«Henter kalenderen» kom under oppdateringen i bakgrunnen')
    krev(Math.abs(igjen - rull) <= 2, `tidslinjen står ${igjen} px inn etter oppdateringen, sto ${rull} px`)
    await bilde(admin, 'la1-tidslinjen-igjen')
    return `${ms} ms til tidslinjen; kall da den ble vist igjen: ${forste}; posisjonen holdt ved oppdatering i bakgrunnen`
  })

  await lpunkt('LA2 en egen endring står med en gang i Dagen i dag, også mens nettet er tregt', async () => {
    // Uka med i dag (tidslinjen i LA1 ble rullet bort fra den).
    await trykkTast(admin, 'u')
    await trykkTast(admin, 't')
    await innen(10_000, 'uka', async () => (await celle(admin, MAJA, I_DAG).count()) > 0)
    await celle(admin, MAJA, I_DAG).click()
    await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
    await boble(admin).getByRole('button', { name: 'Vakt 2', exact: true }).click()
    await iDb(MAJA, I_DAG, 'vakt2', admin)
    await admin.keyboard.press('Escape')
    // Som brukeren: endringen står i kalenderen før siden byttes.
    await innen(5_000, 'Vakt 2 i kalenderen', async () => (await celle(admin, MAJA, I_DAG).innerText()).includes('Vakt 2'))
    // Alle kall til personalfunksjonene venter i 4 s: det som står med en gang, kommer fra mellomlageret.
    await admin.route('**/rest/v1/rpc/personal_*', async (rute: Side) => {
      await vent(4000)
      await rute.continue().catch(() => undefined)
    })
    try {
      const t = Date.now()
      await tilAdressen(admin, '#/')
      await innen(1_500, 'Maja på Vakt 2 i Dagen i dag', async () => (await dagen(admin).locator('.dagen__plass', { hasText: 'Vakt 2' }).count()) > 0 && (await vakt(admin, 'Vakt 2')).includes('Maja'))
      const ms = Date.now() - t
      krev((await vakt(admin, 'Vakt 1')).includes('Alma'), 'Alma står ikke på Vakt 1')
      krev((await admin.locator('.dagen .vent').count()) === 0, 'Dagen i dag viser venteindikatoren')
      await bilde(admin, 'la2-dagen-med-endringen')
      return `${ms} ms til endringen i Dagen i dag`
    } finally {
      await admin.unroute('**/rest/v1/rpc/personal_*')
    }
  })

  await lpunkt('LA3 «Vis som» en kollega og tilbake henter kalenderen for den nye visningen', async () => {
    await tilAdressen(admin, '#/personal/kalender')
    await innen(10_000, 'kalenderen', async () => (await admin.locator('.kalender').count()) > 0)
    kall.length = 0
    await visSomKollega(admin, ALMA)
    await innen(15_000, 'kalenderen som Alma', async () => kall.includes('personal_kalender') && (await admin.locator('.kalender').count()) > 0)
    const somAlma = kall.filter((k) => k === 'personal_kalender').length
    await bilde(admin, 'la3-som-alma')
    kall.length = 0
    await avsluttVisSom(admin)
    await innen(15_000, 'kalenderen som seg selv', async () => kall.includes('personal_kalender') && (await admin.locator('.kalender').count()) > 0)
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `${somAlma} kalenderkall som Alma, ${kall.filter((k) => k === 'personal_kalender').length} tilbake`
  })

  await lpunkt('LA4 en oppdatering som feiler, lar Dagen i dag stå med en rolig beskjed og «Prøv igjen»', async () => {
    await tilAdressen(admin, '#/')
    await innen(10_000, 'Dagen i dag', async () => (await dagen(admin).locator('.dagen__innhold').count()) > 0)
    await admin.route('**/rest/v1/rpc/personal_*', (rute: Side) => rute.abort())
    try {
      // Fanen vises igjen: planen hentes på nytt, og alt mot personalfunksjonene feiler.
      await admin.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await innen(10_000, 'beskjeden', async () => (await dagen(admin).getByText(UTDATERT).count()) > 0)
      krev((await vakt(admin, 'Vakt 1')).includes('Alma'), 'det som var hentet, står ikke lenger')
      krev((await dagen(admin).locator('[role="alert"]').count()) === 0, 'feilen står som en feilmelding')
      for (const tema of ['light', 'dark'] as const) {
        await admin.emulateMedia({ colorScheme: tema })
        await vent(400)
        await dagen(admin).screenshot({ path: process.env.QA_SKJERMBILDER ? `${process.env.QA_SKJERMBILDER}/la4-utdatert-${tema === 'dark' ? 'moerkt' : 'lyst'}.png` : undefined })
      }
      await admin.emulateMedia({ colorScheme: 'light' })
    } finally {
      await admin.unroute('**/rest/v1/rpc/personal_*')
    }
    await dagen(admin).getByRole('button', { name: 'Prøv igjen' }).click()
    await innen(10_000, 'beskjeden borte', async () => (await dagen(admin).getByText(UTDATERT).count()) === 0)
    return 'beskjeden kom og gikk, Dagen i dag sto hele tiden'
  })

  await lpunkt('LA5 kan rollen ikke bekreftes på nytt ved retur til kalenderen, låses siden til «Prøv igjen» lykkes', async () => {
    await tilAdressen(admin, '#/personal/kalender')
    await innen(15_000, 'kalenderen', async () => (await admin.locator('.kalender').count()) > 0)
    await tilAdressen(admin, '#/')
    await innen(10_000, 'Dagen i dag', async () => (await dagen(admin).locator('.dagen__innhold').count()) > 0)
    await admin.route('**/rest/v1/rpc/personal_grunnlag', (rute: Side) => rute.abort())
    try {
      await tilAdressen(admin, '#/personal/kalender')
      await innen(10_000, 'låsen', async () => (await admin.getByText(/kunne ikke bekreftes på nytt/).count()) > 0)
      krev((await admin.locator('.kalender').count()) === 0, 'kalenderen står med en rolle som ikke er bekreftet')
      krev((await admin.locator('.kalenderfane').count()) === 0, 'fanene står med en rolle som ikke er bekreftet')
    } finally {
      await admin.unroute('**/rest/v1/rpc/personal_grunnlag')
    }
    await admin.getByRole('button', { name: 'Prøv igjen' }).click()
    await innen(15_000, 'kalenderen igjen', async () => (await admin.locator('.kalender').count()) > 0)
    return 'låst uten kalender og faner, og tilbake etter «Prøv igjen»'
  })
} finally {
  await miljo.avslutt()
  rydd()
}
rapport()
