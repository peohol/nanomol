/**
 * Arbeidshistorikken i avsluttede kurateringer (Peder 20.12.2026, #1078,
 * docs/kurateringsgrener.md, «Historikken»): når en gren har vært avsluttet
 * lenger enn fristen, slettes tilstanden og forhåndsvisningen i
 * mellomrevisjonene, innholdet i de eldre dokumentversjonene og, i publiserte
 * grener, forhåndsvisningene som er igjen. Regelen står i
 * databasen (`kuratering.arbeidshistorikk_venter`,
 * `kuratering.rydd_arbeidshistorikk()`); den nattlige lagringstidsjobben
 * (`scripts/gruppechat-lagringstid.ts`) kaller ryddingen, kontrollerer at
 * ingenting står igjen, og gir plassen tilbake når mye er blitt ledig
 * (`src/drift/tabellpakking.ts`).
 *
 * Ingen fagtekst leses ut: bare antall, alder og størrelser.
 */

/** Rydder noen grener om gangen og gir hvor mange; jobben gjentar kallet til ingen venter. */
export const KURATERING_RYDD_SQL = 'select kuratering.rydd_arbeidshistorikk() as slettet'

/** Grener som har stått ut fristen uten å være ryddet, hvor lenge den eldste har vært avsluttet, og fristen. */
export const KURATERING_KONTROLL_SQL = `
  select
    (select count(*) from kuratering.arbeidshistorikk_venter)::int as gjenstar,
    (select floor(extract(epoch from now() - min(v.avsluttet_kl)) / 86400)::int from kuratering.arbeidshistorikk_venter v) as eldste_dager,
    (select floor(extract(epoch from kuratering.arbeidshistorikk_frist()) / 86400)::int) as frist_dager
`
