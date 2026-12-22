# Personalkalenderen i databasen

Hvordan personalkalenderen er bygd i databasen: skjemaet `personal`, rollene,
det versjonerte oppsettet, medarbeiderne, kalenderen, vaktplankladden,
påminnelsene, gjentakelsene, de felles aktivitetene og Sandkasse. Rammen,
rollene og kravene står i [personal.md](personal.md) §8.3–8.7 og
[personal-aktiviteter.md](personal-aktiviteter.md) §9; her står hvordan de er
oppfylt, og hvilke tester som viser det. Domenekoden er
`supabase/functions/_delt/personal/`, og databasen holder de samme reglene
som den.

Migrasjonene, i den rekkefølgen trinnene i personal.md §8.11 la dem til:

| Trinn | Migrasjoner | Innhold |
| --- | --- | --- |
| P2b ([#616](https://github.com/peohol/nanomol/issues/616)) | `*_personal_grunnmur.sql`, `*_personal_utproving.sql`, `*_personal_kalender.sql` | Funksjonen, rollene og vaktplanansvarlige, oppsettet, medarbeiderne og kvalifikasjonene, Sandkasse; oppføringene med invariantene, kommandoene, lesemodellen for fritak, endringsloggen og samtidigheten |
| P2c ([#620](https://github.com/peohol/nanomol/issues/620)) | `*_personal_medarbeidere.sql`, `*_personal_ny_medarbeider.sql` | Medarbeiderne 1:1 med medlemmene, innstillingene (kvalifikasjonene og vaktandelen) og «Vis som» (personal.md §7.4) |
| P3 ([#631](https://github.com/peohol/nanomol/issues/631)) | `*_personal_egne_statuser.sql` | Kollegaens egne statuser (`editOwnStatus`), den samlede kontrollen av en endring og dørklokken for sanntid |
| P4 ([#633](https://github.com/peohol/nanomol/issues/633), [#643](https://github.com/peohol/nanomol/issues/643)) | `*_personal_vaktplan.sql`, `*_personal_kalender_med_kladd.sql`, `*_personal_fordeling.sql`, `*_personal_fordelingsgrunnlag_tilgang.sql`, `*_personal_regelvirkning.sql` | Publisert omfang, vaktplankladden, publiseringen, den trygge tilbaketrekkingen, låsen og det automatiske forslaget («Vaktplankladden» under); virkningen av regelendringer før lagring (P4e). Appen bruker kommandoene, og databasen kontrollerer alt på nytt ved hvert kall |
| P6 ([#640](https://github.com/peohol/nanomol/issues/640)) | `*_personal_paaminnelser.sql` | Påminnelser og endringsvarsel |
| #701 | `*_personal_gjentakelse*.sql`, `*_personal_statusserier.sql`, `*_personal_aktiviteter.sql` m.fl. | Gjentakelsene, gjentakende statuser og felles aktiviteter (egne avsnitt under) |
| #843 | `*_personal_fravaersperioder.sql` | Fraværsperiodene i oppsettet, omgjøringen av det som i praksis er perioder, og forløpene («Fraværsperioder og forløp» under) |
| #849 | `*_personal_periodestatuser.sql` | Opplæring og Forskning som perioder, omgjøringen også før i dag, og forløpene over tomme fridager («Fraværsperioder og forløp» under) |
| #860 ([#861](https://github.com/peohol/nanomol/issues/861), [#862](https://github.com/peohol/nanomol/issues/862), [#865](https://github.com/peohol/nanomol/issues/865)) | `*_personal_generelle_perioder.sql`, `*_personal_endre_perioder.sql`, `*_personal_konsolider_perioder.sql` | Den felles periodemodellen: ubestemt tid i oppsettet, normaliseringen i alle skrivestiene og forløpene med opplysningene; periodeendringen i én transaksjon med bekreftet overtakelse; konsolideringen av eksisterende data med tapskontroll («Den felles periodemodellen», «Periodeendringen» og «Konsolideringen av eksisterende data» under) |
| #897 ([#900](https://github.com/peohol/nanomol/issues/900)) | `*_personal_perioder_som_en_status.sql` | En annen status for hele perioden og flere periodeendringer i én transaksjon («Perioden som én status» under) |
| [#925](https://github.com/peohol/nanomol/issues/925) | `*_personal_sidetilgang.sql` | Hvilke handlinger rollen har, for menyen («Lesemodellen» under) |
| [#993](https://github.com/peohol/nanomol/issues/993) | `*_personal_kalenderabonnement.sql`, `*_personal_kalenderabonnement_utproving.sql` | Kalenderabonnementet: funksjonen uten godkjenning, abonnementene med bare hashen av nøkkelen, og hentingen for serveren («Kalenderabonnementet» under) |
| [#993](https://github.com/peohol/nanomol/issues/993) | `*_personal_kalenderabonnement_aktivering.sql` | Godkjenningen og bryteren `på` for kalenderabonnementet i OUS Klinisk farmakologi, Peders ja 16.12.2026 (bare i produksjonen) |

Senere migrasjoner med `personal` i navnet retter eller utvider disse og sier
selv øverst hva de gjør; de som endrer reglene, er omtalt i avsnittet de
hører til, og pilotens migrasjoner står i
[personal-pilot.md](personal-pilot.md) §2.

## Skjerming og tilgang

Alt ligger i skjemaet `personal`, som nettleseren ikke har noen rettigheter
til: ingen tabeller, ingen funksjoner, og ingen nye funksjoner får det av seg
selv (`alter default privileges`). Nettleseren når kalenderen bare gjennom
funksjonene `public.personal_*`, som alle er `security definer` og går
gjennom én port:

```
personal.krev_tilgang(fagmiljø, handling)
  → intern.krev_funksjon('personal', fagmiljø)   aktivt eget medlemskap, ellers 42501
                                                 funksjonen tilgjengelig, ellers P0002 «Finnes ikke.»
  → personal.rolle(fagmiljø, innlogget)          rollen i kalenderen
  → personal.kan(rolle, handling)                ellers 42501
```

- **K-SKJ-1, K-SKJ-3.** Uten funksjonen i fagmiljøet svarer alle
  funksjonene `P0002 «Finnes ikke.»`, det samme som for et fagmiljø som ikke
  finnes. Med `utprøving` har bare systemarkitekter med eget aktivt
  medlemskap funksjonen (#598). Katalogvakten (kategorien `personal` i
  `src/__tests__/data/funksjonskontroller.ts`) krever porten i hver funksjon.
- **K-SKJ-5, K-TIL-1.** Rollen bygger bare på eget medlemskap og lokal
  administrasjon uten systemarkitektunntak (`intern.administrerte_fagmiljoer`,
  #572). Systemarkitektrollen og den gamle adminrollen gir ingenting; en
  systemarkitekt som er vanlig medlem, er kollega.
- **K-SKJ-6, K-SKJ-10.** Funksjonen `personal` er ført inn i
  `public.funksjoner` **uten noen godkjenning**. Databasen nekter derfor
  `utprøving` og `på` i alle fagmiljøer som ikke er testmiljøer. Godkjenningen
  for ett bestemt fagmiljø gis bare med en egen migrasjon fra Personal etter
  Peders ja og avklaringen i personal.md §3.4; deretter slår en systemarkitekt
  den på i appen uten kodeendring.
- **Samtidige tilgangsendringer.** Kommandoene som endrer noe går gjennom
  `personal.krev_skrivetilgang`, som tar den felles tilgangslåsen delt før
  porten (som direktemeldingene). Utpekingen av vaktplanansvarlige endrer selv
  tilgang, tar låsen eksklusivt (`intern.las_tilgang`) og kontrollerer rollen
  på nytt etter den. En kommando som kjøres mens noen avslutter medlemskapet
  eller fjerner rollen til den som handler, venter derfor på endringen og
  avvises etterpå.
- **Bare i `read committed`.** Alt som endrer kalenderen eller oppsettet,
  krever `read committed`, som data-API-et bruker for hver forespørsel
  (`personal.krev_ferske_data`, `25001` ellers). Kontrollene etter en lås ser
  da det siste som er lagret, også det en annen transaksjon lagret mens denne
  ventet. I `repeatable read` ville de sett tilstanden fra før ventingen, så
  der stoppes endringen, som tilgangsendringene (`intern.las_tilgang`).
- **Kontosletting.** En konto kan slettes som før (`docs/brukere.md`), også
  når den har lagret oppsettet, utpekt og avsluttet vaktplanansvarlige, endret
  kalenderen eller gitt fritak, og også når den er eller har vært
  medarbeider (B9, `docs/personal-pilot.md` §1.3,
  `*_personal_kontosletting.sql`). Da nuller `personal.medarbeidere.bruker_id`
  (`on delete set null`), og utløseren `medarbeidere_frakoblet` avslutter
  perioden samme dag med `personal.avslutt_medarbeider`, som også brukes ved
  et avsluttet medlemskap: registreringene etter i dag slettes og
  kvalifikasjonene avsluttes. Vaktandelene etter i dag fjernes også, selv om
  medlemskapet var avsluttet fra før. Før profilen slettes, tar
  `personal.bevar_stillinger` (utløser på `public.profiles`) vare på
  stillingen i medarbeiderens medlemsperioder i fagmiljøet, til og med i dag
  og ikke i opphold, i `personal.tidligere_stillinger`; en stilling som
  senere fjernes fra lista, huskes da i `intern.fjernede_stillinger` som for
  stillingshistorikken. Det trengs fordi kaskaden sletter
  stillingshistorikken; `personal.forslagsgrunnlag` og `personal_grunnlag`
  bruker den, så fordelingen og vaktbelastningen for kollegene står uendret.
  Lagrede forslag har medarbeiderne som henvisninger (`{{person:<id>}}`,
  `personRef`), ikke navn. Raden står uten konto og uten syntetisk navn og
  vises som «Tidligere medarbeider» (`personal.medarbeidernavn`); en slik rad
  kan ikke legges inn, og kontoen kan ikke fjernes fra en medarbeider på
  noen annen måte (`42501`). Syntetiske medarbeidere kjennes på det
  syntetiske navnet. Fremmednøklene nuller dessuten `lagret_av`,
  `tildelt_av`, `avsluttet_av`, `endret_av` og `aktor` i endringsloggen, og de
  uforanderlige radene slipper bare den endringen gjennom
  (`personal.bare_kontosletting`: bare de feltene, bare til tomt, og bare når
  kontoen ikke finnes lenger). Alt annet står fast som før.

### Rollene

`personal.rolle(fagmiljø, bruker)` gir rollen når funksjonen er tilgjengelig
for brukeren der, ellers ingenting:

| Rolle | Hvem (personal.md §8.4) |
| --- | --- |
| `localAdmin` | Lokal administrator i fagmiljøet (også B2: systemarkitekt som selv er medlem og lokal administrator) |
| `planner` | Vaktplanansvarlig, utpekt av lokal administrator |
| `reader` | Andre aktive medlemmer |

Handlingene per rolle står i `personal.kan(rolle, handling)`, med de samme
navnene og den samme tabellen som `MATRIX` i `permissions.ts`; en test holder
dem like. Ny handling i P2b: `managePlanners` (B3), bare for `localAdmin`.
Ny handling i P3: `editOwnStatus` (K-TIL-6), for alle rollene.

### Vaktplanansvarlige (K-TIL-5)

`personal.vaktplanansvarlige` har én rad per utpeking med fra, til, hvem som
utpekte og hvem som avsluttet. Flere kan ha rollen samtidig. Rollen gjelder
bare så lenge medlemskapet som fantes da personen ble utpekt, er aktivt: den
som går ut og blir medlem igjen, er kollega til hen utpekes på nytt.

`public.personal_sett_vaktplanansvarlig(fagmiljø, bruker, ansvarlig)` krever
`managePlanners`, og den utpekte må være eget aktivt medlem. Kallet er
idempotent. Hver utpeking og avslutning føres i `public.tilgangslogg` med
begrunnelsen «Personal: …».

## Oppsettet (K-KON-3, K-KON-4)

`personal.oppsett` har fagmiljøets oppsett i versjoner: `regler` er `RuleSet`
uten `version` og `effectiveFrom` (statuskatalogen, visningsgruppene,
bemanningsbehovene med rollevekter og belastning, arbeidskalenderen og
vaktfordelingen), og kolonnene er enheten (`Unit`: tidssone, arbeidsåret og
helgefilteret).

- **Bare nye versjoner.** Ingen versjon endres eller fjernes, og hver ny
  følger rett etter den forrige (`personal.kontroller_oppsett`). En ny
  versjon tar låsen for fagmiljøets oppsett eksklusivt (`personal.las_oppsett`);
  det som leser reglene for å endre noe, tar den delt. En status kan derfor
  ikke fjernes samtidig som den tas i bruk: den som kommer sist, venter og ser
  den andres endring.
- **Gjelder fra dagen den lagres**, i fagmiljøets tidssone.
  `personal.oppsett_for(fagmiljø, dato)` gir versjonen som gjaldt en dato, så
  tidligere dager vurderes etter reglene som gjaldt da.
- **Lesefunksjonene slår opp oppsettet én gang per kall** (#1112).
  `personal.oppsettspenn(fagmiljø)` gir hver versjon som gjelder for minst én
  dato, med datoene den gjelder (`fra` til, men ikke med, `til`), reglene og
  statusene som kan stå flere ganger samme dag; spennene følger
  `oppsett_for` dato for dato (`lesesti.db.test.ts`). `personal_forlop` og
  `personal_kalender` slår opp i spennene i stedet for å hente oppsettet for
  hver rad, og `personal_kalender` regner kvalifikasjonskravet én gang per
  versjon (`personal.krever_kvalifikasjon(regler)`) og ikke i det hele tatt
  for roller med innsyn. Hjelperne som kalles per rad (`oppsett_for`,
  `regler_for`, `helligdag`, `arbeidskalender`, `dagtype`, `er_brodag`,
  `kvalifisert`, `krever_kvalifikasjon`, `oppforing_json`), er skrevet i
  PL/pgSQL, så planen gjenbrukes mellom radene (`supabase/AGENTS.md`).
  `personal.oppforing_json(rad, med_fritak, med_serie)` tar imot svaret på om
  gjentakelsene er på for brukeren, så det slås opp én gang per kall;
  varianten med to argumenter slår opp selv og brukes der én rad leses.
- **Serveren validerer.** `personal.oppsettfeil(regler)` gir de samme
  meldingene som `validateRules` i `commands.ts`, og en sjekk i tabellen
  stopper et ugyldig oppsett også utenom kommandoen. I tillegg avvises det
  TypeScript-typene ellers sikrer: ukjente felt, feil typer, ID-er som ikke
  er små bokstaver og bindestrek, for lange tekster og for mange elementer,
  og tekst som ligner et fødselsnummer.
- **Fast bemanning** (P7c, migrasjonen
  `20261201160000_personal_fast_bemanning.sql`): det valgfrie feltet
  `fixedStaffing` (sannhetsverdi) i `regler` sier at bemanningsbehovene er et
  fast fagmiljøoppsett, så fanen Regler ikke viser redigeringen av dem. Det
  endrer ingen validering eller tilgang. Migrasjonen gir Sandkasse en ny
  versjon fra i dag med flagget og pilotens bemanning (Vakt 1 og Vakt 2, én
  hver mandag–fredag, ikke helligdager), med rollevektene og belastningen som
  sto, og endrer ingen registrering.
- **Konsekvensen før lagring** regnes i appen med `ruleImpact` fra
  domenekoden, i fanen Regler (P4e, `src/personal/regler/`); databasen gir
  grunnlaget, og avgjør at det som lagres, er det virkningen ble vist for
  (migrasjonen `20261130001000_personal_regelvirkning.sql`):
  - `personal.virkningsstempel(fagmiljø)` er et stempel for dagen i
    fagmiljøets tidssone, den gjeldende versjonen og dørklokkens rader for
    grunnlaget, kladden og månedene fra denne måneden, også fritaksradene.
    Alt som endrer kalenderen, medarbeiderne, kvalifikasjonene, fritaket,
    kladden eller oppsettet, ringer en av dem i samme transaksjon.
  - `public.personal_virkningsgrunnlag(fagmiljø)` krever `editRules` og gir
    `{i_dag, siste, stempel}`: dagen, den siste datoen fra i dag med en
    registrering i den operative kalenderen (uten kladden) eller null, og
    stempelet. Fanen leser det før og etter grunnlaget, kladden og kalenderen
    fra i dag til den siste datoen, minst 365 dager, i tidsrom på høyst 400
    dager (`public.personal_kalender`), og leser alt på nytt (høyst tre
    ganger) når stempelet er endret imens.
  - `public.personal_lagre_regler(fagmiljø, {enhet, regler}, forventet_versjon,
    forventet_stempel)` lagrer som `personal_lagre_oppsett` under. Den tar
    låsen for oppsettet eksklusivt før stempelet leses, så en endring i
    kalenderen (som tar den delt) enten er med i stempelet eller venter til
    lagringen er ferdig. En annen versjon gir `PT409`; et annet stempel gir
    `PT412`, og fanen viser den nye virkningen før noe kan lagres. Prøvd på
    ekte Postgres 17 med to forbindelser (`personal-tilgang.samtidighet.test.ts`).
  - Dialogen regner virkningen ut på nytt når dørklokken ringer for
    fagmiljøet, når siden har hentet grunnlaget på nytt og ved ny dag. Mens
    den regnes ut, og når hentingen eller lagringen avvises, vises ingen
    virkning og ingenting kan lagres; avviser databasen tilgangen (`42501`,
    `P0002`), hentes siden på nytt.

- **Vaktvalget** (#878, personal.md §6.3, migrasjonen
  `20261210130000_personal_mote_vaktvalg.sql`): en status kan ha
  `acceptsDuties` (vaktene den automatiske fordelingen kan legge over den;
  tom liste er svaret «Nei») og `variantOf` (et annet svar på vaktvalget til
  statusen med den ID-en). Hvert svar er en egen status, så kalenderen,
  kladden, gjentakelsene, periodene og endringsloggen er uendret, uten nye
  kolonner. Valideringen krever at vaktene finnes, at en status som bemannes
  eller gir vaktfritak, ikke godtar vakter, at en variant ser ut som
  statusen den er en variant av (navn, gruppe, ikon, tone og egenskapene),
  og at ingen to svar godtar de samme vaktene; navnet til en variant teller
  ikke som et nytt navn. Migrasjonen gir hvert fagmiljø der Vakt 1 og Vakt 2
  bemannes, en ny versjon fra i dag med Møte og de to variantene sist i
  katalogen, som `DEFAULT_STATUSES`, og endrer ingen registrering.

- **Fordelingsmåten** (#1026, personal.md §6.4, migrasjonen
  `20261217123000_personal_oppgavefordeling.sql`): et bemanningsbehov kan ha
  `"kind": "task"` (lettere oppgave, som Referent) i stedet for vakt
  (standard, uten feltet). Valideringen krever at `kind` er `duty` eller
  `task`, at en lettere oppgave ikke har rollevekter, og at vaktvalget bare
  godtar vakter. Ellers behandles en lettere oppgave som en vakt i
  databasen (`personal.fordeles`, kladden, publiseringen, udekket); bare
  fordelingsmotoren og oversiktene skiller dem. Migrasjonen
  `20261217123100_personal_pilot_referent.sql` (bare i produksjonen) gir OUS
  Klinisk farmakologi og Sandkasse en ny versjon fra 17.12.2026 der Referent
  krever kvalifikasjon og fordeles hver torsdag, og gir kvalifikasjonen til
  dem som har hatt eller har referentoppgaver det siste året (i Sandkasse
  alle aktive). Ingen registrering endres.

- **Kombinasjonene** (#1028, personal.md §6.5, migrasjonen
  `20261217210000_personal_flere_statuser_grunnlag.sql`): en status kan ha
  `combinesWith` (hovedstatusene den kan stå sammen med samme dag) og
  `repeatable` (kan stå flere ganger samme dag), og regelsettet
  `displayPriority` (hovedstatusene i visningsrekkefølgen; de andre etter, i
  katalogens rekkefølge). Valideringen krever at listene er symmetriske og
  bare viser til andre hovedstatuser som finnes, at to statuser som bemannes,
  ikke kombineres og ikke står flere ganger, at et vaktvalg bare godtar vakter
  statusen kan kombineres med, og at en variant av vaktvalget har
  hovedstatusens kombinasjoner. OUS Klinisk farmakologi og Sandkasse har dem
  fra `20261217235000_personal_pilot_flere_statuser.sql` (`withMultipleStatuses`
  i `catalog.ts`), som også gir Undervisning vaktvalget (`undervisning-vakt2`,
  `undervisning-vakt`).

`public.personal_lagre_oppsett(fagmiljø, {enhet, regler}, forventet_versjon)`
krever `editRules`. Har noen lagret imens, avvises den med `PT409`. En status
som er i bruk, kan ikke fjernes (gjøres inaktiv i stedet), som
`removedStatusErrors`.

## Medarbeiderne (K-MED-4, K-SKJ-9)

`personal.medarbeidere` har enten en konto (`bruker_id`, ordinær drift fra
P2c) eller et syntetisk navn og en stilling (testmiljø), aldri begge.

- **Syntetiske bare i et testmiljø, og et testmiljø bare med syntetiske.**
  Databasen avviser begge brudd: en medarbeider av feil slag
  (`personal.kontroller_medarbeider`), og å fjerne testmerkingen mens det
  finnes syntetiske medarbeidere, eller å sette den mens det finnes
  virkelige (`personal.kontroller_testmiljo`). Fagmiljøet og slaget kan ikke
  endres, så ingenting overføres fra et testmiljø til et virkelig fagmiljø.
- **Kvalifikasjonene** (`personal.kvalifikasjoner`) har gyldighetsdatoer uten
  overlapp per medarbeider og status. Kontrollen låser medarbeideren og kjøres
  etter låsen i `read committed`, så to samtidige endringer prøves etter
  hverandre og den andre ser den første. Bare planleggerne ser dem i
  lesemodellen.
- **En konto som slettes,** kobles fra medarbeideren, og perioden avsluttes
  samme dag; historikken står som «Tidligere medarbeider» (B9).

### Statusenes roller (A1-03, #1114)

Hva en status *er* i kalenderen, regnes ett sted: `statusrolle(regler, id)` i
`supabase/functions/_delt/personal/catalog.ts`, ut fra statusdefinisjonen og
bemanningsbehovene i samme regelsett (gjerne `rulesForDate` for datoen).
Ingen flate har sin egen liste over «vakter».

| Felt | Betyr | Brukes av |
| --- | --- | --- |
| `rolle` | `vakt` (bemanningsbehov av arten vakt), `oppgave` (lettere oppgave, §6.4), `uthevet` eller `vanlig` | fordelingen, frie dager, kladden |
| `fordeles` | har et bemanningsbehov med minst én plass (`personal.fordeles`) | `fordelteBehov`, «Udekket» |
| `vakt` | fordeles som vakt | kalenderabonnementet (ICS), vaktvalget |
| `fremhevet` / `paaminnes` | uthevet / uthevet og aktiv | dagsplanen og agendaen / påminnelsene |
| `plass` | tar en plass den dagen (bemanningsbehov eller én per dag) | perioder, ferie, kombinasjoner, kladd |
| `enkeltvis` | kan ikke gjentas (`personal.kan_gjentas` sier det motsatte) | gjentakelser |

Rollen følger regelsettet: samme status kan ha en annen rolle i en tidligere
versjon av oppsettet, og den som vurderer en dato, slår opp rollen i reglene
for datoen. `statusrolle.test.ts` låser rollene for oppsettene som finnes
(fasiten i `statusroller.ts`), og `paritet.db.test.ts` holder `fordeles`,
oppgave og gjentakelse like i TypeScript og SQL.

Det samme gjelder «i dag» og fridagene: en funksjon som tar `today`, sender den
videre til `entriesAt`/`entryAt`/`hasStatusAt`, så rekkefølgen av statusene en
tidligere dag ikke avhenger av klokka (`lesesti.test.ts`), og «er dette en
fridag» er `isWorkday` i `people.ts` (som `personal.dagtype`), også for
helgefilteret i kalenderen og perioder som flyttes med fridagene skjult.

### 1:1 med medlemmene (P2c: K-MED-1, K-MED-3, K-MED-5, B13)

Utenfor et testmiljø er medarbeiderne nøyaktig fagmiljøets aktive medlemmer
fra den dagen funksjonen første gang tas i bruk der
(`personal.knytter_medlemmer`). Ingen legger dem inn: utløsere på
`public.medlemskap`, `public.funksjonsbrytere` og `public.fagmiljoer` kjører
`personal.synk_medarbeider` i transaksjonen som endrer medlemskapet, bryteren
eller testmerkingen.

- **Periodene** (`personal.medarbeiderperioder`) sier hvilke dager
  medarbeideren er med: fra dagen medlemskapet blir aktivt, til og med dagen
  det avsluttes. Et nytt medlemskap samme dag gjenåpner perioden; senere gir
  det en ny. Ved gjenåpningen slutter kvalifikasjonene som avslutningen
  stengte, dagen før, og valget av vakter nullstilles, så medarbeideren er
  «ny» uten vakter til de er valgt på nytt (#1157). Perioder kan ikke slettes, begynne bakover i tid, endres bakover
  eller overlappe, og syntetiske medarbeidere har ingen (de bruker aktiv fra
  og til). `personal.aktiv_paa(medarbeider, dag)` er det kalenderen spør.
- **Avsluttet medlemskap** stopper den fremtidige planleggingen fra dagen
  etter: registreringene etter dagen fjernes (og står i kalenderens logg, så
  dekningen viser hullet), kvalifikasjonene avsluttes, så et nytt medlemskap
  senere begynner uten, og ingen ny registrering eller ny status kan legges
  på en dag utenfor periodene, heller ikke rett i tabellen. Alt til og med
  dagen står. Tilgangen stopper samme dag (rollen krever aktivt medlemskap).
  `public.personal_fjernes_ved_avslutning(fagmiljø, bruker)`
  ([#1157](https://github.com/peohol/nanomol/issues/1157),
  `*_personal_bekreftelse_ved_fjerning.sql`) er oppslaget
  medlemsadministrasjonen viser før avslutningen: `{fjernes, kvalifikasjoner,
  tekst}`, der `fjernes` er tallene fra `personal.planlagt` for alle dagene
  etter i dag (publiserte vakter, publiserte oppgaver, godkjente feriedager,
  andre registreringer og vakter i kladden; statuser fra felles aktiviteter
  telles ikke), `kvalifikasjoner` antallet vakter medarbeideren kan ta, og
  `tekst` setningene som kan vises (null når ingenting fjernes; `fjernes` er
  null når brukeren ikke er en medarbeider som er med). Den krever den lokale
  administratoren i kalenderen (`managePlanners`) og at hen kan avslutte
  medlemskapet (`intern.krev_medlemskapsmyndighet`); uten kalenderen i
  fagmiljøet finnes den ikke (`P0002`). Oppslaget endrer ingenting, og
  avslutningen krever ingen bekreftelse i databasen.
- **Tilknytningen** (`personal.tilknyttede_fagmiljoer`) føres første gang
  funksjonen tas i bruk i et fagmiljø som ikke er testmiljø, og kan ikke
  endres eller fjernes. Fra da følges medlemskapene hele tiden
  (`personal.folger_medlemmer`), også mens funksjonen står av, så periodene
  er de faktiske når den slås på igjen, og ingen kan registreres på en dag der
  medlemskapet var avsluttet. Et fagmiljø der funksjonen aldri har vært i
  bruk, får ingen medarbeidere og ingen rader.
- **Navnet og stillingen** leses fra profilen hver gang, og stillingene er
  appens stillinger (K-MED-5). Stillingen per dag leses med
  `intern.stillingsperioder` eller `intern.stilling_pa_dag` fra Dev
  ([#602](https://github.com/peohol/nanomol/issues/602), `docs/stillinger.md`,
  «Stilling per dag»).
- **Til B14** gir `personal.stilling_styrer_vakter(bruker)` fagmiljøene der
  brukerens stilling styrer vaktene; `intern.stillingsavslag` krever lokal
  administrativ myndighet i hvert av dem (`docs/stillinger.md`). Det gjelder
  bare der funksjonen står på `på`, ikke under `utprøving`
  (`*_personal_stilling_bare_paa.sql`, #690): i den skjermede piloten kan en
  vanlig ansatt endre sin egen stilling som før, så hen ikke merker noe
  (K-SKJ-2). Medlemmene knyttes likevel til kalenderen fra `utprøving`.
- `personal.innstillingslogg` fører hver endring av medlemskapet,
  kvalifikasjonene og vaktandelen, med hvem, når, før og etter. Loggen kan
  ikke endres.

### Innstillingene (P2c: K-MED-2, §6.2)

Hver medarbeider har en `revisjon` som klienten sender med; har noen endret
innstillingene imens, avvises endringen med `PT409`. En medarbeider som ikke
lenger er med etter i dag, kan ikke endres («… er ikke lenger medarbeider.»).

- `public.personal_sett_kvalifikasjoner(fagmiljø, medarbeider, statuser,
  revisjon)` krever `editPeople`. `statuser` er hele lista som skal gjelde:
  en ny kvalifikasjon gjelder fra i dag, en som fjernes, til og med i går.
  Bare oppgaver som krever kvalifikasjon og er aktive i dagens oppsett, kan
  legges til.
- `public.personal_lagre_vaktandel(fagmiljø, medarbeider, vaktandel,
  revisjon)` krever `editDutyShare` og lagrer hele planen
  (`DutyShareSchedule`). `personal.vaktandelfeil` gir de samme meldingene som
  `validateDutySchedule`, og `personal.vaktandel_endrer_fortid` det samme
  svaret som `changesPast`; begge håndheves også rett i tabellen
  (`personal.vaktandeler`).
- **Oppstartsdato** ([#1067](https://github.com/peohol/nanomol/issues/1067),
  `*_personal_oppstart.sql`): `public.personal_sett_oppstart(fagmiljø,
  medarbeider, oppstart, revisjon)` krever `editPeople` (lokal administrator
  og vaktplanansvarlige) og setter, flytter eller fjerner (tom) den første
  arbeidsdagen for en som er lagt til før hen begynner. Fra #1157 har den
  også parameteren `bekreftet` (standard tom): fjerner datoen noe, avvises
  lagringen med `PT428` til tallene over det som fjernes, sendes tilbake
  uendret. Meldingen har oppramsingen (`personal.oppramsing`, for eksempel
  «Første arbeidsdag 11.01.2027 fjerner 1 publisert vakt og 3 godkjente
  feriedager fra kalenderen til …»), og detaljene tallene (`{"fjernes":
  {vakter, oppgaver, feriedager, andre, kladdvakter}}` fra
  `personal.planlagt`). Er kalenderen endret siden, stemmer ikke tallene, og
  lagringen avvises på nytt med de nye. Uten noe å fjerne lagres datoen uten
  bekreftelse; statuser fra felles aktiviteter telles ikke, for de kommer
  tilbake når dagene blir med igjen. En forrige utgave av appen sender ingen
  bekreftelse og får meldingen som en feil.
  Datoen står på medlemsperioden (`personal.medarbeiderperioder.oppstart`,
  for en syntetisk medarbeider `personal.medarbeidere.oppstart`), så hver
  periode har sitt eget vindu fra periodens første dag til dagen før
  oppstartsdatoen der medarbeideren ikke er med: `personal.aktiv_paa` er usann der, så
  fordelingen, dekningen, bemanningen, ferien og kontrollen av nye
  registreringer følger uten egne regler, og `personal.perioder_json` gir
  periodene uten vinduet, med `lagtTil` (periodens første dag) på en periode
  med oppstartsdato (appen viser «Ikke begynt», skravert). Datoen settes
  for den siste perioden, så tidligere perioder berøres ikke, og oppsettet
  låses eksklusivt mens den endres. Datoen må være etter at perioden begynte og høyst to år frem;
  statusene og kladdcellene fra i dag til dagen før fjernes (en forekomst i
  en gjentakelse blir et unntak), og en status på en tidligere dag i vinduet
  stopper endringen, så historikken ikke skrives om. Endringen logges i
  `personal.innstillingslogg` (`oppstart`), og svaret
  (`personal.innstillinger_json`) har nå også periodene.
- **Siste arbeidsdag** ([#1237](https://github.com/peohol/nanomol/issues/1237),
  `*_personal_slutt.sql`): `public.personal_sett_slutt(fagmiljø, medarbeider,
  slutt, revisjon, bekreftet)` er motstykket til oppstartsdatoen, med den
  samme myndigheten (`editPeople`), låsingen og bekreftelsen (`PT428` med
  oppramsingen, til tallene fra `personal.planlagt` for dagene etter sendes
  tilbake). Tallene har også `gjentakelser`: gjentakelsene som går forbi både
  datoen og det som alt står i kalenderen (`materialisert_til`), så en
  gjentakelse som avsluttes, alltid krever bekreftelse («1 gjentakelse som går
  videre», `personal.oppramsing`). Datoen står på medlemsperioden (`personal.medarbeiderperioder.slutt`,
  for en syntetisk medarbeider `personal.medarbeidere.slutt`), og
  `personal.aktiv_paa` er usann dagene etter, så alt som regner med den,
  følger uten egne regler. Medlemskapet endres ikke: `personal.aktiv_fremover`
  er som før, så medarbeideren står i lista og kan endres, og datoen kan
  fjernes. `personal.perioder_json` gir perioden til og med datoen og
  `medlemTil` (medlemskapets egen siste dag, tom når det er åpent), så appen
  viser «Sluttet» dagene etter. Datoen kan ikke være før første arbeidsdag
  (heller ikke `personal_sett_oppstart` etter den, og en begrensning på
  tabellene sikrer det), og en status på en tidligere dag etter datoen
  stopper endringen. Når den settes, slutter gjentakelsene
  (`personal.avslutt_statusserier`) på datoen, tidligst i går, og
  registreringene og kladdcellene fra dagen etter (tidligst i dag) fjernes
  uten unntak i seriene, som når medlemskapet avsluttes. Dager som blir med
  igjen, får statusene fra felles aktiviteter. Endringen logges i
  `personal.innstillingslogg` (`slutt`).
- `public.personal_medlemmer(fagmiljø)` gir den lokale administratoren de
  aktive medlemmene å velge vaktplanansvarlige blant (`managePlanners`).
- **«Ny»** (`*_personal_ny_medarbeider.sql`): en medarbeider er ny til
  vaktene er valgt i den gjeldende perioden (`personal.er_ny`). Et valg med
  `personal_sett_kvalifikasjoner` kvitterer, også uten vakter: det setter
  `personal.medarbeidere.vakter_valgt`, øker revisjonen og logges. Den som
  kommer tilbake etter å ha sluttet, er ny igjen, også samme dag (#1157): i
  en åpen periode teller bare kvalifikasjonene som gjelder i dag eller
  senere. Lesemodellen gir `ny` sammen med kvalifikasjonene.
- Lesemodellen gir alle rollene periodene, revisjonen og vaktandelen;
  kvalifikasjonene bare planleggerne, som før.

### «Vis som» (P2c: K-SKJ-7)

Bare i et testmiljø kan den innloggede prøve kalenderen med en lavere rolle
(`reader`, `planner`, `localAdmin`) og som én syntetisk medarbeider
(`public.personal_vis_som(fagmiljø, rolle, medarbeider)`, begge tomme
avslutter). Valget lagres i `personal.vis_som` og håndheves på serveren:
`personal.rolle` er den laveste av den virkelige rollen og den valgte, så alle
kommandoene og lesemodellen følger den, og `personal.meg` er den valgte
syntetiske medarbeideren. En høyere rolle avvises (`42501`). Valget endrer
rollen alle kommandoene kontrollerer, så det tas som de andre
tilgangsendringene (`intern.las_tilgang`): tilgangslåsen eksklusivt, bare i
`read committed` (`25001` ellers), og tilgangen, testmiljøet og rollen
kontrolleres etter låsen. En lagring som er i gang, blir ferdig først; en som
venter, kontrolleres mot den nye rollen. Utenfor et
testmiljø finnes ikke funksjonen («Finnes ikke.»), tabellen avviser rader
der, valget gjelder ikke der selv om en rad skulle finnes, og radene fjernes
når testmerkingen tas bort. Under utprøving har bare systemarkitektene
tilgang, så bare de kan bruke det.

## Lesemodellen

`public.personal_grunnlag(fagmiljø)` gir det kalenderen trenger før selve
oppføringene: rollen, dagens dato i fagmiljøet, enheten, alle versjonene av
oppsettet, stillingene, medarbeiderne og de vaktplanansvarlige. Fra P2c også
om fagmiljøet er testmiljø, hvem den innloggede er i kalenderen (`meg`),
simuleringen (`simulering`), og per medarbeider periodene, revisjonen og
vaktandelen. Fra 3.12.2026 også profilbildet (`bilde`: stien i bøtta
`avatarer` og når profilen sist ble endret) for de aktive medlemmene som har
et; nettleseren får lenken som ellers i appen (personal-pilot.md §1.6). Fra
#1043 også om den innloggede er ferieansvarlig (`ferieansvarlig`, etter
`personal.er_ferieansvarlig`); forslagsgrunnlaget tar det ut igjen, så
avtrykket av et forslag ikke avhenger av hvem som spør.

`public.personal_kan(fagmiljø, handlinger)` (#925) gir de av handlingene
(`view`, `createActivity`, `editCalendar` osv.) rollen har i fagmiljøet, i
samme rekkefølge, etter den samme porten (`view`) og `personal.kan`. Menyen
i appen bruker den til å vise de samme sidene som fanene uten å hente
personalkoden; den sier ingenting om medarbeiderne og gir bare en liste
med handlinger.

## Kalenderen (K-DAT-1–3, K-TIL-4)

`personal.oppforinger` har én rad per registrering (personal.md §8.7, §6.5):
medarbeideren og datoen, statusen, et valgfritt tidsrom i minutter fra midnatt, merknaden, låsen, det
administrative fritaket, regelversjonen og revisjonene. Ingen årsak eller
fritekst ut over den kontrollerte merknaden. Medarbeideren og fagmiljøet
henger sammen (fremmednøkkel på paret), og en oppføring kan ikke flyttes til
en annen dato eller medarbeider; en flytting er å fjerne og legge inn.

### Invariantene i databasen

Uansett vei inn, også rett i tabellen:

- **statusene samme dag hos en medarbeider kan kombineres** etter oppsettet
  som gjelder datoen (`combinesWith`, `repeatable`, personal.md §6.5); uten
  kombinasjoner i oppsettet er det høyst én status per medarbeider og dato.
  Kontrolleres ved slutten av transaksjonen (`personal.kontroller_kombinasjoner`,
  en utsatt utløser, `23514`) for hver oppføring som legges inn eller får en
  ny status, mot de andre den dagen; to som sto fra før, prøves ikke mot
  hverandre. En status som ikke finnes i oppsettet, kan ikke kombineres med
  noe. Låsen per dato (`personal.las_dag`) som alle skriveveier tar, gjør at
  kontrollen ser det en samtidig transaksjon har lagt inn. Reglene er de
  samme som i domenet (`personal.kan_kombineres` og
  `personal.kombinasjonsfeil` som `canCombine` og `combinationErrors` i
  `kombinasjoner.ts`);
- **høyst én per dato** for en status som er «én per dag», og **høyst
  bemanningsbehovet** for en annen bemannet oppgave (`staffingCap`). En dato
  som alt var over grensen fordi behovet er senket etterpå, kan endres så
  lenge antallet ikke øker (`invariantErrors`). Antallet før transaksjonen
  huskes i datoraden (`personal.dager.foer`, merket med transaksjonen) når den
  først rører statusen og datoen, så klienten ikke kan påvirke det, og
  grensen kontrolleres ved slutten av transaksjonen
  (`personal.kontroller_bemanning`, en utsatt utløser) for hver oppføring som
  legges inn eller får en ny status. En endring som beholder statusen, som en
  merknad, et fritak eller kontoslettingens nulling av hvem som endret, endrer
  ikke antallet og kontrolleres ikke;
- **statusen kjent** i reglene som gjelder datoen (`23514` ellers);
- **fritaket** bare på en status med `dutyExemption: 'administrative'`, og det
  følger aldri en ny status. En ny versjon av oppsettet kan ikke ta fritaket
  fra en status som har fritak fra og med datoen versjonen gjelder fra
  (`personal.kontroller_fritak_i_oppsett`, `22023`): fritaket må fjernes
  først, så det aldri står igjen skjult og påvirker vaktbelastningen.

### Kommandoene

`public.personal_endre_kalender(fagmiljø, endringer)` krever `editOwnStatus`
(fra P3; før `editCalendar`) og tar en liste med opptil 500 endringer
`{medarbeider, dato, revisjon, status, tid, merknad}`. Alt lagres samlet eller
ingenting (K-DAT-2):

1. formen på alle endringene, og ingen celle to ganger. `revisjon` og
   `status` må alltid stå der; bare en uttrykkelig `status: null` fjerner
   registreringen;
2. låsen på hver dato, i fast rekkefølge;
3. revisjonene: hver celle må ha revisjonen klienten så (null for en tom
   celle), ellers `PT409`;
4. for en rolle uten `editCalendar`: reglene for egne statuser
   («Kollegaens egne statuser» under), ellers `42501`;
5. endringene én etter én, kontrollert med de samme reglene og meldingene som
   `planSet` i rules.ts (`personal.statusbrudd`): medarbeideren registrert
   dagen, statusen kjent og aktiv etter reglene som gjaldt dagen,
   kvalifikasjonen, arbeidsdagen etter arbeidskalenderen og de norske
   helligdagene, tidsrommet, merknaden (`checkNote`), og om vakten eller alle
   plassene alt er tatt. Fra P3 telles de andre på dagen etter hele
   endringen (`statusbrudd` med alle endringene): to kan bytte vakt eller
   plass i samme endring, i hvilken som helst rekkefølge, mens to med samme
   «én per dag»-status eller flere enn behovet etter endringen avvises som
   før (A-STA-01/02). Brudd gir `22023` med meldingen og hvilken endring det
   gjelder;
6. alt lagres, sortert etter dato og medarbeider, uansett rekkefølgen i
   forespørselen («Samtidighet» under). Svaret følger forespørselen.

Samme status i cellen beholder registreringen (låsen, fritaket og
regelversjonen); en ny status er en ny registrering (`entryFromPlan`).

**Celleformen og registreringsformen (#1028).** En endring uten `oppforing`
gjelder hele dagen (celleformen, som før): dagen må ha høyst én registrering,
ellers `PT409` («Dagen har flere statuser. Last inn siden på nytt for å endre
dem.»), og en ny status erstatter den som står der. Med `oppforing` gjelder
endringen én registrering: ID-en med revisjonen endrer eller fjerner den
(`PT409` når den er borte eller endret), og `oppforing: null` legger til en ny
ved siden av de andre. Registreringsformen fjerner aldri noe annet: en status
som ikke kan kombineres med det som står igjen, avvises (`22023`), så det som
skal ut, må være med som egne endringer (`personal.kombinasjonsbrudd`, de
samme meldingene som `combinationErrors`). En registrering, og en dag i
celleformen, kan bare være med én gang i en endring. Svaret har for hver
endring `oppforing` (registreringen, eller dagens hovedstatus i celleformen)
og `alle`: alle registreringene den dagen i visningsrekkefølgen
(`personal.cellens_oppforinger`; rekkefølgen i `personal.cellens_ider` er den
samme som `byDisplayPriority` i appen: prioriteten, hele dagen før
klokkeslett, klokkeslettet, svaret på vaktvalget med det smaleste først
(`personal.svarbredde`), statusens ID og til slutt registreringens ID, #1107). Appen bruker celleformen når dagen har høyst
én registrering før og etter, så eldre versjoner av appen og databasen
forstår hverandre så lenge ingen fagmiljø har kombinasjoner
(`endringerMellom` i data.ts).

Fra P3 kan en endring også ha det administrative vaktfritaket (`fritak`, ja
eller nei), så statusen og fritaket lagres i samme transaksjon: en angring
som gjenoppretter en status med fritak, gjenoppretter begge eller ingen av
dem. Det krever `manageExemption` (ellers `42501`) og en status som kan ha
administrativt fritak (ellers `22023`). For den samme registreringen (samme
status) må `fritak_revisjon` være den klienten så (ellers `PT409`); en ny
registrering har ingen. Fritaket settes til slutt i cellen, etter statusen.
Kalenderen i appen sender alle sine endringer slik.

Enhver endring av en celle med en registrering (en ny merknad eller tid, en
ny status eller en sletting) kan også ha `fritak_revisjon` uten `fritak`, og
kalenderen i appen sender den alltid for den som ser fritaket. Da må fritaksrevisjonen være den klienten så
(ellers `PT409`), så en endring regnet ut fra en eldre tilstand ikke fjerner et
nyere fritak uten konflikt, og en angring av en merknad ikke gjenoppretter et
eldre fritak. Bare den som kan gi fritak, sender og ser
fritaksrevisjonen (ellers `42501`); for en ny registrering er den feil form
(`22023`). Andre kan fortsatt fjerne eller endre registreringen som før.

`public.personal_sett_fritak(...)` krever `manageExemption` (lokal
administrator), revisjonen og fritaksrevisjonen klienten så, og en status som
kan ha administrativt fritak. Vaktplanansvarlige kan ikke gi fritak, heller
ikke på egne registreringer. Den siste parameteren, `status`, velger
registreringen når dagen har flere (#1114); uten den gjelder fritaket den
eneste registreringen dagen som kan ha fritak, og har flere det, er svaret
`22023` («Velg statusen»).

### Kollegaens egne statuser (P3: K-TIL-6, B6, B15, B15b, B16)

En rolle med `editOwnStatus`, men uten `editCalendar` (kollegaen og «Vis som»
kollega), får reglene i `ownChangeBlocker` (own.ts) i databasen, i
`personal.egen_sperre`, med de samme meldingene og `42501` (detaljen har
endringen, medarbeideren og datoen). For hver endring som faktisk endrer
cellen (status, tidsrom eller merknad):

- bare egen medarbeider (`personal.meg`); uten en er alt «Du kan bare endre
  dine egne statuser.»;
- bare fra og med i dag i fagmiljøets tidssone (K-DAT-4): en angring av en
  endring fra i går avvises etter midnatt;
- ikke på en dag med egen vakt eller egen bemannet oppgave
  (`personal.fordeles`, som `allocatedStatusIds`), og ikke til en slik. I
  registreringsformen (#1028) gjelder det registreringen som endres: en
  kompatibel status kan legges til ved siden av en egen vakt, men et svar på
  vaktvalget (`acceptsDuties`) må godta vakten («Du har vakt 1 denne dagen.
  Svar at du kan ha den, eller ta det med vaktplanansvarlig.»);
- ikke en låst registrering med samme status (låsen og fritaket er
  planleggernes).

Fritaket påvirker ikke svaret, så kollegaen får aldri vite om det finnes.
Planleggerne og den lokale administratoren er uendret. En angring er en ny,
validert endring fra revisjonen klienten så (A-NY-12): har noen endret cellen
siden, får den `PT409`.

### Lesemodellen for fritak (K-TIL-4, K-DAT-1)

`public.personal_kalender(fagmiljø, fra, til)` (høyst 400 dager) gir
oppføringene for rollen. Fritaket og fritaksrevisjonen er bare med for
`manageExemption`. Fritaket har sin egen revisjon fra en egen sekvens, og en
endring av bare fritaket endrer verken revisjonen, ID-en eller tidspunktet
andre ser. Kalenderen, svarene fra kommandoene og historikken er derfor
nøyaktig like med og uten fritak for alle andre roller.

Kvalifikasjonene får bare rollene som redigerer kalenderen
(`personal_grunnlag`). For de andre rollene sier kalenderen i stedet fra med
`ukvalifisert: true` på en oppføring når medarbeideren ikke er kvalifisert for
statusen den dagen, etter kvalifikasjonene slik de er lagret nå og oppsettet
som gjelder dagen (`*_personal_dekning_for_kolleger.sql`, P7b). Appen regner
dekningen ut fra dette flagget, så en kollega ser de samme udekkede plassene
som planleggeren, uten å få periodene, historikken eller fritaket.

Dekningen bygger da både på grunnlaget (hvilke statuser oppsettet krever
kvalifikasjon for) og på flagget, som hentes hver for seg. Både
`personal_grunnlag` og `personal_kalender` svarer derfor med grunnlagets
dørklokke (`grunnlagsklokke`: tidspunktet i `public.personal_klokker` for
grunnlaget, lest i samme uttrykk som resten av svaret). Dørklokken skrives i
samme transaksjon som endringen av oppsettet, medarbeiderne eller
kvalifikasjonene, så like klokker betyr at grunnlaget og kalenderen er lest fra
samme versjon. Appen viser dem bare sammen da; ellers hentes begge på nytt,
også før dørklokken har ringt for endringen og når bare grunnlaget er hentet på
nytt, f.eks. ved midnatt (`Kalenderdata.tsx`).

### Endringsloggen

`personal.endringer` får en rad per endring: hvem, når, før og etter. Ingen
rad kan endres eller fjernes. `public.personal_historikk(fagmiljø, fra, til)`
gir den til rollene som redigerer kalenderen (antakelse: kollegaer ser den
ikke), lest gjennom den samme skjermingen som endringshistorikken
(`personal.synlige_endringer`): uten `manageExemption` er fritaket tatt ut,
og en endring av bare fritaket er borte; avviste ferieregistreringer ser bare
de ferieansvarlige (#1104).

### Opphavet til en status (#955)

Endringsloggen fører også opphavet: `aktor_medarbeider` er medarbeideren den
som endret, var i kalenderen (`personal.meg`, så «Vis som» i et testmiljø gir
den syntetiske), og `opphav` er `fordeling` (en celle publisert fra det
automatiske forslaget), `aktivitet` (en status fra en aktivitet),
`gjentakelse` (en forekomst skrevet uten innlogget bruker, eller av
utvidelsen `personal.utvid_fagmiljoets_serier`, som setter `personal.opphav`
også når `personal_seriedekning` kjører den i en planleggers økt; den føres
som den som la inn den gjentakende statusen), `medlemskap` (en registrering
etter i dag som fjernes fordi medlemskapet avsluttes, `personal.avslutt_medarbeider`
setter `personal.opphav`; aktøren er den som avsluttet, #1114) eller `system`
(ellers uten innlogget bruker), tom når en person gjorde endringen selv.
Hvilke kladdceller som er forslagets, står i `kladdceller.fra_forslag`:
`personal_lagre_forslag` setter `personal.opphav` mens forslaget legges i
kladden, og en manuell endring av innholdet tar merket bort. Publiseringen
setter `personal.publiserer` til kladden, så loggen kan føre de cellene med
opphavet `fordeling` og publisereren som aktør. Rader fra før 14.12.2026 har
begge tomme og leses av kontoen alene (en publisert vakt fra et forslag står
da som planleggerens).

`public.personal_statusopphav(fagmiljø, medarbeider, dato, oppforing)` gir lokale
administratorer, vaktplanansvarlige og medarbeideren selv (også «Vis som»)
for registreringen `oppforing` (uten: den som vises først på dagen, for eldre
versjoner av appen; #1028)
`lagt_inn` (siste gang cellen fikk statusen den har nå) og `endret` (siste
synlige endring etter det), hver med tidspunktet, `slag` (`egen`,
`planlegger`, `fordeling`, `aktivitet`, `gjentakelse`, `system` eller
`ukjent`), medarbeideren og navnet når de er kjent, og rollen i kalenderen
(`localAdmin` nå, ellers `planner` da endringen ble gjort). Andre kolleger får
`42501`. Uten `manageExemption` teller en endring av bare fritaket ikke, som i
`personal_historikk` (K-TIL-4). Prøvd i `statusopphav.db.test.ts` og QA SO1–SO3
(`src/__tests__/qa/personalstatusopphav.ts`).

### Endringshistorikken og gjenopprettingen (#957)

Reglene står i [personal.md](personal.md) §8.7. Ingenting nytt loggføres om
selve endringene: historikken leses av `personal.endringer` (cellene, før og
etter, med aktør og opphav), `personal.statusseriehistorikk` (delene og
unntakene per revisjon) og `personal.publiseringer`. Alt én handling skriver i
én transaksjon, har det samme tidspunktet (`kl` er `now()`), så radene fra en
handling finner hverandre uten en egen nøkkel. Databasen gir de skjermede
radene; versjonene av en registrering, grupperingen (samme person, to
minutter), oversikten og forslaget til gjenoppretting regnes i
`_delt/personal/historikk.ts`, og gjenopprettingen planlegges av
`planleggPeriode` (`periodeplan.ts`, art `gjenopprett`) som enhver annen
periodeendring.

- **Skjermingen.** Alle oppslagene går gjennom
  `personal.synlige_endringer(fagmiljø, med_fritak)`: uten `manageExemption`
  er fritaket tatt ut av før og etter, og en rad som da er uten endring,
  finnes ikke, verken i svaret, i utvidelsen av tidsrommet, i sidegrensen
  eller i antallene (K-TIL-4, K-DAT-1). Funksjonen er med vilje uten
  `security definer` og `set search_path`, så Postgres legger den rett inn i
  spørringen og bruker indeksene `endringer_medarbeider_idx` (fagmiljø,
  medarbeider, dato) og `endringer_kl_idx` (fagmiljø, tidspunkt); alt i den er
  skjemakvalifisert, og ingen rolle kan kalle den.
- **`public.personal_registreringshistorikk(fagmiljø, medarbeider, fra, til)`**
  (`editCalendar`): radene for medarbeideren rundt tidsrommet (høyst 400
  dager), utvidet til hele handlingene som rører det, så en periode som er
  flyttet, forkortet eller fjernet, kommer med der den sto. Svaret har også
  motparten i den samme handlingen (en annen medarbeider med den samme
  statusen på den samme datoen: hvem en vakt ble tatt over fra), `celler`
  slik de står nå, `serier` (revisjonene av medarbeiderens gjentakende
  statuser, bare når gjentakelsene er på), `publiseringer` (tidspunktene) og
  `gjenopprettinger`. `aktor` i en rad er plassen i `aktorer` (medarbeideren,
  navnet og rollen, slått opp én gang per aktør, som i
  `personal_statusopphav`).
- **`public.personal_endringshistorikk(fagmiljø, søk)`** (`editCalendar`):
  den samlede oversikten, etter når endringene ble gjort. `søk` har `kl_fra`
  og `kl_til` (til, men ikke med; høyst 92 døgn per kall) og valgfritt
  `medarbeidere`, `dato_fra` og `dato_til` (datoene endringene gjelder) og
  `grense` (1–5000 rader, ellers 2000). De nyeste kommer først, alltid hele
  handlinger; `neste` er tidspunktet neste kall går til. Klienten deler et
  lengre tidsrom i flere kall og filtrerer resten (hvem som gjorde endringen,
  hva og slag) på det som er hentet. Feil form gir `22023`.
- **`public.personal_gjenopprett(fagmiljø, endringer, gjenoppretting)`**
  (`editCalendar`, skrivetilgang): lagrer endringene med
  `personal_endre_perioder_flere`, altså med alle kontrollene der
  (rettighetene, reglene, revisjonene med `PT409`, bekreftelsen av en
  overtakelse med `42501` og av en erstattet annen status med `22023`,
  bemanningen, kladden og varslene), og fører én rad i
  `personal.gjenopprettinger` i den samme transaksjonen. `gjenoppretting` er
  `{medarbeider, omfang, fra, til?, tilstand_kl, tilstand_foer?}`: alle
  endringene må gjelde den medarbeideren, og `tilstand_kl` må være et
  tidspunkt i endringsloggen slik rollen ser den (gjennom
  `personal.synlige_endringer`, så en endring av bare fritaket ikke kan
  brukes av den som ikke kan gi fritak) eller i revisjonene av
  medarbeiderens serier (ellers `22023`). Registreringene endringen rører
  (cellene og `tomme`), ligger i `fra`–`til`, eller er fridager rundt
  tidsrommet, som følger perioden (#1109); ellers `22023` (#1114). Det samme
  kallet med bare nye serier (ingen revisjon som stopper et nytt forsøk) og
  det samme merket, uten noen endring av medarbeiderens kalender siden, gir
  `PT409` (#1114). En endring kan ha `tomme`: datoene i en periode som skal
  stå uten registrering (et unntak perioden hadde, eller en nyere sletting
  som beholdes). En ny serie fyller de ledige dagene, så forekomstene på de
  datoene fjernes igjen som vanlige endringer av kalenderen og blir unntak i
  serien. En gjenoppretting tar aldri ut en status fra en felles aktivitet
  (docs/personal.md §8.7, A-REV-14, #1154): planen (`planleggPeriode`)
  utelater dagene uansett valg og gir dem i
  `Gjenopprettingsvirkning.aktivitet`, og funksjonen sammenligner
  medarbeiderens statuser fra aktiviteter før og etter lagringen og avviser
  med `22023` om en av dem er borte, også for en plan som er regnet uten
  regelen. Svaret er det samme som fra periodeendringen, med seriene slik de
  står etterpå, så Angre har revisjonene. Angre og gjør om går gjennom
  `periodelagring.ts` som ett steg; gjør om fører gjenopprettingen på nytt.
- **`personal.gjenopprettinger`**: fagmiljøet, medarbeideren, tidspunktet
  (det samme som radene handlingen skrev i `endringer`), kontoen (`aktor`,
  nulles når kontoen slettes), omfanget (`dag`, `periode`, `forekomst`,
  `fremtidige` eller `gjentakelse`), datoene og henvisningen til tilstanden
  som ble valgt (`tilstand_kl`, og `tilstand_foer` når det er tilstanden rett
  før handlingen). Ingen kopi av innholdet. RLS uten policyer; raden kan ikke
  endres eller slettes (`gjenopprettinger_uendret`,
  `personal.kontroller_gjenoppretting()`), og følger loggenes oppbevaringstid
  ([personal-oppbevaring.md](personal-oppbevaring.md) §3.1).
- **Det eldste.** Tilstanden før den eldste raden som finnes, er `foer` i den
  raden. Den har ingen aktør og ingen tilknytning, og klienten tilbyr den
  bare som dag. Revisjonene av en serie står så lenge serien finnes, også
  etter at brukeren har fjernet den (raden står uten deler), og ryddes først
  etter oppbevaringstiden (`personal.rydd_statusserier`); cellene serien
  skrev, står i endringsloggen og vises som de sto.
- **Eldre klienter** merker ingenting: migrasjonen
  (`20261214230000_personal_endringshistorikk`) legger bare til to indekser,
  én tabell og nye funksjoner.
- **Flere registreringer samme dag (#1028,
  `*_personal_flere_statuser_historikk.sql`).** `personal.endringer.oppforing_id`
  er registreringen raden gjelder (tom i eldre rader, fra da en dag hadde høyst
  én registrering), og radene i svaret har `oppforing`, cellene `id`.
  `sporene` i `historikk.ts` følger hver registrering over tid: etter ID-en, en
  endring som ga en ny ID (en annen status) i sporet som sto med det den
  endret fra, de eldre radene sammen med registreringen som fantes da, og en ny
  registrering i sporet den erstattet (tomt i den samme handlingen, eller med
  en status den ikke kan stå sammen med). `sporFor` gir historikken dataene for
  én registrering (vinduet får ID-en fra statusboblen), så versjonene,
  gjenopprettingen og angre gjelder den, og de andre registreringene samme dag
  står. Gjenopprettingen sender registreringene den gjelder
  (`Gjenopprettingsoperasjon.oppforinger`), og planen endrer dem, også til en
  annen status, også når den fjernes fra i dag (utenfor en serie). En
  forekomst knyttes til gjentakelsen det valgte sporet står i
  (`serieSpor`), ikke en annen med den samme statusen. Gir gjenopprettingen
  serien en dato tilbake der en endret forekomst står for seg (unntak
  `endret`), erstatter forekomsten den (`losrevne` i `periodeplan.ts`; serien
  gir nå klienten `oppforing` i unntakene, `personal.statusserie_json`), så det
  ikke blir to møter. Uten flere spor på
  noen dato er dataene uendret. Oversikten viser hver registrering for seg når
  en handling ga en dato flere, og hver dag i en hendelse bærer registreringen
  (`Oversiktsdag.oppforing`), så historikken åpnes for den, også en slettet.
  Kalenderens angre gjelder fortsatt hele cellen: har en annen status samme
  dag endret seg siden, avvises angre uten å overskrive noe. Prøvd i
  `flerestatuser.historikk.db.test.ts` og `historikk.test.ts`.

Prøvd i `endringshistorikk.db.test.ts`, `historikk.test.ts`,
`historikktekst.test.ts`, `historikkvinduer.test.tsx` og QA EH1–EH7
(`src/__tests__/qa/personalendringshistorikk.ts`); se «Testene».

### Samtidighet (K-DAT-3)

Alle endringer, også rett i tabellen, tar låsene i den samme rekkefølgen, så
ingen venter i ring:

1. tilgangslåsen, delt (bare kommandoene);
2. låsen for fagmiljøets oppsett (`personal.las_oppsett`): delt for
   kalenderen og kvalifikasjonene, eksklusiv for en ny versjon av oppsettet.
   En status kan derfor ikke fjernes fra oppsettet samtidig som den tas i
   bruk;
3. datoen i `personal.dager`, i fast rekkefølge når flere datoer endres;
4. raden. Også fritaket tar datoen før raden;
5. dørklokken (under), etter raden: kommandoene skriver i stigende dato, så
   to endringer over de samme månedene ringer dem i den samme rekkefølgen.

Endringer av samme dato prøves derfor etter hverandre, og den andre får
`PT409` eller regelbruddet. Ingen endring overskriver en annen. Det samme
gjelder fritaket mot en samtidig statusendring, og to lagringer av oppsettet
(`PT409`). Alt dette krever `read committed` («Bare i `read committed`» over).

Endringen og fritaket går gjennom `personal.krev_skrivetilgang`, som tar den
felles tilgangslåsen delt før porten («Samtidige tilgangsendringer» over). En
endring som kjøres mens medlemskapet eller rollen til den som handler
avsluttes, venter på det og avvises etterpå.

Innstillingene (P2c) tar de samme låsene: tilgangslåsen delt, oppsettet delt
og så medarbeideren (`personal.las_medarbeider`). En endring av medlemskapet
tar tilgangslåsen eksklusivt og oppsettet eksklusivt
(`personal.synk_medarbeider`), så en registrering eller kvalifikasjon som ble
lagret like før, ryddes av avslutningen, og en som venter, avvises etter den,
også rett i tabellen, der bare oppsettet låses. «Vis som» tar tilgangslåsen
eksklusivt, som de andre tilgangsendringene.

### Dørklokken (P3: sanntid)

`public.personal_klokker (id, fagmiljo_id, maned, slag, siste_endring)` har én
rad per fagmiljø, måned (første dag i måneden) og slag, og én rad med tom
måned for grunnlaget (`unique nulls not distinct`). Slaget er `kalender` for
det alle med funksjonen ser, og `fritak` for vaktfritaket. Nøkkelen `id` er en
tilfeldig uuid, ikke en teller: en stigende id ville også telle fritaksradene
og ringingene som treffer en eksisterende rad (`on conflict`), og røpe skjult
aktivitet. Klienten abonnerer på den med
`lagAbonner(klient, {tabell: 'personal_klokker', nokkel: 'fagmiljo_id',
hendelser: '*'})` og henter måneden eller grunnlaget på nytt; raden har ingen
innhold ut over tidspunktet. Den er i publikasjonen `supabase_realtime`, og
sanntid følger RLS: lesing for dem som ser funksjonen
(`mine_fagmiljoer_med_funksjon('personal')`) og den begrensende
`aktivt_medlemskap`. Fritaksradene leses bare av dem som kan gi fritak i
fagmiljøet, og kladdraden (`slag = 'kladd'`, tom måned, P4a) bare av dem som
redigerer kalenderen (`public.mine_personalfagmiljoer(handling)` med
`manageExemption` og `editCalendar`, med den aktive rollen, også under «Vis
som»). Ingen kan skrive fra klienten.

Utløsere per setning ringer:

- **måneden** når en oppføring legges inn, fjernes eller endres i det andre
  ser (status, tid, merknad, lås, regelversjon, ny registrering). En endring
  av bare fritaket ringer ikke denne raden, så klokken røper det ikke for
  kolleger og planleggere;
- **fritaksraden for måneden** når bare fritaket endres, så andre lokale
  administratorer får det i sanntid;
- **grunnlaget** for oppsettet, medarbeiderne og periodene,
  kvalifikasjonene, vaktandelen, de vaktplanansvarlige, publisert omfang (P4a)
  og navnet eller stillingen i profilen til en medarbeider eller
  vaktplanansvarlig;
- **kladdraden** (P4a) når kladden opprettes, endres, publiseres, forkastes
  eller trekkes tilbake. Et fritak alene endrer aldri kladden og ringer den
  ikke.

En transaksjon ringer hver rad bare én gang (`xmin` mot transaksjonen), så en
endring av 500 celler gir én hendelse per måned.

Fritaksradene ringes først når transaksjonen avsluttes: utløseren samler
månedene i `personal.fritaksringer`, og en utsatt utløser (`deferrable
initially deferred`) ringer dem samlet og sortert og tømmer tabellen.
Låserekkefølgen blir da den samme for alle: de vanlige radene underveis, i
stigende måned, og fritaksradene til slutt. To uavhengige endringer i samme
måned, der den ene endrer bare fritaket og den andre det de andre ser, venter
derfor på hverandre i stedet for å gi vranglås (`40P01`), også i
`personal_sett_fritak` og i en kommando med flere celler. Et fritak låser
aldri den vanlige raden, så kollegaene merker ikke noe til det.

## Vaktplankladden (P4a: K-KLA-1–8, A-PUB-01–10, K-TIL-7, K-DAT-5)

`*_personal_vaktplan.sql` skiller den operative planen fra kladden
(personal.md §8.7 og §8.8, personal-design.md §5, B19). Reglene er de samme
som i domenet (`supabase/functions/_delt/personal/kladd.ts`, overført fra
prototypen), og databasen avgjør dem på nytt ved hvert kall.

### Publisert omfang

`personal.vaktplaner (fagmiljo_id, publisert_til)` har datoen planen er
publisert til og med. En **fordelt vakt** (en status med bemanningsbehov
minst én ukedag, `personal.fordeles`) fra i dag kan bare stå i den operative
planen til og med den datoen (`personal.kontroller_publisert`, før hver ny
registrering og hver ny status, `22023` «Vakter etter publisert plan hører
til kladden …»). Kollegene ser derfor aldri en upublisert vakt, heller ikke
gjennom en annen vei inn. Andre statuser og passerte dager er som før.
Grunnlaget har datoen (`publisertTil`), så alle rollene kan skille udekket
fra upublisert. Migrasjonen setter den til den siste dagen med en fordelt
vakt i hver kalender som finnes (i dag bare Sandkasse), så ingenting endrer
synlighet; uten vakter står den tom.

### Kladden

`personal.kladder` har én aktiv, delt kladd per fagmiljø (`unique`), med
tidsrommet, tillatelsen til å endre publisert plan i tidsrommet
(`tillat_publisert`, satt av det automatiske forslaget i P4c) og en revisjon.
`personal.kladdceller` har en rad per celle i kladden: den nye statusen med
tid, merknad og lås, eller ingen (en vakt som fjernes), og **det den
erstatter** som et øyeblikksbilde av den operative registreringen
(`personal.oppforing_json` uten fritak, med id og ordinær revisjon). Kladden
har aldri fritak (en kontroll i tabellen).

- **Konflikt** (`personal.i_konflikt`): den operative cellen har ikke lenger
  den id-en og den ordinære revisjonen, eller er ikke lenger tom. Fritaket har
  sin egen revisjon, så et fritak gir aldri konflikt, og kladden ser lik ut
  med og uten fritak for alle rollene (K-TIL-7). En celle i konflikt legges
  ikke over, teller ikke og blokkerer publisering (K-KLA-2).
- **En kollegas egen status** i cellen gjør kladdcellen til en konflikt. **En
  vaktplanansvarligs endring** i den operative cellen tar kladdcellen ut av
  kladden i samme transaksjon (`personal_endre_kalender`) når den ikke lenger
  kan legges over cellen (`personal.i_konflikt`; med én status per dag er det
  alltid): klienten har alt avgjort at endringen er operativ (`fordelEndring`). Det gjelder bare en
  endring i det andre ser (status, tid, merknad eller lås); et vaktfritak
  alene endrer aldri kladden (K-TIL-7).
- **Passerte dager** endres aldri av kladden (K-DAT-5): en kladdcelle før i
  dag er utløpt og publiseres ikke.
- En medarbeider som er ute av den fremtidige planleggingen, er også ute av
  kladden etter sin siste dag (`personal.rydd_kladd`).

### Kommandoene for kladden

Alle krever `editCalendar` og svarer med kladden, publisert omfang og den
siste publiseringen når den fortsatt kan trekkes tilbake
(`personal.kladd_json`). Kolleger når ingen av dem (A-PUB-08, K-KLA-1).

- `personal_kladd(fagmiljø)` leser kladden. Hver celle har `konflikt`, slik
  serveren ser den nå.
- `personal_endre_kladd(fagmiljø, endringer)` tar opptil 500 endringer
  `{medarbeider, dato, revisjon, erstatter_revisjon, status, tid, merknad,
  laast}` eller `{medarbeider, dato, revisjon, fjern: true}`. `revisjon` er
  kladdcellens (null for en ny), `erstatter_revisjon` den ordinære revisjonen
  til den operative cellen klienten så (null for en tom); er en av dem endret,
  avvises alt med `PT409`. En ny celle bygger alltid på den operative cellen
  slik den står, så en konflikt er løst når cellen endres igjen. Ingen
  tidligere dag, og en publisert dag bare når cellen alt er i kladden, eller
  kladden har tillatelse og dagen er i tidsrommet (`22023`). Kalenderreglene
  vurderes for planen slik den vises med kladden, med hele endringen
  (`personal.statusbrudd` med kladdcellene som ikke er i konflikt), så et
  bytte i én endring går, mens to med den samme vakten avvises. Det gjelder
  hver celle i endringen slik den vises etterpå, også når en kladdcelle tas
  ut og den operative registreringen kommer tilbake (K-DAT-2, K-KLA-3/6): den
  vurderes som en ny status når den ikke var det som ble vist, så en
  kladdcelle i konflikt alltid kan tas ut. En celle som blir lik den
  operative, tas ut, og kladden forsvinner med den siste cellen.
- `personal_avbryt_kladd(fagmiljø, forventet_revisjon)` forkaster kladden
  slik den ble hentet (`PT409` når en annen har endret den siden, A-PUB-10).
  Den operative planen står. Appen ber om bekreftelse for kladden som ble
  vist, og Avbryt kan ikke angres.
- `personal_endre_kalender_med_kladd(fagmiljø, endringer, kladd_ut,
  kladd_inn)` (P4b) er en vaktplanansvarligs endring i kalenderen, som
  `personal_endre_kalender`, med kladdcellene den tar ut av kladden
  (`kladd_ut`: `{medarbeider, dato, revisjon}` slik de ble vist). Kladdcellene
  fra i dag i cellene der det andre ser (status, tid, merknad eller lås),
  endres (`personal.synlig_endring`, det samme vilkåret som i
  `personal_endre_kalender`), må være nøyaktig dem, med de revisjonene;
  ellers avvises alt med `PT409`, så en annen planleggers nyere vakt i
  kladden aldri forsvinner lydløst (A-PUB-10, K-DAT-2). Et fritak alene tar
  aldri noe ut av kladden og gir den ingen ny revisjon (K-TIL-7); en
  kladdcelle oppgitt for det, avvises (`PT409`). Når endringen angres,
  settes kladdcellene inn igjen i samme transaksjon (`kladd_inn`, i formen
  til `personal_endre_kladd`; uten `erstatter_revisjon` bygger cellen på den
  operative cellen slik endringen etterlot den), med de samme kontrollene
  som i kladden, også tillatelsen til å endre publisert plan. En kladd med
  den tillatelsen (etter en tilbaketrekking) står derfor tom, med
  tillatelsen og en ny revisjon, når den siste cellen tas ut
  (`personal.etter_kladdendring`, erstattet i P4b), til den publiseres eller
  avbrytes; en endring som tok den siste vakten ut, kan da angres.
  Tillatelsen gjenopprettes aldri på annen måte: er kladden avbrutt imens,
  avvises hele angringen (`22023`), og har en annen lagt en celle der,
  avvises den (`PT409`). Kladdcellene må være i cellene som endres
  (`22023`). Svaret er cellene etterpå og kladden. Appen sender alle vaktplanansvarliges
  endringer i kalenderen hit; kollegene bruker `personal_endre_kalender`.

### Publiseringen

`personal_publiser_kladd(fagmiljø, forventet_revisjon, bekreftet_udekket)`
gjør kladden operativ i én transaksjon (K-KLA-3, A-PUB-01–03):

1. kladden er den som ble hentet (`PT409` ellers, også når en annen
   publiserte den først);
2. ingen celle fra i dag i konflikt (`22023`, «… i konflikt med endringer i
   kalenderen …»), og ingen celle i publisert plan uten tillatelse;
3. publisert omfang utvides til kladdens slutt, og cellene fra i dag som
   endrer noe, skrives med de samme reglene og den samme kontrollen som
   `personal_endre_kalender` (`personal.skriv_kalender_rader`); en ugyldig kandidat
   avviser alt;
4. de udekkede plassene i publiseringens tidsrom (`personal.udekket`, som
   `dayCoverage`) må være det brukeren bekreftet, ellers `PT428` med antallet
   (`detail: {"udekket": n}`), og ingenting er endret (K-KLA-7);
5. publiseringen og cellene den endret, føres i `personal.publiseringer` og
   `personal.publiseringsceller` (før med fritaket, etter med id og begge
   revisjonene), og kladden slettes.

### Tilbaketrekkingen

`personal_trekk_tilbake(fagmiljø, publisering)` gjelder bare den siste
publiseringen, bare én gang og bare de første 24 timene etter serverens
tidspunkt (K-KLA-8, A-PUB-09). Cellene fra i dag gjenopprettes slik de var
før, også fritaket; passerte dager står. Den avvises i sin helhet når

- en av cellene er endret siden publiseringen, også bare fritaket (begge
  revisjonene sammenlignes, så fritaket aldri overskrives). Årsaken nevner
  antallet, statusen og datoen bare for roller med myndighet over fritak
  (`manageExemption`); andre får den samme korte årsaken uansett hva som er
  endret («… fordi kalenderen er endret etter publiseringen …», K-TIL-4/7,
  `endretEtterPublisering`), så et skjermet fritak ikke kan knyttes til en
  celle. Restrisikoen står i personal.md §6.2 og §3.4;
- en nyere vakt ville stått etter den nye publiseringsgrensen (aldri før i
  går, og aldri etter grensen publiseringen satte);
- den gjenopprettede planen bryter kalenderreglene.

Det tilbaketrukne forslaget blir kladd igjen når ingen annen kladd finnes.
Ingenting i publiseringsloggen slettes (oppbevaringstiden avgjøres i §3.4).

### Kladden med flere statuser samme dag (#1028)

`*_personal_flere_statuser_kladd.sql`. En kladdcelle er dagens nye status i
kladden (høyst én per medarbeider og dag) og **registreringene den
erstatter**; de andre registreringene den dagen står urørt ved siden av den.

- `kladdceller.erstatter` er `null` (ingenting), øyeblikksbildet av én
  registrering (som før) eller en liste når de er flere
  (`personal.erstatterform`). `personal.kladdcelle_json` gir den første som
  `erstatter`, for eldre versjoner av appen, og alle som `erstatter_alle` når
  de er flere.
- **Konflikt** (`personal.i_konflikt`): en registrering den erstatter, finnes
  ikke lenger med den revisjonen, en annen registrering den dagen kan ikke
  kombineres med kladdens status (`personal.kan_kombineres`), eller dagen har
  fått en status cellen ikke har sett, som opptar medarbeideren for kladdens
  vakt eller oppgave (neste punkt). Med én status per dag er det det samme
  som før.
- **Det kladdcellen har sett** (#1108, `*_personal_kladdkonflikt_usett_status.sql`):
  `kladdceller.sett` er statusene dagens andre registreringer hadde da cellen
  ble lagt eller sist lagret (utløseren `kladdceller_sett`,
  `personal.kladdcelle_ser`), og dem en planlegger selv legger ved siden av
  den siden (`personal_endre_kalender`, som da gir kladden ny revisjon så
  andre som har den åpen, henter den). En registrering med en status utenfor
  `sett` gir konflikt når den opptar medarbeideren slik fordelingen regner
  det (`personal.opptar`, som `freeForNew`): for en vakt når statusen ikke
  godtar vakten (`acceptsDuties`), for en lettere oppgave (Referent) alltid,
  og der regnes svarene på vaktvalget som samme status (`personal.sett_som`).
  En status fra en felles aktivitet er ikke medarbeiderens svar: har
  vaktvalget et svar som godtar vakten, opptar den ikke og føres ikke i
  `sett`, så medarbeiderens eget svar på det møtet etterpå er nytt. En
  kollegas Møte med svaret «Nei» etter at vakten ble lagt i kladden for hånd,
  gir dermed konflikt, mens en vakt planleggeren legger ved siden av et «Nei»
  hen ser, står. `personal.kladdcelle_json` gir `sett`, så appen vurderer det
  samme når kalenderen endres (`usettOpptatt` i `kladd.ts`); eldre versjoner
  av appen får konflikten fra `konflikt` og fra publiseringen. Prøvene:
  `kladdkonflikt.db.test.ts` (databasen og appen side om side) og
  `kladd.test.ts`.
- `personal_endre_kladd` tar i tillegg **registreringsformen**:
  `erstatter: [{oppforing, revisjon}]` (høyst 50) i stedet for
  `erstatter_revisjon`, med registreringene som går ut slik de ble vist
  (`PT409` når en er endret). Det som står igjen, må kunne kombineres med den
  nye statusen (`22023`). Celleformen (`erstatter_revisjon`) gjelder hele
  dagen og avvises med `PT409` («Dagen har flere statuser …») når dagen har
  mer enn én registrering. Appen sender celleformen når den erstatter dagens
  eneste registrering eller dagen er tom, så eldre og nyere versjoner virker
  side om side.
- `personal_endre_kalender_med_kladd`: kladdcellene endringen ikke tar ut
  (`kladd_ut`), står, men bare når de fortsatt kan legges over cellen
  etterpå; ellers avvises alt med `PT409`. En kladdcelle klienten ikke tok
  med, forsvinner derfor aldri. Uten `erstatter` i `kladd_inn` bygger cellen
  på registreringene den nye statusen ikke kan kombineres med (eller dagens
  hovedstatus når den ikke har noen status).
- **Publiseringen** fjerner bare registreringene kladdcellen erstatter
  (`personal.skriv_kalender_rader`). Den nye statusen overtar en av dem,
  helst en med samme status, ellers den første i visningsrekkefølgen: ett
  statusbytte, som da cellen bare hadde én status (serieunntaket «endret»,
  én rad i endringsloggen). Erstatter den ingenting, er den en ny
  registrering. `publiseringsceller.foer` er det den fjernet (en liste når
  de er flere). **Tilbaketrekkingen** gir registreringen publiseringen skrev,
  innholdet til en av dem den fjernet etter samme regel, og legger resten
  inn igjen; fjernet publiseringen ingenting, går den ut. Den er endret siden
  når registreringen publiseringen skrev, er endret, eller noe som er lagt
  til den dagen ikke kan stå sammen med det som gjenopprettes.
- Svaret på vaktvalget avgjør hva den automatiske fordelingen kan gjøre, og
  gir konflikt når det kommer etter en vakt i kladden og ikke godtar den
  (over); planleggerne kan sette en vakt selv ved siden av et møte de ser,
  og møtet står med alt sitt innhold. Domenet (`fordelEndring`,
  `kladdTilstand`, `publiseringsplan`, `trekkTilbake` i `kladd.ts`) har de
  samme reglene.

### Låsen (A-PUB-04)

Endringene i kalenderen og kladden kan låse og låse opp en registrering
(`laast`), bare med `editCalendar` (`42501` for en kollega). Uten `laast`
beholder den samme registreringen låsen, og en ny status er en ny
registrering uten lås. I kladden er det cellen slik den ble vist som avgjør
(`personal.beholdt_las`): kladdcellen, eller den operative registreringen når
kladdcellen mangler eller er i konflikt, så en ny merknad i kladden ikke
låser opp en låst vakt ved publiseringen. Fordelingen (P4c) endrer aldri en låst vakt.

### Det automatiske forslaget (P4c: K-DAT-5, K-KLA-6, A-PUB-03, A-FRI-04)

`*_personal_fordeling.sql`. Forslaget lages på serveren
(`api/personal-fordeling.js`, logikken i `src/personal/fordeling/`), fordi
fordelingen bruker vaktfritaket, som vaktplanansvarlig ikke skal se, og et
forslag for et helt år tar flere sekunder. Endepunktet autentiserer brukeren
hos Supabase Auth, slår opp rollen som brukeren (`personal_grunnlag`, bare
`editCalendar`) og kontrollerer perioden før det bruker tjenesterollen mot to
funksjoner som bare den når. Begge gjør resten av transaksjonen til et kall
fra brukeren (`personal.som_bruker`), så tilgangen, medlemskapet og
funksjonsbryteren kontrolleres på nytt som ellers.

- **Grunnlaget** (`personal.forslagsgrunnlag(fagmiljø, fra, til)`, høyst
  1500 dager): alt forslaget bygger på, som deterministisk JSON. Grunnlaget
  for kalenderen uten det som avhenger av hvem som spør (dagen i dag,
  oppsettet, medarbeiderne med kvalifikasjoner, perioder og vaktandel, uten
  profilbildet,
  publisert omfang), stillingen per dag for medarbeiderne med konto
  (`intern.stillingsperioder`, #602; en stilling som er fjernet fra lista
  siden, står med navnet, så tidligere dager vektes som før) og
  registreringene i tidsrommet med fritaket. **Avtrykket**
  (`personal.avtrykk`) er md5 av det. Tidsrommet er det domenet sier kan
  påvirke forslaget (`inputRange`).
- `public.personal_fordelingsgrunnlag(fagmiljø, bruker, fra, til)` gir
  rollen, grunnlaget, avtrykket og kladden. Svaret forlater aldri serveren.
  Den tar tilgangslåsen delt, som kommandoene (`personal.krev_skrivetilgang`),
  og leser så rollen, grunnlaget, publisert omfang og kladden i én setning,
  fra det samme øyeblikket (`*_personal_fordelingsgrunnlag_tilgang.sql`,
  K-DAT-1). En endring av medlemskap, roller eller myndighet som er i gang,
  blir ferdig først, og en som kommer etter, venter til lesingen er ferdig,
  så svaret filtreres alltid etter rollen dataene ble lest med. Prøvd med to
  forbindelser mot Postgres 17.
- `public.personal_lagre_forslag(fagmiljø, bruker, forventet_revisjon,
  endringer, forslag, avtrykk)` legger forslaget i kladden. `PT409` når
  kladden er en annen enn den brukeren så (revisjonen kommer fra nettleseren,
  null uten kladd, og endepunktet kontrollerer den også før beregningen),
  eller grunnlaget er endret siden lesingen. Kladden opprettes eller
  utvides til perioden fra i dag, og tillatelsen til å endre publisert plan
  settes før endringene vurderes. Endringene (opptil 5000) går gjennom den
  samme kjernen som `personal_endre_kladd` (`personal.endre_kladd`), i ett,
  så reglene vurderes med hele dagen. Forslaget lagres på kladden
  (`personal.kladder.forslag`: perioden og modusen, notatene og tidsrommet
  grunnlaget ble lest for) med avtrykket (`forslag_avtrykk`). Svaret har
  også rollen slik den er ved lagringen (under tilgangslåsen), og
  endepunktet filtrerer forslaget etter den, ikke etter rollen før
  beregningen (K-DAT-1, K-TIL-7).
- **Foreldelsen**: kladden viser `forslag.foreldet` når avtrykket av
  grunnlaget nå er et annet, også etter et nytt vaktfritak, en ny stilling,
  en tilbaketrekking eller en ny dag. Manuelle endringer i kladden gjør ikke
  forslaget foreldet. Publiseringen avviser et foreldet forslag (`22023`),
  kontrollert i `personal_publiser_kladd` mot grunnlaget slik det er før
  publiseringen selv endrer publisert omfang og registreringene, til det er
  oppdatert med et nytt forslag («Oppdater forslaget»).
- **Hele grunnlaget står til transaksjonen er ferdig**: lagringen og
  publiseringen av en kladd med forslag tar oppsettet eksklusivt
  (`personal.las_oppsett`). Alt som endrer grunnlaget, tar det delt:
  kalenderen, fritaket, medarbeiderne, kvalifikasjonene, vaktandelen og
  oppsettet, og en ny stilling i hvert fagmiljø der brukeren er medarbeider
  (utløseren `stillingshistorikk_personal_las`). En endring som kom først,
  gjør forslaget foreldet; en som kommer etter, venter. Bare fagmiljøet
  venter. Prøvd med to forbindelser mot Postgres 17.
- **Et forslag uten endringer** står i kladden med tidsrommet og forslaget
  (`personal.etter_kladdendring`), også når den siste vakten tas ut for
  hånd, så de udekkede plassene kan bekreftes og publiseres, eller forslaget
  oppdateres eller avbrytes.
- **Et nytt forslag på en kladd** må dekke hele kladden fra i dag og beholde
  tillatelsen til å endre publisert plan (`22023`, som `nyttForslagHinder` i
  domenet), så hele kladden er vurdert på grunnlaget i avtrykket, kladden
  aldri blir lengre enn et forslag kan være, og tillatelsen aldri gjelder
  dager den ikke er valgt for. Skjemaet sier fra og kan utvide perioden til
  hele kladden.
- **En manuell endring som utvider en kladd** avvises (`22023`, i
  `personal.etter_kladdendring`, som `utvidelseHinder` i domenet), og hele
  endringen rulles tilbake, når kladden har et forslag og delen som ikke har
  passert, ville blitt lengre enn et forslag kan være (366 dager), eller når
  kladden har lov til å endre publisert plan og ville tatt med publiserte
  dager utenfor tidsrommet. Så kan et forslag alltid oppdateres for hele
  kladden, og tillatelsen utvides aldri lydløst. Ellers utvides kladden som
  før, og fanen viser perioden forslaget er beregnet for til det er
  oppdatert.
- **Foreldelsen gjelder grunnlaget forslaget er beregnet på**: en endring i
  kalenderen utenfor tidsrommet fanen har hentet, i oppsettet,
  kvalifikasjonene eller dagen i dag, henter kladden på nytt når den har et
  forslag, så foreldelsen vises (`endringsklokke` i `Kalenderdata`).

Nettleseren får kladden slik den ble lagret og forslaget etter lesemodellen
(`proposalView` uten tilstanden): uten vaktfritaket og uten tallene som
avhenger av det for roller uten myndighet over fritak.

Det samme endepunktet gir ett svar til (`handling: 'belastning'`, P4d:
A-BEL-01–05), regnet fra det samme grunnlaget, i planen slik den blir når
kladden publiseres nå (`publisertKladdTilstand`): kladden lagt over, og et
administrativt fritak står der statusen i cellen er den samme, og faller bort
ved et statusbytte, som `personal.skriv_kalender_rader` gjør. Handlingen
`vurdering` (vurderingen av én plass, «Vis vurdering») er tatt bort
(Peder 3.12.2026, #672) og avvises nå som en ukjent forespørsel (`400`) før
tjenesterollen brukes. Motorens vurdering (`assessSlots`, `explainSlot`) og
celleklokken som skiller forslagets vakter fra manuelle (`vaktensOpphav`)
står i den delte koden og prøves i testene (`vurderingsgrunn.test.ts`,
`kladd.test.ts`, `fordelingsendepunkt.test.ts`):

- **`belastning`** (et tidsrom på høyst 731 dager): per vakttype og
  medarbeider vaktandelen, de ledige dagene (bare for utvalget; vises ikke)
  og antallet, og med en kladd med celler eller et beregnet forslag (også
  uten endringer) endringen (`change`: lagt til og fjernet, P7c) og antallet
  samlet etter publisering. Forventet antall etter regnes med
  fraværet og fritakene i planen etter, ikke før. Forventet antall og
  avviket er bare med for roller med myndighet over fritak.

Nettleseren viser et svar bare for forespørselen det ble hentet for
(`useServersvar`): et nytt tidsrom viser ingenting før det
nye svaret er kommet, og et svar for den samme som hentes på nytt eller ikke
kunne hentes, står merket som ikke bekreftet. Avviser endepunktet tilgangen
(401, 403, 404), fjernes svaret, og rollen bekreftes på nytt
(`bekreftTilgang`), så siden låses til den er bekreftet (P3).

**Celleklokken** (P7c, `*_personal_forslagets_celleklokke.sql`): en utløser
på `personal.kladder` gir forslaget et nytt tall fra
`personal.kladdrevisjoner` hver gang `forslag` skrives. Cellene forslaget
skrev, fikk lavere revisjoner; en celle som endres senere, får høyere. I
forslagets periode er en kladdcelle med revisjon over celleklokken derfor
endret for hånd etter forslaget (`vaktensOpphav` i `_delt/personal/kladd.ts`).
`personal.kladd_json` gir celleklokken med forslaget. Den er bare en
revisjon og avslører ikke noe om fritak.

### Låserekkefølgen

Den er den samme overalt: tilgangen (delt), oppsettet (delt), datoene
sortert, kladden (`personal.las_kladd`, rådgivende, så den gjelder også før
kladden finnes), publisert omfang (`for share` når kalenderen skrives, `for
update` ved publisering og tilbaketrekking), så radene og dørklokkene.
Publiseringen leser derfor kladdens datoer før den låser kladden, og avviser
den når kladden er endret imens. En planleggers endring tar kladden før
radene. `personal_endre_kalender_med_kladd` tar alle låsene i den rekkefølgen
før den kaller de to kommandoene, som tar de samme låsene igjen i samme
transaksjon. To uavhengige endringer venter dermed på hverandre i stedet for å gi
vranglås.

## Påminnelser og endringsvarsel (P6: A-NY-11, K-VAR-1–3, B7, B10)

`*_personal_paaminnelser.sql` (#640) bygger på de felles varslene på enheten
([enhetsvarsler.md](enhetsvarsler.md), #600). Personal lager ingen egen
utsending; den fører inn to formål, planlegger varslene og kontrollerer dem
rett før utsending.

### Formålene og valgene

| Formål | Valget i varselinnstillingene | Standard | Fristen | Adressen |
| --- | --- | --- | --- | --- |
| `kalender` | «Påminnelser om vakter og oppgaver», med tidspunktene under | av | 1 time | dagen i kalenderen i fagmiljøet (`#/kalender/dag/<dato>/<fagmiljø-ID>`) |
| `kalenderendring` | «Endringer i planen din» (B10) | av | 6 timer | «Min plan» i fagmiljøet (`#/kalender/mine/<fagmiljø-ID>`, som appen skriver om til `#/personal/min-plan/…`) |

Begge hører til funksjonen `personal`, så bare den som har kalenderen i et
eget fagmiljø, ser dem, og hvert varsel gjelder ett fagmiljø. Adressen har
fagmiljøet med, så et varsel om fagmiljø A aldri åpner kalenderen i B: arbeider
brukeren i B, tilbyr appen byttet til A (`Kalenderbytte`), og kalenderen i A
hentes først etter byttet, med databasens tilgangskontroll for A. Kan brukeren
ikke lenger velge A eller har ikke kalenderen der (avsluttet medlemskap,
funksjonen av), er adressen ukjent (K-SKJ-2), og ingenting om A vises
(`kalenderbytte` i `src/personaltilgang.ts`). Bryteren for
formålet er hovedbryteren: tidspunktene står, og varslene planlegges, men de
sendes bare når den står på.

**Oppgavetypene** er de aktive statusene med `highlighted` i oppsettet
(`reminderTasks` i `_delt/personal/reminders.ts`, `personal.er_oppgave`): i
piloten Vakt 1, Vakt 2 og Referent. Bare de som finnes i fagmiljøet, vises.
`personal.paaminnelser` har den enkeltes valg per fagmiljø og oppgavetype:
dager før (0–7) og klokkeslettet, høyst tre per oppgavetype.
`public.personal_paaminnelser(fagmiljø)` og
`public.personal_lagre_paaminnelser(fagmiljø, paaminnelser, forventet_versjon)`
krever bare kalenderen i fagmiljøet (`view`), og gjelder alltid den
innloggedes egne valg. Lagringen erstatter hele lista og planlegger på nytt i
samme transaksjon. Svaret har versjonen av valgene (`md5` av lista,
`personal.paaminnelsesversjon`); lagringen oppgir versjonen den bygger på, og
er valgene lagret et annet sted siden (en annen fane eller enhet), lagres
ingenting (`PT409`). Feilene har de samme meldingene som `reminderErrors`
(`22023`).

### Planleggingen

- **Bare det publiserte.** Påminnelsene regnes bare fra den operative
  kalenderen (`personal.oppforinger`), der en fordelt vakt etter publisert
  omfang ikke kan stå (P4a). Kladden leses aldri (K-VAR-2, K-KLA-1); den
  publiseres med de samme utløserne som alle andre endringer.
- **Egne.** Mottakeren er den som er medarbeideren (`personal.meg`): kontoen i
  ordinær drift, og i et testmiljø den som prøver kalenderen som den
  syntetiske medarbeideren med «Vis som» (`personal.varselmottakere`).
- **Tidspunktet** er dagen minus dagene før, med klokkeslettet i fagmiljøets
  tidssone (`at time zone`), så det følger sommertiden (K-VAR-1). Et
  klokkeslett som ikke finnes natten klokka stilles frem, blir det samme
  klokkeslettet etter overgangen.
- **Nøklene** er `p:<fagmiljø>:<bruker>:<dato>:<dager>:<ttmm>:<status>`, så én
  dag og alt for én mottaker kan erstattes med prefikset
  (`intern.erstatt_enhetsvarsler`): det som ikke gjelder lenger, avlyses, og
  det som er uendret, røres ikke. Statusen står sist fordi en medarbeider kan
  ha to oppgaver samme dag (flere statuser per dag), med påminnelse på samme
  tidspunkt; uten den ville den ene overskrive den andre (#1114, A1-08).
- **Når det planlegges.** Utløserne på `personal.oppforinger` legger hver
  celle der statusen eller tiden er endret, i en kø for transaksjonen
  (`personal.varselko`). En ny status får en ny ID; den gamle raden regnes da
  som fjernet og den nye som lagt inn (før #691 kom slike celler ikke i køen,
  så en påminnelse om en ny oppgave i en celle med en annen status ble ikke
  planlagt). Ved slutten av transaksjonen
  (`personal.varsler_ved_slutt`, utsatt) planlegges hver mottaker og dag på
  nytt, sortert, med låsen for mottakeren delt (`personal.las_paaminnelser`).
  Om mottakeren har valgt noen påminnelser, avgjøres etter at låsen er tatt:
  en lagring av valgene holder den eksklusivt til den er ferdig, så en vakt
  som publiseres mens den første påminnelsen lagres, venter på lagringen og
  planlegges med den (K-VAR-1). Lagringen tar låsen for oppsettet delt før
  sin egen, som kalenderen.
  Alt for en mottaker planlegges på nytt med låsen eksklusivt, etter nye valg
  og etter «Vis som»; alt i fagmiljøet etter et nytt oppsett og nytt innhold
  på låseskjermen (oppsettet holder sin egen lås eksklusivt). En endring
  eller et bytte avlyser dermed det gamle og planlegger det nye, og en
  planlegging av alt kan ikke lese kalenderen midt i en endring. En merknad,
  en lås eller et fritak alene planlegger ingenting.

### Kontrollen rett før utsending

`personal.varselkontroll` er formålenes kontroll. En påminnelse sendes bare når
mottakeren fortsatt har kalenderen i fagmiljøet og er medarbeideren,
registreringen fortsatt har den samme oppgaven, dagen ikke er passert, og
valget fortsatt står. Infrastrukturen kontrollerer i tillegg medlemskapet i
fagmiljøet, funksjonen, bryteren for formålet og enheten. Varslene stopper
derfor ved utlogging, sperring, avsluttet medlemskap og når valget slås av
(K-VAR-3); chatvarslene er uendret.

### Endringsvarselet (B10)

Går til den som har valgt det, når en annen endrer en av egne vakter eller
oppgaver fra i dag: en ny, fjernet eller flyttet oppgave, eller ny tid, også
ved publisering og tilbaketrekking. Egne endringer, andre statuser,
merknader, låsen og fritaket gir ikke varsel (K-VAR-2). Det er ett varsel per
mottaker og fagmiljø (`e:<fagmiljø>`), to minutter etter den siste endringen
(`personal.endringsvarsel_venting`), så en serie endringer gir ett.

Der `personal.varselinnhold` tillater det (B7, #691), sier teksten hva som er
endret siden forrige varsel (ordlyden i [personal.md](personal.md) §8.9),
aldri hvem som endret det:

- Køen samler for hver celle hva transaksjonen har gjort med oppgavene
  (`varselko.oppgaver_endring`: +1 for en gammel rad, -1 for en ny), og
  `personal.oppgaver_foer` regner ut oppgavene før transaksjonen, uansett
  rekkefølgen utløserne går i.
- Varselet som venter, har grunnlaget i `data.foer` (dato → oppgavene før);
  en ny endring før det er sendt, slår sammen grunnlagene (det eldste for hver
  dag gjelder) under en lås per mottaker og fagmiljø.
  `personal.oppgaveendringer` gir endringene fra grunnlaget til nå per dag og
  status: flere enn før er «fått», færre «tatt bort», like mange med andre
  tider «endret». Én endring nevner oppgaven og dagen, flere gir antallet.
  Gjelder alt én dag, åpner varselet dagen (`#/kalender/dag/…`).
- Summen ingen endring: ingenting planlegges, og kontrollen rett før
  utsending stopper et varsel som venter, fordi den regner endringene på nytt
  og sammenligner med kontrollsummen i `data.sjekk`, fra dagen varselet ble
  planlagt (`data.fra`), så et varsel som sendes etter midnatt, ikke stoppes
  fordi gårsdagen falt ut. Det samme skjer om mottakeren selv endrer den
  samme dagen før varselet er sendt.
- `data` kan ha høyst 2000 byte. Blir grunnlaget større (rundt hundre dager
  endret på én gang), er teksten nøytral til varselet er sendt (`data.stor`).

Uten raden er teksten nøytral («Planen din er endret»), som før.

### Låseskjermen (B7)

Varslene viser aldri kollegers navn, fravær, merknader eller fritak. Uten
avklaringen i [personal.md](personal.md) §3.4 for fagmiljøet viser
påminnelsen heller ikke oppgaven eller dagen: «Påminnelse fra kalenderen» og
«Du har en vakt eller oppgave i kalenderen. Trykk for å se den.» Når
avklaringen tillater det, fører en migrasjon inn en rad i
`personal.varselinnhold` med grunnlaget, og påminnelsene blir som «Vakt 1 i
morgen» med «Tirsdag 22. desember. Trykk for å se dagen.», og «Vakt 2 torsdag
3. desember» med «Trykk for å se dagen.». Nettleseren har ingen vei dit.
OUS Klinisk farmakologi og Sandkasse har raden fra 21.12.2026 (#691).

### I appen

`src/personal/paaminnelser/` eier valgene: `Paaminnelsesvalg` (tidspunktene
per oppgavetype, lastet ved behov gjennom `src/sidekode.ts` som
`Innstillinger` for formålet `kalender` i `VARSELFORMAL`) og
`Kalendervarsler` (de to formålene som to brytere nederst i fanen «Mine
vakter», uten egen bryter for enheten: å slå en på slår på enheten først, og
den står på bare når enheten er på; #687). Formålet er kontoens valg: et
avslag i «Min plan» gjelder alle enhetene, og påslag av enheten gjenopptar
de andre formålene kontoen har valgt. `Paaminnelsesvalg` har en kompakt
utgave bare for «Min plan» (`kompakt`); under bjella er den uendret. Begge stedene deler ett lager per innlogget bruker og
fagmiljø (`lager.ts`): et nytt fagmiljø eller en ny bruker får et nytt, tomt
lager, så de forrige valgene aldri vises der. Hver endring vises med en gang
og lagres én om gangen med versjonen fra forrige svar; en som er gått forbi
før den er sendt, sendes ikke, og en feil forkaster det som venter, stenger
valgene og henter dem på nytt. Lageret lever til økten slutter, så det som er
valgt, lagres ferdig også når man går fra siden (en feil ingen så, vises neste
gang); ved øktskiftet lukkes det med en gang, og hver lagring sendes bare med
innloggingen til kontoen den hører til (`src/auth/kontobundet.ts`).

## Vaktforespørslene (#1242, #1243)

`*_personal_vaktforesporsler.sql`; reglene i personal.md §6.7. Databasen
holder tilstanden, tilgangen og atomisiteten; reglene som trenger vaktfritaket
og kvalifikasjonene (hvem som kan ta vakten, rangeringen, fristene, om et
bytte er lovlig), regnes på serveren (`src/personal/foresporsler/motor.ts`
med `_delt/personal/vaktforesporsler.ts`), aldri i nettleseren.

**Tabellene** (ingen grunner, ingen fritekst):

| Tabell | Hva |
| --- | --- |
| `personal.vaktforesporsler` | Én forespørsel: art (`overtakelse`, `bytte`), initiativtakeren, vakten og (bytte) kollegaens vakt med revisjonene, sluttfristen, tilstanden (`aktiv`, `gjennomfort`, `avslatt`, `utlopt`, `ingen`, `trukket`, `ugyldig`, `bortfalt`, `for_sent`) og når den skal vurderes på nytt (`vurderes_kl`). Et bytte som venter på at kollegaen er tilbake (#1258), har når hen varsles (`varsles_kl`) og den ventede fristen (`forventet_frist`). Avsluttede slettes etter 30 dager |
| `personal.vaktforesporsel_mottakere` | Hvem som er spurt, svarfristen og om hens del er avsluttet (`avslatt`, `utlopt`, `uaktuell`). Slettes når forespørselen avsluttes |
| `personal.vaktforesporsel_vakter` | Vaktene en aktiv forespørsel binder (én aktiv per vakt, unik). Et bytte som venter på varslingen, binder bare initiativtakerens |
| `personal.mottatte_vaktforesporsler` | Bare tidspunktet for hver mottatte forespørsel om overtakelse, uten utfall og vakt, i 30 dager (rangeringen) |
| `public.personal_foresporselklokker` | Dørklokken per medarbeider (sanntid); radsikkerheten gir bare den innloggedes egne |

**Nettleseren** (`authenticated`, med funksjonen og `view`):
`personal_vaktforesporsler(fagmiljø)` gir de innkommende, byttene en kan svare
på mens en har fri (`ventende`, for seg, så en eldre app aldri viser dem som
innkommende), de en har sendt,
den innloggedes egne vakter som er bundet av en aktiv forespørsel (aldri
andres: en kollegas bundne vakt ser ut som enhver vakt som ikke kan byttes,
også i byttemålene og avslaget), tidssonen og om fagmiljøet er et testmiljø
(appen viser da prøvehjelpen for systemarkitekter); `personal_vaktforesporsel(fagmiljø, id)` gir én (lenken), eller at den
ikke lenger er aktiv for den innloggede; `personal_avsla_vaktforesporsel`,
`personal_trekk_vaktforesporsel` (`PT409` når den ikke er aktiv) og
`personal_vaktforesporsel_vist`. Hver forespørsel (`personal.vaktforesporsel_json`)
har navnet, tonen og ikonet til vakten og til linjene i mottakerens kalender
(`personal.statusmerke`), så appen tegner dem som pillene i kalenderen uten
oppsettet, og i et bytte profilbildet og kortnavnet til begge
(`personal.medarbeiderbilde`: stien bare for et aktivt medlem, som i
grunnlaget; `personal.kortnavn`: fornavnet, med etternavnets initial når en
annen i fagmiljøet har samme fornavn, som i kalenderen; en overtakelse har
aldri initiativtakerens bilde eller navn). Bare i et testmiljø har de en har
sendt, også `testmottaker` (den syntetiske medarbeideren som har
forespørselen nå, med svarfristen) til prøvehjelpen.

**Varslene** (`personal.vaktforesporsel_melding`): teksten i bjella står også i
deler (`tekstdeler` i hendelsen: `{"t": tekst}` eller `{"vakt": statusmerke}`),
så appen tegner vakten som en pille; i et testmiljø har hendelsen også `til`,
navnet på den syntetiske medarbeideren varselet gjelder. På enheten og i
e-posten er teksten ren og uten andres navn.

**Serveren** (`service_role`, med den innloggede som `bruker`):
`personal_vaktforesporsel_grunnlag`, `personal_opprett_vaktforesporsel`,
`personal_godta_vaktforesporsel` (med revisjonene serveren kontrollerte;
gjennomfører endringen atomisk med opphavet `vaktforesporsel` i historikken),
`personal_vaktforesporsel_steg` (spør neste, venter eller avslutter, med
forventet tilstand så to kjøringer aldri spør to), `personal_vaktforesporsler_forfalt`
(klokken) og `personal_vaktforesporsel_hopp` (prøvehjelpen, bare
systemarkitekter i et testmiljø).

**Bytter som venter på varslingen** (#1258, `*_personal_vaktbytte_utsatt_varsling.sql`):
har ingen rad i `vaktforesporsel_mottakere` før kollegaen varsles; `varsles_kl`
sier at de venter. Kollegaen (`motpart`) kan lese, godta og avslå dem.
`personal.reserver_vakter` binder vakter og avslutter samtidig andre bytter som
venter på dem (`bortfalt`); alt som binder en vakt, går gjennom den. Steget
`varsle` tar låsen på begge dagene, kontrollerer revisjonene, at serveren
vurderte det samme tidspunktet, og at ingen eldre forespørsel om den samme
vakten er klar (`forbi` er de serveren fant ikke er det), og gjør så varslingen,
fristen og bindingen i én transaksjon. To kjøringer samtidig gir én varsling.
Prøvd mot ekte Postgres med samtidige koblinger i
`personal-vaktforesporsler.samtidighet.test.ts` (trenger `OUSFAR_POSTGRES_URL`).

**Endringer i kalenderen** (utløserne på `personal.oppforinger`): tas en
bundet vakt bort eller endres, avsluttes forespørselen (`ugyldig`); en
endring hos den som har forespørselen nå, eller i et fagmiljø der en
overtakelse venter, gir ny vurdering. Et bytte som venter på varslingen,
vurderes på nytt når kalenderen til kollegaen eller initiativtakeren endres, og
faller bort (`bortfalt`) når kollegaens vakt er borte eller endret.

**Varslene:** kategorien `vaktforesporsler` i bjella (obligatorisk), formålet
`vaktforesporsel` for enhetene (obligatorisk, `enhetsvarsler.md`) og
e-postkøen `intern.epostko` med en nøkkel per hendelse og mottaker. Alt går
til kontoene som er medarbeideren (`personal.varselmottakere`, i et testmiljø
også «Vis som»), og kontrolleres rett før utsending
(`personal.vaktforesporsel_varselkontroll`).

## Gjentakelsene (#701, A1)

`*_personal_gjentakelse.sql` (docs/personal-aktiviteter.md §9.1–9.2):

- **Funksjonene** `personal-gjentakelser` (gjentakende medarbeiderstatuser)
  og `personal-aktiviteter` (felles aktiviteter) står i `public.funksjoner`
  uten godkjenning, så databasen nekter `utprøving` og `på` utenfor
  testmiljøene, også i OUS Klinisk farmakologi, der `personal` står på
  `utprøving` (trinn A). Hver av dem forutsetter `personal`.
  `*_personal_gjentakelse_utproving.sql` setter begge på `utprøving` i
  Sandkasse, og slår aldri på igjen det noen har slått av.
- **Regelen** er JSON med `frekvens`, `intervall`, `ukedager`,
  `manedsvalg`, `siste` og `slutt`, med startdatoen ved siden av.
  `personal.gjentakelsesfeil(start, regel)` gir den samme norske meldingen
  som `gjentakelsesfeil` i `_delt/personal/gjentakelse.ts`, eller `null`.
  `personal.gjentakelse_datoer(start, regel, fra, til)` gir forekomstene i
  et tidsrom på høyst 400 dager, stigende, og `22023` med meldingen for en
  ugyldig regel eller et ugyldig tidsrom. Antallet regnes fra starten, så et
  senere tidsrom gir de samme datoene som et tidligere. Ingenting av dette
  kan kalles fra nettleseren.
- **Fridagene** (#1159, `*_personal_gjentakelser_fridager.sql`,
  docs/personal-aktiviteter.md §9.2): regelen kan ha `fridager: true`
  («Også på fridager»). `personal.hoppes_over(regler, regel, dato)` sier om
  en gjentakelse hopper over datoen etter arbeidskalenderen i `regler`
  (`personal.dagtype`), likt `hopperOver` i `gjentakelse.ts`; fasiten
  `FRIDAGSFASIT` kjøres mot begge. `gjentakelse_datoer` er uendret, så
  forekomstenes identitet og `antall` ikke avhenger av kalenderen.
- **Fasiten** `src/__tests__/personal/gjentakelsesfasit.ts` (regnet ut
  uavhengig av motoren) kjøres mot TypeScript (`gjentakelse.test.ts`) og
  mot SQL (`gjentakelse.db.test.ts`), som også sammenligner de to for
  mange regler og tidsrom.
- **Dialogen** i appen (`src/personal/gjentakelse/`): `Gjentavelger`
  (hurtigvalg og «Tilpasset …»), `Gjentadialog` med oppsummering og de
  første datoene, og `Serievalg` («Bare denne dagen», «Denne og alle fremtidige»,
  «Hele gjentakelsen», med at tidligere datoer står). Statusene og aktivitetene
  bruker dem i A2 og B2.

## Gjentakende statuser (#701, A2)

`*_personal_statusserier.sql` (docs/personal-aktiviteter.md §2.3 og
§9.3–9.4). Alt krever funksjonen `personal-gjentakelser` i tillegg til
`personal` (`intern.krev_funksjon`, «Finnes ikke» ellers), og rollen som for
kalenderen: kollegaen lager, ser og endrer bare egne serier, planleggerne
alle. Uten funksjonen viser `personal.oppforing_json` ikke `serie`.

- **Begrenset materialisering.** Forekomstene er vanlige registreringer i
  `personal.oppforinger` med `serie`, fra i dag til og med i dag + 366
  dager i fagmiljøets tidssone (`personal.seriehorisont`, holdt lik
  `SERIEHORISONT_DAGER` av en prøve). Kalenderen, invariantene, kladden,
  fordelingen, vaktbelastningen, påminnelsene, endringsloggen og dørklokken
  virker dermed uendret; `serie` er med i revisjonen og dørklokken.
- **Tabellene.** `personal.statusserier` er én rad per serie (medarbeider,
  `materialisert_til`, `siste` dato serien kan gi, og `kilde`, raden
  serien ble laget fra), med
  innholdet i `personal.statusseriedeler`: deler uten overlapp med fra og
  med, eventuelt til og med, `anker` (der regelen telles fra) og regelen,
  status, tidsrom og merknad. `personal.statusserieunntak` har datoene som
  er `utelatt` ved lagringen, `slettet` eller `endret` for seg (med raden
  som ble løsrevet, `oppforing`), eller `hoppet_over` ved utvidelsen, med
  grunnen. `personal.statusseriehistorikk` er revisjonssporet: én rad for
  hver revisjon med hendelsen (`endring`, `unntak`, `gjenopprettet`,
  `utvidelse`, `avsluttet`), datoen, listen, hvem som endret og et bilde av
  unntakene etter revisjonen (`unntak`: dato, art, grunn og rad). Seriens
  revisjon er antallet revisjoner den har hatt (`personal.serierevisjon`:
  radene i sporet pluss `statusserier.ryddet`, de som er ryddet bort), så
  den øker for hver transaksjon som er committet, uansett rekkefølgen
  transaksjonene ble committet i. Hver ny revisjon går gjennom
  `personal.ny_serierevisjon`, som også ringer
  dørklokken med slaget `serier` ved slutten av transaksjonen
  (`personal.serieringer`), også når ingen celle er endret.
- **Kommandoene** sender hele den ønskede listen av deler:
  `public.personal_lagre_statusserie(fagmiljo, medarbeider, deler, kilde,
  utelat)` og `public.personal_endre_statusserie(fagmiljo, serie,
  forventet_revisjon, deler, kilde, utelat, unntak)` (`PT409` for en eldre
  revisjon; en tom liste stopper serien; `unntak` er unntakene fra i dag
  som `[{dato, art}]`, ved angre og gjør om: de som mangler, fjernes, og de
  som kommer tilbake, får grunnen og raden fra det siste bildet i sporet som
  hadde dem (`personal.tidligere_unntak`); grunnen kommer aldri fra
  klienten. En rad et gjenopprettet `endret` peker på, løsrives igjen og
  står, også om den har fått lås eller fritak i mellomtiden, og et
  `hoppet_over` står som det var; bare en vanlig endring vurderer det
  på nytt). `personal.sett_sammen_deler`
  beholder delene før i dag uansett hva som sendes, og bare nye deler
  prøves mot dagens oppsett (`personal.les_seriedeler`); en del som
  fortsetter det serien har, prøves ikke på nytt.
  `personal.skriv_statusserie` stemmer forekomstene av fra i dag som
  vanlige celler: den som stemmer, står (samme rad, revisjon og fritak);
  den samme statusen med ny tid eller merknad endres der den står og
  beholder fritaket; en annen status eller en dato serien ikke lenger har,
  fjerner forekomsten, også med fritak. Den første forekomsten (kilden) er
  en forekomst som de andre (#752,
  `20261207160000_personal_forste_forekomst.sql`); bare angre av
  opprettelsen (`kilde` `{dato, frigi: true}`) gir den tilbake som vanlig
  registrering. En ny serie som ikke tar med kildedatoen, avvises (22023
  «Gjentakelsen må ta med datoen den lages fra.»). En låst forekomst
  løsrives (`endret`), og det gjør også en forekomst serien ikke lenger
  kan endre etter dagens oppsett (`personal.serie_kan_ikke_endre`): en
  status som nå fordeles (en vakt), kollegaens egne sperrer, eller en ny
  tid eller merknad som bryter reglene. Den står da som den var, med
  grunnen i unntaket. Nye datoer skrives der cellen er tom og reglene
  tillater det. En dato gjentakelsen hopper over fordi den er en fridag
  (`personal.seriedato_hoppes_over`, med regelen i delen som dekker datoen
  og oppsettet som gjelder den dagen; ikke for perioder), får unntaket
  `hoppet_over` med grunnen «Dagen er en fridag.» i stedet for en
  registrering, og er aldri en konflikt. En forekomst som alt sto på en slik
  dag da regelen kom (20.12.2026), står til gjentakelsen endres neste gang;
  da regnes den som en dato serien ikke lenger har. En vanlig endring
  vurderer unntakene på nytt, så krysset «Også på fridager» legger
  forekomstene inn igjen. Låserekkefølgen er oppsettet, alle seriene som berøres
  (`for no key update`, etter id), datoene stigende
  (`personal.las_seriedager`) og så radene, også ved utvidelsen og
  avslutningen; kalenderkommandoene låser aldri serieraden, så de aldri
  venter på hverandre i ring. Revisjonen kontrolleres igjen når datoene er
  låst.
  Nye serier og nye datoer krever at medarbeideren er med i planleggingen
  fremover (`personal.aktiv_fremover`).
  `public.personal_statusserier(fagmiljo)` gir seriene som
  har datoer fra i dag. Klienten regner listen med `endreFra` i
  `_delt/personal/statusserier.ts` (takten og antallet bevart med samme
  regel) og legger kommandoen i kalenderens angreliste.
- **Ingen opptak og ingenting skrives over.** En eksisterende registrering
  blir bare en forekomst når den er seriens egen: `kilde` `{dato,
  revisjon}`, cellen brukeren startet fra, med det samme innholdet og
  revisjonen brukeren så (`PT409` ellers), som serien husker
  (`statusserier.kilde`), eller en rad serien selv løsrev og får tilbake
  ved angre og gjør om. En dato som er opptatt eller bryter
  reglene, gir `22023` med alle `konflikter` i detaljen, og ingenting
  lagres før brukeren har valgt dem bort (`utelat`). En status fra en
  felles aktivitet opptar ikke datoen (forekomsten overstyrer den), unntatt
  når datoen er valgt bort: da står statusen fra aktiviteten, og datoen blir
  `utelatt` (#1154; før fylte serien datoen likevel, så «Behold som unntak»
  ikke holdt for statuser fra aktiviteter). Ved utvidelsen blir
  en dato som er opptatt eller bryter reglene, `hoppet_over`, og serien får ny revisjon.
- **«Bare denne dagen».** En forekomst som endres eller slettes i kalenderen
  (utenfor en seriekommando), løsrives av utløseren
  `oppforinger_serieunntak`, blir et unntak og gir serien ny revisjon, så
  den ikke kommer tilbake. En registrering knyttes aldri til en serie av
  seg selv: angre av «Bare denne dagen» gir først cellen innholdet tilbake og
  kaller så `public.personal_gjenopprett_serieforekomst(fagmiljo, serie,
  dato, revisjon)` med revisjonen cellen fikk (`Kalenderdata.tsx`), og bare
  når datoen er et `endret` eller `slettet` unntak og innholdet stemmer
  med delen. Har dagen flere registreringer (#1028), er det den med seriens
  innhold som ikke alt er i en serie, som knyttes; revisjonen skiller to
  like, og de andre røres ikke. Svaret har hele dagen (`alle`, #1107).
  Låsen og fritaket alene endrer ikke forekomsten.
- **Dekningen.** `personal.utvid_statusserier()` skriver det som kommer
  innenfor horisonten, hver time med pg_cron (`personal-statusserier`),
  bare der `personal.serier_i_drift` (funksjonene ikke `av`) og for aktive
  medlemskap. Hvert fagmiljø går i sin egen deltransaksjon med kort
  ventetid på låsene (500 ms), og et opptatt fagmiljø hoppes over til neste
  gang. Låsene fra et fagmiljø som er utvidet, holdes til jobben er ferdig,
  men jobben venter aldri lenger enn den korte ventetiden på en lås. `personal.utvid_fagmiljoets_serier` låser først alle seriene, så
  alle datoene, og skriver til slutt. `public.personal_seriedekning(fagmiljo)` (vaktplanleggerne)
  utvider først og svarer `{dekning}`: den laveste `materialisert_til`
  blant seriene som pågår, eller `null`. Grunnlaget for forslaget har den
  samme dekningen (`personal.seriegrunnlag`, i `personal.forslagsgrunnlag`
  og dermed i avtrykket), og fordelingsendepunktet avviser et forslag
  forbi den (`allocationPeriodError`, 422); endres dekningen før lagringen,
  er forslaget foreldet (409).
- **Medlemskapet og oppbevaringen.** `personal.avslutt_medarbeider` avslutter
  seriene samme dag (`personal.avslutt_statusserier`: delene etter fjernes,
  `siste` settes, ny revisjon), og en ny innmelding gjenopptar dem ikke.
  En gjentakende felles aktivitet for utvalgte der ingen av dem er med i
  kalenderen etter dagen, slutter samme dag (`personal.avslutt_aktivitetsserie`,
  den samme som «Slett denne og fremtidige», med en føring `slettet` i
  aktivitetsloggen, #1114). Ryddingen gjelder hele serien uansett hvem som
  avslutter: `personal.aktivitetsopprydding` gir `personal.aktivitetsmyndighet`
  myndighet bare mens den kjører. En aktivitet den som sluttet, eier, står
  videre og kan endres eller overføres av den lokale administratoren.
  `personal.rydd_statusserier(grense, logg_grense)` låser seriene etter id,
  fjerner deler og unntak som sluttet før grensen (også i bildene som står
  igjen) og revisjonssporet før logggrensen (uten den: grensen), teller de ryddede revisjonene i `ryddet` så revisjonen
  er uendret, og fjerner serier uten noe igjen.
- **Hva som kan gjentas** (`personal.kan_gjentas`, som `kanGjentas`):
  aktive statuser uten bemanning i oppsettet, ikke «én per dag» og ikke
  fremhevet. Aldri vakter, lås eller administrativt fritak.
- **Appen** (`src/personal/gjentakelse/`, #752): «Gjenta»-feltet i
  statusboblen (`Statusgjentakelse.tsx`), vanlig redigering og sletting av
  en forekomst med valget av omfang (`Serieredigering.tsx`, med bare de
  endrede feltene, `endreFra`), oversikten «Gjentakelser» i filterlinjen
  (`Gjentakelsesliste.tsx`), og `useSerieoperasjon` med alle konfliktene
  og angre og gjør om (`leggTilSteg` i `Kalenderdata.tsx`); se
  personal-aktiviteter.md §11.
- **Prøvene**: `statusserier.db.test.ts` (opptak og kilde, konflikter,
  «Bare denne dagen» og gjenopprettingen, angre og gjør om med unntakene, deler
  med takt og antall, historiske deler, fritak og lås, utvidelse og
  dekning i grunnlaget og avtrykket, revisjonssporet og dørklokken,
  ryddingen, et oppsett der statusen nå fordeles, angre og gjør om av
  `hoppet_over` og av en løsrevet rad som har fått ny lås eller nytt
  fritak, kladden, kollegaen,
  medlemskapet, skjermingen og pariteten),
  `statusserier.test.ts` (listen), `statusgjentakelse.test.tsx` (boblen,
  listen og angre), `kalenderdatakilde.test.tsx` (gjenopprettingen etter
  angre), samtidigheten mot ekte Postgres i `personal-aktiviteter.samtidighet.test.ts`
  (to serieendringer, celle mot serie i begge rekkefølger uten vranglås,
  ny serie mot celle, revisjonen når to endringer committes i omvendt
  rekkefølge, og utvidelsen før et forslag mot en annen serie), fasitene i `fordelingsfasit.test.ts` og
  tilgangsmatrisen.
## Fraværsperioder og forløp (#843, #849)

`*_personal_fravaersperioder.sql` og `*_personal_periodestatuser.sql`
(docs/personal-aktiviteter.md §14).

- **Oppsettet.** `period` på en status (`fixed`/`open`) og
  `periodsBridgeDaysOff` i reglene kontrolleres av `personal.oppsettformfeil`
  (formen) og `personal.oppsettfeil` (bare statuser som kan gjentas, også
  Opplæring, som `validateRules`). Migrasjonene gir Borte, Ferie, Ønske om
  fri, Opplæring og Forskning feltet i hvert fagmiljø med en ny versjon fra i
  dag, og `periodsBridgeDaysOff` i OUS Klinisk farmakologi og Sandkasse.
- **Perioden er en statusserie** i fast form (én del, «hver dag», slutten i
  delens `til`), så alle kommandoene, unntakene, konfliktene og
  materialiseringen under «Gjentakende statuser» gjelder uendret. Ingen ny
  tabell og ingen ny kommando.
- **Omgjøringen** (`personal.gjor_om_til_perioder`, #843/#849) er fjernet
  av `*_personal_konsolider_perioder.sql`; normaliseringen under er den
  eneste sammenslåingen, og konsolideringen («Konsolideringen av eksisterende
  data» under) gjorde det samme for data fra før.
- **`public.personal_forlop(fagmiljo, fra, til)`** gir forløpene (samme
  status på dager etter hverandre i den operative kalenderen) som berører
  tidsrommet, med den faktiske starten og slutten utenfor det, og `apen` når
  det siste er en forekomst av en serie uten slutt. Med `periodsBridgeDaysOff`
  går et forløp over dager uten arbeid som er tomme for medarbeideren (#849,
  som `periodenesBrodager` i appen, før og etter i dag likt, #989), fra #951 bare etter regelen for oppholdet
  (`personal.kjeden_bindes`, under). Lesing med rollen `view`. Klienten bruker den til
  sluttdatoene i visningene (`forlop.ts`).
- **Prøvene**: `perioder.db.test.ts` (se under), `fravaersperioder.test.ts`
  og tilgangsmatrisen.

### Den felles periodemodellen (#860 A)

`*_personal_generelle_perioder.sql` (docs/personal-aktiviteter.md §14.6).

- **Oppsettet.** `period` er borte; `indefinite` (boolsk) sier at en periode
  av statusen kan gjelde på ubestemt tid, bare for statuser som kan gjentas
  (`personal.oppsettformfeil`, `personal.oppsettfeil`, som `validateRules`).
  Migrasjonen gir hvert fagmiljø med `period` en ny versjon fra i dag uten
  feltet, med `indefinite: true` der det var `open`.
- **`personal.normaliser_perioder(fagmiljo, medarbeider, fra, til)`** (ikke
  for roller; kan kalles fra en migrasjon) gjør periodene rundt tidsrommet
  om til normalformen, for én medarbeider eller alle (uten `medarbeider`), og
  gir antallet endrede serier og registreringer (0 når normalformen står,
  uten ny revisjon). Kjernen (`personal.normaliser_perioder_kjerne`) gir også
  datoene der en registrering er endret. Bare der `personal-gjentakelser` er
  på eller i utprøving. Låser seriene og datoene med `skip locked`: det en
  annen transaksjon holder, normaliseres neste gang. Tømte serier
  (`personal.tom_serie`) slettes aldri. En serie uten slutt er en
  serieperiode bare der statusen kan gjelde på ubestemt tid
  (`personal.ubestemt_tid`, i `personal.periodeform_deler`); en slik står og
  forlenges bare bakover (den finnes blant alle seriene i kjeden, så en
  enkeltdag etter det som er skrevet, avslutter den ikke; den dagen står uten
  serie, og forløpet slutter der til serien er skrevet videre).
- **Skrivestiene.** `public.personal_endre_kalender` (og dermed
  `personal_endre_kalender_med_kladd`) normaliserer per medarbeider rundt
  cellene og svarer også med cellene normaliseringen endret.
  `personal_lagre_statusserie` og `personal_endre_statusserie`
  normaliserer når serien var eller er en serieperiode
  (`personal.etter_serieskriving`), og svarer med serien før
  normaliseringen, så et utdatert angre avvises (`PT409`).
  `personal.skriv_statusserie` lar en serieperiode ta inn en registrering
  med den samme statusen. Merknadene slås aldri sammen (#879): en
  opplysning gjelder når bare den ene har den, og ulike merknader eller
  klokkeslett samme dag avvises uten valget fra
  `personal_endre_perioder` (`valg.merknad`, `valg.tid`, gitt videre i
  transaksjonen som `personal.periodevalg`). Cellene skrives som før med
  innholdet planen har regnet ut.
- **`public.personal_forlop`** går også over unntak i serien til
  registreringen på en av sidene, og gir `serie` (når hele forløpet er én),
  `unntak` og `opplysninger` (merknader og klokkeslett med spennene).
- **Oppholdet over fridagene** (#951, `*_personal_opphold_over_fridager.sql`,
  docs/personal-aktiviteter.md §14.1). `personal.kjeden_bindes`, som både
  normaliseringen og `personal_forlop` bruker, binder to registreringer med
  den samme statusen over tomme brodager bare i den samme serien, i en
  uttrykkelig periode (`personal.uttrykkelige_perioder`, se under), eller med
  minst `personal.arbeidsdager_ved_opphold()` (2, som
  `ARBEIDSDAGER_VED_OPPHOLD` i forlop.ts) sammenhengende arbeidsdager med
  statusen rett inntil fridagene på hver side
  (`personal.arbeidsdager_inntil`: fridager i kanten med statusen hører til
  oppholdet, letet gjennom i inntil 31 dager; neste fridag eller en dag uten
  statusen stopper tellingen). Funksjonen avgjør dag for dag og stopper ved
  første dag som avgjør, så et fredag/mandag-par koster noen få oppslag (en
  prøve i `perioder.db.test.ts` holder det). Dager imellom som bare er unntak
  i serien, og direkte etterfølgende dager, binder som før. Lagrede
  perioder er serier og binder som før.
- **Helgene som sto** (#953, `*_personal_helgene_etter_regelen.sql`): en
  kontrollert datamigrasjon fjernet registreringene på lørdager og søndager
  (ikke låste eller fra aktiviteter, bare med `periodsBridgeDaysOff`) der
  ikke torsdag, fredag, mandag og tirsdag rundt helgen hadde den samme
  statusen. Dagene etter den første fjernede helgen i en serie ble løsrevet
  (som en serieoperasjon, så de fjernede dagene ikke ble unntak som bandt
  dem sammen igjen), og `normaliser_perioder_kjerne` bygde periodene på
  nytt. Den avbryter ved avvik: en serie uten slutt som ville miste en helg,
  andre registreringer som er endret, nye registreringer på arbeidsdager,
  helger som står igjen, eller en normalisering som ikke er ferdig.
- **Fridager uten feste** (#1109, `*_personal_perioder_helgekanter.sql`,
  docs/personal-aktiviteter.md §14.1). `personal.fridag_uten_feste(fagmiljo,
  medarbeider, status, bro, serier, dato)` sier om en fridag har mistet
  arbeidsdagen den var bundet til: den nærmeste arbeidsdagen før eller etter
  (over høyst 31 fridager, som `kjeden_bindes`) er et unntak i en av seriene
  og har ikke statusen. Aldri for en arbeidsdag eller en dag i en uttrykkelig
  periode, og bare med `periodsBridgeDaysOff`.
  `personal.normaliser_perioder_kjerne` fjerner slike registreringer i
  serieperioder rundt tidsrommet (to uker til hver side) før kjedene bygges,
  uten unntak i serien, teller dem i svaret (`antall`, `datoer`), og fyller
  dem ikke inn igjen så lenge arbeidsdagen mangler. Låste registreringer og
  de fra aktiviteter står. `normaliserPerioder` i domenet gjør det samme
  (`fjernes`), holdt lik av prøven i `perioder.db.test.ts`. Eksisterende data
  røres ikke av migrasjonen; regelen virker ved neste endring i perioden.
- **Den samme lagringen to ganger** (#1109,
  `*_personal_lagring_gjentas_ikke.sql`). `personal.skriv_kalender_rader`
  setter ikke inn en ny registrering (`oppforing: null`) av en status som kan
  stå flere ganger samme dag, når en lik alt står (samme medarbeider, dato,
  status, klokkeslett, merknad og lås, ikke fra en aktivitet): svaret er
  den som står. `public.personal_lagre_statusserie` svarer med en serie som
  alt står slik lagringen ville gitt (de samme delene, unntak bare på
  datoene i `utelat`, og minst én registrering skrevet eller ingen å skrive
  ennå), i stedet for å lage en serie til. Ingen nøkkel fra klienten trengs,
  så eldre klienter, et dobbeltklikk, et nytt forsøk og to faner dekkes likt.
- **`personal.uttrykkelige_perioder`** (#951): én rad (medarbeider, status,
  fra, til) per periode brukeren har laget dag for dag over fridager
  (`uttrykkelig` i `personal_endre_perioder`). For vakter, som aldri er
  serier, er raden det eneste som holder perioden sammen. Raden gjelder så
  lenge minst én dag i tidsrommet har statusen i kalenderen eller i kladden
  (`personal.uttrykkelig_har_dager`; vakter etter det publiserte står bare i
  kladden). De utsatte triggerne `oppforinger_uttrykkelige_perioder` og
  `kladdceller_uttrykkelige_perioder` (`personal.rydd_uttrykkelige_perioder`,
  kjørt ved slutten av transaksjonen, så publiseringen som flytter
  kladdcellene til kalenderen ikke tar perioden med seg) sletter den med den
  siste dagen (også når kladden forkastes og i oppbevaringsryddingen), og
  `personal_endre_perioder` sletter en som ikke har noen dag. Ingen tilgang
  for roller; RLS på. `personal_forlop` gir radene som berører et forløp som
  `uttrykkelig: [{fra, til}]`, og kladden (`personal.kladd_json`, bare for
  dem som ser kladden) radene med dager i kladden som `uttrykkelige:
  [{medarbeider, status, fra, til}]`; appen (`forlopRundt`, `useForlop`)
  binder med dem som databasen.
- **Prøvene**: `perioder.db.test.ts` (oppsettet og migrasjonsblokken,
  normaliseringen lik TypeScript, skrivestiene, unntakene, sammenslåingen,
  angre, Opplæring over helgen og forløpene) og `perioder.test.ts`.


### Periodeendringen (#860 B)

`*_personal_endre_perioder.sql` (docs/personal-aktiviteter.md §14,
A-PER-06).

- **`public.personal_endre_perioder(fagmiljo, endring, valg)`** lagrer en
  periodeendring fra statusboblen, dra, håndtakene eller markeringen
  (planen i `_delt/personal/periodeplan.ts`) i én transaksjon: cellene (som
  `personal_endre_kalender`, med `kladd_ut`/`kladd_inn` som `_med_kladd` for
  vaktplanansvarlige), kladden (som `personal_endre_kladd`) og seriene
  (`{art: 'ny', deler, utelat}` eller `{art: 'endre', serie, revisjon,
  deler, unntak, utelat}`), i den rekkefølgen; ved `endring.angre` seriene
  først. Hver del går gjennom de vanlige funksjonene, så rettighetene,
  reglene, kladden, publiseringen, revisjonene og normaliseringen gjelder
  uendret. Feiler én del, lagres ingenting.
- **Kontrollene (B1).** En annen medarbeiders celle endres bare når den står i
  `overtakelser` og `valg.overtakelse = 'bekreft'` (ellers `42501`, også for
  kollegaer). En egen annen status erstattes bare med `valg.andre =
  'erstatt'` (`22023`). Cellene og seriene gjelder periodens medarbeider og
  status; en serie hos en annen medarbeider avvises (`42501`). Med
  `endring.angre` kan andres celler bare settes tilbake, aldri fjernes uten
  bekreftet overtakelse, og status- og valgkontrollene gjelder ikke.
  Med flere statuser samme dag leses periodens egen status (`b_status`) først
  når cellene før og etter perioden sammenlignes, så en annen status samme dag
  ikke blir tatt for perioden (#1114, A5-10).
- **Låsene** tas først i den felles rekkefølgen («Låserekkefølgen»):
  oppsettet, seriene (`for no key update`, etter ID), alle datoene sortert
  (cellene, kladden og seriene fra i dag til horisonten), kladden. En
  foreldet revisjon gir `PT409` som ellers, og datoer en serie ikke kan få,
  `22023` med konfliktene. Svaret er `{oppforinger, kladd?, serier}`.
- **Klienten**: `src/personal/perioder/periodelagring.ts` (kallet, og angre og
  gjør om som ett steg) og `periodeendring.ts` (`usePeriodeendring`). Den
  henter `personal_statusserier` bare når funksjonen `personal-gjentakelser`
  er på, og først når en plan trenger seriene (en forhåndsvisning eller
  flervalget), ikke ved hver montering (#900).
- **Prøvene**: `periodeendring.db.test.ts`, `personal-aktiviteter.samtidighet.test.ts`
  («når en periodeendring lagres samtidig med en annen endring») og tilgangsmatrisen.

### Perioden som én status (#900)

`*_personal_perioder_som_en_status.sql` (docs/personal-aktiviteter.md §14.7,
A-PER-11 og A-PER-12).

- **En annen status for hele perioden.** `endring.bytter = {status, fra,
  til?}` sier hvilken status endringen erstatter, og i hvilket tidsrom. Der
  slipper den egne gamle statusen kontrollen `valg.andre` (den nye
  statusen er bestilt), og en serie med den gamle statusen kan endres når den
  er merket `fase: 'for'`. Utenfor tidsrommet og for andre statuser gjelder
  kontrollene som før; et tidsrom uten gyldige datoer eller med den samme
  statusen avvises (`22023`).
- **Uttrykkelige perioder** (#951). `endring.uttrykkelig = [{status, fra,
  til}]` er periodene brukeren lager, flytter eller utvider dag for dag over
  fridager (før i dag), og den gamle perioden, så Angre setter den sammen
  igjen. Planen sender dem bare når de finnes. De lagres i
  `personal.uttrykkelige_perioder` før cellene, så dagene blir én periode
  over fridagene uansett antallet arbeidsdager på hver side, også for vakter
  og etter lagringen. En annen
  status enn periodens eller ugyldige datoer avvises (`22023`).
- **Rekkefølgen** er fasene `for` (den gamle statusens serie frigis), cellene,
  kladden og `etter` (de nye seriene). Uten `fase` er en serie `etter`, og
  med `endring.angre` `for`, som før. Svaret har seriene i rekkefølgen de ble
  sendt.
- **`public.personal_endre_perioder_flere(fagmiljo, endringer)`** tar 1–50
  `{endring, valg}` (flervalget, `periodelagring.ts` `endreAlle`), tar
  låsene for alle først (`personal.las_periodeendringer`: oppsettet, alle
  seriene etter ID, alle datoene sortert, kladden) og kjører dem etter
  hverandre i én transaksjon. Feiler én, lagres ingenting. Svaret er en liste
  med svarene. Angre og gjør om går gjennom den samme funksjonen.
- **Prøvene**: `periodebytte.db.test.ts` (serie til serie med merknad og
  unntak, celler til celler, mellom lagene, avvisning uten eller utenfor
  `bytter`, flere medarbeidere og samme serie i ett steg, og en feil som
  ruller alt tilbake).

### Konsolideringen av eksisterende data (#860 E)

`*_personal_konsolider_perioder.sql` (docs/personal-aktiviteter.md §14.4).

- **`personal.konsolider_perioder(fagmiljo)`** (ikke for roller; for
  migrasjonene og prøvene) kjører `personal.normaliser_perioder` for hver
  medarbeider over hele datoområdet og kontrollerer i samme transaksjon mot
  et øyeblikksbilde fra før. Avvik stopper med antallet per kontroll og ingen
  enkeltrader: en registrering som forsvant eller fikk annet innhold
  (`forsvunnet`, `endret`; innholdet er status, tid, merknad, lås, fritak,
  aktivitet og oppsettversjon), en ny registrering utenfor en tom dag i en
  serieperiode med periodens status (`nye_utenfor_perioder`), et unntak som
  forsvant inne i en periode uten at dagen har fått periodens status
  (`unntak_borte`), et nytt unntak (`nye_unntak`), andre deler i en serie
  uten slutt enn en tidligere start (`ubestemt_endret`), revisjonsspor som
  forsvant (`spor_borte`), endret kladd eller publisering, og en ny kjøring
  som endrer noe (`omkjoring`). Gir samletallene (registreringer, endret,
  koblet, brodager, trimmede unntak, serier). Hjelperne
  `personal.konsolidering_avtrykk_*` gir avtrykkene av kladden,
  publiseringene og seriene.
- **Migrasjonen** kjører den der `personal-gjentakelser` er på eller i
  utprøving. Den er tapsfri (ingen registrering slettes eller endres i
  innhold) og trenger ikke tilbakeføring. Tørrkjørt i produksjonen
  10.12.2026 uten avvik, bare med samletall.
- **Prøvene**: `periodekonsolidering.db.test.ts` (vernet mot hvert avvik med
  en normalisering byttet ut i en transaksjon som rulles tilbake, og et
  syntetisk utgangspunkt med alle tilfellene, tapsfritt og stabilt ved
  omkjøring).

### Perioder, gjentakelser og aktiviteter med flere statuser samme dag (#1028)

`*_personal_flere_statuser_perioder.sql` (etappe D). Uten kombinasjonene i
katalogen (`combinesWith`, `repeatable`) er alt som før: `personal.kan_kombineres`
er usann for alle par, så en dag har én status.

- **Gjentakende statuser** (`personal.skriv_statusserie`): en forekomst legges
  ved siden av registreringene den kan kombineres med. Den kobles til en
  registrering med samme status (eller tar ut en den ikke kan kombineres med)
  som før; en status som kan forekomme flere ganger samme dag (Møte,
  Undervisning), legges til ved siden av den som står. Står det en
  registrering den ikke kan kombineres med, er dagen en konflikt med grunnen
  «Dagen har alt en registrering (status)». En periode med Møte over et møte
  med en annen merknad eller tid legges også ved siden av det, som
  forhåndsvisningen viser.
- **Sammenslåingen** (`personal.normaliser_perioder_kjerne`) slår bare sammen
  statuser som høyst forekommer én gang per dag: hvert Møte og hver
  Undervisning er en egen registrering, aldri en periode.
  `personal.kjeden_bindes` tar statusen som parameter (dagen kan ha flere).
- **Forløpene** (`public.personal_forlop`, i appen `forlopRundt` med
  `Kjent.flere`): for en status som kan forekomme flere ganger samme dag, er
  hver registrering sitt eget forløp, og bare dagene i den samme serien hører
  til det. To møter på dager etter hverandre er to forløp, ikke én periode.
- **Periodeendringen** (`public.personal_endre_perioder`): kravet om valget
  `andre: 'erstatt'` gjelder registreringen som tas ut. I registreringsformen
  er det statusen til `oppforing`, eller den første av `erstatter` med en annen
  status enn perioden; i celleformen som før. Andre statuser dagen har, står.
- **Statusene fra aktiviteter** (`personal.avstem_aktivitetsstatuser`): en
  status fra en aktivitet står ved siden av de egne statusene den kan
  kombineres med, og viker for dem den ikke kan kombineres med. Flere
  aktiviteter samme dag gir hver sin status (`personal.aktivitetsstatuser`)
  så lenge de kan stå sammen med statusene fra aktivitetene foran
  (klokkeslett, tittel); avstemmingen kobler hver status til sin forekomst
  (rot og dato), så en endret eller slettet aktivitet bare rører sin. Et eget
  Møte og et Møte fra en aktivitet står begge (Møte kan forekomme flere ganger
  samme dag).
  `personal.aktivitetsstatus_for_endring` tar ut bare aktivitetsstatusene den
  nye statusen ikke kan kombineres med, og den nye utløseren
  `oppforinger_aktivitetsstatus_etter_bytte` gir dem tilbake når en egen
  status byttes til en annen (som ved sletting).
- **Kalenderabonnementet** (`public.personal_kalenderabonnement_hent`): de
  egne registreringene kommer i visningsrekkefølgen per dag. Hver
  registrering blir sin egen hendelse; to med samme status samme dag (to
  møter) får hver sin stabile UID (`abonnementshendelser`). Når aktivitetene
  er med, står ikke statusen en aktivitet gir i tillegg (bare aktiviteten).
- **Appen**: `Periodeendring.celler` har hele dagen før og etter (`for` og
  `etter` er lister), og periodeplanen (`planleggPeriode`) viser i `andre`
  hver registrering perioden tar ut. `periodelagring.ts` sender hver
  registrering med sin revisjon.
- **Prøvene**: `flerestatuser.perioder.db.test.ts` (perioder ved siden av
  andre statuser og over flere med valget, med angre og gjør om, gjentakende
  statuser, sammenslåingen og aktivitetsstatusene), de nye prøvene i
  `periodeplan.test.ts` og `kalenderabonnement.db.test.ts`.

## Felles aktiviteter (#701, B1)

`*_personal_aktiviteter.sql` (docs/personal-aktiviteter.md §3–4 og §9.5).
Tabellene er tomme, og ingen av dem har rettigheter for nettleseren.

- **Porten:** hver funksjon krever selv tilgangen til kalenderen
  (`personal.krev_tilgang`, eller `personal.krev_skrivetilgang` med
  tilgangslåsen og `read committed` for kommandoene) og så funksjonen
  `personal-aktiviteter` (`intern.krev_funksjon`), ellers `P0002`.
  `personal.kan` har tre nye handlinger, som `MATRIX` i permissions.ts:
  `createActivity` for alle rollene, `manageActivities` og
  `transferActivity` for den lokale administratoren. Eieren administrerer
  egne serier så lenge hen har tilgangen. Myndigheten utledes i én funksjon,
  `personal.aktivitetsmyndighet(omfangstype, fagmiljø, gruppe, eier,
  bruker)`, så gruppeomfanget (§9.7) bare skal inn der.
- **Kategoriene** (`personal.aktivitetskategorier`) er rader per omfang med
  stabile nøkler. Uten rader gir `personal.kategorier_json` standarden
  (`mote`, `sosialt`, `paaminnelse`, `informasjon`, som `STANDARDKATEGORIER`
  i `_delt/personal/aktiviteter.ts`), og den første kommandoen i omfanget
  fører dem inn.
- **Seriene** (`personal.aktivitetsserier`) er én rad per segment: `start`
  er ankeret regelen regnes fra, `gyldig_fra` og `slutt` klipper segmentet,
  og `rot` er den samme gjennom delingene. En forekomst er
  `<rot>:<opprinnelig dato>`. Unntakene (`personal.aktivitetsunntak`) er
  `slettet`, `endret` med alle feltene for forekomsten, eller `utlost`: en
  brukt identitet (forekomsten står for seg selv, eller er fjernet etter
  oppbevaringstiden), som aldri regnes ut igjen, følger med gjennom delinger
  og nye gjentakelser og ikke kan gjenopprettes. Hver rot har én rad i
  `personal.aktivitetsrotter` med revisjonen. En utløser
  kontrollerer hver rad med de samme meldingene som `aktivitetsfeil` i
  domenet (tekstene som merknadene: lengde og fødselsnummer), og
  målgruppen bare når den lagres eller endres, så en kontosletting aldri
  stoppes.
- **Forekomstene** regnes ut virtuelt (`personal.aktivitetsforekomster`,
  med `personal.gjentakelse_datoer` i biter på høyst 300 dager), også
  `endret`-unntak som er flyttet inn i tidsrommet. Genererte forekomster på
  fridager gjentakelsen hopper over, er ikke med (`personal.hoppes_over`
  med `personal.oppsettspenn`, #1159); `personal.aktivitetsdatoer` er
  uendret, så en forekomst som er endret eller flyttet til en fridag, står.
  `segmentforekomster` og `forekomsterI` i appen gjør det samme.
- **Lesingen:** `personal_aktiviteter(fagmiljø, fra, til)` gir
  forekomstene som angår «meg» (`personal.meg`, så «Vis som» virker),
  med stillingen vurdert per dag og bare dagene personen er med i
  kalenderen (`personal.aktiv_paa`, #1106).
  `serie`, `opprinnelig` og `revisjon` følger bare med når den innloggede
  kan endre (`kan_endre`). `personal_aktivitetsserier(fagmiljø, fra, til)`
  gir administrasjonen egne segmenter, eller alle for den lokale
  administratoren, med kategoriene og myndigheten: radene med datoer i
  tidsrommet, og radene med en forekomst flyttet inn i det, også til før
  ankeret. Høyst 400 dager.
- **Kommandoene** sender revisjonen klienten så: `personal_opprett_aktivitet`,
  `personal_endre_aktivitet` og `personal_slett_aktivitet` med omfanget
  `bare_denne`, `fremtidige` eller `hele`, `personal_gjenopprett_aktivitet`
  (fjerner unntaket, så forekomsten følger serien igjen),
  `personal_overfor_aktivitet` (bare lokal administrator) og
  `personal_angre_aktivitet` (under). Hver kommando låser roten i
  `personal.aktivitetsrotter` og så radene i fast rekkefølge
  (`personal.las_rot`), og revisjonen der stiger ved hver kommando og står
  også når alle radene er borte (etter en angret ny aktivitet), så en eldre
  kommando alltid gir `PT409`, også en endring et annet sted i serien, og to
  samtidige kommandoer på forskjellige deler venter på hverandre. Før
  loggføringen kontrollerer `personal.krev_rotinvariant` hele roten: ingen
  segmenter overlapper, og en identitet som står for seg selv, regnes ikke
  også ut i et segment (`23514`).
  Svaret er `{serier, logg}`: radene i roten den innloggede kan administrere
  (med `grense`, under) og loggføringen. En ny aktivitet begynner tidligst i
  dag; ingen kommando endrer en dato før i dag, og en enkelt aktivitet som er
  passert, står.
- **Omfanget:** «Denne og alle fremtidige» gjelder roten fra datoen
  forekomsten som ble åpnet, faktisk har (`personal.forekomst`), også når den
  er flyttet; «Hele gjentakelsen» fra i dag, og overføringen fra datoen den får.
  Klienten sender den opprinnelige datoen for begge valgene, og omfanget
  gjelder også når den eneste fremtidige forekomsten er flyttet fra før i
  dag. De senere segmentene følger med, og en serie deles bare når den har
  forekomster før delingsdatoen. Med samme gjentakelse og dato endres bare
  feltene som er endret (`personal.endrede_felt`), i segmentene, i de
  endrede forekomstene og i radene som står for seg selv i omfanget:
  forankringen, fasen, antallet, datoene og eierne står. En ny gjentakelse
  eller dato erstatter den åpnede forekomsten, slår de senere segmentene
  sammen med det nye, og avvises (`22023`) over et bytte av eier, eller når
  delen ikke har noen forekomst fra datoen. Omfanget stopper ved det første
  senere segmentet den innloggede ikke kan administrere
  (`personal.myndighetsgrense`): en eier endrer eller sletter da sin del, og
  den andres står. Svarene gir grensen som `grense`, så serievalget sier hvor
  langt valget gjelder (§2.1).
- **Flyttede forekomster** følger datoen de faktisk har. «Bare denne dagen»
  krever bare at den faktiske datoen er fra i dag. En forekomst som ligger på
  den andre siden av en deling, sletting eller overføring enn datoen den
  faktisk har, løses ut som en egen rad uten regel i roten, med den samme
  identiteten (`opprinnelig`, `personal.los_forekomst`), og får eieren for
  den faktiske datoen; en flyttet fra før datoen til etter den slettes med
  resten. Raden kan ikke «følge serien igjen». En aktivitet uten eier
  (kontoen er slettet) forvaltes bare av den lokale administratoren.
- **Angre og gjør om** (`personal_angre_aktivitet(fagmiljø, logg)`) er en ny,
  validert kommando som gir radene loggføringen rørte, bildet fra før den
  (`personal.radinnhold` sammenligner radene uten revisjon og tidspunkt):
  bare når hver av dem står som loggføringen etterlot den (`PT409`), bare når
  endringen gjaldt en dato fra i dag (`22023`), og med myndighet over hver
  av dem nå og i bildet (`42501`). De andre radene i roten røres ikke, så
  flere steg kan angres etter hverandre, og en annen eiers endring av sin
  del stopper ikke angringen. Bryter resultatet invarianten for roten, gir
  den `PT409`. Den logges som `angret`; gjør om er det samme mot den.
- **Loggen** (`personal.aktivitetslogg`) er uforanderlig, lagrer kontoene
  uten navn, og leses av eierne av et segment i roten og den lokale
  administratoren (`personal_aktivitetslogg`). Andre enn den lokale
  administratoren ser bare loggføringene som endret delene de eier, og
  bildene bare med dem. Ved kontosletting nulles eieren, den som opprettet og
  den som handlet, også i bildene (`personal.aktivitetslogg_uten_konto`, den
  eneste endringen loggen tillater).
- **Historikken og gjenopprettingen (#957,
  [personal-aktiviteter.md](personal-aktiviteter.md) §15)** leser loggen;
  ingenting nytt loggføres.
  - `personal.aktivitetsgjenopprettinger` (`logg_id` til føringen, `versjon`,
    `versjon_foer`, `omfang`) merker en føring som en gjenoppretting av
    versjonen i en annen føring: slik aktiviteten sto etter den, eller rett
    før den. Ingen kopi av innholdet og ingen konto. Raden kan ikke endres
    eller slettes (`aktivitetsgjenopprettinger_uforanderlig`, `23514`) og
    følger føringen når loggen ryddes (`on delete cascade`).
  - `personal_aktivitetslogg` gir merket som `gjenoppretting` på føringen, og
    lar den som eide en del av en aktivitet da den ble slettet, fortsatt lese
    loggen for den (`personal.aktivitetens_sletting`). Hvem som leser loggen
    for en aktivitet uten å være lokal administrator, står ett sted
    (`personal.leser_aktivitetshistorikk`), og føringen slik svarene gir den,
    i `personal.aktivitetsforing_json`: med roten, og aktøren som kontoen,
    navnet og medarbeideren kontoen er i fagmiljøet.
  - `personal_aktivitetsendringer(fagmiljø, søk)` gir føringene i et tidsrom
    på tvers av aktivitetene, til den samlede endringshistorikken i
    kalenderen: alle for den lokale administratoren, ellers bare endringene
    av delene den innloggede eier, for aktivitetene hen leser loggen for (de
    samme føringene som `personal_aktivitetslogg` gir, aktivitet for
    aktivitet). Søket har `kl_fra` og `kl_til` (til, men ikke med; høyst 92
    døgn) og valgfritt `grense` (1–1000 føringer, ellers 200); andre felt og
    et lengre tidsrom avvises (`22023`). De nyeste føringene kommer først til
    grensen, alltid alle med det samme tidspunktet, og `neste` er tidspunktet
    neste henting går til. `revisjoner` har revisjonen hver aktivitet i
    svaret har nå, til en gjenoppretting fra historikken. Oppslaget går
    gjennom indeksen `aktivitetslogg_tid` (fagmiljø, tidspunkt). Krever
    `createActivity` og funksjonen `personal-aktiviteter`.
  - `personal_slettede_aktiviteter(fagmiljø)` gir røttene uten rader slik de
    sto i føringen som slettet dem, med roten, revisjonen, føringen, når og av
    hvem: alle for den lokale administratoren, ellers delene den innloggede
    eide.
  - `personal_gjenopprett_aktivitetsversjon(fagmiljø, logg, foer, revisjon)`
    setter radene som er ulike i versjonen og nå, til det de var
    (`personal.skriv_aktivitetsrader`, som angringen også bruker), men bare
    dem den innloggede har myndighet over både nå og i versjonen (`42501` når
    det ikke er noen). Den avviser en annen revisjon (`PT409`), en ukjent
    føring (`P0002`), og med `22023` en versjon som alt står, en der
    aktiviteten ikke fantes, en fra før et eierbytte for de samme dagene, en
    kategori som ikke finnes lenger, og et resultat som bryter invarianten
    for roten. Innholdet kontrolleres med `personal.krev_gyldig_aktivitet`,
    som ved en vanlig lagring.
  - `personal_gjenopprett_aktivitetsforekomst(fagmiljø, logg, foer, serie,
    dato, revisjon)` setter unntaket for én forekomst til det det var i
    versjonen (ingen, `slettet` eller `endret`); databasen leser selv av
    versjonen hva det var. En forekomst som står for seg selv, som ikke
    finnes i serien nå, eller som ikke var en forekomst etter regelen raden
    hadde i versjonen (`personal.er_forekomst_i_bilderad`), avvises (`22023`).
  - Begge er én føring med handlingen `gjenopprettet` og omfanget (`hele`
    eller `bare_denne`), med merket i den samme transaksjonen, og angres og
    gjøres om med `personal_angre_aktivitet`. Statusene aktiviteten gir,
    stemmes av når transaksjonen avsluttes, som ellers (#828).
- **Oppbevaringen:** `personal.rydd_aktiviteter(grense, logg_grense)` fjerner
  aktivitetene og loggen før en grense etter datoene forekomstene faktisk
  har: en forekomst flyttet fra før grensen til en dato som fortsatt er med,
  står for seg selv, og en flyttet fra grensen til en dato før den, slettes
  uten å komme tilbake (identiteten blir `utlost`, også for en som stod for
  seg selv); en forekomst over flere dager som når grensen, står,
  og en serie uten forekomster som når grensen (også en som er ferdig etter
  antallet), slettes. En serie som fortsetter, begynner ved grensen, så
  tidligere forekomster aldri regnes ut på nytt. Røttene uten rader og
  logg fjernes til slutt. Den er ikke planlagt før oppbevaringstiden er
  avgjort (§6).
- **Dørklokken** får slaget `aktiviteter` for fagmiljøet, uten måned og
  innhold, lest bare av dem som har funksjonen. Stempelet for
  regelvirkningen (P4e) ser bort fra det, siden aktivitetene ikke påvirker
  vaktene.
- **Status fra en aktivitet og synlighet (#828,
  `*_personal_aktivitetsstatuser.sql`, docs/personal-aktiviteter.md §12):**
  målgruppen kan ha `synlig: true` (ikke for «alle») og `status` (en status
  `personal.kan_gjentas` godtar; `personal.malgruppefeil` har de samme
  meldingene som klienten). En status til andre enn en selv krever
  `editCalendar` (`personal.kan_gi_aktivitetsstatus` i
  `personal.krev_gyldig_aktivitet`, 42501). Med `personal-aktiviteter` på
  «av» gir aktivitetene ingen status. Lesingen gir også forekomstene som er synlige for
  alle, med `gjelder_meg`, `synlig`, `status` og `bortvalgt`
  (`denne`/`alle`). Statusen er en vanlig rad i `personal.oppforinger` med
  `aktivitet_rot` og `aktivitet_dato` (aldri låst eller i en statusserie),
  skrevet bare av `personal.avstem_aktivitetsstatuser(fagmiljø, datoer,
  medarbeider)` fra `personal.aktivitetsstatuser(…)`: den rører aldri en
  egen rad, og lar en dato med statusbrudd stå. Raden har forekomstens
  tittel som merknad (`personal.merknad`, ingen når tittelen ikke er en
  gyldig merknad; #891, `*_personal_aktivitetsmerknad.sql`), og en ny tittel
  gir en ny merknad. Endringer av serier, unntak
  og bortvalg køes (`personal.aktivitetsavstemminger`) og stemmes av når
  transaksjonen avsluttes; jobben `personal-aktivitetsstatuser` (kl. xx:17)
  tar horisonten og medlemskap og stillinger. En egen rad på samme celle
  fjerner aktivitetens (overstyring); når den egne slettes, kommer
  aktivitetens tilbake med en gang (`oppforinger_aktivitetsstatus_tilbake`).
  En endring av raden gjør den til en egen. Bortvalgene står i
  `personal.aktivitetsbortvalg` (en dato eller hele roten) og endres med
  `personal_velg_bort_aktivitet(fagmiljø, forekomst, dato, alle, bort)` av
  den forekomsten angår (`editOwnStatus`). `oppforing_json` gir `aktivitet`
  (`<rot>:<dato>`).
- **Overstyring, vaktvalg og bortvalg som følger aktiviteten (#1106,
  `*_personal_aktivitetsoverstyring.sql`, docs/personal-aktiviteter.md
  §12.3–§12.4):** når en rad fra en aktivitet endres og blir en egen, setter
  `personal.aktivitetsstatus_for_endring` `overstyrer_rot` og
  `overstyrer_dato` på den (forekomsten den overstyrer; bare utløseren
  skriver dem, og en ny rad har dem aldri). `personal.aktivitetsstatuser`
  gir ikke statusen for en forekomst en slik rad står for, så overstyringen
  står gjennom avstemmingen også når de to statusene kunne stått sammen, og
  faller bort når raden slettes. `oppforing_json` gir `overstyrer`
  (`<rot>:<dato>`). En status med vaktvalg gis med svaret som godtar vaktene
  dagen har (`personal.svar_som_godtar(regler, status, vakter)`, i paritet
  med `answerAccepting` i appen og prøvd mot den), og en ny egen rad på en
  dag med en status fra en aktivitet stemmer av cellen med en gang
  (`oppforinger_aktivitetsstatus_etter_ny`). For en aktivitet som ikke
  gjentas (`personal.er_enkeltaktivitet`: én rad uten regel), lagrer
  `personal_velg_bort_aktivitet` alltid bortvalget for hele roten. `personal_endre_aktivitet` flytter bortvalgene av enkeltforekomster
  like langt som serien (`personal.flytt_bortvalg`) og husker flyttingen i
  `personal.aktivitetsbortvalgflytt` (per endring i aktivitetsloggen, uten
  tilgang for klienter), så `personal_angre_aktivitet` flytter dem tilbake.
  `personal_aktiviteter` regner `aktiv` og `gjelder_meg` dag for dag med
  `personal.aktiv_paa` og stillingen den dagen, som
  `personal.aktivitetsstatuser`, så oppstartsdatoen (#1067) følges og en
  flerdagersaktivitet gjelder når minst én av dagene gjør det.
  `*_personal_aktivitetsoverstyring_rydding.sql` er engangsryddingen: eldre
  bortvalg for enkeltaktiviteter blir «alle», og entydige dubletter (en egen
  rad og aktivitetens rad med samme status, tid og merknad) får merket.

### Klienten (#701, B2–B4)

`src/personal/aktiviteter/`. Alt er skjult uten funksjonen
`personal-aktiviteter` (`harFunksjon`), og svarer databasen `P0002` eller
nekter lesingen (`42501`, `erBortfalt` i `api.ts`), skjules flaten med en
gang, også det som ble vist før, og rettighetene hentes på nytt
(`useAktiviteter` og `useBortfalt` i `hent.ts`, også i «Administrer», med
dørklokken og en ny henting ved ny tilkobling).

- **Fanen «Aktiviteter»** (`#/personal/aktiviteter`, `Aktiviteterside`) for
  alle rollene med `createActivity`: «Mine» viser forekomstene én uke,
  fire uker eller resten av året om gangen, med Forrige, Neste og «I dag»
  (#793), gruppert på dag med tiden foran kortet, og med kategorifilteret
  på trinnbryteren (`Kategorivalg` med «Alle», standardkategoriene i fast
  rekkefølge og så de andre kategoriene aktivitetene har).
  Radene (`Aktivitetsrad`) har beskrivelsen synlig, fem linjer og «Vis
  mer» på stedet når den er lengre (§10.2), og det samme har seriene i
  «Administrer». «Administrer» viser radene den innloggede kan administrere i et valgt
  tidsrom (fra i dag og et år fram først, høyst 400 dager; også sjeldne
  serier og forekomster som er flyttet inn i det, og serier der alle
  forekomstene i tidsrommet er slettet), med «Endre» (når det er en
  forekomst å endre), «Historikk», de slettede forekomstene med
  «Gjenopprett» og, for den lokale
  administratoren, «Overfør eierskap». «Ny aktivitet» gir den samme
  redigeringen som overalt.
- **Redigeringen** (`Aktivitetsredigering`, `modell.ts`) bruker
  gjentakelsesvelgeren og serievalget fra A: «Bare denne dagen» finnes ikke når
  gjentakelsen er endret, «Hele gjentakelsen» beholder ankeret når datoen ikke er
  endret, valgene regnes etter datoen forekomsten faktisk har, serievalget
  sier hvor langt valget gjelder når en senere del har en annen eier
  (`grense`), en forekomst som er endret for seg, kan «Følg serien igjen»,
  og en passert forekomst vises bare. Utkastet tas vare på ved en
  oppdatering av appen, under et navn med fagmiljøet. Beskrivelsen har den
  samme personvernteksten som merknadene.
- **Vinduet** (`Aktivitetsvindu`) holder bare identiteten
  (`<rot>:<opprinnelig>` og datoen) og slår forekomsten opp for den datoen i
  lesingen og administrasjonen, så et oppslag alltid er én dag, også for en
  forekomst flyttet langt fra den opprinnelige datoen. Det slås opp på nytt
  når dørklokken ringer for aktivitetene og ved ny tilkobling, også mens det
  står åpent, og bare for den innloggede og fagmiljøet. Ser den innloggede
  forekomsten, avgjør databasen om hen kan endre den og hvilken rad den har
  (`kan_endre`, `serie`); ellers må administrasjonen ha nøyaktig den
  forekomsten på datoen, aldri bare en slettet eller brukt identitet. Finnes
  forekomsten ikke lenger for den innloggede, lukkes det; nekter databasen tilgangen
  (`42501`), vises bare meldingen. Det bevarte vinduet, dagslista og
  handlingene i «Administrer» har fagmiljøet i navnet.
- **Angre og gjør om** (`angring.tsx`): hver kommando meldes med
  loggføringen. I kalenderen står den i angrelisten og i meldingen med
  «Angre» (`leggTilSteg`); i fanen og på forsiden i en melding nederst med
  «Angre» og så «Gjør om» (`Angretoast`). Databasen avgjør om den kan.
- **Kalenderen** (`Kalenderaktiviteter.tsx` og `aktiviteter/kalender/`,
  §10.4): `Aktivitetskilde` henter forekomstene for tidsrommet kalenderen
  viser og indekserer dem per dato. Dagsvisningen har en egen seksjon med
  overskrift under medarbeiderne, med beskrivelsene og «Ny aktivitet»; uka
  og tidslinjen en egen rad øverst i rutenettet, alltid; måneden en flate
  under datolinjen. I en celle står én eller to aktiviteter som piller
  (statuspillenes form), fra tre ikon og antall per kategori, og
  totalantallet når heller ikke det får plass og alltid i tidslinjen
  (`komprimering.ts`, etter cellens bredde i rem). En pille åpner
  aktiviteten, en samlet indikator dagslista (`Dagliste.tsx`). Den felles
  boblen (`Aktivitetsboble.tsx`) står i kalenderens forklaringsboble
  (`Hint` med `data-hint-rik`) ved peker og fokus. Hver dag fra i dag har
  «+» for en ny aktivitet, også med aktiviteter (i tidslinjen bare en tom dag,
  med pekeren); i måneden med aktivitetsikonet, skilt fra «+» for en
  status. Ingenting av dette er en medarbeiderrad eller rører statusene,
  dekningen eller flyttingen.
- **Forsiden** (`Aktivitetspanel`, `src/forside/registrerte.ts`): «Dagens
  aktiviteter» (standard på) og ett valgfritt panel per standardkategori,
  alle med den ene komponenten og kategorien som egenskap. Dagen er
  fagmiljøets i dag, uavhengig av kalenderen. Panelet er satt sammen av
  panelets egne deler (`Panelhode`, `Panelstatus`, `Maallenke`) rundt
  kompakte `Aktivitetsrad`-rader med tiden den dagen og tre linjer av
  beskrivelsen, fordi en `Hendelse` ikke rommer beskrivelsen; høyst tre
  rader, og «Alle aktiviteter» sier hvor mange flere det er i dag.
  Tittellinjen åpner aktiviteten, «Vis mer» gjør det ikke.
- **Ikonene** er navn i appens ikonregister (§3.1): `grupper`, `cup`,
  `bell` og `info2`. Kalenderens rad har i tillegg sitt eget
  `aktiviteter`-ikon.

## Kalenderabonnementet (#993)

Helheten, innholdet og sikkerheten står i
[personal-kalenderabonnement.md](personal-kalenderabonnement.md); her det som
er i databasen (`*_personal_kalenderabonnement.sql`):

- **`personal.kalenderabonnementer`:** ett per bruker og fagmiljø
  (`unique (fagmiljo_id, bruker_id)`), bundet til medlemskapet det ble laget i
  (`medlemskap_id`), med valgene (`valg`, kontrollert av
  `personal.abonnementsvalg_feil`, som `abonnementsvalgfeil` i
  `_delt/personal/kalenderabonnement.ts`), SHA-256 av nøkkelen (`nokkel_hash`,
  unik), tidspunktene og bremsen (`hentinger_fra`, `hentinger`). RLS på og
  ingen rettigheter.
- **Utløseren `medlemskap_kalenderabonnement`** på `public.medlemskap` sletter
  abonnementet når medlemskapet ikke lenger er aktivt.
- **For nettleseren**, bak `personal.krev_tilgang('view')` /
  `krev_skrivetilgang` og `intern.krev_funksjon('personal-kalenderabonnement')`:
  `personal_kalenderabonnement(fagmiljo)` (abonnementet uten nøkkel, og om den
  innloggede er medarbeider), `personal_lagre_kalenderabonnement(fagmiljo,
  valg, ny_lenke, forventet)` (lager eller lagrer; ny nøkkel i svaret første
  gang og med `ny_lenke`; avvises med `PT409` når abonnementets `endret` ikke
  er `forventet`, så en eldre kopi i et annet vindu ikke overskriver nyere
  valg) og `personal_avslutt_kalenderabonnement(fagmiljo)` (krever bare
  kalenderen, så det går også med funksjonen av).
- **For serveren**, bare tjenesterollen:
  `personal_kalenderabonnement_hent(nokkel_hash)`. Den slår opp hashen
  (`for update`), sjekker medlemskapet og bremsen, setter
  `request.jwt.claims` til medarbeideren i transaksjonen og leser gjennom
  porten og kalenderens egne funksjoner (`personal_forlop`,
  `personal_aktiviteter`) pluss egne rader i `personal.oppforinger` (uten
  merknad og fritak) og siste endring per dag i `personal.endringer`. Svaret
  er `null` for alt som ikke gir tilgang, eller `{"for_mange": true}`.
- Prøves i `kalenderabonnement.db.test.ts` og `tilgangsmatrise.test.ts`.

## Ferieplanleggingen (#1041)

Produktreglene står i [personal.md](personal.md) §6.6. Migrasjonene er
`*_personal_ferie_grunnmur.sql` (alt under) og
`*_personal_ferie_utproving.sql` (funksjonen `personal-ferie` på `utprøving`
i Sandkasse og en ny versjon av oppsettet der med `vacation` og
`staffingLevels`).

**Tilgangen.** `personal.er_ferieansvarlig(fagmiljø, bruker)` krever
funksjonen `personal-ferie`, en rolle i kalenderen og en aktiv rad i
`personal.ferieansvarlige` for medarbeideren brukeren er
(`personal.meg`, med «Vis som» i et testmiljø), som er aktiv i dag.
`personal.krev_ferieansvar` kalles etter kalenderens port og gir P0002 uten
funksjonen og 42501 uten utpekingen. `personal.har_handling` svarer på
`manageVacation` med utpekingen og ellers med rollen; `public.personal_kan`
og `public.mine_personalfagmiljoer` bruker den. Utpekingen
(`public.personal_sett_ferieansvarlig`, lest med
`public.personal_ferieansvarlige`) krever funksjonen og `managePlanners`, tar
den felles tilgangslåsen og føres i `tilgangslogg`; radene avsluttes, slettes
ikke. Utpekingen opphører når medarbeideren slutter: utløseren
`medarbeidere_ferieansvar` (`personal.avslutt_ferieansvar`) avslutter raden
når `aktiv_til` settes, med en føring i tilgangsloggen, så den som blir
medlem igjen, er uten ferieansvar til hen utpekes på nytt (som de
vaktplanansvarlige, K-TIL-5; #1105). Ett tilfelle er strengere enn for de
vaktplanansvarlige: avsluttes medlemskapet og gis tilbake samme dag,
gjenbrukes medlemsperioden, så vaktplanansvaret står, mens ferieansvaret er
avsluttet og må gis på nytt.

**Tabellene** (alle med radsikkerhet og uten rettigheter for API-rollene):

| Tabell | Innhold |
| --- | --- |
| `ferieansvarlige` | Utpekingene, per medarbeider |
| `ferievurderinger` | Én rad per vurdert ønske (medarbeider, art, `fra`, `til`), med datoene i ønsket (`datoer`), delene og vurderingen av hver (`deler`), revisjonen og hvem som vurderte sist. Ingen rad: ikke vurdert |
| `feriebekreftelser` | Svaret per bekreftelse (UUID fra klienten), så et nytt forsøk gir det samme svaret |
| `ferievedtak` | Arkivet: hver godkjent eller avvist del, med datoene den gjaldt |
| `feriegodkjenninger` | De godkjente datoene (medarbeider, dato) med vedtaket |
| `ferieavslag` | Den private markeringen av et avslag, til medarbeideren sletter den |
| `feriebeskjeder` | Beskjeden om et vedtak til medarbeideren, med kvitteringen |
| `feriesaker` | Oppfølgingssakene: godkjente datoer som mistet ferien, per vedtak og transaksjon |

**Ønskene** regnes av `personal.ferieonsker(fagmiljø, medarbeider)` fra
oppsettet som gjelder nå: forløpene av ønskestatusen (art `onske`) og av
feriestatusen på datoer uten godkjenning (art `ferie`), med
`personal.kjeden_bindes` som `public.personal_forlop`, de som ikke er over.
`public.personal_ferie` gir dem med vurderingene, bare til de ferieansvarlige.

**Andre statuser leder godkjenner** (#1236,
`*_personal_ferie_godkjente_statuser.sql`; aktivert for Avspasering i OUS
Klinisk farmakologi og Sandkasse av `*_personal_ferie_avspasering.sql`, som
bare kjøres i produksjonen): en status i `vacation.approvalStatuses` gir
ønsker av arten `status:<id>` på datoer uten godkjenning, som ferie lagt inn
selv. `personal.er_ferieart` er kontrollen på `art` i `ferievurderinger` og
`ferievedtak`. `personal.ferie_godkjenningsstatuser` (feriestatusen og de
andre), `ferie_art`/`ferie_artstatus` (mellom art og status i et oppsett) og
`ferie_godkjent_status` (statusen et godkjent ønske av arten står med:
feriestatusen for `onske`, ellers artens egen) brukes av ønskene,
bekreftelsen, utløseren, gjenopprettingen, omgjøringen, kalenderen
(`godkjente` har `status`) og beskjedene (`art` og `navn`; varselet heter
«Svar fra leder» når et vedtak gjelder en slik status).
`personal.ferie_statuser` gir alle statusene noen versjon av oppsettet har
godkjent, til `ferie_gi_tilbake`, `skjulte_ferieavslag` og loggens opphav
`ferieavslag`. `feriegodkjenninger` er uendret: høyst én slik status står
samme dag (`personal.oppsettfeil`), så datoen er nok.

**Vurderingen** (`public.personal_vurder_ferie`) kontrollerer delene
(`personal.ferie_delefeil`, som `delefeil` i `ferie.ts`), tar låsen for
medarbeiderens ønsker (`personal.las_ferieonsker`), krever at ønsket finnes
med de samme datoene og at revisjonen er den klienten så (ellers PT409), og
lagrer, øker revisjonen eller fjerner raden («Ikke vurdert»). Vurderingen er
bundet til datomengden, ikke bare endene: får ønsket en dato mer eller
mindre inni (over en fridag eller et serieunntak), gjelder den ikke lenger,
og fanen viser ønsket som ikke vurdert.

**Bekreftelsen** (`public.personal_bekreft_ferie`) tar låsen for bekreftelsen
og gir et lagret svar på nytt, låser oppsettet, datoene og så medarbeiderne i
fast rekkefølge (samme rekkefølge som en endring i kalenderen, så de ikke
venter på hverandre i ring), krever hver vurdering uendret og ønsket uendret
med de samme datoene, tar bare med datoene fra i dag (passerte dager i et
ønske som har begynt, står; #1153), og skriver kalenderendringene gjennom
`personal.skriv_kalender_internt` (de samme stiene som
`personal_endre_kalender` etter kontrollen: låsene, `skriv_kalender_rader`,
normaliseringen), godkjenningene først og så
avvisningene (`personal.ferie_avvis`), som loggen merker med opphavet
`ferieavslag` og som gir tilbake det ønsket erstattet («Avslaget gir
tilbake» under). Før normaliseringen knytter `personal.knytt_til_gjentakelser` det som er skrevet,
til gjentakelsen det ble tatt ut av (under). Så
vedtakene, godkjenningene, avslagene og beskjedene, og vurderingene fjernes.
`personal.ferievedtak` settes lokalt i transaksjonen, så utløseren under ikke
lager saker for fanens egne endringer.

**Kladden røres ikke av et ferievedtak** (#1155,
`*_personal_ferie_kladdkonflikt.sql`). `personal.skriv_kalender_internt`
verken låser eller endrer vaktplankladden. En kladdcelle på en dag vedtaket
endrer, står, og `personal.i_konflikt` gir konflikt ved lesing og
publisering når det cellen erstatter, er endret, eller det nye ikke kan stå
sammen med kladdens status (som for medarbeiderens egne endringer, K-KLA-2).
Bare planleggernes egne endringer i kalenderen (`personal_endre_kalender`)
tar ut kladdcellene de gjør ugyldige. Prøvd i `ferie.kladd.db.test.ts`.

**Utløseren** `oppforinger_ferie_*` (utsatt, `security definer`) kjører
`personal.ferie_etter_dagendring` for hver dag som får, mister eller endrer en
registrering: en godkjent dato uten feriestatusen mister godkjenningen (med
en sak, etter reglene i §6.6), og vurderingene av ønsker som ikke lenger
finnes med de samme datoene, fjernes. Feriestatusen er den fra den siste
versjonen av oppsettet som hadde ferieplanleggingen, så godkjenningen følger
datoen også mens planleggingen er slått av (#1105).

**Vurderingene nullstilles ett sted** (#1105):
`personal.rydd_ferievurderinger(fagmiljø, medarbeider, dato)` fjerner
vurderingene nær datoen som ikke lenger har et ønske med de samme datoene.
Den kalles av utløseren over og av `feriegodkjenninger_vurderinger` når en
godkjenning kommer til eller går bort, for det endrer hvilke datoer som er
«Ferie uten ledergodkjenning» uten at noen registrering endres (omgjøringen
i Arkiv). Også den utløseren er utsatt til transaksjonen er ferdig
(`deferrable initially deferred`, `security definer`): omgjøringen sletter
godkjenningene før den endrer registreringene, og bekreftelsen skriver
kalenderen før godkjenningene, så en utløser som gikk med en gang, ville
målt vurderingene mot ønsker som bare finnes underveis. Uten
ferieplanlegging i oppsettet røres ingenting. Utløseren
`oppsett_onskestatus` fjerner vurderingene av en art som ikke lenger gjelder
den samme statusen i en ny versjon av oppsettet (en ny ønskestatus, eller en
status tatt ut av `approvalStatuses`), sammenlignet med den siste med
ferieplanlegging.

**Avslagene i historikken.** `personal.synlige_endringer` (historikken,
oversikten, gjenopprettingen og den eldre `personal_historikk`) utelater for
alle andre enn de ferieansvarlige hver registrering som er fjernet med
opphavet `ferieavslag`, fra den ble lagt inn til den ble fjernet (eldre
loggrader uten registreringens ID etter medarbeider, dato og status). For dem
har den aldri stått der, så avslaget ses ikke og kan ikke gjenopprettes.
Avslagene som er skjult for den innloggede, gis ett sted
(`personal.skjulte_ferieavslag`), og tre ting følger av dem (#1104):

- **Kjeden bak avslaget.** En godkjenning (Ønske om fri → Ferie) og en
  tilbakestilling til «Ikke vurdert» (Ferie → Ønske om fri) er statusbytter
  som gir registreringen en ny ID. Omgjøres en godkjent ferie til avvist, er
  derfor også ønsket den kom fra, avvist: avslaget følges bakover gjennom
  overgangene så lenge statusen før er en ønske- eller feriestatus, og hele
  kjeden skjules.
- **Statusen ønsket erstattet.** Et statusbytte gir registreringen en ny ID,
  så overgangen (Hjemmekontor → Ønske om fri) har den avviste registreringens
  ID. Den skjules ikke, men vises som at den gamle statusen ble fjernet
  (`etter` er tom, uten opphav, med ID-en til registreringen som sto der), så
  historikken slutter slik kalenderen står, og den gamle statusen kan
  gjenopprettes.
- **Seriebildene.** `personal.seriebilder` utelater hele serien som før
  avslaget hadde en del med den avviste statusen over den avviste datoen
  (et ønske over flere dager lagres som en serie): verken ønskets
  utstrekning, merknaden, unntakene eller tidspunktet for avslaget følger
  med. Radene for dagene som ikke ble avvist (en delvis godkjenning), står i
  loggen som før, og perioden med den godkjente ferien er en egen serie.

Prøvd i `ferieavslag.historikk.db.test.ts` for lokal administrator og
vaktplanansvarlig uten ferieansvar, og for de ferieansvarlige, som ser alt.

**Avslaget gir tilbake det ønsket erstattet (#1153, A-REV-02,
`*_personal_ferie_gir_tilbake.sql`).** `personal.ferie_avvis` fjerner
registreringene med opphavet `ferieavslag` og kaller
`personal.ferie_gi_tilbake`, som for hver registrering avvist i
transaksjonen følger kjeden av ønske- og ferieregistreringer bakover (som
`personal.skjulte_ferieavslag`) til den som kom først. Det den erstattet,
er statusen den ble byttet fra (loggraden med to ulike statuser) og det en
bruker fjernet samme dag i samme lagring. Hver medarbeiders registreringer
skrives samlet som nye registreringer gjennom
`personal.skriv_kalender_internt` (`personal.ferie_skriv_tilbake`; går ikke
alle, hver for seg), med klokkeslettet, merknaden, låsen og fritaket fra
loggraden. Fritaket står i innsettingen (#1194,
`*_personal_fritak_i_ny_registrering.sql`: `personal.skriv_kalender_rader`
skriver en ny registrering med fritaket i samme operasjon), så
tilbakeføringen er én loggrad og ikke en endring etter avslaget. En forekomst
knyttes til gjentakelsen igjen, og en periode kommer tilbake som én periode.
Loggraden for tilbakeføringen har
`personal.endringer.gir_tilbake`: ID-en til registreringen som sto der før
(utløseren `personal.logg_oppforing` setter den for akkurat registreringene
`personal.gir_tilbake` nevner i transaksjonen). Av den følger:

- **Opphavet.** `personal_statusopphav` regner en registrering som er gitt
  tilbake, og dem den er gitt tilbake etter, som én: «lagt inn» er den som
  la inn statusen den gangen, for alle som spør.
- **Historikken for andre enn de ferieansvarlige.**
  `personal.synlige_endringer` viser verken raden der statusen ble fjernet
  for ønsket, eller raden der den ble gitt tilbake, og radene til den gamle
  registreringen får ID-en til den som står der nå (også gjennom flere
  avslag). `personal.seriebilder` utelater revisjonen som tok forekomsten ut
  av gjentakelsen, og den som knyttet den til igjen. De ferieansvarlige ser
  alt som det er ført.
- **Omgjøringen.** `personal.ferie_ledig_etter_avslag` regner en dag som
  ledig for avslaget også når det eneste som står der utenom statuser fra
  felles aktiviteter, er det avslaget selv ga tilbake og som ikke har en
  senere loggrad. Omgjøringen tar det ut før ferien eller ønsket legges inn;
  avvises det på nytt, gis det samme tilbake igjen.

Ikke gitt tilbake: en registrering uten ID i loggen (eldre enn #1028), en
status fra en felles aktivitet (også en som var overstyrt for hånd uten ny
status: aktiviteten gir den tilbake uten overstyringen), en vakt eller
oppgave som fordeles (`staffing`), det kalenderens regler ikke tillater der
nå (feilkode 22023 fra skrivingen: dagen står som den er), og en forekomst
av en gjentakelse som ikke lenger har datoen som unntak. Kjente
begrensninger: en periode som gis tilbake, er en ny periode, så periodens
egen historikk viser for alle at den gamle ble tømt da ønsket kom, og at en
ny kom ved avslaget (ønsket og avslaget vises ikke); en dag i en periode
gis tilbake også om resten av perioden er fjernet siden; og avslag fattet
før migrasjonen gir ingenting tilbake. Prøvd i `ferie.tilbake.db.test.ts`
og `ferieavslag.historikk.db.test.ts`.

**Oppsettet.** Kontrollene fra #1028 heter nå `personal.oppsettformfeil_1028`
og `personal.oppsettfeil_1028` og får reglene uten `vacation` og
`staffingLevels`; `personal.oppsettformfeil` og `personal.oppsettfeil`
legger kontrollen av dem til, med de samme meldingene som
`vacationRuleErrors` og `staffingLevelErrors`. Tabellkontrollen
`oppsett_regler_gyldige` er bundet til funksjonen, ikke navnet, og er lagt
til på nytt med den nye `personal.oppsettfeil` (en senere `create or
replace` av den når den da også), som `not valid`: hver ny versjon
kontrolleres, mens eldre versjoner står slik de ble godtatt (de nyere
kontrollene er strengere, og en eldre versjon i produksjonen passer dem
ikke).

**Kalenderen** (#1044) leser ferien med tre egne innganger, alle bak
funksjonen og kalenderens port: `public.personal_ferie_kalender` gir de
godkjente datoene (medarbeider og dato) til alle med kalenderen og den
innloggedes egne avslag som ikke er slettet (`personal.meg`, også med «Vis
som»); `public.personal_feriegodkjenning` sier om en dato er godkjent, og
hvem og når bare til medarbeideren selv og de ferieansvarlige;
`public.personal_slett_ferieavslag` lar medarbeideren slette sin egen
markering (`slettet_kl`), mens vedtaket står. Haken vises der datoen har
feriestatusen og en godkjenning, så klienten trenger ingen egen kopi av
reglene.

Kalenderens vakt for overganger (`vaktOvergang` i `Kalenderdata.tsx`) ser
hver endring i cellene, også Angre og Gjør om, før den sendes; ferien
bruker den til «Endre godkjent ferie?».

**Dørklokken** har slaget `ferie` (tom måned), som ringes når vurderingene,
vedtakene, sakene eller utpekingene endres, og som bare de ferieansvarlige
leser (`mine_personalfagmiljoer('manageVacation')`). Slaget
`feriekalender` (tom måned) ringes når godkjenningene eller avslagene
endres, og leses av alle med funksjonen `personal-ferie` i fagmiljøet, så
en åpen kalender henter ferien på nytt også når ingen registrering er
endret (godkjent egenregistrert ferie, et slettet avslag).

**Beskjedene** (#1045, `*_personal_ferie_beskjeder.sql`). Bekreftelsen
lager én rad i `feriebeskjeder` per vedtak. `personal.feriebeskjed_gjelder`
sier om en beskjed fortsatt gjelder: vedtaket er ikke omgjort
(`opphevet_kl`), et avslag har fortsatt markeringen sin, og en godkjenning
gjelder fortsatt minst én dato (en rad i `feriegodkjenninger` fra vedtaket;
#1105).
`public.personal_feriebeskjeder(fagmiljø)` gir bannerne på forsiden
(`{i_dag, beskjeder: [{id, beslutning, fra, til, kl}]}`), bare den
innloggedes egne (`personal.meg`), ukvitterte og gjeldende;
`public.personal_kvitter_feriebeskjeder(fagmiljø, beskjeder)` kvitterer
for dem (×) og rører ikke kalenderen. Begge krever funksjonen og
kalenderens port.

Varselet på enheten er formålet `ferie` (av som standard, funksjonen
`personal-ferie`, frist seks timer). Utløseren `feriebeskjeder_varsle`
planlegger ett varsel per mottaker og fagmiljø (nøkkelen
`ferie:<fagmiljø>`) til dem som har formålet på, med en nøytral tekst og
adressen til den første datoen blant de gjeldende beskjedene.
`personal.ferievarselkontroll` slipper det gjennom bare når mottakeren
fortsatt er medarbeideren, har kalenderen og har minst én ukvittert og
gjeldende beskjed.

**Endringer og Arkiv** (#1046, `*_personal_ferie_endringer.sql`).
`ferievedtak` har fått `erstatter` (vedtaket en omgjøring erstattet) og
`opphevet_som`; `feriesaker` har fått `endret_som`, `avklart_som` og
`gjenopprettet` (datoene blant `fjernet` som er gjenopprettet), så navnene
står som medarbeider slik de var. `personal.ferie_vedta` lager ett vedtak
med godkjenningene eller avslaget og beskjeden, og brukes av både
bekreftelsen og omgjøringen. Hva som kan røres, regnes i databasen:
`personal.ferie_omgjorbare(vedtak)` gir datoene som står slik vedtaket
etterlot dem, fra i dag (for et godkjent vedtak datoene som fortsatt har
godkjenningen fra det, for et avslag datoene uten registrering ut over
statuser fra felles aktiviteter (`aktivitet_rot` satt; de viker for ferien
og kommer tilbake av seg selv, #1153) og det avslaget selv ga tilbake,
`personal.ferie_ledig_etter_avslag`; ingenting for et omgjort vedtak), og
`personal.feriesak_gjenopprettbare(sak)` de fjernede datoene fra i dag som
ikke er gjenopprettet, og som er ledige (`personal.ferie_ledig`) eller har
feriestatusen stående uten godkjenning (`personal.ferie_uten_godkjenning`,
#1154, A-REV-06). `personal.feriesak_json` gir de siste for seg
(`uten_godkjenning`), så dialogen kan si at bare godkjenningen kommer
tilbake. Inngangene, alle bak
`personal.krev_ferieansvar`:

- `public.personal_ferie_saker(fagmiljø)`: de åpne sakene med vedtaket og
  datoene som kan gjenopprettes.
- `public.personal_avklar_feriesak(fagmiljø, sak)`: avklarer (sann om den
  var åpen).
- `public.personal_gjenopprett_feriesak(fagmiljø, sak, datoer)`: legger
  feriestatusen inn igjen på de ledige datoene og godkjenningen fra vedtaket
  på alle datoene (der ferien alt står, skrives ikke registreringen, så den
  beholder klokkeslettet og merknaden); er de
  ikke nøyaktig de som kan gjenopprettes nå, PT409. Saken avklares når alle
  fjernede datoer er gjenopprettet; ellers står den til den avklares.
- `public.personal_ferie_arkiv(fagmiljø, fra, til)`: vedtakene og de
  avklarte sakene som gjelder datoer i tidsrommet (høyst 800 dager, ellers
  22023), med `omgjorbare` og hvem som erstattet hvem.
- `public.personal_omgjor_ferievedtak(fagmiljø, vedtak, beslutning,
  datoer)` med `godkjent`, `avvist` eller `ikke_vurdert`: krever et vedtak
  som står og datoene klienten viste (ellers PT409), opphever det gamle
  (beskjeden om det slutter å gjelde) og skriver kalenderen gjennom
  `personal.skriv_kalender_internt`. Godkjent til avvist fjerner ferien med
  opphavet `ferieavslag` og gir tilbake det ønsket erstattet
  (`personal.ferie_avvis`); avvist til godkjent legger feriestatusen inn på de
  ledige dagene og markerer avslaget som slettet; tilbake til «Ikke
  vurdert» gjør et godkjent ønske til ønskestatusen igjen (egenregistrert
  ferie står, uten godkjenning). Et avslag som omgjøres, gir hver
  registrering tilbake med klokkeslettet, merknaden og låsen den hadde:
  loggraden med opphavet `ferieavslag` fra vedtakets transaksjon (uten
  loggrad bare statusen; #1105). Et nytt vedtak får `erstatter`. Åpne saker
  om et godkjent vedtak som omgjøres, avklares.

Alle låser i samme rekkefølge som bekreftelsen og setter
`personal.ferievedtak`, så de lager ingen nye saker.

**Gjentakelsen registreringen ble tatt ut av** (#1145):
`personal.skriv_kalender_internt` kaller
`personal.knytt_til_gjentakelser(fagmiljø, endringer)` etter radene og før
normaliseringen, for bekreftelsen, gjenopprettingen og omgjøringen. En løs
registrering som nettopp er skrevet, knyttes til en gjentakelse hos
medarbeideren når datoen er et unntak der av arten `endret` eller `slettet`
og registreringen er lik forekomsten gjentakelsen ville hatt (status,
klokkeslett og merknad, som `personal_gjenopprett_serieforekomst`): unntaket
fjernes, og gjentakelsen får en revisjon med hendelsen `gjenopprettet`. Bare
gjentakelser som ikke er perioder; en periode styres av normaliseringen
alene. En gjentakelse en annen transaksjon holder, hoppes over uten å vente.
Uten dette ble et ønske som var forekomster av en gjentakelse, stående to
steder etter en omgjøring til «Ikke vurdert»: som unntak i gjentakelsen og i
en ny periode normaliseringen laget av de løse registreringene. Prøvd i
`ferie.gjentakelser.db.test.ts`.

At godkjenningene, ferieansvaret, vurderingene og beskjedene følger det de
gjelder (#1105), er prøvd i `ferie.overlever.db.test.ts`.

**Bemanningen** (#1047, `*_personal_ferie_bemanning.sql`) regnes i
nettleseren av domenet (`ferie.ts`: `bemanningsdager`, `simulerFerie`,
`sarbarePerioder`), fra kalenderen og de daterte stillingene. Databasen gir
bare stillingene: `public.personal_stillingsperioder(fagmiljø, fra, til)`
gir hver medarbeiders stilling per periode i tidsrommet (høyst 400 dager,
ellers 22023), som `intern.stillingsperioder`, for dem som kan redigere
kalenderen eller er ferieansvarlige (ellers 42501). Ingen nye tabeller, og
de foreløpige vurderingene forlater aldri fanen Ferie.

## Sandkasse

Migrasjonen `*_personal_utproving.sql` gjør Sandkasse klar til utprøving,
bare når Sandkasse finnes og er merket som testmiljø:

- pilotoppsettet (`defaultRuleSet()`), med rollevektene på stillingene LIS og
  Overlege;
- de tolv syntetiske medarbeiderne fra prototypen, med oppdiktede navn og
  kvalifikasjoner for vakt 1 og vakt 2;
- funksjonen `personal` på `utprøving`.

Ingen konto blir medarbeider, og ingen godkjenning for ordinær bruk
opprettes. Alle virkelige fagmiljøer står av.

`*_personal_egne_statuser.sql` gir Vakt 1 og Vakt 2 ikonene `shield-1` og
`shield-2`, som katalogen, i en ny versjon av oppsettet fra i dag, bare når
Sandkasse er et aktivt testmiljø med oppsett og ikonene er de gamle.
Tidligere dager beholder versjonen som gjaldt da.

`*_personal_vaktplan.sql` setter publisert omfang til den siste dagen med en
fordelt vakt, så den operative planen er den samme som før.

`*_personal_fordeling.sql` legger bare til: kolonnene for forslaget på
kladden, funksjonene for tjenesterollen og utløseren på publiseringene.
`*_personal_fordelingsgrunnlag_tilgang.sql` erstatter bare lesingen for
tjenesterollen.

`*_personal_paaminnelser.sql` legger bare til: formålene, tabellene (tomme),
utløserne og funksjonene. Ingen får påminnelser før de selv har valgt dem.

## Testene

`src/__tests__/personal/grunnmur.test.ts`, med persongalleriet og et
syntetisk Sandkasse (`src/__tests__/personal/database.ts`):

- funksjonen uten godkjenning, og ingen `utprøving` eller `på` utenfor et
  testmiljø;
- rollene for hver person i galleriet, med og uten funksjonen, også for
  systemarkitekter uten medlemskap, avsluttet medlemskap og andre fagmiljøer;
- vaktplanansvarlige: hvem som kan utpeke, idempotens, loggen og et nytt
  medlemskap;
- oppsettet: paritet med `validateRules` for alle feiltyper, grensene,
  formfeilene, versjonene og lagring mot en foreldet versjon (`PT409`);
- medarbeiderne: K-MED-4 begge veier, testmerkingen og Sandkasse;
- kontosletting: en lokal administrator som har lagret oppsettet og utpekt
  og avsluttet vaktplanansvarlige, slettes som før, radene står med tomme
  felt, og ingen annen endring slipper gjennom; en medarbeider som slettes,
  blir «Tidligere medarbeider» uten noe som peker på personen
  (`medarbeidere.test.ts`, B9), med kollegenes forventede vakter, lagrede
  forslag og vaktandelene etter i dag prøvd i `kontosletting.test.ts`;
- `repeatable read` stopper endringene.

`src/__tests__/personal/kalender.test.ts`, med Sandkasse og et andre
syntetisk testmiljø:

- tilgangen for hver rolle og hvert fagmiljø: uten medlemskap, utenfor
  fagmiljøet, i virkelige fagmiljøer, under utprøving, kollega,
  vaktplanansvarlig som prøver å gi fritak, avsluttet og nytt medlemskap, og
  medarbeidere og data fra det andre testmiljøet (K-TIL-1–3);
- regelpariteten: over 500 kombinasjoner av medarbeider, status, dag, tid og
  merknad gir de samme bruddene som `planSet`, og helligdagene (2000–2099),
  dagtypene, bemanningsbehovet og merknadskontrollen er like domenets;
- overtakelse, bytte, alt eller ingenting, formfeil og revisjonskonflikter;
- grensene i databasen, også rett i tabellen og med overskudd etter et senket
  behov, og tidligere dager etter oppsettet som gjaldt da;
- fritaket: likt svar med og uten for kollega og vaktplanansvarlig, også i
  historikken, og at oppsettet ikke kan ta fritaket fra en status som har det
  fremover;
- endringsloggen, og kontosletting av en planlegger som har endret kalenderen,
  gitt fritak og fylt en dag som senere er over et senket behov;
- en ukjent status og den gamle innstillingen `personal.foer` rett i tabellen;
- (P3) bytte av vakt og plass samme dag i én endring, og at to med samme
  vakt eller flere enn behovet etter endringen fortsatt avvises.

`src/__tests__/personal/egnestatuser.test.ts` (P3), med Sandkasse og fagmiljø
R: egne statuser fra i dag, i begge fagmiljøene; hver regel avvist med den
samme meldingen som own.ts, også for systemarkitekten uten medarbeider; at
fritaket ikke røpes; planleggerne uten reglene; paritet med
`ownChangeBlocker` over medarbeidere, dager og valg; angring, også mot en
endret celle (`PT409`), fra i går og over midnatt (K-DAT-4).

`src/__tests__/personal/dorklokke.test.ts` (P3): kolonnene og publikasjonen,
månedene og grunnlaget som ringer, at ingen kolonne er en teller og at
skjulte fritak ikke endrer noe i radene en kollega leser, at bare fritaket
ringer bare fritaksraden, at fritaksradene bare leses av dem som kan gi fritak (også
under «Vis som» og i testmiljøet), RLS for fagmiljøene, ikke-medlemmer og
utprøving, ingen skriving fra klienten, og
ikonversjonen i Sandkasse.

`src/__tests__/personal/vaktplan.test.ts` (P4a): publisert omfang (vakter
etter datoen hører til kladden, andre statuser og passerte dager er som før,
og migrasjonens startverdi), kladden bare for planleggerne, usynlig for
kollegene, revisjonene (`PT409`), ingen tidligere dag og en publisert dag
bare med tillatelse, reglene for planen med kladden (bytte og «én per dag»),
en celle som blir lik den operative, en planleggers og en kollegas endring i
en kladdcelle (K-KLA-2), at et fritak aldri gir konflikt og at kladden er
lik med og uten fritak (K-TIL-7), Avbryt, publiseringen med bekreftelsen av
udekkede plasser (`PT428`, samme antall som domenet), tilbaketrekkingen
(også fritaket gjenopprettet, bare den siste, 24-timersgrensen, en endret
celle og en nyere vakt), låsen, dørklokken for kladden og en medarbeider som
er ute av planleggingen. `src/__tests__/personal/kladd.test.ts` prøver de
samme reglene i domenet, overført fra prototypens tester.

`src/__tests__/personal/paaminnelser.test.ts` (P6), med Sandkasse og fagmiljø R:
formålene (av som standard, bare med kalenderen), valgene (oppgavetypene,
egne valg, pariteten med `reminderErrors`, feil form og tilgangen på tvers av
fagmiljøer), planleggingen (tidspunktet i Oslo-tid, også på begge sider av den
neste overgangen til og fra sommertid, nøkler, nøytral tekst, bare oppgaver,
bytte, flytting, nye valg, en merknad alene, ingen påminnelse om kladden før
den er publisert), kontrollen (en annen mottaker, en annen oppgave, et annet
fagmiljø, valget, funksjonen, en fjernet registrering og avsluttet
medlemskap), endringsvarselet (av som standard, ett etter to minutter, ikke
for egne endringer, andre statuser, merknader eller fritak), «Vis som»,
innholdet på låseskjermen og et nytt oppsett.
`src/__tests__/personal/paaminnelsesvalg.test.tsx`: valgene i appen og
formålene i varselinnstillingene og «Min plan».

`src/__tests__/personal/aktiviteter.test.ts` (#701, B1), med to syntetiske
fagmiljøer: kategoriene og meldingene like i databasen og domenet,
målgruppene (alle, stillinger per dato, personer, nye og avsluttede
medlemmer, ingen utenfor fagmiljøet), eierskapet og rettighetene, seriene
(bare denne, fremtidige og hele uten å røre tidligere datoer), overføringen,
loggen, kontoslettingen og oppbevaringen, dørklokken, at stempelet for
regelvirkningen står, og at aktivitetene er skjult når funksjonen er av og
under utprøving. Tilgangsmatrisen (`tilgangsmatrise.test.ts`) prøver de åtte
funksjonene for hver rolle og fagmiljø.
`src/__tests__/personal/aktivitetsmodell.test.ts` (B2): utkastene,
valgene i serievalget og det som sendes for hvert. Mot databasen med alle
migrasjonene: `aktivitetsfane.test.tsx` (fanen med Mine, ny aktivitet,
Administrer med «Hele gjentakelsen» og historikken, og aktivitetene i kalenderens
rad og dager, også over flere dager) og `aktivitetspanel.test.tsx`
(panelene: målgruppen, kategorien, tom dag, åpning, dørklokken, `P0002`
uten funksjonen eller medlemskapet, og et panel per standardkategori).

`src/__tests__/personal/aktivitetshistorikk.db.test.ts` (#957 del 2), med et
syntetisk fagmiljø og et annet ved siden av: versjonene og hendelsene av
loggen, gjenoppretting av en tidligere versjon som én loggført kommando med
merket, angre og gjør om, avvisningene (`PT409`, `P0002`, `22023`), en
slettet aktivitet for eieren og den lokale administratoren med den samme
eieren, ingen tilgang for andre eller på tvers av fagmiljøer, eierskapet som
aldri endres, eieren av en del som bare gjenoppretter sin del, én forekomst
(slettet, endret for seg og tilbake i serien) som én føring, statusene
aktiviteten gir, med egne statuser og bortvalg stående, og merket som ikke kan
endres og følger føringen når loggen ryddes. `aktivitetshistorikk.test.ts`
prøver versjonene, grupperingen, hva som kan gjenopprettes og tekstene uten
database, mot en fasit skrevet for hånd, og `aktivitetsfane.test.tsx` vinduene
(historikken, forhåndsvisningen, de slettede aktivitetene og knappen i
aktivitetsvinduet). For den samlede endringshistorikken (#957 del 3) prøver
den samme databasefila `personal_aktivitetsendringer`: føringene på tvers av
aktivitetene med roten, revisjonen og medarbeideren til aktøren, bare egne
deler for andre enn den lokale administratoren (også etter en sletting, og
ikke etter en overføring fra dem), ingenting for en vaktplanansvarlig uten
eierskap eller fra et annet fagmiljø, sidene med `grense` og `neste` (også
med flere føringer på det samme tidspunktet) og avvisningen av et ugyldig
søk. `aktivitetshistorikk.test.ts` prøver hendelsene for flere aktiviteter og
datoene og målgruppene en endring gjelder, og `historikkvinduer.test.tsx`
radene, filtrene, «Vis historikk» med gjenopprettingen og sidegrensen i
vinduet. Nettleserforløpet er QA AH1–AH11
(`src/__tests__/qa/personalaktivitetshistorikk.ts`).

`src/__tests__/personal/endringshistorikk.db.test.ts` (#957), med Sandkasse
og et andre syntetisk fagmiljø: versjonene av en dag og gjenoppretting av én
tidligere tilstand uten å røre resten, en tom celle og en dag før i dag;
perioder (forkortet, flyttet, fjernet med unntak, annen status, før i dag og
på ubestemt tid) som én sammenhengende registrering uten duplikater, med
nyere registreringer beholdt som unntak eller erstattet; gjentakende
statuser per forekomst, fra en dato og i sin helhet med unntakene; en vakt
hos en annen bare med bekreftelse, også på serveren; avvisning uten
tilstanden i historikken, for en annen medarbeider og mot en endret kalender;
angre og gjør om som ett steg; tilgangen for hver rolle og på tvers av
fagmiljøer; likt svar med og uten fritak; at oppslagene bruker indeksene; den
samlede oversikten med filtre og sidevis henting; og kontosletting av den
som har gjenopprettet. `historikk.test.ts` prøver grupperingen (bestillingens
eksempel, to-minuttersgrensen, en annen person, endringer som ender der de
begynte, handlinger som alltid står for seg), omfangene som tilbys, og et
søk over flere sider. `historikktekst.test.ts` prøver tekstene og
tidspunktene (også over sommertid), og `historikkvinduer.test.tsx` vinduene:
knappen i statusboblen etter rolle og for kladdceller, radene, forbeholdet
for den eldste tilstanden, forhåndsvisningen med omfang og konfliktvalg, en
kalender som er endret imens, og oversikten med filtrene.
Tilgangsmatrisen (`tilgangsmatrise.test.ts`) prøver de tre funksjonene for
hver rolle og fagmiljø.

Samtidighetstestene kjører de samtidige endringene med to forbindelser mot ekte
Postgres med hele databasestrukturen (kjøres når `OUSFAR_POSTGRES_URL` er satt,
og i CI med Postgres 17). De står i fire filer med felles oppsett
(`src/__tests__/hjelp/personalsamtidighet.ts`), så CI kan kjøre dem i hver sin
del: `personal.samtidighet.test.ts` (cellene, oppsettet, medlemskapet og
`repeatable read`), `personal-tilgang.samtidighet.test.ts` (tilgang, «Vis som»,
fordelingsgrunnlaget, kollega mot planlegger, dørklokken, fritaket, reglene og
påminnelsene), `personal-kladd.samtidighet.test.ts` (kladden) og
`personal-aktiviteter.samtidighet.test.ts` (aktiviteter, gjentakelser,
perioder og svartidene):

- i `read committed`, som data-API-et bruker: to som lagrer oppsettet fra den
  samme versjonen, to som endrer den samme cellen, den samme vakten til to,
  grensen rett i tabellen, fritaket mot en statusendring og mot flere celler
  samme dag i begge rekkefølger, at fritaket tar datoen før raden, at en status
  med fritak lagres i én transaksjon slik at et samtidig fritak eller en
  samtidig status gir konflikt for hele endringen, at en foreldet sletting,
  ny status eller merknad ikke fjerner eller gjenoppretter et fritak, i begge
  rekkefølger, begge retninger og ved angring, og en status som fjernes fra
  oppsettet mens den tas i bruk, i begge rekkefølger;
- i `read committed`: utpeking, lagring av oppsettet, endring i kalenderen og
  fritak mens rollen eller medlemskapet til den som handler fjernes;
- i `read committed`, i et fagmiljø der medlemmene er medarbeiderne (P2c):
  registreringen og kvalifikasjonene mot et medlemskap som avsluttes, i begge
  rekkefølger og rett i tabellen, og to endringer av innstillingene fra den
  samme revisjonen;
- i `read committed`: «Vis som» mot en lagring av oppsettet eller kalenderen i
  begge rekkefølger, og mot en administratorrolle eller et medlemskap som
  fjernes;
- i `repeatable read`: alle endringene stoppes med `25001`, også
  innstillingene, et avsluttet medlemskap og «Vis som»;
- (P3, A-NY-12) kollegaen og en planlegger som endrer kollegaens celle
  samtidig, i begge rekkefølger (`PT409`, ingen lydløs overskriving), og
  angring mot en celle planleggeren har endret, også mens endringen pågår;
- (P3) to endringer over de samme to månedene i motsatt rekkefølge: den andre
  venter på dørklokken og begge lagres, uten vranglås;
- (P3) et fritak og en merknad i samme måned i hver sin rekkefølge, med
  `personal_endre_kalender` og `personal_sett_fritak`, i to kommandoer og i én:
  begge lagres, uten vranglås;
- (P4a) kladden: to publiseringer av den samme kladden, en endring i kladden
  og en publisering i begge rekkefølger, en kollegas egen status og en
  publisering i den samme cellen i begge rekkefølger (K-KLA-5), en endring
  av en publisert vakt og en tilbaketrekking i begge rekkefølger, og en
  planleggers endring og en publisering samme uke uten vranglås; den som
  kommer sist, venter og avvises, og ingenting går tapt. I `repeatable read`
  stoppes kladden og publiseringen (`25001`);
- (#701) felles aktiviteter: eieren og den lokale administratoren som endrer
  hele serien, en deling mot én forekomst og en overføring mot eierens
  endring i begge rekkefølger fra den samme revisjonen gir `PT409` uten tap
  eller dubletter; en endring eller ny aktivitet som venter på et avsluttet
  medlemskap, en fjernet administratorrolle eller at aktivitetene slås av,
  avvises; `repeatable read` stopper endringen (`25001`);
- (P3, K-DAT-6) 30 medarbeidere med statuser hele arbeidsåret:
  `personal_kalender` for året svarer på under ett sekund for den lokale
  administratoren og planleggeren.
- (#701, A-AKT-09) det samme fagmiljøet med 29 aktiviteter (ukemøter,
  morgenmøte hver hverdag, annenhver og hver fjerde uke, en prosjektgruppe
  for ti og tjue enkeltaktiviteter, noen over flere dager) og ti unntak:
  `personal_aktiviteter` for 400 dager gir alle forekomstene uten dubletter
  og `personal_aktivitetsserier` alle seriene, begge på under ett sekund
  (målt 0,15 s og 0,02 s).

`src/__tests__/personal/medarbeidere.test.ts` (P2c), med et syntetisk
fagmiljø R som ikke er testmiljø og har en syntetisk godkjenning i
testdatabasen:

- 1:1: ingen medarbeidere før funksjonen er på, alle aktive medlemmer når den
  slås på, et nytt medlem og en invitasjon som tas imot, stillingen fra
  profilen, avsluttet og nytt medlemskap samme dag og senere, vernet av
  periodene, medlemskapene som følges mens funksjonen står av, et fagmiljø
  der funksjonen aldri har vært i bruk, andre fagmiljøer og Sandkasse;
- «Ny»: kvittert med et valg uten vakter, revisjonen og loggen, ny igjen
  etter en ny periode, og skjult for en kollega;
- bekreftelsen før noe fjernes (`ansettelse.bekreftelse.db.test.ts`, #1157):
  oppramsingen i entall og flertall, en senere første arbeidsdag som stopper
  med `PT428` uten at noe fjernes, tall som ikke lenger stemmer, lagringen
  etter bekreftelsen (også beskjeden om godkjent ferie), statuser fra felles
  aktiviteter som ikke telles, oppslaget før et medlemskap avsluttes og hvem
  som får det, og «ny» uten vakter etter nytt medlemskap samme dag;
- innstillingene: rollene, kvalifikasjonene fra i dag, formfeil, foreldet
  revisjon, synligheten, vaktandelen fra i dag og vernet av tidligere dager
  rett i tabellen, og pariteten med `validateDutySchedule` og `changesPast`;
- «Vis som»: lavere rolle håndhevet, aldri høyere, syntetisk identitet, aldri
  i et virkelig fagmiljø (heller ikke med en rad lagt inn forbi funksjonen),
  og fjernet når testmerkingen tas bort;
- vaktplanansvarlige: medlemmene den lokale administratoren velger blant.

### Paritetsprøvene, rekkefølgeprøven og forløpssimulatoren (#1113)

Fra revisjonen #1072: prøver som binder sammen regler som er skrevet to
ganger (i TypeScript og i SQL), og en simulator som finner feil ingen har
tenkt på å skrive en prøve for. De raske utgavene går med de vanlige testene;
de tunge kjøres for hånd når noe de dekker, er endret.

- **`paritet.db.test.ts`** regner det samme i domenet eller appen og i
  databasen over mange dager og tilfeller, og krever likt svar: arbeidsdag og
  helligdag (`calendarDayKind`, `holidayName` mot `personal.dagtype`,
  `personal.helligdag`), behovet (`requiredCount` mot `personal.behov`),
  vaktandelen (`dutySharePercentAt` mot `personal.vaktandel_paa`),
  hovedstatusen (`displayRank`, `byDisplayPriority` mot
  `personal.visningsrang`, `personal.cellens_ider`), regelsettet for en dato
  (`rulesForDate` mot `personal.oppsett_for`), hvem som er med
  (`aktivPaa`, `erMedFremover` mot `personal.aktiv_paa`,
  `personal.aktiv_fremover`) og det udekkede vaktbehovet (`dayCoverage` mot
  `personal.udekket`). Når en regel endres på den ene siden, feiler prøven
  til den andre er endret likt. En ny regel som skrives to ganger, får en
  prøve her. Et oppsett gjelder alltid fra dagen det lagres
  (`personal_lagre_oppsett`): appen bruker det gjeldende oppsettet fra i dag
  og fremover, så en versjon med start frem i tid ville gitt ulikt svar og
  finnes ikke.
- **`statusrekkefolge.db.test.ts`**: statusene samme dag gir det samme
  uansett rekkefølgen de legges inn i (alle parene, og triplene i alle seks
  rekkefølger), og egen-sperrene i appen (`ownChangeBlocker`) svarer som
  `personal.egen_sperre` for over tusen endringer. Den vanlige kjøringen tar
  hver åttende trippel; `REKKEFOLGE_ALT=1` tar alle (ca. to minutter).
- **Forløpssimulatoren** (`forlopssimulator.db.test.ts` og mappen
  `forlopssimulator/`; bruksanvisningen står øverst i `simulator.ts`) lager
  lange, tilfeldige forløp av det brukerne kan gjøre (statuser, perioder,
  gjentakelser, ferie, vakter og kladd, aktiviteter, medlemskap,
  gjenoppretting) mot den ekte databasen, og kontrollerer etter hvert steg
  egenskapene som alltid skal holde (`egenskaper.ts`, E01–E11) og det hver
  rolle får lese (`lesemodeller.ts`, L1–L7). L7 er pariteten for forløpet:
  appens `forlopsoppslag` (`forlopRundt`) skal gi det samme som
  `personal_forlop` for hver registrering. Fasiten (`fasit.ts`) er skrevet
  etter dokumentene og bruker ikke domenekoden.
  - Et forløp er et frø: det samme frøet gir det samme forløpet.
  - Den raske varianten (tre faste frø, under ett minutt) går alltid.
  - Den tunge: `FORLOP_KORTE=<antall>` (fra frøet `FORLOP_FRA`, hvert
    `FORLOP_STEG` steg), `FORLOP_LANGE=<antall>` (et helt arbeidsår) og
    `FORLOP_TIDLIGERE=1` (frøene som har funnet noe før). Ett forløp på 150
    steg tar ca. 25 sekunder.
  - Et brudd stopper forløpet med egenskapen, steget og meldingen, og sporet
    skrives til `spor-<frø>.json` i mappen `FORLOP_UT` (ellers systemets mappe
    for midlertidige filer). `FORLOP_FRO=<frø>` spiller det av på nytt, og
    `FORLOP_KRYMP=<frø>` (`forlopssimulator-krymp.db.test.ts`) fjerner
    hendelser til det enkleste forløpet som bryter den samme egenskapen
    (omtrent ett minutt per ti avspillinger). Et brudd på en lesekontroll
    (L1–L7) krympes med lesingen etter den siste hendelsen, i den samme runden
    som i forløpet (runden velger leserne og tidsrommet).
  - Et brudd er enten en feil i systemet eller i simulatorens kontroll.
    Spill av det krympede forløpet steg for steg og les tabellene
    (`spillAv`, `sluttbilde`) før det konkluderes. En feil i systemet får en
    sak og sin egen prøve med det krympede forløpet; en feil i kontrollen
    rettes i simulatoren. Frøet føres opp i `TIDLIGERE`.
  - `forlopssimulator-rekkefolge.db.test.ts` (tre frø;
    `FORLOP_REKKEFOLGE=<antall>` for flere) stokker rekkefølgen medarbeiderne
    handler i, og krever den samme slutt-tilstanden.
  - PGlite gir `54001 stack depth` etter ca. 2 900 avviste kommandoer i én
    instans. Hvert forløp bygger sin egen database; en prøve med mange
    avviste kommandoer må bygge den på nytt underveis, som
    `statusrekkefolge.db.test.ts`.

Tellevaktene for lesestien (antall oppslag uavhengig av antall rader, ingen
ny tegning for et uendret bilde, ett løp per forløp) står i
`lesesti.db.test.ts`, `lesesti-tegning.test.tsx` og `lesesti.test.ts` (#1112).

### Fallgruver ved utvikling i Personal

Erfaringer fra arbeidet i desember 2026 som ikke står i
[supabase/AGENTS.md](../supabase/AGENTS.md), [migrasjoner.md](migrasjoner.md)
eller [qa-testmiljo.md](qa-testmiljo.md):

- **Migrasjonsstempler.** Stemplene på `main` har ofte ligget en til to timer
  foran UTC. Sjekk de nyeste stemplene på `main` og i åpne PR-er rett før
  push, og la PR-en slås sammen like etter grønn CI.
- **Samme funksjon i to grener.** En ny migrasjon som definerer en funksjon
  på nytt, gir ingen git-konflikt når `main` har endret den samme funksjonen
  imens. Etter hver sammenslåing av `main`: `npm run db:vis -- skjema.funksjon`
  og bygg den nye definisjonen fra
  `git show origin/main:supabase/funksjoner/<skjema>.sql`, ikke fra et
  regenerert bilde.
- **Tilgangen.** Hver offentlige `personal_*`-funksjon må stå i en av
  listene i `tilgangsmatrise.test.ts` (`INNGANGER`, `FERIEANSVAR`,
  `TJENESTEFUNKSJONER` eller `NOKKELFUNKSJONER`),
  kalle `personal.krev_tilgang`/`personal.krev_skrivetilgang` direkte i
  teksten og ha `revoke all … from public, anon, authenticated,
  service_role` før den gis til de rette. En endret signatur føres i
  `funksjonskontroller.ts`, `tilgangsmatrise.test.ts` og
  `tilgangskatalog.test.ts`; `funksjonsbrytere.test.ts` har en eksakt liste
  over funksjonene.
- **Loggen kan ikke endres.** Prøver som trenger eldre loggrader, setter
  `set local session_replication_role = replica` i transaksjonen.
- **En check-constraint følger funksjonens OID** ved `alter function …
  rename`. En ny constraint på en tabell med eksisterende rader legges til
  med `not valid` eller kommentaren `-- validerer-eksisterende-rader: …`;
  produksjonen kan ha eldre oppsettrader som testdatabasen ikke har.
- **PGlite har én forbindelse.** Et kall som venter på en annen forbindelse
  inni `somServer`, henger. Samtidighet prøves i `*.samtidighet.test.ts`
  mot Postgres.
- **Oppsettet i testdatabasen** er ikke pilotens i produksjonen. Sandkasse
  har ikke `periodsBridgeDaysOff`, og det har heller ikke `PILOT` i
  `database.ts` (det er `defaultRuleSet()`); flere statuser, ferie og
  Referent må slås på med `nyOppsettversjon(p, (r) => with…(r))`. Sjekk
  oppsettet før du konkluderer om en regel som avhenger av det.
- **Speilet i TypeScript.** Normaliseringen av perioder finnes både i SQL og
  i domenet; endres den ene, må den andre og paritetsprøvene følge.
- **Utskrift i vitest** vises ikke uten `--silent=false` eller
  `--reporter=verbose`; skriv til fil i kladdeprøver.
- **Negative regulære uttrykk** i prøver blir stille tomme når en tekst
  endres. Sjekk at uttrykket treffer noe før du stoler på at det ikke gjør
  det.
- **`test:berort`** kjører hele samlingen når en migrasjon eller
  `package.json` er endret. Kjør da `src/__tests__/personal` (omtrent fire
  minutter) og migrasjonsprøvene lokalt, og la CI ta resten.
- **Nettleserprøver i skymiljøet:** start Docker med `sudo dockerd &`;
  første bygging av databasen tar omtrent fire minutter; kjør aldri to
  QA-skript samtidig; «Vis som» settes med en rad i `personal.vis_som`, og
  kalenderen husker siste dato mellom kjøringene.
- **Kalenderguiden** (`src/__tests__/qa/kalenderguide.ts`) feiler midt i
  desember fordi planen i juleukene ser annerledes ut, og Møte-migrasjonen må
  kjøres før `personal_pilot_flere_statuser` i eksempellaboratoriet.
- **Ingen `prettier --write`.** Repoet har ingen felles formatering; en
  formatering av hele filer gir store, uleselige differ.
