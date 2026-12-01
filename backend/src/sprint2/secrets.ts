import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
export function createSecretBox(encodedKey: string) {
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey)
    throw new Error(
      "CONNECTION_ENCRYPTION_KEY must be a base64-encoded random 32-byte key.",
    );
  return {
    seal(value: string, context: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(context));
      const encrypted = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final(),
      ]);
      return [
        "v1",
        iv.toString("base64"),
        cipher.getAuthTag().toString("base64"),
        encrypted.toString("base64"),
      ].join(".");
    },
    open(value: string, context: string) {
      const [version, iv, tag, data, ...extra] = value.split(".");
      if (version !== "v1" || !iv || !tag || !data || extra.length)
        throw new Error("Invalid encrypted secret.");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(iv, "base64"),
      );
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([
        decipher.update(Buffer.from(data, "base64")),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
export type SecretBox = ReturnType<typeof createSecretBox>;
