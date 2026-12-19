import type {
  AriUpdatePayload,
  InboundOtaReservation,
  OtaChannelAdapter,
} from './channel-adapter.ts';

/**
 * Adaptateur JSON générique prêt pour Nreservi, HTR Sync et agences locales DZ.
 */
export class GenericJsonOtaAdapter implements OtaChannelAdapter {
  readonly channelCode: string;

  constructor(channelCode = 'NRESERVI') {
    this.channelCode = channelCode.toUpperCase();
  }

  serializeAriPush(items: readonly AriUpdatePayload[]): string {
    return JSON.stringify({ channelCode: this.channelCode, ari: items });
  }

  parseInboundReservation(rawJson: string): InboundOtaReservation {
    const data = JSON.parse(rawJson) as Partial<InboundOtaReservation>;
    if (!data.externalRef) {
      throw new Error('INVALID_OTA_JSON: externalRef obligatoire.');
    }
    const mealRaw = String(data.mealPlanCode ?? 'RO').toUpperCase();
    const mealPlanCode = (['RO', 'BB', 'HB', 'FB', 'AI'].includes(mealRaw) ? mealRaw : 'RO') as
      | 'RO'
      | 'BB'
      | 'HB'
      | 'FB'
      | 'AI';
    return {
      channelCode: String(data.channelCode ?? this.channelCode).toUpperCase(),
      externalRef: data.externalRef,
      externalRoomId: String(data.externalRoomId ?? ''),
      externalRateId: String(data.externalRateId ?? ''),
      guestLastName: String(data.guestLastName ?? 'OTA Guest'),
      guestFirstName: data.guestFirstName,
      arrivalDate: String(data.arrivalDate ?? ''),
      departureDate: String(data.departureDate ?? ''),
      adults: Math.max(1, Number(data.adults ?? 1)),
      children: Math.max(0, Number(data.children ?? 0)),
      mealPlanCode,
      totalMinor: Math.max(0, Math.round(Number(data.totalMinor ?? 0))),
    };
  }
}
