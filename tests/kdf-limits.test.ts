import { describe, expect, it } from "vitest";
import { DEFAULT_KDF_COST, kdfParamsSchema } from "@/lib/vault/kdf";

const base = {
  algorithm: "argon2id" as const,
  parallelism: 4,
  salt: Buffer.from("0123456789abcdef").toString("base64"),
};

describe("kdf params are bounded so a restored keyfile can't force a huge derivation", () => {
  it("accepts the production defaults", () => {
    expect(kdfParamsSchema.safeParse({ ...base, ...DEFAULT_KDF_COST }).success).toBe(true);
  });

  it("rejects an absurd memory cost (8 GiB)", () => {
    expect(kdfParamsSchema.safeParse({ ...base, memoryCost: 8 * 1024 * 1024, timeCost: 3 }).success).toBe(false);
  });

  it("rejects an absurd time cost", () => {
    expect(kdfParamsSchema.safeParse({ ...base, memoryCost: 64 * 1024, timeCost: 1000 }).success).toBe(false);
  });

  it("still rejects values below the minimums", () => {
    expect(kdfParamsSchema.safeParse({ ...base, memoryCost: 512, timeCost: 3 }).success).toBe(false);
    expect(kdfParamsSchema.safeParse({ ...base, memoryCost: 64 * 1024, timeCost: 0 }).success).toBe(false);
  });
});
