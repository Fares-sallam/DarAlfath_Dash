-- helpers (temporary: they die with the transaction)
create temp table rep(n serial, name text, ok boolean, detail text);
create temp table snap(k text primary key, v text);
create function pg_temp.chk(p_name text, p_ok boolean, p_detail text default '') returns void language plpgsql as $f$
begin insert into pg_temp.rep(name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail); end $f$;
create function pg_temp.uid(p_k text) returns uuid language sql as $f$ select v::uuid from pg_temp.snap where k = p_k $f$;
-- run a query AS a database role with a given JWT user, return its first value (or ERR <sqlstate>)
create function pg_temp.val_as(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare res text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into res;
  exception when others then
    res := 'ERR ' || sqlstate;
  end;
  reset role;
  return coalesce(res, 'NULL');
end $f$;
-- who is who
do $t$ declare a uuid; c uuid; begin
  select id into a from public.profiles where role = 'admin' limit 1;
  select p.id into c from public.profiles p where coalesce(p.role,'') not in ('super_admin','admin','manager')
     and not exists (select 1 from public.admin_settings s where s.user_id = p.id) limit 1;
  insert into pg_temp.snap values ('admin', a::text), ('cust', c::text);
end $t$;
-- what the rest of the database looks like BEFORE the migration
insert into pg_temp.snap
select 'policies_before', md5(coalesce(string_agg(tablename||'|'||policyname||'|'||cmd||'|'||coalesce(qual,'')||'|'||coalesce(with_check,''), ';' order by tablename, policyname),''))
from pg_policies where schemaname='public' and tablename not like 'experience_survey%';
insert into pg_temp.snap select 'tables_before', count(*)::text from information_schema.tables where table_schema='public';
insert into pg_temp.snap select 'funcs_before', count(*)::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';
insert into pg_temp.snap select 'rows_before', (select count(*) from public.links_page_blocks)||'/'||(select count(*) from public.links_page_settings)||'/'||(select count(*) from public.products)||'/'||(select count(*) from public.orders)||'/'||(select count(*) from public.profiles)||'/'||(select count(*) from public.product_reviews);
