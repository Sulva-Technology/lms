import type { SupabaseLike } from './membership';

/**
 * Matric numbers for a set of people at one organisation.
 *
 * A matric number is issued by one school and lives on the membership there
 * (migration 043). Reading it off profiles, as embedded selects used to, fails
 * outright since migration 045 dropped the column.
 */
export async function matricNumbers(
  client: SupabaseLike,
  universityId: string | null | undefined,
  userIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const result = new Map<string, string>();
  if (!universityId || ids.length === 0) return result;

  const { data, error } = await client
    .from('memberships')
    .select('user_id, student_id')
    .eq('university_id', universityId)
    .in('user_id', ids);

  if (error) {
    console.error('Matric number lookup failed:', error);
    return result;
  }

  for (const row of data || []) {
    if (row.student_id) result.set(row.user_id, row.student_id);
  }
  return result;
}
