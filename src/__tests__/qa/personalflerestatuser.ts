/**
 * Nettleserkontrollen av flere statuser per medarbeider per dag (#1028;
 * docs/personal.md §6.5, docs/personal-design.md §2 og §4) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse. Sandkasse får kombinasjonene med
 * migrasjonen `personal_pilot_flere_statuser`, som i produksjonen; versjonen
 * tas bort igjen til slutt.
 *
 * - FL1 PC, uka: Hjemmekontor, så «Legg til status» med to møter; tre
 *   registreringer i databasen, og cellen viser hovedstatusen med ikoner
 *   inni cellen.
 * - FL2 Ferie over Hjemmekontor ber om bekreftelse og viser det som fjernes;
 *   «Avbryt» endrer ingenting, «Bytt» gir bare Ferie.
 * - FL3 måneden og tidslinjen viser hovedstatusen med ikoner eller «+N».
 * - FL4 mobil (berøring, mørkt tema): dagsvisningen viser hver status, og
 *   arket har brikkene.
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalflerestatuser.ts
 */
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { boble, celle, lukkBoble, settStatus, iDb } = k
const { dag, NAVN, rydd, tilVisning, apneBoble } = periodehjelp(s, sandkasse, k, adminId)

/** Oppsettversjonen med kombinasjonene tas bort (oppsett er ellers uforanderlig), så andre kontroller får Sandkasse som før. */
const utenKombinasjoner = () =>
  lokalSql(s, `begin; set local session_replication_role = replica; delete from personal.oppsett where fagmiljo_id = '${sandkasse}' and regler ? 'displayPriority'; commit;`)

rydd()
utenKombinasjoner()
kjorMigrasjon(s, 'personal_pilot_flere_statuser')
krev(lokalSql(s, `select count(*) from personal.oppsett where fagmiljo_id = '${sandkasse}' and regler ? 'displayPriority'`) === '1', 'Sandkasse fikk ikke kombinasjonene')
logg(`Sandkasse ${sandkasse}, uka fra ${dag(0)}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
const D = dag(1)
/** Idas statuser på dagen, sortert, kommaseparert. */
const statuser = () => lokalSql(s, `select coalesce(string_agg(status_id, ',' order by status_id), '') from personal.oppforinger where medarbeider_id = '${k.id(NAVN.ida)}' and dato = '${D}'`)
const brikker = (side: Side) => boble(side).getByRole('group', { name: 'Statusene denne dagen' })
const leggTil = async (side: Side, status: string, forventet: string) => {
  await brikker(side).getByRole('button', { name: 'Legg til status' }).click()
  await boble(side).getByRole('button', { name: status, exact: true }).last().click()
  await innen(10_000, `«${forventet}» i databasen`, async () => statuser() === forventet)
}

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('FL1 PC, uka: «Legg til status» legger Møte to ganger ved siden av Hjemmekontor', async () => {
    await tilVisning(admin, 'u', D)
    await settStatus(admin, NAVN.ida, D, 'Hjemmekontor')
    await iDb(NAVN.ida, D, 'hjemmekontor', admin)
    await innen(5_000, 'brikkene', () => brikker(admin).isVisible())
    // Bare statusene som kan stå sammen med Hjemmekontor, tilbys.
    await brikker(admin).getByRole('button', { name: 'Legg til status' }).click()
    krev((await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).count()) === 0, 'Ferie tilbys ved siden av Hjemmekontor')
    await bilde(admin, 'fl1-legg-til')
    await boble(admin).getByRole('button', { name: 'Møte', exact: true }).last().click()
    await innen(10_000, 'Møte i databasen', async () => statuser() === 'hjemmekontor,mote')
    await leggTil(admin, 'Møte', 'hjemmekontor,mote,mote')
    krev((await brikker(admin).getByRole('button').count()) === 4, `brikkene: ${await brikker(admin).innerText()}`)
    await bilde(admin, 'fl1-boblen')
    await lukkBoble(admin)
    // Ikonene står inni cellen, ved siden av hovedstatusen.
    const utenfor = await celle(admin, NAVN.ida, D).first().evaluate((el: Element) => {
      const td = el.closest('td')!.getBoundingClientRect()
      const t = el.querySelector('.statusmerke__tillegg')?.getBoundingClientRect()
      return t ? Math.max(0, t.right - td.right, td.left - t.left) : -1
    })
    krev(utenfor === 0, `ikonene stikker ${utenfor} px ut av cellen`)
    const tillegg = await celle(admin, NAVN.ida, D).first().locator('.statusmerke__tilleggsikon, .statusmerke__flere').count()
    krev(tillegg >= 1, 'cellen viser ikke de andre statusene')
    await bilde(admin, 'fl1-uka')
    return statuser()
  })

  await qa.punkt('FL2 Ferie over Hjemmekontor: bekreftelse med det som fjernes; Avbryt endrer ingenting', async () => {
    await apneBoble(admin, NAVN.ida, D)
    await brikker(admin).getByRole('button', { name: 'Hjemmekontor' }).click()
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    const sporsmal = boble(admin).locator('.statusboble__overta')
    await innen(5_000, 'bekreftelsen', () => sporsmal.isVisible())
    const tekst = (await sporsmal.innerText()).replace(/\s+/g, ' ')
    krev(/Ferie kan ikke stå sammen med andre statuser denne dagen/.test(tekst) && (tekst.match(/Møte/g) ?? []).length === 2, `teksten: ${tekst}`)
    await bilde(admin, 'fl2-bekreft')
    await sporsmal.getByRole('button', { name: 'Avbryt' }).click()
    krev(statuser() === 'hjemmekontor,mote,mote', `endret etter Avbryt: ${statuser()}`)
    await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
    await innen(5_000, 'bekreftelsen', () => sporsmal.isVisible())
    await sporsmal.getByRole('button', { name: /^Bytt/ }).click()
    await innen(10_000, 'bare Ferie', async () => statuser() === 'ferie')
    await lukkBoble(admin)
    return tekst
  })

  await qa.punkt('FL3 måneden og tidslinjen: hovedstatusen med ikoner eller «+N»', async () => {
    lokalSql(s, `delete from personal.oppforinger where medarbeider_id = '${k.id(NAVN.ida)}' and dato = '${D}'`)
    await tilVisning(admin, 'u', D)
    await settStatus(admin, NAVN.ida, D, 'Forskning')
    await iDb(NAVN.ida, D, 'forskning', admin)
    await leggTil(admin, 'Undervisning', 'forskning,undervisning')
    await leggTil(admin, 'Møte', 'forskning,mote,undervisning')
    await leggTil(admin, 'Hjemmekontor', 'forskning,hjemmekontor,mote,undervisning')
    await lukkBoble(admin)
    await tilVisning(admin, 'm', D)
    await bilde(admin, 'fl3-maneden')
    await tilVisning(admin, 'l', D)
    const flere = await celle(admin, NAVN.ida, D).first().locator('.statusmerke__flere').innerText().catch(() => '')
    krev(/^\+\d$/.test(flere.trim()), `tidslinjen: «${flere}»`)
    await bilde(admin, 'fl3-tidslinjen')
    return flere
  })

  await qa.punkt('FL4 mobil, mørkt: dagsvisningen viser hver status, og arket har brikkene', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await tilVisning(mobil, 'd', D)
    await bilde(mobil, 'fl4-dagen')
    await celle(mobil, NAVN.ida, D).first().tap()
    await innen(5_000, 'arket', () => boble(mobil).isVisible())
    await innen(5_000, 'brikkene', () => brikker(mobil).isVisible())
    krev((await brikker(mobil).getByRole('button').count()) === 5, `brikkene: ${await brikker(mobil).innerText()}`)
    await bilde(mobil, 'fl4-arket')
  })
} finally {
  rydd()
  utenKombinasjoner()
  await miljo.avslutt()
  rapport()
}
