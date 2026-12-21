/**
 * Felles datamodell for personalkalenderen og vaktfordelingen i OUSFAR
 * (docs/personal.md §8, P2a). Overført fra prototypen peohol/vaktplan v0.11
 * og gjort generell etter vedtakene 27.11.2026 (B17, B18): visningsgrupper,
 * fysisk tilstedeværelse, fremhevede oppgaver og arbeidskalenderen er data
 * per fagmiljø.
 *
 * Modellen er ren TypeScript uten avhengigheter (supabase/AGENTS.md), og
 * brukes både av appen (`@delt/personal/...`) og av serveren. Alle datoer er
 * ISO-strenger (YYYY-MM-DD) i fagmiljøets kalendertid; klokkeslett er
 * minutter etter midnatt. Alle eksempler og tester bruker syntetiske
 * medarbeidere (docs/personal.md §3.1).
 */

export type IsoDate = string;
/** Minutter etter midnatt, 0–1440. */
export type Minutes = number;

export interface TimeRange {
  start: Minutes;
  end: Minutes;
}

// ---------------------------------------------------------------------------
// Statuskatalog
// ---------------------------------------------------------------------------

/**
 * En visningsgruppe i fagmiljøets oppsett, for eksempel «Til stede», «Jobber
 * et annet sted» og «Fraværende» i piloten (B17). Gruppen styrer bare
 * visningen (forsiden, dagsvisningen, statusvalget); tilstedeværelse,
 * ledighet, dekning og fordeling avgjøres av statusens egne egenskaper.
 */
export interface StatusGroup {
  /** Stabil ID. */
  id: string;
  name: string;
}

/**
 * Nøkkel til et ikon. Brukergrensesnittet oversetter nøkkelen til OUSFARs
 * ikonregister (P3); domenet tolker den ikke.
 */
export type StatusIcon = string;

/** Visuell tone; brukergrensesnittet oversetter den til OUSFARs fargetokens. Ikke en farge i seg selv. */
export type StatusTone = string;

/**
 * En status i fagmiljøets katalog. Katalogen er data, ikke kode, slik at et
 * annet fagmiljø kan få andre statuser og egenskaper uten endringer i motoren.
 * En medarbeider kan ha flere statuser samme dag når katalogen sier at de kan
 * kombineres (`combinesWith`, `repeatable`, #1028); uten kombinasjoner er det
 * høyst én status per dag. Uten status regnes personen som til stede og ledig
 * på ordinære arbeidsdager.
 */
export interface StatusDefinition {
  /** Stabil ID. Endres aldri, også om navnet endres. */
  id: string;
  name: string;
  /** Visningsgruppen (`RuleSet.groups`). Påvirker ingen beregning. */
  group: string;
  /**
   * Regnes som fysisk til stede (B17). Bare slike statuser kan bemannes og
   * dekke et behov, og de gjelder arbeidsdager etter arbeidskalenderen.
   * Uten status regnes en aktiv medarbeider som planlagt til stede på
   * arbeidsdager.
   */
  present: boolean;
  /** Fremhevet oppgave på forsiden og i dagsvisningen (f.eks. vaktene og Referent). Påvirker ingen beregning. */
  highlighted?: boolean;
  icon: StatusIcon;
  tone: StatusTone;
  /** Bare én medarbeider kan ha statusen samme dag (vaktene og Referent i piloten). Uavhengig av om den fordeles automatisk. */
  uniquePerDay: boolean;
  /** Krever kvalifikasjon for akkurat denne statusen (f.eks. vakttype). */
  requiresQualification: boolean;
  /** Et ønske, ikke en innvilget status. Regnes som fravær, men vises adskilt. */
  wish?: boolean;
  /** Utgått status fra eldre data: kan ikke velges, men gamle registreringer beholdes. */
  active: boolean;
  description?: string;
  /**
   * Vaktfritak: dager med statusen gir ingen forventet vaktbelastning (ingen
   * vaktgjeld). `always`: alltid (ferie, opplæring). `administrative`: bare
   * når en administrator har innvilget fritak på registreringen (Borte).
   * Utelatt: aldri. Statuser som bemannes, kan ikke gi fritak.
   */
  dutyExemption?: DutyExemption;
  /**
   * Kan gjelde på ubestemt tid («Ubestemt tid», #860 A): en periode av
   * statusen kan stå uten til-dato. Alle aktive statuser kan registreres som
   * endelige perioder (docs/personal-aktiviteter.md §14); dette er bare
   * valget om en periode kan være uten slutt, og bare for statuser som kan
   * gjentas (`kanGjentas`), aldri vakter. Utelatt: en periode må ha en slutt.
   */
  indefinite?: boolean;
  /**
   * Vaktvalget (#878, docs/personal.md §6.3): vaktene (bemannede statuser) den
   * automatiske fordelingen kan legge over statusen. En medarbeider med
   * statusen er ledig for disse vaktene; får hen en av dem, erstatter vakten
   * statusen og får den i merknaden («Møte 12:00–14:00»). En status med feltet
   * spør «Kan du ha vakt denne dagen?», og hvert svar er en egen status i
   * katalogen: hovedstatusen og variantene (`variantOf`). Tom liste: «Nei».
   * Utelatt: statusen gjør medarbeideren opptatt, som alle andre.
   */
  acceptsDuties?: string[];
  /**
   * Et annet svar på vaktvalget for statusen med denne ID-en: varianten ser ut
   * som den, vises og velges som den, og skiller seg bare i `acceptsDuties`.
   */
  variantOf?: string;
  /**
   * Statusene (hovedstatusene, ikke variantene av vaktvalget) statusen kan stå
   * sammen med hos samme medarbeider samme dag (#1028, docs/personal.md
   * §6.5). Symmetrisk: står B her, står statusen i Bs liste. Alle statusene en
   * dag må kunne kombineres parvis. Varianter har hovedstatusens liste.
   * Utelatt eller tom: kan ikke kombineres med andre.
   */
  combinesWith?: string[];
  /**
   * Kan stå flere ganger hos samme medarbeider samme dag (Møte og
   * Undervisning, #1028). Ellers høyst én gang; varianter av vaktvalget
   * regnes som samme status. Utelatt: nei.
   */
  repeatable?: boolean;
  /**
   * Skjerm fra vaktforespørsler (Peder 21.12.2026, docs/personal.md §6.7):
   * medarbeideren har fri fra arbeidet mens statusen står (Ferie, Avspasering
   * og Borte i piloten), så hen får ingen nye forespørsler om å overta eller
   * bytte en vakt, og tiden teller ikke som tid til å svare. Gjelder hele
   * dagen, eller bare klokkeslettet når registreringen har det. Avgjør
   * ingenting annet: ikke tilstedeværelse, vaktfritak eller fordeling.
   * Utelatt: nei.
   */
  shieldsFromRequests?: boolean;
}

export type DutyExemption = 'always' | 'administrative';

export interface RuleSet {
  /**
   * Øker ved hver endring av statuskatalog eller regler. Et versjonsnummer
   * brukes aldri om igjen, heller ikke etter angre (se PlannerState.ruleVersionSeq).
   */
  version: number;
  /** Første dag regelsettet gjelder for. */
  effectiveFrom: IsoDate;
  /** Visningsgruppene i fast rekkefølge. Hver status hører til én av dem. */
  groups: StatusGroup[];
  statuses: StatusDefinition[];
  /** Arbeidskalenderen: hvilke dager som er arbeidsdager. Utelatt = mandag–fredag uten helligdager. */
  workCalendar?: WorkCalendar;
  /** Bemanningskrav: hva som skal dekkes, og hva den automatiske fordelingen fordeler. */
  staffing: StaffingRequirement[];
  /** Vekter for de myke målene i den automatiske fordelingen. Utelatt = standardverdiene. */
  allocation?: AllocationSettings;
  /**
   * Bemanningsbehovene er et fast fagmiljøoppsett (OUSFAR docs/personal.md
   * §8.6): hvilke statuser som bemannes, og antallet per ukedag og
   * helligdager, endres i konfigurasjonen (en migrasjon), ikke i fanen Regler.
   * Rollevekten og belastningen kan fortsatt endres der. Bare visning: motoren
   * og valideringen er de samme. Utelatt = kan endres i fanen.
   */
  fixedStaffing?: boolean;
  /**
   * Fraværsperioder går over dagene som ikke er arbeidsdager (helg og
   * helligdager), #843: en gjentakelse alle arbeidsdagene og sammenhengende
   * fravær med bare fridager imellom blir én periode, helgene med. For et
   * fagmiljø der ingen jobber på fridagene (OUS Klinisk farmakologi), satt i
   * konfigurasjonen (en migrasjon). Utelatt = nei.
   */
  periodsBridgeDaysOff?: boolean;
  /**
   * Den visuelle prioriteten når en medarbeider har flere statuser samme dag
   * og plassen er begrenset (#1028): hovedstatusene, viktigst først. Den
   * viktigste er dagens hovedstatus, som også avgjør tilstedeværelsen
   * (`primaryEntry`). Statuser som ikke står her, kommer etter, i katalogens
   * rekkefølge. Utelatt: katalogens rekkefølge.
   */
  displayPriority?: string[];
  /**
   * Ferieplanleggingen (#1041, docs/personal.md §6.6): hvilken status som er et
   * ferieønske, hvilken det blir når det godkjennes, og en valgfri tekst i
   * bekreftelsen når godkjent ferie endres. Utelatt: ingen ferieplanlegging.
   */
  vacation?: VacationSettings;
  /**
   * Stillingsgruppene og tersklene for sårbar bemanning (#1041, §6.6): hvor
   * mange som må være tilgjengelige i hver gruppe før dagen er sårbar eller
   * svært sårbar. Bare visning; hindrer aldri noe. Utelatt: ingen markering.
   */
  staffingLevels?: StaffingLevels;
}

/** Ferieplanleggingen i et regelsett (`RuleSet.vacation`, #1041). */
export interface VacationSettings {
  /** Statusen medarbeiderne ønsker fri med (`wish`), som «Ønske om fri». */
  wishStatus: string;
  /** Statusen et godkjent ønske blir, som «Ferie». */
  vacationStatus: string;
  /**
   * Andre statuser enn feriestatusen som leder godkjenner når medarbeideren
   * legger dem inn selv, som «Avspasering» (#1236): de står som de er
   * registrert, uten ledergodkjenning, og behandles i fanen Ferie sammen med
   * ønskene og ferien. Utelatt: bare feriestatusen.
   */
  approvalStatuses?: string[];
  /**
   * Teksten i bekreftelsen når en medarbeider endrer godkjent ferie, for
   * eksempel en henvisning til det formelle registreringssystemet. Utelatt:
   * ingen slik tekst.
   */
  changeNotice?: string;
}

/** Stillingsgruppene for sårbar bemanning (`RuleSet.staffingLevels`, #1041). */
export interface StaffingLevels {
  groups: StaffingLevelGroup[];
}

/**
 * Én stillingsgruppe: medarbeiderne med en av stillingene (`categories`, ID-ene
 * til stillingene i appen). Under `vulnerableBelow` tilgjengelige er dagen
 * sårbar, under `criticalBelow` svært sårbar.
 */
export interface StaffingLevelGroup {
  id: string;
  name: string;
  categories: string[];
  vulnerableBelow: number;
  criticalBelow: number;
}

/**
 * Vekter for de myke målene i den automatiske fordelingen (delmål B). Ingen
 * av dem er harde krav; de velger mellom gyldige planer. Historisk utjevning
 * og rettferdighet i perioden har hver sin vekt, så den ene kan prioriteres
 * uten at den andre også øker.
 */
export interface AllocationSettings {
  /** Antall i forhold til forventet antall over tidshorisonten (`historyDays`), med tidligere vakter. */
  historyFairness: number;
  /** Antall i forhold til forventet antall i den nye perioden isolert sett. */
  periodFairness: number;
  /** Belastning i korte, glidende vinduer (motvirker klumping på tvers av vakttyper). */
  shortTerm: number;
  /** Avstand i kalenderdager mellom vaktene til samme person. */
  spacing: number;
  /** Variasjon i ukedager per person og vakttype. */
  weekday: number;
  /** Ulik stillingskategori på vaktene samme dag. */
  mixedCategories: number;
  /** Tidshorisonten for historisk utjevning i dager, bakover fra periodens slutt. */
  historyDays: number;
  /** Lengden på de korte, glidende vinduene i dager. */
  shortWindowDays: number;
  /**
   * Hvor mange prosent flere vakter enn forventet i perioden målet i én plan
   * kan gi en medarbeider for å ta igjen tidligere underskudd. Resten tas
   * igjen i senere planer, så utjevningen ikke gir en urimelig tett vaktplan.
   * Begrenser ønsket kompensasjon, ikke faktisk antall: dekning, låste og
   * publiserte vakter og tilgjengelighet går foran. Justerbar standard, ikke
   * en arbeidstidsgrense.
   */
  catchUpLimit: number;
  /**
   * Stabilitet ved «Fordel på nytt»: kostnad per gyldig tildeling i perioden
   * som byttes ut, så planen ikke endres uten grunn mellom ellers like planer.
   */
  stability: number;
}

/**
 * Fagmiljøets arbeidskalender (B17). Tilstedestatuser, også vaktene, gjelder
 * arbeidsdager; ingen status betyr planlagt til stede bare på arbeidsdager.
 * Bemanningsbehovet per dag står i `StaffingRequirement`. Visningsfilteret
 * for helg og helligdager påvirker aldri dette.
 */
export interface WorkCalendar {
  /** Arbeidsdag per ukedag, indeksert man=0 … søn=6. */
  weekdays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  /** Er helligdager arbeidsdager (når ukedagen er det)? */
  holidays: boolean;
  /** Helligdagskalenderen (beregnet, ikke lagret). Utelatt = norske helligdager. */
  holidayCalendar?: HolidayCalendar;
}

export interface StaffingRequirement {
  statusId: string;
  /** Antall per dag, indeksert man=0 … søn=6. */
  perWeekday: [number, number, number, number, number, number, number];
  /** Gjelder også på helligdager? */
  onHolidays: boolean;
  /**
   * Rollevekter for fordelingen: forventet andel per stillingskategori,
   * relativt til de andre kategoriene. Manglende kategori teller 1.
   */
  categoryWeights?: Record<string, number>;
  /** Hvor belastende vakttypen er, relativt (1 = vanlig). Brukt i spredning og korttidsbelastning. */
  load?: number;
  /**
   * Fordelingsmåten (docs/personal.md §6.4). `duty` (utelatt): en ordinær
   * vakt, som Vakt 1 og Vakt 2. `task`: en lettere oppgave, som Referent, som
   * fordeles i et eget trinn etter vaktene, blant dem som er ledige da, likt
   * mellom alle kvalifiserte (uten rollevekt og vaktandel; vaktfritak gjelder
   * som for vaktene), og som ikke inngår i noe av det som regnes for vaktene.
   */
  kind?: StaffingKind;
}

/** Fordelingsmåten til et bemanningsbehov (`StaffingRequirement.kind`). */
export type StaffingKind = 'duty' | 'task';

// ---------------------------------------------------------------------------
// Medarbeidere
// ---------------------------------------------------------------------------

export interface StaffCategory {
  id: string;
  name: string;
  short: string;
}

export interface Person {
  id: string;
  name: string;
  categoryId: string;
  /** Status-IDer personen er kvalifisert for (bare relevant for statuser som krever det). */
  qualifications: string[];
  active: boolean;
}

// ---------------------------------------------------------------------------
// Kalenderoppføringer
// ---------------------------------------------------------------------------

/**
 * Én registrert status for én medarbeider én dag (#1028: en selvstendig
 * registrering, med egen ID). Registreringene samme dag hos samme
 * medarbeider må kunne kombineres parvis etter katalogen (`combinationErrors`);
 * uten kombinasjoner er det høyst én. Høyst én per dato for statuser med
 * `uniquePerDay`, og høyst bemanningsbehovet for en annen bemannet oppgave
 * (`staffingCap`).
 */
export interface CalendarEntry {
  id: string;
  personId: string;
  date: IsoDate;
  statusId: string;
  /**
   * Klokkeslett som tilleggsinformasjon til kollegene. Utelatt = hele dagen.
   * Påvirker verken tilstedeværelsen eller vaktfordelingen.
   */
  time?: TimeRange;
  /** Kort, ikke-sensitiv planleggingsmerknad. Aldri fraværsgrunn eller helseopplysninger. */
  note?: string;
  /** Regelversjonen som gjaldt da oppføringen ble lagret (intern historikk, vises ikke). */
  ruleVersion: number;
  /** Låst: den automatiske fordelingen endrer den aldri (manuell avtale). */
  locked?: boolean;
  /**
   * Administrativt vaktfritak er innvilget (bare statuser med
   * `dutyExemption: 'administrative'`, som Borte). Ingen årsak registreres, og
   * bare roller som kan innvilge fritak, ser det; andre ser bare statusen.
   */
  exempt?: boolean;
  /**
   * Serverens vurdering for roller som ikke ser kvalifikasjonene: medarbeideren
   * er ikke kvalifisert for statusen denne dagen (`personal_kalender`, P7b).
   * Ellers utelatt; rollene som ser kvalifikasjonene, vurderer det selv.
   */
  unqualified?: true;
  /**
   * Forekomst av en gjentakende status (`personal.statusserier`, #701): serien
   * den hører til. En forekomst som endres for seg, løsrives og står uten.
   */
  series?: string;
  /**
   * En status en felles aktivitet gir (#828, docs/personal-aktiviteter.md
   * §12): forekomsten (`<rot>:<opprinnelig dato>`). Bare databasen setter
   * den; en endring av cellen overstyrer statusen og står uten.
   */
  activity?: string;
  /**
   * En egen registrering som overstyrer statusen fra en felles aktivitet
   * (#1106, §12.3): forekomsten den overstyrer (`<rot>:<opprinnelig dato>`).
   * Aktiviteten gir ikke statusen så lenge registreringen står. Bare
   * databasen setter den.
   */
  overrides?: string;
}

// ---------------------------------------------------------------------------
// Roller
// ---------------------------------------------------------------------------

/**
 * Rollene i policytabellen (`permissions.ts`, docs/personal.md §8.4):
 * kollega (`reader`), vaktplanansvarlig (`planner`), lokal administrator
 * (`localAdmin`, også systemarkitekt med lokal myndighet, B2) og
 * systemarkitekt uten lokal myndighet (`outsideArchitect`), som ikke har
 * innsyn. I OUSFAR avledes rollen på serveren fra medlemskapet og de lokale
 * rollene (P2b); tabellen her er fasiten kommandoene og testene bruker.
 */
export type Role = 'reader' | 'planner' | 'localAdmin' | 'outsideArchitect';

// ---------------------------------------------------------------------------
// Samlet tilstand
// ---------------------------------------------------------------------------

export interface Unit {
  id: string;
  name: string;
  /** Første måned (1–12) i arbeidsåret. */
  workYearStartMonth: number;
  /**
   * Fagmiljøets tidssone (IANA, f.eks. Europe/Oslo). «I dag» regnes i den,
   * også på serveren, så midnatt og sommertid følger fagmiljøet.
   */
  timeZone: string;
  /** Om helger og helligdager er skjult som standard i visningene. Bare visning. */
  hideWeekendsByDefault: boolean;
}

/** `no`: norske helligdager. `none`: ingen helligdager. */
export type HolidayCalendar = 'no' | 'none';

/**
 * Medarbeiderens individuelle vaktandel over tid: den relative
 * vaktbelastningen, uavhengig av stillingsprosent og av tilgjengeligheten i
 * kalenderen. Endringer kan bare gjelde fra i dag og fremover, så tidligere
 * forventet vaktbelastning ikke skrives om.
 */
export interface DutyShareSchedule {
  /** Ordinære vaktandeler i prosent, sortert etter dato; hver gjelder fra datoen til den neste. Før den første gjelder 100 %. */
  ordinary: { from: IsoDate; percent: number }[];
  /** Midlertidige perioder med en annen vaktandel, begge datoer med. Overlapper ikke hverandre. */
  temporary: DutySharePeriod[];
}

export interface DutySharePeriod {
  id: string;
  from: IsoDate;
  to: IsoDate;
  percent: number;
}

/** Medarbeiderlisten slik den gjaldt fra en dato. */
export interface PeopleSnapshot {
  effectiveFrom: IsoDate;
  people: Person[];
}

export interface PlannerState {
  unit: Unit;
  categories: StaffCategory[];
  people: Person[];
  /** Gjeldende regelsett. Brukes for i dag og fremover. */
  rules: RuleSet;
  /**
   * Alle tidligere regelversjoner i den rekkefølgen de ble lagret, også flere
   * fra samme dag. Ingen fjernes, slik at regelversjonen på en registrering
   * alltid kan slås opp. Dager før i dag vurderes etter den siste versjonen
   * med gyldighetsdato på eller før dagen.
   */
  ruleVersions: RuleSet[];
  /** Høyeste regelversjon som er tatt i bruk. Følger med gjennom angre. */
  ruleVersionSeq: number;
  /** Første dag gjeldende medarbeiderliste (kvalifikasjoner, mønstre, aktiv) gjelder for. */
  peopleFrom: IsoDate;
  /** Tidligere medarbeiderlister, eldst først. Brukes for dager før i dag. */
  peopleHistory: PeopleSnapshot[];
  /**
   * Kommende medarbeiderlister, eldst først, alle etter `peopleFrom`: når et
   * medlemskap eller en kvalifikasjon begynner eller slutter senere. Uten den
   * gjelder dagens liste for alle dager fremover.
   */
  peopleSchedule?: PeopleSnapshot[];
  entries: CalendarEntry[];
  /** Vaktandel per medarbeider-ID. Mangler en medarbeider, er vaktandelen 100 %. */
  dutyShares: Record<string, DutyShareSchedule>;
  /**
   * Vaktplanen er publisert til og med denne datoen. Den automatiske
   * fordelingen endrer publiserte vakter bare med uttrykkelig tillatelse.
   */
  publishedThrough?: IsoDate;
}
