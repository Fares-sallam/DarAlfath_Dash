-- «تقييم التجربة»: an owner-written feedback survey the company links page opens in a floating window.
--
--   experience_survey            one row (id = 1): the window's heading, intro, button and thank-you message
--   experience_survey_questions  the owner's questions, in sort_order (a choice, stars, a short or a long text)
--   experience_survey_responses  what customers answered (one row per sent survey; the answers are a snapshot
--                                of the question wording at that moment, so editing the survey later never
--                                rewrites old answers)
--
-- Visitors can read the survey and its ACTIVE questions; nobody but an admin can read or change the
-- responses, and responses are only ever INSERTED by the submit-experience-survey edge function (service
-- role), which validates every answer against the questions and rate-limits per address.
-- The links page gets a new block kind, `survey`: the button that opens the window.
--
-- Purely additive. Apply BEFORE deploying the dashboard / store that read these tables, and before the
-- edge function: an older store ignores a `survey` block (it falls back to a link with no address, which draws nothing).

-- ── 1. The links page may hold a survey button ───────────────────────────────────────────────
alter table public.links_page_blocks
  drop constraint if exists links_page_blocks_kind_check;
alter table public.links_page_blocks
  add constraint links_page_blocks_kind_check
  check (kind in ('link', 'offer', 'image', 'heading', 'text', 'divider', 'survey'));

-- ── 2. The survey itself (a single row) ──────────────────────────────────────────────────────
create table if not exists public.experience_survey (
  id            smallint primary key default 1 check (id = 1),
  -- Off: the button disappears from the page and no answers are accepted, the questions stay saved.
  is_enabled    boolean not null default true,
  title         text not null default 'قيّم تجربتك' check (char_length(title) between 1 and 120),
  intro         text not null default '' check (char_length(intro) <= 500),
  submit_label  text not null default 'إرسال' check (char_length(submit_label) between 1 and 30),
  thanks_title  text not null default 'شكرًا لك' check (char_length(thanks_title) between 1 and 120),
  thanks_body   text not null default 'رأيك وصلنا وسيكون محل اهتمامنا.' check (char_length(thanks_body) <= 600),
  updated_at    timestamptz not null default now()
);

comment on table public.experience_survey is
  'The experience survey window opened from the links page (one row, id = 1). Edited in the dashboard: تقييمات العملاء ← تقييم التجربة.';

insert into public.experience_survey (id) values (1) on conflict (id) do nothing;

-- ── 3. Questions ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.experience_survey_questions (
  id           uuid primary key default gen_random_uuid(),
  sort_order   integer not null default 0,
  -- single: pick one of the options; multi: pick several; rating: 1 to 5 stars; short_text: one line; long_text: a paragraph.
  kind         text not null check (kind in ('single', 'multi', 'rating', 'short_text', 'long_text')),
  label        text not null check (char_length(btrim(label)) between 1 and 200),
  help         text not null default '' check (char_length(help) <= 300),
  is_required  boolean not null default false,
  is_active    boolean not null default true,
  -- The choices of a single / multi question: a JSON array of texts. Empty for the other kinds.
  options      jsonb not null default '[]'::jsonb
               check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 20 and octet_length(options::text) <= 8000),
  -- A short text that holds the customer's name: it becomes the heading of the response in the dashboard.
  is_name      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists experience_survey_questions_order_idx
  on public.experience_survey_questions (sort_order, created_at);

-- Whatever an admin sends, a question is stored well-formed: choices have 2..20 distinct non-empty options,
-- other kinds have none, only a short text can hold the name and only one question does.
create or replace function public.experience_survey_question_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  opt jsonb;
  seen text[] := '{}';
  text_value text;
begin
  new.label := btrim(new.label);
  if new.kind in ('single', 'multi') then
    if jsonb_array_length(new.options) < 2 then
      raise exception 'A choice question needs at least two options' using errcode = '23514';
    end if;
    for opt in select value from jsonb_array_elements(new.options) loop
      if jsonb_typeof(opt) <> 'string' then
        raise exception 'Options must be texts' using errcode = '23514';
      end if;
      text_value := btrim(opt #>> '{}');
      if char_length(text_value) < 1 or char_length(text_value) > 80 then
        raise exception 'An option is 1 to 80 characters' using errcode = '23514';
      end if;
      if text_value = any(seen) then
        raise exception 'Duplicate option' using errcode = '23514';
      end if;
      seen := seen || text_value;
    end loop;
    -- store them trimmed
    new.options := (select coalesce(jsonb_agg(to_jsonb(btrim(value #>> '{}'))), '[]'::jsonb) from jsonb_array_elements(new.options));
  else
    new.options := '[]'::jsonb;
  end if;

  if new.is_name and new.kind <> 'short_text' then
    raise exception 'Only a short text question can hold the name' using errcode = '23514';
  end if;
  if new.is_name and exists (
    select 1 from public.experience_survey_questions q where q.is_name and q.id <> new.id
  ) then
    raise exception 'Only one question can hold the name' using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_experience_survey_question_guard on public.experience_survey_questions;
create trigger trg_experience_survey_question_guard
  before insert or update on public.experience_survey_questions
  for each row execute function public.experience_survey_question_guard();

-- ── 4. Responses ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.experience_survey_responses (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  -- [{ "q": <question id>, "kind": "rating", "label": "<the question as it was asked>", "value": 4, "is_name": false }, ...]
  -- value: a number (rating), a text (single / short / long) or an array of texts (multi). Skipped optional questions are left out.
  -- At most 40 answers; the byte limit is generous on purpose: each answer carries the wording of its question, and 40
  -- long texts full of emoji are about 200 000 bytes. A real response is a few hundred bytes.
  answers     jsonb not null check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) <= 40 and octet_length(answers::text) <= 300000),
  -- Has the owner opened it in the dashboard (drives the unread counter).
  is_read     boolean not null default false
);

create index if not exists experience_survey_responses_created_idx
  on public.experience_survey_responses (created_at desc);
create index if not exists experience_survey_responses_unread_idx
  on public.experience_survey_responses (created_at desc) where not is_read;

-- ── 5. Row level security ────────────────────────────────────────────────────────────────────
alter table public.experience_survey           enable row level security;
alter table public.experience_survey_questions enable row level security;
alter table public.experience_survey_responses enable row level security;

drop policy if exists "public_read_experience_survey" on public.experience_survey;
create policy "public_read_experience_survey"
  on public.experience_survey for select to anon, authenticated using (true);

drop policy if exists "isadmin_full_experience_survey" on public.experience_survey;
create policy "isadmin_full_experience_survey"
  on public.experience_survey for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "public_read_active_experience_questions" on public.experience_survey_questions;
create policy "public_read_active_experience_questions"
  on public.experience_survey_questions for select to anon, authenticated using (is_active);

drop policy if exists "isadmin_full_experience_questions" on public.experience_survey_questions;
create policy "isadmin_full_experience_questions"
  on public.experience_survey_questions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Responses: admins read, mark as read and delete. Nobody inserts through the API: only the edge function (service role).
drop policy if exists "isadmin_read_experience_responses" on public.experience_survey_responses;
create policy "isadmin_read_experience_responses"
  on public.experience_survey_responses for select to authenticated using (public.is_admin());

drop policy if exists "isadmin_update_experience_responses" on public.experience_survey_responses;
create policy "isadmin_update_experience_responses"
  on public.experience_survey_responses for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "isadmin_delete_experience_responses" on public.experience_survey_responses;
create policy "isadmin_delete_experience_responses"
  on public.experience_survey_responses for delete to authenticated using (public.is_admin());

revoke all on public.experience_survey_responses from anon;
revoke insert on public.experience_survey_responses from authenticated;

-- An admin may only flip is_read: the answers themselves are never edited.
create or replace function public.experience_response_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.answers is distinct from old.answers or new.created_at is distinct from old.created_at or new.id is distinct from old.id then
    raise exception 'Responses cannot be edited' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_experience_response_guard on public.experience_survey_responses;
create trigger trg_experience_response_guard
  before update on public.experience_survey_responses
  for each row execute function public.experience_response_guard();

-- ── 6. updated_at ────────────────────────────────────────────────────────────────────────────
drop trigger if exists trg_experience_survey_updated_at on public.experience_survey;
create trigger trg_experience_survey_updated_at
  before update on public.experience_survey
  for each row execute function public.set_updated_at();

drop trigger if exists trg_experience_questions_updated_at on public.experience_survey_questions;
create trigger trg_experience_questions_updated_at
  before update on public.experience_survey_questions
  for each row execute function public.set_updated_at();

-- ── 7. One save for the settings and the question list (the same shape as links_page_save) ───
create or replace function public.experience_survey_save(
  p_settings jsonb,
  p_questions jsonb,
  p_removed_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators can save the survey' using errcode = '42501';
  end if;

  if p_questions is null or jsonb_typeof(p_questions) <> 'array'
     or jsonb_array_length(p_questions) > 40
     or coalesce(array_length(p_removed_ids, 1), 0) > 100 then
    raise exception 'Invalid survey questions' using errcode = '22023';
  end if;
  if p_settings is not null and jsonb_typeof(p_settings) <> 'object' then
    raise exception 'Invalid survey settings' using errcode = '22023';
  end if;

  perform 1 from public.experience_survey where id = 1 for update;
  if not found then
    raise exception 'Survey settings row is missing' using errcode = 'P0002';
  end if;

  if p_settings is not null then
    update public.experience_survey s set
      is_enabled   = c.is_enabled,
      title        = c.title,
      intro        = c.intro,
      submit_label = c.submit_label,
      thanks_title = c.thanks_title,
      thanks_body  = c.thanks_body
    from jsonb_to_record(p_settings) as c(
      is_enabled boolean, title text, intro text, submit_label text, thanks_title text, thanks_body text
    )
    where s.id = 1;
  end if;

  -- Removed first, so a name moved from one question to another does not meet itself in the one-name rule.
  if coalesce(array_length(p_removed_ids, 1), 0) > 0 then
    delete from public.experience_survey_questions where id = any(p_removed_ids);
  end if;

  -- A name flag that is being taken off one question is cleared before it is given to another.
  update public.experience_survey_questions
     set is_name = false
   where is_name
     and id not in (
       select q.id from jsonb_to_recordset(p_questions) as q(id uuid, is_name boolean) where q.is_name
     );

  if jsonb_array_length(p_questions) > 0 then
    insert into public.experience_survey_questions (
      id, sort_order, kind, label, help, is_required, is_active, options, is_name
    )
    select q.id, q.sort_order, q.kind, q.label, coalesce(q.help, ''), coalesce(q.is_required, false),
      coalesce(q.is_active, true), coalesce(q.options, '[]'::jsonb), coalesce(q.is_name, false)
    from jsonb_to_recordset(p_questions) as q(
      id uuid, sort_order integer, kind text, label text, help text,
      is_required boolean, is_active boolean, options jsonb, is_name boolean
    )
    on conflict (id) do update set
      sort_order  = excluded.sort_order,
      kind        = excluded.kind,
      label       = excluded.label,
      help        = excluded.help,
      is_required = excluded.is_required,
      is_active   = excluded.is_active,
      options     = excluded.options,
      is_name     = excluded.is_name;
  end if;
end;
$$;

revoke all on function public.experience_survey_save(jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.experience_survey_save(jsonb, jsonb, uuid[]) to authenticated;
