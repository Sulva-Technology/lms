import { BookOpen } from "lucide-react"
import { AuthLayout } from "@/components/auth/AuthLayout"
import { FormError } from "@/components/auth/fields"
import { JoinClassForm } from "@/components/join/JoinClassForm"
import { loadJoinPage } from "@/lib/join/page-data"

export default async function JoinByLinkPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const { brand, askForName, firstName, lastName, preview, previewError } = await loadJoinPage(code)

  return (
    <AuthLayout
      brand={brand ?? undefined}
      title={preview ? `Join ${preview.courseCode}` : "Join a class"}
      subtitle={preview ? "Check this is the class your teacher meant, then join." : "Enter the code your teacher shared."}
    >
      {preview ? (
        <div className="mb-6 flex items-start gap-3 rounded-card border border-line bg-surface p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <BookOpen size={19} aria-hidden />
          </span>
          <div>
            <p className="font-semibold text-ink">{preview.courseTitle}</p>
            <p className="text-sm text-ink-muted">
              {preview.sectionName}
              {preview.teacherName ? ` · ${preview.teacherName}` : ""}
            </p>
          </div>
        </div>
      ) : previewError ? (
        <div className="mb-6">
          <FormError>{previewError}</FormError>
        </div>
      ) : null}
      <JoinClassForm
        initialCode={preview ? code.toUpperCase() : ""}
        askForName={askForName}
        initialFirstName={firstName}
        initialLastName={lastName}
      />
    </AuthLayout>
  )
}
