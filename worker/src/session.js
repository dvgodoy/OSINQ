const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(value) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}

function signingKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Missing session secret");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function seal(secret, purpose, data, lifetime) {
  const expiry = Math.floor(Date.now() / 1000) + lifetime;
  const payload = encode(encoder.encode(JSON.stringify({ purpose, expiry, data })));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(payload));
  return payload + "." + encode(new Uint8Array(signature));
}

export async function readSession(request, secret, name, purpose) {
  const rawCookies = request.headers.get("Cookie") ?? "";
  const cookie = rawCookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  const value = cookie?.slice(name.length + 1);
  if (!value || value.length > 3000 || !/^[\w-]+\.[\w-]+$/.test(value)) return null;

  const [payload, signature] = value.split(".");
  try {
    const valid = await crypto.subtle.verify("HMAC", await signingKey(secret), decode(signature), encoder.encode(payload));
    if (!valid) return null;
    const record = JSON.parse(decoder.decode(decode(payload)));
    if (record.purpose !== purpose || record.expiry <= Math.floor(Date.now() / 1000)) return null;
    return record.data;
  } catch {
    return null;
  }
}

export function cookie(name, value, lifetime) {
  return name + "=" + value + "; Path=/; Max-Age=" + lifetime + "; Secure; HttpOnly; SameSite=Lax";
}
