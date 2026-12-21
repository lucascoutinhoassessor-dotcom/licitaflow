import assert from "node:assert/strict";
import { test } from "node:test";
import { criarControlePreferenciasIA } from "../server/iaPreferenciasCandidata.mjs";
const org = "11111111-1111-1111-1111-111111111111";
const org2 = "22222222-2222-2222-2222-222222222222";
const co = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const co2 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const scope = { organization: org, company: co, destination: "agentes", feature: "leitor" };
const read = { operation: "read", scope };
const stage = { operation: "stage", scope, expectedRevision: 0, alternatives: [{ provider: "openai", model: "texto-local" }] };
function fixture() {
  const records = new Map(), stats = { reads: 0, writes: 0, metadata: 0 };
  const store = {
    async read(key) { stats.reads++; return structuredClone(records.get(key)); },
    async compareAndSet(key, revision, next) {
      if ((records.get(key)?.revision ?? 0) !== revision) return false;
      stats.writes++; records.set(key, structuredClone(next)); return true;
    },
  };
  const config = {
    verifyMaster: async (jwt) => jwt === "master-fixture",
    companyBelongsToOrg: async (o, c) => [[org, co], [org, co2]].some(([a, b]) => o === a && c === b),
    credentialMetadata: async ({ destination }, provider) => {
      stats.metadata++;
      return { destination, provider, legacyPrimary: provider === "google",
        registered: destination === "agentes" && ["openai", "google"].includes(provider), allowedModels: ["texto-local"],
        secretSentinel: "should-never-leave-metadata-adapter" };
    },
    store,
  };
  const open = (req, auth = "master-fixture") => criarControlePreferenciasIA(config)(req, auth);
  return { open, records, stats, config };
}
test("Master authority before reads, saves, or metadata", async () => {
  const f = fixture(); assert.equal((await f.open(stage, { role: "master" })).status, 403);
  assert.deepEqual(f.stats, { reads: 0, writes: 0, metadata: 0 });
});
test("stage persists only refs, reopens, and restores without deletion or activation", async () => {
  const f = fixture();
  assert.equal((await f.open(read)).preference.effectiveMode, "legacy");
  assert.equal((await f.open(stage)).status, 200);
  assert.deepEqual((await f.open(read)).preference,
    { revision: 1, staged: true, alternatives: stage.alternatives, effectiveMode: "legacy" });
  const restored = await f.open({ operation: "restore_legacy", scope, expectedRevision: 1 });
  assert.deepEqual(restored.preference, { revision: 2, staged: false, alternatives: stage.alternatives, effectiveMode: "legacy" });
  assert.equal((await f.open(read)).preference.staged, false);
  assert.ok(!JSON.stringify([...f.records]).includes("secretSentinel"));
});
test("cross-organization companies rejected; functions, destination and companies don't share data", async () => {
  const f = fixture(); await f.open(stage);
  assert.equal((await f.open({ ...read, scope: { ...scope, organization: org2 } })).status, 404);
  for (const patch of [{ company: co2 }, { feature: "fornecedores" }, { destination: "assistente", feature: "assistente" }]) {
    assert.equal((await f.open({ ...read, scope: { ...scope, ...patch } })).preference.revision, 0);
  }
});
test("rejects activation, client-supplied credentials/url, queue and replacing legacy primary", async () => {
  const f = fixture();
  for (const input of [{ ...stage, operation: "activate" }, { ...stage, active: true },
    { ...stage, alternatives: [{ ...stage.alternatives[0], chave: "never-accept" }] },
    { ...stage, alternatives: [{ ...stage.alternatives[0], url: "https://example.test" }] },
    { ...stage, alternatives: [{ provider: "fila", model: "texto-local" }] }]) {
    assert.equal((await f.open(input)).status, 400);
  }
  assert.equal((await f.open({ ...stage, alternatives: [{ provider: "google", model: "texto-local" }] })).status, 422);
  assert.equal((await f.open({ ...stage, alternatives: [{ provider: "openai", model: "not-approved" }] })).status, 422);
  assert.equal((await f.open({ ...stage, scope: { ...scope, destination: "assistente", feature: "assistente" } })).status, 422);
  f.config.credentialMetadata = async () => ({ registered: true, destination: "assistente", provider: "openai", legacyPrimary: false, allowedModels: ["texto-local"] });
  assert.equal((await f.open(stage)).status, 422);
  assert.equal(f.stats.writes, 0);
});
test("two editors cannot overwrite the same revision", async () => {
  const f = fixture();
  assert.deepEqual((await Promise.all([f.open(stage), f.open(stage)])).map((x) => x.status).sort(), [200, 409]);
  assert.equal(f.stats.writes, 1);
});
test("storage unavailable fails without persistence or success", async () => {
  const f = fixture();
  f.config.store.compareAndSet = async () => { throw new Error("private connection details"); };
  assert.deepEqual(await f.open(stage), { status: 503 });
});
