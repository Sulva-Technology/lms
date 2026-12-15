"use client"

import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { Loader2, Lock, MessageSquare, Send, Trash2 } from "lucide-react"
import {
  addAnnouncementCommentAction,
  addPrivateCommentAction,
  removeAnnouncementCommentAction,
} from "@/app/actions/comments"
import type { CommentView } from "@/lib/services/comment.service"

type Target =
  | { kind: "announcement"; announcementId: string }
  | { kind: "private"; assignmentId: string; studentId: string }

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

/**
 * A conversation: class comments under an announcement, or the private thread
 * between one student and their lecturers on an assignment. New messages
 * appear immediately and roll back with a visible error if the server refuses.
 */
export function CommentThread({
  target,
  initialComments,
  canModerate = false,
  collapsed = false,
  emptyLabel,
}: {
  target: Target
  initialComments: CommentView[]
  canModerate?: boolean
  /** Class comments start folded under a count so a feed stays scannable. */
  collapsed?: boolean
  emptyLabel?: string
}) {
  const [comments, setComments] = React.useState(initialComments)
  const [open, setOpen] = React.useState(!collapsed || initialComments.length > 0 && initialComments.length <= 2)
  const [draft, setDraft] = React.useState("")
  const [sending, setSending] = React.useState(false)
  const [error, setError] = React.useState("")
  const isPrivate = target.kind === "private"
  const inputId = React.useId()

  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    setError("")
    const result =
      target.kind === "announcement"
        ? await addAnnouncementCommentAction(target.announcementId, body)
        : await addPrivateCommentAction(target.assignmentId, target.studentId, body)
    setSending(false)
    if ("comment" in result && result.comment) {
      const comment = result.comment
      setComments((list) => [...list, comment])
      setDraft("")
    } else setError(("error" in result && result.error) || "Could not send.")
  }

  const remove = async (id: string) => {
    const before = comments
    setComments((list) => list.filter((comment) => comment.id !== id))
    const result = await removeAnnouncementCommentAction(id)
    if (result.error) {
      setComments(before)
      setError(result.error)
    }
  }

  const label = isPrivate ? "Private comments" : `${comments.length} class comment${comments.length === 1 ? "" : "s"}`

  return (
    <section className="mt-4 border-t border-line pt-4" aria-label={isPrivate ? "Private comments" : "Class comments"}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex items-center gap-2 rounded-md text-sm font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      >
        {isPrivate ? <Lock size={15} aria-hidden /> : <MessageSquare size={15} aria-hidden />}
        {label}
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="overflow-hidden"
          >
            {isPrivate ? (
              <p className="mt-2 text-xs text-ink-subtle">Only you and your lecturers can see this conversation.</p>
            ) : null}
            <ul className="mt-3 space-y-3">
              <AnimatePresence initial={false}>
                {comments.length === 0 ? (
                  <motion.li key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-ink-subtle">
                    {emptyLabel || (isPrivate ? "No messages yet. Ask your lecturer anything about this work." : "No comments yet.")}
                  </motion.li>
                ) : null}
                {comments.map((comment, index) => (
                  <motion.li
                    key={comment.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 6) * 0.03 } }}
                    exit={{ opacity: 0, x: -12 }}
                    className="group flex gap-3"
                  >
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary"
                      aria-hidden
                    >
                      {initials(comment.authorName)}
                    </span>
                    <div className="min-w-0 flex-1 rounded-card bg-surface-muted px-3 py-2">
                      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="font-semibold text-ink">{comment.mine ? "You" : comment.authorName}</span>
                        <time className="text-xs text-ink-subtle" dateTime={comment.createdAt}>
                          {when(comment.createdAt)}
                        </time>
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-ink-muted">{comment.body}</p>
                    </div>
                    {!isPrivate && (comment.mine || canModerate) ? (
                      <button
                        type="button"
                        onClick={() => remove(comment.id)}
                        aria-label="Remove comment"
                        className="self-start rounded-md p-1.5 text-ink-subtle opacity-100 transition hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>

            <form onSubmit={send} className="mt-3 flex items-end gap-2">
              <label htmlFor={inputId} className="sr-only">
                {isPrivate ? "Write a private message" : "Add a class comment"}
              </label>
              <textarea
                id={inputId}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send(event)
                }}
                rows={1}
                maxLength={4000}
                placeholder={isPrivate ? "Write a private message…" : "Add a class comment…"}
                className="min-h-11 flex-1 resize-y rounded-control border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              <motion.button
                type="submit"
                whileTap={{ scale: 0.92 }}
                disabled={sending || !draft.trim()}
                aria-label="Send"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-primary text-primary-contrast transition-colors hover:bg-primary-hover disabled:opacity-40"
              >
                {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
              </motion.button>
            </form>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  )
}
