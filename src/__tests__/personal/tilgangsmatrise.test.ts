/**
 * Den samlede negative tilgangskontrollen i P7a (#639, docs/personal.md §3.3,
 * §8.4 og K-SKJ-3, K-TIL-1–3): hver funksjon nettleseren kan kalle i
 * personalkalenderen, prøvd med gyldige argumenter for et aktivert fagmiljø
 * som alle som ikke skal ha den.
 *
 * - Funksjonene finnes i databasen, ikke i en liste: en ny `personal_*`-funksjon,
 *   eller en ny funksjon med kontrollen `personal`, som ikke står i `INNGANGER`,
 *   gjør testen rød til den er prøvd her.
 * - I hvert av to fagmiljøer, Q (aktivert, ikke testmiljø) og Sandkasse
 *   (testmiljø med «Vis som»): rollene under den funksjonen krever, får 42501;
 *   alle utenfor (et annet aktivert fagmiljø, også dets lokale administrator
 *   og vaktplanansvarlige, en systemarkitekt uten medlemskap, et tidligere og
 *   et invitert medlem, utlogget) får 42501 eller P0002 (som om funksjonen
 *   ikke fantes); og ingenting i skjemaet `personal` endres. Den laveste
 *   rollen som skal ha funksjonen, får et svar med de samme argumentene, og
 *   kallet gjør det det skal (rullet tilbake): svaret har det `svar` krever,
 *   og tabellene i `endrer` endres (en funksjon som bare leser, endrer
 *   ingenting). Utenfor et testmiljø får hver rolle P0002 fra «Vis som».
 * - Bevisste forretningsfeil (`FORRETNINGSFEIL`) gir akkurat sin kode for den
 *   laveste rollen, ikke en tilgangsfeil, og endrer ingenting.
 * - Funksjonene bare tjenesterollen når (forslaget, P4c), avviser nettleseren,
 *   og tjenesterollen selv avviser dem som ikke redigerer kalenderen.
 * - Serverendepunktet `api/personal-fordeling` avviser de samme personene før
 *   tjenesterollen brukes, for hver handling (forslag, vurdering, belastning),
 *   med akkurat den ventede statusen (401 utlogget, 403 en rolle under, 404
 *   alle utenfor), og planleggeren får svaret; forslaget endrer kladden.
 * - «Vis som» i Sandkasse senker rollen også på serveren: for hver funksjon
 *   over, for tjenestefunksjonene med den samme brukeren og for hver handling i
 *   endepunktet, uten tjenestekall og uten endringer.
 * - Med Personal av i fagmiljøet gir alt dette «Finnes ikke» for hver rolle.
 * - Nettleseren har ingen rettigheter til noe i skjemaet `personal`.
 *
 * Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FUNKSJONSKONTROLLER } from '../data/funksjonskontroller'
import { behandleFordeling, HANDLINGER } from '../../personal/fordeling/endepunkt'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import type { Transaction } from '@electric-sql/pglite'
import { feilFra, opprettBruker, som } from '../hjelp/testdatabase'
import {
  byggPersonaldatabase,
  fordelingsoppsett,
  grunnlag,
  kalender,
  rpcSom,
  settPublisertTil,
  syntetiskFagmiljo,
  testtoken,
  TJENESTEROLLEN,
  type Personaldatabase,
} from './database'
import { ulikeArbeidsdager } from './arbeidsdager'

type Rolle = 'reader' | 'planner' | 'localAdmin'
const RANG: Record<Rolle, number> = { reader: 0, planner: 1, localAdmin: 2 }
const TILGANGSFEIL = ['42501', 'P0002']

/** Det argumentene til et fagmiljø bygger på, lest som den lokale administratoren. */
interface Kontekst {
  fagmiljo: string
  /** En medarbeider kollegaen ikke er. */
  annen: string
  /** En arbeidsdag frem i tid uten registreringer. */
  dag: string
  /** Revisjonene av en «Borte» den lokale administratoren kan gi fritak på. */
  borte: { medarbeider: string; dato: string; revisjon: number; fritak_revisjon: number }
  /** Tidspunktet i endringsloggen da «Borte» ble lagt inn: en tilstand en gjenoppretting kan vise til (#957). */
  tilstand: string
  kladdrevisjon: number
  publisering: number
  oppsettversjon: number
  medarbeiderrevisjon: number
  /** Det en første arbeidsdag tre dager etter `dag` fjerner for `annen`, og som lagringen krever bekreftet (#1157). */
  oppstartFjerner: Record<string, number>
  /** Antallet udekkede plasser publiseringen av kladden krever bekreftet. */
  udekket: number
  /** En bruker i fagmiljøet som kan bli vaktplanansvarlig. */
  medlem: string
  /** Oppsettet som gjelder, som `personal_lagre_oppsett` tar imot det. */
  oppsett: unknown
  /** Versjonen av påminnelsene til kollegaen (den laveste rollen), bundet til kontoen og fagmiljøet. */
  paaminnelsesversjon: string
  /** Stempelet for grunnlaget virkningen regnes ut fra (`personal_virkningsgrunnlag`, P4e). */
  stempel: string
  /**
   * En ukentlig aktivitet kollegaen (den laveste rollen) eier (#701, B1): serien, revisjonen, roten, en kommende
   * forekomst og en forekomst som er slettet for seg (et unntak), og en annen eier å overføre til.
   */
  aktivitet: { serie: string; revisjon: number; rot: string; dato: string; unntak: string; nyEier: string; logg: number }
  /**
   * En gjentakende status for `annen` (#701, A2); utenfor testmiljøet en id som ikke finnes. Forekomsten er slettet
   * («Bare denne dagen») og lagt inn igjen med det samme innholdet, så angringen kan knytte den til (`gjenoppretting`).
   */
  serie: { id: string; revisjon: number; gjenoppretting: { dato: string; revisjon: number } }
}

interface Inngang {
  /** Den laveste rollen i kalenderen som skal ha funksjonen. */
  minste: Rolle
  /** Argumentene, i rekkefølgen i signaturen. */
  argumenter: (k: Kontekst) => unknown[]
  /**
   * Tabellene i skjemaet `personal` kallet skal endre for den laveste rollen. Uten: funksjonen bare leser, og ingenting
   * endres.
   */
  endrer?: string[]
  /** Det svaret til den laveste rollen skal vise, utover at det finnes. */
  svar?: (svar: never, k: Kontekst) => boolean
  /** Bare i et testmiljø; utenfor avvises den for alle med P0002 («Finnes ikke»). */
  bareTestmiljo?: true
  /**
   * Funksjonen gjelder den innloggede som medarbeider: i testmiljøet er det den «Vis som» viser, så den laveste rollen
   * viser seg der som `annen` mens kallet prøves.
   */
  somMedarbeider?: true
  /**
   * Med argumenter uten noe å handle på (en forespørsel som ikke finnes) svarer funksjonen med denne
   * forretningsfeilen når tilgangskontrollen er passert, og endrer ingenting.
   */
  forretningsfeil?: string
}

/** Én forekomst, langt frem: rører ingen av dagene de andre prøvene bruker. */
const enGjentakelse = (start: string) =>
  JSON.stringify([{ fra: start, anker: start, status: S_ID.homeOffice, regel: { frekvens: 'uke', intervall: 1, ukedager: [3], slutt: { type: 'antall', antall: 1 } } }])

const ny = (k: Kontekst, medarbeider: string, status: string | null) => ({ medarbeider, dato: k.dag, revisjon: null, status })
const nyIKladden = (k: Kontekst) => ({ medarbeider: k.annen, dato: k.dag, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 })

/** Hver funksjon i `public` med kontrollen `personal`, med gyldige argumenter. */
const INNGANGER: Record<string, Inngang> = {
  'personal_grunnlag(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    svar: (g: { enhet: { id: string }; rolle: string }, k) => g.enhet.id === k.fagmiljo && g.rolle === 'reader',
  },
  // #925: hvilke sider rollen ser; en leser får bare det lesere har.
  'personal_kan(fagmiljo uuid, handlinger text[])': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, ['view', 'editCalendar', 'createActivity', 'editRules']],
    svar: (kan: string[]) => JSON.stringify(kan) === JSON.stringify(['view', 'createActivity']),
  },
  // #993: kalenderabonnementet, bare den innloggedes eget som medarbeider.
  'personal_kalenderabonnement(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    somMedarbeider: true,
    svar: (a: { medarbeider: boolean; abonnement: unknown }) => a.medarbeider && a.abonnement === null,
  },
  'personal_lagre_kalenderabonnement(fagmiljo uuid, valg jsonb, ny_lenke boolean, forventet timestamp with time zone)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, JSON.stringify({ vakter: true, statuser: true, aktiviteter: true, statusvalg: {} }), false, null],
    somMedarbeider: true,
    endrer: ['kalenderabonnementer'],
    svar: (a: { nokkel?: string; abonnement?: unknown }) => /^[0-9a-f]{64}$/.test(a.nokkel ?? '') && !!a.abonnement,
  },
  // Avslutter bare den innloggedes eget; uten abonnement endres ingenting.
  'personal_avslutt_kalenderabonnement(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    svar: (a: { avsluttet: boolean }) => a.avsluttet === false,
  },
  'personal_kalender(fagmiljo uuid, fra date, til date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.dag, addDays(k.dag, 6)],
    svar: (c: { fra: string; oppforinger: unknown[] }, k) => c.fra === k.dag && Array.isArray(c.oppforinger),
  },
  // #843: forløpene (sammenhengende statuser) for sluttdatoene, med den samme lesetilgangen som kalenderen.
  'personal_forlop(fagmiljo uuid, fra date, til date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.dag, addDays(k.dag, 6)],
    svar: (f: unknown[]) => Array.isArray(f),
  },
  'personal_historikk(fagmiljo uuid, fra date, til date)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.borte.dato, k.borte.dato],
    svar: (h: { dato: string }[], k) => h.some((x) => x.dato === k.borte.dato),
  },
  // #955: hvem som la inn en annens status krever planleggeren (medarbeideren selv er prøvd i statusopphav.db.test.ts).
  'personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date, oppforing uuid)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.borte.medarbeider, k.borte.dato, null],
    svar: (o: { lagt_inn?: { slag: string } }) => !!o.lagt_inn?.slag,
  },
  // #957: historikken for en registrering, den samlede oversikten og gjenopprettingen (en periodeendring med
  // henvisningen til tilstanden) krever planleggeren. Skjermingen av fritaket er prøvd i endringshistorikk.db.test.ts.
  'personal_registreringshistorikk(fagmiljo uuid, medarbeider uuid, fra date, til date)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.borte.medarbeider, k.borte.dato, k.borte.dato],
    svar: (o: { rader: { dato: string; kl: string }[] }, k) => o.rader.some((x) => x.dato === k.borte.dato && x.kl === k.tilstand),
  },
  'personal_endringshistorikk(fagmiljo uuid, sok jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify({ kl_fra: new Date(Date.parse(k.tilstand) - 3_600_000).toISOString(), kl_til: new Date(Date.parse(k.tilstand) + 3_600_000).toISOString() })],
    svar: (o: { rader: { dato: string }[] }, k) => o.rader.some((x) => x.dato === k.borte.dato),
  },
  'personal_gjenopprett(fagmiljo uuid, endringer jsonb, gjenoppretting jsonb)': {
    minste: 'planner',
    argumenter: (k) => [
      k.fagmiljo,
      JSON.stringify([{ endring: { medarbeider: k.annen, status: S_ID.homeOffice, celler: [ny(k, k.annen, S_ID.homeOffice)] }, valg: null }]),
      JSON.stringify({ medarbeider: k.annen, omfang: 'dag', fra: k.dag, til: k.dag, tilstand_kl: k.tilstand }),
    ],
    endrer: ['oppforinger', 'endringer', 'gjenopprettinger'],
  },
  // En kollega endrer bare egne statuser (A-NY-17); en annens celle krever planleggeren.
  'personal_endre_kalender(fagmiljo uuid, endringer jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify([ny(k, k.annen, S_ID.homeOffice)])],
    endrer: ['oppforinger', 'endringer'],
  },
  'personal_endre_kalender_med_kladd(fagmiljo uuid, endringer jsonb, kladd_ut jsonb, kladd_inn jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify([ny(k, k.annen, S_ID.homeOffice)]), '[]', '[]'],
    endrer: ['oppforinger', 'endringer'],
  },
  // #862: en periodeendring samlet; en kollegas celle (her en annens) krever planleggeren, som ellers.
  'personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify({ medarbeider: k.annen, status: S_ID.homeOffice, celler: [ny(k, k.annen, S_ID.homeOffice)] }), null],
    endrer: ['oppforinger', 'endringer'],
  },
  // #900: flere periodeendringer samlet; hver krever det samme som personal_endre_perioder.
  'personal_endre_perioder_flere(fagmiljo uuid, endringer jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify([{ endring: { medarbeider: k.annen, status: S_ID.homeOffice, celler: [ny(k, k.annen, S_ID.homeOffice)] }, valg: null }])],
    endrer: ['oppforinger', 'endringer'],
  },
  'personal_sett_fritak(fagmiljo uuid, medarbeider uuid, dato date, fritak boolean, forventet_revisjon bigint, forventet_fritak_revisjon bigint, status text)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, k.borte.medarbeider, k.borte.dato, true, k.borte.revisjon, k.borte.fritak_revisjon],
    endrer: ['oppforinger', 'fritaksringer'],
  },
  'personal_sett_kvalifikasjoner(fagmiljo uuid, medarbeider uuid, statuser jsonb, forventet_revisjon bigint)': {
    minste: 'planner',
    // Bare Vakt 2: medarbeideren har Vakt 1 (Q) eller begge (Sandkasse) fra før, så kallet endrer noe.
    argumenter: (k) => [k.fagmiljo, k.annen, JSON.stringify([S_ID.duty2]), k.medarbeiderrevisjon],
    endrer: ['kvalifikasjoner', 'innstillingslogg'],
  },
  'personal_lagre_vaktandel(fagmiljo uuid, medarbeider uuid, vaktandel jsonb, forventet_revisjon bigint)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.annen, JSON.stringify({ ordinary: [{ from: k.dag, percent: 60 }], temporary: [] }), k.medarbeiderrevisjon],
    endrer: ['vaktandeler', 'innstillingslogg'],
  },
  // #1067: første arbeidsdag; fjerner det som er planlagt før den.
  'personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.annen, addDays(k.dag, 3), k.medarbeiderrevisjon, JSON.stringify(k.oppstartFjerner)],
    endrer: ['medarbeidere', 'innstillingslogg', 'oppforinger'],
  },
  // #1237: siste arbeidsdag; så langt frem at ingenting fjernes og ingen bekreftelse trengs.
  'personal_sett_slutt(fagmiljo uuid, medarbeider uuid, slutt date, forventet_revisjon bigint, bekreftet jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.annen, addDays(k.dag, 1500), k.medarbeiderrevisjon, null],
    endrer: ['medarbeidere', 'innstillingslogg'],
  },
  'personal_medlemmer(fagmiljo uuid)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo],
    svar: (m: { bruker: string; vaktplanansvarlig: boolean }[], k) => m.some((x) => x.bruker === k.medlem && !x.vaktplanansvarlig),
  },
  // #1157: det som fjernes i kalenderen når et medlemskap avsluttes, for medlemsadministrasjonen.
  'personal_fjernes_ved_avslutning(fagmiljo uuid, bruker uuid)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, k.medlem],
    svar: (s: Record<string, unknown>) => 'fjernes' in s && 'tekst' in s && typeof s.kvalifikasjoner === 'number',
  },
  'personal_sett_vaktplanansvarlig(fagmiljo uuid, bruker uuid, ansvarlig boolean)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, k.medlem, true],
    endrer: ['vaktplanansvarlige'],
  },
  // #1041: utpekingen av de ferieansvarlige, bare lokal administrator og bare med `personal-ferie` (av i Q).
  'personal_ferieansvarlige(fagmiljo uuid)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo],
    bareTestmiljo: true,
    svar: (a: unknown[]) => Array.isArray(a),
  },
  'personal_sett_ferieansvarlig(fagmiljo uuid, medarbeider uuid, ansvarlig boolean)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, k.annen, true],
    bareTestmiljo: true,
    endrer: ['ferieansvarlige'],
  },
  // #1047: de daterte stillingene og seriedekningen til bemanningen, for dem som redigerer kalenderen (og de
  // ferieansvarlige, prøvd i `ferie.db.test.ts`).
  'personal_stillingsperioder(fagmiljo uuid, fra date, til date)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.dag, k.dag],
    svar: (s: { stillinger: unknown }) => Array.isArray(s.stillinger),
  },
  // #1044: ferien i kalenderen. Godkjente datoer for alle med kalenderen; hvem som godkjente og avslaget bare for
  // medarbeideren selv og de ferieansvarlige (prøvd i `ferie.db.test.ts`).
  'personal_ferie_kalender(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    bareTestmiljo: true,
    svar: (f: { godkjente: unknown[]; avslag: unknown[] }) => Array.isArray(f.godkjente) && Array.isArray(f.avslag),
  },
  'personal_feriegodkjenning(fagmiljo uuid, medarbeider uuid, dato date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.annen, k.dag],
    bareTestmiljo: true,
    svar: (g: { godkjent: boolean }) => g.godkjent === false,
  },
  'personal_slett_ferieavslag(fagmiljo uuid, vedtak uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000002'],
    bareTestmiljo: true,
    somMedarbeider: true,
  },
  // #1045: bannerne og kvitteringen, bare den innloggedes egne beskjeder (prøvd i `ferie.db.test.ts`).
  'personal_feriebeskjeder(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    bareTestmiljo: true,
    svar: (b: { i_dag: string; beskjeder: unknown[] }) => Array.isArray(b.beskjeder) && typeof b.i_dag === 'string',
  },
  'personal_kvitter_feriebeskjeder(fagmiljo uuid, beskjeder uuid[])': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, ['00000000-0000-4000-8000-000000000003']],
    bareTestmiljo: true,
    somMedarbeider: true,
  },
  // #1242: vaktforespørslene, bare den innloggedes egne som medarbeider (prøvd i `vaktforesporsler.db.test.ts`).
  'personal_vaktforesporsler(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    bareTestmiljo: true,
    somMedarbeider: true,
    svar: (v: { innkommende: unknown[]; utgaende: unknown[]; bundne: unknown[] }) => [v.innkommende, v.utgaende, v.bundne].every(Array.isArray),
  },
  'personal_vaktforesporsel(fagmiljo uuid, foresporsel uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000005'],
    bareTestmiljo: true,
    somMedarbeider: true,
    svar: (f: { rolle: string }) => f.rolle === 'ingen',
  },
  'personal_avsla_vaktforesporsel(fagmiljo uuid, foresporsel uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000005'],
    bareTestmiljo: true,
    somMedarbeider: true,
    forretningsfeil: 'PT409',
  },
  'personal_trekk_vaktforesporsel(fagmiljo uuid, foresporsel uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000005'],
    bareTestmiljo: true,
    somMedarbeider: true,
    forretningsfeil: 'PT409',
  },
  'personal_vaktforesporsel_vist(fagmiljo uuid, foresporsler uuid[])': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, ['00000000-0000-4000-8000-000000000005']],
    bareTestmiljo: true,
    somMedarbeider: true,
    svar: (n: number) => n === 0,
  },
  'personal_lagre_oppsett(fagmiljo uuid, oppsett jsonb, forventet_versjon integer)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(k.oppsett), k.oppsettversjon],
    endrer: ['oppsett'],
    svar: (o: { version: number }, k) => o.version === k.oppsettversjon + 1,
  },
  'personal_virkningsgrunnlag(fagmiljo uuid)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo],
    svar: (v: { i_dag: string; stempel: string; siste: string | null }, k) => typeof v.i_dag === 'string' && v.stempel === k.stempel && 'siste' in v,
  },
  'personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(k.oppsett), k.oppsettversjon, k.stempel],
    endrer: ['oppsett'],
    svar: (o: { version: number }, k) => o.version === k.oppsettversjon + 1,
  },
  'personal_vis_som(fagmiljo uuid, rolle text, medarbeider uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, 'reader', null],
    endrer: ['vis_som'],
    svar: (v: { rolle: string; reell_rolle: string }) => v.rolle === 'reader' && v.reell_rolle === 'reader',
    bareTestmiljo: true,
  },
  'personal_kladd(fagmiljo uuid)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo],
    svar: (v: { kladd: { revisjon: number } | null }, k) => v.kladd?.revisjon === k.kladdrevisjon,
  },
  'personal_endre_kladd(fagmiljo uuid, endringer jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, JSON.stringify([nyIKladden(k)])],
    endrer: ['kladder', 'kladdceller'],
  },
  'personal_avbryt_kladd(fagmiljo uuid, forventet_revisjon bigint)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.kladdrevisjon],
    endrer: ['kladder', 'kladdceller'],
    svar: (v: { kladd: unknown }) => v.kladd === null,
  },
  'personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.kladdrevisjon, k.udekket],
    endrer: ['publiseringer', 'vaktplaner', 'kladder'],
  },
  'personal_paaminnelser(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    svar: (v: { versjon: string; paaminnelser: unknown[] }, k) => v.versjon === k.paaminnelsesversjon && Array.isArray(v.paaminnelser),
  },
  'personal_lagre_paaminnelser(fagmiljo uuid, paaminnelser jsonb, forventet_versjon text)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, JSON.stringify([{ status: S_ID.duty1, dager: 1, kl: '15:00' }]), k.paaminnelsesversjon],
    endrer: ['paaminnelser'],
    svar: (v: { versjon: string }, k) => v.versjon !== k.paaminnelsesversjon,
  },
  'personal_trekk_tilbake(fagmiljo uuid, publisering bigint)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.publisering],
    endrer: ['publiseringer', 'vaktplaner'],
  },
  // #701 (B1): de felles aktivitetene. Alle rollene oppretter og administrerer egne; eierskapet avgjør resten.
  'personal_aktiviteter(fagmiljo uuid, fra date, til date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.dag, addDays(k.dag, 30)],
    svar: (a: unknown[]) => Array.isArray(a),
  },
  'personal_aktivitetsserier(fagmiljo uuid, fra date, til date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.dag, addDays(k.dag, 30)],
    svar: (a: { serier: { id: string }[]; kan: { administrere_alle: boolean } }, k) =>
      a.serier.some((x) => x.id === k.aktivitet.serie) && a.kan.administrere_alle === false,
  },
  'personal_aktivitetslogg(fagmiljo uuid, rot uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.rot],
    svar: (l: { handling: string }[]) => l.map((x) => x.handling).join() === 'opprettet,slettet',
  },
  'personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(aktivitet(k.dag, 'Opprettet i prøven'))],
    endrer: ['aktivitetsrotter', 'aktivitetsserier', 'aktivitetslogg'],
  },
  'personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.serie, k.aktivitet.revisjon, 'bare_denne', k.aktivitet.dato, JSON.stringify(aktivitet(k.aktivitet.dato, 'Endret'))],
    endrer: ['aktivitetsrotter', 'aktivitetsunntak', 'aktivitetslogg'],
  },
  'personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.serie, k.aktivitet.revisjon, 'bare_denne', k.aktivitet.dato],
    endrer: ['aktivitetsrotter', 'aktivitetsunntak', 'aktivitetslogg'],
  },
  'personal_gjenopprett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, dato date)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.serie, k.aktivitet.revisjon, k.aktivitet.unntak],
    endrer: ['aktivitetsrotter', 'aktivitetsunntak', 'aktivitetslogg'],
  },
  // #957 (del 2): tilstanden før slettingen av forekomsten, for hele aktiviteten og for forekomsten alene. Eieren
  // (her kollegaen) og den lokale administratoren gjenoppretter; merket viser til loggraden med tilstanden.
  'personal_gjenopprett_aktivitetsversjon(fagmiljo uuid, logg bigint, foer boolean, revisjon integer)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.logg, true, k.aktivitet.revisjon],
    endrer: ['aktivitetsrotter', 'aktivitetsunntak', 'aktivitetslogg', 'aktivitetsgjenopprettinger'],
  },
  'personal_gjenopprett_aktivitetsforekomst(fagmiljo uuid, logg bigint, foer boolean, serie uuid, dato date, revisjon integer)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.logg, true, k.aktivitet.serie, k.aktivitet.unntak, k.aktivitet.revisjon],
    endrer: ['aktivitetsrotter', 'aktivitetsunntak', 'aktivitetslogg', 'aktivitetsgjenopprettinger'],
  },
  // De slettede aktivitetene: egne for alle rollene, alle for den lokale administratoren. Her er ingen slettet.
  'personal_slettede_aktiviteter(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    svar: (a: unknown[]) => Array.isArray(a) && a.length === 0,
  },
  // #957 (del 3): føringene i et tidsrom, til den samlede endringshistorikken. Eieren (her kollegaen) ser sine,
  // den lokale administratoren alle; her er det de samme to.
  'personal_aktivitetsendringer(fagmiljo uuid, sok jsonb)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, JSON.stringify({ kl_fra: new Date(Date.now() - 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString() })],
    svar: (a: { rader: { rot: string; handling: string }[]; revisjoner: Record<string, number> }, k) =>
      a.rader
        .filter((x) => x.rot === k.aktivitet.rot)
        .map((x) => x.handling)
        .join() === 'opprettet,slettet' && a.revisjoner[k.aktivitet.rot] === k.aktivitet.revisjon,
  },
  // Angre er en ny kommando: eieren (her kollegaen) og den lokale administratoren angrer den siste slettingen.
  'personal_angre_aktivitet(fagmiljo uuid, logg bigint)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.logg],
    endrer: ['aktivitetsrotter', 'aktivitetsserier', 'aktivitetsunntak', 'aktivitetslogg'],
  },
  'personal_overfor_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, fra date, ny_eier uuid)': {
    minste: 'localAdmin',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.serie, k.aktivitet.revisjon, k.aktivitet.dato, k.aktivitet.nyEier],
    endrer: ['aktivitetsrotter', 'aktivitetsserier', 'aktivitetslogg'],
  },
  // #828: å velge bort en aktivitet for seg selv, for alle den gjelder (her alle i fagmiljøet).
  'personal_velg_bort_aktivitet(fagmiljo uuid, forekomst text, dato date, alle boolean, bort boolean)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo, `${k.aktivitet.rot}:${k.aktivitet.dato}`, k.aktivitet.dato, false, true],
    endrer: ['aktivitetsbortvalg'],
    somMedarbeider: true,
  },
  // #701 (A2): gjentakende statuser, på utprøving bare i testmiljøet. En kollega lager og endrer bare egne.
  'personal_statusserier(fagmiljo uuid)': {
    minste: 'reader',
    argumenter: (k) => [k.fagmiljo],
    svar: (s: unknown[]) => Array.isArray(s),
    bareTestmiljo: true,
  },
  'personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.annen, enGjentakelse(addDays(iDag, 90)), null, null],
    endrer: ['statusserier', 'oppforinger', 'endringer'],
    bareTestmiljo: true,
  },
  'personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb, unntak jsonb)': {
    minste: 'planner',
    // Stoppet: forekomsten er alt løsrevet («Bare denne dagen»), så bare serien endres.
    argumenter: (k) => [k.fagmiljo, k.serie.id, k.serie.revisjon, '[]', null, null, null],
    endrer: ['statusserier', 'statusseriedeler', 'statusseriehistorikk'],
    bareTestmiljo: true,
  },
  'personal_gjenopprett_serieforekomst(fagmiljo uuid, serie uuid, dato date, revisjon bigint)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo, k.serie.id, k.serie.gjenoppretting.dato, k.serie.gjenoppretting.revisjon],
    endrer: ['oppforinger', 'statusserieunntak', 'statusseriehistorikk'],
    bareTestmiljo: true,
  },
  // Uten funksjonen (Q) er svaret null og fordelingen virker som før; ingen serie er bak horisonten her.
  'personal_seriedekning(fagmiljo uuid)': {
    minste: 'planner',
    argumenter: (k) => [k.fagmiljo],
    svar: (d: { dekning: string | null }) => d.dekning === null || /^\d{4}-\d{2}-\d{2}$/.test(d.dekning),
  },
}

/** En aktivitet for alle i fagmiljøet, som kommandoene tar imot den. */
const aktivitet = (dato: string, tittel: string) => ({
  kategori: 'mote',
  tittel,
  beskrivelse: null,
  start: dato,
  dager: 1,
  fra: 540,
  til: 600,
  regel: null,
  malgruppe: { type: 'alle' },
})

/**
 * Bevisste forretningsfeil: den laveste rollen kommer gjennom tilgangen og får akkurat denne feilen, ikke en
 * tilgangsfeil, og ingenting endres.
 */
const FORRETNINGSFEIL: { signatur: string; hva: string; argumenter: (k: Kontekst) => unknown[]; kode: string }[] = [
  {
    signatur: 'personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)',
    hva: 'en eldre revisjon av aktiviteten',
    argumenter: (k) => [k.fagmiljo, k.aktivitet.serie, k.aktivitet.revisjon - 1, 'bare_denne', k.aktivitet.dato, JSON.stringify(aktivitet(k.aktivitet.dato, 'Endret'))],
    kode: 'PT409',
  },
  {
    signatur: 'personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)',
    hva: 'feil antall udekkede bekreftet',
    argumenter: (k) => [k.fagmiljo, k.kladdrevisjon, k.udekket + 1],
    kode: 'PT428',
  },
  {
    signatur: 'personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb)',
    hva: 'noe å fjerne som ikke er bekreftet',
    argumenter: (k) => [k.fagmiljo, k.annen, addDays(k.dag, 3), k.medarbeiderrevisjon],
    kode: 'PT428',
  },
  {
    signatur: 'personal_sett_slutt(fagmiljo uuid, medarbeider uuid, slutt date, forventet_revisjon bigint, bekreftet jsonb)',
    hva: 'noe å fjerne etter datoen som ikke er bekreftet',
    // Fra i morgen: fraværet og prøvedagen etter i dag fjernes.
    argumenter: (k) => [k.fagmiljo, k.annen, iDag, k.medarbeiderrevisjon, null],
    kode: 'PT428',
  },
  {
    signatur: 'personal_avbryt_kladd(fagmiljo uuid, forventet_revisjon bigint)',
    hva: 'en eldre revisjon av kladden',
    argumenter: (k) => [k.fagmiljo, k.kladdrevisjon - 1],
    kode: 'PT409',
  },
  {
    signatur: 'personal_lagre_oppsett(fagmiljo uuid, oppsett jsonb, forventet_versjon integer)',
    hva: 'en eldre versjon av oppsettet',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(k.oppsett), k.oppsettversjon - 1],
    kode: 'PT409',
  },
  {
    signatur: 'personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)',
    hva: 'et annet stempel enn grunnlaget',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(k.oppsett), k.oppsettversjon, 'et annet'],
    kode: 'PT412',
  },
  {
    signatur: 'personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)',
    hva: 'en eldre versjon av oppsettet',
    argumenter: (k) => [k.fagmiljo, JSON.stringify(k.oppsett), k.oppsettversjon - 1, k.stempel],
    kode: 'PT409',
  },
]

/** Rollen tjenestefunksjonene og endepunktet krever av brukeren (`editCalendar`). */
const TJENESTEN_KREVER: Rolle = 'planner'

/** Funksjonene bare tjenesterollen når, med gyldige argumenter for `bruker` (P4c). */
const TJENESTEFUNKSJONER: Record<string, (k: Kontekst, bruker: string | null) => unknown[]> = {
  'personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)': (k, bruker) => [k.fagmiljo, bruker, k.dag, addDays(k.dag, 6)],
  'personal_lagre_forslag(fagmiljo uuid, bruker uuid, forventet_revisjon bigint, endringer jsonb, forslag jsonb, avtrykk text)': (k, bruker) => [
    k.fagmiljo,
    bruker,
    k.kladdrevisjon,
    '[]',
    '{}',
    '0'.repeat(32),
  ],
}

/**
 * Hentingen av et kalenderabonnement (#993): bare tjenesterollen, med SHA-256
 * av nøkkelen i lenken i stedet for en bruker. Innholdet og tilgangen ved hver
 * henting prøves i `kalenderabonnement.db.test.ts`; her at nettleseren ikke når den.
 */
const NOKKELFUNKSJONER = ['personal_kalenderabonnement_hent(nokkel_hash text)']

/**
 * Vaktforespørslene på serveren (#1242): bare tjenesterollen, for en bruker som bare trenger å se kalenderen (det er
 * egne vakter og egne svar). Innholdet og kontrollene prøves i `vaktforesporsler.db.test.ts`; her at nettleseren ikke
 * når dem, med argumentene i den rekkefølgen signaturen har.
 */
const FORESPORSELFUNKSJONER: Record<string, (k: Kontekst) => unknown[]> = {
  'personal_vaktforesporsel_grunnlag(fagmiljo uuid, bruker uuid, foresporsel uuid, fra date, til date)': (k) => [k.fagmiljo, null, null, k.dag, k.dag],
  'personal_opprett_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel jsonb)': (k) => [k.fagmiljo, k.medlem, '{}'],
  'personal_godta_vaktforesporsel(fagmiljo uuid, bruker uuid, foresporsel uuid, avtrykk jsonb)': (k) => [k.fagmiljo, k.medlem, '00000000-0000-4000-8000-000000000005', '[]'],
  'personal_vaktforesporsel_steg(fagmiljo uuid, foresporsel uuid, forventet jsonb, steg jsonb)': (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000005', '{}', '{}'],
  'personal_vaktforesporsler_forfalt()': () => [],
  // Prøvehjelpen: i tillegg bare en systemarkitekt i et testmiljø (`vaktforesporselendepunkt.test.ts`).
  'personal_vaktforesporsel_hopp(fagmiljo uuid, bruker uuid, foresporsel uuid, til text)': (k) => [k.fagmiljo, k.medlem, '00000000-0000-4000-8000-000000000005', 'svarfrist'],
}

/**
 * Ferieplanleggingen (#1041): rettigheten «Ferieansvarlig» er en utpeking, ingen rolle, så ingen rolle og ingen
 * utenfor når disse uten den (prøvd under). Hva de ferieansvarlige får gjøre, prøves i `ferie.db.test.ts`.
 */
const FERIEANSVAR: Record<string, (k: Kontekst) => unknown[]> = {
  'personal_ferie(fagmiljo uuid)': (k) => [k.fagmiljo],
  'personal_vurder_ferie(fagmiljo uuid, medarbeider uuid, art text, fra date, til date, deler jsonb, revisjon integer)': (k) => [
    k.fagmiljo,
    k.annen,
    'onske',
    k.dag,
    k.dag,
    JSON.stringify([{ fra: k.dag, til: k.dag, vurdering: 'godkjenn' }]),
    null,
  ],
  'personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)': (k) => [
    k.fagmiljo,
    '00000000-0000-4000-8000-000000000001',
    JSON.stringify([{ id: '00000000-0000-4000-8000-000000000002', revisjon: 1 }]),
  ],
  // #1046: oppfølgingssakene, arkivet og omgjøringen.
  'personal_ferie_saker(fagmiljo uuid)': (k) => [k.fagmiljo],
  'personal_avklar_feriesak(fagmiljo uuid, sak uuid)': (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000003'],
  'personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])': (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000003', [k.dag]],
  'personal_ferie_arkiv(fagmiljo uuid, fra date, til date)': (k) => [k.fagmiljo, k.dag, k.dag],
  'personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])': (k) => [k.fagmiljo, '00000000-0000-4000-8000-000000000004', 'avvist', [k.dag]],
}

/** Den første personen med rollen. */
const lavesteMed = (roller: Record<string, Rolle>, rolle: Rolle) => Object.entries(roller).find(([, r]) => r === rolle)![0]
/** Personene i fagmiljøet med en rolle under den tjenesten krever. */
const under = (m: Miljo) => Object.entries(m.roller).filter(([, r]) => RANG[r] < RANG[TJENESTEN_KREVER]).map(([h]) => [h, m.id[h]!] as const)
/**
 * Handlingene i endepunktet `api/personal-fordeling` (P4c, P4d): kroppen, tjenestekallene planleggeren gir, og
 * tabellene i skjemaet `personal` planleggerens kall skal endre (tom: handlingen bare leser). Nøklene er handlingene
 * endepunktet tar imot, så en ny handling må stå her.
 */
const ENDEPUNKTET: Record<(typeof HANDLINGER)[number], { kropp: (k: Kontekst) => object; kall: string[]; endrer: string[] }> = {
  belastning: { kropp: (k) => ({ handling: 'belastning', fra: k.dag, til: addDays(k.dag, 6) }), kall: ['personal_fordelingsgrunnlag'], endrer: [] },
  forslag: {
    kropp: (k) => ({ fra: iDag, til: addDays(k.dag, 4), modus: 'repair', forventetRevisjon: k.kladdrevisjon }),
    kall: ['personal_fordelingsgrunnlag', 'personal_lagre_forslag'],
    // Forslaget lagres i kladden (revisjonen og forslaget).
    endrer: ['kladder'],
  },
}

const sqlFor = (signatur: string, antall: number) => `select public.${signatur.slice(0, signatur.indexOf('('))}(${Array.from({ length: antall }, (_, i) => `$${i + 1}`).join(', ')})`

let p: Personaldatabase
let iDag: string
/** Personene i hvert fagmiljø: de med en rolle der, og de som står utenfor. */
interface Miljo {
  kontekst: Kontekst
  roller: Record<string, Rolle>
  utenfor: Record<string, string | null>
  id: Record<string, string>
}
const miljo: Record<'Q' | 'S', Miljo> = {} as never

/**
 * De fire arbeidsdagene testene bruker, alltid ulike (#665): den publiserte
 * vakten, vakten i kladden, Borte og dagen argumentene prøves på. Hver for
 * seg ville sju og ti dager frem kunne bli samme dag, som i julen 2026.
 */
function dagene() {
  const [vakt, kladd, borte, prove] = ulikeArbeidsdager(iDag, [7, 10, 14, 21]) as [string, string, string, string]
  return { vakt, kladd, borte, prove }
}

type Sporring = Pick<Transaction, 'query'>

/** Et avtrykk av hver tabell i skjemaet `personal`, lest med rettighetene transaksjonen har. */
async function tabellavtrykk(tx: Sporring): Promise<Record<string, string>> {
  const tabeller = (await tx.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'personal' order by 1`)).rows.map((r) => r.t)
  const svar: Record<string, string> = {}
  for (const t of tabeller)
    svar[t] = (await tx.query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) as h from personal.${t} x`)).rows[0]!.h
  return svar
}
/** Avtrykket av skjemaet `personal`, så en avvist handling kan vise at ingenting er endret. */
const avtrykk = () => p.somServer(tabellavtrykk)
/** Tabellene som er endret mellom to avtrykk. */
const endretMellom = (for_: Record<string, string>, etter: Record<string, string>) => Object.keys(etter).filter((t) => etter[t] !== for_[t])

/** SQLSTATE for tjenestefunksjonen kalt med tjenesterollen for `bruker`, eller null når det gikk. */
async function somTjenesten(signatur: string, k: Kontekst, bruker: string): Promise<string | null> {
  const navnet = signatur.slice(0, signatur.indexOf('('))
  const parametre = signatur.slice(signatur.indexOf('(') + 1, -1).split(', ').map((s) => s.split(' ')[0]!)
  const verdier = TJENESTEFUNKSJONER[signatur]!(k, bruker)
  const { error } = await rpcSom(p, TJENESTEROLLEN)(navnet, Object.fromEntries(parametre.map((n, i) => [n, verdier[i]])))
  return error?.code ?? null
}

/** Handlingen i endepunktet som `konto` (null = utlogget). Tjenestekallene den gir, legges i `kall`. */
const tilEndepunktet = (m: Miljo, kropp: object, konto: string | null, kall: string[]) =>
  behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: 'POST',
      headers: konto ? { authorization: `Bearer ${testtoken(konto)}` } : {},
      body: JSON.stringify({ fagmiljo: m.kontekst.fagmiljo, ...kropp }),
    }),
    {},
    fordelingsoppsett(p, async (f) => void kall.push(f)),
  )

class Tilbake extends Error {}
/**
 * Kallet som personen i en transaksjon som rulles tilbake: SQLSTATE (null når det gikk), svaret, og
 * tabellene i skjemaet `personal` kallet endret.
 */
async function prov(person: string, sql: string, argumenter: unknown[]): Promise<{ kode: string | null; svar: unknown; endret: string[] }> {
  let utfall: { kode: string | null; svar: unknown; endret: string[] } | undefined
  await som(p.db, person, async (tx) => {
    const somServer = () => tx.query(`select set_config('role', 'none', true)`)
    await somServer()
    const for_ = await tabellavtrykk(tx)
    await tx.query(`select set_config('role', 'authenticated', true)`)
    await tx.query('savepoint kallet')
    try {
      const rad = (await tx.query<Record<string, unknown>>(sql, argumenter)).rows[0]
      await somServer()
      const etter = await tabellavtrykk(tx)
      utfall = { kode: null, svar: rad ? Object.values(rad)[0] : null, endret: Object.keys(etter).filter((t) => etter[t] !== for_[t]) }
    } catch (e) {
      utfall = { kode: (e as { code?: string }).code ?? String(e), svar: null, endret: [] }
    }
    throw new Tilbake()
  }).catch((e) => {
    if (!(e instanceof Tilbake)) throw e
  })
  return utfall!
}

/** SQLSTATE for kallet som personen (null = utlogget), eller null når det gikk. Kallet lagres når det går. */
async function kode(person: string | null, sql: string, argumenter: unknown[]): Promise<string | null> {
  return (await feilFra(() => som(p.db, person, (tx) => tx.query(sql, argumenter))))?.code ?? null
}

/**
 * En ukentlig aktivitet kollegaen eier (fem uker fra prøvedagen), med den andre forekomsten slettet for seg, så
 * kommandoene har en serie, en kommende forekomst og et unntak (#701).
 */
async function kollegaensAktivitet(fagmiljo: string, kollega: string, nyEier: string): Promise<Kontekst['aktivitet']> {
  const dag = dagene().prove
  const ukedag = ((new Date(`${dag}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
  type Svar = { serier: { id: string; rot: string; revisjon: number }[]; logg: number }
  const s = (
    await p.kall<Svar>(kollega, 'select public.personal_opprett_aktivitet($1, $2)', [
      fagmiljo,
      JSON.stringify({ ...aktivitet(dag, 'Kollegaens møte'), regel: { frekvens: 'uke', intervall: 1, ukedager: [ukedag], slutt: { type: 'antall', antall: 5 } } }),
    ])
  ).serier[0]!
  const unntak = addDays(dag, 7)
  const etter = await p.kall<Svar>(kollega, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [fagmiljo, s.id, s.revisjon, 'bare_denne', unntak])
  return { serie: s.id, revisjon: etter.serier[0]!.revisjon, rot: s.rot, dato: addDays(dag, 14), unntak, nyEier, logg: etter.logg }
}

/** Leser det argumentene trenger i fagmiljøet, som den lokale administratoren, planleggeren og kollegaen. */
async function lesKontekst(fagmiljo: string, admin: string, planlegger: string, kollega: string, annen: string, medlem: string): Promise<Kontekst> {
  // Først: serien endrer kalenderen, og dermed stempelet og revisjonene under.
  const serie = await lagSerie(fagmiljo, admin, annen)
  const g = await grunnlag(p, admin, fagmiljo)
  const dag = dagene().prove
  const borteDag = dagene().borte
  const borte = (await kalender(p, admin, borteDag, borteDag, fagmiljo)).oppforinger.find((o) => o.medarbeider === annen && o.status === S_ID.away)!
  const k = await p.kall<{ kladd: { revisjon: number } | null; sistePublisering: { id: number } | null }>(planlegger, 'select public.personal_kladd($1)', [fagmiljo])
  const krav = await p.feil(planlegger, 'select public.personal_publiser_kladd($1, $2, $3)', [fagmiljo, k.kladd!.revisjon, -1])
  expect(krav?.code).toBe('PT428')
  const m = g.medarbeidere.find((x) => x.id === annen) as unknown as { revisjon: number }
  const oppstartskrav = await p.feil(planlegger, 'select public.personal_sett_oppstart($1, $2, $3, $4)', [fagmiljo, annen, addDays(dag, 3), m.revisjon])
  expect(oppstartskrav?.code).toBe('PT428')
  const regler = g.regelsett.at(-1)!
  const { version: _v, effectiveFrom: _e, ...gjeldende } = regler
  return {
    fagmiljo,
    annen,
    dag,
    borte: { medarbeider: annen, dato: borteDag, revisjon: borte.revisjon, fritak_revisjon: borte.fritak_revisjon! },
    tilstand: (await p.kall<{ rader: { dato: string; kl: string }[] }>(admin, 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [fagmiljo, annen, borteDag])).rader.find((x) => x.dato === borteDag)!.kl,
    kladdrevisjon: k.kladd!.revisjon,
    publisering: k.sistePublisering!.id,
    oppsettversjon: regler.version,
    medarbeiderrevisjon: m.revisjon,
    oppstartFjerner: (JSON.parse(oppstartskrav!.detail!) as { fjernes: Record<string, number> }).fjernes,
    udekket: (JSON.parse(krav!.detail!) as { udekket: number }).udekket,
    medlem,
    oppsett: { enhet: { timeZone: g.enhet!.timeZone, workYearStartMonth: g.enhet!.workYearStartMonth, hideWeekendsByDefault: g.enhet!.hideWeekendsByDefault }, regler: gjeldende },
    paaminnelsesversjon: (await p.kall<{ versjon: string }>(kollega, 'select public.personal_paaminnelser($1)', [fagmiljo])).versjon,
    stempel: (await p.kall<{ stempel: string }>(admin, 'select public.personal_virkningsgrunnlag($1)', [fagmiljo])).stempel,
    aktivitet: await kollegaensAktivitet(fagmiljo, kollega, planlegger),
    serie,
  }
}

/** En gjentakende status for medarbeideren der funksjonen er på (testmiljøet); ellers en id som ikke finnes. */
async function lagSerie(fagmiljo: string, admin: string, medarbeider: string): Promise<Kontekst['serie']> {
  const sql = 'select public.personal_lagre_statusserie($1, $2, $3, null, null)'
  const args = [fagmiljo, medarbeider, enGjentakelse(addDays(iDag, 60))]
  const feil = await p.feil(admin, sql, args)
  if (feil?.code === 'P0002') return { id: crypto.randomUUID(), revisjon: 0, gjenoppretting: { dato: addDays(iDag, 60), revisjon: 0 } }
  expect(feil).toBeNull()
  const finn = async () =>
    (await p.kall<{ id: string; revisjon: number; medarbeider: string }[]>(admin, 'select public.personal_statusserier($1)', [fagmiljo])).find(
      (x) => x.medarbeider === medarbeider,
    )!
  const { id } = await finn()
  // «Bare denne dagen» slettet, og det samme innholdet lagt inn igjen som en vanlig registrering.
  const rad = async () =>
    (
      await p.somServer((tx) =>
        tx.query<{ dato: string; revisjon: number }>(
          `select to_char(dato, 'YYYY-MM-DD') as dato, revisjon::int as revisjon from personal.oppforinger where medarbeider_id = $1 and dato >= $2::date order by dato limit 1`,
          [medarbeider, addDays(iDag, 60)],
        ),
      )
    ).rows[0]!
  const forekomst = await rad()
  const endre = (revisjon: number | null, status: string | null) =>
    p.kall(admin, 'select public.personal_endre_kalender($1, $2)', [fagmiljo, JSON.stringify([{ medarbeider, dato: forekomst.dato, revisjon, status }])])
  await endre(forekomst.revisjon, null)
  await endre(null, S_ID.homeOffice)
  const s = await finn()
  return { id, revisjon: s.revisjon, gjenoppretting: { dato: forekomst.dato, revisjon: (await rad()).revisjon } }
}

/** En publisering i dag og en ny kladd etterpå, så tilbaketrekking, Avbryt og publisering har gyldige revisjoner. */
async function publiseringOgKladd(fagmiljo: string, planlegger: string, medarbeider: string, annenMedarbeider: string) {
  const vakt = (m: string, dato: string) => ({ medarbeider: m, dato, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 })
  const k1 = await p.kall<{ kladd: { revisjon: number } }>(planlegger, 'select public.personal_endre_kladd($1, $2)', [fagmiljo, JSON.stringify([vakt(medarbeider, dagene().vakt)])])
  const krav = await p.feil(planlegger, 'select public.personal_publiser_kladd($1, $2, $3)', [fagmiljo, k1.kladd.revisjon, -1])
  expect(krav?.code).toBe('PT428')
  await p.kall(planlegger, 'select public.personal_publiser_kladd($1, $2, $3)', [fagmiljo, k1.kladd.revisjon, JSON.parse(krav!.detail!).udekket])
  await p.kall(planlegger, 'select public.personal_endre_kladd($1, $2)', [fagmiljo, JSON.stringify([vakt(annenMedarbeider, dagene().kladd)])])
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  iDag = (await p.db.query<{ d: string }>(`select personal.i_dag($1)::text as d`, [p.S])).rows[0]!.d

  // Q: aktivert med syntetisk godkjenning, ikke testmiljø; medlemmene er medarbeiderne.
  const q = await syntetiskFagmiljo(p, {
    nokkel: 'test-reelt-q',
    navn: 'Fagmiljø Q',
    administrator: 'adminQ',
    medlemmer: { adminQ: 'Quinn', planQ: 'Pål', kollegaQ: 'Kim', ekstraQ: 'Eli', tidligereQ: 'Tor', tilbakeQ: 'Siv' },
    planleggere: ['planQ', 'tidligereQ', 'tilbakeQ'],
  })
  // R: et annet aktivert fagmiljø, med sin egen administrator og planlegger.
  const r = await syntetiskFagmiljo(p, {
    nokkel: 'test-reelt-r',
    navn: 'Fagmiljø R',
    administrator: 'adminR',
    medlemmer: { adminR: 'Rut', planR: 'Rolf' },
    planleggere: ['planR'],
  })
  await settPublisertTil(p, null, q.id)
  // #701: aktivitetene på i Q, med en syntetisk godkjenning.
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [q.id]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Syntetisk fagmiljø i testen')`, [q.id])
  // #993: kalenderabonnementet på i Q, med en syntetisk godkjenning.
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-kalenderabonnement', $1, 'Syntetisk godkjenning i testen')`, [q.id]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-kalenderabonnement', $1, 'på', 'Syntetisk fagmiljø i testen')`, [q.id])
  const gQ = await grunnlag(p, q.konto.adminQ, q.id)
  const medarbeider = (fornavn: string) => gQ.medarbeidere.find((m) => m.navn.startsWith(fornavn))!.id
  await p.kall(q.konto.adminQ, 'select public.personal_endre_kalender($1, $2)', [
    q.id,
    JSON.stringify([{ medarbeider: medarbeider('Eli'), dato: dagene().borte, revisjon: null, status: S_ID.away }]),
  ])
  await p.kall(q.konto.adminQ, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [
    q.id,
    medarbeider('Eli'),
    JSON.stringify([S_ID.duty1]),
    (gQ.medarbeidere.find((m) => m.navn.startsWith('Eli')) as unknown as { revisjon: number }).revisjon,
  ])
  await p.kall(q.konto.adminQ, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [
    q.id,
    medarbeider('Kim'),
    JSON.stringify([S_ID.duty1]),
    (gQ.medarbeidere.find((m) => m.navn.startsWith('Kim')) as unknown as { revisjon: number }).revisjon,
  ])
  await publiseringOgKladd(q.id, q.konto.planQ, medarbeider('Kim'), medarbeider('Eli'))
  // Et tidligere medlem (var vaktplanansvarlig), og et som er meldt inn igjen og står som kollega (K-TIL-3).
  await avsluttMedlemskap(p.db, q.konto.tidligereQ, q.id)
  await avsluttMedlemskap(p.db, q.konto.tilbakeQ, q.id)
  await opprettMedlem(p.db, q.konto.tilbakeQ, q.id, { primaer: true })
  const invitert = await opprettBruker(p.db, { brukernavn: 'test.invitertq', fornavn: 'Ivar', etternavn: 'Testesen', rolle: 'user' })
  await p.somServer((tx) => tx.query(`insert into public.medlemskap (bruker_id, fagmiljo_id, status) values ($1, $2, 'invitert')`, [invitert, q.id]))
  const ekstra = (await p.db.query<{ id: string }>(`select id from public.profiles where username = 'test.ekstraq'`)).rows[0]!.id

  miljo.Q = {
    kontekst: await lesKontekst(q.id, q.konto.adminQ, q.konto.planQ, q.konto.kollegaQ, medarbeider('Eli'), ekstra),
    roller: { 'lokal administrator': 'localAdmin', vaktplanansvarlig: 'planner', kollega: 'reader', 'meldt inn igjen': 'reader' },
    utenfor: {
      'lokal administrator i et annet fagmiljø': r.konto.adminR,
      'vaktplanansvarlig i et annet fagmiljø': r.konto.planR,
      'systemarkitekt uten medlemskap': p.id('systemarkitekt'),
      'lokal administrator i Sandkasse': p.id('arkitektB'),
      'tidligere vaktplanansvarlig': q.konto.tidligereQ,
      invitert,
      utlogget: null,
    },
    id: { 'lokal administrator': q.konto.adminQ, vaktplanansvarlig: q.konto.planQ, kollega: q.konto.kollegaQ, 'meldt inn igjen': q.konto.tilbakeQ },
  }

  // Sandkasse: testmiljøet, med de syntetiske medarbeiderne og «Vis som».
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Testmiljø i testen')`, [p.S])
  // #701: på for alle rollene her, ikke bare systemarkitektene (utprøvingen), så rollene prøves.
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-kalenderabonnement', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-ferie', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-vaktforesporsler', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await settPublisertTil(p, null)
  const gS = await grunnlag(p, 'arkitektB')
  const syntetisk = (navn: string) => gS.medarbeidere.find((m) => m.navn === navn)!.id
  await p.kall('arkitektB', 'select public.personal_endre_kalender($1, $2)', [
    p.S,
    JSON.stringify([{ medarbeider: syntetisk('Maja Holte'), dato: dagene().borte, revisjon: null, status: S_ID.away }]),
  ])
  await publiseringOgKladd(p.S, p.id('adminB'), syntetisk('Jonas Vik'), syntetisk('Sanna Myhre'))
  miljo.S = {
    kontekst: await lesKontekst(p.S, p.id('arkitektB'), p.id('adminB'), p.id('vanligB'), syntetisk('Maja Holte'), p.id('vanligB')),
    roller: { 'lokal administrator': 'localAdmin', vaktplanansvarlig: 'planner', kollega: 'reader', 'systemarkitekt som kollega': 'reader' },
    utenfor: {
      'lokal administrator i Q': q.konto.adminQ,
      'vaktplanansvarlig i Q': q.konto.planQ,
      'medlem av et annet fagmiljø': p.id('vanligA'),
      'lokal administrator i et annet fagmiljø': p.id('adminA'),
      'tidligere medlem': p.id('avsluttetA'),
      'uten medlemskap': p.id('utenMedlemskap'),
      utlogget: null,
    },
    id: { 'lokal administrator': p.id('arkitektB'), vaktplanansvarlig: p.id('adminB'), kollega: p.id('vanligB'), 'systemarkitekt som kollega': p.id('systemarkitekt') },
  }
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('funksjonene i kalenderen', () => {
  it('er alle prøvd her: hver `personal_*`-funksjon og hver funksjon med kontrollen `personal`', async () => {
    const { rows } = await p.db.query<{ signatur: string }>(`
      select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signatur
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)
    const iDatabasen = rows.map((r) => r.signatur).filter((s) => s.startsWith('personal_') || FUNKSJONSKONTROLLER[s] === 'personal')
    expect(iDatabasen.sort()).toEqual(
      [...Object.keys(INNGANGER), ...Object.keys(TJENESTEFUNKSJONER), ...NOKKELFUNKSJONER, ...Object.keys(FORESPORSELFUNKSJONER), ...Object.keys(FERIEANSVAR)].sort(),
    )
  })

  for (const navn of ['Q', 'S'] as const) {
    describe(navn === 'Q' ? 'i et aktivert fagmiljø (Q)' : 'i testmiljøet (Sandkasse)', () => {
      it.each(Object.entries(INNGANGER))('%s', async (signatur, inngang) => {
        const m = miljo[navn]
        const args = inngang.argumenter(m.kontekst)
        const sql = sqlFor(signatur, args.length)
        const for_ = await avtrykk()
        const svar: Record<string, string | null> = {}
        for (const [hvem, rolle] of Object.entries(m.roller)) if (RANG[rolle] < RANG[inngang.minste]) svar[hvem] = await kode(m.id[hvem]!, sql, args)
        for (const [hvem, konto] of Object.entries(m.utenfor)) svar[hvem] = await kode(konto, sql, args)
        // Ingen fikk gjøre noe.
        expect(await avtrykk()).toEqual(for_)
        for (const [hvem, k] of Object.entries(svar)) {
          // Utenfor testmiljøet finnes en funksjon på utprøving ikke for noen.
          if (hvem in m.roller) expect(k, `${hvem}: ${signatur}`).toBe(inngang.bareTestmiljo && navn === 'Q' ? 'P0002' : '42501')
          else expect(TILGANGSFEIL, `${hvem}: ${signatur} ga ${k}`).toContain(k)
        }
        // Den laveste rollen som skal ha den, kommer gjennom tilgangskontrollen (rullet tilbake).
        const laveste = lavesteMed(m.roller, inngang.minste)
        const visSom = (medarbeider: string | null) => p.kall(m.id[laveste]!, 'select public.personal_vis_som($1, null, $2)', [m.kontekst.fagmiljo, medarbeider])
        const somMedarbeider = inngang.somMedarbeider && navn === 'S'
        if (somMedarbeider) await visSom(m.kontekst.annen)
        const utfall = await prov(m.id[laveste]!, sql, args).finally(() => (somMedarbeider ? visSom(null) : undefined))
        const hva = `${laveste}: ${signatur} ga ${utfall.kode ?? 'svar'}`
        if (inngang.bareTestmiljo && navn === 'Q') {
          // Utenfor et testmiljø finnes den ikke for noen rolle, heller ikke for den lokale administratoren.
          for (const [hvem, rolle] of Object.entries(m.roller)) {
            if (RANG[rolle] < RANG[inngang.minste]) continue
            const u = await prov(m.id[hvem]!, sql, args)
            expect([u.kode, u.endret], `${hvem}: ${signatur} utenfor et testmiljø`).toEqual(['P0002', []])
          }
          return
        }
        if (inngang.forretningsfeil) {
          expect([utfall.kode, utfall.endret], hva).toEqual([inngang.forretningsfeil, []])
          return
        }
        expect(utfall.kode, hva).toBeNull()
        expect(utfall.svar, hva).not.toBeNull()
        if (inngang.svar) expect(inngang.svar(utfall.svar as never, m.kontekst), `${hva}: ${JSON.stringify(utfall.svar).slice(0, 300)}`).toBe(true)
        if (inngang.endrer) expect(utfall.endret, hva).toEqual(expect.arrayContaining(inngang.endrer))
        else expect(utfall.endret, `${hva}: en funksjon som bare leser`).toEqual([])
      })

      it.each(FORRETNINGSFEIL.map((f) => [`${f.signatur.slice(0, f.signatur.indexOf('('))} med ${f.hva}`, f] as const))('%s gir forretningsfeilen', async (_, f) => {
        const m = miljo[navn]
        const laveste = lavesteMed(m.roller, INNGANGER[f.signatur]!.minste)
        const args = f.argumenter(m.kontekst)
        const utfall = await prov(m.id[laveste]!, sqlFor(f.signatur, args.length), args)
        expect(utfall.kode, `${laveste}: ${f.signatur}`).toBe(f.kode)
        expect(utfall.endret).toEqual([])
      })
    })
  }

  it('«Vis som» senker rollen på serveren: som kollega og som vaktplanansvarlig mister den lokale administratoren det rollen ikke har, også i tjenestefunksjonene og endepunktet', async () => {
    const m = miljo.S
    const admin = m.id['lokal administrator']!
    for (const rolle of ['reader', 'planner'] as const) {
      await p.kall(admin, 'select public.personal_vis_som($1, $2, null)', [p.S, rolle])
      try {
        const for_ = await avtrykk()
        for (const [signatur, inngang] of Object.entries(INNGANGER)) {
          if (RANG[inngang.minste] <= RANG[rolle]) continue
          const args = inngang.argumenter(m.kontekst)
          expect(await kode(admin, sqlFor(signatur, args.length), args), `Vis som ${rolle}: ${signatur}`).toBe('42501')
        }
        const kall: string[] = []
        if (RANG[TJENESTEN_KREVER] > RANG[rolle]) {
          // Den samme brukeren direkte med tjenesterollen, og hver handling i endepunktet.
          for (const signatur of Object.keys(TJENESTEFUNKSJONER)) expect(await somTjenesten(signatur, m.kontekst, admin), `Vis som ${rolle}: ${signatur}`).toBe('42501')
          for (const [handling, h] of Object.entries(ENDEPUNKTET)) expect((await tilEndepunktet(m, h.kropp(m.kontekst), admin, kall)).status, `Vis som ${rolle}: ${handling}`).toBe(403)
          expect(kall, `Vis som ${rolle}: ingen tjenestekall`).toEqual([])
        } else {
          // Rollen holder: grunnlaget og en handling som bare leser, går (prøven over avviser altså på rollen).
          expect(await somTjenesten('personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)', m.kontekst, admin), `Vis som ${rolle}`).toBeNull()
          expect((await tilEndepunktet(m, ENDEPUNKTET.belastning.kropp(m.kontekst), admin, kall)).status, `Vis som ${rolle}: belastning`).toBe(200)
        }
        expect(await avtrykk()).toEqual(for_)
      } finally {
        await p.kall(admin, 'select public.personal_vis_som($1, null, null)', [p.S])
      }
    }
  })

  it('ferieplanleggingen: ingen rolle gir ferieansvar, og ingen utenfor når den', async () => {
    const for_ = await avtrykk()
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      for (const [signatur, argumenter] of Object.entries(FERIEANSVAR)) {
        const args = argumenter(m.kontekst)
        for (const [hvem, konto] of Object.entries({ ...m.id, ...m.utenfor }))
          expect(TILGANGSFEIL, `${navn} ${hvem}: ${signatur}`).toContain(await kode(konto, sqlFor(signatur, args.length), args))
        // I Q er funksjonen av: den finnes ikke, heller ikke for den lokale administratoren.
        if (navn === 'Q') expect(await kode(m.id['lokal administrator']!, sqlFor(signatur, args.length), args), signatur).toBe('P0002')
      }
    }
    expect(await avtrykk()).toEqual(for_)
  })

  it('«Vis som» kan aldri gi mer enn rollen: en kollega kan ikke vise seg som vaktplanansvarlig', async () => {
    const m = miljo.S
    expect(TILGANGSFEIL.concat('22023')).toContain(await kode(m.id.kollega!, 'select public.personal_vis_som($1, $2, null)', [p.S, 'planner']))
    expect((await grunnlag(p, m.id.kollega!)).rolle).toBe('reader')
  })

  it('funksjonen av i fagmiljøet: også den lokale administratoren får P0002 overalt, i tjenestefunksjonene og 404 i endepunktet', async () => {
    const m = miljo.Q
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'av', 'Av i testen')`, [m.kontekst.fagmiljo])
    try {
      const for_ = await avtrykk()
      const kall: string[] = []
      for (const hvem of Object.keys(m.roller)) {
        const konto = m.id[hvem]!
        for (const [signatur, inngang] of Object.entries(INNGANGER)) {
          const args = inngang.argumenter(m.kontekst)
          expect(await kode(konto, sqlFor(signatur, args.length), args), `${hvem}: ${signatur}`).toBe('P0002')
        }
        for (const signatur of Object.keys(TJENESTEFUNKSJONER)) expect(await somTjenesten(signatur, m.kontekst, konto), `${hvem}: ${signatur}`).toBe('P0002')
        for (const [handling, h] of Object.entries(ENDEPUNKTET)) expect((await tilEndepunktet(m, h.kropp(m.kontekst), konto, kall)).status, `${hvem}: ${handling}`).toBe(404)
      }
      expect(kall, 'ingen tjenestekall').toEqual([])
      expect(await avtrykk()).toEqual(for_)
    } finally {
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'På igjen i testen')`, [m.kontekst.fagmiljo])
    }
  })

  it('dørklokkens fagmiljølister nevner bare fagmiljøene personen har en rolle i', async () => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      for (const [hvem, konto] of Object.entries(m.utenfor)) {
        if (konto === null) continue
        for (const handling of ['view', 'editCalendar', 'manageExemption']) {
          const liste = await p.kall<string[] | null>(konto, 'select public.mine_personalfagmiljoer($1)', [handling])
          expect(liste ?? [], `${hvem} ${handling}`).not.toContain(m.kontekst.fagmiljo)
        }
      }
      for (const [hvem, rolle] of Object.entries(m.roller)) {
        const liste = await p.kall<string[] | null>(m.id[hvem]!, `select public.mine_personalfagmiljoer('editCalendar')`)
        expect((liste ?? []).includes(m.kontekst.fagmiljo), `${hvem}`).toBe(RANG[rolle] >= RANG.planner)
      }
    }
  })
})

describe('kalenderabonnementet på serveren (#993)', () => {
  it('hentingen med nøkkelen avviser alle innloggede, også den lokale administratoren, og endrer ingenting', async () => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      const for_ = await avtrykk()
      for (const signatur of NOKKELFUNKSJONER) {
        for (const [hvem, konto] of [...Object.entries(m.id), ...Object.entries(m.utenfor)]) {
          expect(await kode(konto, sqlFor(signatur, 1), ['0'.repeat(64)]), `${hvem}: ${signatur}`).toBe('42501')
        }
      }
      expect(await avtrykk()).toEqual(for_)
    }
  })
})

describe('vaktforespørslene på serveren (#1242)', () => {
  it('funksjonene bare tjenesterollen når, avviser alle innloggede, også den lokale administratoren, og endrer ingenting', async () => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      const for_ = await avtrykk()
      for (const [signatur, argumenter] of Object.entries(FORESPORSELFUNKSJONER)) {
        const args = argumenter(m.kontekst)
        for (const [hvem, konto] of [...Object.entries(m.id), ...Object.entries(m.utenfor)]) {
          expect(await kode(konto, sqlFor(signatur, args.length), args), `${hvem}: ${signatur}`).toBe('42501')
        }
      }
      expect(await avtrykk()).toEqual(for_)
    }
  })
})

describe('forslaget på serveren (P4c)', () => {
  it('funksjonene bare tjenesterollen når, avviser alle innloggede, også den lokale administratoren', async () => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      const for_ = await avtrykk()
      for (const [signatur, argumenter] of Object.entries(TJENESTEFUNKSJONER)) {
        for (const [hvem, konto] of [...Object.entries(m.id), ...Object.entries(m.utenfor)]) {
          const args = argumenter(m.kontekst, konto)
          expect(await kode(konto, sqlFor(signatur, args.length), args), `${hvem}: ${signatur}`).toBe('42501')
        }
      }
      expect(await avtrykk()).toEqual(for_)
    }
  })

  it('tjenesterollen gir grunnlaget og lagrer bare for en bruker som redigerer kalenderen i fagmiljøet', async () => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      const for_ = await avtrykk()
      // Uten bruker (utlogget) avvises kallet som ugyldig før tilgangen; det prøves i endepunktet.
      for (const [hvem, konto] of under(m)) {
        for (const signatur of Object.keys(TJENESTEFUNKSJONER)) expect(await somTjenesten(signatur, m.kontekst, konto), `${navn} ${hvem}: ${signatur}`).toBe('42501')
      }
      for (const [hvem, konto] of Object.entries(m.utenfor)) {
        if (konto === null) continue
        for (const signatur of Object.keys(TJENESTEFUNKSJONER)) {
          const k = await somTjenesten(signatur, m.kontekst, konto)
          expect(TILGANGSFEIL, `${navn} ${hvem}: ${signatur} ga ${k ?? 'svar'}`).toContain(k)
        }
      }
      expect(await avtrykk()).toEqual(for_)
      // Planleggeren får grunnlaget.
      expect(await somTjenesten('personal_fordelingsgrunnlag(fagmiljo uuid, bruker uuid, fra date, til date)', m.kontekst, m.id.vaktplanansvarlig!)).toBeNull()
    }
  })

  it('endepunktet har en rad for hver handling', () => {
    expect(Object.keys(ENDEPUNKTET).sort()).toEqual([...HANDLINGER].sort())
  })

  // Handlingene som bare leser, først: forslaget endrer kladden.
  const handlinger = Object.entries(ENDEPUNKTET).sort(([, a], [, b]) => Number(a.endrer) - Number(b.endrer))
  it.each(handlinger)('endepunktet, %s: avviser de samme personene før tjenesterollen brukes, og planleggeren får svaret', async (handling, h) => {
    for (const navn of ['Q', 'S'] as const) {
      const m = miljo[navn]
      const kall: string[] = []
      const post = (konto: string | null) => tilEndepunktet(m, h.kropp(m.kontekst), konto, kall)
      const for_ = await avtrykk()
      // En rolle under får 403 (rollen), alle utenfor 404 (som om fagmiljøet ikke fantes) og utlogget 401.
      for (const [hvem, konto] of under(m)) expect((await post(konto)).status, `${navn} ${hvem}`).toBe(403)
      for (const [hvem, konto] of Object.entries(m.utenfor)) expect((await post(konto)).status, `${navn} ${hvem}`).toBe(konto === null ? 401 : 404)
      expect(kall).toEqual([])
      expect(await avtrykk()).toEqual(for_)
      const r = await post(m.id.vaktplanansvarlig!)
      expect(r.status, await r.clone().text()).toBe(200)
      expect(kall).toEqual(h.kall)
      const endret = endretMellom(for_, await avtrykk())
      if (h.endrer.length) expect(endret, `${navn} ${handling}`).toEqual(expect.arrayContaining(h.endrer))
      else expect(endret, `${navn} ${handling} bare leser`).toEqual([])
    }
  })
})

describe('skjemaet `personal`', () => {
  it('gir nettleseren ingen rettigheter til tabeller, sekvenser eller funksjoner der, og ingen bruk av skjemaet', async () => {
    const { rows } = await p.somServer((tx) =>
      tx.query<{ hva: string; rolle: string }>(`
        select format('%s %s', c.relkind, c.relname) as hva, r.rolname as rolle
        from pg_class c cross join (values ('anon'), ('authenticated')) r(rolname)
        where c.relnamespace = 'personal'::regnamespace and c.relkind in ('r', 'v', 'm', 'S', 'p')
          and (has_table_privilege(r.rolname, c.oid, 'select, insert, update, delete, truncate, references, trigger')
               or (c.relkind = 'S' and has_sequence_privilege(r.rolname, c.oid, 'usage, select, update')))
        union all
        select format('f %s(%s)', f.proname, pg_get_function_identity_arguments(f.oid)), r.rolname
        from pg_proc f cross join (values ('anon'), ('authenticated')) r(rolname)
        where f.pronamespace = 'personal'::regnamespace and has_function_privilege(r.rolname, f.oid, 'execute')
        union all
        select 'skjemaet', r.rolname from (values ('anon'), ('authenticated')) r(rolname) where has_schema_privilege(r.rolname, 'personal', 'usage')`),
    )
    expect(rows).toEqual([])
  })
})
