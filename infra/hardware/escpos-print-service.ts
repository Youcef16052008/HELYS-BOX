/**
 * Générateur de commandes binaires ESC/POS 80 mm (48 caractères/ligne).
 * Aucune dépendance matérielle : retourne un Buffer prêt à envoyer sur socket TCP 9100 LAN.
 */

const ESC = 0x1b;
const GS = 0x1d;

export interface EscPosTicketInput {
  readonly hotelName: string;
  readonly title: string;
  readonly lines: readonly string[];
  readonly wifi?: { readonly username: string; readonly password: string } | null;
  readonly footer?: string;
}

export function buildEscPosReceiptBuffer(input: EscPosTicketInput): Buffer {
  const chunks: Buffer[] = [];
  const push = (bytes: readonly number[]) => chunks.push(Buffer.from(bytes));
  const text = (str: string) => chunks.push(Buffer.from(`${str}\n`, 'utf8'));

  // Init printer
  push([ESC, 0x40]);
  // Center + Bold for header
  push([ESC, 0x61, 0x01]);
  push([ESC, 0x45, 0x01]);
  text(input.hotelName.slice(0, 48));
  push([ESC, 0x45, 0x00]);
  text(input.title.slice(0, 48));
  text('------------------------------------------------');

  // Left align body
  push([ESC, 0x61, 0x00]);
  for (const line of input.lines) {
    text(line.slice(0, 48));
  }

  if (input.wifi) {
    text('------------------------------------------------');
    push([ESC, 0x45, 0x01]);
    text('ACCES WI-FI INVITE');
    push([ESC, 0x45, 0x00]);
    text(`Identifiant : ${input.wifi.username}`);
    text(`Mot de passe: ${input.wifi.password}`);
  }

  text('------------------------------------------------');
  push([ESC, 0x61, 0x01]);
  if (input.footer) {
    text(input.footer.slice(0, 48));
  }
  text('HELYS PMS — Hors-ligne certifie');
  // Feed 3 lines & partial cut
  push([ESC, 0x64, 0x03]);
  push([GS, 0x56, 0x42, 0x00]);

  return Buffer.concat(chunks);
}
