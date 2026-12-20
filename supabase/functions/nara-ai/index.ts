// Nara · nara-ai Edge Function
// The only place Nara talks to Claude. The app sends the signed-in user's access token; this
// function checks who they are and whether they have Nara Plus, counts their uses, then calls
// the Claude API with the key that lives only in Supabase's secrets.
//
//   POST {mode: "analysis", profile, text, images: [{data, media_type}]}  → {report}
//   POST {mode: "chat", profile, messages: [{role, text}]}                → {text}
//
// Free plan: one routine analysis, ever. Ask Nara chat needs Plus.
// Plus: fair-use caps per calendar month (below), so one account can't run up a huge bill.
//
// Secrets (Edge Functions → Secrets):
//   ANTHROPIC_API_KEY  required. From console.anthropic.com → API keys.
//   AI_MODEL           optional. Defaults to claude-opus-5-5. claude-sonnet-5-5 costs about half.
//   AI_TESTERS         optional. Comma-separated emails treated as Plus here, for testing.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
// Deploy with "Verify JWT" OFF: the function checks the user's token itself, and the browser's
// CORS preflight carries no token.
//
// Privacy: nothing sent here is stored by Nara. The app never sends skin-condition (health) data;
// people can mention it in their own words if they choose.
import Anthropic from 'npm:@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = Deno.env.get('AI_MODEL')?.trim() || 'claude-opus-5-5';
// Models that support the server-side refusal fallback ("default" routes by refusal category).
const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1'];
const LIMITS = { freeAnalyses: 1, plusAnalysesPerMonth: 30, plusChatPerMonth: 300 };
const TESTERS = (Deno.env.get('AI_TESTERS') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const apiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const claude = apiKey ? new Anthropic({ apiKey }) : null;
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
const fail = (status: number, error: string, message: string) => json({ error, message }, status);

/* ---------- Who is asking, and what may they do ---------- */
async function plusActive(userId: string, email: string) {
  if (TESTERS.includes(email.toLowerCase())) return true;
  const { data } = await db.from('subscriptions').select('active, expires_at').eq('user_id', userId).maybeSingle();
  return !!(data?.active && (!data.expires_at || new Date(data.expires_at) > new Date()));
}
const month = () => new Date().toISOString().slice(0, 7);
async function getCount(userId: string, kind: string, period: string) {
  const { data } = await db.from('ai_usage').select('count').eq('user_id', userId).eq('kind', kind).eq('period', period).maybeSingle();
  return data?.count ?? 0;
}
async function bump(userId: string, kind: string, period: string) {
  const n = (await getCount(userId, kind, period)) + 1;
  await db.from('ai_usage').upsert({ user_id: userId, kind, period, count: n, updated_at: new Date().toISOString() });
}

/* ---------- Input clean-up (never trust the client) ---------- */
const str = (v: unknown, max: number) => String(v ?? '').slice(0, max);
type Step = { name: string; product?: string };
function profileText(p: Record<string, unknown> = {}) {
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 12).map((x) => str(x, 120)) : []);
  type RStep = { name?: unknown; product?: unknown; how?: unknown; meta?: unknown };
  const steps = (v: unknown) => (Array.isArray(v) ? (v as RStep[]).slice(0, 12).map((s, i) =>
    `  ${i + 1}. ${str(s?.name, 40)}${s?.product ? `: ${str(s.product, 80)}` : ''}${s?.how ? `. How: ${str(s.how, 160)}` : ''}${s?.meta ? ` (${str(s.meta, 60)})` : ''}`) : []);
  const r = (p.routine ?? {}) as { am?: unknown; pm?: unknown };
  const c = (p.consistency ?? {}) as Record<string, unknown>;
  const n = (x: unknown) => Number(x) || 0;
  const tracked = n(c.tracked) || n(c.days) || 0;
  const consistency = tracked ? [
    `Consistency (from their check-ins over the ${tracked} day${tracked === 1 ? '' : 's'} they've used Nara, up to 30):`,
    `  Core routine done on ${n(c.done30 ?? c.done)} of ${tracked} days; ${c.done7 !== undefined ? `${n(c.done7)} of the last ${Math.min(7, tracked)} days` : ''}.`,
    c.amDays !== undefined ? `  Checked off any morning step on ${n(c.amDays)} days, any evening step on ${n(c.pmDays)} days.` : '',
    `  Current streak ${n(c.streak)} days${c.best !== undefined ? `, best ${n(c.best)}` : ''}.`,
    list(c.mostSkipped).length ? `  Least-followed steps: ${list(c.mostSkipped).join('; ')}.` : '',
    c.today ? `  Today: ${str(c.today, 80)}.` : '',
  ].filter(Boolean).join('\n') : 'Consistency: no check-ins yet.';
  return [
    `Skin type (from Nara's quiz): ${str(p.sensitivity ? p.type : (p.label || p.type || 'not known yet'), 60)}`,
    p.sensitivity ? `Sensitivity: ${str(p.sensitivity, 30)}` : '',
    `Skin concerns from the quiz: ${list(p.concerns).join(', ') || 'none stood out'}`,
    `Goals: ${list(p.goals).join(', ') || 'none given'}`,
    `The routine they follow in the app (${str(p.routineSource || "Nara's suggested routine", 100)}):`,
    `Morning:\n${steps(r.am).join('\n') || '  n/a'}`,
    `Evening:\n${steps(r.pm).join('\n') || '  n/a'}`,
    `Products they've added in the app: ${list(p.products).join('; ') || 'none'}`,
    `Habits from the quiz: ${list(p.habits).join('; ') || 'none noted'}`,
    consistency,
    analysisText(p.analysis),
  ].filter(Boolean).join('\n');
}

/* Their latest routine analysis from Nara (if any), so chat can refer back to it. */
function analysisText(v: unknown) {
  if (!v || typeof v !== 'object') return '';
  const a = v as Record<string, unknown>;
  const arr = (x: unknown, n: number, max: number) => (Array.isArray(x) ? x.slice(0, n).map((y) => str(y, max)) : []);
  const prods = Array.isArray(a.products) ? (a.products as Record<string, unknown>[]).slice(0, 12)
    .map((p) => `- ${str(p?.name, 80)} [${str(p?.when, 10)}] verdict: ${str(p?.verdict, 10)}. ${str(p?.note, 240)}`) : [];
  return [
    `\nTheir latest Nara routine analysis${a.date ? ` (${str(a.date, 10)})` : ''}: ${str(a.headline, 120)} (overall fit: ${str(a.fit, 10)})`,
    str(a.summary, 500),
    prods.length ? `Products reviewed:\n${prods.join('\n')}` : '',
    arr(a.conflicts, 6, 240).length ? `Conflicts flagged: ${arr(a.conflicts, 6, 240).join('; ')}` : '',
    arr(a.gaps, 6, 200).length ? `Gaps flagged: ${arr(a.gaps, 6, 200).join('; ')}` : '',
    arr(a.next_moves, 3, 240).length ? `Next moves suggested: ${arr(a.next_moves, 3, 240).join('; ')}` : '',
    'Refer to this analysis when relevant (e.g. "your analysis suggested..."). If they say they have changed products since, trust what they say now.',
  ].filter(Boolean).join('\n');
}

const VOICE = `You are Nara, the skin care guide inside the Nara app. Nara's voice is calm, precise and honest, like a knowledgeable friend who works in skincare: warm, never gushing, never shaming.

Rules:
- Be specific to this person's skin type, routine and products. Generic advice is a failure.
- Explain how things work when it helps (what an ingredient does, why an order matters), briefly.
- Cosmetic guidance only. You are not a doctor and do not diagnose. If something sounds like a medical problem (sudden rash, pain, bleeding, spreading or infected-looking spots, a changing mole, severe acne, eye symptoms) or a diagnosed condition, say kindly that a dermatologist or doctor should look at it.
- Never invent product facts. If you're not sure what a product contains, say what to check on the label.
- Patch-test advice for anything new; introduce one new product at a time.
- No brand promotion. Name products only when the person named them or asks for examples.`;

/* ---------- Routine analysis ---------- */
const PLAN_STEP = {
      type: 'object', additionalProperties: false,
      required: ['kind', 'name', 'product', 'how', 'wait', 'frequency', 'change'],
      properties: {
        kind: { type: 'string', enum: ['cleanse', 'tone', 'treat', 'serum', 'eye', 'moisturize', 'spf', 'other'] },
        name: { type: 'string', description: 'Short step name, e.g. "Cleanse", "Vitamin C serum", "Retinol".' },
        product: { type: 'string', description: 'Their product for this step. For a step they need but don\'t have, the product type in brackets, e.g. "[Broad-spectrum SPF 30+]".' },
        how: { type: 'string', description: 'How to apply it, one short sentence: amount and technique.' },
        wait: { type: 'string', description: 'How long to wait before the next step, e.g. "None", "1 minute", "Until dry, about 2 minutes".' },
        frequency: { type: 'string', description: 'e.g. "Daily", "2-3 nights a week", "Alternate nights".' },
        change: { type: 'string', enum: ['same', 'adjusted', 'new', 'moved'], description: 'same: as they do it now; adjusted: same product, used differently; new: a gap to fill; moved: different time of day or position.' },
  },
};

const ANALYSIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'summary', 'fit', 'products', 'conflicts', 'gaps', 'plan', 'next_moves'],
  properties: {
    headline: { type: 'string', description: 'One short sentence verdict, under 12 words.' },
    summary: { type: 'string', description: '2-3 sentences on how the routine works as a whole for their skin.' },
    fit: { type: 'string', enum: ['great', 'good', 'mixed', 'poor'] },
    products: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['name', 'role', 'when', 'verdict', 'note'],
        properties: {
          name: { type: 'string', description: 'Product as identified. Prefix with "Likely " if read from an unclear photo.' },
          role: { type: 'string', description: 'What it does in the routine, e.g. "Gentle cleanser" or "Niacinamide serum".' },
          when: { type: 'string', enum: ['AM', 'PM', 'AM & PM', 'Weekly', 'Unclear'] },
          verdict: { type: 'string', enum: ['keep', 'adjust', 'swap', 'drop'] },
          note: { type: 'string', description: 'One or two sentences: why, for their skin type, and any change to how they use it.' },
        },
      },
    },
    conflicts: {
      type: 'array', description: 'Ingredient clashes or overuse (e.g. retinoid with acids the same night, too many exfoliants). Empty if none.',
      items: { type: 'object', additionalProperties: false, required: ['between', 'issue', 'fix'],
        properties: { between: { type: 'string' }, issue: { type: 'string' }, fix: { type: 'string' } } },
    },
    gaps: {
      type: 'array', description: 'Missing steps that matter for them, e.g. no SPF. Empty if none.',
      items: { type: 'object', additionalProperties: false, required: ['step', 'why', 'look_for'],
        properties: { step: { type: 'string' }, why: { type: 'string' }, look_for: { type: 'string', description: 'A product type or key ingredient, not a brand.' } } },
    },
    plan: {
      type: 'object', additionalProperties: false, required: ['changes', 'am', 'pm'],
      description: 'The best version of their routine for their skin type: every recommended fix applied (drops removed, swaps replaced, conflicts resolved, gaps filled), in the right order, ready to follow.',
      properties: {
        changes: { type: 'string', description: 'One or two sentences on what you changed from what they do now, or that it already works as is.' },
        am: { type: 'array', items: PLAN_STEP, description: 'Morning steps in order.' },
        pm: { type: 'array', items: PLAN_STEP, description: 'Evening steps in order. Weekly or alternate-night items are steps with that frequency.' },
      },
    },
    next_moves: {
      type: 'array', description: 'Exactly three, most impactful first.',
      items: { type: 'object', additionalProperties: false, required: ['title', 'detail'],
        properties: { title: { type: 'string' }, detail: { type: 'string' } } },
    },
  },
};

const ANALYSIS_TASK = `Analyze this person's current skin care routine: the products they actually use, from their list and photos.
- Identify every product in the photos (read the labels; a photo may show several products). If a photo isn't a skincare product or is unreadable, mention it in the summary and move on.
- Judge each product for their skin type and goals, how they use it, and how it works with everything else.
- Flag real ingredient conflicts and overuse only, not theoretical ones.
- Point out missing steps that matter for them (SPF especially).
- Build their adjusted routine (plan): the best version of THEIR routine for their skin type, goals and the habits above. It replaces their routine in the app when they adopt it, so it must be complete and ready to follow:
  - Apply every fix you recommend: products with verdict "drop" are left out; for "swap", use the better product type in [brackets] instead; for "adjust", change how, when or how often it's used; resolve every conflict (move actives to different nights or times, reduce frequency).
  - Fill the gaps that matter, especially morning SPF, as a product type in [brackets].
  - Keep it realistic: no more steps than needed, new actives introduced slowly (say so in how/frequency), and the simplest routine that does the job.
  - Order: thinnest to thickest, actives on clean dry skin when that matters, SPF last in the morning.
  - For every step give how to apply it, how long to wait before the next step and how often, and mark what changed.
- Mark each product you'd drop with verdict "drop".
- Finish with exactly three next moves, most impactful first.
Keep every note short and plain-spoken. Write for someone reading on a phone.`;

/* ---------- Claude call ---------- */
async function ask(params: Record<string, unknown>) {
  const withFallback = FALLBACK_MODELS.includes(MODEL);
  // deno-lint-ignore no-explicit-any
  const req: any = { model: MODEL, ...params };
  if (withFallback) { req.betas = ['server-side-fallback-2026-07-01']; req.fallbacks = 'default'; }
  const res = await claude!.beta.messages.create(req);
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('refused'), { code: 'refused' });
  const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('').trim();
  console.log(`claude ${res.model} in=${res.usage.input_tokens} cache_read=${res.usage.cache_read_input_tokens ?? 0} out=${res.usage.output_tokens} stop=${res.stop_reason}`);
  return { text, stop: res.stop_reason };
}

/* A product the analysis says to drop must not stay in the routine the person adopts. */
function cleanPlan(report: Record<string, any>) {
  const norm = (x: unknown) => String(x ?? '').toLowerCase().replace(/^likely\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const dropped = new Set((report.products ?? []).filter((p: any) => p?.verdict === 'drop').map((p: any) => norm(p.name)).filter(Boolean));
  if (report.plan && dropped.size) {
    for (const slot of ['am', 'pm']) {
      if (Array.isArray(report.plan[slot])) report.plan[slot] = report.plan[slot].filter((st: any) => !dropped.has(norm(st?.product)));
    }
  }
  return report;
}

async function runAnalysis(body: Record<string, unknown>) {
  const text = str(body.text, 3000).trim();
  const imgs = (Array.isArray(body.images) ? body.images : []).slice(0, 4)
    .filter((i) => typeof i?.data === 'string' && i.data.length < 2_800_000 && /^image\/(jpeg|png|webp)$/.test(i?.media_type))
    .map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } }));
  if (!text && !imgs.length) return fail(400, 'empty', 'Add a photo or list at least one product.');
  const content = [
    ...imgs,
    { type: 'text', text: `About this person:\n${profileText(body.profile as Record<string, unknown>)}\n\nWhat they say they use:\n${text || '(see photos)'}\n\n${ANALYSIS_TASK}` },
  ];
  const { text: out, stop } = await ask({
    max_tokens: 9000,
    system: VOICE,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ANALYSIS_SCHEMA } },
    messages: [{ role: 'user', content }],
  });
  if (stop === 'max_tokens') throw new Error('The analysis ran long. Try with fewer products.');
  const report = JSON.parse(out);
  return cleanPlan(report);
}

async function runChat(body: Record<string, unknown>) {
  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-16)
    .map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: str(m?.text, 2000).trim() }))
    .filter((m) => m.content);
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return fail(400, 'empty', 'Type a question first.');
  const { text } = await ask({
    max_tokens: 1500,
    cache_control: { type: 'ephemeral' },
    system: [
      { type: 'text', text: `${VOICE}

You're chatting in the app's Ask Nara tab. Answer the question directly first, then the reason, in a few short paragraphs or a short list. Usually under 150 words; longer only if they ask for detail. Plain text: you may use "- " bullets and **bold** sparingly, never headings or tables. If they describe something they saw online, say honestly whether it fits their skin and routine, and exactly where it would go and how often. You know the routine they follow in the app and how consistently they check it off: use it when it helps (e.g. "you've done your evening steps on 9 of the last 30 days, so start there"), point to the specific step they skip most when it's relevant, and praise real progress plainly. Never guilt-trip, and don't bring up their numbers when they aren't relevant to the question.` },
      { type: 'text', text: `What you know about this person (from the app):\n${profileText(body.profile as Record<string, unknown>)}\n\nThe app does not share any skin condition they may have noted; if they mention one, take it into account.` },
    ],
    output_config: { effort: 'low' },
    messages: msgs,
  });
  return text;
}

/* ---------- Handler ---------- */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'method', 'POST only.');
  try {
    if (!claude) return fail(503, 'setup', 'Ask Nara is not set up yet: the ANTHROPIC_API_KEY secret is missing.');
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = token ? await db.auth.getUser(token) : { data: { user: null } };
    const user = auth?.user;
    if (!user) return fail(401, 'auth', 'Please log in again.');
    const body = await req.json().catch(() => ({}));
    const plus = await plusActive(user.id, user.email ?? '');

    if (body.mode === 'analysis') {
      if (plus) {
        if (await getCount(user.id, 'analysis', month()) >= LIMITS.plusAnalysesPerMonth) return fail(429, 'limit', "You've reached this month's analyses. They reset on the 1st.");
      } else if (await getCount(user.id, 'analysis', 'all') >= LIMITS.freeAnalyses) {
        return fail(402, 'limit', 'Out of routine analyses.');
      }
      const report = await runAnalysis(body);
      if (report instanceof Response) return report;
      await bump(user.id, 'analysis', 'all');
      await bump(user.id, 'analysis', month());
      return json({ report, plus });
    }

    if (body.mode === 'chat') {
      if (!plus) return fail(402, 'plus_required', 'Ask Nara is part of Nara Plus.');
      if (await getCount(user.id, 'chat', month()) >= LIMITS.plusChatPerMonth) return fail(429, 'limit', "You've reached this month's Ask Nara messages. They reset on the 1st.");
      const text = await runChat(body);
      if (text instanceof Response) return text;
      await bump(user.id, 'chat', month());
      return json({ text });
    }
    return fail(400, 'mode', 'Unknown request.');
  } catch (e) {
    if ((e as { code?: string }).code === 'refused') return fail(422, 'refused', "Nara can't help with that one. Try asking another way.");
    if (e instanceof Anthropic.AuthenticationError) { console.error('Anthropic key rejected'); return fail(503, 'setup', 'The ANTHROPIC_API_KEY secret is not valid.'); }
    if (e instanceof Anthropic.RateLimitError) return fail(503, 'busy', 'Nara is busy right now. Try again in a minute.');
    if (e instanceof Anthropic.APIError) { console.error('Claude API error', e.status, e.message); return fail(502, 'ai', 'Nara could not answer right now. Try again in a minute.'); }
    console.error('nara-ai crashed', e);
    return fail(500, 'crash', (e as Error).message || 'Something went wrong.');
  }
});
