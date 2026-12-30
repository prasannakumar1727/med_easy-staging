import type { FieldErrors, FieldValues, Resolver } from 'react-hook-form';
import type { ZodType } from 'zod';

/** Minimal react-hook-form resolver for zod (avoids a peer-dependency mismatch with @hookform/resolvers). */
export function zodResolver<T extends FieldValues>(schema: ZodType<T>): Resolver<T> {
  return async (values) => {
    const r = schema.safeParse(values);
    if (r.success) return { values: r.data, errors: {} };
    const errors: Record<string, { type: string; message: string }> = {};
    for (const i of r.error.issues) {
      const k = i.path.join('.') || 'root';
      if (!errors[k]) errors[k] = { type: i.code, message: i.message };
    }
    return { values: {}, errors: errors as FieldErrors<T> };
  };
}
