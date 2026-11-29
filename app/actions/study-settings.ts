'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const schema = z.object({
  newPerDay: z.coerce.number().int().min(0).max(200),
  examDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(''))
    .optional(),
})

export type StudySettingsState = { ok: boolean; message: string } | null

export async function updateStudySettings(
  _prev: StudySettingsState,
  formData: FormData
): Promise<StudySettingsState> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: 'Sign in again to save.' }

  const parsed = schema.safeParse({
    newPerDay: formData.get('newPerDay'),
    examDate: formData.get('examDate') ?? '',
  })
  if (!parsed.success) return { ok: false, message: 'New cards per day must be 0–200.' }

  const admin = createAdminClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (admin.from('profiles') as any)
    .update({
      new_cards_per_day: parsed.data.newPerDay,
      exam_date: parsed.data.examDate || null,
    })
    .eq('id', user.id)

  if (error) {
    const pending = /new_cards_per_day|exam_date/.test(error.message)
    return {
      ok: false,
      message: pending
        ? 'Study settings need the latest database migration (20261129000000_srs_engine_v2).'
        : 'Could not save settings.',
    }
  }

  revalidatePath('/study')
  return { ok: true, message: 'Saved.' }
}
