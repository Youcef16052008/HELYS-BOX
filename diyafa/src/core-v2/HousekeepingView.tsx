import { useEffect, useState } from 'react';
import { AlertTriangle, LayoutGrid, Smartphone, Wrench } from 'lucide-react';
import { addDaysIso, apiRequest } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import type { AppLocale } from './chrome/preferences';
import { HousekeepingMobilePwa } from './housekeeping/HousekeepingMobilePwa';
import { HK_I18N, HK_STATE_STYLES, resolveVisualState } from './housekeeping/housekeepingI18n';
import type { HkBoardRow, HkDiscrepancyRow, RoomBlockRow } from './housekeeping/housekeepingI18n';

interface HousekeepingViewProps {
  user: AuthUser;
  bootstrap: BootstrapPayload;
  locale?: AppLocale;
  onRefresh: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const HK_STATUSES: Array<HkBoardRow['hkStatus']> = ['DIRTY', 'PICKUP', 'CLEAN', 'INSPECTED'];

export function HousekeepingView({
  user,
  bootstrap,
  locale = 'fr',
  onRefresh,
  onNotify,
}: HousekeepingViewProps) {
  const canWrite = user.role !== 'AUDITOR';
  const bdate = bootstrap.hotelState.currentBusinessDate;
  const dict = HK_I18N[locale];
  const isMobileDefault =
    user.role === 'HOUSEKEEPING' || (typeof window !== 'undefined' && window.innerWidth < 768);

  const [viewMode, setViewMode] = useState<'pwa' | 'table'>(isMobileDefault ? 'pwa' : 'table');
  const [rooms, setRooms] = useState<HkBoardRow[]>([]);
  const [blocks, setBlocks] = useState<RoomBlockRow[]>([]);
  const [discrepancies, setDiscrepancies] = useState<HkDiscrepancyRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [blockRoomId, setBlockRoomId] = useState<number>(bootstrap.rooms[0]?.id ?? 101);
  const [blockType, setBlockType] = useState<'OOO' | 'OOS'>('OOO');
  const [blockEnd, setBlockEnd] = useState<string>(addDaysIso(bdate, 1));
  const [blockReason, setBlockReason] = useState('');

  async function loadBoard() {
    try {
      const [boardRes, blocksRes, discRes] = await Promise.all([
        apiRequest<{ rooms: HkBoardRow[] }>('/housekeeping/board'),
        apiRequest<{ blocks: RoomBlockRow[] }>('/room-blocks'),
        apiRequest<{ discrepancies: HkDiscrepancyRow[] }>('/housekeeping/discrepancies'),
      ]);
      setRooms(boardRes.rooms);
      setBlocks(blocksRes.blocks);
      setDiscrepancies(discRes.discrepancies);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement Housekeeping.');
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ rooms: HkBoardRow[] }>('/housekeeping/board'),
      apiRequest<{ blocks: RoomBlockRow[] }>('/room-blocks'),
      apiRequest<{ discrepancies: HkDiscrepancyRow[] }>('/housekeeping/discrepancies'),
    ])
      .then(([boardRes, blocksRes, discRes]) => {
        if (!active) return;
        setRooms(boardRes.rooms);
        setBlocks(blocksRes.blocks);
        setDiscrepancies(discRes.discrepancies);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement Housekeeping.');
      });
    return () => {
      active = false;
    };
  }, [bdate, bootstrap.organization?.activePropertyId, onNotify]);

  async function handleStatusChange(roomId: number, hkStatus: HkBoardRow['hkStatus']) {
    try {
      await apiRequest(`/rooms/${roomId}/hk-status`, {
        method: 'PATCH',
        body: JSON.stringify({ hkStatus }),
      });
      onNotify('ok', `Statut mÃ©nage mis Ã  jour (${dict.states[hkStatus]}).`);
      onRefresh();
      await loadBoard();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur mise Ã  jour statut mÃ©nage.');
    }
  }

  async function handlePhysicalCheck(
    roomId: number,
    reportedOccupancy: 'VACANT' | 'OCCUPIED',
    reportedPersons: number
  ) {
    try {
      const out = await apiRequest<{
        roomNumber: string;
        discrepancy: { discrepancyType: string; message?: string } | null;
      }>(`/housekeeping/rooms/${roomId}/physical-check`, {
        method: 'POST',
        body: JSON.stringify({ reportedOccupancy, reportedPersons }),
      });
      if (out.discrepancy) {
        onNotify(
          'err',
          `Ã‰cart ${out.discrepancy.discrepancyType} dÃ©tectÃ© sur Ch. ${out.roomNumber} (alerte Direction envoyÃ©e).`
        );
      } else {
        onNotify('ok', `Constat physique Ch. ${out.roomNumber} conforme.`);
      }
      await loadBoard();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur constat physique.');
    }
  }

  async function handleCreateBlockQuick(roomId: number, nextBlockType: 'OOO' | 'OOS', reason: string) {
    try {
      await apiRequest('/room-blocks', {
        method: 'POST',
        body: JSON.stringify({
          roomId,
          blockType: nextBlockType,
          startDate: bdate,
          endDate: blockEnd,
          reason,
        }),
      });
      setBlockReason('');
      onNotify('ok', `Ticket ${nextBlockType} enregistrÃ© (${reason}).`);
      onRefresh();
      await loadBoard();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Impossible de poser ce blocage.');
    }
  }

  async function handleRepairBlock(blockId: number) {
    try {
      const res = await apiRequest<{ roomHkStatus: 'PICKUP' | null }>(`/room-blocks/${blockId}/repair`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onNotify(
        'ok',
        res.roomHkStatus === 'PICKUP'
          ? 'OOO rÃ©parÃ© Â· Chambre passÃ©e automatiquement en Retouche (PICKUP).'
          : 'Blocage technique levÃ©.'
      );
      onRefresh();
      await loadBoard();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur rÃ©paration blocage.');
    }
  }

  const oooRoomIds = new Set(blocks.filter((b) => b.blockType === 'OOO').map((b) => b.roomId));
  const visible = statusFilter === 'ALL' ? rooms : rooms.filter((r) => r.hkStatus === statusFilter);
  const roomNumById = new Map(rooms.map((r) => [r.roomId, r.roomNumber]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-[var(--hc-border)]">
          <button
            type="button"
            onClick={() => setViewMode('pwa')}
            className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              viewMode === 'pwa' ? 'bg-slate-900 text-white' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            {dict.modeTactile}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              viewMode === 'table' ? 'bg-slate-900 text-white' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            {dict.modeDesktop}
          </button>
        </div>

        {discrepancies.length > 0 && (
          <div className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
            <span>
              <strong>{dict.discrepanciesTitle} :</strong>{' '}
              {discrepancies.map((d) => `Ch. ${d.roomNumber} (${d.discrepancyType})`).join(' Â· ')}
            </span>
          </div>
        )}
      </div>

      {viewMode === 'pwa' ? (
        <HousekeepingMobilePwa
          locale={locale}
          canWrite={canWrite}
          rooms={rooms}
          blocks={blocks}
          discrepancies={discrepancies}
          onChangeStatus={handleStatusChange}
          onPhysicalCheck={handlePhysicalCheck}
          onCreateBlock={handleCreateBlockQuick}
          onRepairBlock={handleRepairBlock}
        />
      ) : (
        <>
          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--hc-border)] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">
                  Tableau des Ã©tages (cloisonnÃ© sans donnÃ©e financiÃ¨re)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {rooms.filter((r) => r.hkStatus === 'DIRTY').length} sales Â·{' '}
                  {rooms.filter((r) => r.hkStatus === 'CLEAN' || r.hkStatus === 'INSPECTED').length} prÃªtes Â·{' '}
                  {oooRoomIds.size} OOO
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['ALL', ...HK_STATUSES] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      statusFilter === st ? 'bg-[var(--hc-bg-surface)] text-[var(--hc-text-1)] shadow-xs' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
                    }`}
                  >
                    {st === 'ALL' ? 'Toutes' : dict.states[st]}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
                  <tr>
                    <th className="text-start font-medium px-5 py-2.5">Chambre</th>
                    <th className="text-start font-medium px-4 py-2.5">Ã‰tage &amp; Type</th>
                    <th className="text-start font-medium px-4 py-2.5">Occupation</th>
                    <th className="text-start font-medium px-4 py-2.5">PrioritÃ© / Ã‰tat</th>
                    <th className="text-end font-medium px-5 py-2.5">Statut mÃ©nage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((room) => {
                    const vState = resolveVisualState(room, oooRoomIds.has(room.roomId));
                    return (
                      <tr key={room.roomId} className="hover:bg-[var(--hc-bg-canvas)]/70">
                        <td className="px-5 py-3 font-mono-num font-semibold text-[var(--hc-text-1)]">
                          {room.roomNumber}
                          {vState === 'OOO' && (
                            <span className="ms-2 px-1.5 py-0.5 rounded bg-orange-600 text-white text-[10px] font-bold">
                              OOO
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--hc-text-2)]">
                          {dict.floorPrefix} {room.floor ?? 'â€”'} Â· <span className="font-mono-num">{room.roomTypeCode}</span>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-[var(--hc-text-2)]">
                          {room.foStatus === 'OCCUPIED' ? dict.occupied : dict.vacant}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--hc-text-2)]">
                          {room.oooReason
                            ? `OOO Â· ${room.oooReason}`
                            : room.queueEnteredAt
                              ? dict.queuePriority
                              : room.nextArrivalEta
                                ? `ETA ${room.nextArrivalEta}${room.vipLevel && room.vipLevel !== 'NONE' ? ` Â· ${room.vipLevel}` : ''}`
                                : 'â€”'}
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                            {HK_STATUSES.map((st) => (
                              <button
                                key={st}
                                type="button"
                                disabled={!canWrite}
                                onClick={() => void handleStatusChange(room.roomId, st)}
                                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                                  room.hkStatus === st
                                    ? HK_STATE_STYLES[st].badge
                                    : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
                                }`}
                              >
                                {dict.states[st]}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-orange-600" />
              <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">
                Maintenance (OOO hors inventaire / OOS vendable)
              </h2>
            </div>

            {canWrite && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateBlockQuick(blockRoomId, blockType, blockReason);
                }}
                className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Chambre</label>
                  <select
                    value={blockRoomId}
                    onChange={(e) => setBlockRoomId(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)] font-mono-num"
                  >
                    {bootstrap.rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        Ch. {r.roomNumber} ({r.roomTypeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Type</label>
                  <select
                    value={blockType}
                    onChange={(e) => setBlockType(e.target.value as 'OOO' | 'OOS')}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
                  >
                    <option value="OOO">OOO (Hors service)</option>
                    <option value="OOS">OOS (Reste vendable)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Fin</label>
                  <input
                    type="date"
                    value={blockEnd}
                    onChange={(e) => setBlockEnd(e.target.value)}
                    required
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Motif</label>
                  <input
                    required
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="ex. Fuite salle de bain"
                    className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium whitespace-nowrap"
                >
                  Bloquer
                </button>
              </form>
            )}

            {blocks.length === 0 ? (
              <p className="text-xs text-slate-500">Aucun blocage technique actif.</p>
            ) : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {blocks.map((b) => (
                  <div key={b.id} className="py-2.5 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-mono-num font-semibold text-[var(--hc-text-1)]">
                        Ch. {b.roomNumber ?? roomNumById.get(b.roomId) ?? b.roomId}
                      </span>
                      <span className="ms-2 text-xs font-bold text-orange-700">{b.blockType}</span>
                      <span className="ms-2 text-xs text-slate-500 font-mono-num">
                        {b.startDate} â†’ {b.endDate}
                      </span>
                      <span className="ms-2 text-xs text-[var(--hc-text-2)]">Â· {b.reason}</span>
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => void handleRepairBlock(b.id)}
                        className="h-8 px-3 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-950 whitespace-nowrap"
                      >
                        {b.blockType === 'OOO' ? 'RÃ©parÃ© â†’ Pickup' : 'Lever'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
