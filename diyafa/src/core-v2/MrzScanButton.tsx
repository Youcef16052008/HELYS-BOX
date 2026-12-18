import { useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import type { PoliceIdDocType } from '../../../core/operations/police-form.ts';

export interface MrzPrefillFields {
  lastName: string;
  firstName: string;
  idDocNumber: string;
  idDocType: '' | PoliceIdDocType;
  nationality: string;
  birthDate: string;
}

interface RawOcrIdentityResponse {
  ok?: boolean;
  error?: string;
  message?: string;
  result?: {
    fields?: {
      lastName?: string;
      firstName?: string;
      idNumber?: string;
      idType?: string;
      nationality?: string;
      birthDate?: string;
    };
  };
}

export function extractMrzPrefillFields(payload: RawOcrIdentityResponse): MrzPrefillFields {
  const f = payload?.result?.fields ?? {};
  const rawType = String(f.idType ?? '').trim().toLowerCase();
  let idDocType: '' | PoliceIdDocType = '';
  if (rawType === 'passport') idDocType = 'PASSPORT';
  else if (rawType === 'cin' || rawType === 'cni') idDocType = 'CNI';

  return {
    lastName: String(f.lastName ?? '').trim(),
    firstName: String(f.firstName ?? '').trim(),
    idDocNumber: String(f.idNumber ?? '').trim(),
    idDocType,
    nationality: String(f.nationality ?? '').trim(),
    birthDate: String(f.birthDate ?? '').trim(),
  };
}

async function fileToNormalizedImagePayload(
  file: File,
  enhanceContrast = true
): Promise<{
  imageBase64: string;
  mimeType: string;
}> {
  const allowedMimes = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/bmp',
  ]);
  const maxBytes = 3.5 * 1024 * 1024;
  const maxEdge = 1800;

  // For modest PNG/JPEG files we can still downscale oversized camera photos via canvas
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.readAsDataURL(file);
  });

  if (!enhanceContrast && file.size <= maxBytes && allowedMimes.has(file.type)) {
    // Check natural dimensions only if > 800 KB to avoid blurring already-crisp small MRZ images
    if (file.size <= 800 * 1024) {
      return {
        imageBase64: dataUrl.includes(',') ? dataUrl.split(',').pop() ?? '' : dataUrl,
        mimeType: file.type,
      };
    }
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas indisponible pour prÃ©parer la photo.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      if (enhanceContrast) {
        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;
        const factor = 1.45;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const adj = Math.min(255, Math.max(0, Math.round((lum - 128) * factor + 128)));
          d[i] = adj;
          d[i + 1] = adj;
          d[i + 2] = adj;
        }
        ctx.putImageData(imgData, 0, 0);
      }
      const outUrl = canvas.toDataURL('image/jpeg', 0.92);
      resolve({
        imageBase64: outUrl.split(',').pop() ?? '',
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () => reject(new Error('Format image non reconnu. Utilisez JPG ou PNG.'));
    img.src = dataUrl;
  });
}

interface MrzScanButtonProps {
  disabled?: boolean;
  compact?: boolean;
  onScanned: (fields: MrzPrefillFields) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function MrzScanButton({
  disabled = false,
  compact = false,
  onScanned,
  onNotify,
}: MrzScanButtonProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [scanning, setScanning] = useState(false);
  const [enhanceContrast, setEnhanceContrast] = useState(true);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanning(true);
    try {
      const { imageBase64, mimeType } = await fileToNormalizedImagePayload(file, enhanceContrast);
      const res = await fetch('/api/ocr', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          languages: ['en'],
          docHint: 'identity',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RawOcrIdentityResponse;
      if (!res.ok) {
        throw new Error(data.message || `Erreur OCR (${res.status}).`);
      }

      const fields = extractMrzPrefillFields(data);
      const filledCount = [
        fields.lastName,
        fields.firstName,
        fields.idDocNumber,
        fields.nationality,
        fields.birthDate,
      ].filter(Boolean).length;

      if (filledCount === 0) {
        onNotify(
          'err',
          'Aucune bande MRZ dÃ©tectÃ©e. Prenez une photo nette du bas du passeport ou du dos de la CNI.'
        );
        return;
      }

      onScanned(fields);
      onNotify(
        'ok',
        `MRZ lu (${filledCount} champ(s) prÃ©-rempli(s)) â€” vÃ©rifiez les informations avant de valider.`
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Ã‰chec du scan MRZ.');
    } finally {
      setScanning(false);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
        data-testid="mrz-file-input"
      />
      <button
        type="button"
        disabled={disabled || scanning}
        onClick={() => inputRef.current?.click()}
        data-testid="mrz-scan-button"
        title="BÃªta hors-ligne : scanne la bande MRZ (passeport ou dos de CNI biomÃ©trique) et prÃ©-remplit sans enregistrer"
        className={`${
          compact ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs'
        } rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-2)] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50`}
      >
        {scanning ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
        ) : (
          <Camera className="w-3.5 h-3.5 text-teal-700" />
        )}
        <span>{scanning ? 'Lecture MRZ...' : 'Scanner MRZ (Photo / CamÃ©ra)'}</span>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          BÃªta
        </span>
      </button>
      <label className="inline-flex items-center gap-1 text-[11px] opacity-75 cursor-pointer ms-2">
        <input
          type="checkbox"
          checked={enhanceContrast}
          onChange={(e) => setEnhanceContrast(e.target.checked)}
        />
        <span>Contraste MRZ</span>
      </label>
    </>
  );
}
