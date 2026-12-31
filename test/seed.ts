// Seed a provider + API key for e2e. Usage: bun test/seed.ts <db> [providerId]
import { Database } from "bun:sqlite";
const db = new Database(process.argv[2] ?? "data/bloodrouter.db");
const now = new Date().toISOString();
db.exec("PRAGMA busy_timeout=5000");
const pid = process.argv[3] ?? "prov-mock";
db.query(`INSERT INTO providers (id,name,base_url,api_key,dialect,auth_header,models,extra_headers,proxy_url,priority,is_active,kind,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET base_url=excluded.base_url, api_key=excluded.api_key, models=excluded.models, is_active=excluded.is_active`)
  .run(pid, "Mock", "http://127.0.0.1:9091", "sk-upstream-secret", "openai", "bearer", JSON.stringify(["mock-1", "mock-slow"]), "{}", "", 10, 1, "llm", now, now);
db.query(`INSERT INTO providers (id,name,base_url,api_key,dialect,auth_header,models,extra_headers,proxy_url,priority,is_active,kind,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET base_url=excluded.base_url, api_key=excluded.api_key, models=excluded.models, is_active=excluded.is_active`)
  .run("prov-claude", "ClaudeMock", "http://127.0.0.1:9091", "sk-ant-upstream", "anthropic", "x-api-key", JSON.stringify(["mock-claude"]), "{}", "", 5, 1, "llm", now, now);
db.query(`INSERT INTO providers (id,name,base_url,api_key,dialect,auth_header,models,extra_headers,proxy_url,priority,is_active,kind,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET models=excluded.models, is_active=excluded.is_active`)
  .run("prov-fail", "MockFail", "http://127.0.0.1:9091", "sk-upstream-secret", "openai", "bearer", JSON.stringify(["mock-fail"]), "{}", "", 1, 1, "llm", now, now);
db.query(`INSERT INTO combos (id,name,kind,models,context_length,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET models=excluded.models`)
  .run("combo-1", "mock-combo", "fallback", JSON.stringify([{ providerId: "prov-fail", model: "mock-fail" }, { providerId: "prov-claude", model: "mock-claude" }]), 0, now, now);
db.query(`INSERT INTO api_keys (id,key,name,acl,is_active,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET key=excluded.key`)
  .run("key-test", "br-test123", "test", "{}", 1, now);
console.log("seeded", pid, "br-test123");
