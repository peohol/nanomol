/**
 * Ytelsen i personalkalenderen med et helt år (P7a, #639, `docs/personal.md`
 * §8.7 «Ytelse», K-DAT-6 og A-NY-16) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske medarbeidere i Sandkasse.
 *
 * Sandkasse får 18 syntetiske medarbeidere til (30 i alt), med en status de
 * fleste hverdager i hele kalenderåret, også vakter og merknader, rett i
 * tabellene som i K-DAT-6-testen. Så måles, som lokal administrator:
 *
 * - Y1 tidslinjen: fra adressen til alle radene står, og hentingen av vinduet;
 * - Y2 statusboblen åpnes fra en celle i tidslinjen;
 * - Y3 ett steg med piltastene i tidslinjen;
 * - Y4 bytte mellom visningene (H → M → U → D → H);
 * - Y5 smal skjerm (390 px) med berøring: dagsvisningen og tidslinjen.
 *
 * Fristene er romslige for en delt maskin og fanger store tilbakefall, ikke
 * små svingninger; tallene skrives ut.
 *
 * Kjøringen berører bare sine egne rader: medarbeiderne har et merke med en
 * egen kode for kjøringen, og bare de fjernes. Utgangspunktet leses før første
 * endring: publisert omfang (ingen rad, en rad uten dato eller en dato) og
 * administratorens «Vis som», som slås av mens kjøringen går. Begge settes
 * tilbake nøyaktig, også når oppsettet eller nettleseren feiler, og Y6
 * kontrollerer at Sandkasse og «Vis som» er som før kjøringen.
 *
 * Rader etter en avbrutt, tidligere kjøring (`Ytelse <seks bokstaver> <bokstav>`) røres
 * ikke, men telles; `QA_RYDD_AVBRUTTE=1` fjerner dem i et eget punkt før
 * utgangspunktet leses.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalytelse.ts
 */
import { randomBytes } from 'node:crypto'
import { todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, type Side } from './personalhjelp'
import { apneTestmiljo, type Testmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)

/** Fristene i millisekunder. */
const FRIST = { tidslinje: 4000, henting: 1000, boble: 500, piltast: 300, visning: 2500 }
const AR = Number(todayIn('Europe/Oslo').slice(0, 4))
const FRA = `${AR}-01-01`
const TIL = `${AR}-12-31`
/**
 * Merket på denne kjøringens medarbeidere, med en egen kode av seks bokstaver (syntetiske navn kan ikke ha fire sifre
 * på rad), så ingen andre rader berøres.
 */
const MERKE = `Ytelse ${[...randomBytes(6)].map((b) => String.fromCharCode(97 + (b % 26))).join('')} `
/** Navnene en avbrutt, tidligere kjøring kan ha etterlatt. */
const AVBRUTT = `^Ytelse [a-z]{6} [A-Z]$`

/** Svaret på en spørring etter én JSON-verdi, som tekst, eller `null` når det ikke er noe. */
const json = (sql: string): string | null => lokalSql(s, `select coalesce((${sql})::text, '')`) || null
/** Raden for publisert omfang i Sandkasse, eller `null` når det ikke er noen. */
const vaktplanraden = () => json(`select to_jsonb(v) from personal.vaktplaner v where fagmiljo_id = '${sandkasse}'`)
/** Administratorens «Vis som» i alle fagmiljøer, eller `null` når det ikke er noe. */
const visSomRadene = () => json(`select jsonb_agg(to_jsonb(v) order by v.fagmiljo_id) from personal.vis_som v where bruker_id = '${adminId}'`)
/** Et avtrykk av Sandkasses medarbeidere, registreringer og publiserte omfang og administratorens «Vis som». */
const avtrykk = () =>
  lokalSql(
    s,
    `select md5(concat_ws('|',
       (select string_agg(x::text, ',' order by x::text) from personal.medarbeidere x where fagmiljo_id = '${sandkasse}'),
       (select string_agg(x::text, ',' order by x::text) from personal.oppforinger x where fagmiljo_id = '${sandkasse}'),
       (select string_agg(x::text, ',' order by x::text) from personal.vaktplaner x where fagmiljo_id = '${sandkasse}'),
       (select string_agg(x::text, ',' order by x::text) from personal.vis_som x where bruker_id = '${adminId}')))`,
  )

/** Fjerner medarbeiderne med navn som passer til mønsteret, med registreringene deres. */
function fjernMedarbeidere(monster: string) {
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     delete from personal.oppforinger o using personal.medarbeidere m
       where m.id = o.medarbeider_id and m.fagmiljo_id = '${sandkasse}' and m.syntetisk_navn ~ '${monster}';
     delete from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn ~ '${monster}';
     commit;`,
  )
}
const avbrutte = () => Number(lokalSql(s, `select count(*) from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn ~ '${AVBRUTT}'`))
/** Det kjøringen la til, og bare det. */
const ryddKjoringen = () => fjernMedarbeidere(`^${MERKE}`)

if (process.env.QA_RYDD_AVBRUTTE === '1')
  await punkt('Opprydding etter avbrutte kjøringer', async () => {
    const n = avbrutte()
    fjernMedarbeidere(AVBRUTT)
    krev(avbrutte() === 0, 'radene etter avbrutte kjøringer står fortsatt')
    return `${n} medarbeidere fjernet`
  })
else if (avbrutte()) logg(`Merk: ${avbrutte()} medarbeidere etter en avbrutt kjøring står i Sandkasse og røres ikke (QA_RYDD_AVBRUTTE=1 fjerner dem).`)

/** Tiden arbeidet tar, i hele millisekunder. */
async function tid(arbeid: () => Promise<unknown>): Promise<number> {
  const t = performance.now()
  await arbeid()
  return Math.round(performance.now() - t)
}
const radene = (side: Side) => side.locator('.kalender [data-mal-person]')
const ferdig = async (side: Side) => (await side.locator('.kalender').count()) > 0 && (await side.locator('.kal__henter').count()) === 0
/** Visningen slik glidebryteren sier den. */
const visningen = async (side: Side): Promise<string> => (await side.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''
/**
 * Tiden fra et klikk på celle nr. `n` til statusboblen står og er tegnet (to bilderuter), målt i siden: det brukeren
 * venter på, uten Playwrights egne kontroller før klikket.
 */
const klikkTilBoble = (side: Side, n: number, grense = 10_000): Promise<number> =>
  side.evaluate(async ([n, grense]: [number, number]) => {
    const el = document.querySelectorAll<HTMLElement>('.kalender [data-mal-person]')[n]
    if (!el) throw new Error(`ingen celle nr. ${n} i kalenderen`)
    el.scrollIntoView({ block: 'center', inline: 'center' })
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
    const t = performance.now()
    const boble = new Promise<void>((ok, feil) => {
      const o = new MutationObserver(() => {
        if (document.querySelector('[role="dialog"]')) (o.disconnect(), clearTimeout(stopp), ok())
      })
      const stopp = setTimeout(() => (o.disconnect(), feil(new Error(`statusboblen åpnet seg ikke innen ${grense / 1000} s`))), grense)
      o.observe(document.body, { childList: true, subtree: true })
    })
    el.click()
    await boble
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
    return Math.round(performance.now() - t)
  }, [n, grense] as [number, number])

/** Utgangspunktet, lest før første endring, så `finally` alltid kan sette det tilbake og kontrollere det. */
const utgangspunkt = { rad: vaktplanraden(), visSom: visSomRadene(), avtrykk: avtrykk() }
let aapent: Testmiljo | undefined
try {
  // Målingene gjøres med administratorens egen rolle.
  glemVisSom(s, adminId)
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra)
     select '${sandkasse}', '${MERKE}' || chr(64 + i), '${FRA}' from generate_series(1, 18) i;
     with m as (select id, row_number() over (order by id) n from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn like '${MERKE}%'),
     d as (select dag::date, row_number() over (order by dag) k from generate_series('${FRA}'::date, '${TIL}'::date, '1 day') dag where extract(isodow from dag) < 6)
     insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon, merknad)
     select '${sandkasse}', m.id, d.dag,
       case (m.n + d.k) % 30 when 0 then 'vakt1' when 1 then 'vakt2'
         else (array['borte', 'ferie', 'hjemmekontor', 'forskning', 'undervisning', 'avspasering', 'onske-fri', 'opplaering'])[1 + (m.n * 7 + d.k) % 8] end,
       1, case when (m.n + d.k) % 11 = 0 then 'Syntetisk merknad' end
     from m cross join d where (m.n * 3 + d.k) % 9 <> 0
       and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = d.dag);
     insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${TIL}')
     on conflict (fagmiljo_id) do update set publisert_til = greatest(personal.vaktplaner.publisert_til, excluded.publisert_til);
     commit; analyze personal.oppforinger;`,
  )
  const medarbeidere = Number(lokalSql(s, `select count(*) from personal.medarbeidere where fagmiljo_id = '${sandkasse}'`))
  const oppforinger = Number(lokalSql(s, `select count(*) from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato between '${FRA}' and '${TIL}'`))
  logg(`Sandkasse ${sandkasse}: ${medarbeidere} medarbeidere, ${oppforinger} registreringer i ${AR}`)
  const miljo = (aapent = await apneTestmiljo())
  krev(medarbeidere >= 30, `bare ${medarbeidere} medarbeidere i Sandkasse`)
  krev(oppforinger > 18 * 200, `bare ${oppforinger} registreringer i ${AR}`)
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  /** Varigheten av hvert kall til `personal_kalender`, fra forespørsel til svar. */
  const hentinger: number[] = []
  const start = new Map<unknown, number>()
  admin.on('request', (r: Side) => {
    if (/\/rpc\/personal_kalender\b/.test(r.url())) start.set(r, performance.now())
  })
  admin.on('requestfinished', (r: Side) => {
    const t = start.get(r)
    if (t !== undefined) hentinger.push(Math.round(performance.now() - t))
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)
  // Første innlasting av kalenderkoden telles ikke med.
  await admin.goto(`${miljo.url}/#/personal/kalender`)
  await innen(30_000, 'kalenderen', () => ferdig(admin))

  await punkt('Y1 tidslinjen med 30 medarbeidere: alle radene står, og vinduet hentes på under ett sekund (K-DAT-6, #894)', async () => {
    await trykkTast(admin, 'l')
    await innen(10_000, 'tidslinjen', async () => /^tidslinje$/i.test(await visningen(admin)))
    hentinger.length = 0
    const ms = await tid(async () => {
      await admin.reload()
      await innen(FRIST.tidslinje * 3, 'tidslinjen med alle radene', async () => (await ferdig(admin)) && /^tidslinje$/i.test(await visningen(admin)))
    })
    const celler = await radene(admin).count()
    krev(celler > 30 * 200, `bare ${celler} celler i tidslinjen`)
    await bilde(admin, 'y1-tidslinje')
    krev(hentinger.length > 0, 'ingen henting av vinduet ble målt')
    const henting = Math.max(...hentinger)
    krev(ms < FRIST.tidslinje, `tidslinjen tok ${ms} ms, over ${FRIST.tidslinje} ms`)
    krev(henting < FRIST.henting, `hentingen av vinduet tok ${henting} ms, over ${FRIST.henting} ms`)
    return `${ms} ms til ${celler} celler; henting ${hentinger.join(', ')} ms`
  })

  await punkt('Y2 statusboblen åpnes fra en celle i tidslinjen', async () => {
    const ms = await klikkTilBoble(admin, 400)
    await innen(5_000, 'statusboblen', () => admin.locator('[role="dialog"]').last().isVisible())
    await bilde(admin, 'y2-boble')
    await admin.keyboard.press('Escape')
    await innen(5_000, 'boblen lukket', async () => (await admin.locator('[role="dialog"]').count()) === 0)
    krev(ms < FRIST.boble, `boblen tok ${ms} ms, over ${FRIST.boble} ms`)
    return `${ms} ms`
  })

  await punkt('Y3 ett steg med piltastene i tidslinjen', async () => {
    const fokus = () => admin.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-mal-dato') ?? '')
    await radene(admin).nth(400).focus()
    krev(await fokus(), 'cellen fikk ikke fokus')
    const ms: number[] = []
    for (let i = 0; i < 5; i++) {
      const forrige = await fokus()
      ms.push(
        await tid(async () => {
          await admin.keyboard.press('ArrowRight')
          await innen(FRIST.piltast * 10, 'neste celle', async () => (await fokus()) !== forrige)
        }),
      )
    }
    const median = [...ms].sort((a, b) => a - b)[2]!
    krev(median < FRIST.piltast, `piltastene tok ${ms.join(', ')} ms`)
    return `${ms.join(', ')} ms`
  })

  await punkt('Y4 bytte mellom visningene med hurtigtastene', async () => {
    const svar: string[] = []
    for (const [tast, navn] of [
      ['m', 'måned'],
      ['u', 'uke'],
      ['d', 'dag'],
      ['l', 'tidslinje'],
    ] as const) {
      await admin.locator('body').click({ position: { x: 5, y: 5 } })
      const ms = await tid(async () => {
        await trykkTast(admin, tast)
        await innen(FRIST.visning * 3, `visningen ${navn}`, async () => new RegExp(navn, 'i').test(await visningen(admin)) && (await ferdig(admin)))
      })
      svar.push(`${navn} ${ms} ms`)
      krev(ms < FRIST.visning, `${navn} tok ${ms} ms, over ${FRIST.visning} ms`)
    }
    return svar.join(', ')
  })

  await punkt('Y5 smal skjerm med berøring: dagsvisningen og tidslinjen', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await mobil.goto(`${miljo.url}/#/personal/kalender`)
    await innen(30_000, 'kalenderen på smal skjerm', () => ferdig(mobil))
    const svar: string[] = []
    for (const [tast, navn] of [
      ['d', 'dag'],
      ['l', 'tidslinje'],
    ] as const) {
      const ms = await tid(async () => {
        await trykkTast(mobil, tast)
        await innen(FRIST.visning * 3, `visningen ${navn}`, async () => new RegExp(navn, 'i').test(await visningen(mobil)) && (await ferdig(mobil)))
      })
      const bredde: { side: number; vindu: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, vindu: document.documentElement.clientWidth }))
      krev(bredde.side <= bredde.vindu, `${navn}: siden er ${bredde.side} px bred i et vindu på ${bredde.vindu} px`)
      await bilde(mobil, `y5-${navn}`)
      await mobil.emulateMedia({ colorScheme: 'dark' })
      await bilde(mobil, `y5-${navn}-moerkt`)
      await mobil.emulateMedia({ colorScheme: 'light' })
      svar.push(`${navn} ${ms} ms`)
      krev(ms < FRIST.visning, `${navn} tok ${ms} ms på smal skjerm, over ${FRIST.visning} ms`)
    }
    // Et trykk på en celle i tidslinjen åpner boblen som bunnark.
    const ms = await klikkTilBoble(mobil, 100)
    await innen(5_000, 'bunnarket', () => mobil.locator('[role="dialog"]').last().isVisible())
    await bilde(mobil, 'y5-bunnark')
    svar.push(`bunnark ${ms} ms`)
    krev(ms < FRIST.boble, `bunnarket tok ${ms} ms, over ${FRIST.boble} ms`)
    return svar.join(', ')
  })
} catch (e) {
  // En feil i oppsettet eller i oppstarten av nettleseren gjør kjøringen rød; ryddingen under skjer uansett.
  await punkt('Oppsettet av Sandkasse og testmiljøet', async () => {
    throw e
  })
} finally {
  await punkt('Y6 ingen rester: Sandkasse og «Vis som» er som før kjøringen', async () => {
    ryddKjoringen()
    lokalSql(
      s,
      `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
       ${
         utgangspunkt.rad
           ? `update personal.vaktplaner v set publisert_til = r.publisert_til from jsonb_populate_record(null::personal.vaktplaner, '${utgangspunkt.rad}') r where v.fagmiljo_id = '${sandkasse}';`
           : `delete from personal.vaktplaner where fagmiljo_id = '${sandkasse}';`
       }
       delete from personal.vis_som where bruker_id = '${adminId}';
       ${utgangspunkt.visSom ? `insert into personal.vis_som select * from jsonb_populate_recordset(null::personal.vis_som, '${utgangspunkt.visSom}');` : ''}
       commit;`,
    )
    krev(vaktplanraden() === utgangspunkt.rad, `publisert omfang er ${vaktplanraden() ?? 'ingen rad'}, var ${utgangspunkt.rad ?? 'ingen rad'}`)
    krev(visSomRadene() === utgangspunkt.visSom, `«Vis som» er ${visSomRadene() ?? 'av'}, var ${utgangspunkt.visSom ?? 'av'}`)
    krev(avtrykk() === utgangspunkt.avtrykk, 'medarbeiderne, registreringene, publisert omfang eller «Vis som» er ikke som før')
    return `publisert omfang ${utgangspunkt.rad ? `tilbake til ${utgangspunkt.rad}` : 'uten rad, som før'}; «Vis som» ${utgangspunkt.visSom ? 'satt tilbake' : 'av, som før'}`
  })
  await aapent?.avslutt()
  rapport()
}
