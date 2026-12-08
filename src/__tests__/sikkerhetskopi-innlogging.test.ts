/**
 * Innloggingen med den midlertidige rollen (`src/drift/sikkerhetskopi/innlogging.ts`):
 * en avvist innlogging prøves igjen med de samme ventetidene som Supabase-CLI-en,
 * alle andre feil stopper med en gang.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { databasefeil } from '../drift/sikkerhetskopi/feil'
import { INNLOGGING, medInnlogging, medInnloggingNa, ventetid } from '../drift/sikkerhetskopi/innlogging'
import { kjorPsqlskript } from '../drift/sikkerhetskopi/kopi'

const avvist = () => databasefeil('psql', 'psql: error: connection to server failed: FATAL:  password authentication failed for user "r"')
const rettighet = () => databasefeil('psql', 'ERROR:  42501: permission denied for schema auth')

describe('innloggingen med den midlertidige rollen', () => {
  it('venter 3 s og 1,5 ganger lenger for hvert forsøk, høyst 60 s', () => {
    expect([1, 2, 3].map(ventetid)).toEqual([3000, 4500, 6750])
    expect(ventetid(20)).toBe(INNLOGGING.maksMs)
  })

  it('prøver igjen til innloggingen går gjennom', async () => {
    const ventet: number[] = []
    let nr = 0
    const forsok = async () => {
      if (++nr < 3) throw avvist()
      return 'ok'
    }
    expect(await medInnlogging(forsok, async (ms) => void ventet.push(ms))).toBe('ok')
    expect(ventet).toEqual([3000, 4500])
  })

  it('gir opp etter siste forsøk, og prøver ikke andre feil igjen', async () => {
    let nr = 0
    const alltidAvvist = async () => {
      nr++
      throw avvist()
    }
    await expect(medInnlogging(alltidAvvist, async () => undefined)).rejects.toThrow(/innloggingen ble avvist/)
    expect(nr).toBe(INNLOGGING.forsok)

    nr = 0
    const mangler = () => {
      nr++
      throw rettighet()
    }
    expect(() => medInnloggingNa(mangler, () => undefined)).toThrow(/rollen mangler en rettighet/)
    expect(nr).toBe(1)
  })

  it('venter også i de synkrone kallene', () => {
    const ventet: number[] = []
    let nr = 0
    const forsok = () => {
      if (++nr < 2) throw avvist()
      return nr
    }
    expect(medInnloggingNa(forsok, (ms) => void ventet.push(ms))).toBe(2)
    expect(ventet).toEqual([3000])
  })

  it('prøver igjen også når psql avviser innloggingen før et stort skript er lest', async () => {
    // En psql som avviser innloggingen med en gang, uten å lese stdin: skrivingen gir EPIPE.
    const mappe = mkdtempSync(join(tmpdir(), 'falsk-psql-'))
    const sti = process.env.PATH
    try {
      writeFileSync(join(mappe, 'psql'), '#!/bin/sh\necho \'psql: error: FATAL:  password authentication failed for user "r"\' >&2\nexit 2\n')
      chmodSync(join(mappe, 'psql'), 0o755)
      process.env.PATH = `${mappe}:${sti}`
      let nr = 0
      const forsok = () => (nr++, kjorPsqlskript('postgresql://r@x/postgres', 'select 1;\n'.repeat(50_000), 'psql (bitene)'))
      await expect(medInnlogging(forsok, async () => undefined)).rejects.toThrow(/^psql \(bitene\): innloggingen ble avvist$/)
      expect(nr).toBe(INNLOGGING.forsok)
    } finally {
      process.env.PATH = sti
      rmSync(mappe, { recursive: true, force: true })
    }
  })
})
