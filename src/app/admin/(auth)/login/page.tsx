import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";

import { signOutAdmin } from "@/app/admin/actions";
import { AdminLoginForm } from "@/components/admin/admin-login-form";
import { getSafeAdminNextPath } from "@/lib/admin/safe-next-path";
import { getCurrentAdmin } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const metadata = {
  title: "Sweet Fork Studio — Sign In",
  robots: {
    follow: false,
    index: false,
  },
};

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const query = await searchParams;
  const nextPath = getSafeAdminNextPath(Array.isArray(query.next) ? query.next[0] : query.next);
  const [admin, supabaseConfigured, supabase] = await Promise.all([
    getCurrentAdmin(),
    Promise.resolve(isSupabaseConfigured()),
    createClient(),
  ]);

  if (admin) {
    redirect(nextPath ?? "/admin");
  }

  const {
    data: { user },
  } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

  return (
    <main className="section-shell flex min-h-[100dvh] flex-col items-center justify-center py-10">
      <div className="w-full max-w-[26.5rem]">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex items-center gap-3">
            <span className="studio-squircle !h-11 !w-11 !rounded-[13px]">
              <Image
                src="/brand/mark-gold.png"
                alt=""
                width={160}
                height={134}
                sizes="28px"
                className="h-[25px] w-auto object-contain"
                priority
              />
            </span>
            <Image
              src="/brand/logo-dark.png"
              alt="The Sweet Fork"
              width={1024}
              height={582}
              sizes="112px"
              className="studio-wordmark-light h-auto w-[108px] object-contain"
              priority
            />
            <Image
              src="/brand/logo-light.png"
              alt="The Sweet Fork"
              width={1024}
              height={582}
              sizes="112px"
              className="studio-wordmark-dark h-auto w-[108px] object-contain"
              priority
            />
          </div>

          <h1 className="studio-h1 mt-5">Sweet Fork Studio</h1>
          <p className="mt-1.5 max-w-xs text-sm leading-6 text-[var(--ink-secondary)]">
            Sign in with your owner or manager account to manage orders, calendar, website, and
            clients.
          </p>
        </div>

        <div className="well-tray">
          <section className="pass-card !rounded-[18px] !p-5 sm:!p-6">
            {!supabaseConfigured ? (
              <div className="mb-5 rounded-[14px] border border-[var(--brand-rose)]/35 bg-[var(--brand-rose-soft)] p-4 text-sm leading-6 text-[var(--ink-primary)]">
                Supabase environment variables are not configured in this workspace yet, so studio
                sign-in is temporarily unavailable.
              </div>
            ) : null}

            {user && !admin ? (
              <div className="space-y-4">
                <div className="rounded-[14px] border border-[var(--brand-gold)]/35 bg-[var(--brand-gold-soft)] p-4">
                  <p className="text-sm font-semibold text-[var(--ink-primary)]">
                    Signed in as {user.email ?? "a staff user"}, without studio access yet.
                  </p>
                  <p className="mt-1.5 text-sm leading-6 text-[var(--ink-secondary)]">
                    Ask an owner to confirm your active record in <code>profiles</code> and{" "}
                    <code>user_roles</code>, then sign in again.
                  </p>
                </div>

                <form action={signOutAdmin}>
                  <button type="submit" className="btn-soft w-full">
                    Sign out
                  </button>
                </form>
              </div>
            ) : (
              <AdminLoginForm disabled={!supabaseConfigured} nextPath={nextPath} />
            )}
          </section>
        </div>

        <div className="mt-5 text-center">
          <Link
            href="/"
            className="text-xs font-medium text-[var(--ink-muted)] transition hover:text-[var(--ink-primary)]"
          >
            Return to public website
          </Link>
        </div>
      </div>
    </main>
  );
}
