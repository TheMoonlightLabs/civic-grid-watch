/**
 * civic-grid-watch Cloudflare Worker
 * Exposes /health and /api/snapshot (cross-verified UK grid + Open-Meteo weather).
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function validateLatLon(latParam, lonParam) {
  const lat = (latParam === null || latParam.trim() === "") ? 51.5074 : Number(latParam);
  const lon = (lonParam === null || lonParam.trim() === "") ? -0.1278 : Number(lonParam);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { error: "Invalid latitude: must be between -90 and 90" };
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    return { error: "Invalid longitude: must be between -180 and 180" };
  }
  return { lat, lon };
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "GET") {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
    }

    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: "civic-grid-watch",
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === "/api/snapshot" || url.pathname === "/") {
      const coords = validateLatLon(
        url.searchParams.get("lat"),
        url.searchParams.get("lon")
      );
      if (coords.error) {
        return jsonResponse({ ok: false, error: coords.error }, 400);
      }

      try {
        const signal = AbortSignal.timeout(8000);
        const [intensityRes, genRes, weatherRes] = await Promise.all([
          fetch("https://api.carbonintensity.org.uk/intensity", { signal }),
          fetch("https://api.carbonintensity.org.uk/generation", { signal }),
          fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,wind_speed_10m,direct_radiation`,
            { signal }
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
      } catch (err) {
        return jsonResponse(
          { ok: false, error: "Failed to fetch upstream datasets" },
          502
        );
      }
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
