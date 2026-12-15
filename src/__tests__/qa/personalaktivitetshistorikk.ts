/**
 * Nettleserkontrollen av historikken og gjenopprettingen for de felles
 * aktivitetene (#957 del 2, docs/personal-aktiviteter.md §15; A-AKT-HI-01–08)
 * i det lokale testmiljøet (docs/qa-testmiljo.md), med bare syntetiske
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
 *   uten sidelengs rulling, knappene minst 44 px.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), loggen for
 * dem og cellene den rører, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=AH2] npx vite-node src/__tests__/qa/personalaktivitetshistorikk.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { kortDato } from '@delt/personal/forlop'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, kalenderhjelp, kjorMigrasjon, krev, logg, qapunkter, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, id, statusI, tilKalenderen, visSomKollega, avsluttVisSom, angreNavn, angreEtter } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
/** Den andre forekomsten av fagmøtet, som slettes og gjenopprettes. */
const TIR2 = addDays(TIR, 7)
const ONS = addDays(TIR, 1)
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'
const FAGMOTE = 'QA Fagmøte'
const KURS = 'QA Kurs'
const LUNSJ = 'QA Lunsj'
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
const UKENTLIG = { tittel: FAGMOTE, start: TIR, fra: 9 * 60, til: 10 * 60, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall: 6 } } }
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

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
