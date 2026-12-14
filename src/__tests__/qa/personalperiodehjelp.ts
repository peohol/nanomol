/**
 * Felles for nettleserkontrollene av de generelle periodene (#860):
 * `personalgenerelleperiodernettleser.ts` (boblen, dialogene og visningene) og
 * `personalgenerelleperiodergester.ts` (årsgestene). Datoene, de syntetiske
 * medarbeiderne i Sandkasse, oppslagene i den lokale databasen og stegene i
 * boblen og dialogene (docs/personal-design.md). Bare syntetiske data.
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, type Status } from './lokalmiljo'
import { glemVisSom, innen, vent, type kalenderhjelp, type Side } from './personalhjelp'

export function periodehjelp(s: Status, sandkasse: string, k: ReturnType<typeof kalenderhjelp>, adminId: string) {
  const { sql, id, statusI, celle, boble, tilKalenderen, svarHva } = k
  const I_DAG = todayIn('Europe/Oslo')
  /** Mandagen om to uker, så hele forløpet ligger frem i tid. */
  const MAN = startOfWeek(addDays(I_DAG, 14))
  const dag = (n: number) => addDays(MAN, n)
  const NAVN = { alma: 'Alma Berg', jonas: 'Jonas Vik', emil: 'Emil Østby', tobias: 'Tobias Lunde', ida: 'Ida Strand', noor: 'Noor Aasen', henrik: 'Henrik Dahl', sanna: 'Sanna Myhre', maja: 'Maja Holte' }

  /** Seriene, registreringene og kladden i Sandkasse fra 70 dager før i dag, og «Vis som». */
  function rydd() {
    sql(
      `delete from personal.statusserier where fagmiljo_id = '${sandkasse}';
       delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${addDays(I_DAG, -70)}';
       delete from personal.kladder where fagmiljo_id = '${sandkasse}'`,
    )
    glemVisSom(s, adminId)
  }
  /** Seriene til medarbeideren som `fra..til|status` (delene med innhold), sortert. */
  const perioder = (navn: string): string =>
    lokalSql(
      s,
      `select coalesce(string_agg(d.fra || '..' || coalesce(d.til::text, '') || '|' || d.status_id, ',' order by d.fra), '')
       from personal.statusseriedeler d join personal.statusserier x on x.id = d.serie_id where x.medarbeider_id = '${id(navn)}'`,
    )
  /** Antallet serier medarbeideren har med minst én del. */
  const antallSerier = (navn: string) =>
    Number(lokalSql(s, `select count(distinct x.id) from personal.statusserier x join personal.statusseriedeler d on d.serie_id = x.id where x.medarbeider_id = '${id(navn)}'`))
  /** Statusene medarbeideren har fra–til, dag for dag (tom for ingen), med komma. */
  const dagene = (navn: string, fra: string, til: string) => {
    const ut: string[] = []
    for (let d = fra; d <= til; d = addDays(d, 1)) ut.push(statusI(navn, d))
    return ut.join()
  }
  /** En registrering rett i databasen (operativ). */
  const registrer = (navn: string, dato: string, status: string, merknad?: string) =>
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, merknad, regelversjon)
       values ('${sandkasse}', '${id(navn)}', '${dato}', '${status}', ${merknad ? `'${merknad}'` : 'null'}, (personal.oppsett_for('${sandkasse}', '${dato}')).versjon)
       on conflict (medarbeider_id, dato) do update set status_id = excluded.status_id, merknad = excluded.merknad`,
    )

  async function tilVisning(side: Side, visning: 'd' | 'u' | 'm' | 'l', dato: string) {
    await tilKalenderen(side, `#/personal/kalender/dag/${dato}`)
    if (visning !== 'd') await side.keyboard.press(visning)
    await vent(400)
  }
  /** Boblen på dagen; «Hva vil du redigere?» besvares med `hva` (ellers forslaget, `false`: ikke, #945). */
  async function apneBoble(side: Side, navn: string, dato: string, hva?: Parameters<typeof svarHva>[1]) {
    await celle(side, navn, dato).first().click()
    await innen(5_000, 'statusboblen', () => boble(side).isVisible())
    await svarHva(side, hva)
  }
  /** Bryteren «Varighet» til «Periode». */
  const tilPeriode = (side: Side) =>
    boble(side).locator('.trinnbryter', { has: side.getByRole('slider', { name: 'Varighet', exact: true }) }).locator('.trinnbryter__valg', { hasText: 'Periode' }).click()
  const periodegruppe = (side: Side) => boble(side).getByRole('group', { name: 'Periode' })
  /**
   * Dagens egen merknad og klokkeslett i en periode, som en redigering av den ene dagen: raden endres
   * og perioden normaliseres, så serien får en egen del for dagen (#860 A).
   */
  const egenOpplysning = (navn: string, dato: string, merknad: string, tid: [number, number] | null = null) =>
    sql(
      `update personal.oppforinger set merknad = '${merknad}', fra_min = ${tid ? tid[0] : 'null'}, til_min = ${tid ? tid[1] : 'null'} where medarbeider_id = '${id(navn)}' and dato = '${dato}';
       select personal.normaliser_perioder('${sandkasse}', '${id(navn)}', null, null)`,
    )
  /** «Merknad for hele perioden», åpnet med knappen «Merknad» i periodemenyen. */
  async function periodemerknad(side: Side, merknad: string) {
    const felt = periodegruppe(side).getByLabel('Merknad for hele perioden')
    if (!(await felt.isVisible())) await periodegruppe(side).getByRole('button', { name: 'Merknad', exact: true }).click()
    await felt.fill(merknad)
  }
  /**
   * Ny periode i boblen: status, Fra og Til og med, ev. merknad, og «Lagre periode». Boblen
   * åpnes i `apne` (standard `fra`) når `fra` er en dag i en annen periode, som åpner den perioden.
   */
  async function nyPeriode(side: Side, navn: string, fra: string, til: string, status: string, merknad?: string, apne = fra) {
    await apneBoble(side, navn, apne)
    await tilPeriode(side)
    await boble(side).getByRole('button', { name: status, exact: true }).click()
    if (apne !== fra) await periodegruppe(side).getByLabel('Fra', { exact: true }).fill(fra)
    await periodegruppe(side).getByLabel('Til og med').fill(til)
    if (merknad) await periodemerknad(side, merknad)
    await periodegruppe(side).getByRole('button', { name: 'Lagre periode' }).click()
  }
  /** Konsekvensdialogen med tittelen («Noen datoer har andre statuser», «Bekreft overtakelse» …). */
  const dialog = (side: Side, tittel: string | RegExp) => side.getByRole('dialog', { name: tittel })
  async function velg(side: Side, tittel: string | RegExp, knapp: string | RegExp) {
    await innen(10_000, `dialogen «${tittel}»`, () => dialog(side, tittel).isVisible())
    await dialog(side, tittel).getByRole('button', { name: knapp }).click()
  }
  const rad = (side: Side, navn: string) => side.locator(`tr:has(button[data-mal-person="${id(navn)}"])`)
  const pillene = (side: Side, navn: string) => rad(side, navn).locator('.statuspille')

  return { I_DAG, MAN, dag, NAVN, rydd, perioder, antallSerier, dagene, registrer, egenOpplysning, tilVisning, apneBoble, tilPeriode, periodegruppe, periodemerknad, nyPeriode, dialog, velg, rad, pillene }
}
