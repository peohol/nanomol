# Personvern: e-postadressene og engangskoden

Personvernvurderingen for innloggingen med engangskode
([innlogging.md](innlogging.md), [#731](https://github.com/peohol/nanomol/issues/731)),
som en del av oppfølgingsplanen i [s4-pilotplan.md](s4-pilotplan.md) §3.4
([#671](https://github.com/peohol/nanomol/issues/671)). Peder er
behandlingsansvarlig for plattformens egen behandling (vedtatt 01.12.2026).

## Hva som behandles

| Opplysning | Hvor | Hvor lenge |
| --- | --- | --- |
| E-postadressen til hver konto | Supabase Auth (`auth.users`), EU (Stockholm) | Så lenge kontoen finnes |
| Når postkassen sist ble bekreftet med en kode | `intern.epostbekreftelser` | Så lenge adressen er den samme |
| Gammel og ny adresse ved en endring, og hvem som endret | Tilgangsloggen | Som tilgangsloggen |
| Koden | Bare en hash i Supabase Auth; selve koden i e-posten | Ti minutter, til den er brukt |
| Adressen, emnet og innholdet i e-posten (med koden) | Resend, som sender den | Etter Resends lagringstid for utsendelser |
| IP-adresse og nettleser ved innlogging | Supabase Auth, som før | Som før |

Ingen pasientopplysninger, og ingen andre opplysninger enn adressen og koden
går til Resend. Sporing av åpning og klikk er slått av for domenet.

## Formål og grunnlag

Formålet er å logge brukeren trygt inn og å kunne gjenopprette tilgangen.
E-postadressen erstatter passordet; den brukes ikke til annet, ikke til
nyhetsbrev, varsler eller markedsføring, og vises bare for administratorene
som kan endre den. Grunnlaget er det samme som for kontoen ellers, og
skrives ned i behandlingsoversikten (oppfølgingsplanen §3.4, punkt 1).

Den utledede OUS-adressen (`brukernavn@ous-hf.no`) er en arbeidsadresse
brukeren alt har. Den regnes ikke som bekreftet før brukeren har logget inn
med en kode sendt dit.

## Databehandlerne

| Leverandør | Rolle | Avtale | Overføring |
| --- | --- | --- | --- |
| Supabase | Database og Auth, som før | Som før (§3.4, punkt 2) | Som før |
| **Resend** (ny) | Sender e-posten med koden | Resends databehandleravtale (DPA) er en del av vilkårene og ble bindende da kontoen ble opprettet; ingen egen signatur kreves | Domenet sender fra EU (Irland). Resend er et amerikansk selskap: EUs standardavtaler (SCC, modul 2) og EU–US Data Privacy Framework, som Resend er sertifisert under |

Fra Resends avtale: underleverandører varsles minst 14 dager før en endring,
med rett til å protestere; brudd meldes uten ugrunnet opphold; data slettes
eller leveres tilbake når avtalen opphører (senest 90 dager etter at kontoen
avsluttes).

## Avklart før reell utsendelse

- **Databehandleravtalen med Resend** gjelder alt (over). Den føres inn i
  oversikten over databehandlere i §3.4, punkt 2.
- **Ingen nye kostnader:** Resends gratisnivå har plass, og Supabases
  egendefinerte SMTP er med i gratisabonnementet.
- **Ingen e-post sendes før overføringen:** til da har ingen konto en ekte
  adresse.

## Gjenstår i oppfølgingsplanen

- Føre e-postadressen og Resend inn i behandlingsoversikten og
  personvernerklæringen (§3.4, punkt 1 og 3).
- Lese av hvor lenge Resend lagrer utsendelsene på Peders abonnement, og
  skrive det inn over.
