// TEST ONLY: validate a rule patch against the current rules without saving it. Body: { patch: { ... } }
import { json, fail, isTest, readJson } from '@/lib/http';
import { applyPatch } from '@/lib/rules';
import { currentRules } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  if (!isTest(req)) return fail(401, 'unauthorized');
  const { body, error } = await readJson(req);
  if (error) return fail(400, error);
  if (!body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch)) return fail(400, 'patch must be an object of rule: value');
  const { rules } = await currentRules();
  const r = applyPatch(rules, body.patch);
  const why = r.refused.length ? r.refused.map((x) => x.why).join('; ') : undefined;
  return json({ ok: r.refused.length === 0, error: why, applied: r.applied, refused: r.refused }, r.refused.length && !Object.keys(r.applied).length ? 422 : 200);
}
