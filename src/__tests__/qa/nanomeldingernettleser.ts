/**
 * Nettleserkontrollen av nanomeldingene på forsiden (docs/nanomeldinger.md)
 * i det lokale testmiljøet, med Supabase Realtime. Aldri mot produksjonen:
 * `brukerside()` og `lokalSql()` finnes bare lokalt.
 *
 * Syntetiske medlemmer i to fagmiljøer (det ene med et langt navn), og
 * syntetiske samtaler: en kort i fagmiljøet og en lang i hele Nanomol. Ada
 * bruker appen på PC og Bo på mobil; de andre skriver rett til databasen.
 * Hvert punkt prøves for seg; et punkt som feiler, stopper ikke de neste.
 * Skjermbildene skrives til `QA_SKJERMBILDER` når den er satt.
 *
 *   npx vite-node src/__tests__/qa/nanomeldingernettleser.ts
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
import { PASIENTREGEL } from '@delt/pasientopplysninger'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { lagNanoapi } from '../../nanomeldinger/kall'
import type { Formatspenn } from '../../nanomeldinger/modell'
import { syntetiskPersonnummer } from '../hjelp/syntetiskPersonnummer'
import { innen, klient, krev, lagKontroll, menyenSynes, rullTilToppen, vent, type Side } from './kontroll'
import { BRUKERNAVN, lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase, type Status } from './lokalmiljo'
import { apneTestmiljo } from './testmiljo'

const GRUNN = 'Lokal kjøring: nanomeldingene (syntetisk)'
const KF = 'OUS Klinisk farmakologi'
/** Et langt navn, så fanen, skrivefeltet og tilhørigheten prøves med det. */
const NORD = { nokkel: 'qa-nano-nord', navn: 'Syntetisk avdeling for laboratoriemedisin og klinisk farmakologi i Nord' }
const NASJONAL = 'Hele Nanomol'

interface Person {
  brukernavn: string
  navn: [string, string]
  fagmiljo: 'kf' | 'nord'
}
const PERSONER = {
  ada: { brukernavn: 'qa-nano-ada', navn: ['Ada', 'Testesen'], fagmiljo: 'kf' },
  bo: { brukernavn: 'qa-nano-bo', navn: ['Bo', 'Prøvesen'], fagmiljo: 'kf' },
  kari: { brukernavn: 'qa-nano-kari', navn: ['Kari', 'Nordmann'], fagmiljo: 'kf' },
  olah: { brukernavn: 'qa-nano-olah', navn: ['Ola', 'Hansen'], fagmiljo: 'kf' },
  olan: { brukernavn: 'qa-nano-olan', navn: ['Ola', 'Nilsen'], fagmiljo: 'kf' },
  siv: { brukernavn: 'qa-nano-siv', navn: ['Siv', 'Fjellheim'], fagmiljo: 'nord' },
  maja: { brukernavn: 'qa-nano-maja', navn: ['Maja', 'Bergström-Halvorsen'], fagmiljo: 'nord' },
} as const satisfies Record<string, Person>
type Hvem = keyof typeof PERSONER

const k = lagKontroll('nanomeldinger i nettleseren')
const sql = (s: Status, q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
const verdi = (s: Status, q: string) =>
  lokalSql(s, q)
    .split('\n')
    .find((l) => l.trim() !== '') ?? ''
const sitat = (t: string) => t.replaceAll("'", "''")

/** Fagmiljøet med det lange navnet: åpent for medlemmene, ikke testmiljø, med testadministratoren som lokal administrator. */
function sikreNord(s: Status): string {
  const finnes = verdi(s, `select id from public.fagmiljoer where nokkel = '${NORD.nokkel}'`)
  if (finnes) return finnes
  const admin = verdi(s, `select id from public.profiles where username = '${BRUKERNAVN}'`)
  return lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${startportSql(NORD.nokkel)}
     with f as (insert into public.fagmiljoer (nokkel, navn, apent_for_medlemmer) values ('${NORD.nokkel}', '${NORD.navn}', true) returning id),
          m as (insert into public.medlemskap (bruker_id, fagmiljo_id) select '${admin}', id from f),
          a as (insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) select '${admin}', id from f)
     select id from f; commit;`,
  )
    .split('\n')
    .find((l) => /^[0-9a-f-]{36}$/.test(l))!
}

/** Kontoen med fagmiljøet som eneste, primære og aktive medlemskap. */
function sikreMedlemskap(s: Status, fagmiljo: string, bruker: string) {
  sql(
    s,
    `update public.medlemskap set primaer = false where bruker_id = '${bruker}' and fagmiljo_id <> '${fagmiljo}';
     update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${bruker}' and fagmiljo_id <> '${fagmiljo}' and status <> 'deaktivert';
     insert into public.medlemskap (bruker_id, fagmiljo_id, primaer) select '${bruker}', '${fagmiljo}', true
       where not exists (select 1 from public.medlemskap where bruker_id = '${bruker}' and fagmiljo_id = '${fagmiljo}' and status = 'aktiv');
     update public.medlemskap set primaer = true where bruker_id = '${bruker}' and fagmiljo_id = '${fagmiljo}' and status = 'aktiv'`,
  )
}

// --- Oppsettet -----------------------------------------------------------------

const s = await startLokalDatabase()
await sikreAdministrator(s)
const passord = Object.fromEntries(Object.keys(PERSONER).map((h) => [h, randomBytes(18).toString('base64url')])) as Record<Hvem, string>
const id = {} as Record<Hvem, string>
for (const [hvem, p] of Object.entries(PERSONER) as [Hvem, Person][]) id[hvem] = await sikreTestkonto(s, p.brukernavn, passord[hvem], p.navn)
const fagmiljo = { kf: verdi(s, `select id from public.fagmiljoer where standard`), nord: sikreNord(s) }
for (const [hvem, p] of Object.entries(PERSONER) as [Hvem, Person][]) sikreMedlemskap(s, fagmiljo[p.fagmiljo], id[hvem])

// Samtalene begynner tomme: bare den lokale databasen, bare syntetiske meldinger.
sql(s, 'delete from public.nanomeldinger; delete from public.nanolest')

const klienter = {} as Record<Hvem, SupabaseClient>
for (const hvem of ['ada', 'bo', 'kari', 'siv'] as const) klienter[hvem] = await klient(s, PERSONER[hvem].brukernavn, passord[hvem])
const api = (hvem: Hvem) => lagNanoapi(() => klienter[hvem])
// Åpningen lager samtalen i fagmiljøet når den ikke finnes.
const apnet = { ada: await api('ada').apne(), siv: await api('siv').apne() }
const samtale = { lokal: apnet.ada.lokal!.samtale, nasjonal: apnet.ada.nasjonal.samtale, nord: apnet.siv.lokal!.samtale }

/**
 * En syntetisk melding rett i den lokale databasen, `minutter` gammel, så
 * samtalene kan ha meldinger fra flere dager. Gir ID-en.
 */
function saMelding(hvor: keyof typeof samtale, hvem: Hvem, tekst: string, minutter: number, valg: { format?: Formatspenn[]; svarTil?: string } = {}): string {
  return verdi(
    s,
    `with c as (update public.nanosamtaler set siste_nr = siste_nr + 1, siste_endring = siste_endring + 1, endret_kl = now() where id = '${samtale[hvor]}' returning siste_nr, siste_endring)
     insert into public.nanomeldinger (samtale_id, nr, forfatter_id, fagmiljo_id, klient_id, tekst, format, svar_til, skrevet_kl, endring)
     select '${samtale[hvor]}', c.siste_nr, '${id[hvem]}', '${fagmiljo[PERSONER[hvem].fagmiljo]}', gen_random_uuid(), '${sitat(tekst)}',
            '${sitat(JSON.stringify(valg.format ?? []))}'::jsonb, ${valg.svarTil ? `'${valg.svarTil}'` : 'null'}, now() - make_interval(mins => ${minutter}), c.siste_endring
     from c returning id`,
  )
}
/** Alt til og med `nr` er lest av `hvem`. */
const settLest = (hvor: keyof typeof samtale, hvem: Hvem, nr: number) =>
  sql(
    s,
    `insert into public.nanolest (samtale_id, bruker_id, lest) values ('${samtale[hvor]}', '${id[hvem]}', int8multirange(int8range(1, ${nr + 1})))
     on conflict (samtale_id, bruker_id) do update set lest = excluded.lest`,
  )
const sisteNr = (hvor: keyof typeof samtale) => Number(verdi(s, `select siste_nr from public.nanosamtaler where id = '${samtale[hvor]}'`))
const DAG = 24 * 60

// --- Det appen viser ---------------------------------------------------------------

const panel = (side: Side) => side.locator('.nanopanel')
const nano = (side: Side) => side.locator('.nano').last()
const fane = (side: Side, navn: string) => nano(side).getByRole('tab', { name: new RegExp(`^${navn}`) })
const felt = (side: Side, til: string) => nano(side).getByLabel(`Melding til ${til}`, { exact: true })
/** Meldingen med teksten (ikke et svar som siterer den). */
const rad = (side: Side, tekst: string) =>
  nano(side)
    .locator('.nanomelding')
    .filter({ has: side.locator('.nanomelding__tekst', { hasText: tekst }) })
    .last()
const tekster = (side: Side): Promise<string[]> => nano(side).locator('.nanomelding__tekst').evaluateAll((el: Element[]) => el.map((e) => (e.textContent ?? '').replace(/\s*redigert$/, '').trim()))
/** Tallet på uleste i fanen, lest i ett grep: merket kan bli borte mellom to spørsmål til siden. */
const fanetall = (side: Side, navn: string): Promise<number> =>
  fane(side, navn).evaluate((el: HTMLElement) => Number((el.querySelector('.nanofane__uleste > span[aria-hidden]')?.textContent ?? '0').replace('+', '')))
const logg = (side: Side) => nano(side).locator('.nanologg')
const vedBunnen = (side: Side): Promise<boolean> => logg(side).evaluate((el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 8)
/** Meldingen står i bildet i lista. */
const iBildet = (side: Side, tekst: string): Promise<boolean> =>
  rad(side, tekst).evaluate((el: HTMLElement) => {
    const l = el.closest('.nanologg')!.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return r.top >= l.top - 1 && r.bottom <= l.bottom + 1
  })
async function skriv(side: Side, til: string, tekst: string, send = true) {
  await felt(side, til).click()
  await side.keyboard.type(tekst)
  if (send) await side.keyboard.press('Enter')
}
const utenSideveis = (side: Side): Promise<boolean> => side.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

// --- De syntetiske samtalene -----------------------------------------------------------

/** En rolig hverdagssamtale i fagmiljøet, over fem dager, med svar, formatering og lenke. */
function saLokalSamtale(verktoyadresse: string): { sporsmal: string } {
  saMelding('lokal', 'kari', 'God morgen! Kaffemaskinen på pauserommet virker igjen ☕', 5 * DAG + 200)
  saMelding('lokal', 'olah', 'Endelig 🎉', 5 * DAG + 195)
  saMelding('lokal', 'olan', 'Fagmøtet på torsdag er flyttet til rom 3 kl. 12.', 3 * DAG + 90, { format: [{ t: 'f', fra: 35, til: 40 }] })
  saMelding('lokal', 'olan', 'Ta med matpakke, det blir lunsjmøte.', 3 * DAG + 89)
  const sporsmal = saMelding('lokal', 'bo', 'Er det noen som har erfaring med den nye metoden for lamotrigin?', DAG + 300)
  saMelding('lokal', 'kari', 'Vi satte den opp i forrige uke. Det gikk fint, men husk at kalibratorene har ny lot.', DAG + 280, { svarTil: sporsmal })
  saMelding('lokal', 'ada', 'Takk, det var nyttig å vite!', DAG + 270)
  saMelding('lokal', 'olah', `Tips til den som skal på poliklinikken: ${verktoyadresse}`, 200)
  saMelding('lokal', 'kari', 'Noen som blir med ut og går en runde i lunsjen?', 40)
  saMelding('lokal', 'bo', 'Jeg blir med!', 35)
  return { sporsmal }
}

/** Mange meldinger i hele Nanomol, fra begge fagmiljøene, over seks dager. */
function saNasjonalSamtale(antall: number) {
  const hvem: Hvem[] = ['siv', 'kari', 'maja', 'olah', 'bo', 'siv', 'olan', 'maja']
  const replikker = [
    'Hei fra oss i nord! Vi starter med de nye analysene neste måned.',
    'Så bra! Si fra hvis dere vil se hvordan vi har satt opp kontrollene.',
    'Gjerne, vi tar kontakt etter jul.',
    'Noen som skal på vårmøtet i Trondheim?',
    'Vi kommer tre stykker herfra.',
    'Da ses vi der 😊',
    'Husk fristen for sammendrag, den er 15. januar.',
    'Takk for påminnelsen!',
  ]
  for (let i = 0; i < antall; i++) {
    const alder = Math.round(6 * DAG - (i * (6 * DAG - 30)) / antall)
    saMelding('nasjonal', hvem[i % hvem.length]!, i < replikker.length ? replikker[i]! : `${replikker[i % replikker.length]!.replace(/[.!?😊]+$/u, '')} (syntetisk melding ${i + 1})`, alder)
  }
}

// --- Kjøringen ---------------------------------------------------------------------------

const miljo = await apneTestmiljo()
try {
  const verktoyadresse = `${miljo.url}/#/verktoy/bytte-antidepressiv`
  const { sporsmal } = saLokalSamtale(verktoyadresse)
  const lokaleFraFor = sisteNr('lokal')
  settLest('lokal', 'ada', lokaleFraFor)
  settLest('lokal', 'bo', lokaleFraFor)
  const NASJONALE = 150
  const ULESTE = 12
  saNasjonalSamtale(NASJONALE)
  // Løpenumrene fortsetter der en tidligere kjøring slapp.
  settLest('nasjonal', 'ada', sisteNr('nasjonal') - ULESTE)
  settLest('nasjonal', 'bo', sisteNr('nasjonal'))

  const ada = k.paa(await miljo.brukerside(PERSONER.ada.brukernavn, passord.ada, { viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 2 }))
  const bo = await miljo.brukerside(PERSONER.bo.brukernavn, passord.bo, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  for (const side of [ada, bo]) {
    await side.goto(`${miljo.url}/#/`)
    await felt(side, KF).waitFor({ timeout: 30_000 })
  }

  await k.punkt('NM1 panelet står på forsiden, med fagmiljøets samtale og de nyeste meldingene', async () => {
    // Panelene står i to kolonner (#978): Nanomeldinger øverst eller nest øverst i sin.
    const kolonne: string[] = await ada
      .locator('.forside__kolonne:has([data-dnd-id="nanomeldinger"]) > [data-dnd-id]')
      .evaluateAll((el: Element[]) => el.map((e) => e.getAttribute('data-dnd-id') ?? ''))
    krev(kolonne.indexOf('nanomeldinger') >= 0 && kolonne.indexOf('nanomeldinger') <= 1, `panelet står høyt i kolonnen (${kolonne.join(', ')})`)
    krev((await fane(ada, KF).getAttribute('aria-selected')) === 'true', 'fagmiljøets fane er valgt først')
    krev((await nano(ada).locator('.nanofelt__plassholder').innerText()) === `Skriv til ${KF} …`, 'det tomme feltet sier hvem meldingen går til')
    krev((await nano(ada).locator('.nanoskriving__synlig').innerText()) === `Synlig for ${KF} i sju dager.`, 'det står at meldingene forsvinner etter sju dager')
    krev(await vedBunnen(ada), 'samtalen åpner ved de nyeste meldingene')
    krev(await iBildet(ada, 'Jeg blir med!'), 'den nyeste meldingen står i bildet')
    const hoyde: number = await logg(ada).evaluate((el: HTMLElement) => el.clientHeight)
    krev(hoyde >= 200 && hoyde <= 420, `meldingslista har en moderat høyde (${hoyde} px)`)
    krev(await ada.evaluate(() => !document.activeElement?.closest('.nanopanel')), 'panelet tar ikke fokus fra forsiden')
    // Korte navn i fagmiljøet: fornavnet, og forbokstaven i etternavnet når to har det samme.
    const navn: string[] = await nano(ada).locator('.nanomelding__navn').allInnerTexts()
    krev(navn.includes('Kari') && navn.includes('Ola H') && navn.includes('Ola N') && navn.includes('Du'), `korte navn (${[...new Set(navn)].join(', ')})`)
    krev((await nano(ada).locator('.nanomelding__fagmiljo').count()) === 0, 'fagmiljøet står ikke ved navnene i fagmiljøets egen samtale')
    krev((await rad(ada, 'Tips til den som skal').locator('a[data-intern]').innerText()).includes('Bytte antidepressiv'), 'en lenke til Nanomol står med navnet på verktøyet')
    krev((await rad(ada, 'Fagmøtet på torsdag').locator('strong').innerText()) === 'rom 3', 'fet skrift vises')
    await k.bilde(ada, 'pc-forside', true)
    await panel(ada).screenshot({ path: process.env.QA_SKJERMBILDER ? `${process.env.QA_SKJERMBILDER}/pc-panel-fagmiljo.png` : undefined })
  })

  await k.punkt('NM2 hele Nanomol har sin egen teller, hele navn og fagmiljø, og går til de uleste', async () => {
    krev((await fanetall(ada, NASJONAL)) === ULESTE, `fanen viser ${ULESTE} uleste mens den andre er valgt`)
    krev((await fanetall(ada, KF)) === 0, 'tallet skjules når ingenting er ulest')
    await fane(ada, NASJONAL).click()
    await felt(ada, 'hele Nanomol').waitFor()
    krev((await nano(ada).locator('.nanofelt__plassholder').innerText()) === 'Skriv til hele Nanomol …', 'det tomme feltet sier hele Nanomol')
    krev((await nano(ada).locator('.nanoskriving__synlig').innerText()) === 'Synlig for alle i Nanomol i sju dager.', 'linjen under sier hvem som ser meldingen')
    krev(await vedBunnen(ada), 'samtalen åpner ved de nyeste')
    const hode = await nano(ada).locator('.nanomelding__hode', { hasText: 'Maja Bergström-Halvorsen' }).first().innerText()
    krev(hode.includes(NORD.navn), `hele navnet og fagmiljøet står ved meldingen («${hode.replace(/\s+/g, ' ')}»)`)
    await k.bilde(ada, 'pc-hele-nanomol')
    const opp = nano(ada).locator('.nanohopp--opp')
    await innen(5_000, 'knappen til de uleste', async () => (await opp.count()) === 1)
    const over = Number((await opp.innerText()).replace(/\D/g, ''))
    krev(over > 0 && over <= ULESTE, `«↑ ${over} uleste» for dem over bildet`)
    await opp.click()
    const skille = nano(ada).locator('.nanologg__nye')
    await innen(5_000, 'skillet «Nye meldinger» i bildet', async () =>
      skille.evaluate((el: HTMLElement) => {
        const l = el.closest('.nanologg')!.getBoundingClientRect()
        const r = el.getBoundingClientRect()
        return r.top >= l.top - 2 && r.top < l.top + l.height / 2
      }),
    )
    await panel(ada).screenshot({ path: process.env.QA_SKJERMBILDER ? `${process.env.QA_SKJERMBILDER}/pc-panel-uleste.png` : undefined })
  })

  await k.punkt('NM3 en melding er lest først når den har stått i bildet, og fanene teller hver for seg', async () => {
    // De øverste uleste står i bildet nå; de nederste gjør det ikke.
    await innen(5_000, 'tallet går ned når meldingene er sett', async () => (await fanetall(ada, NASJONAL)) < ULESTE)
    const igjen = await fanetall(ada, NASJONAL)
    krev(igjen > 0, `de som ikke har stått i bildet, er fortsatt uleste (${igjen})`)
    await api('kari').send(samtale.lokal, { klientId: crypto.randomUUID(), tekst: 'Syntetisk: noen som har en lader til overs?', format: [], svarTil: null })
    await innen(10_000, 'fagmiljøets fane teller den nye meldingen mens den andre er valgt', async () => (await fanetall(ada, KF)) === 1)
    await vent(2_500)
    krev((await fanetall(ada, KF)) === 1, 'en melding i fanen som ikke vises, blir ikke lest')
    // Leseren ruller seg nedover: hver melding er lest når den har stått i bildet en liten stund.
    await innen(30_000, 'alt i hele Nanomol er lest når det har stått i bildet', async () => {
      await logg(ada).evaluate((el: HTMLElement) => el.scrollBy({ top: el.clientHeight * 0.6 }))
      await vent(1_100)
      return (await fanetall(ada, NASJONAL)) === 0 && (await vedBunnen(ada))
    }, 50)
    await fane(ada, KF).click()
    await innen(8_000, 'meldingen i fagmiljøet er lest når den vises', async () => (await fanetall(ada, KF)) === 0)
    // Lesingen følger brukeren, ikke nettleseren.
    await innen(10_000, 'lesingen er lagret på kontoen', async () => {
      const uleste = await api('ada').apne()
      return uleste.nasjonal.uleste_antall === 0 && uleste.lokal!.uleste_antall === 0
    })
  })

  await k.punkt('NM4 Enter sender, og meldingen kommer hos de andre med en gang', async () => {
    await skriv(ada, KF, 'Syntetisk hei fra Ada')
    const tid = await innen(10_000, 'Adas melding hos Bo uten omlasting', async () => (await tekster(bo)).includes('Syntetisk hei fra Ada'))
    krev((await felt(ada, KF).innerText()).trim() === '', 'skrivefeltet er tømt')
    krev(await felt(ada, KF).evaluate((el: HTMLElement) => el === document.activeElement), 'fokus står i skrivefeltet')
    krev((await rad(ada, 'Syntetisk hei fra Ada').getAttribute('data-egen')) !== null, 'egen melding står i samme kolonne som de andre')
    krev((await rad(bo, 'Syntetisk hei fra Ada').locator('.nanomelding__navn').innerText()) === 'Ada', 'Bo ser fornavnet')
    krev((await fanetall(ada, KF)) === 0, 'egne meldinger er aldri uleste')
    return `Ada → Bo ${tid} ms`
  })

  await k.punkt('NM5 utkastene står hver for seg og overlever fanebytte og navigering', async () => {
    await skriv(ada, KF, 'Syntetisk utkast til fagmiljøet', false)
    await fane(ada, NASJONAL).click()
    krev((await felt(ada, 'hele Nanomol').innerText()).trim() === '', 'utkastet til fagmiljøet følger ikke med til hele Nanomol')
    await skriv(ada, 'hele Nanomol', 'Syntetisk utkast til alle', false)
    await fane(ada, KF).click()
    krev((await felt(ada, KF).innerText()).trim() === 'Syntetisk utkast til fagmiljøet', 'utkastet til fagmiljøet står')
    await ada.goto(`${miljo.url}/#/stoffregister`)
    await ada.goto(`${miljo.url}/#/`)
    await felt(ada, KF).waitFor()
    krev((await felt(ada, KF).innerText()).trim() === 'Syntetisk utkast til fagmiljøet', 'utkastet står etter navigering, og fagmiljøets fane er fortsatt valgt')
    await fane(ada, NASJONAL).click()
    krev((await felt(ada, 'hele Nanomol').innerText()).trim() === 'Syntetisk utkast til alle', 'utkastet til hele Nanomol står')
    await ada.goto(`${miljo.url}/#/stoffregister`)
    await ada.goto(`${miljo.url}/#/`)
    await felt(ada, 'hele Nanomol').waitFor()
    krev((await fane(ada, NASJONAL).getAttribute('aria-selected')) === 'true', 'den sist valgte fanen står etter navigering')
    for (const til of ['hele Nanomol', KF]) {
      await fane(ada, til === KF ? KF : NASJONAL).click()
      await felt(ada, til).click()
      await ada.keyboard.press('Control+A')
      await ada.keyboard.press('Backspace')
    }
  })

  await k.punkt('NM6 skrivingen: én linje, grense, innliming og formatering ved markering', async () => {
    const f = felt(ada, KF)
    await f.click()
    await ada.evaluate(() => navigator.clipboard.writeText('Syntetisk linje én\nlinje to\r\n\tlinje tre'))
    await ada.keyboard.press('Control+V')
    krev((await f.innerText()).trim() === 'Syntetisk linje én linje to linje tre', `linjeskift som limes inn, blir mellomrom («${(await f.innerText()).trim()}»)`)
    await ada.keyboard.press('Shift+Enter')
    krev((await f.locator('p').count()) === 1 && (await f.locator('br:not(.ProseMirror-trailingBreak)').count()) === 0, 'Shift+Enter gir ikke linjeskift')
    krev((await nano(ada).locator('.nanoskriving__teller').innerText()).trim() === '', 'telleren vises ikke langt fra grensen')
    krev((await nano(ada).getByRole('toolbar', { name: 'Formatering' }).count()) === 0, 'ingen formateringslinje uten markert tekst')
    await ada.keyboard.press('Control+A')
    await ada.keyboard.press('Backspace')
    await ada.keyboard.type('Syntetisk viktig beskjed med lenke')
    // «viktig» markeres med tastaturet, og gjøres fet fra linjen som kommer.
    await ada.keyboard.press('Home')
    for (let i = 0; i < 10; i++) await ada.keyboard.press('ArrowRight')
    for (let i = 0; i < 6; i++) await ada.keyboard.press('Shift+ArrowRight')
    const linje = ada.getByRole('toolbar', { name: 'Formatering' })
    await linje.waitFor({ timeout: 5_000 })
    await k.bilde(ada, 'pc-formatering')
    await linje.getByRole('button', { name: 'Fet' }).click()
    // «lenke» får en adresse.
    await ada.keyboard.press('End')
    for (let i = 0; i < 5; i++) await ada.keyboard.press('Shift+ArrowLeft')
    await linje.getByRole('button', { name: 'Lenke' }).click()
    await linje.getByLabel('Adressen lenken går til').fill('javascript:alert(1)')
    await linje.getByRole('button', { name: 'Bruk' }).click()
    krev((await linje.getByRole('alert').innerText()) === 'Adressen kan ikke brukes.', 'en adresse som ikke er en nettadresse, avvises')
    await linje.getByLabel('Adressen lenken går til').fill('example.org/syntetisk')
    await linje.getByRole('button', { name: 'Bruk' }).click()
    await f.click()
    await ada.keyboard.press('End')
    await ada.keyboard.press('Enter')
    await innen(10_000, 'den formaterte meldingen hos Bo', async () => (await tekster(bo)).includes('Syntetisk viktig beskjed med lenke'))
    const hosBo = rad(bo, 'Syntetisk viktig beskjed med lenke')
    krev((await hosBo.locator('strong').innerText()) === 'viktig', 'fet skrift kommer fram')
    const lenke = hosBo.locator('a.nanotekst__lenke')
    krev((await lenke.getAttribute('href')) === 'https://example.org/syntetisk' && (await lenke.getAttribute('target')) === '_blank', 'lenken går til adressen, i en ny fane')
    krev(((await lenke.getAttribute('rel')) ?? '').includes('noopener'), 'lenken har noopener')
    // Grensen: telleren kommer nær den, og for lang tekst sendes ikke.
    await f.click()
    await ada.evaluate((t: string) => navigator.clipboard.writeText(t), 'a'.repeat(270))
    await ada.keyboard.press('Control+V')
    krev(/10/.test(await nano(ada).locator('.nanoskriving__teller').innerText()), 'telleren viser hvor mange tegn som er igjen nær grensen')
    await ada.keyboard.type('b'.repeat(15))
    krev(await nano(ada).locator('.nanosend').isDisabled(), 'en for lang melding kan ikke sendes')
    await k.bilde(ada, 'pc-for-lang')
    await ada.keyboard.press('Enter')
    await vent(500)
    krev(!(await tekster(ada)).some((t) => t.startsWith('aaaa')), 'Enter sender ikke en for lang melding')
    await ada.keyboard.press('Control+A')
    await ada.keyboard.press('Backspace')
  })

  await k.punkt('NM7 reaksjoner: ett trykk gir, ett til tar bort, og alle ser dem med en gang', async () => {
    const hosAda = rad(ada, 'Jeg blir med!')
    krev((await hosAda.locator('.meldingshandlinger').count()) === 0, 'ingen fast rad med knapper ved meldingen')
    // Helt øverst i lista: menyen står likevel der den synes (#990).
    await rullTilToppen(hosAda)
    await hosAda.hover()
    await hosAda.locator('.meldingshandlinger').waitFor({ timeout: 5_000 })
    await menyenSynes(hosAda)
    await hosAda.getByRole('button', { name: 'Reager med 👍' }).click()
    const brikke = hosAda.locator('.reaksjon', { hasText: '👍' })
    await innen(5_000, 'reaksjonen står ved meldingen', async () => (await brikke.getAttribute('aria-pressed')) === 'true')
    const hosBo = rad(bo, 'Jeg blir med!').locator('.reaksjon', { hasText: '👍' })
    const ulesteFor = (await api('bo').apne()).lokal!.uleste_antall
    await innen(10_000, 'Bo ser reaksjonen uten omlasting', async () => (await hosBo.count()) === 1)
    // Lesingen skrives litt etter at en melding er sett, så Bo kan ha lest en til imens: tallet skal ikke øke.
    const ulesteEtter = (await api('bo').apne()).lokal!.uleste_antall
    krev(ulesteEtter <= ulesteFor, `en reaksjon gjør ikke meldingen ulest (${ulesteFor} → ${ulesteEtter} uleste)`)
    await hosBo.tap()
    await innen(10_000, 'Ada ser at to har reagert', async () => (await brikke.locator('.reaksjon__antall').innerText()) === '2')
    krev(((await brikke.getAttribute('aria-label')) ?? '').includes('Du og Bo Prøvesen'), `navnene på dem som har reagert (${await brikke.getAttribute('aria-label')})`)
    await brikke.hover()
    await innen(3_000, 'navnene vises når pekeren står over', async () => (await ada.locator('.tipsboble__innhold', { hasText: 'Du og Bo Prøvesen' }).count()) > 0)
    await k.bilde(ada, 'pc-reaksjoner')
    await brikke.click()
    await innen(5_000, 'et trykk til tar bort reaksjonen', async () => (await brikke.getAttribute('aria-pressed')) === 'false' && (await brikke.locator('.reaksjon__antall').innerText()) === '1')
  })

  let svaret = ''
  await k.punkt('NM8 svar på en bestemt melding, med sitat som går til originalen', async () => {
    const original = rad(ada, 'Noen som blir med ut og går')
    await original.hover()
    await original.getByRole('button', { name: 'Svar', exact: true }).click()
    const over = nano(ada).locator('.svarlinje')
    krev((await over.innerText()).includes('Kari') && (await over.innerText()).includes('Noen som blir med ut'), 'det står hva det svares på mens man skriver')
    await over.getByRole('button', { name: 'Avbryt svaret' }).click()
    krev((await over.count()) === 0, 'svaret kan avbrytes')
    await original.hover()
    await original.getByRole('button', { name: 'Svar', exact: true }).click()
    krev(await felt(ada, KF).evaluate((el: HTMLElement) => el === document.activeElement), '«Svar» setter markøren i skrivefeltet med en gang')
    await ada.keyboard.type('Syntetisk: jeg kommer også')
    await k.bilde(ada, 'pc-svarer')
    await ada.keyboard.press('Enter')
    svaret = 'Syntetisk: jeg kommer også'
    const sitatet = rad(ada, svaret).locator('.svarhenvisning')
    await innen(10_000, 'svaret står i den vanlige strømmen med et lite sitat', async () => (await sitatet.count()) === 1)
    krev((await sitatet.innerText()).replace(/\s+/g, ' ').includes('Kari'), 'sitatet har navnet')
    await logg(ada).evaluate((el: HTMLElement) => el.scrollTo({ top: 0 }))
    await rad(ada, svaret).locator('.svarhenvisning').click()
    await innen(5_000, 'et trykk på sitatet går til originalen og fremhever den', async () => (await original.getAttribute('data-uthevet')) !== null)
    await innen(10_000, 'svaret med sitatet hos Bo', async () => (await rad(bo, svaret).locator('.svarhenvisning').count()) === 1)
  })

  await k.punkt('NM9 endre gir «redigert» og nytt sitat; sletting tar meldingen og sitatet helt bort', async () => {
    await api('bo').send(samtale.lokal, { klientId: crypto.randomUUID(), tekst: 'Syntetisk: fint, da blir vi fire', format: [], svarTil: (await api('bo').apne()).lokal!.meldinger.find((m) => m.tekst === svaret)!.id })
    await innen(10_000, 'Bos svar hos Ada', async () => (await tekster(ada)).includes('Syntetisk: fint, da blir vi fire'))
    const egen = rad(ada, svaret)
    await egen.hover()
    await egen.getByRole('button', { name: 'Rediger' }).click()
    const f = nano(ada).getByLabel('Meldingen som endres', { exact: true })
    await f.waitFor()
    krev((await f.innerText()).trim() === svaret, 'meldingen står i feltet når den endres')
    await ada.keyboard.press('End')
    await ada.keyboard.type(' etter møtet')
    await ada.keyboard.press('Enter')
    const endret = `${svaret} etter møtet`
    await innen(10_000, 'Bo ser den endrede meldingen merket «redigert»', async () => (await rad(bo, endret).locator('.nanomelding__redigert').count()) === 1)
    await innen(10_000, 'sitatet i svaret viser den nye teksten', async () => (await rad(ada, 'Syntetisk: fint, da blir vi fire').locator('.svarhenvisning__tekst').innerText()).includes('etter møtet'))
    krev((await felt(ada, KF).innerText()).trim() === '', 'feltet er tomt igjen etter endringen')
    await k.bilde(ada, 'pc-redigert')
    const min = rad(ada, endret)
    await min.hover()
    await min.getByRole('button', { name: 'Slett', exact: true }).click()
    await min.getByRole('group', { name: 'Slette meldingen?' }).getByRole('button', { name: 'Slett' }).click()
    await innen(10_000, 'meldingen er helt borte hos begge', async () => !(await tekster(ada)).includes(endret) && !(await tekster(bo)).includes(endret))
    for (const side of [ada, bo]) {
      krev((await rad(side, 'Syntetisk: fint, da blir vi fire').locator('.svarhenvisning').count()) === 0, 'svaret står igjen uten sitat')
    }
    // Andres meldinger kan en vanlig bruker ikke fjerne.
    const andres = rad(ada, 'Syntetisk: fint, da blir vi fire')
    await andres.hover()
    krev((await andres.getByRole('button', { name: /Slett|Fjern/ }).count()) === 0 && (await andres.getByRole('button', { name: 'Rediger' }).count()) === 0, 'andres meldinger kan ikke endres eller fjernes')
  })

  await k.punkt('NM10 nye meldinger mens man har rullet opp: plassen står, og en knapp går til dem', async () => {
    await fane(ada, NASJONAL).click()
    await felt(ada, 'hele Nanomol').waitFor()
    await logg(ada).evaluate((el: HTMLElement) => el.scrollTo({ top: el.scrollHeight - el.clientHeight - 600 }))
    await vent(400)
    const for_: number = await logg(ada).evaluate((el: HTMLElement) => el.scrollTop)
    for (const hvem of ['kari', 'siv', 'kari'] as const) {
      await api(hvem).send(samtale.nasjonal, { klientId: crypto.randomUUID(), tekst: `Syntetisk ny melding fra ${PERSONER[hvem].navn[0]} ${crypto.randomUUID().slice(0, 4)}`, format: [], svarTil: null })
    }
    const ned = nano(ada).locator('.nanohopp--ned')
    await innen(10_000, '«↓ 3 nye meldinger»', async () => (await ned.innerText()).replace(/\s+/g, ' ').includes('3 nye meldinger'))
    const etter: number = await logg(ada).evaluate((el: HTMLElement) => el.scrollTop)
    krev(Math.abs(etter - for_) < 2, `lista står stille når det kommer nytt (${for_} → ${etter})`)
    krev((await fanetall(ada, NASJONAL)) === 3, 'fanen teller de tre nye')
    await panel(ada).screenshot({ path: process.env.QA_SKJERMBILDER ? `${process.env.QA_SKJERMBILDER}/pc-panel-nye.png` : undefined })
    await ned.click()
    await innen(5_000, 'knappen går til de nyeste', () => vedBunnen(ada))
    await innen(8_000, 'de nye er lest når de har stått i bildet', async () => (await fanetall(ada, NASJONAL)) === 0)
    // Ved bunnen følger lista med.
    await api('siv').send(samtale.nasjonal, { klientId: crypto.randomUUID(), tekst: 'Syntetisk: følger lista med?', format: [], svarTil: null })
    await innen(10_000, 'en ny melding vises nederst når man står ved bunnen', async () => (await tekster(ada)).includes('Syntetisk: følger lista med?') && (await vedBunnen(ada)))
  })

  await k.punkt('NM11 eldre meldinger hentes når man ruller opp, og plassen står', async () => {
    const antallFor = await nano(ada).locator('.nanomelding').count()
    const overst = nano(ada).locator('.nanomelding').first()
    const tekstFor = (await overst.locator('.nanomelding__tekst').innerText()).trim()
    await logg(ada).evaluate((el: HTMLElement) => el.scrollTo({ top: 0 }))
    await innen(10_000, 'eldre meldinger er hentet', async () => (await nano(ada).locator('.nanomelding').count()) > antallFor)
    await vent(300)
    krev(await iBildet(ada, tekstFor), 'meldingen som sto øverst, står fortsatt i bildet')
  })

  await k.punkt('NM12 «Merk alle som lest» gjelder samtalen som vises', async () => {
    await logg(ada).evaluate((el: HTMLElement) => el.scrollTo({ top: 0 }))
    await vent(300)
    // Begge samtalene kan ha uleste fra før (det som kom mens Ada sto et annet sted i dem).
    const lokaleFor = await fanetall(ada, KF)
    const nasjonaleFor = await fanetall(ada, NASJONAL)
    for (const hvor of ['nasjonal', 'lokal'] as const) {
      await api('kari').send(samtale[hvor], { klientId: crypto.randomUUID(), tekst: `Syntetisk ulest ${hvor}`, format: [], svarTil: null })
    }
    await innen(10_000, 'begge fanene har én ulest til', async () => (await fanetall(ada, NASJONAL)) === nasjonaleFor + 1 && (await fanetall(ada, KF)) === lokaleFor + 1)
    await panel(ada).getByRole('button', { name: 'Valg for nanomeldingene' }).click()
    await k.bilde(ada, 'pc-panelmeny')
    await ada.getByRole('button', { name: 'Merk alle som lest' }).click()
    await innen(5_000, 'samtalen som vises, er lest', async () => (await fanetall(ada, NASJONAL)) === 0)
    await vent(1_500)
    krev((await fanetall(ada, KF)) === lokaleFor + 1, 'den andre samtalen er urørt')
    await fane(ada, KF).click()
    await logg(ada).evaluate((el: HTMLElement) => el.scrollTo({ top: el.scrollHeight }))
    await innen(8_000, 'fagmiljøets meldinger leses når de vises', async () => (await fanetall(ada, KF)) === 0)
  })

  await k.punkt('NM13 en melding som avvises, står igjen med teksten og kan rettes eller sendes på nytt', async () => {
    const nummer = syntetiskPersonnummer(14, 3, 87)
    await skriv(ada, KF, `Syntetisk prøve ${nummer}`)
    const usendt = nano(ada).locator('.nanomelding[data-venter="feilet"]')
    await innen(10_000, 'meldingen står som ikke sendt, med grunnen', async () => (await usendt.count()) === 1)
    krev((await usendt.locator('.nanomelding__usendt span').first().innerText()) === PASIENTREGEL.avvist, 'grunnen er den samme som ellers i appen')
    await innen(3_000, 'grunnen og valgene står i bildet, uten rulling', () =>
      usendt.evaluate((el: HTMLElement) => el.getBoundingClientRect().bottom <= el.closest('.nanologg')!.getBoundingClientRect().bottom + 1),
    )
    await k.bilde(ada, 'pc-ikke-sendt')
    await vent(1_000)
    krev(!(await tekster(bo)).some((t) => t.includes(nummer)), 'meldingen er ikke kommet til andre')
    await usendt.getByRole('button', { name: 'Endre' }).click()
    krev((await felt(ada, KF).innerText()).trim() === `Syntetisk prøve ${nummer}`, 'teksten kommer tilbake i skrivefeltet')
    krev((await usendt.count()) === 0, 'raden er borte når teksten er hentet tilbake')
    await ada.keyboard.press('Control+A')
    await ada.keyboard.type('Syntetisk prøve uten nummer')
    await ada.keyboard.press('Enter')
    await innen(10_000, 'den rettede meldingen kommer fram hos Bo', async () => (await tekster(bo)).includes('Syntetisk prøve uten nummer'))
  })

  await k.punkt('NM14 det store vinduet: samme samtale, utkast og skrivefelt nederst', async () => {
    await skriv(ada, KF, 'Syntetisk utkast i panelet', false)
    await panel(ada).getByRole('button', { name: 'Åpne i stort vindu' }).click()
    const vindu = ada.getByRole('dialog', { name: /Nanomeldinger/ })
    await vindu.waitFor()
    krev((await vindu.getByRole('tab', { name: new RegExp(`^${KF}`) }).getAttribute('aria-selected')) === 'true', 'samme fane er valgt')
    krev((await vindu.getByLabel(`Melding til ${KF}`, { exact: true }).innerText()).trim() === 'Syntetisk utkast i panelet', 'utkastet følger med')
    const plass = await vindu.evaluate((el: HTMLElement) => {
      const v = el.getBoundingClientRect()
      const f = el.querySelector('.nanoskriving')!.getBoundingClientRect()
      const l = el.querySelector('.nanologg')!.getBoundingClientRect()
      return { nederst: v.bottom - f.bottom, hoyde: l.height }
    })
    krev(plass.nederst >= 0 && plass.nederst < 40, `skrivefeltet står nederst i vinduet (${Math.round(plass.nederst)} px fra bunnen)`)
    krev(plass.hoyde > 500, `lista bruker høyden i vinduet (${Math.round(plass.hoyde)} px)`)
    krev((await ada.locator('.nanologg').count()) === 1 && (await panel(ada).getByText('Samtalen står åpen i det store vinduet.').count()) === 1, 'samtalen står bare ett sted')
    krev(await vindu.locator('.nanologg').evaluate((el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 8), 'vinduet åpner der panelet sto: ved de nyeste')
    await k.bilde(ada, 'pc-stort-vindu')
    await vindu.getByLabel(`Melding til ${KF}`, { exact: true }).click()
    await ada.keyboard.press('Control+A')
    await ada.keyboard.press('Backspace')
    await ada.keyboard.press('Escape')
    await innen(5_000, 'Escape lukker vinduet, og samtalen står i panelet igjen', async () => (await vindu.count()) === 0 && (await panel(ada).getByText('Samtalen står åpen i det store vinduet.').count()) === 0 && (await ada.locator('.nanologg').count()) === 1)
  })

  await k.punkt('NM15 panelet kan tas bort med × og legges til igjen med + (#978)', async () => {
    await panel(ada).hover()
    await ada.getByRole('button', { name: 'Ta bort Nanomeldinger fra forsiden' }).click()
    await innen(5_000, 'panelet er borte fra forsiden', async () => (await panel(ada).count()) === 0)
    await ada.getByRole('button', { name: 'Legg til panel' }).click()
    await ada.getByRole('group', { name: 'Legg til panel' }).getByRole('button', { name: 'Nanomeldinger' }).click()
    await innen(10_000, 'panelet er tilbake', async () => (await panel(ada).count()) === 1)
    await felt(ada, KF).waitFor()
  })

  k.paa(bo)
  await k.punkt('NM16 mobil: panelet får plass, trykk gir handlingene, og skrivefeltet står over tastaturet', async () => {
    krev(await utenSideveis(bo), 'ingen sideveis rulling på 390 px')
    await panel(bo).scrollIntoViewIfNeeded()
    await k.bilde(bo, 'mobil-forside', true)
    const sendeknapp = nano(bo).locator('.nanosend')
    const mal = await sendeknapp.boundingBox()
    krev(mal && mal.height >= 44 && mal.width >= 44, `sendeknappen er stor nok å trykke på (${Math.round(mal?.width ?? 0)} × ${Math.round(mal?.height ?? 0)} px)`)
    const melding = rad(bo, 'Noen som blir med ut og går')
    await melding.locator('.nanomelding__tekst').tap()
    const handlinger = melding.locator('.meldingshandlinger')
    await innen(3_000, 'et trykk på meldingen viser handlingene', async () => (await handlinger.count()) === 1)
    await menyenSynes(melding)
    const knapp = await handlinger.getByRole('button', { name: 'Reager med 🎉' }).boundingBox()
    krev(knapp && knapp.height >= 40 && knapp.width >= 40, `reaksjonsknappene er store nok (${Math.round(knapp?.width ?? 0)} × ${Math.round(knapp?.height ?? 0)} px)`)
    await panel(bo).screenshot({ path: process.env.QA_SKJERMBILDER ? `${process.env.QA_SKJERMBILDER}/mobil-handlinger.png` : undefined })
    await handlinger.getByRole('button', { name: 'Reager med 🎉' }).tap()
    await innen(5_000, 'reaksjonen står ved meldingen', async () => (await melding.locator('.reaksjon', { hasText: '🎉' }).count()) === 1)
    await melding.locator('.reaksjon', { hasText: '🎉' }).tap()
    // Den nederste meldingen: handlingene står i bildet, ikke under lista (#990).
    const nederst = nano(bo).locator('.nanomelding[data-melding]').last()
    await nederst.locator('.nanomelding__tekst').tap()
    await nederst.locator('.meldingshandlinger').waitFor({ timeout: 3_000 })
    await menyenSynes(nederst)
    await k.bilde(bo, 'mobil-handlinger-nederst')
    await nederst.locator('.nanomelding__tekst').tap()
    // Hvem som har reagert, uten peker: et trykk på meldingen viser navnene.
    await rad(bo, 'Jeg blir med!').locator('.nanomelding__tekst').tap()
    krev(await utenSideveis(bo), 'handlingene gir ikke sideveis rulling')
    // Markert tekst gir formateringen som en fast linje over feltet.
    await felt(bo, KF).tap()
    await bo.keyboard.type('Syntetisk fra mobilen')
    await bo.keyboard.press('Control+A')
    await bo.getByRole('toolbar', { name: 'Formatering' }).waitFor({ timeout: 5_000 })
    krev((await bo.getByRole('toolbar', { name: 'Formatering' }).getAttribute('data-plass')) === 'fast', 'formateringen står fast ved feltet på berøringsskjerm')
    const linje = await bo.getByRole('toolbar', { name: 'Formatering' }).evaluate((el: HTMLElement) => ({
      hoyde: el.getBoundingClientRect().height,
      knapp: el.querySelector('button')!.getBoundingClientRect().height,
      overFeltet: el.getBoundingClientRect().bottom <= el.closest('.nanoskriving')!.querySelector('.nanofelt')!.getBoundingClientRect().top,
    }))
    krev(linje.knapp >= 44 && linje.hoyde < 2 * linje.knapp && linje.overFeltet, `valgene står på én linje over feltet, store nok til å treffe (${Math.round(linje.knapp)} px)`)
    // Skjermtastaturet tar den nederste halvdelen: skrivefeltet står over det.
    await bo.setViewportSize({ width: 390, height: 430 })
    await felt(bo, KF).scrollIntoViewIfNeeded()
    await vent(400)
    const under: number = await nano(bo).locator('.nanoskriving').evaluate((el: HTMLElement) => window.innerHeight - el.getBoundingClientRect().bottom)
    krev(under >= 0, `skrivefeltet står i bildet over tastaturet (${Math.round(under)} px over kanten)`)
    await k.bilde(bo, 'mobil-tastatur')
    await bo.setViewportSize({ width: 390, height: 844 })
    await bo.getByRole('toolbar', { name: 'Formatering' }).getByRole('button', { name: 'Kursiv' }).tap()
    await nano(bo).locator('.nanosend').tap()
    await innen(10_000, 'meldingen fra mobilen hos Ada, i kursiv', async () => (await rad(ada, 'Syntetisk fra mobilen').locator('em').count()) === 1)
    // Det store vinduet fyller skjermen på mobil.
    await panel(bo).getByRole('button', { name: 'Åpne i stort vindu' }).tap()
    const vindu = bo.getByRole('dialog', { name: /Nanomeldinger/ })
    await vindu.waitFor()
    const flate = await vindu.boundingBox()
    krev(flate && flate.width >= 388 && flate.height >= 800, `vinduet fyller skjermen (${Math.round(flate?.width ?? 0)} × ${Math.round(flate?.height ?? 0)} px)`)
    await vindu.getByRole('tab', { name: new RegExp(`^${NASJONAL}`) }).tap()
    await vindu.getByLabel('Melding til hele Nanomol', { exact: true }).waitFor()
    await k.bilde(bo, 'mobil-stort-vindu')
    await bo.setViewportSize({ width: 390, height: 430 })
    await vindu.getByLabel('Melding til hele Nanomol', { exact: true }).tap()
    await vent(400)
    const synlig: number = await vindu.locator('.nanoskriving').evaluate((el: HTMLElement) => window.innerHeight - el.getBoundingClientRect().bottom)
    krev(synlig >= 0, `skrivefeltet står over tastaturet i det store vinduet (${Math.round(synlig)} px)`)
    await k.bilde(bo, 'mobil-stort-vindu-tastatur')
    await bo.setViewportSize({ width: 390, height: 844 })
    await vindu.getByRole('button', { name: /Lukk/ }).first().tap()
    await innen(5_000, 'vinduet lukkes', async () => (await vindu.count()) === 0)
  })

  k.paa(ada)

  await k.punkt('NM17 en melding som er sju dager gammel, forsvinner i åpne vinduer uten omlasting', async () => {
    await fane(ada, KF).click()
    const levetid = apnet.ada.grenser.levetid_sekunder
    // Bos spørsmål har et svar med sitat: det går ut om noen sekunder.
    sql(s, `update public.nanomeldinger set skrevet_kl = now() - make_interval(secs => ${levetid - 6}) where id = '${sporsmal}'`)
    // Appen får vite om det med neste henting, som om meldingen alltid hadde vært så gammel.
    await ada.reload()
    await felt(ada, KF).waitFor({ timeout: 30_000 })
    const utgar = 'Er det noen som har erfaring med den nye metoden'
    const fantes = (await tekster(ada)).some((t) => t.startsWith(utgar))
    await innen(30_000, 'meldingen er borte uten omlasting', async () => !(await tekster(ada)).some((t) => t.startsWith(utgar)))
    krev((await rad(ada, 'Vi satte den opp i forrige uke').locator('.svarhenvisning').count()) === 0, 'sitatet er borte fra svaret')
    return fantes ? 'meldingen sto der og forsvant da tiden var ute' : 'meldingen var utløpt da siden ble hentet'
  })

  await k.punkt('NM18 langt fagmiljønavn, mørkt utseende og smal skjerm', async () => {
    saMelding('nord', 'maja', 'Syntetisk: velkommen til oss som er nye her!', 300)
    saMelding('nord', 'siv', 'Takk! Hyggelig å være i gang.', 290)
    const siv = k.paa(await miljo.brukerside(PERSONER.siv.brukernavn, passord.siv, { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: 'dark' }))
    await siv.goto(`${miljo.url}/#/`)
    await felt(siv, NORD.navn).waitFor({ timeout: 30_000 })
    krev(await utenSideveis(siv), 'det lange navnet gir ikke sideveis rulling på 360 px')
    const faner = await nano(siv).locator('.nanofaner').boundingBox()
    krev(faner && faner.width <= 360, 'fanene holder seg innenfor panelet')
    krev((await nano(siv).locator('.nanofelt__plassholder').innerText()).startsWith('Skriv til Syntetisk avdeling'), 'det tomme feltet har fagmiljøets navn')
    await panel(siv).scrollIntoViewIfNeeded()
    await k.bilde(siv, 'mobil-langt-navn-morkt')
    await fane(siv, NASJONAL).tap()
    await felt(siv, 'hele Nanomol').waitFor()
    krev(await utenSideveis(siv), 'hele Nanomol gir ikke sideveis rulling')
    await k.bilde(siv, 'mobil-hele-nanomol-morkt')
    const pc = k.paa(await miljo.brukerside(PERSONER.siv.brukernavn, passord.siv, { viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'dark' }))
    await pc.goto(`${miljo.url}/#/`)
    await felt(pc, NORD.navn).waitFor({ timeout: 30_000 })
    await fane(pc, NASJONAL).click()
    await felt(pc, 'hele Nanomol').waitFor()
    await k.bilde(pc, 'pc-hele-nanomol-morkt', true)
    await siv.context().close()
    await pc.context().close()
    k.paa(ada)
  })

  await k.punkt('NM19 tilgangen som tas mens appen er åpen, tømmer panelet', async () => {
    k.paa(bo)
    const start = Date.now()
    sql(s, `update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${id.bo}' and status = 'aktiv'`)
    // Bo bruker appen: da går livstegnet hvert 45. sekund. Hvilen når ingen rører den, prøves i `livssyklus.test.ts`.
    await bo.mouse.move(20, 20)
    await bo.mouse.move(40, 40)
    await innen(90_000, 'Bos panel er tømt', async () => (await nano(bo).locator('.nanomelding').count()) === 0 && (await bo.locator('.nanopanel .nanoskriving').count()) === 0)
    const tid = Date.now() - start
    await k.bilde(bo, 'mobil-uten-tilgang')
    sikreMedlemskap(s, fagmiljo.kf, id.bo)
    krev(tid <= 75_000, `panelet ble tømt først etter ${(tid / 1000).toFixed(1)} s`)
    return `${(tid / 1000).toFixed(1)} s`
  })
} catch (e) {
  k.oppsettFeilet(e)
} finally {
  await miljo.avslutt()
}
k.rapport()
