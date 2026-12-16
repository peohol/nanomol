/**
 * Nettleserkontrollen av de øvrige kalenderforbedringene i forbedringsrunden
 * (#701, docs/personal-aktiviteter.md §10.4, delløp E: A-AKT-UX-06 profil- og
 * breddedelen, A-AKT-UX-07 og del av A-AKT-UX-08) i det lokale testmiljøet
 * (docs/qa-testmiljo.md), med bare syntetiske kontoer og medarbeidere i
 * Sandkasse:
 *
 * - E1 profilbildet i månedens statuspille, ved siden av statusikonet, og
 *   initialene som reserve, uten høyere pille og uten et oppslag per kort;
 * - E2 profilbildet ved navnet i tidslinjens fastlåste navnekolonne, med
 *   initialene som reserve og like lave rader;
 * - E3 tidslinjens sidemarger like store på begge sider av vinduet med
 *   chatboblen lukket, regnet fra chatpanelet når det er åpent, og chatboblen
 *   aldri over rutenettet når siden rulles, også med større skrift;
 * - E4 dagens kontur i uka sammenhengende rundt hele kolonnen og rundt rammens
 *   runding når i dag er siste viste dag (fredag med helgen skjult, søndag med
 *   helgen vist), med og uten aktivitetsraden (`personal-aktiviteter`);
 * - E5 dagens datopille lesbar ved pekeren og tastaturfokus i lyst og mørkt
 *   tema;
 * - E6 smal berøringsskjerm i mørkt tema med større skrift: profilbildene i
 *   månedslisten og navnekolonnen, uten sidelengs rulling av siden;
 * - E8 tidslinjens nederste rad med rette hjørner, også i den fastlåste
 *   navnekolonnen, så rutenettet bak ikke synes i hjørnet når tidslinjen rulles
 *   sidelengs (lyst og mørkt tema);
 * - E9 tidslinjen går over årsskiftet: «Neste» og «Forrige» blar én måned,
 *   også fra desember til januar og tilbake, med årstallet i hjørnet, og T
 *   går tilbake til i dag (#894, før #781);
 * - E10 visningsområdet i tidslinjen (#859): et drag mot høyre i navnekolonnen
 *   (#943; håndtaket under rammen synes ikke) gjør
 *   radene for aktiviteter og medarbeidere opptil tre ganger høyere (ikke
 *   tidsradene, som står fast når rutenettet ruller loddrett), og et drag i
 *   tidsradene zoomer (ned: bredere kolonner) med dagen under pekeren og
 *   panorerer sidelengs; begge huskes på enheten etter ny innlasting;
 * - E11 rammens avrundede hjørner øverst også når siden er rullet og
 *   overskriftene står fast under chatboblen, i tidslinjen med høye rader
 *   (rullet sidelengs) og i uka i et lavt vindu, i lyst og mørkt tema: utenfor
 *   rundingen synes bakgrunnen, i buen og øverst rammens strek; med skalering
 *   1,5, 2 og 3 (PC og mobil) er hver skjermrad over og i streken jevn over
 *   bredden i seks rulleposisjoner, uten en stripe av radene under.
 *
 * Et testmiljø har bare syntetiske medarbeidere uten konto, og dermed uten
 * profilbilde (personal_grunnlag gir bildet bare for aktive medlemmer, #700,
 * med egne databasetester). Profilbildet er derfor et tegnet, syntetisk bilde
 * lastet opp til den syntetiske kontoen `qa-bilde-vera`, og svaret fra
 * `personal_grunnlag` får stien til det for Alma Berg i nettleseren
 * (avskjæring); lenken hentes og bildet lastes som ellers i appen. I E4 er
 * dagens dato fredag og søndag i neste uke, satt som serverens dato for
 * Sandkasse (`personal.i_dag`, bare i den lokale databasen, og satt tilbake
 * etter punktet og når forløpet starter). Kalenderen bruker den seneste av
 * nettleserens og serverens dato, så nettleserens klokke står urørt, og
 * innloggingen ser ikke utløpt ut, som med en klokke stilt fram (#889).
 * Statusene og bildet fjernes før og etter.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKT=E4] npx vite-node src/__tests__/qa/personalvisningsdetaljer.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { AVATAR_BOTTE, avatarSti } from '@delt/profil'
import { lokalSql, sikreAdministrator, sikreTestkonto, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, innen, kalenderhjelp, kjorMigrasjon, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
// Funksjonene under utprøving i Sandkasse, som aktivitetsraden hører til.
kjorMigrasjon(s, 'personal_gjentakelse_utproving')
const { sql, id, tilKalenderen, visSomKollega } = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(I_DAG)
// E4: fredag og søndag i neste uke, alltid etter i dag (serverens dato kan bare flytte i dag fram).
const FRE = addDays(MAN, 11)
const SON = addDays(MAN, 13)
const ALMA = 'Alma Berg'
const SANNA = 'Sanna Myhre'

// Den syntetiske kontoen som eier profilbildet.
const veraKonto = await sikreTestkonto(s, 'qa-bilde-vera', `qa-${Math.random().toString(36).slice(2)}-Aa1!`, ['Vera', 'Testbilde'])
const lager = createClient(s.API_URL, s.SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } }).storage.from(AVATAR_BOTTE)

const bryter = () => lokalSql(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
const FOR = bryter()
/**
 * Serverens dato for Sandkasse (`personal.i_dag`), bare i den lokale databasen; uten dato den opprinnelige
 * funksjonen fra migrasjonen. Kalenderen regner den seneste av nettleserens og serverens dato som i dag (E4).
 */
function serverdato(dag?: string) {
  const kilde = readFileSync(join('supabase/migrations', readdirSync('supabase/migrations').find((f) => f.endsWith('_personal_grunnmur.sql'))!), 'utf8')
  const start = kilde.indexOf('create function personal.i_dag(')
  const slutt = kilde.indexOf('$$;', kilde.indexOf('$$', start) + 2)
  krev(start >= 0 && slutt > start, 'fant ikke personal.i_dag i migrasjonen')
  const opprinnelig = kilde.slice(start, slutt + 3).replace('create function', 'create or replace function')
  const kropp = '(now() at time zone coalesce((personal.gjeldende_oppsett(i_dag.fagmiljo)).tidssone, \'Europe/Oslo\'))::date'
  krev(opprinnelig.includes(kropp), 'personal.i_dag er endret i migrasjonen; rett serverdato()')
  sql(dag ? opprinnelig.replace(kropp, `case when i_dag.fagmiljo = '${sandkasse}' then date '${dag}' else ${kropp} end`) : opprinnelig)
}
serverdato()

const settBryter = (tilstand: string) => sql(`update public.funksjonsbrytere set tilstand = '${tilstand}' where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${sandkasse}'`)
/** Statusene kontrollen la inn, så bare de fjernes igjen. */
const lagtInn: string[] = []

async function rydd() {
  if (lagtInn.length) sql(`delete from personal.oppforinger where id in (${lagtInn.map((x) => `'${x}'`).join(',')})`)
  sql(`update public.profiles set avatar_path = null where id = '${veraKonto}'`)
  lagtInn.length = 0
  await lager.remove([avatarSti(veraKonto)])
  if (FOR && bryter() !== FOR) settBryter(FOR)
  glemVisSom(s, adminId)
}
await rydd()
logg(`Sandkasse ${sandkasse}, uka fra ${MAN}`)

/** Kontoen får et tegnet profilbilde (WebP, som appen laster opp). */
async function lagBilde(side: Side) {
  const data: string = await side.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d')!
    g.fillStyle = '#d9822b'
    g.fillRect(0, 0, 128, 128)
    g.fillStyle = '#2b4fd9'
    g.beginPath()
    g.arc(64, 52, 30, 0, 2 * Math.PI)
    g.fill()
    g.fillRect(24, 92, 80, 36)
    return c.toDataURL('image/webp')
  })
  krev(data.startsWith('data:image/webp'), 'nettleseren laget ikke WebP')
  const { error } = await lager.upload(avatarSti(veraKonto), Buffer.from(data.split(',')[1]!, 'base64'), { upsert: true, contentType: 'image/webp' })
  krev(!error, `opplastingen: ${error?.message}`)
  sql(`update public.profiles set avatar_path = '${avatarSti(veraKonto)}' where id = '${veraKonto}'`)
}

/** Svaret fra `personal_grunnlag` får profilbildet for Alma Berg (se over). */
async function medBilde(side: Side) {
  const endret = new Date().toISOString()
  await side.route('**/rest/v1/rpc/personal_grunnlag*', async (rute: Side) => {
    // Siden kan ha gått videre (ny innlasting) før svaret kom; da er det ingenting å svare.
    try {
      const svar = await rute.fetch()
      const g = await svar.json()
      for (const m of g?.medarbeidere ?? []) if (m.navn === ALMA) m.bilde = { sti: avatarSti(veraKonto), endret }
      await rute.fulfill({ response: svar, json: g })
    } catch {
      await rute.abort().catch(() => undefined)
    }
  })
}

/** En status for medarbeideren (ID) på datoen, om dagen er ledig. */
function status(medarbeider: string, dato: string, statusId: string) {
  const ny = lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', 'QA: personalkalenderen i det lokale testmiljøet (syntetisk)', true);
     insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
     select '${sandkasse}', '${medarbeider}', '${dato}', '${statusId}', (personal.oppsett_for('${sandkasse}', '${dato}')).versjon
     where not exists (select 1 from personal.oppforinger where medarbeider_id = '${medarbeider}' and dato = '${dato}')
     returning id; commit;`,
  )
    .split('\n')
    .find((l) => /^[0-9a-f-]{36}$/.test(l))
  if (ny) lagtInn.push(ny)
}

let gjeldende: Side = null
/** `QA_PUNKT=E4` kjører bare punktene som begynner slik (under arbeidet). */
const bare = process.env.QA_PUNKT
const epunkt = async (kode: string, arbeid: () => Promise<string | void>) =>
  bare && !kode.startsWith(bare)
    ? undefined
    : punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      throw e
    }
  })

/** Bytter visning med hurtigtasten og venter til den står. */
async function visning(side: Side, tast: 'd' | 'u' | 'm' | 'l') {
  await side.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await trykkTast(side, tast)
  const sel = { d: '.dag', u: '.rutenett--uke', m: '.maned', l: '.rutenett--tidslinje' }[tast]
  await innen(10_000, `visningen ${tast}`, async () => (await side.locator(`.kalender ${sel}`).count()) > 0)
  await vent(400)
}

/** Ny side for qa-admin i Sandkasse. */
async function nySide(valg: Record<string, unknown>): Promise<Side> {
  const side: Side = await miljo.brukerside('qa-admin', adminpassord, valg)
  await medBilde(side)
  await side.goto(`${miljo.url}/#/`)
  await side.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  // Fagmiljøet i toppmenyen kommer etter menyen; et tomt navn betyr ennå ikke lest, ikke et annet fagmiljø (#889).
  await innen(15_000, 'fagmiljøet i toppmenyen', async () => (await arbeidsfagmiljoet(side)) !== '')
  if ((await arbeidsfagmiljoet(side)) !== SANDKASSE) await byttFagmiljo(side, SANDKASSE)
  return side
}

/** Fargen til en CSS-verdi (f.eks. `var(--kal-idag)`) som `[r, g, b]`. */
const farge = (side: Side, verdi: string): Promise<number[]> =>
  side.evaluate((v: string) => {
    const el = document.createElement('i')
    el.style.color = v
    document.querySelector('.kalender')!.append(el)
    const c = getComputedStyle(el).color
    el.remove()
    return c.match(/[\d.]+/g)!.slice(0, 3).map(Number)
  }, verdi)

/** Pikslene i punktene (CSS-piksler, skalering 1) i et skjermbilde av vinduet. */
async function piksler(side: Side, punkter: readonly { x: number; y: number }[]): Promise<number[][]> {
  const png: Buffer = await side.screenshot()
  return side.evaluate(
    async ({ b64, punkter }: { b64: string; punkter: { x: number; y: number }[] }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      return punkter.map((p) => Array.from(g.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data.slice(0, 3)))
    },
    { b64: png.toString('base64'), punkter },
  )
}
const avstand = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)

/** Kontrastforholdet (WCAG) mellom to farger. */
function kontrast(a: number[], b: number[]) {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((x) => {
      const v = x / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

/**
 * Dagens kontur i uka når i dag er siste viste kolonne: tykk strek øverst,
 * kant på begge sider fra overskriften gjennom alle rader, rundt rammens
 * runding øverst og nederst, og strek nederst. Gir antallet punkter som ble
 * kontrollert.
 */
async function konturen(side: Side, hva: string): Promise<number> {
  const idag = await farge(side, 'var(--kal-idag)')
  await side.mouse.move(2, 2)
  // I buen er streken tynn og kantutjevnet, og rammens kant kan stå på en brøkdel av en piksel (når siden er rullet):
  // der holder det at streken treffer én av nabopikslene (#889). Rette streker kontrolleres i punktet.
  const naboer = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy] as const))
  const sjekk = async (punkter: { x: number; y: number; hvor: string }[]) => {
    const prover = punkter.map((x) => (x.hvor === 'rundingen' ? naboer.map(([dx, dy]) => ({ x: x.x + dx, y: x.y + dy })) : [x]))
    const alle = await piksler(side, prover.flat())
    let i = 0
    const p = prover.map((grupp) => {
      const farger = alle.slice(i, (i += grupp.length))
      return farger.reduce((best, f) => (avstand(f, idag) < avstand(best, idag) ? f : best))
    })
    const feil = punkter.flatMap((x, i) => (avstand(p[i]!, idag) > 80 ? [`${x.hvor} (${Math.round(x.x)},${Math.round(x.y)}) ${p[i]!.join('/')}`] : []))
    krev(!feil.length, `${hva}: konturen mangler ${feil.length} av ${punkter.length} steder (i dag ${idag.join('/')}): ${feil.slice(0, 4).join('; ')}`)
    return punkter.length
  }
  const geometri = () =>
    side.evaluate(() => {
      const ramme = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
      const th = ramme.querySelector('th.idag')!
      const celler = [...ramme.querySelectorAll('tbody td.idag')].map((td) => td.getBoundingClientRect())
      const r = (b: DOMRect) => ({ v: b.left, h: b.right, o: b.top, u: b.bottom })
      return {
        sist: th === th.parentElement!.lastElementChild,
        // Rammens runding på innsiden, som konturen skal følge.
        runding: parseFloat(getComputedStyle(ramme).borderTopRightRadius) - parseFloat(getComputedStyle(ramme).borderTopWidth),
        th: r(th.getBoundingClientRect()),
        celler: celler.map(r),
        ramme: r(ramme.getBoundingClientRect()),
        vindu: innerHeight,
      }
    })
  let g = await geometri()
  krev(g.sist, `${hva}: i dag er ikke siste viste kolonne`)
  const r = g.runding
  // Punkter inni streken: 1 px innenfor kanten; i rundingen 1,5 px innenfor buen.
  const bue = (cx: number, cy: number, vinkel: number) => ({ x: cx + (r - 1.5) * Math.cos(vinkel), y: cy + (r - 1.5) * Math.sin(vinkel), hvor: 'rundingen' })
  const synlige = (g.celler as Boks[]).filter((c) => c.u <= g.vindu && c.o >= g.th.u - 1)
  let n = await sjekk([
    { x: (g.th.v + g.th.h - r) / 2, y: g.th.o + 1, hvor: 'øverst' },
    { x: g.th.v + 1, y: (g.th.o + g.th.u) / 2, hvor: 'venstre i overskriften' },
    { x: g.th.h - 1, y: (g.th.o + r + g.th.u) / 2, hvor: 'høyre i overskriften' },
    bue(g.th.h - r, g.th.o + r, -Math.PI / 4),
    bue(g.th.h - r, g.th.o + r, -Math.PI / 8),
    ...synlige.flatMap((c: Boks) => [
      { x: c.v + 1, y: (c.o + c.u) / 2, hvor: 'venstre i raden' },
      { x: c.h - 1, y: (c.o + c.u) / 2, hvor: 'høyre i raden' },
    ]),
  ])
  // Nederst: rammen rullet til bunnen og siden til rammens bunn.
  await side.evaluate(() => {
    const ramme = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
    ramme.scrollTop = ramme.scrollHeight
    window.scrollTo(0, document.documentElement.scrollHeight)
  })
  await vent(300)
  g = await geometri()
  const sist = g.celler.at(-1)!
  krev(sist.u <= g.vindu, `${hva}: nederste rad er utenfor vinduet`)
  n += await sjekk([
    { x: sist.h - 1, y: (sist.o + sist.u - r) / 2, hvor: 'høyre i nederste rad' },
    { x: (sist.v + sist.h - r) / 2, y: sist.u - 1, hvor: 'nederst' },
    bue(sist.h - r, sist.u - r, Math.PI / 4),
  ])
  await side.evaluate(() => {
    document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!.scrollTop = 0
    window.scrollTo(0, 0)
  })
  return n
}

type Boks = { v: number; h: number; o: number; u: number }

/** Datopillens tekst mot pillen, ved pekeren og ved tastaturfokus. */
async function datopillen(side: Side, hva: string): Promise<string> {
  const knapp = side.locator('.rutenett--uke th.idag .kolhode')
  const lesbar = async (tilstand: string) => {
    const [tekst, flate] = await knapp.locator('.kolhode__dato').evaluate((el: HTMLElement) => {
      const tall = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number)
      return [tall(getComputedStyle(el).color), tall(getComputedStyle(el).backgroundColor)]
    })
    const k = kontrast(tekst, flate)
    krev(k >= 4.5, `${hva} ${tilstand}: kontrasten er ${k.toFixed(2)} (tekst ${tekst.join('/')}, pille ${flate.join('/')})`)
    return `${tilstand} ${k.toFixed(1)}`
  }
  const ut = [await lesbar('uten peker')]
  await knapp.hover()
  await vent(200)
  ut.push(await lesbar('peker'))
  await bilde(side, `e5-datopille-peker-${hva}`)
  await side.mouse.move(2, 2)
  await knapp.evaluate((el: HTMLElement) => el.focus())
  await side.keyboard.press('Shift')
  krev(await knapp.evaluate((el: HTMLElement) => el.matches(':focus-visible')), `${hva}: datooverskriften har ikke synlig fokus`)
  ut.push(await lesbar('fokus'))
  return ut.join(', ')
}

/**
 * Rammens topp der overskriftene står fast (siden rullet ned i rammen): utenfor rundingen i begge hjørner synes
 * bakgrunnen bak rammen, og i buen og langs toppen rammens strek, ikke radene som er rullet under overskriftene.
 */
async function toppen(side: Side, hva: string): Promise<string> {
  const linje = await farge(side, 'var(--linje)')
  const flate = await farge(side, 'var(--flate)')
  const g = await side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
    const b = r.getBoundingClientRect()
    const st = getComputedStyle(r)
    const y = Number(/inset\(([\d.]+)px/.exec(st.clipPath)?.[1] ?? 0)
    return {
      fast: r.dataset.hodeFast !== undefined,
      v: b.left,
      h: b.right,
      o: b.top + y,
      runding: parseFloat(st.borderTopLeftRadius),
      kant: r.clientTop,
      hode: r.querySelector('thead')!.getBoundingClientRect().top,
    }
  })
  krev(g.fast && g.o > 0, `${hva}: overskriftene står ikke fast (${JSON.stringify(g)})`)
  krev(Math.abs(g.hode - g.o - g.kant) < 1, `${hva}: overskriftene står ved ${g.hode} px, rammens topp ved ${g.o} px`)
  const R = g.runding
  const naboer = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ dx, dy })))
  const bue = (cx: number, retning: number) => {
    const m = { x: cx + retning * (R - g.kant / 2) * Math.cos(Math.PI / 4), y: g.o + R - (R - g.kant / 2) * Math.sin(Math.PI / 4) }
    return naboer.map(({ dx, dy }) => ({ x: m.x + dx, y: m.y + dy }))
  }
  // Hjørnet utenfor rundingen og bakgrunnen like over rammens topp (klippet bort; boblenes skygge kan falle over begge).
  const punkter = [
    { x: g.v + 2, y: g.o + 2 },
    { x: g.v + 2, y: g.o - 3 },
    { x: g.h - 3, y: g.o + 2 },
    { x: g.h - 3, y: g.o - 3 },
    { x: (g.v + g.h) / 2, y: g.o + g.kant / 2 },
    ...bue(g.v + R, -1),
    ...bue(g.h - R, 1),
  ]
  const p = await piksler(side, punkter)
  const [venstre, bakV, hoyre, bakH, topp] = p
  const bak = bakV!
  const nest = (f: number[][]) => f.reduce((a, b) => (avstand(b, linje) < avstand(a, linje) ? b : a))
  const buer = [nest(p.slice(5, 14)), nest(p.slice(14, 23))]
  const feil: string[] = []
  for (const [navn, f, b] of [['venstre hjørne', venstre, bakV], ['høyre hjørne', hoyre, bakH]] as const)
    if (avstand(f!, b!) > 6) feil.push(`${navn} utenfor rundingen ${f!.join('/')}, bakgrunnen ${b!.join('/')}`)
  for (const [navn, f] of [['øverst', topp], ['buen til venstre', buer[0]], ['buen til høyre', buer[1]]] as const)
    if (avstand(f!, linje) >= Math.min(avstand(f!, flate), avstand(f!, bak))) feil.push(`${navn} ${f!.join('/')}, streken ${linje.join('/')}`)
  krev(!feil.length, `${hva}: ${feil.join('; ')}`)
  return `${hva}: avrundet (${R} px)`
}

/**
 * Skjermpikslene rett over og i rammens strek der overskriftene står fast, ved skjermens egen skalering (1,5, 2, 3):
 * hver rad skjermpiksler fra to rader over klippet til streken er jevn over bredden (bakgrunnen eller streken), aldri
 * en stripe av radene som er rullet under overskriftene (flaten, kolonnestrekene og helgeskyggen).
 */
async function stripen(side: Side, hva: string): Promise<string> {
  const flate = await farge(side, 'var(--flate)')
  const g = await side.evaluate(() => {
    const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
    const b = r.getBoundingClientRect()
    const y = Number(/inset\(([\d.]+)px/.exec(getComputedStyle(r).clipPath)?.[1] ?? 0)
    const hode = r.querySelector('thead')!.getBoundingClientRect().top
    return { fast: r.dataset.hodeFast !== undefined, v: b.left, h: b.right, o: b.top + y, hode, dpr: devicePixelRatio }
  })
  krev(g.fast && g.o > 0, `${hva}: overskriftene står ikke fast (${JSON.stringify(g)})`)
  krev(g.dpr > 1, `${hva}: skaleringen er ${g.dpr}`)
  // Fra to skjermrader over klippet til streken inntil overskriftene. Den nederste skjermraden av streken, rett over
  // overskriftenes første hele rad, tas ikke med: der kan overskriftenes egne skillelinjer (måneds- og ukeskillet) gå inn.
  const kant = Math.floor(g.o * g.dpr)
  const fra = kant - 2
  const til = Math.ceil(g.hode * g.dpr) - 2
  // Midtre del av bredden, utenfor hjørnene og skyggene til boblene.
  const x0 = Math.ceil((g.v + (g.h - g.v) * 0.1) * g.dpr)
  const x1 = Math.floor((g.h - (g.h - g.v) * 0.1) * g.dpr)
  const png: Buffer = await side.screenshot()
  const rader: number[][][] = await side.evaluate(
    async ({ b64, fra, til, x0, x1 }: { b64: string; fra: number; til: number; x0: number; x1: number }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const gk = c.getContext('2d')!
      gk.drawImage(img, 0, 0)
      const ut: number[][][] = []
      for (let y = fra; y <= til; y++) {
        const d = gk.getImageData(x0, y, x1 - x0, 1).data
        const rad: number[][] = []
        for (let i = 0; i < d.length; i += 4) rad.push([d[i]!, d[i + 1]!, d[i + 2]!])
        ut.push(rad)
      }
      return ut
    },
    { b64: png.toString('base64'), fra, til, x0, x1 },
  )
  const feil: string[] = []
  rader.forEach((rad, i) => {
    const midt = [0, 1, 2].map((k) => [...rad.map((p) => p[k]!)].sort((a, b) => a - b)[rad.length >> 1]!)
    const ujevne = rad.filter((p) => avstand(p, midt) > 8)
    if (ujevne.length) feil.push(`rad ${fra + i}: ${ujevne.length} av ${rad.length} piksler skiller seg fra ${midt.join('/')} (f.eks. ${ujevne[0]!.join('/')})`)
    else if (avstand(midt, flate) < 4) feil.push(`rad ${fra + i}: rutenettets flate ${midt.join('/')}`)
  })
  const hvor = `klippet ved skjermrad ${(g.o * g.dpr).toFixed(2)}, overskriftene ved ${(g.hode * g.dpr).toFixed(2)}`
  krev(!feil.length, `${hva}: stripe over streken (${hvor}): ${feil.slice(0, 3).join('; ')}`)
  return `${hva}: ${rader.length} skjermrader jevne (${hvor})`
}

const miljo = await apneTestmiljo()
try {
  const admin: Side = await nySide({ viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  await lagBilde(admin)
  // Måneden viser bare de fremhevede oppgavene som piller med navn (#843): Alma og Sanna er referent hver sin dag.
  for (const d of [1, 2, 3]) {
    status(id(ALMA), addDays(MAN, d), d === 2 ? 'ferie' : 'referent')
    status(id(SANNA), addDays(MAN, d), d === 2 ? 'referent' : 'hjemmekontor')
  }
  /** Lenkene til profilbildene nettleseren ber om og bildene den henter, i kontrollen. */
  const signeringer: string[] = []
  const bildehentinger = new Set<string>()
  admin.on('request', (r: Side) => {
    const u = r.url()
    if (/\/storage\/v1\/object\/sign\/avatarer$/.test(u.split('?')[0]!)) signeringer.push(u)
    else if (u.includes(`/storage/v1/object/sign/avatarer/${veraKonto}`)) bildehentinger.add(u.split('?')[0]!)
  })

  await epunkt('E1 profilbildet i månedens statuspille, initialene som reserve, ikke høyere pille og ett oppslag', async () => {
    await tilKalenderen(admin)
    await visning(admin, 'm')
    const alma = admin.locator(`.mkort[data-mal-person="${id(ALMA)}"]`).first()
    const sanna = admin.locator(`.mkort[data-mal-person="${id(SANNA)}"]`).first()
    await innen(10_000, 'bildet i Almas pille', () => alma.locator('img.kavatar__bilde').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    krev((await alma.locator('.statusikon').count()) === 1, 'statusikonet mangler i pillen')
    const reserve = sanna.locator('.kavatar')
    krev((await reserve.locator('img').count()) === 0 && (await reserve.innerText()) === 'SM', `Sannas avatar: ${await reserve.innerText()}`)
    // Rekkefølgen: statusikon, profilbilde, navn.
    const rekke = await alma.evaluate((el: HTMLElement) => [...el.children].map((c) => c.className.split(' ')[0]))
    krev(rekke[0] === 'statusikon' && rekke[1] === 'kavatar' && rekke[2] === 'mkort__navn', `rekkefølgen: ${rekke.join(', ')}`)
    // Pillens høyde er den samme som før: høyst 1,5rem (pillens minstehøyde), og avataren går ikke ut av den.
    const mal = await admin.evaluate(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const kort = [...document.querySelectorAll<HTMLElement>('.maned .mkort')]
      return {
        rem,
        hoyest: Math.max(...kort.map((k) => k.getBoundingClientRect().height)),
        utenfor: kort.filter((k) => {
          const a = k.querySelector('.kavatar')?.getBoundingClientRect()
          const b = k.getBoundingClientRect()
          return a && (a.top < b.top - 0.5 || a.bottom > b.bottom + 0.5)
        }).length,
        antall: kort.length,
      }
    })
    krev(mal.hoyest <= 1.5 * mal.rem + 0.5, `pillen er ${mal.hoyest} px høy (1,5rem = ${1.5 * mal.rem} px)`)
    krev(mal.utenfor === 0, `${mal.utenfor} avatarer går ut av pillen`)
    krev(signeringer.length >= 1 && signeringer.length <= 3, `${signeringer.length} oppslag etter lenker til profilbildene`)
    krev(bildehentinger.size === 1, `${bildehentinger.size} ulike hentinger av bildet`)
    await bilde(admin, 'e1-maned-lyst')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await vent(700)
    await bilde(admin, 'e1-maned-moerkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    return `${mal.antall} piller, høyest ${mal.hoyest} px, ${signeringer.length} lenkeoppslag`
  })

  await epunkt('E2 profilbildet ved navnet i tidslinjens fastlåste navnekolonne, initialene som reserve og like lave rader', async () => {
    await visning(admin, 'l')
    const rad = (navn: string) => admin.locator('.rutenett--tidslinje tbody th.radhode', { hasText: navn })
    await innen(10_000, 'bildet ved Almas navn', () => rad(ALMA).locator('img.kavatar__bilde').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    krev((await rad(SANNA).locator('.kavatar').innerText()) === 'SM', 'Sanna har ikke initialene')
    const mal = await admin.evaluate(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const rader = [...document.querySelectorAll<HTMLElement>('.rutenett--tidslinje tbody tr:not(.kalakt)')].map((r) => r.getBoundingClientRect().height)
      const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      ramme.scrollLeft = 4000
      const navn = ramme.querySelector('tbody .radhode')!.getBoundingClientRect().left - ramme.getBoundingClientRect().left
      return { rem, hoyest: Math.max(...rader), lavest: Math.min(...rader), navn, rullet: ramme.scrollLeft }
    })
    krev(mal.hoyest - mal.lavest <= 0.5, `radene er ulikt høye (${mal.lavest}–${mal.hoyest} px)`)
    krev(mal.hoyest <= 1.75 * mal.rem + 1.5, `radene er ${mal.hoyest} px høye (cellen er 1,75rem = ${1.75 * mal.rem} px)`)
    krev(mal.rullet > 0 && mal.navn >= 0 && mal.navn <= 2, `navnekolonnen står ${mal.navn} px inn etter ${mal.rullet} px rulling`)
    await trykkTast(admin, 't')
    await vent(400)
    await bilde(admin, 'e2-tidslinje-lyst')
    return `rader ${mal.hoyest} px`
  })

  await epunkt('E3 tidslinjens sidemarger like store på begge sider, regnet fra et åpent chatpanel, og chatboblen aldri over rutenettet', async () => {
    const mal = () =>
      admin.evaluate(() => {
        const rammen = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const ramme = rammen.getBoundingClientRect()
        // Det som er rullet over de faste overskriftene, er klippet bort (#902): den synlige toppen.
        const klipp = Number(/inset\(([\d.]+)px/.exec(getComputedStyle(rammen).clipPath)?.[1] ?? 0)
        const prove = document.createElement('div')
        prove.style.width = 'var(--kal-tidslinje-sidemarg)'
        document.querySelector('.kalender')!.append(prove)
        const sidemarg = prove.getBoundingClientRect().width
        prove.remove()
        const panel = document.querySelector('.chatmeny[data-apen]')?.getBoundingClientRect()
        const boble = document.querySelector('.chatboble:not([hidden])')?.getBoundingClientRect()
        return {
          v: ramme.left,
          h: document.documentElement.clientWidth - ramme.right,
          o: ramme.top + klipp,
          u: ramme.bottom,
          sidemarg,
          rullefelt: innerWidth - document.documentElement.clientWidth,
          panel: panel ? panel.right : null,
          boble: boble ? { v: boble.left, h: boble.right, o: boble.top, u: boble.bottom } : null,
          side: document.documentElement.scrollWidth,
          vindu: document.documentElement.clientWidth,
        }
      })
    const ut: string[] = []
    for (const [bredde, hoyde] of [
      [1100, 800],
      [1440, 900],
      [1920, 1080],
    ] as const) {
      await admin.setViewportSize({ width: bredde, height: hoyde })
      await vent(400)
      const m = await mal()
      const hva = `${bredde} px`
      krev(m.boble, `${hva}: chatboblen vises ikke (chatten er av?)`)
      krev(Math.abs(m.v - m.h) <= 1, `${hva}: ulik sidemarg (${m.v} til venstre, ${m.h} til høyre)`)
      krev(m.v <= m.sidemarg + 1 && m.v >= m.sidemarg - m.rullefelt / 2 - 1, `${hva}: ${m.v} px marg, sidemargen er ${m.sidemarg} px`)
      krev(m.side <= m.vindu, `${hva}: siden ruller sidelengs (${m.side} px i ${m.vindu} px)`)
      ut.push(`${hva}: ${Math.round(m.v)}/${Math.round(m.h)}`)
      if (bredde === 1440) await bilde(admin, 'e3-tidslinje-1440')
    }
    // Chatboblen står øverst og aldri over rutenettet, heller ikke når siden er rullet helt ned, i lave vinduer og med større skrift.
    for (const [hoyde, skrift] of [
      [900, '100%'],
      [640, '100%'],
      [900, '125%'],
    ] as const) {
      await admin.setViewportSize({ width: 1440, height: hoyde })
      await admin.evaluate((f: string) => {
        document.documentElement.style.fontSize = f
        window.scrollTo(0, document.documentElement.scrollHeight)
      }, skrift)
      await vent(400)
      const m = await mal()
      const over = m.boble && m.boble.u > m.o && m.boble.h > m.v && m.boble.o < m.u
      krev(!over, `${hoyde} px høyt, skrift ${skrift}: chatboblen (${JSON.stringify(m.boble)}) står over rutenettet (${Math.round(m.v)}, ${Math.round(m.o)})`)
      ut.push(`boblen fri ved ${hoyde} px/${skrift}`)
    }
    await admin.evaluate(() => {
      document.documentElement.style.fontSize = ''
      window.scrollTo(0, 0)
    })
    await admin.setViewportSize({ width: 1440, height: 900 })
    // Åpent chatpanel: margen regnes fra panelet, høyre marg uendret.
    await admin.locator('button.chatboble').click()
    await innen(5_000, 'chatpanelet', async () => (await admin.locator('.chatmeny[data-apen]').count()) > 0)
    await vent(500)
    const m = await mal()
    krev(m.panel !== null, 'chatpanelet står ikke åpent')
    const chatplass = await admin.evaluate(() => {
      const prove = document.createElement('div')
      prove.style.width = 'var(--chatplass)'
      document.body.append(prove)
      const b = prove.getBoundingClientRect().width
      prove.remove()
      return b
    })
    krev(Math.abs(m.v - chatplass - m.h) <= 1, `med chatpanelet: ${m.v - chatplass} px fra panelet, ${m.h} px til høyre`)
    krev(m.v > m.panel!, `rutenettet (${m.v}) står under chatpanelet (${m.panel})`)
    krev(m.side <= m.vindu, 'siden ruller sidelengs med chatpanelet åpent')
    await bilde(admin, 'e3-tidslinje-chatpanel')
    await admin.locator('button.chatpanel__lukk').click()
    await innen(5_000, 'chatpanelet lukket', async () => (await admin.locator('.chatmeny[data-apen]').count()) === 0)
    ut.push(`chatpanel ${Math.round(m.v - chatplass)}/${Math.round(m.h)}`)
    return ut.join('; ')
  })

  await epunkt('E8 tidslinjens nederste rad med rette hjørner, også i den fastlåste navnekolonnen, uten hull i hjørnet når tidslinjen rulles', async () => {
    gjeldende = admin
    await admin.setViewportSize({ width: 1440, height: 900 })
    await tilKalenderen(admin)
    await visning(admin, 'l')
    // Playwright skjuler rullefeltene. Plassen det vannrette rullefeltet tar under den nederste raden i en vanlig nettleser,
    // lages her med luft nederst i rammen, så den nederste raden ikke ligger inntil rammen og hjørnet ses i skjermbildet.
    await admin.addStyleTag({ content: '.tidslinje__ramme { padding-bottom: var(--rullefelt-bredde) }' })
    const ut: string[] = []
    for (const tema of ['light', 'dark'] as const) {
      await admin.emulateMedia({ colorScheme: tema })
      const m = await admin.evaluate(() => {
        const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        ramme.scrollLeft = ramme.scrollWidth
        ramme.scrollTop = ramme.scrollHeight
        ramme.scrollIntoView({ block: 'end' })
        const rader = ramme.querySelectorAll<HTMLElement>('.rutenett--tidslinje tbody tr')
        const celler = [...rader[rader.length - 1]!.children] as HTMLElement[]
        const runde = celler.filter((c) => {
          const st = getComputedStyle(c)
          return [st.borderBottomLeftRadius, st.borderBottomRightRadius].some((r) => parseFloat(r) > 0)
        })
        return { celler: celler.length, runde: runde.map((c) => c.className || c.tagName), rullet: ramme.scrollLeft }
      })
      krev(m.celler > 1 && m.rullet > 0, `${tema}: ${m.celler} celler i nederste rad, rullet ${m.rullet} px`)
      krev(m.runde.length === 0, `${tema}: avrundede hjørner i nederste rad (${m.runde.join(', ')})`)
      await bilde(admin, `e8-tidslinje-nederste-rad-${tema === 'light' ? 'lyst' : 'moerkt'}`)
      ut.push(`${tema}: ${m.celler} celler, rette hjørner`)
    }
    await admin.emulateMedia({ colorScheme: 'light' })
    return ut.join('; ')
  })

  await epunkt('E9 tidslinjen går over årsskiftet: Neste og Forrige blar én måned, også fra desember til januar og tilbake (#894)', async () => {
    gjeldende = admin
    await admin.setViewportSize({ width: 1440, height: 900 })
    // Desember i år, så Neste går over årsskiftet.
    const aar = Number(new Date().toISOString().slice(0, 4))
    await tilKalenderen(admin, `#/personal/kalender/dag/${aar}-12-01`)
    await visning(admin, 'l')
    const tittel = async () => (await admin.locator('.kal__tittel').innerText()).split('\n')[0]!
    /** Datoen tidslinjen regner som den synlige (52 px til høyre for navnekolonnen), og årstallet i hjørnet. */
    const sikt = () =>
      admin.evaluate(() => {
        const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const kant = ramme.querySelector<HTMLElement>('tbody .radhode')!.getBoundingClientRect().right + 52
        const forste = [...ramme.querySelectorAll<HTMLElement>('[data-dato-hode]')].find((h) => h.getBoundingClientRect().right > kant)
        return { forste: forste?.dataset.datoHode, aar: ramme.querySelector('.tidslinje__aar')?.textContent }
      })
    const ut: string[] = []
    for (const [knapp, mal, navn] of [
      ['Neste', `${aar + 1}-01-01`, 'neste'],
      ['Forrige', `${aar}-12-01`, 'forrige'],
      ['Neste', `${aar + 1}-01-01`, 'neste-igjen'],
    ] as const) {
      const for_ = await tittel()
      await admin.getByRole('button', { name: knapp, exact: true }).click()
      await innen(5_000, `${knapp}: ny måned`, async () => (await tittel()) !== for_)
      await innen(5_000, `${knapp}: ${mal} først`, async () => (await sikt()).forste === mal)
      const m = await sikt()
      krev(m.aar === mal.slice(0, 4), `årstallet i hjørnet er ${m.aar}, ikke ${mal.slice(0, 4)}`)
      ut.push(`${knapp} → ${await tittel()}: ${m.forste}, ${m.aar}`)
      await bilde(admin, `e9-tidslinje-${navn}`)
    }
    // «I dag» går fortsatt til dagens dato.
    await trykkTast(admin, 't')
    await innen(5_000, 'tilbake til i dag', async () => (await admin.locator('.tidslinje__dato.idag').count()) > 0 && (await tittel()) !== `Januar ${aar + 1}`)
    return ut.join('; ')
  })

  await epunkt('E10 radhøyden i navnekolonnen (#943) og zoom/panorering i tidsradene, husket på enheten (#859)', async () => {
    gjeldende = admin
    await admin.setViewportSize({ width: 1440, height: 900 })
    const nokler = ['personal.kalender.tidslinje.radhoyde', 'personal.kalender.tidslinje.kolonnebredde']
    await admin.evaluate((n: string[]) => n.forEach((k) => localStorage.removeItem(k)), nokler)
    await tilKalenderen(admin)
    await visning(admin, 'l')
    /** Høydene på tidsradene og den første medarbeiderraden, bredden på en dag og hvor tidsradene står i rammen. */
    const mal = () =>
      admin.evaluate(() => {
        const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
        const hode = [...ramme.querySelectorAll<HTMLElement>('thead tr')].map((r) => r.getBoundingClientRect().height)
        const rad = ramme.querySelector<HTMLElement>('tbody tr:not(.kalakt)')!.getBoundingClientRect().height
        const akt = ramme.querySelector<HTMLElement>('tbody tr.kalakt')?.getBoundingClientRect().height ?? null
        // Bredden uten kantene (ukegrensen er tykkere).
        const dag = ramme.querySelector<HTMLElement>('[data-dato-hode]:not(.ukestart)')!.clientWidth
        // Cellene står fast (sticky), ikke radene selv.
        const topp = ramme.querySelector<HTMLElement>('[data-dato-hode]')!.getBoundingClientRect().top - ramme.getBoundingClientRect().top
        return { hode, rad, akt, dag, topp, rull: ramme.scrollTop, hoyde: ramme.style.getPropertyValue('--tidslinje-hoyde'), bredde: ramme.style.getPropertyValue('--tidslinje-bredde') }
      })
    const for_ = await mal()
    const ut: string[] = [`før: rad ${for_.rad} px, dag ${for_.dag} px`]


    // Håndtaket under rammen synes ikke og tar ingen plass (#943); radhøyden endres i navnekolonnen.
    const plass = await admin.evaluate(() => {
      const h = document.querySelector<HTMLElement>('.tidslinje__flate > .kanthandtak')!
      return { synlig: getComputedStyle(h).opacity, luft: getComputedStyle(h.parentElement!).paddingBottom }
    })
    krev(plass.synlig === '0' && plass.luft === '0px', `håndtaket synes eller tar plass: ${JSON.stringify(plass)}`)
    const navn = admin.locator('.tidslinje__ramme tbody tr:not(.kalakt) > th').first()
    await navn.scrollIntoViewIfNeeded()
    const nb = (await navn.boundingBox())!
    await admin.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 12; i++) await admin.mouse.move(nb.x + nb.width / 2 + i * 60, nb.y + nb.height / 2)
    await admin.mouse.up()
    await vent(300)
    const hoy = await mal()
    krev(hoy.hoyde === '3', `radhøyden etter draget: ${hoy.hoyde}`)
    krev(hoy.rad >= 2.8 * for_.rad, `raden er ${hoy.rad} px, var ${for_.rad} px`)
    if (for_.akt !== null) krev(hoy.akt! >= 2.8 * for_.akt, `aktivitetsraden er ${hoy.akt} px, var ${for_.akt} px`)
    krev(hoy.hode.every((h: number, i: number) => Math.abs(h - for_.hode[i]!) < 0.5), `tidsradene endret høyde: ${for_.hode.join('/')} → ${hoy.hode.join('/')}`)
    ut.push(`høyde 3: rad ${hoy.rad} px, tidsrader ${hoy.hode.join('/')} px`)
    // Med høye rader ruller siden, ikke rammen (ett loddrett rulleområde, #902), og tidsradene står fast øverst i
    // den synlige delen av rammen når siden er rullet ned til midt i den.
    await admin.evaluate(() => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!.getBoundingClientRect()
      window.scrollBy(0, r.top + r.height / 2 - innerHeight / 3)
    })
    await vent(300)
    const nede = await admin.evaluate(() => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      const klipp = Number(/inset\(([\d.]+)px/.exec(getComputedStyle(r).clipPath)?.[1] ?? 0)
      return {
        rull: r.scrollTop,
        oy: getComputedStyle(r).overflowY,
        // Klippet går til rammens ytterkant over tidsradene, der streken tegnes på nytt.
        synlig: r.getBoundingClientRect().top + klipp + r.clientTop,
        hode: r.querySelector<HTMLElement>('thead tr')!.getBoundingClientRect().top,
        side: scrollY,
      }
    })
    krev(nede.side > 0 && nede.rull === 0 && nede.oy === 'hidden', `siden skal rulle loddrett, ikke rammen: ${JSON.stringify(nede)}`)
    krev(Math.abs(nede.hode - nede.synlig) < 1.5, `tidsradene står ved ${nede.hode} px, den synlige toppen av rammen ved ${nede.synlig} px`)
    await bilde(admin, 'e10-hoye-rader-rullet')
    await admin.evaluate(() => window.scrollTo(0, 0))

    // Zoom: dra ned fra i dag; dagen blir stående under pekeren.
    const idag = admin.locator('.tidslinje__dato.idag')
    await idag.scrollIntoViewIfNeeded()
    const ib = (await idag.boundingBox())!
    const x = ib.x + ib.width / 2
    const y = ib.y + ib.height / 2
    await admin.mouse.move(x, y)
    await admin.mouse.down()
    for (let i = 1; i <= 10; i++) await admin.mouse.move(x, y + i * 15)
    await admin.mouse.up()
    await vent(300)
    const zoom = await mal()
    krev(Math.abs(Number(zoom.bredde) - Math.E) < 0.05, `zoomen etter 150 px ned: ${zoom.bredde}`)
    // Ingen død sone: dagen blir bredere i takt med zoomen fra standardbredden (kanten regnes ikke med).
    krev(Math.abs(zoom.dag / for_.dag - Math.E) < 0.05, `dagen er ${zoom.dag} px, var ${for_.dag} px (faktor ${Math.E.toFixed(2)})`)
    const etter = (await idag.boundingBox())!
    krev(etter.x <= x && x <= etter.x + etter.width, `i dag (${etter.x}–${etter.x + etter.width}) står ikke under pekeren (${x})`)
    krev((await admin.locator('.kalender .rutenett--tidslinje').count()) > 0, 'draget åpnet dagen i stedet for å zoome')
    ut.push(`zoom ${zoom.bredde}: dag ${zoom.dag} px, i dag under pekeren`)
    await bilde(admin, 'e10-zoomet')

    // Panorering: dra 300 px til venstre i ukeraden; tidslinjen følger pekeren.
    const rull = () => admin.evaluate(() => document.querySelector<HTMLElement>('.tidslinje__ramme')!.scrollLeft)
    const r0 = await rull()
    const uke = (await admin.locator('.tidslinje__uke.denne-uka').boundingBox())!
    // I dag står like til høyre for navnekolonnen, så uka kan begynne bak den: grip den synlige delen.
    const navnekant = await admin.evaluate(() => {
      const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      return r.getBoundingClientRect().left + (Number(r.dataset.rull) || 0)
    })
    const ux = Math.max(uke.x, navnekant) + 20
    await admin.mouse.move(ux, uke.y + uke.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 10; i++) await admin.mouse.move(ux - i * 30, uke.y + uke.height / 2)
    await admin.mouse.up()
    await vent(300)
    const r1 = await rull()
    krev(Math.abs(r1 - r0 - 300) < 3, `rullet ${r1 - r0} px etter 300 px drag`)
    krev((await admin.locator('.kalender .rutenett--tidslinje').count()) > 0, 'draget åpnet uka i stedet for å panorere')
    ut.push(`panorert ${r1 - r0} px`)

    // Zoom og panorering samtidig, også ut: datoen man tok tak i, står under pekeren i hvert steg (Peder 10.12).
    await admin.getByRole('group', { name: 'Hopp til måned' }).getByRole('button', { name: 'Jun' }).click()
    // Hoppet ruller mykt; vent til rullingen står stille.
    let forrige = -1
    await innen(10_000, 'rullingen til juni stanser', async () => {
      await vent(250)
      const naa = await rull()
      const stille = naa === forrige
      forrige = naa
      return stille
    })
    const midt = await admin.evaluate(() => {
      const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!.getBoundingClientRect()
      const x = ramme.left + ramme.width / 2
      const el = [...document.querySelectorAll<HTMLElement>('.tidslinje__ramme [data-dato-hode]')].find((h) => {
        const r = h.getBoundingClientRect()
        return r.left <= x && x < r.right
      })!
      const r = el.getBoundingClientRect()
      return { dato: el.dataset.datoHode!, x: r.left + r.width * 0.3, y: r.top + r.height / 2 }
    })
    // Som en lang periode i en full kalender: en pille som i et øyeblikk har bredden fra før zoomen, og går forbi
    // slutten av året. Den gjør innholdet bredere enn dagene, og zoomen skal ikke regne med den (Peder 10.12).
    await admin.evaluate(() => {
      const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      const etterslep = document.createElement('div')
      etterslep.className = 'qa-etterslep'
      etterslep.style.cssText = `position:absolute;top:0;left:${ramme.querySelector('table')!.offsetWidth}px;width:4000px;height:1px;pointer-events:none`
      ramme.append(etterslep)
    })
    /** Hvor langt pekeren står utenfor datoen den tok tak i (0 når den står over den). */
    const avvik = (px: number) =>
      admin.evaluate(
        ([d, px]: [string, number]) => {
          const r = document.querySelector<HTMLElement>(`.tidslinje__ramme [data-dato-hode="${d}"]`)!.getBoundingClientRect()
          return Math.max(0, r.left - px, px - r.right)
        },
        [midt.dato, px] as [string, number],
      )
    let px = midt.x
    let py = midt.y
    let verst = 0
    await admin.mouse.move(px, py)
    await admin.mouse.down()
    // Opp og til venstre (ut), ned og til høyre (inn), og opp og til høyre (ut igjen).
    for (const [dx, dy, steg] of [
      [-12, -12, 12],
      [15, 18, 16],
      [10, -14, 14],
    ] as const) {
      for (let i = 0; i < steg; i++) {
        px += dx
        py += dy
        await admin.mouse.move(px, py)
        await vent(60)
        verst = Math.max(verst, await avvik(px))
      }
    }
    await admin.mouse.up()
    await vent(300)
    await admin.evaluate(() => document.querySelector('.qa-etterslep')?.remove())
    krev(verst <= 2, `${midt.dato} gled ${verst} px vekk fra pekeren under zoom og panorering`)
    ut.push(`diagonalt drag fra ${midt.dato}: høyst ${verst} px fra pekeren`)

    // Husket på enheten etter ny innlasting.
    const sist = (await mal()).bredde
    await admin.reload()
    await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await tilKalenderen(admin)
    await visning(admin, 'l')
    const igjen = await mal()
    krev(igjen.hoyde === '3' && igjen.bredde === sist, `etter innlasting: høyde ${igjen.hoyde}, bredde ${igjen.bredde} (var ${sist})`)
    await admin.emulateMedia({ colorScheme: 'dark' })
    await vent(500)
    await bilde(admin, 'e10-husket-moerkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    await admin.evaluate((n: string[]) => n.forEach((k) => localStorage.removeItem(k)), nokler)
    ut.push('husket etter innlasting')
    await admin.reload()
    await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    await tilKalenderen(admin)
    await visning(admin, 'l')
    // Til slutt, med standardstørrelsene igjen: uten peker (berøringsskjerm) står ikke «+» i aktivitetsraden, og dagen er standardcellen bred, som før zoomen.
    const cdp = await admin.context().newCDPSession(admin)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await vent(300)
    const beroring = await admin.evaluate(() => {
      const ramme = document.querySelector<HTMLElement>('.tidslinje__ramme')!
      const prove = document.createElement('div')
      prove.style.width = 'var(--kal-tidslinje-celle)'
      ramme.append(prove)
      const celle = prove.getBoundingClientRect().width
      prove.remove()
      return { celle, dag: ramme.querySelector<HTMLElement>('[data-dato-hode]:not(.ukestart)')!.clientWidth, hover: matchMedia('(hover: none)').matches }
    })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await cdp.detach()
    krev(beroring.hover, 'berøringsskjermen ble ikke etterlignet')
    krev(Math.abs(beroring.dag - beroring.celle) <= 1, `uten peker er dagen ${beroring.dag} px, standardcellen ${beroring.celle} px`)
    ut.push(`uten peker: dag ${beroring.dag} px`)
    return ut.join('; ')
  })

  await epunkt('E11 rammens avrundede hjørner øverst når overskriftene står fast, i tidslinjen og uka, lyst og mørkt tema', async () => {
    gjeldende = admin
    const ut: string[] = []
    await admin.setViewportSize({ width: 1440, height: 900 })
    // Høye rader, så siden ruller langt ned i tidslinjen (som etter et drag i navnekolonnen).
    await admin.evaluate(() => localStorage.setItem('personal.kalender.tidslinje.radhoyde', '3'))
    await admin.reload()
    await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
    try {
      for (const [visn, hoyde] of [
        ['l', 900],
        ['u', 480],
      ] as const) {
        await admin.setViewportSize({ width: 1440, height: hoyde })
        await tilKalenderen(admin)
        await visning(admin, visn)
        for (const tema of ['light', 'dark'] as const) {
          await admin.emulateMedia({ colorScheme: tema })
          await admin.evaluate(() => {
            const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
            r.scrollLeft = (r.scrollWidth - r.clientWidth) / 2
            window.scrollTo(0, 0)
            const b = r.getBoundingClientRect()
            window.scrollBy(0, b.top + Math.min(b.height / 2, b.height - innerHeight / 2))
          })
          await vent(500)
          const navn = `${visn === 'l' ? 'tidslinjen' : 'uka'} ${hoyde} px ${tema === 'light' ? 'lyst' : 'moerkt'}`
          await bilde(admin, `e11-${navn.replace(/ /g, '-')}`)
          ut.push(await toppen(admin, navn))
        }
      }
      await admin.emulateMedia({ colorScheme: 'light' })
      await admin.setViewportSize({ width: 1440, height: 900 })
      // Skjermer med høyere skalering (Windows med 150 %, mobil): ingen stripe av radene over streken.
      for (const [navn, valg, visninger] of [
        ['PC 150 %', { viewport: { width: 1440, height: 480 }, deviceScaleFactor: 1.5 }, ['l', 'u']],
        ['PC 200 %', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, ['l']],
        ['mobil 3x', { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, ['l']],
      ] as const) {
        const side = await nySide(valg)
        gjeldende = side
        try {
          await side.evaluate(() => localStorage.setItem('personal.kalender.tidslinje.radhoyde', '3'))
          await tilKalenderen(side)
          for (const visn of visninger) {
            await visning(side, visn)
            // Stripen kom og gikk med brøkdelen av rullingen (skjermpikslene), så hver brøkdel prøves.
            let prover = 0
            for (const brok of [0, 0.17, 0.34, 0.5, 0.67, 0.84]) {
              await side.evaluate((b0: number) => {
                const r = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')!
                r.scrollLeft = (r.scrollWidth - r.clientWidth) / 2
                window.scrollTo(0, 0)
                const b = r.getBoundingClientRect()
                window.scrollTo(0, Math.floor(b.top + Math.min(b.height * 0.4, b.height - innerHeight / 2)) + b0)
              }, brok)
              await vent(300)
              const hva = `${navn} ${visn === 'l' ? 'tidslinjen' : 'uka'} +${brok}`
              if (!brok) await bilde(side, `e11-${navn.replace(/[ %]+/g, '-')}-${visn === 'l' ? 'tidslinjen' : 'uka'}`)
              await stripen(side, hva)
              prover++
            }
            ut.push(`${navn} ${visn === 'l' ? 'tidslinjen' : 'uka'}: ingen stripe i ${prover} rulleposisjoner`)
          }
        } finally {
          await side.context().close()
          gjeldende = admin
        }
      }
    } finally {
      await admin.emulateMedia({ colorScheme: 'light' })
      await admin.evaluate(() => {
        localStorage.removeItem('personal.kalender.tidslinje.radhoyde')
        window.scrollTo(0, 0)
      })
      await admin.setViewportSize({ width: 1440, height: 900 })
    }
    return ut.join('; ')
  })

  await epunkt('E7 ingen feil i konsollen', async () => {
    krev(!konsoll.length, `feil i konsollen: ${konsoll.join(' / ')}`)
  })
  await admin.context().close()

  for (const [dag, helg, navn] of [
    [FRE, false, 'fredag'],
    [SON, true, 'søndag'],
  ] as const) {
    await epunkt(`E4 dagens kontur sammenhengende når i dag er siste viste dag (${navn}), med og uten aktivitetsraden`, async () => {
      serverdato(dag)
      const side: Side = await nySide({ viewport: { width: 1440, height: 900 } })
      gjeldende = side
      const ut: string[] = []
      try {
        await tilKalenderen(side)
        await visning(side, 'u')
        const helgVises = async () => (await side.locator('.rutenett--uke thead th', { hasText: /^Lør/ }).count()) > 0
        if ((await helgVises()) !== helg) {
          await side.getByRole('button', { name: 'Helg', exact: true }).click()
          await innen(5_000, 'helgen', async () => (await helgVises()) === helg)
        }
        for (const medRad of [false, true]) {
          settBryter(medRad ? 'utprøving' : 'av')
          await tilKalenderen(side)
          if (medRad) await visSomKollega(side, ALMA)
          await visning(side, 'u')
          // Bryteren leses på nytt når appen henter den; vent til raden er der (eller borte).
          await innen(20_000, `aktivitetsraden ${medRad ? 'vises' : 'er borte'}`, async () => (await side.locator('.rutenett--uke tbody tr.kalakt').count()) > 0 === medRad)
          if (medRad) krev(await side.locator('.rutenett--uke tbody tr.kalakt td.idag').count(), 'aktivitetsradens celle i dag har ikke markeringen')
          for (const tema of ['light', 'dark'] as const) {
            await side.emulateMedia({ colorScheme: tema })
            await vent(700)
            const n = await konturen(side, `${navn}, ${medRad ? 'med' : 'uten'} aktivitetsraden, ${tema === 'dark' ? 'mørkt' : 'lyst'}`)
            ut.push(`${medRad ? 'med' : 'uten'} rad ${tema === 'dark' ? 'mørkt' : 'lyst'}: ${n} punkter`)
            await bilde(side, `e4-kontur-${navn}-${medRad ? 'med' : 'uten'}-rad-${tema === 'dark' ? 'moerkt' : 'lyst'}`)
          }
          await side.emulateMedia({ colorScheme: 'light' })
          if (medRad) glemVisSom(s, adminId)
        }
        if (navn === 'fredag') {
          settBryter(FOR)
          await tilKalenderen(side)
          await visning(side, 'u')
          for (const tema of ['light', 'dark'] as const) {
            await side.emulateMedia({ colorScheme: tema })
            await vent(700)
            ut.push(await datopillen(side, tema === 'dark' ? 'moerkt' : 'lyst'))
          }
        }
      } catch (e) {
        await bilde(side, `feil-E4-${navn}`)
        throw e
      } finally {
        serverdato()
        settBryter(FOR)
        glemVisSom(s, adminId)
        await side.context().close()
      }
      return ut.join('; ')
    })
  }

  await epunkt('E6 smal berøringsskjerm, mørkt tema og større skrift: profilbildene i månedslisten og navnekolonnen, uten sidelengs rulling', async () => {
    const mobil: Side = await nySide({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' })
    gjeldende = mobil
    try {
      await tilKalenderen(mobil)
      await mobil.evaluate(() => (document.documentElement.style.fontSize = '118.75%'))
      await visning(mobil, 'm')
      const alma = mobil.locator(`.mkort[data-mal-person="${id(ALMA)}"]`).first()
      await alma.scrollIntoViewIfNeeded()
      await innen(10_000, 'bildet i Almas pille', () => alma.locator('img.kavatar__bilde').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
      const m = await mobil.evaluate(() => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const kort = [...document.querySelectorAll<HTMLElement>('.maned .mkort')].filter((k) => k.offsetParent)
        return { rem, hoyest: Math.max(...kort.map((k) => k.getBoundingClientRect().height)), side: document.documentElement.scrollWidth, vindu: document.documentElement.clientWidth }
      })
      krev(m.hoyest <= 2.25 * m.rem + 0.5, `pillen er ${m.hoyest} px høy (2,25rem = ${2.25 * m.rem} px)`)
      krev(m.side <= m.vindu, `måneden ruller sidelengs (${m.side} px i ${m.vindu} px)`)
      await bilde(mobil, 'e6-mobil-maned-moerkt')
      await visning(mobil, 'l')
      await innen(10_000, 'bildet ved Almas navn', () =>
        mobil.locator('.rutenett--tidslinje tbody th.radhode', { hasText: 'Alma' }).locator('img.kavatar__bilde').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0),
      )
      const a = await mobil.evaluate(() => {
        const prove = document.createElement('div')
        prove.style.width = 'var(--kal-tidslinje-celle)'
        document.querySelector('.tidslinje__ramme')!.append(prove)
        const celle = prove.getBoundingClientRect().width
        prove.remove()
        return {
          side: document.documentElement.scrollWidth,
          vindu: document.documentElement.clientWidth,
          celle,
          // Hele kolonnebredden, som standardcellen (clientWidth trekker fra kanten og runder ned, #889).
          dag: document.querySelector<HTMLElement>('.tidslinje__ramme [data-dato-hode]:not(.ukestart)')!.getBoundingClientRect().width,
        }
      })
      krev(a.side <= a.vindu, `tidslinjen ruller siden sidelengs (${a.side} px i ${a.vindu} px)`)
      // Uten peker står ikke «+» i aktivitetsraden, så dagen er standardcellen bred, som før zoomen (#859).
      krev(Math.abs(a.dag - a.celle) <= 1, `dagen er ${a.dag} px uten peker, standardcellen ${a.celle} px`)
      await bilde(mobil, 'e6-mobil-tidslinje-moerkt')
      return `pille ${m.hoyest} px med ${m.rem} px rem; dag i tidslinjen ${a.dag} px (celle ${a.celle} px)`
    } finally {
      await mobil.context().close()
    }
  })

} finally {
  await miljo.avslutt()
  await rydd()
}
rapport()
