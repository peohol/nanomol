/**
 * Nettleserkontrollen av statuspillene med merknaden som tittel (#1051;
 * docs/personal-design.md §2) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse, som
 * får kombinasjonene med migrasjonen `personal_pilot_flere_statuser` mens den
 * går (som i produksjonen); versjonen tas bort igjen til slutt.
 *
 * - SP1 dagen: tittelen er merknaden, klokkeslettet står på linje 2 i pillen,
 *   uten merknads- og aktivitetsikon og uten detaljlinje under.
 * - SP2 uka: flere piller ved siden av hverandre i høyst to rader; i en trang
 *   celle faller klokkeslettet bort først og tittelen sist, og forklaringen
 *   viser bare det som er skjult (aldri statusnavnet når ikonet synes).
 * - SP3 måneden i fullsidevisningen: navnene står helt, uten «…».
 * - SP4 tidslinjen: «+N» ligger under navnekolonnen når tabellen rulles, og
 *   forklaringen sier bare merknad og klokkeslett (og det som er samlet i «+N»).
 * - SP5 Dagen i dag: merknaden som tittel og klokkeslettet på en egen linje
 *   under den, innenfor pillen (også i et smalt vindu), uten forklaring.
 * - SP6 en kort pille med merknad: i tidslinjen får tittelen ikke plass, og
 *   merknaden står i forklaringen på begge dagene; i uka står tittelen, og
 *   forklaringen gjentar den ikke.
 * - SP7 måneden: boblen ved en klynge med Møte har navnet og under det
 *   merknaden og klokkeslettet, uten at noe overlapper.
 * - SP8 tidslinjen: haken på godkjent ferie (uten ring, øverst til venstre) og
 *   «+N» (nederst til høyre) står på samme sted på statuskortet i lave og høye
 *   rader, også i en pille og når pillen er rullet delvis bak navnekolonnen (#1257).
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalstatuspiller.ts
 */
import { addDays, isWeekend, startOfWeek } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
kjorMigrasjon(s, 'personal_ferie_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { celle, sql, id } = k
const { I_DAG, NAVN, rydd, tilVisning } = periodehjelp(s, sandkasse, k, adminId)

const utenKombinasjoner = () =>
  lokalSql(s, `begin; set local session_replication_role = replica; delete from personal.oppsett where fagmiljo_id = '${sandkasse}' and regler ? 'displayPriority'; commit;`)

/** Dagen alt står på: i dag, eller neste arbeidsdag, så Dagen i dag på forsiden viser den uten å bla. */
let D = I_DAG
while (isWeekend(D)) D = addDays(D, 1)
/** Tirsdag og onsdag uka etter: en kort pille (SP6) som ikke er med i de andre punktene. */
const KORT = [1, 2].map((n) => addDays(startOfWeek(addDays(D, 7)), n))
const KURS = 'Kurs i klinisk farmakologi'

/** Godkjent ferie (SP8): én dag, og en pille på tre dager. */
const GODKJENT_DAG = addDays(startOfWeek(addDays(D, 7)), 3)
const GODKJENT_PILLE = [0, 1, 2].map((n) => addDays(startOfWeek(addDays(D, 7)), n))
const ryddGodkjent = () => sql(`delete from personal.ferievedtak where fagmiljo_id = '${sandkasse}'`)
const godkjenn = (navn: string, datoer: readonly string[]) =>
  sql(
    `with v as (insert into personal.ferievedtak (fagmiljo_id, medarbeider_id, art, beslutning, fra, til, datoer, vedtatt_av)
     values ('${sandkasse}', '${id(navn)}', 'ferie', 'godkjent', '${datoer[0]}', '${datoer[datoer.length - 1]}', array[${datoer.map((x) => `'${x}'`).join(', ')}]::date[], '${adminId}')
       returning id, medarbeider_id, fagmiljo_id, datoer)
     insert into personal.feriegodkjenninger (medarbeider_id, dato, fagmiljo_id, vedtak_id) select medarbeider_id, unnest(datoer), fagmiljo_id, id from v`,
  )

/** Registreringer rett i den operative planen: [navn, dato, status, merknad, fra–til i minutter]. */
type Rad = [string, string, string, string | null, [number, number] | null]
const legg = (rader: readonly Rad[]) =>
  sql(
    `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, merknad, fra_min, til_min, regelversjon) values ${rader
      .map(
        ([navn, dato, status, merknad, tid]) =>
          `('${sandkasse}', '${id(navn)}', '${dato}', '${status}', ${merknad ? `'${merknad}'` : 'null'}, ${tid ? tid[0] : 'null'}, ${tid ? tid[1] : 'null'}, (personal.oppsett_for('${sandkasse}', '${dato}')).versjon)`,
      )
      .join(', ')}`,
  )

rydd()
utenKombinasjoner()
kjorMigrasjon(s, 'personal_pilot_flere_statuser')
// Vaktene må ligge innen den publiserte planen for å være operative.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(D, 40)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
legg([
  [NAVN.ida, D, 'hjemmekontor', null, null],
  [NAVN.ida, D, 'mote', 'Evalueringskollegium', [13 * 60 + 30, 15 * 60]],
  [NAVN.ida, D, 'mote', 'Fagmøte', [9 * 60, 10 * 60]],
  [NAVN.jonas, D, 'mote', 'Evalueringskollegium', [13 * 60 + 30, 15 * 60]],
  [NAVN.noor, D, 'forskning', null, null],
  [NAVN.noor, D, 'undervisning', null, [10 * 60 + 15, 11 * 60]],
  [NAVN.henrik, D, 'hjemmekontor', null, null],
  [NAVN.henrik, D, 'mote', 'Evalueringskollegium', [13 * 60 + 30, 15 * 60]],
  [NAVN.henrik, D, 'undervisning', 'Farmakologi for medisinstudenter', [8 * 60 + 15, 10 * 60]],
  [NAVN.henrik, D, 'mote', null, null],
  [NAVN.maja, D, 'mote', 'Evalueringskollegium', [13 * 60 + 30, 15 * 60]],
  [NAVN.tobias, D, 'vakt1', null, null],
  [NAVN.sanna, D, 'vakt2', null, null],
  ...KORT.map((x): Rad => [NAVN.emil, x, 'opplaering', KURS, null]),
  [NAVN.maja, GODKJENT_DAG, 'ferie', null, null],
  ...GODKJENT_PILLE.map((x): Rad => [NAVN.alma, x, 'ferie', null, null]),
])
ryddGodkjent()
godkjenn(NAVN.maja, [GODKJENT_DAG])
godkjenn(NAVN.alma, GODKJENT_PILLE)
logg(`Sandkasse ${sandkasse}, dagen ${D}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
/** Forklaringen ved pekeren over elementet, eller tom når ingen vises. */
const forklaring = async (side: Side, el: ReturnType<Side['locator']>) => {
  await el.hover()
  await vent(150)
  const b = side.locator('.khint')
  return (await b.isVisible()) ? (await b.innerText()).trim() : ''
}

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('SP1 dagen: merknaden som tittel, klokkeslettet på linje 2 i pillen', async () => {
    await tilVisning(admin, 'd', D)
    const rad = celle(admin, NAVN.jonas, D).first()
    const tekst = (await rad.locator('.dag__status').innerText()).replace(/\s+/g, ' ').trim()
    krev(/Evalueringskollegium/.test(tekst) && /13:30–15:00/.test(tekst) && !/Møte/.test(tekst), `dagen: ${tekst}`)
    krev((await rad.locator('.kalendermerke__merknad, .dag__detalj').count()) === 0, 'merknadsikon eller detaljlinje står fortsatt')
    krev((await rad.locator('.kalendermerke .kalendermerke__tid').count()) === 1, 'klokkeslettet står ikke i pillen')
    await bilde(admin, 'sp1-dagen')
    return tekst
  })

  await qa.punkt('SP2 uka: flere piller i høyst to rader, det som ikke får plass, faller bort, forklaringen viser bare det', async () => {
    await tilVisning(admin, 'u', D)
    await bilde(admin, 'sp2-uka')
    const ida = celle(admin, NAVN.ida, D).first()
    krev((await ida.locator('.kalendermerke').count()) === 3, `Ida: ${await ida.innerText()}`)
    const rader = await ida.evaluate((el: Element) => new Set([...el.querySelectorAll('.kalendermerke')].map((m) => Math.round(m.getBoundingClientRect().top))).size)
    krev(rader <= 2, `${rader} rader med piller`)
    const jonas = celle(admin, NAVN.jonas, D).first()
    const fJonas = await forklaring(admin, jonas)
    krev(!/Møte/.test(fJonas), `forklaringen gjentar statusen: «${fJonas}»`)
    const fIda = await forklaring(admin, ida)
    krev(!/Hjemmekontor/.test(fIda) && !/Møte/.test(fIda), `forklaringen hos Ida: «${fIda}»`)
    await bilde(admin, 'sp2-uka-forklaring')
    await admin.keyboard.press('f')
    await vent(500)
    await bilde(admin, 'sp2-uka-fullside')
    await admin.keyboard.press('f')
    // En smal uke: alt må gi plass, uten å stikke ut av cellen.
    await admin.setViewportSize({ width: 1024, height: 900 })
    await vent(400)
    const ut = await celle(admin, NAVN.henrik, D)
      .first()
      .evaluate((el: Element) => {
        const td = el.closest('td')!.getBoundingClientRect()
        return Math.max(0, ...[...el.querySelectorAll('.kalendermerke, .kalendermerke__flere')].map((m) => m.getBoundingClientRect()).filter((r) => r.width).map((r) => Math.max(r.right - td.right, td.left - r.left, r.bottom - td.bottom)))
      })
    krev(ut <= 1, `pillene stikker ${ut} px ut av cellen`)
    const fHenrik = await forklaring(admin, celle(admin, NAVN.henrik, D).first())
    await bilde(admin, 'sp2-uka-smal')
    await admin.setViewportSize({ width: 1440, height: 1000 })
    return `Jonas: «${fJonas}» · Ida: «${fIda}» · Henrik smal: «${fHenrik}»`
  })

  await qa.punkt('SP3 måneden i fullsidevisningen: hele navnene', async () => {
    // Smalt vindu, der navnene før ble kortet ned («Tobi…»).
    await admin.setViewportSize({ width: 1024, height: 900 })
    await tilVisning(admin, 'm', D)
    await admin.keyboard.press('f')
    await vent(500)
    const avkortet = await admin.locator('.mkort__navn').evaluateAll((el: Element[]) => el.filter((x) => (x as HTMLElement).scrollWidth > (x as HTMLElement).clientWidth + 1).length)
    await bilde(admin, 'sp3-maned-fullside')
    await admin.keyboard.press('f')
    await admin.setViewportSize({ width: 1440, height: 1000 })
    krev(avkortet === 0, `${avkortet} navn er kortet ned`)
  })

  await qa.punkt('SP4 tidslinjen: «+N» under navnekolonnen ved rulling, forklaringen bare med merknad og klokkeslett', async () => {
    await tilVisning(admin, 'l', D)
    const jonas = celle(admin, NAVN.jonas, D).first()
    const f = await forklaring(admin, jonas)
    krev(f !== '' && !/Møte|Jonas/.test(f) && /Evalueringskollegium/.test(f), `forklaringen: «${f}»`)
    const fTom = await forklaring(admin, celle(admin, NAVN.tobias, D).first())
    krev(fTom === '', `forklaring uten noe nytt: «${fTom}»`)
    await bilde(admin, 'sp4-tidslinjen')
    // Rull Idas «+N» inn under navnekolonnen: det som ligger øverst der, er navnekolonnen.
    const flere = celle(admin, NAVN.ida, D).first().locator('.kalendermerke__flere')
    const over = await flere.evaluate((el: Element) => {
      const ramme = el.closest('.rutenett-ramme') as HTMLElement
      const navn = ramme.querySelector('.radhode') as HTMLElement
      const r = el.getBoundingClientRect()
      ramme.scrollLeft += r.left - navn.getBoundingClientRect().left - 4
      const n = el.getBoundingClientRect()
      const top = document.elementFromPoint(n.left + n.width / 2, n.top + n.height / 2)
      return top?.closest('.radhode') ? 'navnet' : top?.closest('.kalendermerke__flere') ? 'merket' : (top?.className ?? '')
    })
    await bilde(admin, 'sp4-tidslinjen-rullet')
    krev(over === 'navnet', `øverst der «+N» er rullet under navnekolonnen: ${over}`)
    await admin.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await tilVisning(admin, 'l', D)
    await bilde(admin, 'sp4-tidslinjen-morkt')
    await admin.evaluate(() => document.documentElement.removeAttribute('data-tema'))
    return f
  })

  await qa.punkt('SP8 tidslinjen: haken og «+N» står på samme sted på statuskortet uansett radhøyde', async () => {
    /** Avstanden fra kortets hjørne til merket (px), og radens høyde. */
    const maal = (el: ReturnType<Side['locator']>, merke: string) =>
      el.evaluate((c: Element, valg: string) => {
        const kort = c.querySelector('.statuspille, .kalendermerke--kompakt')!.getBoundingClientRect()
        const m = c.querySelector(valg)!.getBoundingClientRect()
        const n = (x: number) => Math.round(x * 10) / 10
        return { v: n(m.left - kort.left), t: n(m.top - kort.top), h: n(m.right - kort.right), b: n(m.bottom - kort.bottom), rad: n(c.getBoundingClientRect().height) }
      }, merke)
    const HAKE = '.kalendermerke__godkjent--kompakt'
    const steder = async (faktor: number) => {
      await admin.evaluate(([n, v]: [string, string]) => localStorage.setItem(n, v), ['personal.kalender.tidslinje.radhoyde', String(faktor)])
      await tilVisning(admin, 'u', D)
      await tilVisning(admin, 'l', D)
      await innen(10_000, 'haken', async () => (await celle(admin, NAVN.maja, GODKJENT_DAG).first().locator(HAKE).count()) > 0)
      await vent(300)
      const ut = {
        dag: await maal(celle(admin, NAVN.maja, GODKJENT_DAG).first(), HAKE),
        pille: await maal(celle(admin, NAVN.alma, GODKJENT_PILLE[0]!).first(), HAKE),
        flere: await maal(celle(admin, NAVN.ida, D).first(), '.kalendermerke__flere'),
      }
      await bilde(admin, `sp8-radhoyde-${faktor}`)
      return ut
    }
    const lav = await steder(1)
    const hoy = await steder(3)
    // Pillen rullet halvveis bak navnekolonnen: haken følger den synlige delen.
    const rullet = await celle(admin, NAVN.alma, GODKJENT_PILLE[0]!)
      .first()
      .evaluate(async (el: Element, valg: string) => {
        const ramme = el.closest('.rutenett-ramme') as HTMLElement
        const kant = () => ramme.querySelector('.radhode')!.getBoundingClientRect().right
        ramme.scrollLeft += el.getBoundingClientRect().right - kant() + 5
        await new Promise((f) => setTimeout(f, 300))
        return Math.round(el.querySelector(valg)!.getBoundingClientRect().left - kant())
      }, HAKE)
    await bilde(admin, 'sp8-pille-rullet')
    await admin.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await bilde(admin, 'sp8-morkt')
    await admin.evaluate(() => {
      document.documentElement.removeAttribute('data-tema')
      localStorage.removeItem('personal.kalender.tidslinje.radhoyde')
    })
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })
    await tilVisning(mobil, 'l', GODKJENT_PILLE[0]!)
    await innen(10_000, 'haken på mobilen', async () => (await celle(mobil, NAVN.maja, GODKJENT_DAG).first().locator(HAKE).count()) > 0)
    await bilde(mobil, 'sp8-mobil')
    const paMobil = await maal(celle(mobil, NAVN.maja, GODKJENT_DAG).first(), HAKE)
    await mobil.context().close()
    krev(Math.abs(paMobil.v - lav.dag.v) <= 0.6 && Math.abs(paMobil.t - lav.dag.t) <= 0.6, `haken på mobilen: ${JSON.stringify(paMobil)}`)
    krev(hoy.dag.rad > lav.dag.rad * 2, `radhøyden: ${lav.dag.rad} og ${hoy.dag.rad}`)
    for (const k of ['dag', 'pille', 'flere'] as const)
      for (const s of ['v', 't', 'h', 'b'] as const) krev(Math.abs(lav[k][s] - hoy[k][s]) <= 0.6, `${k}: ${JSON.stringify(lav[k])} mot ${JSON.stringify(hoy[k])}`)
    krev(Math.abs(lav.dag.v - lav.pille.v) <= 0.6 && Math.abs(lav.dag.t - lav.pille.t) <= 0.6, `haken står ulikt på dagen og pillen: ${JSON.stringify(lav)}`)
    krev(Math.abs(rullet) <= 2, `haken står ${rullet} px fra navnekolonnen når pillen er rullet`)
    return JSON.stringify(lav)
  })

  await qa.punkt('SP6 en kort pille med merknad: merknaden i forklaringen når tittelen ikke får plass', async () => {
    const dager = () => KORT.map((x) => celle(admin, NAVN.emil, x).first())
    /** Om pillens tittel står på den synlige linjen, og forklaringen ved hver av dagene. */
    const les = async () => {
      const synes = await dager()[0]!.locator('.statuspille__navn').evaluate((el: Element) => (el as HTMLElement).offsetTop < 1)
      const f = []
      for (const d of dager()) f.push(await forklaring(admin, d))
      return { synes, f }
    }
    await tilVisning(admin, 'l', KORT[0]!)
    const tidslinjen = await les()
    await bilde(admin, 'sp6-tidslinjen-kort-pille')
    krev(!tidslinjen.synes, 'tittelen får plass i tidslinjen; punktet prøver ingenting')
    krev(tidslinjen.f.every((f) => f === KURS), `forklaringen i tidslinjen: ${tidslinjen.f.map((f) => `«${f}»`).join(', ')}`)
    await tilVisning(admin, 'u', KORT[0]!)
    const uka = await les()
    krev(uka.synes, 'tittelen står ikke i uka')
    krev(uka.f.every((f) => f === ''), `forklaringen i uka: ${uka.f.map((f) => `«${f}»`).join(', ')}`)
    return `tidslinjen: ${tidslinjen.f.join(' / ')} · uka: ingen`
  })

  await qa.punkt('SP5 Dagen i dag: merknaden som tittel og klokkeslettet i pillen', async () => {
    await admin.goto(`${miljo.url}/#/`)
    const dagen = admin.locator('.dagen')
    await innen(20_000, 'Dagen i dag', async () => (await dagen.locator('.dagen__personer').count()) > 0)
    for (let i = 0; i < 5 && D !== I_DAG; i++) {
      if ((await dagen.locator('.dagen__dato').innerText()).length && i >= Math.round((Date.parse(D) - Date.parse(I_DAG)) / 864e5)) break
      await dagen.getByRole('button', { name: 'Neste dag' }).click()
      await vent(300)
    }
    const tekst = (await dagen.innerText()).replace(/\s+/g, ' ')
    krev(/Evalueringskollegium/.test(tekst) && /13:30–15:00/.test(tekst), `forsiden: ${tekst.slice(0, 300)}`)
    krev((await dagen.locator('[data-hint]').count()) === 0, 'forsiden har fortsatt forklaringer')
    /** Klokkeslett som ikke står under tittelen sin, eller som stikker ut av pillen eller kortet. */
    const feil = () =>
      dagen.locator('.statustekst').evaluateAll((alle: Element[]) =>
        alle.flatMap((el) => {
          const tid = el.querySelector('.statustekst__tid')?.getBoundingClientRect()
          const tittel = el.querySelector('.statustekst__tittel')?.getBoundingClientRect()
          const ramme = (el.closest('.dagen__person') ?? el.closest('li') ?? el.parentElement!).getBoundingClientRect()
          if (!tid) return []
          const under = !tittel || tid.top >= tittel.bottom - 1
          const innenfor = tid.right <= ramme.right + 1 && tid.bottom <= ramme.bottom + 1
          return under && innenfor ? [] : [`${el.textContent}: ${under ? '' : 'ikke under tittelen '}${innenfor ? '' : 'utenfor'}`]
        }),
      )
    await dagen.scrollIntoViewIfNeeded()
    await bilde(admin, 'sp5-dagen-i-dag')
    const bred = await feil()
    await admin.setViewportSize({ width: 1024, height: 900 })
    await vent(400)
    await dagen.scrollIntoViewIfNeeded()
    await bilde(admin, 'sp5-dagen-i-dag-smal')
    const smal = await feil()
    await admin.setViewportSize({ width: 1440, height: 1000 })
    krev(!bred.length && !smal.length, `klokkeslettet: ${[...bred, ...smal].join('; ')}`)
  })

  await qa.punkt('SP7 måneden: boblen ved en klynge har navnet og under det merknaden og klokkeslettet', async () => {
    await tilVisning(admin, 'm', D)
    const klynge = admin.locator(`.mklynge[aria-label^="Møte:"]`).first()
    await klynge.click()
    const boble = admin.locator('.mklynge__boble')
    await boble.waitFor({ timeout: 10_000 })
    await vent(200)
    const rader: { tekst: string; overlapp: boolean; utenfor: boolean }[] = await boble.locator('.personvelger__rad').evaluateAll((alle: Element[]) =>
      alle.map((rad) => {
        const navn = rad.querySelector('.mklynge__person')!
        const tekst = navn.querySelector('.statustekst')
        const navnetsBoks = (() => {
          const r = document.createRange()
          r.setStart(navn, 0)
          r.setEnd(navn, 1)
          return r.getBoundingClientRect()
        })()
        const t = tekst?.getBoundingClientRect()
        const ramme = rad.getBoundingClientRect()
        const overlapp = !!t && t.top < navnetsBoks.bottom - 1
        const utenfor = [...rad.querySelectorAll('*')].some((x) => {
          const b = x.getBoundingClientRect()
          return b.width > 0 && (b.right > ramme.right + 1 || b.bottom > ramme.bottom + 1)
        })
        return { tekst: (rad as HTMLElement).innerText.replace(/\s+/g, ' '), overlapp, utenfor }
      }),
    )
    await bilde(admin, 'sp7-maned-klynge')
    await admin.keyboard.press('Escape')
    krev(rader.length >= 2, `${rader.length} rader i boblen`)
    krev(rader.some((r) => /Evalueringskollegium/.test(r.tekst) && /13:30–15:00/.test(r.tekst)), rader.map((r) => r.tekst).join(' | '))
    const galt = rader.filter((r) => r.overlapp || r.utenfor)
    krev(!galt.length, `overlapp eller utenfor: ${galt.map((r) => r.tekst).join(' | ')}`)
    return rader.map((r) => r.tekst).join(' | ')
  })
} finally {
  rydd()
  ryddGodkjent()
  utenKombinasjoner()
  await miljo.avslutt()
  rapport()
}
