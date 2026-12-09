do $t$
declare lines text; passed int; failed int;
begin
  select count(*) filter (where ok), count(*) filter (where not ok) into passed, failed from pg_temp.rep;
  select string_agg(case when ok then 'PASS ' else 'FAIL ' end || name || case when detail <> '' then '  [' || detail || ']' else '' end, E'\n' order by n) into lines from pg_temp.rep;
  raise exception E'SURVEY-REPORT passed=% failed=%\n%', passed, failed, lines;
end $t$;
