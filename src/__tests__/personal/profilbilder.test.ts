/**
 * Profilbildene i personalkalenderen (#690, docs/personal-pilot.md §1.6):
 * grunnlaget gir stien til bildet for de aktive medlemmene som har et, og
 * forslagets grunnlag tar det ut igjen, så et nytt bilde ikke gjør et forslag foreldet.
 * Bare syntetiske kontoer.
 */
import { addDays } from '@delt/personal/dates'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, grunnlag, somTjenesten, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let F: { id: string; konto: Record<'Anne' | 'Bo', string> }

const settBilde = (konto: string, sti: string | null) => p.somServer((tx) => tx.query('update public.profiles set avatar_path = $2 where id = $1', [konto, sti]))

beforeAll(async () => {
  p = await byggPersonaldatabase()
  F = await syntetiskFagmiljo(p, {
    nokkel: 'test-profilbilder',
    navn: 'Profilbilder (syntetisk)',
    administrator: 'Anne',
    medlemmer: { Anne: 'Anne', Bo: 'Bo' },
  })
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('profilbildene i kalenderen', () => {
  it('gir stien til bildet for medarbeidere med bilde, og ingenting for de andre', async () => {
    await settBilde(F.konto.Bo, `${F.konto.Bo}/avatar.webp`)
    const medarbeidere = (await grunnlag(p, F.konto.Anne, F.id)).medarbeidere as unknown as {
      navn: string
      bilde?: { sti: string; endret: string }
    }[]
    const bo = medarbeidere.find((m) => m.navn.startsWith('Bo'))!
    expect(bo.bilde).toEqual({
      sti: `${F.konto.Bo}/avatar.webp`,
      endret: expect.any(String),
    })
    expect(medarbeidere.find((m) => m.navn.startsWith('Anne'))).not.toHaveProperty('bilde')
    // Kollegaen ser det samme som administratoren.
    const somBo = (await grunnlag(p, F.konto.Bo, F.id)).medarbeidere as unknown as { bilde?: unknown }[]
    expect(somBo.filter((m) => m.bilde)).toHaveLength(1)
  })

  it('gjør ikke forslaget foreldet når noen bytter eller fjerner bildet', async () => {
    const iDag = (await grunnlag(p, F.konto.Anne, F.id)).i_dag
    // Som serverendepunktet leser det: med tjenesterollen, for den innloggede administratoren.
    const avtrykk = async () =>
      (await somTjenesten<{ avtrykk: string }>(p, 'select public.personal_fordelingsgrunnlag($1, $2, $3, $4)', [F.id, F.konto.Anne, iDag, addDays(iDag, 30)])).avtrykk
    await settBilde(F.konto.Bo, null)
    const uten = await avtrykk()
    await settBilde(F.konto.Bo, `${F.konto.Bo}/avatar.webp`)
    expect(await avtrykk()).toBe(uten)
    await settBilde(F.konto.Anne, `${F.konto.Anne}/avatar.webp`)
    expect(await avtrykk()).toBe(uten)
  })

  it('gir ikke bildet til en som ikke lenger er medlem', async () => {
    await settBilde(F.konto.Bo, `${F.konto.Bo}/avatar.webp`)
    await avsluttMedlemskap(p.db, F.konto.Bo, F.id)
    const medarbeidere = (await grunnlag(p, F.konto.Anne, F.id)).medarbeidere as unknown as { navn: string; bilde?: unknown }[]
    const bo = medarbeidere.find((m) => m.navn.startsWith('Bo'))
    expect(bo).toBeDefined()
    expect(bo).not.toHaveProperty('bilde')
  })
})
