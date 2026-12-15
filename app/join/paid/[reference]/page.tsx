import { AuthLayout } from "@/components/auth/AuthLayout"
import { FormError } from "@/components/auth/fields"
import { PaymentStatus } from "@/components/join/PaymentStatus"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getTenantBrand } from "@/lib/tenant/brand"
import { formatMoney } from "@/lib/payments/providers"
import { PaymentService, type ConfirmResult } from "@/lib/services/payment.service"

export const dynamic = "force-dynamic"

/**
 * Where the payment provider sends the student back. The query string is not
 * trusted: the page asks the provider directly whether this reference is paid,
 * and only then admits the student (the webhook may already have done so).
 */
export default async function PaymentReturnPage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ reference }, query, brand] = await Promise.all([params, searchParams, getTenantBrand()])
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const admin = createAdminClient()
  const service = new PaymentService(admin)
  const payment = /^[A-Za-z0-9.=-]{8,100}$/.test(reference) ? await service.byReference(reference) : null

  if (!user || !payment || payment.student_id !== user.id) {
    return (
      <AuthLayout brand={brand ?? undefined} title="Payment" subtitle="Sign in with the account you paid from.">
        <FormError>We could not find that payment for this account.</FormError>
      </AuthLayout>
    )
  }

  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null
  let result: ConfirmResult | null = null
  try {
    result = await service.confirm(reference, { transactionId: first(query.transaction_id) })
  } catch (error) {
    console.error("[payments] return confirm failed", error)
  }

  const { data: section } = payment.course_section_id
    ? await admin.from("course_sections").select("course_id, courses(title)").eq("id", payment.course_section_id).maybeSingle()
    : { data: null }
  const course: any = Array.isArray(section?.courses) ? section?.courses[0] : section?.courses
  const courseTitle = course?.title || "your class"

  const cancelled = first(query.cancelled) === "1" || first(query.status) === "cancelled"
  const state = result?.status === "paid" ? "paid" : result?.status === "failed" ? "failed" : cancelled ? "cancelled" : "pending"

  return (
    <AuthLayout brand={brand ?? undefined} title={state === "paid" ? "Welcome to the class" : "Payment"}>
      <PaymentStatus
        state={state}
        amountLabel={formatMoney(Number(payment.amount_minor), payment.currency)}
        courseTitle={courseTitle}
        courseHref={result?.status === "paid" && result.courseId ? `/student/courses/${result.courseId}` : null}
        retryHref="/join"
      />
    </AuthLayout>
  )
}
