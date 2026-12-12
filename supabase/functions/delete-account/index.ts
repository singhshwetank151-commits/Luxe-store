// Authenticated self-service account deletion Edge Function
// - Trusted-origin CORS allowlist + Bearer token verified via auth.getUser()
// - Fails closed if role lookup or Storage resolution returns an error
// - Resolves owned Storage objects before destructive database cleanup
// - Runs atomic, retry-safe SQL cleanup RPC before auth.admin.deleteUser()

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://youixtxcfluaskmylqmp.supabase.co',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function getAllowedOrigins(): Set<string> {
  const configured = (Deno.env.get('ALLOWED_ORIGIN') || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && allowed.has(origin)) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('Origin') || '';
    if (origin && !corsHeaders['Access-Control-Allow-Origin']) {
      return new Response('Forbidden origin', { status: 403, headers: corsHeaders });
    }
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');

    if (!supabaseUrl || !supabaseServiceRoleKey || !supabaseAnonKey) {
      throw new Error('Server Supabase environment variables are not configured.');
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authorization required.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();

    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Invalid authentication session.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey);

    // 1. Fail closed if role lookup fails before evaluating admin privileges
    const { data: roleRows, error: roleErr } = await adminClient
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id);

    if (roleErr || !Array.isArray(roleRows)) {
      return new Response(JSON.stringify({ error: 'Unable to verify account role privileges.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const isAdminAccount = roleRows.some(
      (r: { role: string }) => r.role === 'admin' || r.role === 'super_admin'
    );
    if (isAdminAccount) {
      return new Response(
        JSON.stringify({ error: 'Administrator accounts cannot be self-deleted to preserve audit logs.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 2. Resolve Storage object ownership BEFORE any destructive database cleanup
    const { data: ownedObjects, error: storageListErr } = await adminClient.rpc(
      'list_user_storage_objects',
      { p_user_id: user.id }
    );

    if (storageListErr) {
      return new Response(JSON.stringify({ error: 'Unable to inspect stored account files.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const objects = Array.isArray(ownedObjects)
      ? (ownedObjects as Array<{ bucket_id: string; object_name: string }>)
      : [];

    // Fail closed BEFORE deleting or mutating any Storage objects if unsupported objects exist
    const blockingOtherObjects = objects.filter(
      (o) => o.bucket_id !== 'avatars' && o.bucket_id !== 'payment-proofs'
    );
    if (blockingOtherObjects.length > 0) {
      return new Response(
        JSON.stringify({ error: 'Account still owns unsupported Storage objects.' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const avatarPaths = objects
      .filter((o) => o.bucket_id === 'avatars' && o.object_name)
      .map((o) => o.object_name);

    if (avatarPaths.length > 0) {
      const { error: removeAvatarErr } = await adminClient.storage
        .from('avatars')
        .remove(avatarPaths);
      if (removeAvatarErr) {
        return new Response(
          JSON.stringify({ error: 'Unable to remove profile avatar storage objects.' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const hasPaymentProofs = objects.some((o) => o.bucket_id === 'payment-proofs');
    if (hasPaymentProofs) {
      // Financial audit records stay anonymized; release auth owner link before deleteUser
      const { error: releaseErr } = await adminClient.rpc(
        'release_retained_payment_proof_ownership',
        { p_user_id: user.id }
      );
      if (releaseErr) {
        return new Response(
          JSON.stringify({ error: 'Unable to release retained payment proof ownership.' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // 3. Run atomic, idempotent DB redaction & cleanup transaction before auth user deletion
    const { error: cleanupErr } = await adminClient.rpc('delete_user_account_data', {
      p_user_id: user.id,
    });

    if (cleanupErr) {
      return new Response(JSON.stringify({ error: cleanupErr.message || 'Account data cleanup failed.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 4. Delete auth identity only after Storage and DB cleanup succeeded
    const { error: delErr } = await adminClient.auth.admin.deleteUser(user.id);
    if (delErr) {
      return new Response(JSON.stringify({ error: delErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Unable to delete account.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
