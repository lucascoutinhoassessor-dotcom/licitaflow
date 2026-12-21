// Pure policy, not a provider transport, authorization gate or quota reservation.
const CAPS = new Set(["texto", "ocr", "pesquisa"]);
const retryable = new Set([429, 503]);
const id = (x) => typeof x === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(x);
const clock = (x) => Number.isSafeInteger(x) && x >= 0;
const deny = (reason) => ({ kind: "blocked", reason });
const select = (route) => ({ kind: "candidate", ref: route.ref, model: route.model, provider: route.provider });

export function resolverPrioridadeIA(input = {}) {
  const { request, policy, routes, attempt, nowMs } = input;
  if (request?.operation === "db_only") return { kind: "no_ai" };
  if (policy?.enabled !== true) return { kind: "legacy" };
  if (!request || request.operation !== "generation" || !["agentes", "assistente"].includes(request.destination)
    || !id(request.org) || !id(request.company) || !id(request.module) || !id(request.plan)
    || !id(request.capability) || !clock(nowMs) || !CAPS.has(request.capability)) return deny("context_unknown");
  const { scope, access, limits } = policy;
  const keys = ["org", "company", "module", "plan", "destination"];
  if (!keys.every((k) => scope?.[k] === request[k])
    || access?.module !== true || access?.plan !== true || access?.company !== true) return deny("denied");
  if (!clock(limits?.remainingCalls) || limits.remainingCalls < 1
    || !clock(limits?.remainingTokens) || !clock(request.maxTokens) || request.maxTokens < 1
    || request.maxTokens > limits.remainingTokens) return deny("limit");
  if (!Array.isArray(routes) || routes.length > 16) return deny("config");
  const match = ({ ref, model } = {}) => routes.filter((r) =>
    r?.ref === ref && r?.model === model && r.destination === request.destination
    && (r.owner === "platform" || (r.owner === "company" && r.org === request.org && r.company === request.company)));
  const lookup = (entry) => {
    if (!entry || !id(entry.ref) || !id(entry.model)) return null;
    const found = match(entry);
    if (found.length !== 1) return null;
    const r = found[0];
    if (!id(r.provider) || !id(r.quotaGroup) || r.saved !== true || r.authorized !== true
      || r.modelAvailable !== true || r.costVerifiedZero !== true || !clock(r.verifiedUntilMs)
      || r.verifiedUntilMs <= nowMs || !Array.isArray(r.verifiedCapabilities)
      || !r.verifiedCapabilities.includes(request.capability) || r.dataAllowed !== true
      || !clock(r.cooldownUntilMs)) return null;
    return r;
  };
  const withinQuota = (route) => clock(route.remainingCalls) && route.remainingCalls > 0
    && clock(route.remainingTokens) && route.remainingTokens >= request.maxTokens;
  const primary = lookup(policy.primary);
  if (!primary) return deny("primary_unverified_or_limit");
  if (attempt !== undefined) {
    // An HTTP code alone is not proof the provider did not execute or charge.
    if (attempt?.ref !== primary.ref || attempt?.model !== primary.model || attempt?.provider !== primary.provider
      || attempt?.priorAttempts !== 1 || !retryable.has(attempt?.httpStatus)
      || attempt?.rejectedBeforeExecution !== true || attempt?.chargeExcluded !== true) return deny("retry_unsafe");
  } else if (primary.cooldownUntilMs <= nowMs) {
    return withinQuota(primary) ? select(primary) : deny("primary_limit");
  } else if (primary.cooldownFromSafeRejection !== true || !retryable.has(primary.cooldownStatus)) {
    return deny("cooldown_unverified");
  }
  if (!Array.isArray(policy.fallback) || policy.fallback.length > 8) return deny("fallback_unavailable");
  for (const entry of policy.fallback) {
    if (entry?.explicit !== true) continue;
    const next = lookup(entry);
    if (!next || !withinQuota(next) || next.cooldownUntilMs > nowMs || next.ref === primary.ref) continue;
    // Project-wide saturation or service incident: do not hammer the same quota/service.
    if (next.quotaGroup === primary.quotaGroup) continue;
    if ((attempt?.httpStatus ?? primary.cooldownStatus) === 503 && next.provider === primary.provider) continue;
    return select(next);
  }
  return deny("fallback_unavailable");
}
