import { updateStudentSettingsAction } from "@/app/actions/settings";
import { GenericList } from "@/components/academic/GenericList";
import { requireRole } from "@/lib/auth/guards";
import { ProfileForm } from "@/components/settings/ProfileForm";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { env } from "@/lib/env";
import { SettingsIcon } from "lucide-react";
import { PhoneCard } from "@/components/settings/PhoneCard";
import { GuardiansCard, type GuardianRow } from "@/components/settings/GuardiansCard";
import { createClient } from "@/lib/supabase/server";
import { maskPhone } from "@/lib/messaging/phone";
import { textSender } from "@/lib/messaging/providers";
import { MAX_GUARDIANS } from "@/lib/services/guardian.service";

export default async function StudentSettingsPage() {
  const session = await requireRole("student");
  const preferences = (session.profile as any).preferences || {};
  const supabase = await createClient();
  const [{ data: contact }, { data: guardians }] = await Promise.all([
    supabase.from("contact_channels").select("phone_e164, verified_at, sms_opt_in, whatsapp_opt_in").eq("user_id", session.user.id).maybeSingle(),
    supabase.from("guardians").select("id, name, email, relationship, status").eq("student_id", session.user.id).neq("status", "revoked").order("created_at"),
  ]);
  const sender = textSender();

  async function save(formData: FormData) {
    "use server";
    await updateStudentSettingsAction({
      displayName: String(formData.get("displayName") || ""),
      emailNotifications: formData.get("emailNotifications") === "on",
      themeDensity: formData.get("themeDensity") || "comfortable",
    });
  }

  return (
    <GenericList title="Settings" description="Personalize your profile, notifications, and display preferences." icon={SettingsIcon}>
      <ProfileForm
        profile={{
          first_name: session.profile.first_name,
          last_name: session.profile.last_name,
          avatar_url: session.profile.avatar_url,
        }}
        publicBaseUrl={`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKETS.PROFILE_IMAGES}`}
      />
      <form action={save} className="bg-surface backdrop-blur-2xl border border-line rounded-[24px] p-6 grid gap-5 max-w-2xl">
        <label className="grid gap-2 text-sm text-ink-muted">
          Display name
          <input name="displayName" defaultValue={preferences.displayName || ""} className="rounded-xl border border-line bg-surface px-4 py-3 text-ink outline-none focus:border-primary" />
        </label>
        <label className="flex items-center gap-3 text-sm text-ink-muted">
          <input name="emailNotifications" type="checkbox" defaultChecked={preferences.emailNotifications !== false} className="accent-primary" />
          Email me important course updates
        </label>
        <label className="grid gap-2 text-sm text-ink-muted">
          Interface density
          <select name="themeDensity" defaultValue={preferences.themeDensity || "comfortable"} className="rounded-xl border border-line bg-surface px-4 py-3 text-ink outline-none focus:border-primary">
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
        <button className="w-fit rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-contrast hover:bg-primary-hover">Save settings</button>
      </form>
      <PhoneCard
        textingOn={Boolean(sender)}
        whatsappOn={Boolean(sender?.channels.includes("whatsapp"))}
        initial={{
          masked: contact?.phone_e164 ? maskPhone(contact.phone_e164) : null,
          verified: Boolean(contact?.verified_at),
          sms: Boolean(contact?.sms_opt_in),
          whatsapp: Boolean(contact?.whatsapp_opt_in),
        }}
      />
      <GuardiansCard initial={(guardians || []) as GuardianRow[]} max={MAX_GUARDIANS} />
    </GenericList>
  );
}
