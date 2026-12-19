import { useState } from 'react';
import { Calendar, CheckCircle2, CreditCard, Globe, ShieldCheck, Users } from 'lucide-react';

type Lang = 'fr' | 'ar' | 'en';
type MealPlan = 'RO' | 'BB' | 'HB' | 'FB';
type Provider = 'SATIM' | 'CHARGILY' | 'BARIDPAY_QR';

interface AvailableRoom {
  roomTypeId: number;
  roomTypeCode: string;
  roomTypeName: string;
  maxAdults: number;
  maxChildren: number;
  availableRooms: number;
  nightsCount: number;
  totalHtMinor: number;
  vatMinor: number;
  touristTaxMinor: number;
  totalTtcMinor: number;
}

interface HoldResponse {
  holdId: number;
  holdToken: string;
  orderNumber: string;
  provider: string;
  totalTtcMinor: number;
  depositRequiredMinor: number;
  stampDutyOnlineMinor: number;
  expiresAt: string;
  qrPayload: string;
}

const I18N = {
  fr: {
    title: 'Réservation Directe — 0 % Commission',
    step1: 'Dates & Occupants',
    step2: 'Chambre & Formule',
    step3: 'Coordonnées',
    step4: 'Paiement Sécurisé',
    arrival: 'Arrivée',
    departure: 'Départ',
    adults: 'Adultes',
    children: 'Enfants',
    search: 'Voir les disponibilités',
    noRooms: 'Aucune chambre disponible pour ces dates.',
    stampZero: '0 DA de droit de timbre espèces en e-paiement CIB / Edahabia / BaridPay',
    lastName: 'Nom',
    firstName: 'Prénom',
    email: 'Email',
    phone: 'Téléphone',
    meal: 'Formule repas',
    continue: 'Continuer',
    back: 'Retour',
    confirmHold: 'Réserver & sécuriser (20 min)',
    holdOk: 'Créneau verrouillé pour 20 minutes',
    orderRef: 'Réf. commande',
    pciNote: 'Sécurité PCI-DSS : aucun numéro de carte ni CVV ne transite par l’hôtel.',
  },
  ar: {
    title: 'الحجز المباشر — بدون عمولة 0%',
    step1: 'التواريخ والنزلاء',
    step2: 'الغرفة والوجبات',
    step3: 'بيانات النزيل',
    step4: 'الدفع الإلكتروني الآمن',
    arrival: 'تاريخ الوصول',
    departure: 'تاريخ المغادرة',
    adults: 'البالغون',
    children: 'الأطفال',
    search: 'عرض الغرف المتاحة',
    noRooms: 'لا توجد غرف متاحة في هذه التواريخ.',
    stampZero: '0 دج طابع نقدي عند الدفع الإلكتروني CIB / الذهبية / بريدي باي',
    lastName: 'اللقب',
    firstName: 'الاسم',
    email: 'البريد الإلكتروني',
    phone: 'رقم الهاتف',
    meal: 'نوع الإقامة',
    continue: 'متابعة',
    back: 'رجوع',
    confirmHold: 'حجز وتأكيد لمدة 20 دقيقة',
    holdOk: 'تم حجز الغرفة مؤقتاً لمدة 20 دقيقة',
    orderRef: 'مرجع الطلب',
    pciNote: 'أمان PCI-DSS: لا يتم تخزين أي رقم بطاقة أو رمز CVV داخل الفندق.',
  },
  en: {
    title: 'Direct Booking — 0% Commission',
    step1: 'Dates & Guests',
    step2: 'Room & Board',
    step3: 'Guest Details',
    step4: 'Secure Payment',
    arrival: 'Check-in',
    departure: 'Check-out',
    adults: 'Adults',
    children: 'Children',
    search: 'Check Availability',
    noRooms: 'No rooms available for these dates.',
    stampZero: '0 DA cash stamp duty when paying online via CIB / Edahabia / BaridPay',
    lastName: 'Last name',
    firstName: 'First name',
    email: 'Email',
    phone: 'Phone',
    meal: 'Meal plan',
    continue: 'Continue',
    back: 'Back',
    confirmHold: 'Hold & Pay (20 min)',
    holdOk: 'Room held for 20 minutes',
    orderRef: 'Order Ref',
    pciNote: 'PCI-DSS Security: zero card number or CVV is ever stored by the hotel.',
  },
} as const;

function fmtDzd(minor: number): string {
  return `${(minor / 100).toLocaleString('fr-DZ', { minimumFractionDigits: 2 })} DA`;
}

function defaultDates(): { arrival: string; departure: string } {
  const now = new Date();
  const arr = now.toISOString().slice(0, 10);
  const dep = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  return { arrival: arr, departure: dep };
}

export function DirectBookingWidget({ propertyCode }: { propertyCode: string }) {
  const initial = defaultDates();
  const [lang, setLang] = useState<Lang>('fr');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [arrivalDate, setArrivalDate] = useState(initial.arrival);
  const [departureDate, setDepartureDate] = useState(initial.departure);
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [rooms, setRooms] = useState<AvailableRoom[]>([]);
  const [selectedRoom, setSelectedRoom] = useState<AvailableRoom | null>(null);
  const [mealPlan, setMealPlan] = useState<MealPlan>('BB');
  const [guest, setGuest] = useState({ lastName: '', firstName: '', email: '', phone: '' });
  const [provider, setProvider] = useState<Provider>('SATIM');
  const [hold, setHold] = useState<HoldResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dict = I18N[lang];
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  async function handleSearch() {
    setBusy(true);
    setError(null);
    try {
      const url = `/api/public/booking/${encodeURIComponent(propertyCode)}/availability?arrival=${arrivalDate}&departure=${departureDate}&adults=${adults}&children=${children}`;
      const res = await fetch(url);
      const data = (await res.json()) as { roomTypes?: AvailableRoom[]; message?: string };
      if (!res.ok) throw new Error(data.message ?? 'Erreur disponibilité.');
      setRooms(data.roomTypes ?? []);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmHold() {
    if (!selectedRoom) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/public/booking/${encodeURIComponent(propertyCode)}/holds`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomTypeId: selectedRoom.roomTypeId,
            arrivalDate,
            departureDate,
            adults,
            children,
            mealPlanCode: mealPlan,
            guest,
            provider,
          }),
        }
      );
      const data = (await res.json()) as HoldResponse & { message?: string };
      if (!res.ok) throw new Error(data.message ?? 'Erreur réservation.');
      setHold(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      dir={dir}
      data-testid="direct-booking-widget"
      className="min-h-screen p-4 sm:p-8"
      style={{ background: 'var(--hc-bg-canvas)', color: 'var(--hc-text-1)' }}
    >
      <div
        className="max-w-3xl mx-auto rounded-2xl border p-5 sm:p-7 space-y-6"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4" style={{ borderColor: 'var(--hc-border)' }}>
          <div>
            <h1 className="text-lg sm:text-xl font-semibold">{dict.title}</h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {propertyCode.toUpperCase()} · {dict.stampZero}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Globe className="w-4 h-4" style={{ color: 'var(--hc-text-2)' }} />
            {(['fr', 'ar', 'en'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className="px-2.5 py-1 rounded-md text-xs font-medium border"
                style={{
                  borderColor: lang === code ? 'var(--hc-accent)' : 'var(--hc-border)',
                  background: lang === code ? 'var(--hc-accent)' : 'transparent',
                  color: lang === code ? '#fff' : 'var(--hc-text-2)',
                }}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
        </header>

        <nav className="grid grid-cols-4 gap-2 text-xs font-medium">
          {[dict.step1, dict.step2, dict.step3, dict.step4].map((label, idx) => (
            <div
              key={label}
              className="rounded-lg px-2 py-2 text-center border"
              style={{
                borderColor: step === idx + 1 ? 'var(--hc-accent)' : 'var(--hc-border)',
                color: step === idx + 1 ? 'var(--hc-text-1)' : 'var(--hc-text-2)',
              }}
            >
              {idx + 1}. {label}
            </div>
          ))}
        </nav>

        {error && (
          <div role="alert" className="p-3 rounded-lg border text-xs text-rose-700 border-rose-300 bg-rose-50">
            {error}
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1 text-xs font-medium">
              <span className="inline-flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> {dict.arrival}</span>
              <input type="date" value={arrivalDate} onChange={(e) => setArrivalDate(e.target.value)} className="w-full h-10 px-3 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span className="inline-flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> {dict.departure}</span>
              <input type="date" value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} className="w-full h-10 px-3 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {dict.adults}</span>
              <input type="number" min={1} max={6} value={adults} onChange={(e) => setAdults(Number(e.target.value))} className="w-full h-10 px-3 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
            </label>
            <label className="space-y-1 text-xs font-medium">
              <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {dict.children}</span>
              <input type="number" min={0} max={4} value={children} onChange={(e) => setChildren(Number(e.target.value))} className="w-full h-10 px-3 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSearch()}
              className="sm:col-span-2 h-11 rounded-lg text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? '...' : dict.search}
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            {rooms.length === 0 ? (
              <p className="text-sm text-center py-6" style={{ color: 'var(--hc-text-2)' }}>{dict.noRooms}</p>
            ) : (
              rooms.map((rm) => (
                <button
                  key={rm.roomTypeId}
                  type="button"
                  onClick={() => setSelectedRoom(rm)}
                  className="w-full text-start p-4 rounded-xl border flex flex-wrap items-center justify-between gap-2"
                  style={{
                    borderColor: selectedRoom?.roomTypeId === rm.roomTypeId ? 'var(--hc-accent)' : 'var(--hc-border)',
                    background: 'var(--hc-bg-canvas)',
                  }}
                >
                  <div>
                    <div className="font-semibold text-sm">{rm.roomTypeName}</div>
                    <div className="text-xs" style={{ color: 'var(--hc-text-2)' }}>{rm.nightsCount} nuit(s) · {rm.availableRooms} dispo.</div>
                  </div>
                  <div className="text-end">
                    <div className="font-mono-num font-semibold text-sm">{fmtDzd(rm.totalTtcMinor)}</div>
                    <div className="text-[11px] text-teal-700">Timbre : 0,00 DA</div>
                  </div>
                </button>
              ))
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span>{dict.meal}:</span>
              {(['RO', 'BB', 'HB', 'FB'] as const).map((mp) => (
                <button
                  key={mp}
                  type="button"
                  onClick={() => setMealPlan(mp)}
                  className="px-3 py-1.5 rounded-lg border font-medium"
                  style={{
                    borderColor: mealPlan === mp ? 'var(--hc-accent)' : 'var(--hc-border)',
                  }}
                >
                  {mp}
                </button>
              ))}
            </div>
            <div className="flex justify-between">
              <button type="button" onClick={() => setStep(1)} className="px-4 py-2 rounded-lg border text-xs" style={{ borderColor: 'var(--hc-border)' }}>{dict.back}</button>
              <button type="button" disabled={!selectedRoom} onClick={() => setStep(3)} className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-teal-700 disabled:opacity-50">{dict.continue}</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input placeholder={dict.lastName} value={guest.lastName} onChange={(e) => setGuest((g) => ({ ...g, lastName: e.target.value }))} className="h-10 px-3 rounded-lg border bg-transparent text-sm" style={{ borderColor: 'var(--hc-border-strong)' }} />
              <input placeholder={dict.firstName} value={guest.firstName} onChange={(e) => setGuest((g) => ({ ...g, firstName: e.target.value }))} className="h-10 px-3 rounded-lg border bg-transparent text-sm" style={{ borderColor: 'var(--hc-border-strong)' }} />
              <input type="email" placeholder={dict.email} value={guest.email} onChange={(e) => setGuest((g) => ({ ...g, email: e.target.value }))} className="h-10 px-3 rounded-lg border bg-transparent text-sm" style={{ borderColor: 'var(--hc-border-strong)' }} />
              <input type="tel" placeholder={dict.phone} value={guest.phone} onChange={(e) => setGuest((g) => ({ ...g, phone: e.target.value }))} className="h-10 px-3 rounded-lg border bg-transparent text-sm" style={{ borderColor: 'var(--hc-border-strong)' }} />
            </div>
            <div className="flex justify-between">
              <button type="button" onClick={() => setStep(2)} className="px-4 py-2 rounded-lg border text-xs" style={{ borderColor: 'var(--hc-border)' }}>{dict.back}</button>
              <button type="button" disabled={!guest.lastName.trim()} onClick={() => setStep(4)} className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-teal-700 disabled:opacity-50">{dict.continue}</button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            {hold ? (
              <div className="p-4 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-950 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>{dict.holdOk}</span>
                </div>
                <div>{dict.orderRef}: <span className="font-mono-num font-semibold">{hold.orderNumber}</span></div>
                <div>Total TTC: <span className="font-mono-num font-semibold">{fmtDzd(hold.totalTtcMinor)}</span> ({dict.stampZero})</div>
                <div className="font-mono text-[11px] break-all opacity-80">{hold.qrPayload}</div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(['SATIM', 'CHARGILY', 'BARIDPAY_QR'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setProvider(p)}
                      className="p-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5"
                      style={{
                        borderColor: provider === p ? 'var(--hc-accent)' : 'var(--hc-border)',
                        background: 'var(--hc-bg-canvas)',
                      }}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      {p === 'SATIM' ? 'CIB / Edahabia' : p === 'CHARGILY' ? 'Chargily Pay' : 'BaridPay QR'}
                    </button>
                  ))}
                </div>
                <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--hc-text-2)' }}>
                  <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>{dict.pciNote}</span>
                </p>
                <div className="flex justify-between">
                  <button type="button" onClick={() => setStep(3)} className="px-4 py-2 rounded-lg border text-xs" style={{ borderColor: 'var(--hc-border)' }}>{dict.back}</button>
                  <button type="button" disabled={busy} onClick={() => void handleConfirmHold()} className="px-4 py-2.5 rounded-lg text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60">
                    {busy ? '...' : dict.confirmHold}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default DirectBookingWidget;
