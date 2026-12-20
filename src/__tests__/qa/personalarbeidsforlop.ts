/**
 * Ett sammenhengende arbeidsforløp i personalkalenderen (P7b,
 * `docs/personal.md` §8.11 og `docs/personal-design.md` §5–6) i det lokale
 * testmiljøet (docs/qa-testmiljo.md), slik en bruker ville gått gjennom det i
 * Sandkasse, med bare syntetiske kontoer og medarbeidere. `qa-admin` er lokal
 * administrator og spiller rollene med «Vis som»: kollegaen er den syntetiske
 * Alma Berg, og vaktplanansvarlig er rollen uten egen medarbeider.
 *
 * Forløpet går over mandag–fredag i den første hele arbeidsuka etter i dag
 * uten helligdag og innenfor én måned (D0–D4, `arbeidsuke.ts`), så det er det
 * samme uansett dagen det kjøres, og gås gjennom tre ganger, hver gang fra
 * samme utgangspunkt:
 *
 * Med mus på vanlig skjerm (A1–A8):
 * - A1 kollegaen registrerer Ferie D3–D4 med flervalg og Ønske om fri D2;
 * - A2 vaktplanansvarlig lager forslag for D0–D4 i fanen Vaktfordeling;
 *   kladden står stiplet i kalenderen, og ferien er respektert;
 * - A3 en manuell justering i kladden: Alma overtar en vakt D0;
 * - A4 «Hvordan fordeles vaktene?» og vaktbelastningen; endringene åpner
 *   ingen vurdering;
 * - A5 «Publiser forslag» (med bekreftelsen av udekkede plasser når det
 *   trengs): vaktene er operative, kladden er borte;
 * - A6 kollegaen ser vaktene i kalenderen, i «Min plan» og i «Dagen i
 *   dag» og panelet «Ukens aktiviteter» på forsiden, og ingen kladd;
 * - A7 to publiserte vakter byttes ved flytting i uka med «Bytt vaktdager»,
 *   og Angre setter dem tilbake;
 * - A8 nederst i «Min plan»: «Varsle meg om endringer i planen min» og en påminnelse
 *   lagres og står etter ny innlasting (pushen selv: kalendervarslernettleser.ts).
 *
 * Bare tastatur på vanlig skjerm (A9–A13), med tastaturmønstrene fra K2/K7 i
 * personalkalendernettleser.ts: T og piltastene til cellen, Enter, Tab og
 * Escape, og Flytt i statusboblen; også «Vis som», fanene, datofeltene og
 * bryterne.
 *
 * Smal skjerm med berøring, lyst og mørkt tema (A14–A17): registrere status i
 * bunnarket, flytte en status med langt trykk og dra (og at et kort trykk
 * bare åpner bunnarket), velge et område med langt trykk i «Velg flere»
 * (A15b, uten drag), Vaktfordeling med forslag, «Hvordan fordeles vaktene?»
 * og vaktbelastningen, publisering, «Min plan» med påminnelsesvalgene (én
 * rad per påminnelse) og de samme under bjella (som før, med «kl.»), og
 * forsiden; ingen side ruller sidelengs, ingenting står utenfor skjermen, og
 * valglistene kutter ikke teksten (K-UI-3).
 *
 * A18 ingen rester: alt kjøringen la inn, fjernes, og bare det. Før første
 * endring leses det kjøringen kan berøre: registreringene, datolåsene og
 * varselkøen i Sandkasse D0–D4, kladden (det må ikke stå noen fra før),
 * publisert omfang, administratorens «Vis som», påminnelser, varselvalg,
 * planlagte varsler og kalenderinnstillinger, og høyeste id for
 * publiseringene og endringsloggen. Mellom gjennomgangene og til slutt settes
 * de tilbake nøyaktig (rader kjøringen la til, fjernes; rader den endret,
 * settes tilbake), og A18 kontrollerer et avtrykk av alt dette og hele
 * Sandkasses registreringer og medarbeidere mot avtrykket før kjøringen.
 *
 * Testforutsetningene (`forutsetningene`) kontrolleres før noe endres: ingen kladd i Sandkasse, pilotoppsettet hver dag
 * D0–D4, og de syntetiske medarbeiderne med de samme kvalifikasjonene og uten vaktandel. Er en ikke oppfylt, begynner
 * ikke kjøringen. Smal skjerm (A14–A17) går med bare berøring (K-UI-2).
 *
 * `QA_PUNKTER=A9` (eller flere, med komma) kjører bare gjennomgangene med de
 * punktene, hele; A18 kjøres alltid. `QA_AVBRYT_ETTER=A2` avbryter kjøringen
 * med vilje etter punktet (for eksempel med en kladd i Sandkasse), så
 * ryddingen og A18 kan kontrolleres etter et avbrudd.
 *   QA_SKJERMBILDER=<mappe> npx vite-node src/__tests__/qa/personalarbeidsforlop.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, todayIn } from '@delt/personal/dates'
import { DRAG } from '../../personal/kalender/drag'
import { dato } from '../../personal/kalender/visning'
import { arbeidsuke, manederMellom, ukerMellom } from './arbeidsuke'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { bilde, byttFagmiljo, glemVisSom, GRUNN, innen, kalenderhjelp, krev, logg, punkt, rapport, SANDKASSE, sikreSandkasse, vent, type Side } from './personalhjelp'
import { medPush } from './pushhjelp'
import { apneTestmiljo, type Testmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)
let miljo: Testmiljo | undefined
const h = kalenderhjelp(s, sandkasse, () => miljo!.url)
const { sql, id, statusI, kladdcelle, kladden, celle, boble, tilKalenderen, settStatus, angreNavn, angreEtter, lukkBoble, visSomKollega, avsluttVisSom, tilVaktfordelingen } = h

const ALMA = 'Alma Berg'
const I_DAG = todayIn('Europe/Oslo')
/** Perioden forslaget lages for: mandag–fredag i én uke og én måned, etter i dag (`arbeidsuke`). */
const D = arbeidsuke(I_DAG)
const [D0, D1, D2, D3, D4] = D
const VAKTNAVN: Record<string, string> = { vakt1: 'Vakt 1', vakt2: 'Vakt 2' }

// --- Utgangspunktet og ryddingen ---------------------------------------------------------------------

/** Radene i en tabell som passer til filteret (med tabellen som `x`), slik de er nå. */
interface Speil {
  tabell: string
  filter: string
  rader: string
}
const speil = (tabell: string, filter: string): Speil => ({
  tabell,
  filter,
  rader: lokalSql(s, `select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]') from ${tabell} x where ${filter}`),
})
/** SQL som fjerner rader som ikke var der, og legger tilbake rader som er endret eller borte. */
const tilbakeSql = (sp: Speil) => `
  delete from ${sp.tabell} x where ${sp.filter} and to_jsonb(x) not in (select r from jsonb_array_elements($speil$${sp.rader}$speil$::jsonb) r);
  insert into ${sp.tabell} overriding system value select (jsonb_populate_record(null::${sp.tabell}, r)).* from jsonb_array_elements($speil$${sp.rader}$speil$::jsonb) r
    where not exists (select 1 from ${sp.tabell} x where ${sp.filter} and to_jsonb(x) = r);`
const iSandkasse = `x.fagmiljo_id = '${sandkasse}'`
const iPerioden = `${iSandkasse} and x.dato between '${D0}' and '${D4}'`
const avAdmin = `x.bruker_id = '${adminId}'`
const SPEILENE: [string, string][] = [
  ['personal.oppforinger', iPerioden],
  ['personal.dager', iPerioden],
  ['personal.varselko', iPerioden],
  ['personal.vaktplaner', iSandkasse],
  ['personal.vis_som', avAdmin],
  ['personal.paaminnelser', avAdmin],
  ['public.enhetsvarselvalg', avAdmin],
  ['intern.enhetsvarsler', avAdmin],
  ['public.brukerinnstillinger', `${avAdmin} and x.nokkel like 'personal.%'`],
]
const maks = (tabell: string) => Number(lokalSql(s, `select coalesce(max(id), 0) from ${tabell} where fagmiljo_id = '${sandkasse}'`))
/** Et avtrykk av alt kjøringen kan berøre, og av hele Sandkasses registreringer og medarbeidere. */
const avtrykk = () =>
  lokalSql(
    s,
    `select md5(concat_ws('|', ${[
      ...SPEILENE.map(([t, f]) => `(select string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text) from ${t} x where ${f})`),
      ...['personal.oppforinger', 'personal.medarbeidere', 'personal.kladder', 'personal.kladdceller', 'personal.publiseringer', 'personal.endringer'].map(
        (t) => `(select string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text) from ${t} x where ${iSandkasse})`,
      ),
      `(select string_agg(to_jsonb(x)::text, ',' order by to_jsonb(x)::text) from personal.publiseringsceller x join personal.publiseringer p on p.id = x.publisering_id where p.fagmiljo_id = '${sandkasse}')`,
    ].join(', ')}))`,
  )
/** Kladdene i Sandkasse før kjøringen (det skal ikke stå noen); ryddingen fjerner bare de andre. */
const kladderFor = lokalSql(s, `select coalesce(string_agg(quote_literal(id::text), ',' order by id), '') from personal.kladder where fagmiljo_id = '${sandkasse}'`)
const kladdFraFor = kladderFor ? String(kladderFor.split(',').length) : '0'
/** Kladdene kjøringen har laget: de i Sandkasse som ikke sto før. */
const kjoringensKladder = `select id from personal.kladder where fagmiljo_id = '${sandkasse}'${kladderFor ? ` and id::text not in (${kladderFor})` : ''}`
const utgangspunkt = {
  speil: SPEILENE.map(([t, f]) => speil(t, f)),
  publisering: maks('personal.publiseringer'),
  endring: maks('personal.endringer'),
  avtrykk: avtrykk(),
}
/**
 * Setter alt kjøringen kan ha berørt, tilbake til utgangspunktet, uten utløsere (som personalytelse.ts). Uten
 * utløsere kaskaderer ikke fremmednøklene heller, så kladdcellene fjernes før kladden de hører til.
 */
function rydd() {
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     delete from personal.kladdceller where kladd_id in (${kjoringensKladder});
     delete from personal.kladder where id in (${kjoringensKladder});
     delete from personal.publiseringsceller c using personal.publiseringer p where p.id = c.publisering_id and p.fagmiljo_id = '${sandkasse}' and p.id > ${utgangspunkt.publisering};
     delete from personal.publiseringer where fagmiljo_id = '${sandkasse}' and id > ${utgangspunkt.publisering};
     delete from personal.endringer where fagmiljo_id = '${sandkasse}' and id > ${utgangspunkt.endring};
     ${utgangspunkt.speil.map(tilbakeSql).join('\n')}
     commit;`,
  )
}
/**
 * Utgangspunktet for hver gjennomgang: vakter fra i dag hører til kladden, «Vis som» er av, Sandkasse har ingen
 * registreringer (og dermed ingen låste) og ingen datolåser D0–D4, og administratoren har ingen påminnelser i
 * Sandkasse og har slått av påminnelser og endringsvarsel. Det som sto fra før, uansett hva det var, settes tilbake
 * av ryddingen (A18), så hver gjennomgang begynner fra det samme: forslaget lages for en tom uke, og A15 flytter til
 * en tom dag, også når en tidligere kjøring eller prøving har lagt noe inn i Sandkasse.
 */
function nyGjennomgang() {
  rydd()
  sql(
    `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${addDays(D0, -1)}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`,
  )
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); set local session_replication_role = replica;
     delete from personal.oppforinger x where ${iPerioden};
     delete from personal.dager x where ${iPerioden};
     delete from personal.paaminnelser where bruker_id = '${adminId}' and fagmiljo_id = '${sandkasse}';
     delete from intern.enhetsvarsler where bruker_id = '${adminId}' and formal in ('kalender', 'kalenderendring');
     insert into public.enhetsvarselvalg (bruker_id, formal, pa) values ('${adminId}', 'kalender', false), ('${adminId}', 'kalenderendring', false)
       on conflict (bruker_id, formal) do update set pa = false;
     commit;`,
  )
  glemVisSom(s, adminId)
}

// --- Hjelperne -----------------------------------------------------------------------------------------

const publisertTil = () => lokalSql(s, `select coalesce((select publisert_til::text from personal.vaktplaner where fagmiljo_id = '${sandkasse}'), '')`)
/** Vakten Alma har i kladden dagen, eller tom. */
const kladdvakt = (dag: string) => kladdcelle(ALMA, dag).split('|')[0] ?? ''
/** Vaktene i den operative planen D0–D4: `dato|status` → medarbeiderens navn. */
function operativeVakter(): Map<string, string> {
  const rader = lokalSql(
    s,
    `select o.dato || '|' || o.status_id || '|' || m.syntetisk_navn from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id
     where o.fagmiljo_id = '${sandkasse}' and o.dato between '${D0}' and '${D4}' and o.status_id in ('vakt1', 'vakt2')`,
  )
  return new Map(rader.split('\n').filter(Boolean).map((l) => [l.split('|').slice(0, 2).join('|'), l.split('|')[2]!]))
}
/**
 * To publiserte vakter som kan byttes: P har vakten `v` dag `fra` og ingenting dagen `til`, der Q har samme vakt.
 * Alma og D0 først.
 */
function byttepar() {
  const vakter = operativeVakter()
  const harNoe = (navn: string, dag: string) => statusI(navn, dag) !== ''
  const kandidater = [...vakter.entries()].map(([k, navn]) => ({ fra: k.split('|')[0]!, v: k.split('|')[1]!, p: navn }))
  kandidater.sort((a, b) => Number(b.p === ALMA) - Number(a.p === ALMA) || a.fra.localeCompare(b.fra))
  for (const { fra, v, p } of kandidater)
    for (const til of [...D].sort((a, b) => Math.abs(D.indexOf(a) - D.indexOf(fra)) - Math.abs(D.indexOf(b) - D.indexOf(fra)))) {
      const q = vakter.get(`${til}|${v}`)
      if (til !== fra && q && q !== p && !harNoe(p, til)) return { p, q, v, fra, til }
    }
  throw new Error(`ingen to vakter å bytte: ${JSON.stringify([...vakter])}`)
}
const bredde = (side: Side): Promise<{ side: number; vindu: number }> =>
  side.evaluate(() => ({ side: document.documentElement.scrollWidth, vindu: document.documentElement.clientWidth }))
async function ingenSiderulling(side: Side, hva: string) {
  const b = await bredde(side)
  krev(b.side <= b.vindu, `${hva}: siden er ${b.side} px bred i et vindu på ${b.vindu} px`)
}
/** Elementene (selektoren) som står helt eller delvis utenfor skjermen sidelengs; rammer som ruller selv, teller som de står. */
async function utenforSkjermen(side: Side, selektor: string): Promise<string[]> {
  return side.evaluate((sel: string) => {
    const ut: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      if (r.left < -1 || r.right > document.documentElement.clientWidth + 1) ut.push(`${el.className || el.tagName} ${Math.round(r.left)}–${Math.round(r.right)}`)
    }
    return ut
  }, selektor)
}
/** Valglistene innenfor `selektor` der den valgte teksten ikke får plass (avkuttet), som «klasse: tekst». */
async function avkuttedeValg(side: Side, selektor: string): Promise<string[]> {
  return side.evaluate((sel: string) => {
    const maal = document.createElement('canvas').getContext('2d')!
    return [...document.querySelectorAll<HTMLSelectElement>(sel)].flatMap((el) => {
      const stil = getComputedStyle(el)
      maal.font = `${stil.fontWeight} ${stil.fontSize} ${stil.fontFamily}`
      const tekst = el.selectedOptions[0]?.text ?? ''
      // Plassen til teksten: bredden minus luft på sidene og pilen (om lag 1,5em).
      const plass = el.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight) - parseFloat(stil.fontSize) * 1.5
      return maal.measureText(tekst).width > plass + 1 ? [`${el.className}: ${tekst}`] : []
    })
  }, selektor)
}
/** Skjermbilder i lyst og mørkt tema, med kontroll av sidelengs rulling i begge. */
async function iBeggeTema(side: Side, navn: string, kontroller?: () => Promise<void>) {
  for (const tema of ['light', 'dark'] as const) {
    await side.emulateMedia({ colorScheme: tema })
    await vent(250)
    await ingenSiderulling(side, `${navn} (${tema === 'light' ? 'lyst' : 'mørkt'})`)
    await kontroller?.()
    await bilde(side, `${navn}-${tema === 'light' ? 'lyst' : 'moerkt'}`)
  }
  await side.emulateMedia({ colorScheme: 'light' })
}
async function visSomVaktplanansvarlig(side: Side) {
  const visSom = side.getByRole('group', { name: 'Vis som' })
  await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption({ label: 'Vaktplanansvarlig' })
  await innen(15_000, 'som vaktplanansvarlig', async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'planner')
  const som = visSom.getByRole('combobox', { name: 'Som medarbeider' })
  if ((await som.inputValue()) !== '') {
    await som.selectOption({ label: 'Ikke som medarbeider' })
    await innen(15_000, 'uten egen medarbeider', async () => (await som.inputValue()) === '')
  }
  await innen(20_000, 'kalenderen hentet', async () => (await side.locator('.kal__henter').count()) === 0)
}
/** Om kalenderen viser dagen (en celle for medarbeideren den dagen). */
const viser = (side: Side, dag: string) => celle(side, ALMA, dag).isVisible()
/**
 * Blar fra perioden med i dag til perioden med dagen: `steg` trykk på `trykk` (én periode frem), hvert til den
 * neste perioden står, og ingen flere. `forste` sier at perioden med i dag står før det første trykket.
 */
async function blaFrem(side: Side, dag: string, steg: number, trykk: () => Promise<void>, forste = () => viser(side, I_DAG)) {
  await innen(10_000, `perioden med ${I_DAG}`, forste)
  for (let i = 0; i < steg; i++) {
    const foer = await side.locator('[data-mal-dato]').first().getAttribute('data-mal-dato')
    await trykk()
    await innen(10_000, `periode ${i + 1} av ${steg} mot ${dag}`, async () => (await side.locator('[data-mal-dato]').first().getAttribute('data-mal-dato')) !== foer)
  }
  await innen(10_000, `perioden med ${dag}`, () => viser(side, dag))
}
/** Hvor mange dager det er fra `fra` til `til`. */
function dagerMellom(fra: string, til: string): number {
  let n = 0
  for (let d = fra; d < til; d = addDays(d, 1)) n++
  return n
}
/** Uka med dagen i ukevisningen: U og T, så «Neste» så mange uker som dagen er frem. */
async function ukaMed(side: Side, dag: string) {
  await side.locator('body').click({ position: { x: 5, y: 5 } })
  await side.keyboard.press('u')
  await side.keyboard.press('t')
  await blaFrem(side, dag, ukerMellom(I_DAG, dag), () => side.getByRole('button', { name: 'Neste' }).click())
}
/** Venter til en vakt er publisert: ingen kladd, og publisert omfang dekker D4. */
async function publisert() {
  await innen(30_000, 'publisert', async () => kladden() === '' && publisertTil() >= D4)
}
/** Publiser forslag, med bekreftelsen av de udekkede plassene når den kommer; gir antallet som ble bekreftet. */
async function publiser(side: Side, trykk: (l: Side) => Promise<void>): Promise<string> {
  const bekreft = side.getByRole('dialog', { name: 'Publisere med udekkede plasser?' })
  const svar = async () => (await bekreft.isVisible()) || kladden() === ''
  // Mens en endring fortsatt lagres (rett etter justeringen), begynner ikke publiseringen: appen sier «vent», og brukeren trykker igjen.
  for (let forsok = 1; ; forsok++) {
    await trykk(side.locator('.vaktfordeling__kladd').getByRole('button', { name: 'Publiser forslag' }))
    try {
      await innen(10_000, 'publisert eller bekreftelsen', svar)
      break
    } catch (e) {
      if (forsok === 3) throw e
      const melding = await side.locator('[role="status"], [role="alert"]').allInnerTexts().catch(() => [])
      logg(`  Publiser forslag på nytt (forsøk ${forsok + 1}); meldinger: ${melding.join(' | ') || 'ingen'}`)
    }
  }
  let udekket = 'ingen udekkede'
  if (await bekreft.isVisible()) {
    const knapp = bekreft.getByRole('button', { name: /^Publiser med / })
    udekket = ((await knapp.innerText()) as string).replace(/^Publiser med /, '')
    await bilde(side, `${navnPa(side)}-bekreft`)
    await trykk(knapp)
  }
  await publisert()
  return udekket
}
const sidenavn = new WeakMap<object, string>()
const navnPa = (side: Side) => sidenavn.get(side) ?? 'side'
/** «Hvordan fordeles vaktene?» i fanen Vaktfordeling, og om den står åpen. */
const forklaring = (side: Side) => side.locator('.vaktfordeling__forslag details').filter({ hasText: 'Hvordan fordeles vaktene?' })
const forklaringApen = (side: Side) => forklaring(side).evaluate((d: HTMLDetailsElement) => d.open)
/** Endringene i kladden er tekst: ingen celle er en knapp som åpner en vurdering (#672). */
async function ingenVurdering(side: Side) {
  const knapper = await side.locator('.vaktfordeling__endringer button').count()
  krev(!knapper, `${knapper} knapper i endringene`)
  krev(!(await side.getByText(/Vis vurdering/).count()), '«Vis vurdering» står fortsatt')
}

// --- Tastaturet ----------------------------------------------------------------------------------------

/** Navnet på elementet med fokus slik en skjermleser omtrent får det: aria-label, etiketten, eller teksten. */
const fokusnavn = (side: Side): Promise<string> =>
  side.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return ''
    const a = el.getAttribute('aria-label')
    if (a) return a.trim()
    const etikett = (el as HTMLInputElement).labels?.[0]
    const tekst = etikett
      ? [...etikett.childNodes]
          .filter((n) => n !== el && !n.contains(el))
          .map((n) => n.textContent)
          .join(' ')
      : el.textContent
    return (tekst ?? '').replace(/\s+/g, ' ').trim()
  })
/**
 * Trykker Tab (eller Shift+Tab) til elementet med navnet har fokus, høyst `maks` ganger, eventuelt bare inne i
 * `innenfor` (en selektor). Som `medTastaturet` i personalhjelp.ts, men for felt, brytere og regulære uttrykk.
 */
async function tabTil(side: Side, navn: string | RegExp, { innenfor = '', maks = 120, bakover = false } = {}) {
  const passer = async () => {
    const n = await fokusnavn(side)
    const treff = typeof navn === 'string' ? n === navn : navn.test(n)
    return treff && (!innenfor || (await side.evaluate((sel: string) => !!document.activeElement?.closest(sel), innenfor)))
  }
  await tabbing(side, passer, `«${String(navn)}»`, maks, bakover)
}
/**
 * Trykker Tab til `passer`, høyst `maks` ganger; finnes det ikke den veien, Shift+Tab like mange ganger
 * tilbake (eller omvendt med `bakover`).
 */
async function tabbing(side: Side, passer: () => Promise<boolean>, hva: string, maks: number, bakover: boolean) {
  for (const tast of bakover ? ['Shift+Tab', 'Tab'] : ['Tab', 'Shift+Tab'])
    for (let i = 0; i < maks; i++) {
      if (await passer()) return
      await side.keyboard.press(tast)
    }
  throw new Error(`fant ikke ${hva} med Tab (fokus på «${await fokusnavn(side)}»)`)
}
/** Til en celle i kalenderen med Tab, fra der fokuset står. */
const tabTilRutenettet = (side: Side) =>
  tabbing(side, () => side.evaluate(() => !!(document.activeElement as HTMLElement | null)?.dataset.malPerson), 'kalenderen', 150, false)
/** Flytter fokuset i rutenettet med piltastene til cellen for medarbeideren og dagen. */
async function pilTil(side: Side, navn: string, dag: string) {
  const person = id(navn)
  for (let i = 0; i < 60; i++) {
    const p: { dr: number; dk: number } | null = await side.evaluate(
      ([pid, d]: string[]) => {
        const a = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-rad][data-kol]')
        const m = document.querySelector<HTMLElement>(`[data-rad][data-kol][data-mal-person="${pid}"][data-mal-dato="${d}"]`)
        if (!a || !m) return null
        return { dr: Number(m.dataset.rad) - Number(a.dataset.rad), dk: Number(m.dataset.kol) - Number(a.dataset.kol) }
      },
      [person, dag],
    )
    krev(p, `fokuset står ikke i rutenettet, eller ${navn} ${dag} vises ikke (fokus på «${await fokusnavn(side)}»)`)
    if (!p.dr && !p.dk) return
    await side.keyboard.press(p.dr ? (p.dr > 0 ? 'ArrowDown' : 'ArrowUp') : p.dk > 0 ? 'ArrowRight' : 'ArrowLeft')
  }
  throw new Error(`kom ikke til ${navn} ${dag} med piltastene`)
}
/**
 * Uka med dagen, og fokus på cellen, med bare tastaturet: U og T (fokus på dagens celle), Alt+pil høyre så
 * mange uker som dagen er frem, Tab inn i rutenettet igjen, og piltastene.
 */
async function tilCellenMedTastaturet(side: Side, navn: string, dag: string) {
  await side.keyboard.press('u')
  await side.keyboard.press('t')
  await innen(5_000, 'fokus på dagens celle', async () => (await side.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.malDato ?? '')) === I_DAG)
  const uker = ukerMellom(I_DAG, dag)
  await blaFrem(side, dag, uker, () => side.keyboard.press('Alt+ArrowRight'))
  if (uker) await tabTilRutenettet(side)
  await pilTil(side, navn, dag)
}
/**
 * Velger i nedtrekkslista i «Vis som» med én tast, som med tastaturet alene: forbokstaven i et valg som er alene om
 * den, eller Home for det første valget. Bare én tast, for lista sperres mens valget lagres.
 */
async function velgMedTastaturet(side: Side, liste: string, tast: string, verdi: () => string) {
  await tabTil(side, liste, { innenfor: '.personalvissom' })
  const felt = side.getByRole('group', { name: 'Vis som' }).getByRole('combobox', { name: liste })
  await side.keyboard.press(tast)
  await innen(15_000, `${liste}: «${tast}»`, async () => (await felt.inputValue()) === verdi())
  await innen(20_000, 'kalenderen hentet', async () => (await side.locator('.kal__henter').count()) === 0)
}
/**
 * Datofeltet nås med Tab, men datoen settes med `fill`: feltet er nettleserens eget, og i det hodeløse skallet tar
 * årsdelen imot alle sifrene, så dag og måned ikke kan skrives inn slik en bruker ville gjort.
 */
async function skrivDato(side: Side, felt: string, dag: string) {
  await tabTil(side, felt, { innenfor: '.vaktfordeling__forslag' })
  const inndata = side.locator('.vaktfordeling__forslag').getByLabel(felt)
  await inndata.fill(dag)
  krev((await inndata.inputValue()) === dag, `${felt} er ${await inndata.inputValue()}, ventet ${dag}`)
}
/** Til en fane i kalenderen med Tab og Enter. */
async function tilFanen(side: Side, fane: string) {
  await tabTil(side, fane, { innenfor: 'nav[aria-label="Kalender"]', bakover: true })
  await side.keyboard.press('Enter')
}

// --- Berøring -----------------------------------------------------------------------------------------

/** Midten av elementet i vinduet. */
async function midten(l: Side): Promise<{ x: number; y: number }> {
  const b = await l.boundingBox()
  krev(b, 'elementet vises ikke')
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/**
 * Et langt trykk (`TRYKK.langtTrykk` er 380 ms) på `fra`, så fingeren til `til` (spissen står 36 px over
 * fingeren, `TRYKK.overFingeren`), og slipp: berøringen gjennom DevTools, som pekerhendelser med pointerType touch.
 */
async function langtTrykkOgDra(side: Side, fra: { x: number; y: number }, til: { x: number; y: number } | null) {
  const cdp = await side.context().newCDPSession(side)
  const rør = (type: string, p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: Math.round(p.x), y: Math.round(p.y) }] : [] })
  await rør('touchStart', fra)
  await vent(650)
  if (til) {
    const mal = { x: til.x, y: til.y + 36 }
    for (let i = 1; i <= 15; i++) {
      await rør('touchMove', { x: fra.x + ((mal.x - fra.x) * i) / 15, y: fra.y + ((mal.y - fra.y) * i) / 15 })
      await vent(30)
    }
    await vent(250)
    await bilde(side, 'a15-drar')
  }
  await rør('touchEnd')
  await cdp.detach()
}

// --- Forløpet -----------------------------------------------------------------------------------------

/** `QA_PUNKTER=A9`: bare gjennomgangene med de punktene. */
const bare = process.env.QA_PUNKTER?.split(',').map((p) => p.trim())
/** `QA_AVBRYT_ETTER=A2`: kjøringen avbrytes med vilje etter punktet, for å kontrollere ryddingen (A18). */
const avbrytEtter = process.env.QA_AVBRYT_ETTER?.trim()
const kjor = (...punkter: string[]) => !bare || punkter.some((p) => bare.includes(p))
let gjeldende: Side = null
/** Kastes etter punktet i `QA_AVBRYT_ETTER`: resten hoppes over, og ryddingen (A18) kjøres som ellers. */
class Avbrutt extends Error {}
const konsoll: string[] = []
/** Et punkt med skjermbilde når det feiler, og uten feil i siden. */
const apunkt = async (kode: string, arbeid: () => Promise<string | void>) => {
  await punkt(kode, async () => {
    try {
      const svar = await arbeid()
      krev(konsoll.length === 0, `feil i siden: ${konsoll.splice(0).join(' | ')}`)
      return svar
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${kode.split(' ')[0]}`)
      konsoll.length = 0
      throw e
    }
  })
  if (avbrytEtter && kode.split(' ')[0] === avbrytEtter) throw new Avbrutt(`avbrutt med vilje etter ${avbrytEtter}`)
}
function lyttPa(side: Side, navn: string) {
  sidenavn.set(side, navn)
  side.on('pageerror', (e: Error) => konsoll.push(e.message))
  side.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 300))
  })
  const kall: string[] = []
  side.on('request', (r: Side) => {
    const m = /\/rpc\/(personal_[a-z_]+)/.exec(r.url())
    if (m) kall.push(m[1]!)
  })
  return kall
}
const dagen = (side: Side) => side.getByRole('region', { name: 'Dagen i dag' })
async function tilForsiden(side: Side) {
  await side.goto(`${miljo!.url}/#/`)
  await side.reload()
  await innen(30_000, 'Dagen i dag', async () => (await dagen(side).locator('.dagen__innhold, .dagen__tom').count()) > 0)
}
/** Datoen «Dagen i dag» viser. */
const dagenViser = async (side: Side) => ((await dagen(side).locator('.dagen__dato').innerText()) as string).trim()
/**
 * Blar «Dagen i dag» fra i dag til dagen med «Neste dag»: ett trykk per dag, og hvert trykk må vise den neste
 * datoen før det neste.
 */
async function dagenTil(side: Side, dag: string, trykk: (l: Side) => Promise<void> = (l) => l.click()) {
  krev(dag >= I_DAG, `${dag} er før i dag`)
  await innen(10_000, `Dagen i dag viser ${I_DAG}`, async () => (await dagenViser(side)) === dato.lang(I_DAG))
  for (let d = addDays(I_DAG, 1); d <= dag; d = addDays(d, 1)) {
    await trykk(dagen(side).getByRole('button', { name: 'Neste dag' }))
    const neste = dato.lang(d)
    await innen(10_000, `Dagen i dag viser ${d}`, async () => (await dagenViser(side)) === neste)
  }
}
/** Tom når Dagen i dag viser Alma på vakten D0; ellers hva den viser. */
async function dagenViserAlma(side: Side, v: string, trykk?: (l: Side) => Promise<void>): Promise<string> {
  await dagenTil(side, D0, trykk)
  const plass = () => dagen(side).locator('.dagen__plass', { hasText: VAKTNAVN[v]! }).first()
  try {
    await innen(15_000, 'Dagen i dag', async () => ((await plass().innerText()) as string).includes('Alma'))
    return ''
  } catch {
    const vist = ((await plass().innerText().catch(() => '')) as string).replace(/\s+/g, ' ')
    return `Dagen i dag viser ${VAKTNAVN[v]} ${D0} som «${vist}» for kollegaen, ikke Alma (${await dagen(side).locator('[data-udekket]').count()} plasser merket udekket)`
  }
}
/** Kollegaen ser den publiserte vakten D0 i kalenderen, Min plan og på forsiden, og ingen kladd. */
async function kollegaSerVakten(side: Side, kall: string[], v: string, prefiks: string) {
  kall.length = 0
  /** Avvik som ikke stopper resten av kontrollen; punktet feiler med dem til slutt. */
  const avvik: string[] = []
  const dekket = ['vakt1', 'vakt2'].every((x) => operativeVakter().has(`${D0}|${x}`))
  await tilKalenderen(side)
  await ukaMed(side, D0)
  const etikett = (await celle(side, ALMA, D0).getAttribute('aria-label')) ?? ''
  krev(etikett.includes(VAKTNAVN[v]!), `Almas celle ${D0}: ${etikett}`)
  krev((await side.locator('.kalender [data-kladd]').count()) === 0, 'kollegaen ser kladdmerking')
  // Datooverskriften i uka sier udekket behov i navnet (`datoEtikett`).
  const hoder: string[] = await side.locator('.kalender button.kolhode').evaluateAll((b: HTMLElement[]) => b.map((x) => x.getAttribute('aria-label') ?? ''))
  const hode = hoder.find((x) => x.startsWith(dato.langAar(D0))) ?? ''
  if (dekket && /Udekket/i.test(hode)) avvik.push(`kalenderen viser ${D0} som udekket for kollegaen («${hode}»), men begge vaktene er publisert og besatt`)
  await bilde(side, `${prefiks}-kalender`)
  await side.goto(`${miljo!.url}/#/personal/min-plan`)
  await innen(20_000, 'Min plan', async () => (await side.locator('.minplan__uke').count()) > 0)
  const mine: string[] = await side.locator('.minplan__uke a.agenda__datolenke').evaluateAll((a: HTMLAnchorElement[]) => a.map((x) => x.getAttribute('href') ?? ''))
  krev(mine.includes(`#/personal/kalender/dag/${D0}`), `Min plan: ${mine.join(', ')}`)
  await bilde(side, `${prefiks}-min-plan`)
  await tilForsiden(side)
  const ikkeAlma = await dagenViserAlma(side, v)
  if (ikkeAlma) avvik.push(ikkeAlma)
  // I uka, eller som «Neste vakt» når den er en senere uke (#1007).
  const panel = side.getByRole('region', { name: 'Ukens aktiviteter' })
  await innen(15_000, 'panelet Ukens aktiviteter', async () => (await panel.locator(`.agenda__datolenke[href="#/personal/kalender/dag/${D0}"], .ukeagenda__neste`).count()) > 0)
  await bilde(side, `${prefiks}-forsiden`)
  krev(!kall.includes('personal_kladd'), `kollegaen hentet kladden: ${[...new Set(kall)].join(', ')}`)
  krev(!avvik.length, avvik.join('; '))
  return `${mine.length} dager i Min plan; kall: ${[...new Set(kall)].join(', ')}`
}

/**
 * Testforutsetningene, kontrollert før noe endres. Forløpet regner med Sandkasse slik `*_personal_utproving.sql` lager
 * den: oppsettet som gjelder hver dag D0–D4, er pilotoppsettet (versjon 1; et nytt oppsett med de samme reglene er det
 * samme), og medarbeiderne som er med i perioden, er de syntetiske derfra, med hele perioden, de samme
 * kvalifikasjonene hver dag og uten vaktandel. Ellers kan forslaget, overtakelsen (A3, A10, A16) og byttet bli andre
 * enn forløpet regner med, uten at appen feiler. Registreringene, datolåsene og varselvalgene i perioden settes til et
 * kjent utgangspunkt av `nyGjennomgang` og tilbake av ryddingen; en kladd fra før rører kjøringen ikke.
 */
function forutsetningene(): string[] {
  const avvik: string[] = []
  if (kladdFraFor !== '0') avvik.push(`Sandkasse har en kladd fra før (${kladdFraFor}); kjøringen rører den ikke`)
  const dager = `generate_series('${D0}'::date, '${D4}'::date, interval '1 day') d`
  const annetOppsett = lokalSql(
    s,
    `select coalesce(string_agg(d::date::text, ', ' order by d), '') from ${dager}
     where personal.regler_for('${sandkasse}', d::date) is distinct from (select o.regler from personal.oppsett o where o.fagmiljo_id = '${sandkasse}' and o.versjon = 1)`,
  )
  if (annetOppsett) avvik.push(`oppsettet er et annet enn pilotoppsettet (versjon 1) ${annetOppsett}`)
  const fil = readdirSync('supabase/migrations').find((f) => f.endsWith('_personal_utproving.sql'))!
  const kilde = /medarbeidere constant jsonb := '(\[[\s\S]*?\])';/.exec(readFileSync(join('supabase/migrations', fil), 'utf8'))
  krev(kilde, `fant ikke de syntetiske medarbeiderne i ${fil}`)
  const ventet = new Map((JSON.parse(kilde![1]!) as [string, string, string[]][]).map(([navn, , k]) => [navn, JSON.stringify([...k].sort())]))
  const faktisk = JSON.parse(
    lokalSql(
      s,
      `select coalesce(jsonb_object_agg(coalesce(m.syntetisk_navn, 'konto ' || m.id), jsonb_build_object(
         'hele', (select bool_and(personal.aktiv_paa(m, d::date)) from ${dager}),
         'kvalifikasjoner', (select jsonb_agg(distinct to_jsonb(personal.kvalifikasjoner_paa(m.id, d::date))) from ${dager}),
         'vaktandel', coalesce((select v.plan from personal.vaktandeler v where v.medarbeider_id = m.id), '{"ordinary": [], "temporary": []}'::jsonb)
           = '{"ordinary": [], "temporary": []}'::jsonb
       )), '{}') from personal.medarbeidere m
       where m.fagmiljo_id = '${sandkasse}' and exists (select 1 from ${dager} where personal.aktiv_paa(m, d::date))`,
    ),
  ) as Record<string, { hele: boolean; kvalifikasjoner: string[][]; vaktandel: boolean }>
  for (const navn of ventet.keys()) if (!faktisk[navn]) avvik.push(`${navn} er ikke med i perioden`)
  for (const [navn, f] of Object.entries(faktisk)) {
    if (!ventet.has(navn)) avvik.push(`${navn} er med i perioden, men er ikke en av de syntetiske medarbeiderne`)
    else {
      if (!f.hele) avvik.push(`${navn} er ikke med hele perioden`)
      const k = f.kvalifikasjoner.map((x) => JSON.stringify([...x].sort()))
      if (k.length !== 1 || k[0] !== ventet.get(navn)) avvik.push(`${navn} har kvalifikasjonene ${[...new Set(k)].join(' / ')}, ikke ${ventet.get(navn)}`)
      if (!f.vaktandel) avvik.push(`${navn} har en vaktandel`)
    }
  }
  return avvik
}
// Er en forutsetning ikke oppfylt, begynner ikke kjøringen, og ingenting i Sandkasse endres.
const avvik = forutsetningene()
if (avvik.length) {
  await punkt('Testforutsetningene i Sandkasse', async () => {
    throw new Error(`ikke oppfylt, kjøringen begynner ikke og endrer ingenting: ${avvik.join('; ')}`)
  })
  rapport()
}
logg(`Sandkasse ${sandkasse}; perioden ${D.join(', ')}`)
try {
  // Hele Chromium: det hodeløse skallet svarer «denied» på varsler, og varslene i «Min plan» slår på enheten (A8, A12, A17).
  miljo = await apneTestmiljo({ helChromium: true })
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 }, locale: 'nb-NO' })
  gjeldende = admin
  const kall = lyttPa(admin, 'pc')
  await h.medFordelingen(admin)
  // Varslene i «Min plan» slår på enheten (A8, A12).
  await medPush(admin.context())
  await admin.reload()
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  /** Vakten Alma fikk D0 i justeringen (A3, A10, A16). */
  let v = 'vakt1'
  /** Velger vakten Alma skal ta D0: den andre enn den forslaget eventuelt ga henne. */
  const velgVakt = () => (v = kladdvakt(D0) === 'vakt1' ? 'vakt2' : 'vakt1')
  /** Overtakelsen i statusboblen etter valget av vakten, eller vakten satt rett når den var ledig. */
  async function overta(side: Side, trykk: (l: Side) => Promise<void>) {
    const sporsmal = boble(side).getByRole('button', { name: 'Overta vakten' })
    await innen(10_000, 'spørsmålet om overtakelse eller vakten i kladden', async () => (await sporsmal.isVisible()) || kladdvakt(D0) === v)
    if (await sporsmal.isVisible()) {
      await bilde(side, `${navnPa(side)}-overta`)
      await trykk(sporsmal)
    }
    await innen(10_000, `${VAKTNAVN[v]} til Alma i kladden`, async () => kladdvakt(D0) === v)
    krev(statusI(ALMA, D0) === '', `vakten står i den operative planen: ${statusI(ALMA, D0)}`)
  }

  if (kjor('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8')) {
    nyGjennomgang()
    await apunkt(`A1 kollegaen (Alma) registrerer Ferie ${D3}–${D4} med flervalg og Ønske om fri ${D2}`, async () => {
      await tilKalenderen(admin)
      await visSomKollega(admin, ALMA)
      await ukaMed(admin, D4)
      await admin.getByRole('button', { name: /Velg flere/ }).click()
      await celle(admin, ALMA, D3).click()
      await celle(admin, ALMA, D4).click()
      const flervalg = admin.getByRole('region', { name: 'Flervalg' })
      await innen(5_000, 'to valgt', async () => /2 valgt/.test(await flervalg.innerText()))
      await flervalg.getByRole('button', { name: 'Sett status' }).click()
      await admin.getByRole('dialog', { name: 'Sett status' }).getByRole('button', { name: 'Ferie', exact: true }).click()
      // Ingen status erstattes og ingenting hoppes over: lagres uten «Før lagring» (P7c).
      await h.iDb(ALMA, D3, 'ferie', admin)
      await h.iDb(ALMA, D4, 'ferie', admin)
      krev((await admin.getByRole('dialog', { name: 'Før lagring' }).count()) === 0, 'forhåndsvisningen sto uten følger')
      await bilde(admin, 'a01-ferie-lagret')
      await flervalg.getByRole('button', { name: 'Avslutt' }).click()
      await settStatus(admin, ALMA, D2, 'Ønske om fri')
      await h.iDb(ALMA, D2, 'onske-fri', admin)
      await lukkBoble(admin)
      await bilde(admin, 'a01-kollega')
    })

    await apunkt(`A2 vaktplanansvarlig: Vaktfordeling → Lag forslag ${D0}–${D4}; kladden står stiplet i kalenderen, og ferien er respektert`, async () => {
      await visSomVaktplanansvarlig(admin)
      await tilVaktfordelingen(admin)
      const skjema = admin.locator('.vaktfordeling__forslag')
      await skjema.getByLabel('Fra').fill(D0)
      await skjema.getByLabel('Til').fill(D4)
      krev((await skjema.getByRole('slider', { name: 'Hva skal gjøres' }).getAttribute('aria-valuetext')) === 'Fyll hull', 'modusen er ikke «Fyll hull»')
      await skjema.getByRole('button', { name: 'Lag forslag' }).click()
      await innen(60_000, 'forslaget i kladden', async () => /^[1-9]\d*\|true$/.test(kladden()))
      await innen(10_000, 'kladden vist', () => admin.locator('.vaktfordeling__kladd').getByText('Ikke publisert').isVisible())
      await bilde(admin, 'a02-forslag')
      krev(![D3, D4].some((d) => kladdvakt(d)), `Alma har vakt i ferien: ${kladdvakt(D3)} ${kladdvakt(D4)}`)
      await tilKalenderen(admin)
      await ukaMed(admin, D0)
      const stiplet = await admin.locator('.kalender [data-kladd]').count()
      krev(stiplet > 0, 'ingen stiplet kladd i kalenderen')
      await bilde(admin, 'a02-kladden-i-kalenderen')
      return `kladden ${kladden()}; ${stiplet} stiplede; Ønske om fri ${D2}: ${kladdvakt(D2) || 'ingen vakt'}`
    })

    await apunkt('A3 manuell justering i kladden: Alma overtar en vakt D0 i statusboblen', async () => {
      velgVakt()
      await settStatus(admin, ALMA, D0, VAKTNAVN[v]!)
      await overta(admin, (l) => l.click())
      await lukkBoble(admin)
      await innen(5_000, 'stiplet', async () => (await celle(admin, ALMA, D0).locator('[data-kladd]').count()) > 0)
      await bilde(admin, 'a03-justert')
      return `${VAKTNAVN[v]} ${D0}`
    })

    await apunkt('A4 «Hvordan fordeles vaktene?» og vaktbelastningen', async () => {
      await tilVaktfordelingen(admin)
      const belastning = admin.locator('.vaktfordeling__belastning')
      await innen(60_000, 'vaktbelastningen', async () => (await belastning.getByRole('table', { name: /^Vaktbelastning for/ }).count()) > 0 && (await belastning.getAttribute('aria-busy')) === 'false')
      await bilde(admin, 'a04-belastning')
      await ingenVurdering(admin)
      krev(!(await forklaringApen(admin)), 'forklaringen står åpen fra start')
      await forklaring(admin).locator('summary').click()
      await innen(5_000, 'forklaringen åpen', async () => (await forklaringApen(admin)) && (await forklaring(admin).getByText(/dekke flest mulig vakter/).isVisible()))
      await bilde(admin, 'a04-forklaring')
      await forklaring(admin).locator('summary').click()
      await innen(5_000, 'forklaringen lukket', async () => !(await forklaringApen(admin)))
      return `kolonnene ${(await belastning.getByRole('columnheader').allInnerTexts()).join(', ')}`
    })

    await apunkt('A5 «Publiser forslag»: vaktene er operative, og kladden er borte', async () => {
      const udekket = await publiser(admin, (l) => l.click())
      await innen(10_000, 'publisert til og med', () => admin.getByText('Publisert til og med').isVisible())
      krev(statusI(ALMA, D0) === v, `Alma ${D0}: ${statusI(ALMA, D0)}`)
      await bilde(admin, 'a05-publisert')
      return `${operativeVakter().size} vakter publisert til ${publisertTil()}; ${udekket}`
    })

    await apunkt('A6 kollegaen ser vaktene i kalenderen, i «Min plan» og på forsiden, og ingen kladd', async () => {
      await tilKalenderen(admin)
      await visSomKollega(admin, ALMA)
      return kollegaSerVakten(admin, kall, v, 'a06')
    })

    await apunkt('A7 vaktbytte etter publisering: flytting i uka med «Bytt vaktdager», og Angre', async () => {
      await tilKalenderen(admin)
      await visSomVaktplanansvarlig(admin)
      const b = byttepar()
      await ukaMed(admin, b.fra)
      const forrige = await angreNavn(admin)
      const kilde = celle(admin, b.p, b.fra).locator('[data-flytt]').first()
      const fra = await midten(kilde)
      const til = await midten(celle(admin, b.p, b.til))
      await admin.mouse.move(fra.x, fra.y)
      await admin.mouse.down()
      for (let i = 1; i <= 12; i++) await admin.mouse.move(fra.x + ((til.x - fra.x) * i) / 12, fra.y + ((til.y - fra.y) * i) / 12)
      await vent(200)
      await admin.mouse.up()
      const bytt = admin.getByRole('button', { name: /^Bytt vaktdager/ })
      await innen(5_000, 'valget «Bytt vaktdager»', () => bytt.isVisible())
      await bilde(admin, 'a07-valgene')
      await bytt.click()
      await h.iDb(b.p, b.til, b.v, admin)
      await h.iDb(b.q, b.fra, b.v, admin)
      krev(statusI(b.p, b.fra) === '' && statusI(b.q, b.til) === '', `etter byttet: ${statusI(b.p, b.fra)} / ${statusI(b.q, b.til)}`)
      await bilde(admin, 'a07-byttet')
      await angreEtter(admin, forrige)
      await h.iDb(b.p, b.fra, b.v, admin)
      await h.iDb(b.q, b.til, b.v, admin)
      krev(statusI(b.p, b.til) === '' && statusI(b.q, b.fra) === '', 'Angre satte ikke begge tilbake')
      return `${b.p} ${b.fra} ↔ ${b.q} ${b.til} (${VAKTNAVN[b.v]}), og tilbake`
    })

    await apunkt('A8 nederst i «Min plan»: «Varsle meg om endringer i planen min» og en påminnelse lagres og står etter ny innlasting', async () => {
      await tilKalenderen(admin)
      await visSomKollega(admin, ALMA)
      await admin.goto(`${miljo!.url}/#/personal/min-plan`)
      const varsler = admin.locator('section.kalendervarsler')
      const endring = varsler.getByRole('switch', { name: 'Varsle meg om endringer i planen min' })
      const paaminnelse = varsler.getByRole('switch', { name: 'Send meg påminnelser om vakter og oppgaver' })
      await endring.waitFor({ timeout: 30_000 })
      const valg = (formal: string) => lokalSql(s, `select coalesce((select pa::text from public.enhetsvarselvalg where bruker_id = '${adminId}' and formal = '${formal}'), '')`)
      const antall = () => lokalSql(s, `select count(*) from personal.paaminnelser where bruker_id = '${adminId}' and fagmiljo_id = '${sandkasse}' and status_id = '${v}'`)
      // Utgangspunktet (`nyGjennomgang`): begge av, ingen påminnelser.
      await innen(15_000, 'begge valgene av', async () => !(await endring.isChecked()) && !(await paaminnelse.isChecked()))
      krev(antall() === '0', `påminnelser fra før: ${antall()}`)
      await innen(15_000, 'bryterne klare', async () => !(await endring.isDisabled())).catch(async (e: Error) => {
        throw new Error(`${e.message}: ${(await varsler.innerText()).replace(/\s+/g, ' ')}`)
      })
      await endring.click({ force: true })
      await innen(15_000, 'endringsvarselet lagret', async () => valg('kalenderendring') === 'true')
      await paaminnelse.click({ force: true })
      await innen(15_000, 'påminnelsene på', async () => valg('kalender') === 'true')
      await varsler.getByRole('group', { name: VAKTNAVN[v] }).getByRole('button', { name: 'Legg til påminnelse' }).click()
      await innen(15_000, 'påminnelsen lagret', async () => antall() === '1')
      await admin.reload()
      await endring.waitFor({ timeout: 30_000 })
      await innen(15_000, 'valgene etter ny innlasting', async () => (await endring.isChecked()) && (await paaminnelse.isChecked()))
      await innen(15_000, 'påminnelsen etter ny innlasting', async () => (await varsler.getByRole('group', { name: VAKTNAVN[v] }).locator('li').count()) === 1)
      await varsler.scrollIntoViewIfNeeded()
      await bilde(admin, 'a08-varsler')
      await avsluttVisSom(admin)
      return `${VAKTNAVN[v]}: ${lokalSql(s, `select dager_foer || ' dager før kl. ' || kl from personal.paaminnelser where bruker_id = '${adminId}' and status_id = '${v}'`)}`
    })
  }

  if (kjor('A9', 'A10', 'A11', 'A12', 'A13')) {
    nyGjennomgang()
    await apunkt(`A9 bare tastatur: kollegaen registrerer Ferie ${D3}–${D4} med flervalg og Ønske om fri ${D2}`, async () => {
      await tilKalenderen(admin)
      await velgMedTastaturet(admin, 'Rolle', 'k', () => 'reader')
      await velgMedTastaturet(admin, 'Som medarbeider', 'a', () => id(ALMA))
      // Velg flere, så Enter på to celler, Sett status, Ferie og Sett Ferie.
      // Ukevisningen (U) først: i tidslinjen står hundrevis av overskrifter foran cellene i tabrekkefølgen.
      await tabTil(admin, 'Velg flere')
      await admin.keyboard.press('u')
      await innen(10_000, 'ukevisningen', async () => /uke/i.test((await admin.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''))
      await admin.keyboard.press('Enter')
      await tabTilRutenettet(admin)
      await tilCellenMedTastaturet(admin, ALMA, D3)
      await admin.keyboard.press('Enter')
      await pilTil(admin, ALMA, D4)
      await admin.keyboard.press('Enter')
      const flervalg = admin.getByRole('region', { name: 'Flervalg' })
      await innen(5_000, 'to valgt', async () => /2 valgt/.test(await flervalg.innerText()))
      await tabTil(admin, 'Sett status', { innenfor: '.flervalg' })
      await admin.keyboard.press('Enter')
      await tabTil(admin, 'Ferie', { innenfor: '[role="dialog"]' })
      await admin.keyboard.press('Enter')
      // Ingenting erstattes eller hoppes over: lagres uten «Før lagring» (P7c).
      await h.iDb(ALMA, D3, 'ferie', admin)
      await h.iDb(ALMA, D4, 'ferie', admin)
      await tabTil(admin, 'Avslutt', { innenfor: '.flervalg' })
      await admin.keyboard.press('Enter')
      // Ønske om fri i statusboblen, som K7.
      await tabTilRutenettet(admin)
      await tilCellenMedTastaturet(admin, ALMA, D2)
      await admin.keyboard.press('Enter')
      await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
      await tabTil(admin, 'Ønske om fri', { innenfor: '[role="dialog"]' })
      await admin.keyboard.press('Enter')
      await h.iDb(ALMA, D2, 'onske-fri', admin)
      await admin.keyboard.press('Escape')
      await innen(5_000, 'fokus tilbake på cellen', async () => (await admin.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.malDato ?? '')) === D2)
      await bilde(admin, 'a09-kollega')
    })

    await apunkt('A10 bare tastatur: vaktplanansvarlig lager forslag i Vaktfordeling, og justerer kladden med overtakelse', async () => {
      await velgMedTastaturet(admin, 'Rolle', 'v', () => 'planner')
      await velgMedTastaturet(admin, 'Som medarbeider', 'Home', () => '')
      await tilFanen(admin, 'Vaktfordeling')
      await innen(20_000, 'vaktfordelingen', async () => (await admin.locator('.vaktfordeling[aria-busy="false"]').count()) > 0)
      await skrivDato(admin, 'Fra', D0)
      await skrivDato(admin, 'Til', D4)
      await tabTil(admin, 'Lag forslag', { innenfor: '.vaktfordeling__forslag' })
      await admin.keyboard.press('Enter')
      await innen(60_000, 'forslaget i kladden', async () => /^[1-9]\d*\|true$/.test(kladden()))
      krev(![D3, D4].some((d) => kladdvakt(d)), `Alma har vakt i ferien: ${kladdvakt(D3)} ${kladdvakt(D4)}`)
      await bilde(admin, 'a10-forslag')
      velgVakt()
      await tilFanen(admin, 'Kalender')
      await innen(20_000, 'kalenderen', async () => (await admin.locator('.kalender').count()) > 0 && (await admin.locator('.kal__henter').count()) === 0)
      await tabTilRutenettet(admin)
      await tilCellenMedTastaturet(admin, ALMA, D0)
      await admin.keyboard.press('Enter')
      await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
      await tabTil(admin, VAKTNAVN[v]!, { innenfor: '[role="dialog"]' })
      await admin.keyboard.press('Enter')
      await overta(admin, async () => {
        await innen(5_000, '«Overta vakten» har fokus', async () => (await fokusnavn(admin)) === 'Overta vakten')
        await admin.keyboard.press('Enter')
      })
      await admin.keyboard.press('Escape')
      await bilde(admin, 'a10-justert')
      return `kladden ${kladden()}; Alma ${VAKTNAVN[v]} ${D0}`
    })

    await apunkt('A11 bare tastatur: «Hvordan fordeles vaktene?», vaktbelastningen og «Publiser forslag»', async () => {
      await tilFanen(admin, 'Vaktfordeling')
      await innen(20_000, 'vaktfordelingen', async () => (await admin.locator('.vaktfordeling[aria-busy="false"]').count()) > 0)
      const belastning = admin.locator('.vaktfordeling__belastning')
      await innen(60_000, 'vaktbelastningen', async () => (await belastning.getByRole('table', { name: /^Vaktbelastning for/ }).count()) > 0)
      await tabTil(admin, 'Hvordan fordeles vaktene?', { innenfor: '.vaktfordeling__forslag' })
      await admin.keyboard.press('Enter')
      await innen(5_000, 'forklaringen åpen', async () => (await forklaringApen(admin)) && (await forklaring(admin).getByText(/dekke flest mulig vakter/).isVisible()))
      await bilde(admin, 'a11-forklaring')
      await admin.keyboard.press('Enter')
      await innen(5_000, 'forklaringen lukket', async () => !(await forklaringApen(admin)))
      await tabTil(admin, 'Publiser forslag', { innenfor: '.vaktfordeling__kladd', bakover: true })
      const udekket = await publiser(admin, async (l) => {
        if ((await fokusnavn(admin)) !== (await l.innerText()).trim()) await tabTil(admin, (await l.innerText()).trim(), { innenfor: '[role="dialog"], .vaktfordeling__kladd' })
        await admin.keyboard.press('Enter')
      })
      krev(statusI(ALMA, D0) === v, `Alma ${D0}: ${statusI(ALMA, D0)}`)
      await bilde(admin, 'a11-publisert')
      return udekket
    })

    await apunkt('A12 bare tastatur: kollegaen i «Min plan» slår på «Varsle meg om endringer i planen min» med mellomrom, og ser vakten på forsiden', async () => {
      await velgMedTastaturet(admin, 'Rolle', 'k', () => 'reader')
      await velgMedTastaturet(admin, 'Som medarbeider', 'a', () => id(ALMA))
      await tilFanen(admin, 'Min plan')
      await innen(20_000, 'Min plan', async () => (await admin.locator('.minplan__uke').count()) > 0)
      krev((await admin.locator(`.minplan__uke a[href="#/personal/kalender/dag/${D0}"]`).count()) > 0, 'vakten står ikke i Min plan')
      await tabTil(admin, /^Varsle meg om endringer i planen min/, { innenfor: '.kalendervarsler', maks: 200 })
      // Utgangspunktet (`nyGjennomgang`): endringsvarselet er av, så mellomrom slår det på.
      krev(!(await admin.locator('section.kalendervarsler').getByRole('switch', { name: /^Varsle meg om endringer i planen min/ }).isChecked()), 'endringsvarselet er på fra før')
      await admin.keyboard.press('Space')
      await innen(15_000, 'endringsvarselet lagret', async () =>
        lokalSql(s, `select coalesce((select pa::text from public.enhetsvarselvalg where bruker_id = '${adminId}' and formal = 'kalenderendring'), '')`) === 'true',
      )
      await bilde(admin, 'a12-min-plan')
      kall.length = 0
      await tilForsiden(admin)
      await bilde(admin, 'a12-forsiden')
      krev(!kall.includes('personal_kladd'), 'kollegaen hentet kladden')
      const avvik = await dagenViserAlma(admin, v)
      krev(!avvik, avvik)
    })

    await apunkt('A13 bare tastatur: «Bytt vaktdager» med Flytt i statusboblen og piltastene, og Angre med Ctrl+Z', async () => {
      await tilKalenderen(admin)
      await velgMedTastaturet(admin, 'Rolle', 'v', () => 'planner')
      await velgMedTastaturet(admin, 'Som medarbeider', 'Home', () => '')
      const b = byttepar()
      await tabTilRutenettet(admin)
      await tilCellenMedTastaturet(admin, b.p, b.fra)
      const forrige = await angreNavn(admin)
      await admin.keyboard.press('Enter')
      await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
      await tabTil(admin, 'Flytt', { innenfor: '[role="dialog"]' })
      await admin.keyboard.press('Enter')
      const malet = () => admin.evaluate(() => {
        const m = document.querySelector('[data-tastmal]')?.closest<HTMLElement>('[data-mal-dato]')
        return m ? `${m.dataset.malPerson}|${m.dataset.malDato}` : ''
      }) as Promise<string>
      await innen(5_000, 'flyttingen begynt', async () => (await malet()) !== '')
      for (let i = 0; i < 10 && (await malet()) !== `${id(b.p)}|${b.til}`; i++) await admin.keyboard.press(b.til > b.fra ? 'ArrowRight' : 'ArrowLeft')
      krev((await malet()) === `${id(b.p)}|${b.til}`, `målet er ${await malet()}`)
      await admin.keyboard.press('Enter')
      await innen(5_000, '«Bytt vaktdager» har fokus', async () => /^Bytt vaktdager/.test(await fokusnavn(admin)))
      await bilde(admin, 'a13-valgene')
      await admin.keyboard.press('Enter')
      await h.iDb(b.p, b.til, b.v, admin)
      await h.iDb(b.q, b.fra, b.v, admin)
      await angreEtter(admin, forrige)
      await h.iDb(b.p, b.fra, b.v, admin)
      await h.iDb(b.q, b.til, b.v, admin)
      await tabTil(admin, 'Avslutt', { innenfor: '.personalvissom' })
      await admin.keyboard.press('Enter')
      await innen(15_000, '«Vis som» avsluttet', async () => (await admin.getByRole('group', { name: 'Vis som' }).getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'localAdmin')
      return `${b.p} ${b.fra} ↔ ${b.q} ${b.til}, og tilbake`
    })
  }

  if (kjor('A14', 'A15', 'A15b', 'A16', 'A17')) {
    nyGjennomgang()
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'nb-NO' })
    gjeldende = mobil
    const mkall = lyttPa(mobil, 'mobil')
    await h.medFordelingen(mobil)
    await medPush(mobil.context())
    await mobil.reload()
    const tapp = (l: Side) => l.tap()
    // Bare berøring (K-UI-2): menyen, fanene, visningsvalget, «I dag» og «Neste», sløret som lukker bunnarket,
    // «Hvordan fordeles vaktene?» og bryteren trykkes der de står på skjermen, uten adresser, taster eller programmatiske klikk. «Vis
    // som» (prøvingens rollebytte, ikke en del av forløpet) og datofeltene i forslaget settes som felt.
    /**
     * Et valg i menyen, som på telefonen: menyknappen, eventuelt en gruppe, og valget. Menyen åpner i gruppen siden hører
     * til, så den går først tilbake til hovedmenyen når den gjør det.
     */
    const viaMenyen = async (gruppe: string | null, valg: string) => {
      await mobil.locator('button.menyknapp').tap()
      await mobil.getByRole('button', { name: 'Lukk menyen' }).waitFor({ timeout: 10_000 })
      const tilbake = mobil.getByRole('button', { name: 'Tilbake til hovedmenyen' })
      if (await tilbake.isVisible()) await tilbake.tap()
      if (gruppe) await mobil.locator('button.menyvalg', { hasText: gruppe }).tap()
      await mobil.locator('a.menyvalg', { hasText: valg }).first().tap()
    }
    const kalenderKlar = () =>
      innen(20_000, 'kalenderen', async () => (await mobil.locator('.kalender').count()) > 0 && (await mobil.locator('.kal__henter').count()) === 0)
    /** En fane i kalenderen. */
    const fane = async (navn: string) => {
      await mobil.locator('a.kalenderfane', { hasText: navn }).tap()
      await innen(10_000, `fanen ${navn}`, async () => (await mobil.locator('a.kalenderfane[aria-current="page"]').innerText()).includes(navn))
    }
    /** Visningen, med valget på visningsbryteren (på smal skjerm D, M og L). */
    const visning = async (kort: string, navn: RegExp) => {
      const bryter = mobil.locator('.trinnbryter', { has: mobil.getByRole('slider', { name: 'Visning' }) })
      await bryter.locator('.trinnbryter__valg', { hasText: new RegExp(`^${kort}$`) }).tap()
      await innen(10_000, `visningen ${kort}`, async () => navn.test((await mobil.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''))
    }
    /** Dagsvisningen for dagen: fanen Kalender, «D», «I dag» og «Neste» til dagen, hvert trykk én periode frem og høyst én per dag. */
    const tilDagen = async (dag: string) => {
      await fane('Kalender')
      await kalenderKlar()
      await visning('D', /^Dag$/)
      await mobil.getByRole('button', { name: 'I dag', exact: true }).tap()
      await innen(10_000, `dagen i dag (${I_DAG})`, () => viser(mobil, I_DAG))
      const grense = dagerMellom(I_DAG, dag)
      for (let i = 0; !(await viser(mobil, dag)); i++) {
        krev(i < grense, `${dag} er ikke nådd etter ${grense} trykk på «Neste»`)
        const foer = await mobil.locator('[data-mal-dato]').first().getAttribute('data-mal-dato')
        await mobil.getByRole('button', { name: 'Neste' }).tap()
        await innen(10_000, `dagen etter ${foer}`, async () => ((await mobil.locator('[data-mal-dato]').first().getAttribute('data-mal-dato')) ?? '') > (foer ?? ''))
      }
    }
    /** Lukker bunnarket med et trykk på sløret over arket, som en finger utenfor det. */
    const lukkArket = async () => {
      await mobil.locator('.ark-slor').tap({ position: { x: 12, y: 12 } })
      await innen(5_000, 'bunnarket lukket', async () => (await mobil.locator('[role="dialog"]').count()) === 0)
    }
    try {
      await apunkt(`A14 smal skjerm: kollegaen registrerer Ferie ${D3} og Ønske om fri ${D2} i bunnarket, lyst og mørkt`, async () => {
        await mobil.goto(`${miljo!.url}/#/`)
        await viaMenyen('Personal', 'Kalender')
        await kalenderKlar()
        await visSomKollega(mobil, ALMA)
        await tilDagen(D3)
        await celle(mobil, ALMA, D3).tap()
        await innen(5_000, 'bunnarket', () => boble(mobil).isVisible())
        await iBeggeTema(mobil, 'a14-bunnark', async () => {
          const ut = await utenforSkjermen(mobil, '[role="dialog"]')
          krev(!ut.length, `bunnarket utenfor skjermen: ${ut.join(', ')}`)
        })
        await boble(mobil).getByRole('button', { name: 'Ferie', exact: true }).tap()
        await h.iDb(ALMA, D3, 'ferie', mobil)
        await lukkArket()
        await tilDagen(D2)
        await celle(mobil, ALMA, D2).tap()
        await innen(5_000, 'bunnarket', () => boble(mobil).isVisible())
        await boble(mobil).getByRole('button', { name: 'Ønske om fri', exact: true }).tap()
        await h.iDb(ALMA, D2, 'onske-fri', mobil)
        await lukkArket()
        await iBeggeTema(mobil, 'a14-dagen')
      })

      await apunkt(`A15 smal skjerm med berøring: langt trykk og dra flytter Ønske om fri ${D2} → ${D1}; et kort trykk og et langt trykk uten bevegelse flytter ingenting`, async () => {
        // På smal skjerm er uka en dagsliste; flyttingen mellom datoer prøves i måneden (slippet tolkes likt i alle visningene).
        await fane('Kalender')
        await visning('M', /^Måned$/)
        await mobil.getByRole('button', { name: 'I dag', exact: true }).tap()
        const kilde = () => mobil.locator(`button.mkort[data-mal-person="${id(ALMA)}"][data-mal-dato="${D2}"]`)
        await blaFrem(mobil, D2, manederMellom(I_DAG, D2), () => mobil.getByRole('button', { name: 'Neste' }).tap(), async () => (await mobil.locator(`[data-mal-dato="${I_DAG}"]`).count()) > 0)
        await innen(10_000, 'måneden med Ønske om fri', () => kilde().isVisible())
        krev(await kilde().getAttribute('data-flytt'), 'kollegaens egen status kan ikke flyttes')
        await kilde().evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'center', inline: 'center' }))
        await vent(300)
        const mal = mobil.locator(`div[data-mal-dato="${D1}"]`)
        const ut = await utenforSkjermen(mobil, `div[data-mal-dato="${D1}"], div[data-mal-dato="${D2}"]`)
        krev(!ut.length, `datoene står utenfor skjermen: ${ut.join(', ')}`)
        await bilde(mobil, 'a15-maaneden')
        // Et kort trykk uten bevegelse åpner bare bunnarket.
        await kilde().tap()
        await innen(5_000, 'bunnarket etter et kort trykk', () => boble(mobil).isVisible())
        krev(statusI(ALMA, D2) === 'onske-fri' && statusI(ALMA, D1) === '', 'et kort trykk flyttet statusen')
        await bilde(mobil, 'a15-kort-trykk')
        await lukkArket()
        // Et langt trykk uten bevegelse flytter ingenting.
        await langtTrykkOgDra(mobil, await midten(kilde()), null)
        await vent(500)
        krev(statusI(ALMA, D2) === 'onske-fri' && statusI(ALMA, D1) === '', 'et langt trykk uten bevegelse flyttet statusen')
        krev(!(await mobil.evaluate((merke: string) => document.documentElement.hasAttribute(merke), DRAG)), 'draget står etter at fingeren er løftet')
        if (await boble(mobil).count()) await lukkArket()
        // Langt trykk og dra: statusen flyttes til datoen spissen står på.
        await langtTrykkOgDra(mobil, await midten(kilde()), await midten(mal))
        await h.iDb(ALMA, D1, 'onske-fri', mobil)
        await h.iDb(ALMA, D2, '', mobil)
        await bilde(mobil, 'a15-flyttet')
        await ingenSiderulling(mobil, 'uka etter flyttingen')
      })

      await apunkt(`A15b smal skjerm med berøring: i «Velg flere» velger et langt trykk området fra startcellen som Shift+klikk (${D1}–${D3}), bare egne celler, uten å flytte noe`, async () => {
        await visning('L', /^Tidslinje$/)
        await mobil.getByRole('button', { name: 'I dag', exact: true }).tap()
        const valgte = async () =>
          (await mobil.locator('button[aria-selected="true"][data-mal-dato]').evaluateAll((b: HTMLElement[]) => b.map((x) => `${x.dataset.malPerson}|${x.dataset.malDato}`))).sort()
        const start = celle(mobil, ALMA, D1)
        const annen = mobil.locator(`button[data-mal-dato="${D3}"]:not([data-mal-person="${id(ALMA)}"])`).first()
        await innen(10_000, 'tidslinjen med Almas celler', () => start.isVisible())
        await start.evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'center', inline: 'center' }))
        await mobil.getByRole('button', { name: 'Velg flere' }).tap()
        await start.tap()
        await innen(5_000, 'startcellen valgt', async () => (await valgte()).join() === `${id(ALMA)}|${D1}`)
        krev(await mobil.locator('.kalender[data-omradetrykk]').count(), 'områdevalget gjelder ikke etter startcellen')
        // Et langt trykk på en annens celle: rektangelet til den, men bare Almas celler, og ingenting flyttes eller åpnes.
        await annen.evaluate((e: HTMLElement) => e.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
        await langtTrykkOgDra(mobil, await midten(annen), null)
        const venter = [D1, D2, D3].map((d) => `${id(ALMA)}|${d}`).sort()
        await innen(5_000, 'området valgt', async () => (await valgte()).join() === venter.join())
        krev(!(await mobil.evaluate((merke: string) => document.documentElement.hasAttribute(merke), DRAG)), 'det lange trykket begynte et drag')
        krev((await mobil.locator('[role="dialog"]').count()) === 0, 'det lange trykket åpnet et ark')
        await bilde(mobil, 'a15b-omraade')
        // Et kort trykk tar én celle ut som før.
        await celle(mobil, ALMA, D2).tap()
        await innen(5_000, 'cellen tatt ut', async () => (await valgte()).join() === [D1, D3].map((d) => `${id(ALMA)}|${d}`).sort().join())
        krev(statusI(ALMA, D1) === 'onske-fri' && statusI(ALMA, D3) === 'ferie' && statusI(ALMA, D2) === '', 'en status er endret av gesten')
        await mobil.getByRole('region', { name: 'Flervalg' }).getByRole('button', { name: 'Avslutt' }).tap()
        await ingenSiderulling(mobil, 'tidslinjen etter områdevalget')
      })

      await apunkt('A16 smal skjerm: Vaktfordeling med forslag, «Hvordan fordeles vaktene?» og vaktbelastningen, justering og publisering, lyst og mørkt', async () => {
        await visSomVaktplanansvarlig(mobil)
        await fane('Vaktfordeling')
        await innen(20_000, 'vaktfordelingen', async () => (await mobil.locator('.vaktfordeling[aria-busy="false"]').count()) > 0)
        const skjema = mobil.locator('.vaktfordeling__forslag')
        await skjema.getByLabel('Fra').fill(D0)
        await skjema.getByLabel('Til').fill(D4)
        await skjema.getByRole('button', { name: 'Lag forslag' }).tap()
        await innen(60_000, 'forslaget i kladden', async () => /^[1-9]\d*\|true$/.test(kladden()))
        await innen(10_000, 'kladden vist', () => mobil.locator('.vaktfordeling__kladd').getByText('Ikke publisert').isVisible())
        const belastning = mobil.locator('.vaktfordeling__belastning')
        await innen(60_000, 'vaktbelastningen', async () => (await belastning.getByRole('table', { name: /^Vaktbelastning for/ }).count()) > 0 && (await belastning.getAttribute('aria-busy')) === 'false')
        const ramme = '.vaktfordeling__kladd, .vaktfordeling__forslag, .vaktfordeling__belastning, .vaktfordeling__publisering, .personaltabell__ramme, .vaktfordeling__knapper button'
        await iBeggeTema(mobil, 'a16-kladden', async () => {
          const ut = await utenforSkjermen(mobil, ramme)
          krev(!ut.length, `utenfor skjermen: ${ut.join(', ')}`)
        })
        await belastning.scrollIntoViewIfNeeded()
        await iBeggeTema(mobil, 'a16-belastning')
        await ingenVurdering(mobil)
        await forklaring(mobil).locator('summary').scrollIntoViewIfNeeded()
        await forklaring(mobil).locator('summary').tap()
        await innen(5_000, 'forklaringen åpen', async () => (await forklaringApen(mobil)) && (await forklaring(mobil).getByText(/dekke flest mulig vakter/).isVisible()))
        await iBeggeTema(mobil, 'a16-forklaring', async () => {
          const ut = await utenforSkjermen(mobil, '.vaktfordeling__forslag details, .vaktfordeling__forklaring p, .vaktfordeling__forklaring li')
          krev(!ut.length, `forklaringen utenfor skjermen: ${ut.join(', ')}`)
        })
        await forklaring(mobil).locator('summary').tap()
        await innen(5_000, 'forklaringen lukket', async () => !(await forklaringApen(mobil)))
        // Justeringen i dagsvisningen, med berøring.
        velgVakt()
        await tilDagen(D0)
        await celle(mobil, ALMA, D0).tap()
        await innen(5_000, 'bunnarket', () => boble(mobil).isVisible())
        await boble(mobil).getByRole('button', { name: VAKTNAVN[v], exact: true }).tap()
        await overta(mobil, tapp)
        await lukkArket()
        await fane('Vaktfordeling')
        await innen(20_000, 'vaktfordelingen', async () => (await mobil.locator('.vaktfordeling[aria-busy="false"]').count()) > 0)
        const udekket = await publiser(mobil, tapp)
        await iBeggeTema(mobil, 'a16-publisert')
        return `${udekket}; Alma ${VAKTNAVN[v]} ${D0}`
      })

      await apunkt('A17 smal skjerm: kollegaen i «Min plan» med påminnelsesvalgene på én rad, de samme under bjella som før, og forsiden, lyst og mørkt', async () => {
        await fane('Kalender')
        await kalenderKlar()
        await visSomKollega(mobil, ALMA)
        await fane('Min plan')
        await innen(20_000, 'Min plan', async () => (await mobil.locator(`.minplan__uke a[href="#/personal/kalender/dag/${D0}"]`).count()) > 0)
        await iBeggeTema(mobil, 'a17-min-plan')
        const varsler = mobil.locator('section.kalendervarsler')
        const paaminnelse = varsler.getByRole('switch', { name: 'Send meg påminnelser om vakter og oppgaver' })
        await paaminnelse.waitFor({ timeout: 30_000 })
        // Utgangspunktet (`nyGjennomgang`): påminnelsene er av, og ingen er lagt til.
        krev(!(await paaminnelse.isChecked()), 'påminnelsene er på fra før')
        await innen(15_000, 'bryteren klar', async () => !(await paaminnelse.isDisabled()))
        await varsler.locator('label.bryter', { hasText: 'Send meg påminnelser om vakter og oppgaver' }).tap()
        const gruppe = varsler.getByRole('group', { name: VAKTNAVN[v] })
        await innen(15_000, 'påminnelsene på', async () => (await paaminnelse.isChecked()) && (await gruppe.locator('li').count()) === 0)
        await gruppe.getByRole('button', { name: 'Legg til påminnelse' }).tap()
        await innen(15_000, 'påminnelsen', async () => (await gruppe.locator('li').count()) === 1)
        await varsler.scrollIntoViewIfNeeded()
        await iBeggeTema(mobil, 'a17-paaminnelser', async () => {
          const ut = await utenforSkjermen(mobil, 'section.kalendervarsler, section.kalendervarsler select, section.kalendervarsler input, section.kalendervarsler button, section.kalendervarsler .bryter')
          krev(!ut.length, `påminnelsesvalgene utenfor skjermen: ${ut.join(', ')}`)
          const avkuttet = await avkuttedeValg(mobil, 'section.kalendervarsler select')
          krev(!avkuttet.length, `avkuttet valgliste: ${avkuttet.join(', ')}`)
          // Den kompakte raden: når, klokkeslettet og «Fjern» på én linje, uten «kl.».
          const rad = gruppe.locator('li').first()
          const midt = await Promise.all(['select', 'input', 'button'].map(async (v) => ((b) => b.y + b.height / 2)((await rad.locator(v).boundingBox())!)))
          krev(Math.max(...midt) - Math.min(...midt) < 4, `raden brytes: ${midt.join(', ')}`)
          krev(!(await rad.innerText()).includes('kl.'), 'raden har «kl.»')
        })
        // Den samme påminnelsen under bjella (varselinnstillingene): utformingen der er som før, med «kl.».
        await mobil.getByRole('button', { name: /^Varsler( \(\d+ uleste\))?$/ }).tap()
        await mobil.getByRole('dialog', { name: 'Varsler' }).getByRole('button', { name: 'Varselinnstillinger' }).tap()
        const innstillinger = mobil.getByRole('dialog', { name: 'Varselinnstillinger' })
        const bjellegruppe = innstillinger.getByRole('group', { name: VAKTNAVN[v] })
        await innen(15_000, 'påminnelsen under bjella', async () => (await bjellegruppe.locator('li').count()) === 1)
        krev((await bjellegruppe.locator('li label.paaminnelser__kl').innerText()).trim() === 'kl.', '«kl.» mangler under bjella')
        krev((await innstillinger.locator('.paaminnelser--kompakt').count()) === 0, 'den kompakte utgaven under bjella')
        await bjellegruppe.scrollIntoViewIfNeeded()
        await iBeggeTema(mobil, 'a17-bjella', async () => {
          const ut = await utenforSkjermen(mobil, '[role=dialog] .paaminnelser, [role=dialog] .paaminnelser select, [role=dialog] .paaminnelser input, [role=dialog] .paaminnelser button')
          krev(!ut.length, `påminnelsene under bjella utenfor skjermen: ${ut.join(', ')}`)
          const avkuttet = await avkuttedeValg(mobil, '[role=dialog] .paaminnelser select')
          krev(!avkuttet.length, `avkuttet valgliste under bjella: ${avkuttet.join(', ')}`)
        })
        await innstillinger.getByRole('button', { name: 'Lukk varselinnstillinger' }).tap()
        await innstillinger.waitFor({ state: 'detached', timeout: 10_000 })
        mkall.length = 0
        await viaMenyen(null, 'Forsiden')
        await innen(30_000, 'Dagen i dag', async () => (await dagen(mobil).locator('.dagen__innhold, .dagen__tom').count()) > 0)
        await iBeggeTema(mobil, 'a17-forsiden')
        krev(!mkall.includes('personal_kladd'), 'kollegaen hentet kladden')
        const avvik = await dagenViserAlma(mobil, v, tapp)
        krev(!avvik, avvik)
      })
    } finally {
      gjeldende = admin
      await mobil.context().close()
    }
  }
} catch (e) {
  if (e instanceof Avbrutt) await punkt(`Avbrutt med vilje (QA_AVBRYT_ETTER=${avbrytEtter})`, async () => `kladd i Sandkasse nå: ${kladden() || 'ingen'}`)
  else
    await punkt('Oppsettet av Sandkasse og testmiljøet', async () => {
      throw e
    })
} finally {
  await punkt('A18 ingen rester: det kjøringen la inn, er fjernet, og Sandkasse, publisert omfang og «Vis som» er som før', async () => {
    rydd()
    const etter = avtrykk()
    if (etter !== utgangspunkt.avtrykk) {
      const avvik = utgangspunkt.speil.filter((sp) => speil(sp.tabell, sp.filter).rader !== sp.rader).map((sp) => sp.tabell)
      throw new Error(`ikke som før: ${avvik.join(', ') || 'registreringene, medarbeiderne, kladden, publiseringene eller endringsloggen i Sandkasse'}`)
    }
    return `publisert omfang ${publisertTil() || 'uten rad'}; «Vis som» ${utgangspunkt.speil[4]!.rader === '[]' ? 'av' : 'satt tilbake'}`
  })
  await miljo?.avslutt()
  rapport()
}
