import { AuthLayout } from "@/components/auth/AuthLayout"
import { JoinClassForm } from "@/components/join/JoinClassForm"
import { loadJoinPage } from "@/lib/join/page-data"

export default async function JoinPage() {
  const { brand, askForName, firstName, lastName } = await loadJoinPage()

  return (
    <AuthLayout
      brand={brand ?? undefined}
      title="Join a class"
      subtitle="Enter the code your teacher shared. You will be in the class straight away."
    >
      <JoinClassForm askForName={askForName} initialFirstName={firstName} initialLastName={lastName} />
    </AuthLayout>
  )
}
