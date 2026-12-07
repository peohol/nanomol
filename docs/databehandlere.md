# Leverandører, databehandleravtaler og overføringer

Kartlegging og vurdering etter punkt 2 i oppfølgingsplanen for personvern
([s4-pilotplan.md](s4-pilotplan.md) §3.4, [#671](https://github.com/peohol/nanomol/issues/671)).
Den gjelder hele plattformen, og den er også bekreftelsen som
personalkalenderen venter på før trinn B
([personal-pilot.md](personal-pilot.md) §2.4, nr. 10).

**Status 7.12.2026:** kartlagt og vurdert av Claude, og **bekreftet av Peder
som behandlingsansvarlig 7.12.2026** (§5). Ingen avtaler er inngått, ingen
abonnementer er endret, og ingen kostnader er påløpt.

Kontoene er kontrollert med de tilgangene agentene har (Supabase, Vercel og
Resend), og vilkårene er lest i leverandørenes offentlige versjoner samme dag.
Ingen avtaledokumenter eller reelle personopplysninger ligger i repoet.

## 1. Kort sagt

| Leverandør | Behandler personopplysninger for Nanomol? | Avtalen | Peders del |
| --- | --- | --- | --- |
| Supabase | Ja: database, innlogging, filer, serverfunksjoner | **Gjelder** | Ingenting |
| Vercel | Ja: leverer appen, regner ut vaktforslagene | **Gjelder** (Pro-planen) | Ingenting, men ikke gå ned til Hobby (§6) |
| Resend | Ja: sender engangskodene | **Gjelder** | Ingenting |
| Push-tjenestene i nettleserne | Bare krypterte, nøytrale varsler | Ingen avtale er mulig | Restrisikoen godtatt (§2.4) |
| Anthropic (Claude, KI-agentene) | **Nei**, når regelen i §3 følges | Trengs ikke | Regelen i §3 vedtatt |
| OpenAI (ChatGPT, Codex) | Nei: ser bare det offentlige repoet | Trengs ikke | Ingenting |
| GitHub | Nei: kode og nattjobber som bare teller | Trengs ikke | Ingenting |
| Backblaze | Nei: kopiene er aldri slått på (pauset) | Ikke aktuelt nå | Ingenting |

**Peder har sagt ja til begge delene 7.12.2026** (§5): oversikten og
overføringsvurderingen, og at KI-agentene ikke skal behandle reelle
personopplysninger fra produksjonen. Ingenting skal signeres og ingenting
koster noe.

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
- **Overføring:** databasen og Supabases sikkerhetskopier av den lagres i
  regionen (Stockholm). Metadata, systemlogger og støttesaker kan behandles
  andre steder (DPA §6.1), også i USA. Grunnlaget er EUs standardavtaler,
  modul 2 (DPA §12 og vedlegg 2).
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
- **Vurdering:** gjelder og dekker behandlingen, så lenge kontoen har
  Pro-planen.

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
- **Hva de ser:** varselet er kryptert for den ene nettleseren og har alltid
  den samme nøytrale teksten; tjenesten ser bare at en enhet får et varsel,
  når og hvor stort ([chatvarsler.md](chatvarsler.md), «Personvernet»).
- **Avtalen:** tjenesten følger med nettleseren den enkelte har valgt. Det
  finnes ingen avtale Nanomol kan inngå med dem for nettleservarsler.
- **Vurdering:** restrisikoen er liten og godtas: varslene er frivillige per
  enhet, innholdet er kryptert og nøytralt, og emnet er ugjennomsiktig. Varsler
  med innhold (for eksempel «Vakt 1 i morgen», #691) krever en ny vurdering.

### 2.5 Anthropic (Claude) og OpenAI (ChatGPT og Codex)

- **Hva:** Claude Code-agentene arbeider på Peders claude.ai-konto og har
  teknisk tilgang til produksjonen ([s4-pilotplan.md](s4-pilotplan.md) §2.4,
  «Hemmeligheter»). ChatGPT og Codex kontrollerer PR-er i det offentlige
  repoet og har ingen tilgang til produksjonen.
- **Vilkårene:** Anthropics kommersielle vilkår (Team, Enterprise og API) har
  en DPA som en del av avtalen. Forbrukerabonnementene (Free, Pro og Max)
  har det ikke; der er Anthropic selv behandlingsansvarlig for innholdet i
  samtalene. Det samme skillet gjelder hos OpenAI. Hvilket abonnement kontoen
  har, kan ikke leses fra agentenes miljø, og det trenger ikke avklares når
  regelen i §3 følges.
- **Vurdering:** med regelen i §3 behandler ingen av dem personopplysninger
  fra appen for Nanomol, og det trengs ingen avtale. Uten regelen måtte
  agentene kjøre på et kommersielt abonnement med DPA, med en fast månedlig
  kostnad.

### 2.6 GitHub

- **Hva:** kode, Issues, PR-er, kontrollene og nattjobbene. Repoet er
  offentlig og har bare syntetiske data ([AGENTS.md](../AGENTS.md)).
  Nattjobbene (lagringstiden, målingen og migreringene) sender kommandoer til
  databasen og skriver bare antall og status i loggene; kuratorjobben logger
  inn med en teknisk, syntetisk konto. Den planlagte slettingen for
  personalkalenderen er laget på samme måte ([personal-oppbevaring.md](personal-oppbevaring.md) §3.2).
- **Vurdering:** GitHub behandler ingen personopplysninger fra appen, og
  trenger ingen avtale. Repoet står på en personlig konto, og der tilbyr
  GitHub ingen DPA. Skal en jobb hente ut innhold, for eksempel
  sikkerhetskopiene ([#615](https://github.com/peohol/nanomol/issues/615),
  pauset), må avtalen være på plass først ([s4-pilotplan.md](s4-pilotplan.md)
  §3.4, punkt 4).

### 2.7 Andre

- **Backblaze:** lageret for sikkerhetskopiene. Kopiene er aldri slått på, og
  det ligger ingen produksjonsdata der. Prosjektet er pauset.
- **Datakildene** (FEST, Farmakologiportalen, CYPinfo og PubChem): Nanomol
  henter fra dem og sender ingen personopplysninger.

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
- **Overføringer til USA:** de tre er amerikanske selskaper, og drift, logger
  og støtte kan skje fra USA. Grunnlaget er EUs standardavtaler hos alle tre
  (personvernforordningen art. 46), og i tillegg EUs beslutning om
  tilstrekkelig beskyttelsesnivå for DPF-sertifiserte selskaper (art. 45) for
  Vercel og Resend. Begge deler gjelder i Norge gjennom EØS-avtalen.
- **Vurdering av overføringene:** opplysningene er få og vanlige (navn,
  stilling, planleggingsstatuser, e-postadresse og innloggingsdata), uten
  særlige kategorier og uten pasientopplysninger. De er kryptert under
  overføring og lagring, og tilgangen styres per fagmiljø og rolle. De
  amerikanske garantiene som ligger til grunn for DPF, gjelder også for
  overføringer etter standardavtalene. Det trengs derfor ingen
  tilleggstiltak. Faller DPF, gjelder standardavtalene fortsatt hos alle tre.

## 5. Peders bekreftelse (7.12.2026)

Peder bekreftet som behandlingsansvarlig 7.12.2026:

1. **Oversikten og overføringsvurderingen** (§1, §2 og §4). Det oppfyller
   forutsetningen i [personal-pilot.md](personal-pilot.md) §2.4, nr. 10.
2. **Regelen for KI-agentene** (§3). Den står i [AGENTS.md](../AGENTS.md),
   så den gjelder alle agenter.

Ingenting skal signeres, ingen abonnement endres og ingenting koster noe.

## 6. Når dette må vurderes på nytt

- Vercel-kontoen går ned til Hobby-planen (da gjelder ikke DPA-en), eller en
  leverandør endrer vilkårene vesentlig.
- En ny leverandør eller tjeneste skal behandle personopplysninger, også en
  ny jobb i GitHub som henter ut innhold, eller sikkerhetskopiene.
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
- Anthropic: [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) §C,
  [behandlingsansvarlig eller databehandler](https://privacy.claude.com/en/articles/9267385-does-anthropic-act-as-a-data-processor-or-controller)
