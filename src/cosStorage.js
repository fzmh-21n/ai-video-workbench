import crypto from "node:crypto";
import COS from "cos-nodejs-sdk-v5";

function sha1(value) {
  return crypto.createHash("sha1").update(value).digest("hex");
}

function hmacSha1(key, value, encoding) {
  return crypto.createHmac("sha1", key).update(value).digest(encoding);
}

export function cosObjectPath(key) {
  return `/${String(key).split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

export function cosAuthorization({ secretId, secretKey, method = "PUT", host, pathname, now = Date.now() }) {
  const start = Math.floor(now / 1000) - 60;
  const keyTime = `${start};${start + 3600}`;
  const httpString = `${String(method).toLowerCase()}\n${pathname}\n\nhost=${String(host).toLowerCase()}\n`;
  const stringToSign = `sha1\n${keyTime}\n${sha1(httpString)}\n`;
  const signKey = hmacSha1(secretKey, keyTime);
  const signature = hmacSha1(signKey, stringToSign, "hex");
  return [
    "q-sign-algorithm=sha1",
    `q-ak=${secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    "q-header-list=host",
    "q-url-param-list=",
    `q-signature=${signature}`,
  ].join("&");
}

export function normalizeCosConfig(value = {}) {
  const bucket = String(value.bucket || "").trim();
  const region = String(value.region || "").trim();
  const secretId = String(value.secretId || "").trim();
  const secretKey = String(value.secretKey || "").trim();
  if (!bucket || !region || !secretId || !secretKey) return null;
  if (!/^[a-z0-9-]+$/.test(bucket) || !/^[a-z0-9-]+$/.test(region)) return null;
  return { bucket, region, secretId, secretKey };
}

export function cosPublicUrl(config, key) {
  const host = `${config.bucket}.cos.${config.region}.myqcloud.com`;
  return `https://${host}${cosObjectPath(key)}`;
}

function cosReadSignature(config, key, keyTime) {
  return new URLSearchParams(COS.getAuthorization({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    Bucket: config.bucket,
    Region: config.region,
    Method: "GET",
    Key: key,
    KeyTime: keyTime,
  }));
}

export function buildCosSignedReadUrl(config, key, { now = Date.now(), expiresInSeconds = 86400 } = {}) {
  const nowSeconds = Math.floor(now / 1000);
  const expires = nowSeconds + expiresInSeconds;
  const signature = cosReadSignature(config, key, `${nowSeconds - 60};${expires}`);
  return { url: `${cosPublicUrl(config, key)}?${signature}`, expiresAt: expires * 1000 };
}

export function cosSignedReadKey(config, url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(cosPublicUrl(config, "")).origin || parsed.username || parsed.password || parsed.hash) return null;
    const key = decodeURIComponent(parsed.pathname.slice(1));
    if (!key || cosObjectPath(key) !== parsed.pathname) return null;

    const params = parsed.searchParams;
    const keyTime = params.get("q-key-time");
    const times = /^(\d{1,12});(\d{1,12})$/.exec(keyTime);
    const signature = params.get("q-signature");
    if (!times || Number(times[1]) >= Number(times[2]) || !/^[a-f0-9]{40}$/.test(signature)) return null;
    const expected = cosReadSignature(config, key, keyTime);
    if (params.size !== expected.size) return null;
    for (const [name, value] of expected) {
      if (name !== "q-signature" && params.get(name) !== value) return null;
    }
    if (!crypto.timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected.get("q-signature"), "hex"))) return null;
    return { key, expiresAt: Number(times[2]) * 1000 };
  } catch {
    return null;
  }
}

export function cosFingerprintKey({ kind = "file", digest, extension = "" }) {
  const safeKind = ["image", "audio", "video"].includes(kind) ? kind : "file";
  const safeDigest = String(digest || "").toLowerCase();
  const safeExtension = String(extension || "").toLowerCase().replace(/[^.a-z0-9]/g, "");
  if (!/^[a-f0-9]{64}$/.test(safeDigest)) throw new TypeError("无效的素材文件指纹");
  return `workbench/${safeKind}/${safeDigest}${safeExtension}`;
}
