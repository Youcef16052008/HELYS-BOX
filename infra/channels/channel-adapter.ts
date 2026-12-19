export interface AriUpdatePayload {
  readonly externalRoomId: string;
  readonly externalRateId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly availableRooms: number;
  readonly rateMinor: number;
  readonly minLos?: number;
  readonly closedToArrival?: boolean;
  readonly closedToDeparture?: boolean;
}

export interface InboundOtaReservation {
  readonly channelCode: string;
  readonly externalRef: string;
  readonly externalRoomId: string;
  readonly externalRateId: string;
  readonly guestLastName: string;
  readonly guestFirstName?: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly adults: number;
  readonly children: number;
  readonly mealPlanCode: 'RO' | 'BB' | 'HB' | 'FB' | 'AI';
  readonly totalMinor: number;
}

export interface OtaChannelAdapter {
  readonly channelCode: string;
  serializeAriPush(items: readonly AriUpdatePayload[]): string;
  parseInboundReservation(rawPayload: string): InboundOtaReservation;
}
