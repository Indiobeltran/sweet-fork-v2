import { AdminAccountMenu } from "@/components/admin/admin-account-menu";
import { AdminShellChrome } from "@/components/admin/admin-shell-chrome";
import { requireAdmin } from "@/lib/auth";
import { getOpenDecisionCount } from "@/lib/decisions/server";

export const dynamic = "force-dynamic";
export const metadata = {
  robots: {
    follow: false,
    index: false,
  },
};

export default async function AdminProtectedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const admin = await requireAdmin();
  const openDecisionCount = await getOpenDecisionCount();

  return (
    <AdminShellChrome
      accountMenu={
        <AdminAccountMenu
          admin={{
            email: admin.email,
            fullName: admin.fullName,
            role: admin.role,
          }}
        />
      }
      openDecisionCount={openDecisionCount}
    >
      {children}
    </AdminShellChrome>
  );
}
