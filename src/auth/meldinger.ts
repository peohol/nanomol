/**
 * Meldingene innloggingen gir brukeren, samlet uten avhengigheter, så de
 * lokale kontrollene (`src/__tests__/qa/`) kan lese dem utenfor nettleseren.
 */

/** Meldingene innloggingen med kode gir. Hver av dem sier det samme for alle adresser. */
export const KODEMELDING = {
  ugyldigAdresse: 'Skriv inn en gyldig e-postadresse.',
  ikkeSendt: 'Vi fikk ikke sendt koden nå. Prøv igjen om litt.',
  forMange: 'For mange forsøk. Vent litt og prøv igjen.',
  ugyldigKode: 'Koden er feil eller utløpt. Prøv igjen, eller be om en ny kode.',
  ufullstendig: 'Skriv inn hele koden fra e-posten.',
} as const

/** Meldingene om tilgangsnøkler (#736, `tilgangsnokler.ts`). */
export const NOKKELMELDING = {
  avbrutt: 'Ingen tilgangsnøkkel ble brukt. Prøv igjen, eller logg inn med engangskode.',
  ukjentNokkel: 'Nanomol godtok ikke denne tilgangsnøkkelen. Er den fjernet, logg inn med engangskode og legg den til på nytt.',
  ikkeForKontoen: 'Innlogging med tilgangsnøkkel er ikke slått på for kontoen din. Logg inn med engangskode.',
  stottesIkke: 'Denne nettleseren kan ikke bruke tilgangsnøkler.',
  feilAdresse: 'Tilgangsnøkler virker bare på nanomol.no.',
  finnesAllerede: 'Denne enheten har allerede en tilgangsnøkkel for kontoen din.',
  forMange: KODEMELDING.forMange,
  virketIkke: 'Det virket ikke. Prøv igjen, eller logg inn med engangskode.',
  ikkeLagtTil: 'Nøkkelen ble ikke lagt til. Prøv igjen.',
} as const

/** Meldingene om innlogging på en PC med mobilen (#757, `mobilinnlogging.ts`). */
export const MOBILMELDING = {
  utlopt: 'Koden gikk ut før den ble godkjent. Lag en ny kode, eller logg inn med engangskode.',
  virketIkke: 'Innloggingen virket ikke. Lag en ny kode, eller logg inn med engangskode.',
  ikkePa: 'Innlogging med mobilen er ikke slått på nå. Logg inn med engangskode.',
  forMange: 'For mange venter på innlogging med mobilen nå. Prøv igjen om litt.',
  ufullstendig: 'Skriv inn hele koden fra PC-skjermen.',
  feilAdresse: 'Godkjenn på nanomol.no: åpne lenken i QR-koden i mobilens nettleser.',
  ikkeForKontoen: 'Innlogging med mobilen er ikke slått på for kontoen din.',
  ikkeSjekket: 'Fikk ikke sjekket koden nå. Skann QR-koden på nytt, eller skriv inn koden under Tilgangsnøkler i kontoen din.',
} as const
