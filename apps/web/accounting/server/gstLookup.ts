import { inspectGstin } from "../gstin.ts";
import { Problem } from "./ledger.ts";

function credentials(env: NodeJS.ProcessEnv) {
  const key = env.RAVEN_SANDBOX_API_KEY?.trim();
  const secret = env.RAVEN_SANDBOX_API_SECRET?.trim();
  return key && secret && /^[!-~]+$/.test(key) && /^[!-~]+$/.test(secret)
    ? { key, secret }
    : undefined;
}

export function gstConfigured(env = process.env) {
  return !!credentials(env);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function lookupGstin(
  input: unknown,
  signal: AbortSignal,
  env = process.env,
  request = fetch,
) {
  if (!record(input) || input.approved !== true)
    throw new Problem("Approve this GSTIN lookup first.", 403);
  if (
    Object.keys(input).length !== 2 ||
    typeof input.gstin !== "string" ||
    inspectGstin(input.gstin).kind !== "standard"
  )
    throw new Problem("Enter a valid standard GSTIN.");
  const gstin = input.gstin.trim().toUpperCase();
  const config = credentials(env);
  if (!config) throw new Problem("GSTIN lookup is unavailable.", 503);
  const { key, secret } = config;
  const options = {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  } as const;
  const headers = {
    "content-type": "application/json",
    "x-api-version": "1.0.0",
    "x-api-key": key,
  };
  const failure = new Problem("Could not verify this GSTIN with Sandbox.", 502);
  async function payload(response: Response) {
    if (response.status !== 200 || response.redirected || !response.body) throw failure;
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256 * 1024) {
        await reader.cancel();
        throw failure;
      }
      chunks.push(Buffer.from(value));
    }
    const result: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!record(result) || result.code !== 200 || !record(result.data)) throw failure;
    return result.data;
  }
  try {
    options.signal.throwIfAborted();
    const auth = await payload(
      await request("https://api.sandbox.co.in/authenticate", {
        ...options,
        headers: { ...headers, "x-api-secret": secret },
      }),
    );
    const token = auth.access_token;
    if (typeof token !== "string" || !/^[A-Za-z0-9._~-]{1,8192}$/.test(token)) throw failure;
    options.signal.throwIfAborted();
    const result = await payload(
      await request("https://api.sandbox.co.in/gst/compliance/public/gstin/search", {
        ...options,
        headers: { ...headers, authorization: token, "x-accept-cache": "false" },
        body: JSON.stringify({ gstin }),
      }),
    );
    const row = result.data;
    if (
      result.status_cd !== "1" ||
      result.error !== undefined ||
      !record(row) ||
      row.gstin !== gstin
    )
      throw failure;
    const sensitive = [key, secret, token];
    function field(value: unknown, max: number, optional = false) {
      if (
        typeof value !== "string" ||
        value.length > max ||
        /\p{Cc}/u.test(value) ||
        (!optional && !value.trim()) ||
        sensitive.some((credential) => value.includes(credential))
      )
        throw failure;
      return value.trim();
    }
    return {
      gstin,
      legalName: field(row.lgnm, 512),
      tradeName: field(row.tradeNam ?? "", 512, true),
      status: field(row.sts, 80),
    };
  } catch {
    throw failure;
  }
}
