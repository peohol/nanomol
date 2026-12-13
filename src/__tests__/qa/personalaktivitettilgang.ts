/**
 * Nettleserkontrollen av hvem som kan endre en felles aktivitet under «Vis
 * som» (#701, §10.1 og A-AKT-UX-01 i docs/personal-aktiviteter.md) i det
 * lokale testmiljøet (docs/qa-testmiljo.md), med bare syntetiske kontoer og
 * de syntetiske medarbeiderne i Sandkasse. Peder så at en kollega kunne
 * endre andres aktiviteter: i Sandkasse var det den samme kontoen «som» en
 * annen medarbeider (rettet i 20261204190000_personal_aktivitetseier_vis_som.sql).
 *
 * - AT1 «som» Alma (kollega): en ny aktivitet, med Alma som eier i databasen;
 * - AT2 «som» Jonas (kollega): kalenderen åpner en ren lesevisning, uten
 *   felt, Lagre, Slett eller overføring, og «Administrer» har den ikke;
 * - AT3 «som» Jonas: et direkte kall til serveren med nettleserens økt
 *   (endre, slette, angre) avvises, og ingenting er endret;
 * - AT4 «som» Alma igjen: redigeringen åpnes, og endringen lagres;
 * - AT5 smal skjerm med berøring og mørkt tema «som» Jonas: lesevisningen.
 *
 * Aktivitetene kontrollen lager (titler som begynner med «QA »), og loggen for
 * dem, fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalaktivitettilgang.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
kjorMigrasjon(s, 'personal_gjentakelse_utproving')

const { sql, tilKalenderen, visSomKollega } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const TIR = addDays(startOfWeek(addDays(I_DAG, 7)), 1)
const ALMA = 'Alma Berg'
const JONAS = 'Jonas Vik'
const QA = 'QA Almas møte'

const medarbeider = (navn: string) => lokalSql(s, `select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${navn}'`)
/** Raden for QA-aktiviteten i databasen: tittel|eier|eier_som|id|revisjon. */
const raden = (tittel = QA) =>
  lokalSql(
    s,
    `select x.tittel || '|' || x.eier || '|' || coalesce(x.eier_som::text, '') || '|' || x.id || '|' || r.revisjon
     from personal.aktivitetsserier x join personal.aktivitetsrotter r on r.rot = x.rot
     where x.fagmiljo_id = '${sandkasse}' and x.tittel like '${tittel}%'`,
  )

function rydd() {
  sql(
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${sandkasse}' and rot in (select rot from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %');
     delete from personal.aktivitetsserier where fagmiljo_id = '${sandkasse}' and tittel like 'QA %'`,
  )
  glemVisSom(s, adminId)
}
rydd()

const dialog = (side: Side, navn: RegExp | string) => side.getByRole('dialog', { name: navn })

/** Åpner QA-aktiviteten fra dagsvisningen og gir vinduet. */
async function apneFraDagen(side: Side, tittel = QA, trykk = false) {
  await tilKalenderen(side, `#/personal/kalender/dag/${TIR}`)
  const brikke = side.locator('.kalakt--dag .aktivitetsrad', { hasText: tittel })
  await innen(15_000, 'aktiviteten i dagen', () => brikke.isVisible())
  await (trykk ? brikke.tap() : brikke.click())
  const d = side.getByRole('dialog').first()
  await innen(10_000, 'vinduet', () => d.isVisible())
  return d
}

/** Krever et vindu uten noe å redigere: ingen felt, ingen Lagre, Slett eller Overfør. */
async function krevLesevisning(d: Side) {
  krev((await d.getByRole('textbox').count()) === 0, 'vinduet har tekstfelt')
  for (const knapp of [/Lagre/, /Slett/, /Overfør/, /Historikk/]) krev((await d.getByRole('button', { name: knapp }).count()) === 0, `vinduet har knappen ${knapp}`)
  krev((await d.getByRole('button', { name: /Lukk/ }).count()) > 0, 'vinduet mangler Lukk')
}

const miljo = await apneTestmiljo()
let gjeldende: Side = null
const gpunkt = (kode: string, arbeid: () => Promise<string | void>) =>
  punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })

try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  // Adressen og hodene appen kaller databasen med, for det direkte kallet i AT3.
  let rest: { url: string; hoder: Record<string, string> } | null = null
  admin.on('request', (r: Side) => {
    const m = /^(.*\/rest\/v1)\/rpc\//.exec(r.url())
    const h = r.headers()
    if (m && h.authorization) rest = { url: m[1]!, hoder: { apikey: h.apikey, authorization: h.authorization, 'content-type': 'application/json' } }
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await gpunkt('AT1 «som» Alma (kollega): en ny aktivitet, med Alma som eier', async () => {
    await tilKalenderen(admin)
    await visSomKollega(admin, ALMA)
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    await innen(15_000, 'fanen', () => admin.getByRole('tab', { name: 'Mine' }).isVisible())
    await admin.getByRole('button', { name: 'Ny aktivitet' }).first().click()
    const d = dialog(admin, 'Ny aktivitet')
    await innen(5_000, 'redigeringen', () => d.isVisible())
    await d.getByLabel('Tittel').fill(QA)
    await d.getByLabel('Dato', { exact: true }).fill(TIR)
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => raden() !== '')
    const [, eier, som] = raden().split('|')
    krev(eier === adminId && som === medarbeider(ALMA), `eieren: ${eier} som ${som}`)
    return `eier: kontoen «som» ${ALMA}`
  })

  await gpunkt('AT2 «som» Jonas (kollega): lesevisning fra kalenderen, og ingen rad i «Administrer»', async () => {
    await visSomKollega(admin, JONAS)
    const d = await apneFraDagen(admin)
    await krevLesevisning(d)
    await bilde(admin, 'at2-jonas-lesevisning')
    await d.getByRole('button', { name: /Lukk/ }).first().click()
    await admin.goto(`${miljo.url}/#/personal/aktiviteter`)
    const fane = admin.getByRole('tab', { name: 'Administrer' })
    await innen(15_000, 'fanen Administrer', () => fane.isVisible())
    await fane.click()
    await innen(10_000, 'listen', async () => (await admin.getByText(/Aktivitetene du eier|Ingen aktiviteter å administrere/).count()) > 0)
    krev((await admin.locator('.aktivitetsrad', { hasText: QA }).count()) === 0, 'Administrer har aktiviteten')
    await bilde(admin, 'at2-jonas-administrer')
  })

  await gpunkt('AT3 «som» Jonas: direkte kall til serveren avvises, og ingenting endres', async () => {
    krev(rest, 'fant ikke adressen appen kaller databasen med')
    const foer = raden()
    const [, , , id, revisjon] = foer.split('|')
    const kall = async (funksjon: string, data: Record<string, unknown>) => {
      const r = await admin.request.post(`${rest!.url}/rpc/${funksjon}`, { headers: rest!.hoder, data })
      return { status: r.status(), kode: ((await r.json().catch(() => ({}))) as { code?: string }).code }
    }
    const endre = await kall('personal_endre_aktivitet', {
      fagmiljo: sandkasse,
      serie: id,
      revisjon: Number(revisjon),
      omfang: 'hele',
      dato: null,
      aktivitet: { kategori: 'mote', tittel: 'QA Kapret', beskrivelse: null, start: TIR, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle' } },
    })
    const slett = await kall('personal_slett_aktivitet', { fagmiljo: sandkasse, serie: id, revisjon: Number(revisjon), omfang: 'hele', dato: null })
    const logg = lokalSql(s, `select max(l.id) from personal.aktivitetslogg l join personal.aktivitetsserier x on x.rot = l.rot where x.id = '${id}'`)
    const angre = await kall('personal_angre_aktivitet', { fagmiljo: sandkasse, logg: Number(logg) })
    for (const [hva, svar] of Object.entries({ endre, slett, angre })) krev(svar.kode === '42501', `${hva}: ${svar.status} ${svar.kode}`)
    krev(raden() === foer, `raden er endret: ${raden()}`)
    return `endre, slette og angre: 42501`
  })

  await gpunkt('AT4 «som» Alma igjen: redigeringen åpnes, og endringen lagres', async () => {
    await visSomKollega(admin, ALMA)
    const d = await apneFraDagen(admin)
    await innen(5_000, 'redigeringen', () => dialog(admin, 'Endre aktivitet').isVisible())
    await bilde(admin, 'at4-alma-redigering')
    await d.getByLabel('Tittel').fill(`${QA} endret`)
    await d.getByRole('button', { name: 'Lagre' }).click()
    await innen(10_000, 'lagret', async () => raden().startsWith(`${QA} endret|`))
  })

  await gpunkt('AT5 smal skjerm med berøring og mørkt tema «som» Jonas: lesevisningen', async () => {
    await visSomKollega(admin, JONAS)
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await mobil.emulateMedia({ colorScheme: 'dark' })
      const d = await apneFraDagen(mobil, `${QA} endret`, true)
      await krevLesevisning(d)
      const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(mobil, 'at5-smal-mork-lesevisning')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await mobil.context().close()
    }
  })

  krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  logg('ferdig')
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
