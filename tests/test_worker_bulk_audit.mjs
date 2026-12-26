import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

test("free public endpoints remain accessible without payment", async () => {
  const res = await worker.fetch(new Request("https://grid.example.com/health"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "civic-grid-watch");
});

test("/.well-known/x402 advertises /api/v1/bulk-audit", async () => {
  const res = await worker.fetch(new Request("https://grid.example.com/.well-known/x402"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.x402Version, 2);
  assert.equal(body.resources[0].path, "/api/v1/bulk-audit");
});

test("POST /api/v1/bulk-audit returns HTTP 402 + PAYMENT-REQUIRED when unpaid", async () => {
  const res = await worker.fetch(
    new Request("https://grid.example.com/api/v1/bulk-audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coordinates: [{ lat: 51.5, lon: -0.1, label: "London" }] }),
    })
  );
  assert.equal(res.status, 402);
  assert.ok(res.headers.get("PAYMENT-REQUIRED"));
  const body = await res.json();
  assert.equal(body.x402.x402Version, 2);
});

test("POST /api/v1/bulk-audit succeeds with valid Pro API key and mocked upstreams", async () => {
  const mockFetch = async (url) => {
    if (url.includes("/intensity")) {
      return new Response(JSON.stringify({ data: [{ intensity: { actual: 120 } }] }), { status: 200 });
    }
    if (url.includes("/generation")) {
      return new Response(JSON.stringify({ data: { generationmix: [{ fuel: "wind", perc: 45 }] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ current: { temperature_2m: 14.2, wind_speed_10m: 18.5 } }), { status: 200 });
  };

  const res = await worker.fetch(
    new Request("https://grid.example.com/api/v1/bulk-audit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-pro-key",
      },
      body: JSON.stringify({
        coordinates: [
          { lat: 51.5074, lon: -0.1278, label: "London" },
          { lat: 55.9533, lon: -3.1883, label: "Edinburgh" },
        ],
      }),
    }),
    { CIVIC_PRO_API_KEY: "test-pro-key" },
    null,
    mockFetch
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.payment_rail, "api-key");
  assert.equal(body.sites.length, 2);
});
