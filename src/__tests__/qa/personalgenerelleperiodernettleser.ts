/**
 * Nettleserkontrollen av de generelle periodene (#860, docs/personal-aktiviteter.md
 * §14; A-GPER-01–04 og 06) i det lokale testmiljøet (docs/qa-testmiljo.md), med
 * bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse
 * (systemarkitekten `qa-admin`, lokal administrator og vaktplanansvarlig der).
 * Årsgestene med musen har sitt eget forløp (`personalgenerelleperiodergester.ts`).
 *
 * - GP1 sammenslåingen: Ferie man.–fre. og så samme status neste mandag blir
 *   ikke slått sammen over helgen, men med tirsdagen (to arbeidsdager på hver
 *   side, #951) blir det én periode og én pille; over årsskiftet; Vakt 1 som periode
 *   blir ett forløp uten serie; en arbeidsdag uten status bryter.
 * - GP2 opplysningene: ulike merknader i perioden står daterte og gruppert i
 *   sammendraget, dagen viser bare sin egen; en ny merknad over en dag med en
 *   annen merknad slås aldri sammen, men gir et uttrykkelig valg (tillegg 2 i
 *   kontrakten for #860), som ulike klokkeslett.
 * - GP3 konfliktvalgene: «Erstatt eksisterende statuser», «Behold eksisterende
 *   statuser som unntak» og «Avbryt», delvis overlapp med en annen periode,
 *   «Fjern unntak», og angre/gjør om av hele operasjonen i ett steg; en
 *   periode med ulik merknad per dag får nye kanter med Fra/Til over sin gamle
 *   plass, og dagene beholder sitt (#884); en plan som blir foreldet mens
 *   dialogen står (en annen endrer), vises på nytt og lagres én gang.
 * - GP4 vaktovertakelsen (eksempelet A/B/C i #860): «Bekreft overtakelse av 3
 *   Vakt 1» med nettoendringene, «Behold andres vakter som unntak», Avbryt, og
 *   en udekket plass som fylles uten dialog.
 * - GP6 smal skjerm med berøring (ingen gester, perioden i boblen), mørk
 *   modus, og dag/uke/måned/forside med varighet og dagens opplysninger.
 * - GP7 en kollega legger en periode over en egen publisert vakt (#1159):
 *   dialogen navngir dagen med vakten, «Lagre uten denne dagen» lagrer resten,
 *   og vakten står.
 *
 * Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag
 * fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalgenerelleperiodernettleser.ts
 */
import { addDays } from '@delt/personal/dates'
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
// Sandkasse fantes ikke da migrasjonene ble kjørt: periodeoppsettet nå.
sikrePeriodeoppsett(s, sandkasse)

const k = kalenderhjelp(s, sandkasse, () => miljo.url)
const { sql, id, statusI, celle, boble, tilKalenderen, angreNavn, angreEtter, gjorOm, lukkBoble, visSomKollega, avsluttVisSom } = k
const { I_DAG, MAN, dag, NAVN, rydd, perioder, antallSerier, dagene, registrer, egenOpplysning, tilVisning, apneBoble, tilPeriode, periodegruppe, nyPeriode, dialog, velg, pillene } = periodehjelp(s, sandkasse, k, adminId)

rydd()
// Vaktene i forløpet er publisert, så de er operative og overtakelsen gjelder dem.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag(90)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, forløpet fra ${MAN}`)
krev(lokalSql(s, `select (personal.gjeldende_oppsett('${sandkasse}')).regler ->> 'periodsBridgeDaysOff'`) === 'true', 'Sandkasse har ikke fridagsregelen')

const qa = qapunkter()
const gpunkt = qa.punkt

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 1400 } })
  qa.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  admin.on('response', async (r: Side) => {
    if (/\/rest\/v1\//.test(r.url()) && r.status() >= 400) logg(`  ${r.status()} ${r.url().split('/').pop()}: ${await r.text().catch(() => '')}`)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await gpunkt('GP1a Ferie man.–fre., neste mandag for seg, og med tirsdagen én periode over helgen (#951)', async () => {
    await tilVisning(admin, 'u', MAN)
    await nyPeriode(admin, NAVN.jonas, dag(0), dag(4), 'Ferie')
    await innen(10_000, 'perioden', async () => perioder(NAVN.jonas) === `${dag(0)}..${dag(4)}|ferie`)
    await lukkBoble(admin)
    await tilVisning(admin, 'u', dag(7))
    for (const [d, ferdig] of [
      [dag(7), async () => statusI(NAVN.jonas, dag(7)) === 'ferie' && perioder(NAVN.jonas).startsWith(`${dag(0)}..${dag(4)}|ferie`)],
      [dag(8), async () => perioder(NAVN.jonas) === `${dag(0)}..${dag(8)}|ferie` && antallSerier(NAVN.jonas) === 1],
    ] as const) {
      await apneBoble(admin, NAVN.jonas, d)
      await boble(admin).getByRole('button', { name: 'Ferie', exact: true }).click()
      await innen(10_000, d === dag(7) ? 'mandagen for seg' : 'én periode over helgen', ferdig)
      await lukkBoble(admin)
    }
    await tilVisning(admin, 'l', dag(0))
    await innen(10_000, 'én pille', async () => (await pillene(admin, NAVN.jonas).count()) === 1)
    await bilde(admin, 'gp1a-en-pille-over-helgen')
    return perioder(NAVN.jonas)
  })

  await gpunkt('GP1b over årsskiftet: 30.12.–2.1. lagret i to omganger blir én periode', async () => {
    const aar = Number(I_DAG.slice(0, 4))
    const fra = `${aar}-12-30`
    const nyttAar = `${aar + 1}-01-02`
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.noor, fra, `${aar}-12-31`, 'Forskning')
    await innen(10_000, 'første del', async () => perioder(NAVN.noor) !== '')
    await lukkBoble(admin)
    await tilVisning(admin, 'u', nyttAar)
    await nyPeriode(admin, NAVN.noor, `${aar + 1}-01-01`, nyttAar, 'Forskning')
    await innen(10_000, 'én periode over årsskiftet', async () => perioder(NAVN.noor) === `${fra}..${nyttAar}|forskning`)
    await lukkBoble(admin)
    return perioder(NAVN.noor)
  })

  await gpunkt('GP1c Vakt 1 som periode man.–ons. er ett forløp uten serie', async () => {
    const fra = dag(21)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.emil, fra, addDays(fra, 2), 'Vakt 1')
    await innen(10_000, 'vaktene', async () => dagene(NAVN.emil, fra, addDays(fra, 2)) === 'vakt1,vakt1,vakt1')
    krev(antallSerier(NAVN.emil) === 0, 'Vakt 1 ble en serie')
    await lukkBoble(admin)
    await innen(10_000, 'én pille', async () => (await pillene(admin, NAVN.emil).count()) === 1)
    await bilde(admin, 'gp1c-vakt-som-periode')
  })

  await gpunkt('GP1d en arbeidsdag uten status bryter', async () => {
    const fra = dag(28)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.henrik, fra, addDays(fra, 1), 'Hjemmekontor')
    await innen(10_000, 'første', async () => perioder(NAVN.henrik) !== '')
    await lukkBoble(admin)
    await nyPeriode(admin, NAVN.henrik, addDays(fra, 3), addDays(fra, 4), 'Hjemmekontor')
    await innen(10_000, 'to perioder', async () => antallSerier(NAVN.henrik) === 2)
    await lukkBoble(admin)
  })

  await gpunkt('GP2a ulike merknader står daterte i sammendraget, dagen viser sin egen', async () => {
    const fra = dag(35)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.sanna, fra, addDays(fra, 2), 'Forskning', 'Prosjektarbeid')
    await innen(10_000, 'perioden', async () => perioder(NAVN.sanna) !== '')
    await lukkBoble(admin)
    await nyPeriode(admin, NAVN.sanna, addDays(fra, 3), addDays(fra, 3), 'Forskning', 'Undervisning')
    // Én serie med en del per merknad (#860 A).
    await innen(10_000, 'én periode', async () => antallSerier(NAVN.sanna) === 1 && dagene(NAVN.sanna, fra, addDays(fra, 3)) === 'forskning,forskning,forskning,forskning')
    await lukkBoble(admin)
    await apneBoble(admin, NAVN.sanna, fra)
    const sammendrag = await boble(admin).locator('[data-periodesammendrag]').innerText()
    krev(/Prosjektarbeid · .*Undervisning/.test(sammendrag) && !/Prosjektarbeid.*Prosjektarbeid/.test(sammendrag), `sammendraget: ${sammendrag}`)
    await bilde(admin, 'gp2a-sammendrag')
    await lukkBoble(admin)
    await tilVisning(admin, 'd', addDays(fra, 3))
    const dagtekst = await admin.locator('.kalender').innerText()
    krev(/Undervisning/.test(dagtekst) && !/Prosjektarbeid/.test(dagtekst), 'dagsvisningen viser periodens andre merknad')
    return sammendrag
  })

  await gpunkt('GP2b en ny merknad over en dag med en annen merknad gir et valg, aldri «A · B»', async () => {
    const fra = dag(84)
    // Torsdagen har Forskning med «Undervisning»; den nye perioden får «Prosjektarbeid».
    registrer(NAVN.sanna, addDays(fra, 3), 'forskning', 'Undervisning')
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.sanna, fra, addDays(fra, 3), 'Forskning', 'Prosjektarbeid')
    await innen(10_000, 'merknadsvalget', () => admin.getByRole('dialog', { name: /merknad/i }).isVisible())
    await bilde(admin, 'gp2b-merknadsvalg')
    await admin.getByRole('dialog', { name: /merknad/i }).getByRole('button', { name: /eksisterende/i }).click()
    const merknad = (d: string) => lokalSql(s, `select coalesce(merknad, '') from personal.oppforinger where medarbeider_id = '${id(NAVN.sanna)}' and dato = '${d}'`)
    await innen(10_000, 'lagret', async () => merknad(fra) === 'Prosjektarbeid' && merknad(addDays(fra, 3)) === 'Undervisning')
    krev(dagene(NAVN.sanna, fra, addDays(fra, 3)) === 'forskning,forskning,forskning,forskning', 'perioden')
    await lukkBoble(admin)
  })

  await gpunkt('GP3a ny periode over en annen egen status: de tre valgene', async () => {
    const fra = dag(42)
    registrer(NAVN.maja, addDays(fra, 2), 'hjemmekontor')
    await tilVisning(admin, 'u', fra)
    // Avbryt endrer ingenting.
    await nyPeriode(admin, NAVN.maja, fra, addDays(fra, 4), 'Ferie')
    await velg(admin, 'Noen datoer har andre statuser', 'Avbryt')
    await vent(500)
    krev(dagene(NAVN.maja, fra, addDays(fra, 4)) === ',,hjemmekontor,,', `etter Avbryt: ${dagene(NAVN.maja, fra, addDays(fra, 4))}`)
    await lukkBoble(admin)
    // Behold som unntak.
    await nyPeriode(admin, NAVN.maja, fra, addDays(fra, 4), 'Ferie')
    await bilde(admin, 'gp3a-andre-statuser')
    await velg(admin, 'Noen datoer har andre statuser', 'Behold eksisterende statuser som unntak')
    await innen(10_000, 'unntaket', async () => dagene(NAVN.maja, fra, addDays(fra, 4)) === 'ferie,ferie,hjemmekontor,ferie,ferie')
    krev(antallSerier(NAVN.maja) === 1, 'unntaket brøt perioden i to')
    await lukkBoble(admin)
    // Fjern unntak.
    await apneBoble(admin, NAVN.maja, addDays(fra, 2))
    await boble(admin).getByRole('button', { name: 'Fjern unntak' }).click()
    await innen(10_000, 'unntaket fjernet', async () => statusI(NAVN.maja, addDays(fra, 2)) === 'ferie')
    await lukkBoble(admin)
    // Erstatt, og angre/gjør om i ett steg.
    const neste = addDays(fra, 7)
    registrer(NAVN.maja, addDays(neste, 1), 'opplaering')
    registrer(NAVN.maja, addDays(neste, 3), 'hjemmekontor')
    await tilVisning(admin, 'u', neste)
    const for_ = await angreNavn(admin)
    await nyPeriode(admin, NAVN.maja, neste, addDays(neste, 4), 'Forskning')
    await velg(admin, 'Noen datoer har andre statuser', 'Erstatt eksisterende statuser')
    await innen(10_000, 'erstattet', async () => dagene(NAVN.maja, neste, addDays(neste, 4)) === 'forskning,forskning,forskning,forskning,forskning')
    await lukkBoble(admin)
    await angreEtter(admin, for_)
    await innen(10_000, 'hele operasjonen angret', async () => dagene(NAVN.maja, neste, addDays(neste, 4)) === ',opplaering,,hjemmekontor,')
    await gjorOm(admin)
    await innen(10_000, 'gjort om', async () => dagene(NAVN.maja, neste, addDays(neste, 4)) === 'forskning,forskning,forskning,forskning,forskning')
  })

  await gpunkt('GP3d en periode med ulik merknad per dag endres med Fra/Til i boblen over sin gamle plass, dagene beholder sitt (#884)', async () => {
    const fra = dag(77)
    await tilVisning(admin, 'u', fra)
    const forPerioden = await angreNavn(admin)
    await nyPeriode(admin, NAVN.henrik, fra, addDays(fra, 3), 'Forskning', 'Prosjektarbeid')
    await innen(10_000, 'perioden', async () => perioder(NAVN.henrik) !== '')
    // Onsdagen endres bak appen først når kalenderen har fått svaret på lagringen (Angre for den),
    // så ingen skriving fra lagringen kommer etter.
    await innen(10_000, 'svaret på lagringen', async () => (await angreNavn(admin)) !== forPerioden)
    await lukkBoble(admin)
    egenOpplysning(NAVN.henrik, addDays(fra, 2), 'Undervisning', [480, 720])
    await tilKalenderen(admin, `#/personal/kalender/dag/${fra}`)
    await admin.keyboard.press('u')
    await vent(400)
    await apneBoble(admin, NAVN.henrik, fra)
    await periodegruppe(admin).getByLabel('Fra', { exact: true }).fill(addDays(fra, 1))
    await periodegruppe(admin).getByLabel('Til og med').fill(addDays(fra, 4))
    await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
    await innen(10_000, 'nye kanter', async () => dagene(NAVN.henrik, fra, addDays(fra, 4)) === ',forskning,forskning,forskning,forskning')
    // Fra/Til flytter kantene (ikke perioden): onsdagen beholder sin merknad og sitt klokkeslett.
    const onsdag = lokalSql(s, `select coalesce(merknad, '') || '|' || coalesce(fra_min, -1) from personal.oppforinger where medarbeider_id = '${id(NAVN.henrik)}' and dato = '${addDays(fra, 2)}'`)
    krev(onsdag === 'Undervisning|480', `onsdagen: «${onsdag}»`)
    krev((await admin.locator('.kmelding').allInnerTexts()).every((t: string) => !/endret av en annen/i.test(t)), 'revisjonskonflikt')
    await lukkBoble(admin)
  })

  await gpunkt('GP3e en annen endrer mens dialogen står: planen vises på nytt med det nye, og lagres én gang', async () => {
    const fra = dag(91)
    registrer(NAVN.ida, addDays(fra, 2), 'hjemmekontor')
    await tilVisning(admin, 'u', fra)
    const lagringer: string[] = []
    const tell = (r: { url: () => string }) => void (r.url().includes('/rpc/personal_endre_perioder') && lagringer.push(r.url()))
    admin.on('request', tell)
    try {
      await nyPeriode(admin, NAVN.ida, fra, addDays(fra, 4), 'Ferie')
      await innen(10_000, 'dialogen', () => dialog(admin, 'Noen datoer har andre statuser').isVisible())
      // En annen legger Forskning på torsdagen mens dialogen står.
      registrer(NAVN.ida, addDays(fra, 3), 'forskning')
      await dialog(admin, 'Noen datoer har andre statuser').getByRole('button', { name: 'Erstatt eksisterende statuser' }).click()
      // Den nye planen vises med torsdagen før noe lagres over den.
      const nyPlan = async () => /Forskning/.test(await dialog(admin, 'Noen datoer har andre statuser').innerText().catch(() => ''))
      await innen(10_000, 'den nye planen med torsdagen', nyPlan)
      krev(dagene(NAVN.ida, fra, addDays(fra, 4)) === ',,hjemmekontor,forskning,', 'noe ble lagret før valget')
      await bilde(admin, 'gp3e-foreldet-plan')
      await dialog(admin, 'Noen datoer har andre statuser').getByRole('button', { name: 'Erstatt eksisterende statuser' }).click()
      await innen(10_000, 'lagret', async () => dagene(NAVN.ida, fra, addDays(fra, 4)) === 'ferie,ferie,ferie,ferie,ferie')
      await vent(1_500)
      krev(lagringer.length <= 3, `lagringen ble prøvd ${lagringer.length} ganger`)
      await lukkBoble(admin).catch(() => undefined)
      return `${lagringer.length} lagringskall`
    } finally {
      admin.off('request', tell)
    }
  })

  await gpunkt('GP3b delvis overlapp med en annen periode berører bare overlappen', async () => {
    const fra = dag(49)
    await tilVisning(admin, 'u', fra)
    await nyPeriode(admin, NAVN.tobias, fra, addDays(fra, 4), 'Borte')
    await innen(10_000, 'Borte', async () => perioder(NAVN.tobias) !== '')
    await lukkBoble(admin)
    // En dag i Borte åpner perioden; den nye begynner fra en ledig dag med Fra flyttet inn i overlappen.
    await tilVisning(admin, 'u', addDays(fra, 7))
    await nyPeriode(admin, NAVN.tobias, addDays(fra, 3), addDays(fra, 8), 'Ferie', undefined, addDays(fra, 7))
    await velg(admin, 'Noen datoer har andre statuser', 'Erstatt eksisterende statuser')
    await innen(10_000, 'overlappen erstattet', async () => dagene(NAVN.tobias, fra, addDays(fra, 8)) === 'borte,borte,borte,ferie,ferie,ferie,ferie,ferie,ferie')
    await lukkBoble(admin)
  })

  await gpunkt('GP4a overtakelse av Vakt 1 (A/B/C): bekreft, behold og avbryt', async () => {
    // A = Alma, B = Emil, C = Henrik; fredagen er udekket.
    const man = dag(56)
    const ukas = (n: number) => addDays(man, n)
    const oppsett = () => {
      sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${man}' and '${ukas(4)}' and status_id = 'vakt1'`)
      registrer(NAVN.alma, ukas(0), 'vakt1')
      registrer(NAVN.emil, ukas(1), 'vakt1')
      registrer(NAVN.henrik, ukas(2), 'vakt1')
      registrer(NAVN.emil, ukas(3), 'vakt1')
    }
    oppsett()
    await tilVisning(admin, 'u', man)
    const utvid = async () => {
      await apneBoble(admin, NAVN.alma, man)
      await tilPeriode(admin)
      await periodegruppe(admin).getByLabel('Til og med').fill(ukas(4))
      await periodegruppe(admin).getByRole('button', { name: 'Lagre periode' }).click()
      await innen(10_000, 'overtakelsen', () => dialog(admin, 'Bekreft overtakelse').isVisible())
    }
    // Avbryt.
    await utvid()
    const netto = Object.fromEntries(
      await dialog(admin, 'Bekreft overtakelse')
        .locator('[data-overtakelser] [data-medarbeider]')
        .evaluateAll((els: HTMLElement[]) => els.map((e) => [e.dataset.medarbeider, e.dataset.netto])),
    )
    krev(Number(netto[id(NAVN.alma)]) === 4 && Number(netto[id(NAVN.emil)]) === -2 && Number(netto[id(NAVN.henrik)]) === -1, `netto: ${JSON.stringify(netto)}`)
    krev(await dialog(admin, 'Bekreft overtakelse').getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }).isVisible(), 'knappen sier ikke 3 Vakt 1')
    await bilde(admin, 'gp4a-overtakelse')
    await dialog(admin, 'Bekreft overtakelse').getByRole('button', { name: 'Avbryt' }).click()
    await vent(500)
    krev([NAVN.alma, NAVN.emil, NAVN.henrik].map((n) => dagene(n, man, ukas(4))).join(' / ') === 'vakt1,,,, / ,vakt1,,vakt1, / ,,vakt1,,', 'Avbryt endret vaktene')
    await lukkBoble(admin)
    // Behold andres vakter som unntak.
    await utvid()
    await dialog(admin, 'Bekreft overtakelse').getByRole('button', { name: 'Behold andres vakter som unntak' }).click()
    await innen(10_000, 'Alma man. og fre.', async () => dagene(NAVN.alma, man, ukas(4)) === 'vakt1,,,,vakt1')
    krev(dagene(NAVN.emil, man, ukas(4)) === ',vakt1,,vakt1,' && dagene(NAVN.henrik, man, ukas(4)) === ',,vakt1,,', 'andres vakter endret')
    await lukkBoble(admin)
    // Bekreft.
    oppsett()
    await tilVisning(admin, 'u', man)
    await utvid()
    await dialog(admin, 'Bekreft overtakelse').getByRole('button', { name: /^Bekreft overtakelse av 3 Vakt 1/ }).click()
    await innen(10_000, 'overtatt', async () => dagene(NAVN.alma, man, ukas(4)) === 'vakt1,vakt1,vakt1,vakt1,vakt1')
    krev(!dagene(NAVN.emil, man, ukas(4)).includes('vakt1') && !dagene(NAVN.henrik, man, ukas(4)).includes('vakt1'), 'B/C har fortsatt Vakt 1')
    await lukkBoble(admin)
    return JSON.stringify(netto)
  })

  await gpunkt('GP4b en udekket plass fylles uten dialog', async () => {
    const man = dag(63)
    sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${man}' and '${addDays(man, 4)}' and status_id = 'vakt2'`)
    await tilVisning(admin, 'u', man)
    await nyPeriode(admin, NAVN.jonas, man, addDays(man, 1), 'Vakt 2')
    await innen(10_000, 'Vakt 2 uten dialog', async () => dagene(NAVN.jonas, man, addDays(man, 1)) === 'vakt2,vakt2')
    krev((await admin.getByRole('dialog', { name: /Bekreft overtakelse|andre statuser/ }).count()) === 0, 'en dialog for å fylle udekket')
    await lukkBoble(admin)
  })

  await gpunkt('GP6a smal skjerm med berøring og mørk modus: perioden i boblen, ingen gester', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' })
    try {
      await tilKalenderen(mobil, `#/personal/kalender/dag/${dag(70)}`)
      krev((await mobil.locator('[data-periodegester]').count()) === 0, 'gestene er på med berøring')
      await mobil.keyboard.press('u')
      await vent(400)
      await celle(mobil, NAVN.noor, dag(70)).first().tap()
      await innen(5_000, 'arket', () => boble(mobil).isVisible())
      await tilPeriode(mobil)
      await boble(mobil).getByRole('button', { name: 'Hjemmekontor', exact: true }).tap()
      await periodegruppe(mobil).getByLabel('Til og med').fill(addDays(dag(70), 2))
      await bilde(mobil, 'gp6a-mobil-morkt-periode')
      await periodegruppe(mobil).getByRole('button', { name: 'Lagre periode' }).tap()
      await innen(10_000, 'perioden fra mobilen', async () => dagene(NAVN.noor, dag(70), addDays(dag(70), 2)) === 'hjemmekontor,hjemmekontor,hjemmekontor')
    } finally {
      await mobil.close()
    }
  })

  await gpunkt('GP6b dag, måned og forsiden viser varigheten', async () => {
    await tilVisning(admin, 'd', dag(1))
    krev(/t\.o\.m\./i.test(await admin.locator('.kalender').innerText()), 'dagen viser ikke slutten')
    await bilde(admin, 'gp6b-dag')
    await tilVisning(admin, 'm', dag(1))
    await bilde(admin, 'gp6b-maned')
  })

  await gpunkt('GP7 kollega: en periode over en egen publisert vakt navngir dagen og lagres uten den (#1159)', async () => {
    const man = dag(14)
    const tir = addDays(man, 1)
    registrer(NAVN.alma, tir, 'vakt1')
    await tilVisning(admin, 'u', man)
    await visSomKollega(admin, NAVN.alma)
    try {
      await nyPeriode(admin, NAVN.alma, man, addDays(man, 2), 'Ønske om fri')
      const tittel = 'Én dag er opptatt'
      await innen(10_000, `dialogen «${tittel}»`, () => dialog(admin, tittel).isVisible())
      const rad = dialog(admin, tittel).locator(`[data-egen-vakt="${tir}"]`)
      krev(/^Tirsdag \d{1,2}\. \p{L}+: Vakt 1$/u.test((await rad.innerText()).replace(/\s+/g, ' ').trim()), `dagen er ikke navngitt: ${await rad.innerText()}`)
      await bilde(admin, 'gp7-egen-vakt')
      // Avbryt lagrer ingenting.
      await velg(admin, tittel, 'Avbryt')
      await vent(500)
      krev(dagene(NAVN.alma, man, addDays(man, 2)) === ',vakt1,', `etter Avbryt: ${dagene(NAVN.alma, man, addDays(man, 2))}`)
      await lukkBoble(admin)
      await nyPeriode(admin, NAVN.alma, man, addDays(man, 2), 'Ønske om fri')
      await velg(admin, tittel, /^Lagre uten denne dagen/)
      await innen(10_000, 'perioden uten vaktdagen', async () => dagene(NAVN.alma, man, addDays(man, 2)) === 'onske-fri,vakt1,onske-fri')
      await lukkBoble(admin)
    } finally {
      await avsluttVisSom(admin)
    }
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
