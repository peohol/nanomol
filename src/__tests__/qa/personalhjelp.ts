/**
 * Felles for nettleserkontrollene av personalkalenderen (`personalnettleser.ts`
 * og `personalkalendernettleser.ts`) i det lokale testmiljøet
 * (docs/qa-testmiljo.md): punktene og rapporten, det syntetiske Sandkasse og
 * medlemskapene, menyen, adressene og fagmiljøbyttet. Bare syntetiske kontoer
 * og medarbeidere.
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { lokalSql, type Status } from './lokalmiljo'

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
  const fil = readdirSync('supabase/migrations').find((f) => f.endsWith('_personal_utproving.sql'))!
  lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${readFileSync(join('supabase/migrations', fil), 'utf8')}; commit;`)
  return id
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
  krev(t.tittel === 'Siden finnes ikke – OUSFAR', `tittelen ${t.tittel}`)
  krev(t.side === 'ukjent', `data-side ${t.side}`)
}

export async function byttFagmiljo(side: Side, til: string) {
  await tilAdressen(side, '#/')
  await side.getByRole('button', { name: 'Bytt fagmiljø' }).click()
  await side.getByRole('button', { name: new RegExp(til) }).click()
  await innen(10_000, `arbeider i ${til}`, async () => (await side.locator('.forside__tittel').first().innerText()) === til)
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

/** Skriver ut resultatet og avslutter med feilkode når et punkt feilet. */
export function rapport(): never {
  console.log('\nRESULTAT')
  for (const u of utfall) console.log(`${u.ok ? 'OK  ' : 'FEIL'} ${u.punkt} ${u.merknad}`)
  process.exit(utfall.every((u) => u.ok) ? 0 : 1)
}
