/**
 * Nettleserkontrollen av historikken og gjenopprettingen for de felles
 * aktivitetene (#957 del 2 og 3, docs/personal-aktiviteter.md §15;
 * A-AKT-HI-01–10) i det lokale testmiljøet (docs/qa-testmiljo.md), med bare syntetiske
 * kontoer og de syntetiske medarbeiderne i Sandkasse. Den syntetiske
 * administratoren `qa-admin` lager og endrer aktivitetene gjennom de samme
 * kallene som appen bruker; kontrollen lar tiden gå i den lokale loggen
 * mellom dem, så hendelsene står hver for seg.
 *
 * - AH1 Administrer: «Historikk» viser aktiviteten slik den står nå øverst,
 *   hendelsene under med hva de endret, hvem og når, og to endringer gjort
 *   rett etter hverandre som én hendelse som kan utvides;
 * - AH2 én forekomst: versjonen fra før forekomsten ble slettet gir
 *   forhåndsvisningen uten spørsmål om omfang; forekomsten kommer tilbake,
 *   gjenopprettingen står som en egen hendelse, og «Angre» sletter den igjen;
 * - AH3 hele aktiviteten: den første versjonen gir valget mellom hele
 *   aktiviteten og forekomsten; aktiviteten endres i mellomtiden, og
 *   forhåndsvisningen sier fra og lagrer ingenting før den er sett på nytt;
 * - AH4 slettede aktiviteter: lista er lukket til den åpnes; en slettet
 *   aktivitet som ga en status, gjenopprettes med den samme eieren, og
 *   statusen kommer tilbake for dem den gjaldt;
 * - AH5 fra kalenderen, som Alma («Vis som»): aktiviteten hun eier, endres
 *   i vinduet, historikken åpnes med knappen i hodet, og gjenopprettingen
 *   står i kalenderens angreliste;
 * - AH6 tilgangen: Alma ser ikke historikken eller de slettede aktivitetene
 *   til andre, og databasen avviser henne;
 * - AH7 smal berøringsskjerm i mørkt tema: historikken og forhåndsvisningen
 *   uten sidelengs rulling, knappene minst 44 px;
 * - AH8 «Endringshistorikk» i kalenderen: endringene av aktivitetene står i
 *   den samme lista som statusene og følger filtrene; «Vis historikk» åpner
 *   historikken for aktiviteten, og en gjenoppretting derfra lukker vinduene
 *   og står i kalenderens angreliste;
 * - AH9 tilgangen der: en vaktplanansvarlig («Vis som», som Alma) ser bare
 *   endringene av aktivitetene hun eier, i vinduet og fra databasen;
 * - AH10 oversikten med aktivitetene på en smal berøringsskjerm i mørkt tema;
 * - AH11 en endring mens oversikten står åpen (#964): de eldre endringene som
 *   er hentet fram, står, og historikken for en aktivitet blant dem lukkes ikke.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), loggen for
 * dem og cellene den rører, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=AH2] npx vite-node src/__tests__/qa/personalaktivitetshistorikk.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { datospenn, kortDato } from '@delt/personal/forlop'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { apneFiltreOgValg, bilde, byttFagmiljo, glemVisSom, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, id, statusI, tilKalenderen, visSomKollega, visSomRolle, avsluttVisSom, angreNavn, angreEtter } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
/** Den andre forekomsten av fagmøtet, som slettes og gjenopprettes. */
const TIR2 = addDays(TIR, 7)
const ONS = addDays(TIR, 1)
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'
/** Ikke i målgruppen for kurset. */
const EMIL = 'Emil Østby'
const FAGMOTE = 'QA Fagmøte'
const KURS = 'QA Kurs'
const LUNSJ = 'QA Lunsj'
/** Almas egen aktivitet, laget mens hun er vaktplanansvarlig (AH9). */
const VAKTMOTE = 'QA Vaktmøte'
/** Opprettet for over 92 døgn siden, så endringen bare står blant de eldre i oversikten (AH11). */
const ARSMOTE = 'QA Årsmøte'
const BORTE = 'borte'

const QA_ROTTER = `select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`
/** Loggen står ellers for alltid, og de slettede aktivitetene finnes bare der: alt i Sandkasse fjernes bak vernet (bare i den lokale databasen). */
const utenVern = (q: string) => lokalSql(s, `begin; set local session_replication_role = replica; ${q}; commit;`)
function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %';
     delete from personal.oppforinger where medarbeider_id in ('${id(ALMA)}', '${id(JONAS)}') and dato = '${ONS}'`,
  )
  utenVern(`delete from personal.aktivitetsgjenopprettinger where logg_id in (select id from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}'); delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}'`)
  glemVisSom(s, adminId)
}
/** Lar tiden gå: alt som er ført for aktivitetene i Sandkasse, blir `min` minutter eldre, så neste endring er en ny hendelse. */
const eldre = (min = 30) => utenVern(`update personal.aktivitetslogg set tid = tid - interval '${min} minutes' where fagmiljo_id = '${sandkasse}'`)

/** Et kall som den syntetiske administratoren, slik appen gjør det. */
const somAdmin = (kall: string) =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
     select ${kall}; commit;`,
  )
/**
 * Utfallet av et kall som den syntetiske administratoren: `ok` (med antallet når svaret er en liste), eller
 * feilkoden fra databasen. Ingenting blir stående etter kallet.
 */
const kallutfall = (kall: string) =>
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true);
     create temp table qa_utfall (kode text) on commit drop;
     do $q$ declare svar jsonb; begin
       svar := to_jsonb(${kall});
       insert into qa_utfall values ('ok' || case when jsonb_typeof(svar) = 'array' then ':' || jsonb_array_length(svar) else '' end);
     exception when others then insert into qa_utfall values (sqlstate); end $q$;
     select kode from qa_utfall; rollback;`,
  )
    .split('\n')
    .pop()!
const json = (v: unknown) => `$j$${JSON.stringify(v)}$j$::jsonb`
const aktivitet = (a: Record<string, unknown>) => ({ kategori: 'mote', beskrivelse: null, start: I_DAG, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle' }, ...a })
const opprett = (a: Record<string, unknown>) => somAdmin(`public.personal_opprett_aktivitet('${sandkasse}', ${json(aktivitet(a))})`)
/** Raden med tittelen og revisjonen aktiviteten har nå, som `id|revisjon`. */
const maal = (tittel: string) =>
  lokalSql(
    s,
    `select x.id || '|' || r.revisjon from personal.aktivitetsserier x join personal.aktivitetsrotter r on r.rot = x.rot where x.fagmiljo_id = '${sandkasse}' and x.tittel = '${tittel}' and x.opprinnelig is null`,
  ).split('|') as [string, string]
const endre = (tittel: string, a: Record<string, unknown>) => {
  const [serie, revisjon] = maal(tittel)
  somAdmin(`public.personal_endre_aktivitet('${sandkasse}', '${serie}', ${revisjon}, 'hele', null, ${json(aktivitet(a))})`)
}
const slett = (tittel: string, omfang: 'hele' | 'bare_denne', dato: string | null) => {
  const [serie, revisjon] = maal(tittel)
  somAdmin(`public.personal_slett_aktivitet('${sandkasse}', '${serie}', ${revisjon}, '${omfang}', ${dato ? `'${dato}'` : 'null'})`)
}
/** Raden i databasen som `fra|til|beskrivelse|unntak`, eller tom når aktiviteten ikke står. */
const raden = (tittel: string) =>
  lokalSql(
    s,
    `select coalesce((select coalesce(x.fra_min::text, '') || '|' || coalesce(x.til_min::text, '') || '|' || coalesce(x.beskrivelse, '') || '|' ||
       coalesce((select string_agg(u.dato || ':' || u.art, ',' order by u.dato) from personal.aktivitetsunntak u where u.serie_id = x.id), '')
     from personal.aktivitetsserier x where x.fagmiljo_id = '${sandkasse}' and x.tittel = '${tittel}' and x.opprinnelig is null), '')`,
  )
const eier = (tittel: string) => lokalSql(s, `select coalesce((select eier::text from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel = '${tittel}'), '')`)
const loggen = (tittel: string) =>
  lokalSql(
    s,
    `select coalesce(string_agg(l.handling || coalesce(':' || l.omfang, ''), ',' order by l.id), '') from personal.aktivitetslogg l where l.fagmiljo_id = '${sandkasse}' and l.rot in (${QA_ROTTER} and tittel = '${tittel}')`,
  )
const merker = () => Number(lokalSql(s, `select count(*) from personal.aktivitetsgjenopprettinger g join personal.aktivitetslogg l on l.id = g.logg_id where l.fagmiljo_id = '${sandkasse}'`))

rydd()
const bryter = lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
krev(bryter === 'utprøving' || bryter === 'på', `funksjonen står på «${bryter}» i Sandkasse`)

// Fagmøtet: opprettet, endret to ganger rett etter hverandre (én hendelse), og så én forekomst slettet.
const UKENTLIG = { tittel: FAGMOTE, start: TIR, fra: 9 * 60, til: 10 * 60, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], fridager: true, slutt: { type: 'antall', antall: 6 } } }
opprett(UKENTLIG)
eldre()
endre(FAGMOTE, { ...UKENTLIG, fra: 10 * 60, til: 11 * 60 })
eldre(1)
endre(FAGMOTE, { ...UKENTLIG, fra: 10 * 60, til: 11 * 60, beskrivelse: 'Rom 3. Ta med kaffe.' })
eldre()
slett(FAGMOTE, 'bare_denne', TIR2)
eldre()
// Kurset gir Alma og Jonas statusen Borte, og er slettet i sin helhet.
opprett({ tittel: KURS, kategori: 'informasjon', start: ONS, malgruppe: { type: 'personer', personer: [id(ALMA), id(JONAS)], status: BORTE } })
krev(statusI(ALMA, ONS) === BORTE, `Alma fikk ikke statusen fra kurset (${statusI(ALMA, ONS)})`)
const KURSEIER = eier(KURS)
eldre()
slett(KURS, 'hele', null)
krev(statusI(ALMA, ONS) === '', 'statusen fra kurset står etter slettingen')
eldre()
logg(`Sandkasse ${sandkasse}, i dag ${I_DAG}, fagmøtet fra ${TIR}, kurset ${ONS}`)

const dialog = (side: Side, navn: RegExp | string) => side.getByRole('dialog', { name: navn })
const historikk = (side: Side) => dialog(side, /^Historikk/)
const radene = (side: Side) => historikk(side).locator('.kalenderhistorikk__rad')
const forhandsvisning = (side: Side) => side.getByRole('dialog').filter({ has: side.locator('.gjenoppretting') })
const serien = (side: Side, tittel: string) => side.locator('.aktivitetsserie:not([data-slettet])', { hasText: tittel })
const slettede = (side: Side) => side.getByRole('region', { name: 'Slettede aktiviteter' })
/** Den samlede endringshistorikken i kalenderen, radene i den, og radene for aktivitetene (med tittelen). */
const oversikt = (side: Side) => dialog(side, 'Endringshistorikk')
const oversiktsrader = (side: Side) => oversikt(side).locator('.kalenderhistorikk__liste > .kalenderhistorikk__rad')
const aktivitetsrader = (side: Side, tittel?: string) => oversikt(side).locator('.kalenderhistorikk__liste > [data-aktivitet]', tittel ? { hasText: tittel } : {})
const filter = (side: Side, navn: string) => oversikt(side).getByRole('combobox', { name: navn })
const dato = (d: string) => kortDato(d, I_DAG)

/** Siden ruller ikke sidelengs. */
async function utenSidelengs(side: Side, hvor: string) {
  const m: { side: number; bredde: number } = await side.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
  krev(m.side <= m.bredde, `${hvor}: siden ruller sidelengs (${m.side} > ${m.bredde})`)
}
/** Til «Administrer» i fanen, når seriene står der. */
async function tilAdministrer(side: Side) {
  await side.goto('about:blank')
  await side.goto(`${miljo.url}/#/personal/aktiviteter`)
  const fane = side.getByRole('tab', { name: 'Administrer' })
  await innen(15_000, 'fanen Administrer', () => fane.isVisible())
  await fane.click()
  await innen(15_000, 'Administrer', () => slettede(side).isVisible())
}
/** Historikken for aktiviteten, åpnet fra raden i «Administrer». */
async function apneHistorikk(side: Side, tittel: string) {
  await innen(15_000, `raden for ${tittel}`, () => serien(side, tittel).isVisible())
  await serien(side, tittel).getByRole('button', { name: 'Historikk', exact: true }).click()
  await innen(10_000, 'historikken', async () => (await radene(side).count()) > 0)
  return historikk(side)
}
/** «Endringshistorikk» fra kalenderen, når endringene er hentet. */
async function apneOversikt(side: Side) {
  await tilKalenderen(side, `#/personal/kalender/dag/${I_DAG}`)
  await side.getByRole('button', { name: 'Endringshistorikk', exact: true }).click()
  await innen(15_000, 'oversikten', async () => (await oversiktsrader(side).count()) > 0)
}
/** Nullstiller filtrene (de står ellers til neste gang) og lukker oversikten. */
async function lukkOversikt(side: Side) {
  const nullstill = oversikt(side).getByRole('button', { name: 'Nullstill filtrene' })
  if (await nullstill.count()) await nullstill.click()
  await side.keyboard.press('Escape')
  await innen(5_000, 'oversikten lukket', async () => (await side.getByRole('dialog').count()) === 0)
}
/** Bekrefter forhåndsvisningen og venter til vinduene er lukket. */
async function bekreft(side: Side) {
  await forhandsvisning(side).locator('[data-gjenopprett]').click()
  await innen(10_000, 'gjenopprettingen lagret', async () => (await side.getByRole('dialog').count()) === 0)
}

const miljo = await apneTestmiljo()
const p = qapunkter()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  p.side = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await p.punkt('AH1 Administrer: historikken med aktiviteten slik den står nå øverst, hva hver hendelse endret, og to endringer slått sammen', async () => {
    await tilAdministrer(admin)
    const h = await apneHistorikk(admin, FAGMOTE)
    await innen(5_000, 'tre hendelser', async () => (await radene(admin).count()) === 3)
    const [naa, endret, opprettet] = [radene(admin).nth(0), radene(admin).nth(1), radene(admin).nth(2)]
    krev(await naa.getByText('Slik den står nå').isVisible(), 'den nyeste er ikke merket')
    krev((await h.getByText('Slik den står nå').count()) === 1, 'flere er merket som gjeldende')
    krev((await naa.locator('.kalenderhistorikk__endret').innerText()).includes(`Forekomsten ${dato(TIR2)} er slettet`), `slettingen: ${await naa.innerText()}`)
    krev((await naa.locator('[data-gjenopprett-versjon]').count()) === 0, 'den gjeldende kan gjenopprettes')
    // De to endringene rett etter hverandre er én hendelse, med begge feltene, og leddene bak «Vis de 2 endringene».
    const linjer: string[] = await endret.locator('.kalenderhistorikk__endret li').allInnerTexts()
    krev(linjer.some((l) => /^Klokkeslett: 09[.:]00–10[.:]00 → 10[.:]00–11[.:]00/.test(l)) && linjer.includes('Beskrivelse er endret.'), `endringene: ${linjer.join(' | ')}`)
    krev(/^Endret av deg/.test(await endret.locator('.kalenderhistorikk__handling').innerText()), 'hvem og når mangler')
    const ledd = endret.locator('details.kalenderhistorikk__ledd')
    krev((await ledd.locator('summary').innerText()) === 'Vis de 2 endringene', 'leddene mangler')
    krev(!(await ledd.locator('ol').isVisible()), 'leddene står åpne')
    await ledd.locator('summary').click()
    krev((await ledd.locator('ol > li').count()) === 2, 'ikke to ledd')
    krev(/^Opprettet av deg/.test(await opprettet.locator('.kalenderhistorikk__handling').innerText()), 'opprettelsen mangler')
    krev((await h.locator('[data-gjenopprett-versjon]').count()) === 2, 'de to tidligere versjonene kan ikke gjenopprettes')
    await utenSidelengs(admin, 'historikken')
    await bilde(admin, 'ah1-historikk-pc-lyst')
    await admin.keyboard.press('Escape')
    await innen(5_000, 'historikken lukket', async () => (await admin.getByRole('dialog').count()) === 0)
    return `${linjer.length} linjer i den sammenslåtte hendelsen`
  })

  await p.punkt('AH2 én forekomst: forhåndsvisningen uten spørsmål om omfang, forekomsten tilbake, og «Angre» sletter den igjen', async () => {
    await tilAdministrer(admin)
    await apneHistorikk(admin, FAGMOTE)
    krev(raden(FAGMOTE).endsWith(`${TIR2}:slettet`), `forekomsten er ikke slettet: ${raden(FAGMOTE)}`)
    // Versjonen rett før slettingen skiller seg fra nå bare i den ene forekomsten.
    await radene(admin).nth(1).locator('[data-gjenopprett-versjon]').click()
    const f = forhandsvisning(admin)
    await innen(5_000, 'forhåndsvisningen', () => f.isVisible())
    krev(await dialog(admin, 'Gjenopprett forekomsten?').isVisible(), 'tittelen gjelder ikke forekomsten')
    krev((await f.getByRole('radio').count()) === 0, 'forhåndsvisningen spør om omfanget')
    const endres = await f.getByRole('list', { name: 'Dette endres' }).innerText()
    krev(endres.includes(`Forekomsten ${dato(TIR2)}: slettet → følger serien`), `«Dette endres»: ${endres}`)
    await bilde(admin, 'ah2-forekomst-forhandsvisning')
    const for_ = merker()
    await bekreft(admin)
    krev(!raden(FAGMOTE).includes('slettet'), `forekomsten står ikke: ${raden(FAGMOTE)}`)
    krev(loggen(FAGMOTE).endsWith('gjenopprettet:bare_denne') && merker() === for_ + 1, `loggen: ${loggen(FAGMOTE)}`)
    const toast = admin.locator('.aktivitet__angrefot')
    await innen(5_000, 'meldingen', async () => (await toast.innerText()).includes(`${FAGMOTE} ${dato(TIR2)} er gjenopprettet.`))
    await bilde(admin, 'ah2-forekomst-gjenopprettet')
    // Gjenopprettingen står som en egen hendelse, og versjonen med slettingen kan hentes tilbake.
    await apneHistorikk(admin, FAGMOTE)
    await innen(5_000, 'fire hendelser', async () => (await radene(admin).count()) === 4)
    krev(/^Gjenopprettet av deg/.test(await radene(admin).nth(0).locator('.kalenderhistorikk__handling').innerText()), 'gjenopprettingen er ikke en egen hendelse')
    await admin.keyboard.press('Escape')
    await toast.getByRole('button', { name: 'Angre' }).click()
    await innen(10_000, 'angringen', async () => raden(FAGMOTE).endsWith(`${TIR2}:slettet`))
    return `loggen: ${loggen(FAGMOTE)}`
  })

  await p.punkt('AH3 hele aktiviteten: valget mellom hele og forekomsten, og en endring i mellomtiden stopper lagringen til forhåndsvisningen er sett på nytt', async () => {
    await tilAdministrer(admin)
    await apneHistorikk(admin, FAGMOTE)
    // Den eldste versjonen: slik aktiviteten ble opprettet (09–10, uten beskrivelse, alle forekomstene).
    await radene(admin).last().locator('[data-gjenopprett-versjon]').click()
    const f = forhandsvisning(admin)
    await innen(5_000, 'forhåndsvisningen', () => f.isVisible())
    krev(await dialog(admin, 'Gjenopprett aktiviteten?').isVisible(), 'tittelen gjelder ikke aktiviteten')
    const valg: string[] = await f.getByRole('group', { name: 'Hva vil du gjenopprette?' }).locator('label').allInnerTexts()
    krev(valg.length === 2 && valg[0] === 'Hele aktiviteten, slik den var' && valg[1] === `Bare forekomsten ${dato(TIR2)} (følger serien igjen)`, `valgene: ${valg.join(' | ')}`)
    krev(await f.getByRole('radio', { name: valg[0]! }).isChecked(), 'hele aktiviteten er ikke forvalgt')
    const endres: string[] = await f.getByRole('list', { name: 'Dette endres' }).locator('li').allInnerTexts()
    krev(endres.some((l) => /^Klokkeslett: 10[.:]00–11[.:]00 → 09[.:]00–10[.:]00/.test(l)) && endres.includes(`Forekomsten ${dato(TIR2)} følger serien igjen.`), `«Dette endres»: ${endres.join(' | ')}`)
    await bilde(admin, 'ah3-hele-forhandsvisning')
    // Noen endrer aktiviteten i mellomtiden: ingenting lagres, og forhåndsvisningen sier fra.
    const for_ = raden(FAGMOTE)
    endre(FAGMOTE, { ...UKENTLIG, fra: 10 * 60, til: 11 * 60, beskrivelse: 'Rom 4.' })
    await f.locator('[data-gjenopprett]').click()
    await innen(10_000, 'varselet om endringen', () => f.getByText(/^Aktiviteten er endret mens du så på dette/).isVisible())
    krev(raden(FAGMOTE) === for_.replace('Rom 3. Ta med kaffe.', 'Rom 4.'), `noe ble lagret: ${raden(FAGMOTE)}`)
    await bilde(admin, 'ah3-endret-i-mellomtiden')
    // Sett på nytt og bekreftet: hele aktiviteten står som den ble opprettet.
    await innen(10_000, 'den nye revisjonen', async () => (await f.locator('[data-gjenopprett]').isEnabled()) && (await f.getByRole('list', { name: 'Dette endres' }).isVisible()))
    await bekreft(admin)
    krev(raden(FAGMOTE) === '540|600||', `aktiviteten står ikke som den ble opprettet: ${raden(FAGMOTE)}`)
    krev(loggen(FAGMOTE).endsWith('gjenopprettet:hele'), `loggen: ${loggen(FAGMOTE)}`)
    return `valgene: ${valg.join(' | ')}`
  })

  await p.punkt('AH4 slettede aktiviteter: lukket til den åpnes; kurset gjenopprettes med den samme eieren, og statusen kommer tilbake', async () => {
    await tilAdministrer(admin)
    const del = slettede(admin)
    const knapp = del.getByRole('button', { name: 'Vis slettede aktiviteter' })
    krev((await knapp.getAttribute('aria-expanded')) === 'false' && (await del.locator('.aktivitetsserie').count()) === 0, 'lista står åpen')
    await knapp.click()
    const rad = del.locator('.aktivitetsserie', { hasText: KURS })
    await innen(10_000, 'kurset i lista', () => rad.isVisible())
    krev(/Slettet av deg/.test(await rad.locator('.aktivitetsserie__detaljer').innerText()), 'hvem og når mangler')
    krev((await del.locator('.aktivitetsserie').count()) === 1, 'lista har flere enn den slettede')
    await bilde(admin, 'ah4-slettede')
    await rad.getByRole('button', { name: `Gjenopprett ${KURS}` }).click()
    const f = forhandsvisning(admin)
    await innen(5_000, 'forhåndsvisningen', () => f.isVisible())
    krev(await dialog(admin, 'Gjenopprett den slettede aktiviteten?').isVisible(), 'tittelen gjelder ikke den slettede')
    const tekst: string = await f.innerText()
    krev(tekst.includes('Aktiviteten vises igjen for dem den gjaldt, med den samme eieren.'), 'konsekvensen for dem den gjaldt mangler')
    krev(/får igjen statusen Borte de dagene den varer\. En egen status, og «Slå av for meg», står som de er\./.test(tekst), 'konsekvensen for statusene mangler')
    await bilde(admin, 'ah4-slettet-forhandsvisning')
    await bekreft(admin)
    await innen(10_000, 'kurset blant aktivitetene', () => serien(admin, KURS).isVisible())
    await innen(10_000, 'lista er tom', () => del.getByText('Ingen slettede aktiviteter.').isVisible())
    krev(eier(KURS) === KURSEIER, `eieren er endret: ${eier(KURS)}`)
    await innen(10_000, 'statusen tilbake', async () => statusI(ALMA, ONS) === BORTE && statusI(JONAS, ONS) === BORTE)
    await bilde(admin, 'ah4-gjenopprettet')
    const fort = loggen(KURS)
    // Kurset slettes igjen, så det står blant de slettede i punktene under.
    slett(KURS, 'hele', null)
    return `loggen: ${fort}`
  })

  await p.punkt('AH5 fra kalenderen som Alma: historikken fra knappen i aktivitetsvinduet, og gjenopprettingen i kalenderens angreliste', async () => {
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
    // Alma lager lunsjen i fanen, og retter tittelen fra dagen i kalenderen.
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    await innen(15_000, 'fanen', () => admin.getByRole('tab', { name: 'Mine' }).isVisible())
    await admin.getByRole('button', { name: 'Ny aktivitet' }).first().click()
    const ny = dialog(admin, 'Ny aktivitet')
    await innen(5_000, 'redigeringen', () => ny.isVisible())
    krev((await ny.getByRole('button', { name: 'Vis historikk' }).count()) === 0, 'en ny aktivitet har historikk')
    await ny.getByLabel('Tittel').fill(LUNSJ)
    await ny.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => (await ny.count()) === 0)
    eldre()
    await tilKalenderen(admin, `#/personal/kalender/dag/${I_DAG}`)
    const brikke = admin.locator('.kalakt--dag .aktivitetsrad', { hasText: LUNSJ })
    await innen(15_000, 'lunsjen i dagen', () => brikke.isVisible())
    await brikke.click()
    const vindu = dialog(admin, 'Endre aktivitet')
    await innen(10_000, 'redigeringen', () => vindu.isVisible())
    await vindu.getByLabel('Tittel').fill(`${LUNSJ} med gjest`)
    await vindu.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'endringen lagret', async () => (await vindu.count()) === 0 && raden(`${LUNSJ} med gjest`) !== '')
    eldre()
    const forrige = await angreNavn(admin)
    await innen(15_000, 'den nye tittelen i dagen', () => admin.locator('.kalakt--dag .aktivitetsrad', { hasText: `${LUNSJ} med gjest` }).isVisible())
    await admin.locator('.kalakt--dag .aktivitetsrad', { hasText: `${LUNSJ} med gjest` }).click()
    await innen(10_000, 'redigeringen igjen', () => vindu.isVisible())
    await vindu.getByRole('button', { name: 'Vis historikk' }).click()
    const h = historikk(admin)
    await innen(10_000, 'historikken', async () => (await radene(admin).count()) === 2)
    krev((await radene(admin).nth(0).locator('.kalenderhistorikk__endret').innerText()) === `Tittel: «${LUNSJ}» → «${LUNSJ} med gjest».`, `endringen: ${await radene(admin).nth(0).innerText()}`)
    await bilde(admin, 'ah5-historikk-fra-vinduet')
    await h.locator('[data-gjenopprett-versjon]').click()
    await innen(5_000, 'forhåndsvisningen', () => forhandsvisning(admin).isVisible())
    await bekreft(admin)
    krev(raden(LUNSJ) !== '' && raden(`${LUNSJ} med gjest`) === '', 'tittelen er ikke satt tilbake')
    // Gjenopprettingen er ett steg i kalenderens angreliste.
    await innen(10_000, 'angrelista', async () => (await angreNavn(admin)).includes(`Gjenopprettet «${LUNSJ}»`))
    await bilde(admin, 'ah5-angre-i-kalenderen')
    await angreEtter(admin, forrige)
    await innen(10_000, 'angret', async () => raden(`${LUNSJ} med gjest`) !== '')
    return `angrelista: ${forrige} → Gjenopprettet`
  })

  await p.punkt('AH6 tilgangen: Alma ser ikke historikken eller de slettede aktivitetene til andre, og databasen avviser henne', async () => {
    // Som Alma. Hun eier ikke fagmøtet eller kurset, som er slettet.
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
    await tilAdministrer(admin)
    krev((await serien(admin, FAGMOTE).count()) === 0 && (await serien(admin, KURS).count()) === 0, 'Alma administrerer andres aktiviteter')
    await slettede(admin).getByRole('button', { name: 'Vis slettede aktiviteter' }).click()
    await innen(10_000, 'ingen slettede for Alma', () => slettede(admin).getByText('Ingen slettede aktiviteter.').isVisible())
    krev(await slettede(admin).getByText(/^Aktivitetene du eide, som er slettet/).isVisible(), 'forklaringen gjelder ikke hennes egne')
    // Fagmøtet i kalenderen er bare til lesing for henne: ingen knapp for historikken.
    await tilKalenderen(admin, `#/personal/kalender/dag/${TIR}`)
    const brikke = admin.locator('.kalakt--dag .aktivitetsrad', { hasText: FAGMOTE })
    await innen(15_000, 'fagmøtet i dagen', () => brikke.isVisible())
    await brikke.click()
    await innen(10_000, 'lesevinduet', () => dialog(admin, FAGMOTE).isVisible())
    krev((await admin.getByRole('button', { name: 'Vis historikk' }).count()) === 0, 'Alma har knappen for historikken til andres aktivitet')
    await bilde(admin, 'ah6-lesevindu-uten-historikk')
    await admin.keyboard.press('Escape')
    // Kallene som henne («Vis som» står i databasen og gjelder kontoen): loggen og gjenopprettingen for fagmøtet
    // avvises, og lista over slettede er tom.
    const rot = lokalSql(s, `${QA_ROTTER} and tittel = '${FAGMOTE}'`)
    const siste = lokalSql(s, `select max(id) from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot = '${rot}'`)
    const svar = {
      logg: kallutfall(`public.personal_aktivitetslogg('${sandkasse}', '${rot}')`),
      slettede: kallutfall(`public.personal_slettede_aktiviteter('${sandkasse}')`),
      versjon: kallutfall(`public.personal_gjenopprett_aktivitetsversjon('${sandkasse}', ${siste}, true, ${maal(FAGMOTE)[1]})`),
    }
    const AVVIST = ['42501', 'P0002']
    krev(AVVIST.includes(svar.logg), `loggen for fagmøtet som Alma: ${svar.logg}`)
    krev(svar.slettede === 'ok:0', `slettede som Alma: ${svar.slettede}`)
    krev(AVVIST.includes(svar.versjon), `gjenopprettingen som Alma: ${svar.versjon}`)
    await tilKalenderen(admin)
    await avsluttVisSom(admin)
    return `loggen ${svar.logg}, slettede ${svar.slettede}, gjenopprettingen ${svar.versjon}`
  })

  await p.punkt('AH7 smal berøringsskjerm i mørkt tema: historikken og forhåndsvisningen uten sidelengs rulling, store trykkflater', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    p.side = mobil
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilAdministrer(mobil)
      await apneHistorikk(mobil, FAGMOTE)
      await utenSidelengs(mobil, 'historikken på mobil')
      const hoyder: number[] = await historikk(mobil)
        .locator('[data-gjenopprett-versjon]')
        .evaluateAll((l: HTMLElement[]) => l.map((el) => el.getBoundingClientRect().height))
      krev(hoyder.length > 0 && hoyder.every((h) => h >= 44), `trykkflatene i historikken: ${hoyder.map(Math.round).join(', ')}`)
      await bilde(mobil, 'ah7-historikk-mobil-morkt')
      await historikk(mobil).locator('[data-gjenopprett-versjon]').first().tap()
      const f = forhandsvisning(mobil)
      await innen(5_000, 'forhåndsvisningen', () => f.isVisible())
      await utenSidelengs(mobil, 'forhåndsvisningen på mobil')
      const knapp = await f.locator('[data-gjenopprett]').evaluate((el: HTMLElement) => el.getBoundingClientRect().height)
      krev(knapp >= 44, `«Gjenopprett» er ${Math.round(knapp)} px høy`)
      await bilde(mobil, 'ah7-forhandsvisning-mobil-morkt')
      await f.getByRole('button', { name: 'Avbryt' }).tap()
      await mobil.keyboard.press('Escape')
      await slettede(mobil).getByRole('button', { name: 'Vis slettede aktiviteter' }).tap()
      await innen(10_000, 'kurset i lista', () => slettede(mobil).locator('.aktivitetsserie', { hasText: KURS }).isVisible())
      await slettede(mobil).scrollIntoViewIfNeeded()
      await utenSidelengs(mobil, 'slettede på mobil')
      await bilde(mobil, 'ah7-slettede-mobil-morkt')
      return `trykkflatene ${hoyder.map(Math.round).join(', ')} px`
    } finally {
      p.side = admin
      await mobil.context().close()
    }
  })

  await p.punkt('AH8 «Endringshistorikk» i kalenderen: aktivitetene i den samme lista, filtrene, og gjenoppretting fra historikken med kalenderens «Angre»', async () => {
    // En ny endring av fagmøtet, så den nyeste hendelsen for det er kjent.
    const for_ = raden(FAGMOTE)
    endre(FAGMOTE, { ...UKENTLIG, fra: Number(for_.split('|')[0]), til: Number(for_.split('|')[1]), beskrivelse: 'Rom 5.' })
    const endret = raden(FAGMOTE)
    krev(endret.includes('Rom 5.'), `endringen ble ikke lagret: ${endret}`)
    await apneOversikt(admin)
    const rad = aktivitetsrader(admin, FAGMOTE).first()
    await innen(10_000, 'fagmøtet i oversikten', () => rad.isVisible())
    const tekst: string = (await rad.innerText()).replace(/\s+/g, ' ')
    krev(/Aktivitet/.test(tekst) && /Endret/.test(tekst) && tekst.includes('Beskrivelse er endret.'), `raden for fagmøtet: ${tekst}`)
    // Fagmøtet går seks tirsdager: endringen gjelder fra den første til den siste.
    krev(tekst.includes(`Gjelder ${datospenn(TIR, addDays(TIR, 35), I_DAG)} `) && /Utført .+, av deg/.test(tekst), `datoene og hvem: ${tekst}`)
    // Statusene står i den samme lista: kurset ga og tok statusen Borte.
    const alle = await oversiktsrader(admin).count()
    krev(alle > (await aktivitetsrader(admin).count()), 'oversikten har bare aktiviteter')
    await bilde(admin, 'ah8-oversikt-med-aktiviteter')

    // «Hva»: bare aktivitetene, og bare statusene de ga.
    await filter(admin, 'Hva').selectOption({ label: 'Aktiviteter' })
    await innen(5_000, 'bare aktivitetene', async () => (await oversiktsrader(admin).count()) === (await aktivitetsrader(admin).count()) && (await aktivitetsrader(admin).count()) > 0)
    await bilde(admin, 'ah8-bare-aktiviteter')
    await filter(admin, 'Hva').selectOption({ label: 'Statuser fra aktiviteter' })
    await innen(5_000, 'statusene fra aktiviteter', async () => (await aktivitetsrader(admin).count()) === 0 && (await oversiktsrader(admin).count()) > 0)
    await filter(admin, 'Hva').selectOption({ label: 'Aktiviteter' })
    // «Endring»: kurset er det eneste som er slettet i sin helhet.
    await filter(admin, 'Endring').selectOption({ label: 'Slettet' })
    await innen(5_000, 'bare slettingene', async () => {
      const titler: string[] = await aktivitetsrader(admin).locator('.kalenderhistorikk__tittel strong').allInnerTexts()
      return titler.length > 0 && titler.every((t) => t === KURS)
    })
    await filter(admin, 'Endring').selectOption({ label: 'Alle endringer' })
    // «Medarbeider»: aktivitetene hen er i målgruppen for. Kurset var bare for Alma og Jonas.
    await filter(admin, 'Medarbeider').selectOption({ label: EMIL })
    await innen(10_000, 'uten kurset for Emil', async () => (await aktivitetsrader(admin, KURS).count()) === 0 && (await aktivitetsrader(admin, FAGMOTE).count()) > 0)
    await filter(admin, 'Medarbeider').selectOption({ label: ALMA })
    await innen(10_000, 'med kurset for Alma', async () => (await aktivitetsrader(admin, KURS).count()) > 0 && (await aktivitetsrader(admin, FAGMOTE).count()) > 0)
    await filter(admin, 'Medarbeider').selectOption({ label: 'Alle' })
    // «Gjelder datoene»: til og med i dag er verken fagmøtet eller kurset med; onsdagen er kursets dag.
    await oversikt(admin).getByLabel('Gjelder til og med').fill(I_DAG)
    await innen(10_000, 'uten fagmøtet og kurset til og med i dag', async () => (await aktivitetsrader(admin, KURS).count()) === 0 && (await aktivitetsrader(admin, FAGMOTE).count()) === 0)
    await oversikt(admin).getByLabel('Gjelder til og med').fill(ONS)
    await oversikt(admin).getByLabel('Gjelder fra og med').fill(ONS)
    await innen(10_000, 'kurset på onsdagen', async () => (await aktivitetsrader(admin, KURS).count()) > 0)
    await oversikt(admin).getByRole('button', { name: 'Nullstill filtrene' }).click()
    await innen(10_000, 'filtrene nullstilt', async () => (await oversiktsrader(admin).count()) === alle)

    // Historikken for aktiviteten fra raden, og versjonen før endringen tilbake.
    const forrige = await angreNavn(admin)
    await aktivitetsrader(admin, FAGMOTE).first().getByRole('button', { name: `Vis historikk for aktiviteten ${FAGMOTE}` }).click()
    await innen(10_000, 'historikken for fagmøtet', async () => (await radene(admin).count()) > 1)
    krev(await oversikt(admin).isVisible(), 'oversikten ble lukket da historikken åpnet')
    krev((await radene(admin).nth(0).locator('.kalenderhistorikk__endret').innerText()).includes('Beskrivelse er endret.'), 'den nyeste hendelsen er ikke endringen')
    await bilde(admin, 'ah8-historikk-fra-oversikten')
    await radene(admin).nth(1).locator('[data-gjenopprett-versjon]').first().click()
    await innen(5_000, 'forhåndsvisningen', () => forhandsvisning(admin).isVisible())
    await bekreft(admin)
    krev(raden(FAGMOTE) === for_, `fagmøtet står ikke som før endringen: ${raden(FAGMOTE)}`)
    // Begge vinduene er lukket, og gjenopprettingen er ett steg i kalenderens angreliste.
    await innen(10_000, 'angrelista', async () => (await angreNavn(admin)).includes(`Gjenopprettet «${FAGMOTE}»`))
    await bilde(admin, 'ah8-angre-i-kalenderen')
    await angreEtter(admin, forrige)
    await innen(10_000, 'angret', async () => raden(FAGMOTE) === endret)
    return `${alle} endringer i oversikten; fagmøtet ${for_} ← ${endret}`
  })

  await p.punkt('AH9 tilgangen i oversikten: en vaktplanansvarlig ser bare endringene av aktivitetene hun eier', async () => {
    await tilKalenderen(admin)
    await visSomRolle(admin, 'planner', ALMA)
    // Som henne («Vis som» gjelder også kallene): en egen aktivitet.
    opprett({ tittel: VAKTMOTE, start: addDays(I_DAG, 1) })
    await apneOversikt(admin)
    await innen(10_000, 'vaktmøtet i oversikten', () => aktivitetsrader(admin, VAKTMOTE).first().isVisible())
    const titler: string[] = await aktivitetsrader(admin).locator('.kalenderhistorikk__tittel strong').allInnerTexts()
    krev(titler.every((t) => t === VAKTMOTE || t.startsWith(LUNSJ)), `en vaktplanansvarlig ser andres aktiviteter: ${titler.join(', ')}`)
    krev((await oversiktsrader(admin).count()) > titler.length, 'statusene står ikke der for den vaktplanansvarlige')
    await bilde(admin, 'ah9-vaktplanansvarlig')
    await lukkOversikt(admin)
    // Databasen: føringene hun får, er bare for aktivitetene hun eier, og loggen for fagmøtet avvises.
    const tidsrom = json({ kl_fra: new Date(Date.now() - 7 * 86_400_000).toISOString(), kl_til: new Date(Date.now() + 60_000).toISOString() })
    const rotter = somAdmin(`(select coalesce(string_agg(distinct x ->> 'rot', ','), '') from jsonb_array_elements(public.personal_aktivitetsendringer('${sandkasse}', ${tidsrom}) -> 'rader') x)`)
      .split('\n')
      .pop()!
      .split(',')
      .filter(Boolean)
    const egne = lokalSql(s, `select coalesce(string_agg(distinct rot::text, ','), '') from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and (tittel = '${VAKTMOTE}' or tittel like '${LUNSJ}%')`).split(',')
    krev(rotter.length > 0 && rotter.every((r) => egne.includes(r)), `føringene som henne gjelder ${rotter.join(', ')}; hun eier ${egne.join(', ')}`)
    const fagmotet = lokalSql(s, `${QA_ROTTER} and tittel = '${FAGMOTE}'`)
    const logg = kallutfall(`public.personal_aktivitetslogg('${sandkasse}', '${fagmotet}')`)
    krev(['42501', 'P0002'].includes(logg), `loggen for fagmøtet som vaktplanansvarlig: ${logg}`)
    await tilKalenderen(admin)
    await avsluttVisSom(admin)
    return `${titler.length} egne endringer i oversikten, ${rotter.length} aktivitet(er) fra databasen, loggen for fagmøtet ${logg}`
  })

  await p.punkt('AH10 oversikten med aktivitetene på en smal berøringsskjerm i mørkt tema: uten sidelengs rulling, store trykkflater', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    p.side = mobil
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await tilKalenderen(mobil, `#/personal/kalender/dag/${I_DAG}`)
      await apneFiltreOgValg(mobil)
      await mobil.getByRole('button', { name: 'Endringshistorikk', exact: true }).tap()
      await innen(15_000, 'oversikten', async () => (await oversiktsrader(mobil).count()) > 0)
      await filter(mobil, 'Hva').selectOption({ label: 'Aktiviteter' })
      await innen(5_000, 'aktivitetene', async () => (await aktivitetsrader(mobil).count()) > 0 && (await oversiktsrader(mobil).count()) === (await aktivitetsrader(mobil).count()))
      await utenSidelengs(mobil, 'oversikten på mobil')
      const b = await oversikt(mobil).locator('.modallag__panel').boundingBox()
      krev(b && b.x >= 0 && b.x + b.width <= 390.5, `oversikten går utenfor skjermen (${JSON.stringify(b)})`)
      const hoyder: number[] = await aktivitetsrader(mobil)
        .getByRole('button', { name: /^Vis historikk/ })
        .evaluateAll((l: HTMLElement[]) => l.map((el) => el.getBoundingClientRect().height))
      krev(hoyder.length > 0 && hoyder.every((h) => h >= 44), `trykkflatene i oversikten: ${hoyder.map(Math.round).join(', ')}`)
      await aktivitetsrader(mobil).first().scrollIntoViewIfNeeded()
      await bilde(mobil, 'ah10-oversikt-mobil-morkt')
      await aktivitetsrader(mobil, FAGMOTE).first().getByRole('button', { name: /^Vis historikk/ }).tap()
      await innen(10_000, 'historikken', async () => (await radene(mobil).count()) > 0)
      await utenSidelengs(mobil, 'historikken fra oversikten på mobil')
      await bilde(mobil, 'ah10-historikk-fra-oversikten-mobil-morkt')
      await historikk(mobil).getByRole('button', { name: /Lukk/ }).first().tap()
      await innen(5_000, 'tilbake i oversikten', async () => (await historikk(mobil).count()) === 0 && (await oversikt(mobil).isVisible()))
      krev((await filter(mobil, 'Hva').inputValue()) === 'aktivitet', 'filteret ble ikke stående')
      await lukkOversikt(mobil)
      return `trykkflatene ${hoyder.map(Math.round).join(', ')} px`
    } finally {
      p.side = admin
      await mobil.context().close()
    }
  })

  await p.punkt('AH11 en endring mens oversikten står åpen: de eldre endringene som er hentet fram, står, og historikken for en aktivitet blant dem lukkes ikke', async () => {
    // Årsmøtet ble opprettet for hundre døgn siden: oversikten henter 92 døgn om gangen, så endringen kommer med de eldre.
    opprett({ tittel: ARSMOTE, start: addDays(I_DAG, 2) })
    utenVern(`update personal.aktivitetslogg set tid = tid - interval '100 days' where fagmiljo_id = '${sandkasse}' and rot in (${QA_ROTTER} and tittel = '${ARSMOTE}')`)
    eldre()
    await apneOversikt(admin)
    const eldreKnapp = oversikt(admin).getByRole('button', { name: 'Vis eldre endringer' })
    await oversikt(admin).getByLabel('Utført fra og med').fill(addDays(I_DAG, -200))
    await innen(15_000, 'de nyeste endringene, med flere å hente', async () => (await eldreKnapp.isVisible()) && (await oversiktsrader(admin).count()) > 0)
    krev((await aktivitetsrader(admin, ARSMOTE).count()) === 0, 'årsmøtet står blant de nyeste endringene')
    await eldreKnapp.click()
    await innen(15_000, 'årsmøtet blant de eldre endringene', async () => (await aktivitetsrader(admin, ARSMOTE).count()) === 1)
    const fagmoter = await aktivitetsrader(admin, FAGMOTE).count()
    await aktivitetsrader(admin, ARSMOTE).getByRole('button', { name: `Vis historikk for aktiviteten ${ARSMOTE}` }).click()
    await innen(10_000, 'historikken for årsmøtet', async () => (await radene(admin).count()) === 1)

    // Noen endrer fagmøtet imens: dørklokken ringer, og lista hentes på nytt like langt tilbake.
    const [fra, til] = raden(FAGMOTE).split('|')
    endre(FAGMOTE, { ...UKENTLIG, fra: Number(fra), til: Number(til), beskrivelse: 'Rom 7.' })
    await innen(20_000, 'den nye endringen av fagmøtet i oversikten', async () => (await aktivitetsrader(admin, FAGMOTE).count()) === fagmoter + 1)
    krev((await aktivitetsrader(admin, ARSMOTE).count()) === 1, 'de eldre endringene forsvant da lista ble hentet på nytt')
    krev((await historikk(admin).isVisible()) && (await radene(admin).count()) === 1, 'historikken for årsmøtet ble lukket da lista ble hentet på nytt')
    await bilde(admin, 'ah11-historikken-staar')
    await admin.keyboard.press('Escape')
    await innen(5_000, 'tilbake i oversikten', async () => (await historikk(admin).count()) === 0 && (await oversikt(admin).isVisible()))
    // Historikken åpner seg ikke igjen av seg selv, og «Vis eldre endringer» står der den sto.
    krev(await eldreKnapp.isVisible(), '«Vis eldre endringer» forsvant')
    const antall = await oversiktsrader(admin).count()
    await lukkOversikt(admin)
    return `${antall} endringer i oversikten etter den nye, årsmøtet blant dem`
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
