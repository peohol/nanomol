/**
 * Den trygge loggen for kopijobben (`src/drift/sikkerhetskopi/logg.ts`): med
 * den på slipper bare linjene jobben selv setter sammen, gjennom, til loggen
 * og oppsummeringen. En syntetisk filsti, rå SQL- og HTTP-feil, utskrift fra
 * en underprosess og en hemmelighet når aldri loggen, verken når jobben
 * feiler på en fanget måte, ved en feil ingen fanget, eller ved et avvist
 * løfte. Det står likevel at jobben feilet, og i hvilket trinn.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { feiltekst, kodested } from '../drift/sikkerhetskopi/logg'
import { Endret, OffentligStopp, Stopp, databasefeil } from '../drift/sikkerhetskopi/feil'
import { S3Feil } from '../drift/sikkerhetskopi/s3'

const mappe = mkdtempSync(join(tmpdir(), 'ousfar-logg-'))
afterAll(() => rmSync(mappe, { recursive: true, force: true }))

function kjor(maate: string) {
  const oppsummering = join(mappe, `${maate}.md`)
  const r = spawnSync('npx', ['vite-node', 'src/__tests__/hjelp/tryggLogg.ts', '--', maate], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: oppsummering },
  })
  let sammendrag = ''
  try {
    sammendrag = readFileSync(oppsummering, 'utf8')
  } catch {
    /* ingen */
  }
  return { status: r.status, logg: `${r.stdout}${r.stderr}`, sammendrag }
}

describe('den trygge loggen', () => {
  it.each(['stopp', 's3', 'prosess', 'ufanget', 'avvist', 'assert'])('slipper ingen markør gjennom når jobben feiler (%s)', (maate) => {
    const r = kjor(maate)
    expect(r.status).toBe(1)
    for (const t of [r.logg, r.sammendrag]) {
      expect(t).not.toMatch(/MARKØR|bruker-4711|HEMMELIG[-_]INNHOLD/)
      expect(t).toContain('TRYGG-OPPSUMMERING')
      expect(t).toContain('Sikkerhetskopien stoppet i trinnet «prøvetrinnet»')
    }
    expect(r.logg).toContain('TRYGG-LINJE')
    // Hemmeligheten står bare i linjen som ber GitHub maskere den.
    expect(r.logg.split('\n').filter((l) => l.includes('HEMMELIG-NOKKEL-123'))).toEqual(['::add-mask::HEMMELIG-NOKKEL-123'])
    expect(r.sammendrag).not.toContain('HEMMELIG-NOKKEL-123')
  }, 60_000)

  it('sier hvor i koden en uventet feil oppsto, uten meldingen', () => {
    const r = kjor('assert')
    expect(r.sammendrag).toMatch(/: AssertionError ERR_ASSERTION\. Kodested: main@src\/__tests__\/hjelp\/tryggLogg\.ts:\d+/)
    expect(r.sammendrag).toContain('Detaljene står ikke i den offentlige loggen.')
    expect(r.sammendrag).not.toContain('HEMMELIG_INNHOLD')
    // En stopp jobben selv har laget, har ikke noe kodested.
    expect(kjor('stopp').sammendrag).not.toContain('Kodested')
  }, 60_000)

  it('tar aldri med linjer fra meldingen som ligner kall', () => {
    const lur = 'melding\n    at HEMMELIG_INNHOLD (/tmp/HEMMELIG_INNHOLD.ts:1:1)'
    expect(kodested(new Error(lur))).not.toContain('HEMMELIG_INNHOLD')
    expect(kodested(new Error(lur))).toMatch(/sikkerhetskopi-logg\.test\.ts:\d+/)
    // Står ikke meldingen i stakken, brukes ingenting.
    const endret = new Error('x')
    endret.stack = `Error: noe annet\n    at HEMMELIG_INNHOLD (/tmp/HEMMELIG_INNHOLD.ts:1:1)`
    expect(kodested(endret)).toBe('')
    expect(kodested('ikke en feil')).toBe('')
  })

  it('tar med det første kallet fra vår egen kode når de øverste er i biblioteker', () => {
    const feil = new Error('x')
    feil.stack = [
      'Error: x',
      ...[1, 2, 3, 4, 5].map((n) => `    at f${n} (node:internal/deps/undici/undici:${n}:1)`),
      '    at async bekreftKopi (/vercel/nanomol/src/drift/sikkerhetskopi/lager.ts:205:7)',
    ].join('\n')
    expect(kodested(feil)).toBe(
      'f1@node:internal/deps/undici/undici:1 < f2@node:internal/deps/undici/undici:2 < f3@node:internal/deps/undici/undici:3 < f4@node:internal/deps/undici/undici:4 < … < bekreftKopi@src/drift/sikkerhetskopi/lager.ts:205',
    )
  })

  it('skriver meldingen i en offentlig stopp, og bare den', () => {
    const r = kjor('offentlig')
    expect(r.status).toBe(1)
    expect(r.logg).toContain('«prøvetrinnet»: Mangler B2_KEY_ID (ID-en til nøkkelen).')
    expect(r.logg).not.toMatch(/MARKØR/)
  }, 60_000)

  it('sier hva slags feil det var, uten meldingen', () => {
    expect(feiltekst(new Stopp('storage/avatars/x.png'))).toBe('Stopp')
    expect(feiltekst(new Endret('tabellen public.x'))).toBe('Endret')
    expect(feiltekst(new S3Feil(503, 'SlowDown', 'GET deler/x: 503 SlowDown hemmelig'))).toBe('kopilageret svarte 503 SlowDown')
    expect(feiltekst(new S3Feil(400, '<x>', 'y'))).toBe('kopilageret svarte 400')
    expect(feiltekst(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432 bruker'), { code: 'ECONNREFUSED' }))).toBe('Error ECONNREFUSED')
    expect(feiltekst(Object.assign(new Error('x'), { code: 'ikke en kode med data' }))).toBe('Error')
    expect(feiltekst('en streng med data')).toBe('string')
    expect(feiltekst(new OffentligStopp('Lageret har ingen hel kopi.'))).toBe('Lageret har ingen hel kopi.')
  })
})

describe('feil fra psql og pg_dump', () => {
  it('gir bare kategorien og SQLSTATE, aldri meldingen med verdier', () => {
    const rettighet = databasefeil('psql', 'psql:<stdin>:1: ERROR:  42501: permission denied for table hemmelig_tabell\nLOCATION:  aclcheck_error, aclchk.c:2843\n')
    expect(rettighet).toBeInstanceOf(OffentligStopp)
    expect(rettighet.message).toBe('psql: rollen mangler en rettighet (SQLSTATE 42501)')
    expect(feiltekst(rettighet)).toBe('psql: rollen mangler en rettighet (SQLSTATE 42501)')
    expect(rettighet.cause).toContain('hemmelig_tabell')

    const verdi = databasefeil('psql', 'ERROR:  22P02: invalid input syntax for type uuid: "ola.nordmann@example.com"\n')
    expect(verdi.message).toBe('psql: ukjent feil (SQLSTATE 22P02)')
    expect(verdi.message).not.toContain('ola')
  })

  it('kjenner igjen tilkoblingsfeil uten kode', () => {
    expect(databasefeil('psql', 'psql: error: connection to server at "x.pooler.supabase.com" (1.2.3.4), port 5432 failed: FATAL:  password authentication failed for user "r"').message).toBe(
      'psql: innloggingen ble avvist',
    )
    expect(databasefeil('pg_dump', 'pg_dump: error: connection to server at "x" (1.2.3.4), port 5432 failed: Connection timed out').message).toBe('pg_dump: tidsavbrudd')
    expect(databasefeil('psql', 'psql: error: could not translate host name "x" to address: Name or service not known').message).toBe(
      'psql: fant ikke databasetjeneren (navneoppslag)',
    )
    expect(databasefeil('psql', '').message).toBe('psql: ukjent feil')
  })
})
