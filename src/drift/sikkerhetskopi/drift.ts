/**
 * Innstillingene for kopiene i drift (tiltak 3, `docs/drift-gjenoppretting.md`,
 * «Kopiene i drift»), samlet ett sted. Ingen av dem er hemmelige; nøklene
 * ligger i GitHub-miljøet `backup`.
 */

/**
 * Bryteren for kopiering av produksjonen. Står den av, gjør jobben bare
 * kontrollen av lageret (`kontroll`) og ingenting med produksjonsdataene,
 * også om noen starter den med modus `kopi`. Slått på etter Peders ja, da
 * maskinen i Stockholm var prøvd uten produksjonsdata (8.12.2026;
 * `docs/sikkerhetskopi-personvern.md`).
 */
export const PRODUKSJONSKOPI_PA = true

/** Kopilageret: Backblaze B2 i EU, med S3-API-et. Avviker nøkkelens bøtte eller adresse, stopper jobben i stedet for å gjette. */
export const LAGER = {
  bucket: 'ousfar-backup',
  endepunkt: 'https://s3.eu-central-003.backblazeb2.com',
  region: 'eu-central-003',
} as const

/** Hvor lenge en kopi tas vare på og er låst (Governance), i døgn. */
export const OPPBEVARING_DOGN = 7

/** Objekter yngre enn dette ryddes aldri, uansett hva de er (en kopi som er under arbeid, en prøve). */
export const URORT_DOGN = 2

/** Den nyeste fullstendige kopien må være yngre enn dette, ellers er en kopi uteblitt. */
export const MAKS_ALDER_TIMER = 26

/** Prøvefilene fra kontrollen av lageret låses så lenge. */
export const PROVE_LAS_TIMER = 24

/** Mappene til kopiene i bøtta. Det som ligger utenfor dem, røres aldri av oppryddingen. */
export const PREFIKS = { kopier: 'kopier/', deler: 'deler/', prove: 'prove/' } as const

/**
 * Kopiene av kurateringsarkivet (`src/drift/kurateringsarkiv.ts`): en egen
 * mappe, atskilt fra de nattlige kopiene. Pakkene legges inn én gang og ryddes
 * aldri, for de er sikkerhetskopien av innhold databasen ikke har lenger.
 */
export const ARKIV = {
  prefiks: 'arkiv/',
  /** Hvor lenge en pakke er låst mot sletting (Governance). */
  lasDogn: 365,
  /** Så mange kurateringer i hver pakke, så en gjenoppretting henter få filer. */
  perPakke: 40,
  /** Så lenge får arkiveringen holde på om natten; resten tas neste natt. */
  maksMinutter: 40,
} as const

/**
 * Gratiskvotene kopiene skal holde seg innenfor (27.11.2026), og når det
 * varsles. 0 kr er målet, ikke en garanti: kvotene kan endres av
 * leverandørene.
 */
export const KVOTER = {
  /** Backblaze B2: 10 GB lagring uten kostnad. */
  lagerBytes: 10 * 1000 ** 3,
  /** Supabase gratisplan: 500 MB for alle databasene i prosjektet til sammen, regnet som snittet per døgn. */
  databaseBytes: 500 * 1000 ** 2,
  /** Supabase gratisplan: 5 GB trafikk ut i måneden, delt med appen. */
  trafikkBytesManed: 5 * 1000 ** 3,
  /** Supabase gratisplan: 1 GB i filområdet (Storage), der kurateringsarkivet ligger. */
  filomradeBytes: 1000 ** 3,
  /** Varsle når lageret eller filområdet har nådd denne andelen. */
  lagerVarsel: 0.7,
  /** Varsle når kopiene alene ville brukt denne andelen av trafikken i måneden, regnet fra snittet over `trafikkDogn` (`trafikkSnitt`). */
  trafikkVarsel: 0.3,
  /**
   * Døgnene trafikken regnes i snitt over. Én natt alene sier lite: en ny
   * FEST-utgave (om lag annenhver uke) skriver om hele legemiddeltabellene,
   * om lag 50 MB den natten (12.12.2026), mot 15–20 MB en vanlig natt.
   */
  trafikkDogn: 7,
  /**
   * Backblaze B2: kall uten kostnad per døgn (UTC) for hele kontoen, i
   * klassene med grense (lesing B og lister C; skriving A er gratis). Kontoen
   * har ikke betalingskort, så over grensen avvises kallene (`Kallgrense` i
   * `s3.ts`) til grensen nullstilles kl. 00 UTC (sett 8.12.2026).
   */
  kallDag: { B: 2500, C: 2500 },
  /**
   * Varsle når én kjøring alene har brukt denne andelen av døgnets kall i en
   * klasse: nattens kopi og tilsynet skal få plass samme døgn, med god margin
   * til en kjøring for hånd.
   */
  kallVarsel: 0.4,
} as const

/**
 * Nøkkelrettighetene kopijobben trenger i Backblaze, og de den aldri skal ha.
 * `bypassGovernance` ville latt den som har nøkkelen, slette låste kopier.
 * Nettsiden til Backblaze gir en nøkkel for én bøtte alltid også
 * `bypassGovernance`, `writeBucketRetentions` og `writeBuckets` (sett i den
 * første kontrollen 28.11.2026), så nøkkelen lages av nøkkelbyttet
 * (`nokkelbytte.ts`) med nøyaktig `ny`.
 */
const KREVES = ['listFiles', 'readFiles', 'writeFiles', 'deleteFiles', 'readFileRetentions', 'writeFileRetentions', 'readBucketRetentions'] as const

export const RETTIGHETER = {
  kreves: KREVES,
  /** Det nøkkelbyttet ber Backblaze om: det som kreves, og å finne og lese bøtta. */
  ny: [...KREVES, 'listBuckets', 'readBuckets'],
  /** Med en av disse stopper jobben: nøkkelen kan da slette låste kopier, endre låsen eller bøtta, eller lage nye nøkler. */
  forbudt: ['bypassGovernance', 'writeBucketRetentions', 'writeKeys', 'deleteKeys', 'deleteBuckets', 'writeBuckets'],
} as const

/**
 * Nøkkelbyttet (`.github/workflows/lagernokkel.yml`): GitHub-miljøet med
 * hemmelighetene, navnet de nye nøklene får i Backblaze, og de midlertidige
 * hemmelighetene byttet bruker og som ryddesteget sletter etterpå.
 *
 * Nøkkelen til lageret ligger som ett par, `keyID:nøkkel`, i én hemmelighet
 * (`par`), så ID og nøkkel alltid byttes samlet. `gamle` er de to
 * hemmelighetene paret erstatter; de leses fortsatt når paret mangler
 * (en nøkkel laget for hånd ved en gjenoppretting), og slettes etter et bytte.
 */
export const NOKKELBYTTE = {
  miljo: 'backup',
  navnPrefiks: 'ousfar-kopijobben-',
  hemmeligheter: { par: 'B2_LAGERNOKKEL', gamle: { id: 'B2_KEY_ID', nokkel: 'B2_APPLICATION_KEY' } },
  midlertidige: { id: 'B2_OPPSETT_ID', nokkel: 'B2_OPPSETT_NOKKEL', github: 'KOPI_GITHUB_TOKEN' },
} as const

/**
 * Hvor kopien av produksjonen lages før den krypteres: en egen, midlertidig
 * maskin hos Vercel i Stockholm (Vercel Sandbox), samme region som databasen
 * og innenfor databehandleravtalen med Vercel (`docs/databehandlere.md`).
 * GitHub-jobben ber bare appens endepunkt starte maskinen og leser den trygge
 * loggen; ingen data passerer GitHub (`docs/sikkerhetskopi-personvern.md`).
 *
 * Maskinen henter koden fra den samme commiten på `main` som jobben kjører,
 * og slettes når kopien er ferdig, senest etter `maksMinutter`.
 */
export const KJOREMILJO = {
  adresse: 'https://nanomol.no/api/sikkerhetskopi',
  arbeidsflyt: '.github/workflows/sikkerhetskopi.yml',
  /** GitHub-miljøet hemmelighetene ligger i; tokenet må være utstedt for en jobb i det. */
  miljo: 'backup',
  region: 'arn1',
  /** Vercels Ubuntu-bilde med Node 22 (samme hovedversjon som jobbene i GitHub), oppdatert hver natt. */
  bilde: 'vcr.vercel.com/vercel/sandbox/node:22',
  repo: 'https://github.com/peohol/nanomol.git',
  /** Hovedversjonen til Postgres i produksjonen; `pg_dump` må være den samme (eller nyere). */
  postgres: 17,
  /** 2 vCPU og 4 GB minne. */
  vcpuer: 2,
  maksMinutter: 85,
  /** Hvor ofte GitHub-jobben spør etter loggen og resultatet, i sekunder. */
  sporIntervallSekunder: 20,
  /** Prefikset maskinene får i navnet, etterfulgt av GitHub-kjøringen. */
  navnPrefiks: 'sikkerhetskopi-',
  /** Skriptet som gjør oppsettet og kopien på maskinen. */
  skript: 'scripts/sikkerhetskopi-stockholm.sh',
  /**
   * Filene på maskinen: hemmelighetene (leses og slettes av kopijobben), loggen,
   * utgangskoden og referansen. Referansen (en ren Supabase, uten data) bygges i
   * GitHub-jobben, som har Docker, og sendes med (`referanse.ts`).
   */
  filer: {
    hemmeligheter: '/tmp/kopi-hemmeligheter.json',
    logg: '/tmp/kopi.logg',
    /** Skriptets utgangskode, skrevet når det er ferdig (Vercel gir den ikke for kommandoer i bakgrunnen). */
    utgang: '/tmp/kopi.utgang',
    referanse: '/tmp/kopi-referanse.json',
  },
  /** Største forespørsel Vercel tar imot er 4,5 MB; referansen må få plass. */
  maksForesporselBytes: 4 * 1024 * 1024,
  /**
   * Jobbene maskinen kan kjøre: nattens kopi, eller kontrollen av lageret
   * (ingen produksjonsdata), som prøver maskinen (modus `stockholm`).
   */
  jobber: ['natt', 'kontroll'],
  /** Det eneste jobben sender med til maskinen; alt annet i forespørselen avvises. */
  hemmeligheter: ['B2_LAGERNOKKEL', 'B2_KEY_ID', 'B2_APPLICATION_KEY', 'KOPI_SIGNERINGSNOKKEL', 'KOPI_MOTTAKERE', 'SUPABASE_ACCESS_TOKEN'],
} as const

/** Miljøvariabelen kopijobben på maskinen i Stockholm får; uten den tar `natt` aldri en kopi av produksjonen selv. */
export const I_STOCKHOLM = 'KOPI_KJOREMILJO'
