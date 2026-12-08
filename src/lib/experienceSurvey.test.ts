import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SURVEY_SETTINGS, LIMITS, answerText, answersToPayload, cleanSubmission, cleanText, makeQuestion, missingRequired,
  questionToRow, readAnswer, resolveQuestion, resolveResponse, resolveSurveySettings, responseName, settingsToRow, summarizeResponses,
  surveyReady, validateQuestion, validateSettings,
  type SurveyConfig, type SurveyQuestion, type SurveyResponse,
} from './experienceSurvey';

const q = (kind: SurveyQuestion['kind'], patch: Partial<SurveyQuestion> = {}): SurveyQuestion =>
  makeQuestion(kind, { id: patch.id ?? `q-${kind}`, label: 'سؤال', ...(kind === 'single' || kind === 'multi' ? { options: ['أ', 'ب', 'ج'] } : {}), ...patch });

describe('reading what was saved', () => {
  it('falls back to the defaults for anything missing or wrong', () => {
    expect(resolveSurveySettings(null)).toEqual(DEFAULT_SURVEY_SETTINGS);
    expect(resolveSurveySettings({ title: '   ', submit_label: '', thanks_title: 12, is_enabled: 'yes' })).toEqual(DEFAULT_SURVEY_SETTINGS);
    expect(resolveSurveySettings({ title: 'رأيك يهمنا', intro: 'دقيقة واحدة', is_enabled: false }).title).toBe('رأيك يهمنا');
    expect(resolveSurveySettings({ is_enabled: false }).is_enabled).toBe(false);
  });

  it('refuses a row with no id or an unknown kind, and keeps options only for choices', () => {
    expect(resolveQuestion({ kind: 'single' })).toBeNull();
    expect(resolveQuestion({ id: 'a', kind: 'dropdown' })).toBeNull();
    expect(resolveQuestion({ id: 'a', kind: 'rating', options: ['x', 'y'], is_name: true })).toMatchObject({ options: [], is_name: false });
    expect(resolveQuestion({ id: 'a', kind: 'single', options: ['x', 3, 'y'] })?.options).toEqual(['x', 'y']);
    expect(resolveQuestion({ id: 'a', kind: 'short_text', is_name: true })?.is_name).toBe(true);
  });

  it('is ready only when it is on and has a question that is on', () => {
    const base: SurveyConfig = { settings: DEFAULT_SURVEY_SETTINGS, questions: [q('rating')] };
    expect(surveyReady(base)).toBe(true);
    expect(surveyReady(null)).toBe(false);
    expect(surveyReady({ ...base, settings: { ...DEFAULT_SURVEY_SETTINGS, is_enabled: false } })).toBe(false);
    expect(surveyReady({ ...base, questions: [] })).toBe(false);
    expect(surveyReady({ ...base, questions: [q('rating', { is_active: false })] })).toBe(false);
    expect(surveyReady({ ...base, questions: [q('rating', { label: '  ' })] })).toBe(false);
  });
});

describe('what the owner writes', () => {
  it('asks for the question text and, for a choice, two different filled options', () => {
    expect(validateQuestion(q('rating', { label: '' }))).toEqual(['اكتب نص السؤال']);
    expect(validateQuestion(q('single', { options: ['أ'] }))).toContain('ضيف اختيارين على الأقل');
    expect(validateQuestion(q('single', { options: ['أ', ''] }))).toContain('فيه اختيار فاضي. اكتبه أو شيله');
    expect(validateQuestion(q('multi', { options: ['أ', ' أ '] }))).toContain('فيه اختيارين مكتوبين زي بعض');
    expect(validateQuestion(q('single', { options: ['أ', 'ب'] }))).toEqual([]);
  });

  it('does not nag about a question that is switched off', () => {
    expect(validateQuestion(q('single', { options: [], label: '', is_active: false }))).toEqual([]);
  });

  it('checks the window texts', () => {
    expect(validateSettings(DEFAULT_SURVEY_SETTINGS)).toEqual([]);
    expect(validateSettings({ ...DEFAULT_SURVEY_SETTINGS, title: ' ', submit_label: '' })).toEqual(['عنوان النافذة مطلوب', 'نص زرار الإرسال مطلوب']);
    expect(validateSettings({ ...DEFAULT_SURVEY_SETTINGS, thanks_body: 'x'.repeat(LIMITS.thanksBody + 1) })).toHaveLength(1);
  });

  it('saves a question tidy: trimmed, no empty options, none for a non-choice, the name only on a short text', () => {
    expect(questionToRow(q('single', { options: [' أ ', '', 'ب'], label: ' أي فرع؟ ', is_name: true }), 3)).toEqual({
      id: 'q-single', sort_order: 3, kind: 'single', label: 'أي فرع؟', help: '', is_required: false, is_active: true, options: ['أ', 'ب'], is_name: false,
    });
    expect(questionToRow(q('rating', { options: ['x', 'y'] }), 0).options).toEqual([]);
    expect(questionToRow(q('short_text', { is_name: true }), 0).is_name).toBe(true);
    expect(settingsToRow({ ...DEFAULT_SURVEY_SETTINGS, title: '  قيّم  ' }).title).toBe('قيّم');
  });
});

describe('reading an answer', () => {
  it('takes stars from 1 to 5 only', () => {
    const r = q('rating');
    expect(readAnswer(r, 4)).toBe(4);
    expect(readAnswer(r, '5')).toBe(5);
    for (const bad of [0, 6, 2.5, 'x', null, undefined, [], '']) expect(readAnswer(r, bad)).toBeNull();
  });

  it('takes a single choice only if it is one of the options', () => {
    const s = q('single');
    expect(readAnswer(s, ' ب ')).toBe('ب');
    expect(readAnswer(s, 'د')).toBeNull();
    expect(readAnswer(s, ['أ'])).toBeNull();
  });

  it('takes the options of a multiple choice that exist, once each and in the order they were written', () => {
    const m = q('multi');
    expect(readAnswer(m, ['ج', 'أ', 'ج', 'د'])).toEqual(['أ', 'ج']);
    expect(readAnswer(m, ['د'])).toBeNull();
    expect(readAnswer(m, 'أ')).toBeNull();
  });

  it('cleans texts: control characters out, a long text keeps its lines, both are cut at their limit', () => {
    expect(readAnswer(q('short_text'), '  فارس \u0000\u0007  سعيد\nx ')).toBe('فارس سعيد x');
    expect(readAnswer(q('short_text'), '   ')).toBeNull();
    expect(readAnswer(q('short_text'), 'ا'.repeat(500))).toHaveLength(LIMITS.shortText);
    expect(readAnswer(q('long_text'), 'سطر 1 \n\n\n\n سطر 2')).toBe('سطر 1\n\nسطر 2');
    expect(readAnswer(q('long_text'), 'ا'.repeat(5000))).toHaveLength(LIMITS.longText);
    expect(cleanText(null, 10)).toBe('');
  });
});

describe('what stops the customer from sending', () => {
  const questions = [q('rating', { id: 'r', is_required: true }), q('single', { id: 's', is_required: true }), q('short_text', { id: 't' }), q('long_text', { id: 'l', is_required: true, is_active: false })];

  it('lists the required questions that are on and not answered', () => {
    expect(Object.keys(missingRequired(questions, {}))).toEqual(['r', 's']);
    expect(Object.keys(missingRequired(questions, { r: 3 }))).toEqual(['s']);
    expect(missingRequired(questions, { r: 3, s: 'ب' })).toEqual({});
  });

  it('counts a value that is not an allowed answer as not answered', () => {
    expect(Object.keys(missingRequired(questions, { r: 9, s: 'zzz' }))).toEqual(['r', 's']);
  });

  it('sends only what was answered, for the questions that are on', () => {
    expect(answersToPayload(questions, { r: 4, s: 'أ', t: '   ', l: 'مخفي' })).toEqual([{ q: 'r', value: 4 }, { q: 's', value: 'أ' }]);
  });
});

describe('cleanSubmission (what the server stores)', () => {
  const questions = [
    q('single', { id: 'branch', label: 'أي فرع زرته؟', sort_order: 1, is_required: true }),
    q('rating', { id: 'stars', label: 'تقييم الاستقبال', sort_order: 2 }),
    q('short_text', { id: 'name', label: 'اسمك', sort_order: 0, is_name: true }),
    q('multi', { id: 'issues', label: 'المشاكل', sort_order: 3 }),
    q('long_text', { id: 'old', label: 'قديم', sort_order: 4, is_active: false }),
  ];

  it('keeps the wording of each question as it was asked, in the survey order, and marks the name', () => {
    const r = cleanSubmission(questions, [
      { q: 'stars', value: 5 }, { q: 'branch', value: 'أ' }, { q: 'name', value: ' منى ' }, { q: 'issues', value: ['ب', 'ج'] },
    ]);
    expect(r).toEqual({
      ok: true,
      answers: [
        { q: 'name', kind: 'short_text', label: 'اسمك', value: 'منى', is_name: true },
        { q: 'branch', kind: 'single', label: 'أي فرع زرته؟', value: 'أ' },
        { q: 'stars', kind: 'rating', label: 'تقييم الاستقبال', value: 5 },
        { q: 'issues', kind: 'multi', label: 'المشاكل', value: ['ب', 'ج'] },
      ],
    });
  });

  it('leaves out optional questions that were not answered, and questions that are off or unknown', () => {
    const r = cleanSubmission(questions, [{ q: 'branch', value: 'ب' }, { q: 'old', value: 'x' }, { q: 'ghost', value: 'x' }]);
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.answers.map((a) => a.q)).toEqual(['branch']);
  });

  it('refuses a missing required answer, naming the question', () => {
    expect(cleanSubmission(questions, [{ q: 'stars', value: 3 }])).toEqual({ ok: false, error: 'السؤال «أي فرع زرته؟» مطلوب.' });
    expect(cleanSubmission(questions, [{ q: 'branch', value: 'مش موجود' }])).toMatchObject({ ok: false });
  });

  it('refuses a submission with nothing in it, and a body that is not a list of answers', () => {
    expect(cleanSubmission([q('rating')], [])).toEqual({ ok: false, error: 'جاوب على سؤال واحد على الأقل.' });
    expect(cleanSubmission([q('rating')], 'x')).toMatchObject({ ok: false });
    expect(cleanSubmission([q('rating')], [null])).toMatchObject({ ok: false });
    expect(cleanSubmission([q('rating')], Array.from({ length: LIMITS.questions + 1 }, () => ({ q: 'q-rating', value: 1 })))).toMatchObject({ ok: false });
  });

  it('a name sent by a script cannot be passed off on a question that does not hold the name', () => {
    const r = cleanSubmission(questions, [{ q: 'branch', value: 'أ', is_name: true }]);
    expect(r.ok && r.answers[0]).not.toHaveProperty('is_name');
  });
});

describe('reading the responses', () => {
  const raw = (answers: unknown[], id = 'r1') => ({ id, created_at: '2027-01-10T10:00:00Z', is_read: false, answers });

  it('drops answers it cannot read and finds the name', () => {
    const r = resolveResponse(raw([
      { q: 'n', kind: 'short_text', label: 'اسمك', value: ' منى ', is_name: true },
      { q: 'x', kind: 'rating', label: 'x', value: { bad: true } },
      { q: 'y', kind: 'nope', label: 'x', value: 1 },
      { q: 's', kind: 'rating', label: 'تقييم', value: 4 },
    ]));
    expect(r?.answers.map((a) => a.q)).toEqual(['n', 's']);
    expect(responseName(r!)).toBe('منى');
    expect(responseName(resolveResponse(raw([{ q: 's', kind: 'rating', label: 't', value: 4 }]))!)).toBeNull();
    expect(resolveResponse({ id: 1 })).toBeNull();
  });

  it('writes an answer as a line', () => {
    expect(answerText({ q: 'a', kind: 'rating', label: 'x', value: 4 })).toBe('4 من 5');
    expect(answerText({ q: 'a', kind: 'multi', label: 'x', value: ['أ', 'ب'] })).toBe('أ، ب');
    expect(answerText({ q: 'a', kind: 'single', label: 'x', value: 'أ' })).toBe('أ');
  });

  it('summarises stars and choices from what was stored, newest wording first, in the survey order', () => {
    const mk = (id: string, at: string, answers: SurveyResponse['answers']): SurveyResponse => ({ id, created_at: at, is_read: false, answers });
    const responses = [
      mk('1', '2027-01-01T00:00:00Z', [{ q: 'stars', kind: 'rating', label: 'الاستقبال', value: 5 }, { q: 'branch', kind: 'single', label: 'الفرع', value: 'أ' }]),
      mk('2', '2027-01-02T00:00:00Z', [{ q: 'stars', kind: 'rating', label: 'تقييم الاستقبال', value: 4 }, { q: 'branch', kind: 'single', label: 'الفرع', value: 'ب' }, { q: 'name', kind: 'short_text', label: 'اسمك', value: 'x' }]),
      mk('3', '2027-01-03T00:00:00Z', [{ q: 'stars', kind: 'rating', label: 'تقييم الاستقبال', value: 4 }, { q: 'branch', kind: 'single', label: 'الفرع', value: 'ب' }, { q: 'issues', kind: 'multi', label: 'المشاكل', value: ['x', 'y'] }]),
    ];
    const s = summarizeResponses(responses, ['branch', 'stars']);
    expect(s.map((x) => x.q)).toEqual(['branch', 'stars', 'issues']);
    const stars = s.find((x) => x.q === 'stars')!;
    expect(stars).toMatchObject({ label: 'تقييم الاستقبال', answered: 3, rating: { mean: 4.3, counts: [0, 0, 0, 2, 1] } });
    expect(s.find((x) => x.q === 'branch')!.choices).toEqual([{ label: 'ب', count: 2 }, { label: 'أ', count: 1 }]);
    expect(s.find((x) => x.q === 'issues')!.choices).toEqual([{ label: 'x', count: 1 }, { label: 'y', count: 1 }]);
    expect(s.some((x) => x.q === 'name')).toBe(false);
  });
});
