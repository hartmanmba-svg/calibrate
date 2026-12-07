'use client'

import { useFormState, useFormStatus } from 'react-dom'
import { updateStudySettings, type StudySettingsState } from '@/app/actions/study-settings'

function SaveButton() {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      disabled={pending}
      className="bg-teal/15 border border-teal/40 hover:bg-teal/25 text-teal font-heading text-sm px-4 py-2 rounded-lg transition disabled:opacity-50"
    >
      {pending ? 'Saving' : 'Save'}
    </button>
  )
}

export function StudySettingsForm({
  newPerDay,
  examDate,
  suggestedPerDay,
}: {
  newPerDay: number
  examDate: string | null
  suggestedPerDay: number | null
}) {
  const [state, action] = useFormState<StudySettingsState, FormData>(updateStudySettings, null)

  return (
    <form action={action} className="flex flex-wrap items-end gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="font-body text-xs text-muted">New cards per day</span>
        <input
          name="newPerDay"
          type="number"
          min={0}
          max={200}
          defaultValue={newPerDay}
          className="w-28 bg-dark border border-[rgba(255,255,255,0.10)] rounded-lg px-3 py-2 font-heading text-white focus:border-teal outline-none"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="font-body text-xs text-muted">CNIM exam date (optional)</span>
        <input
          name="examDate"
          type="date"
          defaultValue={examDate ?? ''}
          className="bg-dark border border-[rgba(255,255,255,0.10)] rounded-lg px-3 py-2 font-body text-white focus:border-teal outline-none [color-scheme:dark]"
        />
      </label>
      <SaveButton />
      {suggestedPerDay !== null && suggestedPerDay !== newPerDay && (
        <p className="w-full font-body text-xs text-muted">
          Your exam date calls for about <span className="text-white">{suggestedPerDay}</span> new cards a day.
        </p>
      )}
      {state && (
        <p className={`w-full font-body text-xs ${state.ok ? 'text-green' : 'text-red'}`}>{state.message}</p>
      )}
    </form>
  )
}
