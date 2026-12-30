'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import {
  BackArrowIcon,
  CameraIcon,
  FileDocIcon,
  GalleryIcon,
  ShieldCheckIcon,
  UploadIcon,
} from '@/components/icons/MedIcons';
import { ErrorBanner } from '@/components/common/MedUi';
import { Button, Card, Notice, Skeleton } from '@/components/ui';

export default function PrescriptionUploadPage() {
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const [uploadedId, setUploadedId] = useState('');
  const [busy, setBusy] = useState(false);

  const toB64 = (f: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });

  const handleFilePick = (f: File | null) => {
    setErr('');
    setUploadedId('');
    if (!f) {
      setFile(null);
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      setErr('File is too large. Please upload a PDF, JPEG, or PNG under 5 MB.');
      return;
    }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(f.type)) {
      setErr('Unsupported file type. Choose a PDF, JPEG, or PNG file.');
      return;
    }
    setFile(f);
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ prescriptionId: string }>('/prescriptions', {
        method: 'POST',
        body: { contentBase64: await toB64(file) },
      });
      setUploadedId(r.prescriptionId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to upload prescription.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <Link
          href="/prescriptions"
          aria-label="Back to prescriptions"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-white text-ink hover:bg-mist"
        >
          <BackArrowIcon size={16} />
        </Link>
        <div>
          <h1 className="font-headings text-2xl font-bold text-ink">Upload Prescription</h1>
          <p className="text-xs text-inksoft">Reviewed by a registered pharmacist (~15 min)</p>
        </div>
      </div>

      {me === undefined ? (
        <Skeleton />
      ) : !isCustomer ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Customer account required</p>
          <p className="text-sm text-inksoft">
            Sign in with a customer account before uploading a prescription.
          </p>
          <Link
            href="/login"
            className="mt-2 inline-block rounded-xl bg-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-pine"
          >
            Sign in
          </Link>
        </Card>
      ) : (
        <Card className="space-y-5">
          {/* Upload Picker Tiles */}
          <div className="grid grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-background p-4 text-center transition-colors hover:border-primary hover:bg-mist"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-primary border border-border">
                <CameraIcon size={18} />
              </span>
              <span className="text-xs font-semibold text-ink">Camera / Photo</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-background p-4 text-center transition-colors hover:border-primary hover:bg-mist"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-primary border border-border">
                <GalleryIcon size={18} />
              </span>
              <span className="text-xs font-semibold text-ink">Gallery Image</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-background p-4 text-center transition-colors hover:border-primary hover:bg-mist"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-primary border border-border">
                <FileDocIcon size={18} />
              </span>
              <span className="text-xs font-semibold text-ink">PDF Document</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            id="rxf"
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
          />

          <div className="rounded-2xl border border-dashed border-primary/40 bg-mist/60 p-6 text-center">
            {file ? (
              <div className="space-y-1">
                <p className="font-bold text-ink">{file.name}</p>
                <p className="text-xs text-inksoft">
                  {(file.size / 1024).toFixed(0)} KB · {file.type}
                </p>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="mt-2 text-xs font-semibold text-critical underline"
                >
                  Choose a different file
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <UploadIcon size={24} className="mx-auto text-primary" />
                <p className="text-sm font-semibold text-ink">
                  Select a clear PDF, JPEG, or PNG (max 5 MB)
                </p>
                <p className="text-xs text-inksoft">
                  Include doctor name, registration number, date, and medicine strengths.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-background p-3.5 text-xs text-inksoft">
            <ShieldCheckIcon size={16} className="mt-0.5 shrink-0 text-primary" />
            <span>
              Your file is validated server-side, stored privately, and visible only to you and the
              verified pharmacist reviewing your order.
            </span>
          </div>

          <ErrorBanner message={err} />

          {uploadedId ? (
            <div className="space-y-3 rounded-xl border border-[#bde2c8] bg-successbg p-4 text-sm text-success">
              <p className="font-bold">Prescription uploaded successfully</p>
              <p className="text-xs">
                Reference ID:{' '}
                <code className="select-all rounded bg-white px-2 py-0.5 font-mono text-ink">
                  {uploadedId}
                </code>
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href="/cart"
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-pine"
                >
                  Go to Cart
                </Link>
                <Link
                  href="/prescriptions"
                  className="rounded-xl border border-primary bg-white px-4 py-2 text-xs font-semibold text-primary hover:bg-mist"
                >
                  View Saved Prescriptions
                </Link>
              </div>
            </div>
          ) : (
            <Button disabled={!file || busy} onClick={() => void upload()} className="w-full py-3">
              {busy ? 'Uploading securely…' : 'Upload Prescription'}
            </Button>
          )}

          <Notice>
            No automatic approval: a licensed pharmacist reviews every uploaded prescription.
          </Notice>
        </Card>
      )}
    </div>
  );
}
