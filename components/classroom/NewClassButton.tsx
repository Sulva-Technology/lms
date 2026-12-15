"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Plus } from "lucide-react"
import { createClassAction } from "@/app/actions/classroom"
import { Field, FormError, SubmitButton, TextInput } from "@/components/auth/fields"
import { Modal } from "@/components/ui/modal"

/** Shown only to the owner of a free classroom, who adds classes directly. */
export function NewClassButton() {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [error, setError] = React.useState("")
  const [loading, setLoading] = React.useState(false)

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setLoading(true)
    const result = await createClassAction(new FormData(event.currentTarget))
    if (result.error || !result.redirectTo) {
      setLoading(false)
      return setError(result.error || "We could not create that class.")
    }
    router.push(result.redirectTo)
    router.refresh()
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] bg-primary px-5 text-sm font-semibold text-primary-contrast transition-all hover:-translate-y-px hover:bg-primary-hover active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      >
        <Plus size={16} aria-hidden /> New class
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="New class">
        <form onSubmit={submit} className="space-y-5">
          <FormError>{error}</FormError>
          <Field label="Class name" htmlFor="new-class-title">
            <TextInput id="new-class-title" name="title" required minLength={2} maxLength={80} placeholder="Mathematics, SS 1" autoFocus />
          </Field>
          <Field label="Course code (optional)" htmlFor="new-class-code" hint="Left blank, one is made from the name.">
            <TextInput id="new-class-code" name="code" maxLength={12} placeholder="MTH101" className="uppercase" />
          </Field>
          <SubmitButton loading={loading}>{loading ? "Creating class" : "Create class"}</SubmitButton>
        </form>
      </Modal>
    </>
  )
}
