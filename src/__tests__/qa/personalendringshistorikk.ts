/**
 * Nettleserkontrollen av endringshistorikken og gjenopprettingen i kalenderen
 * (#957; docs/personal.md §8.7 og docs/personal-design.md §4) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og de
 * syntetiske medarbeiderne i Sandkasse.
 *
 * - EH1 PC, uka: «Vis historikk» i statusboblen. To endringer av den samme
 *   personen rett etter hverandre er én hendelse som kan utvides; en annens
 *   endring er en egen. En tidligere status gjenopprettes etter
 *   forhåndsvisningen, som ett steg i Angre.
 * - EH2 en tom celle: historikken viser statusen som ble slettet, og den
 *   gjenopprettes.
 * - EH3 en periode som er forkortet og har fått en annen status på én dag:
 *   «bare denne dagen» eller «hele perioden», konflikten samlet med «Behold
 *   nyere registreringer» valgt, og «Erstatt».
 * - EH3b en dag som fortsatt er med i perioden, har fått en egen merknad
 *   etterpå: den vises som en nyere endring, står med «Behold» (også etter
 *   Angre) og får innholdet fra tilstanden med «Erstatt».
 * - EH4 en vakt som er gått til en kollega: gjenopprettingen krever
 *   «Bekreft overtakelse».
 * - EH5 «Endringshistorikk» under filtrene: de siste sju dagene, filteret på
 *   medarbeider, og veien til historikken for registreringen og tilbake.
 * - EH6 «Vis som» kollega: ingen historikk i boblen eller blant filtrene.
 * - EH7 mobil (berøring, mørkt tema): historikken og forhåndsvisningen som ark.
 *
 * Registreringene, seriene, kladden og historikken i Sandkasse fjernes før og
 * etter. Tiden mellom to handlinger lages ved å gjøre det som er ført, eldre
 * (`eldre`), så to-minuttersregelen prøves uten å vente.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalendringshistorikk.ts
 */
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikrePeriodeoppsett, sikreSandkasse, vent, type Side } from './personalhjelp'
import { periodehjelp } from './personalperiodehjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'
import { datospenn, kortDato } from '@delt/personal/forlop'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, boble, celle, lukkBoble, settStatus, iDb, angreNavn, angreEtter, visSomKollega, avsluttVisSom } = k
const { I_DAG, dag, NAVN, rydd, dagene, registrer, tilVisning, apneBoble, nyPeriode, periodegruppe, dialog, velg } = periodehjelp(s, sandkasse, k, adminId)
/** Datoene slik historikken skriver dem («4.–8. jan. 2027»), uansett når forløpet kjøres. */
const spenn = (fra: string, til: string) => datospenn(fra, til, I_DAG)

/** Historikken i Sandkasse: loggene står ellers for alltid, så de fjernes bak vernet (bare i den lokale databasen). */
const utenVern = (q: string) => lokalSql(s, `begin; set local session_replication_role = replica; ${q}; commit;`)
function ryddAlt() {
  rydd()
  utenVern(`delete from personal.gjenopprettinger where fagmiljo_id = '${sandkasse}'; delete from personal.endringer where fagmiljo_id = '${sandkasse}'`)
}
/** Lar tiden gå: alt som er ført i Sandkasse, blir `min` minutter eldre, så neste endring er en ny hendelse. */
const eldre = (min = 10) =>
  utenVern(
    `update personal.endringer set kl = kl - interval '${min} minutes' where fagmiljo_id = '${sandkasse}';
     update personal.statusseriehistorikk h set kl = h.kl - interval '${min} minutes' from personal.statusserier x where x.id = h.serie_id and x.fagmiljo_id = '${sandkasse}';
     update personal.gjenopprettinger set kl = kl - interval '${min} minutes', tilstand_kl = tilstand_kl - interval '${min} minutes' where fagmiljo_id = '${sandkasse}'`,
  )
const gjenopprettinger = () => Number(lokalSql(s, `select count(*) from personal.gjenopprettinger where fagmiljo_id = '${sandkasse}'`))
const merknadI = (navn: string, dato: string) => lokalSql(s, `select coalesce((select merknad from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${dato}'), '')`)

ryddAlt()
// Vaktene i EH4 er publisert, så de er operative og overtakelsen gjelder dem.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag(90)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
logg(`Sandkasse ${sandkasse}, uka fra ${dag(0)}`)

const qa = qapunkter()
// Norsk nettleserspråk, så datofeltene i oversikten viser datoene som brukerne ser dem.
const miljo = await apneTestmiljo({ sprak: 'nb' })

const historikkknapp = (side: Side) => boble(side).getByRole('button', { name: 'Vis historikk' })
const vindu = (side: Side) => side.getByRole('dialog', { name: 'Historikk', exact: true })
const forhandsvisning = (side: Side) => side.getByRole('dialog', { name: /^Gjenopprett/ })
const oversikt = (side: Side) => side.getByRole('dialog', { name: 'Endringshistorikk', exact: true })
const rader = (side: Side) => vindu(side).locator('.kalenderhistorikk__liste > .kalenderhistorikk__rad')
const tekstI = async (l: Side) => (await l.innerText()).replace(/\s+/g, ' ')

/** Åpner historikken for cellen fra statusboblen, og venter til radene står der. */
async function apneHistorikk(side: Side, navn: string, dato: string, trykk: 'click' | 'tap' = 'click') {
  await celle(side, navn, dato).first()[trykk]()
  await innen(5_000, 'statusboblen', () => boble(side).isVisible())
  await k.svarHva(side, false)
  await historikkknapp(side)[trykk]()
  await innen(10_000, 'historikken', async () => (await rader(side).count()) > 0)
}
/** «Gjenopprett» på raden med teksten (den nyeste slike, eller den eldste), og forhåndsvisningen åpen. */
async function velgVersjon(side: Side, tekst: RegExp, trykk: 'click' | 'tap' = 'click', hvilken: 'first' | 'last' = 'first') {
  await rader(side).filter({ hasText: tekst })[hvilken]().getByRole('button', { name: /^Gjenopprett/ })[trykk]()
  await innen(5_000, 'forhåndsvisningen', () => forhandsvisning(side).isVisible())
  // Planen regnes når kalenderen for datoene er hentet: først da står konsekvensene der.
  await innen(10_000, 'forhåndsvisningen regnet', () => forhandsvisning(side).locator('[data-gjenopprett]').isEnabled())
}
/** Bekrefter forhåndsvisningen, og venter til vinduene er lukket. */
async function bekreft(side: Side, trykk: 'click' | 'tap' = 'click') {
  await forhandsvisning(side).getByRole('button', { name: 'Gjenopprett', exact: true })[trykk]()
}
const lukket = (side: Side) => innen(10_000, 'vinduene lukket', async () => (await side.locator('dialog[open]').count()) === 0)

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('response', async (r: Side) => {
    if (/\/rest\/v1\//.test(r.url()) && r.status() >= 400) logg(`  ${r.status()} ${r.url().split('/').pop()}: ${await r.text().catch(() => '')}`)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await qa.punkt('EH1 PC: historikken i statusboblen, sammenslåtte endringer, og en tidligere status gjenopprettet og angret', async () => {
    // Ida legger inn Hjemmekontor selv; den lokale administratoren endrer til Avspasering og skriver en merknad rett etter.
    await tilVisning(admin, 'u', dag(1))
    await visSomKollega(admin, NAVN.ida)
    await tilVisning(admin, 'u', dag(1))
    await settStatus(admin, NAVN.ida, dag(1), 'Hjemmekontor')
    await iDb(NAVN.ida, dag(1), 'hjemmekontor', admin)
    await lukkBoble(admin)
    await avsluttVisSom(admin)
    await tilVisning(admin, 'u', dag(1))
    await settStatus(admin, NAVN.ida, dag(1), 'Avspasering')
    await iDb(NAVN.ida, dag(1), 'avspasering', admin)
    await boble(admin).getByRole('button', { name: 'Merknad', exact: true }).click()
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).fill('Fra kl. 12')
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).press('Enter')
    await innen(10_000, 'merknaden lagret', async () => merknadI(NAVN.ida, dag(1)) === 'Fra kl. 12')
    await lukkBoble(admin)

    await celle(admin, NAVN.ida, dag(1)).first().click()
    await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
    // Knappen står øverst til høyre i hodet, ved infoknappen.
    const hode = await boble(admin).locator('.statusboble__hode').boundingBox()
    const h = await historikkknapp(admin).boundingBox()
    const i = await boble(admin).getByRole('button', { name: 'Hvem la inn statusen?' }).boundingBox()
    krev(hode && h && i && h.y < hode.y + 30 && h.x < i.x && i.x - (h.x + h.width) < 24, `knappen står ikke ved infoknappen (${JSON.stringify({ hode, h, i })})`)
    await bilde(admin, 'eh1-boble')
    await historikkknapp(admin).click()
    await innen(10_000, 'historikken', async () => (await rader(admin).count()) === 3)
    const t = await tekstI(vindu(admin))
    krev(/Ida Strand/.test(t), `navnet mangler: ${t}`)
    // Nyest først: slik det står nå, det Ida la inn, og ingen registrering.
    const [naa, foer, tom] = await Promise.all([0, 1, 2].map((n) => tekstI(rader(admin).nth(n))))
    krev(/^Avspasering .*Slik det står nå.*Merknad: Fra kl\. 12.*Endret av QA Testadministrator \(lokal administrator\) \d{1,2}\. \S+ \d{4}, \d{2}:\d{2}/.test(naa!), `raden for nå: ${naa}`)
    krev(/Vis de 2 endringene/.test(naa!), `de to endringene er ikke slått sammen: ${naa}`)
    krev(/^Hjemmekontor .*Lagt inn av Ida Strand selv/.test(foer!) && /Gjenopprett/.test(foer!), `raden for Hjemmekontor: ${foer}`)
    krev(/^Ingen registrering .*Før den første endringen/.test(tom!) && /Gjenopprett/.test(tom!), `den eldste raden: ${tom}`)
    krev((await rader(admin).nth(0).getByRole('button', { name: /^Gjenopprett/ }).count()) === 0, 'tilstanden som står nå, kan gjenopprettes')
    // Mellomtilstanden (uten merknaden) vises når hendelsen utvides.
    await rader(admin).nth(0).locator('summary').click()
    krev(/Avspasering/.test(await tekstI(rader(admin).nth(0).locator('.kalenderhistorikk__ledd ol'))), 'mellomtilstanden vises ikke')
    await bilde(admin, 'eh1-historikk')

    await velgVersjon(admin, /^Hjemmekontor/)
    const f = await tekstI(forhandsvisning(admin))
    krev(/Gjenopprett tidligere status\?/.test(f) && /Ida Strand/.test(f) && /Avspasering → (blir )?Hjemmekontor/.test(f) && /Endringen gjelder bare denne dagen\./.test(f), `forhåndsvisningen: ${f}`)
    await bilde(admin, 'eh1-forhandsvisning')
    // Avbryt endrer ingenting.
    await forhandsvisning(admin).getByRole('button', { name: 'Avbryt' }).click()
    await innen(5_000, 'forhåndsvisningen lukket', async () => (await forhandsvisning(admin).count()) === 0)
    krev(k.statusI(NAVN.ida, dag(1)) === 'avspasering' && gjenopprettinger() === 0, 'Avbryt endret kalenderen')

    const forrige = await angreNavn(admin)
    await velgVersjon(admin, /^Hjemmekontor/)
    await bekreft(admin)
    await iDb(NAVN.ida, dag(1), 'hjemmekontor', admin)
    await lukket(admin)
    krev(merknadI(NAVN.ida, dag(1)) === '' && gjenopprettinger() === 1, `merknaden «${merknadI(NAVN.ida, dag(1))}», ${gjenopprettinger()} gjenopprettinger`)
    await innen(5_000, 'meldingen', async () => /Gjenopprettet: Hjemmekontor/.test((await admin.locator('.kmelding').allInnerTexts()).join(' ')))
    await bilde(admin, 'eh1-gjenopprettet')
    // Ett steg i Angre: statusen og merknaden kommer tilbake.
    await angreEtter(admin, forrige)
    await iDb(NAVN.ida, dag(1), 'avspasering', admin)
    await innen(10_000, 'merknaden tilbake', async () => merknadI(NAVN.ida, dag(1)) === 'Fra kl. 12')
    return f
  })

  await qa.punkt('EH2 en tom celle: historikken viser statusen som ble slettet, og den gjenopprettes', async () => {
    eldre()
    await tilVisning(admin, 'u', dag(1))
    await apneBoble(admin, NAVN.ida, dag(1))
    await boble(admin).getByRole('button', { name: 'Slett', exact: true }).click()
    await iDb(NAVN.ida, dag(1), '', admin)
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    await apneHistorikk(admin, NAVN.ida, dag(1))
    const naa = await tekstI(rader(admin).nth(0))
    krev(/^Ingen registrering .*Slik det står nå.*Fjernet av QA Testadministrator/.test(naa), `raden for nå: ${naa}`)
    // Gjenopprettingen i EH1 og angringen av den står som egne hendelser.
    const alle = await tekstI(vindu(admin))
    krev(/Gjenopprettet av QA Testadministrator \(lokal administrator\) til slik det sto/.test(alle) && /Gjenoppretting/.test(alle), `gjenopprettingen står ikke i historikken: ${alle}`)
    await bilde(admin, 'eh2-tom-celle')
    await velgVersjon(admin, /^Avspasering .*Merknad: Fra kl\. 12/)
    const f = await tekstI(forhandsvisning(admin))
    krev(/Ingen registrering → (blir )?Avspasering/.test(f) && /Merknad: Fra kl\. 12/.test(f), `forhåndsvisningen: ${f}`)
    await bekreft(admin)
    await iDb(NAVN.ida, dag(1), 'avspasering', admin)
    await lukket(admin)
    krev(merknadI(NAVN.ida, dag(1)) === 'Fra kl. 12', 'merknaden kom ikke tilbake')
  })

  await qa.punkt('EH3 en forkortet periode med en nyere status på én dag: omfanget, konflikten samlet, «Behold» og «Erstatt»', async () => {
    const man = dag(7)
    const fre = dag(11)
    await tilVisning(admin, 'u', man)
    await nyPeriode(admin, NAVN.alma, man, fre, 'Ferie')
    await innen(10_000, 'perioden', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,ferie,ferie')
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    // Perioden forkortes til onsdag, og torsdagen får Hjemmekontor.
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.alma, dag(8), 'Hele perioden')
    await periodegruppe(admin).getByLabel('Til og med').fill(dag(9))
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'forkortet', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,,')
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    await tilVisning(admin, 'u', man)
    await settStatus(admin, NAVN.alma, dag(10), 'Hjemmekontor')
    await iDb(NAVN.alma, dag(10), 'hjemmekontor', admin)
    await lukkBoble(admin)
    eldre()

    // Mandagen står som den gjorde; det er perioden rundt som er endret. Bare «hele perioden» gir mening, så det spørres ikke.
    await apneHistorikk(admin, NAVN.alma, man)
    const t = await tekstI(vindu(admin))
    krev(/Ferie .*Slik det står nå/.test(t) && (await rader(admin).count()) === 3, `historikken for perioden: ${t}`)
    await bilde(admin, 'eh3-historikk')
    await velgVersjon(admin, /^Ferie (?!.*Slik det står nå)/)
    // Konflikten: torsdagen har fått en annen status. «Behold» er valgt.
    await innen(5_000, 'konflikten', async () => /1 dag har nyere registreringer/.test(await tekstI(forhandsvisning(admin))))
    const f = await tekstI(forhandsvisning(admin))
    krev(f.startsWith(`Gjenopprett ferie ${spenn(man, fre)}?`), `tittelen sier ikke hvilken periode: ${f}`)
    krev((await forhandsvisning(admin).getByRole('radio', { name: /^Gjenopprett / }).count()) === 0, `omfanget spørres det om når bare ett gir mening: ${f}`)
    krev(/Hjemmekontor/.test(f) && f.includes(kortDato(dag(10), I_DAG)), `konflikten sier ikke hva som står hvor: ${f}`)
    krev(await forhandsvisning(admin).getByRole('radio', { name: /^Behold nyere registreringer som unntak i perioden/ }).isChecked(), '«Behold» er ikke forhåndsvalgt')
    await bilde(admin, 'eh3-konflikt')
    const forrige = await angreNavn(admin)
    await bekreft(admin)
    await innen(10_000, 'perioden med torsdagen som unntak', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,hjemmekontor,ferie')
    await lukket(admin)
    await bilde(admin, 'eh3-beholdt')
    // Hele gjenopprettingen er ett steg i Angre.
    await angreEtter(admin, forrige)
    await innen(10_000, 'angret', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,hjemmekontor,')
    eldre()

    // Fra torsdagen, som har fått en annen status: bare dagen, eller hele perioden med datoene. «Erstatt» gir Ferie hele uka.
    await tilVisning(admin, 'u', man)
    await apneHistorikk(admin, NAVN.alma, dag(10))
    await velgVersjon(admin, /^Ferie /)
    const omfang = await tekstI(forhandsvisning(admin).locator('fieldset').first())
    krev(/Gjenopprett bare denne dagen/.test(omfang) && omfang.includes(`Gjenopprett hele perioden (${spenn(man, fre)})`), `omfangene: ${omfang}`)
    krev(await forhandsvisning(admin).getByRole('radio', { name: 'Gjenopprett bare denne dagen' }).isChecked(), '«bare denne dagen» er ikke forhåndsvalgt')
    await bilde(admin, 'eh3-omfang')
    await forhandsvisning(admin).getByRole('radio', { name: /hele perioden/ }).check()
    await forhandsvisning(admin).getByRole('radio', { name: 'Erstatt nyere registreringer' }).check()
    await bekreft(admin)
    await innen(10_000, 'hele perioden', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,ferie,ferie')
    await lukket(admin)
    return f
  })

  await qa.punkt('EH3b en egen merknad på en dag som fortsatt er med i perioden: nyere endring, «Behold», Angre og «Erstatt»', async () => {
    const man = dag(28)
    const tir = dag(29)
    const fre = dag(32)
    const MERKNAD = 'Kan nås på telefon'
    const hele = 'ferie,ferie,ferie,ferie,ferie'
    await tilVisning(admin, 'u', man)
    await nyPeriode(admin, NAVN.alma, man, fre, 'Ferie')
    await innen(10_000, 'perioden', async () => dagene(NAVN.alma, man, fre) === hele)
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    // Perioden forkortes til onsdag. Etterpå får tirsdagen, som fortsatt er med, en merknad for seg.
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.alma, tir, 'Hele perioden')
    await periodegruppe(admin).getByLabel('Til og med').fill(dag(30))
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'forkortet', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,,')
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    await tilVisning(admin, 'u', man)
    await apneBoble(admin, NAVN.alma, tir, 'Bare denne dagen')
    await boble(admin).getByRole('button', { name: 'Merknad', exact: true }).click()
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).fill(MERKNAD)
    await boble(admin).getByRole('textbox', { name: 'Merknad' }).press('Enter')
    // Dagen hører til en periode, så kalenderen spør hva som skal endres: bare denne dagen.
    await velg(admin, 'Endre gjentakende oppføring', 'Lagre')
    await innen(10_000, 'merknaden lagret', async () => merknadI(NAVN.alma, tir) === MERKNAD)
    await lukkBoble(admin).catch(() => undefined)
    eldre()

    // Den første tilstanden: ferie hele uka, uten merknader. Den eldste slike raden; gjenopprettingen med «Erstatt» gir en til.
    const forst = new RegExp(`^Ferie ${spenn(man, fre).replace(/\./g, '\\.')}(?!.*Merknad)`)
    const konflikt = async () => {
      await tilVisning(admin, 'u', man)
      await apneHistorikk(admin, NAVN.alma, man)
      await velgVersjon(admin, forst, 'click', 'last')
      await innen(5_000, 'konflikten', async () => /1 dag har nyere registreringer/.test(await tekstI(forhandsvisning(admin))))
      const f = await tekstI(forhandsvisning(admin))
      krev(/Klokkeslett eller merknad endret senere/.test(f) && f.includes(kortDato(tir, I_DAG)), `merknaden på tirsdagen er ikke en nyere endring: ${f}`)
      krev(await forhandsvisning(admin).getByRole('radio', { name: /^Behold nyere registreringer som unntak i perioden/ }).isChecked(), '«Behold» er ikke forhåndsvalgt')
      return f
    }
    const f = await konflikt()
    await bilde(admin, 'eh3b-konflikt')
    const forrige = await angreNavn(admin)
    await bekreft(admin)
    await innen(10_000, 'hele perioden med merknaden på tirsdagen', async () => dagene(NAVN.alma, man, fre) === hele)
    await lukket(admin)
    krev(merknadI(NAVN.alma, tir) === MERKNAD, `«Behold» tok merknaden: «${merknadI(NAVN.alma, tir)}»`)
    await bilde(admin, 'eh3b-beholdt')
    await angreEtter(admin, forrige)
    await innen(10_000, 'angret', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,,' && merknadI(NAVN.alma, tir) === MERKNAD)
    eldre()

    // Etter Angre er merknaden fortsatt en nyere endring. «Erstatt» gir tirsdagen innholdet fra tilstanden.
    await konflikt()
    await forhandsvisning(admin).getByRole('radio', { name: 'Erstatt nyere registreringer' }).check()
    const forrige2 = await angreNavn(admin)
    await bekreft(admin)
    await innen(10_000, 'hele perioden uten merknaden', async () => dagene(NAVN.alma, man, fre) === hele && merknadI(NAVN.alma, tir) === '')
    await lukket(admin)
    // Også etter at «Erstatt» er angret, står merknaden som en nyere endring.
    await angreEtter(admin, forrige2)
    await innen(10_000, 'angret igjen', async () => dagene(NAVN.alma, man, fre) === 'ferie,ferie,ferie,,' && merknadI(NAVN.alma, tir) === MERKNAD)
    eldre()
    await konflikt()
    await forhandsvisning(admin).getByRole('button', { name: 'Avbryt' }).click()
    await admin.keyboard.press('Escape')
    await lukket(admin)
    return f
  })

  await qa.punkt('EH4 en vakt som er gått til en kollega: gjenopprettingen krever «Bekreft overtakelse»', async () => {
    const d = dag(15)
    registrer(NAVN.jonas, d, 'vakt1')
    eldre()
    await tilVisning(admin, 'u', d)
    // Emil får vakten: en overtakelse fra Jonas.
    await settStatus(admin, NAVN.emil, d, 'Vakt 1')
    await innen(10_000, 'overtakelsen i boblen eller dialogen', async () => (await admin.getByRole('button', { name: /overta|Bekreft/i }).count()) > 0)
    await admin.getByRole('button', { name: /^(Bekreft|Overta)/ }).first().click()
    await iDb(NAVN.emil, d, 'vakt1', admin)
    await iDb(NAVN.jonas, d, '', admin)
    await lukkBoble(admin).catch(() => undefined)
    eldre()
    await tilVisning(admin, 'u', d)
    await apneHistorikk(admin, NAVN.jonas, d)
    const t = await tekstI(vindu(admin))
    krev(/Vakten gikk til Emil Østby/.test(t) && /Vaktovertakelse/.test(t), `overtakelsen står ikke som en egen hendelse: ${t}`)
    await bilde(admin, 'eh4-historikk')
    await velgVersjon(admin, /^Vakt 1/)
    await bekreft(admin)
    await innen(10_000, 'overtakelsestrinnet', () => dialog(admin, 'Bekreft overtakelse').isVisible())
    krev(k.statusI(NAVN.jonas, d) === '' && k.statusI(NAVN.emil, d) === 'vakt1', 'vakten ble flyttet uten bekreftelse')
    await bilde(admin, 'eh4-overtakelse')
    await dialog(admin, 'Bekreft overtakelse').getByRole('button', { name: /^Bekreft overtakelse/ }).click()
    await iDb(NAVN.jonas, d, 'vakt1', admin)
    await iDb(NAVN.emil, d, '', admin)
    await lukket(admin)
  })

  await qa.punkt('EH5 «Endringshistorikk» blant filtrene: de siste sju dagene, filteret på medarbeider, og veien til registreringen', async () => {
    await tilVisning(admin, 'u', dag(7))
    await admin.getByRole('button', { name: 'Endringshistorikk', exact: true }).click()
    await innen(10_000, 'oversikten', async () => (await oversikt(admin).locator('.kalenderhistorikk__liste > .kalenderhistorikk__rad').count()) > 0)
    const t = await tekstI(oversikt(admin))
    krev(/Utført \(når endringen ble gjort\)/.test(t) && /Gjelder datoene \(i kalenderen\)/.test(t), `de to tidsangivelsene står ikke hver for seg: ${t.slice(0, 300)}`)
    krev(/Alma Berg/.test(t) && /Ida Strand/.test(t) && /Jonas Vik/.test(t), 'endringene for alle tre står ikke der')
    krev(/Gjenopprettet/.test(t), 'gjenopprettingene står ikke der')
    await bilde(admin, 'eh5-oversikt')
    // Filteret på medarbeider er søket databasen gjør.
    await oversikt(admin).getByRole('combobox', { name: 'Medarbeider' }).selectOption({ label: NAVN.alma })
    await innen(10_000, 'bare Alma', async () => {
      const navn = await oversikt(admin).locator('.kalenderhistorikk__liste > .kalenderhistorikk__rad .kalenderhistorikk__tittel strong').allInnerTexts()
      return navn.length > 0 && navn.every((n: string) => n === NAVN.alma)
    })
    await oversikt(admin).getByRole('combobox', { name: 'Endring' }).selectOption({ label: 'Gjenopprettet' })
    await innen(5_000, 'bare gjenopprettingene', async () => {
      const merker = await oversikt(admin).locator('.kalenderhistorikk__liste > .kalenderhistorikk__rad .kalenderhistorikk__tittel .merke').allInnerTexts()
      return merker.length > 0 && merker.every((m: string) => m === 'Gjenopprettet')
    })
    await bilde(admin, 'eh5-filtrert')
    // Fra en rad til historikken for registreringen, og tilbake med filtrene i behold.
    await oversikt(admin).getByRole('button', { name: /^Vis historikk/ }).first().click()
    await innen(10_000, 'historikken for registreringen', async () => (await rader(admin).count()) > 0)
    krev(/Alma Berg/.test(await tekstI(vindu(admin))), 'historikken er ikke Almas')
    await vindu(admin).getByRole('button', { name: 'Tilbake til endringshistorikken' }).click()
    await innen(5_000, 'tilbake i oversikten', async () => (await vindu(admin).count()) === 0 && (await oversikt(admin).isVisible()))
    krev((await oversikt(admin).getByRole('combobox', { name: 'Endring' }).inputValue()) === 'gjenopprettet', 'filteret ble ikke stående')
    await oversikt(admin).getByRole('button', { name: 'Nullstill filtrene' }).click()
    await admin.keyboard.press('Escape')
    await lukket(admin)
  })

  await qa.punkt('EH6 «Vis som» kollega: ingen historikk i boblen eller blant filtrene', async () => {
    await visSomKollega(admin, NAVN.alma)
    await tilVisning(admin, 'u', dag(7))
    krev((await admin.getByRole('button', { name: 'Endringshistorikk', exact: true }).count()) === 0, '«Endringshistorikk» står for en kollega')
    await apneBoble(admin, NAVN.alma, dag(7), false)
    krev((await historikkknapp(admin).count()) === 0, '«Vis historikk» står for en kollega')
    krev((await boble(admin).getByRole('button', { name: 'Hvem la inn statusen?' }).count()) === 1, 'infoknappen (#955) mangler på egen status')
    await lukkBoble(admin)
    await avsluttVisSom(admin)
  })

  await qa.punkt('EH7 mobil, mørkt: historikken og forhåndsvisningen som ark', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, colorScheme: 'dark' })
    qa.side = mobil
    await mobil.goto(`${miljo.url}/#/`)
    await mobil.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await mobil.evaluate(() => document.documentElement.setAttribute('data-tema', 'moerkt'))
    await tilVisning(mobil, 'd', dag(7))
    await apneHistorikk(mobil, NAVN.alma, dag(7), 'tap')
    await vent(300)
    await bilde(mobil, 'eh7-mobil-historikk')
    await velgVersjon(mobil, /^Ferie (?!.*Slik det står nå)/, 'tap')
    await vent(300)
    await bilde(mobil, 'eh7-mobil-forhandsvisning')
    // Vinduene holder seg innenfor skjermen.
    const b = await forhandsvisning(mobil).locator('.modallag__panel').boundingBox()
    krev(b && b.x >= 0 && b.x + b.width <= 390.5, `forhåndsvisningen går utenfor skjermen (${JSON.stringify(b)})`)
    await forhandsvisning(mobil).getByRole('button', { name: 'Avbryt' }).tap()
  })

  krev(!konsoll.length, `feil i konsollen: ${konsoll.join(' | ')}`)
} finally {
  ryddAlt()
  await miljo.avslutt()
  rapport()
}
