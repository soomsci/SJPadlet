import QRCode from 'qrcode';

/** Shared local rendering for individual and printable group invitations. */
export function renderShareQr(url: string) {
  return QRCode.toDataURL(url, { width: 900, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#153629', light: '#ffffff' } });
}
