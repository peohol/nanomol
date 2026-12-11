/**
 * Nettleserkontrollen av perioden som én status (#900, del C av #897;
 * docs/personal-aktiviteter.md §14.7, A-PER-11 og A-PER-12) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse (`qa-admin` er vaktplanansvarlig der).
 *
 * - PS1 en annen status for hele perioden: Ferie man.–fre. med en merknad
 *   onsdag blir Borte i «Status for hele perioden», merknaden står, og Angre
 *   og Gjør om tar hele endringen i ett steg.
 * - PS2 «Fjern perioden» fjerner hele perioden, og Angre gir den tilbake.
 * - PS3 flervalget: en hel periode er «1 valgt (5 dager)» og «Fjern 1
 *   status?», og fjernes med ett steg i Angre.
 * - PS4 en delvis valgt periode viser «2 av 5 dager valgt» og fjerner bare de
 *   valgte dagene; sammen med en vaktperiode hos en annen er det to statuser.
 * - PS5 flervalgets forhåndsvisning på mobil (berøring), i lyst og mørkt tema:
 *   en delvis valgt periode (2 av 4 dager) med «Valgte dager | Hele perioden» innenfor
 *   skjermen, uten sidelengs rulling; Avbryt endrer ingenting.
 * - PS6 en periode som har begynt (registreringer fra mandag denne uken, kjøres
 *   tirsdag–fredag): Fra står fast, «Fjern resten av perioden», og en annen
 *   status gjelder fra i dag, mens dagene som har vært, står; Angre gir alt
 *   tilbake.
 *
 * Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag
 * fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalperiodesomenstatus.ts
 */
import { addDays, startOfWeek, weekdayIndex } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikrePeriodeoppsett, sikreSandkasse, vent, type Side } from './personalhjelp'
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
const { sql, id, celle, boble, angreNavn, angreEtter, lukkBoble } = k
const { I_DAG, MAN, dag, NAVN, rydd, perioder, antallSerier, dagene, registrer, egenOpplysning, tilVisning, apneBoble, nyPeriode, tilPeriode, periodegruppe } = periodehjelp(s, sandkasse, k, adminId)

rydd()
// Vaktene er publisert, så de er operative (ikke kladd) og står i registreringene.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag(90)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, perioden fra ${MAN}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 2 })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  const merknad = (navn: string, dato: string) =>
    lokalSql(s, `select coalesce((select merknad from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${dato}'), '')`)
  const linje = () => admin.getByRole('region', { name: 'Flervalg' })
  const forhand = () => admin.getByRole('dialog', { name: 'Før lagring' })

  await qa.punkt('PS1 Ferie blir Borte for hele perioden, med merknaden, og angres i ett steg', async () => {
    await tilVisning(admin, 'u', MAN)
    await nyPeriode(admin, NAVN.jonas, dag(0), dag(4), 'Ferie')
    await innen(10_000, 'Ferie', async () => perioder(NAVN.jonas) === `${dag(0)}..${dag(4)}|ferie`)
    await lukkBoble(admin)
    egenOpplysning(NAVN.jonas, dag(2), 'Hytta')
    await tilVisning(admin, 'u', MAN)
    await apneBoble(admin, NAVN.jonas, dag(1))
    const hele = boble(admin).getByRole('group', { name: 'Status for hele perioden' })
    await hele.getByRole('button', { name: 'Borte', exact: true }).click()
    const fot = await boble(admin).locator('[data-periodeendring]').innerText()
    krev(/^Borte .*5 dager i stedet for Ferie$/.test(fot.replace(/\s+/g, ' ').trim()), `foten: ${fot}`)
    await bilde(admin, 'ps1-annen-status-for-perioden')
    const forrige = await angreNavn(admin)
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'Borte', async () => dagene(NAVN.jonas, dag(0), dag(4)) === 'borte,borte,borte,borte,borte')
    krev(merknad(NAVN.jonas, dag(2)) === 'Hytta', `merknaden onsdag: «${merknad(NAVN.jonas, dag(2))}»`)
    await lukkBoble(admin)
    await angreEtter(admin, forrige)
    await innen(10_000, 'Ferie tilbake', async () => dagene(NAVN.jonas, dag(0), dag(4)) === 'ferie,ferie,ferie,ferie,ferie')
    krev(merknad(NAVN.jonas, dag(2)) === 'Hytta', 'merknaden etter Angre')
    await admin.keyboard.press('Control+Shift+z')
    await innen(10_000, 'Borte igjen', async () => dagene(NAVN.jonas, dag(0), dag(4)) === 'borte,borte,borte,borte,borte')
    return perioder(NAVN.jonas)
  })

  await qa.punkt('PS2 «Fjern perioden» fjerner hele perioden, og Angre gir den tilbake', async () => {
    await tilVisning(admin, 'u', MAN)
    await apneBoble(admin, NAVN.jonas, dag(3))
    const forrige = await angreNavn(admin)
    await boble(admin).getByRole('button', { name: 'Fjern perioden' }).click()
    await innen(10_000, 'perioden borte', async () => dagene(NAVN.jonas, dag(0), dag(4)) === ',,,,' && antallSerier(NAVN.jonas) === 0)
    await lukkBoble(admin).catch(() => undefined)
    await angreEtter(admin, forrige)
    await innen(10_000, 'perioden tilbake', async () => dagene(NAVN.jonas, dag(0), dag(4)) === 'borte,borte,borte,borte,borte')
  })

  await qa.punkt('PS3 flervalget: en hel periode er én status og fjernes i ett steg', async () => {
    const fra = dag(7)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.alma, fra, addDays(fra, 4), 'Ferie')
    await innen(10_000, 'Ferie for Alma', async () => perioder(NAVN.alma) === `${fra}..${addDays(fra, 4)}|ferie`)
    await lukkBoble(admin)
    await admin.getByRole('button', { name: 'Velg flere' }).click()
    await celle(admin, NAVN.alma, fra).first().click()
    await celle(admin, NAVN.alma, addDays(fra, 4)).first().click({ modifiers: ['Shift'] })
    await innen(5_000, '1 valgt (5 dager)', async () => (await linje().locator('.flervalg__antall').innerText()).replace(/\s+/g, ' ').trim() === '1 valgt (5 dager)')
    await linje().getByRole('button', { name: 'Fjern status' }).click()
    await innen(5_000, 'forhåndsvisningen', () => forhand().isVisible())
    const tekst = await forhand().innerText()
    krev(/Fjern 1 status\?/.test(tekst) && /Ferie, .*\(5 dager\)/.test(tekst.replace(/\s+/g, ' ')), `forhåndsvisningen: ${tekst}`)
    await bilde(admin, 'ps3-flervalg-hel-periode')
    const forrige = await angreNavn(admin)
    await forhand().getByRole('button', { name: 'Fjern', exact: true }).click()
    await innen(10_000, 'Ferie fjernet', async () => antallSerier(NAVN.alma) === 0)
    await angreEtter(admin, forrige)
    await innen(10_000, 'Ferie tilbake', async () => perioder(NAVN.alma) === `${fra}..${addDays(fra, 4)}|ferie`)
    await linje().getByRole('button', { name: 'Avslutt' }).click()
  })

  await qa.punkt('PS4 en delvis valgt periode og en vaktperiode: to statuser, bare de valgte dagene', async () => {
    const fra = dag(7)
    await nyPeriode(admin, NAVN.noor, fra, addDays(fra, 1), 'Vakt 1')
    await innen(10_000, 'vaktene', async () => dagene(NAVN.noor, fra, addDays(fra, 1)) === 'vakt1,vakt1')
    await lukkBoble(admin)
    await tilVisning(admin, 'u', fra)
    await admin.getByRole('button', { name: 'Velg flere' }).click()
    await celle(admin, NAVN.alma, addDays(fra, 1)).first().click()
    await celle(admin, NAVN.alma, addDays(fra, 2)).first().click({ modifiers: ['Shift'] })
    await celle(admin, NAVN.noor, fra).first().click({ modifiers: ['Control'] })
    await celle(admin, NAVN.noor, addDays(fra, 1)).first().click({ modifiers: ['Control'] })
    await innen(5_000, '2 valgt (4 dager)', async () => (await linje().locator('.flervalg__antall').innerText()).replace(/\s+/g, ' ').trim() === '2 valgt (4 dager)')
    await linje().getByRole('button', { name: 'Fjern status' }).click()
    await innen(5_000, 'forhåndsvisningen', () => forhand().isVisible())
    const delvis = await forhand().locator('[data-del="delvis"]').innerText()
    krev(/2 av 5 dager valgt/.test(delvis), `den delvise perioden: ${delvis}`)
    krev((await forhand().locator('[data-del="hel"]').count()) === 1, 'vaktperioden er ikke én hel status')
    await bilde(admin, 'ps4-flervalg-delvis-periode')
    await forhand().getByRole('button', { name: 'Fjern', exact: true }).click()
    await innen(10_000, 'bare de valgte dagene', async () => dagene(NAVN.alma, fra, addDays(fra, 4)) === 'ferie,,,ferie,ferie' && dagene(NAVN.noor, fra, addDays(fra, 1)) === ',')
    await linje().getByRole('button', { name: 'Avslutt' }).click()
    return perioder(NAVN.alma)
  })

  await qa.punkt('PS5 mobil, lyst og mørkt: forhåndsvisningen av en delvis valgt periode står innenfor skjermen', async () => {
    const fra = dag(14)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.henrik, fra, addDays(fra, 3), 'Ferie')
    await innen(10_000, 'Ferie for Henrik', async () => perioder(NAVN.henrik) === `${fra}..${addDays(fra, 3)}|ferie`)
    await lukkBoble(admin)
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    try {
      await mobil.goto(`${miljo.url}/#/`)
      await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
      if ((await arbeidsfagmiljoet(mobil)) !== SANDKASSE) await byttFagmiljo(mobil, SANDKASSE)
      // Mobilen har dag, måned og tidslinje: dagen fra adressen, så «L» i visningsvelgeren.
      await tilVisning(mobil, 'd', fra)
      const bryter = mobil.locator('.trinnbryter', { has: mobil.getByRole('slider', { name: 'Visning' }) })
      await bryter.locator('.trinnbryter__valg', { hasText: /^L$/ }).tap()
      await innen(10_000, 'tidslinjen', async () => /^Tidslinje$/.test((await mobil.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''))
      await mobil.getByRole('button', { name: 'Velg flere' }).tap()
      for (const n of [1, 2]) {
        const c = celle(mobil, NAVN.henrik, addDays(fra, n)).first()
        await c.evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'center', inline: 'center' }))
        await c.tap()
      }
      const mlinje = mobil.getByRole('region', { name: 'Flervalg' })
      await innen(5_000, '1 valgt (2 dager)', async () => (await mlinje.locator('.flervalg__antall').innerText()).replace(/\s+/g, ' ').trim() === '1 valgt (2 dager)')
      await mlinje.getByRole('button', { name: 'Fjern status' }).tap()
      const mforhand = mobil.getByRole('dialog', { name: 'Før lagring' })
      await innen(5_000, 'forhåndsvisningen', () => mforhand.isVisible())
      const delvis = await mforhand.locator('[data-del="delvis"]').innerText()
      krev(/2 av 4 dager valgt/.test(delvis), `den delvise perioden: ${delvis}`)
      for (const tema of ['light', 'dark'] as const) {
        await mobil.emulateMedia({ colorScheme: tema })
        await vent(250)
        const boks = await mforhand.boundingBox()
        krev(!!boks && boks.x >= 0 && boks.x + boks.width <= 390 + 0.5, `forhåndsvisningen utenfor skjermen: ${JSON.stringify(boks)}`)
        const bred = await mobil.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        krev(bred <= 0, `siden ruller sidelengs ${bred} px (${tema})`)
        // Trinnbryteren og knappene er hele og kan trykkes.
        for (const navn of ['Valgte dager', 'Hele perioden']) krev(await mforhand.getByText(navn, { exact: true }).isVisible(), `«${navn}» vises ikke (${tema})`)
        await bilde(mobil, `ps5-flervalg-mobil-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      }
      await mobil.emulateMedia({ colorScheme: 'light' })
      await mforhand.getByRole('button', { name: 'Avbryt' }).tap()
      await innen(5_000, 'forhåndsvisningen lukket', async () => !(await mforhand.isVisible()))
      krev(dagene(NAVN.henrik, fra, addDays(fra, 3)) === 'ferie,ferie,ferie,ferie', 'Avbryt endret perioden')
      await mlinje.getByRole('button', { name: 'Avslutt' }).tap()
    } catch (e) {
      await bilde(mobil, 'feil-PS5-mobil')
      throw e
    } finally {
      await mobil.close()
    }
  })

  await qa.punkt('PS6 en periode som har begynt: Fra står fast, og en annen status gjelder fra i dag', async () => {
    const ukedag = weekdayIndex(I_DAG)
    if (ukedag < 1 || ukedag > 4) return `hoppet over: kjøres tirsdag–fredag (i dag ${I_DAG})`
    const man = startOfWeek(I_DAG)
    const fre = addDays(man, 4)
    for (let d = man; d <= fre; d = addDays(d, 1)) registrer(NAVN.maja, d, 'ferie')
    await tilVisning(admin, 'u', I_DAG)
    await apneBoble(admin, NAVN.maja, I_DAG)
    // Ferie dag for dag (cellelaget) åpner i «Denne dagen».
    await tilPeriode(admin)
    const gruppe = periodegruppe(admin)
    await innen(10_000, '«Fjern resten av perioden»', () => boble(admin).getByRole('button', { name: 'Fjern resten av perioden' }).isVisible())
    krev(await gruppe.getByLabel('Fra', { exact: true }).first().isDisabled(), 'Fra kan endres i en periode som har begynt')
    await gruppe.getByRole('group', { name: 'Status for hele perioden' }).getByRole('button', { name: 'Borte', exact: true }).click()
    const fot = (await boble(admin).locator('[data-periodeendring]').innerText()).replace(/\s+/g, ' ').trim()
    // Den nye statusen gjelder fra i dag: foten viser bare dagene fra i dag.
    const igjen = Array.from({ length: 5 }, (_, i) => addDays(man, i)).filter((d) => d >= I_DAG).length
    krev(new RegExp(`^Borte ${Number(I_DAG.slice(8))}\\..*${igjen} dag(er)? i stedet for Ferie$`).test(fot), `foten: ${fot}`)
    await bilde(admin, 'ps6-periode-som-har-begynt')
    const forrige = await angreNavn(admin)
    await gruppe.getByRole('button', { name: 'Lagre periode' }).click()
    const venter = Array.from({ length: 5 }, (_, i) => (addDays(man, i) < I_DAG ? 'ferie' : 'borte')).join()
    await innen(10_000, 'Borte fra i dag', async () => dagene(NAVN.maja, man, fre) === venter)
    await lukkBoble(admin).catch(() => undefined)
    await angreEtter(admin, forrige)
    await innen(10_000, 'Ferie tilbake', async () => dagene(NAVN.maja, man, fre) === 'ferie,ferie,ferie,ferie,ferie')
    return venter
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
