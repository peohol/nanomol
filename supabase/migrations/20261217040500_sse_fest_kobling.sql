-- Fagsidene kobles til virkestoffene i FEST
select intern.endring_start('claude-code', '20261217040500_sse_fest_kobling.sql', 'Fagsider koblet til legemiddeldataene (18)', array['https://github.com/peohol/nanomol/pull/1010']::text[]);
do $kobling$
declare
  administrator uuid;
  forfatter public.profiles;
  k record;
  side uuid;
  data jsonb;
  utfall text;
  koblet integer := 0;
  uendret integer := 0;
  hoppet integer := 0;
begin
  select p.id into administrator from public.profiles p where p.username = 'peohol' and p.role = 'admin';
  if administrator is null then
    raise notice 'Fant ingen administrator med brukernavnet %, så importen hoppes over.', 'peohol';
    return;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', administrator, 'role', 'authenticated')::text, true);
  select * into forfatter from public.profiles p where p.id = administrator;
  perform set_config('far.revisjonskilde', 'Koblet til virkestoffet i FEST', true);

  for k in
    select t.nokkel, array_agg(t.fest_id order by t.nr) as fest_ider
    from (values
      ('brivaracetam', 'ID_0A5671D8-3663-49C0-91AF-E8190C92469D', 0),
      ('eslikarbazepin', 'ID_6FE4D01F-D419-459A-804A-AC79011BC5BC', 1),
      ('etosuksimid', 'ID_7098F7AE-65C2-4DA6-A183-EAB2D30B8C1C', 2),
      ('felbamat', 'ID_A5678E70-6696-417E-A858-325845AAACE3', 3),
      ('fenfluramin', 'ID_C3460F71-C44E-451A-9E1F-F0373C343E31', 4),
      ('klobazam', 'ID_C3744127-03C0-4FF0-A4D3-F48DE6EDB012', 5),
      ('lakosamid', 'ID_99090935-9315-402B-94D3-AD01CA65E867', 6),
      ('perampanel', 'ID_CEEA7C60-3B26-413D-944D-74D551E750CA', 7),
      ('pregabalin', 'ID_9761B95A-2515-4E51-BD52-BA8ABBA0B565', 8),
      ('primidon', 'ID_D268C451-8906-42D9-B9FF-D0FAB5825A90', 9),
      ('retigabin', 'ID_B959B82F-DAF7-447F-9D49-3E14044F188B', 10),
      ('rufinamid', 'ID_D6E85995-2BBF-4691-AEAF-B800FD904190', 11),
      ('senobamat', 'ID_6E342BBB-FF7C-4908-B1A6-A83E41EA1D88', 12),
      ('stiripentol', 'ID_F91F6210-8EF0-4897-9377-C307CDE9877A', 13),
      ('sultiam', 'ID_1092358B-B776-4BB7-BACD-4D016729D722', 14),
      ('tiagabin', 'ID_AE407A04-3FA3-412B-8AB5-A070ADD9B80B', 15),
      ('zonisamid', 'ID_699024C2-9267-4996-9F13-650FA3CA2ADE', 16),
      ('hydroksybupropion', 'ID_4FE84EA2-FC1B-44A6-8D70-2A118B211697', 17)
    ) as t(nokkel, fest_id, nr)
    group by t.nokkel
    order by min(t.nr)
  loop
    side := (
      select i.objekt_id from public.infosider i
      where i.tilstand = 'publisert' and i.slug = k.nokkel
        and not exists (select 1 from public.stoffstatus x where x.stoff = i.slug and x.status in ('papirkurv', 'fjernet'))
    );
    if side is null then
      raise notice '%: hoppet over, fant ingen publisert fagside med nøkkelen.', k.nokkel;
      hoppet := hoppet + 1;
      continue;
    end if;
    if exists (select 1 from kuratering.grener g where g.infoside = side and kuratering.er_aktiv(g.status)) then
      raise notice '%: hoppet over, siden har en aktiv kurateringsgren.', k.nokkel;
      hoppet := hoppet + 1;
      continue;
    end if;
    begin
      data := intern.festkoblingsdata(jsonb_build_object('fest_id', to_jsonb(k.fest_ider)));
      utfall := intern.koble_side_til_fest(side, data, forfatter);
    exception when sqlstate '22023' or sqlstate 'PT404' or sqlstate 'PT409' then
      raise notice '%: hoppet over, %', k.nokkel, sqlerrm;
      hoppet := hoppet + 1;
      continue;
    end;
    raise notice '%: %.', k.nokkel, case utfall when 'uendret' then 'har alt denne koblingen' else 'koblet' end;
    if utfall = 'uendret' then uendret := uendret + 1; else koblet := koblet + 1; end if;
  end loop;
  raise notice 'Koblet % sider, % hadde alt koblingen, % ble hoppet over.', koblet, uendret, hoppet;
end
$kobling$;