# Sikkerhetskopi og gjenoppretting

Rutinen for sikkerhetskopi av databasen etter Peders valg 15.11.2026 (D7a):
egne, krypterte kopier på gratisplanen (`docs/s4-pilotplan.md` §3.2 valg b).
Denne fila beskriver verktøyet (tiltak 2), prøven av det og kopiene i drift
(tiltak 3, issue #615, se «Kopiene i drift»). Lageret er Backblaze B2 i EU.
Peder er nøkkeleier. Kopien lages på en midlertidig maskin hos Vercel i
Stockholm, ikke på GitHubs maskiner
([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)).
Kopieringen av produksjonen står **av** til Peder har sagt ja til det.

## Mål

| | Mål |
| --- | --- |
| Tap av data (RPO) | Høyst ett døgn, med én kopi i døgnet |
| Tid til appen virker igjen (RTO) | Innen én arbeidsdag |

## Hva en kopi inneholder

Én fil, `ousfar-kopi-<tid>.tar.age`, kryptert med [age](https://age-encryption.org)
til én eller flere offentlige nøkler. Uten den private nøkkelen kan den ikke
leses. Kopien inneholder passordhasher og tofaktornøkler, så den lagres aldri
i repoet og aldri ukryptert. Ved siden av ligger signaturen,
`ousfar-kopi-<tid>.tar.age.sig` (se «Hvem som laget kopien»).

| Del | Hvordan |
| --- | --- |
| Roller, struktur og data | Supabases tredelte CLI-kopi: `db dump --role-only`, `db dump` og `db dump --data-only --use-copy`. Dataene i `auth`, også `auth.users`, `auth.identities` og `auth.mfa_factors`, er med. Tabellene i `auth` og `storage` innloggingsrollen ikke kan skrive i (som `storage.buckets_vectors`), fylles av plattformen selv og er ikke med. Rollefila har bare Supabases egne innstillinger og kjøres ikke ved gjenoppretting; OUSFARs endringer på rollene er blant tilpasningene |
| Migrasjonshistorikken | `supabase_migrations` for seg, og gjenopprettet som data, slik den står i kilden. Selve listen over migrasjoner (`supabase_migrations.schema_migrations`, over 7 MB tekst 16.12.2026) deles i biter som OUSFARs egne tabeller (`DELT_HISTORIKK` i `manifest.ts`), så bare nye migrasjoner hentes |
| OUSFARs tilpasninger i `auth` og `storage` | `tilpasninger.sql`, se under |
| Filene i Storage (profilbildene) | Hentet med Storage-API-et, med sjekksum per fil |
| Kurateringsarkivet | Bare navnet, summen og pakken filene ligger i. Filene endres aldri og kopieres én gang, i egne pakker (se «Kurateringsarkivet») |
| Auth-innstillingene | Fra Management API-et, uten felt som kan være hemmelige (bare med `--prosjekt`) |
| Navnene på Edge-hemmelighetene | Bare navnene, aldri verdiene (bare med `--prosjekt`) |
| `manifest.json` | Radtall og kontrollsum per tabell, filene, versjonene av Auth og Storage, referansen og tilpasningene, og bitene og sekvensene (se «Bare det som er endret») |
| Ikke med | Meldingene i direktemeldingene (Peders beslutning 3, 18.11.2026; samtalene uten tekst, lest-statusen, valgene og blokkeringene er med) og de flyktige køene for chatvarsler. Listen står i `UTELATTE_TABELLER` (`manifest.ts`); de står med null rader i manifestet, og innholdet leses aldri. Kopien stopper hvis en av dem er omdøpt, eller hvis en tabell som er med, viser til en av dem |

## Ett kopipunkt, også når appen er i bruk

Kopien kan tas mens noen skriver i appen, uten at den blir en blanding av
før og etter:

- En egen tilkobling holder et øyeblikksbilde av databasen åpent
  (`pg_export_snapshot()`) mens kopien tas. Alle dumpene leses i det
  (`pg_dump --snapshot`, lagt til i skriptene Supabase-CLI-en lager), og det
  samme gjør fingeravtrykket, radtallene og kontrollsummene i manifestet og
  listen over filer. Det som skrives underveis, kommer verken med i dumpene
  eller i manifestet.
- Filene i Storage ligger utenfor databasen. Storage gir hver opplasting en
  ny versjon, og innholdet til en versjon endres aldri. Når alle filene er
  hentet, leses radene i `storage.objects` på nytt: har en fil fått en annen
  versjon eller eTag enn i øyeblikksbildet, er den byttet eller fjernet
  underveis. Størrelsen, og md5-summen der eTagen er en, kontrolleres i
  tillegg. Da forkastes forsøket og kopien tas på nytt i et nytt
  øyeblikksbilde, høyst tre ganger; går det ikke, stopper kopien uten å lagre
  noe. Har en fil verken versjon eller md5-sum, kan innholdet ikke knyttes til
  øyeblikksbildet, og kopien stopper i stedet for å godta den.
- Kopipunktet holdes i én åpen transaksjon, så `--db-url` må være en direkte
  tilkobling eller en tilkobling i sesjonsmodus, ikke i transaksjonsmodus.

`src/__tests__/sikkerhetskopi.samtidighet.test.ts` prøver kopipunktet med
samtidig skriving på Postgres 17 ved hver CI-kjøring, og prøven under gjør
det samme med hele verktøyet.

## Strømmet, uten grense i minnet

Pakkingen, krypteringen, dekrypteringen og utpakkingen går rett fra prosess
til prosess (`tar | age` og `age -d | tar`), og dumpene skrives rett til fil.
Ingenting av kopien går gjennom Node, så størrelsen begrenses bare av disken.
Feiler ett av leddene, stopper kopien, og en halvferdig fil slettes.
Med `--kontrollnokkel` pakkes den krypterte kopien ut igjen før den godtas,
og hver fil sammenlignes med det som ble pakket.
`src/__tests__/sikkerhetskopi-pakking.test.ts` strømmer en fil på 192 MiB
gjennom kryptering og tilbake og krever at minnet ikke vokser med den.

## Tofaktor etter en gjenoppretting

Tofaktorfaktorene (`auth.mfa_factors`) følger med kopien, med den samme
nøkkelen når Auth har lagret den som vanlig base32. Nanomol bruker ikke tofaktor
nå: kroken før hvert innloggingstoken avviser den (`tilgangstoken_hook`).

Har plattformen slått på kryptering av nøklene, lagres de som
`{"key_id":…,"alg":…}`, kryptert med en nøkkel som bare plattformen har og som
ikke følger med en kopi. Et nytt prosjekt har en annen, så de kan ikke leses
der. Verktøyet behandler dette uttrykkelig:

- Kopien teller slike nøkler (`krypterteFaktorer` i manifestet) og sier fra.
- Gjenopprettingen begynner ikke når kopien har noen, før den som gjenoppretter
  har valgt `--fjern-krypterte-faktorer`. Da fjernes de faktorene etter at
  alt er kontrollert likt kilden, og brukerne skrives ut. De logger inn med
  passordet og melder inn tofaktor på nytt. Til de har gjort det, har de bare
  det vanlige innloggingsnivået (`aal1`), så krever en rolle tofaktor, får de
  ikke den myndigheten før faktoren er meldt inn igjen.

I dag er det ingen faktorer i produksjonen (15.11.2026). Prøven lager en
slik kryptert faktor for en syntetisk bruker og viser begge veiene.

## Hvem som laget kopien

`age` krypterer til en offentlig nøkkel, så hvem som helst som kjenner den,
kan lage en fil som lar seg dekryptere, også med egne SQL-filer og et
manifest som passer til dem. Derfor signeres hver kopi:

- Kopijobben har en privat Ed25519-nøkkel (`KOPI_SIGNERINGSNOKKEL`) og
  signerer filnavnet, tidspunktet og sha256 av hele den krypterte fila. Den
  ligger aldri i kopilageret.
- Den som gjenoppretter, oppgir den offentlige nøkkelen med `--avsender`, fra
  et sted utenfor kopilageret. Nøkkelen i signaturfila brukes aldri.
- Gjenopprettingen kopierer fila til sin private mappe og kontrollerer
  signaturen på den før noe dekrypteres, pakkes ut eller kjøres. En utskiftet
  kopi, en signatur med en annen nøkkel eller en manglende signatur stopper
  den uten at målet røres.
- `npm run sikkerhetskopi -- signeringsnokler --ut <mappe>` lager et par.
  Hvor de oppbevares, avgjøres med tiltak 3.

Det som ikke er med, og som gjenskapes på andre måter: Edge-funksjonene
rulles ut fra `main` (`docs/edge-funksjoner.md`); hemmelighetene og
nøklene i Vercel og GitHub settes på nytt av eieren, fordi et nytt prosjekt
får nye nøkler; alle må logge inn på nytt.

## Tilpasningene i `auth` og `storage`, og på rollene

Strukturen i `auth` og `storage` eies av Supabase og er ikke med i
`db dump`, og det er heller ikke rollene, som gjelder hele serveren. OUSFAR
har lagt til utløseren `paa_ny_auth_bruker` på `auth.users`, reglene for
profilbildene på `storage.objects` (også den begrensende regelen
`aktivt_medlemskap`, som ble laget med dynamisk SQL) og tidsgrensen for
`service_role`. Uten dem virker verken kontoopprettelsen eller profilbildene
etter en gjenoppretting.

Verktøyet (`src/drift/sikkerhetskopi/tilpasninger.ts`) lager et
fingeravtrykk av utløsere, regler, radsikkerhet og tilganger i de to
skjemaene, og av rollene, medlemskapene i dem og innstillingene på dem, både i kilden og i en **referanse**: en ren Supabase med de samme
versjonene av Auth og Storage, uten OUSFARs migrasjoner. Tilpasningene er
forskjellen. Kopien stopper hvis

- et objekt finnes i begge med ulik definisjon, eller bare i referansen
  (et plattformobjekt er endret, eller versjonene stemmer ikke), og OUSFARs
  migrasjoner nevner objektet;
- versjonene av Auth eller Storage er ulike;
- en utløser eller regel OUSFARs migrasjoner har laget på `auth` eller
  `storage`, mangler blant tilpasningene.

Referansen er en lokal Supabase fra CLI-en, og selv med de samme versjonene
skiller den seg fra skyen på noen plattformobjekter (den første ekte kopien
8.12.2026 fant 41: lagringstabeller for funksjoner skyen ikke har slått på,
tilganger og en `search_path` CLI-en setter lokalt). Et slikt objekt som
migrasjonene ikke nevner, kan ikke være OUSFARs endring. Da gjelder skyens
utgave (`skyreferanse`), navnene logges, og den tilpassede referansen lagres i
manifestet, så gjenopprettingen til et nytt prosjekt i skyen kontrolleres mot
det skyen har.

`tilpasninger.sql` kjøres i én transaksjon uten `or replace` og `drop`, så
den kan ikke overskrive et plattformobjekt. Etter gjenopprettingen skal målet
være nøyaktig referansen pluss tilpasningene. `src/__tests__/sikkerhetskopi.test.ts`
prøver dette i testdatabasen ved hver CI-kjøring.

## Bruk

Nøklene leses fra miljøet: `KOPI_SECRET_KEY` er den hemmelige nøkkelen for
Storage i prosjektet kommandoen gjelder, og `KOPI_SIGNERINGSNOKKEL` er den
private signeringsnøkkelen (PEM) til `ta`. `pg_dump` må ha minst serverens
hovedversjon (17); har maskinen en eldre, settes `KOPI_PG_BILDE` til et
Postgres-bilde med den (for eksempel `postgres:17`), og dumpene kjøres i Docker.

```
# 0. Signeringsnøklene, én gang
npm run sikkerhetskopi -- signeringsnokler --ut <mappe>

# 1. Referansen: et nytt, tomt Supabase-prosjekt (eller det lokale miljøet uten migrasjoner)
npm run sikkerhetskopi -- referanse --db-url <ren> --ut referanse.json

# 2. Kopien
KOPI_SECRET_KEY=… KOPI_SIGNERINGSNOKKEL=… npm run sikkerhetskopi -- ta --db-url <kilde> --api-url <kilde> \
  --referanse referanse.json --mottaker <offentlig age-nøkkel> --ut <mappe> [--prosjekt <ref>] \
  [--kontrollnokkel <privat age-nøkkel>]

# 3. Gjenopprettingen, alltid til et nytt, tomt prosjekt
KOPI_SECRET_KEY=… npm run sikkerhetskopi -- gjenopprett --kopi <fil.tar.age> \
  --identitet <privat age-nøkkel> --avsender <offentlig signeringsnøkkel> \
  --db-url <mål> --api-url <mål> [--signatur <fil.sig>] [--fjern-krypterte-faktorer]
```

Med `--prosjekt` kreves `SUPABASE_ACCESS_TOKEN`; mangler den, stopper kopien
i stedet for å bli ufullstendig.

Rekkefølgen ved gjenoppretting: signaturen, deretter roller, struktur og data i én transaksjon
(dataene med `session_replication_role = replica`, så utløserne ikke slår til),
deretter tilpasningene, deretter migrasjonshistorikken (strukturen, dataene og bitene
av listen over migrasjoner i én transaksjon), deretter filene.
Verktøyet nekter produksjonsprosjektet og et mål som ikke er tomt. Til slutt
sammenligner det radtall, kontrollsummer, filer og tilpasninger med kilden, og
stopper med avvikene hvis noe er ulikt.

Ved et reelt tap: lag et nytt prosjekt i samme region, gjenopprett dit, sett
Auth-innstillingene fra `auth-innstillinger.json`, gi beskjed til brukerne
verktøyet lister med fjernede tofaktorfaktorer, sett hemmelighetene i
manifestet på nytt, rull ut Edge-funksjonene og pek Vercel og GitHub til det
nye prosjektet. Det kan Peder sette i gang, og den andre systemarkitekten,
som har den uavhengige kopien av nøkkelfila (se «Kopiene i drift», «Nøklene»).

## Kopiene i drift

Jobben `.github/workflows/sikkerhetskopi.yml` tar kopien hver natt klokka
02:15 UTC (03:15 i Oslo om vinteren, 04:15 om sommeren) med koden i
`src/drift/sikkerhetskopi/` (`natt.ts`, `lager.ts`, `deler.ts`) og kommandoen
`npm run sikkerhetskopi -- natt`. Innstillingene står samlet i `drift.ts`. GitHub kan
utsette et planlagt tidspunkt i mange timer eller droppe det, så jobben har
også reservetidspunktene 03:45 og 05:15 UTC. Det første tidspunktet som
kommer, tar døgnets kopi (UTC); de andre finner den i lageret og lar den være.
Det samme gjør modus `natt`, så en egen utløser kan starte døgnets kopi
(`workflow_dispatch` med `modus=natt`) uten å ta en kopi til. 9.12.2026 kom
bare to av åtte planlagte kjøringer, og begge mange timer for sent. Derfor
startes `natt` (02:15 UTC) og `tilsyn` (06:45 UTC) også av en planlagt
Claude-oppgave i Nanomol Dev, som bare kaller `workflow_dispatch`.

Versjonene av Auth og Storage i produksjonen kan ha et tillegg i navnet
(`v1.100.1-version.1`, 9.12.2026). Referansen godtar det, så lenge bildet
med nøyaktig det navnet finnes (`gyldigVersjon` i `referanse.ts`).

**Hvor kopien lages.** Ikke på GitHubs maskin: GitHub gir ingen
databehandleravtale på en personlig konto ([databehandlere.md](databehandlere.md)
§2.6). GitHub-jobben leser bare versjonene i produksjonen og bygger
referansen (en ren Supabase uten data, i Docker), og ber så appens endepunkt
`/api/sikkerhetskopi` lage en midlertidig maskin hos Vercel i Stockholm
(Vercel Sandbox, `arn1`, `stockholm.ts`). Maskinen henter koden fra den samme
commiten, installerer `age` og `pg_dump` i produksjonens hovedversjon
(`scripts/sikkerhetskopi-stockholm.sh`) og kjører `natt` der, med referansen
og hemmelighetene fra jobben i filer (hemmelighetsfila slettes når den er
lest). GitHub-jobben viser den trygge loggen derfra og blir rød hvis kopien
feiler. Endepunktet slipper bare inn nattjobben på `main` i miljøet `backup`
(OIDC-token for kjøringen), og en kjøring ser og stopper bare sin egen
maskin. Maskinen har ingen varig lagring og slettes når kopien er ferdig;
stoppes den av tidsfristen på 85 minutter, forsvinner disken med den.
`natt` tar aldri en kopi av produksjonen utenfor maskinen. Modus `stockholm`
(for hånd i Actions) prøver maskinen uten produksjonsdata: oppsettet og
kontrollen av lageret derfra.

**På.** `PRODUKSJONSKOPI_PA` i `drift.ts` er slått på. Prosjektet var på
pause 30.11.–7.12.2026 og ble gjenopptatt av Peder, som valgte maskinen i
Stockholm 8.12.2026. Maskinen ble prøvd samme dag (modus `stockholm`, grønn),
og kopieringen ble slått på etter Peders ja. Står bryteren av, gjør
nattjobben bare kontrollen av nøkkelen og lageret (`kontroll`, under) og rører
ikke produksjonen, også om noen starter den med modus `kopi`.

### Bare det som er endret

En full kopi hver natt ville sendt hele databasen ut av Supabase hver gang:
over 600 MB tekst 27.11.2026, og om lag 19 GB i måneden mot 5 GB i
gratisplanen, delt med appen. Det meste endres aldri (revisjonene og
dokumentene i kurateringen legges bare til). Derfor deles dataene i OUSFARs
egne tabeller med primærnøkkel, og listen over migrasjoner, i **biter** på
databasens side (`deler.ts`):

- Radene sorteres etter nøkkelen. En rad avslutter en bit med sannsynlighet
  `radens størrelse / 2 MiB`, avgjort av en hash av nøkkelen alene. Grensene
  avhenger bare av radene selv, så en ny, endret eller slettet rad endrer bare
  biten den ligger i.
- Noen tabeller sorteres først etter andre kolonner (`DELORDEN`): nøkkelen
  er ofte en tilfeldig uuid, så dagens endringer ellers spres over nesten hver
  bit i tabellen. Revisjonene (også i kurateringen) og kommentarene sorteres
  etter tidspunktet (dagens nye havner i den siste biten), innholdselementene
  etter siden (de endres side for side). Målt mot produksjonen 11.12.2026:
  revisjonene gikk fra 26 til 2 MB hentet per døgn, innholdselementene fra 26
  til 4 MB og kommentarene fra 8 til 1 MB. Mindre biter hjalp lite (endringene
  er for spredt) og ville gitt mange flere filer og kall. Rekkefølgen inngår i
  identiteten. Finnes ikke kolonnene, eller kan de være tomme, deles tabellen
  etter nøkkelen, og loggen sier fra; testene på databasen migrasjonene bygger
  sjekker at hver tabell i `DELORDEN` har kolonnene. En ny kolonne eller en ny
  rekkefølge i en tabell gir nye identiteter, så hele tabellen hentes én gang.
  Referansekoblingene (om lag 6 MB per døgn) har ingen kolonne for siden og deles etter nøkkelen.
- Hver bit får en identitet: sha256 av formatet, tabellen, kolonnene og
  sha256 av hver rad, regnet ut i databasen i det samme øyeblikksbildet som
  resten av kopien. Bare identitetene går over nettet.
- Biter lageret alt har, hentes ikke. De nye hentes med `COPY` i
  øyeblikksbildet, krypteres hver for seg (`deler/<identitet>.age`) og
  kontrolleres mot radtallet i planen.
- Resten (strukturen, `auth`, `storage`, de små tabellene) tas som før, i den
  vanlige kopifila. Signaturen lister kopifila og hver bit med sha256, md5 og
  størrelse; gjenopprettingen bruker bare bitene signaturen lister, og legger
  dem tilbake med `COPY` i samme transaksjon som resten, med sekvensene.
- Signaturen lister også **mottakerne**, de offentlige `age`-nøklene kopien og
  bitene er kryptert til. Biter gjenbrukes bare fra en kopi med nøyaktig de
  samme mottakerne. Er `KOPI_MOTTAKERE` byttet, eller en nøkkel lagt til,
  hentes og krypteres alt på nytt den natten, så den nye kopien kan åpnes med
  hver nøkkel den nevner. Tilsynet blir rødt hvis den nyeste kopien er
  kryptert til andre nøkler enn dem jobben har.

Referansen lages på nytt hver natt: en ren Supabase med nøyaktig de samme
versjonene av Postgres, Auth og Storage som produksjonen, startet på GitHubs
maskin (`referanse.ts`) og sendt til maskinen i Stockholm. Den har ingen data.

### Lageret

Backblaze B2 i EU (`eu-central-003`), bøtta `ousfar-backup`, privat, med
versjoner og Object Lock. Jobben bruker S3-API-et direkte (`s3.ts`), uten
avhengigheter.

| Hva | Hvordan |
| --- | --- |
| Nøkkelen | Kontrolleres mot Backblaze hver gang, uten å vises: den gjelder bare `ousfar-backup`, uten filprefiks, på adressen i `drift.ts`, har rettighetene i `RETTIGHETER.kreves` og ingen av `RETTIGHETER.forbudt` (blant dem `bypassGovernance`). Ellers stopper jobben. Nøkkelen lages av nøkkelbyttet (under) |
| Lås | Hver fil legges inn låst i Governance-modus i 7 døgn. Jobben har ikke rett til å oppheve låsen, så en låst fil kan ikke slettes eller forkortes av den, heller ikke av den som får tak i nøkkelen |
| Rekkefølge | Først forlenges låsen på den nyeste hele kopien, så den siste gode kopien aldri går ut mens kopieringen feiler. Så nye biter, kopifila, forlenget lås på bitene som gjenbrukes, og til sist signaturen. Først når signaturen ligger der, er kopien hel |
| Kontroll | Etterpå leses kopien på nytt fra lageret: signaturen er ekte, hver fil finnes, er låst lenge nok, og kopifila og de nye bitene hentes tilbake og har nøyaktig innholdet som ble sendt. Her, og bare her, leses låsen på hver fil; forlengelsene setter låsen uten å lese den først (å sette er gratis, å lese har en daglig grense), og leser den bare når lageret nekter å forkorte den |
| Versjoner | Den riktige versjonen av hver fil velges etter md5 og størrelse i signaturen, så en fil noen har lagt over, aldri brukes. En signatur som ikke er signert med jobbens nøkkel, regnes ikke som en kopi |

### Nøkkelen til lageret

Nettsiden til Backblaze kan ikke lage en nøkkel med færre rettigheter: en
nøkkel for én bøtte med «Read and Write» får alltid også `bypassGovernance`,
`writeBucketRetentions` og `writeBuckets` (sett i den første kontrollen
28.11.2026), og kontrollen stopper på dem. Nøkkeleieren bruker ingen
terminal, så GitHub lager nøkkelen (`.github/workflows/lagernokkel.yml`,
`nokkelbytte.ts`). Det krever hovednøkkelen, som #615 ellers holder utenfor
GitHub; se «Beslutningen om hovednøkkelen» under.

1. Nøkkeleieren legger tre midlertidige hemmeligheter i miljøet `backup`:
   - hovednøkkelen fra Backblaze (*Generate New Master Application Key*), som
     `B2_OPPSETT_ID` og `B2_OPPSETT_NOKKEL`
   - et finkornet GitHub-token som bare gjelder `ousfar`, med *Environments*
     og *Secrets* skrive og høyst 7 døgns levetid, som `KOPI_GITHUB_TOKEN`

   Så startes «Nøkkelbytte for kopilageret» for hånd.
2. Jobben krever at bøtta har Object Lock bekreftet på (en status nøkkelen
   ikke får lese, regnes ikke som på). Den henter nøkkelen GitHub krever at
   hemmeligheter forsegles til, og stopper uten å lage noe om den ikke er
   gyldig (32 byte). Så lager
   den en nøkkel som bare gjelder `ousfar-backup`, med `RETTIGHETER.ny`, og
   kontrollerer den med den samme kontrollen kopijobben gjør, og at den har
   nøyaktig rettighetene byttet ba om: ingen ekstra og ingen mangler. Består
   den ikke, slettes den igjen.
3. Nøkkelen legges forseglet som ett par, `keyID:nøkkel`, i én hemmelighet,
   `B2_LAGERNOKKEL` (`forsegling.ts`, libsodiums `crypto_box_seal`, som
   GitHub krever). ID og nøkkel kan dermed ikke komme ut av takt. Nøkkelen
   vises aldri, heller ikke for nøkkeleieren. Utfallet står i oppsummeringen:

   | Utfall | Når | Hva jobben gjør |
   | --- | --- | --- |
   | Byttet | GitHub bekreftet lagringen (2xx) | Sletter den gamle nøkkelen og nøkler fra tidligere bytter, så de gamle hemmelighetene `B2_KEY_ID` og `B2_APPLICATION_KEY`, og starter kontrollen av lageret (se ryddingen etter byttet under) |
   | Uendret | Kontrollen avviste nøkkelen, GitHub avviste lagringen (4xx), eller forseglingen feilet før noe ble sendt | Sletter den nye nøkkelen igjen; kopijobben har fortsatt den gamle |
   | Uavklart | GitHub svarte 5xx eller ikke i det hele tatt | Sletter ingen nøkkel, så den som er lagret, virker. Kjør kontrollen for å se hvilken som er i bruk, og så byttet på nytt; det rydder de overflødige |

   **Ryddingen etter byttet** regnes bare som gjort når den er bekreftet;
   ellers blir kjøringen rød, og oppsummeringen sier nøyaktig hva som må
   slettes for hånd (byttet står likevel):

   - De gamle nøklene finnes med ID-ene kopijobben har brukt, både fra
     `B2_LAGERNOKKEL` og fra `B2_KEY_ID` (de gamle nøklene selv gis ikke til
     steget), uansett hva nøklene heter. Nøkler fra tidligere bytter finnes
     med navnet `ousfar-kopijobben-…`, men bare om de gjelder kopibøtta; en
     nøkkel med det navnet for en annen bøtte røres ikke.
   - Bare en nøkkel som gjelder kopibøtta alene, slettes. Slettingen regnes
     som gjort først når en ny, fullstendig nøkkelliste viser at den er borte.
     En nøkkel som gjelder mer, en som ikke kan slettes eller fortsatt finnes,
     og en liste som ikke kan hentes, gjør kjøringen rød.
   - `B2_KEY_ID` og `B2_APPLICATION_KEY` slettes først når de gamle nøklene er
     bekreftet borte. Til da holder de ID-en, så en ny kjøring av byttet (også
     etter et uavklart bytte) finner og sletter den opprinnelige nøkkelen.
     Kopijobben bruker paret, så de gjør ingen skade mens de står.
   - De gamle hemmelighetene regnes som slettet først når en fullstendig
     liste over hemmelighetene i `backup` viser at de er borte. Et 404 på
     slettingen er ikke nok: GitHub svarer også 404 når tokenet mangler
     tilgang.

   **API-versjonene** følger Backblazes dokumentasjon: innloggingen,
   bøttelisten og nøkkellisten bruker v4 (v3 utelater nøkler for flere
   bøtter, og en slik nøkkel kan ikke logge inn med v3). Den nye nøkkelen
   lages med v3 og `bucketId`, så den er en vanlig nøkkel for én bøtte som
   virker med alle versjonene. En nøkkel slettes med den versjonen som passer
   typen: v3 for en vanlig nøkkel (de v3-listen også viser), v4 for en
   flerbøttenøkkel. Testene bruker et falskt Backblaze med de samme
   svarformene og de samme avvisningene.
4. En midlertidig nøkkel som ikke er hovednøkkelen, slettes i Backblaze.
5. **Ryddesteget** kjører til slutt, også når byttet feiler eller jobben
   avbrytes. Det trenger verken checkout eller npm, så det kjører også når
   de stegene feilet. Det sletter de tre midlertidige hemmelighetene og
   regner hver som slettet bare når den fullstendige listen over
   hemmelighetene viser at den er borte (et 404 er ikke nok). Så ber det
   GitHub trekke tokenet tilbake; svaret 202 betyr bare at forespørselen er
   tatt imot, og oppsummeringen sier det. Kan en sletting ikke bekreftes,
   blir kjøringen rød, og oppsummeringen sier hva som må slettes for hånd.

Ryddingen kan ikke garanteres: GitHub kan stoppe en kjøring uten at
ryddesteget kjører, og hovednøkkelen kan ikke slettes, bare erstattes.
Derfor gjelder dette etter hver kjøring, uansett utfall:

- Nøkkeleieren lager en ny hovednøkkel i Backblaze (uten å ta vare på den).
  Da slutter den som lå i GitHub, å virke. Det er den eneste måten å trekke
  den tilbake på.
- Mangler «Ryddingen etter nøkkelbyttet» i oppsummeringen, eller er den
  rød, slettes `B2_OPPSETT_ID`, `B2_OPPSETT_NOKKEL` og `KOPI_GITHUB_TOKEN`
  for hånd i miljøet `backup`, og tokenet under *Settings → Developer
  settings → Personal access tokens*. Tokenet utløper uansett etter høyst 7
  døgn.

#### Beslutningen om hovednøkkelen

Issue #615 sier «ingen master-nøkkel». Nøkkelbyttet avviker fra det: i
minuttene mellom innleggingen og den nye hovednøkkelen ligger
hovednøkkelen, som gjelder hele Backblaze-kontoen, i GitHub-miljøet
`backup`. Den er bare tilgjengelig for koden på `main` i dette miljøet, og
bare dette steget leser den. Begrunnelsen:

- Alternativet uten hovednøkkel er å bruke nøkkelen fra nettsiden. Da må
  `bypassGovernance`, `writeBucketRetentions` og `writeBuckets` tillates for
  kopijobben for alltid, og låsen gjøres til Compliance, som ingen kan
  oppheve, heller ikke nøkkeleieren ved en feil eller et misbruk.
- Nøkkelbyttet gir kopijobben en nøkkel med nøyaktig det den trenger, og
  hovednøkkelen trekkes tilbake etterpå.

Avviket krever Peders uttrykkelige ja. Uten det startes nøkkelbyttet ikke.
Jobben startes bare for hånd og aktiverer ingenting av seg selv.

- Peders beslutning 28.11.2026: **ja**, hovednøkkelen kan ligge i GitHub i noen minutter under nøkkelbyttet, mot at han lager en ny hovednøkkel rett etterpå (valgt fremfor Compliance-låsen med nøkkelen fra nettsiden).

### Opprydding

Først når den nye kopien er hel og kontrollert, ryddes det (`oppryddingsplan`):

- Det ryddes ikke i det hele tatt uten en hel kopi fra de siste 26 timene.
- Den nyeste hele kopien beholdes alltid, uansett alder, med alle bitene den
  bruker. Det samme gjør hver hel kopi fra de siste 7 døgnene.
- Det som er yngre enn 2 døgn, røres ikke (en kopi under arbeid, en prøve).
- Ingenting utenfor mappene `kopier/`, `deler/` og `prove/` røres, heller ikke
  pakkene med kurateringsarkivet (`arkiv/`).
- En fil som fortsatt er låst, står til neste natt.
- Finnes det en signatur fra de siste 7 døgnene som jobben ikke kan
  kontrollere (for eksempel fordi signeringsnøkkelen er byttet), ryddes
  ingenting før den er eldre. Kopiene med den gamle nøkkelen står da hele
  oppbevaringstiden.

En bit som ingen kopi lenger bruker, er dermed borte om lag 8 døgn etter at
raden ble endret eller slettet.

### Varsler og kvoter

En rød kjøring betyr at noe er galt; GitHub varsler da eieren av repoet, som
for de andre nattjobbene. Nattjobben blir rød når kopien ikke kunne tas eller
ikke er hel i lageret, og når forbruket nærmer seg en gratiskvote
(`KVOTER`): når lageret har brukt 70 % av 10 GB i Backblaze, og når kopiene
alene ville brukt 30 % av de 5 GB Supabase gir i måneden. Trafikken regnes
i snitt over kopiene de siste sju døgnene (`trafikkSnitt`, lest av
signaturene): det hver kopi la i lageret, delt på tiden kopiene dekker. Én
natt alene sier lite: en ny FEST-utgave (om lag annenhver uke) skriver om hele
legemiddeltabellene, om lag 50 MB den natten (12.12.2026), mot 15–20 MB en
vanlig natt. Etter en omlegging av store tabeller
(som 24.–27.12.2026, 230–310 MB per natt) kan varselet derfor stå i en uke etter
at trafikken er nede igjen; kopien er like hel. Netter der minst halvparten av bitene var nye (første kopi, nye
mottakere, et nytt format) regnes ikke med. Finnes ingen slik natt å regne
med, brukes natten alene, delt på døgnene siden forrige kopi (`perDogn`). Loggen viser hvor mange nye biter og
hvor mange MB hver tabell ga, størst først (`nyePerTabell`), så det er lett å se hva som driver trafikken. Klokka 06:45 UTC kontrollerer jobben (`tilsyn`) at det finnes en
hel kopi fra de siste 26 timene; ellers blir den rød. Oppsummeringen av hver
kjøring viser tall og filnavn, aldri innhold eller nøkler.

Backblaze gir 2 500 kall per døgn (UTC) uten kostnad i hver av klassene B
(lese en fil eller låsen) og C (lister) for hele kontoen; skriving (A) er
gratis. Kontoen har ikke betalingskort, så over grensen avvises kallene til
grensen nullstilles kl. 00 UTC. Avviser lageret et kall, stopper jobben med
det (`Kallgrense`), og den regner aldri en kopi den ikke fikk lest, som
borte. Svarer lageret med en forbigående feil (500, 502, 503, 504) eller ikke
i det hele tatt, sender jobben samme kall opptil fire ganger i alt, med 2, 4
og 8 sekunders pause, eller så lenge lageret ber om (`Retry-After`, høyst
30 s) (`GJENTAK` i `s3.ts`). Nattkopien 17.12.2026 stoppet på én slik
500 InternalError. Hvert forsøk telles som et kall. Lagret lageret fila selv
om det svarte med en feil, blir det to like versjoner; for en signatur gjelder
den eldste, og den andre ryddes som andre filer ingen kopi viser til. Jobben teller
sine egne kall etter klasse (`S3.kall`) og viser dem i oppsummeringen, og
den blir rød når én kjøring alene har brukt 40 % av døgnets kall i B eller C
(`KVOTER.kallDag`, `KVOTER.kallVarsel`), så nattkopien og tilsynet alltid
får plass med margin til en kjøring for hånd. Som for trafikken varsles det
ikke etter den første kopien eller et bytte av mottakernøklene, når alle
bitene er nye og hentes tilbake én gang. Nattkopien bruker om lag ett
B-kall per fil i den nye kopien, pluss signaturene og de nye bitene.

Målt 27.11.2026: databasen er 510 MB, kopien om lag 640 MB tekst før
komprimering, og den vokser med om lag 130 MB i uka. Første kopi henter alt;
deretter bare de nye bitene.

### Tilgangen og hemmelighetene

Bare koden på `main` kjører med hemmelighetene: miljøet `backup` er
begrenset til `main`, jobben kjører bare på `main`, og aldri for en PR.
Actions er låst til faste versjoner, og bare én kjøring går om gangen. På
maskinen i Stockholm kommer `age` og `pg_dump` fra Ubuntus og PostgreSQLs
signerte pakkearkiv (PostgreSQLs nøkkel kontrolleres mot fingeravtrykket), og
Vercels bilde oppdateres hver natt.

| Hemmelighet i `backup` | Hva |
| --- | --- |
| `B2_LAGERNOKKEL` | Nøkkelen for bøtta som `keyID:nøkkel`, med rettighetene over, fra nøkkelbyttet. Før det første byttet: `B2_KEY_ID` og `B2_APPLICATION_KEY`, som byttet sletter |
| `B2_OPPSETT_ID`, `B2_OPPSETT_NOKKEL`, `KOPI_GITHUB_TOKEN` | Bare under nøkkelbyttet (over); ryddesteget sletter dem |
| `KOPI_MOTTAKERE` | Den offentlige `age`-nøkkelen (eller flere, skilt med mellomrom). Jobben stopper om det står en privat nøkkel der |
| `KOPI_SIGNERINGSNOKKEL` | Den private signeringsnøkkelen (PEM) |
| `KOPI_SUPABASE_TOKEN` | Et eget token for Management API-et med bare: *Database* skrive (for den midlertidige rollen), *Auth config*, *Edge Function secrets*, *API keys* og *API key secrets*, og *Connection pooling* lese, for produksjonsprosjektet |

Databasen leses med en midlertidig, skrivebeskyttet innloggingsrolle fra
Management API-et, den samme Supabase-CLI-en bruker. Den lages først når
referansen er bygget (det tar flere minutter, og byggingen holder prosessen),
passordet varer i fem minutter, fornyes 90 sekunder før det går ut hvis
kopien fortsatt holder på, og rollen slettes til slutt; det finnes intet fast
databasepassord hos jobben (`prosjekt.ts`). Tilkoblingspoolen tar i bruk et
nytt passord først etter en stund, så en innlogging som blir avvist, prøves
igjen med de samme ventetidene som Supabase-CLI-en (`innlogging.ts`: ni
forsøk over om lag 2,5 minutter), og loggen viser hvert avviste forsøk.
12.12.2026 brukte poolen over 2,5 minutter på et nytt passord; da passordet
ble fornyet hvert 100. sekund, slapp kopien aldri inn igjen etter første
fornying. Derfor fornyes det så sent som mulig, og planen og
kontrollsummene leses med noen få innlogginger i stedet for én per tabell
(`sporringer` i `kopi.ts`), så en vanlig kopi er ferdig med databasen før
passordet må fornyes. Feiler en fornying, stopper jobben. Rollen (`cli_login_…`) er ikke en tilpasning og kommer ikke med i
kopien. Den arver ikke leserettighetene (`noinherit`): hver økt går først over
til rollen den er laget for (`supabase_read_only_user`, lest av navnet), med
`set role` i psql og `--role` i hver `pg_dump`, der CLI-ens `--role "postgres"`
byttes ut (`arbeidsrolle`, `medArbeidsrolle` i `kopi.ts`). Passord og nøkler maskeres i loggen med en gang de er hentet.

### Loggen

Loggene i GitHub Actions er offentlige, og maskeringen skjuler bare kjente
hemmeligheter, ikke data. Kommandoene jobben kjører (`kontroll`, `natt`,
`tilsyn`), slår derfor på den trygge loggen (`logg.ts`) før noe annet:

- Bare linjene jobben selv setter sammen av faste tekster, tall, tidspunkter
  og filnavn i lageret, kommer i loggen og oppsummeringen. Alt annet som
  skrives, også fra biblioteker og direkte til stdout og stderr, forsvinner.
- Ved en feil, også en ingen fanget, står bare trinnet og hva slags feil det
  var (for eksempel `kopilageret svarte 503 SlowDown`), aldri meldingen:
  feilmeldinger fra databasen, Storage og `psql` kan ha data, filstier og
  verdier. Bare feil med faste tekster (`OffentligStopp`: en manglende
  hemmelighet, en feil nøkkel, et varsel om kvotene, navnene på
  tilpasningene som ikke kan skilles ut) står med meldingen. En feil fra
  `psql` eller `pg_dump` står med en fast kategori og SQLSTATE-koden (for
  eksempel `psql: rollen mangler en rettighet (SQLSTATE 42501)`, `feil.ts`),
  aldri med meldingen fra databasen. En uventet feil (ikke en `Stopp`) står
  også med kodestedet: de øverste kallene i stakken som `funksjon@fil:linje`
  (`kodested`), uten meldingen.
- Et forsøk som forkastes fordi kilden ble endret, logges uten grunnen.

Testen `sikkerhetskopi-logg.test.ts` kjører med syntetiske markører (en
filsti, en SQL- og en HTTP-feil, utskrift fra `psql`, en hemmelighet) og
krever at ingen av dem når loggen eller oppsummeringen. Lokalt, og ved en
gjenoppretting, skrives hele feilen som før.

### Kurateringsarkivet

Det store innholdet i avsluttede kurateringer ligger i Storage-bøtta
`kurateringsarkiv`, ikke i databasen
([kurateringsgrener.md](kurateringsgrener.md), «Arkivet»). Bøtta er arkivet;
sikkerhetskopien av den er pakkene under `arkiv/` i kopilageret. De to
forveksles ikke: appen leser aldri pakkene, og pakkene ryddes aldri.

- Jobben som tar nattkopien, arkiverer rett etterpå, på den samme maskinen i
  Stockholm (`src/drift/kurateringsarkiv.ts`). Hver pakke har filene til opptil
  40 kurateringer, er kryptert til de samme nøklene som kopiene og låst i 365
  døgn. Etter låsen står den til noen fjerner den bevisst.
- Den nattlige kopien viser til pakkene i stedet for å hente filene på nytt, så
  arkivet koster verken trafikk eller plass per natt. `hent` laster ned
  pakkene kopien trenger, og `gjenopprett --arkiv` legger filene i den nye
  bøtta og kontrollerer hver av dem mot summen i databasen.
- `gjenopprett` stopper hvis kopien har arkiverte kurateringer og `--arkiv`
  mangler. `--uten-arkiv` gjenoppretter alt annet først, for eksempel for å få
  appen opp raskt; til filene er lagt inn, svarer appen at arkivet ikke er
  tilgjengelig for de kurateringene.
- Mangler en fil i bøtta, varsler nattjobben. Fila ligger i pakken raden i
  `kuratering.arkiv` peker på (`kopi`), med det samme navnet som i bøtta
  (`<gren>/<sum>.json.gz`): pakk den ut med `age -d -i <nøkkelfila> <pakke> | tar x`
  og last den opp igjen under det navnet. En feil fil slipper ikke gjennom;
  hver lesing kontrollerer summen.
- Er en pakke borte, eller er nøklene byttet, lager jobben neste natt nye pakker
  av filene i bøtta. **Den gamle nøkkelfila beholdes derfor til det har gått 7
  døgn etter at jobben har meldt om ny kopi av hele arkivet**; kopien fra natten
  nøklene ble byttet, viser fortsatt til de gamle pakkene.
- Jobben varsler når arkivet nærmer seg 70 % av den gratis lagringen i Storage
  (1 GB). Pakkene teller med i lageret som vanlig.

### Nøklene

Den private `age`-nøkkelen og den offentlige signeringsnøkkelen ligger
**aldri** i GitHub eller Backblaze, og går aldri gjennom Claude. Nøkkeleieren
lager dem på nøkkelsiden (`npm run sikkerhetskopi:nokkelside -- side.html`,
koden i `nokler.ts`), i sin egen nettleser, uten nettverkskall:

1. Siden lager et `age`-par og et Ed25519-par.
2. Nøkkeleieren tar vare på nøkkelfila (den private `age`-nøkkelen og den
   offentlige signeringsnøkkelen) to uavhengige steder, for eksempel i
   passordbehandleren og hos den som har beredskapen.
3. Nøkkeleieren legger `KOPI_MOTTAKERE` og `KOPI_SIGNERINGSNOKKEL` i `backup`.

Nøkkelfila kan brukes som den er: som `--identitet` og som `--avsender`.
Nøkkeleier er Peder; den uavhengige kopien av nøkkelfila ligger hos den andre
systemarkitekten, som kan sette i gang en gjenoppretting (Peder, 28.11.2026).

**Nye nøkler.** Lages nye nøkler på nøkkelsiden, tas den gamle nøkkelfila vare
på (begge steder) til kopiene med den er eldre enn 7 døgn: den trengs for å
åpne dem og for å kontrollere signaturene deres. Natten etter krypteres alt
til den nye `age`-nøkkelen (over), og med en ny signeringsnøkkel ryddes ingen
kopi med den gamle før oppbevaringstiden er ute.

### Kontrollen av lageret

`npm run sikkerhetskopi -- kontroll` (modus `kontroll` i jobben, og hver natt
til kopieringen er slått på) bruker ingen produksjonsdata: den kontrollerer
nøkkelen, at bøtta har Object Lock, legger inn en syntetisk prøvefil låst i
24 timer, henter den tilbake, og krever at slettingen av den blir nektet.
Ellers verner ikke låsen kopiene, og jobben stopper. Gamle prøvefiler ryddes.

### Gjenopprette fra lageret

```
# Henter den nyeste hele kopien (eller --kopi <fil>), kontrollert mot signaturen
B2_KEY_ID=… B2_APPLICATION_KEY=… npm run sikkerhetskopi -- hent --avsender <nøkkelfila> --ut <mappe>

# Gjenoppretter til et nytt, tomt prosjekt; bitene leses fra <mappe>/deler
KOPI_SECRET_KEY=… npm run sikkerhetskopi -- gjenopprett --kopi <mappe>/<fil.tar.age> \
  --identitet <nøkkelfila> --avsender <nøkkelfila> --db-url <mål> --api-url <mål> --arkiv <mappe>/arkiv
```

Resten er som under «Bruk». Etter en gjenoppretting må det som var slettet
etter at kopien ble tatt, slettes på nytt (se
[pasientopplysninger.md](pasientopplysninger.md)). Gjenopprettingsprøven med
en ekte kopi (tiltak 4) krever Peders ja.

## Prøven i det lokale testmiljøet

```
npm run sikkerhetskopi:prove
```

Prøven bruker bare syntetiske brukere i Docker og sletter alt etterpå. Den
lager referansen fra en ren Supabase, bygger kilden med migrasjonene, en
syntetisk administrator og en bruker med profilbilde, tar en kryptert og signert kopi
mens en egen tilkobling hele tiden skriver til to tabeller i samme transaksjon
og profilbildet, som har fått en eTag som ikke er en md5-sum, byttes med et
like stort bilde i første forsøk,
sletter databasen, gjenoppretter i en ny, ren Supabase og kontrollerer
punktene i planens §3.2:

1. radtall og kontrollsummer per tabell, også i `auth`;
2. migrasjonshistorikken;
3. filene;
4. at administratoren logger inn med sitt gamle passord;
5. at målet er nøyaktig referansen pluss tilpasningene;
6. at en ny bruker opprettes gjennom `opprett-bruker`, får profil og
   medlemskap og kan logge inn, og at en bruker uten myndighet avvises;
7. at profilbildereglene holder: egne bilder kan legges inn, byttes og
   fjernes, en annens kan ikke;
8. tiden gjenopprettingen tok;

og dessuten at administratorens tofaktorfaktor er med uendret, at
gjenopprettingen ikke begynner med en kryptert tofaktornøkkel uten valget og
lar målet være urørt, og at faktoren med valget fjernes etter kontrollen og
brukeren logger inn med passordet; og at to forfalskede kopier, kryptert til
den samme mottakeren med egne SQL-filer, avvises før noe åpnes, med målet
urørt: den ene med den ekte signaturen, den andre signert med en annen nøkkel;

og dessuten at skrivingen underveis ga ett sammenhengende kopipunkt (like
mange rader i begge tabellene, uten hull, og færre enn kilden fikk), og at
første forsøk ble forkastet fordi profilbildet ble byttet, og kopien tatt på
nytt med det nye bildet.

Så tar prøven nattens kopi slik GitHub-jobben gjør (`kjorNatt`), mot et falskt
lager med versjoner og Object Lock, fire «netter» med klokka spolt fram: den
første kopien; en ny etter at én rad er endret, der bare bitene med endrede
rader hentes; en etter at mottakernøkkelen er byttet, der alt krypteres på
nytt; og en etter oppbevaringstiden, som rydder kopiene med den gamle
nøkkelen og lar den forrige stå låst. Kopiene fra natt 1, 2 og 4 hentes fra
lageret og gjenopprettes hver i sin nye, rene Supabase, natt 4 med bare den
nye nøkkelen og etter oppryddingen: signaturen, tabellene, kontrollsummene,
filene og tilpasningene, innloggingen, profilbildet og radene slik de var da
kopien ble tatt. En avsluttet kuratering arkiveres før den første kopien, får ny
pakke etter nøkkelbyttet, og leses med hele innholdet etter hver
gjenoppretting. Ingen fil i natt 4 kan åpnes med den gamle nøkkelen.

Kilden har en direktemelding med en kjent tekst. Alt kopiene har (kopifila og
hver bit) dekrypteres og letes gjennom: teksten finnes ikke. Etter hver
gjenoppretting står samtalen, lest-statusen, valgene og blokkeringen, uten
meldingen. En innloggingsrolle slik Management API-et lager den
(`cli_login_…`, med medlemskap og innstilling), blir ikke en tilpasning.

### Resultater

| Dato | Miljø | Resultat | Tid |
| --- | --- | --- | --- |
| 26.12.2026, kurateringsarkivet (#1284) | Som under, med en avsluttet kuratering arkivert før den første kopien | Alle punktene i orden: 210 tabeller, 51 biter. Den arkiverte kurateringen var ute av databasen og ble lest likt fra arkivet, fikk ny pakke etter nøkkelbyttet, og ble lest likt etter alle de fire gjenopprettingene. Tofaktorfaktoren legges nå rett i tabellen, fordi appen ikke lenger godtar slik innlogging | 5 s for gjenopprettingen |
| 28.11.2026, kopiene i drift (PR #617) | Det lokale testmiljøet (Supabase-CLI 2.120.0), syntetiske brukere, falskt lager med versjoner og Object Lock | Alle 49 punktene i orden. Den direkte kopien som før: 153 tabeller og 1 fil like kilden, 264 skrivinger i kopien og 472 i kilden, to forsøk, begge forfalskninger avvist. Natt 1: 34 biter. Natt 2: 1 av 34 nye etter én endret rad. Natt 3, ny mottakernøkkel: 34 av 34 nye, og tilsynet godtar bare den nye. Natt 4, etter 10 døgn: 39 filer ryddet, den forrige kopien sto låst, 0 nye biter, og ingen fil kunne åpnes med den gamle nøkkelen. Natt 1, 2 og 4 hentet fra lageret og gjenopprettet hver i sin rene Supabase (natt 4 med bare den nye nøkkelen): like kopien, gammel innlogging, profilbildet og radene som da kopien ble tatt. Teksten i direktemeldingen fantes ikke i noen av kopiene; samtalen, lest-statusen, begge valgene og blokkeringen sto. Innloggingsrollen ble ikke en tilpasning (10 tilpasninger, som uten den). Punkt 6 som under | 12 s for gjenopprettingen |
| 15.11.2026, etter andre kontroll | Som under, med et like stort profilbilde uten md5-eTag og to forfalskede kopier | Alle punktene 1–8 i orden: 147 tabeller og 1 fil like kilden, 207 skrivinger i kopien og 360 i kilden da skrivingen stoppet; byttet av det like store bildet ble avslørt av versjonen, og kopien tatt på nytt; begge forfalskede kopier avvist før noe ble åpnet, med målet urørt; tofaktor som under. Punkt 6 som over | 13 s for gjenopprettingen |
| 15.11.2026, etter kontrollen | Som over, med samtidig skriving, et byttet profilbilde og tofaktor | Alle punktene 1–8 i orden: 147 tabeller og 1 fil like kilden, 206 skrivinger i kopien og 362 i kilden da skrivingen stoppet (ett sammenhengende punkt), første forsøk forkastet og kopien tatt på nytt med det nye bildet, kopien pakket ut og prøvd før den ble godtatt. Administratoren nådde `aal2` med sin gamle nøkkel; uten valget ble gjenopprettingen stoppet med målet urørt, med valget ble den krypterte faktoren fjernet og brukeren listet. Punkt 6 som over | 13 s for gjenopprettingen |
| 15.11.2026 | Det lokale testmiljøet (Supabase-CLI 2.120.0), syntetiske brukere | Alle punktene 1–8 i orden: 145 tabeller og 1 fil like kilden, 7 tilpasninger på plass og ingen ekstra, gammel innlogging virker, ny bruker får profil og medlemskap, uten myndighet avvist, profilbildereglene holder. Punkt 6 brukte databasekallene `opprett-bruker` gjør, fordi Edge-kjøretøyet i skymiljøet ikke når npm-registeret; prøven bruker selve funksjonen der den kan starte | 14 s for gjenopprettingen |

Kopiene av produksjonen er i drift fra 8.12.2026 (tiltak 3). Den første
kopien ble lagt i lageret 8.12.2026 kl. 09.58 UTC (512 biter, 182 tabeller,
8 filer), men kontrollen i lageret etterpå stoppet med `AssertionError
ERR_ASSERTION` mens over 500 filer ble hentet tilbake. Den neste kopien, kl.
10.41 UTC (kjøring 48041317032), gjenbrukte 496 biter, la inn 19 nye og ble
kontrollert hel i lageret: 517 filer låst til 15.12.2026, de 20 nye hentet
tilbake og like, 735 MB i lageret og om lag 1,2 GB trafikk fra Supabase regnet
til en måned.

Årsaken til feilen i kontrollen er ikke funnet. Den kom ikke fra vår kode, og
trolig fra `fetch` mot det ekte lageret. Den kan komme igjen når mange filer
er nye i samme kjøring: etter et bytte av mottakernøklene (alle bitene
krypteres på nytt), etter en lang pause eller ved store endringer i
databasen. Kopien er da lagt i lageret og låst, men ikke kontrollert, og
jobben står rød. Loggen viser kodestedet (`kodested`, «Loggen»), og feilen
følges opp i [#803](https://github.com/peohol/nanomol/issues/803). Prøven med en ekte kopi av produksjonen (tiltak 4) er ikke gjort; den
krever Peders ja (D7b).

Samme dag (kl. 10.44 UTC) varslet Backblaze at kontoen hadde nådd døgnets
2 500 gratis kall i klasse B. Det kom av seks prøvekjøringer på rad: hver
kopi leste låsen på hver fil tre ganger (om lag 1 550 kall i den siste).
Kjøringen var grønn, og kvoten ble ikke endret. Siden leses låsen bare én
gang per fil, i kontrollen, og oppryddingen bruker lageret slik kontrollen
leste det, så nattkopien bruker om lag en tredjedel av kallene, og jobben
teller og varsler selv (over).

Resten av døgnet avviste Backblaze lesingen. Det ble først klart neste
morgen. To planlagte kjøringer, som GitHub startet over ti timer for sent,
feilet:

- Kopien kl. 13.08 UTC fikk ikke lest signaturene. Den regnet dem som uekte og
  trodde lageret var tomt. Derfor hentet den alle 516 bitene på nytt og la dem
  inn med lås, men kontrollen etterpå fikk heller ikke lest signaturen.
- Tilsynet kl. 19.05 UTC fant ingen hel kopi.

Etter nullstillingen kl. 00 UTC var alle tre kopiene hele (tilsyn 9.12
kl. 07.06 UTC). Siden stopper jobben når lageret avviser et kall. Kopien har
dessuten to reservetidspunkter, 03:45 og 05:15 UTC, som bare tar en kopi når
døgnet ikke har en hel kopi fra før (`dagensKopi`). Det dobbelte opplegget
fra kl. 13.08 ryddes når låsen går ut.

10.12.2026 kl. 07.59 UTC ble det tatt en kopi for hånd etter to døgn uten
kopi (en ny versjonsbetegnelse fra Supabase stoppet referansen 9.12). Kopien
er hel og kontrollert. Den hadde 541 biter, 128 av dem nye, og hentet 219 MB.
Den brukte 679 kall i klasse B. Jobben ble likevel rød: trafikken for to døgn
ble regnet som ett døgn og ganget opp til 6,6 GB i måneden. Regnet per døgn er
det om lag 3,3 GB, som fortsatt er over varselgrensen. Hvilke tabeller som gir
de nye bitene, følges opp i #615.

Kopiene i drift prøves i CI uten Docker: lageret mot et falskt S3-lager med
versjoner og Object Lock (`src/__tests__/sikkerhetskopi-lager.test.ts`),
bitene på ekte Postgres 17 (`sikkerhetskopi.deler.test.ts`, også mot
databasen migrasjonene bygger) og nøklene mot `age`
(`sikkerhetskopi-nokler.test.ts`).
