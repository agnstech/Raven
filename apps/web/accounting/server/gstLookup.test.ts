import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { gstConfigured, lookupGstin } from "./gstLookup.ts";

const env = { RAVEN_SANDBOX_API_KEY: "mock-key", RAVEN_SANDBOX_API_SECRET: "mock-secret" };
const gstin = "27AAPFU0939F1ZV";
const input = { gstin, approved: true };
const signal = new AbortController().signal;
const auth = { code: 200, data: { access_token: "mock-token" } };
const row = { gstin, lgnm: "Example Ltd", tradeNam: "", sts: "Active", address: "private" };
const success = { code: 200, data: { status_cd: "1", data: row } };

NodeTest.test(
  "configuration, approval and local GSTIN validation precede all requests",
  async () => {
    let calls = 0;
    const request = async () => {
      calls++;
      return Response.json(auth);
    };
    NodeAssert.equal(gstConfigured({}), false);
    NodeAssert.equal(gstConfigured({ RAVEN_SANDBOX_API_KEY: "key" }), false);
    NodeAssert.equal(gstConfigured(env), true);
    await NodeAssert.rejects(lookupGstin(input, signal, {}, request), { status: 503 });
    for (const invalid of [
      null,
      { gstin },
      { gstin, approved: "true" },
      { ...input, gstin: "27AAPFU0939F1ZA" },
      { ...input, url: "https://example.org" },
    ])
      await NodeAssert.rejects(lookupGstin(invalid, signal, env, request));
    await NodeAssert.rejects(lookupGstin(input, AbortSignal.abort(), env, request));
    NodeAssert.equal(calls, 0);
  },
);

NodeTest.test(
  "each approval performs a fresh, scoped lookup and returns only public fields",
  async () => {
    const calls: Request[] = [];
    const request: typeof fetch = async (url, options) => {
      calls.push(new Request(url, options));
      return Response.json(calls.length % 2 ? auth : success);
    };
    for (let i = 0; i < 2; i++) {
      NodeAssert.deepEqual(await lookupGstin(input, signal, env, request), {
        gstin,
        legalName: "Example Ltd",
        tradeName: "",
        status: "Active",
      });
    }
    NodeAssert.equal(calls.length, 4);
    for (const call of calls) {
      NodeAssert.equal(call.method, "POST");
      NodeAssert.equal(call.redirect, "error");
      NodeAssert.equal(call.cache, "no-store");
      NodeAssert.equal(call.credentials, "omit");
      NodeAssert.equal(call.headers.get("x-api-key"), "mock-key");
      if (call.url === "https://api.sandbox.co.in/authenticate") {
        NodeAssert.equal(call.headers.get("x-api-secret"), "mock-secret");
        NodeAssert.equal(call.headers.has("authorization"), false);
        NodeAssert.equal(call.body, null);
      } else {
        NodeAssert.equal(call.url, "https://api.sandbox.co.in/gst/compliance/public/gstin/search");
        NodeAssert.equal(call.headers.has("x-api-secret"), false);
        NodeAssert.equal(call.headers.get("authorization"), "mock-token");
        NodeAssert.equal(call.headers.get("x-accept-cache"), "false");
        NodeAssert.deepEqual(await call.json(), { gstin });
      }
    }
  },
);

NodeTest.test(
  "invalid responses and network failures never disclose provider details",
  async () => {
    const failure = { status: 502, message: "Could not verify this GSTIN with Sandbox." };
    for (const response of [
      Response.redirect("https://example.org"),
      new Response("mock-secret", { status: 401 }),
      new Response("mock-secret"),
      new Response("x".repeat(262145)),
      Response.json({ ...success, code: 400 }),
      Response.json({ code: 200, data: { status_cd: "0", error: "mock-secret" } }),
      ...[
        { gstin: "29AFSPB9500E1ZY" },
        { sts: null },
        { lgnm: " " },
        { tradeNam: "mock-token" },
        { tradeNam: [] },
        { sts: "Active\nprivate" },
      ].map((patch) =>
        Response.json({ code: 200, data: { status_cd: "1", data: { ...row, ...patch } } }),
      ),
    ]) {
      let first = true;
      await NodeAssert.rejects(
        lookupGstin(input, signal, env, async () => {
          if (!first) return response;
          first = false;
          return Response.json(auth);
        }),
        failure,
      );
    }
    await NodeAssert.rejects(
      lookupGstin(input, signal, env, async () => {
        throw new Error("mock-secret");
      }),
      failure,
    );
    await NodeAssert.rejects(
      lookupGstin(input, signal, env, async () => Response.json(success)),
      failure,
    );
  },
);
