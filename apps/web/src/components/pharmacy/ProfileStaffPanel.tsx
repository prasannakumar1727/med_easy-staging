'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Notice,
  SectionHeading,
} from '@/components/ui';

interface Pharmacy {
  id: string;
  name: string;
  city: string;
  pincode: string;
  servicePincodes: string[];
  verificationStatus: string;
}
interface StaffMember {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  roleName: string;
  active: boolean;
}

export function ProfileStaffPanel({ enabled }: { enabled: boolean }) {
  const me = useMe();
  const profile = useApi<Pharmacy[]>(enabled ? '/pharmacy/profile' : null);
  const canManageStaff = me?.roles.includes('PHARMACY_OWNER') ?? false;
  const [pharmacyId, setPharmacyId] = useState('');
  const [form, setForm] = useState({ name: '', city: '', pincode: '', servicePincodes: '' });
  const [email, setEmail] = useState('');
  const [roleName, setRoleName] = useState('PHARMACY_MANAGER');
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const pharmacy = profile.data?.find((item) => item.id === pharmacyId) ?? profile.data?.[0];
  const staff = useApi<StaffMember[]>(
    enabled && pharmacy && canManageStaff
      ? `/pharmacy/staff?pharmacyId=${encodeURIComponent(pharmacy.id)}`
      : null,
  );

  useEffect(() => {
    if (!pharmacyId && profile.data?.[0]) setPharmacyId(profile.data[0].id);
  }, [pharmacyId, profile.data]);
  useEffect(() => {
    if (!pharmacy) return;
    setForm({
      name: pharmacy.name,
      city: pharmacy.city,
      pincode: pharmacy.pincode,
      servicePincodes: pharmacy.servicePincodes.join(', '),
    });
  }, [pharmacy]);

  if (!enabled) return null;

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!pharmacy) return;
    setError(null);
    setNotice('');
    setSaving(true);
    try {
      await api('/pharmacy/profile', {
        method: 'PUT',
        body: {
          pharmacyId: pharmacy.id,
          name: form.name,
          city: form.city,
          pincode: form.pincode,
          servicePincodes: form.servicePincodes
            .split(',')
            .map((code) => code.trim())
            .filter(Boolean),
        },
      });
      setNotice('Pharmacy profile saved.');
      profile.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to save pharmacy profile.'));
    } finally {
      setSaving(false);
    }
  };

  const addStaff = async (event: FormEvent) => {
    event.preventDefault();
    if (!pharmacy) return;
    setError(null);
    setNotice('');
    setSaving(true);
    try {
      await api('/pharmacy/staff', {
        method: 'POST',
        body: { pharmacyId: pharmacy.id, email, roleName },
      });
      setEmail('');
      setNotice('Staff membership added.');
      staff.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to add staff member.'));
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async (member: StaffMember) => {
    if (!window.confirm(`Deactivate ${member.fullName} from this pharmacy?`)) return;
    setError(null);
    setNotice('');
    try {
      await api(`/pharmacy/staff/${member.id}/deactivate`, { method: 'POST' });
      setNotice(`${member.fullName} was removed from this pharmacy.`);
      staff.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to update staff membership.'));
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-headings text-lg font-bold text-ink">Pharmacy profile & staff</h2>
        <p className="text-xs text-inksoft">
          Manage the pharmacy details used by the marketplace and staff memberships for your
          account.
        </p>
      </div>
      {error && <ErrorBox error={error} />}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}
      <Async s={profile} empty={(items) => items.length === 0}>
        {(items) => {
          const current = items.find((item) => item.id === pharmacyId) ?? items[0];
          return (
            <>
              {items.length > 1 && (
                <label className="block max-w-lg space-y-1 text-sm font-medium">
                  Pharmacy
                  <select
                    value={current.id}
                    onChange={(event) => {
                      setPharmacyId(event.target.value);
                      setNotice('');
                    }}
                    className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                  >
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid items-start gap-4 xl:grid-cols-2">
                <Card>
                  <SectionHeading
                    title="Profile details"
                    action={
                      <Badge tone={current.verificationStatus === 'VERIFIED' ? 'green' : 'amber'}>
                        {current.verificationStatus.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                    }
                  />
                  <form className="space-y-4" onSubmit={(event) => void saveProfile(event)}>
                    <Field
                      label="Pharmacy name"
                      value={form.name}
                      onChange={(event) => setForm({ ...form, name: event.target.value })}
                      minLength={2}
                      maxLength={160}
                      required
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field
                        label="City"
                        value={form.city}
                        onChange={(event) => setForm({ ...form, city: event.target.value })}
                        maxLength={80}
                        required
                      />
                      <Field
                        label="Primary PIN code"
                        value={form.pincode}
                        onChange={(event) => setForm({ ...form, pincode: event.target.value })}
                        pattern="[0-9]{6}"
                        maxLength={6}
                        required
                      />
                    </div>
                    <label className="block space-y-1 text-sm font-medium">
                      Service PIN codes
                      <textarea
                        value={form.servicePincodes}
                        onChange={(event) =>
                          setForm({ ...form, servicePincodes: event.target.value })
                        }
                        rows={3}
                        maxLength={700}
                        placeholder="Comma-separated six-digit PIN codes"
                        className="w-full rounded-lg border border-slate-200 p-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                      />
                    </label>
                    <Notice>
                      Pharmacy verification and order eligibility are enforced by the API. All
                      profile changes are recorded in the pharmacy audit trail.
                    </Notice>
                    <Button type="submit" disabled={saving}>
                      {saving ? 'Saving…' : 'Save pharmacy profile'}
                    </Button>
                  </form>
                </Card>

                <Card>
                  <SectionHeading
                    title="Staff memberships"
                    detail="Optional additional team members; Pharmacy Owner manages all operations by default."
                  />
                  {!canManageStaff ? (
                    <p className="text-sm text-slate-600">
                      Only a pharmacy owner can manage staff memberships.
                    </p>
                  ) : (
                    <>
                      <Async s={staff} empty={(members) => members.length === 0}>
                        {(members) => (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[400px] text-left text-sm">
                              <caption className="sr-only">Pharmacy staff members</caption>
                              <thead>
                                <tr className="border-b border-slate-100 text-xs text-slate-500">
                                  <th className="pb-2 font-medium">Staff member</th>
                                  <th className="pb-2 font-medium">Role</th>
                                  <th className="pb-2 text-right font-medium">Membership</th>
                                </tr>
                              </thead>
                              <tbody>
                                {members.map((member) => (
                                  <tr
                                    key={member.id}
                                    className="border-b border-slate-50 last:border-0"
                                  >
                                    <td className="py-3">
                                      <p className="font-medium">{member.fullName}</p>
                                      <p className="text-xs text-slate-500">{member.email}</p>
                                    </td>
                                    <td className="py-3 text-xs">
                                      {member.roleName.replaceAll('_', ' ').toLowerCase()}
                                    </td>
                                    <td className="py-3 text-right">
                                      {member.active ? (
                                        <Button
                                          variant="ghost"
                                          disabled={member.userId === me?.userId}
                                          onClick={() => void deactivate(member)}
                                        >
                                          Deactivate
                                        </Button>
                                      ) : (
                                        <Badge tone="slate">Inactive</Badge>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </Async>
                      <form
                        className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_auto]"
                        onSubmit={(event) => void addStaff(event)}
                      >
                        <div className="space-y-3">
                          <Field
                            label="Staff account email"
                            type="email"
                            autoComplete="email"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            maxLength={254}
                            required
                          />
                          <label className="block space-y-1 text-sm font-medium">
                            Pharmacy role
                            <select
                              value={roleName}
                              onChange={(event) => setRoleName(event.target.value)}
                              className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                            >
                              <option value="PHARMACY_MANAGER">Pharmacy manager</option>
                              <option value="PHARMACIST">Pharmacist</option>
                              <option value="INVENTORY_STAFF">Inventory staff</option>
                            </select>
                          </label>
                        </div>
                        <div className="flex items-end">
                          <Button type="submit" disabled={saving}>
                            {saving ? 'Saving…' : 'Add staff'}
                          </Button>
                        </div>
                      </form>
                    </>
                  )}
                </Card>
              </div>
            </>
          );
        }}
      </Async>
    </div>
  );
}
