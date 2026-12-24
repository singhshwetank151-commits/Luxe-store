const ALLOWED_ORIGINS = new Set([
  'https://luxestore.rz.pe',
  'https://youixtxcfluaskmylqmp.supabase.co',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function sanitizeGeoField(val: unknown, maxLen = 80): string {
  const decoded = (() => {
    const raw = String(val ?? '').trim();
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();
  return decoded.replace(/[\r\n\t<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isPublicIpv4OrV6(ip: string): boolean {
  if (!ip) return false;
  const lower = ip.toLowerCase();
  if (
    lower === '::1' ||
    lower === 'localhost' ||
    lower.startsWith('127.') ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    lower.startsWith('169.254.') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80:')
  ) {
    return false;
  }
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return false;
  return /^[0-9a-f.:]{3,45}$/i.test(ip);
}

function extractClientIp(req: Request): string {
  const candidates = [
    req.headers.get('cf-connecting-ip'),
    req.headers.get('x-real-ip'),
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
  ];
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (isPublicIpv4OrV6(clean)) return clean;
  }
  return '';
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  let city = sanitizeGeoField(
    req.headers.get('cf-ipcity') || req.headers.get('x-vercel-ip-city') || ''
  );
  let region = sanitizeGeoField(
    req.headers.get('cf-region') ||
      req.headers.get('x-vercel-ip-country-region') ||
      ''
  );
  let country = sanitizeGeoField(
    req.headers.get('cf-ipcountry') ||
      req.headers.get('x-vercel-ip-country') ||
      ''
  );

  if (!city) {
    const ip = extractClientIp(req);
    if (ip) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2800);
      try {
        const res = await fetch(
          `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,country`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const geo = await res.json();
          if (geo?.success !== false) {
            city = sanitizeGeoField(geo?.city || '');
            region = region || sanitizeGeoField(geo?.region || '');
            country = country || sanitizeGeoField(geo?.country || '');
          }
        }
      } catch {
        // Non-fatal geo fallback
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      city,
      region,
      country,
    }),
    {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=1800',
      },
    }
  );
});
