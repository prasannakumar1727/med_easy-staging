'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Async, Button, Card, ErrorBox } from '@/components/ui';
export default function Action() {
  const { token } = useParams<{ token: string }>();
  const s = useApi<{ orderId: string }>(`/whatsapp/actions/${token}`);
  const [done, setDone] = useState('');
  const [err, setErr] = useState<Error | null>(null);
  const go = async (decision: 'ACCEPT' | 'REJECT') => {
    try {
      await api(`/whatsapp/actions/${token}`, { method: 'POST', body: { decision } });
      setDone(decision === 'ACCEPT' ? 'Order accepted.' : 'Order rejected.');
    } catch (e) {
      setErr(e as Error);
    }
  };
  return (
    <>
      <h1 className="text-2xl font-semibold">Review new order</h1>
      {s.error?.status === 401 && (
        <Card>
          Please{' '}
          <Link className="underline" href="/login">
            sign in
          </Link>{' '}
          with your pharmacy account, then reopen this link.
        </Card>
      )}
      {s.error && s.error.status !== 401 && <ErrorBox error={s.error} />}
      {s.data && (
        <Card className="space-y-3">
          <p className="text-sm">
            A new order is waiting for your pharmacy. Open the dashboard to see its items.
          </p>
          {done ? (
            <p role="status" className="font-medium">
              {done}
            </p>
          ) : (
            <div className="flex gap-2">
              <Button onClick={() => go('ACCEPT')}>Accept</Button>
              <Button variant="danger" onClick={() => go('REJECT')}>
                Reject
              </Button>
            </div>
          )}
          {err && <ErrorBox error={err} />}
          <Link className="text-sm underline" href="/pharmacy">
            Open dashboard
          </Link>
        </Card>
      )}
      {s.loading && <Async s={s}>{() => null}</Async>}
    </>
  );
}
