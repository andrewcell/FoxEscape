import qrcode from 'qrcode-generator';

// Encode the public setup page only, with a four-module quiet zone on each side.
export function setupQr(origin: string) {
  const link = new URL('/connect', origin).href;
  const code = qrcode(0, 'M');
  code.addData(link, 'Byte');
  code.make();
  const size = code.getModuleCount();
  const width = size + 8;
  const dark = (x: number, y: number) =>
    x >= 4 && y >= 4 && x < size + 4 && y < size + 4 && code.isDark(y - 4, x - 4);
  return { link, width, dark };
}
