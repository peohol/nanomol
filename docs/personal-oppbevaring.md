# Personal: automatisk sletting etter oppbevaringstiden

**Status 7.12.2026:** plan, ikke bygd. Automatisk sletting er **ikke** aktivert
i produksjonen, og planen aktiverer den ikke. Oppgaven er #754 (`ansvar:personal`).
Når ryddingen er bygd, blir dokumentet beskrivelsen av den.

Oppbevaringstidene er vedtatt (Peder 3.12.2026 for kalenderen, 4.12.2026 for
gjentakelsene og aktivitetene; [personal.md](personal.md) §3.4,
[personal-pilot.md](personal-pilot.md) §1.3 og §1.11):

- **registreringene** (kalenderen, gjentakelsene og aktivitetene): 24 måneder
  etter datoen de gjelder;
- **loggene og revisjonssporene**: 12 måneder etter at de ble skrevet;
- **kvalifikasjoner og vaktandel**: så lenge personen er medlem, deretter som
  registreringene.

Planen endrer ingen av disse. Den sier hvordan de håndheves, når, og hva som
må være på plass før noe slettes.

## 1. Når de første opplysningene når grensen

Anslått uten å lese personaltabellene i produksjonen (§3.1 i
personal-pilot.md): ut fra når tabellene og opplysningene kom inn.

| Hva | Eldste | Når grensen | Kilde |
| --- | --- | --- | --- |
| Loggene (endringsloggen, innstillingsloggen, publiseringene) | Tabellene kom i produksjonen 27.–28.11.2026 (Sandkasse, systemarkitektenes egne medlemskap) | **Tidligst ca. 27.11.2027** | Tidsstemplene på migrasjonene `20261127210000`–`20261129080000` |
| Loggene i piloten | Trinn A 3.12.2026; den gamle vaktplanen ført inn 7.12.2026 | 3.12.2027 og 7.12.2027 | personal-pilot.md §2.3 |
| Revisjonssporet for gjentakelsene og aktivitetsloggen | 4.12.2026 | 4.12.2027 | Migrasjonene `20261204140000` og `20261204160000` |
| Registreringene i piloten | Den gamle vaktplanen fra 29.6.2026 | 29.6.2026 står til og med 29.6.2028, og slettes natten til 30.6.2028 | Innføringen 7.12.2026 |

**Loggene er det som binder:** de første når grensen i slutten av november
2027, sju måneder før registreringene. Den nattlige kontrollen (§3.4) måler
den faktiske alderen fra første kjøring, så anslaget blir erstattet av tall.

## 2. Frister

| Frist | Hva | Hvem |
| --- | --- | --- |
| **1.6.2027** | **Implementeringen er ferdig:** bygd, testet, kontrollert av ChatGPT, slått sammen, og går hver natt i produksjonen som tørrkjøring (telling uten sletting) | Claude bygger; ChatGPT kontrollerer og slår sammen |
| 1.10.2027 | **Aktiveringen:** Peder har sett tellingene fra tørrkjøringen og sagt ja, og aktiverings-PR-en (§3.3) er slått sammen | Peder avgjør; Claude lager PR-en |
| 30 dager før første grense | Står aktiveringen fortsatt av, blir den nattlige kjøringen rød hver natt, og GitHub varsler eieren av repoet (§3.4) | Automatisk |
| Ca. 27.11.2027 | De første loggene når grensen | |

Fristen 1.6.2027 gir et halvt år før de første opplysningene når grensen,
kommer før sommerferien, og gir fire måneder med tellinger før aktiveringen.
Ingenting hindrer at det bygges tidligere.

## 3. Løsningen

Alt gjenbruker det som finnes: de to ryddefunksjonene for gjentakelsene og
aktivitetene, og den nattlige jobben som håndhever lagringstiden for chatten.

### 3.1 Én ryddefunksjon i databasen

`personal.rydd_oppbevaring(utfor boolean)`, `security definer`, uten rettigheter
for `anon`, `authenticated` og `service_role` (som de to som finnes). Den

1. regner grensene én gang, fra datoen i Oslo:
   `grense = (now() at time zone 'Europe/Oslo')::date - personal.oppbevaring_registreringer()`
   og `logg_grense = now() - personal.oppbevaring_logger()`. Lagringstidene står
   bare i de to funksjonene (`interval '24 months'` og `interval '12 months'`), som
   `intern.gruppechat_lagringstid()` for chatten;
2. kaller de ryddefunksjonene som finnes, med de samme grensene:
   `personal.rydd_statusserier(grense, logg_grense)` og
   `personal.rydd_aktiviteter(grense, logg_grense)`;
3. rydder kalenderen (det nye, tabellen under);
4. gir antallet slettede rader per tabell som `jsonb`, og ingenting annet: ingen
   navn, datoer for enkeltpersoner, merknader eller statuser.

Med `utfor = false` (tørrkjøring) gjør den nøyaktig det samme inne i en
deltransaksjon som rulles tilbake til slutt (`begin … exception`), og gir
antallene den ville slettet. Tørrkjøringen bruker altså den samme koden som
slettingen.

Loggene kan ikke endres eller slettes av andre. Som i `rydd_aktiviteter`
(`personal.rydder_aktiviteter`) slipper utløserne gjennom en sletting bare når
ryddefunksjonen har satt et flagg for transaksjonen; flagget gjøres felles for
Personal (`personal.rydder`), og det gamle navnet brukes ikke lenger.

**Kalenderen, det nye:**

| Tabell | Slettes | Grense |
| --- | --- | --- |
| `oppforinger` (registreringene) | Dato før grensen | 24 mnd |
| `dager` (låsen og tellingen per dato) | Dato før grensen | 24 mnd |
| `kladdceller` | Dato før grensen; en kladd uten celler som sluttet før grensen | 24 mnd |
| `endringer` (kalenderens historikk) | Skrevet før logggrensen, eller dato før grensen | 12 mnd |
| `innstillingslogg` | Skrevet før logggrensen | 12 mnd |
| `publiseringer` og `publiseringsceller` | Publisert før logggrensen | 12 mnd |
| `kvalifikasjoner` | Sluttet før grensen | 24 mnd |
| `medarbeiderperioder` og `tidligere_stillinger` | Sluttet før grensen | 24 mnd |
| `vaktandeler` | Hele raden når medarbeiderens siste medlemsperiode sluttet før grensen; ellers delene av planen som var avløst eller sluttet før grensen (den som gjaldt ved grensen, står bare så lenge medarbeideren har en medlemsperiode innenfor oppbevaringstiden) | 24 mnd |
| `medarbeidere` | En medarbeider som sluttet før grensen og som ingenting lenger peker på («Tidligere medarbeider» etter B9 og gamle avsluttede medlemskap) | 24 mnd |

Rekkefølgen følger fremmednøklene: loggene først, så registreringene,
periodene og til slutt medarbeiderne. Låsene tas i den rekkefølgen kommandoene
bruker (personal-database.md), så ryddingen aldri vranglåser med en
planlegger. Den rører ingenting fra grensen og fremover: fordelingen ser 365
dager bakover og «År»-visningen ett år, så de regnes som før.

**Det som ikke ryddes etter alder:** regeloppsettene (`oppsett`, ingen
personopplysninger), påminnelsene og visningsvalgene (`paaminnelser`,
`vis_som`, den enkeltes egne valg, slettes med kontoen), og køene som tømmes i
samme transaksjon (`varselko`, `fritaksringer`, `serieringer`).

### 3.2 Den nattlige jobben

Ryddingen legges inn i den jobben som håndhever lagringstiden for chatten
(`.github/workflows/gruppechat-lagringstid.yml`, `scripts/gruppechat-lagringstid.ts`),
som et nytt ledd i `LAGRINGSJOBBER`. Spørringene står i en egen modul
(`src/drift/personalOppbevaring.ts`), så testene kjører de samme mot
testdatabasen. Jobben gjør per ledd én skrivende spørring og én skrivebeskyttet
kontroll, skriver bare antall og alder i sammendraget, og blir rød når noe går
galt; GitHub varsler da eieren, og neste natt prøver den igjen. Jobbens navn
og innledning utvides til «lagringstid» generelt; chatleddene endres ikke.

### 3.3 Av til Peder har sagt ja

`personal.oppbevaring_aktiv()` gir `false`. Så lenge den gjør det, kaller
jobben bare tørrkjøringen. Aktiveringen er en egen, liten PR med en migrasjon
som lar den gi `true`, med grunnlaget «Peders ja <dato>» i kommentaren. Den
slås sammen først etter Peders uttrykkelige ja, og kan reverseres på samme
måte. Det som alt er slettet, kommer ikke tilbake.

### 3.4 Kontrollen og vaktposten

Kontrollen leser bare antall og alder per kategori (registreringer, logger,
perioder):

- hvor mange rader som er eldre enn grensen (etter en aktivert kjøring skal
  det være 0, ellers rød kjøring, som for chatten);
- alderen til den eldste raden, og dagene til den når grensen.

**Vaktposten:** står aktiveringen av, skriver sammendraget hvor mange dager det
er igjen. Fra 30 dager før de første radene når grensen blir kjøringen rød
hver natt, til aktiveringen er gjort. Dermed kan fristen ikke glemmes, selv om
dette dokumentet blir det.

### 3.5 Sikkerhetskopiene

Kopiene står på pause. Blir de slått på, oppbevares de i 7 døgn
([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)), så det
slettede er borte fra kopiene innen om lag 8 døgn, som for chatten.

## 4. Tester

Syntetiske fagmiljøer og medarbeidere, i testdatabasen
(`supabase/tests` og vitest, som `personalpilotaktiviteter.test.ts`):

| ID | Prøver |
| --- | --- |
| OPP-01 | Tørrkjøringen gir de riktige antallene og endrer ingenting |
| OPP-02 | Aktivert kjøring sletter nøyaktig radene før grensene i hver tabell i §3.1, og ingenting på eller etter grensen (datoen før, på og etter grensen, også midnatt i Oslo og 29. februar) |
| OPP-03 | En ny kjøring samme natt sletter ingenting (idempotent) |
| OPP-04 | Gjentakelser og aktiviteter: en serie som fortsetter, beholder revisjonen og regnes ikke ut på nytt bakover (A-AKT-07); de to funksjonene som finnes, er uendret |
| OPP-05 | Fordelingen, vaktbelastningen og «År»-visningen er de samme før og etter for dagene innenfor grensen |
| OPP-06 | En «Tidligere medarbeider» (B9) og en som sluttet før grensen med ordinær vaktandel, forsvinner med vaktandelen når ingenting annet peker på dem; en aktiv medarbeider aldri |
| OPP-07 | Loggene kan fortsatt ikke slettes utenom ryddingen; flagget gjelder bare transaksjonen |
| OPP-08 | Ingen rettigheter for `anon`, `authenticated` eller `service_role`; svaret har bare antall |
| OPP-09 | Kontrollen og vaktposten: grønn før de 30 dagene, rød innenfor dem når aktiveringen er av, grønn når den er på og ingenting står igjen |
| OPP-10 | Publisering og tilbaketrekking virker etter en rydding |
| OPP-11 | Ingen andre fagmiljøer påvirkes av grenser regnet for ett (grensene er felles, men testen har fagmiljøer på begge sider) |

## 5. Gjennomføringen

1. **Denne planen** (#754): kontrolleres av ChatGPT og slås sammen. Ingen kode.
2. **Implementerings-PR** (senest 1.6.2027): migrasjonen med
   `personal.rydd_oppbevaring`, lagringstidene og `personal.oppbevaring_aktiv()`
   (som gir `false`), leddet i den nattlige jobben, testene i §4, og
   personal-database.md og personal-pilot.md §1.3 og §1.11 oppdatert. Én
   endringsloggføring for systemarkitekter, uten varsel. Ingen data slettes.
3. **Tørrkjøring** hver natt fra sammenslåingen. Claude ser på sammendraget
   etter første kjøring og retter avvik.
4. **Aktiverings-PR** (senest 1.10.2027), etter Peders ja.
5. **Første aktiverte kjøring:** Claude kontrollerer sammendraget neste dag
   (bare antall og alder) og fører datoen inn her og i personal-pilot.md §1.3.

## 6. Avklaringer

1. **Vaktplanansvarlige** (hvem, fra og til, hvem som utpekte) er ikke nevnt
   i tabellen over oppbevaringstider. **Anbefaling:** som kvalifikasjonene,
   slettet 24 måneder etter at utpekingen sluttet. Tas med i
   implementeringen bare etter Peders ja; ellers står de som i dag.
2. **Tilgangsloggen** er felles (Nanomol Dev) og har ingen sletting. Den har
   bryterendringene og utpekingene for Personal, men er ikke del av de
   vedtatte tidene og endres ikke her. Skal den få en oppbevaringstid, er det
   en sak for Dev.
3. **Trinn B** krever bare at slettingen er planlagt (personal-pilot.md §2.4,
   punkt 3). Denne planen oppfyller det når den er slått sammen.
