import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Sparkles, UserCheck, Wrench, X } from 'lucide-react';
import type { AppLocale } from '../chrome/preferences';
import { HK_I18N, HK_STATE_STYLES, resolveVisualState } from './housekeepingI18n';
import type { HkBoardRow, HkDiscrepancyRow, HkVisualState, RoomBlockRow } from './housekeepingI18n';

interface HousekeepingMobilePwaProps {
  locale: AppLocale;
  canWrite: boolean;
  rooms: HkBoardRow[];
  blocks: RoomBlockRow[];
  discrepancies: HkDiscrepancyRow[];
  onChangeStatus: (roomId: number, hkStatus: HkBoardRow['hkStatus']) => Promise<void>;
  onPhysicalCheck: (
    roomId: number,
    reportedOccupancy: 'VACANT' | 'OCCUPIED',
    reportedPersons: number
  ) => Promise<void>;
  onCreateBlock: (roomId: number, blockType: 'OOO' | 'OOS', reason: string) => Promise<void>;
  onRepairBlock: (blockId: number) => Promise<void>;
}

const TOUCH_STATUSES: ReadonlyArray<HkBoardRow['hkStatus']> = ['DIRTY', 'PICKUP', 'CLEAN', 'INSPECTED'];

export function HousekeepingMobilePwa({
  locale,
  canWrite,
  rooms,
  blocks,
  discrepancies,
  onChangeStatus,
  onPhysicalCheck,
  onCreateBlock,
  onRepairBlock,
}: HousekeepingMobilePwaProps) {
  const dict = HK_I18N[locale];
  const [selectedFloor, setSelectedFloor] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | HkVisualState>('ALL');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [physOcc, setPhysOcc] = useState<'VACANT' | 'OCCUPIED'>('VACANT');
  const [physPersons, setPhysPersons] = useState<number>(0);
  const [selectedPreset, setSelectedPreset] = useState<string>(dict.presets[0]);
  const [busy, setBusy] = useState(false);

  const floors = useMemo(() => {
    const set = new Set<string>();
    for (const r of rooms) {
      if (r.floor) set.add(r.floor);
    }
    return Array.from(set).sort();
  }, [rooms]);

  const activeOooByRoom = useMemo(() => {
    const map = new Map<number, RoomBlockRow>();
    for (const b of blocks) {
      if (b.blockType === 'OOO' && !map.has(b.roomId)) {
        map.set(b.roomId, b);
      }
    }
    return map;
  }, [blocks]);

  const discrepancyByRoom = useMemo(() => {
    const map = new Map<number, HkDiscrepancyRow>();
    for (const d of discrepancies) map.set(d.roomId, d);
    return map;
  }, [discrepancies]);

  const filteredRooms = useMemo(() => {
    return rooms.filter((r) => {
      if (selectedFloor !== 'ALL' && r.floor !== selectedFloor) return false;
      if (statusFilter !== 'ALL') {
        const vs = resolveVisualState(r, activeOooByRoom.has(r.roomId));
        if (vs !== statusFilter) return false;
      }
      return true;
    });
  }, [rooms, selectedFloor, statusFilter, activeOooByRoom]);

  const selectedRoom = rooms.find((r) => r.roomId === activeRoomId) ?? null;
  const selectedOooBlock = selectedRoom ? activeOooByRoom.get(selectedRoom.roomId) ?? null : null;

  function openRoomSheet(room: HkBoardRow) {
    setActiveRoomId(room.roomId);
    setPhysOcc(room.hkReportedOccupancy ?? room.foStatus);
    setPhysPersons(room.hkReportedPersons ?? (room.foStatus === 'OCCUPIED' ? 1 : 0));
    setSelectedPreset(dict.presets[0]);
  }

  async function runAction(fn: () => Promise<void>, closeAfter = false) {
    setBusy(true);
    try {
      await fn();
      if (closeAfter) setActiveRoomId(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Tap 1: Floor filter bar (>= 52px tactile buttons) */}
      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">{dict.title}</h2>
            <p className="text-xs text-slate-500">{dict.subtitle}</p>
          </div>
          {discrepancies.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold">
              <AlertTriangle className="w-4 h-4" />
              {discrepancies.length} {discrepancies.map((d) => d.discrepancyType).slice(0, 2).join('/')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedFloor('ALL')}
            className={`min-h-[52px] px-4 rounded-xl text-sm font-semibold border transition-colors ${
              selectedFloor === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] border-[var(--hc-border)] hover:bg-slate-100'
            }`}
          >
            {dict.allFloors} ({rooms.length})
          </button>
          {floors.map((fl) => (
            <button
              key={fl}
              type="button"
              onClick={() => setSelectedFloor(fl)}
              className={`min-h-[52px] min-w-[84px] px-4 rounded-xl text-sm font-semibold border transition-colors ${
                selectedFloor === fl
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] border-[var(--hc-border)] hover:bg-slate-100'
              }`}
            >
              {dict.floorPrefix} {fl}
            </button>
          ))}
        </div>

        {/* 5 Spec v1.1 color legend / quick filter */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border ${
              statusFilter === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-[var(--hc-bg-surface)] text-[var(--hc-text-2)] border-[var(--hc-border)]'
            }`}
          >
            {dict.allFloors.split(' ')[0]} ({rooms.length})
          </button>
          {(['DIRTY', 'PICKUP', 'CLEAN', 'INSPECTED', 'OOO'] as const).map((st) => {
            const count = rooms.filter((r) => resolveVisualState(r, activeOooByRoom.has(r.roomId)) === st).length;
            const style = HK_STATE_STYLES[st];
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(statusFilter === st ? 'ALL' : st)}
                className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                  statusFilter === st
                    ? `${style.badge} border-transparent`
                    : `${style.bg} ${style.border} ${style.text}`
                }`}
              >
                <span>{dict.states[st]}</span>
                <span className="font-mono-num">({count})</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Tap 2: Tactile room grid */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {filteredRooms.map((room) => {
          const hasOoo = activeOooByRoom.has(room.roomId);
          const vState = resolveVisualState(room, hasOoo);
          const style = HK_STATE_STYLES[vState];
          const disc = discrepancyByRoom.get(room.roomId);

          return (
            <button
              key={room.roomId}
              type="button"
              onClick={() => openRoomSheet(room)}
              className={`min-h-[112px] p-4 rounded-2xl border-2 text-start flex flex-col justify-between gap-2 transition-transform active:scale-[0.98] ${style.bg} ${style.border}`}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <div>
                  <div className="font-mono-num text-2xl font-bold text-[var(--hc-text-1)] leading-none">
                    {room.roomNumber}
                  </div>
                  <div className="text-xs text-[var(--hc-text-2)] mt-1">
                    {dict.floorPrefix} {room.floor ?? 'â€”'} Â· {room.roomTypeCode}
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase ${style.badge}`}>
                  {dict.states[vState]}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="font-medium text-[var(--hc-text-1)]">
                  {room.foStatus === 'OCCUPIED' ? dict.occupied : dict.vacant}
                </span>
                {disc ? (
                  <span className="px-2 py-0.5 rounded-md bg-rose-700 text-white font-bold text-[11px]">
                    {disc.discrepancyType}
                  </span>
                ) : room.queueEnteredAt ? (
                  <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-semibold text-[11px]">
                    {dict.queuePriority}
                  </span>
                ) : room.vipLevel && room.vipLevel !== 'NONE' ? (
                  <span className="px-2 py-0.5 rounded-md bg-amber-700 text-white font-semibold text-[11px]">
                    {room.vipLevel}
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </section>

      {/* Tap 3: Zero-keyboard bottom action sheet for selected room */}
      {selectedRoom && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Room ${selectedRoom.roomNumber}`}
        >
          <div className="w-full max-w-xl bg-[var(--hc-bg-surface)] rounded-t-3xl sm:rounded-3xl p-5 max-h-[90vh] overflow-y-auto space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num text-2xl font-bold text-[var(--hc-text-1)]">
                    {selectedRoom.roomNumber}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                      HK_STATE_STYLES[resolveVisualState(selectedRoom, Boolean(selectedOooBlock))].badge
                    }`}
                  >
                    {dict.states[resolveVisualState(selectedRoom, Boolean(selectedOooBlock))]}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {dict.floorPrefix} {selectedRoom.floor ?? 'â€”'} Â· {selectedRoom.roomTypeCode} Â·{' '}
                  {selectedRoom.foStatus === 'OCCUPIED' ? dict.occupied : dict.vacant}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveRoomId(null)}
                aria-label={dict.closeSheet}
                className="min-h-[52px] min-w-[52px] rounded-2xl border border-[var(--hc-border)] flex items-center justify-center text-[var(--hc-text-2)] hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Section 1: 1-tap HK Status */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-teal-700" />
                {dict.statusSection}
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {TOUCH_STATUSES.map((st) => {
                  const style = HK_STATE_STYLES[st];
                  const isCurrent = selectedRoom.hkStatus === st && !selectedOooBlock;
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={!canWrite || busy}
                      onClick={() => void runAction(() => onChangeStatus(selectedRoom.roomId, st))}
                      className={`min-h-[54px] px-4 rounded-2xl font-bold text-sm border-2 transition-colors ${
                        isCurrent
                          ? `${style.badge} border-slate-950`
                          : `${style.bg} ${style.border} ${style.text}`
                      }`}
                    >
                      {dict.states[st]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: Zero-keyboard Physical Counter-Check (SLEEP/SKIP/PERSONS) */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-sky-700" />
                {dict.physicalSection}
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {(['VACANT', 'OCCUPIED'] as const).map((occ) => (
                  <button
                    key={occ}
                    type="button"
                    onClick={() => {
                      setPhysOcc(occ);
                      if (occ === 'VACANT') setPhysPersons(0);
                      else if (physPersons === 0) setPhysPersons(1);
                    }}
                    className={`min-h-[52px] rounded-2xl text-sm font-bold border-2 ${
                      physOcc === occ
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] border-[var(--hc-border)]'
                    }`}
                  >
                    {occ === 'VACANT' ? dict.vacant : dict.occupied}
                  </button>
                ))}
              </div>
              <div className="text-xs text-[var(--hc-text-2)] font-medium">{dict.personsLabel}</div>
              <div className="grid grid-cols-5 gap-2">
                {[0, 1, 2, 3, 4].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => {
                      setPhysPersons(count);
                      setPhysOcc(count > 0 ? 'OCCUPIED' : 'VACANT');
                    }}
                    className={`min-h-[52px] rounded-xl font-mono-num text-base font-bold border-2 ${
                      physPersons === count
                        ? 'bg-teal-700 text-white border-teal-800'
                        : 'bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] border-[var(--hc-border)]'
                    }`}
                  >
                    {count === 4 ? '4+' : count}
                  </button>
                ))}
              </div>
              {canWrite && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => onPhysicalCheck(selectedRoom.roomId, physOcc, physPersons), true)}
                  className="w-full min-h-[54px] rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  {dict.confirmPhysical}
                </button>
              )}
            </div>

            {/* Section 3: Zero-keyboard Maintenance (OOO -> Repair -> PICKUP) */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Wrench className="w-4 h-4 text-orange-600" />
                {dict.maintenanceSection}
              </h3>

              {selectedOooBlock ? (
                <div className="p-3.5 rounded-2xl bg-orange-50 border border-orange-300 space-y-3">
                  <div className="text-xs font-semibold">
                    OOO Â· {selectedOooBlock.reason} ({selectedOooBlock.startDate} â†’ {selectedOooBlock.endDate})
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction(() => onRepairBlock(selectedOooBlock.id), true)}
                      className="w-full min-h-[54px] rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-bold"
                    >
                      {dict.repairToPickup}
                    </button>
                  )}
                </div>
              ) : (
                canWrite && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      {dict.presets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setSelectedPreset(preset)}
                          className={`min-h-[52px] px-3 rounded-xl text-xs font-semibold border-2 text-start ${
                            selectedPreset === preset
                              ? 'bg-orange-600 border-orange-500 text-white'
                              : 'bg-[var(--hc-bg-canvas)] border-[var(--hc-border)] text-[var(--hc-text-2)]'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(() => onCreateBlock(selectedRoom.roomId, 'OOO', selectedPreset), true)
                        }
                        className="min-h-[54px] px-3 rounded-2xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold"
                      >
                        {dict.openOoo}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(() => onCreateBlock(selectedRoom.roomId, 'OOS', selectedPreset), true)
                        }
                        className="min-h-[54px] px-3 rounded-2xl border-2 border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] text-[var(--hc-text-1)] text-xs font-bold"
                      >
                        {dict.openOos}
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
