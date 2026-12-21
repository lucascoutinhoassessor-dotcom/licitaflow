import assert from "node:assert/strict";
import { test } from "node:test";
import { resolverPrioridadeIA as decide } from "../server/iaPrioridadePolitica.mjs";

function fixture() {
  const scope = { org: "org-1", company: "co-1", module: "leitor", plan: "plano-1", destination: "agentes" };
  const p = { ref: "saved-g", model: "gemini-teste", provider: "google", quotaGroup: "g-projeto", destination: "agentes",
    owner: "platform", saved: true, authorized: true, modelAvailable: true, costVerifiedZero: true, verifiedUntilMs: 999,
    verifiedCapabilities: ["texto", "ocr", "pesquisa"], dataAllowed: true, cooldownUntilMs: 0, remainingTokens: 900, remainingCalls: 3 };
  const alt = { ...p, ref: "saved-alt", model: "modelo-teste", provider: "outro", quotaGroup: "projeto-distinto",
    verifiedCapabilities: ["texto"] };
  return { nowMs: 100, request: { ...scope, operation: "generation", capability: "texto", maxTokens: 500 },
    policy: { enabled: true, scope, access: { module: true, plan: true, company: true }, limits: { remainingCalls: 3, remainingTokens: 900 },
      primary: { ref: p.ref, model: p.model }, fallback: [{ explicit: true, ref: alt.ref, model: alt.model }] },
    routes: [p, alt] };
}

const tr = (s) => ({ ref: "saved-g", model: "gemini-teste", provider: "google", priorAttempts: 1,
  httpStatus: s, rejectedBeforeExecution: true, chargeExcluded: true });
const check = (i, kind, ref) => {
  const result = decide(i); assert.equal(result.kind, kind); assert.equal(result.ref, ref);
};
test("default OFF preserves legacy; DB-only never chooses a model", () => {
  assert.deepEqual(decide(), { kind: "legacy" });
  for (const enabled of [false, true, undefined]) {
    const i = fixture(); i.policy.enabled = enabled;
    i.request.operation = "db_only"; check(i, "no_ai");
  }
});
test("one saved key works without alternatives; configuration cannot mutate routes", () => {
  const i = fixture(); i.routes = [Object.freeze(i.routes[0])]; Object.freeze(i.routes);
  const before = structuredClone(i);
  check(i, "candidate", "saved-g"); assert.deepEqual(i, before);
  i.attempt = tr(429); check(i, "blocked");
});
test("429 and 503 choose only explicit and safe eligible fallback", () => {
  for (const status of [429, 503]) {
    const i = fixture(); i.attempt = tr(status); i.routes[0].remainingCalls = 0;
    check(i, "candidate", "saved-alt");
    i.policy.fallback[0].explicit = false; check(i, "blocked");
  }
});
test("never retries 400/401/403/500, network ambiguous or charge not excluded", () => {
  for (const patch of [{ httpStatus: 400 }, { httpStatus: 401 }, { httpStatus: 403 }, { httpStatus: 500 }, { httpStatus: undefined },
    { chargeExcluded: false }, { rejectedBeforeExecution: false }, { priorAttempts: 2 }, { provider: "outro" }]) {
    const i = fixture(); i.attempt = { ...tr(503), ...patch }; check(i, "blocked");
  }
});
test("opens no cross-org/company/tenant/plan surface; preserves Assistente vs Agentes", () => {
  for (const field of ["org", "company", "plan", "module", "destination"]) {
    const i = fixture(); i.request[field] = "assistente"; check(i, "blocked");
  }
  for (const fields of [{ destination: "assistente" }, { owner: "company", org: "wrong", company: "co-1" },
    { owner: "company", org: "org-1", company: "wrong" }]) {
    const i = fixture(); i.attempt = tr(429); Object.assign(i.routes[1], fields); check(i, "blocked");
  }
});
test("plan, request and candidate token/call limits fail closed", () => {
  for (const patch of [{ remainingCalls: 0 }, { remainingTokens: 499 }, { remainingCalls: undefined }]) {
    const i = fixture(); Object.assign(i.policy.limits, patch); check(i, "blocked");
    const j = fixture(); j.attempt = tr(503); Object.assign(j.routes[1], patch); check(j, "blocked");
  }
  const i = fixture(); i.policy.access.plan = false; check(i, "blocked");
});
test("OCR and search never downgrade to text, require explicit capability", () => {
  for (const capability of ["ocr", "pesquisa"]) {
    const i = fixture(); i.request.capability = capability; check(i, "candidate", "saved-g");
    i.attempt = tr(503); check(i, "blocked");
    i.routes[1].verifiedCapabilities = [capability]; check(i, "candidate", "saved-alt");
  }
});
test("does not infer price/capability/availability/authorization/data consent or use expired attestations", () => {
  for (const patch of [{ costVerifiedZero: undefined }, { modelAvailable: false }, { dataAllowed: null },
    { verifiedCapabilities: undefined }, { authorized: undefined }, { verifiedUntilMs: 100 }, { saved: false }]) {
    const i = fixture(); i.attempt = tr(429); Object.assign(i.routes[1], patch); check(i, "blocked");
  }
  const i = fixture(); i.policy.primary.model = "fantasma"; check(i, "blocked");
});
test("429 avoids same provider quota project; 503 avoids same provider", () => {
  const i = fixture(); i.attempt = tr(429); i.routes[1].quotaGroup = i.routes[0].quotaGroup; check(i, "blocked");
  i.routes[1].quotaGroup = "distinct"; i.routes[1].provider = "google"; check(i, "candidate", "saved-alt");
  i.attempt = tr(503); check(i, "blocked");
});
test("known bounded cooldown keeps primary unchanged and resumes when expired", () => {
  const i = fixture(); Object.assign(i.routes[0], { cooldownUntilMs: 200, cooldownFromSafeRejection: true, cooldownStatus: 503 });
  check(i, "candidate", "saved-alt");
  i.nowMs = 200; check(i, "candidate", "saved-g");
  i.nowMs = 199; i.routes[0].cooldownFromSafeRejection = false; check(i, "blocked");
});
test("duplicate eligible credential-model IDs are ambiguous", () => {
  const i = fixture(); i.routes.push({ ...i.routes[0] }); check(i, "blocked");
});
