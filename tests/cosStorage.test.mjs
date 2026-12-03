import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCosSignedReadUrl,
  cosAuthorization,
  cosFingerprintKey,
  cosObjectPath,
  cosPublicUrl,
  cosSignedReadKey,
  normalizeCosConfig,
} from "../src/cosStorage.js";

const cosConfig = { bucket: "bucket-1", region: "ap-hongkong", secretId: "sample-id", secretKey: "sample-secret" };

test("COS configuration requires all credential fields", () => {
  assert.equal(normalizeCosConfig({ bucket: "bucket-1", region: "ap-hongkong" }), null);
  assert.deepEqual(normalizeCosConfig({ bucket: "bucket-1", region: "ap-hongkong", secretId: "id", secretKey: "key" }), {
    bucket: "bucket-1", region: "ap-hongkong", secretId: "id", secretKey: "key",
  });
});

test("COS object URLs encode names without flattening folders", () => {
  assert.equal(cosObjectPath("workbench/image/a b.png"), "/workbench/image/a%20b.png");
  assert.equal(cosPublicUrl({ bucket: "bucket-1", region: "ap-hongkong" }, "a/b.png"), "https://bucket-1.cos.ap-hongkong.myqcloud.com/a/b.png");
});

test("COS authorization is deterministic and contains no secret", () => {
  const value = cosAuthorization({ secretId: "id", secretKey: "super-secret", host: "bucket.cos.ap-hongkong.myqcloud.com", pathname: "/a.png", now: 1_700_000_000_000 });
  assert.match(value, /q-ak=id/);
  assert.match(value, /q-signature=[0-9a-f]{40}/);
  assert.doesNotMatch(value, /super-secret/);
});

test("COS signed read URL has the GET signature and exact expiry for the encoded object path", () => {
  const key = "workbench/audio/参考 音频.wav";
  const now = 1_700_000_000_123;
  const { url, expiresAt } = buildCosSignedReadUrl(cosConfig, key, { now });
  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://bucket-1.cos.ap-hongkong.myqcloud.com");
  assert.equal(parsed.pathname, cosObjectPath(key));
  assert.equal(parsed.searchParams.get("q-header-list"), "host");
  assert.equal(parsed.searchParams.get("q-url-param-list"), "");
  assert.equal(parsed.searchParams.get("q-sign-time"), "1699999940;1700086400");
  assert.equal(parsed.searchParams.get("q-key-time"), "1699999940;1700086400");
  assert.equal(parsed.searchParams.get("q-signature"), "8f7a4f03c0fef4361d27b119e3c629712e9c1d18");
  assert.equal(expiresAt, 1_700_086_400_000);
  assert.doesNotMatch(url, /sample-secret/);
  assert.deepEqual(cosSignedReadKey(cosConfig, url), { key, expiresAt });

  const refreshed = buildCosSignedReadUrl(cosConfig, key, { now: expiresAt + 1000, expiresInSeconds: 3600 });
  assert.equal(new URL(refreshed.url).pathname, parsed.pathname);
  assert.notEqual(refreshed.url, url);
  assert.equal(refreshed.expiresAt, 1_700_090_001_000);
});

test("COS signed read URL cannot be refreshed after changing its path, origin, or query", () => {
  const key = "workbench/audio/example.wav";
  const { url } = buildCosSignedReadUrl(cosConfig, key);
  assert.equal(cosSignedReadKey(cosConfig, url.replace("example.wav", "another.wav")), null);
  assert.equal(cosSignedReadKey(cosConfig, url.replace("bucket-1.cos.", "bucket-2.cos.")), null);
  assert.equal(cosSignedReadKey(cosConfig, url.replace("sample-id", "different-id")), null);
  assert.equal(cosSignedReadKey(cosConfig, url.replace("q-signature=", "q-signature=0")), null);
  assert.equal(cosSignedReadKey(cosConfig, `${url}&q-ak=sample-id`), null);
  assert.equal(cosSignedReadKey(cosConfig, `${url}&response-content-type=text%2Fhtml`), null);
  assert.equal(cosSignedReadKey(cosConfig, cosPublicUrl(cosConfig, key)), null);
});

test("COS fingerprint keys are stable across dates and preserve media types", () => {
  const digest = "a".repeat(64);
  assert.equal(cosFingerprintKey({ kind: "image", digest, extension: ".PNG" }), `workbench/image/${digest}.png`);
  assert.equal(cosFingerprintKey({ kind: "audio", digest, extension: ".wav" }), `workbench/audio/${digest}.wav`);
  assert.throws(() => cosFingerprintKey({ kind: "image", digest: "bad" }), /无效的素材文件指纹/);
});
