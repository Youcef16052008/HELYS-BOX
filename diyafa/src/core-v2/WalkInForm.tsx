import { useState } from 'react';
import { addDaysIso, apiRequest } from './api';
import type { BootstrapPayload } from './api';
import { MrzScanButton } from './MrzScanButton';
import type { MrzPrefillFields } from './MrzScanButton';

interface WalkInFormProps {
  bootstrap: BootstrapPayload;
  cleanVacantRooms: BootstrapPayload['rooms'];
  onCreated: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function WalkInForm({
  bootstrap,
  cleanVacantRooms,
  onCreated,
  onNotify,
}: WalkInFormProps) {
  const bdate = bootstrap.hotelState.currentBusinessDate;
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [idDocType, setIdDocType] = useState<'' | 'CNI' | 'PASSPORT' | 'PERMIS'>('');
  const [idDocNumber, setIdDocNumber] = useState('');
  const [nationality, setNationality] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [mrzScanned, setMrzScanned] = useState(false);
  const [roomId, setRoomId] = useState<number>(cleanVacantRooms[0]?.id ?? 0);
  const [nights, setNights] = useState(1);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [ratePlanId, setRatePlanId] = useState<number>(bootstrap.ratePlans[0]?.id ?? 1);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHEQUE'>('CASH');
  const [paymentReference, setPaymentReference] = useState('');

  function handleMrzScanned(fields: MrzPrefillFields) {
    if (fields.lastName) setLastName(fields.lastName);
    if (fields.firstName) setFirstName(fields.firstName);
    if (fields.idDocType) setIdDocType(fields.idDocType);
    if (fields.idDocNumber) setIdDocNumber(fields.idDocNumber);
    if (fields.nationality) setNationality(fields.nationality);
    if (fields.birthDate) setBirthDate(fields.birthDate);
    setMrzScanned(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const room = cleanVacantRooms.find((r) => r.id === roomId) ?? cleanVacantRooms[0];
    if (!room) {
      onNotify('err', 'Aucune chambre propre disponible pour un Walk-in.');
      return;
    }
    const requiresRef = paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE';
    if (requiresRef && !paymentReference.trim()) {
      onNotify('err', 'RÃ©fÃ©rence obligatoire pour un chÃ¨que ou un virement.');
      return;
    }
    try {
      const out = await apiRequest<{
        reservationId?: number;
        confirmationNo: string;
        roomNumber: string;
      }>('/walk-in', {
        method: 'POST',
        body: JSON.stringify({
          newGuest: {
            lastName,
            firstName,
            nationality: nationality.trim() || undefined,
            idDocType: idDocType || undefined,
            idDocNumber: idDocNumber.trim() || undefined,
          },
          departureDate: addDaysIso(bdate, nights),
          adults,
          children,
          roomTypeId: room.roomTypeId,
          roomId: room.id,
          ratePlanId: ratePlanId || bootstrap.ratePlans[0]?.id || 1,
          paymentMethod,
          paymentReference: requiresRef ? paymentReference.trim() : undefined,
        }),
      });
      if (birthDate.trim() && out.reservationId) {
        await apiRequest(`/police/reservations/${out.reservationId}`, {
          method: 'PATCH',
          body: JSON.stringify({ birthDate: birthDate.trim() }),
        }).catch(() => {});
      }
      onNotify('ok', `Walk-in confirmÃ© (${out.confirmationNo}) en chambre ${out.roomNumber}.`);
      setLastName('');
      setFirstName('');
      setIdDocType('');
      setIdDocNumber('');
      setNationality('');
      setBirthDate('');
      setPaymentReference('');
      setMrzScanned(false);
      onCreated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur Walk-in.');
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--hc-text-2)]">
          Enregistrement Walk-in rapide â€” saisie manuelle ou prÃ©-remplissage MRZ
        </span>
        <MrzScanButton compact onScanned={handleMrzScanned} onNotify={onNotify} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Nom</label>
          <input
            required
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="ex. Benkhelil"
            className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">PrÃ©nom</label>
          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="ex. Nabil"
            className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Chambre propre</label>
          <select
            value={roomId || cleanVacantRooms[0]?.id || ''}
            onChange={(e) => setRoomId(Number(e.target.value))}
            className="w-full h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
          >
            {cleanVacantRooms.map((r) => (
              <option key={r.id} value={r.id}>
                Ch. {r.roomNumber} Â· {r.roomTypeCode} ({r.hkStatus})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Nuits</label>
          <input
            type="number"
            min={1}
            max={30}
            value={nights}
            onChange={(e) => setNights(Number(e.target.value))}
            className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Adultes</label>
          <select
            value={adults}
            onChange={(e) => setAdults(Number(e.target.value))}
            className="w-full h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)] font-mono-num"
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Enfants</label>
          <select
            value={children}
            onChange={(e) => setChildren(Number(e.target.value))}
            className="w-full h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)] font-mono-num"
          >
            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Tarif</label>
          <select
            value={ratePlanId}
            onChange={(e) => setRatePlanId(Number(e.target.value))}
            className="w-full h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
          >
            {bootstrap.ratePlans.map((rp) => (
              <option key={rp.id} value={rp.id}>
                {rp.code} Â· {rp.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">RÃ¨glement</label>
          <select
            value={paymentMethod}
            onChange={(e) =>
              setPaymentMethod(e.target.value as 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHEQUE')
            }
            className="w-full h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
          >
            <option value="CASH">EspÃ¨ces</option>
            <option value="CARD">Carte CIB / Edahabia</option>
            <option value="BANK_TRANSFER">Virement bancaire</option>
            <option value="CHEQUE">ChÃ¨que</option>
          </select>
        </div>
        {(paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE') && (
          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">RÃ©fÃ©rence *</label>
            <input
              required
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="NÂ° chÃ¨que / virement"
              className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
            />
          </div>
        )}
        <button
          type="submit"
          className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium whitespace-nowrap"
        >
          CrÃ©er et installer
        </button>
      </div>

      {mrzScanned && (
        <div
          data-testid="walkin-mrz-review"
          className="pt-3 border-t border-[var(--hc-border)] grid grid-cols-1 md:grid-cols-4 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">PiÃ¨ce (MRZ)</label>
            <input
              value={idDocNumber}
              onChange={(e) => setIdDocNumber(e.target.value)}
              placeholder="NÂ° piÃ¨ce"
              className="w-full h-8 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs font-mono-num"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">NationalitÃ© (MRZ)</label>
            <input
              value={nationality}
              onChange={(e) => setNationality(e.target.value)}
              placeholder="NationalitÃ©"
              className="w-full h-8 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Date naissance (MRZ)</label>
            <input
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs font-mono-num"
            />
          </div>
          <div className="flex items-end">
            <span className="text-[11px] text-teal-700">
              VÃ©rifiez les champs MRZ puis cliquez sur Â« CrÃ©er et installer Â».
            </span>
          </div>
        </div>
      )}
    </form>
  );
}
