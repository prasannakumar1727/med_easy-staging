'use client';
import Link from 'next/link';
import { useApi, useMe } from '@/lib/hooks';
import { Async, Card, Skeleton } from '@/components/ui';
export default function Security() {
  const me = useMe();
  const canView = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const s = useApi<{ type: string; ip: string | null; createdAt: string }[]>(
    canView ? '/admin/security-events' : null,
  );
  return (
    <>
      <h1 className="text-2xl font-semibold">Security events</h1>
      {me === undefined ? (
        <Skeleton />
      ) : !canView ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Admin account required</p>
          <Link href="/login" className="inline-block text-sm font-semibold text-primary underline">
            Sign in
          </Link>
        </Card>
      ) : (
      <Async s={s} empty={(d) => d.length === 0}>
        {(d) => (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Security events</caption>
              <thead>
                <tr className="text-xs text-slate-500">
                  <th>When (IST)</th>
                  <th>Type</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {d.map((e, i) => (
                  <tr key={i} className="border-t border-brand-50">
                    <td className="py-1">
                      {new Date(e.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td>{e.type}</td>
                    <td>{e.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Async>
      )}
    </>
  );
}
