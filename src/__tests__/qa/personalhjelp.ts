/**
 * Felles for nettleserkontrollene av personalkalenderen (`personalnettleser.ts`,
 * `personalkalendernettleser.ts`, `personalarbeidsforlop.ts` m.fl.) i det lokale testmiljøet
 * (docs/qa-testmiljo.md): punktene og rapporten, det syntetiske Sandkasse og
 * medlemskapene, menyen, adressene og fagmiljøbyttet. Bare syntetiske kontoer
 * og medarbeidere.
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { behandleFordeling } from '../../personal/fordeling/endepunkt'
import { FORDELINGSADRESSE } from '../../personal/kalender/kladdmodell'
import { lokalSql, type Status } from './lokalmiljo'
import { byttFagmiljoITopp } from './fagmiljovalg'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Side = any
export const logg = (t: string) => console.log(`[personal] ${t}`)
export const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

export const utfall: { punkt: string; ok: boolean; merknad: string }[] = []
export const mappe = process.env.QA_SKJERMBILDER
if (mappe) mkdirSync(mappe, { recursive: true })
export async function bilde(side: Side, navn: string) {
  await vent(300)
  if (mappe) await side.screenshot({ path: join(mappe, `${navn}.png`) }).catch(() => undefined)
}
export async function punkt(kode: string, arbeid: () => Promise<string | void>) {
  logg(kode)
  try {
    const m = (await arbeid()) ?? ''
    utfall.push({ punkt: kode, ok: true, merknad: m })
    logg(`  ok ${m}`)
  } catch (e) {
    const linjer = e instanceof Error ? e.message.split('\n') : [String(e)]
    utfall.push({ punkt: kode, ok: false, merknad: linjer[0]! })
    logg(`  FEIL ${linjer.slice(0, 8).join('\n       ')}`)
  }
}
/**
 * Punktene i ett QA-forløp: ved feil et skjermbilde av den gjeldende siden (`feil-<kode>.png`)
 * og museknappen sluppet, så neste punkt ikke drar videre. `QA_PUNKTER=GP1a,GP3b` kjører bare
 * de punktene (hvert punkt står for seg). Sett `side` til siden punktene bruker.
 */
export function qapunkter() {
  const valgte = process.env.QA_PUNKTER?.split(',').map((x) => x.trim())
  const p = {
    side: null as Side,
    punkt: async (kode: string, arbeid: () => Promise<string | void>) => {
      const id = kode.split(' ')[0]!
      if (valgte && !valgte.includes(id)) return
      await punkt(kode, async () => {
        try {
          return await arbeid()
        } catch (e) {
          if (p.side) {
            await bilde(p.side, `feil-${id}`)
            await p.side.mouse.up().catch(() => undefined)
          }
          throw e
        }
      })
    },
  }
  return p
}
export function krev(b: unknown, hva: string): asserts b {
  if (!b) throw new Error(hva)
}
export async function innen(ms: number, hva: string, sjekk: () => Promise<boolean>) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await sjekk().catch(() => false)) return Date.now() - start
    await vent(100)
  }
  throw new Error(`Ikke innen ${ms / 1000} s: ${hva}`)
}

export const SANDKASSE = 'Sandkasse'
/** En av de syntetiske medarbeiderne i Sandkasse (`*_personal_utproving.sql`). */
export const SYNTETISK = 'Alma Berg'
export const STANDARD = 'OUS Klinisk farmakologi'
export const GRUNN = 'QA: personalkalenderen i det lokale testmiljøet (syntetisk)'

/**
 * SQL som legger registreringer rett i den operative planen og erstatter det
 * som står på de dagene hos medarbeiderne, så hver av dem har nøyaktig den
 * ene statusen etterpå (som `on conflict … do update` før #1028, da det var
 * høyst én status per dag i databasen). `kolonner` er kolonnene i
 * `personal.oppforinger` med `medarbeider_id` og `dato`, og hver rad verdiene
 * i samme rekkefølge, som `('<fagmiljø>', '<medarbeider>', '<dato>', …)`.
 */
export function erstattDagene(kolonner: readonly string[], rader: readonly string[]): string {
  const verdier = rader.join(', ')
  return `delete from personal.oppforinger o using (values ${verdier}) v (${kolonner.join(', ')})
    where o.medarbeider_id = v.medarbeider_id::uuid and o.dato = v.dato::date;
    insert into personal.oppforinger (${kolonner.join(', ')}) values ${verdier}`
}
/** Det syntetiske Sandkasse, med `qa-admin` som medlem og lokal administrator. */
export function sikreSandkasse(s: Status, admin: string) {
  const finnes = lokalSql(s, `select id from public.fagmiljoer where nokkel = 'sandkasse'`)
  const id =
    finnes ||
    lokalSql(
      s,
      `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${startportSql('sandkasse')}
       with f as (insert into public.fagmiljoer (nokkel, navn, apent_for_medlemmer) values ('sandkasse', '${SANDKASSE}', true) returning id),
            m as (insert into public.medlemskap (bruker_id, fagmiljo_id) select '${admin}', id from f),
            a as (insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) select '${admin}', id from f)
       select id from f; commit;`,
    )
      .split('\n')
      .find((l) => /^[0-9a-f-]{36}$/.test(l))!
  krev(id, 'Sandkasse ble ikke laget')
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     update public.fagmiljoer set testmiljo = true where id = '${id}' and not testmiljo;
     insert into public.medlemskap (bruker_id, fagmiljo_id) select '${admin}', '${id}'
       where not exists (select 1 from public.medlemskap where bruker_id = '${admin}' and fagmiljo_id = '${id}' and status = 'aktiv');
     insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) select '${admin}', '${id}'
       where not exists (select 1 from public.fagmiljoadministratorer where bruker_id = '${admin}' and fagmiljo_id = '${id}');
     commit;`,
  )
  kjorMigrasjon(s, 'personal_utproving')
  // Møte med vaktvalget (#878) legges bare til fagmiljøer som fantes da migrasjonen ble kjørt. Bare blokken som
  // legger til statusene: hele migrasjonen ville erstattet senere utgaver av funksjonene den lager (som
  // `personal.oppsettformfeil` fra #1026 og #1028) med sine egne.
  kjorMigrasjonsblokk(s, 'personal_mote_vaktvalg', 'mote')
  return id
}

/**
 * Kjører migrasjonen med navnet (uten tidspunktet) på nytt i det lokale
 * testmiljøet, f.eks. en som gjelder Sandkasse og ikke gjorde noe da
 * migrasjonene ble kjørt, fordi Sandkasse ikke fantes ennå. Med `erstatt`
 * byttes teksten først, f.eks. nøkkelen til fagmiljøet en pilotmigrasjon
 * gjelder, så det samme oppsettet kan prøves i et syntetisk fagmiljø.
 */
export function kjorMigrasjon(s: Status, navn: string, erstatt: Readonly<Record<string, string>> = {}) {
  kjorSql(s, Object.entries(erstatt).reduce((sql, [fra, til]) => sql.replaceAll(fra, til), migrasjon(navn)))
}

/**
 * Kjører bare blokken `do $<blokk>$ … $<blokk>$;` i migrasjonen med navnet,
 * f.eks. et steg som gjelder Sandkasse i en migrasjon som ellers ikke kan
 * kjøres på nytt.
 */
export function kjorMigrasjonsblokk(s: Status, navn: string, blokk: string) {
  const kilde = migrasjon(navn)
  const merke = `$${blokk}$`
  const start = kilde.indexOf(`do ${merke}`)
  const slutt = start < 0 ? -1 : kilde.indexOf(`${merke};`, start + merke.length + 3)
  krev(start >= 0 && slutt > start, `fant ikke blokken ${blokk} i migrasjonen ${navn}`)
  kjorSql(s, kilde.slice(start, slutt + merke.length + 1))
}

function migrasjon(navn: string): string {
  const fil = readdirSync('supabase/migrations').find((f) => f.endsWith(`_${navn}.sql`))
  krev(fil, `fant ikke migrasjonen ${navn}`)
  return readFileSync(join('supabase/migrations', fil!), 'utf8')
}

const kjorSql = (s: Status, sql: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${sql}; commit;`)

/**
 * Periodeoppsettet i Sandkasse som migrasjonene gir OUS Klinisk farmakologi:
 * periodene går over fridagene (`periodsBridgeDaysOff`, #843) og Borte kan
 * gjelde på ubestemt tid (`indefinite`, #861; docs/personal-aktiviteter.md
 * §14). En ny versjon av oppsettet fra i dag når den gjeldende mangler noe.
 * Sandkasse lages etter migrasjonene i det lokale miljøet, så det
 * migrasjonene gjorde for de andre fagmiljøene, gjøres her.
 */
export function sikrePeriodeoppsett(s: Status, fagmiljo: string) {
  kjorSql(
    s,
    `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
     select g.fagmiljo_id, g.versjon + 1, greatest(personal.i_dag(g.fagmiljo_id), g.gjelder_fra), g.tidssone, g.arbeidsaar_start, g.skjul_helg, n.regler
     from personal.gjeldende_oppsett('${fagmiljo}') g
     cross join lateral (select jsonb_set(g.regler || '{"periodsBridgeDaysOff": true}', '{statuses}', (
       select jsonb_agg(case when x.s ->> 'id' = 'borte' then (x.s - 'period') || '{"indefinite": true}' else x.s - 'period' end order by x.n)
       from jsonb_array_elements(g.regler -> 'statuses') with ordinality x (s, n))) as regler) n
     where g.versjon is not null and n.regler is distinct from g.regler`,
  )
}

/**
 * Pilotoppsettet i fagmiljøet som SQL (reglene som `jsonb`): versjon 1 fra `*_personal_utproving.sql`, med
 * Møte-statusene `sikreSandkasse` legger til i det lokale testmiljøet. Det er oppsettet arbeidsforløpet regner med.
 */
export const pilotreglerSql = (fagmiljo: string) =>
  `(select jsonb_set(p.regler, '{statuses}', (p.regler -> 'statuses') || coalesce((
      select jsonb_agg(x.s order by x.n) from personal.gjeldende_oppsett('${fagmiljo}') g
      cross join lateral jsonb_array_elements(g.regler -> 'statuses') with ordinality x (s, n)
      where x.s ->> 'id' like 'mote%' and not exists (select 1 from jsonb_array_elements(p.regler -> 'statuses') y where y ->> 'id' = x.s ->> 'id')), '[]'::jsonb))
    from personal.oppsett p where p.fagmiljo_id = '${fagmiljo}' and p.versjon = 1)`

/**
 * Setter fagmiljøet tilbake til pilotoppsettet ({@link pilotreglerSql}) som et nytt oppsett fra i dag, når en annen
 * kontroll har lagt noe til (ferieplanleggingen fra `personal_ferie_utproving`, {@link sikrePeriodeoppsett}). De
 * kontrollene legger sitt til igjen når de kjøres. Bare i det lokale testmiljøet (#1114).
 */
export function sikrePilotoppsett(s: Status, fagmiljo: string) {
  kjorSql(
    s,
    `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
     select g.fagmiljo_id, g.versjon + 1, greatest(personal.i_dag(g.fagmiljo_id), g.gjelder_fra), g.tidssone, g.arbeidsaar_start, g.skjul_helg, n.regler
     from personal.gjeldende_oppsett('${fagmiljo}') g
     cross join lateral (select ${pilotreglerSql(fagmiljo)} as regler) n
     where g.versjon is not null and n.regler is not null and n.regler is distinct from g.regler`,
  )
}

/** Gir brukeren aktivt medlemskap i fagmiljøet, uten å gjøre det til primærmedlemskap. */
export function sikreMedlem(s: Status, bruker: string, fagmiljo: string) {
  lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
     insert into public.medlemskap (bruker_id, fagmiljo_id) select '${bruker}', '${fagmiljo}'
       where not exists (select 1 from public.medlemskap where bruker_id = '${bruker}' and fagmiljo_id = '${fagmiljo}' and status = 'aktiv');
     commit;`,
  )
}

/** Avslutter «Vis som» for brukeren, så en kjøring ikke starter i et valg en tidligere kjøring la igjen. */
export function glemVisSom(s: Status, bruker: string) {
  lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); delete from personal.vis_som where bruker_id = '${bruker}'; commit;`)
}

/** Følger med på om koden til personalsiden og kallene til personalfunksjonene hentes. */
export function lytt(side: Side) {
  const spor = { kode: [] as string[], kall: [] as string[] }
  side.on('request', (r: { url(): string }) => {
    const url = r.url()
    if (/Personalside[^/]*\.js/.test(url)) spor.kode.push(url)
    const kall = /\/rest\/v1\/rpc\/(personal_[a-z_]+)/.exec(url)
    if (kall) spor.kall.push(kall[1]!)
  })
  return spor
}

export const valgene = (side: Side): Promise<string[]> => side.locator('nav.sidemeny .menyniva .menyvalg__navn').allInnerTexts()
export const apenMeny = async (side: Side) => (await side.locator('nav.sidemeny').getAttribute('data-apen')) === 'ja'
export async function hovedvalgene(side: Side): Promise<string[]> {
  for (let forsok = 0; forsok < 3 && !(await apenMeny(side)); forsok++) {
    await side.keyboard.press('Control+m')
    await innen(1_000, 'menyen åpen', () => apenMeny(side)).catch(() => undefined)
  }
  krev(await apenMeny(side), 'menyen åpnet seg ikke')
  const meny = side.getByRole('navigation', { name: 'Meny', exact: true })
  for (const etikett of ['Til hovedmenyen', /^Tilbake til/]) {
    const knapp = meny.getByRole('button', { name: etikett })
    if (await knapp.count()) await knapp.first().click()
  }
  const valg = await valgene(side)
  await side.keyboard.press('Escape')
  return valg
}

/**
 * På smale flater står filtrene, angre og visningens egne valg i skuffen «Filtre og valg» (#1111),
 * som i fullsidevisningen: åpner skuffen når den finnes og er lukket. Uten skuff gjør kallet ingenting.
 */
export async function apneFiltreOgValg(side: Side) {
  const knapp = side.locator('.fullside__valgknapp[aria-expanded="false"]')
  if (await knapp.count()) await knapp.first().click()
}

/** Lukker skuffen «Filtre og valg» når den står åpen, så flaten under vises igjen. Uten åpen skuff gjør kallet ingenting. */
export async function lukkFiltreOgValg(side: Side) {
  const apen = side.locator('.fullside__valgknapp[aria-expanded="true"]')
  if (!(await apen.count())) return
  await side.keyboard.press('Escape')
  await innen(2_000, '«Filtre og valg» lukket', async () => (await apen.count()) === 0)
}

/** Velger visningen på visningsbryteren med navnet den står med (Dag, Uke, 4 uker, Måned, Tidslinje). */
export async function velgVisning(side: Side, navn: string) {
  const bryter = side.getByRole('slider', { name: 'Visning' })
  await side.locator('.trinnbryter', { has: bryter }).locator('.trinnbryter__valg', { hasText: new RegExp(`^${navn}$`) }).click()
  await innen(10_000, `visningen ${navn}`, async () => (await bryter.getAttribute('aria-valuetext')) === navn)
}

/** Går til adressen i appen, slik en lenke eller adressefeltet gjør. */
export async function tilAdressen(side: Side, adresse: string) {
  await side.evaluate((a: string) => (window.location.hash = a), adresse)
}

export async function somUkjent(side: Side, adresse: string) {
  await innen(10_000, '«Siden finnes ikke»', async () => (await side.getByRole('heading', { level: 1, name: 'Siden finnes ikke' }).count()) > 0)
  const t: { hash: string; tittel: string; side: string | null } = await side.evaluate(() => ({
    hash: location.hash,
    tittel: document.title,
    side: document.querySelector('.app')?.getAttribute('data-side') ?? null,
  }))
  krev(t.hash === adresse, `adressen ${t.hash}`)
  krev(t.tittel === 'Siden finnes ikke – Nanomol', `tittelen ${t.tittel}`)
  krev(t.side === 'ukjent', `data-side ${t.side}`)
}

/** Går til forsiden og bytter fagmiljøet fra toppmenyen (`fagmiljovalg.ts`). */
export async function byttFagmiljo(side: Side, til: string) {
  await tilAdressen(side, '#/')
  await byttFagmiljoITopp(side, til)
}

/**
 * Trykker en tast som en bokstav på tastaturet. Playwright kjenner bare tastene på et amerikansk
 * tastatur og sender ingen `keydown` for andre tegn, så Å, Æ og Ø sendes som den `keydown`
 * et norsk tastatur gir, til elementet med fokus.
 */
export async function trykkTast(side: Side, tast: string) {
  if (/^[\x20-\x7e]$/.test(tast)) return side.keyboard.press(tast)
  await side.evaluate((key: string) => {
    const mal = document.activeElement ?? document.body
    mal.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    mal.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }))
  }, tast)
}

/** Trykker Tab til knappen med navnet har fokus, og trykker Enter, som med tastaturet alene. */
export async function medTastaturet(side: Side, knapp: string) {
  for (let i = 0; i < 40; i++) {
    const navn: string = await side.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
    if (navn === knapp) return side.keyboard.press('Enter')
    await side.keyboard.press('Tab')
  }
  throw new Error(`fant ikke ${knapp} med Tab`)
}

/**
 * Det kontrollene av selve kalenderen (`personalkalendernettleser.ts`,
 * `personalarbeidsforlop.ts`) gjør i Sandkasse: cellene og statusboblen,
 * angre, «Vis som», fanen Vaktfordeling med serverendepunktet for forslaget,
 * og det databasen har for en celle. `url` gir adressen til appen når
 * testmiljøet er åpnet.
 */
export function kalenderhjelp(s: Status, sandkasse: string, url: () => string) {
  const sql = (q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
  /** Id-en til en syntetisk medarbeider i Sandkasse. */
  const id = (navn: string) => lokalSql(s, `select id from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and syntetisk_navn = '${navn}'`)
  /** Statusen databasen har for cellen, eller tom. */
  const statusI = (navn: string, dag: string) =>
    lokalSql(s, `select coalesce((select status_id from personal.oppforinger where medarbeider_id = '${id(navn)}' and dato = '${dag}'), '')`)
  /** Kladdcellen i databasen som `status|låst`, eller tom. */
  const kladdcelle = (navn: string, dag: string) =>
    lokalSql(
      s,
      `select coalesce((select coalesce(c.status_id, '') || '|' || c.laast from personal.kladdceller c join personal.kladder k on k.id = c.kladd_id where k.fagmiljo_id = '${sandkasse}' and c.medarbeider_id = '${id(navn)}' and c.dato = '${dag}'), '')`,
    )
  /** Antallet celler i kladden, og om den har et forslag (`n|forslag`), eller tom uten kladd. */
  const kladden = () =>
    lokalSql(
      s,
      `select coalesce((select (select count(*) from personal.kladdceller c where c.kladd_id = k.id) || '|' || (k.forslag is not null) from personal.kladder k where k.fagmiljo_id = '${sandkasse}'), '')`,
    )
  const celle = (side: Side, navn: string, dag: string) => side.locator(`button[data-mal-person="${id(navn)}"][data-mal-dato="${dag}"]`)
  const boble = (side: Side) => side.locator('[role="dialog"]').last()
  /**
   * Kalenderen lastet på nytt med adressen. Siden lastes fra en tom side, ikke med `reload`: en dag i adressen
   * (`#/personal/kalender/dag/…`) erstattes av `#/personal/kalender` når den er åpnet, og en ny innlasting etterpå ville mistet den.
   */
  async function tilKalenderen(side: Side, adresse = '#/personal/kalender') {
    await side.goto('about:blank')
    await side.goto(`${url()}/${adresse}`)
    await innen(20_000, 'kalenderen', async () => (await side.locator('.kalender').count()) > 0 && (await side.locator('.kal__henter').count()) === 0)
  }
  /**
   * «Hva vil du redigere?» på en dag i en periode (#945): svarer med `svar`, eller med valget boblen foreslår
   * (det som har fokus). Venter til boblen vet om dagen er i en periode (seriene hentet); `false` svarer ikke.
   */
  async function svarHva(side: Side, svar?: 'Hele perioden' | 'Bare denne dagen' | false) {
    const sporsmal = boble(side).getByRole('group', { name: 'Hva vil du redigere?' })
    const ferdig = async () =>
      (await sporsmal.isVisible()) || ((await boble(side).getByRole('slider', { name: 'Varighet', exact: true }).isVisible()) && !(await boble(side).getByText('Henter perioden …').isVisible()))
    await innen(5_000, 'statusboblen hentet', ferdig).catch(() => undefined)
    if (svar === false || !(await sporsmal.isVisible())) return
    await (svar ? sporsmal.getByRole('button', { name: svar, exact: true }) : sporsmal.locator('[data-autofocus]')).click()
  }
  async function settStatus(side: Side, navn: string, dag: string, status: string) {
    await celle(side, navn, dag).click()
    await innen(5_000, 'statusboblen', () => boble(side).isVisible())
    await svarHva(side)
    await boble(side).getByRole('button', { name: status, exact: true }).click()
  }
  /** Det Ctrl+Z angrer nå, slik knappen sier det. */
  const angreNavn = (side: Side): Promise<string> =>
    side
      .getByRole('button', { name: /^(Angre: |Ingenting å angre)/ })
      .first()
      .evaluate((el: Element) => el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent ?? '')
  /**
   * Ctrl+Z når kalenderen har fått svaret på endringen, ikke bare når databasen
   * har den: før det venter endringen fortsatt, og angre gjelder den forrige.
   */
  async function angreEtter(side: Side, forrige: string) {
    await innen(10_000, 'Angre for den nye endringen', async () => (await angreNavn(side)) !== forrige)
    await side.keyboard.press('Control+z')
  }
  /**
   * Ctrl+Shift+Z når kalenderen har fått svaret på angringen (knappen sier hva som gjøres om), ikke bare når
   * databasen har det: før det ber kalenderen om å vente.
   */
  async function gjorOm(side: Side) {
    const knapp = side.getByRole('button', { name: /^(Gjør om: |Ingenting å gjøre om)/ }).first()
    await innen(10_000, 'Gjør om for angringen', async () => /^Gjør om: /.test((await knapp.getAttribute('aria-label')) ?? ''))
    await side.keyboard.press('Control+Shift+z')
  }
  async function lukkBoble(side: Side) {
    if (await boble(side).count()) await side.keyboard.press('Escape')
    await innen(5_000, 'boblen lukket', async () => (await side.locator('[role="dialog"]').count()) === 0)
  }
  /** «Vis som» kollega, eventuelt som en av de syntetiske medarbeiderne. */
  const visSomKollega = (side: Side, navn?: string) => visSomRolle(side, 'reader', navn)
  /** «Vis som» med rollen (under den egne), eventuelt som en av de syntetiske medarbeiderne. */
  async function visSomRolle(side: Side, rolle: 'reader' | 'planner', navn?: string) {
    const visSom = side.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption(rolle)
    await innen(15_000, `som ${rolle}`, async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === rolle)
    if (navn) {
      await visSom.getByRole('combobox', { name: 'Som medarbeider' }).selectOption({ label: navn })
      await innen(15_000, `som ${navn}`, async () => (await visSom.getByRole('combobox', { name: 'Som medarbeider' }).inputValue()) === id(navn))
    }
    await innen(20_000, 'kalenderen hentet', async () => (await side.locator('.kal__henter').count()) === 0)
  }
  async function avsluttVisSom(side: Side) {
    const visSom = side.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('button', { name: 'Avslutt' }).click()
    await innen(15_000, 'tilbake som lokal administrator', async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'localAdmin')
  }
  /** Til fanen Vaktfordeling, når kladden er hentet. */
  async function tilVaktfordelingen(side: Side) {
    await side.goto(`${url()}/#/personal/vaktfordeling`)
    await side.reload()
    await innen(20_000, 'vaktfordelingen', async () => (await side.locator('.vaktfordeling[aria-busy="false"]').count()) > 0)
  }
  /** Venter til databasen har statusen for cellen; feilen sier hva den har, og meldingene i `side`. */
  async function iDb(navn: string, dag: string, status: string, side?: Side) {
    try {
      await innen(10_000, `${navn} ${dag}: «${status}» i databasen`, async () => statusI(navn, dag) === status)
    } catch (e) {
      const meldinger: string[] = side ? await side.locator('.kmelding').allInnerTexts() : []
      throw new Error(`${(e as Error).message} (har «${statusI(navn, dag)}»; meldinger: ${meldinger.join(' / ')})`)
    }
  }
  /**
   * Serverendepunktet for forslaget, kjørt her mot den lokale databasen, for
   * siden (appen serveres uten Vercels funksjoner). Svarene til nettleseren
   * tas vare på i `svarFraFordelingen`, så en kontroll kan se hva som sendes.
   */
  const svarFraFordelingen: string[] = []
  async function medFordelingen(side: Side) {
    const env = { SUPABASE_URL: s.API_URL, SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: s.SECRET_KEY }
    await side.route(`**${FORDELINGSADRESSE}`, async (rute: Side) => {
      const r = rute.request()
      const svar = await behandleFordeling(new Request(r.url(), { method: r.method(), headers: r.headers(), body: r.postData() ?? undefined }), env)
      const tekst = await svar.text()
      svarFraFordelingen.push(tekst)
      await rute.fulfill({ status: svar.status, headers: Object.fromEntries(svar.headers), body: tekst })
    })
  }
  return {
    sql,
    id,
    statusI,
    kladdcelle,
    kladden,
    celle,
    boble,
    svarHva,
    tilKalenderen,
    settStatus,
    angreNavn,
    angreEtter,
    gjorOm,
    lukkBoble,
    visSomKollega,
    visSomRolle,
    avsluttVisSom,
    tilVaktfordelingen,
    iDb,
    svarFraFordelingen,
    medFordelingen,
  }
}

/** En feil utenfor punktene (oppsett, innlogging) føres som et feilet punkt, så `rapport` ikke skjuler den. */
export function uventetFeil(e: unknown): void {
  utfall.push({ punkt: 'utenfor punktene', ok: false, merknad: e instanceof Error ? e.message : String(e) })
}

/** Skriver ut resultatet og avslutter med feilkode når et punkt feilet, eller når ingen punkter ble kjørt. */
export function rapport(): never {
  console.log('\nRESULTAT')
  for (const u of utfall) console.log(`${u.ok ? 'OK  ' : 'FEIL'} ${u.punkt} ${u.merknad}`)
  if (!utfall.length) console.log('FEIL ingen punkter ble kjørt')
  process.exit(utfall.length > 0 && utfall.every((u) => u.ok) ? 0 : 1)
}
