/**
 * Nettleserkontrollen av kalenderens varsler (P6, #640, docs/personal.md §8.9
 * og docs/enhetsvarsler.md) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med de syntetiske kontoene `qa-admin` (som «Vis som» Alma Berg i Sandkasse)
 * og `qa-kal-bo`, og bare de syntetiske medarbeiderne:
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/kalendervarslernettleser.ts
 *
 * Push-tjenesten og Edge-funksjonen etterlignes som i chatvarslene
 * (`pushhjelp.ts`); varselet leveres til tjenestearbeideren gjennom DevTools.
 * Det som står igjen for fysiske enheter (K-VAR-4), er levering gjennom en
 * ekte push-tjeneste og visningen på låseskjermen.
 *
 * - K1 påslag i «Mine vakter»: abonnementet lagres for kontoen, påminnelsen
 *   for Vakt 1 lagres og planlegges for den publiserte vakten;
 * - K2 to faner: de samme valgene i begge, og av i den ene står av i den
 *   andre uten ny lasting (og på igjen);
 * - K3 varselet viser alltid den faste teksten «OUSFAR: Du har et nytt
 *   varsel», og et trykk åpner bare Kalender, i fagmiljøet brukeren arbeider
 *   i, aldri dagen eller fagmiljøet serveren sendte;
 * - K4 utlogging mens synkroniseringen i en ny fane (lagringen) og
 *   slettingen hos serveren holdes forbi fristen: abonnementet er avsluttet på
 *   enheten med en gang (push-tjenesten leverer ikke lenger til det gamle
 *   endepunktet), raden står til slettingen kommer frem, og den nye kontoen
 *   ser av i begge faner og slår på et eget abonnement etter høyst
 *   serverfristen; en sen lagring etterpå gir ikke noe abonnement på enheten,
 *   bare en rad for et avsluttet endepunkt, som serveren sletter når
 *   push-tjenesten sier at det er borte;
 * - K5 svarer ikke nettleseren på avslutningen, sier bryteren fra innen
 *   fristen og står på (tjenestearbeideren avregistreres ikke), og av virker
 *   når nettleseren svarer igjen;
 * - K6 avviser nettleseren avslutningen, sier bryteren fra og står på, og av
 *   virker når nettleseren svarer igjen;
 * - K7 på og utlogging: ingen abonnementer igjen;
 * - K8 utlogging når nettleseren avviser avslutningen og slettingen hos
 *   serveren holdes: varslene som vises, fjernes, og varselet viser den faste
 *   teksten både før og etter, mens abonnementet og raden står;
 *   innloggingssiden sier fra, og knappen der avslutter abonnementet når
 *   nettleseren svarer igjen;
 * - K9 tillatelsesdialogen i én fane holder ikke enheten: en annen konto
 *   logger inn og slår på imens, og dialogen endrer ingenting når den lukkes;
 * - K10 «Slå av varslene» fra en innloggingsside som står igjen i en annen
 *   fane, satt i kø bak påslaget til den nye kontoen, avslutter ikke det,
 *   heller ikke et nytt trykk etterpå.
 */
import { randomBytes } from 'node:crypto'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, krev, logg, punkt, rapport, SANDKASSE, sikreMedlem, sikreSandkasse, STANDARD, tilAdressen, vent, type Side } from './personalhjelp'
import { AVVIS, falskPushtjeneste, HOLD, levertTil, nokkeltjeneste } from './pushhjelp'
import { apneTestmiljo } from './testmiljo'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
const boPassord = randomBytes(18).toString('base64url')
const boId = await sikreTestkonto(s, 'qa-kal-bo', boPassord, ['Bo', 'Prøvesen'])
sikreMedlem(s, boId, sandkasse)
// Personal for alle medlemmene av Sandkasse mens kontrollen kjører (ellers bare for systemarkitekter), som qa-admin.
const somAdmin = (q: string) => lokalSql(s, `begin; select set_config('request.jwt.claims', '{"sub":"${adminId}","role":"authenticated"}', true); ${q}; commit;`)
const personalFor = lokalSql(s, `select intern.funksjonstilstand('personal', '${sandkasse}')`)
const settPersonal = (tilstand: string) =>
  somAdmin(`select public.sett_funksjonsbryter('personal', '${sandkasse}', '${tilstand}', 'QA: kalenderens varsler for to syntetiske kontoer')`)
if (personalFor !== 'på') settPersonal('på')

const sql = (q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
const verdi = (q: string) => lokalSql(s, q)
const ALMA = 'Alma Berg'
const alma = verdi(`select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${ALMA}'`)
const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
const begge = `('${adminId}', '${boId}')`
const abonnementer = (bruker: string) => verdi(`select coalesce(string_agg(endepunkt, ' '), '') from public.pushabonnementer where bruker_id = '${bruker}'`)

function rydd() {
  sql(`delete from public.pushabonnementer where bruker_id in ${begge}`)
  sql(`delete from personal.paaminnelser where bruker_id in ${begge}`)
  sql(`delete from public.enhetsvarselvalg where bruker_id in ${begge}`)
  sql(`delete from intern.enhetsvarsler where bruker_id in ${begge}`)
  sql(`delete from personal.kladder where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${I_DAG}'`)
  glemVisSom(s, adminId)
}
rydd()
// Alma har Vakt 1 tirsdag neste uke i den publiserte planen, og qa-admin ser kalenderen som henne.
sql(`insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(TIR, 14)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`)
sql(
  `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select '${sandkasse}', '${alma}', '${TIR}', 'vakt1', (personal.oppsett_for('${sandkasse}', '${TIR}')).versjon`,
)
sql(`insert into personal.vis_som (bruker_id, fagmiljo_id, rolle, medarbeider_id) values ('${adminId}', '${sandkasse}', 'reader', '${alma}')`)
logg(`Sandkasse ${sandkasse}, Alma har Vakt 1 ${TIR}`)

const MINE = '#/kalender/mine'
const varsler = (side: Side) => side.locator('section.kalendervarsler')
const enheten = (side: Side) => varsler(side).getByRole('switch', { name: /Varsler på denne enheten/ })
const formalet = (side: Side) => varsler(side).getByRole('switch', { name: /Påminnelser om vakter og oppgaver/ })
const paa = async (side: Side) => (await enheten(side).getAttribute('aria-checked')) === 'true' || (await enheten(side).isChecked())

async function tilMineVakter(side: Side, fagmiljo: string) {
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await side.locator('.forside__tittel').first().innerText()) !== fagmiljo) await byttFagmiljo(side, fagmiljo)
  await tilAdressen(side, MINE)
  await enheten(side).waitFor({ timeout: 30_000 })
}
async function slaa(side: Side, pa: boolean) {
  await innen(15_000, 'bryteren klar', async () => !(await enheten(side).isDisabled()))
  await enheten(side).click({ force: true })
  await innen(20_000, pa ? 'på' : 'av', async () => (await paa(side)) === pa && !(await enheten(side).isDisabled())).catch(async (e: Error) => {
    const tilstand = { pa: await paa(side), sperret: await enheten(side).isDisabled(), feil: await varsler(side).locator('.skjemafeil').allInnerTexts() }
    throw new Error(`${e.message} (${JSON.stringify(tilstand)})`)
  })
  const feil = await varsler(side).locator('.skjemafeil').allInnerTexts()
  krev(feil.length === 0, `feil: ${feil.join(' | ')}`)
}
async function loggUt(side: Side) {
  await side.goto(`${miljo.url}/#/`)
  for (let i = 0; i < 3 && (await side.getByRole('dialog').count()) > 0; i++) await side.keyboard.press('Escape')
  await side.getByRole('button', { name: /^Kontoen din/ }).click({ timeout: 30_000 })
  await side.getByRole('button', { name: /Logg ut/ }).click()
  await side.locator('input[name=username]').waitFor({ timeout: 30_000 })
}
async function loggInn(side: Side, brukernavn: string, passord: string) {
  await side.locator('input[name=username]').waitFor({ timeout: 30_000 })
  await side.fill('input[name=username]', brukernavn)
  await side.fill('input[name=password]', passord)
  await side.click('button:has-text("Logg inn")')
  await side.waitForSelector('input[name=username]', { state: 'detached', timeout: 30_000 })
}

// Det hodeløse skallet svarer «denied» på varsler, uansett tillatelse.
const miljo = await apneTestmiljo({ helChromium: true })
try {
  const en: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1300, height: 900 } })
  const kontekst = en.context()
  await kontekst.grantPermissions(['notifications'])
  await nokkeltjeneste(kontekst)
  await falskPushtjeneste(kontekst)
  await en.reload()
  const konsoll: string[] = []
  en.on('pageerror', (e: Error) => konsoll.push(e.message))
  let to: Side = null
  type Vist = { tittel: string; tekst: string; sti: string }
  const arbeider = () => kontekst.serviceWorkers().filter((w: Side) => w.url().endsWith('/chatvarsler.js')).at(-1)
  /** Leverer `data` til tjenestearbeideren gjennom DevTools, slik push-tjenesten ville gjort; gir varselet den viser. */
  async function vistEtterPush(side: Side, data: object): Promise<Vist> {
    const cdp = await kontekst.newCDPSession(side)
    type Registrering = { registrationId: string; scopeURL: string; isDeleted: boolean }
    const registreringer: Registrering[] = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (h: { registrations: Registrering[] }) => registreringer.push(...h.registrations))
    await cdp.send('ServiceWorker.enable')
    const gjeldende = () => registreringer.filter((r) => r.scopeURL.startsWith(miljo.url)).at(-1)
    await innen(10_000, 'registreringen', async () => gjeldende()?.isDeleted === false)
    const vist = async () =>
      (await arbeider().evaluate(async () => {
        const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
        return (await r.getNotifications()).map((n) => ({ tittel: n.title, tekst: n.body, sti: (n.data as { sti?: string })?.sti }))
      })) as Vist[]
    await arbeider().evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      for (const n of await r.getNotifications()) n.close()
    })
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(miljo.url).origin, registrationId: gjeldende()!.registrationId, data: JSON.stringify(data) })
    await innen(5_000, 'varselet', async () => (await vist()).length > 0)
    await cdp.detach()
    return (await vist())[0]!
  }
  /** Et punkt med bilder av begge faner når det feiler. */
  const kpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
    punkt(kode, async () => {
      try {
        return await arbeid()
      } catch (e) {
        const navn = kode.split(' ')[0]
        for (const [i, side] of [en, to].entries()) if (side && !side.isClosed()) await bilde(side, `feil-${navn}-fane-${i + 1}`)
        throw e
      }
    })

  await kpunkt('K1 påslag i «Mine vakter»: abonnementet og påminnelsen lagres og planlegges for den publiserte vakten', async () => {
    await tilMineVakter(en, SANDKASSE)
    krev(!(await paa(en)), 'står på før noe er valgt')
    await slaa(en, true)
    krev(abonnementer(adminId) !== '', 'ingen rad hos serveren')
    if (!(await formalet(en).isChecked())) await formalet(en).click({ force: true })
    await innen(15_000, 'formålet på', () => formalet(en).isChecked())
    const vakt1 = varsler(en).getByRole('group', { name: 'Vakt 1' })
    await vakt1.getByRole('button', { name: 'Legg til påminnelse' }).click()
    await innen(15_000, 'påminnelsen lagret', async () => verdi(`select count(*) from personal.paaminnelser where bruker_id = '${adminId}' and status_id = 'vakt1'`) === '1')
    await innen(15_000, 'planlagt', async () => verdi(`select count(*) from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null`) !== '0')
    await varsler(en).scrollIntoViewIfNeeded()
    await bilde(en, 'k1-mine-vakter-pa')
    return abonnementer(adminId).split('/').at(-1)
  })

  await kpunkt('K2 to faner: de samme valgene i begge, og av i den ene står av i den andre uten ny lasting', async () => {
    to = await kontekst.newPage()
    await tilMineVakter(to, SANDKASSE)
    krev(await paa(to), 'fane 2 viser av')
    await innen(15_000, 'påminnelsen i fane 2', async () => (await varsler(to).getByRole('group', { name: 'Vakt 1' }).locator('li').count()) === 1)
    await slaa(to, false)
    await innen(10_000, 'fane 1 viser av', async () => !(await paa(en)))
    krev(abonnementer(adminId) === '', `rader igjen: ${abonnementer(adminId)}`)
    await slaa(en, true)
    await innen(10_000, 'fane 2 viser på', () => paa(to))
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k2-fane-2')
  })

  const FAST = { tittel: 'OUSFAR', tekst: 'Du har et nytt varsel' }
  const fast = (v: Vist) => v.tittel === FAST.tittel && v.tekst === FAST.tekst
  /** Varslene tjenestearbeideren viser nå. */
  const synlige = async () =>
    (await arbeider().evaluate(async () => {
      const r = (globalThis as unknown as { registration: ServiceWorkerRegistration }).registration
      return (await r.getNotifications()).length
    })) as number

  await kpunkt('K3 varselet viser bare den faste teksten, og et trykk åpner Kalender i fagmiljøet brukeren arbeider i', async () => {
    const rad = JSON.parse(
      verdi(
        `select json_build_object('tittel', tittel, 'tekst', tekst, 'sti', sti, 'merke', merke)::text from intern.enhetsvarsler where bruker_id = '${adminId}' and formal = 'kalender' and ferdig_kl is null order by kl limit 1`,
      ),
    ) as { tittel: string; tekst: string; sti: string; merke: string }
    // Serveren sender fortsatt dagen og fagmiljøet; tjenestearbeideren bruker bare delen av appen.
    krev(rad.sti === `#/kalender/dag/${TIR}/${sandkasse}`, `adressen ${rad.sti}`)
    krev(!/Vakt|Alma|Berg/.test(`${rad.tittel} ${rad.tekst}`), `teksten sier for mye: ${rad.tittel}: ${rad.tekst}`)
    const v = await vistEtterPush(en, rad)
    krev(fast(v) && v.sti === '#/kalender', JSON.stringify(v))
    // Brukeren arbeider i et annet fagmiljø når varselet trykkes på.
    await to.close()
    await byttFagmiljo(en, STANDARD)
    await arbeider()
      .evaluate((sti: string) => (globalThis as unknown as { apne: (s: string) => Promise<unknown> }).apne(sti), rad.sti)
      .catch(() => undefined)
    await innen(10_000, 'Kalender', async () => (await en.evaluate(() => location.hash)) === '#/kalender')
    await vent(1500)
    krev((await en.evaluate(() => location.hash)) === '#/kalender', 'adressen endret seg etter trykket')
    krev((await en.getByRole('button', { name: `Bytt til ${SANDKASSE}` }).count()) === 0, 'tilbud om bytte til fagmiljøet fra varselet')
    krev((await en.locator('.forside__tittel, .gruppeside__ingress').allInnerTexts()).every((t: string) => !t.includes(SANDKASSE)), 'Sandkasse vises')
    await bilde(en, 'k3-kalenderen')
    return `«${v.tittel}: ${v.tekst}» → ${v.sti}`
  })

  /** Setter `nokkel` i det lokale lageret (felles for fanene), eller fjerner den. */
  const lagret = (nokkel: string, pa: boolean) => [en, to].find((side) => side && !side.isClosed())!.evaluate(([n, p]: [string, boolean]) => (p ? localStorage.setItem(n, '1') : localStorage.removeItem(n)), [nokkel, pa])
  const tjenestearbeidere = (side: Side) => side.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) as Promise<number>

  /** Holder kallene til `rpc` tilbake (høyst `antall`) til den gitte funksjonen kalles; gir hvor mange som er sendt. */
  async function holdTilbake(rpc: string, antall = Infinity) {
    const rute = `**/rest/v1/rpc/${rpc}`
    let slipp: () => void = () => undefined
    const holdt = new Promise<void>((ok) => (slipp = ok))
    let sendt = 0
    await kontekst.route(rute, async (route: Side) => {
      if (++sendt <= antall) await holdt
      await route.continue()
    })
    return {
      sendt: () => sendt,
      slipp: async () => {
        slipp()
        await vent(300)
        await kontekst.unroute(rute)
      },
    }
  }
  /** Som når push-tjenesten sier at et endepunkt er borte: serveren sletter raden (`chatvarsel_kvitter`). */
  const borte = (endepunkt: string) =>
    lokalSql(s, `select public.chatvarsel_kvitter(jsonb_build_array(jsonb_build_object('endepunkt', '${endepunkt}', 'slag', 'gruppe', 'samtale', null, 'kl', now(), 'svar', 'borte')))`)

  await kpunkt('K4 utlogging mens synkroniseringen i den andre fanen og slettingen holdes forbi fristen: avsluttet på enheten med en gang, og den nye kontoen slipper til', async () => {
    const gammelt = abonnementer(adminId)
    krev(gammelt !== '' && (await levertTil(en)) === gammelt, `qa-admin har ikke varsler på: ${gammelt}`)
    // Fane 2 åpnes og synkroniserer abonnementet; lagringen når ikke frem.
    const lagring = await holdTilbake('lagre_pushabonnement', 1)
    to = await kontekst.newPage()
    await tilMineVakter(to, SANDKASSE)
    await innen(15_000, 'synkroniseringen sendt', async () => lagring.sendt() === 1)
    const sletting = await holdTilbake('slett_pushabonnement')
    await loggUt(en)
    krev(sletting.sendt() === 1, `slettinger sendt før utloggingen: ${sletting.sendt()}`)
    krev((await levertTil(en)) === null, 'abonnementet står på enheten etter utloggingen')
    krev(abonnementer(adminId) === gammelt, 'slettingen kom frem før den ble sluppet')
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilMineVakter(en, SANDKASSE)
    await tilMineVakter(to, SANDKASSE)
    for (const side of [en, to]) krev(!(await paa(side)), 'den nye kontoen ser på')
    // Påslaget for den nye kontoen venter høyst serverfristen på den hengende synkroniseringen.
    const start = Date.now()
    await slaa(to, true)
    const tid = Date.now() - start
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    const nytt = abonnementer(boId)
    krev(nytt !== '' && nytt !== gammelt, `qa-kal-bo: ${nytt}`)
    krev((await levertTil(en)) === nytt, 'push-tjenesten leverer til et annet endepunkt enn det nye')
    await varsler(to).scrollIntoViewIfNeeded()
    await bilde(to, 'k4-ny-konto-mens-kallene-venter')
    // Slettingen kommer frem først, så den sene lagringen: den gjelder et endepunkt som er avsluttet på enheten.
    await sletting.slipp()
    await innen(15_000, 'den gamle raden slettet', async () => abonnementer(adminId) === '')
    await lagring.slipp()
    await innen(15_000, 'den sene lagringen', async () => abonnementer(adminId) === gammelt)
    krev((await levertTil(en)) === nytt, 'den sene lagringen ga et abonnement på enheten')
    borte(gammelt)
    krev(abonnementer(adminId) === '', `qa-admin har rader igjen: ${abonnementer(adminId)}`)
    krev(abonnementer(boId) === nytt, `qa-kal-bo etter slettingen: ${abonnementer(boId)}`)
    return `${gammelt.split('/').at(-1)} → ${nytt.split('/').at(-1)}; påslaget ventet ${(tid / 1000).toFixed(1)} s`
  })

  /** Slår av i `side` mens nettleseren ikke avslutter (`hindring`): feilen vises innen fristen, og bryteren står på. */
  async function avUtenAvslutning(side: Side, hindring: string) {
    const endepunkt = await levertTil(side)
    await lagret(hindring, true)
    const start = Date.now()
    await enheten(side).click({ force: true })
    const feiltekst = async () => (await varsler(side).locator('.skjemafeil').allInnerTexts()).join(' ')
    await innen(15_000, 'feilen', async () => (await feiltekst()).includes('avsluttet ikke'))
    await innen(5_000, 'ferdig', async () => !(await enheten(side).isDisabled()))
    const tid = Date.now() - start
    krev(await paa(side), 'bryteren står av mens enheten fortsatt kan få varsler')
    krev((await levertTil(side)) === endepunkt, 'abonnementet er borte')
    krev((await tjenestearbeidere(side)) === 1, 'tjenestearbeideren er avregistrert')
    await varsler(side).scrollIntoViewIfNeeded()
    return { tid, vist: await feiltekst() }
  }

  await kpunkt('K5 svarer ikke nettleseren på avslutningen, sier bryteren fra innen fristen og står på', async () => {
    const { tid, vist } = await avUtenAvslutning(en, HOLD)
    krev(tid < 6_000, `feilen kom etter ${tid} ms`)
    await bilde(en, 'k5-nettleseren-svarer-ikke')
    await lagret(HOLD, false)
    await slaa(en, false)
    krev((await levertTil(en)) === null, 'abonnementet står')
    krev(abonnementer(boId) === '', `rader igjen: ${abonnementer(boId)}`)
    await innen(10_000, 'fane 2 viser av', async () => !(await paa(to)))
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    krev(abonnementer(boId) !== '', 'ingen rad etter påslaget')
    return `feilen etter ${(tid / 1000).toFixed(1)} s: ${vist}`
  })

  await kpunkt('K6 avviser nettleseren avslutningen, sier bryteren fra og står på', async () => {
    const { vist } = await avUtenAvslutning(en, AVVIS)
    krev(await paa(to), 'fane 2 viser av')
    await bilde(en, 'k6-nettleseren-avviser')
    await lagret(AVVIS, false)
    await slaa(en, false)
    await innen(10_000, 'fane 2 viser av', async () => !(await paa(to)))
    krev((await levertTil(en)) === null, 'abonnementet står etter av')
    return vist
  })

  await kpunkt('K7 på og utlogging: ingen abonnementer igjen', async () => {
    await slaa(to, true)
    await innen(10_000, 'fane 1 viser på', () => paa(en))
    await loggUt(to)
    await innen(10_000, 'ingen rader', async () => verdi(`select count(*) from public.pushabonnementer where bruker_id in ${begge}`) === '0')
    krev((await levertTil(en)) === null, 'abonnementet står etter utloggingen')
  })

  await kpunkt('K8 utlogging når nettleseren avviser avslutningen og slettingen henger: varslene fjernes, varselet viser bare den faste teksten, og innloggingssiden sier fra', async () => {
    const INNHOLD = { tittel: 'QA-gruppa', tekst: '2 uleste meldinger', sti: '#/chat/gruppe/0f8e3c1a-1111-4222-8333-944445555666', merke: 'qa' }
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilMineVakter(en, SANDKASSE)
    await slaa(en, true)
    const endepunkt = await levertTil(en)
    const inne = await vistEtterPush(en, INNHOLD)
    krev(fast(inne) && inne.sti === '#/chat', `innlogget: ${JSON.stringify(inne)}`)
    const sletting = await holdTilbake('slett_pushabonnement')
    await lagret(AVVIS, true)
    await loggUt(en)
    krev(sletting.sendt() === 1, `slettinger sendt før utloggingen: ${sletting.sendt()}`)
    krev((await levertTil(en)) === endepunkt, 'abonnementet er borte, men nettleseren avviste avslutningen')
    krev(abonnementer(boId) === endepunkt, 'raden er borte før slettingen ble sluppet')
    krev((await synlige()) === 0, 'varselet fra før utloggingen vises fortsatt')
    // Push til det gamle endepunktet mens slettingen venter: den samme faste teksten.
    const ute = await vistEtterPush(en, INNHOLD)
    krev(fast(ute) && ute.sti === '#/chat', `utlogget: ${JSON.stringify(ute)}`)
    const merknad = en.locator('.uavklartevarsler')
    await merknad.waitFor({ timeout: 15_000 })
    await bilde(en, 'k8-innloggingen-sier-fra')
    const knapp = merknad.getByRole('button', { name: 'Slå av varslene i denne nettleseren' })
    await knapp.click()
    await innen(10_000, 'feilen', async () => (await merknad.locator('.skjemafeil').count()) > 0)
    const feil = await merknad.locator('.skjemafeil').innerText()
    krev(feil.includes('nettleserens innstillinger'), feil)
    await lagret(AVVIS, false)
    await knapp.click()
    await innen(10_000, 'merknaden borte', async () => (await merknad.count()) === 0)
    krev((await levertTil(en)) === null, 'abonnementet står')
    await sletting.slipp()
    await innen(15_000, 'raden slettet', async () => abonnementer(boId) === '')
    return `«${ute.tittel}: ${ute.tekst}»; ${feil}`
  })

  /** Logger inn `brukernavn` i `side` og slår på i «Mine vakter»; gir hvor lenge påslaget tok. */
  async function innOgPa(side: Side, brukernavn: string, passord: string) {
    await loggInn(side, brukernavn, passord)
    await tilMineVakter(side, SANDKASSE)
    const start = Date.now()
    await slaa(side, true)
    return Date.now() - start
  }

  await kpunkt('K9 tillatelsesdialogen i én fane holder ikke enheten: en annen konto logger inn og slår på imens', async () => {
    await loggInn(en, 'qa-kal-bo', boPassord)
    await tilMineVakter(en, SANDKASSE)
    // Som en dialog brukeren lar stå: tillatelsen er ikke gitt i fane 1, og svaret kommer når skriptet vil.
    await en.addInitScript(() => {
      const g = globalThis as unknown as { qaTillatelse?: string; qaSvar?: (s: string) => void }
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => g.qaTillatelse ?? 'default' })
      Notification.requestPermission = () => new Promise((ok) => (g.qaSvar = (s: string) => ok((g.qaTillatelse = s) as NotificationPermission)))
    })
    await en.reload()
    await enheten(en).waitFor({ timeout: 30_000 })
    await innen(15_000, 'bryteren klar', async () => !(await enheten(en).isDisabled()))
    krev((await en.evaluate(() => Notification.permission)) === 'default', 'tillatelsen er gitt i fane 1')
    await enheten(en).click({ force: true })
    await innen(10_000, 'dialogen', () => en.evaluate(() => typeof (globalThis as unknown as { qaSvar?: unknown }).qaSvar === 'function'))
    // Bo går fra dialogen; qa-admin logger inn i fane 2 og slår på.
    await loggUt(to)
    const tid = await innOgPa(to, 'qa-admin', adminpassord)
    krev(tid < 5_000, `påslaget ventet ${tid} ms på dialogen`)
    const admin = abonnementer(adminId)
    krev(admin !== '' && (await levertTil(to)) === admin, `qa-admin: ${admin}`)
    // Dialogen lukkes med ja: påslaget gjaldt Bo, som ikke er logget inn lenger, og endrer ingenting.
    await en.evaluate(() => (globalThis as unknown as { qaSvar?: (s: string) => void }).qaSvar?.('granted')).catch(() => undefined)
    await vent(2_000)
    krev(abonnementer(boId) === '', `Bo fikk en rad: ${abonnementer(boId)}`)
    krev(abonnementer(adminId) === admin && (await levertTil(to)) === admin, 'qa-admin sitt abonnement er endret')
    await tilMineVakter(to, SANDKASSE)
    krev(await paa(to), 'qa-admin ser av')
    await en.close()
    return `påslaget i fane 2 tok ${(tid / 1000).toFixed(1)} s mens dialogen sto`
  })

  await kpunkt('K10 «Slå av varslene» fra en innloggingsside som står igjen, satt i kø bak påslaget til den nye kontoen, avslutter ikke det', async () => {
    // qa-admin logger ut mens nettleseren avviser avslutningen: abonnementet står igjen.
    await lagret(AVVIS, true)
    await loggUt(to)
    const gammelt = await levertTil(to)
    krev(gammelt !== null, 'abonnementet ble avsluttet')
    // En fane som ikke får med seg innloggingen i de andre (som en fane som henger etter).
    const tre: Side = await kontekst.newPage()
    await tre.addInitScript(() => {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await tre.goto(`${miljo.url}/#/`)
    const merknad = tre.locator('.uavklartevarsler')
    const knapp = merknad.getByRole('button', { name: 'Slå av varslene i denne nettleseren' })
    await merknad.waitFor({ timeout: 30_000 })
    // Bo logger inn i fane 2 mens nettleseren fortsatt avviser: synkroniseringen får ikke avsluttet det gamle.
    await loggInn(to, 'qa-kal-bo', boPassord)
    await tilMineVakter(to, SANDKASSE)
    krev((await levertTil(to)) === gammelt, 'det gamle abonnementet ble avsluttet ved innloggingen')
    await lagret(AVVIS, false)
    // Bo slår på; lagringen holdes, så påslaget holder enheten (det gamle avsluttes først).
    const lagring = await holdTilbake('lagre_pushabonnement', 1)
    await innen(15_000, 'bryteren klar', async () => !(await enheten(to).isDisabled()))
    await enheten(to).click({ force: true })
    await innen(5_000, 'lagringen sendt', async () => lagring.sendt() === 1)
    krev((await tre.locator('input[name=username]').count()) === 1, 'fane 3 fikk med seg innloggingen')
    // Trykket i fane 3 settes i kø bak påslaget.
    await knapp.click({ timeout: 3_000 })
    await vent(300)
    await lagring.slipp()
    await innen(20_000, 'på', async () => (await paa(to)) && !(await enheten(to).isDisabled()))
    const nytt = abonnementer(boId)
    await vent(1_500)
    krev(nytt !== '' && nytt !== gammelt && (await levertTil(to)) === nytt, `Bo: ${nytt}, på enheten: ${await levertTil(to)}`)
    // Fane 3 tror fortsatt at ingen er logget inn, og viser nå merknaden for Bo sitt abonnement. Et trykk der endrer ingenting.
    await innen(10_000, 'merknaden i fane 3', async () => (await merknad.count()) > 0)
    await knapp.click({ timeout: 5_000 })
    await vent(1_500)
    krev((await levertTil(to)) === nytt && abonnementer(boId) === nytt, 'Bo sitt abonnement ble avsluttet')
    await tilMineVakter(to, SANDKASSE)
    krev(await paa(to), 'Bo ser av')
    await bilde(to, 'k10-bo-beholder-varslene')
    await tre.close()
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `${String(gammelt).split('/').at(-1)} avsluttet av påslaget; ${nytt.split('/').at(-1)} står etter to trykk i fane 3`
  })
} finally {
  rydd()
  if (personalFor !== 'på') settPersonal(personalFor)
  await miljo.avslutt()
  rapport()
}
