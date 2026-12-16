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
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD'>('CASH');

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
          adults: 1,
          roomTypeId: room.roomTypeId,
          roomId: room.id,
          ratePlanId: bootstrap.ratePlans[0]?.id ?? 1,
          paymentMethod,
        }),
      });
      if (birthDate.trim() && out.reservationId) {
        await apiRequest(`/police/reservations/${out.reservationId}`, {
          method: 'PATCH',
          body: JSON.stringify({ birthDate: birthDate.trim() }),
        }).catch(() => {});
      }
      onNotify('ok', `Walk-in confirmé (${out.confirmationNo}) en chambre ${out.roomNumber}.`);
      setLastName('');
      setFirstName('');
      setIdDocType('');
      setIdDocNumber('');
      setNationality('');
      setBirthDate('');
      setMrzScanned(false);
      onCreated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur Walk-in.');
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="p-5 bg-white border border-slate-200 rounded-xl space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600">
          Enregistrement Walk-in rapide — saisie manuelle ou pré-remplissage MRZ
        </span>
        <MrzScanButton compact onScanned={handleMrzScanned} onNotify={onNotify} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Nom</label>
          <input
            required
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="ex. Benkhelil"
            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Prénom</label>
          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="ex. Nabil"
            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Chambre propre</label>
          <select
            value={roomId || cleanVacantRooms[0]?.id || ''}
            onChange={(e) => setRoomId(Number(e.target.value))}
            className="w-full h-9 px-2 rounded-lg border border-slate-300 text-sm bg-white"
          >
            {cleanVacantRooms.map((r) => (
              <option key={r.id} value={r.id}>
                Ch. {r.roomNumber} · {r.roomTypeCode} ({r.hkStatus})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Nuits</label>
          <input
            type="number"
            min={1}
            max={30}
            value={nights}
            onChange={(e) => setNights(Number(e.target.value))}
            className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Règlement</label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'CARD')}
            className="w-full h-9 px-2 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="CASH">Espèces</option>
            <option value="CARD">Carte CIB / Edahabia</option>
          </select>
        </div>
        <button
          type="submit"
          className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium whitespace-nowrap"
        >
          Créer et installer
        </button>
      </div>

      {mrzScanned && (
        <div
          data-testid="walkin-mrz-review"
          className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Pièce (MRZ)</label>
            <input
              value={idDocNumber}
              onChange={(e) => setIdDocNumber(e.target.value)}
              placeholder="N° pièce"
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nationalité (MRZ)</label>
            <input
              value={nationality}
              onChange={(e) => setNationality(e.target.value)}
              placeholder="Nationalité"
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Date naissance (MRZ)</label>
            <input
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num"
            />
          </div>
          <div className="flex items-end">
            <span className="text-[11px] text-teal-700">
              Vérifiez les champs MRZ puis cliquez sur « Créer et installer ».
            </span>
          </div>
        </div>
      )}
    </form>
  );
}
