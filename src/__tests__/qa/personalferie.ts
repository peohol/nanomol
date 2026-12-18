/**
 * Nettleserkontrollen av fanen Ferie (#1041, etappe B #1043; docs/personal.md
 * §6.6, docs/personal-design.md «Ferie») i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse. Sandkasse får ferieplanleggingen med migrasjonen
 * `personal_ferie_utproving`, som i produksjonen.
 *
 * - FE1 lokal administrator utpeker en ferieansvarlig i Medarbeidere; fanen
 *   Ferie står bare for den ferieansvarlige («Vis som»).
 * - FE2 lista viser ønskene gruppert på medarbeider; vurderingene lagres med
 *   en gang og står i databasen.
 * - FE3 bekreftelsen: dialogen lister delene; «Bekreft og varsle» gjør det
 *   godkjente ønsket til Ferie og fjerner det avviste.
 * - FE4 mobil, mørkt: lista med vurderingene.
 *
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalferie.ts
 */
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_ferie_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { id } = k
const { dag, NAVN, rydd, registrer } = periodehjelp(s, sandkasse, k, adminId)
const ANSVARLIG = NAVN.alma

/** Vurderingene, vedtakene og utpekingene i Sandkasse tas bort, så kontrollen starter og slutter likt. */
const ryddFerie = () =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     delete from personal.ferievurderinger where fagmiljo_id = '${sandkasse}';
     delete from personal.feriegodkjenninger where fagmiljo_id = '${sandkasse}';
     delete from personal.ferieavslag where fagmiljo_id = '${sandkasse}';
     delete from personal.feriebeskjeder where fagmiljo_id = '${sandkasse}';
     delete from personal.feriesaker where fagmiljo_id = '${sandkasse}';
     delete from personal.ferievedtak where fagmiljo_id = '${sandkasse}';
     delete from personal.feriebekreftelser where fagmiljo_id = '${sandkasse}';
     delete from personal.ferieansvarlige where fagmiljo_id = '${sandkasse}';
     commit;`,
  )
const visSom = (navn: string) =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     insert into personal.vis_som (bruker_id, fagmiljo_id, rolle, medarbeider_id) values ('${adminId}', '${sandkasse}', 'reader', '${id(navn)}')
     on conflict (bruker_id, fagmiljo_id) do update set rolle = excluded.rolle, medarbeider_id = excluded.medarbeider_id, endret_kl = now();
     commit;`,
  )
const statuser = (navn: string, fra: string, til: string) =>
  lokalSql(s, `select coalesce(string_agg(status_id, ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato between '${fra}' and '${til}'`)
const vurderinger = () =>
  lokalSql(s, `select coalesce(string_agg(deler->0->>'vurdering', ',' order by fra), '') from personal.ferievurderinger where fagmiljo_id = '${sandkasse}'`)

rydd()
ryddFerie()
// Ida ønsker fri mandag–onsdag, Jonas torsdag–fredag samme uke.
for (const n of [0, 1, 2]) registrer(NAVN.ida, dag(n), 'onske-fri')
for (const n of [3, 4]) registrer(NAVN.jonas, dag(n), 'onske-fri', 'Familiebesøk')
logg(`Sandkasse ${sandkasse}, ønskene fra ${dag(0)}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
/** Laster siden på nytt på adressen, så et nytt «Vis som» gjelder. */
async function til(side: Side, adresse: string) {
  await side.goto('about:blank')
  await side.goto(`${miljo.url}/${adresse}`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
}
const fane = (side: Side) => side.locator('nav.kalenderfaner').getByRole('link', { name: 'Ferie' })
const bryter = (side: Side, navn: string) => side.locator('.ferievurdering', { has: side.getByRole('slider', { name: new RegExp(`^Vurdering av ${navn}`) }) })
const velgVurdering = (side: Side, navn: string, valg: string) => bryter(side, navn).locator('.trinnbryter__valg', { hasText: valg }).click()

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('FE1 lokal administrator utpeker en ferieansvarlig; fanen står bare for den ferieansvarlige', async () => {
    await til(admin, '#/personal/medarbeidere')
    const seksjon = admin.getByRole('region', { name: 'Ferieansvarlige' })
    await innen(15_000, 'seksjonen Ferieansvarlige', () => seksjon.isVisible())
    krev(!(await fane(admin).isVisible()), 'fanen Ferie står for den som ikke er ferieansvarlig')
    await seksjon.getByLabel(ANSVARLIG).click()
    await innen(10_000, 'utpekingen i databasen', async () => lokalSql(s, `select count(*) from personal.ferieansvarlige where medarbeider_id = '${id(ANSVARLIG)}' and til is null`) === '1')
    await seksjon.scrollIntoViewIfNeeded()
    await bilde(admin, 'fe1-utpeking')
    visSom(ANSVARLIG)
    await til(admin, '#/personal/ferie')
    await innen(15_000, 'fanen Ferie', () => fane(admin).isVisible())
  })

  await qa.punkt('FE2 lista: ønskene per medarbeider, vurderingene lagres med en gang', async () => {
    await innen(15_000, 'Idas ønske', () => bryter(admin, NAVN.ida).isVisible())
    krev(await bryter(admin, NAVN.jonas).isVisible(), 'Jonas sitt ønske mangler')
    krev(await admin.getByText('Familiebesøk').isVisible(), 'merknaden mangler')
    await bilde(admin, 'fe2-lista')
    await velgVurdering(admin, NAVN.ida, 'Godkjenn')
    await velgVurdering(admin, NAVN.jonas, 'Avvis')
    await innen(10_000, 'vurderingene i databasen', async () => vurderinger() === 'godkjenn,avvis')
    await innen(10_000, '«Vurdert av»', () => admin.getByText(/Vurdert av/).first().isVisible())
    await bilde(admin, 'fe2-vurdert')
    return vurderinger()
  })

  await qa.punkt('FE3 bekreftelsen: godkjent blir Ferie, avvist fjernes', async () => {
    await admin.getByRole('region', { name: 'Bekreftelse' }).getByRole('button', { name: 'Bekreft' }).click()
    const dialog = admin.getByRole('dialog', { name: 'Bekreft behandling av ferieønsker' })
    await innen(10_000, 'dialogen', () => dialog.isVisible())
    const tekst = (await dialog.innerText()).replace(/\s+/g, ' ')
    krev(tekst.includes(NAVN.ida) && tekst.includes(NAVN.jonas), `dialogen: ${tekst}`)
    await bilde(admin, 'fe3-dialog')
    await dialog.getByRole('button', { name: 'Bekreft og varsle' }).click()
    await innen(15_000, 'kvitteringen', () => admin.getByText(/Bekreftet: 1 godkjenning og 1 avvisning/).isVisible())
    krev(statuser(NAVN.ida, dag(0), dag(2)) === 'ferie,ferie,ferie', `Ida: ${statuser(NAVN.ida, dag(0), dag(2))}`)
    krev(statuser(NAVN.jonas, dag(3), dag(4)) === '', `Jonas: ${statuser(NAVN.jonas, dag(3), dag(4))}`)
    krev(lokalSql(s, `select count(*) from personal.ferievedtak where fagmiljo_id = '${sandkasse}'`) === '2', 'vedtakene')
    await bilde(admin, 'fe3-kvittering')
  })

  await qa.punkt('FE4 mobil, mørkt: lista med vurderingene', async () => {
    registrer(NAVN.noor, dag(7), 'onske-fri')
    registrer(NAVN.noor, dag(8), 'onske-fri')
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/personal/ferie`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await innen(15_000, 'Noors ønske', () => bryter(mobil, NAVN.noor).isVisible())
    await velgVurdering(mobil, NAVN.noor, 'Godkjenn')
    await innen(10_000, 'vurderingen i databasen', async () => vurderinger() === 'godkjenn')
    await bilde(mobil, 'fe4-mobil')
    const bredde = await mobil.evaluate(() => document.documentElement.scrollWidth)
    krev(bredde <= 390, `siden er ${bredde} px bred`)
  })
} finally {
  rydd()
  ryddFerie()
  await miljo.avslutt()
  rapport()
}
