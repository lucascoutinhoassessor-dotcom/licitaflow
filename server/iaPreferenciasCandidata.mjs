// Candidate control-plane contract. No production adapter, endpoint or caller.
const functions = new Map([
  ["agentes", new Set(["leitor", "juridico", "fornecedores", "cotador"])],
  ["assistente", new Set(["assistente"])],
]);
const providers = new Set(["google", "anthropic", "openai"]);
const modelId = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const exact = (value, fields) => !!value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
const revision = (n) => Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER;

function parseScope(scope) {
  if (!exact(scope, ["organization", "company", "destination", "feature"])
    || typeof scope.organization !== "string" || typeof scope.company !== "string"
    || !uuid.test(scope.organization) || !uuid.test(scope.company)
    || !functions.get(scope.destination)?.has(scope.feature)) return null;
  return { organization: scope.organization, company: scope.company, destination: scope.destination, feature: scope.feature };
}
function parseRefs(refs) {
  if (!Array.isArray(refs) || refs.length > 3) return null;
  const valid = refs.every((ref) => exact(ref, ["provider", "model"]) && providers.has(ref.provider)
    && typeof ref.model === "string" && modelId.test(ref.model));
  if (!valid || new Set(refs.map((ref) => ref.provider)).size !== refs.length) return null;
  return refs.map(({ provider, model }) => ({ provider, model }));
}

export function criarControlePreferenciasIA({ verifyMaster, companyBelongsToOrg, credentialMetadata, store } = {}) {
  // verifyMaster must verify the caller JWT server-side, not an asserted role.
  // store must perform a linearizable compare-and-set, and scope all operations by
  // organization/company/destination/feature. It stores only metadata, never credentials.
  return async function controlar(request, authContext) {
    try {
      if (await verifyMaster(authContext) !== true) return { status: 403 };
      const op = request?.operation;
      const fields = op === "read" ? ["operation", "scope"]
        : op === "stage" ? ["operation", "scope", "expectedRevision", "alternatives"]
          : op === "restore_legacy" ? ["operation", "scope", "expectedRevision"] : [];
      if (fields.length === 0 || !exact(request, fields)) return { status: 400 };
      const scope = parseScope(request.scope);
      if (!scope || (op !== "read" && !revision(request.expectedRevision))) return { status: 400 };
      if (await companyBelongsToOrg(scope.organization, scope.company) !== true) return { status: 404 };
      const scopeKey = JSON.stringify([scope.organization, scope.company, scope.destination, scope.feature]);
      const saved = await store.read(scopeKey);
      const previous = saved ?? { revision: 0, staged: false, alternatives: [] };
      const previousRefs = parseRefs(previous.alternatives);
      if (!previousRefs || !revision(previous.revision) || typeof previous.staged !== "boolean") return { status: 503 };
      const current = { revision: previous.revision, staged: previous.staged, alternatives: previousRefs, effectiveMode: "legacy" };
      if (op === "read") return { status: 200, preference: current };
      if (request.expectedRevision !== current.revision) return { status: 409 };
      let alternatives = current.alternatives;
      if (op === "stage") {
        alternatives = parseRefs(request.alternatives);
        if (!alternatives || !alternatives.length) return { status: 400 };
        // Metadata only. The adapter must query the appropriate destination's
        // registry by reference; never read, decrypt, write, or copy credentials.
        for (const ref of alternatives) {
          const metadata = await credentialMetadata(scope, ref.provider);
          if (metadata?.registered !== true || metadata?.destination !== scope.destination
            || metadata?.provider !== ref.provider || metadata?.legacyPrimary !== false
            || !Array.isArray(metadata?.allowedModels) || !metadata.allowedModels.includes(ref.model)) return { status: 422 };
        }
      }
      // Non-destructive restoration preserves staged alternatives but not as an active policy.
      // Even staging has no effect on a real invocation in this candidate.
      const next = { revision: current.revision + 1, staged: op === "stage", alternatives };
      if (await store.compareAndSet(scopeKey, current.revision, next) !== true) return { status: 409 };
      return { status: 200, preference: { ...next, effectiveMode: "legacy" } };
    } catch {
      return { status: 503 };
    }
  };
}
