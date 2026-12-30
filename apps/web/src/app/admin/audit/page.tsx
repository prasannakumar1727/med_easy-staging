'use client';
import Link from 'next/link';
import { useApi, useMe } from '@/lib/hooks';
import { Async, Card, Skeleton } from '@/components/ui';
export default function Audit() {
  const me = useMe();
  const canView = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const s = useApi<{ id: string; action: string; entityType: string; createdAt: string }[]>(
    canView ? '/admin/audit' : null,
  );
  return (
    <>
      <h1 className="text-2xl font-semibold">Audit events</h1>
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
              <caption className="sr-only">Audit events</caption>
              <thead>
                <tr className="text-xs text-slate-500">
                  <th>When (IST)</th>
                  <th>Action</th>
                  <th>Entity</th>
                </tr>
              </thead>
              <tbody>
                {d.map((e) => (
                  <tr key={e.id} className="border-t border-brand-50">
                    <td className="py-1">
                      {new Date(e.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td>{e.action}</td>
                    <td>{e.entityType}</td>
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
