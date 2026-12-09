-- ───────────── A. structure, and nothing else changed ─────────────
do $t$ begin
  perform pg_temp.chk('A1 three survey tables exist', (select count(*) from information_schema.tables where table_schema='public' and table_name like 'experience_survey%') = 3);
  perform pg_temp.chk('A2 row level security is ON for all three', (select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'experience_survey%' and relkind='r' and relrowsecurity) = 3);
  perform pg_temp.chk('A3 policies: settings 2, questions 2, responses 3', (select string_agg(tablename||'='||c, ',' order by tablename) from (select tablename, count(*) c from pg_policies where schemaname='public' and tablename like 'experience_survey%' group by 1) x) = 'experience_survey=2,experience_survey_questions=2,experience_survey_responses=3',
     (select string_agg(tablename||'='||c, ',' order by tablename) from (select tablename, count(*) c from pg_policies where schemaname='public' and tablename like 'experience_survey%' group by 1) x));
  perform pg_temp.chk('A4 every OTHER table keeps exactly the same policies', (select v from pg_temp.snap where k='policies_before') =
     (select md5(coalesce(string_agg(tablename||'|'||policyname||'|'||cmd||'|'||coalesce(qual,'')||'|'||coalesce(with_check,''), ';' order by tablename, policyname),'')) from pg_policies where schemaname='public' and tablename not like 'experience_survey%'));
  perform pg_temp.chk('A5 exactly 3 tables and 3 functions were added (guard, response guard, save)', (select count(*) from information_schema.tables where table_schema='public')::int - (select v::int from pg_temp.snap where k='tables_before') = 3
     and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')::int - (select v::int from pg_temp.snap where k='funcs_before') = 3);
  perform pg_temp.chk('A6 the row counts of the live tables are untouched', (select v from pg_temp.snap where k='rows_before') =
     (select (select count(*) from public.links_page_blocks)||'/'||(select count(*) from public.links_page_settings)||'/'||(select count(*) from public.products)||'/'||(select count(*) from public.orders)||'/'||(select count(*) from public.profiles)||'/'||(select count(*) from public.product_reviews)));
  perform pg_temp.chk('A7 the settings row exists once with the defaults', (select count(*) from public.experience_survey) = 1 and (select title from public.experience_survey where id=1) = 'قيّم تجربتك' and (select is_enabled from public.experience_survey where id=1));
  perform pg_temp.chk('A8 a second settings row is refused', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey(id) values (2) returning 1) select count(*) from i $s$) = 'ERR 23514');
  perform pg_temp.chk('A9 the new functions are not callable by the public (save: authenticated only)',
     not has_function_privilege('anon', 'public.experience_survey_save(jsonb,jsonb,uuid[])', 'execute') and has_function_privilege('authenticated', 'public.experience_survey_save(jsonb,jsonb,uuid[])', 'execute'));
  perform pg_temp.chk('A10 anon has no table rights on responses; authenticated cannot insert', not has_table_privilege('anon','public.experience_survey_responses','select') and not has_table_privilege('authenticated','public.experience_survey_responses','insert'));
  perform pg_temp.chk('A11 the links page may hold a survey block, and still refuses a made-up kind',
     pg_temp.val_as('postgres', null, $s$ with u as (update public.links_page_blocks set kind='survey' where id=(select id from public.links_page_blocks limit 1) returning 1) select count(*) from u $s$) = '1'
     and pg_temp.val_as('postgres', null, $s$ with u as (update public.links_page_blocks set kind='weird' where id=(select id from public.links_page_blocks limit 1) returning 1) select count(*) from u $s$) = 'ERR 23514');
end $t$;

-- ───────────── B. who may read and write what (the access matrix) ─────────────
insert into public.experience_survey_questions (id, sort_order, kind, label, options, is_active) values
  ('a0000000-0000-4000-8000-000000000001', 0, 'single', 'سؤال ظاهر', '["أ","ب"]', true),
  ('a0000000-0000-4000-8000-000000000002', 1, 'rating', 'سؤال مخفي', '[]', false);
insert into public.experience_survey_responses (id, answers) values
  ('b0000000-0000-4000-8000-000000000001', '[{"q":"a0000000-0000-4000-8000-000000000001","kind":"single","label":"x","value":"أ"}]'),
  ('b0000000-0000-4000-8000-000000000002', '[{"q":"a0000000-0000-4000-8000-000000000001","kind":"single","label":"x","value":"ب"}]');
do $t$ declare adm uuid := pg_temp.uid('admin'); cu uuid := pg_temp.uid('cust'); r1 text; r2 text; r3 text; n int; begin
  perform pg_temp.chk('B0 the test has an admin and a plain customer to act as', adm is not null and cu is not null);
  -- the public (not signed in)
  perform pg_temp.chk('B1 anon reads the survey settings', pg_temp.val_as('anon', null, 'select count(*) from public.experience_survey') = '1');
  perform pg_temp.chk('B2 anon sees ONLY the questions that are on', pg_temp.val_as('anon', null, 'select count(*) from public.experience_survey_questions') = '1');
  perform pg_temp.chk('B3 anon cannot read responses', pg_temp.val_as('anon', null, 'select count(*) from public.experience_survey_responses') = 'ERR 42501');
  perform pg_temp.chk('B4 anon cannot insert a response', pg_temp.val_as('anon', null, $s$ with i as (insert into public.experience_survey_responses(answers) values ('[]') returning 1) select count(*) from i $s$) = 'ERR 42501');
  perform pg_temp.chk('B5 anon cannot call the save function', pg_temp.val_as('anon', null, $s$ select public.experience_survey_save(null, '[]'::jsonb, '{}'::uuid[]) $s$) = 'ERR 42501');
  perform pg_temp.chk('B6 anon cannot change the settings or the questions', pg_temp.val_as('anon', null, $s$ with u as (update public.experience_survey set title='hacked' returning 1) select count(*) from u $s$) in ('0','ERR 42501')
     and pg_temp.val_as('anon', null, $s$ with i as (insert into public.experience_survey_questions(kind,label) values ('rating','x') returning 1) select count(*) from i $s$) = 'ERR 42501'
     and pg_temp.val_as('anon', null, $s$ with d as (delete from public.experience_survey_questions returning 1) select count(*) from d $s$) in ('0','ERR 42501'));
  -- a signed-in customer who is not staff
  perform pg_temp.chk('B7 customer reads settings and only the active questions', pg_temp.val_as('authenticated', cu, 'select count(*) from public.experience_survey') = '1' and pg_temp.val_as('authenticated', cu, 'select count(*) from public.experience_survey_questions') = '1');
  perform pg_temp.chk('B8 customer sees ZERO responses', pg_temp.val_as('authenticated', cu, 'select count(*) from public.experience_survey_responses') = '0');
  perform pg_temp.chk('B9 customer cannot insert / update / delete a response', pg_temp.val_as('authenticated', cu, $s$ with i as (insert into public.experience_survey_responses(answers) values ('[]') returning 1) select count(*) from i $s$) = 'ERR 42501'
     and pg_temp.val_as('authenticated', cu, $s$ with u as (update public.experience_survey_responses set is_read=true returning 1) select count(*) from u $s$) = '0'
     and pg_temp.val_as('authenticated', cu, $s$ with d as (delete from public.experience_survey_responses returning 1) select count(*) from d $s$) = '0');
  perform pg_temp.chk('B10 customer cannot write the settings or the questions', pg_temp.val_as('authenticated', cu, $s$ with u as (update public.experience_survey set title='hacked' returning 1) select count(*) from u $s$) = '0'
     and pg_temp.val_as('authenticated', cu, $s$ with u as (update public.experience_survey_questions set label='hacked' returning 1) select count(*) from u $s$) = '0'
     and pg_temp.val_as('authenticated', cu, $s$ with i as (insert into public.experience_survey_questions(kind,label) values ('rating','x') returning 1) select count(*) from i $s$) = 'ERR 42501'
     and pg_temp.val_as('authenticated', cu, $s$ with d as (delete from public.experience_survey_questions returning 1) select count(*) from d $s$) = '0');
  perform pg_temp.chk('B11 customer cannot call the save function', pg_temp.val_as('authenticated', cu, $s$ select public.experience_survey_save(null, '[]'::jsonb, '{}'::uuid[]) $s$) = 'ERR 42501');
  -- an administrator
  perform pg_temp.chk('B12 admin reads every question (also the hidden one) and every response', pg_temp.val_as('authenticated', adm, 'select count(*) from public.experience_survey_questions') = '2' and pg_temp.val_as('authenticated', adm, 'select count(*) from public.experience_survey_responses') = '2');
  perform pg_temp.chk('B13 admin cannot INSERT a response through the API (only the function can)', pg_temp.val_as('authenticated', adm, $s$ with i as (insert into public.experience_survey_responses(answers) values ('[]') returning 1) select count(*) from i $s$) = 'ERR 42501');
  r1 := pg_temp.val_as('authenticated', adm, $s$ with u as (update public.experience_survey_responses set answers='[]' where id='b0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u $s$);
  r2 := pg_temp.val_as('authenticated', adm, $s$ with u as (update public.experience_survey_responses set created_at=now() + interval '1 day' where id='b0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u $s$);
  r3 := pg_temp.val_as('authenticated', adm, $s$ with u as (update public.experience_survey_responses set id=gen_random_uuid() where id='b0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u $s$);
  perform pg_temp.chk('B14 admin cannot edit what a customer answered (answers, date, id)', r1 = 'ERR 42501' and r2 = 'ERR 42501' and r3 = 'ERR 42501', r1||' / '||r2||' / '||r3);
  r1 := pg_temp.val_as('authenticated', adm, $s$ with u as (update public.experience_survey_responses set is_read=true returning 1) select count(*) from u $s$);
  select count(*) into n from public.experience_survey_responses where is_read;
  perform pg_temp.chk('B15 admin can mark read / unread', r1 = '2' and n = 2, r1||' / '||n);
  update public.experience_survey_responses set is_read = false;
  r1 := pg_temp.val_as('authenticated', adm, $s$ with d as (delete from public.experience_survey_responses where id='b0000000-0000-4000-8000-000000000002' returning 1) select count(*) from d $s$);
  select count(*) into n from public.experience_survey_responses;
  perform pg_temp.chk('B16 admin can delete one response', r1 = '1' and n = 1, r1||' / '||n);
end $t$;

-- ───────────── C. what a question may be (the guard) ─────────────
do $t$
declare
  distinct20 jsonb := (select jsonb_agg(repeat(chr(128512 + g), 80)) from generate_series(1, 20) g);
  r1 text; r2 text; r3 text; r4 text; r5 text; l1 text; o1 text;
begin
  perform pg_temp.chk('C1 a choice with one option is refused', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x','["a"]') returning 1) select count(*) from i $s$) = 'ERR 23514');
  perform pg_temp.chk('C2 two equal options (also after trimming) are refused', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('multi','x','["a","a"]') returning 1) select count(*) from i $s$) = 'ERR 23514'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('multi','x','["a"," a "]') returning 1) select count(*) from i $s$) = 'ERR 23514');
  perform pg_temp.chk('C3 an option that is not a text, or is empty/blank, is refused', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x','[1,2]') returning 1) select count(*) from i $s$) = 'ERR 23514'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x','["a",""]') returning 1) select count(*) from i $s$) = 'ERR 23514'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x','["a","   "]') returning 1) select count(*) from i $s$) = 'ERR 23514');
  perform pg_temp.chk('C4 options that are not an array are refused', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x','{"a":1}') returning 1) select count(*) from i $s$) like 'ERR%');
  perform pg_temp.chk('C5 option length: 80 characters pass, 81 do not (counted in characters, emoji included)', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x',%L::jsonb) returning 1) select count(*) from i $s$, jsonb_build_array(repeat('ك',80), repeat('😀',80)))) = '1'
     and pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('single','x',%L::jsonb) returning 1) select count(*) from i $s$, jsonb_build_array(repeat('ك',81), 'b'))) = 'ERR 23514');
  perform pg_temp.chk('C6 20 options pass, 21 do not', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('multi','x',%L::jsonb) returning 1) select count(*) from i $s$, (select jsonb_agg('o'||g) from generate_series(1,20) g))) = '1'
     and pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('multi','x',%L::jsonb) returning 1) select count(*) from i $s$, (select jsonb_agg('o'||g) from generate_series(1,21) g))) = 'ERR 23514');
  perform pg_temp.chk('C7 20 options of 80 emoji each (about 6 500 bytes) are accepted (the limit was 4 000)', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,options) values ('multi','x',%L::jsonb) returning 1) select count(*) from i $s$, distinct20)) = '1',
     octet_length(distinct20::text)::text);
  r1 := pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(id,kind,label,options) values ('c0000000-0000-4000-8000-000000000001','rating','r','["a","b"]') returning 1) select count(*) from i $s$);
  select options::text into o1 from public.experience_survey_questions where id='c0000000-0000-4000-8000-000000000001';
  perform pg_temp.chk('C8 a rating or a text keeps no options, whatever was sent', r1 = '1' and o1 = '[]', r1||' / '||coalesce(o1,'null'));
  r1 := pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(id,kind,label) values ('c0000000-0000-4000-8000-000000000002','rating','  hi  ') returning 1) select count(*) from i $s$);
  select label into l1 from public.experience_survey_questions where id='c0000000-0000-4000-8000-000000000002';
  r2 := pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label) values ('rating','   ') returning 1) select count(*) from i $s$);
  r3 := pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label) values ('rating',%L) returning 1) select count(*) from i $s$, repeat('م',201)));
  r4 := pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label) values ('rating',%L) returning 1) select count(*) from i $s$, repeat('م',200)));
  r5 := pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label) values ('weird','x') returning 1) select count(*) from i $s$);
  perform pg_temp.chk('C9 labels are stored trimmed; blank, 201-character and made-up kinds are refused, 200 pass', r1 = '1' and l1 = 'hi' and r2 = 'ERR 23514' and r3 = 'ERR 23514' and r4 = '1' and r5 = 'ERR 23514', r1||' '||coalesce(l1,'null')||' '||r2||' '||r3||' '||r4||' '||r5);
  perform pg_temp.chk('C10 help: 300 pass, 301 do not', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,help) values ('rating','x',%L) returning 1) select count(*) from i $s$, repeat('ش',300))) = '1'
     and pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_questions(kind,label,help) values ('rating','x',%L) returning 1) select count(*) from i $s$, repeat('ش',301))) = 'ERR 23514');
  delete from public.experience_survey_questions where id not in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002');
  perform pg_temp.chk('C11 the name: only on a short text, and only on one question', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,options,is_name) values ('single','x','["a","b"]',true) returning 1) select count(*) from i $s$) = 'ERR 23514'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(id,kind,label,is_name) values ('c0000000-0000-4000-8000-000000000003','short_text','n',true) returning 1) select count(*) from i $s$) = '1'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_questions(kind,label,is_name) values ('short_text','n2',true) returning 1) select count(*) from i $s$) = 'ERR 23505'
     and pg_temp.val_as('postgres', null, $s$ with u as (update public.experience_survey_questions set label='renamed' where id='c0000000-0000-4000-8000-000000000003' returning 1) select count(*) from u $s$) = '1');
  delete from public.experience_survey_questions where id not in ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002');
end $t$;

-- ───────────── D. the answers table, and the json the database will not take ─────────────
do $t$
declare big40 jsonb; ok40 jsonb; over jsonb;
begin
  perform pg_temp.chk('D1 answers must be an array (an object or a text is refused)', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_responses(answers) values ('{}') returning 1) select count(*) from i $s$) = 'ERR 23514'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_responses(answers) values ('"x"') returning 1) select count(*) from i $s$) = 'ERR 23514');
  perform pg_temp.chk('D2 40 answers pass, 41 do not', pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_responses(answers) select jsonb_agg(jsonb_build_object('q','x','kind','rating','label','l','value',3)) from generate_series(1,40) returning 1) select count(*) from i $s$) = '1'
     and pg_temp.val_as('postgres', null, $s$ with i as (insert into public.experience_survey_responses(answers) select jsonb_agg(jsonb_build_object('q','x','kind','rating','label','l','value',3)) from generate_series(1,41) returning 1) select count(*) from i $s$) = 'ERR 23514');
  -- the heaviest honest response: 40 questions with a 200-character wording and a 1000-character Arabic answer each
  ok40 := (select jsonb_agg(jsonb_build_object('q', gen_random_uuid(), 'kind', 'long_text', 'label', repeat('ك',200), 'value', repeat('ع',1000))) from generate_series(1,40));
  perform pg_temp.chk('D3 the heaviest honest response (40 full-length Arabic answers) is accepted', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_responses(answers) values (%L::jsonb) returning 1) select count(*) from i $s$, ok40)) = '1', octet_length(ok40::text)::text || ' bytes');
  big40 := (select jsonb_agg(jsonb_build_object('q', gen_random_uuid(), 'kind', 'long_text', 'label', repeat('ك',200), 'value', repeat('😀',1000))) from generate_series(1,40));
  perform pg_temp.chk('D4 40 answers of a thousand emoji (the worst case the function can produce) are accepted too', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_responses(answers) values (%L::jsonb) returning 1) select count(*) from i $s$, big40)) = '1', octet_length(big40::text)::text || ' bytes');
  over := (select jsonb_agg(jsonb_build_object('q', gen_random_uuid(), 'kind', 'long_text', 'label', repeat('ك',200), 'value', repeat('😀',2500))) from generate_series(1,40));
  perform pg_temp.chk('D5 something absurdly large is still refused', pg_temp.val_as('postgres', null, format($s$ with i as (insert into public.experience_survey_responses(answers) values (%L::jsonb) returning 1) select count(*) from i $s$, over)) = 'ERR 23514', octet_length(over::text)::text || ' bytes');
  perform pg_temp.chk('D6 Postgres itself refuses a lone half of an emoji and a NUL in json (which is why the function cleans them first)', pg_temp.val_as('postgres', null, $s$ select '"\ud83d"'::jsonb::text $s$) like 'ERR%' and pg_temp.val_as('postgres', null, $s$ select '["\u0000"]'::jsonb::text $s$) like 'ERR%',
     pg_temp.val_as('postgres', null, $s$ select '"\ud83d"'::jsonb::text $s$) || ' / ' || pg_temp.val_as('postgres', null, $s$ select '["\u0000"]'::jsonb::text $s$));
  perform pg_temp.chk('D7 a new response starts unread, with a date', (select is_read = false and created_at is not null from public.experience_survey_responses order by created_at desc limit 1));
end $t$;
delete from public.experience_survey_responses where id <> 'b0000000-0000-4000-8000-000000000001';

-- ───────────── E. the save function (as the administrator the dashboard signs in as) ─────────────
delete from public.experience_survey_questions;
do $t$
declare adm uuid := pg_temp.uid('admin'); cu uuid := pg_temp.uid('cust');
  S text := '''{"is_enabled":true,"title":"عنوان","intro":"","submit_label":"إرسال","thanks_title":"شكرًا","thanks_body":"وصلنا"}''::jsonb';
  q1 uuid := 'd0000000-0000-4000-8000-000000000001'; q2 uuid := 'd0000000-0000-4000-8000-000000000002'; q3 uuid := 'd0000000-0000-4000-8000-000000000003';
  res text; before_titles text;
begin
  -- E1: a first save: settings + three questions, in list order
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(%s, jsonb_build_array(
      jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'short_text', 'label', '  اسمك  ', 'is_name', true),
      jsonb_build_object('id', %L, 'sort_order', 1, 'kind', 'single', 'label', 'الفرع', 'is_required', true, 'options', jsonb_build_array('أ',' ب ')),
      jsonb_build_object('id', %L, 'sort_order', 2, 'kind', 'rating', 'label', 'النجوم', 'is_required', true)), '{}'::uuid[]) $s$, S, q1, q2, q3));
  perform pg_temp.chk('E1 a first save works', res not like 'ERR%', res);
  perform pg_temp.chk('E2 questions saved in order, trimmed, name kept, options trimmed', (select string_agg(label||'/'||sort_order||'/'||is_name||'/'||options::text, ' ; ' order by sort_order) from public.experience_survey_questions) = 'اسمك/0/true/[] ; الفرع/1/false/["أ", "ب"] ; النجوم/2/false/[]', (select string_agg(label||'/'||sort_order||'/'||is_name||'/'||options::text, ' ; ' order by sort_order) from public.experience_survey_questions));
  perform pg_temp.chk('E3 the settings were saved', (select title||'|'||thanks_body from public.experience_survey where id=1) = 'عنوان|وصلنا');
  -- E4: settings null leaves the settings alone
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'short_text', 'label', 'اسمك', 'is_name', true)), array[%L,%L]::uuid[]) $s$, q1, q2, q3));
  perform pg_temp.chk('E4 settings null: only the questions change; removed ones are gone', res not like 'ERR%' and (select count(*) from public.experience_survey_questions) = 1 and (select title from public.experience_survey where id=1) = 'عنوان', res);
  -- E5: atomic: bad settings abort the whole save
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save('{"is_enabled":true,"title":"","intro":"","submit_label":"x","thanks_title":"x","thanks_body":""}'::jsonb, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'rating', 'label', 'جديد')), '{}'::uuid[]) $s$, q2));
  perform pg_temp.chk('E5 a save with an empty title is refused AND changes nothing', res = 'ERR 23514' and (select count(*) from public.experience_survey_questions) = 1 and (select title from public.experience_survey where id=1) = 'عنوان', res);
  -- E6: 40 pass, 41 refused, 101 removed refused
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'sort_order', g, 'kind', 'rating', 'label', 'q'||g)) from generate_series(1,40) g), array[%L]::uuid[]) $s$, q1));
  perform pg_temp.chk('E6 exactly 40 questions are accepted', res not like 'ERR%' and (select count(*) from public.experience_survey_questions) = 40, res);
  res := pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'sort_order', g, 'kind', 'rating', 'label', 'q'||g)) from generate_series(1,41) g), '{}'::uuid[]) $s$);
  perform pg_temp.chk('E7 41 questions are refused (22023) and nothing changes', res = 'ERR 22023' and (select count(*) from public.experience_survey_questions) = 40, res);
  res := pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, '[]'::jsonb, (select array_agg(gen_random_uuid()) from generate_series(1,101))) $s$);
  perform pg_temp.chk('E8 101 ids to remove are refused (22023)', res = 'ERR 22023' and (select count(*) from public.experience_survey_questions) = 40, res);
  -- E9: wrong shapes
  perform pg_temp.chk('E9 questions as an object / null, settings as an array: all 22023',
     pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, '{}'::jsonb, '{}'::uuid[]) $s$) = 'ERR 22023'
     and pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, null, '{}'::uuid[]) $s$) = 'ERR 22023'
     and pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save('[]'::jsonb, '[]'::jsonb, '{}'::uuid[]) $s$) = 'ERR 22023');
  -- back to a small survey for the rest
  perform pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(
      jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'short_text', 'label', 'اسمك', 'is_name', true),
      jsonb_build_object('id', %L, 'sort_order', 1, 'kind', 'single', 'label', 'الفرع', 'options', jsonb_build_array('أ','ب'))), (select array_agg(id) from public.experience_survey_questions where id not in (%L,%L))) $s$, q1, q2, q1, q2));
  perform pg_temp.chk('E10 trimmed back to two questions', (select count(*) from public.experience_survey_questions) = 2);
  -- E11: duplicate ids in one save
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(
      jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'rating', 'label', 'a'), jsonb_build_object('id', %L, 'sort_order', 1, 'kind', 'rating', 'label', 'b')), '{}'::uuid[]) $s$, q3, q3));
  perform pg_temp.chk('E11 the same id twice in one save is refused and changes nothing', res like 'ERR%' and (select count(*) from public.experience_survey_questions) = 2, res);
  -- E12: two names in one save
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(
      jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'short_text', 'label', 'a', 'is_name', true), jsonb_build_object('id', %L, 'sort_order', 1, 'kind', 'short_text', 'label', 'b', 'is_name', true)), '{}'::uuid[]) $s$, q1, q3));
  perform pg_temp.chk('E12 two questions both holding the name are refused (23505) and nothing changes', res = 'ERR 23505' and (select count(*) from public.experience_survey_questions) = 2 and (select count(*) from public.experience_survey_questions where is_name) = 1, res);
  -- E13: moving the name from one question to another in ONE save
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(
      jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'short_text', 'label', 'اسمك', 'is_name', false), jsonb_build_object('id', %L, 'sort_order', 1, 'kind', 'short_text', 'label', 'لقب', 'is_name', true)), '{}'::uuid[]) $s$, q1, q3));
  perform pg_temp.chk('E13 the name moves from one question to another in one save', res not like 'ERR%' and (select string_agg(label, ',') from public.experience_survey_questions where is_name) = 'لقب' and (select count(*) from public.experience_survey_questions) = 3, res);
  -- E14: a rating cannot hold the name; made-up kind; null id; null label; huge sort order
  perform pg_temp.chk('E14 a rating holding the name is refused (23514)', pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'rating', 'label', 'x', 'is_name', true)), '{}'::uuid[]) $s$, q2)) = 'ERR 23514');
  perform pg_temp.chk('E15 a made-up kind (23514), a missing id (23502), a missing label (23502) and a huge sort order are all refused',
     pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'weird', 'label', 'x')), '{}'::uuid[]) $s$, q2)) = 'ERR 23514'
     and pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('sort_order', 0, 'kind', 'rating', 'label', 'x')), '{}'::uuid[]) $s$) = 'ERR 23502'
     and pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'rating')), '{}'::uuid[]) $s$, q2)) = 'ERR 23502'
     and pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 99999999999, 'kind', 'rating', 'label', 'x')), '{}'::uuid[]) $s$, q2)) like 'ERR%');
  -- E16: an id both removed and sent stays; a removed id that does not exist is harmless
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(null, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'rating', 'label', 'باقي')), array[%L, gen_random_uuid()]::uuid[]) $s$, q2, q2));
  perform pg_temp.chk('E16 an id both removed and sent stays; a removed id that does not exist is harmless', res not like 'ERR%' and exists (select 1 from public.experience_survey_questions where id = q2 and label = 'باقي'), res);
  -- E17: the kind of a saved question may change without touching old answers
  perform pg_temp.chk('E17 changing the kind of a question leaves the stored answers exactly as they were', (select answers::text from public.experience_survey_responses where id='b0000000-0000-4000-8000-000000000001') like '%"kind": "single"%');
  -- E18: emoji and the longest texts through the save
  res := pg_temp.val_as('authenticated', adm, format($s$ select public.experience_survey_save(%L::jsonb, jsonb_build_array(jsonb_build_object('id', %L, 'sort_order', 0, 'kind', 'multi', 'label', %L, 'help', %L, 'options', %L::jsonb)), '{}'::uuid[]) $s$,
      jsonb_build_object('is_enabled', true, 'title', repeat('😀',120), 'intro', repeat('ع',500), 'submit_label', repeat('ك',30), 'thanks_title', repeat('😀',120), 'thanks_body', repeat('م',600))::text,
      q2, repeat('😀',200), repeat('ش',300), (select jsonb_agg(repeat(chr(128512+g),80)) from generate_series(1,20) g)::text));
  perform pg_temp.chk('E18 the longest allowed texts, in emoji and Arabic, save fine', res not like 'ERR%', res);
  -- E19: settings row missing
  delete from public.experience_survey;
  res := pg_temp.val_as('authenticated', adm, $s$ select public.experience_survey_save(null, '[]'::jsonb, '{}'::uuid[]) $s$);
  perform pg_temp.chk('E19 a missing settings row is a clear error (P0002), not a silent success', res = 'ERR P0002', res);
  insert into public.experience_survey (id) values (1);
  -- E20: inside one transaction now() does not move, so the trigger is checked by its presence
  perform pg_temp.chk('E20 updated_at triggers exist on the settings and on the questions', (select count(*) from pg_trigger where not tgisinternal and tgname in ('trg_experience_survey_updated_at','trg_experience_questions_updated_at')) = 2);
end $t$;

-- ───────────── F. a lot of responses: the pages the dashboard opens stay fast ─────────────
do $t$
declare t0 timestamptz; ms_unread numeric; ms_list numeric; ms_chunk numeric; n int;
begin
  insert into public.experience_survey_responses (created_at, answers, is_read)
  select now() - (g || ' minutes')::interval,
         jsonb_build_array(jsonb_build_object('q','d0000000-0000-4000-8000-000000000001','kind','rating','label','النجوم','value', 1 + g % 5)),
         g % 3 = 0
  from generate_series(1, 20000) g;
  analyze public.experience_survey_responses;
  t0 := clock_timestamp(); select count(*) into n from public.experience_survey_responses where is_read = false; ms_unread := extract(milliseconds from clock_timestamp() - t0);
  t0 := clock_timestamp(); perform id, created_at, is_read, answers from public.experience_survey_responses order by created_at desc limit 1000; ms_list := extract(milliseconds from clock_timestamp() - t0);
  t0 := clock_timestamp(); update public.experience_survey_responses set is_read = true where id in (select id from public.experience_survey_responses where is_read = false order by created_at desc limit 100); ms_chunk := extract(milliseconds from clock_timestamp() - t0);
  perform pg_temp.chk('F1 with 20 000 responses: the unread count, the newest 1000 and a 100-row "mark read" each take under 300 ms', ms_unread < 300 and ms_list < 300 and ms_chunk < 300, 'unread '||round(ms_unread,1)||' ms, list '||round(ms_list,1)||' ms, mark100 '||round(ms_chunk,1)||' ms, unread rows '||n);
  perform pg_temp.chk('F2 the indexes the pages rely on exist', (select count(*) from pg_indexes where schemaname='public' and tablename like 'experience_survey%' and indexname in ('experience_survey_questions_order_idx','experience_survey_responses_created_idx','experience_survey_responses_unread_idx')) = 3);
end $t$;
