/**
 * Nettleserkontrollen av «Abonner på kalender» (#993;
 * docs/personal-kalenderabonnement.md) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og de syntetiske
 * medarbeiderne i Sandkasse. Selve kalenderfila prøves i
 * `kalenderabonnement.db.test.ts` (serverendepunktet finnes ikke lokalt).
 *
 * - KA1 PC, «Vis som» Alma Berg: «Abonner på kalender» under filtrene åpner
 *   vinduet med de tre valgene på, «Tilpass statuser» med «Ønske om fri» av,
 *   og «Opprett abonnement» gir lenken én gang, med Kopier og veiledningen
 *   (Outlook først). Databasen har bare SHA-256 av nøkkelen.
 * - KA2 PC: vinduet åpnet igjen viser at abonnementet er aktivt, uten lenken;
 *   et endret valg lagres med samme nøkkel; «Lag ny lenke» bytter nøkkelen
 *   etter et ja; «Avslutt abonnementet» sletter det etter et ja.
 * - KA3 mobil, mørkt, fortsatt som Alma Berg: inngangen i «Mine vakter» åpner vinduet som et ark,
 *   og lenken og knappene får plass i bredden.
 *
 * Abonnementene i Sandkasse, «Vis som» og registreringene fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalkalenderabonnement.ts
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
kjorMigrasjon(s, 'personal_kalenderabonnement_utproving')

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { visSomKollega } = k
const { dag, NAVN, rydd, tilVisning } = periodehjelp(s, sandkasse, k, adminId)
const ryddAbonnement = () => lokalSql(s, `delete from personal.kalenderabonnementer where fagmiljo_id = '${sandkasse}'`)
const hashen = () => lokalSql(s, `select coalesce((select encode(nokkel_hash, 'hex') from personal.kalenderabonnementer where fagmiljo_id = '${sandkasse}'), '')`)
const sha256 = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('')

rydd()
ryddAbonnement()
logg(`Sandkasse ${sandkasse}`)

const qa = qapunkter()
const miljo = await apneTestmiljo()
const vindu = (side: Side) => side.getByRole('dialog', { name: 'Abonner på kalender' })
const lenkefelt = (side: Side) => vindu(side).getByRole('textbox', { name: 'Din personlige lenke' })
const nokkelI = (lenke: string) => /\/api\/kalender\/([0-9a-f]{64})\.ics$/.exec(lenke)?.[1] ?? ''

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('KA1 PC: vinduet, valgene og lenken én gang', async () => {
    await tilVisning(admin, 'u', dag(1))
    await visSomKollega(admin, NAVN.alma)
    await admin.getByRole('button', { name: 'Abonner på kalender' }).click()
    await innen(10_000, 'vinduet', () => vindu(admin).getByRole('checkbox', { name: 'Mine vakter' }).isVisible())
    for (const navn of ['Mine vakter', 'Mine øvrige statuser', 'Felles aktiviteter som gjelder meg']) {
      krev(await vindu(admin).getByRole('checkbox', { name: navn }).isChecked(), `${navn} er ikke valgt`)
    }
    await vindu(admin).getByText('Tilpass statuser').click()
    await innen(5_000, 'statustypene', () => vindu(admin).getByRole('checkbox', { name: 'Ønske om fri' }).isVisible())
    krev(!(await vindu(admin).getByRole('checkbox', { name: 'Ønske om fri' }).isChecked()), '«Ønske om fri» er valgt som standard')
    krev(await vindu(admin).getByRole('checkbox', { name: 'Hjemmekontor' }).isChecked(), 'Hjemmekontor er ikke valgt')
    krev((await vindu(admin).getByRole('checkbox', { name: 'Vakt 1' }).count()) === 0, 'vaktene står blant statusene')
    await bilde(admin, 'ka1-valg')
    await vindu(admin).getByRole('button', { name: 'Opprett abonnement' }).click()
    await innen(10_000, 'lenken', () => lenkefelt(admin).isVisible())
    const lenke = await lenkefelt(admin).inputValue()
    const nokkel = nokkelI(lenke)
    krev(nokkel, `lenken: ${lenke}`)
    krev(hashen() === (await sha256(nokkel)), 'databasen har ikke SHA-256 av nøkkelen')
    krev(!lokalSql(s, `select valg::text from personal.kalenderabonnementer where fagmiljo_id = '${sandkasse}'`).includes(nokkel), 'nøkkelen står i databasen')
    krev(await vindu(admin).getByText('Nye Outlook og Outlook på nett').isVisible(), 'veiledningen for Outlook står ikke først')
    krev(await vindu(admin).getByRole('link', { name: 'Åpne i kalenderappen' }).getAttribute('href') === lenke.replace(/^https?:/, 'webcal:'), 'webcal-lenken')
    await bilde(admin, 'ka1-lenke')
    await vindu(admin).getByRole('button', { name: 'Ferdig' }).click()
    return lenke.replace(nokkel, '<nøkkel>')
  })

  await qa.punkt('KA2 PC: aktivt abonnement, nye valg med samme lenke, ny lenke og avslutning', async () => {
    const forst = hashen()
    await admin.getByRole('button', { name: 'Abonner på kalender' }).click()
    await innen(10_000, 'aktivt', () => vindu(admin).getByText('Abonnementet er aktivt.').isVisible())
    krev((await lenkefelt(admin).count()) === 0, 'lenken vises igjen')
    await vindu(admin).getByRole('checkbox', { name: 'Felles aktiviteter som gjelder meg' }).uncheck()
    await vindu(admin).getByRole('button', { name: 'Lagre endringene' }).click()
    await innen(10_000, 'lagret', () => vindu(admin).getByText('Endringene er lagret. Lenken er den samme.').isVisible())
    krev(hashen() === forst, 'nøkkelen endret seg da valgene ble lagret')
    krev(lokalSql(s, `select valg->>'aktiviteter' from personal.kalenderabonnementer where fagmiljo_id = '${sandkasse}'`) === 'false', 'valget ble ikke lagret')
    await bilde(admin, 'ka2-lagret')

    await vindu(admin).getByRole('button', { name: 'Lag ny lenke' }).click()
    await bilde(admin, 'ka2-bekreft-ny')
    await vindu(admin).getByRole('group', { name: 'Lag ny lenke' }).getByRole('button', { name: 'Lag ny lenke' }).click()
    await innen(10_000, 'ny lenke', () => lenkefelt(admin).isVisible())
    const ny = nokkelI(await lenkefelt(admin).inputValue())
    krev(hashen() === (await sha256(ny)) && hashen() !== forst, 'den nye nøkkelen er ikke lagret')

    await vindu(admin).getByRole('button', { name: 'Avslutt abonnementet' }).click()
    await vindu(admin).getByRole('group', { name: 'Avslutt abonnementet' }).getByRole('button', { name: 'Avslutt abonnementet' }).click()
    await innen(10_000, 'avsluttet', () => vindu(admin).getByText(/Abonnementet er avsluttet/).isVisible())
    krev(hashen() === '', 'abonnementet står fortsatt')
    krev(await vindu(admin).getByRole('button', { name: 'Opprett abonnement' }).isVisible(), 'kan ikke lage et nytt')
    await bilde(admin, 'ka2-avsluttet')
    await vindu(admin).getByRole('button', { name: 'Avbryt' }).click()
    // «Vis som» står til KA3 (den lagres på brukeren), og ryddes til slutt.
  })

  await qa.punkt('KA3 mobil, mørkt: fra «Mine vakter», som et ark', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/personal/mine-vakter`)
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await innen(30_000, 'Mine vakter', () => mobil.getByRole('button', { name: 'Abonner på kalender' }).isVisible())
    await mobil.getByRole('button', { name: 'Abonner på kalender' }).tap()
    await innen(10_000, 'vinduet', () => vindu(mobil).getByRole('button', { name: 'Opprett abonnement' }).isVisible())
    await bilde(mobil, 'ka3-valg')
    await vindu(mobil).getByRole('button', { name: 'Opprett abonnement' }).tap()
    await innen(10_000, 'lenken', () => lenkefelt(mobil).isVisible())
    const felt = await lenkefelt(mobil).boundingBox()
    const kopier = await vindu(mobil).getByRole('button', { name: 'Kopier' }).boundingBox()
    krev(felt && kopier && felt.x >= 0 && felt.x + felt.width <= 390 && kopier.x + kopier.width <= 390, `utenfor bredden: ${JSON.stringify({ felt, kopier })}`)
    const bred = await mobil.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    krev(!bred, 'siden ruller sidelengs')
    await bilde(mobil, 'ka3-lenke')
  })
} finally {
  ryddAbonnement()
  rydd()
  await miljo.avslutt()
  rapport()
}
