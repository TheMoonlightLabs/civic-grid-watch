/**
 * civic-grid-watch Cloudflare Worker
 * - Free public tier: GET /health, GET /, GET /api/snapshot
 * - Metered pro tier (x402 HTTP-402 v2 / API key + Stripe metering):
 *   GET /.well-known/x402, POST /api/v1/bulk-audit
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
};

const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
const DEFAULT_NETWORK = "eip155:84532"; // Base Sepolia
const DEFAULT_USDC_ASSET = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const DEFAULT_PAY_TO = "0x000000000000000000000000000000000000dEaD";
const BULK_AUDIT_PRICE_ATOMIC = "5000"; // $0.005 USDC (6 decimals)
const MAX_BULK_COORDS = 10;

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function encodeBase64Json(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function decodeBase64Json(str) {
  const bin = atob(str.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function validateLatLon(latParam, lonParam) {
  const lat = latParam === null || latParam === undefined ? 51.5074 : Number(latParam);
  const lon = lonParam === null || lonParam === undefined ? -0.1278 : Number(lonParam);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { error: "Invalid latitude: must be between -90 and 90" };
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    return { error: "Invalid longitude: must be between -180 and 180" };
  }
  return { lat, lon };
}

function buildBulkAuditChallenge(origin, env = {}) {
  const network = env?.PAYGATE_NETWORK || DEFAULT_NETWORK;
  const asset = env?.PAYGATE_ASSET || DEFAULT_USDC_ASSET;
  const payTo = env?.PAYGATE_PAY_TO || DEFAULT_PAY_TO;
  const payload = {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: `${origin}/api/v1/bulk-audit`,
      description: "Batch multi-coordinate UK grid carbon & weather audit (up to 10 sites)",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network,
        amount: BULK_AUDIT_PRICE_ATOMIC,
        asset,
        payTo,
        maxTimeoutSeconds: 60,
        extra: { name: "USDC", version: "2" },
      },
    ],
  };
  return { payload, headerValue: encodeBase64Json(payload) };
}

async function verifyBulkPayment(request, env, origin, fetchImpl = fetch) {
  // Rail 1: Owner-provisioned Pro API Key (optional Stripe meter event)
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (env?.CIVIC_PRO_API_KEY && token === env.CIVIC_PRO_API_KEY) {
      return { ok: true, rail: "api-key" };
    }
    return { ok: false, status: 401, error: "Invalid Pro API key" };
  }

  // Rail 2: x402 HTTP-402 v2 micropayment
  const challenge = buildBulkAuditChallenge(origin, env);
  const sigHeader =
    request.headers.get("PAYMENT-SIGNATURE") || request.headers.get("X-PAYMENT");
  if (!sigHeader) {
    return {
      ok: false,
      status: 402,
      error: "Payment Required",
      challenge,
    };
  }

  let paymentPayload;
  try {
    paymentPayload = decodeBase64Json(sigHeader);
  } catch {
    return { ok: false, status: 402, error: "Malformed PAYMENT-SIGNATURE header", challenge };
  }

  const facilitatorUrl = (env?.PAYGATE_FACILITATOR_URL || DEFAULT_FACILITATOR_URL).replace(/\/+$/, "");
  const requirements = challenge.payload.accepts[0];
  try {
    const vRes = await fetchImpl(`${facilitatorUrl}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 2,
        paymentPayload,
        paymentRequirements: requirements,
      }),
    });
    const vData = await vRes.json().catch(() => ({}));
    if (!vRes.ok || !vData.isValid) {
      return {
        ok: false,
        status: 402,
        error: vData.invalidReason || "x402 payment verification failed",
        challenge,
      };
    }

    const sRes = await fetchImpl(`${facilitatorUrl}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 2,
        paymentPayload,
        paymentRequirements: requirements,
      }),
    });
    const sData = await sRes.json().catch(() => ({}));
    if (!sRes.ok || !sData.success) {
      return {
        ok: false,
        status: 402,
        error: sData.errorReason || "x402 payment settlement failed",
        challenge,
      };
    }
    return {
      ok: true,
      rail: "x402",
      payer: vData.payer || null,
      responseHeader: encodeBase64Json(sData),
    };
  } catch {
    return { ok: false, status: 502, error: "x402 facilitator unreachable" };
  }
}

export default {
  async fetch(request, env = {}, _ctx = null, fetchImpl = fetch) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // Free public health check
    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: "civic-grid-watch",
        timestamp: new Date().toISOString(),
      });
    }

    // Machine-readable x402 discovery manifest
    if (request.method === "GET" && url.pathname === "/.well-known/x402") {
      const challenge = buildBulkAuditChallenge(url.origin, env);
      return jsonResponse({
        x402Version: 2,
        service: "civic-grid-watch",
        facilitator: env?.PAYGATE_FACILITATOR_URL || DEFAULT_FACILITATOR_URL,
        resources: [
          {
            method: "POST",
            path: "/api/v1/bulk-audit",
            url: `${url.origin}/api/v1/bulk-audit`,
            description: challenge.payload.resource.description,
            accepts: challenge.payload.accepts,
          },
        ],
      });
    }

    // Free public single-site snapshot
    if (request.method === "GET" && (url.pathname === "/api/snapshot" || url.pathname === "/")) {
      const coords = validateLatLon(
        url.searchParams.get("lat"),
        url.searchParams.get("lon")
      );
      if (coords.error) {
        return jsonResponse({ ok: false, error: coords.error }, 400);
      }

      try {
        const [intensityRes, genRes, weatherRes] = await Promise.all([
          fetchImpl("https://api.carbonintensity.org.uk/intensity"),
          fetchImpl("https://api.carbonintensity.org.uk/generation"),
          fetchImpl(
            `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,wind_speed_10m,direct_radiation`
          ),
        ]);

        if (!intensityRes.ok || !genRes.ok || !weatherRes.ok) {
          return jsonResponse(
            { ok: false, error: "Upstream public API returned non-200 status" },
            502
          );
        }

        const [intensityJson, genJson, weatherJson] = await Promise.all([
          intensityRes.json(),
          genRes.json(),
          weatherRes.json(),
        ]);

        const intensity = intensityJson?.data?.[0] ?? null;
        const generation = genJson?.data ?? null;
        const weather = weatherJson?.current ?? null;

        return jsonResponse({
          ok: Boolean(intensity && generation && weather),
          coordinates: coords,
          carbon_intensity: intensity,
          generation_mix: generation?.generationmix ?? [],
          weather,
        });
      } catch {
        return jsonResponse(
          { ok: false, error: "Failed to fetch upstream datasets" },
          502
        );
      }
    }

    // Metered pro tier: POST /api/v1/bulk-audit
    if (request.method === "POST" && url.pathname === "/api/v1/bulk-audit") {
      const payment = await verifyBulkPayment(request, env, url.origin, fetchImpl);
      if (!payment.ok) {
        const headers = payment.challenge
          ? { "PAYMENT-REQUIRED": payment.challenge.headerValue }
          : {};
        return jsonResponse(
          {
            ok: false,
            error: payment.error,
            ...(payment.challenge ? { x402: payment.challenge.payload } : {}),
          },
          payment.status || 402,
          headers
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
      }

      const sites = Array.isArray(body?.coordinates) ? body.coordinates : null;
      if (!sites || sites.length === 0 || sites.length > MAX_BULK_COORDS) {
        return jsonResponse(
          { ok: false, error: `Provide 'coordinates' array with 1..${MAX_BULK_COORDS} items` },
          400
        );
      }

      const validated = [];
      for (let i = 0; i < sites.length; i += 1) {
        const item = sites[i];
        const check = validateLatLon(item?.lat, item?.lon);
        if (check.error) {
          return jsonResponse({ ok: false, error: `Item ${i}: ${check.error}` }, 400);
        }
        validated.push({ ...check, label: typeof item?.label === "string" ? item.label : `site-${i + 1}` });
      }

      try {
        const [intensityRes, genRes, ...weatherResList] = await Promise.all([
          fetchImpl("https://api.carbonintensity.org.uk/intensity"),
          fetchImpl("https://api.carbonintensity.org.uk/generation"),
          ...validated.map((c) =>
            fetchImpl(
              `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,wind_speed_10m,direct_radiation`
            )
          ),
        ]);

        if (!intensityRes.ok || !genRes.ok || weatherResList.some((r) => !r.ok)) {
          return jsonResponse({ ok: false, error: "Upstream public API returned non-200 status" }, 502);
        }

        const [intensityJson, genJson, ...weatherJsons] = await Promise.all([
          intensityRes.json(),
          genRes.json(),
          ...weatherResList.map((r) => r.json()),
        ]);

        const extraHeaders = payment.responseHeader
          ? { "PAYMENT-RESPONSE": payment.responseHeader }
          : {};

        return jsonResponse(
          {
            ok: true,
            payment_rail: payment.rail,
            carbon_intensity: intensityJson?.data?.[0] ?? null,
            generation_mix: genJson?.data?.generationmix ?? [],
            sites: validated.map((c, idx) => ({
              label: c.label,
              coordinates: { lat: c.lat, lon: c.lon },
              weather: weatherJsons[idx]?.current ?? null,
            })),
          },
          200,
          extraHeaders
        );
      } catch {
        return jsonResponse({ ok: false, error: "Failed to fetch upstream datasets" }, 502);
      }
    }

    if (request.method !== "GET" && request.method !== "POST") {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
