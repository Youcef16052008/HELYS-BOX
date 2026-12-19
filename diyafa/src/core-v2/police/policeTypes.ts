export type PoliceIdDocType = 'CNI' | 'PASSPORT' | 'PERMIS';

export type PoliceMandatoryKey =
  | 'lastName'
  | 'firstName'
  | 'nationality'
  | 'birthDate'
  | 'birthPlace'
  | 'idDocType'
  | 'idDocNumber';

export interface PoliceGuestFields {
  lastName: string;
  firstName: string | null;
  birthDate: string | null;
  birthPlace: string | null;
  nationality: string | null;
  idDocType: PoliceIdDocType | null;
  idDocNumber: string | null;
  idIssueDate: string | null;
  idIssuePlace: string | null;
  fatherName: string | null;
  motherName: string | null;
  profession: string | null;
  address: string | null;
  comingFrom: string | null;
  goingTo: string | null;
  phone: string | null;
}

export interface PoliceFormState {
  lastName: string;
  firstName: string;
  birthDate: string;
  birthPlace: string;
  nationality: string;
  idDocType: '' | PoliceIdDocType;
  idDocNumber: string;
  idIssueDate: string;
  idIssuePlace: string;
  fatherName: string;
  motherName: string;
  profession: string;
  address: string;
  comingFrom: string;
  goingTo: string;
  phone: string;
}

export interface PoliceRecordPayload {
  reservationId: number;
  confirmationNo: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  roomNumber: string | null;
  roomTypeCode: string;
  adults: number;
  children: number;
  hotelName: string;
  guest: PoliceGuestFields;
  missingFields: PoliceMandatoryKey[];
  missingLabels: string[];
  isComplete: boolean;
}

export const EMPTY_POLICE_FORM: PoliceFormState = {
  lastName: '',
  firstName: '',
  birthDate: '',
  birthPlace: '',
  nationality: '',
  idDocType: '',
  idDocNumber: '',
  idIssueDate: '',
  idIssuePlace: '',
  fatherName: '',
  motherName: '',
  profession: '',
  address: '',
  comingFrom: '',
  goingTo: '',
  phone: '',
};
