import type { Metadata } from "next";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { GuardianTokenForm } from "@/components/guardians/GuardianTokenForm";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { GuardianService } from "@/lib/services/guardian.service";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function GuardianConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await new GuardianService(createAdminClient(), {
    rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN,
    appUrl: env.NEXT_PUBLIC_APP_URL,
  }).lookup("confirm", token);

  if (!found || found.status === "revoked") {
    return (
      <AuthLayout title="This link is no longer valid" subtitle="It may have been used already, or the student removed it. Nothing more will be sent.">
        <span />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Weekly progress summaries" subtitle={`${found.studentName} at ${found.schoolName} would like to send you a short weekly summary: missing work, what is due, and new grades.`} brand={{ name: found.schoolName }}>
      <GuardianTokenForm kind="confirm" token={token} studentName={found.studentName} hasPhone={found.hasPhone} />
    </AuthLayout>
  );
}
