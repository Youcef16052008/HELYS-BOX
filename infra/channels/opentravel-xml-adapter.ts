import type {
  AriUpdatePayload,
  InboundOtaReservation,
  OtaChannelAdapter,
} from './channel-adapter.ts';

function attr(xml: string, name: string): string {
  const m = new RegExp(`${name}="([^"]*)"`, 'i').exec(xml);
  return m ? m[1].trim() : '';
}

function tagText(xml: string, tag: string): string {
  const m = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'i').exec(xml);
  return m ? m[1].trim() : '';
}

/**
 * Adaptateur standard OpenTravel Alliance (OTA) XML :
 * - Outbound : `OTA_HotelAvailNotifRQ` / `OTA_HotelRateAmountNotifRQ`
 * - Inbound  : `OTA_HotelResNotifRQ`
 */
export class OpenTravelXmlAdapter implements OtaChannelAdapter {
  readonly channelCode: string;

  constructor(channelCode = 'BOOKING') {
    this.channelCode = channelCode.toUpperCase();
  }

  serializeAriPush(items: readonly AriUpdatePayload[]): string {
    const availMsgs = items
      .map(
        (it) =>
          `<AvailStatusMessage BookingLimit="${it.availableRooms}">` +
          `<StatusApplicationControl Start="${it.startDate}" End="${it.endDate}" InvTypeCode="${it.externalRoomId}" RatePlanCode="${it.externalRateId}"/>` +
          `<LengthsOfStay><LengthOfStay Time="${it.minLos ?? 1}" MinMaxMessageType="SetMinLOS"/></LengthsOfStay>` +
          `<RestrictionStatus Restriction="Arrival" Status="${it.closedToArrival ? 'Close' : 'Open'}"/>` +
          `<RestrictionStatus Restriction="Departure" Status="${it.closedToDeparture ? 'Close' : 'Open'}"/>` +
          `</AvailStatusMessage>`
      )
      .join('');
    const rateMsgs = items
      .map(
        (it) =>
          `<RateAmountMessage>` +
          `<StatusApplicationControl Start="${it.startDate}" End="${it.endDate}" InvTypeCode="${it.externalRoomId}" RatePlanCode="${it.externalRateId}"/>` +
          `<Rates><Rate><BaseByGuestAmts><BaseByGuestAmt AmountAfterTax="${(it.rateMinor / 100).toFixed(2)}" CurrencyCode="DZD"/></BaseByGuestAmts></Rate></Rates>` +
          `</RateAmountMessage>`
      )
      .join('');

    return (
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<OTA_Batch>` +
      `<OTA_HotelAvailNotifRQ><AvailStatusMessages>${availMsgs}</AvailStatusMessages></OTA_HotelAvailNotifRQ>` +
      `<OTA_HotelRateAmountNotifRQ><RateAmountMessages>${rateMsgs}</RateAmountMessages></OTA_HotelRateAmountNotifRQ>` +
      `</OTA_Batch>`
    );
  }

  parseInboundReservation(rawXml: string): InboundOtaReservation {
    const externalRef =
      attr(rawXml, 'ResID_Value') || attr(rawXml, 'UniqueID') || tagText(rawXml, 'UniqueID');
    const externalRoomId = attr(rawXml, 'RoomTypeCode') || attr(rawXml, 'InvTypeCode');
    const externalRateId = attr(rawXml, 'RatePlanCode');
    const arrivalDate = attr(rawXml, 'Start');
    const departureDate = attr(rawXml, 'End');
    const guestLastName = tagText(rawXml, 'Surname') || 'OTA Guest';
    const guestFirstName = tagText(rawXml, 'GivenName') || undefined;
    const mealRaw = (attr(rawXml, 'MealPlanCodes') || attr(rawXml, 'MealPlan') || 'RO').toUpperCase();
    const mealPlanCode = (['RO', 'BB', 'HB', 'FB', 'AI'].includes(mealRaw) ? mealRaw : 'RO') as
      | 'RO'
      | 'BB'
      | 'HB'
      | 'FB'
      | 'AI';
    const adults = Math.max(1, Number(attr(rawXml, 'Count') || 1));
    const amountRaw = Number(attr(rawXml, 'AmountAfterTax') || 0);

    if (!externalRef) {
      throw new Error('INVALID_OTA_XML: ResID_Value / UniqueID manquant.');
    }

    return {
      channelCode: this.channelCode,
      externalRef,
      externalRoomId,
      externalRateId,
      guestLastName,
      guestFirstName,
      arrivalDate,
      departureDate,
      adults,
      children: 0,
      mealPlanCode,
      totalMinor: Math.round(amountRaw * 100),
    };
  }
}
