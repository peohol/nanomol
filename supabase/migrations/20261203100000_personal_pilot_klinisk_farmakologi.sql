-- Personal: trinn A, skjermet pilot i OUS Klinisk farmakologi (B21, #690,
-- docs/personal-pilot.md §2.3, docs/personal.md §8.3 og §8.12).
--
-- Peder godkjente trinn A 3.12.2026, etter at lederen med personalansvar for
-- fagmiljøet hadde gitt grønt lys (personal.md §3.4). Migrasjonen
--
-- 1. fører inn pilotoppsettet for fagmiljøet: oppsettet fra domenet
--    (`defaultRuleSet()` i supabase/functions/_delt/personal/catalog.ts, som
--    `personalpilot.test.ts` holder lik teksten under), med fast bemanning
--    (`fixedStaffing`) og rollevektene for Vakt 1 og Vakt 2 på appens stillinger
--    LIS og Overlege. Ingenting fra Sandkasse: ingen medarbeidere, ingen
--    registreringer, ingen endrede regler. Kalenderen starter fra blanke ark;
-- 2. fører inn godkjenningen for akkurat dette fagmiljøet (K-SKJ-6, K-SKJ-10);
-- 3. setter funksjonen `personal` til `utprøving`: bare systemarkitekter som
--    selv er aktive medlemmer av fagmiljøet, har kalenderen, med sin lokale
--    rolle der. Medlemmene knyttes automatisk til kalenderen (§8.5), og
--    øvrige ansatte ser ingen spor (K-SKJ-2).
--
-- Trinn B (`på` for alle) krever Peders nye, uttrykkelige ja og settes i appen;
-- ingenting her gjør det. Andre fagmiljøer berøres ikke.
--
-- Bare i produksjonen: testdatabasen hopper over fila (`BARE_I_PRODUKSJON` i
-- src/__tests__/hjelp/migrasjonskjoring.ts), fordi standardfagmiljøet der er
-- fagmiljø A i nesten alle testene. `personalpilot.test.ts` kjører den mot en
-- egen testdatabase. Den tåler å kjøres på nytt og lager da bare det som mangler,
-- og den endrer aldri en bryter som ikke står av.
--
-- Tilbakeføring: slå funksjonen av i appen (Administrasjon → Funksjoner).
-- Ingenting slettes. Godkjenningen kan fjernes med en ny migrasjon når
-- bryteren står av.

do $pilot_kf$
declare
  kf uuid;
  lis uuid;
  overlege uuid;
  regler jsonb;
  feil text[];
  pilot constant jsonb := $pilot${
  "groups": [
    {
      "id": "tilstede",
      "name": "Til stede"
    },
    {
      "id": "annetsted",
      "name": "Jobber et annet sted"
    },
    {
      "id": "fravaer",
      "name": "Fraværende"
    }
  ],
  "statuses": [
    {
      "uniquePerDay": true,
      "requiresQualification": true,
      "active": true,
      "id": "vakt1",
      "name": "Vakt 1",
      "group": "tilstede",
      "present": true,
      "highlighted": true,
      "icon": "shield-1",
      "tone": "green",
      "description": "Førstevakt."
    },
    {
      "uniquePerDay": true,
      "requiresQualification": true,
      "active": true,
      "id": "vakt2",
      "name": "Vakt 2",
      "group": "tilstede",
      "present": true,
      "highlighted": true,
      "icon": "shield-2",
      "tone": "blue",
      "description": "Andrevakt."
    },
    {
      "uniquePerDay": true,
      "requiresQualification": false,
      "active": true,
      "id": "referent",
      "name": "Referent",
      "group": "tilstede",
      "present": true,
      "highlighted": true,
      "icon": "pencil",
      "tone": "violet"
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "opplaering",
      "name": "Opplæring",
      "group": "tilstede",
      "present": true,
      "icon": "bulb",
      "tone": "teal",
      "dutyExemption": "always",
      "description": "Gir vaktfritak: ingen forventede vakter disse dagene."
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "hjemmekontor",
      "name": "Hjemmekontor",
      "group": "annetsted",
      "present": false,
      "icon": "house",
      "tone": "slate"
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "forskning",
      "name": "Forskning",
      "group": "annetsted",
      "present": false,
      "icon": "microscope",
      "tone": "rose"
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "undervisning",
      "name": "Undervisning",
      "group": "annetsted",
      "present": false,
      "icon": "cap",
      "tone": "sky"
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "borte",
      "name": "Borte",
      "group": "fravaer",
      "present": false,
      "icon": "cross",
      "tone": "red",
      "dutyExemption": "administrative",
      "description": "Ikke til stede, også ordinære arbeidsfrie dager ved deltid. Ingen grunn registreres. En administrator kan innvilge vaktfritak."
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "ferie",
      "name": "Ferie",
      "group": "fravaer",
      "present": false,
      "icon": "sun",
      "tone": "gold",
      "dutyExemption": "always",
      "description": "Faktisk ferie, også ulønnet ferie. Gir vaktfritak: ingen forventede vakter disse dagene."
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "avspasering",
      "name": "Avspasering",
      "group": "fravaer",
      "present": false,
      "icon": "clock",
      "tone": "amber"
    },
    {
      "uniquePerDay": false,
      "requiresQualification": false,
      "active": true,
      "id": "onske-fri",
      "name": "Ønske om fri",
      "group": "fravaer",
      "present": false,
      "icon": "question",
      "tone": "gold",
      "wish": true,
      "description": "Regnes som fravær i vaktfordelingen, men vises annerledes enn registrert fravær."
    }
  ],
  "workCalendar": {
    "weekdays": [
      true,
      true,
      true,
      true,
      true,
      false,
      false
    ],
    "holidays": false
  },
  "staffing": [
    {
      "statusId": "vakt1",
      "perWeekday": [
        1,
        1,
        1,
        1,
        1,
        0,
        0
      ],
      "onHolidays": false,
      "categoryWeights": {
        "lis": 2,
        "overlege": 1
      },
      "load": 1.5
    },
    {
      "statusId": "vakt2",
      "perWeekday": [
        1,
        1,
        1,
        1,
        1,
        0,
        0
      ],
      "onHolidays": false,
      "categoryWeights": {
        "lis": 1,
        "overlege": 2
      },
      "load": 1
    }
  ],
  "fixedStaffing": true
}$pilot$;
begin
  select f.id into kf from public.fagmiljoer f
  where f.nokkel = 'ous-klinisk-farmakologi' and f.status = 'aktiv' and not f.testmiljo;
  if kf is null then
    return;
  end if;
  perform set_config('ousfar.tilgangsgrunn', '#690: trinn A, skjermet pilot av personalkalenderen (B21), Peders ja 3.12.2026', true);

  select s.id into lis from public.stillinger s where lower(s.navn) = 'lis';
  select s.id into overlege from public.stillinger s where lower(s.navn) = 'overlege';

  -- Rollevektene gjelder stillingene i appen (1:1, §7.4). En stilling som ikke
  -- finnes, utelates; den teller da 1.
  regler := jsonb_set(pilot, '{staffing}', (
    select jsonb_agg(b || jsonb_build_object('categoryWeights', coalesce((
      select jsonb_object_agg((case w.key when 'lis' then lis when 'overlege' then overlege end)::text, w.value)
      from jsonb_each(b -> 'categoryWeights') w
      where case w.key when 'lis' then lis when 'overlege' then overlege end is not null
    ), '{}'::jsonb)) order by n)
    from jsonb_array_elements(pilot -> 'staffing') with ordinality e(b, n)
  ));

  if not exists (select 1 from personal.oppsett o where o.fagmiljo_id = kf) then
    feil := personal.oppsettfeil(regler);
    if cardinality(feil) > 0 then
      raise exception 'Pilotoppsettet er ugyldig: %', array_to_string(feil, ' ') using errcode = '22023';
    end if;
    insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
    values (kf, 1, '2000-01-01', 'Europe/Oslo', 1, false, regler);
  end if;

  insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag)
  values ('personal', kf, 'B21 trinn A, skjermet pilot: Peders ja 3.12.2026 etter lederens grønne lys (#690, docs/personal-pilot.md)')
  on conflict do nothing;

  insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand)
  values ('personal', kf, 'utprøving')
  on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand, endret_kl = now()
  where public.funksjonsbrytere.tilstand = 'av';
end;
$pilot_kf$;
