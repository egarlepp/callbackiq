import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { stories } from "@/lib/db/schema";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

let runtime: AppRuntime;
vi.mock("@/lib/app/server", () => ({ appRuntime: () => runtime }));
const { POST } = await import("@/app/api/search/route");

const URL_ = "http://127.0.0.1:3000/api/search";
const post = (body: unknown, headers: Record<string, string> = { origin: "http://127.0.0.1:3000" }) =>
  POST(new Request(URL_, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("POST /api/search", () => {
  let tmp: { dir: string; cleanup: () => void };
  beforeEach(async () => {
    tmp = makeTempDir();
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    runtime.require().database.db.insert(stories).values({ title: "Orbit launch", situation: "s", task: "t", action: "a", result: "r" }).run();
  });
  afterEach(() => {
    runtime.lock();
    tmp.cleanup();
  });

  it("answers with results that must not be stored", async () => {
    const res = await post({ q: "orbit" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ total: 1, groups: [{ group: "stories", total: 1 }] });
  });

  it("refuses another site", async () => {
    expect((await post({ q: "orbit" }, { origin: "https://elsewhere.example" })).status).toBe(403);
  });

  it("refuses while locked", async () => {
    runtime.lock();
    expect((await post({ q: "orbit" })).status).toBe(401);
  });

  it("refuses a request it can't read", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ q: 5 })).status).toBe(400);
    expect((await post({ q: "orbit", group: "nope" })).status).toBe(400);
  });
});
