# Leverandører, databehandleravtaler og overføringer

Kartlegging og vurdering etter punkt 2 i oppfølgingsplanen for personvern
([s4-pilotplan.md](s4-pilotplan.md) §3.4, [#671](https://github.com/peohol/nanomol/issues/671)).
Den gjelder hele plattformen, og den er også bekreftelsen som
personalkalenderen venter på før trinn B
([personal-pilot.md](personal-pilot.md) §2.4, nr. 10).

**Status 7.12.2026:** kartlagt og vurdert av Claude. Backblaze og stedet
sikkerhetskopien lages (§2.2, §2.6 og §2.7) ble lagt til samme kveld, da
kopiprosjektet ble gjenopptatt, og Peder valgte maskinen hos Vercel i
Stockholm 8.12.2026 ([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md),
beslutning 4). Oversikten, regelen
for agentene, den utvidede overføringsvurderingen og varslene i Firefox er
**bekreftet av Peder** som behandlingsansvarlig (§5). Ingen avtaler er inngått, ingen
abonnementer er endret, og ingen kostnader er påløpt.

Kontoene er kontrollert med de tilgangene agentene har (Supabase, Vercel og
Resend), og vilkårene er lest i leverandørenes offentlige versjoner samme dag.
Ingen avtaledokumenter eller reelle personopplysninger ligger i repoet.

## 1. Kort sagt

| Leverandør | Behandler personopplysninger for Nanomol? | Avtalen | Peders del |
| --- | --- | --- | --- |
| Supabase | Ja: database, innlogging, filer, serverfunksjoner | **Gjelder** | Ingenting |
| Vercel | Ja: leverer appen, regner ut vaktforslagene, og lager sikkerhetskopien | **Gjelder** (Pro-planen) | Ingenting, men ikke gå ned til Hobby (§6) |
| Resend | Ja: sender engangskodene | **Gjelder** | Ingenting |
| Push-tjenestene i nettleserne | Bare krypterte varsler de ikke kan lese | Mottakere, ikke databehandlere; ingen avtale trengs | Varsler i Firefox er slått av (§2.4, §5) |
| Anthropic (Claude, KI-agentene) | **Nei**, når regelen i §3 følges | Trengs ikke | Regelen i §3 vedtatt |
| OpenAI (ChatGPT, Codex) | Nei: ser bare det offentlige repoet | Trengs ikke | Ingenting |
| GitHub | Nei: kode og nattjobber som bare teller; sikkerhetskopien lages ikke der | Trengs ikke | Ingenting |
| Backblaze | Ja: lagrer sikkerhetskopiene, bare kryptert | **Gjelder** | Ingenting |

**Peder sa ja 7.12.2026** (§5) til oversikten, til at KI-agentene ikke
skal behandle reelle personopplysninger fra produksjonen, til den utvidede
overføringsvurderingen (Supabase i Singapore og push-tjenestene) og til at
varsler ikke tilbys i Firefox. Ingenting skal signeres og ingenting koster noe.

## 2. Leverandørene

### 2.1 Supabase

- **Hva:** databasen, innloggingen (Auth), profilbildene og
  serverfunksjonene (Edge). All kalenderdata ligger her.
- **Kontoen (kontrollert):** prosjektet `nanomol` står i region
  `eu-north-1` (Stockholm).
- **Avtalen:** Supabases vilkår sier at databehandleravtalen (DPA) er en del
  av avtalen (Terms of Service §7(b)), for alle Supabase-tjenester; unntaket
  gjelder bare gratisnivået til Turso, som Nanomol ikke bruker. At vilkårene
  er godtatt, har samme virkning som å signere EUs standardavtaler
  (DPA §12.2). Det trengs ingen egen signatur, og planen spiller ingen rolle.
- **Avtaleparten:** Supabase Pte. Ltd. i **Singapore** er avtalepart og
  databehandler; Supabase, Inc. i USA bistår med drift og støtte
  ([Data Residency and Transfers FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq),
  6.10.2026).
- **Dataflyten:** databasen, innloggingen, filene (profilbildene) og
  Supabases sikkerhetskopier lagres i regionen (Stockholm). Utenfor regionen
  kan det skje: støtte fra et globalt team når det bes om hjelp eller ved
  sikkerhetshendelser (logget og begrenset), metadata og telemetri (loggene
  lagres i EU), mellomlagring av filer i et globalt CDN, og serverfunksjoner
  som ikke er låst til regionen (DPA §6.1 og FAQ-en).
- **Overføringsgrunnlaget:** EUs standardavtaler, modul 2, for overføring til
  både Singapore og USA (DPA §12 og vedlegg 2). Supabase har en egen
  vurdering av overføringene (TIA) for begge land, med kryptering under
  overføring (TLS 1.2) og lagring (AES-256, nøkler per prosjekt i HSM),
  tilgangsstyring og logging, og en rutine for å bestride myndighetskrav.
  Supabase er ikke DPF-sertifisert. Se §4.
- **Vurdering:** gjelder og dekker behandlingen.

### 2.2 Vercel

- **Hva:** leverer appen, beskytter den bak innloggingsveggen, og regner ut
  vaktforslagene i serverfunksjonen `api/personal-fordeling.js`. Funksjonen
  henter kalenderdata fra Supabase, regner og svarer, uten å lagre noe; den
  logger bare feilmeldinger, ikke data. Funksjonene kjører i Stockholm
  (`arn1`, `vercel.json`). Vercel har også DNS for nanomol.no.
- **Kontoen (kontrollert):** teamet står på **Pro-planen**
  (faktureringen viser abonnementet «Pro» og en ekstra plass). Det var
  uavklart i [s4-pilotplan.md](s4-pilotplan.md) §2.4.
- **Avtalen:** Vercels DPA gjelder «for Customers who are on Enterprise and
  Pro plans» og blir bindende når avtalen inngås (DPA §1, oppdatert
  17.3.2026, gjeldende fra 31.3.2026). Ingen egen signatur.
- **Overføring:** EUs standardavtaler (DPA vedlegg 3), og Vercel er
  sertifisert under EU–US Data Privacy Framework (DPF).
- **Sikkerhetskopien:** kopiene lages hver natt på en
  midlertidig maskin hos Vercel (Vercel Sandbox) i Stockholm (`arn1`), som
  krypterer kopien før noe forlater den og slettes etterpå
  ([sikkerhetskopi-personvern.md](sikkerhetskopi-personvern.md)). Maskinene
  er en ordinær Vercel-tjeneste (tilgjengelig siden februar 2026, i alle
  regionene fra september 2026), og DPA-en gjelder dem som resten av
  tjenestene. Bruken faktureres per minutt (anslag 10–15 kr i måneden).
- **Vurdering:** gjelder og dekker behandlingen, også sikkerhetskopien, så
  lenge kontoen har Pro-planen.

### 2.3 Resend

- **Hva:** sender e-posten med engangskoden ved innlogging (adressen og
  koden). Ingen kalenderdata.
- **Kontoen (kontrollert):** avsenderdomenene sender fra EU (Irland,
  `eu-west-1`), sporing av åpning og klikk er av.
- **Avtalen og overføringen:** som vurdert i
  [innlogging-personvern.md](innlogging-personvern.md): DPA-en ble bindende da
  vilkårene ble godtatt, for alle planer. Resends hovedbehandling skjer i USA
  (DPA §6.1), på grunnlag av EUs standardavtaler og DPF.
- **Vurdering:** gjelder og dekker behandlingen.

### 2.4 Push-tjenestene i nettleserne

- **Hva:** når en kollega har slått på varsler, bringer nettleserens egen
  push-tjeneste dem fram: Google (Chrome, Edge, Android), Apple (Safari),
  Mozilla (Firefox) eller Microsoft. Kalenderen bruker de samme varslene som
  chatten ([enhetsvarsler.md](enhetsvarsler.md)).
- **Hva de får:** innholdet er kryptert for den ene nettleseren, så
  tjenesten kan ikke lese det. Fra 8.12.2026 har det hva varselet gjelder,
  med navn (Peders beslutning, #805, [chatvarsler.md](chatvarsler.md), «Hva
  varselet viser»), men det endrer ikke hva tjenesten får. Tjenesten ser endepunktet (adressen den
  selv har gitt nettleseren), tidspunktet, størrelsen, levetiden, hastegraden
  og et ugjennomsiktig emne ([chatvarsler.md](chatvarsler.md),
  «Personvernet»). Det er personopplysninger for leverandøren, som kan knytte
  endepunktet til enheten og eventuelt til en konto (Apple sier det om sine
  [push-token](https://www.apple.com/legal/transparency/push-token.html)).
- **Rollen:** push-tjenesten er en del av nettleseren den enkelte har valgt,
  og leverandøren driver den som behandlingsansvarlig for sin egen tjeneste
  overfor brukeren, etter nettleserens vilkår. Nanomol bestemmer ikke hvordan
  den virker, kan ikke gi den instrukser og har ingen avtale med den; den
  behandler ikke på Nanomols vegne. Den er derfor mottaker, ikke
  databehandler, og det kreves ingen databehandleravtale. Det er som når
  e-post leveres til mottakerens egen e-postleverandør.
- **Overføringsgrunnlaget for metadataene:**

  | Tjeneste | Mottaker | Grunnlag |
  | --- | --- | --- |
  | Chrome, Edge og Android (`fcm.googleapis.com`) | Google LLC, USA | DPF (art. 45); Google er sertifisert ([Google](https://policies.google.com/privacy/frameworks)) |
  | Eldre Edge (WNS) | Microsoft, USA | DPF (art. 45) |
  | Safari, iPhone og iPad | Apple Distribution International, Irland, er behandlingsansvarlig for brukere i EØS ([Apple](https://www.apple.com/legal/privacy/en-ww/)) | Ingen overføring fra Nanomol; Apples egne overføringer skjer etter EUs standardavtaler |
  | Firefox | Mozilla Corporation, USA | **Ikke noe dokumentert grunnlag:** Mozilla bruker standardavtaler for egne overføringer, men er ikke funnet DPF-sertifisert, og Nanomol har ingen avtale med Mozilla. Derfor tilbyr appen ikke varsler i Firefox, og serveren sender ikke dit ([chatvarsler.md](chatvarsler.md)) |

  Per 7.12.2026 finnes det ett abonnement på varsler i produksjonen, og det
  går gjennom Google (samletall per tjeneste, uten personer).
- **Vurdering:** varslene er frivillige per enhet, innholdet er kryptert og
  nøytralt, og emnet er ugjennomsiktig. For Google, Microsoft og Apple er
  grunnlaget på plass. Firefox får ingen varsler før Mozilla er avklart
  (§5); ingen bruker varsler i Firefox i dag. Varsler med innhold
  (for eksempel «Vakt 1 i morgen», #691) krever en ny vurdering.

### 2.5 Anthropic (Claude) og OpenAI (ChatGPT og Codex)

- **Hva:** Claude Code-agentene arbeider på Peders claude.ai-konto og har
  teknisk tilgang til produksjonen ([s4-pilotplan.md](s4-pilotplan.md) §2.4,
  «Hemmeligheter»). Codex kontrollerer PR-er automatisk i det offentlige
  repoet, som supplement til PR-kontrolløren i Claude. ChatGPT kan også ha tilkoblede verktøy med teknisk tilgang til
  tjenestene (for eksempel GitHub eller Supabase), og regelen i §3 gjelder
  all faktisk bruk av slike verktøy.
- **Vilkårene:** Anthropics kommersielle vilkår (Team, Enterprise og API) har
  en DPA som en del av avtalen. Forbrukerabonnementene (Free, Pro og Max)
  har det ikke; der er Anthropic selv behandlingsansvarlig for innholdet i
  samtalene. Det samme skillet gjelder hos OpenAI. Hvilket abonnement kontoen
  har, kan ikke leses fra agentenes miljø, og det trenger ikke avklares når
  regelen i §3 følges.
- **Vurdering:** med regelen i §3 behandler ingen av dem personopplysninger
  fra appen for Nanomol, og det trengs ingen avtale. Regelen er et
  organisatorisk tiltak, ikke en teknisk avskjæring: den tekniske tilgangen
  består (§3), og den gir ingen garanti, men den gjør at opplysningene ikke
  sendes til KI-leverandørene når den følges. Uten regelen måtte
  agentene kjøre på et kommersielt abonnement med DPA, med en fast månedlig
  kostnad.

### 2.6 GitHub

- **Hva:** kode, Issues, PR-er, kontrollene og nattjobbene. Repoet er
  offentlig og har bare syntetiske data ([AGENTS.md](../AGENTS.md)).
  Nattjobbene (lagringstiden, målingen og migreringene) sender kommandoer til
  databasen og skriver bare antall og status i loggene; kuratorjobben logger
  inn med en teknisk, syntetisk konto. Den planlagte slettingen for
  personalkalenderen er laget på samme måte ([personal-oppbevaring.md](personal-oppbevaring.md) §3.2).
- **Sikkerhetskopien:** nattjobben styrer kopien, men ser ingen data. Den
  bygger referansen (en ren Supabase uten data), ber appen lage maskinen i
  Stockholm (§2.2), sender nøklene til lageret med og viser den trygge loggen
  (tall, tider og filnavn).
- **Vurdering:** GitHub behandler ingen personopplysninger fra appen, og
  trenger ingen avtale. Repoet står på en personlig konto, og der tilbyr
  GitHub ingen DPA: den gjelder bare GitHub Team, Enterprise og Copilot
  ([GitHub](https://github.com/customer-terms)). Skal en jobb i GitHub hente
  ut innhold, må avtalen være på plass først ([s4-pilotplan.md](s4-pilotplan.md)
  §3.4, punkt 4); derfor lages sikkerhetskopien hos Vercel.

### 2.7 Backblaze

- **Hva:** lageret for sikkerhetskopiene, B2 i EU (`eu-central-003`,
  Amsterdam). Lageret får bare kopier som er kryptert med `age` på maskinen i
  Stockholm, med en nøkkel bare nøkkeleieren har. Backblaze kan ikke lese dem.
- **Avtalen:** Backblazes DPA (oppdatert 20.9.2022) er et tillegg til
  vilkårene og bindende for alle kunder uten egen signatur. For en kunde som
  er en organisasjon, er Backblaze databehandler, og EUs standardavtaler,
  modul 2, gjelder; ved aksept av vilkårene og DPA-en regnes de som godtatt.
  Kontoen brukes for plattformen Peder er behandlingsansvarlig for, ikke
  privat.
- **Overføring:** dataene lagres i Amsterdam. Tilgang fra USA for drift og
  støtte skjer etter standardavtalene, og Backblaze er sertifisert under
  EU–US Data Privacy Framework ([Backblaze](https://www.backblaze.com/company/policy/gdpr)).
- **Vurdering:** gjelder og dekker behandlingen. Kopiene er kryptert før de
  kommer dit, så risikoen ved lagringen er liten.

### 2.8 Andre

- **Datakildene** (FEST, Farmakologiportalen, CYPinfo og PubChem): Nanomol
  henter fra dem og sender ingen personopplysninger.
- **Kalendertjenestene** (Microsoft 365, Google, Apple/iCloud m.fl.) for
  kalenderabonnementet (#993, avslått til Peder godkjenner det): medarbeideren
  velger selv tjenesten og legger inn sin personlige lenke, og tjenesten henter
  egne vakter, statuser og aktiviteter derfra. Mottakeren er medarbeideren,
  ikke en databehandler for Nanomol, så ingen avtale trengs fra Nanomols side.
  Lenken står i Vercels kjøringslogg i loggens oppbevaringstid (ett døgn på
  Pro-planen). Vurderingen og avklaringene før aktivering:
  [personal-kalenderabonnement.md](personal-kalenderabonnement.md) §5.

## 3. KI-agentene og reelle personopplysninger

**Anbefaling: ja, avskjær dem.** Agentene trenger ikke reelle
personopplysninger for å gjøre jobben: de arbeider med kode, skjema,
migrasjoner, samletall og syntetiske data, og den som trenger å se reelle
opplysninger om en bestemt person, gjør det selv i appen eller i Supabase.
Når agentene aldri henter slike opplysninger, behandler Anthropic og OpenAI
dem ikke, og spørsmålet om
abonnement, DPA og overføring til dem faller bort uten kostnad.

**Regelen (vedtatt av Peder 7.12.2026):**

1. **Personalfunksjonene:** agentene henter aldri innhold fra
   personalfunksjonenes tabeller i produksjonen (kalenderen, gjentakelsene,
   aktivitetene, kvalifikasjonene, loggene og revisjonssporene), heller ikke
   på bestilling. Feil undersøkes med syntetiske data i testmiljøet eller i
   Sandkasse, og i produksjonen bare med anonyme samletall, som kontrollen i
   [personal-oppbevaring.md](personal-oppbevaring.md) §3.4.
2. **Resten av appen:** fra produksjonen henter agentene bare det en bestilt
   oppgave trenger, og bare anonyme samletall (antall, alder, status og
   feiltyper for mange rader samlet), skjema og oppsett. Aldri rader eller
   logglinjer om enkeltpersoner, heller ikke med bare interne ID-er og
   tidspunkter: ID-ene peker på kontoene, og agentene har tilgangen som skal
   til for å finne personen, så de er ikke anonyme. Unntatt er bare de
   tekniske og syntetiske kontoene (som `systembot` og testkontoene i
   Sandkasse).
3. Kommer slike opplysninger likevel inn i en agent, et prosjektminne eller en
   prosjektfil, fjernes de uten å gjentas, som i [personal.md](personal.md)
   §3.1.

**Teknisk avskjæring er vurdert og ikke anbefalt nå.** Tilgangen agentene
har til produksjonen, gir lesing av alle tabeller, og den kan ikke begrenses
per tabell uten å ta den bort fra agentmiljøet. Da kan ikke agentene lenger
kontrollere migreringer og drift. Regelen gir den samme avtalemessige
virkningen. Brytes den, vurderes teknisk avskjæring på nytt.

## 4. Overføring ut av EU/EØS

- **Lagring:** kalenderdata, kontoer og innhold lagres i Stockholm (Supabase).
  Vercel regner i Stockholm. Resend sender fra Irland.
- **Mottakerne utenfor EØS:**

  | Leverandør | Land | Grunnlag |
  | --- | --- | --- |
  | Backblaze, Inc. (bare krypterte kopier) | USA | DPF (art. 45), og standardavtalene i tillegg |
  | Supabase Pte. Ltd. og Supabase, Inc. | Singapore og USA | EUs standardavtaler (art. 46), med Supabases egen overføringsvurdering |
  | Vercel Inc. | USA | DPF (art. 45), og standardavtalene i tillegg |
  | Resend | USA | DPF (art. 45), og standardavtalene i tillegg |
  | Push-tjenestene | USA (Google, Microsoft, Mozilla) | Se §2.4 |

  Både adekvansbeslutningen for DPF og standardavtalene gjelder i Norge
  gjennom EØS-avtalen.
- **Det som overføres:** få og vanlige opplysninger (navn, stilling,
  planleggingsstatuser, e-postadresse og innloggingsdata), uten særlige
  kategorier og uten pasientopplysninger. Hoveddataene ligger i Stockholm;
  utenfor regionen dreier det seg om drift, støtte, logger og metadata.
- **USA (Supabase etter standardavtalene):** de amerikanske garantiene som
  ligger til grunn for DPF (presidentordre 14086 med klageordningen), gjelder
  også for overføringer etter standardavtalene, og Supabases vurdering
  regner tilgangskrav for vanlige forretningsdata som lite sannsynlige.
- **Singapore (Supabase):** Singapore har ingen adekvansbeslutning. Supabases
  vurdering dekker singaporske myndigheters tilgang. Med kryptering under
  overføring og lagring, nøkler per prosjekt, logget og begrenset tilgang,
  bestridelse av myndighetskrav, og vanlige forretningsdata uten særlige
  kategorier, vurderes risikoen som lav og tiltakene som tilstrekkelige for
  denne behandlingen. Det trengs ingen ny avtale.
- **Konklusjon:** ingen tilleggstiltak ut over det leverandørene har. Faller
  DPF, må overføringene til Vercel, Resend og push-tjenestene vurderes på
  nytt ut fra grunnen til at den falt, før de fortsetter på standardavtalene
  alene ([Datatilsynet](https://www.datatilsynet.no/rettigheter-og-plikter/virksomhetenes-plikter/overforing-av-personopplysninger-ut-av-eos/tilleggskrav-til-overforingsgrunnlag-schrems-ii/)).
  Det samme gjelder Supabase hvis forholdene i USA eller Singapore endres
  vesentlig.

## 5. Peders bekreftelse

Bekreftet av Peder som behandlingsansvarlig 7.12.2026:

1. **Oversikten over avtalene** (§1 og §2).
2. **Regelen for KI-agentene** (§3). Den står i [AGENTS.md](../AGENTS.md),
   så den gjelder alle agenter.
3. **Den utvidede overføringsvurderingen** (§2.1, §2.4 og §4): Supabase i
   Singapore og USA, og push-tjenestene som mottakere.
4. **Varslene i Firefox** (§2.4): overføringen til Mozilla har ikke noe
   dokumentert grunnlag, så appen tilbyr ikke varsler i Firefox inntil
   videre. Det koster ingenting, og de andre nettleserne er uberørt.

Med dette er forutsetningen i [personal-pilot.md](personal-pilot.md) §2.4,
nr. 10 oppfylt.

Ingenting skal signeres, ingen abonnement endres og ingenting koster noe.

## 6. Når dette må vurderes på nytt

- Vercel-kontoen går ned til Hobby-planen (da gjelder ikke DPA-en), eller en
  leverandør endrer vilkårene vesentlig.
- En ny leverandør eller tjeneste skal behandle personopplysninger, også en
  ny jobb i GitHub som henter ut innhold, eller sikkerhetskopiene skal lages
  et annet sted enn hos Vercel i Stockholm.
- Agentene skal behandle reelle personopplysninger (da kreves et kommersielt
  abonnement med DPA først).
- Varsler med innhold, eller arbeidsgiverstyrt bruk der en virksomhet blir
  behandlingsansvarlig ([s4-pilotplan.md](s4-pilotplan.md) §3.4).

## Kilder (lest 7.12.2026)

- Supabase: [Terms of Service](https://supabase.com/terms) §7(b),
  [Data Processing Addendum](https://supabase.com/legal/dpa) §6, §12 og
  vedlegg 2, [underleverandører](https://supabase.com/legal/customer-resources/subprocessor-list)
- Vercel: [Data Processing Addendum](https://vercel.com/legal/dpa) §1, §13.3 og
  vedlegg 3, [DPF-sertifiseringen](https://vercel.com/kb/guide/is-vercel-certified-under-dpf)
- Resend: [Data Processing Addendum](https://resend.com/legal/dpa) §6.1, §11 og §12
- Backblaze: [Data Processing Addendum](https://www.backblaze.com/company/dpa.html)
  (modul 2 for organisasjoner), [personvernerklæringen for EØS](https://www.backblaze.com/company/policy/gdpr)
  (DPF), lest 7.12.2026
- GitHub: [kundeavtalene](https://github.com/customer-terms) (hvilke abonnementer DPA-en gjelder), lest 7.12.2026
- Vercel Sandbox: [regionene](https://vercel.com/docs/sandbox/concepts/regions) og
  [prisene](https://vercel.com/docs/sandbox/pricing), lest 7.12.2026
- Anthropic: [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) §C,
  [behandlingsansvarlig eller databehandler](https://privacy.claude.com/en/articles/9267385-does-anthropic-act-as-a-data-processor-or-controller)
