/**
 * Den samlede sluttkontrollen av forbedringsrunden for kalenderen (#897, delene
 * #898–#902) i det lokale testmiljøet (docs/qa-testmiljo.md), med bare
 * syntetiske kontoer og medarbeidere i Sandkasse. Delene har hver sine
 * forløp (LA, TA, PS, MR, FS); her prøves samspillet mellom dem:
 *
 * - FR1 tidslinjen med zoom, til forsiden og tilbake i appen: vist med en
 *   gang uten venteindikator, på i dag med samme zoom; fullsidevisningen
 *   står når visningen byttes; en egen endring står straks i «Dagen i dag»,
 *   og en endring fra en annen kommer i bakgrunnen i kalenderen (posisjonen
 *   og zoomen står) og på forsiden;
 * - FR2 ett Escape, én handling, i fullsidevisningen med «Velg flere», en hel
 *   periode valgt og skuffen åpen: skuffen, så flervalget (utvalget tømmes), så
 *   fullsidevisningen, og først så forsiden; mellomrom holdt imens panorerer
 *   bare, og utvalget og dataene står;
 * - FR3 en periode over årsskiftet endres i boblen («Periode»): ny status og ny
 *   slutt i samme lagring, Angre og Gjør om i ett steg, og «Fjern perioden»
 *   fjerner hele perioden, også i det nye året, med Angre tilbake;
 * - FR4 «Vis som» kollega i fullsidevisningen: egen rad øverst og fremhevet, en
 *   annens periode bare til lesing, og et område i «Velg flere» velger bare de
 *   egne cellene; lyst og mørkt tema;
 * - FR5 ett loddrett rulleområde: i vanlig visning ruller siden og ikke rammen,
 *   i fullsidevisningen bare kalenderflaten, med et høyt og et lavt vindu og på
 *   en smal berøringsskjerm i mørkt tema;
 * - FR6 ingen feil i konsollen.
 *
 * Seriene og registreringene i Sandkasse fra 70 dager før i dag fjernes før og
 * etter (`periodehjelp`).
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=FR1,FR3] npx vite-node src/__tests__/qa/personalforbedringsrunde.ts
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, uventetFeil, sikrePeriodeoppsett, sikreSandkasse, vent, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, celle, boble, angreNavn, angreEtter, lukkBoble, visSomKollega, avsluttVisSom } = k
const { MAN, dag, NAVN, rydd, perioder, antallSerier, dagene, registrer, tilVisning, apneBoble, tilPeriode, periodegruppe } = periodehjelp(s, sandkasse, k, adminId)
const I_DAG = todayIn('Europe/Oslo')
const { alma: ALMA, jonas: JONAS, maja: MAJA, henrik: HENRIK } = NAVN

/**
 * Den første nyttårsdagen der perioden over årsskiftet (fra fire dager før) begynner etter i dag. De siste dagene i
 * desember er det neste årsskifte; perioden begynner da høyst 366 dager frem, som er det lengste en periode kan
 * begynne (#1109). Perioden står hos Henrik, som forløpets uke ikke bruker, så den også kan ligge i den uka (#1114:
 * i romjulen valgte kjøringen før et årsskifte over ett år frem, og lagringen ble avvist).
 */
const NYTT = ((aar) => (addDays(`${aar}-01-01`, -4) <= I_DAG ? `${aar + 1}-01-01` : `${aar}-01-01`))(Number(I_DAG.slice(0, 4)) + 1)
const SLUTT = addDays(NYTT, -4)

/** Alt som er registrert i Sandkasse fra 70 dager før i dag: det et navigasjons- eller Escape-trykk ikke skal endre. */
const alt = () =>
  lokalSql(
    s,
    `select coalesce(string_agg(medarbeider_id || '|' || dato || '|' || status_id, ',' order by medarbeider_id, dato), '') from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(I_DAG, -70)}'`,
  )
/** Det enheten husker om fullsidevisningen, zoomen og radhøyden (visningsinnstillinger). */
const glemEnheten = (side: Side) =>
  side.evaluate(() => Object.keys(localStorage).filter((n) => n.startsWith('personal.kalender.')).forEach((n) => localStorage.removeItem(n)))

const qa = qapunkter()
const punkt = qa.punkt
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
  await innen(15_000, 'fagmiljøet i toppmenyen', async () => (await arbeidsfagmiljoet(side)) !== '')
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  return side
}

/** Adressen byttes inne i appen, som et klikk på en lenke (mellomlageret i minnet står). */
const tilAdressen = (side: Side, adresse: string) => side.evaluate((a: string) => void (location.hash = a), adresse)
const adressen = (side: Side): Promise<string> => side.evaluate(() => location.hash)
const fullside = async (side: Side) => (await side.locator('.kalender[data-fullside]').count()) > 0
async function fullsidePa(side: Side) {
  await side.getByRole('button', { name: 'Fullsidevisning (F)' }).click()
  await innen(5_000, 'fullsidevisningen', () => fullside(side))
  await vent(400)
}
const skuffen = (side: Side) => side.getByRole('button', { name: /Filtre og valg/ })
const skuffApen = async (side: Side) => (await skuffen(side).count()) > 0 && (await skuffen(side).getAttribute('aria-expanded')) === 'true'
const linje = (side: Side) => side.getByRole('region', { name: 'Flervalg' })
const antallValgt = async (side: Side) => ((await linje(side).count()) ? (await linje(side).locator('.flervalg__antall').innerText()).replace(/\s+/g, ' ').trim() : '')
/** «Velg flere» på; i fullsidevisningen står knappen i skuffen, som lukkes etterpå. */
async function velgFlere(side: Side) {
  const iSkuff = await fullside(side)
  if (iSkuff && !(await skuffApen(side))) await skuffen(side).click()
  await side.getByRole('button', { name: 'Velg flere' }).click()
  await innen(5_000, 'flervalget', async () => (await linje(side).count()) > 0)
  if (iSkuff && (await skuffApen(side))) await skuffen(side).click()
}
const rull = (side: Side): Promise<number> => side.evaluate(() => Math.round(document.querySelector<HTMLElement>('.tidslinje__ramme')!.scrollLeft))
const zoom = (side: Side): Promise<string> => side.evaluate(() => getComputedStyle(document.querySelector<HTMLElement>('.tidslinje__ramme')!).getPropertyValue('--tidslinje-bredde').trim())
/** Datoen ved venstre kant av tidslinjen (52 px til høyre for navnekolonnen, som tidslinjen selv måler). */
const kantdato = (side: Side): Promise<string> =>
  side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
    const kant = r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0) + 52
    return [...r.querySelectorAll<HTMLElement>('[data-dato-hode]')].find((h) => h.getBoundingClientRect().right > kant)!.dataset.datoHode!
  })
/** Synes datoens kolonne i tidslinjen, til høyre for den faste navnekolonnen? */
const synligDato = (side: Side, dato: string): Promise<boolean> =>
  side.evaluate((d: string) => {
    const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
    const hode = r.querySelector<HTMLElement>(`[data-dato-hode="${d}"]`)?.getBoundingClientRect()
    const ramme = r.getBoundingClientRect()
    return !!hode && hode.right > ramme.left + (Number(r.dataset.rull) || 0) + 8 && hode.left < ramme.right
  }, dato)
/** Midten av cellen, rullet inn midt i rammen (ingen kantrulling). */
async function midten(side: Side, navn: string, dato: string) {
  const c = celle(side, navn, dato).first()
  await c.evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'center', inline: 'center' }))
  await vent(150)
  const b = await c.boundingBox()
  if (!b) throw new Error(`cellen ${navn} ${dato} synes ikke`)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** Hvilke elementer som ruller loddrett: siden, og elementene i kalenderen med innhold under kanten. */
const loddrett = (side: Side) =>
  side.evaluate(() => {
    const ruller = (el: Element) => {
      const oy = getComputedStyle(el).overflowY
      return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1
    }
    return {
      side: document.documentElement.scrollHeight > innerHeight + 1,
      inni: [...document.querySelectorAll('.kalender, .kalender *')].filter(ruller).map((el) => el.className.toString().split(' ')[0] || el.tagName),
    }
  })
/**
 * Boblen lukkes selv når lagringen er ferdig. Escape bare om den fortsatt står
 * etter det: et Escape-trykk etter at den er lukket, er navigasjon (til forsiden).
 */
async function lukkEtterLagring(side: Side) {
  const lukket = async () => (await side.locator('[role="dialog"]').count()) === 0
  await innen(3_000, 'boblen lukket etter lagringen', lukket).catch(() => lukkBoble(side))
}
/** Et tegn på at noe hentes (venteindikator eller «Henter …») i kalenderen. */
const henter = (side: Side): Promise<boolean> => side.evaluate(() => !!document.querySelector('.kalender .kal__henter, .kalender .ventefelt, .kalender [role="status"] .venteindikator'))

try {
  /** Utgangspunktet: Alma har Ferie mandag–fredag i forløpets uke (en hel periode), Henrik Ferie over årsskiftet. */
  const grunnlag = () => {
    rydd()
    // Vaktene er publisert, så de er operative og står i registreringene.
    sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(NYTT, 30)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
    for (let d = 0; d <= 4; d++) registrer(ALMA, dag(d), 'ferie')
    for (let d = SLUTT; d <= addDays(NYTT, 2); d = addDays(d, 1)) registrer(HENRIK, d, 'ferie')
    for (const navn of [ALMA, HENRIK]) sql(`select personal.normaliser_perioder('${sandkasse}', '${id(navn)}', null, null)`)
    return { alma: perioder(ALMA), henrik: perioder(HENRIK) }
  }
  const start = grunnlag()
  const henrikFor = start.henrik
  /** Et punkt som trenger utgangspunktet, legger det tilbake om et punkt før endte midt i en endring. */
  const sikreGrunnlag = async (side: Side) => {
    if (perioder(ALMA) === start.alma && perioder(HENRIK) === start.henrik) return
    grunnlag()
    await innen(10_000, 'utgangspunktet i kalenderen', async () => (await celle(side, HENRIK, SLUTT).first().getAttribute('aria-label'))?.includes('Ferie') ?? false).catch(() => undefined)
  }
  logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, uka fra ${MAN}, årsskiftet ${NYTT}; Henrik: ${henrikFor}; Alma: ${perioder(ALMA)}`)

  const admin = await nySide({ viewport: { width: 1440, height: 900 } })
  qa.side = admin
  await glemEnheten(admin)

  await punkt('FR1 forsiden og tilbake: med en gang og samme zoom; egne og andres endringer kommer fram uten at tidslinjen flytter seg', async () => {
    const ut: string[] = []
    // Bredere kolonner (huskes på enheten), tidslinjen ved forløpets uke, i fullsidevisningen.
    await admin.evaluate(() => localStorage.setItem('personal.kalender.tidslinje.kolonnebredde', '2'))
    await tilVisning(admin, 'l', dag(2))
    await fullsidePa(admin)
    await midten(admin, ALMA, dag(2))
    const for_ = { rull: await rull(admin), kant: await kantdato(admin), zoom: await zoom(admin) }
    krev(for_.zoom === '2', `zoomen er ${for_.zoom}`)
    // En egen endring i kalenderen (Maja Hjemmekontor i dag), så til forsiden.
    await tilAdressen(admin, `#/personal/kalender/dag/${I_DAG}`)
    await innen(10_000, 'dagsvisningen', async () => (await admin.locator('.kalender .dagvisning').count()) > 0)
    await k.settStatus(admin, MAJA, I_DAG, 'Hjemmekontor')
    await k.iDb(MAJA, I_DAG, 'hjemmekontor', admin)
    await lukkBoble(admin)
    await admin.keyboard.press('l')
    await innen(10_000, 'tidslinjen', async () => (await admin.locator('.kalender .rutenett--tidslinje').count()) > 0)
    await admin.evaluate((d: string) => document.querySelector<HTMLElement>(`.tidslinje__ramme [data-dato-hode="${d}"]`)?.scrollIntoView({ inline: 'center' }), dag(2))
    await midten(admin, ALMA, dag(2))
    krev(await fullside(admin), 'fullsidevisningen sto ikke etter bytte av visning')
    // Til forsiden går man fra den vanlige visningen (toppmenyen); fullsidevisningen avsluttes først.
    await admin.getByRole('button', { name: 'Avslutt fullsidevisning' }).click()
    await innen(5_000, 'vanlig visning', async () => !(await fullside(admin)))
    await vent(300)
    const vist = { rull: await rull(admin), kant: await kantdato(admin) }
    await tilAdressen(admin, '#/')
    await innen(10_000, '«Dagen i dag» med Hjemmekontor', async () => /Hjemmekontor/.test((await admin.locator('.dagen').innerText().catch(() => '')) ?? ''))
    ut.push('egen endring straks i «Dagen i dag»')
    // Tilbake: vist med en gang, uten venteindikator, med samme zoom, posisjon og fullsidevisning.
    await tilAdressen(admin, '#/personal/kalender')
    const start = Date.now()
    let sattHenter = false
    while (Date.now() - start < 1_500) {
      if (await henter(admin)) sattHenter = true
      if ((await admin.locator('.kalender .rutenett--tidslinje').count()) > 0) break
      await vent(20)
    }
    const ms = Date.now() - start
    krev((await admin.locator('.kalender .rutenett--tidslinje').count()) > 0, 'tidslinjen kom ikke innen 1,5 s')
    for (let i = 0; i < 25; i++) {
      if (await henter(admin)) sattHenter = true
      await vent(40)
    }
    krev(!sattHenter, 'en venteindikator viste seg ved retur')
    // Kalenderen åpner på i dag når den vises igjen (docs/personal.md §8.8), med zoomen enheten husker.
    const etter = { kant: await kantdato(admin), zoom: await zoom(admin) }
    krev(etter.zoom === '2', `zoomen etter retur er ${etter.zoom}`)
    // Dagen i dag står ved kanten: den er datoen ved kanten eller en av de sju neste, eller den er synlig rett til
    // venstre for den (kolonnen kan stå delvis under navnekolonnen når tidslinjen alt viste i dag, #1114).
    krev((etter.kant <= I_DAG || (etter.kant === addDays(I_DAG, 1) && (await synligDato(admin, I_DAG)))) && I_DAG <= addDays(etter.kant, 7), `i dag står ikke ved kanten: ${JSON.stringify(etter)} (før: ${JSON.stringify(vist)})`)
    ut.push(`tidslinjen etter ${ms} ms, kant ${etter.kant}, zoom ${etter.zoom}`)
    await bilde(admin, 'fr1-tilbake-fullside')
    // En annen endrer (rett i databasen, som fra en annen økt): kommer i bakgrunnen, først i kalenderen, så på forsiden.
    await midten(admin, JONAS, dag(3))
    const forEndring = await rull(admin)
    registrer(JONAS, dag(3), 'hjemmekontor')
    sql(`select personal.normaliser_perioder('${sandkasse}', '${id(JONAS)}', null, null)`)
    await innen(15_000, 'Jonas Hjemmekontor i tidslinjen', async () => /Hjemmekontor/.test((await celle(admin, JONAS, dag(3)).first().getAttribute('aria-label')) ?? ''))
    await vent(500)
    krev(Math.abs((await rull(admin)) - forEndring) <= 2 && (await zoom(admin)) === '2', `tidslinjen flyttet seg ved oppdateringen: ${forEndring} → ${await rull(admin)}`)
    krev(!(await henter(admin)), 'en venteindikator under oppdateringen i bakgrunnen')
    ut.push('andres endring i kalenderen, posisjon og zoom står')
    registrer(MAJA, I_DAG, 'ferie')
    await tilAdressen(admin, '#/')
    await innen(15_000, '«Dagen i dag» med Majas Ferie', async () => /Ferie/.test((await admin.locator('.dagen').innerText().catch(() => '')) ?? ''))
    ut.push('andres endring på forsiden')
    await tilAdressen(admin, '#/personal/kalender')
    await innen(10_000, 'kalenderen', async () => (await admin.locator('.kalender .rutenett--tidslinje').count()) > 0)
    return ut.join('; ')
  })

  await punkt('FR2 ett Escape, én handling: skuffen, flervalget, fullsiden, så forsiden; mellomrom panorerer bare', async () => {
    const ut: string[] = []
    await tilVisning(admin, 'l', dag(2))
    if (!(await fullside(admin))) await fullsidePa(admin)
    await velgFlere(admin)
    await celle(admin, ALMA, dag(0)).first().click()
    await celle(admin, ALMA, dag(4)).first().click({ modifiers: ['Shift'] })
    await innen(5_000, '1 valgt (5 dager)', async () => (await antallValgt(admin)) === '1 valgt (5 dager)')
    const data = alt()
    // Mellomrom holdt: et drag panorerer, utvalget står.
    const fra = await midten(admin, JONAS, dag(1))
    await admin.mouse.move(fra.x, fra.y)
    await admin.keyboard.down(' ')
    await vent(100)
    const r0 = await rull(admin)
    await admin.mouse.down()
    await admin.mouse.move(fra.x - 180, fra.y, { steps: 10 })
    await admin.mouse.up()
    await admin.keyboard.up(' ')
    await vent(200)
    const r1 = await rull(admin)
    krev(Math.abs(r1 - r0 - 180) <= 3, `håndverktøyet rullet ${r0} → ${r1}`)
    krev((await antallValgt(admin)) === '1 valgt (5 dager)', `utvalget etter håndverktøyet: ${await antallValgt(admin)}`)
    ut.push(`hånden +${r1 - r0} px, utvalget står`)
    await skuffen(admin).click()
    await innen(5_000, 'skuffen åpen', () => skuffApen(admin))
    await bilde(admin, 'fr2-skuff-flervalg-fullside')
    const steg: string[] = []
    const tilstand = async () => `${(await skuffApen(admin)) ? 'skuff' : '-'}|${(await linje(admin).count()) ? 'flervalg' : '-'}|${(await fullside(admin)) ? 'fullside' : '-'}|${(await adressen(admin)).startsWith('#/personal/kalender') ? 'kalender' : 'forsiden'}`
    for (const venter of ['-|flervalg|fullside|kalender', '-|-|fullside|kalender', '-|-|-|kalender', '-|-|-|forsiden']) {
      await admin.keyboard.press('Escape')
      await innen(5_000, `etter Escape: ${venter}`, async () => (await tilstand()) === venter)
      await vent(300)
      krev((await tilstand()) === venter, `etter Escape ${steg.length + 1}: ${await tilstand()}, ikke ${venter}`)
      steg.push(venter.split('|').filter((x) => x !== '-').join('+'))
    }
    krev(alt() === data, 'Escape eller håndverktøyet endret data')
    ut.push(`Escape: ${steg.join(' → ')}`)
    // Utvalget er tømt: «Velg flere» på igjen gir 0 valgt.
    await tilAdressen(admin, '#/personal/kalender')
    await innen(10_000, 'kalenderen', async () => (await admin.locator('.kalender .rutenett--tidslinje').count()) > 0)
    await velgFlere(admin)
    krev(!/[1-9]/.test(await antallValgt(admin)), `utvalget ble ikke tømt: ${await antallValgt(admin)}`)
    await linje(admin).getByRole('button', { name: 'Avslutt' }).click()
    return ut.join('; ')
  })

  await punkt('FR3 en periode over årsskiftet: ny status og ny slutt i én lagring, Angre/Gjør om i ett steg, «Fjern perioden»', async () => {
    const nySlutt = addDays(NYTT, 6)
    await tilVisning(admin, 'l', addDays(NYTT, -2))
    await apneBoble(admin, HENRIK, addDays(NYTT, -1))
    if (!(await periodegruppe(admin).count())) await tilPeriode(admin)
    const fraFelt = await periodegruppe(admin).getByLabel('Fra', { exact: true }).inputValue()
    const tilFelt = await periodegruppe(admin).getByLabel('Til og med').inputValue()
    krev(fraFelt === SLUTT && tilFelt === addDays(NYTT, 2), `periodens datoer i boblen: ${fraFelt}–${tilFelt}`)
    await boble(admin).getByRole('group', { name: 'Status for hele perioden' }).getByRole('button', { name: 'Borte', exact: true }).click()
    await periodegruppe(admin).getByLabel('Til og med').fill(nySlutt)
    await bilde(admin, 'fr3-arsskifte-boble')
    const forrige = await angreNavn(admin)
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    const etter = () => {
      const deler = perioder(HENRIK).split(',').filter(Boolean)
      return deler.length > 0 && deler.every((d) => d.endsWith('|borte')) && deler[0]!.startsWith(`${SLUTT}..`) && deler[deler.length - 1]!.split('|')[0]!.endsWith(`..${nySlutt}`)
    }
    await innen(10_000, 'Borte til den nye slutten', async () => etter()).catch((e: Error) => {
      throw new Error(`${e.message}: ${perioder(HENRIK)}`)
    })
    const lagret = perioder(HENRIK)
    krev(antallSerier(HENRIK) === 1, `Henrik har ${antallSerier(HENRIK)} serier`)
    await lukkEtterLagring(admin)
    await angreEtter(admin, forrige)
    await innen(10_000, 'Ferie tilbake i ett steg', async () => perioder(HENRIK) === henrikFor)
    await admin.keyboard.press('Control+Shift+z')
    await innen(10_000, 'Borte igjen i ett steg', async () => perioder(HENRIK) === lagret)
    // «Fjern perioden» fra en dag i det nye året fjerner hele perioden, også før årsskiftet.
    await apneBoble(admin, HENRIK, addDays(NYTT, 3))
    if (!(await boble(admin).getByRole('button', { name: 'Fjern perioden' }).count())) await tilPeriode(admin)
    const forFjern = await angreNavn(admin)
    await boble(admin).getByRole('button', { name: 'Fjern perioden' }).click()
    await innen(10_000, 'perioden borte', async () => antallSerier(HENRIK) === 0 && dagene(HENRIK, SLUTT, nySlutt).replace(/,/g, '') === '')
    await lukkEtterLagring(admin)
    await angreEtter(admin, forFjern)
    await innen(10_000, 'perioden tilbake', async () => perioder(HENRIK) === lagret)
    return `${henrikFor} → ${lagret}`
  })

  await punkt('FR4 «Vis som» kollega i fullsiden: egen rad øverst, en annens periode til lesing, bare egne celler i et område', async () => {
    const ut: string[] = []
    await tilVisning(admin, 'l', dag(2))
    await sikreGrunnlag(admin)
    await visSomKollega(admin, ALMA)
    await tilVisning(admin, 'l', dag(2))
    if (!(await fullside(admin))) await fullsidePa(admin)
    const forste = await admin.evaluate(() => {
      const rad = document.querySelector<HTMLElement>('.rutenett--tidslinje tbody tr:has([data-mal-person])')
      return { meg: rad?.hasAttribute('data-meg') ?? false, person: rad?.querySelector<HTMLElement>('[data-mal-person]')?.dataset.malPerson ?? '' }
    })
    krev(forste.meg && forste.person === id(ALMA), `første rad: ${JSON.stringify(forste)}`)
    ut.push('Alma øverst og fremhevet')
    for (const tema of ['light', 'dark'] as const) {
      await admin.emulateMedia({ colorScheme: tema })
      await vent(400)
      await bilde(admin, `fr4-vis-som-fullside-${tema === 'light' ? 'lyst' : 'moerkt'}`)
    }
    await admin.emulateMedia({ colorScheme: 'light' })
    // Henriks periode: boblen bare til lesing, uten «Fjern perioden» og uten varighet.
    await apneBoble(admin, HENRIK, SLUTT).catch(async () => {
      await tilVisning(admin, 'l', SLUTT)
      await apneBoble(admin, HENRIK, SLUTT)
    })
    krev((await boble(admin).getByRole('button', { name: 'Fjern perioden' }).count()) === 0, 'kollegaen kan fjerne en annens periode')
    krev((await boble(admin).getByRole('slider', { name: 'Varighet', exact: true }).count()) === 0, 'kollegaen får varighet i en annens boble')
    await lukkBoble(admin)
    ut.push('en annens periode til lesing')
    // Et område over Almas og Jonas' rader velger bare Almas celler.
    await tilVisning(admin, 'l', dag(2))
    if (!(await fullside(admin))) await fullsidePa(admin)
    await velgFlere(admin)
    await celle(admin, ALMA, dag(0)).first().click()
    // Kollegaens celler er sperret i flervalget (aria-disabled); Shift+klikket dit er områdets ende.
    await celle(admin, JONAS, dag(4)).first().click({ modifiers: ['Shift'], force: true })
    await innen(5_000, 'utvalget', async () => /valgt/.test(await antallValgt(admin)))
    const valgtePersoner = await admin.evaluate(() => [...new Set([...document.querySelectorAll<HTMLElement>('.kalender [aria-selected="true"][data-mal-person]')].map((el) => el.dataset.malPerson))])
    krev(valgtePersoner.length === 1 && valgtePersoner[0] === id(ALMA), `valgte rader: ${valgtePersoner.join(', ')}`)
    ut.push(`området: ${await antallValgt(admin)}`)
    await admin.keyboard.press('Escape')
    await innen(5_000, 'flervalget avsluttet', async () => (await linje(admin).count()) === 0)
    krev(await fullside(admin), 'Escape avsluttet fullsidevisningen sammen med flervalget')
    // «Vis som» står ikke i fullsidevisningen; den avsluttes for å bytte tilbake.
    await admin.keyboard.press('Escape')
    await innen(5_000, 'vanlig visning', async () => !(await fullside(admin)))
    await avsluttVisSom(admin)
    return ut.join('; ')
  })

  await punkt('FR5 ett loddrett rulleområde i vanlig visning og fullside, høyt og lavt vindu og smal berøringsskjerm', async () => {
    const ut: string[] = []
    for (const [bredde, hoyde] of [
      [1920, 1080],
      [1440, 520],
    ] as const) {
      await admin.setViewportSize({ width: bredde, height: hoyde })
      for (const tast of ['u', 'l'] as const) {
        await tilVisning(admin, tast, dag(2))
        if (await fullside(admin)) {
          await admin.getByRole('button', { name: 'Avslutt fullsidevisning' }).click()
          await innen(5_000, 'vanlig visning', async () => !(await fullside(admin)))
        }
        const vanlig = await loddrett(admin)
        krev(vanlig.inni.length === 0, `${bredde}×${hoyde} ${tast}: vanlig visning ruller inni ${vanlig.inni.join(', ')}`)
        await fullsidePa(admin)
        const full = await loddrett(admin)
        krev(!full.side && full.inni.length <= 1, `${bredde}×${hoyde} ${tast}: fullside ${JSON.stringify(full)}`)
        ut.push(`${bredde}×${hoyde} ${tast}: ${full.inni.length ? 'flaten ruller' : 'alt får plass'}`)
        await bilde(admin, `fr5-${bredde}x${hoyde}-${tast}`)
        await admin.getByRole('button', { name: 'Avslutt fullsidevisning' }).click()
        await innen(5_000, 'vanlig visning', async () => !(await fullside(admin)))
      }
    }
    await admin.setViewportSize({ width: 1440, height: 900 })
    const mobil = await nySide({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })
    try {
      await tilVisning(mobil, 'l', dag(2))
      await mobil.getByRole('button', { name: 'Fullsidevisning (F)' }).tap()
      await innen(5_000, 'fullsidevisningen på mobil', () => fullside(mobil))
      await vent(400)
      const m = await loddrett(mobil)
      const sidelengs = await mobil.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
      krev(!m.side && m.inni.length <= 1 && !sidelengs, `mobil: ${JSON.stringify(m)}, sidelengs ${sidelengs}`)
      await bilde(mobil, 'fr5-mobil-moerkt')
      ut.push('mobil mørkt: ett rulleområde')
    } finally {
      await mobil.context().close()
    }
    return ut.join('; ')
  })

  await punkt('FR6 ingen feil i konsollen', async () => {
    krev(!konsoll.length, `feil i konsollen: ${konsoll.join(' / ')}`)
  })
} catch (e) {
  uventetFeil(e)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
