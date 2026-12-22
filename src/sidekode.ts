/**
 * Sidene og vinduene i appen som ikke vises når den åpnes. De hentes første
 * gang de trengs, så den første visningen ikke venter på koden deres
 * (`src/oppdatering/senere.ts`). Fortolkningen, forsiden og toppmenyen er
 * med fra start.
 */
import { senere } from './oppdatering/senere'
import { erRedigering, type Rute } from './domain/rute'

export const Stoffside = senere(() => import('./components/stoffside/Stoffside'), 'Stoffside')
export const Versjonsside = senere(() => import('./components/kuratering/Versjonsside'), 'Versjonsside')
export const Kurateringsside = senere(() => import('./components/kuratering/Kurateringsside'), 'Kurateringsside')
export const Stoffregisterside = senere(() => import('./components/stoffregister/Stoffregisterside'), 'Stoffregisterside')
export const Verktoyside = senere(() => import('./components/verktoy/Verktoyside'), 'Verktoyside')
export const Grupperside = senere(() => import('./components/grupper/Grupperside'), 'Grupperside')
export const Gruppeflate = senere(() => import('./components/grupper/Gruppeflate'), 'Gruppeflate')
export const Forslagsside = senere(() => import('./components/forslag/Forslagsside'), 'Forslagsside')
export const Fortolkningsredigering = senere(() => import('./components/regler/Fortolkningsredigering'), 'Fortolkningsredigering')
export const Diskusjonsmeny = senere(() => import('./components/diskusjoner/Diskusjonsmeny'), 'Diskusjonsmeny')

/**
 * Personalkalenderen (OUSFAR Personal). Den eneste veien inn til koden i
 * `src/personal/`, som hentes først når siden vises for noen med
 * personalfunksjonen (`src/personaltilgang.ts`, K-SKJ-8). Den står derfor
 * ikke blant {@link SENERE_SIDER} og forhåndslastes aldri: adressen alene
 * sier ingenting om tilgangen, og rettighetene er ikke kjent når appen
 * åpnes. Et kontrollert importtre i testene holder resten av appen fri for den.
 */
export const Personalside = senere(() => import('./personal/Personalside'), 'Personalside')

/**
 * Personalpanelene på forsiden (`src/forside/registrerte.ts`): hentes på samme
 * måte, først når panelet vises for noen med personalfunksjonen der hen
 * arbeider, og står heller ikke blant {@link SENERE_SIDER}.
 */
export const Dagenidag = senere(() => import('./personal/forside/Dagenidag'), 'Dagenidag')
/** «Ukens aktiviteter» (#1007), som erstattet «Mine vakter» og «Dagens aktiviteter». */
export const Ukensaktiviteter = senere(() => import('./personal/agenda/Ukensaktiviteter'), 'Ukensaktiviteter')
/** Kategoripanelene for de felles aktivitetene (#701, «Dagens møter» osv.): én komponent, med kategorien som egenskap. */
export const Aktivitetspanel = senere(() => import('./personal/aktiviteter/Aktivitetspanel'), 'Aktivitetspanel')

/**
 * Bannerne om svar på ferieønsker (#1045) øverst på forsiden (`src/forside/beskjeder.ts`): hentes først når
 * forsiden vises for noen med ferieplanleggingen der hen arbeider.
 */
export const Feriebeskjeder = senere(() => import('./personal/ferie/Feriebeskjeder'), 'Feriebeskjeder')
export const Foresporselbeskjed = senere(() => import('./personal/foresporsler/Foresporselbeskjed'), 'Foresporselbeskjed')

/** Teksten i bjella om en vaktforespørsel (#1242), med vakten som pille: hentes først når et slikt varsel vises. */
export const Vaktforesporseltekst = senere(() => import('./personal/foresporsler/Varseltekst'), 'Varseltekst')

/**
 * Påminnelsene i personalkalenderen (P6), under valget i varselinnstillingene
 * (`VARSELFORMAL`). Vises bare for dem databasen gir formålet `kalender`, altså
 * dem som har personalfunksjonen, og hentes først da.
 */
export const Kalenderpaaminnelser = senere(() => import('./personal/paaminnelser/Paaminnelsesvalg'), 'Paaminnelsesvalg')

/**
 * Tilbudet om å bytte fagmiljø når et varsel fra kalenderen gjelder et annet
 * enn det brukeren arbeider i (P6). Vises bare når brukeren kan bytte til det
 * og har kalenderen der (`kalenderbytte` i src/personaltilgang.ts).
 */
export const Kalenderbytte = senere(() => import('./personal/Kalenderbytte'), 'Kalenderbytte')

/** Alle sidene over unntatt personalkoden ({@link Personalside}, panelene, beskjedene, varselteksten, påminnelsene og byttet), i den rekkefølgen de er ført opp. */
export const SENERE_SIDER = [
  Stoffside,
  Versjonsside,
  Kurateringsside,
  Stoffregisterside,
  Verktoyside,
  Grupperside,
  Gruppeflate,
  Forslagsside,
  Fortolkningsredigering,
  Diskusjonsmeny,
] as const

/** Koden siden en adresse peker på, trenger, utenom personalsidene (se {@link Personalside}). */
export function sidekodeFor(rute: Rute) {
  switch (rute.side) {
    case 'stoff':
      return [Stoffside]
    case 'versjon':
      return [Versjonsside]
    case 'kuratering':
      return [Kurateringsside]
    case 'stoffregister':
      return [Stoffregisterside]
    case 'verktoy':
      return [Verktoyside]
    case 'grupper':
      return [Grupperside, Gruppeflate]
    case 'forslag':
      return [Forslagsside]
    case 'fortolkning':
      return erRedigering(rute) ? [Fortolkningsredigering] : []
    default:
      return []
  }
}
