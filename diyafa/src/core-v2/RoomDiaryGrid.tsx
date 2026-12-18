import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDaysIso } from './api';
import type { BootstrapPayload } from './api';

export interface DiaryReservationRow {
  readonly id: number;
  readonly confirmationNo: string;
  readonly status: string;
  readonly guestName: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly roomId: number | null;
  readonly roomTypeId: number;
}

interface RoomDiaryGridProps {
  businessDate: string;
  rooms: BootstrapPayload['rooms'];
  reservations: DiaryReservationRow[];
  onSelectEmptyCell: (roomTypeId: number, arrivalDate: string) => void;
  onOpenFolio: (reservationId: number) => void;
}

const DAYS_COUNT = 7;

export function RoomDiaryGrid({
  businessDate,
  rooms,
  reservations,
  onSelectEmptyCell,
  onOpenFolio,
}: RoomDiaryGridProps) {
  const [startDate, setStartDate] = useState(businessDate);
  const days = useMemo(
    () => Array.from({ length: DAYS_COUNT }, (_, idx) => addDaysIso(startDate, idx)),
    [startDate]
  );

  const groupedRooms = useMemo(() => {
    const map = new Map<string, BootstrapPayload['rooms']>();
    for (const r of rooms) {
      const key = `${r.roomTypeCode}`;
      const list = map.get(key) ?? [];
      list.push(r);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [rooms]);

  function findStayForCell(roomId: number, day: string): DiaryReservationRow | undefined {
    return reservations.find(
      (res) =>
        res.roomId === roomId &&
        res.status !== 'CANCELLED' &&
        res.status !== 'NO_SHOW' &&
        res.arrivalDate <= day &&
        res.departureDate > day
    );
  }

  return (
    <section
      className="rounded-xl border overflow-hidden"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
    >
      <div
        className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-teal-600" />
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Planning Chambres (7 jours)
          </h3>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setStartDate((d) => addDaysIso(d, -DAYS_COUNT))}
            className="h-8 px-2.5 rounded-lg border inline-flex items-center gap-1"
            style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Semaine -1
          </button>
          <button
            type="button"
            onClick={() => setStartDate(businessDate)}
            className="h-8 px-2.5 rounded-lg border font-medium"
            style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          >
            Aujourd&apos;hui
          </button>
          <button
            type="button"
            onClick={() => setStartDate((d) => addDaysIso(d, DAYS_COUNT))}
            className="h-8 px-2.5 rounded-lg border inline-flex items-center gap-1"
            style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          >
            Semaine +1
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr style={{ background: 'var(--hc-bg-canvas)', color: 'var(--hc-text-2)' }}>
              <th className="text-start font-medium px-3 py-2 border-b" style={{ borderColor: 'var(--hc-border)' }}>
                Chambre
              </th>
              {days.map((d) => (
                <th
                  key={d}
                  className="text-center font-medium px-2 py-2 border-b font-mono-num min-w-[96px]"
                  style={{ borderColor: 'var(--hc-border)' }}
                >
                  {d.slice(5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groupedRooms.map(([typeCode, typeRooms]) =>
              typeRooms.map((room) => (
                <tr key={room.id} className="border-b" style={{ borderColor: 'var(--hc-border)' }}>
                  <td className="px-3 py-2 font-mono-num whitespace-nowrap" style={{ color: 'var(--hc-text-1)' }}>
                    <span className="font-semibold">Ch. {room.roomNumber}</span>
                    <span className="ms-1.5 text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                      {typeCode}
                    </span>
                  </td>
                  {days.map((day) => {
                    const stay = findStayForCell(room.id, day);
                    const isOoo = 'isOoo' in room && Boolean((room as { isOoo?: boolean }).isOoo);
                    if (isOoo) {
                      return (
                        <td key={day} className="p-1 text-center">
                          <div className="px-1.5 py-1 rounded bg-rose-500/20 text-rose-600 font-medium truncate">
                            OOO
                          </div>
                        </td>
                      );
                    }
                    if (stay) {
                      const cls =
                        stay.status === 'CHECKED_IN'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-sky-600 text-white';
                      return (
                        <td key={day} className="p-1">
                          <button
                            type="button"
                            onClick={() => onOpenFolio(stay.id)}
                            title={`${stay.confirmationNo} · ${stay.guestName}`}
                            className={`w-full px-1.5 py-1 rounded text-[11px] font-medium truncate text-start ${cls}`}
                          >
                            {stay.guestName}
                          </button>
                        </td>
                      );
                    }
                    return (
                      <td key={day} className="p-1">
                        <button
                          type="button"
                          onClick={() => onSelectEmptyCell(room.roomTypeId, day)}
                          title={`Réserver ${typeCode} le ${day}`}
                          className="w-full h-6 rounded border border-dashed opacity-45 hover:opacity-100 text-[10px]"
                          style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-2)' }}
                        >
                          +
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
