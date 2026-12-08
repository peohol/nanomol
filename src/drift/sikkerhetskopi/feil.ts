/** Kopien eller gjenopprettingen kan ikke fortsette; meldingen sier hvorfor. */
export class Stopp extends Error {}

/** En stopp med en melding av bare faste tekster, tall og navn i lageret: den kan stå i den offentlige loggen (`logg.ts`). */
export class OffentligStopp extends Stopp {}

/** Kilden ble endret mens kopien ble tatt, på en måte øyeblikksbildet ikke dekker: forsøket tas på nytt. */
export class Endret extends Error {}

/**
 * Hva slags feil psql eller pg_dump ga, med faste tekster: feilmeldingene fra
 * Postgres kan ha verdier fra radene, så bare kategorien og SQLSTATE-koden
 * (fra `VERBOSITY=verbose`) slipper gjennom. Den første som passer, gjelder.
 */
export const AVVIST_INNLOGGING = 'innloggingen ble avvist'

const DATABASEFEIL: readonly [RegExp, string][] = [
  [/password authentication failed|authentication failed|no pg_hba\.conf entry/i, AVVIST_INNLOGGING],
  [/permission denied|must be owner|insufficient.privilege|42501/i, 'rollen mangler en rettighet'],
  [/could not translate host name|Name or service not known|Temporary failure in name resolution/i, 'fant ikke databasetjeneren (navneoppslag)'],
  [/timeout|timed out/i, 'tidsavbrudd'],
  [/Connection refused/i, 'tilkoblingen ble nektet'],
  [/Network is unreachable|No route to host/i, 'nettet nådde ikke fram'],
  [/too many (?:connections|clients)|max client connections|remaining connection slots/i, 'for mange tilkoblinger'],
  [/snapshot/i, 'øyeblikksbildet'],
  [/server closed the connection|terminating connection|connection reset/i, 'tilkoblingen ble brutt'],
  [/SSL|TLS/i, 'SSL'],
  [/does not exist/i, 'et objekt finnes ikke'],
  [/could not connect|connection to server/i, 'kunne ikke koble til'],
  [/syntax error/i, 'syntaksfeil i spørringen'],
  [/server version mismatch|aborting because of server version mismatch/i, 'versjonen av pg_dump passer ikke tjeneren'],
]

/** En feil fra psql eller pg_dump, med kategorien (`DATABASEFEIL`) for den som vil skille på den. */
export class Databasefeil extends OffentligStopp {
  constructor(
    melding: string,
    readonly kategori: string,
    cause: string,
  ) {
    super(melding, { cause })
  }
}

/** En stopp som kan stå i den offentlige loggen, med hele feilmeldingen bare i `cause`. */
export function databasefeil(program: string, stderr: string): Databasefeil {
  const kode = stderr.match(/\b(?:ERROR|FATAL|PANIC):\s+([0-9A-Z]{5}):/)?.[1]
  const kategori = DATABASEFEIL.find(([m]) => m.test(stderr))?.[1] ?? 'ukjent feil'
  return new Databasefeil(`${program}: ${kategori}${kode ? ` (SQLSTATE ${kode})` : ''}`, kategori, stderr.trim())
}
