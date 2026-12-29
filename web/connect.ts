import { initLanguage, setText } from './i18n.ts';
import { setupQr } from './qr.ts';

initLanguage();
document.getElementById('host')!.textContent = location.host;
const input = document.querySelector('input')!;
const result = document.querySelector('output')!;
const qr = setupQr(location.origin);
input.value = qr.link;
input.onclick = () => input.select();
const canvas = document.querySelector('canvas')!;
const scale = 8;
canvas.width = canvas.height = scale * qr.width;
const ctx = canvas.getContext('2d');
if (ctx) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#201711';
  for (let y = 0; y < qr.width; y++) {
    for (let x = 0; x < qr.width; x++) {
      if (qr.dark(x, y)) ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
} else canvas.hidden = true;

document.getElementById('copy')!.onclick = async () => {
  try {
    await navigator.clipboard.writeText(qr.link);
    setText(result, 'linkCopied');
  } catch {
    input.focus();
    input.select();
    setText(result, 'copySelection');
  }
};
