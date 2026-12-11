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
 *
 * Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag
 * fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalperiodesomenstatus.ts
 */
import { addDays } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikrePeriodeoppsett, sikreSandkasse, type Side } from './personalhjelp'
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
const { I_DAG, MAN, dag, NAVN, rydd, perioder, antallSerier, dagene, egenOpplysning, tilVisning, apneBoble, nyPeriode, periodegruppe } = periodehjelp(s, sandkasse, k, adminId)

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

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
