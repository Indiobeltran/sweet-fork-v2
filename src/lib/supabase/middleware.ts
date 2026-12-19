import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseEnv, isSupabaseConfigured } from "@/lib/env";
import type { Database } from "@/types/supabase.generated";

// signedIn is null when Supabase is not configured (nothing to check).
export async function updateSession(
  request: NextRequest,
): Promise<{ response: NextResponse; signedIn: boolean | null }> {
  if (!isSupabaseConfigured()) {
    return { response: NextResponse.next({ request }), signedIn: null };
  }

  const env = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.url, env.publicKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Parameters<SetAllCookies>[0]) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { response, signedIn: Boolean(user) };
}
